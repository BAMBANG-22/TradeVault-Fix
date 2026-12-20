/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BarRange,
  DataProvider,
  OHLCV,
  ProviderInfo,
  SymbolDescriptor,
  SymbolInfo,
} from '@luxalgo/vela';
import {
  buildBackendAuthHeaders,
  getApiEndpointCandidates,
  isNativeAndroidOrIos,
  isNewsCycleOfflineMode,
  nativeHttpGetText,
} from './apiConfig';
import {
  getRetentionMsForTimeframe,
  getTimeframeDurationMs,
  mergeVelaHistoryBars,
  readVelaHistoryBars,
} from './velaCandleHistoryDb';

export type VelaFeedSourceKind = 'binance' | 'twelvedata' | 'cache' | 'indexeddb' | 'unavailable';
export type VelaFeedPreference = 'twelvedata' | 'binance';

export interface VelaFeedStatus {
  source: VelaFeedSourceKind;
  ticker: string;
  timeframe: string;
  barCount: number;
  updatedAt: number;
  note?: string;
}

interface TradeVaultVelaSymbolMeta {
  ticker: string;
  description: string;
  type: 'commodity' | 'crypto' | 'forex';
  tradeVaultSymbol: string;
  binanceSymbol: string | null;
  twelveDataSymbol: string | null;
  decimals: number;
  is24x7: boolean;
}

export const TRADEVAULT_VELA_SYMBOLS: readonly TradeVaultVelaSymbolMeta[] = [
  {
    ticker: 'XAUUSD',
    description: 'Gold / US Dollar (Twelve Data Spot / PAXG Fallback)',
    type: 'commodity',
    tradeVaultSymbol: 'OANDA:XAUUSD',
    binanceSymbol: 'PAXGUSDT',
    twelveDataSymbol: 'XAU/USD',
    decimals: 2,
    is24x7: false,
  },
  {
    ticker: 'XAGUSD',
    description: 'Silver / US Dollar (Twelve Data Spot)',
    type: 'commodity',
    tradeVaultSymbol: 'OANDA:XAGUSD',
    binanceSymbol: null,
    twelveDataSymbol: 'XAG/USD',
    decimals: 3,
    is24x7: false,
  },
  {
    ticker: 'EURUSD',
    description: 'Euro / US Dollar (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:EURUSD',
    binanceSymbol: 'EURUSDT',
    twelveDataSymbol: 'EUR/USD',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'GBPUSD',
    description: 'British Pound / US Dollar (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:GBPUSD',
    binanceSymbol: 'GBPUSDT',
    twelveDataSymbol: 'GBP/USD',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'USDJPY',
    description: 'US Dollar / Japanese Yen (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:USDJPY',
    binanceSymbol: null,
    twelveDataSymbol: 'USD/JPY',
    decimals: 3,
    is24x7: false,
  },
  {
    ticker: 'GBPJPY',
    description: 'British Pound / Japanese Yen (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:GBPJPY',
    binanceSymbol: null,
    twelveDataSymbol: 'GBP/JPY',
    decimals: 3,
    is24x7: false,
  },
  {
    ticker: 'EURJPY',
    description: 'Euro / Japanese Yen (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:EURJPY',
    binanceSymbol: null,
    twelveDataSymbol: 'EUR/JPY',
    decimals: 3,
    is24x7: false,
  },
  {
    ticker: 'AUDUSD',
    description: 'Australian Dollar / US Dollar (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:AUDUSD',
    binanceSymbol: 'AUDUSDT',
    twelveDataSymbol: 'AUD/USD',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'USDCAD',
    description: 'US Dollar / Canadian Dollar (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:USDCAD',
    binanceSymbol: null,
    twelveDataSymbol: 'USD/CAD',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'USDCHF',
    description: 'US Dollar / Swiss Franc (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:USDCHF',
    binanceSymbol: null,
    twelveDataSymbol: 'USD/CHF',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'EURGBP',
    description: 'Euro / British Pound (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'OANDA:EURGBP',
    binanceSymbol: null,
    twelveDataSymbol: 'EUR/GBP',
    decimals: 5,
    is24x7: false,
  },
  {
    ticker: 'BTCUSD',
    description: 'Bitcoin / US Dollar (Binance / Twelve Data)',
    type: 'crypto',
    tradeVaultSymbol: 'BINANCE:BTCUSDT',
    binanceSymbol: 'BTCUSDT',
    twelveDataSymbol: 'BTC/USD',
    decimals: 2,
    is24x7: true,
  },
  {
    ticker: 'ETHUSD',
    description: 'Ethereum / US Dollar (Binance / Twelve Data)',
    type: 'crypto',
    tradeVaultSymbol: 'BINANCE:ETHUSDT',
    binanceSymbol: 'ETHUSDT',
    twelveDataSymbol: 'ETH/USD',
    decimals: 2,
    is24x7: true,
  },
  {
    ticker: 'SOLUSD',
    description: 'Solana / US Dollar (Binance / Twelve Data)',
    type: 'crypto',
    tradeVaultSymbol: 'BINANCE:SOLUSDT',
    binanceSymbol: 'SOLUSDT',
    twelveDataSymbol: 'SOL/USD',
    decimals: 2,
    is24x7: true,
  },
  {
    ticker: 'USDIDR',
    description: 'US Dollar / Indonesian Rupiah (Twelve Data Spot)',
    type: 'forex',
    tradeVaultSymbol: 'FX_IDC:USDIDR',
    binanceSymbol: null,
    twelveDataSymbol: 'USD/IDR',
    decimals: 0,
    is24x7: false,
  },
];

const SUPPORTED_VELA_TIMEFRAMES = ['1', '3', '5', '15', '30', '60', '240', '1D'] as const;

const TWELVE_DATA_KEY_STORAGE = 'tradevault_twelve_data_api_key_v1';
const CANDLE_CACHE_PREFIX = 'tradevault_candle_cache_v5_';
const MEMORY_CACHE_TTL_MS = 45_000;
const M5_TWO_WEEK_MIN_SPAN_MS = 17.5 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface MemoryBarsEntry {
  bars: OHLCV[];
  source: 'binance' | 'twelvedata';
  savedAt: number;
  note?: string;
}

function hasAdequateTwoWeekArchive(
  archive: readonly OHLCV[],
  velaTf: string,
  is24x7: boolean,
  nowMs: number = Date.now()
): boolean {
  if (archive.length === 0) return false;
  const oldest = archive[0].time;
  const newest = archive[archive.length - 1].time;
  const spanMs = newest - oldest;

  if (velaTf === '5') {
    const minBars = is24x7 ? 4200 : 3800;
    const isFreshTail = nowMs - newest <= 3 * DAY_MS;
    return archive.length >= minBars && spanMs >= M5_TWO_WEEK_MIN_SPAN_MS && isFreshTail;
  }

  return archive.length >= 2400 && spanMs >= M5_TWO_WEEK_MIN_SPAN_MS;
}

/**
 * Checks whether the locally archived candle series is already completely up-to-date
 * so chart loads/TF switches/weekends can serve 100% from offline IndexedDB with ZERO API calls.
 */
function isArchiveTailFresh(
  archive: readonly OHLCV[],
  velaTf: string,
  is24x7: boolean,
  nowMs: number = Date.now()
): boolean {
  if (archive.length === 0) return false;
  const newest = archive[archive.length - 1].time;
  const barMs = getTimeframeDurationMs(velaTf);
  if (!is24x7 && isWeekendBar(nowMs, false)) {
    // Market is closed for the weekend; if we already have Friday's close, zero API calls needed.
    return nowMs - newest <= 78 * 3600_000;
  }
  const currentBucket = Math.floor(nowMs / barMs);
  const newestBucket = Math.floor(newest / barMs);
  return newestBucket >= currentBucket && nowMs - newest < barMs;
}

