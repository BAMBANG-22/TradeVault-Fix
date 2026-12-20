import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  RefreshCw,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Info,
  Lock,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  isNewsCycleOfflineMode,
  setNewsCycleOfflineMode,
  NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT,
  NEWS_CYCLE_OFFLINE_MODE_STORAGE_KEY,
} from '../../utils/apiConfig';
import { useLanguage } from '../../utils/language';
import { pushMacroNewsShortNotification } from '../../utils/appNotifications';
import {
  MacroNewsSnapshot,
  MacroCalendarEvent,
  MacroEventGroup,
  BreakingNewsHeadline,
  IntermarketAssetPulse,
  CmeFedWatchState,
  PillarArgumentItem,
  BiasHistoryPoint,
  RssFeedHealthStatus,
  loadLatestCachedMacroSnapshot,
  loadMacroBiasHistory,
  isSnapshotFresh,
  analyzeMacroEvent,
  computeDualHorizonAnalysis,
  buildSynchronizedExecutionTactic,
  groupCalendarEventsBySlot,
  isPrimaryHighImpactEvent,
  isRelevantUsdMacroEvent,
  isFedSpeechEvent,
  getSupportingContextEvents,
  triggerHighImpactMacroNotification,
  formatTimestampWib,
  formatLiveUpdateClockWib,
  createUnavailableFedWatchState,
  getUpcomingFomcMeetingInfo,
  isFedWatchMeetingStale,
  computePreNewsLockState,
  evaluateSingleEventForGold,
  evaluateBreakingHeadlineContext,
  isForeignCentralBankPolicyHeadline,
  computeMacroThreeSystemState,
  isPlaceholderMacroValue,
  loadPostNewsArchive,
  getAllOfflineActualCalendarEvents,
  loadMonthlyNewsSpeechArchive,
  recordBreakingNewsToMonthlyArchive,
  getWibMonthKey,
  MACRO_SNAPSHOT_LOCAL_STORAGE_KEY,
  MACRO_LOCAL_SYNC_EVENT,
  CME_FEDWATCH_LOCAL_STORAGE_KEY,
  loadLocalCachedCmeFedWatchSync,
  dispatchMacroLocalSyncEvent,
  mergeBreakingHeadlinesForPulse,
  ensureHistoricalActualsArchiveSeeded,
  hydrateEventsWithOfflineArchive,
  getPreReleaseFreezeEventKey,
  loadFrozenPreReleaseRecord,
  loadAllFrozenPreReleaseRecords,
  loadPreNewsLockArchive,
  computeTradeNewsPerformanceScorecard,
  saveFrozenPreReleaseRecord,
  loadFrozenPreReleaseFromSupabase,
  type FrozenPreReleaseRecord,
  type MacroThreeSystemState,
  type MonthlyNewsSpeechArchive,
  type PostNewsSystemState,
} from '../../utils/macroNewsEngine';
import {
  evaluateConfluenceMaster,
  computeIntradaySpikeTargetMap,
  loadStoredManualAmdOverride,
  loadStoredSessionHoursWib,
  MANUAL_AMD_OVERRIDE_CHANGE_EVENT,
  MANUAL_AMD_OVERRIDE_STORAGE_KEY,
  MANUAL_AMD_OVERRIDE_OPTIONS,
  SESSION_HOURS_WIB_CHANGE_EVENT,
  SESSION_HOURS_WIB_STORAGE_KEY,
  getSessionLabelId,
  formatSessionWindowWib,
  type ManualAmdOverrideMode,
  type SessionHoursWibConfig,
} from '../../utils/confluenceEngine';
import { useCycleConfluenceData } from '../../hooks/useCycleConfluenceData';
import {
  executeClientSideMacroAnalysis,
  syncHistoricalActualsArchive,
} from '../../utils/clientSideMacroAnalyzer';
import {
  fetchLiveIntermarketPulseBundle,
  fetchClientBreakingHeadlinesWithHealth,
} from '../../utils/macroFeedFetcher';
import { isSupabaseConfigured } from '../../utils/supabaseClient';
import {
  IntermarketDetailSheet,
  ArgumentDetailSheet,
  TargetReleaseSheet,
  PlaybookSheet,
} from './MacroDetailPanels';
import { MacroDeepDivePanel } from './MacroDeepDivePanel';
import { MacroPerformancePanel } from './MacroPerformancePanel';
import { PreNewsCalendarSection, PostNewsArchiveSection } from './MacroCalendarSection';

const AUTO_REFRESH_TTL_MINUTES = 45;
const INTERMARKET_LIVE_POLL_MS = 45_000;
const ADAPTIVE_RSS_CHECK_MS = 60_000;
const HIGH_CATALYST_AI_COOLDOWN_MS = 20 * 60 * 1000;
const NEWS_SPEECH_ITEMS_PER_PAGE = 5;
const SPEECH_SCHEDULE_ITEMS_PER_PAGE = 5;

interface MacroNewsViewProps {
  isActive?: boolean;
}

type TradeNewsViewTab = 'PRE_NEWS' | 'POST_NEWS' | 'NEWS_SPEECH';

