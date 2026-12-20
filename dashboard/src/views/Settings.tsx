import React from "react";
import { Bell, Clock3, KeyRound, Link2, Moon, RefreshCw, Save, Sun, Trash2 } from "lucide-react";
import {
  AuthSession,
  DiscordMemberAlertSubscriptionsResponse,
  getDiscordMemberAlertSubscriptions,
  getMyTornKeyPool,
  previewMyTornKeyPoolKey,
  submitMyTornKeyPoolKey,
  updateDiscordMemberAlertSubscription,
  updateMyTornKeyPoolKey,
  deleteMyTornKeyPoolKey,
  type MyTornKeyPoolResponse,
  type TornKeyMetadata,
  type TornKeyPoolFeature,
  type TornKeyPreviewMetadata,
} from "../api";
import { EmptyState, PanelHeader } from "../components/Common";
import type { ThemeMode } from "../app/theme";
import type { TimeZoneMode } from "../app/timeZone";

type NewKeyPreviewState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "valid"; key: TornKeyPreviewMetadata }
  | { status: "invalid"; error: string };

const TORN_API_KEY_LENGTH = 16;
const DEFAULT_KEY_RATE_LIMIT = 35;
const MIN_KEY_RATE_LIMIT = 10;
const MAX_KEY_RATE_LIMIT = 75;

