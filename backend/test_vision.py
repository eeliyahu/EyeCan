from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from backend import supervise, vision, window


class CalibrationFitTests(unittest.TestCase):
    def test_removes_outlier_frames_and_measures_error_on_unseen_points(self):
        rng = np.random.default_rng(1)
        points = np.array([(x, y) for y in (100, 540, 980) for x in (100, 960, 1820)])
        targets = np.repeat(points, 30, axis=0)
        weights = rng.normal(size=(2, 40))
        features = targets / 1000 @ weights + rng.normal(0, 0.02, (len(targets), 40))
        features[::30] += 50  # one blink-like frame per point

        x, y, alpha, error = vision.fit_calibration(features, targets)

        self.assertLessEqual(len(x), len(features) - len(points))
        self.assertLess(np.abs(x).max(), 20)
        self.assertIn(alpha, vision.ALPHAS)
        self.assertLess(error, 120)
        self.assertEqual(len(x), len(y))


class CameraChoiceTests(unittest.TestCase):
    cameras = [{"index": 0, "width": 1280, "height": 720}, {"index": 1, "width": 1920, "height": 1080}]

    def test_prefers_the_sharper_usb_camera_unless_one_was_chosen(self):
        self.assertEqual(vision.preferred_camera(self.cameras), 1)
        self.assertEqual(vision.preferred_camera(self.cameras, saved=0), 0)
        self.assertEqual(vision.preferred_camera(self.cameras[:1], saved=1), 0)
        self.assertEqual(vision.preferred_camera([]), 0)


class HeadHintTests(unittest.TestCase):
    def test_asks_to_return_to_the_calibrated_position(self):
        reference = [0.5, 0.5, 0.2]
        self.assertIsNone(vision.head_hint(reference, (0.52, 0.52, 0.21)))
        self.assertEqual(vision.head_hint(reference, (0.65, 0.5, 0.2)), "right")
        self.assertEqual(vision.head_hint(reference, (0.5, 0.65, 0.2)), "up")
        self.assertEqual(vision.head_hint(reference, (0.5, 0.5, 0.3)), "back")
        self.assertEqual(vision.head_hint(reference, (0.5, 0.5, 0.1)), "closer")
        self.assertIsNone(vision.head_hint(None, (0.5, 0.5, 0.2)))


if __name__ == "__main__":
    unittest.main()


class SuperviseTest(unittest.TestCase):
    def test_restarts_after_a_crash_and_stops_after_a_clean_exit(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            marker = root / "ran-once"
            script = root / "flaky.py"
            script.write_text(
                "import os, pathlib\n"
                f"marker = pathlib.Path(r'{marker}')\n"
                "if not marker.exists():\n"
                "    marker.write_text('x')\n"
                "    os._exit(3)\n"
                "print('second run')\n",
                encoding="utf-8",
            )
            with patch("backend.supervise.time.sleep"):
                code = supervise.main(script, root / "server.log")
            log = (root / "server.log").read_text(encoding="utf-8")
        self.assertEqual(code, 0)
        self.assertIn("server exited with code 3", log)
        self.assertIn("second run", log)

    def test_gives_up_when_the_server_cannot_start(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with patch("backend.supervise.subprocess.call", return_value=1) as call, \
                    patch("backend.supervise.time.sleep"):
                code = supervise.main(root / "server.py", root / "server.log")
        self.assertEqual(code, 1)
        self.assertEqual(call.call_count, supervise.MAX_QUICK_FAILURES)


class WindowTitleTest(unittest.TestCase):
    def test_only_the_app_window_matches(self):
        self.assertTrue(window.is_eyecan_title("EyeCan - תקשורת במבט"))
        self.assertTrue(window.is_eyecan_title("\u202bEyeCan - תקשורת במבט\u202c"))
        self.assertFalse(window.is_eyecan_title("EyeCan - סייר הקבצים"))
        self.assertFalse(window.is_eyecan_title("מערכת EyeCan לחולי ALS - Visual Studio Code"))

    def test_title_matches_the_page(self):
        page = (Path(__file__).resolve().parents[1] / "frontend" / "index.html").read_text(encoding="utf-8")
        self.assertIn(f"<title>{window.PAGE_TITLE}</title>", page)
