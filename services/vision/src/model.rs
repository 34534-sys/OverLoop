//! Shared request/response types and output validation.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CategoryHint {
    pub slug: String,
    pub name_th: String,
    #[serde(default)]
    pub hazardous: bool,
}

pub const CONDITIONS: [&str; 4] = ["reusable", "repairable", "recycle", "hazardous"];

/// What a provider returns before validation.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct RawAssessment {
    #[serde(default)]
    pub category_slug: String,
    #[serde(default)]
    pub device_type: String,
    #[serde(default)]
    pub condition: String,
    #[serde(default)]
    pub hazards: Vec<String>,
    #[serde(default)]
    pub confidence: f32,
    #[serde(default)]
    pub est_weight_kg: f64,
    #[serde(default)]
    pub advice_th: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Assessment {
    pub category_slug: String,
    pub device_type: String,
    pub condition: String,
    pub hazards: Vec<String>,
    pub confidence: f32,
    pub est_weight_kg: f64,
    pub advice_th: String,
    pub provider: String,
    pub model_version: String,
}

fn truncate_chars(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// Coerce provider output into something the API can trust.
pub fn validate(raw: RawAssessment, cats: &[CategoryHint], provider: &str, model: &str) -> Assessment {
    let fallback = cats
        .iter()
        .find(|c| c.slug == "small-appliance")
        .or_else(|| cats.first())
        .map(|c| c.slug.clone())
        .unwrap_or_else(|| "small-appliance".into());
    let cat = cats.iter().find(|c| c.slug == raw.category_slug);
    let category_slug = cat.map(|c| c.slug.clone()).unwrap_or(fallback);

    let hazards: Vec<String> = raw
        .hazards
        .iter()
        .map(|h| truncate_chars(h, 80))
        .filter(|h| !h.is_empty())
        .take(5)
        .collect();

    let mut condition = if CONDITIONS.contains(&raw.condition.as_str()) {
        raw.condition.clone()
    } else {
        "recycle".to_string()
    };
    // Any reported hazard overrides an optimistic condition: safety first.
    if !hazards.is_empty() {
        condition = "hazardous".into();
    }

    let confidence = if raw.confidence.is_finite() { raw.confidence.clamp(0.0, 1.0) } else { 0.0 };
    let est_weight_kg = if raw.est_weight_kg.is_finite() && raw.est_weight_kg > 0.0 {
        (raw.est_weight_kg.clamp(0.01, 200.0) * 1000.0).round() / 1000.0
    } else {
        0.5
    };
    let device_type = {
        let d = truncate_chars(&raw.device_type, 60);
        if d.is_empty() { "อุปกรณ์อิเล็กทรอนิกส์".into() } else { d }
    };
    let advice_th = {
        let a = truncate_chars(&raw.advice_th, 400);
        if a.is_empty() { "นำไปส่งที่จุดรับคืนใกล้บ้านเพื่อรีไซเคิลอย่างถูกวิธี".into() } else { a }
    };

    Assessment {
        category_slug,
        device_type,
        condition,
        hazards,
        confidence,
        est_weight_kg,
        advice_th,
        provider: provider.into(),
        model_version: model.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cats() -> Vec<CategoryHint> {
        vec![
            CategoryHint { slug: "phone-tablet".into(), name_th: "มือถือ".into(), hazardous: false },
            CategoryHint { slug: "small-appliance".into(), name_th: "เล็ก".into(), hazardous: false },
        ]
    }

    #[test]
    fn unknown_category_falls_back() {
        let a = validate(RawAssessment { category_slug: "spaceship".into(), ..Default::default() }, &cats(), "t", "m");
        assert_eq!(a.category_slug, "small-appliance");
        assert_eq!(a.condition, "recycle");
        assert_eq!(a.est_weight_kg, 0.5);
    }

    #[test]
    fn hazards_force_hazardous_and_clamp() {
        let raw = RawAssessment {
            category_slug: "phone-tablet".into(),
            condition: "reusable".into(),
            hazards: vec!["แบตบวม".into(), "  ".into()],
            confidence: 3.0,
            est_weight_kg: 9999.0,
            ..Default::default()
        };
        let a = validate(raw, &cats(), "t", "m");
        assert_eq!(a.condition, "hazardous");
        assert_eq!(a.hazards, vec!["แบตบวม".to_string()]);
        assert_eq!(a.confidence, 1.0);
        assert_eq!(a.est_weight_kg, 200.0);
    }

    #[test]
    fn nan_confidence_becomes_zero() {
        let a = validate(RawAssessment { confidence: f32::NAN, ..Default::default() }, &cats(), "t", "m");
        assert_eq!(a.confidence, 0.0);
    }
}

/// What a provider returns for a multi-photo integrity assessment, before validation.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct RawObservation {
    #[serde(default)]
    pub category_slug: String,
    #[serde(default)]
    pub device_type: String,
    #[serde(default)]
    pub brand_model_guess: String,
    #[serde(default)]
    pub hazards: Vec<String>,
    #[serde(default)]
    pub observations: Vec<crate::rubric::Observation>,
    /// Shots in which no electronic device is visible.
    #[serde(default)]
    pub not_device_shots: Vec<String>,
    #[serde(default)]
    pub est_weight_kg: f64,
    #[serde(default)]
    pub advice_th: String,
}
