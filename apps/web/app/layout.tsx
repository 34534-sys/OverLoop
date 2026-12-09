import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Thai } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { BottomNav } from "@/components/bottom-nav";
import { THEME_SCRIPT } from "@/lib/theme";
import { SITE_URL } from "@/lib/server-api";
import { LANG_SCRIPT } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/client";
import { getI18n } from "@/lib/i18n/server";

const thai = IBM_Plex_Sans_Thai({
  variable: "--font-thai",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
});

// Report and case codes and register numbers (RP-…, CS-…, 3-105-1/45ฉช) read best in a monospace.
const code = IBM_Plex_Mono({ variable: "--font-code", subsets: ["latin"], weight: ["500"] });

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getI18n();
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: t("meta.title"), template: "%s | Over-Loop" },
    description: t("meta.description"),
    keywords: t("meta.keywords").split(","),
    applicationName: "Over-Loop",
    openGraph: { type: "website", locale: locale === "en" ? "en_GB" : "th_TH", siteName: "Over-Loop" },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1217" },
  ],
};

/** Reads the `lang` cookie (request data), so it streams inside the root Suspense boundary. */
async function LocaleRoot({ children }: { children: React.ReactNode }) {
  const { locale } = await getI18n();
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The shell stays static (Cache Components), so <html lang> starts as Thai and LANG_SCRIPT
    // switches it from the cookie before paint; data-theme is set the same way by THEME_SCRIPT.
    <html lang="th" className={`${thai.variable} ${code.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + LANG_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        <AuthProvider>
          <Suspense fallback={null}>
            <LocaleRoot>
              {children}
              <BottomNav />
            </LocaleRoot>
          </Suspense>
        </AuthProvider>
      </body>
    </html>
  );
}
