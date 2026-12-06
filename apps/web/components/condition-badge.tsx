import { CONDITION_LABEL } from "@/lib/format";
import type { Condition } from "@/lib/types";

export function ConditionBadge({ condition }: { condition: Condition }) {
  const c = CONDITION_LABEL[condition];
  return <span className={c.tone}>{c.label}</span>;
}
