import {
  cancelBankRequest, claimBankRequest, createBankRequest, deleteOldBankRequests, expireBankRequest,
  expireOverdueBankRequests, readBankRequest, readOpenBankRequest, saveBankRequestMessage, type BankRequest,
} from "./bankRequests";
import { formatMoney, readBalanceMember, readMemberBalance } from "./discordBalance";
import { sendDiscordDirectMessage } from "./discord";
import { DISCORD_ALERT_KEYS } from "./discordAlerts";
import { isDiscordAlertEnabled } from "./discordAlertSettings";
import { DISCORD_COMMAND_NAMES, DISCORD_COMPONENT_IDS, WITHDRAW_DEADLINE_MINUTES } from "./discordCommands";
import type { DiscordInteraction, DiscordInteractionResponse } from "./discordInteractions";
import { readDiscordAlertMentions } from "./discordMentions";
import { discordNotificationChannelTargetId, readConfiguredDiscordNotificationChannel } from "./discordNotificationChannels";
import { finishDeferredReply, patchDiscordBotJson, postDiscordBotJsonAndRead, sendInteractionFollowUp } from "./external/discord";
import { ExternalApiError } from "./external/http";
import type { Env } from "./types";
import { nowSeconds } from "./utils";

const UNAVAILABLE_MESSAGE = "Withdrawal requests are temporarily unavailable. Please try again shortly.";
const AMOUNT_HELP = "Enter an amount such as `16m`, `1.5b`, `500k`, `16,000,000` or `full`.";
// A bare "16" almost always means 16m, so ask instead of requesting $16.
const MINIMUM_TYPED_AMOUNT = 1_000;
const DISCORD_TIMEOUT_MS = 6_000;
const COLORS = { open: 0x2f80ed, claimed: 0x27ae60, cancelled: 0x828282, expired: 0x828282 } as const;
const AMOUNT_DIGITS = new Map([["k", 3], ["m", 6], ["mil", 6], ["million", 6], ["b", 9], ["bn", 9], ["bil", 9], ["billion", 9]]);

type Replied = {
  response: DiscordInteractionResponse;
  /** Slower Discord calls to finish after the interaction has been answered. */
  after?: () => Promise<void>;
};

