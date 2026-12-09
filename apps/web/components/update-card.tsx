import { outcomeText } from "@/lib/case-words";
import { formatDay } from "@/lib/format";
import type { Locale, T } from "@/lib/i18n";
import type { PublicUpdate } from "@/lib/types";

/** One officer message as the reporter sees it: day, stage, outcome and text. Never the officer. */
export function UpdateCard({ update, t, locale }: { update: PublicUpdate; t: T; locale: Locale }) {
  const outcome = outcomeText(t, locale, update.outcome, update.findings);
  return (
    <li className="space-y-1 rounded-[14px] border border-line bg-surface p-4">
      <p className="text-sm text-muted">{t("status.updateLine", { day: formatDay(update.on, locale), stage: t(`status.updateStage.${update.stage}`) })}</p>
      {outcome && <p className="text-sm font-semibold text-brand-strong">{outcome}</p>}
      <p className="whitespace-pre-line break-words text-base">{update.text}</p>
    </li>
  );
}
