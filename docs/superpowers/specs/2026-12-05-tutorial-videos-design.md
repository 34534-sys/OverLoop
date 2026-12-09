# Tutorial videos: real screen recordings with a Thai AI voice

Date: 2026-12-05 · Status: approved direction, spec awaiting review

## Why
Novice users (seen in the novice usability tests) follow a short video more easily than written steps. Four short
clips, recorded from the real website with a Thai voice-over, show the four main tasks. They can be regenerated
with one command whenever the pages change.

## Decisions
- **Style:** a real browser recording of the site at phone size, with Thai narration from text-to-speech, on-screen
  Thai captions and a highlight ring around the button being talked about. No avatar or presenter.
- **Voice:** NECTEC **Vaja** via AI for Thai (default, needs `AIFORTHAI_API_KEY`): `POST
  https://api.aiforthai.in.th/vaja9/synth_audiovisual` with `Apikey`/`X-lib` headers and JSON
  `{input_text ≤300 chars, speaker, phrase_break, audiovisual}`, then download `wav_url` (only from
  api.aiforthai.in.th) with the same headers. `--voice say` keeps the offline macOS Kanya voice.
- **Clips** (target length):

| id (matches `/help` card) | Topic | Length |
|---|---|---|
| `report` | แจ้งเหตุ: tell what happened → pick the kind → pin the place → add a photo → send, get the RP code | ~90 s |
| `follow` | ติดตามเรื่องแจ้งด้วยรหัส RP: type the code (lower case allowed) → the 3-step status | ~45 s |
| `radar` | แผนที่เรดาร์: the colours, the 7/30/90-day filter, why places are shifted by about 1 km | ~60 s |
| `desk` | งานของเจ้าหน้าที่: the officer radar list, a place's evidence, where "เปิดเคส" is (not pressed) | ~90 s |

- **No personal data:** recorded against the local dev stack with the demo accounts only (the officer from `0029_seed_officer_demo.sql`).
- **Sign-in is not filmed.** Production uses email codes or LINE, while the local stack uses dev phone login, and
  filming the dev screen would mislead. The recorder signs in off camera (dev login API, token placed in the
  browser before recording starts). The narration says "หลังเข้าสู่ระบบด้วย LINE หรืออีเมล …".
- **Photos:** a clip that uploads a photo reads it from `tools/tutorial-videos/assets/` (git-ignored). The `report`
  clip uses a CC0 night-fire photo from D-Fire with no people or plates. If a photo is missing, the recorder stops
  and says so. It does not substitute fake images.

## 1. Recorder (Python, `tools/tutorial-videos/`)
```
tools/tutorial-videos/
  record.py            CLI: python3 record.py [--base http://localhost:3100] [--api http://localhost:8080] [--only report]
  tutorial/script.py   load + validate a clip script (JSON) → Clip(id, title, steps)
  tutorial/tts.py      Voice protocol; SayVoice(rate) renders one step's text to WAV and returns its duration
  tutorial/timing.py   per-step durations and caption cue times
  tutorial/vtt.py      WebVTT captions from cues
  tutorial/ffmpeg.py   builds the ffmpeg commands (concat audio, mux with video, poster frame)
  tutorial/overlay.js  injected into the page: caption bar + highlight ring
  scripts/{report,follow,radar,desk}.json
  assets/              photos a clip uploads (git-ignored except README)
  tests/               unittest
  requirements.txt     playwright==1.60.0
  README.md
```

**Clip script format** (one file per clip):
```json
{ "id": "follow", "title": "ติดตามเรื่องแจ้งด้วยรหัส RP", "login": null,
  "steps": [
    { "say": "แจ้งเหตุแล้ว อยากรู้ว่าเจ้าหน้าที่ทำถึงไหน ใช้รหัสติดตามที่ขึ้นต้นด้วย RP ได้เลยค่ะ", "do": "goto", "path": "/help" },
    { "say": "เลื่อนมาที่ช่อง รหัสติดตาม แล้วพิมพ์รหัสลงไป", "do": "fill",
      "target": {"label": "รหัสติดตาม"}, "value": "rp-ak35-z6", "highlight": true },
    { "say": "แล้วกดปุ่มดู", "do": "click", "target": {"role": "button", "name": "ดู"} }
  ] }
```
- `do`: `goto` | `click` | `fill` | `select` | `upload` | `scroll` | `wait`.
- `target`: `{role, name}`, `{label}` or `{text}` (Playwright accessible locators, no CSS selectors).
- `login`: `null` | `"citizen"` | `"officer"` (demo accounts from the seed).
- Validation rejects unknown actions, a missing `say`, a `fill`/`select` without `value`, an `upload` without files,
  and clips whose narration adds up to more than 150 s.

**Recording flow per clip:**
1. Render every step's narration to WAV and measure its length.
2. Start Chromium (Playwright), viewport 390×844, device scale 2, `record_video_size` 720×1560, Thai locale,
   timezone Asia/Bangkok, light colour scheme.
3. Sign in off camera if `login` is set, then reset the recording start.
4. For each step: show the caption, ring the target if `highlight`, perform the action, then wait until the step's
   narration time has passed (minimum 1.2 s per step, plus 0.4 s padding).
5. Close the context (the video file is written), concatenate the step audio with matching silences, mux with
   ffmpeg (H.264 CRF 28, AAC 96 kbps, `+faststart`), grab a poster frame at 1 s, and write the WebVTT file from
   the same cue times.
6. Outputs go to `apps/web/public/videos/<id>.mp4`, `<id>.vtt` and `<id>.jpg`, and only replace the previous files
   once the clip finished. A failed step stops that clip with its step number and target, leaving the old files.

## 2. Website
- `/help` (`app/(public)/help/page.tsx`): each task card gets its clip above the written steps:
  `<video controls preload="none" playsInline poster="/videos/<id>.jpg">` with
  `<track kind="captions" srclang="th" label="ไทย" src="/videos/<id>.vtt">` (not on by default: the captions are already recorded into the picture), and the title in the
  accessible name ("วิดีโอสอน: แจ้งเหตุ").
  - Nothing downloads until the user presses play (mobile data).
  - A clip whose file is missing is not shown. The page checks a generated `public/videos/manifest.json`
    listing the clips that exist.
- CSP: no change needed (`media-src 'self'`).

## 3. Testing (test-first)
- **Python (`unittest`):**
  - Script validation: a good script loads; each invalid case is rejected with a clear message.
  - Timing: step length = max(audio, 1.2 s) + 0.4 s; cue start times add up.
  - WebVTT: Thai text is kept intact, timestamps are formatted `00:00:01.200`, and cues don't overlap.
  - ffmpeg: the commands contain the expected codecs, `+faststart`, and the silence lengths.
  - Voice: `SayVoice` calls `say -v Kanya` with the rate. It is tested with a fake runner, so the tests don't need
    macOS.
  - A missing photo asset → a clear error before any browser starts.
- **Web (Vitest):** `/help` shows a video with a Thai captions track, `preload="none"` and a poster for each clip in
  the manifest, and hides cards whose clip is missing.
- **Manual:** play all four clips. Check the voice matches the screen, the captions are readable, the file sizes
  are reasonable (target under 6 MB each) and the clips play on a phone.

## Out of scope
English versions, filming the sign-in screen, hosting the videos
outside the site, automatic re-recording in CI.
