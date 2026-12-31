import type { Env } from "./types";
import { d1Changes } from "./utils";

const CLOSED_RETENTION_SECONDS = 30 * 24 * 60 * 60;

export type BankRequest = {
  id: number;
  discord_user_id: string;
  torn_user_id: number;
  member_name: string;
  amount: number;
  /** Balance when requested, or null when Torn could not confirm it. */
  balance: number | null;
  dm_requested: number;
  status: "open" | "claimed" | "cancelled" | "expired";
  deadline_at: number | null;
  created_at: number;
  closed_at: number | null;
  claimed_by_discord_id: string | null;
  channel_id: string;
  message_id: string | null;
};

/** Returns null when the member already has an open request. */
export async function createBankRequest(env: Env, request: {
  discordUserId: string; tornUserId: number; memberName: string; amount: number; balance: number | null;
  dmRequested: boolean; deadlineAt: number | null; createdAt: number; channelId: string;
}): Promise<BankRequest | null> {
  return env.DB.prepare(`INSERT INTO bank_requests
      (discord_user_id, torn_user_id, member_name, amount, balance, dm_requested, deadline_at, created_at, channel_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING *`)
    .bind(request.discordUserId, request.tornUserId, request.memberName, request.amount, request.balance,
      request.dmRequested ? 1 : 0, request.deadlineAt, request.createdAt, request.channelId)
    .first<BankRequest>();
}

export async function readOpenBankRequest(env: Env, tornUserId: number): Promise<BankRequest | null> {
  return env.DB.prepare("SELECT * FROM bank_requests WHERE torn_user_id = ? AND status = 'open'")
    .bind(tornUserId).first<BankRequest>();
}

export async function readBankRequest(env: Env, id: number): Promise<BankRequest | null> {
  return env.DB.prepare("SELECT * FROM bank_requests WHERE id = ?").bind(id).first<BankRequest>();
}

export async function saveBankRequestMessage(env: Env, id: number, messageId: string): Promise<void> {
  await env.DB.prepare("UPDATE bank_requests SET message_id = ? WHERE id = ?").bind(messageId, id).run();
}

// Each transition only applies to an open request, so simultaneous clicks have one winner.
export async function claimBankRequest(
  env: Env, id: number, bankerId: string, now: number, messageId: string | null,
): Promise<BankRequest | null> {
  return env.DB.prepare(`UPDATE bank_requests
    SET status = 'claimed', claimed_by_discord_id = ?, closed_at = ?, message_id = COALESCE(message_id, ?)
    WHERE id = ? AND status = 'open' AND (deadline_at IS NULL OR deadline_at > ?) RETURNING *`)
    .bind(bankerId, now, messageId, id, now).first<BankRequest>();
}

export async function cancelBankRequest(env: Env, id: number, discordUserId: string, now: number): Promise<BankRequest | null> {
  return env.DB.prepare(`UPDATE bank_requests SET status = 'cancelled', closed_at = ?
    WHERE id = ? AND discord_user_id = ? AND status = 'open' RETURNING *`)
    .bind(now, id, discordUserId).first<BankRequest>();
}

export async function expireBankRequest(env: Env, id: number, now: number): Promise<BankRequest | null> {
  return env.DB.prepare(`UPDATE bank_requests SET status = 'expired', closed_at = ?
    WHERE id = ? AND status = 'open' AND deadline_at <= ? RETURNING *`)
    .bind(now, id, now).first<BankRequest>();
}

export async function expireOverdueBankRequests(env: Env, now: number): Promise<BankRequest[]> {
  const { results } = await env.DB.prepare(`UPDATE bank_requests SET status = 'expired', closed_at = ?
    WHERE status = 'open' AND deadline_at <= ? RETURNING *`).bind(now, now).all<BankRequest>();
  return results;
}

export async function deleteOldBankRequests(env: Env, now: number): Promise<number> {
  return d1Changes(await env.DB.prepare("DELETE FROM bank_requests WHERE closed_at < ?")
    .bind(now - CLOSED_RETENTION_SECONDS).run());
}
