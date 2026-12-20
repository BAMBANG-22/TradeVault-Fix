import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  MacroCalendarEvent,
  IntermarketAssetPulse,
  VixRiskPulse,
  GoldPositioningPulse,
  BreakingNewsHeadline,
  CmeFedWatchState,
  MacroNewsSnapshot,
  RssFeedHealthStatus,
  RssFeedSourceStatus,
  XAUUSD_MACRO_MASTER_PLAYBOOK_SYSTEM_INSTRUCTION,
  parseMacroNumeric,
  classifyFomcPillar,
  isInverseUsdIndicator,
  isRelevantUsdMacroEvent,
  isPrimaryHighImpactEvent,
  isFedSpeechEvent,
  getSupportingContextEvents,
  evaluateSingleEventForGold,
  filterAndScoreBreakingHeadlines,
  createUnavailableFedWatchState,
  evaluateCmeFedWatchScoring,
  computeImpliedFedWatchFromMarketQuotes,
  getUpcomingFomcMeetingInfo,
  getUsEasternTimezoneInfo,
  usEasternWallTimeToUtcIso,
  normalizeUsCalendarTimestampToUtcIso,
  isFedWatchMeetingStale,
  computeDeterministicMacroSnapshot,
  computeDualHorizonAnalysis,
  buildSynchronizedExecutionTactic,
  isSnapshotFresh,
  mapRawTradingViewEventsToCalendarEvents,
  ExtendedMarketAssetPulse,
  CftcCotGoldState,
  ExternalG10ChinaEvent,
  FundamentalExtendedFeeds,
  FundamentalGoldSnapshot,
  extractExternalG10AndChinaCalendarEvents,
  computeFundamentalGoldSnapshot,
  buildGoogleNewsRssQueryForMissingActual,
  parseGoogleNewsRssItemsFromXml,
  extractVerifiedActualFromWireHeadlines,
  normalizeCanonicalMacroTitleKey,
  computeLeadingIndicatorChain,
  parseFredLatestCsvValues,
  deriveUs02yFromZtAndDgs2,
  deriveUs02yIntradayYieldBarsFromZt,
  computeIntradaySpikeReversalFromBars,
  buildRbobGasolinePulseFromBars,
  computeCreditSpreadPulse,
  computeRealYieldProxyPulse,
  RbobGasolinePulse,
  CreditSpreadPulse,
  RealYieldProxyPulse,
  FredMacroStructuralPulse,
  OfficialFedBlsDigest,
  IntradayOhlcBar,
  parseCftcCotSeriesRows,
  buildFredMacroStructuralBundle,
  parseOfficialFeedEntries,
  buildOfficialFedBlsDigest,
  extractOfficialFedBlsHeadlines,
} from './src/utils/macroNewsEngine';
import {
  BtcLiveFeedsPayload,
  FundamentalBtcSnapshot,
  computeFundamentalBtcSnapshot,
} from './src/utils/btcFundamentalEngine';
import { isMarketDay } from './src/utils/date';
import {
  resolveAgentDeskEnvKeys,
  runAgentDeskOrchestration,
  runSpecialistNewsDraft,
  runEndSessionMemoryDistillation,
  runAiQaDiagnostics,
} from './src/server/agentDeskOrchestrator';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

// Middleware for parsing large JSON / base64 payloads & CORS for standalone mobile APK
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Cache-Control, Pragma');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Lightweight memory-bounded sliding-window rate limiter to protect AI & proxy quotas
const API_RATE_LIMIT_WINDOW_MS = 60_000;
const API_RATE_LIMIT_MAX_BUCKETS = 2000;
const apiRateLimitBuckets = new Map<string, number[]>();

const AI_RATE_LIMITED_PATHS = new Set([
  '/agent-desk/chat',
  '/agent-desk/end-session',
  '/agent-desk/qa-diagnose',
  '/macro-news/analyze',
  '/macro-news/fundamental',
  '/macro-news/fundamental-btc',
  '/extract-trade-screenshot',
  '/extract-mt5-history',
]);

function getClientRateLimitIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim().slice(0, 64);
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function evaluateApiRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs = API_RATE_LIMIT_WINDOW_MS
): { allowed: boolean; retryAfterSec: number; remaining: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  if (apiRateLimitBuckets.size >= API_RATE_LIMIT_MAX_BUCKETS) {
    for (const [k, stamps] of apiRateLimitBuckets.entries()) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) apiRateLimitBuckets.delete(k);
      else apiRateLimitBuckets.set(k, fresh);
    }
  }
  const existing = (apiRateLimitBuckets.get(bucketKey) || []).filter((t) => t > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    apiRateLimitBuckets.set(bucketKey, existing);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }
  existing.push(now);
  apiRateLimitBuckets.set(bucketKey, existing);
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, maxRequests - existing.length) };
}

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS' || req.path === '/health') {
    next();
    return;
  }
  const clientIp = getClientRateLimitIp(req);
  const isAiPath = AI_RATE_LIMITED_PATHS.has(req.path);
  const tier = isAiPath ? 'ai' : 'feeds';
  const maxReqs = isAiPath ? 30 : 120;
  const verdict = evaluateApiRateLimit(`${tier}:${clientIp}`, maxReqs, API_RATE_LIMIT_WINDOW_MS);
  res.setHeader('X-RateLimit-Limit', String(maxReqs));
  res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.retryAfterSec));
    res.status(429).json({
      success: false,
      error: `Terlalu banyak permintaan dalam 1 menit. Coba lagi dalam ${verdict.retryAfterSec} detik.`,
    });
    return;
  }
  next();
});

/**
 * Strictly isolated API key resolver for Scan Kilat (Opsi 1: MT5 History & Opsi 2: Individual MT5/TradingView).
 * Reads ONLY `GEMINI_SCAN_API_KEY` and `GEMINI_API_KEY` (never `GEMINI_NEWS_API_KEY`).
 */
function getScannerGeminiApiKeys(): string[] {
  const raw = [process.env.GEMINI_SCAN_API_KEY || '', process.env.GEMINI_API_KEY || '']
    .join(',')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

/**
 * Strictly isolated API key resolver for Trade News & Macro Analysis.
 * Reads ONLY `GEMINI_NEWS_API_KEY` — NEVER falls back to `GEMINI_API_KEY` so Trade News
 * can never consume or exhaust the Scan Kilat quota.
 */
function getNewsGeminiApiKeys(): string[] {
  const raw = (process.env.GEMINI_NEWS_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

/**
 * Progressive AI Vision model cascade for Scan Kilat (both Opsi 1 & Opsi 2):
 * Starts with Gemini Hydrogen (`gemini-4-hydrogen`), and automatically steps down
 * to lower/lighter versions if quota is exhausted (`429` / `RESOURCE_EXHAUSTED`).
 */
const SCANNER_MODEL_CASCADE = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

const MT5_HISTORY_MODEL_CASCADE = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

const NEWS_MODEL_CASCADE = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

function isGeminiQuotaError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.statusCode || 0);
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('limit exceeded')
  );
}

function isGeminiModelUnavailableError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.statusCode || 0);
  return (
    status === 404 ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('is not supported') ||
    msg.includes('unsupported model')
  );
}

function sanitizeGeminiErrMsg(err: any): string {
  return String(err?.message || err || 'Unknown error')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyGeminiFailure(err: any): {
  code: 'KEY_INVALID' | 'QUOTA_429' | 'MODEL_404' | 'BAD_REQUEST_400' | 'SERVER_503' | 'TIMEOUT' | 'EMPTY_RESPONSE' | 'UNKNOWN';
  summary: string;
} {
  const raw = sanitizeGeminiErrMsg(err);
  const msg = raw.toLowerCase();
  const status = Number(err?.status || err?.statusCode || 0);

  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthenticated')
  ) {
    return { code: 'KEY_INVALID', summary: `KEY_INVALID: ${raw.slice(0, 90)}` };
  }
  if (isGeminiQuotaError(err)) {
    return { code: 'QUOTA_429', summary: `QUOTA_429: ${raw.slice(0, 90)}` };
  }
  if (isGeminiModelUnavailableError(err)) {
    return { code: 'MODEL_404', summary: `MODEL_404: ${raw.slice(0, 90)}` };
  }
  if (msg.includes('timed out') || msg.includes('abort')) {
    return { code: 'TIMEOUT', summary: `TIMEOUT: ${raw.slice(0, 90)}` };
  }
  if (
    status === 503 ||
    status === 500 ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand')
  ) {
    return { code: 'SERVER_503', summary: `SERVER_503: ${raw.slice(0, 90)}` };
  }
  if (status === 400 || msg.includes('invalid_argument')) {
    return { code: 'BAD_REQUEST_400', summary: `BAD_REQUEST_400: ${raw.slice(0, 90)}` };
  }
  return { code: 'UNKNOWN', summary: raw.slice(0, 90) };
}

function buildScanFailureResponse(
  failures: Array<{ model: string; code: string; summary: string }>,
  isMt5History: boolean
): { success: false; quotaExhausted: boolean; error: string; diagnostics: string[] } {
  const diagnostics = failures.map((f) => `${f.model} -> ${f.summary}`);
  const shortDiag = failures
    .slice(0, 5)
    .map((f) => `${f.model}: ${f.code}`)
    .join(', ');
  const diagSuffix = shortDiag ? ` [${shortDiag}]` : '';
  const hasKeyInvalid = failures.some((f) => f.code === 'KEY_INVALID');
  const hasQuota429 = failures.some((f) => f.code === 'QUOTA_429');
  const allNonUnsupportedWereQuota =
    hasQuota429 && failures.every((f) => f.code === 'QUOTA_429' || f.code === 'MODEL_404');
  const hasServerOrTimeout = failures.some((f) => f.code === 'TIMEOUT' || f.code === 'SERVER_503');
  const hasOnlyUnsupported =
    failures.length > 0 && failures.every((f) => f.code === 'MODEL_404' || f.code === 'BAD_REQUEST_400');

  if (hasKeyInvalid) {
    return {
      success: false,
      quotaExhausted: false,
      error: `API Key Gemini Scan Kilat tidak valid atau tidak memiliki izin akses. Periksa GEMINI_SCAN_API_KEY / GEMINI_API_KEY di server.${diagSuffix}`,
      diagnostics,
    };
  }
  if (allNonUnsupportedWereQuota) {
    return {
      success: false,
      quotaExhausted: true,
      error: isMt5History
        ? `Kuota AI Scan Kilat penuh sementara (HTTP 429). Jika GEMINI_SCAN_API_KEY dan GEMINI_NEWS_API_KEY dibuat di 1 project Google Cloud yang sama, pisahkan ke 2 project berbeda agar kuota harian tidak terbagi.${diagSuffix}`
        : `Batas kuota harian tier gratis tercapai sementara (HTTP 429); beralih otomatis ke pemindai geometri kanvas & OCR.${diagSuffix}`,
      diagnostics,
    };
  }
  if (hasOnlyUnsupported) {
    return {
      success: false,
      quotaExhausted: false,
      error: `Model AI Scan Kilat tidak didukung oleh API Key saat ini. Pastikan Gemini API aktif di Google Cloud Project key tersebut.${diagSuffix}`,
      diagnostics,
    };
  }
  if (hasServerOrTimeout) {
    return {
      success: false,
      quotaExhausted: false,
      error: isMt5History
        ? `Server AI Gemini sedang sibuk atau lambat merespons (timeout). Silakan coba pindai lagi beberapa saat lagi.${diagSuffix}`
        : `Server AI Gemini timeout sementara; beralih otomatis ke pemindai geometri kanvas & OCR.${diagSuffix}`,
      diagnostics,
    };
  }
  return {
    success: false,
    quotaExhausted: hasQuota429,
    error: isMt5History
      ? `Scan Kilat MT5 belum menerima respons dari AI. Silakan coba lagi.${diagSuffix}`
      : `Pemindai AI gagal merespons; beralih otomatis ke pemindai geometri kanvas & OCR.${diagSuffix}`,
    diagnostics,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function withTimeoutAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    fn(controller.signal).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

// Standalone healthcheck endpoint for APK & external server verification
app.get('/api/health', (_req, res) => {
  const scannerKeys = getScannerGeminiApiKeys();
  const newsKeys = getNewsGeminiApiKeys();
  const agentKeys = resolveAgentDeskEnvKeys();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  return res.json({
    ok: true,
    service: 'tradevault-standalone-backend',
    geminiConfigured: Boolean(scannerKeys.length > 0 || newsKeys.length > 0),
    scannerGeminiConfigured: scannerKeys.length > 0,
    newsGeminiConfigured: newsKeys.length > 0,
    groqConfigured: agentKeys.groqKeys.length > 0,
    openRouterConfigured: agentKeys.openRouterKeys.length > 0,
    agentDeskReady: Boolean(
      agentKeys.geminiKeys.length > 0 ||
        agentKeys.groqKeys.length > 0 ||
        agentKeys.openRouterKeys.length > 0
    ),
    apiKeysStrictlySeparated: true,
    scannerModelCascade: SCANNER_MODEL_CASCADE,
    proxyCapabilities: {
      polymarket: ALLOWED_PROXY_DOMAINS.includes('gamma-api.polymarket.com'),
      cftc: ALLOWED_PROXY_DOMAINS.includes('cftc.gov'),
      twelvedata: ALLOWED_PROXY_DOMAINS.includes('twelvedata.com'),
      binance:
        ALLOWED_PROXY_DOMAINS.includes('binance.com') ||
        ALLOWED_PROXY_DOMAINS.includes('binance.vision'),
    },
    isMarketOpen: isMarketOpenToday(),
    timestamp: new Date().toISOString(),
  });
});

function isMarketOpenToday(): boolean {
  return isMarketDay(new Date(), { useUtc: true, enforceFridayCloseUtc: true });
}

const ALLOWED_PROXY_DOMAINS = [
  'faireconomy.media',
  'yahoo.com',
  'financialjuice.com',
  'cnbc.com',
  'dowjones.io',
  'fxstreet.com',
  'news.google.com',
  'twelvedata.com',
  'er-api.com',
  'frankfurter.app',
  'investing.com',
  'cmegroup.com',
  'tradingview.com',
  'forexlive.com',
  'reuters.com',
  'marketwatch.com',
  'dailyfx.com',
  'exchangerate-api.com',
  'stooq.com',
  'stlouisfed.org',
  'federalreserve.gov',
  'bls.gov',
  'treasury.gov',
  'cftc.gov',
  'gamma-api.polymarket.com',
  'binance.com',
  'binance.vision',
  'alternative.me',
  'coingecko.com',
];

function isAllowedProxyTargetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_PROXY_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

// Resilient backend proxy endpoint for public financial feeds
app.get('/api/proxy', async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing target url parameter' });
  }
  if (!isAllowedProxyTargetUrl(targetUrl)) {
    return res.status(403).json({ error: 'Target domain is not in the allowed financial feeds list' });
  }
  try {
    const MAX_PROXY_BYTES = 8 * 1024 * 1024;
    let currentUrl = targetUrl;
    let upstreamRes: globalThis.Response | null = null;
    for (let hop = 0; hop < 3; hop++) {
      if (!isAllowedProxyTargetUrl(currentUrl)) {
        return res.status(403).json({ error: 'Redirect target domain is not allowed' });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      const isTradingViewTarget = /tradingview\.com/i.test(currentUrl);
      const isOfficialGovTarget = /(?:^|\.|\/)(?:bls\.gov|federalreserve\.gov)/i.test(currentUrl);
      try {
        upstreamRes = await fetch(currentUrl, {
          cache: 'no-store',
          redirect: 'manual',
          headers: {
            'User-Agent': isOfficialGovTarget
              ? 'TradeVault-Research/1.0 (macro@tradevault.app)'
              : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            Accept: 'application/json, text/plain, text/xml, application/rss+xml, application/atom+xml, text/html, image/*, */*',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Pragma: 'no-cache',
            ...(isTradingViewTarget
              ? {
                  Origin: 'https://www.tradingview.com',
                  Referer: 'https://www.tradingview.com/',
                }
              : {}),
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        const loc = upstreamRes.headers.get('location');
        if (!loc) break;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }
    if (!upstreamRes) {
      return res.status(502).json({ error: 'Proxy fetch failed' });
    }
    const contentLength = Number(upstreamRes.headers.get('content-length') || 0);
    if (contentLength > MAX_PROXY_BYTES) {
      return res.status(413).json({ error: 'Upstream response exceeds maximum size limit' });
    }
    const contentType = upstreamRes.headers.get('content-type') || 'application/json';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (/^image\//i.test(contentType)) {
      const buf = Buffer.from(await upstreamRes.arrayBuffer());
      if (buf.byteLength > MAX_PROXY_BYTES) {
        return res.status(413).json({ error: 'Upstream image exceeds maximum size limit' });
      }
      return res.status(upstreamRes.status).send(buf);
    }
    const text = await upstreamRes.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_PROXY_BYTES) {
      return res.status(413).json({ error: 'Upstream payload exceeds maximum size limit' });
    }
    return res.status(upstreamRes.status).send(text);
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Proxy fetch failed' });
  }
});

interface ExtractScreenshotRequest {
  imageBase64?: string;
  imageUrl?: string;
  canvasHints?: {
    hasPositionBox?: boolean;
    inferredPosition?: 'BUY' | 'SELL' | null;
    inferredRR?: number | null;
    entryYRatio?: number | null;
    tpYRatio?: number | null;
    slYRatio?: number | null;
    boxTopYRatio?: number | null;
    boxBottomYRatio?: number | null;
    profitTheme?: 'GREEN' | 'BLUE_NAVY' | null;
    riskTheme?: 'RED' | 'GREY_SLATE' | null;
    rightAxisGreenBadgeYRatio?: number | null;
    rightAxisRedBadgeYRatio?: number | null;
    rightAxisBlueOrDarkBadgeYRatio?: number | null;
  } | null;
}

const ALLOWED_IMAGE_FETCH_DOMAINS = [
  'tradingview.com',
  'supabase.co',
  'supabase.in',
  'imgur.com',
  'cloudinary.com',
  'discordapp.com',
  'discordapp.net',
  'ibb.co',
  'postimg.cc',
  'prnt.sc',
];

const MAX_EXTERNAL_IMAGE_BYTES = 12 * 1024 * 1024;

function isPrivateOrBlockedHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80') ||
    h.includes(':')
  ) {
    return true;
  }
  // Reject raw IPv4 / numeric IP literals
  if (/^\d+(?:\.\d+){0,3}$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) {
    return true;
  }
  return false;
}

function validateSafeExternalImageUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Format URL gambar tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Hanya URL gambar HTTPS yang diizinkan.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL gambar tidak boleh menyertakan kredensial.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrBlockedHostname(host)) {
    throw new Error('Domain gambar lokal/internal tidak diizinkan.');
  }
  const isAllowed = ALLOWED_IMAGE_FETCH_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
  if (!isAllowed) {
    throw new Error(
      `Domain gambar (${host}) tidak termasuk daftar sumber aman yang didukung (TradingView, Supabase Storage, Imgur, Cloudinary, Discord, ImgBB, PostImg).`
    );
  }
  return parsed;
}

async function safeFetchExternalImageResponse(
  initialUrl: string,
  headers: Record<string, string>,
  maxHops = 3
): Promise<{ res: globalThis.Response; finalUrl: URL }> {
  let currentUrl = validateSafeExternalImageUrl(initialUrl);
  for (let hop = 0; hop <= maxHops; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let res: globalThis.Response;
    try {
      res = await fetch(currentUrl.toString(), {
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Redirect gambar tidak memiliki alamat tujuan.');
      }
      if (hop === maxHops) {
        throw new Error('Terlalu banyak redirect saat mengambil gambar.');
      }
      currentUrl = validateSafeExternalImageUrl(new URL(location, currentUrl).toString());
      continue;
    }

    return { res, finalUrl: currentUrl };
  }
  throw new Error('Gagal mengunduh gambar dari URL.');
}

async function readBoundedImageBuffer(res: globalThis.Response): Promise<Buffer> {
  const declaredLen = Number(res.headers.get('content-length') || 0);
  if (declaredLen > MAX_EXTERNAL_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas aman 12 MB.');
  }
  const arrayBuf = await res.arrayBuffer();
  if (arrayBuf.byteLength > MAX_EXTERNAL_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas aman 12 MB.');
  }
  return Buffer.from(arrayBuf);
}

/**
 * Fetch an image from an external URL (handles TradingView snapshot redirects/pages safely)
 */
async function fetchImageBufferFromUrl(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const parsedUrl = validateSafeExternalImageUrl(url);
  const hostLower = parsedUrl.hostname.toLowerCase();
  const isTradingViewHost =
    hostLower === 'tradingview.com' || hostLower.endsWith('.tradingview.com');

  // Fast-path: TradingView /x/<ID>/ shortlink maps directly to s3.tradingview.com/snapshots/<firstChar>/<ID>.png
  if (isTradingViewHost) {
    const xMatch = parsedUrl.pathname.match(/\/x\/([A-Za-z0-9]+)\/?/i);
    if (xMatch && xMatch[1]) {
      const id = xMatch[1];
      const directS3Url = `https://s3.tradingview.com/snapshots/${id.charAt(0).toLowerCase()}/${id}.png`;
      try {
        const { res: s3Res } = await safeFetchExternalImageResponse(directS3Url, {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'image/*',
        });
        if (s3Res.ok) {
          const s3Mime = (s3Res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
          if (s3Mime.startsWith('image/')) {
            const buffer = await readBoundedImageBuffer(s3Res);
            return { buffer, mimeType: s3Mime };
          }
        }
      } catch {
        // Fallback to TradingView page og:image fetch below
      }
    }
  }

  const { res, finalUrl } = await safeFetchExternalImageResponse(parsedUrl.toString(), {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  });

  if (!res.ok) {
    throw new Error(`Gagal mengunduh gambar dari URL (Status ${res.status})`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const finalHost = finalUrl.hostname.toLowerCase();
  const isFinalTradingView =
    finalHost === 'tradingview.com' || finalHost.endsWith('.tradingview.com');

  // Only allow HTML og:image scraping for official TradingView preview pages
  if (contentType.includes('text/html') && isFinalTradingView) {
    const htmlText = await res.text();
    const ogImageMatch =
      htmlText.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
      htmlText.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
      htmlText.match(/<meta\s+name=["']twitter:image["']\s+content=["']([^"']+)["']/i);

    if (ogImageMatch && ogImageMatch[1]) {
      const realImageUrl = ogImageMatch[1];
      const { res: imgRes } = await safeFetchExternalImageResponse(realImageUrl, {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'image/*',
      });
      if (!imgRes.ok) {
        throw new Error('Gagal mengambil gambar snapshot TradingView.');
      }
      const imgMime = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!imgMime.startsWith('image/')) {
        throw new Error('Respons snapshot TradingView bukan berupa file gambar.');
      }
      const buffer = await readBoundedImageBuffer(imgRes);
      return { buffer, mimeType: imgMime };
    }
    throw new Error('URL tidak mengarah langsung ke gambar ataupun snapshot TradingView yang valid.');
  }

  const mimeType = contentType.split(';')[0].trim();
  if (!mimeType.startsWith('image/')) {
    throw new Error('URL tidak mengarah langsung ke file gambar yang valid.');
  }
  const buffer = await readBoundedImageBuffer(res);
  return { buffer, mimeType };
}

/**
 * Bulletproof multi-stage JSON parser for AI vision output.
 * Prevents SyntaxError when LLM outputs unescaped quotes, trailing characters, or partial tokens.
 */

function parseNumericValue(
  val: any,
  instrument = 'XAUUSD',
  options?: { isPrice?: boolean }
): number | null {
  const isPrice = options?.isPrice ?? true;
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (isNaN(val) || !Number.isFinite(val)) return null;
    if (isPrice && instrument === 'XAUUSD' && val >= 1.5 && val <= 6.5) {
      return Number((val * 1000).toFixed(3));
    }
    return val;
  }
  if (typeof val === 'string') {
    let s = val.trim();
    if (!s) return null;

    // Normalize Unicode minus / dashes (e.g. "−45.20", "–45.20") to ASCII '-' before filtering
    s = s.replace(/[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/g, '-');

    const contextualMatch = s.match(
      /(?:at|@|entry[:\s]|open[:\s]|price[:\s]|level[:\s])\s*([+-]?[0-9][0-9., ]+)/i
    );
    if (contextualMatch) {
      s = contextualMatch[1].trim();
    }

    const isParenNeg = /^\(.*\)$/.test(s) && !s.startsWith('(-');
    s = s.replace(/[^0-9.,+\- ]/g, '').trim();
    if (!s) return null;

    // Collapse space directly after sign (e.g. "- 45.20" -> "-45.20")
    s = s.replace(/^([+-])\s+(?=\d)/, '$1');

    // Format X.XXX,XXX or X XXX,XXX (Dot/Space thousands, Comma decimal e.g. "4.054,405", "-1 234,50")
    if (/^[+-]?\d{1,3}(?:[.\s]\d{3})+,\d+$/.test(s)) {
      s = s.replace(/[.\s]/g, '').replace(',', '.');
    } else if (/^[+-]?\d{1,3}(?:[ ,\s]\d{3})+\.\d+$/.test(s)) {
      // Format X,XXX.XX or X XXX.XX (Comma/Space thousands, Dot decimal)
      s = s.replace(/[ ,\s]/g, '');
    } else if (s.includes('.') && s.includes(',')) {
      const lastDot = s.lastIndexOf('.');
      const lastComma = s.lastIndexOf(',');
      if (lastComma > lastDot) {
        s = s.replace(/[.\s]/g, '').replace(',', '.');
      } else {
        s = s.replace(/[,\s]/g, '');
      }
    } else if (s.includes(',') && !s.includes('.')) {
      s = s.replace(/\s+/g, '').replace(',', '.');
    } else if ((s.match(/\./g) || []).length >= 2) {
      const lastDot = s.lastIndexOf('.');
      s = s.slice(0, lastDot).replace(/[.\s]/g, '') + '.' + s.slice(lastDot + 1).replace(/\s+/g, '');
    } else {
      s = s.replace(/\s+/g, '');
    }

    let num = parseFloat(s);
    if (isNaN(num) || !Number.isFinite(num)) return null;
    if (isParenNeg && num > 0) {
      num = -num;
    }
    if (isPrice && instrument === 'XAUUSD' && num >= 1.5 && num <= 6.5) {
      return Number((num * 1000).toFixed(3));
    }
    return num;
  }
  return null;
}

function normalizeInstrument(raw: string | null | undefined): string {
  if (!raw) return 'XAUUSD';
  let s = raw.toUpperCase().trim();
  if (!s || s === 'NULL' || s === 'NONE' || s === 'UNKNOWN' || s === 'UNDEFINED' || s === 'N/A' || s === '-') {
    return 'XAUUSD';
  }

  // Strip tradingview exchange prefixes (e.g. BINANCE:BTCUSD -> BTCUSD, FX:EURUSD -> EURUSD)
  if (s.includes(':')) {
    s = s.split(':').pop() || s;
  }

  // Handle common commodities / indices / cryptos
  if (s.includes('GOLD') || s.startsWith('XAU')) return 'XAUUSD';
  if (s.includes('BITCOIN') || s.startsWith('BTC')) return 'BTCUSD';
  if (s.includes('ETHER') || s.startsWith('ETH')) return 'ETHUSD';
  if (s.includes('SOLANA') || s.startsWith('SOL')) return 'SOLUSD';
  if (s.includes('DOW') || s.includes('DJI') || s.includes('US30')) return 'US30';
  if (s.includes('NAS') || s.includes('USTEC') || s.includes('NDX')) return 'NAS100';
  if (s.includes('SPX') || s.includes('US500') || s.includes('S&P')) return 'SPX500';
  if (s.includes('DAX') || s.includes('GER40') || s.includes('DE40')) return 'GER40';

  // Recognized Forex Pairs (direct match before stripping suffixes)
  const KNOWN_FOREX = [
    'EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'USDCAD', 'AUDUSD', 'NZDUSD',
    'EURGBP', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'CHFJPY', 'NZDJPY',
    'EURAUD', 'EURCAD', 'EURNZD', 'GBPAUD', 'GBPCAD', 'GBPNZD', 'AUDCAD', 'AUDNZD',
    'CADCHF', 'NZDCAD', 'NZDCHF'
  ];
  for (const pair of KNOWN_FOREX) {
    if (s.includes(pair)) return pair;
  }

  // Strip broker suffixes (.m, .raw, .pro, .std, .ecn, _i, _sb, _c)
  s = s.replace(/(\.M|\.RAW|\.PRO|\.STD|\.ECN|\.B|_I|_SB|_C)$/i, '');
  if (s.length > 6 && (s.endsWith('C') || s.endsWith('M'))) {
    s = s.slice(0, -1);
  }
  s = s.replace(/[^A-Z0-9]/g, '');

  return s || 'XAUUSD';
}

function parseAiJsonResponse(text: string): Record<string, any> {
  if (!text || typeof text !== 'string') return {};

  // 1. Direct JSON parse attempt
  try {
    return JSON.parse(text);
  } catch {}

  // 2. Strip code fences (```json ... ```)
  const clean = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(clean);
  } catch {}

  // 3. Extract the first { ... } block
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    const candidate = clean.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(candidate);
    } catch {}
  }

  // 4. Try auto-closing open brackets/quotes if truncated
  let repaired = clean.trim();
  repaired = repaired.replace(/,\s*$/, '').replace(/:\s*$/, '');
  if (!repaired.endsWith('}')) {
    repaired += '}';
  }
  try {
    return JSON.parse(repaired);
  } catch {}

  // 5. Ultimate Fallback: Deterministic Regex Token Extractor (100% resilient)
  console.warn('[AI Vision] JSON parsing required regex fallback recovery for payload snippet:', clean.slice(0, 150));
  const extractStr = (key: string): string | null => {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\r\\n]*)"`, 'i'));
    return m ? m[1].trim() : null;
  };
  const inst = normalizeInstrument(extractStr('instrument'));
  const extractNum = (key: string): number | null => {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*"?([^",}\\r\\n]+)"?`, 'i'));
    if (m) {
      return parseNumericValue(m[1], inst);
    }
    return null;
  };
  const extractBool = (key: string): boolean => {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*(true|false)`, 'i'));
    return m ? m[1].toLowerCase() === 'true' : true;
  };

  return {
    detected: extractBool('detected'),
    source: extractStr('source') || 'MT5',
    instrument: inst,
    position: (extractStr('position') || 'BUY').toUpperCase(),
    lotSize: extractNum('lotSize'),
    entryPrice: extractNum('entryPrice'),
    stopLoss: extractNum('stopLoss'),
    takeProfit: extractNum('takeProfit'),
    exitPrice: extractNum('exitPrice'),
    profit: extractNum('profit'),
    plannedRiskReward: extractNum('plannedRiskReward'),
    timeframe: extractStr('timeframe'),
    currentPrice: extractNum('currentPrice'),
    status: extractStr('status') || 'PLANNED',
    notes: extractStr('notes') || '',
  };
}

const quotaCooldownUntilByModel = new Map<
  string,
  { code: 'QUOTA_429' | 'MODEL_404' | 'SERVER_503' | 'TIMEOUT'; until: number }
>();

function buildScannerGeometryHintBlock(canvasHints?: ExtractScreenshotRequest['canvasHints']): string {
  if (!canvasHints || typeof canvasHints !== 'object') return '';
  const lines: string[] = [];

  if (canvasHints.hasPositionBox) {
    lines.push(
      `- TradingView ${canvasHints.inferredPosition || 'BUY/SELL'} Position Box detected (${
        canvasHints.profitTheme === 'BLUE_NAVY' ? 'Dark Blue/Navy Profit' : 'Green Profit'
      } & ${canvasHints.riskTheme === 'GREY_SLATE' ? 'Grey/Slate Risk' : 'Red Risk'}):`
    );
    lines.push(
      `  * Verified Direction: ${canvasHints.inferredPosition || 'UNKNOWN'} (${
        canvasHints.inferredPosition === 'SELL'
          ? 'Risk Zone is at TOP, Profit Zone is at BOTTOM -> SELL (takeProfit < entryPrice < stopLoss)'
          : 'Profit Zone is at TOP, Risk Zone is at BOTTOM -> BUY (stopLoss < entryPrice < takeProfit)'
      })`
    );
    if (canvasHints.boxTopYRatio != null) {
      lines.push(
        `  * Box TOP edge (${canvasHints.inferredPosition === 'SELL' ? 'STOP LOSS' : 'TAKE PROFIT'}): vertical Y = ${(
          Number(canvasHints.boxTopYRatio) * 100
        ).toFixed(1)}% from top`
      );
    }
    if (canvasHints.entryYRatio != null) {
      lines.push(
        `  * Box CENTRAL divider (ENTRY PRICE): vertical Y = ${(
          Number(canvasHints.entryYRatio) * 100
        ).toFixed(1)}% from top`
      );
    }
    if (canvasHints.boxBottomYRatio != null) {
      lines.push(
        `  * Box BOTTOM edge (${canvasHints.inferredPosition === 'SELL' ? 'TAKE PROFIT' : 'STOP LOSS'}): vertical Y = ${(
          Number(canvasHints.boxBottomYRatio) * 100
        ).toFixed(1)}% from top`
      );
    }
    if (canvasHints.tpYRatio != null) {
      lines.push(
        `  * Exact Take Profit Y-level: ${(Number(canvasHints.tpYRatio) * 100).toFixed(1)}% from top`
      );
    }
    if (canvasHints.slYRatio != null) {
      lines.push(
        `  * Exact Stop Loss Y-level: ${(Number(canvasHints.slYRatio) * 100).toFixed(1)}% from top`
      );
    }
  }

  const badgeHints: string[] = [];
  if (canvasHints.rightAxisGreenBadgeYRatio != null) {
    badgeHints.push(
      `Green badge at Y = ${(Number(canvasHints.rightAxisGreenBadgeYRatio) * 100).toFixed(1)}%`
    );
  }
  if (canvasHints.rightAxisRedBadgeYRatio != null) {
    badgeHints.push(
      `Red badge at Y = ${(Number(canvasHints.rightAxisRedBadgeYRatio) * 100).toFixed(1)}%`
    );
  }
  if (canvasHints.rightAxisBlueOrDarkBadgeYRatio != null) {
    badgeHints.push(
      `Blue/Navy badge at Y = ${(Number(canvasHints.rightAxisBlueOrDarkBadgeYRatio) * 100).toFixed(1)}%`
    );
  }
  if (badgeHints.length > 0) {
    lines.push(
      `- Right-hand Y-axis colored price badge positions (remember: smaller Y% = HIGHER price on chart, larger Y% = LOWER price on chart):`
    );
    for (const bh of badgeHints) {
      lines.push(`  * ${bh}`);
    }
  }

  if (lines.length === 0) return '';
  return `\nPIXEL GEOMETRY SCANNER HINTS (VERIFIED FROM IMAGE PIXELS):\n${lines.join('\n')}\n`;
}

// AI Vision Endpoint: Extract trade data from chart screenshot
app.post('/api/extract-trade-screenshot', async (req, res) => {
  try {
    const { imageBase64, imageUrl, canvasHints } = req.body as ExtractScreenshotRequest;

    if (!imageBase64 && !imageUrl) {
      res.status(400).json({
        success: false,
        error: 'Harap sertakan imageBase64 atau imageUrl.',
      });
      return;
    }

    const scannerApiKeys = getScannerGeminiApiKeys();

    if (scannerApiKeys.length === 0) {
      res.status(400).json({
        success: false,
        error:
          'GEMINI_API_KEY (khusus Scan Kilat) belum dikonfigurasi di environment server.',
      });
      return;
    }

    let mimeType = 'image/jpeg';
    let base64Data = '';

    if (imageBase64) {
      const trimmedInput = imageBase64.trim();
      const match = trimmedInput.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,([\s\S]+)$/i);
      if (match) {
        const rawMime = match[1].toLowerCase();
        mimeType =
          rawMime === 'image/png'
            ? 'image/png'
            : rawMime === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';
        base64Data = match[2].replace(/\s+/g, '');
      } else {
        base64Data = trimmedInput.replace(/^data:[^,]+,/, '').replace(/\s+/g, '');
      }
    } else if (imageUrl) {
      const fetched = await fetchImageBufferFromUrl(imageUrl);
      const rawMime = (fetched.mimeType || 'image/jpeg').toLowerCase();
      mimeType =
        rawMime === 'image/png'
          ? 'image/png'
          : rawMime === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';
      base64Data = fetched.buffer.toString('base64');
    }

    const geometryHintBlock = buildScannerGeometryHintBlock(canvasHints);

    const prompt = `You are an elite financial chart & order OCR specialist for MetaTrader 5 (MT5 / MT4) and TradingView.
Carefully inspect the FULL screenshot from the left edge to the rightmost Y-axis price scale before outputting any number.
Remember: smaller Y% (closer to top of image) = HIGHER price; larger Y% (closer to bottom of image) = LOWER price.
${geometryHintBlock}
1. SPATIAL VISUAL RULES FOR METATRADER 5 (MT5 / MT4):
   - A) CHART VIEW:
     * Read EVERY text label at the LEFT edge of the chart: "TP", "SL", "BUY LIMIT", "SELL LIMIT", "BUY STOP", "SELL STOP", "BUY", "SELL", "BELI", "JUAL" (for example: "TP", "BUY LIMIT 0.12", "SL").
     * Trace each label's exact horizontal dashed/dotted line straight across to the RIGHTMOST Y-AXIS, and extract ONLY the exact price inside the BORDERED / OUTLINED BOX or COLORED TAG sitting ON that exact horizontal line.
     * IGNORE plain unbordered Y-axis tick grid numbers (like "4052.92" or "4030.42").
     * IGNORE the running live candle price badge (often has a bar countdown timer like "00:50" or "04:12") — put that ONLY in currentPrice, NEVER in entryPrice, stopLoss, or takeProfit unless an Entry dashed line is literally at that exact price!
     * STATUS RULE: If the order label contains "LIMIT" or "STOP", set status = "PLANNED". If it says "BUY 0.10" or "SELL 0.10" (without LIMIT/STOP), set status = "ACTIVE".
   - B) MT5 TRADE / HISTORY LIST VIEW (if screenshot shows one or more MT5 trade/history rows instead of candles):
     * Format like "XAUUSD, buy 0.10" or "XAUUSD, beli 0.10" or "XAUUSD, sell 0.05" / "jual 0.05", "2650.12 -> 2662.30", with profit on the right (e.g. "121.80" or "-45.00") and optional "S / L:" and "T / P:" below.
     * Extract: source = "MT5", instrument = symbol (strip suffixes like m/c/pro), position = "BUY" (for buy/beli) or "SELL" (for sell/jual), lotSize = lot number, entryPrice = number BEFORE "->", exitPrice = number AFTER "->", profit = right-side profit number, stopLoss = S/L value (null if 0 or "-" or absent), takeProfit = T/P value (null if 0 or "-" or absent), status = "CLOSED" (if from history / closed position) or "ACTIVE" (if open position).