/** Returns whole dollars, "full", or null when the text is not a clear amount. */
export function parseWithdrawAmount(value: unknown): number | "full" | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase().replace(/^\$\s*/, "");
  if (/^(full|all|full balance)$/.test(text)) return "full";
  // Commas may only group thousands: "1,5m" must not become 15 million.
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\s*([a-z]+)?$/.exec(text);
  if (!match) return null;
  const [, whole, fraction = "", suffix] = match;
  const digits = suffix ? AMOUNT_DIGITS.get(suffix) : 0;
  if (digits === undefined || fraction.length > digits) return null;
  const amount = Number(whole.replaceAll(",", "") + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function giveMoneyUrl(tornUserId: number, amount: number): string {
  return `https://www.torn.com/factions.php?step=your#/tab=controls&giveMoneyTo=${tornUserId}&money=${amount}`;
}

export function isWithdrawInteraction(interaction: DiscordInteraction): boolean {
  return interaction.type === 2 && interaction.data?.name === DISCORD_COMMAND_NAMES.withdraw;
}

export function isWithdrawComponent(interaction: DiscordInteraction): boolean {
  const id = interaction.data?.custom_id ?? "";
  return interaction.type === 3 &&
    (id.startsWith(DISCORD_COMPONENT_IDS.withdrawClaimPrefix) || id.startsWith(DISCORD_COMPONENT_IDS.withdrawCancelPrefix));
}

export async function completeDeferredWithdrawInteraction(interaction: DiscordInteraction, env: Env): Promise<void> {
  await finishDeferredReply(interaction, await withdrawResponse(interaction, env), "withdraw");
}

export async function withdrawResponse(interaction: DiscordInteraction, env: Env): Promise<DiscordInteractionResponse> {
  const userId = interaction.member?.user?.id;
  if (!env.DISCORD_GUILD_ID || interaction.guild_id !== env.DISCORD_GUILD_ID || !userId) {
    return privateReply("Use `/withdraw` in the faction Discord server.");
  }

  const option = (name: string) => interaction.data?.options?.find(item => item.name === name)?.value;
  const requested = parseWithdrawAmount(option("amount"));
  if (requested === null) return privateReply(AMOUNT_HELP);
  if (requested !== "full" && requested < MINIMUM_TYPED_AMOUNT) {
    return privateReply(`That would request only ${formatMoney(requested)}. Add \`k\`, \`m\` or \`b\` for thousands, millions or billions.`);
  }
  const minutes = option("deadline");
  if (minutes !== undefined && !WITHDRAW_DEADLINE_MINUTES.some(allowed => allowed === minutes)) {
    return privateReply("Choose one of the listed deadlines, or leave it out for no deadline.");
  }

  try {
    if (!await isDiscordAlertEnabled(env, DISCORD_ALERT_KEYS.bankRequest)) {
      return privateReply("Withdrawal requests are turned off right now.");
    }
    const route = await readConfiguredDiscordNotificationChannel(env, DISCORD_ALERT_KEYS.bankRequest);
    if (!route) return privateReply("Withdrawal requests are not set up yet. Ask an admin to choose the bankers' channel.");

    const member = await readBalanceMember(env, userId);
    if (!member) {
      return privateReply("Your Discord account could not be matched to a current faction member. Check your Torn Discord link and ask an admin to refresh member links if needed.");
    }

    const existing = await readOpenBankRequest(env, member.torn_user_id);
    if (existing) {
      if (!pastDeadline(existing)) return existingReply(existing);
      const expired = await expireBankRequest(env, existing.id, nowSeconds());
      if (expired) await refreshCard(env, expired);
    }

    const balance = await readMemberBalance(env, member.torn_user_id, "discord-withdraw");
    if (balance.status === "missing") {
      return privateReply("No current faction money balance was found for your linked Torn account.");
    }
    if (balance.status === "unavailable" && requested === "full") {
      return privateReply("Your balance can't be checked right now. Enter a specific amount, or try `full` again shortly.");
    }
    const money = balance.status === "ok" ? balance.money : null;
    if (money !== null && money <= 0) return privateReply(`You have no faction money to withdraw. Your balance is ${formatMoney(money)}.`);
    const amount = requested === "full" ? money! : requested;
    if (money !== null && amount > money) {
      return privateReply(`You asked for ${formatMoney(amount)}, but your balance is ${formatMoney(money)}.`);
    }

    const now = nowSeconds();
    const request = await createBankRequest(env, {
      discordUserId: userId, tornUserId: member.torn_user_id, memberName: member.name, amount, balance: money,
      dmRequested: option("dm") === true, deadlineAt: typeof minutes === "number" ? now + minutes * 60 : null,
      createdAt: now, channelId: discordNotificationChannelTargetId(route),
    });
    if (!request) {
      // The same member submitted twice at once; the other request won.
      const other = await readOpenBankRequest(env, member.torn_user_id);
      return other ? existingReply(other) : privateReply(UNAVAILABLE_MESSAGE);
    }

    if (!await postCard(env, request)) {
      // Close it, so a card that did arrive despite the error can't be claimed.
      await cancelBankRequest(env, request.id, userId, nowSeconds());
      return privateReply("Your request could not be sent to the bankers. Please try again shortly.");
    }
    return requestReply(request, `Your request for **${formatMoney(amount)}** was sent to the bankers.`);
  } catch (error) {
    logFailure("Discord withdrawal request failed", error);
    return privateReply(UNAVAILABLE_MESSAGE);
  }
}

export async function handleWithdrawComponent(interaction: DiscordInteraction, env: Env): Promise<Replied> {
  const userId = interaction.member?.user?.id;
  const customId = interaction.data?.custom_id ?? "";
  const claiming = customId.startsWith(DISCORD_COMPONENT_IDS.withdrawClaimPrefix);
  const prefix = claiming ? DISCORD_COMPONENT_IDS.withdrawClaimPrefix : DISCORD_COMPONENT_IDS.withdrawCancelPrefix;
  const id = Number(customId.slice(prefix.length));
  if (!env.DISCORD_GUILD_ID || interaction.guild_id !== env.DISCORD_GUILD_ID || !userId || !Number.isSafeInteger(id) || id <= 0) {
    return { response: privateReply("Use this button in the faction Discord server.") };
  }

  try {
    return claiming ? await claim(interaction, env, id, userId) : await cancel(env, id, userId);
  } catch (error) {
    logFailure("Discord withdrawal button failed", error);
    return { response: privateReply(UNAVAILABLE_MESSAGE) };
  }
}

async function claim(interaction: DiscordInteraction, env: Env, id: number, bankerId: string): Promise<Replied> {
  const claimed = await claimBankRequest(env, id, bankerId, nowSeconds(), interaction.message?.id ?? null);
  if (claimed) {
    return {
      response: { type: 7, data: { ...requestCard(claimed), allowed_mentions: { parse: [] } } },
      ...(claimed.dm_requested ? { after: () => notifyMember(interaction, env, claimed) } : {}),
    };
  }

  const current = await expireBankRequest(env, id, nowSeconds()) ?? await readBankRequest(env, id);
  if (!current) return { response: privateReply("This request no longer exists. Don't send the money.") };
  const reason = current.status === "claimed"
    ? current.claimed_by_discord_id === bankerId ? "You already claimed this request." : `<@${current.claimed_by_discord_id}> already claimed this request.`
    : current.status === "expired" ? "The deadline for this request has passed. Don't send the money."
      : "This request was cancelled. Don't send the money.";
  // Repair a card that still shows the button because an earlier edit failed.
  return { response: privateReply(reason), after: () => refreshCard(env, current) };
}

async function cancel(env: Env, id: number, userId: string): Promise<Replied> {
  const cancelled = await cancelBankRequest(env, id, userId, nowSeconds());
  if (cancelled) {
    return {
      response: updateReply(`Your request for **${formatMoney(cancelled.amount)}** was cancelled.`),
      after: () => refreshCard(env, cancelled),
    };
  }
  const current = await readBankRequest(env, id);
  if (!current || current.discord_user_id !== userId) return { response: updateReply("This request no longer exists.") };
  return { response: updateReply(current.status === "claimed"
    ? `<@${current.claimed_by_discord_id}> already claimed this request, so it can't be cancelled. Contact them directly.`
    : current.status === "expired" ? "This request already expired." : "This request was already cancelled.") };
}

async function notifyMember(interaction: DiscordInteraction, env: Env, request: BankRequest): Promise<void> {
  const bankerId = request.claimed_by_discord_id!;
  // A failed name lookup must not stop the DM.
  const banker = await readBalanceMember(env, bankerId).catch(error => {
    logFailure("Unable to look up a banker's Torn name", error);
    return null;
  });
  const bankerName = banker ? `${escapeMarkdown(banker.name)} [${banker.torn_user_id}]` : `<@${bankerId}>`;
  try {
    await sendDiscordDirectMessage(env, request.discord_user_id,
      `${bankerName} claimed your faction withdrawal request for **${formatMoney(request.amount)}**. The money is on its way.`,
      { nonce: `withdraw-claimed:${request.id}` });
  } catch (error) {
    logFailure("Unable to DM a withdrawal requester", error);
    await sendInteractionFollowUp(interaction, privateReply(
      `I couldn't DM <@${request.discord_user_id}>. Their DMs may be closed, so let them know yourself.`), "withdraw");
  }
}

/** Runs every 15 minutes. Claim checks the deadline itself, so a card is never claimable late. */
export async function maintainBankRequests(env: Env, now = nowSeconds()): Promise<number> {
  const expired = await expireOverdueBankRequests(env, now);
  for (const request of expired) await refreshCard(env, request);
  return expired.length + await deleteOldBankRequests(env, now);
}

function requestCard(request: BankRequest): NonNullable<DiscordInteractionResponse["data"]> {
  const payable = request.status === "open" || request.status === "claimed";
  const status = {
    open: "Waiting for a banker",
    claimed: `Claimed by <@${request.claimed_by_discord_id}> <t:${request.closed_at}:R>`,
    cancelled: "Cancelled by the member. Don't send.",
    expired: "Deadline passed. Don't send.",
  }[request.status];
  return {
    embeds: [{
      title: `Withdrawal request: ${escapeMarkdown(request.member_name)}`,
      color: COLORS[request.status],
      ...(payable ? { description: `[Give money](${giveMoneyUrl(request.torn_user_id, request.amount)})` } : {}),
      fields: [
        { name: "Member", value: `<@${request.discord_user_id}>`, inline: true },
        { name: "Amount", value: formatMoney(request.amount), inline: true },
        { name: "Balance", value: request.balance === null ? "Not verified" : formatMoney(request.balance), inline: true },
        { name: "Deadline", value: deadlineText(request), inline: true },
        { name: "DM requested", value: request.dm_requested ? "Yes" : "No", inline: true },
        { name: "Status", value: status, inline: false },
      ],
    }],
    components: request.status === "open" ? [{ type: 1, components: [{
      type: 2, style: 3, label: "Claim", custom_id: `${DISCORD_COMPONENT_IDS.withdrawClaimPrefix}${request.id}`,
    }] }] : [],
  };
}

async function postCard(env: Env, request: BankRequest): Promise<boolean> {
  const token = env.DISCORD_BOT_TOKEN?.trim();
  if (!token) return false;
  const mentions = await readDiscordAlertMentions(env, DISCORD_ALERT_KEYS.bankRequest);
  const { everyone, users = [], roles = [] } = mentions.allowedMentions ?? {};
  const payload = {
    content: mentions.messageSuffix, ...requestCard(request),
    allowed_mentions: { parse: everyone ? ["everyone"] : [], users, roles },
    // Discord returns the first message for a repeated nonce, so the retry can't ping twice.
    nonce: `withdraw:${request.id}`, enforce_nonce: true,
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const message = await postDiscordBotJsonAndRead<{ id?: string }>(token, `/channels/${request.channel_id}/messages`, payload, { timeoutMs: DISCORD_TIMEOUT_MS });
      if (message.id) {
        // The request is live now. Claim records the message ID too if this write fails.
        await saveBankRequestMessage(env, request.id, message.id)
          .catch(error => logFailure("Unable to save a withdrawal message ID", error));
        return true;
      }
    } catch (error) {
      logFailure("Unable to post a withdrawal request", error);
      if (error instanceof ExternalApiError && error.status !== null && error.status < 500) return false;
    }
  }
  return false;
}

