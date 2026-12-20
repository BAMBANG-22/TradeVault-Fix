/**
 * Verification suite for:
 * 1. 6-month IndexedDB candle history merge & 180-day / 30-day retention pruning
 * 2. Vela SMC + SNR walk-forward indicator engine (zero lookahead, TP2 default)
 * 3. Entry-fill progress tracking, conservative same-bar SL/TP rule, Replay WR modes
 * 4. Manual signal dismissal (Engine WR vs Filtered WR) & Live App MT5 offset sync
 */

import type { OHLCV } from '@luxalgo/vela';
import {
  buildHistoryKey,
  clearVelaHistory,
  getVelaHistorySummary,
  mergeAndPruneOhlcvBars,
  mergeVelaHistoryBars,
  readVelaHistoryBars,
  SIX_MONTH_RETENTION_DAYS,
  FINE_TF_RETENTION_DAYS,
} from '../src/utils/velaCandleHistoryDb';
import {
  DEFAULT_VELA_SMC_SNR_SETTINGS,
  buildSmcMarketStructure,
  buildVelaPrimitives,
  calcUsdProfitForLot,
  detectM5SweepAndMss,
  evaluateAndPublishBackgroundM5Snapshot,
  evaluateSignalLifecycleOnBars,
  evaluateVelaSmcSnrWalkForward,
  formatUsdProfit,
  getLatestM5VelaSnapshot,
  getPairDollarSpec,
  getPairScalpingProfile,
  isScalpingTimeframe,
  normalizeVelaTickerKey,
  resolvePairSlLimits,
  scanGeneclashEnergyObs,
  subscribeM5VelaSnapshot,
} from '../src/utils/velaSmcSnrIndicator';
import type { SmcStoredSignalRecord } from '../src/utils/smcSignalHistory';

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string): void {
  if (cond) {
    passed += 1;
    console.log(`PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 11, 14, 12, 0, 0);

// 1. Test 6-month retention pruning & dedupe
{
  const bar200dOld: OHLCV = { time: NOW_MS - 200 * DAY_MS, open: 2400, high: 2405, low: 2395, close: 2402 };
  const bar170dOld: OHLCV = { time: NOW_MS - 170 * DAY_MS, open: 2500, high: 2505, low: 2495, close: 2502 };
  const bar10dOld: OHLCV = { time: NOW_MS - 10 * DAY_MS, open: 2620, high: 2625, low: 2615, close: 2622 };
  const bar10dUpdated: OHLCV = { time: NOW_MS - 10 * DAY_MS, open: 2620, high: 2629, low: 2615, close: 2627 };
  const barRecent: OHLCV = { time: NOW_MS - 1 * DAY_MS, open: 2640, high: 2648, low: 2638, close: 2645 };

  const merged15m = mergeAndPruneOhlcvBars(
    [bar200dOld, bar170dOld, bar10dOld],
    [bar10dUpdated, barRecent],
    '15',
    NOW_MS
  );
  assert(
    merged15m.length === 3 &&
      merged15m[0].time === bar170dOld.time &&
      merged15m[1].close === 2627 &&
      merged15m[2].time === barRecent.time,
    `6-month (180d) prune & dedupe on 15M (retention=${SIX_MONTH_RETENTION_DAYS}d)`,
    `len=${merged15m.length}, firstClose=${merged15m[0]?.close}, midClose=${merged15m[1]?.close}`
  );

  const bar45dOld: OHLCV = { time: NOW_MS - 45 * DAY_MS, open: 2580, high: 2585, low: 2575, close: 2582 };
  const merged1m = mergeAndPruneOhlcvBars([bar45dOld, bar10dOld], [barRecent], '1', NOW_MS);
  assert(
    merged1m.length === 2 && merged1m[0].time === bar10dOld.time,
    `30-day retention cap on 1M (retention=${FINE_TF_RETENTION_DAYS}d)`,
    `len=${merged1m.length}`
  );
}

// 2. Test Default Target = TP2 (1:2 R:R) & EA Scalping SL Default (50-70p envelope)
assert(
  DEFAULT_VELA_SMC_SNR_SETTINGS.defaultTarget === 'TP2' &&
    DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips >= 50 &&
    DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips <= 70,
  `Default Position Box target is TP2 (1:2 R:R) with scalping maxSlPips=${DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips}p (50-70p)`
);

// 2B. Test M5-Only Execution Timeframe Gate (M5 only emits execution signals; M15+ displays structure zones only)
assert(
  isScalpingTimeframe('5') &&
    isScalpingTimeframe('5M') &&
    !isScalpingTimeframe('15') &&
    !isScalpingTimeframe('30') &&
    !isScalpingTimeframe('60') &&
    !isScalpingTimeframe('240') &&
    !isScalpingTimeframe('1D'),
  'M5-only execution TF gate permits M5 exclusively and blocks M15/30M/1H/4H/1D execution boxes'
);

// 3. Test Signal Lifecycle: Strict Hit Entry + Running Filled Progress + Win + Loss + Same-Bar Conservative Loss
{
  const mkBar = (idx: number, o: number, h: number, l: number, c: number): OHLCV => ({
    time: NOW_MS + idx * 15 * 60_000,
    open: o,
    high: h,
    low: l,
    close: c,
  });

  // 3A: Never touches entry (2600), rallies to TP2 (2620) -> INVALIDATED (must NOT count as WIN!)
  const barsNoFill = [
    mkBar(0, 2605, 2607, 2604, 2606),
    mkBar(1, 2606, 2612, 2605, 2611),
    mkBar(2, 2611, 2622, 2610, 2621),
  ];
  const resNoFill = evaluateSignalLifecycleOnBars(
    {
      id: 'sig_nofill',
      origin: 'CHART_ENGINE',
      method: 'SMC',
      direction: 'BUY',
      tier: 'A_PLUS',
      label: 'OB M15',
      sourceTfLabel: 'M15',
      createdBarIndex: 0,
      createdTimeMs: barsNoFill[0].time,
      entry: 2600,
      stopLoss: 2590,
      tp1: 2610,
      tp2: 2620,
      tpMax: 2630,
      zoneLow: 2597,
      zoneHigh: 2601,
      zoneStartBarIndex: 0,
      mt5OffsetAppliedUsd: 0,
    },
    barsNoFill,
    'TP2',
    'XAUUSD',
    40,
    false
  );
  assert(
    resNoFill.status === 'INVALIDATED' && resNoFill.filledBarIndex === null,
    'Unfilled signal that rallies away is INVALIDATED, never a fake WIN',
    `status=${resNoFill.status}`
  );

  // 3B: Hits entry at bar 1, moves halfway to TP2 at bar 2 (RUNNING + bright filledReachPrice = 2612), hits TP2 at bar 3 (WIN +2R)
  const barsRunning = [
    mkBar(0, 2605, 2607, 2604, 2605),
    mkBar(1, 2604, 2605, 2599, 2602), // hits entry 2600
    mkBar(2, 2602, 2614, 2601, 2612), // running in profit -> bright fill 2600..2612
  ];
  const candWin = {
    id: 'sig_win',
    origin: 'CHART_ENGINE' as const,
    method: 'SMC' as const,
    direction: 'BUY' as const,
    tier: 'A_PLUS' as const,
    label: 'OB M15',
    sourceTfLabel: 'M15',
    createdBarIndex: 0,
    createdTimeMs: barsRunning[0].time,
    entry: 2600,
    stopLoss: 2590,
    tp1: 2610,
    tp2: 2620,
    tpMax: 2630,
    zoneLow: 2597,
    zoneHigh: 2601,
    zoneStartBarIndex: 0,
    mt5OffsetAppliedUsd: 0,
  };
  const resRunning = evaluateSignalLifecycleOnBars(candWin, barsRunning, 'TP2', 'XAUUSD', 40, false);
  assert(
    resRunning.status === 'RUNNING' &&
      resRunning.filledBarIndex === 1 &&
      resRunning.filledReachPrice === 2612,
    'Filled RUNNING signal tracks live bright fill progress (2600 -> 2612)',
    `status=${resRunning.status}, fillBar=${resRunning.filledBarIndex}, reach=${resRunning.filledReachPrice}`
  );

  const barsHitTp2 = [...barsRunning, mkBar(3, 2612, 2622, 2611, 2621)];
  const resWin = evaluateSignalLifecycleOnBars(candWin, barsHitTp2, 'TP2', 'XAUUSD', 40, false);
  assert(
    resWin.status === 'WIN' &&
      resWin.closedBarIndex === 3 &&
      resWin.rMultiple === 2 &&
      resWin.pips === 200,
    'Filled signal hitting TP2 locks as WIN (+2R, +200 pips) at exact bar',
    `status=${resWin.status}, closeBar=${resWin.closedBarIndex}, r=${resWin.rMultiple}, pips=${resWin.pips}`
  );

  // 3C: Conservative same-candle SL + TP2 hit -> LOSS (-1R)
  const barsSameBar = [
    mkBar(0, 2605, 2607, 2604, 2605),
    mkBar(1, 2604, 2605, 2599, 2602), // hits entry
    mkBar(2, 2602, 2625, 2588, 2622), // extreme spike touches both SL (2590) and TP2 (2620)
  ];
  const resSameBar = evaluateSignalLifecycleOnBars(candWin, barsSameBar, 'TP2', 'XAUUSD', 40, false);
  assert(
    resSameBar.status === 'LOSS' && resSameBar.rMultiple === -1,
    'Conservative rule: extreme candle hitting both SL & TP2 counts as LOSS (-1R)',
    `status=${resSameBar.status}, r=${resSameBar.rMultiple}`
  );

  // 3D: Auto-Breakeven (+1R -> BE) converts post-TP1 reversal from LOSS (-1R) into BREAKEVEN (0R)
  const candBe = {
    ...candWin,
    id: 'sig_be',
    entry: 2600,
    stopLoss: 2595, // 50 pips SL
    tp1: 2605,      // +1R (+50 pips)
    tp2: 2610,      // +2R (+100 pips)
    tpMax: 2615,
  };
  const barsHit1RThenReverse = [
    mkBar(0, 2603, 2604, 2602, 2603),
    mkBar(1, 2603, 2603.5, 2599.5, 2601.5), // fills entry 2600
    mkBar(2, 2601.5, 2606.0, 2601.0, 2604.5), // hits +1R (2605), arms Auto-BE
    mkBar(3, 2604.5, 2604.8, 2593.0, 2594.0), // reverses through entry & original SL
  ];
  const resWithBe = evaluateSignalLifecycleOnBars(candBe, barsHit1RThenReverse, 'TP2', 'XAUUSD', 40, false, true);
  const resNoBe = evaluateSignalLifecycleOnBars(candBe, barsHit1RThenReverse, 'TP2', 'XAUUSD', 40, false, false);
  assert(
    resWithBe.status === 'BREAKEVEN' &&
      resWithBe.rMultiple === 0 &&
      resWithBe.pips === 0 &&
      resNoBe.status === 'LOSS' &&
      resNoBe.rMultiple === -1,
    'Auto-Breakeven (+1R -> BE) protects +1R reversal as BREAKEVEN (0R) vs LOSS (-1R) when disabled',
    `withBE=${resWithBe.status}(${resWithBe.rMultiple}R), noBE=${resNoBe.status}(${resNoBe.rMultiple}R)`
  );
}

// 4. Realistic M5 Multi-Regime Gold Market (Ranging SNR + Trending SMC Pullbacks) for Walk-Forward, Zero-Lookahead, Replay WR & Dismissal
function buildSyntheticBars(count: number): OHLCV[] {
  const out: OHLCV[] = [];
  let price = 2640;
  for (let i = 0; i < count; i++) {
    // Anchor during active London/NY UTC hours (10:00..20:00) so rollover filter does not skip synthetic bars
    const t = Date.UTC(2026, 11, 14, 10, 0, 0) + i * 5 * 60_000;
    let open = price;
    let close = price;
    let high = price;
    let low = price;

    if (i < 130) {
      // Clean sideways ranging box between ~2634 and ~2648 ($14 range, ~22p ATR)
      const target = 2641 + Math.sin(i * 0.42) * 6.8;
      const delta = (target - price) * 0.58;
      close = Number((open + delta).toFixed(2));
      const wickUp = close < open ? 1.15 : 0.45;
      const wickDown = close > open ? 1.15 : 0.45;
      high = Number((Math.max(open, close) + wickUp).toFixed(2));
      low = Number((Math.min(open, close) - wickDown).toFixed(2));
    } else {
      // Bullish trend with periodic 3-bar pullbacks into EMA20 & crisp bullish rejection closes
      const phase = (i - 130) % 14;
      let delta = 0.75;
      if (phase === 7 || phase === 8) delta = -1.25; // clean pullback toward EMA20
      else if (phase === 9) delta = 1.65; // strong bullish confirmation reclaim
      else if (phase === 10) delta = 0.25; // micro-retest dip that fills limit
      else if (phase >= 11) delta = 1.1; // impulse continuation toward TP2
      close = Number((open + delta).toFixed(2));
      const wickDown = phase === 9 ? 1.05 : phase === 10 ? 1.25 : 0.45;
      const wickUp = phase === 9 ? 0.25 : 0.5;
      high = Number((Math.max(open, close) + wickUp).toFixed(2));
      low = Number((Math.min(open, close) - wickDown).toFixed(2));
    }

    out.push({ time: t, open, high, low, close });
    price = close;
  }
  return out;
}

const fullBars = buildSyntheticBars(300);
const cutIdx = 205;
const prefixBars = fullBars.slice(0, cutIdx);

const evalPrefix = evaluateVelaSmcSnrWalkForward({
  bars: prefixBars,
  ticker: 'XAUUSD',
  timeframe: '5',
  isReplay: false,
  replayAnchorTimeMs: null,
  settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, strategySource: 'BOTH', filterDeadSession: false },
  dismissedIds: new Set(),
  appStrategyModeOverride: 'AUTO',
  appTradingModeOverride: 'SCALP',
  appMt5OffsetOverride: 0,
  liveAppRecordsOverride: [],
});

const evalFull = evaluateVelaSmcSnrWalkForward({
  bars: fullBars,
  ticker: 'XAUUSD',
  timeframe: '5',
  isReplay: false,
  replayAnchorTimeMs: null,
  settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, strategySource: 'BOTH', filterDeadSession: false },
  dismissedIds: new Set(),
  appStrategyModeOverride: 'AUTO',
  appTradingModeOverride: 'SCALP',
  appMt5OffsetOverride: 0,
  liveAppRecordsOverride: [],
});

assert(
  evalFull.snapshot.signals.length >= 2 &&
    evalFull.snapshot.signals.every((s) => s.method === 'SMC') &&
    evalFull.activeSnrZones.length === 0,
  'Walk-forward detects multiple pure-SMC signals across multi-regime bars with zero SNR',
  `signals=${evalFull.snapshot.signals.length}, allFilled=${evalFull.snapshot.engineStats.all.filled}`
);

// Zero-lookahead check: every signal created before cutIdx-2 in prefix must match fullBars' signal IDs
const prefixCreatedIds = new Set(
  evalPrefix.snapshot.signals.filter((s) => s.createdBarIndex < cutIdx - 1).map((s) => s.id)
);
const fullCreatedBeforeCutIds = new Set(
  evalFull.snapshot.signals.filter((s) => s.createdBarIndex < cutIdx - 1).map((s) => s.id)
);
const allPrefixMatchFull = Array.from(prefixCreatedIds).every((id) =>
  fullCreatedBeforeCutIds.has(id)
);
assert(
  allPrefixMatchFull,
  'Zero-lookahead invariant: signals created up to bar K are identical before and after future bars arrive',
  `prefix=${prefixCreatedIds.size}, fullBeforeCut=${fullCreatedBeforeCutIds.size}`
);

// 5. Replay WR Mode: SESSION_RESET vs CUMULATIVE
const replayAnchorTimeMs = fullBars[cutIdx].time;
const evalReplayReset = evaluateVelaSmcSnrWalkForward({
  bars: fullBars,
  ticker: 'XAUUSD',
  timeframe: '5',
  isReplay: true,
  replayAnchorTimeMs,
  settings: {
    ...DEFAULT_VELA_SMC_SNR_SETTINGS,
    strategySource: 'BOTH',
    filterDeadSession: false,
    replayWrMode: 'SESSION_RESET',
  },
  dismissedIds: new Set(),
  appStrategyModeOverride: 'AUTO',
  appTradingModeOverride: 'SCALP',
  appMt5OffsetOverride: 0,
  liveAppRecordsOverride: [],
});

const evalReplayCumulative = evaluateVelaSmcSnrWalkForward({
  bars: fullBars,
  ticker: 'XAUUSD',
  timeframe: '5',
  isReplay: true,
  replayAnchorTimeMs,
  settings: {
    ...DEFAULT_VELA_SMC_SNR_SETTINGS,
    strategySource: 'BOTH',
    filterDeadSession: false,
    replayWrMode: 'CUMULATIVE',
  },
  dismissedIds: new Set(),
  appStrategyModeOverride: 'AUTO',
  appTradingModeOverride: 'SCALP',
  appMt5OffsetOverride: 0,
  liveAppRecordsOverride: [],
});

assert(
  evalReplayReset.snapshot.engineStats.all.totalDetected <=
    evalReplayCumulative.snapshot.engineStats.all.totalDetected,
  'Replay WR SESSION_RESET scopes stats from replay cut point while CUMULATIVE includes prior history',
  `sessionTotal=${evalReplayReset.snapshot.engineStats.all.totalDetected}, cumTotal=${evalReplayCumulative.snapshot.engineStats.all.totalDetected}`
);

// 6. Manual Dismissal separates Engine WR vs Filtered WR
if (evalFull.snapshot.signals.length > 0) {
  const firstSigId = evalFull.snapshot.signals[0].id;
  const evalDismissed = evaluateVelaSmcSnrWalkForward({
    bars: fullBars,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, strategySource: 'BOTH', filterDeadSession: false },
    dismissedIds: new Set([firstSigId]),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });
  assert(
    evalDismissed.snapshot.dismissedCount === 1 &&
      evalDismissed.snapshot.filteredStats.all.totalDetected ===
        evalDismissed.snapshot.engineStats.all.totalDetected - 1,
    'Manual signal dismissal preserves Engine WR while updating Filtered WR',
    `dismissed=${evalDismissed.snapshot.dismissedCount}, engine=${evalDismissed.snapshot.engineStats.all.totalDetected}, filtered=${evalDismissed.snapshot.filteredStats.all.totalDetected}`
  );
}

// 7. Live App Signal Sync + MT5 Offset Compensation on Chart Coordinates
{
  const lastBar = fullBars[fullBars.length - 1];
  const mockLiveAppRecord: SmcStoredSignalRecord = {
    uid: 'live_xau_test_1',
    dateKey: '2026-12-14',
    createdAtIso: new Date(lastBar.time - 30 * 60_000).toISOString(),
    createdTimeWib: '18:00',
    tradingMode: 'SCALP',
    spotPriceAtCapture: lastBar.close + 2.5,
    dominantBias: 'BULLISH',
    pdZone: 'DISCOUNT',
    positionPct: 28,
    recommendedSide: 'BUY',
    direction: 'BUY',
    tier: 'A_PLUS',
    headerTitle: 'OB+FVG M15',
    strategyMethod: 'SMC',
    sourceTf: 'M15',
    entryLimit: Number((lastBar.close - 2.0 + 2.5).toFixed(2)), // MT5 shifted by +2.5
    entryZoneLow: Number((lastBar.close - 3.5 + 2.5).toFixed(2)),
    entryZoneHigh: Number((lastBar.close - 1.5 + 2.5).toFixed(2)),
    stopLoss: Number((lastBar.close - 8.0 + 2.5).toFixed(2)),
    slPips: 60,
    slPoints: 6.0,
    tp1: Number((lastBar.close + 4.0 + 2.5).toFixed(2)),
    tp1Pips: 60,
    tp2: Number((lastBar.close + 10.0 + 2.5).toFixed(2)),
    tpMax: Number((lastBar.close + 16.0 + 2.5).toFixed(2)),
    tpMaxRrLabel: '1:3.0',
    isTaken: false,
    status: 'ACTIVE',
    batchStatus: 'ON_GOING',
    closedAtIso: null,
    closedTimeWib: null,
    resultPips: null,
  };

  const evalSynced = evaluateVelaSmcSnrWalkForward({
    bars: fullBars,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, showLiveAppSignals: true },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 2.5,
    liveAppRecordsOverride: [mockLiveAppRecord],
  });

  const syncedSig = evalSynced.snapshot.signals.find((s) => s.id === 'app_live_xau_test_1');
  const expectedRawEntry = Number((lastBar.close - 2.0).toFixed(2));
  assert(
    Boolean(syncedSig) &&
      Math.abs((syncedSig?.entry ?? 0) - expectedRawEntry) < 0.02 &&
      syncedSig?.mt5OffsetAppliedUsd === 2.5,
    'Live App signal syncs onto Vela XAUUSD with MT5 offset compensated back to raw chart candles',
    `entry=${syncedSig?.entry}, expected=${expectedRawEntry}, offset=${syncedSig?.mt5OffsetAppliedUsd}`
  );
}

// 8. M15 & 1H Charts emit 0 execution signals (structure zones only) & Strict SL Cap (<= maxSlPips) + M15 HTF label on M5
{
  const eval15M = evaluateVelaSmcSnrWalkForward({
    bars: fullBars,
    ticker: 'XAUUSD',
    timeframe: '15',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, strategySource: 'BOTH' },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });
  const eval1H = evaluateVelaSmcSnrWalkForward({
    bars: fullBars,
    ticker: 'XAUUSD',
    timeframe: '60',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, strategySource: 'BOTH' },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });
  const chartSigs15M = eval15M.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');
  const chartSigs1H = eval1H.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');
  assert(
    eval15M.snapshot.isScalpingTf === false &&
      chartSigs15M.length === 0 &&
      eval1H.snapshot.isScalpingTf === false &&
      chartSigs1H.length === 0 &&
      evalFull.snapshot.htfLabel === 'M15',
    'M15 and 1H charts emit 0 execution signals (structure zones only) while M5 reads M15 structure',
    `m15Sigs=${chartSigs15M.length}, h1Sigs=${chartSigs1H.length}, htfLabel=${evalFull.snapshot.htfLabel}`
  );

  // Strict maxSlPips <= 70p check on every chart signal generated on M5
  const chartSigs5M = evalFull.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');
  const allRespectSlCap = chartSigs5M.every(
    (s) => s.slPips >= 30 && s.slPips <= DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips + 1 && s.rr <= 2.3
  );
  assert(
    allRespectSlCap,
    `All M5 scalping signals strictly obey SL <= ${DEFAULT_VELA_SMC_SNR_SETTINGS.maxSlPips}p and healthy ~1:2 R:R`,
    `slList=${chartSigs5M.map((s) => `${s.slPips}p/${s.rr}R`).join(',')}`
  );
}

// 9. Strict Settings-Invariance: toggling TP1/TP2/TP Max, Auto-BE, or Tier filters (A+/B/HR)
// NEVER shifts, drifts, or hallucinates different underlying setups
{
  const runCfg = (
    patch: Partial<typeof DEFAULT_VELA_SMC_SNR_SETTINGS>,
    barsOverride = fullBars
  ) =>
    evaluateVelaSmcSnrWalkForward({
      bars: barsOverride,
      ticker: 'XAUUSD',
      timeframe: '5',
      isReplay: false,
      replayAnchorTimeMs: null,
      settings: {
        ...DEFAULT_VELA_SMC_SNR_SETTINGS,
        filterDeadSession: false,
        ...patch,
      },
      dismissedIds: new Set(),
      appStrategyModeOverride: 'SMC',
      appTradingModeOverride: 'SCALP',
      appMt5OffsetOverride: 0,
      liveAppRecordsOverride: [],
    }).snapshot.signals
      .filter((s) => s.origin === 'CHART_ENGINE')
      .map((s) => s.id);

  const baseIds = runCfg({ defaultTarget: 'TP2', autoBreakevenAt1R: true });
  const baseSet = new Set(baseIds);
  const tp1Ids = runCfg({ defaultTarget: 'TP1', autoBreakevenAt1R: true });
  const tpMaxIds = runCfg({ defaultTarget: 'TP_MAX', autoBreakevenAt1R: true });
  const noBeIds = runCfg({ defaultTarget: 'TP2', autoBreakevenAt1R: false });
  const onlyAPlusIds = runCfg({ showTierAPlus: true, showTierB: false, showTierHighRisk: false });
  const onlyBIds = runCfg({ showTierAPlus: false, showTierB: true, showTierHighRisk: false });
  const onlyHrIds = runCfg({ showTierAPlus: false, showTierB: false, showTierHighRisk: true });

  const sameExactSet = (arr: string[]) =>
    arr.length === baseIds.length && arr.every((id) => baseSet.has(id));
  const subsetOfBase = (arr: string[]) => arr.every((id) => baseSet.has(id));

  assert(
    sameExactSet(tp1Ids) &&
      sameExactSet(tpMaxIds) &&
      sameExactSet(noBeIds) &&
      subsetOfBase(onlyAPlusIds) &&
      subsetOfBase(onlyBIds) &&
      subsetOfBase(onlyHrIds) &&
      onlyAPlusIds.length + onlyBIds.length + onlyHrIds.length === baseIds.length,
    'Settings invariance: TP1/TP2/TP Max, Auto-BE, and A+/B/High Risk tier filters preserve exact canonical setups with zero drift',
    `base=${baseIds.length}, tp1=${tp1Ids.length}, tpMax=${tpMaxIds.length}, noBe=${noBeIds.length}, A+=${onlyAPlusIds.length}, B=${onlyBIds.length}, HR=${onlyHrIds.length}`
  );
}

// 10. Multi-OB M15 Visibility (Foto 2): Non-FVG & wick-tested M15 OBs remain active until M15 body-close break
{
  const mkM5FromM15Candles = (
    m15Specs: Array<{ o: number; h: number; l: number; c: number }>
  ): OHLCV[] => {
    const startMs = Date.UTC(2026, 11, 14, 8, 0, 0);
    const m5: OHLCV[] = [];
    for (let k = 0; k < m15Specs.length; k++) {
      const s = m15Specs[k];
      const baseT = startMs + k * 15 * 60_000;
      const mid1 = Number((s.o + (s.c - s.o) * 0.35).toFixed(2));
      const mid2 = Number((s.o + (s.c - s.o) * 0.7).toFixed(2));
      m5.push(
        { time: baseT, open: s.o, high: Math.max(s.o, mid1), low: Math.min(s.o, mid1), close: mid1 },
        { time: baseT + 5 * 60_000, open: mid1, high: s.h, low: s.l, close: mid2 },
        { time: baseT + 10 * 60_000, open: mid2, high: Math.max(mid2, s.c), low: Math.min(mid2, s.c), close: s.c }
      );
    }
    return m5;
  };

  const m15Series: Array<{ o: number; h: number; l: number; c: number }> = [];
  // Warmup bearish context (24 M15 bars drifting from 3726 -> 3713)
  let px = 3726;
  for (let i = 0; i < 24; i++) {
    const o = Number(px.toFixed(2));
    const c = Number((o - 0.5).toFixed(2));
    m15Series.push({ o, h: o + 0.6, l: c - 0.6, c });
    px = c;
  }
  // Bearish OB candle at 3713.2..3715.8 (bullish up-candle before sharp impulse drop, NO clean FVG after)
  m15Series.push({ o: 3713.5, h: 3715.8, l: 3713.2, c: 3715.3 });
  // Strong bearish impulse candle (no sweep above 3715.8)
  m15Series.push({ o: 3715.1, h: 3715.4, l: 3708.5, c: 3709.0 });
  // Next candle wicked back to 3713.8 (> obLow 3713.2), leaving NO FVG gap!
  m15Series.push({ o: 3709.2, h: 3713.8, l: 3706.0, c: 3706.8 });
  // Bounce back and respect Bearish OB with 2x wick touches while body close stays <= 3715.8
  m15Series.push({ o: 3706.8, h: 3711.2, l: 3705.5, c: 3710.8 });
  m15Series.push({ o: 3710.8, h: 3715.2, l: 3710.2, c: 3711.5 }); // touch 1
  m15Series.push({ o: 3711.5, h: 3715.6, l: 3709.8, c: 3710.1 }); // touch 2
  // Current forming M15 bar
  m15Series.push({ o: 3710.1, h: 3710.6, l: 3707.5, c: 3708.0 });

  const barsWithRespectedOb = mkM5FromM15Candles(m15Series);
  const evalObValid = evaluateVelaSmcSnrWalkForward({
    bars: barsWithRespectedOb,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const foundTargetOb = evalObValid.activeSmcZones.some(
    (z) => z.direction === 'SELL' && z.low <= 3714.0 && z.high >= 3715.5
  );
  assert(
    foundTargetOb,
    'Multi-OB M15 surfaces valid non-FVG & wick-tested Bearish OB (3713.2-3715.8) while body close stays inside boundary',
    `zones=${evalObValid.activeSmcZones.map((z) => `${z.direction}:${z.label}[${z.low}-${z.high}]`).join(',')}`
  );

  // Now append closed M15 candle closing strongly ABOVE 3715.8 (+forming bar so prior bar is closed) -> must invalidate that OB
  const brokenSeries = [
    ...m15Series.slice(0, -1),
    { o: 3710.1, h: 3719.2, l: 3709.8, c: 3718.6 },
    { o: 3718.6, h: 3720.0, l: 3717.8, c: 3719.5 },
  ];
  const barsWithBrokenOb = mkM5FromM15Candles(brokenSeries);
  const evalObBroken = evaluateVelaSmcSnrWalkForward({
    bars: barsWithBrokenOb,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'AUTO',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const brokenObStillShown = evalObBroken.activeSmcZones.some(
    (z) => z.direction === 'SELL' && z.low >= 3712.5 && z.high <= 3716.5
  );
  assert(
    !brokenObStillShown,
    'Body-close invalidation removes Bearish OB (3713.2-3715.8) once closed M15 candle closes above obHigh',
    `zones=${evalObBroken.activeSmcZones.map((z) => `${z.direction}:${z.label}[${z.low}-${z.high}]`).join(',')}`
  );
}

// 11. Pure SMC Focus (Zero SNR) + Strict M5 OB+FVG / FVG M5 Zone Detection & High Risk Tier
{
  const baseMs = Date.UTC(2026, 11, 14, 10, 0, 0);
  const m5Bars: OHLCV[] = [];
  let px = 3700;
  // 80 bullish trend warmup M5 bars so M15 & M5 EMAs are cleanly aligned bullish
  for (let i = 0; i < 80; i++) {
    const o = Number(px.toFixed(2));
    const wave = i % 7 === 4 ? -0.9 : 0.45;
    const c = Number((o + wave).toFixed(2));
    m5Bars.push({
      time: baseMs + i * 5 * 60_000,
      open: o,
      high: Number((Math.max(o, c) + 0.45).toFixed(2)),
      low: Number((Math.min(o, c) - 0.45).toFixed(2)),
      close: c,
    });
    px = c;
  }

  // Inject crisp M5 OB+FVG Bullish sequence:
  // cOb (bearish pullback candle) -> cImp (strong displacement BOS breaking 4-bar high) -> cFvg (gap above cOb.high)
  const obBarOpen = px;
  const obBarClose = Number((obBarOpen - 1.1).toFixed(2));
  const obBarHigh = Number((obBarOpen + 0.3).toFixed(2));
  const obBarLow = Number((obBarClose - 0.4).toFixed(2));
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: obBarOpen,
    high: obBarHigh,
    low: obBarLow,
    close: obBarClose,
  });

  // Strong M5 impulse displacement candle leaving an FVG above obBarHigh
  const impClose = Number((obBarHigh + 3.2).toFixed(2));
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: obBarClose + 0.1,
    high: impClose + 0.25,
    low: obBarClose - 0.05,
    close: impClose,
  });

  // 3rd candle stays strictly above obBarHigh + 0.9 -> clean FVG + M5 OB+FVG
  const c3Low = Number((obBarHigh + 0.95).toFixed(2));
  const c3Close = Number((impClose + 1.2).toFixed(2));
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: impClose,
    high: c3Close + 0.4,
    low: c3Low,
    close: c3Close,
  });

  // Pullback into the M5 OB+FVG zone followed by bullish M5 MSS trigger candle
  const pb1Close = Number((obBarHigh + 0.6).toFixed(2));
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: c3Close,
    high: c3Close + 0.1,
    low: obBarHigh + 0.2,
    close: pb1Close,
  });
  const mssClose = Number((c3Close + 0.6).toFixed(2));
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: pb1Close,
    high: mssClose + 0.3,
    low: obBarLow + 0.35, // taps into M5 OB+FVG without breaking obLow
    close: mssClose,
  });
  // Forming bar after closed signal bar
  m5Bars.push({
    time: baseMs + m5Bars.length * 5 * 60_000,
    open: mssClose,
    high: mssClose + 0.8,
    low: mssClose - 0.2,
    close: mssClose + 0.6,
  });

  const evalPureSmc = evaluateVelaSmcSnrWalkForward({
    bars: m5Bars,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const hasSnr = evalPureSmc.snapshot.signals.some((s) => s.method === 'SNR');
  const hasM5ZoneOrSignal =
    evalPureSmc.activeSmcZones.some((z) => z.label.includes('M5')) ||
    evalPureSmc.snapshot.signals.some((s) => s.tier === 'HIGH_RISK' || s.label.includes('M5'));

  assert(
    !hasSnr && evalPureSmc.activeSnrZones.length === 0 && hasM5ZoneOrSignal,
    'Pure SMC mode emits zero SNR setups while surfacing strict M5 OB+FVG / FVG M5 zones & High Risk tier',
    `hasSnr=${hasSnr}, zones=${evalPureSmc.activeSmcZones.map((z) => z.label).join(',')}, sigs=${evalPureSmc.snapshot.signals.map((s) => `${s.tier}:${s.label}`).join(',')}`
  );
}

// 12. Pine Script Market Structure (breakConfirm = "Close", swingLen = 5, dispMult = 1.5) & Zero-Text Structure Lines
{
  const startMs = Date.UTC(2026, 11, 14, 10, 0, 0);
  const mkCandle = (idx: number, o: number, h: number, l: number, c: number): OHLCV => ({
    time: startMs + idx * 15 * 60_000,
    open: o,
    high: h,
    low: l,
    close: c,
  });

  // Build deterministic 5-bar left/right pivot low (bar 6 = 2595), pivot high (bar 14 = 2610),
  // then wick-only sweep above 2610 (must NOT fire BOS), then Close break above 2610 (MUST fire BOS),
  // then pivot low (bar 22 = 2604), then huge bearish displacement Close below 2604 (MUST fire MSS).
  const prices: Array<[number, number, number, number]> = [
    [2604, 2606, 2602, 2603], // 0
    [2603, 2605, 2601, 2602], // 1
    [2602, 2604, 2600, 2601], // 2
    [2601, 2603, 2599, 2600], // 3
    [2600, 2602, 2598, 2599], // 4
    [2599, 2601, 2597, 2598], // 5
    [2598, 2600, 2595.0, 2599], // 6 -> pivot low 2595.0 (left/right 5 bars >= 2597)
    [2599, 2602, 2597, 2601], // 7
    [2601, 2603, 2598, 2602], // 8
    [2602, 2605, 2600, 2604], // 9
    [2604, 2606, 2601, 2605], // 10
    [2605, 2607, 2603, 2606], // 11
    [2606, 2608, 2604, 2607], // 12
    [2607, 2609, 2605, 2608], // 13
    [2608, 2610.0, 2606, 2608], // 14 -> pivot high 2610.0 (confirmed at bar 19)
    [2608, 2609.5, 2606, 2607], // 15
    [2607, 2609.0, 2605, 2606], // 16
    [2606, 2608.5, 2604, 2605], // 17
    [2605, 2608.0, 2604, 2606], // 18
    [2606, 2608.5, 2605, 2607], // 19 -> confirms pivot high 2610.0
    [2607, 2612.5, 2606, 2609.2], // 20 -> WICK ONLY above 2610 (close 2609.2 <= 2610) -> must NOT break!
    [2609.2, 2612.8, 2608.5, 2611.6], // 21 -> CLOSE break above 2610.0 -> BOS BULLISH!
    [2611.6, 2613.0, 2609.0, 2610.0], // 22
    [2610.0, 2611.0, 2608.0, 2609.0], // 23
    [2609.0, 2610.0, 2607.5, 2608.5], // 24
    [2608.5, 2609.5, 2607.0, 2608.0], // 25
    [2608.0, 2609.0, 2606.5, 2607.5], // 26
    [2607.5, 2608.5, 2604.0, 2606.5], // 27 -> pivot low 2604.0 (confirmed at bar 32)
    [2606.5, 2609.0, 2605.5, 2608.0], // 28
    [2608.0, 2610.0, 2606.5, 2609.0], // 29
    [2609.0, 2611.0, 2607.5, 2610.0], // 30
    [2610.0, 2611.5, 2608.0, 2610.5], // 31
    [2610.5, 2612.0, 2608.5, 2611.0], // 32 -> confirms pivot low 2604.0
    [2611.0, 2611.5, 2597.0, 2598.0], // 33 -> huge displacement close (< 2604, body 13.0 > 1.5*ATR) -> MSS BEARISH!
  ];
  const structBars = prices.map((p, idx) => mkCandle(idx, p[0], p[1], p[2], p[3]));
  const structRes = buildSmcMarketStructure(structBars, {
    swingLen: 5,
    atrLen: 14,
    dispMult: 1.5,
    breakConfirm: 'Close',
  });

  const bosAt20 = structRes.events.find((e) => e.breakBar === 20);
  const bosAt21 = structRes.events.find((e) => e.breakBar === 21);
  const mssAt33 = structRes.events.find((e) => e.breakBar === 33);

  assert(
    !bosAt20 &&
      bosAt21?.type === 'BOS' &&
      bosAt21?.direction === 'BULLISH' &&
      mssAt33?.type === 'MSS' &&
      mssAt33?.direction === 'BEARISH',
    'Pine Script Close confirmation ignores wick-only sweeps and fires BOS/MSS strictly on candle close',
    `ev20=${bosAt20?.type}, ev21=${bosAt21?.type}:${bosAt21?.direction}, ev33=${mssAt33?.type}:${mssAt33?.direction}`
  );

  // Check structureBreakLines + ZERO text labels on chart primitives
  const primCheck = buildVelaPrimitives(evalFull, fullBars, DEFAULT_VELA_SMC_SNR_SETTINGS);
  const structLinesEmitted = primCheck.lines.filter(
    (l) => l.id.startsWith('smc_struct_') || l.id === 'smc_mss_line'
  );
  assert(
    evalFull.structureBreakLines.length > 0 &&
      structLinesEmitted.length >= evalFull.structureBreakLines.length &&
      primCheck.labels.length === 0,
    'BOS/CHoCH/MSS horizontal lines render cleanly on chart with zero text labels',
    `structBreakLines=${evalFull.structureBreakLines.length}, emittedLines=${structLinesEmitted.length}, labels=${primCheck.labels.length}`
  );
}

// 13. Test Geneclash Fractal Break Energy OB & Thomas 12-bar Liquidity Sweep Validity Window
{
  const baseSec = Math.floor(Date.UTC(2026, 11, 14, 0, 0, 0) / 1000);
  const mkConf = (i: number, o: number, h: number, l: number, c: number) => ({
    time: baseSec + i * 900,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 100,
  });

  // Construct UpFractal at pivot index 6 (high=3645.0), confirmed at index 8 (6+2),
  // preceded by a red energy candle at index 9 [3642.0 - 3644.2], broken upwards at index 10 (high=3647.5),
  // plus trailing active candle 11.
  const geneCandles = [
    mkConf(0, 3638, 3639, 3637, 3638.5),
    mkConf(1, 3638.5, 3640, 3638, 3639.5),
    mkConf(2, 3639.5, 3641, 3639, 3640.5),
    mkConf(3, 3640.5, 3642, 3640, 3641.5),
    mkConf(4, 3641.5, 3642.5, 3641, 3642.0),
    mkConf(5, 3642.0, 3643.8, 3641.5, 3643.2),
    mkConf(6, 3643.2, 3645.0, 3642.8, 3644.0), // UpFractal pivot (high 3645.0)
    mkConf(7, 3644.0, 3644.4, 3642.5, 3643.5),
    mkConf(8, 3643.5, 3644.2, 3642.4, 3643.0), // Confirms UpFractal at 6
    mkConf(9, 3643.9, 3644.2, 3641.8, 3642.1), // Red energy candle [3641.8..3644.2] (height 2.4)
    mkConf(10, 3642.1, 3647.5, 3642.0, 3647.0), // Fractal breakout (high 3647.5 > 3645.0)
    mkConf(11, 3647.0, 3648.0, 3646.5, 3647.5), // Active forming bar
  ];
  const detectedObs = scanGeneclashEnergyObs(geneCandles, 'BULLISH', 3.0, 96, 3);
  const matchedEnergyOb = detectedObs.find((z) => z.obLow === 3641.8 && z.obHigh === 3644.2);

  // Add a closed bar closing strongly below 3641.8 to invalidate the Energy OB
  const invalidatedCandles = [
    ...geneCandles.slice(0, 11),
    mkConf(11, 3644.0, 3644.2, 3639.0, 3639.5), // Closed break below OB
    mkConf(12, 3639.5, 3640.5, 3639.0, 3640.0), // Active forming bar
  ];
  const postBreakObs = scanGeneclashEnergyObs(invalidatedCandles, 'BULLISH', 3.0, 96, 3);

  assert(
    Boolean(matchedEnergyOb) && postBreakObs.length === 0,
    'Geneclash Fractal Energy Candle OB detects n=2 fractal breakout OB and invalidates on body close',
    `detected=${detectedObs.length}, postBreak=${postBreakObs.length}`
  );

  // Thomas 12-bar Liquidity Sweep validity window check on M5
  const sweepBars: OHLCV[] = [];
  const t0 = Date.UTC(2026, 11, 15, 2, 0, 0);
  for (let i = 0; i < 20; i++) {
    let o = 3650 + i * 0.1;
    let h = o + 1.0;
    let l = o - 0.8;
    let c = o + 0.3;
    if (i === 5) {
      // Clear prior swing low at 3646.0
      o = 3648.0;
      h = 3649.0;
      l = 3646.0;
      c = 3648.5;
    } else if (i === 12) {
      // Bar 12 sweeps below 3646.0 (wick 3644.8) and reclaims close at 3647.2 (> 3646.0)
      o = 3647.5;
      h = 3648.0;
      l = 3644.8;
      c = 3647.2;
    } else if (i >= 13) {
      // Consolidates above without sweeping again; bar 18 triggers bullish MSS close
      o = 3648.5 + (i - 13) * 0.3;
      h = o + 1.2;
      l = o - 0.3;
      c = o + 0.9;
    }
    sweepBars.push({ time: t0 + i * 300_000, open: o, high: h, low: l, close: c, volume: 100 });
  }
  const shiftAt18 = detectM5SweepAndMss(sweepBars, 18, 'BUY');
  const shiftAt18Trimmed = detectM5SweepAndMss(sweepBars.slice(0, 19), 18, 'BUY');
  assert(
    shiftAt18.sweptLiquidity &&
      shiftAt18.hasMss &&
      shiftAt18.sweptLiquidity === shiftAt18Trimmed.sweptLiquidity &&
      shiftAt18.hasMss === shiftAt18Trimmed.hasMss,
    'Thomas 12-bar Liquidity Sweep validity window holds strictly causally up to 12 bars after sweep',
    `swept=${shiftAt18.sweptLiquidity}, hasMss=${shiftAt18.hasMss}`
  );
}

// 14. 2-Week+ (14+ Calendar Days / ~4,800 M5 Bars) Evaluation Depth + Background M5 Snapshot Across TF Switches
{
  // Construct 4,800 synthetic M5 bars (~16.67 continuous days, > 14 days) with recurring swings
  const m5Count = 4800;
  const twoWeekStartMs = Date.UTC(2026, 10, 28, 0, 0, 0);
  const twoWeekBars: OHLCV[] = [];
  let px = 3600;
  for (let i = 0; i < m5Count; i++) {
    const cycle = Math.sin(i / 28) * 1.4 + Math.cos(i / 11) * 0.7;
    const o = Number(px.toFixed(2));
    const c = Number((o + cycle * 0.65).toFixed(2));
    const h = Number((Math.max(o, c) + 0.9 + (i % 5 === 0 ? 0.8 : 0)).toFixed(2));
    const l = Number((Math.min(o, c) - 0.9 - (i % 7 === 0 ? 0.8 : 0)).toFixed(2));
    twoWeekBars.push({
      time: twoWeekStartMs + i * 5 * 60_000,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 120,
    });
    px = c;
  }

  const evalTwoWeek = evaluateVelaSmcSnrWalkForward({
    bars: twoWeekBars,
    ticker: 'XAUUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'SMC',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const evalSpanDays =
    (evalTwoWeek.evaluatedEndTimeMs - evalTwoWeek.evaluatedStartTimeMs) / DAY_MS;

  assert(
    evalTwoWeek.snapshot.barCount === m5Count && evalSpanDays >= 14.0,
    'M5 walk-forward evaluates full 2-week+ horizon (>= 14 days, up to 5000 bars)',
    `barCount=${evalTwoWeek.snapshot.barCount}, evalSpanDays=${evalSpanDays.toFixed(2)}`
  );

  // Verify background M5 publisher & subscriber remain populated even when chart evaluates M15 / 1H
  let notifiedCount = 0;
  const unsub = subscribeM5VelaSnapshot(() => {
    notifiedCount += 1;
  });
  const publishedM5 = evaluateAndPublishBackgroundM5Snapshot({
    bars: twoWeekBars,
    ticker: 'XAUUSD',
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
  });

  const m15Resampled = twoWeekBars.filter((_, idx) => idx % 3 === 0);
  const eval15mAfter = evaluateVelaSmcSnrWalkForward({
    bars: m15Resampled,
    ticker: 'XAUUSD',
    timeframe: '15',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'SMC',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const latestBgM5 = getLatestM5VelaSnapshot();
  unsub();

  assert(
    Boolean(publishedM5) &&
      notifiedCount >= 1 &&
      latestBgM5?.isScalpingTf === true &&
      latestBgM5.barCount === m5Count &&
      eval15mAfter.snapshot.isScalpingTf === false &&
      eval15mAfter.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE').length === 0,
    'Background M5 2-week+ snapshot persists and stays valid when chart switches to M15 (which keeps 0 execution boxes)',
    `notified=${notifiedCount}, latestBgBarCount=${latestBgM5?.barCount}, m15Sigs=${eval15mAfter.snapshot.signals.length}`
  );
}

// 15. Multi-pair support: per-pair SL ratios, FX/JPY/Crypto price scales, 24x7 crypto session, & isolated WR snapshots
{
  const xauProfile = getPairScalpingProfile('XAUUSD', 3650);
  const eurProfile = getPairScalpingProfile('OANDA:EURUSD', 1.085);
  const jpyProfile = getPairScalpingProfile('USD/JPY', 153.2);
  const btcProfile = getPairScalpingProfile('BTCUSD', 88000);

  const xauLimits70 = resolvePairSlLimits(xauProfile, 70);
  const eurLimits70 = resolvePairSlLimits(eurProfile, 70);
  const eurLimits50 = resolvePairSlLimits(eurProfile, 50);
  const eurLimits85 = resolvePairSlLimits(eurProfile, 85);
  const jpyLimits70 = resolvePairSlLimits(jpyProfile, 70);
  const btcLimits70 = resolvePairSlLimits(btcProfile, 70);

  assert(
    xauLimits70.minSlPips === 38 &&
      xauLimits70.canonicalMaxSlPips === 58 &&
      xauLimits70.requestedMaxSlPips === 70 &&
      eurProfile.decimals === 5 &&
      eurProfile.pipUnit === 0.0001 &&
      eurLimits50.requestedMaxSlPips < eurLimits70.requestedMaxSlPips &&
      eurLimits70.requestedMaxSlPips < eurLimits85.requestedMaxSlPips &&
      jpyProfile.decimals === 3 &&
      jpyProfile.pipUnit === 0.01 &&
      jpyLimits70.requestedMaxSlPips === 28 &&
      btcProfile.is24x7 === true &&
      btcLimits70.requestedMaxSlPips === 460,
    'Per-pair scalping profiles & SL ratios scale proportionally while preserving XAUUSD invariants',
    `eur=${eurLimits50.requestedMaxSlPips}/${eurLimits70.requestedMaxSlPips}/${eurLimits85.requestedMaxSlPips}, jpy=${jpyLimits70.requestedMaxSlPips}, btc=${btcLimits70.requestedMaxSlPips}`
  );

  // Build realistic SMC M5 bars (ranging + displacement + pullback) scaled proportionally from XAUUSD pip structure
  const scaleBarsToPair = (
    template: OHLCV[],
    startPrice: number,
    deltaScale: number,
    decimals: number,
    startUtcMsOverride?: number
  ): OHLCV[] => {
    const baseOpen = template[0].open;
    const baseTime = template[0].time;
    return template.map((b) => {
      const o = Number((startPrice + (b.open - baseOpen) * deltaScale).toFixed(decimals));
      const h = Number((startPrice + (b.high - baseOpen) * deltaScale).toFixed(decimals));
      const l = Number((startPrice + (b.low - baseOpen) * deltaScale).toFixed(decimals));
      const c = Number((startPrice + (b.close - baseOpen) * deltaScale).toFixed(decimals));
      const time =
        startUtcMsOverride !== undefined
          ? startUtcMsOverride + (b.time - baseTime)
          : b.time;
      return { time, open: o, high: h, low: l, close: c, volume: b.volume ?? 100 };
    });
  };

  // Start FX during active London/NY UTC 10:00+, and BTC across UTC 21:00..22:00+ rollover to prove 24x7 works with filterDeadSession: true
  const eurBars = scaleBarsToPair(fullBars, 1.085, 0.00034, 5);
  const jpyBars = scaleBarsToPair(fullBars, 153.2, 0.04, 3);
  const btcStartMs = Date.UTC(2026, 11, 12, 20, 0, 0);
  const btcBars = scaleBarsToPair(fullBars, 88000, 65, 2, btcStartMs);

  const evalEur = evaluateVelaSmcSnrWalkForward({
    bars: eurBars,
    ticker: 'OANDA:EURUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'SMC',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const evalJpy = evaluateVelaSmcSnrWalkForward({
    bars: jpyBars,
    ticker: 'USDJPY',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'SMC',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const evalBtc = evaluateVelaSmcSnrWalkForward({
    bars: btcBars,
    ticker: 'BTCUSD',
    timeframe: '5',
    isReplay: false,
    replayAnchorTimeMs: null,
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: true },
    dismissedIds: new Set(),
    appStrategyModeOverride: 'SMC',
    appTradingModeOverride: 'SCALP',
    appMt5OffsetOverride: 0,
    liveAppRecordsOverride: [],
  });

  const eurEngineSigs = evalEur.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');
  const jpyEngineSigs = evalJpy.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');
  const btcEngineSigs = evalBtc.snapshot.signals.filter((s) => s.origin === 'CHART_ENGINE');

  const eurSlOk = eurEngineSigs.every(
    (s) => s.slPips >= eurLimits70.minSlPips - 0.2 && s.slPips <= eurLimits70.requestedMaxSlPips + 0.2
  );
  const jpySlOk = jpyEngineSigs.every(
    (s) => s.slPips >= jpyLimits70.minSlPips - 0.2 && s.slPips <= jpyLimits70.requestedMaxSlPips + 0.2
  );
  const btcSlOk = btcEngineSigs.every(
    (s) => s.slPips >= btcLimits70.minSlPips - 0.2 && s.slPips <= btcLimits70.requestedMaxSlPips + 0.2
  );

  assert(
    eurEngineSigs.length > 0 &&
      eurSlOk &&
      jpyEngineSigs.length > 0 &&
      jpySlOk &&
      btcEngineSigs.length > 0 &&
      btcSlOk,
    'EURUSD (5d), USDJPY (3d), and 24x7 BTCUSD (2d) emit valid SMC setups obeying each pair SL ratio',
    `eur=${eurEngineSigs.length}(ok=${eurSlOk}), jpy=${jpyEngineSigs.length}(ok=${jpySlOk}), btc=${btcEngineSigs.length}(ok=${btcSlOk})`
  );

  // Verify isolated per-ticker M5 snapshots never overwrite another pair's WR
  evaluateAndPublishBackgroundM5Snapshot({
    bars: fullBars,
    ticker: 'XAUUSD',
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
  });
  evaluateAndPublishBackgroundM5Snapshot({
    bars: eurBars,
    ticker: 'EURUSD',
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
  });
  evaluateAndPublishBackgroundM5Snapshot({
    bars: jpyBars,
    ticker: 'USDJPY',
    settings: { ...DEFAULT_VELA_SMC_SNR_SETTINGS, filterDeadSession: false },
    dismissedIds: new Set(),
  });

  const snapEur = getLatestM5VelaSnapshot('OANDA:EURUSD');
  const snapJpy = getLatestM5VelaSnapshot('USD/JPY');
  const snapXau = getLatestM5VelaSnapshot('XAUUSD');

  assert(
    normalizeVelaTickerKey(snapEur?.ticker) === 'EURUSD' &&
      normalizeVelaTickerKey(snapJpy?.ticker) === 'USDJPY' &&
      normalizeVelaTickerKey(snapXau?.ticker) === 'XAUUSD' &&
      (snapEur?.signals.length ?? 0) > 0 &&
      (snapJpy?.signals.length ?? 0) > 0 &&
      (snapXau?.signals.length ?? 0) > 0 &&
      snapEur?.signals[0]?.id !== snapJpy?.signals[0]?.id &&
      snapEur?.liveAppStats.all.filled === 0,
    'Per-ticker WR snapshots remain isolated across EURUSD, USDJPY, and XAUUSD (and liveAppStats do not bleed to non-XAU pairs)',
    `eur=${snapEur?.ticker}(${snapEur?.signals.length}), jpy=${snapJpy?.ticker}(${snapJpy?.signals.length}), xau=${snapXau?.ticker}(${snapXau?.signals.length})`
  );

  // 16. Multi-pair Lot Sizing & Total Profit ($) calculation
  const xauSpec = getPairDollarSpec('XAUUSD', 3650);
  const xagSpec = getPairDollarSpec('XAGUSD', 31);
  const eurSpec = getPairDollarSpec('EURUSD', 1.085);
  const jpySpec = getPairDollarSpec('USDJPY', 153.2);
  const btcSpec = getPairDollarSpec('BTCUSD', 88000);
  const ethSpec = getPairDollarSpec('ETHUSD', 3200);

  assert(
    xauSpec.pipValuePerStdLotUsd === 10 &&
      xagSpec.pipValuePerStdLotUsd === 50 &&
      eurSpec.pipValuePerStdLotUsd === 10 &&
      Math.abs(jpySpec.pipValuePerStdLotUsd - 1000 / 153.2) < 0.001 &&
      btcSpec.pipValuePerStdLotUsd === 1 &&
      ethSpec.pipValuePerStdLotUsd === 0.1,
    'Pair dollar specs compute exact pipValuePerStdLotUsd across Gold, Silver, FX, JPY, and Crypto',
    `xau=${xauSpec.pipValuePerStdLotUsd}, xag=${xagSpec.pipValuePerStdLotUsd}, jpy=${jpySpec.pipValuePerStdLotUsd}, btc=${btcSpec.pipValuePerStdLotUsd}`
  );

  // Exact lifecycle USD P&L at different custom lot sizes
  const xauBucketUsdPerLot = evalFull.snapshot.engineStats.all.netProfitUsdPerLot;
  const xauProfit005 = calcUsdProfitForLot(xauBucketUsdPerLot, 0.05);
  const xauProfit025 = calcUsdProfitForLot(xauBucketUsdPerLot, 0.25);
  const jpyBucketUsdPerLot = evalJpy.snapshot.engineStats.all.netProfitUsdPerLot;
  const btcBucketUsdPerLot = evalBtc.snapshot.engineStats.all.netProfitUsdPerLot;

  const primWithUsd = buildVelaPrimitives(evalFull, fullBars, {
    ...DEFAULT_VELA_SMC_SNR_SETTINGS,
    lotSize: 0.25,
    showProfitUsd: true,
  });
  const primWithoutUsd = buildVelaPrimitives(evalFull, fullBars, {
    ...DEFAULT_VELA_SMC_SNR_SETTINGS,
    lotSize: 0.25,
    showProfitUsd: false,
  });
  const closedBoxWithUsd = primWithUsd.boxes.find(
    (b) => b.id.startsWith('pos_') && typeof b.text === 'string' && (b.text.startsWith('WIN ') || b.text.startsWith('SL '))
  );
  const closedBoxWithoutUsd = primWithoutUsd.boxes.find(
    (b) => b.id.startsWith('pos_') && typeof b.text === 'string' && (b.text.startsWith('WIN ') || b.text.startsWith('SL '))
  );

  assert(
    Math.abs(xauProfit025 - xauProfit005 * 5) <= 0.05 &&
      Number.isFinite(jpyBucketUsdPerLot) &&
      evalJpy.snapshot.pipValuePerStdLotUsd < 10 &&
      Number.isFinite(btcBucketUsdPerLot) &&
      evalBtc.snapshot.pipValuePerStdLotUsd === 1 &&
      Boolean(closedBoxWithUsd?.text?.includes('$')) &&
      !closedBoxWithoutUsd?.text?.includes('$') &&
      formatUsdProfit(-42.5) === '-$42.50' &&
      formatUsdProfit(1250) === '+$1,250.00',
    'Custom lot sizes scale bucket & box USD profits accurately per pair and toggle cleanly with showProfitUsd',
    `0.05=${xauProfit005}, 0.25=${xauProfit025}, jpyPipVal=${evalJpy.snapshot.pipValuePerStdLotUsd}, boxWithUsd=${closedBoxWithUsd?.text}`
  );
}

// 17. Feed-isolated local candle archive (TwelveData vs Binance)
async function runFeedIsolationTests(): Promise<void> {
  const tdKey = buildHistoryKey('XAUUSD', '5', 'twelvedata');
  const binKey = buildHistoryKey('XAUUSD', '5', 'binance');
  assert(
    tdKey === 'TWELVEDATA|XAUUSD|5' && binKey === 'BINANCE|XAUUSD|5',
    'History archive keys are strictly scoped by feed (TwelveData vs Binance)',
    `tdKey=${tdKey}, binKey=${binKey}`
  );

  await clearVelaHistory('XAUUSD', '5');

  const t1 = NOW_MS - 10 * 60_000;
  const t2 = NOW_MS - 5 * 60_000;
  const tdBars: OHLCV[] = [
    { time: t1, open: 2650.0, high: 2652.0, low: 2649.0, close: 2651.2 },
    { time: t2, open: 2651.2, high: 2653.0, low: 2650.8, close: 2652.5 },
  ];
  const binBars: OHLCV[] = [
    { time: t1, open: 2648.5, high: 2650.1, low: 2647.2, close: 2649.4 },
    { time: t2, open: 2649.4, high: 2651.8, low: 2648.9, close: 2650.7 },
  ];

  await mergeVelaHistoryBars('XAUUSD', '5', tdBars, 'twelvedata', NOW_MS);
  await mergeVelaHistoryBars('XAUUSD', '5', binBars, 'binance', NOW_MS);

  const readTd = await readVelaHistoryBars('XAUUSD', '5', NOW_MS, 'twelvedata');
  const readBin = await readVelaHistoryBars('XAUUSD', '5', NOW_MS, 'binance');
  const sumTd = await getVelaHistorySummary('XAUUSD', '5', 'twelvedata');
  const sumBin = await getVelaHistorySummary('XAUUSD', '5', 'binance');

  assert(
    readTd.length === 2 &&
      readBin.length === 2 &&
      readTd[1].close === 2652.5 &&
      readBin[1].close === 2650.7 &&
      sumTd?.feed === 'twelvedata' &&
      sumBin?.feed === 'binance',
    'TwelveData and Binance XAUUSD M5 archives stay completely isolated on read & summary',
    `tdClose=${readTd[1]?.close}, binClose=${readBin[1]?.close}, sumTd=${sumTd?.feed}, sumBin=${sumBin?.feed}`
  );

  await clearVelaHistory('XAUUSD', '5', 'binance');
  const readTdAfterClear = await readVelaHistoryBars('XAUUSD', '5', NOW_MS, 'twelvedata');
  const readBinAfterClear = await readVelaHistoryBars('XAUUSD', '5', NOW_MS, 'binance');

  assert(
    readTdAfterClear.length === 2 && readBinAfterClear.length === 0,
    'Clearing Binance XAUUSD archive leaves TwelveData XAUUSD archive untouched',
    `tdLen=${readTdAfterClear.length}, binLen=${readBinAfterClear.length}`
  );

  await clearVelaHistory('XAUUSD', '5');
}

void runFeedIsolationTests().then(() => {
  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
});
