import assert from 'node:assert/strict';
import {
  FUNDAMENTAL_BTC_SNAPSHOT_STORAGE_KEY,
  FUNDAMENTAL_ACTIVE_INSTRUMENT_STORAGE_KEY,
  BtcLiveFeedsPayload,
  computeFundamentalBtcSnapshot,
} from '../src/utils/btcFundamentalEngine';
import {
  FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY,
  IntermarketAssetPulse,
  createUnavailableFedWatchState,
} from '../src/utils/macroNewsEngine';

function makeAsset(
  symbol: 'DXY' | 'US10Y' | 'US02Y',
  price: number,
  changePercent: number
): IntermarketAssetPulse {
  return {
    symbol,
    yahooTicker: symbol,
    name: symbol,
    price,
    previousClose: Number((price / (1 + changePercent / 100)).toFixed(3)),
    change: Number((price - price / (1 + changePercent / 100)).toFixed(3)),
    changePercent,
    direction: changePercent > 0.1 ? 'UP' : changePercent < -0.1 ? 'DOWN' : 'FLAT',
    goldCorrelationEffect: 'NEUTRAL',
    summaryId: `${symbol} ${changePercent}%`,
    summaryEn: `${symbol} ${changePercent}%`,
    updatedAt: new Date().toISOString(),
    isAvailable: true,
  };
}

