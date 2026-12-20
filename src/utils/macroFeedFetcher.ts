import {
  MacroCalendarEvent,
  IntermarketAssetPulse,
  VixRiskPulse,
  GoldPositioningPulse,
  BreakingNewsHeadline,
  CmeFedWatchState,
  RssFeedHealthStatus,
  RssFeedSourceStatus,
  ExtendedMarketAssetPulse,
  CftcCotGoldState,
  FundamentalExtendedFeeds,
  ExternalG10ChinaEvent,
  classifyFomcPillar,
  isInverseUsdIndicator,
  isRelevantUsdMacroEvent,
  isFedSpeechEvent,
  extractExternalG10AndChinaCalendarEvents,
  evaluateSingleEventForGold,
  filterAndScoreBreakingHeadlines,
  parseMacroNumeric,
  isPrimaryHighImpactEvent,
  computeImpliedFedWatchFromMarketQuotes,
  createUnavailableFedWatchState,
  usEasternWallTimeToUtcIso,
  normalizeUsCalendarTimestampToUtcIso,
  mapRawTradingViewEventsToCalendarEvents,
  enrichCalendarEventsWithRawTradingViewActuals,
  isEventReleasedOrImminent,
  isPlaceholderMacroValue,
  RawTradingViewCalendarEvent,
  buildGoogleNewsRssQueryForMissingActual,
  parseGoogleNewsRssItemsFromXml,
  extractVerifiedActualFromWireHeadlines,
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
} from './macroNewsEngine';
import { isMarketDay } from './date';
import { BtcLiveFeedsPayload } from './btcFundamentalEngine';
import {
  buildBackendAuthHeaders,
  getApiEndpointCandidates,
  isNativeAndroidOrIos,
  nativeHttpGetText,
} from './apiConfig';

function isValidFeedPayload(text: string, allowHtml = false): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length < 15) return false;
  const lower = trimmed.slice(0, 300).toLowerCase();
  if (
    lower.includes('keyless_legacy_url') ||
    lower.includes('"error":"a valid api key is required') ||
    lower.includes('error 522') ||
    lower.includes('cloudflare')
  ) {
    return false;
  }
  if (!allowHtml && (lower.startsWith('<!doctype') || lower.startsWith('<html'))) {
    return false;
  }
  return true;
}

/**
 * Multi-layered real-time fetcher for ForexFactory & public financial feeds:
 * 1) Native Android/iOS HTTP via CapacitorHttp (zero CORS, direct device request)
 * 2) Configured TradeVault backend proxy (/api/proxy?url= on Edge Function or Express server)
 * 3) Direct fetch fallback (works for CORS-enabled public APIs & SSR/Node)
 */
