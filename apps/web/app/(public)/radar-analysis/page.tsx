import type { Metadata } from "next";
import Link from "next/link";
import { Bell, BrainCircuit, CalendarDays, Check, CloudSun, Flame, Layers3, MapPinned, Settings2, ShieldCheck } from "lucide-react";
import "./radar-analysis.css";

export const metadata: Metadata = { title: "แนวคิดระบบวิเคราะห์จุดเสี่ยง", robots: { index: false, follow: false } };

const inputs = [
  { Icon: Flame, title: "ข้อมูลความร้อนเชิงพื้นที่", english: "Thermal Map", lines: ["อุณหภูมิพื้นผิว (°C)", "ความแตกต่างของอุณหภูมิ (ΔT)"], swatch: "heat" },
  { Icon: Layers3, title: "ข้อมูลภูมิประเทศ", english: "GIS", lines: ["ความสูงและความลาดชัน", "สิ่งกีดขวาง: ป่า แม่น้ำ ถนน"], swatch: "terrain" },
  { Icon: CloudSun, title: "ข้อมูลสภาพแวดล้อม", english: "Environment", lines: ["อุณหภูมิอากาศ ความชื้น", "ทิศและความเร็วลม ช่วงเวลา"], swatch: "weather" },
  { Icon: CalendarDays, title: "ข้อมูลเหตุการณ์ย้อนหลัง", english: "History", lines: ["ตำแหน่งที่เคยพบเหตุ", "เวลาและความถี่ที่ตรวจยืนยันแล้ว"], swatch: "history" },
];

const steps = [
  { title: "รับข้อมูลหลายรูปแบบ", detail: "ความร้อน GIS สภาพแวดล้อม และเหตุการณ์ย้อนหลัง" },
  { title: "เตรียมข้อมูลและสกัดคุณลักษณะ", detail: "ตรวจคุณภาพ ปรับมาตรฐาน และคำนวณตัวแปรพื้นที่" },
  { title: "วิเคราะห์ด้วยโมเดลที่มีอยู่", detail: "ตรวจรูปแบบพื้นที่ ตาราง และแนวโน้มตามเวลา" },
  { title: "รวมผลหลายข้อมูล", detail: "เชื่อมสัญญาณ พร้อมเก็บที่มาและความไม่แน่นอน" },
  { title: "ประเมินพื้นที่และเส้นทาง", detail: "เสนอจุดที่ควรตรวจและเส้นทางประกอบเหตุผล" },
  { title: "เจ้าหน้าที่ทบทวนและแจ้งเตือน", detail: "ยืนยันข้อมูล ลงผลตรวจ แล้วจึงแจ้งเตือนตามเกณฑ์" },
];

function RouteIllustration() {
  return <svg className="radar-route" viewBox="0 0 340 150" role="img" aria-label="ภาพประกอบเส้นทางสมมติจากจุด A ไป B">
    <rect width="340" height="150" fill="#c8dfb4" />
    <path d="M0 50 Q70 75 130 35 T340 55 M0 120 Q90 85 180 125 T340 105" fill="none" stroke="#9cc1a1" strokeWidth="22" />
    <path d="M0 110 Q70 130 112 85 T220 75 T340 35" fill="none" stroke="#f8f8ed" strokeWidth="15" />
    <path d="M0 110 Q70 130 112 85 T220 75 T340 35" fill="none" stroke="#9a6e56" strokeWidth="2" />
    <path d="M40 112 C90 115 85 78 140 78 S230 66 300 48" fill="none" stroke="#ce2520" strokeWidth="7" strokeDasharray="13 7" />
    <circle cx="40" cy="112" r="17" fill="#db2a22" /><circle cx="300" cy="48" r="17" fill="#db2a22" />
    <text x="33" y="118" fill="white" fontSize="18" fontWeight="700">A</text><text x="293" y="54" fill="white" fontSize="18" fontWeight="700">B</text>
  </svg>;
}