/**
 * Computes the minimal number of tail bars needed to bridge the gap from the offline archive
 * up to the current live bar, avoiding redundant 350-1000 bar downloads on every refresh.
 */
function computeDeltaFetchLimit(
  archive: readonly OHLCV[],
  velaTf: string,
  nowMs: number,
  minBars: number = 50,
  maxBars: number = 1000
): number {
  if (archive.length === 0) return maxBars;
  const newest = archive[archive.length - 1].time;
  const barMs = getTimeframeDurationMs(velaTf);
  const missingBars = Math.ceil(Math.max(0, nowMs - newest) / Math.max(60_000, barMs));
  return Math.min(Math.max(missingBars + 15, minBars), maxBars);
}

function isDocumentHiddenSafe(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

function getTwelveDataKey(): string {
  const envKey =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_TWELVE_DATA_API_KEY) ||
    'cb5797ff73ff4ab79260ef8202a66739';
  if (typeof window === 'undefined') return String(envKey || '');
  try {
    const stored = window.localStorage.getItem(TWELVE_DATA_KEY_STORAGE);
    if (stored && stored.trim().length > 5) return stored.trim();
  } catch {
    // ignore storage errors
  }
  return String(envKey || '');
}

function normalizeVelaTimeframe(raw: string): {
  velaTf: string;
  binanceInterval: string;
  twelveDataInterval: string;
  cacheInterval: string;
} {
  const upper = String(raw || '60').trim().toUpperCase();
  if (upper === '1' || upper === '1M') {
    return { velaTf: '1', binanceInterval: '1m', twelveDataInterval: '1min', cacheInterval: '1' };
  }
  if (upper === '3' || upper === '3M') {
    return { velaTf: '3', binanceInterval: '3m', twelveDataInterval: '5min', cacheInterval: '3' };
  }
  if (upper === '5' || upper === '5M') {
    return { velaTf: '5', binanceInterval: '5m', twelveDataInterval: '5min', cacheInterval: '5' };
  }
  if (upper === '15' || upper === '15M') {
    return { velaTf: '15', binanceInterval: '15m', twelveDataInterval: '15min', cacheInterval: '15' };
  }
  if (upper === '30' || upper === '30M') {
    return { velaTf: '30', binanceInterval: '30m', twelveDataInterval: '30min', cacheInterval: '30' };
  }
  if (upper === '60' || upper === '1H') {
    return { velaTf: '60', binanceInterval: '1h', twelveDataInterval: '1h', cacheInterval: '60' };
  }
  if (upper === '240' || upper === '4H') {
    return { velaTf: '240', binanceInterval: '4h', twelveDataInterval: '4h', cacheInterval: '240' };
  }
  if (upper === '1D' || upper === 'D') {
    return { velaTf: '1D', binanceInterval: '1d', twelveDataInterval: '1day', cacheInterval: 'D' };
  }
  if (upper === '1W' || upper === 'W') {
    return { velaTf: '1W', binanceInterval: '1w', twelveDataInterval: '1week', cacheInterval: 'W' };
  }
  return { velaTf: '60', binanceInterval: '1h', twelveDataInterval: '1h', cacheInterval: '60' };
}

export function mapTradeVaultSymbolToVela(rawSymbol: string): string {
  const cleaned = String(rawSymbol || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '');
  if (cleaned === 'BTCUSDT' || cleaned === 'BTCUSD') return 'tradevault:BTCUSD';
  if (cleaned === 'ETHUSDT' || cleaned === 'ETHUSD') return 'tradevault:ETHUSD';
  if (cleaned === 'SOLUSDT' || cleaned === 'SOLUSD') return 'tradevault:SOLUSD';
  if (cleaned === 'EURUSD' || cleaned === 'EURUSDT') return 'tradevault:EURUSD';
  if (cleaned === 'GBPUSD' || cleaned === 'GBPUSDT') return 'tradevault:GBPUSD';
  if (cleaned === 'USDIDR') return 'tradevault:USDIDR';
  if (cleaned === 'XAUUSD' || cleaned === 'PAXGUSDT') return 'tradevault:XAUUSD';
  return `tradevault:${cleaned || 'XAUUSD'}`;
}

export function mapTradeVaultIntervalToVela(rawInterval: string): string {
  return normalizeVelaTimeframe(rawInterval).velaTf;
}

function findSymbolMeta(ticker: string): TradeVaultVelaSymbolMeta {
  const clean = String(ticker || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '')
    .replace('/', '');

  const exact = TRADEVAULT_VELA_SYMBOLS.find(
    (item) =>
      item.ticker === clean ||
      item.binanceSymbol === clean ||
      item.tradeVaultSymbol.toUpperCase().endsWith(`:${clean}`)
  );
  if (exact) return exact;

  const isCrypto =
    clean.includes('BTC') ||
    clean.includes('ETH') ||
    clean.includes('SOL') ||
    clean.includes('XRP') ||
    clean.includes('BNB') ||
    clean.includes('DOGE') ||
    clean.includes('ADA') ||
    clean.endsWith('USDT');

  const baseTicker = clean.endsWith('USDT') ? clean.slice(0, -4) : clean.endsWith('USD') && clean.length > 3 ? clean.slice(0, -3) : '';
  const inferredTwelve =
    clean.length === 6
      ? `${clean.slice(0, 3)}/${clean.slice(3)}`
      : isCrypto && baseTicker
        ? `${baseTicker}/USD`
        : clean;

  const decimals =
    clean.includes('IDR')
      ? 0
      : clean.includes('JPY') || clean.includes('XAG')
        ? 3
        : isCrypto || clean.includes('XAU') || clean.includes('US30') || clean.includes('NAS100') || clean.includes('SPX')
          ? 2
          : 5;

  return {
    ticker: clean || 'XAUUSD',
    description: `${clean || 'XAUUSD'} Market`,
    type: isCrypto ? 'crypto' : 'forex',
    tradeVaultSymbol: isCrypto ? `BINANCE:${baseTicker || clean}USDT` : `OANDA:${clean || 'XAUUSD'}`,
    binanceSymbol: clean.endsWith('USDT') ? clean : isCrypto && baseTicker ? `${baseTicker}USDT` : null,
    twelveDataSymbol: inferredTwelve || null,
    decimals,
    is24x7: isCrypto,
  };
}

function isWeekendBar(timeMs: number, is24x7: boolean): boolean {
  if (is24x7) return false;
  const d = new Date(timeMs);
  const utcDay = d.getUTCDay();
  const utcHour = d.getUTCHours();
  if (utcDay === 6 || utcDay === 0) return true;
  if (utcDay === 5 && utcHour >= 22) return true;
  return false;
}