export async function fetchWithCorsProxy(
  targetUrl: string,
  timeoutMs = 8000,
  acceptHeader = 'application/json, application/xml, text/xml, text/plain, */*'
): Promise<string> {
  const allowHtml = acceptHeader.toLowerCase().includes('text/html');
  const encodedUrl = encodeURIComponent(targetUrl);

  // Fast path 1 (Native Android APK): CORS-free direct native HTTP via CapacitorHttp
  if (isNativeAndroidOrIos()) {
    const nativeText = await nativeHttpGetText(targetUrl, timeoutMs, acceptHeader);
    if (nativeText && isValidFeedPayload(nativeText, allowHtml)) {
      return nativeText;
    }
  }

  // Fast path 2: Configured standalone backend proxy (/api/proxy?url=...)
  const proxyCandidates = getApiEndpointCandidates('/api/proxy');
  for (const proxyBase of proxyCandidates) {
    try {
      const proxyFullUrl = `${proxyBase}?url=${encodedUrl}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(proxyFullUrl)) {
        const nativeProxyText = await nativeHttpGetText(proxyFullUrl, Math.min(5500, timeoutMs), acceptHeader);
        if (nativeProxyText && isValidFeedPayload(nativeProxyText, allowHtml)) {
          return nativeProxyText;
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(5500, timeoutMs));
        const authHeaders = buildBackendAuthHeaders(proxyFullUrl);
        const res = await fetch(proxyFullUrl, {
          cache: 'no-store',
          headers: { Accept: acceptHeader, 'Cache-Control': 'no-cache', ...authHeaders },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const text = await res.text();
          if (isValidFeedPayload(text, allowHtml)) {
            return text;
          }
        }
      }
    } catch {
      // Try next proxy
    }
  }

  // Strategy 3: Direct fetch (works for CORS-enabled endpoints, Node/SSR, and local network)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(4000, timeoutMs));
    const isGovTarget = /(?:^|\.|\/)(?:bls\.gov|federalreserve\.gov)/i.test(targetUrl);
    const res = await fetch(targetUrl, {
      cache: 'no-store',
      headers: {
        Accept: acceptHeader,
        'User-Agent': isGovTarget
          ? 'TradeVault-Research/1.0 (macro@tradevault.app)'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const text = await res.text();
      if (isValidFeedPayload(text, allowHtml)) {
        return text;
      }
    }
  } catch {
    // All strategies exhausted
  }

  throw new Error(`Semua jalur proxy gagal mengunduh data dari: ${targetUrl}`);
}

/**
 * Parses ForexFactory XML calendar feed (`ff_calendar_thisweek.xml` / `ff_calendar_nextweek.xml`)
 * into the same raw item structure as `ff_calendar_thisweek.json`.
 */
export function parseForexFactoryXml(xmlText: string): Array<{
  title: string;
  country: string;
  date: string;
  impact: string;
  forecast: string;
  previous: string;
  actual?: string;
}> {
  if (!xmlText || !xmlText.includes('<event>')) return [];
  const items: Array<{
    title: string;
    country: string;
    date: string;
    impact: string;
    forecast: string;
    previous: string;
    actual?: string;
  }> = [];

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
    const datePart = cleanTag(block, 'date'); // e.g. 11-13-2026
    const timePart = cleanTag(block, 'time'); // e.g. 1:30pm or 8:30am
    const impact = cleanTag(block, 'impact');
    const forecast = cleanTag(block, 'forecast');
    const previous = cleanTag(block, 'previous');
    const actual = cleanTag(block, 'actual');

    if (!title || !country) continue;

    // Parse MM-DD-YYYY + h:mma/p (ForexFactory XML <time> is UTC; missing/All Day defaults to 08:30 America/New_York EST/EDT)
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

    items.push({
      title,
      country,
      date: isoDate,
      impact,
      forecast,
      previous,
      actual,
    });
  }

  return items;
}

/**
 * Zero-Mock Policy: Never return fake/hardcoded calendar numbers.
 * If all live ForexFactory fetch paths fail, return an empty array `[]` so the UI displays
 * the honest warning: "Gagal memuat kalender live — periksa koneksi atau coba refresh".
 */
export function getClientFallbackCalendarEvents(): MacroCalendarEvent[] {
  return [];
}

async function fetchSingleCalendarSource(jsonUrl: string, xmlUrl?: string): Promise<any[]> {
  try {
    const rawText = await fetchWithCorsProxy(jsonUrl, 8000, 'application/json');
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Try XML backup if JSON endpoint failed or was rate-limited
  }

  if (xmlUrl) {
    try {
      const xmlText = await fetchWithCorsProxy(xmlUrl, 8000, 'application/xml, text/xml');
      const parsedXml = parseForexFactoryXml(xmlText);
      if (parsedXml.length > 0) {
        return parsedXml;
      }
    } catch {
      // XML also failed
    }
  }

  return [];
}

/**
 * Pulls live ForexFactory calendar data across both `thisweek` and `nextweek` feeds
 * using the multi-proxy + XML/JSON pipeline.
 * Maps `title`, `country === 'USD'`, `impact`, `previous`, `forecast`, and `actual` 100% faithfully.
 * Returns `[]` if all live feeds fail (never fabricates numbers).
 */
export async function fetchClientForexFactoryCalendar(): Promise<MacroCalendarEvent[]> {
  try {
    const [thisWeekItems, nextWeekItems] = await Promise.all([
      fetchSingleCalendarSource(
        'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
        'https://nfs.faireconomy.media/ff_calendar_thisweek.xml'
      ),
      fetchSingleCalendarSource(
        'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
        'https://nfs.faireconomy.media/ff_calendar_nextweek.xml'
      ),
    ]);

    const combinedRaw = [...thisWeekItems, ...nextWeekItems];
    if (combinedRaw.length === 0) {
      return [];
    }

    // Filter strictly for USD macro events (country === 'USD')
    const filtered = combinedRaw.filter((item: any) => isRelevantUsdMacroEvent(item));
    if (filtered.length === 0) {
      return [];
    }

    // Deduplicate combined thisweek + nextweek entries by normalized title + minute ISO timestamp
    const seenKeys = new Set<string>();
    const dedupedRaw: any[] = [];
    for (const item of filtered) {
      const titleKey = String(item.title || '').trim().toUpperCase();
      let isoMinuteKey = String(item.date || '');
      try {
        const dt = new Date(item.date);
        if (!isNaN(dt.getTime())) {
          isoMinuteKey = dt.toISOString().slice(0, 16);
        }
      } catch {}
      const uniqueKey = `${titleKey}|${isoMinuteKey}`;
      if (!seenKeys.has(uniqueKey)) {
        seenKeys.add(uniqueKey);
        dedupedRaw.push(item);
      }
    }

    // Sort chronologically across the 14-day window
    dedupedRaw.sort((a, b) => {
      const ta = new Date(a.date).getTime() || 0;
      const tb = new Date(b.date).getTime() || 0;
      return ta - tb;
    });

    const mappedEvents: MacroCalendarEvent[] = dedupedRaw.slice(0, 90).map((item: any, idx: number) => {
      // Exact title from ForexFactory feed (e.g., "Core PPI m/m", "PPI m/m")
      const title = String(item.title || '').trim();
      const previous = String(item.previous ?? '').trim();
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

      const eventCategory: MacroCalendarEvent['eventCategory'] = isPrimaryHighImpactEvent({
        title,
        impact,
        country: 'USD',
      })
        ? 'PRIMARY_HIGH_IMPACT'
        : 'SUPPORTING_REFERENCE';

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
        eventCategory,
      };
    });

    const nowMs = Date.now();
    let workingEvents = mappedEvents;
    const hasMissingReleasedActual = workingEvents.some(
      (ev) => isEventReleasedOrImminent(ev.date, nowMs) && isPlaceholderMacroValue(ev.actual)
    );

    if (hasMissingReleasedActual) {
      try {
        const fromIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString();
        const toIso = new Date(nowMs + 60 * 60 * 1000).toISOString();
        const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=US`;
        const tvJsonStr = await fetchWithCorsProxy(tvUrl, 7500, 'application/json');
        const tvJson = JSON.parse(tvJsonStr);
        const rawList: RawTradingViewCalendarEvent[] = Array.isArray(tvJson?.result) ? tvJson.result : [];
        if (rawList.length > 0) {
          workingEvents = enrichCalendarEventsWithRawTradingViewActuals(workingEvents, rawList, nowMs);
        }
      } catch {
        // Fallback: server history-backfill endpoint (10 days)
        try {
          const backfill10 = await fetchClientHistoricalActualsBackfill(10);
          if (backfill10.length > 0) {
            const rawAdapted: RawTradingViewCalendarEvent[] = backfill10.map((b) => ({
              id: b.id,
              title: b.title,
              country: 'US',
              date: b.date,
              actual: b.actualNum,
              forecast: b.forecastNum,
              previous: b.previousNum,
              unit: b.unit,
              importance: b.impact === 'High' ? 1 : 0,
            }));
            workingEvents = enrichCalendarEventsWithRawTradingViewActuals(workingEvents, rawAdapted, nowMs);
          }
        } catch {
          // Non-blocking: wire RSS & server analyze will still enrich
        }
      }

      // Secondary 0-token enrichment: Google News RSS wire consensus for S&P Global Flash PMI / indicators where TradingView JSON leaves actual: null
      const stillMissingWireEvents = workingEvents.filter((ev) => {
        const evMs = new Date(ev.date).getTime();
        return (
          (ev.impact === 'High' ||
            ev.impact === 'Medium' ||
            isRelevantUsdMacroEvent({ title: ev.title, impact: ev.impact, country: 'USD' })) &&
          !isFedSpeechEvent(ev.title) &&
          Number.isFinite(evMs) &&
          evMs <= nowMs - 30 * 1000 &&
          nowMs - evMs <= 72 * 60 * 60 * 1000 &&
          isPlaceholderMacroValue(ev.actual) &&
          (ev.forecastNum !== null || ev.previousNum !== null)
        );
      });

      if (stillMissingWireEvents.length > 0) {
        const rssCacheByQuery = new Map<string, Array<{ title: string; pubDate: string; pubMs: number }>>();
        for (const ev of stillMissingWireEvents) {
          const q = buildGoogleNewsRssQueryForMissingActual(ev.title);
          if (!q || rssCacheByQuery.has(q)) continue;
          try {
            const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
            const xml = await fetchWithCorsProxy(rssUrl, 6000, 'application/rss+xml, application/xml, text/xml');
            rssCacheByQuery.set(q, parseGoogleNewsRssItemsFromXml(xml));
          } catch {
            rssCacheByQuery.set(q, []);
          }
        }

        workingEvents = workingEvents.map((ev) => {
          if (!isPlaceholderMacroValue(ev.actual)) return ev;
          const q = buildGoogleNewsRssQueryForMissingActual(ev.title);
          if (!q) return ev;
          const headlines = rssCacheByQuery.get(q) || [];
          const extracted = extractVerifiedActualFromWireHeadlines(headlines, ev, nowMs);
          if (!extracted) return ev;
          const evalRes = evaluateSingleEventForGold(
            ev.title,
            extracted.actualNum,
            ev.forecastNum,
            ev.previousNum
          );
          return {
            ...ev,
            actual: extracted.actual,
            actualNum: extracted.actualNum,
            eventBiasForGold: evalRes.bias,
            biasReasonId: evalRes.reasonId,
            biasReasonEn: evalRes.reasonEn,
            actualSource: 'TV_ENRICH',
          };
        });
      }
    }

    return workingEvents;
  } catch (err) {
    console.warn('[MacroClient] Live ForexFactory calendar fetch failed:', err);
    return [];
  }
}

