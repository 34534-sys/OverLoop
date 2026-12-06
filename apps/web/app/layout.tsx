import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Thai } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { BottomNav } from "@/components/bottom-nav";
import { THEME_SCRIPT } from "@/lib/theme";
import { SITE_URL } from "@/lib/server-api";

const thai = IBM_Plex_Sans_Thai({
  variable: "--font-thai",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
});

// Member, item and lot codes (EC-7K3P9Q, IT-28FT-JGRV) read best in a monospace.
const code = IBM_Plex_Mono({ variable: "--font-code", subsets: ["latin"], weight: ["500"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Over-Loop — เรดาร์ขยะอันตราย แจ้งการเผาและการลักลอบทิ้ง",
    template: "%s | Over-Loop",
  },
  description:
    "แจ้งการเผาหรือลักลอบทิ้งขยะอันตรายถึงเจ้าหน้าที่ในจังหวัด ดูแผนที่จุดสัญญาณจากดาวเทียมและประชาชน โดยเจ้าหน้าที่เป็นผู้ตรวจและตัดสิน",
  keywords: ["ขยะอันตราย", "ลักลอบทิ้งขยะ", "เผาขยะ", "จุดความร้อน", "แจ้งเหตุ", "มลพิษ"],
  applicationName: "Over-Loop",
  openGraph: {
    type: "website",
    locale: "th_TH",
    siteName: "Over-Loop",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1217" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // data-theme is set before paint by THEME_SCRIPT, so the server markup can differ from the client's.
    <html lang="th" className={`${thai.variable} ${code.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        <AuthProvider>
          {children}
          <Suspense fallback={null}>
            <BottomNav />
          </Suspense>
        </AuthProvider>
      </body>
    </html>
  );
}
