import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  RefreshCw,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Wifi,
  WifiOff,
  Clock,
  Layers,
} from 'lucide-react';
import { useLanguage } from '../../utils/language';
import {
  isNewsCycleOfflineMode,
  setNewsCycleOfflineMode,
  NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT,
  NEWS_CYCLE_OFFLINE_MODE_STORAGE_KEY,
} from '../../utils/apiConfig';
import {
  FundamentalGoldSnapshot,
  FundamentalDirectionBias,
  MacroNewsSnapshot,
  CME_FEDWATCH_LOCAL_STORAGE_KEY,
  MACRO_LOCAL_SYNC_EVENT,
  MACRO_SNAPSHOT_LOCAL_STORAGE_KEY,
  loadLocalCachedFundamentalGoldSnapshotSync,
  loadLocalCachedMacroSnapshotSync,
  formatLiveUpdateClockWib,
  formatTimestampWib,
} from '../../utils/macroNewsEngine';
import {
  FundamentalInstrument,
  FundamentalBtcSnapshot,
  loadActiveFundamentalInstrumentSync,
  saveActiveFundamentalInstrument,
  loadLocalCachedFundamentalBtcSnapshotSync,
} from '../../utils/btcFundamentalEngine';
import {
  executeClientSideFundamentalGoldAnalysis,
  executeClientSideFundamentalBtcAnalysis,
} from '../../utils/clientSideMacroAnalyzer';
import { SMC_OFFLINE_SIGNALS_STORAGE_KEY, SmartHeatmapVerdict } from '../../utils/xauSmartHeatmap';
import { XauSmartHeatmapCard } from './XauSmartHeatmapCard';
import { PolymarketMacroSentimentPanel } from './PolymarketMacroSentimentPanel';

interface FundamentalGoldViewProps {
  isActive?: boolean;
}

const AUTO_REFRESH_TTL_MS = 60 * 60 * 1000;
const BTC_AUTO_REFRESH_TTL_MS = 20 * 60 * 1000;

function getBiasTextColor(bias: FundamentalDirectionBias): string {
  if (bias === 'BULLISH') return 'text-[#059669] dark:text-[#00A878]';
  if (bias === 'BEARISH') return 'text-[#E11D48] dark:text-[#E05260]';
  return 'text-[#526071] dark:text-[#929BA9]';
}

function getVerdictColorClass(verdict: SmartHeatmapVerdict): string {
  if (verdict === 'STRONG_BULLISH' || verdict === 'BULLISH') {
    return 'text-[#059669] dark:text-[#00A878]';
  }
  if (verdict === 'STRONG_BEARISH' || verdict === 'BEARISH') {
    return 'text-[#E11D48] dark:text-[#E05260]';
  }
  return 'text-[#526071] dark:text-[#929BA9]';
}

function BiasArrow({
  bias,
  className = 'w-4 h-4',
}: {
  bias: FundamentalDirectionBias;
  className?: string;
}) {
  if (bias === 'BULLISH') return <ArrowUpRight className={className} />;
  if (bias === 'BEARISH') return <ArrowDownRight className={className} />;
  return <Minus className={className} />;
}

function formatSignedPct(val?: number | null): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
}

