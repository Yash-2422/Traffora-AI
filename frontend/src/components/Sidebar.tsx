import { NavLink } from "react-router-dom";
import {
  Activity,
  BarChart3,
  ChevronsLeft,
  ChevronsRight,
  CircleParking,
  LayoutDashboard,
  Map as MapIcon,
  Network,
  Settings,
  Siren,
  Smartphone,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { API_BASE_URL } from "../lib/config";
import { activeEmergencyVehicles } from "../lib/derive";
import { useTheme } from "../theme/ThemeProvider";
import { ThemeToggle } from "./ThemeToggle";
import { connectionState } from "../lib/connection";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Operations",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/map", label: "City Map", icon: MapIcon },
    ],
  },
  {
    label: "Agents",
    items: [
      { to: "/traffic", label: "TrafficMind", icon: Activity },
      { to: "/emergency", label: "GreenCorridor", icon: Siren },
      { to: "/parking", label: "ParkSense", icon: CircleParking },
    ],
  },
  {
    label: "Platform",
    items: [
      { to: "/orchestrator", label: "Central Orchestrator", icon: Network },
      { to: "/analytics", label: "Analytics", icon: BarChart3 },
      { to: "/driver", label: "Driver Assistant", icon: Smartphone },
    ],
  },
];

function BrandMark() {
  return (
    <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand text-white shadow-card" aria-hidden>
      <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="5" cy="6" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="19" cy="6" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="12" cy="18" r="1.8" fill="currentColor" stroke="none" />
        <path d="M5 6h14M5 6l7 12M19 6l-7 12" opacity="0.85" />
      </svg>
    </span>
  );
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { status, cityState, emergency, error, lastUpdated } = useAppData();
  const { sidebarCollapsed, setSidebarCollapsed } = useTheme();
  const running = Boolean(status?.running);
  const activeEmergencies = activeEmergencyVehicles(emergency.vehicles, running && Boolean(cityState?.simulation_running)).length;
  const conn = connectionState(error, lastUpdated);
  // The collapsed rail only applies on desktop; the mobile drawer is always full width.
  const collapsed = sidebarCollapsed;
  const host = (() => {
    try {
      return new URL(API_BASE_URL).host;
    } catch {
      return API_BASE_URL;
    }
  })();

  return (
    <>
      <div
        className={`fixed inset-0 z-30 bg-black/50 backdrop-blur-sm transition-opacity lg:hidden ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={onClose}
        aria-hidden
      />

      <aside
        aria-label="Primary"
        className={`fixed inset-y-0 left-0 z-40 flex w-[280px] flex-col border-r border-line bg-sidebar transition-[transform,width] duration-200 ease-out
          lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${collapsed ? "lg:w-[76px]" : "lg:w-[272px]"} ${open ? "translate-x-0" : "-translate-x-full"}`}
      >
        {/* brand */}
        <div className={`flex items-center gap-3 px-4 py-5 ${collapsed ? "lg:justify-center lg:px-0" : ""}`}>
          <BrandMark />
          <div className={`min-w-0 ${collapsed ? "lg:hidden" : ""}`}>
            <p className="truncate text-[15px] font-semibold tracking-tight text-ink">Traffora-AI</p>
            <p className="truncate text-[11px] text-muted">Intelligent Urban Mobility</p>
          </div>
          <button type="button" onClick={onClose} className="btn-quiet ml-auto p-1 lg:hidden" aria-label="Close navigation">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* navigation */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-3 pt-1">
          {GROUPS.map((group) => (
            <div key={group.label}>
              <p className={`eyebrow mb-1.5 px-3 ${collapsed ? "lg:hidden" : ""}`}>{group.label}</p>
              {collapsed && <div className="mx-3 mb-2 hidden border-t border-line lg:block" aria-hidden />}
              <ul className="space-y-0.5">
                {group.items.map(({ to, label, icon: Icon, end }) => (
                  <li key={to}>
                    <NavLink
                      to={to}
                      end={end}
                      onClick={onClose}
                      title={collapsed ? label : undefined}
                      className={({ isActive }) =>
                        `group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${collapsed ? "lg:justify-center" : ""} ${
                          isActive ? "bg-brand/10 text-brand" : "text-muted hover:bg-surface-3 hover:text-ink"
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span
                            className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand transition-opacity ${isActive ? "opacity-100" : "opacity-0"}`}
                            aria-hidden
                          />
                          <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                          <span className={`truncate ${collapsed ? "lg:hidden" : ""}`}>{label}</span>
                          {to === "/emergency" && activeEmergencies > 0 && (
                            <span
                              className={`ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[10px] font-bold text-white ${collapsed ? "lg:absolute lg:right-1.5 lg:top-1 lg:ml-0 lg:h-4 lg:min-w-4 lg:px-1" : ""}`}
                              aria-label={`${activeEmergencies} active emergency vehicles`}
                            >
                              {activeEmergencies}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {/* footer */}
        <div className="space-y-3 border-t border-line p-3">
          <NavLink
            to="/settings"
            onClick={onClose}
            title={collapsed ? "Settings" : undefined}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${collapsed ? "lg:justify-center" : ""} ${
                isActive ? "bg-brand/10 text-brand" : "text-muted hover:bg-surface-3 hover:text-ink"
              }`
            }
          >
            <Settings className="h-[18px] w-[18px] shrink-0" aria-hidden />
            <span className={collapsed ? "lg:hidden" : ""}>Settings</span>
          </NavLink>

          <div className={collapsed ? "lg:hidden" : ""}>
            <ThemeToggle />
          </div>
          <div className={`hidden ${collapsed ? "lg:flex lg:justify-center" : ""}`}>
            <ThemeToggle variant="menu" iconOnly />
          </div>

          {/* backend connection: reflects the real state of the last API polls */}
          <div
            className={`rounded-lg border border-line bg-surface-2 p-3 ${collapsed ? "lg:flex lg:justify-center lg:p-2" : ""}`}
            title={`${conn.label} · ${API_BASE_URL}`}
          >
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
                {conn.tone === "good" && running && <span className="absolute inline-flex h-full w-full animate-ping2 rounded-full bg-ok opacity-60" />}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${conn.tone === "good" ? "bg-ok" : conn.tone === "bad" ? "bg-bad" : "bg-faint"}`} />
              </span>
              <span className={`text-xs font-medium text-ink ${collapsed ? "lg:hidden" : ""}`}>{conn.label}</span>
            </div>
            <p className={`mt-1 truncate font-mono text-[10px] text-muted ${collapsed ? "lg:hidden" : ""}`}>{host}</p>
          </div>

          <button
            type="button"
            onClick={() => setSidebarCollapsed(!collapsed)}
            className="btn-quiet hidden w-full lg:flex"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="h-4 w-4" aria-hidden /> : <><ChevronsLeft className="h-4 w-4" aria-hidden /><span className="text-xs">Collapse</span></>}
          </button>
        </div>
      </aside>
    </>
  );
}