// Run:  npx tsx --test tests/voice.test.ts      (uses controlled mock data only; no backend is involved)
import test from "node:test";
import assert from "node:assert/strict";
import { VoiceDirector, type DirectorInput } from "../src/services/voice/director";
import { VoiceManager } from "../src/services/voice/manager";
import type { SpeakCallbacks, SpeakOptions, SpeechEngine } from "../src/services/voice/speech";
import type { VoiceInfo } from "../src/services/voice/types";

class FakeEngine implements SpeechEngine {
  supported = true;
  voices: VoiceInfo[] = [{ voiceURI: "en1", name: "English", lang: "en-US", localService: true, default: true }];
  spoken: { text: string; options: SpeakOptions }[] = [];
  cancels = 0;
  cb: SpeakCallbacks | null = null;
  blockUntilGesture = false;
  getVoices() { return this.voices; }
  onVoicesChanged() { return () => undefined; }
  speak(text: string, options: SpeakOptions, cb: SpeakCallbacks) {
    if (this.blockUntilGesture) { cb.onError("not-allowed"); return; }
    this.spoken.push({ text, options });
    this.cb = cb;
    cb.onStart();
  }
  cancel() { this.cancels++; this.cb = null; }
  finish() { const c = this.cb; this.cb = null; c?.onEnd(); }
}
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const cand = (key: string, priority: "critical" | "important" | "informational", agent: "traffic_mind" | "green_corridor" | "park_sense" | "orchestrator" = "orchestrator", messageId = "orch.sim_started") =>
  ({ key, priority, agent, messageId, params: {}, simTimeS: 1, source: "state" as const });

let t = 1000;
const clock = { now: () => t };
const make = (engine = new FakeEngine(), storage = memory()) => ({ engine, storage, m: new VoiceManager(engine, storage, clock) });

// ----------------------------------------------------------------- manager
test("only one announcement plays at a time, critical first, and informational is text-only by default", () => {
  const { m, engine } = make();
  m.submit([cand("a", "informational"), cand("b", "important"), cand("c", "critical")]);
  assert.equal(engine.spoken.length, 1); // one at a time
  assert.equal(m.getSnapshot().current?.key, "c"); // critical went first
  assert.deepEqual(m.getSnapshot().queue.map((q) => q.key), ["b"]);
  assert.equal(m.getSnapshot().history.find((h) => h.key === "a")?.status, "text-only"); // visible, not spoken
});

test("queue order: critical, then important, then informational; FIFO inside a level", () => {
  const { m, engine } = make();
  m.updateSettings({ levels: { critical: true, important: true, informational: true } });
  m.submit([cand("i1", "informational"), cand("p1", "important"), cand("c1", "critical"), cand("c2", "critical"), cand("p2", "important")]);
  const order: string[] = [];
  const snap = m.getSnapshot();
  order.push(snap.current!.key, ...snap.queue.map((q) => q.key));
  // c1 started immediately? i1 was first submitted but the batch is sorted before pumping.
  assert.deepEqual(order, ["c1", "c2", "p1", "p2", "i1"]);
  assert.equal(engine.spoken.length, 1);
  for (let i = 0; i < 5; i++) engine.finish();
  assert.equal(engine.spoken.length, 5);
});

test("a critical line interrupts a speaking non-critical one but never another critical one", () => {
  const { m, engine } = make();
  m.submit([cand("imp", "important")]);
  assert.equal(m.getSnapshot().current?.key, "imp");
  m.submit([cand("crit", "critical")]);
  assert.equal(m.getSnapshot().current?.key, "crit");
  assert.equal(m.getSnapshot().history.find((h) => h.key === "imp")?.status, "interrupted");
  m.submit([cand("crit2", "critical")]);
  assert.equal(m.getSnapshot().current?.key, "crit"); // not interrupted
  assert.deepEqual(m.getSnapshot().queue.map((q) => q.key), ["crit2"]);
  engine.finish();
  assert.equal(m.getSnapshot().current?.key, "crit2");
});

test("duplicate keys are announced once", () => {
  const { m, engine } = make();
  m.submit([cand("same", "critical")]);
  m.submit([cand("same", "critical")]);
  m.submit([cand("same", "critical")]);
  engine.finish();
  assert.equal(engine.spoken.length, 1);
  assert.equal(m.getSnapshot().history.length, 1);
});

