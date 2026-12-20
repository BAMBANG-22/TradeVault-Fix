/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * IndexedDB-backed 6-month rolling historical candle store for Vela Chart.
 * - Stores packed OHLCV tuples ([timeMs, open, high, low, close, volume?]) to minimize disk footprint.
 * - Auto-merges incoming slices (forward live updates & backward pan/sync chunks) without duplicates.
 * - Auto-prunes bars older than 180 days (6 months) for 5M..1W, and 30 days for 1M/3M.
 * - Gracefully degrades to an in-memory Map when IndexedDB is unavailable (Node tests / restricted storage).
 */

import type { OHLCV } from '@luxalgo/vela';

export const VELA_HISTORY_DB_NAME = 'TradeVaultVelaHistoryDB';
export const VELA_HISTORY_DB_VERSION = 1;
const STORE_NAME = 'candle_series';

export const SIX_MONTH_RETENTION_DAYS = 180;
export const FINE_TF_RETENTION_DAYS = 30; // 1m / 3m capped at 30 days (~30k bars max)

const DAY_MS = 24 * 60 * 60 * 1000;

export type PackedBar = [number, number, number, number, number] | [number, number, number, number, number, number];

export type VelaHistoryFeed = 'twelvedata' | 'binance';

export interface VelaHistoryRecord {
  key: string; // `${FEED}|${ticker}|${velaTf}`
  feed?: VelaHistoryFeed;
  ticker: string;
  timeframe: string;
  source: string;
  updatedAt: number;
  firstBarTime: number;
  lastBarTime: number;
  barCount: number;
  bars: PackedBar[];
}

export interface VelaHistorySummary {
  key: string;
  feed: VelaHistoryFeed;
  ticker: string;
  timeframe: string;
  source: string;
  updatedAt: number;
  firstBarTime: number;
  lastBarTime: number;
  barCount: number;
  coverageDays: number;
  retentionDays: number;
  approxKb: number;
}

export const VELA_HISTORY_UPDATED_EVENT = 'tradevault:vela-history-updated';

const memoryFallbackStore = new Map<string, VelaHistoryRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

export function normalizeVelaHistoryFeed(feed?: string): VelaHistoryFeed {
  const cleaned = String(feed || '').trim().toLowerCase();
  return cleaned === 'binance' ? 'binance' : 'twelvedata';
}

function buildLegacyUnscopedKey(ticker: string, timeframe: string): string {
  const cleanTicker = String(ticker || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '');
  const cleanTf = String(timeframe || '60').trim().toUpperCase();
  return `${cleanTicker}|${cleanTf}`;
}

export function buildHistoryKey(
  ticker: string,
  timeframe: string,
  feed: VelaHistoryFeed = 'twelvedata'
): string {
  const cleanFeed = normalizeVelaHistoryFeed(feed).toUpperCase();
  const cleanTicker = String(ticker || 'XAUUSD')
    .trim()
    .toUpperCase()
    .replace(/^.*:/, '');
  const cleanTf = String(timeframe || '60').trim().toUpperCase();
  return `${cleanFeed}|${cleanTicker}|${cleanTf}`;
}

export function getRetentionDaysForTimeframe(timeframe: string): number {
  const tf = String(timeframe || '60').trim().toUpperCase();
  if (tf === '1' || tf === '1M' || tf === '3' || tf === '3M') {
    return FINE_TF_RETENTION_DAYS;
  }
  return SIX_MONTH_RETENTION_DAYS;
}

export function getRetentionMsForTimeframe(timeframe: string): number {
  return getRetentionDaysForTimeframe(timeframe) * DAY_MS;
}

export function getTimeframeDurationMs(timeframe: string): number {
  const tf = String(timeframe || '60').trim().toUpperCase();
  if (tf === '1' || tf === '1M') return 60_000;
  if (tf === '3' || tf === '3M') return 3 * 60_000;
  if (tf === '5' || tf === '5M') return 5 * 60_000;
  if (tf === '15' || tf === '15M') return 15 * 60_000;
  if (tf === '30' || tf === '30M') return 30 * 60_000;
  if (tf === '60' || tf === '1H') return 60 * 60_000;
  if (tf === '240' || tf === '4H') return 4 * 60 * 60_000;
  if (tf === '1D' || tf === 'D') return DAY_MS;
  if (tf === '1W' || tf === 'W') return 7 * DAY_MS;
  return 60 * 60_000;
}

function packBars(bars: OHLCV[]): PackedBar[] {
  const out: PackedBar[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.volume !== undefined && Number.isFinite(b.volume)) {
      out[i] = [b.time, b.open, b.high, b.low, b.close, b.volume];
    } else {
      out[i] = [b.time, b.open, b.high, b.low, b.close];
    }
  }
  return out;
}

