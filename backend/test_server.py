import os
import unittest
from pathlib import Path
import tempfile
from unittest.mock import MagicMock, Mock, patch

from backend.server import (
    ALLOWED_ORIGINS,
    calibration_points,
    load_ntfy_env,
    NTFY_TLS,
    map_screen_to_viewport,
    probe_camera_frame,
    publish_ntfy,
    NtfyConfigurationError,
    NtfyPublishError,
    validate_viewport,
    viewport_point_to_screen,
    TrackerWorker,
)


class ChromeExtensionOriginTests(unittest.TestCase):
    def test_server_accepts_the_extension_id_derived_from_its_manifest_key(self):
        import base64
        import hashlib
        import json

        manifest_path = Path(__file__).resolve().parents[1] / "chrome-extension" / "manifest.json"
        key = json.loads(manifest_path.read_text(encoding="utf-8"))["key"]
        digest = hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
        extension_id = "".join(chr(ord("a") + int(c, 16)) for c in digest)
        self.assertIn(f"chrome-extension://{extension_id}", ALLOWED_ORIGINS)
        self.assertEqual(
            sum(origin.startswith("chrome-extension://") for origin in ALLOWED_ORIGINS), 1)


class NtfyEnvFileTests(unittest.TestCase):
    def test_loads_local_settings_without_overriding_process_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            env_path.write_text(
                'NTFY_TOPIC="local-topic"\n'
                "NTFY_BASE_URL=https://ntfy.sh\n"
                "NTFY_TOKEN=local-token\n",
                encoding="utf-8",
            )
            with patch.dict(os.environ, {"NTFY_TOPIC": "process-topic"}, clear=True):
                load_ntfy_env(env_path)

                self.assertEqual(os.environ["NTFY_TOPIC"], "process-topic")
                self.assertEqual(os.environ["NTFY_BASE_URL"], "https://ntfy.sh")
                self.assertEqual(os.environ["NTFY_TOKEN"], "local-token")

    def test_reports_malformed_local_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            env_path = Path(directory) / ".env"
            env_path.write_text("invalid-line\n", encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "expected NAME=VALUE"):
                load_ntfy_env(env_path)


class NtfyPublishingTests(unittest.TestCase):
    @patch("backend.server.urlopen")
    def test_publishes_utf8_message_with_auth_and_urgent_priority(self, urlopen_mock):
        response = MagicMock()
        response.__enter__.return_value.status = 200
        urlopen_mock.return_value = response
        environment = {
            "NTFY_TOPIC": "test-topic",
            "NTFY_BASE_URL": "https://ntfy.example",
            "NTFY_TOKEN": "test-token",
        }

        with patch.dict(os.environ, environment, clear=True):
            publish_ntfy("אני צריכה עזרה", "urgent")

        request = urlopen_mock.call_args.args[0]
        self.assertEqual(request.full_url, "https://ntfy.example/test-topic")
        self.assertEqual(request.data, "אני צריכה עזרה".encode("utf-8"))
        self.assertEqual(request.get_header("Authorization"), "Bearer test-token")
        self.assertEqual(request.get_header("Priority"), "5")
        self.assertEqual(request.get_header("Tags"), "rotating_light")
        urlopen_mock.assert_called_once_with(request, timeout=8, context=NTFY_TLS)

    def test_missing_topic_fails_as_unconfigured(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(NtfyConfigurationError, "NTFY_TOPIC"):
                publish_ntfy("אני רעב")

    @patch("backend.server.urlopen")
    def test_http_failure_is_reported_without_claiming_success(self, urlopen_mock):
        from urllib.error import HTTPError

        urlopen_mock.side_effect = HTTPError(
            "https://ntfy.example/topic", 503, "Unavailable", {}, None
        )
        with patch.dict(
            os.environ,
            {"NTFY_TOPIC": "topic", "NTFY_BASE_URL": "https://ntfy.example"},
            clear=True,
        ):
            with self.assertRaisesRegex(NtfyPublishError, "HTTP 503"):
                publish_ntfy("אני צמא")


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
        self.assertEqual(viewport_point_to_screen(0.5, 0.5, viewport), (1000, 800))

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


class CalibrationPointTests(unittest.TestCase):
    def test_existing_calibration_patterns_stay_inside_the_app_viewport(self):
        expected_counts = {"5p": 5, "9p": 9, "dense": 25, "lissajous": 300}

        for method, expected_count in expected_counts.items():
            with self.subTest(method=method):
                points = calibration_points(method, 1600, 900)
                self.assertEqual(len(points), expected_count)
                self.assertTrue(all(0.1 <= x <= 0.9 for x, _ in points))
                self.assertTrue(all(0.1 <= y <= 0.9 for _, y in points))

    def test_five_point_pattern_starts_at_center_then_corners(self):
        self.assertEqual(
            calibration_points("5p", 1000, 800),
            [(0.5, 0.5), (0.1, 0.1), (0.1, 0.9), (0.9, 0.1), (0.9, 0.9)],
        )

    def test_inline_calibration_samples_and_trains_with_viewport_screen_targets(self):
        worker = TrackerWorker()
        estimator = Mock()
        estimator.extract_features.return_value = ([1.0, 2.0], False)
        camera = Mock()
        camera.read.return_value = (True, object())
        viewport = {
            "width": 800.0,
            "height": 600.0,
            "screen_x": 100.0,
            "screen_y": 50.0,
            "outer_height": 650.0,
            "dpr": 2.0,
        }
        clock = [0.0]

        def advance_clock():
            clock[0] += 0.05
            return clock[0]

        with tempfile.TemporaryDirectory() as model_dir:
            model_path = Path(model_dir) / "gaze-model.pkl"
            with patch.object(worker, "_is_calibrated", side_effect=[False, True]), \
                    patch("backend.server.MODEL_PATH", model_path), \
                    patch("backend.server.time.monotonic", side_effect=advance_clock):
                calibrated, cancelled = worker._run_calibration(
                    estimator, "5p", camera, viewport
                )

        self.assertTrue(calibrated)
        self.assertFalse(cancelled)
        estimator.train.assert_called_once()
        estimator.save_model.assert_called_once_with(model_path)
        sampled_targets = estimator.train.call_args.args[1]
        self.assertEqual(tuple(sampled_targets[0]), (1000, 800))


if __name__ == "__main__":
    unittest.main()
