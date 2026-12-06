//! EcoCycle vision service: POST /analyze (multipart: image, categories) → Assessment JSON.
//! Stateless; never touches the database.

mod imaging;
mod model;
mod providers;
mod rubric;

use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use model::{Assessment, CategoryHint};
use serde_json::json;
use std::sync::Arc;

struct AppState {
    gemini: Option<providers::Gemini>,
    pathumma: Option<providers::Pathumma>,
    provider: String,
    /// Explicit development-only switch. Never fabricate an assessment in production.
    allow_mock: bool,
    /// When set, /analyze requires `X-Vision-Token` (the service is reachable only by the API).
    token: Option<String>,
    /// At most a couple of images decode at once, so memory stays bounded on small instances.
    decode_slots: tokio::sync::Semaphore,
}

fn reject(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(json!({"error": {"code": code, "message": message}}))).into_response()
}

/// Length-independent comparison so the token can't be guessed byte by byte from timing.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// When VISION_TOKEN is set every route except /healthz needs X-Vision-Token.
fn unauthorized(st: &AppState, headers: &HeaderMap) -> Option<Response> {
    let want = st.token.as_ref()?;
    let got = headers.get("x-vision-token").map(|v| v.as_bytes()).unwrap_or_default();
    (!same(got, want.as_bytes())).then(|| reject(StatusCode::UNAUTHORIZED, "unauthorized", "missing or wrong vision token"))
}

async fn analyze(State(st): State<Arc<AppState>>, headers: HeaderMap, mut mp: Multipart) -> Response {
    if let Some(r) = unauthorized(&st, &headers) {
        return r;
    }
    let mut image: Option<Vec<u8>> = None;
    let mut cats: Vec<CategoryHint> = vec![];
    while let Ok(Some(field)) = mp.next_field().await {
        match field.name() {
            Some("image") => match field.bytes().await {
                Ok(b) => image = Some(b.to_vec()),
                Err(_) => return reject(StatusCode::UNPROCESSABLE_ENTITY, "image_too_large", "รูปภาพต้องไม่เกิน 10 MB"),
            },
            Some("categories") => {
                let text = field.text().await.unwrap_or_default();
                cats = serde_json::from_str(&text).unwrap_or_default();
            }
            _ => {}
        }
    }
    let Some(bytes) = image else {
        return reject(StatusCode::BAD_REQUEST, "no_image", "กรุณาแนบรูปภาพ");
    };
    if cats.is_empty() {
        return reject(StatusCode::BAD_REQUEST, "no_categories", "categories is required");
    }

    // Decoding/resizing is CPU-bound: keep it off the async workers.
    let Ok(_slot) = st.decode_slots.acquire().await else {
        return reject(StatusCode::SERVICE_UNAVAILABLE, "busy", "image worker unavailable");
    };
    let prepared = match tokio::task::spawn_blocking(move || imaging::prepare(&bytes)).await {
        Ok(Ok(p)) => p,
        Ok(Err(rej)) => return reject(StatusCode::UNPROCESSABLE_ENTITY, rej.code(), rej.message_th()),
        Err(_) => return reject(StatusCode::INTERNAL_SERVER_ERROR, "internal", "image worker failed"),
    };
    tracing::info!(w = prepared.width, h = prepared.height, brightness = prepared.brightness,
        sharpness = prepared.sharpness, "image accepted");

    let result: Assessment = if st.provider == "pathumma" {
        // Pathumma first; Gemini (when configured) backs it up. Never a mock in this mode.
        let mut out = None;
        if let Some(p) = &st.pathumma {
            match p.assess(&prepared, &cats).await {
                Ok(raw) => out = Some(model::validate(raw, &cats, "pathumma", "pathumma-vqa")),
                Err(e) => tracing::error!(error = %e, "pathumma assessment failed"),
            }
        }
        if out.is_none() {
            if let Some(g) = &st.gemini {
                match g.assess(&prepared, &cats).await {
                    Ok(raw) => out = Some(model::validate(raw, &cats, "gemini", &g.model)),
                    Err(e) => tracing::error!(error = %e, "gemini backup failed"),
                }
            }
        }
        match out {
            Some(a) => a,
            None => return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ระบบ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง"),
        }
    } else { match &st.gemini {
        Some(g) => match g.assess(&prepared, &cats).await {
            Ok(raw) => model::validate(raw, &cats, "gemini", &g.model),
            Err(e) if st.allow_mock => {
                tracing::warn!(error = %e, "gemini failed, using development mock");
                model::validate(providers::mock(&prepared, &cats), &cats, "mock-fallback", "heuristic-v1")
            }
            Err(e) => {
                tracing::error!(error = %e, "vision provider failed");
                return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ระบบ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง");
            }
        },
        None if st.allow_mock => model::validate(providers::mock(&prepared, &cats), &cats, "mock", "heuristic-v1"),
        None => return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ยังไม่ได้ตั้งค่าระบบ AI กรุณาลองใหม่ภายหลัง"),
    }};
    Json(result).into_response()
}

