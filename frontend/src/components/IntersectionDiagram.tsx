import type { Approach, Compass, Light } from "../lib/derive";
import { useThemeColors } from "../theme/useThemeColors";

const LABEL: Record<Light, string> = { green: "Green", yellow: "Yellow", red: "Red" };
const NAMES: Record<Compass, string> = { N: "North", E: "East", S: "South", W: "West" };

interface Props {
  junctionId: string;
  /** null when SUMO did not supply live signal state -> diagram is labelled conceptual. */
  approaches: Approach[] | null;
  phaseKind?: string;
  remainingS?: number;
}

const POS: Record<Compass, { x: number; y: number; lx: number; ly: number; anchor: "middle" | "start" | "end" }> = {
  N: { x: 150, y: 96, lx: 150, ly: 22, anchor: "middle" },
  S: { x: 150, y: 204, lx: 150, ly: 292, anchor: "middle" },
  W: { x: 96, y: 150, lx: 14, ly: 154, anchor: "start" },
  E: { x: 204, y: 150, lx: 286, ly: 154, anchor: "end" },
};

/**
 * Top-down four-way intersection. Lights come only from SUMO's live signal state; when that is not available the
 * diagram shows grey placeholders and says so. It never colours more than the lights SUMO reports.
 */
export function IntersectionDiagram({ junctionId, approaches, phaseKind, remainingS }: Props) {
  const tc = useThemeColors();
  const COLOR: Record<Light, string> = { green: tc.ok, yellow: tc.warn, red: tc.bad };
  const live = approaches !== null;
  const byCompass = new Map(approaches?.map((a) => [a.compass, a]));
  const allGreen = live && (["N", "E", "S", "W"] as Compass[]).every((c) => byCompass.get(c)?.light === "green");

  return (
    <figure className="m-0">
      <svg viewBox="0 0 300 310" className="mx-auto w-full max-w-sm" role="img" aria-label={`Intersection ${junctionId}`}>
        <rect width="300" height="310" fill={tc.mapBg} />
        {/* roads */}
        <rect x="122" y="0" width="56" height="310" fill={tc.mapRoad} />
        <rect x="0" y="122" width="300" height="56" fill={tc.mapRoad} />
        <rect x="122" y="122" width="56" height="56" fill={tc.mapJunction} />
        {/* lane markings */}
        <line x1="150" y1="0" x2="150" y2="118" stroke={tc.mapMarking} strokeWidth="2" strokeDasharray="8 6" />
        <line x1="150" y1="182" x2="150" y2="310" stroke={tc.mapMarking} strokeWidth="2" strokeDasharray="8 6" />
        <line x1="0" y1="150" x2="118" y2="150" stroke={tc.mapMarking} strokeWidth="2" strokeDasharray="8 6" />
        <line x1="182" y1="150" x2="300" y2="150" stroke={tc.mapMarking} strokeWidth="2" strokeDasharray="8 6" />
        {/* stop lines */}
        <line x1="122" y1="118" x2="150" y2="118" stroke={tc.muted} strokeWidth="3" />
        <line x1="150" y1="182" x2="178" y2="182" stroke={tc.muted} strokeWidth="3" />
        <line x1="118" y1="150" x2="118" y2="178" stroke={tc.muted} strokeWidth="3" />
        <line x1="182" y1="122" x2="182" y2="150" stroke={tc.muted} strokeWidth="3" />

        {(["N", "E", "S", "W"] as Compass[]).map((c) => {
          const a = byCompass.get(c);
          const p = POS[c];
          const fill = a ? COLOR[a.light] : tc.line;
          return (
            <g key={c}>
              <circle cx={p.x} cy={p.y} r="11" fill={fill} stroke={tc.ink} strokeWidth="2" />
              {a?.fromAmbulance && (
                <g>
                  <circle cx={p.x} cy={p.y} r="18" fill="none" stroke={tc.bad} strokeWidth="2" strokeDasharray="3 3" />
                  <text x={p.lx} y={p.ly + 14} textAnchor={p.anchor} fontSize="11" fontWeight="700" fill={tc.bad}>Ambulance approach</text>
                </g>
              )}
              <text x={p.lx} y={p.ly} textAnchor={p.anchor} fontSize="12" fontWeight="600" fill={tc.ink}>
                {NAMES[c]}{a ? ` · ${LABEL[a.light]}` : ""}
              </text>
            </g>
          );
        })}
        <text x="150" y="154" textAnchor="middle" fontSize="12" fontWeight="700" fill={tc.ink}>{junctionId}</text>
      </svg>
      <figcaption className="mt-2 space-y-1 text-center text-xs text-muted">
        {live ? (
          <>
            <p>Live signal state from SUMO{phaseKind ? ` · phase: ${phaseKind.replace("_", "-")}` : ""}{remainingS != null ? ` · ${remainingS.toFixed(0)} s left` : ""}</p>
            <p>A green shown here is a movement the traffic-light program permits; the other approaches are not green.</p>
            {allGreen && <p className="font-semibold text-bad">Unexpected: every approach reports green. Check the signal program.</p>}
          </>
        ) : (
          <p className="font-semibold text-warn">Conceptual safety visualization — not live signal state.</p>
        )}
      </figcaption>
    </figure>
  );
}