/**
 * Fetches 90-day USD released historical economic calendar events (CPI, PPI, NFP, PCE, FOMC, GDP, Retail Sales, ISM)
 * with 0 Gemini tokens consumed. Tries TradeVault server `/api/macro-news/history-backfill` first,
 * falling back to direct CORS-proxy / native Capacitor fetch against TradingView Economic Calendar API.
 */
export async function fetchClientHistoricalActualsBackfill(days = 90): Promise<MacroCalendarEvent[]> {
  const safeDays = Math.min(180, Math.max(7, Math.round(days)));
  const endpoints = getApiEndpointCandidates(`/api/macro-news/history-backfill?days=${safeDays}`);

  for (const endpoint of endpoints) {
    try {
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(endpoint)) {
        const raw = await nativeHttpGetText(endpoint, 8000, 'application/json');
        if (raw) {
          const json = JSON.parse(raw);
          if (json?.success && Array.isArray(json.events) && json.events.length > 0) {
            return json.events as MacroCalendarEvent[];
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(endpoint, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const json = await res.json();
          if (json?.success && Array.isArray(json.events) && json.events.length > 0) {
            return json.events as MacroCalendarEvent[];
          }
        }
      }
    } catch {
      // Fall through to direct proxy-assisted TradingView calendar fetch
    }
  }

  try {
    const nowMs = Date.now();
    const fromIso = new Date(nowMs - safeDays * 24 * 60 * 60 * 1000).toISOString();
    const toIso = new Date(nowMs + 60 * 60 * 1000).toISOString();
    const tvUrl = `https://economic-calendar.tradingview.com/events?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&countries=US`;
    const jsonStr = await fetchWithCorsProxy(tvUrl, 9000, 'application/json');
    const json = JSON.parse(jsonStr);
    const rawList = Array.isArray(json?.result) ? json.result : [];
    return mapRawTradingViewEventsToCalendarEvents(rawList, nowMs);
  } catch (err) {
    console.warn('[MacroClient] Historical actuals backfill failed:', err);
    return [];
  }
}

function isWeekdayMarketTimestampSec(unixSec: number): boolean {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return true;
  return isMarketDay(unixSec, { useUtc: true, enforceFridayCloseUtc: true });
}

export async function fetchClientYahooAsset(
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
    const encodedTicker = encodeURIComponent(yahooTicker);
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=5m&range=5d&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 8000, 'application/json');
    const json = JSON.parse(jsonStr);
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    if (meta) {
      const timestamps: any[] = result?.timestamp || [];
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
        if (Number.isFinite(c) && c > 0 && isWeekdayMarketTimestampSec(ts)) {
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
      const isNowWeekdayOpen = isWeekdayMarketTimestampSec(Math.floor(Date.now() / 1000));
      const effectivePrice =
        !isNowWeekdayOpen && Number.isFinite(latestCandleClose) && latestCandleClose > 0
          ? latestCandleClose
          : Number.isFinite(regPrice) && regPrice > 0
          ? regPrice
          : latestCandleClose;

      // Prioritize daily previousClose; when flat (0.00% change), KEEP dailyPrev and NEVER fall back to 5-day chartPrev!
      const dailyPrev = Number(meta.previousClose ?? meta.regularMarketPreviousClose);
      const chartPrev = Number(meta.chartPreviousClose);

      let priorDayClose = NaN;
      if (!Number.isFinite(dailyPrev) || dailyPrev <= 0) {
        const regTimeSec = Number(meta.regularMarketTime);
        const latestDayKey = Number.isFinite(regTimeSec) && regTimeSec > 0
          ? new Date(regTimeSec * 1000).toISOString().slice(0, 10)
          : timestamps.length > 0
          ? new Date(Number(timestamps[timestamps.length - 1]) * 1000).toISOString().slice(0, 10)
          : '';
        for (let i = rawCloses.length - 1; i >= 0; i--) {
          const c = Number(rawCloses[i]);
          const ts = Number(timestamps[i]);
          if (!Number.isFinite(c) || c <= 0 || !isWeekdayMarketTimestampSec(ts)) continue;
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
  } catch (err) {
    console.warn(`[MacroClient] Yahoo ticker ${yahooTicker} unavailable:`, err);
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
        ? 'Yield 2Y naik → Sensitivitas suku bunga Fed Hawkish (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'Yield 2Y turun → Pelonggaran ekspektasi suku bunga Fed (BUY XAU/USD)'
        : 'Yield 2Y stabil menunggu keputusan Fed';
    summaryEn =
      direction === 'UP'
        ? '2Y Yield rising → Front-end Fed hawkish pricing (SELL XAU/USD)'
        : direction === 'DOWN'
        ? '2Y Yield falling → Easing near-term rate expectations (BUY XAU/USD)'
        : '2Y Yield stable awaiting Fed catalysts';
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

function buildUs02yIntermarketPulse(params: {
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
        ? 'Yield 2Y naik → Sensitivitas suku bunga Fed Hawkish (SELL XAU/USD)'
        : direction === 'DOWN'
        ? 'Yield 2Y turun → Pelonggaran ekspektasi suku bunga Fed (BUY XAU/USD)'
        : 'Yield 2Y stabil menunggu keputusan Fed',
    summaryEn:
      direction === 'UP'
        ? '2Y Yield rising → Front-end Fed hawkish pricing (SELL XAU/USD)'
        : direction === 'DOWN'
        ? '2Y Yield falling → Easing near-term rate expectations (BUY XAU/USD)'
        : '2Y Yield stable awaiting Fed catalysts',
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    ...reversalMeta,
  };
}

export async function fetchClientUs02yPulse(): Promise<IntermarketAssetPulse> {
  const [primary2y, ztQuote] = await Promise.all([
    fetchYahooQuoteNumbers('2YY=F'),
    fetchYahooQuoteNumbers('ZT=F'),
  ]);

  const primaryAvailable =
    typeof primary2y.price === 'number' && Number.isFinite(primary2y.price) && primary2y.price > 0;
  const primaryFlatFrozen =
    primaryAvailable &&
    (primary2y.intradayBarCount ?? 0) === 0 &&
    typeof primary2y.previousClose === 'number' &&
    Math.abs(primary2y.price! - primary2y.previousClose) < 0.0005;
  const primaryLaggingBehindZt =
    primaryAvailable &&
    typeof primary2y.regularMarketTimeSec === 'number' &&
    typeof ztQuote.regularMarketTimeSec === 'number' &&
    ztQuote.regularMarketTimeSec - primary2y.regularMarketTimeSec > 36 * 3600;

  if (!primaryAvailable || primaryFlatFrozen || primaryLaggingBehindZt) {
    try {
      const dgs2Csv = await fetchWithCorsProxy(
        'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2',
        5000,
        'text/csv, text/plain'
      ).catch(() => '');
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
        return buildUs02yIntermarketPulse({
          price: derived.price,
          previousClose: derived.previousClose,
          yahooTicker: ztQuote.price ? 'ZT=F / DGS2' : 'FRED:DGS2',
          bars: derivedBars,
        });
      }
    } catch {
      // Fall through to primary or unavailable below
    }
  }

  if (primaryAvailable) {
    return buildUs02yIntermarketPulse({
      price: primary2y.price!,
      previousClose: primary2y.previousClose ?? primary2y.price!,
      yahooTicker: '2YY=F',
      bars: primary2y.bars,
    });
  }

  return fetchClientYahooAsset('US02Y', '2YY=F', 'US 2Y Treasury Yield', 4.25, 4.22);
}

function parseRssXml(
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
  if (items.length === 0) {
    const atomEntries = parseOfficialFeedEntries(xmlText, sourceName);
    for (const e of atomEntries) {
      items.push({
        title: e.title,
        source: e.source,
        pubDate: e.pubDate || new Date().toISOString(),
        link: e.link,
        description: e.summary,
      });
    }
  }
  return items;
}

export function getClientFallbackBreakingHeadlines(): BreakingNewsHeadline[] {
  // Zero-Mock Policy: Never return fabricated static headlines when offline.
  return [];
}

export async function fetchClientBreakingHeadlinesWithHealth(): Promise<{
  headlines: BreakingNewsHeadline[];
  rssFeedHealth: RssFeedHealthStatus;
}> {
  // 1. Primary path: Standalone Backend Multi-Source RSS Aggregator (Zero Browser CORS)
  const rssEndpoints = getApiEndpointCandidates('/api/macro-news/rss');
  for (const endpoint of rssEndpoints) {
    try {
      const urlWithTs = `${endpoint}?_t=${Date.now()}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(urlWithTs)) {
        const raw = await nativeHttpGetText(urlWithTs, 9000, 'application/json');
        if (raw) {
          const json = JSON.parse(raw);
          if (json?.success && Array.isArray(json.headlines) && json.rssFeedHealth) {
            return {
              headlines: json.headlines as BreakingNewsHeadline[],
              rssFeedHealth: json.rssFeedHealth as RssFeedHealthStatus,
            };
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const res = await fetch(urlWithTs, {
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const json = await res.json();
          if (json?.success && Array.isArray(json.headlines) && json.rssFeedHealth) {
            return {
              headlines: json.headlines as BreakingNewsHeadline[],
              rssFeedHealth: json.rssFeedHealth as RssFeedHealthStatus,
            };
          }
        }
      }
    } catch {
      // Fall through to next endpoint
    }
  }

  // 2. Fallback: Proxy-assisted 4-source Promise.allSettled fetch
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

  const results = await Promise.allSettled(
    feedConfigs.map(async (cfg) => {
      const items: Array<{ title: string; source: string; pubDate: string; link?: string; description?: string }> = [];
      let anySuccess = false;
      for (const u of cfg.urls) {
        const xml = await fetchWithCorsProxy(u, 6000, 'application/rss+xml, text/xml');
        const parsed = parseRssXml(xml, cfg.name);
        if (parsed.length > 0) {
          anySuccess = true;
          items.push(...parsed);
          break;
        }
      }
      return { cfg, anySuccess, items };
    })
  );

  const combined: Array<{ title: string; source: string; pubDate: string; link?: string; description?: string }> = [];
  const sourcesStatus: RssFeedSourceStatus[] = [];

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const cfg = feedConfigs[i];
    if (r.status === 'fulfilled' && r.value.anySuccess) {
      combined.push(...r.value.items);
      sourcesStatus.push({
        id: cfg.id,
        name: cfg.name,
        active: true,
        itemCount: r.value.items.length,
      });
    } else {
      sourcesStatus.push({
        id: cfg.id,
        name: cfg.name,
        active: false,
        itemCount: 0,
      });
    }
  }

  const headlines = filterAndScoreBreakingHeadlines(combined);
  const activeCount = sourcesStatus.filter((s) => s.active).length;

  return {
    headlines,
    rssFeedHealth: {
      activeCount,
      totalCount: feedConfigs.length,
      sources: sourcesStatus,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function fetchClientBreakingHeadlines(): Promise<BreakingNewsHeadline[]> {
  const res = await fetchClientBreakingHeadlinesWithHealth();
  return res.headlines;
}

async function fetchYahooQuoteNumbers(
  yahooTicker: string
): Promise<{
  price: number | null;
  previousClose: number | null;
  regularMarketTimeSec: number | null;
  intradayBarCount: number;
  bars: IntradayOhlcBar[];
}> {
  try {
    const encodedTicker = encodeURIComponent(yahooTicker);
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=5m&range=5d&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 6500, 'application/json');
    const json = JSON.parse(jsonStr);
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
          if (isWeekdayMarketTimestampSec(ts)) {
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
  } catch {
    // ignore
  }
  return { price: null, previousClose: null, regularMarketTimeSec: null, intradayBarCount: 0, bars: [] };
}

export async function fetchClientVixPulse(): Promise<VixRiskPulse> {
  try {
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('^VIX')}?interval=5m&range=5d&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 6500, 'application/json');
    const json = JSON.parse(jsonStr);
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
  } catch (err) {
    console.warn('[MacroClient] VIX feed unavailable:', err);
  }

  return {
    yahooTicker: '^VIX',
    price: 0,
    changePercent: 0,
    direction: 'FLAT',
    isAvailable: false,
  };
}

export async function fetchClientGoldPositioning(): Promise<GoldPositioningPulse> {
  try {
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('GC=F')}?interval=60m&range=5d&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 6500, 'application/json');
    const json = JSON.parse(jsonStr);
    const result = json?.chart?.result?.[0];
    const meta = result?.meta;
    const timestamps: any[] = result?.timestamp || [];
    const quote = result?.indicators?.quote?.[0] || {};
    const rawCloses: any[] = quote?.close || [];
    const rawHighs: any[] = quote?.high || [];
    const rawLows: any[] = quote?.low || [];

    const bars: Array<{ high: number; low: number; close: number }> = [];
    for (let i = 0; i < rawCloses.length; i++) {
      const c = Number(rawCloses[i]);
      const h = Number(rawHighs[i] ?? c);
      const l = Number(rawLows[i] ?? c);
      const ts = Number(timestamps[i]);
      if (Number.isFinite(c) && c > 0 && isWeekdayMarketTimestampSec(ts)) {
        bars.push({
          high: Number.isFinite(h) && h > 0 ? h : c,
          low: Number.isFinite(l) && l > 0 ? l : c,
          close: c,
        });
      }
    }

    const validCloses = bars.map((b) => b.close);
    const isNowWeekdayOpen = isWeekdayMarketTimestampSec(Math.floor(Date.now() / 1000));
    const latestWeekdayClose = validCloses[validCloses.length - 1];
    const regPrice =
      !isNowWeekdayOpen && Number.isFinite(latestWeekdayClose) && latestWeekdayClose > 0
        ? latestWeekdayClose
        : Number(meta?.regularMarketPrice ?? latestWeekdayClose);

    if (Number.isFinite(regPrice) && regPrice > 0) {
      // ~72 hourly bars = ~3 trading days
      const idx3dAgo = validCloses.length >= 24 ? Math.max(0, validCloses.length - 72) : Math.max(0, validCloses.length - 4);
      const baseClose =
        validCloses.length >= 3
          ? validCloses[idx3dAgo]
          : Number(meta?.chartPreviousClose ?? meta?.previousClose ?? regPrice);
      const change3dPercent =
        Number.isFinite(baseClose) && baseClose > 0
          ? Number((((regPrice - baseClose) / baseClose) * 100).toFixed(2))
          : 0;

      // 6-hour move (last 6 hourly bars)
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

      // 14-period 1H ATR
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
  } catch (err) {
    console.warn('[MacroClient] GC=F positioning unavailable:', err);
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

/**
 * Lightweight 0-Gemini-token real-time Intermarket Pulse fetcher.
 * Pulls live quotes from server `/api/macro-news/intermarket-live` first,
 * falling back to direct client Yahoo Finance fetches if needed.
 */
export async function fetchLiveIntermarketPulseBundle(): Promise<{
  dxy: IntermarketAssetPulse;
  us02y: IntermarketAssetPulse;
  usoil: IntermarketAssetPulse;
  us10y: IntermarketAssetPulse;
  vix: VixRiskPulse;
  goldPositioning: GoldPositioningPulse;
  eurUsd?: ExtendedMarketAssetPulse;
  rbobGasoline?: RbobGasolinePulse;
  creditSpread?: CreditSpreadPulse;
  realYieldProxy?: RealYieldProxyPulse;
  fredMacro?: FredMacroStructuralPulse;
  fetchedAt: string;
} | null> {
  const endpoints = getApiEndpointCandidates('/api/macro-news/intermarket-live');

  for (const endpoint of endpoints) {
    try {
      const urlWithTs = `${endpoint}?_t=${Date.now()}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(urlWithTs)) {
        const raw = await nativeHttpGetText(urlWithTs, 5000, 'application/json');
        if (raw) {
          const data = JSON.parse(raw);
          if (data?.success && data?.intermarketPulse?.dxy?.isAvailable) {
            return {
              ...data.intermarketPulse,
              fetchedAt: data.fetchedAt || new Date().toISOString(),
            };
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(urlWithTs, {
          cache: 'no-store',
          headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data?.intermarketPulse?.dxy?.isAvailable) {
            return {
              ...data.intermarketPulse,
              fetchedAt: data.fetchedAt || new Date().toISOString(),
            };
          }
        }
      }
    } catch {
      // Fall through to next endpoint or client-side Yahoo fetch
    }
  }

  try {
    const [dxy, us02y, usoil, us10y, vix, goldPositioning, eurUsd] = await Promise.all([
      fetchClientYahooAsset('DXY', 'DX-Y.NYB', 'US Dollar Index (DXY)', 104.85, 104.42),
      fetchClientUs02yPulse(),
      fetchClientYahooAsset('USOIL', 'CL=F', 'US Oil WTI Crude', 73.4, 71.95),
      fetchClientYahooAsset('US10Y', '^TNX', 'US 10Y Treasury Yield', 4.38, 4.31),
      fetchClientVixPulse(),
      fetchClientGoldPositioning(),
      fetchClientExtendedAsset({
        symbol: 'EURUSD',
        yahooTicker: 'EURUSD=X',
        name: 'EUR/USD',
        category: 'FX_G10',
        bullishWhenUp: true,
      }),
    ]);

    if (dxy.isAvailable || us10y.isAvailable || usoil.isAvailable || us02y.isAvailable) {
      return {
        dxy,
        us02y,
        usoil,
        us10y,
        vix,
        goldPositioning,
        eurUsd,
        fetchedAt: new Date().toISOString(),
      };
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Automatic Real-Time Backup from Bond & Futures Markets (`ZQ=F` 30-Day Fed Funds Futures & `^IRX` 13-Week T-Bill):
 * Calculates `Implied Fed Funds Rate = 100 - harga ZQ=F` and FOMC Desember 2026 probabilities
 * whenever web search for CME FedWatch is rate-limited or unavailable.
 */
export async function fetchClientFedFundsFuturesBackup(
  us10yPulse?: IntermarketAssetPulse
): Promise<CmeFedWatchState> {
  try {
    const [zqQuote, irxQuote, us2yPulse] = await Promise.all([
      fetchYahooQuoteNumbers('ZQ=F'),
      fetchYahooQuoteNumbers('^IRX'),
      fetchClientUs02yPulse(),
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

export async function fetchClientExtendedAsset(params: {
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
    const encodedTicker = encodeURIComponent(yahooTicker);
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?interval=1d&range=1mo&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 6500, 'application/json');
    const json = JSON.parse(jsonStr);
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
    const latestClose = closes.length > 0 ? closes[closes.length - 1] : NaN;
    const regPrice = Number(meta?.regularMarketPrice);
    const price = Number.isFinite(regPrice) && regPrice > 0 ? regPrice : latestClose;

    if (!Number.isFinite(price) || price <= 0) {
      return unavailable();
    }

    // IMPORTANT: On Yahoo range=1mo, meta.previousClose is undefined and meta.chartPreviousClose is 1 MONTH AGO!
    // Never fall back to chartPreviousClose for 1D changePercent when daily bars are available.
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
            Math.abs(price - lastBar.close) / price < 0.0015)
      );
      previousClose = lastBarMatchesSession
        ? prevBar!.close
        : lastBar
        ? lastBar.close
        : price;
    }

    const changePercent =
      previousClose > 0 ? Number((((price - previousClose) / previousClose) * 100).toFixed(2)) : 0;

    const base5d = closes.length >= 6 ? closes[closes.length - 6] : closes[0] ?? previousClose;
    const change5dPercent =
      Number.isFinite(base5d) && base5d > 0 ? Number((((price - base5d) / base5d) * 100).toFixed(2)) : 0;

    const base20d = closes.length >= 1 ? closes[0] : previousClose;
    const change20dPercent =
      Number.isFinite(base20d) && base20d > 0 ? Number((((price - base20d) / base20d) * 100).toFixed(2)) : 0;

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
      price: Number(price.toFixed(price >= 100 ? 2 : 3)),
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

export async function fetchClientRbobGasolinePulse(): Promise<RbobGasolinePulse> {
  try {
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent('RB=F')}?interval=1d&range=3mo&_t=${Date.now()}`;
    const jsonStr = await fetchWithCorsProxy(targetUrl, 6500, 'application/json');
    const json = JSON.parse(jsonStr);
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

let clientFredMacroCache: { fetchedAt: number; data: FredMacroStructuralPulse } | null = null;
const CLIENT_FRED_TTL_MS = 15 * 60 * 1000;

async function fetchClientFredCsvText(seriesId: string): Promise<string | undefined> {
  try {
    const targetUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
    const text = await fetchWithCorsProxy(targetUrl, 6000, 'text/csv, text/plain, */*');
    return text && text.includes(',') ? text : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchClientFredMacroStructuralPulse(
  forceRefresh = false
): Promise<FredMacroStructuralPulse> {
  if (
    !forceRefresh &&
    clientFredMacroCache &&
    clientFredMacroCache.data.isAvailable &&
    Date.now() - clientFredMacroCache.fetchedAt < CLIENT_FRED_TTL_MS
  ) {
    return clientFredMacroCache.data;
  }

  const [walclCsv, hyOasCsv, breakeven10yCsv, realYield10yCsv, sofrCsv] = await Promise.all([
    fetchClientFredCsvText('WALCL'),
    fetchClientFredCsvText('BAMLH0A0HYM2'),
    fetchClientFredCsvText('T10YIE'),
    fetchClientFredCsvText('DFII10'),
    fetchClientFredCsvText('SOFR'),
  ]);

  const bundle = buildFredMacroStructuralBundle({
    walclCsv,
    hyOasCsv,
    breakeven10yCsv,
    realYield10yCsv,
    sofrCsv,
  });
  if (bundle.isAvailable) {
    clientFredMacroCache = { fetchedAt: Date.now(), data: bundle };
  }
  return bundle;
}

let clientOfficialDigestCache: { fetchedAt: number; data: OfficialFedBlsDigest } | null = null;
const CLIENT_OFFICIAL_DIGEST_TTL_MS = 10 * 60 * 1000;

export async function fetchClientOfficialFedBlsDigest(
  forceRefresh = false
): Promise<OfficialFedBlsDigest> {
  if (
    !forceRefresh &&
    clientOfficialDigestCache &&
    clientOfficialDigestCache.data.isAvailable &&
    Date.now() - clientOfficialDigestCache.fetchedAt < CLIENT_OFFICIAL_DIGEST_TTL_MS
  ) {
    return clientOfficialDigestCache.data;
  }

  // Fast path: backend aggregated official feeds endpoint (zero CORS, cached server-side)
  const endpoints = getApiEndpointCandidates('/api/macro-news/official-feeds');
  for (const endpoint of endpoints) {
    try {
      const urlWithTs = `${endpoint}?_t=${Date.now()}${forceRefresh ? '&force=1' : ''}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(urlWithTs)) {
        const raw = await nativeHttpGetText(urlWithTs, 7000, 'application/json');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.success && parsed?.digest?.isAvailable) {
            clientOfficialDigestCache = { fetchedAt: Date.now(), data: parsed.digest };
            return parsed.digest as OfficialFedBlsDigest;
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(urlWithTs, { cache: 'no-store', signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const parsed = await res.json();
          if (parsed?.success && parsed?.digest?.isAvailable) {
            clientOfficialDigestCache = { fetchedAt: Date.now(), data: parsed.digest };
            return parsed.digest as OfficialFedBlsDigest;
          }
        }
      }
    } catch {
      // Fallback to direct/proxy fetches below
    }
  }

  const safeProxyText = async (u: string, accept: string) => {
    try {
      return await fetchWithCorsProxy(u, 6500, accept);
    } catch {
      return undefined;
    }
  };

  const [monetaryXml, speechesXml, blsCpiAtomXml, blsLatestXml] = await Promise.all([
    safeProxyText('https://www.federalreserve.gov/feeds/press_monetary.xml', 'application/rss+xml, text/xml'),
    safeProxyText('https://www.federalreserve.gov/feeds/speeches.xml', 'application/rss+xml, text/xml'),
    safeProxyText('https://www.bls.gov/feed/cpi.rss', 'application/atom+xml, text/xml'),
    safeProxyText('https://www.bls.gov/feed/bls_latest.rss', 'application/rss+xml, text/xml'),
  ]);

  let fomcStatementHtml: string | undefined;
  if (monetaryXml) {
    const entries = parseOfficialFeedEntries(monetaryXml, 'Federal Reserve Monetary');
    const stmtEntry = entries.find((e) => /FOMC\s+statement/i.test(e.title)) || entries[0];
    if (stmtEntry?.link && /federalreserve\.gov\/newsevents\/pressreleases\/monetary\d+[a-z]?\.htm/i.test(stmtEntry.link)) {
      fomcStatementHtml = await safeProxyText(stmtEntry.link, 'text/html, application/xhtml+xml');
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
    clientOfficialDigestCache = { fetchedAt: Date.now(), data: digest };
  }
  return digest;
}

export async function fetchClientTradeNewsStructuralExtras(forceRefresh = false): Promise<{
  rbobGasoline: RbobGasolinePulse;
  creditSpread: CreditSpreadPulse;
  realYieldProxy: RealYieldProxyPulse;
  fredMacro: FredMacroStructuralPulse;
}> {
  const [rbobGasoline, tipEtf, iefEtf, hygEtf, fredMacro] = await Promise.all([
    fetchClientRbobGasolinePulse(),
    fetchClientExtendedAsset({ symbol: 'TIP', yahooTicker: 'TIP', name: 'TIPS Inflation ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'IEF', yahooTicker: 'IEF', name: 'US 7-10Y Bond ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'HYG', yahooTicker: 'HYG', name: 'High Yield Credit ETF', category: 'CREDIT_STRESS', bullishWhenUp: false }),
    fetchClientFredMacroStructuralPulse(forceRefresh),
  ]);
  return {
    rbobGasoline,
    creditSpread: computeCreditSpreadPulse(hygEtf, iefEtf),
    realYieldProxy: computeRealYieldProxyPulse(tipEtf, iefEtf),
    fredMacro,
  };
}

/**
 * Fetches weekly CFTC Commitments of Traders strictly for benchmark COMEX Gold 100oz (`088691`),
 * excluding Micro Gold / 1-oz retail contracts that distort institutional net positioning.
 */
export async function fetchClientCftcCotGold(): Promise<CftcCotGoldState> {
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
    const cftcUrl =
      'https://publicreporting.cftc.gov/resource/6dca-aqww.json?' +
      "$where=cftc_contract_market_code='088691'&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const jsonStr = await fetchWithCorsProxy(cftcUrl, 7000, 'application/json');
    const rows = JSON.parse(jsonStr);
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '088691',
      assetLabel: 'Emas COMEX',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

export async function fetchClientCftcCotDxy(): Promise<CftcCotGoldState> {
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
    const cftcUrl =
      'https://publicreporting.cftc.gov/resource/6dca-aqww.json?' +
      "$where=cftc_contract_market_code='098662'&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const jsonStr = await fetchWithCorsProxy(cftcUrl, 7000, 'application/json');
    const rows = JSON.parse(jsonStr);
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '098662',
      assetLabel: 'USD Index (DXY)',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

export async function fetchClientExternalG10ChinaCalendar(): Promise<ExternalG10ChinaEvent[]> {
  try {
    const [thisWeek, nextWeek] = await Promise.all([
      fetchSingleCalendarSource(
        'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
        'https://nfs.faireconomy.media/ff_calendar_thisweek.xml'
      ),
      fetchSingleCalendarSource(
        'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
        'https://nfs.faireconomy.media/ff_calendar_nextweek.xml'
      ),
    ]);
    return extractExternalG10AndChinaCalendarEvents([...thisWeek, ...nextWeek]);
  } catch {
    return [];
  }
}

/**
 * Fetches all cross-asset structural feeds needed for Fundamental Gold (0 Gemini tokens):
 * Real yields proxy (TIP/IEF), Wall Street Equities (ES=F/NQ=F), Bond Stress (^MOVE/HYG),
 * Gold Vol (^GVZ), Metals & ETF (GLD/SI=F/HG=F), G10/China FX (EUR/JPY/CNH), BTC liquidity,
 * CFTC COT Gold positioning, and G10/China policy calendar events.
 */
export async function fetchClientExtendedFundamentalFeeds(): Promise<FundamentalExtendedFeeds> {
  // Fast path: backend aggregated endpoint (0 browser CORS)
  const endpoints = getApiEndpointCandidates('/api/macro-news/fundamental-feeds');
  for (const endpoint of endpoints) {
    try {
      const urlWithTs = `${endpoint}?_t=${Date.now()}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(urlWithTs)) {
        const raw = await nativeHttpGetText(urlWithTs, 7000, 'application/json');
        if (raw) {
          const parsed = JSON.parse(raw);
          const resolvedFeeds = parsed?.extendedFeeds || parsed?.feeds;
          if (parsed?.success && resolvedFeeds) {
            return resolvedFeeds as FundamentalExtendedFeeds;
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(urlWithTs, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const parsed = await res.json();
          const resolvedFeeds = parsed?.extendedFeeds || parsed?.feeds;
          if (parsed?.success && resolvedFeeds) {
            return resolvedFeeds as FundamentalExtendedFeeds;
          }
        }
      }
    } catch {
      // Fallback to direct parallel client fetches below
    }
  }

  const [
    esFutures,
    nqFutures,
    tipEtf,
    iefEtf,
    hygEtf,
    moveIndex,
    gvzIndex,
    gldEtf,
    silverFutures,
    copperFutures,
    btcUsd,
    eurUsd,
    usdJpy,
    usdCnh,
    gbpUsd,
    usdChf,
    cotGold,
    cotDxy,
    externalEvents,
  ] = await Promise.all([
    fetchClientExtendedAsset({ symbol: 'ES', yahooTicker: 'ES=F', name: 'S&P 500 Futures', category: 'EQUITY', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'NQ', yahooTicker: 'NQ=F', name: 'Nasdaq 100 Futures', category: 'EQUITY', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'TIP', yahooTicker: 'TIP', name: 'TIPS Inflation ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'IEF', yahooTicker: 'IEF', name: 'US 7-10Y Bond ETF', category: 'REAL_YIELD', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'HYG', yahooTicker: 'HYG', name: 'High Yield Credit ETF', category: 'CREDIT_STRESS', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'MOVE', yahooTicker: '^MOVE', name: 'Bond Volatility (MOVE)', category: 'VOLATILITY', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'GVZ', yahooTicker: '^GVZ', name: 'Gold Volatility (GVZ)', category: 'VOLATILITY', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'GLD', yahooTicker: 'GLD', name: 'SPDR Gold ETF', category: 'METALS_FLOW', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'SILVER', yahooTicker: 'SI=F', name: 'Silver Futures', category: 'METALS_FLOW', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'COPPER', yahooTicker: 'HG=F', name: 'Copper Futures', category: 'METALS_FLOW', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'BTC', yahooTicker: 'BTC-USD', name: 'Bitcoin Liquidity Barometer', category: 'LIQUIDITY', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'EURUSD', yahooTicker: 'EURUSD=X', name: 'EUR/USD', category: 'FX_G10', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'USDJPY', yahooTicker: 'USDJPY=X', name: 'USD/JPY', category: 'FX_G10', bullishWhenUp: false }),
    fetchClientExtendedAsset({ symbol: 'USDCNH', yahooTicker: 'USDCNH=X', name: 'USD/CNH (Offshore Yuan)', category: 'FX_G10', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'GBPUSD', yahooTicker: 'GBPUSD=X', name: 'GBP/USD', category: 'FX_G10', bullishWhenUp: true }),
    fetchClientExtendedAsset({ symbol: 'USDCHF', yahooTicker: 'USDCHF=X', name: 'USD/CHF', category: 'FX_G10', bullishWhenUp: false }),
    fetchClientCftcCotGold(),
    fetchClientCftcCotDxy(),
    fetchClientExternalG10ChinaCalendar(),
  ]);

  return {
    esFutures,
    nqFutures,
    tipEtf,
    iefEtf,
    hygEtf,
    moveIndex,
    gvzIndex,
    gldEtf,
    silverFutures,
    copperFutures,
    btcUsd,
    eurUsd,
    usdJpy,
    usdCnh,
    gbpUsd,
    usdChf,
    cotGold,
    cotDxy,
    externalEvents,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchClientCftcCotBtc(): Promise<CftcCotGoldState> {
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
    const cftcUrl =
      'https://publicreporting.cftc.gov/resource/6dca-aqww.json?' +
      "$where=cftc_contract_market_code='133741'&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=52";
    const jsonStr = await fetchWithCorsProxy(cftcUrl, 7000, 'application/json');
    const rows = JSON.parse(jsonStr);
    const parsed = parseCftcCotSeriesRows(rows, {
      requiredContractCode: '133741',
      assetLabel: 'Bitcoin CME',
    });
    return parsed || unavailable;
  } catch {
    return unavailable;
  }
}

async function fetchClientPublicJsonSafe(url: string, timeoutMs = 6000): Promise<any | null> {
  try {
    const text = await fetchWithCorsProxy(url, timeoutMs, 'application/json');
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Fetches 24/7 free real-time BTC fundamental metrics (Binance Spot, Perpetual Funding/OI/L-S Ratio,
 * Alternative.me Fear & Greed, CoinGecko Global Dominance, Yahoo IBIT ETF + QQQ, CFTC CME BTC 133741).
 * Uses backend aggregator fast path and cleanly falls back to standalone device fetches for Android APK.
 */
export async function fetchClientBtcFundamentalFeeds(
  forceRefresh = false
): Promise<BtcLiveFeedsPayload> {
  const endpoints = getApiEndpointCandidates('/api/macro-news/fundamental-btc-feeds');
  for (const endpoint of endpoints) {
    try {
      const urlWithTs = `${endpoint}?_t=${Date.now()}${forceRefresh ? '&force=1' : ''}`;
      if (isNativeAndroidOrIos() && /^https?:\/\//i.test(urlWithTs)) {
        const raw = await nativeHttpGetText(urlWithTs, 7000, 'application/json');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.success && parsed?.feeds) {
            return parsed.feeds as BtcLiveFeedsPayload;
          }
        }
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(urlWithTs, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const parsed = await res.json();
          if (parsed?.success && parsed?.feeds) {
            return parsed.feeds as BtcLiveFeedsPayload;
          }
        }
      }
    } catch {
      // Fallback cleanly to standalone direct/proxy fetches below
    }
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
    fetchClientPublicJsonSafe('https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT', 6000),
    fetchClientPublicJsonSafe('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', 6000),
    fetchClientPublicJsonSafe('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT', 6000),
    fetchClientPublicJsonSafe('https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=8', 6000),
    fetchClientPublicJsonSafe('https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=1h&limit=2', 6000),
    fetchClientPublicJsonSafe('https://api.alternative.me/fng/?limit=2', 6000),
    fetchClientPublicJsonSafe('https://api.coingecko.com/api/v3/global', 6000),
    fetchClientExtendedAsset({
      symbol: 'IBIT',
      yahooTicker: 'IBIT',
      name: 'iShares Bitcoin Trust ETF',
      category: 'LIQUIDITY',
      bullishWhenUp: true,
    }),
    fetchClientExtendedAsset({
      symbol: 'QQQ',
      yahooTicker: 'QQQ',
      name: 'Invesco QQQ Trust (Nasdaq 100)',
      category: 'EQUITY',
      bullishWhenUp: true,
    }),
    fetchClientCftcCotBtc(),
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

  return {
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
}


