import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { HelpIllustration } from "@/components/help-illustration";
import { PrintButton } from "@/components/print-button";
import { ReportCodeForm } from "@/components/report-code-form";
import { TutorialVideo } from "@/components/tutorial-video";
import { tutorialFor } from "@/lib/tutorials";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("help.metaTitle"), description: t("help.metaDescription"), alternates: { canonical: "/help" } };
}

type Kind = "report" | "follow" | "radar" | "desk";
type Task = { id: Kind; href?: string; codeForm?: boolean };

const tasks: readonly Task[] = [
  { id: "report", href: "/report" },
  { id: "follow", codeForm: true },
  { id: "radar", href: "/radar" },
  { id: "desk", href: "/desk" },
];

export default async function HelpPage() {
  const { t, dict, locale } = await getI18n();
  return (
    <div className="print-manual mx-auto max-w-4xl space-y-8 px-4 pt-6 print:max-w-none print:space-y-4 print:px-0 print:pt-0">
      <PageHeader t={t} kicker={t("help.kicker")} title={t("help.title")} description={t("help.description")}
        actions={<PrintButton label={t("help.print")} />} />

      <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2 print:gap-4">
        {tasks.map((task) => {
          const text = dict.help.tasks[task.id];
          const clip = tutorialFor(task.id);
          return (
            <article key={task.id} id={task.id} aria-labelledby={`${task.id}-title`} className="card flex scroll-mt-24 flex-col gap-4 p-5 sm:p-6 print:break-inside-avoid print:shadow-none">
              <div className="flex items-center gap-4">
                <div className="w-28 shrink-0 sm:w-36"><HelpIllustration kind={task.id} label={text.picture} /></div>
                <h2 id={`${task.id}-title`} className="text-2xl font-bold">{text.title}</h2>
              </div>
              {clip && <TutorialVideo id={clip.id} title={text.title} seconds={clip.seconds} t={t} locale={locale} />}
              <ol className="flex-1 space-y-3">
                {text.steps.map((step, i) => (
                  <li key={step} className="flex gap-3 text-lg leading-relaxed">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-base font-bold text-on-brand" aria-hidden>{i + 1}</span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
              {task.codeForm && <ReportCodeForm />}
              {task.href && <Link href={task.href} className="btn-ghost w-full print:hidden">{text.action} <ArrowRight size={20} aria-hidden /></Link>}
            </article>
          );
        })}
      </div>

      <aside className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <p className="text-lg">{t("help.unsure")}</p>
        <Link href="/chat" className="btn-primary"><MessageCircle size={20} aria-hidden /> {t("help.ask")}</Link>
      </aside>
    </div>
  );
}
