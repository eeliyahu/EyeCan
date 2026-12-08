# EyeCan

The new React + Python implementation lives beside the original `FrontApp/` and does not modify it.

## Run locally on Windows

Install the frontend dependencies once:

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan\frontend
npm install
```

Install the WebSocket server dependency into the existing EyeTrax environment once. This does not install or upgrade EyeTrax:

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan
.\eyetrax\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

Start the backend in one PowerShell window:

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan
.\eyetrax\.venv\Scripts\python.exe backend\server.py
```

Start the frontend in a second PowerShell window:

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan\frontend
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). On a fresh browser profile, Settings opens automatically and asks for an initial gaze calibration; once EyeTrax reports a saved calibration model, the app remembers that setup and opens on the home screen next time. Calibration targets are shown in an in-app black overlay, not a separate EyeTrax window. The service listens only on `127.0.0.1:8765`.

On first use, select a calibration workflow in Settings and follow the moving target inside the app; use **ביטול הכיול** to stop. After a successful or cancelled calibration, the app returns to the previous screen automatically. A successful model is saved locally to `backend\models\gaze-model.pkl` and reused on later starts. The supported workflows are 5-point, 9-point, dense-grid, and Lissajous. When gaze tracking is active, a green dot shows the smoothed EyeTrax gaze position; it disappears when tracking is lost. Mouse clicks activate buttons immediately, while dwell activation is reserved for gaze input.

The app is constrained to one viewport with page scrolling disabled. Browsers block fullscreen until a user gesture, so the app requests fullscreen on the first pointer or keyboard interaction; the fullscreen control is available in Settings for manual entry/exit. The green gaze indicator is off by default and can be enabled in Settings. Default dwell times are 1 second for regular choices and 0.5 seconds for keyboard keys.

Webcam frames are processed locally by EyeTrax and are never sent to a remote service. If EyeTrax's FaceLandmarker task is not already cached, EyeTrax may download that model file once; image frames and gaze data remain local.

## Caregiver notifications (ntfy)

When a user speaks an AAC phrase (including a completed keyboard message) or confirms the help prompt, the backend can send the phrase to caregivers through ntfy. Help notifications use urgent priority. Typing individual keyboard characters, navigation, and settings do not generate alerts. A help alert does **not** contact emergency services.

The backend sends each spoken AAC phrase to `<NTFY_BASE_URL>/<NTFY_TOPIC>` using a standard HTTP POST (for example, `https://ntfy.sh/<topic>`). No ntfy account or API key is required for public `ntfy.sh`; the topic itself acts like a password, so choose a new hard-to-guess topic and have caregivers subscribe to it in the ntfy Android/iOS app. The backend reads these settings from `backend\.env` (or from process environment variables, which take precedence). Settings in `test_server.py` are test-only and never configure the running app.

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan
if (-not (Test-Path backend\.env)) { Copy-Item backend\.env.example backend\.env }
notepad backend\.env
.\eyetrax\.venv\Scripts\python.exe backend\server.py
```

Set `NTFY_BASE_URL=https://ntfy.sh`, replace the example topic, and set `NTFY_TOKEN` to a fresh token if you need authenticated publishing (otherwise leave it empty for public `ntfy.sh`). The backend sends the token as `Authorization: Bearer ...` and only permits it over HTTPS. In the ntfy app, subscribe to the same server and topic. Anyone who knows a public topic can read or publish to it, and notification content is sent to that server; do not send sensitive medical details through a public topic. For private AAC messages, use a private ntfy server with access controls and HTTPS. The `.env` file is git-ignored; never commit or share its token. If a topic or token has already been exposed, revoke it and create new ones.

Start the frontend separately in a second PowerShell window.

If ntfy is not configured or the server cannot be reached, the AAC phrase is still spoken locally and the app reports that the alert was not sent. A real caregiver delivery test requires configuring a topic and confirming receipt in the ntfy app.

## Verify

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan\frontend
npm test
npm run build

Set-Location C:\Users\elade\Downloads\EyeCan
.\eyetrax\.venv\Scripts\python.exe -m unittest discover -s backend -p "test_*.py" -v
```