test("Mute All stops playback and clears the queue; Resume re-enables", () => {
  const { m, engine } = make();
  m.submit([cand("a", "critical"), cand("b", "critical")]);
  m.mute();
  assert.ok(engine.cancels >= 1);
  assert.equal(m.getSnapshot().current, null);
  assert.equal(m.getSnapshot().queue.length, 0);
  m.submit([cand("c", "critical")]);
  assert.equal(engine.spoken.length, 1); // nothing new spoken while muted
  assert.equal(m.getSnapshot().history.find((h) => h.key === "c")?.status, "text-only"); // but still visible
  m.resume();
  m.submit([cand("d", "critical")]);
  assert.equal(engine.spoken.length, 2);
});

test("per-agent and per-level toggles filter speech but keep the text visible", () => {
  const { m, engine } = make();
  m.setAgent("park_sense", false);
  m.submit([cand("p", "important", "park_sense", "ps.zone_full")]);
  assert.equal(engine.spoken.length, 0);
  assert.equal(m.getSnapshot().history[0].status, "text-only");
  m.submit([cand("i", "informational")]);
  assert.equal(engine.spoken.length, 0); // informational is off by default
  m.setLevel("informational", true);
  m.submit([cand("i2", "informational")]);
  assert.equal(engine.spoken.length, 1);
});

test("unsupported browser: nothing is spoken but every announcement is listed", () => {
  const engine = new FakeEngine();
  engine.supported = false;
  const { m } = make(engine);
  m.submit([cand("a", "critical")]);
  assert.equal(m.getSnapshot().snapshotSupported ?? m.getSnapshot().supported, false);
  assert.equal(m.getSnapshot().history[0].status, "text-only");
  assert.match(m.getSnapshot().history[0].note ?? "", /not supported/);
});

test("Hindi falls back to English text when no Hindi voice is installed, and speaks Hindi when one is", () => {
  const { m, engine } = make();
  m.updateSettings({ lang: "hi" });
  m.submit([cand("a", "critical", "green_corridor", "gc.detected")]);
  assert.match(engine.spoken[0].text, /Emergency vehicle detected/);
  assert.match(m.getSnapshot().history[0].note ?? "", /No Hindi voice/);
  engine.finish();
  engine.voices.push({ voiceURI: "hi1", name: "Hindi", lang: "hi-IN", localService: true, default: false });
  m.submit([cand("b", "critical", "green_corridor", "gc.detected")]);
  assert.match(engine.spoken[1].text, /आपातकालीन/);
  assert.equal(engine.spoken[1].options.voiceURI, "hi1");
});

test("settings persist across a reload", () => {
  const storage = memory();
  const first = make(new FakeEngine(), storage).m;
  first.updateSettings({ rate: 1.3, volume: 0.4, lang: "hi" });
  first.setAgent("traffic_mind", false);
  const second = make(new FakeEngine(), storage).m.getSnapshot().settings;
  assert.equal(second.rate, 1.3);
  assert.equal(second.volume, 0.4);
  assert.equal(second.lang, "hi");
  assert.equal(second.agents.traffic_mind, false);
});

test("stale queued announcements expire instead of being spoken late", () => {
  const { m, engine } = make();
  m.updateSettings({ levels: { critical: true, important: true, informational: true } });
  m.submit([cand("first", "important"), cand("old", "informational")]);
  t += 60_000;
  engine.finish();
  assert.equal(engine.spoken.length, 1);
  assert.equal(m.getSnapshot().history.find((h) => h.key === "old")?.status, "expired");
});

test("browser autoplay block: waits for a user gesture, then speaks", () => {
  const engine = new FakeEngine();
  engine.blockUntilGesture = true;
  const { m } = make(engine);
  m.submit([cand("a", "critical")]);
  assert.equal(m.getSnapshot().needsInteraction, true);
  engine.blockUntilGesture = false;
  m.markUserActivated();
  assert.equal(engine.spoken.length, 1);
  assert.equal(m.getSnapshot().needsInteraction, false);
});

test("Test Voice is audible even when muted, and uses the test line", () => {
  const { m, engine } = make();
  m.mute();
  m.test();
  assert.equal(engine.spoken.length, 1);
  assert.match(engine.spoken[0].text, /Voice test/);
  assert.equal(m.getSnapshot().settings.muted, false);
});

// ---------------------------------------------------------------- director
const baseInput = (over: Partial<DirectorInput> = {}): DirectorInput => ({
  ready: true, hasError: false, running: true, simTimeS: 100, events: [], decisions: [], emergencyVehicles: [], agents: [],
  junctionLevels: { A1: "LOW" }, zoneNames: { P1: "Central Garage" }, nowMs: 1_000_000, ...over,
});
const ev = (id: string, type: string, payload: Record<string, unknown> = {}, ts = 100, source = "green_corridor") =>
  ({ event_id: id, event_type: type, source_agent: source, timestamp_s: ts, priority: "P1_EMERGENCY", payload, status: "PROCESSED", created_at: `2026-01-01T00:00:${String(ts).padStart(2, "0")}Z` }) as never;