2. SPATIAL VISUAL RULES FOR TRADINGVIEW CHARTS:
   - Identify the Position Tool's two vertically-adjacent shaded rectangles (either Green/Red OR Dark Blue-Navy/Dark Grey-Slate).
   - IGNORE inner chart labels ("OB m5", "FVG", "BOS", "Liquidity") and IGNORE bottom sub-indicator panels (RSI / MACD / Stochastic scales like 0..100).
   - IGNORE the live running candle price badge (put ONLY in currentPrice).
   - Read the exact Y-axis price tags aligned with:
     (1) TOP outer border of the top zone,
     (2) CENTRAL horizontal dividing line between the two zones (Entry Price),
     (3) BOTTOM outer border of the bottom zone.
   - Direction Rule:
     * Profit Zone (Green or Blue/Navy) at TOP + Risk Zone (Red or Grey/Slate) at BOTTOM => position = "BUY" (stopLoss < entryPrice < takeProfit).
     * Risk Zone (Red or Grey/Slate) at TOP + Profit Zone (Green or Blue/Navy) at BOTTOM => position = "SELL" (takeProfit < entryPrice < stopLoss).
   - NUMBER FORMAT NORMALIZATION: Convert European/Indonesian format like "4.054,405" or "4.099,857" -> 4054.405 and 4099.857.
   - LOT SIZE ON TRADINGVIEW: Always return null for lotSize on TradingView.

3. STRICT GROUNDING & ZERO HALLUCINATION:
   - First populate leftEdgeLabels and rightAxisPriceTags verbatim from what you visually see from top to bottom, THEN assign entryPrice, stopLoss, and takeProfit consistently.
   - NEVER invent, round roughly, or compute synthetic offsets. If a price tag is obscured or absent, return null for that field.`;

    const candidateModels = SCANNER_MODEL_CASCADE;
    let responseText = '';
    let usedModel = '';
    const scanCascadeStartMs = Date.now();
    const MAX_SCAN_WALL_MS = 20_000;
    const scanFailures: Array<{ model: string; code: string; summary: string }> = [];

    for (let pass = 0; pass < 1; pass++) {

      for (const model of candidateModels) {
        if (MAX_SCAN_WALL_MS - (Date.now() - scanCascadeStartMs) < 2500) break;
        for (let keyIdx = 0; keyIdx < scannerApiKeys.length; keyIdx++) {
          const remainingWallMs = MAX_SCAN_WALL_MS - (Date.now() - scanCascadeStartMs);
          if (remainingWallMs < 2500) break;
          const cooldownKey = `${keyIdx}:${model}`;
          const cooldownEntry = quotaCooldownUntilByModel.get(cooldownKey);
          if (cooldownEntry && Date.now() < cooldownEntry.until) {
            scanFailures.push({
              model,
              code: cooldownEntry.code,
              summary: 'Cooldown cache active',
            });
            continue;
          }

          const ai = new GoogleGenAI({
            apiKey: scannerApiKeys[keyIdx],
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              },
              retryOptions: { attempts: 1 },
            },
          });

          try {
            const response = await withTimeoutAbort(
              (abortSignal) =>
                ai.models.generateContent({
                  model,
                  contents: [
                    {
                      inlineData: {
                        mimeType,
                        data: base64Data,
                      },
                    },
                    prompt,
                  ],
                  config: {
                    abortSignal,
                    ...(model === 'gemini-4-hydrogen'
                      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                      : {}),
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        detected: { type: Type.BOOLEAN, description: 'True if trade setup or order is detected' },
                        source: { type: Type.STRING, description: 'MT5, TRADINGVIEW, or CHART' },
                        instrument: { type: Type.STRING, description: 'Clean instrument symbol, e.g. XAUUSD, EURUSD, GBPUSD, USDJPY, BTCUSD, US30, NAS100' },
                        leftEdgeLabels: { type: Type.STRING, description: 'Verbatim order/line labels on left edge (e.g. "TP, BUY LIMIT 0.12, SL") or "TradingView Position Box"' },
                        rightAxisPriceTags: { type: Type.STRING, description: 'Highlighted/bordered Y-axis price badges listed top-to-bottom with colors/borders before assigning prices' },
                        position: { type: Type.STRING, description: 'BUY or SELL' },
                        lotSize: { type: Type.NUMBER, description: 'Lot size ONLY if source is MT5 (e.g. 0.01, 0.12, 0.25). Null for TradingView.' },
                        entryPrice: { type: Type.NUMBER, description: 'Exact entry price from right Y-axis bordered box/badge or MT5 row, or null if not detected' },
                        stopLoss: { type: Type.NUMBER, description: 'Exact Stop Loss price from right Y-axis bordered box/badge or MT5 row, or null if not detected' },
                        takeProfit: { type: Type.NUMBER, description: 'Exact Take Profit price from right Y-axis bordered box/badge or MT5 row, or null if not detected' },
                        exitPrice: { type: Type.NUMBER, description: 'Close/exit price if trade is closed' },
                        profit: { type: Type.NUMBER, description: 'Floating or closed profit/loss amount' },
                        plannedRiskReward: { type: Type.NUMBER, description: 'Risk/Reward ratio number (e.g. 2.0 for 1:2 RR)' },
                        timeframe: { type: Type.STRING, description: 'Chart timeframe (e.g. M1, M5, M15, M30, H1, H4, D1)' },
                        currentPrice: { type: Type.NUMBER, description: 'Current live running market price on the right price scale' },
                        status: { type: Type.STRING, description: 'PLANNED (when LIMIT or STOP is present, or TradingView setup), ACTIVE (open market order), or CLOSED' },
                        notes: { type: Type.STRING, description: 'Brief summary of visual readings including left-edge order labels' },
                      },
                      required: ['detected', 'instrument', 'position'],
                    },
                  },
                }),
              Math.min(7_500, remainingWallMs),
              `Scan Kilat (${model})`
            );

            if (response && response.text) {
              responseText = response.text;
              usedModel = model;
              break;
            }
            scanFailures.push({ model, code: 'EMPTY_RESPONSE', summary: 'Empty response text' });
          } catch (err: any) {
            const classified = classifyGeminiFailure(err);
            scanFailures.push({ model, code: classified.code, summary: classified.summary });
            if (classified.code === 'QUOTA_429' || classified.code === 'MODEL_404') {
              quotaCooldownUntilByModel.set(cooldownKey, {
                code: classified.code,
                until: Date.now() + 20 * 60 * 1000,
              });
            } else if (classified.code === 'SERVER_503' || classified.code === 'TIMEOUT') {
              for (let k = 0; k < scannerApiKeys.length; k++) {
                quotaCooldownUntilByModel.set(`${k}:${model}`, {
                  code: classified.code,
                  until: Date.now() + 30 * 1000,
                });
              }
              break;
            }
          }
        }
        if (responseText) break;
      }
      if (responseText) break;
    }

    if (!responseText) {
      res.status(200).json(buildScanFailureResponse(scanFailures, false));
      return;
    }

    const parsedData = parseAiJsonResponse(responseText);

    // Normalize instrument name & strip broker suffixes
    const cleanInstrument = normalizeInstrument(parsedData.instrument);

    const leftLabelsStr = String(parsedData.leftEdgeLabels || '');
    const notesStr = String(parsedData.notes || '');
    const combinedLabelsText = `${leftLabelsStr} ${notesStr}`;

    const hasExplicitMt5Buy = /\b(?:BUY|BELI)(?:\s+(?:LIMIT|STOP))?\b/i.test(combinedLabelsText);
    const hasExplicitMt5Sell = /\b(?:SELL|JUAL)(?:\s+(?:LIMIT|STOP))?\b/i.test(combinedLabelsText);

    const hasVerifiedDirection = Boolean(
      (canvasHints?.hasPositionBox &&
        (canvasHints.inferredPosition === 'BUY' || canvasHints.inferredPosition === 'SELL')) ||
        (hasExplicitMt5Buy && !hasExplicitMt5Sell) ||
        (hasExplicitMt5Sell && !hasExplicitMt5Buy)
    );

    // Normalize position (prefer verified canvas box or explicit MT5 BUY/SELL label)
    const rawPosUpper = String(parsedData.position || '').toUpperCase();
    let cleanPosition: 'BUY' | 'SELL' =
      canvasHints?.hasPositionBox && (canvasHints.inferredPosition === 'BUY' || canvasHints.inferredPosition === 'SELL')
        ? canvasHints.inferredPosition
        : hasExplicitMt5Sell && !hasExplicitMt5Buy
        ? 'SELL'
        : hasExplicitMt5Buy && !hasExplicitMt5Sell
        ? 'BUY'
        : rawPosUpper === 'SELL' || rawPosUpper === 'JUAL' || rawPosUpper === 'SHORT'
        ? 'SELL'
        : 'BUY';

    // Source detection
    const source: 'MT5' | 'TRADINGVIEW' | 'CHART' =
      parsedData.source === 'MT5'
        ? 'MT5'
        : parsedData.source === 'TRADINGVIEW' || canvasHints?.hasPositionBox
        ? 'TRADINGVIEW'
        : 'CHART';

    // Lifecycle status detection (strictly detect LIMIT / STOP as PLANNED)
    const rawStatusStr = String(parsedData.status || '').toUpperCase();
    const hasPendingKeyword = /\b(BUY\s+LIMIT|SELL\s+LIMIT|BUY\s+STOP|SELL\s+STOP|BELI\s+LIMIT|JUAL\s+LIMIT|LIMIT|STOP|PENDING)\b/i.test(
      combinedLabelsText
    );
    const status: 'PLANNED' | 'ACTIVE' | 'CLOSED' =
      rawStatusStr === 'CLOSED'
        ? 'CLOSED'
        : rawStatusStr === 'PLANNED' || hasPendingKeyword || source === 'TRADINGVIEW'
        ? 'PLANNED'
        : rawStatusStr === 'ACTIVE'
        ? 'ACTIVE'
        : 'PLANNED';

    // Normalize numeric values with robust parseNumericValue (supports "4.054,405" -> 4054.405)
    let entryPrice = parseNumericValue(parsedData.entryPrice, cleanInstrument);
    let stopLoss = parseNumericValue(parsedData.stopLoss, cleanInstrument);
    let takeProfit = parseNumericValue(parsedData.takeProfit, cleanInstrument);
    const exitPrice = parseNumericValue(parsedData.exitPrice, cleanInstrument);
    const profit = parseNumericValue(parsedData.profit, 'EURUSD');
    const rawLotSize = parseNumericValue(parsedData.lotSize, 'EURUSD');
    // Strictly return lotSize ONLY for MT5 (for TradingView, lotSize must be null so client uses standard Equity Auto-Lot)
    const lotSize = source === 'MT5' && rawLotSize !== null && rawLotSize > 0 ? rawLotSize : null;
    let plannedRR = parseNumericValue(parsedData.plannedRiskReward, 'EURUSD');
    const currentPrice = parseNumericValue(parsedData.currentPrice, cleanInstrument);

    const minDistance =
      cleanInstrument === 'XAUUSD'
        ? 1.0
        : cleanInstrument === 'BTCUSD'
        ? 25
        : cleanInstrument.includes('JPY') || cleanInstrument === 'XAGUSD'
        ? 0.03
        : 0.0003;

    // Enforce strict BUY / SELL directional order when all 3 real prices are present (NO synthetic SL/TP calculations!)
    if (entryPrice !== null && stopLoss !== null && takeProfit !== null) {
      if (hasVerifiedDirection) {
        if (cleanPosition === 'BUY' && stopLoss > entryPrice && takeProfit < entryPrice) {
          const tmp = stopLoss;
          stopLoss = takeProfit;
          takeProfit = tmp;
        } else if (cleanPosition === 'SELL' && stopLoss < entryPrice && takeProfit > entryPrice) {
          const tmp = stopLoss;
          stopLoss = takeProfit;
          takeProfit = tmp;
        }
      } else {
        if (stopLoss < entryPrice && entryPrice < takeProfit) {
          cleanPosition = 'BUY';
        } else if (takeProfit < entryPrice && entryPrice < stopLoss) {
          cleanPosition = 'SELL';
        } else if (cleanPosition === 'BUY' && stopLoss > takeProfit) {
          const tmp = stopLoss;
          stopLoss = takeProfit;
          takeProfit = tmp;
        } else if (cleanPosition === 'SELL' && stopLoss < takeProfit) {
          const tmp = stopLoss;
          stopLoss = takeProfit;
          takeProfit = tmp;
        }
      }
    }

    // Reject tiny micro-noise or invalid SL/TP (< minDistance, e.g. 0.04 on XAUUSD) -> return null so user can fill manually
    if (
      entryPrice !== null &&
      stopLoss !== null &&
      (Math.abs(entryPrice - stopLoss) < minDistance ||
        (cleanPosition === 'BUY' && stopLoss >= entryPrice) ||
        (cleanPosition === 'SELL' && stopLoss <= entryPrice))
    ) {
      stopLoss = null;
    }
    if (
      entryPrice !== null &&
      takeProfit !== null &&
      (Math.abs(takeProfit - entryPrice) < minDistance ||
        (cleanPosition === 'BUY' && takeProfit <= entryPrice) ||
        (cleanPosition === 'SELL' && takeProfit >= entryPrice))
    ) {
      takeProfit = null;
    }

    if (entryPrice !== null && stopLoss !== null && takeProfit !== null) {
      const risk = Math.abs(entryPrice - stopLoss);
      const reward = Math.abs(takeProfit - entryPrice);
      if (risk >= minDistance) {
        plannedRR = parseFloat((reward / risk).toFixed(2));
      }
    }

    res.json({
      success: true,
      data: {
        detected: parsedData.detected !== false,
        source,
        instrument: cleanInstrument,
        position: cleanPosition,
        lotSize,
        entryPrice,
        stopLoss,
        takeProfit,
        exitPrice,
        profit,
        status,
        plannedRiskReward: plannedRR,
        timeframe: parsedData.timeframe || null,
        currentPrice: currentPrice ?? null,
        confidence: parsedData.confidence || 0.95,
        notes: parsedData.notes || parsedData.leftEdgeLabels || '',
        modelUsed: usedModel || 'gemini-4-hydrogen',
      },
    });
  } catch (error: any) {
    const compactMsg = String(error?.message || error || 'Unknown error').replace(/\s+/g, ' ').slice(0, 240);
    console.warn('[ScreenshotExtract] Fallback after error:', compactMsg);
    res.status(500).json({
      success: false,
      error: error?.message || 'Terjadi kesalahan saat memproses gambar analisis.',
    });
  }
});

function normalizeMt5DateTimeOutput(raw: unknown): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  // Match MT5 formats: "2026.11.14 14:22:10", "2026-11-14 14:22", "2026/11/14 14:22", "2026-11-14T14:22:10"
  const m = s.match(/(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const yyyy = m[1];
    const mm = m[2].padStart(2, '0');
    const dd = m[3].padStart(2, '0');
    const hh = m[4].padStart(2, '0');
    const min = m[5].padStart(2, '0');
    const sec = m[6] ? `:${m[6].padStart(2, '0')}` : '';
    return `${yyyy}-${mm}-${dd}T${hh}:${min}${sec}`;
  }
  // Match EU/ID DD.MM.YYYY HH:mm(:ss) or DD/MM/YYYY HH:mm(:ss)
  const eu = s.match(/\b(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{4})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (eu) {
    const dd = eu[1].padStart(2, '0');
    const mm = eu[2].padStart(2, '0');
    const yyyy = eu[3];
    const hh = eu[4].padStart(2, '0');
    const min = eu[5].padStart(2, '0');
    const sec = eu[6] ? `:${eu[6].padStart(2, '0')}` : '';
    return `${yyyy}-${mm}-${dd}T${hh}:${min}${sec}`;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    const hh = String(parsed.getHours()).padStart(2, '0');
    const min = String(parsed.getMinutes()).padStart(2, '0');
    const secNum = parsed.getSeconds();
    const sec = secNum > 0 ? `:${String(secNum).padStart(2, '0')}` : '';
    return `${yyyy}-${mm}-${dd}T${hh}:${min}${sec}`;
  }
  return null;
}

function inferMt5CloseType(params: {
  rawCloseType?: unknown;
  notes?: string;
  position: 'BUY' | 'SELL';
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  netProfit: number | null;
  instrument: string;
}): 'TP' | 'SL' | 'Manual' {
  const { rawCloseType, notes, exitPrice, stopLoss, takeProfit, netProfit, instrument } = params;
  const rawUpper = String(rawCloseType || '').trim().toUpperCase();
  const notesLower = String(notes || '').toLowerCase();

  const priceTol =
    instrument === 'XAUUSD'
      ? 0.65
      : instrument === 'BTCUSD'
      ? 25
      : instrument === 'US30' || instrument === 'NAS100'
      ? 8
      : instrument.includes('JPY') || instrument === 'XAGUSD'
      ? 0.05
      : 0.0005;

  if (exitPrice !== null && takeProfit !== null && Math.abs(exitPrice - takeProfit) <= priceTol) {
    return 'TP';
  }
  if (exitPrice !== null && stopLoss !== null && Math.abs(exitPrice - stopLoss) <= priceTol) {
    return 'SL';
  }
  if (/\[\s*tp\s*\]|\/\s*tp\b|\btake\s*profit\b/i.test(notesLower)) {
    return 'TP';
  }
  if (/\[\s*sl\s*\]|\/\s*sl\b|\bstop\s*loss\b/i.test(notesLower)) {
    return 'SL';
  }

  if (rawUpper === 'TP') {
    if (netProfit !== null && netProfit < -0.05 && takeProfit === null) return 'Manual';
    return 'TP';
  }
  if (rawUpper === 'SL') {
    if (netProfit !== null && netProfit > 0.05 && stopLoss === null) return 'Manual';
    return 'SL';
  }
  return 'Manual';
}

function parseAndNormalizeMt5HistoryResponse(
  responseText: string,
  maxImageIndex = 0
): {
  parsedValidArray: boolean;
  explicitNoTrades: boolean;
  source: string;
  normalizedTrades: any[];
} {
  let parsedData = parseAiJsonResponse(responseText);
  if (!Array.isArray(parsedData.trades)) {
    const tradesIdx = responseText.indexOf('"trades"');
    if (tradesIdx !== -1) {
      const arrStart = responseText.indexOf('[', tradesIdx);
      if (arrStart !== -1) {
        const recovered: any[] = [];
        const objMatches = responseText.slice(arrStart).match(/\{[^{}]+\}/g) || [];
        for (const rawObj of objMatches) {
          try {
            recovered.push(JSON.parse(rawObj));
          } catch {}
        }
        if (recovered.length > 0) {
          parsedData = { detected: true, source: 'MT5_HISTORY', trades: recovered };
        }
      }
    }
  }

  const parsedValidArray = Array.isArray(parsedData.trades);
  const rawTrades = parsedValidArray ? parsedData.trades : [];

  const normalizedTrades = rawTrades
    .map((row: any) => {
      if (!row || typeof row !== 'object') return null;
      const rawPos = String(row.position || '').trim().toUpperCase();
      const isSell =
        rawPos.includes('SELL') || rawPos.includes('JUAL') || rawPos.includes('SHORT');
      const isBuy =
        rawPos.includes('BUY') || rawPos.includes('BELI') || rawPos.includes('LONG');
      if (!isBuy && !isSell) {
        return null;
      }
      const position: 'BUY' | 'SELL' = isSell && !isBuy ? 'SELL' : isSell ? 'SELL' : 'BUY';
      const instrument = normalizeInstrument(row.instrument);
      const lotRaw = parseNumericValue(row.lotSize, 'EURUSD', { isPrice: false });
      const entryPrice = parseNumericValue(row.entryPrice, instrument, { isPrice: true });
      const exitPrice = parseNumericValue(row.exitPrice, instrument, { isPrice: true });
      const stopLoss = parseNumericValue(row.stopLoss, instrument, { isPrice: true });
      const takeProfit = parseNumericValue(row.takeProfit, instrument, { isPrice: true });
      const rawComm = parseNumericValue(row.commission, 'EURUSD', { isPrice: false });
      const rawSwap = parseNumericValue(row.swap, 'EURUSD', { isPrice: false });
      const rawProfit = parseNumericValue(row.netProfit, 'EURUSD', { isPrice: false });

      if (entryPrice === null && exitPrice === null && rawProfit === null) {
        return null;
      }

      const cleanStr = (v: unknown): string => {
        if (typeof v !== 'string') return '';
        const t = v.trim();
        return /^(null|undefined|none|n\/a)$/i.test(t) ? '' : t;
      };

      const openDateTime = normalizeMt5DateTimeOutput(cleanStr(row.openDateTime));
      const closeDateTime = normalizeMt5DateTimeOutput(cleanStr(row.closeDateTime));
      const notes = cleanStr(row.notes);
      const closeType = inferMt5CloseType({
        rawCloseType: row.closeType,
        notes,
        position,
        exitPrice,
        stopLoss,
        takeProfit,
        netProfit: rawProfit,
        instrument,
      });

      const rawTicket =
        typeof row.ticketId === 'string' || typeof row.ticketId === 'number'
          ? String(row.ticketId).replace(/^#/, '').trim()
          : '';
      const cleanTicket =
        rawTicket && !/^(null|undefined|none|n\/a|-)$/i.test(rawTicket) ? rawTicket : null;

      const rawImgIdx =
        typeof row.imageIndex === 'number' && Number.isFinite(row.imageIndex)
          ? Math.trunc(row.imageIndex)
          : 0;
      const imageIndex = Math.max(0, Math.min(Math.max(0, maxImageIndex), rawImgIdx));

      return {
        imageIndex,
        ticketId: cleanTicket,
        instrument,
        position,
        lotSize: lotRaw !== null && lotRaw > 0 ? Number(lotRaw.toFixed(2)) : 0.01,
        entryPrice: entryPrice !== null && entryPrice > 0 ? entryPrice : exitPrice || 0,
        exitPrice: exitPrice !== null && exitPrice > 0 ? exitPrice : entryPrice || 0,
        stopLoss: stopLoss !== null && stopLoss > 0 ? stopLoss : null,
        takeProfit: takeProfit !== null && takeProfit > 0 ? takeProfit : null,
        commission: rawComm !== null ? Number(Math.abs(rawComm).toFixed(2)) : 0,
        swap: rawSwap !== null ? Number(rawSwap.toFixed(2)) : 0,
        netProfit: rawProfit !== null ? Number(rawProfit.toFixed(2)) : 0,
        openDateTime,
        closeDateTime,
        closeType,
        notes,
      };
    })
    .filter((item: any) => item !== null);

  const explicitNoTrades =
    parsedValidArray && normalizedTrades.length === 0 && parsedData.detected === false;

  return {
    parsedValidArray,
    explicitNoTrades,
    source: String(parsedData.source || 'MT5_HISTORY'),
    normalizedTrades,
  };
}

// AI Vision Endpoint: Batch extract closed MT5/MT4 trade history rows from 1..5 screenshots
app.post('/api/extract-mt5-history', async (req, res) => {
  try {
    const body = (req.body || {}) as ExtractScreenshotRequest & {
      images?: Array<{ imageBase64?: string; imageUrl?: string }>;
    };

    const rawInputs: Array<{ imageBase64?: string; imageUrl?: string }> = Array.isArray(body.images)
      ? body.images.slice(0, 5)
      : body.imageBase64 || body.imageUrl
      ? [{ imageBase64: body.imageBase64, imageUrl: body.imageUrl }]
      : [];

    if (rawInputs.length === 0) {
      res.status(400).json({
        success: false,
        error: 'Harap sertakan imageBase64, imageUrl, atau array images.',
      });
      return;
    }

    const scannerApiKeys = getScannerGeminiApiKeys();

    if (scannerApiKeys.length === 0) {
      res.status(400).json({
        success: false,
        error: 'GEMINI_API_KEY (khusus Scan Kilat) belum dikonfigurasi di environment server.',
      });
      return;
    }

    const resolvedImages: Array<{ index: number; mimeType: string; base64Data: string }> = [];
    for (let idx = 0; idx < rawInputs.length; idx++) {
      const inp = rawInputs[idx];
      let mimeType = 'image/jpeg';
      let base64Data = '';

      if (inp?.imageBase64) {
        const trimmedInput = String(inp.imageBase64).trim();
        const match = trimmedInput.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,([\s\S]+)$/i);
        if (match) {
          const rawMime = match[1].toLowerCase();
          mimeType =
            rawMime === 'image/png'
              ? 'image/png'
              : rawMime === 'image/webp'
              ? 'image/webp'
              : 'image/jpeg';
          base64Data = match[2].replace(/\s+/g, '');
        } else {
          base64Data = trimmedInput.replace(/^data:[^,]+,/, '').replace(/\s+/g, '');
        }
      } else if (inp?.imageUrl) {
        const fetched = await fetchImageBufferFromUrl(String(inp.imageUrl));
        const rawMime = (fetched.mimeType || 'image/jpeg').toLowerCase();
        mimeType =
          rawMime === 'image/png'
            ? 'image/png'
            : rawMime === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';
        base64Data = fetched.buffer.toString('base64');
      }

      if (base64Data) {
        resolvedImages.push({ index: idx, mimeType, base64Data });
      }
    }

    if (resolvedImages.length === 0) {
      res.status(400).json({
        success: false,
        error: 'Tidak ada gambar valid yang dikirim.',
      });
      return;
    }

    const isBatch = resolvedImages.length > 1;
    const prompt = `You are an elite MetaTrader 5 (MT5) & MetaTrader 4 (MT4) Account History OCR & trade-ledger extraction specialist.
Inspect ${
      isBatch
        ? `ALL ${resolvedImages.length} labeled screenshots (imageIndex 0 to ${resolvedImages.length - 1})`
        : 'the FULL screenshot'
    } carefully from top to bottom and extract EVERY closed trade row visible (even if cropped and missing a header).

STRICT EXTRACTION RULES:
1. SUPPORTED SCREENSHOT VIEWS & DOUBLE ENTRIES:
   - MT5 / MT4 Mobile "History -> Positions" (e.g. "XAUUSD, sell 0.10", "2615.40 -> 2602.10", timestamp, profit)
   - MT5 Mobile "History -> Deals" (rows showing symbol, buy/sell, "out" / "in/out", volume, price, profit — extract closing/profit deals as closed trades)
   - Indonesian MT5 locale ("beli" = BUY, "jual" = SELL) as well as English ("buy"/"long" = BUY, "sell"/"short" = SELL)
   - MT5 / MT4 Desktop Account History table
   - CRITICAL DOUBLE-ENTRY RULE: Traders often open multiple rapid positions ("tap-tap" / layering) with IDENTICAL or near-identical symbol, lotSize, entryPrice, stopLoss, takeProfit, exitPrice, and netProfit! Extract EVERY visible trade row separately in top-to-bottom order — NEVER merge, collapse, or skip duplicate-looking rows within a screenshot or across screenshots!
   - IGNORE summary header lines ("Profit:", "Deposit:", "Balance:", "Credit:", "Withdrawal:") and non-trade ledger rows ("balance", "deposit", "credit", "withdrawal") and unfilled "canceled" pending orders.
2. EXACT NUMERIC & SIGN FIDELITY (ZERO SILENT ERRORS):
   - Left: symbol + direction + lot, e.g. "XAUUSD, sell 0.10", "XAUUSDm, buy 0.05", "GOLD, beli 0.10"
   - Prices: "2615.40 -> 2602.10" -> entryPrice BEFORE "->", exitPrice AFTER "->". Copy EVERY digit and decimal accurately (never drop a digit or decimal!).
   - Profit Sign: Inspect BOTH the "-" / "−" prefix AND font color (red = negative loss, blue/green = positive profit). If a BUY exited lower than entry (or SELL exited higher than entry) and text is red/loss, netProfit MUST be negative (e.g. -45.20)!
   - Top-right of row: timestamp like "2026.11.14 14:22:10" (closeDateTime — ALWAYS include seconds ":ss" when visible!).
   - Expanded row details (if visible): "S / L:" -> stopLoss, "T / P:" -> takeProfit, "Open:" -> openDateTime (include ":ss" if visible), "Swap:" -> swap, "Commission:"/"Fee:" -> commission, "ID:"/"#12345" -> ticketId.
3. READING DESKTOP MT5 ACCOUNT HISTORY TABLE:
   - Map columns: Time (open), Position/Order/Ticket (ticketId), Symbol (instrument), Type (buy->BUY, sell->SELL), Volume (lotSize), Open Price (entryPrice), S/L (stopLoss), T/P (takeProfit), Close Time (closeDateTime), Close Price (exitPrice), Commission, Swap, Profit (netProfit).
