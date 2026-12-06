"""Thai narration. Only macOS `say -v Kanya` is built; another voice can implement the same render()."""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Callable, List

Runner = Callable[[List[str]], str]


def _run(cmd: List[str]) -> str:
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout


def duration(path: Path, run: Runner = _run) -> float:
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)])
    return float(out.strip())


class SayVoice:
    def __init__(self, rate: int = 170, voice: str = "Kanya", run: Runner = _run):
        self.rate, self.voice, self.run = rate, voice, run

    def render(self, text: str, out: Path) -> float:
        """Speaks text into a 22.05 kHz mono WAV and returns its length in seconds."""
        self.run(["say", "-v", self.voice, "-r", str(self.rate), "--data-format=LEI16@22050", "-o", str(out), text])
        return duration(out, self.run)


# ---- NECTEC Vaja (AI for Thai) ----

import json
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse
from typing import Dict, Optional, Tuple

Http = Callable[[str, str, Dict[str, str], Optional[bytes]], Tuple[int, bytes]]

VAJA_URL = "https://api.aiforthai.in.th/vaja9/synth_audiovisual"
VAJA_MAX_CHARS = 300  # per request, as in the official aift client


def _http(method: str, url: str, headers: Dict[str, str], body: Optional[bytes] = None) -> Tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class VajaVoice:
    """Thai neural TTS from NECTEC via AI for Thai: synthesise, then download the WAV it points to."""

    def __init__(self, key: str, speaker: int = 0, http: Http = _http, run: Runner = _run, retries: int = 3):
        if not key:
            raise ValueError("Vaja needs an AI for Thai API key (AIFORTHAI_API_KEY)")
        self.key, self.speaker, self.http, self.run, self.retries = key, speaker, http, run, retries

    def _headers(self) -> Dict[str, str]:
        return {"Apikey": self.key, "X-lib": "ai4thai-lib", "Content-Type": "application/json"}

    def render(self, text: str, out: Path) -> float:
        if len(text) > VAJA_MAX_CHARS:
            raise ValueError(f"narration is {len(text)} characters; Vaja takes at most {VAJA_MAX_CHARS} per step")
        body = json.dumps({"input_text": text, "speaker": self.speaker, "phrase_break": 0, "audiovisual": 0}).encode()
        status, raw = self.http("POST", VAJA_URL, self._headers(), body)
        if status != 200:
            raise RuntimeError(f"Vaja synthesis failed: HTTP {status}")
        try:
            wav_url = json.loads(raw)["wav_url"]
        except (ValueError, KeyError):
            raise RuntimeError("Vaja synthesis failed: no wav_url in the reply")
        if urlparse(wav_url).hostname != "api.aiforthai.in.th":  # never send the key elsewhere
            raise RuntimeError(f"Vaja returned an unexpected audio host: {urlparse(wav_url).hostname}")
        for attempt in range(self.retries):  # the file can take a moment to appear
            status, audio = self.http("GET", wav_url, self._headers(), None)
            if status == 200 and audio:
                Path(out).write_bytes(audio)
                return duration(Path(out), self.run)
            if attempt + 1 < self.retries and self.http is _http:
                time.sleep(2)
        raise RuntimeError(f"Vaja audio download failed: HTTP {status}")
