"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useTransition } from "react";
import { createT, DEFAULT_LOCALE, DICTS, writeLangCookie, type Dict, type Locale, type T } from "./index";

interface I18n {
  locale: Locale;
  t: T;
  dict: Dict;
  /** Remember the choice in the cookie, switch client text now, and re-render server parts. */
  setLocale: (next: Locale) => void;
}

function make(locale: Locale, setLocale: (next: Locale) => void): I18n {
  return { locale, t: createT(locale), dict: DICTS[locale], setLocale };
}

// Without a provider (unit tests, isolated renders) components fall back to Thai.
const I18nContext = createContext<I18n>(make(DEFAULT_LOCALE, (next) => {
  writeLangCookie(next);
  document.documentElement.lang = next;
}));

export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  const router = useRouter();
  const [current, setCurrent] = useState(locale);
  const [fromServer, setFromServer] = useState(locale);
  const [, startTransition] = useTransition();

  // A new server render (another tab changed the cookie, or a refresh) wins.
  if (fromServer !== locale) {
    setFromServer(locale);
    setCurrent(locale);
  }
  useEffect(() => { document.documentElement.lang = current; }, [current]);

  const setLocale = useCallback((next: Locale) => {
    writeLangCookie(next);
    setCurrent(next);
    startTransition(() => router.refresh());
  }, [router]);

  const value = useMemo(() => make(current, setLocale), [current, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

export function useT(): T {
  return useContext(I18nContext).t;
}
