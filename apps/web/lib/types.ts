export type Role = "citizen" | "officer" | "admin";

export interface User {
  id: string;
  phone: string | null;
  email: string | null;
  display_name: string;
  role: Role;
  officer_province?: string | null;
  created_at: string;
}

/** Anonymous ~1 km cell on the public radar map (no names, no exact point). */
export interface PublicCell {
  lat: number;
  lng: number;
  province: string;
  hotspots: number;
  fire_days: number;
  reports: number;
  air: number;
  satellite: number;
  status: "none" | "open" | "inspecting" | "closed";
  last_at: string;
}

export interface PublicProvince {
  province: string;
  cells: number;
  closed: number;
}

export interface PublicMap {
  days: number;
  cells: PublicCell[];
  provinces: PublicProvince[];
}

// ---- Officer radar desk (province-scoped API) ----
export interface RiskReason { kind: string; label: string; points: number; text: string }
export interface FacilityRef { id: string; reg_no: string; name: string; type_code: string; accepts_hazardous: boolean; status: string }
export interface Target {
  key: string;
  province: string;
  lat: number;
  lng: number;
  score: number;
  reasons: RiskReason[];
  signal_count: number;
  last_signal_at: string;
  facility?: FacilityRef;
  active_case?: string;
}
export interface SatelliteEvidence { before_id: string; after_id: string; index: string; delta: number; cloud_cover: number; resolution_m: number; before_preview?: string; after_preview?: string }
export interface AirEvidence { station_id: string; station_name: string; pm25: number; median: number; z: number; ratio: number; history_days: number; wind_from_deg: number; wind_speed_ms: number; bearing_deg: number; location_precision: string }
export interface SignalView { id: string; kind: string; label: string; occurred_at: string; strength: number; night: boolean; distance_m: number | null; reason: string; model: string; satellite?: SatelliteEvidence; air?: AirEvidence }
export type CaseStatus = "open" | "inspecting" | "found" | "not_found" | "closed";
export interface RadarCase { id: string; code: string; target_key: string; province: string; status: CaseStatus; score_at_open: number; created_at: string; updated_at: string; inspected_at: string | null; assigned_to?: string | null; assignee_name?: string; lat?: number; lng?: number }
export interface TargetDetail extends Target { signals: SignalView[]; cases: RadarCase[] }
export type CaseEventKind = "status" | "assign" | "field" | "reply";
/** payload: the event's canonical JSON as hashed ("" for a plain status step). */
export interface CaseEvent { seq: number; kind?: CaseEventKind; status: CaseStatus; note: string; actor_name: string; payload?: string; assignee_name?: string; created_at: string; prev_hash: string; hash: string }
export interface Officer { id: string; display_name: string }
export type FieldResult = "found" | "not_found" | "need_follow_up";
export const FINDINGS = ["burning", "waste_pile", "chemical_drums", "wastewater", "other"] as const;
export type Finding = (typeof FINDINGS)[number];
export interface FieldPayload { result: FieldResult; findings: Finding[]; lat: number | null; lng: number | null; accuracy_m: number | null; distance_m: number | null; photos: string[] }
/** What the reporter sees about a case: stage and outcome in neutral words. */
export type PublicStage = "received" | "inspecting" | "done";
export type PublicOutcome = "found" | "not_found" | "follow_up" | "closed" | "";
export interface PublicUpdate { on: string; text: string; stage: PublicStage; outcome: PublicOutcome; findings: Finding[] }
export interface ReplyPayload { text: string; stage: PublicStage; outcome: PublicOutcome; findings: Finding[] }
export interface ShadowReason { modality: "photos" | "text" | "satellite"; label: string; delta: number }
export interface ShadowScore { p_confirmed: number; reasons: ShadowReason[]; inputs_present: string[]; model_version: string; scored_at: string }
export interface CaseReport { code: string; kind: string; created_at: string; photo_hashes: string[] }
export interface CaseDetail extends RadarCase { events: CaseEvent[]; chain_valid: boolean; target: TargetDetail | null; shadow_score?: ShadowScore; reports?: CaseReport[] }
export interface OverviewWeek { start: string; signals: Record<string, number>; cases_opened: number }
export interface Overview {
  province: string; provinces?: string[]; generated_at: string;
  signals_7d: Record<string, number>; signals_30d: Record<string, number>; open_cases: Record<string, number>;
  closed_30d: number; found_30d: number; not_found_30d: number; found_rate_pct: number | null;
  median_hours_to_case: number | null; median_hours_to_visit: number | null;
  weeks: OverviewWeek[];
  todo: {
    new_reports_count: number; new_reports: { code: string; kind: string; district: string; created_at: string }[];
    waiting_cases: { code: string; target_key: string; province: string; created_at: string; days: number }[];
    high_targets: Target[];
  };
}
/** New items since the officer last opened each list. */
export interface NewCounts { reports: number; cases: number }
export interface OfficerReport {
  code: string; kind: string; kind_label: string; story: string; lat: number; lng: number; accuracy_m: number | null;
  province: string; district: string; subdistrict: string; anonymous: boolean; merged: boolean; photo_count: number;
  status: string; created_at: string; target_key: string; training_consent: boolean; photo_quality: string[];
}