function sanitizeVelaBars(bars: OHLCV[], is24x7: boolean, range?: BarRange): OHLCV[] {
  const filtered: OHLCV[] = [];
  for (const bar of bars) {
    if (
      !bar ||
      !Number.isFinite(bar.time) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close)
    ) {
      continue;
    }
    if (bar.open === bar.high && bar.high === bar.low && bar.low === bar.close) {
      continue;
    }
    if (isWeekendBar(bar.time, is24x7)) {
      continue;
    }
    if (range?.from !== undefined && Number.isFinite(range.from) && bar.time < range.from) {
      continue;
    }
    if (range?.to !== undefined && Number.isFinite(range.to) && bar.time > range.to) {
      continue;
    }
    filtered.push(bar);
  }

  filtered.sort((a, b) => a.time - b.time);

  const deduped: OHLCV[] = [];
  let lastTime = -1;
  for (const bar of filtered) {
    if (bar.time !== lastTime) {
      deduped.push(bar);
      lastTime = bar.time;
    } else if (deduped.length > 0) {
      deduped[deduped.length - 1] = bar;
    }
  }

  if (range?.limit && range.limit > 0 && deduped.length > range.limit) {
    return deduped.slice(-range.limit);
  }

  return deduped;
}

async function fetchJsonNativeSafe<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const proxyCandidates = getApiEndpointCandidates('/api/proxy').map(
    (base) => `${base}?url=${encodeURIComponent(url)}`
  );

  // 1. Native Android/iOS APK: direct CapacitorHttp first (zero CORS), then /api/proxy fallback
  //    (bypasses ISP DNS blocks on api.binance.com or flaky mobile carrier routes).
  if (isNativeAndroidOrIos()) {
    const directText = await nativeHttpGetText(url, timeoutMs, 'application/json, */*');
    if (directText) {
      try {
        return JSON.parse(directText) as T;
      } catch {
        // fall through to proxy candidates
      }
    }

    for (const proxyUrl of proxyCandidates) {
      const proxyText = await nativeHttpGetText(proxyUrl, timeoutMs, 'application/json, */*');
      if (!proxyText) continue;
      try {
        return JSON.parse(proxyText) as T;
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  // 2. Web browser: try direct fetch first, then backend /api/proxy fallback
  const tryWebFetch = async (target: string, headers?: Record<string, string>): Promise<T | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(target, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json', ...(headers || {}) },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const directJson = await tryWebFetch(url);
  if (directJson !== null) return directJson;

  for (const proxyUrl of proxyCandidates) {
    const proxyJson = await tryWebFetch(proxyUrl, buildBackendAuthHeaders(proxyUrl));
    if (proxyJson !== null) return proxyJson;
  }

  return null;
}

function buildLocalStorageCandleCacheKey(
  meta: TradeVaultVelaSymbolMeta,
  cacheInterval: string,
  feed: VelaFeedPreference = 'twelvedata'
): string {
  const sym = meta.tradeVaultSymbol.toUpperCase();
  if (feed === 'binance') {
    return `${CANDLE_CACHE_PREFIX}BINANCE_${sym}_${cacheInterval}`;
  }
  // Keep Spot/TwelveData on the canonical OANDA:* key so other TradeVault consumers read spot gold quotes
  return `${CANDLE_CACHE_PREFIX}${sym}_${cacheInterval}`;
}

function readTradeVaultCandleCache(
  meta: TradeVaultVelaSymbolMeta,
  cacheInterval: string,
  feed: VelaFeedPreference = 'twelvedata'
): OHLCV[] {
  if (typeof window === 'undefined') return [];
  try {
    const cacheKey = buildLocalStorageCandleCacheKey(meta, cacheInterval, feed);
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    const bars: OHLCV[] = [];
    for (const row of parsed) {
      const tSec = Number(row?.time);
      const o = Number(row?.open);
      const h = Number(row?.high);
      const l = Number(row?.low);
      const c = Number(row?.close);
      if (
        !Number.isFinite(tSec) ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c)
      ) {
        continue;
      }
      // TradeVault cache stores UTCTimestamp in seconds; Vela requires epoch milliseconds.
      const timeMs = tSec > 1e12 ? Math.floor(tSec) : Math.floor(tSec * 1000);
      bars.push({ time: timeMs, open: o, high: h, low: l, close: c });
    }
    return bars;
  } catch {
    return [];
  }
}

function writeTradeVaultCandleCache(
  meta: TradeVaultVelaSymbolMeta,
  cacheInterval: string,
  bars: OHLCV[],
  feed: VelaFeedPreference = 'twelvedata'
): void {
  if (typeof window === 'undefined' || bars.length === 0) return;
  try {
    const cacheKey = buildLocalStorageCandleCacheKey(meta, cacheInterval, feed);
    const slice = bars.slice(-1000).map((b) => ({
      time: Math.floor(b.time / 1000),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }));
    window.localStorage.setItem(cacheKey, JSON.stringify(slice));
  } catch {
    // ignore quota errors
  }
}

export function getCachedLatestXauUsdQuoteSync(): {
  price: number;
  open: number;
  high: number;
  low: number;
  barTimeMs: number;
  timeframe: string;
} | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return null;
  const meta = findSymbolMeta('XAUUSD');
  const intervals = ['15', '5', '60', '1'];
  let best: {
    price: number;
    open: number;
    high: number;
    low: number;
    barTimeMs: number;
    timeframe: string;
  } | null = null;

  for (const tf of intervals) {
    const tdBars = readTradeVaultCandleCache(meta, tf, 'twelvedata');
    const bars = tdBars.length > 0 ? tdBars : readTradeVaultCandleCache(meta, tf, 'binance');
    if (bars.length === 0) continue;
    const last = bars[bars.length - 1];
    if (!best || last.time > best.barTimeMs) {
      best = {
        price: Number(last.close.toFixed(2)),
        open: Number(last.open.toFixed(2)),
        high: Number(last.high.toFixed(2)),
        low: Number(last.low.toFixed(2)),
        barTimeMs: last.time,
        timeframe: tf,
      };
    }
  }
  return best;
}

export class TradeVaultVelaProvider implements DataProvider {
  private readonly onStatus?: (status: VelaFeedStatus) => void;
  private readonly preferredFeed: VelaFeedPreference;
  private readonly memoryCache = new Map<string, MemoryBarsEntry>();
  private readonly liveTailCache = new Map<string, MemoryBarsEntry>();
  private readonly inflightGets = new Map<string, Promise<OHLCV[]>>();
  private readonly bgSyncAt = new Map<string, number>();
  private twelveDataCooldownUntilMs = 0;
  private replayActive = false;

  constructor(opts?: {
    preferredFeed?: VelaFeedPreference;
    onStatus?: (status: VelaFeedStatus) => void;
  }) {
    this.preferredFeed = opts?.preferredFeed ?? 'twelvedata';
    this.onStatus = opts?.onStatus;
  }

  /**
   * When Replay is active, pause all live API polling and serve exclusively from the
   * offline IndexedDB candle archive so Replay runs smoothly with zero token spend.
   */
  setReplayActive(active: boolean): void {
    this.replayActive = Boolean(active);
  }

  info(): ProviderInfo {
    return {
      name: 'tradevault',
      displayName:
        this.preferredFeed === 'twelvedata'
          ? 'TradeVault (Twelve Data)'
          : 'TradeVault (Binance)',
      supportedTimeframes: [...SUPPORTED_VELA_TIMEFRAMES],
      capabilities: {
        enumerate: true,
        stream: false,
        symbolInfo: true,
      },
    };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    return TRADEVAULT_VELA_SYMBOLS.map((item) => ({
      ticker: item.ticker,
      description: item.description,
      type: item.type,
    }));
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const meta = findSymbolMeta(ticker);
    return {
      ticker: meta.ticker,
      timezone: 'Etc/UTC',
      session: meta.is24x7 ? '24x7' : undefined,
      ohlc: true,
      volume: Boolean(meta.binanceSymbol),
      mintick: meta.decimals > 0 ? Number((1 / Math.pow(10, meta.decimals)).toFixed(meta.decimals)) : 1,
      timeframes: {
        finest: '1',
        default: '60',
        list: [...SUPPORTED_VELA_TIMEFRAMES],
      },
    };
  }

  private async fetchFromTwelveData(
    meta: TradeVaultVelaSymbolMeta,
    tf: ReturnType<typeof normalizeVelaTimeframe>,
    limit: number,
    range: BarRange
  ): Promise<{ bars: OHLCV[]; errorNote?: string }> {
    if (!meta.twelveDataSymbol) return { bars: [] };
    const apiKey = getTwelveDataKey();
    if (apiKey.length <= 5) return { bars: [], errorNote: 'TwelveData API key kosong' };

    const targetCleanBars = Math.min(Math.max(limit, 50), 5000);
    const requestTimeoutMs = targetCleanBars >= 1500 ? 14_000 : 9_000;
    const sanitizeRange: BarRange = {
      to: range?.to,
      limit: targetCleanBars,
    };

    const fetchSinglePage = async (
      outputSize: number,
      endMs?: number
    ): Promise<{ rawMapped: OHLCV[]; errorNote?: string }> => {
      const qs = new URLSearchParams({
        symbol: meta.twelveDataSymbol!,
        interval: tf.twelveDataInterval,
        outputsize: String(Math.min(Math.max(outputSize, 50), 5000)),
        timezone: 'UTC',
        apikey: apiKey,
      });
      if (endMs !== undefined && Number.isFinite(endMs)) {
        const dt = new Date(endMs).toISOString().replace('T', ' ').slice(0, 19);
        qs.set('end_date', dt);
      }

      const twelveUrl = `https://api.twelvedata.com/time_series?${qs.toString()}`;
      const data = await fetchJsonNativeSafe<any>(twelveUrl, requestTimeoutMs);
      if (!data) {
        return { rawMapped: [], errorNote: 'TwelveData timeout / offline' };
      }
      if (data.status === 'error') {
        const msg = String(data.message || 'TwelveData limit/error');
        const isRateLimit = data.code === 429 || /credit|limit|minute/i.test(msg);
        if (isRateLimit) {
          this.twelveDataCooldownUntilMs = Date.now() + 65_000;
        }
        return {
          rawMapped: [],
          errorNote: isRateLimit ? 'Kuota TwelveData penuh — fallback aktif' : msg.slice(0, 80),
        };
      }
      if (data.status === 'ok' && Array.isArray(data.values) && data.values.length > 0) {
        const mapped: OHLCV[] = data.values
          .slice()
          .reverse()
          .map((row: any) => {
            const rawDt = String(row.datetime || '');
            const iso = rawDt.includes(' ')
              ? `${rawDt.replace(' ', 'T')}Z`
              : rawDt.length === 10
                ? `${rawDt}T00:00:00Z`
                : rawDt;
            const timeMs = new Date(iso).getTime();
            const vol = row.volume !== undefined ? parseFloat(row.volume) : NaN;
            return {
              time: timeMs,
              open: Number(parseFloat(row.open).toFixed(meta.decimals)),
              high: Number(parseFloat(row.high).toFixed(meta.decimals)),
              low: Number(parseFloat(row.low).toFixed(meta.decimals)),
              close: Number(parseFloat(row.close).toFixed(meta.decimals)),
              volume: Number.isFinite(vol) ? vol : undefined,
            };
          });
        return { rawMapped: mapped };
      }
      return { rawMapped: [] };
    };

    const page1 = await fetchSinglePage(targetCleanBars, range?.to);
    if (page1.rawMapped.length === 0) {
      return { bars: [], errorNote: page1.errorNote };
    }

    // Never pass Vela's persisted small `range.limit` / `range.from` into sanitization here,
    // otherwise freshly downloaded 5,000-bar histories get truncated before being saved to IndexedDB.
    let combinedClean = sanitizeVelaBars(page1.rawMapped, meta.is24x7, sanitizeRange);

    // TwelveData returns 288 bars/day including Sat/Sun (~35% weekend bars on XAUUSD/Forex).
    // For deep initial hydration (>= 3,000 bars), fetch 1 backward compensation page so non-24x7
    // charts get a full ~5,000 clean bars (3+ weeks incl. EMA200/M15 warmup) just like Binance.
    const shouldFetchWeekendCompensationPage =
      !meta.is24x7 &&
      targetCleanBars >= 3000 &&
      page1.rawMapped.length >= 4500 &&
      combinedClean.length < Math.min(targetCleanBars, 4400) &&
      Date.now() >= this.twelveDataCooldownUntilMs;

    if (shouldFetchWeekendCompensationPage) {
      const barStepMs = getTimeframeDurationMs(tf.velaTf);
      const earliestRawMs = page1.rawMapped[0]?.time;
      if (Number.isFinite(earliestRawMs)) {
        const deficit = Math.max(1500, targetCleanBars - combinedClean.length);
        const page2Size = Math.min(4000, Math.ceil(deficit * 1.65));
        const page2 = await fetchSinglePage(page2Size, earliestRawMs - barStepMs);
        if (page2.rawMapped.length > 0) {
          combinedClean = sanitizeVelaBars(
            [...page2.rawMapped, ...page1.rawMapped],
            meta.is24x7,
            sanitizeRange
          );
        }
      }
    }

    return { bars: combinedClean };
  }

  private async fetchFromBinance(
    meta: TradeVaultVelaSymbolMeta,
    tf: ReturnType<typeof normalizeVelaTimeframe>,
    limit: number,
    range: BarRange
  ): Promise<OHLCV[]> {
    if (!meta.binanceSymbol) return [];
    const targetCleanBars = Math.min(Math.max(limit, 50), 5000);
    const maxPages = Math.min(
      9,
      Math.max(2, Math.ceil((targetCleanBars * (meta.is24x7 ? 1.05 : 1.75)) / 1000))
    );

    const collected: OHLCV[] = [];
    let cursorTo: number | undefined =
      range?.to !== undefined && Number.isFinite(range.to) ? Math.floor(range.to) : undefined;
    // Only honor range.from as an early-stop boundary on smaller range queries;
    // deep initial hydrations (>= 3000) must collect the full 2-3+ week window into IndexedDB.
    const honorRangeFrom = targetCleanBars < 3000;
    const minFrom =
      honorRangeFrom && range?.from !== undefined && Number.isFinite(range.from)
        ? Math.floor(range.from)
        : undefined;
    const pageRange: BarRange = {
      from: minFrom,
      to: range?.to,
    };

    for (let page = 0; page < maxPages; page++) {
      const qs = new URLSearchParams({
        symbol: meta.binanceSymbol,
        interval: tf.binanceInterval,
        limit: '1000',
      });
      if (cursorTo !== undefined) {
        qs.set('endTime', String(cursorTo));
      }
      if (minFrom !== undefined && page === 0 && maxPages === 1) {
        qs.set('startTime', String(minFrom));
      }

      const endpoints = [
        `https://data-api.binance.vision/api/v3/klines?${qs.toString()}`,
        `https://api.binance.com/api/v3/klines?${qs.toString()}`,
      ];

      let raw: any[] | null = null;
      for (const url of endpoints) {
        const res = await fetchJsonNativeSafe<any[]>(url, 8000);
        if (Array.isArray(res) && res.length > 0) {
          raw = res;
          break;
        }
      }
      if (!raw || raw.length === 0) break;

      const earliestRawMs = Math.floor(Number(raw[0]?.[0]));
      const mapped: OHLCV[] = raw.map((row: any[]) => ({
        time: Math.floor(Number(row[0])),
        open: Number(parseFloat(row[1]).toFixed(meta.decimals)),
        high: Number(parseFloat(row[2]).toFixed(meta.decimals)),
        low: Number(parseFloat(row[3]).toFixed(meta.decimals)),
        close: Number(parseFloat(row[4]).toFixed(meta.decimals)),
        volume: Number.isFinite(parseFloat(row[5])) ? parseFloat(row[5]) : undefined,
      }));
      const sanitizedPage = sanitizeVelaBars(mapped, meta.is24x7, pageRange);
      if (sanitizedPage.length > 0) {
        collected.push(...sanitizedPage);
      }

      const cleanCount = sanitizeVelaBars(collected, meta.is24x7, pageRange).length;
      if (cleanCount >= targetCleanBars) break;
      if (raw.length < 1000) break;
      if (!Number.isFinite(earliestRawMs)) break;
      if (minFrom !== undefined && earliestRawMs <= minFrom) break;
      if (cursorTo !== undefined && earliestRawMs - 1 >= cursorTo) break;
      cursorTo = earliestRawMs - 1;
    }

    return sanitizeVelaBars(collected, meta.is24x7, {
      ...pageRange,
      limit: targetCleanBars,
    });
  }

  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const meta = findSymbolMeta(ticker);
    const tf = normalizeVelaTimeframe(timeframe);
    const requestedLimit = Number(range?.limit) || 600;
    const isHistoricalBackfill = range?.to !== undefined && Number.isFinite(range.to);
    const isRangeFromOnly =
      !isHistoricalBackfill && range?.from !== undefined && Number.isFinite(range.from);
    const isLivePoll =
      !isHistoricalBackfill &&
      !isRangeFromOnly &&
      range?.limit !== undefined &&
      requestedLimit > 0 &&
      requestedLimit <= 10;

    const isInitLoad = !isLivePoll && !isHistoricalBackfill && !isRangeFromOnly;
    const flightKey = isInitLoad
      ? `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}|init`
      : `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}|${isLivePoll ? 'poll' : isHistoricalBackfill ? `to:${range.to}` : `from:${range.from}`}|${requestedLimit}`;
    const existingFlight = this.inflightGets.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const job = this.getBarsInner(meta, tf, requestedLimit, range, {
      isHistoricalBackfill,
      isRangeFromOnly,
      isLivePoll,
    }).finally(() => {
      this.inflightGets.delete(flightKey);
    });
    this.inflightGets.set(flightKey, job);
    return job;
  }

  private async getBarsInner(
    meta: TradeVaultVelaSymbolMeta,
    tf: ReturnType<typeof normalizeVelaTimeframe>,
    requestedLimit: number,
    range: BarRange,
    flags: { isHistoricalBackfill: boolean; isRangeFromOnly: boolean; isLivePoll: boolean }
  ): Promise<OHLCV[]> {
    const { isHistoricalBackfill, isRangeFromOnly, isLivePoll } = flags;
    const apiLimit = Math.min(Math.max(requestedLimit, 50), 5000);
    const deepTargetBars = tf.velaTf === '5' ? 5000 : 4500;
    const desiredInitialBars = Math.min(Math.max(requestedLimit, deepTargetBars), 5000);

    // Load locally archived 6-month IndexedDB history strictly for the active feed
    const readNowMs = Date.now();
    const idbStoredAll = await readVelaHistoryBars(
      meta.ticker,
      tf.velaTf,
      readNowMs,
      this.preferredFeed
    );
    const legacyCacheAll =
      idbStoredAll.length > 0
        ? []
        : readTradeVaultCandleCache(meta, tf.cacheInterval, this.preferredFeed);
    const localArchive = idbStoredAll.length > 0 ? idbStoredAll : legacyCacheAll;

    // Strictly respect Offline Mode & offline device state — never hang on network timeouts
    const isOffline =
      isNewsCycleOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (isOffline) {
      const cachedOffline = sanitizeVelaBars(localArchive, meta.is24x7, range);
      if (cachedOffline.length > 0) {
        if (!isLivePoll) {
          this.onStatus?.({
            source: idbStoredAll.length > 0 ? 'indexeddb' : 'cache',
            ticker: meta.ticker,
            timeframe: tf.velaTf,
            barCount: cachedOffline.length,
            updatedAt: Date.now(),
            note: isNewsCycleOfflineMode()
              ? 'Mode Offline aktif — membaca arsip 6 bulan lokal'
              : 'Perangkat offline — membaca arsip lokal',
          });
        }
        return cachedOffline;
      }
      if (!isLivePoll) {
        this.onStatus?.({
          source: 'unavailable',
          ticker: meta.ticker,
          timeframe: tf.velaTf,
          barCount: 0,
          updatedAt: Date.now(),
          note: 'Mode Offline aktif & belum ada arsip candle lokal untuk pair ini',
        });
      }
      return [];
    }

    // Fast path for Vela 3s live polling (`limit: 2`):
    // - Zero API calls during Replay, weekend market close, or hidden/backgrounded APK/tab.
    // - Mid-candle: throttle TwelveData to 60s & Binance to 15s to conserve API tokens.
    // - Candle close: immediately refresh 4s after a new candle opens so live M5 setups auto-create instantly!
    const tailKey = `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}`;
    const pollNowMs = Date.now();
    if (isLivePoll && localArchive.length > 0) {
      const tailHit = this.liveTailCache.get(tailKey);
      const cachedTailBars = (tailHit?.bars?.length ? tailHit.bars : localArchive).slice(
        -Math.max(requestedLimit, 2)
      );

      if (this.replayActive || isDocumentHiddenSafe() || (!meta.is24x7 && isWeekendBar(pollNowMs, false))) {
        return cachedTailBars;
      }

      const barMs = getTimeframeDurationMs(tf.velaTf);
      const candleJustClosed = tailHit
        ? Math.floor(pollNowMs / barMs) > Math.floor(tailHit.savedAt / barMs) &&
          pollNowMs % barMs >= 4_000
        : false;
      const pollTtlMs = tailHit?.source === 'binance' ? 15_000 : 60_000;

      if (tailHit && !candleJustClosed && pollNowMs - tailHit.savedAt < pollTtlMs) {
        return cachedTailBars;
      }
    }

    // Cache-first for backward scroll (pan left): only trust feed-isolated IndexedDB archive
    // so short legacy localStorage caches never short-circuit deep historical backfills.
    if (isHistoricalBackfill && idbStoredAll.length > 0) {
      const sliceFromLocal = sanitizeVelaBars(idbStoredAll, meta.is24x7, {
        ...range,
        limit: Math.min(requestedLimit, 5000),
      });
      const earliestLocal = idbStoredAll[0].time;
      const requestedEnd = range.to as number;
      const barStepMs = getTimeframeDurationMs(tf.velaTf);
      const retentionCutoff = Date.now() - getRetentionMsForTimeframe(tf.velaTf);
      const localCoversWindow =
        sliceFromLocal.length >= Math.min(requestedLimit, 250) ||
        (sliceFromLocal.length > 0 && earliestLocal <= retentionCutoff + barStepMs * 4) ||
        (requestedEnd > earliestLocal && sliceFromLocal.length >= 60);

      if (localCoversWindow) {
        this.onStatus?.({
          source: 'indexeddb',
          ticker: meta.ticker,
          timeframe: tf.velaTf,
          barCount: idbStoredAll.length,
          updatedAt: Date.now(),
          note: 'Histori lokal 6 bulan aktif (hemat kuota API)',
        });
        return sliceFromLocal;
      }
    }

    // Short in-memory cache prevents burning Twelve Data 8 req/min free quota on redundant refreshes
    const isInitLoad = !isLivePoll && !isHistoricalBackfill && !isRangeFromOnly;
    const memKey = isInitLoad
      ? `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}|init`
      : `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}|${range?.from ?? ''}|${range?.to ?? ''}|${isLivePoll ? 'poll' : apiLimit}`;
    const memHit = this.memoryCache.get(memKey);
    if (memHit && Date.now() - memHit.savedAt < MEMORY_CACHE_TTL_MS) {
      if (!isLivePoll) {
        this.onStatus?.({
          source: memHit.source,
          ticker: meta.ticker,
          timeframe: tf.velaTf,
          barCount: memHit.bars.length,
          updatedAt: memHit.savedAt,
          note: memHit.note,
        });
      }
      return memHit.bars;
    }

    const nowMs = Date.now();
    const archiveCoversTwoWeeks = hasAdequateTwoWeekArchive(localArchive, tf.velaTf, meta.is24x7, nowMs);

    // Offline-first zero-token path: if feed-isolated IndexedDB ALREADY covers 2+ weeks AND
    // is either currently in Replay OR already contains the live/weekend closing bar,
    // serve 100% locally with ZERO API calls!
    if (
      !isLivePoll &&
      !isHistoricalBackfill &&
      idbStoredAll.length > 0 &&
      archiveCoversTwoWeeks &&
      (this.replayActive || isArchiveTailFresh(idbStoredAll, tf.velaTf, meta.is24x7, nowMs))
    ) {
      const offlineOutput = sanitizeVelaBars(idbStoredAll, meta.is24x7, {
        from: range?.from,
        to: range?.to,
      });
      if (offlineOutput.length > 0) {
        this.liveTailCache.set(tailKey, {
          bars: idbStoredAll.slice(-30),
          source: this.preferredFeed,
          savedAt: nowMs,
        });
        this.memoryCache.set(memKey, {
          bars: offlineOutput,
          source: this.preferredFeed,
          savedAt: nowMs,
          note: this.replayActive
            ? 'Mode Replay offline — arsip lokal aktif'
            : 'Arsip offline terkini aktif (hemat kuota API)',
        });
        this.onStatus?.({
          source: 'indexeddb',
          ticker: meta.ticker,
          timeframe: tf.velaTf,
          barCount: offlineOutput.length,
          updatedAt: nowMs,
          note: this.replayActive
            ? 'Mode Replay offline — arsip lokal aktif'
            : 'Arsip offline terkini aktif (hemat kuota API)',
        });
        return offlineOutput;
      }
    }

    const twelveDataInCooldown = nowMs < this.twelveDataCooldownUntilMs;

    // Order live feeds according to user preference (respecting TwelveData 429 cooldown)
    const order: Array<'twelvedata' | 'binance'> =
      this.preferredFeed === 'twelvedata'
        ? twelveDataInCooldown
          ? ['binance', 'twelvedata']
          : ['twelvedata', 'binance']
        : ['binance', 'twelvedata'];

    let fallbackNote: string | undefined = twelveDataInCooldown
      ? 'Cooldown kuota TwelveData — menggunakan fallback'
      : undefined;

    for (const providerKind of order) {
      if (providerKind === 'twelvedata') {
        if (twelveDataInCooldown && isLivePoll) continue;

        // Only trust the 2-week coverage shortcut when evaluating the active feed's own archive.
        const tdArchiveCoversTwoWeeks =
          this.preferredFeed === 'twelvedata' ? archiveCoversTwoWeeks : false;

        // Only fetch the minimal missing delta when archive ALREADY spans 2+ full weeks cleanly.
        // Otherwise always hydrate full 5,000 bars so 2-week history + EMA200 warmup is never cut short.
        const tdDeltaLimit = computeDeltaFetchLimit(localArchive, tf.velaTf, nowMs, 50, 600);
        const smartTdLimit =
          isLivePoll && tdArchiveCoversTwoWeeks
            ? 50
            : !isHistoricalBackfill && !isRangeFromOnly && tdArchiveCoversTwoWeeks
              ? tdDeltaLimit
              : isRangeFromOnly && tdArchiveCoversTwoWeeks
                ? Math.min(Math.max(tdDeltaLimit, 120), 1000)
                : !isHistoricalBackfill
                  ? desiredInitialBars
                  : Math.min(Math.max(apiLimit, 1500), 5000);

        const td = await this.fetchFromTwelveData(
          meta,
          tf,
          smartTdLimit,
          isLivePoll ? {} : range
        );
        if (td.bars.length > 0) {
          const mergedFull = await mergeVelaHistoryBars(
            meta.ticker,
            tf.velaTf,
            td.bars,
            'twelvedata'
          );
          const fullOrTail = mergedFull.length > 0 ? mergedFull : td.bars;
          if (!isHistoricalBackfill) {
            writeTradeVaultCandleCache(meta, tf.cacheInterval, fullOrTail, 'twelvedata');
          }

          this.liveTailCache.set(tailKey, {
            bars: fullOrTail.slice(-30),
            source: 'twelvedata',
            savedAt: Date.now(),
          });

          if (isLivePoll && localArchive.length > 0) {
            return fullOrTail.slice(-Math.max(requestedLimit, 2));
          }

          const outputBars = isHistoricalBackfill
            ? td.bars
            : sanitizeVelaBars(fullOrTail, meta.is24x7, {
                from: range?.from,
                to: range?.to,
              });

          const now = Date.now();
          this.memoryCache.set(memKey, {
            bars: outputBars,
            source: 'twelvedata',
            savedAt: now,
            note: fallbackNote,
          });
          this.onStatus?.({
            source: 'twelvedata',
            ticker: meta.ticker,
            timeframe: tf.velaTf,
            barCount: outputBars.length,
            updatedAt: now,
            note: fallbackNote,
          });
          return outputBars;
        }
        if (td.errorNote) {
          fallbackNote = td.errorNote;
        }
      } else {
        const binanceArchiveCoversTwoWeeks =
          this.preferredFeed === 'binance' ? archiveCoversTwoWeeks : false;

        const binDeltaLimit = computeDeltaFetchLimit(localArchive, tf.velaTf, nowMs, 50, 1000);
        const smartBinanceLimit =
          isLivePoll && binanceArchiveCoversTwoWeeks
            ? 30
            : !isHistoricalBackfill && !isRangeFromOnly && binanceArchiveCoversTwoWeeks
              ? binDeltaLimit
              : isRangeFromOnly && binanceArchiveCoversTwoWeeks
                ? Math.min(Math.max(binDeltaLimit, 120), 1000)
                : !isHistoricalBackfill
                  ? desiredInitialBars
                  : Math.min(Math.max(requestedLimit, 1500), 5000);
        const binBars = await this.fetchFromBinance(
          meta,
          tf,
          smartBinanceLimit,
          isLivePoll ? {} : range
        );
        if (binBars.length > 0) {
          const mergedFull = await mergeVelaHistoryBars(
            meta.ticker,
            tf.velaTf,
            binBars,
            'binance'
          );
          const fullOrTail = mergedFull.length > 0 ? mergedFull : binBars;
          if (!isHistoricalBackfill) {
            writeTradeVaultCandleCache(meta, tf.cacheInterval, fullOrTail, 'binance');
          }

          this.liveTailCache.set(tailKey, {
            bars: fullOrTail.slice(-30),
            source: 'binance',
            savedAt: Date.now(),
          });

          if (isLivePoll && localArchive.length > 0) {
            return fullOrTail.slice(-Math.max(requestedLimit, 2));
          }

          const outputBars = isHistoricalBackfill
            ? binBars
            : sanitizeVelaBars(fullOrTail, meta.is24x7, {
                from: range?.from,
                to: range?.to,
              });

          const now = Date.now();
          this.memoryCache.set(memKey, {
            bars: outputBars,
            source: 'binance',
            savedAt: now,
            note: fallbackNote,
          });
          this.onStatus?.({
            source: 'binance',
            ticker: meta.ticker,
            timeframe: tf.velaTf,
            barCount: outputBars.length,
            updatedAt: now,
            note: fallbackNote,
          });
          return outputBars;
        }
      }
    }

    // Honest offline/rate-limit archive fallback (6-month IndexedDB or legacy localStorage)
    const cached = sanitizeVelaBars(localArchive, meta.is24x7, range);
    if (cached.length > 0) {
      if (!isLivePoll) {
        this.onStatus?.({
          source: idbStoredAll.length > 0 ? 'indexeddb' : 'cache',
          ticker: meta.ticker,
          timeframe: tf.velaTf,
          barCount: cached.length,
          updatedAt: Date.now(),
          note: fallbackNote,
        });
      }
      return cached;
    }

    // Honest unavailable state — never fabricate fake candles silently
    if (!isLivePoll) {
      this.onStatus?.({
        source: 'unavailable',
        ticker: meta.ticker,
        timeframe: tf.velaTf,
        barCount: 0,
        updatedAt: Date.now(),
        note: fallbackNote || 'Feed offline & cache belum tersedia',
      });
    }
    return [];
  }

  /**
   * Keeps M5 (or any secondary TF) 2-week+ history continuously hydrated & updated in IndexedDB
   * even when the user switches the visible chart to M15 / 1H / 4H / 1D.
   */
  async ensureTimeframeHistoryHydrated(
    ticker: string,
    timeframe: string = '5',
    forceTailRefresh: boolean = false
  ): Promise<OHLCV[]> {
    const meta = findSymbolMeta(ticker);
    const tf = normalizeVelaTimeframe(timeframe);
    const nowMs = Date.now();
    const existing = await readVelaHistoryBars(meta.ticker, tf.velaTf, nowMs, this.preferredFeed);

    const isOffline =
      isNewsCycleOfflineMode() || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (
      isOffline ||
      this.replayActive ||
      isDocumentHiddenSafe() ||
      (!meta.is24x7 && isWeekendBar(nowMs, false) && existing.length > 0)
    ) {
      return sanitizeVelaBars(existing, meta.is24x7);
    }

    const bgKey = `${this.preferredFeed}|${meta.ticker}|${tf.velaTf}`;
    const lastSyncAt = this.bgSyncAt.get(bgKey) ?? 0;
    const adequate = hasAdequateTwoWeekArchive(existing, tf.velaTf, meta.is24x7, nowMs);
    const barDurationMs = getTimeframeDurationMs(tf.velaTf);
    const newestTime = existing.length > 0 ? existing[existing.length - 1].time : 0;
    const tailStale = existing.length === 0 || nowMs - newestTime >= barDurationMs;
    const candleBoundaryCrossed =
      lastSyncAt > 0 &&
      Math.floor(nowMs / barDurationMs) > Math.floor(lastSyncAt / barDurationMs) &&
      nowMs % barDurationMs >= 4_000;

    if (adequate && !tailStale && !forceTailRefresh) {
      return sanitizeVelaBars(existing, meta.is24x7);
    }
    if (adequate && !candleBoundaryCrossed && nowMs - lastSyncAt < 60_000) {
      return sanitizeVelaBars(existing, meta.is24x7);
    }

    this.bgSyncAt.set(bgKey, nowMs);
    const fetchLimit = adequate
      ? computeDeltaFetchLimit(existing, tf.velaTf, nowMs, 50, 400)
      : 5000;
    const twelveDataInCooldown = nowMs < this.twelveDataCooldownUntilMs;
    const order: Array<'twelvedata' | 'binance'> =
      this.preferredFeed === 'twelvedata'
        ? twelveDataInCooldown
          ? ['binance', 'twelvedata']
          : ['twelvedata', 'binance']
        : ['binance', 'twelvedata'];

    for (const kind of order) {
      const kindFetchLimit = kind === this.preferredFeed ? fetchLimit : 5000;
      if (kind === 'twelvedata') {
        const res = await this.fetchFromTwelveData(meta, tf, kindFetchLimit, {});
        if (res.bars.length > 0) {
          const merged = await mergeVelaHistoryBars(
            meta.ticker,
            tf.velaTf,
            res.bars,
            'twelvedata',
            nowMs
          );
          const clean = sanitizeVelaBars(merged.length > 0 ? merged : res.bars, meta.is24x7);
          writeTradeVaultCandleCache(meta, tf.cacheInterval, clean, 'twelvedata');
          return clean;
        }
      } else {
        const bars = await this.fetchFromBinance(meta, tf, kindFetchLimit, {});
        if (bars.length > 0) {
          const merged = await mergeVelaHistoryBars(
            meta.ticker,
            tf.velaTf,
            bars,
            'binance',
            nowMs
          );
          const clean = sanitizeVelaBars(merged.length > 0 ? merged : bars, meta.is24x7);
          writeTradeVaultCandleCache(meta, tf.cacheInterval, clean, 'binance');
          return clean;
        }
      }
    }

    return sanitizeVelaBars(existing, meta.is24x7);
  }

  /**
   * Public helper used by the 6-month historical downloader so it reuses the exact same
   * Twelve Data / Binance fetchers, symbol metadata, and weekend sanitization.
   */
  async fetchRawChunkForArchive(
    ticker: string,
    timeframe: string,
    endTimeMs?: number,
    strictFeed: boolean = false
  ): Promise<{ bars: OHLCV[]; source: 'twelvedata' | 'binance' | null; errorNote?: string }> {
    const meta = findSymbolMeta(ticker);
    const tf = normalizeVelaTimeframe(timeframe);
    const range: BarRange = endTimeMs !== undefined ? { to: endTimeMs } : {};

    const supportsPreferred =
      this.preferredFeed === 'binance'
        ? Boolean(meta.binanceSymbol)
        : Boolean(meta.twelveDataSymbol);

    const order: Array<'twelvedata' | 'binance'> =
      strictFeed && supportsPreferred
        ? [this.preferredFeed]
        : this.preferredFeed === 'twelvedata'
          ? ['twelvedata', 'binance']
          : ['binance', 'twelvedata'];

    let lastError: string | undefined;
    for (const kind of order) {
      if (kind === 'twelvedata') {
        const res = await this.fetchFromTwelveData(meta, tf, 5000, range);
        if (res.bars.length > 0) {
          return { bars: res.bars, source: 'twelvedata' };
        }
        if (res.errorNote) lastError = res.errorNote;
      } else {
        const bars = await this.fetchFromBinance(meta, tf, 1000, range);
        if (bars.length > 0) {
          return { bars, source: 'binance' };
        }
      }
    }
    return { bars: [], source: null, errorNote: lastError };
  }
}

