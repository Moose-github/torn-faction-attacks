import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  lookupTornPlayer: vi.fn(),
}));

vi.mock("./playerLookup", () => ({
  lookupTornPlayer: mocks.lookupTornPlayer,
}));

import {
  handleDiscordInteractions,
  handleVerifiedDiscordInteraction,
  verifyDiscordRequestSignature,
} from "./discordInteractions";
import { DISCORD_COMPONENT_IDS, discordApplicationCommands } from "./discordCommands";
import { DISCORD_ALERT_KEYS } from "./discordAlerts";
import type { Env, WarRow } from "./types";

describe("Discord interactions", () => {
  it("registers bot and alert slash commands", () => {
    expect(discordApplicationCommands().map((command) => command.name)).toEqual(["bal", "verify", "war", "chain-watch", "bot", "alerts", "lookup"]);
    expect(discordApplicationCommands().find(command => command.name === "verify"))
      .toMatchObject({ dm_permission: false, options: [{ name: "user", type: 6, required: false }] });
    expect(discordApplicationCommands().find((command) => command.name === "bal"))
      .toEqual({ name: "bal", description: "Privately show your faction money balance", dm_permission: false });
    expect(discordApplicationCommands().find((command) => command.name === "war"))
      .toMatchObject({ dm_permission: false, options: [{ type: 1, name: "me" }] });
    expect(discordApplicationCommands().find((command) => command.name === "alerts")?.options?.map((option) => option.name))
      .toEqual(["list", "manage"]);
    expect(discordApplicationCommands().find((command) => command.name === "alert-channels"))
      .toBeUndefined();
    expect(discordApplicationCommands().find((command) => command.name === "lookup")?.options?.[0])
      .toMatchObject({
        name: "player_id",
        type: 4,
        required: true,
        min_value: 1,
      });
  });

  it("defers /verify privately and rejects a non-admin target before any lookup", async () => {
    const signed = await signedDiscordRequest({
      type: 2, guild_id: "111111", application_id: "app", token: "token",
      member: { user: { id: "222222" }, permissions: "0" },
      data: { name: "verify", options: [{ name: "user", type: 6, value: "333333" }] },
    });
    const tasks: Promise<unknown>[] = [];
    const reply = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    try {
      const response = await handleDiscordInteractions(signed.request, {
        DISCORD_PUBLIC_KEY: signed.publicKeyHex, DISCORD_GUILD_ID: "111111",
      } as Env, { waitUntil: (task: Promise<unknown>) => tasks.push(task) } as unknown as ExecutionContext);
      expect(await response?.json()).toEqual({ type: 5, data: { flags: 64 } });
      await Promise.all(tasks);
      expect(reply).toHaveBeenCalledOnce();
      expect(reply).toHaveBeenCalledWith("https://discord.com/api/v10/webhooks/app/token/messages/@original",
        expect.objectContaining({ method: "PATCH", body: expect.stringContaining("Only Discord administrators") }));
    } finally {
      reply.mockRestore();
    }
  });

  it("verifies valid Ed25519 request signatures", async () => {
    const signed = await signedDiscordRequest({ type: 1 });

    await expect(verifyDiscordRequestSignature(
      signed.request,
      signed.bodyText,
      signed.publicKeyHex,
    )).resolves.toBe(true);
  });

  it("rejects invalid request signatures", async () => {
    const signed = await signedDiscordRequest({ type: 1 });
    const request = new Request("https://worker.test/api/discord/interactions", {
      method: "POST",
      headers: signed.request.headers,
      body: JSON.stringify({ type: 2 }),
    });

    await expect(verifyDiscordRequestSignature(request, "{\"type\":2}", signed.publicKeyHex)).resolves.toBe(false);
  });

  it("responds to Discord PING interactions", async () => {
    const signed = await signedDiscordRequest({ type: 1 });
    const response = await handleDiscordInteractions(signed.request, {
      DISCORD_PUBLIC_KEY: signed.publicKeyHex,
    } as Env);

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ type: 1 });
  });

  it("responds to watch autocomplete immediately without deferring or querying the database", async () => {
    const signed = await signedDiscordRequest({
      type: 4, application_id: "application", token: "autocomplete-token", guild_id: "guild",
      member: { user: { id: "111" }, permissions: "0" },
      data: { name: "chain-watch", options: [{ type: 1, name: "create", options: [{ type: 3, name: "start", value: "", focused: true }] }] },
    });
    const waitUntil = vi.fn();
    const prepare = vi.fn(() => { throw new Error("Autocomplete must not query D1"); });
    const response = await handleDiscordInteractions(signed.request, {
      DISCORD_PUBLIC_KEY: signed.publicKeyHex, DISCORD_GUILD_ID: "guild", DB: { prepare },
    } as unknown as Env, { waitUntil } as unknown as ExecutionContext);
    const body = await response?.json() as { type: number; data: { choices: unknown[] } };
    expect(body.type).toBe(8);
    expect(body.data.choices).toHaveLength(24);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("returns 401 when the interaction signature is invalid", async () => {
    const signed = await signedDiscordRequest({ type: 1 });
    const request = new Request("https://worker.test/api/discord/interactions", {
      method: "POST",
      headers: {
        "X-Signature-Ed25519": signed.request.headers.get("X-Signature-Ed25519") ?? "",
        "X-Signature-Timestamp": signed.request.headers.get("X-Signature-Timestamp") ?? "",
      },
      body: JSON.stringify({ type: 2 }),
    });

    const response = await handleDiscordInteractions(request, {
      DISCORD_PUBLIC_KEY: signed.publicKeyHex,
    } as Env);

    expect(response?.status).toBe(401);
  });

  it("returns a Discord-safe response when verified routing fails", async () => {
    const signed = await signedDiscordRequest({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.warCurrent,
      },
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const response = await handleDiscordInteractions(signed.request, {
        DISCORD_PUBLIC_KEY: signed.publicKeyHex,
        DB: {
          prepare() {
            throw new Error("D1 unavailable");
          },
        },
      } as unknown as Env);
      const body = await response?.json();

      expect(response?.status).toBe(200);
      expect(body).toEqual({
        type: 4,
        data: {
          content: "Discord bot is temporarily unavailable. Please try again shortly.",
          flags: 64,
          allowed_mentions: { parse: [] },
        },
      });
      expect(errorSpy).toHaveBeenCalledWith("Discord interaction failed", expect.objectContaining({
        command: null,
        custom_id: DISCORD_COMPONENT_IDS.warCurrent,
        error: "D1 unavailable",
      }));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("shows ephemeral bot help", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "bot",
        options: [
          {
            type: 1,
            name: "help",
          },
        ],
      },
    }, fakeDiscordEnv());

    expect(response.type).toBe(4);
    expect(response.data?.flags).toBe(64);
    expect(response.data?.embeds?.[0]?.title).toBe("Butt Dashboard Bot");
    expect(response.data?.embeds?.[0]?.description).toContain("`/alerts list`");
    expect(response.data?.embeds?.[0]?.description).toContain("`/alerts manage`");
    expect(response.data?.embeds?.[0]?.description).toContain("`/lookup player_id`");
    expect(response.data?.embeds?.[0]?.description).toContain("`/war me`");
    expect(response.data?.embeds?.[0]?.description).toContain("`/bal`");
    expect(response.data?.embeds?.[0]?.description).not.toContain("`/alerts subscribe`");
    expect(response.data?.embeds?.[0]?.description).not.toContain("`/alerts unsubscribe`");
  });

  it("looks up a Torn player from Discord", async () => {
    mocks.lookupTornPlayer.mockResolvedValue({
      profile: {
        id: 123,
        name: "Alice",
        level: 75,
        rank: "Absolute beginner",
        title: "Pilot",
        age: 3000,
        factionId: 8803,
        factionName: "Buttgrass",
        propertyName: "Private Island",
        spouseName: "Bob",
        spouseId: 3_242_334,
        daysMarried: 789,
        awards: 250,
        statusState: "Okay",
        statusDescription: "Okay",
        lastActionStatus: "Online",
        lastActionTimestamp: 1_800_000_000,
      },
      job: {
        companyType: "Fitness Center",
        companyRating: 10,
        companyId: 987,
      },
      battleStats: {
        bspBattlestats: 9_876_543_210,
        bspSubscriptionExpired: false,
        ffBattlestats: 8_765_432_100,
      },
      currentStats: {},
      previousStats: {},
      averages: [
        { key: "xantaken", current: 130, previous: 70, delta: 60, periodDays: 30, averagePerDay: 2 },
        { key: "timeplayed", current: 3_600_000, previous: 3_340_800, delta: 259_200, periodDays: 30, averagePerDay: 8_640 },
        { key: "criminaloffenses", current: 12_300, previous: 12_000, delta: 300, periodDays: 30, averagePerDay: 10 },
        { key: "refills", current: 90, previous: 60, delta: 30, periodDays: 30, averagePerDay: 1 },
        { key: "traveltimes", current: 400, previous: 370, delta: 30, periodDays: 30, averagePerDay: 1 },
        { key: "attackswon", current: 500, previous: 410, delta: 90, periodDays: 30, averagePerDay: 3 },
        { key: "activestreak", current: 45, previous: null, delta: null, periodDays: null, averagePerDay: null },
        { key: "bestactivestreak", current: 120, previous: null, delta: null, periodDays: null, averagePerDay: null },
        { key: "networth", current: 2_000_000, previous: null, delta: null, periodDays: null, averagePerDay: null },
      ],
      windowDays: 30,
      currentTimestamp: 1_800_000_000,
      previousTimestamp: 1_797_408_000,
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "lookup",
        options: [
          { type: 4, name: "player_id", value: 123 },
        ],
      },
    }, fakeDiscordEnv());

    expect(mocks.lookupTornPlayer).toHaveBeenCalledWith(expect.anything(), 123);
    expect(response.type).toBe(4);
    expect(response.data?.flags).toBeUndefined();
    expect(response.data?.embeds?.[0]?.title).toBeUndefined();
    expect(response.data?.embeds?.[0]?.description?.startsWith("**Alice [123] lvl 75**\nAbsolute beginner Pilot")).toBe(true);
    expect(response.data?.embeds?.[0]?.description).toContain("Absolute beginner Pilot");
    expect(response.data?.embeds?.[0]?.description).toContain("Age: 3,000");
    expect(response.data?.embeds?.[0]?.description).toContain("BSP Stats: 9,876,543,210");
    expect(response.data?.embeds?.[0]?.description).not.toContain("Estimated from spies");
    expect(response.data?.embeds?.[0]?.description).toContain("FF Stats: 8,765,432,100");
    expect(response.data?.embeds?.[0]?.description).toContain("Job: 10* Fitness Center");
    expect(response.data?.embeds?.[0]?.description).toContain("Faction: 8803");
    expect(response.data?.embeds?.[0]?.description).toContain("Property: Private Island");
    expect(response.data?.embeds?.[0]?.description).toContain("Spouse: Bob[3242334] 789 days");
    expect(response.data?.embeds?.[0]?.description).toContain("Awards: 250");
    expect(response.data?.embeds?.[0]?.description).toContain("ActivityStreak: 45(current) - 120(best)");
    expect(response.data?.embeds?.[0]?.description).toContain("Networth: $2,000,000");
    expect(response.data?.embeds?.[0]?.description).toContain("Battle Stats:");
    expect(response.data?.embeds?.[0]?.description).toContain("Personal Stats:");
    expect(response.data?.embeds?.[0]?.description).toContain("Xanax/day: 2 (60 over 30 days)");
    expect(response.data?.embeds?.[0]?.description).toContain("Time Played/day: 2.4h (72h over 30 days)");
    expect(response.data?.embeds?.[0]?.description).toContain("Offenses/day: 10 (300 over 30 days)");
    expect(response.data?.embeds?.[0]?.description?.indexOf("Age: 3,000"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Job: 10* Fitness Center") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("Job: 10* Fitness Center"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Faction: 8803") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("Networth: $2,000,000"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Battle Stats:") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("Battle Stats:"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("BSP Stats: 9,876,543,210") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("BSP Stats: 9,876,543,210"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("FF Stats: 8,765,432,100") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("FF Stats: 8,765,432,100"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Personal Stats:") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("ActivityStreak: 45(current) - 120(best)"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Personal Stats:") ?? 0);
    expect(response.data?.embeds?.[0]?.description?.indexOf("Networth: $2,000,000"))
      .toBeLessThan(response.data?.embeds?.[0]?.description?.indexOf("Personal Stats:") ?? 0);
  });

  it("shows no faction when a looked up Torn player has a null faction ID", async () => {
    mocks.lookupTornPlayer.mockResolvedValue({
      profile: {
        id: 4_099_656,
        name: "Kagomay34",
        level: 100,
        rank: "Absolute beginner",
        title: "Pilot",
        age: 3000,
        factionId: null,
        factionName: null,
        propertyName: "Private Island",
        spouseName: null,
        spouseId: null,
        daysMarried: null,
        awards: 250,
        statusState: null,
        statusDescription: null,
        lastActionStatus: null,
        lastActionTimestamp: null,
      },
      job: {
        companyType: null,
        companyRating: null,
        companyId: null,
      },
      battleStats: {
        bspBattlestats: null,
        bspSubscriptionExpired: false,
        ffBattlestats: null,
      },
      currentStats: {},
      previousStats: {},
      averages: [],
      windowDays: 30,
      currentTimestamp: 1_800_000_000,
      previousTimestamp: 1_797_408_000,
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "lookup",
        options: [
          { type: 4, name: "player_id", value: 4_099_656 },
        ],
      },
    }, fakeDiscordEnv());

    expect(response.data?.embeds?.[0]?.description).toContain("**Kagomay34 [4099656] lvl 100**");
    expect(response.data?.embeds?.[0]?.description).toContain("Faction: None");
  });

  it("does not expose internal returned-period wording for missing personal stat history", async () => {
    mocks.lookupTornPlayer.mockResolvedValue({
      profile: {
        id: 4_099_656,
        name: "Kagomay34",
        level: 100,
        rank: "Absolute beginner",
        title: "Pilot",
        age: 3000,
        factionId: null,
        factionName: null,
        propertyName: "Private Island",
        spouseName: null,
        spouseId: null,
        daysMarried: null,
        awards: 250,
        statusState: null,
        statusDescription: null,
        lastActionStatus: null,
        lastActionTimestamp: null,
      },
      job: {
        companyType: null,
        companyRating: null,
        companyId: null,
      },
      battleStats: {
        bspBattlestats: null,
        bspSubscriptionExpired: false,
        ffBattlestats: null,
      },
      currentStats: {},
      previousStats: {},
      averages: [
        { key: "traveltimes", current: 106, previous: null, delta: null, periodDays: null, averagePerDay: null },
      ],
      windowDays: 30,
      currentTimestamp: 1_800_000_000,
      previousTimestamp: 1_797_408_000,
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "lookup",
        options: [
          { type: 4, name: "player_id", value: 4_099_656 },
        ],
      },
    }, fakeDiscordEnv());

    expect(response.data?.embeds?.[0]?.description).toContain("Travel Times/day: Unknown (106 current)");
    expect(response.data?.embeds?.[0]?.description).not.toContain("returned period Unknown");
  });

  it("shows a friendly BSP subscription expired message", async () => {
    mocks.lookupTornPlayer.mockResolvedValue({
      profile: {
        id: 4_099_656,
        name: "Kagomay34",
        level: 100,
        rank: "Absolute beginner",
        title: "Pilot",
        age: 3000,
        factionId: null,
        factionName: null,
        propertyName: "Private Island",
        spouseName: null,
        spouseId: null,
        daysMarried: null,
        awards: 250,
        statusState: null,
        statusDescription: null,
        lastActionStatus: null,
        lastActionTimestamp: null,
      },
      job: {
        companyType: null,
        companyRating: null,
        companyId: null,
      },
      battleStats: {
        bspBattlestats: null,
        bspSubscriptionExpired: true,
        ffBattlestats: null,
      },
      currentStats: {},
      previousStats: {},
      averages: [],
      windowDays: 30,
      currentTimestamp: 1_800_000_000,
      previousTimestamp: 1_797_408_000,
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "lookup",
        options: [
          { type: 4, name: "player_id", value: 4_099_656 },
        ],
      },
    }, fakeDiscordEnv());

    expect(response.data?.embeds?.[0]?.description).toContain("BSP Stats: Moose's subscription expired");
  });

  it("does not route the removed war slash command", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      data: {
        name: "war",
        options: [{ type: 1, name: "current" }],
      },
    }, fakeDiscordEnv());

    expect(response.data?.content).toBe("I do not know that command yet.");
  });

  it("formats member leaderboards with linked Discord mentions", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.warMembersRespect,
      },
    }, fakeDiscordEnv());

    expect(response.type).toBe(7);
    expect(response.data?.allowed_mentions).toEqual({ parse: [] });
    expect(response.data?.embeds?.[0]?.description).toContain("<@111111111111111111>");
    expect(response.data?.embeds?.[0]?.description).toContain("Bob");
  });

  it("bounds member leaderboard embed descriptions", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.warMembersRespect,
      },
    }, fakeDiscordEnv({
      members: Array.from({ length: 20 }, (_, index) => ({
        member_id: index + 1,
        member_name: `Member ${index + 1} ${"LongName".repeat(80)}`,
        discord_user_id: null,
        attacks_vs_enemy_total: 10,
        attacks_vs_enemy_successful: 8,
        respect_gained: 55,
        defends_total: 0,
        defends_won: 0,
        outside_hits: 0,
      })),
    }));

    const description = response.data?.embeds?.[0]?.description ?? "";
    expect(description.length).toBeLessThanOrEqual(3900);
    expect(description).toMatch(/\n\.\.\.$/);
  });

  it("formats the Discord travel tracker with routes and abroad returns", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.travelCurrent,
      },
    }, fakeDiscordEnv());

    expect(response.type).toBe(7);
    expect(response.data?.embeds?.[0]?.title).toBe("test-war travel tracker");
    expect(response.data?.embeds?.[0]?.description).toContain("**Traveling (1)**");
    expect(response.data?.embeds?.[0]?.description).toContain("**Member** | **Route** | **Departure** | **Travel time** | **Arrival** | **Travel type**");
    expect(response.data?.embeds?.[0]?.description).toContain("Torn -> Mexico");
    expect(response.data?.embeds?.[0]?.description).toContain("<t:1799999820:t> | 13m | <t:1800000600:t> (<t:1800000600:R>) | WLT benefit");
    expect(response.data?.embeds?.[0]?.description).toContain("**Currently abroad (1)**");
    expect(response.data?.embeds?.[0]?.description).toContain("**Member** | **Location** | **Outbound type** | **Travel time**");
    expect(response.data?.embeds?.[0]?.description).toContain("[Abroad](https://www.torn.com/profiles.php?XID=4) | Canada | Business Class | 12m");
  });

  it("bounds travel tracker embed descriptions", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.travelCurrent,
      },
    }, fakeDiscordEnv({
      travelers: Array.from({ length: 20 }, (_, index) => ({
        member_id: index + 100,
        name: `Traveler ${index + 1} ${"LongName".repeat(60)}`,
        status_state: "Traveling",
        status_description: `Traveling to ${"Destination".repeat(50)}`,
        plane_image_type: "private_jet",
        travel_origin: "Torn",
        travel_destination: `Destination ${index + 1} ${"VeryLong".repeat(50)}`,
        travel_started_after: 1_799_999_820,
        travel_started_before: 1_799_999_820,
        estimated_arrival_at: 1_800_000_600,
        estimated_arrival_earliest: 1_800_000_600,
        estimated_arrival_latest: 1_800_000_600,
        travel_trip_destination: `Destination ${index + 1}`,
        travel_trip_type: "WLT benefit",
        travel_trip_inferred_at: null,
      })),
    }));

    const description = response.data?.embeds?.[0]?.description ?? "";
    expect(description.length).toBeLessThanOrEqual(3900);
    expect(description).toMatch(/\n\.\.\.$/);
  });

  it("uses the manual travel target when the latest war has ended", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.travelCurrent,
      },
    }, fakeDiscordEnv({
      war: { status: "ended" },
      manualTarget: { faction_id: 456, faction_name: "Manual Faction" },
    }));

    expect(response.type).toBe(7);
    expect(response.data?.embeds?.[0]?.title).toBe("Manual Faction travel tracker");
    expect(response.data?.embeds?.[0]?.description).toContain("Torn -> Mexico");
    expect(response.data?.components).toEqual([]);
  });

  it("splits war buttons into valid Discord action rows", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      data: {
        custom_id: DISCORD_COMPONENT_IDS.warCurrent,
      },
    }, fakeDiscordEnv());

    expect(response.type).toBe(7);
    expect(response.data?.components).toHaveLength(2);
    expect(response.data?.components?.[0]?.components).toHaveLength(5);
    expect(response.data?.components?.[1]?.components).toHaveLength(1);
  });

  it("lists alert subscriptions for the linked Discord user", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      member: { user: { id: "222222222222222222" } },
      data: {
        name: "alerts",
        options: [
          {
            type: 1,
            name: "list",
          },
        ],
      },
    }, fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
      subscriptions: { [DISCORD_ALERT_KEYS.enemyPush]: true },
    }));

    expect(response.type).toBe(4);
    expect(response.data?.flags).toBe(64);
    expect(response.data?.embeds?.[0]?.title).toBe("Available alert subscriptions");
    expect(response.data?.embeds?.[0]?.description).toContain("`/alerts manage`");
    expect(response.data?.embeds?.[0]?.description).not.toContain("`/alerts subscribe`");
    expect(response.data?.embeds?.[0]?.description).not.toContain("`/alerts unsubscribe`");
    expect(response.data?.embeds?.[0]?.description).toContain("[Dashboard settings](https://buttgrass.pages.dev/settings)");
    expect(response.data?.embeds?.[0]?.fields?.some((field) =>
      field.name === "Enemy push - subscribed"
    )).toBe(true);
    expect(response.data?.embeds?.[0]?.fields?.some((field) =>
      field.name === "Chain watch critical - not subscribed"
    )).toBe(true);
    expect(JSON.stringify(response.data?.embeds)).not.toContain(DISCORD_ALERT_KEYS.enemyPush);
  });

  it("shows combined alert list guidance for unknown alert subcommands", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      member: { user: { id: "222222222222222222" } },
      data: {
        name: "alerts",
        options: [
          {
            type: 1,
            name: "unknown",
          },
        ],
      },
    }, fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
    }));

    expect(response.data?.content).toBe("Use `/alerts list` or `/alerts manage`.");
    expect(response.data?.content).not.toContain("subscribed");
  });

  it("shows alert subscriptions in a manage dropdown", async () => {
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      member: { user: { id: "222222222222222222" } },
      data: {
        name: "alerts",
        options: [
          {
            type: 1,
            name: "manage",
          },
        ],
      },
    }, fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
      subscriptions: { [DISCORD_ALERT_KEYS.enemyPush]: true },
    }));

    const select = response.data?.components?.[0]?.components?.[0];
    expect(response.type).toBe(4);
    expect(response.data?.flags).toBe(64);
    expect(response.data?.embeds?.[0]?.title).toBe("Manage alert subscriptions");
    expect(select).toMatchObject({
      type: 3,
      custom_id: DISCORD_COMPONENT_IDS.alertsManageSelect,
      min_values: 0,
    });
    expect(selectOptionDefault(select, DISCORD_ALERT_KEYS.enemyPush))
      .toBe(true);
    expect(response.data?.components?.[1]?.components).toEqual([
      expect.objectContaining({
        label: "Clear",
        custom_id: DISCORD_COMPONENT_IDS.alertsManageClear,
      }),
      expect.objectContaining({
        label: "Submit",
        custom_id: expect.stringMatching(new RegExp(`^${DISCORD_COMPONENT_IDS.alertsManageSubmitPrefix}`)),
      }),
    ]);
  });

  it("updates pending alert subscriptions from the manage dropdown", async () => {
    const env = fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
      subscriptions: {
        [DISCORD_ALERT_KEYS.enemyPush]: true,
        [DISCORD_ALERT_KEYS.chainWatchCritical]: false,
      },
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      member: { user: { id: "222222222222222222" } },
      data: {
        custom_id: DISCORD_COMPONENT_IDS.alertsManageSelect,
        values: [DISCORD_ALERT_KEYS.chainWatchCritical],
      },
    }, env);

    const select = response.data?.components?.[0]?.components?.[0];
    expect(response.type).toBe(7);
    expect(response.data?.embeds?.[0]?.title).toBe("Manage alert subscriptions");
    expect(response.data?.embeds?.[0]?.description).toBe("Review your changes, then press Submit to save them.");
    expect(env.upserts).toEqual([]);
    expect(selectOptionDefault(select, DISCORD_ALERT_KEYS.enemyPush))
      .toBe(false);
    expect(selectOptionDefault(select, DISCORD_ALERT_KEYS.chainWatchCritical))
      .toBe(true);
  });

  it("clears pending alert subscriptions from the manage controls", async () => {
    const env = fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
      subscriptions: {
        [DISCORD_ALERT_KEYS.enemyPush]: true,
        [DISCORD_ALERT_KEYS.chainWatchCritical]: true,
      },
    });

    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      member: { user: { id: "222222222222222222" } },
      data: {
        custom_id: DISCORD_COMPONENT_IDS.alertsManageClear,
      },
    }, env);

    const select = response.data?.components?.[0]?.components?.[0];
    expect(response.type).toBe(7);
    expect(response.data?.embeds?.[0]?.description).toBe("All alerts are cleared in this pending selection. Press Submit to save.");
    expect(env.upserts).toEqual([]);
    expect(selectOptionDefault(select, DISCORD_ALERT_KEYS.enemyPush)).toBe(false);
    expect(selectOptionDefault(select, DISCORD_ALERT_KEYS.chainWatchCritical)).toBe(false);
  });

  it("submits alert subscriptions from the manage controls", async () => {
    const env = fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
      subscriptions: {
        [DISCORD_ALERT_KEYS.enemyPush]: true,
        [DISCORD_ALERT_KEYS.chainWatchCritical]: false,
      },
    });

    const pendingResponse = await handleVerifiedDiscordInteraction({
      type: 3,
      member: { user: { id: "222222222222222222" } },
      data: {
        custom_id: DISCORD_COMPONENT_IDS.alertsManageSelect,
        values: [DISCORD_ALERT_KEYS.chainWatchCritical],
      },
    }, env);
    const submitCustomId = componentCustomId(pendingResponse.data?.components?.[1]?.components?.[1]);

    const response = await handleVerifiedDiscordInteraction({
      type: 3,
      member: { user: { id: "222222222222222222" } },
      data: {
        custom_id: submitCustomId,
      },
    }, env);

    expect(response.type).toBe(7);
    expect(response.data?.embeds?.[0]?.description).toBe("Saved your alert subscriptions.");
    expect(response.data?.components).toEqual([]);
    expect(env.upserts).toContainEqual([99, DISCORD_ALERT_KEYS.enemyPush, 0]);
    expect(env.upserts).toContainEqual([99, DISCORD_ALERT_KEYS.chainWatchCritical, 1]);
  });

  it("does not update alerts from the removed subscribe command", async () => {
    const env = fakeDiscordEnv({
      discordLink: { torn_user_id: 99, discord_user_id: "222222222222222222" },
    });
    const response = await handleVerifiedDiscordInteraction({
      type: 2,
      member: { user: { id: "222222222222222222" } },
      data: {
        name: "alerts",
        options: [
          {
            type: 1,
            name: "subscribe",
            options: [
              { type: 3, name: "alert", value: DISCORD_ALERT_KEYS.enemyPush },
            ],
          },
        ],
      },
    }, env);

    expect(response.data?.content).toBe("Use `/alerts list` or `/alerts manage`.");
    expect(env.upserts).toEqual([]);
  });

});

