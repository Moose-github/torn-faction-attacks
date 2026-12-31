import { isRecord } from "./backend/request";
import { HOME_FACTION_ID, TORN_FACTION_API_BASE_URL } from "./constants";
import { DISCORD_COMMAND_NAMES } from "./discordCommands";
import type { DiscordInteraction, DiscordInteractionResponse } from "./discordInteractions";
import { ExternalApiError } from "./external/http";
import { finishDeferredReply } from "./external/discord";
import { fetchTrackedTornJson } from "./external/torn";
import type { Env } from "./types";

const UNAVAILABLE_MESSAGE = "Your faction money balance is temporarily unavailable. Please try again shortly.";

export function isBalanceInteraction(interaction: DiscordInteraction): boolean {
  return interaction.type === 2 && interaction.data?.name === DISCORD_COMMAND_NAMES.balance;
}

export async function balanceResponse(interaction: DiscordInteraction, env: Env): Promise<DiscordInteractionResponse> {
  const userId = interaction.member?.user?.id;
  if (!env.DISCORD_GUILD_ID || interaction.guild_id !== env.DISCORD_GUILD_ID || !userId) {
    return privateReply("Use `/bal` in the faction Discord server.");
  }

  try {
    const member = await readBalanceMember(env, userId);
    if (!member) {
      return privateReply("Your Discord account could not be matched to a current faction member. Check your Torn Discord link and ask an admin to refresh member links if needed.");
    }
    const balance = await readMemberBalance(env, member.torn_user_id, "discord-balance");
    if (balance.status === "missing") {
      return privateReply("No current faction money balance was found for your linked Torn account.");
    }
    // Send only the caller's money; never forward the faction/member payload.
    return privateReply(balance.status === "ok" ? formatMoney(balance.money) : UNAVAILABLE_MESSAGE);
  } catch (error) {
    logBalanceFailure(error);
    return privateReply(UNAVAILABLE_MESSAGE);
  }
}

/** Resolves only the signed interaction's caller, never a supplied player ID. */
export async function readBalanceMember(env: Env, discordUserId: string): Promise<{ torn_user_id: number; name: string } | null> {
  const { results: members } = await env.DB.prepare(`
    SELECT links.torn_user_id, members.name
    FROM discord_member_links links
    JOIN home_faction_members members ON members.member_id = links.torn_user_id
    WHERE links.discord_user_id = ? AND members.is_current = 1 AND members.faction_id = ?
    LIMIT 2
  `).bind(discordUserId, HOME_FACTION_ID).all<{ torn_user_id: number; name: string }>();
  return members?.length === 1 ? members[0] : null;
}

export async function readMemberBalance(
  env: Env, tornUserId: number, feature: string,
): Promise<{ status: "ok"; money: number } | { status: "missing" | "unavailable" }> {
  try {
    // This endpoint requires the faction's server key, not a pooled player key.
    const key = (typeof env.TORN_API_KEY === "string" ? env.TORN_API_KEY : await env.TORN_API_KEY?.get())?.trim();
    if (!key) return { status: "unavailable" };

    const data = await fetchTrackedTornJson<unknown>(
      env,
      `${TORN_FACTION_API_BASE_URL}/balance?cat=current`,
      { method: "GET", headers: { Accept: "application/json", Authorization: `ApiKey ${key}` } },
      { feature, keySource: "env:TORN_API_KEY", timeoutMs: 10_000 },
    );
    if (!isRecord(data) || !isRecord(data.balance) || !Array.isArray(data.balance.members)) return { status: "unavailable" };

    const balances = data.balance.members.filter((entry: unknown) => isRecord(entry) && entry.id === tornUserId);
    if (balances.length === 0) return { status: "missing" };
    const money: unknown = balances[0].money;
    if (balances.length !== 1 || typeof money !== "number" || !Number.isSafeInteger(money)) return { status: "unavailable" };
    return { status: "ok", money };
  } catch (error) {
    logBalanceFailure(error);
    return { status: "unavailable" };
  }
}

export function formatMoney(amount: number): string {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function logBalanceFailure(error: unknown): void {
  // Upstream errors can contain private response data. Log only their status.
  console.error("Discord balance lookup failed", error instanceof ExternalApiError ? error.status : "request error");
}

export async function completeDeferredBalanceInteraction(interaction: DiscordInteraction, env: Env): Promise<void> {
  const response = await balanceResponse(interaction, env);
  await finishDeferredReply(interaction, response, "balance");
}

function privateReply(content: string): DiscordInteractionResponse {
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } };
}
