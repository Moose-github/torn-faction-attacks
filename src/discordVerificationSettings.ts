import { positionKey, verificationRoleIds, type VerificationSettings } from "../shared/discordVerification";
import { isRecord, readJsonObject } from "./backend/request";
import { HOME_FACTION_ID, TORN_FACTION_API_BASE_URL } from "./constants";
import { readGuildRoles } from "./discordMentionSettings";
import { ExternalApiError } from "./external/http";
import { fetchTrackedTornJson } from "./external/torn";
import type { Env } from "./types";
import { json } from "./utils";

// Older settings also have a role for every linked account, and lack the newer options.
function currentSettings({
  memberRoleId, rename, removeObsolete, stripNonMembers = false, positions, protectedRoleIds = [],
}: VerificationSettings): VerificationSettings {
  return { memberRoleId, rename, removeObsolete, stripNonMembers, positions, protectedRoleIds };
}

export async function readVerificationSettings(env: Env) {
  const row = await env.DB.prepare(`
    SELECT revision, settings_json FROM discord_verification_settings WHERE guild_id = ?
  `).bind(env.DISCORD_GUILD_ID).first<{ revision: number; settings_json: string }>();
  const settings = row ? currentSettings(JSON.parse(row.settings_json)) : null;
  return { revision: row?.revision ?? 0, settings };
}

// The order is cosmetic, so a Torn failure must not stop the settings from loading.
async function readPositionPermissions(env: Env): Promise<Record<string, number> | null> {
  try {
    // This endpoint requires the faction's server key, not a pooled player key.
    const key = (typeof env.TORN_API_KEY === "string" ? env.TORN_API_KEY : await env.TORN_API_KEY?.get())?.trim();
    if (!key) return null;
    const data = await fetchTrackedTornJson<unknown>(
      env,
      `${TORN_FACTION_API_BASE_URL}/positions`,
      { method: "GET", headers: { Accept: "application/json", Authorization: `ApiKey ${key}` } },
      { feature: "discord-verify-positions", keySource: "env:TORN_API_KEY", timeoutMs: 5000 },
    );
    if (!isRecord(data) || !Array.isArray(data.positions)) return null;
    return Object.fromEntries(data.positions.flatMap((entry: unknown) =>
      isRecord(entry) && typeof entry.name === "string" && Array.isArray(entry.abilities)
        ? [[positionKey(entry.name), entry.abilities.length]] : []));
  } catch (error) {
    console.error("Unable to read faction positions", error instanceof ExternalApiError ? error.status : "request error");
    return null;
  }
}

export async function getVerificationConfig(env: Env) {
  if (!env.DISCORD_GUILD_ID) return json({ ok: false, error: "Discord server is not configured." }, 503);
  const [config, roster, positionPermissions] = await Promise.all([
    readVerificationSettings(env),
    env.DB.prepare(`
      SELECT DISTINCT trim(position) AS position FROM home_faction_members
      WHERE faction_id = ? AND is_current = 1 AND trim(position) <> ''
    `).bind(HOME_FACTION_ID).all<{ position: string }>(),
    readPositionPermissions(env),
  ]);
  return json({ ok: true, ...config, rosterPositions: roster.results.map(row => row.position), positionPermissions });
}

function validRoleIds(value: unknown, memberRoleId: string) {
  return Array.isArray(value) && value.length <= 20 && new Set(value).size === value.length &&
    value.every(id => typeof id === "string" && id !== memberRoleId);
}

function validSettings(value: unknown): value is VerificationSettings {
  if (!isRecord(value) || typeof value.rename !== "boolean" || typeof value.removeObsolete !== "boolean" ||
      typeof (value.stripNonMembers ?? false) !== "boolean" ||
      typeof value.memberRoleId !== "string" || !Array.isArray(value.positions) ||
      value.positions.length > 500 || !validRoleIds(value.protectedRoleIds ?? [], value.memberRoleId)) return false;

  const seen = new Set<string>();
  for (const row of value.positions) {
    if (!isRecord(row) || typeof row.position !== "string" || !row.position.trim() || row.position.length > 100 ||
        !validRoleIds(row.roleIds, value.memberRoleId)) return false;
    const key = positionKey(row.position);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export async function saveVerificationConfig(request: Request, env: Env) {
  const { settings: submitted, revision } = await readJsonObject(request);
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || !validSettings(submitted)) {
    return json({ ok: false, error: "Choose a faction member role, and up to 20 different other roles per position or protected list." }, 400);
  }
  const settings = currentSettings(submitted);
  let allowed: Set<string>;
  try {
    const roles = await readGuildRoles(env);
    allowed = new Set(roles.filter(role => !role.unavailableForVerification).map(role => role.id));
  } catch {
    return json({ ok: false, error: "Unable to check Discord roles. Refresh roles and try again." }, 502);
  }
  if ([...verificationRoleIds(settings), ...settings.protectedRoleIds].some(id => !allowed.has(id))) {
    return json({ ok: false, error: "A role is unavailable for verification. Refresh roles and check the selections." }, 400);
  }

  const guild = env.DISCORD_GUILD_ID;
  const encoded = JSON.stringify(settings);
  const saved = revision === 0
    ? await env.DB.prepare(`INSERT INTO discord_verification_settings (guild_id, revision, settings_json)
        VALUES (?, 1, ?) ON CONFLICT DO NOTHING RETURNING revision`).bind(guild, encoded).first()
    : await env.DB.prepare(`UPDATE discord_verification_settings SET settings_json = ?, revision = revision + 1
        WHERE guild_id = ? AND revision = ? RETURNING revision`).bind(encoded, guild, revision).first();
  if (!saved) return json({ ok: false, error: "Another admin changed verification. Reload settings before saving." }, 409);
  return json({ ok: true, revision: revision + 1 });
}