async function refreshCard(env: Env, request: BankRequest): Promise<void> {
  const token = env.DISCORD_BOT_TOKEN?.trim();
  if (!token || !request.message_id) return;
  try {
    await patchDiscordBotJson(token, `/channels/${request.channel_id}/messages/${request.message_id}`,
      { ...requestCard(request), allowed_mentions: { parse: [] } }, { timeoutMs: DISCORD_TIMEOUT_MS });
  } catch (error) {
    logFailure("Unable to update a withdrawal card", error);
  }
}

function escapeMarkdown(name: string): string {
  return name.replace(/[\\`*_~|]/g, "\\$&");
}

function pastDeadline(request: BankRequest): boolean {
  return request.deadline_at !== null && request.deadline_at <= nowSeconds();
}

function deadlineText(request: BankRequest): string {
  return request.deadline_at === null ? "None" : `<t:${request.deadline_at}:t> (<t:${request.deadline_at}:R>)`;
}

function existingReply(request: BankRequest): DiscordInteractionResponse {
  return requestReply(request, `You already have an open request for **${formatMoney(request.amount)}**. Cancel it before making a new one.`);
}

function requestReply(request: BankRequest, message: string): DiscordInteractionResponse {
  const reply = privateReply(`${message}\nDeadline: ${deadlineText(request)}\nDM when claimed: ${request.dm_requested ? "Yes" : "No"}`);
  reply.data!.components = [{ type: 1, components: [{
    type: 2, style: 4, label: "Cancel request", custom_id: `${DISCORD_COMPONENT_IDS.withdrawCancelPrefix}${request.id}`,
  }] }];
  return reply;
}

function updateReply(content: string): DiscordInteractionResponse {
  return { type: 7, data: { content, components: [], allowed_mentions: { parse: [] } } };
}

function privateReply(content: string): DiscordInteractionResponse {
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } };
}

function logFailure(message: string, error: unknown): void {
  // Upstream errors can contain private response data. Log only their status.
  console.error(message, error instanceof ExternalApiError ? error.status : "request error");
}
