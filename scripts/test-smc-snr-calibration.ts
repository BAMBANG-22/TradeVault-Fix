/**
 * Deterministic Calibration & Accuracy Test Suite for:
 * 1. SMC Proximal Entry Placement (eliminating 10–30 pip fill misses vs 50% midpoint)
 * 2. ATR-Scaled Dynamic Structural Windows (quiet vs volatile sessions)
 * 3. Market Regime Classifier (TRENDING -> SMC vs RANGING -> SNR)
 * 4. Multi-Touch SNR Zone Detection & Mean-Reversion Targets
 * 5. High-Impact News Breakout Guard (pausing SNR < 60m before CPI/NFP/FOMC)
 * 6. MT5 Broker Price Offset Calibration (linear shift invariance)
 * 7. History Reconciliation coexistence between SMC and SNR setups
 */

import assert from 'node:assert/strict';
import {
  evaluateSmcSignalEngine,
  classifyMarketRegime,
  detectSnrZones,
  evaluateHighImpactNewsGuard,
  type ConfluenceCandle,
} from '../src/utils/confluenceEngine';
import {
  reconcileIncomingSignalsWithDeleted,
  type SmcStoredSignalRecord,
} from '../src/utils/smcSignalHistory';

const BASE_END_SEC = Math.floor(Date.UTC(2026, 10, 20, 14, 0, 0) / 1000); // Active London/NY overlap Friday

function buildTrendingBullWithClearOb(params: {
  count: number;
  intervalSec: number;
  obIndex: number;
  obLow: number;
  obHigh: number;
  fvgLow: number;
  finalSpot: number;
  quietMode?: boolean;
}): ConfluenceCandle[] {
  const { count, intervalSec, obIndex, obLow, obHigh, fvgLow, finalSpot, quietMode = false } = params;
  const bars: ConfluenceCandle[] = [];
  const startTime = BASE_END_SEC - (count - 1) * intervalSec;
  const step = quietMode ? 0.55 : 1.15;
  let px = obLow - obIndex * step * 0.6;

  for (let i = 0; i < count; i++) {
    const t = startTime + i * intervalSec;
    if (i === obIndex) {
      // Last bearish OB candle before bullish displacement
      bars.push({
        time: t,
        open: obHigh - 0.2,
        high: obHigh,
        low: obLow,
        close: obLow + 0.3,
        volume: 1400,
      });
      px = obLow + 0.3;
    } else if (i === obIndex + 1) {
      // Strong bullish displacement candle (never sweeps obLow!)
      const impClose = fvgLow + (quietMode ? 1.8 : 3.5);
      bars.push({
        time: t,
        open: obLow + 0.35,
        high: impClose + 0.4,
        low: obLow + 0.2,
        close: impClose,
        volume: 2800,
      });
      px = impClose;
    } else if (i === obIndex + 2) {
      // 3rd candle leaving clean FVG (cFvg.low = fvgLow > obHigh)
      const cClose = Math.max(fvgLow + 2.2, px + (quietMode ? 1.0 : 2.0));
      bars.push({
        time: t,
        open: px,
        high: cClose + 0.5,
        low: fvgLow,
        close: cClose,
        volume: 1900,
      });
      px = cClose;
    } else if (i > obIndex + 2) {
      // Price trends up cleanly above OB+FVG without mitigating obLow
      const progress = (i - (obIndex + 2)) / Math.max(1, count - 1 - (obIndex + 2));
      const targetClose =
        i === count - 1
          ? finalSpot
          : fvgLow + 2.5 + progress * Math.max(2.0, finalSpot - (fvgLow + 2.5));
      const open = px;
      const close = Number(targetClose.toFixed(2));
      const pad = quietMode ? 0.45 : 0.9;
      bars.push({
        time: t,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + pad).toFixed(2)),
        low: Number(Math.max(fvgLow + 0.5, Math.min(open, close) - pad).toFixed(2)),
        close,
        volume: 1300 + i * 5,
      });
      px = close;
    } else {
      const open = px;
      const close = Number((open + step * 0.6).toFixed(2));
      const pad = quietMode ? 0.45 : 0.9;
      bars.push({
        time: t,
        open: Number(open.toFixed(2)),
        high: Number((Math.max(open, close) + pad).toFixed(2)),
        low: Number((Math.min(open, close) - pad).toFixed(2)),
        close,
        volume: 1100,
      });
      px = close;
    }
  }
  return bars;
}

