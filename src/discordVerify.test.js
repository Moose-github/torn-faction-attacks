import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discordMentionsDatabase } from "../scripts/discord-mentions-test-database.mjs";
import { verificationDraft } from "../shared/discordVerification";
import { handleVerifiedDiscordInteraction } from "./discordInteractions";
import { getVerificationConfig, saveVerificationConfig } from "./discordVerificationSettings";
import { fetchTrackedTornJson, fetchTrackedTornResponse } from "./external/torn";

vi.mock("./tornKeyPool", () => ({
  withTornKeyPool: (_env, options) => options.run({ key: "fixture", keySource: "test" }),
}));
vi.mock("./external/torn", () => ({ fetchTrackedTornJson: vi.fn(), fetchTrackedTornResponse: vi.fn() }));

const caller = "1168319686270795856";
const target = "1168319686270795857";
const roles = ["Verified", "Member", "Faction Cat", "Prospect", "Unrelated", "New role"].map((name, index) => ({
  id: String(200000 + index), name, position: index + 1,
}));
const defaults = {
  memberRoleId: "200001", rename: true, removeObsolete: true, stripNonMembers: false,
  positions: [{ position: "BadAss", roleIds: ["200002"] }, { position: "Prospect", roleIds: ["200003"] }],
  protectedRoleIds: [],
};
let db, changes, discordRoles, nickname, failRole, rateLimits;
function identity(id = caller, faction = { id: 8803, position: "BadAss" }) {
  return { profile: { id: 42, name: "Tester", faction_id: faction?.id ?? null },
    discord: { discord_id: id, user_id: 42 }, faction };
}
function save(settings = defaults, revision = 0) {
  return saveVerificationConfig(new Request("https://fixture.test/", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings, revision }),
  }), db.env);
}
async function verify(options = [], permissions = "0", guild = "111111") {
  const result = await handleVerifiedDiscordInteraction({
    type: 2, guild_id: guild, member: { user: { id: caller }, permissions }, data: { name: "verify", options },
  }, db.env);
  expect(result.data).toEqual({ content: expect.any(String), allowed_mentions: { parse: [] } });
  return result.data.content;
}

beforeEach(async () => {
  db = discordMentionsDatabase();
  db.sqlite.exec(readFileSync(new URL("../migrations/0212_create_discord_verification.sql", import.meta.url), "utf8"));
  db.sqlite.exec(`ALTER TABLE home_faction_members ADD COLUMN faction_id INTEGER DEFAULT 8803;
    ALTER TABLE home_faction_members ADD COLUMN position TEXT;
    UPDATE home_faction_members SET position = CASE WHEN is_current THEN 'New position' ELSE 'Former' END;`);
  changes = [];
  discordRoles = new Set(["200004"]);
  nickname = null;
  failRole = null;
  rateLimits = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (url.endsWith("/roles")) return Response.json([...roles,
      { id: "300000", name: "Administrator", permissions: "8" }, { id: "300001", name: "Bot", managed: true }]);
    const [, id, role] = url.match(/members\/(\d+)(?:\/roles\/(\d+))?$/);
    if (!init.method) return Response.json({ user: { id }, roles: [...discordRoles], nick: nickname });
    changes.push([id, init.method, role ?? JSON.parse(init.body).nick]);
    if (rateLimits.length) return new Response(null, { status: 429, headers: { "Retry-After": rateLimits.shift() } });
    if (role === failRole) return new Response(null, { status: 403 });
    if (init.method === "PUT") discordRoles.add(role);
    if (init.method === "DELETE") discordRoles.delete(role);
    if (init.method === "PATCH") nickname = JSON.parse(init.body).nick;
    return new Response(null, { status: 204 });
  }));
  fetchTrackedTornResponse.mockReset().mockImplementation(async () => Response.json(identity()));
  expect((await save()).status).toBe(200);
});
afterEach(() => { db.sqlite.close(); vi.unstubAllGlobals(); });

