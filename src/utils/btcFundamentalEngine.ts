/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CftcCotGoldState,
  CmeFedWatchState,
  ExtendedMarketAssetPulse,
  FundamentalDirectionBias,
  FundamentalDriverBreakdownItem,
  FundamentalExtendedFeeds,
  FundamentalHorizonBias,
  FundamentalNarrativeLanguageBlock,
  IntermarketAssetPulse,
  VixRiskPulse,
} from './macroNewsEngine';
import type { SmartHeatmapTile, SmartHeatmapVerdict } from './xauSmartHeatmap';

export const FUNDAMENTAL_BTC_SNAPSHOT_STORAGE_KEY = 'tradevault_fundamental_btc_snapshot_v1';
export const FUNDAMENTAL_ACTIVE_INSTRUMENT_STORAGE_KEY = 'tradevault_fundamental_active_instrument_v1';

export type FundamentalInstrument = 'XAUUSD' | 'BTCUSD';

export type BtcMarketRegime =
  | 'LIQUIDITY_EXPANSION_BULL'
  | 'ETF_INSTITUTIONAL_ACCUMULATION'
  | 'LEVERAGE_OVERHEATED_SQUEEZE_RISK'
  | 'MACRO_TIGHTENING_RISK_OFF'
  | 'CAPITULATION_WASHOUT'
  | 'CONSOLIDATION_NEUTRAL';

export interface BtcLiveFeedsPayload {
  isSpotAvailable: boolean;
  spotPrice: number;
  spotChange24hPct: number;
  high24h: number;
  low24h: number;
  quoteVolume24hUsd: number;
  isDerivativesAvailable: boolean;
  fundingRatePct: number; // e.g. 0.0059 means +0.0059% per 8h
  annualizedFundingPct: number;
  markPrice: number;
  indexPrice: number;
  openInterestBtc: number;
  openInterestChange24hPct: number | null;
  openInterestChange7dPct: number | null;
  longShortRatio: number | null;
  longAccountPct: number | null;
  fearGreedValue: number | null;
  fearGreedLabel: string | null;
  fearGreedPrevValue: number | null;
  btcDominancePct: number | null;
  globalMcapChange24hPct: number | null;
  ibitEtf?: ExtendedMarketAssetPulse;
  qqqEtf?: ExtendedMarketAssetPulse;
  cotBtc?: CftcCotGoldState;
  fetchedAt: string;
}

export interface BtcSmartHeatmapModel {
  tiles: SmartHeatmapTile[];
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  availableCount: number;
  heatScore: number;
  verdict: SmartHeatmapVerdict;
  verdictTitleId: string;
  verdictTitleEn: string;
  verdictSummaryId: string;
  verdictSummaryEn: string;
  lastSyncedAt: string;
}

export interface FundamentalBtcSnapshot {
  id: string;
  instrument: 'BTCUSD';
  analyzedAt: string;
  sourceMode: 'GEMINI_AI' | 'DETERMINISTIC_FALLBACK';
  modelUsed: string;
  fallbackUsed?: boolean;
  aiErrorCode?: string;
  isOfflineCached?: boolean;
  overallBias: FundamentalDirectionBias;
  bullishProbability: number;
  bearishProbability: number;
  horizons: {
    daily1D: FundamentalHorizonBias;
    weekly1W: FundamentalHorizonBias;
    monthly1M: FundamentalHorizonBias;
  };
  marketRegime: BtcMarketRegime;
  regimeLabelId: string;
  regimeLabelEn: string;
  fundamentalFingerprint: string;
  changeDetection: {
    hasChanged: boolean;
    changeScore: number;
    previousAnalyzedAt: string | null;
    statusTitleId: string;
    statusTitleEn: string;
    statusDetailId: string;
    statusDetailEn: string;
    changedFactorsId: string[];
    changedFactorsEn: string[];
  };
  cadenceSchedule: {
    currentSlotId: 'ASIA_MORNING' | 'EU_LONDON' | 'US_EQUITY_ETF' | 'LATE_US_ASIA';
    currentSlotLabelId: string;
    currentSlotLabelEn: string;
    recommendedDailyUpdates: number;
    nextWindowWib: string;
  };
  narrative: {
    id: FundamentalNarrativeLanguageBlock;
    en: FundamentalNarrativeLanguageBlock;
  };
  drivers: FundamentalDriverBreakdownItem[];
  heatmap: BtcSmartHeatmapModel;
  evidenceSummary: {
    btcPrice?: number;
    btcChange24hPct?: number;
    fundingRatePct?: number;
    annualizedFundingPct?: number;
    openInterestBtc?: number;
    openInterestChange24hPct?: number | null;
    longShortRatio?: number | null;
    longAccountPct?: number | null;
    fearGreedValue?: number | null;
    fearGreedLabel?: string | null;
    btcDominancePct?: number | null;
    globalMcapChange24hPct?: number | null;
    ibitChangePct?: number;
    ibit5dChangePct?: number;
    qqqChangePct?: number;
    dxyPrice?: number;
    dxyChangePct?: number;
    us10yPrice?: number;
    us10yChangePct?: number;
    us02yPrice?: number;
    vixPrice?: number;
    cftcBtcPercentile?: number;
    cftcBtcReportDate?: string;
    fedWatchDominant?: string;
    fedWatchCutPct?: number | null;
    activeDriversCount: number;
  };
}

function clampProb(value: number): number {
  return Math.max(15, Math.min(85, Math.round(value)));
}

function sanitizeBtcNoBuySell(text: string): string {
  if (!text) return '';
  return text
    .replace(/\bSTRONG\s+BUY\b/gi, 'STRONG BULLISH')
    .replace(/\bSTRONG\s+SELL\b/gi, 'STRONG BEARISH')
    .replace(/\bBUY\s+BTC(?:\/USD|USDT)?\b/gi, 'BULLISH BTC/USD')
    .replace(/\bSELL\s+BTC(?:\/USD|USDT)?\b/gi, 'BEARISH BTC/USD')
    .replace(/\bPRO-BUY\b/gi, 'PRO-BULLISH')
    .replace(/\bPRO-SELL\b/gi, 'PRO-BEARISH');
}

export function computeFundamentalBtcCadenceSlot(
  nowMs: number = Date.now()
): FundamentalBtcSnapshot['cadenceSchedule'] {
  let wibHour = 12;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(nowMs));
    wibHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 12);
  } catch {
    // fallback
  }

  if (wibHour >= 5 && wibHour < 13) {
    return {
      currentSlotId: 'ASIA_MORNING',
      currentSlotLabelId: 'Sesi Asia 24/7 · Reset Funding 07:00 WIB',
      currentSlotLabelEn: '24/7 Asia Session · Funding Reset Window',
      recommendedDailyUpdates: 4,
      nextWindowWib: '14:00 WIB (Sesi Eropa)',
    };
  }
  if (wibHour >= 13 && wibHour < 20) {
    return {
      currentSlotId: 'EU_LONDON',
      currentSlotLabelId: 'Sesi Eropa 24/7 · Likuiditas Pra-Wall Street',
      currentSlotLabelEn: '24/7 Europe Session · Pre-US Liquidity',
      recommendedDailyUpdates: 4,
      nextWindowWib: '20:30 WIB (Pembukaan ETF AS)',
    };
  }
  if (wibHour >= 20 || wibHour < 2) {
    return {
      currentSlotId: 'US_EQUITY_ETF',
      currentSlotLabelId: 'Sesi AS 24/7 · Arus Spot ETF IBIT & Nasdaq',
      currentSlotLabelEn: '24/7 US Session · IBIT ETF & Nasdaq Flows',
      recommendedDailyUpdates: 4,
      nextWindowWib: '03:00 WIB (Reset Funding)',
    };
  }
  return {
    currentSlotId: 'LATE_US_ASIA',
    currentSlotLabelId: 'Penutupan AS 24/7 · Arus Derivatif Berjangka',
    currentSlotLabelEn: '24/7 US Close · Derivatives Positioning',
    recommendedDailyUpdates: 4,
    nextWindowWib: '07:30 WIB (Sesi Asia)',
  };
}

