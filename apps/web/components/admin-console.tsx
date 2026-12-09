"use client";

import { BrainCircuit, Users as UsersIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { useI18n } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n";
import { ROLES } from "@/lib/roles";
import type { Role, User } from "@/lib/types";
import { RequireRole } from "./require-role";
import { TrainingReadiness } from "./training-readiness";

type Tab = "users" | "ai";

export function AdminConsole() {
  return <RequireRole roles={["admin"]}>{(u) => <Console me={u} />}</RequireRole>;
}

function Console({ me }: { me: User }) {
  const [tab, setTab] = useState<Tab>("users");
  const { t } = useI18n();
  const tabButton = (id: Tab, label: string, Icon: LucideIcon) => (
    <button role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold ${tab === id ? "bg-surface text-brand-strong shadow-sm" : "text-muted hover:text-ink"}`}>
      <Icon size={16} aria-hidden /> {label}
    </button>
  );
  return (
    <div className="space-y-5">
      <div role="tablist" className="flex gap-1 overflow-x-auto rounded-2xl bg-surface-2 p-1">
        {tabButton("users", t("admin.tabUsers"), UsersIcon)}
        {tabButton("ai", t("admin.tabAi"), BrainCircuit)}
      </div>
      {tab === "users" && <Users me={me} />}
      {tab === "ai" && <TrainingReadiness />}
    </div>
  );
}

function errMsg(e: unknown, t: T, fallback = t("admin.failed")) {
  // Messages from the Go API stay as sent; web-made ones (network) follow the language.
  if (e instanceof ApiError && e.local) return e.code === "network" ? t("errors.network") : t("errors.http", { status: e.status });
  return e instanceof ApiError ? e.message : fallback;
}

// ---- users ----

function Users({ me }: { me: User }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [u, setU] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [role, setRole] = useState<Role>("citizen");
  const [province, setProvince] = useState("");

  async function find() {
    setError(null);
    setSaved(false);
    setU(null);
    try {
      const found = await api<User>(`/admin/users?q=${encodeURIComponent(q.trim())}`);
      setU(found);
      setRole(found.role);
      setProvince(found.officer_province ?? "");
    } catch (e) {
      setError(errMsg(e, t, t("admin.findFailed")));
    }
  }

  async function save() {
    if (!u) return;
    setError(null);
    try {
      const body = { role, officer_province: role === "officer" ? province.trim() : null };
      setU(await api<User>(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }));
      setSaved(true);
    } catch (e) {
      setError(errMsg(e, t));
    }
  }

  return (
    <section className="max-w-xl space-y-4">
      <p className="text-sm text-muted">{t("admin.usersHint")}</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <input className="input" placeholder={t("admin.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-primary">{t("admin.search")}</button>
      </form>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {u && (
        <div className="card space-y-3 p-5">
          <div>
            <p className="font-semibold">{u.display_name || t("admin.noName")}</p>
            <p className="text-xs text-muted">{[u.email, u.phone].filter(Boolean).join(" · ")} · {t("admin.currentRole", { role: t(`roles.${u.role}`) })}{u.role === "officer" && u.officer_province ? ` · ${u.officer_province}` : ""}</p>
          </div>
          <label className="block text-sm font-medium">{t("admin.role")}
            <select className="input mt-1" value={role} onChange={(e) => { setRole(e.target.value as Role); setSaved(false); }} disabled={u.id === me.id}>
              {ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
            </select>
          </label>
          {role === "officer" && (
            <label className="block text-sm font-medium">{t("admin.province")}
              <input className="input mt-1" value={province} onChange={(e) => { setProvince(e.target.value); setSaved(false); }} placeholder={t("admin.provincePlaceholder")} />
            </label>
          )}
          {u.id === me.id && <p className="text-xs text-muted">{t("admin.notSelf")}</p>}
          <button className="btn-primary w-full" onClick={save} disabled={u.id === me.id || (role === "officer" && !province.trim())}>{t("admin.saveRole")}</button>
          {saved && <p className="text-sm text-brand-strong">{t("admin.saved")}</p>}
        </div>
      )}
    </section>
  );
}
