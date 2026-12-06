# Tutorial videos (วิดีโอสอนใช้)

Records the four how-to clips shown on `/help` from the real website, with a Thai voice-over and captions.
The voice is **NECTEC Vaja** (AI for Thai) by default; `--voice say` uses the offline macOS Kanya voice instead. Spec: `docs/superpowers/specs/2026-12-05-tutorial-videos-design.md`.

## Re-record after the pages change
1. Start the local stack: Go API on :8080 with `AUTH_MODE=dev SEED_DEMO=true`, the vision service, and the web dev
   server on :3100.
2. For the `scan` clip, put two real photos of an old phone in `assets/` (`phone-screen.jpg`, `phone-back.jpg`).
3. Run:

```bash
export AIFORTHAI_API_KEY=...   # your AI for Thai key (never commit it); PATHUMMA_API_KEY also works
python3 record.py              # all clips, Vaja voice
python3 record.py --only track # one clip
python3 record.py --speaker 1  # try another Vaja voice
python3 record.py --voice say  # offline macOS voice, no key needed
```

Each step's narration must be 300 characters or fewer (Vaja's per-request limit).

Output: `apps/web/public/videos/<id>.mp4`, `.vtt`, `.jpg` and `manifest.json`. The help page shows only clips
listed in the manifest. A failed step stops that clip and keeps the previous files.

## Edit what is said or shown
Each clip is `scripts/<id>.json`: steps with `say` (the narration) and `do` (`goto`, `click`, `fill`, `select`,
`upload`, `scroll`, `wait`) on a `target` (`{role, name}`, `{label}` or `{text}`). Set `"highlight": true` to ring it.

## Tests
```bash
python3 -m unittest
```

Needs Python 3.9+, `pip install -r requirements.txt` and `playwright install chromium`, ffmpeg, and macOS for `say`.
The recording signs in off camera with demo accounts, so no real personal data appears in the clips.
