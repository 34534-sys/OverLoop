//! Assessment providers: Gemini (real) and a deterministic mock for offline dev.

use crate::imaging::Prepared;
use crate::model::{CategoryHint, RawAssessment, RawObservation};
use base64::Engine;
use serde_json::{json, Value};
use std::time::Duration;

/// Official AI for Thai VQA API. Its one-image contract means multi-shot observations
/// are requested concurrently and merged by the rubric's worst-observation rule.
pub struct Pathumma {
    key: String,
    endpoint: String,
    http: reqwest::Client,
}

impl Pathumma {
    pub fn new(key: String) -> Self {
        Self::with_endpoint(key, "https://api.aiforthai.in.th/vqa/inference/".into())
    }

    pub fn with_endpoint(key: String, endpoint: String) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(35)).build().expect("http client");
        Self { key, endpoint, http }
    }

    async fn ask(&self, img: &Prepared, prompt: String) -> Result<Value, String> {
        let form = reqwest::multipart::Form::new()
            .text("query", prompt)
            .part("file", reqwest::multipart::Part::bytes(img.jpeg.clone()).file_name("device.jpg").mime_str("image/jpeg").map_err(|e| e.to_string())?);
        let resp = self.http.post(&self.endpoint).header("Apikey", &self.key).header("X-lib", "ai4thai-lib")
            .multipart(form).send().await.map_err(|e| format!("request: {e}"))?;
        let status = resp.status();
        let body: Value = resp.json().await.map_err(|e| format!("decode: {e}"))?;
        if !status.is_success() { return Err(format!("pathumma status {status}")); }
        let content = body.get("content").ok_or("pathumma: missing content")?;
        if content.is_object() { return Ok(content.clone()); }
        let text = content.as_str().ok_or("pathumma: invalid content")?.trim();
        let text = text.strip_prefix("```json").or_else(|| text.strip_prefix("```")).unwrap_or(text)
            .strip_suffix("```").unwrap_or(text).trim();
        serde_json::from_str(text).map_err(|e| format!("pathumma json: {e}"))
    }

    pub async fn assess(&self, img: &Prepared, cats: &[CategoryHint]) -> Result<RawAssessment, String> {
        let categories = cats.iter().map(|c| format!("{} ({})", c.slug, c.name_th)).collect::<Vec<_>>().join(", ");
        let prompt = format!("ดูรูปอุปกรณ์อิเล็กทรอนิกส์นี้ ตอบ JSON object เท่านั้น ห้ามใส่ markdown: \
            {{\"category_slug\":\"\",\"device_type\":\"\",\"condition\":\"recycle\",\"hazards\":[],\"confidence\":0.0,\"est_weight_kg\":0.0,\"advice_th\":\"\"}}. \
            category_slug ต้องเป็นหนึ่งใน {categories}. condition ใช้ reusable, repairable, recycle หรือ hazardous. \
            hazards ใส่เฉพาะอันตรายที่มองเห็นจริง; ไม่แน่ใจให้ confidence ต่ำและไม่เดา. advice_th เป็นภาษาไทยสั้น ๆ");
        serde_json::from_value(self.ask(img, prompt).await?).map_err(|e| format!("pathumma assessment: {e}"))
    }

    pub async fn observe(&self, shots: &[(String, Prepared)], category: Option<&str>, cats: &[CategoryHint]) -> Result<RawObservation, String> {
        let categories = cats.iter().map(|c| format!("{} ({})", c.slug, c.name_th)).collect::<Vec<_>>().join(", ");
        let rubric = category.and_then(rubric::rubric);
        let parts = category.filter(|_| rubric.is_some()).map(rubric::parts_prompt).unwrap_or_default();
        let results = futures::future::try_join_all(shots.iter().map(|(shot, img)| {
            let categories = &categories;
            let parts = &parts;
            async move {
            let prompt = format!("ดูรูปมุม {shot} ของอุปกรณ์หนึ่งชิ้น ตอบ JSON object เท่านั้น ห้ามใส่ markdown: \
                {{\"category_slug\":\"\",\"device_type\":\"\",\"brand_model_guess\":\"\",\"hazards\":[],\"observations\":[],\"not_device_shots\":[],\"est_weight_kg\":0.0,\"advice_th\":\"\"}}. \
                category_slug เลือกจาก {categories}; หมวดที่ผู้ใช้เลือกคือ {}. \
                สำหรับ observations ใช้ part จาก {parts}; แต่ละรายการมี part, state (ok/damaged/missing/unseen), severity (1-3 เมื่อ damaged), evidence ภาษาไทย, confidence 0-1, shot เป็น {shot}. \
                รายงานเฉพาะสิ่งที่เห็นจริง ถ้าไม่เห็นให้ unseen ห้ามเดา. ถ้าไม่มีอุปกรณ์ในรูป ให้ not_device_shots เป็น [\"{shot}\"]. \
                hazards ใส่เฉพาะความเสี่ยงที่เห็นจริง เช่น แบตบวมหรือรั่ว. advice_th เป็นคำแนะนำภาษาไทยสั้น ๆ", category.unwrap_or("ไม่ระบุ"));
            let mut raw: RawObservation = serde_json::from_value(self.ask(img, prompt).await?).map_err(|e| format!("pathumma observation: {e}"))?;
            for obs in &mut raw.observations { obs.shot = shot.clone(); }
            raw.not_device_shots.retain(|s| s == shot);
            Ok::<_, String>(raw)
        }})).await?;
        let mut merged = RawObservation::default();
        for mut raw in results {
            if merged.category_slug.is_empty() { merged.category_slug = std::mem::take(&mut raw.category_slug); }
            if merged.device_type.is_empty() { merged.device_type = std::mem::take(&mut raw.device_type); }
            if merged.brand_model_guess.is_empty() { merged.brand_model_guess = std::mem::take(&mut raw.brand_model_guess); }
            if merged.est_weight_kg <= 0.0 { merged.est_weight_kg = raw.est_weight_kg; }
            if merged.advice_th.is_empty() { merged.advice_th = std::mem::take(&mut raw.advice_th); }
            merged.hazards.extend(raw.hazards);
            merged.observations.extend(raw.observations);
            merged.not_device_shots.extend(raw.not_device_shots);
        }
        merged.hazards.sort(); merged.hazards.dedup();
        Ok(merged)
    }
}

