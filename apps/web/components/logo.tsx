/** Over-Loop mark: a radar sweep with an ember blip: signals found early, checked by people. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden>
      <circle cx="18" cy="18" r="17" fill="var(--brand)" />
      <circle cx="18" cy="18" r="10" fill="none" stroke="var(--surface)" strokeWidth="2" opacity="0.45" />
      <circle cx="18" cy="18" r="5" fill="none" stroke="var(--surface)" strokeWidth="2" opacity="0.8" />
      <path d="M18 18 L28 10" stroke="var(--surface)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="25" cy="13" r="3" fill="var(--signal)" />
    </svg>
  );
}
