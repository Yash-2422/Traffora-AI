/**
 * TypeScript mirrors of backend/orchestrator/schemas.py.
 *
 * Every field here exists in the Pydantic model with the same name. Optional
 * (`?`) is used where the backend declares `Optional[...]` or gives a default
 * that may be absent before the first control cycle.
 */

export type EventPriority = 1 | 2 | 3;

export type EventType = string;
export type KnownEventType =
  | "CONGESTION_DETECTED"
  | "CONGESTION_PREDICTED"
  | "EMERGENCY_DETECTED"
  | "EMERGENCY_ROUTE_UPDATE"
  | "SIGNAL_PRIORITY_REQUEST"
  | "PARKING_OCCUPANCY_CHANGED"
  | "PARKING_DEMAND_ALERT"
  | "PARKING_VEHICLE_ENTERED"
  | "PARKING_VEHICLE_LEFT"
  | "PARKING_ZONE_FULL"
  | "PARKING_AVAILABILITY_INCREASED"
  | "PARKING_RECOMMENDATION_GENERATED";

export type EventStatus = "PENDING" | "PROCESSING" | "PROCESSED" | "REJECTED" | "FAILED" | "DUPLICATE";

export type AgentName = "traffic_mind" | "green_corridor" | "park_sense";

export type AgentHealth =
  | "UNKNOWN"
  | "INITIALIZING"
  | "READY"
  | "DEGRADED"
  | "FAILED"
  | "STOPPED";

export type DecisionType =
  | "EMERGENCY_PRIORITY"
  | "TRAFFIC_OPTIMIZATION"
  | "PARKING_RECOMMENDATION"
  | "NO_ACTION";

export type ActionType = "SET_PHASE_DURATION" | "RESTORE_SIGNAL" | "PARKING_ADVICE" | "NONE";

export type ValidationStatus = "VALID" | "REJECTED" | "DEFERRED";

export type CongestionLevel = "LOW" | "MEDIUM" | "HIGH" | string;

/* ------------------------------------------------------------------ traffic */
export interface TrafficState {
  timestamp_s: number;
  vehicle_count: number;
  average_speed_mps: number | null;
  average_waiting_time_s: number;
  average_queue_length_m: number;
  congestion_level: CongestionLevel;
  congested_junctions: string[];
  junction_levels: Record<string, CongestionLevel>;
  source: string;
  mean_speed_ratio?: number;
  halting_vehicles?: number;
  forecast_method?: string | null;
  forecast_horizon_s?: number | null;
  junctions?: JunctionTraffic[];
  edge_levels?: Record<string, string>;
  edge_density_veh_per_km?: Record<string, number>;
  edge_occupancy_pct?: Record<string, number>;
}

export interface JunctionTraffic {
  junction_id: string;
  level: string;
  score: number;
  predicted_level?: string | null;
  queue_length_m: number;
  queue_vehicles: number;
  mean_waiting_time_s: number;
  vehicle_count: number;
  current_phase?: number | null;
  phase_remaining_s?: number | null;
  requires_attention: boolean;
}

/* ---------------------------------------------------------------- emergency */
export interface EmergencyVehicle {
  event_id: string;
  vehicle_id: string;
  timestamp_s: number;
  tls_id?: string | null;
  distance_m?: number | null;
  eta_s?: number | null;
  route: string[];
  status: string;
  priority: EventPriority;
  road_id?: string | null;
  destination_edge?: string | null;
  speed_mps?: number | null;
  current_tls?: string | null;
  upcoming_tls?: string[];
  upcoming_eta_s?: Record<string, number>;
  upcoming_distance_m?: Record<string, number>;
  active_priority_tls?: string[];
  journey_time_s?: number | null;
  estimated_remaining_s?: number | null;
}

/* ------------------------------------------------------------------ parking */
export interface ParkingZone {
  zone_id: string;
  name: string;
  capacity: number;
  occupied: number;
  available: number;
  occupancy_pct: number;
  status: string;
  predicted_occupancy_pct?: number | null;
  demand_level?: string | null;
  current_demand_level?: string | null;
  edge_id?: string | null;
}