4. CLOSE TYPE DETECTION (TP / SL / Manual):
   - "TP": comment/tag shows "[tp]", OR T/P badge is green/highlighted, OR exitPrice closely matches takeProfit.
   - "SL": comment/tag shows "[sl]", OR S/L badge is red/highlighted, OR exitPrice closely matches stopLoss.
   - "Manual": otherwise (closed manually by trader).
5. FORMATTING${isBatch ? ' & IMAGE ATTRIBUTION' : ''}:
   - ${isBatch ? `Set "imageIndex" strictly to the integer 0..${resolvedImages.length - 1} matching the screenshot containing that trade row.` : 'Set "imageIndex" to 0.'}
   - Return empty string "" (NEVER literal "null") when ticketId, openDateTime, closeDateTime, or notes are not visible.
   - Output openDateTime / closeDateTime in "YYYY-MM-DD HH:mm:ss" when seconds are visible (or "YYYY-MM-DD HH:mm" if seconds are not shown).
   - Never invent trades that are not visibly printed on screen.`;

    const contentParts: any[] = [];
    if (isBatch) {
      for (const img of resolvedImages) {
        contentParts.push(`Screenshot [imageIndex=${img.index}]:`);
        contentParts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.base64Data,
          },
        });
      }
    } else {
      contentParts.push({
        inlineData: {
          mimeType: resolvedImages[0].mimeType,
          data: resolvedImages[0].base64Data,
        },
      });
    }
    contentParts.push(prompt);

    const candidateModels = MT5_HISTORY_MODEL_CASCADE;
    let winningResult: ReturnType<typeof parseAndNormalizeMt5HistoryResponse> | null = null;
    let usedModel = '';
    let confirmedEmptyModel = '';
    const mt5CascadeStartMs = Date.now();
    const MAX_MT5_WALL_MS = 24_000;
    const mt5Failures: Array<{ model: string; code: string; summary: string }> = [];

    for (let pass = 0; pass < 1; pass++) {

      for (const model of candidateModels) {
        if (MAX_MT5_WALL_MS - (Date.now() - mt5CascadeStartMs) < 2500) break;
        for (let keyIdx = 0; keyIdx < scannerApiKeys.length; keyIdx++) {
          const remainingWallMs = MAX_MT5_WALL_MS - (Date.now() - mt5CascadeStartMs);
          if (remainingWallMs < 2500) break;
          const cooldownKey = `${keyIdx}:${model}`;
          const cooldownEntry = quotaCooldownUntilByModel.get(cooldownKey);
          if (cooldownEntry && Date.now() < cooldownEntry.until) {
            mt5Failures.push({
              model,
              code: cooldownEntry.code,
              summary: 'Cooldown cache active',
            });
            continue;
          }

          const ai = new GoogleGenAI({
            apiKey: scannerApiKeys[keyIdx],
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              },
              retryOptions: { attempts: 1 },
            },
          });

          try {
            const response = await withTimeoutAbort(
              (abortSignal) =>
                ai.models.generateContent({
                  model,
                  contents: contentParts,
                  config: {
                    abortSignal,
                    ...(model === 'gemini-4-hydrogen'
                      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                      : {}),
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        detected: {
                          type: Type.BOOLEAN,
                          description: 'True if at least one closed MT5/MT4 trade row is visible',
                        },
                        source: {
                          type: Type.STRING,
                          description: 'MT5_HISTORY_MOBILE, MT5_HISTORY_DESKTOP, or MT4_HISTORY',
                        },
                        trades: {
                          type: Type.ARRAY,
                          description: 'All visible closed trade rows ordered top-to-bottom as shown in screenshots',
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              imageIndex: {
                                type: Type.INTEGER,
                                description: '0-based index of the screenshot containing this row (0 for single screenshot)',
                              },
                              ticketId: { type: Type.STRING, description: 'MT5 ticket/deal/position ID if visible, else empty string' },
                              instrument: { type: Type.STRING, description: 'Clean symbol e.g. XAUUSD, EURUSD, BTCUSD' },
                              position: { type: Type.STRING, description: 'BUY or SELL' },
                              lotSize: { type: Type.NUMBER, description: 'Volume / lot size e.g. 0.10' },
                              entryPrice: { type: Type.NUMBER, description: 'Entry / Open price before ->' },
                              exitPrice: { type: Type.NUMBER, description: 'Exit / Close price after ->' },
                              stopLoss: { type: Type.NUMBER, description: 'S/L price if shown, else null' },
                              takeProfit: { type: Type.NUMBER, description: 'T/P price if shown, else null' },
                              commission: { type: Type.NUMBER, description: 'Commission fee amount if shown, else 0' },
                              swap: { type: Type.NUMBER, description: 'Swap amount if shown (signed), else 0' },
                              netProfit: { type: Type.NUMBER, description: 'Realized profit/loss on the row (negative if loss / red)' },
                              openDateTime: { type: Type.STRING, description: 'Open timestamp YYYY-MM-DD HH:mm:ss (or HH:mm if no seconds) if visible, else empty string' },
                              closeDateTime: { type: Type.STRING, description: 'Close timestamp YYYY-MM-DD HH:mm:ss (or HH:mm if no seconds) if visible, else empty string' },
                              closeType: { type: Type.STRING, description: 'TP, SL, or Manual' },
                              notes: { type: Type.STRING, description: 'Optional visible row tag e.g. [tp], [sl], or empty string' },
                            },
                            required: ['imageIndex', 'instrument', 'position'],
                          },
                        },
                      },
                      required: ['detected', 'trades'],
                    },
                  },
                }),
              Math.min(isBatch ? 12_000 : 7_500, remainingWallMs),
              `MT5 Scan (${model})`
            );

            if (response && response.text) {
              const candidate = parseAndNormalizeMt5HistoryResponse(
                response.text,
                resolvedImages.length - 1
              );
              if (candidate.normalizedTrades.length > 0) {
                winningResult = candidate;
                usedModel = model;
                break;
              }
              if (candidate.explicitNoTrades && !confirmedEmptyModel) {
                confirmedEmptyModel = model;
              }
              mt5Failures.push({
                model,
                code: 'EMPTY_RESPONSE',
                summary: candidate.parsedValidArray ? 'Model returned 0 trade rows' : 'Truncated or invalid JSON output',
              });
            } else {
              mt5Failures.push({ model, code: 'EMPTY_RESPONSE', summary: 'Empty response text' });
            }
          } catch (err: any) {
            const classified = classifyGeminiFailure(err);
            mt5Failures.push({ model, code: classified.code, summary: classified.summary });
            if (classified.code === 'QUOTA_429' || classified.code === 'MODEL_404') {
              quotaCooldownUntilByModel.set(cooldownKey, {
                code: classified.code,
                until: Date.now() + 20 * 60 * 1000,
              });
            } else if (classified.code === 'SERVER_503' || classified.code === 'TIMEOUT') {
              for (let k = 0; k < scannerApiKeys.length; k++) {
                quotaCooldownUntilByModel.set(`${k}:${model}`, {
                  code: classified.code,
                  until: Date.now() + 30 * 1000,
                });
              }
              break;
            }
          }
        }
        if (winningResult) break;
      }
      if (winningResult) break;
    }

    if (!winningResult) {
      const hasRealModelFailure = mt5Failures.some((f) => f.code !== 'EMPTY_RESPONSE');
      if (confirmedEmptyModel && !hasRealModelFailure) {
        res.json({
          success: true,
          data: {
            detected: false,
            source: 'MT5_HISTORY',
            trades: [],
            modelUsed: confirmedEmptyModel,
          },
        });
        return;
      }
      res.status(200).json(buildScanFailureResponse(mt5Failures, true));
      return;
    }

    console.log(
      `[MT5HistoryExtract] model=${usedModel}, images=${resolvedImages.length}, normalized=${winningResult.normalizedTrades.length}`
    );

    res.json({
      success: true,
      data: {
        detected: true,
        source: winningResult.source,
        trades: winningResult.normalizedTrades,
        modelUsed: usedModel || 'gemini-3.1-flash-lite',
      },
    });
  } catch (error: any) {
    const compactMsg = String(error?.message || error || 'Unknown error').replace(/\s+/g, ' ').slice(0, 240);
    console.warn('[MT5HistoryExtract] Error:', compactMsg);
    res.status(500).json({
      success: false,
      error: error?.message || 'Terjadi kesalahan saat memindai riwayat MT5.',
    });
  }
});

// ============================================================================
// TRADE NEWS & MACRO BIAS (XAU/USD) — ISOLATED QUOTA & FREE PUBLIC DATA FEEDER
// ============================================================================

const newsQuotaCooldownUntilByModel = new Map<string, number>();
// Separate cooldown map for googleSearch grounding calls so grounding 429s never block generateContent synthesis
const newsGroundingQuotaCooldownUntilByModel = new Map<string, number>();

type SanitizedNewsAiErrorCode =
  | 'NO_API_KEY'
  | 'KEY_INVALID'
  | 'QUOTA_429'
  | 'MODEL_404'
  | 'TIMEOUT'
  | 'SERVER_503'
  | 'BAD_REQUEST_400'
  | 'INVALID_JSON'
  | 'EMPTY_RESPONSE'
  | 'COOLDOWN_ACTIVE'
  | 'INTERNAL_ERROR'
  | 'UNKNOWN';

function resolveNewsAiErrorCode(
  failures: Array<{ model: string; code: string }>,
  skippedByCooldownCount: number
): SanitizedNewsAiErrorCode {
  if (failures.length === 0) {
    return skippedByCooldownCount > 0 ? 'COOLDOWN_ACTIVE' : 'EMPTY_RESPONSE';
  }
  const priority: SanitizedNewsAiErrorCode[] = [
    'KEY_INVALID',
    'QUOTA_429',
    'MODEL_404',
    'TIMEOUT',
    'SERVER_503',
    'BAD_REQUEST_400',
    'INVALID_JSON',
    'EMPTY_RESPONSE',
  ];
  for (const code of priority) {
    if (failures.some((f) => f.code === code)) return code;
  }
  return 'UNKNOWN';
}
let cachedMacroFeeds: {
  fetchedAt: number;
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: {
    dxy: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil: IntermarketAssetPulse;
    us10y: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
    rbobGasoline?: RbobGasolinePulse;
    creditSpread?: CreditSpreadPulse;
    realYieldProxy?: RealYieldProxyPulse;
    fredMacro?: FredMacroStructuralPulse;
  };
  breakingNews: BreakingNewsHeadline[];
  rssFeedHealth?: RssFeedHealthStatus;
  cmeFedWatch: CmeFedWatchState;
  officialMacroDigest?: OfficialFedBlsDigest;
} | null = null;

let lastServerMacroSnapshot: MacroNewsSnapshot | null = null;
let cachedCmeFedWatch: { fetchedAt: number; data: CmeFedWatchState } | null = null;

function getFallbackCalendarEvents(): MacroCalendarEvent[] {
  // Zero-Mock Policy: Never return fake/hardcoded calendar numbers.
  return [];
}

function parseServerForexFactoryXml(xmlText: string): any[] {
  if (!xmlText || !xmlText.includes('<event>')) return [];
  const items: any[] = [];
  const cleanTag = (block: string, tag: string): string => {
    const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    if (!m || !m[1]) return '';
    return m[1]
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim();
  };

  const eventBlocks = xmlText.match(/<event>[\s\S]*?<\/event>/gi) || [];
  for (const block of eventBlocks) {
    const title = cleanTag(block, 'title');
    const country = cleanTag(block, 'country');
    const datePart = cleanTag(block, 'date');
    const timePart = cleanTag(block, 'time');
    const impact = cleanTag(block, 'impact');
    const forecast = cleanTag(block, 'forecast');
    const previous = cleanTag(block, 'previous');
    const actual = cleanTag(block, 'actual');
    if (!title || !country) continue;

    let isoDate = datePart;
    const dateMatch = datePart.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (dateMatch) {
      const [, mm, dd, yyyy] = dateMatch;
      const timeMatch = timePart.match(/^(\d{1,2}):(\d{2})(am|pm)$/i);
      if (timeMatch) {
        let hours = parseInt(timeMatch[1], 10);
        const minutes = parseInt(timeMatch[2], 10);
        const ampm = timeMatch[3].toLowerCase();
        if (ampm === 'pm' && hours < 12) hours += 12;
        if (ampm === 'am' && hours === 12) hours = 0;
        const pad = (n: number) => String(n).padStart(2, '0');
        isoDate = `${yyyy}-${mm}-${dd}T${pad(hours)}:${pad(minutes)}:00Z`;
      } else {
        isoDate = usEasternWallTimeToUtcIso(parseInt(yyyy, 10), parseInt(mm, 10), parseInt(dd, 10), 8, 30);
      }
    }

    items.push({ title, country, date: isoDate, impact, forecast, previous, actual });
  }
  return items;
}

async function fetchSingleForexFactoryFeed(url: string, xmlUrl?: string): Promise<any[]> {
  // 1. Direct server fetch (fastest in Node.js)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const parsed = await res.json();
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Try multi-proxy fallbacks
  }

  const encoded = encodeURIComponent(url);
  const proxyCandidates = [
    { type: 'raw', target: `https://api.codetabs.com/v1/proxy?quest=${encoded}` },
    { type: 'raw', target: `https://corsproxy.io/?url=${encoded}` },
    { type: 'allorigins_get', target: `https://api.allorigins.win/get?url=${encoded}` },
  ];

  for (const p of proxyCandidates) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(p.target, {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) continue;
      if (p.type === 'allorigins_get') {
        const wrapper = await res.json();
        if (wrapper && typeof wrapper.contents === 'string') {
          const parsed = JSON.parse(wrapper.contents);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } else {
        const parsed = await res.json();
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Try next proxy
    }
  }

  // XML fallback
  if (xmlUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(xmlUrl, {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/xml, text/xml',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const xmlText = await res.text();
        const parsedXml = parseServerForexFactoryXml(xmlText);
        if (parsedXml.length > 0) return parsedXml;
      }
    } catch {
      // ignore
    }
  }

  return [];
}

/**
 * Backup internet fetcher using Gemini Google Search Grounding (`googleSearch`)
 * if all direct and public proxy routes to ForexFactory are rate-limited or blocked.
 * Strictly returns ONLY verified real events from search results (never invents figures).
 */
async function fetchForexFactoryCalendarViaGoogleSearch(): Promise<any[]> {
  const newsApiKey = getNewsGeminiApiKeys()[0] || '';
  if (!newsApiKey) return [];

  const candidateModels = NEWS_MODEL_CASCADE;

  const ai = new GoogleGenAI({
    apiKey: newsApiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: 1 },
    },
  });

  const todayIso = new Date().toISOString().slice(0, 10);
  const usTz = getUsEasternTimezoneInfo();
  const sampleStandardUtc = usTz.isDst ? '12:30:00Z' : '13:30:00Z';
  const sampleFomcUtc = usTz.isDst ? '18:00:00Z' : '19:00:00Z';
  const calendarPrompt = `Today is ${todayIso}. Active US Eastern Timezone is ${usTz.abbr} (UTC${usTz.offsetIso}): standard 08:30 AM ET US releases equal ${sampleStandardUtc} (${usTz.standardDataWibLabel}) and 02:00 PM ET FOMC decisions equal ${sampleFomcUtc} (${usTz.fomcDecisionWibLabel}).
Search the live web (ForexFactory / Investing.com US economic calendar for this week and next week) for upcoming and recent USD High-Impact, Medium-Impact, and key quantitative Low-Impact economic releases (such as CPI, Core CPI, PPI, Core PPI, NFP, Unemployment Rate, Average Hourly Earnings, FOMC, PCE, Core PCE, GDP, Retail Sales, ISM Manufacturing/Services PMI & Prices, Flash/Final Manufacturing & Services PMI, ADP Non-Farm Employment Change, Unemployment Claims, JOLTS, Challenger Job Cuts, Chicago PMI, Durable Goods, Factory Orders, Personal Spending/Income, Import Prices). Exclude Fed speeches and oil/gas inventory reports.
Return ONLY a valid JSON array (no markdown fences) where each object has:
{ "title": string, "country": "USD", "date": "ISO-8601 UTC timestamp matching exact US ${usTz.abbr} release time, e.g. ${todayIso}T${sampleStandardUtc}", "impact": "High" | "Medium" | "Low", "previous": string, "forecast": string, "actual": string }
CRITICAL RULE: Do NOT invent or fabricate numbers. Only include events whose exact Previous and Forecast (and Actual if released) are verified from live search results. If no verified calendar figures are found, return [].`;

  for (const model of candidateModels) {
    const cooldownUntil = newsGroundingQuotaCooldownUntilByModel.get(model) || 0;
    if (Date.now() < cooldownUntil) continue;

    try {
      const response = await withTimeoutAbort(
        (abortSignal) =>
          ai.models.generateContent({
            model,
            contents: calendarPrompt,
            config: {
              abortSignal,
              tools: [{ googleSearch: {} }],
            },
          }),
        12_000,
        `FF Calendar Search (${model})`
      );

      const text = (response?.text || '').trim();
      if (!text) continue;
      const clean = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const firstBracket = clean.indexOf('[');
      const lastBracket = clean.lastIndexOf(']');
      if (firstBracket === -1 || lastBracket === -1 || lastBracket <= firstBracket) continue;
      const parsed = JSON.parse(clean.slice(firstBracket, lastBracket + 1));
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (err: any) {
      if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
        newsGroundingQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
      }
      continue;
    }
  }
  return [];
}

async function fetchServerYahooRawQuote(
  yahooTicker: string
): Promise<{
  price: number | null;
  previousClose: number | null;
  regularMarketTimeSec: number | null;
  intradayBarCount: number;
  bars: IntradayOhlcBar[];
}> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const encodedTicker = encodeURIComponent(yahooTicker);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=5m&range=5d&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const meta = result?.meta;
      if (meta) {
        const timestamps: any[] = result?.timestamp || [];
        const quote0 = result?.indicators?.quote?.[0] || {};
        const rawCloses: any[] = quote0.close || [];
        const rawHighs: any[] = quote0.high || [];
        const rawLows: any[] = quote0.low || [];
        const bars: IntradayOhlcBar[] = [];
        let intradayBarCount = 0;
        for (let i = 0; i < rawCloses.length; i++) {
          const c = Number(rawCloses[i]);
          const h = Number(rawHighs[i]);
          const l = Number(rawLows[i]);
          const ts = Number(timestamps[i]);
          if (Number.isFinite(c) && c > 0) {
            intradayBarCount += 1;
            if (!Number.isFinite(ts) || isMarketDay(ts, { useUtc: true, enforceFridayCloseUtc: true })) {
              bars.push({
                ts: Number.isFinite(ts) ? ts : 0,
                high: Number.isFinite(h) && h > 0 ? Math.max(h, c) : c,
                low: Number.isFinite(l) && l > 0 ? Math.min(l, c) : c,
                close: c,
              });
            }
          }
        }
        const regPrice = Number(meta.regularMarketPrice);
        const regTimeSec = Number(meta.regularMarketTime);
        const dailyPrev = Number(meta.previousClose ?? meta.regularMarketPreviousClose);
        let prev = dailyPrev;
        if (!Number.isFinite(prev) || prev <= 0) {
          const latestDay =
            timestamps.length > 0
              ? new Date(Number(timestamps[timestamps.length - 1]) * 1000).toISOString().slice(0, 10)
              : '';
          for (let i = rawCloses.length - 1; i >= 0; i--) {
            const c = Number(rawCloses[i]);
            const ts = Number(timestamps[i]);
            if (!Number.isFinite(c) || c <= 0) continue;
            const barDay = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : '';
            if (latestDay && barDay && barDay < latestDay) {
              prev = c;
              break;
            }
          }
          if (!Number.isFinite(prev) || prev <= 0) {
            prev = Number(meta.chartPreviousClose);
          }
        }
        return {
          price: Number.isFinite(regPrice) && regPrice > 0 ? regPrice : null,
          previousClose: Number.isFinite(prev) && prev > 0 ? prev : null,
          regularMarketTimeSec: Number.isFinite(regTimeSec) && regTimeSec > 0 ? regTimeSec : null,
          intradayBarCount,
          bars,
        };
      }
    }
  } catch {
    // ignore
  }
  return { price: null, previousClose: null, regularMarketTimeSec: null, intradayBarCount: 0, bars: [] };
}

/**
 * Automatic Real-Time Backup from Bond & Futures Markets (`ZQ=F` 30-Day Fed Funds Futures & `^IRX` 13-Week T-Bill):
 * Calculates `Implied Fed Funds Rate = 100 - harga ZQ=F` and FOMC Desember 2026 probabilities
 * whenever Google Search Grounding for CME FedWatch is rate-limited or web search snippets omit the table.
 */
async function fetchServerYahooFedFundsAndTbillQuotes(
  us10yPulse?: IntermarketAssetPulse
): Promise<CmeFedWatchState> {
  try {
    const [zqQuote, irxQuote, us2yPulse] = await Promise.all([
      fetchServerYahooRawQuote('ZQ=F'),
      fetchServerYahooRawQuote('^IRX'),
      fetchServerUs02yPulse(),
    ]);

    return computeImpliedFedWatchFromMarketQuotes({
      zqFuturesPrice: zqQuote.price,
      zqPreviousClose: zqQuote.previousClose,
      irxYield: irxQuote.price,
      irxPreviousClose: irxQuote.previousClose,
      us2yYield: us2yPulse.isAvailable ? us2yPulse.price : null,
      us10yYield: us10yPulse?.isAvailable !== false ? (us10yPulse?.price ?? null) : null,
      us10yChangePercent: us10yPulse?.isAvailable !== false ? (us10yPulse?.changePercent ?? 0) : 0,
    });
  } catch {
    return createUnavailableFedWatchState();
  }
}

/**
 * Live CME FedWatch Tool fetcher via Gemini Google Search Grounding (`googleSearch`)
 * targeting the next official upcoming FOMC meeting (automatically rolled over after 15:00 ET
 * on each meeting's decision day), with automatic real-time fallback to live 30-Day Fed Funds
 * Futures (`ZQ=F`, `100 - price`) and 13-Week T-Bill (`^IRX`) quotes.
 */
async function fetchLiveCmeFedWatchWithGrounding(
  forceRefresh = false,
  us10yPulse?: IntermarketAssetPulse
): Promise<CmeFedWatchState> {
  if (
    cachedCmeFedWatch &&
    cachedCmeFedWatch.data.isAvailable &&
    !isFedWatchMeetingStale(cachedCmeFedWatch.data) &&
    ((!forceRefresh && Date.now() - cachedCmeFedWatch.fetchedAt < 4 * 60 * 60 * 1000) ||
      (forceRefresh && Date.now() - cachedCmeFedWatch.fetchedAt < 15 * 60 * 1000))
  ) {
    return cachedCmeFedWatch.data;
  }

  // Pull live ZQ=F & ^IRX quotes in parallel as automatic real-time bond/futures backup
  const futuresBackupPromise = fetchServerYahooFedFundsAndTbillQuotes(us10yPulse);

  const newsApiKey = getNewsGeminiApiKeys()[0] || '';

  if (!newsApiKey) {
    const backup = await futuresBackupPromise;
    if (backup.isAvailable) {
      cachedCmeFedWatch = { fetchedAt: Date.now(), data: backup };
      return backup;
    }
    return cachedCmeFedWatch?.data?.isAvailable && !isFedWatchMeetingStale(cachedCmeFedWatch.data)
      ? cachedCmeFedWatch.data
      : backup;
  }

  const candidateModels = NEWS_MODEL_CASCADE;

  const ai = new GoogleGenAI({
    apiKey: newsApiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: 1 },
    },
  });

  const upcomingFomc = getUpcomingFomcMeetingInfo();
  const todayIso = new Date().toISOString().slice(0, 10);
  const fedWatchPrompt = `Today is ${todayIso}. Search for the latest CME FedWatch Tool target rate probabilities STRICTLY for the NEXT upcoming FOMC meeting: ${upcomingFomc.searchPhraseEn} / ${upcomingFomc.labelId} (decision scheduled at ${upcomingFomc.decisionIso}, 14:00 US ${upcomingFomc.etAbbr}).
IMPORTANT: Do NOT return probabilities from any past/already-completed FOMC meeting. Only return probabilities for ${upcomingFomc.searchPhraseEn}.
Extract the exact percentages (with 1 decimal place, e.g. XX.X) for:
- Rate Hike (+25 bps or more): hikeProbability
- Hold (Unchanged): holdProbability
- Rate Cut (-25 bps or more): cutProbability
- Target Meeting: "${upcomingFomc.labelId}"

Return ONLY a valid JSON object (no markdown fences) with these exact fields:
{
  "isAvailable": boolean,
  "fomcMeetingDate": "string (must be '${upcomingFomc.labelId}')",
  "targetRateRange": "string (current or target federal funds rate range e.g. '450-475 bps' or '')",
  "hikeProbability": number or null (0 to 100, probability of Rate Hike +25 bps or more),
  "holdProbability": number or null (0 to 100, probability of Hold / Unchanged),
  "cutProbability": number or null (0 to 100, probability of Rate Cut -25 bps or more),
  "hawkishShiftDetected": boolean (true if probabilities shifted toward Rate Hike / Hold)
}
CRITICAL RULE: Do not invent numbers. If search results do not contain the exact percentage figures for ${upcomingFomc.searchPhraseEn}, set "isAvailable": false so our live 30-Day Fed Funds Futures (ZQ=F) and ^IRX calculator provides the real-time implied rate probabilities.`;

  for (const model of candidateModels) {
    const cooldownUntil = newsGroundingQuotaCooldownUntilByModel.get(model) || 0;
    if (Date.now() < cooldownUntil) continue;

    try {
      const response = await withTimeoutAbort(
        (abortSignal) =>
          ai.models.generateContent({
            model,
            contents: fedWatchPrompt,
            config: {
              abortSignal,
              tools: [{ googleSearch: {} }],
            },
          }),
        12_000,
        `CME FedWatch Grounding (${model})`
      );

      const rawText = (response?.text || '').trim();
      if (rawText) {
        const parsed = parseAiJsonResponse(rawText);
        const cutVal =
          parsed.cutProbability !== null && parsed.cutProbability !== undefined
            ? Number(parsed.cutProbability)
            : null;
        const holdVal =
          parsed.holdProbability !== null && parsed.holdProbability !== undefined
            ? Number(parsed.holdProbability)
            : null;
        const hikeVal =
          parsed.hikeProbability !== null && parsed.hikeProbability !== undefined
            ? Number(parsed.hikeProbability)
            : 0;

        if (
          parsed.isAvailable !== false &&
          cutVal !== null &&
          holdVal !== null &&
          Number.isFinite(cutVal) &&
          Number.isFinite(holdVal) &&
          cutVal + holdVal + (Number.isFinite(hikeVal) ? hikeVal : 0) > 0
        ) {
          const rawMeetingLabel =
            typeof parsed.fomcMeetingDate === 'string' && parsed.fomcMeetingDate.trim()
              ? parsed.fomcMeetingDate.trim()
              : upcomingFomc.labelId;
          // Reject stale/past FOMC meeting payloads from search results
          if (isFedWatchMeetingStale({ fomcMeetingDate: rawMeetingLabel })) {
            continue;
          }
          const futuresData = await futuresBackupPromise;
          const evaluated = evaluateCmeFedWatchScoring({
            isAvailable: true,
            fomcMeetingDate: upcomingFomc.labelId,
            targetRateRange: String(
              parsed.targetRateRange || parsed.targetRateBps || futuresData.targetRateRange || ''
            ),
            cutProbability: cutVal,
            holdProbability: holdVal,
            hikeProbability: Number.isFinite(hikeVal) ? hikeVal : 0,
            hawkishShiftDetected: Boolean(parsed.hawkishShiftDetected || (hikeVal ?? 0) >= 50),
            sourceLabel: `Sumber: CME FedWatch Grounding (${upcomingFomc.shortId})`,
            impliedFedFundsRate: futuresData.impliedFedFundsRate ?? null,
            zqFuturesPrice: futuresData.zqFuturesPrice ?? null,
            irxTbillYield: futuresData.irxTbillYield ?? null,
          });

          cachedCmeFedWatch = {
            fetchedAt: Date.now(),
            data: evaluated,
          };

          return evaluated;
        }
      }
    } catch (err: any) {
      if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
        newsGroundingQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
      }
      continue;
    }
  }

  const backup = await futuresBackupPromise;
  if (backup.isAvailable) {
    cachedCmeFedWatch = {
      fetchedAt: Date.now(),
      data: backup,
    };
    return backup;
  }
  return cachedCmeFedWatch?.data?.isAvailable ? cachedCmeFedWatch.data : backup;
}

interface TradingViewCalEvent {
  title?: string;
  indicator?: string;
  date?: string;
  actual?: number | null;
  forecast?: number | null;
  previous?: number | null;
  unit?: string;
  scale?: string;
}

let cachedTradingViewUsEvents: { fetchedAt: number; events: TradingViewCalEvent[] } | null = null;

