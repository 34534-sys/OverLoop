"""ffmpeg command lines: narration track, final MP4, poster frame."""
from __future__ import annotations

from pathlib import Path
from typing import List


def audio_track(wavs: List[Path], audio: List[float], slots: List[float], out: Path) -> List[str]:
    """Each step's narration padded with silence to the step's on-screen length, then joined."""
    cmd = ["ffmpeg", "-y", "-loglevel", "error"]
    for w in wavs:
        cmd += ["-i", str(w)]
    chains = [f"[{i}:a]aresample=44100,apad=whole_dur={slot}[a{i}]" for i, slot in enumerate(slots)]
    joined = "".join(f"[a{i}]" for i in range(len(wavs)))
    graph = ";".join(chains) + f";{joined}concat=n={len(wavs)}:v=0:a=1[out]"
    return cmd + ["-filter_complex", graph, "-map", "[out]", str(out)]


def mux(video: Path, audio: Path, out: Path, start: float = 0.0) -> List[str]:
    """start skips the off-camera part of the recording (sign-in before the first step)."""
    trim = ["-ss", f"{start:.2f}".rstrip("0").rstrip(".") if start else "0"]
    return ["ffmpeg", "-y", "-loglevel", "error", *trim, "-i", str(video), "-i", str(audio),
            "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "slow", "-crf", "28",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-shortest",
            "-movflags", "+faststart", str(out)]


def poster(video: Path, out: Path) -> List[str]:
    return ["ffmpeg", "-y", "-loglevel", "error", "-ss", "1", "-i", str(video), "-frames:v", "1", "-q:v", "4", str(out)]
