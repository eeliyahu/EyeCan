"""Record the fixed Hebrew phrases once with Google Cloud TTS (needs GOOGLE_TTS_API_KEY).

The recordings are committed, so the app needs no key and no network to speak them.
Text is vowel-marked (nikud) so that words such as "ra'EV" are not read as "ra'AV".
"""
from __future__ import annotations

import base64
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "frontend" / "public" / "voice"
VOICES = {"m": "he-IL-Chirp3-HD-Charon", "f": "he-IL-Chirp3-HD-Kore"}

PHRASES = {
    "food": ("אֲנִי רָעֵב", "אֲנִי רְעֵבָה"),
    "water": ("אֲנִי צָמֵא", "אֲנִי צְמֵאָה"),
    "bed": ("אֲנִי צָרִיךְ לָנוּחַ", "אֲנִי צְרִיכָה לָנוּחַ"),
    "bath": ("אֲנִי צָרִיךְ לַשֵּׁרוּתִים", "אֲנִי צְרִיכָה לַשֵּׁרוּתִים"),
    "help": ("אֲנִי צָרִיךְ עֶזְרָה דְּחוּפָה", "אֲנִי צְרִיכָה עֶזְרָה דְּחוּפָה"),
    "sent": ("הַהוֹדָעָה נִשְׁלְחָה לַמְּטַפֵּל",) * 2,
    "failed": ("הַהוֹדָעָה לֹא נִשְׁלְחָה",) * 2,
    "calibrated": ("הַכִּיּוּל הֻשְׁלַם",) * 2,
}


def synthesize(text: str, voice: str, key: str) -> bytes:
    body = {
        "input": {"text": text},
        "voice": {"languageCode": "he-IL", "name": voice},
        "audioConfig": {"audioEncoding": "MP3", "speakingRate": 0.92},
    }
    request = urllib.request.Request(
        "https://texttospeech.googleapis.com/v1/text:synthesize",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Goog-Api-Key": key},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return base64.b64decode(json.load(response)["audioContent"])


def main() -> int:
    key = os.environ.get("GOOGLE_TTS_API_KEY", "").strip()
    if not key:
        print("Set GOOGLE_TTS_API_KEY first.")
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[1:])
    for name, texts in PHRASES.items():
        if only and name not in only:
            continue
        for gender, text in zip(("m", "f"), texts):
            target = OUT / f"{name}-{gender}.mp3"
            try:
                target.write_bytes(synthesize(text, VOICES[gender], key))
            except urllib.error.HTTPError as error:
                print(f"{target.name}: HTTP {error.code} {error.read().decode('utf-8', 'replace')[:300]}")
                return 1
            print(f"{target.name}: {target.stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