async function fetchTradingViewUsEventsWindow(minMs: number, maxMs: number): Promise<TradingViewCalEvent[]> {
  if (cachedTradingViewUsEvents && Date.now() - cachedTradingViewUsEvents.fetchedAt < 2 * 60 * 1000) {
    return cachedTradingViewUsEvents.events;
  }
  try {
    const fromIso = new Date(minMs - 24 * 60 * 60 * 1000).toISOString();
    const toIso = new Date(maxMs + 24 * 60 * 60 * 1000).toISOString();
    const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=US`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(tvUrl, {
      cache: 'no-store',
      headers: {
        Origin: 'https://www.tradingview.com',
        Referer: 'https://www.tradingview.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return cachedTradingViewUsEvents?.events || [];
    const json = await res.json();
    const list: TradingViewCalEvent[] = Array.isArray(json?.result) ? json.result : [];
    if (list.length > 0) {
      cachedTradingViewUsEvents = { fetchedAt: Date.now(), events: list };
    }
    return list;
  } catch {
    return cachedTradingViewUsEvents?.events || [];
  }
}

function formatTradingViewActualString(
  rawActual: number,
  tvItem: TradingViewCalEvent,
  ffUnit: string
): { formatted: string; numericVal: number; unit: string } {
  const tvUnit = String(tvItem.unit || '').trim();
  const tvScale = String(tvItem.scale || '').trim();

  if (ffUnit === 'K' && !tvScale && Math.abs(rawActual) >= 1000) {
    const kVal = Number((rawActual / 1000).toFixed(1));
    return { formatted: `${kVal}K`, numericVal: kVal, unit: 'K' };
  }

  const effectiveUnit =
    tvUnit === '%'
      ? '%'
      : tvScale === 'K' || tvScale === 'M' || tvScale === 'B'
      ? tvScale
      : ffUnit || tvUnit || tvScale || '';

  return {
    formatted: `${rawActual}${effectiveUnit}`,
    numericVal: rawActual,
    unit: effectiveUnit,
  };
}

function matchTradingViewActualForEvent(
  ffTitle: string,
  ffDateIso: string,
  ffPreviousNum: number | null,
  ffUnit: string,
  tvEvents: TradingViewCalEvent[]
): { formatted: string; numericVal: number; unit: string } | null {
  const evMs = new Date(ffDateIso).getTime();
  if (!Number.isFinite(evMs) || evMs > Date.now() - 2 * 60 * 1000) return null;

  const t = ffTitle.toLowerCase();
  if (isFedSpeechEvent(ffTitle) || /bank holiday|speaks|press conference|minutes|statement/i.test(t)) {
    return null;
  }

  const ffIsCore = /\bcore\b/i.test(t);
  const ffIsMom = /\bm\/m\b/i.test(t);
  const ffIsYoy = /\by\/y\b/i.test(t);
  const ffIsQoq = /\bq\/q\b/i.test(t);

  let bestScore = 0;
  let bestCandidate: TradingViewCalEvent | null = null;

  for (const tv of tvEvents) {
    if (tv.actual === null || tv.actual === undefined || !Number.isFinite(Number(tv.actual))) continue;
    const tvMs = new Date(String(tv.date || '')).getTime();
    if (!Number.isFinite(tvMs) || Math.abs(tvMs - evMs) > 90 * 60 * 1000) continue;

    const tvTitle = String(tv.title || '').toLowerCase();
    const tvInd = String(tv.indicator || '').toLowerCase();
    const tvText = `${tvTitle} ${tvInd}`;
    const tvUnit = String(tv.unit || '').trim();
    const tvScale = String(tv.scale || '').trim();

    // Strict unit & scale compatibility
    if (ffUnit === '%' && (tvUnit !== '%' || Boolean(tvScale))) continue;
    if ((ffUnit === 'K' || ffUnit === 'M' || ffUnit === 'B') && tvUnit === '%') continue;

    // Strict period compatibility
    const tvIsMom = /\bmom\b|\bmm\b|\bm\/m\b/i.test(tvText);
    const tvIsYoy = /\byoy\b|\byy\b|\by\/y\b/i.test(tvText);
    const tvIsQoq = /\bqoq\b|\bqq\b|\bq\/q\b/i.test(tvText);
    if (ffIsMom && !tvIsMom) continue;
    if (ffIsYoy && !tvIsYoy) continue;
    if (ffIsQoq && !tvIsQoq) continue;

    // Strict Core vs Headline distinction
    const tvIsCore = /\bcore\b|ex\s*food|exfood|ex\s*autos|ex\s*transp/i.test(tvText);
    if (ffIsCore !== tvIsCore) continue;

    let score = 0;
    if (/\bcpi\b/i.test(t)) {
      if (tvText.includes('cleveland') || tvText.includes('cpi-w') || tvText.includes('nsa')) continue;
      if (tvText.includes('inflation rate') || tvText.includes('cpi')) score += 60;
    } else if (/\bppi\b/i.test(t)) {
      if (tvText.includes('machinery') || tvText.includes('trade services')) continue;
      if (tvText.includes('ppi') || tvText.includes('producer price')) score += 60;
    } else if (/\bpce\b/i.test(t)) {
      if (tvText.includes('pce') || tvText.includes('personal consumption')) score += 60;
    } else if (t.includes('unemployment claims') || t.includes('initial jobless claims')) {
      if (tvText.includes('continuing') || tvText.includes('4-week')) continue;
      if (tvText.includes('initial jobless') || tvText.includes('unemployment claims')) score += 70;
    } else if (t.includes('continuing claims') || t.includes('continuing jobless claims')) {
      if (tvText.includes('continuing jobless')) score += 70;
    } else if (t.includes('non-farm employment change') || t === 'nfp') {
      if (tvText.includes('non farm payrolls') || tvText.includes('nonfarm')) score += 70;
    } else if (t.includes('adp weekly')) {
      if (tvText.includes('adp') && tvText.includes('weekly')) score += 65;
    } else if (t.includes('adp non-farm') || t.includes('adp employment')) {
      if (!tvText.includes('weekly') && tvText.includes('adp')) score += 65;
    } else if (t.includes('unemployment rate')) {
      if (tvText.includes('unemployment rate')) score += 70;
    } else if (t.includes('average hourly earnings')) {
      if (tvText.includes('average hourly earnings')) score += 65;
    } else if (t.includes('retail sales')) {
      if (tvText.includes('retail sales')) score += 60;
    } else if (t.includes('gdp price index')) {
      if (tvText.includes('gdp price')) score += 65;
    } else if (/\bgdp\b/i.test(t)) {
      if (tvText.includes('gdp growth')) score += 65;
    } else if (t.includes('ism manufacturing pmi')) {
      if (tvText.includes('ism manufacturing pmi')) score += 70;
    } else if (t.includes('ism services pmi') || t.includes('ism non-manufacturing pmi')) {
      if (tvText.includes('ism services pmi') || tvText.includes('ism non-manufacturing pmi')) score += 70;
    } else if (t.includes('ism manufacturing prices')) {
      if (tvText.includes('ism manufacturing prices')) score += 70;
    } else if (t.includes('ism services prices')) {
      if (tvText.includes('ism services prices')) score += 70;
    } else if (t.includes('final manufacturing pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('flash') && tvText.includes('manufacturing') && tvText.includes('pmi')) {
        score += tvText.includes('final') ? 75 : 65;
      }
    } else if (t.includes('flash manufacturing pmi') || t.includes('s&p global manufacturing pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('final') && tvText.includes('manufacturing') && tvText.includes('pmi')) {
        score += tvText.includes('flash') ? 75 : 68;
      }
    } else if (t.includes('final services pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('flash') && tvText.includes('services') && tvText.includes('pmi')) {
        score += tvText.includes('final') ? 75 : 65;
      }
    } else if (t.includes('flash services pmi') || t.includes('s&p global services pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('final') && tvText.includes('services') && tvText.includes('pmi')) {
        score += tvText.includes('flash') ? 75 : 68;
      }
    } else if (t.includes('final composite pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('flash') && tvText.includes('composite') && tvText.includes('pmi')) {
        score += tvText.includes('final') ? 75 : 65;
      }
    } else if (t.includes('flash composite pmi') || t.includes('s&p global composite pmi')) {
      if (!tvText.includes('ism') && !tvText.includes('final') && tvText.includes('composite') && tvText.includes('pmi')) {
        score += tvText.includes('flash') ? 75 : 68;
      }
    } else if (t.includes('chicago pmi')) {
      if (tvText.includes('chicago pmi')) score += 70;
    } else if (t.includes('philly fed') || t.includes('philadelphia fed')) {
      if ((tvText.includes('philadelphia fed') || tvText.includes('philly fed')) && tvText.includes('manufacturing')) score += 70;
    } else if (t.includes('empire state')) {
      if (tvText.includes('empire state') && tvText.includes('manufacturing')) score += 70;
    } else if (t.includes('richmond') && t.includes('manufacturing')) {
      if (tvText.includes('richmond') && tvText.includes('manufacturing')) score += 70;
    } else if (t.includes('cb consumer confidence') || t === 'consumer confidence') {
      if (tvText.includes('consumer confidence')) score += 70;
    } else if (t.includes('uom consumer sentiment') || t.includes('michigan consumer sentiment')) {
      if (tvText.includes('michigan consumer sentiment') || tvText.includes('uom consumer sentiment')) score += 70;
    } else if (t.includes('uom inflation expectations') || t.includes('michigan inflation expectations')) {
      if (tvText.includes('michigan inflation') || tvText.includes('uom inflation')) score += 70;
    } else if (t.includes('durable goods')) {
      if (tvText.includes('durable goods')) score += 65;
    } else if (t.includes('factory orders')) {
      if (tvText.includes('factory orders')) score += 65;
    } else if (t.includes('personal spending')) {
      if (tvText.includes('personal spending')) score += 65;
    } else if (t.includes('personal income')) {
      if (tvText.includes('personal income')) score += 65;
    } else if (t.includes('import prices')) {
      if (tvText.includes('import prices')) score += 65;
    } else if (t.includes('export prices')) {
      if (tvText.includes('export prices')) score += 65;
    } else if (t.includes('challenger job cuts')) {
      if (tvText.includes('challenger')) score += 70;
    } else if (t.includes('unit labor costs')) {
      if (tvText.includes('unit labor')) score += 65;
    } else if (t.includes('nonfarm productivity') || t.includes('non-farm productivity')) {
      if (tvText.includes('productivity')) score += 65;
    } else if (t.includes('existing home sales')) {
      if (tvText.includes('existing home sales')) score += 65;
    } else if (t.includes('new home sales')) {
      if (tvText.includes('new home sales')) score += 65;
    } else if (t.includes('pending home sales')) {
      if (tvText.includes('pending home sales')) score += 65;
    } else if (t.includes('building permits')) {
      if (tvText.includes('building permits')) score += 65;
    } else if (t.includes('housing starts')) {
      if (tvText.includes('housing starts')) score += 65;
    } else if (t.includes('trade balance')) {
      if (tvText.includes('balance of trade') || tvText.includes('trade balance')) score += 65;
    } else if (t.includes('industrial production')) {
      if (tvText.includes('industrial production')) score += 65;
    } else if (t.includes('capacity utilization')) {
      if (tvText.includes('capacity utilization')) score += 65;
    } else if (t.includes('federal budget balance')) {
      if (tvText.includes('monthly budget') || tvText.includes('federal budget')) score += 65;
    } else if (t.includes('crude oil inventories')) {
      if (tvText.includes('eia crude oil stocks change')) score += 65;
    } else if (t.includes('natural gas storage')) {
      if (tvText.includes('eia natural gas storage')) score += 65;
    } else if (t.includes('jolts job openings')) {
      if (tvText.includes('jolts job openings')) score += 65;
    } else {
      const stopWords = new Set(['m/m', 'y/y', 'q/q', 'us', 'final', 'prelim', 'advance', 'revised']);
      const ffTokens = t.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !stopWords.has(w));
      const overlap = ffTokens.filter((w) => tvText.includes(w)).length;
      if (ffTokens.length > 0 && overlap >= Math.min(2, ffTokens.length)) {
        score += overlap * 26;
      }
    }

    if (score === 0) continue;

    // Bonus for exact timestamp and close previous number
    if (Math.abs(tvMs - evMs) <= 5 * 60 * 1000) score += 15;
    if (
      ffPreviousNum !== null &&
      tv.previous !== null &&
      tv.previous !== undefined &&
      Number.isFinite(Number(tv.previous))
    ) {
      const tvPrevNorm =
        ffUnit === 'K' && !tvScale && Math.abs(Number(tv.previous)) >= 1000
          ? Number(tv.previous) / 1000
          : Number(tv.previous);
      if (Math.abs(tvPrevNorm - ffPreviousNum) <= Math.max(0.2, Math.abs(ffPreviousNum) * 0.08)) {
        score += 15;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = tv;
    }
  }

  if (!bestCandidate || bestScore < 50) return null;
  return formatTradingViewActualString(Number(bestCandidate.actual), bestCandidate, ffUnit);
}

async function enrichMissingActualsViaServerGoogleNewsRss(
  events: MacroCalendarEvent[]
): Promise<MacroCalendarEvent[]> {
  if (!events || events.length === 0) return events;
  const nowMs = Date.now();
  const missingWireTargets = events.filter((ev) => {
    const evMs = new Date(ev.date).getTime();
    return (
      (ev.impact === 'High' ||
        ev.impact === 'Medium' ||
        isRelevantUsdMacroEvent({ title: ev.title, impact: ev.impact, country: 'USD' })) &&
      !isFedSpeechEvent(ev.title) &&
      (!ev.actual || !ev.actual.trim()) &&
      (ev.forecastNum !== null || ev.previousNum !== null) &&
      Number.isFinite(evMs) &&
      evMs <= nowMs - 30 * 1000 &&
      nowMs - evMs <= 72 * 60 * 60 * 1000
    );
  });

  if (missingWireTargets.length === 0) return events;

  const rssCacheByQuery = new Map<string, Array<{ title: string; pubDate: string; pubMs: number }>>();
  for (const ev of missingWireTargets) {
    const q = buildGoogleNewsRssQueryForMissingActual(ev.title);
    if (!q || rssCacheByQuery.has(q)) continue;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
      const res = await fetch(rssUrl, {
        cache: 'no-store',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept: 'application/rss+xml, application/xml, text/xml',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const xml = await res.text();
        rssCacheByQuery.set(q, parseGoogleNewsRssItemsFromXml(xml));
      } else {
        rssCacheByQuery.set(q, []);
      }
    } catch {
      rssCacheByQuery.set(q, []);
    }
  }

  return events.map((ev) => {
    if (ev.actual && ev.actual.trim()) return ev;
    const q = buildGoogleNewsRssQueryForMissingActual(ev.title);
    if (!q) return ev;
    const headlines = rssCacheByQuery.get(q) || [];
    const extracted = extractVerifiedActualFromWireHeadlines(headlines, ev, nowMs);
    if (!extracted) return ev;
    const evalResult = evaluateSingleEventForGold(
      ev.title,
      extracted.actualNum,
      ev.forecastNum,
      ev.previousNum
    );
    return {
      ...ev,
      actual: extracted.actual,
      actualNum: extracted.actualNum,
      eventBiasForGold: evalResult.bias,
      biasReasonId: evalResult.reasonId,
      biasReasonEn: evalResult.reasonEn,
      actualSource: 'TV_ENRICH',
    };
  });
}

async function enrichEventsWithTradingViewActuals(events: MacroCalendarEvent[]): Promise<MacroCalendarEvent[]> {
  if (!events || events.length === 0) return events;
  const nowMs = Date.now();
  const needsEnrich = events.some(
    (ev) =>
      (!ev.actual || !ev.actual.trim()) &&
      !isFedSpeechEvent(ev.title) &&
      (ev.forecastNum !== null || ev.previousNum !== null) &&
      new Date(ev.date).getTime() < nowMs - 2 * 60 * 1000
  );
  if (!needsEnrich) return events;

  const times = events.map((e) => new Date(e.date).getTime()).filter((t) => Number.isFinite(t));
  const minMs = times.length > 0 ? Math.min(...times) : nowMs - 7 * 86400000;
  const maxMs = times.length > 0 ? Math.max(...times) : nowMs + 7 * 86400000;
  const tvEvents = await fetchTradingViewUsEventsWindow(minMs, maxMs);

  let tvEnriched = events;
  if (tvEvents.length > 0) {
    tvEnriched = events.map((ev) => {
      const evMs = new Date(ev.date).getTime();
      if (!Number.isFinite(evMs) || evMs > nowMs - 2 * 60 * 1000) return ev;
      if (ev.actual && ev.actual.trim()) return ev;
      const matched = matchTradingViewActualForEvent(
        ev.title,
        ev.date,
        ev.previousNum,
        ev.unit,
        tvEvents
      );
      if (!matched) return ev;

      const evalResult = evaluateSingleEventForGold(
        ev.title,
        matched.numericVal,
        ev.forecastNum,
        ev.previousNum
      );
      return {
        ...ev,
        actual: matched.formatted,
        actualNum: matched.numericVal,
        unit: matched.unit || ev.unit,
        eventBiasForGold: evalResult.bias,
        biasReasonId: evalResult.reasonId,
        biasReasonEn: evalResult.reasonEn,
      };
    });
  }

  return enrichMissingActualsViaServerGoogleNewsRss(tvEnriched);
}

async function fetchForexFactoryUsdCalendar(): Promise<MacroCalendarEvent[]> {
  try {
    const [thisWeekList, nextWeekList] = await Promise.all([
      fetchSingleForexFactoryFeed(
        'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
        'https://nfs.faireconomy.media/ff_calendar_thisweek.xml'
      ),
      fetchSingleForexFactoryFeed(
        'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
        'https://nfs.faireconomy.media/ff_calendar_nextweek.xml'
      ),
    ]);

    let combinedRaw = [...thisWeekList, ...nextWeekList];
    const nowTs = Date.now();

    // Step A: Enrich missing past actuals using free public TradingView Economic Calendar API first (0 Gemini tokens)
    if (combinedRaw.length > 0) {
      const rawTimes = combinedRaw.map((i: any) => new Date(i.date || 0).getTime()).filter((t) => Number.isFinite(t));
      const tvEvents =
        rawTimes.length > 0
          ? await fetchTradingViewUsEventsWindow(Math.min(...rawTimes), Math.max(...rawTimes))
          : [];
      if (tvEvents.length > 0) {
        combinedRaw = combinedRaw.map((item: any) => {
          const evTs = new Date(item.date || 0).getTime();
          if (!Number.isFinite(evTs) || evTs > nowTs - 2 * 60 * 1000) return item;
          const currentAct = String(item.actual ?? '').trim();
          if (currentAct) return item;
          const prevParsed = parseMacroNumeric(String(item.previous ?? item.prev ?? ''));
          const fcstParsed = parseMacroNumeric(String(item.forecast ?? ''));
          const unit = fcstParsed.unit || prevParsed.unit || '';
          const matched = matchTradingViewActualForEvent(
            String(item.title || ''),
            String(item.date || ''),
            prevParsed.value,
            unit,
            tvEvents
          );
          return matched ? { ...item, actual: matched.formatted } : item;
        });
      }
    }

    const hasMissingPastActual = combinedRaw.some((item: any) => {
      const impact = String(item.impact || "").toLowerCase();
      const act = String(item.actual ?? "").trim();
      const evTs = new Date(item.date || 0).getTime();
      const hasNums = String(item.forecast ?? "").trim() || String(item.previous ?? item.prev ?? "").trim();
      const isEligibleImpact =
        impact === "high" ||
        (impact === "medium" && Number.isFinite(evTs) && nowTs - evTs <= 72 * 60 * 60 * 1000) ||
        (impact === "low" &&
          Number.isFinite(evTs) &&
          nowTs - evTs <= 72 * 60 * 60 * 1000 &&
          isRelevantUsdMacroEvent(item));
      return isEligibleImpact && !act && Boolean(hasNums) && !isFedSpeechEvent(String(item.title || "")) && !isNaN(evTs) && evTs < nowTs - 5 * 60 * 1000;
    });

    if (combinedRaw.length === 0) {
      // Fallback to Gemini Google Search Grounding if all direct & proxy feeds are blocked
      combinedRaw = await fetchForexFactoryCalendarViaGoogleSearch();
    } else if (hasMissingPastActual) {
      // Enrich past High-Impact releases whose actual values are still empty after TradingView
      const enrichedRaw = await fetchForexFactoryCalendarViaGoogleSearch();
      if (Array.isArray(enrichedRaw) && enrichedRaw.length > 0) {
        const enrichedByDay = new Map<string, string>();
        const enrichedPastByTitle = new Map<string, string>();
        for (const eItem of enrichedRaw) {
          const eAct = String(eItem.actual ?? "").trim();
          const eTs = new Date(eItem.date || 0).getTime();
          if (eAct && (!Number.isFinite(eTs) || eTs <= nowTs)) {
            const tKey = String(eItem.title || "").trim().toLowerCase();
            const dKey = Number.isFinite(eTs) ? new Date(eTs).toISOString().slice(0, 10) : "";
            if (dKey) enrichedByDay.set(`${tKey}|${dKey}`, eAct);
            if (!enrichedPastByTitle.has(tKey)) enrichedPastByTitle.set(tKey, eAct);
          }
        }
        combinedRaw = combinedRaw.map((item: any) => {
          const evTs = new Date(item.date || 0).getTime();
          // Strictly forbid populating actuals on future events
          if (!Number.isFinite(evTs) || evTs > nowTs - 60 * 1000) {
            return item;
          }
          const currentAct = String(item.actual ?? "").trim();
          if (!currentAct) {
            const tKey = String(item.title || "").trim().toLowerCase();
            const dKey = new Date(evTs).toISOString().slice(0, 10);
            const matchedAct = enrichedByDay.get(`${tKey}|${dKey}`) || enrichedPastByTitle.get(tKey);
            if (matchedAct) {
              return { ...item, actual: matchedAct };
            }
          }
          return item;
        });
      }
    }
    if (combinedRaw.length === 0) {
      return [];
    }

    const filtered = combinedRaw.filter((item: any) => isRelevantUsdMacroEvent(item));
    if (filtered.length === 0) {
      return [];
    }

    const seenKeys = new Set<string>();
    const dedupedRaw: any[] = [];
    for (const item of filtered) {
      const titleKey = String(item.title || '').trim().toLowerCase();
      let isoKey = String(item.date || '');
      try {
        const d = new Date(item.date);
        if (!isNaN(d.getTime())) {
          isoKey = d.toISOString().slice(0, 16);
        }
      } catch {
        // ignore
      }
      const uniqueKey = `${titleKey}|${isoKey}`;
      if (!seenKeys.has(uniqueKey)) {
        seenKeys.add(uniqueKey);
        dedupedRaw.push(item);
      }
    }

    dedupedRaw.sort((a: any, b: any) => {
      const ta = new Date(a.date || 0).getTime();
      const tb = new Date(b.date || 0).getTime();
      return (isNaN(ta) ? 0 : ta) - (isNaN(tb) ? 0 : tb);
    });

    const mappedResult: MacroCalendarEvent[] = dedupedRaw.slice(0, 90).map((item: any, idx: number) => {
      const title = String(item.title || '').trim();
      const previous = String(item.previous ?? item.prev ?? '').trim();
      const forecast = String(item.forecast ?? '').trim();
      const actual = String(item.actual ?? '').trim();

      const prevParsed = parseMacroNumeric(previous);
      const fcstParsed = parseMacroNumeric(forecast);
      const actParsed = parseMacroNumeric(actual);

      const rawImpact = String(item.impact || 'Medium').trim();
      const impact: 'High' | 'Medium' | 'Low' =
        rawImpact === 'High' ? 'High' : rawImpact === 'Low' ? 'Low' : 'Medium';

      const isoDate = item.date
        ? normalizeUsCalendarTimestampToUtcIso(String(item.date))
        : new Date().toISOString();

      const evMs = new Date(isoDate).getTime();
      const isReleased = Number.isFinite(evMs) && evMs <= Date.now() + 2 * 60 * 1000;
      const safeActual = isReleased ? actual : '';
      const safeActualNum = isReleased ? actParsed.value : null;

      const evalResult = evaluateSingleEventForGold(
        title,
        safeActualNum,
        fcstParsed.value,
        prevParsed.value
      );

      const isPrimary = isPrimaryHighImpactEvent({
        title,
        impact,
        country: 'USD',
      });

      return {
        id: `ff-live-${idx + 1}-${title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 14)}`,
        title,
        country: 'USD',
        date: isoDate,
        impact,
        previous: previous || '—',
        forecast: forecast || '—',
        actual: safeActual || '',
        previousNum: prevParsed.value,
        forecastNum: fcstParsed.value,
        actualNum: safeActualNum,
        unit: fcstParsed.unit || prevParsed.unit || actParsed.unit || '',
        pillar: classifyFomcPillar(title),
        isInverseIndicator: isInverseUsdIndicator(title),
        eventBiasForGold: evalResult.bias,
        biasReasonId: evalResult.reasonId,
        biasReasonEn: evalResult.reasonEn,
        isLiveFeed: true,
        eventCategory: isPrimary ? 'PRIMARY_HIGH_IMPACT' : 'SUPPORTING_REFERENCE',
      };
    });

    return enrichMissingActualsViaServerGoogleNewsRss(mappedResult);
  } catch {
    return [];
  }
}

async function fetchYahooAssetPulse(
  symbol: 'DXY' | 'USOIL' | 'US10Y' | 'US02Y',
  yahooTicker: string,
  name: string,
  _fallbackPrice: number,
  _fallbackPrevClose: number
): Promise<IntermarketAssetPulse> {
  let price = 0;
  let previousClose = 0;
  let hasLivePrice = false;
  let intradayBars: IntradayOhlcBar[] = [];

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const encodedTicker = encodeURIComponent(yahooTicker);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=5m&range=5d&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const meta = result?.meta;
      if (meta) {
        const timestamps: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
        const quote0 = result?.indicators?.quote?.[0] || {};
        const rawCloses: any[] = quote0.close || [];
        const rawHighs: any[] = quote0.high || [];
        const rawLows: any[] = quote0.low || [];
        const validCloses: number[] = [];
        for (let i = 0; i < rawCloses.length; i++) {
          const c = Number(rawCloses[i]);
          const h = Number(rawHighs[i]);
          const l = Number(rawLows[i]);
          const ts = Number(timestamps[i]);
          if (
            Number.isFinite(c) &&
            c > 0 &&
            (!Number.isFinite(ts) ||
              isMarketDay(ts, { useUtc: true, enforceFridayCloseUtc: true }))
          ) {
            validCloses.push(c);
            intradayBars.push({
              ts: Number.isFinite(ts) ? ts : 0,
              high: Number.isFinite(h) && h > 0 ? Math.max(h, c) : c,
              low: Number.isFinite(l) && l > 0 ? Math.min(l, c) : c,
              close: c,
            });
          }
        }
        const latestCandleClose = validCloses.length > 0 ? validCloses[validCloses.length - 1] : NaN;
        const regPrice = Number(meta.regularMarketPrice);
        const effectivePrice =
          Number.isFinite(regPrice) && regPrice > 0 ? regPrice : latestCandleClose;

        // Prioritize daily previousClose; when flat (0.00% change), keep dailyPrev instead of falling back to 5-day chartPrev
        const dailyPrev = Number(meta.previousClose ?? meta.regularMarketPreviousClose);
        const chartPrev = Number(meta.chartPreviousClose);
        let priorDayClose = NaN;
        if (!Number.isFinite(dailyPrev) || dailyPrev <= 0) {
          const regTimeSec = Number(meta.regularMarketTime);
          const latestDayKey =
            Number.isFinite(regTimeSec) && regTimeSec > 0
              ? new Date(regTimeSec * 1000).toISOString().slice(0, 10)
              : timestamps.length > 0
              ? new Date(Number(timestamps[timestamps.length - 1]) * 1000).toISOString().slice(0, 10)
              : '';
          for (let i = rawCloses.length - 1; i >= 0; i--) {
            const c = Number(rawCloses[i]);
            const ts = Number(timestamps[i]);
            if (
              !Number.isFinite(c) ||
              c <= 0 ||
              (typeof ts === 'number' && !isMarketDay(ts, { useUtc: true, enforceFridayCloseUtc: true }))
            ) {
              continue;
            }
            const barDay = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : '';
            if (latestDayKey && barDay && barDay < latestDayKey) {
              priorDayClose = c;
              break;
            }
          }
        }
        const prev =
          Number.isFinite(dailyPrev) && dailyPrev > 0
            ? dailyPrev
            : Number.isFinite(priorDayClose) && priorDayClose > 0
            ? priorDayClose
            : Number.isFinite(chartPrev) && chartPrev > 0
            ? chartPrev
            : effectivePrice;

        if (Number.isFinite(effectivePrice) && effectivePrice > 0) {
          price = effectivePrice;
          hasLivePrice = true;
          previousClose = prev;
        }
      }
    }
  } catch {
    // Feed unavailable
  }

  if (!hasLivePrice) {
    return {
      symbol,
      yahooTicker,
      name,
      price: 0,
      previousClose: 0,
      change: 0,
      changePercent: 0,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: `${name} sementara tidak tersedia — skor netral`,
      summaryEn: `${name} temporarily unavailable — neutral score`,
      updatedAt: new Date().toISOString(),
      isAvailable: false,
    };
  }

  const change = Number((price - previousClose).toFixed(3));
  const changePercent =
    previousClose > 0 ? Number(((change / previousClose) * 100).toFixed(2)) : 0;

  const direction: 'UP' | 'DOWN' | 'FLAT' =
    changePercent > 0.03 ? 'UP' : changePercent < -0.03 ? 'DOWN' : 'FLAT';

  let goldCorrelationEffect: IntermarketAssetPulse['goldCorrelationEffect'] = 'NEUTRAL';
  let summaryId = '';
  let summaryEn = '';

  if (symbol === 'DXY') {
    goldCorrelationEffect =
      direction === 'UP' ? 'BEARISH_GOLD' : direction === 'DOWN' ? 'BULLISH_GOLD' : 'NEUTRAL';
    summaryId =
      direction === 'UP'
        ? 'Dolar AS menguat → Tekanan korelasi negatif (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'Dolar AS melemah → Dukungan korelasi positif (BUY XAU/USD)'
        : 'DXY bergerak mendatar menjelang rilis data';
    summaryEn =
      direction === 'UP'
        ? 'US Dollar strengthening → Inverse headwind (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'US Dollar softening → Inverse tailwind (BUY XAU/USD)'
        : 'DXY consolidating ahead of macro release';
  } else if (symbol === 'US02Y') {
    goldCorrelationEffect =
      direction === 'UP' ? 'BEARISH_GOLD' : direction === 'DOWN' ? 'BULLISH_GOLD' : 'NEUTRAL';
    summaryId =
      direction === 'UP'
        ? 'Imbal hasil Treasury 2Y naik → Sensitivitas suku bunga Fed Hawkish (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'Imbal hasil Treasury 2Y turun → Pelonggaran ekspektasi suku bunga Fed (BUY XAU/USD)'
        : 'Yield 2Y stabil menunggu keputusan suku bunga Fed';
    summaryEn =
      direction === 'UP'
        ? '2Y Treasury Yield rising → Front-end Fed Hawkish sensitivity (SELL XAU/USD)'
        : direction === 'DOWN'
        ? '2Y Treasury Yield falling → Front-end rate easing expectation (BUY XAU/USD)'
        : '2Y Yield flat awaiting Fed interest rate decision';
  } else if (symbol === 'US10Y') {
    goldCorrelationEffect =
      direction === 'UP' ? 'BEARISH_GOLD' : direction === 'DOWN' ? 'BULLISH_GOLD' : 'NEUTRAL';
    summaryId =
      direction === 'UP'
        ? 'Imbal hasil Treasury 10Y naik → Konfirmasi tekanan SELL XAU/USD'
        : direction === 'DOWN'
        ? 'Imbal hasil Treasury 10Y turun → Konfirmasi dorongan BUY XAU/USD'
        : 'Yield 10Y stabil menunggu katalis Fed';
    summaryEn =
      direction === 'UP'
        ? '10Y Treasury Yield rising → Confirms SELL XAU/USD pressure'
        : direction === 'DOWN'
        ? '10Y Treasury Yield falling → Confirms BUY XAU/USD support'
        : '10Y Yield flat awaiting Fed catalyst';
  } else {
    // USOIL Dual-Channel Rule
    goldCorrelationEffect =
      changePercent >= 1.0
        ? 'BEARISH_GOLD'
        : changePercent <= -1.0
        ? 'BULLISH_GOLD'
        : 'NEUTRAL';
    summaryId =
      changePercent >= 1.0
        ? 'Oil melonjak → Inflation Channel (Fed Hawkish / Tekanan SELL Gold)'
        : changePercent <= -1.0
        ? 'Oil melandai → Tekanan inflasi energi mereda (Dukungan BUY Gold)'
        : 'Harga WTI stabil; pantau eskalasi Selat Hormuz / Timur Tengah';
    summaryEn =
      changePercent >= 1.0
        ? 'Oil surging → Inflation Channel active (Hawkish Fed / SELL Gold)'
        : changePercent <= -1.0
        ? 'Oil cooling → Energy inflation pressure eases (BUY Gold support)'
        : 'WTI Crude stable; monitor Strait of Hormuz / Middle East headlines';
  }

  const decimals = symbol === 'USOIL' ? 2 : 3;
  const reversalMeta = computeIntradaySpikeReversalFromBars({
    symbol,
    currentPrice: Number(price.toFixed(decimals)),
    bars: intradayBars,
  });

  return {
    symbol,
    yahooTicker,
    name,
    price: Number(price.toFixed(decimals)),
    previousClose: Number(previousClose.toFixed(decimals)),
    change,
    changePercent,
    direction,
    goldCorrelationEffect,
    summaryId,
    summaryEn,
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    ...reversalMeta,
  };
}

function buildServerUs02yPulse(params: {
  price: number;
  previousClose: number;
  yahooTicker?: string;
  bars?: IntradayOhlcBar[];
}): IntermarketAssetPulse {
  const { price, previousClose, yahooTicker = '2YY=F', bars = [] } = params;
  const cleanPrice = Number(price.toFixed(3));
  const cleanPrev = Number((previousClose > 0 ? previousClose : price).toFixed(3));
  const change = Number((cleanPrice - cleanPrev).toFixed(3));
  const changePercent = cleanPrev > 0 ? Number(((change / cleanPrev) * 100).toFixed(2)) : 0;
  const direction: 'UP' | 'DOWN' | 'FLAT' =
    changePercent > 0.03 ? 'UP' : changePercent < -0.03 ? 'DOWN' : 'FLAT';
  const goldCorrelationEffect: IntermarketAssetPulse['goldCorrelationEffect'] =
    direction === 'UP' ? 'BEARISH_GOLD' : direction === 'DOWN' ? 'BULLISH_GOLD' : 'NEUTRAL';
  const reversalMeta = computeIntradaySpikeReversalFromBars({
    symbol: 'US02Y',
    currentPrice: cleanPrice,
    bars,
  });
  return {
    symbol: 'US02Y',
    yahooTicker,
    name: 'US 2Y Treasury Yield',
    price: cleanPrice,
    previousClose: cleanPrev,
    change,
    changePercent,
    direction,
    goldCorrelationEffect,
    summaryId:
      direction === 'UP'
        ? 'Imbal hasil Treasury 2Y naik → Sensitivitas suku bunga Fed Hawkish (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'Imbal hasil Treasury 2Y turun → Pelonggaran ekspektasi suku bunga Fed (BUY XAU/USD)'
        : 'Yield 2Y stabil menunggu keputusan suku bunga Fed',
    summaryEn:
      direction === 'UP'
        ? '2Y Treasury Yield rising → Front-end Fed Hawkish sensitivity (SELL XAU/USD)'
        : direction === 'DOWN'
        ? '2Y Treasury Yield falling → Front-end rate easing expectation (BUY XAU/USD)'
        : '2Y Yield flat awaiting Fed interest rate decision',
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    ...reversalMeta,
  };
}

async function fetchServerFredDgs2Csv(): Promise<string> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3800);
    const res = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2', {
      cache: 'no-store',
      headers: { Accept: 'text/csv, text/plain' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  }
}

async function fetchServerUs02yPulse(): Promise<IntermarketAssetPulse> {
  const [primary2y, ztQuote] = await Promise.all([
    fetchServerYahooRawQuote('2YY=F'),
    fetchServerYahooRawQuote('ZT=F'),
  ]);

  const primaryAvailable =
    typeof primary2y.price === 'number' && Number.isFinite(primary2y.price) && primary2y.price > 0;
  const primaryFlatFrozen =
    primaryAvailable &&
    primary2y.intradayBarCount === 0 &&
    typeof primary2y.previousClose === 'number' &&
    Math.abs(primary2y.price! - primary2y.previousClose) < 0.0005;
  const primaryLaggingBehindZt =
    primaryAvailable &&
    typeof primary2y.regularMarketTimeSec === 'number' &&
    typeof ztQuote.regularMarketTimeSec === 'number' &&
    ztQuote.regularMarketTimeSec - primary2y.regularMarketTimeSec > 36 * 3600;

  if (!primaryAvailable || primaryFlatFrozen || primaryLaggingBehindZt) {
    const dgs2Csv = await fetchServerFredDgs2Csv();
    const dgs2 = parseFredLatestCsvValues(dgs2Csv);
    const baseYield = dgs2.latestValue ?? (primaryAvailable ? primary2y.price! : 0);
    const derived = deriveUs02yFromZtAndDgs2({
      baseYield,
      basePreviousYield: dgs2.previousValue,
      ztPrice: ztQuote.price ?? 0,
      ztPreviousClose: ztQuote.previousClose ?? 0,
    });
    if (derived && derived.price > 0) {
      const derivedBars =
        ztQuote.previousClose && ztQuote.bars.length > 0
          ? deriveUs02yIntradayYieldBarsFromZt({
              baseYield,
              ztPreviousClose: ztQuote.previousClose,
              ztBars: ztQuote.bars,
            })
          : [];
      return buildServerUs02yPulse({
        price: derived.price,
        previousClose: derived.previousClose,
        yahooTicker: ztQuote.price ? 'ZT=F / DGS2' : 'FRED:DGS2',
        bars: derivedBars,
      });
    }
  }

  if (primaryAvailable) {
    return buildServerUs02yPulse({
      price: primary2y.price!,
      previousClose: primary2y.previousClose ?? primary2y.price!,
      yahooTicker: '2YY=F',
      bars: primary2y.bars,
    });
  }

  return fetchYahooAssetPulse('US02Y', '2YY=F', 'US 2Y Treasury Yield', 0, 0);
}

async function fetchServerRbobGasolinePulse(): Promise<RbobGasolinePulse> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('RB=F')}?interval=1d&range=3mo&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return buildRbobGasolinePulseFromBars({ dailyCloses: [] });
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    const rawCloses: any[] = result?.indicators?.quote?.[0]?.close || [];
    const dailyCloses = rawCloses.map((c) => Number(c)).filter((c) => Number.isFinite(c) && c > 0);
    const regPrice = Number(meta?.regularMarketPrice);
    return buildRbobGasolinePulseFromBars({
      dailyCloses,
      currentPrice: Number.isFinite(regPrice) && regPrice > 0 ? regPrice : null,
    });
  } catch {
    return buildRbobGasolinePulseFromBars({ dailyCloses: [] });
  }
}

let cachedServerFredMacro: { fetchedAt: number; data: FredMacroStructuralPulse } | null = null;
const SERVER_FRED_TTL_MS = 15 * 60 * 1000;

async function fetchServerFredCsvText(seriesId: string): Promise<string | undefined> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'TradeVault-Research/1.0 (macro@tradevault.app)',
        Accept: 'text/csv, text/plain, */*',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return undefined;
    const txt = await res.text();
    return txt && txt.includes(',') ? txt : undefined;
  } catch {
    return undefined;
  }
}

async function fetchServerFredMacroStructuralPulse(
  forceRefresh = false
): Promise<FredMacroStructuralPulse> {
  if (
    !forceRefresh &&
    cachedServerFredMacro &&
    cachedServerFredMacro.data.isAvailable &&
    Date.now() - cachedServerFredMacro.fetchedAt < SERVER_FRED_TTL_MS
  ) {
    return cachedServerFredMacro.data;
  }

  const [walclCsv, hyOasCsv, breakeven10yCsv, realYield10yCsv, sofrCsv] = await Promise.all([
    fetchServerFredCsvText('WALCL'),
    fetchServerFredCsvText('BAMLH0A0HYM2'),
    fetchServerFredCsvText('T10YIE'),
    fetchServerFredCsvText('DFII10'),
    fetchServerFredCsvText('SOFR'),
  ]);

  const bundle = buildFredMacroStructuralBundle({
    walclCsv,
    hyOasCsv,
    breakeven10yCsv,
    realYield10yCsv,
    sofrCsv,
  });
  if (bundle.isAvailable) {
    cachedServerFredMacro = { fetchedAt: Date.now(), data: bundle };
  }
  return bundle;
}

let cachedServerOfficialDigest: { fetchedAt: number; data: OfficialFedBlsDigest } | null = null;
const SERVER_OFFICIAL_DIGEST_TTL_MS = 10 * 60 * 1000;

async function fetchServerGovFeedText(url: string, accept: string, timeoutMs = 6000): Promise<string | undefined> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'TradeVault-Research/1.0 (macro@tradevault.app)',
        Accept: accept,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return undefined;
    const text = await res.text();
    return text && text.length > 20 ? text : undefined;
  } catch {
    return undefined;
  }
}

async function fetchServerOfficialFedBlsDigest(
  forceRefresh = false
): Promise<OfficialFedBlsDigest> {
  if (
    !forceRefresh &&
    cachedServerOfficialDigest &&
    cachedServerOfficialDigest.data.isAvailable &&
    Date.now() - cachedServerOfficialDigest.fetchedAt < SERVER_OFFICIAL_DIGEST_TTL_MS
  ) {
    return cachedServerOfficialDigest.data;
  }

  const [monetaryXml, speechesXml, blsCpiAtomXml, blsLatestXml] = await Promise.all([
    fetchServerGovFeedText(
      'https://www.federalreserve.gov/feeds/press_monetary.xml',
      'application/rss+xml, application/xml, text/xml'
    ),
    fetchServerGovFeedText(
      'https://www.federalreserve.gov/feeds/speeches.xml',
      'application/rss+xml, application/xml, text/xml'
    ),
    fetchServerGovFeedText(
      'https://www.bls.gov/feed/cpi.rss',
      'application/atom+xml, application/xml, text/xml'
    ),
    fetchServerGovFeedText(
      'https://www.bls.gov/feed/bls_latest.rss',
      'application/rss+xml, application/xml, text/xml'
    ),
  ]);

  let fomcStatementHtml: string | undefined;
  if (monetaryXml) {
    const entries = parseOfficialFeedEntries(monetaryXml, 'Federal Reserve Monetary');
    const stmtEntry = entries.find((e) => /FOMC\s+statement/i.test(e.title)) || entries[0];
    if (
      stmtEntry?.link &&
      /federalreserve\.gov\/newsevents\/pressreleases\/monetary\d+[a-z]?\.htm/i.test(stmtEntry.link)
    ) {
      fomcStatementHtml = await fetchServerGovFeedText(
        stmtEntry.link,
        'text/html, application/xhtml+xml'
      );
    }
  }

  const digest = buildOfficialFedBlsDigest({
    monetaryXml,
    fomcStatementHtml,
    speechesXml,
    blsCpiAtomXml,
    blsLatestXml,
  });
  if (digest.isAvailable) {
    cachedServerOfficialDigest = { fetchedAt: Date.now(), data: digest };
  }
  return digest;
}

function mergeServerBreakingWithOfficialHeadlines(
  rssHeadlines: BreakingNewsHeadline[],
  digest?: OfficialFedBlsDigest | null
): BreakingNewsHeadline[] {
  const officialHeadlines = extractOfficialFedBlsHeadlines(digest);
  if (officialHeadlines.length === 0) return rssHeadlines;
  const seen = new Set<string>();
  const out: BreakingNewsHeadline[] = [];
  for (const item of [...officialHeadlines, ...(rssHeadlines || [])]) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 64);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, 24);
}

async function fetchServerTradeNewsStructuralExtras(forceRefresh = false): Promise<{
  rbobGasoline: RbobGasolinePulse;
  creditSpread: CreditSpreadPulse;
  realYieldProxy: RealYieldProxyPulse;
  fredMacro: FredMacroStructuralPulse;
}> {
  const [rbobGasoline, tipEtf, iefEtf, hygEtf, fredMacro] = await Promise.all([
    fetchServerRbobGasolinePulse(),
    fetchServerExtendedYahooAsset({ symbol: 'TIP', yahooTicker: 'TIP', name: 'TIPS Inflation-Protected Bond', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'IEF', yahooTicker: 'IEF', name: '7-10Y US Treasury ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'HYG', yahooTicker: 'HYG', name: 'High-Yield Corporate Credit ETF', category: 'CREDIT_STRESS', bullishWhenUp: false }),
    fetchServerFredMacroStructuralPulse(forceRefresh),
  ]);
  return {
    rbobGasoline,
    creditSpread: computeCreditSpreadPulse(hygEtf, iefEtf),
    realYieldProxy: computeRealYieldProxyPulse(tipEtf, iefEtf),
    fredMacro,
  };
}

async function fetchServerVixPulse(): Promise<VixRiskPulse> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('^VIX')}?interval=5m&range=5d&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const meta = result?.meta;
      if (meta) {
        const regPrice = Number(meta.regularMarketPrice);
        const dailyPrev = Number(meta.previousClose ?? meta.regularMarketPreviousClose);
        let prev = dailyPrev;
        if (!Number.isFinite(prev) || prev <= 0) {
          const timestamps: any[] = result?.timestamp || [];
          const rawCloses: any[] = result?.indicators?.quote?.[0]?.close || [];
          const latestDay =
            timestamps.length > 0
              ? new Date(Number(timestamps[timestamps.length - 1]) * 1000).toISOString().slice(0, 10)
              : '';
          for (let i = rawCloses.length - 1; i >= 0; i--) {
            const c = Number(rawCloses[i]);
            const ts = Number(timestamps[i]);
            if (!Number.isFinite(c) || c <= 0) continue;
            const barDay = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString().slice(0, 10) : '';
            if (latestDay && barDay && barDay < latestDay) {
              prev = c;
              break;
            }
          }
          if (!Number.isFinite(prev) || prev <= 0) {
            prev = Number(meta.chartPreviousClose);
          }
        }
        if (Number.isFinite(regPrice) && regPrice > 0) {
          const previousClose = Number.isFinite(prev) && prev > 0 ? prev : regPrice;
          const changePercent =
            previousClose > 0 ? Number((((regPrice - previousClose) / previousClose) * 100).toFixed(2)) : 0;
          const direction: 'UP' | 'DOWN' | 'FLAT' =
            changePercent > 1.0 ? 'UP' : changePercent < -1.0 ? 'DOWN' : 'FLAT';
          return {
            yahooTicker: '^VIX',
            price: Number(regPrice.toFixed(2)),
            changePercent,
            direction,
            isAvailable: true,
          };
        }
      }
    }
  } catch {
    // Feed unavailable
  }

  return {
    yahooTicker: '^VIX',
    price: 0,
    changePercent: 0,
    direction: 'FLAT',
    isAvailable: false,
  };
}

async function fetchServerGoldPositioning(): Promise<GoldPositioningPulse> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('GC=F')}?interval=60m&range=5d&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const meta = result?.meta;
      const quote = result?.indicators?.quote?.[0] || {};
      const timestamps: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
      const rawCloses: any[] = quote?.close || [];
      const rawHighs: any[] = quote?.high || [];
      const rawLows: any[] = quote?.low || [];

      const bars: Array<{ high: number; low: number; close: number }> = [];
      for (let i = 0; i < rawCloses.length; i++) {
        const ts = timestamps[i];
        if (
          typeof ts === 'number' &&
          !isMarketDay(ts, { useUtc: true, enforceFridayCloseUtc: true })
        ) {
          continue;
        }
        const c = Number(rawCloses[i]);
        const h = Number(rawHighs[i] ?? c);
        const l = Number(rawLows[i] ?? c);
        if (Number.isFinite(c) && c > 0) {
          bars.push({
            high: Number.isFinite(h) && h > 0 ? h : c,
            low: Number.isFinite(l) && l > 0 ? l : c,
            close: c,
          });
        }
      }

      const validCloses = bars.map((b) => b.close);
      const regPrice = Number(meta?.regularMarketPrice ?? validCloses[validCloses.length - 1]);

      if (Number.isFinite(regPrice) && regPrice > 0) {
        const idx3dAgo = validCloses.length >= 24 ? Math.max(0, validCloses.length - 72) : Math.max(0, validCloses.length - 4);
        const baseClose =
          validCloses.length >= 3
            ? validCloses[idx3dAgo]
            : Number(meta?.chartPreviousClose ?? meta?.previousClose ?? regPrice);
        const change3dPercent =
          Number.isFinite(baseClose) && baseClose > 0
            ? Number((((regPrice - baseClose) / baseClose) * 100).toFixed(2))
            : 0;

        const base6hClose =
          validCloses.length >= 7
            ? validCloses[validCloses.length - 7]
            : validCloses.length > 0
            ? validCloses[0]
            : regPrice;
        const change6hUsd =
          Number.isFinite(base6hClose) && base6hClose > 0
            ? Number((regPrice - base6hClose).toFixed(2))
            : 0;
        const change6hPercent =
          Number.isFinite(base6hClose) && base6hClose > 0
            ? Number((((regPrice - base6hClose) / base6hClose) * 100).toFixed(2))
            : 0;

        let atr14_1h = 12.0;
        if (bars.length >= 3) {
          const trs: number[] = [];
          const startIdx = Math.max(1, bars.length - 14);
          for (let i = startIdx; i < bars.length; i++) {
            const cur = bars[i];
            const prev = bars[i - 1];
            const tr = Math.max(
              cur.high - cur.low,
              Math.abs(cur.high - prev.close),
              Math.abs(cur.low - prev.close)
            );
            if (Number.isFinite(tr) && tr > 0) {
              trs.push(tr);
            }
          }
          if (trs.length > 0) {
            atr14_1h = Number((trs.reduce((a, b) => a + b, 0) / trs.length).toFixed(2));
          }
        }

        const state: GoldPositioningPulse['state'] =
          change3dPercent >= 1.8 ? 'CROWDED_HIGH' : change3dPercent <= -1.8 ? 'OVERSOLD_LOW' : 'NEUTRAL';

        const noteId =
          state === 'CROWDED_HIGH'
            ? `Emas (GC=F) sudah reli +${change3dPercent}% dalam 3–4 hari — posisi long ramai (waspada profit-taking / sell-the-fact).`
            : state === 'OVERSOLD_LOW'
            ? `Emas (GC=F) sudah terkoreksi ${change3dPercent}% dalam 3–4 hari — posisi oversold (waspada short squeeze saat rilis).`
            : `Posisi 3 hari GC=F netral (${change3dPercent >= 0 ? '+' : ''}${change3dPercent}%) — belum ada ekstrem run-up.`;
        const noteEn =
          state === 'CROWDED_HIGH'
            ? `Gold (GC=F) rallied +${change3dPercent}% over 3–4 days — crowded longs (watch for profit-taking / sell-the-fact).`
            : state === 'OVERSOLD_LOW'
            ? `Gold (GC=F) dropped ${change3dPercent}% over 3–4 days — oversold positioning (watch for short-covering squeeze).`
            : `GC=F 3-day positioning is balanced (${change3dPercent >= 0 ? '+' : ''}${change3dPercent}%) — no extreme run-up.`;

        return {
          yahooTicker: 'GC=F',
          price: Number(regPrice.toFixed(2)),
          change3dPercent,
          change6hUsd,
          change6hPercent,
          atr14_1h,
          state,
          isAvailable: true,
          noteId,
          noteEn,
        };
      }
    }
  } catch {
    // Feed unavailable
  }

  return {
    yahooTicker: 'GC=F',
    price: 0,
    change3dPercent: 0,
    change6hUsd: 0,
    change6hPercent: 0,
    atr14_1h: 12.0,
    state: 'NEUTRAL',
    isAvailable: false,
    noteId: 'Data posisi 3 hari GC=F tidak tersedia',
    noteEn: 'GC=F 3-day positioning unavailable',
  };
}

function parseRssXmlItems(
  xmlText: string,
  sourceName: string
): Array<{ title: string; source: string; pubDate: string; link?: string; description?: string }> {
  const items: Array<{
    title: string;
    source: string;
    pubDate: string;
    link?: string;
    description?: string;
  }> = [];
  if (!xmlText) return items;

  const itemMatches = xmlText.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, 35)) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pubDateMatch = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
    const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    if (titleMatch && titleMatch[1]) {
      items.push({
        title: titleMatch[1],
        source: sourceName,
        pubDate: pubDateMatch?.[1]?.trim() || new Date().toISOString(),
        link: linkMatch?.[1]?.trim(),
        description: descMatch?.[1]?.trim(),
      });
    }
  }
  return items;
}

function getFallbackBreakingHeadlines(): BreakingNewsHeadline[] {
  // Zero-Mock Policy: Never return fake/hardcoded headlines or fabricated FedWatch figures.
  return [];
}

async function fetchXmlTextFromUrls(urls: string[], timeoutMs = 5000): Promise<string> {
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, {
        cache: 'no-store',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept: 'application/rss+xml, application/xml, text/xml, */*',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) continue;
      const xml = await res.text();
      if (xml && xml.includes('<item')) {
        return xml;
      }
    } catch {
      // Try next fallback URL for this source
    }
  }
  return '';
}

async function fetchPublicBreakingHeadlines(): Promise<{
  headlines: BreakingNewsHeadline[];
  rssFeedHealth: RssFeedHealthStatus;
}> {
  const feedConfigs: Array<{
    id: RssFeedSourceStatus['id'];
    name: string;
    urls: string[];
  }> = [
    {
      id: 'FINANCIAL_JUICE',
      name: 'FinancialJuice',
      urls: ['https://www.financialjuice.com/feed.ashx?xy=rss'],
    },
    {
      id: 'CNBC',
      name: 'CNBC Fed/Econ',
      urls: [
        'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258',
        'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
      ],
    },
    {
      id: 'MARKETWATCH',
      name: 'MarketWatch',
      urls: [
        'https://feeds.content.dowjones.io/public/rss/mw_realtimeheadlines',
        'https://feeds.content.dowjones.io/public/rss/mw_topstories',
      ],
    },
    {
      id: 'FXSTREET',
      name: 'FXStreet',
      urls: [
        'https://www.fxstreet.com/rss/news',
        'https://news.google.com/rss/search?q=site:fxstreet.com+(gold+OR+XAUUSD+OR+Fed+OR+FOMC+OR+CPI+OR+PPI+OR+dollar+OR+yield)+when:1d&hl=en-US&gl=US&ceid=US:en',
      ],
    },
  ];

  const sourceStatuses: RssFeedSourceStatus[] = [];
  const combined: Array<{ title: string; source: string; pubDate: string; link?: string }> = [];

  try {
    const responses = await Promise.allSettled(
      feedConfigs.map(async (cfg) => {
        const xml = await fetchXmlTextFromUrls(cfg.urls, 5000);
        const parsed = parseRssXmlItems(xml, cfg.name);
        return { cfg, parsed };
      })
    );

    for (let i = 0; i < responses.length; i++) {
      const r = responses[i];
      const cfg = feedConfigs[i];
      if (r.status === 'fulfilled' && Array.isArray(r.value.parsed) && r.value.parsed.length > 0) {
        combined.push(...r.value.parsed);
        sourceStatuses.push({
          id: cfg.id,
          name: cfg.name,
          active: true,
          itemCount: r.value.parsed.length,
        });
      } else {
        sourceStatuses.push({
          id: cfg.id,
          name: cfg.name,
          active: false,
          itemCount: 0,
        });
      }
    }

    const activeCount = sourceStatuses.filter((s) => s.active).length;
    const rssFeedHealth: RssFeedHealthStatus = {
      activeCount,
      totalCount: feedConfigs.length,
      sources: sourceStatuses,
      updatedAt: new Date().toISOString(),
    };

    const filtered = filterAndScoreBreakingHeadlines(combined);
    return {
      headlines: filtered.length > 0 ? filtered : getFallbackBreakingHeadlines(),
      rssFeedHealth,
    };
  } catch {
    return {
      headlines: getFallbackBreakingHeadlines(),
      rssFeedHealth: {
        activeCount: 0,
        totalCount: feedConfigs.length,
        sources: feedConfigs.map((c) => ({ id: c.id, name: c.name, active: false, itemCount: 0 })),
        updatedAt: new Date().toISOString(),
      },
    };
  }
}

function isIntermarketAssetLive(asset?: IntermarketAssetPulse | null): asset is IntermarketAssetPulse {
  return Boolean(asset && asset.isAvailable !== false && Number.isFinite(asset.price) && asset.price > 0);
}

function mergeIntermarketPulseSet(
  primary: {
    dxy: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil: IntermarketAssetPulse;
    us10y: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
    rbobGasoline?: RbobGasolinePulse;
    creditSpread?: CreditSpreadPulse;
    realYieldProxy?: RealYieldProxyPulse;
    fredMacro?: FredMacroStructuralPulse;
  },
  secondary?: {
    dxy?: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil?: IntermarketAssetPulse;
    us10y?: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
    rbobGasoline?: RbobGasolinePulse;
    creditSpread?: CreditSpreadPulse;
    realYieldProxy?: RealYieldProxyPulse;
    fredMacro?: FredMacroStructuralPulse;
  } | null,
  tertiary?: {
    dxy?: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil?: IntermarketAssetPulse;
    us10y?: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
    rbobGasoline?: RbobGasolinePulse;
    creditSpread?: CreditSpreadPulse;
    realYieldProxy?: RealYieldProxyPulse;
    fredMacro?: FredMacroStructuralPulse;
  } | null
): {
  dxy: IntermarketAssetPulse;
  us02y?: IntermarketAssetPulse;
  usoil: IntermarketAssetPulse;
  us10y: IntermarketAssetPulse;
  vix?: VixRiskPulse;
  goldPositioning?: GoldPositioningPulse;
  eurUsd?: ExtendedMarketAssetPulse;
  rbobGasoline?: RbobGasolinePulse;
  creditSpread?: CreditSpreadPulse;
  realYieldProxy?: RealYieldProxyPulse;
  fredMacro?: FredMacroStructuralPulse;
} {
  const pickAsset = <T extends IntermarketAssetPulse | undefined>(a: T, b?: IntermarketAssetPulse, c?: IntermarketAssetPulse): T => {
    if (isIntermarketAssetLive(a)) return a;
    if (isIntermarketAssetLive(b)) return b as T;
    if (isIntermarketAssetLive(c)) return c as T;
    return a;
  };
  const pickAvailable = <T extends { isAvailable: boolean; price?: number }>(a?: T, b?: T, c?: T): T | undefined => {
    if (a && a.isAvailable && (typeof a.price !== 'number' || (Number.isFinite(a.price) && a.price > 0))) return a;
    if (b && b.isAvailable && (typeof b.price !== 'number' || (Number.isFinite(b.price) && b.price > 0))) return b;
    if (c && c.isAvailable && (typeof c.price !== 'number' || (Number.isFinite(c.price) && c.price > 0))) return c;
    return a ?? b ?? c;
  };
  return {
    dxy: pickAsset(primary.dxy, secondary?.dxy, tertiary?.dxy),
    us02y: pickAsset(primary.us02y, secondary?.us02y, tertiary?.us02y),
    usoil: pickAsset(primary.usoil, secondary?.usoil, tertiary?.usoil),
    us10y: pickAsset(primary.us10y, secondary?.us10y, tertiary?.us10y),
    vix: pickAvailable(primary.vix, secondary?.vix, tertiary?.vix),
    goldPositioning: pickAvailable(primary.goldPositioning, secondary?.goldPositioning, tertiary?.goldPositioning),
    eurUsd: pickAvailable(primary.eurUsd, secondary?.eurUsd, tertiary?.eurUsd),
    rbobGasoline: pickAvailable(primary.rbobGasoline, secondary?.rbobGasoline, tertiary?.rbobGasoline),
    creditSpread: pickAvailable(primary.creditSpread, secondary?.creditSpread, tertiary?.creditSpread),
    realYieldProxy: pickAvailable(primary.realYieldProxy, secondary?.realYieldProxy, tertiary?.realYieldProxy),
    fredMacro: pickAvailable(primary.fredMacro, secondary?.fredMacro, tertiary?.fredMacro),
  };
}

async function gatherMacroPublicFeeds(forceRefresh = false) {
  if (
    !forceRefresh &&
    cachedMacroFeeds &&
    cachedMacroFeeds.calendarEvents.length > 0 &&
    Date.now() - cachedMacroFeeds.fetchedAt < 60 * 1000
  ) {
    return cachedMacroFeeds;
  }

  const prevFeeds = cachedMacroFeeds;

  const [calendarEvents, dxy, us02y, usoil, us10y, vix, goldPositioning, eurUsd, structuralExtras, rssBundle, officialDigest] = await Promise.all([
    fetchForexFactoryUsdCalendar(),
    fetchYahooAssetPulse('DXY', 'DX-Y.NYB', 'US Dollar Index (DXY)', 0, 0),
    fetchServerUs02yPulse(),
    fetchYahooAssetPulse('USOIL', 'CL=F', 'US Oil WTI Crude', 0, 0),
    fetchYahooAssetPulse('US10Y', '^TNX', 'US 10Y Treasury Yield', 0, 0),
    fetchServerVixPulse(),
    fetchServerGoldPositioning(),
    fetchServerExtendedYahooAsset({ symbol: 'EURUSD', yahooTicker: 'EURUSD=X', name: 'EUR/USD', category: 'FX_G10', bullishWhenUp: true }),
    fetchServerTradeNewsStructuralExtras(forceRefresh),
    fetchPublicBreakingHeadlines(),
    fetchServerOfficialFedBlsDigest(forceRefresh),
  ]);

  const resolvedOfficialDigest = officialDigest.isAvailable
    ? officialDigest
    : prevFeeds?.officialMacroDigest?.isAvailable
    ? prevFeeds.officialMacroDigest
    : officialDigest;
  const breakingNews = mergeServerBreakingWithOfficialHeadlines(rssBundle.headlines, resolvedOfficialDigest);
  const rssFeedHealth = rssBundle.rssFeedHealth;

  const mergedPulse = mergeIntermarketPulseSet(
    {
      dxy,
      us02y,
      usoil,
      us10y,
      vix,
      goldPositioning,
      eurUsd,
      rbobGasoline: structuralExtras.rbobGasoline,
      creditSpread: structuralExtras.creditSpread,
      realYieldProxy: structuralExtras.realYieldProxy,
      fredMacro: structuralExtras.fredMacro,
    },
    prevFeeds?.intermarketPulse
  );

  const rawFedWatch = await fetchLiveCmeFedWatchWithGrounding(forceRefresh, mergedPulse.us10y);
  const resolvedFedWatch = rawFedWatch.isAvailable
    ? rawFedWatch
    : prevFeeds?.cmeFedWatch?.isAvailable
    ? prevFeeds.cmeFedWatch
    : rawFedWatch;

  const resolvedCalendar =
    calendarEvents.length > 0 ? calendarEvents : prevFeeds?.calendarEvents || [];
  const resolvedBreakingNews =
    breakingNews.length > 0 ? breakingNews : prevFeeds?.breakingNews || [];
  const resolvedRssHealth =
    rssFeedHealth.activeCount > 0 ? rssFeedHealth : prevFeeds?.rssFeedHealth || rssFeedHealth;

  const nextFeeds = {
    fetchedAt:
      calendarEvents.length > 0 ? Date.now() : (prevFeeds?.fetchedAt ?? Date.now()),
    calendarEvents: resolvedCalendar,
    intermarketPulse: mergedPulse,
    breakingNews: resolvedBreakingNews,
    rssFeedHealth: resolvedRssHealth,
    cmeFedWatch: resolvedFedWatch,
    officialMacroDigest: resolvedOfficialDigest,
  };

  if (
    resolvedCalendar.length > 0 ||
    resolvedFedWatch.isAvailable ||
    isIntermarketAssetLive(mergedPulse.dxy) ||
    isIntermarketAssetLive(mergedPulse.us10y) ||
    isIntermarketAssetLive(mergedPulse.usoil) ||
    isIntermarketAssetLive(mergedPulse.us02y)
  ) {
    cachedMacroFeeds = nextFeeds;
  }

  return nextFeeds;
}

// Multi-Source Server-Side Anti-CORS RSS Aggregator endpoint
app.get('/api/macro-news/rss', async (_req, res) => {
  try {
    const rssBundle = await fetchPublicBreakingHeadlines();
    if (cachedMacroFeeds) {
      if (rssBundle.headlines.length > 0) {
        cachedMacroFeeds.breakingNews = rssBundle.headlines;
      }
      cachedMacroFeeds.rssFeedHealth = rssBundle.rssFeedHealth;
    }
    res.json({
      success: true,
      headlines: rssBundle.headlines,
      rssFeedHealth: rssBundle.rssFeedHealth,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil RSS multi-sumber.',
    });
  }
});

// Official Federal Reserve & US BLS Public Feeds endpoint (0 Gemini tokens)
app.get('/api/macro-news/official-feeds', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const digest = await fetchServerOfficialFedBlsDigest(force);
    if (cachedMacroFeeds && digest.isAvailable) {
      cachedMacroFeeds.officialMacroDigest = digest;
    }
    res.json({
      success: true,
      digest,
      fetchedAt: digest.updatedAt,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil feed resmi Federal Reserve & BLS.',
    });
  }
});

// Real-Time Intermarket Pulse endpoint (0 Gemini tokens, always bypasses feed cache)
app.get('/api/macro-news/intermarket-live', async (_req, res) => {
  try {
    const [dxy, us02y, usoil, us10y, vix, goldPositioning, eurUsd, structuralExtras] = await Promise.all([
      fetchYahooAssetPulse('DXY', 'DX-Y.NYB', 'US Dollar Index (DXY)', 0, 0),
      fetchServerUs02yPulse(),
      fetchYahooAssetPulse('USOIL', 'CL=F', 'US Oil WTI Crude', 0, 0),
      fetchYahooAssetPulse('US10Y', '^TNX', 'US 10Y Treasury Yield', 0, 0),
      fetchServerVixPulse(),
      fetchServerGoldPositioning(),
      fetchServerExtendedYahooAsset({ symbol: 'EURUSD', yahooTicker: 'EURUSD=X', name: 'EUR/USD', category: 'FX_G10', bullishWhenUp: true }),
      fetchServerTradeNewsStructuralExtras(false),
    ]);

    const mergedPulse = mergeIntermarketPulseSet(
      {
        dxy,
        us02y,
        usoil,
        us10y,
        vix,
        goldPositioning,
        eurUsd,
        rbobGasoline: structuralExtras.rbobGasoline,
        creditSpread: structuralExtras.creditSpread,
        realYieldProxy: structuralExtras.realYieldProxy,
        fredMacro: structuralExtras.fredMacro,
      },
      cachedMacroFeeds?.intermarketPulse
    );

    if (cachedMacroFeeds) {
      cachedMacroFeeds.intermarketPulse = mergedPulse;
    }
    if (lastServerMacroSnapshot) {
      lastServerMacroSnapshot.intermarketPulse = mergedPulse;
    }

    res.json({
      success: true,
      intermarketPulse: mergedPulse,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil kuotasi intermarket live.',
    });
  }
});

// Passive public feed check endpoint (0 Gemini tokens consumed)
app.get('/api/macro-news/feeds', async (_req, res) => {
  try {
    const feeds = await gatherMacroPublicFeeds(false);
    const deterministicSnap = computeDeterministicMacroSnapshot({
      calendarEvents: feeds.calendarEvents,
      intermarketPulse: feeds.intermarketPulse,
      breakingNews: feeds.breakingNews,
      cmeFedWatch: feeds.cmeFedWatch,
      sourceMode: lastServerMacroSnapshot ? lastServerMacroSnapshot.sourceMode : 'RULE_BASED_FALLBACK',
      modelUsed: lastServerMacroSnapshot ? lastServerMacroSnapshot.modelUsed : 'deterministic-playbook-v1',
      officialMacroDigest: feeds.officialMacroDigest,
    });
    deterministicSnap.isCalendarLiveFeed =
      feeds.calendarEvents.length > 0 && feeds.calendarEvents.every((e) => e.isLiveFeed === true);
    deterministicSnap.rssFeedHealth = feeds.rssFeedHealth;
    deterministicSnap.officialMacroDigest = feeds.officialMacroDigest;

    res.json({
      success: true,
      dataFingerprint: deterministicSnap.dataFingerprint,
      rssFeedHealth: feeds.rssFeedHealth,
      snapshot:
        lastServerMacroSnapshot &&
        lastServerMacroSnapshot.isCalendarLiveFeed &&
        lastServerMacroSnapshot.dataFingerprint === deterministicSnap.dataFingerprint &&
        isSnapshotFresh(lastServerMacroSnapshot, 30)
          ? {
              ...lastServerMacroSnapshot,
              intermarketPulse: feeds.intermarketPulse,
              rssFeedHealth: feeds.rssFeedHealth,
              officialMacroDigest: feeds.officialMacroDigest || lastServerMacroSnapshot.officialMacroDigest,
            }
          : deterministicSnap,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil feed makro publik.',
    });
  }
});

// 90-day USD released actuals backfill endpoint (0 Gemini tokens)
let cachedHistoryBackfill: { fetchedAt: number; days: number; events: MacroCalendarEvent[] } | null = null;

app.get('/api/macro-news/history-backfill', async (req, res) => {
  try {
    const rawDays = Number(req.query.days ?? 90);
    const days = Number.isFinite(rawDays) ? Math.min(180, Math.max(7, Math.round(rawDays))) : 90;

    if (
      cachedHistoryBackfill &&
      cachedHistoryBackfill.days >= days &&
      Date.now() - cachedHistoryBackfill.fetchedAt < 15 * 60 * 1000 &&
      cachedHistoryBackfill.events.length > 0
    ) {
      return res.json({
        success: true,
        days,
        count: cachedHistoryBackfill.events.length,
        events: cachedHistoryBackfill.events,
      });
    }

    const nowMs = Date.now();
    const fromIso = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
    const toIso = new Date(nowMs + 60 * 60 * 1000).toISOString();
    const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=US`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const tvRes = await fetch(tvUrl, {
      cache: 'no-store',
      headers: {
        Origin: 'https://www.tradingview.com',
        Referer: 'https://www.tradingview.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!tvRes.ok) {
      return res.json({
        success: cachedHistoryBackfill ? true : false,
        days,
        count: cachedHistoryBackfill?.events.length || 0,
        events: cachedHistoryBackfill?.events || [],
      });
    }

    const json = await tvRes.json();
    const rawList = Array.isArray(json?.result) ? json.result : [];
    const tvMappedEvents = mapRawTradingViewEventsToCalendarEvents(rawList, nowMs);

    // Also include current-week released USD actuals (including S&P Global Flash PMI enriched via Google News RSS wire consensus)
    let currentWeekReleased: MacroCalendarEvent[] = [];
    try {
      const liveCal =
        cachedMacroFeeds?.calendarEvents && cachedMacroFeeds.calendarEvents.length > 0
          ? await enrichMissingActualsViaServerGoogleNewsRss(cachedMacroFeeds.calendarEvents)
          : await fetchForexFactoryUsdCalendar();
      currentWeekReleased = liveCal.filter((ev) => {
        const evMs = new Date(ev.date).getTime();
        return Number.isFinite(evMs) && evMs <= nowMs && Boolean(ev.actual && ev.actual.trim());
      });
    } catch {
      // ignore fallback error
    }

    const combinedByKey = new Map<string, MacroCalendarEvent>();
    for (const ev of [...currentWeekReleased, ...tvMappedEvents]) {
      const key = `${ev.title.trim().toLowerCase()}|${String(ev.date || '').slice(0, 10)}`;
      if (!combinedByKey.has(key)) {
        combinedByKey.set(key, ev);
      }
    }
    const mappedEvents = Array.from(combinedByKey.values()).sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    if (mappedEvents.length > 0) {
      cachedHistoryBackfill = {
        fetchedAt: Date.now(),
        days,
        events: mappedEvents,
      };
    }

    res.json({
      success: true,
      days,
      count: mappedEvents.length,
      events: mappedEvents,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      events: [],
      error: err?.message || 'Gagal mengambil backfill arsip historis USD.',
    });
  }
});