function buildMultiTouchRangingBars(params: {
  count: number;
  intervalSec: number;
  supportPrice: number;
  resistancePrice: number;
  finalSpot: number;
}): ConfluenceCandle[] {
  const { count, intervalSec, supportPrice, resistancePrice, finalSpot } = params;
  const bars: ConfluenceCandle[] = [];
  const startTime = BASE_END_SEC - (count - 1) * intervalSec;
  const mid = (supportPrice + resistancePrice) / 2;
  const amp = (resistancePrice - supportPrice) / 2;

  // 8-bar oscillation cycle bouncing cleanly off Support and Resistance with rejection wicks
  const cycleLen = 10;
  let prevClose = mid;

  for (let i = 0; i < count; i++) {
    const t = startTime + i * intervalSec;
    const phase = (i % cycleLen) / cycleLen; // 0..1
    const wave = Math.sin(phase * Math.PI * 2); // -1..+1
    const isLast = i === count - 1;
    const rawTarget = isLast ? finalSpot : mid + wave * (amp * 0.84);

    const open = prevClose;
    const close = Number(rawTarget.toFixed(2));
    let high = Math.max(open, close) + 1.1;
    let low = Math.min(open, close) - 1.1;

    // Print clear rejection wicks at exact Resistance & Support extremes (fractal peaks/troughs)
    if (!isLast && i % cycleLen === 2) {
      high = Number((resistancePrice + (i % 20 === 2 ? 0.2 : -0.1)).toFixed(2));
      low = Number((Math.min(open, close) - 0.8).toFixed(2));
    }
    if (!isLast && i % cycleLen === 7) {
      low = Number((supportPrice + (i % 20 === 7 ? -0.2 : 0.1)).toFixed(2));
      high = Number((Math.max(open, close) + 0.8).toFixed(2));
    }

    bars.push({
      time: t,
      open: Number(open.toFixed(2)),
      high: Number(Math.max(high, open, close).toFixed(2)),
      low: Number(Math.min(low, open, close).toFixed(2)),
      close,
      volume: 1100,
    });
    prevClose = close;
  }
  return bars;
}

// ============================================================================
// TEST 1: SMC Proximal Entry Accuracy vs Old 50% Midpoint (Shallow Pullback Fill)
// ============================================================================
{
  // OB zone: obLow = 2640.0, obHigh = 2643.0, fvgLow = 2644.8 -> Zone [2640.0 .. 2644.8] (height $4.8)
  // Old 50% midpoint would be (2640.0 + 2644.8) / 2 = 2642.4 (misses shallow dip to 2643.9 by 15 pips!)
  // New proximal lip + 3p Ask/front-run buffer should land ~2644.0 (fills cleanly on 2643.9 dip!)
  const obLow = 2640.0;
  const obHigh = 2643.0;
  const fvgLow = 2644.8;
  const spot = 2652.0; // $8.0 above proximal lip (inside ATR-scaled Scalp A+ window!)

  const m15Bars = buildTrendingBullWithClearOb({
    count: 55,
    intervalSec: 900,
    obIndex: 34,
    obLow,
    obHigh,
    fvgLow,
    finalSpot: spot,
    quietMode: true,
  });
  const h1Bars = buildTrendingBullWithClearOb({
    count: 55,
    intervalSec: 3600,
    obIndex: 32,
    obLow: 2630.0,
    obHigh: 2633.0,
    fvgLow: 2635.0,
    finalSpot: spot,
    quietMode: false,
  });
  const m5Bars = buildTrendingBullWithClearOb({
    count: 55,
    intervalSec: 300,
    obIndex: 38,
    obLow: 2646.5,
    obHigh: 2648.0,
    fvgLow: 2648.6,
    finalSpot: spot,
    quietMode: true,
  });

  const res = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'BUY',
    candlesByTf: { '1h': h1Bars, '15min': m15Bars, '5min': m5Bars },
    manualAmdOverride: 'DISTRIBUTION',
    strategyMode: 'AUTO',
  });

  assert.equal(res.marketRegime.regime, 'TRENDING', `Expected TRENDING, got ${res.marketRegime.regime} (score=${res.marketRegime.rangingScore}, adx=${res.marketRegime.adx14}, er=${res.marketRegime.efficiencyRatio})`);
  assert.equal(res.activeMethod, 'SMC', 'AUTO mode on TRENDING chart must select SMC');

  const buyAPlus = res.buyLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  const oldMidpoint = Number(((obLow + fvgLow) / 2).toFixed(1)); // 2642.4
  assert.equal(buyAPlus.strategyMethod, 'SMC');
  assert.ok(
    buyAPlus.entryLimit > oldMidpoint + 0.8,
    `Proximal entry (${buyAPlus.entryLimit}) must sit meaningfully closer to spot than old 50% midpoint (${oldMidpoint})`
  );
  assert.ok(
    buyAPlus.entryLimit >= 2643.8 && buyAPlus.entryLimit <= 2645.1,
    `Proximal entry (${buyAPlus.entryLimit}) should land on proximal lip of OB+FVG [2640.0..2644.8] so a shallow dip to 2643.9 gets filled`
  );
  assert.ok(
    typeof buyAPlus.entryZoneLow === 'number' && typeof buyAPlus.entryZoneHigh === 'number',
    'SMC setup must expose full entryZoneLow..entryZoneHigh'
  );

  // Verify tier ordering: High Risk > A+ > B (for BUY, closer to spot = higher price)
  const buyHr = res.buyLimitGroups.find((g) => g.tier === 'HIGH_RISK')!;
  const buyB = res.buyLimitGroups.find((g) => g.tier === 'B_STANDARD')!;
  assert.ok(buyHr.entryLimit < spot, 'Buy High Risk must be below spot');
  assert.ok(buyHr.entryLimit > buyAPlus.entryLimit, `Buy HR (${buyHr.entryLimit}) must be closer to spot than A+ (${buyAPlus.entryLimit})`);
  assert.ok(buyAPlus.entryLimit > buyB.entryLimit, `Buy A+ (${buyAPlus.entryLimit}) must be closer to spot than Extreme B (${buyB.entryLimit})`);

  console.log(
    `✓ PASS [1/7]: SMC Proximal Entry Calibration — Old midpoint ${oldMidpoint} vs New Proximal ${buyAPlus.entryLimit} (Zone ${buyAPlus.entryZoneLow}-${buyAPlus.entryZoneHigh}, HR ${buyHr.entryLimit}, B ${buyB.entryLimit})`
  );
}

