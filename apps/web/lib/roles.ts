import type { Role } from "./types";

// Labels for roles live in the dictionaries (roles.*).
export const ROLES: Role[] = ["citizen", "officer", "admin"];

/** Where each role does its work after login. */
export function homeFor(role: Role): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "officer":
      return "/desk";
    case "citizen":
      return "/report";
    default:
      return "/";
  }
}

/** Where to go after login: only same-site paths ("/…"), never "//host", "/\host" or other schemes. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  try {
    const u = new URL(next, "https://same.origin");
    return u.origin === "https://same.origin" ? `${u.pathname}${u.search}${u.hash}` : null;
  } catch {
    return null;
  }
}
