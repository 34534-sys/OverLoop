"use client";

// Voice for "เล่าเหตุการณ์". Partii (AI for Thai) takes WAV, so the browser turns whatever
// MediaRecorder made (webm/opus on Android, mp4/aac on iPhone Safari) into 16 kHz mono WAV.
// 60 s of that is about 1.9 MB, under the API's 2 MB cap.

export const TARGET_RATE = 16000;
export const MAX_SECONDS = 60;

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/aac"];

/** Can this browser record at all? (No MediaRecorder or getUserMedia → typing only.) */
export function canRecord(): boolean {
  return typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined"
    && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

/** First container this browser can record; "" lets the browser choose (older Safari). */
export function pickMimeType(isSupported: (t: string) => boolean = (t) => MediaRecorder.isTypeSupported?.(t) ?? false): string {
  for (const t of MIME_CANDIDATES) {
    try { if (isSupported(t)) return t; } catch { /* isTypeSupported may throw on odd input */ }
  }
  return "";
}

/** Mixes channels to mono and resamples (box average down, linear up), capped at MAX_SECONDS. */
export function toMono16k(channels: Float32Array[], fromRate: number, toRate = TARGET_RATE): Float32Array {
  if (channels.length === 0 || fromRate <= 0) return new Float32Array(0);
  const len = channels[0].length;
  const mono = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) mono[i] += ch[i] / channels.length;
  const ratio = fromRate / toRate;
  const outLen = Math.min(Math.floor(len / ratio), MAX_SECONDS * toRate);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = i * ratio;
    if (ratio > 1) {
      const a = Math.floor(start), b = Math.min(len, Math.max(a + 1, Math.floor(start + ratio)));
      let sum = 0;
      for (let j = a; j < b; j++) sum += mono[j];
      out[i] = sum / (b - a);
    } else {
      const a = Math.floor(start), f = start - a;
      out[i] = mono[a] * (1 - f) + (mono[Math.min(a + 1, len - 1)] ?? 0) * f;
    }
  }
  return out;
}

/** 16-bit PCM WAV with a standard 44-byte header. */
export function encodeWav(samples: Float32Array, rate = TARGET_RATE): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

/** Decodes the recording in the browser and returns 16 kHz mono WAV. */
export async function recordingToWav(blob: Blob): Promise<Blob> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) throw new Error("no AudioContext");
  const ctx = new Ctx();
  try {
    const data = await blob.arrayBuffer();
    // Old Safari only has the callback form of decodeAudioData.
    const audio = await new Promise<AudioBuffer>((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject);
      if (p && typeof p.then === "function") p.then(resolve, reject);
    });
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    return encodeWav(toMono16k(channels, audio.sampleRate));
  } finally {
    void ctx.close?.().catch(() => undefined);
  }
}
