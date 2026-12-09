import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ChatAssistant } from "@/components/chat-assistant";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("chat.metaTitle"), description: t("chat.metaDescription"), alternates: { canonical: "/chat" } };
}

export default async function ChatPage() {
  const { t } = await getI18n();
  return <div className="mx-auto max-w-3xl space-y-6 px-4 pt-8">
    <PageHeader t={t} kicker={t("chat.kicker")} title={t("chat.title")} description={t("chat.description")} />
    <ChatAssistant />
  </div>;
}