function makeBaseBtcFeeds(overrides: Partial<BtcLiveFeedsPayload> = {}): BtcLiveFeedsPayload {
  return {
    isSpotAvailable: true,
    spotPrice: 92500,
    spotChange24hPct: 1.8,
    high24h: 93200,
    low24h: 90100,
    quoteVolume24hUsd: 2_800_000_000,
    isDerivativesAvailable: true,
    fundingRatePct: 0.01,
    annualizedFundingPct: 10.95,
    markPrice: 92510,
    indexPrice: 92500,
    openInterestBtc: 85000,
    openInterestChange24hPct: 2.5,
    openInterestChange7dPct: 4.1,
    longShortRatio: 1.35,
    longAccountPct: 57.4,
    fearGreedValue: 55,
    fearGreedLabel: 'Greed',
    fearGreedPrevValue: 52,
    btcDominancePct: 58.2,
    globalMcapChange24hPct: 1.9,
    ibitEtf: {
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'iShares Bitcoin Trust ETF',
      category: 'LIQUIDITY',
      price: 53.5,
      previousClose: 52.2,
      changePercent: 2.49,
      change5dPercent: 4.1,
      change20dPercent: 7.5,
      direction: 'UP',
      effectOnGold: 'NEUTRAL',
      noteId: 'IBIT +2.49%',
      noteEn: 'IBIT +2.49%',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
    qqqEtf: {
      symbol: 'QQQ',
      yahooTicker: 'QQQ',
      name: 'Invesco QQQ Trust',
      category: 'EQUITY',
      price: 515.0,
      previousClose: 510.0,
      changePercent: 0.98,
      change5dPercent: 1.8,
      change20dPercent: 3.2,
      direction: 'UP',
      effectOnGold: 'NEUTRAL',
      noteId: 'QQQ +0.98%',
      noteEn: 'QQQ +0.98%',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
    fetchedAt: new Date().toISOString(),
    ...overrides,
  };
}

function assertNoBuySellText(snap: ReturnType<typeof computeFundamentalBtcSnapshot>) {
  const fields = [
    snap.narrative.id.headlineSummary,
    snap.narrative.id.dataStatusNote,
    snap.narrative.id.sectionA_StatusAndChange,
    snap.narrative.id.sectionB_RatesInflationAndGrowth,
    snap.narrative.id.sectionC_CrossMarketEquitiesCentralBanks,
    snap.narrative.id.sectionD_HorizonOutlookAndRisks,
    snap.narrative.en.headlineSummary,
    snap.narrative.en.dataStatusNote,
    snap.narrative.en.sectionA_StatusAndChange,
    snap.narrative.en.sectionB_RatesInflationAndGrowth,
    snap.narrative.en.sectionC_CrossMarketEquitiesCentralBanks,
    snap.narrative.en.sectionD_HorizonOutlookAndRisks,
  ];
  for (const text of fields) {
    assert.ok(!/\bBUY\b|\bSELL\b/i.test(text), `Unexpected BUY/SELL word leaked in BTC narrative: ${text}`);
  }
}

console.log('1) Testing storage key isolation between Gold and BTC...');
assert.notEqual(FUNDAMENTAL_BTC_SNAPSHOT_STORAGE_KEY, FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY);
assert.notEqual(FUNDAMENTAL_ACTIVE_INSTRUMENT_STORAGE_KEY, FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY);

console.log('2) Testing ETF Accumulation + Liquidity Expansion Bull regime...');
const bullSnap = computeFundamentalBtcSnapshot({
  btcFeeds: makeBaseBtcFeeds(),
  intermarketPulse: {
    dxy: makeAsset('DXY', 102.1, -0.55),
    us02y: makeAsset('US02Y', 3.95, -1.2),
    us10y: makeAsset('US10Y', 4.1, -1.4),
  },
  cmeFedWatch: createUnavailableFedWatchState(),
  nowMs: Date.UTC(2026, 11, 8, 15, 0, 0), // Tuesday UTC (weekday)
});
assert.equal(bullSnap.instrument, 'BTCUSD');
assert.equal(bullSnap.overallBias, 'BULLISH');
assert.ok(bullSnap.bullishProbability > 55, `Expected >55 bull prob, got ${bullSnap.bullishProbability}`);
assert.equal(bullSnap.heatmap.tiles.length, 9);
assertNoBuySellText(bullSnap);

console.log('3) Testing Overheated Leverage Squeeze Risk regime...');
const squeezeSnap = computeFundamentalBtcSnapshot({
  btcFeeds: makeBaseBtcFeeds({
    spotChange24hPct: 0.2,
    fundingRatePct: 0.048,
    annualizedFundingPct: 52.56,
    longShortRatio: 2.95,
    longAccountPct: 74.7,
    openInterestChange24hPct: 4.5,
    globalMcapChange24hPct: 0.1,
    ibitEtf: {
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'IBIT',
      category: 'LIQUIDITY',
      price: 52.2,
      previousClose: 52.2,
      changePercent: 0.0,
      change5dPercent: 0.2,
      change20dPercent: 1.0,
      direction: 'FLAT',
      effectOnGold: 'NEUTRAL',
      noteId: 'IBIT 0%',
      noteEn: 'IBIT 0%',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
    qqqEtf: {
      symbol: 'QQQ',
      yahooTicker: 'QQQ',
      name: 'QQQ',
      category: 'EQUITY',
      price: 510,
      previousClose: 510,
      changePercent: 0.0,
      change5dPercent: 0.0,
      change20dPercent: 0.0,
      direction: 'FLAT',
      effectOnGold: 'NEUTRAL',
      noteId: 'QQQ 0%',
      noteEn: 'QQQ 0%',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
  }),
  intermarketPulse: {
    dxy: makeAsset('DXY', 104.2, 0.15),
    us10y: makeAsset('US10Y', 4.35, 0.2),
  },
  cmeFedWatch: createUnavailableFedWatchState(),
  nowMs: Date.UTC(2026, 11, 8, 15, 0, 0),
});
assert.equal(squeezeSnap.marketRegime, 'LEVERAGE_OVERHEATED_SQUEEZE_RISK');
assert.ok(
  squeezeSnap.horizons.daily1D.bearishProbability >= 55,
  `Expected 1D bearish >= 55, got ${squeezeSnap.horizons.daily1D.bearishProbability}`
);
assertNoBuySellText(squeezeSnap);

console.log('4) Testing Extreme Fear Contrarian (1D volatile vs 1W/1M accumulation)...');
const fearSnap = computeFundamentalBtcSnapshot({
  btcFeeds: makeBaseBtcFeeds({
    spotChange24hPct: -2.4,
    fundingRatePct: -0.015,
    annualizedFundingPct: -16.4,
    longShortRatio: 0.82,
    longAccountPct: 45.0,
    openInterestChange24hPct: -3.8,
    fearGreedValue: 16,
    fearGreedLabel: 'Extreme Fear',
    ibitEtf: {
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'IBIT',
      category: 'LIQUIDITY',
      price: 49,
      previousClose: 50,
      changePercent: -2.0,
      change5dPercent: -1.5,
      change20dPercent: -4.0,
      direction: 'DOWN',
      effectOnGold: 'NEUTRAL',
      noteId: 'IBIT -2%',
      noteEn: 'IBIT -2%',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
  }),
  intermarketPulse: {
    dxy: makeAsset('DXY', 103.5, 0.0),
    us10y: makeAsset('US10Y', 4.2, 0.0),
  },
  cmeFedWatch: createUnavailableFedWatchState(),
  nowMs: Date.UTC(2026, 11, 8, 15, 0, 0),
});
assert.equal(fearSnap.marketRegime, 'CAPITULATION_WASHOUT');
assert.ok(
  fearSnap.horizons.monthly1M.bullishProbability > fearSnap.horizons.daily1D.bullishProbability,
  '1M contrarian recovery probability should exceed stressed 1D probability'
);
assertNoBuySellText(fearSnap);

console.log('5) Testing Weekend Equity Guard (Saturday/Sunday scales closed IBIT/QQQ down)...');
const weekendSnap = computeFundamentalBtcSnapshot({
  btcFeeds: makeBaseBtcFeeds({
    spotChange24hPct: 3.1,
    ibitEtf: {
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'IBIT',
      category: 'LIQUIDITY',
      price: 49,
      previousClose: 52,
      changePercent: -5.77, // Stale Friday crash shouldn't overpower +3.1% live weekend BTC pump
      change5dPercent: 1.5,
      change20dPercent: 4.0,
      direction: 'DOWN',
      effectOnGold: 'NEUTRAL',
      noteId: 'IBIT',
      noteEn: 'IBIT',
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    },
  }),
  intermarketPulse: {
    dxy: makeAsset('DXY', 103.0, 0),
    us10y: makeAsset('US10Y', 4.2, 0),
  },
  cmeFedWatch: createUnavailableFedWatchState(),
  nowMs: Date.UTC(2026, 11, 6, 14, 0, 0), // Sunday Dec 6, 2026 UTC
});
const ibitTile = weekendSnap.heatmap.tiles.find((t) => t.id === 'btc-ibit-etf');
assert.ok(ibitTile?.sourceTagEn.includes('Fri Close'), 'Weekend IBIT tile must flag Friday Close');
assert.ok(weekendSnap.horizons.daily1D.bullishProbability >= 50, 'Live 24/7 weekend spot rally must stay resilient despite Friday ETF close');

console.log('ALL BTC FUNDAMENTAL ENGINE TESTS PASSED!');
