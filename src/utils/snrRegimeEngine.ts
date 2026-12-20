/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Market Regime Classifier (TRENDING vs RANGING),
 * Multi-Touch SNR (Support & Resistance) Mean-Reversion Engine,
 * High-Impact Macro News Breakout Guard, and MT5 Broker Price Offset Calibration.
 *
 * Designed strictly for deterministic, zero-network-latency execution on XAU/USD candles.
 */

export type SignalStrategyMode = 'AUTO' | 'SMC' | 'SNR';
export type ActiveSignalMethod = 'SMC' | 'SNR';
export type MarketRegimeType = 'TRENDING' | 'RANGING' | 'TRANSITION';

export interface RegimeCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketRegimeAnalysis {
  regime: MarketRegimeType;
  requestedStrategy: SignalStrategyMode;
  activeMethod: ActiveSignalMethod;
  timeframeLabel: string;
  adx14: number;
  plusDi14: number;
  minusDi14: number;
  efficiencyRatio: number; // 0..1 (Kaufman ER; low = choppy/ranging, high = clean trend)
  overlapRatio: number; // 0..1 (adjacent candle overlap; high = ranging)
  midlineCrossings: number; // count of closes crossing 24-bar midline
  rangeToAtr: number; // 24-bar span / ATR14
  rangingScore: number; // 0..100
  trendScore: number; // 0..100
  badgeId: string;
  badgeEn: string;
  summaryId: string;
  summaryEn: string;
}

export interface SnrZoneCluster {
  type: 'SUPPORT' | 'RESISTANCE';
  zoneLow: number;
  zoneHigh: number;
  centerPrice: number;
  proximalEdge: number; // zoneHigh for Support (BUY), zoneLow for Resistance (SELL)
  distalEdge: number; // zoneLow for Support, zoneHigh for Resistance
  touchCount: number;
  rejectionWickCount: number;
  strengthScore: number;
  sourceTf: string;
  isFallbackRange: boolean;
}

export interface SnrRangeMap {
  majorSupport: SnrZoneCluster | null;
  secondarySupport: SnrZoneCluster | null;
  majorResistance: SnrZoneCluster | null;
  secondaryResistance: SnrZoneCluster | null;
  rangeLow: number;
  rangeHigh: number;
  midRange: number;
  rangeSpanUsd: number;
  atrRef: number;
  supportZones: SnrZoneCluster[];
  resistanceZones: SnrZoneCluster[];
}

export interface HighImpactNewsGuardState {
  isBreakoutRisk: boolean;
  shouldPauseSnr: boolean;
  eventTitle: string | null;
  eventIso: string | null;
  eventTimeWib: string | null;
  minutesUntilEvent: number | null;
  warningId: string | null;
  warningEn: string | null;
}

export interface NewsCalendarEventLite {
  title: string;
  date: string;
  impact?: string;
  country?: string;
}

export const SIGNAL_STRATEGY_MODE_STORAGE_KEY = 'tradevault_signal_strategy_mode_v1';
export const SIGNAL_STRATEGY_MODE_CHANGE_EVENT = 'tradevault:signal-strategy-mode-change';

export const MT5_PRICE_OFFSET_STORAGE_KEY = 'tradevault_mt5_price_offset_v1';
export const MT5_PRICE_OFFSET_CHANGE_EVENT = 'tradevault:mt5-price-offset-change';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function roundPrice1(val: number): number {
  return Number(val.toFixed(1));
}

export function roundPrice2(val: number): number {
  return Number(val.toFixed(2));
}

export function isValidSignalStrategyMode(val: unknown): val is SignalStrategyMode {
  return val === 'AUTO' || val === 'SMC' || val === 'SNR';
}

export function loadStoredSignalStrategyMode(
  fallback: SignalStrategyMode = 'AUTO'
): SignalStrategyMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(SIGNAL_STRATEGY_MODE_STORAGE_KEY)?.trim();
    return isValidSignalStrategyMode(raw) ? raw : fallback;
  } catch {
    return fallback;
  }
}

