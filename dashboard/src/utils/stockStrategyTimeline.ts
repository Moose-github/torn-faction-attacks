import { cityBankPrincipal, type OwnedStockSnapshot } from "./ownedStocks";
import { applyImportedCityBankReturn, bankReturnProtectedStockIds } from "./cityBankValuation";
import { isNonCashStockBenefit } from "./stockBenefitCash";
import {
  DEFAULT_STOCK_STRATEGY_STEP_LIMIT, STOCK_SELL_FEE_RATE, isFhgTciHybridRow, nextScheduledStockStrategyStep, recommendStockBuys, strategyStepSellsBetterBlock,
  type StockBuyRecommendation, type StockBuyRecommendationInput, type StockInvestmentRecommendationRow, type StockStrategySale, type StockStrategyStep,
} from "./stockRecommendations";

const DAY = 86_400;
const WEEK = 7 * DAY;
const YEAR = 365 * DAY;
const FORECAST_HORIZON = 5 * YEAR;
const TCI = "city_bank:tci_bonus";
const EPSILON = 0.00001;
const MAX_RECOMMENDATIONS = 9;
/** Extra purchases simulated so that plans of different lengths can be valued on the same date. */
const COMPARISON_EXTRA_STEPS = 10;
/** A simpler plan must also hold up this long after the displayed path ends, without further trades. */
const COMPARISON_FOLLOW_UP = 90 * DAY;
/** How long a purchase may be put off to keep better blocks before the plans are compared anyway. */
const MAX_SWAP_DELAY = 180 * DAY;
/** Gains and losses below this are not worth the user's time to act on. */
export const NEGLIGIBLE_STOCK_STRATEGY_GAIN = 1_000_000;
export const DEFAULT_STOCK_STRATEGY_SAVINGS_TARGETS = 2;
export const MAX_STOCK_STRATEGY_SAVINGS_TARGETS = 5;

export type StockStrategyPayout = {
  id: string; label: string; at: number; amount: number; reward_count: number; estimated: boolean;
  basis?: "imported_bank" | "generic_bank";
};
export type StockStrategyFundingSource = {
  id: string; label: string; amount: number; reward_count: number; payout_count: number;
  first_at: number; last_at: number; estimated: boolean; averaged: boolean;
  basis?: "imported_bank" | "generic_bank";
  confirmed_amount: number;
  estimated_amount: number;
};
export type StockStrategyFunding = {
  starting_cash: number;
  sales: StockStrategySale[];
  investment_income: number;
  investment_income_sources: StockStrategyFundingSource[];
  payouts: StockStrategyPayout[];
  additional_income: number;
  total_available: number;
  purchase_cost: number;
  ending_cash: number;
};
export type StockStrategyTiming = {
  step: StockStrategyStep;
  savings_target: StockBuyRecommendation;
  purchase_at: number | null;
  status: "scheduled" | "unfunded" | "horizon";
  wait_weeks: number | null;
  elapsed_weeks: number | null;
  weekly_investment_income_after: number | null;
  weekly_total_income_after: number | null;
  funding: StockStrategyFunding | null;
  /** Personal benefits earned at their configured values, never credited as cash. */
  non_cash_payouts?: StockStrategyPayout[];
};
export type StockStrategySavingsTarget = {
  recommendation: StockBuyRecommendation;
  cash_shortfall: number;
  purchase_at: number | null;
  status: "scheduled" | "unfunded" | "horizon" | "not_scheduled";
};
/** Why the displayed path stops; null when issues prevent a forecast. */
export type StockStrategyEndReason = "step_limit" | "savings_targets" | "unfunded" | "horizon" | "no_options";
export type StockStrategyForecast = {
  as_of: number | null;
  issues: string[];
  warnings: string[];
  weekly_investment_income: number | null;
  timeline: StockStrategyTiming[];
  savings_target: StockStrategySavingsTarget | null;
  end_reason: StockStrategyEndReason | null;
};
export type StockStrategyTimelineInput = StockBuyRecommendationInput & {
  /** Unix seconds; supplied by the caller so simulation is deterministic. */
  asOf: number;
  additionalIncomePerWeek: number;
  privateIslandCount?: number;
  /** The displayed path ends at this savings target; defaults to two. */
  savingsTargetLimit?: number;
  /** Ignore purchases, swaps and replans worth less than this; defaults to $1m. */
  negligibleGain?: number;
};

type StockRow = StockInvestmentRecommendationRow & { stock_id: number; increment: number; total_shares_required: number };
type StockSchedule = {
  rows: StockRow[]; increment: number; frequency: number; next: number; cycleStart: number; passive: boolean; nonCash: boolean;
};
/** Changes to the planner's default purchase choices. */
type StrategyReplan = {
  /** Rows not to buy next, keyed by the purchases already made. */
  exclusions: ReadonlyMap<string, ReadonlySet<string>>;
  /** Opening purchases to repeat, no earlier than their dates, before planning freely. */
  fixed: readonly { rowId: string; notBefore: number }[];
  /** Stocks not to sell before the given date. */
  kept?: { stockIds: ReadonlySet<number>; until: number };
  /** Rows to buy without selling any block that returns more. */
  keepBetterFor?: ReadonlySet<string>;
};
type PlannedStrategy = { replan: StrategyReplan; result: StockStrategyForecast };
/** A forecast with the plan's total worth on the requested date, and after holding everything for the follow-up period. */
type ValuedForecast = StockStrategyForecast & { wealth: number[]; idle_cash: number };
type BankSchedule = { principal: number; duration: number; next: number; profit: number; estimated: boolean };

export function annualIncomeToWeekly(annualIncome: number): number { return annualIncome * 7 / 365; }

