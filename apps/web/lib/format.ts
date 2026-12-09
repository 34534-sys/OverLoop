import { intlLocale, type Locale } from "./i18n";

export function nf(n: number, digits = 0, locale: Locale = "th") {
  return n.toLocaleString(intlLocale(locale), { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function formatDay(iso: string, locale: Locale = "th") {
  return new Date(iso).toLocaleDateString(intlLocale(locale), { day: "numeric", month: "short", year: "numeric" });
}