// Full Macro News & Pre-News Scenario Matrix Analyzer

async function fetchPastActualsViaGoogleSearch(missingEvents: MacroCalendarEvent[], apiKey: string): Promise<Record<string, string>> {
  if (!apiKey || missingEvents.length === 0) return {};
  const listDesc = missingEvents
    .map((e) => `- "${e.title}" (Scheduled: ${e.date}, Forecast: ${e.forecast || "N/A"}, Previous: ${e.previous || "N/A"})`)
    .join("\n");
  const prompt = `Search the web for the official released ACTUAL economic data values for these US USD economic indicators that have already been published:\n${listDesc}\n\nReturn ONLY a raw JSON object mapping the exact event title to its released actual value string (for example: {"Core CPI m/m": "0.3%", "CPI m/m": "0.2%"}). If an event has genuinely not been released yet, omit it. Do not include markdown fences or explanation.`;

  const candidateModels = NEWS_MODEL_CASCADE;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: 1 },
    },
  });

  for (const model of candidateModels) {
    const cooldownUntil = newsGroundingQuotaCooldownUntilByModel.get(model) || 0;
    if (Date.now() < cooldownUntil) continue;

    try {
      const response = await withTimeoutAbort(
        (abortSignal) =>
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              abortSignal,
              tools: [{ googleSearch: {} }],
            },
          }),
        12_000,
        `Past Actuals Search (${model})`
      );

      const rawText = (response?.text || '').trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) continue;
      const parsed = JSON.parse(jsonMatch[0]);
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim() && v.trim() !== "-" && !/menunggu|pending|n\/a/i.test(v)) {
          out[k.trim().toLowerCase()] = v.trim();
        }
      }
      return out;
    } catch (err: any) {
      if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
        newsGroundingQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
      }
      continue;
    }
  }
  return {};
}

