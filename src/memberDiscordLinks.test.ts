import { beforeEach, describe, expect, it, vi } from "vitest";
import { watchDatabase } from "../scripts/watch-test-database.mjs";
import { fetchTrackedTornJson } from "./external/torn";
import {
  normalizeDiscordLink,
  retryMissingMemberDiscordLinks,
  syncMemberDiscordLinks,
} from "./memberDiscordLinks";
import type { Env } from "./types";

vi.mock("./external/torn", () => ({
  fetchTrackedTornJson: vi.fn(),
}));

describe("member Discord links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes valid Torn Discord lookup responses", () => {
    expect(normalizeDiscordLink({
      discord: {
        userID: 148747,
        discordID: "1168319686270795856",
      },
    }, 148747)).toEqual({
      tornUserId: 148747,
      discordUserId: "1168319686270795856",
    });
  });

  it("rejects missing, mismatched, or invalid Discord IDs", () => {
    expect(normalizeDiscordLink({ discord: { userID: 1, discordID: "" } }, 1)).toBeNull();
    expect(normalizeDiscordLink({ discord: { userID: 2, discordID: "1168319686270795856" } }, 1)).toBeNull();
    expect(normalizeDiscordLink({ discord: { userID: 1, discordID: "not-discord" } }, 1)).toBeNull();
  });

  it("syncs current home member Discord IDs and skips invalid responses", async () => {
    vi.mocked(fetchTrackedTornJson)
      .mockResolvedValueOnce({ discord: { userID: 1, discordID: "111111111111111111" } })
      .mockResolvedValueOnce({ discord: { userID: 2, discordID: "" } })
      .mockResolvedValueOnce({ discord: { userID: 3, discordID: "333333333333333333" } });

    const env = fakeEnv([
      { member_id: 1, name: "Alice" },
      { member_id: 2, name: "Bob" },
      { member_id: 3, name: "Cara" },
    ]);

    await expect(syncMemberDiscordLinks(env)).resolves.toEqual({
      fetched: 3,
      linked: 2,
      skipped: 1,
      failed: 0,
      changedRows: 2,
    });
    expect(env.insertedLinks).toEqual([
      [1, "111111111111111111"],
      [3, "333333333333333333"],
    ]);
    expect(fetchTrackedTornJson).toHaveBeenCalledWith(
      env,
      expect.any(URL),
      { headers: { Accept: "application/json" } },
      expect.objectContaining({ feature: "discord-links", keySource: "env:TORN_API_KEY" }),
      { service: "Torn Discord lookup" },
    );
  });

  it("continues syncing after individual Torn lookup failures", async () => {
    vi.mocked(fetchTrackedTornJson)
      .mockRejectedValueOnce(new Error("Torn down"))
      .mockResolvedValueOnce({ discord: { userID: 2, discordID: "222222222222222222" } });

    const env = fakeEnv([
      { member_id: 1, name: "Alice" },
      { member_id: 2, name: "Bob" },
    ]);

    await expect(syncMemberDiscordLinks(env)).resolves.toMatchObject({
      fetched: 2,
      linked: 1,
      skipped: 0,
      failed: 1,
      changedRows: 1,
    });
    expect(env.insertedLinks).toEqual([[2, "222222222222222222"]]);
  });

  it("rotates due members, retries misses, and preserves concurrent links and departures", async () => {
    const start = 1_800_000_000;
    const db = watchDatabase(start);
    try {
      db.env.TORN_API_KEY = "torn-key";
      db.sqlite.exec(`
        CREATE TABLE sync_state (name TEXT PRIMARY KEY, last_started INTEGER NOT NULL, updated_at TEXT);
        CREATE UNIQUE INDEX discord_user ON discord_member_links(discord_user_id);
        ALTER TABLE home_faction_members ADD COLUMN faction_id INTEGER DEFAULT 8803;
        DELETE FROM discord_member_links WHERE torn_user_id = 3;
        INSERT INTO home_faction_members(member_id, is_current, faction_id)
          VALUES (4,1,999), (5,1,8803), (6,1,8803), (7,1,8803), (8,1,8803), (9,1,8803), (10,1,8803);
      `);
      const lookups: number[] = [];
      let firstBatch = true;
      vi.mocked(fetchTrackedTornJson).mockImplementation(async (_env, url) => {
        const id = Number(new URL(url).pathname.split("/").pop());
        lookups.push(id);
        if (firstBatch) {
          if (id === 5) return {};
          if (id === 6) throw new Error("Torn unavailable");
          if (id === 7) db.sqlite.exec("INSERT INTO discord_member_links VALUES (7, '77777')");
          if (id === 8) db.sqlite.exec("UPDATE home_faction_members SET is_current = 0 WHERE member_id = 8");
        }
        return { discord: { userID: id, discordID: String(100000 + id) } };
      });
      const run = () => retryMissingMemberDiscordLinks(db.env);
      expect((await run()).details).toEqual({ fetched: 5, linked: 1, skipped: 3, failed: 1 });
      expect(lookups.sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9]);
      expect(db.sqlite.prepare("SELECT discord_user_id FROM discord_member_links WHERE torn_user_id = 7").get())
        .toEqual({ discord_user_id: "77777" });
      expect(db.sqlite.prepare("SELECT 1 FROM discord_member_links WHERE torn_user_id = 8").get()).toBeUndefined();

      firstBatch = false;
      db.setNow(start + 900);
      expect((await run()).details).toEqual({ fetched: 1, linked: 1, skipped: 0, failed: 0 });
      expect(lookups.at(-1)).toBe(10);
      db.setNow(start + 3599);
      expect((await run()).details.fetched).toBe(0);
      expect(lookups).toHaveLength(6);
      db.setNow(start + 3600);
      expect((await run()).details).toEqual({ fetched: 2, linked: 2, skipped: 0, failed: 0 });
      expect(lookups.slice(-2).sort()).toEqual([5, 6]);
      db.setNow(start + 7200);
      expect((await run()).details.fetched).toBe(0);
      expect(lookups).toHaveLength(8);
    } finally {
      db.sqlite.close();
    }
  });
});

type FakeEnv = Env & {
  insertedLinks: Array<[number, string]>;
};

function fakeEnv(members: Array<{ member_id: number; name: string }>): FakeEnv {
  const insertedLinks: Array<[number, string]> = [];
  return {
    TORN_API_KEY: "torn-key",
    insertedLinks,
    DB: {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return statement(sql, values);
          },
          all() {
            return Promise.resolve({ results: members });
          },
        };
      },
      batch(statements: Array<{ run: () => Promise<unknown> }>) {
        return Promise.all(statements.map((item) => item.run()));
      },
    },
  } as unknown as FakeEnv;

  function statement(sql: string, values: unknown[]) {
    return {
      all() {
        return Promise.resolve({ results: members });
      },
      run() {
        if (sql.includes("INSERT INTO discord_member_links")) {
          insertedLinks.push([Number(values[0]), String(values[1])]);
        }
        return Promise.resolve({ meta: { changes: 1 } });
      },
    };
  }
}
