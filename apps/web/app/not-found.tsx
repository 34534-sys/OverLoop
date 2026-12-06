import Link from "next/link";
import { BookOpen, Home, Search } from "lucide-react";

export const metadata = { title: "ไม่พบหน้านี้" };

/** Wrong code or old link: say so in Thai and offer the three ways back a novice needs. */
export default function NotFound() {
  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">ไม่พบหน้านี้</h1>
      <p className="text-muted">
        รหัสหรือลิงก์อาจพิมพ์ไม่ครบ ลองตรวจรหัสบนใบรับอีกครั้ง รหัสของชิ้นงานขึ้นต้นด้วย IT และมีตัวอักษร 8 ตัว
      </p>
      <div className="grid gap-3">
        <Link href="/tracking" className="btn-primary btn-lg"><Search size={18} aria-hidden /> ลองใส่รหัสอีกครั้ง</Link>
        <Link href="/" className="btn-ghost btn-lg"><Home size={18} aria-hidden /> กลับหน้าแรก</Link>
        <Link href="/help" className="btn-ghost btn-lg"><BookOpen size={18} aria-hidden /> ดูวิธีใช้</Link>
      </div>
    </main>
  );
}
