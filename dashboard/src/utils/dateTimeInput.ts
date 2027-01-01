import { currentTimeZoneMode } from "../app/timeZone";

// datetime-local inputs carry no time zone of their own. Read and write them in the
// zone chosen in Settings, so a form always agrees with the times shown around it.

export function dateTimeInputValue(timestamp: number | null, includeSeconds = false): string {
  const date = new Date(timestamp === null ? NaN : timestamp * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const shifted = currentTimeZoneMode() === "utc"
    ? date
    : new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, includeSeconds ? 19 : 16);
}

/** Returns NaN for an empty or incomplete value. */
export function secondsFromDateTimeInput(value: string): number {
  return Math.floor(new Date(currentTimeZoneMode() === "utc" ? `${value}Z` : value).getTime() / 1000);
}

export function dateTimeInputZone(): string {
  return currentTimeZoneMode() === "utc" ? "TCT / UTC" : "your local time";
}
