import type { AdminDiscordAlertSettingsResponse, DiscordAlertRouteSummary } from "../../api";
import { updateAdminDiscordAlert } from "../../api";
import { PanelHeader } from "../../components/Common";
import { DISCORD_ALERT_KEYS } from "../../../../shared/discordAlertCatalog";
import type { DiscordAlertSetting } from "../../../../shared/discordAlertSettings";
import { AdminLoadError } from "./adminActions";
import { bankingStatus } from "./bankingStatus";
import { DiscordAlertMentionEditor, type useDiscordMentionSettings } from "./DiscordAlertMentionEditor";
import { DiscordAlertRoute } from "./DiscordAlertRoute";
import { DiscordSubscriptionToggle, type useDiscordSubscriptionSettings } from "./DiscordSubscriptionToggle";
import "./DiscordBankingControls.css";

const LABEL = "Banking requests";

export function DiscordBankingControls({
  setting, route, loading, error, onRetry, mentions, subscriptions, isBusy, onSaved, runAdminAction,
}: {
  setting: DiscordAlertSetting | undefined;
  route: DiscordAlertRouteSummary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  mentions: ReturnType<typeof useDiscordMentionSettings>;
  subscriptions: ReturnType<typeof useDiscordSubscriptionSettings>;
  isBusy: string | null;
  onSaved: (response: AdminDiscordAlertSettingsResponse) => void;
  runAdminAction: (label: string, action: () => Promise<unknown>) => void;
}) {
  const status = bankingStatus(setting, route !== null, loading);
  const mentionsError = mentions.error || mentions.data?.roles_error;

  return <section className="panel admin-banking">
    <PanelHeader title="Banking" aside={status.label} />
    <p>Members use <code>/withdraw</code> to privately ask for money from their faction balance. Bankers claim each request in their own channel.</p>

    {error ? <AdminLoadError message={`Could not load the banking settings. ${error}`} busy={loading} onRetry={onRetry} /> : null}

    {setting ? <div className={`admin-banking-status is-${status.state}`}>
      <p role="status"><strong>{status.label}</strong><span>{status.message}</span></p>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={setting.enabled}
          disabled={!setting.configurable || isBusy !== null || loading}
          onChange={event => {
            const enabled = event.target.checked;
            runAdminAction(enabled ? "Turn on withdrawal requests" : "Turn off withdrawal requests", () =>
              updateAdminDiscordAlert(DISCORD_ALERT_KEYS.bankRequest, enabled).then(response => {
                onSaved(response);
                return response;
              }));
          }}
        />
        <span>Accept withdrawal requests</span>
      </label>
    </div> : error ? null : <p>{status.message}</p>}

    <div className="admin-banking-cards">
      {setting ? <section className="admin-banking-card" aria-labelledby="banking-channel-heading">
        <h3 id="banking-channel-heading">Bankers' channel</h3>
        <p>Anyone who can see this channel can claim requests, so limit its access to bankers.</p>
        <DiscordAlertRoute alertKey={DISCORD_ALERT_KEYS.bankRequest} label={LABEL} route={route} fallbackRoute={null}
          disabled={isBusy !== null || loading} isBusy={isBusy} onSaved={onSaved} runAdminAction={runAdminAction} />
      </section> : null}

      <section className="admin-banking-card" aria-labelledby="banking-mentions-heading">
        <h3 id="banking-mentions-heading">Who gets pinged</h3>
        <p>Choose the Banker role to notify when a request arrives. This does not control who can claim it.</p>
        <DiscordAlertMentionEditor alertKey={DISCORD_ALERT_KEYS.bankRequest} label={LABEL} controls={mentions} />
        {mentionsError ? <p role="alert" className="admin-mention-error">{mentionsError}</p> : null}
        <button type="button" className="admin-alert-route-test" disabled={mentions.loading} onClick={() => void mentions.load()}>
          {mentions.loading ? "Loading roles…" : "Refresh roles"}
        </button>
      </section>

      <section className="admin-banking-card" aria-labelledby="banking-personal-heading">
        <h3 id="banking-personal-heading">Personal pings</h3>
        <p>Let members choose to be pinged for every request, in Settings or with <code>/alerts manage</code>. This is open to all members, not only bankers.</p>
        <DiscordSubscriptionToggle alertKey={DISCORD_ALERT_KEYS.bankRequest} label={LABEL} controls={subscriptions} disabled={isBusy !== null} />
        {subscriptions.error ? <p role="alert" className="admin-mention-error admin-subscription-load-error">{subscriptions.error}
          <button type="button" className="admin-alert-route-test" disabled={subscriptions.loading || subscriptions.saving !== null} onClick={() => void subscriptions.load()}>Retry</button>
        </p> : null}
      </section>
    </div>

    <section className="admin-banking-card" aria-labelledby="banking-steps-heading">
      <h3 id="banking-steps-heading">How a request works</h3>
      <ol>
        <li>A member enters an amount, with an optional deadline and an optional DM when it is claimed.</li>
        <li>A card with their name, amount and balance appears in the bankers' channel.</li>
        <li>The first banker to press <strong>Claim</strong> sends the money in Torn. The bot never moves money, and a claim can't be undone.</li>
      </ol>
      <p>Each member can have one unclaimed request at a time, and can cancel it until it is claimed.</p>
    </section>
  </section>;
}
