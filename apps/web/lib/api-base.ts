/**
 * Base URL for API calls. Unset → local dev API. "" → same origin: in the single-container
 * deploy the browser calls /api/v1/… on the website and Next rewrites it to the API inside.
 */
export function apiBase(value: string | undefined): string {
  if (value === undefined) return "http://localhost:8080";
  return value.replace(/\/+$/, "");
}