app.post('/api/macro-news/analyze', async (req, res) => {
  try {
    const {
      forceRefresh = false,
      selectedEventId,
      clientFeeds,
    } = (req.body || {}) as {
      forceRefresh?: boolean;
      selectedEventId?: string;
      clientFeeds?: {
        calendarEvents?: MacroCalendarEvent[];
        intermarketPulse?: {
          dxy: IntermarketAssetPulse;
          us02y?: IntermarketAssetPulse;
          usoil: IntermarketAssetPulse;
          us10y: IntermarketAssetPulse;
          vix?: VixRiskPulse;
          goldPositioning?: GoldPositioningPulse;
          eurUsd?: ExtendedMarketAssetPulse;
          rbobGasoline?: RbobGasolinePulse;
          creditSpread?: CreditSpreadPulse;
          realYieldProxy?: RealYieldProxyPulse;
          fredMacro?: FredMacroStructuralPulse;
        };
        breakingNews?: BreakingNewsHeadline[];
        rssFeedHealth?: RssFeedHealthStatus;
        cmeFedWatch?: CmeFedWatchState;
        officialMacroDigest?: OfficialFedBlsDigest;
      };
    };

    let feeds: {
      calendarEvents: MacroCalendarEvent[];
      intermarketPulse: {
        dxy: IntermarketAssetPulse;
        usoil: IntermarketAssetPulse;
        us10y: IntermarketAssetPulse;
        us02y?: IntermarketAssetPulse;
        vix?: VixRiskPulse;
        goldPositioning?: GoldPositioningPulse;
        eurUsd?: ExtendedMarketAssetPulse;
        rbobGasoline?: RbobGasolinePulse;
        creditSpread?: CreditSpreadPulse;
        realYieldProxy?: RealYieldProxyPulse;
        fredMacro?: FredMacroStructuralPulse;
      };
      breakingNews: BreakingNewsHeadline[];
      rssFeedHealth?: RssFeedHealthStatus;
      cmeFedWatch: CmeFedWatchState;
      officialMacroDigest?: OfficialFedBlsDigest;
    };

    const hasVerifiedClientLiveCalendar =
      clientFeeds &&
      Array.isArray(clientFeeds.calendarEvents) &&
      clientFeeds.calendarEvents.length > 0 &&
      clientFeeds.calendarEvents.every(
        (e) => e.isLiveFeed === true && !String(e.id || '').startsWith('ff-usd-')
      );

    // Wajib lengkapi actual rilis yang sudah lewat via Lapis 1 (TradingView) + Lapis 2 (Google News RSS Wire Consensus), lalu Lapis 3 (Google Search) jika masih ada High/Medium-Impact kosong
    const enrichPastMissingActuals = async (events: MacroCalendarEvent[]): Promise<MacroCalendarEvent[]> => {
      const tvEnriched = await enrichEventsWithTradingViewActuals(events);
      const nowMs = Date.now();
      const missing = tvEnriched.some((ev) => {
        const evMs = new Date(ev.date).getTime();
        const isEligibleImpact =
          ev.impact === 'High' ||
          (ev.impact === 'Medium' && Number.isFinite(evMs) && nowMs - evMs <= 72 * 60 * 60 * 1000) ||
          (ev.impact === 'Low' &&
            Number.isFinite(evMs) &&
            nowMs - evMs <= 72 * 60 * 60 * 1000 &&
            isRelevantUsdMacroEvent(ev));
        return (
          isEligibleImpact &&
          !isFedSpeechEvent(ev.title) &&
          (ev.forecastNum !== null || ev.previousNum !== null) &&
          (!ev.actual || !ev.actual.trim()) &&
          Number.isFinite(evMs) &&
          evMs < nowMs - 5 * 60 * 1000
        );
      });
      if (!missing) return tvEnriched;
      try {
        const searched = await fetchForexFactoryCalendarViaGoogleSearch();
        if (!Array.isArray(searched) || searched.length === 0) return tvEnriched;
        const mapByDay = new Map<string, string>();
        const mapPastByTitle = new Map<string, string>();
        for (const item of searched) {
          const a = String(item.actual ?? '').trim();
          const itemMs = new Date(item.date || 0).getTime();
          if (a && (!Number.isFinite(itemMs) || itemMs <= nowMs)) {
            const tKey = normalizeCanonicalMacroTitleKey(String(item.title || ''));
            const dKey = Number.isFinite(itemMs) ? new Date(itemMs).toISOString().slice(0, 10) : '';
            if (dKey) mapByDay.set(`${tKey}|${dKey}`, a);
            if (!mapPastByTitle.has(tKey)) mapPastByTitle.set(tKey, a);
          }
        }
        return tvEnriched.map((ev) => {
          const evMs = new Date(ev.date).getTime();
          if (!Number.isFinite(evMs) || evMs > nowMs - 60 * 1000) {
            return ev;
          }
          if (!ev.actual || !ev.actual.trim()) {
            const tKey = normalizeCanonicalMacroTitleKey(ev.title);
            const dKey = new Date(evMs).toISOString().slice(0, 10);
            const found = mapByDay.get(`${tKey}|${dKey}`) || mapPastByTitle.get(tKey);
            if (found) {
              const parsed = parseMacroNumeric(found);
              const evalResult = evaluateSingleEventForGold(
                ev.title,
                parsed.value,
                ev.forecastNum,
                ev.previousNum
              );
              return {
                ...ev,
                actual: found,
                actualNum: parsed.value,
                unit: parsed.unit || ev.unit,
                eventBiasForGold: evalResult.bias,
                biasReasonId: evalResult.reasonId,
                biasReasonEn: evalResult.reasonEn,
              };
            }
          }
          return ev;
        });
      } catch (err: any) {
        console.warn('[MacroEnrich] Gagal enrich actual:', String(err?.message || err).replace(/\s+/g, ' ').slice(0, 180));
        return tvEnriched;
      }
    };

    if (hasVerifiedClientLiveCalendar && isIntermarketAssetLive(clientFeeds?.intermarketPulse?.dxy) && !forceRefresh) {
      const needServerRss = !clientFeeds.breakingNews || clientFeeds.breakingNews.length === 0 || !clientFeeds.rssFeedHealth;
      const needServerFred = !clientFeeds.intermarketPulse?.fredMacro?.isAvailable;
      const needServerOfficial = !clientFeeds.officialMacroDigest?.isAvailable;
      const [serverFedWatch, enrichedClientCalendar, serverRssResult, serverFredResult, serverOfficialResult] = await Promise.all([
        fetchLiveCmeFedWatchWithGrounding(false, clientFeeds.intermarketPulse.us10y),
        enrichPastMissingActuals(clientFeeds.calendarEvents!),
        needServerRss ? fetchPublicBreakingHeadlines() : Promise.resolve(null),
        needServerFred ? fetchServerFredMacroStructuralPulse(false) : Promise.resolve(null),
        needServerOfficial ? fetchServerOfficialFedBlsDigest(false) : Promise.resolve(null),
      ]);
      const cmeFedWatch = serverFedWatch.isAvailable
        ? serverFedWatch
        : clientFeeds.cmeFedWatch?.isAvailable
        ? evaluateCmeFedWatchScoring(clientFeeds.cmeFedWatch)
        : serverFedWatch;
      const resolvedOfficialDigest = clientFeeds.officialMacroDigest?.isAvailable
        ? clientFeeds.officialMacroDigest
        : serverOfficialResult?.isAvailable
        ? serverOfficialResult
        : cachedMacroFeeds?.officialMacroDigest;
      const baseHeadlines =
        clientFeeds.breakingNews && clientFeeds.breakingNews.length > 0
          ? clientFeeds.breakingNews
          : serverRssResult?.headlines || [];
      feeds = {
        calendarEvents: enrichedClientCalendar,
        intermarketPulse: {
          ...clientFeeds.intermarketPulse,
          fredMacro: clientFeeds.intermarketPulse.fredMacro?.isAvailable
            ? clientFeeds.intermarketPulse.fredMacro
            : serverFredResult?.isAvailable
            ? serverFredResult
            : cachedMacroFeeds?.intermarketPulse?.fredMacro,
        },
        breakingNews: mergeServerBreakingWithOfficialHeadlines(baseHeadlines, resolvedOfficialDigest),
        rssFeedHealth: clientFeeds.rssFeedHealth || serverRssResult?.rssFeedHealth,
        cmeFedWatch,
        officialMacroDigest: resolvedOfficialDigest,
      };
    } else {
      const serverFeeds = await gatherMacroPublicFeeds(Boolean(forceRefresh));

      const cmeFedWatch = serverFeeds.cmeFedWatch.isAvailable
        ? serverFeeds.cmeFedWatch
        : clientFeeds?.cmeFedWatch?.isAvailable
        ? evaluateCmeFedWatchScoring(clientFeeds.cmeFedWatch)
        : cachedCmeFedWatch?.data?.isAvailable
        ? cachedCmeFedWatch.data
        : serverFeeds.cmeFedWatch;

      const rawPrimaryList =
        serverFeeds.calendarEvents.length > 0
          ? serverFeeds.calendarEvents
          : Array.isArray(clientFeeds?.calendarEvents) && clientFeeds!.calendarEvents!.length > 0
          ? clientFeeds!.calendarEvents!
          : cachedMacroFeeds?.calendarEvents || [];

      // Preserve multi-week released High/Med/relevant-Low history from client archive + server backfill even during forceRefresh
      const mergedCalByKey = new Map<string, MacroCalendarEvent>();
      const nowMergeMs = Date.now();
      for (const ev of rawPrimaryList) {
        const k = `${normalizeCanonicalMacroTitleKey(ev.title)}|${String(ev.date || '').slice(0, 10)}`;
        mergedCalByKey.set(k, ev);
      }
      const supplementalPools = [
        ...(Array.isArray(clientFeeds?.calendarEvents) ? clientFeeds!.calendarEvents! : []),
        ...(cachedHistoryBackfill?.events || []),
      ];
      for (const ev of supplementalPools) {
        if (!ev || !ev.title) continue;
        const evMs = new Date(ev.date).getTime();
        const ageDays = Number.isFinite(evMs) ? (nowMergeMs - evMs) / (24 * 60 * 60 * 1000) : 99;
        if (ageDays > 45 || ageDays < -14) continue;
        const k = `${normalizeCanonicalMacroTitleKey(ev.title)}|${String(ev.date || '').slice(0, 10)}`;
        const existing = mergedCalByKey.get(k);
        if (!existing) {
          mergedCalByKey.set(k, ev);
        } else if ((!existing.actual || !existing.actual.trim()) && ev.actual && ev.actual.trim()) {
          mergedCalByKey.set(k, { ...existing, actual: ev.actual, actualNum: ev.actualNum, eventBiasForGold: ev.eventBiasForGold, biasReasonId: ev.biasReasonId, biasReasonEn: ev.biasReasonEn });
        }
      }
      const resolvedCalendar = await enrichPastMissingActuals(Array.from(mergedCalByKey.values()));

      const resolvedIntermarket = mergeIntermarketPulseSet(
        serverFeeds.intermarketPulse,
        clientFeeds?.intermarketPulse,
        cachedMacroFeeds?.intermarketPulse
      );
      const resolvedOfficialDigest = serverFeeds.officialMacroDigest?.isAvailable
        ? serverFeeds.officialMacroDigest
        : clientFeeds?.officialMacroDigest?.isAvailable
        ? clientFeeds.officialMacroDigest
        : cachedMacroFeeds?.officialMacroDigest;
      const baseHeadlines =
        serverFeeds.breakingNews.length > 0
          ? serverFeeds.breakingNews
          : clientFeeds?.breakingNews && clientFeeds.breakingNews.length > 0
          ? clientFeeds.breakingNews
          : cachedMacroFeeds?.breakingNews || [];

      feeds = {
        calendarEvents: resolvedCalendar,
        intermarketPulse: resolvedIntermarket,
        breakingNews: mergeServerBreakingWithOfficialHeadlines(baseHeadlines, resolvedOfficialDigest),
        rssFeedHealth:
          serverFeeds.rssFeedHealth ||
          clientFeeds?.rssFeedHealth ||
          cachedMacroFeeds?.rssFeedHealth,
        cmeFedWatch,
        officialMacroDigest: resolvedOfficialDigest,
      };
    }

    const resolvedNewsKey = getNewsGeminiApiKeys()[0] || '';
    const nowCutoffMs = Date.now() - 5 * 60 * 1000;
    const pastMissing = (feeds.calendarEvents || []).filter((ev) => {
      const evMs = new Date(ev.date).getTime();
      return (
        (!ev.actual || !ev.actual.trim()) &&
        !isFedSpeechEvent(ev.title) &&
        isRelevantUsdMacroEvent(ev) &&
        (ev.forecastNum !== null || ev.previousNum !== null) &&
        Number.isFinite(evMs) &&
        evMs < nowCutoffMs &&
        nowCutoffMs - evMs <= 7 * 24 * 60 * 60 * 1000
      );
    });
    if (pastMissing.length > 0 && resolvedNewsKey) {
      const actualMap = await fetchPastActualsViaGoogleSearch(pastMissing, resolvedNewsKey);
      if (Object.keys(actualMap).length > 0) {
        feeds.calendarEvents = feeds.calendarEvents.map((ev) => {
          const evMs = new Date(ev.date).getTime();
          if (!Number.isFinite(evMs) || evMs >= nowCutoffMs) {
            return ev;
          }
          if (!ev.actual || !ev.actual.trim()) {
            const found = actualMap[ev.title.trim().toLowerCase()];
            if (found) {
              const parsed = parseMacroNumeric(found);
              const evalResult = evaluateSingleEventForGold(
                ev.title,
                parsed.value,
                ev.forecastNum,
                ev.previousNum
              );
              return {
                ...ev,
                actual: found,
                actualNum: parsed.value,
                unit: parsed.unit || ev.unit,
                eventBiasForGold: evalResult.bias,
                biasReasonId: evalResult.reasonId,
                biasReasonEn: evalResult.reasonEn,
              };
            }
          }
          return ev;
        });
      }
    }

    // Step 1: Always compute the deterministic Master Playbook baseline first
    const baselineSnapshot = computeDeterministicMacroSnapshot({
      calendarEvents: feeds.calendarEvents,
      intermarketPulse: feeds.intermarketPulse,
      breakingNews: feeds.breakingNews,
      cmeFedWatch: feeds.cmeFedWatch,
      selectedEventId,
      sourceMode: 'RULE_BASED_FALLBACK',
      modelUsed: 'deterministic-playbook-v1',
      priorCalendarEvents: cachedMacroFeeds?.calendarEvents,
      officialMacroDigest: feeds.officialMacroDigest,
    });
    baselineSnapshot.isCalendarLiveFeed =
      feeds.calendarEvents.length > 0 && feeds.calendarEvents.every((e) => e.isLiveFeed === true);
    baselineSnapshot.analyzedAt = new Date().toISOString();
    baselineSnapshot.rssFeedHealth = feeds.rssFeedHealth;
    baselineSnapshot.officialMacroDigest = feeds.officialMacroDigest;

    // Step 2: If not forced and we already have a fresh server AI snapshot (< 30 mins) with matching fingerprint & event, return it with fresh intermarketPulse (0 Gemini tokens)
    if (
      !forceRefresh &&
      lastServerMacroSnapshot &&
      lastServerMacroSnapshot.sourceMode === 'GEMINI_AI' &&
      isSnapshotFresh(lastServerMacroSnapshot, 30) &&
      lastServerMacroSnapshot.dataFingerprint === baselineSnapshot.dataFingerprint &&
      (!selectedEventId ||
        lastServerMacroSnapshot.scenarioMatrix.primaryEvent.id === selectedEventId)
    ) {
      res.json({
        success: true,
        cached: true,
        fallbackUsed: false,
        sourceMode: 'GEMINI_AI',
        modelUsed: lastServerMacroSnapshot.modelUsed,
        cmeFedWatch: feeds.cmeFedWatch,
        snapshot: {
          ...lastServerMacroSnapshot,
          intermarketPulse: feeds.intermarketPulse,
          rssFeedHealth: feeds.rssFeedHealth || lastServerMacroSnapshot.rssFeedHealth,
          officialMacroDigest: feeds.officialMacroDigest || lastServerMacroSnapshot.officialMacroDigest,
        },
      });
      return;
    }

    // Step 3: Strictly Isolated API Key Lookup (ONLY GEMINI_NEWS_API_KEY — never touches GEMINI_API_KEY used by Scan Kilat!)
    const newsApiKey = getNewsGeminiApiKeys()[0] || '';

    if (!newsApiKey) {
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode: 'NO_API_KEY',
        cmeFedWatch: feeds.cmeFedWatch,
        snapshot: baselineSnapshot,
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: newsApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        retryOptions: { attempts: 1 },
      },
    });

    const candidateModels = NEWS_MODEL_CASCADE;

    const primaryTargetEv = baselineSnapshot.scenarioMatrix.primaryEvent;
    const clusterIdSet = new Set<string>([
      primaryTargetEv.id,
      ...(baselineSnapshot.scenarioMatrix.simultaneousEvents || []).map((e) => e.id),
    ]);
    const leadingChainForPrompt = computeLeadingIndicatorChain(
      primaryTargetEv,
      feeds.calendarEvents,
      clusterIdSet
    );
    const leadingTitleSet = new Set(
      leadingChainForPrompt.signals.map((s) =>
        normalizeCanonicalMacroTitleKey(s.title.replace(/\s*\[(Low|Med)\]\s*$/i, ''))
      )
    );

    const isServerPromptNoise = (title: string) =>
      /\b(BOND AUCTION|BILL AUCTION|NOTE AUCTION|CRUDE OIL INVENTORIES|NATURAL GAS|EXISTING HOME|NEW HOME|PENDING HOME|BUILDING PERMITS|HOUSING STARTS|CONSUMER CREDIT|WHOLESALE|REDBOOK|MORTGAGE|VEHICLE SALES|OPTIMISM)\b/i.test(
        title
      );

    const recentReleasedActuals = feeds.calendarEvents
      .filter(
        (ev) =>
          !clusterIdSet.has(ev.id) &&
          !isFedSpeechEvent(ev.title) &&
          !isServerPromptNoise(ev.title) &&
          (ev.impact !== 'Low' || isPrimaryHighImpactEvent(ev) || isRelevantUsdMacroEvent(ev)) &&
          ev.actualNum !== null &&
          new Date(ev.date).getTime() <= Date.now()
      )
      .sort((a, b) => {
        const aLead = leadingTitleSet.has(normalizeCanonicalMacroTitleKey(a.title)) ? 1 : 0;
        const bLead = leadingTitleSet.has(normalizeCanonicalMacroTitleKey(b.title)) ? 1 : 0;
        if (aLead !== bLead) return bLead - aLead;
        const aPillar = a.pillar === primaryTargetEv.pillar ? 1 : 0;
        const bPillar = b.pillar === primaryTargetEv.pillar ? 1 : 0;
        if (aPillar !== bPillar) return bPillar - aPillar;
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      })
      .slice(0, 10);

    const imminentLeadingForecasts = feeds.calendarEvents
      .filter((ev) => {
        if (clusterIdSet.has(ev.id) || isFedSpeechEvent(ev.title) || ev.actualNum !== null) return false;
        if (ev.forecastNum === null || isServerPromptNoise(ev.title)) return false;
        const tMs = new Date(ev.date).getTime();
        const pMs = new Date(primaryTargetEv.date).getTime();
        if (!Number.isFinite(tMs) || !Number.isFinite(pMs) || tMs > pMs || pMs - tMs > 7 * 24 * 60 * 60 * 1000) {
          return false;
        }
        return leadingTitleSet.has(normalizeCanonicalMacroTitleKey(ev.title)) || isPrimaryHighImpactEvent(ev);
      })
      .slice(0, 4);

    const mergedSupportMap = new Map<string, MacroCalendarEvent>();
    for (const ev of [
      ...recentReleasedActuals,
      ...imminentLeadingForecasts,
      ...getSupportingContextEvents(feeds.calendarEvents).filter((e) => !isServerPromptNoise(e.title)),
    ]) {
      if (clusterIdSet.has(ev.id)) continue;
      const k = ev.id || `${ev.title}|${ev.date}`;
      if (!mergedSupportMap.has(k)) mergedSupportMap.set(k, ev);
    }

    const promptPayload = {
      primaryEvent: primaryTargetEv,
      simultaneousEvents: baselineSnapshot.scenarioMatrix.simultaneousEvents,
      leadingIndicatorChain: {
        direction: leadingChainForPrompt.direction,
        summaryId: leadingChainForPrompt.summaryId,
        signals: leadingChainForPrompt.signals,
      },
      supportingContextEvents: Array.from(mergedSupportMap.values())
        .slice(0, 14)
        .map((ev) => ({
          title: ev.title,
          date: ev.date,
          impact: ev.impact,
          pillar: ev.pillar,
          previous: ev.previous,
          forecast: ev.forecast,
          actual: ev.actual,
          eventBiasForGold: ev.eventBiasForGold,
          biasReasonId: ev.biasReasonId,
        })),
      cmeFedWatch: feeds.cmeFedWatch,
      intermarketPulse: {
        dxy: {
          price: feeds.intermarketPulse.dxy.price,
          changePercent: feeds.intermarketPulse.dxy.changePercent,
          direction: feeds.intermarketPulse.dxy.direction,
        },
        usoil: {
          price: feeds.intermarketPulse.usoil.price,
          changePercent: feeds.intermarketPulse.usoil.changePercent,
          direction: feeds.intermarketPulse.usoil.direction,
        },
        us10y: {
          price: feeds.intermarketPulse.us10y.price,
          changePercent: feeds.intermarketPulse.us10y.changePercent,
          direction: feeds.intermarketPulse.us10y.direction,
        },
        us02y: feeds.intermarketPulse.us02y ? {
          price: feeds.intermarketPulse.us02y.price,
          changePercent: feeds.intermarketPulse.us02y.changePercent,
          direction: feeds.intermarketPulse.us02y.direction,
        } : undefined,
        vix: feeds.intermarketPulse.vix?.isAvailable ? feeds.intermarketPulse.vix : undefined,
        goldPositioning: feeds.intermarketPulse.goldPositioning?.isAvailable ? feeds.intermarketPulse.goldPositioning : undefined,
        eurUsd: feeds.intermarketPulse.eurUsd?.isAvailable ? { changePercent: feeds.intermarketPulse.eurUsd.changePercent } : undefined,
        fredMacro: feeds.intermarketPulse.fredMacro?.isAvailable
          ? {
              walcl: feeds.intermarketPulse.fredMacro.walcl?.noteEn,
              hyOas: feeds.intermarketPulse.fredMacro.hyOas?.noteEn,
              breakeven10y: feeds.intermarketPulse.fredMacro.breakeven10y?.noteEn,
              realYield10y: feeds.intermarketPulse.fredMacro.realYield10y?.noteEn,
              sofr: feeds.intermarketPulse.fredMacro.sofr?.noteEn,
            }
          : undefined,
      },
      officialMacroDigest: feeds.officialMacroDigest?.isAvailable
        ? {
            fomcStatement: feeds.officialMacroDigest.fomcStatement?.summaryEn,
            blsLatestNote: feeds.officialMacroDigest.blsLatestHighlights?.noteEn,
            supplySideDisinflationActive:
              feeds.officialMacroDigest.blsLatestHighlights?.supplySideDisinflationActive,
            latestFedSpeeches: feeds.officialMacroDigest.fedSpeeches.slice(0, 3).map((s) => ({
              title: s.title,
              pubDate: s.pubDate,
            })),
          }
        : undefined,
      preNewsFlow: baselineSnapshot.scenarioMatrix.preNewsFlow,
      tacticalOverlay: baselineSnapshot.threeSystemState?.system3LivePulse?.tacticalOverlay || null,
      breakingHeadlines: feeds.breakingNews.slice(0, 10).map((h) => ({
        title: h.title,
        keywords: h.matchedKeywords,
        channel: h.channelType,
      })),
      deterministicBaseline: (() => {
        const clusterEvs = [
          baselineSnapshot.scenarioMatrix.primaryEvent,
          ...(baselineSnapshot.scenarioMatrix.simultaneousEvents || []),
        ];
        const clusterBuyCount = clusterEvs.filter((e) => e.eventBiasForGold === 'BUY').length;
        const clusterSellCount = clusterEvs.filter((e) => e.eventBiasForGold === 'SELL').length;
        const clusterMixedCount = clusterEvs.filter((e) => e.eventBiasForGold === 'MIXED').length;
        const clusterDirection =
          clusterBuyCount > 0 && clusterSellCount === 0
            ? 'BUY'
            : clusterSellCount > 0 && clusterBuyCount === 0
            ? 'SELL'
            : clusterBuyCount > 0 && clusterSellCount > 0
            ? 'CONFLICTING_MIXED'
            : 'NEUTRAL';
        return {
          buyProbability: baselineSnapshot.scenarioMatrix.buyProbability,
          sellProbability: baselineSnapshot.scenarioMatrix.sellProbability,
          mixedProbability: baselineSnapshot.scenarioMatrix.mixedProbability,
          dominantBias: baselineSnapshot.scenarioMatrix.dominantBias,
          simultaneousAlignment: baselineSnapshot.scenarioMatrix.simultaneousAlignment,
          calendarClusterConsensus: {
            direction: clusterDirection,
            buyCount: clusterBuyCount,
            sellCount: clusterSellCount,
            mixedCount: clusterMixedCount,
          },
          dynamicPivotTriggered: baselineSnapshot.scenarioMatrix.dynamicPivotTriggered,
          evaluationMode: baselineSnapshot.scenarioMatrix.evaluationMode || 'INDIVIDUAL_RELEASE',
          hasSpeechEvent: baselineSnapshot.scenarioMatrix.dualHorizon?.hasSpeechEvent ?? false,
          speechEventsNearby: baselineSnapshot.scenarioMatrix.dualHorizon?.speechEventsNearby ?? [],
          isPricedIn: baselineSnapshot.scenarioMatrix.dualHorizon?.isPricedIn ?? false,
          move6hUsd: baselineSnapshot.scenarioMatrix.dualHorizon?.move6hUsd ?? 0,
          atr14_1h: baselineSnapshot.scenarioMatrix.dualHorizon?.atr14_1h ?? 12.0,
          movementType: baselineSnapshot.scenarioMatrix.dualHorizon?.movementType ?? 'TWO_WAY_SWEEP_FIRST',
          movementBadgeId: baselineSnapshot.scenarioMatrix.dualHorizon?.movementBadgeId ?? 'TIPE PERGERAKAN: [2 ARAH — SWEEP FIRST]',
          reconciliationRule:
            'STRICT AUDIT RULE: Never invert dominantBias opposite to deterministicBaseline.dominantBias or invent dynamicPivotTriggered=true when deterministicBaseline.dynamicPivotTriggered is false and calendarClusterConsensus aligns with deterministicBaseline. Never claim labor/inflation data is strong if Forecast < Previous.',
        };
      })(),
    };

    // Multi-Agent Office Division A (Trade News): Groq primary -> OpenRouter backup drafts initial memo,
    // then Boss Gemini audits against raw facts & signs off (ACC) before publishing to the App.
    const macroStaffDraft = await runSpecialistNewsDraft({
      division: 'TRADE_NEWS',
      dataset: promptPayload,
    });
    const macroStaffDraftBlock = macroStaffDraft.used
      ? `\n\n[DRAFT MEMO DIVISI BERITA (${macroStaffDraft.provider?.toUpperCase()} / ${macroStaffDraft.model}) — AUDIT & ACC OLEH BOSS GEMINI: Periksa terhadap dataset mentah di atas; perbaiki jika ada kekeliruan arah/spike/angka, lalu terbitkan JSON final yang di-ACC]:\n${macroStaffDraft.draftText}`
      : '';

    let aiResponseText = '';
    let usedModel = '';
    const modelFailures: Array<{ model: string; code: string }> = [];
    let skippedByCooldownCount = 0;

    for (const model of candidateModels) {
      const cooldownUntil = newsQuotaCooldownUntilByModel.get(model) || 0;
      if (Date.now() < cooldownUntil) {
        skippedByCooldownCount += 1;
        continue;
      }

      try {
        const response = await withTimeoutAbort(
          (abortSignal) =>
            ai.models.generateContent({
              model,
              contents: `Analyze this real-time XAU/USD macro dataset (including CME FedWatch probabilities, simultaneous USD High-Impact events, and preNewsFlow intelligence such as Leading Indicator Chain, Consensus Tightness, 2s10s Yield Curve Spread, VIX risk regime, Gold 3-day GC=F positioning, and FOMC Blackout window while strictly preserving Master Playbook rules) and return the structured JSON Scenario Matrix in both Bahasa Indonesia (Id) and English (En):\n${JSON.stringify(
                promptPayload
              )}${macroStaffDraftBlock}`,
              config: {
                abortSignal,
                systemInstruction: XAUUSD_MACRO_MASTER_PLAYBOOK_SYSTEM_INSTRUCTION,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    impactLevel: {
                      type: Type.STRING,
                      description: 'HIGH, MEDIUM, or LOW',
                    },
                    dominantBias: {
                      type: Type.STRING,
                      description: 'BUY, SELL, or MIXED',
                    },
                    buyProbability: {
                      type: Type.INTEGER,
                      description: 'Estimated BUY XAU/USD probability percentage (0-100)',
                    },
                    sellProbability: {
                      type: Type.INTEGER,
                      description: 'Estimated SELL XAU/USD probability percentage (0-100)',
                    },
                    mixedProbability: {
                      type: Type.INTEGER,
                      description: 'Estimated MIXED/WHIPSAW probability percentage (0-100)',
                    },
                    dynamicPivotTriggered: {
                      type: Type.BOOLEAN,
                      description: 'True if Dynamic Directional Shift flipped bias to 1-Way SELL',
                    },
                    topBreakingEvalId: {
                      type: Type.STRING,
                      description: 'Concise Bahasa Indonesia AI evaluation of the top breaking news headline',
                    },
                    topBreakingEvalEn: {
                      type: Type.STRING,
                      description: 'Concise English AI evaluation of the top breaking news headline',
                    },
                    finalTakeId: {
                      type: Type.STRING,
                      description: 'Decisive Bahasa Indonesia final conclusion for XAU/USD based on the 3 FOMC Pillars, CME FedWatch, and Intermarket correlation',
                    },
                    finalTakeEn: {
                      type: Type.STRING,
                      description: 'Decisive English final conclusion for XAU/USD based on the 3 FOMC Pillars, CME FedWatch, and Intermarket correlation',
                    },
                    actionPlanId: {
                      type: Type.STRING,
                      description: 'Step-by-step tactical execution plan in Bahasa Indonesia',
                    },
                    actionPlanEn: {
                      type: Type.STRING,
                      description: 'Step-by-step tactical execution plan in English',
                    },
                    whipsawWarningId: {
                      type: Type.STRING,
                      description: 'Whipsaw / fake move risk warning in Bahasa Indonesia',
                    },
                    whipsawWarningEn: {
                      type: Type.STRING,
                      description: 'Whipsaw / fake move risk warning in English',
                    },
                    institutionalDeskThesisId: {
                      type: Type.STRING,
                      description: 'Concise Institutional Desk Thesis in Bahasa Indonesia covering cross-asset confirmation (DXY, US02Y, US10Y, USOIL), priced-in positioning, and pivot condition',
                    },
                    institutionalDeskThesisEn: {
                      type: Type.STRING,
                      description: 'Concise Institutional Desk Thesis in English covering cross-asset confirmation (DXY, US02Y, US10Y, USOIL), priced-in positioning, and pivot condition',
                    },
                    phase1Minute0to5Id: {
                      type: Type.STRING,
                      description: 'Fase 1 (Menit 0–5 Rilis): Initial sweep/push direction in Bahasa Indonesia, including warnings if IS_PRICED_IN or HAS_SPEECH_EVENT is active',
                    },
                    phase1Minute0to5En: {
                      type: Type.STRING,
                      description: 'Phase 1 (Minute 0–5 Release): Initial sweep/push direction in English, including warnings if IS_PRICED_IN or HAS_SPEECH_EVENT is active',
                    },
                    phase2Minute15PlusId: {
                      type: Type.STRING,
                      description: 'Fase 2 (Menit 15+ / Lanjutan): Primary institutional expansion direction in Bahasa Indonesia after intraday liquidity is swept',
                    },
                    phase2Minute15PlusEn: {
                      type: Type.STRING,
                      description: 'Phase 2 (Minute 15+ / Continuation): Primary institutional expansion direction in English after intraday liquidity is swept',
                    },
                  },
                  required: [
                    'impactLevel',
                    'dominantBias',
                    'buyProbability',
                    'sellProbability',
                    'mixedProbability',
                    'finalTakeId',
                    'finalTakeEn',
                    'actionPlanId',
                    'actionPlanEn',
                  ],
                },
              },
            }),
          16_000,
          `Macro AI (${model})`
        );

        if (response && response.text && response.text.trim()) {
          const candidateParsed = parseAiJsonResponse(response.text);
          if (Object.keys(candidateParsed).length > 0) {
            aiResponseText = response.text;
            usedModel = macroStaffDraft.used
              ? `${macroStaffDraft.provider}+gemini-acc(${model})`
              : model;
            break;
          }
          modelFailures.push({ model, code: 'INVALID_JSON' });
          continue;
        }
        modelFailures.push({ model, code: 'EMPTY_RESPONSE' });
      } catch (err: any) {
        const classified = classifyGeminiFailure(err);
        modelFailures.push({ model, code: classified.code });
        if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
          newsQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
        }
        continue;
      }
    }

    // If Gemini hit 429 or failed, return the deterministic rule-based snapshot with explicit fallback mode & sanitized error code
    if (!aiResponseText || !usedModel) {
      const aiErrorCode = resolveNewsAiErrorCode(modelFailures, skippedByCooldownCount);
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode,
        cmeFedWatch: feeds.cmeFedWatch,
        snapshot: baselineSnapshot,
      });
      return;
    }

    const aiParsed = parseAiJsonResponse(aiResponseText);
    const baseMatrix = baselineSnapshot.scenarioMatrix;
    const baseBuy = baseMatrix.buyProbability;
    const baseSell = baseMatrix.sellProbability;
    const baseMixed = baseMatrix.mixedProbability;
    const baseBias = baseMatrix.dominantBias;
    const basePivot = Boolean(baseMatrix.dynamicPivotTriggered);

    const clusterEvs = [baseMatrix.primaryEvent, ...(baseMatrix.simultaneousEvents || [])];
    const clusterBuyCount = clusterEvs.filter((e) => e.eventBiasForGold === 'BUY').length;
    const clusterSellCount = clusterEvs.filter((e) => e.eventBiasForGold === 'SELL').length;
    const clusterHasActual = clusterEvs.some(
      (e) => Boolean(e.actual && e.actual.trim() && e.actual.trim() !== '-')
    );

    let buyProb = Number(aiParsed.buyProbability);
    let sellProb = Number(aiParsed.sellProbability);
    let mixedProb = Number(aiParsed.mixedProbability);

    if (
      !Number.isFinite(buyProb) ||
      !Number.isFinite(sellProb) ||
      !Number.isFinite(mixedProb) ||
      buyProb + sellProb + mixedProb <= 0
    ) {
      buyProb = baseBuy;
      sellProb = baseSell;
      mixedProb = baseMixed;
    } else {
      const sum = buyProb + sellProb + mixedProb;
      buyProb = Math.round((buyProb / sum) * 100);
      sellProb = Math.round((sellProb / sum) * 100);
      mixedProb = Math.max(0, 100 - buyProb - sellProb);
    }

    const rawBiasUpper = String(aiParsed.dominantBias || '').toUpperCase();
    let dominantBias: 'BUY' | 'SELL' | 'MIXED' =
      rawBiasUpper === 'BUY' || rawBiasUpper === 'SELL' || rawBiasUpper === 'MIXED'
        ? (rawBiasUpper as 'BUY' | 'SELL' | 'MIXED')
        : baseBias;

    // Strict Deterministic Reconciliation Guard:
    // Prevent Gemini from inverting verified BUY/SELL/WHIPSAW baselines without an authentic Dynamic Pivot
    const hasAuthenticHawkishPivot = basePivot && baseMatrix.dynamicPivotType === 'HAWKISH_OVERRIDE';
    const hasAuthenticDovishPivot = basePivot && baseMatrix.dynamicPivotType === 'DOVISH_OVERRIDE';
    const isOppositeFlip =
      (baseBias === 'BUY' && dominantBias === 'SELL' && !hasAuthenticHawkishPivot) ||
      (baseBias === 'SELL' && dominantBias === 'BUY' && !hasAuthenticDovishPivot);
    const violatesClearCalendar =
      !basePivot &&
      !clusterHasActual &&
      ((clusterBuyCount > 0 && clusterSellCount === 0 && dominantBias === 'SELL' && baseBuy >= baseSell) ||
        (clusterSellCount > 0 && clusterBuyCount === 0 && dominantBias === 'BUY' && baseSell >= baseBuy));
    const violatesWhipsawFloor =
      !basePivot &&
      baseMatrix.simultaneousAlignment === 'CONFLICTING_WHIPSAW' &&
      baseMixed >= 40 &&
      (mixedProb < 35 || dominantBias !== baseBias);
    const strongBaselineDrift =
      !basePivot &&
      baseBias !== 'MIXED' &&
      dominantBias !== baseBias &&
      Math.abs(baseBuy - baseSell) >= 10;
    const probsContradictBias =
      (dominantBias === 'BUY' && buyProb <= sellProb) ||
      (dominantBias === 'SELL' && sellProb <= buyProb);

    const aiContradictedBaseline =
      isOppositeFlip || violatesClearCalendar || violatesWhipsawFloor || strongBaselineDrift;

    if (aiContradictedBaseline || probsContradictBias) {
      dominantBias = baseBias;
      buyProb = baseBuy;
      sellProb = baseSell;
      mixedProb = baseMixed;
    }

    // Never allow LLM to hallucinate dynamicPivotTriggered=true when deterministic verification did not trigger
    const reconciledPivotTriggered = basePivot;

    const rawImpact = String(aiParsed.impactLevel || '').toUpperCase();
    const impactLevel: 'HIGH' | 'MEDIUM' | 'LOW' =
      rawImpact === 'HIGH' || rawImpact === 'MEDIUM' || rawImpact === 'LOW'
        ? rawImpact
        : baselineSnapshot.impactLevel;

    const updatedTopAlert = baselineSnapshot.topBreakingAlert
      ? {
          ...baselineSnapshot.topBreakingAlert,
          aiEvaluationId:
            !aiContradictedBaseline && aiParsed.topBreakingEvalId
              ? aiParsed.topBreakingEvalId
              : baselineSnapshot.topBreakingAlert.aiEvaluationId,
          aiEvaluationEn:
            !aiContradictedBaseline && aiParsed.topBreakingEvalEn
              ? aiParsed.topBreakingEvalEn
              : baselineSnapshot.topBreakingAlert.aiEvaluationEn,
        }
      : null;

    const baseDualHorizon = computeDualHorizonAnalysis({
      breakingNews: feeds.breakingNews,
      goldPositioning:
        baseMatrix.preNewsFlow?.goldPositioning || feeds.intermarketPulse.goldPositioning,
      dominantBias,
      buyProbability: buyProb,
      sellProbability: sellProb,
      mixedProbability: mixedProb,
      cmeFedWatch: feeds.cmeFedWatch,
      dxy: feeds.intermarketPulse.dxy,
      us02y: feeds.intermarketPulse.us02y,
      us10y: feeds.intermarketPulse.us10y,
      primaryEvent: baseMatrix.primaryEvent,
      isSimultaneousRelease: baseMatrix.isSimultaneousRelease,
      simultaneousAlignment: baseMatrix.simultaneousAlignment,
      calendarEvents: feeds.calendarEvents,
    });

    const syncedTactic = buildSynchronizedExecutionTactic({
      dominantBias,
      buyProbability: buyProb,
      sellProbability: sellProb,
      movementType: baseDualHorizon.movementType,
      simultaneousAlignment: baseMatrix.simultaneousAlignment,
    });
    const { isStrongOneWayBias, t5ExecutionTacticId, t5ExecutionTacticEn } = syncedTactic;

    const updatedDualHorizon = {
      ...baseDualHorizon,
      phase1Minute0to5Id:
        !aiContradictedBaseline &&
        typeof aiParsed.phase1Minute0to5Id === 'string' &&
        aiParsed.phase1Minute0to5Id.trim()
          ? aiParsed.phase1Minute0to5Id.trim()
          : baseDualHorizon.phase1Minute0to5Id,
      phase1Minute0to5En:
        !aiContradictedBaseline &&
        typeof aiParsed.phase1Minute0to5En === 'string' &&
        aiParsed.phase1Minute0to5En.trim()
          ? aiParsed.phase1Minute0to5En.trim()
          : baseDualHorizon.phase1Minute0to5En,
      phase2Minute15PlusId:
        !aiContradictedBaseline &&
        typeof aiParsed.phase2Minute15PlusId === 'string' &&
        aiParsed.phase2Minute15PlusId.trim()
          ? aiParsed.phase2Minute15PlusId.trim()
          : baseDualHorizon.phase2Minute15PlusId,
      phase2Minute15PlusEn:
        !aiContradictedBaseline &&
        typeof aiParsed.phase2Minute15PlusEn === 'string' &&
        aiParsed.phase2Minute15PlusEn.trim()
          ? aiParsed.phase2Minute15PlusEn.trim()
          : baseDualHorizon.phase2Minute15PlusEn,
    };

    const enrichedSnapshot: MacroNewsSnapshot = {
      ...baselineSnapshot,
      analyzedAt: new Date().toISOString(),
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      impactLevel,
      dominantBias,
      cmeFedWatch: feeds.cmeFedWatch,
      rssFeedHealth: feeds.rssFeedHealth,
      officialMacroDigest: feeds.officialMacroDigest,
      topBreakingAlert: updatedTopAlert,
      scenarioMatrix: {
        ...baseMatrix,
        buyProbability: buyProb,
        sellProbability: sellProb,
        mixedProbability: mixedProb,
        dominantBias,
        dualHorizon: updatedDualHorizon,
        dynamicPivotTriggered: reconciledPivotTriggered,
        finalTakeId:
          !aiContradictedBaseline && aiParsed.finalTakeId ? aiParsed.finalTakeId : baseMatrix.finalTakeId,
        finalTakeEn:
          !aiContradictedBaseline && aiParsed.finalTakeEn ? aiParsed.finalTakeEn : baseMatrix.finalTakeEn,
        actionPlanId:
          !aiContradictedBaseline && aiParsed.actionPlanId ? aiParsed.actionPlanId : baseMatrix.actionPlanId,
        actionPlanEn:
          !aiContradictedBaseline && aiParsed.actionPlanEn ? aiParsed.actionPlanEn : baseMatrix.actionPlanEn,
        whipsawWarningId:
          !aiContradictedBaseline && aiParsed.whipsawWarningId
            ? aiParsed.whipsawWarningId
            : baseMatrix.whipsawWarningId,
        whipsawWarningEn:
          !aiContradictedBaseline && aiParsed.whipsawWarningEn
            ? aiParsed.whipsawWarningEn
            : baseMatrix.whipsawWarningEn,
        institutionalDeskThesisId:
          !aiContradictedBaseline && aiParsed.institutionalDeskThesisId
            ? aiParsed.institutionalDeskThesisId
            : baseMatrix.institutionalDeskThesisId,
        institutionalDeskThesisEn:
          !aiContradictedBaseline && aiParsed.institutionalDeskThesisEn
            ? aiParsed.institutionalDeskThesisEn
            : baseMatrix.institutionalDeskThesisEn,
        t5ExecutionTacticId,
        t5ExecutionTacticEn,
        isStrongOneWayBias,
        cmeFedWatch: feeds.cmeFedWatch,
      },
    };

    lastServerMacroSnapshot = enrichedSnapshot;

    res.json({
      success: true,
      fallbackUsed: false,
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      cmeFedWatch: feeds.cmeFedWatch,
      snapshot: enrichedSnapshot,
    });
  } catch {
    // Even on unexpected server error, return deterministic fallback with explicit error code so the user never sees a broken screen
    const fallbackFeeds = await gatherMacroPublicFeeds(false);
    const fallbackSnap = computeDeterministicMacroSnapshot({
      calendarEvents: fallbackFeeds.calendarEvents,
      intermarketPulse: fallbackFeeds.intermarketPulse,
      breakingNews: fallbackFeeds.breakingNews,
      cmeFedWatch: fallbackFeeds.cmeFedWatch,
      sourceMode: 'RULE_BASED_FALLBACK',
      modelUsed: 'deterministic-playbook-v1',
      officialMacroDigest: fallbackFeeds.officialMacroDigest,
    });
    res.json({
      success: true,
      fallbackUsed: true,
      sourceMode: 'CLIENT_FALLBACK',
      aiErrorCode: 'INTERNAL_ERROR',
      cmeFedWatch: fallbackFeeds.cmeFedWatch,
      snapshot: fallbackSnap,
    });
  }
});