// ============================================================================
// TEST 2: Quiet Session ATR Dynamic Window (Captures Nearby OB at ~55 pips)
// ============================================================================
{
  const spot = 2650.0;
  // Valid OB only $5.6 below spot (old rigid $11.8–$18.5 window threw this away!)
  const m15Quiet = buildTrendingBullWithClearOb({
    count: 55,
    intervalSec: 900,
    obIndex: 36,
    obLow: 2642.0,
    obHigh: 2643.8,
    fvgLow: 2644.6,
    finalSpot: spot,
    quietMode: true,
  });
  const h1Quiet = buildTrendingBullWithClearOb({
    count: 55,
    intervalSec: 3600,
    obIndex: 34,
    obLow: 2634.0,
    obHigh: 2636.0,
    fvgLow: 2637.0,
    finalSpot: spot,
    quietMode: true,
  });

  const resQuiet = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'BUY',
    candlesByTf: { '1h': h1Quiet, '15min': m15Quiet, '5min': m15Quiet },
    manualAmdOverride: 'DISTRIBUTION',
    strategyMode: 'SMC',
  });

  const buyAPlus = resQuiet.buyLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  const distUsd = Number((spot - buyAPlus.entryLimit).toFixed(1));
  assert.ok(
    distUsd >= 4.5 && distUsd <= 10.5,
    `In quiet ATR session, Setup A+ should capture nearby OB (~55 pips away), got ${distUsd} USD (entry=${buyAPlus.entryLimit})`
  );
  console.log(`✓ PASS [2/7]: Quiet Session ATR Dynamic Window captured nearby OB at ${distUsd} USD (${Math.round(distUsd * 10)} pips) from spot`);
}