export function saveStoredSignalStrategyMode(mode: SignalStrategyMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  const safeMode: SignalStrategyMode = isValidSignalStrategyMode(mode) ? mode : 'AUTO';
  try {
    window.localStorage.setItem(SIGNAL_STRATEGY_MODE_STORAGE_KEY, safeMode);
    window.dispatchEvent(
      new CustomEvent<SignalStrategyMode>(SIGNAL_STRATEGY_MODE_CHANGE_EVENT, {
        detail: safeMode,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeMt5PriceOffset(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return roundPrice1(clamp(num, -50, 50));
}

export function loadStoredMt5PriceOffset(): number {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 0;
  }
  try {
    const raw = window.localStorage.getItem(MT5_PRICE_OFFSET_STORAGE_KEY);
    if (!raw) return 0;
    return sanitizeMt5PriceOffset(raw);
  } catch {
    return 0;
  }
}

export function saveStoredMt5PriceOffset(offsetUsd: number): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  const safe = sanitizeMt5PriceOffset(offsetUsd);
  try {
    window.localStorage.setItem(MT5_PRICE_OFFSET_STORAGE_KEY, String(safe));
    window.dispatchEvent(
      new CustomEvent<number>(MT5_PRICE_OFFSET_CHANGE_EVENT, {
        detail: safe,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function getRegimeScaleFloors(candles: RegimeCandle[]) {
  const refPrice = candles[candles.length - 1]?.close || candles[0]?.close || 100;
  if (refPrice >= 500) {
    return {
      minTr: 0.05,
      minAtr: 0.4,
      minSpan: 0.5,
      minPathEps: 0.0001,
    };
  }
  return {
    minTr: Math.max(1e-6, refPrice * 0.00001),
    minAtr: Math.max(1e-5, refPrice * 0.00012),
    minSpan: Math.max(1e-5, refPrice * 0.00015),
    minPathEps: Math.max(1e-7, refPrice * 1e-6),
  };
}

/**
 * Wilder's ATR(14) on OHLC candles.
 */
export function computeRegimeAtr14(candles: RegimeCandle[]): number {
  if (!Array.isArray(candles) || candles.length === 0) return 3.0;
  const floors = getRegimeScaleFloors(candles);
  if (candles.length === 1) {
    return Math.max(floors.minSpan, candles[0].high - candles[0].low);
  }
  const period = Math.min(14, candles.length - 1);
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trs.push(Math.max(floors.minTr, tr));
  }
  const slice = trs.slice(-period);
  const sum = slice.reduce((acc, v) => acc + v, 0);
  return Math.max(floors.minAtr, sum / Math.max(1, slice.length));
}

/**
 * Wilder ADX(14) with +DI14 and -DI14.
 */
export function computeWilderAdx14(candles: RegimeCandle[]): {
  adx14: number;
  plusDi14: number;
  minusDi14: number;
} {
  const period = 14;
  if (!Array.isArray(candles) || candles.length < period + 2) {
    return { adx14: 22, plusDi14: 20, minusDi14: 20 };
  }

  const floors = getRegimeScaleFloors(candles);
  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trList.push(Math.max(floors.minTr * 0.2, tr));
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 0; i < period; i++) {
    smoothTr += trList[i];
    smoothPlusDm += plusDmList[i];
    smoothMinusDm += minusDmList[i];
  }

  const dxValues: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDmList[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDmList[i];

    const plusDi = smoothTr > 0 ? (100 * smoothPlusDm) / smoothTr : 0;
    const minusDi = smoothTr > 0 ? (100 * smoothMinusDm) / smoothTr : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (100 * Math.abs(plusDi - minusDi)) / diSum : 0;
    dxValues.push(dx);
    lastPlusDi = plusDi;
    lastMinusDi = minusDi;
  }

  if (dxValues.length === 0) {
    return { adx14: 22, plusDi14: 20, minusDi14: 20 };
  }

  let adx: number;
  if (dxValues.length < period) {
    adx = dxValues.reduce((a, b) => a + b, 0) / dxValues.length;
  } else {
    adx = dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < dxValues.length; i++) {
      adx = (adx * (period - 1) + dxValues[i]) / period;
    }
  }

  return {
    adx14: Number(clamp(adx, 0, 100).toFixed(1)),
    plusDi14: Number(clamp(lastPlusDi, 0, 100).toFixed(1)),
    minusDi14: Number(clamp(lastMinusDi, 0, 100).toFixed(1)),
  };
}

/**
 * Kaufman Efficiency Ratio (ER) over N bars.
 * 0.00 = pure sideways chop, 1.00 = straight-line trend.
 */
export function computeEfficiencyRatio(candles: RegimeCandle[], period: number = 16): number {
  if (!Array.isArray(candles) || candles.length < 4) return 0.35;
  const floors = getRegimeScaleFloors(candles);
  const effPeriod = Math.min(period, candles.length - 1);
  const startIdx = candles.length - 1 - effPeriod;
  const netMove = Math.abs(candles[candles.length - 1].close - candles[startIdx].close);
  let pathSum = 0;
  for (let i = startIdx + 1; i < candles.length; i++) {
    pathSum += Math.abs(candles[i].close - candles[i - 1].close);
  }
  if (pathSum <= floors.minPathEps) return 0;
  return Number(clamp(netMove / pathSum, 0, 1).toFixed(2));
}

/**
 * Measures consecutive bar range overlap ratio over the most recent bars.
 * High overlap (>= 0.65) indicates sideways/choppy consolidation.
 */
export function computeCandleOverlapRatio(candles: RegimeCandle[], lookback: number = 14): number {
  if (!Array.isArray(candles) || candles.length < 3) return 0.5;
  const floors = getRegimeScaleFloors(candles);
  const slice = candles.slice(-Math.min(lookback + 1, candles.length));
  let overlappingPairs = 0;
  const pairs = slice.length - 1;
  for (let i = 1; i < slice.length; i++) {
    const prev = slice[i - 1];
    const cur = slice[i];
    const overlapLow = Math.max(prev.low, cur.low);
    const overlapHigh = Math.min(prev.high, cur.high);
    const overlap = Math.max(0, overlapHigh - overlapLow);
    const minSpan = Math.max(floors.minTr, Math.min(prev.high - prev.low, cur.high - cur.low));
    if (overlap / minSpan >= 0.35) {
      overlappingPairs++;
    }
  }
  return Number(clamp(overlappingPairs / Math.max(1, pairs), 0, 1).toFixed(2));
}

/**
 * Counts how many times close crosses the midpoint of the recent N-bar box.
 */
function computeMidlineCrossingsAndCompression(candles: RegimeCandle[], lookback: number = 24) {
  if (!Array.isArray(candles) || candles.length < 6) {
    return { crossings: 1, rangeToAtr: 6.0, insideBoxPct: 50 };
  }
  const floors = getRegimeScaleFloors(candles);
  const slice = candles.slice(-Math.min(lookback, candles.length));
  const hi = Math.max(...slice.map((c) => c.high));
  const lo = Math.min(...slice.map((c) => c.low));
  const mid = (hi + lo) / 2;
  const span = Math.max(floors.minSpan, hi - lo);
  const atr = computeRegimeAtr14(candles);
  const rangeToAtr = Number((span / Math.max(floors.minAtr, atr)).toFixed(2));

  let crossings = 0;
  let prevSide = slice[0].close >= mid ? 1 : -1;
  for (let i = 1; i < slice.length; i++) {
    const curSide = slice[i].close >= mid ? 1 : -1;
    if (curSide !== prevSide) {
      crossings++;
      prevSide = curSide;
    }
  }
  const lastClose = slice[slice.length - 1].close;
  const insideBoxPct = clamp(((lastClose - lo) / span) * 100, 0, 100);
  return { crossings, rangeToAtr, insideBoxPct };
}

/**
 * Evaluates whether the market is TRENDING, RANGING, or in TRANSITION,
 * and resolves the active execution engine ('SMC' vs 'SNR').
 */
export function classifyMarketRegime(params: {
  primaryCandles: RegimeCandle[];
  secondaryCandles?: RegimeCandle[];
  timeframeLabel: string;
  requestedStrategy?: SignalStrategyMode;
  amdPhase?: string | null;
  isImpulsiveMomentumWithoutChoch?: boolean;
  newsBreakoutGuard?: HighImpactNewsGuardState | null;
}): MarketRegimeAnalysis {
  const {
    primaryCandles,
    secondaryCandles = [],
    timeframeLabel,
    requestedStrategy = 'AUTO',
    amdPhase = null,
    isImpulsiveMomentumWithoutChoch = false,
    newsBreakoutGuard = null,
  } = params;

  const evalCandles =
    primaryCandles.length >= 16
      ? primaryCandles
      : secondaryCandles.length >= 16
      ? secondaryCandles
      : primaryCandles.length > 0
      ? primaryCandles
      : secondaryCandles;

  if (evalCandles.length < 10) {
    const activeMethod: ActiveSignalMethod = requestedStrategy === 'SNR' ? 'SNR' : 'SMC';
    return {
      regime: 'TRANSITION',
      requestedStrategy,
      activeMethod,
      timeframeLabel,
      adx14: 20,
      plusDi14: 20,
      minusDi14: 20,
      efficiencyRatio: 0.35,
      overlapRatio: 0.5,
      midlineCrossings: 1,
      rangeToAtr: 5.5,
      rangingScore: 50,
      trendScore: 50,
      badgeId: 'TRANSISI · DATA TERBATAS',
      badgeEn: 'TRANSITION · LIMITED DATA',
      summaryId: `Data candle ${timeframeLabel} terbatas; menggunakan mesin ${activeMethod}.`,
      summaryEn: `Limited ${timeframeLabel} candle history; using ${activeMethod} engine.`,
    };
  }

  const { adx14, plusDi14, minusDi14 } = computeWilderAdx14(evalCandles);
  const efficiencyRatio = computeEfficiencyRatio(evalCandles, 16);
  const overlapRatio = computeCandleOverlapRatio(evalCandles, 14);
  const { crossings, rangeToAtr, insideBoxPct } = computeMidlineCrossingsAndCompression(
    evalCandles,
    24
  );

  // If secondary candles exist (e.g. M15 alongside 1H), blend Efficiency Ratio lightly (30%) for responsiveness
  const secEr =
    secondaryCandles.length >= 16 ? computeEfficiencyRatio(secondaryCandles, 16) : efficiencyRatio;
  const blendedEr = Number((efficiencyRatio * 0.7 + secEr * 0.3).toFixed(2));

  // 1. ADX score (0..35 pts toward Ranging)
  const adxRangingPts =
    adx14 <= 18
      ? 35
      : adx14 >= 28
      ? 0
      : Math.round(((28 - adx14) / 10) * 35);

  // 2. Efficiency Ratio score (0..30 pts toward Ranging)
  const erRangingPts =
    blendedEr <= 0.18
      ? 30
      : blendedEr >= 0.44
      ? 0
      : Math.round(((0.44 - blendedEr) / 0.26) * 30);

  // 3. Candle Overlap score (0..20 pts toward Ranging)
  const overlapRangingPts =
    overlapRatio >= 0.72
      ? 20
      : overlapRatio <= 0.40
      ? 0
      : Math.round(((overlapRatio - 0.40) / 0.32) * 20);

  // 4. Mean-Reversion Oscillation & Box Compression (0..15 pts toward Ranging)
  let boxPts = 0;
  if (crossings >= 4) boxPts += 9;
  else if (crossings >= 3) boxPts += 6;
  else if (crossings === 2) boxPts += 3;

  if (rangeToAtr <= 6.8) boxPts += 4;
  else if (rangeToAtr <= 8.5) boxPts += 2;

  if (insideBoxPct >= 12 && insideBoxPct <= 88) boxPts += 2;
  boxPts = Math.min(15, boxPts);

  let rangingScore = adxRangingPts + erRangingPts + overlapRangingPts + boxPts;

  // AMD consolidation context bonus (mild)
  if (
    amdPhase === 'ACCUMULATION' ||
    amdPhase === 'DOUBLE_ACCUMULATION' ||
    amdPhase === 'POST_SWEEP_CONSOLIDATION'
  ) {
    rangingScore += 8;
  }

  // Impulsive one-way momentum strictly opposes Ranging classification
  if (isImpulsiveMomentumWithoutChoch) {
    rangingScore -= 28;
  }

  rangingScore = clamp(Math.round(rangingScore), 0, 100);
  const trendScore = 100 - rangingScore;

  let regime: MarketRegimeType;
  if (rangingScore >= 60) {
    regime = 'RANGING';
  } else if (rangingScore <= 44) {
    regime = 'TRENDING';
  } else {
    regime = 'TRANSITION';
  }

  // Determine active strategy method:
  // - Explicit SMC or SNR overrides AUTO.
  // - In AUTO mode: RANGING -> SNR (unless high-impact news breakout guard pauses SNR); TRENDING/TRANSITION -> SMC.
  let activeMethod: ActiveSignalMethod;
  if (requestedStrategy === 'SMC') {
    activeMethod = 'SMC';
  } else if (requestedStrategy === 'SNR') {
    activeMethod = 'SNR';
  } else {
    const autoWantsSnr =
      regime === 'RANGING' ||
      (regime === 'TRANSITION' && adx14 < 19 && blendedEr <= 0.24 && crossings >= 3);
    if (autoWantsSnr && newsBreakoutGuard?.shouldPauseSnr) {
      // Pre-news consolidation box: avoid fading imminent CPI/NFP/FOMC breakout with SNR!
      activeMethod = 'SMC';
    } else {
      activeMethod = autoWantsSnr ? 'SNR' : 'SMC';
    }
  }

  const badgeId =
    regime === 'RANGING'
      ? `RANGING / SIDEWAYS (${rangingScore}%) · ADX ${adx14.toFixed(0)}`
      : regime === 'TRENDING'
      ? `TRENDING (${trendScore}%) · ADX ${adx14.toFixed(0)}`
      : `TRANSISI (${trendScore}%/${rangingScore}%) · ADX ${adx14.toFixed(0)}`;

  const badgeEn =
    regime === 'RANGING'
      ? `RANGING / SIDEWAYS (${rangingScore}%) · ADX ${adx14.toFixed(0)}`
      : regime === 'TRENDING'
      ? `TRENDING (${trendScore}%) · ADX ${adx14.toFixed(0)}`
      : `TRANSITION (${trendScore}%/${rangingScore}%) · ADX ${adx14.toFixed(0)}`;

  const summaryId =
    activeMethod === 'SNR'
      ? `Market ${timeframeLabel} terdeteksi ${regime === 'RANGING' ? 'Sideways / Ranging' : 'konsolidasi'} (ADX ${adx14.toFixed(1)}, ER ${(blendedEr * 100).toFixed(0)}%, Overlap ${(overlapRatio * 100).toFixed(0)}%). Mesin SNR aktif membidik pantulan Support/Resistance multi-sentuh menuju Mid-Range.`
      : regime === 'RANGING' && newsBreakoutGuard?.shouldPauseSnr
      ? `Market ${timeframeLabel} sedang Ranging, tetapi News High-Impact (${newsBreakoutGuard.eventTitle}) segera rilis — mode AUTO menahan SNR mean-reversion untuk mencegah terjebak breakout.`
      : `Market ${timeframeLabel} terdeteksi ${regime === 'TRENDING' ? 'Trending terarah' : 'Transisi'} (ADX ${adx14.toFixed(1)}, ER ${(blendedEr * 100).toFixed(0)}%). Mesin SMC aktif membidik proximal Order Block + FVG searah struktur.`;

  const summaryEn =
    activeMethod === 'SNR'
      ? `${timeframeLabel} market is ${regime === 'RANGING' ? 'Sideways / Ranging' : 'consolidating'} (ADX ${adx14.toFixed(1)}, ER ${(blendedEr * 100).toFixed(0)}%, Overlap ${(overlapRatio * 100).toFixed(0)}%). SNR engine active targeting multi-touch Support/Resistance bounces to Mid-Range.`
      : regime === 'RANGING' && newsBreakoutGuard?.shouldPauseSnr
      ? `${timeframeLabel} market is Ranging, but High-Impact News (${newsBreakoutGuard.eventTitle}) is imminent — AUTO pauses SNR mean-reversion to avoid breakout traps.`
      : `${timeframeLabel} market is ${regime === 'TRENDING' ? 'Trending' : 'Transitioning'} (ADX ${adx14.toFixed(1)}, ER ${(blendedEr * 100).toFixed(0)}%). SMC engine active targeting proximal Order Block + FVG zones.`;

  return {
    regime,
    requestedStrategy,
    activeMethod,
    timeframeLabel,
    adx14,
    plusDi14,
    minusDi14,
    efficiencyRatio: blendedEr,
    overlapRatio,
    midlineCrossings: crossings,
    rangeToAtr,
    rangingScore,
    trendScore,
    badgeId,
    badgeEn,
    summaryId,
    summaryEn,
  };
}

/**
 * High-Impact Macro News Breakout Guard:
 * Detects imminent high-impact USD releases (CPI, NFP, FOMC, PCE, PPI, Retail Sales, GDP, Powell)
 * within [-15 min, +60 min] of `nowMs` where sideways SNR mean-reversion carries extreme breakout risk.
 */
const BREAKOUT_CATALYST_REGEX =
  /\b(cpi|nfp|non-?farm|fomc|federal funds|fed chair|powell|core pce|pce price|ppi|retail sales|gdp|ism manufacturing|ism services|unemployment rate|jolts|adp non-?farm)\b/i;

function formatWibTimeShort(ms: number): string {
  try {
    const t = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
    return `${t.replace('.', ':')} WIB`;
  } catch {
    return 'WIB';
  }
}

export function evaluateHighImpactNewsGuard(params: {
  events?: NewsCalendarEventLite[];
  nowMs?: number;
  preNewsWindowMinutes?: number;
  postNewsShockMinutes?: number;
}): HighImpactNewsGuardState {
  const {
    events = [],
    nowMs = Date.now(),
    preNewsWindowMinutes = 60,
    postNewsShockMinutes = 15,
  } = params;

  let nearestEvent: { title: string; iso: string; ms: number; diffMin: number } | null = null;

  for (const ev of events) {
    if (!ev || typeof ev.title !== 'string' || typeof ev.date !== 'string') continue;
    const isHigh = String(ev.impact || '').toLowerCase() === 'high';
    const isUsd = !ev.country || ev.country.toUpperCase() === 'USD';
    if (!isUsd) continue;
    if (!isHigh && !BREAKOUT_CATALYST_REGEX.test(ev.title)) continue;

    const evMs = new Date(ev.date).getTime();
    if (!Number.isFinite(evMs)) continue;

    const diffMin = (evMs - nowMs) / 60_000;
    if (diffMin >= -postNewsShockMinutes && diffMin <= preNewsWindowMinutes) {
      if (!nearestEvent || Math.abs(diffMin) < Math.abs(nearestEvent.diffMin)) {
        nearestEvent = { title: ev.title, iso: ev.date, ms: evMs, diffMin };
      }
    }
  }

  if (!nearestEvent) {
    return {
      isBreakoutRisk: false,
      shouldPauseSnr: false,
      eventTitle: null,
      eventIso: null,
      eventTimeWib: null,
      minutesUntilEvent: null,
      warningId: null,
      warningEn: null,
    };
  }

  const roundedMin = Math.round(nearestEvent.diffMin);
  const timeWib = formatWibTimeShort(nearestEvent.ms);
  const timingId =
    roundedMin > 0
      ? `dalam ${roundedMin} menit (${timeWib})`
      : roundedMin === 0
      ? `sedang rilis sekarang (${timeWib})`
      : `baru rilis ${Math.abs(roundedMin)} menit lalu (${timeWib})`;
  const timingEn =
    roundedMin > 0
      ? `in ${roundedMin} min (${timeWib})`
      : roundedMin === 0
      ? `releasing now (${timeWib})`
      : `released ${Math.abs(roundedMin)} min ago (${timeWib})`;

  return {
    isBreakoutRisk: true,
    shouldPauseSnr: true,
    eventTitle: nearestEvent.title,
    eventIso: nearestEvent.iso,
    eventTimeWib: timeWib,
    minutesUntilEvent: roundedMin,
    warningId: `Waspada Breakout News: ${nearestEvent.title} ${timingId}. Hindari limit SNR pantulan melawan lonjakan volatilitas; tunggu struktur pasca-news stabil.`,
    warningEn: `News Breakout Guard: ${nearestEvent.title} ${timingEn}. Avoid fading the range with SNR limits during news volatility; wait for post-release structure.`,
  };
}

/**
 * Detects Multi-Touch Support & Resistance zones across MTF & HTF candles.
 * Uses fractal swing clustering + non-adjacent touch counting + rejection wick weighting
 * and filters out freshly broken/invalidated zones.
 */
export function detectSnrZones(params: {
  spotPrice: number;
  tradingMode: 'SCALP' | 'SWING';
  candlesByTf: Record<string, RegimeCandle[]>;
  fallbackRangeLow: number;
  fallbackRangeHigh: number;
}): SnrRangeMap {
  const { spotPrice, tradingMode, candlesByTf, fallbackRangeLow, fallbackRangeHigh } = params;
  const isSwing = tradingMode === 'SWING';

  const tfPlan: Array<{ tf: string; label: string; weight: number; maxBars: number }> = isSwing
    ? [
        { tf: '4h', label: '4H', weight: 32, maxBars: 90 },
        { tf: '1day', label: 'D1', weight: 26, maxBars: 60 },
        { tf: '1h', label: '1H', weight: 18, maxBars: 96 },
      ]
    : [
        { tf: '15min', label: 'M15', weight: 30, maxBars: 96 },
        { tf: '1h', label: '1H', weight: 28, maxBars: 80 },
        { tf: '5min', label: 'M5', weight: 14, maxBars: 96 },
      ];

  const primaryBars = candlesByTf[tfPlan[0].tf] || candlesByTf[tfPlan[1].tf] || [];
  const atrRef = clamp(computeRegimeAtr14(primaryBars), isSwing ? 4.0 : 1.8, isSwing ? 22.0 : 12.0);
  const clusterTolerance = clamp(atrRef * 0.45, isSwing ? 1.8 : 0.9, isSwing ? 5.5 : 3.2);

  interface RawPivot {
    price: number;
    type: 'SUPPORT' | 'RESISTANCE';
    tfLabel: string;
    tfWeight: number;
    hasRejectionWick: boolean;
    recencyScore: number;
  }

  const pivots: RawPivot[] = [];

  for (const src of tfPlan) {
    const rawBars = candlesByTf[src.tf] || [];
    if (rawBars.length < 7) continue;
    const bars = rawBars.slice(-src.maxBars);
    const n = bars.length;

    for (let i = 2; i < n - 2; i++) {
      const c = bars[i];
      const barSpan = Math.max(0.05, c.high - c.low);
      const bodyHigh = Math.max(c.open, c.close);
      const bodyLow = Math.min(c.open, c.close);
      const upperWickRatio = (c.high - bodyHigh) / barSpan;
      const lowerWickRatio = (bodyLow - c.low) / barSpan;
      const recencyScore = (i / n) * 15;

      // Fractal Swing High (Resistance candidate)
      if (
        c.high >= bars[i - 1].high &&
        c.high >= bars[i - 2].high &&
        c.high >= bars[i + 1].high &&
        c.high >= bars[i + 2].high
      ) {
        pivots.push({
          price: c.high,
          type: 'RESISTANCE',
          tfLabel: src.label,
          tfWeight: src.weight,
          hasRejectionWick: upperWickRatio >= 0.30,
          recencyScore,
        });
      }

      // Fractal Swing Low (Support candidate)
      if (
        c.low <= bars[i - 1].low &&
        c.low <= bars[i - 2].low &&
        c.low <= bars[i + 1].low &&
        c.low <= bars[i + 2].low
      ) {
        pivots.push({
          price: c.low,
          type: 'SUPPORT',
          tfLabel: src.label,
          tfWeight: src.weight,
          hasRejectionWick: lowerWickRatio >= 0.30,
          recencyScore,
        });
      }
    }
  }

  // Cluster pivots by type within clusterTolerance
  const buildClustersForType = (type: 'SUPPORT' | 'RESISTANCE'): SnrZoneCluster[] => {
    const typed = pivots
      .filter((p) => p.type === type)
      .sort((a, b) => a.price - b.price);

    const groups: RawPivot[][] = [];
    for (const p of typed) {
      const lastGroup = groups[groups.length - 1];
      if (!lastGroup) {
        groups.push([p]);
        continue;
      }
      const groupAvg = lastGroup.reduce((sum, x) => sum + x.price, 0) / lastGroup.length;
      if (Math.abs(p.price - groupAvg) <= clusterTolerance) {
        lastGroup.push(p);
      } else {
        groups.push([p]);
      }
    }

    const clusters: SnrZoneCluster[] = [];
    const checkBars = primaryBars.slice(-72);
    const recentBars = primaryBars.slice(-5);

    for (const grp of groups) {
      const prices = grp.map((x) => x.price);
      const rawLow = Math.min(...prices);
      const rawHigh = Math.max(...prices);
      const center = prices.reduce((a, b) => a + b, 0) / prices.length;
      const halfPad = Math.max(0.35, Math.min(clusterTolerance * 0.45, atrRef * 0.22));
      const zoneLow = roundPrice2(Math.min(rawLow, center - halfPad));
      const zoneHigh = roundPrice2(Math.max(rawHigh, center + halfPad));

      // Verify clean non-adjacent touches on primaryBars (spacing >= 4 bars)
      let barTouchCount = 0;
      let barRejectionWicks = 0;
      let lastTouchIdx = -10;
      const touchMargin = clusterTolerance * 0.35;

      for (let i = 0; i < checkBars.length; i++) {
        const b = checkBars[i];
        const bSpan = Math.max(0.05, b.high - b.low);
        const bodyHi = Math.max(b.open, b.close);
        const bodyLo = Math.min(b.open, b.close);
        if (type === 'SUPPORT') {
          const touched = b.low <= zoneHigh + touchMargin && b.low >= zoneLow - touchMargin * 1.4;
          const held = b.close >= zoneLow - atrRef * 0.15;
          if (touched && held && i - lastTouchIdx >= 4) {
            barTouchCount++;
            lastTouchIdx = i;
            if ((bodyLo - b.low) / bSpan >= 0.30) barRejectionWicks++;
          }
        } else {
          const touched = b.high >= zoneLow - touchMargin && b.high <= zoneHigh + touchMargin * 1.4;
          const held = b.close <= zoneHigh + atrRef * 0.15;
          if (touched && held && i - lastTouchIdx >= 4) {
            barTouchCount++;
            lastTouchIdx = i;
            if ((b.high - bodyHi) / bSpan >= 0.30) barRejectionWicks++;
          }
        }
      }

      // Check whether the zone is structurally valid relative to current spotPrice
      // Support must sit below spotPrice (proximalEdge <= spotPrice - 0.5); Resistance above spotPrice.
      const proximalEdge = type === 'SUPPORT' ? zoneHigh : zoneLow;
      const distalEdge = type === 'SUPPORT' ? zoneLow : zoneHigh;
      const distFromSpot = type === 'SUPPORT' ? spotPrice - proximalEdge : proximalEdge - spotPrice;
      if (distFromSpot < 0.8 || distFromSpot > (isSwing ? 45.0 : 30.0)) {
        continue;
      }

      // Reject freshly broken S/R zones (2+ recent full-body closes decisively past the distal edge)
      const breakThreshold = atrRef * 0.4;
      const brokenCount = recentBars.filter((b) =>
        type === 'SUPPORT' ? b.close < zoneLow - breakThreshold : b.close > zoneHigh + breakThreshold
      ).length;
      if (brokenCount >= 2) continue;

      // Count distinct primary-TF touches cleanly (never inflate by summing M5+M15+1H copies of the same swing)
      const primaryTfPivots = grp.filter((g) => g.tfLabel === tfPlan[0].label).length;
      const distinctTfsCount = new Set(grp.map((g) => g.tfLabel)).size;
      const touchCount = Math.max(1, barTouchCount > 0 ? barTouchCount : primaryTfPivots || 1);
      const rejectionWickCount = barRejectionWicks > 0 ? barRejectionWicks : grp.filter((g) => g.hasRejectionWick).length;
      const bestTf = grp.reduce((best, cur) => (cur.tfWeight > best.tfWeight ? cur : best), grp[0]);
      const maxRecency = Math.max(...grp.map((g) => g.recencyScore));

      // Score rewards multi-touch (>= 2 touches), multi-TF confluence, rejection wicks, and reasonable proximity
      const multiTouchBonus = touchCount >= 3 ? 42 : touchCount === 2 ? 26 : 0;
      const multiTfBonus = distinctTfsCount >= 3 ? 22 : distinctTfsCount === 2 ? 12 : 0;
      const proximityBonus = distFromSpot <= atrRef * 3.5 ? 16 : distFromSpot <= atrRef * 5.5 ? 8 : 0;
      const strengthScore = Math.round(
        Math.min(touchCount, 8) * 22 +
          multiTouchBonus +
          multiTfBonus +
          Math.min(rejectionWickCount, 6) * 10 +
          bestTf.tfWeight +
          maxRecency +
          proximityBonus
      );

      clusters.push({
        type,
        zoneLow,
        zoneHigh,
        centerPrice: roundPrice2(center),
        proximalEdge: roundPrice2(proximalEdge),
        distalEdge: roundPrice2(distalEdge),
        touchCount,
        rejectionWickCount,
        strengthScore,
        sourceTf: bestTf.tfLabel,
        isFallbackRange: false,
      });
    }

    return clusters.sort((a, b) => b.strengthScore - a.strengthScore);
  };

  const supportZones = buildClustersForType('SUPPORT');
  const resistanceZones = buildClustersForType('RESISTANCE');

  const safeFallbackLow = Math.min(fallbackRangeLow, spotPrice - Math.max(4.0, atrRef * 1.6));
  const safeFallbackHigh = Math.max(fallbackRangeHigh, spotPrice + Math.max(4.0, atrRef * 1.6));

  const majorSupport: SnrZoneCluster =
    supportZones[0] || {
      type: 'SUPPORT',
      zoneLow: roundPrice2(safeFallbackLow),
      zoneHigh: roundPrice2(safeFallbackLow + clamp(atrRef * 0.35, 0.8, 2.2)),
      centerPrice: roundPrice2(safeFallbackLow + clamp(atrRef * 0.18, 0.4, 1.1)),
      proximalEdge: roundPrice2(safeFallbackLow + clamp(atrRef * 0.35, 0.8, 2.2)),
      distalEdge: roundPrice2(safeFallbackLow),
      touchCount: 2,
      rejectionWickCount: 1,
      strengthScore: 55,
      sourceTf: tfPlan[0].label,
      isFallbackRange: true,
    };

  const majorResistance: SnrZoneCluster =
    resistanceZones[0] || {
      type: 'RESISTANCE',
      zoneLow: roundPrice2(safeFallbackHigh - clamp(atrRef * 0.35, 0.8, 2.2)),
      zoneHigh: roundPrice2(safeFallbackHigh),
      centerPrice: roundPrice2(safeFallbackHigh - clamp(atrRef * 0.18, 0.4, 1.1)),
      proximalEdge: roundPrice2(safeFallbackHigh - clamp(atrRef * 0.35, 0.8, 2.2)),
      distalEdge: roundPrice2(safeFallbackHigh),
      touchCount: 2,
      rejectionWickCount: 1,
      strengthScore: 55,
      sourceTf: tfPlan[0].label,
      isFallbackRange: true,
    };

  const secondarySupport =
    supportZones.find((z) => Math.abs(z.centerPrice - majorSupport.centerPrice) >= Math.max(2.5, atrRef * 0.7)) ||
    null;
  const secondaryResistance =
    resistanceZones.find(
      (z) => Math.abs(z.centerPrice - majorResistance.centerPrice) >= Math.max(2.5, atrRef * 0.7)
    ) || null;

  const rangeLow = roundPrice2(Math.min(majorSupport.zoneLow, safeFallbackLow));
  const rangeHigh = roundPrice2(Math.max(majorResistance.zoneHigh, safeFallbackHigh));
  const rangeSpanUsd = Math.max(4.0, roundPrice2(rangeHigh - rangeLow));
  const midRange = roundPrice2((majorSupport.proximalEdge + majorResistance.proximalEdge) / 2);

  return {
    majorSupport,
    secondarySupport,
    majorResistance,
    secondaryResistance,
    rangeLow,
    rangeHigh,
    midRange,
    rangeSpanUsd,
    atrRef,
    supportZones,
    resistanceZones,
  };
}

export interface BuiltSnrSetupCard {
  id: string;
  direction: 'BUY' | 'SELL';
  tier: 'A_PLUS' | 'B_STANDARD' | 'HIGH_RISK';
  headerTitle: string;
  isActiveNow: boolean;
  entryLimit: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  slPips: number;
  slPoints: number;
  tp1: number;
  tp1Pips: number;
  tp1RrLabel: string;
  tp2: number;
  tp2RrLabel: string;
  tpMax: number;
  tpMaxRrLabel: string;
  strategyMethod: 'SNR';
  sourceTf: string;
  touchCount: number;
}

/**
 * Generates 3 deterministic SNR Mean-Reversion Limit Setups for BUY (Support) or SELL (Resistance):
 * 1. A_PLUS: Proximal Multi-Touch Bounce (front lip of Major Support / Resistance + spread buffer)
 * 2. B_STANDARD: SFP / Stop-Hunt Fakeout Reversal (outer edge sweep catch)
 * 3. HIGH_RISK: Internal Secondary S/R Bounce (closer tactical fade inside the range)
 */
export function buildSnrLimitGroupsForSide(params: {
  side: 'BUY' | 'SELL';
  spotPrice: number;
  tradingMode: 'SCALP' | 'SWING';
  snrMap: SnrRangeMap;
  isNewsPaused: boolean;
  isRecommendedSide: boolean;
}): BuiltSnrSetupCard[] {
  const { side, spotPrice, tradingMode, snrMap, isNewsPaused, isRecommendedSide } = params;
  const isBuy = side === 'BUY';
  const isSwing = tradingMode === 'SWING';
  const atr = snrMap.atrRef;
  const SLIPPAGE_BUFFER_USD = 0.2;
  const SLIPPAGE_POINTS = 20;

  const anchorZone = isBuy ? snrMap.majorSupport! : snrMap.majorResistance!;
  const oppositeZone = isBuy ? snrMap.majorResistance! : snrMap.majorSupport!;
  const secondaryZone = isBuy ? snrMap.secondarySupport : snrMap.secondaryResistance;

  const minDistFromSpot = isSwing ? 2.5 : 1.5;
  const spreadFrontRunUsd = isBuy ? 0.3 : 0.2;

  // 1. Setup A+ — Proximal Edge of Major Support (BUY) / Major Resistance (SELL)
  const rawEntryAPlus = isBuy
    ? Math.min(spotPrice - minDistFromSpot, anchorZone.proximalEdge + spreadFrontRunUsd)
    : Math.max(spotPrice + minDistFromSpot, anchorZone.proximalEdge - spreadFrontRunUsd);
  const entryAPlus = roundPrice1(rawEntryAPlus);

  // 2. Setup B — SFP / Stop-Hunt Fakeout (outer edge of major S/R + slight liquidity sweep)
  const sfpOffset = clamp(atr * 0.55, isSwing ? 2.8 : 1.6, isSwing ? 7.0 : 4.2);
  const rawEntryB = isBuy
    ? Math.min(entryAPlus - Math.max(2.0, atr * 0.5), anchorZone.distalEdge - sfpOffset * 0.45)
    : Math.max(entryAPlus + Math.max(2.0, atr * 0.5), anchorZone.distalEdge + sfpOffset * 0.45);
  const entryB = roundPrice1(rawEntryB);

  // 3. Setup High Risk — Internal / Secondary S/R closer to spot (shallow range bounce)
  let rawEntryHr: number;
  if (
    secondaryZone &&
    (isBuy
      ? secondaryZone.proximalEdge > entryAPlus + 1.5 && secondaryZone.proximalEdge < spotPrice - minDistFromSpot
      : secondaryZone.proximalEdge < entryAPlus - 1.5 && secondaryZone.proximalEdge > spotPrice + minDistFromSpot)
  ) {
    rawEntryHr = isBuy
      ? secondaryZone.proximalEdge + spreadFrontRunUsd
      : secondaryZone.proximalEdge - spreadFrontRunUsd;
  } else {
    const midStep = Math.max(minDistFromSpot, Math.abs(spotPrice - entryAPlus) * 0.52);
    rawEntryHr = isBuy
      ? Math.min(spotPrice - minDistFromSpot, Math.max(entryAPlus + 1.8, spotPrice - midStep))
      : Math.max(spotPrice + minDistFromSpot, Math.min(entryAPlus - 1.8, spotPrice + midStep));
  }
  // Ensure High Risk stays cleanly closer to spot than A+ (unless A+ is already right next to spot)
  const entryHr = roundPrice1(
    isBuy
      ? Math.min(spotPrice - minDistFromSpot, Math.max(entryAPlus + 1.5, rawEntryHr))
      : Math.max(spotPrice + minDistFromSpot, Math.min(entryAPlus - 1.5, rawEntryHr))
  );

  const buildCard = (opts: {
    id: string;
    tier: 'A_PLUS' | 'B_STANDARD' | 'HIGH_RISK';
    headerTitle: string;
    entry: number;
    zoneLow: number;
    zoneHigh: number;
    sourceTf: string;
    touchCount: number;
    isActiveNow: boolean;
  }): BuiltSnrSetupCard => {
    const { id, tier, headerTitle, entry, zoneLow, zoneHigh, sourceTf, touchCount, isActiveNow } =
      opts;

    // Risk / SL: Place beyond distal S/R edge + ATR buffer, clamped to disciplined XAUUSD scalping risk [35p..70p]
    const zoneRiskBase = isBuy
      ? entry - zoneLow + clamp(atr * 0.45, 1.2, 3.2)
      : zoneHigh - entry + clamp(atr * 0.45, 1.2, 3.2);
    const riskBaseUsd = roundPrice1(
      clamp(zoneRiskBase, isSwing ? 4.5 : 3.5, isSwing ? 8.5 : 7.0)
    );
    const totalSlOffsetUsd = riskBaseUsd + SLIPPAGE_BUFFER_USD;
    const stopLoss = roundPrice1(isBuy ? entry - totalSlOffsetUsd : entry + totalSlOffsetUsd);
    const slPips = Math.round(riskBaseUsd * 10);

    // Opposite range boundary for mean-reversion TP mapping
    const oppositeTarget = isBuy ? oppositeZone.proximalEdge : oppositeZone.proximalEdge;
    const distToOpposite = isBuy ? oppositeTarget - entry : entry - oppositeTarget;

    // TP 1: Mid-Range Equilibrium (at least 1:1 or 0.9R if range is narrow, capped <= 75% of range)
    const distToMid = isBuy ? snrMap.midRange - entry : entry - snrMap.midRange;
    const tp1DistUsd =
      distToMid >= riskBaseUsd * 0.85 && distToMid <= Math.max(riskBaseUsd * 1.4, distToOpposite * 0.65)
        ? roundPrice1(distToMid)
        : roundPrice1(Math.max(riskBaseUsd, distToOpposite * 0.48));
    const tp1 = roundPrice1(isBuy ? entry + tp1DistUsd : entry - tp1DistUsd);
    const tp1Pips = Math.round(tp1DistUsd * 10);
    const tp1RrNum = Math.max(0.8, Math.round((tp1DistUsd / riskBaseUsd) * 10) / 10);
    const tp1RrLabel = `1:${Number.isInteger(tp1RrNum) ? tp1RrNum.toFixed(0) : tp1RrNum.toFixed(1)}`;

    // TP 2: Healthy 1:2.0 target (~100-140 pips in scalping) bounded inside opposite range wall
    // Prevents unrealistic 1:5 mean-reversion targets that reverse into SL before filling
    const tp2IdealDist = Math.min(
      Math.max(distToOpposite * 0.85, riskBaseUsd * 2.0),
      isSwing ? riskBaseUsd * 2.8 : riskBaseUsd * 2.2
    );
    const tp2MaxCap = isSwing
      ? Math.max(riskBaseUsd * 2.5, Math.min(28.0, distToOpposite * 0.90))
      : Math.max(riskBaseUsd * 2.0, Math.min(riskBaseUsd * 2.3, Math.max(riskBaseUsd * 2.0, distToOpposite * 0.88)));
    const tp2DistUsd = roundPrice1(clamp(tp2IdealDist, riskBaseUsd * 1.6, tp2MaxCap));
    const tp2 = roundPrice1(isBuy ? entry + tp2DistUsd : entry - tp2DistUsd);
    const tp2RrNum = Math.max(1.5, Math.round((tp2DistUsd / riskBaseUsd) * 10) / 10);
    const tp2RrLabel = `1:${Number.isInteger(tp2RrNum) ? tp2RrNum.toFixed(0) : tp2RrNum.toFixed(1)}`;

    // TP Max: Full opposite range boundary + breakout liquidity extension (minimum > TP2)
    const tpMaxDistRaw = Math.max(
      distToOpposite + clamp(atr * 0.5, 1.5, 4.0),
      tp2DistUsd + Math.max(3.5, riskBaseUsd * 0.8),
      riskBaseUsd * 2.5
    );
    const tpMaxCap = Math.max(riskBaseUsd * 5.5, tp2DistUsd + 10.0);
    const tpMaxDistUsd = roundPrice1(clamp(tpMaxDistRaw, tp2DistUsd + 2.5, tpMaxCap));
    const tpMax = roundPrice1(isBuy ? entry + tpMaxDistUsd : entry - tpMaxDistUsd);
    const tpMaxRrNum = Math.max(2.5, Math.round((tpMaxDistUsd / riskBaseUsd) * 2) / 2);
    const tpMaxRrLabel = `1:${Number.isInteger(tpMaxRrNum) ? tpMaxRrNum.toFixed(0) : tpMaxRrNum.toFixed(1)}`;

    return {
      id,
      direction: side,
      tier,
      headerTitle,
      isActiveNow,
      entryLimit: entry,
      entryZoneLow: roundPrice1(zoneLow),
      entryZoneHigh: roundPrice1(zoneHigh),
      stopLoss,
      slPips,
      slPoints: SLIPPAGE_POINTS,
      tp1,
      tp1Pips,
      tp1RrLabel,
      tp2,
      tp2RrLabel,
      tpMax,
      tpMaxRrLabel,
      strategyMethod: 'SNR',
      sourceTf,
      touchCount,
    };
  };

  const prefix = isBuy ? 'Buy Limit' : 'Sell Limit';
  const roleLabel = isBuy ? 'SNR Support' : 'SNR Resistance';

  return [
    buildCard({
      id: `${side.toLowerCase()}-snr-a-plus`,
      tier: 'A_PLUS',
      headerTitle: `${prefix} A+ (${roleLabel})`,
      entry: entryAPlus,
      zoneLow: anchorZone.zoneLow,
      zoneHigh: anchorZone.zoneHigh,
      sourceTf: anchorZone.sourceTf,
      touchCount: anchorZone.touchCount,
      isActiveNow: !isNewsPaused && isRecommendedSide,
    }),
    buildCard({
      id: `${side.toLowerCase()}-snr-b-sfp`,
      tier: 'B_STANDARD',
      headerTitle: `${prefix} B (SNR Fakeout / SFP)`,
      entry: entryB,
      zoneLow: isBuy ? entryB - clamp(atr * 0.35, 0.8, 2.0) : anchorZone.zoneLow,
      zoneHigh: isBuy ? anchorZone.zoneHigh : entryB + clamp(atr * 0.35, 0.8, 2.0),
      sourceTf: anchorZone.sourceTf,
      touchCount: anchorZone.touchCount,
      isActiveNow: !isNewsPaused && !isRecommendedSide,
    }),
    buildCard({
      id: `${side.toLowerCase()}-snr-high-risk`,
      tier: 'HIGH_RISK',
      headerTitle: `${prefix} High Risk (SNR Internal)`,
      entry: entryHr,
      zoneLow: secondaryZone ? secondaryZone.zoneLow : entryHr - 1.0,
      zoneHigh: secondaryZone ? secondaryZone.zoneHigh : entryHr + 1.0,
      sourceTf: secondaryZone ? secondaryZone.sourceTf : anchorZone.sourceTf,
      touchCount: secondaryZone ? secondaryZone.touchCount : 1,
      isActiveNow: false,
    }),
  ];
}
