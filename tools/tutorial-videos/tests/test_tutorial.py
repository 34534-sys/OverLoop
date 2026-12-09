import json
import tempfile
import unittest
from pathlib import Path

from tutorial import ffmpeg, timing, tts, vtt
from tutorial.script import ScriptError, load_clip, parse_clip

GOOD = {
    "id": "follow", "title": "ติดตามเรื่องแจ้งด้วยรหัส RP", "login": None,
    "steps": [
        {"say": "เปิดหน้าวิธีใช้", "do": "goto", "path": "/help"},
        {"say": "พิมพ์รหัสติดตาม", "do": "fill", "target": {"label": "รหัสติดตาม"}, "value": "rp-ak35-z6", "highlight": True},
        {"say": "กดดู", "do": "click", "target": {"role": "button", "name": "ดู"}},
    ],
}


def with_step(**step):
    clip = json.loads(json.dumps(GOOD))
    clip["steps"].append(step)
    return clip


class ScriptTests(unittest.TestCase):
    def test_good_script_loads(self):
        clip = parse_clip(GOOD)
        self.assertEqual(clip.id, "follow")
        self.assertEqual(len(clip.steps), 3)
        self.assertTrue(clip.steps[1].highlight)
        self.assertEqual(clip.steps[2].target, {"role": "button", "name": "ดู"})

    def test_load_from_file(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "follow.json"
            p.write_text(json.dumps(GOOD, ensure_ascii=False), encoding="utf-8")
            self.assertEqual(load_clip(p).title, "ติดตามเรื่องแจ้งด้วยรหัส RP")

    def test_invalid_scripts_are_rejected_with_the_step_number(self):
        cases = {
            "unknown action": with_step(say="x", do="dance"),
            "missing say": with_step(do="wait"),
            "fill without value": with_step(say="x", do="fill", target={"label": "a"}),
            "click without target": with_step(say="x", do="click"),
            "css target": with_step(say="x", do="click", target={"css": ".btn"}),
            "upload without files": with_step(say="x", do="upload", target={"label": "a"}),
            "goto without path": with_step(say="x", do="goto"),
        }
        for name, data in cases.items():
            with self.subTest(name), self.assertRaises(ScriptError) as ctx:
                parse_clip(data)
            self.assertIn("step 4", str(ctx.exception))

    def test_bad_login_and_bad_id(self):
        for bad in ({**GOOD, "login": "boss"}, {**GOOD, "login": "staff"}, {**GOOD, "id": "../etc"}, {**GOOD, "steps": []}):
            with self.assertRaises(ScriptError):
                parse_clip(bad)


class TimingTests(unittest.TestCase):
    def test_step_length_has_a_minimum_and_padding(self):
        self.assertAlmostEqual(timing.step_seconds(0.5), 1.6)  # 1.2 minimum + 0.4
        self.assertAlmostEqual(timing.step_seconds(3.0), 3.4)

    def test_cues_follow_each_other(self):
        cues = timing.cues(["หนึ่ง", "สอง"], [3.0, 0.5])
        self.assertEqual([(c.start, c.end, c.text) for c in cues], [(0.0, 3.0, "หนึ่ง"), (3.4, 3.9, "สอง")])
        self.assertAlmostEqual(timing.total([3.0, 0.5]), 5.0)

    def test_too_long_clips_are_refused(self):
        with self.assertRaises(ScriptError):
            timing.check_length([60.0, 60.0, 40.0])


class VttTests(unittest.TestCase):
    def test_thai_cues_and_timestamps(self):
        out = vtt.render([timing.Cue(0.0, 1.2, "เปิดหน้าวิธีใช้"), timing.Cue(1.6, 65.25, "พิมพ์รหัส")])
        self.assertTrue(out.startswith("WEBVTT\n\n"))
        self.assertIn("00:00:00.000 --> 00:00:01.200\nเปิดหน้าวิธีใช้\n", out)
        self.assertIn("00:00:01.600 --> 00:01:05.250\nพิมพ์รหัส\n", out)


class VoiceTests(unittest.TestCase):
    def test_say_voice_uses_kanya_and_reports_duration(self):
        calls = []

        def runner(cmd):
            calls.append(cmd)
            return "2.5\n" if cmd[0] == "ffprobe" else ""

        voice = tts.SayVoice(rate=170, run=runner)
        seconds = voice.render("สวัสดี", Path("/tmp/x.wav"))
        self.assertEqual(seconds, 2.5)
        self.assertEqual(calls[0][:5], ["say", "-v", "Kanya", "-r", "170"])
        self.assertIn("/tmp/x.wav", calls[0])
        self.assertIn("สวัสดี", calls[0])


class FfmpegTests(unittest.TestCase):
    def test_audio_track_pads_each_step_with_silence(self):
        cmd = ffmpeg.audio_track([Path("a.wav"), Path("b.wav")], [1.0, 2.0], [1.6, 2.4], Path("out.wav"))
        joined = " ".join(cmd)
        self.assertIn("apad=whole_dur=1.6", joined)
        self.assertIn("apad=whole_dur=2.4", joined)
        self.assertIn("concat=n=2:v=0:a=1", joined)
        self.assertEqual(cmd[-1], "out.wav")

    def test_mux_makes_a_small_web_friendly_mp4(self):
        cmd = ffmpeg.mux(Path("v.webm"), Path("a.wav"), Path("o.mp4"))
        joined = " ".join(cmd)
        for part in ("libx264", "-crf 28", "aac", "-b:a 96k", "+faststart", "-pix_fmt yuv420p", "-shortest"):
            self.assertIn(part, joined)

    def test_mux_trims_the_off_camera_start(self):
        cmd = ffmpeg.mux(Path("v.webm"), Path("a.wav"), Path("o.mp4"), start=2.35)
        i = cmd.index("-ss")
        self.assertEqual(cmd[i + 1], "2.35")
        self.assertLess(i, cmd.index("v.webm"), "-ss must come before the video input")

    def test_poster_frame(self):
        self.assertIn("-frames:v 1", " ".join(ffmpeg.poster(Path("o.mp4"), Path("o.jpg"))))


if __name__ == "__main__":
    unittest.main()


class VajaTests(unittest.TestCase):
    def make(self, responses):
        self.calls = []

        def http(method, url, headers, body=None):
            self.calls.append((method, url, headers, body))
            return responses.pop(0)

        runner = lambda cmd: "1.8\n"  # ffprobe
        return tts.VajaVoice(key="k-123", speaker=1, http=http, run=runner)

    def test_synthesises_then_downloads_the_wav_with_the_key(self):
        voice = self.make([(200, b'{"msg":"success","wav_url":"https://api.aiforthai.in.th/vaja9/media/x.wav"}'), (200, b"RIFFwav")])
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "s.wav"
            self.assertEqual(voice.render("สวัสดีค่ะ", out), 1.8)
            self.assertEqual(out.read_bytes(), b"RIFFwav")
        method, url, headers, body = self.calls[0]
        self.assertEqual((method, url), ("POST", "https://api.aiforthai.in.th/vaja9/synth_audiovisual"))
        self.assertEqual(headers["Apikey"], "k-123")
        self.assertEqual(headers["X-lib"], "ai4thai-lib")
        self.assertEqual(json.loads(body), {"input_text": "สวัสดีค่ะ", "speaker": 1, "phrase_break": 0, "audiovisual": 0})
        self.assertEqual(self.calls[1][:2], ("GET", "https://api.aiforthai.in.th/vaja9/media/x.wav"))
        self.assertEqual(self.calls[1][2]["Apikey"], "k-123")

    def test_long_narration_is_refused_rather_than_cut(self):
        voice = self.make([])
        with self.assertRaises(ValueError):
            voice.render("ก" * 301, Path("/tmp/x.wav"))
        self.assertEqual(self.calls, [])

    def test_service_errors_are_clear(self):
        for responses in ([(401, b"unauthorized")], [(200, b'{"msg":"error"}')], [(200, b'{"wav_url":"u"}'), (500, b"")]):
            with self.subTest(responses=responses[0][0]), self.assertRaises(RuntimeError):
                self.make(list(responses)).render("ทดสอบ", Path("/tmp/x.wav"))

    def test_only_ai_for_thai_urls_are_downloaded(self):
        voice = self.make([(200, b'{"wav_url":"https://evil.example/x.wav"}')])
        with self.assertRaises(RuntimeError):
            voice.render("ทดสอบ", Path("/tmp/x.wav"))
        self.assertEqual(len(self.calls), 1, "must not send the key to another host")


class KeyFileTests(unittest.TestCase):
    def test_reads_the_key_from_env_local_without_exporting_anything(self):
        from tutorial.keys import load_key
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / ".env.local"
            p.write_text("# my key\nAIFORTHAI_API_KEY = 'abc123'\nOTHER=x\n", encoding="utf-8")
            self.assertEqual(load_key(env={}, file=p), "abc123")
            self.assertEqual(load_key(env={"AIFORTHAI_API_KEY": "from-env"}, file=p), "from-env")
            self.assertEqual(load_key(env={"PATHUMMA_API_KEY": "p"}, file=Path(d) / "missing"), "p")
            self.assertEqual(load_key(env={}, file=Path(d) / "missing"), "")

    def test_placeholder_text_is_not_a_key(self):
        from tutorial.keys import load_key
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / ".env.local"
            p.write_text("AIFORTHAI_API_KEY=คีย์ของคุณ\n", encoding="utf-8")
            self.assertEqual(load_key(env={}, file=p), "")
