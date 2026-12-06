export type Condition = "reusable" | "repairable" | "recycle" | "hazardous";

export type Role = "citizen" | "staff" | "admin" | "transporter" | "recycler" | "repairer" | "officer";

export interface Category {
  id: number;
  slug: string;
  name_th: string;
  icon: string;
  hazardous: boolean;
  points_per_kg: number;
  points_per_item: number;
  co2_factor: number;
  summary_th: string;
  handling_guide_md?: string;
  tag_mode: "unit" | "bag";
}

export interface Hours {
  day: number; // 0 = Sunday
  open: string;
  close: string;
}

export interface DropPoint {
  id: string;
  slug: string;
  name: string;
  address: string;
  district: string;
  province: string;
  lat: number;
  lng: number;
  opening_hours: Hours[];
  capacity_kg: number;
  current_load_kg: number;
  load_percent: number;
  phone: string;
  categories: string[];
  open_now: boolean;
  distance_km?: number;
  active: boolean;
}

export interface Stats {
  total_kg: number;
  total_co2_kg: number;
  intakes: number;
  members: number;
  drop_points: number;
  parts_used: number;
  recovered_kg: number;
  completed_lots: number;
  devices_received: number;
  devices_reused_verified: number;
}

export interface User {
  id: string;
  phone: string | null;
  email: string | null;
  display_name: string;
  role: Role;
  member_code: string;
  staff_drop_point_id: string | null;
  org_id: string | null;
  officer_province?: string | null;
  points_balance: number;
  total_kg: number;
  total_co2_kg: number;
  items_count: number;
  created_at: string;
}

export interface ScanResult {
  id: string;
  category_slug: string;
  category_name: string;
  icon: string;
  hazardous: boolean;
  device_type: string;
  condition: Condition;
  hazards: string[];
  confidence: number;
  est_weight_kg: number;
  est_points: number;
  est_co2_kg: number;
  advice_th: string;
  provider: string;
  brand_model_guess?: string;
  integrity_score: number;
  grade: string;
  route: import("./integrity").Route;
  completeness: number;
  needs_more_shots: string[];
  explanation: import("./integrity").Explanation[];
  salvageable_parts: string[];
  observations: import("./integrity").Observation[];
  rejected_images: { shot: string; code: string; message: string }[];
  shots_used: string[];
  /** Low-confidence damage the AI did not score; the counter asks staff to confirm these parts. */
  needs_check?: string[];
}

export interface HistoryItem {
  category_slug: string;
  category_name: string;
  icon: string;
  condition: Condition;
  weight_kg: number;
  qty: number;
  points: number;
  tags?: string[];
  /** Parts from this item that a repair shop used; each earned a bonus. */
  reused?: { label: string; points: number }[];
}

export interface Intake {
  id: string;
  drop_point_name: string;
  drop_point_slug: string;
  member_name?: string;
  member_code?: string;
  total_kg: number;
  total_points: number;
  total_co2_kg: number;
  created_at: string;
  items: HistoryItem[];
  lots?: { code: string; status: LotStatus; stream: Stream }[];
}

export interface IntakeResult {
  intake_id: string;
  member_name: string;
  member_code: string;
  total_kg: number;
  total_points: number;
  total_co2_kg: number;
  balance_after: number;
  tags: { code: string; category_name: string; condition: Condition; description: string }[];
}

export interface ItemTagLabel {
  code: string;
  category_slug: string;
  category_name: string;
  condition: Condition;
  description: string;
  drop_point_name: string;
  received_at: string;
  /** Printed instead of the condition, e.g. on spare-part labels. */
  kind_label?: string;
}

export interface ItemView extends ItemTagLabel {
  drop_point_slug: string;
  lot: { code: string; status: LotStatus; stream: Stream } | null;
  sibling_count: number;
  /** Set for a harvested part: the device tag it came from. */
  source_code?: string | null;
  part?: import("./parts").PublicPart | null;
  reuse?: { partner: string; handed_over_at: string; received_at: string | null; outcome: string | null; verified_at: string | null } | null;
}

