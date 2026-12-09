// Server side: the language comes from the `lang` cookie of the current request.
import { cookies } from "next/headers";
import { cache } from "react";
import { createT, DICTS, LANG_COOKIE, toLocale, type Locale } from "./index";

/** Read once per request. Call it only inside a <Suspense> boundary (cookies are request data). */
export const getLocale = cache(async (): Promise<Locale> => toLocale((await cookies()).get(LANG_COOKIE)?.value));

export async function getI18n() {
  const locale = await getLocale();
  return { locale, t: createT(locale), dict: DICTS[locale] };
}
