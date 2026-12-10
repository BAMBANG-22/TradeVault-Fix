import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeFundamentalGoldSnapshot,
  computeIntradayMacroTacticalOverlay,
  deriveUs02yFromZtAndDgs2,
  parseCftcCotSeriesRows,
  parseFredLatestCsvValues,
} from '../src/utils/macroNewsEngine';

function run() {
  // 1. CFTC COT Gold contract-lock test (088691 vs Micro Gold noise)
  const mixedCftcRows = [
    {
      cftc_contract_market_code: '088691',
      market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-01T00:00:00.000',
      noncomm_positions_long_all: '200000',
      noncomm_positions_short_all: '48762',
    },
    {
      cftc_contract_market_code: '08869M',
      market_and_exchange_names: 'MICRO GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-01T00:00:00.000',
      noncomm_positions_long_all: '18953',
      noncomm_positions_short_all: '40673',
    },
    {
      cftc_contract_market_code: '088691',
      market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-11-24T00:00:00.000',
      noncomm_positions_long_all: '230000',
      noncomm_positions_short_all: '30000',
    },
  ];
  const parsedCot = parseCftcCotSeriesRows(mixedCftcRows, {
    requiredContractCode: '088691',
    assetLabel: 'Emas COMEX',
  });
  assert(parsedCot, 'Expected parsed COMEX CFTC state');
  assert.equal(parsedCot.netSpeculativeContracts, 151238, 'Must exclude Micro Gold (-21720) and keep COMEX 100oz (+151238)');
  assert.equal(parsedCot.netPercentile1y, 0, 'Must compute percentile strictly across COMEX 088691 series');

  // 2. FRED DGS2 + ZT=F implied US02Y yield fallback math
  const fredCsv = `observation_date,DGS2\n2026-12-01,4.84\n2026-12-02,4.86\n2026-12-03,4.86\n`;
  const parsedDgs2 = parseFredLatestCsvValues(fredCsv);
  assert.equal(parsedDgs2.latestDate, '2026-12-03');
  assert.equal(parsedDgs2.latestValue, 4.86);

  const derivedZtUp = deriveUs02yFromZtAndDgs2({
    baseYield: parsedDgs2.latestValue!,
    basePreviousYield: parsedDgs2.previousValue,
    ztPrice: 101.8086,
    ztPreviousClose: 101.6875,
  });
  assert(derivedZtUp, 'Expected valid implied 2Y yield when ZT=F advances');
  assert(derivedZtUp.change < 0, 'Bond futures UP must produce negative 2Y yield shift');
  assert(Math.abs(derivedZtUp.changePercent - -1.3) <= 0.15, `Expected ~ -1.3% yield move, got ${derivedZtUp.changePercent}`);

  // 3. DXY Breadth Confirmation: Broad USD Rally vs EUR-only Distortion
  const basePulse = {
    dxy: {
      symbol: 'DXY' as const,
      yahooTicker: 'DX-Y.NYB',
      name: 'DXY',
      price: 105.6,
      previousClose: 104.9,
      change: 0.7,
      changePercent: 0.65,
      direction: 'UP' as const,
      goldCorrelationEffect: 'BEARISH_GOLD' as const,
      summaryId: '',
      summaryEn: '',
      updatedAt: new Date().toISOString(),
      isAvailable: true,
    },
    us02y: {
      symbol: 'US02Y' as const,
      yahooTicker: 'ZT=F / DGS2',
      name: 'US02Y',
      price: 4.85,
      previousClose: 4.86,
      change: -0.01,
      changePercent: -0.2,
      direction: 'DOWN' as const,
      goldCorrelationEffect: 'BULLISH_GOLD' as const,
      summaryId: '',
      summaryEn: '',
      updatedAt: new Date().toISOString(),
      isAvailable: true,
    },
    us10y: {
      symbol: 'US10Y' as const,
      yahooTicker: '^TNX',
      name: 'US10Y',
      price: 5.01,
      previousClose: 5.02,
      change: -0.01,
      changePercent: -0.1,
      direction: 'DOWN' as const,
      goldCorrelationEffect: 'BULLISH_GOLD' as const,
      summaryId: '',
      summaryEn: '',
      updatedAt: new Date().toISOString(),
      isAvailable: true,
    },
    usoil: {
      symbol: 'USOIL' as const,
      yahooTicker: 'CL=F',
      name: 'WTI',
      price: 68.5,
      previousClose: 68.4,
      change: 0.1,
      changePercent: 0.15,
      direction: 'UP' as const,
      goldCorrelationEffect: 'NEUTRAL' as const,
      summaryId: '',
      summaryEn: '',
      updatedAt: new Date().toISOString(),
      isAvailable: true,
    },
  };
  const eurWeak = {
    symbol: 'EURUSD',
    yahooTicker: 'EURUSD=X',
    name: 'EUR/USD',
    category: 'FX_G10' as const,
    price: 1.076,
    previousClose: 1.083,
    changePercent: -0.65,
    change5dPercent: -0.8,
    change20dPercent: -1.1,
    direction: 'DOWN' as const,
    effectOnGold: 'BEARISH' as const,
    noteId: '',
    noteEn: '',
    isAvailable: true,
    updatedAt: new Date().toISOString(),
  };

  // 3a. Broad USD Rally: GBP down, CHF up, JPY up -> NOT EUR-only distortion!
  const broadOverlay = computeIntradayMacroTacticalOverlay({
    calendarEvents: [],
    intermarketPulse: basePulse,
    extendedFeeds: {
      eurUsd: eurWeak,
      gbpUsd: { ...eurWeak, symbol: 'GBPUSD', yahooTicker: 'GBPUSD=X', changePercent: -0.55 },
      usdChf: { ...eurWeak, symbol: 'USDCHF', yahooTicker: 'USDCHF=X', changePercent: 0.5, direction: 'UP' },
      usdJpy: { ...eurWeak, symbol: 'USDJPY', yahooTicker: 'USDJPY=X', changePercent: 0.6, direction: 'UP' },
    },
  });
  assert.equal(broadOverlay.dxyDistortionDetected, false, 'Broad G10 USD rally must NOT be flagged as EUR distortion');
  assert.equal(broadOverlay.dxyBearishDampenFactor, 1.0);

  // 3b. EUR-Only Shock: GBP/CHF/JPY hold steady -> MUST flag EUR distortion!
  const eurOnlyOverlay = computeIntradayMacroTacticalOverlay({
    calendarEvents: [],
    intermarketPulse: basePulse,
    extendedFeeds: {
      eurUsd: { ...eurWeak, changePercent: -0.8 },
      gbpUsd: { ...eurWeak, symbol: 'GBPUSD', yahooTicker: 'GBPUSD=X', changePercent: 0.05, direction: 'FLAT' },
      usdChf: { ...eurWeak, symbol: 'USDCHF', yahooTicker: 'USDCHF=X', changePercent: -0.1, direction: 'FLAT' },
      usdJpy: { ...eurWeak, symbol: 'USDJPY', yahooTicker: 'USDJPY=X', changePercent: -0.15, direction: 'DOWN' },
    },
  });
  assert.equal(eurOnlyOverlay.dxyDistortionDetected, true, 'EUR-only weakness with flat G10 peers must trigger distortion');
  assert.equal(eurOnlyOverlay.dxyBearishDampenFactor, 0.7);

  // 3c. Backward compatibility when gbpUsd/usdChf are omitted
  const legacyOverlay = computeIntradayMacroTacticalOverlay({
    calendarEvents: [],
    intermarketPulse: basePulse,
    extendedFeeds: { eurUsd: eurWeak },
  });
  assert.equal(legacyOverlay.dxyDistortionDetected, true, 'Legacy callers without gbpUsd/usdChf must retain backward-compatible behavior');

  // 4. Verify CFTC DXY EXTREME_LONG appears in narrative context without flipping Gold rate bias
  const cotDxyExtreme = {
    isAvailable: true,
    reportDate: '2026-12-01',
    managedMoneyLong: 40000,
    managedMoneyShort: 15000,
    netSpeculativeContracts: 25000,
    netPercentile1y: 92,
    crowdingState: 'EXTREME_LONG' as const,
    noteId: 'extreme',
    noteEn: 'extreme',
  };
  const baseArgs = {
    calendarEvents: [],
    intermarketPulse: basePulse,
    breakingNews: [],
    cmeFedWatch: {
      isAvailable: true,
      dominantOutcome: 'HOLD' as const,
      holdProbability: 72,
      cutProbability: 24,
      hikeProbability: 4,
      hawkishShiftDetected: false,
      sourceLabel: 'CME',
      summaryId: 'Hold',
      summaryEn: 'Hold',
      lastUpdated: new Date().toISOString(),
    } as any,
  };
  const snapWithoutCotDxy = computeFundamentalGoldSnapshot({
    ...baseArgs,
    extendedFeeds: { eurUsd: eurWeak },
  });
  const snapWithCotDxy = computeFundamentalGoldSnapshot({
    ...baseArgs,
    extendedFeeds: { eurUsd: eurWeak, cotDxy: cotDxyExtreme },
  });
  assert.equal(snapWithCotDxy.bullishProbability, snapWithoutCotDxy.bullishProbability, 'CFTC DXY weekly note must NOT contradict rate/price probabilities');
  assert(snapWithCotDxy.narrative.id.sectionC_CrossMarketEquitiesCentralBanks.includes('DXY CFTC'), 'Expected CFTC DXY extreme note in Indonesian section C');
  assert(snapWithCotDxy.narrative.en.sectionC_CrossMarketEquitiesCentralBanks.includes('CFTC DXY'), 'Expected CFTC DXY extreme note in English section C');

  // 5. Static check: ensure no leftover unqualified commodity_name='GOLD' CFTC queries remain
  const fetcherSrc = fs.readFileSync('src/utils/macroFeedFetcher.ts', 'utf8');
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert(!fetcherSrc.includes("commodity_name='GOLD'"), 'macroFeedFetcher.ts must use 088691 instead of commodity_name=GOLD');
  assert(!serverSrc.includes("commodity_name=%27GOLD%27"), 'server.ts must use 088691 instead of commodity_name=GOLD');

  console.log('✅ All gold feed integrity, DXY breadth, CFTC 088691, and US02Y fallback tests passed!');
}

run();
