"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";

type Message = { role: "user" | "model"; text: string; source?: string; provider?: string };

const PROVIDER_NAME: Record<string, string> = { pathumma: "Pathumma", gemini: "Gemini" };


export function ChatAssistant() {
  const t = useT();
  const suggestions = [t("chat.suggest1"), t("chat.suggest2"), t("chat.suggest3")];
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
      setError(errorText(e, t, "chat.sendFailed", true));
    } finally { setBusy(false); }
  }

  function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); void send(draft); }

  return <div className="space-y-4">
    <div className="card min-h-80 space-y-4 p-5" aria-live="polite" aria-label={t("chat.log")}>
      {messages.length === 0 && <div className="space-y-3">
        <p className="font-semibold">{t("chat.emptyTitle")}</p>
        <p className="text-sm text-muted">{t("chat.emptyText")}</p>
        <div className="flex flex-wrap gap-2">{suggestions.map((q) => <button key={q} type="button" className="btn-ghost text-sm" onClick={() => void send(q)}>{q}</button>)}</div>
      </div>}
      {messages.map((m, i) => <div key={i} className={`max-w-[90%] rounded-2xl p-4 text-sm leading-relaxed whitespace-pre-wrap ${m.role === "user" ? "ml-auto bg-brand text-on-brand" : "bg-surface-2 text-ink"}`}>
        {m.text}
        {m.role === "model" && <>
          <p className="mt-2 text-xs opacity-70">{m.source === "ai" ? t("chat.byAi", { provider: m.provider ? ` ${PROVIDER_NAME[m.provider] ?? ""}` : "" }) : t("chat.fromGuide")}</p>
          {m.source !== "ai" && <div className="mt-3 flex flex-wrap gap-3">
            <Link href="/report" className="font-semibold text-brand underline">{t("common.report")}</Link>
            <Link href="/help" className="font-semibold text-brand underline">{t("chat.howTo")}</Link>
            <Link href="/radar" className="font-semibold text-brand underline">{t("chat.radar")}</Link>
          </div>}
        </>}
      </div>)}
      {busy && <p className="text-sm text-muted">{t("chat.thinking")}</p>}
    </div>
    <form className="flex items-end gap-2" onSubmit={submit}>
      <label className="sr-only" htmlFor="chat-question">{t("chat.question")}</label>
      <textarea id="chat-question" className="input min-h-20 flex-1 resize-y" rows={2} maxLength={600} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("chat.placeholder")} />
      <button className="btn-primary" disabled={busy || draft.trim().length < 2} aria-label={t("chat.sendLabel")}><Send size={18} aria-hidden /> {t("chat.send")}</button>
    </form>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <p className="text-xs text-muted">{t("chat.disclaimer")}</p>
    <div className="flex flex-wrap gap-3 text-sm"><Link href="/report" className="font-semibold text-brand">{t("common.report")}</Link><Link href="/help" className="font-semibold text-brand">{t("chat.howToFull")}</Link><Link href="/radar" className="font-semibold text-brand">{t("chat.seeRadar")}</Link></div>
  </div>;
}
