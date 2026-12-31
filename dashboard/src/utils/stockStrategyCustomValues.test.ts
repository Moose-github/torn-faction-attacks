import { describe, expect, it } from "vitest";
import type { StockInvestmentRoiRow } from "../api/types";
import { buildStockStrategyTimeline, type StockStrategyTimelineInput } from "./stockStrategyTimeline";

const DAY = 86_400;
const START = Date.UTC(2026, 10, 14, 12) / 1000;

function stock(id: number, cost: number, weeklyValue: number, personal = false): StockInvestmentRoiRow {
  const annual = weeklyValue * 365 / 7;
  return {
    investment_type: "stock", row_id: `stock:${id}:1`, stock_id: id, acronym: `S${id}`, name: `Stock ${id}`,
    increment: 1, required_shares: cost, total_shares_required: cost, latest_price: 1,
    increment_cost: cost, total_cost: cost, benefit_key: personal ? "item:100_energy" : "cash:test",
    benefit_description: personal ? "100 Energy" : "Cash", valuation_source: personal ? "custom" : "cash",
    frequency_days: 7, benefit_value: weeklyValue, annual_return: annual,
    days_to_break_even: cost * 365 / annual, roi_percent: annual / cost * 100,
  };
}

function input(rows: StockInvestmentRoiRow[], extra: Partial<StockStrategyTimelineInput> = {}): StockStrategyTimelineInput {
  return { rows, ownedSnapshot: { refreshed_at: START, stocks: [], city_bank: null }, cityBankActive: false,
    asOf: START, budget: 0, additionalIncomePerWeek: 0, negligibleGain: 0, minimumRoi: null, affordableOnly: false, ...extra };
}