pub struct Gemini {
    key: String,
    pub model: String,
    /// API origin; tests point it at a local fake.
    base: String,
    http: reqwest::Client,
}

impl Gemini {
    pub fn new(key: String, model: String) -> Self {
        Self::with_base(key, model, "https://generativelanguage.googleapis.com".into())
    }

    pub fn with_base(key: String, model: String, base: String) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().expect("http client");
        Self { key, model, base, http }
    }

    fn url(&self) -> String {
        format!("{}/v1beta/models/{}:generateContent", self.base, self.model)
    }

    pub async fn assess(&self, img: &Prepared, cats: &[CategoryHint]) -> Result<RawAssessment, String> {
        let cat_list = cats
            .iter()
            .map(|c| format!("- {} ({}){}", c.slug, c.name_th, if c.hazardous { " [อันตราย]" } else { "" }))
            .collect::<Vec<_>>()
            .join("\n");
        let prompt = format!(
            "คุณเป็นผู้เชี่ยวชาญคัดแยกขยะอิเล็กทรอนิกส์ในประเทศไทย ดูรูปแล้วประเมินอุปกรณ์หลักในภาพ\n\
             เลือก category_slug จากรายการนี้เท่านั้น:\n{cat_list}\n\n\
             condition: reusable (ยังใช้งานได้/บริจาคได้), repairable (ซ่อมได้), recycle (ต้องรีไซเคิล), \
             hazardous (มีความเสี่ยง เช่น แบตบวม รั่ว จอแตกมีสารอันตราย หลอดแตก)\n\
             hazards: รายการความเสี่ยงที่มองเห็นจริงเป็นภาษาไทยสั้นๆ (ว่างถ้าไม่มี)\n\
             est_weight_kg: น้ำหนักโดยประมาณของอุปกรณ์\n\
             device_type: ชื่ออุปกรณ์ภาษาไทยสั้นๆ เช่น \"สมาร์ตโฟน\"\n\
             advice_th: คำแนะนำ 1-2 ประโยคว่าควรเตรียมอย่างไรก่อนนำไปส่ง (เช่น ลบข้อมูล ติดเทปขั้วแบต)\n\
             confidence: 0-1 ถ้าภาพไม่ใช่อุปกรณ์อิเล็กทรอนิกส์ให้ confidence ต่ำกว่า 0.3"
        );
        let schema = json!({
            "type": "OBJECT",
            "properties": {
                "category_slug": {"type": "STRING", "enum": cats.iter().map(|c| c.slug.clone()).collect::<Vec<_>>()},
                "device_type": {"type": "STRING"},
                "condition": {"type": "STRING", "enum": ["reusable","repairable","recycle","hazardous"]},
                "hazards": {"type": "ARRAY", "items": {"type": "STRING"}},
                "confidence": {"type": "NUMBER"},
                "est_weight_kg": {"type": "NUMBER"},
                "advice_th": {"type": "STRING"}
            },
            "required": ["category_slug","device_type","condition","hazards","confidence","est_weight_kg","advice_th"]
        });
        let body = json!({
            "contents": [{"parts": [
                {"text": prompt},
                {"inline_data": {"mime_type": "image/jpeg",
                    "data": base64::engine::general_purpose::STANDARD.encode(&img.jpeg)}}
            ]}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema, "temperature": 0.2}
        });
        let url = self.url();
        let resp = self
            .http
            .post(url)
            .header("x-goog-api-key", &self.key)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("request: {e}"))?;
        let status = resp.status();
        let v: Value = resp.json().await.map_err(|e| format!("decode: {e}"))?;
        if !status.is_success() {
            return Err(format!("gemini status {status}: {}", v["error"]["message"]));
        }
        let text = v["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .ok_or("gemini: empty response")?;
        serde_json::from_str(text).map_err(|e| format!("gemini json: {e}"))
    }
}

