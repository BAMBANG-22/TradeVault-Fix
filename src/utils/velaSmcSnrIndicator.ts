/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Native LuxAlgo Vela indicator for TradeVault EA-Grade Pure SMC + RR Position Boxes + Auto Win Rate.
 *
 * Core EA Rules (M15 Structure Map → M5 Execution Only — Pure SMC):
 * 1. Pure M15 Institutional Structure Map (resampled live from M5 candles — zero extra API calls, NO 1H bias):
 *    - M15 TRENDING: Tier A+ (Primary M15 OB + M5 MSS), Tier B (Primary OB Rejection / Valid Multi-OB M15 + MSS / M15 FVG + Sweep+MSS),
 *      and Tier High Risk (Strict M5 OB+FVG + MSS, M5 FVG + MSS).
 *    - M15 FLAT / CONSOLIDATION: Tier High Risk internal M5-aligned SMC setups tapping unbroken M15/M5 OB or FVG with M5 MSS.
 *    - M15 and higher TFs display M15 structure zones only (0 execution position boxes).
 * 2. Strict Scalping SL Envelope: 38..70 pips (default optimal <=58p, TP2 = 1:2.0 R:R ~100 pips).
 * 3. EA Execution Hygiene: sequential anti-spam (no stacked duplicate losses), post-SL cooldown,
 *    optional rollover/choppy-Asia filter, and Auto-Breakeven (+1R -> BE).
 * 4. Visual Fidelity: thin OB/FVG boxes with dashed 50% midlines + TradingView-style Position Boxes
 *    with dynamic bright "Filled" progress shading once Entry is triggered.
 */

import {
  getNativeIndicator,
  registerNativeIndicator,
  type DrawingBox,
  type DrawingLabel,
  type DrawingLine,
  type InputSchema,
  type InputValue,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorDescriptor,
  type OHLCV,
  type PriceLine,
  type Vela,
} from '@luxalgo/vela';
import {
  analyzeTimeframeSmc,
  loadStoredTradingConfluenceMode,
  scanDirectionalHealthyOrderBlock,
  type ConfluenceCandle,
  type TradingConfluenceMode,
} from './confluenceEngine';
import {
  classifyMarketRegime,
  loadStoredMt5PriceOffset,
  type ActiveSignalMethod,
  type MarketRegimeType,
  type SignalStrategyMode,
} from './snrRegimeEngine';
import type { SmcStoredSignalRecord } from './smcSignalHistory';
import { getTimeframeDurationMs } from './velaCandleHistoryDb';

export const VELA_SMC_SNR_INDICATOR_TYPE = 'tradevault-smc-snr';

export const VELA_SMC_SNR_ENABLED_STORAGE_KEY = 'tradevault_vela_smc_snr_enabled_v1';
export const VELA_SMC_SNR_CONFIG_STORAGE_KEY = 'tradevault_vela_smc_snr_config_v1';
export const VELA_SMC_SNR_DISMISSED_STORAGE_KEY = 'tradevault_vela_smc_snr_dismissed_v1';

const APP_OFFLINE_SIGNALS_STORAGE_KEY = 'tradevault_smc_offline_signals_v1';

export type VelaSmcSnrStrategySource = 'FOLLOW_APP' | 'AUTO' | 'SMC' | 'SNR' | 'BOTH';
export type VelaPositionTargetMode = 'TP1' | 'TP2' | 'TP_MAX';
export type VelaReplayWrMode = 'SESSION_RESET' | 'CUMULATIVE';
export type VelaWrSourceMode = 'CHART_HISTORY' | 'LIVE_APP';
export type VelaHtfTrendBias = 'BULLISH' | 'BEARISH' | 'FLAT';
export type VelaSignalLifecycleStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'WIN'
  | 'LOSS'
  | 'BREAKEVEN'
  | 'EXPIRED'
  | 'INVALIDATED';

export interface VelaSmcSnrSettings {
  strategySource: VelaSmcSnrStrategySource;
  defaultTarget: VelaPositionTargetMode;
  replayWrMode: VelaReplayWrMode;
  wrSourceMode: VelaWrSourceMode;
  showTierAPlus: boolean;
  showTierB: boolean;
  showTierHighRisk: boolean;
  maxSlPips: number; // 40..90 pips (default 70p for XAUUSD M5 scalping)
  lotSize: number; // Custom standard lot size (0.01..100, default 0.10)
  showProfitUsd: boolean; // Show estimated profit/loss in USD alongside pips
  autoBreakevenAt1R: boolean; // Move SL to entry once price reaches +1R
  filterDeadSession: boolean; // Skip low-liquidity rollover spread hours & choppy Asia session
  showSmcZones: boolean;
  showSnrZones: boolean;
  showPositionBoxes: boolean;
  showLiveAppSignals: boolean;
  showWrHud: boolean;
  showHistoricalClosedBoxes: boolean;
  maxVisibleSignals: number; // 3..25
  tpColor: string;
  slColor: string;
  zoneBorderColor: string;
  tpUnfilledOpacity: number; // 10..45
  tpFilledOpacity: number; // 35..80
  slUnfilledOpacity: number; // 10..45
  slFilledOpacity: number; // 35..80
}

export const DEFAULT_VELA_SMC_SNR_SETTINGS: VelaSmcSnrSettings = {
  strategySource: 'SMC',
  defaultTarget: 'TP2', // 1:2 R:R (~100 pips) default
  replayWrMode: 'SESSION_RESET',
  wrSourceMode: 'CHART_HISTORY',
  showTierAPlus: true,
  showTierB: true,
  showTierHighRisk: true,
  maxSlPips: 70, // Scalping SL ceiling: 50-70 pips (slider 40-90p) -> healthy ~100-140p 1:2 TP2
  lotSize: 0.1, // Default 0.10 lot ($1.00/pip on XAUUSD/EURUSD)
  showProfitUsd: true,
  autoBreakevenAt1R: true, // Protects +1R gains against Gold mid-move reversals
  filterDeadSession: true,
  showSmcZones: true,
  showSnrZones: false,
  showPositionBoxes: true,
  showLiveAppSignals: true,
  showWrHud: true,
  showHistoricalClosedBoxes: true,
  maxVisibleSignals: 35,
  tpColor: '#1769E8', // TradeVault financial blue accent
  slColor: '#6B7280', // Monochrome charcoal gray
  zoneBorderColor: '#94A3B8',
  tpUnfilledOpacity: 24,
  tpFilledOpacity: 54,
  slUnfilledOpacity: 20,
  slFilledOpacity: 48,
};

export interface VelaTrackedSignal {
  id: string;
  origin: 'CHART_ENGINE' | 'LIVE_APP';
  method: ActiveSignalMethod;
  direction: 'BUY' | 'SELL';
  tier: 'A_PLUS' | 'B_STANDARD' | 'HIGH_RISK';
  label: string;
  sourceTfLabel: string;
  touchCount?: number;
  createdBarIndex: number;
  createdTimeMs: number;
  filledBarIndex: number | null;
  filledTimeMs: number | null;
  closedBarIndex: number | null;
  closedTimeMs: number | null;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tpMax: number;
  activeTarget: number;
  targetLabel: string;
  rr: number;
  slPips: number;
  zoneLow: number;
  zoneHigh: number;
  zoneStartBarIndex: number;
  status: VelaSignalLifecycleStatus;
  filledReachPrice: number | null;
  rMultiple: number | null;
  pips: number | null;
  profitUsdPerLot: number | null; // Closed USD P&L scaled for 1.00 standard lot
  mt5OffsetAppliedUsd: number;
  isDismissed: boolean;
}

export interface VelaWrStatsBucket {
  totalDetected: number;
  filled: number;
  wins: number;
  losses: number;
  breakevens: number;
  running: number;
  pending: number;
  expired: number;
  winRatePct: number | null;
  netR: number;
  netPips: number;
  netProfitUsdPerLot: number; // Sum of closed USD P&L per 1.00 standard lot
}

export interface VelaTierStatsGroup {
  all: VelaWrStatsBucket;
  aPlus: VelaWrStatsBucket;
  bStandard: VelaWrStatsBucket;
  highRisk: VelaWrStatsBucket;
}

export interface VelaSmcSnrSnapshot {
  ticker: string;
  timeframe: string;
  isScalpingTf: boolean;
  htfTrendBias: VelaHtfTrendBias;
  htfLabel: string;
  barCount: number;
  lastBarTimeMs: number | null;
  lastPrice: number | null;
  pipValuePerStdLotUsd: number;
  isReplay: boolean;
  replayAnchorTimeMs: number | null;
  replayWrMode: VelaReplayWrMode;
  activeRegime: MarketRegimeType;
  activeMethod: ActiveSignalMethod;
  effectiveStrategyMode: SignalStrategyMode | 'BOTH';
  adx14: number;
  efficiencyRatio: number;
  signals: VelaTrackedSignal[];
  dismissedCount: number;
  engineStats: {
    all: VelaWrStatsBucket;
    smc: VelaWrStatsBucket;
    snr: VelaWrStatsBucket;
  };
  filteredStats: {
    all: VelaWrStatsBucket;
    smc: VelaWrStatsBucket;
    snr: VelaWrStatsBucket;
  };
  liveAppStats: {
    all: VelaWrStatsBucket;
    smc: VelaWrStatsBucket;
    snr: VelaWrStatsBucket;
  };
  tierStats: VelaTierStatsGroup;
  filteredTierStats: VelaTierStatsGroup;
  liveAppTierStats: VelaTierStatsGroup;
  updatedAt: number;
}

type SnapshotListener = (snapshot: VelaSmcSnrSnapshot) => void;
const snapshotListeners = new Set<SnapshotListener>();
const m5SnapshotListeners = new Set<SnapshotListener>();
let latestSnapshot: VelaSmcSnrSnapshot | null = null;
let latestM5Snapshot: VelaSmcSnrSnapshot | null = null;
const snapshotsByTicker = new Map<string, VelaSmcSnrSnapshot>();
const m5SnapshotsByTicker = new Map<string, VelaSmcSnrSnapshot>();
const spotPricesByTicker = new Map<string, number>();

export function normalizeVelaTickerKey(ticker?: string): string {
  const clean = String(ticker || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '')
    .replace(/[/\s-]/g, '');
  return clean || 'XAUUSD';
}

export function getLatestVelaSmcSnrSnapshot(ticker?: string): VelaSmcSnrSnapshot | null {
  if (ticker) {
    return snapshotsByTicker.get(normalizeVelaTickerKey(ticker)) ?? null;
  }
  return latestSnapshot;
}

export function getLatestM5VelaSnapshot(ticker?: string): VelaSmcSnrSnapshot | null {
  if (ticker) {
    return m5SnapshotsByTicker.get(normalizeVelaTickerKey(ticker)) ?? null;
  }
  return latestM5Snapshot;
}

export function subscribeVelaSmcSnrSnapshot(listener: SnapshotListener): () => void {
  snapshotListeners.add(listener);
  if (latestSnapshot) {
    try {
      listener(latestSnapshot);
    } catch {
      // ignore listener errors
    }
  }
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function subscribeM5VelaSnapshot(listener: SnapshotListener): () => void {
  m5SnapshotListeners.add(listener);
  if (latestM5Snapshot) {
    try {
      listener(latestM5Snapshot);
    } catch {
      // ignore listener errors
    }
  }
  return () => {
    m5SnapshotListeners.delete(listener);
  };
}

function publishM5Snapshot(snapshot: VelaSmcSnrSnapshot): void {
  latestM5Snapshot = snapshot;
  m5SnapshotsByTicker.set(normalizeVelaTickerKey(snapshot.ticker), snapshot);
  for (const listener of m5SnapshotListeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore
    }
  }
}

function publishSnapshot(snapshot: VelaSmcSnrSnapshot): void {
  latestSnapshot = snapshot;
  snapshotsByTicker.set(normalizeVelaTickerKey(snapshot.ticker), snapshot);
  for (const listener of snapshotListeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore
    }
  }
  if (snapshot.isScalpingTf && !snapshot.isReplay) {
    publishM5Snapshot(snapshot);
  }
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val.trim())) {
    return val.trim().toUpperCase();
  }
  return fallback;
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function clampLotSize(val: unknown, fallback = DEFAULT_VELA_SMC_SNR_SETTINGS.lotSize): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const clamped = Math.min(100, Math.max(0.01, n));
  return Math.round(clamped * 100) / 100;
}

function hexToRgba(hex: string, alphaPct: number): string {
  const clean = sanitizeHexColor(hex, '#1D4ED8').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.min(1, Math.max(0, alphaPct / 100));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
}

export function isScalpingTimeframe(rawTf: string): boolean {
  const tf = String(rawTf || '5').trim().toUpperCase();
  return tf === '5' || tf === '5M' || tf === '5MIN';
}

export function normalizeVelaSmcSnrSettings(
  partial?: Partial<VelaSmcSnrSettings> | Record<string, unknown> | null
): VelaSmcSnrSettings {
  const src = (partial ?? {}) as Record<string, unknown>;
  const strategyRaw = src.strategySource;
  const strategySource: VelaSmcSnrStrategySource =
    strategyRaw === 'FOLLOW_APP' ||
    strategyRaw === 'AUTO' ||
    strategyRaw === 'SMC' ||
    strategyRaw === 'SNR' ||
    strategyRaw === 'BOTH'
      ? strategyRaw
      : DEFAULT_VELA_SMC_SNR_SETTINGS.strategySource;

  const targetRaw = src.defaultTarget;
  const defaultTarget: VelaPositionTargetMode =
    targetRaw === 'TP1' || targetRaw === 'TP2' || targetRaw === 'TP_MAX'
      ? targetRaw
      : DEFAULT_VELA_SMC_SNR_SETTINGS.defaultTarget;

  const replayWrRaw = src.replayWrMode;
  const replayWrMode: VelaReplayWrMode =
    replayWrRaw === 'SESSION_RESET' || replayWrRaw === 'CUMULATIVE'
      ? replayWrRaw
      : DEFAULT_VELA_SMC_SNR_SETTINGS.replayWrMode;

  const wrSourceRaw = src.wrSourceMode;
  const wrSourceMode: VelaWrSourceMode =
    wrSourceRaw === 'CHART_HISTORY' || wrSourceRaw === 'LIVE_APP'
      ? wrSourceRaw
      : DEFAULT_VELA_SMC_SNR_SETTINGS.wrSourceMode;

  return {
    strategySource,
    defaultTarget,
    replayWrMode,
    wrSourceMode,
    showTierAPlus:
      typeof src.showTierAPlus === 'boolean'
        ? src.showTierAPlus
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showTierAPlus,
    showTierB:
      typeof src.showTierB === 'boolean'
        ? src.showTierB
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showTierB,
    showTierHighRisk:
      typeof src.showTierHighRisk === 'boolean'
        ? src.showTierHighRisk
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showTierHighRisk,
    maxSlPips: clampNum(src.maxSlPips, DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips, 40, 90),
    lotSize: clampLotSize(src.lotSize, DEFAULT_VELA_SMC_SNR_SETTINGS.lotSize),
    showProfitUsd:
      typeof src.showProfitUsd === 'boolean'
        ? src.showProfitUsd
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showProfitUsd,
    autoBreakevenAt1R:
      typeof src.autoBreakevenAt1R === 'boolean'
        ? src.autoBreakevenAt1R
        : DEFAULT_VELA_SMC_SNR_SETTINGS.autoBreakevenAt1R,
    filterDeadSession:
      typeof src.filterDeadSession === 'boolean'
        ? src.filterDeadSession
        : DEFAULT_VELA_SMC_SNR_SETTINGS.filterDeadSession,
    showSmcZones:
      typeof src.showSmcZones === 'boolean'
        ? src.showSmcZones
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showSmcZones,
    showSnrZones:
      typeof src.showSnrZones === 'boolean'
        ? src.showSnrZones
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showSnrZones,
    showPositionBoxes:
      typeof src.showPositionBoxes === 'boolean'
        ? src.showPositionBoxes
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showPositionBoxes,
    showLiveAppSignals:
      typeof src.showLiveAppSignals === 'boolean'
        ? src.showLiveAppSignals
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showLiveAppSignals,
    showWrHud:
      typeof src.showWrHud === 'boolean' ? src.showWrHud : DEFAULT_VELA_SMC_SNR_SETTINGS.showWrHud,
    showHistoricalClosedBoxes:
      typeof src.showHistoricalClosedBoxes === 'boolean'
        ? src.showHistoricalClosedBoxes
        : DEFAULT_VELA_SMC_SNR_SETTINGS.showHistoricalClosedBoxes,
    maxVisibleSignals: clampNum(
      src.maxVisibleSignals,
      DEFAULT_VELA_SMC_SNR_SETTINGS.maxVisibleSignals,
      5,
      60
    ),
    tpColor: sanitizeHexColor(src.tpColor, DEFAULT_VELA_SMC_SNR_SETTINGS.tpColor),
    slColor: sanitizeHexColor(src.slColor, DEFAULT_VELA_SMC_SNR_SETTINGS.slColor),
    zoneBorderColor: sanitizeHexColor(
      src.zoneBorderColor,
      DEFAULT_VELA_SMC_SNR_SETTINGS.zoneBorderColor
    ),
    tpUnfilledOpacity: clampNum(
      src.tpUnfilledOpacity,
      DEFAULT_VELA_SMC_SNR_SETTINGS.tpUnfilledOpacity,
      8,
      45
    ),
    tpFilledOpacity: clampNum(
      src.tpFilledOpacity,
      DEFAULT_VELA_SMC_SNR_SETTINGS.tpFilledOpacity,
      30,
      85
    ),
    slUnfilledOpacity: clampNum(
      src.slUnfilledOpacity,
      DEFAULT_VELA_SMC_SNR_SETTINGS.slUnfilledOpacity,
      8,
      45
    ),
    slFilledOpacity: clampNum(
      src.slFilledOpacity,
      DEFAULT_VELA_SMC_SNR_SETTINGS.slFilledOpacity,
      30,
      85
    ),
  };
}

export function loadVelaSmcSnrSettings(): VelaSmcSnrSettings {
  if (typeof window === 'undefined') return DEFAULT_VELA_SMC_SNR_SETTINGS;
  try {
    const raw = window.localStorage.getItem(VELA_SMC_SNR_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_VELA_SMC_SNR_SETTINGS;
    return normalizeVelaSmcSnrSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_VELA_SMC_SNR_SETTINGS;
  }
}

export function saveVelaSmcSnrSettings(settings: VelaSmcSnrSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VELA_SMC_SNR_CONFIG_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function loadVelaSmcSnrEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(VELA_SMC_SNR_ENABLED_STORAGE_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // ignore
  }
  return true;
}

export function saveVelaSmcSnrEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VELA_SMC_SNR_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export function loadDismissedVelaSignalIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(VELA_SMC_SNR_DISMISSED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string').slice(-300);
  } catch {
    return [];
  }
}

export function saveDismissedVelaSignalIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const unique = Array.from(new Set(ids)).slice(-300);
    window.localStorage.setItem(VELA_SMC_SNR_DISMISSED_STORAGE_KEY, JSON.stringify(unique));
  } catch {
    // ignore
  }
}

export function smcSnrSettingsToVelaInputs(
  settings: VelaSmcSnrSettings,
  dismissedIds: string[],
  syncRevision: number
): Record<string, InputValue> {
  return {
    strategySource: settings.strategySource,
    defaultTarget: settings.defaultTarget,
    replayWrMode: settings.replayWrMode,
    wrSourceMode: settings.wrSourceMode,
    showTierAPlus: settings.showTierAPlus,
    showTierB: settings.showTierB,
    showTierHighRisk: settings.showTierHighRisk,
    maxSlPips: settings.maxSlPips,
    lotSize: settings.lotSize,
    showProfitUsd: settings.showProfitUsd,
    autoBreakevenAt1R: settings.autoBreakevenAt1R,
    filterDeadSession: settings.filterDeadSession,
    showSmcZones: settings.showSmcZones,
    showSnrZones: settings.showSnrZones,
    showPositionBoxes: settings.showPositionBoxes,
    showLiveAppSignals: settings.showLiveAppSignals,
    showWrHud: settings.showWrHud,
    showHistoricalClosedBoxes: settings.showHistoricalClosedBoxes,
    maxVisibleSignals: settings.maxVisibleSignals,
    tpColor: settings.tpColor,
    slColor: settings.slColor,
    zoneBorderColor: settings.zoneBorderColor,
    tpUnfilledOpacity: settings.tpUnfilledOpacity,
    tpFilledOpacity: settings.tpFilledOpacity,
    slUnfilledOpacity: settings.slUnfilledOpacity,
    slFilledOpacity: settings.slFilledOpacity,
    dismissedCsv: dismissedIds.join(','),
    syncRevision,
  };
}

export interface PairDollarSpec {
  ticker: string;
  contractSize: number;
  pipUnit: number;
  baseCurrency: string;
  quoteCurrency: string;
  pipValuePerStdLotUsd: number;
  requiresQuoteConversion: boolean;
  conversionRateUsed: number | null;
}

