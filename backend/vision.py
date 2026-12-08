"""Camera choice, calibration fitting and head position checks around EyeTrax."""
from __future__ import annotations

import json
import math
from pathlib import Path
import time
from typing import Any

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

FULL_HD = (1920, 1080)
HD = (1280, 720)
ALPHAS = (1.0, 3.0, 10.0, 30.0, 100.0, 300.0, 1000.0)


def configure_camera(camera: Any) -> Any:
    """Ask for the sharpest eye image that still arrives fast enough, with no stale frames."""
    try:
        import cv2

        camera.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        camera.set(cv2.CAP_PROP_FRAME_WIDTH, FULL_HD[0])
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, FULL_HD[1])
        camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        for _ in range(3):
            camera.read()
        started = time.monotonic()
        for _ in range(10):
            camera.read()
        if 10 / max(time.monotonic() - started, 1e-3) < 20:
            camera.set(cv2.CAP_PROP_FRAME_WIDTH, HD[0])
            camera.set(cv2.CAP_PROP_FRAME_HEIGHT, HD[1])
    except Exception:
        pass
    return camera


def list_cameras(limit: int = 4) -> list[dict[str, int]]:
    """Probe camera indexes and report the largest frame each one delivers."""
    import cv2

    found = []
    for index in range(limit):
        camera = cv2.VideoCapture(index)
        try:
            if not camera.isOpened():
                continue
            camera.set(cv2.CAP_PROP_FRAME_WIDTH, FULL_HD[0])
            camera.set(cv2.CAP_PROP_FRAME_HEIGHT, FULL_HD[1])
            ok, frame = camera.read()
            if ok:
                found.append({"index": index, "width": frame.shape[1], "height": frame.shape[0]})
        finally:
            camera.release()
    return found


def preferred_camera(cameras: list[dict[str, int]], saved: int | None = None) -> int:
    """A manual choice wins; otherwise the highest resolution, then the later (USB) index."""
    if saved is not None and any(item["index"] == saved for item in cameras):
        return saved
    if not cameras:
        return 0
    return max(cameras, key=lambda item: (item["width"] * item["height"], item["index"]))["index"]


def _groups(targets: np.ndarray) -> np.ndarray:
    unique, groups = np.unique(targets, axis=0, return_inverse=True)
    if len(unique) > 40:  # moving target: use consecutive chunks instead of single positions
        groups = np.arange(len(targets)) * 10 // len(targets)
    return np.asarray(groups).reshape(-1)


def fit_calibration(features: Any, targets: Any) -> tuple[np.ndarray, np.ndarray, float, float | None]:
    """Drop outlier frames and pick the ridge strength that predicts unseen points best.

    Returns the cleaned samples, the chosen alpha and the typical error in screen pixels
    on a point that was left out of training (None when it cannot be measured).
    """
    x = np.asarray(features, dtype=float)
    y = np.asarray(targets)
    groups = _groups(y)

    # Frames far from the others of the same target are blinks or glances away.
    keep = np.ones(len(x), dtype=bool)
    for group in np.unique(groups):
        rows = np.flatnonzero(groups == group)
        distance = np.linalg.norm(x[rows] - np.median(x[rows], axis=0), axis=1)
        middle = np.median(distance)
        spread = np.median(np.abs(distance - middle))
        keep[rows] = distance <= middle + 3 * spread + 1e-9
    x, y, groups = x[keep], y[keep], groups[keep]

    # A fast camera adds many near-identical frames; cap them so fitting stays quick.
    rows = np.sort(np.concatenate([
        picked[np.linspace(0, len(picked) - 1, min(len(picked), 60)).astype(int)]
        for picked in (np.flatnonzero(groups == group) for group in np.unique(groups))
    ]))
    x, y, groups = x[rows], y[rows], groups[rows]

    names = np.unique(groups)
    if len(names) < 5:
        return x, y, 10.0, None

    scores = []
    for alpha in ALPHAS:
        errors = []
        for group in names:
            train, test = groups != group, groups == group
            scaler = StandardScaler().fit(x[train])
            model = Ridge(alpha=alpha).fit(scaler.transform(x[train]), y[train])
            predicted = model.predict(scaler.transform(x[test]))
            errors.append(float(np.median(np.linalg.norm(predicted - y[test], axis=1))))
        scores.append(float(np.mean(errors)))
    best = int(np.argmin(scores))
    return x, y, ALPHAS[best], scores[best]


class LandmarkTap:
    """Passes frames to MediaPipe and remembers where the head is in the picture."""

    def __init__(self, inner: Any) -> None:
        self.inner = inner
        self.pose: tuple[float, float, float] | None = None

    def detect_for_video(self, image: Any, timestamp: int) -> Any:
        result = self.inner.detect_for_video(image, timestamp)
        if result.face_landmarks:
            left, right = result.face_landmarks[0][33], result.face_landmarks[0][263]
            self.pose = (
                (left.x + right.x) / 2,
                (left.y + right.y) / 2,
                math.hypot(right.x - left.x, right.y - left.y),
            )
        else:
            self.pose = None
        return result

    def close(self) -> None:
        self.inner.close()


def head_hint(reference: list[float] | None, pose: tuple[float, float, float] | None) -> str | None:
    """How to get back to the calibrated head position (the camera image is not mirrored)."""
    if not reference or not pose or reference[2] <= 0:
        return None
    size = pose[2] / reference[2]
    if size > 1.22:
        return "back"
    if size < 0.82:
        return "closer"
    dx, dy = pose[0] - reference[0], pose[1] - reference[1]
    if abs(dx) > 0.09:
        return "right" if dx > 0 else "left"
    if abs(dy) > 0.1:
        return "up" if dy > 0 else "down"
    return None


def read_json(path: Path) -> dict[str, Any]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def write_json(path: Path, value: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value), encoding="utf-8")
    except OSError:
        pass