// ============================================================================
// TEST 3: Sideways / Ranging Regime Detection & AUTO Switch to SNR Engine
// ============================================================================
{
  const sup = 2620.0;
  const resPrice = 2646.0;
  const spot = 2631.0; // Inside lower half of range

  const h1Range = buildMultiTouchRangingBars({
    count: 65,
    intervalSec: 3600,
    supportPrice: sup,
    resistancePrice: resPrice,
    finalSpot: spot,
  });
  const m15Range = buildMultiTouchRangingBars({
    count: 80,
    intervalSec: 900,
    supportPrice: sup,
    resistancePrice: resPrice,
    finalSpot: spot,
  });
  const m5Range = buildMultiTouchRangingBars({
    count: 80,
    intervalSec: 300,
    supportPrice: sup,
    resistancePrice: resPrice,
    finalSpot: spot,
  });

  const res = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    manualAmdOverride: 'ACCUMULATION',
    strategyMode: 'AUTO',
  });

  assert.equal(
    res.marketRegime.regime,
    'RANGING',
    `Expected RANGING on multi-touch sideways box, got ${res.marketRegime.regime} (score=${res.marketRegime.rangingScore}, adx=${res.marketRegime.adx14}, er=${res.marketRegime.efficiencyRatio}, overlap=${res.marketRegime.overlapRatio}, cross=${res.marketRegime.midlineCrossings})`
  );
  assert.equal(res.activeMethod, 'SNR', 'AUTO mode on RANGING market must switch to SNR engine');
  assert.ok(res.snrRangeMap.majorSupport, 'Major Support zone must be detected');
  assert.ok(res.snrRangeMap.majorResistance, 'Major Resistance zone must be detected');
  assert.ok(
    res.snrRangeMap.majorSupport!.touchCount >= 3,
    `Expected >=3 touches on Support, got ${res.snrRangeMap.majorSupport!.touchCount}`
  );
  assert.ok(
    res.snrRangeMap.majorResistance!.touchCount >= 3,
    `Expected >=3 touches on Resistance, got ${res.snrRangeMap.majorResistance!.touchCount}`
  );
  assert.ok(
    Math.abs(res.snrRangeMap.majorSupport!.centerPrice - sup) <= 2.5,
    `Support center (${res.snrRangeMap.majorSupport!.centerPrice}) must align closely with ${sup}`
  );
  assert.ok(
    Math.abs(res.snrRangeMap.majorResistance!.centerPrice - resPrice) <= 2.5,
    `Resistance center (${res.snrRangeMap.majorResistance!.centerPrice}) must align closely with ${resPrice}`
  );

  // Verify BUY SNR setups (Support bounce -> Mid-Range TP1 -> 85% Resistance TP2 -> Resistance+ TP Max)
  const snrBuyA = res.buyLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  const snrBuyB = res.buyLimitGroups.find((g) => g.tier === 'B_STANDARD')!;
  const snrSellA = res.sellLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  const snrSellB = res.sellLimitGroups.find((g) => g.tier === 'B_STANDARD')!;

  assert.equal(snrBuyA.strategyMethod, 'SNR');
  assert.ok(snrBuyA.entryLimit < spot && snrBuyA.entryLimit >= sup - 0.5 && snrBuyA.entryLimit <= sup + 3.5, `SNR Buy A+ (${snrBuyA.entryLimit}) must sit at proximal Support ~${sup}`);
  assert.ok(snrBuyA.stopLoss < sup, `SNR Buy A+ SL (${snrBuyA.stopLoss}) must sit safely below Support ${sup}`);
  assert.ok(snrBuyA.tp1 > snrBuyA.entryLimit && snrBuyA.tp2 > snrBuyA.tp1 && snrBuyA.tpMax > snrBuyA.tp2, 'SNR Buy TP ladder must be strictly ascending');
  assert.ok(snrBuyB.entryLimit < snrBuyA.entryLimit, `SNR Buy SFP B (${snrBuyB.entryLimit}) must sit deeper than Bounce A+ (${snrBuyA.entryLimit})`);

  assert.equal(snrSellA.strategyMethod, 'SNR');
  assert.ok(snrSellA.entryLimit > spot && snrSellA.entryLimit <= resPrice + 0.5 && snrSellA.entryLimit >= resPrice - 3.5, `SNR Sell A+ (${snrSellA.entryLimit}) must sit at proximal Resistance ~${resPrice}`);
  assert.ok(snrSellA.stopLoss > resPrice, `SNR Sell A+ SL (${snrSellA.stopLoss}) must sit safely above Resistance ${resPrice}`);
  assert.ok(snrSellA.tp1 < snrSellA.entryLimit && snrSellA.tp2 < snrSellA.tp1 && snrSellA.tpMax < snrSellA.tp2, 'SNR Sell TP ladder must be strictly descending');
  assert.ok(snrSellB.entryLimit > snrSellA.entryLimit, `SNR Sell SFP B (${snrSellB.entryLimit}) must sit higher than Bounce A+ (${snrSellA.entryLimit})`);

  console.log(
    `✓ PASS [3/7]: Ranging Regime (${res.marketRegime.rangingScore}%, ADX ${res.marketRegime.adx14}, ER ${res.marketRegime.efficiencyRatio}) -> AUTO SNR | Sup ${res.snrRangeMap.majorSupport!.proximalEdge} (${res.snrRangeMap.majorSupport!.touchCount}x) Buy=${snrBuyA.entryLimit} TP1=${snrBuyA.tp1} TP2=${snrBuyA.tp2} | Res ${res.snrRangeMap.majorResistance!.proximalEdge} (${res.snrRangeMap.majorResistance!.touchCount}x) Sell=${snrSellA.entryLimit}`
  );

  // ============================================================================
  // TEST 4: High-Impact News Breakout Guard Pauses SNR < 60m before CPI/NFP/FOMC
  // ============================================================================
  const nowMs = Date.UTC(2026, 10, 20, 13, 0, 0);
  const cpiIn35MinIso = new Date(nowMs + 35 * 60_000).toISOString();
  const cpiIn4HoursIso = new Date(nowMs + 240 * 60_000).toISOString();

  const guarded = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    manualAmdOverride: 'ACCUMULATION',
    strategyMode: 'AUTO',
    upcomingMacroEvents: [{ title: 'Core CPI m/m', date: cpiIn35MinIso, impact: 'High', country: 'USD' }],
    nowMs,
  });

  assert.equal(guarded.newsBreakoutGuard.isBreakoutRisk, true);
  assert.equal(guarded.newsBreakoutGuard.shouldPauseSnr, true);
  assert.equal(guarded.marketRegime.regime, 'RANGING');
  assert.equal(
    guarded.activeMethod,
    'SMC',
    'AUTO mode MUST pause SNR mean-reversion when High-Impact CPI is < 60 min away!'
  );

  const safeLater = evaluateHighImpactNewsGuard({
    events: [{ title: 'Core CPI m/m', date: cpiIn4HoursIso, impact: 'High', country: 'USD' }],
    nowMs,
  });
  assert.equal(safeLater.isBreakoutRisk, false, 'Event 4 hours away must not trigger breakout guard');

  console.log('✓ PASS [4/7]: High-Impact News Breakout Guard pauses AUTO SNR 35m before CPI & clears when 4h away');

  // ============================================================================
  // TEST 5: MT5 Broker Price Offset Calibration (+2.3 USD & -1.7 USD Invariance)
  // ============================================================================
  const offsetPos = 2.3;
  const shiftedPos = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    manualAmdOverride: 'ACCUMULATION',
    strategyMode: 'AUTO',
    mt5PriceOffsetUsd: offsetPos,
  });

  assert.equal(shiftedPos.rawFeedSpotPrice, spot);
  assert.equal(shiftedPos.spotPrice, Number((spot + offsetPos).toFixed(2)));
  assert.equal(shiftedPos.activeMethod, res.activeMethod, 'MT5 offset must never alter activeMethod');
  assert.equal(shiftedPos.marketRegime.rangingScore, res.marketRegime.rangingScore, 'MT5 offset must never alter regime math');

  const shiftedBuyA = shiftedPos.buyLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  assert.equal(
    shiftedBuyA.entryLimit,
    Number((snrBuyA.entryLimit + offsetPos).toFixed(1)),
    'Entry limit must shift by exact +2.3 USD'
  );
  assert.equal(
    shiftedBuyA.stopLoss,
    Number((snrBuyA.stopLoss + offsetPos).toFixed(1)),
    'Stop loss must shift by exact +2.3 USD'
  );
  assert.equal(
    shiftedBuyA.tp1,
    Number((snrBuyA.tp1 + offsetPos).toFixed(1)),
    'TP1 must shift by exact +2.3 USD'
  );
  assert.equal(shiftedBuyA.slPips, snrBuyA.slPips, 'SL pips must remain 100% invariant');
  assert.equal(shiftedBuyA.tp1Pips, snrBuyA.tp1Pips, 'TP1 pips must remain 100% invariant');

  const offsetNeg = -1.7;
  const shiftedNeg = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    manualAmdOverride: 'ACCUMULATION',
    strategyMode: 'AUTO',
    mt5PriceOffsetUsd: offsetNeg,
  });
  assert.equal(shiftedNeg.spotPrice, Number((spot + offsetNeg).toFixed(2)));
  assert.equal(
    shiftedNeg.sellLimitGroups[0].entryLimit,
    Number((snrSellA.entryLimit + offsetNeg).toFixed(1))
  );

  console.log('✓ PASS [5/7]: MT5 Broker Price Offset (+2.3 / -1.7 USD) shifts all levels linearly with zero math distortion');

  // ============================================================================
  // TEST 6: Manual Strategy Force Overrides (SMC on Ranging, SNR on Trending)
  // ============================================================================
  const forcedSmcOnRange = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    strategyMode: 'SMC',
  });
  assert.equal(forcedSmcOnRange.activeMethod, 'SMC');
  assert.equal(forcedSmcOnRange.buyLimitGroups[0].strategyMethod, 'SMC');

  const forcedSnrOnRange = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'MIXED',
    candlesByTf: { '1h': h1Range, '15min': m15Range, '5min': m5Range },
    strategyMode: 'SNR',
  });
  assert.equal(forcedSnrOnRange.activeMethod, 'SNR');
  assert.equal(forcedSnrOnRange.buyLimitGroups[0].strategyMethod, 'SNR');

  console.log('✓ PASS [6/7]: Manual strategy overrides (SMC / SNR) work cleanly');

  // ============================================================================
  // TEST 7: History Reconciliation Coexistence (SMC vs SNR do not collide)
  // ============================================================================
  const existingSmc: SmcStoredSignalRecord = {
    uid: 'smc-existing-1',
    dateKey: '2026-11-20',
    createdAtIso: '2026-11-20T06:00:00.000Z',
    createdTimeWib: '13:00 WIB',
    tradingMode: 'SCALP',
    spotPriceAtCapture: spot,
    dominantBias: 'NETRAL',
    pdZone: 'DISCOUNT',
    positionPct: 40,
    recommendedSide: 'BUY',
    direction: 'BUY',
    tier: 'A_PLUS',
    strategyMethod: 'SMC',
    headerTitle: 'Buy Limit A+ (OB+FVG)',
    entryLimit: snrBuyA.entryLimit, // Same exact price, different strategy!
    stopLoss: snrBuyA.entryLimit - 5.2,
    slPips: 50,
    slPoints: 20,
    tp1: snrBuyA.entryLimit + 5.0,
    tp1Pips: 50,
    tp2: snrBuyA.entryLimit + 10.0,
    tpMax: snrBuyA.entryLimit + 20.0,
    tpMaxRrLabel: '1:4',
    isTaken: true,
    status: 'ACTIVE',
    batchStatus: 'ON_GOING',
    promotedDateKey: '2026-11-20',
    closedAtIso: null,
    closedDateKey: null,
    closedTimeWib: null,
    resultPips: null,
  };

  const reconciled = reconcileIncomingSignalsWithDeleted({
    storedSignals: [existingSmc],
    deletedSignals: [],
    incomingGroups: [snrBuyA],
    tradingMode: 'SCALP',
    currentDayKey: '2026-11-20',
    nowIso: '2026-11-20T07:00:00.000Z',
    nowWib: '14:00 WIB',
    spotPrice: spot,
    dominantBias: 'NETRAL',
    pdZone: 'DISCOUNT',
    positionPct: 40,
    recommendedSide: 'BUY',
    resurfaceDeletedSignals: true,
    mode: 'FULL_PULL',
    isManualTrigger: true,
  });

  assert.equal(reconciled.addedCount, 1, 'New SNR setup must be added distinctly without overwriting taken SMC setup');
  assert.equal(reconciled.nextSignals.length, 2, 'Taken SMC setup must remain preserved alongside new SNR setup');
  const newlyStoredSnr = reconciled.nextSignals.find((s) => s.strategyMethod === 'SNR');
  assert.ok(newlyStoredSnr, 'Stored record must preserve strategyMethod=SNR');
  assert.equal(newlyStoredSnr?.touchCount, snrBuyA.touchCount);

  console.log('✓ PASS [7/7]: SMC & SNR setups coexist cleanly in Offline Vault & History reconciliation');
}