export function Settings({
  authSession,
  themeMode,
  timeZoneMode,
  onThemeModeChange,
  onTimeZoneModeChange,
}: {
  authSession: AuthSession;
  themeMode: ThemeMode;
  timeZoneMode: TimeZoneMode;
  onThemeModeChange: (themeMode: ThemeMode) => void;
  onTimeZoneModeChange: (timeZoneMode: TimeZoneMode) => void;
}) {
  const [data, setData] = React.useState<DiscordMemberAlertSubscriptionsResponse | null>(null);
  const [keyPool, setKeyPool] = React.useState<MyTornKeyPoolResponse | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingKeys, setIsLoadingKeys] = React.useState(true);
  const [savingKey, setSavingKey] = React.useState<string | null>(null);
  const [savingPoolKey, setSavingPoolKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [keyPoolError, setKeyPoolError] = React.useState<string | null>(null);
  const [newKey, setNewKey] = React.useState("");
  const [newKeyRateLimit, setNewKeyRateLimit] = React.useState(String(DEFAULT_KEY_RATE_LIMIT));
  const [newKeyFeatures, setNewKeyFeatures] = React.useState<TornKeyPoolFeature[]>([]);
  const [newKeyPreview, setNewKeyPreview] = React.useState<NewKeyPreviewState>({ status: "idle" });

  React.useEffect(() => {
    let cancelled = false;

    async function loadSettings() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await getDiscordMemberAlertSubscriptions();
        if (!cancelled) {
          setData(response);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setData(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    loadSettings();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    void loadKeyPool();
  }, []);

  React.useEffect(() => {
    const trimmedKey = newKey.trim();
    if (!trimmedKey) {
      setNewKeyPreview({ status: "idle" });
      return;
    }
    if (trimmedKey.length !== TORN_API_KEY_LENGTH) {
      setNewKeyPreview({ status: "idle" });
      return;
    }

    let cancelled = false;
    setNewKeyPreview({ status: "checking" });
    const timeout = window.setTimeout(async () => {
      try {
        const response = await previewMyTornKeyPoolKey(trimmedKey);
        if (cancelled || newKey.trim() !== trimmedKey) return;
        setNewKeyPreview({ status: "valid", key: response.key });
        setNewKeyFeatures((features) => filterFeaturesForPreview(features, keyPool, response.key));
      } catch (err) {
        if (cancelled || newKey.trim() !== trimmedKey) return;
        setNewKeyPreview({ status: "invalid", error: err instanceof Error ? err.message : String(err) });
      }
    }, 650);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [newKey, keyPool]);

  async function toggleAlert(alertKey: string, enabled: boolean) {
    setSavingKey(alertKey);
    setError(null);
    try {
      setData(await updateDiscordMemberAlertSubscription({ alert_key: alertKey, enabled }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      // An admin may have changed availability while this page was open.
      try { setData(await getDiscordMemberAlertSubscriptions()); } catch { /* Keep the original save error. */ }
    } finally {
      setSavingKey(null);
    }
  }

  async function loadKeyPool() {
    setIsLoadingKeys(true);
    setKeyPoolError(null);
    try {
      const response = await getMyTornKeyPool();
      setKeyPool(response);
      setNewKeyFeatures(response.default_allowed_features);
    } catch (err) {
      setKeyPoolError(err instanceof Error ? err.message : String(err));
      setKeyPool(null);
    } finally {
      setIsLoadingKeys(false);
    }
  }

  async function submitKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPoolKey("new");
    setKeyPoolError(null);
    try {
      await submitMyTornKeyPoolKey({
        key: newKey,
        submitted_by_name: authSession.user.name,
        allowed_features: filterFeaturesForPreview(newKeyFeatures, keyPool, newKeyPreview.status === "valid" ? newKeyPreview.key : null),
        max_requests_per_minute: rateLimitFromInput(newKeyRateLimit) ?? DEFAULT_KEY_RATE_LIMIT,
      });
      setNewKey("");
      setNewKeyRateLimit(String(DEFAULT_KEY_RATE_LIMIT));
      await loadKeyPool();
    } catch (err) {
      setKeyPoolError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPoolKey(null);
    }
  }

  async function saveExistingKey(key: TornKeyMetadata, patch: Partial<TornKeyMetadata>) {
    setSavingPoolKey(key.id);
    setKeyPoolError(null);
    try {
      await updateMyTornKeyPoolKey(key.id, {
        status: (patch.status ?? key.status) === "disabled" ? "disabled" : "active",
        allowed_features: patch.allowed_features ?? key.allowed_features,
        max_requests_per_minute: patch.max_requests_per_minute ?? key.max_requests_per_minute ?? DEFAULT_KEY_RATE_LIMIT,
      });
      await loadKeyPool();
    } catch (err) {
      setKeyPoolError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPoolKey(null);
    }
  }

  async function disableExistingKey(key: TornKeyMetadata) {
    setSavingPoolKey(key.id);
    setKeyPoolError(null);
    try {
      await deleteMyTornKeyPoolKey(key.id);
      await loadKeyPool();
    } catch (err) {
      setKeyPoolError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPoolKey(null);
    }
  }

  const linked = data?.discord_link.linked ?? false;
  const linkedDiscordId = data?.discord_link.discord_user_id ?? null;
  const tornUserDisplay = authSession.user.name ? `${authSession.user.name} ${authSession.user.id}` : String(authSession.user.id);

  return (
    <div className="settings-page">
      <section className="panel settings-profile-panel">
        <PanelHeader title="Settings" aside={tornUserDisplay} icon={<Bell size={18} />} />
        <div className="settings-profile-grid">
          <div>
            <span>Torn user</span>
            <strong>{tornUserDisplay}</strong>
          </div>
          <div>
            <span>Discord link</span>
            <strong>{linkedDiscordId ? "Linked" : "Not linked"}</strong>
            {linkedDiscordId ? <small>Discord ID {linkedDiscordId}</small> : null}
          </div>
        </div>
      </section>

      <section className="panel settings-display-panel">
        <PanelHeader title="Appearance and time" aside="Stored in this browser" icon={<Sun size={18} />} />
        <div className="settings-preference-list">
          <div className="settings-preference-row">
            <span>
              <strong>Theme</strong>
              <small>Choose the dashboard colour mode for this browser.</small>
            </span>
            <div className="settings-segmented-control" role="group" aria-label="Theme mode">
              <button
                type="button"
                className={themeMode === "light" ? "active" : ""}
                onClick={() => onThemeModeChange("light")}
              >
                <Sun size={14} />
                <span>Light</span>
              </button>
              <button
                type="button"
                className={themeMode === "dark" ? "active" : ""}
                onClick={() => onThemeModeChange("dark")}
              >
                <Moon size={14} />
                <span>Dark</span>
              </button>
            </div>
          </div>
          <div className="settings-preference-row">
            <span>
              <strong>Displayed times</strong>
              <small>Switch date and time labels between your browser timezone and UTC.</small>
            </span>
            <div className="settings-segmented-control" role="group" aria-label="Displayed time zone">
              <button
                type="button"
                className={timeZoneMode === "local" ? "active" : ""}
                onClick={() => onTimeZoneModeChange("local")}
              >
                <Clock3 size={14} />
                <span>Local</span>
              </button>
              <button
                type="button"
                className={timeZoneMode === "utc" ? "active" : ""}
                onClick={() => onTimeZoneModeChange("utc")}
              >
                <Clock3 size={14} />
                <span>UTC</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="panel settings-alerts-panel">
        <PanelHeader
          title="Discord notifications"
          aside={isLoading ? "Loading" : data ? `${data.alerts.filter((alert) => alert.enabled).length}/${data.alerts.length} on` : "Unavailable"}
          icon={<Link2 size={18} />}
        />
        {error ? <p className="form-error">{error}</p> : null}
        {!linked && !isLoading ? (
          <div className="settings-link-notice" role="status">
            <strong>Discord link needed</strong>
            <span>If your Discord account is linked in Torn, the dashboard will pick it up automatically. Check back here to turn on personal notifications.</span>
          </div>
        ) : null}
        {isLoading ? (
          <EmptyState text="Loading notification settings" />
        ) : data && data.alerts.length > 0 ? (
          <div className="settings-alert-list">
            {data.alerts.map((alert) => (
              <label className="settings-alert-row" key={alert.key}>
                <input
                  type="checkbox"
                  checked={alert.enabled}
                  disabled={!linked || savingKey !== null}
                  onChange={(event) => toggleAlert(alert.key, event.target.checked)}
                />
                <span>
                  <strong>{alert.name}</strong>
                  <small>{alert.description}</small>
                </span>
                {savingKey === alert.key ? <em>Saving</em> : null}
              </label>
            ))}
          </div>
        ) : (
          <EmptyState text="No subscribable Discord alerts are available" />
        )}
      </section>

      <section className="panel settings-alerts-panel">
        <PanelHeader
          title="Torn key pool"
          aside={isLoadingKeys ? "Loading" : keyPool ? `${keyPool.keys.filter((key) => key.status === "active").length}/${keyPool.keys.length} active` : "Unavailable"}
          icon={<KeyRound size={18} />}
        />
        {keyPoolError ? <p className="form-error">{keyPoolError}</p> : null}
        <p className="panel-description">Enemy scouting also allows finite historical ranked-war collection for War research. Research runs only when an administrator starts a dataset. Raw reports and findings are retained until an administrator removes them and are available to administrators only. Your key stays encrypted on the server.</p>

        <form className="torn-key-pool-form" onSubmit={submitKey}>
          <label>
            <span>Torn API key</span>
            <input
              type="password"
              value={newKey}
              autoComplete="off"
              onChange={(event) => setNewKey(event.target.value)}
              placeholder="Submitted encrypted to the shared pool"
            />
            {newKeyPreviewMessage(newKeyPreview, newKeyFeatures, keyPool)}
          </label>
          <label>
            <span>Max requests per minute</span>
            <input
              inputMode="numeric"
              min={MIN_KEY_RATE_LIMIT}
              max={MAX_KEY_RATE_LIMIT}
              value={newKeyRateLimit}
              onChange={(event) => setNewKeyRateLimit(rateLimitInputValue(event.target.value))}
              onBlur={() => setNewKeyRateLimit(clampRateLimitInput(newKeyRateLimit))}
              placeholder={String(DEFAULT_KEY_RATE_LIMIT)}
            />
          </label>
          <label>
            <span>Key name</span>
            <input readOnly value={previewKeyName(newKeyPreview, authSession.user.name)} placeholder="Checked key name" />
          </label>
          <label>
            <span>Access level</span>
            <input readOnly value={previewAccessLevel(newKeyPreview)} placeholder="Checked access level" />
          </label>
          <label>
            <span>Faction access</span>
            <input readOnly value={previewFactionAccess(newKeyPreview)} placeholder="Checked faction access" />
          </label>
          <div className="settings-alert-list torn-key-feature-list">
            {(keyPool?.features ?? []).map((feature) => (
              <label className={`settings-alert-row${isNewKeyFeatureDisabled(feature, newKeyPreview) ? " disabled" : ""}`} key={feature.key}>
                <input
                  type="checkbox"
                  checked={newKeyFeatures.includes(feature.key) && !isNewKeyFeatureDisabled(feature, newKeyPreview)}
                  disabled={isNewKeyFeatureDisabled(feature, newKeyPreview)}
                  onChange={(event) => setNewKeyFeatures(toggleFeature(newKeyFeatures, feature.key, event.target.checked))}
                />
                <span>
                  <strong>{feature.label}</strong>
                  <small>{featureDescription(feature.key, true)}</small>
                  {featureAccessDescription(feature.required_access)}
                </span>
              </label>
            ))}
          </div>
          <div className="trade-scout-form-actions">
            <button type="submit" className="panel-action-button primary-action" disabled={savingPoolKey !== null || !newKey.trim() || !isRateLimitValid(newKeyRateLimit) || newKeyPreviewBlocksSubmit(newKeyPreview)}>
              {savingPoolKey === "new" ? <RefreshCw size={14} className="spinning-icon" /> : <KeyRound size={14} />}
              {savingPoolKey === "new" ? "Submitting" : "Submit key"}
            </button>
          </div>
        </form>

        {isLoadingKeys ? (
          <EmptyState text="Loading Torn keys" />
        ) : keyPool && keyPool.keys.length > 0 ? (
          <div className="settings-alert-list">
            {keyPool.keys.map((key) => (
              <KeyPoolRow
                key={key.id}
                poolKey={key}
                features={keyPool.features}
                isSaving={savingPoolKey === key.id}
                onSave={saveExistingKey}
                onDisable={disableExistingKey}
              />
            ))}
          </div>
        ) : (
          <EmptyState text="No Torn keys submitted yet" />
        )}
      </section>
    </div>
  );
}

function KeyPoolRow({
  poolKey,
  features,
  isSaving,
  onSave,
  onDisable,
}: {
  poolKey: TornKeyMetadata;
  features: MyTornKeyPoolResponse["features"];
  isSaving: boolean;
  onSave: (key: TornKeyMetadata, patch: Partial<TornKeyMetadata>) => void;
  onDisable: (key: TornKeyMetadata) => void;
}) {
  const [rateLimit, setRateLimit] = React.useState(poolKey.max_requests_per_minute?.toString() ?? String(DEFAULT_KEY_RATE_LIMIT));
  const [allowedFeatures, setAllowedFeatures] = React.useState<TornKeyPoolFeature[]>(poolKey.allowed_features);
  const [status, setStatus] = React.useState(poolKey.status);

  React.useEffect(() => {
    setRateLimit(poolKey.max_requests_per_minute?.toString() ?? String(DEFAULT_KEY_RATE_LIMIT));
    setAllowedFeatures(poolKey.allowed_features);
    setStatus(poolKey.status);
  }, [poolKey]);

  return (
    <div className="settings-key-card">
      <div className="settings-key-card-header">
        <span className="settings-key-meta">
          <strong>{displayKeyLabel(poolKey)}</strong>
          <small>
            {poolKey.status} - {poolKey.allowed_features.join(", ")} - last used {poolKey.last_used_at ? formatUnix(poolKey.last_used_at) : "never"}
          </small>
        </span>
        <div className="settings-key-controls">
          <label>
            <span>Max/min</span>
            <input
              inputMode="numeric"
              min={MIN_KEY_RATE_LIMIT}
              max={MAX_KEY_RATE_LIMIT}
              value={rateLimit}
              onChange={(event) => setRateLimit(rateLimitInputValue(event.target.value))}
              onBlur={() => setRateLimit(clampRateLimitInput(rateLimit))}
            />
          </label>
          <label>
            <span>Status</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>
        </div>
      </div>
      <div className="settings-alert-list">
        {features.map((feature) => {
          const disabled = !keySupportsAccessRequirement(poolKey, feature.required_access);
          return (
            <label className={`settings-alert-row${disabled ? " disabled" : ""}`} key={feature.key}>
              <input
                type="checkbox"
                checked={allowedFeatures.includes(feature.key) && !disabled}
                disabled={disabled}
                onChange={(event) => setAllowedFeatures(toggleFeature(allowedFeatures, feature.key, event.target.checked))}
              />
              <span>
                <strong>{feature.label}</strong>
                <small>{featureDescription(feature.key, false)}</small>
                {featureAccessDescription(feature.required_access)}
              </span>
            </label>
          );
        })}
      </div>
      <div className="trade-scout-form-actions">
        <button
          type="button"
          className="panel-action-button primary-action"
          disabled={isSaving || !isRateLimitValid(rateLimit)}
          onClick={() => onSave(poolKey, {
            status,
            allowed_features: filterFeaturesForKey(allowedFeatures, features, poolKey),
            max_requests_per_minute: rateLimitFromInput(rateLimit) ?? DEFAULT_KEY_RATE_LIMIT,
          })}
        >
          {isSaving ? <RefreshCw size={14} className="spinning-icon" /> : <Save size={14} />}
          Save
        </button>
        <button type="button" className="panel-action-button" disabled={isSaving} onClick={() => onDisable(poolKey)}>
          <Trash2 size={14} />
          Disable
        </button>
      </div>
    </div>
  );
}

function toggleFeature(features: TornKeyPoolFeature[], feature: TornKeyPoolFeature, enabled: boolean): TornKeyPoolFeature[] {
  if (enabled) {
    return Array.from(new Set([...features, feature]));
  }
  return features.filter((item) => item !== feature);
}

function featureDescription(feature: TornKeyPoolFeature, isNewKey: boolean): string {
  if (feature === "hospital_monitor") {
    return isNewKey
      ? "Active monitoring can make frequent requests."
      : "Allows active monitor use.";
  }
  if (feature === "experimental_features") {
    return "Opt in to let new or test features use this key.";
  }
  if (feature === "arrest_scout") {
    return "Allows Arrest Scout scans to check candidate targets.";
  }
  if (feature === "enemy_scouting") {
    return "Allows enemy faction scouting, member checks, related scouting stats, and historical ranked-war research.";
  }
  if (feature === "faction_lifestyle_stats") {
    return "Allows lifestyle personalstats imports and repair jobs.";
  }
  if (feature === "faction_contributor_stats") {
    return "Allows faction contributor stat refreshes such as current gym totals.";
  }
  if (feature === "faction_attack_data") {
    return "Allows faction attack refreshes for live attack ingestion.";
  }
  if (feature === "war_live_data") {
    return "Allows war refreshes such as ranked wars, ranked war reports, and chain checks.";
  }
  if (feature === "stock_tools") {
    return "Allows stock market refreshes, stock history recovery, and stock activity tools.";
  }
  if (feature === "misc_utilities") {
    return "Allows low-volume utility lookups such as shoplifting data and Discord link sync.";
  }
  return isNewKey ? "Allowed to use this key when selected." : "Allowed feature";
}

function featureAccessDescription(requiredAccess: MyTornKeyPoolResponse["features"][number]["required_access"]): React.ReactNode {
  if (requiredAccess === "public") return null;
  if (requiredAccess === "limited_faction") {
    return <small>Requires Limited access with faction API access.</small>;
  }
  return <small>Requires a faction-capable key.</small>;
}

function newKeyPreviewMessage(
  preview: NewKeyPreviewState,
  selectedFeatures: TornKeyPoolFeature[],
  keyPool: MyTornKeyPoolResponse | null,
): React.ReactNode {
  if (preview.status === "checking") {
    return <small className="torn-key-preview-status">Checking key access...</small>;
  }
  if (preview.status === "invalid") {
    return <small className="torn-key-preview-status error">{preview.error}</small>;
  }
  if (preview.status === "valid" && preview.key.duplicate) {
    return <small className="torn-key-preview-status error">This key is already in the pool.</small>;
  }
  if (preview.status === "valid") {
    return (
      <>
        <small className="torn-key-preview-status">Key checked.</small>
        {highAccessWarning(preview.key, selectedFeatures, keyPool)}
      </>
    );
  }
  return null;
}

function previewKeyName(preview: NewKeyPreviewState, loggedInUserName: string | null): string {
  if (preview.status !== "valid") return "";
  return generatedPreviewKeyLabel(loggedInUserName, preview.key);
}

function previewAccessLevel(preview: NewKeyPreviewState): string {
  if (preview.status !== "valid") return "";
  if (preview.key.access_type && preview.key.access_level !== null) {
    return `${preview.key.access_type} (${preview.key.access_level})`;
  }
  if (preview.key.access_type) return preview.key.access_type;
  if (preview.key.access_level !== null) return String(preview.key.access_level);
  return "Unknown";
}

function previewFactionAccess(preview: NewKeyPreviewState): string {
  if (preview.status !== "valid") return "";
  return preview.key.faction_access ? "Yes" : "No";
}

function generatedPreviewKeyLabel(
  loggedInUserName: string | null,
  key: Pick<TornKeyPreviewMetadata, "owner_name" | "owner_torn_user_id">,
): string {
  const owner = key.owner_name || loggedInUserName || String(key.owner_torn_user_id ?? "TORN");
  return `${owner.replace(/\s+/g, "_")}_KEY`;
}

function newKeyPreviewBlocksSubmit(preview: NewKeyPreviewState): boolean {
  return preview.status !== "valid" || preview.key.duplicate;
}

function isNewKeyFeatureDisabled(
  feature: MyTornKeyPoolResponse["features"][number],
  preview: NewKeyPreviewState,
): boolean {
  if (preview.status !== "valid" || preview.key.duplicate) return true;
  return !keySupportsAccessRequirement(preview.key, feature.required_access);
}

function highAccessWarning(
  key: TornKeyPreviewMetadata,
  selectedFeatures: TornKeyPoolFeature[],
  keyPool: MyTornKeyPoolResponse | null,
): React.ReactNode {
  if (Number(key.access_level ?? 0) <= 1) return null;
  const selectedFeatureOptions = new Map((keyPool?.features ?? []).map((feature) => [feature.key, feature]));
  const selectedNeedsHighAccess = selectedFeatures.some((feature) =>
    selectedFeatureOptions.get(feature)?.required_access === "limited_faction"
  );
  if (selectedNeedsHighAccess) return null;
  return (
    <small className="torn-key-preview-status warning">
      Only a public key is required.
    </small>
  );
}

function filterFeaturesForPreview(
  features: TornKeyPoolFeature[],
  keyPool: MyTornKeyPoolResponse | null,
  preview: TornKeyPreviewMetadata | null,
): TornKeyPoolFeature[] {
  if (!preview) return features;
  return filterFeaturesForKey(features, keyPool?.features ?? [], preview);
}

function filterFeaturesForKey(
  features: TornKeyPoolFeature[],
  options: MyTornKeyPoolResponse["features"],
  key: Pick<TornKeyMetadata, "access_level" | "access_type" | "faction_access">,
): TornKeyPoolFeature[] {
  const featureOptions = new Map(options.map((feature) => [feature.key, feature]));
  return features.filter((feature) => {
    const option = featureOptions.get(feature);
    return option ? keySupportsAccessRequirement(key, option.required_access) : true;
  });
}

function keySupportsAccessRequirement(
  key: Pick<TornKeyMetadata, "access_level" | "access_type" | "faction_access">,
  requiredAccess: MyTornKeyPoolResponse["features"][number]["required_access"],
): boolean {
  if (requiredAccess === "public") return hasPublicAccess(key);
  if (requiredAccess === "faction") return hasFactionAccess(key);
  return hasLimitedFactionAccess(key);
}

function hasPublicAccess(key: Pick<TornKeyMetadata, "access_level" | "access_type">): boolean {
  return isFullAccess(key.access_type) || Number(key.access_level ?? 0) >= 1;
}

function hasFactionAccess(key: Pick<TornKeyMetadata, "access_level" | "access_type" | "faction_access">): boolean {
  return isFullAccess(key.access_type) || key.faction_access;
}

function hasLimitedFactionAccess(key: Pick<TornKeyMetadata, "access_level" | "access_type" | "faction_access">): boolean {
  return isFullAccess(key.access_type) || (Number(key.access_level ?? 0) >= 3 && hasFactionAccess(key));
}

function isFullAccess(accessType: string | null): boolean {
  const normalized = accessType?.trim().toLowerCase() ?? "";
  return normalized === "full" || normalized === "full access";
}

function rateLimitFromInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Math.floor(Number(trimmed));
  return Number.isInteger(parsed) && parsed >= MIN_KEY_RATE_LIMIT && parsed <= MAX_KEY_RATE_LIMIT
    ? parsed
    : null;
}

function isRateLimitValid(value: string): boolean {
  return rateLimitFromInput(value) !== null;
}

function rateLimitInputValue(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  const parsed = Math.floor(Number(digits));
  if (!Number.isFinite(parsed)) return "";
  return String(Math.min(parsed, MAX_KEY_RATE_LIMIT));
}

function clampRateLimitInput(value: string): string {
  const parsed = Math.floor(Number(value.trim()));
  if (!Number.isFinite(parsed)) return String(DEFAULT_KEY_RATE_LIMIT);
  return String(Math.min(MAX_KEY_RATE_LIMIT, Math.max(MIN_KEY_RATE_LIMIT, parsed)));
}

function displayKeyLabel(poolKey: TornKeyMetadata): string {
  if (poolKey.label) return poolKey.label;
  const owner = poolKey.owner_name || String(poolKey.owner_torn_user_id ?? "TORN");
  return `${owner.replace(/\s+/g, "_")}_KEY`;
}

function formatUnix(value: number): string {
  return new Date(value * 1000).toLocaleString();
}