export interface ParkingState {
  timestamp_s: number;
  zones: ParkingZone[];
  total_capacity: number;
  total_occupied: number;
  total_available: number;
  overall_occupancy_pct: number;
  city_demand_level?: string | null;
  current_demand_summary?: Record<string, number>;
  recommendations?: ParkingRecommendation[];
}

/* ------------------------------------------------------------------- agents */
export interface AgentStatus {
  agent: AgentName;
  health: AgentHealth;
  available: boolean;
  message: string;
  last_update_s?: number | null;
  latency_ms?: number | null;
  details: Record<string, unknown>;
}

/* ------------------------------------------------------ actions / decisions */
export interface SignalAction {
  action_id: string;
  tls_id: string;
  action_type: ActionType;
  duration_s: number | null;
  phase_index?: number | null;
  reason: string;
  source_agent: AgentName;
  created_at_s: number;
  emergency_vehicle_id?: string | null;
  kind?: string;
  purpose?: string;
  status?: string;
  urgency?: string | null;
  eta_s?: number | null;
  applied_at_s?: number | null;
  apply_error?: string | null;
  green_plan?: Record<string, number>;
  validation?: { outcome: "ACCEPT" | "REJECT" | "DEFER"; rules_checked: string[]; violations: string[]; message: string } | null;
}

export interface ParkingRecommendation {
  zone_id: string;
  name: string;
  score: number;
  available: number;
  occupancy_pct: number | null;
  reason: string;
  rank?: number;
  distance_m?: number;
  eta_seconds?: number | null;
  demand_level?: string;
  current_demand_level?: string | null;
  distance_method?: string;
  route_edges?: string[];
  route_distance_m?: number | null;
  route_congestion_level?: string | null;
  route_traffic_coverage_pct?: number | null;
  is_alternative?: boolean;
  alternative_to?: string | null;
  status?: string;
}

export interface ValidationResult {
  valid: boolean;
  status: ValidationStatus;
  reasons: string[];
  checked_at_s: number;
}

export interface OrchestratorDecision {
  decision_id: string;
  timestamp_s: number;
  decision_type: DecisionType;
  priority: EventPriority;
  source_agent?: AgentName | null;
  signal_actions: SignalAction[];
  parking_recommendations: ParkingRecommendation[];
  explanation: string;
  validation?: ValidationResult | null;
  applied: boolean;
  rejected_reason?: string | null;
  metadata: Record<string, unknown>;
}

/* ------------------------------------------------------------------- events */
export interface OrchestratorEvent {
  event_id: string;
  event_type: EventType;
  source_agent: AgentName;
  timestamp_s: number;
  priority: EventPriority;
  payload: Record<string, unknown>;
  status: EventStatus;
  created_at: string;
  processed_at?: string | null;
  error?: string | null;
  dedupe_key?: string | null;
  priority_name?: string;
}

/* -------------------------------------------------------------- city state */
export interface CityState {
  timestamp_s: number;
  traffic?: TrafficState | null;
  emergency_vehicles: EmergencyVehicle[];
  parking?: ParkingState | null;
  agents: AgentStatus[];
  latest_decision?: OrchestratorDecision | null;
  simulation_running?: boolean;
  locked_junctions?: string[];
  signals?: Record<string, SignalSnapshot>;
  signal_history?: SignalTransitionSnapshot[];
  vehicles?: VehicleSnapshot[];
}

export interface VehicleSnapshot {
  vehicle_id: string;
  sim_time_s: number;
  x: number;
  y: number;
  angle_deg: number;
  speed_mps: number;
  road_id?: string | null;
  lane_id?: string | null;
  lane_position_m?: number | null;
  distance_travelled_m: number;
  waiting_time_s: number;
  vehicle_type?: string | null;
  vehicle_class?: string | null;
  is_emergency: boolean;
  route_edges: string[];
  route_index?: number | null;
}

export interface SignalSnapshot {
  phase_index: number;
  phase_kind: "green" | "yellow" | "all_red";
  remaining_s: number;
  state: string | null;
  sim_time_s: number;
  emergency_locked: boolean;
  program: { index: number; kind: string; duration_s: number; state: string }[];
}

export interface SignalTransitionSnapshot {
  tls_id: string;
  sim_time_s: number;
  phase_index: number;
  phase_kind: "green" | "yellow" | "all_red";
  state: string | null;
  emergency_locked: boolean;
}

