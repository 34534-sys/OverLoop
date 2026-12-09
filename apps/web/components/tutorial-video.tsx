import { PlayCircle } from "lucide-react";
import { tTh, type Locale, type T } from "@/lib/i18n";

export function videoLength(seconds: number, t: T = tTh): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m ? t("video.minSec", { m, s: s % 60 }) : t("video.sec", { s });
}

/** A narrated how-to clip (recorded in Thai). preload="none": nothing is downloaded until the viewer presses play. */
export function TutorialVideo({ id, title, seconds, t = tTh, locale = "th" }: { id: string; title: string; seconds: number; t?: T; locale?: Locale }) {
  return (
    <figure className="space-y-2 print:hidden">
      <video controls preload="none" playsInline poster={`/videos/${id}.jpg`} aria-label={t("video.label", { title })}
        className="mx-auto aspect-[390/844] max-h-[70vh] w-full max-w-xs rounded-2xl border border-line bg-surface-2">
        <source src={`/videos/${id}.mp4`} type="video/mp4" />
        <track kind="captions" srcLang="th" label={t("video.captions")} src={`/videos/${id}.vtt`} default={locale === "en" || undefined} />
      </video>
      <figcaption className="flex items-center justify-center gap-1.5 text-base text-muted">
        <PlayCircle size={18} aria-hidden /> {t("video.caption", { length: videoLength(seconds, t) })}
      </figcaption>
    </figure>
  );
}
