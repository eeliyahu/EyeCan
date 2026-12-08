"""Real browser full screen (F11) for the EyeCan window.

A web page may only request full screen from a click, and cannot leave F11 mode at all.
The local server can, so gaze selections and Esc work too.
"""
from __future__ import annotations

import ctypes
import sys
import time

VK_F11 = 0x7A
KEY_UP = 0x0002
# The page title (frontend/index.html). Other windows, such as the project folder in
# Explorer or an editor, also mention EyeCan, so the whole title has to match.
PAGE_TITLE = "EyeCan - תקשורת במבט"
# Browsers with a right-to-left interface wrap titles in invisible direction marks.
DIRECTION_MARKS = dict.fromkeys(map(ord, "\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069"))


def is_eyecan_title(title: str) -> bool:
    return title.translate(DIRECTION_MARKS).startswith(PAGE_TITLE)


def window_control(action: str) -> dict[str, bool]:
    """action: query, enter or exit. Only ever acts on a foreground EyeCan window."""
    if sys.platform != "win32":
        return {"ok": False, "fullscreen": False}
    from ctypes import wintypes

    class MonitorInfo(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("monitor", wintypes.RECT),
                    ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    user32.MonitorFromWindow.restype = wintypes.HANDLE
    user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.POINTER(MonitorInfo)]

    window = user32.GetForegroundWindow()
    title = ctypes.create_unicode_buffer(256)
    if window:
        user32.GetWindowTextW(window, title, 256)
    if not is_eyecan_title(title.value):
        return {"ok": False, "fullscreen": False}

    def is_fullscreen() -> bool:
        rect = wintypes.RECT()
        info = MonitorInfo()
        info.size = ctypes.sizeof(info)
        user32.GetWindowRect(window, ctypes.byref(rect))
        user32.GetMonitorInfoW(user32.MonitorFromWindow(window, 2), ctypes.byref(info))
        screen = info.monitor
        return (rect.left <= screen.left and rect.top <= screen.top
                and rect.right >= screen.right and rect.bottom >= screen.bottom)

    state = is_fullscreen()
    if (action == "enter" and not state) or (action == "exit" and state):
        user32.keybd_event(VK_F11, 0, 0, 0)
        user32.keybd_event(VK_F11, 0, KEY_UP, 0)
        time.sleep(0.6)
        state = is_fullscreen()
    return {"ok": True, "fullscreen": state}