const MAX_SHOTS: usize = 4;
const MAX_ASSESS_BYTES: usize = 12 * 1024 * 1024;

fn app(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/analyze", post(analyze).layer(DefaultBodyLimit::max(imaging::MAX_BYTES + 64 * 1024)))
        .route("/assess", post(assess).layer(DefaultBodyLimit::max(MAX_ASSESS_BYTES + 64 * 1024)))
        .route("/score", post(score))
        .route("/report-quality", post(report_quality).layer(DefaultBodyLimit::max(4 * 1024 * 1024 + 64 * 1024)))
        .route("/rubrics", get(rubrics_route))
        .with_state(state)
}

/// Non-AI quality suggestion for a citizen report photo. Rejections never discard
/// the report: the Go API stores the photo and the officer makes the final label.
async fn report_quality(State(st): State<Arc<AppState>>, headers: HeaderMap, mut mp: Multipart) -> Response {
    if let Some(r) = unauthorized(&st, &headers) {
        return r;
    }
    let mut image = None;
    while let Ok(Some(field)) = mp.next_field().await {
        if field.name() == Some("image") {
            image = field.bytes().await.ok().map(|b| b.to_vec());
            break;
        }
    }
    let Some(bytes) = image else {
        return reject(StatusCode::BAD_REQUEST, "no_image", "กรุณาแนบรูปภาพ");
    };
    let result = tokio::task::spawn_blocking(move || imaging::prepare(&bytes)).await;
    let (quality, reason) = match result {
        Ok(Ok(_)) => ("usable", "ภาพมีคุณภาพพอให้เจ้าหน้าที่ตรวจ"),
        Ok(Err(imaging::Rejection::TooDark)) => ("dark", "รูปมืด"),
        Ok(Err(imaging::Rejection::TooBright)) => ("bright", "รูปสว่างจ้า"),
        Ok(Err(imaging::Rejection::TooBlurry)) => ("blurry", "รูปเบลอ"),
        Ok(Err(imaging::Rejection::TooSmall)) => ("too_small", "รูปเล็กเกินไป"),
        Ok(Err(_)) => ("invalid", "อ่านรูปเพื่อประเมินคุณภาพไม่ได้"),
        Err(_) => return reject(StatusCode::INTERNAL_SERVER_ERROR, "quality_unavailable", "ตรวจคุณภาพรูปไม่ได้"),
    };
    Json(json!({"quality": quality, "reason_th": reason, "processor": "image-quality-v1"})).into_response()
}

async fn rubrics_route(State(st): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    if let Some(r) = unauthorized(&st, &headers) {
        return r;
    }
    Json(rubric::rubrics()).into_response()
}

#[derive(serde::Deserialize)]
struct ScoreInput {
    category: String,
    #[serde(default)]
    observations: Vec<rubric::Observation>,
    #[serde(default)]
    hazards: Vec<String>,
    #[serde(default)]
    shots: Vec<String>,
}

