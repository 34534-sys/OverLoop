#!/usr/bin/env python3
"""Records Over-Loop tutorial clips from the running site with a Thai voice-over.

    python3 record.py                 # all clips in scripts/
    python3 record.py --only track    # one clip

Needs the local stack running (web on :3100, API on :8080 with AUTH_MODE=dev, demo data),
ffmpeg, macOS `say` with the Kanya voice, and Playwright with Chromium.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from tutorial import ffmpeg, timing, tts, vtt
from tutorial.keys import load_key
from tutorial.script import Clip, ScriptError, Step, load_clip

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DEMO_PHONES = {"citizen": "0800000003", "officer": "0800000007"}
# Where "ใช้ตำแหน่งปัจจุบัน" lands: a field in ฉะเชิงเทรา, the demo officer's province.
DEMO_PLACE = {"latitude": 13.69, "longitude": 101.07}
OVERLAY = (HERE / "tutorial" / "overlay.js").read_text(encoding="utf-8")


def dev_token(api: str, role: str) -> str:
    req = urllib.request.Request(f"{api}/api/v1/auth/dev-login", data=json.dumps({"phone": DEMO_PHONES[role]}).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)["token"]


def check_files(clip: Clip) -> None:
    for s in clip.steps:
        for f in s.files:
            if not (HERE / f).is_file():
                raise ScriptError(f"{clip.id}: missing {f}. Put a real photo there (see README); fake images are not used.")


def locate(page, target: dict):
    """First *visible* match: pages also hold hidden copies (map lists, closed menus)."""
    if "label" in target:
        loc = page.get_by_label(target["label"], exact=False)
        if "ถ่ายรูป" in target["label"]:  # file inputs are visually hidden inside their label
            return loc.first
    elif "text" in target:
        loc = page.get_by_text(target["text"], exact=False)
    elif "name" in target:
        loc = page.get_by_role(target["role"], name=target["name"], exact=bool(target.get("exact")))
    else:
        loc = page.get_by_role(target["role"])
    return loc.filter(visible=True).first


def perform(page, base: str, step: Step) -> None:
    if step.do == "goto":
        page.goto(base + step.path, wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle", timeout=15000)
        page.evaluate(OVERLAY)
        return
    if step.do == "wait":
        return
    if step.do == "scroll":
        if step.target:
            el = locate(page, step.target)
            el.scroll_into_view_if_needed(timeout=10000)
            if step.highlight:
                page.evaluate("r => window.__tutorial && window.__tutorial.ring(r)", el.bounding_box())
        else:
            page.mouse.wheel(0, 500)
        return
    el = locate(page, step.target)
    el.scroll_into_view_if_needed(timeout=10000)
    if step.highlight:
        page.evaluate("r => window.__tutorial && window.__tutorial.ring(r)", el.bounding_box())
    if step.do == "click":
        if step.highlight:
            page.wait_for_timeout(700)  # let viewers see what is about to be pressed
        url = page.url
        el.click(timeout=10000)
        page.wait_for_timeout(300)
        if page.url != url:
            page.wait_for_load_state("networkidle", timeout=15000)
            page.evaluate(OVERLAY)
        # The page has changed under the ring (new page or new content): hide it.
        page.evaluate("() => window.__tutorial && window.__tutorial.ring(null)")
    elif step.do == "fill":
        el.fill("")
        el.type(step.value, delay=90)
    elif step.do == "select":
        el.select_option(label=step.value)
    elif step.do == "upload":
        el.set_input_files([str(HERE / f) for f in step.files])


def record(clip: Clip, base: str, api: str, out_dir: Path, voice) -> dict:
    from playwright.sync_api import sync_playwright

    check_files(clip)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        wavs, audio = [], []
        for i, s in enumerate(clip.steps):
            w = tmp / f"{i:02d}.wav"
            audio.append(voice.render(s.say, w))
            wavs.append(w)
        timing.check_length(audio)
        slots = [timing.step_seconds(a) + s.seconds for a, s in zip(audio, clip.steps)]

        with sync_playwright() as p:
            browser = p.chromium.launch()
            # Playwright pads (never scales up) a video larger than the viewport, so the sizes match.
            size = {"width": 390, "height": 844}
            ctx = browser.new_context(viewport=size, device_scale_factor=2, is_mobile=True,
                                      has_touch=True, locale="th-TH", timezone_id="Asia/Bangkok", color_scheme="light",
                                      geolocation=DEMO_PLACE, permissions=["geolocation"],
                                      record_video_dir=str(tmp), record_video_size=size)
            ctx.add_init_script(OVERLAY)
            if clip.login:
                ctx.add_init_script(f"try{{localStorage.setItem('ecocycle.token', {json.dumps(dev_token(api, clip.login))})}}catch(e){{}}")
            page = ctx.new_page()
            t0 = time.monotonic()
            page.goto(base + "/", wait_until="networkidle")  # off camera: warm up, sign in
            first = None
            for i, (s, slot) in enumerate(zip(clip.steps, slots), 1):
                start = time.monotonic()
                first = first or start
                try:
                    page.evaluate("() => window.__tutorial && window.__tutorial.ring(null)")
                    page.evaluate("t => window.__tutorial && window.__tutorial.caption(t)", s.say)
                    perform(page, base, s)
                    page.evaluate("t => window.__tutorial && (window.__tutorial.caption(t), 0)", s.say)
                except Exception as e:  # stop this clip; previous files stay
                    browser.close()
                    raise ScriptError(f"{clip.id} step {i} ({s.do} {s.target or s.path}): {e}") from e
                left = slot - (time.monotonic() - start)
                if left > 0:
                    page.wait_for_timeout(int(left * 1000))
                page.evaluate("() => window.__tutorial && window.__tutorial.ring(null)")
            video = Path(page.video.path())
            ctx.close()
            browser.close()

        run = lambda cmd: subprocess.run(cmd, check=True)
        narration = tmp / "narration.wav"
        run(ffmpeg.audio_track(wavs, audio, slots, narration))
        mp4, vtt_file, jpg = tmp / f"{clip.id}.mp4", tmp / f"{clip.id}.vtt", tmp / f"{clip.id}.jpg"
        run(ffmpeg.mux(video, narration, mp4, start=first - t0))
        run(ffmpeg.poster(mp4, jpg))
        cues = timing.cues([s.say for s in clip.steps], audio)
        # Wait steps add hold time after the caption; shift later cues accordingly.
        shift = 0.0
        for c, s in zip(cues, clip.steps):
            c.start += shift
            c.end += shift
            shift += s.seconds
        vtt_file.write_text(vtt.render(cues), encoding="utf-8")
        out_dir.mkdir(parents=True, exist_ok=True)
        for f in (mp4, vtt_file, jpg):  # replace only after everything succeeded
            shutil.move(str(f), out_dir / f.name)
    return {"id": clip.id, "title": clip.title, "seconds": round(sum(slots), 1),
            "bytes": (out_dir / f"{clip.id}.mp4").stat().st_size}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://localhost:3100")
    ap.add_argument("--api", default="http://localhost:8080")
    ap.add_argument("--only", action="append")
    ap.add_argument("--voice", choices=["vaja", "say"], default="vaja",
                    help="vaja = NECTEC Vaja via AI for Thai (needs AIFORTHAI_API_KEY); say = macOS Kanya, offline")
    ap.add_argument("--speaker", type=int, default=0, help="Vaja speaker id")
    ap.add_argument("--rate", type=int, default=165, help="speaking rate for --voice say (words per minute)")
    ap.add_argument("--out", default=str(REPO / "apps" / "web" / "public" / "videos"))
    a = ap.parse_args()
    if a.voice == "vaja":
        key = load_key(os.environ, HERE / ".env.local")
        if not key:
            raise SystemExit("No AI for Thai key: put AIFORTHAI_API_KEY=<key> in tools/tutorial-videos/.env.local "
                             "(git-ignored) or the environment, or run with --voice say")
        make_voice = lambda: tts.VajaVoice(key=key, speaker=a.speaker)
    else:
        make_voice = lambda: tts.SayVoice(rate=a.rate)
    out = Path(a.out)
    manifest_path = out / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"clips": []}
    done = {c["id"]: c for c in manifest["clips"]}
    failed = []
    for path in sorted((HERE / "scripts").glob("*.json")):
        clip = load_clip(path)
        if a.only and clip.id not in a.only:
            continue
        try:
            info = record(clip, a.base, a.api, out, make_voice())
            done[clip.id] = info
            print(f"✓ {clip.id}: {info['seconds']} s, {info['bytes'] / 1e6:.1f} MB")
        except (ScriptError, RuntimeError, ValueError) as e:
            failed.append(clip.id)
            print(f"✗ {e}")
    manifest["clips"] = [done[k] for k in sorted(done)]
    out.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
