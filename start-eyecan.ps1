# Starts the eye tracking server, the web app, and opens it full screen in Edge.
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$python = Join-Path $root 'eyetrax\.venv\Scripts\python.exe'
$url = 'http://localhost:5173'

if (-not (Test-Path $python)) { throw "Missing $python - see README.md (setup)." }
if (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) {
    throw 'Run "npm install" inside the frontend folder first.'
}

function Test-Port($port) {
    [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# Always start a fresh tracking server, so a newly plugged camera is found.
# The supervisor goes first, otherwise it would restart the server being stopped.
foreach ($script in 'supervise.py', 'server.py') {
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -like "*backend\$script*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false -ErrorAction SilentlyContinue }
}
$deadline = (Get-Date).AddSeconds(10)
while ((Test-Port 8765) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
if (-not (Test-Port 8765)) {
    # The supervisor restarts the server if a camera driver crashes it (log: backend\server.log).
    Start-Process $python -ArgumentList "`"$root\backend\supervise.py`"" -WorkingDirectory $root -WindowStyle Minimized
}
if (-not (Test-Port 5173)) {
    Start-Process cmd.exe -ArgumentList '/c', 'npm run dev -- --port 5173 --strictPort' -WorkingDirectory (Join-Path $root 'frontend') -WindowStyle Minimized
}

$deadline = (Get-Date).AddSeconds(60)
while (-not ((Test-Port 8765) -and (Test-Port 5173))) {
    if ((Get-Date) -gt $deadline) { throw 'Servers did not start. Check the minimized windows.' }
    Start-Sleep -Milliseconds 500
}

if ($NoBrowser) { return }

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
          "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { Start-Process $url; return }

# A separate profile makes the flags apply even if Edge is already open.
# Autoplay is allowed so that speech works from a gaze selection (no click).
Start-Process $edge -ArgumentList @(
    "--app=$url",
    '--start-fullscreen',
    '--autoplay-policy=no-user-gesture-required',
    "--user-data-dir=`"$env:LOCALAPPDATA\EyeCanBrowser`"",
    '--no-first-run',
    '--no-default-browser-check'
)