// Verify Impulsive Drop guard on classifyMarketRegime directly
{
  const choppyBars = buildMultiTouchRangingBars({
    count: 60,
    intervalSec: 900,
    supportPrice: 2620,
    resistancePrice: 2640,
    finalSpot: 2625,
  });
  const forcedDrop = classifyMarketRegime({
    primaryCandles: choppyBars,
    timeframeLabel: '1H/M15',
    requestedStrategy: 'AUTO',
    isImpulsiveMomentumWithoutChoch: true,
  });
  assert.notEqual(
    forcedDrop.regime,
    'RANGING',
    'Impulsive momentum without CHoCH must dampen rangingScore and prevent false RANGING'
  );
  assert.equal(forcedDrop.activeMethod, 'SMC');
  console.log('✓ PASS [8/12]: Impulsive momentum guard prevents false RANGING classification');
}

// ============================================================================
// TEST 9: Bearish SMC Proximal Entry Fill (Symmetric Verification)
// ============================================================================
{
  const obHigh = 2660.0;
  const obLow = 2657.0;
  const fvgHigh = 2655.2; // Zone [2655.2 .. 2660.0], old midpoint = 2657.6
  const spot = 2648.0;

  const buildBearObBars = (count: number, intervalSec: number, obIdx: number, hi: number, lo: number, fvgHi: number): ConfluenceCandle[] => {
    const out: ConfluenceCandle[] = [];
    const startTime = BASE_END_SEC - (count - 1) * intervalSec;
    let px = hi + obIdx * 0.5;
    for (let i = 0; i < count; i++) {
      const t = startTime + i * intervalSec;
      if (i === obIdx) {
        out.push({ time: t, open: lo + 0.2, high: hi, low: lo, close: hi - 0.3, volume: 1500 });
        px = hi - 0.3;
      } else if (i === obIdx + 1) {
        const impClose = fvgHi - 2.2;
        out.push({ time: t, open: hi - 0.3, high: hi - 0.15, low: impClose - 0.3, close: impClose, volume: 2900 });
        px = impClose;
      } else if (i === obIdx + 2) {
        const cClose = Math.min(fvgHi - 2.4, px - 1.2);
        out.push({ time: t, open: px, high: fvgHi, low: cClose - 0.4, close: cClose, volume: 1800 });
        px = cClose;
      } else if (i > obIdx + 2) {
        const prog = (i - (obIdx + 2)) / Math.max(1, count - 1 - (obIdx + 2));
        const target = i === count - 1 ? spot : fvgHi - 2.5 - prog * Math.max(2.0, (fvgHi - 2.5) - spot);
        const open = px;
        const close = Number(target.toFixed(2));
        out.push({
          time: t,
          open: Number(open.toFixed(2)),
          high: Number(Math.min(fvgHi - 0.4, Math.max(open, close) + 0.6).toFixed(2)),
          low: Number((Math.min(open, close) - 0.6).toFixed(2)),
          close,
          volume: 1200,
        });
        px = close;
      } else {
        const open = px;
        const close = Number((open - 0.4).toFixed(2));
        out.push({ time: t, open: Number(open.toFixed(2)), high: Number((open + 0.5).toFixed(2)), low: Number((close - 0.5).toFixed(2)), close, volume: 1100 });
        px = close;
      }
    }
    return out;
  };

  const bearM15 = buildBearObBars(55, 900, 34, obHigh, obLow, fvgHigh);
  const bear1H = buildBearObBars(55, 3600, 32, 2672, 2669, 2667);
  const bearRes = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: spot,
    macroBias: 'SELL',
    candlesByTf: { '1h': bear1H, '15min': bearM15, '5min': bearM15 },
    manualAmdOverride: 'DISTRIBUTION',
    strategyMode: 'AUTO',
  });

  assert.equal(bearRes.activeMethod, 'SMC');
  const sellAPlus = bearRes.sellLimitGroups.find((g) => g.tier === 'A_PLUS')!;
  const oldBearMid = Number(((obHigh + fvgHigh) / 2).toFixed(1)); // 2657.6
  assert.ok(
    sellAPlus.entryLimit < oldBearMid - 0.8,
    `Bearish proximal Sell Limit (${sellAPlus.entryLimit}) must sit closer to spot than old 50% midpoint (${oldBearMid})`
  );
  assert.ok(
    sellAPlus.entryLimit >= 2654.9 && sellAPlus.entryLimit <= 2656.5,
    `Bearish proximal Sell Limit (${sellAPlus.entryLimit}) should land on proximal bottom lip of [2655.2..2660.0]`
  );
  console.log(`✓ PASS [9/12]: Bearish SMC Proximal Entry — Old midpoint ${oldBearMid} vs New Proximal ${sellAPlus.entryLimit}`);
}