export function computeFundamentalBtcSnapshot(params: {
  btcFeeds: BtcLiveFeedsPayload;
  intermarketPulse: {
    dxy: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    us10y: IntermarketAssetPulse;
    vix?: VixRiskPulse;
  };
  cmeFedWatch: CmeFedWatchState;
  extendedFeeds?: FundamentalExtendedFeeds;
  previousSnapshot?: FundamentalBtcSnapshot | null;
  nowMs?: number;
}): FundamentalBtcSnapshot {
  const {
    btcFeeds,
    intermarketPulse,
    cmeFedWatch,
    extendedFeeds = {},
    previousSnapshot = null,
    nowMs = Date.now(),
  } = params;

  const { dxy, us02y, us10y, vix } = intermarketPulse;
  const drivers: FundamentalDriverBreakdownItem[] = [];
  const tiles: SmartHeatmapTile[] = [];

  let score1D = 0;
  let score1W = 0;
  let score1M = 0;

  // 1) 24/7 Live Spot Momentum & Market Breadth
  const spotChg = btcFeeds.isSpotAvailable ? btcFeeds.spotChange24hPct : 0;
  if (btcFeeds.isSpotAvailable && btcFeeds.spotPrice > 0) {
    const spotEff: FundamentalDirectionBias =
      spotChg >= 0.75 ? 'BULLISH' : spotChg <= -0.75 ? 'BEARISH' : 'NEUTRAL';
    const spotScore = Math.max(-7.5, Math.min(7.5, spotChg * 1.4));
    score1D += spotScore;
    score1W += spotScore * 0.4;

    if (Math.abs(spotScore) >= 2.0) {
      drivers.push({
        id: 'btc-spot-momentum',
        category: 'FLOWS_CHINA_COT',
        effect: spotEff,
        weight: Math.round(Math.abs(spotScore)),
        labelId:
          spotEff === 'BULLISH'
            ? 'Aliran Beli Spot 24 Jam (Binance BTC/USDT)'
            : 'Tekanan Jual Spot 24 Jam (Binance BTC/USDT)',
        labelEn:
          spotEff === 'BULLISH'
            ? '24H Spot Demand & Tape Flow (BTC/USDT)'
            : '24H Spot Distribution Pressure (BTC/USDT)',
        metricText: `$${Math.round(btcFeeds.spotPrice).toLocaleString()} (${spotChg >= 0 ? '+' : ''}${spotChg.toFixed(2)}%)`,
        explainId:
          spotEff === 'BULLISH'
            ? 'Volume dan aliran beli di pasar spot sedang menguat dalam 24 jam terakhir, mendukung kelanjutan momentum jangka pendek.'
            : 'Tekanan jual spot masih mendominasi dalam 24 jam terakhir sehingga pemantulan rawan tertahan resisten.',
        explainEn:
          spotEff === 'BULLISH'
            ? 'Active 24-hour spot demand supports near-term upside continuation.'
            : 'Ongoing 24-hour spot selling pressure keeps immediate upside capped.',
      });
    }

    tiles.push({
      id: 'btc-spot-24h',
      labelId: 'Spot BTC 24J',
      labelEn: 'BTC Spot 24H',
      sourceTagId: 'Binance 24/7',
      sourceTagEn: 'Binance 24/7',
      metricValue: `$${Math.round(btcFeeds.spotPrice).toLocaleString()}`,
      metricSub: `${spotChg >= 0 ? '+' : ''}${spotChg.toFixed(2)}% (24H)`,
      xauEffect: spotEff,
      intensity: Math.abs(spotChg) >= 3 ? 3 : Math.abs(spotChg) >= 1.5 ? 2 : spotEff === 'NEUTRAL' ? 0 : 1,
      impactShortId: spotEff === 'BULLISH' ? 'Aliran Beli Aktif' : spotEff === 'BEARISH' ? 'Distribusi Spot' : 'Konsolidasi',
      impactShortEn: spotEff === 'BULLISH' ? 'Active Spot Bid' : spotEff === 'BEARISH' ? 'Spot Selling' : 'Consolidating',
      detailId: `Harga spot $${btcFeeds.spotPrice.toLocaleString()} dengan rentang 24J $${Math.round(btcFeeds.low24h).toLocaleString()}–$${Math.round(btcFeeds.high24h).toLocaleString()}.`,
      detailEn: `Spot price $${btcFeeds.spotPrice.toLocaleString()} within 24H range $${Math.round(btcFeeds.low24h).toLocaleString()}–$${Math.round(btcFeeds.high24h).toLocaleString()}.`,
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-spot-24h',
      labelId: 'Spot BTC 24J',
      labelEn: 'BTC Spot 24H',
      sourceTagId: 'Binance 24/7',
      sourceTagEn: 'Binance 24/7',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Menunggu Feed',
      impactShortEn: 'Awaiting Feed',
      detailId: 'Feed harga spot 24/7 sementara tidak tersedia.',
      detailEn: '24/7 spot price feed temporarily unavailable.',
      isAvailable: false,
    });
  }

  // 2) Derivatives Leverage & Squeeze Risk (Funding + Open Interest + Long/Short Account Ratio)
  let leverageScore1D = 0;
  let leverageScore1W = 0;
  const funding = btcFeeds.fundingRatePct;
  const oiChg24 = btcFeeds.openInterestChange24hPct;
  const lsRatio = btcFeeds.longShortRatio;
  let leverageEff: FundamentalDirectionBias = 'NEUTRAL';

  if (btcFeeds.isDerivativesAvailable) {
    // Overheated positive funding creates long-squeeze risk; negative funding creates short-squeeze fuel
    if (funding >= 0.035) {
      leverageScore1D -= 5.5;
      leverageScore1W -= 2.5;
    } else if (funding >= 0.018) {
      leverageScore1D -= 2.5;
    } else if (funding <= -0.01) {
      leverageScore1D += 5.0;
      leverageScore1W += 3.0;
    }

    // Open Interest + Price confirmation
    if (typeof oiChg24 === 'number') {
      if (spotChg >= 0.8 && oiChg24 >= 2.0) {
        leverageScore1D += 3.5;
        leverageScore1W += 3.0;
      } else if (spotChg <= -0.8 && oiChg24 >= 2.0) {
        leverageScore1D -= 3.5;
      } else if (spotChg <= -0.8 && oiChg24 <= -2.0) {
        // Leverage flush clears excess speculation
        leverageScore1W += 2.5;
      }
    }

    // Retail Long/Short Account crowding contrarian guard
    if (typeof lsRatio === 'number') {
      if (lsRatio >= 2.65 && spotChg <= 0.5) {
        leverageScore1D -= 3.0;
      } else if (lsRatio <= 0.85) {
        leverageScore1D += 3.0;
        leverageScore1W += 2.0;
      }
    }

    score1D += leverageScore1D;
    score1W += leverageScore1W;
    leverageEff =
      leverageScore1D >= 1.5 ? 'BULLISH' : leverageScore1D <= -1.5 ? 'BEARISH' : 'NEUTRAL';

    if (Math.abs(leverageScore1D) >= 2.0 || Math.abs(leverageScore1W) >= 2.0) {
      drivers.push({
        id: 'btc-derivatives-leverage',
        category: 'FLOWS_CHINA_COT',
        effect: leverageEff,
        weight: Math.round(Math.max(Math.abs(leverageScore1D), Math.abs(leverageScore1W)) + 1),
        labelId:
          leverageEff === 'BULLISH'
            ? 'Posisi Derivatif & Potensi Short-Squeeze'
            : 'Kepadatan Leverage Long & Risiko Squeeze Turun',
        labelEn:
          leverageEff === 'BULLISH'
            ? 'Derivatives Positioning & Short-Squeeze Fuel'
            : 'Crowded Perpetual Leverage & Flush Risk',
        metricText: `Fund ${funding >= 0 ? '+' : ''}${funding.toFixed(4)}% · OI ${
          typeof oiChg24 === 'number' ? `${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(1)}%` : '—'
        }`,
        explainId:
          leverageEff === 'BULLISH'
            ? 'Funding negatif atau pembilasan Open Interest membuat posisi short rentan tersapu naik (short-covering) jika ada pemicu beli.'
            : 'Posisi long ber-leverage di futures relatif padat (funding tinggi / rasio akun long tinggi), meningkatkan risiko sapuan turun (shakeout) 1D.',
        explainEn:
          leverageEff === 'BULLISH'
            ? 'Negative/neutral funding or cleared Open Interest leaves shorts vulnerable to squeeze rebounds.'
            : 'Crowded leveraged long exposure raises near-term shakeout / liquidation risk on 1D.',
      });
    }

    tiles.push({
      id: 'btc-funding-oi',
      labelId: 'Funding & OI Futures',
      labelEn: 'Funding & OI',
      sourceTagId: 'Binance Perps',
      sourceTagEn: 'Binance Perps',
      metricValue: `${funding >= 0 ? '+' : ''}${funding.toFixed(4)}%`,
      metricSub: `OI ${btcFeeds.openInterestBtc > 0 ? `${(btcFeeds.openInterestBtc / 1000).toFixed(1)}k BTC` : '—'}${
        typeof oiChg24 === 'number' ? ` (${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(1)}%)` : ''
      }`,
      xauEffect: leverageEff,
      intensity: Math.abs(leverageScore1D) >= 5 ? 3 : Math.abs(leverageScore1D) >= 2.5 ? 2 : leverageEff === 'NEUTRAL' ? 0 : 1,
      impactShortId: funding <= -0.01 ? 'Short Padat (Squeeze)' : funding >= 0.03 ? 'Over-Leveraged Long' : 'Leverage Sehat',
      impactShortEn: funding <= -0.01 ? 'Short Squeeze Setup' : funding >= 0.03 ? 'Crowded Longs' : 'Balanced Leverage',
      detailId: `Funding 8J ${funding.toFixed(4)}% (${btcFeeds.annualizedFundingPct.toFixed(1)}% APR). Perubahan Open Interest 24J: ${
        typeof oiChg24 === 'number' ? `${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(2)}%` : '—'
      }.`,
      detailEn: `8H Funding ${funding.toFixed(4)}% (${btcFeeds.annualizedFundingPct.toFixed(1)}% APR). 24H Open Interest delta: ${
        typeof oiChg24 === 'number' ? `${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(2)}%` : '—'
      }.`,
      isAvailable: true,
    });

    const lsEff: FundamentalDirectionBias =
      typeof lsRatio === 'number'
        ? lsRatio >= 2.65
          ? 'BEARISH'
          : lsRatio <= 0.85
          ? 'BULLISH'
          : 'NEUTRAL'
        : 'NEUTRAL';
    tiles.push({
      id: 'btc-ls-ratio',
      labelId: 'Rasio Long / Short Akun',
      labelEn: 'Long / Short Ratio',
      sourceTagId: 'Sentimen Ritel',
      sourceTagEn: 'Account Skew',
      metricValue: typeof lsRatio === 'number' ? `${lsRatio.toFixed(2)}x` : '—',
      metricSub:
        typeof btcFeeds.longAccountPct === 'number'
          ? `${btcFeeds.longAccountPct.toFixed(1)}% Long vs ${(100 - btcFeeds.longAccountPct).toFixed(1)}% Short`
          : '—',
      xauEffect: lsEff,
      intensity: lsEff === 'NEUTRAL' ? 0 : 2,
      impactShortId:
        lsEff === 'BEARISH' ? 'Ritel Padat Long (Waspada)' : lsEff === 'BULLISH' ? 'Ritel Banyak Short' : 'Posisi Berimbang',
      impactShortEn:
        lsEff === 'BEARISH' ? 'Crowded Retail Longs' : lsEff === 'BULLISH' ? 'Short Skew Fuel' : 'Balanced Accounts',
      detailId:
        lsEff === 'BEARISH'
          ? 'Mayoritas akun ritel bertumpuk di posisi Long — secara kontrarian rawan guncangan stop-loss turun sebelum tren sehat kembali.'
          : 'Rasio akun tidak menunjukkan ketimpangan ritel yang ekstrem.',
      detailEn:
        lsEff === 'BEARISH'
          ? 'Retail accounts are heavily skewed Long — contrarian shakeout warning if price fails to break out.'
          : 'Account positioning shows no extreme retail skew.',
      isAvailable: typeof lsRatio === 'number',
    });
  } else {
    tiles.push(
      {
        id: 'btc-funding-oi',
        labelId: 'Funding & OI Futures',
        labelEn: 'Funding & OI',
        sourceTagId: 'Binance Perps',
        sourceTagEn: 'Binance Perps',
        metricValue: '—',
        metricSub: 'Unavailable',
        xauEffect: 'NEUTRAL',
        intensity: 0,
        impactShortId: 'Tidak Tersedia',
        impactShortEn: 'Unavailable',
        detailId: 'Data Funding Rate & Open Interest sementara tidak tersedia.',
        detailEn: 'Funding Rate & Open Interest feed unavailable.',
        isAvailable: false,
      },
      {
        id: 'btc-ls-ratio',
        labelId: 'Rasio Long / Short Akun',
        labelEn: 'Long / Short Ratio',
        sourceTagId: 'Sentimen Ritel',
        sourceTagEn: 'Account Skew',
        metricValue: '—',
        metricSub: 'Unavailable',
        xauEffect: 'NEUTRAL',
        intensity: 0,
        impactShortId: 'Tidak Tersedia',
        impactShortEn: 'Unavailable',
        detailId: 'Rasio Long/Short sementara tidak tersedia.',
        detailEn: 'Long/Short ratio temporarily unavailable.',
        isAvailable: false,
      }
    );
  }

  // 3) Spot Bitcoin ETF Institutional Flow (IBIT) & Tech Risk-On Beta (QQQ)
  const ibit = btcFeeds.ibitEtf;
  const qqq = btcFeeds.qqqEtf;
  const nowDayUtc = new Date(nowMs).getUTCDay();
  const isEquityWeekend = nowDayUtc === 0 || nowDayUtc === 6;
  const etfDayWeight = isEquityWeekend ? 0.35 : 1.0;

  if (ibit?.isAvailable) {
    const ibitScore1D = Math.max(-7, Math.min(7, ibit.changePercent * 1.3)) * etfDayWeight;
    const ibitScore1W = Math.max(-8, Math.min(8, (ibit.change5dPercent ?? ibit.changePercent) * 0.9));
    score1D += ibitScore1D;
    score1W += ibitScore1W;
    score1M += ibitScore1W * 0.7;

    const ibitEff: FundamentalDirectionBias =
      ibitScore1W >= 1.5 ? 'BULLISH' : ibitScore1W <= -1.5 ? 'BEARISH' : 'NEUTRAL';
    if (ibitEff !== 'NEUTRAL') {
      drivers.push({
        id: 'btc-spot-etf-ibit',
        category: 'FLOWS_CHINA_COT',
        effect: ibitEff,
        weight: Math.round(Math.abs(ibitScore1W)),
        labelId:
          ibitEff === 'BULLISH'
            ? 'Arus Institusional Spot ETF (IBIT BlackRock)'
            : 'Tekanan Keluar ETF Spot Bitcoin (IBIT)',
        labelEn:
          ibitEff === 'BULLISH'
            ? 'Spot Bitcoin ETF Institutional Bid (IBIT)'
            : 'Spot Bitcoin ETF Outflow Pressure (IBIT)',
        metricText: `IBIT ${ibit.changePercent >= 0 ? '+' : ''}${ibit.changePercent.toFixed(2)}% (1D) · ${
          (ibit.change5dPercent ?? 0) >= 0 ? '+' : ''
        }${(ibit.change5dPercent ?? 0).toFixed(2)}% (5D)`,
        explainId:
          ibitEff === 'BULLISH'
            ? 'Performa mingguan ETF spot BlackRock IBIT mengonfirmasi arus masuk modal institusional Wall Street ke Bitcoin.'
            : 'Pelemahan ETF IBIT dalam sepekan terakhir menandakan aliran masuk dana institusional AS sedang melambat atau keluar.',
        explainEn:
          ibitEff === 'BULLISH'
            ? 'BlackRock IBIT weekly strength reflects constructive Wall Street institutional ETF demand.'
            : 'Recent IBIT softness signals cooling Wall Street Spot ETF allocation.',
      });
    }
    tiles.push({
      id: 'btc-ibit-etf',
      labelId: 'Spot ETF (IBIT)',
      labelEn: 'Spot ETF (IBIT)',
      sourceTagId: isEquityWeekend ? 'Tutup Jumat' : 'Nasdaq ETF',
      sourceTagEn: isEquityWeekend ? 'Fri Close' : 'Nasdaq ETF',
      metricValue: `${ibit.changePercent >= 0 ? '+' : ''}${ibit.changePercent.toFixed(2)}%`,
      metricSub: `5D ${(ibit.change5dPercent ?? 0) >= 0 ? '+' : ''}${(ibit.change5dPercent ?? 0).toFixed(2)}%`,
      xauEffect: ibitEff,
      intensity: Math.abs(ibitScore1W) >= 5 ? 3 : Math.abs(ibitScore1W) >= 2.5 ? 2 : ibitEff === 'NEUTRAL' ? 0 : 1,
      impactShortId: ibitEff === 'BULLISH' ? 'Akumulasi ETF' : ibitEff === 'BEARISH' ? 'Tekanan ETF' : 'ETF Netral',
      impactShortEn: ibitEff === 'BULLISH' ? 'ETF Inflow Bias' : ibitEff === 'BEARISH' ? 'ETF Outflow Bias' : 'ETF Neutral',
      detailId: `ETF Spot Bitcoin terbesar IBIT bergerak ${ibit.changePercent.toFixed(2)}% (sesi terakhir) dan ${
        (ibit.change5dPercent ?? 0).toFixed(2)
      }% dalam 5 hari.${isEquityWeekend ? ' Bursa saham AS libur akhir pekan.' : ''}`,
      detailEn: `Largest spot BTC ETF (IBIT) moved ${ibit.changePercent.toFixed(2)}% last session and ${
        (ibit.change5dPercent ?? 0).toFixed(2)
      }% over 5D.${isEquityWeekend ? ' US equity markets closed for weekend.' : ''}`,
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-ibit-etf',
      labelId: 'Spot ETF (IBIT)',
      labelEn: 'Spot ETF (IBIT)',
      sourceTagId: 'Nasdaq ETF',
      sourceTagEn: 'Nasdaq ETF',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Tidak Tersedia',
      impactShortEn: 'Unavailable',
      detailId: 'Data ETF IBIT sementara tidak tersedia.',
      detailEn: 'IBIT ETF data temporarily unavailable.',
      isAvailable: false,
    });
  }

  // 4) Macro USD & Liquidity Engine (DXY + US10Y/US02Y + Real Yield + QQQ + FedWatch)
  let macroLiquidityScore1D = 0;
  let macroLiquidityScore1W = 0;
  let macroLiquidityScore1M = 0;

  if (dxy.isAvailable !== false && dxy.price > 0) {
    const dxyBtcImpact = Math.max(-9, Math.min(9, -dxy.changePercent * 8.5)) * (isEquityWeekend ? 0.5 : 1);
    macroLiquidityScore1D += dxyBtcImpact;
    macroLiquidityScore1W += dxyBtcImpact * 0.7;
    macroLiquidityScore1M += dxyBtcImpact * 0.4;
  }
  if (us10y.isAvailable !== false && us10y.price > 0) {
    const y10Impact = Math.max(-7, Math.min(7, -us10y.changePercent * 4.5)) * (isEquityWeekend ? 0.5 : 1);
    macroLiquidityScore1D += y10Impact;
    macroLiquidityScore1W += y10Impact * 0.65;
    if (us10y.price >= 4.75) macroLiquidityScore1M -= 3.5;
  }
  if (us02y?.isAvailable !== false && us02y && us02y.price > 0) {
    const y2Impact = Math.max(-6, Math.min(6, -us02y.changePercent * 4.0)) * (isEquityWeekend ? 0.5 : 1);
    macroLiquidityScore1D += y2Impact;
    macroLiquidityScore1W += y2Impact * 0.55;
  }
  if (cmeFedWatch.isAvailable) {
    const fedBoost =
      cmeFedWatch.dominantOutcome === 'CUT'
        ? 8.5
        : cmeFedWatch.dominantOutcome === 'HIKE'
        ? -9.0
        : cmeFedWatch.hawkishShiftDetected
        ? -5.0
        : (cmeFedWatch.cutProbability ?? 50) < 35
        ? -3.0
        : 0;
    macroLiquidityScore1D += fedBoost * 0.35;
    macroLiquidityScore1W += fedBoost * 0.65;
    macroLiquidityScore1M += fedBoost;
  }
  if (extendedFeeds.tipEtf?.isAvailable && extendedFeeds.iefEtf?.isAvailable) {
    const tipIefDiff = extendedFeeds.tipEtf.changePercent - extendedFeeds.iefEtf.changePercent;
    macroLiquidityScore1W += Math.max(-4, Math.min(4, tipIefDiff * 3));
    macroLiquidityScore1M += Math.max(-5, Math.min(5, tipIefDiff * 4));
  }
  if (vix?.isAvailable && vix.price >= 24) {
    // High equity volatility hurts high-beta liquidity assets in 1D/1W
    const vixDrag = Math.min(7, (vix.price - 22) * 0.9);
    macroLiquidityScore1D -= vixDrag;
    macroLiquidityScore1W -= vixDrag * 0.6;
  }

  score1D += macroLiquidityScore1D;
  score1W += macroLiquidityScore1W;
  score1M += macroLiquidityScore1M;

  const macroEff: FundamentalDirectionBias =
    macroLiquidityScore1W >= 2.0 ? 'BULLISH' : macroLiquidityScore1W <= -2.0 ? 'BEARISH' : 'NEUTRAL';
  if (Math.abs(macroLiquidityScore1W) >= 2.0 || Math.abs(macroLiquidityScore1M) >= 2.5) {
    drivers.push({
      id: 'btc-macro-usd-liquidity',
      category: 'RATES_REAL_YIELD',
      effect: macroEff,
      weight: Math.round(Math.max(Math.abs(macroLiquidityScore1W), Math.abs(macroLiquidityScore1M))),
      labelId:
        macroEff === 'BULLISH'
          ? 'Likuiditas USD & Imbal Hasil Obligasi Mendukung'
          : 'Pengetatan Dolar (DXY) & Suku Bunga Tinggi AS',
      labelEn:
        macroEff === 'BULLISH'
          ? 'Easing US Yields & Supportive Dollar Liquidity'
          : 'Tight US Dollar (DXY) & High-Rate Liquidity Drag',
      metricText: `DXY ${dxy.isAvailable !== false ? dxy.price.toFixed(2) : '—'} · US10Y ${
        us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'
      }`,
      explainId:
        macroEff === 'BULLISH'
          ? 'Pelemahan Dolar AS atau penurunan imbal hasil obligasi memperlonggar kondisi likuiditas global yang disukai aset berisiko seperti Bitcoin.'
          : 'Imbal hasil obligasi AS yang bertahan tinggi (>4.75%) atau penguatan DXY menyedot likuiditas spekulatif jangka pendek dari pasar kripto.',
      explainEn:
        macroEff === 'BULLISH'
          ? 'Softer US Dollar and easing Treasury yields expand global liquidity appetite for Bitcoin.'
          : 'Elevated US Treasury yields (>4.75%) and firmer USD tighten speculative liquidity for crypto.',
    });
  }

  tiles.push({
    id: 'btc-macro-liquidity',
    labelId: 'Likuiditas DXY & Yield',
    labelEn: 'DXY & Yields',
    sourceTagId: 'Makro AS',
    sourceTagEn: 'US Macro',
    metricValue: dxy.isAvailable !== false ? `${dxy.price.toFixed(2)}` : '—',
    metricSub: `US10Y ${us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'}`,
    xauEffect: macroEff,
    intensity: Math.abs(macroLiquidityScore1W) >= 6 ? 3 : Math.abs(macroLiquidityScore1W) >= 3 ? 2 : macroEff === 'NEUTRAL' ? 0 : 1,
    impactShortId:
      macroEff === 'BULLISH' ? 'Likuiditas Longgar' : macroEff === 'BEARISH' ? 'Likuiditas Ketat' : 'Makro Seimbang',
    impactShortEn:
      macroEff === 'BULLISH' ? 'Liquidity Tailwind' : macroEff === 'BEARISH' ? 'Tight Liquidity' : 'Balanced Macro',
    detailId: `DXY ${dxy.price.toFixed(2)} (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) · US10Y ${
      us10y.price.toFixed(2)
    }% · US02Y ${us02y?.isAvailable ? `${us02y.price.toFixed(2)}%` : '—'}.`,
    detailEn: `DXY ${dxy.price.toFixed(2)} (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) · US10Y ${
      us10y.price.toFixed(2)
    }% · US02Y ${us02y?.isAvailable ? `${us02y.price.toFixed(2)}%` : '—'}.`,
    isAvailable: dxy.isAvailable !== false || us10y.isAvailable !== false,
  });

  // Nasdaq 100 (QQQ) Beta Confirmation
  const qqqMove1D = qqq?.isAvailable ? qqq.changePercent : 0;
  const qqqMove5D = qqq?.isAvailable ? qqq.change5dPercent ?? qqq.changePercent : 0;
  if (qqq?.isAvailable) {
    const qqqScore = Math.max(-5, Math.min(5, qqqMove1D * 2.2 * etfDayWeight + qqqMove5D * 0.7));
    score1D += qqqScore * 0.55;
    score1W += qqqScore * 0.75;
    const qqqEff: FundamentalDirectionBias =
      qqqScore >= 1.2 ? 'BULLISH' : qqqScore <= -1.2 ? 'BEARISH' : 'NEUTRAL';
    tiles.push({
      id: 'btc-qqq-beta',
      labelId: 'Nasdaq 100 (QQQ)',
      labelEn: 'Nasdaq 100 (QQQ)',
      sourceTagId: isEquityWeekend ? 'Tutup Jumat' : 'Risk Appetite',
      sourceTagEn: isEquityWeekend ? 'Fri Close' : 'Risk Beta',
      metricValue: `${qqqMove1D >= 0 ? '+' : ''}${qqqMove1D.toFixed(2)}%`,
      metricSub: `5D ${qqqMove5D >= 0 ? '+' : ''}${qqqMove5D.toFixed(2)}%`,
      xauEffect: qqqEff,
      intensity: Math.abs(qqqScore) >= 3.5 ? 2 : qqqEff === 'NEUTRAL' ? 0 : 1,
      impactShortId: qqqEff === 'BULLISH' ? 'Tech Risk-On' : qqqEff === 'BEARISH' ? 'Tech Risk-Off' : 'Beta Netral',
      impactShortEn: qqqEff === 'BULLISH' ? 'Tech Risk-On' : qqqEff === 'BEARISH' ? 'Tech Risk-Off' : 'Neutral Beta',
      detailId: 'Bitcoin memiliki korelasi likuiditas tinggi terhadap indeks teknologi Nasdaq (QQQ) di sesi Wall Street.',
      detailEn: 'Bitcoin tracks high-beta liquidity appetite alongside Nasdaq 100 (QQQ) during US sessions.',
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-qqq-beta',
      labelId: 'Nasdaq 100 (QQQ)',
      labelEn: 'Nasdaq 100 (QQQ)',
      sourceTagId: 'Risk Beta',
      sourceTagEn: 'Risk Beta',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Tidak Tersedia',
      impactShortEn: 'Unavailable',
      detailId: 'Data QQQ sementara tidak tersedia.',
      detailEn: 'QQQ data unavailable.',
      isAvailable: false,
    });
  }

  // 5) Sentiment (Fear & Greed) + Dominance + CFTC CME Bitcoin
  const fng = btcFeeds.fearGreedValue;
  if (typeof fng === 'number') {
    let fng1D = 0;
    let fng1W = 0;
    let fng1M = 0;
    let fngEff: FundamentalDirectionBias = 'NEUTRAL';

    if (fng <= 20) {
      // Extreme Fear = capitulation caution 1D, but contrarian accumulation tailwind 1W/1M
      fng1D = -1.5;
      fng1W = 6.0;
      fng1M = 9.0;
      fngEff = 'BULLISH';
    } else if (fng <= 35) {
      fng1W = 3.0;
      fng1M = 5.0;
      fngEff = 'BULLISH';
    } else if (fng >= 80) {
      fng1D = -4.0;
      fng1W = -5.5;
      fng1M = -2.0;
      fngEff = 'BEARISH';
    }

    score1D += fng1D;
    score1W += fng1W;
    score1M += fng1M;

    if (fngEff !== 'NEUTRAL') {
      drivers.push({
        id: 'btc-fear-greed-sentiment',
        category: 'CREDIT_GEOPOLITICS',
        effect: fngEff,
        weight: Math.round(Math.max(Math.abs(fng1W), Math.abs(fng1M))),
        labelId:
          fng <= 25
            ? 'Zona Extreme Fear (Peluang Akumulasi Kontrarian 1W/1M)'
            : 'Sentimen Greed Ekstrem (Rawan Profit Taking)',
        labelEn:
          fng <= 25
            ? 'Extreme Fear Zone (Contrarian 1W/1M Reversal Setup)'
            : 'Extreme Greed Overheating (Profit-Taking Risk)',
        metricText: `Fear & Greed: ${fng}/100 (${btcFeeds.fearGreedLabel || '—'})`,
        explainId:
          fng <= 25
            ? 'Indeks Fear & Greed berada di zona ketakutan ekstrem (<=25). Secara historis fase kapitulasi ini rawan volatilitas harian, tetapi menjadi area akumulasi struktural 1 minggu hingga 1 bulan.'
            : 'Euforia pasar sudah sangat tinggi (>=80), meningkatkan peluang koreksi sehat akibat ambil untung.',
        explainEn:
          fng <= 25
            ? 'Fear & Greed sits in Extreme Fear (<=25): volatile intraday, yet historically attractive asymmetric risk-reward over 1W–1M.'
            : 'Market euphoria is stretched (>=80), raising near-term profit-taking risk.',
      });
    }

    tiles.push({
      id: 'btc-fear-greed',
      labelId: 'Fear & Greed Kripto',
      labelEn: 'Crypto Fear & Greed',
      sourceTagId: 'Sentimen Global',
      sourceTagEn: 'Global Sentiment',
      metricValue: `${fng}/100`,
      metricSub: btcFeeds.fearGreedLabel || '—',
      xauEffect: fngEff,
      intensity: fng <= 20 || fng >= 80 ? 3 : fng <= 35 || fng >= 70 ? 2 : 0,
      impactShortId:
        fng <= 20 ? 'Kapitulasi (Kontrarian)' : fng >= 80 ? 'Euforia Ekstrem' : 'Sentimen Normal',
      impactShortEn:
        fng <= 20 ? 'Extreme Fear (Contrarian)' : fng >= 80 ? 'Extreme Greed' : 'Balanced Mood',
      detailId: `Indeks Fear & Greed saat ini ${fng}/100 (${btcFeeds.fearGreedLabel || '—'}).`,
      detailEn: `Fear & Greed currently reads ${fng}/100 (${btcFeeds.fearGreedLabel || '—'}).`,
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-fear-greed',
      labelId: 'Fear & Greed Kripto',
      labelEn: 'Crypto Fear & Greed',
      sourceTagId: 'Sentimen Global',
      sourceTagEn: 'Global Sentiment',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Tidak Tersedia',
      impactShortEn: 'Unavailable',
      detailId: 'Indeks Fear & Greed sementara tidak tersedia.',
      detailEn: 'Fear & Greed index temporarily unavailable.',
      isAvailable: false,
    });
  }

  // BTC Dominance & Total Market Cap 24H
  const dom = btcFeeds.btcDominancePct;
  const mcapChg = btcFeeds.globalMcapChange24hPct;
  if (typeof dom === 'number' || typeof mcapChg === 'number') {
    const domEff: FundamentalDirectionBias =
      typeof mcapChg === 'number' && mcapChg >= 1.2
        ? 'BULLISH'
        : typeof mcapChg === 'number' && mcapChg <= -1.8
        ? 'BEARISH'
        : 'NEUTRAL';
    if (typeof mcapChg === 'number') {
      score1D += Math.max(-3.5, Math.min(3.5, mcapChg * 0.7));
    }
    tiles.push({
      id: 'btc-dominance',
      labelId: 'Dominasi BTC & Market Cap',
      labelEn: 'BTC Dom & Market Cap',
      sourceTagId: 'Struktur Pasar',
      sourceTagEn: 'Market Breadth',
      metricValue: typeof dom === 'number' ? `${dom.toFixed(1)}%` : '—',
      metricSub:
        typeof mcapChg === 'number'
          ? `Total Cap ${mcapChg >= 0 ? '+' : ''}${mcapChg.toFixed(2)}% (24H)`
          : 'BTC.D',
      xauEffect: domEff,
      intensity: domEff === 'NEUTRAL' ? 0 : 1,
      impactShortId:
        domEff === 'BULLISH' ? 'Modal Masuk Kripto' : domEff === 'BEARISH' ? 'Arus Keluar Pasar' : 'Rotasi Stabil',
      impactShortEn:
        domEff === 'BULLISH' ? 'Broad Inflow' : domEff === 'BEARISH' ? 'Cap Outflow' : 'Steady Breadth',
      detailId: `Dominasi kapitalisasi Bitcoin di ${typeof dom === 'number' ? `${dom.toFixed(2)}%` : '—'} dari total pasar kripto.`,
      detailEn: `Bitcoin market-cap dominance stands at ${typeof dom === 'number' ? `${dom.toFixed(2)}%` : '—'}.`,
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-dominance',
      labelId: 'Dominasi BTC & Market Cap',
      labelEn: 'BTC Dom & Market Cap',
      sourceTagId: 'Struktur Pasar',
      sourceTagEn: 'Market Breadth',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Tidak Tersedia',
      impactShortEn: 'Unavailable',
      detailId: 'Data dominasi pasar global sementara tidak tersedia.',
      detailEn: 'Global BTC dominance feed unavailable.',
      isAvailable: false,
    });
  }

  // CFTC CME Bitcoin Futures (`133741`)
  const cotBtc = btcFeeds.cotBtc;
  if (cotBtc?.isAvailable) {
    let cotEff: FundamentalDirectionBias = 'NEUTRAL';
    if (cotBtc.crowdingState === 'WASHED_OUT_SHORT') {
      score1W += 4.5;
      score1M += 7.0;
      cotEff = 'BULLISH';
    } else if (cotBtc.crowdingState === 'EXTREME_LONG') {
      score1D -= 2.0;
      score1W -= 2.5;
      cotEff = 'BEARISH';
    }
    tiles.push({
      id: 'btc-cftc-cme',
      labelId: 'CFTC CME Bitcoin',
      labelEn: 'CFTC CME Bitcoin',
      sourceTagId: 'Institusi Mingguan',
      sourceTagEn: 'Weekly Institutions',
      metricValue: `${cotBtc.netPercentile1y.toFixed(0)}/100`,
      metricSub: `${cotBtc.netSpeculativeContracts >= 0 ? '+' : ''}${cotBtc.netSpeculativeContracts.toLocaleString()} (${cotBtc.reportDate})`,
      xauEffect: cotEff,
      intensity: cotEff === 'NEUTRAL' ? 0 : 2,
      impactShortId:
        cotEff === 'BULLISH' ? 'Posisi Ringan (Ruang Naik)' : cotEff === 'BEARISH' ? 'CME Padat Long' : 'Institusi Netral',
      impactShortEn:
        cotEff === 'BULLISH' ? 'Light Positioning' : cotEff === 'BEARISH' ? 'Crowded CME Longs' : 'Neutral CME',
      detailId: cotBtc.noteId,
      detailEn: cotBtc.noteEn,
      isAvailable: true,
    });
  } else {
    tiles.push({
      id: 'btc-cftc-cme',
      labelId: 'CFTC CME Bitcoin',
      labelEn: 'CFTC CME Bitcoin',
      sourceTagId: 'Institusi Mingguan',
      sourceTagEn: 'Weekly Institutions',
      metricValue: '—',
      metricSub: 'Unavailable',
      xauEffect: 'NEUTRAL',
      intensity: 0,
      impactShortId: 'Tidak Tersedia',
      impactShortEn: 'Unavailable',
      detailId: 'Laporan CFTC CME Bitcoin sementara tidak tersedia.',
      detailEn: 'CFTC CME Bitcoin report unavailable.',
      isAvailable: false,
    });
  }

  // Soft-compress extreme scores cleanly
  const compressCore = (raw: number): number => {
    const abs = Math.abs(raw);
    if (abs <= 22) return raw;
    return Math.sign(raw) * (22 + (abs - 22) * 0.45);
  };

  const bull1D = clampProb(50 + compressCore(score1D));
  const bull1W = clampProb(50 + compressCore(score1W));
  const bull1M = clampProb(50 + compressCore(score1M));

  const bear1D = 100 - bull1D;
  const bear1W = 100 - bull1W;
  const bear1M = 100 - bull1M;

  const bullishProbability = clampProb(bull1D * 0.3 + bull1W * 0.4 + bull1M * 0.3);
  const bearishProbability = 100 - bullishProbability;

  const getBiasFromProb = (bull: number): FundamentalDirectionBias =>
    bull >= 54 ? 'BULLISH' : bull <= 46 ? 'BEARISH' : 'NEUTRAL';

  const overallBias = getBiasFromProb(bullishProbability);
  const bias1D = getBiasFromProb(bull1D);
  const bias1W = getBiasFromProb(bull1W);
  const bias1M = getBiasFromProb(bull1M);

  // Market Regime classification
  let marketRegime: BtcMarketRegime = 'CONSOLIDATION_NEUTRAL';
  let regimeLabelId = 'Konsolidasi Seimbang (Menunggu Katalis Likuiditas)';
  let regimeLabelEn = 'Balanced Consolidation (Awaiting Liquidity Catalyst)';

  if (typeof fng === 'number' && fng <= 20 && (spotChg <= -1 || macroEff === 'BEARISH')) {
    marketRegime = 'CAPITULATION_WASHOUT';
    regimeLabelId = 'Fase Kapitulasi & Extreme Fear (Volatil Intraday / Akumulasi Bertahap 1M)';
    regimeLabelEn = 'Capitulation & Extreme Fear (Volatile 1D / Structural 1M Accumulation Window)';
  } else if (btcFeeds.isDerivativesAvailable && (funding >= 0.035 || (lsRatio ?? 0) >= 2.7)) {
    marketRegime = 'LEVERAGE_OVERHEATED_SQUEEZE_RISK';
    regimeLabelId = 'Leverage Futures Terlalu Padat (Rawan Guncangan Turun 1D)';
    regimeLabelEn = 'Overheated Futures Leverage (Elevated 1D Shakeout Risk)';
  } else if (macroEff === 'BEARISH' && overallBias === 'BEARISH') {
    marketRegime = 'MACRO_TIGHTENING_RISK_OFF';
    regimeLabelId = 'Tekanan Likuiditas Makro (Yield Tinggi / Dolar Kuat)';
    regimeLabelEn = 'Macro Liquidity Tightening (Firm USD & Elevated Yields)';
  } else if (ibit?.isAvailable && (ibit.change5dPercent ?? 0) >= 2.0 && overallBias === 'BULLISH') {
    marketRegime = 'ETF_INSTITUTIONAL_ACCUMULATION';
    regimeLabelId = 'Akumulasi Institusional ETF Spot (IBIT) & Ekspansi';
    regimeLabelEn = 'Spot ETF Institutional Accumulation (IBIT) & Expansion';
  } else if (overallBias === 'BULLISH') {
    marketRegime = 'LIQUIDITY_EXPANSION_BULL';
    regimeLabelId = 'Dukungan Likuiditas & Pemulihan Struktur Kripto';
    regimeLabelEn = 'Constructive Liquidity & Crypto Trend Support';
  }

  drivers.sort((a, b) => b.weight - a.weight);

  // Build Heatmap Summary Verdict
  const bullishCount = tiles.filter((t) => t.xauEffect === 'BULLISH').length;
  const bearishCount = tiles.filter((t) => t.xauEffect === 'BEARISH').length;
  const availableCount = tiles.filter((t) => t.isAvailable).length;
  const neutralCount = tiles.length - bullishCount - bearishCount;
  const signedHeatSum = tiles.reduce(
    (acc, t) => acc + (t.xauEffect === 'BULLISH' ? t.intensity : t.xauEffect === 'BEARISH' ? -t.intensity : 0),
    0
  );
  const heatScore =
    availableCount > 0 ? Math.max(-100, Math.min(100, Math.round((signedHeatSum / (availableCount * 2.2)) * 100))) : 0;

  let verdict: SmartHeatmapVerdict = 'MIXED';
  let verdictTitleId = 'Sinyal BTC Terbelah (Selektif)';
  let verdictTitleEn = 'Mixed BTC Signals (Selective)';
  if (heatScore >= 40) {
    verdict = 'STRONG_BULLISH';
    verdictTitleId = 'Konfluensi Kuat Bullish BTC';
    verdictTitleEn = 'Strong Bullish BTC Confluence';
  } else if (heatScore >= 14) {
    verdict = 'BULLISH';
    verdictTitleId = 'Condong Bullish BTC';
    verdictTitleEn = 'Bullish BTC Tilt';
  } else if (heatScore <= -40) {
    verdict = 'STRONG_BEARISH';
    verdictTitleId = 'Tekanan Kuat Bearish BTC';
    verdictTitleEn = 'Strong Bearish BTC Pressure';
  } else if (heatScore <= -14) {
    verdict = 'BEARISH';
    verdictTitleId = 'Condong Bearish BTC';
    verdictTitleEn = 'Bearish BTC Tilt';
  }

  const heatmap: BtcSmartHeatmapModel = {
    tiles,
    bullishCount,
    bearishCount,
    neutralCount,
    availableCount,
    heatScore,
    verdict,
    verdictTitleId,
    verdictTitleEn,
    verdictSummaryId: `${bullishCount} pendorong Bullish vs ${bearishCount} Bearish dari ${availableCount} data real-time 24/7 & ETF.`,
    verdictSummaryEn: `${bullishCount} Bullish vs ${bearishCount} Bearish drivers across ${availableCount} live 24/7 & ETF metrics.`,
    lastSyncedAt: btcFeeds.fetchedAt || new Date(nowMs).toISOString(),
  };

  // Fingerprint & Honest Change Detection
  const fpRaw = [
    `btc:${marketRegime}:${overallBias}:${Math.round(bullishProbability / 5) * 5}`,
    `h:${bias1D}:${Math.round(bull1D / 5) * 5}-${bias1W}:${Math.round(bull1W / 5) * 5}-${bias1M}`,
    `px:${Math.round((btcFeeds.spotPrice || 0) / 500) * 500}:fund:${funding.toFixed(3)}:fng:${fng ?? 'NA'}`,
    `dxy:${dxy.isAvailable ? Math.round(dxy.price * 2) / 2 : 0}:y10:${us10y.isAvailable ? Math.round(us10y.price * 10) / 10 : 0}`,
  ].join('##');
  let fpHash = 2166136261;
  for (let i = 0; i < fpRaw.length; i++) {
    fpHash ^= fpRaw.charCodeAt(i);
    fpHash = Math.imul(fpHash, 16777619);
  }
  const fundamentalFingerprint = `fbtc-${(fpHash >>> 0).toString(16)}`;

  const changedFactorsId: string[] = [];
  const changedFactorsEn: string[] = [];
  let hasChanged = false;
  let changeScore = 0;

  if (!previousSnapshot) {
    hasChanged = true;
    changeScore = 100;
    changedFactorsId.push('Pembacaan awal fundamental BTC/USD disusun dari data spot 24/7, derivatif futures, ETF IBIT, dan likuiditas dolar.');
    changedFactorsEn.push('Initial BTC/USD fundamental reading compiled from 24/7 spot, perpetual derivatives, IBIT ETF, and USD liquidity.');
  } else {
    const bullDiff = Math.abs(bullishProbability - previousSnapshot.bullishProbability);
    if (previousSnapshot.marketRegime !== marketRegime) {
      hasChanged = true;
      changeScore += 45;
      changedFactorsId.push(`Regime Bitcoin bergeser ke "${regimeLabelId}".`);
      changedFactorsEn.push(`Bitcoin regime shifted to "${regimeLabelEn}".`);
    }
    if (previousSnapshot.overallBias !== overallBias || bullDiff >= 5) {
      hasChanged = true;
      changeScore += 35;
      changedFactorsId.push(`Peluang arah berubah dari ${previousSnapshot.bullishProbability}% menjadi ${bullishProbability}% Bullish.`);
      changedFactorsEn.push(`Directional probability shifted from ${previousSnapshot.bullishProbability}% to ${bullishProbability}% Bullish.`);
    }
    if (previousSnapshot.fundamentalFingerprint !== fundamentalFingerprint && !hasChanged) {
      hasChanged = true;
      changeScore += 20;
      changedFactorsId.push('Ada pergeseran pada harga spot, funding rate, Fear & Greed, atau arus likuiditas makro.');
      changedFactorsEn.push('Updates detected across spot momentum, perpetual funding, Fear & Greed, or macro liquidity.');
    }
  }

  const cadenceSchedule = computeFundamentalBtcCadenceSlot(nowMs);
  const biasWordId =
    overallBias === 'BULLISH' ? 'Cenderung Naik (Bullish)' : overallBias === 'BEARISH' ? 'Cenderung Turun (Bearish)' : 'Netral / Seimbang';
  const biasWordEn =
    overallBias === 'BULLISH' ? 'Bullish Tilt' : overallBias === 'BEARISH' ? 'Bearish Tilt' : 'Neutral / Balanced';

  const statusTitleId = !previousSnapshot
    ? 'Analisis Fundamental BTC Siap'
    : hasChanged
    ? 'Ada Pergeseran Fundamental BTC'
    : 'Struktur Fundamental BTC Masih Sama';
  const statusTitleEn = !previousSnapshot
    ? 'BTC Fundamental Readout Ready'
    : hasChanged
    ? 'BTC Fundamental Drivers Shifted'
    : 'BTC Fundamental Structure Unchanged';

  const statusDetailId = !previousSnapshot
    ? 'Menggabungkan harga spot 24/7, Funding & Open Interest Binance, Spot ETF IBIT, Fear & Greed, serta likuiditas DXY & yield AS.'
    : hasChanged
    ? changedFactorsId.join(' ')
    : `Belum ada perubahan besar sejak pengecekan terakhir — struktur Bitcoin tetap ${biasWordId}.`;
  const statusDetailEn = !previousSnapshot
    ? 'Synthesized from 24/7 spot tape, perpetual funding/OI, Spot ETF IBIT flows, Fear & Greed, and US liquidity.'
    : hasChanged
    ? changedFactorsEn.join(' ')
    : `No major structural shift since the last check — Bitcoin remains at ${biasWordEn}.`;

  const topDriver = drivers[0];
  const headlineId = `Fundamental BTC/USD mengarah ${biasWordId} (${bullishProbability}% Bullish / ${bearishProbability}% Bearish) — ${regimeLabelId}.`;
  const headlineEn = `BTC/USD fundamentals lean ${biasWordEn} (${bullishProbability}% Bullish / ${bearishProbability}% Bearish) — ${regimeLabelEn}.`;

  const sectionA_Id = `${
    hasChanged
      ? 'Pembaruan data 24/7 menempatkan'
      : 'Belum ada perubahan fundamental berarti sejak pengecekan terakhir — struktur pasar menempatkan'
  } Bitcoin (BTC/USD) di posisi ${biasWordId} (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish). ${
    topDriver ? `Penggerak terkuat saat ini adalah ${topDriver.labelId.toLowerCase()}: ${topDriver.explainId}` : ''
  }`.trim();

  const sectionB_Id = `Pada sisi likuiditas makro AS & Dolar: Indeks DXY berada di ${
    dxy.isAvailable !== false ? `${dxy.price.toFixed(2)} (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%)` : '—'
  } dengan yield obligasi AS 10Y di ${us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'}${
    us02y?.isAvailable ? ` serta 2Y di ${us02y.price.toFixed(2)}%` : ''
  }. ${
    ibit?.isAvailable
      ? `Sementara ETF Spot Bitcoin (IBIT) mencatatkan perubahan ${ibit.changePercent >= 0 ? '+' : ''}${ibit.changePercent.toFixed(2)}% (1D) dan ${(ibit.change5dPercent ?? 0) >= 0 ? '+' : ''}${(ibit.change5dPercent ?? 0).toFixed(2)}% (5D) sebagai cermin arus institusional Wall Street.`
      : ''
  }`.trim();

  const sectionC_Id = [
    btcFeeds.isDerivativesAvailable
      ? `Di pasar derivatif 24/7, Funding Rate berada di ${funding >= 0 ? '+' : ''}${funding.toFixed(4)}% per 8 jam dengan Open Interest ${Math.round(btcFeeds.openInterestBtc).toLocaleString()} BTC${
          typeof oiChg24 === 'number' ? ` (${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(1)}% 24J)` : ''
        }${typeof lsRatio === 'number' ? ` dan rasio Long/Short akun ritel ${lsRatio.toFixed(2)}x.` : '.'}`
      : '',
    typeof fng === 'number'
      ? `Sentimen pasar global (Fear & Greed) terbaca di level ${fng}/100 (${btcFeeds.fearGreedLabel || '—'}).`
      : '',
    cotBtc?.isAvailable ? `${cotBtc.noteId}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const sectionD_Id = `Pemetaan 3 horizon: dalam 1 Hari ke depan (1D) BTC/USD condong ${bias1D} (${bull1D}% Bullish), rentang 1 Minggu (1W) ${bias1W} (${bull1W}% Bullish), dan struktural 1 Bulan (1M) ${bias1M} (${bull1M}% Bullish). Skenario ini berisiko berbalik bila terjadi lonjakan suku bunga / DXY secara mendadak, arus keluar besar dari Spot ETF, atau kaskade likuidasi leverage di pasar berjangka.`;

  const sectionA_En = `${
    hasChanged ? 'Incoming 24/7 data places' : 'No material shift since the last check — broader crypto structure keeps'
  } Bitcoin (BTC/USD) at a ${biasWordEn} (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish). ${
    topDriver ? `The primary driver right now is ${topDriver.labelEn}: ${topDriver.explainEn}` : ''
  }`.trim();

  const sectionB_En = `On US macro & Dollar liquidity: DXY stands at ${
    dxy.isAvailable !== false ? `${dxy.price.toFixed(2)} (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%)` : '—'
  } alongside US 10Y Treasury yields at ${us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'}${
    us02y?.isAvailable ? ` and 2Y at ${us02y.price.toFixed(2)}%` : ''
  }. ${
    ibit?.isAvailable
      ? `Meanwhile, Spot Bitcoin ETF IBIT moved ${ibit.changePercent >= 0 ? '+' : ''}${ibit.changePercent.toFixed(2)}% (1D) and ${(ibit.change5dPercent ?? 0) >= 0 ? '+' : ''}${(ibit.change5dPercent ?? 0).toFixed(2)}% (5D) tracking institutional ETF flows.`
      : ''
  }`.trim();

  const sectionC_En = [
    btcFeeds.isDerivativesAvailable
      ? `In 24/7 perpetual derivatives, 8H Funding prints ${funding >= 0 ? '+' : ''}${funding.toFixed(4)}% alongside ${Math.round(btcFeeds.openInterestBtc).toLocaleString()} BTC Open Interest${
          typeof oiChg24 === 'number' ? ` (${oiChg24 >= 0 ? '+' : ''}${oiChg24.toFixed(1)}% 24H)` : ''
        }${typeof lsRatio === 'number' ? ` and a ${lsRatio.toFixed(2)}x account Long/Short ratio.` : '.'}`
      : '',
    typeof fng === 'number'
      ? `Global sentiment (Fear & Greed) sits at ${fng}/100 (${btcFeeds.fearGreedLabel || '—'}).`
      : '',
    cotBtc?.isAvailable ? `${cotBtc.noteEn}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const sectionD_En = `3-Horizon roadmap: over the next 1 Day (1D) BTC/USD leans ${bias1D} (${bull1D}% Bullish), over 1 Week (1W) ${bias1W} (${bull1W}% Bullish), and structurally over 1 Month (1M) ${bias1M} (${bull1M}% Bullish). Watch for invalidation on sharp USD yield spikes, heavy ETF outflows, or sudden futures liquidation cascades.`;

  return {
    id: `fbtc-${nowMs}`,
    instrument: 'BTCUSD',
    analyzedAt: new Date(nowMs).toISOString(),
    sourceMode: 'DETERMINISTIC_FALLBACK',
    modelUsed: 'fundamental-btc-engine-v1',
    overallBias,
    bullishProbability,
    bearishProbability,
    horizons: {
      daily1D: {
        horizon: '1D',
        bias: bias1D,
        bullishProbability: bull1D,
        bearishProbability: bear1D,
        headlineId: sanitizeBtcNoBuySell(`Harian (1 Hari): ${bias1D} (${bull1D}% Bullish / ${bear1D}% Bearish)`),
        headlineEn: sanitizeBtcNoBuySell(`1-Day Outlook: ${bias1D} (${bull1D}% Bullish / ${bear1D}% Bearish)`),
      },
      weekly1W: {
        horizon: '1W',
        bias: bias1W,
        bullishProbability: bull1W,
        bearishProbability: bear1W,
        headlineId: sanitizeBtcNoBuySell(`Mingguan (1 Minggu): ${bias1W} (${bull1W}% Bullish / ${bear1W}% Bearish)`),
        headlineEn: sanitizeBtcNoBuySell(`1-Week Outlook: ${bias1W} (${bull1W}% Bullish / ${bear1W}% Bearish)`),
      },
      monthly1M: {
        horizon: '1M',
        bias: bias1M,
        bullishProbability: bull1M,
        bearishProbability: bear1M,
        headlineId: sanitizeBtcNoBuySell(`Bulanan (1 Bulan): ${bias1M} (${bull1M}% Bullish / ${bear1M}% Bearish)`),
        headlineEn: sanitizeBtcNoBuySell(`1-Month Outlook: ${bias1M} (${bull1M}% Bullish / ${bear1M}% Bearish)`),
      },
    },
    marketRegime,
    regimeLabelId,
    regimeLabelEn,
    fundamentalFingerprint,
    changeDetection: {
      hasChanged,
      changeScore,
      previousAnalyzedAt: previousSnapshot?.analyzedAt || null,
      statusTitleId,
      statusTitleEn,
      statusDetailId: sanitizeBtcNoBuySell(statusDetailId),
      statusDetailEn: sanitizeBtcNoBuySell(statusDetailEn),
      changedFactorsId: changedFactorsId.map(sanitizeBtcNoBuySell),
      changedFactorsEn: changedFactorsEn.map(sanitizeBtcNoBuySell),
    },
    cadenceSchedule,
    narrative: {
      id: {
        headlineSummary: sanitizeBtcNoBuySell(headlineId),
        dataStatusNote: sanitizeBtcNoBuySell(statusDetailId),
        sectionA_StatusAndChange: sanitizeBtcNoBuySell(sectionA_Id),
        sectionB_RatesInflationAndGrowth: sanitizeBtcNoBuySell(sectionB_Id),
        sectionC_CrossMarketEquitiesCentralBanks: sanitizeBtcNoBuySell(
          sectionC_Id || 'Posisi derivatif dan sentimen pasar kripto sedang bergerak netral.'
        ),
        sectionD_HorizonOutlookAndRisks: sanitizeBtcNoBuySell(sectionD_Id),
      },
      en: {
        headlineSummary: sanitizeBtcNoBuySell(headlineEn),
        dataStatusNote: sanitizeBtcNoBuySell(statusDetailEn),
        sectionA_StatusAndChange: sanitizeBtcNoBuySell(sectionA_En),
        sectionB_RatesInflationAndGrowth: sanitizeBtcNoBuySell(sectionB_En),
        sectionC_CrossMarketEquitiesCentralBanks: sanitizeBtcNoBuySell(
          sectionC_En || 'Crypto derivatives positioning and global sentiment remain balanced.'
        ),
        sectionD_HorizonOutlookAndRisks: sanitizeBtcNoBuySell(sectionD_En),
      },
    },
    drivers,
    heatmap,
    evidenceSummary: {
      btcPrice: btcFeeds.isSpotAvailable ? btcFeeds.spotPrice : undefined,
      btcChange24hPct: btcFeeds.isSpotAvailable ? btcFeeds.spotChange24hPct : undefined,
      fundingRatePct: btcFeeds.isDerivativesAvailable ? btcFeeds.fundingRatePct : undefined,
      annualizedFundingPct: btcFeeds.isDerivativesAvailable ? btcFeeds.annualizedFundingPct : undefined,
      openInterestBtc: btcFeeds.isDerivativesAvailable ? btcFeeds.openInterestBtc : undefined,
      openInterestChange24hPct: btcFeeds.openInterestChange24hPct,
      longShortRatio: btcFeeds.longShortRatio,
      longAccountPct: btcFeeds.longAccountPct,
      fearGreedValue: btcFeeds.fearGreedValue,
      fearGreedLabel: btcFeeds.fearGreedLabel,
      btcDominancePct: btcFeeds.btcDominancePct,
      globalMcapChange24hPct: btcFeeds.globalMcapChange24hPct,
      ibitChangePct: ibit?.isAvailable ? ibit.changePercent : undefined,
      ibit5dChangePct: ibit?.isAvailable ? ibit.change5dPercent : undefined,
      qqqChangePct: qqq?.isAvailable ? qqq.changePercent : undefined,
      dxyPrice: dxy.isAvailable !== false && dxy.price > 0 ? dxy.price : undefined,
      dxyChangePct: dxy.isAvailable !== false ? dxy.changePercent : undefined,
      us10yPrice: us10y.isAvailable !== false && us10y.price > 0 ? us10y.price : undefined,
      us10yChangePct: us10y.isAvailable !== false ? us10y.changePercent : undefined,
      us02yPrice: us02y?.isAvailable !== false && us02y && us02y.price > 0 ? us02y.price : undefined,
      vixPrice: vix?.isAvailable ? vix.price : undefined,
      cftcBtcPercentile: cotBtc?.isAvailable ? cotBtc.netPercentile1y : undefined,
      cftcBtcReportDate: cotBtc?.isAvailable ? cotBtc.reportDate : undefined,
      fedWatchDominant: cmeFedWatch.isAvailable ? cmeFedWatch.dominantOutcome : undefined,
      fedWatchCutPct: cmeFedWatch.isAvailable ? cmeFedWatch.cutProbability : undefined,
      activeDriversCount: drivers.length,
    },
  };
}

export function loadLocalCachedFundamentalBtcSnapshotSync(): FundamentalBtcSnapshot | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(FUNDAMENTAL_BTC_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.instrument === 'BTCUSD' &&
      typeof parsed.bullishProbability === 'number' &&
      parsed.horizons &&
      parsed.narrative &&
      parsed.heatmap
    ) {
      return parsed as FundamentalBtcSnapshot;
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveFundamentalBtcSnapshotToLocal(snapshot: FundamentalBtcSnapshot): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(FUNDAMENTAL_BTC_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
}

export function loadActiveFundamentalInstrumentSync(): FundamentalInstrument {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'XAUUSD';
  }
  try {
    const raw = window.localStorage.getItem(FUNDAMENTAL_ACTIVE_INSTRUMENT_STORAGE_KEY);
    return raw === 'BTCUSD' ? 'BTCUSD' : 'XAUUSD';
  } catch {
    return 'XAUUSD';
  }
}

export function saveActiveFundamentalInstrument(inst: FundamentalInstrument): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(FUNDAMENTAL_ACTIVE_INSTRUMENT_STORAGE_KEY, inst);
  } catch {
    // ignore
  }
}
