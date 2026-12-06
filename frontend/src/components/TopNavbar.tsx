import { ChevronRight, Menu, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useAppData } from "../context/AppDataContext";
import { connectionState } from "../lib/connection";
import { clock, timeOfDay } from "../lib/format";
import { StatusBadge } from "./ui/StatusBadge";
import { ThemeToggle } from "./ThemeToggle";
import { VoiceAlertIndicator } from "./voice/VoiceAlertIndicator";

export const PAGE_TITLES: Record<string, string> = {
  "/": "Overview",
  "/map": "City Map",
  "/traffic": "TrafficMind",
  "/emergency": "GreenCorridor",
  "/parking": "ParkSense",
  "/orchestrator": "Central Orchestrator",
  "/analytics": "Analytics",
  "/driver": "Driver Assistant",
  "/voice": "Voice Control Center",
  "/settings": "Settings",
};

/** Top bar: breadcrumbs, simulation state, backend connection, refresh, theme. Every status shown is real state. */
export function TopNavbar({ onMenu }: { onMenu: () => void }) {
  const { status, cityState, error, refreshing, lastUpdated, refresh } = useAppData();
  const location = useLocation();
  const page = PAGE_TITLES[location.pathname] ?? "Traffora-AI";
  const running = Boolean(status?.running);
  const live = running && Boolean(cityState?.simulation_running) && !error;
  const conn = connectionState(error, lastUpdated);

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-app/80 backdrop-blur-md">
      <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
        <button type="button" onClick={onMenu} className="btn-ghost h-9 w-9 p-0 lg:hidden" aria-label="Open navigation">
          <Menu className="h-4 w-4" />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link to="/" className="hidden text-muted transition-colors hover:text-ink sm:inline">
            Traffora-AI
          </Link>
          <ChevronRight className="hidden h-3.5 w-3.5 text-faint sm:block" aria-hidden />
          <span className="truncate font-medium text-ink" aria-current="page">
            {page}
          </span>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {live && (
            <StatusBadge tone="bad" dot pulse className="hidden sm:inline-flex" title="Simulation is running and the API is answering">
              LIVE
            </StatusBadge>
          )}
          <StatusBadge tone={running ? "good" : "neutral"} dot className="hidden md:inline-flex">
            {running ? "Simulation running" : "Simulation stopped"}
            <span className="font-mono text-[10px] opacity-70">t = {clock(status?.simulation_time_s)}</span>
          </StatusBadge>
          <StatusBadge tone={conn.tone === "good" ? "good" : conn.tone === "bad" ? "bad" : "neutral"} title={conn.detail}>
            {conn.tone === "bad" ? <WifiOff className="h-3 w-3" aria-hidden /> : <Wifi className="h-3 w-3" aria-hidden />}
            <span className="hidden sm:inline">{conn.label}</span>
          </StatusBadge>

          <span className="hidden text-[11px] text-muted xl:inline">
            Updated {lastUpdated ? timeOfDay(new Date(lastUpdated).toISOString()) : "—"}
          </span>

          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="btn-ghost h-9 w-9 p-0"
            aria-label="Refresh data"
            title="Refresh now"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          <VoiceAlertIndicator />
          <ThemeToggle variant="menu" />
        </div>
      </div>
    </header>
  );
}