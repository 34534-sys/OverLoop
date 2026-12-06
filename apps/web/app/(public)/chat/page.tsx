import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ChatAssistant } from "@/components/chat-assistant";

export const metadata: Metadata = {
  title: "ถาม Over-Loop เรื่องขยะอิเล็กทรอนิกส์",
  description: "ถามวิธีเตรียมอุปกรณ์ การคัดแยก และทางเลือกใช้ต่อ ซ่อม หรือรีไซเคิล",
  alternates: { canonical: "/chat" },
};

export default function ChatPage() {
  return <div className="mx-auto max-w-3xl space-y-6 px-4 pt-8">
    <PageHeader kicker="ผู้ช่วยตอบคำถาม" title="ถาม Over-Loop" description="ผู้ช่วยตอบคำถามเรื่องการจัดการอุปกรณ์อิเล็กทรอนิกส์" />
    <ChatAssistant />
  </div>;
}