/// Deterministic stand-in used when no API key is configured or Gemini fails.
/// Uses image shape + a content hash so the same photo always gives the same answer.
pub fn mock(img: &Prepared, cats: &[CategoryHint]) -> RawAssessment {
    let hash = img.jpeg.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
    let aspect = img.height as f64 / img.width as f64;
    let pick = |slug: &str| cats.iter().any(|c| c.slug == slug).then(|| slug.to_string());
    let slug = if aspect > 1.3 {
        pick("phone-tablet")
    } else if aspect < 0.66 {
        pick("screen")
    } else {
        None
    }
    .unwrap_or_else(|| cats.get((hash % cats.len().max(1) as u64) as usize).map(|c| c.slug.clone()).unwrap_or_default());

    let (device_type, weight) = match slug.as_str() {
        "phone-tablet" => ("สมาร์ตโฟน", 0.2),
        "computer" => ("โน้ตบุ๊ก", 2.0),
        "screen" => ("จอภาพ", 4.5),
        "battery" => ("แบตเตอรี่", 0.1),
        "cable-charger" => ("สายชาร์จ", 0.15),
        "lamp" => ("หลอดไฟ", 0.1),
        "printer-ink" => ("เครื่องพิมพ์", 5.0),
        "large-appliance" => ("เครื่องใช้ไฟฟ้าขนาดใหญ่", 30.0),
        _ => ("เครื่องใช้ไฟฟ้าขนาดเล็ก", 1.5),
    };
    let hazardous = cats.iter().any(|c| c.slug == slug && c.hazardous);
    let condition = if hazardous {
        "hazardous"
    } else {
        ["reusable", "repairable", "recycle"][((hash >> 8) % 3) as usize]
    };
    RawAssessment {
        category_slug: slug,
        device_type: device_type.into(),
        condition: condition.into(),
        hazards: vec![],
        confidence: 0.35,
        est_weight_kg: weight,
        advice_th: "ผลประเมินจำลอง (ยังไม่ได้เชื่อมต่อ AI) — เจ้าหน้าที่จะตรวจสอบประเภทและชั่งน้ำหนักจริงที่จุดรับ".into(),
    }
}

use crate::rubric::{self, Observation, State};

