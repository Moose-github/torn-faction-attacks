import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discordMentionsDatabase } from "../scripts/discord-mentions-test-database.mjs";
import { testAdminDiscordAlertRouteFromRequest } from "./discordAlertSettings";
import { handleDiscordInteractions } from "./discordInteractions";
import { giveMoneyUrl, handleWithdrawComponent, maintainBankRequests, parseWithdrawAmount, withdrawResponse } from "./discordWithdraw";

const NOW = 1_900_000_000;
const MEMBER = "100000000000000001";
const BANKER = "200000000000000001";
const OTHER_BANKER = "200000000000000002";
const BANK_CHANNEL = "555555";
const DEFAULT_CHANNEL = "444444";
const BANKER_ROLE = "777777";

let db;
let money;
let discordFails;
let calls;

const migration = name => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const rows = () => db.sqlite.prepare("SELECT * FROM bank_requests ORDER BY id").all();
const sent = (method, part) => calls.filter(call => call.method === method && call.url.includes(part));
const posts = () => sent("POST", `/channels/${BANK_CHANNEL}/messages`);
const edits = () => sent("PATCH", `/channels/${BANK_CHANNEL}/messages/`);
const text = data => data.embeds[0].description;
const labels = data => data.components.flatMap(row => row.components.map(item => item.label));

function setTime(seconds) {
  vi.setSystemTime(new Date(seconds * 1000));
  db.setNow(seconds);
}

function command(options = { amount: "16m" }, userId = MEMBER) {
  return { type: 2, application_id: "application", token: "interaction-token", guild_id: "111111", member: { user: { id: userId } },
    data: { name: "withdraw", options: Object.entries(options).map(([name, value]) => ({ name, type: 3, value })) } };
}

async function withdraw(options, userId) {
  const response = await withdrawResponse(command(options, userId), db.env);
  expect(response.type).toBe(4);
  expect(response.data.flags).toBe(64);
  expect(response.data.allowed_mentions).toEqual({ parse: [] });
  return response.data;
}

function button(action, id, userId) {
  return { type: 3, application_id: "application", token: "interaction-token", guild_id: "111111",
    member: { user: { id: userId } }, message: { id: "900001" }, data: { custom_id: `discord:withdraw:${action}:${id}` } };
}

async function press(action, id, userId) {
  const { response, after } = await handleWithdrawComponent(button(action, id, userId), db.env);
  await after?.();
  return response;
}

