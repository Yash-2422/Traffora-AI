import { useEffect, useRef } from "react";
import { useAppData } from "../context/AppDataContext";
import type { VoiceDirector } from "../services/voice/director";
import type { VoiceManager } from "../services/voice/manager";

/**
 * The bridge between the existing polling layer (AppDataContext) and the voice system. It reads the data the
 * dashboard already has, asks the director what is newly true, and hands that to the single manager.
 * It runs once, in the application shell: pages never start their own.
 */
export function useVoiceAnnouncements(manager: VoiceManager, director: VoiceDirector): void {
  const data = useAppData();
  const latest = useRef(data);
  latest.current = data;

  useEffect(() => {
    const tick = () => {
      const d = latest.current;
      const running = Boolean(d.status?.running);
      const traffic = d.traffic?.traffic ?? d.cityState?.traffic ?? null;
      const zones = d.parking?.parking?.zones ?? d.cityState?.parking?.zones ?? [];
      const candidates = director.process({
        ready: d.status !== null && d.lastUpdated !== null,
        hasError: d.error !== null,
        running,
        simTimeS: d.status?.simulation_time_s ?? 0,
        events: d.events,
        decisions: d.decisions,
        emergencyVehicles: d.emergency.vehicles.length ? d.emergency.vehicles : d.cityState?.emergency_vehicles ?? [],
        agents: d.agents.length ? d.agents : d.status?.agents ?? [],
        junctionLevels: traffic?.junction_levels ?? {},
        zoneNames: Object.fromEntries(zones.map((z) => [z.zone_id, z.name])),
        nowMs: Date.now(),
      });
      if (candidates.length) manager.submit(candidates);
    };
    tick();
    // The poll error grace period is time-based, so evaluate on a timer as well as on each new snapshot.
    const timer = window.setInterval(tick, 1500);
    return () => window.clearInterval(timer);
  }, [manager, director]);
}