function selectOptionDefault(
  component: unknown,
  value: string,
): boolean | undefined {
  const options = (component as {
    options?: Array<{ value: string; default?: boolean }>;
  } | undefined)?.options ?? [];
  return options.find((option) => option.value === value)?.default;
}

function componentCustomId(component: unknown): string {
  const customId = (component as { custom_id?: string } | undefined)?.custom_id;
  expect(customId).toBeTypeOf("string");
  return customId ?? "";
}

async function signedDiscordRequest(payload: unknown): Promise<{
  request: Request;
  bodyText: string;
  publicKeyHex: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey) as ArrayBuffer);
  const bodyText = JSON.stringify(payload);
  const timestamp = "1800000000";
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "Ed25519" },
    keyPair.privateKey,
    new TextEncoder().encode(`${timestamp}${bodyText}`),
  ));

  return {
    bodyText,
    publicKeyHex: bytesToHex(publicKey),
    request: new Request("https://worker.test/api/discord/interactions", {
      method: "POST",
      headers: {
        "X-Signature-Ed25519": bytesToHex(signature),
        "X-Signature-Timestamp": timestamp,
      },
      body: bodyText,
    }),
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fakeDiscordEnv(options: {
  war?: Partial<WarRow>;
  manualTarget?: { faction_id: number; faction_name: string | null; enabled?: number } | null;
  discordLink?: { torn_user_id: number; discord_user_id: string };
  subscriptions?: Record<string, boolean>;
  members?: Array<{
    member_id: number;
    member_name: string | null;
    discord_user_id: string | null;
    attacks_vs_enemy_total: number;
    attacks_vs_enemy_successful: number;
    respect_gained: number;
    defends_total: number;
    defends_won: number;
    outside_hits: number;
  }>;
  travelers?: Array<{
    member_id: number;
    name: string;
    status_state: string | null;
    status_description: string | null;
    plane_image_type: string | null;
    travel_origin: string | null;
    travel_destination: string | null;
    travel_started_after: number | null;
    travel_started_before: number | null;
    estimated_arrival_at: number | null;
    estimated_arrival_earliest: number | null;
    estimated_arrival_latest: number | null;
    travel_trip_destination: string | null;
    travel_trip_type: string | null;
    travel_trip_inferred_at: number | null;
  }>;
} = {}): Env & {
  upserts: Array<[number, string, number]>;
} {
  const war = {
    id: 10,
    name: "test-war",
    status: "active",
    practical_start_time: 1_800_000_000,
    practical_finish_time: null,
    official_start_time: null,
    official_end_time: null,
    enemy_faction_id: 123,
    war_type: "real",
    torn_war_id: 456,
    faction_respect_limit: null,
    member_respect_limit: null,
    winner_faction_id: null,
    torn_report_fetched_at: null,
    official_home_score: 10,
    official_home_attacks: 5,
    official_enemy_score: 4,
    official_enemy_attacks: 2,
    enemy_scouting_auto_attempted_at: null,
    enemy_scouting_status_checked_at: null,
    finalized_at: null,
    attacks_vs_enemy_total: 20,
    attacks_from_enemy_total: 5,
    outside_hits: 1,
    total_respect_gain: 123.4,
    total_respect_lost: 12,
    unique_attackers: 2,
    first_attack_at: 1_800_000_010,
    last_attack_at: 1_800_000_120,
    summary_updated_at: 1_800_000_130,
  };
  Object.assign(war, options.war ?? {});
  const manualTarget = options.manualTarget ?? null;
  const discordLink = options.discordLink ?? null;
  const subscriptions = new Map(
    Object.entries(options.subscriptions ?? {}).map(([key, enabled]) => [key, enabled ? 1 : 0]),
  );
  const upserts: Array<[number, string, number]> = [];
  const members = options.members ?? [
    {
      member_id: 1,
      member_name: "Alice",
      discord_user_id: "111111111111111111",
      attacks_vs_enemy_total: 10,
      attacks_vs_enemy_successful: 8,
      respect_gained: 55,
      defends_total: 0,
      defends_won: 0,
      outside_hits: 0,
    },
    {
      member_id: 2,
      member_name: "Bob",
      discord_user_id: null,
      attacks_vs_enemy_total: 6,
      attacks_vs_enemy_successful: 4,
      respect_gained: 33,
      defends_total: 1,
      defends_won: 1,
      outside_hits: 0,
    },
  ];
  const travelers = options.travelers ?? [
    {
      member_id: 3,
      name: "Traveler",
      status_state: "Traveling",
      status_description: "Traveling to Mexico",
      plane_image_type: "private_jet",
      travel_origin: "Torn",
      travel_destination: "Mexico",
      travel_started_after: 1_799_999_820,
      travel_started_before: 1_799_999_820,
      estimated_arrival_at: 1_800_000_600,
      estimated_arrival_earliest: 1_800_000_600,
      estimated_arrival_latest: 1_800_000_600,
      travel_trip_destination: "Mexico",
      travel_trip_type: "WLT benefit",
      travel_trip_inferred_at: null,
    },
    {
      member_id: 4,
      name: "Abroad",
      status_state: "Abroad",
      status_description: "In Canada",
      plane_image_type: null,
      travel_origin: null,
      travel_destination: null,
      travel_started_after: null,
      travel_started_before: null,
      estimated_arrival_at: null,
      estimated_arrival_earliest: null,
      estimated_arrival_latest: null,
      travel_trip_destination: "Canada",
      travel_trip_type: "Business Class",
      travel_trip_inferred_at: null,
    },
  ];

  return {
    upserts,
    DASHBOARD_BASE_URL: "https://dashboard.test",
    DB: {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return statement(sql, values);
          },
          first() {
            if (sql.includes("FROM wars w")) {
              return Promise.resolve(war);
            }
            if (sql.includes("FROM discord_travel_tracker_target")) {
              return Promise.resolve(manualTarget && manualTarget.enabled !== 0 ? manualTarget : null);
            }
            return Promise.resolve(null);
          },
        };
      },
    },
  } as unknown as Env & {
    upserts: Array<[number, string, number]>;
  };

  function statement(sql: string, values: unknown[] = []) {
    return {
      first() {
        if (sql.includes("FROM wars w")) {
          return Promise.resolve(war);
        }
        if (sql.includes("FROM discord_travel_tracker_target")) {
          return Promise.resolve(manualTarget && manualTarget.enabled !== 0 ? manualTarget : null);
        }
        if (sql.includes("FROM discord_member_links") && sql.includes("discord_user_id = ?")) {
          return Promise.resolve(discordLink?.discord_user_id === values[0] ? discordLink : null);
        }
        if (sql.includes("FROM discord_member_links") && sql.includes("torn_user_id = ?")) {
          return Promise.resolve(discordLink?.torn_user_id === values[0] ? discordLink : null);
        }
        return Promise.resolve(null);
      },
      all() {
        if (sql.includes("FROM war_member_stats")) {
          return Promise.resolve({ results: members });
        }
        if (sql.includes("FROM enemy_faction_members")) {
          return Promise.resolve({ results: travelers });
        }
        if (sql.includes("FROM discord_member_alert_subscriptions")) {
          return Promise.resolve({
            results: Array.from(subscriptions, ([alert_key, enabled]) => ({ alert_key, enabled })),
          });
        }
        return Promise.resolve({ results: [] });
      },
      run() {
        const alertKey = String(values[1]);
        const enabled = Number(values[2]);
        upserts.push([Number(values[0]), alertKey, enabled]);
        subscriptions.set(alertKey, enabled);
        return Promise.resolve({ meta: { changes: 1 } });
      },
    };
  }
}
