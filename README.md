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

Open the local URL printed by Vite (normally `http://localhost:5173`). In **Settings**, select a calibration workflow; it connects to the local EyeTrax service if needed. The service listens only on `127.0.0.1:8765`.

On first use, select a calibration workflow in Settings. EyeTrax opens its own fullscreen calibration window; the user looks at the points while a helper starts the workflow. Press `Esc` in that window to cancel. A successful model is saved locally to `backend\models\gaze-model.pkl` and reused on later starts. The supported workflows are 5-point, 9-point, dense-grid, and Lissajous.

Webcam frames are processed locally by EyeTrax and are never sent to a remote service. If EyeTrax's FaceLandmarker task is not already cached, EyeTrax may download that model file once; image frames and gaze data remain local.

## Verify

```powershell
Set-Location C:\Users\elade\Downloads\EyeCan\frontend
npm test
npm run build

Set-Location C:\Users\elade\Downloads\EyeCan
.\eyetrax\.venv\Scripts\python.exe -m unittest discover -s backend -p "test_*.py" -v
```