export interface SixMonthSyncProgress {
  ticker: string;
  currentTimeframe: string;
  completedTimeframes: number;
  totalTimeframes: number;
  chunksFetched: number;
  totalBarsStored: number;
  coverageDays: number;
  statusMessage: string;
  done: boolean;
  rateLimited?: boolean;
  aborted?: boolean;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Downloads up to 6 months (180 days; 30 days for 1M/3M) of historical candles into IndexedDB.
 * Uses 5,000-bar Twelve Data chunks with safe rate-limit pacing and skips already-archived spans.
 */
export async function syncSixMonthHistoryForVela(params: {
  ticker: string;
  timeframes: string[];
  preferredFeed?: VelaFeedPreference;
  signal?: AbortSignal;
  onProgress?: (progress: SixMonthSyncProgress) => void;
}): Promise<SixMonthSyncProgress> {
  const { ticker, timeframes, preferredFeed = 'twelvedata', signal, onProgress } = params;
  const provider = new TradeVaultVelaProvider({ preferredFeed });
  const nowMs = Date.now();
  const cleanTicker = String(ticker || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '');

  const meta = findSymbolMeta(cleanTicker);
  const targetArchiveFeed: VelaFeedPreference =
    preferredFeed === 'binance' && !meta.binanceSymbol && meta.twelveDataSymbol
      ? 'twelvedata'
      : preferredFeed === 'twelvedata' && !meta.twelveDataSymbol && meta.binanceSymbol
        ? 'binance'
        : preferredFeed;

  let chunksFetched = 0;
  let lastBarsStored = 0;
  let lastCoverageDays = 0;

  for (let tfIdx = 0; tfIdx < timeframes.length; tfIdx++) {
    const rawTf = timeframes[tfIdx];
    const tf = normalizeVelaTimeframe(rawTf);
    const retentionMs = getRetentionMsForTimeframe(tf.velaTf);
    const targetOldestMs = nowMs - retentionMs;
    const barMs = getTimeframeDurationMs(tf.velaTf);

    let existing = await readVelaHistoryBars(cleanTicker, tf.velaTf, nowMs, targetArchiveFeed);
    lastBarsStored = existing.length;
    lastCoverageDays =
      existing.length > 1
        ? Math.round((existing[existing.length - 1].time - existing[0].time) / (24 * 3600_000))
        : 0;

    // 1. Always refresh latest tail first if stale (> 3 bars behind now)
    const latestExistingMs = existing.length > 0 ? existing[existing.length - 1].time : 0;
    const needsLatestTail = existing.length === 0 || nowMs - latestExistingMs > barMs * 3;

    // Max chunk iterations safety guard per timeframe
    const maxChunksForTf =
      tf.velaTf === '5' ? 10 : tf.velaTf === '15' ? 5 : tf.velaTf === '1' ? 8 : 3;

    let cursorEndMs: number | undefined = needsLatestTail
      ? undefined
      : existing[0].time - barMs;

    for (let step = 0; step < maxChunksForTf; step++) {
      if (signal?.aborted) {
        const abortedRes: SixMonthSyncProgress = {
          ticker: cleanTicker,
          currentTimeframe: tf.velaTf,
          completedTimeframes: tfIdx,
          totalTimeframes: timeframes.length,
          chunksFetched,
          totalBarsStored: lastBarsStored,
          coverageDays: lastCoverageDays,
          statusMessage: 'Sync dibatalkan',
          done: true,
          aborted: true,
        };
        onProgress?.(abortedRes);
        return abortedRes;
      }

      // Stop if we already have coverage back to targetOldestMs (within 2 days tolerance for weekends)
      if (
        !needsLatestTail &&
        existing.length > 0 &&
        existing[0].time <= targetOldestMs + 2 * 24 * 3600_000
      ) {
        break;
      }
      if (
        step > 0 &&
        existing.length > 0 &&
        existing[0].time <= targetOldestMs + 2 * 24 * 3600_000
      ) {
        break;
      }

      onProgress?.({
        ticker: cleanTicker,
        currentTimeframe: tf.velaTf,
        completedTimeframes: tfIdx,
        totalTimeframes: timeframes.length,
        chunksFetched,
        totalBarsStored: lastBarsStored,
        coverageDays: lastCoverageDays,
        statusMessage: `Mengunduh ${cleanTicker} TF ${tf.velaTf} (bagian ${step + 1})...`,
        done: false,
      });

      const res = await provider.fetchRawChunkForArchive(cleanTicker, tf.velaTf, cursorEndMs, true);

      if (res.bars.length === 0 || !res.source) {
        const isLimit = Boolean(res.errorNote && /kuota|limit|429/i.test(res.errorNote));
        if (isLimit) {
          const limitedRes: SixMonthSyncProgress = {
            ticker: cleanTicker,
            currentTimeframe: tf.velaTf,
            completedTimeframes: tfIdx,
            totalTimeframes: timeframes.length,
            chunksFetched,
            totalBarsStored: lastBarsStored,
            coverageDays: lastCoverageDays,
            statusMessage:
              res.errorNote || 'Kuota API sementara penuh — data yang sudah terunduh aman tersimpan.',
            done: true,
            rateLimited: true,
          };
          onProgress?.(limitedRes);
          return limitedRes;
        }
        break;
      }

      chunksFetched += 1;
      const prevOldest = existing.length > 0 ? existing[0].time : Number.POSITIVE_INFINITY;
      existing = await mergeVelaHistoryBars(cleanTicker, tf.velaTf, res.bars, res.source, nowMs);
      lastBarsStored = existing.length;
      lastCoverageDays =
        existing.length > 1
          ? Math.round((existing[existing.length - 1].time - existing[0].time) / (24 * 3600_000))
          : 0;

      const newOldest = existing.length > 0 ? existing[0].time : prevOldest;
      if (newOldest <= targetOldestMs + 2 * 24 * 3600_000) {
        break;
      }
      // If backward step made no progress, stop looping
      if (cursorEndMs !== undefined && newOldest >= prevOldest) {
        break;
      }

      cursorEndMs = newOldest - barMs;

      // Safe pacing between Twelve Data calls to respect 8 req/min free tier cleanly
      const waitMs = res.source === 'twelvedata' ? 2200 : 350;
      const ok = await sleepAbortable(waitMs, signal);
      if (!ok) {
        const abortedRes: SixMonthSyncProgress = {
          ticker: cleanTicker,
          currentTimeframe: tf.velaTf,
          completedTimeframes: tfIdx,
          totalTimeframes: timeframes.length,
          chunksFetched,
          totalBarsStored: lastBarsStored,
          coverageDays: lastCoverageDays,
          statusMessage: 'Sync dibatalkan (data terunduh tetap tersimpan)',
          done: true,
          aborted: true,
        };
        onProgress?.(abortedRes);
        return abortedRes;
      }
    }
  }

  const finalRes: SixMonthSyncProgress = {
    ticker: cleanTicker,
    currentTimeframe: timeframes[timeframes.length - 1] || '15',
    completedTimeframes: timeframes.length,
    totalTimeframes: timeframes.length,
    chunksFetched,
    totalBarsStored: lastBarsStored,
    coverageDays: lastCoverageDays,
    statusMessage: `Arsip siap · ${lastBarsStored.toLocaleString()} bar (${lastCoverageDays} hari)`,
    done: true,
  };
  onProgress?.(finalRes);
  return finalRes;
}

