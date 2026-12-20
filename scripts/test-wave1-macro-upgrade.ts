import assert from 'node:assert/strict';
import {
  buildRbobGasolinePulseFromBars,
  classifyFomcPillar,
  computeCreditSpreadPulse,
  computeDeterministicMacroSnapshot,
  computeDualHorizonAnalysis,
  computeIntradaySpikeReversalFromBars,
  computeLeadingIndicatorChain,
  computeLiveFundamentalPulse,
  computeRealYieldProxyPulse,
  createUnavailableFedWatchState,
  deriveUs02yIntradayYieldBarsFromZt,
  evaluateBreakingHeadlineContext,
  evaluateSingleEventForGold,
  isRelevantUsdMacroEvent,
  normalizeCanonicalMacroTitleKey,
  type BreakingNewsHeadline,
  type IntradayOhlcBar,
  type MacroCalendarEvent,
  type MacroNewsSnapshot,
} from '../src/utils/macroNewsEngine';

// Minimal localStorage shim for Node environment
const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => mem.set(k, String(v)),
    removeItem: (k: string) => mem.delete(k),
    clear: () => mem.clear(),
  },
  configurable: true,
});

function makeEvent(overrides: Partial<MacroCalendarEvent>): MacroCalendarEvent {
  const title = overrides.title || 'Core CPI m/m';
  const actualNum = overrides.actualNum !== undefined ? overrides.actualNum : null;
  const forecastNum = overrides.forecastNum !== undefined ? overrides.forecastNum : 0.3;
  const previousNum = overrides.previousNum !== undefined ? overrides.previousNum : 0.3;
  const evalRes = evaluateSingleEventForGold(title, actualNum, forecastNum, previousNum);

  return {
    id: overrides.id || `ev-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title,
    country: 'USD',
    date: overrides.date || new Date(Date.now() + 2 * 3600_000).toISOString(),
    impact: overrides.impact || 'High',
    forecast: overrides.forecast ?? (forecastNum !== null ? `${forecastNum}%` : ''),
    previous: overrides.previous ?? (previousNum !== null ? `${previousNum}%` : ''),
    actual: overrides.actual ?? (actualNum !== null ? `${actualNum}%` : ''),
    forecastNum,
    previousNum,
    actualNum,
    unit: overrides.unit ?? '%',
    pillar: overrides.pillar || classifyFomcPillar(title),
    isInverseIndicator: overrides.isInverseIndicator ?? true,
    eventBiasForGold: overrides.eventBiasForGold || evalRes.bias,
    biasReasonId: overrides.biasReasonId || evalRes.reasonId,
    biasReasonEn: overrides.biasReasonEn || evalRes.reasonEn,
    isLiveFeed: true,
    eventCategory: 'PRIMARY_HIGH_IMPACT',
    ...overrides,
  };
}

function makeBaseIntermarket(
  overrides: Partial<MacroNewsSnapshot['intermarketPulse']> = {}
): MacroNewsSnapshot['intermarketPulse'] {
  const nowIso = new Date().toISOString();
  return {
    dxy: {
      symbol: 'DXY',
      yahooTicker: 'DX-Y.NYB',
      name: 'US Dollar Index',
      price: 105.0,
      previousClose: 104.9,
      change: 0.1,
      changePercent: 0.1,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'DXY mendatar',
      summaryEn: 'DXY flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    us10y: {
      symbol: 'US10Y',
      yahooTicker: '^TNX',
      name: 'US 10Y Treasury Yield',
      price: 4.35,
      previousClose: 4.34,
      change: 0.01,
      changePercent: 0.23,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US10Y stabil',
      summaryEn: 'US10Y flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    us02y: {
      symbol: 'US02Y',
      yahooTicker: '2YY=F',
      name: 'US 2Y Treasury Yield',
      price: 4.1,
      previousClose: 4.09,
      change: 0.01,
      changePercent: 0.24,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US02Y stabil',
      summaryEn: 'US02Y flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    usoil: {
      symbol: 'USOIL',
      yahooTicker: 'CL=F',
      name: 'WTI Crude Oil',
      price: 70.5,
      previousClose: 70.4,
      change: 0.1,
      changePercent: 0.14,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'WTI stabil',
      summaryEn: 'WTI flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Intraday Spike Reversal Tracker + ZT=F Inverse 2Y Bar Derivation
// ---------------------------------------------------------------------------
{
  const baseTs = Math.floor(Date.now() / 1000) - 5 * 3600;
  const yieldBars: IntradayOhlcBar[] = [
    { ts: baseTs + 0, high: 4.11, low: 4.09, close: 4.1 },
    { ts: baseTs + 300, high: 4.19, low: 4.12, close: 4.18 },
    { ts: baseTs + 600, high: 4.18, low: 4.13, close: 4.14 },
    { ts: baseTs + 900, high: 4.14, low: 4.08, close: 4.09 },
    { ts: baseTs + 1200, high: 4.1, low: 4.07, close: 4.08 },
  ];
  const rev10y = computeIntradaySpikeReversalFromBars({
    symbol: 'US10Y',
    currentPrice: 4.08,
    bars: yieldBars,
  });
  assert.equal(rev10y.intradayReversalState, 'BEARISH_REVERSAL_FROM_SPIKE');
  assert.ok((rev10y.changeFromIntradayHighBps ?? 0) <= -3.5);
  assert.ok(rev10y.intradayWindowLabelEn?.includes('reversed'));

  const dxyBars: IntradayOhlcBar[] = [
    { ts: baseTs + 0, high: 105.05, low: 104.95, close: 105.0 },
    { ts: baseTs + 300, high: 105.45, low: 105.1, close: 105.4 },
    { ts: baseTs + 600, high: 105.35, low: 105.05, close: 105.1 },
    { ts: baseTs + 900, high: 105.15, low: 104.92, close: 104.96 },
  ];
  const revDxy = computeIntradaySpikeReversalFromBars({
    symbol: 'DXY',
    currentPrice: 104.96,
    bars: dxyBars,
  });
  assert.equal(revDxy.intradayReversalState, 'BEARISH_REVERSAL_FROM_SPIKE');
  assert.ok((revDxy.changeFromIntradayHighPct ?? 0) <= -0.22);

  const ztBars: IntradayOhlcBar[] = [
    { ts: baseTs + 0, high: 103.02, low: 102.98, close: 103.0 },
    { ts: baseTs + 300, high: 102.95, low: 102.72, close: 102.76 },
    { ts: baseTs + 600, high: 102.9, low: 102.78, close: 102.88 },
    { ts: baseTs + 900, high: 103.08, low: 102.9, close: 103.05 },
  ];
  const derivedUs02yBars = deriveUs02yIntradayYieldBarsFromZt({
    baseYield: 4.08,
    ztPreviousClose: 103.0,
    ztBars,
  });
  assert.equal(derivedUs02yBars.length, 4);
  const revUs02y = computeIntradaySpikeReversalFromBars({
    symbol: 'US02Y',
    currentPrice: derivedUs02yBars[derivedUs02yBars.length - 1].close,
    bars: derivedUs02yBars,
  });
  assert.equal(revUs02y.intradayReversalState, 'BEARISH_REVERSAL_FROM_SPIKE');
  console.log('✓ PASS [1]: Intraday spike reversal tracker & ZT=F inverse 2Y derivation verified');
}

// ---------------------------------------------------------------------------
// 2. Dec 9 Warsh FOMC Regression: Priced-in Hike + Post-Spike Yield Fade + Natural Tightening Speech
// ---------------------------------------------------------------------------
{
  const nowIso = new Date().toISOString();
  const fomcMeetingEv = makeEvent({
    id: 'fomc-dec-warsh',
    title: 'Federal Funds Rate',
    date: new Date(Date.now() - 35 * 60_000).toISOString(),
    impact: 'High',
    forecast: '4.25%',
    previous: '4.00%',
    actual: '4.25%',
    forecastNum: 4.25,
    previousNum: 4.0,
    actualNum: 4.25,
    pillar: 'POLICY',
    eventBiasForGold: 'SELL',
  });

  const warshSpeechText =
    'Fed Chair Warsh: Financial conditions have tightened significantly, credit spreads widened, and strong dollar curbs inflation; no change to QT or balance sheet pace.';
  const warshEval = evaluateBreakingHeadlineContext(warshSpeechText, '', ['Fed', 'Warsh', 'Credit Spread']);
  assert.equal(
    warshEval.sentimentForGold,
    'BULLISH',
    `Expected Warsh natural-tightening speech to score BULLISH for Gold, got ${warshEval.sentimentForGold}`
  );

  const warshBreaking: BreakingNewsHeadline = {
    id: 'warsh-live-press',
    title: warshSpeechText,
    source: 'FinancialJuice',
    pubDate: nowIso,
    matchedKeywords: ['Fed', 'Warsh', 'Credit Spread'],
    impact: 'HIGH',
    sentimentForGold: warshEval.sentimentForGold,
    channelType: 'FED_SPEECH',
    aiEvaluationId: warshEval.aiEvaluationId,
    aiEvaluationEn: warshEval.aiEvaluationEn,
  };

  const intermarketWithFade = makeBaseIntermarket({
    dxy: {
      symbol: 'DXY',
      yahooTicker: 'DX-Y.NYB',
      name: 'US Dollar Index',
      price: 105.05,
      previousClose: 104.95,
      change: 0.1,
      changePercent: 0.1,
      direction: 'UP',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'DXY berbalik turun dari puncak spike',
      summaryEn: 'DXY fading from spike high',
      updatedAt: nowIso,
      isAvailable: true,
      intradayPeakHigh: 105.45,
      changeFromIntradayHighPct: -0.38,
      intradayReversalState: 'BEARISH_REVERSAL_FROM_SPIKE',
      intradayWindowLabelId: 'DXY berbalik turun -0.38% dari puncak 6J',
      intradayWindowLabelEn: 'DXY reversed -0.38% from 6H high',
    },
    us10y: {
      symbol: 'US10Y',
      yahooTicker: '^TNX',
      name: 'US 10Y Treasury Yield',
      price: 4.32,
      previousClose: 4.31,
      change: 0.01,
      changePercent: 0.23,
      direction: 'UP',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US10Y gagal bertahan di puncak',
      summaryEn: 'US10Y fading off spike peak',
      updatedAt: nowIso,
      isAvailable: true,
      intradayPeakHigh: 4.39,
      changeFromIntradayHighBps: -7.0,
      intradayReversalState: 'BEARISH_REVERSAL_FROM_SPIKE',
      intradayWindowLabelId: 'US10Y berbalik turun -7.0 bps dari puncak 6J',
      intradayWindowLabelEn: 'US10Y reversed -7.0 bps from 6H peak',
    },
    us02y: {
      symbol: 'US02Y',
      yahooTicker: '2YY=F',
      name: 'US 2Y Treasury Yield',
      price: 4.09,
      previousClose: 4.08,
      change: 0.01,
      changePercent: 0.24,
      direction: 'UP',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US02Y melemah dari puncak 6J',
      summaryEn: 'US02Y fading from 6H spike',
      updatedAt: nowIso,
      isAvailable: true,
      intradayPeakHigh: 4.16,
      changeFromIntradayHighBps: -7.0,
      intradayReversalState: 'BEARISH_REVERSAL_FROM_SPIKE',
      intradayWindowLabelId: 'US02Y berbalik turun -7.0 bps dari puncak 6J',
      intradayWindowLabelEn: 'US02Y reversed -7.0 bps from 6H peak',
    },
  });

  const pricedInFedWatch = {
    ...createUnavailableFedWatchState(),
    isAvailable: true,
    fomcMeetingDate: 'Dec 9, 2026',
    cutProbability: 2,
    holdProbability: 13,
    hikeProbability: 85,
    dominantOutcome: 'HIKE' as const,
    isPricedInSaturated: true,
    saturationScenario: 'HIKE' as const,
    hawkishShiftDetected: true,
    summaryNoteId: 'Pasar memprice-in kenaikan 25 bps (85%).',
    summaryNoteEn: 'Market priced in 25 bps hike (85%).',
  };

  const warshSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [fomcMeetingEv],
    intermarketPulse: intermarketWithFade,
    breakingNews: [warshBreaking],
    cmeFedWatch: pricedInFedWatch,
    selectedEventId: fomcMeetingEv.id,
  });

  assert.notEqual(
    warshSnap.scenarioMatrix.dynamicPivotType,
    'HAWKISH_OVERRIDE',
    'Priced-in FOMC hike with post-spike yield fade & natural-tightening speech must NOT trigger HAWKISH_OVERRIDE'
  );
  assert.notEqual(
    warshSnap.scenarioMatrix.dominantBias,
    'SELL',
    `Expected post-spike fade + tightening-brake speech to avoid naive 1-way SELL bias; got ${warshSnap.scenarioMatrix.dominantBias}`
  );

  const dual = computeDualHorizonAnalysis({
    breakingNews: warshSnap.breakingNews,
    dominantBias: warshSnap.scenarioMatrix.dominantBias,
    buyProbability: warshSnap.scenarioMatrix.buyProbability,
    sellProbability: warshSnap.scenarioMatrix.sellProbability,
    mixedProbability: warshSnap.scenarioMatrix.mixedProbability,
    cmeFedWatch: warshSnap.cmeFedWatch ?? pricedInFedWatch,
    dxy: warshSnap.intermarketPulse.dxy,
    us02y: warshSnap.intermarketPulse.us02y,
    us10y: warshSnap.intermarketPulse.us10y,
    primaryEvent: warshSnap.scenarioMatrix.primaryEvent,
    isSimultaneousRelease: warshSnap.scenarioMatrix.isSimultaneousRelease,
    simultaneousAlignment: warshSnap.scenarioMatrix.simultaneousAlignment,
    calendarEvents: warshSnap.calendarEvents,
  });
  assert.equal(dual.movementType, 'TWO_WAY_SWEEP_FIRST');
  assert.ok((dual.spikeTriggerReasonsEn || []).some((r) => /Intraday Reversal/i.test(r)));

  console.log('✓ PASS [2]: Dec 9 Warsh FOMC regression (priced-in hike + intraday yield fade + natural tightening speech) verified');
}

// ---------------------------------------------------------------------------
// 3. Simultaneous Inflation Cluster Hierarchy (Core > Headline) vs Cross-Pillar Whipsaw
// ---------------------------------------------------------------------------
{
  const slotIso = new Date(Date.now() + 90 * 60_000).toISOString();
  const coreCpiM = makeEvent({
    id: 'sim-core-cpi-m',
    title: 'Core CPI m/m',
    date: slotIso,
    previousNum: 0.3,
    forecastNum: 0.2,
    actualNum: null,
    previous: '0.3%',
    forecast: '0.2%',
    actual: '',
  });
  const headlineCpiM = makeEvent({
    id: 'sim-cpi-m',
    title: 'CPI m/m',
    date: slotIso,
    previousNum: 0.2,
    forecastNum: 0.3,
    actualNum: null,
    previous: '0.2%',
    forecast: '0.3%',
    actual: '',
  });

  const cpiClusterSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [coreCpiM, headlineCpiM],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: coreCpiM.id,
  });

  assert.equal(cpiClusterSnap.scenarioMatrix.isSimultaneousRelease, true);
  assert.equal(cpiClusterSnap.scenarioMatrix.simultaneousAlignment, 'ALIGNED_BUY');
  assert.equal(cpiClusterSnap.scenarioMatrix.dominantBias, 'BUY');
  assert.ok(
    cpiClusterSnap.scenarioMatrix.buyArguments.some((a) => a.tag === 'INFLATION • CORE > HEADLINE'),
    'Core > Headline hierarchy argument must be emitted'
  );
  assert.equal(cpiClusterSnap.scenarioMatrix.preNewsFlow?.inflationForensics?.hasCoreVsHeadlineDivergence, true);

  const releasedSlotIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const ismSvc = makeEvent({
    id: 'sim-ism-svc',
    title: 'ISM Services PMI',
    date: releasedSlotIso,
    previousNum: 54.0,
    forecastNum: 53.5,
    actualNum: 56.2,
    previous: '54.0',
    forecast: '53.5',
    actual: '56.2',
    unit: '',
    pillar: 'GROWTH',
    isInverseIndicator: false,
  });
  const jolts = makeEvent({
    id: 'sim-jolts',
    title: 'JOLTS Job Openings',
    date: releasedSlotIso,
    previousNum: 7.8,
    forecastNum: 7.75,
    actualNum: 7.1,
    previous: '7.80M',
    forecast: '7.75M',
    actual: '7.10M',
    unit: 'M',
    pillar: 'LABOR',
    isInverseIndicator: false,
  });

  const crossPillarSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [ismSvc, jolts],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: ismSvc.id,
  });
  assert.equal(crossPillarSnap.scenarioMatrix.simultaneousAlignment, 'CONFLICTING_WHIPSAW');

  console.log('✓ PASS [3]: Core > Headline simultaneous cluster hierarchy & cross-pillar whipsaw preservation verified');
}

// ---------------------------------------------------------------------------
// 4. Base Effect Divergence (m/m vs y/y) & Unrounded Rounding-Boundary Caution
// ---------------------------------------------------------------------------
{
  const preSlotIso = new Date(Date.now() + 90 * 60_000).toISOString();
  const coreMPre = makeEvent({
    id: 'be-core-m-pre',
    title: 'Core CPI m/m',
    date: preSlotIso,
    previousNum: 0.3,
    forecastNum: 0.2,
    actualNum: null,
    previous: '0.3%',
    forecast: '0.2%',
  });
  const coreYPre = makeEvent({
    id: 'be-core-y-pre',
    title: 'Core CPI y/y',
    date: preSlotIso,
    previousNum: 2.7,
    forecastNum: 2.8,
    actualNum: null,
    previous: '2.7%',
    forecast: '2.8%',
  });
  const bePreSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [coreMPre, coreYPre],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: coreMPre.id,
  });
  assert.equal(bePreSnap.scenarioMatrix.preNewsFlow?.inflationForensics?.hasBaseEffectDivergence, true);

  const releasedSlotIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const coreM = makeEvent({
    id: 'be-core-m',
    title: 'Core CPI m/m',
    date: releasedSlotIso,
    previousNum: 0.3,
    forecastNum: 0.3,
    actualNum: 0.2,
    previous: '0.3%',
    forecast: '0.3%',
    actual: '0.2%',
  });
  const coreY = makeEvent({
    id: 'be-core-y',
    title: 'Core CPI y/y',
    date: releasedSlotIso,
    previousNum: 2.7,
    forecastNum: 2.7,
    actualNum: 2.8,
    previous: '2.7%',
    forecast: '2.7%',
    actual: '2.8%',
  });

  const beSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [coreM, coreY],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: coreM.id,
  });

  const forensics = beSnap.scenarioMatrix.preNewsFlow?.inflationForensics;
  assert.ok(forensics, 'inflationForensics must be populated');
  assert.equal(forensics?.hasBaseEffectDivergence, true);
  assert.equal(forensics?.hasUnroundedCaution, true);
  assert.ok(beSnap.scenarioMatrix.whipsawWarningId.includes('Base Effect'));
  assert.ok(beSnap.scenarioMatrix.whipsawWarningId.includes('Unrounded ≤0.1%'));

  console.log('✓ PASS [4]: Base Effect m/m vs y/y divergence & unrounded rounding-boundary caution verified');
}

// ---------------------------------------------------------------------------
// 5. ISM Prices Diffusion Rule (>=60 / >=70) & Leading Chain Dampening + 5Y vs 1Y UMich
// ---------------------------------------------------------------------------
{
  const ismCoolElevated = evaluateSingleEventForGold('ISM Manufacturing Prices', 70.2, 71.4, 71.4);
  assert.equal(ismCoolElevated.bias, 'BUY');
  assert.ok(
    ismCoolElevated.reasonEn.includes('Diffusion Rule') && ismCoolElevated.reasonEn.includes('70'),
    'Cooling ISM Prices >= 70 must carry Diffusion Rule elevated expansion warning'
  );

  const targetCpi = makeEvent({
    id: 'target-cpi-leading',
    title: 'CPI m/m',
    date: new Date('2026-12-16T13:30:00.000Z').toISOString(),
  });
  const ismPricesEv = makeEvent({
    id: 'lead-ism-prices',
    title: 'ISM Manufacturing Prices',
    date: new Date('2026-12-03T15:00:00.000Z').toISOString(),
    previousNum: 71.4,
    forecastNum: 71.4,
    actualNum: 70.2,
    previous: '71.4',
    forecast: '71.4',
    actual: '70.2',
    unit: '',
  });
  const umich5yEv = makeEvent({
    id: 'lead-uom-5y',
    title: 'Prelim UoM 5-Year Inflation Expectations',
    date: new Date('2026-12-11T15:00:00.000Z').toISOString(),
    previousNum: 3.1,
    forecastNum: 3.1,
    actualNum: 3.4,
    previous: '3.1%',
    forecast: '3.1%',
    actual: '3.4%',
  });
  const eciEv = makeEvent({
    id: 'lead-eci',
    title: 'Employment Cost Index q/q',
    date: new Date('2026-12-04T13:30:00.000Z').toISOString(),
    previousNum: 0.9,
    forecastNum: 0.9,
    actualNum: 1.1,
    previous: '0.9%',
    forecast: '0.9%',
    actual: '1.1%',
  });

  const chain = computeLeadingIndicatorChain(targetCpi, [ismPricesEv, umich5yEv, eciEv], new Set([targetCpi.id]));
  assert.equal(chain.direction, 'SELL', '5Y UMich + ECI hawkish signals must outweigh dampened cooling >=70 ISM Prices');
  assert.equal(chain.signals.length, 3);

  console.log('✓ PASS [5]: ISM Prices Diffusion Rule (>=60/70) & UMich 5Y > 1Y leading weights verified');
}

// ---------------------------------------------------------------------------
// 6. ECI Classification & UMich 5Y vs 1Y Canonical Key Separation
// ---------------------------------------------------------------------------
{
  assert.equal(classifyFomcPillar('Employment Cost Index q/q'), 'LABOR');
  assert.equal(classifyFomcPillar('ECI'), 'LABOR');
  assert.equal(isRelevantUsdMacroEvent({ title: 'Employment Cost Index q/q', impact: 'Medium', country: 'USD' }), true);
  assert.equal(isRelevantUsdMacroEvent({ title: 'Prelim UoM 5-Year Inflation Expectations', impact: 'Medium', country: 'USD' }), true);

  assert.equal(
    normalizeCanonicalMacroTitleKey('Prelim UoM 5-Year Inflation Expectations'),
    'prelim uom 5y inflation expectations'
  );
  assert.equal(
    normalizeCanonicalMacroTitleKey('Prelim UoM Inflation Expectations'),
    'prelim uom 1y inflation expectations'
  );
  assert.equal(
    normalizeCanonicalMacroTitleKey('Prelim UoM Consumer Sentiment'),
    'prelim uom consumer sentiment'
  );
  assert.equal(
    normalizeCanonicalMacroTitleKey('Employment Cost Index q/q'),
    'employment cost index'
  );

  console.log('✓ PASS [6]: ECI pillar/relevance & UMich 5Y/1Y canonical separation verified');
}

// ---------------------------------------------------------------------------
// 7. RBOB Gasoline 20D Avg: Headline CPI Only, Zero Impact on Core-Only Clusters
// ---------------------------------------------------------------------------
{
  const prior20 = Array.from({ length: 20 }, () => 2.0);
  const recent20 = Array.from({ length: 20 }, () => 2.15);
  const rbobUp = buildRbobGasolinePulseFromBars({ dailyCloses: [...prior20, ...recent20] });
  assert.equal(rbobUp.isAvailable, true);
  assert.equal(rbobUp.headlineCpiPressure, 'UPSIDE_PRESSURE');
  assert.ok(rbobUp.change20dAvgPct >= 3.0);

  const imWithRbob = makeBaseIntermarket({ rbobGasoline: rbobUp });

  const headlineOnlyEv = makeEvent({
    id: 'rbob-headline-cpi',
    title: 'CPI m/m',
    previousNum: 0.2,
    forecastNum: 0.2,
    actualNum: null,
  });
  const snapHeadline = computeDeterministicMacroSnapshot({
    calendarEvents: [headlineOnlyEv],
    intermarketPulse: imWithRbob,
    breakingNews: [],
    selectedEventId: headlineOnlyEv.id,
  });
  assert.ok(
    snapHeadline.scenarioMatrix.sellArguments.some((a) => a.tag === 'HEADLINE ENERGY ONLY (NOT CORE) • RBOB 20D'),
    'RBOB upside pressure must add HEADLINE ENERGY ONLY argument on Headline CPI'
  );

  const coreOnlyEv = makeEvent({
    id: 'rbob-core-pce',
    title: 'Core PCE Price Index m/m',
    previousNum: 0.2,
    forecastNum: 0.2,
    actualNum: null,
  });
  const snapCoreOnlyNoRbob = computeDeterministicMacroSnapshot({
    calendarEvents: [coreOnlyEv],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: coreOnlyEv.id,
  });
  const snapCoreOnlyWithRbob = computeDeterministicMacroSnapshot({
    calendarEvents: [coreOnlyEv],
    intermarketPulse: imWithRbob,
    breakingNews: [],
    selectedEventId: coreOnlyEv.id,
  });
  assert.equal(
    snapCoreOnlyWithRbob.scenarioMatrix.sellProbability,
    snapCoreOnlyNoRbob.scenarioMatrix.sellProbability,
    'RBOB 20D must NOT alter Core-only inflation probability'
  );
  assert.ok(
    !snapCoreOnlyWithRbob.scenarioMatrix.sellArguments.some((a) => a.tag.includes('RBOB 20D')),
    'RBOB 20D must NOT inject argument on Core-only cluster'
  );

  console.log('✓ PASS [7]: RBOB Gasoline 20D rolling average isolated strictly to Headline inflation verified');
}

// ---------------------------------------------------------------------------
// 8. Credit Spread (HYG/IEF) & Real Yield Proxy (TIP/IEF) Scoring
// ---------------------------------------------------------------------------
{
  const nowTs = new Date().toISOString();
  const creditStress = computeCreditSpreadPulse(
    { symbol: 'HYG', yahooTicker: 'HYG', name: 'HYG', category: 'CREDIT_STRESS', price: 77, previousClose: 77.5, changePercent: -0.65, direction: 'DOWN', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs },
    { symbol: 'IEF', yahooTicker: 'IEF', name: 'IEF', category: 'REAL_YIELD', price: 94, previousClose: 93.8, changePercent: 0.21, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs }
  );
  assert.equal(creditStress.isWideningStress, true);
  assert.ok(creditStress.spreadPct <= -0.45);

  const realYieldBull = computeRealYieldProxyPulse(
    { symbol: 'TIP', yahooTicker: 'TIP', name: 'TIP', category: 'REAL_YIELD', price: 108, previousClose: 107.4, changePercent: 0.56, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs },
    { symbol: 'IEF', yahooTicker: 'IEF', name: 'IEF', category: 'REAL_YIELD', price: 94, previousClose: 93.8, changePercent: 0.21, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs }
  );
  assert.equal(realYieldBull.signalForGold, 'BULLISH_GOLD');

  const neutralEv = makeEvent({
    id: 'cs-ry-test',
    title: 'Retail Sales m/m',
    previousNum: 0.3,
    forecastNum: 0.3,
    actualNum: null,
    pillar: 'GROWTH',
    isInverseIndicator: false,
  });
  const baseSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
    selectedEventId: neutralEv.id,
  });
  const stressSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket({
      creditSpread: creditStress,
      realYieldProxy: realYieldBull,
    }),
    breakingNews: [],
    selectedEventId: neutralEv.id,
  });
  assert.ok(
    stressSnap.scenarioMatrix.buyProbability > baseSnap.scenarioMatrix.buyProbability,
    'Widening credit stress + bullish TIP/IEF real-yield proxy must lift Gold BUY probability'
  );

  const pulseBase = computeLiveFundamentalPulse({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
  });
  const pulseBull = computeLiveFundamentalPulse({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket({
      creditSpread: creditStress,
      realYieldProxy: realYieldBull,
    }),
    breakingNews: [],
  });
  assert.ok(pulseBull.buyProbability > pulseBase.buyProbability);

  console.log('✓ PASS [8]: Credit Spread (HYG/IEF) & Real Yield Proxy (TIP/IEF) scoring in Pre-News & Live Pulse verified');
}

// ---------------------------------------------------------------------------
// 9. Preserve Legacy Dynamic Pivot Regression Parity (without intraday reversal)
// ---------------------------------------------------------------------------
{
  const nowIso = new Date().toISOString();
  const cpiCooling = makeEvent({
    id: 'reg-cpi-cool',
    title: 'Core CPI m/m',
    date: new Date(Date.now() + 2 * 3600_000).toISOString(),
    previousNum: 0.4,
    forecastNum: 0.2,
    actualNum: null,
    previous: '0.4%',
    forecast: '0.2%',
  });
  const strongNfp = makeEvent({
    id: 'reg-nfp-hot',
    title: 'Non-Farm Employment Change (NFP)',
    date: new Date(Date.now() - 3600_000).toISOString(),
    previousNum: 185,
    forecastNum: 190,
    actualNum: 260,
    previous: '185K',
    forecast: '190K',
    actual: '260K',
    unit: 'K',
    pillar: 'LABOR',
    isInverseIndicator: false,
  });
  const wallerHawkHeadline: BreakingNewsHeadline = {
    id: 'reg-waller-hawk',
    title: 'Fed Governor Waller signals support for interest rate hike if inflation persists',
    source: 'FinancialJuice',
    pubDate: nowIso,
    matchedKeywords: ['Fed', 'Waller', 'Rate Hike'],
    impact: 'HIGH',
    sentimentForGold: 'BEARISH',
    channelType: 'FED_SPEECH',
    aiEvaluationId: 'Waller mendukung kenaikan suku bunga.',
    aiEvaluationEn: 'Waller backs rate hike.',
  };

  const normalStrongDollarYield = makeBaseIntermarket({
    dxy: {
      symbol: 'DXY',
      yahooTicker: 'DX-Y.NYB',
      name: 'US Dollar Index',
      price: 106.2,
      previousClose: 105.6,
      change: 0.6,
      changePercent: 0.57,
      direction: 'UP',
      goldCorrelationEffect: 'BEARISH_GOLD',
      summaryId: 'DXY menguat',
      summaryEn: 'DXY stronger',
      updatedAt: nowIso,
      isAvailable: true,
      intradayReversalState: 'NONE',
    },
    us10y: {
      symbol: 'US10Y',
      yahooTicker: '^TNX',
      name: 'US 10Y Treasury Yield',
      price: 4.52,
      previousClose: 4.44,
      change: 0.08,
      changePercent: 1.8,
      direction: 'UP',
      goldCorrelationEffect: 'BEARISH_GOLD',
      summaryId: 'Yield naik',
      summaryEn: 'Yield rising',
      updatedAt: nowIso,
      isAvailable: true,
      intradayReversalState: 'NONE',
    },
  });

  const regSnap = computeDeterministicMacroSnapshot({
    calendarEvents: [cpiCooling, strongNfp],
    intermarketPulse: normalStrongDollarYield,
    breakingNews: [wallerHawkHeadline],
    selectedEventId: cpiCooling.id,
  });

  assert.equal(regSnap.scenarioMatrix.dynamicPivotTriggered, true);
  assert.equal(regSnap.scenarioMatrix.dynamicPivotType, 'HAWKISH_OVERRIDE');
  assert.equal(regSnap.scenarioMatrix.dominantBias, 'SELL');

  console.log('✓ PASS [9]: Dynamic Pivot ("Perubahan Arah") hawkish override regression parity preserved');
}

console.log('\n=== ALL WAVE 1 MACRO UPGRADE TESTS PASSED ===');