function unpackBars(packed: PackedBar[] | undefined): OHLCV[] {
  if (!Array.isArray(packed) || packed.length === 0) return [];
  const out: OHLCV[] = [];
  for (let i = 0; i < packed.length; i++) {
    const row = packed[i];
    if (!Array.isArray(row) || row.length < 5) continue;
    const time = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    const vol = row.length >= 6 ? Number(row[5]) : NaN;
    out.push(
      Number.isFinite(vol)
        ? { time, open, high, low, close, volume: vol }
        : { time, open, high, low, close }
    );
  }
  return out;
}

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(VELA_HISTORY_DB_NAME, VELA_HISTORY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function readRecordRaw(key: string): Promise<VelaHistoryRecord | null> {
  return openHistoryDb().then((db) => {
    if (!db) {
      return memoryFallbackStore.get(key) ?? null;
    }
    return new Promise<VelaHistoryRecord | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          resolve((req.result as VelaHistoryRecord | undefined) ?? null);
        };
        req.onerror = () => resolve(memoryFallbackStore.get(key) ?? null);
      } catch {
        resolve(memoryFallbackStore.get(key) ?? null);
      }
    });
  });
}

function writeRecordRaw(record: VelaHistoryRecord): Promise<void> {
  memoryFallbackStore.set(record.key, record);
  return openHistoryDb().then((db) => {
    if (!db) return;
    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

function deleteRecordRaw(key: string): Promise<void> {
  memoryFallbackStore.delete(key);
  return openHistoryDb().then((db) => {
    if (!db) return;
    return new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

function dispatchHistoryUpdated(
  ticker: string,
  timeframe: string,
  feed?: VelaHistoryFeed | 'ALL'
): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(VELA_HISTORY_UPDATED_EVENT, {
        detail: { ticker, timeframe, feed: feed ?? 'ALL', updatedAt: Date.now() },
      })
    );
  } catch {
    // ignore
  }
}

/**
 * Pure deterministic merge + dedupe + rolling retention prune helper.
 * Exported so unit tests can verify exact 6-month pruning & merge invariants.
 */
export function mergeAndPruneOhlcvBars(
  existing: readonly OHLCV[],
  incoming: readonly OHLCV[],
  timeframe: string,
  nowMs: number = Date.now()
): OHLCV[] {
  const retentionMs = getRetentionMsForTimeframe(timeframe);
  const cutoffMs = nowMs - retentionMs;

  const byTime = new Map<number, OHLCV>();

  for (let i = 0; i < existing.length; i++) {
    const b = existing[i];
    if (!b || !Number.isFinite(b.time) || b.time < cutoffMs) continue;
    byTime.set(b.time, b);
  }

  for (let i = 0; i < incoming.length; i++) {
    const b = incoming[i];
    if (
      !b ||
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.time < cutoffMs
    ) {
      continue;
    }
    byTime.set(b.time, b);
  }

  const merged = Array.from(byTime.values());
  merged.sort((a, b) => a.time - b.time);

  // Hard ceiling safety cap per timeframe to keep rendering fast on mobile WebView
  const tf = String(timeframe || '60').trim().toUpperCase();
  const maxBars = tf === '1' || tf === '1M' ? 35_000 : tf === '5' || tf === '5M' ? 42_000 : 24_000;
  if (merged.length > maxBars) {
    return merged.slice(-maxBars);
  }
  return merged;
}

export async function readVelaHistoryBars(
  ticker: string,
  timeframe: string,
  nowMs: number = Date.now(),
  feed: VelaHistoryFeed = 'twelvedata'
): Promise<OHLCV[]> {
  const key = buildHistoryKey(ticker, timeframe, feed);
  const rec = await readRecordRaw(key);
  if (!rec || !Array.isArray(rec.bars) || rec.bars.length === 0) return [];
  const retentionMs = getRetentionMsForTimeframe(timeframe);
  const cutoffMs = nowMs - retentionMs;
  const unpacked = unpackBars(rec.bars);
  return unpacked.filter((b) => b.time >= cutoffMs);
}

export async function mergeVelaHistoryBars(
  ticker: string,
  timeframe: string,
  incoming: readonly OHLCV[],
  source: string,
  nowMs: number = Date.now()
): Promise<OHLCV[]> {
  const cleanFeed = normalizeVelaHistoryFeed(source);
  const key = buildHistoryKey(ticker, timeframe, cleanFeed);
  const existingRec = await readRecordRaw(key);
  const existingBars = existingRec ? unpackBars(existingRec.bars) : [];
  const merged = mergeAndPruneOhlcvBars(existingBars, incoming, timeframe, nowMs);

  if (merged.length === 0) return [];

  const parts = key.split('|');
  const cleanTicker = parts[1] || String(ticker || 'XAUUSD').trim().toUpperCase().replace(/^.*:/, '');
  const cleanTf = parts[2] || String(timeframe || '60').trim().toUpperCase();

  const record: VelaHistoryRecord = {
    key,
    feed: cleanFeed,
    ticker: cleanTicker,
    timeframe: cleanTf,
    source: cleanFeed,
    updatedAt: nowMs,
    firstBarTime: merged[0].time,
    lastBarTime: merged[merged.length - 1].time,
    barCount: merged.length,
    bars: packBars(merged),
  };

  await writeRecordRaw(record);
  dispatchHistoryUpdated(cleanTicker, cleanTf, cleanFeed);
  return merged;
}

function recordToSummary(rec: VelaHistoryRecord): VelaHistorySummary {
  const retentionDays = getRetentionDaysForTimeframe(rec.timeframe);
  const spanMs = Math.max(0, rec.lastBarTime - rec.firstBarTime);
  const coverageDays = Math.min(retentionDays, Math.max(0, Math.round(spanMs / DAY_MS)));
  // Approximate packed memory/disk size (~48 bytes per tuple serialized)
  const approxKb = Math.max(1, Math.round((rec.barCount * 48) / 1024));
  const resolvedFeed = normalizeVelaHistoryFeed(rec.feed || rec.source);
  return {
    key: rec.key,
    feed: resolvedFeed,
    ticker: rec.ticker,
    timeframe: rec.timeframe,
    source: rec.source,
    updatedAt: rec.updatedAt,
    firstBarTime: rec.firstBarTime,
    lastBarTime: rec.lastBarTime,
    barCount: rec.barCount,
    coverageDays,
    retentionDays,
    approxKb,
  };
}

export async function getVelaHistorySummary(
  ticker: string,
  timeframe: string,
  feed: VelaHistoryFeed = 'twelvedata'
): Promise<VelaHistorySummary | null> {
  const key = buildHistoryKey(ticker, timeframe, feed);
  const rec = await readRecordRaw(key);
  if (!rec || rec.barCount === 0) return null;
  return recordToSummary(rec);
}

export async function listAllVelaHistorySummaries(
  tickerFilter?: string,
  feedFilter?: VelaHistoryFeed
): Promise<VelaHistorySummary[]> {
  const cleanFilter = tickerFilter
    ? String(tickerFilter).trim().toUpperCase().replace(/^.*:/, '')
    : null;
  const cleanFeedFilter = feedFilter ? normalizeVelaHistoryFeed(feedFilter) : null;

  const db = await openHistoryDb();
  let records: VelaHistoryRecord[] = [];

  if (!db) {
    records = Array.from(memoryFallbackStore.values());
  } else {
    records = await new Promise<VelaHistoryRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as VelaHistoryRecord[]) || []);
        req.onerror = () => resolve(Array.from(memoryFallbackStore.values()));
      } catch {
        resolve(Array.from(memoryFallbackStore.values()));
      }
    });
  }

  return records
    .filter((r) => {
      if (!r || r.barCount <= 0) return false;
      if (cleanFilter && r.ticker !== cleanFilter) return false;
      if (cleanFeedFilter) {
        const recFeed = normalizeVelaHistoryFeed(r.feed || r.source);
        if (recFeed !== cleanFeedFilter) return false;
      }
      return true;
    })
    .map(recordToSummary)
    .sort((a, b) => a.key.localeCompare(b.key));
}

export async function clearVelaHistory(
  ticker?: string,
  timeframe?: string,
  feed?: VelaHistoryFeed
): Promise<void> {
  if (ticker && timeframe) {
    if (feed) {
      const key = buildHistoryKey(ticker, timeframe, feed);
      await deleteRecordRaw(key);
      // Also clean up any legacy pre-isolation record so stale mixed bars don't remain on disk
      await deleteRecordRaw(buildLegacyUnscopedKey(ticker, timeframe));
      dispatchHistoryUpdated(ticker, timeframe, normalizeVelaHistoryFeed(feed));
      return;
    }
    await deleteRecordRaw(buildHistoryKey(ticker, timeframe, 'twelvedata'));
    await deleteRecordRaw(buildHistoryKey(ticker, timeframe, 'binance'));
    await deleteRecordRaw(buildLegacyUnscopedKey(ticker, timeframe));
    dispatchHistoryUpdated(ticker, timeframe, 'ALL');
    return;
  }

  const all = await listAllVelaHistorySummaries(ticker, feed);
  for (const item of all) {
    await deleteRecordRaw(item.key);
  }
  dispatchHistoryUpdated(ticker || 'ALL', timeframe || 'ALL', feed ?? 'ALL');
}
