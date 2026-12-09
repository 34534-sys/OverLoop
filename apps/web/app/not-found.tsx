import Link from "next/link";
import { BookOpen, Home, TriangleAlert } from "lucide-react";
import { getI18n } from "@/lib/i18n/server";

// not-found cannot read the request for metadata, so its tab title carries both languages.
export const metadata = { title: "ไม่พบหน้านี้ · Page not found" };

/** Wrong code or old link: say so plainly and offer the ways back a novice needs. */
export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">{t("notFound.title")}</h1>
      <p className="text-muted">{t("notFound.text")}</p>
      <div className="grid gap-3">
        <Link href="/" className="btn-primary btn-lg"><Home size={18} aria-hidden /> {t("common.backHome")}</Link>
        <Link href="/report" className="btn-ghost btn-lg"><TriangleAlert size={18} aria-hidden /> {t("common.report")}</Link>
        <Link href="/help" className="btn-ghost btn-lg"><BookOpen size={18} aria-hidden /> {t("notFound.help")}</Link>
      </div>
    </main>
  );
}
