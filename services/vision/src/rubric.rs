//! Device integrity rubric: what to photograph, which parts matter, and the
//! deterministic scoring rules. The AI only observes parts; the score, grade,
//! route and salvageable parts always come from here.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub const RUBRIC_VERSION: &str = "3";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Shot {
    pub id: String,
    pub label_th: String,
    pub hint_th: String,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Part {
    pub id: String,
    pub label_th: String,
    pub weight: u8,
    pub salvageable: bool,
    #[serde(default)]
    pub stores_data: bool,
    /// Points for the original sender when a repair shop reports this harvested part as used.
    #[serde(default)]
    pub bonus_points: u16,
    /// What to look for in a photo (Thai), fed to the AI so it judges each part the same way.
    #[serde(default)]
    pub cues_th: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rubric {
    pub shots: Vec<Shot>,
    pub parts: Vec<Part>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Rubrics {
    pub version: String,
    pub categories: BTreeMap<String, Rubric>,
}

pub fn rubrics() -> &'static Rubrics {
    static R: OnceLock<Rubrics> = OnceLock::new();
    R.get_or_init(|| serde_json::from_str(include_str!("rubrics.json")).expect("rubrics.json is valid"))
}

pub fn rubric(category: &str) -> Option<&'static Rubric> {
    rubrics().categories.get(category)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Ok,
    Damaged,
    Missing,
    #[default]
    Unseen,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct Observation {
    pub part: String,
    #[serde(default)]
    pub state: State,
    #[serde(default)]
    pub severity: u8,
    #[serde(default)]
    pub evidence: String,
    /// The AI's certainty 0–1; a model that leaves it out gets 0.5 ("not sure"), never 0.
    #[serde(default = "medium_confidence")]
    pub confidence: f32,
    #[serde(default)]
    pub shot: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Explanation {
    pub part: String,
    pub text: String,
    pub points: i32,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Scored {
    pub integrity_score: u8,
    pub grade: char,
    pub route: &'static str,
    pub completeness: f32,
    pub needs_more_shots: Vec<String>,
    pub explanation: Vec<Explanation>,
    pub salvageable_parts: Vec<String>,
    pub rubric_version: &'static str,
}

fn rank(s: State) -> u8 {
    match s {
        State::Unseen => 0,
        State::Ok => 1,
        State::Damaged => 2,
        State::Missing => 3,
    }
}

/// Keep only parts the rubric knows, clamp numbers, and keep the worst report per part.
fn medium_confidence() -> f32 {
    0.5
}

/// Below this, damaged/missing findings from the AI cost no points; staff check them at the counter.
pub const MIN_CONFIDENCE: f32 = 0.5;

/// Turns unsure AI findings of damage into "unseen" (no deduction) and returns those part ids,
/// so the result can say "เจ้าหน้าที่จะตรวจซ้ำ" instead of punishing the sender for a guess.
pub fn hold_uncertain(obs: &mut [Observation]) -> Vec<String> {
    let mut held = vec![];
    for o in obs.iter_mut() {
        if matches!(o.state, State::Damaged | State::Missing) && o.confidence < MIN_CONFIDENCE {
            held.push(o.part.clone());
            o.state = State::Unseen;
            o.severity = 0;
        }
    }
    held
}

/// The part list for AI prompts: id, Thai name and what to look for.
pub fn parts_prompt(category: &str) -> String {
    rubric(category)
        .map(|r| r.parts.iter().map(|p| format!("- {} ({}): สังเกต {}", p.id, p.label_th, p.cues_th)).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

pub fn validate_observations(category: &str, raw: Vec<Observation>) -> Vec<Observation> {
    let Some(r) = rubric(category) else { return vec![] };
    let mut out: Vec<Observation> = Vec::new();
    for mut o in raw {
        if !r.parts.iter().any(|p| p.id == o.part) {
            continue;
        }
        o.severity = match o.state {
            State::Damaged => o.severity.clamp(1, 3),
            _ => 0,
        };
        o.confidence = if o.confidence.is_finite() { o.confidence.clamp(0.0, 1.0) } else { 0.0 };
        o.evidence = o.evidence.trim().chars().take(160).collect();
        match out.iter_mut().find(|x| x.part == o.part) {
            Some(prev) => {
                if (rank(o.state), o.severity) > (rank(prev.state), prev.severity) {
                    *prev = o;
                }
            }
            None => out.push(o),
        }
    }
    out
}

pub fn grade(score: u8) -> char {
    match score {
        90.. => 'A',
        80..=89 => 'B',
        65..=79 => 'C',
        50..=64 => 'D',
        _ => 'E',
    }
}

const SEVERITY_TH: [&str; 4] = ["", "เสียหายเล็กน้อย", "เสียหายปานกลาง", "เสียหายรุนแรง"];

/// Score observations with the category rubric. Parts not mentioned count as unseen.
pub fn score(category: &str, obs: &[Observation], hazards: &[String], shots: &[String]) -> Option<Scored> {
    let r = rubric(category)?;
    let hazard = !hazards.is_empty();
    let mut penalty = 0.0f64;
    let mut seen_weight = 0u32;
    let mut explanation = Vec::new();
    let mut salvageable = Vec::new();

    for p in &r.parts {
        let o = obs.iter().find(|o| o.part == p.id);
        let (state, sev) = o.map(|o| (o.state, o.severity.min(3))).unwrap_or((State::Unseen, 0));
        if state != State::Unseen {
            seen_weight += p.weight as u32;
        }
        let pts = match state {
            State::Damaged => p.weight as f64 * sev as f64 / 3.0,
            State::Missing => p.weight as f64,
            _ => 0.0,
        };
        penalty += pts;
        match state {
            State::Damaged => explanation.push(Explanation {
                part: p.id.clone(),
                text: format!("{}{}", p.label_th, SEVERITY_TH[sev.max(1) as usize]),
                points: -(pts.round() as i32),
            }),
            State::Missing => explanation.push(Explanation {
                part: p.id.clone(),
                text: format!("ไม่มี{}", p.label_th),
                points: -(pts.round() as i32),
            }),
            State::Unseen => explanation.push(Explanation {
                part: p.id.clone(),
                text: format!("มองไม่เห็น{}ในรูป (ไม่หักคะแนน)", p.label_th),
                points: 0,
            }),
            State::Ok => {}
        }
        // A battery next to a hazard (swelling, leak) is never passed on for reuse.
        if state == State::Ok && p.salvageable && !(hazard && p.id == "battery") {
            salvageable.push(p.id.clone());
        }
    }

    let integrity_score = (100.0 - penalty).round().clamp(0.0, 100.0) as u8;
    let missing_required: Vec<String> = r
        .shots
        .iter()
        .filter(|s| s.required && !shots.contains(&s.id))
        .map(|s| s.id.clone())
        .collect();
    let completeness = if missing_required.is_empty() { seen_weight as f32 / 100.0 } else { 0.0 };
    // Ask for missing required shots first; only once they're in, suggest optional ones if too little was seen.
    let mut needs_more_shots = missing_required;
    if needs_more_shots.is_empty() && completeness < 0.6 {
        for s in &r.shots {
            if !s.required && !shots.contains(&s.id) && !needs_more_shots.contains(&s.id) {
                needs_more_shots.push(s.id.clone());
            }
        }
    }
    explanation.sort_by_key(|e| e.points); // biggest deductions first, unseen last

    let route = if hazard {
        "hazardous"
    } else if integrity_score >= 80 {
        "reuse"
    } else if integrity_score >= 50 {
        "repair"
    } else if !salvageable.is_empty() {
        "harvest"
    } else {
        "recycle"
    };

    Some(Scored {
        integrity_score,
        grade: grade(integrity_score),
        route,
        completeness,
        needs_more_shots,
        explanation,
        salvageable_parts: salvageable,
        rubric_version: RUBRIC_VERSION,
    })
}

/// The condition used by the points formula for a route.
pub fn route_condition(route: &str) -> &'static str {
    match route {
        "reuse" => "reusable",
        "repair" => "repairable",
        "hazardous" => "hazardous",
        _ => "recycle",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ob(part: &str, state: State, severity: u8) -> Observation {
        Observation { part: part.into(), state, severity, evidence: String::new(), confidence: 0.9, shot: String::new() }
    }
    fn shots(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }
    fn all_ok(cat: &str) -> Vec<Observation> {
        rubric(cat).unwrap().parts.iter().map(|p| ob(&p.id, State::Ok, 0)).collect()
    }
    const PHONE_SHOTS: &[&str] = &["screen", "back"];

    #[test]
    fn weights_sum_to_100_and_every_category_has_a_required_shot() {
        for (slug, r) in &rubrics().categories {
            let sum: u32 = r.parts.iter().map(|p| p.weight as u32).sum();
            assert_eq!(sum, 100, "{slug} weights");
            assert!(r.shots.iter().any(|s| s.required), "{slug} has no required shot");
        }
        assert_eq!(rubrics().categories.len(), 9);
    }

    #[test]
    fn salvageable_parts_carry_a_bonus_and_others_do_not() {
        assert_eq!(rubrics().version, "3");
        assert_eq!(RUBRIC_VERSION, "3");
        for (slug, r) in &rubrics().categories {
            for p in &r.parts {
                if p.salvageable {
                    assert!(p.bonus_points > 0, "{slug}/{} needs bonus_points", p.id);
                } else {
                    assert_eq!(p.bonus_points, 0, "{slug}/{} is not salvageable", p.id);
                }
            }
        }
        let phone = rubric("phone-tablet").unwrap();
        assert_eq!(phone.parts.iter().find(|p| p.id == "screen").unwrap().bonus_points, 30);
    }

    #[test]
    fn intact_phone_is_reuse_grade_a() {
        let s = score("phone-tablet", &all_ok("phone-tablet"), &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!((s.integrity_score, s.grade, s.route), (100, 'A', "reuse"));
        assert!((s.completeness - 1.0).abs() < 1e-6);
        assert!(s.explanation.is_empty());
        assert_eq!(s.salvageable_parts, vec!["screen", "battery", "camera"]);
    }

    #[test]
    fn badly_cracked_screen_costs_its_full_weight_and_means_repair() {
        let mut obs = all_ok("phone-tablet");
        obs[0] = ob("screen", State::Damaged, 3);
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!((s.integrity_score, s.grade, s.route), (70, 'C', "repair"));
        assert_eq!(s.explanation.len(), 1);
        assert_eq!((s.explanation[0].part.as_str(), s.explanation[0].points), ("screen", -30));
        assert!(!s.salvageable_parts.contains(&"screen".to_string()));
    }

    #[test]
    fn minor_damage_scales_with_severity() {
        let mut obs = all_ok("phone-tablet");
        obs[0] = ob("screen", State::Damaged, 1); // 30 × 1/3 = 10
        assert_eq!(score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap().integrity_score, 90);
    }

    #[test]
    fn wrecked_device_with_a_good_camera_is_harvested_else_recycled() {
        let mut obs = all_ok("phone-tablet");
        obs[0] = ob("screen", State::Damaged, 3);
        obs[2] = ob("board", State::Missing, 0);
        obs[1] = ob("battery", State::Damaged, 3);
        // 100 − 30 − 25 − 20 = 25, camera still ok
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!((s.integrity_score, s.route), (25, "harvest"));
        assert_eq!(s.salvageable_parts, vec!["camera"]);
        obs[4] = ob("camera", State::Missing, 0);
        assert_eq!(score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap().route, "recycle");
    }

    #[test]
    fn unseen_parts_do_not_cost_points_but_lower_completeness() {
        let mut obs = all_ok("phone-tablet");
        obs[1] = ob("battery", State::Unseen, 0);
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!(s.integrity_score, 100);
        assert!((s.completeness - 0.8).abs() < 1e-6);
        assert!(s.explanation.iter().any(|e| e.part == "battery" && e.points == 0));
        assert!(!s.salvageable_parts.contains(&"battery".to_string()));
    }

    #[test]
    fn parts_the_ai_did_not_mention_count_as_unseen() {
        let obs = vec![ob("screen", State::Ok, 0)];
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!(s.integrity_score, 100);
        assert!((s.completeness - 0.3).abs() < 1e-6);
    }

    #[test]
    fn a_missing_required_shot_zeroes_completeness_and_asks_for_it() {
        let s = score("phone-tablet", &all_ok("phone-tablet"), &[], &shots(&["screen"])).unwrap();
        assert_eq!(s.completeness, 0.0);
        assert_eq!(s.needs_more_shots, vec!["back"]);
    }

    #[test]
    fn low_completeness_suggests_the_optional_shots_not_yet_taken() {
        let obs = vec![ob("screen", State::Ok, 0)];
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert!(s.completeness < 0.6);
        assert_eq!(s.needs_more_shots, vec!["edges", "battery"]);
        // enough seen → no nagging for optional shots
        let s = score("phone-tablet", &all_ok("phone-tablet"), &[], &shots(PHONE_SHOTS)).unwrap();
        assert!(s.needs_more_shots.is_empty());
    }

    #[test]
    fn any_hazard_routes_to_hazardous_and_blocks_battery_salvage() {
        let s = score("phone-tablet", &all_ok("phone-tablet"), &["แบตบวม".into()], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!(s.route, "hazardous");
        assert!(!s.salvageable_parts.contains(&"battery".to_string()));
        assert!(s.salvageable_parts.contains(&"screen".to_string()));
    }

    #[test]
    fn grade_boundaries() {
        for (sc, g) in [(100, 'A'), (90, 'A'), (89, 'B'), (80, 'B'), (79, 'C'), (65, 'C'), (64, 'D'), (50, 'D'), (49, 'E'), (0, 'E')] {
            assert_eq!(grade(sc), g, "score {sc}");
        }
    }

    #[test]
    fn route_thresholds() {
        // screen weight 50 in "screen": severity 3 → 50 → repair boundary
        let mut obs = all_ok("screen");
        obs[0] = ob("panel", State::Damaged, 3);
        assert_eq!(score("screen", &obs, &[], &shots(&["front"])).unwrap().route, "repair");
        obs[1] = ob("casing", State::Damaged, 1); // 50 − 5 = 45 → harvest (stand ok)
        assert_eq!(score("screen", &obs, &[], &shots(&["front"])).unwrap().route, "harvest");
    }

    #[test]
    fn validate_drops_unknown_parts_clamps_and_keeps_the_worst_duplicate() {
        let raw = vec![
            Observation { part: "flux_capacitor".into(), ..ob("x", State::Ok, 0) },
            ob("screen", State::Ok, 3),
            ob("battery", State::Damaged, 9),
            ob("battery", State::Damaged, 1),
            Observation { confidence: 7.0, ..ob("camera", State::Unseen, 2) },
        ];
        let v = validate_observations("phone-tablet", raw);
        assert_eq!(v.len(), 3);
        let get = |p: &str| v.iter().find(|o| o.part == p).unwrap();
        assert_eq!(get("screen").severity, 0, "ok forces severity 0");
        assert_eq!(get("battery").severity, 3, "clamped and worst kept");
        assert_eq!((get("camera").severity, get("camera").confidence), (0, 1.0));
    }

    #[test]
    fn unknown_category_is_none() {
        assert!(score("spaceship", &[], &[], &[]).is_none());
    }

    #[test]
    fn every_part_has_thai_visual_cues_for_the_ai() {
        for (slug, r) in &rubrics().categories {
            for p in &r.parts {
                assert!(p.cues_th.chars().count() >= 8, "{slug}/{} needs cues_th", p.id);
            }
        }
        assert_eq!(RUBRIC_VERSION, "3");
        let prompt = parts_prompt("phone-tablet");
        assert!(prompt.contains("screen (หน้าจอ"), "{prompt}");
        assert!(prompt.contains(&rubric("phone-tablet").unwrap().parts[0].cues_th));
    }

    #[test]
    fn uncertain_ai_damage_is_held_for_staff_not_deducted() {
        let mut obs = all_ok("phone-tablet");
        obs[0] = Observation { confidence: 0.3, ..ob("screen", State::Damaged, 3) }; // unsure
        obs[1] = Observation { confidence: 0.8, ..ob("battery", State::Missing, 0) }; // sure
        let needs_check = hold_uncertain(&mut obs);
        assert_eq!(needs_check, vec!["screen".to_string()]);
        assert_eq!(obs[0].state, State::Unseen, "unsure damage must not cost points");
        assert_eq!(obs[1].state, State::Missing, "confident findings still count");
        let s = score("phone-tablet", &obs, &[], &shots(PHONE_SHOTS)).unwrap();
        assert_eq!(s.integrity_score, 80); // only the battery (20) is deducted
    }

    #[test]
    fn missing_confidence_is_treated_as_medium_not_zero() {
        let o: Observation = serde_json::from_str(r#"{"part":"screen","state":"damaged","severity":2}"#).unwrap();
        assert!((o.confidence - 0.5).abs() < f32::EPSILON);
    }
}