export const MacroNewsView: React.FC<MacroNewsViewProps> = ({ isActive = true }) => {
  const { language, isEn, tr } = useLanguage();

  const [activeNewsTab, setActiveNewsTab] = useState<TradeNewsViewTab>('PRE_NEWS');
  const [snapshot, setSnapshot] = useState<MacroNewsSnapshot | null>(null);
  const [monthlyNewsArchive, setMonthlyNewsArchive] = useState<MonthlyNewsSpeechArchive>(() =>
    loadMonthlyNewsSpeechArchive()
  );
  const [newsSpeechFilter, setNewsSpeechFilter] = useState<'ALL' | 'SPEECH' | 'HIGH'>('ALL');
  const [newsSpeechSearch, setNewsSpeechSearch] = useState<string>('');
  const [newsSpeechPage, setNewsSpeechPage] = useState<number>(1);
  const [speechSchedulePage, setSpeechSchedulePage] = useState<number>(1);
  const newsSpeechSectionRef = useRef<HTMLElement | null>(null);
  const speechScheduleSectionRef = useRef<HTMLElement | null>(null);
  const [postNewsSearch, setPostNewsSearch] = useState<string>('');
  const [postNewsHighImpactOnly, setPostNewsHighImpactOnly] = useState<boolean>(false);
  const [perfHighImpactOnly, setPerfHighImpactOnly] = useState<boolean>(false);
  const [archiveRevision, setArchiveRevision] = useState<number>(0);
  const [isSyncingArchive, setIsSyncingArchive] = useState<boolean>(false);
  const [archiveSyncFeedback, setArchiveSyncFeedback] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [refreshStepMessage, setRefreshStepMessage] = useState<string>('');
  const [supabaseFeedback, setSupabaseFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [eventWindowFilter, setEventWindowFilter] = useState<'ALL' | 'UPCOMING' | 'RELEASED'>('ALL');
  const [argumentTab, setArgumentTab] = useState<'BUY' | 'SELL' | 'BOTH'>('BOTH');
  const [showPlaybookGuide, setShowPlaybookGuide] = useState<boolean>(false);
  const [showFullCalendar, setShowFullCalendar] = useState<boolean>(false);
  const [showTargetSelector, setShowTargetSelector] = useState<boolean>(false);
  const [showAntiSweepDetails, setShowAntiSweepDetails] = useState<boolean>(false);
  const [biasHistory, setBiasHistory] = useState<BiasHistoryPoint[]>([]);
  const [calendarViewMode, setCalendarViewMode] = useState<'LIST' | 'TIMELINE'>('LIST');
  const [expandedCalendarEventIds, setExpandedCalendarEventIds] = useState<Record<string, boolean>>({});
  const [selectedIntermarketAsset, setSelectedIntermarketAsset] =
    useState<IntermarketAssetPulse | null>(null);
  const [selectedArgument, setSelectedArgument] = useState<{
    side: 'BUY' | 'SELL';
    item: PillarArgumentItem;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [lastIntermarketSyncIso, setLastIntermarketSyncIso] = useState<string | null>(null);
  const [liveRssFeedHealth, setLiveRssFeedHealth] = useState<RssFeedHealthStatus | null>(null);
  const [manualAmdOverride, setManualAmdOverride] = useState<ManualAmdOverrideMode>(() =>
    loadStoredManualAmdOverride()
  );
  const [sessionConfig, setSessionConfig] = useState<SessionHoursWibConfig>(() =>
    loadStoredSessionHoursWib()
  );
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(() => isNewsCycleOfflineMode());
  const confluenceData = useCycleConfluenceData('SWING', isActive);

  useEffect(() => {
    const syncOffline = () => setIsOfflineMode(isNewsCycleOfflineMode());
    const syncCrossModuleArchive = () => {
      const latestFedWatch = loadLocalCachedCmeFedWatchSync();
      setSnapshot((prev) => {
        if (!prev) return prev;
        const hydratedEvents = hydrateEventsWithOfflineArchive(prev.calendarEvents);
        const eventsChanged = hydratedEvents.some(
          (ev, idx) => ev.actual !== prev.calendarEvents[idx]?.actual
        );
        const prevFedMs = prev.cmeFedWatch?.updatedAt ? Date.parse(prev.cmeFedWatch.updatedAt) : 0;
        const nextFedMs = latestFedWatch?.updatedAt ? Date.parse(latestFedWatch.updatedAt) : 0;
        const prevFedStale = isFedWatchMeetingStale(prev.cmeFedWatch);
        const nextFedValid = Boolean(latestFedWatch?.isAvailable && !isFedWatchMeetingStale(latestFedWatch));
        const fedWatchNewer = Boolean(
          nextFedValid &&
            (!prev.cmeFedWatch?.isAvailable ||
              prevFedStale ||
              (Number.isFinite(nextFedMs) && nextFedMs > (Number.isFinite(prevFedMs) ? prevFedMs : 0)))
        );
        if (!eventsChanged && !fedWatchNewer) return prev;
        return {
          ...prev,
          calendarEvents: eventsChanged ? hydratedEvents : prev.calendarEvents,
          cmeFedWatch: fedWatchNewer && latestFedWatch ? latestFedWatch : prev.cmeFedWatch,
        };
      });
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === NEWS_CYCLE_OFFLINE_MODE_STORAGE_KEY) {
        syncOffline();
      } else if (e.key === CME_FEDWATCH_LOCAL_STORAGE_KEY) {
        syncCrossModuleArchive();
      }
    };
    window.addEventListener(NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT, syncOffline);
    window.addEventListener(MACRO_LOCAL_SYNC_EVENT, syncCrossModuleArchive);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(NEWS_CYCLE_OFFLINE_MODE_CHANGE_EVENT, syncOffline);
      window.removeEventListener(MACRO_LOCAL_SYNC_EVENT, syncCrossModuleArchive);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const handleToggleOfflineMode = useCallback(() => {
    const next = !isOfflineMode;
    setNewsCycleOfflineMode(next);
    setIsOfflineMode(next);
  }, [isOfflineMode]);

  // Sync Manual AMD Override & Session Hours WIB from Cycle & Confluence page via custom event + localStorage
  useEffect(() => {
    const syncOverride = () => {
      setManualAmdOverride(loadStoredManualAmdOverride());
    };
    const syncSessionConfig = () => {
      setSessionConfig(loadStoredSessionHoursWib());
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === MANUAL_AMD_OVERRIDE_STORAGE_KEY) {
        syncOverride();
      } else if (e.key === SESSION_HOURS_WIB_STORAGE_KEY) {
        syncSessionConfig();
      }
    };
    window.addEventListener(MANUAL_AMD_OVERRIDE_CHANGE_EVENT, syncOverride);
    window.addEventListener(SESSION_HOURS_WIB_CHANGE_EVENT, syncSessionConfig);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(MANUAL_AMD_OVERRIDE_CHANGE_EVENT, syncOverride);
      window.removeEventListener(SESSION_HOURS_WIB_CHANGE_EVENT, syncSessionConfig);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // Tracks which upcoming event ID has already executed its single final T-5M fetch
  // so that inside the final 5-minute window (05:00 -> 00:00) the snapshot remains 100% locked.
  const t5FinalFetchedEventIdRef = useRef<string | null>(null);
  const isRefreshingRef = useRef<boolean>(false);
  const isIntermarketPollingRef = useRef<boolean>(false);
  const isRssPollingRef = useRef<boolean>(false);
  const lastAutoRefreshMsRef = useRef<number>(Date.now());
  const lastAiTriggerMsRef = useRef<number>(Date.now());
  const seenHighCatalystTitlesRef = useRef<Set<string>>(new Set());
  const postNewsAiTriggeredClustersRef = useRef<Set<string>>(new Set());
  const postReleaseSyncAttemptsRef = useRef<Record<string, { count: number; lastAttemptMs: number }>>({});

  const syncLiveIntermarketPulse = useCallback(async () => {
    if (isNewsCycleOfflineMode() || isIntermarketPollingRef.current || isRefreshingRef.current) return;
    isIntermarketPollingRef.current = true;
    try {
      const liveBundle = await fetchLiveIntermarketPulseBundle();
      if (!liveBundle) return;

      setLastIntermarketSyncIso(liveBundle.fetchedAt);
      setSnapshot((prev) => {
        if (!prev) return prev;
        const pickAsset = (
          fresh: IntermarketAssetPulse | undefined,
          fallback: IntermarketAssetPulse | undefined
        ): IntermarketAssetPulse | undefined =>
          fresh && fresh.isAvailable !== false && Number.isFinite(fresh.price) && fresh.price > 0
            ? fresh
            : fallback;

        const nextDxy = pickAsset(liveBundle.dxy, prev.intermarketPulse.dxy) || prev.intermarketPulse.dxy;
        const nextUs02y = pickAsset(liveBundle.us02y, prev.intermarketPulse.us02y);
        const nextUsoil = pickAsset(liveBundle.usoil, prev.intermarketPulse.usoil) || prev.intermarketPulse.usoil;
        const nextUs10y = pickAsset(liveBundle.us10y, prev.intermarketPulse.us10y) || prev.intermarketPulse.us10y;
        const nextVix =
          liveBundle.vix && liveBundle.vix.isAvailable && liveBundle.vix.price > 0
            ? liveBundle.vix
            : prev.intermarketPulse.vix;
        const nextGoldPos =
          liveBundle.goldPositioning &&
          liveBundle.goldPositioning.isAvailable &&
          liveBundle.goldPositioning.price > 0
            ? liveBundle.goldPositioning
            : prev.intermarketPulse.goldPositioning;

        return {
          ...prev,
          intermarketPulse: {
            ...prev.intermarketPulse,
            dxy: nextDxy,
            us02y: nextUs02y,
            usoil: nextUsoil,
            us10y: nextUs10y,
            vix: nextVix,
            goldPositioning: nextGoldPos,
            eurUsd: liveBundle.eurUsd?.isAvailable ? liveBundle.eurUsd : prev.intermarketPulse.eurUsd,
            rbobGasoline: liveBundle.rbobGasoline?.isAvailable
              ? liveBundle.rbobGasoline
              : prev.intermarketPulse.rbobGasoline,
            creditSpread: liveBundle.creditSpread?.isAvailable
              ? liveBundle.creditSpread
              : prev.intermarketPulse.creditSpread,
            realYieldProxy: liveBundle.realYieldProxy?.isAvailable
              ? liveBundle.realYieldProxy
              : prev.intermarketPulse.realYieldProxy,
            fredMacro: liveBundle.fredMacro?.isAvailable
              ? liveBundle.fredMacro
              : prev.intermarketPulse.fredMacro,
          },
        };
      });

      setSelectedIntermarketAsset((prevSelected) => {
        if (!prevSelected) return null;
        if (prevSelected.symbol === 'DXY' && liveBundle.dxy.isAvailable) return liveBundle.dxy;
        if (prevSelected.symbol === 'US02Y' && liveBundle.us02y.isAvailable) return liveBundle.us02y;
        if (prevSelected.symbol === 'US10Y' && liveBundle.us10y.isAvailable) return liveBundle.us10y;
        if (prevSelected.symbol === 'USOIL' && liveBundle.usoil.isAvailable) return liveBundle.usoil;
        return prevSelected;
      });
    } catch {
      // Silent background poll failure
    } finally {
      isIntermarketPollingRef.current = false;
    }
  }, []);

  const runLiveAnalysis = useCallback(
    async (
      _forceRefresh: boolean,
      existingSnap?: MacroNewsSnapshot | null,
      targetEventId?: string | null
    ) => {
      if (isNewsCycleOfflineMode()) {
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }
      if (isRefreshingRef.current) return;
      isRefreshingRef.current = true;
      setIsRefreshing(true);
      setRefreshStepMessage(tr('Menganalisis Pasar...', 'Analyzing Market...'));
      setSupabaseFeedback(null);

      try {
        lastAiTriggerMsRef.current = Date.now();
        const { snapshot: analyzedSnap, supabaseResult } = await executeClientSideMacroAnalysis(
          targetEventId || undefined,
          Boolean(_forceRefresh),
          existingSnap?.calendarEvents
        );

        let finalSnap = analyzedSnap;
        const priorSnap = existingSnap;

        if (priorSnap) {
          const isAssetValid = (a?: IntermarketAssetPulse) =>
            Boolean(a && a.isAvailable !== false && Number.isFinite(a.price) && a.price > 0);

          const needCalendarPreserve =
            analyzedSnap.calendarEvents.length === 0 && priorSnap.calendarEvents.length > 0;
          const needFedWatchPreserve =
            !analyzedSnap.cmeFedWatch?.isAvailable && Boolean(priorSnap.cmeFedWatch?.isAvailable);
          const needPulsePreserve =
            (!isAssetValid(analyzedSnap.intermarketPulse?.dxy) &&
              isAssetValid(priorSnap.intermarketPulse?.dxy)) ||
            (!isAssetValid(analyzedSnap.intermarketPulse?.us02y) &&
              isAssetValid(priorSnap.intermarketPulse?.us02y)) ||
            (!isAssetValid(analyzedSnap.intermarketPulse?.us10y) &&
              isAssetValid(priorSnap.intermarketPulse?.us10y)) ||
            (!isAssetValid(analyzedSnap.intermarketPulse?.usoil) &&
              isAssetValid(priorSnap.intermarketPulse?.usoil));
          const needNewsPreserve =
            analyzedSnap.breakingNews.length === 0 && priorSnap.breakingNews.length > 0;

          if (needCalendarPreserve || needFedWatchPreserve || needPulsePreserve || needNewsPreserve) {
            const mergedCalendar = needCalendarPreserve
              ? priorSnap.calendarEvents
              : analyzedSnap.calendarEvents;
            const mergedFedWatch = needFedWatchPreserve
              ? priorSnap.cmeFedWatch
              : analyzedSnap.cmeFedWatch;
            const mergedPulse = {
              dxy: isAssetValid(analyzedSnap.intermarketPulse?.dxy)
                ? analyzedSnap.intermarketPulse.dxy
                : priorSnap.intermarketPulse.dxy,
              us02y: isAssetValid(analyzedSnap.intermarketPulse?.us02y)
                ? analyzedSnap.intermarketPulse.us02y
                : priorSnap.intermarketPulse.us02y,
              us10y: isAssetValid(analyzedSnap.intermarketPulse?.us10y)
                ? analyzedSnap.intermarketPulse.us10y
                : priorSnap.intermarketPulse.us10y,
              usoil: isAssetValid(analyzedSnap.intermarketPulse?.usoil)
                ? analyzedSnap.intermarketPulse.usoil
                : priorSnap.intermarketPulse.usoil,
              vix: analyzedSnap.intermarketPulse?.vix?.isAvailable
                ? analyzedSnap.intermarketPulse.vix
                : priorSnap.intermarketPulse?.vix,
              goldPositioning: analyzedSnap.intermarketPulse?.goldPositioning?.isAvailable
                ? analyzedSnap.intermarketPulse.goldPositioning
                : priorSnap.intermarketPulse?.goldPositioning,
              rbobGasoline: analyzedSnap.intermarketPulse?.rbobGasoline?.isAvailable
                ? analyzedSnap.intermarketPulse.rbobGasoline
                : priorSnap.intermarketPulse?.rbobGasoline,
              creditSpread: analyzedSnap.intermarketPulse?.creditSpread?.isAvailable
                ? analyzedSnap.intermarketPulse.creditSpread
                : priorSnap.intermarketPulse?.creditSpread,
              realYieldProxy: analyzedSnap.intermarketPulse?.realYieldProxy?.isAvailable
                ? analyzedSnap.intermarketPulse.realYieldProxy
                : priorSnap.intermarketPulse?.realYieldProxy,
              fredMacro: analyzedSnap.intermarketPulse?.fredMacro?.isAvailable
                ? analyzedSnap.intermarketPulse.fredMacro
                : priorSnap.intermarketPulse?.fredMacro,
            };
            const mergedNews = needNewsPreserve ? priorSnap.breakingNews : analyzedSnap.breakingNews;
            const mergedOfficialDigest = analyzedSnap.officialMacroDigest?.isAvailable
              ? analyzedSnap.officialMacroDigest
              : priorSnap.officialMacroDigest;

            const recomputed = analyzeMacroEvent({
              calendarEvents: mergedCalendar,
              intermarketPulse: mergedPulse,
              breakingNews: mergedNews,
              cmeFedWatch: mergedFedWatch,
              selectedEventId: targetEventId || undefined,
              sourceMode: analyzedSnap.sourceMode,
              modelUsed: analyzedSnap.modelUsed,
              priorCalendarEvents: priorSnap.calendarEvents,
              officialMacroDigest: mergedOfficialDigest,
            });

            finalSnap = {
              ...recomputed,
              officialMacroDigest: mergedOfficialDigest,
              isCalendarLiveFeed: needCalendarPreserve
                ? priorSnap.isCalendarLiveFeed
                : analyzedSnap.isCalendarLiveFeed,
              analyzedAt: needCalendarPreserve ? priorSnap.analyzedAt : analyzedSnap.analyzedAt,
            };
          }
        }

        setSnapshot(finalSnap);
        if (finalSnap.breakingNews && finalSnap.breakingNews.length > 0) {
          setMonthlyNewsArchive(recordBreakingNewsToMonthlyArchive(finalSnap.breakingNews));
        }
        pushMacroNewsShortNotification(finalSnap, language === 'en');
        if (finalSnap.rssFeedHealth) {
          setLiveRssFeedHealth(finalSnap.rssFeedHealth);
        }
        lastAutoRefreshMsRef.current = Date.now();

        if (_forceRefresh && supabaseResult.remoteSaved) {
          setSupabaseFeedback({
            type: 'success',
            message: tr(
              'Snapshot berhasil disimpan ke tabel Supabase public.macro_news_snapshots!',
              'Snapshot successfully stored into Supabase public.macro_news_snapshots table!'
            ),
          });
        } else if (!isSupabaseConfigured()) {
          setSupabaseFeedback({
            type: 'warning',
            message: tr(
              'Supabase belum terkonfigurasi. Data tersimpan di penyimpanan lokal aplikasi (Offline Cache).',
              'Supabase is not configured yet. Data stored in local app storage (Offline Cache).'
            ),
          });
        } else if (supabaseResult.error) {
          setSupabaseFeedback({
            type: 'error',
            message: tr(
              `Gagal menyimpan ke tabel Supabase: ${supabaseResult.error}. Data tetap tersimpan di cache lokal.`,
              `Failed to insert into Supabase table: ${supabaseResult.error}. Data preserved in local cache.`
            ),
          });
        }

        if (finalSnap.impactLevel === 'HIGH') {
          await triggerHighImpactMacroNotification(finalSnap, language);
        }
      } catch (err: any) {
        console.error('[MacroNewsView] Error during client analysis:', err);
        setSupabaseFeedback({
          type: 'error',
          message: tr(
            `Terjadi kendala saat analisis: ${err?.message || 'Error tidak diketahui'}.`,
            `An issue occurred during analysis: ${err?.message || 'Unknown error'}.`
          ),
        });
      } finally {
        isRefreshingRef.current = false;
        setIsRefreshing(false);
        setRefreshStepMessage('');
        setIsLoading(false);
      }
    },
    [language, tr]
  );

  // Real-time 1-second clock tick for Pre-News Countdown & T-5M Final Lock detection (paused when tab is hidden)
  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isActive]);

  // On mount or Online/Offline mode transition: seed verified offline actuals baseline & load cached snapshot (0 Gemini tokens)
  useEffect(() => {
    let mounted = true;
    (async () => {
      ensureHistoricalActualsArchiveSeeded();
      if (mounted) {
        setArchiveRevision((v) => v + 1);
      }

      if (isOfflineMode) {
        const localCached = await loadLatestCachedMacroSnapshot({ localOnly: true });
        if (!mounted) return;
        if (localCached) {
          setSnapshot({
            ...localCached,
            calendarEvents: hydrateEventsWithOfflineArchive(localCached.calendarEvents),
          });
          if (localCached.breakingNews && localCached.breakingNews.length > 0) {
            setMonthlyNewsArchive(recordBreakingNewsToMonthlyArchive(localCached.breakingNews));
          }
        }
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      const cached = await loadLatestCachedMacroSnapshot();
      if (!mounted) return;

      // Passive 90-day 0-token historical backfill when online
      void syncHistoricalActualsArchive(false).then((res) => {
        if (!mounted) return;
        if (res.syncedLiveCount > 0) {
          setArchiveRevision((v) => v + 1);
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  calendarEvents: hydrateEventsWithOfflineArchive(prev.calendarEvents),
                }
              : prev
          );
        }
      });

      if (cached) {
        const hydratedCachedCalendar = hydrateEventsWithOfflineArchive(cached.calendarEvents);
        setSnapshot({
          ...cached,
          calendarEvents: hydratedCachedCalendar,
        });
        if (cached.breakingNews && cached.breakingNews.length > 0) {
          setMonthlyNewsArchive(recordBreakingNewsToMonthlyArchive(cached.breakingNews));
        }
        pushMacroNewsShortNotification(cached, language === 'en');
        setIsLoading(false);
        // Immediately sync live Yahoo Finance Intermarket Pulse quotes even when macro snapshot is cached (< 15m)
        void syncLiveIntermarketPulse();

        const checkNowMs = Date.now();
        const hasRecentMissingActualInCache = hydratedCachedCalendar.some((ev) => {
          if (!ev || (ev.impact !== 'High' && ev.impact !== 'Medium')) return false;
          if (!isPlaceholderMacroValue(ev.actual)) return false;
          if (ev.forecastNum === null && ev.previousNum === null) return false;
          const evMs = new Date(ev.date).getTime();
          return Number.isFinite(evMs) && evMs <= checkNowMs - 60 * 1000 && checkNowMs - evMs <= 72 * 60 * 60 * 1000;
        });

        const initialLock = computePreNewsLockState(
          hydratedCachedCalendar,
          checkNowMs,
          selectedEventId
        );
        if (initialLock.isLockedT5M && initialLock.targetEvent) {
          if (!isSnapshotFresh(cached, 5)) {
            t5FinalFetchedEventIdRef.current = initialLock.targetEvent.id;
            await runLiveAnalysis(true, cached, initialLock.targetEvent.id);
          } else {
            t5FinalFetchedEventIdRef.current = initialLock.targetEvent.id;
          }
        } else if (!isSnapshotFresh(cached, AUTO_REFRESH_TTL_MINUTES) || hasRecentMissingActualInCache) {
          await runLiveAnalysis(hasRecentMissingActualInCache, cached);
        }
      } else {
        await runLiveAnalysis(false, null);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [isOfflineMode, runLiveAnalysis, syncLiveIntermarketPulse]);

  // Lightweight 45-second background ticker poll for Intermarket Pulse (0 Gemini tokens)
  // Strictly active on weekdays (Monday-Friday / Senin-Jumat) while tab is visible, XAU/USD market is open, and NOT Offline Mode
  useEffect(() => {
    if (!isActive || isOfflineMode || !confluenceData.isMarketOpen) return;
    void syncLiveIntermarketPulse();
    const timer = setInterval(() => {
      void syncLiveIntermarketPulse();
    }, INTERMARKET_LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [isActive, isOfflineMode, confluenceData.isMarketOpen, syncLiveIntermarketPulse]);

  // Initial RSS health check on mount (skipped in Offline Mode)
  useEffect(() => {
    if (isOfflineMode) return;
    let active = true;
    fetchClientBreakingHeadlinesWithHealth()
      .then((res) => {
        if (!active) return;
        setLiveRssFeedHealth(res.rssFeedHealth);
        if (res.headlines.length > 0) {
          setMonthlyNewsArchive(recordBreakingNewsToMonthlyArchive(res.headlines));
        }
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                rssFeedHealth: res.rssFeedHealth,
                breakingNews: res.headlines.length > 0 ? res.headlines : prev.breakingNews,
                topBreakingAlert: res.headlines[0] || prev.topBreakingAlert,
              }
            : prev
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOfflineMode]);

  const lockState = useMemo(() => {
    if (!snapshot) {
      return computePreNewsLockState([], nowMs, selectedEventId);
    }
    return computePreNewsLockState(snapshot.calendarEvents, nowMs, selectedEventId);
  }, [snapshot, nowMs, selectedEventId]);

  // Determine if we are inside the High-Alert Release Window: T-30m before release through T+15m after release
  const isInAdaptiveFastWindow = useMemo(() => {
    if (!snapshot) return false;
    const THIRTY_MIN_MS = 30 * 60 * 1000;
    const FIFTEEN_MIN_MS = 15 * 60 * 1000;
    return snapshot.calendarEvents.some((ev) => {
      if (!isPrimaryHighImpactEvent(ev)) return false;
      const evMs = new Date(ev.date).getTime();
      if (!Number.isFinite(evMs)) return false;
      const diffMs = evMs - nowMs; // positive = upcoming, negative = already released
      return (diffMs > 0 && diffMs <= THIRTY_MIN_MS) || (diffMs <= 0 && Math.abs(diffMs) <= FIFTEEN_MIN_MS);
    });
  }, [snapshot, nowMs]);

  // Background RSS (System 3 Continuous Pulse — 0 Gemini tokens) & Material-Catalyst Gated AI Poll
  useEffect(() => {
    if (!isActive || isOfflineMode || !snapshot) return;
    const timer = setInterval(async () => {
      if (isNewsCycleOfflineMode() || isRefreshingRef.current || isRssPollingRef.current) return;
      isRssPollingRef.current = true;
      try {
        const rssRes = await fetchClientBreakingHeadlinesWithHealth();
        setLiveRssFeedHealth(rssRes.rssFeedHealth);

        const nextHeadlines = rssRes.headlines || [];
        // Always update System 3 Live News & Speech Pulse + 1-month offline archive at 0 Gemini tokens
        if (nextHeadlines.length > 0) {
          setMonthlyNewsArchive(recordBreakingNewsToMonthlyArchive(nextHeadlines));
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  rssFeedHealth: rssRes.rssFeedHealth,
                  breakingNews: nextHeadlines,
                  topBreakingAlert: nextHeadlines[0] || prev.topBreakingAlert,
                }
              : prev
          );
        } else {
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  rssFeedHealth: rssRes.rssFeedHealth,
                }
              : prev
          );
        }

        // Only escalate to Gemini AI on genuinely NEW high-impact Fed Speech / Geopolitical / Oil catalyst (with >= 20m cooldown)
        // OR stale 45-minute fallback TTL while market is open
        let hasNewHighCatalyst = false;
        for (const h of nextHeadlines.slice(0, 6)) {
          const normKey = h.title
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 65);
          if (!normKey || seenHighCatalystTitlesRef.current.has(normKey)) continue;
          seenHighCatalystTitlesRef.current.add(normKey);

          const ctx = evaluateBreakingHeadlineContext(h.title, undefined, h.matchedKeywords || []);
          if (
            ctx.impact === 'HIGH' &&
            (ctx.channelType === 'FED_SPEECH' ||
              ctx.channelType === 'GEOPOLITICS_SAFEN_HAVEN' ||
              ctx.channelType === 'OIL_INFLATION_CHANNEL')
          ) {
            hasNewHighCatalyst = true;
          }
        }

        const elapsedSinceLastAi = Date.now() - lastAiTriggerMsRef.current;
        const elapsedSinceLastAnalysis = Date.now() - lastAutoRefreshMsRef.current;

        if (
          confluenceData.isMarketOpen &&
          ((hasNewHighCatalyst && elapsedSinceLastAi >= HIGH_CATALYST_AI_COOLDOWN_MS) ||
            elapsedSinceLastAnalysis >= AUTO_REFRESH_TTL_MINUTES * 60_000)
        ) {
          void runLiveAnalysis(false, snapshot, selectedEventId);
        }
      } catch {
        // Silent background poll
      } finally {
        isRssPollingRef.current = false;
      }
    }, ADAPTIVE_RSS_CHECK_MS);

    return () => clearInterval(timer);
  }, [isActive, isOfflineMode, confluenceData.isMarketOpen, snapshot, selectedEventId, runLiveAnalysis]);

  // Automatic T-5M Pre-News Lock Fetch, T-0..+15M Actual Sync (High + Medium Impact) & 45-Min Fallback Refresh (paused Offline/Weekend)
  useEffect(() => {
    if (isOfflineMode || !snapshot || !confluenceData.isMarketOpen) return;

    const targetEv = lockState.targetEvent;
    if (lockState.isLockedT5M && targetEv) {
      if (t5FinalFetchedEventIdRef.current !== targetEv.id) {
        t5FinalFetchedEventIdRef.current = targetEv.id;
        void runLiveAnalysis(true, snapshot, targetEv.id);
      }
      return;
    }

    if (targetEv) {
      const targetMs = new Date(targetEv.date).getTime();
      const elapsedAfterRelease = Number.isFinite(targetMs) ? nowMs - targetMs : -1;
      const hasAct = !isPlaceholderMacroValue(targetEv.actual);
      const clusterKey = `${targetEv.title.trim().toLowerCase()}|${String(targetEv.date || '').slice(0, 13)}`;

      // Trigger Post-News AI evaluation once when actual newly lands within active 2h window
      if (
        hasAct &&
        elapsedAfterRelease >= 0 &&
        elapsedAfterRelease <= 2 * 60 * 60 * 1000 &&
        !postNewsAiTriggeredClustersRef.current.has(clusterKey) &&
        !isRefreshingRef.current
      ) {
        postNewsAiTriggeredClustersRef.current.add(clusterKey);
        void runLiveAnalysis(false, snapshot, targetEv.id);
        return;
      }

      // Sync Actual up to 3 times inside 0..+15m after release if still blank
      if (
        !hasAct &&
        elapsedAfterRelease >= 60 * 1000 &&
        elapsedAfterRelease <= 15 * 60 * 1000 &&
        !isRefreshingRef.current
      ) {
        const tracker = postReleaseSyncAttemptsRef.current[clusterKey] || { count: 0, lastAttemptMs: 0 };
        if (tracker.count < 3 && nowMs - tracker.lastAttemptMs >= 2 * 60 * 1000) {
          postReleaseSyncAttemptsRef.current[clusterKey] = {
            count: tracker.count + 1,
            lastAttemptMs: nowMs,
          };
          void runLiveAnalysis(false, snapshot, targetEv.id);
          return;
        }
      }
    }

    // Also auto-sync any recently released High, Medium, or quantitative Low-Impact USD event inside 1..15m after release if actual is still blank
    if (!isRefreshingRef.current && Array.isArray(snapshot.calendarEvents)) {
      const recentMissingEv = snapshot.calendarEvents.find((ev) => {
        if (!ev || isFedSpeechEvent(ev.title)) return false;
        const isEligibleTier =
          ev.impact === 'High' ||
          ev.impact === 'Medium' ||
          (ev.impact === 'Low' && isRelevantUsdMacroEvent(ev));
        if (!isEligibleTier) return false;
        if (!isPlaceholderMacroValue(ev.actual)) return false;
        if (ev.forecastNum === null && ev.previousNum === null) return false;
        const evMs = new Date(ev.date).getTime();
        if (!Number.isFinite(evMs)) return false;
        const elapsed = nowMs - evMs;
        return elapsed >= 60 * 1000 && elapsed <= 15 * 60 * 1000;
      });
      if (recentMissingEv) {
        const mKey = `${recentMissingEv.title.trim().toLowerCase()}|${String(recentMissingEv.date || '').slice(0, 13)}`;
        const tracker = postReleaseSyncAttemptsRef.current[mKey] || { count: 0, lastAttemptMs: 0 };
        if (tracker.count < 3 && nowMs - tracker.lastAttemptMs >= 2 * 60 * 1000) {
          postReleaseSyncAttemptsRef.current[mKey] = {
            count: tracker.count + 1,
            lastAttemptMs: nowMs,
          };
          void runLiveAnalysis(false, snapshot, selectedEventId);
          return;
        }
      }
    }

    if (
      !lockState.isLockedT5M &&
      !isSnapshotFresh(snapshot, AUTO_REFRESH_TTL_MINUTES) &&
      !isRefreshingRef.current &&
      Date.now() - lastAutoRefreshMsRef.current >= AUTO_REFRESH_TTL_MINUTES * 60_000
    ) {
      void runLiveAnalysis(false, snapshot, selectedEventId);
    }
  }, [isOfflineMode, confluenceData.isMarketOpen, lockState.isLockedT5M, lockState.targetEvent, nowMs, snapshot, selectedEventId, runLiveAnalysis]);

  const allEventGroups = useMemo<MacroEventGroup[]>(() => {
    if (!snapshot) return [];
    return groupCalendarEventsBySlot(snapshot.calendarEvents, nowMs, true);
  }, [snapshot, nowMs]);

  const supportingContextEvents = useMemo<MacroCalendarEvent[]>(() => {
    if (!snapshot) return [];
    return getSupportingContextEvents(snapshot.calendarEvents, nowMs);
  }, [snapshot, nowMs]);

  const nearestUpcomingGroup = useMemo<MacroEventGroup | null>(() => {
    const upcoming = allEventGroups.filter((g) => g.isUpcoming);
    const active2h = allEventGroups
      .filter((g) => !g.isUpcoming && g.isRecentlyReleased)
      .sort((a, b) => new Date(b.releaseDateIso).getTime() - new Date(a.releaseDateIso).getTime());
    const nextUpcomingMs = upcoming[0] ? new Date(upcoming[0].releaseDateIso).getTime() : Infinity;
    const isNextUpcomingImminent = Number.isFinite(nextUpcomingMs) && nextUpcomingMs - nowMs <= 30 * 60 * 1000;
    return (!isNextUpcomingImminent ? active2h[0] : undefined) || upcoming[0] || allEventGroups[0] || null;
  }, [allEventGroups, nowMs]);

  const explorerEventGroups = useMemo<MacroEventGroup[]>(() => {
    if (allEventGroups.length === 0) return [];
    const q = searchQuery.trim().toLowerCase();

    let base = allEventGroups;
    if (eventWindowFilter === 'UPCOMING') {
      base = allEventGroups.filter((g) => g.isUpcoming || g.isRecentlyReleased);
    } else if (eventWindowFilter === 'RELEASED') {
      base = [...allEventGroups]
        .filter((g) => !g.isUpcoming)
        .sort((a, b) => new Date(b.releaseDateIso).getTime() - new Date(a.releaseDateIso).getTime());
    }

    if (q && q !== 'all') {
      return base.filter((g) => g.searchKeywords.includes(q));
    }

    return base;
  }, [allEventGroups, searchQuery, eventWindowFilter]);

  useEffect(() => {
    if (!snapshot || !nearestUpcomingGroup?.groupId) return;
    if (!selectedEventId) {
      setSelectedEventId(nearestUpcomingGroup.groupId);
      return;
    }
    const matchingPrimaryGroup = allEventGroups.find((g) =>
      g.events.some((e) => e.id === selectedEventId)
    );
    if (!matchingPrimaryGroup) {
      setSelectedEventId(nearestUpcomingGroup.groupId);
    }
  }, [snapshot, selectedEventId, nearestUpcomingGroup, allEventGroups]);

  const handleSelectEventGroup = useCallback(
    (groupId: string) => {
      const targetEv = snapshot?.calendarEvents.find((e) => e.id === groupId);
      if (targetEv && !isPrimaryHighImpactEvent(targetEv)) {
        return;
      }
      setSelectedEventId(groupId);
      const nowCheck = Date.now();
      const targetMs = targetEv ? new Date(targetEv.date).getTime() : NaN;
      const targetAlreadyReleased = Number.isFinite(targetMs) && targetMs <= nowCheck;

      // For already-released events, skip unnecessary live re-analysis if Actual is already available
      // (Pre-Release panel stays strictly frozen either way; Post-News Actual only fetches if missing)
      if (targetAlreadyReleased && targetEv && !isPlaceholderMacroValue(targetEv.actual)) {
        return;
      }

      const currentLock = snapshot
        ? computePreNewsLockState(snapshot.calendarEvents, nowCheck, groupId)
        : null;
      if (currentLock?.isLockedT5M && t5FinalFetchedEventIdRef.current === groupId) {
        return;
      }
      void runLiveAnalysis(true, snapshot, groupId);
    },
    [snapshot, runLiveAnalysis]
  );

  const activeMatrix = useMemo(() => {
    if (!snapshot) return null;
    const effectiveSelectedId = selectedEventId || nearestUpcomingGroup?.groupId;
    if (
      effectiveSelectedId &&
      effectiveSelectedId === snapshot.scenarioMatrix.primaryEvent.id &&
      isPrimaryHighImpactEvent(snapshot.scenarioMatrix.primaryEvent)
    ) {
      return snapshot.scenarioMatrix;
    }

    const customSnap = analyzeMacroEvent({
      calendarEvents: snapshot.calendarEvents,
      intermarketPulse: snapshot.intermarketPulse,
      breakingNews: snapshot.breakingNews.map((item) => {
        const ctx = evaluateBreakingHeadlineContext(
          item.title,
          item.descriptionSummary,
          item.matchedKeywords || []
        );
        if (ctx.sentimentForGold !== 'NEUTRAL' || isForeignCentralBankPolicyHeadline(item.title)) {
          return {
            ...item,
            impact: ctx.impact,
            sentimentForGold: ctx.sentimentForGold,
            channelType: ctx.channelType,
            aiEvaluationId: ctx.aiEvaluationId,
            aiEvaluationEn: ctx.aiEvaluationEn,
          };
        }
        return item;
      }),
      cmeFedWatch: snapshot.cmeFedWatch || snapshot.scenarioMatrix?.cmeFedWatch,
      selectedEventId: effectiveSelectedId,
      sourceMode: snapshot.sourceMode,
      modelUsed: snapshot.modelUsed,
      officialMacroDigest: snapshot.officialMacroDigest,
    });
    return customSnap.scenarioMatrix;
  }, [snapshot, selectedEventId, nearestUpcomingGroup]);

  useEffect(() => {
    let active = true;
    const targetTitle = activeMatrix?.primaryEvent?.title;
    loadMacroBiasHistory(targetTitle, 8)
      .then((pts) => {
        if (active) setBiasHistory(pts);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [snapshot?.analyzedAt, activeMatrix?.primaryEvent?.title]);

  const upcomingFomcInfo = useMemo(() => getUpcomingFomcMeetingInfo(), [snapshot?.analyzedAt]);

  const activeFedWatch: CmeFedWatchState = useMemo(() => {
    const candidate = activeMatrix?.cmeFedWatch || snapshot?.cmeFedWatch;
    if (candidate && candidate.isAvailable && !isFedWatchMeetingStale(candidate)) {
      return candidate;
    }
    return {
      ...createUnavailableFedWatchState(),
      fomcMeetingDate: isEn ? upcomingFomcInfo.labelEn : upcomingFomcInfo.labelId,
    };
  }, [activeMatrix, snapshot, isEn, upcomingFomcInfo]);

  const contextualBreakingNews = useMemo(() => {
    const rawList = snapshot?.breakingNews || [];
    return rawList.map((item) => {
      const ctx = evaluateBreakingHeadlineContext(
        item.title,
        item.descriptionSummary,
        item.matchedKeywords || []
      );
      if (ctx.sentimentForGold !== 'NEUTRAL' || isForeignCentralBankPolicyHeadline(item.title)) {
        return {
          ...item,
          impact: ctx.impact,
          sentimentForGold: ctx.sentimentForGold,
          channelType: ctx.channelType,
          aiEvaluationId: ctx.aiEvaluationId,
          aiEvaluationEn: ctx.aiEvaluationEn,
        };
      }
      return item;
    });
  }, [snapshot?.breakingNews]);

  const currentWibMonthKey = getWibMonthKey(nowMs);
  useEffect(() => {
    if (monthlyNewsArchive.monthKey !== currentWibMonthKey) {
      setMonthlyNewsArchive(loadMonthlyNewsSpeechArchive(nowMs));
    }
  }, [currentWibMonthKey, monthlyNewsArchive.monthKey, nowMs]);

  const threeSystemState: MacroThreeSystemState | null = useMemo(() => {
    if (!snapshot) return null;
    const rawEffectiveBreaking = mergeBreakingHeadlinesForPulse(
      contextualBreakingNews,
      monthlyNewsArchive.items || []
    );
    const effectiveBreaking = rawEffectiveBreaking.map((item) => {
      if (isForeignCentralBankPolicyHeadline(item.title)) {
        const ctx = evaluateBreakingHeadlineContext(
          item.title,
          item.descriptionSummary,
          item.matchedKeywords || []
        );
        return {
          ...item,
          impact: ctx.impact,
          sentimentForGold: ctx.sentimentForGold,
          channelType: ctx.channelType,
          aiEvaluationId: ctx.aiEvaluationId,
          aiEvaluationEn: ctx.aiEvaluationEn,
        };
      }
      return item;
    });
    return computeMacroThreeSystemState({
      snapshot:
        effectiveBreaking.length > 0
          ? {
              ...snapshot,
              breakingNews: effectiveBreaking,
              topBreakingAlert: effectiveBreaking[0] || snapshot.topBreakingAlert,
            }
          : { ...snapshot, breakingNews: contextualBreakingNews },
      selectedEventId: activeMatrix?.primaryEvent?.id || selectedEventId,
      nowMs,
    });
  }, [snapshot, contextualBreakingNews, monthlyNewsArchive.items, activeMatrix?.primaryEvent?.id, selectedEventId, nowMs]);

  // Keep local cached macro dominantBias synced for Cycle & Signal at 0 tokens when System 2/3 shifts
  useEffect(() => {
    if (!snapshot || !threeSystemState || typeof localStorage === 'undefined') return;
    const biasChanged = snapshot.dominantBias !== threeSystemState.effectiveFundamentalBias;
    const sourceChanged =
      snapshot.threeSystemState?.effectiveSourceSystem !== threeSystemState.effectiveSourceSystem;
    if (!biasChanged && !sourceChanged) return;
    try {
      const updated: MacroNewsSnapshot = {
        ...snapshot,
        dominantBias: threeSystemState.effectiveFundamentalBias,
        threeSystemState,
      };
      localStorage.setItem(MACRO_SNAPSHOT_LOCAL_STORAGE_KEY, JSON.stringify(updated));
      dispatchMacroLocalSyncEvent();
    } catch {
      // ignore localStorage write failures
    }
  }, [snapshot, threeSystemState]);

  const confluenceBridge = useMemo(() => {
    const macroBias =
      threeSystemState?.effectiveFundamentalBias ||
      activeMatrix?.dominantBias ||
      snapshot?.dominantBias ||
      'MIXED';
    return evaluateConfluenceMaster({
      viewMode: 'FULL',
      tradingMode: 'SWING',
      livePrice: confluenceData.livePrice,
      macroBias,
      rawMacroContext: confluenceData.rawMacroContext,
      candlesByTf: confluenceData.candlesByTf,
      sessionConfig,
      manualAmdOverride,
    });
  }, [
    threeSystemState?.effectiveFundamentalBias,
    activeMatrix?.dominantBias,
    snapshot?.dominantBias,
    confluenceData.livePrice,
    confluenceData.rawMacroContext,
    confluenceData.candlesByTf,
    sessionConfig,
    manualAmdOverride,
  ]);

  const hasConfluenceCandles =
    (confluenceData.candlesByTf['15min']?.length ?? 0) >= 10 ||
    (confluenceData.candlesByTf['1h']?.length ?? 0) >= 10 ||
    (confluenceData.candlesByTf['4h']?.length ?? 0) >= 10 ||
    (confluenceData.candlesByTf['1day']?.length ?? 0) >= 10;
  const amdState = confluenceBridge.amdState;
  const activeSmc =
    confluenceBridge.ltfAnalysis ||
    confluenceBridge.mtfAnalysis ||
    confluenceBridge.htfAnalysis;
  const hasConfluenceLevels = Boolean(
    hasConfluenceCandles &&
      activeSmc &&
      activeSmc.swingHigh > 0 &&
      activeSmc.swingLow > 0 &&
      amdState &&
      amdState.nearestBslPrice > 0 &&
      amdState.nearestSslPrice > 0
  );

  const isLiveCalendar = Boolean(
    snapshot?.isCalendarLiveFeed &&
      Array.isArray(snapshot?.calendarEvents) &&
      snapshot.calendarEvents.length > 0 &&
      snapshot.calendarEvents.every((e) => e.isLiveFeed === true)
  );

  // Tab 1 (Pra-News): dedicated upcoming releases list (Past Actuals live in Tab 2 Post-News)
  const preNewsUpcomingEvents = useMemo(() => {
    if (!snapshot) return [];
    const base = showFullCalendar
      ? snapshot.calendarEvents
      : snapshot.calendarEvents.filter((ev) => isPrimaryHighImpactEvent(ev));
    const upcomingOnly = base.filter((ev) => {
      const evMs = new Date(ev.date).getTime();
      if (!Number.isFinite(evMs)) return false;
      return evMs > nowMs - 5 * 60 * 1000;
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q || q === 'all') return upcomingOnly;
    return upcomingOnly.filter((ev) => {
      const hay = `${ev.title} ${ev.pillar} ${ev.impact} ${formatTimestampWib(
        ev.date,
        isEn ? 'en' : 'id'
      )}`.toLowerCase();
      return hay.includes(q);
    });
  }, [snapshot, showFullCalendar, nowMs, searchQuery, isEn]);

  const preNewsTimelineClusters = useMemo(() => {
    if (preNewsUpcomingEvents.length === 0) return [];
    return groupCalendarEventsBySlot(preNewsUpcomingEvents, nowMs, !showFullCalendar);
  }, [preNewsUpcomingEvents, nowMs, showFullCalendar]);

  // Tab 2 (Post-News): ALL cross-month released actuals + saved 2H Post-News archive (never reset monthly)
  const postNewsActualEvents = useMemo(() => {
    const liveCal = snapshot?.calendarEvents || [];
    const allActuals = getAllOfflineActualCalendarEvents(liveCal, nowMs);
    const base = postNewsHighImpactOnly
      ? allActuals.filter((ev) => isPrimaryHighImpactEvent(ev))
      : allActuals;
    const q = postNewsSearch.trim().toLowerCase();
    if (!q || q === 'all') return base;
    return base.filter((ev) => {
      const hay = `${ev.title} ${ev.pillar} ${ev.impact} ${formatTimestampWib(
        ev.date,
        isEn ? 'en' : 'id'
      )}`.toLowerCase();
      return hay.includes(q);
    });
  }, [snapshot, nowMs, postNewsHighImpactOnly, postNewsSearch, isEn, archiveRevision]);

  const handleManualArchiveBackfill = useCallback(async () => {
    if (isOfflineMode || isSyncingArchive) return;
    setIsSyncingArchive(true);
    setArchiveSyncFeedback(null);
    try {
      const res = await syncHistoricalActualsArchive(true);
      setArchiveRevision((v) => v + 1);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              calendarEvents: hydrateEventsWithOfflineArchive(prev.calendarEvents),
            }
          : prev
      );
      setArchiveSyncFeedback(
        res.syncedLiveCount > 0
          ? tr(
              `Sinkron selesai: ${res.totalRecords} data actual tersimpan permanen di memori offline APK (0 token Gemini).`,
              `Sync complete: ${res.totalRecords} actual releases stored permanently offline (0 Gemini tokens).`
            )
          : tr(
              `Arsip lokal aktif (${res.totalRecords} rilis tersimpan offline).`,
              `Local archive active (${res.totalRecords} releases stored offline).`
            )
      );
    } catch {
      setArchiveSyncFeedback(
        tr(
          'Gagal menarik pembaruan online; basis data offline lokal tetap aktif.',
          'Failed to fetch online updates; local offline archive remains active.'
        )
      );
    } finally {
      setIsSyncingArchive(false);
    }
  }, [isOfflineMode, isSyncingArchive, tr]);

  const savedPostNewsEvaluations = useMemo<PostNewsSystemState[]>(() => {
    const rawMap = loadPostNewsArchive();
    return Object.values(rawMap).sort(
      (a, b) => new Date(b.releaseDateIso).getTime() - new Date(a.releaseDateIso).getTime()
    );
  }, [snapshot?.analyzedAt, nowMs]);

  // Tab 3 (Berita & Speech): 1-calendar-month offline archive (auto-resets on month rollover)
  const monthlyBreakingItems = useMemo(() => {
    const sourceList =
      monthlyNewsArchive.items.length > 0
        ? monthlyNewsArchive.items
        : snapshot?.breakingNews || [];
    return sourceList.map((item) => {
      const ctx = evaluateBreakingHeadlineContext(
        item.title,
        item.descriptionSummary,
        item.matchedKeywords || []
      );
      if (ctx.sentimentForGold !== 'NEUTRAL' || isForeignCentralBankPolicyHeadline(item.title)) {
        return {
          ...item,
          impact: ctx.impact,
          sentimentForGold: ctx.sentimentForGold,
          channelType: ctx.channelType,
          aiEvaluationId: ctx.aiEvaluationId,
          aiEvaluationEn: ctx.aiEvaluationEn,
        };
      }
      return item;
    });
  }, [monthlyNewsArchive.items, snapshot?.breakingNews]);

  const filteredMonthlyNewsItems = useMemo(() => {
    const q = newsSpeechSearch.trim().toLowerCase();
    return monthlyBreakingItems.filter((item) => {
      if (newsSpeechFilter === 'SPEECH' && item.channelType !== 'FED_SPEECH') return false;
      if (newsSpeechFilter === 'HIGH' && item.impact !== 'HIGH') return false;
      if (!q) return true;
      const hay = `${item.title} ${item.source} ${item.channelType} ${item.aiEvaluationId}`.toLowerCase();
      return hay.includes(q);
    });
  }, [monthlyBreakingItems, newsSpeechFilter, newsSpeechSearch]);

  const speechCalendarEvents = useMemo(() => {
    return supportingContextEvents.filter((ev) => isFedSpeechEvent(ev.title));
  }, [supportingContextEvents]);

  const totalSpeechSchedulePages = Math.max(
    1,
    Math.ceil(speechCalendarEvents.length / SPEECH_SCHEDULE_ITEMS_PER_PAGE)
  );
  const safeSpeechSchedulePage = Math.min(speechSchedulePage, totalSpeechSchedulePages);
  const paginatedSpeechCalendarEvents = useMemo(() => {
    const start = (safeSpeechSchedulePage - 1) * SPEECH_SCHEDULE_ITEMS_PER_PAGE;
    return speechCalendarEvents.slice(start, start + SPEECH_SCHEDULE_ITEMS_PER_PAGE);
  }, [speechCalendarEvents, safeSpeechSchedulePage]);

  const totalNewsSpeechPages = Math.max(
    1,
    Math.ceil(filteredMonthlyNewsItems.length / NEWS_SPEECH_ITEMS_PER_PAGE)
  );
  const safeNewsSpeechPage = Math.min(newsSpeechPage, totalNewsSpeechPages);
  const paginatedMonthlyNewsItems = useMemo(() => {
    const start = (safeNewsSpeechPage - 1) * NEWS_SPEECH_ITEMS_PER_PAGE;
    return filteredMonthlyNewsItems.slice(start, start + NEWS_SPEECH_ITEMS_PER_PAGE);
  }, [filteredMonthlyNewsItems, safeNewsSpeechPage]);

  const scrollSectionTopIfNeeded = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < 72) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const monthlyMonthLabel = useMemo(() => {
    const [yr, mo] = monthlyNewsArchive.monthKey.split('-').map(Number);
    if (!yr || !mo) return monthlyNewsArchive.monthKey;
    const dt = new Date(Date.UTC(yr, mo - 1, 1));
    return dt.toLocaleDateString(isEn ? 'en-US' : 'id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }, [monthlyNewsArchive.monthKey, isEn]);

  const pillarBadgeLabel = (pillar: string) => {
    switch (pillar) {
      case 'INFLATION':
        return tr('Pilar Inflasi', 'Inflation Pillar');
      case 'LABOR':
        return tr('Pilar Tenaga Kerja', 'Labor Market Pillar');
      case 'GROWTH':
        return tr('Pilar Pertumbuhan', 'Growth Pillar');
      case 'GEOPOLITICS':
        return tr('Dual-Channel Oil', 'Dual-Channel Oil');
      case 'INTERMARKET':
        return tr('Intermarket Pulse', 'Intermarket Pulse');
      default:
        return tr('Kebijakan FOMC', 'FOMC Policy');
    }
  };

  const [frozenArchiveTick, setFrozenArchiveTick] = useState<number>(0);
  const [remoteFrozenState, setRemoteFrozenState] = useState<{
    eventKey: string;
    record: FrozenPreReleaseRecord | null;
    loading: boolean;
  }>({ eventKey: '', record: null, loading: false });

  const tradeNewsPerformance = useMemo(() => {
    const liveCal = snapshot?.calendarEvents || [];
    const allActuals = getAllOfflineActualCalendarEvents(liveCal, nowMs);
    return computeTradeNewsPerformanceScorecard({
      releasedEvents: allActuals,
      preLocks: loadPreNewsLockArchive(),
      frozenRecords: loadAllFrozenPreReleaseRecords(),
      highImpactOnly: perfHighImpactOnly,
      nowMs,
    });
  }, [snapshot?.calendarEvents, snapshot?.analyzedAt, nowMs, perfHighImpactOnly, archiveRevision, frozenArchiveTick]);

  const selectablePostNewsEventIds = useMemo(() => {
    const set = new Set<string>();
    for (const ev of snapshot?.calendarEvents || []) {
      if (isPrimaryHighImpactEvent(ev)) {
        set.add(ev.id);
      }
    }
    return set;
  }, [snapshot?.calendarEvents]);

  // Compute live Dual-Horizon + Spike Map cleanly above early returns (hook-safe)
  const livePreReleaseBundle = useMemo(() => {
    if (!snapshot || !activeMatrix) return null;

    const primaryEv = activeMatrix.primaryEvent;
    const primaryTimeMs = new Date(primaryEv.date).getTime();
    const isReleased = Number.isFinite(primaryTimeMs) && primaryTimeMs <= nowMs;
    const eventKey = getPreReleaseFreezeEventKey(primaryEv);
    const goldPosData =
      activeMatrix.preNewsFlow?.goldPositioning || snapshot.intermarketPulse?.goldPositioning;
    const sessionLabelForAmd = amdState
      ? `${getSessionLabelId(amdState.currentSession)} (${formatSessionWindowWib(
          amdState.currentSession,
          sessionConfig
        )})`
      : undefined;

    const candles1h = confluenceData.candlesByTf['1h'] || [];
    let candleMove6hUsd: number | undefined = goldPosData?.change6hUsd;
    if (candles1h.length >= 7) {
      const latestClose = candles1h[candles1h.length - 1]?.close;
      const close6hAgo = candles1h[candles1h.length - 7]?.close;
      if (Number.isFinite(latestClose) && Number.isFinite(close6hAgo) && close6hAgo > 0) {
        candleMove6hUsd = Number((latestClose - close6hAgo).toFixed(2));
      }
    }

    const prelimDualHorizon = computeDualHorizonAnalysis({
      breakingNews: contextualBreakingNews,
      goldPositioning: goldPosData,
      dominantBias: activeMatrix.dominantBias,
      buyProbability: activeMatrix.buyProbability,
      sellProbability: activeMatrix.sellProbability,
      mixedProbability: activeMatrix.mixedProbability,
      cmeFedWatch: activeFedWatch,
      dxy: snapshot.intermarketPulse.dxy,
      us02y: snapshot.intermarketPulse.us02y,
      us10y: snapshot.intermarketPulse.us10y,
      primaryEvent: primaryEv,
      isSimultaneousRelease: activeMatrix.isSimultaneousRelease,
      simultaneousAlignment: activeMatrix.simultaneousAlignment,
      amdContext: {
        phase: hasConfluenceCandles ? amdState?.phase : undefined,
        gatekeeperStatus: hasConfluenceCandles ? amdState?.gatekeeperStatus : undefined,
        manualOverrideMode: manualAmdOverride,
        isManualOverride: manualAmdOverride !== 'AUTO',
        currentSessionLabel: sessionLabelForAmd,
      },
      calendarEvents: snapshot.calendarEvents,
      intradayContext: {
        change6hUsd: candleMove6hUsd,
        atr14_1h: goldPosData?.atr14_1h,
      },
    });

    const spikeTargetMap = computeIntradaySpikeTargetMap({
      candlesByTf: confluenceData.candlesByTf,
      livePrice: confluenceData.livePrice,
      sessionConfig,
      initialCatalystBias: prelimDualHorizon.initialCatalystBias,
      sessionPrimaryBias: prelimDualHorizon.sessionPrimaryBias,
      amdState,
    });

    const liveDualHorizon = computeDualHorizonAnalysis({
      breakingNews: contextualBreakingNews,
      goldPositioning: goldPosData,
      dominantBias: activeMatrix.dominantBias,
      buyProbability: activeMatrix.buyProbability,
      sellProbability: activeMatrix.sellProbability,
      mixedProbability: activeMatrix.mixedProbability,
      cmeFedWatch: activeFedWatch,
      dxy: snapshot.intermarketPulse.dxy,
      us02y: snapshot.intermarketPulse.us02y,
      us10y: snapshot.intermarketPulse.us10y,
      primaryEvent: primaryEv,
      isSimultaneousRelease: activeMatrix.isSimultaneousRelease,
      simultaneousAlignment: activeMatrix.simultaneousAlignment,
      amdContext: {
        phase: hasConfluenceCandles ? amdState?.phase : undefined,
        gatekeeperStatus: hasConfluenceCandles ? amdState?.gatekeeperStatus : undefined,
        manualOverrideMode: manualAmdOverride,
        isManualOverride: manualAmdOverride !== 'AUTO',
        currentSessionLabel: sessionLabelForAmd,
      },
      calendarEvents: snapshot.calendarEvents,
      intradayContext: {
        change6hUsd: candleMove6hUsd,
        atr14_1h: spikeTargetMap.hasValidData ? spikeTargetMap.atr14_1h : goldPosData?.atr14_1h,
        bslPrice: spikeTargetMap.hasValidData ? spikeTargetMap.bslPrice : undefined,
        sslPrice: spikeTargetMap.hasValidData ? spikeTargetMap.sslPrice : undefined,
        poiLow: spikeTargetMap.hasValidData ? spikeTargetMap.layer1FvgOte.low : undefined,
        poiHigh: spikeTargetMap.hasValidData ? spikeTargetMap.layer1FvgOte.high : undefined,
        macro4hPdZone: spikeTargetMap.macro4hPdZone,
      },
    });

    return {
      primaryEv,
      primaryTimeMs,
      isReleased,
      eventKey,
      spikeTargetMap,
      liveDualHorizon,
    };
  }, [
    snapshot,
    activeMatrix,
    nowMs,
    amdState,
    sessionConfig,
    confluenceData.candlesByTf,
    confluenceData.livePrice,
    contextualBreakingNews,
    activeFedWatch,
    hasConfluenceCandles,
    manualAmdOverride,
  ]);

  // Synchronous frozen archive lookup: ONLY used when the selected event has ALREADY released.
  // Upcoming events ALWAYS return null here so they stay 100% live / real-time!
  const localFrozenPreRelease = useMemo<FrozenPreReleaseRecord | null>(() => {
    if (!livePreReleaseBundle || !livePreReleaseBundle.isReleased) return null;
    return loadFrozenPreReleaseRecord(livePreReleaseBundle.primaryEv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePreReleaseBundle?.isReleased, livePreReleaseBundle?.eventKey, frozenArchiveTick]);

  // Auto-record live Pre-Release snapshot ONLY while the event is still UPCOMING (strictly before release time).
  // The instant release time passes, saveFrozenPreReleaseRecord blocks all writes so the note stays frozen forever.
  useEffect(() => {
    if (!livePreReleaseBundle || livePreReleaseBundle.isReleased || !activeMatrix) return;
    const nowCheck = Date.now();
    if (!Number.isFinite(livePreReleaseBundle.primaryTimeMs) || nowCheck >= livePreReleaseBundle.primaryTimeMs) {
      return;
    }
    const { primaryEv, eventKey, liveDualHorizon, spikeTargetMap } = livePreReleaseBundle;
    if (!eventKey) return;

    const record: FrozenPreReleaseRecord = {
      eventKey,
      eventId: primaryEv.id,
      eventTitle: primaryEv.title,
      releaseDateIso: primaryEv.date,
      capturedAtIso: new Date(nowCheck).toISOString(),
      isFinalT5Lock: lockState.isLockedT5M,
      source: 'LOCAL_PRE_RELEASE',
      dominantBias: activeMatrix.dominantBias,
      buyProbability: activeMatrix.buyProbability,
      sellProbability: activeMatrix.sellProbability,
      mixedProbability: activeMatrix.mixedProbability,
      dualHorizon: liveDualHorizon,
      preNewsFlow: activeMatrix.preNewsFlow,
      spikeLevels:
        hasConfluenceLevels && spikeTargetMap.hasValidData
          ? {
              hasValidData: true,
              bslPrice: spikeTargetMap.bslPrice,
              sslPrice: spikeTargetMap.sslPrice,
              poiLow: spikeTargetMap.layer1FvgOte.low,
              poiHigh: spikeTargetMap.layer1FvgOte.high,
              macro4hPdZone: spikeTargetMap.macro4hPdZone,
            }
          : undefined,
    };

    saveFrozenPreReleaseRecord(record, nowCheck);
  }, [
    livePreReleaseBundle,
    activeMatrix,
    lockState.isLockedT5M,
    hasConfluenceLevels,
  ]);

  // If the user selects an ALREADY-RELEASED event with no local frozen note, check Supabase once
  // for any authentic snapshot recorded strictly BEFORE release time. Never fabricate post-release data.
  useEffect(() => {
    if (!livePreReleaseBundle || !livePreReleaseBundle.isReleased) {
      if (remoteFrozenState.eventKey !== '' || remoteFrozenState.loading) {
        setRemoteFrozenState({ eventKey: '', record: null, loading: false });
      }
      return;
    }

    const { primaryEv, eventKey } = livePreReleaseBundle;
    if (!eventKey) return;

    if (localFrozenPreRelease) {
      if (remoteFrozenState.loading || remoteFrozenState.eventKey !== eventKey) {
        setRemoteFrozenState({ eventKey, record: localFrozenPreRelease, loading: false });
      }
      return;
    }

    if (remoteFrozenState.eventKey === eventKey && !remoteFrozenState.loading) {
      return;
    }

    let cancelled = false;
    setRemoteFrozenState({ eventKey, record: null, loading: true });

    loadFrozenPreReleaseFromSupabase(primaryEv)
      .then((recovered) => {
        if (cancelled) return;
        setRemoteFrozenState({ eventKey, record: recovered, loading: false });
        if (recovered) {
          setFrozenArchiveTick((t) => t + 1);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setRemoteFrozenState({ eventKey, record: null, loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [
    livePreReleaseBundle?.isReleased,
    livePreReleaseBundle?.eventKey,
    livePreReleaseBundle?.primaryEv,
    localFrozenPreRelease,
    remoteFrozenState.eventKey,
    remoteFrozenState.loading,
  ]);

  if (isLoading && !snapshot) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center p-8 text-center font-sans">
        <RefreshCw className="w-5 h-5 text-[#0F172A] dark:text-[#F2F4F7] animate-spin mb-4" />
        <h3 className="text-sm sm:text-base font-semibold text-[#0F172A] dark:text-[#F2F4F7] tracking-tight">
          {tr('Memuat Trade News...', 'Loading Trade News...')}
        </h3>
        <p className="text-xs sm:text-sm text-[#526071] dark:text-[#929BA9] mt-1.5 max-w-sm leading-relaxed">
          {tr(
            'Menghubungkan ke kalender ekonomi USD, data intermarket, dan umpan berita makro.',
            'Connecting to USD economic calendar, intermarket data, and macro news feeds.'
          )}
        </p>
      </div>
    );
  }

  if (!snapshot || !activeMatrix) {
    if (isOfflineMode) {
      return (
        <div
          data-testid="macro-news-view"
          className="space-y-5 pb-10 text-[#0F172A] dark:text-[#F2F4F7] font-sans"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E4E4E7] dark:border-[#20252D]">
            <div className="min-w-0">
              <h1 className="text-xs font-bold uppercase tracking-[0.12em] text-[#0F172A] dark:text-[#F2F4F7] truncate">
                {tr('TRADE NEWS · XAU/USD', 'TRADE NEWS · XAU/USD')}
              </h1>
              <p className="text-[11px] text-[#D97706] dark:text-[#F59E0B] font-medium mt-0.5">
                {tr(
                  'Mode Offline Aktif · Hemat Kuota Gemini News (0 Token)',
                  'Offline Mode Active · Zero Gemini News Quota Used'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggleOfflineMode}
              className="h-9 inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] hover:opacity-90 transition-opacity text-xs font-semibold cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
            >
              <Wifi className="w-3.5 h-3.5 stroke-[2]" />
              <span>{tr('Aktifkan Online & Muat Data', 'Go Online & Load Data')}</span>
            </button>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <WifiOff className="w-4 h-4 text-[#D97706] dark:text-[#F59E0B]" />
              <span>{tr('Belum Ada Cache Lokal Trade News', 'No Local Trade News Cache Yet')}</span>
            </div>
            <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
              {tr(
                'Mode Offline aktif untuk Trade News & Cycle agar kuota Gemini News tidak terpakai. Silakan aktifkan Mode Online sebentar untuk menyimpan snapshot berita terbaru ke perangkat, lalu nyalakan kembali Mode Offline kapan saja. Scan Kilat AI tetap aktif online.',
                'Offline Mode is active for Trade News & Cycle so Gemini News quota is not spent. Go Online briefly to cache the latest news snapshot locally, then re-enable Offline Mode anytime. Instant AI Scan remains online.'
              )}
            </p>
          </div>
        </div>
      );
    }
    return null;
  }

  const topBreaking: BreakingNewsHeadline | null =
    snapshot.topBreakingAlert || snapshot.breakingNews[0] || null;

  const us02yPulse: IntermarketAssetPulse = snapshot.intermarketPulse.us02y || {
    symbol: 'US02Y',
    yahooTicker: '2YY=F',
    name: 'US 2Y Treasury Yield',
    price: 0,
    previousClose: 0,
    change: 0,
    changePercent: 0,
    direction: 'FLAT',
    goldCorrelationEffect: 'NEUTRAL',
    summaryId: 'Data US02Y belum tersedia',
    summaryEn: 'US02Y data unavailable',
    updatedAt: snapshot.analyzedAt || new Date().toISOString(),
    isAvailable: false,
  };

  const intermarketList: IntermarketAssetPulse[] = [
    snapshot.intermarketPulse.dxy,
    us02yPulse,
    snapshot.intermarketPulse.us10y,
    snapshot.intermarketPulse.usoil,
  ];

  const primaryEv = activeMatrix.primaryEvent;
  const clusterEvents = [primaryEv, ...(activeMatrix.simultaneousEvents || [])];
  const simultaneousCount = clusterEvents.length;
  const activeClusterTitles = clusterEvents.map((e) => e.title).join(' & ');

  const lockInfo = computePreNewsLockState(snapshot.calendarEvents, nowMs, primaryEv.id);
  const primaryTimeMs = new Date(primaryEv.date).getTime();
  const isSelectedPrimaryReleased = Number.isFinite(primaryTimeMs) && primaryTimeMs <= nowMs;
  const clusterHasAnyActual = clusterEvents.some((e) => Boolean(e.actual && e.actual.trim()));

  // 3-Phase Release Timer Calculations (>15m pre, <=15m pre, 0..+3m post sweep, >+3m post confirmation)
  const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
  const THREE_MINUTES_MS = 3 * 60 * 1000;
  const msUntilRelease = Number.isFinite(primaryTimeMs)
    ? Math.max(0, primaryTimeMs - nowMs)
    : lockInfo.remainingMs;
  const msAfterRelease =
    isSelectedPrimaryReleased && Number.isFinite(primaryTimeMs)
      ? Math.max(0, nowMs - primaryTimeMs)
      : 0;

  type ReleaseTimerPhase = 'PHASE_1_NORMAL' | 'PHASE_2_SPIKE_ZONE' | 'PHASE_3_SWEEP' | 'PHASE_4_CONFIRM';
  const releaseTimerPhase: ReleaseTimerPhase = !isSelectedPrimaryReleased
    ? msUntilRelease > FIFTEEN_MINUTES_MS
      ? 'PHASE_1_NORMAL'
      : 'PHASE_2_SPIKE_ZONE'
    : msAfterRelease <= THREE_MINUTES_MS
    ? 'PHASE_3_SWEEP'
    : 'PHASE_4_CONFIRM';

  const formatForwardTimerMmSs = (elapsedMs: number): string => {
    const totalSec = Math.max(1, Math.floor(elapsedMs / 1000));
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    return `+${mm}:${ss}`;
  };

  const releaseTimerDisplayValue =
    releaseTimerPhase === 'PHASE_1_NORMAL' || releaseTimerPhase === 'PHASE_2_SPIKE_ZONE'
      ? lockInfo.formattedCountdown || '--:--:--'
      : releaseTimerPhase === 'PHASE_3_SWEEP'
      ? formatForwardTimerMmSs(Math.min(THREE_MINUTES_MS, msAfterRelease))
      : msAfterRelease < 60 * 60 * 1000
      ? `${formatForwardTimerMmSs(msAfterRelease)} · ${
          clusterHasAnyActual ? tr('POST-NEWS', 'POST-NEWS') : tr('RILIS', 'RELEASED')
        }`
      : clusterHasAnyActual
      ? tr('POST-NEWS', 'POST-NEWS')
      : tr('SUDAH RILIS', 'RELEASED');

  // Automatic "PROTOKOL ANTI-SWEEP" Conditions from Snapshot Data
  const goldPosData =
    activeMatrix.preNewsFlow?.goldPositioning || snapshot.intermarketPulse?.goldPositioning;
  const gold3dChangePct =
    goldPosData && goldPosData.isAvailable !== false && Number.isFinite(goldPosData.change3dPercent)
      ? goldPosData.change3dPercent
      : null;

  const isExhaustionSell =
    activeMatrix.dominantBias === 'SELL' && gold3dChangePct !== null && gold3dChangePct <= -2.5;
  const isExhaustionBuy =
    activeMatrix.dominantBias === 'BUY' && gold3dChangePct !== null && gold3dChangePct >= 2.5;
  const isWideConsensusDeviation = activeMatrix.preNewsFlow?.consensusTightness === 'WIDE';

  const dxyAssetPulse = snapshot.intermarketPulse?.dxy;
  const dxyChangePct =
    dxyAssetPulse && dxyAssetPulse.isAvailable !== false && Number.isFinite(dxyAssetPulse.changePercent)
      ? dxyAssetPulse.changePercent
      : null;
  const us02yChangePct =
    us02yPulse && us02yPulse.isAvailable !== false && Number.isFinite(us02yPulse.changePercent)
      ? us02yPulse.changePercent
      : null;

  const isDxyUpYieldDown =
    dxyChangePct !== null && us02yChangePct !== null && dxyChangePct >= 0.5 && us02yChangePct <= -0.3;
  const isDxyDownYieldUp =
    dxyChangePct !== null && us02yChangePct !== null && dxyChangePct <= -0.5 && us02yChangePct >= 0.3;

  const amdPhaseUpper = String(amdState?.phase || '').toUpperCase();
  const isAutoAmdSweepPhase =
    manualAmdOverride === 'AUTO' &&
    hasConfluenceCandles &&
    (amdPhaseUpper === 'ACCUMULATION' ||
      amdPhaseUpper === 'DOUBLE_ACCUMULATION' ||
      amdPhaseUpper === 'RE-ACCUMULATION' ||
      amdPhaseUpper === 'MANIPULATION');

  const antiSweepReasons: string[] = [];
  if (manualAmdOverride === 'ACCUMULATION') {
    antiSweepReasons.push(
      tr(
        'Teknikal AMD (Manual Lock: Akumulasi): Pasar sedang terkompresi membangun likuiditas BSL/SSL — rilis berita berisiko tinggi memicu spike/sweep 2 arah (manipulasi) sebelum ekspansi tren.',
        'AMD Technical (Manual Lock: Accumulation): Market is compressed building BSL/SSL liquidity — news release carries high risk of triggering a 2-way manipulation sweep before trend expansion.'
      )
    );
  } else if (manualAmdOverride === 'MANIPULATION') {
    antiSweepReasons.push(
      tr(
        'Teknikal AMD (Manual Lock: Manipulasi): Pasar sedang dalam fase sapuan likuiditas / stop-hunt — hindari eksekusi instan saat rilis berita dan wajib tunggu konfirmasi penolakan (rejection) atau MSS.',
        'AMD Technical (Manual Lock: Manipulation): Market is in an active liquidity sweep / stop-hunt phase — avoid instant news execution and wait for rejection or MSS confirmation.'
      )
    );
  } else if (isAutoAmdSweepPhase) {
    antiSweepReasons.push(
      amdPhaseUpper === 'MANIPULATION'
        ? tr(
            `Teknikal AMD Gatekeeper (${amdState?.phase}): Pasar terdeteksi sedang melakukan sapuan likuiditas / stop-hunt — hindari instant entry saat detik rilis dan tunggu konfirmasi MSS.`,
            `AMD Gatekeeper Technical (${amdState?.phase}): Market is actively sweeping liquidity / stop-hunting — avoid instant release execution and wait for MSS confirmation.`
          )
        : tr(
            `Teknikal AMD Gatekeeper (${amdState?.phase}): Rentang sesi terkompresi membangun likuiditas BSL/SSL — rilis berita berpotensi tinggi memicu spike/sweep manipulasi lebih dulu.`,
            `AMD Gatekeeper Technical (${amdState?.phase}): Compressed session box building BSL/SSL liquidity — news release carries high risk of an initial manipulation sweep.`
          )
    );
  }
  if (isExhaustionSell && gold3dChangePct !== null) {
    antiSweepReasons.push(
      tr(
        `Exhaustion GC=F 3D (${gold3dChangePct.toFixed(2)}% ≤ -2.5%): Posisi jual sudah jenuh, rawan short-squeeze ke atas lebih dulu sebelum turun.`,
        `GC=F 3D Exhaustion (${gold3dChangePct.toFixed(2)}% ≤ -2.5%): Crowded short positioning, prone to an upward short-squeeze first before dropping.`
      )
    );
  }
  if (isExhaustionBuy && gold3dChangePct !== null) {
    antiSweepReasons.push(
      tr(
        `Exhaustion GC=F 3D (+${gold3dChangePct.toFixed(2)}% ≥ +2.5%): Posisi beli sudah jenuh, rawan long-liquidation ke bawah lebih dulu sebelum naik.`,
        `GC=F 3D Exhaustion (+${gold3dChangePct.toFixed(2)}% ≥ +2.5%): Crowded long positioning, prone to a downward long-liquidation first before rallying.`
      )
    );
  }
  if (isWideConsensusDeviation) {
    antiSweepReasons.push(
      tr(
        'Deviasi Konsensus Lebar: Ekspektasi pasar sudah timpang terhadap Previous, rawan memicu whipsaw / spike 2 arah di detik rilis.',
        'Wide Consensus Deviation: Market consensus is heavily skewed vs Previous, prone to triggering a 2-way whipsaw spike at release.'
      )
    );
  }
  if (isDxyUpYieldDown && dxyChangePct !== null && us02yChangePct !== null) {
    antiSweepReasons.push(
      tr(
        `Divergensi Intermarket: DXY naik +${dxyChangePct.toFixed(2)}% sementara US02Y Yield turun ${us02yChangePct.toFixed(2)}% (arus lintas aset berlawanan).`,
        `Intermarket Divergence: DXY up +${dxyChangePct.toFixed(2)}% while US02Y Yield down ${us02yChangePct.toFixed(2)}% (conflicting cross-asset flows).`
      )
    );
  } else if (isDxyDownYieldUp && dxyChangePct !== null && us02yChangePct !== null) {
    antiSweepReasons.push(
      tr(
        `Divergensi Intermarket: DXY turun ${dxyChangePct.toFixed(2)}% sementara US02Y Yield naik +${us02yChangePct.toFixed(2)}% (arus lintas aset berlawanan).`,
        `Intermarket Divergence: DXY down ${dxyChangePct.toFixed(2)}% while US02Y Yield up +${us02yChangePct.toFixed(2)}% (conflicting cross-asset flows).`
      )
    );
  }

  const antiSweepVerb =
    activeMatrix.dominantBias === 'BUY'
      ? 'BUY'
      : activeMatrix.dominantBias === 'SELL'
      ? 'SELL'
      : 'BUY/SELL';

  const dominantColorClass =
    activeMatrix.dominantBias === 'BUY'
      ? 'text-[#059669] dark:text-[#00A878]'
      : activeMatrix.dominantBias === 'SELL'
      ? 'text-[#E11D48] dark:text-[#E05260]'
      : 'text-[#0F172A] dark:text-[#F2F4F7]';

  const dominantProbability =
    activeMatrix.dominantBias === 'BUY'
      ? activeMatrix.buyProbability
      : activeMatrix.dominantBias === 'SELL'
      ? activeMatrix.sellProbability
      : activeMatrix.mixedProbability;

  const actionPlanLines = (isEn ? activeMatrix.actionPlanEn : activeMatrix.actionPlanId)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const manualAmdOptionMeta = MANUAL_AMD_OVERRIDE_OPTIONS.find((o) => o.id === manualAmdOverride);
  const sessionLabelForAmd = amdState
    ? `${getSessionLabelId(amdState.currentSession)} (${formatSessionWindowWib(
        amdState.currentSession,
        sessionConfig
      )})`
    : undefined;
  const selectedPrimaryEventKey = livePreReleaseBundle?.eventKey || getPreReleaseFreezeEventKey(primaryEv);
  const spikeTargetMap = livePreReleaseBundle!.spikeTargetMap;
  const activeFrozenPreRelease: FrozenPreReleaseRecord | null = isSelectedPrimaryReleased
    ? localFrozenPreRelease ||
      (remoteFrozenState.eventKey === selectedPrimaryEventKey ? remoteFrozenState.record : null)
    : null;
  const isCheckingRemotePreRelease = Boolean(
    isSelectedPrimaryReleased &&
      !activeFrozenPreRelease &&
      remoteFrozenState.loading &&
      remoteFrozenState.eventKey === selectedPrimaryEventKey
  );
  const isPreReleaseUnrecorded = Boolean(
    isSelectedPrimaryReleased && !activeFrozenPreRelease && !isCheckingRemotePreRelease
  );

  // Upcoming events ALWAYS use live real-time Dual-Horizon & Pre-News Flow.
  // Released events ALWAYS lock to their frozen Pre-Release record (immutable) when recorded.
  const dualHorizon = activeFrozenPreRelease
    ? activeFrozenPreRelease.dualHorizon
    : livePreReleaseBundle!.liveDualHorizon;
  const displayedPreNewsFlow = activeFrozenPreRelease?.preNewsFlow || activeMatrix.preNewsFlow;
  const effectiveSpikeSummaryLevels =
    activeFrozenPreRelease?.spikeLevels?.hasValidData
      ? activeFrozenPreRelease.spikeLevels
      : hasConfluenceLevels && spikeTargetMap.hasValidData
      ? {
          hasValidData: true,
          bslPrice: spikeTargetMap.bslPrice,
          sslPrice: spikeTargetMap.sslPrice,
          poiLow: spikeTargetMap.layer1FvgOte.low,
          poiHigh: spikeTargetMap.layer1FvgOte.high,
          macro4hPdZone: spikeTargetMap.macro4hPdZone,
        }
      : null;

  if (dualHorizon.hasSpeechEvent && (isEn ? dualHorizon.speechAlertNoteEn : dualHorizon.speechAlertNoteId)) {
    const note = (isEn ? dualHorizon.speechAlertNoteEn : dualHorizon.speechAlertNoteId)!;
    if (!antiSweepReasons.includes(note)) {
      antiSweepReasons.unshift(note);
    }
  }
  if (dualHorizon.isPricedIn && (isEn ? dualHorizon.pricedInNoteEn : dualHorizon.pricedInNoteId)) {
    const note = (isEn ? dualHorizon.pricedInNoteEn : dualHorizon.pricedInNoteId)!;
    if (!antiSweepReasons.includes(note)) {
      antiSweepReasons.unshift(note);
    }
  }

  const effectiveRssHealth: RssFeedHealthStatus = liveRssFeedHealth ||
    snapshot.rssFeedHealth || {
      activeCount: contextualBreakingNews.length > 0 ? 4 : 0,
      totalCount: 4,
      sources: [
        { id: 'FINANCIAL_JUICE', name: 'FinancialJuice', active: true, itemCount: 0 },
        { id: 'CNBC', name: 'CNBC Fed/Econ', active: true, itemCount: 0 },
        { id: 'MARKETWATCH', name: 'MarketWatch', active: true, itemCount: 0 },
        { id: 'FXSTREET', name: 'FXStreet', active: true, itemCount: 0 },
      ],
      updatedAt: snapshot.analyzedAt || new Date().toISOString(),
    };

  const wireBreadth = {
    bullish: contextualBreakingNews.filter((h) => h.sentimentForGold === 'BULLISH').length,
    bearish: contextualBreakingNews.filter((h) => h.sentimentForGold === 'BEARISH').length,
    neutral: contextualBreakingNews.filter((h) => h.sentimentForGold === 'NEUTRAL').length,
    total: contextualBreakingNews.length,
  };

  // Strip redundant dominant bias percentage repetition from thesis & conclusion strings
  const stripBiasRepetition = (raw: string): string => {
    if (!raw) return '';
    return raw
      .replace(/\b(BUY|SELL|MIXED)\s+\d{1,3}%/gi, '$1')
      .replace(/\(\s*\d{1,3}%\s*\)/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  // Live synchronized T-5M tactic combining probability, Dual-Horizon (incl. live AMD/Confluence),
  // simultaneous release conflict, and anti-sweep triggers so Points 1, 2, and 3 never contradict.
  const syncedExecutionTactic = buildSynchronizedExecutionTactic({
    dominantBias: activeMatrix.dominantBias,
    buyProbability: activeMatrix.buyProbability,
    sellProbability: activeMatrix.sellProbability,
    movementType: dualHorizon.movementType,
    simultaneousAlignment: activeMatrix.simultaneousAlignment,
    hasAntiSweepReasons: antiSweepReasons.length > 0,
  });

  const isTwoWayWarningActive = syncedExecutionTactic.isTwoWaySweepRisk;

  const executionPoint2Body =
    activeMatrix.simultaneousAlignment === 'CONFLICTING_WHIPSAW'
      ? stripBiasRepetition(
          (isEn ? activeMatrix.whipsawWarningEn : activeMatrix.whipsawWarningId) ||
            (isEn ? dualHorizon.movementSummaryEn : dualHorizon.movementSummaryId)
        )
      : dualHorizon.movementType === 'TWO_WAY_SWEEP_FIRST'
      ? stripBiasRepetition(isEn ? dualHorizon.movementSummaryEn : dualHorizon.movementSummaryId)
      : antiSweepReasons.length > 0
      ? stripBiasRepetition(antiSweepReasons[0])
      : !syncedExecutionTactic.hasStrongDirectionalProb
      ? tr(
          'Probabilitas arah masih berimbang (belum mencapai ambang dominan ≥60%). Rilis berita rawan memicu spike 2 arah / whipsaw; tahan entry di detik 00:00 dan tunggu penutupan struktur M5/M15.',
          'Directional probability remains balanced (below the ≥60% conviction threshold). Release carries 2-way spike / whipsaw risk; hold entries at 00:00 and wait for M5/M15 structure confirmation.'
        )
      : tr(
          'Risiko whipsaw rendah (pola ekspansi 1 arah bersih). Tetap hindari market order di detik 00:00 saat spread melebar; gunakan order terukur setelah struktur M1/M5 tervalidasi.',
          'Low whipsaw risk (clean 1-way expansion regime). Still avoid market orders right at 00:00 when spreads widen; use measured orders after M1/M5 structure validates.'
        );

  const executionPoint3Steps = actionPlanLines
    .map((l) => l.replace(/^\d+[\).\s-]*/, '').trim())
    .filter(
      (l) =>
        Boolean(l) &&
        !/\b(FINAL\s*T-5M|BIAS\s+1\s+ARAH\s+KUAT|STRONG\s+1-WAY\s+BIAS|POTENSI\s+SPIKE\s+2\s+ARAH|TWO-WAY\s+SPIKE\s*\/\s*WHIPSAW|BIAS\s+UTAMA\s+(?:BUY|SELL)\s+KUAT)\b/i.test(
          l
        )
    )
    .slice(0, 2)
    .map((l) => {
      const cleaned = stripBiasRepetition(l);
      if (!isTwoWayWarningActive) return cleaned;
      return cleaned
        .replace(/\b(SELL|BUY)\s+1\s+Arah\b/gi, '$1 pasca-sweep')
        .replace(/\b1-Way\s+(SELL|BUY)\b/gi, 'post-sweep $1');
    });

  const conciseExecutionPoints: Array<{ title: string; body: string; tone?: 'normal' | 'warning' }> = [
    {
      title: isSelectedPrimaryReleased
        ? tr('1. Validasi Pasca-Rilis (Post-News)', '1. Post-News Release Validation')
        : tr('1. Protokol Timing & Struktur (T-5M → +3M)', '1. Timing & Structure Protocol (T-5M → +3M)'),
      body: isSelectedPrimaryReleased
        ? clusterHasAnyActual
          ? tr(
              'Angka Actual telah rilis — tunggu candle M1/M5 menyelesaikan sapuan likuiditas awal, lalu konfirmasi Higher Low (untuk BUY) atau Lower High (untuk SELL) sebelum eksekusi.',
              'Actual figures are out — wait for M1/M5 candles to finish the initial liquidity sweep, then confirm a Higher Low (for BUY) or Lower High (for SELL) before entry.'
            )
          : tr(
              'Jadwal rilis telah lewat namun angka Actual sedang disinkronkan. Tahan entry hingga selisih Actual vs Forecast terkonfirmasi.',
              'Release time has passed while Actual figures are syncing. Hold entry until Actual vs Forecast deviation is confirmed.'
            )
        : stripBiasRepetition(
            isEn
              ? syncedExecutionTactic.t5ExecutionTacticEn
              : syncedExecutionTactic.t5ExecutionTacticId
          ),
      tone: 'normal',
    },
    {
      title: tr('2. Mitigasi Whipsaw & Likuiditas', '2. Whipsaw & Liquidity Mitigation'),
      body: executionPoint2Body,
      tone: isTwoWayWarningActive ? 'warning' : 'normal',
    },
    {
      title: tr('3. Eksekusi & Manajemen Risiko', '3. Execution & Risk Management'),
      body:
        executionPoint3Steps.join(' ') ||
        tr(
          'Batasi risiko maksimal 0.5%–1.0% ekuitas per transaksi dan tempatkan Stop Loss di luar ekor spike M5.',
          'Cap risk at 0.5%–1.0% equity per trade and place Stop Loss beyond the M5 spike wick.'
        ),
      tone: 'normal',
    },
  ];

  const conciseThesisPoints: Array<{ title: string; body: string }> = [
    {
      title: tr('1. Tesis Lintas Aset', '1. Cross-Asset Thesis'),
      body: stripBiasRepetition(
        (isEn
          ? activeMatrix.institutionalDeskThesisEn || activeMatrix.finalTakeEn
          : activeMatrix.institutionalDeskThesisId || activeMatrix.finalTakeId) || ''
      ),
    },
    {
      title: tr('2. Kesimpulan Fundamental Utama', '2. Core Fundamental Driver'),
      body: stripBiasRepetition((isEn ? activeMatrix.finalTakeEn : activeMatrix.finalTakeId) || ''),
    },
    {
      title: tr('3. Keseimbangan 3 Pilar FOMC', '3. 3-Pillar FOMC Balance'),
      body: activeMatrix.fomcPillarRecap
        ? `${tr('Inflasi', 'Inflation')}: ${activeMatrix.fomcPillarRecap.inflationPillarBias} · ${tr(
            'Tenaga Kerja',
            'Labor'
          )}: ${activeMatrix.fomcPillarRecap.laborPillarBias} · ${tr('Pertumbuhan', 'Growth')}: ${
            activeMatrix.fomcPillarRecap.growthPillarBias
          }. ${
            isEn
              ? activeMatrix.fomcPillarRecap.inflationPillarSummaryEn
              : activeMatrix.fomcPillarRecap.inflationPillarSummaryId
          }`
        : isEn
        ? dualHorizon.sessionPrimaryReasonEn
        : dualHorizon.sessionPrimaryReasonId,
    },
  ];

  const toggleExpandedEvent = (evId: string) => {
    setExpandedCalendarEventIds((prev) => ({ ...prev, [evId]: !prev[evId] }));
  };

  return (
    <div
      data-testid="macro-news-view"
      className="space-y-6 pb-10 text-[#0F172A] dark:text-[#F2F4F7] font-sans transition-colors duration-150"
    >
      {/* SECTION 01 — CLEAN 3-ZONE HEADER, QUIET WIRE STRIP & UNDERLINE TABS */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#F2F4F7]">
                {tr('Trade News · XAU/USD', 'Trade News · XAU/USD')}
              </h1>
              <span
                data-testid="macro-market-hours-badge"
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  confluenceData.isMarketOpen
                    ? 'text-[#059669] dark:text-[#00A878]'
                    : 'text-[#D97706] dark:text-[#F59E0B]'
                }`}
              >
                {confluenceData.isMarketOpen ? tr('LIVE', 'LIVE') : tr('AKHIR PEKAN', 'WEEKEND')}
              </span>
            </div>

            <div
              data-testid="macro-compact-top-status-card"
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]"
            >
              <span
                data-testid="macro-projection-status-badge"
                className={`font-sans font-semibold ${
                  isSelectedPrimaryReleased
                    ? 'text-[#0F172A] dark:text-[#F2F4F7]'
                    : 'text-[#E11D48] dark:text-[#E05260]'
                }`}
              >
                {isSelectedPrimaryReleased
                  ? clusterHasAnyActual
                    ? 'Post-News'
                    : tr('Menunggu Actual', 'Pending Actual')
                  : lockInfo.isLockedT5M
                  ? 'T-5M Lock'
                  : 'Pre-News'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isOfflineMode
                  ? tr('Offline Cache', 'Offline Cache')
                  : isInAdaptiveFastWindow
                  ? tr('Sync 60d', 'Sync 60s')
                  : tr('Sync 5m', 'Sync 5m')}{' '}
                ({formatLiveUpdateClockWib(effectiveRssHealth.updatedAt || snapshot.analyzedAt, isEn ? 'en' : 'id')})
              </span>
              <span aria-hidden="true">·</span>
              <span
                data-testid="macro-rss-feed-health-badge"
                title={effectiveRssHealth.sources
                  .map((s) => `${s.name}: ${s.active ? `Aktif (${s.itemCount})` : 'Off'}`)
                  .join(' · ')}
              >
                {effectiveRssHealth.activeCount}/{effectiveRssHealth.totalCount} RSS
              </span>
              <span aria-hidden="true">·</span>
              <span data-testid="macro-market-sentiment-bar">
                Wire <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">{wireBreadth.bullish}B</strong>/
                <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">{wireBreadth.bearish}S</strong>/
                {wireBreadth.neutral}N
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="news-offline-mode-toggle"
              onClick={handleToggleOfflineMode}
              title={
                isOfflineMode
                  ? tr('Mode Offline aktif. Klik untuk kembali Online.', 'Offline Mode active. Click to go Online.')
                  : tr('Aktifkan Mode Offline untuk hemat kuota Gemini News.', 'Enable Offline Mode to save Gemini quota.')
              }
              className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
                isOfflineMode
                  ? 'bg-[#D97706]/10 dark:bg-[#F59E0B]/15 border-[#D97706]/35 dark:border-[#F59E0B]/35 text-[#B45309] dark:text-[#F59E0B]'
                  : 'bg-white dark:bg-[#101318] border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-[#0F172A] dark:text-[#F2F4F7]'
              }`}
            >
              {isOfflineMode ? (
                <WifiOff className="w-3.5 h-3.5 stroke-[2]" />
              ) : (
                <Wifi className="w-3.5 h-3.5 stroke-[1.75] text-[#059669] dark:text-[#00A878]" />
              )}
              <span className="hidden sm:inline">{isOfflineMode ? tr('Offline', 'Offline') : tr('Online', 'Online')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPlaybookGuide(true)}
              title={tr('Playbook Pre-News & Prinsip Makro', 'Pre-News & Macro Principles Playbook')}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-xs font-semibold text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
            >
              <Info className="w-3.5 h-3.5 stroke-[1.75]" />
              <span className="hidden sm:inline">{tr('Playbook', 'Playbook')}</span>
            </button>

            <button
              type="button"
              onClick={() => void runLiveAnalysis(true, snapshot, selectedEventId || undefined)}
              disabled={isRefreshing || isOfflineMode}
              className="h-9 inline-flex items-center justify-center gap-1.5 px-4 rounded-lg bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] hover:opacity-90 text-xs font-semibold transition-opacity disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
            >
              <RefreshCw className={`w-3.5 h-3.5 stroke-[2] ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>
                {isOfflineMode
                  ? tr('Dijeda', 'Paused')
                  : isRefreshing
                  ? refreshStepMessage || tr('Sync...', 'Syncing...')
                  : tr('Analisis Live', 'Live Sync')}
              </span>
            </button>
          </div>
        </div>

        {/* 1-Line Wire Bar */}
        <div
          data-testid="macro-supporting-context-section"
          className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-[#FAFAFA] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs"
        >
          {topBreaking ? (
            <p className="min-w-0 flex-1 truncate text-[#526071] dark:text-[#929BA9]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F2F4F7] mr-2">
                {topBreaking.source}
              </span>
              <span>{topBreaking.title}</span>
            </p>
          ) : (
            <span className="text-xs text-[#526071] dark:text-[#929BA9] truncate">
              {tr('Multi-RSS Wire: FinancialJuice · CNBC · MarketWatch · FXStreet', 'Multi-RSS Wire: FinancialJuice · CNBC · MarketWatch · FXStreet')}
            </span>
          )}

          <button
            type="button"
            onClick={() => setActiveNewsTab('NEWS_SPEECH')}
            className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {tr('Arsip Berita', 'Wire Feed')} ({monthlyBreakingItems.length}) →
          </button>
        </div>

        {!isLiveCalendar && (
          <div className="py-2 px-3.5 rounded-lg bg-[#FAFAFA] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#526071] dark:text-[#929BA9]">
            {tr(
              'Koneksi Kalender Live Gagal — Tekan Analisis Live untuk menyegarkan.',
              'Live Calendar Connection Failed — Tap Live Sync to refresh.'
            )}
          </div>
        )}

        {supabaseFeedback && (
          <div
            data-testid="macro-supabase-feedback-banner"
            className="flex items-center justify-between gap-3 py-2 px-3.5 rounded-lg bg-[#FAFAFA] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#526071] dark:text-[#929BA9]"
          >
            <span className="leading-snug">{supabaseFeedback.message}</span>
            <button
              type="button"
              onClick={() => setSupabaseFeedback(null)}
              className="h-7 px-2.5 rounded-md bg-white dark:bg-[#161A22] border border-[#E4E4E7] dark:border-[#20252D] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] shrink-0 cursor-pointer"
            >
              {tr('Tutup', 'Dismiss')}
            </button>
          </div>
        )}

        {/* Underline 3-View Switcher (Clean Typographic Nav) */}
        <nav
          aria-label={tr('Menu 3 Tampilan Trade News', '3 Trade News Views Menu')}
          data-testid="macro-three-view-tabs"
          className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-[#E4E4E7] dark:border-[#20252D]"
        >
          {(
            [
              {
                id: 'PRE_NEWS' as const,
                titleId: '1. Pra-News',
                titleEn: '1. Pre-News',
                badge:
                  threeSystemState?.system1PreNews.phase === 'OFF_RELEASED'
                    ? 'OFF'
                    : threeSystemState?.system1PreNews.phase === 'T5M_LOCKED'
                    ? 'T-5M'
                    : tr('AKTIF', 'ACTIVE'),
              },
              {
                id: 'POST_NEWS' as const,
                titleId: '2. Post-News',
                titleEn: '2. Post-News',
                badge:
                  threeSystemState?.system2PostNews.status === 'ACTIVE_2H'
                    ? '2J'
                    : threeSystemState?.system2PostNews.status === 'PENDING_ACTUAL'
                    ? 'SYNC'
                    : `${postNewsActualEvents.length}`,
              },
              {
                id: 'NEWS_SPEECH' as const,
                titleId: '3. Berita & Speech',
                titleEn: '3. News & Speech',
                badge: `${monthlyBreakingItems.length}`,
              },
            ] as const
          ).map((tab) => {
            const isTabActive = activeNewsTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`macro-view-tab-${tab.id.toLowerCase()}`}
                onClick={() => setActiveNewsTab(tab.id)}
                className={`pb-2.5 border-b-2 -mb-px text-xs sm:text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none ${
                  isTabActive
                    ? 'border-[#0F172A] dark:border-white text-[#0F172A] dark:text-[#F2F4F7]'
                    : 'border-transparent text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                }`}
              >
                <span>{tr(tab.titleId, tab.titleEn)}</span>
                <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                  {tab.badge}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* =====================================================================
          VIEW 1: PRA-NEWS (FROZEN / OFF ONCE RELEASE ARRIVES)
          ===================================================================== */}
      {activeNewsTab === 'PRE_NEWS' && (() => {
        const preSys = threeSystemState?.system1PreNews;
        const isPreOff = preSys?.phase === 'OFF_RELEASED';
        const isPreLockedOrOff = preSys?.phase === 'OFF_RELEASED' || preSys?.phase === 'T5M_LOCKED';
        const preBuyProb = isPreLockedOrOff && preSys ? preSys.buyProbability : activeMatrix.buyProbability;
        const preMixProb = isPreLockedOrOff && preSys ? preSys.mixedProbability : activeMatrix.mixedProbability;
        const preSellProb = isPreLockedOrOff && preSys ? preSys.sellProbability : activeMatrix.sellProbability;
        const preDomBias = isPreLockedOrOff && preSys ? preSys.dominantBias : activeMatrix.dominantBias;
        const preDomProb =
          preDomBias === 'BUY' ? preBuyProb : preDomBias === 'SELL' ? preSellProb : preMixProb;
        const preDomColorClass =
          preDomBias === 'BUY'
            ? 'text-[#059669] dark:text-[#00A878]'
            : preDomBias === 'SELL'
            ? 'text-[#E11D48] dark:text-[#E05260]'
            : 'text-[#0F172A] dark:text-[#F2F4F7]';
        const preReasonsList = (() => {
          const stored = isPreLockedOrOff
            ? isEn
              ? preSys?.reasonsEn
              : preSys?.reasonsId
            : isEn
            ? activeMatrix.biasSummaryReasonsEn
            : activeMatrix.biasSummaryReasonsId;
          if (stored && stored.length > 0) return stored.slice(0, 3);

          const pool =
            preDomBias === 'BUY'
              ? activeMatrix.buyArguments
              : preDomBias === 'SELL'
              ? activeMatrix.sellArguments
              : [...activeMatrix.buyArguments.slice(0, 1), ...activeMatrix.sellArguments.slice(0, 1)];
          const extracted = pool
            .filter((a) => !a.tag.startsWith('SKENARIO KONTRA'))
            .slice(0, 3)
            .map((a) => (isEn ? a.textEn : a.textId));
          if (extracted.length > 0) return extracted;

          const fallbackThesis = isEn
            ? preSys?.thesisEn || activeMatrix.finalTakeEn
            : preSys?.thesisId || activeMatrix.finalTakeId;
          return fallbackThesis ? [stripBiasRepetition(fallbackThesis)] : [];
        })();

        return (
          <>
            {/* LAYER 1: HERO DECISION CARD */}
            <section
              aria-label={tr('Pra-News Bias Dominan', 'Pre-News Dominant Bias')}
              data-testid="macro-tab-view-pre-news"
              className="space-y-5"
            >
              {isPreOff && preSys && (
                <div
                  data-testid="macro-pre-news-off-banner"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#FAFAFA] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F2F4F7] block">
                      {tr('PRA-NEWS OFF · PERSENTASE TERKUNCI SEBELUM RILIS', 'PRE-NEWS OFF · LOCKED AT PRE-RELEASE')}
                    </span>
                    <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                      {tr(
                        'Berita sudah rilis — Pra-News dibekukan agar tidak tercampur data Actual. Lihat hasil evaluasi di Post-News.',
                        'Release has occurred — Pre-News stays frozen. View post-release evaluation in Post-News.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveNewsTab('POST_NEWS')}
                    className="h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    {tr('Buka 2. Post-News →', 'Open 2. Post-News →')}
                  </button>
                </div>
              )}

              <div className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-4 sm:p-6 space-y-5">
                {/* Card Header: Unboxed Target Metadata + Full-Width Horizontal Justified Release Strip */}
                <div className="pb-4 border-b border-[#E4E4E7] dark:border-[#20252D] space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                      <span>
                        {isPreOff
                          ? tr('PRA-NEWS TERKUNCI', 'PRE-NEWS FROZEN')
                          : preSys?.phase === 'T5M_LOCKED'
                          ? tr('LOCK T-5M', 'T-5M LOCK')
                          : tr('TARGET PRA-NEWS AKTIF', 'ACTIVE PRE-NEWS TARGET')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        data-testid="macro-top-movement-status-badge"
                        className="font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7]"
                      >
                        {isEn ? dualHorizon.movementBadgeEn : dualHorizon.movementBadgeId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-numbers tabular-nums normal-case tracking-normal font-medium">
                        {formatTimestampWib(primaryEv.date, isEn ? 'en' : 'id')}
                      </span>
                      {simultaneousCount > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="normal-case tracking-normal font-medium">
                            {tr(`${simultaneousCount} Rilis Bersamaan`, `${simultaneousCount} Simultaneous Releases`)}
                          </span>
                        </>
                      )}
                      {dualHorizon.isPricedIn && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-testid="macro-priced-in-badge"
                            className="font-mono-numbers tabular-nums text-[#D97706] dark:text-[#F59E0B]"
                          >
                            PRICED-IN 6H ({dualHorizon.move6hUsd >= 0 ? '+' : ''}${dualHorizon.move6hUsd.toFixed(1)})
                          </span>
                        </>
                      )}
                      {dualHorizon.hasSpeechEvent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span data-testid="macro-speech-event-badge">SPEECH / FOMC WINDOW</span>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowTargetSelector(true)}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                    >
                      <span>
                        {tr('Ganti Target (14H)', 'Target Release (14D)')} · {allEventGroups.length}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 stroke-[2] text-[#526071] dark:text-[#929BA9]" />
                    </button>
                  </div>

                  {simultaneousCount > 1 ? (
                    <div>
                      <h2 className="sr-only">{activeClusterTitles}</h2>
                      <div
                        data-testid="macro-cluster-events-strip"
                        className={`grid grid-cols-1 divide-y divide-[#E4E4E7] dark:divide-[#20252D] ${
                          simultaneousCount === 2
                            ? 'md:grid-cols-2 md:divide-y-0 md:divide-x'
                            : simultaneousCount === 3
                            ? 'md:grid-cols-3 md:divide-y-0 md:divide-x'
                            : 'lg:grid-cols-4 lg:divide-y-0 lg:divide-x'
                        }`}
                      >
                        {clusterEvents.map((ev, idx) => {
                          const hasEvAct =
                            isSelectedPrimaryReleased &&
                            Boolean(ev.actual && ev.actual.trim() && ev.actual.trim() !== '-');
                          const biasText =
                            ev.eventBiasForGold === 'BUY'
                              ? 'Pro BUY'
                              : ev.eventBiasForGold === 'SELL'
                              ? 'Pro SELL'
                              : tr('Netral', 'Neutral');
                          const biasClass =
                            ev.eventBiasForGold === 'BUY'
                              ? 'text-[#059669] dark:text-[#00A878]'
                              : ev.eventBiasForGold === 'SELL'
                              ? 'text-[#E11D48] dark:text-[#E05260]'
                              : 'text-[#526071] dark:text-[#929BA9]';
                          const colPaddingClass =
                            simultaneousCount >= 4
                              ? 'py-2.5 first:pt-0 last:pb-0 lg:py-0.5 lg:px-4 lg:first:pl-0 lg:last:pr-0'
                              : 'py-2.5 first:pt-0 last:pb-0 md:py-0.5 md:px-4 md:first:pl-0 md:last:pr-0';

                          return (
                            <div
                              key={ev.id || `${ev.title}-${idx}`}
                              className={`${colPaddingClass} flex flex-col justify-between gap-1 min-w-0`}
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-sm sm:text-[15px] font-bold text-[#0F172A] dark:text-[#F2F4F7] leading-snug">
                                  {ev.title}
                                </span>
                                <span
                                  className={`text-[11px] font-semibold font-mono-numbers tabular-nums whitespace-nowrap shrink-0 ${biasClass}`}
                                >
                                  {biasText}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                                <span className="font-sans truncate">
                                  {pillarBadgeLabel(ev.pillar)}
                                </span>
                                <span className="whitespace-nowrap shrink-0">
                                  {hasEvAct ? (
                                    <>
                                      Act{' '}
                                      <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                        {ev.actual}
                                      </strong>
                                      {' · Fcst '}
                                      <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                        {ev.forecast || '—'}
                                      </strong>
                                    </>
                                  ) : (
                                    <>
                                      Fcst{' '}
                                      <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                        {ev.forecast || '—'}
                                      </strong>
                                      {' · Prev '}
                                      <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                        {ev.previous || '—'}
                                      </strong>
                                    </>
                                  )}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                      <h2 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-[#F2F4F7] leading-snug">
                        {primaryEv.title}
                      </h2>
                      <p className="text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums shrink-0">
                        <span className="font-sans">{pillarBadgeLabel(primaryEv.pillar)}</span>
                        {' · Fcst '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {preSys?.forecast || primaryEv.forecast || '—'}
                        </strong>
                        {' · Prev '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {preSys?.previous || primaryEv.previous || '—'}
                        </strong>
                      </p>
                    </div>
                  )}
                </div>

                {/* Unambiguous Action Cue for High-Stress Pre-Release Focus */}
                {(() => {
                  const isHighStressZone =
                    !isPreOff &&
                    (releaseTimerPhase === 'PHASE_2_SPIKE_ZONE' ||
                      releaseTimerPhase === 'PHASE_3_SWEEP' ||
                      lockInfo.isLockedT5M);
                  const cueToneClass = isPreOff
                    ? 'border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13]'
                    : isHighStressZone
                    ? 'border-[#D97706]/45 dark:border-[#F59E0B]/45 bg-[#FFFBEB]/60 dark:bg-[#1F160A]/50'
                    : 'border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13]';
                  const cueLabel = isPreOff
                    ? tr('AKSI SEKARANG · CEK TAB 2. POST-NEWS', 'CURRENT ACTION · OPEN 2. POST-NEWS')
                    : releaseTimerPhase === 'PHASE_3_SWEEP'
                    ? tr('AKSI SEKARANG · TUNGGU SWEEP 0–3 MENIT SELESAI', 'CURRENT ACTION · WAIT FOR 0–3M SWEEP TO FINISH')
                    : isHighStressZone
                    ? tr('AKSI SEKARANG · TAHAN ENTRY (JANGAN KLIK DI 00:00)', 'CURRENT ACTION · HOLD ENTRY (NO 00:00 CLICK)')
                    : preDomBias === 'MIXED'
                    ? tr('AKSI SEKARANG · SIAGA DUA ARAH (TUNGGU ANGKA ACTUAL)', 'CURRENT ACTION · WAIT FOR ACTUAL RELEASE')
                    : tr(`AKSI SEKARANG · SIAPKAN ${preDomBias} PASCA-SPIKE`, `CURRENT ACTION · PREPARE POST-SPIKE ${preDomBias}`);
                  const cueText = isPreOff
                    ? tr(
                        'Target ini sudah melewati jam rilis sehingga bias Pra-News dikunci sebagai arsip pembanding. Pindahkan fokus ke tab 2. Post-News untuk membaca hasil Actual.',
                        'This release has passed, so Pre-News remains locked as a baseline. Switch to 2. Post-News to verify Actual impact.'
                      )
                    : isHighStressZone
                    ? tr(
                        `Anda sedang berada di jendela rilis kritis (${releaseTimerPhase === 'PHASE_3_SWEEP' ? '0–3 menit pasca-rilis' : 'mendekati detik 00:00'}). Hindari klik instan saat spread melebar; tunggu ekor likuiditas pertama terbentuk lalu konfirmasi struktur M1/M5.`,
                        `You are inside the critical release window (${releaseTimerPhase === 'PHASE_3_SWEEP' ? '0–3m post-release' : 'approaching 00:00'}). Avoid instant clicks while spreads widen; wait for the initial liquidity wick and confirm M1/M5 structure.`
                      )
                    : preDomBias === 'MIXED'
                    ? tr(
                        'Sinyal sebelum rilis terbagi antara data kalender dan kondisi pasar berjalan. Jangan memaksakan posisi dini — tunggu angka Actual rilis dan lihat konfirmasi arah di tab Post-News.',
                        'Pre-release signals are split between scheduled consensus and prevailing market drivers. Avoid forcing an early position — wait for the Actual print and confirmation.'
                      )
                    : tr(
                        `Kecenderungan pra-rilis mengarah ke ${preDomBias} (${preDomProb}%), namun tetap terapkan disiplin Anti-Sweep: biarkan volatilitas awal detik ke-0 menyapu likuiditas sebelum entry mengikuti struktur.`,
                        `Pre-release bias favors ${preDomBias} (${preDomProb}%), but keep Anti-Sweep discipline: allow initial release volatility to clear nearby liquidity before entering on structure confirmation.`
                      );
                  return (
                    <div
                      data-testid="macro-pre-news-action-cue"
                      className={`rounded-lg border px-4 py-3 space-y-1 ${cueToneClass}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-bold uppercase tracking-[0.07em] ${
                            isHighStressZone
                              ? 'text-[#B45309] dark:text-[#F59E0B]'
                              : 'text-[#0F172A] dark:text-[#F2F4F7]'
                          }`}
                        >
                          {cueLabel}
                        </span>
                        {!isPreOff && preDomBias !== 'MIXED' && (
                          <span className={`text-[11px] font-bold font-mono-numbers tabular-nums ${preDomColorClass}`}>
                            {preDomBias} {preDomProb}%
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {cueText}
                      </p>
                    </div>
                  );
                })()}

                {/* Hero Body: 2-Column Decision Split (Left: Bias & Drivers, Right: Countdown & Verdict) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left: Dominant Bias + Bar + Key Drivers + Anti-Sweep */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span
                          data-testid="macro-pre-news-dominant-bias"
                          className={`text-3xl sm:text-4xl font-bold tracking-tight font-mono-numbers tabular-nums ${preDomColorClass}`}
                        >
                          {preDomBias} {preDomProb}%
                        </span>

                        {!isPreOff && activeMatrix.dynamicPivotTriggered && (
                          <span
                            className={`text-xs font-bold uppercase tracking-wider ${
                              preDomBias === 'BUY'
                                ? 'text-[#059669] dark:text-[#00A878]'
                                : 'text-[#E11D48] dark:text-[#E05260]'
                            }`}
                          >
                            · {tr('PERUBAHAN ARAH', 'DIRECTIONAL SHIFT')}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5 max-w-lg">
                        <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#F4F4F5] dark:bg-[#161A22]">
                          <div
                            style={{ width: `${preBuyProb}%` }}
                            className="bg-[#059669] dark:bg-[#00A878] transition-all duration-200"
                          />
                          <div
                            style={{ width: `${preMixProb}%` }}
                            className="bg-[#D4D4D8] dark:bg-[#3A4250] transition-all duration-200"
                          />
                          <div
                            style={{ width: `${preSellProb}%` }}
                            className="bg-[#E11D48] dark:bg-[#E05260] transition-all duration-200"
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] font-mono-numbers tabular-nums">
                          <span className="font-semibold text-[#059669] dark:text-[#00A878]">
                            BUY {preBuyProb}%
                          </span>
                          <span className="font-medium text-[#526071] dark:text-[#929BA9]">
                            MIXED {preMixProb}%
                          </span>
                          <span className="font-semibold text-[#E11D48] dark:text-[#E05260]">
                            SELL {preSellProb}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div
                      data-testid="macro-bias-expectation-microcopy"
                      className="rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] p-3.5 space-y-2"
                    >
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9] block">
                        {tr(`Alasan Utama (${preDomBias})`, `Key Drivers (${preDomBias})`)}
                      </span>
                      {(() => {
                        const cBuy = clusterEvents.filter((e) => e.eventBiasForGold === 'BUY').length;
                        const cSell = clusterEvents.filter((e) => e.eventBiasForGold === 'SELL').length;
                        const cMix = clusterEvents.filter((e) => e.eventBiasForGold === 'MIXED').length;
                        if (cBuy === 0 && cSell === 0) return null;
                        const calendarLean =
                          cBuy > cSell ? 'BUY' : cSell > cBuy ? 'SELL' : 'MIXED';
                        const isDivergent =
                          calendarLean !== 'MIXED' &&
                          preDomBias !== 'MIXED' &&
                          calendarLean !== preDomBias;
                        return (
                          <p className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                            {tr('Konsensus Data Rilis', 'Release Data Consensus')}:{' '}
                            <strong className="font-sans font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                              {cBuy}B / {cSell}S{cMix > 0 ? ` / ${cMix}N` : ''} ({calendarLean === 'BUY' ? 'Pro BUY' : calendarLean === 'SELL' ? 'Pro SELL' : 'Mixed'})
                            </strong>
                            {isDivergent
                              ? ` · ${tr(
                                  'Bias Sesi ikut memperhitungkan posisi DXY, US Yield, Indikator Pendahulu, dan sikap Fed',
                                  'Session Bias also weighs DXY, US Yields, Leading Chain, and Fed stance'
                                )}`
                              : ` · ${tr('Searah dengan Bias Sesi', 'Aligned with Session Bias')}`}
                          </p>
                        );
                      })()}
                      {preReasonsList.length > 0 ? (
                        <ul className="space-y-1.5 text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed">
                          {preReasonsList.map((reason, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span
                                className="font-mono-numbers tabular-nums text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] shrink-0 pt-0.5"
                                aria-hidden="true"
                              >
                                {idx + 1}.
                              </span>
                              <span className="flex-1 text-editorial-justify">{reason}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                          {tr(
                            'Probabilitas Pra-News dihitung dari konsensus Forecast vs Previous & konteks lintas aset sebelum rilis.',
                            'Pre-News probabilities derive from Forecast vs Previous consensus & pre-release cross-asset context.'
                          )}
                        </p>
                      )}
                    </div>

                    {!isPreOff && antiSweepReasons.length > 0 ? (
                      <div
                        data-testid="macro-anti-sweep-alert"
                        className="rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#D97706]/35 dark:border-[#F59E0B]/35 px-3.5 py-2.5 space-y-2"
                      >
                        <button
                          type="button"
                          onClick={() => setShowAntiSweepDetails((prev) => !prev)}
                          className="w-full flex items-center justify-between gap-2 text-left text-xs font-semibold text-[#B45309] dark:text-[#F59E0B] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {tr(
                                `Protokol Anti-Sweep: Tahan Instant ${antiSweepVerb} di Detik ke-0 (${antiSweepReasons.length})`,
                                `Anti-Sweep Protocol: Hold Instant ${antiSweepVerb} at T-0 (${antiSweepReasons.length})`
                              )}
                            </span>
                          </span>
                          {showAntiSweepDetails ? (
                            <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>

                        {!showAntiSweepDetails && (
                          <p className="pt-1.5 border-t border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                            {antiSweepReasons[0]}
                          </p>
                        )}

                        {showAntiSweepDetails && (
                          <ul className="pt-2 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-1.5 text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed">
                            {antiSweepReasons.map((reason, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span
                                  className="font-mono-numbers tabular-nums text-[11px] font-semibold shrink-0 text-[#D97706] dark:text-[#F59E0B] pt-0.5"
                                  aria-hidden="true"
                                >
                                  {idx + 1}.
                                </span>
                                <span className="flex-1 text-editorial-justify">{reason}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                      !isPreOff &&
                      activeMatrix.preNewsFlow &&
                      (activeMatrix.preNewsFlow.fomcBlackoutActive ||
                        activeMatrix.preNewsFlow.consensusTightness === 'TIGHT' ||
                        (activeMatrix.preNewsFlow.goldPositioning?.isAvailable &&
                          activeMatrix.preNewsFlow.goldPositioning.state !== 'NEUTRAL')) && (
                        <p
                          data-testid="macro-prenews-meta-line"
                          className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify"
                        >
                          {[
                            activeMatrix.preNewsFlow.fomcBlackoutActive
                              ? tr('FOMC Blackout Aktif', 'FOMC Blackout Active')
                              : null,
                            activeMatrix.preNewsFlow.consensusTightness === 'TIGHT'
                              ? tr('Konsensus Ketat (Rawan Whipsaw)', 'Tight Consensus (Whipsaw Risk)')
                              : null,
                            activeMatrix.preNewsFlow.goldPositioning?.isAvailable &&
                            activeMatrix.preNewsFlow.goldPositioning.state === 'CROWDED_HIGH'
                              ? `GC=F 3D Crowded Long (+${activeMatrix.preNewsFlow.goldPositioning.change3dPercent.toFixed(2)}%)`
                              : activeMatrix.preNewsFlow.goldPositioning?.isAvailable &&
                                activeMatrix.preNewsFlow.goldPositioning.state === 'OVERSOLD_LOW'
                              ? `GC=F 3D Oversold (${activeMatrix.preNewsFlow.goldPositioning.change3dPercent.toFixed(2)}%)`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )
                    )}
                  </div>

                  {/* Right: Release Phase Countdown + Concise Dual-Horizon Verdict */}
                  <div className="lg:col-span-5 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[#E4E4E7] dark:border-[#20252D] lg:pl-6 flex flex-col justify-between gap-4">
                    <div data-testid="macro-release-phase-timer" className="space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] block text-[#526071] dark:text-[#929BA9]">
                        {releaseTimerPhase === 'PHASE_2_SPIKE_ZONE'
                          ? tr('ZONA RAWAN SPIKE · TAHAN ENTRY', 'SPIKE RISK ZONE · HOLD ENTRY')
                          : releaseTimerPhase === 'PHASE_3_SWEEP'
                          ? tr('FASE LIQUIDITY SWEEP (0–3 MENIT)', 'LIQUIDITY SWEEP PHASE (0–3 MIN)')
                          : releaseTimerPhase === 'PHASE_4_CONFIRM'
                          ? tr('FASE KONFIRMASI PASCA-SPIKE', 'POST-SPIKE CONFIRMATION')
                          : tr('HITUNG MUNDUR RILIS', 'RELEASE COUNTDOWN')}
                      </span>

                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span
                          className={`text-2xl sm:text-3xl font-bold font-mono-numbers tabular-nums ${
                            isSelectedPrimaryReleased
                              ? 'text-[#0F172A] dark:text-[#F2F4F7]'
                              : 'text-[#E11D48] dark:text-[#E05260]'
                          }`}
                        >
                          {releaseTimerDisplayValue}
                        </span>
                        {lockInfo.isLockedT5M && !isSelectedPrimaryReleased && (
                          <span className="text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                            {tr('T-5M Lock', 'T-5M Lock')}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {releaseTimerPhase === 'PHASE_2_SPIKE_ZONE'
                          ? tr(
                              'Hindari pending order terlalu dekat harga berjalan karena spread melebar menjelang rilis.',
                              'Avoid close pending orders as spreads widen ahead of release.'
                            )
                          : releaseTimerPhase === 'PHASE_3_SWEEP'
                          ? tr(
                              'Tunggu spike selesai menyapu likuiditas high/low awal sebelum mengambil keputusan entry.',
                              'Wait for the initial spike sweep to complete before executing.'
                            )
                          : releaseTimerPhase === 'PHASE_4_CONFIRM'
                          ? activeMatrix.dominantBias === 'SELL'
                            ? tr('Validasi struktur Lower High di bawah puncak spike sebelum SELL.', 'Validate Lower High structure below spike peak before SELL.')
                            : activeMatrix.dominantBias === 'BUY'
                            ? tr('Validasi struktur Higher Low di atas dasar spike sebelum BUY.', 'Validate Higher Low structure above spike low before BUY.')
                            : tr('Validasi struktur M1/M5 setelah ekor spike selesai terbentuk.', 'Validate M1/M5 structure after spike wick completes.')
                          : tr('Pantau spread dan area likuiditas sebelum memasuki jendela T-5M.', 'Monitor spreads and liquidity pools ahead of the T-5M window.')}
                      </p>
                    </div>

                    {/* Concise Dual-Horizon Summary */}
                    <div
                      data-testid="macro-dual-horizon-box"
                      className="pt-3 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
                          {tr('2 HORIZON EKSEKUSI', 'DUAL-HORIZON VERDICT')}
                        </span>
                        {!isSelectedPrimaryReleased ? (
                          <span
                            data-testid="macro-prerelease-live-badge"
                            className="text-[10px] font-semibold uppercase tracking-wider text-[#059669] dark:text-[#00A878]"
                          >
                            {lockInfo.isLockedT5M ? 'T-5M LOCK' : 'REAL-TIME'}
                          </span>
                        ) : activeFrozenPreRelease ? (
                          <span
                            data-testid="macro-prerelease-frozen-badge"
                            className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7]"
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>
                              {tr('DIKUNCI', 'FROZEN')} · {formatLiveUpdateClockWib(activeFrozenPreRelease.capturedAtIso)}
                            </span>
                          </span>
                        ) : isCheckingRemotePreRelease ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#526071] dark:text-[#929BA9]">
                            <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                            <span>{tr('MEMERIKSA...', 'CHECKING...')}</span>
                          </span>
                        ) : (
                          <span
                            data-testid="macro-prerelease-unrecorded-badge"
                            className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#B45309] dark:text-[#F59E0B]"
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>{tr('TIDAK TEREKAM', 'UNRECORDED')}</span>
                          </span>
                        )}
                      </div>

                      {manualAmdOverride !== 'AUTO' && manualAmdOptionMeta ? (
                        <span
                          data-testid="macro-synced-amd-override-badge"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7]"
                        >
                          <Lock className="w-3 h-3" />
                          <span>
                            AMD Manual: {isEn ? manualAmdOptionMeta.labelEn : manualAmdOptionMeta.labelId}
                          </span>
                        </span>
                      ) : hasConfluenceCandles && amdState ? (
                        <span
                          data-testid="macro-auto-amd-status-badge"
                          className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] block"
                        >
                          AMD: {amdState.phase} · {amdState.gatekeeperStatus}
                        </span>
                      ) : null}

                      {isPreReleaseUnrecorded ? (
                        <p
                          data-testid="macro-prerelease-unrecorded-notice"
                          className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify"
                        >
                          {tr(
                            'Catatan Pra-Rilis tidak terekam sebelum jam rilis. Gunakan tab Post-News untuk evaluasi Actual atau pilih jadwal mendatang.',
                            'Pre-Release notes were not captured prior to release. Use Post-News for Actual evaluation or pick an upcoming release.'
                          )}
                        </p>
                      ) : (
                        <div className="space-y-3 text-xs">
                          <div
                            data-testid="macro-initial-catalyst-card"
                            className="space-y-1"
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                {tr('Katalis Awal', 'Initial Push')}{' '}
                                <span className="font-normal text-[11px] text-[#526071] dark:text-[#929BA9]">
                                  ({tr('0–15 Menit', '0–15 Min')})
                                </span>
                              </span>
                              <span
                                className={`font-bold font-mono-numbers shrink-0 ${
                                  dualHorizon.initialCatalystBias === 'BUY'
                                    ? 'text-[#059669] dark:text-[#00A878]'
                                    : dualHorizon.initialCatalystBias === 'SELL'
                                    ? 'text-[#E11D48] dark:text-[#E05260]'
                                    : 'text-[#0F172A] dark:text-[#F2F4F7]'
                                }`}
                              >
                                {isEn ? dualHorizon.initialCatalystLabelEn : dualHorizon.initialCatalystLabelId}
                              </span>
                            </div>
                            <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                              {isEn ? dualHorizon.initialCatalystReasonEn : dualHorizon.initialCatalystReasonId}
                            </p>
                          </div>

                          <div
                            data-testid="macro-session-bias-card"
                            className="pt-2.5 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-1"
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                {tr('Bias Utama Sesi', 'Session Bias')}{' '}
                                <span className="font-normal text-[11px] text-[#526071] dark:text-[#929BA9]">
                                  ({tr('Setelah 15+ Menit', '15+ Min Trend')})
                                </span>
                              </span>
                              <span
                                className={`font-bold font-mono-numbers shrink-0 ${
                                  dualHorizon.sessionPrimaryBias === 'BUY'
                                    ? 'text-[#059669] dark:text-[#00A878]'
                                    : dualHorizon.sessionPrimaryBias === 'SELL'
                                    ? 'text-[#E11D48] dark:text-[#E05260]'
                                    : 'text-[#0F172A] dark:text-[#F2F4F7]'
                                }`}
                              >
                                {dualHorizon.sessionPrimaryBias} {dualHorizon.sessionPrimaryProbability}%
                              </span>
                            </div>
                            <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                              {isEn ? dualHorizon.sessionPrimaryReasonEn : dualHorizon.sessionPrimaryReasonId}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* LAYER 2: MARKET VERIFICATION STRIP (INTERMARKET 4-ASSET + CME FEDWATCH) */}
            <section
              aria-label={tr('Verifikasi Lintas Pasar dan CME FedWatch', 'Cross-Asset Verification & CME FedWatch')}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              {/* Left (7 cols): Intermarket 4-Asset Strip */}
              <div className="lg:col-span-7 min-w-0 overflow-hidden rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-4 sm:p-5 flex flex-col justify-between gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr('Intermarket Pulse', 'Intermarket Pulse')}
                  </h2>
                  <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] shrink-0">
                    {tr('Live', 'Live')} ·{' '}
                    {formatLiveUpdateClockWib(
                      lastIntermarketSyncIso || snapshot.intermarketPulse.dxy?.updatedAt || snapshot.analyzedAt
                    )}
                  </span>
                </div>

                <div
                  data-testid="macro-intermarket-grid"
                  className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-lg overflow-hidden"
                >
                  {intermarketList.map((asset) => {
                    const displayLabel =
                      asset.symbol === 'US02Y'
                        ? 'US02Y'
                        : asset.symbol === 'US10Y'
                        ? 'US10Y'
                        : asset.symbol === 'USOIL'
                        ? 'US Oil'
                        : 'DXY';
                    const isAssetAvailable = asset.isAvailable !== false && asset.price > 0;
                    const formattedPrice = !isAssetAvailable
                      ? '—'
                      : asset.symbol === 'US02Y' || asset.symbol === 'US10Y'
                      ? `${asset.price.toFixed(3)}%`
                      : asset.symbol === 'USOIL'
                      ? `$${asset.price.toFixed(2)}`
                      : asset.price.toFixed(3);
                    const isUp = isAssetAvailable && asset.changePercent > 0;
                    const isDown = isAssetAvailable && asset.changePercent < 0;

                    return (
                      <button
                        key={asset.symbol}
                        type="button"
                        data-testid={`intermarket-card-${asset.symbol.toLowerCase()}`}
                        onClick={() => setSelectedIntermarketAsset(asset)}
                        className="min-w-0 w-full text-left p-3 sm:py-3.5 sm:px-3.5 bg-white dark:bg-[#101318] hover:bg-[#FAFAFA] dark:hover:bg-[#161A22] transition-colors flex flex-col justify-between gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                      >
                        <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                          <span className="text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] truncate">
                            {displayLabel}
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 text-[11px] font-semibold font-mono-numbers tabular-nums whitespace-nowrap shrink-0 ${
                              isUp
                                ? 'text-[#059669] dark:text-[#00A878]'
                                : isDown
                                ? 'text-[#E11D48] dark:text-[#E05260]'
                                : 'text-[#526071] dark:text-[#929BA9]'
                            }`}
                          >
                            {isUp ? (
                              <ArrowUpRight className="w-3 h-3 stroke-[2]" />
                            ) : isDown ? (
                              <ArrowDownRight className="w-3 h-3 stroke-[2]" />
                            ) : (
                              <Minus className="w-3 h-3 stroke-[2]" />
                            )}
                            <span>
                              {!isAssetAvailable
                                ? '0.00%'
                                : isUp
                                ? `+${asset.changePercent.toFixed(2)}%`
                                : `${asset.changePercent.toFixed(2)}%`}
                            </span>
                          </span>
                        </div>

                        <div className="text-base sm:text-lg font-bold font-mono-numbers tabular-nums tracking-tight text-[#0F172A] dark:text-[#F2F4F7] truncate">
                          {formattedPrice}
                        </div>

                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <span
                            data-testid={`intermarket-xau-badge-${asset.symbol.toLowerCase()}`}
                            className={`text-[10px] font-semibold uppercase tracking-[0.04em] truncate block ${
                              asset.goldCorrelationEffect === 'BULLISH_GOLD'
                                ? 'text-[#059669] dark:text-[#00A878]'
                                : asset.goldCorrelationEffect === 'BEARISH_GOLD'
                                ? 'text-[#E11D48] dark:text-[#E05260]'
                                : 'text-[#526071] dark:text-[#929BA9]'
                            }`}
                          >
                            {asset.goldCorrelationEffect === 'BULLISH_GOLD'
                              ? 'BULLISH XAU'
                              : asset.goldCorrelationEffect === 'BEARISH_GOLD'
                              ? 'BEARISH XAU'
                              : tr('NETRAL XAU', 'NEUTRAL XAU')}
                          </span>
                          {asset.intradayReversalState && asset.intradayReversalState !== 'NONE' && (
                            <span
                              data-testid={`intermarket-reversal-${asset.symbol.toLowerCase()}`}
                              className="text-[10px] font-semibold font-mono-numbers text-[#526071] dark:text-[#929BA9] truncate shrink-0"
                              title={isEn ? asset.intradayWindowLabelEn : asset.intradayWindowLabelId}
                            >
                              {asset.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE'
                                ? tr('↺ Fade Spike', '↺ Fade Spike')
                                : tr('↺ Rebound', '↺ Rebound')}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {(activeMatrix.preNewsFlow?.yieldCurve ||
                  (snapshot.intermarketPulse.us10y?.isAvailable !== false &&
                    snapshot.intermarketPulse.us10y?.price > 0 &&
                    us02yPulse.isAvailable !== false &&
                    us02yPulse.price > 0) ||
                  snapshot.intermarketPulse.vix?.isAvailable ||
                  snapshot.intermarketPulse.goldPositioning?.isAvailable ||
                  snapshot.intermarketPulse.rbobGasoline?.isAvailable ||
                  snapshot.intermarketPulse.creditSpread?.isAvailable ||
                  snapshot.intermarketPulse.realYieldProxy?.isAvailable ||
                  snapshot.intermarketPulse.fredMacro?.isAvailable) && (
                  <div
                    data-testid="macro-intermarket-context-bar"
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums"
                  >
                    {(() => {
                      const liveSpread =
                        snapshot.intermarketPulse.us10y?.isAvailable !== false &&
                        snapshot.intermarketPulse.us10y?.price > 0 &&
                        us02yPulse.isAvailable !== false &&
                        us02yPulse.price > 0
                          ? Number((snapshot.intermarketPulse.us10y.price - us02yPulse.price).toFixed(3))
                          : activeMatrix.preNewsFlow?.yieldCurve?.spread2s10s ?? null;
                      if (liveSpread === null || !Number.isFinite(liveSpread)) return null;
                      return (
                        <span>
                          2s10s{' '}
                          <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                            {liveSpread >= 0 ? '+' : ''}
                            {liveSpread.toFixed(2)}%
                          </strong>
                        </span>
                      );
                    })()}
                    {snapshot.intermarketPulse.vix?.isAvailable && (
                      <span>
                        VIX{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.vix.price.toFixed(2)}
                        </strong>{' '}
                        ({snapshot.intermarketPulse.vix.changePercent >= 0 ? '+' : ''}
                        {snapshot.intermarketPulse.vix.changePercent.toFixed(2)}%)
                      </span>
                    )}
                    {snapshot.intermarketPulse.goldPositioning?.isAvailable && (
                      <span>
                        GC=F 3D{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.goldPositioning.change3dPercent >= 0 ? '+' : ''}
                          {snapshot.intermarketPulse.goldPositioning.change3dPercent.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.rbobGasoline?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.rbobGasoline.noteEn : snapshot.intermarketPulse.rbobGasoline.noteId}>
                        RBOB 20D{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.rbobGasoline.change20dAvgPct >= 0 ? '+' : ''}
                          {snapshot.intermarketPulse.rbobGasoline.change20dAvgPct.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.creditSpread?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.creditSpread.noteEn : snapshot.intermarketPulse.creditSpread.noteId}>
                        HYG/IEF{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.creditSpread.spreadPct >= 0 ? '+' : ''}
                          {snapshot.intermarketPulse.creditSpread.spreadPct.toFixed(2)}%
                        </strong>
                        {snapshot.intermarketPulse.creditSpread.isWideningStress
                          ? tr(' · Stress', ' · Stress')
                          : ''}
                      </span>
                    )}
                    {snapshot.intermarketPulse.realYieldProxy?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.realYieldProxy.noteEn : snapshot.intermarketPulse.realYieldProxy.noteId}>
                        TIP/IEF{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.realYieldProxy.tipMinusIefPct >= 0 ? '+' : ''}
                          {snapshot.intermarketPulse.realYieldProxy.tipMinusIefPct.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.fredMacro?.realYield10y?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.fredMacro.realYield10y.noteEn : snapshot.intermarketPulse.fredMacro.realYield10y.noteId}>
                        DFII10{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.fredMacro.realYield10y.realYieldPercent.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.fredMacro?.breakeven10y?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.fredMacro.breakeven10y.noteEn : snapshot.intermarketPulse.fredMacro.breakeven10y.noteId}>
                        T10YIE{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.fredMacro.breakeven10y.breakevenPercent.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.fredMacro?.walcl?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.fredMacro.walcl.noteEn : snapshot.intermarketPulse.fredMacro.walcl.noteId}>
                        WALCL{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          ${(snapshot.intermarketPulse.fredMacro.walcl.latestBillions / 1000).toFixed(2)}T ·{' '}
                          {snapshot.intermarketPulse.fredMacro.walcl.regime === 'QE_EXPANSION'
                            ? 'QE'
                            : snapshot.intermarketPulse.fredMacro.walcl.regime === 'QT_RUNOFF'
                            ? 'QT'
                            : 'Ample'}
                        </strong>
                      </span>
                    )}
                    {snapshot.intermarketPulse.fredMacro?.hyOas?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.fredMacro.hyOas.noteEn : snapshot.intermarketPulse.fredMacro.hyOas.noteId}>
                        HY OAS{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {Math.round(snapshot.intermarketPulse.fredMacro.hyOas.oasBps)}bps
                        </strong>
                        {snapshot.intermarketPulse.fredMacro.hyOas.isWideningStress
                          ? tr(' · Stress', ' · Stress')
                          : ''}
                      </span>
                    )}
                    {snapshot.intermarketPulse.fredMacro?.sofr?.isAvailable && (
                      <span title={isEn ? snapshot.intermarketPulse.fredMacro.sofr.noteEn : snapshot.intermarketPulse.fredMacro.sofr.noteId}>
                        SOFR{' '}
                        <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {snapshot.intermarketPulse.fredMacro.sofr.sofrPercent.toFixed(2)}%
                        </strong>
                        {snapshot.intermarketPulse.fredMacro.sofr.isFundingSpike
                          ? tr(' · Spike', ' · Spike')
                          : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Right (5 cols): CME FedWatch Card */}
              <div
                data-testid="macro-cme-fedwatch-card"
                className="lg:col-span-5 min-w-0 overflow-hidden rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-4 sm:p-5 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7]">
                      {tr('CME FedWatch · FOMC', 'CME FedWatch · FOMC')}
                    </h2>
                    <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] truncate">
                      {activeFedWatch.fomcMeetingDate}
                    </p>
                    <p className="text-[10.5px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] truncate">
                      {isEn ? upcomingFomcInfo.decisionWibLabelEn : upcomingFomcInfo.decisionWibLabelId} · US {upcomingFomcInfo.etAbbr}
                    </p>
                  </div>

                  <span
                    data-testid="macro-cme-fedwatch-source"
                    className="text-[11px] text-[#526071] dark:text-[#929BA9] text-right max-w-[55%] truncate shrink-0"
                  >
                    {activeFedWatch.isAvailable
                      ? activeFedWatch.sourceLabel || tr('Live Sync', 'Live Sync')
                      : tr('Belum tersedia', 'Unavailable')}
                  </span>
                </div>

                <div className="grid grid-cols-3 divide-x divide-[#E4E4E7] dark:divide-[#20252D] py-2.5 border-y border-[#E4E4E7] dark:border-[#20252D] font-mono-numbers tabular-nums">
                  <div className="pr-2.5">
                    <span className="text-[11px] font-sans text-[#526071] dark:text-[#929BA9] block">
                      {tr('Rate Hike', 'Hike')}
                    </span>
                    <span className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-[#F2F4F7] mt-0.5 block">
                      {activeFedWatch.isAvailable && activeFedWatch.hikeProbability !== null
                        ? `${activeFedWatch.hikeProbability.toFixed(1)}%`
                        : '—'}
                    </span>
                  </div>

                  <div className="px-2.5">
                    <span className="text-[11px] font-sans text-[#526071] dark:text-[#929BA9] block">
                      {tr('Hold', 'Hold')}
                    </span>
                    <span className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-[#F2F4F7] mt-0.5 block">
                      {activeFedWatch.isAvailable && activeFedWatch.holdProbability !== null
                        ? `${activeFedWatch.holdProbability.toFixed(1)}%`
                        : '—'}
                    </span>
                  </div>

                  <div className="pl-2.5">
                    <span className="text-[11px] font-sans text-[#526071] dark:text-[#929BA9] block">
                      {tr('Rate Cut', 'Cut')}
                    </span>
                    <span className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-[#F2F4F7] mt-0.5 block">
                      {activeFedWatch.isAvailable && activeFedWatch.cutProbability !== null
                        ? `${activeFedWatch.cutProbability.toFixed(1)}%`
                        : '—'}
                    </span>
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2 font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                    <span>
                      Implied:{' '}
                      <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                        {activeFedWatch.isAvailable && typeof activeFedWatch.impliedFedFundsRate === 'number'
                          ? `${activeFedWatch.impliedFedFundsRate.toFixed(2)}%`
                          : '—'}
                      </strong>
                    </span>
                    {activeFedWatch.isAvailable && activeFedWatch.targetRateRange && (
                      <span>{activeFedWatch.targetRateRange}</span>
                    )}
                  </div>
                  <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                    {activeFedWatch.isAvailable
                      ? isEn
                        ? activeFedWatch.summaryNoteEn
                        : activeFedWatch.summaryNoteId
                      : tr(
                          'Menunggu sinkronisasi probabilitas futures atau grounding berikutnya.',
                          'Awaiting next futures or grounding sync.'
                        )}
                  </p>
                </div>
              </div>
            </section>

            {/* LAYER 3: UNIFIED TABBED DEEP-DIVE PANEL */}
            <MacroDeepDivePanel
              primaryEv={primaryEv}
              activeMatrix={activeMatrix}
              dualHorizon={dualHorizon}
              displayedPreNewsFlow={displayedPreNewsFlow}
              isPreReleaseUnrecorded={isPreReleaseUnrecorded}
              activeFrozenPreRelease={activeFrozenPreRelease}
              spikeTargetMap={spikeTargetMap}
              hasConfluenceCandles={hasConfluenceCandles}
              hasConfluenceLevels={hasConfluenceLevels}
              amdPhase={amdState?.phase}
              amdGatekeeperStatus={amdState?.gatekeeperStatus}
              amdIsManualOverride={amdState?.isManualOverride}
              amdHeadlineId={amdState?.headlineId}
              amdDetailId={amdState?.detailId}
              amdNextSessionProjectionId={amdState?.nextSessionProjectionId}
              manualAmdOverride={manualAmdOverride}
              sessionLabelForAmd={sessionLabelForAmd}
              confluenceStatus={{
                isLoading: confluenceData.isLoading,
                isRefreshing: confluenceData.isRefreshing,
                isMarketOpen: confluenceData.isMarketOpen,
                twelveDataError: confluenceData.twelveDataError,
                onRefresh: () => void confluenceData.refresh(true),
                onLoadSampleOrCache: () => confluenceData.loadSampleOrCachedCandles(),
              }}
              biasHistory={biasHistory}
              conciseExecutionPoints={conciseExecutionPoints}
              conciseThesisPoints={conciseThesisPoints}
              pillarBadgeLabel={pillarBadgeLabel}
              officialMacroDigest={snapshot.officialMacroDigest}
            />

            {/* LAYER 4: INSTITUTIONAL UPCOMING CALENDAR */}
            <PreNewsCalendarSection
              events={preNewsUpcomingEvents}
              timelineClusters={preNewsTimelineClusters}
              clusterEvents={clusterEvents}
              nowMs={nowMs}
              calendarViewMode={calendarViewMode}
              onCalendarViewModeChange={setCalendarViewMode}
              showFullCalendar={showFullCalendar}
              onShowFullCalendarChange={setShowFullCalendar}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              expandedIds={expandedCalendarEventIds}
              onToggleExpand={toggleExpandedEvent}
              onSelectEventGroup={handleSelectEventGroup}
              onSwitchToPostNews={() => setActiveNewsTab('POST_NEWS')}
              pillarBadgeLabel={pillarBadgeLabel}
            />
          </>
        );
      })()}

      {/* =====================================================================
          VIEW 2: POST-NEWS (2-HOUR ACTIVE WINDOW + CROSS-MONTH OFFLINE ACTUALS)
          ===================================================================== */}
      {activeNewsTab === 'POST_NEWS' && (
        <div data-testid="macro-tab-view-post-news" className="space-y-6">
          {/* 2A — SYSTEM 2 EVALUASI POST-NEWS */}
          <section
            aria-label={tr('Evaluasi Post-News', 'Post-News Evaluation')}
            data-testid="macro-post-news-evaluation-card"
            className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr('2. EVALUASI POST-NEWS (JENDELA 2 JAM)', '2. POST-NEWS EVALUATION (2H WINDOW)')}
                </h2>
                {threeSystemState && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-mono-numbers uppercase font-bold ${
                      threeSystemState.system2PostNews.status === 'ACTIVE_2H'
                        ? 'text-[#059669] dark:text-[#00A878]'
                        : threeSystemState.system2PostNews.status === 'PENDING_ACTUAL'
                        ? 'text-[#D97706] dark:text-[#F59E0B]'
                        : 'text-[#526071] dark:text-[#929BA9]'
                    }`}
                  >
                    <span className="text-[#E4E4E7] dark:text-[#20252D]">·</span>
                    <span>
                      {threeSystemState.system2PostNews.status === 'ACTIVE_2H'
                        ? tr(
                            `AKTIF · ${Math.max(1, Math.ceil(threeSystemState.system2PostNews.windowRemainingMs / 60_000))}M`,
                            `ACTIVE · ${Math.max(1, Math.ceil(threeSystemState.system2PostNews.windowRemainingMs / 60_000))}M`
                          )
                        : threeSystemState.system2PostNews.status === 'PENDING_ACTUAL'
                        ? tr('SINKRON ACTUAL', 'SYNCING ACTUAL')
                        : threeSystemState.system2PostNews.status === 'OFF_ARCHIVED_2H'
                        ? tr('OFF · ARSIP >2 JAM', 'OFF · ARCHIVED >2H')
                        : tr('MENUNGGU RILIS', 'WAITING RELEASE')}
                    </span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowTargetSelector(true)}
                className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] hover:border-[#0F172A]/40 dark:hover:border-white/40 text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>
                  {tr('Ganti Target (14H)', 'Change Target (14D)')} · {allEventGroups.length}
                </span>
                <ChevronDown className="w-3.5 h-3.5 stroke-[2] text-[#526071] dark:text-[#929BA9]" />
              </button>
            </div>

            {threeSystemState && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                    {formatTimestampWib(threeSystemState.system2PostNews.releaseDateIso, isEn ? 'en' : 'id')}{' '}
                    · Actual: <strong className="text-[#0F172A] dark:text-[#F2F4F7]">{threeSystemState.system2PostNews.actualSummary}</strong>
                  </p>
                  {(() => {
                    const postTitles = threeSystemState.system2PostNews.primaryTitle
                      .split(/\s*&\s*/)
                      .filter(Boolean);
                    if (postTitles.length <= 1) {
                      return (
                        <h3 className="text-base sm:text-lg font-bold tracking-tight text-[#0F172A] dark:text-[#F2F4F7]">
                          {threeSystemState.system2PostNews.primaryTitle}
                        </h3>
                      );
                    }
                    return (
                      <div>
                        <h3 className="sr-only">{threeSystemState.system2PostNews.primaryTitle}</h3>
                        <div
                          className={`grid grid-cols-1 divide-y divide-[#E4E4E7] dark:divide-[#20252D] ${
                            postTitles.length === 2
                              ? 'md:grid-cols-2 md:divide-y-0 md:divide-x'
                              : postTitles.length === 3
                              ? 'md:grid-cols-3 md:divide-y-0 md:divide-x'
                              : 'lg:grid-cols-4 lg:divide-y-0 lg:divide-x'
                          }`}
                        >
                          {postTitles.map((titlePart, idx) => (
                            <span
                              key={`${titlePart}-${idx}`}
                              className={`text-sm sm:text-[15px] font-bold tracking-tight text-[#0F172A] dark:text-[#F2F4F7] leading-snug ${
                                postTitles.length >= 4
                                  ? 'py-1.5 first:pt-0 last:pb-0 lg:py-0 lg:px-4 lg:first:pl-0 lg:last:pr-0'
                                  : 'py-1.5 first:pt-0 last:pb-0 md:py-0 md:px-4 md:first:pl-0 md:last:pr-0'
                              }`}
                            >
                              {titlePart}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Comparison Grid: Pre-News Terkunci vs Post-News Aktual */}
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E4E4E7] dark:divide-[#20252D] rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#526071] dark:text-[#929BA9]">
                        {tr('Acuan Pre-News (Terkunci)', 'Pre-News Reference (Locked)')}
                      </span>
                      <span className="text-[11px] font-mono-numbers text-[#526071] dark:text-[#929BA9]">
                        Fcst {threeSystemState.system1PreNews.forecast} · Prev {threeSystemState.system1PreNews.previous}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 font-mono-numbers tabular-nums">
                      <span
                        className={`text-2xl font-bold ${
                          threeSystemState.system1PreNews.dominantBias === 'BUY'
                            ? 'text-[#059669] dark:text-[#00A878]'
                            : threeSystemState.system1PreNews.dominantBias === 'SELL'
                            ? 'text-[#E11D48] dark:text-[#E05260]'
                            : 'text-[#0F172A] dark:text-[#F2F4F7]'
                        }`}
                      >
                        {threeSystemState.system1PreNews.dominantBias}{' '}
                        {threeSystemState.system1PreNews.dominantBias === 'BUY'
                          ? threeSystemState.system1PreNews.buyProbability
                          : threeSystemState.system1PreNews.dominantBias === 'SELL'
                          ? threeSystemState.system1PreNews.sellProbability
                          : threeSystemState.system1PreNews.mixedProbability}%
                      </span>
                      <span className="text-xs text-[#526071] dark:text-[#929BA9]">
                        BUY {threeSystemState.system1PreNews.buyProbability}% · MIXED {threeSystemState.system1PreNews.mixedProbability}% · SELL {threeSystemState.system1PreNews.sellProbability}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#E4E4E7] dark:bg-[#161A22]">
                      <div style={{ width: `${threeSystemState.system1PreNews.buyProbability}%` }} className="bg-[#059669] dark:bg-[#00A878]" />
                      <div style={{ width: `${threeSystemState.system1PreNews.mixedProbability}%` }} className="bg-[#A1A1AA] dark:bg-[#3A4250]" />
                      <div style={{ width: `${threeSystemState.system1PreNews.sellProbability}%` }} className="bg-[#E11D48] dark:bg-[#E05260]" />
                    </div>
                    {(() => {
                      const preDrivers = isEn
                        ? threeSystemState.system1PreNews.reasonsEn
                        : threeSystemState.system1PreNews.reasonsId;
                      const items =
                        preDrivers && preDrivers.length > 0
                          ? preDrivers.slice(0, 2)
                          : [
                              isEn
                                ? threeSystemState.system1PreNews.thesisEn
                                : threeSystemState.system1PreNews.thesisId,
                            ].filter(Boolean);
                      if (items.length === 0) return null;
                      return (
                        <div className="pt-2.5 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#526071] dark:text-[#929BA9] block">
                            {tr('Alasan Pre-News:', 'Pre-News Drivers:')}
                          </span>
                          <ul className="space-y-1.5 text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed">
                            {items.map((reason, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span
                                  className="font-mono-numbers tabular-nums text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] shrink-0 pt-0.5"
                                  aria-hidden="true"
                                >
                                  {idx + 1}.
                                </span>
                                <span className="flex-1 text-editorial-justify">{reason}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0F172A] dark:text-[#F2F4F7]">
                        {tr('Hasil Post-News (Setelah Actual)', 'Post-News Outcome (After Actual)')}
                      </span>
                      <span className="text-[11px] font-mono-numbers font-bold uppercase text-[#0F172A] dark:text-[#F2F4F7]">
                        {threeSystemState.system2PostNews.shiftVsPreNews === 'REVERSED_PIVOT'
                          ? tr('PERUBAHAN ARAH', 'DIRECTIONAL SHIFT')
                          : threeSystemState.system2PostNews.shiftVsPreNews === 'STRENGTHENED'
                          ? tr('MENINGKAT', 'STRENGTHENED')
                          : threeSystemState.system2PostNews.shiftVsPreNews === 'WEAKENED'
                          ? tr('MELEMAH', 'WEAKENED')
                          : threeSystemState.system2PostNews.shiftVsPreNews === 'UNCHANGED'
                          ? tr('SEJALAN', 'ALIGNED')
                          : tr('MENUNGGU ACTUAL', 'PENDING ACTUAL')}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 font-mono-numbers tabular-nums">
                      <span
                        className={`text-2xl font-bold ${
                          threeSystemState.system2PostNews.dominantBias === 'BUY'
                            ? 'text-[#059669] dark:text-[#00A878]'
                            : threeSystemState.system2PostNews.dominantBias === 'SELL'
                            ? 'text-[#E11D48] dark:text-[#E05260]'
                            : 'text-[#0F172A] dark:text-[#F2F4F7]'
                        }`}
                      >
                        {threeSystemState.system2PostNews.dominantBias}{' '}
                        {threeSystemState.system2PostNews.dominantBias === 'BUY'
                          ? threeSystemState.system2PostNews.buyProbability
                          : threeSystemState.system2PostNews.dominantBias === 'SELL'
                          ? threeSystemState.system2PostNews.sellProbability
                          : threeSystemState.system2PostNews.mixedProbability}%
                      </span>
                      <span className="text-xs text-[#526071] dark:text-[#929BA9]">
                        BUY {threeSystemState.system2PostNews.buyProbability}% · MIXED {threeSystemState.system2PostNews.mixedProbability}% · SELL {threeSystemState.system2PostNews.sellProbability}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#E4E4E7] dark:bg-[#161A22]">
                      <div style={{ width: `${threeSystemState.system2PostNews.buyProbability}%` }} className="bg-[#059669] dark:bg-[#00A878]" />
                      <div style={{ width: `${threeSystemState.system2PostNews.mixedProbability}%` }} className="bg-[#A1A1AA] dark:bg-[#3A4250]" />
                      <div style={{ width: `${threeSystemState.system2PostNews.sellProbability}%` }} className="bg-[#E11D48] dark:bg-[#E05260]" />
                    </div>
                    {(() => {
                      const postSys = threeSystemState.system2PostNews;
                      const postHeadline = isEn
                        ? postSys.narrativeHeadlineEn
                        : postSys.narrativeHeadlineId;
                      const postPoints = isEn
                        ? postSys.narrativePointsEn
                        : postSys.narrativePointsId;
                      const hasNarrative = Boolean(
                        postSys.hasVerifiedActual && (postHeadline || (postPoints && postPoints.length > 0))
                      );

                      if (!hasNarrative) {
                        return (
                          <p className="pt-2.5 border-t border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                            {isEn ? postSys.summaryEn : postSys.summaryId}
                          </p>
                        );
                      }

                      return (
                        <div
                          data-testid="macro-post-news-causal-narrative"
                          className="pt-2.5 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-2"
                        >
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#526071] dark:text-[#929BA9] block">
                            {tr('Narasi Evaluasi Post-News:', 'Post-News Causal Narrative:')}
                          </span>
                          {postHeadline && (
                            <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] leading-snug">
                              {postHeadline}
                            </p>
                          )}
                          {postPoints && postPoints.length > 0 && (
                            <ul className="space-y-1.5 text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed">
                              {postPoints.map((point, idx) => {
                                const colonIdx = point.indexOf(':');
                                const hasLead = colonIdx > 0 && colonIdx <= 44;
                                const lead = hasLead ? point.slice(0, colonIdx + 1) : '';
                                const rest = hasLead ? point.slice(colonIdx + 1) : point;
                                return (
                                  <li key={idx} className="flex items-start gap-2">
                                    <span
                                      className="font-mono-numbers tabular-nums text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] shrink-0 pt-0.5"
                                      aria-hidden="true"
                                    >
                                      {idx + 1}.
                                    </span>
                                    <span className="flex-1 text-editorial-justify">
                                      {hasLead ? (
                                        <>
                                          <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                            {lead}
                                          </strong>
                                          {rest}
                                        </>
                                      ) : (
                                        point
                                      )}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          <p className="pt-1 text-[11px] text-[#526071] dark:text-[#929BA9] leading-relaxed">
                            {isEn ? postSys.summaryEn : postSys.summaryId}
                          </p>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] px-4 py-3 space-y-1 text-xs">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7] block">
                    {threeSystemState.system2PostNews.status === 'OFF_ARCHIVED_2H'
                      ? tr('STATUS JENDELA 2 JAM · ARSIP POST-NEWS', '2H WINDOW STATUS · POST-NEWS ARCHIVED')
                      : tr('ATURAN VALIDASI ENTRY M1/M5 POST-NEWS', 'POST-NEWS M1/M5 ENTRY VALIDATION RULE')}
                  </span>
                  <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                    {threeSystemState.system2PostNews.status === 'OFF_ARCHIVED_2H'
                      ? tr(
                          'Jendela aktif 2 jam Post-News telah selesai dan otomatis OFF menjadi arsip. Pembaruan fundamental berkelanjutan dilanjutkan di tab 3. Berita & Speech.',
                          'The 2-hour Post-News active window has ended and is now OFF/archived. Continuous fundamental tracking continues in 3. News & Speech.'
                        )
                      : tr(
                          'Tunggu sapuan likuiditas awal (detik 0–3 menit) selesai, lalu konfirmasi Higher Low (BUY) atau Lower High (SELL) sebelum entry mengikuti arah hasil Actual.',
                          'Wait for the initial liquidity sweep (0–3m) to finish, then confirm Higher Low (BUY) or Lower High (SELL) before entering with the Actual outcome.'
                        )}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* 2A.5 — KINERJA AKURASI PRA-RILIS VS ACTUAL */}
          <MacroPerformancePanel
            summary={tradeNewsPerformance}
            highImpactOnly={perfHighImpactOnly}
            onHighImpactOnlyChange={setPerfHighImpactOnly}
            selectableEventIds={selectablePostNewsEventIds}
            activeClusterKey={threeSystemState?.system2PostNews.clusterKey}
            onSelectEventGroup={handleSelectEventGroup}
          />

          {/* 2B — RIWAYAT EVALUASI POST-NEWS (>2 JAM TERSIMPAN OFFLINE) */}
          {savedPostNewsEvaluations.length > 0 && (
            <section
              aria-label={tr('Riwayat Evaluasi Post-News', 'Saved Post-News Evaluations')}
              className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr('RIWAYAT EVALUASI POST-NEWS (OFFLINE)', 'POST-NEWS EVALUATION ARCHIVE (OFFLINE)')}
                </h3>
                <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                  {savedPostNewsEvaluations.length} {tr('sesi', 'sessions')}
                </span>
              </div>
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-[#E4E4E7] dark:border-[#20252D]">
                {savedPostNewsEvaluations.slice(0, 8).map((item) => (
                  <div key={item.clusterKey} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <span className="font-mono-numbers tabular-nums text-[11px] text-[#526071] dark:text-[#929BA9] block">
                        {formatTimestampWib(item.releaseDateIso, isEn ? 'en' : 'id')} · {item.actualSummary}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {item.primaryTitle
                          .split(/\s*&\s*/)
                          .filter(Boolean)
                          .map((titlePart, idx, arr) => (
                            <React.Fragment key={`${titlePart}-${idx}`}>
                              <span>{titlePart}</span>
                              {idx < arr.length - 1 && (
                                <span aria-hidden="true" className="text-[#D4D4D8] dark:text-[#3A4250]">
                                  |
                                </span>
                              )}
                            </React.Fragment>
                          ))}
                      </div>
                      {(isEn ? item.narrativeHeadlineEn : item.narrativeHeadlineId) && (
                        <p className="text-[11px] text-[#526071] dark:text-[#929BA9] leading-snug">
                          {isEn ? item.narrativeHeadlineEn : item.narrativeHeadlineId}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono-numbers tabular-nums shrink-0">
                      <span
                        className={`font-bold ${
                          item.dominantBias === 'BUY'
                            ? 'text-[#059669] dark:text-[#00A878]'
                            : item.dominantBias === 'SELL'
                            ? 'text-[#E11D48] dark:text-[#E05260]'
                            : 'text-[#0F172A] dark:text-[#F2F4F7]'
                        }`}
                      >
                        {item.dominantBias}
                      </span>
                      <span className="text-[#526071] dark:text-[#929BA9]">
                        BUY {item.buyProbability}% · SELL {item.sellProbability}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 2C — ARSIP ACTUAL NEWS OFFLINE (LINTAS BULAN) */}
          <PostNewsArchiveSection
            events={postNewsActualEvents}
            calendarEventsLive={snapshot.calendarEvents}
            clusterEvents={clusterEvents}
            isOfflineMode={isOfflineMode}
            isSyncingArchive={isSyncingArchive}
            archiveSyncFeedback={archiveSyncFeedback}
            postNewsHighImpactOnly={postNewsHighImpactOnly}
            onPostNewsHighImpactOnlyChange={setPostNewsHighImpactOnly}
            postNewsSearch={postNewsSearch}
            onPostNewsSearchChange={setPostNewsSearch}
            expandedIds={expandedCalendarEventIds}
            onToggleExpand={toggleExpandedEvent}
            onManualArchiveBackfill={handleManualArchiveBackfill}
            onSelectEventGroup={handleSelectEventGroup}
            pillarBadgeLabel={pillarBadgeLabel}
          />
        </div>
      )}

      {/* =====================================================================
          VIEW 3: BERITA & SPEECH ON-GOING (MONTHLY OFFLINE ARCHIVE + SYSTEM 3)
          ===================================================================== */}
      {activeNewsTab === 'NEWS_SPEECH' && (
        <div data-testid="macro-tab-view-news-speech" className="space-y-6">
          {/* 3A — SYSTEM 3 LIVE FUNDAMENTAL PULSE (0 TOKENS) + COMPACT INTERMARKET */}
          {threeSystemState && (
            <section
              aria-label={tr('Pulse Fundamental Berita & Pidato', 'News & Speech Fundamental Pulse')}
              data-testid="macro-news-speech-pulse-card"
              className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr('3. PULSE FUNDAMENTAL BERITA & PIDATO (ON-GOING)', '3. CONTINUOUS NEWS & SPEECH FUNDAMENTAL PULSE')}
                </h2>
                <span
                  className={`text-[10px] font-mono-numbers uppercase font-bold ${
                    threeSystemState.system3LivePulse.status === 'LIVE_CONTINUOUS'
                      ? 'text-[#059669] dark:text-[#00A878]'
                      : 'text-[#526071] dark:text-[#929BA9]'
                  }`}
                >
                  {threeSystemState.system3LivePulse.status === 'LIVE_CONTINUOUS'
                    ? tr('AKTIF TERUS · 0 TOKEN GEMINI', 'LIVE CONTINUOUS · 0 GEMINI TOKENS')
                    : tr('AKHIR PEKAN · FROZEN', 'WEEKEND · FROZEN')}
                </span>
              </div>

              <div className="space-y-4">
                <div className="space-y-3 max-w-xl">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span
                      className={`text-3xl sm:text-4xl font-bold tracking-tight font-mono-numbers tabular-nums ${
                        threeSystemState.system3LivePulse.dominantBias === 'BUY'
                          ? 'text-[#059669] dark:text-[#00A878]'
                          : threeSystemState.system3LivePulse.dominantBias === 'SELL'
                          ? 'text-[#E11D48] dark:text-[#E05260]'
                          : 'text-[#0F172A] dark:text-[#F2F4F7]'
                      }`}
                    >
                      {threeSystemState.system3LivePulse.dominantBias}{' '}
                      {threeSystemState.system3LivePulse.dominantBias === 'BUY'
                        ? threeSystemState.system3LivePulse.buyProbability
                        : threeSystemState.system3LivePulse.dominantBias === 'SELL'
                        ? threeSystemState.system3LivePulse.sellProbability
                        : threeSystemState.system3LivePulse.mixedProbability}%
                    </span>
                    <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                      · {tr('Arsip Actual Offline:', 'Offline Actuals:')} {threeSystemState.system3LivePulse.offlineActualsCount}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#F4F4F5] dark:bg-[#161A22]">
                      <div style={{ width: `${threeSystemState.system3LivePulse.buyProbability}%` }} className="bg-[#059669] dark:bg-[#00A878]" />
                      <div style={{ width: `${threeSystemState.system3LivePulse.mixedProbability}%` }} className="bg-[#D4D4D8] dark:bg-[#3A4250]" />
                      <div style={{ width: `${threeSystemState.system3LivePulse.sellProbability}%` }} className="bg-[#E11D48] dark:bg-[#E05260]" />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-numbers tabular-nums">
                      <span className="font-semibold text-[#059669] dark:text-[#00A878]">
                        BUY {threeSystemState.system3LivePulse.buyProbability}%
                      </span>
                      <span className="font-semibold text-[#526071] dark:text-[#929BA9]">
                        MIXED {threeSystemState.system3LivePulse.mixedProbability}%
                      </span>
                      <span className="font-semibold text-[#E11D48] dark:text-[#E05260]">
                        SELL {threeSystemState.system3LivePulse.sellProbability}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 pt-1 border-t border-[#E4E4E7] dark:border-[#20252D]">
                  <p className="text-xs sm:text-[13px] text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                    {isEn ? threeSystemState.system3LivePulse.summaryEn : threeSystemState.system3LivePulse.summaryId}
                  </p>
                  <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                    {isEn
                      ? threeSystemState.system3LivePulse.offlinePillarSummaryEn
                      : threeSystemState.system3LivePulse.offlinePillarSummaryId}
                  </p>
                </div>

                {threeSystemState.system3LivePulse.tacticalOverlay &&
                  threeSystemState.system3LivePulse.tacticalOverlay.status !== 'NORMAL' && (
                    <div
                      data-testid="system3-tactical-overlay-note"
                      className={`rounded-lg border px-3.5 py-2.5 bg-[#FAFAFA] dark:bg-[#0B0E13] space-y-1 ${
                        threeSystemState.system3LivePulse.tacticalOverlay.status === 'COUNTER_RALLY_RISK'
                          ? 'border-[#059669]/35 dark:border-[#00A878]/35'
                          : threeSystemState.system3LivePulse.tacticalOverlay.status === 'COUNTER_DROP_RISK'
                          ? 'border-[#E11D48]/35 dark:border-[#E05260]/35'
                          : 'border-[#D97706]/35 dark:border-[#F59E0B]/35'
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#0F172A] dark:text-[#F2F4F7]">
                        {isEn
                          ? threeSystemState.system3LivePulse.tacticalOverlay.badgeEn
                          : threeSystemState.system3LivePulse.tacticalOverlay.badgeId}
                      </div>
                      <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn
                          ? threeSystemState.system3LivePulse.tacticalOverlay.detailEn
                          : threeSystemState.system3LivePulse.tacticalOverlay.detailId}
                      </p>
                    </div>
                  )}
              </div>

              {/* Compact Clickable Intermarket Strip inside Tab 3 */}
              <div
                data-testid="tab3-macro-intermarket-grid"
                className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-lg overflow-hidden"
              >
                {intermarketList.map((asset) => {
                  const displayLabel =
                    asset.symbol === 'US02Y'
                      ? 'US02Y Yield'
                      : asset.symbol === 'US10Y'
                      ? 'US10Y Yield'
                      : asset.symbol === 'USOIL'
                      ? 'US Oil (WTI)'
                      : 'DXY';
                  const isOk = asset.isAvailable !== false && asset.price > 0;
                  const val = !isOk
                    ? '—'
                    : asset.symbol === 'US02Y' || asset.symbol === 'US10Y'
                    ? `${asset.price.toFixed(3)}%`
                    : asset.symbol === 'USOIL'
                    ? `$${asset.price.toFixed(2)}`
                    : asset.price.toFixed(3);
                  const isUp = isOk && asset.changePercent > 0;
                  const isDown = isOk && asset.changePercent < 0;

                  return (
                    <button
                      key={`tab3-im-${asset.symbol}`}
                      type="button"
                      data-testid={`tab3-intermarket-card-${asset.symbol.toLowerCase()}`}
                      onClick={() => setSelectedIntermarketAsset(asset)}
                      className="min-w-0 w-full p-3 text-left bg-[#FAFAFA] dark:bg-[#0B0E13] hover:bg-white dark:hover:bg-[#161A22] transition-colors flex flex-col justify-between gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-semibold text-[#526071] dark:text-[#929BA9] truncate">
                          {displayLabel}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 font-semibold font-mono-numbers tabular-nums shrink-0 ${
                            isUp
                              ? 'text-[#059669] dark:text-[#00A878]'
                              : isDown
                              ? 'text-[#E11D48] dark:text-[#E05260]'
                              : 'text-[#526071] dark:text-[#929BA9]'
                          }`}
                        >
                          {isUp ? (
                            <ArrowUpRight className="w-3 h-3 stroke-[2]" />
                          ) : isDown ? (
                            <ArrowDownRight className="w-3 h-3 stroke-[2]" />
                          ) : (
                            <Minus className="w-3 h-3 stroke-[2]" />
                          )}
                          <span>
                            {!isOk
                              ? '0.00%'
                              : isUp
                              ? `+${asset.changePercent.toFixed(2)}%`
                              : `${asset.changePercent.toFixed(2)}%`}
                          </span>
                        </span>
                      </div>

                      <div className="text-base font-bold font-mono-numbers tabular-nums tracking-tight text-[#0F172A] dark:text-[#F2F4F7]">
                        {val}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5 w-full">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            data-testid={`tab3-intermarket-xau-badge-${asset.symbol.toLowerCase()}`}
                            className={`inline-flex items-center text-[10px] font-semibold uppercase tracking-wider truncate ${
                              asset.goldCorrelationEffect === 'BULLISH_GOLD'
                                ? 'text-[#059669] dark:text-[#00A878]'
                                : asset.goldCorrelationEffect === 'BEARISH_GOLD'
                                ? 'text-[#E11D48] dark:text-[#E05260]'
                                : 'text-[#526071] dark:text-[#929BA9]'
                            }`}
                          >
                            {asset.goldCorrelationEffect === 'BULLISH_GOLD'
                              ? 'BULLISH XAU'
                              : asset.goldCorrelationEffect === 'BEARISH_GOLD'
                              ? 'BEARISH XAU'
                              : tr('NETRAL XAU', 'NEUTRAL XAU')}
                          </span>
                          {asset.intradayReversalState && asset.intradayReversalState !== 'NONE' && (
                            <span
                              className="text-[10px] font-semibold font-mono-numbers text-[#526071] dark:text-[#929BA9] truncate"
                              title={isEn ? asset.intradayWindowLabelEn : asset.intradayWindowLabelId}
                            >
                              {asset.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE'
                                ? tr('↺ Fade', '↺ Fade')
                                : tr('↺ Reb', '↺ Reb')}
                            </span>
                          )}
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] shrink-0" />
                      </div>
                    </button>
                  );
                })}
              </div>

              {(activeMatrix.preNewsFlow?.yieldCurve ||
                (snapshot.intermarketPulse.us10y?.isAvailable !== false &&
                  snapshot.intermarketPulse.us10y?.price > 0 &&
                  us02yPulse.isAvailable !== false &&
                  us02yPulse.price > 0) ||
                snapshot.intermarketPulse.vix?.isAvailable ||
                snapshot.intermarketPulse.goldPositioning?.isAvailable ||
                snapshot.intermarketPulse.rbobGasoline?.isAvailable ||
                snapshot.intermarketPulse.creditSpread?.isAvailable ||
                snapshot.intermarketPulse.realYieldProxy?.isAvailable ||
                snapshot.intermarketPulse.fredMacro?.isAvailable) && (
                <div
                  data-testid="tab3-macro-intermarket-context-bar"
                  className="pt-0.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums"
                >
                  {(() => {
                    const liveSpread =
                      snapshot.intermarketPulse.us10y?.isAvailable !== false &&
                      snapshot.intermarketPulse.us10y?.price > 0 &&
                      us02yPulse.isAvailable !== false &&
                      us02yPulse.price > 0
                        ? Number((snapshot.intermarketPulse.us10y.price - us02yPulse.price).toFixed(3))
                        : activeMatrix.preNewsFlow?.yieldCurve?.spread2s10s ?? null;
                    if (liveSpread === null || !Number.isFinite(liveSpread)) return null;
                    return (
                      <span>
                        <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">2s10s:</span>{' '}
                        <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {liveSpread >= 0 ? '+' : ''}
                          {liveSpread.toFixed(2)}%
                        </span>
                      </span>
                    );
                  })()}
                  {snapshot.intermarketPulse.vix?.isAvailable && (
                    <span>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">VIX:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.vix.price.toFixed(2)}
                      </span>{' '}
                      (
                      {snapshot.intermarketPulse.vix.changePercent >= 0 ? '+' : ''}
                      {snapshot.intermarketPulse.vix.changePercent.toFixed(2)}%)
                    </span>
                  )}
                  {snapshot.intermarketPulse.goldPositioning?.isAvailable && (
                    <span>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">GC=F 3D:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.goldPositioning.change3dPercent >= 0 ? '+' : ''}
                        {snapshot.intermarketPulse.goldPositioning.change3dPercent.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.rbobGasoline?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.rbobGasoline.noteEn : snapshot.intermarketPulse.rbobGasoline.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">RBOB 20D:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.rbobGasoline.change20dAvgPct >= 0 ? '+' : ''}
                        {snapshot.intermarketPulse.rbobGasoline.change20dAvgPct.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.creditSpread?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.creditSpread.noteEn : snapshot.intermarketPulse.creditSpread.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">HYG/IEF:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.creditSpread.spreadPct >= 0 ? '+' : ''}
                        {snapshot.intermarketPulse.creditSpread.spreadPct.toFixed(2)}%
                      </span>
                      {snapshot.intermarketPulse.creditSpread.isWideningStress
                        ? tr(' · Stress', ' · Stress')
                        : ''}
                    </span>
                  )}
                  {snapshot.intermarketPulse.realYieldProxy?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.realYieldProxy.noteEn : snapshot.intermarketPulse.realYieldProxy.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">TIP/IEF:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.realYieldProxy.tipMinusIefPct >= 0 ? '+' : ''}
                        {snapshot.intermarketPulse.realYieldProxy.tipMinusIefPct.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.fredMacro?.realYield10y?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.fredMacro.realYield10y.noteEn : snapshot.intermarketPulse.fredMacro.realYield10y.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">DFII10:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.fredMacro.realYield10y.realYieldPercent.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.fredMacro?.breakeven10y?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.fredMacro.breakeven10y.noteEn : snapshot.intermarketPulse.fredMacro.breakeven10y.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">T10YIE:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.fredMacro.breakeven10y.breakevenPercent.toFixed(2)}%
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.fredMacro?.walcl?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.fredMacro.walcl.noteEn : snapshot.intermarketPulse.fredMacro.walcl.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">WALCL:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        ${(snapshot.intermarketPulse.fredMacro.walcl.latestBillions / 1000).toFixed(2)}T ·{' '}
                        {snapshot.intermarketPulse.fredMacro.walcl.regime === 'QE_EXPANSION'
                          ? 'QE'
                          : snapshot.intermarketPulse.fredMacro.walcl.regime === 'QT_RUNOFF'
                          ? 'QT'
                          : 'Ample'}
                      </span>
                    </span>
                  )}
                  {snapshot.intermarketPulse.fredMacro?.hyOas?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.fredMacro.hyOas.noteEn : snapshot.intermarketPulse.fredMacro.hyOas.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">HY OAS:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {Math.round(snapshot.intermarketPulse.fredMacro.hyOas.oasBps)}bps
                      </span>
                      {snapshot.intermarketPulse.fredMacro.hyOas.isWideningStress
                        ? tr(' · Stress', ' · Stress')
                        : ''}
                    </span>
                  )}
                  {snapshot.intermarketPulse.fredMacro?.sofr?.isAvailable && (
                    <span title={isEn ? snapshot.intermarketPulse.fredMacro.sofr.noteEn : snapshot.intermarketPulse.fredMacro.sofr.noteId}>
                      <span className="font-sans font-medium text-[#526071] dark:text-[#929BA9]">SOFR:</span>{' '}
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                        {snapshot.intermarketPulse.fredMacro.sofr.sofrPercent.toFixed(2)}%
                      </span>
                      {snapshot.intermarketPulse.fredMacro.sofr.isFundingSpike
                        ? tr(' · Spike', ' · Spike')
                        : ''}
                    </span>
                  )}
                </div>
              )}
            </section>
          )}

          {/* 3B — JADWAL PIDATO FED & KONTEKS */}
          {speechCalendarEvents.length > 0 && (
            <section
              ref={speechScheduleSectionRef}
              aria-label={tr('Jadwal Pidato Fed', 'Fed Speech Schedule')}
              className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 space-y-3 scroll-mt-20"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr('JADWAL PIDATO FED', 'FED SPEECH SCHEDULE')}
                </h3>
                <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                  {speechCalendarEvents.length}
                </span>
              </div>
              <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-[#E4E4E7] dark:border-[#20252D]">
                {paginatedSpeechCalendarEvents.map((ev) => (
                  <div key={`speech-${ev.id}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <span className="font-mono-numbers tabular-nums text-[11px] text-[#526071] dark:text-[#929BA9] block">
                        {formatTimestampWib(ev.date, isEn ? 'en' : 'id')}
                      </span>
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {ev.title}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold font-mono-numbers text-[#526071] dark:text-[#929BA9] shrink-0">
                      {ev.eventBiasForGold}
                    </span>
                  </div>
                ))}
              </div>

              {totalSpeechSchedulePages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E4E7] dark:border-[#20252D]">
                  <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                    {(safeSpeechSchedulePage - 1) * SPEECH_SCHEDULE_ITEMS_PER_PAGE + 1}–
                    {Math.min(
                      safeSpeechSchedulePage * SPEECH_SCHEDULE_ITEMS_PER_PAGE,
                      speechCalendarEvents.length
                    )}{' '}
                    {tr('dari', 'of')} {speechCalendarEvents.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeSpeechSchedulePage <= 1}
                      onClick={() => {
                        setSpeechSchedulePage(Math.max(1, safeSpeechSchedulePage - 1));
                        scrollSectionTopIfNeeded(speechScheduleSectionRef.current);
                      }}
                      className="h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                      aria-label={tr('Jadwal Pidato Sebelumnya', 'Previous Fed Speech Page')}
                    >
                      <ChevronLeft className="w-3.5 h-3.5 stroke-[2]" />
                      <span className="hidden sm:inline">{tr('Sebelumnya', 'Prev')}</span>
                    </button>
                    <span className="px-2 text-xs font-mono-numbers tabular-nums font-semibold text-[#0F172A] dark:text-[#F2F4F7] whitespace-nowrap shrink-0">
                      {safeSpeechSchedulePage} / {totalSpeechSchedulePages}
                    </span>
                    <button
                      type="button"
                      disabled={safeSpeechSchedulePage >= totalSpeechSchedulePages}
                      onClick={() => {
                        setSpeechSchedulePage(Math.min(totalSpeechSchedulePages, safeSpeechSchedulePage + 1));
                        scrollSectionTopIfNeeded(speechScheduleSectionRef.current);
                      }}
                      className="h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                      aria-label={tr('Jadwal Pidato Berikutnya', 'Next Fed Speech Page')}
                    >
                      <span className="hidden sm:inline">{tr('Berikutnya', 'Next')}</span>
                      <ChevronRight className="w-3.5 h-3.5 stroke-[2]" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 3C — ARSIP BERITA & PIDATO BULANAN OFFLINE (1 BULAN PENUH, AUTO-RESET BULAN BARU) */}
          <section
            ref={newsSpeechSectionRef}
            aria-label={tr('Arsip Berita dan Speech Bulanan', 'Monthly News & Speech Offline Feed')}
            data-testid="macro-monthly-news-speech-feed"
            className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 sm:p-6 space-y-4 scroll-mt-20"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr(`ARSIP BERITA & SPEECH (${monthlyMonthLabel.toUpperCase()})`, `NEWS & SPEECH ARCHIVE (${monthlyMonthLabel.toUpperCase()})`)}
                </h2>
                <p className="text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums">
                  {monthlyBreakingItems.length}{' '}
                  {tr(
                    `item tersimpan offline (${monthlyNewsArchive.monthKey}) · otomatis reset saat masuk bulan kalender baru`,
                    `items stored offline (${monthlyNewsArchive.monthKey}) · auto-resets on new calendar month`
                  )}
                </p>
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
                {(
                  [
                    { id: 'ALL', labelId: 'Semua', labelEn: 'All' },
                    { id: 'SPEECH', labelId: 'Pidato Fed', labelEn: 'Fed Speech' },
                    { id: 'HIGH', labelId: 'High-Impact', labelEn: 'High-Impact' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setNewsSpeechFilter(opt.id);
                      setNewsSpeechPage(1);
                    }}
                    className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      newsSpeechFilter === opt.id
                        ? 'bg-[#0F172A] text-white dark:bg-white dark:text-[#050607]'
                        : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                    }`}
                  >
                    {tr(opt.labelId, opt.labelEn)}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={newsSpeechSearch}
                onChange={(e) => {
                  setNewsSpeechSearch(e.target.value);
                  setNewsSpeechPage(1);
                }}
                placeholder={tr('Cari berita, Powell, Trump, FOMC, Tariff, Oil...', 'Search news, Powell, Trump, FOMC, Tariff, Oil...')}
                className="w-full h-9 pl-9 pr-4 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#0F172A] dark:text-[#F2F4F7] placeholder-[#526071] dark:placeholder-[#929BA9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
              />
            </div>

            {filteredMonthlyNewsItems.length === 0 ? (
              <div className="py-8 text-center border-t border-[#E4E4E7] dark:border-[#20252D]">
                <p className="text-sm text-[#526071] dark:text-[#929BA9]">
                  {tr('Belum ada berita atau pidato di bulan ini yang cocok dengan filter.', 'No monthly news or speeches match this filter yet.')}
                </p>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-[#E4E4E7] dark:border-[#20252D]">
                  {paginatedMonthlyNewsItems.map((item) => (
                    <div key={item.id} className="py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-numbers tabular-nums">
                        <div className="flex flex-wrap items-center gap-1.5 text-[#526071] dark:text-[#929BA9]">
                          <span className="font-sans font-semibold text-[#0F172A] dark:text-[#F2F4F7]">{item.source}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTimestampWib(item.pubDate, isEn ? 'en' : 'id')}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans uppercase">{item.channelType.replace(/_/g, ' ')}</span>
                          {item.impact === 'HIGH' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans font-bold text-[#D97706] dark:text-[#F59E0B]">HIGH</span>
                            </>
                          )}
                        </div>
                        <span
                          className={`font-bold shrink-0 ${
                            item.sentimentForGold === 'BULLISH'
                              ? 'text-[#059669] dark:text-[#00A878]'
                              : item.sentimentForGold === 'BEARISH'
                              ? 'text-[#E11D48] dark:text-[#E05260]'
                              : 'text-[#526071] dark:text-[#929BA9]'
                          }`}
                        >
                          {item.sentimentForGold} XAU
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm font-semibold text-[#0F172A] dark:text-[#F2F4F7] leading-snug">
                        {item.title}
                      </p>
                      <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn ? item.aiEvaluationEn : item.aiEvaluationId}
                      </p>
                    </div>
                  ))}
                </div>

                {totalNewsSpeechPages > 1 && (
                  <div
                    data-testid="macro-news-speech-pagination"
                    className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E4E4E7] dark:border-[#20252D]"
                  >
                    <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                      {tr('Menampilkan', 'Showing')}{' '}
                      {(safeNewsSpeechPage - 1) * NEWS_SPEECH_ITEMS_PER_PAGE + 1}–
                      {Math.min(
                        safeNewsSpeechPage * NEWS_SPEECH_ITEMS_PER_PAGE,
                        filteredMonthlyNewsItems.length
                      )}{' '}
                      {tr('dari', 'of')} {filteredMonthlyNewsItems.length}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeNewsSpeechPage <= 1}
                        onClick={() => {
                          setNewsSpeechPage(Math.max(1, safeNewsSpeechPage - 1));
                          scrollSectionTopIfNeeded(newsSpeechSectionRef.current);
                        }}
                        className="h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                        aria-label={tr('Halaman Berita Sebelumnya', 'Previous News Page')}
                      >
                        <ChevronLeft className="w-3.5 h-3.5 stroke-[2]" />
                        <span className="hidden sm:inline">{tr('Sebelumnya', 'Prev')}</span>
                      </button>

                      <span className="px-2.5 text-xs font-mono-numbers tabular-nums font-semibold text-[#0F172A] dark:text-[#F2F4F7] whitespace-nowrap shrink-0">
                        {safeNewsSpeechPage} / {totalNewsSpeechPages}
                      </span>

                      <button
                        type="button"
                        disabled={safeNewsSpeechPage >= totalNewsSpeechPages}
                        onClick={() => {
                          setNewsSpeechPage(Math.min(totalNewsSpeechPages, safeNewsSpeechPage + 1));
                          scrollSectionTopIfNeeded(newsSpeechSectionRef.current);
                        }}
                        className="h-8 px-3 rounded-lg border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0E13] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                        aria-label={tr('Halaman Berita Berikutnya', 'Next News Page')}
                      >
                        <span className="hidden sm:inline">{tr('Berikutnya', 'Next')}</span>
                        <ChevronRight className="w-3.5 h-3.5 stroke-[2]" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* SECTION 08 — FUNDAMENTAL ARGUMENTS / ADU ARGUMEN */}
          <section
            aria-label={tr('Adu Argumen Fundamental', 'Fundamental Arguments')}
            data-testid="macro-arguments-section"
            className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
                  {tr('ADU ARGUMEN FUNDAMENTAL', 'FUNDAMENTAL ARGUMENTS')}
                </h2>
                <p className="text-xs text-[#526071] dark:text-[#929BA9] text-editorial-justify">
                  {tr('Ketuk faktor argumen untuk detail pendukung', 'Tap any argument for supporting detail')}
                </p>
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D]">
                {(['BOTH', 'BUY', 'SELL'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setArgumentTab(tab)}
                    className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 ${
                      argumentTab === tab
                        ? 'bg-[#0F172A] text-white dark:bg-white dark:text-[#050607]'
                        : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                    }`}
                  >
                    {tab === 'BOTH' ? tr('Semua', 'Both') : tab}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`grid grid-cols-1 gap-6 ${
                argumentTab === 'BOTH' ? 'md:grid-cols-2 md:gap-8' : ''
              }`}
            >
              {(argumentTab === 'BOTH' || argumentTab === 'BUY') && (
                <div className="space-y-2">
                  <div className="pb-2 border-b border-[#E4E4E7] dark:border-[#20252D] flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#059669] dark:text-[#00A878]">
                      {tr('BULLISH ARGUMENTS · BUY', 'BULLISH ARGUMENTS · BUY')}
                    </h3>
                    <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                      {activeMatrix.buyArguments.length}
                    </span>
                  </div>

                  <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
                    {activeMatrix.buyArguments.map((arg, i) => (
                      <button
                        key={`buy-${i}`}
                        type="button"
                        onClick={() => setSelectedArgument({ side: 'BUY', item: arg })}
                        className="w-full py-3 px-2 text-left flex items-start justify-between gap-3 rounded-lg hover:bg-[#FAFAFA] dark:hover:bg-[#161A22] transition-colors cursor-pointer min-h-[52px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                      >
                        <div className="min-w-0 space-y-1">
                          <span className="text-[11px] font-semibold text-[#059669] dark:text-[#00A878] block">
                            {pillarBadgeLabel(arg.pillar)} · {isEn ? arg.tagEn || arg.tag : arg.tag}
                          </span>
                          <p className="text-xs sm:text-[13px] text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                            {isEn ? arg.textEn : arg.textId}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0 mt-1" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(argumentTab === 'BOTH' || argumentTab === 'SELL') && (
                <div className="space-y-2">
                  <div className="pb-2 border-b border-[#E4E4E7] dark:border-[#20252D] flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-[#E11D48] dark:text-[#E05260]">
                      {tr('BEARISH ARGUMENTS · SELL', 'BEARISH ARGUMENTS · SELL')}
                    </h3>
                    <span className="text-xs font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                      {activeMatrix.sellArguments.length}
                    </span>
                  </div>

                  <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
                    {activeMatrix.sellArguments.map((arg, i) => (
                      <button
                        key={`sell-${i}`}
                        type="button"
                        onClick={() => setSelectedArgument({ side: 'SELL', item: arg })}
                        className="w-full py-3 px-2 text-left flex items-start justify-between gap-3 rounded-lg hover:bg-[#FAFAFA] dark:hover:bg-[#161A22] transition-colors cursor-pointer min-h-[52px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                      >
                        <div className="min-w-0 space-y-1">
                          <span className="text-[11px] font-semibold text-[#E11D48] dark:text-[#E05260] block">
                            {pillarBadgeLabel(arg.pillar)} · {isEn ? arg.tagEn || arg.tag : arg.tag}
                          </span>
                          <p className="text-xs sm:text-[13px] text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                            {isEn ? arg.textEn : arg.textId}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#526071] dark:text-[#929BA9] shrink-0 mt-1" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* INTERACTIVE DETAIL SHEETS */}
      <IntermarketDetailSheet
        asset={selectedIntermarketAsset}
        onClose={() => setSelectedIntermarketAsset(null)}
      />

      <ArgumentDetailSheet
        selected={selectedArgument}
        matrix={activeMatrix}
        snapshot={{ ...snapshot, breakingNews: contextualBreakingNews }}
        pillarLabel={pillarBadgeLabel}
        onClose={() => setSelectedArgument(null)}
      />

      <TargetReleaseSheet
        isOpen={showTargetSelector}
        onClose={() => setShowTargetSelector(false)}
        explorerEventGroups={explorerEventGroups}
        activeGroupId={selectedEventId || nearestUpcomingGroup?.groupId}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        eventWindowFilter={eventWindowFilter}
        onWindowFilterChange={setEventWindowFilter}
        onSelectGroup={handleSelectEventGroup}
      />

      <PlaybookSheet
        isOpen={showPlaybookGuide}
        onClose={() => setShowPlaybookGuide(false)}
      />
    </div>
  );
};
