import React from "react";
import { BadgeDollarSign, Ban, RefreshCw, RotateCcw, Save } from "lucide-react";
import {
  autoRefreshStockBenefitItemPrices,
  getStockBenefitValues,
  getStockInvestmentRoi,
  refreshStockBenefitItemPrices,
  setStockBenefitStockDisabled,
  StockBenefitDisabledStock,
  StockBenefitStock,
  StockBenefitValue,
  StockBenefitValuesResponse,
  StockInvestmentRoiResponse,
  StockInvestmentRoiRow,
  updateStockBenefitValue,
} from "../api";
import { useAuth } from "../auth/AuthProvider";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { CollapsiblePanel, EmptyState, PanelHeader } from "../components/Common";
import { formatDate, formatNumber, formatRelativeTime } from "../utils/format";
import { parseNumber } from "../utils/numberInput";
import {
  DEFAULT_STOCK_STRATEGY_SAVINGS_TARGETS, MAX_STOCK_STRATEGY_SAVINGS_TARGETS, buildStockStrategyTimeline,
  type StockStrategyEndReason, type StockStrategySavingsTarget, type StockStrategyTiming,
} from "../utils/stockStrategyTimeline";
import { applyImportedCityBankReturn, cityBankValuation } from "../utils/cityBankValuation";
import { stockBankPlannerContext } from "../utils/stockBankPlannerContext";
import { importOwnedStockPortfolio, type OwnedStockImportProgress } from "../utils/ownedStockImport";
import { MAX_PLANNER_FILE_BYTES, parseStockPlannerFile, serializeStockPlannerExport, stockPlannerReplayAsOf, type StockPlannerExport } from "../utils/stockPlannerTransfer";
import {
  ownedSharesMap,
  ownedSnapshotWithShares,
  ownedStockBenefitProgress,
  ownsStockIncrement,
  type OwnedStockPosition,
  OwnedStockSnapshot,
  parseStoredOwnedStockSnapshot,
} from "../utils/ownedStocks";
import {
  adjustCityBankRowForMerits,
  buildFhgTciHybridRow,
  buildStockRebalanceRecommendations,
  DEFAULT_STOCK_STRATEGY_STEP_LIMIT,
  fhgTciHybridBackingReservedShares,
  fhgTciHybridBaselineSharesForRow,
  hasFhgTciHybridBackingShares,
  isFhgTciHybridRow,
  isPrivateIslandRentalRow,
  recommendBestStockBuy,
  STOCK_SELL_FEE_RATE,
  stockInvestmentRowMetrics,
  type PrivateIslandRentalRow,
  type StockBuyRecommendation,
  type StockInvestmentRecommendationRow,
  type StockInvestmentRowMetrics,
  type StockRebalanceRecommendation,
  type StockStrategyStep,
} from "../utils/stockRecommendations";

const DEFAULT_MINIMUM_ROI = "5";
// Temporarily hide the hybrid option while retaining its implementation.
const SHOW_FHG_TCI_HYBRID_CONTROLS = false;
const MONEY_INPUT_HINT = "Enter a full amount or shorthand, e.g. 100m or 2.3b. Supports k, m, b and t.";
const MANUAL_BENEFIT_VALUES_SECTION_ID = "stock-benefit-manual-values";
const PRIVATE_ISLAND_ROW_ID = "private_island:rental";
const DEFAULT_PRIVATE_ISLAND_COUNT = "0";
const DEFAULT_PRIVATE_ISLAND_COST = "1700000000";
const DEFAULT_PRIVATE_ISLAND_DAILY_RENT = "900000";
const DEFAULT_PRIVATE_ISLAND_VACANT_DAYS = "7";
const STRATEGY_FORECAST_INPUT_DELAY_MS = 400;

type StockRoiSortKey = "acronym" | "name" | "shares" | "increment_cost" | "benefit" | "annual_return" | "days_to_break_even" | "roi_percent";

type SortDirection = "asc" | "desc";

type StockRoiSort = {
  key: StockRoiSortKey;
  direction: SortDirection;
};

type StockStrategyPanelTab = "strategy" | "rebalance";
type StockStrategyDetailLevel = "low" | "standard" | "high";

type StockPanelStorageKey = "plannerSetup" | "benefitValues" | "investmentReturns";

type PrivateIslandInputs = {
  count: string;
  costEach: string;
  dailyRentEach: string;
  vacantDays: string;
};

type StrategyCashInputs = {
  cashAvailable: string;
  investmentIncomePerWeek: string;
  additionalIncomePerWeek: string;
};

type OwnedInvestmentSummary = {
  stockBlockCount: number;
  privateIslandCount: number;
  cityBankActive: boolean;
  invested: number;
  annualReturn: number;
  dailyIncome: number;
  aprPercent: number | null;
};

export function StockInvestments() {
  const [imported, setImported] = React.useState<StockPlannerExport | null>(null);
  const [revision, setRevision] = React.useState(0);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  const [isImporting, setIsImporting] = React.useState(false);
  async function importPlanner(file: File) {
    setTransferError(null);
    setIsImporting(true);
    try {
      if (file.size > MAX_PLANNER_FILE_BYTES) throw new Error("Planner files must be smaller than 2 MB.");
      const next = parseStockPlannerFile(await file.text());
      setImported(next);
      setRevision(value => value + 1);
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : "Unable to import planner file.");
    } finally { setIsImporting(false); }
  }
  return <>
    {transferError ? <div className="error-panel" role="alert">{transferError}</div> : null}
    <StockInvestmentPlanner key={revision} imported={imported} onImport={importPlanner} isImporting={isImporting} onExitImport={() => {
      setImported(null);
      setTransferError(null);
      setRevision(value => value + 1);
    }} />
  </>;
}

