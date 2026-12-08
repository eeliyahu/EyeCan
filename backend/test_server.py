import unittest
from unittest.mock import Mock, patch

from backend.server import (
    map_screen_to_viewport,
    probe_camera_frame,
    validate_viewport,
)


class ViewportMappingTests(unittest.TestCase):
    def test_maps_fullscreen_display_coordinates(self):
        viewport = validate_viewport({
            "width": 1920,
            "height": 1080,
            "screen_x": 0,
            "screen_y": 0,
            "outer_height": 1080,
            "dpr": 1,
        })

        self.assertEqual(
            map_screen_to_viewport(960, 540, viewport, (1920, 1080)),
            (0.5, 0.5),
        )

    def test_accounts_for_window_position_browser_chrome_and_dpi(self):
        viewport = validate_viewport({
            "width": 800,
            "height": 600,
            "screen_x": 100,
            "screen_y": 50,
            "outer_height": 650,
            "dpr": 2,
        })

        self.assertEqual(
            map_screen_to_viewport(1000, 800, viewport, (1920, 1080)),
            (0.5, 0.5),
        )

    def test_outside_gaze_is_invalid_not_clamped(self):
        viewport = validate_viewport({
            "width": 800,
            "height": 600,
            "screen_x": 0,
            "screen_y": 0,
            "outer_height": 600,
            "dpr": 1,
        })

        self.assertIsNone(map_screen_to_viewport(900, 300, viewport, (1920, 1080)))

    def test_rejects_invalid_viewport_dimensions_and_nonfinite_values(self):
        with self.assertRaisesRegex(ValueError, "dimensions"):
            validate_viewport({
                "width": 0,
                "height": 600,
                "screen_x": 0,
                "screen_y": 0,
                "outer_height": 600,
                "dpr": 1,
            })

        with self.assertRaisesRegex(ValueError, "finite"):
            validate_viewport({
                "width": 800,
                "height": float("nan"),
                "screen_x": 0,
                "screen_y": 0,
                "outer_height": 600,
                "dpr": 1,
            })


class CameraProbeTests(unittest.TestCase):
    @patch("backend.server.open_camera")
    def test_releases_camera_after_a_valid_frame(self, open_camera_mock):
        camera = Mock()
        camera.read.return_value = (True, object())
        open_camera_mock.return_value = camera

        probe_camera_frame(0)

        camera.release.assert_called_once_with()

    @patch("backend.server.open_camera")
    def test_reports_camera_that_opens_without_returning_frames(self, open_camera_mock):
        camera = Mock()
        camera.read.return_value = (False, None)
        open_camera_mock.return_value = camera

        with self.assertRaisesRegex(RuntimeError, "returned no frame"):
            probe_camera_frame(0)

        camera.release.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