/** Schedule payout events, retain surplus cash and select sales only at execution. */
export function buildStockStrategyTimeline(input: StockStrategyTimelineInput, limit = DEFAULT_STOCK_STRATEGY_STEP_LIMIT): StockStrategyForecast {
  const negligible = negligibleGain(input);
  let replan: StrategyReplan = { exclusions: new Map(), fixed: [] };
  let result: StockStrategyForecast = simulateStockStrategyTimeline(input, limit, replan);
  // Re-plan from the original holdings, so skipping a round trip also restores
  // its fees, payout progress and the correct cost of completing later blocks.
  for (let pass = 0; pass < limit; pass++) {
    let improved = false;
    // A locked personal-benefit purchase cannot fund the target, but can still
    // earn value while waiting for the same bank or stock payout. Only defer it
    // when a replay without it earns more over the period this plan covers.
    // Every purchase counts, so later blocks arriving sooner weigh against the
    // benefit value given up. A plan cut off by the step limit is only known up
    // to its last purchase, and both plans are valued up to that same date.
    const knownUntil = result.end_reason === "step_limit"
      ? result.timeline[result.timeline.length - 1].purchase_at!
      : (result.as_of ?? 0) + FORECAST_HORIZON;
    for (let purchaseIndex = 0; purchaseIndex < result.timeline.length; purchaseIndex++) {
      const purchase = result.timeline[purchaseIndex];
      const row = purchase.step.recommendation.row;
      if (purchase.status !== "scheduled" || row.row_id === purchase.savings_target.row.row_id
        || row.stock_id === null || !input.lockedStockIds?.has(row.stock_id) || !isNonCashStockBenefit(row)) continue;
      // Nothing is known after the final purchase of a truncated path.
      if (purchase.purchase_at! >= knownUntil) continue;
      const trialReplan = withoutPurchase(replan, result.timeline, purchaseIndex);
      const trial = simulateStockStrategyTimeline(input, limit, trialReplan);
      if (accruedValue(trial.timeline, knownUntil) <= accruedValue(result.timeline, knownUntil) + negligible + EPSILON) continue;
      replan = trialReplan;
      result = trial;
      improved = true;
      break;
    }
    if (improved) continue;
    const unproductive = unproductiveStockPurchases(result, input.rows, negligible);
    for (const { purchaseIndex, saleIndex } of unproductive) {
      const replacement = result.timeline[saleIndex];
      // Without the purchase the planner may find a better path, or wander into a
      // worse one. Keeping every later purchase on its existing date is the safe
      // fallback: the unspent cash buys the same blocks without a wasted sale fee.
      const freeReplan = withoutPurchase(replan, result.timeline, purchaseIndex);
      let bestValue = -Infinity;
      let best: { replan: StrategyReplan; result: StockStrategyForecast } | null = null;
      for (const trialReplan of [freeReplan, keepingLaterPurchases(replan, result.timeline, purchaseIndex)]) {
        const trial = simulateStockStrategyTimeline(input, limit, trialReplan);
        // A new path that only swaps one wasted purchase for another makes no progress.
        if (trialReplan === freeReplan && unproductiveStockPurchases(trial, input.rows, negligible).length >= unproductive.length) continue;
        const directIndex = trial.timeline.findIndex((entry, index) => index >= purchaseIndex && entry.status === "scheduled"
          && entry.step.recommendation.row.row_id === replacement.step.recommendation.row.row_id);
        const direct = trial.timeline[directIndex];
        if (!direct) continue;
        // Keep an intermediary when skipping it noticeably delays the destination,
        // sacrifices benefit value, or leaves less cash income for later purchases.
        const delay = direct.purchase_at! - replacement.purchase_at!;
        if ((delay > EPSILON && delay / YEAR * replacement.step.recommendation.annual_return > negligible)
          || annualGainThrough(trial.timeline, directIndex) + negligible + EPSILON < annualGainThrough(result.timeline, saleIndex)
          || direct.weekly_investment_income_after! + annualIncomeToWeekly(negligible) + EPSILON < replacement.weekly_investment_income_after!) continue;
        const value = accruedValue(trial.timeline, knownUntil);
        if (best && value <= bestValue + negligible + EPSILON) continue;
        bestValue = value;
        best = { replan: trialReplan, result: trial };
      }
      if (best) {
        ({ replan, result } = best);
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  let plan: PlannedStrategy = { replan, result };
  const testedSwaps = new Set<string>();
  // Remove repeated trades first, so that blocks the plan never needed are not
  // protected. Keeping a block can leave another repeated trade behind, and
  // removing that can bring a new swap into view. Each swap is tested once.
  for (;;) {
    plan = withFewerReversals(input, limit, plan);
    const withoutReversals = plan;
    plan = withWorthwhileSwaps(input, limit, plan, testedSwaps);
    if (plan === withoutReversals) break;
  }
  return finishStockStrategyForecast(plan.result, input.savingsTargetLimit);
}

/**
 * Selling a block to buy one that returns less only makes sense when the new
 * block is worth having sooner. Compare each such swap with keeping the better
 * blocks, which means waiting for more cash or buying something else first, and
 * keep them unless the swap comes out clearly ahead.
 */
function withWorthwhileSwaps(input: StockStrategyTimelineInput, limit: number, plan: PlannedStrategy, tested: Set<string>): PlannedStrategy {
  const negligible = negligibleGain(input);
  const steps = limit + COMPARISON_EXTRA_STEPS;
  for (let index = 0; index < Math.min(plan.result.timeline.length, MAX_RECOMMENDATIONS); index++) {
    const entry = plan.result.timeline[index];
    const { recommendation } = entry.step;
    const rowId = recommendation.row.row_id;
    if (entry.status !== "scheduled" || tested.has(rowId) || !strategyStepSellsBetterBlock(entry.step, input.rows)) continue;
    tested.add(rowId);
    // Both plans repeat the purchases up to this point, then plan freely.
    const swap: StrategyReplan = { ...plan.replan, fixed: fixedPurchases(plan.result.timeline.slice(0, index + 1)) };
    const keep: StrategyReplan = { ...plan.replan, fixed: fixedPurchases(plan.result.timeline.slice(0, index)),
      keepBetterFor: new Set([...(plan.replan.keepBetterFor ?? []), rowId]) };
    const keptResult = simulateStockStrategyTimeline(input, steps, keep);
    const delayed = keptResult.timeline
      .find((later, position) => position >= index && reachesSavingsTarget(later, recommendation));
    // Compare once both plans own the block, or after a long enough wait.
    const until = Math.min(delayed?.purchase_at ?? Infinity, entry.purchase_at! + MAX_SWAP_DELAY);
    const value = (trial: StrategyReplan) => {
      const { wealth, idle_cash } = simulateStockStrategyTimeline(input, steps, trial, until);
      // Cash left over at that point can still earn about what this block does.
      return wealth[1] + idle_cash * recommendation.ranking_roi_percent / 100 * COMPARISON_FOLLOW_UP / YEAR;
    };
    if (value(swap) > value(keep) + negligible) continue;
    plan = { replan: keep, result: withinLimit(keptResult, limit) };
    index--; // A different purchase may now come first.
  }
  return plan;
}

/** Drop the extra purchases that were only simulated to compare plans. */
function withinLimit({ wealth: _wealth, idle_cash: _idleCash, ...result }: ValuedForecast, limit: number): StockStrategyForecast {
  return result.timeline.length > limit ? { ...result, timeline: result.timeline.slice(0, limit), end_reason: "step_limit" } : result;
}

/**
 * Selling a block and buying it back restarts its reward cycle for little or no
 * gain. Remove such trades when the plan ends up worth the same without them,
 * counting only rewards received and progress in cycles still running.
 */
function withFewerReversals(input: StockStrategyTimelineInput, limit: number, plan: PlannedStrategy): PlannedStrategy {
  const { replan, result: original } = plan;
  const last = original.timeline.slice(0, MAX_RECOMMENDATIONS).filter(entry => entry.status === "scheduled").pop();
  if (!last) return plan;
  const negligible = negligibleGain(input);
  // Compare plans over the same dates: a shorter plan shows later purchases too,
  // and their trades must not count against it.
  const until = last.purchase_at!;
  const within = (entry: StockStrategyTiming) => entry.status === "scheduled" && entry.purchase_at! <= until;
  if (reversedStocks(original.timeline.filter(within)).length === 0) return plan;
  const run = (trial: StrategyReplan) => {
    const result = simulateStockStrategyTimeline(input, limit + COMPARISON_EXTRA_STEPS, trial, until);
    return { replan: trial, result, reversed: reversedStocks(result.timeline.filter(within)) };
  };
  const start = run(replan);
  let best = start;
  // Each accepted plan has fewer reversals than the last, so this always ends.
  for (;;) {
    const { timeline } = best.result;
    const soldLater = (entry: StockStrategyTiming, index: number) => timeline.slice(index + 1)
      .some(later => within(later) && later.step.sales.some(sale => sale.stock_id === entry.step.recommendation.row.stock_id));
    // Later purchases are planned afresh once the compared ones are settled.
    const without = (drop: (entry: StockStrategyTiming, index: number) => boolean): StrategyReplan =>
      ({ ...best.replan, fixed: fixedPurchases(timeline.filter((entry, index) => within(entry) && !drop(entry, index))) });
    const trials: StrategyReplan[] = [without(soldLater)];
    for (const id of new Set(best.reversed)) {
      const stockIds = new Set([...(best.replan.kept?.stockIds ?? []), id]);
      trials.push(
        without((entry, index) => entry.step.recommendation.row.stock_id === id && soldLater(entry, index)),
        { ...best.replan, fixed: [], kept: { stockIds, until } },
      );
    }
    timeline.forEach((entry, index) => {
      if (within(entry) && best.reversed.includes(entry.step.recommendation.row.stock_id ?? -1)) {
        trials.push(withoutPurchase(best.replan, timeline, index), without((_, other) => other === index));
      }
    });
    let next: typeof best | null = null;
    for (const trial of trials) {
      const candidate = run(trial);
      if (candidate.reversed.length >= best.reversed.length
        || candidate.result.wealth.some((value, index) => value + negligible < start.result.wealth[index])) continue;
      if (!next || candidate.reversed.length < next.reversed.length
        || (candidate.reversed.length === next.reversed.length && candidate.result.wealth[1] > next.result.wealth[1])) next = candidate;
    }
    if (!next) break;
    best = next;
  }
  return best === start ? plan : { replan: best.replan, result: simulateStockStrategyTimeline(input, limit, best.replan) };
}

/** One entry for each time a plan sells a stock it bought, or buys back a stock it sold. */
function reversedStocks(timeline: StockStrategyTiming[]): number[] {
  const lastTrade = new Map<number, "buy" | "sell">();
  const reversed: number[] = [];
  const trade = (id: number | null, kind: "buy" | "sell") => {
    if (id === null) return;
    if (lastTrade.has(id) && lastTrade.get(id) !== kind) reversed.push(id);
    lastTrade.set(id, kind);
  };
  for (const { step } of timeline) {
    for (const sale of step.sales) trade(sale.stock_id, "sell");
    trade(step.recommendation.row.stock_id, "buy");
  }
  return reversed;
}

function simulateStockStrategyTimeline(
  input: StockStrategyTimelineInput,
  limit: number,
  replan: StrategyReplan,
  /** Value the plan on this date and plan no further. */
  valueAt: number | null = null,
): ValuedForecast {
  const negligible = negligibleGain(input);
  const snapshot = input.ownedSnapshot;
  const result: ValuedForecast = { wealth: [], idle_cash: 0, as_of: snapshot?.refreshed_at || null, issues: [], warnings: [], weekly_investment_income: null, timeline: [], savings_target: null, end_reason: null };
  if (!snapshot || snapshot.refreshed_at <= 0 || utcDay(snapshot.refreshed_at) !== utcDay(input.asOf) || snapshot.refreshed_at > input.asOf) {
    result.issues.push("Refresh owned stocks today (UTC) to calculate payout dates. Historical collections are not assumed.");
    return result;
  }
  if (input.rows.some(row => row.investment_type === "stock" && !validStockFrequency(row.frequency_days))
    || snapshot.stocks.some(stock => stock.bonus?.frequency != null && !validStockFrequency(stock.bonus.frequency))) {
    result.issues.push("Stock reward cycles must be positive whole numbers of days. Refresh stock data or import a valid planner file.");
    return result;
  }
  if (snapshot.city_bank === undefined) result.issues.push("Refresh owned stocks to load City Bank details before forecasting; the bank request may have failed.");
  if (input.cityBankActive && snapshot.city_bank === null) result.issues.push("City Bank is marked active, but the API reports no deposit. Clear the active setting or refresh owned stocks.");
  const nonCashRowIds = new Set(input.rows.filter(isNonCashStockBenefit).map(row => row.row_id));
  // Investment decisions must count the value of every benefit, including
  // custom personal-resource values. Cash eligibility belongs to the payout
  // schedule, not the valuations used to rank sales and calculate annual gains.
  const rows = input.rows.filter((row) => !isFhgTciHybridRow(row))
    .map((row) => applyImportedCityBankReturn(row, snapshot.city_bank));
  const protectedIds = bankReturnProtectedStockIds(rows, snapshot.city_bank);
  const lockedStockIds = new Set([...(input.lockedStockIds ?? []), ...protectedIds]);
  const stockRows = new Map<number, StockRow[]>();
  for (const row of rows) {
    if (row.stock_id !== null && row.increment !== null && row.total_shares_required !== null) {
      stockRows.set(row.stock_id, [...(stockRows.get(row.stock_id) ?? []), row as StockRow]);
    }
  }
  for (const group of stockRows.values()) group.sort((a, b) => a.increment - b.increment);
  const holdings = new Map(snapshot.stocks.map((position) => [position.stock_id, position.shares]));
  const schedules = new Map<number, StockSchedule>();
  const start = snapshot.refreshed_at;
  let now = start;
  const end = start + FORECAST_HORIZON;
  let cash = nonNegative(input.budget ?? 0);
  let openingCash = cash;
  let previousPurchase = start;
  let additional = 0;
  let payouts: StockStrategyPayout[] = [];
  let nonCashPayouts: StockStrategyPayout[] = [];
  let sources = new Map<string, StockStrategyFundingSource>();
  const weeklyAdditional = nonNegative(input.additionalIncomePerWeek);
  const rentalRow = rows.find((row) => row.investment_type === "private_island");
  let rentalAnnual = (rentalRow?.annual_return ?? 0) * nonNegative(input.privateIslandCount ?? 0);
  const bankRow = rows.find((row) => row.investment_type === "city_bank");
  const importedBank = snapshot.city_bank;
  let bank: BankSchedule | null = importedBank ? {
    principal: cityBankPrincipal(importedBank), duration: importedBank.duration, next: Math.max(start, importedBank.until),
    profit: importedBank.profit, estimated: false,
  } : null;

  const coveredIncrement = (id: number) => Math.max(0, ...(stockRows.get(id) ?? [])
    .filter((row) => (holdings.get(id) ?? 0) >= row.total_shares_required).map((row) => row.increment));
  const payoutValue = (schedule: StockSchedule) => schedule.rows.filter((row) => row.increment <= schedule.increment)
    .reduce((total, row) => total + row.benefit_value, 0);

  for (const position of snapshot.stocks) {
    const group = stockRows.get(position.stock_id);
    if (!group) continue; // Unvalued/passive benefits are not cash sources in the ROI table.
    const nonCash = nonCashRowIds.has(group[0].row_id);
    if (importedBank && group[0].benefit_key === TCI) continue; // The imported bank return already contains any applied bonuses.
    const count = coveredIncrement(position.stock_id);
    if (!count) continue;
    const bonus = position.bonus;
    const passive = group[0].benefit_key === TCI;
    const ready = bonus?.available === true || Boolean(passive && bonus && bonus.progress !== null && bonus.frequency !== null && bonus.progress === bonus.frequency);
    const frequency = bonus?.frequency ?? (ready ? (passive ? 7 : group[0].frequency_days) : null);
    if (!bonus || (!passive && (bonus.increment === null || bonus.increment <= 0 || bonus.increment > count)) || frequency === null || frequency <= 0
      || (!ready && (bonus.progress === null || bonus.progress < 0 || bonus.progress >= frequency || (!passive && bonus.available === null)))) {
      if (nonCash) {
        // Missing personal-benefit timing must not block cash forecasting. Start
        // a fresh cycle conservatively when comparing later purchases and sales.
        schedules.set(position.stock_id, { rows: group, increment: count, passive: false, nonCash: true,
          frequency: group[0].frequency_days, cycleStart: utcDay(start), next: utcDay(start) + group[0].frequency_days * DAY });
        continue;
      }
      if (passive) {
        result.warnings.push(`${group[0].acronym ?? group[0].name}: activation timing is unavailable; future bank estimates exclude this bonus.`);
        continue;
      }
      result.issues.push(`${group[0].acronym ?? group[0].name}: payout timing is missing or incompatible with these holdings. Refresh owned stocks and clear conflicting manual ownership.`);
      continue;
    }
    schedules.set(position.stock_id, {
      rows: group, increment: passive ? count : bonus.increment!, frequency, passive, nonCash,
      cycleStart: utcDay(start) - (bonus.progress ?? 0) * DAY,
      next: ready ? (passive ? Infinity : start) : utcDay(start) + (frequency - bonus.progress!) * DAY,
    });
  }
  if (input.rows.some(isFhgTciHybridRow) || input.fhgTciHybridActive) result.warnings.push("The FHG/TCI hybrid is excluded. FHG rewards and bank returns are modelled separately.");
  if (rentalAnnual > 0) result.warnings.push("Private Island rent is an averaged estimate; stock rewards and bank interest use payout dates.");
  if (nonCashRowIds.size > 0) result.warnings.push("Energy, nerve, happiness and ammunition rewards are not cash. Their configured values count in purchase recommendations, sale comparisons and annual gains. Only cash and sellable rewards fund future purchases.");
  if (importedBank && protectedIds.some((id) => (holdings.get(id) ?? 0) > 0)) result.warnings.push("The bank forecast repeats your imported return without adding TCI again. Owned TCI is kept while assuming the same bank bonuses.");
  if (result.issues.length) return result;

  function estimatedBankProfit(principal: number, duration: number): number {
    if (importedBank) return importedBank.profit;
    let annual = bankRow?.annual_return ?? 0;
    for (const [id, schedule] of schedules) {
      if (schedule.passive && coveredIncrement(id) > 0 && schedule.next === Infinity) annual += schedule.rows[0].annual_return;
    }
    return annual * principal / (bankRow?.increment_cost || 1) * duration / 365;
  }
  function weeklyIncome(): number {
    let annual = rentalAnnual;
    for (const [id, schedule] of schedules) {
      if (!schedule.passive && !schedule.nonCash) annual += schedule.rows.filter((row) => row.increment <= coveredIncrement(id))
        .reduce((total, row) => total + row.benefit_value * 365 / schedule.frequency, 0);
    }
    if (bank) annual += bank.profit * 365 / bank.duration;
    return annualIncomeToWeekly(annual);
  }
  function credit(event: StockStrategyPayout, averaged = false): void {
    if (event.amount <= 0) return;
    cash += event.amount;
    if (!averaged) payouts.push(event);
    const old = sources.get(event.id);
    sources.set(event.id, {
      id: event.id, label: event.label, amount: (old?.amount ?? 0) + event.amount,
      reward_count: (old?.reward_count ?? 0) + event.reward_count,
      payout_count: (old?.payout_count ?? 0) + (averaged ? 0 : 1),
      first_at: old?.first_at ?? event.at, last_at: event.at,
      estimated: (old?.estimated ?? false) || event.estimated, averaged,
      basis: event.basis,
      confirmed_amount: (old?.confirmed_amount ?? 0) + (event.estimated ? 0 : event.amount),
      estimated_amount: (old?.estimated_amount ?? 0) + (event.estimated ? event.amount : 0),
    });
  }
  function processPayouts(): void {
    // Passive activation happens before a bank renewal at the same timestamp.
    for (const schedule of schedules.values()) if (schedule.passive && schedule.next <= now) schedule.next = Infinity;
    for (const [id, schedule] of schedules) {
      if (schedule.passive) continue;
      const row = schedule.rows[0];
      // The clock follows cash availability, so several personal-benefit cycles
      // can elapse between purchases without changing when cash becomes available.
      while (schedule.next <= now) {
        const payout = { id: `stock:${id}`, label: `${row.acronym ?? row.name}: ${row.benefit_description.replace(/^1x\s+/i, "")}`,
          at: schedule.next, amount: payoutValue(schedule), reward_count: schedule.increment, estimated: true };
        if (schedule.nonCash) {
          nonCashPayouts.push(payout);
          personalBenefits += payout.amount;
        } else credit(payout);
        schedule.increment = coveredIncrement(id);
        schedule.cycleStart = utcDay(schedule.next);
        // Validated whole-day cycles advance on UTC boundaries and use the same
        // frequency for the first payout, later payouts and reported income.
        schedule.next = schedule.cycleStart + schedule.frequency * DAY;
      }
    }
    if (bank && bank.next <= now) {
      credit({ id: "city_bank", label: "City Bank interest", at: now, amount: bank.profit, reward_count: 1, estimated: bank.estimated,
        basis: importedBank ? "imported_bank" : "generic_bank" });
      bank.profit = estimatedBankProfit(bank.principal, bank.duration);
      bank.next = now + bank.duration * DAY;
      bank.estimated = true;
    }
  }
  function refreshSchedule(id: number, purchase: boolean): void {
    const group = stockRows.get(id);
    if (!group) { schedules.delete(id); return; }
    const count = coveredIncrement(id);
    const old = schedules.get(id);
    if (!count) { schedules.delete(id); return; }
    if (!old || (!purchase && count < old.increment)) {
      const passive = group[0].benefit_key === TCI;
      const frequency = passive ? 7 : group[0].frequency_days;
      schedules.set(id, { rows: group, increment: count, passive, frequency, nonCash: nonCashRowIds.has(group[0].row_id),
        cycleStart: utcDay(now), next: utcDay(now) + frequency * DAY });
      if (old) result.warnings.push(`${group[0].acronym ?? group[0].name}: a sale interrupts the active entitlement; the remaining cycle is conservatively restarted.`);
    } else if (purchase && !old.passive && utcDay(now) === old.cycleStart) {
      // No daily progress in the cycle yet: new blocks join this cycle.
      old.increment = count;
    }
  }
  result.weekly_investment_income = weeklyIncome();
  let purchasedAssets = 0;
  let personalBenefits = 0;
  /** Everything owned at `at`, assuming no trades since `now`; a cycle in progress counts in proportion. */
  function wealthAt(at: number): number {
    let wealth = cash + (weeklyAdditional / WEEK + rentalAnnual / YEAR) * (at - now) + purchasedAssets + personalBenefits;
    for (const [id, shares] of holdings) wealth += shares * (stockRows.get(id)?.[0].latest_price ?? 0);
    for (const schedule of schedules.values()) {
      if (!schedule.passive) wealth += payoutValue(schedule) * Math.max(0, at - schedule.cycleStart) / (schedule.frequency * DAY);
    }
    if (bank) wealth += bank.profit * Math.max(0, 1 - (bank.next - at) / (bank.duration * DAY));
    return wealth;
  }
  function recordWealthBefore(next: number): void {
    if (valueAt === null || result.wealth.length > 0 || valueAt >= next) return;
    let annualIncome = weeklyIncome() * 365 / 7;
    for (const schedule of schedules.values()) if (schedule.nonCash) annualIncome += payoutValue(schedule) * 365 / schedule.frequency;
    const wealth = wealthAt(valueAt);
    result.idle_cash = cash + (weeklyAdditional / WEEK + rentalAnnual / YEAR) * (valueAt - now);
    result.wealth = [wealth, wealth + annualIncome * COMPARISON_FOLLOW_UP / YEAR];
  }
  const nextCashPayout = () => Math.min(bank?.next ?? Infinity,
    ...[...schedules.values()].filter(schedule => !schedule.nonCash).map(schedule => schedule.next));
  const completed: StockStrategyStep[] = [];
  const fixed = [...replan.fixed];
  while (result.timeline.length < limit) {
    processPayouts();
    const currentSnapshot: OwnedStockSnapshot = { ...snapshot, stocks: [...holdings].map(([stock_id, shares]) => ({ stock_id, shares, bonus: null })) };
    const prefix = strategyPurchasePrefix(completed);
    const unavailableRowIds = new Set(input.excludedPurchaseRowIds);
    for (const row of rows) if (row.annual_return < negligible) unavailableRowIds.add(row.row_id);
    if (!bank || importedBank) for (const row of rows) {
      if (row.benefit_key === TCI) unavailableRowIds.add(row.row_id);
    }
    const excludedPurchaseRowIds = new Set([...unavailableRowIds, ...(replan.exclusions.get(prefix) ?? [])]);
    // TCI earns no return without a deposit, but unlocked shares remain saleable.
    const saleRows = bank ? rows : rows.map((row) => row.benefit_key === TCI
      ? { ...row, benefit_value: 0, annual_return: 0, roi_percent: 0, days_to_break_even: Infinity } : row);
    const keptStockIds = replan.kept && now <= replan.kept.until ? new Set([...lockedStockIds, ...replan.kept.stockIds]) : lockedStockIds;
    let stepInput = { ...input, rows: saleRows, lockedStockIds: keptStockIds, keepBetterBlocksFor: replan.keepBetterFor, excludedPurchaseRowIds, minimumAnnualGain: negligible,
      ownedSnapshot: currentSnapshot, cityBankActive: bank !== null, budget: cash, fhgTciHybridActive: false,
      fhgTciHybridBaselineShares: undefined, fhgTciHybridReservedShares: undefined };
    let proposed: ReturnType<typeof nextScheduledStockStrategyStep> = null;
    let notBefore = now;
    while (!proposed && fixed.length > 0) {
      const { rowId } = fixed[0];
      const fixedInput = { ...stepInput, excludedPurchaseRowIds: new Set(rows.map(row => row.row_id)
        .filter(id => id !== rowId || unavailableRowIds.has(id))) };
      proposed = nextScheduledStockStrategyStep(fixedInput, completed, limit);
      if (!proposed) {
        // Already held: the dropped purchase had sold it, so it need not be bought back.
        fixed.shift();
        continue;
      }
      // The step is fixed, but it still belongs to the best overall savings target.
      proposed.savings_target = recommendStockBuys({ ...stepInput, affordableOnly: false, budget: null }, 1)[0] ?? proposed.savings_target;
      stepInput = fixedInput;
      notBefore = fixed[0].notBefore;
    }
    proposed ??= nextScheduledStockStrategyStep(stepInput, completed, limit);
    if (!proposed) { result.end_reason = "no_options"; break; }
    if (!result.savings_target) result.savings_target = {
      recommendation: proposed.savings_target,
      cash_shortfall: Math.max(0, proposed.savings_target.estimated_cost - cash),
      purchase_at: null, status: "not_scheduled",
    };
    const needsCash = proposed.extra_cash_needed > EPSILON;
    if (needsCash || now < notBefore) {
      const continuousPerSecond = weeklyAdditional / WEEK + rentalAnnual / YEAR;
      let cashTarget = cash + proposed.extra_cash_needed;
      // Re-evaluate when another candidate becomes affordable between payout events.
      for (const candidate of recommendStockBuys({ ...stepInput, affordableOnly: false, budget: null }, Number.MAX_SAFE_INTEGER)) {
        if (candidate.estimated_cost > cash + EPSILON) cashTarget = Math.min(cashTarget, candidate.estimated_cost);
      }
      // Unix-second doubles can round a tiny wait back to `now`; always advance the clock.
      const nextCash = !needsCash ? notBefore : continuousPerSecond > 0 ? Math.max(now + 0.000001, now + (cashTarget - cash) / continuousPerSecond) : Infinity;
      const next = Math.min(nextCash, nextCashPayout());
      const futureStockIncome = [...schedules.values()].some((schedule) => !schedule.passive && !schedule.nonCash && schedule.rows.some((row) => row.benefit_value > 0));
      const futureBankIncome = bank && (bank.profit > 0 || (!importedBank && (bankRow?.annual_return ?? 0) > 0));
      if ((needsCash && !futureStockIncome && !futureBankIncome && continuousPerSecond <= 0) || next > end || !Number.isFinite(next)) {
        const status = !futureStockIncome && !futureBankIncome && continuousPerSecond <= 0 ? "unfunded" : "horizon";
        result.timeline.push({ step: proposed, savings_target: proposed.savings_target, purchase_at: null, status,
          wait_weeks: null, elapsed_weeks: null, weekly_investment_income_after: null, weekly_total_income_after: null, funding: null });
        result.end_reason = status;
        break;
      }
      recordWealthBefore(next);
      if (result.wealth.length > 0) break;
      const elapsed = next - now;
      const earned = weeklyAdditional * elapsed / WEEK;
      additional += earned;
      cash += earned;
      credit({ id: "private_island:rental", label: "Private Island rental income (averaged)", at: next,
        amount: rentalAnnual * elapsed / YEAR, reward_count: 0, estimated: true }, true);
      now = next;
      continue;
    }
    const totalAvailable = cash + proposed.sales.reduce((total, sale) => total + sale.sale_value, 0);
    const step = { ...proposed, starting_cash: cash, extra_cash_needed: 0, ending_cash: Math.max(0, totalAvailable - proposed.recommendation.estimated_cost) };
    for (const sale of step.sales) {
      if (sale.stock_id === null) continue;
      holdings.set(sale.stock_id, Math.max(0, (holdings.get(sale.stock_id) ?? 0) - sale.shares));
      refreshSchedule(sale.stock_id, false);
    }
    const row = step.recommendation.row;
    if (row.stock_id !== null && step.recommendation.target_shares !== null) {
      holdings.set(row.stock_id, step.recommendation.target_shares);
      refreshSchedule(row.stock_id, true);
    } else if (row.investment_type === "city_bank") {
      purchasedAssets += row.increment_cost;
      bank = { principal: row.increment_cost, duration: row.frequency_days, next: now + row.frequency_days * DAY,
        profit: estimatedBankProfit(row.increment_cost, row.frequency_days), estimated: true };
    } else if (row.investment_type === "private_island") {
      purchasedAssets += step.recommendation.estimated_cost;
      rentalAnnual += row.annual_return;
    }
    const investmentSources = [...sources.values()];
    result.timeline.push({ step, savings_target: proposed.savings_target, purchase_at: now, status: "scheduled", wait_weeks: (now - previousPurchase) / WEEK,
      elapsed_weeks: (now - start) / WEEK, weekly_investment_income_after: weeklyIncome(),
      weekly_total_income_after: weeklyIncome() + weeklyAdditional, non_cash_payouts: nonCashPayouts,
      funding: { starting_cash: openingCash, sales: step.sales, investment_income: investmentSources.reduce((sum, source) => sum + source.amount, 0),
        investment_income_sources: investmentSources, payouts, additional_income: additional,
        total_available: totalAvailable, purchase_cost: step.recommendation.estimated_cost, ending_cash: step.ending_cash },
    });
    completed.push(step);
    fixed.shift();
    cash = step.ending_cash;
    openingCash = cash;
    previousPurchase = now;
    additional = 0;
    payouts = [];
    nonCashPayouts = [];
    sources = new Map();
  }
  result.end_reason ??= "step_limit";
  // After the final purchase only income arrives.
  while (valueAt !== null) {
    const next = nextCashPayout();
    recordWealthBefore(next);
    if (result.wealth.length > 0) break;
    cash += (weeklyAdditional / WEEK + rentalAnnual / YEAR) * (next - now);
    now = next;
    processPayouts();
  }
  return result;
}

function strategyPurchasePrefix(steps: StockStrategyStep[]): string {
  return JSON.stringify(steps.map(step => step.recommendation.row.row_id));
}

/** Plan freely from this purchase onwards, as though its row were unavailable. */
function withoutPurchase(replan: StrategyReplan, timeline: StockStrategyTiming[], purchaseIndex: number): StrategyReplan {
  const prefix = strategyPurchasePrefix(timeline.slice(0, purchaseIndex).map(entry => entry.step));
  const exclusions = new Map(replan.exclusions);
  exclusions.set(prefix, new Set([...(exclusions.get(prefix) ?? []), timeline[purchaseIndex].step.recommendation.row.row_id]));
  return { ...replan, exclusions, fixed: replan.fixed.length > 0 ? fixedPurchases(timeline.slice(0, purchaseIndex)) : [] };
}

/** Drop one purchase and make every other scheduled purchase on its existing date. */
function keepingLaterPurchases(replan: StrategyReplan, timeline: StockStrategyTiming[], purchaseIndex: number): StrategyReplan {
  return { ...replan, fixed: fixedPurchases(timeline.filter((_, index) => index !== purchaseIndex)) };
}

function fixedPurchases(timeline: StockStrategyTiming[]): StrategyReplan["fixed"] {
  return timeline.filter(entry => entry.status === "scheduled")
    .map(entry => ({ rowId: entry.step.recommendation.row.row_id, notBefore: entry.purchase_at! }));
}

function annualGainThrough(timeline: StockStrategyTiming[], index: number): number {
  return timeline.slice(0, index + 1).reduce((total, entry) => total + entry.step.annual_return_gain, 0);
}

/** Value earned by `until`, with each scheduled step earning its annual gain from its purchase date. */
function accruedValue(timeline: StockStrategyTiming[], until: number): number {
  return timeline.reduce((total, { status, purchase_at, step }) => status === "scheduled" && purchase_at! < until
    ? total + step.annual_return_gain * (until - purchase_at!) / YEAR : total, 0);
}

function reachesSavingsTarget(timing: StockStrategyTiming, target: StockBuyRecommendation): boolean {
  const { step, status } = timing;
  return status === "scheduled" && (step.recommendation.row.row_id === target.row.row_id || (
    target.row.stock_id !== null && step.recommendation.row.stock_id === target.row.stock_id
    && target.target_shares !== null && (step.recommendation.target_shares ?? 0) >= target.target_shares
  ));
}

/** Find blocks sold before their additional rewards were worth more than the trading fees. */
function unproductiveStockPurchases(
  forecast: StockStrategyForecast,
  rows: StockInvestmentRecommendationRow[],
  negligible: number,
): { purchaseIndex: number; saleIndex: number }[] {
  const candidates: { purchaseIndex: number; saleIndex: number }[] = [];
  for (let purchaseIndex = 0; purchaseIndex < forecast.timeline.length; purchaseIndex++) {
    const purchase = forecast.timeline[purchaseIndex];
    const recommendation = purchase.step.recommendation;
    const stockId = recommendation.row.stock_id;
    if (purchase.status !== "scheduled" || stockId === null || recommendation.target_shares === null
      || recommendation.row.benefit_key === TCI) continue;
    const addedBlocks = rows.filter(row => row.stock_id === stockId && row.total_shares_required !== null
      && row.total_shares_required > recommendation.owned_shares && row.total_shares_required <= recommendation.target_shares!);
    let earned = 0;
    for (let saleIndex = purchaseIndex + 1; saleIndex < forecast.timeline.length; saleIndex++) {
      const later = forecast.timeline[saleIndex];
      if (later.status !== "scheduled") break;
      // A further purchase in the same stock needs a separate comparison of the
      // combined blocks; do not attribute that purchase's rewards to this one.
      if (later.step.recommendation.row.stock_id === stockId) break;
      for (const payout of [...(later.funding?.payouts ?? []), ...(later.non_cash_payouts ?? [])]) {
        if (payout.id !== `stock:${stockId}`) continue;
        earned += addedBlocks.filter(row => row.increment !== null && row.increment <= payout.reward_count)
          .reduce((sum, row) => sum + row.benefit_value, 0);
      }
      const sale = later.step.sales.find(sale => sale.stock_id === stockId);
      if (!sale || (sale.retained_shares ?? 0) >= recommendation.target_shares) continue;
      const fees = purchase.step.sales.reduce((sum, sale) => sum + sale.sale_fee, 0)
        + Math.min(sale.shares, recommendation.shares_needed ?? 0) * (recommendation.row.latest_price ?? 0) * STOCK_SELL_FEE_RATE;
      if (earned <= fees + negligible + EPSILON) candidates.push({ purchaseIndex, saleIndex });
      break;
    }
  }
  return candidates;
}

function finishStockStrategyForecast(result: StockStrategyForecast, savingsTargetLimit = DEFAULT_STOCK_STRATEGY_SAVINGS_TARGETS): StockStrategyForecast {
  const targetLimit = Number.isFinite(savingsTargetLimit)
    ? Math.min(MAX_STOCK_STRATEGY_SAVINGS_TARGETS, Math.max(1, Math.round(savingsTargetLimit)))
    : DEFAULT_STOCK_STRATEGY_SAVINGS_TARGETS;
  groupSavingsMilestones(result.timeline);
  // Classify with the full lookahead first so a small repurchase (such as TCT)
  // is not counted as a milestone before its larger target is known.
  let savingsTargets = 0;
  const lastTargetIndex = result.timeline.findIndex(timing =>
    timing.step.recommendation.row.row_id === timing.savings_target.row.row_id
    && ++savingsTargets === targetLimit);
  const shownSteps = Math.min(MAX_RECOMMENDATIONS, lastTargetIndex < 0 ? result.timeline.length : lastTargetIndex + 1);
  if (shownSteps < result.timeline.length) {
    result.end_reason = shownSteps === lastTargetIndex + 1 ? "savings_targets" : "step_limit";
  }
  result.timeline = result.timeline.slice(0, shownSteps);
  if (result.savings_target) {
    const target = result.savings_target.recommendation;
    // A purchase of a later increment can also complete the initial target.
    const reached = result.timeline.find(timing => reachesSavingsTarget(timing, target));
    const last = result.timeline[result.timeline.length - 1];
    result.savings_target.purchase_at = reached?.purchase_at ?? null;
    result.savings_target.status = reached ? "scheduled"
      : last?.status === "unfunded" || last?.status === "horizon" ? last.status : "not_scheduled";
  }
  result.warnings = [...new Set(result.warnings)];
  return result;
}

/** Keep smaller follow-up buys within the next major saving phase, without changing execution. */
function groupSavingsMilestones(timeline: StockStrategyTiming[]): void {
  let previousMilestoneCost = 0;
  for (let index = 0; index < timeline.length; index++) {
    const timing = timeline[index];
    if (timing.savings_target.estimated_cost < previousMilestoneCost) {
      // Look only at targets identified by this forecast. If it ends before a larger
      // target appears, retain the known target rather than inventing a destination.
      const nextMilestone = timeline.slice(index + 1).find(candidate =>
        candidate.savings_target.estimated_cost >= previousMilestoneCost);
      if (nextMilestone) timing.savings_target = nextMilestone.savings_target;
    }
    if (timing.status === "scheduled" && timing.step.recommendation.row.row_id === timing.savings_target.row.row_id) {
      // A completed milestone remains a milestone even if its holding is sold later.
      previousMilestoneCost = timing.step.recommendation.estimated_cost;
    }
  }
}

function utcDay(timestamp: number): number { return Math.floor(timestamp / DAY) * DAY; }
function nonNegative(value: number): number { return Number.isFinite(value) ? Math.max(0, value) : 0; }
function negligibleGain(input: StockStrategyTimelineInput): number { return nonNegative(input.negligibleGain ?? NEGLIGIBLE_STOCK_STRATEGY_GAIN); }
function validStockFrequency(value: number): boolean { return Number.isSafeInteger(value) && value >= 1; }