describe("verification settings", () => {
  it("seeds all 19 positions once, preserves empty mappings and adds current positions", async () => {
    const config = await (await getVerificationConfig(db.env)).json();
    expect(config.rosterPositions).toEqual(["New position"]);
    const draft = verificationDraft({ ...config, settings: null }, roles.slice(1));
    expect(draft.settings.positions).toHaveLength(20);
    expect(draft.settings.positions.filter(row => row.roleIds.includes("200002"))).toHaveLength(4);
    expect(draft.unmatched).toContain("Safety Razor");
    expect(draft.unmatched).not.toContain("Verified");
    expect(draft.settings).not.toHaveProperty("verifiedRoleId");
    expect(verificationDraft({ ...config, settings: null }, [...roles, roles[1]]).settings.memberRoleId).toBe("");
    expect((await save({ ...defaults, positions: [{ position: "Prospect", roleIds: [] }] }, 1)).status).toBe(200);
    expect((await save(defaults, 1)).status).toBe(409);
    const refreshed = await (await getVerificationConfig(db.env)).json();
    expect(verificationDraft(refreshed, roles).settings.positions).toEqual([
      { position: "New position", roleIds: [] }, { position: "Prospect", roleIds: [] },
    ]);
  });
  it.each([
    ["by permission count", { wombat: 5, "forgot to shave": 5, badass: 0, prospect: 9, "co-leader": 1 },
      ["Leader", "Co-leader", "Prospect", "Forgot to Shave", "Wombat", "BadAss", "Retired"]],
    ["alphabetically without permissions", null,
      ["Leader", "Co-leader", "BadAss", "Forgot to Shave", "Prospect", "Retired", "Wombat"]],
  ])("lists leaders first, then positions %s", (_name, positionPermissions, expected) => {
    const settings = { ...defaults, positions: ["Wombat", "Retired", "Co-leader", "BadAss"].map(position => ({ position, roleIds: [] })) };
    const draft = verificationDraft({
      revision: 1, settings, rosterPositions: ["Prospect", "Leader", "Forgot to Shave"], positionPermissions,
    }, roles);
    expect(draft.settings.positions.map(row => row.position)).toEqual(expected);
  });
  it("fills in options missing from an older Worker's settings", () => {
    const { protectedRoleIds: _roles, stripNonMembers: _strip, ...settings } = defaults;
    expect(verificationDraft({ revision: 1, settings, rosterPositions: [] }, roles).settings)
      .toMatchObject({ stripNonMembers: false, protectedRoleIds: [] });
  });
  it("counts Torn permissions with the server key and still loads when Torn fails", async () => {
    db.env.TORN_API_KEY = "fixture-key";
    fetchTrackedTornJson.mockResolvedValueOnce({ positions: [
      { name: "HR Manager", is_default: false, abilities: ["Kick Members", "Money Giving"] },
      { name: "Recruit", is_default: true, abilities: [] }, { name: "Broken" },
    ] });
    expect((await (await getVerificationConfig(db.env)).json()).positionPermissions).toEqual({ "hr manager": 2, recruit: 0 });
    const [, url, init] = fetchTrackedTornJson.mock.calls.at(-1);
    expect(url).toBe("https://api.torn.com/v2/faction/positions");
    expect(init.headers.Authorization).toBe("ApiKey fixture-key");

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchTrackedTornJson.mockRejectedValueOnce(new Error("fixture-key"));
    const config = await (await getVerificationConfig(db.env)).json();
    expect(config).toMatchObject({ ok: true, settings: defaults, positionPermissions: null });
    expect(log.mock.calls.flat().join(" ")).not.toContain("fixture-key");
    log.mockRestore();
  });
  it.each(["111111", "200002", "300000", "300001", "999999"])("rejects invalid member role %s", async memberRoleId => {
    expect((await save({ ...defaults, memberRoleId }, 1)).status).toBe(400);
  });
});

