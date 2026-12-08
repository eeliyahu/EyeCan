# MediaPipe Face Landmarker — improved calibration POC

A standalone browser experiment based on the official MediaPipe Tasks Vision Face Landmarker Web API. This version improves the custom gaze-mapping layer; it does not change what MediaPipe itself outputs.

## What changed

- 16-point 4x4 calibration grid, inset from the screen edges.
- Collects many valid video-frame samples at each target instead of reducing each target to one median feature vector.
- Uses median/MAD outlier rejection to reduce blink transitions and unstable landmark frames.
- Uses a ridge-regularized quadratic regression for the four iris-relative eye features, plus linear head-pose proxies (yaw, pitch and roll).
- Normalizes feature dimensions before fitting to improve numerical conditioning.
- Uses an adaptive One Euro filter for cursor smoothing: more smoothing while still, less lag during faster movement.
- Keeps six separate validation targets that are not used during calibration; each validation point uses the median of multiple predictions.

## Important limitations

MediaPipe Face Landmarker detects facial landmarks; it does not output screen gaze coordinates. All gaze-to-screen estimation in this project is custom experimental code. The added pose features are geometric proxies from facial landmarks, not a medically or physically calibrated head-pose measurement. A quadratic model may improve some users' results and worsen others'; compare validation errors rather than assuming it is better.

This is a feasibility experiment only, not a clinically validated AAC input device. Do not use it as the sole access method without extensive user testing and a reliable fallback.

## Requirements

- Node.js 18+ (Node 20 LTS recommended)
- Chrome or Edge
- Webcam permission
- Internet access on first run (npm package, MediaPipe WASM and model)

## Run on Windows PowerShell

```powershell
npm install
npm run dev
```

Open the localhost URL printed by Vite, usually `http://localhost:5173`.

## Test flow

1. Click **התחל — הפעל מצלמה** and allow camera access.
2. Wait for the camera and model to become ready.
3. Click **התחל כיול במסך מלא**.
4. Look at each of the 16 red targets in turn. Hold your gaze still; no clicking is needed.
5. The green cursor appears after calibration.
6. Click **בדיקת דיוק** to run six independent validation points. The app reports mean and maximum pixel error.
7. Click **כיול מחדש** if you change your seating, camera position, lighting or head position.

## Practical testing tips

- Sit at a comfortable, repeatable distance and keep the webcam fixed.
- Keep the whole face visible and avoid strong backlighting or reflections on glasses.
- During calibration, look directly at the center of each target, not at the cursor or camera preview.
- Compare the validation mean/max error across repeated runs under the same conditions.
- If the cursor jitters, the One Euro filter may help stability; if it consistently misses in one area, the calibration model/features are the likely issue.

## Implementation notes

- Uses `FaceLandmarker` in `VIDEO` mode and calls `detectForVideo()` on new video frames.
- Runs on the main thread to avoid the earlier `ModuleFactory not set` Worker initialization issue.
- Uses iris centers and eye landmarks to derive eye-relative horizontal/vertical features. Adds rough yaw/pitch/roll proxies from nose, eye, forehead and chin landmarks.
- No face images, landmarks or calibration data are uploaded or saved by this app.

## Official references

- https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js
- https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker
- https://developers.google.com/edge/api/mediapipe/js/tasks-vision.facelandmarker
