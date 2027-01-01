import { testAdminDiscordAlertRoute, type AdminDiscordAlertSettingsResponse, type DiscordAlertRouteSummary } from "../../api";
import { formatLongDateTime } from "../../utils/format";
import { DiscordRouteActions } from "./DiscordRouteActions";

/** An alert's current channel or thread, with its Test and Change route controls. */
export function DiscordAlertRoute({
  alertKey,
  label,
  route,
  fallbackRoute,
  disabled,
  isBusy,
  onSaved,
  runAdminAction,
}: {
  alertKey: string;
  label: string;
  route: DiscordAlertRouteSummary | null;
  fallbackRoute: DiscordAlertRouteSummary | null;
  disabled: boolean;
  isBusy: string | null;
  onSaved: (response: AdminDiscordAlertSettingsResponse) => void;
  runAdminAction: (label: string, action: () => Promise<unknown>) => void;
}) {
  const testLabel = `Test ${label}`;
  const effectiveRoute = route ?? fallbackRoute;
  const actions = <DiscordRouteActions alertKey={alertKey} label={label} route={route}
    disabled={disabled} testBusy={isBusy === testLabel} onTest={() => runAdminAction(testLabel, () => testAdminDiscordAlertRoute(alertKey))}
    onSaved={onSaved} runAdminAction={runAdminAction} />;
  if (!effectiveRoute) {
    return (
      <div className="admin-alert-route-target is-unset">
        <strong>Unset</strong>
        <small>No bot channel route</small>
        {actions}
      </div>
    );
  }

  return (
    <div className="admin-alert-route-target">
      <strong title={effectiveRoute.thread_id
        ? `Thread ID: ${effectiveRoute.thread_id}; Channel ID: ${effectiveRoute.channel_id}`
        : `Channel ID: ${effectiveRoute.channel_id}`}>
        {!route
          ? "Using default fallback"
          : effectiveRoute.thread_id
            ? effectiveRoute.thread_name ?? `Thread ${effectiveRoute.thread_id}`
            : effectiveRoute.channel_name ? `#${effectiveRoute.channel_name}` : `Channel ${effectiveRoute.channel_id}`}
      </strong>
      <small>
        {effectiveRoute.thread_id
          ? effectiveRoute.channel_name ? `In #${effectiveRoute.channel_name}` : `Parent ${effectiveRoute.channel_id}`
          : "Channel"}
        {effectiveRoute.updated_at ? ` - ${formatLongDateTime(effectiveRoute.updated_at)}` : ""}
      </small>
      {actions}
    </div>
  );
}
