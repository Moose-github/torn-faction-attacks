import { describe, expect, it } from "vitest";
import type { StockInvestmentRoiRow } from "../api/types";
import { buildStockStrategyTimeline, type StockStrategyTimelineInput } from "./stockStrategyTimeline";

const DAY = 86_400;
const START = Date.UTC(2026, 9, 24, 12) / 1000;

/** A block of a stock paying weekly; shares cost $1, so share counts are also prices. */
function block(id: number, increment: number, cost: number, heldBefore: number, payout: number): StockInvestmentRoiRow {
  const annual = payout * 365 / 7;
  return {
    investment_type: "stock", row_id: `stock:${id}:${increment}`, stock_id: id, acronym: `S${id}`, name: `Stock ${id}`,
    increment, required_shares: cost, total_shares_required: heldBefore + cost, latest_price: 1,
    increment_cost: cost, total_cost: heldBefore + cost, benefit_key: "cash:test", benefit_description: "Cash",
    valuation_source: "cash", frequency_days: 7, benefit_value: payout, annual_return: annual,
    days_to_break_even: cost * 365 / annual, roi_percent: annual / cost * 100,
  };
}

/** Plan one purchase, so that only the swap rule decides how it is funded. */
function firstPurchase(rows: StockInvestmentRoiRow[], shares: number, increment: number, budget: number, additionalIncomePerWeek: number) {
  const input: StockStrategyTimelineInput = {
    rows, budget, additionalIncomePerWeek, cityBankActive: false, asOf: START, negligibleGain: 0, minimumRoi: null, affordableOnly: false,
    excludedPurchaseRowIds: new Set(rows.filter(row => row.stock_id === 1).map(row => row.row_id)),
    ownedSnapshot: { refreshed_at: START, city_bank: null, stocks: [
      { stock_id: 1, shares, bonus: { available: false, increment, progress: 6, frequency: 7 } },
    ] },
  };
  const [purchase] = buildStockStrategyTimeline(input, 1).timeline;
  expect(purchase.step.recommendation.row.row_id).toBe("stock:2:1");
  return purchase;
}

describe("selling a better block to buy a worse one", () => {
  const better = block(1, 1, 100, 0, 5);
  const target = block(2, 1, 1000, 0, 15);

  it("waits a day for cash instead of selling a better block", () => {
    const purchase = firstPurchase([better, target], 100, 1, 905, 700);
    expect(purchase.step.sales).toEqual([]);
    expect(purchase.purchase_at! - START).toBeGreaterThan(0);
    expect(purchase.purchase_at! - START).toBeLessThan(DAY);
  });

  it("still sells the better block when waiting for cash would take weeks", () => {
    const purchase = firstPurchase([better, target], 100, 1, 905, 7);
    expect(purchase.purchase_at).toBe(START);
    expect(purchase.step.sales).toMatchObject([{ stock_id: 1 }]);
  });

  it("sells a worse second block while keeping the better first block of the same stock", () => {
    const first = block(1, 1, 100, 0, 1.4);
    const second = block(1, 2, 200, 100, 1.4);
    const middling = block(2, 1, 1000, 0, 9.6);
    expect(first.roi_percent).toBeGreaterThan(middling.roi_percent);
    expect(second.roi_percent).toBeLessThan(middling.roi_percent);
    const purchase = firstPurchase([first, second, middling], 300, 2, 750, 700);
    expect(purchase.step.sales).toHaveLength(1);
    expect(purchase.step.sales[0].retained_shares).toBeGreaterThanOrEqual(100);
    expect(purchase.purchase_at! - START).toBeLessThan(DAY);
  });

  it("does not delay a purchase funded only by worse blocks", () => {
    const worse = block(1, 1, 100, 0, 0.5);
    const purchase = firstPurchase([worse, target], 100, 1, 905, 700);
    expect(purchase.purchase_at).toBe(START);
    expect(purchase.step.sales).toMatchObject([{ stock_id: 1 }]);
  });
});