beforeEach(() => {
  vi.useFakeTimers();
  db = discordMentionsDatabase();
  setTime(NOW);
  const schema = readFileSync(new URL("../schema/current.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  db.sqlite.exec(`ALTER TABLE home_faction_members ADD COLUMN faction_id INTEGER DEFAULT 8803;
    UPDATE discord_member_links SET discord_user_id = '${MEMBER}' WHERE torn_user_id = 1;
    UPDATE discord_member_links SET discord_user_id = '${BANKER}' WHERE torn_user_id = 2;
    UPDATE home_faction_members SET name = 'Bob_B' WHERE member_id = 2;
    CREATE TABLE sync_state (name TEXT PRIMARY KEY);`);
  db.sqlite.exec(schema.match(/CREATE TABLE torn_api_call_log \([\s\S]*?\n\);/)[0]);
  for (const name of ["0111_create_alert_settings.sql", "0130_create_discord_notification_channels.sql", "0214_create_bank_requests.sql"]) {
    db.sqlite.exec(migration(name));
  }
  db.sqlite.exec(`
    INSERT INTO discord_notification_channels (guild_id, alert_key, channel_id) VALUES
      ('111111', 'default', '${DEFAULT_CHANNEL}'), ('111111', 'bank_request', '${BANK_CHANNEL}');
    INSERT INTO discord_admin_alert_subscriptions (alert_key, subscription_type, discord_id) VALUES ('bank_request', 'role', '${BANKER_ROLE}');`);
  db.env.TORN_API_KEY = "test-faction-key";
  money = 20_000_000;
  discordFails = () => null;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://api.torn.com/")) {
      if (money === "down") return Response.json({ error: { code: 17, error: "Backend error" } });
      return Response.json({ balance: { members: [{ id: 2, money: 999 }, ...(money === "missing" ? [] : [{ id: 1, money }])] } });
    }
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const failure = discordFails(call);
    if (failure) return failure;
    if (url.endsWith("/users/@me/channels")) return Response.json({ id: "300000000000000001" });
    return Response.json({ id: "900001" });
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  db.sqlite.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("withdrawal amounts", () => {
  it.each([
    ["16m", 16_000_000], ["16mil", 16_000_000], ["16 Million", 16_000_000], ["$1.5b", 1_500_000_000], ["500K", 500_000],
    ["15,893,444", 15_893_444], ["15893444", 15_893_444], ["1.234567891b", 1_234_567_891], ["1,500m", 1_500_000_000],
    ["full", "full"], [" ALL ", "full"], ["16", 16],
  ])("reads %s", (text, amount) => expect(parseWithdrawAmount(text)).toBe(amount));

  it.each(["", "abc", "-5m", "0", "0m", "1,5m", "1.500.000", "15.5", "1.2345678m", "16x", "16constructor", "1e9", "16m please", "99999999999b", undefined, 16])(
    "rejects %s", text => expect(parseWithdrawAmount(text)).toBeNull());
});

describe("/withdraw", () => {
  it("defaults to no deadline and no DM, and posts one card to the private channel", async () => {
    const reply = await withdraw({ amount: "16m" });
    expect(reply.content).toContain("Your request for **$16,000,000** was sent to the bankers.");
    expect(reply.content).toContain("Deadline: None\nDM when claimed: No");
    expect(reply.components[0].components).toEqual([
      { type: 2, style: 4, label: "Cancel request", custom_id: "discord:withdraw:cancel:1" },
    ]);

    expect(calls).toHaveLength(1);
    const { body } = posts()[0];
    expect(body.content).toBe(`<@&${BANKER_ROLE}>`);
    expect(body.allowed_mentions).toEqual({ parse: [], users: [], roles: [BANKER_ROLE] });
    expect(body.embeds).toEqual([{
      title: "Withdrawal request: Alice", color: expect.any(Number),
      description: `<@${MEMBER}> · **$16,000,000** of $20,000,000`,
    }]);
    expect(body.components).toEqual([{ type: 1, components: [
      { type: 2, style: 3, label: "Claim", custom_id: "discord:withdraw:claim:1" },
      { type: 2, style: 5, label: "Give money", url: giveMoneyUrl(1, 16_000_000) },
    ] }]);
    expect(rows()).toMatchObject([{ status: "open", amount: 16_000_000, message_id: "900001", channel_id: BANK_CHANNEL }]);
  });

  it("shows a chosen deadline and DM request", async () => {
    await withdraw({ amount: "full", deadline: 30, dm: true });
    const deadline = NOW + 30 * 60;
    expect(text(posts()[0].body)).toBe(
      `<@${MEMBER}> · **$20,000,000** of $20,000,000\n<t:${deadline}:t> (<t:${deadline}:R>) · DM requested`);
  });

  it("shows a DM request without a deadline", async () => {
    await withdraw({ amount: "16m", dm: true });
    expect(text(posts()[0].body).split("\n").slice(1)).toEqual(["DM requested"]);
  });

  it("builds a give-money link in Torn's faction controls format", () => {
    expect(giveMoneyUrl(42, 1500)).toBe("https://www.torn.com/factions.php?step=your#/tab=controls&giveMoneyTo=42&money=1500");
  });

  it.each([
    [{ amount: "lots" }, "Enter an amount"], [{ amount: "16" }, "only $16"], [{ amount: "16m", deadline: 7 }, "listed deadlines"],
    [{ amount: "21m" }, "your balance is $20,000,000"],
  ])("refuses %j without contacting bankers", async (options, message) => {
    expect((await withdraw(options)).content).toContain(message);
    expect(calls).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("refuses an empty, negative or missing balance", async () => {
    for (const value of [0, -500, "missing"]) {
      money = value;
      expect((await withdraw({ amount: "full" })).content).toMatch(/no faction money|No current faction money/);
    }
    expect(calls).toEqual([]);
  });

  it("accepts a specific amount but not full when the balance can't be checked", async () => {
    money = "down";
    expect((await withdraw({ amount: "full" })).content).toContain("Enter a specific amount");
    expect(rows()).toEqual([]);
    await withdraw({ amount: "16m" });
    expect(text(posts()[0].body)).toBe(`<@${MEMBER}> · **$16,000,000** · balance not verified`);
  });

  it("refuses people who are not linked current members, and other servers", async () => {
    expect((await withdraw({ amount: "1m" }, "333")).content).toContain("could not be matched");
    const elsewhere = await withdrawResponse({ ...command(), guild_id: "999999" }, db.env);
    expect(elsewhere.data.content).toContain("faction Discord server");
    expect(calls).toEqual([]);
  });

  it("never uses the default channel when no private channel is set", async () => {
    db.sqlite.exec("DELETE FROM discord_notification_channels WHERE alert_key = 'bank_request'");
    expect((await withdraw()).content).toContain("not set up yet");
    const test = await testAdminDiscordAlertRouteFromRequest(new Request("https://fixture.test/", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alert_key: "bank_request" }),
    }), db.env);
    expect(test.status).toBe(409);
    expect(calls).toEqual([]);
  });

  it("stops new requests when turned off", async () => {
    db.sqlite.exec("INSERT INTO alert_settings (alert_key, enabled) VALUES ('bank_request', 0)");
    expect((await withdraw()).content).toContain("turned off");
    expect(calls).toEqual([]);
  });

  it("allows one open request per member, even when sent twice at once", async () => {
    const replies = await Promise.all([withdraw({ amount: "1m" }), withdraw({ amount: "2m" })]);
    expect(replies.filter(reply => reply.content.includes("already have an open request"))).toHaveLength(1);
    expect((await withdraw({ amount: "3m" })).components[0].components[0].custom_id).toBe("discord:withdraw:cancel:1");
    expect(posts()).toHaveLength(1);
  });

  it("replaces a request whose deadline has passed", async () => {
    await withdraw({ amount: "1m", deadline: 15 });
    setTime(NOW + 15 * 60);
    await withdraw({ amount: "2m" });
    expect(rows().map(row => row.status)).toEqual(["expired", "open"]);
    expect(text(edits()[0].body)).toContain("Don't send");
  });

  it("reports a refused post without leaving a claimable request", async () => {
    discordFails = () => new Response(null, { status: 403 });
    expect((await withdraw()).content).toContain("could not be sent");
    expect(posts()).toHaveLength(1);
    expect(rows()).toMatchObject([{ status: "cancelled" }]);
    expect((await press("claim", 1, BANKER)).data.content).toContain("Don't send the money");
  });

  it("retries an unconfirmed post with the same nonce", async () => {
    discordFails = () => posts().length === 1 ? new Response(null, { status: 502 }) : null;
    expect((await withdraw()).content).toContain("was sent");
    expect(posts().map(call => [call.body.nonce, call.body.enforce_nonce])).toEqual([["withdraw:1", true], ["withdraw:1", true]]);
  });
});

describe("Claim button", () => {
  it("records the banker and keeps only the give-money button, without a DM by default", async () => {
    await withdraw();
    calls = [];
    const response = await press("claim", 1, BANKER);
    expect(response.type).toBe(7);
    expect(labels(response.data)).toEqual(["Give money"]);
    expect(response.data.allowed_mentions).toEqual({ parse: [] });
    expect(text(response.data).split("\n").slice(1)).toEqual([`Claimed by <@${BANKER}> <t:${NOW}:R>`]);
    expect(rows()).toMatchObject([{ status: "claimed", claimed_by_discord_id: BANKER }]);
    expect(calls).toEqual([]);
  });

  it("DMs the member once when they asked for it", async () => {
    await withdraw({ amount: "16m", dm: true });
    calls = [];
    await press("claim", 1, BANKER);
    await press("claim", 1, OTHER_BANKER);
    expect(sent("POST", "/users/@me/channels").map(call => call.body)).toEqual([{ recipient_id: MEMBER }]);
    const messages = sent("POST", "/channels/300000000000000001/messages");
    expect(messages).toHaveLength(1);
    expect(messages[0].body.content).toBe("Bob\\_B [2] claimed your faction withdrawal request for **$16,000,000**. The money is on its way.");
  });

  it("falls back to the banker's Discord mention when their Torn account isn't linked", async () => {
    await withdraw({ amount: "16m", dm: true });
    await press("claim", 1, OTHER_BANKER);
    expect(sent("POST", "/channels/300000000000000001/messages")[0].body.content).toContain(`<@${OTHER_BANKER}> claimed`);
  });

  it("privately tells the banker when the DM fails", async () => {
    await withdraw({ amount: "16m", dm: true });
    calls = [];
    discordFails = call => call.url.endsWith("/users/@me/channels") ? new Response(null, { status: 403 }) : null;
    expect((await press("claim", 1, BANKER)).type).toBe(7);
    const [followUp] = sent("POST", "/webhooks/application/interaction-token");
    expect(followUp.body).toMatchObject({ flags: 64, content: expect.stringContaining("couldn't DM") });
    expect(rows()[0].status).toBe("claimed");
  });

  it("gives simultaneous clicks one winner", async () => {
    await withdraw();
    const responses = await Promise.all([press("claim", 1, BANKER), press("claim", 1, OTHER_BANKER)]);
    expect(responses.map(response => response.type).sort()).toEqual([4, 7]);
    const loser = responses.find(response => response.type === 4);
    expect(loser.data).toMatchObject({ flags: 64, content: `<@${rows()[0].claimed_by_discord_id}> already claimed this request.` });
  });

  it("stops at the deadline and updates the card", async () => {
    await withdraw({ amount: "16m", deadline: 15, dm: true });
    calls = [];
    setTime(NOW + 15 * 60);
    expect((await press("claim", 1, BANKER)).data.content).toContain("deadline for this request has passed");
    expect(rows()[0]).toMatchObject({ status: "expired", claimed_by_discord_id: null });
    expect(calls).toHaveLength(1);
    expect(edits()[0].body.components).toEqual([]);
  });
});

describe("Cancel button", () => {
  it("cancels the member's request and closes the card", async () => {
    await withdraw();
    const response = await press("cancel", 1, MEMBER);
    expect(response).toMatchObject({ type: 7, data: { content: expect.stringContaining("was cancelled"), components: [] } });
    expect(text(edits()[0].body)).toContain("Cancelled");
    expect(edits()[0].body.components).toEqual([]);
    expect((await press("claim", 1, BANKER)).data.content).toContain("was cancelled");
    expect((await withdraw({ amount: "2m" })).content).toContain("was sent");
  });

  it("can't cancel a claimed request or someone else's", async () => {
    await withdraw();
    expect((await press("cancel", 1, BANKER)).data.content).toContain("no longer exists");
    expect(rows()[0].status).toBe("open");
    await press("claim", 1, BANKER);
    expect((await press("cancel", 1, MEMBER)).data.content).toContain("can't be cancelled");
    expect(rows()[0].status).toBe("claimed");
  });
});

describe("bank request maintenance", () => {
  it("expires only overdue requests and later deletes closed ones", async () => {
    await withdraw({ amount: "1m", deadline: 15 });
    expect(await maintainBankRequests(db.env, NOW + 14 * 60)).toBe(0);
    expect(edits()).toEqual([]);
    expect(await maintainBankRequests(db.env, NOW + 15 * 60)).toBe(1);
    expect(edits()).toHaveLength(1);
    await withdraw({ amount: "1m" });
    expect(await maintainBankRequests(db.env, NOW + 31 * 24 * 60 * 60)).toBe(1);
    expect(rows()).toMatchObject([{ status: "open", deadline_at: null }]);
  });
});

describe("signed interactions", () => {
  async function signed(payload) {
    const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const hex = buffer => Buffer.from(buffer).toString("hex");
    const body = JSON.stringify(payload);
    const signature = hex(await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, new TextEncoder().encode(`1${body}`)));
    const tasks = [];
    const response = await handleDiscordInteractions(new Request("https://worker.test/api/discord/interactions", {
      method: "POST", headers: { "X-Signature-Ed25519": signature, "X-Signature-Timestamp": "1" }, body,
    }), { ...db.env, DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey)) }, { waitUntil: task => tasks.push(task) });
    const result = await response.json();
    await Promise.all(tasks);
    return result;
  }

  it("defers the command privately, then handles the banker's click", async () => {
    expect(await signed(command({ amount: "16m", dm: true }))).toEqual({ type: 5, data: { flags: 64 } });
    const [reply] = sent("PATCH", "/webhooks/application/interaction-token/messages/@original");
    expect(reply.body.components[0].components[0].label).toBe("Cancel request");
    expect((await signed(button("claim", 1, BANKER))).type).toBe(7);
    expect(sent("POST", "/channels/300000000000000001/messages")).toHaveLength(1);
  });
});
