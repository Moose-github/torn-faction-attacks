import type { DiscordAlertSetting } from "../../../../shared/discordAlertSettings";

export type BankingStatus = { state: "ready" | "attention" | "off" | "unknown"; label: string; message: string };

/** Mirrors the checks /withdraw makes before it accepts a request. */
export function bankingStatus(setting: DiscordAlertSetting | undefined, hasChannel: boolean, loading: boolean): BankingStatus {
  if (!setting) {
    return loading
      ? { state: "unknown", label: "Loading", message: "Loading banking settings…" }
      : { state: "unknown", label: "Unavailable", message: "Banking settings are unavailable." };
  }
  if (!setting.enabled) {
    return { state: "off", label: "Off", message: "Withdrawal requests are off. Members who use /withdraw are told so, and bankers can still claim requests already sent." };
  }
  if (!hasChannel) {
    return { state: "attention", label: "Needs a channel", message: "Withdrawal requests are refused until you choose the bankers' channel." };
  }
  return { state: "ready", label: "Accepting requests", message: "Members can ask for money with /withdraw." };
}