// ============================================================================
// TEST 10: Narrow Asia Range ($10 Box) & Wide NY Range ($30 Box) SNR Calibration
// ============================================================================
{
  const asiaBars = buildMultiTouchRangingBars({
    count: 75,
    intervalSec: 900,
    supportPrice: 2630.0,
    resistancePrice: 2640.0,
    finalSpot: 2635.0,
  });
  const asiaRes = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: 2635.0,
    macroBias: 'MIXED',
    candlesByTf: { '1h': asiaBars, '15min': asiaBars, '5min': asiaBars },
    strategyMode: 'AUTO',
  });
  assert.equal(asiaRes.activeMethod, 'SNR');
  assert.ok(
    asiaRes.snrRangeMap.majorSupport!.touchCount >= 3 && asiaRes.snrRangeMap.majorSupport!.touchCount <= 12,
    `Calibrated primary-TF touchCount should be realistic (3..12), got ${asiaRes.snrRangeMap.majorSupport!.touchCount}`
  );
  const asiaBuyA = asiaRes.buyLimitGroups[0];
  assert.ok(asiaBuyA.entryLimit < 2635.0 && asiaBuyA.stopLoss < asiaBuyA.entryLimit && asiaBuyA.tp1 > asiaBuyA.entryLimit && asiaBuyA.tp2 > asiaBuyA.tp1);

  const wideBars = buildMultiTouchRangingBars({
    count: 75,
    intervalSec: 900,
    supportPrice: 2610.0,
    resistancePrice: 2640.0,
    finalSpot: 2624.0,
  });
  const wideRes = evaluateSmcSignalEngine({
    tradingMode: 'SCALP',
    livePrice: 2624.0,
    macroBias: 'MIXED',
    candlesByTf: { '1h': wideBars, '15min': wideBars, '5min': wideBars },
    strategyMode: 'AUTO',
  });
  assert.equal(wideRes.activeMethod, 'SNR');
  const wideBuyA = wideRes.buyLimitGroups[0];
  // On a $30 range (2610..2640), Buy ~2612 -> SL <= 70p, TP2 capped at healthy scalping 1:2 (~2624-2629), TP Max extends to opposite wall (~2635+)
  assert.ok(wideBuyA.slPips >= 35 && wideBuyA.slPips <= 70, `Scalp SNR SL (${wideBuyA.slPips}p) should stay within 35..70p`);
  assert.ok(wideBuyA.tp2 >= 2622.0 && wideBuyA.tp2 <= 2632.0, `Wide range Scalp TP2 (${wideBuyA.tp2}) should stay capped at healthy ~1:2 scalping R:R`);
  assert.ok(wideBuyA.tpMax >= 2634.0, `Wide range TP Max (${wideBuyA.tpMax}) should reach opposite boundary`);
  console.log(`✓ PASS [10/12]: Narrow Asia ($10) & Wide NY ($30) SNR calibrated — touches=${asiaRes.snrRangeMap.majorSupport!.touchCount}x, SL=${wideBuyA.slPips}p, Wide TP1=${wideBuyA.tp1}, TP2=${wideBuyA.tp2}, TPMax=${wideBuyA.tpMax}`);
}

