import { afterEach, describe, expect, it } from "vitest";
import { persistTimeZoneMode } from "../app/timeZone";
import { dateTimeInputValue, dateTimeInputZone, secondsFromDateTimeInput } from "./dateTimeInput";

const AT = Date.UTC(2026, 6, 1, 12, 30, 15) / 1000;
const originalZone = process.env.TZ;

describe("date and time inputs", () => {
  afterEach(() => {
    persistTimeZoneMode("local");
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it("uses UTC when the dashboard is set to UTC, whatever the browser's zone", () => {
    process.env.TZ = "America/New_York";
    persistTimeZoneMode("utc");
    expect(dateTimeInputValue(AT)).toBe("2026-07-01T12:30");
    expect(dateTimeInputValue(AT, true)).toBe("2026-07-01T12:30:15");
    expect(secondsFromDateTimeInput("2026-07-01T12:30:15")).toBe(AT);
    expect(dateTimeInputZone()).toBe("TCT / UTC");
  });

  it("uses the browser's zone when the dashboard is set to local time", () => {
    process.env.TZ = "America/New_York";
    persistTimeZoneMode("local");
    expect(dateTimeInputValue(AT, true)).toBe("2026-07-01T08:30:15");
    expect(secondsFromDateTimeInput("2026-07-01T08:30:15")).toBe(AT);
    expect(dateTimeInputZone()).toBe("your local time");
  });

  it("leaves missing or invalid times blank", () => {
    expect(dateTimeInputValue(null)).toBe("");
    expect(dateTimeInputValue(Number("12a"))).toBe("");
    expect(secondsFromDateTimeInput("")).toBeNaN();
  });
});
