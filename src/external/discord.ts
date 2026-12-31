import type { DiscordInteraction, DiscordInteractionResponse } from "../discordInteractions";
import { assertExternalResponseOk, ExternalApiError, fetchExternal, readExternalJson } from "./http";

const DISCORD_API_BASE_URL = "https://discord.com/api/v10";

export async function finishDeferredReply(interaction: DiscordInteraction, response: DiscordInteractionResponse, command: string) {
  const { flags: _flags, ...data } = response.data ?? {};
  try {
    // Editing the original reply preserves whether it was deferred as public or private.
    const result = await fetchExternal(
      discordApiUrl(`/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`),
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
      { timeoutMs: 10_000 },
    );
    await assertExternalResponseOk(result, "Discord interaction");
  } catch (error) {
    // Transport errors can include the interaction token in the URL.
    console.error(`Unable to complete ${command} reply`, error instanceof ExternalApiError ? error.status : "transport error");
  }
}

/** Sends an extra reply to an interaction that has already been answered. */
export async function sendInteractionFollowUp(interaction: DiscordInteraction, response: DiscordInteractionResponse, command: string) {
  try {
    const result = await fetchExternal(
      discordApiUrl(`/webhooks/${interaction.application_id}/${interaction.token}`),
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(response.data) },
      { timeoutMs: 10_000 },
    );
    await assertExternalResponseOk(result, "Discord interaction");
  } catch (error) {
    // Transport errors can include the interaction token in the URL.
    console.error(`Unable to send ${command} follow-up`, error instanceof ExternalApiError ? error.status : "transport error");
  }
}

export async function postDiscordBotJsonAndRead<T>(
  botToken: string,
  path: string,
  body: unknown,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  const response = await fetchExternal(discordApiUrl(path), {
    method: "POST",
    headers: discordBotJsonHeaders(botToken),
    body: JSON.stringify(body),
  }, options);
  const data = await readExternalJson<T>(response);

  await assertExternalResponseOk(response, "Discord bot", data);
  return data;
}

export async function patchDiscordBotJson(
  botToken: string,
  path: string,
  body: unknown,
  options: { timeoutMs?: number } = {},
): Promise<void> {
  const response = await fetchExternal(discordApiUrl(path), {
    method: "PATCH",
    headers: discordBotJsonHeaders(botToken),
    body: JSON.stringify(body),
  }, options);

  await assertExternalResponseOk(response, "Discord bot");
}

export async function deleteDiscordBotMessage(
  botToken: string,
  channelId: string,
  messageId: string,
  options: { timeoutMs?: number } = {},
): Promise<void> {
  const response = await fetchExternal(discordApiUrl(`/channels/${channelId}/messages/${messageId}`), {
    method: "DELETE",
    headers: discordBotJsonHeaders(botToken),
  }, options);
  await assertExternalResponseOk(response, "Discord bot");
}

export async function postDiscordBotFormAndRead<T>(
  botToken: string,
  path: string,
  form: FormData,
): Promise<T> {
  const response = await fetchExternal(discordApiUrl(path), {
    method: "POST",
    headers: {
      Authorization: `Bot ${botToken}`,
    },
    body: form,
  });
  const data = await readExternalJson<T>(response);

  await assertExternalResponseOk(response, "Discord bot", data);
  return data;
}

function discordBotJsonHeaders(botToken: string): Record<string, string> {
  return {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  };
}

function discordApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${DISCORD_API_BASE_URL}${normalizedPath}`;
}