describe("strategy purchases using custom benefit values", () => {
  it.each([
    ["item:100_energy", "100 Energy"],
    ["item:50_nerve", "50 Nerve"],
    ["item:1000_happiness", "1000 Happiness"],
    ["item:ammunition_pack", "1x Ammunition Pack"],
  ])("buys a higher-value %s block without using its rewards to fund the next purchase", (benefit_key, benefit_description) => {
    const personal = { ...stock(1, 100, 25, true), benefit_key, benefit_description };
    const result = buildStockStrategyTimeline(input([personal, stock(2, 100, 10)], { budget: 100 }), 2);
    expect(result.issues).toEqual([]);
    const [purchase, next] = result.timeline;
    expect(purchase.step.recommendation.row.row_id).toBe(personal.row_id);
    expect(purchase.step.roi_percent).toBe(personal.roi_percent);
    expect(purchase.step.annual_return_gain).toBe(personal.annual_return);
    expect(purchase.purchase_at).toBe(START);
    expect(purchase.weekly_investment_income_after).toBe(0);
    expect(purchase.funding).toMatchObject({ starting_cash: 100, investment_income: 0, ending_cash: 0 });
    expect(next.status).toBe("unfunded");
    expect(next.purchase_at).toBeNull();
    expect(next.step.sales).toEqual([]);
  });

  it("changes the preferred purchase when the custom value changes", () => {
    const cash = stock(2, 100, 10);
    const high = buildStockStrategyTimeline(input([stock(1, 100, 25, true), cash], { budget: 100 }), 1);
    const low = buildStockStrategyTimeline(input([stock(1, 100, 5, true), cash], { budget: 100 }), 1);
    expect(high.timeline[0].step.recommendation.row.stock_id).toBe(1);
    expect(low.timeline[0].step.recommendation.row.stock_id).toBe(2);
  });

  it("waits for a real cash payout before buying the preferred personal-benefit block", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 100, 25, true), stock(2, 100, 10)], {
      budget: 90, lockedStockIds: new Set([2]),
      ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
        { stock_id: 2, shares: 100, bonus: { increment: 1, available: false, progress: 0, frequency: 7 } },
      ] },
    }), 1);
    const purchase = result.timeline[0];
    expect(purchase.step.recommendation.row.stock_id).toBe(1);
    expect(purchase.purchase_at).toBe(Math.floor(START / DAY) * DAY + 7 * DAY);
    expect(purchase.funding).toMatchObject({ starting_cash: 90, investment_income: 10, ending_cash: 0 });
    expect(purchase.funding?.payouts).toMatchObject([{ id: "stock:2", amount: 10 }]);
    expect(purchase.weekly_investment_income_after).toBeCloseTo(10);
  });

  it("uses additional cash income to date a personal-benefit purchase", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 100, 25, true)], { additionalIncomePerWeek: 70 }), 1);
    expect(result.timeline[0].purchase_at).toBeCloseTo(START + 10 * DAY);
    expect(result.timeline[0].funding).toMatchObject({ investment_income: 0, additional_income: 100, purchase_cost: 100 });
    expect(result.timeline[0].weekly_investment_income_after).toBe(0);
    expect(result.timeline[0].weekly_total_income_after).toBe(70);
  });

  it("accepts a gain in custom benefit value even when the swap reduces cash income", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 100, 25, true), stock(2, 100, 10)], {
      budget: 1, ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
        { stock_id: 2, shares: 100, bonus: { increment: 1, available: false, progress: 0, frequency: 7 } },
      ] },
    }), 1);
    expect(result.timeline[0].step.sales).toMatchObject([{ stock_id: 2, shares: 100 }]);
    expect(result.timeline[0].step.annual_return_gain).toBeCloseTo(15 * 365 / 7);
    expect(result.weekly_investment_income).toBeCloseTo(10);
    expect(result.timeline[0].weekly_investment_income_after).toBe(0);
    expect(result.timeline[0].funding?.total_available).toBeCloseTo(100.9);
  });

  it("keeps a temporary personal-benefit purchase that earns value before being sold", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
      budget: 100, additionalIncomePerWeek: 70,
    }), 2);
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual([2, 1]);
    const later = result.timeline[1];
    expect(later.step.sales).toMatchObject([{ stock_id: 2, shares: 100 }]);
    expect(later.non_cash_payouts).toHaveLength(12);
    expect(later.non_cash_payouts?.reduce((sum, payout) => sum + payout.amount, 0)).toBe(108);
    expect(later.funding?.investment_income).toBe(0);
    expect(later.funding?.payouts).toEqual([]);
    expect(later.funding?.additional_income).toBeCloseTo(900.1);
    expect(later.purchase_at).toBeCloseTo(START + 90.01 * DAY, 5);
  });

  it("defers a locked personal-benefit block when buying it delays the savings target", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
      budget: 100, additionalIncomePerWeek: 70, lockedStockIds: new Set([2]),
    }), 2);
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual([1, 2]);
    expect(result.timeline[0].purchase_at).toBeCloseTo(START + 90 * DAY, 5);
    expect(result.timeline[0].step.sales).toEqual([]);
    expect(result.timeline[1].status).toBe("scheduled");
  });

  it.each([
    // The target would arrive about two hours sooner (worth about 1.3); three energy rewards are worth 27.
    { income: 34, order: [2, 1], firstAt: START },
    // The target would arrive a week sooner (worth 100); the rewards missed until the later purchase are worth about 35.
    { income: 20, order: [1, 2], firstAt: START + 20.5 * DAY },
  ])("weighs the target's earlier value against the locked benefit's lost value at $income weekly income", ({ income, order, firstAt }) => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true), stock(3, 3000, 300)], {
      budget: 100, additionalIncomePerWeek: income, lockedStockIds: new Set([2, 3]), savingsTargetLimit: 5,
      ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
        { stock_id: 3, shares: 3000, bonus: { increment: 1, available: false, progress: 0, frequency: 7 } },
      ] },
    }), 4);
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual(order);
    expect(result.timeline[0].purchase_at).toBe(firstAt);
    expect(result.timeline.every(entry => entry.status === "scheduled")).toBe(true);
    expect(result.timeline.flatMap(entry => entry.step.sales)).toEqual([]);
  });

  it("counts later purchases arriving sooner when deferring a locked benefit", () => {
    // Deferring block 2 gives up 75 days of it (about 132). Its own target, block 1,
    // arrives 7.5 days sooner (about 27), and so do blocks 3 and 4 (about 63 and 95).
    const rows = [stock(1, 200, 25.35, true), stock(2, 150, 12.3, true), stock(3, 500, 58.47, true), stock(4, 800, 88.92, true)];
    const result = buildStockStrategyTimeline(input(rows, {
      additionalIncomePerWeek: 140, lockedStockIds: new Set([1, 2, 3, 4]), savingsTargetLimit: 5,
    }));
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual([1, 3, 4, 2]);
    expect(result.timeline.map(entry => (entry.purchase_at! - START) / DAY)).toEqual([10, 35, 75, 82.5].map(day => expect.closeTo(day, 5)));
  });

  it("values a replay cut off by the step limit over the same period as the plan it replaces", () => {
    // Without block 2 the replay buys block 1 ten days sooner (about 143) and its
    // two steps end before block 2 is bought again. Block 2 earns 100 by day 100.
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 7, true), stock(3, 800, 76)], {
      budget: 100, additionalIncomePerWeek: 70, lockedStockIds: new Set([2]),
    }), 2);
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual([1, 3]);
    expect(result.timeline[0].purchase_at).toBeCloseTo(START + 90 * DAY, 5);
  });

  it("keeps a locked personal-benefit purchase when the target waits for the same bank payout", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
      budget: 100, lockedStockIds: new Set([2]), cityBankActive: true,
      ownedSnapshot: { refreshed_at: START, stocks: [], city_bank: {
        amount: 11000, profit: 1000, duration: 90, interest_rate: 10, until: START + 30 * DAY, invested_at: START - 60 * DAY,
      } },
    }), 2);
    expect(result.timeline.map(entry => entry.step.recommendation.row.stock_id)).toEqual([2, 1]);
    expect(result.timeline[0].purchase_at).toBe(START);
    expect(result.timeline[1].purchase_at).toBe(START + 30 * DAY);
    expect(result.timeline[1].non_cash_payouts?.reduce((sum, payout) => sum + payout.amount, 0)).toBe(36);
    expect(result.timeline[1].funding).toMatchObject({ investment_income: 1000, ending_cash: 0 });
    expect(result.timeline.flatMap(entry => entry.step.sales)).toEqual([]);
  });

  it.each([[0, "unfunded"], [0.1, "horizon"]] as const)(
    "keeps an affordable locked benefit when %s weekly income cannot reach the target within the forecast", (income, status) => {
      const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
        budget: 100, additionalIncomePerWeek: income, lockedStockIds: new Set([2]),
      }), 2);
      expect(result.timeline[0].step.recommendation.row.stock_id).toBe(2);
      expect(result.timeline[0].purchase_at).toBe(START);
      expect(result.timeline[1].status).toBe(status);
      expect(result.timeline[1].purchase_at).toBeNull();
      expect(result.timeline.flatMap(entry => entry.step.sales)).toEqual([]);
    },
  );

  it("does not infer a delay when the target falls outside the purchase lookahead", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
      budget: 100, additionalIncomePerWeek: 70, lockedStockIds: new Set([2]),
    }), 1);
    expect(result.timeline[0].step.recommendation.row.stock_id).toBe(2);
    expect(result.timeline[0].purchase_at).toBe(START);
  });

  it("still buys a locked personal-benefit block when it is the savings target", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 100, 25, true), stock(2, 100, 10)], {
      budget: 100, lockedStockIds: new Set([1]),
    }), 1);
    expect(result.timeline[0].step.recommendation.row.stock_id).toBe(1);
    expect(result.timeline[0].purchase_at).toBe(START);
  });

  it("skips a personal-benefit round trip that earns no reward before being sold", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 100), stock(2, 100, 9, true)], {
      budget: 100, additionalIncomePerWeek: 7000,
    }), 3);
    expect(result.timeline[0].step.recommendation.row.stock_id).toBe(1);
    expect(result.timeline[0].purchase_at).toBeCloseTo(START + 0.9 * DAY, 5);
    expect(result.timeline[0].step.sales).toEqual([]);
  });

  it.each([
    ["a held personal block", true],
    ["a purchased cash block", false],
  ])("rejects a sub-day reward frequency for %s before creating payouts", (_label, personal) => {
    const fast = { ...stock(1, 100, 25, personal), frequency_days: 0.5 };
    const result = buildStockStrategyTimeline(input([fast, stock(2, 1000, 100)], {
      budget: 100, additionalIncomePerWeek: 70,
      ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: personal ? [{ stock_id: 1, shares: 100, bonus: null }] : [] },
    }), 3);
    expect(result.issues.join()).toContain("positive whole numbers of days");
    expect(result.timeline).toEqual([]);
    expect(result.weekly_investment_income).toBeNull();
  });

  it.each([0, 1.5])("rejects an invalid %s-day row cycle", frequency_days => {
    const result = buildStockStrategyTimeline(input([{ ...stock(1, 100, 25), frequency_days }], { budget: 100 }), 1);
    expect(result.issues.join()).toContain("positive whole numbers of days");
    expect(result.timeline).toEqual([]);
  });

  it("rejects fractional saved payout timing even when the row frequency is valid", () => {
    const result = buildStockStrategyTimeline(input([stock(1, 100, 25), stock(2, 25, 0.1)], {
      ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
        { stock_id: 1, shares: 100, bonus: { increment: 1, available: false, progress: 0, frequency: 0.5 } },
      ] },
    }), 1);
    expect(result.issues.join()).toContain("positive whole numbers of days");
    expect(result.timeline).toEqual([]);
  });

  it("uses the same valid daily cycle for first payouts, repeated payouts and weekly income", () => {
    const daily = { ...stock(1, 100, 175), frequency_days: 1, benefit_value: 25 };
    const result = buildStockStrategyTimeline(input([daily, stock(2, 25, 0.1), stock(3, 100, 0.1)], {
      budget: 100, lockedStockIds: new Set([1, 2]), savingsTargetLimit: 3,
    }), 3);
    expect(result.issues).toEqual([]);
    expect(result.timeline[0].purchase_at).toBe(START);
    expect(result.timeline[0].weekly_investment_income_after).toBe(175);
    const firstPayout = Math.floor(START / DAY) * DAY + DAY;
    expect(result.timeline[1].purchase_at).toBe(firstPayout);
    const payouts = result.timeline.flatMap(entry => entry.funding?.payouts ?? []).filter(event => event.id === "stock:1");
    expect(payouts.map(event => event.at)).toEqual([0, 1, 2, 3, 4].map(day => firstPayout + day * DAY));
    expect(payouts.every(event => event.amount === 25)).toBe(true);
  });

  it("does not credit an existing personal block's imminent reward to a new mid-cycle upgrade", () => {
    const first = stock(2, 100, 100, true);
    const upgrade = { ...first, row_id: "stock:2:2", increment: 2, required_shares: 200, total_shares_required: 300,
      increment_cost: 200, total_cost: 300, roi_percent: first.roi_percent / 2 };
    const result = buildStockStrategyTimeline(input([stock(1, 1000, 600), first, upgrade], {
      budget: 200, additionalIncomePerWeek: 7000,
      ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
        { stock_id: 2, shares: 100, bonus: { increment: 1, available: false, progress: 6, frequency: 7 } },
      ] },
    }), 2);
    expect(result.timeline[0].step.recommendation.row.stock_id).toBe(1);
    expect(result.timeline[0].purchase_at).toBeCloseTo(START + 0.7001 * DAY, 5);
    expect(result.timeline[0].non_cash_payouts).toMatchObject([{ id: "stock:2", reward_count: 1, amount: 100 }]);
    expect(result.timeline[0].funding?.investment_income).toBe(0);
  });
});
