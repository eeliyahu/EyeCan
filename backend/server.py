from __future__ import annotations

import asyncio
import json
import math
import os
from pathlib import Path
import queue
import re
import ssl
import sys
import threading
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "eyetrax" / "src"))
sys.path.insert(0, str(ROOT))

# Without this, opening a USB webcam through Media Foundation can take over a minute.
# It has to be set before anything imports cv2.
os.environ.setdefault("OPENCV_VIDEOIO_MSMF_ENABLE_HW_TRANSFORMS", "0")

import numpy as np
from sklearn.exceptions import NotFittedError
from sklearn.utils.validation import check_is_fitted

from eyetrax import GazeEstimator
from eyetrax.calibration.common import (
    compute_grid_points,
    compute_grid_points_from_shape,
)
from eyetrax.utils.screen import get_screen_size
from eyetrax.models import create_model
from eyetrax.utils.video import open_camera

from backend import vision
from backend.window import window_control

HOST = "127.0.0.1"
PORT = 8765
CLIENT_LOCK = asyncio.Lock()
ACTIVE_CLIENT: list[Any] = []
# Gaze predictions slightly past an edge are snapped to it, so corner buttons stay reachable.
EDGE_TOLERANCE = 0.18
MODEL_PATH = ROOT / "backend" / "models" / "gaze-model.pkl"
CAMERA_FILE = ROOT / "backend" / "models" / "camera.json"
CAMERAS: list[dict[str, int]] = []
# Eyelids drop when looking down, so tracking needs a more tolerant blink test than calibration.
CALIBRATION_BLINK_RATIO = 0.75
TRACKING_BLINK_RATIO = 0.6
ALLOWED_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
    # The EyeCan Chrome extension (chrome-extension/); its ID is fixed by the manifest's key.
    "chrome-extension://jhcjlgbmapdnfeiepacjlnaeeijjeifa",
]
CALIBRATION_METHODS = {"5p", "9p", "13p", "dense", "lissajous"}


class NtfyConfigurationError(ValueError):
    pass


class NtfyPublishError(RuntimeError):
    pass


