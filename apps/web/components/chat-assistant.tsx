"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";

type Message = { role: "user" | "model"; text: string; source?: string; provider?: string };

const PROVIDER_NAME: Record<string, string> = { pathumma: "Pathumma", gemini: "Gemini" };

const suggestions = ["แบตเตอรี่บวมควรทำอย่างไร", "มือถือเก่าควรล้างข้อมูลอย่างไร", "เครื่องยังใช้ได้ ควรส่งต่อแบบไหน"];

export function ChatAssistant() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(text: string) {
    const message = text.trim();
    if (message.length < 2 || busy) return;
    const history = messages.slice(-6).map(({ role, text }) => ({ role, text }));
    setMessages((old) => [...old, { role: "user", text: message }]);
    setDraft(""); setError(null); setBusy(true);
    try {
      const reply = await api<{ answer: string; source: string; provider?: string }>("/chat", { method: "POST", body: JSON.stringify({ message, history }) });
      setMessages((old) => [...old, { role: "model", text: reply.answer, source: reply.source, provider: reply.provider }]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ส่งคำถามไม่สำเร็จ กรุณาลองใหม่");
    } finally { setBusy(false); }
  }

  function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); void send(draft); }

  return <div className="space-y-4">
    <div className="card min-h-80 space-y-4 p-5" aria-live="polite" aria-label="บทสนทนา">
      {messages.length === 0 && <div className="space-y-3">
        <p className="font-semibold">ถามเรื่องอุปกรณ์และการจัดการอย่างปลอดภัย</p>
        <p className="text-sm text-muted">ลองถามวิธีเตรียมเครื่อง การแยกแบตเตอรี่ หรือทางเลือกใช้ต่อและซ่อม</p>
        <div className="flex flex-wrap gap-2">{suggestions.map((q) => <button key={q} type="button" className="btn-ghost text-sm" onClick={() => void send(q)}>{q}</button>)}</div>
      </div>}
      {messages.map((m, i) => <div key={i} className={`max-w-[90%] rounded-2xl p-4 text-sm leading-relaxed whitespace-pre-wrap ${m.role === "user" ? "ml-auto bg-brand text-on-brand" : "bg-surface-2 text-ink"}`}>
        {m.text}
        {m.role === "model" && <>
          <p className="mt-2 text-xs opacity-70">{m.source === "ai" ? `ตอบโดย AI${m.provider ? ` ${PROVIDER_NAME[m.provider] ?? ""}` : ""} · ตรวจคำแนะนำก่อนลงมือ` : m.source === "registry" ? "ข้อมูลจุดรับจากระบบ Over-Loop" : "คำตอบจากคู่มือ Over-Loop"}</p>
          {m.source !== "ai" && <div className="mt-3 flex flex-wrap gap-3">
            <Link href="/guide" className="font-semibold text-brand underline">คู่มือแยกขยะ</Link>
            <Link href="/help" className="font-semibold text-brand underline">วิธีใช้งาน</Link>
            <Link href="/drop-points" className="font-semibold text-brand underline">จุดรับที่เปิดจริง</Link>
          </div>}
        </>}
      </div>)}
      {busy && <p className="text-sm text-muted">กำลังหาคำตอบ…</p>}
    </div>
    <form className="flex items-end gap-2" onSubmit={submit}>
      <label className="sr-only" htmlFor="chat-question">คำถามของคุณ</label>
      <textarea id="chat-question" className="input min-h-20 flex-1 resize-y" rows={2} maxLength={600} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="พิมพ์คำถามเกี่ยวกับขยะอิเล็กทรอนิกส์" />
      <button className="btn-primary" disabled={busy || draft.trim().length < 2} aria-label="ส่งคำถาม"><Send size={18} aria-hidden /> ส่ง</button>
    </form>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <p className="text-xs text-muted">คำถามจะถูกส่งให้ AI เพื่อสร้างคำตอบ (Pathumma ของ NECTEC หรือ Google Gemini เป็นตัวสำรอง) อย่าใส่รหัสผ่าน เบอร์โทร หรือข้อมูลส่วนตัว คำตอบอาจคลาดเคลื่อน โปรดตรวจคู่มือก่อนจัดการของอันตราย</p>
    <div className="flex flex-wrap gap-3 text-sm"><Link href="/guide" className="font-semibold text-brand">เปิดคู่มือแยกขยะ</Link><Link href="/help" className="font-semibold text-brand">วิธีใช้งาน Over-Loop</Link><Link href="/drop-points" className="font-semibold text-brand">ดูจุดรับที่เปิดจริง</Link></div>
  </div>;
}
