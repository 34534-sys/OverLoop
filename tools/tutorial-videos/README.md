# Tutorial videos (วิดีโอสอนใช้)

Records the how-to clips shown on `/help` from the real website, with a Thai voice-over and captions.
Four clips, one per `/help` card: `report` (แจ้งเหตุ), `follow` (ติดตามเรื่องแจ้งด้วยรหัส RP), `radar` (แผนที่เรดาร์)
and `desk` (งานของเจ้าหน้าที่, signed in off camera as the demo officer `0800000007` in ฉะเชิงเทรา, seeded by
`0029_seed_officer_demo.sql`). The browser's location is a field in ฉะเชิงเทรา, so the `report` clip's report
reaches that officer. The `desk` clip only points at "เปิดเคส" and does not press it, so it can be re-recorded.
The `follow` clip types a code that must exist locally: after recording `report`, put its RP code in
`scripts/follow.json`.

The clips in `apps/web/public/videos` were recorded on 2026-12-09 with `--voice say` (macOS Kanya), because
`.env.local` still held the placeholder instead of a real AI for Thai key. Put the key there and run
`python3 record.py` to re-record them with the Vaja voice.
The voice is **NECTEC Vaja** (AI for Thai) by default; `--voice say` uses the offline macOS Kanya voice instead. Spec: `docs/superpowers/specs/2026-12-05-tutorial-videos-design.md`.

## Re-record after the pages change
1. Start the local stack: Go API on :8080 with `AUTH_MODE=dev SEED_DEMO=true`, the vision service, and the web dev
   server on :3100.
2. Put any photo a clip uploads in `assets/` (git-ignored). The `report` clip uploads `assets/night-smoke.jpg`:
   D-Fire `train/images/AoF04012.jpg` (CC0 1.0, https://github.com/gaiasd/DFireDataset), a real night fire with
   smoke and no people or plates.
3. Run:

```bash
export AIFORTHAI_API_KEY=...   # your AI for Thai key (never commit it); PATHUMMA_API_KEY also works
python3 record.py              # all clips, Vaja voice
python3 record.py --only report # one clip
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
