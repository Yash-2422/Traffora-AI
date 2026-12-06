import type { ApiError } from "./api";

export interface ConnectionState {
  label: string;
  tone: "good" | "bad" | "neutral";
  detail: string;
}

/**
 * Backend connection status, derived only from what the polling actually saw:
 * a successful poll sets `lastUpdated`, a failed one sets `error`. Nothing is assumed.
 */
export function connectionState(error: ApiError | null, lastUpdated: number | null): ConnectionState {
  if (error) {
    const unreachable = error.code === "NETWORK_ERROR" || error.code === "TIMEOUT";
    return {
      label: unreachable ? "Backend unreachable" : "API error",
      tone: "bad",
      detail: error.message,
    };
  }
  if (lastUpdated == null) return { label: "Connecting…", tone: "neutral", detail: "Waiting for the first response" };
  return { label: "Backend connected", tone: "good", detail: "Last request succeeded" };
}