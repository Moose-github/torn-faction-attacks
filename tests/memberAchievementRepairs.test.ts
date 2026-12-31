import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_FACTION_ID } from "../src/constants";
import { refreshDailyMemberLifestyleStats } from "../src/lifestyleStats/dailyPersonal";
import { processMemberLifestyleRepairJobs } from "../src/lifestyleStats/repairJobs";
import { processXantakenRechecks } from "../src/lifestyleStats/xantakenRechecks";
import { refreshMemberAchievementSummaries } from "../src/memberAchievements";
import type { Env } from "../src/types";

const mocks = vi.hoisted(() => ({ fetchStats: vi.fn() }));

vi.mock("../src/personalStats", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/personalStats")>(),
  fetchTornPersonalStatsWithTimestamps: mocks.fetchStats,
}));
vi.mock("../src/lifestyleStats/internal", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/lifestyleStats/internal")>(),
  syncHomeFactionMemberList: vi.fn(async () => undefined),
}));

const HISTORY_DAYS = 45;
let db: DatabaseSync;
let env: Env;
let todayStart: number;
let achievementRebuilds: number;

/** The date `daysAgo` before today. SQLite's date('now') uses the real clock, so dates are relative to it. */
function day(daysAgo: number): string {
  return new Date((todayStart - daysAgo * 86_400) * 1000).toISOString().slice(0, 10);
}

beforeEach(async () => {
  todayStart = Math.floor(Date.now() / 86_400_000) * 86_400;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date((todayStart + 7 * 3600) * 1000));
  vi.clearAllMocks();
  achievementRebuilds = 0;

  db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema/current.sql", import.meta.url), "utf8"));
  const prepare = (sql: string) => {
    let params: SQLInputValue[] = [];
    const statement = {
      bind(...values: SQLInputValue[]) { params = values; return statement; },
      async all() { return { results: db.prepare(sql).all(...params) }; },
      async first() { return db.prepare(sql).get(...params) ?? null; },
      async run() {
        if (sql.includes("DELETE FROM member_achievement_summaries")) achievementRebuilds += 1;
        return { meta: { changes: Number(db.prepare(sql).run(...params).changes) } };
      },
    };
    return statement;
  };
  env = {
    DB: {
      prepare,
      async batch(statements: Array<{ run(): Promise<unknown> }>) {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        return results;
      },
    },
    TORN_API_KEY: "test-key",
  } as unknown as Env;

  // Alice takes 3 Xanax a day and Bob takes 2. Personal stats run up to
  // yesterday, while gym stats are saved under today's date.
  for (const [id, name, perDay] of [[1, "Alice", 3], [2, "Bob", 2]] as const) {
    db.prepare("INSERT INTO home_faction_members (member_id, faction_id, name) VALUES (?, ?, ?)").run(id, HOME_FACTION_ID, name);
    for (let daysAgo = HISTORY_DAYS; daysAgo >= 0; daysAgo -= 1) {
      const elapsed = HISTORY_DAYS - daysAgo;
      const personalReady = daysAgo > 0 ? 1 : 0;
      db.prepare(`INSERT INTO member_lifestyle_stat_snapshots
        (member_id, snapshot_date, member_name, xantaken, gymenergy, personal_ready, gym_ready, fully_ready, captured_at, personal_captured_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, ?)`)
        .run(id, day(daysAgo), name, personalReady ? 1000 + elapsed * perDay : null, elapsed * 100 * id, personalReady, personalReady, personalReady || null);
    }
  }
  await refreshMemberAchievementSummaries(env);
  achievementRebuilds = 0;
});

afterEach(() => {
  db.close();
  vi.useRealTimers();
});

function xantaken(memberId: number, daysAgo: number): number {
  return Number(db.prepare("SELECT xantaken FROM member_lifestyle_stat_snapshots WHERE member_id = ? AND snapshot_date = ?")
    .get(memberId, day(daysAgo))!.xantaken);
}

function achievements() {
  return db.prepare(`SELECT metric_key, rank, member_name, value, source_snapshot_date
    FROM member_achievement_summaries ORDER BY metric_key, rank`).all();
}

function sourceDates(): Record<string, string> {
  return Object.fromEntries(achievements().map((row) => [String(row.metric_key), String(row.source_snapshot_date)]));
}

function xanaxYesterday() {
  return achievements().filter((row) => row.metric_key === "xanax_yesterday").map((row) => [row.member_name, row.value]);
}

/** Torn returns the requested day with every stat changed that day and the given Xanax totals. */
function tornReturns(totals: Record<number, number>) {
  mocks.fetchStats.mockImplementation(async (_env: Env, memberId: number, _stats: unknown, options: { timestamp: number }) =>
    Object.fromEntries(["xantaken", "overdosed", "refills", "timeplayed", "networth", "daysbeendonator"].map((name) =>
      [name, { value: name === "xantaken" ? totals[memberId] : 10, timestamp: options.timestamp }])));
}