export default function RadarAnalysisPage() {
  return <div className="radar-page"><div className="radar-wrap">
    <header className="radar-heading"><h1>หลักการทำงานของระบบวิเคราะห์จุดเสี่ยงการลักลอบเข้าและคาดการณ์เส้นทาง</h1><p>ระบบวิเคราะห์หลายข้อมูลเพื่อประเมินพื้นที่เสี่ยง โดยใช้ความร้อนและข้อมูลเชิงพื้นที่ช่วยจัดลำดับจุดที่ควรตรวจ</p></header>
    <p className="radar-disclaimer"><strong>ข้อมูลทั้งหมดในหน้านี้เป็นตัวอย่าง</strong> แผนที่และเส้นทางไม่ใช่ผลคาดการณ์จริง AI ช่วยจัดลำดับเท่านั้น เจ้าหน้าที่ต้องตรวจหลักฐานและเป็นผู้ตัดสิน ไม่แสดงชื่อโรงงานหรือพิกัดจริง</p>
    <main className="radar-columns" aria-label="ภาพรวมการวิเคราะห์">
      <section className="radar-column radar-inputs" aria-labelledby="radar-input-title"><div className="radar-column-title"><h2 id="radar-input-title">ข้อมูลนำเข้า <span>(Input)</span></h2><p>ไม่ใช้กล้องหรือวิดีโอ</p></div><div className="radar-column-body">{inputs.map(({ Icon, title, english, lines, swatch }) => <article className="radar-input-row" key={title}><Icon className="radar-input-icon" size={37} aria-hidden /><div><h3>{title} <span>({english})</span></h3><ul>{lines.map(line => <li key={line}>{line}</li>)}</ul></div><div className={`radar-swatch radar-${swatch}`} aria-hidden /></article>)}</div></section>
      <section className="radar-column radar-analysis" aria-labelledby="radar-analysis-title"><div className="radar-column-title"><h2 id="radar-analysis-title">กระบวนการวิเคราะห์ <span>(Multimodal AI)</span></h2></div><div className="radar-column-body radar-analysis-body"><div className="radar-analysis-grid"><div className="radar-stage"><h3>1. เตรียมและสกัดคุณลักษณะ</h3><div className="radar-stage-card"><Settings2 size={28} aria-hidden /><span>ปรับข้อมูลและทำให้เป็นมาตรฐาน</span></div><div className="radar-stage-card"><MapPinned size={28} aria-hidden /><span>คำนวณดัชนีเชิงพื้นที่และสถิติความร้อน</span></div><div className="radar-stage-card"><Layers3 size={28} aria-hidden /><span>สกัดคุณลักษณะพร้อมบันทึกที่มา</span></div></div><div className="radar-stage"><h3>2. วิเคราะห์ด้วย AI</h3><div className="radar-stage-card radar-blue"><BrainCircuit size={28} aria-hidden /><span><strong>CNN / U-Net</strong> รูปแบบพื้นที่</span></div><div className="radar-stage-card radar-purple"><BrainCircuit size={28} aria-hidden /><span><strong>XGBoost / LightGBM</strong> ข้อมูลตาราง</span></div><div className="radar-stage-card radar-green"><BrainCircuit size={28} aria-hidden /><span><strong>LSTM / Transformer</strong> แนวโน้มเวลา</span></div></div><div className="radar-stage radar-fusion-stage"><h3>3. รวมผล</h3><div className="radar-fusion-symbol" aria-hidden>◯<span>◯</span><i>◯</i></div><strong>ผสานสัญญาณหลายชนิด</strong><p>จัดลำดับพื้นที่ที่ควรตรวจ พร้อมเหตุผลและหลักฐานย้อนกลับ</p></div></div><div className="radar-assessment"><BrainCircuit size={38} aria-hidden /><div><strong>แบบจำลองประเมินจุดเสี่ยงและเส้นทาง</strong><p>เสนอ Risk Map และเส้นทางให้เจ้าหน้าที่ทบทวนก่อนใช้</p></div></div><p className="radar-model-note">ชื่อโมเดลจากภาพเป็นแนวคิด ไม่ได้หมายความว่า Over-Loop ฝึกหรือใช้งานโมเดลเหล่านี้แล้ว</p></div></section>
      <section className="radar-column radar-results" aria-labelledby="radar-output-title"><div className="radar-column-title"><h2 id="radar-output-title">ผลลัพธ์ <span>(Output)</span></h2></div><div className="radar-column-body"><article className="radar-output"><div className="radar-risk-map" role="img" aria-label="ภาพประกอบแผนที่ความเสี่ยงแบบไล่สี ไม่ใช่ผลจริง" /><h3>แผนที่ความเสี่ยง <span>(Risk Map)</span></h3><p>แสดงจุดที่ควรตรวจ ไม่ใช่ข้อสรุปว่ามีการกระทำผิด</p></article><article className="radar-output"><RouteIllustration /><h3>เส้นทางที่ควรตรวจ <span>(Predicted Route)</span></h3><p>เส้นทางสมมติสำหรับให้เจ้าหน้าที่ทบทวน</p></article><article className="radar-output radar-alert"><Bell size={42} aria-hidden /><div><h3>การแจ้งเตือนเชิงพื้นที่ <span>(Area Alert)</span></h3><p>ส่งเมื่อมีหลักฐานถึงเกณฑ์และเจ้าหน้าที่ตรวจทานแล้ว</p></div></article></div></section>
    </main>
    <div className="radar-bottom"><section className="radar-workflow-panel" aria-labelledby="radar-workflow-title"><h2 id="radar-workflow-title">ลำดับการทำงานของระบบ <span>(Workflow)</span></h2><ol className="radar-workflow" aria-label="ลำดับการทำงานของระบบ">{steps.map(({ title, detail }, index) => <li key={title}><div className="radar-step-icon">{index + 1}</div><h3>{title}</h3><p>{detail}</p></li>)}</ol></section><section className="radar-benefits" aria-labelledby="radar-benefits-title"><h2 id="radar-benefits-title">ประโยชน์ของระบบ</h2><ul><li><Check aria-hidden />ระบุพื้นที่ที่ควรตรวจล่วงหน้า</li><li><Check aria-hidden />ช่วยวางแผนเฝ้าระวังและจัดสรรกำลัง</li><li><Check aria-hidden />ลดความเสี่ยงในพื้นที่ควบคุม</li><li><Check aria-hidden />ใช้กับพื้นที่กว้างโดยไม่ต้องพึ่งกล้องหรือวิดีโอ</li></ul></section></div>
    <footer className="radar-footer"><ShieldCheck size={22} aria-hidden /><p><strong>ขอบเขตหน้านี้:</strong> เป็นหน้าแนวคิดเพื่อให้ตรวจ UX/UI ยังไม่เชื่อม API ไม่ฝึกโมเดล ไม่คำนวณคะแนน และไม่ส่งการแจ้งเตือนจริง <Link href="/">กลับหน้าแรก</Link></p></footer>
  </div></div>;
}