describe("protected roles", () => {
  it.each([
    ["the member role", ["200001"]], ["an unknown role", ["999999"]],
    ["duplicates", ["200002", "200002"]], ["a non-list", "200002"],
  ])("rejects %s", async (_name, protectedRoleIds) => {
    expect((await save({ ...defaults, protectedRoleIds }, 1)).status).toBe(400);
  });
  it("keeps protected roles through position changes, leaving and later settings changes", async () => {
    await save({ ...defaults, protectedRoleIds: ["200002"] }, 1);
    expect(await verify()).toContain("Faction Cat");
    expect([...discordRoles]).toEqual(["200004", "200001", "200002"]);
    db.setNow(1900000031);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, { id: 8803, position: "Prospect" })));
    await verify();
    expect([...discordRoles]).toEqual(["200004", "200001", "200002", "200003"]);
    db.setNow(1900000062);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, null)));
    await verify();
    expect([...discordRoles]).toEqual(["200004", "200002"]);
    await save({ ...defaults, positions: [] }, 2);
    db.setNow(1900000093);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, null)));
    await verify();
    expect([...discordRoles]).toEqual(["200004", "200002"]);
  });
});

describe("stripping non-faction members", () => {
  const held = ["200001", "200002", "200003", "200004", "300000", "300001"];
  const strip = { ...defaults, removeObsolete: false, stripNonMembers: true, protectedRoleIds: ["200003"] };
  beforeEach(() => { discordRoles = new Set(held); });

  it.each([["no faction", null], ["another faction", { id: 9999, position: "BadAss" }]])(
    "removes every role except protected, Administrator and integration roles for %s", async (_name, faction) => {
      await save(strip, 1);
      fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, faction)));
      const content = await verify();
      expect([...discordRoles]).toEqual(["200003", "300000", "300001"]);
      expect(content).toContain("**Removed** · Member, Faction Cat, Unrelated");
      expect(content).not.toContain("Could not");
    });
  it("leaves other roles alone when switched off", async () => {
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, null)));
    await verify();
    expect([...discordRoles]).toEqual(["200004", "300000", "300001"]);
  });
  it("never strips faction members", async () => {
    await save(strip, 1);
    await verify();
    expect([...discordRoles]).toEqual(held);
  });
  it.each([
    ["an unlinked account", { error: { code: 6, error: "Incorrect ID" } }],
    ["missing faction details", { ...identity(), faction: undefined }],
    ["mismatched faction details", { ...identity(), faction: null }],
  ])("changes nothing for %s", async (_name, body) => {
    await save(strip, 1);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(body));
    await verify();
    expect(changes).toEqual([]);
  });
  it("rejects an invalid option", async () => {
    expect((await save({ ...defaults, stripNonMembers: "yes" }, 1)).status).toBe(400);
  });
});