// ==========================================
// FUNDAMENTAL GOLD STRUCTURAL ENGINE ENDPOINTS
// ==========================================

let cachedFundamentalFeeds: { fetchedAt: number; feeds: FundamentalExtendedFeeds } | null = null;
let lastServerFundamentalGoldSnapshot: FundamentalGoldSnapshot | null = null;

function sanitizeNoBuySellServer(text: string): string {
  if (!text) return '';
  return text
    .replace(/\bSTRONG\s+BUY\b/gi, 'Strong Bullish')
    .replace(/\bSTRONG\s+SELL\b/gi, 'Strong Bearish')
    .replace(/\bBUY\b/g, 'Bullish')
    .replace(/\bbuy\b/g, 'bullish')
    .replace(/\bSELL\b/g, 'Bearish')
    .replace(/\bsell\b/g, 'bearish');
}

async function fetchServerExtendedYahooAsset(params: {
  symbol: string;
  yahooTicker: string;
  name: string;
  category: ExtendedMarketAssetPulse['category'];
  bullishWhenUp?: boolean;
}): Promise<ExtendedMarketAssetPulse> {
  const { symbol, yahooTicker, name, category, bullishWhenUp = false } = params;
  const unavailable = (): ExtendedMarketAssetPulse => ({
    symbol,
    yahooTicker,
    name,
    category,
    price: 0,
    previousClose: 0,
    changePercent: 0,
    change5dPercent: 0,
    change20dPercent: 0,
    direction: 'FLAT',
    effectOnGold: 'NEUTRAL',
    noteId: `${name} sementara tidak tersedia`,
    noteEn: `${name} temporarily unavailable`,
    isAvailable: false,
    updatedAt: new Date().toISOString(),
  });

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?interval=1d&range=1mo&_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return unavailable();

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    const rawTimestamps: any[] = result?.timestamp || [];
    const rawCloses: any[] = result?.indicators?.quote?.[0]?.close || [];
    const dailyBars: Array<{ ts: number; close: number }> = [];
    for (let i = 0; i < rawCloses.length; i++) {
      const c = Number(rawCloses[i]);
      const ts = Number(rawTimestamps[i]);
      if (Number.isFinite(c) && c > 0) {
        dailyBars.push({ ts: Number.isFinite(ts) ? ts : 0, close: c });
      }
    }
    const closes = dailyBars.map((b) => b.close);
    const regPrice = Number(meta?.regularMarketPrice ?? closes[closes.length - 1]);
    if (!Number.isFinite(regPrice) || regPrice <= 0) return unavailable();

    const metaPrev = Number(meta?.previousClose ?? meta?.regularMarketPreviousClose);
    let previousClose = Number.isFinite(metaPrev) && metaPrev > 0 ? metaPrev : NaN;
    if (!Number.isFinite(previousClose) || previousClose <= 0) {
      const lastBar = dailyBars[dailyBars.length - 1];
      const prevBar = dailyBars.length >= 2 ? dailyBars[dailyBars.length - 2] : undefined;
      const regTimeSec = Number(meta?.regularMarketTime);
      const lastBarMatchesSession = Boolean(
        lastBar &&
          prevBar &&
          ((Number.isFinite(regTimeSec) &&
            regTimeSec > 0 &&
            lastBar.ts > 0 &&
            Math.abs(regTimeSec - lastBar.ts) < 20 * 3600) ||
            Math.abs(regPrice - lastBar.close) / regPrice < 0.0015)
      );
      previousClose = lastBarMatchesSession
        ? prevBar!.close
        : lastBar
        ? lastBar.close
        : regPrice;
    }
    const changePercent = Number((((regPrice - previousClose) / previousClose) * 100).toFixed(2));
    const idx5d = closes.length >= 6 ? closes[closes.length - 6] : closes[0] ?? previousClose;
    const change5dPercent =
      Number.isFinite(idx5d) && idx5d > 0
        ? Number((((regPrice - idx5d) / idx5d) * 100).toFixed(2))
        : 0;
    const idx20d = closes.length >= 1 ? closes[0] : previousClose;
    const change20dPercent =
      Number.isFinite(idx20d) && idx20d > 0
        ? Number((((regPrice - idx20d) / idx20d) * 100).toFixed(2))
        : 0;

    const direction: ExtendedMarketAssetPulse['direction'] =
      changePercent > 0.12 ? 'UP' : changePercent < -0.12 ? 'DOWN' : 'FLAT';

    const effectOnGold: ExtendedMarketAssetPulse['effectOnGold'] =
      direction === 'FLAT'
        ? 'NEUTRAL'
        : bullishWhenUp
        ? direction === 'UP'
          ? 'BULLISH'
          : 'BEARISH'
        : direction === 'UP'
        ? 'BEARISH'
        : 'BULLISH';

    return {
      symbol,
      yahooTicker,
      name,
      category,
      price: Number(regPrice.toFixed(regPrice >= 100 ? 2 : 3)),
      previousClose: Number(previousClose.toFixed(previousClose >= 100 ? 2 : 3)),
      changePercent,
      change5dPercent,
      change20dPercent,
      direction,
      effectOnGold,
      noteId: `${name}: ${changePercent >= 0 ? '+' : ''}${changePercent}% (1D), ${change5dPercent >= 0 ? '+' : ''}${change5dPercent}% (5D)`,
      noteEn: `${name}: ${changePercent >= 0 ? '+' : ''}${changePercent}% (1D), ${change5dPercent >= 0 ? '+' : ''}${change5dPercent}% (5D)`,
      isAvailable: true,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return unavailable();
  }
}

async function fetchServerCftcCotGold(): Promise<CftcCotGoldState> {
  const unavailable: CftcCotGoldState = {
    isAvailable: false,
    reportDate: '—',
    managedMoneyLong: 0,
    managedMoneyShort: 0,
    netSpeculativeContracts: 0,
    netPercentile1y: 50,
    crowdingState: 'NEUTRAL',
    noteId: 'Data CFTC COT mingguan sementara tidak tersedia',
    noteEn: 'Weekly CFTC COT positioning temporarily unavailable',
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const url =
      "https://publicreporting.cftc.gov/resource/6dca-aqww.json?$where=cftc_contract_market_code=%27088691%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return unavailable;

    const rows = await res.json();
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '088691',
      assetLabel: 'Emas COMEX',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

async function fetchServerCftcCotDxy(): Promise<CftcCotGoldState> {
  const unavailable: CftcCotGoldState = {
    isAvailable: false,
    reportDate: '—',
    managedMoneyLong: 0,
    managedMoneyShort: 0,
    netSpeculativeContracts: 0,
    netPercentile1y: 50,
    crowdingState: 'NEUTRAL',
    noteId: 'Data CFTC COT DXY mingguan sementara tidak tersedia',
    noteEn: 'Weekly CFTC COT DXY positioning temporarily unavailable',
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const url =
      "https://publicreporting.cftc.gov/resource/6dca-aqww.json?$where=cftc_contract_market_code=%27098662%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return unavailable;

    const rows = await res.json();
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '098662',
      assetLabel: 'USD Index (DXY)',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

async function fetchServerExternalG10ChinaEvents(): Promise<ExternalG10ChinaEvent[]> {
  try {
    const raw = await fetchSingleForexFactoryFeed(
      'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
      'https://nfs.faireconomy.media/ff_calendar_thisweek.xml'
    );
    return extractExternalG10AndChinaCalendarEvents(raw);
  } catch {
    return [];
  }
}

async function gatherServerFundamentalExtendedFeeds(
  forceRefresh = false
): Promise<FundamentalExtendedFeeds> {
  if (
    !forceRefresh &&
    cachedFundamentalFeeds &&
    Date.now() - cachedFundamentalFeeds.fetchedAt < 10 * 60 * 1000
  ) {
    return cachedFundamentalFeeds.feeds;
  }

  const [
    tipEtf,
    iefEtf,
    esFutures,
    nqFutures,
    moveIndex,
    gvzIndex,
    hygEtf,
    gldEtf,
    silverFutures,
    copperFutures,
    usdCnh,
    usdJpy,
    eurUsd,
    gbpUsd,
    usdChf,
    btcUsd,
    cotGold,
    cotDxy,
    externalEvents,
  ] = await Promise.all([
    fetchServerExtendedYahooAsset({ symbol: 'TIP', yahooTicker: 'TIP', name: 'TIPS Inflation-Protected Bond', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'IEF', yahooTicker: 'IEF', name: '7-10Y US Treasury ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'ES', yahooTicker: 'ES=F', name: 'S&P 500 E-Mini Futures', category: 'EQUITY', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'NQ', yahooTicker: 'NQ=F', name: 'Nasdaq-100 Futures', category: 'EQUITY', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'MOVE', yahooTicker: '^MOVE', name: 'Treasury Bond Volatility (MOVE)', category: 'VOLATILITY', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'GVZ', yahooTicker: '^GVZ', name: 'Gold ETF Volatility (GVZ)', category: 'VOLATILITY', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'HYG', yahooTicker: 'HYG', name: 'High-Yield Corporate Credit ETF', category: 'CREDIT_STRESS', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'GLD', yahooTicker: 'GLD', name: 'SPDR Gold Trust ETF', category: 'METALS_FLOW', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'SILVER', yahooTicker: 'SI=F', name: 'Silver Futures', category: 'METALS_FLOW', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'COPPER', yahooTicker: 'HG=F', name: 'Copper Futures', category: 'METALS_FLOW', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'USDCNH', yahooTicker: 'USDCNH=X', name: 'USD/CNH Offshore Yuan', category: 'FX_G10', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'USDJPY', yahooTicker: 'USDJPY=X', name: 'USD/JPY', category: 'FX_G10', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'EURUSD', yahooTicker: 'EURUSD=X', name: 'EUR/USD', category: 'FX_G10', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'GBPUSD', yahooTicker: 'GBPUSD=X', name: 'GBP/USD', category: 'FX_G10', bullishWhenUp: true }),
    fetchServerExtendedYahooAsset({ symbol: 'USDCHF', yahooTicker: 'USDCHF=X', name: 'USD/CHF', category: 'FX_G10', bullishWhenUp: false }),
    fetchServerExtendedYahooAsset({ symbol: 'BTCUSD', yahooTicker: 'BTC-USD', name: 'Bitcoin USD', category: 'LIQUIDITY', bullishWhenUp: false }),
    fetchServerCftcCotGold(),
    fetchServerCftcCotDxy(),
    fetchServerExternalG10ChinaEvents(),
  ]);

  const feeds: FundamentalExtendedFeeds = {
    tipEtf,
    iefEtf,
    esFutures,
    nqFutures,
    moveIndex,
    gvzIndex,
    hygEtf,
    gldEtf,
    silverFutures,
    copperFutures,
    usdCnh,
    usdJpy,
    eurUsd,
    gbpUsd,
    usdChf,
    btcUsd,
    cotGold,
    cotDxy,
    externalEvents,
    fetchedAt: new Date().toISOString(),
  };

  cachedFundamentalFeeds = { fetchedAt: Date.now(), feeds };
  return feeds;
}

// Extended Cross-Asset Fundamental Feeds endpoint (0 Gemini tokens)
app.get('/api/macro-news/fundamental-feeds', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const feeds = await gatherServerFundamentalExtendedFeeds(force);
    res.json({
      success: true,
      feeds,
      extendedFeeds: feeds,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil data lintas-aset Fundamental Gold.',
    });
  }
});

// Fundamental Gold (XAU/USD) Structural AI Narrative Synthesis endpoint
app.post('/api/macro-news/fundamental', async (req, res) => {
  let baselineSnapshot: FundamentalGoldSnapshot | null = null;
  let resolvedFedWatch: CmeFedWatchState | undefined = undefined;
  try {
    const {
      forceRefresh = false,
      baselineSnapshot: clientBaseline,
      cmeFedWatch: clientFedWatch,
      previousSnapshot,
      contextSummary,
    } = req.body || {};

    baselineSnapshot = clientBaseline || null;
    resolvedFedWatch = clientFedWatch;

    if (!baselineSnapshot || !baselineSnapshot.horizons) {
      const [macroFeeds, extendedFeeds] = await Promise.all([
        gatherMacroPublicFeeds(Boolean(forceRefresh)),
        gatherServerFundamentalExtendedFeeds(Boolean(forceRefresh)),
      ]);
      const fgCalMap = new Map<string, MacroCalendarEvent>();
      for (const ev of [...macroFeeds.calendarEvents, ...(cachedHistoryBackfill?.events || [])]) {
        const k = `${normalizeCanonicalMacroTitleKey(ev.title)}|${String(ev.date || '').slice(0, 10)}`;
        if (!fgCalMap.has(k)) fgCalMap.set(k, ev);
      }
      resolvedFedWatch = macroFeeds.cmeFedWatch;
      baselineSnapshot = computeFundamentalGoldSnapshot({
        calendarEvents: Array.from(fgCalMap.values()),
        intermarketPulse: macroFeeds.intermarketPulse,
        breakingNews: macroFeeds.breakingNews,
        cmeFedWatch: macroFeeds.cmeFedWatch,
        extendedFeeds,
        previousSnapshot: previousSnapshot || lastServerFundamentalGoldSnapshot,
      });
    } else {
      try {
        const grounded = await fetchLiveCmeFedWatchWithGrounding(Boolean(forceRefresh));
        if (grounded?.isAvailable) {
          resolvedFedWatch = {
            ...grounded,
            impliedFedFundsRate:
              grounded.impliedFedFundsRate ?? clientFedWatch?.impliedFedFundsRate ?? null,
            zqFuturesPrice: grounded.zqFuturesPrice ?? clientFedWatch?.zqFuturesPrice ?? null,
            irxTbillYield: grounded.irxTbillYield ?? clientFedWatch?.irxTbillYield ?? null,
          };

          const outcomeChanged =
            !clientFedWatch?.isAvailable ||
            resolvedFedWatch.dominantOutcome !== clientFedWatch.dominantOutcome ||
            Math.abs((resolvedFedWatch.cutProbability ?? 0) - (clientFedWatch.cutProbability ?? 0)) >= 5 ||
            Math.abs((resolvedFedWatch.holdProbability ?? 0) - (clientFedWatch.holdProbability ?? 0)) >= 5 ||
            Math.abs((resolvedFedWatch.hikeProbability ?? 0) - (clientFedWatch.hikeProbability ?? 0)) >= 5;

          if (outcomeChanged) {
            const [macroFeeds, extendedFeeds] = await Promise.all([
              gatherMacroPublicFeeds(false),
              gatherServerFundamentalExtendedFeeds(false),
            ]);
            const fgCalMap = new Map<string, MacroCalendarEvent>();
            for (const ev of [...macroFeeds.calendarEvents, ...(cachedHistoryBackfill?.events || [])]) {
              const k = `${normalizeCanonicalMacroTitleKey(ev.title)}|${String(ev.date || '').slice(0, 10)}`;
              if (!fgCalMap.has(k)) fgCalMap.set(k, ev);
            }
            baselineSnapshot = computeFundamentalGoldSnapshot({
              calendarEvents: Array.from(fgCalMap.values()),
              intermarketPulse: macroFeeds.intermarketPulse,
              breakingNews: macroFeeds.breakingNews,
              cmeFedWatch: resolvedFedWatch,
              extendedFeeds,
              previousSnapshot: previousSnapshot || lastServerFundamentalGoldSnapshot,
            });
          } else {
            baselineSnapshot = {
              ...baselineSnapshot,
              evidenceSummary: {
                ...baselineSnapshot.evidenceSummary,
                fedWatchDominant: resolvedFedWatch.dominantOutcome,
                fedWatchCutPct: resolvedFedWatch.cutProbability,
                fedWatchHoldPct: resolvedFedWatch.holdProbability,
                fedWatchHikePct: resolvedFedWatch.hikeProbability,
                fedWatchMeeting: resolvedFedWatch.fomcMeetingDate,
                fedWatchSourceLabel: resolvedFedWatch.sourceLabel,
                fedWatchImpliedRate: resolvedFedWatch.impliedFedFundsRate,
              },
            };
          }
        }
      } catch {
        // Non-blocking: keep client FedWatch baseline
      }
    }

    if (
      !forceRefresh &&
      lastServerFundamentalGoldSnapshot &&
      lastServerFundamentalGoldSnapshot.sourceMode === 'GEMINI_AI' &&
      lastServerFundamentalGoldSnapshot.fundamentalFingerprint ===
        baselineSnapshot.fundamentalFingerprint
    ) {
      res.json({
        success: true,
        cached: true,
        fallbackUsed: false,
        sourceMode: 'GEMINI_AI',
        modelUsed: lastServerFundamentalGoldSnapshot.modelUsed,
        cmeFedWatch: resolvedFedWatch,
        snapshot: {
          ...baselineSnapshot,
          sourceMode: 'GEMINI_AI',
          modelUsed: lastServerFundamentalGoldSnapshot.modelUsed,
          narrative: lastServerFundamentalGoldSnapshot.narrative,
        },
      });
      return;
    }

    const newsApiKey = getNewsGeminiApiKeys()[0] || '';
    if (!newsApiKey) {
      const fallbackSnapshot: FundamentalGoldSnapshot = {
        ...baselineSnapshot,
        sourceMode: 'DETERMINISTIC_FALLBACK',
        modelUsed: 'deterministic-fundamental-v1',
      };
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode: 'NO_API_KEY',
        cmeFedWatch: resolvedFedWatch,
        snapshot: fallbackSnapshot,
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: newsApiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
      },
    });

    const isUnchanged = Boolean(
      previousSnapshot &&
        previousSnapshot.fundamentalFingerprint === baselineSnapshot.fundamentalFingerprint
    );

    const promptData = {
      overallBias: baselineSnapshot.overallBias,
      bullishProbability: baselineSnapshot.bullishProbability,
      bearishProbability: baselineSnapshot.bearishProbability,
      horizons: {
        daily1D: baselineSnapshot.horizons.daily1D,
        weekly1W: baselineSnapshot.horizons.weekly1W,
        monthly1M: baselineSnapshot.horizons.monthly1M,
      },
      marketRegime: baselineSnapshot.marketRegime,
      regimeLabelEn: baselineSnapshot.regimeLabelEn,
      isDataUnchangedFromLastCheck: isUnchanged,
      changeDetection: baselineSnapshot.changeDetection,
      tacticalOverlay: baselineSnapshot.tacticalOverlay || null,
      topDrivers: baselineSnapshot.drivers.slice(0, 7),
      evidenceSummary: baselineSnapshot.evidenceSummary,
      topHeadlines: Array.isArray(contextSummary?.topHeadlines)
        ? contextSummary.topHeadlines.slice(0, 8)
        : [],
      externalEvents: Array.isArray(contextSummary?.externalEvents)
        ? contextSummary.externalEvents.slice(0, 6)
        : [],
      recentMacroActuals: Array.isArray(contextSummary?.recentMacroActuals)
        ? contextSummary.recentMacroActuals.slice(0, 8)
        : [],
      upcomingMacroCatalysts: Array.isArray(contextSummary?.upcomingMacroCatalysts)
        ? contextSummary.upcomingMacroCatalysts.slice(0, 5)
        : [],
    };

    const fundamentalSystemInstruction = `You are a sharp, trusted Senior Global Macro Desk Strategist writing a crisp, high-conviction daily Macro Desk Brief on XAU/USD (Gold) for serious active traders.
CRITICAL RULES:
1. NEVER use trading signal action words like "BUY" or "SELL" anywhere in your output! Strictly describe market direction as "BULLISH" (naik/menguat), "BEARISH" (turun/melemah), or "NEUTRAL" (seimbang/konsolidasi).
2. Write in clean, authoritative, flowing editorial Indonesian (Id) and English (En) — like a Bloomberg / institutional morning desk note that stays effortless to grasp. Avoid stiff textbook phrasing, robotic translationese, or forced filler (e.g. do not force IPO mentions unless an actual major market event is present). Cite concrete numbers from evidenceSummary/topDrivers and immediately connect each indicator (DXY, US10Y, Real Yield, VIX, GLD, CFTC COT) to its direct impact on Gold.
3. Preserve the mathematical probabilities computed in baselineSnapshot — explain WHY those probabilities lean Bullish, Bearish, or Neutral with causal clarity.
4. HONESTY RULE: If isDataUnchangedFromLastCheck is true, explicitly open headline/dataStatusNote/sectionA stating honestly that core fundamental drivers have not shifted since the last check (zero manufactured drama).
5. Connect the full A-to-Z macro picture seamlessly: (A) Macro Regime & what shifted, (B) Fed rates, Real Yields, US10Y & DXY opportunity-cost engine (explicitly note if tacticalOverlay.dxyDistortionDetected is true so traders see EUR/USD weakness distorting DXY without yield support), (C) Cross-market capital flows (Wall Street risk appetite, VIX / Dash-for-Cash risk, GLD ETF, CFTC COT, Asia/China FX & oil), and (D) Clear 1-Day vs 1-Week vs 1-Month roadmap — explicitly distinguishing structural 1W/1M bias from any active intraday tacticalOverlay risk (e.g. 0-4h medium-impact surprises, oversold short-covering bounces, or two-way volatility) plus concrete invalidation triggers.`;

    // Multi-Agent Office Division B (Fundamental Gold): OpenRouter primary -> Groq backup drafts cross-asset brief,
    // then Boss Gemini audits against raw facts & signs off (ACC) before publishing to the App.
    const fundamentalStaffDraft = await runSpecialistNewsDraft({
      division: 'FUNDAMENTAL_GOLD',
      dataset: promptData,
    });
    const fundamentalStaffDraftBlock = fundamentalStaffDraft.used
      ? `\n\n[DRAFT MEMO DIVISI FUNDAMENTAL (${fundamentalStaffDraft.provider?.toUpperCase()} / ${fundamentalStaffDraft.model}) — AUDIT & ACC OLEH BOSS GEMINI: Verifikasi terhadap angka mentah & aturan anti-BUY/SELL di atas, perbaiki bila ada penyimpangan, lalu terbitkan JSON final yang di-ACC]:\n${fundamentalStaffDraft.draftText}`
      : '';

    let aiResponseText = '';
    let usedModel = '';
    const modelFailures: Array<{ model: string; code: string }> = [];
    let skippedByCooldownCount = 0;

    for (const model of NEWS_MODEL_CASCADE) {
      const cooldownUntil = newsQuotaCooldownUntilByModel.get(model) || 0;
      if (Date.now() < cooldownUntil) {
        skippedByCooldownCount += 1;
        continue;
      }

      try {
        const response = await withTimeoutAbort(
          (abortSignal) =>
            ai.models.generateContent({
              model,
              contents: `Synthesize this verified XAU/USD multi-horizon dataset into a crisp, authoritative A-Z Macro Desk Brief in Bahasa Indonesia (Id) and English (En):\n${JSON.stringify(
                promptData
              )}${fundamentalStaffDraftBlock}`,
              config: {
                abortSignal,
                systemInstruction: fundamentalSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    headlineSummaryId: {
                      type: Type.STRING,
                      description: '1 crisp, high-conviction Macro Desk Brief sentence in Bahasa Indonesia summarizing Gold Bullish/Bearish/Neutral direction',
                    },
                    headlineSummaryEn: {
                      type: Type.STRING,
                      description: '1 crisp, high-conviction Macro Desk Brief sentence in English summarizing Gold Bullish/Bearish/Neutral direction',
                    },
                    dataStatusNoteId: {
                      type: Type.STRING,
                      description: '1 direct sentence in Bahasa Indonesia stating whether fundamental drivers shifted or remained intact',
                    },
                    dataStatusNoteEn: {
                      type: Type.STRING,
                      description: '1 direct sentence in English stating whether fundamental drivers shifted or remained intact',
                    },
                    sectionA_Id: {
                      type: Type.STRING,
                      description: 'Section A (Bahasa Indonesia): Current macro regime, dominant driver, and what shifted or stayed intact',
                    },
                    sectionA_En: {
                      type: Type.STRING,
                      description: 'Section A (English): Current macro regime, dominant driver, and what shifted or stayed intact',
                    },
                    sectionB_Id: {
                      type: Type.STRING,
                      description: 'Section B (Bahasa Indonesia): Fed rate pricing, Real Yields, US10Y & DXY opportunity-cost impact on Gold with live figures',
                    },
                    sectionB_En: {
                      type: Type.STRING,
                      description: 'Section B (English): Fed rate pricing, Real Yields, US10Y & DXY opportunity-cost impact on Gold with live figures',
                    },
                    sectionC_Id: {
                      type: Type.STRING,
                      description: 'Section C (Bahasa Indonesia): Wall Street risk appetite, VIX, GLD/CFTC institutional positioning, Asia FX, oil & geopolitical flows',
                    },
                    sectionC_En: {
                      type: Type.STRING,
                      description: 'Section C (English): Wall Street risk appetite, VIX, GLD/CFTC institutional positioning, Asia FX, oil & geopolitical flows',
                    },
                    sectionD_Id: {
                      type: Type.STRING,
                      description: 'Section D (Bahasa Indonesia): Structured 1-Day, 1-Week, 1-Month roadmap plus concrete invalidation triggers',
                    },
                    sectionD_En: {
                      type: Type.STRING,
                      description: 'Section D (English): Structured 1-Day, 1-Week, 1-Month roadmap plus concrete invalidation triggers',
                    },
                  },
                  required: [
                    'headlineSummaryId',
                    'headlineSummaryEn',
                    'dataStatusNoteId',
                    'dataStatusNoteEn',
                    'sectionA_Id',
                    'sectionA_En',
                    'sectionB_Id',
                    'sectionB_En',
                    'sectionC_Id',
                    'sectionC_En',
                    'sectionD_Id',
                    'sectionD_En',
                  ],
                },
              },
            }),
          20_000,
          `Fundamental Gold AI (${model})`
        );

        if (response && response.text && response.text.trim()) {
          const candidateParsed = parseAiJsonResponse(response.text);
          if (Object.keys(candidateParsed).length > 0) {
            aiResponseText = response.text;
            usedModel = fundamentalStaffDraft.used
              ? `${fundamentalStaffDraft.provider}+gemini-acc(${model})`
              : model;
            break;
          }
          modelFailures.push({ model, code: 'INVALID_JSON' });
          continue;
        }
        modelFailures.push({ model, code: 'EMPTY_RESPONSE' });
      } catch (err: any) {
        const classified = classifyGeminiFailure(err);
        modelFailures.push({ model, code: classified.code });
        if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
          newsQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
        }
        continue;
      }
    }

    if (!aiResponseText || !usedModel) {
      const aiErrorCode = resolveNewsAiErrorCode(modelFailures, skippedByCooldownCount);
      const fallbackSnapshot: FundamentalGoldSnapshot = {
        ...baselineSnapshot,
        sourceMode: 'DETERMINISTIC_FALLBACK',
        modelUsed: 'deterministic-fundamental-v1',
      };
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode,
        cmeFedWatch: resolvedFedWatch,
        snapshot: fallbackSnapshot,
      });
      return;
    }

    const aiParsed = parseAiJsonResponse(aiResponseText);
    const enrichedSnapshot: FundamentalGoldSnapshot = {
      ...baselineSnapshot,
      analyzedAt: new Date().toISOString(),
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      narrative: {
        id: {
          headlineSummary: sanitizeNoBuySellServer(
            aiParsed.headlineSummaryId || baselineSnapshot.narrative.id.headlineSummary
          ),
          dataStatusNote: sanitizeNoBuySellServer(
            aiParsed.dataStatusNoteId || baselineSnapshot.narrative.id.dataStatusNote
          ),
          sectionA_StatusAndChange: sanitizeNoBuySellServer(
            aiParsed.sectionA_Id || baselineSnapshot.narrative.id.sectionA_StatusAndChange
          ),
          sectionB_RatesInflationAndGrowth: sanitizeNoBuySellServer(
            aiParsed.sectionB_Id ||
              baselineSnapshot.narrative.id.sectionB_RatesInflationAndGrowth
          ),
          sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellServer(
            aiParsed.sectionC_Id ||
              baselineSnapshot.narrative.id.sectionC_CrossMarketEquitiesCentralBanks
          ),
          sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellServer(
            aiParsed.sectionD_Id ||
              baselineSnapshot.narrative.id.sectionD_HorizonOutlookAndRisks
          ),
        },
        en: {
          headlineSummary: sanitizeNoBuySellServer(
            aiParsed.headlineSummaryEn || baselineSnapshot.narrative.en.headlineSummary
          ),
          dataStatusNote: sanitizeNoBuySellServer(
            aiParsed.dataStatusNoteEn || baselineSnapshot.narrative.en.dataStatusNote
          ),
          sectionA_StatusAndChange: sanitizeNoBuySellServer(
            aiParsed.sectionA_En || baselineSnapshot.narrative.en.sectionA_StatusAndChange
          ),
          sectionB_RatesInflationAndGrowth: sanitizeNoBuySellServer(
            aiParsed.sectionB_En ||
              baselineSnapshot.narrative.en.sectionB_RatesInflationAndGrowth
          ),
          sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellServer(
            aiParsed.sectionC_En ||
              baselineSnapshot.narrative.en.sectionC_CrossMarketEquitiesCentralBanks
          ),
          sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellServer(
            aiParsed.sectionD_En ||
              baselineSnapshot.narrative.en.sectionD_HorizonOutlookAndRisks
          ),
        },
      },
    };

    lastServerFundamentalGoldSnapshot = enrichedSnapshot;
    res.json({
      success: true,
      fallbackUsed: false,
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      cmeFedWatch: resolvedFedWatch,
      snapshot: enrichedSnapshot,
    });
  } catch {
    if (baselineSnapshot) {
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode: 'INTERNAL_ERROR',
        cmeFedWatch: resolvedFedWatch,
        snapshot: {
          ...baselineSnapshot,
          sourceMode: 'DETERMINISTIC_FALLBACK',
          modelUsed: 'deterministic-fundamental-v1',
        },
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: 'Gagal menyusun analisis Fundamental Gold.',
    });
  }
});

