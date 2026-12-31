import { positionKey, verificationRoleIds, type VerificationSettings } from "../shared/discordVerification";
import { isRecord } from "./backend/request";
import { HOME_FACTION_ID } from "./constants";
import { DISCORD_COMMAND_OPTION_TYPES } from "./discordCommands";
import type { DiscordInteraction, DiscordInteractionResponse } from "./discordInteractions";
import { readGuildRoles } from "./discordMentionSettings";
import { readVerificationSettings } from "./discordVerificationSettings";
import { assertExternalResponseOk, ExternalApiError, fetchExternal, fetchExternalJson, readExternalJson, throwIfUpstreamError } from "./external/http";
import { fetchTrackedTornResponse } from "./external/torn";
import { withTornKeyPool } from "./tornKeyPool";
import type { Env } from "./types";

const snowflake = /^\d{5,20}$/;
const timeout = { timeoutMs: 6000 };
const unavailable = "Could not confirm the Torn account and faction. Try /verify again shortly.";

function reply(content: string): DiscordInteractionResponse {
  return { type: 4, data: { content, allowed_mentions: { parse: [] } } };
}

function linkInstructions(target: string, self: boolean) {
  const invite = "https://discord.com/invite/TVstvww";
  return self
    ? `**Link your Torn account first**\nJoin [Torn’s official Discord server](${invite}) and verify there with George, the official Torn bot. Then come back here and run /verify again.`
    : `**<@${target}> hasn’t linked a Torn account**\nAsk them to join [Torn’s official Discord server](${invite}) and verify there with George, the official Torn bot. Then run /verify again.`;
}

async function lookupIdentity(env: Env, discordId: string) {
  const url = new URL("https://api.torn.com/v2/user");
  url.searchParams.set("id", discordId);
  url.searchParams.set("selections", "profile,discord,faction");
  const data = await withTornKeyPool(env, {
    feature: "misc_utilities",
    run: async ({ key, keySource }) => {
      const response = await fetchTrackedTornResponse(env, url, {
        headers: { Authorization: `ApiKey ${key}`, Accept: "application/json" },
      }, { feature: "discord-verify", keySource, ...timeout });
      const result = await readExternalJson(response);
      if (isRecord(result) && isRecord(result.error) && result.error.code === 6) return null;
      await assertExternalResponseOk(response, "Torn", result);
      throwIfUpstreamError(result, "Torn");
      return result;
    },
  });
  if (data === null) return null;
  if (!isRecord(data) || !isRecord(data.profile) || !isRecord(data.discord)) throw new Error("Missing identity");
  const { profile, discord, faction } = data;
  if (discord.discord_id !== discordId || discord.user_id !== profile.id ||
      typeof profile.id !== "number" || !Number.isSafeInteger(profile.id) || profile.id <= 0 ||
      typeof profile.name !== "string" || !profile.name.trim()) throw new Error("Invalid identity");

  // Missing or inconsistent faction data must never trigger membership changes.
  if (faction !== null && (!isRecord(faction) || typeof faction.id !== "number" ||
      !Number.isSafeInteger(faction.id) || faction.id <= 0 || typeof faction.position !== "string" ||
      !faction.position.trim())) throw new Error("Invalid faction");
  const factionId = faction?.id ?? 0;
  if (profile.faction_id !== undefined && (profile.faction_id ?? 0) !== factionId) throw new Error("Faction mismatch");
  return {
    nickname: `${profile.name.trim()} [${profile.id}]`,
    home: factionId === HOME_FACTION_ID,
    position: typeof faction?.position === "string" ? faction.position.trim() : "",
  };
}

type Identity = NonNullable<Awaited<ReturnType<typeof lookupIdentity>>>;
type Claim = { managed_roles_json: string; retry_at: number };

