/** Simple drawn scenes for the help cards (theme colours, no external images, print fine in black and white). */
export function HelpIllustration({ kind, label }: { kind: "scan" | "drop" | "track" | "staff"; label: string }) {
  const stroke = { stroke: "var(--brand-strong)", strokeWidth: 3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <svg viewBox="0 0 160 110" role="img" aria-label={label} className="h-auto w-full max-w-[220px]">
      <rect x="0" y="0" width="160" height="110" rx="18" fill="var(--brand-soft)" />
      {kind === "scan" && (
        <g>
          <rect x="52" y="14" width="56" height="84" rx="10" {...stroke} fill="var(--surface)" />
          <rect x="62" y="26" width="36" height="44" rx="4" fill="var(--surface-2)" stroke="var(--brand)" strokeWidth="2" strokeDasharray="5 4" />
          <rect x="70" y="36" width="20" height="26" rx="3" fill="var(--brand)" />
          <circle cx="80" cy="84" r="7" fill="var(--brand)" />
          <path d="M118 30l8-8M122 44h10M118 58l8 8" {...stroke} />
        </g>
      )}
      {kind === "drop" && (
        <g>
          <path d="M80 12c-13 0-23 10-23 23 0 17 23 40 23 40s23-23 23-40c0-13-10-23-23-23z" fill="var(--brand)" />
          <circle cx="80" cy="35" r="8" fill="var(--surface)" />
          <rect x="34" y="78" width="40" height="22" rx="4" {...stroke} fill="var(--surface)" />
          <path d="M42 78v-8h24v8" {...stroke} />
          <path d="M86 89h34m0 0-8-7m8 7-8 7" {...stroke} />
        </g>
      )}
      {kind === "track" && (
        <g>
          <path d="M30 56h100" stroke="var(--line, var(--border))" strokeWidth="6" strokeLinecap="round" />
          <path d="M30 56h50" stroke="var(--brand)" strokeWidth="6" strokeLinecap="round" />
          <circle cx="30" cy="56" r="13" fill="var(--brand)" />
          <circle cx="80" cy="56" r="13" fill="var(--brand)" />
          <circle cx="130" cy="56" r="13" fill="var(--surface)" stroke="var(--brand)" strokeWidth="4" />
          <path d="M24 56l5 5 8-9M74 56l5 5 8-9" stroke="var(--surface)" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <text x="130" y="61" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--brand-strong)">3</text>
        </g>
      )}
      {kind === "staff" && (
        <g>
          <rect x="22" y="62" width="116" height="34" rx="6" {...stroke} fill="var(--surface)" />
          <circle cx="58" cy="34" r="13" fill="var(--brand)" />
          <path d="M38 62c2-10 10-15 20-15s18 5 20 15" fill="var(--brand)" />
          <rect x="94" y="26" width="30" height="30" rx="4" {...stroke} fill="var(--surface)" />
          <path d="M101 33h6v6h-6zM111 33h6v6h-6zM101 43h6v6h-6zM113 45h4" stroke="var(--brand-strong)" strokeWidth="2.5" fill="none" />
          <path d="M44 80h40" {...stroke} />
        </g>
      )}
    </svg>
  );
}
