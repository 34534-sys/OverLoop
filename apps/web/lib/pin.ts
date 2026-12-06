/** Drop-point map pins: 44px touch target, named for screen readers (and on hover). */
export const PIN_SIZE = 44;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function pinHtml(color: string, name: string, selected: boolean): string {
  const size = selected ? PIN_SIZE + 8 : PIN_SIZE;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${escape(name)}"><title>${escape(name)}</title><path d="M12 22s-7-6.3-7-12a7 7 0 0 1 14 0c0 5.7-7 12-7 12z" fill="${color}" stroke="white" stroke-width="1.5"/><circle cx="12" cy="10" r="2.6" fill="white"/></svg>`;
}