const ids = (c: { messageId: string }[]) => c.map((x) => x.messageId);

test("first snapshot is a baseline: existing history is never replayed", () => {
  const d = new VoiceDirector();
  const out = d.process(baseInput({ events: [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "amb1" })] }));
  assert.deepEqual(out, []);
  assert.deepEqual(d.process(baseInput({ events: [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "amb1" })] })), []);
});

test("emergency detection speaks once, however many polls repeat it", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  const events = [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "amb1" })];
  const first = d.process(baseInput({ events }));
  assert.deepEqual(ids(first), ["gc.detected", "orch.emergency_received", "tm.emergency_monitoring"]);
  for (let i = 0; i < 5; i++) assert.deepEqual(d.process(baseInput({ events })), []);
});

test("TrafficMind only joins the emergency workflow when it has junction data", () => {
  const d = new VoiceDirector();
  d.process(baseInput({ junctionLevels: {} }));
  const out = d.process(baseInput({ junctionLevels: {}, events: [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "amb1" })] }));
  assert.deepEqual(ids(out), ["gc.detected", "orch.emergency_received"]);
});

test("ParkSense is silent during an emergency unless it reports its own event", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  const out = d.process(baseInput({ events: [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "a" })] }));
  assert.ok(!out.some((c) => c.agent === "park_sense"));
  const parking = d.process(baseInput({ events: [ev("e1", "EMERGENCY_DETECTED", { vehicle_id: "a" }), ev("e2", "PARKING_ZONE_FULL", { zone_id: "P1" }, 101, "park_sense")] }));
  assert.deepEqual(ids(parking), ["ps.zone_full"]);
  assert.equal(parking[0].params.zone, "Central Garage");
});

const action = (status: string, outcome: "ACCEPT" | "REJECT" | "DEFER" | null, extra: Record<string, unknown> = {}) => ({
  action_id: "act1", tls_id: "A2", action_type: "SET_PHASE_DURATION", duration_s: 20, reason: "", source_agent: "green_corridor",
  created_at_s: 100, emergency_vehicle_id: "amb1", status,
  validation: outcome ? { outcome, rules_checked: [], violations: extra.violations ?? [], message: String(extra.message ?? "") } : null,
});
const decision = (a: unknown) => ({ decision_id: "d1", timestamp_s: 100, decision_type: "EMERGENCY_PRIORITY", priority: "P1_EMERGENCY", signal_actions: [a], parking_recommendations: [], explanation: "", applied: false, metadata: {} }) as never;

test("validation and priority are announced only as far as the backend has actually got", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  assert.deepEqual(ids(d.process(baseInput({ decisions: [decision(action("PROPOSED", null))] }))), []);          // proposal only: silent
  assert.deepEqual(ids(d.process(baseInput({ decisions: [decision(action("APPROVED", "ACCEPT"))] }))), ["orch.validation_accepted", "gc.clearance_pending"]);
  const applied = ids(d.process(baseInput({ decisions: [decision(action("APPLIED", "ACCEPT"))] })));
  assert.deepEqual(applied, ["gc.priority_granted", "orch.priority_updated"]);
  assert.deepEqual(d.process(baseInput({ decisions: [decision(action("APPLIED", "ACCEPT"))] })), []);
});

test("a rejected action is reported as blocked and never as granted", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  const out = d.process(baseInput({ decisions: [decision(action("REJECTED", "REJECT", { violations: ["conflicting green"] }))] }));
  assert.deepEqual(ids(out), ["orch.validation_rejected", "gc.priority_blocked"]);
  assert.equal(out[0].priority, "critical");
  assert.equal(out[0].params.reason, "conflicting green");
  assert.ok(!ids(out).includes("gc.priority_granted"));
});

test("signal restoration and completion come only from their own backend events", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  assert.deepEqual(ids(d.process(baseInput({ events: [ev("e9", "SIGNAL_PRIORITY_REQUEST", { tls_id: "A2", vehicle_id: "a" })] }))), ["gc.priority_request", "orch.validation_pending"]);
  assert.deepEqual(ids(d.process(baseInput({ events: [ev("e9", "SIGNAL_PRIORITY_REQUEST", { tls_id: "A2" })] }))), []);
  const restored = d.process(baseInput({ events: [ev("e9", "SIGNAL_PRIORITY_REQUEST"), ev("e10", "PRIORITY_RELEASED", { tls_id: "A2", state: "RESTORED" })] }));
  assert.deepEqual(ids(restored), ["gc.priority_released", "orch.intersection_updated"]);
  const done = d.process(baseInput({ events: [ev("e9", "SIGNAL_PRIORITY_REQUEST"), ev("e10", "PRIORITY_RELEASED"), ev("e11", "EMERGENCY_CLEARED", { vehicle_id: "a", journey_time_s: 83.4 })] }));
  assert.deepEqual(ids(done), ["gc.completed", "orch.emergency_completed"]);
  assert.equal(done[0].params.journey, 83);
});

