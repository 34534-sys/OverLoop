//! Over-Loop image service: POST /report-quality (multipart: image) → a non-AI quality suggestion
//! for a citizen report photo. Stateless; never touches the database.

mod imaging;

use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::json;
use std::sync::Arc;

struct AppState {
    /// When set, every route except /healthz requires `X-Vision-Token` (only the API may call it).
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

fn app(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/report-quality", post(report_quality).layer(DefaultBodyLimit::max(4 * 1024 * 1024 + 64 * 1024)))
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
    let Ok(_slot) = st.decode_slots.acquire().await else {
        return reject(StatusCode::SERVICE_UNAVAILABLE, "busy", "image worker unavailable");
    };
    let result = tokio::task::spawn_blocking(move || imaging::prepare(&bytes)).await;
    if let Ok(Ok(p)) = &result {
        tracing::info!(w = p.width, h = p.height, brightness = p.brightness, sharpness = p.sharpness, "report photo checked");
    }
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

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().json().with_env_filter(
        tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
    ).init();

    let token = std::env::var("VISION_TOKEN").ok().filter(|t| !t.is_empty());
    if token.is_none() {
        tracing::warn!("VISION_TOKEN not set: /report-quality is open to anyone who can reach this service");
    }

    let app = app(Arc::new(AppState { token, decode_slots: tokio::sync::Semaphore::new(2) }));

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
        Arc::new(AppState { token: Some("t".into()), decode_slots: tokio::sync::Semaphore::new(2) })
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
    async fn item_assessment_routes_are_gone() {
        for path in ["/analyze", "/assess", "/score", "/rubrics"] {
            let req = Request::post(path).header("x-vision-token", "t").body(Body::empty()).unwrap();
            let (status, _) = call(req).await;
            assert!(status == 404 || status == 405, "{path} still answers {status}");
        }
    }

    #[tokio::test]
    async fn healthz_needs_no_token() {
        let (status, value) = call(Request::get("/healthz").body(Body::empty()).unwrap()).await;
        assert_eq!(status, 200);
        assert_eq!(value["status"], "ok");
    }
}
