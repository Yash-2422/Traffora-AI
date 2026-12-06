import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { CircleParking, Info, Siren, TrafficCone, Car } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { activeEmergencyVehicles } from "../lib/derive";
import { EMPTY, int, isNumber, num, pct, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { EmptyState } from "../components/AsyncState";
import { EmergencyCommandPanel } from "../components/EmergencyCommandPanel";
import { StatusBadge, levelTone } from "../components/ui/StatusBadge";
import { DetailPanel } from "../components/ui/DetailPanel";
import { Fact, KeyValue, KeyValueList } from "../components/ui/KeyValue";
import { LiveMap, network } from "../components/map/LiveMap";
import { LayerPanel } from "../components/map/LayerPanel";
import { DEFAULT_LAYERS, type MapLayers, type MapSelection } from "../components/map/layers";

const LEVEL_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export function CityMap() {
  const { status, cityState, parking, decisions, loading, error } = useAppData();
  const location = useLocation();
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_LAYERS);
  const [selection, setSelection] = useState<MapSelection>(null);

  // Route handed over by the Driver Assistant (real SUMO edge ids and a real zone id).
  const handoff = location.state as { parkingZoneId?: unknown; routeEdges?: unknown } | null;
  const highlightZoneId = typeof handoff?.parkingZoneId === "string" ? handoff.parkingZoneId : null;
  const highlightEdges = Array.isArray(handoff?.routeEdges) ? handoff.routeEdges.filter((e): e is string => typeof e === "string") : [];

  const running = Boolean(cityState?.simulation_running);
  const traffic = cityState?.traffic ?? null;
  const levels = traffic?.junction_levels ?? {};
  const vehicles = useMemo(() => (running ? cityState?.vehicles ?? [] : []), [running, cityState?.vehicles]);
  const zones = parking?.parking?.zones ?? cityState?.parking?.zones ?? [];
  const zoneById = useMemo(() => new Map(zones.map((z) => [z.zone_id, z])), [zones]);
  const emergencies = activeEmergencyVehicles(cityState?.emergency_vehicles ?? [], running);
  const emergency = emergencies[0] ?? null;
  const emergencySnapshot = emergency ? vehicles.find((v) => v.vehicle_id === emergency.vehicle_id) ?? null : null;
  const emergencyDecision = emergency
    ? decisions.find((d) => d.signal_actions.some((a) => a.emergency_vehicle_id === emergency.vehicle_id)) ?? null
    : null;

  // A selected vehicle that left the network (or a stopped simulation) clears itself.
  useEffect(() => {
    if (selection?.type === "vehicle" && !vehicles.some((v) => v.vehicle_id === selection.id)) setSelection(null);
  }, [vehicles, selection]);

  const sortedLevels = Object.entries(levels).sort((a, b) => (LEVEL_RANK[a[1]] ?? 3) - (LEVEL_RANK[b[1]] ?? 3) || a[0].localeCompare(b[0]));
  const congested = traffic?.congested_junctions?.length ?? 0;

  return (
    <>
      <PageHeader
        title="City Map"
        subtitle="The SUMO network in its own planar coordinates, with live vehicles, signals, congestion, emergency routes and parking."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>{running ? "Live" : "Simulation stopped"}</StatusBadge>
            <StatusBadge>{int(vehicles.length)} vehicles</StatusBadge>
            <StatusBadge tone={emergencies.length ? "bad" : "neutral"}>{emergencies.length} emergency</StatusBadge>
            <StatusBadge>{network.junctions.length} junctions · {network.tlsJunctions.length} signalised</StatusBadge>
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="panel overflow-hidden">
          <LiveMap
            layers={layers}
            selection={selection}
            onSelect={setSelection}
            highlightEdges={highlightEdges}
            highlightZoneId={highlightZoneId}
            height="clamp(460px, 74vh, 800px)"
            overlay={<LayerPanel layers={layers} onChange={setLayers} />}
          />
        </div>

        <div className="space-y-4">
          <SelectionPanel selection={selection} onClose={() => setSelection(null)} />

          {emergency && <EmergencyCommandPanel vehicle={emergency} snapshot={emergencySnapshot} decision={emergencyDecision} />}

          <Panel
            title="Congestion by junction"
            subtitle="TrafficMind levels"
            actions={<StatusBadge tone={levelTone(traffic?.congestion_level)}>{traffic ? titleCase(traffic.congestion_level) : "No data"}</StatusBadge>}
          >
            {sortedLevels.length === 0 ? (
              <EmptyState compact title="No junction levels yet" description="TrafficMind publishes levels once the simulation has advanced." />
            ) : (
              <>
                <ul className="max-h-60 space-y-1 overflow-y-auto pr-1">
                  {sortedLevels.map(([id, level]) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => setSelection({ type: "junction", id })}
                        className="flex w-full items-center justify-between rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-3"
                      >
                        <span className="font-mono text-xs text-ink">{id}</span>
                        <StatusBadge tone={levelTone(level)}>{titleCase(level)}</StatusBadge>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-muted">{congested} junction{congested === 1 ? "" : "s"} at MEDIUM or HIGH</p>
              </>
            )}
          </Panel>

          <Panel title="Parking zones" subtitle="Occupancy from ParkSense">
            {network.parkingZones.length === 0 ? (
              <EmptyState compact title="No parking zones" description="The network file defines none." />
            ) : (
              <ul className="space-y-1">
                {network.parkingZones.map((zone) => {
                  const live = zoneById.get(zone.zone_id);
                  return (
                    <li key={zone.zone_id}>
                      <button
                        type="button"
                        onClick={() => setSelection({ type: "zone", id: zone.zone_id })}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-3"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <CircleParking className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
                          <span className="truncate text-xs text-ink">{zone.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted">{live ? `${live.available}/${live.capacity}` : EMPTY}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title="Emergency vehicles" actions={<StatusBadge tone={emergencies.length ? "bad" : "neutral"} dot>{emergencies.length} active</StatusBadge>}>
            {emergencies.length === 0 ? (
              <EmptyState compact title="No active emergency vehicles" description={loading ? "Loading…" : running ? "None in the network right now." : "The simulation is stopped."} />
            ) : (
              <ul className="space-y-2">
                {emergencies.map((v) => (
                  <li key={v.event_id}>
                    <button
                      type="button"
                      onClick={() => setSelection({ type: "vehicle", id: v.vehicle_id })}
                      className="w-full rounded-lg border border-bad/25 bg-bad/5 p-2.5 text-left transition-colors hover:bg-bad/10"
                    >
                      <span className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-bad"><Siren className="h-3.5 w-3.5" aria-hidden />{v.vehicle_id}</span>
                        <span className="font-mono text-[11px] text-muted">{v.tls_id ?? "no TLS"}</span>
                      </span>
                      <span className="mt-1 block font-mono text-[11px] text-muted">
                        {num(v.distance_m, 0)} m · ETA {num(v.eta_s, 0)} s · {v.route.length} edges
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted">
                        Next priority junction: <span className="font-mono text-ink">{v.upcoming_tls?.[0] ?? v.current_tls ?? v.tls_id ?? "not reported"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="About this map">
            <ul className="space-y-2 text-[11px] leading-relaxed text-muted">
              <li className="flex gap-2"><Info className="mt-0.5 h-3 w-3 shrink-0 text-brand" aria-hidden />Geometry is exported from the SUMO net file ({network.source}); no geographic coordinates are invented.</li>
              <li className="flex gap-2"><Info className="mt-0.5 h-3 w-3 shrink-0 text-brand" aria-hidden />Vehicles are exact TraCI positions, interpolated only between real snapshots.</li>
              <li className="flex gap-2"><Info className="mt-0.5 h-3 w-3 shrink-0 text-brand" aria-hidden />Overall parking occupancy {pct(parking?.occupancy_pct)} · extent {network.bounds.maxX - network.bounds.minX} × {network.bounds.maxY - network.bounds.minY} m.</li>
              {error && <li className="text-warn">A refresh failed; the last successful snapshot is shown.</li>}
              {!status && !loading && <li className="text-warn">No live snapshot. The network geometry is still shown.</li>}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}

function SelectionPanel({ selection, onClose }: { selection: MapSelection; onClose: () => void }) {
  const { cityState, parking } = useAppData();
  const running = Boolean(cityState?.simulation_running);
  const traffic = cityState?.traffic ?? null;

  if (!selection) {
    return (
      <Panel>
        <p className="text-xs leading-relaxed text-muted">
          {running
            ? "Select a vehicle, junction or parking zone on the map to inspect its live data."
            : "The simulation is stopped, so live vehicles are hidden. Junctions and parking zones can still be inspected."}
        </p>
      </Panel>
    );
  }

  if (selection.type === "vehicle") {
    const v = running ? cityState?.vehicles?.find((x) => x.vehicle_id === selection.id) : undefined;
    if (!v) {
      return (
        <DetailPanel title={selection.id} subtitle="Vehicle" onClose={onClose}>
          <p className="text-xs text-muted">This vehicle is no longer in the network.</p>
        </DetailPanel>
      );
    }
    return (
      <DetailPanel
        title={v.vehicle_id}
        subtitle="Live SUMO vehicle"
        icon={v.is_emergency ? <Siren className="h-4 w-4 text-bad" aria-hidden /> : <Car className="h-4 w-4 text-brand" aria-hidden />}
        badge={v.is_emergency ? <StatusBadge tone="bad">Emergency</StatusBadge> : undefined}
        onClose={onClose}
      >
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
          <Fact label="Class" value={titleCase(v.vehicle_class ?? v.vehicle_type ?? EMPTY)} mono={false} />
          <Fact label="Speed" value={`${num(v.speed_mps, 1)} m/s`} />
          <Fact label="Heading" value={`${num(v.angle_deg, 0)}°`} />
          <Fact label="Waiting" value={`${num(v.waiting_time_s, 1)} s`} />
          <Fact label="Road" value={v.road_id ?? EMPTY} />
          <Fact label="Lane" value={v.lane_id ?? EMPTY} />
          <Fact label="Travelled" value={`${num(v.distance_travelled_m, 0)} m`} />
          <Fact label="Route" value={v.route_edges.length ? `${v.route_index ?? "?"}/${v.route_edges.length} edges` : EMPTY} />
        </dl>
      </DetailPanel>
    );
  }

  if (selection.type === "junction") {
    const junction = network.junctions.find((j) => j.id === selection.id);
    const level = traffic?.junction_levels?.[selection.id];
    const detail = traffic?.junctions?.find((j) => j.junction_id === selection.id);
    const signal = cityState?.signals?.[selection.id];
    const roads = Object.entries(network.edgeEnds ?? {}).filter(([, ends]) => ends[0] === selection.id || ends[1] === selection.id);
    return (
      <DetailPanel
        title={selection.id}
        subtitle={junction ? `${titleCase(junction.type)} junction` : "Junction"}
        badge={level ? <StatusBadge tone={levelTone(level)}>{titleCase(level)}</StatusBadge> : <StatusBadge>No data</StatusBadge>}
        onClose={onClose}
      >
        <KeyValueList>
          <KeyValue label="Signal">{signal ? `${titleCase(signal.phase_kind)} · phase ${signal.phase_index}` : junction?.type === "traffic_light" ? "No snapshot" : "Unsignalised"}</KeyValue>
          {signal && <KeyValue label="Phase remaining" mono>{num(signal.remaining_s, 0)} s</KeyValue>}
          {signal?.emergency_locked && <KeyValue label="Emergency lock"><StatusBadge tone="bad">Locked</StatusBadge></KeyValue>}
          {signal?.state && <KeyValue label="SUMO state" mono>{signal.state}</KeyValue>}
          <KeyValue label="Vehicles" mono>{isNumber(detail?.vehicle_count) ? int(detail?.vehicle_count) : EMPTY}</KeyValue>
          <KeyValue label="Queue" mono>{detail ? `${int(detail.queue_vehicles)} veh · ${num(detail.queue_length_m, 0)} m` : EMPTY}</KeyValue>
          <KeyValue label="Mean waiting" mono>{detail ? `${num(detail.mean_waiting_time_s, 1)} s` : EMPTY}</KeyValue>
          <KeyValue label="Predicted level">{detail?.predicted_level ? <span>{titleCase(detail.predicted_level)} <span className="text-[10px] text-muted">(model)</span></span> : EMPTY}</KeyValue>
        </KeyValueList>
        {roads.length > 0 && (
          <div className="mt-4 border-t border-line pt-3">
            <p className="eyebrow mb-1.5">Connected roads</p>
            <p className="break-words font-mono text-[11px] leading-relaxed text-muted">{roads.map(([id]) => id).join(" · ")}</p>
          </div>
        )}
      </DetailPanel>
    );
  }

  const zone = network.parkingZones.find((z) => z.zone_id === selection.id);
  const live = (parking?.parking?.zones ?? cityState?.parking?.zones ?? []).find((z) => z.zone_id === selection.id);
  return (
    <DetailPanel
      title={zone?.name ?? selection.id}
      subtitle={`Parking zone ${selection.id}`}
      icon={<CircleParking className="h-4 w-4 text-brand" aria-hidden />}
      badge={live ? <StatusBadge tone={levelTone(live.status)}>{titleCase(live.status)}</StatusBadge> : <StatusBadge>No data</StatusBadge>}
      onClose={onClose}
    >
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
        <Fact label="Capacity" value={zone ? int(zone.capacity) : EMPTY} />
        <Fact label="Occupied" value={live ? int(live.occupied) : EMPTY} />
        <Fact label="Available" value={live ? int(live.available) : EMPTY} />
        <Fact label="Occupancy" value={live ? pct(live.occupancy_pct) : EMPTY} />
      </dl>
      <p className="mt-3 flex items-start gap-1.5 text-[11px] text-muted"><TrafficCone className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />Occupancy is reported by ParkSense; the position comes from zones.json.</p>
    </DetailPanel>
  );
}