impl Gemini {
    /// One request with every photo: the model reports per-part observations only (no score).
    pub async fn observe(&self, shots: &[(String, Prepared)], category: Option<&str>, cats: &[CategoryHint]) -> Result<RawObservation, String> {
        let rubrics = rubric::rubrics();
        let wanted: Vec<(&String, &rubric::Rubric)> = rubrics
            .categories
            .iter()
            .filter(|(slug, _)| category.map_or(true, |c| c == slug.as_str()))
            .collect();
        let parts_list = wanted
            .iter()
            .map(|(slug, _)| format!("หมวด {slug}:\n{}", rubric::parts_prompt(slug)))
            .collect::<Vec<_>>()
            .join("\n");
        let cat_list = cats.iter().map(|c| format!("{} ({})", c.slug, c.name_th)).collect::<Vec<_>>().join(", ");
        let prompt = format!(
            "คุณเป็นช่างตรวจสภาพอุปกรณ์อิเล็กทรอนิกส์ ดูรูปทุกมุมของอุปกรณ์ชิ้นเดียวกัน แล้วรายงานสิ่งที่เห็นเท่านั้น ห้ามให้คะแนน\n\
             category_slug เลือกจาก: {cat_list}\n\
             ชิ้นส่วนที่ต้องรายงาน (ใช้ id ตามนี้เท่านั้น):\n{parts_list}\n\n\
             observations: ทุกชิ้นส่วนของหมวดนั้น state = ok | damaged | missing | unseen (unseen ถ้ามองไม่เห็นในรูปใดเลย ห้ามเดา)\n\
             severity 1-3 เฉพาะ damaged (1 เล็กน้อย เช่น รอยขีดข่วน, 2 ปานกลาง เช่น ร้าวบางส่วน, 3 รุนแรง เช่น แตกทั้งแผ่น)\n\
             evidence: สิ่งที่เห็นในรูปสั้นๆ ภาษาไทย, shot: มุมที่เห็น, confidence 0-1\n\
             hazards: ความเสี่ยงที่เห็นจริง เช่น แบตบวม รั่ว หลอดแตก (ว่างถ้าไม่มี)\n\
             not_device_shots: มุมที่ไม่มีอุปกรณ์อิเล็กทรอนิกส์ในรูป\n\
             est_weight_kg น้ำหนักโดยประมาณ, device_type ชื่ออุปกรณ์ภาษาไทยสั้นๆ, brand_model_guess ยี่ห้อ/รุ่นถ้าเดาได้ (ว่างถ้าไม่แน่ใจ)\n\
             advice_th: คำแนะนำ 1-2 ประโยคก่อนนำไปส่ง (เช่น สำรองและลบข้อมูล ติดเทปขั้วแบต)"
        );
        let obs_schema = json!({"type": "OBJECT", "properties": {
            "part": {"type": "STRING"}, "state": {"type": "STRING", "enum": ["ok","damaged","missing","unseen"]},
            "severity": {"type": "INTEGER"}, "evidence": {"type": "STRING"}, "confidence": {"type": "NUMBER"}, "shot": {"type": "STRING"}},
            "required": ["part","state"]});
        let schema = json!({"type": "OBJECT", "properties": {
            "category_slug": {"type": "STRING", "enum": cats.iter().map(|c| c.slug.clone()).collect::<Vec<_>>()},
            "device_type": {"type": "STRING"}, "brand_model_guess": {"type": "STRING"},
            "hazards": {"type": "ARRAY", "items": {"type": "STRING"}},
            "observations": {"type": "ARRAY", "items": obs_schema},
            "not_device_shots": {"type": "ARRAY", "items": {"type": "STRING"}},
            "est_weight_kg": {"type": "NUMBER"}, "advice_th": {"type": "STRING"}},
            "required": ["category_slug","device_type","hazards","observations","est_weight_kg","advice_th"]});
        let mut parts = vec![json!({"text": prompt})];
        for (shot, img) in shots {
            parts.push(json!({"text": format!("รูปมุม: {shot}")}));
            parts.push(json!({"inline_data": {"mime_type": "image/jpeg",
                "data": base64::engine::general_purpose::STANDARD.encode(&img.jpeg)}}));
        }
        let body = json!({"contents": [{"parts": parts}],
            "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema, "temperature": 0.1}});
        let url = self.url();
        let resp = self.http.post(url).header("x-goog-api-key", &self.key).json(&body).send().await
            .map_err(|e| format!("request: {e}"))?;
        let status = resp.status();
        let v: Value = resp.json().await.map_err(|e| format!("decode: {e}"))?;
        if !status.is_success() {
            return Err(format!("gemini status {status}: {}", v["error"]["message"]));
        }
        let text = v["candidates"][0]["content"]["parts"][0]["text"].as_str().ok_or("gemini: empty response")?;
        serde_json::from_str(text).map_err(|e| format!("gemini json: {e}"))
    }
}

/// Deterministic offline stand-in: every part is observed from the photos taken; a content hash
/// decides one plausible defect so the UI shows a realistic, repeatable result.
pub fn mock_observe(shots: &[(String, Prepared)], category: Option<&str>, cats: &[CategoryHint]) -> RawObservation {
    let first = &shots[0].1;
    let base = mock(first, cats);
    let slug = category.filter(|c| rubric::rubric(c).is_some()).map(str::to_string).unwrap_or(base.category_slug);
    let hash = shots.iter().flat_map(|(_, p)| p.jpeg.iter()).fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
    let taken: Vec<&str> = shots.iter().map(|(s, _)| s.as_str()).collect();
    let mut observations = Vec::new();
    if let Some(r) = rubric::rubric(&slug) {
        let defect = (hash % r.parts.len() as u64) as usize;
        for (i, p) in r.parts.iter().enumerate() {
            // A part named like an optional shot that wasn't photographed stays unseen.
            let unseen = r.shots.iter().any(|s| s.id == p.id && !taken.contains(&s.id.as_str()));
            let (state, severity) = if unseen {
                (State::Unseen, 0)
            } else if i == defect && hash % 3 != 0 {
                (State::Damaged, ((hash >> 4) % 3 + 1) as u8)
            } else {
                (State::Ok, 0)
            };
            observations.push(Observation {
                part: p.id.clone(),
                state,
                severity,
                evidence: if state == State::Damaged { "ผลจำลอง: พบร่องรอยความเสียหาย".into() } else { String::new() },
                confidence: 0.35,
                shot: shots[0].0.clone(),
            });
        }
    }
    RawObservation {
        category_slug: slug,
        device_type: base.device_type,
        brand_model_guess: String::new(),
        hazards: vec![],
        observations,
        not_device_shots: vec![],
        est_weight_kg: base.est_weight_kg,
        advice_th: base.advice_th,
    }
}

#[cfg(test)]
mod pathumma_tests {
    use super::*;
    use axum::{extract::Multipart, http::{HeaderMap, StatusCode}, routing::post, Json, Router};

    fn img() -> Prepared {
        Prepared { jpeg: vec![0xff, 0xd8, 0xff, 0xd9], width: 400, height: 400, brightness: 100.0, sharpness: 30.0 }
    }

    async fn server() -> String {
        async fn answer(headers: HeaderMap, mut mp: Multipart) -> (StatusCode, Json<Value>) {
            if headers.get("apikey").and_then(|v| v.to_str().ok()) != Some("test-key") {
                return (StatusCode::UNAUTHORIZED, Json(json!({"error":"wrong key"})));
            }
            let mut query = String::new();
            let mut got_file = false;
            while let Ok(Some(field)) = mp.next_field().await {
                match field.name() {
                    Some("query") => query = field.text().await.unwrap_or_default(),
                    Some("file") => got_file = field.bytes().await.map(|b| !b.is_empty()).unwrap_or(false),
                    _ => {}
                }
            }
            if !got_file { return (StatusCode::BAD_REQUEST, Json(json!({"error":"missing file"}))); }
            let content = if query.contains("รูปมุม screen") {
                json!({"category_slug":"phone-tablet","device_type":"มือถือ","observations":[{"part":"screen","state":"damaged","severity":2}],"hazards":[],"est_weight_kg":0.2})
            } else if query.contains("รูปมุม back") {
                json!({"category_slug":"phone-tablet","device_type":"มือถือ","observations":[{"part":"screen","state":"ok"}],"hazards":[],"est_weight_kg":0.2})
            } else {
                json!({"category_slug":"phone-tablet","device_type":"มือถือ","condition":"repairable","hazards":[],"confidence":0.7,"est_weight_kg":0.2,"advice_th":"ลบข้อมูลก่อนส่ง"})
            };
            (StatusCode::OK, Json(json!({"content": content.to_string()})))
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/vqa/inference/", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, Router::new().route("/vqa/inference/", post(answer))).await.unwrap(); });
        url
    }

    #[tokio::test]
    async fn posts_the_official_contract_and_merges_shots() {
        let p = Pathumma::with_endpoint("test-key".into(), server().await);
        let cats = vec![CategoryHint { slug: "phone-tablet".into(), name_th: "มือถือ".into(), hazardous: false }];
        let assessment = p.assess(&img(), &cats).await.unwrap();
        assert_eq!(assessment.device_type, "มือถือ");
        let shots = vec![("screen".into(), img()), ("back".into(), img())];
        let observation = p.observe(&shots, Some("phone-tablet"), &cats).await.unwrap();
        assert_eq!(observation.observations.len(), 2);
        assert_eq!(observation.observations[0].shot, "screen");
        assert_eq!(observation.observations[1].shot, "back");
        let validated = rubric::validate_observations("phone-tablet", observation.observations);
        assert_eq!(validated.len(), 1);
        assert_eq!(validated[0].state, State::Damaged);
    }
}