// ============================================================================
// TEST 11: SWING Mode (1D / 4H / 1H) Trending & Ranging Calibration
// ============================================================================
{
  const swingRange4h = buildMultiTouchRangingBars({
    count: 65,
    intervalSec: 14400,
    supportPrice: 2580.0,
    resistancePrice: 2640.0,
    finalSpot: 2608.0,
  });
  const swingRange1h = buildMultiTouchRangingBars({
    count: 80,
    intervalSec: 3600,
    supportPrice: 2580.0,
    resistancePrice: 2640.0,
    finalSpot: 2608.0,
  });
  const swingSnr = evaluateSmcSignalEngine({
    tradingMode: 'SWING',
    livePrice: 2608.0,
    macroBias: 'MIXED',
    candlesByTf: { '1day': swingRange4h, '4h': swingRange4h, '1h': swingRange1h },
    strategyMode: 'AUTO',
  });
  assert.equal(swingSnr.marketRegime.timeframeLabel, '4H/1H');
  assert.equal(swingSnr.activeMethod, 'SNR');
  assert.ok(swingSnr.buyLimitGroups[0].entryLimit < 2608.0);
  assert.ok(swingSnr.sellLimitGroups[0].entryLimit > 2608.0);
  console.log(`✓ PASS [11/12]: SWING Mode (4H/1H) Ranging -> SNR calibrated (Buy=${swingSnr.buyLimitGroups[0].entryLimit}, Sell=${swingSnr.sellLimitGroups[0].entryLimit})`);
}