function StockInvestmentPlanner({ imported, onImport, onExitImport, isImporting }: {
  imported: StockPlannerExport | null; onImport: (file: File) => Promise<void>; onExitImport: () => void; isImporting: boolean;
}) {
  const { session } = useAuth();
  // Imported cases are editable in memory; existing per-user storage is untouched.
  const storageUserId = imported ? null : session?.user.id ?? null;
  const importFileInput = React.useRef<HTMLInputElement | null>(null);
  const [roiData, setRoiData] = React.useState<StockInvestmentRoiResponse | null>(null);
  const [benefits, setBenefits] = React.useState<StockBenefitValue[]>([]);
  const [disabledBenefitStocks, setDisabledBenefitStocks] = React.useState<StockBenefitDisabledStock[]>([]);
  const [benefitInputs, setBenefitInputs] = React.useState<Record<string, string>>({});
  const [strategyCashInputs, setStrategyCashInputs] = React.useState<StrategyCashInputs>(() => readStrategyCashInputs(storageUserId));
  const investmentAmount = strategyCashInputs.cashAvailable;
  const [affordableOnly, setAffordableOnly] = React.useState(false);
  const [minimumRoi, setMinimumRoi] = React.useState(DEFAULT_MINIMUM_ROI);
  const [hideOwnedBlocks, setHideOwnedBlocks] = React.useState(false);
  const [includeFhgTciHybrid, setIncludeFhgTciHybrid] = React.useState(false);
  const [manualCityBankActive, setCityBankActive] = React.useState(false);
  const [fhgTciHybridActive, setFhgTciHybridActive] = React.useState(false);
  const [includePrivateIslandRental, setIncludePrivateIslandRental] = React.useState(true);
  const [bankMerits, setBankMerits] = React.useState(0);
  const [manualOwnedRowIds, setManualOwnedRowIds] = React.useState<Set<string>>(() => new Set());
  const [privateIslandInputs, setPrivateIslandInputs] = React.useState<PrivateIslandInputs>({
    count: DEFAULT_PRIVATE_ISLAND_COUNT,
    costEach: DEFAULT_PRIVATE_ISLAND_COST,
    dailyRentEach: DEFAULT_PRIVATE_ISLAND_DAILY_RENT,
    vacantDays: DEFAULT_PRIVATE_ISLAND_VACANT_DAYS,
  });
  const [roiSort, setRoiSort] = React.useState<StockRoiSort>({ key: "roi_percent", direction: "desc" });
  const [strategyPanelTab, setStrategyPanelTab] = React.useState<StockStrategyPanelTab>("strategy");
  const [strategyDetailLevel, setStrategyDetailLevel] = React.useState<StockStrategyDetailLevel>("standard");
  const [strategySavingsTargets, setStrategySavingsTargets] = React.useState(DEFAULT_STOCK_STRATEGY_SAVINGS_TARGETS);
  const [isPlannerSetupOpen, setIsPlannerSetupOpen] = React.useState(() => readPanelOpenStorage(storageUserId, "plannerSetup", true));
  const [isBenefitValuesOpen, setIsBenefitValuesOpen] = React.useState(() => readPanelOpenStorage(storageUserId, "benefitValues", true));
  const [isInvestmentReturnsOpen, setIsInvestmentReturnsOpen] = React.useState(() => readPanelOpenStorage(storageUserId, "investmentReturns", true));
  const [ownedApiKey, setOwnedApiKey] = React.useState("");
  const [ownedSnapshot, setOwnedSnapshot] = React.useState<OwnedStockSnapshot | null>(null);
  const bankInvestment = ownedSnapshot?.city_bank;
  const bankValue = bankInvestment ? cityBankValuation(bankInvestment) : null;
  const cityBankActive = bankInvestment === undefined ? manualCityBankActive : bankInvestment !== null;
  const [lockedStockIds, setLockedStockIds] = React.useState<Set<number>>(() => new Set());
  const [isLoading, setIsLoading] = React.useState(true);
  const [isRefreshingBenefitPrices, setIsRefreshingBenefitPrices] = React.useState(false);
  const [isRefreshingOwnedStocks, setIsRefreshingOwnedStocks] = React.useState(false);
  const [ownedImportProgress, setOwnedImportProgress] = React.useState<OwnedStockImportProgress | null>(null);
  const ownedImportController = React.useRef<AbortController | null>(null);
  const [savingBenefitKey, setSavingBenefitKey] = React.useState<string | null>(null);
  const [savingDisabledStockId, setSavingDisabledStockId] = React.useState<number | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  function applyBenefitValues(benefitValues: StockBenefitValuesResponse) {
    setBenefits(benefitValues.benefits);
    setDisabledBenefitStocks(benefitValues.disabled_stocks ?? []);
    setBenefitInputs(inputsFromBenefits(benefitValues.benefits));
  }

  async function loadData() {
    if (imported) return;
    setIsLoading(true);
    setError(null);
    try {
      await autoRefreshBenefitPrices();
      const [roi, benefitValues] = await Promise.all([
        getStockInvestmentRoi(),
        getStockBenefitValues(),
      ]);
      setRoiData(roi);
      applyBenefitValues(benefitValues);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRoiData(null);
      setBenefits([]);
      setDisabledBenefitStocks([]);
    } finally {
      setIsLoading(false);
    }
  }

  async function autoRefreshBenefitPrices() {
    try {
      await autoRefreshStockBenefitItemPrices();
    } catch (err) {
      console.warn("Stock benefit item price auto-refresh failed:", err);
    }
  }

  async function saveBenefit(benefit: StockBenefitValue) {
    const parsed = moneyInputValue(benefitInputs[benefit.benefit_key] ?? "");
    if (parsed === null) {
      setError("Enter a positive benefit value before saving.");
      return;
    }

    setSavingBenefitKey(benefit.benefit_key);
    setError(null);
    setMessage(null);
    try {
      const nextBenefits = await updateStockBenefitValue(benefit.benefit_key, parsed);
      const nextRoi = await getStockInvestmentRoi();
      applyBenefitValues(nextBenefits);
      setRoiData(nextRoi);
      setMessage(`${benefit.label} value saved`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBenefitKey(null);
    }
  }

  async function resetBenefit(benefit: StockBenefitValue) {
    setSavingBenefitKey(benefit.benefit_key);
    setError(null);
    setMessage(null);
    try {
      const nextBenefits = await updateStockBenefitValue(benefit.benefit_key, null);
      const nextRoi = await getStockInvestmentRoi();
      applyBenefitValues(nextBenefits);
      setRoiData(nextRoi);
      setMessage(`${benefit.label} value reset`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBenefitKey(null);
    }
  }

  async function updateBenefitStockDisabled(stock: StockBenefitStock | StockBenefitDisabledStock, disabled: boolean) {
    setSavingDisabledStockId(stock.stock_id);
    setError(null);
    setMessage(null);
    try {
      const nextBenefits = await setStockBenefitStockDisabled(stock.stock_id, disabled);
      const nextRoi = await getStockInvestmentRoi();
      applyBenefitValues(nextBenefits);
      setRoiData(nextRoi);
      setMessage(`${stockLabel(stock)} ${disabled ? "disabled" : "enabled"}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDisabledStockId(null);
    }
  }

  async function refreshBenefitPrices() {
    setIsRefreshingBenefitPrices(true);
    setError(null);
    setMessage(null);
    try {
      const result = await refreshStockBenefitItemPrices();
      const [roi, benefitValues] = await Promise.all([
        getStockInvestmentRoi(),
        getStockBenefitValues(),
      ]);
      setRoiData(roi);
      applyBenefitValues(benefitValues);
      setMessage(`Benefit prices refreshed: ${formatNumber(result.refreshed)} updated, ${formatNumber(result.skipped)} unchanged`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRefreshingBenefitPrices(false);
    }
  }

  async function refreshOwnedStocks() {
    if (imported) return;
    const trimmedKey = ownedApiKey.trim();
    if (!trimmedKey) {
      setError("Enter a Limited Torn API key before refreshing owned stocks.");
      return;
    }

    ownedImportController.current?.abort();
    const controller = new AbortController();
    ownedImportController.current = controller;
    setIsRefreshingOwnedStocks(true);
    setError(null);
    setMessage(null);
    try {
      await importOwnedStockPortfolio(trimmedKey, controller.signal, (progress) => {
        if (controller.signal.aborted || ownedImportController.current !== controller) return;
        setOwnedImportProgress(progress);
        if (progress.stocks.status === "loading") return;
        setIsRefreshingOwnedStocks(false);
        if (progress.stocks.status === "error") {
          setError(progress.stocks.error);
          return;
        }
        const snapshot: OwnedStockSnapshot = {
          ...progress.stocks.value,
          ...(progress.bank.status === "success" ? { city_bank: progress.bank.value } : {}),
        };
        setOwnedSnapshot(snapshot);
        saveOwnedStocksStorage(storageUserId, trimmedKey, snapshot);
        if (progress.merits.status === "success") {
          setBankMerits(progress.merits.value);
          saveCityBankStorage(storageUserId, manualCityBankActive, progress.merits.value);
        }
      });
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (ownedImportController.current === controller) {
        controller.abort();
        ownedImportController.current = null;
        setIsRefreshingOwnedStocks(false);
      }
    }
  }

  function clearOwnedStocks() {
    ownedImportController.current?.abort();
    ownedImportController.current = null;
    setIsRefreshingOwnedStocks(false);
    setOwnedImportProgress(null);
    setOwnedApiKey("");
    setOwnedSnapshot(null);
    setManualOwnedRowIds(new Set());
    setLockedStockIds(new Set());
    setHideOwnedBlocks(false);
    clearOwnedStocksStorage(storageUserId);
    saveManualOwnedRowIdsStorage(storageUserId, new Set());
    saveLockedStockIdsStorage(storageUserId, new Set());
    setError(null);
    setMessage("Owned stock highlights cleared");
  }

  React.useEffect(() => () => {
    ownedImportController.current?.abort();
    ownedImportController.current = null;
  }, []);

  function toggleManualOwnedRow(row: StockInvestmentRecommendationRow, owned: boolean) {
    if (row.investment_type === "city_bank") {
      setCityBankActive(owned);
      saveCityBankStorage(storageUserId, owned, bankMerits);
      return;
    }

    if (isPrivateIslandRentalRow(row)) {
      const nextInputs = {
        ...privateIslandInputs,
        count: owned ? (privateIslandRentalCount(privateIslandInputs) > 0 ? privateIslandInputs.count : "1") : "0",
      };
      if (owned) {
        setIncludePrivateIslandRental(true);
        savePrivateIslandEnabledStorage(storageUserId, true);
      }
      setPrivateIslandInputs(nextInputs);
      savePrivateIslandStorage(storageUserId, nextInputs);
      return;
    }

    setManualOwnedRowIds((current) => {
      const next = new Set(current);
      if (owned) {
        next.add(row.row_id);
      } else {
        next.delete(row.row_id);
      }
      saveManualOwnedRowIdsStorage(storageUserId, next);
      return next;
    });
  }

  function updatePrivateIslandInput(key: keyof PrivateIslandInputs, value: string) {
    setPrivateIslandInputs((current) => {
      const next = { ...current, [key]: value };
      savePrivateIslandStorage(storageUserId, next);
      return next;
    });
  }

  function updateStrategyCashInput(key: keyof StrategyCashInputs, value: string) {
    setStrategyCashInputs((current) => {
      const next = { ...current, [key]: value };
      saveStrategyCashInputs(storageUserId, next);
      return next;
    });
  }

  function togglePlannerSetup() {
    setIsPlannerSetupOpen((current) => {
      const next = !current;
      savePanelOpenStorage(storageUserId, "plannerSetup", next);
      return next;
    });
  }

  function toggleInvestmentReturns() {
    setIsInvestmentReturnsOpen((current) => {
      const next = !current;
      savePanelOpenStorage(storageUserId, "investmentReturns", next);
      return next;
    });
  }

  function toggleBenefitValues() {
    setIsBenefitValuesOpen((current) => {
      const next = !current;
      savePanelOpenStorage(storageUserId, "benefitValues", next);
      return next;
    });
  }

  function openBenefitValues() {
    setIsBenefitValuesOpen(true);
    savePanelOpenStorage(storageUserId, "benefitValues", true);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = document.getElementById(MANUAL_BENEFIT_VALUES_SECTION_ID)
          ?? document.querySelector<HTMLElement>(".stock-benefit-values-panel");
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  React.useEffect(() => {
    if (imported) {
      const settings = imported.settings;
      setRoiData(imported.roi);
      setOwnedSnapshot(imported.portfolio);
      setStrategyCashInputs(settings.cash);
      setPrivateIslandInputs(settings.privateIsland);
      setCityBankActive(settings.manualCityBankActive);
      setBankMerits(settings.bankMerits);
      setIncludeFhgTciHybrid(settings.includeFhgTciHybrid);
      setFhgTciHybridActive(settings.fhgTciHybridActive);
      setIncludePrivateIslandRental(settings.includePrivateIslandRental);
      setLockedStockIds(new Set(settings.lockedStockIds));
      setManualOwnedRowIds(new Set(settings.manualOwnedRowIds));
      setMinimumRoi(settings.minimumRoi);
      setAffordableOnly(settings.affordableOnly);
      setHideOwnedBlocks(settings.hideOwnedBlocks);
      setIsLoading(false);
      return;
    }
    const stored = readOwnedStocksStorage(storageUserId);
    const storedCityBank = readCityBankStorage(storageUserId);
    const storedFhgTciHybridActive = readFhgTciHybridStorage(storageUserId);
    setOwnedApiKey(stored.apiKey);
    setOwnedSnapshot(stored.snapshot);
    setLockedStockIds(readLockedStockIdsStorage(storageUserId));
    setManualOwnedRowIds(readManualOwnedRowIdsStorage(storageUserId));
    setPrivateIslandInputs(readPrivateIslandStorage(storageUserId));
    setIncludePrivateIslandRental(readPrivateIslandEnabledStorage(storageUserId));
    setCityBankActive(storedCityBank.active);
    setFhgTciHybridActive(storedFhgTciHybridActive);
    setBankMerits(storedCityBank.merits);
    loadData();
  }, []);

  const loadedOwnedShares = React.useMemo(() => ownedSharesMap(ownedSnapshot), [ownedSnapshot]);
  const baseInvestmentRows = React.useMemo(
    () => (roiData?.rows ?? []).map((row) => applyImportedCityBankReturn(adjustCityBankRowForMerits(row, bankMerits), bankInvestment)),
    [roiData?.rows, bankMerits, bankInvestment],
  );
  const fhgTciHybridRow = React.useMemo(() => buildFhgTciHybridRow(baseInvestmentRows), [baseInvestmentRows]);
  const privateIslandRow = React.useMemo(() => buildPrivateIslandRentalRow(privateIslandInputs), [privateIslandInputs]);
  const effectivePrivateIslandRow = includePrivateIslandRental ? privateIslandRow : null;
  const activePrivateIslandRentalCount = includePrivateIslandRental ? privateIslandRentalCount(privateIslandInputs) : 0;
  const investmentRows = React.useMemo<StockInvestmentRecommendationRow[]>(
    () => [
      ...baseInvestmentRows,
      ...(includeFhgTciHybrid && fhgTciHybridRow ? [fhgTciHybridRow] : []),
      ...(effectivePrivateIslandRow ? [effectivePrivateIslandRow] : []),
    ],
    [baseInvestmentRows, effectivePrivateIslandRow, fhgTciHybridRow, includeFhgTciHybrid],
  );
  const ownedShares = React.useMemo(
    () => effectiveOwnedSharesMap(loadedOwnedShares, investmentRows, manualOwnedRowIds),
    [loadedOwnedShares, investmentRows, manualOwnedRowIds],
  );
  const bankPlannerContext = React.useMemo(() => stockBankPlannerContext({ rows: investmentRows, cityBankActive, bankInvestment, lockedStockIds }),
    [investmentRows, cityBankActive, bankInvestment, lockedStockIds]);
  const hasOwnershipState = ownedSnapshot !== null || manualOwnedRowIds.size > 0 || cityBankActive || activePrivateIslandRentalCount > 0;
  const effectiveOwnedSnapshot = React.useMemo<OwnedStockSnapshot | null>(
    () => ownedSnapshotWithShares(ownedSnapshot, ownedShares, manualOwnedRowIds.size > 0),
    [ownedSnapshot, ownedShares, manualOwnedRowIds],
  );
  const canMarkFhgTciHybridActive = Boolean(
    ownedSnapshot &&
    fhgTciHybridRow &&
    hasFhgTciHybridBackingShares(fhgTciHybridRow, ownedShares),
  );
  const effectiveFhgTciHybridActive = fhgTciHybridActive && canMarkFhgTciHybridActive;
  const fhgTciHybridBaselineShares = effectiveFhgTciHybridActive && fhgTciHybridRow
    ? fhgTciHybridBaselineSharesForRow(fhgTciHybridRow)
    : undefined;
  const fhgTciHybridReservedShares = effectiveFhgTciHybridActive && fhgTciHybridRow
    ? fhgTciHybridBackingReservedShares(fhgTciHybridRow, ownedShares)
    : undefined;
  const canEvaluateFhgTciHybridActive = Boolean(ownedSnapshot && !isLoading && roiData);
  const fhgTciHybridActiveHint = !ownedSnapshot
    ? "Load owned stocks to mark this as owned."
    : !fhgTciHybridRow
      ? "Requires available FHG and TCI component rows."
      : !canMarkFhgTciHybridActive
        ? "Requires a full FHG or TCI component position."
        : "Uses your owned component position as the held hybrid.";

  React.useEffect(() => {
    if (!fhgTciHybridActive || !canEvaluateFhgTciHybridActive || canMarkFhgTciHybridActive) {
      return;
    }
    setFhgTciHybridActive(false);
    saveFhgTciHybridStorage(storageUserId, false);
  }, [canEvaluateFhgTciHybridActive, canMarkFhgTciHybridActive, fhgTciHybridActive, storageUserId]);

  const ownedStockCount = ownedSnapshot?.stocks.filter((stock) => stock.shares > 0).length ?? 0;
  const ownedCoveredBlockCount = investmentRows.filter((row) => isStockInvestmentRow(row) && ownsStockIncrement(ownedShares.get(row.stock_id) ?? 0, row.total_shares_required ?? 0)).length;
  const budget = nonNegativeMoneyInputValue(investmentAmount);
  const minRoi = percentInputValue(minimumRoi);
  const filteredRows = investmentRows.filter((row) => {
    if (isFhgTciHybridRow(row) && !cityBankActive) {
      return false;
    }
    if (hideOwnedBlocks && isInvestmentRowCovered(row, ownedShares, hasOwnershipState, cityBankActive, effectiveFhgTciHybridActive, activePrivateIslandRentalCount > 0, fhgTciHybridBaselineShares, fhgTciHybridReservedShares)) {
      return false;
    }
    const rowMetrics = stockInvestmentRowMetrics(row, {
      ownedShares,
      hasOwnedSnapshot: hasOwnershipState,
      fhgTciHybridActive: effectiveFhgTciHybridActive,
      fhgTciHybridBaselineShares,
      fhgTciHybridReservedShares,
    });
    if (affordableOnly && budget !== null && rowMetrics.estimated_cost > budget) {
      return false;
    }
    const includedOwnedBankBonus = bankInvestment && isBankInterestBonusRow(row) && rowMetrics.covered;
    if (!includedOwnedBankBonus && minRoi !== null && rowMetrics.roi_percent < minRoi) {
      return false;
    }
    return true;
  });
  const rows = sortStockRoiRows(filteredRows, roiSort, ownedShares, hasOwnershipState, effectiveFhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares);
  const bestBuyRecommendation = React.useMemo(() => recommendBestStockBuy({
    ...bankPlannerContext,
    ownedSnapshot: effectiveOwnedSnapshot,
    fhgTciHybridActive: effectiveFhgTciHybridActive,
    budget,
    affordableOnly: false,
    minimumRoi: null,
  }), [bankPlannerContext, effectiveOwnedSnapshot, effectiveFhgTciHybridActive, budget]);
  const rebalanceRecommendations = React.useMemo(() => buildStockRebalanceRecommendations({
    ...bankPlannerContext,
    ownedSnapshot: effectiveOwnedSnapshot,
    fhgTciHybridActive: effectiveFhgTciHybridActive,
    budget,
    affordableOnly: false,
    minimumRoi: null,
  }, 5), [bankPlannerContext, effectiveOwnedSnapshot, effectiveFhgTciHybridActive, budget]);
  const ownedInvestmentSummary = React.useMemo(() => buildOwnedInvestmentSummary({
    rows: bankPlannerContext.rows,
    ownedShares,
    hasOwnershipState,
    cityBankActive,
    fhgTciHybridActive: effectiveFhgTciHybridActive,
    fhgTciHybridBaselineShares,
    fhgTciHybridReservedShares,
    privateIslandRow: effectivePrivateIslandRow,
    privateIslandCount: activePrivateIslandRentalCount,
  }), [bankPlannerContext, ownedShares, hasOwnershipState, cityBankActive, effectiveFhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares, effectivePrivateIslandRow, activePrivateIslandRentalCount]);
  const weeklyAdditionalIncome = nonNegativeMoneyInputValue(strategyCashInputs.additionalIncomePerWeek) ?? 0;
  const invalidStrategyCashInputs = [strategyCashInputs.cashAvailable, strategyCashInputs.additionalIncomePerWeek]
    .some((value) => value.trim() !== "" && nonNegativeMoneyInputValue(value) === null);
  const [forecastDay, setForecastDay] = React.useState(() => Math.floor(Date.now() / 86_400_000));
  React.useEffect(() => {
    const timer = window.setInterval(() => setForecastDay(Math.floor(Date.now() / 86_400_000)), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // The forecast takes hundreds of milliseconds, so wait for typing to pause.
  const forecastBudget = useDebouncedValue(budget, STRATEGY_FORECAST_INPUT_DELAY_MS);
  const forecastAdditionalIncome = useDebouncedValue(weeklyAdditionalIncome, STRATEGY_FORECAST_INPUT_DELAY_MS);
  const strategyForecastPending = forecastBudget !== budget || forecastAdditionalIncome !== weeklyAdditionalIncome;
  const { forecast: strategyForecast, asOf: plannerAsOf } = React.useMemo(() => {
    const asOf = imported ? stockPlannerReplayAsOf(imported) : Math.floor(Date.now() / 1000);
    const forecast = buildStockStrategyTimeline({
      rows: investmentRows,
      ownedSnapshot: effectiveOwnedSnapshot,
      cityBankActive,
      fhgTciHybridActive: effectiveFhgTciHybridActive,
      budget: forecastBudget,
      affordableOnly: false,
      minimumRoi: null,
      lockedStockIds,
      asOf,
      additionalIncomePerWeek: forecastAdditionalIncome,
      privateIslandCount: activePrivateIslandRentalCount,
      savingsTargetLimit: strategySavingsTargets,
    }, DEFAULT_STOCK_STRATEGY_STEP_LIMIT);
    if (imported && (!effectiveOwnedSnapshot || effectiveOwnedSnapshot.refreshed_at <= 0)) {
      forecast.issues = ["This file has no dated portfolio snapshot. Ask the owner to load their holdings and export the planner again."];
    }
    return { forecast, asOf };
  }, [investmentRows, effectiveOwnedSnapshot, cityBankActive, effectiveFhgTciHybridActive,
    forecastBudget, lockedStockIds, forecastAdditionalIncome, activePrivateIslandRentalCount, strategySavingsTargets, forecastDay, imported]);
  const strategyTimeline = strategyForecast.timeline;
  const weeklyInvestmentIncome = strategyForecast.weekly_investment_income;
  const totalPricedRows = investmentRows.length;
  const missingValueCount = roiData?.skipped.unpriced ?? 0;
  const stockPricesRefreshedAt = roiData?.refreshed_at ?? null;
  const benefitValuesRefreshedAt = roiData?.benefit_prices_refreshed_at ?? null;
  const strategyCashInputsChanged = Object.values(strategyCashInputs).some((value) => value.trim() !== "");
  const tableFiltersActive = hideOwnedBlocks || minimumRoi.trim() !== DEFAULT_MINIMUM_ROI || affordableOnly;
  const activeFilterCount = [
    investmentAmount.trim() !== "",
    minimumRoi.trim() !== DEFAULT_MINIMUM_ROI,
    affordableOnly,
    hideOwnedBlocks,
  ].filter(Boolean).length;
  const disabledStockCount = roiData?.skipped.disabled ?? disabledBenefitStocks.length;
  const portfolioRefreshedAt = ownedSnapshot?.refreshed_at ?? null;

  function updateRoiSort(key: StockRoiSortKey) {
    setRoiSort((current) => current.key === key
      ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
      : { key, direction: defaultSortDirection(key) });
  }

  function exportPlanner() {
    if (!roiData) return;
    try {
      const data: StockPlannerExport = {
        format: "torn-stock-planner", version: 1, asOf: plannerAsOf,
        roi: roiData, portfolio: ownedSnapshot,
        settings: {
          cash: strategyCashInputs, privateIsland: privateIslandInputs, manualCityBankActive, bankMerits,
          includeFhgTciHybrid, fhgTciHybridActive, includePrivateIslandRental,
          lockedStockIds: [...lockedStockIds], manualOwnedRowIds: [...manualOwnedRowIds], minimumRoi, affordableOnly, hideOwnedBlocks,
        },
      };
      const url = URL.createObjectURL(new Blob([serializeStockPlannerExport(data)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `stock-planner-${new Date(data.asOf * 1000).toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError(null);
      setMessage("Planner exported. The file contains portfolio details and planner values, without API keys or login details.");
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to export planner."); }
  }

  return (
    <>
      {error ? <div className="error-panel">{error}</div> : null}
      {message ? <div className="dashboard-suggestion-success">{message}</div> : null}

      <section className="hero-panel compact-hero-panel">
        <div>
          <p className="eyebrow">Stocks</p>
          <h2>
            Stock ROI
            <span className="data-wip-badge" title="Stock ROI is still being verified.">WIP</span>
          </h2>
          <p>Active benefit increments priced from current shares and your benefit values.</p>
        </div>
        <button type="button" className="panel-action-button" disabled={isLoading || Boolean(imported)} onClick={loadData}>
          <RefreshCw size={14} className={isLoading ? "spinning-icon" : ""} />
          {isLoading ? "Refreshing" : "Refresh"}
        </button>
      </section>

      <section className="status-grid stock-status-grid stock-investment-status-grid">
        <StatusMetric
          className="stock-best-block-card"
          label={ownedSnapshot ? "Best next buy" : "Best opportunity"}
          value={bestBuyRecommendation ? bestOpportunityTitle(bestBuyRecommendation.row) : "-"}
          detail={bestBuyRecommendation
            ? (
              <span className="stock-metric-detail-stack">
                <span>{formatPercent(bestBuyRecommendation.roi_percent)} ROI</span>
                <span>{formatInstructionMoney(bestBuyRecommendation.annual_return)} Expected annual return</span>
              </span>
            )
            : rows.length > 0
              ? ownedSnapshot ? "All eligible opportunities already covered" : "No eligible opportunity"
              : "No priced rows"}
        />
        <OwnedInvestmentSummaryMetric summary={ownedInvestmentSummary} />
        <DataFreshnessMetric
          stockPricesRefreshedAt={stockPricesRefreshedAt}
          benefitValuesRefreshedAt={benefitValuesRefreshedAt}
          portfolioRefreshedAt={portfolioRefreshedAt}
        />
        <MissingValuesMetric
          missingValueCount={missingValueCount}
          disabledCount={disabledStockCount}
          onOpen={openBenefitValues}
        />
      </section>

      <CollapsiblePanel
        title="Planner setup"
        collapsed={!isPlannerSetupOpen}
        onToggle={togglePlannerSetup}
        className="stock-planner-setup-panel"
        control={(
          <div className="stock-setup-summary" aria-label="Planner setup summary">
            <span>
              <strong>{ownedSnapshot ? formatNumber(ownedStockCount) : "No"}</strong>
              <small>{ownedSnapshot ? "Stocks loaded" : "Snapshot"}</small>
            </span>
            <span>
              <strong>{formatMoney(budget ?? 0)}</strong>
              <small>Cash now</small>
            </span>
            <span>
              <strong>{invalidStrategyCashInputs || weeklyInvestmentIncome === null ? "-" : formatMoney(weeklyInvestmentIncome + weeklyAdditionalIncome)}</strong>
              <small>Income / week</small>
            </span>
            <span>
              <strong>{cityBankActive ? "Active" : "Inactive"}</strong>
              <small>Bank {formatNumber(bankMerits)}/10</small>
            </span>
            {SHOW_FHG_TCI_HYBRID_CONTROLS ? <span>
              <strong>{effectiveFhgTciHybridActive ? "Yes" : "No"}</strong>
              <small>Hybrid owned</small>
            </span> : null}
            <span>
              <strong>{formatNumber(activeFilterCount)}</strong>
              <small>Filters</small>
            </span>
          </div>
        )}
      >
        <div className="stock-planner-setup-grid">
          <div className="stock-owned-settings-section">
            <div className="stock-owned-settings-title">
              <strong>Portfolio</strong>
              <span>{ownedSnapshot ? `${formatNumber(ownedCoveredBlockCount)} active blocks covered` : "Used only in this browser"}</span>
            </div>
            <div className="stock-owned-controls-grid">
              <label>
                <span>Limited API key</span>
                <input
                  type="password"
                  disabled={Boolean(imported)}
                  value={ownedApiKey}
                  onChange={(event) => setOwnedApiKey(event.target.value)}
                  placeholder="Paste Limited key"
                  autoComplete="off"
                  aria-describedby="stock-owned-api-disclosure"
                />
                <small className="stock-owned-key-note">
                  Limited access is required for portfolio imports. Public keys work for sign-in only. Stored only in this browser.
                </small>
              </label>
              <button
                type="button"
                className="panel-action-button secondary"
                disabled={isRefreshingOwnedStocks || Boolean(imported)}
                onClick={refreshOwnedStocks}
                aria-describedby="stock-owned-api-disclosure"
              >
                <RefreshCw size={14} className={isRefreshingOwnedStocks ? "spinning-icon" : ""} />
                {isRefreshingOwnedStocks ? "Refreshing" : "Refresh owned stocks"}
              </button>
              <button
                type="button"
                className="panel-action-button secondary"
                disabled={!ownedApiKey && !ownedSnapshot}
                onClick={clearOwnedStocks}
              >
                <RotateCcw size={14} />
                Clear
              </button>
            </div>
            {ownedImportProgress ? (
              <div className="stock-owned-settings-description" role="status" aria-label="Portfolio import status">
                <p>{ownedImportProgress.stocks.status === "loading" ? "Loading stock holdings…"
                  : ownedImportProgress.stocks.status === "success" ? `Owned stocks loaded: ${formatNumber(ownedImportProgress.stocks.value.stocks.length)} stocks.`
                    : ownedImportProgress.stocks.error}</p>
                <p>{ownedImportProgress.bank.status === "loading" ? "Loading City Bank details separately…"
                  : ownedImportProgress.bank.status === "error" ? ownedImportProgress.bank.error
                    : ownedImportProgress.bank.value === null ? "Torn reported no City Bank investment." : "City Bank investment details loaded."}</p>
                <p>{ownedImportProgress.merits.status === "loading" ? "Loading bank merits separately…"
                  : ownedImportProgress.merits.status === "error" ? ownedImportProgress.merits.error
                    : `Bank merits loaded: ${formatNumber(ownedImportProgress.merits.value)}/10.`}</p>
              </div>
            ) : null}
            <p id="stock-owned-api-disclosure" className="stock-owned-settings-description">
              Refreshing owned stocks calls Torn’s stocks, merits and money endpoints directly from your browser.
              <br />
              Your API key and imported portfolio data are saved only in your browser and aren’t sent to our server.
            </p>
          </div>

          <div className="stock-owned-settings-section">
            <div className="stock-owned-settings-title">
              <strong>City Bank</strong>
              <span>{bankValue ? "Return confirmed by API" : cityBankActive ? `Estimated with ${formatNumber(bankMerits)}/10 merits` : "Generic estimate"}</span>
            </div>
            <div className="stock-city-bank-controls">
              <label className="stock-owned-hide-toggle">
                <input
                  type="checkbox"
                  checked={cityBankActive}
                  disabled={bankInvestment !== undefined}
                  title={bankInvestment !== undefined ? "Ownership comes from your last API refresh." : undefined}
                  onChange={(event) => {
                    const nextActive = event.target.checked;
                    setCityBankActive(nextActive);
                    saveCityBankStorage(storageUserId, nextActive, bankMerits);
                  }}
                />
                <span>City Bank investment active</span>
              </label>
              <label className="stock-city-bank-merits">
                <span>Bank merits</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10}
                  step={1}
                  value={bankMerits}
                  disabled={bankValue !== null}
                  title={bankValue ? "Imported profit already reflects the deposit's bonuses." : undefined}
                  onChange={(event) => {
                    const nextMerits = clampBankMerits(event.target.value);
                    setBankMerits(nextMerits);
                    saveCityBankStorage(storageUserId, cityBankActive, nextMerits);
                  }}
                />
              </label>
            </div>
            <div className="stock-owned-settings-description" role="group" aria-label="Imported City Bank details">
              {ownedSnapshot?.city_bank === undefined ? (
                <p>{ownedImportProgress?.bank.status === "loading" ? "Loading bank details from Torn…" : "Bank details not loaded. Use Refresh owned stocks to import them from Torn."}</p>
              ) : ownedSnapshot.city_bank === null ? (
                <p>No City Bank investment reported by Torn at the last refresh ({formatDate(ownedSnapshot.refreshed_at)}).</p>
              ) : (
                <>
                  <p>
                    Imported investment: {formatMoney(bankValue!.principal)} principal reserved for reinvestment · {formatMoney(bankValue!.profit)} profit available at maturity · {bankValue!.duration}-day term.
                    {" "}Scheduled forecasts include this deposit automatically.
                  </p>
                  <p>
                    {ownedSnapshot.city_bank.until <= ownedSnapshot.refreshed_at
                      ? "Ready to withdraw at last refresh."
                      : `Matures ${formatDate(ownedSnapshot.city_bank.until)} · ${formatNumber((ownedSnapshot.city_bank.until - ownedSnapshot.refreshed_at) / 86400)} days remaining at last refresh.`}
                    {" "}Updated {formatDate(ownedSnapshot.refreshed_at)}.
                  </p>
                  <p>Confirmed by API. Renewals are estimated from your current deposit, assuming the same term and bonuses. Merits and TCI are not added again.</p>
                </>
              )}
            </div>
          </div>

          {SHOW_FHG_TCI_HYBRID_CONTROLS ? <div className="stock-owned-settings-section">
            <div className="stock-owned-settings-title">
              <strong>FHG/TCI Hybrid</strong>
              <span>{includeFhgTciHybrid ? "Shown in recommendations" : "Hidden from recommendations"}</span>
            </div>
            <p className="stock-owned-settings-description">
              Enables the FHG/TCI Hybrid stock option. This simulates owning the TCI block for one week when you refresh your investment,
              then selling it and holding the FHG block for the remaining time. This give the bank interest boost from TCI while providing
              the FHG block revenue, minus 1 week every 9 months.
            </p>
            <div className="stock-hybrid-controls">
              <label className="stock-owned-hide-toggle">
                <input
                  type="checkbox"
                  checked={includeFhgTciHybrid}
                  onChange={(event) => setIncludeFhgTciHybrid(event.target.checked)}
                />
                <span className="stock-owned-toggle-text">
                  <span>
                    Enable FHG/TCI Hybrid option
                    <span
                      className="data-wip-badge stock-hybrid-wip-badge"
                      title="Hybrid stock planning is still being verified."
                    >
                      WIP
                    </span>
                  </span>
                </span>
              </label>
              <label className="stock-owned-hide-toggle">
                <input
                  type="checkbox"
                  checked={effectiveFhgTciHybridActive}
                  disabled={!canMarkFhgTciHybridActive}
                  onChange={(event) => {
                    const nextActive = event.target.checked;
                    if (nextActive && !canMarkFhgTciHybridActive) {
                      return;
                    }
                    setFhgTciHybridActive(nextActive);
                    saveFhgTciHybridStorage(storageUserId, nextActive);
                  }}
                />
                <span className="stock-owned-toggle-text">
                  <span>FHG/TCI Hybrid already owned</span>
                  {!canMarkFhgTciHybridActive ? <small>{fhgTciHybridActiveHint}</small> : null}
                </span>
              </label>
            </div>
          </div> : null}

          <div className="stock-owned-settings-section">
            <div className="stock-owned-settings-title">
              <strong>Private Island rental</strong>
              <span>{!includePrivateIslandRental ? "Hidden from recommendations" : activePrivateIslandRentalCount > 0 ? "Included in summary" : "Available as an option"}</span>
            </div>
            <label className="stock-owned-hide-toggle stock-private-island-toggle">
              <input
                type="checkbox"
                checked={includePrivateIslandRental}
                onChange={(event) => {
                  const nextEnabled = event.target.checked;
                  setIncludePrivateIslandRental(nextEnabled);
                  savePrivateIslandEnabledStorage(storageUserId, nextEnabled);
                }}
              />
              <span>Enable Private Island rental option</span>
            </label>
            <div className="stock-private-island-grid">
              <label>
                <span>How many renting?</span>
                <input
                  inputMode="numeric"
                  value={privateIslandInputs.count}
                  onChange={(event) => updatePrivateIslandInput("count", event.target.value)}
                  placeholder="0"
                />
              </label>
              <label>
                <span>Cost each</span>
                <input
                  inputMode="text"
                  title={MONEY_INPUT_HINT}
                  value={privateIslandInputs.costEach}
                  onChange={(event) => updatePrivateIslandInput("costEach", event.target.value)}
                  placeholder="1,700,000,000"
                />
              </label>
              <label>
                <span>Daily rent each</span>
                <input
                  inputMode="text"
                  title={MONEY_INPUT_HINT}
                  value={privateIslandInputs.dailyRentEach}
                  onChange={(event) => updatePrivateIslandInput("dailyRentEach", event.target.value)}
                  placeholder="900,000"
                />
              </label>
              <label>
                <span>Vacant days / yr</span>
                <input
                  inputMode="numeric"
                  value={privateIslandInputs.vacantDays}
                  onChange={(event) => updatePrivateIslandInput("vacantDays", event.target.value)}
                  placeholder="7"
                />
              </label>
            </div>
          </div>

        </div>
      </CollapsiblePanel>

      <section className="panel stock-cash-flow-panel">
        <PanelHeader title="Strategy cash flow" aside="Income per week" icon={<BadgeDollarSign size={18} />} />
        <div className="stock-cash-flow-content">
          <div className="stock-investment-controls">
            <div className="stock-investment-control-fields stock-strategy-cash-fields">
              <label>
                <span>Cash available now</span>
                <input
                  inputMode="text"
                  title={MONEY_INPUT_HINT}
                  value={investmentAmount}
                  onChange={(event) => updateStrategyCashInput("cashAvailable", event.target.value)}
                  placeholder="0"
                />
              </label>
              <label>
                <span>Investment income / week</span>
                <input
                  readOnly
                  value={weeklyInvestmentIncome === null ? "Refresh required" : formatMoney(weeklyInvestmentIncome)}
                  aria-describedby="stock-strategy-income-help"
                />
              </label>
              <label>
                <span>Additional income / week</span>
                <input
                  inputMode="text"
                  title={MONEY_INPUT_HINT}
                  value={strategyCashInputs.additionalIncomePerWeek}
                  onChange={(event) => updateStrategyCashInput("additionalIncomePerWeek", event.target.value)}
                  placeholder="0"
                  aria-describedby="stock-strategy-income-help"
                />
              </label>
            </div>
            <button
              type="button"
              className="panel-action-button secondary stock-investment-clear-button"
              disabled={!strategyCashInputsChanged}
              onClick={() => {
                const next = { cashAvailable: "", investmentIncomePerWeek: "", additionalIncomePerWeek: "" };
                setStrategyCashInputs(next);
                saveStrategyCashInputs(storageUserId, next);
              }}
            >
              <RotateCcw size={14} />
              Reset cash flow
            </button>
          </div>
          <p id="stock-strategy-income-help" className="stock-owned-settings-description">
            Investment income is a weekly income from your owned stock payouts<br />
            Additional income is any additional non-stock money you want to invest.<br />
            Cash available now is the raw cash you currently have available &amp; not invested.
          </p>
          {strategyCashInputs.investmentIncomePerWeek.trim() !== "" ? <p className="stock-owned-settings-description">Your saved weekly investment income override is preserved but is not applied to scheduled forecasts.</p> : null}
          {invalidStrategyCashInputs ? <p role="alert" className="error-panel">Enter zero or a positive amount for each cash flow input.</p> : null}
        </div>
      </section>

      <section className="panel stock-next-buys-panel">
        <PanelHeader
          title="Investment strategy"
          icon={<BadgeDollarSign size={18} />}
          control={(
            <div className="stock-strategy-header-controls">
              {strategyPanelTab === "strategy" ? (<>
                <label className="stock-strategy-details">
                  <span>Targets</span>
                  <select
                    value={strategySavingsTargets}
                    onChange={(event) => setStrategySavingsTargets(Number(event.target.value))}
                    aria-controls="stock-strategy-path-panel"
                    aria-label="Savings targets to forecast"
                  >
                    {Array.from({ length: MAX_STOCK_STRATEGY_SAVINGS_TARGETS }, (_, index) => (
                      <option key={index + 1} value={index + 1}>{index + 1}</option>
                    ))}
                  </select>
                </label>
                <label className="stock-strategy-details">
                  <span>Details</span>
                  <select
                    value={strategyDetailLevel}
                    onChange={(event) => setStrategyDetailLevel(event.target.value as StockStrategyDetailLevel)}
                    aria-controls="stock-strategy-path-panel"
                  >
                    <option value="low">Low</option>
                    <option value="standard">Standard</option>
                    <option value="high">High</option>
                  </select>
                </label>
              </>) : null}
              <span>{rebalanceRecommendations.length + strategyTimeline.length > 0 ? `${formatNumber(rebalanceRecommendations.length + strategyTimeline.length)} ideas` : "No ideas"}</span>
            </div>
          )}
        />
        <div className="stock-strategy-tabs" role="tablist" aria-label="Investment strategy views">
          <button
            type="button"
            className={`stock-strategy-tab${strategyPanelTab === "strategy" ? " active" : ""}`}
            role="tab"
            aria-selected={strategyPanelTab === "strategy"}
            aria-controls="stock-strategy-path-panel"
            id="stock-strategy-path-tab"
            onClick={() => setStrategyPanelTab("strategy")}
          >
            <span>Strategy path</span>
            <strong>{formatNumber(strategyTimeline.length)}</strong>
          </button>
          <button
            type="button"
            className={`stock-strategy-tab${strategyPanelTab === "rebalance" ? " active" : ""}`}
            role="tab"
            aria-selected={strategyPanelTab === "rebalance"}
            aria-controls="stock-rebalance-ideas-panel"
            id="stock-rebalance-ideas-tab"
            onClick={() => setStrategyPanelTab("rebalance")}
          >
            <span>Rebalance ideas</span>
            <strong>{formatNumber(rebalanceRecommendations.length)}</strong>
          </button>
        </div>
        <div className="stock-suggested-layout">
          {strategyPanelTab === "rebalance" ? (
            <div
              className="stock-suggested-section"
              role="tabpanel"
              id="stock-rebalance-ideas-panel"
              aria-labelledby="stock-rebalance-ideas-tab"
            >
              <div className="stock-suggested-heading">
                <strong>Rebalance ideas</strong>
                <span>Sell one, buy one</span>
              </div>
              {!ownedSnapshot ? (
                <EmptyState text="Load owned stocks to find rebalance ideas" />
              ) : rebalanceRecommendations.length === 0 ? (
                <EmptyState text="No clear rebalance upgrade found" />
              ) : (
                <div className="stock-rebalance-list">
                  {rebalanceRecommendations.map((recommendation) => (
                    <RebalanceRecommendationRow
                      key={`${recommendation.sell_stock_id}:${recommendation.proposed.row.row_id}`}
                      recommendation={recommendation}
                      bankMerits={bankMerits}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              className="stock-suggested-section"
              role="tabpanel"
              id="stock-strategy-path-panel"
              aria-labelledby="stock-strategy-path-tab"
            >
              <div className="stock-suggested-heading">
                <strong>Strategy path</strong>
                <span>ROI-first milestones</span>
              </div>
              {strategyForecast.as_of !== null ? <p className="stock-owned-settings-description">Dates follow UTC daily progress.</p> : null}
              {strategyForecastPending && !invalidStrategyCashInputs ? <p role="status" className="stock-owned-settings-description">Updating the forecast for your new cash amounts…</p> : null}
              {strategyForecast.warnings.map((warning) => <p key={warning} className="stock-owned-settings-description">{warning}</p>)}
              {invalidStrategyCashInputs ? (
                <EmptyState text="Enter valid cash and weekly income amounts to estimate the strategy path" />
              ) : ownedImportProgress?.stocks.status === "success" && ownedImportProgress.bank.status === "loading" ? (
                <EmptyState text="Your holdings are loaded. Payout planning will be available when City Bank details finish loading." />
              ) : strategyForecast.issues.length > 0 ? (
                <div role="status">{strategyForecast.issues.map((issue) => <EmptyState key={issue} text={issue} />)}</div>
              ) : strategyTimeline.length === 0 ? (
                <EmptyState text={strategyForecast.end_reason === "no_options"
                  ? "Nothing left to buy: every investment is already owned, excluded or worth less than $1m a year"
                  : "No strategy path matches the current budget"} />
              ) : (
                <>
                  {strategyForecast.savings_target ? <SavingsTargetSummary target={strategyForecast.savings_target} asOf={strategyForecast.as_of} compact={strategyDetailLevel === "low"} /> : null}
                  <div className="stock-milestone-list">
                    {strategyTimeline.map(({ step, ...timing }, index) => (
                      <StrategyStepRow
                        key={`${index}:${step.kind}:${step.recommendation.row.row_id}`}
                        step={step}
                        timing={timing}
                        detailLevel={strategyDetailLevel}
                        index={index}
                        bankMerits={bankMerits}
                      />
                    ))}
                  </div>
                  {strategyForecast.end_reason ? (
                    <p className="stock-owned-settings-description">
                      <strong>Why the path ends here:</strong> {strategyEndReasonText(strategyForecast.end_reason, strategySavingsTargets)}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      </section>

      <CollapsiblePanel
        title="Investment returns"
        aside={`${formatNumber(rows.length)} shown / ${formatNumber(totalPricedRows)} total`}
        collapsed={!isInvestmentReturnsOpen}
        onToggle={toggleInvestmentReturns}
        className="table-panel"
      >
        <div className="stock-table-filter-panel">
          <div className="stock-owned-settings-title">
            <strong>Table filters</strong>
            <span>{tableFiltersActive ? `${formatNumber(rows.length)} matching blocks` : "Table display only"}</span>
          </div>
          <div className="stock-table-filter-controls">
            <div className="stock-investment-control-fields stock-table-filter-fields">
              <label>
                <span>Minimum ROI %</span>
                <input
                  inputMode="decimal"
                  value={minimumRoi}
                  onChange={(event) => setMinimumRoi(event.target.value)}
                  placeholder="Optional"
                />
              </label>
            </div>
            <div className="stock-investment-toggle-list">
              <label className="stock-investment-toggle-row">
                <input
                  type="checkbox"
                  checked={hideOwnedBlocks}
                  onChange={(event) => setHideOwnedBlocks(event.target.checked)}
                />
                <span>Hide owned blocks</span>
              </label>
              <label className="stock-investment-toggle-row">
                <input
                  type="checkbox"
                  checked={affordableOnly}
                  onChange={(event) => setAffordableOnly(event.target.checked)}
                />
                <span>Affordable only</span>
              </label>
            </div>
            <button
              type="button"
              className="panel-action-button secondary stock-investment-clear-button"
              disabled={!tableFiltersActive}
              onClick={() => {
                setHideOwnedBlocks(false);
                setMinimumRoi(DEFAULT_MINIMUM_ROI);
                setAffordableOnly(false);
              }}
            >
              <RotateCcw size={14} />
              Clear filters
            </button>
          </div>
        </div>
        {isLoading ? (
          <EmptyState text="Loading stock ROI" />
        ) : rows.length === 0 ? (
          <EmptyState text="No investment opportunities match the current filters" />
        ) : (
          <>
            <p className="stock-payout-snapshot-note">
              {ownedSnapshot
                ? imported ? `Replaying payout progress saved on ${formatStrategyDate(ownedSnapshot.refreshed_at)}.`
                  : `Payout progress at last refresh: ${formatDate(ownedSnapshot.refreshed_at)}. Use Refresh owned stocks to update after collecting. Progress advances at Torn's daily rollover.`
                : "Refresh owned stocks to load payout progress for your holdings."}
            </p>
            <StockRoiTable rows={rows} ownedShares={ownedShares} ownedSnapshot={ownedSnapshot} manuallyOwnedRowIds={manualOwnedRowIds} lockedStockIds={lockedStockIds} hasOwnedSnapshot={hasOwnershipState} cityBankActive={cityBankActive} privateIslandActive={activePrivateIslandRentalCount > 0} fhgTciHybridActive={effectiveFhgTciHybridActive} fhgTciHybridBaselineShares={fhgTciHybridBaselineShares} fhgTciHybridReservedShares={fhgTciHybridReservedShares} bankMerits={bankMerits} sort={roiSort} onSort={updateRoiSort} onToggleOwned={toggleManualOwnedRow} />
          </>
        )}
      </CollapsiblePanel>

      <CollapsiblePanel
        title="Benefit values"
        collapsed={!isBenefitValuesOpen}
        onToggle={toggleBenefitValues}
        className="stock-benefit-values-panel table-panel"
        control={!imported ? (
          <div className="stock-benefit-panel-actions">
            <span>{formatNumber(benefits.length)} editable</span>
            <span>{formatNumber(disabledBenefitStocks.length)} disabled</span>
            <button
              type="button"
              className="panel-action-button secondary"
              disabled={isLoading || isRefreshingBenefitPrices}
              onClick={refreshBenefitPrices}
            >
              <RefreshCw size={14} className={isRefreshingBenefitPrices ? "spinning-icon" : ""} />
              {isRefreshingBenefitPrices ? "Force refreshing" : "Force refresh"}
            </button>
          </div>
        ) : undefined}
      >
        {imported ? <p className="stock-owned-settings-description">This test planner uses the reward values and stock prices in the imported file.</p> : isLoading ? (
          <EmptyState text="Loading benefit values" />
        ) : benefits.length === 0 && disabledBenefitStocks.length === 0 ? (
          <EmptyState text="No editable active benefits found" />
        ) : (
          <BenefitValuesTable
            benefits={benefits}
            disabledStocks={disabledBenefitStocks}
            inputs={benefitInputs}
            savingBenefitKey={savingBenefitKey}
            savingDisabledStockId={savingDisabledStockId}
            onInputChange={(benefitKey, value) => setBenefitInputs((current) => ({ ...current, [benefitKey]: value }))}
            onSave={saveBenefit}
            onReset={resetBenefit}
            onDisableStock={(stock) => updateBenefitStockDisabled(stock, true)}
            onEnableStock={(stock) => updateBenefitStockDisabled(stock, false)}
          />
        )}
      </CollapsiblePanel>

      <section className="panel stock-planner-transfer" aria-label="Share planner">
        <div className="stock-planner-transfer-actions">
          <button type="button" className="panel-action-button secondary" disabled={isLoading || !roiData || isRefreshingOwnedStocks} onClick={exportPlanner}>Export planner</button>
          <button type="button" className="panel-action-button secondary" disabled={isImporting} onClick={() => importFileInput.current?.click()}>{isImporting ? "Importing…" : "Import planner"}</button>
          <input ref={importFileInput} type="file" accept=".json,application/json" hidden aria-label="Import planner file" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void onImport(file);
          }} />
          {imported ? <button type="button" className="panel-action-button" onClick={onExitImport}>Return to my planner</button> : null}
        </div>
        {!imported ? <p className="stock-owned-settings-description">Import opens a temporary test planner using the file’s prices and portfolio snapshot date.</p> : null}
      </section>
    </>
  );
}

function StockRoiTable({
  rows,
  ownedShares,
  ownedSnapshot,
  manuallyOwnedRowIds,
  lockedStockIds,
  hasOwnedSnapshot,
  cityBankActive,
  privateIslandActive,
  fhgTciHybridActive,
  fhgTciHybridBaselineShares,
  fhgTciHybridReservedShares,
  bankMerits,
  sort,
  onSort,
  onToggleOwned,
}: {
  rows: StockInvestmentRecommendationRow[];
  ownedShares: Map<number, number>;
  ownedSnapshot: OwnedStockSnapshot | null;
  manuallyOwnedRowIds: ReadonlySet<string>;
  lockedStockIds: ReadonlySet<number>;
  hasOwnedSnapshot: boolean;
  cityBankActive: boolean;
  privateIslandActive: boolean;
  fhgTciHybridActive: boolean;
  fhgTciHybridBaselineShares?: ReadonlyMap<number, number>;
  fhgTciHybridReservedShares?: ReadonlyMap<number, number>;
  bankMerits: number;
  sort: StockRoiSort;
  onSort: (key: StockRoiSortKey) => void;
  onToggleOwned: (row: StockInvestmentRecommendationRow, owned: boolean) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="stock-status-table stock-investment-table">
        <thead>
          <tr>
            <th className="stock-col-own">Own</th>
            <SortableHeader label="Ticker" sortKey="acronym" sort={sort} onSort={onSort} className="stock-col-symbol" />
            <SortableHeader label="Name" sortKey="name" sort={sort} onSort={onSort} className="stock-col-name" />
            <SortableHeader label="Shares" sortKey="shares" sort={sort} onSort={onSort} className="stock-col-shares" />
            <SortableHeader label="Cost" sortKey="increment_cost" sort={sort} onSort={onSort} className="stock-col-cost" />
            <SortableHeader label="Benefit" sortKey="benefit" sort={sort} onSort={onSort} className="stock-col-benefit" />
            <SortableHeader label="Annual" sortKey="annual_return" sort={sort} onSort={onSort} className="stock-col-return" />
            <SortableHeader label="Break even" sortKey="days_to_break_even" sort={sort} onSort={onSort} className="stock-col-break-even" />
            <SortableHeader label="ROI" sortKey="roi_percent" sort={sort} onSort={onSort} className="stock-col-roi" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isStockRow = isStockInvestmentRow(row);
            const owned = isStockRow ? ownedShares.get(row.stock_id) ?? 0 : 0;
            const isLocked = isStockRow && lockedStockIds.has(row.stock_id);
            const ownsIncrement = isInvestmentRowCovered(row, ownedShares, hasOwnedSnapshot, cityBankActive, fhgTciHybridActive, privateIslandActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares);
            const rowMetrics = stockInvestmentRowMetrics(row, { ownedShares, hasOwnedSnapshot, fhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares });
            const costDetail = stockCostDetail(row, rowMetrics);
            const showRawRoi = rowMetrics.personalized && !rowMetrics.covered && rowMetrics.roi_percent !== row.roi_percent;
            const ownChecked = investmentRowOwnChecked(row, ownsIncrement, cityBankActive, privateIslandActive, manuallyOwnedRowIds);
            const bankFromApi = Boolean(ownedSnapshot?.city_bank);
            const includedBankBonus = bankFromApi && isBankInterestBonusRow(row);
            const ownDisabled = isFhgTciHybridRow(row) || (row.investment_type === "city_bank" && ownedSnapshot?.city_bank !== undefined);
            return (
              <tr key={row.row_id} className={ownsIncrement ? "stock-owned-increment-row" : undefined}>
                <td className="stock-col-own" data-label="Own">
                  <input
                    type="checkbox"
                    checked={ownChecked}
                    disabled={ownDisabled}
                    title={ownDisabled ? row.investment_type === "city_bank" ? "Ownership comes from your last API refresh." : "Use the FHG/TCI Hybrid setting for this synthetic option." : undefined}
                    onChange={(event) => onToggleOwned(row, event.target.checked)}
                  />
                </td>
                <td className="stock-col-symbol" data-label="Ticker">
                  <span className="stock-symbol-chip">{row.acronym ?? (row.stock_id ? `#${row.stock_id}` : "-")}</span>
                </td>
                <td className="stock-col-name" data-label="Name">
                  <span className="stock-benefit-cell">
                    <strong>{row.name ?? "-"}</strong>
                    <small>{stockRowSubtitle(row, isStockRow, bankMerits, bankFromApi)}</small>
                  </span>
                </td>
                <td className="stock-col-shares" data-label="Shares">
                  <span className="stock-benefit-cell stock-shares-cell">
                    <strong>
                      {isPrivateIslandRentalRow(row) ? (
                        "Rental"
                      ) : !isStockRow ? (
                        "-"
                      ) : row.increment === 1 ? (
                        formatNumber(row.required_shares ?? 0)
                      ) : (
                        <span className="stock-tooltip-value" title={`Total shares needed for this increment: ${formatNumber(row.total_shares_required ?? 0)}`}>
                          {formatNumber(row.required_shares ?? 0)}
                        </span>
                      )}
                    </strong>
                    {isStockRow && owned > 0 ? <small>Owned: {formatNumber(owned)}</small> : null}
                    {isLocked ? <small>Locked</small> : null}
                  </span>
                </td>
                <td className="stock-col-cost" data-label="Cost">
                  <span className="stock-cost-cell">
                    <span
                      className={isStockRow && row.increment !== 1 ? "stock-tooltip-value" : undefined}
                      title={isStockRow && row.increment !== 1 ? `Total cost through this increment: ${formatMoney(row.total_cost)}` : undefined}
                    >
                      {formatMoney(rowMetrics.estimated_cost)}
                    </span>
                    {costDetail ? <small>{costDetail}</small> : null}
                  </span>
                </td>
                <td className="stock-col-benefit" data-label="Benefit">
                  <span className="stock-benefit-cell">
                    <strong>{row.benefit_description}</strong>
                    <small>{includedBankBonus ? "Bank bonuses are included in the imported return; no extra income assumed" : stockBenefitDetail(row, isStockRow, bankMerits, bankFromApi)}</small>
                    {includedBankBonus && owned > 0 ? <small>Kept by planner to preserve bank bonuses</small> : null}
                    {row.investment_type === "city_bank" ? <small>{formatMoney(row.benefit_value)} per {row.frequency_days}-day term</small> : null}
                    {row.investment_type === "city_bank" ? (
                      <CityBankPayoutProgress snapshot={ownedSnapshot} />
                    ) : isStockRow && ownsStockIncrement(owned, row.total_shares_required) ? (
                      <StockPayoutProgress row={row} position={ownedSnapshot?.stocks.find((stock) => stock.stock_id === row.stock_id)} />
                    ) : null}
                  </span>
                </td>
                <td className="stock-col-return" data-label="Annual">{includedBankBonus ? "Included in BANK" : formatMoney(row.annual_return)}</td>
                <td className="stock-col-break-even" data-label="Break even">{includedBankBonus || !Number.isFinite(rowMetrics.days_to_break_even) ? "-" : `${formatNumber(Math.round(rowMetrics.days_to_break_even))} days`}</td>
                <td className="stock-col-roi" data-label="ROI">
                  <span className="stock-benefit-cell">
                    <span className={`stock-roi-chip ${roiTone(rowMetrics.roi_percent)}`}>{includedBankBonus ? "-" : formatPercent(rowMetrics.roi_percent)}</span>
                    {showRawRoi ? <small>Block: {formatPercent(row.roi_percent)}</small> : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CityBankPayoutProgress({ snapshot }: { snapshot: OwnedStockSnapshot | null }) {
  const investment = snapshot?.city_bank;
  if (!snapshot || investment === undefined) {
    return <span className="stock-payout-progress"><small>Bank timing unavailable · refresh owned stocks</small></span>;
  }
  if (investment === null) {
    return <span className="stock-payout-progress"><small>No bank investment at last refresh</small></span>;
  }
  const daysRemaining = Math.max(0, (investment.until - snapshot.refreshed_at) / 86400);
  const days = formatNumber(daysRemaining);
  return (
    <span className={`stock-payout-progress${daysRemaining === 0 ? " ready" : ""}`} title={`At last refresh: ${formatDate(snapshot.refreshed_at)}`}>
      <small>{daysRemaining === 0
        ? "Ready to withdraw"
        : daysRemaining < 0.1 ? "Less than 0.1 days remaining" : `${days} ${days === "1" ? "day" : "days"} remaining`}</small>
      <small>{investment.duration}-day term · Matures {formatDate(investment.until)}</small>
    </span>
  );
}

function StockPayoutProgress({ row, position }: {
  row: StockInvestmentRoiRow;
  position: OwnedStockPosition | undefined;
}) {
  const passive = isBankInterestBonusRow(row);
  const progress = ownedStockBenefitProgress({
    position, requiredShares: row.total_shares_required ?? 0, increment: row.increment ?? 1, passive,
  });
  const label = passive ? "Activation" : "Payout";
  if (progress.state === "unavailable") {
    return <span className="stock-payout-progress"><small>{label} progress unavailable · refresh owned stocks</small></span>;
  }
  if (progress.state === "next_cycle") {
    return <span className="stock-payout-progress"><small>Payout starts next cycle</small></span>;
  }
  if (progress.state === "ready") {
    return <span className="stock-payout-progress ready"><small>{passive ? "Benefit active" : "Ready to collect"}</small></span>;
  }
  const remaining = progress.frequency - progress.days;
  return (
    <span className="stock-payout-progress">
      <small>{label}: {progress.days}/{progress.frequency} days</small>
      <span
        className="stock-payout-progress-track"
        role="progressbar"
        aria-label={`${row.acronym ?? row.name ?? "Stock"} block ${row.increment} ${label.toLowerCase()} progress at last refresh`}
        aria-valuemin={0}
        aria-valuemax={progress.frequency}
        aria-valuenow={progress.days}
        aria-valuetext={`${progress.days} of ${progress.frequency} days`}
      >
        <span style={{ width: `${progress.days / progress.frequency * 100}%` }} />
      </span>
      <small>{remaining > 0
        ? `${remaining} ${remaining === 1 ? "day" : "days"} ${passive ? "until active" : "remaining"}`
        : "Cycle complete · refresh to confirm"}</small>
    </span>
  );
}

function SortableHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey: StockRoiSortKey;
  sort: StockRoiSort;
  onSort: (key: StockRoiSortKey) => void;
  className?: string;
}) {
  const isActive = sort.key === sortKey;
  return (
    <th className={className} aria-sort={isActive ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className={`sort-button stock-roi-sort-button${isActive ? " active" : ""}`}
        onClick={() => onSort(sortKey)}
      >
        <span>{label}</span>
        {isActive ? <span className="stock-sort-indicator" aria-hidden="true">{sort.direction === "asc" ? "▲" : "▼"}</span> : null}
      </button>
    </th>
  );
}

function BenefitValuesTable({
  benefits,
  disabledStocks,
  inputs,
  savingBenefitKey,
  savingDisabledStockId,
  onInputChange,
  onSave,
  onReset,
  onDisableStock,
  onEnableStock,
}: {
  benefits: StockBenefitValue[];
  disabledStocks: StockBenefitDisabledStock[];
  inputs: Record<string, string>;
  savingBenefitKey: string | null;
  savingDisabledStockId: number | null;
  onInputChange: (benefitKey: string, value: string) => void;
  onSave: (benefit: StockBenefitValue) => void;
  onReset: (benefit: StockBenefitValue) => void;
  onDisableStock: (stock: StockBenefitStock) => void;
  onEnableStock: (stock: StockBenefitDisabledStock) => void;
}) {
  const pricedBenefits = benefits.filter((benefit) => benefit.default_value !== null);
  const manualBenefits = benefits.filter((benefit) => benefit.default_value === null);

  return (
    <div className="stock-benefit-table-stack">
      {pricedBenefits.length > 0 ? (
        <BenefitValuesSection
          title="Priced values"
          aside={`${formatNumber(pricedBenefits.length)} default-backed`}
          benefits={pricedBenefits}
          inputs={inputs}
          savingBenefitKey={savingBenefitKey}
          savingDisabledStockId={savingDisabledStockId}
          onInputChange={onInputChange}
          onSave={onSave}
          onReset={onReset}
          onDisableStock={onDisableStock}
        />
      ) : null}
      {manualBenefits.length > 0 ? (
        <BenefitValuesSection
          id={MANUAL_BENEFIT_VALUES_SECTION_ID}
          title="Manual values"
          aside={`${formatNumber(manualBenefits.length)} manual-only`}
          benefits={manualBenefits}
          inputs={inputs}
          savingBenefitKey={savingBenefitKey}
          savingDisabledStockId={savingDisabledStockId}
          onInputChange={onInputChange}
          onSave={onSave}
          onReset={onReset}
          onDisableStock={onDisableStock}
        />
      ) : null}
      {disabledStocks.length > 0 ? (
        <DisabledBenefitStocksSection
          disabledStocks={disabledStocks}
          savingDisabledStockId={savingDisabledStockId}
          onEnableStock={onEnableStock}
        />
      ) : null}
    </div>
  );
}

function BenefitValuesSection({
  id,
  title,
  aside,
  benefits,
  inputs,
  savingBenefitKey,
  savingDisabledStockId,
  onInputChange,
  onSave,
  onReset,
  onDisableStock,
}: {
  id?: string;
  title: string;
  aside: string;
  benefits: StockBenefitValue[];
  inputs: Record<string, string>;
  savingBenefitKey: string | null;
  savingDisabledStockId: number | null;
  onInputChange: (benefitKey: string, value: string) => void;
  onSave: (benefit: StockBenefitValue) => void;
  onReset: (benefit: StockBenefitValue) => void;
  onDisableStock: (stock: StockBenefitStock) => void;
}) {
  return (
    <div id={id} className="stock-benefit-table-section">
      <div className="stock-benefit-table-title">
        <strong>{title}</strong>
        <span>{aside}</span>
      </div>
      <div className="table-scroll stock-benefit-table-frame">
        <table className="stock-status-table stock-benefit-values-table">
          <thead>
            <tr>
              <th>Benefit</th>
              <th>Default</th>
              <th>Custom</th>
              <th>Stocks</th>
              <th>Source</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {benefits.map((benefit) => (
              <BenefitValueRow
                key={benefit.benefit_key}
                benefit={benefit}
                inputValue={inputs[benefit.benefit_key] ?? ""}
                isSaving={savingBenefitKey === benefit.benefit_key}
                savingDisabledStockId={savingDisabledStockId}
                onInputChange={onInputChange}
                onSave={onSave}
                onReset={onReset}
                onDisableStock={onDisableStock}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BenefitValueRow({
  benefit,
  inputValue,
  isSaving,
  savingDisabledStockId,
  onInputChange,
  onSave,
  onReset,
  onDisableStock,
}: {
  benefit: StockBenefitValue;
  inputValue: string;
  isSaving: boolean;
  savingDisabledStockId: number | null;
  onInputChange: (benefitKey: string, value: string) => void;
  onSave: (benefit: StockBenefitValue) => void;
  onReset: (benefit: StockBenefitValue) => void;
  onDisableStock: (stock: StockBenefitStock) => void;
}) {
  const canSave = moneyInputValue(inputValue) !== null;
  const hasCustomValue = benefit.override_value !== null;
  const parsedInput = moneyInputValue(inputValue);
  const isChanged = parsedInput !== null && parsedInput !== benefit.effective_value;
  const canDisableStocks = benefit.default_value === null && benefit.effective_value === null;
  return (
    <tr>
      <td>
        <span className="stock-benefit-cell">
          <strong>{benefit.label}</strong>
          <small>{benefit.benefit_key}</small>
        </span>
      </td>
      <td>
        <span className="stock-money-cell">{formatMoney(benefit.default_value)}</span>
      </td>
      <td>
        <input
          className="stock-benefit-value-input"
          inputMode="text"
          title={MONEY_INPUT_HINT}
          value={inputValue}
          onChange={(event) => onInputChange(benefit.benefit_key, event.target.value)}
          placeholder={benefit.default_value === null ? "Set value" : "Custom value"}
        />
      </td>
      <td>
        <div className="stock-benefit-stock-list">
          {benefit.stocks.map((stock) => (
            <span key={stock.stock_id} className="stock-benefit-stock-chip">
              <span>{stockLabel(stock)}</span>
              {canDisableStocks ? (
                <button
                  type="button"
                  className="stock-text-button"
                  disabled={savingDisabledStockId === stock.stock_id}
                  onClick={() => onDisableStock(stock)}
                >
                  <Ban size={13} />
                  {savingDisabledStockId === stock.stock_id ? "Disabling" : "Disable"}
                </button>
              ) : null}
            </span>
          ))}
        </div>
      </td>
      <td>
        <span className={`stock-source-chip ${benefit.source}`}>{statusLabel(benefit.source)}</span>
      </td>
      <td>
        <div className="stock-benefit-actions">
          <button
            type="button"
            className="panel-action-button secondary"
            disabled={isSaving || !canSave || !isChanged}
            onClick={() => onSave(benefit)}
          >
            {isSaving ? <RefreshCw size={14} className="spinning-icon" /> : <Save size={14} />}
            Save
          </button>
          <button
            type="button"
            className="panel-action-button secondary"
            disabled={isSaving || !hasCustomValue}
            onClick={() => onReset(benefit)}
          >
            <RotateCcw size={14} />
            Reset
          </button>
        </div>
      </td>
    </tr>
  );
}

function DisabledBenefitStocksSection({
  disabledStocks,
  savingDisabledStockId,
  onEnableStock,
}: {
  disabledStocks: StockBenefitDisabledStock[];
  savingDisabledStockId: number | null;
  onEnableStock: (stock: StockBenefitDisabledStock) => void;
}) {
  return (
    <div className="stock-benefit-table-section">
      <div className="stock-benefit-table-title">
        <strong>Disabled stocks</strong>
        <span>{formatNumber(disabledStocks.length)} ignored</span>
      </div>
      <div className="stock-disabled-benefit-list">
        {disabledStocks.map((stock) => (
          <div key={stock.stock_id} className="stock-disabled-benefit-row">
            <span>
              <strong>{stockLabel(stock)}</strong>
              <small>{stock.label ?? stock.benefit_key}</small>
            </span>
            <button
              type="button"
              className="panel-action-button secondary"
              disabled={savingDisabledStockId === stock.stock_id}
              onClick={() => onEnableStock(stock)}
            >
              {savingDisabledStockId === stock.stock_id ? <RefreshCw size={14} className="spinning-icon" /> : <RotateCcw size={14} />}
              Enable
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function MissingValuesMetric({
  missingValueCount,
  disabledCount,
  onOpen,
}: {
  missingValueCount: number;
  disabledCount: number;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="metric-card stock-clickable-metric stock-missing-values-card" onClick={onOpen}>
      <span className="panel-kicker">Missing values</span>
      <strong className="metric-card-value">{formatNumber(missingValueCount)}</strong>
      <span className="metric-card-detail">
        {missingValueCount > 0 ? "Open Benefit values to set or disable stocks" : "All enabled benefits are priced"}
        {disabledCount > 0 ? ` - ${formatNumber(disabledCount)} disabled` : ""}
      </span>
    </button>
  );
}

function StatusMetric({
  label,
  value,
  detail,
  className,
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  detail: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="panel-kicker">{label}</span>
      <strong className="metric-card-value">{value}</strong>
      <span className="metric-card-detail">{detail}</span>
    </>
  );

  if (onClick) {
    return (
      <button type="button" className={`metric-card stock-clickable-metric${className ? ` ${className}` : ""}`} onClick={onClick}>
        {content}
      </button>
    );
  }

  return (
    <div className={`metric-card${className ? ` ${className}` : ""}`}>
      {content}
    </div>
  );
}

function DataFreshnessMetric({
  stockPricesRefreshedAt,
  benefitValuesRefreshedAt,
  portfolioRefreshedAt,
}: {
  stockPricesRefreshedAt: number | null;
  benefitValuesRefreshedAt: number | null;
  portfolioRefreshedAt: number | null;
}) {
  return (
    <div className="metric-card stock-data-freshness-card">
      <span className="panel-kicker">Data freshness</span>
      <div className="stock-data-freshness-list">
        <span>
          <small>Stock prices</small>
          <strong>{stockPricesRefreshedAt ? formatRelativeTime(stockPricesRefreshedAt) : "Not loaded"}</strong>
        </span>
        <span>
          <small>Benefit values</small>
          <strong>{benefitValuesRefreshedAt ? formatRelativeTime(benefitValuesRefreshedAt) : "Not loaded"}</strong>
        </span>
        <span>
          <small>Portfolio</small>
          <strong>{portfolioRefreshedAt ? formatRelativeTime(portfolioRefreshedAt) : "Not loaded"}</strong>
        </span>
      </div>
    </div>
  );
}

function OwnedInvestmentSummaryMetric({ summary }: { summary: OwnedInvestmentSummary }) {
  const label = ownedInvestmentSummaryLabel(summary);
  return (
    <div className="metric-card stock-owned-investment-summary-card" aria-label="Owned investment summary">
      <span className="panel-kicker">Owned investments</span>
      <div className="stock-owned-investment-summary">
        <strong>{label}</strong>
        {summary.invested > 0 ? (
          <div className="stock-owned-investment-summary-metrics" aria-label="Owned investment summary metrics">
            <span>
              <small>Invested</small>
              <b>{formatMoney(summary.invested)}</b>
            </span>
            <span>
              <small>Income / day</small>
              <b>{formatMoney(summary.dailyIncome)}</b>
            </span>
            <span>
              <small>Blended APR</small>
              <b>{summary.aprPercent === null ? "-" : formatPercent(summary.aprPercent)}</b>
            </span>
          </div>
        ) : (
          <span>Use the Own column, City Bank toggle, or PI rental count to build a blended APR summary.</span>
        )}
      </div>
    </div>
  );
}

function RebalanceRecommendationRow({
  recommendation,
  bankMerits,
}: {
  recommendation: StockRebalanceRecommendation;
  bankMerits: number;
}) {
  const proposed = recommendation.proposed;
  const row = proposed.row;
  return (
    <div className="stock-rebalance-row">
      <div className="stock-rebalance-title">
        <span className="stock-symbol-chip">{rebalanceSaleChip(recommendation)}</span>
        <span>
          <strong>
            {rebalanceSaleTitle(recommendation)}
            {recommendation.highlight ? <em className="stock-rebalance-highlight">{rebalanceHighlightLabel(recommendation.highlight)}</em> : null}
          </strong>
          <small>{rebalanceActionDescription(recommendation, bankMerits)}</small>
        </span>
      </div>
      <div className="stock-rebalance-metrics">
        <span>
          <strong>{formatMoney(recommendation.sale_value)}</strong>
          <small>Net sale value</small>
        </span>
        <span>
          <strong>{formatMoney(recommendation.sale_fee)}</strong>
          <small>{formatPercent(STOCK_SELL_FEE_RATE * 100)} sell fee</small>
        </span>
        <span>
          <strong>{formatMoney(recommendation.current_annual_return)}</strong>
          <small>Current return</small>
        </span>
        <span>
          <strong>{formatMoney(proposed.annual_return)}</strong>
          <small>Proposed return</small>
        </span>
        <span className="stock-rebalance-gain">
          <strong>+{formatMoney(recommendation.annual_return_gain)}</strong>
          <small>Annual gain</small>
        </span>
        <span>
          <strong>{formatPercent(proposed.roi_percent)}</strong>
          <small>{proposed.roi_percent === row.roi_percent ? "Block ROI" : "Proposed ROI"}</small>
        </span>
      </div>
    </div>
  );
}

function SavingsTargetSummary({ target, asOf, compact }: { target: StockStrategySavingsTarget; asOf: number | null; compact: boolean }) {
  const estimatedPurchase = target.purchase_at !== null
    ? target.purchase_at === asOf ? "Now" : formatStrategyDate(target.purchase_at)
    : target.status === "unfunded" ? "Needs more income or cash"
      : target.status === "horizon" ? "Beyond the five-year forecast"
        : "Not reached in this plan";
  return (
    <section className="stock-savings-target" aria-label="Current savings target">
      <div className="stock-savings-target-header">
        <h3>Savings target</h3>
        {!compact ? <span>{formatPercent(target.recommendation.ranking_roi_percent)} ROI</span> : null}
      </div>
      <strong className="stock-savings-target-name">{bestOpportunityTitle(target.recommendation.row)}</strong>
      <dl className="stock-savings-target-metrics">
        {!compact ? <>
          <div><dt>Purchase cost</dt><dd>{formatMoney(target.recommendation.estimated_cost)}</dd></div>
          <div><dt>Cash gap at forecast start</dt><dd>{formatMoney(target.cash_shortfall)}</dd></div>
        </> : null}
        <div><dt>Estimated purchase</dt><dd>{estimatedPurchase}</dd></div>
      </dl>
    </section>
  );
}

function strategyEndReasonText(reason: StockStrategyEndReason, savingsTargets: number): string {
  switch (reason) {
    case "step_limit": return "The forecast shows the next nine purchases. Later steps will appear as you complete these.";
    case "savings_targets": return savingsTargets === 1
      ? "The forecast stops at the first savings target. Choose more targets to see further ahead."
      : `The forecast stops after ${formatNumber(savingsTargets)} savings targets. Choose more targets to see further ahead.`;
    case "unfunded": return "The last step cannot be funded from modelled income. Add cash or weekly income to continue.";
    case "horizon": return "The next purchase falls beyond the five-year forecast.";
    case "no_options": return "Nothing left to buy. Every remaining investment is already owned, excluded or worth less than $1m a year.";
  }
}

function StrategyStepRow({
  step,
  timing,
  detailLevel,
  index,
  bankMerits,
}: {
  step: StockStrategyStep;
  timing: Omit<StockStrategyTiming, "step">;
  detailLevel: StockStrategyDetailLevel;
  index: number;
  bankMerits: number;
}) {
  const recommendation = step.recommendation;
  const isLowDetail = detailLevel === "low";
  const isSavingsTarget = recommendation.row.row_id === timing.savings_target.row.row_id;
  const milestoneLabel = timing.elapsed_weeks === null
    ? `At ${formatInstructionMoney(step.cash_required)} cash`
    : timing.elapsed_weeks === 0 ? "Now"
      : isLowDetail ? `Est. ${formatStrategyDate(timing.purchase_at!)}` : `Est. in ${formatStrategyWeeks(timing.elapsed_weeks)}`;
  return (
    <div className="stock-milestone-row">
      <div className={isSavingsTarget ? "stock-savings-target-step-header" : undefined}>
        <strong>
          {formatNumber(index + 1)}. {milestoneLabel}
          <em className="stock-rebalance-highlight">{isSavingsTarget ? "Savings target" : "Intermediary purchase"}</em>
          {!isLowDetail ? <em className="stock-rebalance-highlight">{timing.elapsed_weeks !== null && timing.elapsed_weeks > 0
            ? step.kind === "rebalance" ? "Scheduled rebalance" : "Scheduled purchase"
            : strategyReasonLabel(step)}</em> : null}
        </strong>
        <small>{strategyStepTitle(step)}</small>
      </div>
      {!isLowDetail && !isSavingsTarget ? <p className="stock-intermediary-purpose">Intermediary purchase before {bestOpportunityTitle(timing.savings_target.row)}.</p> : null}
      {isLowDetail
        ? recommendation.shares_needed !== null && recommendation.target_shares !== null
          ? <p>Buy {formatNumber(recommendation.shares_needed)} shares to hold {formatNumber(recommendation.target_shares)}.</p> : null
        : <p>{strategyStepDescription(step, bankMerits)}</p>}
      {!isLowDetail || timing.elapsed_weeks === null ? <p>
        {timing.elapsed_weeks === null
          ? timing.status === "horizon" ? "Beyond the five-year forecast horizon." : "Cannot be funded with the modelled income. Add cash or additional income to continue."
          : `${formatStrategyDate(timing.purchase_at!)} · ${formatMoney(timing.weekly_total_income_after)} per week on average after this step; cash arrives on payout dates.`}
      </p> : null}
      <div className="stock-milestone-metrics">
        <span>
          <strong>{formatMoney(recommendation.estimated_cost)}</strong>
          <small>Cost</small>
        </span>
        {step.sales.length > 0 ? (
          <span>
            <strong>{formatMoney(isLowDetail ? step.cash_required : step.sales.reduce((sum, sale) => sum + sale.sale_value, 0))}</strong>
            <small>{isLowDetail ? "Cash needed after sales" : "Net sale value"}</small>
          </span>
        ) : null}
        {!isLowDetail && step.rebalance && step.rebalance.sale_fee > 0 ? (
          <span>
            <strong>{formatMoney(step.rebalance.sale_fee)}</strong>
            <small>{formatPercent(STOCK_SELL_FEE_RATE * 100)} sell fee</small>
          </span>
        ) : null}
        {!isLowDetail ? <><span>
          <strong>+{formatMoney(step.annual_return_gain)}</strong>
          <small>Annual gain</small>
        </span>
        <span>
          <strong>{formatPercent(step.roi_percent)}</strong>
          <small>ROI</small>
        </span></> : null}
      </div>
      {detailLevel === "high" ? <StrategyFundingBreakdown step={step} timing={timing} index={index} /> : null}
    </div>
  );
}

function StrategyFundingBreakdown({ step, timing, index }: {
  step: StockStrategyStep;
  timing: Omit<StockStrategyTiming, "step">;
  index: number;
}) {
  const funding = timing.funding;
  const conversion = step.recommendation.hybrid_conversion;
  return (
    <section className="stock-funding-breakdown" aria-label={`Funding for step ${index + 1}`}>
      <h3>Where the money comes from</h3>
      {!funding ? (
        <p>{timing.status === "horizon" ? "Funding is beyond the five-year forecast horizon." : "No modelled income can fund this step. Add cash or additional income."}</p>
      ) : (
        <>
          <p>
            {timing.wait_weeks === 0
              ? "No saving time needed for this step."
              : `Income over ${formatStrategyWeeks(timing.wait_weeks ?? 0)} ${index === 0 ? "from the snapshot" : "since the previous purchase"}, available by ${formatStrategyDate(timing.purchase_at!)}.`}
          </p>
          <dl>
            <div>
              <dt>{index === 0 ? "Cash available now" : "Cash carried from previous step"}</dt>
              <dd>{formatMoney(funding.starting_cash)}</dd>
            </div>
            {funding.sales.map((sale) => (
              <div key={`${sale.source_kind}:${sale.stock_id}:${sale.source_row_id}`}>
                <dt>
                  Sale of {saleLabel(sale)} {sale.source_kind === "synthetic" ? "holding" : "shares"}
                  <small>{sale.source_kind === "stock" ? `${formatNumber(sale.shares)} shares; ` : ""}after {formatMoney(sale.sale_fee)} selling fee</small>
                </dt>
                <dd>{formatMoney(sale.sale_value)}</dd>
              </div>
            ))}
            <div>
              <dt>Investment income <small>Scheduled rewards and interest, plus any averaged rent</small></dt>
              <dd>{formatMoney(funding.investment_income)}</dd>
            </div>
            {funding.investment_income_sources.map((source) => (
              <div className="stock-funding-source" key={source.id}>
                <dt>{source.averaged ? source.label : `${formatNumber(source.reward_count)} × ${source.label}`}
                  <small>{source.averaged ? "Accrued evenly" : `${formatNumber(source.payout_count)} payout${source.payout_count === 1 ? "" : "s"}: ${formatStrategyDate(source.first_at)}${source.last_at !== source.first_at ? ` – ${formatStrategyDate(source.last_at)}` : ""}`}</small>
                  <small>{source.basis === "imported_bank"
                    ? source.confirmed_amount > 0 && source.estimated_amount > 0
                      ? `${formatMoney(source.confirmed_amount)} confirmed by API; ${formatMoney(source.estimated_amount)} estimated from your current deposit`
                      : source.estimated ? "Estimated from your current deposit" : "Confirmed by API"
                    : source.basis === "generic_bank" ? "Generic bank estimate" : "Estimated value"}</small>
                </dt>
                <dd>{source.amount < 0 ? `−${formatMoney(-source.amount)}` : formatMoney(source.amount)}</dd>
              </div>
            ))}
            <div>
              <dt>Additional income <small>Estimated during this saving period</small></dt>
              <dd>{formatMoney(funding.additional_income)}</dd>
            </div>
            <div className="stock-funding-total">
              <dt>Total available</dt>
              <dd>{formatMoney(funding.total_available)}</dd>
            </div>
            <div>
              <dt>{conversion ? "Additional purchase cost" : "Purchase cost"}</dt>
              <dd>{formatMoney(funding.purchase_cost)}</dd>
            </div>
            <div className="stock-funding-total">
              <dt>Cash remaining</dt>
              <dd>{formatMoney(funding.ending_cash)}</dd>
            </div>
          </dl>
          {conversion ? <p>Reuses {formatMoney(conversion.capital)} of existing {conversion.acronym ?? "stock"} capital; this is not counted as new cash.</p> : null}
        </>
      )}
    </section>
  );
}

function formatStrategyWeeks(weeks: number): string {
  if (weeks < 0.1) return "less than 0.1 weeks";
  return `${formatNumber(weeks)} ${Math.round(weeks * 10) === 10 ? "week" : "weeks"}`;
}

function formatStrategyDate(timestamp: number): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(timestamp * 1000);
}

function rebalanceActionDescription(recommendation: StockRebalanceRecommendation, bankMerits: number): string {
  const proposed = recommendation.proposed;
  const availableCash = recommendation.available_cash > 0
    ? ` and ${formatInstructionMoney(recommendation.available_cash)} available cash`
    : "";
  return `Sell ${rebalanceSaleDescription(recommendation)}, combine about ${formatInstructionMoney(recommendation.sale_value)} net sale value${availableCash}, and buy ${bestOpportunityTitle(proposed.row)} for ${formatInstructionMoney(proposed.estimated_cost)}. ${rebalanceProposedDetail(proposed, bankMerits)}`;
}

function rebalanceHighlightLabel(highlight: NonNullable<StockRebalanceRecommendation["highlight"]>): string {
  switch (highlight) {
    case "best_gain":
      return "Best gain";
    case "best_roi":
      return "Best ROI";
    case "best_gain_and_roi":
      return "Best gain + ROI";
  }
}

function rebalanceSaleChip(recommendation: StockRebalanceRecommendation): string {
  if (recommendation.sales.length <= 1) {
    return recommendation.sell_acronym ?? stockSaleFallbackLabel(recommendation.sell_stock_id);
  }

  return `${saleLabel(recommendation.sales[0] ?? null)} +${recommendation.sales.length - 1}`;
}

function rebalanceSaleTitle(recommendation: StockRebalanceRecommendation): string {
  if (recommendation.sales.length <= 1) {
    return recommendation.sell_stock_id === null
      ? `Sell ${recommendation.sell_acronym ?? "holding"}`
      : `Sell ${formatNumber(recommendation.sell_shares)} shares`;
  }

  return `Sell from ${formatNumber(recommendation.sales.length)} holdings`;
}

function rebalanceSaleDescription(recommendation: StockRebalanceRecommendation): string {
  const sales = recommendation.sales.length > 0
    ? recommendation.sales
    : [{
        source_kind: recommendation.sell_stock_id === null ? "synthetic" as const : "stock" as const,
        source_row_id: null,
        stock_id: recommendation.sell_stock_id,
        acronym: recommendation.sell_acronym,
        name: recommendation.sell_name,
        shares: recommendation.sell_shares,
        sale_value: recommendation.sale_value,
        sale_fee: recommendation.sale_fee,
        current_annual_return: recommendation.current_annual_return,
      }];

  return sales
    .map((sale) => sale.source_kind === "synthetic"
      ? `${sale.acronym ?? "FHG/TCI Hybrid"} block`
      : `${formatNumber(sale.shares)} ${saleLabel(sale)} shares`)
    .join(", ");
}

function rebalanceProposedDetail(recommendation: StockBuyRecommendation, bankMerits: number): string {
  if (recommendation.row.investment_type === "city_bank") {
    return `City Bank uses ${bankMerits}/10 merits.`;
  }
  if (isFhgTciHybridRow(recommendation.row)) {
    return `TCI plus 83/90 FHG using ${bankMerits}/10 merits.`;
  }
  if (isBankInterestBonusRow(recommendation.row)) {
    return `${recommendation.row.benefit_description} using ${bankMerits}/10 merits.`;
  }

  return `${recommendation.row.benefit_description} every ${formatNumber(recommendation.row.frequency_days)} days.`;
}

function strategyStepTitle(step: StockStrategyStep): string {
  if (step.kind === "rebalance" && step.sales.length > 0) {
    return `Sell ${strategySaleLabels(step)}, buy ${bestOpportunityTitle(step.recommendation.row)}`;
  }
  if (step.kind === "convert") {
    return `Convert to ${bestOpportunityTitle(step.recommendation.row)}`;
  }

  return `Buy ${bestOpportunityTitle(step.recommendation.row)}`;
}

function strategyReasonLabel(step: StockStrategyStep): string {
  if (step.kind === "rebalance" && step.extra_cash_needed <= 0) {
    return "No extra cash";
  }
  if (step.kind === "rebalance") {
    return "Funded by sales";
  }
  if (step.kind === "convert") {
    return "Convert capital";
  }
  if (step.extra_cash_needed <= 0) {
    return "Affordable now";
  }
  if (step.recommendation.personalized && step.recommendation.owned_shares > 0) {
    return "Closest completion";
  }
  return "ROI milestone";
}

function strategyStepDescription(step: StockStrategyStep, bankMerits: number): string {
  const recommendation = step.recommendation;
  const row = recommendation.row;
  const cashText = step.extra_cash_needed > 0
    ? `Save ${formatInstructionMoney(step.extra_cash_needed)} more cash. `
    : "";
  if (step.kind === "rebalance" && step.sales.length > 0) {
    return `${strategyRebalanceFundingDescription(step)} Sources: ${strategySaleDescription(step)}.`;
  }
  if (step.kind === "convert" && isFhgTciHybridRow(row)) {
    const conversion = recommendation.hybrid_conversion;
    const componentLabel = conversion?.acronym ?? "FHG/TCI";
    return `Convert existing ${componentLabel} capital into the FHG/TCI Hybrid.`;
  }
  if (row.investment_type === "city_bank") {
    return `${cashText}Add City Bank for ${formatInstructionMoney(recommendation.estimated_cost)} with ${bankMerits}/10 merits.`;
  }
  if (isFhgTciHybridRow(row)) {
    return `${cashText}Buy/hold the FHG/TCI Hybrid for ${formatInstructionMoney(recommendation.estimated_cost)} additional capital.`;
  }

  const sharesText = recommendation.personalized && recommendation.owned_shares > 0
    ? `Buy ${formatNumber(recommendation.shares_needed ?? 0)} more shares`
    : `Buy ${formatNumber(recommendation.shares_needed ?? recommendation.target_shares ?? 0)} shares`;
  return `${cashText}${sharesText} to reach ${formatNumber(recommendation.target_shares ?? 0)}.`;
}

function strategySaleLabels(step: StockStrategyStep): string {
  return step.sales
    .map((sale) => sale.retained_shares !== undefined
      ? `${formatNumber(sale.shares)} ${saleLabel(sale)} (keep ${formatNumber(sale.retained_shares)})`
      : saleLabel(sale))
    .join(" + ");
}

function strategyRebalanceFundingDescription(step: StockStrategyStep): string {
  const saleValue = step.sales.reduce((sum, sale) => sum + sale.sale_value, 0);
  const cashText = step.extra_cash_needed > 0
    ? `Save ${formatInstructionMoney(step.extra_cash_needed)} more cash, then use`
    : "Use";
  const holdingText = step.sales.length === 1
    ? "1 holding"
    : `${formatNumber(step.sales.length)} holdings`;
  return `${cashText} ${formatInstructionMoney(saleValue)} sale value from ${holdingText} to fund ${bestOpportunityTitle(step.recommendation.row)}.`;
}

function strategySaleDescription(step: StockStrategyStep): string {
  return step.sales
    .map((sale) => sale.source_kind === "synthetic"
      ? `${sale.acronym ?? "FHG/TCI Hybrid"} (${formatInstructionMoney(sale.sale_value)})`
      : sale.retained_shares !== undefined
        ? `${saleLabel(sale)} (${formatInstructionMoney(sale.sale_value)}; sell ${formatNumber(sale.shares)}, keep ${formatNumber(sale.retained_shares)})`
      : `${saleLabel(sale)} (${formatInstructionMoney(sale.sale_value)})`)
    .join(", ");
}

function saleLabel(sale: StockStrategyStep["sales"][number] | null): string {
  if (!sale) {
    return "holding";
  }
  return sale.acronym ?? stockSaleFallbackLabel(sale.stock_id);
}

function stockSaleFallbackLabel(stockId: number | null): string {
  return stockId === null ? "FHG/TCI Hybrid" : `#${stockId}`;
}

function buildPrivateIslandRentalRow(inputs: PrivateIslandInputs): PrivateIslandRentalRow | null {
  const costEach = moneyInputValue(inputs.costEach);
  const dailyRentEach = moneyInputValue(inputs.dailyRentEach);
  if (costEach === null || dailyRentEach === null) {
    return null;
  }

  const vacantDays = boundedWholeNumberInputValue(inputs.vacantDays, 0, 365) ?? 0;
  const rentedDays = Math.max(0, 365 - vacantDays);
  const annualReturn = dailyRentEach * rentedDays;
  return {
    investment_type: "private_island",
    row_id: PRIVATE_ISLAND_ROW_ID,
    stock_id: null,
    acronym: "PI",
    name: "Private Island Rental",
    increment: null,
    required_shares: null,
    total_shares_required: null,
    latest_price: null,
    increment_cost: costEach,
    total_cost: costEach,
    benefit_key: "private_island:rental",
    benefit_description: "Rental income",
    valuation_source: "cash",
    frequency_days: 365,
    benefit_value: annualReturn,
    annual_return: annualReturn,
    days_to_break_even: annualReturn > 0 ? costEach / (annualReturn / 365) : Number.POSITIVE_INFINITY,
    roi_percent: costEach > 0 ? (annualReturn / costEach) * 100 : 0,
  };
}

function effectiveOwnedSharesMap(
  loadedShares: ReadonlyMap<number, number>,
  rows: StockInvestmentRecommendationRow[],
  manualRowIds: ReadonlySet<string>,
): Map<number, number> {
  const shares = new Map(loadedShares);
  for (const row of rows) {
    if (!manualRowIds.has(row.row_id) || !isStockInvestmentRow(row)) {
      continue;
    }
    shares.set(row.stock_id, Math.max(shares.get(row.stock_id) ?? 0, row.total_shares_required));
  }
  return shares;
}

function buildOwnedInvestmentSummary(input: {
  rows: StockInvestmentRecommendationRow[];
  ownedShares: Map<number, number>;
  hasOwnershipState: boolean;
  cityBankActive: boolean;
  fhgTciHybridActive: boolean;
  privateIslandRow: PrivateIslandRentalRow | null;
  privateIslandCount: number;
  fhgTciHybridBaselineShares?: ReadonlyMap<number, number>;
  fhgTciHybridReservedShares?: ReadonlyMap<number, number>;
}): OwnedInvestmentSummary {
  let stockBlockCount = 0;
  let invested = 0;
  let annualReturn = 0;

  for (const row of input.rows) {
    if (!isStockInvestmentRow(row) && !isFhgTciHybridRow(row)) {
      continue;
    }
    const metrics = stockInvestmentRowMetrics(row, {
      ownedShares: input.ownedShares,
      hasOwnedSnapshot: input.hasOwnershipState,
      fhgTciHybridActive: input.fhgTciHybridActive,
      fhgTciHybridBaselineShares: input.fhgTciHybridBaselineShares,
      fhgTciHybridReservedShares: input.fhgTciHybridReservedShares,
    });
    if (!metrics.covered) {
      continue;
    }
    stockBlockCount += 1;
    invested += row.increment_cost;
    annualReturn += row.annual_return;
  }

  const cityBankRow = input.rows.find((row) => row.investment_type === "city_bank") ?? null;
  if (input.cityBankActive && cityBankRow) {
    invested += cityBankRow.increment_cost;
    annualReturn += cityBankRow.annual_return;
  }

  if (input.privateIslandRow && input.privateIslandCount > 0) {
    invested += input.privateIslandRow.increment_cost * input.privateIslandCount;
    annualReturn += input.privateIslandRow.annual_return * input.privateIslandCount;
  }

  return {
    stockBlockCount,
    privateIslandCount: input.privateIslandCount,
    cityBankActive: input.cityBankActive,
    invested,
    annualReturn,
    dailyIncome: annualReturn / 365,
    aprPercent: invested > 0 ? (annualReturn / invested) * 100 : null,
  };
}

function ownedInvestmentSummaryLabel(summary: OwnedInvestmentSummary): string {
  const parts: string[] = [];
  if (summary.stockBlockCount > 0) {
    parts.push(`${formatNumber(summary.stockBlockCount)} owned block${summary.stockBlockCount === 1 ? "" : "s"}`);
  }
  if (summary.cityBankActive) {
    parts.push("City Bank");
  }
  if (summary.privateIslandCount > 0) {
    parts.push(`${formatNumber(summary.privateIslandCount)} PI`);
  }
  return parts.length > 0 ? parts.join(" + ") : "No owned investments selected";
}

function investmentRowOwnChecked(
  row: StockInvestmentRecommendationRow,
  covered: boolean,
  cityBankActive: boolean,
  privateIslandActive: boolean,
  manualRowIds: ReadonlySet<string>,
): boolean {
  if (row.investment_type === "city_bank") {
    return cityBankActive;
  }
  if (isPrivateIslandRentalRow(row)) {
    return privateIslandActive;
  }
  return covered || manualRowIds.has(row.row_id);
}

function sortStockRoiRows(
  rows: StockInvestmentRecommendationRow[],
  sort: StockRoiSort,
  ownedShares: Map<number, number>,
  hasOwnedSnapshot: boolean,
  fhgTciHybridActive: boolean,
  fhgTciHybridBaselineShares?: ReadonlyMap<number, number>,
  fhgTciHybridReservedShares?: ReadonlyMap<number, number>,
): StockInvestmentRecommendationRow[] {
  return [...rows].sort((a, b) => {
    const compared = compareStockRoiRows(a, b, sort.key, ownedShares, hasOwnedSnapshot, fhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares);
    if (compared !== 0) {
      return sort.direction === "asc" ? compared : -compared;
    }
    const stockIdA = a.stock_id ?? Number.MAX_SAFE_INTEGER;
    const stockIdB = b.stock_id ?? Number.MAX_SAFE_INTEGER;
    if (stockIdA !== stockIdB) {
      return stockIdA - stockIdB;
    }
    const incrementA = a.increment ?? Number.MAX_SAFE_INTEGER;
    const incrementB = b.increment ?? Number.MAX_SAFE_INTEGER;
    if (incrementA !== incrementB) {
      return incrementA - incrementB;
    }
    return compareText(a.row_id, b.row_id);
  });
}

function compareStockRoiRows(
  a: StockInvestmentRecommendationRow,
  b: StockInvestmentRecommendationRow,
  key: StockRoiSortKey,
  ownedShares: Map<number, number>,
  hasOwnedSnapshot: boolean,
  fhgTciHybridActive: boolean,
  fhgTciHybridBaselineShares?: ReadonlyMap<number, number>,
  fhgTciHybridReservedShares?: ReadonlyMap<number, number>,
): number {
  const metricsA = stockInvestmentRowMetrics(a, { ownedShares, hasOwnedSnapshot, fhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares });
  const metricsB = stockInvestmentRowMetrics(b, { ownedShares, hasOwnedSnapshot, fhgTciHybridActive, fhgTciHybridBaselineShares, fhgTciHybridReservedShares });
  switch (key) {
    case "acronym":
      return compareText(rowAcronym(a), rowAcronym(b));
    case "name":
      return compareText(`${a.name ?? ""} ${a.increment ?? ""}`, `${b.name ?? ""} ${b.increment ?? ""}`);
    case "shares":
      return compareNullableNumber(a.required_shares, b.required_shares);
    case "increment_cost":
      return metricsA.estimated_cost - metricsB.estimated_cost;
    case "benefit":
      return compareText(a.benefit_description, b.benefit_description);
    case "annual_return":
      return a.annual_return - b.annual_return;
    case "days_to_break_even":
      return metricsA.days_to_break_even - metricsB.days_to_break_even;
    case "roi_percent":
      return metricsA.roi_percent - metricsB.roi_percent;
  }
}

function compareNullableNumber(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function rowAcronym(row: StockInvestmentRecommendationRow): string {
  return row.acronym ?? (row.stock_id ? `#${row.stock_id}` : row.row_id);
}

function isStockInvestmentRow(row: StockInvestmentRecommendationRow): row is StockInvestmentRoiRow & {
  investment_type: "stock";
  stock_id: number;
  increment: number;
  required_shares: number;
  total_shares_required: number;
  latest_price: number;
} {
  return row.investment_type === "stock" && row.stock_id !== null && row.increment !== null;
}

function isBankInterestBonusRow(row: StockInvestmentRecommendationRow): boolean {
  return row.benefit_key === "city_bank:tci_bonus";
}

function isInvestmentRowCovered(
  row: StockInvestmentRecommendationRow,
  ownedShares: Map<number, number>,
  hasOwnedSnapshot: boolean,
  cityBankActive: boolean,
  fhgTciHybridActive: boolean,
  privateIslandActive: boolean,
  fhgTciHybridBaselineShares?: ReadonlyMap<number, number>,
  fhgTciHybridReservedShares?: ReadonlyMap<number, number>,
): boolean {
  if (row.investment_type === "city_bank") {
    return cityBankActive;
  }
  if (isPrivateIslandRentalRow(row)) {
    return privateIslandActive;
  }

  if (isFhgTciHybridRow(row) || isStockInvestmentRow(row)) {
    return stockInvestmentRowMetrics(row, {
      ownedShares,
      hasOwnedSnapshot,
      fhgTciHybridActive,
      fhgTciHybridBaselineShares,
      fhgTciHybridReservedShares,
    }).covered;
  }

  return false;
}

function stockCostDetail(row: StockInvestmentRecommendationRow, metrics: StockInvestmentRowMetrics): string | null {
  if (isFhgTciHybridRow(row)) {
    if (metrics.covered) {
      return "Active";
    }
    return metrics.personalized && metrics.estimated_cost !== row.increment_cost
      ? `Reusable capital: ${formatMoney(row.increment_cost - metrics.estimated_cost)}`
      : "Synthetic block";
  }
  if (!isStockInvestmentRow(row)) {
    return isPrivateIslandRentalRow(row) ? "Per island" : null;
  }

  if (metrics.covered) {
    return "Covered";
  }
  if (!metrics.personalized || metrics.estimated_cost === row.increment_cost) {
    return null;
  }

  return `Increment: ${formatMoney(row.increment_cost)}`;
}

function bestOpportunityTitle(row: StockInvestmentRecommendationRow): string {
  if (row.investment_type === "city_bank") {
    return `BANK ${row.frequency_days} days`;
  }
  if (isFhgTciHybridRow(row)) {
    return "FHG/TCI Hybrid";
  }
  if (isPrivateIslandRentalRow(row)) {
    return "Private Island Rental";
  }

  return `${row.acronym ?? `#${row.stock_id}`} Block ${row.increment ?? "-"}`;
}

function stockRowSubtitle(row: StockInvestmentRecommendationRow, isStockRow: boolean, bankMerits: number, bankFromApi = false): string {
  if (isFhgTciHybridRow(row)) {
    return "Synthetic block";
  }
  if (isPrivateIslandRentalRow(row)) {
    return "Rental property";
  }
  return isStockRow ? `Block ${row.increment}` : `${row.frequency_days} days (${bankFromApi ? "API return" : `${bankMerits}/10 Merits · estimate`})`;
}

function stockBenefitDetail(row: StockInvestmentRecommendationRow, isStockRow: boolean, bankMerits: number, bankFromApi = false): string {
  if (row.investment_type === "city_bank") return bankFromApi ? "Confirmed by API · annual figures assume the same return" : "Generic estimate · no imported deposit return";
  if (isFhgTciHybridRow(row)) {
    return "TCI + 83/90 FHG";
  }
  if (isPrivateIslandRentalRow(row)) {
    return "Annualized from rent settings";
  }
  if (isBankInterestBonusRow(row)) {
    return `${formatNumber(row.frequency_days)} days - ${bankMerits}/10 Merits`;
  }
  return isStockRow
    ? `${formatNumber(row.frequency_days)} days - ${valuationSourceLabel(row.valuation_source)} value`
    : `${row.frequency_days} days - ${bankMerits}/10 Merits`;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function defaultSortDirection(key: StockRoiSortKey): SortDirection {
  return key === "acronym" || key === "name" || key === "benefit" || key === "increment_cost" || key === "days_to_break_even" || key === "shares"
    ? "asc"
    : "desc";
}

function inputsFromBenefits(benefits: StockBenefitValue[]): Record<string, string> {
  return Object.fromEntries(benefits.map((benefit) => [
    benefit.benefit_key,
    String(Math.round(benefit.override_value ?? benefit.default_value ?? benefit.effective_value ?? 0) || ""),
  ]));
}

function stockLabel(stock: Pick<StockBenefitStock, "stock_id" | "acronym" | "name">): string {
  return stock.acronym ?? stock.name ?? `#${stock.stock_id}`;
}

function readOwnedStocksStorage(userId: number | null): { apiKey: string; snapshot: OwnedStockSnapshot | null } {
  const keys = ownedStocksStorageKeys(userId);
  if (!keys) {
    return { apiKey: "", snapshot: null };
  }

  const apiKey = window.localStorage.getItem(keys.apiKey) ?? "";
  const rawSnapshot = window.localStorage.getItem(keys.snapshot);
  if (!rawSnapshot) {
    return { apiKey, snapshot: null };
  }

  try {
    return {
      apiKey,
      snapshot: parseStoredOwnedStockSnapshot(JSON.parse(rawSnapshot)),
    };
  } catch {
    window.localStorage.removeItem(keys.snapshot);
    return { apiKey, snapshot: null };
  }
}

function saveOwnedStocksStorage(userId: number | null, apiKey: string, snapshot: OwnedStockSnapshot): void {
  const keys = ownedStocksStorageKeys(userId);
  if (!keys) {
    return;
  }

  window.localStorage.setItem(keys.apiKey, apiKey);
  window.localStorage.setItem(keys.snapshot, JSON.stringify(snapshot));
}

function clearOwnedStocksStorage(userId: number | null): void {
  const keys = ownedStocksStorageKeys(userId);
  if (!keys) {
    return;
  }

  window.localStorage.removeItem(keys.apiKey);
  window.localStorage.removeItem(keys.snapshot);
}

function readManualOwnedRowIdsStorage(userId: number | null): Set<string> {
  const key = manualOwnedRowIdsStorageKey(userId);
  if (!key) {
    return new Set();
  }

  const raw = window.localStorage.getItem(key);
  if (!raw) {
    return new Set();
  }

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((value): value is string => typeof value === "string" && value.length > 0))
      : new Set();
  } catch {
    window.localStorage.removeItem(key);
    return new Set();
  }
}

function saveManualOwnedRowIdsStorage(userId: number | null, rowIds: ReadonlySet<string>): void {
  const key = manualOwnedRowIdsStorageKey(userId);
  if (!key) {
    return;
  }

  const values = [...rowIds].filter((rowId) => rowId.length > 0).sort();
  if (values.length === 0) {
    window.localStorage.removeItem(key);
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(values));
}

function readLockedStockIdsStorage(userId: number | null): Set<number> {
  const key = lockedStockIdsStorageKey(userId);
  if (!key) {
    return new Set();
  }

  const raw = window.localStorage.getItem(key);
  if (!raw) {
    return new Set();
  }

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((value): value is number => Number.isInteger(value) && value > 0))
      : new Set();
  } catch {
    window.localStorage.removeItem(key);
    return new Set();
  }
}

function saveLockedStockIdsStorage(userId: number | null, stockIds: ReadonlySet<number>): void {
  const key = lockedStockIdsStorageKey(userId);
  if (!key) {
    return;
  }

  const values = [...stockIds].filter((stockId) => Number.isInteger(stockId) && stockId > 0).sort((left, right) => left - right);
  if (values.length === 0) {
    window.localStorage.removeItem(key);
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(values));
}

function ownedStocksStorageKeys(userId: number | null): { apiKey: string; snapshot: string } | null {
  if (!userId) {
    return null;
  }

  return {
    apiKey: `stockRoiOwnedStocksKey:${userId}`,
    snapshot: `stockRoiOwnedStocksSnapshot:${userId}`,
  };
}

function lockedStockIdsStorageKey(userId: number | null): string | null {
  return userId ? `stockRoiLockedStockIds:${userId}` : null;
}

function manualOwnedRowIdsStorageKey(userId: number | null): string | null {
  return userId ? `stockRoiManualOwnedRowIds:${userId}` : null;
}

function readPrivateIslandStorage(userId: number | null): PrivateIslandInputs {
  const key = privateIslandStorageKey(userId);
  if (!key) {
    return defaultPrivateIslandInputs();
  }

  const raw = window.localStorage.getItem(key);
  if (!raw) {
    return defaultPrivateIslandInputs();
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return defaultPrivateIslandInputs();
    }
    const record = parsed as Partial<Record<keyof PrivateIslandInputs, unknown>>;
    return {
      count: stringInput(record.count, DEFAULT_PRIVATE_ISLAND_COUNT),
      costEach: privateIslandCostInput(record.costEach),
      dailyRentEach: stringInput(record.dailyRentEach, DEFAULT_PRIVATE_ISLAND_DAILY_RENT),
      vacantDays: stringInput(record.vacantDays, DEFAULT_PRIVATE_ISLAND_VACANT_DAYS),
    };
  } catch {
    window.localStorage.removeItem(key);
    return defaultPrivateIslandInputs();
  }
}

function savePrivateIslandStorage(userId: number | null, inputs: PrivateIslandInputs): void {
  const key = privateIslandStorageKey(userId);
  if (!key) {
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(inputs));
}

function readPrivateIslandEnabledStorage(userId: number | null): boolean {
  const key = privateIslandEnabledStorageKey(userId);
  if (!key) {
    return true;
  }

  const raw = window.localStorage.getItem(key);
  return raw === null ? true : raw === "1";
}

function savePrivateIslandEnabledStorage(userId: number | null, enabled: boolean): void {
  const key = privateIslandEnabledStorageKey(userId);
  if (!key) {
    return;
  }

  window.localStorage.setItem(key, enabled ? "1" : "0");
}

function privateIslandStorageKey(userId: number | null): string | null {
  return userId ? `stockRoiPrivateIsland:${userId}` : null;
}

function privateIslandEnabledStorageKey(userId: number | null): string | null {
  return userId ? `stockRoiPrivateIslandEnabled:${userId}` : null;
}

function readCityBankStorage(userId: number | null): { active: boolean; merits: number } {
  const keys = cityBankStorageKeys(userId);
  if (!keys) {
    return { active: false, merits: 0 };
  }

  return {
    active: window.localStorage.getItem(keys.active) === "1",
    merits: clampBankMerits(window.localStorage.getItem(keys.merits) ?? "0"),
  };
}

function saveCityBankStorage(userId: number | null, active: boolean, merits: number): void {
  const keys = cityBankStorageKeys(userId);
  if (!keys) {
    return;
  }

  window.localStorage.setItem(keys.active, active ? "1" : "0");
  window.localStorage.setItem(keys.merits, String(clampBankMerits(merits)));
}

function readFhgTciHybridStorage(userId: number | null): boolean {
  const key = fhgTciHybridStorageKey(userId);
  return key ? window.localStorage.getItem(key) === "1" : false;
}

function saveFhgTciHybridStorage(userId: number | null, active: boolean): void {
  const key = fhgTciHybridStorageKey(userId);
  if (!key) {
    return;
  }

  window.localStorage.setItem(key, active ? "1" : "0");
}

function readPanelOpenStorage(userId: number | null, panel: StockPanelStorageKey, defaultOpen: boolean): boolean {
  const key = panelOpenStorageKey(userId, panel);
  if (!key) {
    return defaultOpen;
  }

  const stored = window.localStorage.getItem(key);
  return stored === null ? defaultOpen : stored === "1";
}

function savePanelOpenStorage(userId: number | null, panel: StockPanelStorageKey, open: boolean): void {
  const key = panelOpenStorageKey(userId, panel);
  if (!key) {
    return;
  }

  window.localStorage.setItem(key, open ? "1" : "0");
}

function cityBankStorageKeys(userId: number | null): { active: string; merits: string } | null {
  if (!userId) {
    return null;
  }

  return {
    active: `stockRoiCityBankActive:${userId}`,
    merits: `stockRoiCityBankMerits:${userId}`,
  };
}

function fhgTciHybridStorageKey(userId: number | null): string | null {
  return userId ? `stockRoiFhgTciHybridActive:${userId}` : null;
}

function panelOpenStorageKey(userId: number | null, panel: StockPanelStorageKey): string | null {
  return userId ? `stockRoiPanelOpen:${panel}:${userId}` : null;
}

function clampBankMerits(value: unknown): number {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.min(10, Math.max(0, parsed));
}

function defaultPrivateIslandInputs(): PrivateIslandInputs {
  return {
    count: DEFAULT_PRIVATE_ISLAND_COUNT,
    costEach: DEFAULT_PRIVATE_ISLAND_COST,
    dailyRentEach: DEFAULT_PRIVATE_ISLAND_DAILY_RENT,
    vacantDays: DEFAULT_PRIVATE_ISLAND_VACANT_DAYS,
  };
}

function privateIslandRentalCount(inputs: PrivateIslandInputs): number {
  return boundedWholeNumberInputValue(inputs.count, 0, 999) ?? 0;
}

function moneyInputValue(value: string): number | null {
  const parsed = value.includes("%") ? Number.NaN : parseNumber(value, Number.NaN);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function nonNegativeMoneyInputValue(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = value.includes("%") ? Number.NaN : parseNumber(value, Number.NaN);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function readStrategyCashInputs(userId: number | null): StrategyCashInputs {
  const defaults = { cashAvailable: "", investmentIncomePerWeek: "", additionalIncomePerWeek: "" };
  if (!userId) return defaults;
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(`stockRoiCashFlow:${userId}`) ?? "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return defaults;
    const record = saved as Record<string, unknown>;
    return {
      cashAvailable: stringInput(record.cashAvailable, ""),
      investmentIncomePerWeek: stringInput(record.investmentIncomePerWeek, ""),
      additionalIncomePerWeek: stringInput(record.additionalIncomePerWeek, ""),
    };
  } catch {
    return defaults;
  }
}

function saveStrategyCashInputs(userId: number | null, inputs: StrategyCashInputs): void {
  if (userId) window.localStorage.setItem(`stockRoiCashFlow:${userId}`, JSON.stringify(inputs));
}

function boundedWholeNumberInputValue(value: string, min: number, max: number): number | null {
  const parsed = Math.round(Number(value.replace(/[,\s]/g, "")));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.min(max, Math.max(min, parsed));
}

function stringInput(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function privateIslandCostInput(value: unknown): string {
  const stored = stringInput(value, DEFAULT_PRIVATE_ISLAND_COST);
  return stored === "1675000000" ? DEFAULT_PRIVATE_ISLAND_COST : stored;
}

function percentInputValue(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/%/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }

  return `$${formatNumber(Math.round(value))}`;
}

function formatInstructionMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }

  if (Math.abs(value) < 500_000) {
    return formatMoney(value);
  }

  return `$${formatNumber(Math.round(value / 1_000_000))}m`;
}

function formatPercent(value: number): string {
  return `${formatNumber(value)}%`;
}

function statusLabel(value: string): string {
  return value.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

function valuationSourceLabel(value: string): string {
  if (value === "cash") return "Cash";
  return statusLabel(value);
}

function roiTone(value: number): "high" | "medium" | "low" {
  if (value >= 25) return "high";
  if (value >= 10) return "medium";
  return "low";
}
