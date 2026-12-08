from __future__ import annotations

import asyncio
import json
import math
from pathlib import Path
import queue
import sys
import threading
import time
from typing import Any

from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "eyetrax" / "src"))

import numpy as np
from sklearn.exceptions import NotFittedError
from sklearn.utils.validation import check_is_fitted

from eyetrax import GazeEstimator
from eyetrax.calibration import (
    run_5_point_calibration,
    run_9_point_calibration,
    run_dense_grid_calibration,
    run_lissajous_calibration,
)
from eyetrax.utils.screen import get_screen_size
from eyetrax.utils.video import open_camera

HOST = "127.0.0.1"
PORT = 8765
CLIENT_LOCK = asyncio.Lock()
MODEL_PATH = ROOT / "backend" / "models" / "gaze-model.pkl"
ALLOWED_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
]
CALIBRATIONS = {
    "5p": run_5_point_calibration,
    "9p": run_9_point_calibration,
    "dense": run_dense_grid_calibration,
    "lissajous": run_lissajous_calibration,
}


def map_screen_to_viewport(
    x: float,
    y: float,
    viewport: dict[str, float],
    screen_size: tuple[int, int],
) -> tuple[float, float] | None:
    """Map EyeTrax display pixels to CSS viewport fractions without clamping."""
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
    if not (math.isfinite(nx) and math.isfinite(ny) and 0 <= nx <= 1 and 0 <= ny <= 1):
        return None
    return nx, ny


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
        self.thread = threading.Thread(target=self._run, name="eyecan-tracker", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def submit(self, command: dict[str, Any]) -> None:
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
        camera_index: int,
        was_calibrated: bool,
    ) -> bool:
        trained = False
        original_train = estimator.train

        def record_training(features: Any, targets: Any, variable_scaling: Any = None) -> None:
            nonlocal trained
            original_train(features, targets, variable_scaling)
            trained = True

        estimator.train = record_training
        self._status(
            "calibrating",
            "Calibration opens a fullscreen EyeTrax window. Look at each point; press Esc to cancel.",
            calibration=method,
        )
        try:
            CALIBRATIONS[method](estimator, camera_index=camera_index)
        finally:
            estimator.train = original_train

        calibrated = self._is_calibrated(estimator)
        if trained and calibrated:
            MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
            estimator.save_model(MODEL_PATH)
            self._status(
                "calibration_complete",
                "Calibration completed and the local gaze model was saved.",
                calibrated=True,
                model_path=str(MODEL_PATH),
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
        return calibrated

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
        self._status("ready", "Local EyeTrax service is ready.")

        try:
            while not self.stop_requested.is_set():
                try:
                    command = self.commands.get(timeout=0.015 if running else 0.1)
                except queue.Empty:
                    command = None

                if command:
                    command_type = command["type"]
                    if command_type == "shutdown":
                        break
                    if command_type == "viewport":
                        viewport = command["viewport"]
                    elif command_type == "stop":
                        running = False
                        camera_ready = False
                        was_tracking = False
                        if camera is not None:
                            camera.release()
                            camera = None
                        self._emit_gaze(False, reason="stopped")
                        self._status("stopped", "Camera is stopped.", calibrated=calibrated)
                    elif command_type == "start":
                        camera_index = command["camera"]
                        self._status("initializing", "Loading EyeTrax and opening the local camera.")
                        try:
                            if estimator is None:
                                estimator = GazeEstimator(model_name="ridge")
                                if MODEL_PATH.is_file():
                                    estimator.load_model(MODEL_PATH)
                                calibrated = self._is_calibrated(estimator)
                                screen_width, screen_height = get_screen_size()
                                screen_size = (screen_width, screen_height)
                            if camera is None:
                                camera = open_camera(camera_index)
                            running = True
                            camera_ready = False
                            self._status(
                                "camera_opening",
                                "Camera device opened; waiting for a valid webcam frame.",
                                calibrated=calibrated,
                            )
                        except Exception as error:
                            if camera is not None:
                                camera.release()
                                camera = None
                            running = False
                            camera_ready = False
                            self._status("error", f"Could not start EyeTrax: {error}")
                    elif command_type == "calibrate":
                        if estimator is None:
                            self._status(
                                "error",
                                "Start EyeTrax before beginning calibration.",
                                calibrated=calibrated,
                            )
                            continue
                        if camera is not None:
                            camera.release()
                            camera = None
                        running = False
                        camera_ready = False
                        try:
                            probe_camera_frame(camera_index)
                            calibrated = self._run_calibration(
                                estimator, command["method"], camera_index, calibrated
                            )
                            if not self.stop_requested.is_set():
                                camera = open_camera(camera_index)
                                running = True
                                self._status(
                                    "tracking_ready" if calibrated else "calibration_required",
                                    "Calibration result is ready."
                                    if calibrated
                                    else "Calibration did not produce a model.",
                                    calibrated=calibrated,
                                )
                        except Exception as error:
                            running = False
                            camera_ready = False
                            self._status(
                                "error",
                                f"EyeTrax calibration failed: {error}",
                                calibrated=calibrated,
                            )

                if not running or camera is None or estimator is None:
                    continue

                ok, frame = camera.read()
                if not ok:
                    camera.release()
                    camera = None
                    running = False
                    camera_ready = False
                    self._emit_gaze(False, reason="camera_read_failed")
                    self._status(
                        "error",
                        "The webcam stopped returning frames. Switch modes and reconnect to retry.",
                        calibrated=calibrated,
                    )
                    continue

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
                    features, blink = estimator.extract_features(frame)
                    if features is None or blink:
                        reason = "face_not_found" if features is None else "blink"
                        self._emit_gaze(False, reason=reason)
                        if was_tracking:
                            self._status("tracking_lost", "EyeTrax no longer has a valid gaze sample.")
                        was_tracking = False
                        continue

                    if not calibrated or screen_size is None:
                        self._emit_gaze(False, reason="calibration_required")
                        continue

                    prediction = estimator.predict(np.asarray([features]))[0]
                    x, y = float(prediction[0]), float(prediction[1])
                    point = map_screen_to_viewport(x, y, viewport, screen_size)
                    if point is None:
                        self._emit_gaze(False, reason="outside_viewport")
                        if was_tracking:
                            self._status("tracking_lost", "Predicted gaze is outside the app viewport.")
                        was_tracking = False
                        continue

                    self._emit_gaze(True, x=point[0], y=point[1], reason=None)
                    if not was_tracking:
                        self._status("tracking", "Gaze tracking is active.", calibrated=True)
                    was_tracking = True
                except Exception as error:
                    self._emit_gaze(False, reason="prediction_error")
                    self._status("error", f"EyeTrax prediction failed: {error}", calibrated=calibrated)
                    running = False
                    camera_ready = False
                    if camera is not None:
                        camera.release()
                        camera = None
        finally:
            if camera is not None:
                camera.release()
            if estimator is not None:
                estimator.close()
            self._status("stopped", "Local EyeTrax service stopped.")

    def _emit_gaze(self, tracking: bool, **fields: Any) -> None:
        if tracking:
            self._emit("gaze", tracking=True, **fields)
        else:
            self._emit("gaze", tracking=False, x=None, y=None, **fields)


async def handle_client(websocket: ServerConnection) -> None:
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
                    camera_index = command.get("camera", 0)
                    if isinstance(camera_index, bool) or not isinstance(camera_index, int) or not 0 <= camera_index <= 8:
                        raise ValueError("camera must be an integer from 0 to 8")
                    worker.submit({"type": "start", "camera": camera_index})
                elif command_type == "calibrate":
                    method = command.get("method")
                    if method not in CALIBRATIONS:
                        raise ValueError(f"method must be one of {', '.join(CALIBRATIONS)}")
                    worker.submit({"type": "calibrate", "method": method})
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