test("a TrafficMind recommendation is never announced as an executed change", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  const rec = { ...action("PROPOSED", null), source_agent: "traffic_mind", emergency_vehicle_id: null, action_id: "t1" };
  assert.deepEqual(ids(d.process(baseInput({ decisions: [decision(rec)] }))), ["tm.recommendation"]);
  assert.deepEqual(ids(d.process(baseInput({ decisions: [decision({ ...rec, status: "APPLIED" })] }))), ["tm.recommendation_applied"]);
});

test("congestion events, reductions (from measured levels) and simulation start/stop", () => {
  const d = new VoiceDirector();
  d.process(baseInput({ running: false, junctionLevels: { A1: "HIGH" } }));
  assert.deepEqual(ids(d.process(baseInput({ running: true, junctionLevels: { A1: "HIGH" } }))), ["orch.sim_started"]);
  assert.deepEqual(ids(d.process(baseInput({ junctionLevels: { A1: "LOW" } }))), ["tm.congestion_reduced"]);
  const c = d.process(baseInput({ junctionLevels: { A1: "LOW" }, events: [ev("c1", "TRAFFIC_CONGESTION", { entity_id: "B2", level: "HIGH" }, 100, "traffic_mind")] }));
  assert.deepEqual(ids(c), ["tm.congestion"]);
  assert.equal(c[0].priority, "important");
  assert.deepEqual(ids(d.process(baseInput({ running: false, junctionLevels: { A1: "LOW" }, events: [ev("c1", "TRAFFIC_CONGESTION")] }))), ["orch.sim_stopped"]);
});

test("old events (history after a long run) are not spoken", () => {
  const d = new VoiceDirector();
  d.process(baseInput({ simTimeS: 1000 }));
  assert.deepEqual(d.process(baseInput({ simTimeS: 1000, events: [ev("old", "EMERGENCY_DETECTED", {}, 100)] })), []);
});

test("simulation restart re-baselines instead of replaying or going silent", () => {
  const d = new VoiceDirector();
  d.process(baseInput({ simTimeS: 500, events: [ev("e1", "EMERGENCY_DETECTED")] }));
  assert.deepEqual(d.process(baseInput({ simTimeS: 3, events: [] })), []);
  assert.deepEqual(ids(d.process(baseInput({ simTimeS: 10, events: [ev("e1", "EMERGENCY_DETECTED", {}, 9)] }))).slice(0, 1), ["gc.detected"]);
});

test("connection loss is announced only after a grace period, and restoration only after a real loss", () => {
  const d = new VoiceDirector();
  d.process(baseInput());
  assert.deepEqual(d.process(baseInput({ hasError: true, nowMs: 10_000 })), []);
  assert.deepEqual(d.process(baseInput({ hasError: true, nowMs: 12_000 })), []);
  assert.deepEqual(ids(d.process(baseInput({ hasError: true, nowMs: 17_000 }))), ["orch.connection_lost"]);
  assert.deepEqual(d.process(baseInput({ hasError: true, nowMs: 30_000 })), []);
  assert.deepEqual(ids(d.process(baseInput({ nowMs: 31_000 }))), ["orch.connection_restored"]);
  // a single blip never produces either line
  const e = new VoiceDirector();
  e.process(baseInput());
  e.process(baseInput({ hasError: true, nowMs: 50_000 }));
  assert.deepEqual(e.process(baseInput({ nowMs: 52_000 })), []);
});

test("agent registration and health changes come from observed agent status", () => {
  const d = new VoiceDirector();
  d.process(baseInput({ agents: [{ agent: "traffic_mind", health: "READY", available: true, message: "", details: {} }] as never }));
  const out = d.process(baseInput({ agents: [{ agent: "traffic_mind", health: "DEGRADED", available: true, message: "", details: {} }, { agent: "park_sense", health: "READY", available: true, message: "", details: {} }] as never }));
  assert.deepEqual(ids(out), ["orch.agent_status", "orch.agent_registered"]);
  assert.equal(out[0].priority, "important");
});