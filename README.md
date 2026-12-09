# EyeCan

The new React + Python implementation lives beside the original `FrontApp/` and does not modify it.

## Run (Windows)

Double-click `start-eyecan.bat`. It restarts the tracking server, starts the web app, and opens Edge full screen (Esc or Settings leaves full screen). The tracking server restarts by itself if a camera driver crashes it; its log is `backend\server.log`.

First-time setup on a new computer (Python 3.12 is required by EyeTrax's `numpy<2`):

```powershell
git submodule update --init
pip install uv
python -m uv venv --python 3.12 eyetrax\.venv
python -m uv pip install --python eyetrax\.venv\Scripts\python.exe -e .\eyetrax -r backend\requirements.txt
npm --prefix frontend install
Copy-Item backend\.env.example backend\.env   # then set NTFY_TOPIC (leave NTFY_TOKEN empty for public ntfy.sh)
```

## How it works

- First visit: calibration starts by itself after 15 seconds (13 points). Later visits go straight to the home screen.
- Each camera and resolution has its own calibration (`backend\models\gaze-model-<camera>-<width>x<height>.pkl`). Delete these files to simulate a first visit.
- Settings: precise calibration (13 points), quick calibration (5), drift correction (1 point, for a dot that is consistently off to one side), and switch camera. The sharpest camera is picked automatically; a manual switch is remembered.
- Look at a button for the dwell time to select it (default 1.5 s, keyboard 0.5 s, both adjustable). A blink or a short glance away pauses the timer instead of resetting it.
- A gaze that lands just beside a button snaps to the nearest one. Reading areas never snap.
- The eye button pauses selection: the buttons turn flat, and only the floating controls stay active.
- A dimmed dot means the gaze is outside the screen or uncertain; nothing is selected then.
- The confirmation "sent to the caregiver" appears only after ntfy accepted the message.
- Mouse mode (Settings) has the same dwell behaviour, as a fallback and for head mice.
- Accessibility target: Israeli standard IS 5568 and WCAG 2.2, aiming at AAA. Colour contrast is covered by a test; a full audit has not been done.

Webcam frames are processed locally by EyeTrax and are never sent to a remote service. If EyeTrax's FaceLandmarker task is not already cached, EyeTrax may download that model file once; image frames and gaze data remain local.

## Chrome extension (proof of concept)

`chrome-extension\` lets the same local tracker operate any website in Chrome (or Edge): look at a link, button or field for the dwell time to click or focus it. A gaze bar on the right adds scroll up/down, back and pause. It uses the calibration already saved for the camera, so calibrate once in the EyeCan app first.

1. Start the tracking server (`start-eyecan.bat`, or `.\eyetrax\.venv\Scripts\python.exe backend\server.py`).
2. In Chrome open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `chrome-extension` folder.
3. Click the EyeCan icon and turn eye control on (or press Alt+Shift+E).

The server serves one client at a time: turning the extension on takes the tracker from an open EyeCan app window, and opening the app takes it back (use "Reconnect" in the popup afterwards). The server accepts only this extension: its ID (`jhcjlgbmapdnfeiepacjlnaeeijjeifa`) is fixed by the `key` in its manifest, and `test_server.py` checks it is the one allowed. Chrome's own pages (`chrome://`, the Web Store) cannot be controlled by any extension. Looking at a text field opens a full-screen on-screen keyboard that works like the one in the app: choose a group of letters, then the letter (Hebrew with final letters, English and digits through the language button), plus space, delete, clear, close and send (Enter, which submits a search box). The gaze bar also has a Google button (home page) and a keyboard button that reopens the keyboard for the focused field. Its dwell time is a separate setting in the popup.

## Before a session

Mount the camera centred on top of the screen, put the light in front of the face (not behind), sit about 50-70 cm away, and calibrate in the position you will use.

## Voice

Fixed phrases are pre-recorded Hebrew clips in `frontend\public\voice` (audition page: `http://localhost:5173/voice/listen.html`). To record them again, edit the phrases in `tools\make_voice.py`, set `GOOGLE_TTS_API_KEY` and run the script. Typed messages use the browser's speech voice.

## Caregiver notifications (ntfy)

When a user speaks an AAC phrase (including a completed keyboard message) or confirms the help prompt, the backend can send the phrase to caregivers through ntfy. Help notifications use urgent priority. Typing individual keyboard characters, navigation, and settings do not generate alerts. A help alert does **not** contact emergency services.

The backend sends each spoken AAC phrase to `<NTFY_BASE_URL>/<NTFY_TOPIC>` using a standard HTTP POST (for example, `https://ntfy.sh/<topic>`). No ntfy account or API key is required for public `ntfy.sh`; the topic itself acts like a password, so choose a new hard-to-guess topic and have caregivers subscribe to it in the ntfy Android/iOS app. The backend reads these settings from `backend\.env` (or from process environment variables, which take precedence). Settings in `test_server.py` are test-only and never configure the running app.

```powershell
# from the project folder
if (-not (Test-Path backend\.env)) { Copy-Item backend\.env.example backend\.env }
notepad backend\.env
.\eyetrax\.venv\Scripts\python.exe backend\server.py
```

Set `NTFY_BASE_URL=https://ntfy.sh`, replace the example topic, and set `NTFY_TOKEN` to a fresh token if you need authenticated publishing (otherwise leave it empty for public `ntfy.sh`). The backend sends the token as `Authorization: Bearer ...` and only permits it over HTTPS. In the ntfy app, subscribe to the same server and topic. Anyone who knows a public topic can read or publish to it, and notification content is sent to that server; do not send sensitive medical details through a public topic. For private AAC messages, use a private ntfy server with access controls and HTTPS. The `.env` file is git-ignored; never commit or share its token. If a topic or token has already been exposed, revoke it and create new ones.

Start the frontend separately in a second PowerShell window.

If ntfy is not configured or the server cannot be reached, the AAC phrase is still spoken locally and the app reports that the alert was not sent. A real caregiver delivery test requires configuring a topic and confirming receipt in the ntfy app.

## Verify

```powershell
npm --prefix frontend test
npm --prefix frontend run build
.\eyetrax\.venv\Scripts\python.exe -m unittest backend.test_server backend.test_vision
```
