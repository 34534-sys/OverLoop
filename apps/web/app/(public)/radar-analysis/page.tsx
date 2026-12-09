import type { Metadata } from "next";
import Link from "next/link";
import { Bell, BrainCircuit, CalendarDays, Check, CloudSun, Flame, Layers3, MapPinned, Settings2, ShieldCheck } from "lucide-react";
import "./radar-analysis.css";
import type { T } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("analysis.metaTitle"), robots: { index: false, follow: false } };
}

const inputs = [
  { Icon: Flame, id: "heat", swatch: "heat" },
  { Icon: Layers3, id: "terrain", swatch: "terrain" },
  { Icon: CloudSun, id: "weather", swatch: "weather" },
  { Icon: CalendarDays, id: "history", swatch: "history" },
] as const;

const steps = ["s1", "s2", "s3", "s4", "s5", "s6"] as const;

function RouteIllustration({ t }: { t: T }) {
  return <svg className="radar-route" viewBox="0 0 340 150" role="img" aria-label={t("analysis.routeImage")}>
    <rect width="340" height="150" fill="#c8dfb4" />
    <path d="M0 50 Q70 75 130 35 T340 55 M0 120 Q90 85 180 125 T340 105" fill="none" stroke="#9cc1a1" strokeWidth="22" />
    <path d="M0 110 Q70 130 112 85 T220 75 T340 35" fill="none" stroke="#f8f8ed" strokeWidth="15" />
    <path d="M0 110 Q70 130 112 85 T220 75 T340 35" fill="none" stroke="#9a6e56" strokeWidth="2" />
    <path d="M40 112 C90 115 85 78 140 78 S230 66 300 48" fill="none" stroke="#ce2520" strokeWidth="7" strokeDasharray="13 7" />
    <circle cx="40" cy="112" r="17" fill="#db2a22" /><circle cx="300" cy="48" r="17" fill="#db2a22" />
    <text x="33" y="118" fill="white" fontSize="18" fontWeight="700">A</text><text x="293" y="54" fill="white" fontSize="18" fontWeight="700">B</text>
  </svg>;
}

export default async function RadarAnalysisPage() {
  const { t } = await getI18n();
  return <div className="radar-page"><div className="radar-wrap">
    <header className="radar-heading"><h1>{t("analysis.title")}</h1><p>{t("analysis.lede")}</p></header>
    <p className="radar-disclaimer"><strong>{t("analysis.disclaimerStrong")}</strong> {t("analysis.disclaimer")}</p>
    <main className="radar-columns" aria-label={t("analysis.overview")}>
      <section className="radar-column radar-inputs" aria-labelledby="radar-input-title"><div className="radar-column-title"><h2 id="radar-input-title">{t("analysis.inputTitle")}</h2><p>{t("analysis.inputNote")}</p></div><div className="radar-column-body">{inputs.map(({ Icon, id, swatch }) => <article className="radar-input-row" key={id}><Icon className="radar-input-icon" size={37} aria-hidden /><div><h3>{t(`analysis.inputs.${id}`)}</h3><ul><li>{t(`analysis.inputs.${id}1`)}</li><li>{t(`analysis.inputs.${id}2`)}</li></ul></div><div className={`radar-swatch radar-${swatch}`} aria-hidden /></article>)}</div></section>
      <section className="radar-column radar-analysis" aria-labelledby="radar-analysis-title"><div className="radar-column-title"><h2 id="radar-analysis-title">{t("analysis.processTitle")}</h2></div><div className="radar-column-body radar-analysis-body"><div className="radar-analysis-grid"><div className="radar-stage"><h3>{t("analysis.stage1")}</h3><div className="radar-stage-card"><Settings2 size={28} aria-hidden /><span>{t("analysis.stage1a")}</span></div><div className="radar-stage-card"><MapPinned size={28} aria-hidden /><span>{t("analysis.stage1b")}</span></div><div className="radar-stage-card"><Layers3 size={28} aria-hidden /><span>{t("analysis.stage1c")}</span></div></div><div className="radar-stage"><h3>{t("analysis.stage2")}</h3><div className="radar-stage-card radar-blue"><BrainCircuit size={28} aria-hidden /><span><strong>CNN / U-Net</strong> {t("analysis.stage2a")}</span></div><div className="radar-stage-card radar-purple"><BrainCircuit size={28} aria-hidden /><span><strong>XGBoost / LightGBM</strong> {t("analysis.stage2b")}</span></div><div className="radar-stage-card radar-green"><BrainCircuit size={28} aria-hidden /><span><strong>LSTM / Transformer</strong> {t("analysis.stage2c")}</span></div></div><div className="radar-stage radar-fusion-stage"><h3>{t("analysis.stage3")}</h3><div className="radar-fusion-symbol" aria-hidden>◯<span>◯</span><i>◯</i></div><strong>{t("analysis.fusion")}</strong><p>{t("analysis.fusionText")}</p></div></div><div className="radar-assessment"><BrainCircuit size={38} aria-hidden /><div><strong>{t("analysis.model")}</strong><p>{t("analysis.modelText")}</p></div></div><p className="radar-model-note">{t("analysis.modelNote")}</p></div></section>
      <section className="radar-column radar-results" aria-labelledby="radar-output-title"><div className="radar-column-title"><h2 id="radar-output-title">{t("analysis.outputTitle")}</h2></div><div className="radar-column-body"><article className="radar-output"><div className="radar-risk-map" role="img" aria-label={t("analysis.riskImage")} /><h3>{t("analysis.riskMap")}</h3><p>{t("analysis.riskMapText")}</p></article><article className="radar-output"><RouteIllustration t={t} /><h3>{t("analysis.route")}</h3><p>{t("analysis.routeText")}</p></article><article className="radar-output radar-alert"><Bell size={42} aria-hidden /><div><h3>{t("analysis.alert")}</h3><p>{t("analysis.alertText")}</p></div></article></div></section>
    </main>
    <div className="radar-bottom"><section className="radar-workflow-panel" aria-labelledby="radar-workflow-title"><h2 id="radar-workflow-title">{t("analysis.workflowTitle")}</h2><ol className="radar-workflow" aria-label={t("analysis.workflowTitle")}>{steps.map((id, index) => <li key={id}><div className="radar-step-icon">{index + 1}</div><h3>{t(`analysis.steps.${id}`)}</h3><p>{t(`analysis.steps.${id}Text`)}</p></li>)}</ol></section><section className="radar-benefits" aria-labelledby="radar-benefits-title"><h2 id="radar-benefits-title">{t("analysis.benefitsTitle")}</h2><ul><li><Check aria-hidden />{t("analysis.benefit1")}</li><li><Check aria-hidden />{t("analysis.benefit2")}</li><li><Check aria-hidden />{t("analysis.benefit3")}</li><li><Check aria-hidden />{t("analysis.benefit4")}</li></ul></section></div>
    <footer className="radar-footer"><ShieldCheck size={22} aria-hidden /><p><strong>{t("analysis.scopeStrong")}</strong> {t("analysis.scope")} <Link href="/">{t("common.backHome")}</Link></p></footer>
  </div></div>;
}
