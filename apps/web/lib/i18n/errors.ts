import { ApiError } from "../client-api";
import type { T, TKey } from "./types";

/**
 * Text for a failed call. Errors the web makes itself (network down, no API message, sign-in codes)
 * are worded from the dictionary; messages written by the Go API are shown as sent (Thai, out of scope).
 */
export function errorText(e: unknown, t: T, fallback: TKey, apiOnly = false): string {
  if (e instanceof ApiError && e.local) {
    if (e.code === "network") return t("errors.network");
    if (e.code === "bad_code") return t("errors.badCode");
    if (e.code === "rate_limited") return t("errors.rateLimited");
    return t("errors.http", { status: e.status });
  }
  if (e instanceof ApiError) return e.message;
  // apiOnly: other errors (a bug, a browser API) get the friendly fallback instead of their raw message.
  return !apiOnly && e instanceof Error && e.message ? e.message : t(fallback);
}