def load_ntfy_env(path: Path | None = None) -> None:
    env_path = path or ROOT / "backend" / ".env"
    if not env_path.exists():
        return

    allowed_names = {"NTFY_TOPIC", "NTFY_BASE_URL", "NTFY_TOKEN"}
    for line_number, raw_line in enumerate(env_path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError(f"{env_path}:{line_number}: expected NAME=VALUE")
        name, value = (part.strip() for part in line.split("=", 1))
        if name not in allowed_names:
            raise ValueError(f"{env_path}:{line_number}: unsupported ntfy setting {name!r}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ.setdefault(name, value)


NTFY_TAGS = {
    "fork_and_knife", "droplet", "bed", "toilet",
    "speech_balloon", "rotating_light", "white_check_mark",
}


def _tls_context() -> ssl.SSLContext:
    # The Windows certificate store can hold an expired root that makes HTTPS to
    # ntfy.sh fail; prefer certifi's current CA bundle when it is installed.
    try:
        import certifi
    except ImportError:
        return ssl.create_default_context()
    return ssl.create_default_context(cafile=certifi.where())


NTFY_TLS = _tls_context()


def ntfy_has_message(url: str, token: str, message: str, since: int) -> bool:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        with urlopen(Request(f"{url}/json?poll=1&since={since}", headers=headers), timeout=5, context=NTFY_TLS) as response:
            lines = response.read().decode("utf-8").splitlines()
        return any(json.loads(line).get("message") == message for line in lines if line)
    except Exception:
        return False


def publish_ntfy(message: str, priority: str = "default", tag: str | None = None) -> None:
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    base_url = os.environ.get("NTFY_BASE_URL", "https://ntfy.sh").strip().rstrip("/")
    token = os.environ.get("NTFY_TOKEN", "").strip()

    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", topic):
        raise NtfyConfigurationError("NTFY_TOPIC must be set to a valid ntfy topic.")
    parsed_url = urlparse(base_url)
    if (
        parsed_url.scheme not in {"http", "https"}
        or not parsed_url.netloc
        or parsed_url.username
        or parsed_url.password
        or parsed_url.query
        or parsed_url.fragment
    ):
        raise NtfyConfigurationError("NTFY_BASE_URL must be an HTTP(S) server URL.")
    if token and parsed_url.scheme != "https":
        raise NtfyConfigurationError("NTFY_TOKEN requires an HTTPS server URL.")
    if not isinstance(priority, str) or priority not in {"default", "urgent"}:
        raise ValueError("priority must be default or urgent")

    headers = {
        "Content-Type": "text/plain; charset=utf-8",
        "Title": "EyeCan",
        "Priority": "5" if priority == "urgent" else "3",
    }
    if priority == "urgent":
        headers["Tags"] = "rotating_light"
    elif tag in NTFY_TAGS:
        headers["Tags"] = tag
    if token:
        headers["Authorization"] = f"Bearer {token}"

    request = Request(
        f"{base_url}/{topic}",
        data=message.encode("utf-8"),
        headers=headers,
        method="POST",
    )
    started = int(time.time()) - 2
    for attempt in (1, 2):
        try:
            with urlopen(request, timeout=8, context=NTFY_TLS) as response:
                if not 200 <= response.status < 300:
                    raise NtfyPublishError("ntfy rejected the notification.")
            return
        except HTTPError as error:
            raise NtfyPublishError(f"ntfy rejected the notification (HTTP {error.code}).") from None
        except (URLError, TimeoutError, OSError):
            if ntfy_has_message(f"{base_url}/{topic}", token, message, started):
                return
            if attempt == 2:
                raise NtfyPublishError("Could not reach the configured ntfy server.") from None
            time.sleep(0.4)


def map_screen_to_viewport(
    x: float,
    y: float,
    viewport: dict[str, float],
    screen_size: tuple[int, int],
    tolerance: float = 0.0,
) -> tuple[float, float] | None:
    """Map EyeTrax display pixels to CSS viewport fractions.

    Points up to ``tolerance`` outside the viewport are snapped to its edge.
    """
    screen_width, screen_height = screen_size
    width = viewport["width"]
    height = viewport["height"]
    scale = viewport["dpr"]
    left = viewport["screen_x"] * scale
    top = (
        viewport["screen_y"] + max(0.0, viewport["outer_height"] - height)
    ) * scale

    if min(screen_width, screen_height, width, height, scale) <= 0:
        return None

    nx = (x - left) / (width * scale)
    ny = (y - top) / (height * scale)
    if not (math.isfinite(nx) and math.isfinite(ny)):
        return None
    if not (-tolerance <= nx <= 1 + tolerance and -tolerance <= ny <= 1 + tolerance):
        return None
    return min(1.0, max(0.0, nx)), min(1.0, max(0.0, ny))


def validate_viewport(value: Any) -> dict[str, float]:
    if not isinstance(value, dict):
        raise ValueError("viewport must be an object")

    fields = ("width", "height", "screen_x", "screen_y", "outer_height", "dpr")
    parsed: dict[str, float] = {}
    for field in fields:
        number = value.get(field)
        if isinstance(number, bool) or not isinstance(number, (int, float)):
            raise ValueError(f"viewport.{field} must be a number")
        if not math.isfinite(number):
            raise ValueError(f"viewport.{field} must be finite")
        parsed[field] = float(number)

    if not (1 <= parsed["width"] <= 16384 and 1 <= parsed["height"] <= 16384):
        raise ValueError("viewport dimensions must be between 1 and 16384")
    if not (-32768 <= parsed["screen_x"] <= 32768 and -32768 <= parsed["screen_y"] <= 32768):
        raise ValueError("viewport screen position is out of range")
    if not (0.25 <= parsed["dpr"] <= 8):
        raise ValueError("viewport.dpr must be between 0.25 and 8")
    if not (0 <= parsed["outer_height"] <= 32768):
        raise ValueError("viewport.outer_height is out of range")
    return parsed


def viewport_point_to_screen(
    x: float,
    y: float,
    viewport: dict[str, float],
) -> tuple[int, int]:
    scale = viewport["dpr"]
    left = viewport["screen_x"] * scale
    top = (
        viewport["screen_y"] + max(0.0, viewport["outer_height"] - viewport["height"])
    ) * scale
    return (
        round(left + x * viewport["width"] * scale),
        round(top + y * viewport["height"] * scale),
    )


def calibration_points(
    method: str,
    width: int,
    height: int,
) -> list[tuple[float, float]]:
    if method == "5p":
        order = [(1, 1), (0, 0), (2, 0), (0, 2), (2, 2)]
        pixels = compute_grid_points(order, width, height)
    elif method == "9p":
        order = [
            (1, 1),
            (0, 0),
            (2, 0),
            (0, 2),
            (2, 2),
            (1, 0),
            (0, 1),
            (2, 1),
            (1, 2),
        ]
        pixels = compute_grid_points(order, width, height)
    elif method == "13p":
        outer = [(x, y) for y in (0.08, 0.5, 0.92) for x in (0.08, 0.5, 0.92)]
        inner = [(0.29, 0.29), (0.71, 0.29), (0.71, 0.71), (0.29, 0.71)]
        order_13 = [outer[4], outer[0], outer[1], outer[2], outer[5], outer[8],
                    outer[7], outer[6], outer[3], *inner]
        pixels = [(x * width, y * height) for x, y in order_13]
    elif method == "dense":
        pixels = compute_grid_points_from_shape(
            5, 5, width, height, margin_ratio=0.10, order="serpentine"
        )
    elif method == "lissajous":
        amplitude_x, amplitude_y = width * 0.4, height * 0.4
        frames, fps = 300, 60
        speeds = [0.3 + 0.7 * math.sin(math.pi * index / (frames - 1)) for index in range(frames)]
        end = sum(speed / fps for speed in speeds)
        accumulated = 0.0
        pixels = []
        for speed in speeds:
            accumulated += speed / fps
            angle = accumulated / max(end, 1e-6) * 2 * math.pi
            pixels.append((
                width * 0.5 + amplitude_x * math.sin(3 * angle),
                height * 0.5 + amplitude_y * math.sin(2 * angle),
            ))
    else:
        raise ValueError(f"Unknown calibration method: {method}")
    return [(x / width, y / height) for x, y in pixels]


def probe_camera_frame(camera_index: int) -> None:
    camera = open_camera(camera_index)
    try:
        ok, _ = camera.read()
        if not ok:
            raise RuntimeError("The webcam opened but returned no frame.")
    finally:
        camera.release()


class TrackerWorker:
    def __init__(self) -> None:
        self.commands: queue.Queue[dict[str, Any]] = queue.Queue()
        self.events: queue.Queue[dict[str, Any]] = queue.Queue()
        self.stop_requested = threading.Event()
        self.calibration_cancelled = threading.Event()
        self.model_path: Path | None = None
        self.tap: vision.LandmarkTap | None = None
        self.reference: list[float] | None = None
        self.offset = (0.0, 0.0)
        self.quality: float | None = None
        self.thread = threading.Thread(target=self._run, name="eyecan-tracker", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def submit(self, command: dict[str, Any]) -> None:
        if command["type"] == "cancel_calibration":
            self.calibration_cancelled.set()
        else:
            if command["type"] in {"calibrate", "recenter"}:
                self.calibration_cancelled.clear()
            self.commands.put(command)

    def stop(self) -> None:
        self.stop_requested.set()
        self.commands.put({"type": "shutdown"})
        self.thread.join()

    def _emit(self, event_type: str, **fields: Any) -> None:
        self.events.put({"type": event_type, "timestamp": int(time.time() * 1000), **fields})

    def _status(self, status: str, message: str = "", **fields: Any) -> None:
        self._emit("status", status=status, message=message, **fields)

    @staticmethod
    def _is_calibrated(estimator: GazeEstimator) -> bool:
        try:
            check_is_fitted(estimator.model.model)
        except NotFittedError:
            return False
        return True

    def _run_calibration(
        self,
        estimator: GazeEstimator,
        method: str,
        camera: Any,
        viewport: dict[str, float],
    ) -> tuple[bool, bool]:
        was_calibrated = self._is_calibrated(estimator)
        width = max(1, round(viewport["width"] * viewport["dpr"]))
        height = max(1, round(viewport["height"] * viewport["dpr"]))
        points = calibration_points(method, width, height)
        features: list[Any] = []
        targets: list[tuple[int, int]] = []
        poses: list[tuple[float, float, float]] = []

        self._status(
            "calibrating",
            "Calibration is running inside the EyeCan app. Follow the moving target.",
            calibration=method,
        )
        self._emit(
            "calibration",
            phase="face_wait",
            x=0.5,
            y=0.5,
            progress=0,
            index=0,
            total=len(points),
        )

        ready_since: float | None = None
        last_ready_progress = -1
        last_face_phase = "face_wait"
        while not self.stop_requested.is_set() and not self.calibration_cancelled.is_set():
            ok, frame = camera.read()
            if not ok:
                raise RuntimeError("The webcam stopped returning frames during calibration.")
            face_features, blink = estimator.extract_features(frame)
            if face_features is not None and not blink:
                if ready_since is None:
                    ready_since = time.monotonic()
                progress = min(1.0, (time.monotonic() - ready_since) / 2.0)
                bucket = int(progress * 10)
                if bucket != last_ready_progress:
                    last_ready_progress = bucket
                    last_face_phase = "face_countdown"
                    self._emit(
                        "calibration",
                        phase="face_countdown",
                        x=0.5,
                        y=0.5,
                        progress=progress,
                        index=0,
                        total=len(points),
                    )
                if progress >= 1:
                    break
            else:
                ready_since = None
                last_ready_progress = -1
                if last_face_phase != "face_wait":
                    last_face_phase = "face_wait"
                    self._emit(
                        "calibration",
                        phase="face_wait",
                        x=0.5,
                        y=0.5,
                        progress=0,
                        index=0,
                        total=len(points),
                    )

        if self.calibration_cancelled.is_set() or self.stop_requested.is_set():
            self._status(
                "calibration_cancelled",
                "Calibration was cancelled; the previous model was kept.",
                calibrated=was_calibrated,
            )
            return was_calibrated, True

        if method == "lissajous":
            count = len(points)
            for index, (nx, ny) in enumerate(points):
                if self.calibration_cancelled.is_set():
                    break
                ok, frame = camera.read()
                if not ok:
                    raise RuntimeError("The webcam stopped returning frames during calibration.")
                sample, blink = estimator.extract_features(frame)
                if sample is not None and not blink:
                    features.append(sample)
                    targets.append(viewport_point_to_screen(nx, ny, viewport))
                    if self.tap and self.tap.pose:
                        poses.append(self.tap.pose)
                if index % 3 == 0 or index == count - 1:
                    self._emit(
                        "calibration",
                        phase="lissajous",
                        x=nx,
                        y=ny,
                        progress=(index + 1) / count,
                        index=index + 1,
                        total=count,
                    )
        else:
            pulse_duration, capture_duration = (0.9, 0.9) if method == "dense" else (1.1, 1.1)
            for index, (nx, ny) in enumerate(points):
                if self.calibration_cancelled.is_set():
                    break
                target = viewport_point_to_screen(nx, ny, viewport)
                for phase, duration in (("pulse", pulse_duration), ("capture", capture_duration)):
                    started = time.monotonic()
                    next_update = started
                    while time.monotonic() - started < duration:
                        if self.calibration_cancelled.is_set():
                            break
                        ok, frame = camera.read()
                        if not ok:
                            raise RuntimeError("The webcam stopped returning frames during calibration.")
                        if phase == "capture":
                            sample, blink = estimator.extract_features(frame)
                            if sample is not None and not blink:
                                features.append(sample)
                                targets.append(target)
                                if self.tap and self.tap.pose:
                                    poses.append(self.tap.pose)
                        now = time.monotonic()
                        if now >= next_update:
                            self._emit(
                                "calibration",
                                phase=phase,
                                x=nx,
                                y=ny,
                                progress=min(1.0, (now - started) / duration),
                                index=index + 1,
                                total=len(points),
                            )
                            next_update = now + 0.1
                    if self.calibration_cancelled.is_set():
                        break
                if self.calibration_cancelled.is_set():
                    break

        if self.calibration_cancelled.is_set():
            self._status(
                "calibration_cancelled",
                "Calibration was cancelled; the previous model was kept.",
                calibrated=was_calibrated,
            )
            return was_calibrated, True

        trained = bool(features)
        if trained:
            samples, wanted, alpha, self.quality = vision.fit_calibration(features, targets)
            estimator.model = create_model("ridge", alpha=alpha)
            estimator.train(samples, wanted)

        calibrated = self._is_calibrated(estimator)
        if trained and calibrated:
            path = self.model_path or MODEL_PATH
            path.parent.mkdir(parents=True, exist_ok=True)
            estimator.save_model(path)
            self.offset = (0.0, 0.0)
            self.reference = np.median(np.asarray(poses), axis=0).tolist() if poses else None
            vision.write_json(path.with_suffix(".json"), {"reference": self.reference})
            self._status(
                "calibration_complete",
                "Calibration completed and the local gaze model was saved.",
                calibrated=True,
                error_px=round(self.quality) if self.quality is not None else None,
            )
        elif was_calibrated and calibrated:
            self._status(
                "calibration_cancelled",
                "Calibration ended without new samples; the previously saved model is still available.",
                calibrated=True,
            )
        else:
            self._status(
                "calibration_cancelled",
                "No calibration samples were saved. Try again when ready.",
                calibrated=False,
            )
        return calibrated, False

    def _predict(self, estimator: GazeEstimator, features: Any, viewport: dict[str, float],
                 screen_size: tuple[int, int]) -> tuple[float, float, bool] | None:
        """Viewport position of the gaze and whether it is good enough to select with."""
        x, y = (float(v) for v in estimator.predict(np.asarray([features]))[0])
        point = map_screen_to_viewport(x, y, viewport, screen_size, 5.0)
        if point is None:
            return None
        inside = map_screen_to_viewport(x, y, viewport, screen_size, EDGE_TOLERANCE) is not None
        return (min(1.0, max(0.0, point[0] + self.offset[0])),
                min(1.0, max(0.0, point[1] + self.offset[1])), inside)

    def _run_recenter(self, estimator: GazeEstimator, camera: Any, viewport: dict[str, float],
                      screen_size: tuple[int, int]) -> None:
        """One central point that removes a sideways drift without a full calibration."""
        self._status("calibrating", "Look at the centre target.", calibration="recenter")
        previous, self.offset = self.offset, (0.0, 0.0)
        seen: list[tuple[float, float]] = []
        started = time.monotonic()
        sent = 0.0
        while time.monotonic() - started < 2.8 and not self.calibration_cancelled.is_set():
            ok, frame = camera.read()
            if not ok:
                continue
            elapsed = time.monotonic() - started
            features, blink = estimator.extract_features(frame)
            if elapsed > 1.0 and features is not None and not blink:
                point = self._predict(estimator, features, viewport, screen_size)
                if point:
                    seen.append(point[:2])
            if elapsed - sent >= 0.1:
                sent = elapsed
                self._emit("calibration", phase="capture", x=0.5, y=0.5,
                           progress=min(1.0, elapsed / 2.8), index=1, total=1)
        if len(seen) >= 10 and not self.calibration_cancelled.is_set():
            middle = np.median(np.asarray(seen), axis=0)
            offset = (0.5 - float(middle[0]), 0.5 - float(middle[1]))
            if max(abs(offset[0]), abs(offset[1])) <= 0.35:
                self.offset = offset
                self._status("calibration_complete", "Drift corrected.", calibrated=True)
                return
        self.offset = previous
        self._status("calibration_cancelled", "Drift correction failed; calibrate again.",
                     calibrated=True)

    def _select_camera(self, requested: int | None, switch_from: int | None = None) -> int:
        if requested is not None:
            return requested
        if not CAMERAS or switch_from is not None:
            CAMERAS[:] = vision.list_cameras()
        if switch_from is not None and CAMERAS:
            indexes = [item["index"] for item in CAMERAS]
            position = indexes.index(switch_from) if switch_from in indexes else -1
            chosen = indexes[(position + 1) % len(indexes)]
            vision.write_json(CAMERA_FILE, {"index": chosen})
            return chosen
        return vision.preferred_camera(CAMERAS, vision.read_json(CAMERA_FILE).get("index"))

    def _open_camera(self, estimator: GazeEstimator, index: int) -> tuple[Any, bool]:
        """Open a camera and load the calibration that belongs to it."""
        camera = vision.configure_camera(open_camera(index))
        try:
            import cv2

            width = int(camera.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(camera.get(cv2.CAP_PROP_FRAME_HEIGHT))
        except Exception:
            width = height = 0
        path = MODEL_PATH.with_name(f"gaze-model-{index}-{width}x{height}.pkl")
        if path != self.model_path:
            self.model_path = path
            self.offset = (0.0, 0.0)
            estimator.model = create_model("ridge")
            if path.is_file():
                estimator.load_model(path)
            self.reference = vision.read_json(path.with_suffix(".json")).get("reference")
        self._emit("camera", index=index, width=width, height=height, count=len(CAMERAS))
        return camera, self._is_calibrated(estimator)

    def _run(self) -> None:
        estimator: GazeEstimator | None = None
        camera = None
        viewport = {
            "width": 1920.0,
            "height": 1080.0,
            "screen_x": 0.0,
            "screen_y": 0.0,
            "outer_height": 1080.0,
            "dpr": 1.0,
        }
        screen_size: tuple[int, int] | None = None
        camera_index = 0
        running = False
        camera_ready = False
        was_tracking = False
        calibrated = False
        failed_reads = 0
        retry_at = 0.0
        skip_frames = 0
        hint: str | None = None
        hint_candidate: str | None = None
        hint_count = 0
        self._status("ready", "Local EyeTrax service is ready.")

        def release() -> None:
            nonlocal camera
            if camera is not None:
                camera.release()
                camera = None

        try:
            while not self.stop_requested.is_set():
                try:
                    command = self.commands.get(timeout=0.005 if running else 0.1)
                except queue.Empty:
                    command = None

                if command:
                    command_type = command["type"]
                    if command_type == "shutdown":
                        break
                    if command_type == "viewport":
                        viewport = command["viewport"]
                    elif command_type == "stop":
                        running = camera_ready = was_tracking = False
                        release()
                        self._emit_gaze(False, reason="stopped")
                        self._status("stopped", "Camera is stopped.", calibrated=calibrated)
                    elif command_type in {"start", "switch_camera"}:
                        self._status("initializing", "Loading EyeTrax and opening the local camera.")
                        try:
                            if estimator is None:
                                estimator = GazeEstimator(model_name="ridge")
                                self.tap = vision.LandmarkTap(estimator._face_landmarker)
                                estimator._face_landmarker = self.tap
                                screen_size = tuple(get_screen_size())
                            switching = command_type == "switch_camera"
                            if switching:
                                release()
                            if camera is None:
                                camera_index = self._select_camera(
                                    command.get("camera"), camera_index if switching else None)
                                camera, calibrated = self._open_camera(estimator, camera_index)
                            running = True
                            camera_ready = False
                            failed_reads = 0
                            self._status(
                                "camera_opening",
                                "Camera device opened; waiting for a valid webcam frame.",
                                calibrated=calibrated,
                            )
                        except Exception as error:
                            release()
                            CAMERAS.clear()
                            running = camera_ready = False
                            self._status("error", f"Could not start EyeTrax: {error}")
                    elif command_type in {"calibrate", "recenter"}:
                        if estimator is None:
                            self._status("error", "Start EyeTrax before beginning calibration.",
                                         calibrated=calibrated)
                            continue
                        running = camera_ready = False
                        try:
                            if camera is None:
                                camera, calibrated = self._open_camera(estimator, camera_index)
                            estimator._blink_ratio = CALIBRATION_BLINK_RATIO
                            if command_type == "calibrate":
                                calibrated, _ = self._run_calibration(
                                    estimator, command["method"], camera, viewport)
                            elif calibrated and screen_size:
                                self._run_recenter(estimator, camera, viewport, screen_size)
                            else:
                                self._status("calibration_cancelled", "Calibrate first.",
                                             calibrated=False)
                            if not self.stop_requested.is_set():
                                running = camera_ready = True
                                was_tracking = False
                                self._status(
                                    "tracking_ready" if calibrated else "calibration_required",
                                    "Calibration result is ready."
                                    if calibrated else "Calibration did not produce a model.",
                                    calibrated=calibrated,
                                )
                        except Exception as error:
                            running = camera_ready = False
                            release()
                            self._status("error", f"EyeTrax calibration failed: {error}",
                                         calibrated=calibrated)

                if not running or estimator is None:
                    continue

                # A USB camera that drops out is reopened instead of ending the session.
                if camera is None:
                    if time.monotonic() >= retry_at:
                        retry_at = time.monotonic() + 2.0
                        try:
                            CAMERAS.clear()
                            camera_index = self._select_camera(None)
                            camera, calibrated = self._open_camera(estimator, camera_index)
                            camera_ready = False
                            failed_reads = 0
                        except Exception:
                            release()
                    time.sleep(0.05)
                    continue

                ok, frame = camera.read()
                if not ok:
                    failed_reads += 1
                    if failed_reads >= 15:
                        release()
                        camera_ready = was_tracking = False
                        self._emit_gaze(False, reason="camera_read_failed")
                    time.sleep(0.02)
                    continue
                failed_reads = 0

                if not camera_ready:
                    camera_ready = True
                    self._status(
                        "camera_ready" if calibrated else "calibration_required",
                        "Camera and saved gaze model are ready."
                        if calibrated
                        else "Webcam is returning frames. Complete calibration to enable gaze input.",
                        calibrated=calibrated,
                    )

                try:
                    estimator._blink_ratio = TRACKING_BLINK_RATIO
                    features, blink = estimator.extract_features(frame)
                    if features is None or blink:
                        # The frames right after a blink are unreliable too.
                        skip_frames = 2 if blink else 0
                        self._emit_gaze(False, reason="face_not_found" if features is None else "blink")
                        continue
                    if skip_frames:
                        skip_frames -= 1
                        continue

                    if not calibrated or screen_size is None:
                        self._emit_gaze(False, reason="calibration_required")
                        continue

                    latest = vision.head_hint(self.reference, self.tap.pose if self.tap else None)
                    hint_count = hint_count + 1 if latest == hint_candidate else 1
                    hint_candidate = latest
                    if latest != hint and hint_count >= 20:
                        hint = latest
                        self._emit("head", hint=hint)

                    point = self._predict(estimator, features, viewport, screen_size)
                    if point is None:
                        self._emit_gaze(False, reason="outside_viewport")
                        continue

                    self._emit_gaze(True, x=point[0], y=point[1], confident=point[2], reason=None)
                    if not was_tracking:
                        self._status("tracking", "Gaze tracking is active.", calibrated=True)
                    was_tracking = True
                except Exception as error:
                    self._emit_gaze(False, reason="prediction_error")
                    self._status("error", f"EyeTrax prediction failed: {error}", calibrated=calibrated)
                    running = camera_ready = False
                    release()
        finally:
            release()
            if estimator is not None:
                estimator.close()
            self._status("stopped", "Local EyeTrax service stopped.")

    def _emit_gaze(self, tracking: bool, **fields: Any) -> None:
        if tracking:
            self._emit("gaze", tracking=True, **fields)
        else:
            self._emit("gaze", tracking=False, x=None, y=None, **fields)


async def handle_client(websocket: ServerConnection) -> None:
    for previous in ACTIVE_CLIENT:
        await previous.close(code=4001, reason="replaced by a newer window")
    ACTIVE_CLIENT[:] = [websocket]
    async with CLIENT_LOCK:
        await _serve_client(websocket)


async def _serve_client(websocket: ServerConnection) -> None:
    worker = TrackerWorker()
    worker.start()

    async def send_events() -> None:
        while True:
            try:
                event = worker.events.get_nowait()
            except queue.Empty:
                await asyncio.sleep(0.015)
                continue
            await websocket.send(json.dumps(event, separators=(",", ":")))

    async def notify(message: str, priority: str, tag: str | None, request_id: Any) -> None:
        try:
            await asyncio.to_thread(publish_ntfy, message, priority, tag)
        except NtfyConfigurationError as error:
            worker._emit("notification_result", id=request_id, success=False,
                         configured=False, message=str(error))
        except NtfyPublishError as error:
            worker._emit("notification_result", id=request_id, success=False,
                         configured=True, message=str(error))
        else:
            worker._emit("notification_result", id=request_id, success=True,
                         configured=True, message="Notification sent to caregivers.")

    pending: set[asyncio.Task[None]] = set()
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    worker._emit(
        "config",
        ntfy_topic=topic,
        ntfy_server=os.environ.get("NTFY_BASE_URL", "https://ntfy.sh").strip(),
    )

    sender = asyncio.create_task(send_events())
    try:
        async for raw in websocket:
            try:
                command = json.loads(raw)
                if not isinstance(command, dict):
                    raise ValueError("message must be a JSON object")
                command_type = command.get("type")
                if command_type == "viewport":
                    worker.submit({
                        "type": "viewport",
                        "viewport": validate_viewport(command.get("viewport")),
                    })
                elif command_type == "start":
                    camera_index = command.get("camera")
                    if camera_index is not None and (isinstance(camera_index, bool) or not isinstance(camera_index, int) or not 0 <= camera_index <= 8):
                        raise ValueError("camera must be an integer from 0 to 8")
                    worker.submit({"type": "start", "camera": camera_index})
                elif command_type == "calibrate":
                    method = command.get("method")
                    if not isinstance(method, str) or method not in CALIBRATION_METHODS:
                        raise ValueError(
                            f"method must be one of {', '.join(sorted(CALIBRATION_METHODS))}"
                        )
                    worker.submit({"type": "calibrate", "method": method})
                elif command_type in {"cancel_calibration", "recenter", "switch_camera"}:
                    worker.submit({"type": command_type})
                elif command_type == "window":
                    action = command.get("action")
                    if action not in {"query", "enter", "exit"}:
                        raise ValueError("action must be query, enter or exit")
                    state = await asyncio.to_thread(window_control, action)
                    worker._emit("window", action=action, **state)
                elif command_type == "notify":
                    message = command.get("message")
                    priority = command.get("priority", "default")
                    if not isinstance(message, str) or not message.strip() or len(message) > 500:
                        raise ValueError("message must contain 1 to 500 characters")
                    if not isinstance(priority, str) or priority not in {"default", "urgent"}:
                        raise ValueError("priority must be default or urgent")
                    request_id = command.get("id")
                    if not isinstance(request_id, int):
                        request_id = None
                    tag = command.get("tag")
                    task = asyncio.create_task(notify(
                        message.strip(), priority,
                        tag if isinstance(tag, str) else None, request_id,
                    ))
                    pending.add(task)
                    task.add_done_callback(pending.discard)
                elif command_type == "stop":
                    worker.submit({"type": "stop"})
                else:
                    raise ValueError("unknown command type")
            except (json.JSONDecodeError, ValueError) as error:
                await websocket.send(json.dumps({
                    "type": "error",
                    "message": str(error),
                    "timestamp": int(time.time() * 1000),
                }))
    except ConnectionClosed:
        pass
    finally:
        sender.cancel()
        await asyncio.to_thread(worker.stop)
        try:
            await sender
        except (asyncio.CancelledError, ConnectionClosed):
            pass


async def main() -> None:
    load_ntfy_env()
    print(f"EyeCan EyeTrax WebSocket listening on ws://{HOST}:{PORT}")
    print("Webcam frames and gaze processing remain local; no frames are uploaded.")
    async with serve(
        handle_client,
        HOST,
        PORT,
        origins=ALLOWED_ORIGINS,
        max_size=4096,
        ping_interval=20,
        close_timeout=2,
        compression=None,
    ):
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nEyeCan EyeTrax service stopped.")