/* ----------------------------------------------------------------- metrics */
export interface SystemMetrics {
  simulation_time_s: number;
  steps: number;
  vehicles_departed: number;
  vehicles_arrived: number;
  average_waiting_time_s?: number | null;
  average_queue_length_m?: number | null;
  average_travel_time_s?: number | null;
  emergency_vehicle_travel_time_s?: number | null;
  emergency_priority_response_time_s?: number | null;
  parking_occupancy_pct?: number | null;
  parking_search_time_s?: number | null;
  accepted_decisions: number;
  rejected_decisions: number;
  orchestrator_processing_latency_ms?: number | null;
  agent_availability_pct?: number | null;
  notes: string[];
  mode?: string;
  deferred_decisions?: number;
  superseded_decisions?: number;
  agent_availability?: Record<string, number>;
  safety?: SafetyCounts;
  green_audit?: GreenAudit | null;
}

export interface SafetyCounts {
  validated_actions: number;
  rejected_actions: number;
  applied_actions: number;
  applied_without_valid_validation: number;
  decisions_counted: number;
  note?: string;
}

export interface GreenAudit {
  greens_measured: number;
  max_green_normal_s: number | null;
  max_green_emergency_s: number | null;
  over_normal_cap: unknown[];
  over_emergency_cap: unknown[];
  note?: string;
}

export interface SystemStatus {
  running: boolean;
  simulation_time_s: number;
  config: Record<string, unknown>;
  agents: AgentStatus[];
  pending_events: number;
  decisions: number;
  metrics: SystemMetrics | null;
  initialized?: boolean;
  error?: string | null;
  mode?: string;
  end_reason?: string | null;
  priorities?: { priority: number; name: string; label: string; agent: string }[];
}

/* --------------------------------------------------------------- analytics */
export interface TrafficAnalytics {
  simulation_time_s: number;
  traffic?: TrafficState | null;
  average_waiting_time_s?: number | null;
  average_queue_length?: number | null;
  average_travel_time_s?: number | null;
  vehicles_departed: number;
  vehicles_arrived: number;
  congestion_events: number;
}

export interface ParkingAnalytics {
  parking?: ParkingState | null;
  occupancy_pct?: number | null;
  search_time_s?: number | null;
}

/* ------------------------------------------------------- simulation control */
export interface SimulationStartResponse {
  started: boolean;
  running: boolean;
  ended?: boolean;
  label?: string;
  sumocfg?: string;
  sim_time_s?: number | null;
  traffic_lights?: number;
  parking_areas?: number;
  applied_signal_actions?: number;
}

export interface SimulationStopResponse {
  started: boolean;
  running: boolean;
}

export interface SimulationStepResponse {
  simulation_time_s: number;
  decisions: OrchestratorDecision[];
}

/* --------------------------------------------------------------- api errors */
export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
    [key: string]: unknown;
  };
  detail?: unknown;
}

/* ------------------------------------------------------------ network asset */
export interface NetworkJunction {
  id: string;
  x: number;
  y: number;
  type: string;
  shape?: [number, number][];
}

export interface NetworkLane {
  id: string;
  edge_id: string;
  index: number;
  width_m: number;
  length_m?: number | null;
  speed_mps?: number | null;
  shape: [number, number][];
  internal: boolean;
}

export interface NetworkConnection {
  id: string;
  from_edge: string;
  to_edge: string;
  from_lane: number;
  to_lane: number;
  via_lane: string;
  shape: [number, number][];
  width_m: number;
  tls_id?: string | null;
  link_index?: number | null;
  direction?: string | null;
}

export interface NetworkZone {
  zone_id: string;
  name: string;
  capacity: number;
  x: number;
  y: number;
}

export interface NetworkData {
  source: string;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  junctions: NetworkJunction[];
  tlsJunctions: string[];
  edges: Record<string, [number, number][]>;
  lanes?: NetworkLane[];
  connections?: NetworkConnection[];
  edgeLaneCounts?: Record<string, number>;
  parkingZones: NetworkZone[];
  edgeEnds?: Record<string, [string, string]>;
  tlsLinks?: Record<string, { index: number; from_edge: string; to_edge: string; approach: "N" | "E" | "S" | "W" }[]>;
  destinations: { id: string; name: string; x: number; y: number }[];
}