describe("manual verification", () => {
  it("verifies once across concurrent attempts, renames and replaces only managed roles", async () => {
    discordRoles.add("200003");
    const replies = await Promise.all([verify(), verify()]);
    expect(replies.join(" ")).toContain("30 seconds");
    expect(fetchTrackedTornResponse).toHaveBeenCalledOnce();
    const url = fetchTrackedTornResponse.mock.calls[0][1];
    expect(url.searchParams.get("id")).toBe(caller);
    expect(url.searchParams.get("selections")).toBe("profile,discord,faction");
    expect(nickname).toBe("Tester [42]");
    expect([...discordRoles]).toEqual(["200004", "200001", "200002"]);
    db.setNow(1900000030);
    changes = [];
    expect(await verify()).toContain("successful");
    expect(changes).toEqual([]);
  });
  it("enforces server and administrator permissions and uses the selected identity", async () => {
    const option = [{ name: "user", type: 6, value: target }];
    expect(await verify(option)).toContain("administrators");
    expect(await verify([], "8", "999999")).toContain("faction Discord");
    expect(fetchTrackedTornResponse).not.toHaveBeenCalled();
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(target, null)));
    expect(await verify(option, "8")).toContain("successful");
    expect(changes).toEqual([[target, "PATCH", "Tester [42]"]]);
  });
  it("only changes a guest's nickname even with a legacy verified role setting", async () => {
    const { protectedRoleIds: _roles, stripNonMembers: _strip, ...legacy } = { ...defaults, verifiedRoleId: "200000" };
    db.sqlite.prepare("UPDATE discord_verification_settings SET settings_json = ?").run(JSON.stringify(legacy));
    expect((await (await getVerificationConfig(db.env)).json()).settings).toEqual(defaults);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, { id: 2, position: "BadAss" })));
    vi.mocked(fetch).mockClear();
    const reply = await verify();
    expect(reply).toContain("Tester [42]");
    expect(reply).not.toContain("Roles");
    expect(changes).toEqual([[caller, "PATCH", "Tester [42]"]]);
    expect(fetch.mock.calls.some(([url]) => url.endsWith("/roles"))).toBe(false);
    expect((await save(legacy, 1)).status).toBe(200);
    const row = db.sqlite.prepare("SELECT settings_json FROM discord_verification_settings").get();
    expect(JSON.parse(row.settings_json)).toEqual(defaults);
  });
  it("removes retired mappings after a change, including after a failed assignment", async () => {
    failRole = "200002";
    expect(await verify()).toContain("incomplete");
    failRole = null;
    db.setNow(1900000031);
    await verify();
    expect(discordRoles.has("200002")).toBe(true);
    await save({ ...defaults, positions: [{ position: "badass", roleIds: ["200003", "200005"] }] }, 1);
    db.setNow(1900000062);
    await verify();
    expect([...discordRoles]).toEqual(["200004", "200001", "200003", "200005"]);
    db.setNow(1900000093);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, { id: 2, position: "BadAss" })));
    await verify();
    expect([...discordRoles]).toEqual(["200004"]);
  });
  it("gives administrators instructions for the member they selected", async () => {
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json({ error: { code: 6 } }));
    expect(await verify([{ name: "user", type: 6, value: target }], "8")).toContain(`<@${target}> hasn’t linked`);
  });
  it("waits out a short Discord rate limit and retries the same change", async () => {
    rateLimits = ["0.01"];
    expect(await verify()).toContain("successful");
    expect(changes.map(change => change[2])).toEqual(["200001", "200001", "200002", "Tester [42]"]);
    expect([...discordRoles]).toEqual(["200004", "200001", "200002"]);
  });
  it.each([
    ["the delay exceeds the deadline", ["60"], 1],
    ["the retry is also limited", ["0.01", "0.01"], 2],
  ])("stops role updates without blaming permissions when %s", async (_name, limits, attempts) => {
    rateLimits = limits;
    const reply = await verify();
    expect(reply).toContain("incomplete");
    expect(reply).toContain("Discord is limiting role updates");
    expect(reply).not.toContain("permission");
    expect(changes.map(change => change[2])).toEqual([...Array(attempts).fill("200001"), "Tester [42]"]);
    db.setNow(1900000031);
    expect(await verify()).toContain("successful");
    expect([...discordRoles]).toEqual(["200004", "200001", "200002"]);
  });
  it("reports a nickname rate limit separately from nickname permissions", async () => {
    discordRoles = new Set(["200001", "200002"]);
    rateLimits = ["60"];
    const reply = await verify();
    expect(reply).toContain("Discord is limiting nickname updates");
    expect(reply).not.toContain("Manage Nicknames");
  });
  it("respects both toggles and gives an unmapped member only the member role", async () => {
    discordRoles.add("200002");
    await save({ ...defaults, rename: false, removeObsolete: false }, 1);
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(identity(caller, { id: 8803, position: "New" })));
    await verify();
    expect(changes).toEqual([[caller, "PUT", "200001"]]);
  });
  it.each([
    [{ error: { code: 6 } }, "https://discord.com/invite/TVstvww"],
    [{ error: { code: 9 } }, "Try /verify"],
    [identity(target), "Try /verify"],
    [{ ...identity(), faction: undefined }, "Try /verify"],
    [{ ...identity(), faction: null }, "Try /verify"],
  ])("leaves roles alone for unresolved identity or membership %j", async (data, message) => {
    discordRoles.add("200001");
    fetchTrackedTornResponse.mockResolvedValueOnce(Response.json(data));
    expect(await verify()).toContain(message);
    expect(changes).toEqual([]);
  });
});
