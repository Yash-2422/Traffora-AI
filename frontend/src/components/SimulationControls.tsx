import { CheckCircle2, Loader2, Play, Square, StepForward, XCircle } from "lucide-react";
import { useSimulation } from "../hooks/useSimulation";
import { useAppData } from "../context/AppDataContext";

/**
 * Start / Step / Stop map 1:1 onto POST /simulation/start, /simulation/stop and /simulation/step.
 * Buttons are disabled in states the backend would reject (start while running, step while stopped),
 * so no invalid request is sent. Errors from the backend are shown verbatim.
 */
export function SimulationControls() {
  const { status } = useAppData();
  const { start, stop, step, pending, error, notice, canStart, canStop, canStep } = useSimulation();
  const running = Boolean(status?.running);

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <div className="flex items-center gap-2" role="group" aria-label="Simulation controls">
        <button
          type="button"
          onClick={() => void start()}
          disabled={!canStart}
          className="btn-primary h-9 flex-1 sm:flex-none"
          title={running ? "The simulation is already running" : "Start SUMO and the agents"}
        >
          {pending === "start" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          Start
        </button>
        <button
          type="button"
          onClick={() => void step(1)}
          disabled={!canStep}
          className="btn-ghost h-9 flex-1 sm:flex-none"
          title={running ? "Advance one simulation step" : "Start the simulation first"}
        >
          {pending === "step" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <StepForward className="h-4 w-4" aria-hidden />}
          Step
        </button>
        <button
          type="button"
          onClick={() => void stop()}
          disabled={!canStop}
          className="btn-danger h-9 flex-1 sm:flex-none"
          title={running ? "Stop the simulation" : "The simulation is not running"}
        >
          {pending === "stop" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Square className="h-4 w-4" aria-hidden />}
          Stop
        </button>
      </div>

      {error && (
        <div role="alert" className="flex max-w-xl items-start gap-2 rounded-lg border border-bad/30 bg-bad/[0.07] px-3 py-2">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bad" aria-hidden />
          <p className="text-xs text-bad">
            {error.message}
            {error.code ? <span className="ml-1 opacity-60">({error.code})</span> : null}
          </p>
        </div>
      )}
      {notice && !error && (
        <div role="status" className="flex max-w-xl items-start gap-2 rounded-lg border border-ok/25 bg-ok/[0.07] px-3 py-2">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" aria-hidden />
          <p className="text-xs text-ok">{notice}</p>
        </div>
      )}
    </div>
  );
}