/// Re-score staff-confirmed (or manually entered) observations with the rubric.
async fn score(State(st): State<Arc<AppState>>, headers: HeaderMap, Json(input): Json<ScoreInput>) -> Response {
    if let Some(r) = unauthorized(&st, &headers) {
        return r;
    }
    let obs = rubric::validate_observations(&input.category, input.observations);
    let hazards: Vec<String> = input.hazards.iter().map(|h| h.trim().chars().take(80).collect::<String>()).filter(|h| !h.is_empty()).take(5).collect();
    match rubric::score(&input.category, &obs, &hazards, &input.shots) {
        Some(s) => {
            let mut v = serde_json::to_value(&s).expect("serialisable");
            v["condition"] = json!(rubric::route_condition(s.route));
            v["observations"] = json!(obs);
            v["hazards"] = json!(hazards);
            Json(v).into_response()
        }
        None => reject(StatusCode::BAD_REQUEST, "unknown_category", "unknown category"),
    }
}

#[derive(serde::Serialize)]
struct Rejected {
    shot: String,
    code: &'static str,
    message: &'static str,
}

/// Several photos of one device → per-part observations (AI or mock) → rubric score.
async fn assess(State(st): State<Arc<AppState>>, headers: HeaderMap, mut mp: Multipart) -> Response {
    if let Some(r) = unauthorized(&st, &headers) {
        return r;
    }
    let mut images: Vec<Vec<u8>> = vec![];
    let mut shots: Vec<String> = vec![];
    let mut category: Option<String> = None;
    let mut cats: Vec<CategoryHint> = vec![];
    while let Ok(Some(field)) = mp.next_field().await {
        match field.name() {
            Some("image") => match field.bytes().await {
                Ok(b) => images.push(b.to_vec()),
                Err(_) => return reject(StatusCode::PAYLOAD_TOO_LARGE, "images_too_large", "รูปทั้งหมดรวมกันต้องไม่เกิน 12 MB"),
            },
            Some("shot") => shots.push(field.text().await.unwrap_or_default().trim().chars().take(32).collect()),
            Some("category") => category = Some(field.text().await.unwrap_or_default()).filter(|c| rubric::rubric(c).is_some()),
            Some("categories") => cats = serde_json::from_str(&field.text().await.unwrap_or_default()).unwrap_or_default(),
            _ => {}
        }
    }
    if images.is_empty() {
        return reject(StatusCode::BAD_REQUEST, "no_image", "กรุณาแนบรูปภาพ");
    }
    if images.len() > MAX_SHOTS {
        return reject(StatusCode::BAD_REQUEST, "too_many_images", "ส่งรูปได้ไม่เกิน 4 รูปต่อการประเมิน");
    }
    if cats.is_empty() {
        return reject(StatusCode::BAD_REQUEST, "no_categories", "categories is required");
    }
    while shots.len() < images.len() {
        shots.push(if shots.is_empty() { "item".into() } else { format!("extra{}", shots.len()) });
    }

    let mut prepared: Vec<(String, imaging::Prepared)> = vec![];
    let mut rejected: Vec<Rejected> = vec![];
    for (bytes, shot) in images.into_iter().zip(shots.into_iter()) {
        let Ok(_slot) = st.decode_slots.acquire().await else {
            return reject(StatusCode::SERVICE_UNAVAILABLE, "busy", "image worker unavailable");
        };
        match tokio::task::spawn_blocking(move || imaging::prepare(&bytes)).await {
            Ok(Ok(p)) => prepared.push((shot, p)),
            Ok(Err(rej)) => rejected.push(Rejected { shot, code: rej.code(), message: rej.message_th() }),
            Err(_) => return reject(StatusCode::INTERNAL_SERVER_ERROR, "internal", "image worker failed"),
        }
    }
    if prepared.is_empty() {
        let first = &rejected[0];
        return reject(StatusCode::UNPROCESSABLE_ENTITY, first.code, first.message);
    }

    let (raw, provider, model_version) = if st.provider == "pathumma" {
        // Pathumma first; Gemini (when configured) backs it up. Never a mock in this mode.
        let mut out = None;
        if let Some(p) = &st.pathumma {
            match p.observe(&prepared, category.as_deref(), &cats).await {
                Ok(raw) => out = Some((raw, "pathumma", "pathumma-vqa".to_string())),
                Err(e) => tracing::error!(error = %e, "pathumma observation failed"),
            }
        }
        if out.is_none() {
            if let Some(g) = &st.gemini {
                match g.observe(&prepared, category.as_deref(), &cats).await {
                    Ok(raw) => out = Some((raw, "gemini", g.model.clone())),
                    Err(e) => tracing::error!(error = %e, "gemini backup failed"),
                }
            }
        }
        match out {
            Some(o) => o,
            None => return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ระบบ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง"),
        }
    } else { match &st.gemini {
        Some(g) => match g.observe(&prepared, category.as_deref(), &cats).await {
            Ok(raw) => (raw, "gemini", g.model.clone()),
            Err(e) if st.allow_mock => {
                tracing::warn!(error = %e, "gemini observe failed, using development mock");
                (providers::mock_observe(&prepared, category.as_deref(), &cats), "mock-fallback", "heuristic-v1".into())
            }
            Err(e) => {
                tracing::error!(error = %e, "vision provider failed");
                return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ระบบ AI ไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง");
            }
        },
        None if st.allow_mock => (providers::mock_observe(&prepared, category.as_deref(), &cats), "mock", "heuristic-v1".into()),
        None => return reject(StatusCode::SERVICE_UNAVAILABLE, "ai_unavailable", "ยังไม่ได้ตั้งค่าระบบ AI กรุณาลองใหม่ภายหลัง"),
    }};

    // The caller's category wins; otherwise the model's, if it's one we have a rubric for.
    let category_slug = category
        .or_else(|| Some(raw.category_slug.clone()).filter(|c| rubric::rubric(c).is_some()))
        .unwrap_or_else(|| "small-appliance".into());
    for shot in &raw.not_device_shots {
        if prepared.iter().any(|(s, _)| s == shot) {
            rejected.push(Rejected { shot: shot.clone(), code: "not_a_device", message: "ไม่พบอุปกรณ์ในรูปนี้ กรุณาถ่ายใหม่" });
        }
    }
    let good_shots: Vec<String> = prepared.iter().map(|(s, _)| s.clone()).filter(|s| !raw.not_device_shots.contains(s)).collect();
    let mut observations: Vec<rubric::Observation> = rubric::validate_observations(&category_slug, raw.observations)
        .into_iter()
        .filter(|o| o.shot.is_empty() || good_shots.contains(&o.shot))
        .collect();
    // Unsure damage costs nothing here; staff confirm those parts at the counter.
    let needs_check = rubric::hold_uncertain(&mut observations);
    let hazards: Vec<String> = raw.hazards.iter().map(|h| h.trim().chars().take(80).collect::<String>()).filter(|h| !h.is_empty()).take(5).collect();
    let scored = rubric::score(&category_slug, &observations, &hazards, &good_shots).expect("category has a rubric");
    if !provider.starts_with("mock") && hazards.is_empty() && scored.completeness < 0.6 {
        return reject(StatusCode::UNPROCESSABLE_ENTITY, "insufficient_evidence", "AI มองเห็นชิ้นส่วนไม่เพียงพอ กรุณาถ่ายอุปกรณ์ให้ชัดจากหลายมุมแล้วลองใหม่");
    }
    let est_weight_kg = if raw.est_weight_kg.is_finite() { raw.est_weight_kg.clamp(0.01, 500.0) } else { 0.5 };

    Json(json!({
        "category_slug": category_slug,
        "device_type": raw.device_type.trim().chars().take(60).collect::<String>(),
        "brand_model_guess": raw.brand_model_guess.trim().chars().take(60).collect::<String>(),
        "hazards": hazards,
        "observations": observations,
        "rejected_images": rejected,
        "shots_used": good_shots,
        "est_weight_kg": est_weight_kg,
        "advice_th": raw.advice_th.trim().chars().take(300).collect::<String>(),
        "provider": provider,
        "model_version": model_version,
        "integrity_score": scored.integrity_score,
        "grade": scored.grade,
        "route": scored.route,
        "condition": rubric::route_condition(scored.route),
        "completeness": scored.completeness,
        "needs_more_shots": scored.needs_more_shots,
        "needs_check": needs_check,
        "explanation": scored.explanation,
        "salvageable_parts": scored.salvageable_parts,
        "rubric_version": scored.rubric_version,
    }))
    .into_response()
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().json().with_env_filter(
        tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
    ).init();

    let gemini = std::env::var("GEMINI_API_KEY").ok().filter(|k| !k.is_empty()).map(|k| {
        let model = std::env::var("GEMINI_MODEL").unwrap_or_else(|_| "gemini-flash-latest".into());
        providers::Gemini::new(k, model)
    });
    let pathumma = std::env::var("PATHUMMA_API_KEY").ok().filter(|k| !k.is_empty()).map(providers::Pathumma::new);
    let provider = std::env::var("VISION_PROVIDER").unwrap_or_else(|_| "gemini".into());
    if provider != "gemini" && provider != "pathumma" { panic!("VISION_PROVIDER must be gemini or pathumma"); }
    let allow_mock = std::env::var("ALLOW_MOCK_VISION").ok().as_deref() == Some("1");
    tracing::info!(provider = %provider, configured = if provider == "pathumma" { pathumma.is_some() } else { gemini.is_some() }, "vision provider");
    let token = std::env::var("VISION_TOKEN").ok().filter(|t| !t.is_empty());
    if token.is_none() {
        tracing::warn!("VISION_TOKEN not set: /analyze is open to anyone who can reach this service");
    }

    let app = app(Arc::new(AppState { gemini, pathumma, provider, allow_mock, token, decode_slots: tokio::sync::Semaphore::new(2) }));

    let port = std::env::var("PORT").unwrap_or_else(|_| "8090".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.expect("bind");
    tracing::info!(%port, "vision listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await
        .expect("server");
}

/// Resolves on Ctrl-C or SIGTERM (what Render and other hosts send on deploy).
async fn shutdown() {
    let ctrl_c = async { let _ = tokio::signal::ctrl_c().await; };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
}

#[cfg(test)]
mod api_tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use image::{Rgb, RgbImage};
    use std::io::Cursor;
    use tower::ServiceExt;

    fn state() -> Arc<AppState> {
        Arc::new(AppState { gemini: None, pathumma: None, provider: "gemini".into(), allow_mock: true, token: Some("t".into()), decode_slots: tokio::sync::Semaphore::new(2) })
    }

    fn png(w: u32, h: u32, dark: bool) -> Vec<u8> {
        let img = RgbImage::from_fn(w, h, |x, y| {
            let on = ((x / 12) + (y / 12)) % 2 == 0;
            if dark { Rgb([5, 5, 5]) } else if on { Rgb([230, 230, 230]) } else { Rgb([30, 30, 30]) }
        });
        let mut out = Vec::new();
        img.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    fn multipart(parts: &[(&str, Vec<u8>)]) -> (String, Vec<u8>) {
        let b = "XBOUNDARYX";
        let mut body = Vec::new();
        for (name, data) in parts {
            let file = if *name == "image" { "; filename=\"x.png\"" } else { "" };
            body.extend_from_slice(format!("--{b}\r\nContent-Disposition: form-data; name=\"{name}\"{file}\r\n\r\n").as_bytes());
            body.extend_from_slice(data);
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(format!("--{b}--\r\n").as_bytes());
        (format!("multipart/form-data; boundary={b}"), body)
    }

    async fn call(req: Request<Body>) -> (u16, serde_json::Value) {
        let res = app(state()).oneshot(req).await.unwrap();
        let status = res.status().as_u16();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
    }

    #[tokio::test]
    async fn report_quality_is_authenticated_and_does_not_claim_ai_analysis() {
        let (ct, body) = multipart(&[("image", png(400, 400, false))]);
        let req = Request::post("/report-quality").header("content-type", &ct).body(Body::from(body.clone())).unwrap();
        let (status, _) = call(req).await;
        assert_eq!(status, 401);
        let req = Request::post("/report-quality").header("x-vision-token", "t")
            .header("content-type", &ct).body(Body::from(body)).unwrap();
        let (status, value) = call(req).await;
        assert_eq!(status, 200);
        assert_eq!(value["quality"], "usable");
        assert_eq!(value["processor"], "image-quality-v1");
        assert!(value.get("provider").is_none());

        let (ct, body) = multipart(&[("image", png(400, 400, true))]);
        let req = Request::post("/report-quality").header("x-vision-token", "t")
            .header("content-type", ct).body(Body::from(body)).unwrap();
        let (status, value) = call(req).await;
        assert_eq!(status, 200);
        assert_eq!(value["quality"], "dark");
    }

    #[tokio::test]
    async fn production_without_provider_never_returns_a_fabricated_assessment() {
        let state = Arc::new(AppState { gemini: None, pathumma: None, provider: "gemini".into(), allow_mock: false, token: Some("t".into()), decode_slots: tokio::sync::Semaphore::new(2) });
        let (ct, body) = multipart(&[("image", png(400, 700, false)), ("categories", cats())]);
        let req = Request::post("/analyze").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        let res = app(state.clone()).oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
        let (ct, body) = multipart(&[("image", png(400, 700, false)), ("shot", b"screen".to_vec()),
            ("category", b"phone-tablet".to_vec()), ("categories", cats())]);
        let req = Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        let res = app(state).oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn pathumma_without_key_or_gemini_never_falls_back_to_a_mock() {
        let state = Arc::new(AppState { gemini: None, pathumma: None, provider: "pathumma".into(), allow_mock: true,
            token: Some("t".into()), decode_slots: tokio::sync::Semaphore::new(2) });
        let (ct, body) = multipart(&[("image", png(400, 700, false)), ("categories", cats())]);
        let req = Request::post("/analyze").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        assert_eq!(app(state).oneshot(req).await.unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    /// Fake AI for Thai (fails or answers) and fake Gemini (counts calls) on localhost.
    async fn fake_ai(pathumma_ok: bool, gemini_calls: Arc<std::sync::atomic::AtomicUsize>) -> (String, String) {
        use axum::routing::post;
        let obs = serde_json::json!({"category_slug":"phone-tablet","device_type":"มือถือ","brand_model_guess":"","hazards":[],
            "observations":[{"part":"screen","state":"ok","shot":"screen"},{"part":"battery","state":"ok","shot":"screen"},
                {"part":"board","state":"ok","shot":"screen"},{"part":"body","state":"ok","shot":"screen"},
                {"part":"camera","state":"ok","shot":"back"},{"part":"ports","state":"ok","shot":"back"}],
            "not_device_shots":[],"est_weight_kg":0.2,"advice_th":"ลบข้อมูลก่อนส่ง"});
        let pathumma_body = obs.to_string();
        let gemini_body = serde_json::json!({"candidates":[{"content":{"parts":[{"text": obs.to_string()}]}}]}).to_string();
        let app = Router::new()
            .route("/vqa/inference/", post(move || { let b = pathumma_body.clone(); async move {
                if pathumma_ok { (StatusCode::OK, Json(serde_json::json!({"content": b}))) }
                else { (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error":"down"}))) } } }))
            .route("/v1beta/models/{model}", post(move || { let b = gemini_body.clone(); let c = gemini_calls.clone(); async move {
                c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                (StatusCode::OK, b) } }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap(); });
        (format!("{base}/vqa/inference/"), base)
    }

    async fn assess_with(pathumma_ok: bool) -> (u16, serde_json::Value, usize) {
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (pathumma_url, gemini_base) = fake_ai(pathumma_ok, calls.clone()).await;
        let state = Arc::new(AppState {
            gemini: Some(providers::Gemini::with_base("g".into(), "gemini-test".into(), gemini_base)),
            pathumma: Some(providers::Pathumma::with_endpoint("p".into(), pathumma_url)),
            provider: "pathumma".into(), allow_mock: false, token: Some("t".into()), decode_slots: tokio::sync::Semaphore::new(2) });
        let (ct, body) = multipart(&[("image", png(400, 700, false)), ("shot", b"screen".to_vec()),
            ("image", png(400, 700, false)), ("shot", b"back".to_vec()), ("category", b"phone-tablet".to_vec()), ("categories", cats())]);
        let req = Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        let res = app(state).oneshot(req).await.unwrap();
        let status = res.status().as_u16();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null), calls.load(std::sync::atomic::Ordering::SeqCst))
    }

    #[tokio::test]
    async fn pathumma_answers_first_and_gemini_is_not_called() {
        let (st, v, gemini_calls) = assess_with(true).await;
        assert_eq!(st, 200, "{v}");
        assert_eq!(v["provider"], "pathumma");
        assert_eq!(gemini_calls, 0);
    }

    #[tokio::test]
    async fn gemini_backs_up_pathumma_when_it_fails() {
        let (st, v, gemini_calls) = assess_with(false).await;
        assert_eq!(st, 200, "{v}");
        assert_eq!(v["provider"], "gemini");
        assert_eq!(gemini_calls, 1);
    }

    fn cats() -> Vec<u8> {
        r#"[{"slug":"phone-tablet","name_th":"มือถือ"},{"slug":"small-appliance","name_th":"เครื่องใช้ไฟฟ้า"}]"#.as_bytes().to_vec()
    }

    #[tokio::test]
    async fn rubrics_need_the_token_and_list_all_categories() {
        let (st, _) = call(Request::get("/rubrics").body(Body::empty()).unwrap()).await;
        assert_eq!(st, 401);
        let (st, v) = call(Request::get("/rubrics").header("x-vision-token", "t").body(Body::empty()).unwrap()).await;
        assert_eq!(st, 200);
        assert_eq!(v["categories"].as_object().unwrap().len(), 9);
        assert_eq!(v["version"], "3");
    }

    #[tokio::test]
    async fn score_endpoint_scores_observations() {
        let body = serde_json::json!({"category": "phone-tablet", "shots": ["screen", "back"], "hazards": [],
            "observations": [{"part": "screen", "state": "damaged", "severity": 3}]});
        let req = Request::post("/score").header("x-vision-token", "t").header("content-type", "application/json")
            .body(Body::from(body.to_string())).unwrap();
        let (st, v) = call(req).await;
        assert_eq!(st, 200, "{v}");
        assert_eq!(v["integrity_score"], 70);
        assert_eq!(v["route"], "repair");
        assert_eq!(v["grade"], "C");

        let bad = serde_json::json!({"category": "spaceship", "observations": [], "hazards": [], "shots": []});
        let req = Request::post("/score").header("x-vision-token", "t").header("content-type", "application/json")
            .body(Body::from(bad.to_string())).unwrap();
        assert_eq!(call(req).await.0, 400);
    }

    #[tokio::test]
    async fn assess_reports_a_bad_shot_and_scores_the_rest() {
        let (ct, body) = multipart(&[
            ("image", png(400, 700, false)), ("shot", b"screen".to_vec()),
            ("image", png(400, 700, true)), ("shot", b"back".to_vec()),
            ("category", b"phone-tablet".to_vec()), ("categories", cats()),
        ]);
        let req = Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        let (st, v) = call(req).await;
        assert_eq!(st, 200, "{v}");
        assert_eq!(v["category_slug"], "phone-tablet");
        assert_eq!(v["rejected_images"][0]["shot"], "back");
        assert_eq!(v["rejected_images"][0]["code"], "image_too_dark");
        assert_eq!(v["provider"], "mock");
        assert!(v["integrity_score"].as_u64().is_some());
        assert_eq!(v["needs_more_shots"][0], "back", "the rejected required shot must be retaken");
    }

    #[tokio::test]
    async fn assess_is_deterministic_for_the_same_photos() {
        let mk = || {
            let (ct, body) = multipart(&[("image", png(400, 700, false)), ("shot", b"screen".to_vec()),
                ("category", b"phone-tablet".to_vec()), ("categories", cats())]);
            Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap()
        };
        let (_, a) = call(mk()).await;
        let (_, b) = call(mk()).await;
        assert_eq!(a["observations"], b["observations"]);
        assert_eq!(a["integrity_score"], b["integrity_score"]);
    }

    #[tokio::test]
    async fn assess_rejects_more_than_four_images_and_no_usable_image() {
        let mut parts = vec![];
        for _ in 0..5 {
            parts.push(("image", png(300, 300, false)));
            parts.push(("shot", b"screen".to_vec()));
        }
        parts.push(("categories", cats()));
        let (ct, body) = multipart(&parts);
        let req = Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        assert_eq!(call(req).await.0, 400);

        let (ct, body) = multipart(&[("image", png(300, 300, true)), ("shot", b"screen".to_vec()), ("categories", cats())]);
        let req = Request::post("/assess").header("x-vision-token", "t").header("content-type", ct).body(Body::from(body)).unwrap();
        let (st, v) = call(req).await;
        assert_eq!(st, 422);
        assert_eq!(v["error"]["code"], "image_too_dark");
    }
}