export function getPairDollarSpec(
  ticker: string,
  referencePrice?: number | null
): PairDollarSpec {
  const clean = normalizeVelaTickerKey(ticker);
  const validRef =
    typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0
      ? referencePrice
      : spotPricesByTicker.get(clean) ?? null;

  const fallbackRef =
    validRef ??
    (clean.includes('XAU')
      ? 3650
      : clean.includes('XAG')
        ? 31
        : clean.includes('GBPJPY')
          ? 194
          : clean.includes('EURJPY')
            ? 165
            : clean.includes('JPY')
              ? 153
              : clean.includes('BTC')
                ? 88000
                : clean.includes('ETH')
                  ? 3200
                  : clean.includes('SOL')
                    ? 180
                    : clean.includes('IDR')
                      ? 16000
                      : clean.includes('GBP')
                        ? 1.27
                        : clean.includes('CAD')
                          ? 1.42
                          : clean.includes('CHF')
                            ? 0.89
                            : 1.08);

  const pipUnit = getPricePipUnit(clean, fallbackRef);

  if (clean.includes('XAU') || clean.includes('GOLD')) {
    return {
      ticker: clean,
      contractSize: 100,
      pipUnit: 0.1,
      baseCurrency: 'XAU',
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 10,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('XAG') || clean.includes('SILVER')) {
    return {
      ticker: clean,
      contractSize: 5000,
      pipUnit: 0.01,
      baseCurrency: 'XAG',
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 50,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('BTC')) {
    return {
      ticker: clean,
      contractSize: 1,
      pipUnit: 1.0,
      baseCurrency: 'BTC',
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 1,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('ETH')) {
    return {
      ticker: clean,
      contractSize: 1,
      pipUnit: 0.1,
      baseCurrency: 'ETH',
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 0.1,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('SOL')) {
    return {
      ticker: clean,
      contractSize: 1,
      pipUnit: 0.01,
      baseCurrency: 'SOL',
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 0.01,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('US30') || clean.includes('NAS') || clean.includes('US100') || clean.includes('SPX')) {
    return {
      ticker: clean,
      contractSize: 10,
      pipUnit: 1.0,
      baseCurrency: clean,
      quoteCurrency: 'USD',
      pipValuePerStdLotUsd: 10,
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (clean.includes('IDR')) {
    const rate = validRef ?? 16000;
    const pipValue = Number(((100000 * 1.0) / rate).toFixed(6));
    return {
      ticker: clean,
      contractSize: 100000,
      pipUnit: 1.0,
      baseCurrency: 'USD',
      quoteCurrency: 'IDR',
      pipValuePerStdLotUsd: pipValue,
      requiresQuoteConversion: true,
      conversionRateUsed: rate,
    };
  }

  const baseCurrency = clean.length >= 6 ? clean.slice(0, 3) : clean;
  const quoteCurrency = clean.length >= 6 ? clean.slice(3, 6) : 'USD';
  const contractSize = 100000;
  const pipValueInQuote = contractSize * pipUnit;

  if (quoteCurrency === 'USD') {
    return {
      ticker: clean,
      contractSize,
      pipUnit,
      baseCurrency,
      quoteCurrency,
      pipValuePerStdLotUsd: Number(pipValueInQuote.toFixed(6)),
      requiresQuoteConversion: false,
      conversionRateUsed: null,
    };
  }

  if (baseCurrency === 'USD') {
    const rate = validRef ?? fallbackRef;
    return {
      ticker: clean,
      contractSize,
      pipUnit,
      baseCurrency,
      quoteCurrency,
      pipValuePerStdLotUsd: Number((pipValueInQuote / rate).toFixed(6)),
      requiresQuoteConversion: true,
      conversionRateUsed: rate,
    };
  }

  // Cross pairs (e.g. GBPJPY, EURJPY, EURGBP): convert quote currency into USD
  let pipValueUsd = pipValueInQuote;
  let rateUsed: number | null = null;
  if (quoteCurrency === 'JPY') {
    const baseUsdPair = spotPricesByTicker.get(`${baseCurrency}USD`);
    const usdJpyRate =
      spotPricesByTicker.get('USDJPY') ??
      (baseUsdPair && validRef ? validRef / baseUsdPair : 153.0);
    rateUsed = Number(usdJpyRate.toFixed(4));
    pipValueUsd = pipValueInQuote / usdJpyRate;
  } else if (quoteCurrency === 'GBP') {
    const eurUsdRate = spotPricesByTicker.get('EURUSD');
    const gbpUsdRate =
      spotPricesByTicker.get('GBPUSD') ??
      (baseCurrency === 'EUR' && eurUsdRate && validRef ? eurUsdRate / validRef : 1.27);
    rateUsed = Number(gbpUsdRate.toFixed(5));
    pipValueUsd = pipValueInQuote * gbpUsdRate;
  } else {
    const directQuoteUsd = spotPricesByTicker.get(`${quoteCurrency}USD`);
    const inverseUsdQuote = spotPricesByTicker.get(`USD${quoteCurrency}`);
    if (directQuoteUsd && directQuoteUsd > 0) {
      rateUsed = directQuoteUsd;
      pipValueUsd = pipValueInQuote * directQuoteUsd;
    } else if (inverseUsdQuote && inverseUsdQuote > 0) {
      rateUsed = inverseUsdQuote;
      pipValueUsd = pipValueInQuote / inverseUsdQuote;
    } else {
      const fallbackUsdQuote =
        quoteCurrency === 'CAD'
          ? 1.42
          : quoteCurrency === 'CHF'
            ? 0.89
            : quoteCurrency === 'AUD'
              ? 1 / 0.65
              : 1.0;
      rateUsed = fallbackUsdQuote;
      pipValueUsd = pipValueInQuote / fallbackUsdQuote;
    }
  }

  return {
    ticker: clean,
    contractSize,
    pipUnit,
    baseCurrency,
    quoteCurrency,
    pipValuePerStdLotUsd: Number(pipValueUsd.toFixed(6)),
    requiresQuoteConversion: true,
    conversionRateUsed: rateUsed,
  };
}

export function calcUsdProfitForLot(profitUsdPerLot: number, lotSize: number): number {
  if (!Number.isFinite(profitUsdPerLot)) return 0;
  const lot = clampLotSize(lotSize, DEFAULT_VELA_SMC_SNR_SETTINGS.lotSize);
  const rounded = Math.round(profitUsdPerLot * lot * 100) / 100;
  return Math.abs(rounded) < 0.005 ? 0 : rounded;
}

export function formatUsdProfit(amount: number, includePlusSign = true): string {
  if (!Number.isFinite(amount) || Math.abs(amount) < 0.005) {
    return '$0.00';
  }
  const sign = amount < 0 ? '-' : includePlusSign ? '+' : '';
  const absFormatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}$${absFormatted}`;
}

function getPricePipUnit(ticker: string, price: number): number {
  const clean = normalizeVelaTickerKey(ticker);
  if (clean.includes('XAU') || clean.includes('GOLD')) return 0.1; // 1 pip = $0.10 on XAUUSD
  if (clean.includes('XAG') || clean.includes('SILVER')) return 0.01; // 1 pip = $0.01 on XAGUSD
  if (clean.includes('JPY')) return 0.01;
  if (clean.includes('BTC') || clean.includes('US30') || clean.includes('NAS') || clean.includes('US100') || clean.includes('SPX')) return 1.0;
  if (clean.includes('ETH')) return 0.1;
  if (clean.includes('SOL')) return 0.01;
  if (clean.includes('IDR')) return 1.0;
  if (price > 500) return 0.1;
  if (price > 20) return 0.01;
  return 0.0001;
}

function getPriceDecimals(ticker: string, price: number): number {
  const clean = normalizeVelaTickerKey(ticker);
  if (clean.includes('XAU') || clean.includes('GOLD') || clean.includes('BTC') || clean.includes('ETH') || clean.includes('SOL')) return 2;
  if (clean.includes('XAG') || clean.includes('SILVER') || clean.includes('JPY')) return 3;
  if (clean.includes('IDR')) return 0;
  if (price > 500) return 2;
  if (price > 20) return 3;
  return 5;
}

function getCandleScaleParams(candles: readonly { close: number }[]) {
  const refPrice = candles[candles.length - 1]?.close ?? 100;
  if (refPrice >= 500) {
    return {
      decimals: 2,
      minSafeAtr: 0.5,
      minRangeEps: 0.01,
      minObHeight: 0.3,
      minEnergyHeight: 0.3,
    };
  }
  if (refPrice >= 20) {
    return {
      decimals: 3,
      minSafeAtr: Math.max(0.005, refPrice * 0.00015),
      minRangeEps: Math.max(0.0005, refPrice * 0.00001),
      minObHeight: Math.max(0.005, refPrice * 0.0001),
      minEnergyHeight: Math.max(0.005, refPrice * 0.0001),
    };
  }
  return {
    decimals: 5,
    minSafeAtr: Math.max(0.00005, refPrice * 0.00015),
    minRangeEps: Math.max(0.000005, refPrice * 0.00001),
    minObHeight: Math.max(0.00005, refPrice * 0.0001),
    minEnergyHeight: Math.max(0.00005, refPrice * 0.0001),
  };
}

export interface PairScalpingProfile {
  ticker: string;
  assetClass: 'GOLD' | 'SILVER' | 'FX_JPY' | 'FX_MAJOR' | 'CRYPTO_BTC' | 'CRYPTO_ALT' | 'OTHER';
  pipUnit: number;
  decimals: number;
  is24x7: boolean;
  minSlPips: number;
  baseCanonicalMaxSlPips: number;
  defaultMaxSlPips: number;
  minHealthyAtrUsd: number;
  bufferMinPips: number;
  bufferMaxPips: number;
  obEdgePadPips: number;
}

export function getPairScalpingProfile(ticker: string, samplePrice?: number): PairScalpingProfile {
  const clean = normalizeVelaTickerKey(ticker);
  const refPrice =
    typeof samplePrice === 'number' && Number.isFinite(samplePrice) && samplePrice > 0
      ? samplePrice
      : clean.includes('XAU')
        ? 3650
        : clean.includes('XAG')
          ? 31
          : clean.includes('JPY')
            ? 153
            : clean.includes('BTC')
              ? 88000
              : clean.includes('ETH')
                ? 3200
                : clean.includes('SOL')
                  ? 180
                  : clean.includes('IDR')
                    ? 16000
                    : 1.08;

  const pipUnit = getPricePipUnit(clean, refPrice);
  const decimals = getPriceDecimals(clean, refPrice);

  if (clean.includes('XAU') || clean.includes('GOLD')) {
    return {
      ticker: clean,
      assetClass: 'GOLD',
      pipUnit,
      decimals,
      is24x7: false,
      minSlPips: 38,
      baseCanonicalMaxSlPips: 58,
      defaultMaxSlPips: 70,
      minHealthyAtrUsd: 0.9,
      bufferMinPips: 5,
      bufferMaxPips: 12,
      obEdgePadPips: 5,
    };
  }

  if (clean.includes('XAG') || clean.includes('SILVER')) {
    return {
      ticker: clean,
      assetClass: 'SILVER',
      pipUnit,
      decimals,
      is24x7: false,
      minSlPips: 12,
      baseCanonicalMaxSlPips: 26,
      defaultMaxSlPips: 32,
      minHealthyAtrUsd: Math.max(0.018, refPrice * 0.00045),
      bufferMinPips: 2,
      bufferMaxPips: 5,
      obEdgePadPips: 2,
    };
  }

  if (clean.includes('JPY')) {
    const isVolatileCross = clean.includes('GBP') || clean.includes('EUR');
    return {
      ticker: clean,
      assetClass: 'FX_JPY',
      pipUnit,
      decimals,
      is24x7: false,
      minSlPips: isVolatileCross ? 9 : 8,
      baseCanonicalMaxSlPips: isVolatileCross ? 25 : 22,
      defaultMaxSlPips: isVolatileCross ? 32 : 28,
      minHealthyAtrUsd: Math.max(0.015, refPrice * 0.00015),
      bufferMinPips: 1.5,
      bufferMaxPips: 4,
      obEdgePadPips: 1.5,
    };
  }

  if (clean.includes('BTC')) {
    return {
      ticker: clean,
      assetClass: 'CRYPTO_BTC',
      pipUnit,
      decimals,
      is24x7: true,
      minSlPips: 110,
      baseCanonicalMaxSlPips: 360,
      defaultMaxSlPips: 460,
      minHealthyAtrUsd: Math.max(14, refPrice * 0.00028),
      bufferMinPips: 15,
      bufferMaxPips: 45,
      obEdgePadPips: 15,
    };
  }

  if (clean.includes('ETH')) {
    return {
      ticker: clean,
      assetClass: 'CRYPTO_ALT',
      pipUnit,
      decimals,
      is24x7: true,
      minSlPips: 55,
      baseCanonicalMaxSlPips: 190,
      defaultMaxSlPips: 240,
      minHealthyAtrUsd: Math.max(1.0, refPrice * 0.00032),
      bufferMinPips: 8,
      bufferMaxPips: 25,
      obEdgePadPips: 8,
    };
  }

  if (clean.includes('SOL')) {
    return {
      ticker: clean,
      assetClass: 'CRYPTO_ALT',
      pipUnit,
      decimals,
      is24x7: true,
      minSlPips: 45,
      baseCanonicalMaxSlPips: 150,
      defaultMaxSlPips: 200,
      minHealthyAtrUsd: Math.max(0.06, refPrice * 0.00035),
      bufferMinPips: 6,
      bufferMaxPips: 20,
      obEdgePadPips: 6,
    };
  }

  if (
    clean.includes('EUR') ||
    clean.includes('GBP') ||
    clean.includes('AUD') ||
    clean.includes('NZD') ||
    clean.includes('CAD') ||
    clean.includes('CHF')
  ) {
    const isCable = clean.includes('GBPUSD');
    return {
      ticker: clean,
      assetClass: 'FX_MAJOR',
      pipUnit,
      decimals,
      is24x7: false,
      minSlPips: isCable ? 7 : 6,
      baseCanonicalMaxSlPips: isCable ? 22 : 19,
      defaultMaxSlPips: isCable ? 28 : 24,
      minHealthyAtrUsd: Math.max(0.00014, refPrice * 0.00014),
      bufferMinPips: 1,
      bufferMaxPips: 3,
      obEdgePadPips: 1,
    };
  }

  if (clean.includes('IDR')) {
    return {
      ticker: clean,
      assetClass: 'OTHER',
      pipUnit,
      decimals,
      is24x7: false,
      minSlPips: 18,
      baseCanonicalMaxSlPips: 45,
      defaultMaxSlPips: 60,
      minHealthyAtrUsd: Math.max(5, refPrice * 0.00025),
      bufferMinPips: 3,
      bufferMaxPips: 8,
      obEdgePadPips: 3,
    };
  }

  // Generic proportional scalping envelope for any additional pair/index
  const estDefaultPips = Math.max(20, Math.round((refPrice * 0.002) / pipUnit));
  const estMinPips = Math.max(5, Math.round(estDefaultPips * 0.3));
  return {
    ticker: clean,
    assetClass: 'OTHER',
    pipUnit,
    decimals,
    is24x7: false,
    minSlPips: estMinPips,
    baseCanonicalMaxSlPips: Math.max(estMinPips + 6, Math.round(estDefaultPips * 0.8)),
    defaultMaxSlPips: estDefaultPips,
    minHealthyAtrUsd: refPrice * 0.00025,
    bufferMinPips: Math.max(1, Math.round(estMinPips * 0.15)),
    bufferMaxPips: Math.max(3, Math.round(estMinPips * 0.45)),
    obEdgePadPips: Math.max(1, Math.round(estMinPips * 0.15)),
  };
}

export function resolvePairSlLimits(
  profile: PairScalpingProfile,
  sliderMaxSlSetting: number
): {
  minSlPips: number;
  canonicalMaxSlPips: number;
  requestedMaxSlPips: number;
  ratioPct: number;
} {
  const clampedSlider = clampNum(sliderMaxSlSetting, 70, 40, 90);
  const ratio = clampedSlider / 70;
  const ratioPct = Math.round(ratio * 100);

  if (profile.assetClass === 'GOLD') {
    const minSlPips = profile.minSlPips; // 38
    const requestedMaxSlPips = Math.max(minSlPips + 2, clampedSlider);
    const canonicalMaxSlPips =
      requestedMaxSlPips > 70 ? requestedMaxSlPips : profile.baseCanonicalMaxSlPips; // 58
    return { minSlPips, canonicalMaxSlPips, requestedMaxSlPips, ratioPct };
  }

  const minSlPips = profile.minSlPips;
  const requestedMaxSlPips = Math.max(
    minSlPips + 2,
    Math.round(profile.defaultMaxSlPips * ratio)
  );
  const canonicalMaxSlPips =
    ratio > 1.0
      ? Math.max(profile.baseCanonicalMaxSlPips, requestedMaxSlPips)
      : profile.baseCanonicalMaxSlPips;
  return { minSlPips, canonicalMaxSlPips, requestedMaxSlPips, ratioPct };
}

function formatPrice(val: number, decimals: number): string {
  if (!Number.isFinite(val)) return '—';
  return val.toFixed(decimals);
}

function formatTimeframeShortLabel(tf: string): string {
  const upper = String(tf || '5').trim().toUpperCase();
  if (upper === '1' || upper === '1M') return 'M1';
  if (upper === '3' || upper === '3M') return 'M3';
  if (upper === '5' || upper === '5M') return 'M5';
  if (upper === '15' || upper === '15M') return 'M15';
  if (upper === '30' || upper === '30M') return 'M30';
  if (upper === '60' || upper === '1H') return '1H';
  if (upper === '240' || upper === '4H') return '4H';
  if (upper === '1D' || upper === 'D') return '1D';
  if (upper === '1W' || upper === 'W') return '1W';
  return upper;
}

function toConfluenceCandles(bars: readonly OHLCV[]): ConfluenceCandle[] {
  const out: ConfluenceCandle[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    out[i] = {
      time: Math.floor(b.time / 1000),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: Number.isFinite(b.volume) ? (b.volume as number) : 0,
    };
  }
  return out;
}

function computeEmaSeries(closes: readonly number[], period: number): number[] {
  const out = new Array<number>(closes.length);
  if (closes.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = closes[0];
  out[0] = ema;
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeAtrSeries(bars: readonly OHLCV[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(0);
  if (bars.length === 0) return out;
  let trSum = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const prevClose = i > 0 ? bars[i - 1].close : b.open;
    const tr = Math.max(
      b.high - b.low,
      Math.abs(b.high - prevClose),
      Math.abs(b.low - prevClose)
    );
    if (i < period) {
      trSum += tr;
      out[i] = trSum / (i + 1);
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr) / period;
    }
  }
  return out;
}

/**
 * Resamples LTF OHLCV bars strictly chronologically into HTF buckets (zero lookahead).
 * Example: M5 -> 1H (bucketMs = 3600_000), M15 -> 1H (3600_000) or 4H (14400_000).
 */
function resampleBarsToHtf(bars: readonly OHLCV[], bucketMs: number): OHLCV[] {
  if (bars.length === 0) return [];
  const out: OHLCV[] = [];
  let curBucket = -1;
  let cur: OHLCV | null = null;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const bucket = Math.floor(b.time / bucketMs) * bucketMs;
    if (bucket !== curBucket || !cur) {
      if (cur) out.push(cur);
      curBucket = bucket;
      cur = {
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      };
    } else {
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close;
      cur.volume = (cur.volume ?? 0) + (b.volume ?? 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

interface MultiObZone {
  direction: 'BULLISH' | 'BEARISH';
  obLow: number;
  obHigh: number;
  hasFvgAfter: boolean;
  notSweptByImpulsiveCandle: boolean;
  isUnmitigated: boolean;
  isHealthySmcOb: boolean;
  touchCount: number;
  candleTime: number;
  rank: number;
}

interface FvgZone {
  direction: 'BULLISH' | 'BEARISH';
  fvgLow: number;
  fvgHigh: number;
  candleTime: number;
  rank: number;
}

/**
 * Multi-OB institutional Order Block scanner:
 * - On M15 (`strictM5 = false`): scans up to 3 unbroken M15 OBs per side including non-FVG & wick-tested OBs
 *   using strict body-close invalidation.
 * - On M5 (`strictM5 = true`): strictly requires high displacement impulse (>= 0.85 ATR, >= 0.58 body ratio),
 *   a 4-bar M5 structural BOS break, an accompanying FVG gap, and at most 1 prior touch without invalidation.
 */
function scanValidOrderBlocks(
  candles: readonly ConfluenceCandle[],
  direction: 'BULLISH' | 'BEARISH',
  atr14: number,
  lookback = 96,
  maxKeep = 3,
  strictM5 = false
): MultiObZone[] {
  if (!Array.isArray(candles) || candles.length < (strictM5 ? 10 : 8)) return [];
  const scale = getCandleScaleParams(candles);
  const safeAtr = Math.max(scale.minSafeAtr, atr14);
  const startIdx = Math.max(strictM5 ? 4 : 1, candles.length - lookback);
  const endIdx = candles.length - 3;
  const zones: MultiObZone[] = [];
  const minDisp = strictM5 ? 0.85 : 0.45;
  const minRatio = strictM5 ? 0.58 : 0.5;
  const wickBreakMult = strictM5 ? 0.45 : 0.55;
  const maxTouch = strictM5 ? 1 : 4;
  const checkEnd = strictM5 ? candles.length - 1 : candles.length;

  for (let i = startIdx; i <= endIdx; i++) {
    const cOb = candles[i];
    const cImp = candles[i + 1];
    const cFvg = candles[i + 2];

    const impRange = Math.max(scale.minRangeEps, cImp.high - cImp.low);
    const impBody = Math.abs(cImp.close - cImp.open);
    const bodyRatio = impBody / impRange;

    if (direction === 'BULLISH') {
      const isBullImp = cImp.close > cImp.open && cImp.close > cOb.high;
      if (!isBullImp || impBody < safeAtr * minDisp || bodyRatio < minRatio) continue;
      if (strictM5) {
        const priorH = Math.max(
          candles[i - 1].high,
          candles[i - 2].high,
          candles[i - 3].high,
          candles[i - 4].high
        );
        if (cImp.close <= priorH || cFvg.low <= cOb.high) continue;
      }

      const obLow = Number(Math.min(cOb.low, cImp.low).toFixed(scale.decimals));
      const obBodyTop = Math.max(cOb.open, cOb.close);
      const obHigh = Number(
        Math.min(cOb.high, Math.max(obBodyTop, obLow + safeAtr * 0.85)).toFixed(scale.decimals)
      );
      if (obHigh - obLow < scale.minObHeight || obHigh - obLow > safeAtr * 2.2) continue;

      let invalidated = false;
      let touchCount = 0;
      for (let k = i + 2; k < checkEnd; k++) {
        const b = candles[k];
        if (b.close < obLow - safeAtr * 0.05 || b.low < obLow - safeAtr * wickBreakMult) {
          invalidated = true;
          break;
        }
        if (k >= i + 3 && b.low <= obHigh && b.close >= obLow) {
          touchCount += 1;
        }
      }
      if (invalidated || touchCount > maxTouch) continue;

      const hasFvgAfter = cFvg.low > cOb.high;
      const notSweptByImpulsiveCandle = cImp.low >= cOb.low;
      const isUnmitigated = touchCount === 0;
      const isHealthySmcOb = hasFvgAfter && notSweptByImpulsiveCandle && isUnmitigated;

      const rank =
        (isHealthySmcOb ? 100 : 0) +
        (hasFvgAfter ? 30 : 0) +
        (notSweptByImpulsiveCandle ? 20 : 0) +
        (touchCount >= 1 && !strictM5 ? 12 : 0) +
        (i - startIdx) * 0.1;

      zones.push({
        direction,
        obLow,
        obHigh,
        hasFvgAfter,
        notSweptByImpulsiveCandle,
        isUnmitigated,
        isHealthySmcOb,
        touchCount,
        candleTime: cOb.time,
        rank,
      });
    } else {
      const isBearImp = cImp.close < cImp.open && cImp.close < cOb.low;
      if (!isBearImp || impBody < safeAtr * minDisp || bodyRatio < minRatio) continue;
      if (strictM5) {
        const priorL = Math.min(
          candles[i - 1].low,
          candles[i - 2].low,
          candles[i - 3].low,
          candles[i - 4].low
        );
        if (cImp.close >= priorL || cFvg.high >= cOb.low) continue;
      }

      const obHigh = Number(Math.max(cOb.high, cImp.high).toFixed(scale.decimals));
      const obBodyBot = Math.min(cOb.open, cOb.close);
      const obLow = Number(
        Math.max(cOb.low, Math.min(obBodyBot, obHigh - safeAtr * 0.85)).toFixed(scale.decimals)
      );
      if (obHigh - obLow < scale.minObHeight || obHigh - obLow > safeAtr * 2.2) continue;

      let invalidated = false;
      let touchCount = 0;
      for (let k = i + 2; k < checkEnd; k++) {
        const b = candles[k];
        if (b.close > obHigh + safeAtr * 0.05 || b.high > obHigh + safeAtr * wickBreakMult) {
          invalidated = true;
          break;
        }
        if (k >= i + 3 && b.high >= obLow && b.close <= obHigh) {
          touchCount += 1;
        }
      }
      if (invalidated || touchCount > maxTouch) continue;

      const hasFvgAfter = cFvg.high < cOb.low;
      const notSweptByImpulsiveCandle = cImp.high <= cOb.high;
      const isUnmitigated = touchCount === 0;
      const isHealthySmcOb = hasFvgAfter && notSweptByImpulsiveCandle && isUnmitigated;

      const rank =
        (isHealthySmcOb ? 100 : 0) +
        (hasFvgAfter ? 30 : 0) +
        (notSweptByImpulsiveCandle ? 20 : 0) +
        (touchCount >= 1 && !strictM5 ? 12 : 0) +
        (i - startIdx) * 0.1;

      zones.push({
        direction,
        obLow,
        obHigh,
        hasFvgAfter,
        notSweptByImpulsiveCandle,
        isUnmitigated,
        isHealthySmcOb,
        touchCount,
        candleTime: cOb.time,
        rank,
      });
    }
  }

  zones.sort((a, b) => b.rank - a.rank);
  const kept: MultiObZone[] = [];
  for (const z of zones) {
    const overlaps = kept.some(
      (k) =>
        Math.min(k.obHigh, z.obHigh) - Math.max(k.obLow, z.obLow) >
        Math.min(k.obHigh - k.obLow, z.obHigh - z.obLow) * 0.4
    );
    if (!overlaps) kept.push(z);
    if (kept.length >= maxKeep) break;
  }
  return kept;
}

/**
 * Supply & Demand Order Block (Fractal Break + Energy Candles — Geneclash v6, n=2, Wick+Body):
 * Detects the last opposite-color energy candle prior to a 2-bar Williams fractal breakout
 * (`high > upFractal` for Bullish Demand OB, `low < downFractal` for Bearish Supply OB),
 * bounded by ATR height limits and body-close + wick invalidation.
 */
export function scanGeneclashEnergyObs(
  candles: readonly ConfluenceCandle[],
  direction: 'BULLISH' | 'BEARISH',
  atr14: number,
  lookback = 96,
  maxKeep = 3
): MultiObZone[] {
  if (!Array.isArray(candles) || candles.length < 10) return [];
  const scale = getCandleScaleParams(candles);
  const safeAtr = Math.max(scale.minSafeAtr, atr14);
  const n = 2;
  const checkEnd = candles.length - 1; // strictly closed candles before active bar
  const minScanStart = Math.max(0, candles.length - lookback - 12);

  let upHigh: number | null = null;
  let downLow: number | null = null;
  let lastRedIdx = -1;
  let lastGreenIdx = -1;

  interface CandidateEnergyOb {
    obIdx: number;
    breakIdx: number;
    obLow: number;
    obHigh: number;
  }
  const rawCands: CandidateEnergyOb[] = [];

  for (let cur = Math.max(0, minScanStart); cur < checkEnd; cur++) {
    const c = candles[cur];
    if (c.close < c.open) lastRedIdx = cur;
    else if (c.close > c.open) lastGreenIdx = cur;

    // Pivot `p = cur - n` confirms strictly on bar `cur` (right side p+1..p+n all closed <= cur)
    const p = cur - n;
    if (p >= 6) {
      const pHigh = candles[p].high;
      const pLow = candles[p].low;

      // UpFractal (Geneclash n=2)
      const upDownFrontier = candles[p + 1].high < pHigh && candles[p + 2].high < pHigh;
      if (upDownFrontier) {
        const upF0 = candles[p - 1].high < pHigh && candles[p - 2].high < pHigh;
        const upF1 =
          candles[p - 1].high <= pHigh &&
          candles[p - 2].high < pHigh &&
          candles[p - 3].high < pHigh;
        const upF2 =
          candles[p - 1].high <= pHigh &&
          candles[p - 2].high <= pHigh &&
          candles[p - 3].high < pHigh &&
          candles[p - 4].high < pHigh;
        const upF3 =
          candles[p - 1].high <= pHigh &&
          candles[p - 2].high <= pHigh &&
          candles[p - 3].high <= pHigh &&
          candles[p - 4].high < pHigh &&
          candles[p - 5].high < pHigh;
        const upF4 =
          candles[p - 1].high <= pHigh &&
          candles[p - 2].high <= pHigh &&
          candles[p - 3].high <= pHigh &&
          candles[p - 4].high <= pHigh &&
          candles[p - 5].high < pHigh &&
          candles[p - 6].high < pHigh;
        if (upF0 || upF1 || upF2 || upF3 || upF4) {
          upHigh = pHigh;
        }
      }

      // DownFractal (Geneclash n=2)
      const downDownFrontier = candles[p + 1].low > pLow && candles[p + 2].low > pLow;
      if (downDownFrontier) {
        const dnF0 = candles[p - 1].low > pLow && candles[p - 2].low > pLow;
        const dnF1 =
          candles[p - 1].low >= pLow &&
          candles[p - 2].low > pLow &&
          candles[p - 3].low > pLow;
        const dnF2 =
          candles[p - 1].low >= pLow &&
          candles[p - 2].low >= pLow &&
          candles[p - 3].low > pLow &&
          candles[p - 4].low > pLow;
        const dnF3 =
          candles[p - 1].low >= pLow &&
          candles[p - 2].low >= pLow &&
          candles[p - 3].low >= pLow &&
          candles[p - 4].low > pLow &&
          candles[p - 5].low > pLow;
        const dnF4 =
          candles[p - 1].low >= pLow &&
          candles[p - 2].low >= pLow &&
          candles[p - 3].low >= pLow &&
          candles[p - 4].low >= pLow &&
          candles[p - 5].low > pLow &&
          candles[p - 6].low > pLow;
        if (dnF0 || dnF1 || dnF2 || dnF3 || dnF4) {
          downLow = pLow;
        }
      }
    }

    if (cur >= 1) {
      const prev = candles[cur - 1];
      if (
        direction === 'BULLISH' &&
        upHigh !== null &&
        c.high > upHigh &&
        prev.high <= upHigh &&
        lastRedIdx >= 0
      ) {
        const obCandle = candles[lastRedIdx];
        rawCands.push({
          obIdx: lastRedIdx,
          breakIdx: cur,
          obLow: Number(obCandle.low.toFixed(scale.decimals)),
          obHigh: Number(obCandle.high.toFixed(scale.decimals)),
        });
      } else if (
        direction === 'BEARISH' &&
        downLow !== null &&
        c.low < downLow &&
        prev.low >= downLow &&
        lastGreenIdx >= 0
      ) {
        const obCandle = candles[lastGreenIdx];
        rawCands.push({
          obIdx: lastGreenIdx,
          breakIdx: cur,
          obLow: Number(obCandle.low.toFixed(scale.decimals)),
          obHigh: Number(obCandle.high.toFixed(scale.decimals)),
        });
      }
    }
  }

  const zones: MultiObZone[] = [];
  const startCutoff = Math.max(0, candles.length - lookback);
  for (const cand of rawCands) {
    if (cand.breakIdx < startCutoff) continue;
    const height = cand.obHigh - cand.obLow;
    if (height < Math.max(scale.minEnergyHeight, safeAtr * 0.2) || height > safeAtr * 2.2) continue;

    let invalidated = false;
    let touchCount = 0;
    for (let k = cand.breakIdx + 1; k < checkEnd; k++) {
      const b = candles[k];
      if (direction === 'BULLISH') {
        if (b.close < cand.obLow - safeAtr * 0.05 || b.low < cand.obLow - safeAtr * 0.55) {
          invalidated = true;
          break;
        }
        if (b.low <= cand.obHigh && b.close >= cand.obLow) {
          touchCount += 1;
        }
      } else {
        if (b.close > cand.obHigh + safeAtr * 0.05 || b.high > cand.obHigh + safeAtr * 0.55) {
          invalidated = true;
          break;
        }
        if (b.high >= cand.obLow && b.close <= cand.obHigh) {
          touchCount += 1;
        }
      }
    }
    if (invalidated || touchCount > 4) continue;

    let hasFvgAfter = false;
    const fvgScanStart = cand.obIdx;
    const fvgScanEnd = Math.min(checkEnd - 3, cand.breakIdx + 1);
    for (let f = fvgScanStart; f <= fvgScanEnd; f++) {
      if (f < 0 || f + 2 >= checkEnd) continue;
      if (direction === 'BULLISH' && candles[f + 2].low > candles[f].high) {
        hasFvgAfter = true;
        break;
      }
      if (direction === 'BEARISH' && candles[f + 2].high < candles[f].low) {
        hasFvgAfter = true;
        break;
      }
    }

    const isUnmitigated = touchCount === 0;
    const isHealthySmcOb = hasFvgAfter && isUnmitigated;
    const rank =
      (isHealthySmcOb ? 95 : 0) +
      (hasFvgAfter ? 28 : 0) +
      (touchCount >= 1 ? 10 : 0) +
      (cand.breakIdx - startCutoff) * 0.12;

    zones.push({
      direction,
      obLow: cand.obLow,
      obHigh: cand.obHigh,
      hasFvgAfter,
      notSweptByImpulsiveCandle: true,
      isUnmitigated,
      isHealthySmcOb,
      touchCount,
      candleTime: candles[cand.obIdx].time,
      rank,
    });
  }

  zones.sort((a, b) => b.rank - a.rank);
  const kept: MultiObZone[] = [];
  for (const z of zones) {
    const overlaps = kept.some(
      (k) =>
        Math.min(k.obHigh, z.obHigh) - Math.max(k.obLow, z.obLow) >
        Math.min(k.obHigh - k.obLow, z.obHigh - z.obLow) * 0.4
    );
    if (!overlaps) kept.push(z);
    if (kept.length >= maxKeep) break;
  }
  return kept;
}

/**
 * Institutional Fair Value Gap (FVG) scanner for M15 & M5 imbalances:
 * keeps clean, unmitigated 3-candle gaps bounded between `minGapMult * ATR` and `2.4 * ATR`.
 */
function scanUnmitigatedFvgs(
  candles: readonly ConfluenceCandle[],
  direction: 'BULLISH' | 'BEARISH',
  atr14: number,
  lookback = 72,
  maxKeep = 3,
  minGapMult = 0.25
): FvgZone[] {
  if (!Array.isArray(candles) || candles.length < 6) return [];
  const scale = getCandleScaleParams(candles);
  const safeAtr = Math.max(scale.minSafeAtr, atr14);
  const startIdx = Math.max(0, candles.length - lookback);
  const endIdx = candles.length - 4;
  const zones: FvgZone[] = [];

  for (let i = startIdx; i <= endIdx; i++) {
    const c1 = candles[i];
    const c2 = candles[i + 1];
    const c3 = candles[i + 2];
    const c2Body = Math.abs(c2.close - c2.open);

    if (direction === 'BULLISH') {
      if (!(c2.close > c2.open && c2Body >= safeAtr * 0.65 && c3.low > c1.high)) continue;
      const fvgLow = Number(c1.high.toFixed(scale.decimals));
      const fvgHigh = Number(c3.low.toFixed(scale.decimals));
      const gap = fvgHigh - fvgLow;
      if (gap < safeAtr * minGapMult || gap > safeAtr * 2.4) continue;

      let broken = false;
      for (let k = i + 3; k < candles.length - 1; k++) {
        if (candles[k].close < fvgLow - safeAtr * 0.05 || candles[k].low < fvgLow - safeAtr * 0.3) {
          broken = true;
          break;
        }
      }
      if (broken) continue;

      zones.push({
        direction,
        fvgLow,
        fvgHigh,
        candleTime: c2.time,
        rank: (i - startIdx) * 0.2 + (gap / safeAtr) * 5,
      });
    } else {
      if (!(c2.close < c2.open && c2Body >= safeAtr * 0.65 && c3.high < c1.low)) continue;
      const fvgLow = Number(c3.high.toFixed(scale.decimals));
      const fvgHigh = Number(c1.low.toFixed(scale.decimals));
      const gap = fvgHigh - fvgLow;
      if (gap < safeAtr * minGapMult || gap > safeAtr * 2.4) continue;

      let broken = false;
      for (let k = i + 3; k < candles.length - 1; k++) {
        if (candles[k].close > fvgHigh + safeAtr * 0.05 || candles[k].high > fvgHigh + safeAtr * 0.3) {
          broken = true;
          break;
        }
      }
      if (broken) continue;

      zones.push({
        direction,
        fvgLow,
        fvgHigh,
        candleTime: c2.time,
        rank: (i - startIdx) * 0.2 + (gap / safeAtr) * 5,
      });
    }
  }

  zones.sort((a, b) => b.rank - a.rank);
  const kept: FvgZone[] = [];
  for (const z of zones) {
    const overlaps = kept.some(
      (k) =>
        Math.min(k.fvgHigh, z.fvgHigh) - Math.max(k.fvgLow, z.fvgLow) >
        Math.min(k.fvgHigh - k.fvgLow, z.fvgHigh - z.fvgLow) * 0.4
    );
    if (!overlaps) kept.push(z);
    if (kept.length >= maxKeep) break;
  }
  return kept;
}

export type SmcStructureEventType = 'BOS' | 'CHoCH' | 'MSS';

export type VelaM15StructureSignal =
  | 'BOS_BULL'
  | 'CHOCH_BULL'
  | 'MSS_BULL'
  | 'BOS_BEAR'
  | 'CHOCH_BEAR'
  | 'MSS_BEAR'
  | 'RANGE';

export interface SmcStructureEvent {
  type: SmcStructureEventType;
  direction: 'BULLISH' | 'BEARISH';
  level: number;
  pivotBar: number;
  breakBar: number;
  pivotTimeMs: number;
  breakTimeMs: number;
}

export interface SmcStructureState {
  trend: -1 | 0 | 1;
  lastHigh: number | null;
  lastHighBar: number | null;
  lastLow: number | null;
  lastLowBar: number | null;
  lastEvent: SmcStructureEvent | null;
}

export interface SmcStructureSeries {
  states: SmcStructureState[];
  events: SmcStructureEvent[];
}

export interface SmcStructureBreakLine {
  id: string;
  direction: 'BUY' | 'SELL';
  type: SmcStructureEventType;
  price: number;
  startBarIndex: number;
  endBarIndex: number;
}

/**
 * Exact TradingView Pine Script v5 port of:
 * `"SMC Market Structure (HH/HL/LH/LL + BOS/CHoCH/MSS)"`
 * with `breakConfirm = "Close"`, `swingLen = 5`, `atrLen = 14`, `dispMult = 1.5`.
 * Strictly zero-lookahead: `states[i]` depends only on `bars[0..i]`.
 */
export function buildSmcMarketStructure(
  bars: readonly OHLCV[],
  options?: {
    swingLen?: number;
    atrLen?: number;
    dispMult?: number;
    breakConfirm?: 'Close' | 'Wick';
  }
): SmcStructureSeries {
  const swingLen = Math.max(1, options?.swingLen ?? 5);
  const atrLen = Math.max(1, options?.atrLen ?? 14);
  const dispMult = options?.dispMult ?? 1.5;
  const breakConfirm = options?.breakConfirm ?? 'Close';

  const n = bars.length;
  const states: SmcStructureState[] = new Array(n);
  const events: SmcStructureEvent[] = [];
  if (n === 0) return { states, events };

  const atr = computeAtrSeries(bars, atrLen);

  let lastHigh: number | null = null;
  let lastHighBar: number | null = null;
  let lastLow: number | null = null;
  let lastLowBar: number | null = null;
  let highBroken = false;
  let lowBroken = false;
  let trend: -1 | 0 | 1 = 0;
  let lastEvent: SmcStructureEvent | null = null;

  for (let i = 0; i < n; i++) {
    let gotPH = false;
    let gotPL = false;

    if (i >= swingLen * 2) {
      const p = i - swingLen;
      const candH = bars[p].high;
      const candL = bars[p].low;
      let isPH = true;
      let isPL = true;
      for (let k = p - swingLen; k <= i; k++) {
        if (k === p) continue;
        if (k < p) {
          if (bars[k].high > candH) isPH = false;
          if (bars[k].low < candL) isPL = false;
        } else {
          if (bars[k].high >= candH) isPH = false;
          if (bars[k].low <= candL) isPL = false;
        }
        if (!isPH && !isPL) break;
      }
      if (isPH) {
        lastHigh = candH;
        lastHighBar = p;
        highBroken = false;
        gotPH = true;
      }
      if (isPL) {
        lastLow = candL;
        lastLowBar = p;
        lowBroken = false;
        gotPL = true;
      }
    }

    const bar = bars[i];
    const prevBar = i > 0 ? bars[i - 1] : bar;
    const atrV = atr[i];
    const body = Math.abs(bar.close - bar.open);
    const bullDisp = bar.close > bar.open && body > atrV * dispMult;
    const bearDisp = bar.close < bar.open && body > atrV * dispMult;

    const breakUp =
      lastHigh !== null &&
      (breakConfirm === 'Close'
        ? bar.close > lastHigh && prevBar.close <= lastHigh
        : bar.high > lastHigh && prevBar.high <= lastHigh);
    const breakDown =
      lastLow !== null &&
      (breakConfirm === 'Close'
        ? bar.close < lastLow && prevBar.close >= lastLow
        : bar.low < lastLow && prevBar.low >= lastLow);

    if (breakUp && !highBroken && !gotPH && lastHigh !== null && lastHighBar !== null) {
      const type: SmcStructureEventType =
        trend === -1 ? (bullDisp ? 'MSS' : 'CHoCH') : 'BOS';
      const ev: SmcStructureEvent = {
        type,
        direction: 'BULLISH',
        level: lastHigh,
        pivotBar: lastHighBar,
        breakBar: i,
        pivotTimeMs: bars[lastHighBar].time,
        breakTimeMs: bar.time,
      };
      events.push(ev);
      lastEvent = ev;
      highBroken = true;
      trend = 1;
    }

    if (breakDown && !lowBroken && !gotPL && lastLow !== null && lastLowBar !== null) {
      const type: SmcStructureEventType =
        trend === 1 ? (bearDisp ? 'MSS' : 'CHoCH') : 'BOS';
      const ev: SmcStructureEvent = {
        type,
        direction: 'BEARISH',
        level: lastLow,
        pivotBar: lastLowBar,
        breakBar: i,
        pivotTimeMs: bars[lastLowBar].time,
        breakTimeMs: bar.time,
      };
      events.push(ev);
      lastEvent = ev;
      lowBroken = true;
      trend = -1;
    }

    states[i] = {
      trend,
      lastHigh,
      lastHighBar,
      lastLow,
      lastLowBar,
      lastEvent,
    };
  }

  return { states, events };
}

function mapPineEventToSignal(ev: SmcStructureEvent | null): VelaM15StructureSignal {
  if (!ev) return 'RANGE';
  if (ev.direction === 'BULLISH') {
    if (ev.type === 'MSS') return 'MSS_BULL';
    if (ev.type === 'CHoCH') return 'CHOCH_BULL';
    return 'BOS_BULL';
  }
  if (ev.type === 'MSS') return 'MSS_BEAR';
  if (ev.type === 'CHoCH') return 'CHOCH_BEAR';
  return 'BOS_BEAR';
}

function findBarIndexAtOrAfter(bars: readonly OHLCV[], targetMs: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time >= targetMs) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

function findBarIndexAtOrBefore(bars: readonly OHLCV[], targetMs: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= targetMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

interface M15StructureContext {
  bias: VelaHtfTrendBias;
  pineBias: VelaHtfTrendBias;
  htfLabel: 'M15';
  isRanging: boolean;
  structureSignal: VelaM15StructureSignal;
  adx14: number;
  efficiencyRatio: number;
  swingHigh: number;
  swingLow: number;
  equilibrium: number;
  protectedSwingPrice: number | null;
  atr: number;
  ema20: number;
  ema50: number;
  obBuy: ReturnType<typeof scanDirectionalHealthyOrderBlock> | null;
  obSell: ReturnType<typeof scanDirectionalHealthyOrderBlock> | null;
  multiObBuy: MultiObZone[];
  multiObSell: MultiObZone[];
  fvgBuy: FvgZone[];
  fvgSell: FvgZone[];
}

interface M15ResampledData {
  m15Bars: OHLCV[];
  m15Confluence: ConfluenceCandle[];
  m15Ema20: number[];
  m15Ema50: number[];
  m15Atr: number[];
  m15Structure: SmcStructureSeries;
  /** Maps each input bar index i -> index of the latest STRICTLY CLOSED M15 candle (zero lookahead). */
  barToClosedM15Idx: Int32Array;
}

function buildIncrementalM15Data(bars: readonly OHLCV[]): M15ResampledData {
  const m15Bars: OHLCV[] = [];
  const barToClosedM15Idx = new Int32Array(bars.length);
  const bucketMs = 15 * 60_000;
  let curBucket = -1;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const bucket = Math.floor(b.time / bucketMs) * bucketMs;
    if (bucket !== curBucket) {
      curBucket = bucket;
      m15Bars.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      });
    } else {
      const cur = m15Bars[m15Bars.length - 1];
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close;
      cur.volume = (cur.volume ?? 0) + (b.volume ?? 0);
    }
    // m15Bars[len - 1] is still forming during M5 bar i; m15Bars[len - 2] is strictly closed.
    barToClosedM15Idx[i] = m15Bars.length - 2;
  }

  const m15Closes = m15Bars.map((b) => b.close);
  return {
    m15Bars,
    m15Confluence: toConfluenceCandles(m15Bars),
    m15Ema20: computeEmaSeries(m15Closes, 20),
    m15Ema50: computeEmaSeries(m15Closes, 50),
    m15Atr: computeAtrSeries(m15Bars, 14),
    m15Structure: buildSmcMarketStructure(m15Bars, {
      swingLen: 5,
      atrLen: 14,
      dispMult: 1.5,
      breakConfirm: 'Close',
    }),
    barToClosedM15Idx,
  };
}

/**
 * Evaluates pure M15 Institutional Structure & SMC Zones at M15 index `k` strictly using `m15Bars[0..k]`
 * (zero lookahead, NO 1H bias, Pure SMC).
 * BOS / CHoCH / MSS & structural trend lock use the Pine Script v5 Close-confirmed engine.
 */
function evaluateM15StructureAtIndex(
  m15Data: M15ResampledData,
  k: number
): M15StructureContext {
  const start = Math.max(0, k - 120);
  const sl = m15Data.m15Confluence.slice(start, k + 1);
  const lastBar = m15Data.m15Bars[k];
  const lastClose = lastBar.close;
  const ema20 = m15Data.m15Ema20[k];
  const ema50 = m15Data.m15Ema50[k];
  const ema50Prev = m15Data.m15Ema50[Math.max(0, k - 4)];
  const atr = Math.max(m15Data.m15Atr[k], lastClose * 0.0005);

  const smc = analyzeTimeframeSmc(sl, 'M15');
  const regime = classifyMarketRegime({
    primaryCandles: sl,
    secondaryCandles: sl,
    timeframeLabel: 'M15',
    requestedStrategy: 'SMC',
  });

  const pineState = m15Data.m15Structure.states[k] ?? null;
  const pineEvent = pineState?.lastEvent ?? null;
  const pineBias: VelaHtfTrendBias =
    pineState?.trend === 1 ? 'BULLISH' : pineState?.trend === -1 ? 'BEARISH' : 'FLAT';
  const structureSignal: VelaM15StructureSignal = pineEvent
    ? mapPineEventToSignal(pineEvent)
    : smc.structureSignal;

  const pineProtected =
    pineState && pineState.trend === 1
      ? pineState.lastLow
      : pineState && pineState.trend === -1
        ? pineState.lastHigh
        : null;
  const protectedRaw =
    pineProtected !== null && Number.isFinite(pineProtected) && pineProtected > 0
      ? pineProtected
      : smc.structuralLock && smc.structuralLock.protectedSwingType !== 'RANGE_BOUND'
        ? smc.structuralLock.protectedSwingPrice
        : null;
  const protectedSwingPrice =
    protectedRaw !== null && Number.isFinite(protectedRaw) && protectedRaw > 0
      ? protectedRaw
      : null;

  const emaFlat = Math.abs(ema20 - ema50) <= atr * 0.55;
  const isRanging =
    regime.regime === 'RANGING' &&
    regime.adx14 < 22 &&
    regime.efficiencyRatio < 0.32 &&
    emaFlat;

  let bias: VelaHtfTrendBias = 'FLAT';
  if (!isRanging) {
    const hasPineStruct = pineEvent !== null;
    const bullStructOk = hasPineStruct
      ? pineBias === 'BULLISH' ||
        (pineBias === 'FLAT' && regime.adx14 >= 22 && smc.structureBias === 'BULLISH')
      : (smc.structureBias === 'BULLISH' || regime.adx14 >= 22) && smc.structureBias !== 'BEARISH';
    const bearStructOk = hasPineStruct
      ? pineBias === 'BEARISH' ||
        (pineBias === 'FLAT' && regime.adx14 >= 22 && smc.structureBias === 'BEARISH')
      : (smc.structureBias === 'BEARISH' || regime.adx14 >= 22) && smc.structureBias !== 'BULLISH';

    const bullValid =
      bullStructOk &&
      pineBias !== 'BEARISH' &&
      ema20 > ema50 &&
      ema50 >= ema50Prev - atr * 0.05;
    const bearValid =
      bearStructOk &&
      pineBias !== 'BULLISH' &&
      ema20 < ema50 &&
      ema50 <= ema50Prev + atr * 0.05;

    if (bullValid) bias = 'BULLISH';
    else if (bearValid) bias = 'BEARISH';
  }

  // Always scan unbroken M15 OBs & FVGs on both sides so FLAT internal SMC setups & active zone overlays have full POI visibility
  const obBuy = scanDirectionalHealthyOrderBlock(sl, 'BULLISH', smc.swingLow, smc.swingHigh, atr);
  const obSell = scanDirectionalHealthyOrderBlock(sl, 'BEARISH', smc.swingLow, smc.swingHigh, atr);

  const mergeObZones = (primary: MultiObZone[], secondary: MultiObZone[], cap = 4): MultiObZone[] => {
    const merged: MultiObZone[] = [...primary];
    for (const z of secondary) {
      const overlaps = merged.some(
        (k) =>
          Math.min(k.obHigh, z.obHigh) - Math.max(k.obLow, z.obLow) >
          Math.min(k.obHigh - k.obLow, z.obHigh - z.obLow) * 0.4
      );
      if (!overlaps) merged.push(z);
      if (merged.length >= cap) break;
    }
    return merged.slice(0, cap);
  };

  const multiObBuyBase = scanValidOrderBlocks(sl, 'BULLISH', atr, 96, 3, false);
  const multiObSellBase = scanValidOrderBlocks(sl, 'BEARISH', atr, 96, 3, false);
  const geneObBuy = scanGeneclashEnergyObs(sl, 'BULLISH', atr, 96, 3);
  const geneObSell = scanGeneclashEnergyObs(sl, 'BEARISH', atr, 96, 3);
  const multiObBuy = mergeObZones(multiObBuyBase, geneObBuy, 4);
  const multiObSell = mergeObZones(multiObSellBase, geneObSell, 4);

  const fvgBuy = scanUnmitigatedFvgs(sl, 'BULLISH', atr, 64, 3, 0.25);
  const fvgSell = scanUnmitigatedFvgs(sl, 'BEARISH', atr, 64, 3, 0.25);

  return {
    bias,
    pineBias,
    htfLabel: 'M15',
    isRanging,
    structureSignal,
    adx14: regime.adx14,
    efficiencyRatio: regime.efficiencyRatio,
    swingHigh: smc.swingHigh,
    swingLow: smc.swingLow,
    equilibrium: smc.equilibrium,
    protectedSwingPrice,
    atr,
    ema20,
    ema50,
    obBuy,
    obSell,
    multiObBuy,
    multiObSell,
    fvgBuy,
    fvgSell,
  };
}

/**
 * Evaluates current structure zones on M15+ charts (or short bar slices) for chart zone overlays.
 */
function evaluateM15StructureContext(
  barsSlice: readonly OHLCV[],
  tfLabel: string
): { context: M15StructureContext; structureSeries: SmcStructureSeries; refBars: OHLCV[] } {
  const sourceBars =
    tfLabel === 'M5' || tfLabel === 'M3' || tfLabel === 'M1'
      ? resampleBarsToHtf(barsSlice, 15 * 60_000)
      : barsSlice;
  const refBars = (sourceBars.length >= 28 ? sourceBars.slice(-280) : barsSlice.slice(-280)) as OHLCV[];
  const closes = refBars.map((b) => b.close);
  const m15Structure = buildSmcMarketStructure(refBars, {
    swingLen: 5,
    atrLen: 14,
    dispMult: 1.5,
    breakConfirm: 'Close',
  });
  const syntheticData: M15ResampledData = {
    m15Bars: refBars,
    m15Confluence: toConfluenceCandles(refBars),
    m15Ema20: computeEmaSeries(closes, 20),
    m15Ema50: computeEmaSeries(closes, 50),
    m15Atr: computeAtrSeries(refBars, 14),
    m15Structure,
    barToClosedM15Idx: new Int32Array(0),
  };
  return {
    context: evaluateM15StructureAtIndex(syntheticData, refBars.length - 1),
    structureSeries: m15Structure,
    refBars,
  };
}

/**
 * Detects zero-lookahead M5 Liquidity Sweep + Internal Market Structure Shift (MSS / CHoCH)
 * strictly using bars [idx - 12 .. idx].
 */
export function detectM5SweepAndMss(
  evalBars: readonly OHLCV[],
  idx: number,
  direction: 'BUY' | 'SELL'
): { sweptLiquidity: boolean; hasMss: boolean; swingAnchor: number } {
  const bar = evalBars[idx];
  const prevBar = evalBars[Math.max(0, idx - 1)];
  const prev2Bar = evalBars[Math.max(0, idx - 2)];
  const barRange = Math.max(1e-6, bar.high - bar.low);
  const bodySize = Math.abs(bar.close - bar.open);
  const closePos = (bar.close - bar.low) / barRange;

  const recentStart = Math.max(0, idx - 2);
  const priorStart = Math.max(0, idx - 10);
  const priorEnd = Math.max(priorStart, idx - 3);

  if (direction === 'BUY') {
    let recentLow = bar.low;
    for (let k = recentStart; k <= idx; k++) {
      if (evalBars[k].low < recentLow) recentLow = evalBars[k].low;
    }
    let priorSwingLow = Number.POSITIVE_INFINITY;
    for (let k = priorStart; k <= priorEnd; k++) {
      if (evalBars[k].low < priorSwingLow) priorSwingLow = evalBars[k].low;
    }
    const immediateSweep =
      Number.isFinite(priorSwingLow) && recentLow < priorSwingLow && bar.close > priorSwingLow;

    // Thomas SMC PRO 12-bar Liquidity Sweep Validity Window (strictly causal <= idx)
    let thomasRecentSweep = false;
    for (let j = Math.max(2, idx - 12); j <= idx && !thomasRecentSweep; j++) {
      let prevSwLow = Number.POSITIVE_INFINITY;
      const winStart = Math.max(0, j - 10);
      for (let w = winStart; w < j; w++) {
        if (evalBars[w].low < prevSwLow) prevSwLow = evalBars[w].low;
      }
      if (Number.isFinite(prevSwLow) && evalBars[j].low < prevSwLow && evalBars[j].close > prevSwLow) {
        thomasRecentSweep = true;
      }
    }
    const sweptLiquidity = immediateSweep || thomasRecentSweep;

    // Internal M5 micro-MSS / CHoCH: displacement close above immediate 2-bar pullback high
    const internalPullbackHigh = Math.max(prevBar.high, prev2Bar.high);
    const hasMss =
      bar.close > bar.open &&
      bar.close > internalPullbackHigh &&
      bodySize >= barRange * 0.38 &&
      closePos >= 0.66;

    return { sweptLiquidity, hasMss, swingAnchor: recentLow };
  }

  let recentHigh = bar.high;
  for (let k = recentStart; k <= idx; k++) {
    if (evalBars[k].high > recentHigh) recentHigh = evalBars[k].high;
  }
  let priorSwingHigh = -Number.POSITIVE_INFINITY;
  for (let k = priorStart; k <= priorEnd; k++) {
    if (evalBars[k].high > priorSwingHigh) priorSwingHigh = evalBars[k].high;
  }
  const immediateSweep =
    Number.isFinite(priorSwingHigh) && recentHigh > priorSwingHigh && bar.close < priorSwingHigh;

  // Thomas SMC PRO 12-bar Liquidity Sweep Validity Window (strictly causal <= idx)
  let thomasRecentSweep = false;
  for (let j = Math.max(2, idx - 12); j <= idx && !thomasRecentSweep; j++) {
    let prevSwHigh = -Number.POSITIVE_INFINITY;
    const winStart = Math.max(0, j - 10);
    for (let w = winStart; w < j; w++) {
      if (evalBars[w].high > prevSwHigh) prevSwHigh = evalBars[w].high;
    }
    if (Number.isFinite(prevSwHigh) && evalBars[j].high > prevSwHigh && evalBars[j].close < prevSwHigh) {
      thomasRecentSweep = true;
    }
  }
  const sweptLiquidity = immediateSweep || thomasRecentSweep;

  // Internal M5 micro-MSS / CHoCH: displacement close below immediate 2-bar pullback low
  const internalPullbackLow = Math.min(prevBar.low, prev2Bar.low);
  const hasMss =
    bar.close < bar.open &&
    bar.close < internalPullbackLow &&
    bodySize >= barRange * 0.38 &&
    closePos <= 0.34;

  return { sweptLiquidity, hasMss, swingAnchor: recentHigh };
}

/**
 * Prevents mid-OB stop loss placement (Screenshot 1 fix):
 * If the proposed SL lands strictly inside `[obLow, obHigh]` of a tapped or underlying OB,
 * shifts the SL safely behind the distal edge (`obLow - obEdgePad` / `obHigh + obEdgePad`)
 * so long as total risk stays within `maxRiskUsd`.
 */
function protectMidObStopLoss(
  entry: number,
  rawStop: number,
  isBuy: boolean,
  obs: readonly { obLow: number; obHigh: number }[],
  obEdgePadUsd: number,
  maxRiskUsd: number
): number {
  let bestStop = rawStop;
  const insideTolerance = obEdgePadUsd * 0.25;
  for (const ob of obs) {
    const low = Math.min(ob.obLow, ob.obHigh);
    const high = Math.max(ob.obLow, ob.obHigh);
    if (isBuy && bestStop > low - insideTolerance && bestStop <= high) {
      const candidateStop = low - obEdgePadUsd;
      if (entry - candidateStop <= maxRiskUsd && candidateStop < bestStop) {
        bestStop = candidateStop;
      }
    } else if (!isBuy && bestStop < high + insideTolerance && bestStop >= low) {
      const candidateStop = high + obEdgePadUsd;
      if (candidateStop - entry <= maxRiskUsd && candidateStop > bestStop) {
        bestStop = candidateStop;
      }
    }
  }
  return bestStop;
}

function isDeadRolloverSessionUtc(timeMs: number): boolean {
  const hour = new Date(timeMs).getUTCHours();
  // NY close / Sydney open rollover (21:00–23:59 UTC & 00:00–00:59 UTC = 04:00–07:59 WIB)
  return hour >= 21 || hour === 0;
}

function pickTargetPrice(
  sig: { tp1: number; tp2: number; tpMax: number },
  targetMode: VelaPositionTargetMode
): { price: number; label: string } {
  if (targetMode === 'TP1') return { price: sig.tp1, label: 'TP1' };
  if (targetMode === 'TP_MAX') return { price: sig.tpMax, label: 'TP Max' };
  return { price: sig.tp2, label: 'TP2' };
}

function computeWrBucket(
  signals: readonly VelaTrackedSignal[],
  methodFilter?: ActiveSignalMethod,
  tierFilter?: VelaTrackedSignal['tier']
): VelaWrStatsBucket {
  let totalDetected = 0;
  let filled = 0;
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let running = 0;
  let pending = 0;
  let expired = 0;
  let netR = 0;
  let netPips = 0;
  let netProfitUsdPerLot = 0;

  for (const s of signals) {
    if (methodFilter && s.method !== methodFilter) continue;
    if (tierFilter && s.tier !== tierFilter) continue;
    totalDetected += 1;
    if (s.status === 'PENDING') {
      pending += 1;
    } else if (s.status === 'EXPIRED' || s.status === 'INVALIDATED') {
      expired += 1;
    } else if (s.status === 'RUNNING') {
      filled += 1;
      running += 1;
    } else if (s.status === 'BREAKEVEN') {
      filled += 1;
      breakevens += 1;
    } else if (s.status === 'WIN') {
      filled += 1;
      wins += 1;
      netR += s.rMultiple ?? 2.0;
      netPips += s.pips ?? 0;
      netProfitUsdPerLot += s.profitUsdPerLot ?? 0;
    } else if (s.status === 'LOSS') {
      filled += 1;
      losses += 1;
      netR += s.rMultiple ?? -1.0;
      netPips += s.pips ?? 0;
      netProfitUsdPerLot += s.profitUsdPerLot ?? 0;
    }
  }

  const resolved = wins + losses;
  const winRatePct = resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : null;

  return {
    totalDetected,
    filled,
    wins,
    losses,
    breakevens,
    running,
    pending,
    expired,
    winRatePct,
    netR: Number(netR.toFixed(2)),
    netPips: Math.round(netPips),
    netProfitUsdPerLot: Number(netProfitUsdPerLot.toFixed(4)),
  };
}

function buildTierStatsGroup(signals: readonly VelaTrackedSignal[]): VelaTierStatsGroup {
  return {
    all: computeWrBucket(signals),
    aPlus: computeWrBucket(signals, undefined, 'A_PLUS'),
    bStandard: computeWrBucket(signals, undefined, 'B_STANDARD'),
    highRisk: computeWrBucket(signals, undefined, 'HIGH_RISK'),
  };
}

function loadLiveAppSignalRecords(): SmcStoredSignalRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(APP_OFFLINE_SIGNALS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SmcStoredSignalRecord[]) : [];
  } catch {
    return [];
  }
}

export function computeLiveAppWrStats(
  tradingMode?: TradingConfluenceMode
): VelaSmcSnrSnapshot['liveAppStats'] {
  const records = loadLiveAppSignalRecords();
  const mode = tradingMode ?? loadStoredTradingConfluenceMode();
  const scoped = records.filter((r) => r && r.tradingMode === mode);

  const toBucket = (methodFilter?: ActiveSignalMethod): VelaWrStatsBucket => {
    let totalDetected = 0;
    let filled = 0;
    let wins = 0;
    let losses = 0;
    let running = 0;
    let pending = 0;
    let netR = 0;
    let netPips = 0;
    let netProfitUsdPerLot = 0;

    for (const r of scoped) {
      const m: ActiveSignalMethod = r.strategyMethod === 'SNR' ? 'SNR' : 'SMC';
      if (methodFilter && m !== methodFilter) continue;
      totalDetected += 1;

      if (r.status === 'ACTIVE') {
        if (r.isTaken) {
          filled += 1;
          running += 1;
        } else {
          pending += 1;
        }
      } else if (r.status === 'HIT_SL') {
        filled += 1;
        losses += 1;
        netR -= 1;
        const p = r.resultPips ?? -Math.abs(r.slPips || 0);
        netPips += p;
        netProfitUsdPerLot += p * 10;
      } else if (r.status === 'HIT_TP1' || r.status === 'HIT_TP2' || r.status === 'HIT_TP_MAX') {
        filled += 1;
        wins += 1;
        const risk = Math.max(0.01, Math.abs(r.entryLimit - r.stopLoss));
        const reward =
          r.status === 'HIT_TP_MAX'
            ? Math.abs(r.tpMax - r.entryLimit)
            : r.status === 'HIT_TP2'
              ? Math.abs(r.tp2 - r.entryLimit)
              : Math.abs(r.tp1 - r.entryLimit);
        netR += reward / risk;
        const p = r.resultPips ?? Math.round(reward / 0.1);
        netPips += p;
        netProfitUsdPerLot += p * 10;
      }
    }

    const resolved = wins + losses;
    return {
      totalDetected,
      filled,
      wins,
      losses,
      breakevens: 0,
      running,
      pending,
      expired: 0,
      winRatePct: resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : null,
      netR: Number(netR.toFixed(2)),
      netPips: Math.round(netPips),
      netProfitUsdPerLot: Number(netProfitUsdPerLot.toFixed(4)),
    };
  };

  return {
    all: toBucket(),
    smc: toBucket('SMC'),
    snr: toBucket('SNR'),
  };
}

function computeLiveAppTierStats(tradingMode?: TradingConfluenceMode): VelaTierStatsGroup {
  const records = loadLiveAppSignalRecords();
  const mode = tradingMode ?? loadStoredTradingConfluenceMode();
  const scoped = records.filter((r) => r && r.tradingMode === mode && r.strategyMethod !== 'SNR');

  const toBucket = (tierFilter?: VelaTrackedSignal['tier']): VelaWrStatsBucket => {
    let totalDetected = 0;
    let filled = 0;
    let wins = 0;
    let losses = 0;
    let running = 0;
    let pending = 0;
    let netR = 0;
    let netPips = 0;
    let netProfitUsdPerLot = 0;

    for (const r of scoped) {
      if (tierFilter && r.tier !== tierFilter) continue;
      totalDetected += 1;
      if (r.status === 'ACTIVE') {
        if (r.isTaken) {
          filled += 1;
          running += 1;
        } else {
          pending += 1;
        }
      } else if (r.status === 'HIT_SL') {
        filled += 1;
        losses += 1;
        netR -= 1;
        const p = r.resultPips ?? -Math.abs(r.slPips || 0);
        netPips += p;
        netProfitUsdPerLot += p * 10;
      } else if (r.status === 'HIT_TP1' || r.status === 'HIT_TP2' || r.status === 'HIT_TP_MAX') {
        filled += 1;
        wins += 1;
        const risk = Math.max(0.01, Math.abs(r.entryLimit - r.stopLoss));
        const reward =
          r.status === 'HIT_TP_MAX'
            ? Math.abs(r.tpMax - r.entryLimit)
            : r.status === 'HIT_TP2'
              ? Math.abs(r.tp2 - r.entryLimit)
              : Math.abs(r.tp1 - r.entryLimit);
        netR += reward / risk;
        const p = r.resultPips ?? Math.round(reward / 0.1);
        netPips += p;
        netProfitUsdPerLot += p * 10;
      }
    }

    const resolved = wins + losses;
    return {
      totalDetected,
      filled,
      wins,
      losses,
      breakevens: 0,
      running,
      pending,
      expired: 0,
      winRatePct: resolved > 0 ? Number(((wins / resolved) * 100).toFixed(1)) : null,
      netR: Number(netR.toFixed(2)),
      netPips: Math.round(netPips),
      netProfitUsdPerLot: Number(netProfitUsdPerLot.toFixed(4)),
    };
  };

  return {
    all: toBucket(),
    aPlus: toBucket('A_PLUS'),
    bStandard: toBucket('B_STANDARD'),
    highRisk: toBucket('HIGH_RISK'),
  };
}

export interface RawCandidateSignal {
  id: string;
  origin: 'CHART_ENGINE' | 'LIVE_APP';
  method: ActiveSignalMethod;
  direction: 'BUY' | 'SELL';
  tier: 'A_PLUS' | 'B_STANDARD' | 'HIGH_RISK';
  label: string;
  sourceTfLabel: string;
  touchCount?: number;
  createdBarIndex: number;
  createdTimeMs: number;
  /** True for confirmation-close EA market entries (fills immediately on next bar open / close). */
  isConfirmationEntry?: boolean;
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tpMax: number;
  zoneLow: number;
  zoneHigh: number;
  zoneStartBarIndex: number;
  mt5OffsetAppliedUsd: number;
}

/**
 * Simulates a candidate signal strictly forward from `createdBarIndex + 1` to `bars.length - 1`.
 * - Strictly requires Hit Entry before counting as WIN, LOSS, or BREAKEVEN.
 * - Conservative same-candle rule: if 1 candle touches both SL & TP, counts as LOSS.
 * - Optional Auto-Breakeven: once price reaches +1R (`tp1`), SL locks at `entry`.
 * - Tracks live `filledReachPrice` so the chart renders TradingView-style bright filled progress.
 */
export function evaluateSignalLifecycleOnBars(
  cand: RawCandidateSignal,
  bars: readonly OHLCV[],
  targetMode: VelaPositionTargetMode,
  ticker: string,
  expiryBars: number,
  isDismissed: boolean,
  autoBreakevenAt1R: boolean = false
): VelaTrackedSignal {
  const { price: activeTarget, label: targetLabel } = pickTargetPrice(cand, targetMode);
  const risk = Math.max(1e-6, Math.abs(cand.entry - cand.stopLoss));
  const reward = Math.max(1e-6, Math.abs(activeTarget - cand.entry));
  const rr = Number((reward / risk).toFixed(2));
  const pipUnit = getPricePipUnit(ticker, cand.entry);
  const slPips = Math.round(risk / pipUnit);

  let status: VelaSignalLifecycleStatus = 'PENDING';
  let filledBarIndex: number | null = null;
  let filledTimeMs: number | null = null;
  let closedBarIndex: number | null = null;
  let closedTimeMs: number | null = null;
  let filledReachPrice: number | null = null;
  let rMultiple: number | null = null;
  let pips: number | null = null;
  let breakevenArmed = false;

  const isBuy = cand.direction === 'BUY';
  const startScan = cand.createdBarIndex + 1;

  for (let j = startScan; j < bars.length; j++) {
    const bar = bars[j];
    if (filledBarIndex === null) {
      if (cand.isConfirmationEntry) {
        // Confirmation candle closed at `createdBarIndex` -> EA executes immediately at bar[j] open
        filledBarIndex = j;
        filledTimeMs = bar.time;
        status = 'RUNNING';
        filledReachPrice = bar.close;

        // Immediately evaluate SL/TP on the fill bar conservatively
        const hitSlFillBar = isBuy ? bar.low <= cand.stopLoss : bar.high >= cand.stopLoss;
        const hitTpFillBar = isBuy ? bar.high >= activeTarget : bar.low <= activeTarget;
        if (hitSlFillBar) {
          status = 'LOSS';
          closedBarIndex = j;
          closedTimeMs = bar.time;
          filledReachPrice = cand.stopLoss;
          rMultiple = -1.0;
          pips = -slPips;
          break;
        }
        if (hitTpFillBar) {
          status = 'WIN';
          closedBarIndex = j;
          closedTimeMs = bar.time;
          filledReachPrice = activeTarget;
          rMultiple = rr;
          pips = Math.round(reward / pipUnit);
          break;
        }
        if (autoBreakevenAt1R && targetMode !== 'TP1') {
          const hit1R = isBuy ? bar.high >= cand.tp1 : bar.low <= cand.tp1;
          if (hit1R) breakevenArmed = true;
        }
        continue;
      }

      // Resting Limit Order: check expiry before fill
      if (cand.origin === 'CHART_ENGINE' && j - cand.createdBarIndex > expiryBars) {
        status = 'EXPIRED';
        closedBarIndex = j;
        closedTimeMs = bar.time;
        break;
      }

      const prevClose = j > 0 ? bars[j - 1].close : bar.open;
      const touchedEntry =
        (bar.low <= cand.entry && bar.high >= cand.entry) ||
        (isBuy && prevClose > cand.entry && bar.low <= cand.entry) ||
        (!isBuy && prevClose < cand.entry && bar.high >= cand.entry);

      if (touchedEntry) {
        filledBarIndex = j;
        filledTimeMs = bar.time;
        status = 'RUNNING';
        filledReachPrice = bar.close;

        const hitSlSameBar = isBuy ? bar.low <= cand.stopLoss : bar.high >= cand.stopLoss;
        if (hitSlSameBar) {
          status = 'LOSS';
          closedBarIndex = j;
          closedTimeMs = bar.time;
          filledReachPrice = cand.stopLoss;
          rMultiple = -1.0;
          pips = -slPips;
          break;
        }
        continue;
      }

      // If structure invalidated before entry (always anchored to canonical TP2 so switching TP1/TP2/TP Max
      // never changes whether a resting limit order filled or was missed)
      const hitSlBeforeFill = isBuy ? bar.low <= cand.stopLoss : bar.high >= cand.stopLoss;
      const ranAwayToTarget = isBuy ? bar.high >= cand.tp2 : bar.low <= cand.tp2;
      if (cand.origin === 'CHART_ENGINE' && (hitSlBeforeFill || ranAwayToTarget)) {
        status = 'INVALIDATED';
        closedBarIndex = j;
        closedTimeMs = bar.time;
        break;
      }
    } else {
      // Trade is active (FILLED): check active SL (or BE) and Target strictly chronologically
      const effectiveStop = breakevenArmed ? cand.entry : cand.stopLoss;
      const hitStop = isBuy ? bar.low <= effectiveStop : bar.high >= effectiveStop;
      const hitTp = isBuy ? bar.high >= activeTarget : bar.low <= activeTarget;

      // Conservative rule: if both hit in the same candle, stop takes precedence (never inflates WR)
      if (hitStop) {
        if (breakevenArmed) {
          status = 'BREAKEVEN';
          closedBarIndex = j;
          closedTimeMs = bar.time;
          filledReachPrice = cand.entry;
          rMultiple = 0;
          pips = 0;
        } else {
          status = 'LOSS';
          closedBarIndex = j;
          closedTimeMs = bar.time;
          filledReachPrice = cand.stopLoss;
          rMultiple = -1.0;
          pips = -slPips;
        }
        break;
      }

      if (hitTp) {
        status = 'WIN';
        closedBarIndex = j;
        closedTimeMs = bar.time;
        filledReachPrice = activeTarget;
        rMultiple = rr;
        pips = Math.round(reward / pipUnit);
        break;
      }

      // Arm Auto-Breakeven once +1R (TP1) has been reached cleanly
      if (autoBreakevenAt1R && !breakevenArmed && targetMode !== 'TP1') {
        const hit1R = isBuy ? bar.high >= cand.tp1 : bar.low <= cand.tp1;
        if (hit1R) {
          breakevenArmed = true;
        }
      }

      // Still running: live filled progress tracks close clamped between SL and Target
      if (isBuy) {
        filledReachPrice = Math.min(activeTarget, Math.max(cand.stopLoss, bar.close));
      } else {
        filledReachPrice = Math.max(activeTarget, Math.min(cand.stopLoss, bar.close));
      }
    }
  }

  const exitRefPrice =
    status === 'WIN' ? activeTarget : status === 'LOSS' ? cand.stopLoss : cand.entry;
  const dollarSpec = getPairDollarSpec(ticker, exitRefPrice);
  const profitUsdPerLot: number | null =
    status === 'BREAKEVEN'
      ? 0
      : status === 'WIN'
        ? Number(((reward / pipUnit) * dollarSpec.pipValuePerStdLotUsd).toFixed(4))
        : status === 'LOSS'
          ? -Number(((risk / pipUnit) * dollarSpec.pipValuePerStdLotUsd).toFixed(4))
          : null;

  return {
    id: cand.id,
    origin: cand.origin,
    method: cand.method,
    direction: cand.direction,
    tier: cand.tier,
    label: cand.label,
    sourceTfLabel: cand.sourceTfLabel,
    touchCount: cand.touchCount,
    createdBarIndex: cand.createdBarIndex,
    createdTimeMs: cand.createdTimeMs,
    filledBarIndex,
    filledTimeMs,
    closedBarIndex,
    closedTimeMs,
    entry: cand.entry,
    stopLoss: cand.stopLoss,
    tp1: cand.tp1,
    tp2: cand.tp2,
    tpMax: cand.tpMax,
    activeTarget,
    targetLabel,
    rr,
    slPips,
    zoneLow: cand.zoneLow,
    zoneHigh: cand.zoneHigh,
    zoneStartBarIndex: cand.zoneStartBarIndex,
    status,
    filledReachPrice,
    rMultiple,
    pips,
    profitUsdPerLot,
    mt5OffsetAppliedUsd: cand.mt5OffsetAppliedUsd,
    isDismissed,
  };
}

export interface VelaWalkForwardEvaluation {
  snapshot: VelaSmcSnrSnapshot;
  activeSmcZones: Array<{
    id: string;
    direction: 'BUY' | 'SELL';
    low: number;
    high: number;
    startBarIndex: number;
    label: string;
  }>;
  activeSnrZones: Array<{
    id: string;
    kind: 'SUPPORT' | 'RESISTANCE';
    low: number;
    high: number;
    startBarIndex: number;
    touchCount: number;
    label: string;
  }>;
  structureLine: {
    price: number;
    label: string;
    startBarIndex: number;
  } | null;
  structureBreakLines: SmcStructureBreakLine[];
  evaluatedStartTimeMs: number;
  evaluatedEndTimeMs: number;
}

/**
 * Pure, deterministic EA-Grade M5/M15 Scalping Walk-Forward Evaluator.
 * - Zero lookahead: at every bar `i`, ONLY `bars[0..i]` are inspected.
 * - Enforces HTF trend lock, 38..70 pip SL cap, confirmation-candle trigger,
 *   anti-spam active-trade guard, and post-SL cooldown.
 * - Supports viewport-anchored historical scanning so panning weeks/months back
 *   in 6-month history still detects and displays setups on those older days.
 */
export function evaluateVelaSmcSnrWalkForward(params: {
  bars: readonly OHLCV[];
  ticker: string;
  timeframe: string;
  isReplay: boolean;
  replayAnchorTimeMs: number | null;
  settings: VelaSmcSnrSettings;
  dismissedIds: ReadonlySet<string>;
  viewportRange?: { from: number; to: number } | null;
  appStrategyModeOverride?: SignalStrategyMode;
  appTradingModeOverride?: TradingConfluenceMode;
  appMt5OffsetOverride?: number;
  liveAppRecordsOverride?: SmcStoredSignalRecord[];
}): VelaWalkForwardEvaluation {
  const {
    bars,
    ticker,
    timeframe,
    isReplay,
    replayAnchorTimeMs,
    settings,
    dismissedIds,
    viewportRange,
  } = params;

  const cleanTicker = normalizeVelaTickerKey(ticker);
  const tfLabel = formatTimeframeShortLabel(timeframe);
  const scalpingTf = isScalpingTimeframe(timeframe);
  const samplePrice = bars[bars.length - 1]?.close;
  if (typeof samplePrice === 'number' && Number.isFinite(samplePrice) && samplePrice > 0) {
    spotPricesByTicker.set(cleanTicker, samplePrice);
  }
  const pairProfile = getPairScalpingProfile(cleanTicker, samplePrice);
  const pairDollarSpec = getPairDollarSpec(cleanTicker, samplePrice);
  const decimals = pairProfile.decimals;
  const roundP = (v: number) => Number(v.toFixed(decimals));
  const pipUnit = pairProfile.pipUnit;

  const appTradingMode = params.appTradingModeOverride ?? loadStoredTradingConfluenceMode();
  const mt5OffsetUsd = params.appMt5OffsetOverride ?? loadStoredMt5PriceOffset();

  // Pure SMC indicator mode
  const effectiveStrategyMode: SignalStrategyMode | 'BOTH' = 'SMC';

  const emptyBucket = computeWrBucket([]);
  const emptyTierStats: VelaTierStatsGroup = {
    all: emptyBucket,
    aPlus: emptyBucket,
    bStandard: emptyBucket,
    highRisk: emptyBucket,
  };
  const isGoldXau = cleanTicker === 'XAUUSD';
  const liveAppStats = isGoldXau
    ? computeLiveAppWrStats(appTradingMode)
    : { all: emptyBucket, smc: emptyBucket, snr: emptyBucket };
  const liveAppTierStats = isGoldXau ? computeLiveAppTierStats(appTradingMode) : emptyTierStats;

  if (bars.length < 45) {
    return {
      snapshot: {
        ticker: cleanTicker,
        timeframe,
        isScalpingTf: scalpingTf,
        htfTrendBias: 'FLAT',
        htfLabel: 'M15',
        barCount: bars.length,
        lastBarTimeMs: bars.length > 0 ? bars[bars.length - 1].time : null,
        lastPrice: typeof samplePrice === 'number' && Number.isFinite(samplePrice) ? samplePrice : null,
        pipValuePerStdLotUsd: pairDollarSpec.pipValuePerStdLotUsd,
        isReplay,
        replayAnchorTimeMs,
        replayWrMode: settings.replayWrMode,
        activeRegime: 'TRANSITION',
        activeMethod: 'SMC',
        effectiveStrategyMode,
        adx14: 0,
        efficiencyRatio: 0,
        signals: [],
        dismissedCount: 0,
        engineStats: { all: emptyBucket, smc: emptyBucket, snr: emptyBucket },
        filteredStats: { all: emptyBucket, smc: emptyBucket, snr: emptyBucket },
        liveAppStats,
        tierStats: emptyTierStats,
        filteredTierStats: emptyTierStats,
        liveAppTierStats,
        updatedAt: Date.now(),
      },
      activeSmcZones: [],
      activeSnrZones: [],
      structureLine: null,
      structureBreakLines: [],
      evaluatedStartTimeMs: bars.length > 0 ? bars[0].time : 0,
      evaluatedEndTimeMs: bars.length > 0 ? bars[bars.length - 1].time : 0,
    };
  }

  // Full-array M5 EMA/ATR & incremental M15 precomputation (O(N), <3ms):
  // guarantees indicator values at any bar index `g` are 100% invariant to `offsetIndex` / viewport panning!
  const fullCloses = bars.map((b) => b.close);
  const ema20Arr = computeEmaSeries(fullCloses, 20);
  const ema50Arr = computeEmaSeries(fullCloses, 50);
  const ema200Arr = computeEmaSeries(fullCloses, 200);
  const atrArr = computeAtrSeries(bars, 14);

  // Anchor evaluation window to a fixed UTC day boundary so incoming 5m bars never drift `offsetIndex` every 5m.
  const MAX_EVAL_BARS = 5000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const snapIndexToUtcDayBoundary = (rawIdx: number): number => {
    if (rawIdx <= 0) return 0;
    const dayStartMs = Math.floor(bars[rawIdx].time / DAY_MS) * DAY_MS;
    let snapped = rawIdx;
    while (snapped > 0 && bars[snapped - 1].time >= dayStartMs) {
      snapped -= 1;
    }
    return snapped;
  };

  let offsetIndex = snapIndexToUtcDayBoundary(Math.max(0, bars.length - MAX_EVAL_BARS));
  let evalEndExclusive = bars.length;

  if (
    viewportRange &&
    Number.isFinite(viewportRange.from) &&
    Number.isFinite(viewportRange.to) &&
    bars.length > MAX_EVAL_BARS &&
    viewportRange.from < bars[offsetIndex].time
  ) {
    let vpStartIdx = 0;
    for (let k = 0; k < bars.length; k++) {
      if (bars[k].time >= viewportRange.from) {
        vpStartIdx = k;
        break;
      }
    }
    let vpEndIdx = bars.length - 1;
    for (let k = vpStartIdx; k < bars.length; k++) {
      if (bars[k].time > viewportRange.to) {
        vpEndIdx = Math.max(vpStartIdx, k - 1);
        break;
      }
    }
    offsetIndex = snapIndexToUtcDayBoundary(Math.max(0, vpStartIdx - 600));
    evalEndExclusive = Math.min(
      bars.length,
      Math.max(vpEndIdx + 400, offsetIndex + MAX_EVAL_BARS)
    );
    if (evalEndExclusive - offsetIndex > MAX_EVAL_BARS) {
      evalEndExclusive = Math.min(bars.length, offsetIndex + MAX_EVAL_BARS);
    }
  }

  const evaluatedStartTimeMs = bars[offsetIndex].time;
  const evaluatedEndTimeMs = bars[Math.max(offsetIndex, evalEndExclusive - 1)].time;

  // Per-pair M5 Scalping SL envelope scaled via user's universal SL ratio (slider 40..90 -> 57%..129% of pair baseline)
  const { minSlPips, canonicalMaxSlPips, requestedMaxSlPips } = resolvePairSlLimits(
    pairProfile,
    settings.maxSlPips
  );
  const minSlUsd = minSlPips * pipUnit;
  const canonicalMaxSlUsd = canonicalMaxSlPips * pipUnit;

  // Minimum active volatility floor tuned per pair
  const minHealthyAtrUsd = pairProfile.minHealthyAtrUsd;

  // Only block truly abnormal news flash-crash storms proportional to each pair's SL ceiling
  const maxStormAtrUsd =
    Math.max(pairProfile.defaultMaxSlPips, canonicalMaxSlPips) * pipUnit * 1.15;

  const minLookback = 55;
  const limitExpiryBars = 8; // 8 M5 bars (= 40m) expiry for A+ OTE / SNR 50% retest limit entries
  const postSlCooldownBars = 4; // ~20m scalping cooldown on M5 after SL
  const postWinCooldownBars = 1;

  // STAGE 1: Canonical M15 Structure -> M5 Execution Setup Detection
  // 100% invariant to defaultTarget (TP1/TP2/TP Max), Auto-BE toggle, visual settings, and strategy display filter!
  const canonicalCandidates: RawCandidateSignal[] = [];

  // Stateful canonical EA position tracker (strictly sequential — zero lookahead, zero spam stacking!)
  let activeTradeUntilBar = -1;
  const cooldownUntilBySide: Record<'BUY' | 'SELL', number> = { BUY: -1, SELL: -1 };

  // In Live mode, detect new setups ONLY on strictly CLOSED M5 candles (prevents mid-candle repaint/flicker).
  // In Replay mode, the rightmost bar is already a closed historical candle.
  const detectionEndExclusive = isReplay
    ? evalEndExclusive
    : Math.max(offsetIndex, evalEndExclusive - 1);

  // Execution signals & position boxes are strictly generated on M5 ONLY (M15+ displays M15 structure zones only)
  let sharedM15Data: M15ResampledData | null = null;
  const m15Cache = new Map<number, M15StructureContext>();
  const getSharedM15Context = (m15Data: M15ResampledData, m15Idx: number): M15StructureContext => {
    let ctx = m15Cache.get(m15Idx);
    if (!ctx) {
      ctx = evaluateM15StructureAtIndex(m15Data, m15Idx);
      m15Cache.set(m15Idx, ctx);
    }
    return ctx;
  };

  if (scalpingTf) {
    const m15Data = buildIncrementalM15Data(bars);
    sharedM15Data = m15Data;

    const m5ConfluenceAll = toConfluenceCandles(bars);
    const startGlobalIdx = Math.max(offsetIndex + minLookback, minLookback);

    for (let globalIdx = startGlobalIdx; globalIdx < detectionEndExclusive; globalIdx++) {
      // Skip while an earlier canonical M5 position is still actively running (EA anti-spam rule)
      if (globalIdx <= activeTradeUntilBar) continue;

      const closedM15Idx = m15Data.barToClosedM15Idx[globalIdx];
      if (closedM15Idx < 16) continue;

      const bar = bars[globalIdx];
      const prevBar = bars[globalIdx - 1];
      const prev2Bar = bars[globalIdx - 2];

      // Skip FX/Metals rollover spread spike unconditionally; 24x7 crypto pairs trade continuously
      if (!pairProfile.is24x7 && settings.filterDeadSession && isDeadRolloverSessionUtc(bar.time)) {
        continue;
      }
      const utcHour = new Date(bar.time).getUTCHours();
      const isAsiaHours =
        !pairProfile.is24x7 && settings.filterDeadSession && utcHour >= 1 && utcHour <= 6;

      const atr = atrArr[globalIdx];
      if (atr < minHealthyAtrUsd || atr > maxStormAtrUsd) continue;

      const barRange = Math.max(1e-8, bar.high - bar.low);
      if (barRange > canonicalMaxSlUsd * 1.1 || barRange > atr * 2.2) continue;

      const upperWick = bar.high - Math.max(bar.open, bar.close);
      const lowerWick = Math.min(bar.open, bar.close) - bar.low;
      const isBullClose = bar.close > bar.open;
      const isBearClose = bar.close < bar.open;
      const closePosInBar = (bar.close - bar.low) / barRange;

      const ema20 = ema20Arr[globalIdx];
      const ema50 = ema50Arr[globalIdx];
      const ema200 = ema200Arr[globalIdx];

      const m15 = getSharedM15Context(m15Data, closedM15Idx);
      const m15IsTrending = m15.bias !== 'FLAT' && m15.adx14 >= 18;
      const m15PineAlignedWithM5 =
        m15.pineBias !== 'FLAT' &&
        (m15.pineBias === 'BULLISH' ? ema20 > ema50 : ema20 < ema50);
      if (
        isAsiaHours &&
        ((!m15IsTrending && !m15PineAlignedWithM5) || atr < minHealthyAtrUsd * 1.45)
      ) {
        continue;
      }

      const candidateDirs: Array<'BUY' | 'SELL'> = m15IsTrending
        ? [m15.bias === 'BULLISH' ? 'BUY' : 'SELL']
        : ema20 > ema50
          ? ['BUY']
          : ema20 < ema50
            ? ['SELL']
            : [];

      const minLow3 = Math.min(bar.low, prevBar.low, prev2Bar.low);
      const maxHigh3 = Math.max(bar.high, prevBar.high, prev2Bar.high);
      let m5SubCache: ConfluenceCandle[] | null = null;
      const getM5Sub = (): ConfluenceCandle[] => {
        if (!m5SubCache) {
          m5SubCache = m5ConfluenceAll.slice(Math.max(0, globalIdx - 48), globalIdx + 1);
        }
        return m5SubCache;
      };

      let chosenCandidate: RawCandidateSignal | null = null;

      for (const dir of candidateDirs) {
        if (chosenCandidate || globalIdx < cooldownUntilBySide[dir]) continue;
        const isBuy = dir === 'BUY';

        // M5 macro alignment: allow M15 Pine BOS/CHoCH/MSS + M5 EMA20>EMA50 momentum to bypass slow EMA200 lag on V-reversals
        const pineM15Confluence =
          m15.pineBias === (isBuy ? 'BULLISH' : 'BEARISH') &&
          (isBuy ? ema20 > ema50 && bar.close > ema20 : ema20 < ema50 && bar.close < ema20);
        const m5MacroAligned =
          pineM15Confluence ||
          (isBuy ? ema50 >= ema200 - atr * 0.3 : ema50 <= ema200 + atr * 0.3);
        if (!m5MacroAligned) continue;

        const hasCleanRejection = isBuy
          ? isBullClose &&
            closePosInBar >= 0.65 &&
            (lowerWick >= barRange * 0.28 || bar.close > prevBar.high)
          : isBearClose &&
            closePosInBar <= 0.35 &&
            (upperWick >= barRange * 0.28 || bar.close < prevBar.low);
        const m5Shift = detectM5SweepAndMss(bars, globalIdx, dir);
        if (!m5Shift.hasMss && !hasCleanRejection) continue;

        // 1. Check Primary Healthy M15 OB
        const m15Ob = isBuy ? m15.obBuy : m15.obSell;
        const m15ObValid = Boolean(
          m15Ob && m15Ob.detected && Number.isFinite(m15Ob.obLow) && Number.isFinite(m15Ob.obHigh)
        );
        const m15ObLow = m15ObValid ? Math.min(m15Ob!.obLow, m15Ob!.obHigh) : 0;
        const m15ObHigh = m15ObValid ? Math.max(m15Ob!.obLow, m15Ob!.obHigh) : 0;

        const tappedPrimaryOb = m15ObValid
          ? isBuy
            ? minLow3 <= m15ObHigh + atr * 0.35 && bar.close >= m15ObLow - atr * 0.2
            : maxHigh3 >= m15ObLow - atr * 0.35 && bar.close <= m15ObHigh + atr * 0.2
          : false;

        // 2. Check Valid / Respected Multi-OB M15 (handles non-FVG & wick-tested OBs)
        let matchedMultiM15Ob: MultiObZone | null = null;
        if (!tappedPrimaryOb) {
          const multiList = isBuy ? m15.multiObBuy : m15.multiObSell;
          for (const z of multiList) {
            const tapped = isBuy
              ? minLow3 <= z.obHigh + atr * 0.25 && bar.close >= z.obLow - atr * 0.15
              : maxHigh3 >= z.obLow - atr * 0.25 && bar.close <= z.obHigh + atr * 0.15;
            if (tapped) {
              matchedMultiM15Ob = z;
              break;
            }
          }
        }

        // 3. Check Unmitigated M15 FVG
        let matchedM15Fvg: FvgZone | null = null;
        if (!tappedPrimaryOb && !matchedMultiM15Ob) {
          const fvgList = isBuy ? m15.fvgBuy : m15.fvgSell;
          for (const f of fvgList) {
            const tapped = isBuy
              ? minLow3 <= f.fvgHigh + atr * 0.18 && bar.close >= f.fvgLow - atr * 0.15
              : maxHigh3 >= f.fvgLow - atr * 0.18 && bar.close <= f.fvgHigh + atr * 0.15;
            if (tapped) {
              matchedM15Fvg = f;
              break;
            }
          }
        }

        // 4. Check Strict M5 OB+FVG and M5 FVG when no M15 POI was tapped
        let matchedM5Ob: MultiObZone | null = null;
        let matchedM5Fvg: FvgZone | null = null;
        if (!tappedPrimaryOb && !matchedMultiM15Ob && !matchedM15Fvg) {
          const sub = getM5Sub();
          const m5Obs = scanValidOrderBlocks(
            sub,
            isBuy ? 'BULLISH' : 'BEARISH',
            atr,
            48,
            3,
            true
          );
          for (const z of m5Obs) {
            const tapped = isBuy
              ? minLow3 <= z.obHigh + atr * 0.15 && bar.close >= z.obLow - atr * 0.15
              : maxHigh3 >= z.obLow - atr * 0.15 && bar.close <= z.obHigh + atr * 0.15;
            if (tapped) {
              matchedM5Ob = z;
              break;
            }
          }
          if (!matchedM5Ob) {
            const m5Fvgs = scanUnmitigatedFvgs(
              sub,
              isBuy ? 'BULLISH' : 'BEARISH',
              atr,
              40,
              3,
              0.35
            );
            for (const f of m5Fvgs) {
              const tapped = isBuy
                ? minLow3 <= f.fvgHigh + atr * 0.12 && bar.close >= f.fvgLow - atr * 0.12
                : maxHigh3 >= f.fvgLow - atr * 0.12 && bar.close <= f.fvgHigh + atr * 0.12;
              if (tapped) {
                matchedM5Fvg = f;
                break;
              }
            }
          }
        }

        const m5TrendAlign = isBuy ? ema20 > ema50 : ema20 < ema50;
        let tier: 'A_PLUS' | 'B_STANDARD' | 'HIGH_RISK' | null = null;
        let poiTag = '';
        let zoneLow = bar.low;
        let zoneHigh = bar.high;
        let zoneStartBarIndex = Math.max(0, globalIdx - 14);

        const resolveM5ZoneBar = (sec: number) => {
          const ms = sec * 1000;
          const floor = Math.max(0, globalIdx - 48);
          for (let k = globalIdx; k >= floor; k--) {
            if (bars[k].time <= ms) return k;
          }
          return Math.max(0, globalIdx - 12);
        };

        if (m15IsTrending) {
          if (tappedPrimaryOb && m5Shift.hasMss) {
            tier = 'A_PLUS';
            poiTag = m15Ob?.hasFvgAfter ? 'OB+FVG M15' : 'OB M15';
            zoneLow = m15ObLow;
            zoneHigh = m15ObHigh;
          } else if (tappedPrimaryOb && hasCleanRejection) {
            tier = 'B_STANDARD';
            poiTag = m15Ob?.hasFvgAfter ? 'OB+FVG M15' : 'OB M15';
            zoneLow = m15ObLow;
            zoneHigh = m15ObHigh;
          } else if (matchedMultiM15Ob && m5Shift.hasMss) {
            tier = 'B_STANDARD';
            poiTag = matchedMultiM15Ob.hasFvgAfter ? 'OB+FVG M15' : 'OB Valid M15';
            zoneLow = matchedMultiM15Ob.obLow;
            zoneHigh = matchedMultiM15Ob.obHigh;
          } else if (matchedM15Fvg && m5Shift.hasMss && m5Shift.sweptLiquidity) {
            tier = 'B_STANDARD';
            poiTag = 'FVG M15';
            zoneLow = matchedM15Fvg.fvgLow;
            zoneHigh = matchedM15Fvg.fvgHigh;
          } else if (matchedM5Ob && m5Shift.hasMss && m5TrendAlign) {
            tier = 'HIGH_RISK';
            poiTag = 'OB+FVG M5';
            zoneLow = matchedM5Ob.obLow;
            zoneHigh = matchedM5Ob.obHigh;
            zoneStartBarIndex = resolveM5ZoneBar(matchedM5Ob.candleTime);
          } else if (matchedM5Fvg && m5Shift.hasMss && m5TrendAlign) {
            tier = 'HIGH_RISK';
            poiTag = 'FVG M5';
            zoneLow = matchedM5Fvg.fvgLow;
            zoneHigh = matchedM5Fvg.fvgHigh;
            zoneStartBarIndex = resolveM5ZoneBar(matchedM5Fvg.candleTime);
          }
        } else {
          // M15 Consolidating / FLAT -> internal M5 trend SMC classified strictly as HIGH_RISK
          if ((tappedPrimaryOb || matchedMultiM15Ob || matchedM15Fvg) && m5Shift.hasMss) {
            tier = 'HIGH_RISK';
            if (tappedPrimaryOb) {
              poiTag = m15Ob?.hasFvgAfter ? 'OB+FVG M15' : 'OB M15';
              zoneLow = m15ObLow;
              zoneHigh = m15ObHigh;
            } else if (matchedMultiM15Ob) {
              poiTag = matchedMultiM15Ob.hasFvgAfter ? 'OB+FVG M15' : 'OB Valid M15';
              zoneLow = matchedMultiM15Ob.obLow;
              zoneHigh = matchedMultiM15Ob.obHigh;
            } else if (matchedM15Fvg) {
              poiTag = 'FVG M15';
              zoneLow = matchedM15Fvg.fvgLow;
              zoneHigh = matchedM15Fvg.fvgHigh;
            }
          } else if (matchedM5Ob && m5Shift.hasMss) {
            tier = 'HIGH_RISK';
            poiTag = 'OB+FVG M5';
            zoneLow = matchedM5Ob.obLow;
            zoneHigh = matchedM5Ob.obHigh;
            zoneStartBarIndex = resolveM5ZoneBar(matchedM5Ob.candleTime);
          } else if (matchedM5Fvg && m5Shift.hasMss) {
            tier = 'HIGH_RISK';
            poiTag = 'FVG M5';
            zoneLow = matchedM5Fvg.fvgLow;
            zoneHigh = matchedM5Fvg.fvgHigh;
            zoneStartBarIndex = resolveM5ZoneBar(matchedM5Fvg.candleTime);
          }
        }

        if (!tier) continue;

        const entry = roundP(tier === 'A_PLUS' ? (bar.open + bar.close) / 2 : bar.close);
        const stopAnchor = isBuy ? minLow3 : maxHigh3;
        const buffer = Math.max(
          pipUnit * pairProfile.bufferMinPips,
          Math.min(atr * 0.25, pipUnit * pairProfile.bufferMaxPips)
        );
        const rawRisk = Math.abs(entry - (isBuy ? stopAnchor - buffer : stopAnchor + buffer));

        if (rawRisk > canonicalMaxSlUsd) continue;

        const initRisk = Math.min(canonicalMaxSlUsd, Math.max(minSlUsd, rawRisk));
        const initStop = isBuy ? entry - initRisk : entry + initRisk;
        const obGuards: Array<{ obLow: number; obHigh: number }> = [
          ...(m15ObValid ? [{ obLow: m15ObLow, obHigh: m15ObHigh }] : []),
          ...(isBuy ? m15.multiObBuy : m15.multiObSell),
        ];
        const protectedStop = protectMidObStopLoss(
          entry,
          initStop,
          isBuy,
          obGuards,
          pipUnit * pairProfile.obEdgePadPips,
          canonicalMaxSlUsd
        );
        const finalRisk = Math.min(
          canonicalMaxSlUsd,
          Math.max(minSlUsd, Math.abs(entry - protectedStop))
        );
        const stopLoss = roundP(isBuy ? entry - finalRisk : entry + finalRisk);
        const tp1 = roundP(isBuy ? entry + finalRisk * 1.0 : entry - finalRisk * 1.0);
        const tp2 = roundP(isBuy ? entry + finalRisk * 2.0 : entry - finalRisk * 2.0);
        const tpMax = roundP(isBuy ? entry + finalRisk * 3.0 : entry - finalRisk * 3.0);

        const structTag = m15.structureSignal === 'RANGE' ? 'M15' : `M15 ${m15.structureSignal}`;
        const label =
          tier === 'A_PLUS'
            ? `A+ ${poiTag} MSS · ${structTag}`
            : tier === 'B_STANDARD'
              ? `B ${poiTag} · ${structTag}`
              : poiTag.includes('M5')
                ? `HR ${poiTag} · M5`
                : `HR ${poiTag} · ${structTag}`;

        chosenCandidate = {
          id: `ea_smc_${dir}_${bar.time}_${entry}`,
          origin: 'CHART_ENGINE',
          method: 'SMC',
          direction: dir,
          tier,
          label,
          sourceTfLabel: 'M5',
          createdBarIndex: globalIdx,
          createdTimeMs: bar.time,
          isConfirmationEntry: tier !== 'A_PLUS',
          entry,
          stopLoss,
          tp1,
          tp2,
          tpMax,
          zoneLow: roundP(Math.min(zoneLow, zoneHigh)),
          zoneHigh: roundP(Math.max(zoneLow, zoneHigh)),
          zoneStartBarIndex,
          mt5OffsetAppliedUsd: 0,
        };
      }

      if (chosenCandidate) {
        // Canonical sequential lock ALWAYS uses TP2 + Auto-BE=true so toggling TP1/TP2/TP Max, Auto-BE,
        // or Tier visibility filters NEVER shifts or replaces which setups were detected on the chart!
        const canonicalLock = evaluateSignalLifecycleOnBars(
          chosenCandidate,
          bars,
          'TP2',
          cleanTicker,
          limitExpiryBars,
          false,
          true
        );

        canonicalCandidates.push(chosenCandidate);

        if (
          canonicalLock.status === 'WIN' ||
          canonicalLock.status === 'LOSS' ||
          canonicalLock.status === 'BREAKEVEN'
        ) {
          activeTradeUntilBar = canonicalLock.closedBarIndex ?? globalIdx;
          if (canonicalLock.status === 'LOSS') {
            cooldownUntilBySide[canonicalLock.direction] = activeTradeUntilBar + postSlCooldownBars;
          } else {
            cooldownUntilBySide[canonicalLock.direction] = activeTradeUntilBar + postWinCooldownBars;
          }
        } else if (canonicalLock.status === 'RUNNING' || canonicalLock.status === 'PENDING') {
          activeTradeUntilBar = bars.length;
        }
      }
    }
  }

  // STAGE 2: Pure Target / Auto-BE / Tier-Visibility / SL-Cap Projection
  // Never invents or drifts setups — strictly scores and filters the canonical setups detected in Stage 1.
  const evaluatedChartSignals: VelaTrackedSignal[] = [];
  for (const cand of canonicalCandidates) {
    if (cand.tier === 'A_PLUS' && !settings.showTierAPlus) continue;
    if (cand.tier === 'B_STANDARD' && !settings.showTierB) continue;
    if (cand.tier === 'HIGH_RISK' && !settings.showTierHighRisk) continue;

    const tracked = evaluateSignalLifecycleOnBars(
      cand,
      bars,
      settings.defaultTarget,
      cleanTicker,
      limitExpiryBars,
      dismissedIds.has(cand.id),
      settings.autoBreakevenAt1R
    );

    if (tracked.slPips > requestedMaxSlPips) continue;
    evaluatedChartSignals.push(tracked);
  }

  // 3. Overlay Live App Signals ONLY on M5 chart (M15+ displays pure structure zones only)
  const liveAppEvaluated: VelaTrackedSignal[] = [];
  if (!isReplay && scalpingTf && settings.showLiveAppSignals && cleanTicker === 'XAUUSD') {
    const appRecords = params.liveAppRecordsOverride ?? loadLiveAppSignalRecords();
    const activeLiveRecords = appRecords.filter(
      (r) =>
        r &&
        r.tradingMode === appTradingMode &&
        r.status === 'ACTIVE' &&
        r.strategyMethod !== 'SNR' &&
        (r.batchStatus === 'ON_GOING' || r.isTaken)
    );

    const lastBarIdx = bars.length - 1;
    for (const rec of activeLiveRecords) {
      if (rec.tier === 'A_PLUS' && !settings.showTierAPlus) continue;
      if (rec.tier === 'B_STANDARD' && !settings.showTierB) continue;
      if (rec.tier === 'HIGH_RISK' && !settings.showTierHighRisk) continue;

      const createdMs = new Date(rec.createdAtIso).getTime();
      let createdIdx = Math.max(0, lastBarIdx - 12);
      if (Number.isFinite(createdMs)) {
        for (let b = bars.length - 1; b >= Math.max(0, bars.length - 400); b--) {
          if (bars[b].time <= createdMs) {
            createdIdx = b;
            break;
          }
        }
      }

      const rawEntry = roundP(rec.entryLimit - mt5OffsetUsd);
      const rawSl = roundP(rec.stopLoss - mt5OffsetUsd);
      const rawTp1 = roundP(rec.tp1 - mt5OffsetUsd);
      const rawTp2 = roundP(rec.tp2 - mt5OffsetUsd);
      const rawTpMax = roundP(rec.tpMax - mt5OffsetUsd);
      const rawZoneLow = roundP(
        (rec.entryZoneLow !== undefined ? rec.entryZoneLow : Math.min(rec.entryLimit, rec.stopLoss)) -
          mt5OffsetUsd
      );
      const rawZoneHigh = roundP(
        (rec.entryZoneHigh !== undefined
          ? rec.entryZoneHigh
          : Math.max(rec.entryLimit, rec.entryLimit + 1.2)) - mt5OffsetUsd
      );

      const tierTag =
        rec.tier === 'A_PLUS' ? 'A+' : rec.tier === 'B_STANDARD' ? 'B' : 'HR';

      const appCand: RawCandidateSignal = {
        id: `app_${rec.uid}`,
        origin: 'LIVE_APP',
        method: 'SMC',
        direction: rec.direction,
        tier: rec.tier,
        label: `APP ${tierTag} SMC${rec.sourceTf ? ` ${rec.sourceTf}` : ''}`,
        sourceTfLabel: rec.sourceTf || tfLabel,
        touchCount: rec.touchCount,
        createdBarIndex: createdIdx,
        createdTimeMs: Number.isFinite(createdMs) ? createdMs : bars[createdIdx].time,
        isConfirmationEntry: false,
        entry: rawEntry,
        stopLoss: rawSl,
        tp1: rawTp1,
        tp2: rawTp2,
        tpMax: rawTpMax,
        zoneLow: Math.min(rawZoneLow, rawZoneHigh),
        zoneHigh: Math.max(rawZoneLow, rawZoneHigh),
        zoneStartBarIndex: Math.max(0, createdIdx - 16),
        mt5OffsetAppliedUsd: mt5OffsetUsd,
      };

      liveAppEvaluated.push(
        evaluateSignalLifecycleOnBars(
          appCand,
          bars,
          settings.defaultTarget,
          cleanTicker,
          18,
          dismissedIds.has(appCand.id),
          settings.autoBreakevenAt1R
        )
      );
    }
  }

  const evaluatedAll: VelaTrackedSignal[] = [...evaluatedChartSignals, ...liveAppEvaluated];

  const relevantSignals = evaluatedAll.filter(
    (s) =>
      s.origin === 'LIVE_APP' ||
      s.status === 'PENDING' ||
      s.status === 'RUNNING' ||
      s.status === 'WIN' ||
      s.status === 'LOSS' ||
      s.status === 'BREAKEVEN'
  );

  // Compute current live M15 Structure Map + active M15 OB/FVG & M5 OB+FVG/FVG zones
  const lastGlobalIdx = bars.length - 1;
  let latestM15: M15StructureContext;
  const structureBreakLines: SmcStructureBreakLine[] = [];

  if (sharedM15Data && sharedM15Data.m15Bars.length >= 2) {
    const latestOverlayM15Idx = sharedM15Data.m15Bars.length - 1;
    const latestClosedM15Idx = isReplay
      ? latestOverlayM15Idx
      : Math.max(0, sharedM15Data.barToClosedM15Idx[lastGlobalIdx]);
    // Evaluate live zone overlays using the trailing M15 bar as the forming bar so
    // `scanDirectionalHealthyOrderBlock` (which skips `length - 1`) validates all closed M15 bars,
    // while keeping Pine structureSignal & break lines strictly anchored to closed M15 breaks!
    latestM15 = getSharedM15Context(sharedM15Data, latestOverlayM15Idx);
    const closedCtx = getSharedM15Context(sharedM15Data, latestClosedM15Idx);
    latestM15 = {
      ...latestM15,
      structureSignal: closedCtx.structureSignal,
      protectedSwingPrice: closedCtx.protectedSwingPrice ?? latestM15.protectedSwingPrice,
    };

    const eligibleEvents = sharedM15Data.m15Structure.events.filter(
      (ev) =>
        ev.breakBar <= latestClosedM15Idx &&
        ev.breakTimeMs >= evaluatedStartTimeMs &&
        ev.breakTimeMs <= evaluatedEndTimeMs
    );
    const tailEvents = eligibleEvents.slice(-40);
    for (const ev of tailEvents) {
      const startIdx =
        ev.pivotTimeMs <= bars[0].time ? 0 : findBarIndexAtOrAfter(bars, ev.pivotTimeMs);
      const endIdx = Math.max(
        startIdx,
        findBarIndexAtOrBefore(bars, ev.breakTimeMs + 10 * 60_000)
      );
      structureBreakLines.push({
        id: `m15_${ev.type}_${ev.direction}_${ev.breakBar}`,
        direction: ev.direction === 'BULLISH' ? 'BUY' : 'SELL',
        type: ev.type,
        price: roundP(ev.level),
        startBarIndex: startIdx,
        endBarIndex: endIdx,
      });
    }
  } else {
    const ctxEval = evaluateM15StructureContext(bars.slice(-360), tfLabel);
    latestM15 = ctxEval.context;
    const maxClosedIdx = isReplay
      ? ctxEval.refBars.length - 1
      : Math.max(0, ctxEval.refBars.length - 2);
    const eligibleEvents = ctxEval.structureSeries.events.filter(
      (ev) => ev.breakBar <= maxClosedIdx
    );
    const tailEvents = eligibleEvents.slice(-40);
    for (const ev of tailEvents) {
      const startIdx =
        ev.pivotTimeMs <= bars[0].time ? 0 : findBarIndexAtOrAfter(bars, ev.pivotTimeMs);
      const endIdx = Math.max(startIdx, findBarIndexAtOrBefore(bars, ev.breakTimeMs));
      structureBreakLines.push({
        id: `${tfLabel}_${ev.type}_${ev.direction}_${ev.breakBar}`,
        direction: ev.direction === 'BULLISH' ? 'BUY' : 'SELL',
        type: ev.type,
        price: roundP(ev.level),
        startBarIndex: startIdx,
        endBarIndex: endIdx,
      });
    }
  }

  const activeSmcZones: VelaWalkForwardEvaluation['activeSmcZones'] = [];
  const resolveZoneStartBarIndex = (candleTimeSec: number): number => {
    const targetMs = candleTimeSec * 1000;
    const floorIdx = Math.max(0, lastGlobalIdx - 240);
    for (let b = lastGlobalIdx; b >= floorIdx; b--) {
      if (bars[b].time <= targetMs) return b;
    }
    return Math.max(0, lastGlobalIdx - 36);
  };

  const latestM5Sub = scalpingTf ? toConfluenceCandles(bars.slice(-52)) : [];
  const overlayScale = getCandleScaleParams(latestM5Sub);
  const latestM5Atr = Math.max(
    atrArr[lastGlobalIdx] || overlayScale.minSafeAtr,
    overlayScale.minSafeAtr
  );

  for (const side of ['BUY', 'SELL'] as const) {
    if (latestM15.bias === 'BULLISH' && side === 'SELL') continue;
    if (latestM15.bias === 'BEARISH' && side === 'BUY') continue;

    const sideZones: Array<{
      id: string;
      low: number;
      high: number;
      startBarIndex: number;
      label: string;
    }> = [];

    const primOb = side === 'BUY' ? latestM15.obBuy : latestM15.obSell;
    if (primOb && primOb.detected && Number.isFinite(primOb.obLow) && Number.isFinite(primOb.obHigh)) {
      const pLow = roundP(Math.min(primOb.obLow, primOb.obHigh));
      const pHigh = roundP(Math.max(primOb.obLow, primOb.obHigh));
      sideZones.push({
        id: `cur_ob_${side}_prim`,
        low: pLow,
        high: pHigh,
        startBarIndex: resolveZoneStartBarIndex(primOb.candleTime),
        label: `${primOb.hasFvgAfter ? 'OB+FVG' : 'OB'} M15`,
      });
    }

    const multiObs = side === 'BUY' ? latestM15.multiObBuy : latestM15.multiObSell;
    const maxObForSide = latestM15.bias === 'FLAT' ? 2 : 3;
    for (let mIdx = 0; mIdx < multiObs.length; mIdx++) {
      if (sideZones.length >= maxObForSide) break;
      const mz = multiObs[mIdx];
      const mLow = roundP(Math.min(mz.obLow, mz.obHigh));
      const mHigh = roundP(Math.max(mz.obLow, mz.obHigh));
      const overlapsExisting = sideZones.some(
        (existing) =>
          Math.min(existing.high, mHigh) - Math.max(existing.low, mLow) >
          Math.min(existing.high - existing.low, mHigh - mLow) * 0.4
      );
      if (overlapsExisting) continue;

      const labelSuffix = mz.hasFvgAfter
        ? 'OB+FVG M15'
        : mz.touchCount > 0
          ? `OB M15 · Valid (${mz.touchCount}x)`
          : 'OB M15 · Valid';
      sideZones.push({
        id: `cur_ob_${side}_${mz.candleTime}_${mIdx}`,
        low: mLow,
        high: mHigh,
        startBarIndex: resolveZoneStartBarIndex(mz.candleTime),
        label: labelSuffix,
      });
    }

    // Add 1 clean unmitigated M15 FVG if distinct from already-added OBs
    const m15Fvgs = side === 'BUY' ? latestM15.fvgBuy : latestM15.fvgSell;
    for (const fz of m15Fvgs.slice(0, 1)) {
      const fLow = roundP(Math.min(fz.fvgLow, fz.fvgHigh));
      const fHigh = roundP(Math.max(fz.fvgLow, fz.fvgHigh));
      const overlapsExisting = sideZones.some(
        (existing) =>
          Math.min(existing.high, fHigh) - Math.max(existing.low, fLow) >
          Math.min(existing.high - existing.low, fHigh - fLow) * 0.4
      );
      if (!overlapsExisting) {
        sideZones.push({
          id: `cur_fvg15_${side}_${fz.candleTime}`,
          low: fLow,
          high: fHigh,
          startBarIndex: resolveZoneStartBarIndex(fz.candleTime),
          label: 'FVG M15',
        });
      }
    }

    // On M5, also surface live strict M5 OB+FVG and M5 FVG zones aligned with M5 EMA trend
    const m5AlignedForOverlay =
      latestM15.bias !== 'FLAT' ||
      (side === 'BUY'
        ? ema20Arr[lastGlobalIdx] > ema50Arr[lastGlobalIdx]
        : ema20Arr[lastGlobalIdx] < ema50Arr[lastGlobalIdx]);

    if (scalpingTf && m5AlignedForOverlay && latestM5Sub.length >= 12) {
      const m5Obs = scanValidOrderBlocks(
        latestM5Sub,
        side === 'BUY' ? 'BULLISH' : 'BEARISH',
        latestM5Atr,
        48,
        1,
        true
      );
      for (const z5 of m5Obs) {
        const l5 = roundP(Math.min(z5.obLow, z5.obHigh));
        const h5 = roundP(Math.max(z5.obLow, z5.obHigh));
        const overlapsExisting = sideZones.some(
          (existing) =>
            Math.min(existing.high, h5) - Math.max(existing.low, l5) >
            Math.min(existing.high - existing.low, h5 - l5) * 0.4
        );
        if (!overlapsExisting) {
          sideZones.push({
            id: `cur_ob5_${side}_${z5.candleTime}`,
            low: l5,
            high: h5,
            startBarIndex: resolveZoneStartBarIndex(z5.candleTime),
            label: 'OB+FVG M5',
          });
        }
      }

      const m5Fvgs = scanUnmitigatedFvgs(
        latestM5Sub,
        side === 'BUY' ? 'BULLISH' : 'BEARISH',
        latestM5Atr,
        40,
        1,
        0.35
      );
      for (const f5 of m5Fvgs) {
        const l5 = roundP(Math.min(f5.fvgLow, f5.fvgHigh));
        const h5 = roundP(Math.max(f5.fvgLow, f5.fvgHigh));
        const overlapsExisting = sideZones.some(
          (existing) =>
            Math.min(existing.high, h5) - Math.max(existing.low, l5) >
            Math.min(existing.high - existing.low, h5 - l5) * 0.4
        );
        if (!overlapsExisting) {
          sideZones.push({
            id: `cur_fvg5_${side}_${f5.candleTime}`,
            low: l5,
            high: h5,
            startBarIndex: resolveZoneStartBarIndex(f5.candleTime),
            label: 'FVG M5',
          });
        }
      }
    }

    for (const sz of sideZones) {
      activeSmcZones.push({
        id: sz.id,
        direction: side,
        low: sz.low,
        high: sz.high,
        startBarIndex: sz.startBarIndex,
        label: sz.label,
      });
    }
  }

  const activeSnrZones: VelaWalkForwardEvaluation['activeSnrZones'] = [];

  const structureLine =
    latestM15.protectedSwingPrice !== null
      ? {
          price: roundP(latestM15.protectedSwingPrice),
          label:
            latestM15.structureSignal === 'RANGE'
              ? 'M15 Equilibrium'
              : `M15 ${latestM15.structureSignal} · Protected`,
          startBarIndex: Math.max(0, lastGlobalIdx - 32),
        }
      : {
          price: roundP(latestM15.equilibrium),
          label: 'M15 Equilibrium',
          startBarIndex: Math.max(0, lastGlobalIdx - 32),
        };

  // WR Stats evaluate ONLY Chart Engine signals (never double-count Live App pending overlay in chart backtest WR)
  const wrScopedSignals =
    isReplay && settings.replayWrMode === 'SESSION_RESET' && replayAnchorTimeMs !== null
      ? evaluatedChartSignals.filter(
          (s) =>
            s.createdTimeMs >= replayAnchorTimeMs ||
            (s.filledTimeMs !== null && s.filledTimeMs >= replayAnchorTimeMs)
        )
      : evaluatedChartSignals;

  const nonDismissedWrSignals = wrScopedSignals.filter((s) => !s.isDismissed);

  const snapshot: VelaSmcSnrSnapshot = {
    ticker: cleanTicker,
    timeframe,
    isScalpingTf: scalpingTf,
    htfTrendBias: latestM15.bias,
    htfLabel: 'M15',
    barCount: bars.length,
    lastBarTimeMs: bars[bars.length - 1].time,
    lastPrice: typeof samplePrice === 'number' && Number.isFinite(samplePrice) ? samplePrice : null,
    pipValuePerStdLotUsd: pairDollarSpec.pipValuePerStdLotUsd,
    isReplay,
    replayAnchorTimeMs,
    replayWrMode: settings.replayWrMode,
    activeRegime: latestM15.bias !== 'FLAT' ? 'TRENDING' : latestM15.isRanging ? 'RANGING' : 'TRANSITION',
    activeMethod: 'SMC',
    effectiveStrategyMode,
    adx14: latestM15.adx14,
    efficiencyRatio: latestM15.efficiencyRatio,
    signals: relevantSignals.slice(-250).reverse(),
    dismissedCount: relevantSignals.filter((s) => s.isDismissed).length,
    engineStats: {
      all: computeWrBucket(wrScopedSignals),
      smc: computeWrBucket(wrScopedSignals, 'SMC'),
      snr: computeWrBucket(wrScopedSignals, 'SNR'),
    },
    filteredStats: {
      all: computeWrBucket(nonDismissedWrSignals),
      smc: computeWrBucket(nonDismissedWrSignals, 'SMC'),
      snr: computeWrBucket(nonDismissedWrSignals, 'SNR'),
    },
    liveAppStats,
    tierStats: buildTierStatsGroup(wrScopedSignals),
    filteredTierStats: buildTierStatsGroup(nonDismissedWrSignals),
    liveAppTierStats,
    updatedAt: Date.now(),
  };

  return {
    snapshot,
    activeSmcZones,
    activeSnrZones,
    structureLine,
    structureBreakLines,
    evaluatedStartTimeMs,
    evaluatedEndTimeMs,
  };
}

/**
 * Evaluates & publishes the M5 2-week+ scalping snapshot from background M5 bars
 * without touching the active chart's indicator canvas (used when the user switches chart TF to M15/1H/4H).
 */
export function evaluateAndPublishBackgroundM5Snapshot(params: {
  bars: readonly OHLCV[];
  ticker: string;
  settings: VelaSmcSnrSettings;
  dismissedIds: ReadonlySet<string>;
}): VelaSmcSnrSnapshot | null {
  if (params.bars.length < 45) return null;
  const evaluation = evaluateVelaSmcSnrWalkForward({
    bars: params.bars,
    ticker: params.ticker,
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: params.settings,
    dismissedIds: params.dismissedIds,
  });
  publishM5Snapshot(evaluation.snapshot);
  return evaluation.snapshot;
}

/**
 * Spawns a genuine interactive Vela built-in `'position'` drawing on the chart
 * so the user can drag Entry/SL/TP with mouse, customize style, and press Delete manually.
 */
export function convertVelaSignalToInteractiveDrawing(
  chart: Vela,
  signal: VelaTrackedSignal,
  settings: VelaSmcSnrSettings
): boolean {
  try {
    if (!chart.drawings?.supported) return false;

    const barStepMs = getTimeframeDurationMs(signal.sourceTfLabel || '5');
    const startTime = signal.createdTimeMs || Date.now() - barStepMs * 12;
    const endTime =
      signal.closedTimeMs ?? Math.max(Date.now() + barStepMs * 12, startTime + barStepMs * 18);

    const created = chart.drawings.add('position', {
      anchors: [
        { time: startTime, price: signal.entry },
        { time: endTime, price: signal.stopLoss },
        { time: endTime, price: signal.activeTarget },
      ],
      props: {
        direction: signal.direction === 'BUY' ? 'long' : 'short',
        profitColor: settings.tpColor,
        lossColor: settings.slColor,
        showProgress: true,
        showHeader: true,
        showPrices: true,
        showTargetLabel: true,
        showStopLabel: true,
      },
    });
    return Boolean(created);
  } catch (err) {
    console.warn('[VelaSmcSnr] convertVelaSignalToInteractiveDrawing failed:', err);
    return false;
  }
}

export function buildVelaPrimitives(
  evaluation: VelaWalkForwardEvaluation,
  bars: readonly OHLCV[],
  settings: VelaSmcSnrSettings,
  viewportRange?: { from: number; to: number } | null
): {
  boxes: DrawingBox[];
  lines: DrawingLine[];
  labels: DrawingLabel[];
  priceLines: PriceLine[];
} {
  const boxes: DrawingBox[] = [];
  const lines: DrawingLine[] = [];
  const labels: DrawingLabel[] = [];
  const priceLines: PriceLine[] = [];

  if (bars.length < 2) {
    return { boxes, lines, labels, priceLines };
  }

  const lastBarIdx = bars.length - 1;
  const decimals = getPriceDecimals(evaluation.snapshot.ticker, bars[lastBarIdx].close);
  const borderCol = hexToRgba(settings.zoneBorderColor, 58);
  const dashedMidCol = hexToRgba(settings.zoneBorderColor, 72);
  const zoneFillCol = hexToRgba(settings.zoneBorderColor, 7);

  // 1. Render Active SMC OB+FVG Zones (clean thin rectangle + dashed 50% midline)
  if (settings.showSmcZones) {
    for (const z of evaluation.activeSmcZones) {
      const mid = (z.high + z.low) / 2;
      const rightIdx = lastBarIdx + 6;
      boxes.push({
        id: `smc_zone_${z.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        left: z.startBarIndex,
        right: rightIdx,
        top: z.high,
        bottom: z.low,
        extend: 'none',
        bgColor: zoneFillCol,
        borderColor: borderCol,
        borderWidth: 1,
        borderStyle: 'solid',
        text: z.label,
        textColor: hexToRgba('#E2E8F0', 82),
        textSize: 'tiny',
        hAlign: 'right',
        vAlign: 'center',
        wrap: false,
        fontFamily: 'default',
        bold: false,
        italic: false,
        overlay: true,
      });

      lines.push({
        id: `smc_mid_${z.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        x1: z.startBarIndex,
        y1: mid,
        x2: rightIdx,
        y2: mid,
        extend: 'none',
        color: dashedMidCol,
        invisible: false,
        width: 1,
        style: 'dashed',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
    }

    for (const sLine of evaluation.structureBreakLines) {
      const col =
        sLine.direction === 'BUY'
          ? hexToRgba('#00A878', 72)
          : hexToRgba('#E05260', 72);
      lines.push({
        id: `smc_struct_${sLine.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        x1: sLine.startBarIndex,
        y1: sLine.price,
        x2: sLine.endBarIndex,
        y2: sLine.price,
        extend: 'none',
        color: col,
        invisible: false,
        width: sLine.type === 'MSS' ? 2 : 1,
        style: sLine.type === 'CHoCH' ? 'dashed' : 'solid',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
    }

    if (evaluation.structureLine) {
      lines.push({
        id: 'smc_mss_line',
        paneId: 'price',
        xloc: 'bar_index',
        x1: evaluation.structureLine.startBarIndex,
        y1: evaluation.structureLine.price,
        x2: lastBarIdx + 2,
        y2: evaluation.structureLine.price,
        extend: 'none',
        color: hexToRgba('#94A3B8', 58),
        invisible: false,
        width: 1,
        style: 'dashed',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
    }
  }

  // 2. Render Active SNR Multi-Touch Zones (>= 3x touches only)
  if (settings.showSnrZones) {
    for (const z of evaluation.activeSnrZones) {
      const mid = (z.high + z.low) / 2;
      const rightIdx = lastBarIdx + 6;
      const accentHex = z.kind === 'SUPPORT' ? '#94A3B8' : '#CBD5E1';
      boxes.push({
        id: `snr_zone_${z.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        left: z.startBarIndex,
        right: rightIdx,
        top: z.high,
        bottom: z.low,
        extend: 'none',
        bgColor: hexToRgba(accentHex, 7),
        borderColor: hexToRgba(accentHex, 48),
        borderWidth: 1,
        borderStyle: 'solid',
        text: z.label,
        textColor: hexToRgba('#E2E8F0', 84),
        textSize: 'tiny',
        hAlign: 'right',
        vAlign: 'center',
        wrap: false,
        fontFamily: 'default',
        bold: false,
        italic: false,
        overlay: true,
      });

      lines.push({
        id: `snr_mid_${z.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        x1: z.startBarIndex,
        y1: mid,
        x2: rightIdx,
        y2: mid,
        extend: 'none',
        color: hexToRgba(accentHex, 65),
        invisible: false,
        width: 1,
        style: 'dashed',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });
    }
  }

  // 3. Render Clean Position Boxes (TradingView Long/Short RR style with Bright Filled Progress)
  if (settings.showPositionBoxes) {
    const eligibleSignals = evaluation.snapshot.signals
      .filter((s) => !s.isDismissed)
      .filter(
        (s) =>
          settings.showHistoricalClosedBoxes ||
          s.status === 'PENDING' ||
          s.status === 'RUNNING'
      );

    let selectedSignals: VelaTrackedSignal[];
    if (
      viewportRange &&
      Number.isFinite(viewportRange.from) &&
      Number.isFinite(viewportRange.to) &&
      eligibleSignals.length > settings.maxVisibleSignals
    ) {
      const spanMs = Math.max(3600_000, viewportRange.to - viewportRange.from);
      const padMs = Math.min(spanMs * 0.35, 24 * 3600_000);
      const vpLeft = viewportRange.from - padMs;
      const vpRight = viewportRange.to + padMs;
      const lastBarTime = bars[lastBarIdx].time;

      const inViewport: VelaTrackedSignal[] = [];
      const outsideViewport: VelaTrackedSignal[] = [];
      for (const s of eligibleSignals) {
        const sigEnd = s.closedTimeMs ?? lastBarTime;
        const overlaps = s.createdTimeMs <= vpRight && sigEnd >= vpLeft;
        if (overlaps) {
          inViewport.push(s);
        } else {
          outsideViewport.push(s);
        }
      }
      selectedSignals = [...inViewport, ...outsideViewport].slice(0, settings.maxVisibleSignals);
    } else {
      selectedSignals = eligibleSignals.slice(0, settings.maxVisibleSignals);
    }

    const visibleSignals = selectedSignals.reverse();

    const occupiedSpans: Array<{ left: number; right: number; slot: number }> = [];
    const slotBorderPalette = ['#94A3B8', '#CBD5E1', '#64748B'];
    let activePriceLineCount = 0;

    for (let idx = 0; idx < visibleSignals.length; idx++) {
      const sig = visibleSignals[idx];
      const isClosed = sig.status === 'WIN' || sig.status === 'LOSS' || sig.status === 'BREAKEVEN';
      const isFilled = sig.status === 'RUNNING' || isClosed;

      let baseLeft = sig.createdBarIndex;
      let baseRight = isClosed
        ? Math.max(sig.closedBarIndex ?? sig.createdBarIndex + 8, sig.createdBarIndex + 5)
        : lastBarIdx + 14;

      let staggerSlot = 0;
      for (const prev of occupiedSpans) {
        const overlaps = baseLeft <= prev.right && baseRight >= prev.left;
        if (overlaps && prev.slot >= staggerSlot) {
          staggerSlot = (prev.slot + 1) % 3;
        }
      }

      if (staggerSlot > 0) {
        const shiftLeft = Math.min(staggerSlot * 3, Math.max(0, lastBarIdx - baseLeft));
        baseLeft = Math.min(baseLeft + shiftLeft, lastBarIdx);
        if (!isClosed) {
          baseRight = lastBarIdx + 14 + staggerSlot * 5;
        } else {
          baseRight = Math.max(baseRight, baseLeft + 5);
        }
      }

      occupiedSpans.push({ left: baseLeft, right: baseRight, slot: staggerSlot });

      const tpTop = Math.max(sig.entry, sig.activeTarget);
      const tpBottom = Math.min(sig.entry, sig.activeTarget);
      const slTop = Math.max(sig.entry, sig.stopLoss);
      const slBottom = Math.min(sig.entry, sig.stopLoss);

      const slotAccent = slotBorderPalette[staggerSlot % slotBorderPalette.length];
      const tpBaseBg = hexToRgba(settings.tpColor, settings.tpUnfilledOpacity);
      const slBaseBg = hexToRgba(settings.slColor, settings.slUnfilledOpacity);

      // Signal's origin zone outline
      if (
        sig.zoneHigh > sig.zoneLow &&
        (sig.method === 'SMC' ? settings.showSmcZones : settings.showSnrZones)
      ) {
        const zMid = (sig.zoneHigh + sig.zoneLow) / 2;
        const zRight = Math.min(baseLeft + 8, baseRight);
        boxes.push({
          id: `sig_zone_${sig.id}`,
          paneId: 'price',
          xloc: 'bar_index',
          left: Math.min(sig.zoneStartBarIndex, baseLeft),
          right: zRight,
          top: sig.zoneHigh,
          bottom: sig.zoneLow,
          extend: 'none',
          bgColor: hexToRgba(settings.zoneBorderColor, 5),
          borderColor: hexToRgba(settings.zoneBorderColor, 38),
          borderWidth: 1,
          borderStyle: 'solid',
          text: sig.label,
          textColor: hexToRgba('#CBD5E1', 74),
          textSize: 'tiny',
          hAlign: 'right',
          vAlign: 'center',
          wrap: false,
          fontFamily: 'default',
          bold: false,
          italic: false,
          overlay: true,
        });
        lines.push({
          id: `sig_zmid_${sig.id}`,
          paneId: 'price',
          xloc: 'bar_index',
          x1: Math.min(sig.zoneStartBarIndex, baseLeft),
          y1: zMid,
          x2: zRight,
          y2: zMid,
          extend: 'none',
          color: hexToRgba(settings.zoneBorderColor, 52),
          invisible: false,
          width: 1,
          style: 'dashed',
          arrowLeft: false,
          arrowRight: false,
          overlay: true,
        });
      }

      const rankTag = `#${idx + 1}`;
      const mt5Suffix =
        sig.mt5OffsetAppliedUsd !== 0
          ? ` (MT5 ${formatPrice(sig.entry + sig.mt5OffsetAppliedUsd, decimals)})`
          : '';
      const usdSuffix =
        settings.showProfitUsd && sig.profitUsdPerLot !== null
          ? ` · ${formatUsdProfit(calcUsdProfitForLot(sig.profitUsdPerLot, settings.lotSize))}`
          : '';
      const statusBadge =
        sig.status === 'WIN'
          ? `WIN ${sig.targetLabel} +${sig.pips ?? 0}p (+${sig.rr}R${usdSuffix})`
          : sig.status === 'LOSS'
            ? `SL -${sig.slPips}p (-1R${usdSuffix})`
            : sig.status === 'BREAKEVEN'
              ? `BE 0p (0R${usdSuffix})`
              : sig.status === 'RUNNING'
                ? `FILLED · SL ${sig.slPips}p · 1:${sig.rr}`
                : `${rankTag} ${sig.label} · SL ${sig.slPips}p · 1:${sig.rr}${mt5Suffix}`;

      // Layer 1A: Base Unfilled TP Box
      boxes.push({
        id: `pos_tp_base_${sig.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        left: baseLeft,
        right: baseRight,
        top: tpTop,
        bottom: tpBottom,
        extend: 'none',
        bgColor: tpBaseBg,
        borderColor: staggerSlot > 0 ? hexToRgba(slotAccent, 42) : undefined,
        borderWidth: staggerSlot > 0 ? 1 : 0,
        borderStyle: 'solid',
        text: sig.status === 'LOSS' ? undefined : statusBadge,
        textColor: hexToRgba('#E2E8F0', sig.status === 'WIN' ? 96 : 82),
        textSize: 'tiny',
        hAlign: 'right',
        vAlign: sig.direction === 'BUY' ? 'top' : 'bottom',
        wrap: false,
        fontFamily: 'default',
        bold: sig.status === 'WIN' || sig.status === 'RUNNING',
        italic: false,
        overlay: true,
      });

      // Layer 1B: Base Unfilled SL Box
      boxes.push({
        id: `pos_sl_base_${sig.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        left: baseLeft,
        right: baseRight,
        top: slTop,
        bottom: slBottom,
        extend: 'none',
        bgColor: slBaseBg,
        borderColor: staggerSlot > 0 ? hexToRgba(settings.slColor, 48) : undefined,
        borderWidth: staggerSlot > 0 ? 1 : 0,
        borderStyle: 'solid',
        text: sig.status === 'LOSS' ? statusBadge : undefined,
        textColor: hexToRgba('#F8FAFC', 90),
        textSize: 'tiny',
        hAlign: 'right',
        vAlign: sig.direction === 'BUY' ? 'bottom' : 'top',
        wrap: false,
        fontFamily: 'default',
        bold: sig.status === 'LOSS',
        italic: false,
        overlay: true,
      });

      // Layer 2: Dynamic BRIGHT "Filled" Progress Box once price triggers Entry
      if (isFilled && sig.filledBarIndex !== null && sig.filledReachPrice !== null) {
        const fillLeft = Math.max(baseLeft, Math.min(sig.filledBarIndex, baseRight - 1));
        const fillRight = isClosed ? baseRight : Math.max(fillLeft + 2, lastBarIdx);
        const isInProfitDirection =
          sig.status === 'WIN' ||
          sig.status === 'BREAKEVEN' ||
          (sig.status === 'RUNNING' &&
            (sig.direction === 'BUY'
              ? sig.filledReachPrice >= sig.entry
              : sig.filledReachPrice <= sig.entry));

        const fillTop = Math.max(sig.entry, sig.filledReachPrice);
        const fillBottom = Math.min(sig.entry, sig.filledReachPrice);

        if (fillTop > fillBottom) {
          boxes.push({
            id: `pos_filled_${sig.id}`,
            paneId: 'price',
            xloc: 'bar_index',
            left: fillLeft,
            right: fillRight,
            top: fillTop,
            bottom: fillBottom,
            extend: 'none',
            bgColor: isInProfitDirection
              ? hexToRgba(settings.tpColor, settings.tpFilledOpacity)
              : hexToRgba(settings.slColor, settings.slFilledOpacity),
            borderColor: isInProfitDirection
              ? hexToRgba(settings.tpColor, 85)
              : hexToRgba(settings.slColor, 78),
            borderWidth: 1,
            borderStyle: 'solid',
            textSize: 'tiny',
            hAlign: 'right',
            vAlign: 'center',
            wrap: false,
            fontFamily: 'default',
            bold: false,
            italic: false,
            overlay: true,
          });
        }
      }

      // Entry horizontal anchor line
      lines.push({
        id: `pos_entry_line_${sig.id}`,
        paneId: 'price',
        xloc: 'bar_index',
        x1: baseLeft,
        y1: sig.entry,
        x2: baseRight,
        y2: sig.entry,
        extend: 'none',
        color: isFilled ? hexToRgba('#F8FAFC', 78) : hexToRgba('#CBD5E1', 42),
        invisible: false,
        width: 1,
        style: isFilled ? 'solid' : 'dotted',
        arrowLeft: false,
        arrowRight: false,
        overlay: true,
      });

      if (!isClosed) {
        lines.push({
          id: `pos_target_line_${sig.id}`,
          paneId: 'price',
          xloc: 'bar_index',
          x1: baseLeft,
          y1: sig.activeTarget,
          x2: baseRight,
          y2: sig.activeTarget,
          extend: 'none',
          color: hexToRgba('#E2E8F0', 76),
          invisible: false,
          width: 1,
          style: 'solid',
          arrowLeft: false,
          arrowRight: false,
          overlay: true,
        });

        if (activePriceLineCount < 2) {
          activePriceLineCount += 1;
          priceLines.push(
            {
              id: `pl_tp_${sig.id}`,
              paneId: 'price',
              price: sig.activeTarget,
              color: settings.tpColor,
              lineStyle: 'dotted',
              width: 1,
              title: `${rankTag} ${sig.targetLabel}`,
            },
            {
              id: `pl_entry_${sig.id}`,
              paneId: 'price',
              price: sig.entry,
              color: '#94A3B8',
              lineStyle: 'dotted',
              width: 1,
              title: `${rankTag} Entry`,
            },
            {
              id: `pl_sl_${sig.id}`,
              paneId: 'price',
              price: sig.stopLoss,
              color: settings.slColor,
              lineStyle: 'dotted',
              width: 1,
              title: `${rankTag} SL`,
            }
          );
        }
      }
    }
  }

  return { boxes, lines, labels, priceLines };
}

const SMC_SNR_INPUT_SCHEMA: InputSchema[] = [
  { key: 'strategySource', title: 'Strategy Source', type: 'string', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.strategySource },
  { key: 'defaultTarget', title: 'Default Target', type: 'string', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.defaultTarget },
  { key: 'replayWrMode', title: 'Replay WR Mode', type: 'string', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.replayWrMode },
  { key: 'wrSourceMode', title: 'WR Source Mode', type: 'string', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.wrSourceMode },
  { key: 'showTierAPlus', title: 'Show Setup A+', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showTierAPlus },
  { key: 'showTierB', title: 'Show Setup B', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showTierB },
  { key: 'showTierHighRisk', title: 'Show High Risk Setup', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showTierHighRisk },
  { key: 'maxSlPips', title: 'Max Scalping SL (Pips)', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips, min: 40, max: 90, step: 5 },
  { key: 'lotSize', title: 'Lot Size', type: 'float', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.lotSize, min: 0.01, max: 100, step: 0.01 },
  { key: 'showProfitUsd', title: 'Show Profit ($)', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showProfitUsd },
  { key: 'autoBreakevenAt1R', title: 'Auto Breakeven at +1R', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.autoBreakevenAt1R },
  { key: 'filterDeadSession', title: 'Skip Rollover Spread Hours', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.filterDeadSession },
  { key: 'showSmcZones', title: 'Show SMC Zones', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showSmcZones },
  { key: 'showSnrZones', title: 'Show SNR Zones', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showSnrZones },
  { key: 'showPositionBoxes', title: 'Show Position Boxes', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showPositionBoxes },
  { key: 'showLiveAppSignals', title: 'Sync Live App Signals', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showLiveAppSignals },
  { key: 'showWrHud', title: 'Show Win Rate HUD', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showWrHud },
  { key: 'showHistoricalClosedBoxes', title: 'Show Historical Boxes', type: 'bool', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.showHistoricalClosedBoxes },
  { key: 'maxVisibleSignals', title: 'Max Visible Signals', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.maxVisibleSignals, min: 5, max: 60, step: 1 },
  { key: 'tpColor', title: 'TP Color', type: 'color', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.tpColor },
  { key: 'slColor', title: 'SL Color', type: 'color', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.slColor },
  { key: 'zoneBorderColor', title: 'Zone Border Color', type: 'color', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.zoneBorderColor },
  { key: 'tpUnfilledOpacity', title: 'TP Pending Opacity', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.tpUnfilledOpacity, min: 8, max: 45, step: 1 },
  { key: 'tpFilledOpacity', title: 'TP Filled Opacity', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.tpFilledOpacity, min: 30, max: 85, step: 1 },
  { key: 'slUnfilledOpacity', title: 'SL Pending Opacity', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.slUnfilledOpacity, min: 8, max: 45, step: 1 },
  { key: 'slFilledOpacity', title: 'SL Filled Opacity', type: 'int', defval: DEFAULT_VELA_SMC_SNR_SETTINGS.slFilledOpacity, min: 30, max: 85, step: 1 },
  { key: 'dismissedCsv', title: 'Dismissed Signals', type: 'string', defval: '' },
  { key: 'syncRevision', title: 'Sync Revision', type: 'int', defval: 0 },
];

class TradeVaultSmcSnrNativeIndicator implements NativeIndicator {
  private ctx: NativeIndicatorContext | null = null;
  private settings: VelaSmcSnrSettings = loadVelaSmcSnrSettings();
  private dismissedIds = new Set<string>(loadDismissedVelaSignalIds());
  private replayAnchorTimeMs: number | null = null;
  private lastViewport: { from: number; to: number } | null = null;
  private lastEvaluation: VelaWalkForwardEvaluation | null = null;
  private lastComputedBarCount = 0;
  private lastComputedLastTimeMs = 0;
  private lastComputeWallMs = 0;
  private viewportTimer: ReturnType<typeof setTimeout> | null = null;
  private replayTimer: ReturnType<typeof setTimeout> | null = null;
  private suspended = false;

  private clearViewportTimer(): void {
    if (this.viewportTimer !== null) {
      clearTimeout(this.viewportTimer);
      this.viewportTimer = null;
    }
  }

  private clearReplayTimer(): void {
    if (this.replayTimer !== null) {
      clearTimeout(this.replayTimer);
      this.replayTimer = null;
    }
  }

  private parseDismissed(csv: unknown): Set<string> {
    if (typeof csv !== 'string' || !csv.trim()) return new Set<string>();
    return new Set(
      csv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  start(ctx: NativeIndicatorContext, initialInputs: Record<string, InputValue>): void {
    this.ctx = ctx;
    this.suspended = false;
    this.replayAnchorTimeMs = null;
    this.lastViewport = null;
    this.lastEvaluation = null;
    this.lastComputedBarCount = 0;
    this.lastComputedLastTimeMs = 0;
    this.lastComputeWallMs = 0;
    this.clearViewportTimer();
    this.clearReplayTimer();
    this.settings = normalizeVelaSmcSnrSettings(initialInputs);
    if (typeof initialInputs.dismissedCsv === 'string') {
      this.dismissedIds = this.parseDismissed(initialInputs.dismissedCsv);
    }
    this.recompute();
  }

  onBars(): void {
    if (this.suspended || !this.ctx) return;
    const bars = this.ctx.bars();
    const lastTime = bars.length > 0 ? bars[bars.length - 1].time : 0;
    const isSameLiveBar =
      this.ctx.live &&
      bars.length === this.lastComputedBarCount &&
      lastTime === this.lastComputedLastTimeMs;

    // Throttle intra-bar live price ticks (1.5s) while keeping new candles, backfills, and Replay steps instant
    if (isSameLiveBar && Date.now() - this.lastComputeWallMs < 1500) {
      return;
    }

    // During high-speed Replay (e.g. 8x / 16x / 32x), coalesce rapid consecutive candle frames (~240ms)
    // with a trailing flush so candle playback stays fluid and the final paused bar is always synced.
    if (!this.ctx.live && this.lastComputeWallMs > 0) {
      const elapsed = Date.now() - this.lastComputeWallMs;
      if (elapsed < 240) {
        if (this.replayTimer === null) {
          this.replayTimer = setTimeout(() => {
            this.replayTimer = null;
            if (!this.suspended && this.ctx) {
              this.recompute();
            }
          }, Math.max(40, 240 - elapsed));
        }
        return;
      }
    }

    this.recompute();
  }

  onViewport(range: { from: number; to: number }): void {
    if (this.suspended || !this.ctx || !range) return;
    if (!Number.isFinite(range.from) || !Number.isFinite(range.to)) return;
    this.lastViewport = { from: range.from, to: range.to };

    const bars = this.ctx.bars();
    const ev = this.lastEvaluation;
    if (!ev || bars.length < 45) return;

    // If user panned outside the currently evaluated historical span (e.g. weeks/months back),
    // schedule a debounced walk-forward re-evaluation anchored to the visible range.
    const needsDeeperLeftScan =
      range.from < ev.evaluatedStartTimeMs && bars[0].time < ev.evaluatedStartTimeMs;
    const needsRightCatchup =
      range.to > ev.evaluatedEndTimeMs && bars[bars.length - 1].time > ev.evaluatedEndTimeMs;

    if (needsDeeperLeftScan || needsRightCatchup) {
      this.clearViewportTimer();
      this.viewportTimer = setTimeout(() => {
        this.viewportTimer = null;
        if (!this.suspended) {
          this.recompute();
        }
      }, 180);
      return;
    }

    // Fast path (<1ms): already evaluated this historical span — simply re-prioritize visible boxes
    if (ev.snapshot.signals.length > this.settings.maxVisibleSignals) {
      this.emitFromEvaluation(ev, bars);
    }
  }

  setInputs(nextInputs: Record<string, InputValue>): void {
    const prevSettings = this.settings;
    const prevDismissedCsv = Array.from(this.dismissedIds).sort().join(',');

    const nextSettings = normalizeVelaSmcSnrSettings({ ...this.settings, ...nextInputs });
    this.settings = nextSettings;
    if (typeof nextInputs.dismissedCsv === 'string') {
      this.dismissedIds = this.parseDismissed(nextInputs.dismissedCsv);
    }
    const nextDismissedCsv = Array.from(this.dismissedIds).sort().join(',');

    if (this.suspended) return;

    const engineInputsChanged =
      prevSettings.strategySource !== nextSettings.strategySource ||
      prevSettings.defaultTarget !== nextSettings.defaultTarget ||
      prevSettings.replayWrMode !== nextSettings.replayWrMode ||
      prevSettings.showTierAPlus !== nextSettings.showTierAPlus ||
      prevSettings.showTierB !== nextSettings.showTierB ||
      prevSettings.showTierHighRisk !== nextSettings.showTierHighRisk ||
      prevSettings.maxSlPips !== nextSettings.maxSlPips ||
      prevSettings.autoBreakevenAt1R !== nextSettings.autoBreakevenAt1R ||
      prevSettings.filterDeadSession !== nextSettings.filterDeadSession ||
      prevSettings.showLiveAppSignals !== nextSettings.showLiveAppSignals ||
      prevDismissedCsv !== nextDismissedCsv;

    // Visual-only changes (colors, opacity, maxVisibleSignals, layer visibility, HUD tabs)
    // NEVER re-run walk-forward evaluation — they simply re-render the cached evaluation in <1ms!
    if (!engineInputsChanged && this.lastEvaluation && this.ctx) {
      this.emitFromEvaluation(this.lastEvaluation, this.ctx.bars());
      return;
    }

    this.recompute();
  }

  suspend(): void {
    this.suspended = true;
    this.clearViewportTimer();
  }

  resume(): void {
    this.suspended = false;
    this.recompute();
  }

  stop(): void {
    this.suspended = true;
    this.clearViewportTimer();
    this.clearReplayTimer();
    this.ctx = null;
    this.replayAnchorTimeMs = null;
    this.lastViewport = null;
    this.lastEvaluation = null;
  }

  private emitFromEvaluation(evaluation: VelaWalkForwardEvaluation, bars: readonly OHLCV[]): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const { boxes, lines, labels, priceLines } = buildVelaPrimitives(
      evaluation,
      bars,
      this.settings,
      this.lastViewport
    );

    ctx.emit({
      title: 'TradeVault EA Scalping SMC',
      shortTitle: 'SMC',
      paneHint: 'price',
      boxes,
      lines,
      labels,
      priceLines,
    });
    ctx.setStatus(ctx.live ? 'live' : 'idle');
  }

  private recompute(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.clearViewportTimer();
    this.clearReplayTimer();

    const bars = ctx.bars();
    const isReplay = !ctx.live;

    if (isReplay && bars.length > 0) {
      const currentLastTime = bars[bars.length - 1].time;
      if (this.replayAnchorTimeMs === null || currentLastTime < this.replayAnchorTimeMs) {
        this.replayAnchorTimeMs = currentLastTime;
      }
    } else if (!isReplay) {
      this.replayAnchorTimeMs = null;
    }

    const evaluation = evaluateVelaSmcSnrWalkForward({
      bars,
      ticker: ctx.symbol,
      timeframe: ctx.timeframe,
      isReplay,
      replayAnchorTimeMs: this.replayAnchorTimeMs,
      settings: this.settings,
      dismissedIds: this.dismissedIds,
      viewportRange: this.lastViewport,
    });

    this.lastEvaluation = evaluation;
    this.lastComputedBarCount = bars.length;
    this.lastComputedLastTimeMs = bars.length > 0 ? bars[bars.length - 1].time : 0;
    this.lastComputeWallMs = Date.now();
    publishSnapshot(evaluation.snapshot);
    this.emitFromEvaluation(evaluation, bars);
  }
}

const TRADEVAULT_SMC_SNR_DESCRIPTOR: NativeIndicatorDescriptor = {
  type: VELA_SMC_SNR_INDICATOR_TYPE,
  title: 'TradeVault EA Scalping SMC',
  shortTitle: 'SMC',
  paneHint: 'price',
  overlay: true,
  reactsToViewport: true,
  catalog: true,
  inputsSchema: () => SMC_SNR_INPUT_SCHEMA,
  defaultInputs: () => smcSnrSettingsToVelaInputs(DEFAULT_VELA_SMC_SNR_SETTINGS, [], 0),
  create: () => new TradeVaultSmcSnrNativeIndicator(),
};

export function ensureVelaSmcSnrIndicatorRegistered(): void {
  if (!getNativeIndicator(VELA_SMC_SNR_INDICATOR_TYPE)) {
    registerNativeIndicator(TRADEVAULT_SMC_SNR_DESCRIPTOR);
  }
}