// ==========================================
// FUNDAMENTAL BTC (BTC/USD) ENGINE ENDPOINTS
// ==========================================

let cachedBtcFundamentalFeeds: { fetchedAt: number; feeds: BtcLiveFeedsPayload } | null = null;
let lastServerFundamentalBtcSnapshot: FundamentalBtcSnapshot | null = null;

async function fetchServerPublicJson(url: string, timeoutMs = 5500): Promise<any | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TradeVault-MacroDesk/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchServerCftcCotBtc(): Promise<CftcCotGoldState> {
  const unavailable: CftcCotGoldState = {
    isAvailable: false,
    reportDate: '—',
    managedMoneyLong: 0,
    managedMoneyShort: 0,
    netSpeculativeContracts: 0,
    netPercentile1y: 50,
    crowdingState: 'NEUTRAL',
    noteId: 'Data CFTC CME Bitcoin mingguan sementara tidak tersedia',
    noteEn: 'Weekly CFTC CME Bitcoin positioning temporarily unavailable',
  };

  try {
    const url =
      "https://publicreporting.cftc.gov/resource/6dca-aqww.json?$where=cftc_contract_market_code=%27133741%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const rows = await fetchServerPublicJson(url, 6500);
    if (!Array.isArray(rows)) return unavailable;
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '133741',
      assetLabel: 'Bitcoin CME',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

async function gatherServerBtcFundamentalFeeds(
  forceRefresh = false
): Promise<BtcLiveFeedsPayload> {
  if (
    !forceRefresh &&
    cachedBtcFundamentalFeeds &&
    Date.now() - cachedBtcFundamentalFeeds.fetchedAt < 3 * 60 * 1000
  ) {
    return cachedBtcFundamentalFeeds.feeds;
  }

  const [
    spotJson,
    premiumJson,
    oiJson,
    oiHistJson,
    lsJson,
    fngJson,
    globalJson,
    ibitEtf,
    qqqEtf,
    cotBtc,
  ] = await Promise.all([
    fetchServerPublicJson('https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT', 5500),
    fetchServerPublicJson('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', 5500),
    fetchServerPublicJson('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT', 5500),
    fetchServerPublicJson('https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=8', 5500),
    fetchServerPublicJson('https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=1h&limit=2', 5500),
    fetchServerPublicJson('https://api.alternative.me/fng/?limit=2', 5500),
    fetchServerPublicJson('https://api.coingecko.com/api/v3/global', 5500),
    fetchServerExtendedYahooAsset({
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'iShares Bitcoin Trust ETF',
      category: 'LIQUIDITY',
      bullishWhenUp: true,
    }),
    fetchServerExtendedYahooAsset({
      symbol: 'QQQ',
      yahooTicker: 'QQQ',
      name: 'Invesco QQQ Trust (Nasdaq 100)',
      category: 'EQUITY',
      bullishWhenUp: true,
    }),
    fetchServerCftcCotBtc(),
  ]);

  const spotPrice = Number(spotJson?.lastPrice);
  const spotChange24hPct = Number(spotJson?.priceChangePercent);
  const high24h = Number(spotJson?.highPrice);
  const low24h = Number(spotJson?.lowPrice);
  const quoteVolume24hUsd = Number(spotJson?.quoteVolume);
  const isSpotAvailable = Number.isFinite(spotPrice) && spotPrice > 0;

  const rawFunding = Number(premiumJson?.lastFundingRate);
  const fundingRatePct = Number.isFinite(rawFunding) ? Number((rawFunding * 100).toFixed(4)) : 0;
  const annualizedFundingPct = Number.isFinite(rawFunding)
    ? Number((rawFunding * 100 * 3 * 365).toFixed(2))
    : 0;
  const markPrice = Number(premiumJson?.markPrice);
  const indexPrice = Number(premiumJson?.indexPrice);
  const openInterestBtc = Number(oiJson?.openInterest);
  const isDerivativesAvailable =
    Number.isFinite(rawFunding) && Number.isFinite(openInterestBtc) && openInterestBtc > 0;

  let openInterestChange24hPct: number | null = null;
  let openInterestChange7dPct: number | null = null;
  if (Array.isArray(oiHistJson) && oiHistJson.length >= 2) {
    const oiVals = oiHistJson
      .map((r: any) => Number(r?.sumOpenInterest))
      .filter((v: number) => Number.isFinite(v) && v > 0);
    if (oiVals.length >= 2) {
      const latestOi = oiVals[oiVals.length - 1];
      const prevOi = oiVals[oiVals.length - 2];
      if (prevOi > 0) {
        openInterestChange24hPct = Number((((latestOi - prevOi) / prevOi) * 100).toFixed(2));
      }
      const oldestOi = oiVals[0];
      if (oldestOi > 0 && oiVals.length >= 4) {
        openInterestChange7dPct = Number((((latestOi - oldestOi) / oldestOi) * 100).toFixed(2));
      }
    }
  }

  let longShortRatio: number | null = null;
  let longAccountPct: number | null = null;
  if (Array.isArray(lsJson) && lsJson.length > 0) {
    const latestLs = lsJson[lsJson.length - 1];
    const ratioNum = Number(latestLs?.longShortRatio);
    const longAccNum = Number(latestLs?.longAccount);
    if (Number.isFinite(ratioNum) && ratioNum > 0) {
      longShortRatio = Number(ratioNum.toFixed(2));
    }
    if (Number.isFinite(longAccNum) && longAccNum > 0) {
      longAccountPct = Number((longAccNum * 100).toFixed(1));
    }
  }

  let fearGreedValue: number | null = null;
  let fearGreedLabel: string | null = null;
  let fearGreedPrevValue: number | null = null;
  if (Array.isArray(fngJson?.data) && fngJson.data.length > 0) {
    const val = Number(fngJson.data[0]?.value);
    if (Number.isFinite(val)) {
      fearGreedValue = Math.round(val);
      fearGreedLabel = String(fngJson.data[0]?.value_classification || '');
    }
    if (fngJson.data.length > 1) {
      const prevVal = Number(fngJson.data[1]?.value);
      if (Number.isFinite(prevVal)) fearGreedPrevValue = Math.round(prevVal);
    }
  }

  let btcDominancePct: number | null = null;
  let globalMcapChange24hPct: number | null = null;
  const rawDom = Number(globalJson?.data?.market_cap_percentage?.btc);
  const rawMcapChg = Number(globalJson?.data?.market_cap_change_percentage_24h_usd);
  if (Number.isFinite(rawDom) && rawDom > 0) {
    btcDominancePct = Number(rawDom.toFixed(2));
  }
  if (Number.isFinite(rawMcapChg)) {
    globalMcapChange24hPct = Number(rawMcapChg.toFixed(2));
  }

  const feeds: BtcLiveFeedsPayload = {
    isSpotAvailable,
    spotPrice: isSpotAvailable ? spotPrice : 0,
    spotChange24hPct: Number.isFinite(spotChange24hPct) ? Number(spotChange24hPct.toFixed(2)) : 0,
    high24h: Number.isFinite(high24h) ? high24h : 0,
    low24h: Number.isFinite(low24h) ? low24h : 0,
    quoteVolume24hUsd: Number.isFinite(quoteVolume24hUsd) ? quoteVolume24hUsd : 0,
    isDerivativesAvailable,
    fundingRatePct,
    annualizedFundingPct,
    markPrice: Number.isFinite(markPrice) ? markPrice : isSpotAvailable ? spotPrice : 0,
    indexPrice: Number.isFinite(indexPrice) ? indexPrice : isSpotAvailable ? spotPrice : 0,
    openInterestBtc: Number.isFinite(openInterestBtc) ? Number(openInterestBtc.toFixed(1)) : 0,
    openInterestChange24hPct,
    openInterestChange7dPct,
    longShortRatio,
    longAccountPct,
    fearGreedValue,
    fearGreedLabel,
    fearGreedPrevValue,
    btcDominancePct,
    globalMcapChange24hPct,
    ibitEtf,
    qqqEtf,
    cotBtc,
    fetchedAt: new Date().toISOString(),
  };

  cachedBtcFundamentalFeeds = { fetchedAt: Date.now(), feeds };
  return feeds;
}

// 24/7 Free Real-Time BTC Fundamental Feeds Endpoint (0 Gemini tokens)
app.get('/api/macro-news/fundamental-btc-feeds', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const feeds = await gatherServerBtcFundamentalFeeds(force);
    res.json({
      success: true,
      feeds,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengambil data 24/7 Fundamental BTC.',
    });
  }
});

// Fundamental BTC (BTC/USD) Structural AI Narrative Synthesis endpoint
app.post('/api/macro-news/fundamental-btc', async (req, res) => {
  let baselineSnapshot: FundamentalBtcSnapshot | null = null;
  let resolvedFedWatch: CmeFedWatchState | undefined = undefined;
  try {
    const {
      forceRefresh = false,
      baselineSnapshot: clientBaseline,
      cmeFedWatch: clientFedWatch,
      previousSnapshot,
    } = req.body || {};

    baselineSnapshot = clientBaseline && clientBaseline.instrument === 'BTCUSD' ? clientBaseline : null;
    resolvedFedWatch = clientFedWatch;

    if (!baselineSnapshot || !baselineSnapshot.horizons) {
      const [macroFeeds, extendedFeeds, btcFeeds] = await Promise.all([
        gatherMacroPublicFeeds(Boolean(forceRefresh)),
        gatherServerFundamentalExtendedFeeds(Boolean(forceRefresh)),
        gatherServerBtcFundamentalFeeds(Boolean(forceRefresh)),
      ]);
      resolvedFedWatch = macroFeeds.cmeFedWatch;
      baselineSnapshot = computeFundamentalBtcSnapshot({
        btcFeeds,
        intermarketPulse: {
          dxy: macroFeeds.intermarketPulse.dxy,
          us02y: macroFeeds.intermarketPulse.us02y,
          us10y: macroFeeds.intermarketPulse.us10y,
          vix: macroFeeds.intermarketPulse.vix,
        },
        cmeFedWatch: macroFeeds.cmeFedWatch,
        extendedFeeds,
        previousSnapshot: previousSnapshot || lastServerFundamentalBtcSnapshot,
      });
    }

    if (
      !forceRefresh &&
      lastServerFundamentalBtcSnapshot &&
      lastServerFundamentalBtcSnapshot.sourceMode === 'GEMINI_AI' &&
      lastServerFundamentalBtcSnapshot.fundamentalFingerprint ===
        baselineSnapshot.fundamentalFingerprint
    ) {
      res.json({
        success: true,
        cached: true,
        fallbackUsed: false,
        sourceMode: 'GEMINI_AI',
        modelUsed: lastServerFundamentalBtcSnapshot.modelUsed,
        cmeFedWatch: resolvedFedWatch,
        snapshot: {
          ...baselineSnapshot,
          sourceMode: 'GEMINI_AI',
          modelUsed: lastServerFundamentalBtcSnapshot.modelUsed,
          narrative: lastServerFundamentalBtcSnapshot.narrative,
        },
      });
      return;
    }

    const newsApiKey = getNewsGeminiApiKeys()[0] || '';
    if (!newsApiKey) {
      const fallbackSnapshot: FundamentalBtcSnapshot = {
        ...baselineSnapshot,
        sourceMode: 'DETERMINISTIC_FALLBACK',
        modelUsed: 'fundamental-btc-engine-v1',
      };
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode: 'NO_API_KEY',
        cmeFedWatch: resolvedFedWatch,
        snapshot: fallbackSnapshot,
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: newsApiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
      },
    });

    const isUnchanged = Boolean(
      previousSnapshot &&
        previousSnapshot.fundamentalFingerprint === baselineSnapshot.fundamentalFingerprint
    );

    const promptData = {
      instrument: 'BTCUSD',
      overallBias: baselineSnapshot.overallBias,
      bullishProbability: baselineSnapshot.bullishProbability,
      bearishProbability: baselineSnapshot.bearishProbability,
      horizons: {
        daily1D: baselineSnapshot.horizons.daily1D,
        weekly1W: baselineSnapshot.horizons.weekly1W,
        monthly1M: baselineSnapshot.horizons.monthly1M,
      },
      marketRegime: baselineSnapshot.marketRegime,
      regimeLabelEn: baselineSnapshot.regimeLabelEn,
      isDataUnchangedFromLastCheck: isUnchanged,
      changeDetection: baselineSnapshot.changeDetection,
      topDrivers: baselineSnapshot.drivers.slice(0, 7),
      evidenceSummary: baselineSnapshot.evidenceSummary,
    };

    const btcSystemInstruction = `You are a sharp Senior Crypto & Global Macro Strategist writing a concise, high-conviction daily Fundamental Desk Brief on BTC/USD (Bitcoin) for serious active traders.
CRITICAL RULES:
1. NEVER use trading signal action words like "BUY" or "SELL" anywhere in your output! Strictly describe market direction as "BULLISH" (naik/menguat), "BEARISH" (turun/melemah), or "NEUTRAL" (seimbang/konsolidasi).
2. Write in clean, authoritative, flowing editorial Indonesian (Id) and English (En) — Bloomberg/institutional desk tone. Cite concrete live figures from evidenceSummary/topDrivers (Spot Price, 8H Funding %, Open Interest, Long/Short ratio, IBIT Spot ETF, QQQ, DXY, US10Y, Fear & Greed, CFTC CME BTC).
3. Preserve the exact mathematical probabilities computed in baselineSnapshot — explain WHY those probabilities lean Bullish, Bearish, or Neutral across 1D/1W/1M.
4. HONESTY RULE: If isDataUnchangedFromLastCheck is true, explicitly state at the start that core drivers have not materially shifted since the last check (zero manufactured drama).
5. Structure A–D seamlessly: (A) Crypto Market Regime & what shifted, (B) US Macro Liquidity, DXY, Yields & Spot Bitcoin ETF (IBIT) / Nasdaq (QQQ) capital flows (mentioning weekend equity market closure if IBIT reflects Friday close), (C) 24/7 Perpetual Derivatives Leverage (Funding squeeze asymmetry, Open Interest, Retail L/S crowding), Fear & Greed sentiment & CFTC CME Bitcoin positioning, and (D) Clear 1-Day vs 1-Week vs 1-Month roadmap plus concrete invalidation triggers.`;

    let aiResponseText = '';
    let usedModel = '';
    const modelFailures: Array<{ model: string; code: string }> = [];
    let skippedByCooldownCount = 0;

    for (const model of NEWS_MODEL_CASCADE) {
      const cooldownUntil = newsQuotaCooldownUntilByModel.get(model) || 0;
      if (Date.now() < cooldownUntil) {
        skippedByCooldownCount += 1;
        continue;
      }

      try {
        const response = await withTimeoutAbort(
          (abortSignal) =>
            ai.models.generateContent({
              model,
              contents: `Synthesize this verified BTC/USD 24/7 crypto + macro liquidity dataset into an authoritative A-D Fundamental Desk Brief in Bahasa Indonesia (Id) and English (En):\n${JSON.stringify(
                promptData
              )}`,
              config: {
                abortSignal,
                systemInstruction: btcSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    headlineSummaryId: { type: Type.STRING },
                    headlineSummaryEn: { type: Type.STRING },
                    dataStatusNoteId: { type: Type.STRING },
                    dataStatusNoteEn: { type: Type.STRING },
                    sectionA_Id: { type: Type.STRING },
                    sectionA_En: { type: Type.STRING },
                    sectionB_Id: { type: Type.STRING },
                    sectionB_En: { type: Type.STRING },
                    sectionC_Id: { type: Type.STRING },
                    sectionC_En: { type: Type.STRING },
                    sectionD_Id: { type: Type.STRING },
                    sectionD_En: { type: Type.STRING },
                  },
                  required: [
                    'headlineSummaryId',
                    'headlineSummaryEn',
                    'dataStatusNoteId',
                    'dataStatusNoteEn',
                    'sectionA_Id',
                    'sectionA_En',
                    'sectionB_Id',
                    'sectionB_En',
                    'sectionC_Id',
                    'sectionC_En',
                    'sectionD_Id',
                    'sectionD_En',
                  ],
                },
              },
            }),
          20_000,
          `Fundamental BTC AI (${model})`
        );

        if (response && response.text && response.text.trim()) {
          const candidateParsed = parseAiJsonResponse(response.text);
          if (Object.keys(candidateParsed).length > 0) {
            aiResponseText = response.text;
            usedModel = model;
            break;
          }
          modelFailures.push({ model, code: 'INVALID_JSON' });
          continue;
        }
        modelFailures.push({ model, code: 'EMPTY_RESPONSE' });
      } catch (err: any) {
        const classified = classifyGeminiFailure(err);
        modelFailures.push({ model, code: classified.code });
        if (isGeminiQuotaError(err) || isGeminiModelUnavailableError(err)) {
          newsQuotaCooldownUntilByModel.set(model, Date.now() + 30 * 60 * 1000);
        }
        continue;
      }
    }

    if (!aiResponseText || !usedModel) {
      const aiErrorCode = resolveNewsAiErrorCode(modelFailures, skippedByCooldownCount);
      const fallbackSnapshot: FundamentalBtcSnapshot = {
        ...baselineSnapshot,
        sourceMode: 'DETERMINISTIC_FALLBACK',
        modelUsed: 'fundamental-btc-engine-v1',
      };
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode,
        cmeFedWatch: resolvedFedWatch,
        snapshot: fallbackSnapshot,
      });
      return;
    }

    const aiParsed = parseAiJsonResponse(aiResponseText);
    const enrichedSnapshot: FundamentalBtcSnapshot = {
      ...baselineSnapshot,
      analyzedAt: new Date().toISOString(),
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      narrative: {
        id: {
          headlineSummary: sanitizeNoBuySellServer(
            aiParsed.headlineSummaryId || baselineSnapshot.narrative.id.headlineSummary
          ),
          dataStatusNote: sanitizeNoBuySellServer(
            aiParsed.dataStatusNoteId || baselineSnapshot.narrative.id.dataStatusNote
          ),
          sectionA_StatusAndChange: sanitizeNoBuySellServer(
            aiParsed.sectionA_Id || baselineSnapshot.narrative.id.sectionA_StatusAndChange
          ),
          sectionB_RatesInflationAndGrowth: sanitizeNoBuySellServer(
            aiParsed.sectionB_Id ||
              baselineSnapshot.narrative.id.sectionB_RatesInflationAndGrowth
          ),
          sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellServer(
            aiParsed.sectionC_Id ||
              baselineSnapshot.narrative.id.sectionC_CrossMarketEquitiesCentralBanks
          ),
          sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellServer(
            aiParsed.sectionD_Id ||
              baselineSnapshot.narrative.id.sectionD_HorizonOutlookAndRisks
          ),
        },
        en: {
          headlineSummary: sanitizeNoBuySellServer(
            aiParsed.headlineSummaryEn || baselineSnapshot.narrative.en.headlineSummary
          ),
          dataStatusNote: sanitizeNoBuySellServer(
            aiParsed.dataStatusNoteEn || baselineSnapshot.narrative.en.dataStatusNote
          ),
          sectionA_StatusAndChange: sanitizeNoBuySellServer(
            aiParsed.sectionA_En || baselineSnapshot.narrative.en.sectionA_StatusAndChange
          ),
          sectionB_RatesInflationAndGrowth: sanitizeNoBuySellServer(
            aiParsed.sectionB_En ||
              baselineSnapshot.narrative.en.sectionB_RatesInflationAndGrowth
          ),
          sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellServer(
            aiParsed.sectionC_En ||
              baselineSnapshot.narrative.en.sectionC_CrossMarketEquitiesCentralBanks
          ),
          sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellServer(
            aiParsed.sectionD_En ||
              baselineSnapshot.narrative.en.sectionD_HorizonOutlookAndRisks
          ),
        },
      },
    };

    lastServerFundamentalBtcSnapshot = enrichedSnapshot;
    res.json({
      success: true,
      fallbackUsed: false,
      sourceMode: 'GEMINI_AI',
      modelUsed: usedModel,
      cmeFedWatch: resolvedFedWatch,
      snapshot: enrichedSnapshot,
    });
  } catch {
    if (baselineSnapshot) {
      res.json({
        success: true,
        fallbackUsed: true,
        sourceMode: 'CLIENT_FALLBACK',
        aiErrorCode: 'INTERNAL_ERROR',
        cmeFedWatch: resolvedFedWatch,
        snapshot: {
          ...baselineSnapshot,
          sourceMode: 'DETERMINISTIC_FALLBACK',
          modelUsed: 'fundamental-btc-engine-v1',
        },
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: 'Gagal menyusun analisis Fundamental BTC.',
    });
  }
});

// Multi-Agent Office Chat Desk ("Tanya AI" — Boss Gemini + Divisi Makro [Groq] + Divisi Jurnal [OpenRouter])
app.post('/api/agent-desk/chat', async (req, res) => {
  try {
    const keys = resolveAgentDeskEnvKeys();
    const result = await runAgentDeskOrchestration(req.body, keys);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(result.status).json(result.payload);
  } catch (err: any) {
    res.status(500).json({
      success: false,
      answer: '',
      actionCard: {
        directionClarity: 'INFO_ONLY',
        directionLabel: 'Error Internal',
        spikeWarning: '-',
        riskReminder: '-',
      },
      workflowTrace: [],
      revisionTriggered: false,
      activeProviders: [],
      totalLatencyMs: 0,
      error: 'Maaf, saat ini saya belum bisa memberikan jawaban yang Anda mau. Coba tanyakan lagi beberapa saat lagi ya.',
    });
  }
});

// End-Session Memory Distillation ("Akhiri Sesi / New Day")
app.post('/api/agent-desk/end-session', async (req, res) => {
  try {
    const keys = resolveAgentDeskEnvKeys();
    const result = await runEndSessionMemoryDistillation(req.body, keys);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(result.status).json(result.payload);
  } catch {
    res.status(500).json({
      success: false,
      sessionSummary: '',
      memoryFacts: [],
      latencyMs: 0,
      error: 'Gagal merangkum memori sesi.',
    });
  }
});

// Developer QA / Cleaning Service AI Diagnostics Analyst
app.post('/api/agent-desk/qa-diagnose', async (req, res) => {
  try {
    const keys = resolveAgentDeskEnvKeys();
    const result = await runAiQaDiagnostics(req.body, keys);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(result.status).json(result.payload);
  } catch {
    res.status(500).json({
      success: false,
      healthGrade: 'WARNING',
      summary: '',
      rootCauses: [],
      recommendedActions: [],
      latencyMs: 0,
      error: 'Gagal menjalankan analisa QA AI.',
    });
  }
});

const httpServer = http.createServer(app);
let viteServer: { close: () => Promise<void> } | null = null;

// Vite dev server vs Production static server
const isProd = process.env.NODE_ENV === 'production';
if (isProd) {
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const disableHmr =
    process.env.DISABLE_HMR === 'true' ||
    Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_TIMEOUT_SECONDS);
  const vite = await createServer({
    server: {
      middlewareMode: true,
      allowedHosts: true,
      ws: disableHmr ? (false as const) : undefined,
      hmr: disableHmr ? false : { server: httpServer },
      watch: disableHmr ? null : undefined,
    },
    appType: 'spa',
  });
  viteServer = vite;
  if (disableHmr) {
    const NOOP_VITE_CLIENT_ESM = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== "undefined") {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
const cspNonce = typeof document !== "undefined"
  ? document.querySelector("meta[property=csp-nonce]")?.getAttribute("nonce") || undefined
  : undefined;
let lastInsertedStyle;
function updateStyle(id, content) {
  if (typeof document === "undefined" || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (cspNonce) style.setAttribute("nonce", cspNonce);
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = void 0;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (typeof document === "undefined") return;
  if (linkSheetsMap.has(id)) {
    document
      .querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`)
      .forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
const BaseElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};
class ErrorOverlay extends BaseElement {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`.trimStart();

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(NOOP_VITE_CLIENT_ESM);
    });
  }
  app.use(vite.middlewares);
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[TradeVault Server] Running at http://localhost:${PORT}`);
});

let isShuttingDown = false;
const shutdown = () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  Promise.resolve(viteServer?.close())
    .catch(() => {})
    .finally(() => {
      httpServer.close(() => {
        process.exit(0);
      });
    });
  setTimeout(() => process.exit(0), 500).unref();
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