function queueRepair(memberId: number, daysAgoList: number[]) {
  const dates = daysAgoList.map(day).sort();
  db.prepare(`INSERT INTO member_lifestyle_repair_jobs
    (id, status, start_date, end_date, effective_start_date, total_items, created_at, updated_at)
    VALUES ('job', 'queued', ?, ?, ?, ?, 1, 1)`).run(dates[0], dates.at(-1)!, dates[0], dates.length);
  for (const date of dates) {
    db.prepare(`INSERT INTO member_lifestyle_repair_items
      (id, job_id, member_id, snapshot_date, requested_at, status, updated_at) VALUES (?, 'job', ?, ?, ?, 'pending', 1)`)
      .run(date, memberId, date, Date.parse(date) / 1000);
  }
}

function queueRecheck(memberId: number, daysAgo: number, reason: string) {
  db.prepare(`INSERT INTO member_lifestyle_xantaken_rechecks
    (member_id, snapshot_date, status, reason, requested_at, attempts, max_attempts, next_check_at, created_at, updated_at)
    VALUES (?, ?, 'pending', ?, ?, 0, 5, 1, 1, 1)`).run(memberId, day(daysAgo), reason, Date.parse(day(daysAgo)) / 1000);
}

const latestDates = () => ({
  xanax_yesterday: day(1),
  xanax_average_7d: day(1),
  gymenergy_yesterday: day(0),
  gymenergy_7d: day(0),
});

describe("achievements after repairs", () => {
  it("starts from achievements for the latest complete dates", () => {
    expect(sourceDates()).toEqual(latestDates());
    expect(xanaxYesterday()).toEqual([["Alice", 3], ["Bob", 2]]);
  });

  it("stays on the latest complete dates when old dates are repaired", async () => {
    const before = achievements();
    queueRepair(1, [41, 40]);
    tornReturns({ 1: xantaken(1, 40) });

    const result = await processMemberLifestyleRepairJobs(env);

    expect(result.details).toMatchObject({ processed: 2, completed: 2 });
    expect(xantaken(1, 41)).toBe(xantaken(1, 40));
    expect(achievements()).toEqual(before);
    expect(achievementRebuilds).toBe(1);
  });

  it("uses the new value when the latest date is repaired", async () => {
    queueRepair(2, [1]);
    tornReturns({ 2: xantaken(2, 1) + 2 });

    await processMemberLifestyleRepairJobs(env);

    expect(sourceDates()).toEqual(latestDates());
    expect(xanaxYesterday()).toEqual([["Bob", 4], ["Alice", 3]]);
  });

  it("stays on the latest complete dates when an old date is rechecked", async () => {
    const before = achievements();
    queueRecheck(1, 40, "stale_stats_recheck");
    queueRecheck(2, 38, "stale_stats_recheck");
    tornReturns({ 1: xantaken(1, 40) + 1, 2: xantaken(2, 38) + 1 });

    await expect(processXantakenRechecks(env)).resolves.toMatchObject({ processed: 2, auto_fixed: 2 });

    expect(achievements()).toEqual(before);
    expect(achievementRebuilds).toBe(1);
  });

  it("uses the new value when the latest date is rechecked", async () => {
    queueRecheck(2, 1, "zero_delta_recheck");
    tornReturns({ 2: xantaken(2, 1) + 2 });

    await expect(processXantakenRechecks(env)).resolves.toMatchObject({ auto_fixed: 1 });

    expect(sourceDates()).toEqual(latestDates());
    expect(xanaxYesterday()).toEqual([["Bob", 4], ["Alice", 3]]);
  });

  it("leaves achievements alone when a recheck changes nothing", async () => {
    db.prepare("UPDATE member_lifestyle_stat_snapshots SET overdosed = 10, refills = 10, useractivity = 10, networth = 10, daysbeendonator = 10").run();
    for (const stat of ["xantaken", "overdosed", "refills", "useractivity", "networth", "daysbeendonator"]) {
      db.prepare(`UPDATE member_lifestyle_stat_snapshots SET ${stat}_timestamp = ?`).run(todayStart);
    }
    queueRecheck(1, 40, "stale_stats_recheck");
    tornReturns({ 1: xantaken(1, 40) });

    await expect(processXantakenRechecks(env)).resolves.toMatchObject({ confirmed_zero: 1 });

    expect(achievementRebuilds).toBe(0);
  });

  it("moves Xanax achievements to the day the daily import completes", async () => {
    const bobTotal = xantaken(2, 1) + 2;
    db.prepare(`UPDATE member_lifestyle_stat_snapshots SET personal_ready = 0, fully_ready = 0, xantaken = NULL, personal_captured_at = NULL
      WHERE member_id = 2 AND snapshot_date = ?`).run(day(1));
    await refreshMemberAchievementSummaries(env);
    expect(sourceDates().xanax_yesterday).toBe(day(2));
    tornReturns({ 2: bobTotal });

    await expect(refreshDailyMemberLifestyleStats(env)).resolves.toMatchObject({ refreshed: 1 });

    expect(sourceDates()).toMatchObject({ xanax_yesterday: day(1), xanax_average_7d: day(1) });
    expect(xanaxYesterday()).toEqual([["Bob", 4], ["Alice", 3]]);
  });
});