async function syncMember(env: Env, target: string, settings: VerificationSettings, identity: Identity, claim: Claim, deadline: number) {
  const url = `https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}/members/${target}`;
  const headers = { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` };
  const member = await fetchExternalJson<{ user: { id: string; bot?: boolean }; roles: string[]; nick?: string }>(
    "Discord", url, { headers }, timeout,
  );
  if (member.user?.id !== target || member.user.bot || !Array.isArray(member.roles)) {
    return "Choose a human member of this Discord server.";
  }
  const desired = new Set<string>();
  if (identity.home) {
    desired.add(settings.memberRoleId);
    const mapping = settings.positions.find(row => positionKey(row.position) === positionKey(identity.position));
    for (const id of mapping?.roleIds ?? []) desired.add(id);
  }

  const current = new Set(member.roles);
  const previous: string[] = JSON.parse(claim.managed_roles_json);
  const managed = new Set([...verificationRoleIds(settings), ...previous]);
  const protectedRoles = new Set(settings.protectedRoleIds);
  const failures: string[] = [];
  const removed: string[] = [];
  const failedRoles: string[] = [];
  const retained = new Set([...managed].filter(id => current.has(id)));
  const add = [...desired].filter(id => !current.has(id));
  const strip = settings.stripNonMembers && !identity.home;
  const outdated = strip || settings.removeObsolete ? [...retained] : [];
  const roles = identity.home || strip || outdated.length ? await readGuildRoles(env) : [];
  const available = new Map(roles.filter(role => !role.unavailableForVerification).map(role => [role.id, role.name]));
  // Integration and Administrator roles can't be protected on the dashboard, so stripping leaves them alone.
  const others = strip ? [...current].filter(id => available.has(id)) : [];
  const remove = [...new Set([...outdated, ...others])].filter(id => !desired.has(id) && !protectedRoles.has(id));
  const roleName = (id: string) => available.get(id) ?? id;

  // Leave time for the reply and stop issuing mutations before the claim expires.
  function mutationTimeout() {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Verification timed out");
    return { timeoutMs: Math.min(timeout.timeoutMs, remaining) };
  }

  // Wait out one rate limit when Discord's delay fits before the deadline.
  async function mutate(endpoint: string, init: RequestInit) {
    let response = await fetchExternal(endpoint, init, mutationTimeout());
    const wait = response.status === 429 ? Number(response.headers.get("Retry-After")) * 1000 : 0;
    if (wait > 0 && Date.now() + wait < deadline) {
      await new Promise(resolve => setTimeout(resolve, wait));
      response = await fetchExternal(endpoint, init, mutationTimeout());
    }
    await assertExternalResponseOk(response, "Discord");
  }
  const rateLimited = (error: unknown) => error instanceof ExternalApiError && error.status === 429;

  // Remember roles across mapping edits and interrupted Discord requests. Re-read
  // Discord on every retry and use individual role endpoints to protect other roles.
  // Protected roles are left out so a later settings change can't remove them by history.
  let recorded = claim.managed_roles_json;
  const remember = async (ids: string[]) => {
    const next = JSON.stringify(ids.filter(id => !protectedRoles.has(id)).sort());
    if (next === recorded) return;
    const saved = await env.DB.prepare(`UPDATE discord_verification_members SET managed_roles_json = ?
      WHERE guild_id = ? AND discord_user_id = ? AND retry_at = ? RETURNING retry_at`)
      .bind(next, env.DISCORD_GUILD_ID, target, claim.retry_at).first();
    if (!saved) throw new Error("Verification claim expired");
    recorded = next;
  };
  if (add.length) await remember([...retained, ...add]);
  for (const id of [...remove, ...add]) {
    if (Date.now() >= deadline) {
      failures.push("Discord took too long. Run /verify again to finish updating roles.");
      break;
    }
    const adding = desired.has(id);
    try {
      if (!available.has(id)) throw new Error("Unavailable role");
      await mutate(`${url}/roles/${id}`, { method: adding ? "PUT" : "DELETE", headers });
      if (adding) retained.add(id);
      else {
        retained.delete(id);
        removed.push(roleName(id));
      }
    } catch (error) {
      if (rateLimited(error)) {
        failures.push("Discord is limiting role updates. Wait 30 seconds, then run /verify again to finish.");
        break;
      }
      failedRoles.push(`${adding ? "add" : "remove"} ${roleName(id)}`);
    }
  }
  if (failedRoles.length) failures.push(`Could not ${failedRoles.join(", ")}. Check the role settings and Manage Roles permission.`);
  await remember([...retained]);

  if (settings.rename && member.nick !== identity.nickname) {
    try {
      await mutate(url, {
        method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ nick: identity.nickname }),
      });
    } catch (error) {
      failures.push(rateLimited(error)
        ? "Discord is limiting nickname updates. Wait 30 seconds, then run /verify again to finish."
        : "Could not update the nickname. Check Manage Nicknames and the bot’s role hierarchy.");
    }
  }

  const assigned = [...desired].filter(id => retained.has(id)).map(roleName);
  const lines = [
    failures.length ? "**Torn identity confirmed · Discord update incomplete**" : "**Verification successful**",
    `<@${target}> · **${identity.nickname}**`,
  ];
  if (identity.home) lines.push(`**Faction position** · ${identity.position}`);
  if (assigned.length) lines.push(`**Roles** · ${assigned.join(", ")}`);
  if (removed.length) lines.push(`**Removed** · ${removed.join(", ")}`);
  return [...lines, ...failures].join("\n").slice(0, 2000);
}

export async function verifyResponse(interaction: DiscordInteraction, env: Env): Promise<DiscordInteractionResponse> {
  const guild = env.DISCORD_GUILD_ID;
  const caller = interaction.member?.user?.id;
  if (!guild || interaction.guild_id !== guild || !caller || !snowflake.test(caller)) {
    return reply("Use /verify in the faction Discord server.");
  }
  const options = interaction.data?.options ?? [];
  let target = caller;
  if (options.length) {
    const permissions = interaction.member?.permissions ?? "";
    if (!/^\d+$/.test(permissions) || (BigInt(permissions) & 8n) === 0n) {
      return reply("Only Discord administrators can use the user option. Run /verify without a user to verify yourself.");
    }
    const [option] = options;
    if (options.length !== 1 || option?.name !== "user" || option.type !== DISCORD_COMMAND_OPTION_TYPES.user ||
        typeof option.value !== "string" || !snowflake.test(option.value)) return reply("Choose a valid Discord user.");
    target = option.value;
  }

  try {
    const { settings } = await readVerificationSettings(env);
    if (!settings || !env.DISCORD_BOT_TOKEN) return reply("An admin needs to set up Verification on the dashboard under Admin → Discord.");
    // A single atomic claim covers both self-service and admin requests for this member.
    const deadline = Date.now() + 23_000;
    const claim = await env.DB.prepare(`
      INSERT INTO discord_verification_members (guild_id, discord_user_id, retry_at)
      VALUES (?, ?, unixepoch() + 30)
      ON CONFLICT(guild_id, discord_user_id) DO UPDATE SET retry_at = excluded.retry_at
      WHERE retry_at <= unixepoch() RETURNING managed_roles_json, retry_at
    `).bind(guild, target).first<Claim>();
    if (!claim) return reply("Please wait 30 seconds between verifications for this member.");

    const identity = await lookupIdentity(env, target);
    if (!identity) {
      return reply(linkInstructions(target, target === caller));
    }
    try {
      if (Date.now() >= deadline) return reply(unavailable);
      return reply(await syncMember(env, target, settings, identity, claim, deadline));
    } catch {
      return reply("Torn identity confirmed. Could not finish the Discord update. Check server membership and bot access, then retry.");
    }
  } catch {
    return reply(unavailable);
  }
}
