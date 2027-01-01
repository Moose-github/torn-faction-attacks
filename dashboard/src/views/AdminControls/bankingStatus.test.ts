import { describe, expect, it } from "vitest";
import { bankingStatus } from "./bankingStatus";

const setting = (enabled: boolean) => ({ key: "bank_request" as const, name: "Banking requests", enabled, configurable: true });

describe("banking status", () => {
  it.each([
    [setting(true), true, "ready"],
    [setting(true), false, "attention"],
    [setting(false), true, "off"],
    [setting(false), false, "off"],
  ] as const)("reports whether /withdraw would accept a request (%#)", (saved, hasChannel, state) => {
    expect(bankingStatus(saved, hasChannel, false).state).toBe(state);
  });

  it("never reports missing settings as on or off", () => {
    expect(bankingStatus(undefined, true, true)).toMatchObject({ state: "unknown", label: "Loading" });
    expect(bankingStatus(undefined, true, false)).toMatchObject({ state: "unknown", label: "Unavailable" });
  });
});
