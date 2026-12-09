// Small own i18n: two typed dictionaries, a cookie for the choice, t() for server and client.
import { en } from "./en";
import { th } from "./th";
import type { Dict, T, TKey, Vars } from "./types";

export type { Dict, T, TKey, Vars } from "./types";

export type Locale = "th" | "en";
export const LOCALES: readonly Locale[] = ["th", "en"];
export const DEFAULT_LOCALE: Locale = "th";
/** Cookie that remembers the language: "th" or "en". */
export const LANG_COOKIE = "lang";

export const DICTS: Record<Locale, Dict> = { th, en };

export function isLocale(v: unknown): v is Locale {
  return v === "th" || v === "en";
}

export function toLocale(v: string | null | undefined): Locale {
  return isLocale(v) ? v : DEFAULT_LOCALE;
}

function lookup(dict: Dict, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

export function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export function createT(locale: Locale): T {
  const dict = DICTS[locale];
  return (key: TKey, vars?: Vars) => fill(lookup(dict, key) ?? lookup(th, key) ?? key, vars);
}

/** Intl locale per language: Thai keeps the Buddhist calendar (th-TH), English uses en-GB. */
export function intlLocale(locale: Locale): string {
  return locale === "en" ? "en-GB" : "th-TH";
}

/** Thai is the default for anything that runs without a request (tests, lib helpers). */
export const tTh = createT("th");

/** Runs inline in <head>: sets <html lang> from the cookie before paint while the page shell stays static. */
export const LANG_SCRIPT = `try{var m=document.cookie.match(/(?:^|;\\s*)lang=(en|th)(?:;|$)/);if(m)document.documentElement.lang=m[1]}catch(e){}`;

/** Writes the language cookie for a year (readable by the server on the next request). */
export function writeLangCookie(locale: Locale) {
  document.cookie = `${LANG_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}
