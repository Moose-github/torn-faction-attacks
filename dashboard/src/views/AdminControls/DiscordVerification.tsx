import React from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import type { DiscordMentionRole } from "../../../../shared/discordAlertMentions";
import { verificationDraft, verificationRoleIds, type VerificationConfig, type VerificationSettings } from "../../../../shared/discordVerification";
import { getVerificationConfig, saveVerificationConfig } from "../../api/admin";
import type { useDiscordMentionSettings } from "./DiscordAlertMentionEditor";
import "./DiscordVerification.css";

type RolePickerProps = {
  label: string;
  roles: DiscordMentionRole[];
  ids: string[];
  single?: boolean;
  onChange: (ids: string[]) => void;
};

function RolePicker({ label, roles, ids, single, onChange }: RolePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const toggle = React.useRef<HTMLButtonElement>(null);
  const picker = React.useRef<HTMLDivElement>(null);
  const names = ids.map(id => roles.find(role => role.id === id)?.name);
  const options = roles.filter(role => role.name.toLowerCase().includes(search.trim().toLowerCase()) || role.id.includes(search.trim()));
  function close() {
    setOpen(false);
    setSearch("");
  }
  React.useEffect(() => {
    if (!open) return;
    // Clicking the label moves focus off the search box before the checkbox gets it.
    function outside(event: Event) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return <div className="verify-picker" ref={picker} onKeyDown={event => {
    if (event.key === "Escape") { close(); toggle.current?.focus(); }
  }}>
    <button type="button" ref={toggle} aria-label={`Choose roles for ${label}`} aria-expanded={open}
      onClick={() => open ? close() : setOpen(true)}>
      <span>{ids.length ? names.map((name, index) => name ? `@${name}` : `Unavailable (${ids[index]})`).join(", ") : "Unassigned"}</span>
      <ChevronDown size={15} aria-hidden />
    </button>
    {open && <div className="verify-options">
      <input autoFocus type="search" aria-label={`Search roles for ${label}`} placeholder="Search roles or IDs"
        value={search} onChange={event => setSearch(event.target.value)} />
      <div className="admin-mention-roles">
        {ids.filter(id => !roles.some(role => role.id === id)).map(id =>
          <label key={id}><input type="checkbox" checked onChange={() => onChange(ids.filter(item => item !== id))} />
            Unavailable ({id})
          </label>)}
        {options.map(role => {
          const selected = ids.includes(role.id);
          const duplicate = roles.some(other => other.id !== role.id && other.name === role.name);
          return <label key={role.id} title={role.id}>
            <input type={single ? "radio" : "checkbox"} checked={selected}
              disabled={!single && !selected && ids.length >= 20}
              onChange={() => {
                if (single) {
                  onChange([role.id]);
                  close();
                  toggle.current?.focus();
                } else {
                  onChange(selected ? ids.filter(id => id !== role.id) : [...ids, role.id]);
                }
              }} />
            @{role.name}{duplicate && ` (${role.id})`}
          </label>;
        })}
        {!options.length && <small>No matching roles</small>}
      </div>
    </div>}
  </div>;
}

export function DiscordVerification({ mentions }: { mentions: ReturnType<typeof useDiscordMentionSettings> }) {
  const [config, setConfig] = React.useState<VerificationConfig | null>(null);
  const [draft, setDraft] = React.useState<VerificationSettings | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");

  async function load() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setConfig(await getVerificationConfig());
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load verification settings.");
    } finally { setBusy(false); }
  }

  const roles = (mentions.data?.roles ?? []).filter(role => !role.unavailableForVerification);
  const roleError = mentions.error || mentions.data?.roles_error;
  const initial = config && verificationDraft(config, roles);
  const settings = draft ?? initial?.settings;
  const missing = settings && verificationRoleIds(settings).some(id => !roles.some(role => role.id === id));
  const duplicate = settings && settings.verifiedRoleId === settings.memberRoleId;
  const additional = roles.filter(role => role.id !== settings?.verifiedRoleId && role.id !== settings?.memberRoleId);
  const conflict = settings?.positions.some(row => row.roleIds.some(id => !additional.some(role => role.id === id)));

  function update(changes: Partial<VerificationSettings>) {
    if (!settings) return;
    setDraft({ ...settings, ...changes });
    setNotice("");
    setError("");
  }
  async function save() {
    if (!settings || !config || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await saveVerificationConfig(config.revision, settings);
      setConfig({ ...config, settings, revision: result.revision });
      setDraft(null);
      setNotice("Saved. Changes apply the next time someone runs /verify.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save verification settings.");
    } finally { setBusy(false); }
  }

  return <details className="panel admin-verification" onToggle={event => {
    if (event.currentTarget.open && !config && !busy) void load();
  }}>
    <summary>Verification <ChevronDown size={18} aria-hidden /></summary>
    <div className="verify-actions">
      <p>Run <code>/verify</code> to update your account. Discord administrators can use <code>/verify user</code> for another member.</p>
      <button className="admin-alert-route-test" type="button" disabled={busy || mentions.loading} onClick={() => void mentions.load()}>
        <RefreshCw size={13} aria-hidden /> {mentions.loading ? "Refreshing…" : "Refresh roles"}
      </button>
    </div>
    {roleError && <p className="admin-mention-error" role="alert">{roleError}</p>}
    {busy && !config && <p>Loading settings…</p>}
    {settings && config && <fieldset disabled={busy || mentions.loading || !!roleError}>
      <div className="verify-base">
        <div>Verified users<RolePicker label="verified users" roles={roles} single ids={[settings.verifiedRoleId].filter(Boolean)}
          onChange={ids => update({ verifiedRoleId: ids[0] ?? "" })} /></div>
        <div>Faction members<RolePicker label="faction members" roles={roles} single ids={[settings.memberRoleId].filter(Boolean)}
          onChange={ids => update({ memberRoleId: ids[0] ?? "" })} /></div>
      </div>
      <label><input type="checkbox" checked={settings.rename} onChange={event => update({ rename: event.target.checked })} />
        Rename users to Username [User_ID]</label>
      <label><input type="checkbox" checked={settings.removeObsolete} onChange={event => update({ removeObsolete: event.target.checked })} />
        Remove outdated verification roles when reverifying</label>
      {!config.revision && <p>Review and save these roles to enable verification.</p>}
      {!!initial?.unmatched.length && !draft && !mentions.loading && !roleError &&
        <p className="admin-mention-error">No unique role match for {initial.unmatched.join(", ")}. Choose roles manually.</p>}
      <table>
        <thead><tr><th>Torn position</th><th>Additional Discord roles</th></tr></thead>
        <tbody>{settings.positions.map(row => <tr key={row.position}>
          <th scope="row">{row.position}</th>
          <td><RolePicker label={row.position} roles={additional} ids={row.roleIds} onChange={roleIds => update({
            positions: settings.positions.map(item => item === row ? { ...row, roleIds } : item),
          })} /></td>
        </tr>)}</tbody>
      </table>
      {!roleError && !mentions.loading && (missing || duplicate || conflict) &&
        <p role="alert" className="admin-mention-error">Choose distinct base roles and clear unavailable or conflicting selections.</p>}
      <div className="verify-actions">
        <button type="button" className="admin-button primary" disabled={missing || duplicate || conflict || (!draft && !!config.revision)}
          onClick={() => void save()}>{busy ? "Saving…" : "Save changes"}</button>
        {notice && <span role="status">{notice}</span>}
      </div>
    </fieldset>}
    {error && <p className="admin-mention-error" role="alert">{error} <button type="button" className="admin-alert-route-test"
      onClick={() => void load()} disabled={busy}>Reload settings</button></p>}
  </details>;
}
