import { PlayCircle } from "lucide-react";

export function videoLength(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m ? `${m} นาที ${s % 60} วินาที` : `${s} วินาที`;
}

/** A narrated how-to clip. preload="none": nothing is downloaded until the viewer presses play. */
export function TutorialVideo({ id, title, seconds }: { id: string; title: string; seconds: number }) {
  return (
    <figure className="space-y-2 print:hidden">
      <video controls preload="none" playsInline poster={`/videos/${id}.jpg`} aria-label={`วิดีโอสอน: ${title}`}
        className="mx-auto aspect-[390/844] max-h-[70vh] w-full max-w-xs rounded-2xl border border-line bg-surface-2">
        <source src={`/videos/${id}.mp4`} type="video/mp4" />
        <track kind="captions" srcLang="th" label="ไทย" src={`/videos/${id}.vtt`} />
      </video>
      <figcaption className="flex items-center justify-center gap-1.5 text-base text-muted">
        <PlayCircle size={18} aria-hidden /> วิดีโอสอน {videoLength(seconds)} · มีเสียงพากย์และคำบรรยาย
      </figcaption>
    </figure>
  );
}
