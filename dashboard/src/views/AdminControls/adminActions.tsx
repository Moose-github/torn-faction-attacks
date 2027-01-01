import React from "react";

type ActionResult = { label: string; data: unknown; warning?: string };

// Runs one admin action at a time and tracks its progress and outcome.
export function useAdminAction() {
  const [isBusy, setIsBusy] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ActionResult | null>(null);
  const actionInFlight = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);

  async function runAdminAction(label: string, action: () => Promise<unknown>, options: { refresh?: Array<() => Promise<unknown>> } = {}) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setIsBusy(label);
    setError(null);
    setResult(null);

    try {
      const data = await action();
      setResult({ label, data });
      const refreshed = await Promise.allSettled((options.refresh ?? []).map(refresh => refresh()));
      if (refreshed.some(refresh => refresh.status === "rejected")) {
        setResult({ label, data, warning: "The action completed, but refreshed data could not be loaded. Reload the page before continuing." });
      }
    } catch (err) {
      setError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      actionInFlight.current = false;
      setIsBusy(null);
    }
  }

  return { isBusy, result, setResult, error, setError, runAdminAction };
}

/** Shown instead of a form or empty list when its saved data could not be read. */
export function AdminLoadError({ message, busy = false, onRetry }: { message: string; busy?: boolean; onRetry: () => void }) {
  return <div className="error-panel admin-load-error" role="alert">
    <span>{message}</span>
    <button type="button" className="admin-button" disabled={busy} onClick={onRetry}>{busy ? "Retrying…" : "Retry"}</button>
  </div>;
}

export function AdminActionResult({ result }: { result: ActionResult }) {
  const summary = summarizeAdminAction(result.label, result.data);
  return <section className="panel admin-result-panel" aria-label="Action result">
    <p role="status"><strong>{result.label}: completed.</strong> {summary}</p>
    {result.warning ? <p role="alert">{result.warning}</p> : null}
    <details><summary>Technical details</summary><pre>{JSON.stringify(result.data, null, 2)}</pre></details>
  </section>;
}

function summarizeAdminAction(label: string, data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const value = data as Record<string, unknown>;
  if (typeof value.wars_processed === "number") return String(value.wars_processed) + " war/event records processed; " + (value.total_matching_attacks ?? 0) + " matching attacks.";
  if (typeof value.matching_attack_count === "number") return String(value.matching_attack_count) + " attacks found; " + (value.returned_attack_count ?? 0) + " returned.";
  if (label === "Export attacks CSV") return "Your CSV download is ready.";
  if (label.startsWith("Preview")) return "The preview is ready. Expand technical details for returned data.";
  if (label === "Queue Discord stats image resend") return "A Discord stats image resend has been queued for the current scouting war.";
  return "";
}