export const FundamentalGoldView: React.FC<FundamentalGoldViewProps> = ({ isActive = true }) => {
  const { isEn, tr } = useLanguage();
  const [activeInstrument, setActiveInstrument] = useState<FundamentalInstrument>(() =>
    loadActiveFundamentalInstrumentSync()
  );

  // Isolated XAU/USD state
  const [snapshot, setSnapshot] = useState<FundamentalGoldSnapshot | null>(() =>
    loadLocalCachedFundamentalGoldSnapshotSync()
  );
  const [macroSnapshot, setMacroSnapshot] = useState<MacroNewsSnapshot | null>(() =>
    loadLocalCachedMacroSnapshotSync()
  );
  const [heatmapSyncVersion, setHeatmapSyncVersion] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [showSupportingData, setShowSupportingData] = useState<boolean>(false);
  const isRunningCheckRef = useRef<boolean>(false);
  const lastSyncedMacroAnalyzedAtRef = useRef<string | null>(null);

  // Isolated BTC/USD state
  const [btcSnapshot, setBtcSnapshot] = useState<FundamentalBtcSnapshot | null>(() =>
    loadLocalCachedFundamentalBtcSnapshotSync()
  );
  const [isBtcLoading, setIsBtcLoading] = useState<boolean>(false);
  const [selectedBtcTileId, setSelectedBtcTileId] = useState<string | null>(null);
  const [showBtcSupportingData, setShowBtcSupportingData] = useState<boolean>(false);
  const isRunningBtcCheckRef = useRef<boolean>(false);

  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(() => isNewsCycleOfflineMode());

  const syncCrossModuleFeeds = useCallback(() => {
    setMacroSnapshot(loadLocalCachedMacroSnapshotSync());
    setHeatmapSyncVersion((v) => v + 1);
  }, []);

  const runCheck = useCallback(
    async (opts?: { forceRefresh?: boolean; forceRewriteAi?: boolean }) => {
      if (isRunningCheckRef.current && !opts?.forceRefresh) return;
      isRunningCheckRef.current = true;
      setIsLoading(true);
      try {
        const next = await executeClientSideFundamentalGoldAnalysis({
          forceRefresh: Boolean(opts?.forceRefresh),
          forceRewriteAi: Boolean(opts?.forceRewriteAi),
        });
        setSnapshot(next);
        const latestMacro = loadLocalCachedMacroSnapshotSync();
        if (latestMacro?.analyzedAt) {
          lastSyncedMacroAnalyzedAtRef.current = latestMacro.analyzedAt;
        }
        syncCrossModuleFeeds();
      } catch {
        const cached = loadLocalCachedFundamentalGoldSnapshotSync();
        if (cached) {
          setSnapshot(cached);
        }
        syncCrossModuleFeeds();
      } finally {
        isRunningCheckRef.current = false;
        setIsLoading(false);
      }
    },
    [syncCrossModuleFeeds]
  );

  const runBtcCheck = useCallback(
    async (opts?: { forceRefresh?: boolean; forceRewriteAi?: boolean }) => {
      if (isRunningBtcCheckRef.current && !opts?.forceRefresh) return;
      isRunningBtcCheckRef.current = true;
      setIsBtcLoading(true);
      try {
        const next = await executeClientSideFundamentalBtcAnalysis({
          forceRefresh: Boolean(opts?.forceRefresh),
          forceRewriteAi: Boolean(opts?.forceRewriteAi),
        });
        setBtcSnapshot(next);
      } catch {
        const cached = loadLocalCachedFundamentalBtcSnapshotSync();
        if (cached) {
          setBtcSnapshot(cached);
        }
      } finally {
        isRunningBtcCheckRef.current = false;
        setIsBtcLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const syncOfflineFlag = () => setIsOfflineMode(isNewsCycleOfflineMode());
    const handleMacroSync = () => {
      syncCrossModuleFeeds();
      if (!isActive || isNewsCycleOfflineMode() || activeInstrument !== 'XAUUSD') return;
      const latestMacro = loadLocalCachedMacroSnapshotSync();
      const cachedFg = loadLocalCachedFundamentalGoldSnapshotSync();
      const macroMs = latestMacro?.analyzedAt ? new Date(latestMacro.analyzedAt).getTime() : 0;
      const fgMs = cachedFg?.analyzedAt ? new Date(cachedFg.analyzedAt).getTime() : 0;
      if (
        Number.isFinite(macroMs) &&
        macroMs > fgMs + 15_000 &&
        latestMacro?.analyzedAt !== lastSyncedMacroAnalyzedAtRef.current
      ) {
        lastSyncedMacroAnalyzedAtRef.current = latestMacro?.analyzedAt || null;
        runCheck({ forceRefresh: false });
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === NEWS_CYCLE_OFFLINE_MODE_STORAGE_KEY) {
        syncOfflineFlag();
      }
      if (
        e.key === MACRO_SNAPSHOT_LOCAL_STORAGE_KEY ||
        e.key === CME_FEDWATCH_LOCAL_STORAGE_KEY ||
        e.key === SMC_OFFLINE_SIGNALS_STORAGE_KEY
      ) {
        handleMacroSync();
      }
    };
    window.addEventListener(NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT, syncOfflineFlag);
    window.addEventListener(MACRO_LOCAL_SYNC_EVENT, handleMacroSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT, syncOfflineFlag);
      window.removeEventListener(MACRO_LOCAL_SYNC_EVENT, handleMacroSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, [activeInstrument, isActive, runCheck, syncCrossModuleFeeds]);

  // Trigger initial/stale check for whichever instrument is active
  useEffect(() => {
    if (!isActive) return;
    if (activeInstrument === 'BTCUSD') {
      const cachedBtc = loadLocalCachedFundamentalBtcSnapshotSync();
      if (cachedBtc) {
        setBtcSnapshot(cachedBtc);
        const analyzedMs = new Date(cachedBtc.analyzedAt).getTime();
        const isStale = !Number.isFinite(analyzedMs) || Date.now() - analyzedMs > BTC_AUTO_REFRESH_TTL_MS;
        if (isStale && !isNewsCycleOfflineMode()) {
          runBtcCheck({ forceRefresh: false });
        }
      } else {
        runBtcCheck({ forceRefresh: false });
      }
      return;
    }

    syncCrossModuleFeeds();
    const cached = loadLocalCachedFundamentalGoldSnapshotSync();
    const latestMacro = loadLocalCachedMacroSnapshotSync();
    if (cached) {
      setSnapshot(cached);
      const analyzedMs = new Date(cached.analyzedAt).getTime();
      const macroMs = latestMacro?.analyzedAt ? new Date(latestMacro.analyzedAt).getTime() : 0;
      const nowMs = Date.now();
      const isStale = !Number.isFinite(analyzedMs) || nowMs - analyzedMs > AUTO_REFRESH_TTL_MS;
      const isMacroNewer =
        Number.isFinite(macroMs) &&
        macroMs > analyzedMs + 15_000 &&
        latestMacro?.analyzedAt !== lastSyncedMacroAnalyzedAtRef.current;
      const hasRecentMissingActual = Boolean(
        latestMacro?.calendarEvents?.some((ev) => {
          const evMs = new Date(ev.date).getTime();
          return (
            Number.isFinite(evMs) &&
            evMs <= nowMs - 60_000 &&
            nowMs - evMs <= 72 * 60 * 60 * 1000 &&
            (ev.impact === 'High' || ev.impact === 'Medium') &&
            (ev.forecastNum !== null || ev.previousNum !== null) &&
            (!ev.actual || !ev.actual.trim())
          );
        })
      );
      if ((isStale || isMacroNewer || hasRecentMissingActual) && !isNewsCycleOfflineMode()) {
        if (latestMacro?.analyzedAt) {
          lastSyncedMacroAnalyzedAtRef.current = latestMacro.analyzedAt;
        }
        runCheck({ forceRefresh: false });
      }
    } else {
      runCheck({ forceRefresh: false });
    }
  }, [activeInstrument, isActive, runCheck, runBtcCheck, syncCrossModuleFeeds]);

  const handleSwitchInstrument = (next: FundamentalInstrument) => {
    if (next === activeInstrument) return;
    setActiveInstrument(next);
    saveActiveFundamentalInstrument(next);
  };

  const handleToggleOffline = () => {
    const next = !isOfflineMode;
    setNewsCycleOfflineMode(next);
    setIsOfflineMode(next);
    if (activeInstrument === 'BTCUSD') {
      runBtcCheck({ forceRefresh: !next });
    } else {
      runCheck({ forceRefresh: !next });
    }
  };

  const handleRefreshActive = () => {
    if (activeInstrument === 'BTCUSD') {
      runBtcCheck({ forceRefresh: true, forceRewriteAi: true });
    } else {
      runCheck({ forceRefresh: true, forceRewriteAi: true });
    }
  };

  const activeLoading = activeInstrument === 'BTCUSD' ? isBtcLoading : isLoading;
  const activeHeaderSnapshot = activeInstrument === 'BTCUSD' ? btcSnapshot : snapshot;

  // =====================================
  // XAU/USD Derived Display Data
  // =====================================
  const langBlock = snapshot ? (isEn ? snapshot.narrative.en : snapshot.narrative.id) : null;
  const overallTextClass = getBiasTextColor(snapshot?.overallBias || 'NEUTRAL');
  const dominantPercent = snapshot
    ? snapshot.overallBias === 'BEARISH'
      ? snapshot.bearishProbability
      : snapshot.bullishProbability
    : 50;

  const horizonItems = snapshot
    ? [
        {
          key: '1D',
          label: tr('1 Hari ke Depan', 'Next 1 Day'),
          subLabel: tr('Sentimen Harian', 'Near-Term Pulse'),
          data: snapshot.horizons.daily1D,
        },
        {
          key: '1W',
          label: tr('1 Minggu ke Depan', 'Next 1 Week'),
          subLabel: tr('Arah Mingguan', 'Weekly Swing'),
          data: snapshot.horizons.weekly1W,
        },
        {
          key: '1M',
          label: tr('1 Bulan ke Depan', 'Next 1 Month'),
          subLabel: tr('Struktur Besar', 'Broad Trend'),
          data: snapshot.horizons.monthly1M,
        },
      ]
    : [];

  const ev = snapshot?.evidenceSummary;
  const supportingMetrics = ev
    ? [
        {
          label: 'DXY (US Dollar)',
          value: ev.dxyPrice ? ev.dxyPrice.toFixed(2) : '—',
          sub: formatSignedPct(ev.dxyChangePct),
        },
        {
          label: 'US10Y Yield',
          value: ev.us10yPrice ? `${ev.us10yPrice.toFixed(2)}%` : '—',
          sub: formatSignedPct(ev.us10yChangePct),
        },
        {
          label: 'US02Y Yield',
          value: ev.us02yPrice ? `${ev.us02yPrice.toFixed(2)}%` : '—',
          sub: tr('Bunga Jangka Pendek', 'Front-End Rate'),
        },
        {
          label: 'Real Yield (TIP vs IEF)',
          value: formatSignedPct(ev.tipIefChangePct),
          sub: tr('Ekspektasi Inflasi Riil', 'Inflation-Adjusted Proxy'),
        },
        {
          label: 'S&P 500 (ES=F)',
          value: formatSignedPct(ev.esChangePct),
          sub: tr('Saham Utama AS', 'US Broad Equities'),
        },
        {
          label: 'Nasdaq 100 (NQ=F)',
          value: formatSignedPct(ev.nqChangePct),
          sub: tr('Saham Teknologi AS', 'Tech & Growth Appetite'),
        },
        {
          label: 'VIX / MOVE',
          value: `${ev.vixPrice ? ev.vixPrice.toFixed(1) : '—'} / ${ev.movePrice ? ev.movePrice.toFixed(0) : '—'}`,
          sub: tr('Volatilitas Saham & Obligasi', 'Equity & Bond Volatility'),
        },
        {
          label: 'GLD ETF / GVZ',
          value: `${formatSignedPct(ev.gldChangePct)} · ${ev.gvzPrice ? ev.gvzPrice.toFixed(1) : '—'}`,
          sub: tr('Arus ETF Emas Dunia', 'Gold ETF Flow & Vol'),
        },
        {
          label: 'USD/CNH (Yuan)',
          value: formatSignedPct(ev.usdCnhChangePct),
          sub: tr('Daya Beli Asia & PBoC', 'Asia & China FX Tone'),
        },
        {
          label: 'WTI Oil',
          value: formatSignedPct(ev.usOilChangePct),
          sub: tr('Tekanan Energi Inflasi', 'Energy Inflation Channel'),
        },
        {
          label: 'CFTC COT Gold',
          value:
            typeof ev.cftcNetPercentile === 'number' ? `${ev.cftcNetPercentile}/100` : '—',
          sub: ev.cftcReportDate || tr('Posisi Institusi', 'Managed Money'),
        },
        {
          label: 'CME FedWatch',
          value:
            ev.fedWatchDominant && ev.fedWatchDominant !== 'UNAVAILABLE'
              ? ev.fedWatchDominant === 'CUT' && typeof ev.fedWatchCutPct === 'number'
                ? `CUT ${ev.fedWatchCutPct.toFixed(1)}%`
                : ev.fedWatchDominant === 'HIKE' && typeof ev.fedWatchHikePct === 'number'
                ? `HIKE ${ev.fedWatchHikePct.toFixed(1)}%`
                : ev.fedWatchDominant === 'HOLD' && typeof ev.fedWatchHoldPct === 'number'
                ? `HOLD ${ev.fedWatchHoldPct.toFixed(1)}%`
                : ev.fedWatchDominant
              : '—',
          sub: ev.fedWatchMeeting
            ? `${ev.fedWatchMeeting}${
                typeof ev.fedWatchCutPct === 'number' && ev.fedWatchDominant !== 'CUT'
                  ? ` · Cut ${ev.fedWatchCutPct.toFixed(0)}%`
                  : ''
              }`
            : tr('Ekspektasi Suku Bunga', 'Fed Rate Pricing'),
        },
      ]
    : [];

  // =====================================
  // BTC/USD Derived Display Data
  // =====================================
  const btcLangBlock = btcSnapshot
    ? isEn
      ? btcSnapshot.narrative.en
      : btcSnapshot.narrative.id
    : null;
  const btcOverallTextClass = getBiasTextColor(btcSnapshot?.overallBias || 'NEUTRAL');
  const btcDominantPercent = btcSnapshot
    ? btcSnapshot.overallBias === 'BEARISH'
      ? btcSnapshot.bearishProbability
      : btcSnapshot.bullishProbability
    : 50;

  const btcHorizonItems = btcSnapshot
    ? [
        {
          key: '1D',
          label: tr('1 Hari ke Depan', 'Next 1 Day'),
          subLabel: tr('Aliran 24J & Leverage', '24H Tape & Leverage'),
          data: btcSnapshot.horizons.daily1D,
        },
        {
          key: '1W',
          label: tr('1 Minggu ke Depan', 'Next 1 Week'),
          subLabel: tr('Arus ETF & Swing', 'ETF Flows & Swing'),
          data: btcSnapshot.horizons.weekly1W,
        },
        {
          key: '1M',
          label: tr('1 Bulan ke Depan', 'Next 1 Month'),
          subLabel: tr('Siklus Likuiditas', 'Macro Liquidity Cycle'),
          data: btcSnapshot.horizons.monthly1M,
        },
      ]
    : [];

  const btcEv = btcSnapshot?.evidenceSummary;
  const btcSupportingMetrics = btcEv
    ? [
        {
          label: 'BTC Spot (Binance)',
          value: btcEv.btcPrice ? `$${Math.round(btcEv.btcPrice).toLocaleString()}` : '—',
          sub: `${formatSignedPct(btcEv.btcChange24hPct)} (24J)`,
        },
        {
          label: 'Funding Rate (8H)',
          value:
            typeof btcEv.fundingRatePct === 'number'
              ? `${btcEv.fundingRatePct >= 0 ? '+' : ''}${btcEv.fundingRatePct.toFixed(4)}%`
              : '—',
          sub:
            typeof btcEv.annualizedFundingPct === 'number'
              ? `${btcEv.annualizedFundingPct.toFixed(1)}% APR`
              : tr('Suku Bunga Perps', 'Perp Carry'),
        },
        {
          label: 'Open Interest Futures',
          value: btcEv.openInterestBtc
            ? `${Math.round(btcEv.openInterestBtc).toLocaleString()} BTC`
            : '—',
          sub: `24J ${formatSignedPct(btcEv.openInterestChange24hPct)}`,
        },
        {
          label: 'Long / Short Ratio',
          value:
            typeof btcEv.longShortRatio === 'number' ? `${btcEv.longShortRatio.toFixed(2)}x` : '—',
          sub:
            typeof btcEv.longAccountPct === 'number'
              ? `${btcEv.longAccountPct.toFixed(1)}% Akun Long`
              : tr('Distribusi Akun', 'Account Skew'),
        },
        {
          label: 'Crypto Fear & Greed',
          value: typeof btcEv.fearGreedValue === 'number' ? `${btcEv.fearGreedValue}/100` : '—',
          sub: btcEv.fearGreedLabel || tr('Sentimen Kripto', 'Market Mood'),
        },
        {
          label: 'BTC Dominance (BTC.D)',
          value:
            typeof btcEv.btcDominancePct === 'number'
              ? `${btcEv.btcDominancePct.toFixed(2)}%`
              : '—',
          sub: `Cap 24J ${formatSignedPct(btcEv.globalMcapChange24hPct)}`,
        },
        {
          label: 'Spot ETF (IBIT)',
          value: formatSignedPct(btcEv.ibitChangePct),
          sub: `5D ${formatSignedPct(btcEv.ibit5dChangePct)}`,
        },
        {
          label: 'Nasdaq 100 (QQQ)',
          value: formatSignedPct(btcEv.qqqChangePct),
          sub: tr('Korelasi Saham Tech', 'Risk-On Beta'),
        },
        {
          label: 'DXY (US Dollar)',
          value: btcEv.dxyPrice ? btcEv.dxyPrice.toFixed(2) : '—',
          sub: formatSignedPct(btcEv.dxyChangePct),
        },
        {
          label: 'US10Y / US02Y',
          value: `${btcEv.us10yPrice ? `${btcEv.us10yPrice.toFixed(2)}%` : '—'} / ${
            btcEv.us02yPrice ? `${btcEv.us02yPrice.toFixed(2)}%` : '—'
          }`,
          sub: tr('Yield Obligasi AS', 'US Treasury Yields'),
        },
        {
          label: 'VIX Fear Index',
          value: btcEv.vixPrice ? btcEv.vixPrice.toFixed(1) : '—',
          sub: tr('Tekanan Risiko Saham', 'Equity Stress'),
        },
        {
          label: 'CFTC CME Bitcoin',
          value:
            typeof btcEv.cftcBtcPercentile === 'number' ? `${btcEv.cftcBtcPercentile}/100` : '—',
          sub: btcEv.cftcBtcReportDate || tr('Kontrak CME 133741', 'CME Futures COT'),
        },
      ]
    : [];

  const selectedBtcTile =
    btcSnapshot?.heatmap.tiles.find((t) => t.id === selectedBtcTileId) || null;

  return (
    <div
      data-testid="fundamental-gold-view"
      className="space-y-8 pb-12 text-[#0F172A] dark:text-[#F2F4F7] font-sans"
    >
      {/* MINIMALIST HEADER & SINGLE META STRIP + INSTRUMENT SWITCH */}
      <div className="space-y-2.5 pb-4 border-b border-[#E4E4E7] dark:border-[#20252D]">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xs font-bold uppercase tracking-[0.12em] text-[#0F172A] dark:text-[#F2F4F7] truncate">
                {activeInstrument === 'BTCUSD'
                  ? tr('FUNDAMENTAL BITCOIN · BTC/USD', 'FUNDAMENTAL BITCOIN · BTC/USD')
                  : tr('FUNDAMENTAL GOLD · XAU/USD', 'FUNDAMENTAL GOLD · XAU/USD')}
              </h1>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isOfflineMode
                    ? 'bg-[#D97706] dark:bg-[#F59E0B]'
                    : 'bg-[#059669] dark:bg-[#00A878]'
                }`}
              />
            </div>
            <p className="text-[11px] text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums truncate mt-0.5">
              {activeHeaderSnapshot
                ? `${
                    isEn
                      ? activeHeaderSnapshot.cadenceSchedule.currentSlotLabelEn
                      : activeHeaderSnapshot.cadenceSchedule.currentSlotLabelId
                  } · ${formatLiveUpdateClockWib(
                    activeHeaderSnapshot.analyzedAt,
                    isEn ? 'en' : 'id'
                  )}`
                : activeInstrument === 'BTCUSD'
                ? tr(
                    'Pasar 24/7 aktif · Spot, Funding/OI, ETF IBIT & Likuiditas AS',
                    '24/7 live market · Spot, Funding/OI, IBIT ETF & US Liquidity'
                  )
                : tr(
                    'Jadwal optimal 3x/hari (07:30 · 14:30 · 20:30 WIB)',
                    'Optimal cadence 3x/day (07:30 · 14:30 · 20:30 WIB)'
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {/* Compact Monochrome Segmented Switcher: XAU/USD | BTC/USD */}
            <div
              data-testid="fundamental-instrument-switch"
              role="group"
              aria-label={tr('Pilih Instrumen Fundamental', 'Select Fundamental Instrument')}
              className="inline-flex items-center p-0.5 rounded-full bg-[#F4F4F5] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D]"
            >
              <button
                type="button"
                data-testid="switch-instrument-xau"
                aria-pressed={activeInstrument === 'XAUUSD'}
                onClick={() => handleSwitchInstrument('XAUUSD')}
                className={`h-7 px-3 rounded-full text-[11px] font-mono-numbers tracking-tight transition-colors cursor-pointer ${
                  activeInstrument === 'XAUUSD'
                    ? 'bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] font-bold'
                    : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] font-semibold'
                }`}
              >
                XAU/USD
              </button>
              <button
                type="button"
                data-testid="switch-instrument-btc"
                aria-pressed={activeInstrument === 'BTCUSD'}
                onClick={() => handleSwitchInstrument('BTCUSD')}
                className={`h-7 px-3 rounded-full text-[11px] font-mono-numbers tracking-tight transition-colors cursor-pointer ${
                  activeInstrument === 'BTCUSD'
                    ? 'bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] font-bold'
                    : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] font-semibold'
                }`}
              >
                BTC/USD
              </button>
            </div>

            <button
              type="button"
              onClick={handleToggleOffline}
              data-testid="fundamental-offline-toggle"
              aria-label={
                isOfflineMode
                  ? tr('Mode Offline Aktif', 'Offline Mode Active')
                  : tr('Mode Online Aktif', 'Online Mode Active')
              }
              title={
                isOfflineMode
                  ? tr(
                      'Mode Offline aktif. Klik untuk kembali Online.',
                      'Offline Mode active. Click to go Online.'
                    )
                  : tr(
                      'Aktifkan Mode Offline untuk hemat kuota.',
                      'Enable Offline Mode to save quota.'
                    )
              }
              className={`h-8 w-8 p-0 inline-flex items-center justify-center rounded-full border transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
                isOfflineMode
                  ? 'bg-[#D97706]/10 dark:bg-[#F59E0B]/15 border-[#D97706]/40 dark:border-[#F59E0B]/40 text-[#B45309] dark:text-[#F59E0B]'
                  : 'bg-white dark:bg-[#101318] border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-[#059669] dark:text-[#00A878]'
              }`}
            >
              {isOfflineMode ? (
                <WifiOff className="w-3.5 h-3.5 stroke-[2]" />
              ) : (
                <Wifi className="w-3.5 h-3.5 stroke-[1.75]" />
              )}
            </button>

            <button
              type="button"
              onClick={handleRefreshActive}
              disabled={activeLoading}
              data-testid="fundamental-refresh-button"
              className="h-8 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-full bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] hover:opacity-90 text-xs font-semibold transition-opacity disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 stroke-[2] ${activeLoading ? 'animate-spin' : ''}`}
              />
              <span>
                {activeLoading
                  ? tr('Menyusun...', 'Checking...')
                  : tr('Cek Pembaruan', 'Check Updates')}
              </span>
            </button>
          </div>
        </div>

        {/* Single Inline Status / Cadence Meta Line */}
        <div
          data-testid="fundamental-status-strip"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[#526071] dark:text-[#929BA9]"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Clock className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {activeHeaderSnapshot
                ? isEn
                  ? activeHeaderSnapshot.changeDetection.statusTitleEn
                  : activeHeaderSnapshot.changeDetection.statusTitleId
                : tr('Menunggu pembacaan awal...', 'Waiting for initial readout...')}
            </span>
          </span>
          {activeHeaderSnapshot?.changeDetection.previousAnalyzedAt && (
            <span className="font-mono-numbers tabular-nums shrink-0">
              {tr('Pembanding:', 'Previous:')}{' '}
              {formatTimestampWib(
                activeHeaderSnapshot.changeDetection.previousAnalyzedAt,
                isEn ? 'en' : 'id'
              )}
            </span>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* ACTIVE VIEW: BTC/USD OR XAU/USD (STRICTLY ISOLATED ENGINES)       */}
      {/* ================================================================= */}
      {activeInstrument === 'BTCUSD' ? (
        !btcSnapshot ? (
          <div className="space-y-6 vlo-view-fade">
            <div className="space-y-4 pb-8 border-b border-[#E4E4E7] dark:border-[#20252D]">
              <div className="h-3 w-48 rounded vlo-skeleton" />
              <div className="h-9 w-56 rounded-xl vlo-skeleton" />
              <div className="h-2 w-full rounded-full vlo-skeleton" />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <div className="h-14 rounded-lg vlo-skeleton" />
                <div className="h-14 rounded-lg vlo-skeleton" />
                <div className="h-14 rounded-lg vlo-skeleton" />
              </div>
            </div>
            <div className="space-y-3">
              <div className="h-4 w-44 rounded vlo-skeleton" />
              <div className="h-3.5 w-full rounded vlo-skeleton" />
              <div className="h-3.5 w-11/12 rounded vlo-skeleton" />
              <p className="text-[11px] text-[#526071] dark:text-[#929BA9] pt-1">
                {tr(
                  'Mengambil data 24/7 Spot Binance, Funding Rate, Open Interest, Spot ETF IBIT, Fear & Greed, serta DXY & Yield AS...',
                  'Fetching 24/7 Binance Spot, Funding Rate, Open Interest, IBIT Spot ETF, Fear & Greed, and US liquidity feeds...'
                )}
              </p>
            </div>
          </div>
        ) : (
          <div data-testid="fundamental-btc-panel" className="space-y-8">
            {/* SECTION 01 — BTC HERO PROBABILITY & HORIZON MATRIX */}
            <section
              data-testid="btc-hero-card"
              className="space-y-5 pb-8 border-b border-[#E4E4E7] dark:border-[#20252D]"
            >
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                <div className="space-y-1.5">
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#526071] dark:text-[#929BA9]">
                    {tr(
                      '01 / ARAH FUNDAMENTAL BITCOIN & HORIZON',
                      '01 / BITCOIN FUNDAMENTAL DIRECTION & HORIZONS'
                    )}
                  </span>
                  <div className="flex items-center gap-3 flex-wrap pt-0.5">
                    <span
                      data-testid="btc-overall-bias"
                      className={`inline-flex items-center gap-1.5 text-3xl sm:text-4xl font-bold tracking-tight font-mono-numbers tabular-nums ${btcOverallTextClass}`}
                    >
                      <BiasArrow
                        bias={btcSnapshot.overallBias}
                        className="w-7 h-7 sm:w-8 sm:h-8"
                      />
                      <span>
                        {btcSnapshot.overallBias === 'NEUTRAL'
                          ? tr('SEIMBANG', 'NEUTRAL')
                          : btcSnapshot.overallBias}
                      </span>
                      <span>{btcDominantPercent}%</span>
                    </span>

                    {typeof btcEv?.btcPrice === 'number' && btcEv.btcPrice > 0 && (
                      <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] pt-1">
                        Spot ${Math.round(btcEv.btcPrice).toLocaleString()} (
                        {formatSignedPct(btcEv.btcChange24hPct)} 24J)
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-[#526071] dark:text-[#929BA9]">
                    {tr('Regime Pasar:', 'Market Regime:')}{' '}
                    <span className="text-[#0F172A] dark:text-[#F2F4F7] font-semibold">
                      {isEn ? btcSnapshot.regimeLabelEn : btcSnapshot.regimeLabelId}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#059669] dark:bg-[#00A878]" />
                    <span>BULLISH {btcSnapshot.bullishProbability}%</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#E11D48] dark:bg-[#E05260]" />
                    <span>BEARISH {btcSnapshot.bearishProbability}%</span>
                  </span>
                </div>
              </div>

              {/* Minimal Split Probability Hairline Bar */}
              <div className="space-y-2.5">
                <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#F4F4F5] dark:bg-[#1B2029]">
                  <div
                    className="h-full bg-[#059669] dark:bg-[#00A878] transition-all duration-300"
                    style={{ width: `${btcSnapshot.bullishProbability}%` }}
                  />
                  <div
                    className="h-full bg-[#E11D48] dark:bg-[#E05260] transition-all duration-300"
                    style={{ width: `${btcSnapshot.bearishProbability}%` }}
                  />
                </div>
                {btcLangBlock?.headlineSummary && (
                  <p className="text-sm sm:text-base font-medium leading-relaxed text-[#0F172A] dark:text-[#F2F4F7] text-editorial-justify">
                    {btcLangBlock.headlineSummary}
                  </p>
                )}
              </div>

              {/* 3 Horizon Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E4E7] dark:divide-[#20252D] pt-4 border-t border-[#E4E4E7] dark:border-[#20252D]">
                {btcHorizonItems.map((h, idx) => {
                  const hTextClass = getBiasTextColor(h.data.bias);
                  const hPct =
                    h.data.bias === 'BEARISH'
                      ? h.data.bearishProbability
                      : h.data.bullishProbability;
                  return (
                    <div
                      key={h.key}
                      data-testid={`btc-horizon-${h.key}`}
                      className={`flex items-center justify-between gap-3 py-2.5 sm:py-1 ${
                        idx === 0 ? 'sm:pr-5' : idx === 1 ? 'sm:px-5' : 'sm:pl-5'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {h.label}
                        </div>
                        <div className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                          {h.subLabel}
                        </div>
                      </div>
                      <div className="text-right font-mono-numbers tabular-nums">
                        <div className={`text-sm font-bold ${hTextClass}`}>
                          {h.data.bias === 'NEUTRAL' ? tr('NETRAL', 'NEUTRAL') : h.data.bias} {hPct}%
                        </div>
                        <div className="text-[10px] text-[#526071] dark:text-[#929BA9]">
                          {h.data.bullishProbability}% / {h.data.bearishProbability}%
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* SECTION 02 — BTC/USD SMART HEATMAP (3x3 HAIRLINE MATRIX) */}
            <section
              data-testid="btc-smart-heatmap"
              aria-label={tr('Smart Heatmap BTC/USD', 'BTC/USD Smart Heatmap')}
              className="space-y-4 pb-8 border-b border-[#E4E4E7] dark:border-[#20252D]"
            >
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#526071] dark:text-[#929BA9]">
                    {tr(
                      '02 / SMART HEATMAP · DAMPAK KE BTC/USD',
                      '02 / SMART HEATMAP · IMPACT ON BTC/USD'
                    )}
                  </span>
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    <h2
                      className={`text-base sm:text-lg font-bold tracking-tight ${getVerdictColorClass(
                        btcSnapshot.heatmap.verdict
                      )}`}
                    >
                      {isEn
                        ? btcSnapshot.heatmap.verdictTitleEn
                        : btcSnapshot.heatmap.verdictTitleId}
                    </h2>
                    <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                      {btcSnapshot.heatmap.bullishCount} Bullish · {btcSnapshot.heatmap.bearishCount}{' '}
                      Bearish · {btcSnapshot.heatmap.neutralCount} {tr('Netral', 'Neutral')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3.5 text-[11px] text-[#526071] dark:text-[#929BA9] shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#059669] dark:bg-[#00A878]" />
                    <span>{tr('Dukung BTC', 'Bullish BTC')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#E11D48] dark:bg-[#E05260]" />
                    <span>{tr('Tekan BTC', 'Bearish BTC')}</span>
                  </span>
                </div>
              </div>

              <p className="text-xs sm:text-sm text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                {isEn
                  ? btcSnapshot.heatmap.verdictSummaryEn
                  : btcSnapshot.heatmap.verdictSummaryId}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-xl overflow-hidden">
                {btcSnapshot.heatmap.tiles.map((tile) => {
                  const isSelected = selectedBtcTileId === tile.id;
                  const effectTextClass =
                    tile.xauEffect === 'BULLISH'
                      ? 'text-[#059669] dark:text-[#00A878]'
                      : tile.xauEffect === 'BEARISH'
                      ? 'text-[#E11D48] dark:text-[#E05260]'
                      : 'text-[#526071] dark:text-[#929BA9]';
                  const metricSubText =
                    isEn && tile.metricSubEn ? tile.metricSubEn : tile.metricSub;

                  return (
                    <button
                      key={tile.id}
                      type="button"
                      data-testid={`btc-heatmap-tile-${tile.id}`}
                      aria-pressed={isSelected}
                      onClick={() =>
                        setSelectedBtcTileId((prev) => (prev === tile.id ? null : tile.id))
                      }
                      className={`text-left p-3.5 sm:px-4 sm:py-3.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 flex flex-col justify-between gap-2 min-h-[104px] ${
                        isSelected
                          ? 'bg-[#F4F4F5] dark:bg-[#161A22]'
                          : 'bg-white dark:bg-[#101318] hover:bg-[#FAFAFA] dark:hover:bg-[#161A22]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <span className="text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] leading-snug break-words min-w-0">
                          {isEn ? tile.labelEn : tile.labelId}
                        </span>
                        <span className={`shrink-0 mt-0.5 ${effectTextClass}`} aria-hidden="true">
                          {tile.xauEffect === 'BULLISH' ? (
                            <ArrowUpRight className="w-3.5 h-3.5 stroke-[2]" />
                          ) : tile.xauEffect === 'BEARISH' ? (
                            <ArrowDownRight className="w-3.5 h-3.5 stroke-[2]" />
                          ) : (
                            <Minus className="w-3.5 h-3.5 stroke-[2]" />
                          )}
                        </span>
                      </div>

                      <div className="space-y-0.5 min-w-0">
                        <div className="text-base sm:text-lg font-bold font-mono-numbers tabular-nums tracking-tight text-[#0F172A] dark:text-[#F2F4F7] leading-tight break-words">
                          {tile.metricValue}
                        </div>
                        {metricSubText && (
                          <div className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] leading-snug break-words">
                            {metricSubText}
                          </div>
                        )}
                      </div>

                      <div className="flex items-baseline justify-between gap-2 pt-0.5 w-full">
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wider leading-snug break-words min-w-0 ${effectTextClass}`}
                        >
                          {isEn ? tile.impactShortEn : tile.impactShortId}
                        </span>
                        <span
                          className={`text-[10px] font-sans font-medium shrink-0 ${
                            isSelected
                              ? 'text-[#0F172A] dark:text-[#F2F4F7] font-semibold'
                              : 'text-[#526071] dark:text-[#929BA9]'
                          }`}
                        >
                          {isSelected ? tr('Tutup', 'Close') : tr('Detail', 'Detail')}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedBtcTile && (
                <div className="pt-3.5 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-1.5 animate-in fade-in duration-150">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                      <span className="text-xs font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                        {isEn ? selectedBtcTile.labelEn : selectedBtcTile.labelId}
                      </span>
                      <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                        {selectedBtcTile.metricValue}
                      </span>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wider ${getBiasTextColor(
                          selectedBtcTile.xauEffect
                        )}`}
                      >
                        {isEn ? selectedBtcTile.impactShortEn : selectedBtcTile.impactShortId}
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9] shrink-0">
                      {isEn ? selectedBtcTile.sourceTagEn : selectedBtcTile.sourceTagId}
                    </span>
                  </div>
                  <p className="text-xs text-[#334155] dark:text-[#CBD5E1] leading-relaxed text-editorial-justify">
                    {isEn ? selectedBtcTile.detailEn : selectedBtcTile.detailId}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526071] dark:text-[#929BA9]">
                <span className="inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr(
                      'Sumber: Binance 24/7, Alternative.me, CoinGecko, Yahoo ETF & CFTC CME',
                      'Sources: Binance 24/7, Alternative.me, CoinGecko, Yahoo ETF & CFTC CME'
                    )}
                  </span>
                </span>
                <span>
                  {tr('Ketuk sel untuk detail dampak BTC/USD', 'Tap any cell for BTC/USD impact')}
                </span>
              </div>
            </section>

            {/* SECTION 03 — BTC MACRO & CRYPTO DESK BRIEF (A–D) */}
            {btcLangBlock && (
              <section
                data-testid="btc-narrative-reader"
                className="space-y-5 pb-6 border-b border-[#E4E4E7] dark:border-[#20252D]"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="space-y-1">
                    <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#526071] dark:text-[#929BA9]">
                      {tr('03 / MACRO & CRYPTO BRIEF (A – D)', '03 / MACRO & CRYPTO BRIEF (A – D)')}
                    </span>
                    <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr(
                        'Narasi Fundamental BTC/USD Terstruktur',
                        'Structured BTC/USD Fundamental Narrative'
                      )}
                    </h2>
                  </div>
                  <span className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                    {btcSnapshot.isOfflineCached || isOfflineMode
                      ? btcSnapshot.sourceMode === 'GEMINI_AI'
                        ? tr('Cache Offline · Sintesis AI Tersimpan', 'Offline Cache · Saved AI Synthesis')
                        : tr('Cache Offline · Kalkulasi Struktural', 'Offline Cache · Structural Engine')
                      : btcSnapshot.sourceMode === 'GEMINI_AI' && !btcSnapshot.fallbackUsed
                      ? tr('Sintesis AI', 'AI Synthesis')
                      : tr('Kalkulasi Struktural (Real-Time)', 'Structural Engine (Real-Time)')}
                  </span>
                </div>

                {(btcLangBlock.dataStatusNote || btcSnapshot.changeDetection.statusDetailId) && (
                  <p className="text-xs text-[#526071] dark:text-[#929BA9] pl-3 border-l-2 border-[#E4E4E7] dark:border-[#20252D] leading-relaxed text-editorial-justify">
                    {btcSnapshot.isOfflineCached
                      ? isEn
                        ? btcSnapshot.changeDetection.statusDetailEn
                        : btcSnapshot.changeDetection.statusDetailId
                      : btcLangBlock.dataStatusNote}
                  </p>
                )}

                <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
                  <div className="py-4 space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr('A · Regime Kripto & Pergeseran Data', 'A · Crypto Regime & What Shifted')}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                      {btcLangBlock.sectionA_StatusAndChange}
                    </p>
                  </div>

                  <div className="py-4 space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr(
                        'B · Likuiditas Dolar AS (DXY), Yield & Arus Spot ETF (IBIT)',
                        'B · US Liquidity (DXY), Treasury Yields & Spot ETF (IBIT) Flows'
                      )}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                      {btcLangBlock.sectionB_RatesInflationAndGrowth}
                    </p>
                  </div>

                  <div className="py-4 space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr(
                        'C · Leverage Derivatif 24/7 (Funding & OI), Sentimen & CME',
                        'C · 24/7 Perpetual Leverage (Funding & OI), Sentiment & CME'
                      )}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                      {btcLangBlock.sectionC_CrossMarketEquitiesCentralBanks}
                    </p>
                  </div>

                  <div className="py-4 space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr(
                        'D · Peta 1 Hari, 1 Minggu, 1 Bulan & Skenario Pembalik',
                        'D · 1-Day, 1-Week, 1-Month Roadmap & Invalidation Triggers'
                      )}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                      {btcLangBlock.sectionD_HorizonOutlookAndRisks}
                    </p>
                  </div>
                </div>

                <div className="pt-2 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                    {tr(
                      'Catatan Kejujuran · Likuiditas Kripto 24/7 vs ETF Wall Street',
                      'Transparency Note · 24/7 Crypto Leverage vs Wall Street ETF'
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#526071] dark:text-[#929BA9] text-editorial-justify">
                    {tr(
                      'Bitcoin bergerak 24/7 sehingga guncangan leverage futures (likuidasi long/short berantai) dapat memicu lonjakan cepat di luar jam bursa AS. Pada akhir pekan ketika ETF IBIT & Nasdaq tutup, bobot ETF otomatis diturunkan agar pembacaan 1 Hari tidak bias oleh harga penutupan Jumat.',
                      'Bitcoin trades 24/7, meaning perpetual futures liquidation cascades can drive sharp intraday swings outside Wall Street hours. Over weekends when IBIT ETF and Nasdaq are closed, ETF weighting automatically scales down so Friday closes do not distort live 1-Day momentum.'
                    )}
                  </p>
                </div>
              </section>
            )}

            {/* COLLAPSIBLE SUPPORTING EVIDENCE — BTC */}
            <section className="space-y-4">
              <button
                type="button"
                onClick={() => setShowBtcSupportingData((prev) => !prev)}
                data-testid="btc-supporting-data-toggle"
                className="w-full py-2 flex items-center justify-between text-left hover:opacity-80 transition-opacity cursor-pointer"
              >
                <div className="space-y-0.5">
                  <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7] block">
                    {tr('Lihat Bukti Data Pendukung BTC', 'View BTC Supporting Market Evidence')}
                  </span>
                  <span className="text-xs text-[#526071] dark:text-[#929BA9] block">
                    {tr(
                      `${btcSnapshot.drivers.length} faktor utama terukur · Spot 24/7, Funding, OI, IBIT, QQQ, Fear & Greed, DXY & CFTC CME`,
                      `${btcSnapshot.drivers.length} active factors · 24/7 Spot, Funding, OI, IBIT, QQQ, Fear & Greed, DXY & CFTC CME`
                    )}
                  </span>
                </div>
                {showBtcSupportingData ? (
                  <ChevronUp className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0" />
                )}
              </button>

              {showBtcSupportingData && (
                <div data-testid="btc-supporting-data-panel" className="pt-2 space-y-6">
                  {btcSnapshot.drivers.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#526071] dark:text-[#929BA9]">
                        {tr('Faktor Pendorong Utama BTC', 'Key Weighted BTC Drivers')}
                      </h4>
                      <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-b border-[#E4E4E7] dark:border-[#20252D]">
                        {btcSnapshot.drivers.map((drv) => {
                          const drvColor = getBiasTextColor(drv.effect);
                          return (
                            <div key={drv.id} className="py-3 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                  {isEn ? drv.labelEn : drv.labelId}
                                </span>
                                <div className="flex items-center gap-2 font-mono-numbers text-[11px] tabular-nums">
                                  <span className="text-[#526071] dark:text-[#929BA9]">
                                    {drv.metricText}
                                  </span>
                                  <span className={`font-bold ${drvColor}`}>{drv.effect}</span>
                                </div>
                              </div>
                              <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                                {isEn ? drv.explainEn : drv.explainId}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#526071] dark:text-[#929BA9]">
                      {tr('Ringkasan Angka Kripto & Makro', 'Crypto & Macro Reference Numbers')}
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-xl overflow-hidden">
                      {btcSupportingMetrics.map((m) => (
                        <div
                          key={m.label}
                          className="bg-white dark:bg-[#0B0E13] px-3.5 py-2.5 space-y-0.5"
                        >
                          <div className="text-[11px] font-medium text-[#526071] dark:text-[#929BA9] truncate">
                            {m.label}
                          </div>
                          <div className="text-xs font-bold font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7]">
                            {m.value}
                          </div>
                          <div className="text-[10px] text-[#526071] dark:text-[#929BA9] truncate">
                            {m.sub}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        )
      ) : !snapshot ? (
        <div className="space-y-6 vlo-view-fade">
          <div className="space-y-4 pb-8 border-b border-[#E4E4E7] dark:border-[#20252D]">
            <div className="h-3 w-48 rounded vlo-skeleton" />
            <div className="h-9 w-56 rounded-xl vlo-skeleton" />
            <div className="h-2 w-full rounded-full vlo-skeleton" />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="h-14 rounded-lg vlo-skeleton" />
              <div className="h-14 rounded-lg vlo-skeleton" />
              <div className="h-14 rounded-lg vlo-skeleton" />
            </div>
          </div>
          <div className="space-y-3">
            <div className="h-4 w-44 rounded vlo-skeleton" />
            <div className="h-3.5 w-full rounded vlo-skeleton" />
            <div className="h-3.5 w-11/12 rounded vlo-skeleton" />
            <p className="text-[11px] text-[#526071] dark:text-[#929BA9] pt-1">
              {tr(
                'Mengumpulkan data suku bunga, dolar AS, saham Wall Street, obligasi, dan berita global...',
                'Gathering US rates, Dollar, Wall Street equities, Treasury yields, and global headlines...'
              )}
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* SECTION 01 — HERO PROBABILITY & HORIZON MATRIX (OPEN CANVAS, ZERO CARD WRAPPER) */}
          <section
            data-testid="fundamental-hero-card"
            className="space-y-5 pb-8 border-b border-[#E4E4E7] dark:border-[#20252D]"
          >
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div className="space-y-1.5">
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#526071] dark:text-[#929BA9]">
                  {tr(
                    '01 / ARAH FUNDAMENTAL EMAS & HORIZON',
                    '01 / GOLD FUNDAMENTAL DIRECTION & HORIZONS'
                  )}
                </span>
                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                  <span
                    data-testid="fundamental-overall-bias"
                    className={`inline-flex items-center gap-1.5 text-3xl sm:text-4xl font-bold tracking-tight font-mono-numbers tabular-nums ${overallTextClass}`}
                  >
                    <BiasArrow bias={snapshot.overallBias} className="w-7 h-7 sm:w-8 sm:h-8" />
                    <span>
                      {snapshot.overallBias === 'NEUTRAL'
                        ? tr('SEIMBANG', 'NEUTRAL')
                        : snapshot.overallBias}
                    </span>
                    <span>{dominantPercent}%</span>
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#526071] dark:text-[#929BA9]">
                  {tr('Regime Pasar:', 'Market Regime:')}{' '}
                  <span className="text-[#0F172A] dark:text-[#F2F4F7] font-semibold">
                    {isEn ? snapshot.regimeLabelEn : snapshot.regimeLabelId}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-4 text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#059669] dark:bg-[#00A878]" />
                  <span>BULLISH {snapshot.bullishProbability}%</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E11D48] dark:bg-[#E05260]" />
                  <span>BEARISH {snapshot.bearishProbability}%</span>
                </span>
              </div>
            </div>

            {/* Minimal Split Probability Hairline Bar */}
            <div className="space-y-2.5">
              <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#F4F4F5] dark:bg-[#1B2029]">
                <div
                  className="h-full bg-[#059669] dark:bg-[#00A878] transition-all duration-300"
                  style={{ width: `${snapshot.bullishProbability}%` }}
                />
                <div
                  className="h-full bg-[#E11D48] dark:bg-[#E05260] transition-all duration-300"
                  style={{ width: `${snapshot.bearishProbability}%` }}
                />
              </div>
              {langBlock?.headlineSummary && (
                <p className="text-sm sm:text-base font-medium leading-relaxed text-[#0F172A] dark:text-[#F2F4F7] text-editorial-justify">
                  {langBlock.headlineSummary}
                </p>
              )}
            </div>

            {/* 3 Horizon Breakdown — Hairline Column Strip (No Sub-Cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E4E7] dark:divide-[#20252D] pt-4 border-t border-[#E4E4E7] dark:border-[#20252D]">
              {horizonItems.map((h, idx) => {
                const hTextClass = getBiasTextColor(h.data.bias);
                const hPct =
                  h.data.bias === 'BEARISH'
                    ? h.data.bearishProbability
                    : h.data.bullishProbability;
                return (
                  <div
                    key={h.key}
                    data-testid={`fundamental-horizon-${h.key}`}
                    className={`flex items-center justify-between gap-3 py-2.5 sm:py-1 ${
                      idx === 0
                        ? 'sm:pr-5'
                        : idx === 1
                        ? 'sm:px-5'
                        : 'sm:pl-5'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {h.label}
                      </div>
                      <div className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                        {h.subLabel}
                      </div>
                    </div>
                    <div className="text-right font-mono-numbers tabular-nums">
                      <div className={`text-sm font-bold ${hTextClass}`}>
                        {h.data.bias === 'NEUTRAL' ? tr('NETRAL', 'NEUTRAL') : h.data.bias} {hPct}%
                      </div>
                      <div className="text-[10px] text-[#526071] dark:text-[#929BA9]">
                        {h.data.bullishProbability}% / {h.data.bearishProbability}%
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {snapshot.tacticalOverlay && snapshot.tacticalOverlay.status !== 'NORMAL' && (
              <div
                data-testid="fundamental-tactical-overlay-note"
                className={`pl-3 border-l-2 space-y-0.5 ${
                  snapshot.tacticalOverlay.status === 'COUNTER_RALLY_RISK'
                    ? 'border-[#059669] dark:border-[#00A878]'
                    : snapshot.tacticalOverlay.status === 'COUNTER_DROP_RISK'
                    ? 'border-[#E11D48] dark:border-[#E05260]'
                    : 'border-[#D97706] dark:border-[#F59E0B]'
                }`}
              >
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7]">
                  {isEn ? snapshot.tacticalOverlay.badgeEn : snapshot.tacticalOverlay.badgeId}
                </div>
                <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                  {isEn ? snapshot.tacticalOverlay.detailEn : snapshot.tacticalOverlay.detailId}
                </p>
              </div>
            )}
          </section>

          {/* SECTION 02 — XAU/USD SMART HEATMAP (HAIRLINE OPEN-CANVAS MATRIX) */}
          <XauSmartHeatmapCard
            snapshot={snapshot}
            macroSnapshot={macroSnapshot}
            syncVersion={heatmapSyncVersion}
          />

          {/* SECTION 03 — MACRO DESK BRIEF (A–D) DIRECT ON CANVAS */}
          {langBlock && (
            <section
              data-testid="fundamental-narrative-reader"
              className="space-y-5 pb-6 border-b border-[#E4E4E7] dark:border-[#20252D]"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#526071] dark:text-[#929BA9]">
                    {tr('03 / MACRO DESK BRIEF (A – D)', '03 / MACRO DESK BRIEF (A – D)')}
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr('Narasi Fundamental Terstruktur', 'Structured Fundamental Narrative')}
                  </h2>
                </div>
                <span className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                  {snapshot.isOfflineCached || isOfflineMode
                    ? snapshot.sourceMode === 'GEMINI_AI'
                      ? tr('Cache Offline · Sintesis AI Tersimpan', 'Offline Cache · Saved AI Synthesis')
                      : tr('Cache Offline · Kalkulasi Struktural', 'Offline Cache · Structural Engine')
                    : snapshot.sourceMode === 'GEMINI_AI' && !snapshot.fallbackUsed
                    ? tr('Sintesis AI', 'AI Synthesis')
                    : tr('Kalkulasi Struktural (Fallback)', 'Structural Engine (Fallback)')}
                </span>
              </div>

              {(langBlock.dataStatusNote ||
                snapshot.changeDetection.statusDetailId ||
                (snapshot.fallbackUsed && snapshot.aiErrorCode)) && (
                <p className="text-xs text-[#526071] dark:text-[#929BA9] pl-3 border-l-2 border-[#E4E4E7] dark:border-[#20252D] leading-relaxed text-editorial-justify">
                  {snapshot.isOfflineCached
                    ? isEn
                      ? snapshot.changeDetection.statusDetailEn
                      : snapshot.changeDetection.statusDetailId
                    : langBlock.dataStatusNote ||
                      (isEn
                        ? snapshot.changeDetection.statusDetailEn
                        : snapshot.changeDetection.statusDetailId)}
                  {!snapshot.isOfflineCached && snapshot.fallbackUsed && snapshot.aiErrorCode
                    ? ` (${tr('Fallback AI', 'AI Fallback')}: ${snapshot.aiErrorCode})`
                    : ''}
                </p>
              )}

              <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
                <div className="py-4 space-y-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr('A · Ringkasan Regime & Pergeseran Data', 'A · Macro Regime & What Shifted')}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                    {langBlock.sectionA_StatusAndChange}
                  </p>
                </div>

                <div className="py-4 space-y-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr(
                      'B · Suku Bunga AS, Real Yield & Dolar (DXY)',
                      'B · US Rates, Real Yields & US Dollar (DXY)'
                    )}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                    {langBlock.sectionB_RatesInflationAndGrowth}
                  </p>
                </div>

                <div className="py-4 space-y-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr(
                      'C · Arus Modal Global, Saham AS & Institusi',
                      'C · Global Capital Flows, US Equities & Institutions'
                    )}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                    {langBlock.sectionC_CrossMarketEquitiesCentralBanks}
                  </p>
                </div>

                <div className="py-4 space-y-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr(
                      'D · Peta 1 Hari, 1 Minggu, 1 Bulan & Skenario Pembalik',
                      'D · 1-Day, 1-Week, 1-Month Roadmap & Invalidation Triggers'
                    )}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] text-editorial-justify">
                    {langBlock.sectionD_HorizonOutlookAndRisks}
                  </p>
                </div>
              </div>

              <div className="pt-2 space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr(
                    'Catatan Kejujuran · Risiko Divergensi 1 Minggu',
                    'Transparency Note · 1-Week Divergence Risk'
                  )}
                </div>
                <p className="text-xs leading-relaxed text-[#526071] dark:text-[#929BA9] text-editorial-justify">
                  {snapshot.marketRegime === 'DELEVERAGING_DASH_FOR_CASH'
                    ? tr(
                        'Saat saham jatuh berbarengan dengan VIX tinggi seperti sekarang, dana besar sering menjual Emas secara paksa untuk memenuhi margin call (Dash-for-Cash). Fase jual likuiditas bisa membuat harga mingguan terus tertekan meski nilai jangka panjang belum berubah — selalu tunggu struktur chart stabil sebelum mengambil keputusan.',
                        'During acute equity selloffs with elevated VIX, funds often liquidate profitable Gold positions to raise USD cash and cover margin calls (Dash-for-Cash). Weekly prices can stay pressured until forced selling clears — always verify price structure on the chart first.'
                      )
                    : tr(
                        'Persentase di atas mengukur bobot peluang dari data makro, bukan kepastian mutlak. Dalam 1 minggu, arah bisa menyimpang akibat likuidasi tunai (margin call), berita geopolitik/tarif mendadak, atau ambil untung institusi — gunakan persentase ini sebagai kompas arah besar dan validasikan kembali dengan struktur chart.',
                        'These percentages measure macro odds rather than certainty. Over any 1-week window, forced cash liquidation (margin calls), surprise headlines, or profit-taking can push price against fundamentals — use this as a structural compass alongside chart price action.'
                      )}
                </p>
              </div>
            </section>
          )}

          {/* COLLAPSIBLE SUPPORTING EVIDENCE (OPEN CANVAS TOGGLE, ZERO BOX WRAPPER) */}
          <section className="space-y-4">
            <button
              type="button"
              onClick={() => setShowSupportingData((prev) => !prev)}
              data-testid="fundamental-supporting-data-toggle"
              className="w-full py-2 flex items-center justify-between text-left hover:opacity-80 transition-opacity cursor-pointer"
            >
              <div className="space-y-0.5">
                <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7] block">
                  {tr('Lihat Bukti Data Pendukung', 'View Supporting Market Evidence')}
                </span>
                <span className="text-xs text-[#526071] dark:text-[#929BA9] block">
                  {tr(
                    `${snapshot.drivers.length} faktor utama terukur · DXY, Obligasi, Saham AS, VIX, CFTC & Bank Sentral`,
                    `${snapshot.drivers.length} active factors · DXY, Yields, US Equities, VIX, CFTC & Central Banks`
                  )}
                </span>
              </div>
              {showSupportingData ? (
                <ChevronUp className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0" />
              )}
            </button>

            {showSupportingData && (
              <div
                data-testid="fundamental-supporting-data-panel"
                className="pt-2 space-y-6"
              >
                {snapshot.drivers.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#526071] dark:text-[#929BA9]">
                      {tr('Faktor Pendorong Utama', 'Key Weighted Drivers')}
                    </h4>
                    <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-b border-[#E4E4E7] dark:border-[#20252D]">
                      {snapshot.drivers.map((drv) => {
                        const drvColor = getBiasTextColor(drv.effect);
                        return (
                          <div key={drv.id} className="py-3 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                {isEn ? drv.labelEn : drv.labelId}
                              </span>
                              <div className="flex items-center gap-2 font-mono-numbers text-[11px] tabular-nums">
                                <span className="text-[#526071] dark:text-[#929BA9]">
                                  {drv.metricText}
                                </span>
                                <span className={`font-bold ${drvColor}`}>{drv.effect}</span>
                              </div>
                            </div>
                            <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                              {isEn ? drv.explainEn : drv.explainId}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#526071] dark:text-[#929BA9]">
                    {tr('Ringkasan Angka Lintas Pasar', 'Cross-Asset Reference Numbers')}
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-xl overflow-hidden">
                    {supportingMetrics.map((m) => (
                      <div
                        key={m.label}
                        className="bg-white dark:bg-[#0B0E13] px-3.5 py-2.5 space-y-0.5"
                      >
                        <div className="text-[11px] font-medium text-[#526071] dark:text-[#929BA9] truncate">
                          {m.label}
                        </div>
                        <div className="text-xs font-bold font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7]">
                          {m.value}
                        </div>
                        <div className="text-[10px] text-[#526071] dark:text-[#929BA9] truncate">
                          {m.sub}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {/* ISOLATED EXTERNAL PREDICTION MARKET SENTIMENT (READ-ONLY, NON-RULE) */}
      <PolymarketMacroSentimentPanel isOfflineMode={isOfflineMode} />
    </div>
  );
};