// ============================================================================
// TEST 12: Broken Resistance / Post-News Breakout Invalidates Old SNR Ceiling
// ============================================================================
{
  const breakoutBars = buildMultiTouchRangingBars({
    count: 75,
    intervalSec: 900,
    supportPrice: 2620.0,
    resistancePrice: 2640.0,
    finalSpot: 2639.0,
  });
  // Append 5 violent bullish breakout candles closing well above 2640 -> 2662
  let lastT = breakoutBars[breakoutBars.length - 1].time;
  let lastC = 2640.5;
  for (let k = 1; k <= 5; k++) {
    lastT += 900;
    const open = lastC;
    const close = Number((open + 4.4).toFixed(2));
    breakoutBars.push({
      time: lastT,
      open,
      high: close + 0.6,
      low: open - 0.3,
      close,
      volume: 3500,
    });
    lastC = close;
  }

  const zonesAfterBreak = detectSnrZones({
    spotPrice: lastC,
    tradingMode: 'SCALP',
    candlesByTf: { '15min': breakoutBars, '1h': breakoutBars },
    fallbackRangeLow: 2620,
    fallbackRangeHigh: lastC + 6,
  });
  // Old resistance at 2640 is now BELOW spot (2662) and broken — must NOT appear as majorResistance!
  assert.ok(
    !zonesAfterBreak.majorResistance || zonesAfterBreak.majorResistance.proximalEdge > lastC,
    'Broken old resistance below spot must never be returned as active Resistance'
  );
  console.log('✓ PASS [12/12]: Post-breakout validation rejects broken S/R zones cleanly');
}

console.log('\nALL 12 SMC/SNR CALIBRATION & ACCURACY TESTS PASSED ✓');