export interface MonthlyImpact {
  month: string;
  intakes: number;
  received_kg: number;
  devices_received: number;
  devices_reused_verified: number;
  parts_used: number;
  recovered_kg: number;
  completed_lots: number;
  pending_items: number;
  awaiting_partner: number;
}

// ---- Phase 2: Waste Tag lots ----

export type LotStatus = "open" | "sealed" | "in_transit" | "received" | "completed" | "cancelled";
export type Stream = "general" | "hazardous";
export type LotAction = "seal" | "pickup" | "receive" | "complete";

export interface LotEvent {
  seq: number;
  type: "created" | "sealed" | "picked_up" | "received" | "completed" | "cancelled" | "flag_resolved";
  actor_name?: string;
  org_name: string | null;
  weight_kg: number | null;
  lat: number | null;
  lng: number | null;
  data: Record<string, unknown>;
  created_at: string;
  hash: string;
}

export interface LotFlag {
  id: string;
  lot_code?: string;
  stage: "seal" | "pickup" | "receive";
  expected_kg: number;
  actual_kg: number;
  diff_pct: number;
  status: "open" | "resolved";
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface Lot {
  code: string;
  stream: Stream;
  status: LotStatus;
  drop_point: { name: string; slug: string; province: string; lat: number; lng: number };
  items_count: number;
  items_kg: number;
  sealed_kg: number | null;
  pickup_kg: number | null;
  received_kg: number | null;
  recovered_kg: number | null;
  transporter: { id: string; name: string } | null;
  recycler: { id: string; name: string } | null;
  vehicle_plate?: string;
  flagged: boolean;
  created_at: string;
  sealed_at: string | null;
  picked_up_at: string | null;
  received_at: string | null;
  completed_at: string | null;
  categories: { slug: string; name: string; icon: string; qty: number; weight_kg: number }[];
  materials?: Record<string, number>;
  certificate_no?: string;
  events: LotEvent[];
  flags?: LotFlag[];
  verified: boolean;
  next_action?: LotAction;
}

export interface LotSummary {
  code: string;
  stream: Stream;
  status: LotStatus;
  drop_point_name: string;
  province: string;
  items_count: number;
  items_kg: number;
  sealed_kg: number | null;
  pickup_kg: number | null;
  received_kg: number | null;
  recycler_name: string | null;
  flagged: boolean;
  distance_km?: number;
  created_at: string;
  updated_at: string | null;
}

export interface Organization {
  id: string;
  kind: "transporter" | "recycler" | "repairer";
  name: string;
  license_no: string;
  province: string;
  phone: string;
  active: boolean;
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
export interface SignalView { id: string; kind: string; label: string; occurred_at: string; strength: number; night: boolean; distance_m: number | null; reason: string; model: string; satellite?: SatelliteEvidence }
export type CaseStatus = "open" | "inspecting" | "found" | "not_found" | "closed";
export interface RadarCase { id: string; code: string; target_key: string; province: string; status: CaseStatus; score_at_open: number; created_at: string; updated_at: string; inspected_at: string | null }
export interface TargetDetail extends Target { signals: SignalView[]; cases: RadarCase[] }
export interface CaseEvent { seq: number; status: CaseStatus; note: string; actor_name: string; created_at: string; prev_hash: string; hash: string }
export interface ShadowReason { modality: "photos" | "text" | "satellite"; label: string; delta: number }
export interface ShadowScore { p_confirmed: number; reasons: ShadowReason[]; inputs_present: string[]; model_version: string; scored_at: string }
export interface CaseDetail extends RadarCase { events: CaseEvent[]; chain_valid: boolean; target: TargetDetail | null; shadow_score?: ShadowScore }
export interface OfficerReport {
  code: string; kind: string; kind_label: string; story: string; lat: number; lng: number; accuracy_m: number | null;
  province: string; district: string; subdistrict: string; anonymous: boolean; merged: boolean; photo_count: number;
  status: string; created_at: string; target_key: string; training_consent: boolean; photo_quality: string[];
}
