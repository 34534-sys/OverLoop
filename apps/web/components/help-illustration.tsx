/** Simple drawn scenes for the help cards (theme colours, no external images, print fine in black and white). */
export function HelpIllustration({ kind, label }: { kind: "report" | "follow" | "radar" | "desk"; label: string }) {
  const stroke = { stroke: "var(--brand-strong)", strokeWidth: 3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <svg viewBox="0 0 160 110" role="img" aria-label={label} className="h-auto w-full max-w-[220px]">
      <rect x="0" y="0" width="160" height="110" rx="18" fill="var(--brand-soft)" />
      {kind === "report" && (
        <g>
          <rect x="52" y="14" width="56" height="84" rx="10" {...stroke} fill="var(--surface)" />
          <path d="M80 32l16 28H64z" fill="var(--signal)" />
          <path d="M80 41v9" stroke="var(--surface)" strokeWidth="3" strokeLinecap="round" />
          <circle cx="80" cy="55" r="1.8" fill="var(--surface)" />
          <circle cx="80" cy="84" r="7" fill="var(--brand)" />
          <path d="M120 44c6-6 0-12 6-18M130 52c6-6 0-12 6-18" {...stroke} />
        </g>
      )}
      {kind === "follow" && (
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
      {kind === "radar" && (
        <g>
          <path d="M26 24l34-10 40 10 34-10v72l-34 10-40-10-34 10z" {...stroke} fill="var(--surface)" />
          <path d="M60 14v72M100 24v72" stroke="var(--brand-strong)" strokeWidth="2" strokeDasharray="4 4" />
          <circle cx="44" cy="50" r="7" fill="var(--signal)" />
          <circle cx="82" cy="40" r="5" fill="var(--brand)" />
          <circle cx="118" cy="62" r="9" fill="var(--signal)" opacity="0.8" />
          <circle cx="118" cy="62" r="16" stroke="var(--signal)" strokeWidth="2" fill="none" />
        </g>
      )}
      {kind === "desk" && (
        <g>
          <rect x="22" y="72" width="116" height="24" rx="6" {...stroke} fill="var(--surface)" />
          <circle cx="50" cy="38" r="12" fill="var(--brand)" />
          <path d="M32 72c2-10 9-15 18-15s16 5 18 15" fill="var(--brand)" />
          <rect x="80" y="20" width="52" height="40" rx="5" {...stroke} fill="var(--surface)" />
          <circle cx="98" cy="40" r="5" fill="var(--signal)" />
          <path d="M108 34h16M108 42h12M88 52h36" stroke="var(--brand-strong)" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M106 60v12" {...stroke} />
        </g>
      )}
    </svg>
  );
}
