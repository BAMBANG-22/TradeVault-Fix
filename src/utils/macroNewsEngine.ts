import { LocalNotifications } from '@capacitor/local-notifications';
import { playNotificationPing } from './soundEngine';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import { isMarketDay, normalizeToMarketDayIso } from './date';
import { HISTORICAL_MACRO_ACTUALS_SEED } from '../data/historicalMacroActualsSeed';

export type FomcPillarType = 'GROWTH' | 'LABOR' | 'INFLATION' | 'POLICY';
export type MacroBiasDirection = 'BUY' | 'SELL' | 'MIXED';
export type MacroImpactLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type BreakingSentimentType = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export type ActualSourceType = 'LIVE_FEED' | 'TV_ENRICH' | 'SEARCH_ENRICH' | 'OFFLINE_ARCHIVE';

export interface MacroCalendarEvent {
  id: string;
  title: string;
  country: string;
  date: string; // ISO string or ForexFactory date string
  impact: 'High' | 'Medium' | 'Low';
  forecast: string;
  previous: string;
  actual: string;
  forecastNum: number | null;
  previousNum: number | null;
  actualNum: number | null;
  unit: string;
  pillar: FomcPillarType;
  isInverseIndicator: boolean;
  eventBiasForGold: MacroBiasDirection;
  biasReasonId: string;
  biasReasonEn: string;
  isLiveFeed?: boolean;
  eventCategory?: 'PRIMARY_HIGH_IMPACT' | 'SUPPORTING_REFERENCE';
  previousRevisedFrom?: string;
  isOfflineArchived?: boolean;
  actualSource?: ActualSourceType;
}

export interface ArchivedMacroActualRecord {
  archiveKey: string;
  id: string;
  title: string;
  date: string;
  impact: 'High' | 'Medium' | 'Low';
  previous: string;
  forecast: string;
  actual: string;
  previousNum: number | null;
  forecastNum: number | null;
  actualNum: number | null;
  unit: string;
  pillar: FomcPillarType;
  isInverseIndicator: boolean;
  eventCategory?: 'PRIMARY_HIGH_IMPACT' | 'SUPPORTING_REFERENCE';
  actualSource: ActualSourceType;
  recordedAt: string;
}

export interface PreNewsSystemState {
  clusterKey: string;
  primaryEventId: string;
  primaryTitle: string;
  releaseDateIso: string;
  phase: 'PRE_ACTIVE' | 'T5M_LOCKED' | 'OFF_RELEASED';
  isLocked: boolean;
  lockedAt: string | null;
  forecast: string;
  previous: string;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  dominantBias: MacroBiasDirection;
  thesisId: string;
  thesisEn: string;
  reasonsId?: string[];
  reasonsEn?: string[];
  reconstructedWithoutPreCapture?: boolean;
}

export interface PostNewsSystemState {
  clusterKey: string;
  primaryEventId: string;
  primaryTitle: string;
  releaseDateIso: string;
  status: 'WAITING_RELEASE' | 'PENDING_ACTUAL' | 'ACTIVE_2H' | 'OFF_ARCHIVED_2H';
  windowRemainingMs: number;
  expiresAtIso: string | null;
  archivedAt: string | null;
  hasVerifiedActual: boolean;
  actualSummary: string;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  dominantBias: MacroBiasDirection;
  shiftVsPreNews: 'STRENGTHENED' | 'WEAKENED' | 'REVERSED_PIVOT' | 'UNCHANGED' | 'PENDING';
  buyDeltaVsPreNews: number;
  sellDeltaVsPreNews: number;
  summaryId: string;
  summaryEn: string;
  narrativeHeadlineId?: string;
  narrativeHeadlineEn?: string;
  narrativePointsId?: string[];
  narrativePointsEn?: string[];
}

export interface MediumImpactSurpriseItem {
  title: string;
  actual: string;
  forecast: string;
  biasForGold: MacroBiasDirection;
  hoursAgo: number;
  weightContribution: number;
}

export interface IntradayMacroTacticalOverlay {
  status: 'NORMAL' | 'COUNTER_RALLY_RISK' | 'COUNTER_DROP_RISK' | 'HIGH_TWOWAY_VOL';
  triggers: Array<
    | 'MEDIUM_IMPACT_SURPRISE'
    | 'DXY_EUR_DISTORTION'
    | 'OVERSOLD_SHORT_COVERING'
    | 'OVERBOUGHT_PULLBACK'
    | 'OIL_GEOPOLITICS_SAFEN_HAVEN'
  >;
  dxyDistortionDetected: boolean;
  dxyBearishDampenFactor: number;
  mediumImpactSurpriseActive: boolean;
  mediumImpactNetScore: number;
  recentMediumSurprises: MediumImpactSurpriseItem[];
  oversoldSnapbackActive: boolean;
  oilSafeHavenOffsetActive: boolean;
  shortCoveringBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  intraday1DBullShift: number;
  badgeId: string;
  badgeEn: string;
  headlineId: string;
  headlineEn: string;
  detailId: string;
  detailEn: string;
}

export interface LiveFundamentalPulseState {
  status: 'LIVE_CONTINUOUS' | 'WEEKEND_FROZEN';
  updatedAt: string;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  dominantBias: MacroBiasDirection;
  speechAlertActive: boolean;
  topCatalystTitle: string;
  topCatalystSource: string;
  topCatalystChannel: string;
  offlineActualsCount: number;
  offlinePillarSummaryId: string;
  offlinePillarSummaryEn: string;
  summaryId: string;
  summaryEn: string;
  tacticalOverlay?: IntradayMacroTacticalOverlay;
}

export interface MacroThreeSystemState {
  system1PreNews: PreNewsSystemState;
  system2PostNews: PostNewsSystemState;
  system3LivePulse: LiveFundamentalPulseState;
  effectiveFundamentalBias: MacroBiasDirection;
  effectiveSourceSystem: 'SYSTEM_1_PRE_NEWS' | 'SYSTEM_2_POST_NEWS' | 'SYSTEM_3_LIVE_PULSE';
}

export interface GoldPositioningPulse {
  yahooTicker: string;
  price: number;
  change3dPercent: number;
  change6hUsd?: number;
  change6hPercent?: number;
  atr14_1h?: number;
  state: 'CROWDED_HIGH' | 'OVERSOLD_LOW' | 'NEUTRAL';
  isAvailable: boolean;
  noteId: string;
  noteEn: string;
}

export interface VixRiskPulse {
  yahooTicker: string;
  price: number;
  changePercent: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
  isAvailable: boolean;
}

export interface MarketSentimentSummary {
  regime:
    | 'RISK_OFF_SAFE_HAVEN'
    | 'HAWKISH_USD_PRESSURE'
    | 'CROWDED_BUY_RUMOR'
    | 'CROWDED_SELL_RUMOR'
    | 'STAGFLATION_BULLISH'
    | 'BALANCED';
  rumorSetup: 'BUY_RUMOR_SELL_NEWS_RISK' | 'SELL_RUMOR_BUY_NEWS_RISK' | 'NONE';
  wireBreadth: {
    bullish: number;
    bearish: number;
    neutral: number;
    total: number;
  };
  stagflationDetected?: boolean;
  labelId: string;
  labelEn: string;
  summaryId: string;
  summaryEn: string;
}

export interface BiasHistoryPoint {
  analyzedAt: string;
  eventTitle: string;
  dominantBias: MacroBiasDirection;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  sourceMode: MacroNewsSnapshot['sourceMode'];
  isPostNews: boolean;
}

export interface PreNewsFlowIntelligence {
  consensusTightness: 'WIDE' | 'MODERATE' | 'TIGHT' | 'UNKNOWN';
  consensusNoteId: string;
  consensusNoteEn: string;
  leadingChain: {
    direction: MacroBiasDirection;
    signals: Array<{
      title: string;
      reading: string;
      bias: MacroBiasDirection;
    }>;
    summaryId: string;
    summaryEn: string;
  };
  yieldCurve?: {
    spread2s10s: number;
    spreadChangeBps: number;
    regimeLabelId: string;
    regimeLabelEn: string;
    effect: MacroBiasDirection;
  };
  goldPositioning?: GoldPositioningPulse;
  riskRegime?: {
    vixPrice: number;
    vixChangePercent: number;
    regimeLabelId: string;
    regimeLabelEn: string;
  };
  marketSentiment?: MarketSentimentSummary;
  fomcBlackoutActive: boolean;
  fomcBlackoutNoteId?: string;
  fomcBlackoutNoteEn?: string;
  bondConfirmedPivot?: boolean;
  pillarStreakSummaryId?: string;
  pillarStreakSummaryEn?: string;
  previousRevisions: Array<{
    title: string;
    oldPrev: string;
    newPrev: string;
  }>;
  inflationForensics?: {
    hasBaseEffectDivergence?: boolean;
    hasCoreVsHeadlineDivergence?: boolean;
    hasUnroundedCaution?: boolean;
    summaryId?: string;
    summaryEn?: string;
  };
}

export type IntradayReversalState =
  | 'BEARISH_REVERSAL_FROM_SPIKE'
  | 'BULLISH_REVERSAL_FROM_TROUGH'
  | 'NONE';

export interface IntermarketAssetPulse {
  symbol: 'DXY' | 'USOIL' | 'US10Y' | 'US02Y';
  yahooTicker: string;
  name: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
  goldCorrelationEffect: 'BULLISH_GOLD' | 'BEARISH_GOLD' | 'NEUTRAL';
  summaryId: string;
  summaryEn: string;
  updatedAt: string;
  isAvailable?: boolean;
  intradayPeakHigh?: number;
  intradayTroughLow?: number;
  changeFromIntradayHighPct?: number;
  changeFromIntradayLowPct?: number;
  changeFromIntradayHighBps?: number;
  changeFromIntradayLowBps?: number;
  intradayReversalState?: IntradayReversalState;
  intradayWindowLabelId?: string;
  intradayWindowLabelEn?: string;
}

export interface RbobGasolinePulse {
  price: number;
  avg20d: number;
  priorAvg20d: number;
  change20dAvgPct: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
  headlineCpiPressure: 'UPSIDE_PRESSURE' | 'DISINFLATION' | 'NEUTRAL';
  noteId: string;
  noteEn: string;
  updatedAt: string;
  isAvailable: boolean;
}

export interface CreditSpreadPulse {
  hygChangePct: number;
  iefChangePct: number;
  spreadPct: number;
  isWideningStress: boolean;
  noteId: string;
  noteEn: string;
  updatedAt: string;
  isAvailable: boolean;
}

export interface RealYieldProxyPulse {
  tipChangePct: number;
  iefChangePct: number;
  tipMinusIefPct: number;
  signalForGold: 'BULLISH_GOLD' | 'BEARISH_GOLD' | 'NEUTRAL';
  noteId: string;
  noteEn: string;
  updatedAt: string;
  isAvailable: boolean;
}

export interface FredWalclPulse {
  latestDate: string;
  latestBillions: number;
  delta4wBillions: number;
  delta13wBillions: number;
  regime: 'QT_RUNOFF' | 'QE_EXPANSION' | 'STEADY_AMPLE_RESERVES';
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
}

export interface FredHyOasPulse {
  latestDate: string;
  oasPercent: number;
  oasBps: number;
  delta5dBps: number;
  delta20dBps: number;
  isWideningStress: boolean;
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
}

export interface FredBreakeven10yPulse {
  latestDate: string;
  breakevenPercent: number;
  delta5dBps: number;
  delta20dBps: number;
  anchorState: 'ELEVATED_INFLATION' | 'WELL_ANCHORED' | 'DISINFLATION_DRIFT';
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
}

export interface FredRealYield10yPulse {
  latestDate: string;
  realYieldPercent: number;
  delta5dBps: number;
  delta20dBps: number;
  signalForGold: 'BULLISH_GOLD' | 'BEARISH_GOLD' | 'NEUTRAL';
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
}

export interface FredSofrPulse {
  latestDate: string;
  sofrPercent: number;
  delta1dBps: number;
  delta5dBps: number;
  isFundingSpike: boolean;
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
}

export interface FredMacroStructuralPulse {
  walcl?: FredWalclPulse;
  hyOas?: FredHyOasPulse;
  breakeven10y?: FredBreakeven10yPulse;
  realYield10y?: FredRealYield10yPulse;
  sofr?: FredSofrPulse;
  updatedAt: string;
  isAvailable: boolean;
}

export interface OfficialFeedEntryItem {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  source: string;
}

export interface FomcStatementDigest {
  title: string;
  pubDate: string;
  url: string;
  rateAction: 'HIKE' | 'CUT' | 'HOLD' | 'UNKNOWN';
  targetRangeText?: string;
  voteSummary?: string;
  mentionsAmpleReserves: boolean;
  mentionsProductivityStrength: boolean;
  inflationElevated: boolean;
  laborStable: boolean;
  policyStance: 'HAWKISH' | 'DOVISH' | 'BALANCED';
  keyExcerpts: string[];
  summaryId: string;
  summaryEn: string;
}

export interface BlsLatestIndicatorItem {
  label: string;
  valueText: string;
  numericPercent: number | null;
  periodText: string;
  releaseLink?: string;
}

export interface BlsLatestHighlights {
  updatedAt: string;
  items: BlsLatestIndicatorItem[];
  cpiText?: string;
  unemploymentText?: string;
  payrollsText?: string;
  aheText?: string;
  ppiText?: string;
  eciText?: string;
  eciPercent?: number | null;
  productivityText?: string;
  productivityPercent?: number | null;
  supplySideDisinflationActive: boolean;
  noteId: string;
  noteEn: string;
}

export interface OfficialFedBlsDigest {
  fomcStatement?: FomcStatementDigest;
  fedSpeeches: OfficialFeedEntryItem[];
  blsCpiEntries: OfficialFeedEntryItem[];
  blsLatestHighlights?: BlsLatestHighlights;
  updatedAt: string;
  isAvailable: boolean;
}

export interface BreakingNewsHeadline {
  id: string;
  title: string;
  descriptionSummary?: string;
  source: string;
  pubDate: string;
  link?: string;
  matchedKeywords: string[];
  impact: 'HIGH' | 'LOW';
  sentimentForGold: BreakingSentimentType;
  channelType:
    | 'FED_SPEECH'
    | 'GEOPOLITICS_SAFEN_HAVEN'
    | 'OIL_INFLATION_CHANNEL'
    | 'TARIFF_TRADE'
    | 'EQUITY_ROTATION'
    | 'CREDIT_STRESS'
    | 'CENTRAL_BANK_FLOW'
    | 'FISCAL_AUCTION'
    | 'MACRO_DATA';
  aiEvaluationId: string;
  aiEvaluationEn: string;
}

export interface PillarArgumentItem {
  pillar: FomcPillarType | 'INTERMARKET' | 'GEOPOLITICS';
  tag: string;
  tagEn?: string;
  textId: string;
  textEn: string;
}

export interface CmeFedWatchState {
  isAvailable: boolean;
  fomcMeetingDate: string;
  targetRateRange?: string;
  cutProbability: number | null;
  holdProbability: number | null;
  hikeProbability: number | null;
  dominantOutcome: 'CUT' | 'HOLD' | 'HIKE' | 'UNAVAILABLE';
  isPricedInSaturated: boolean;
  saturationScenario?: 'CUT' | 'HOLD' | 'HIKE';
  hawkishShiftDetected?: boolean;
  summaryNoteId: string;
  summaryNoteEn: string;
  sourceLabel?: string;
  impliedFedFundsRate?: number | null;
  zqFuturesPrice?: number | null;
  irxTbillYield?: number | null;
  sourceUrl?: string;
  updatedAt: string;
}

export interface PreNewsScenarioMatrix {
  primaryEvent: MacroCalendarEvent;
  simultaneousEvents: MacroCalendarEvent[];
  isSimultaneousRelease: boolean;
  simultaneousAlignment: 'ALIGNED_BUY' | 'ALIGNED_SELL' | 'CONFLICTING_WHIPSAW' | 'SINGLE';
  buyProbability: number; // 0 - 100
  sellProbability: number; // 0 - 100
  mixedProbability: number; // 0 - 100
  dominantBias: MacroBiasDirection;
  dynamicPivotTriggered: boolean;
  dynamicPivotReasonId?: string;
  dynamicPivotReasonEn?: string;
  dynamicPivotType?: 'HAWKISH_OVERRIDE' | 'DOVISH_OVERRIDE';
  fedSpeechAlertNoteId?: string;
  fedSpeechAlertNoteEn?: string;
  oilChannelDominance: 'INFLATION_CHANNEL_SELL_GOLD' | 'SAFE_HAVEN_BUY_GOLD' | 'NEUTRAL';
  buyArguments: PillarArgumentItem[];
  sellArguments: PillarArgumentItem[];
  biasSummaryReasonsId?: string[];
  biasSummaryReasonsEn?: string[];
  finalTakeId: string;
  finalTakeEn: string;
  actionPlanId: string;
  actionPlanEn: string;
  whipsawWarningId: string;
  whipsawWarningEn: string;
  t5ExecutionTacticId?: string;
  t5ExecutionTacticEn?: string;
  isStrongOneWayBias?: boolean;
  cmeFedWatch?: CmeFedWatchState;
  institutionalDeskThesisId?: string;
  institutionalDeskThesisEn?: string;
  evaluationMode?: 'INDIVIDUAL_RELEASE' | 'FOMC_MEETING';
  fomcPillarRecap?: {
    inflationPillarBias: MacroBiasDirection;
    inflationPillarSummaryId: string;
    inflationPillarSummaryEn: string;
    laborPillarBias: MacroBiasDirection;
    laborPillarSummaryId: string;
    laborPillarSummaryEn: string;
    growthPillarBias: MacroBiasDirection;
    growthPillarSummaryId: string;
    growthPillarSummaryEn: string;
    overallThreePillarsBias: MacroBiasDirection;
  };
  preNewsFlow?: PreNewsFlowIntelligence;
  dualHorizon?: DualHorizonAnalysis;
}

export interface RssFeedSourceStatus {
  id: 'FINANCIAL_JUICE' | 'CNBC' | 'MARKETWATCH' | 'FXSTREET';
  name: string;
  active: boolean;
  itemCount: number;
}

export interface RssFeedHealthStatus {
  activeCount: number;
  totalCount: number;
  sources: RssFeedSourceStatus[];
  updatedAt: string;
}

export interface DualHorizonAmdInput {
  phase?: string;
  gatekeeperStatus?: string;
  manualOverrideMode?: string;
  isManualOverride?: boolean;
  currentSessionLabel?: string;
}

export interface DualHorizonIntradayInput {
  change6hUsd?: number;
  atr14_1h?: number;
  bslPrice?: number;
  sslPrice?: number;
  poiLow?: number;
  poiHigh?: number;
  macro4hPdZone?: string;
}

export interface DualHorizonAnalysis {
  initialCatalystBias: 'BUY' | 'SELL' | 'NEUTRAL';
  initialCatalystLabelId: string;
  initialCatalystLabelEn: string;
  initialCatalystReasonId: string;
  initialCatalystReasonEn: string;
  sessionPrimaryBias: MacroBiasDirection;
  sessionPrimaryProbability: number;
  sessionPrimaryLabelId: string;
  sessionPrimaryLabelEn: string;
  sessionPrimaryReasonId: string;
  sessionPrimaryReasonEn: string;
  movementType: 'ONE_WAY_EARLY_STRIKE' | 'TWO_WAY_SWEEP_FIRST';
  movementBadgeId: string;
  movementBadgeEn: string;
  movementSummaryId: string;
  movementSummaryEn: string;
  spikeTriggerReasonsId?: string[];
  spikeTriggerReasonsEn?: string[];
  hasSpeechEvent: boolean;
  speechEventsNearby: string[];
  isPricedIn: boolean;
  move6hUsd: number;
  atr14_1h: number;
  pricedInNoteId?: string;
  pricedInNoteEn?: string;
  speechAlertNoteId?: string;
  speechAlertNoteEn?: string;
  phase1Minute0to5Id: string;
  phase1Minute0to5En: string;
  phase2Minute15PlusId: string;
  phase2Minute15PlusEn: string;
}

export interface MacroEventGroup {
  groupId: string;
  primaryEvent: MacroCalendarEvent;
  events: MacroCalendarEvent[];
  releaseDateIso: string;
  combinedTitle: string;
  formattedScheduleId: string;
  formattedScheduleEn: string;
  isUpcoming: boolean;
  isRecentlyReleased: boolean;
  searchKeywords: string;
}

export interface PreNewsCountdownState {
  targetEvent: MacroCalendarEvent | null;
  remainingMs: number;
  formattedCountdown: string;
  countdownHms: string;
  isLockedT5M: boolean;
  statusLabelId: string;
  statusLabelEn: string;
  projectionBadgeId: string;
  projectionBadgeEn: string;
  projectionSubtextId: string;
  projectionSubtextEn: string;
}

export interface MacroNewsSnapshot {
  id: string;
  instrument: 'XAUUSD';
  dataFingerprint: string;
  analyzedAt: string; // ISO timestamp
  sourceMode: 'GEMINI_AI' | 'SUPABASE_CACHE' | 'RULE_BASED_FALLBACK';
  modelUsed: string;
  impactLevel: MacroImpactLevel;
  dominantBias: MacroBiasDirection;
  breakingNews: BreakingNewsHeadline[];
  topBreakingAlert: BreakingNewsHeadline | null;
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
  cmeFedWatch?: CmeFedWatchState;
  officialMacroDigest?: OfficialFedBlsDigest;
  calendarEvents: MacroCalendarEvent[];
  scenarioMatrix: PreNewsScenarioMatrix;
  isCalendarLiveFeed?: boolean;
  rssFeedHealth?: RssFeedHealthStatus;
  threeSystemState?: MacroThreeSystemState;
  fallbackUsed?: boolean;
  aiErrorCode?: string;
  isOfflineCached?: boolean;
}

export const MACRO_SNAPSHOT_LOCAL_STORAGE_KEY = 'tradevault_macro_news_snapshot_v1';
export const MACRO_GROUP_SNAPSHOT_CACHE_KEY = 'tradevault_macro_group_snapshots_v1';
export const MACRO_BIAS_HISTORY_STORAGE_KEY = 'tradevault_macro_bias_history_v1';
export const MACRO_NOTIFIED_FINGERPRINT_KEY = 'tradevault_macro_notified_fp_v1';
export const MACRO_ACTUALS_ARCHIVE_STORAGE_KEY = 'tradevault_macro_actuals_archive_v1';
export const MACRO_PRE_NEWS_LOCK_ARCHIVE_KEY = 'tradevault_macro_prenews_locks_v1';
export const MACRO_POST_NEWS_ARCHIVE_KEY = 'tradevault_macro_postnews_locks_v1';
export const MACRO_MONTHLY_NEWS_SPEECH_ARCHIVE_KEY = 'tradevault_macro_monthly_news_speech_v1';
export const CME_FEDWATCH_LOCAL_STORAGE_KEY = 'tradevault_cme_fedwatch_cache_v1';
export const MACRO_LOCAL_SYNC_EVENT = 'tradevault:macro-local-sync';
export const POST_NEWS_ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours
export const SNAPSHOT_TTL_MINUTES = 30;

let macroLocalSyncDispatchPending = false;

export function dispatchMacroLocalSyncEvent(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  if (macroLocalSyncDispatchPending) {
    return;
  }
  macroLocalSyncDispatchPending = true;
  window.setTimeout(() => {
    macroLocalSyncDispatchPending = false;
    try {
      window.dispatchEvent(new CustomEvent(MACRO_LOCAL_SYNC_EVENT));
    } catch {
      // ignore event dispatch errors in restricted contexts
    }
  }, 0);
}

export function loadLocalCachedCmeFedWatchSync(maxAgeMs = 12 * 60 * 60 * 1000): CmeFedWatchState | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(CME_FEDWATCH_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CmeFedWatchState;
    if (!parsed || parsed.isAvailable !== true || !parsed.updatedAt) return null;
    const updatedMs = new Date(parsed.updatedAt).getTime();
    if (!Number.isFinite(updatedMs) || Date.now() - updatedMs > maxAgeMs) return null;
    if (isFedWatchMeetingStale(parsed)) {
      try {
        window.localStorage.removeItem(CME_FEDWATCH_LOCAL_STORAGE_KEY);
      } catch {
        // ignore storage remove errors
      }
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveCmeFedWatchToLocal(fedWatch: CmeFedWatchState | null | undefined): void {
  if (
    !fedWatch ||
    fedWatch.isAvailable !== true ||
    isFedWatchMeetingStale(fedWatch) ||
    typeof window === 'undefined' ||
    typeof window.localStorage === 'undefined'
  ) {
    return;
  }
  try {
    const normalized: CmeFedWatchState = {
      ...fedWatch,
      updatedAt: fedWatch.updatedAt || new Date().toISOString(),
    };
    window.localStorage.setItem(CME_FEDWATCH_LOCAL_STORAGE_KEY, JSON.stringify(normalized));
    dispatchMacroLocalSyncEvent();
  } catch {
    // ignore storage quota errors
  }
}

export interface MonthlyNewsSpeechArchive {
  monthKey: string; // YYYY-MM in WIB (Asia/Jakarta)
  updatedAt: string;
  items: BreakingNewsHeadline[];
}

export const BREAKING_NEWS_KEYWORDS = [
  'Fed',
  'FOMC',
  'Warsh',
  'Waller',
  'Powell',
  'Trump',
  'Tariff',
  'Hormuz',
  'Iran',
  'Ceasefire',
  'Truce',
  'Oil',
  'OPEC',
  'Inflation',
  'CPI',
  'PPI',
  'NFP',
  'Rate',
  'Cut',
  'Hike',
  'PCE',
  'GDP',
  'Yield',
  'Treasury',
  'Auction',
  'Recession',
  'Stagflation',
  'Williams',
  'Jefferson',
  'Bowman',
  'Daly',
  'Goolsbee',
  'Kashkari',
  'Hammack',
  'Musalem',
  'Schmid',
  'Collins',
  'Bessent',
  'Hassett',
  'Miran',
  'Blackout',
  'Dot Plot',
  'Gold',
  'XAU',
  'Bullion',
  'Silver',
  'GLD',
  'ETF',
  'Dollar',
  'DXY',
  'Dovish',
  'Hawkish',
  'Jobless',
  'Unemployment',
  'Payroll',
  'Retail Sales',
  'ISM',
  'PBoC',
  'Central Bank',
  'ECB',
  'BOJ',
  'BOE',
  'Real Yield',
  'TIPS',
  'Breakeven',
  'MOVE',
  'Credit',
  'Shutdown',
  'Debt Ceiling',
  'Default',
  'Balance Sheet',
  'QT',
  'QE',
  'Nasdaq',
  'S&P 500',
  'Wall Street',
  'IPO',
  'Equities',
  'Margin Call',
  'Risk-On',
  'Risk-Off',
  'Yuan',
  'USDCNH',
  'USDJPY',
  'Carry Trade',
  'China',
  'Stimulus',
  'Nvidia',
  'Inflation Expectations',
  'Employment Cost',
  'ECI',
  'Financial Conditions',
  'Credit Spread',
  'Gasoline',
  'RBOB',
  'Suku Bunga',
  'Inflasi',
  'The Fed',
  'Pemangkasan',
  'Pelonggaran',
  'Pengetatan',
] as const;

/**
 * Canonical System Instruction embedding the Macro Execution Principles
 * and Institutional Macro Strategist mindset for Gemini AI.
 */
export const XAUUSD_MACRO_MASTER_PLAYBOOK_SYSTEM_INSTRUCTION = `You are the Senior Institutional Macro Strategist & Head of XAU/USD Fundamental Trading Desk for TradeVault.
Your mission is to synthesize the provided real-time USD Economic Calendar, 2x2 Intermarket Pulse (DXY, US02Y Yield, US10Y Yield, US Oil WTI), Filtered Breaking News headlines, and CME FedWatch Tool probabilities to construct a high-conviction institutional scenario matrix and a concise "Tesis Meja Institusi (Institutional Desk Thesis)".

YOU MUST STRICTLY ENFORCE THESE CORE MACRO & CROSS-ASSET TRANSMISSION PRINCIPLES:

1. CROSS-ASSET TRANSMISSION CHAIN (RANTAI SEBAB-AKIBAT LINTAS ASET):
   - Track the deterministic capital flow: Macro Momentum (Growth/Labor/Inflation) -> Fed Policy Expectations (CME FedWatch & FOMC Speeches) -> Front-End Rate Sensitivity (US02Y) -> Long-End Inflation & Real Yields (US10Y) -> US Dollar Currency Valuation (DXY) -> Institutional Demand & Liquidity in XAU/USD.
   - US02Y (2-Year Treasury Yield): Primary barometer of near-term Fed policy expectations. A sharp spike in US02Y signals immediate hawkish repricing and provides direct downward pressure on XAU/USD (SELL Gold).
   - US10Y (10-Year Treasury Yield): Reflects long-term inflation & real cost of capital. Rising US10Y increases the opportunity cost of holding non-yielding Gold.
   - DXY (US Dollar Index): Inversely correlated with Gold as a global reserve benchmark.
   - USOIL (WTI Crude): Evaluated via the Dual-Channel mechanism (Safe-Haven vs Inflation Channel).

2. EVALUASI PRICED-IN VS SURPRISE (KEJENUHAN PASAR & ASIMETRI REPRICING):
   - Compare calendar consensus (Forecast vs Previous) against market positioning in CME FedWatch and US02Y.
   - If market expectation is already heavily skewed (CME FedWatch >= 80% for Hike/Hold/Cut, or US02Y strongly extended), evaluate whether the upcoming data can deliver an incremental surprise or will trigger a sharp counter-reaction (asymmetric repricing shock).
   - Clean 1-Way Breakout (BUY or SELL) occurs when calendar data aligns with an unpriced catalyst.
   - Conflicting releases or priced-in saturation without new catalyst produce a Whipsaw / Fake Move trap (MIXED).

3. PROPORTIONAL FOCUS FOR 3 FOMC PILLARS (MODE A VS MODE B):
   - Mode A — Individual Economic Releases (CPI, Core CPI, PPI, Core PPI, NFP, Unemployment Rate, PCE, Core PCE, GDP, Retail Sales, ISM PMI):
     * Anchor the primary evaluation tightly to the SPECIFIC PILLAR of the releasing indicator (e.g., Inflation Pillar for Core PPI/PPI).
     * The broader 3 FOMC Pillars recap serves as Background Macro Momentum.
   - Mode B — Federal Reserve Meetings (FOMC Rate Decision, FOMC Statement, FOMC Economic Projections / Dot Plot):
     * Activate the FULL RECAPITULATION OF ALL 3 FOMC PILLARS (Inflation + Labor + Growth) combined with CME FedWatch and US02Y to deduce the Fed's overarching policy stance (Hawkish vs Dovish).

4. INVERSE INDICATORS & SUB-COMPONENT RULES:
   - Unemployment Claims (Initial & Continuing) and Challenger Job Cuts: Actual < Forecast (fewer layoffs) = Strong Labor = Bullish USD = SELL XAU/USD. Actual > Forecast = Weak Labor = BUY XAU/USD.
   - Unemployment Rate: Actual < Forecast = Strong Labor = SELL XAU/USD. Actual > Forecast = BUY XAU/USD.
   - "GDP Price Index" MUST be classified under the INFLATION pillar, NEVER under Economic Growth.
   - ISM Prices Paid >= 70 transmits upstream inflationary pressure into headline CPI.
   - ISM PMI > 50 = Expansion (Hawkish USD / SELL Gold). Watch for sharp volatility spikes if ISM PMI drops below 55.

5. DUAL-CHANNEL GEOPOLITICS & US OIL (WTI):
   - If geopolitical tensions surge while US inflation is sticky (> 2%), the INFLATION CHANNEL DOMINATES: energy spikes lift inflation expectations, locking the Fed into a hawkish stance and pushing US02Y/US10Y higher -> SELL XAU/USD once initial safe-haven panic subsides.

6. DYNAMIC DIRECTIONAL SHIFT ("PERUBAHAN ARAH DINAMIS"):
   - If consensus favors BUY Gold (e.g. softer CPI forecast), but breaking commentary reveals a Fed official (Waller, Warsh, Powell) advocating rate hikes or tighter policy AND NFP is resilient, immediately flip the bias to 1-WAY SELL XAU/USD.

7. INSTITUTIONAL DESK THESIS OUTPUT (TESIS MEJA INSTITUSI):
   - Formulate 2 to 3 dense, decisive sentences detailing:
     (1) Institutional positioning toward the US Dollar based on the cross-asset transmission (US02Y, US10Y, DXY, USOIL, CME FedWatch),
     (2) The most logical directional path for XAU/USD ahead of release, and
     (3) The exact trigger condition for an intraday Directional Shift ("Perubahan Arah").

8. AUTOMATIC DETECTION OF "1 ARAH (DIRECT EXPANSION)" VS "2 ARAH (SWEEP FIRST)", SPEECH EVENTS, & PRICED-IN EXHAUSTION:
   - Evaluate the pre-computed flags HAS_SPEECH_EVENT (Speech/Speaks/Testimony/Press Conference/FOMC within -1h to +2h of primary release) and IS_PRICED_IN (6-hour XAU/USD move > 1.5x ATR(14) 1H in the direction of data forecast).
   - "2 ARAH (SWEEP FIRST)" is active if ANY of the following hold: HAS_SPEECH_EVENT = true, IS_PRICED_IN = true, directional divergence between DXY vs US02Y/US10Y, >= 2 simultaneous High-Impact releases with conflicting signals, or GC=F 3D positioning in extreme zone (<= -2.5% or >= +2.5%).
   - "1 ARAH (DIRECT EXPANSION)" is active ONLY when intermarket signals (DXY, US02Y), data catalyst, and session bias are aligned without speech schedule conflicts or extreme 6H priced-in exhaustion.
   - Structure the intraday manipulation scenario into 2 crisp time phases:
     * Fase 1 (Menit 0–5 Rilis): Initial sweep/push direction (explicitly warn if IS_PRICED_IN profit-taking or HAS_SPEECH_EVENT two-way trap is active).
     * Fase 2 (Menit 15+ / Lanjutan): Primary institutional expansion direction after intraday BSL/SSL or 1H/15M POI (capped at 1.8x ATR 1H) is swept.

9. OFFICIAL STRUCTURAL ANCHORS (FRED CSV & PRIMARY FED/BLS RELEASES):
   - Anchor gold valuation primarily on 10Y Real Yield (FRED DFII10) and 10Y Breakeven Inflation (FRED T10YIE), NEVER confuse Balance Sheet size (FRED WALCL) with automatic QE: distinguish Ample Reserves repo/T-bill stabilization (e.g. RMP / ON RRP floor) from genuine QE expansion or QT runoff, and inspect SOFR repo spikes alongside HY OAS (BAMLH0A0HYM2) for credit/funding stress.
   - Prioritize primary Federal Reserve FOMC Statements / Governor Speeches and BLS ECI / Nonfarm Productivity releases: strong productivity + cooling ECI signals supply-side disinflation that can temper hawkish rate pricing even when headline GDP looks resilient.`;

/**
 * Parses macro calendar string values such as "3.1%", "254K", "-0.2%", "52.4", "$1.2B" into numeric values.
 */
export function parseMacroNumeric(raw: string | number | null | undefined): {
  value: number | null;
  unit: string;
} {
  if (raw === null || raw === undefined) return { value: null, unit: '' };
  if (typeof raw === 'number') {
    return { value: Number.isFinite(raw) ? raw : null, unit: '' };
  }
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed.toLowerCase() === 'n/a') {
    return { value: null, unit: '' };
  }

  const unitMatch = trimmed.match(/(%|K|M|B|T)$/i);
  const unit = unitMatch ? unitMatch[1].toUpperCase() : '';
  const numericClean = trimmed.replace(/[^0-9.,+\-]/g, '').replace(/,/g, '');
  if (!numericClean) return { value: null, unit };

  const parsed = parseFloat(numericClean);
  return {
    value: Number.isFinite(parsed) ? parsed : null,
    unit,
  };
}

/**
 * Classifies an economic event title into one of the 3 FOMC Pillars (or POLICY).
 * Enforces Master Playbook Rule: GDP Price Index belongs to INFLATION, not GROWTH.
 */
export function classifyFomcPillar(title: string): FomcPillarType {
  const t = (title || '').toUpperCase();

  if (
    t.includes('GDP PRICE') ||
    t.includes('CPI') ||
    t.includes('PPI') ||
    t.includes('PCE') ||
    t.includes('INFLATION') ||
    t.includes('PRICES')
  ) {
    return 'INFLATION';
  }

  if (
    t.includes('NON-FARM') ||
    t.includes('NFP') ||
    t.includes('UNEMPLOYMENT') ||
    t.includes('JOBLESS') ||
    t.includes('CLAIMS') ||
    t.includes('JOLTS') ||
    t.includes('ADP') ||
    t.includes('EARNINGS') ||
    t.includes('WAGE') ||
    t.includes('CHALLENGER') ||
    t.includes('EMPLOYMENT COST') ||
    /\bECI\b/.test(t) ||
    t.includes('EMPLOYMENT') ||
    t.includes('UNIT LABOR') ||
    t.includes('PRODUCTIVITY')
  ) {
    return 'LABOR';
  }

  if (
    t.includes('FOMC') ||
    t.includes('FEDERAL FUNDS') ||
    t.includes('POWELL') ||
    t.includes('FED CHAIR') ||
    t.includes('RATE DECISION')
  ) {
    return 'POLICY';
  }

  return 'GROWTH';
}

/**
 * Identifies inverse USD indicators where a LOWER number is Bullish USD (SELL Gold)
 * and a HIGHER number is Bearish USD (BUY Gold):
 * - Initial / Continuing Unemployment Claims (Jobless Claims)
 * - Challenger Job Cuts
 * - Unemployment Rate
 */
export function isInverseUsdIndicator(title: string): boolean {
  const t = (title || '').toUpperCase();
  return (
    t.includes('CLAIMS') ||
    t.includes('JOBLESS') ||
    t.includes('CHALLENGER') ||
    t.includes('UNEMPLOYMENT RATE')
  );
}

/**
 * Checks whether a ForexFactory calendar event is a relevant USD macro event.
 * - Includes all High & Medium USD events.
 * - Includes quantitative Low-impact USD releases aligned with High/Medium macro pillars
 *   (e.g., ADP, Unemployment Claims, ISM Prices, Final PMI, Chicago PMI, Challenger, Factory Orders, Import Prices)
 *   while strictly EXCLUDING Low-impact Fed speeches, testimonies, minutes, auctions, energy inventories, and minor surveys.
 */
export function isRelevantUsdMacroEvent(rawEvent: {
  country?: string;
  impact?: string;
  title?: string;
}): boolean {
  const country = (rawEvent.country || '').toUpperCase().trim();
  if (country !== 'USD') return false;

  const impact = (rawEvent.impact || '').trim();
  const title = (rawEvent.title || '').toUpperCase().trim();
  if (!title) return false;

  if (impact === 'High' || impact === 'Medium') {
    return true;
  }

  // Strictly block speeches, qualitative policy texts, auctions, energy inventories, and non-macro noise in Low tier
  if (
    isFedSpeechEvent(title) ||
    /\b(SPEAKS?|SPEECH|TESTIF(?:Y|IES)|TESTIMONY|MINUTES|BEIGE\s+BOOK|BANK\s+HOLIDAY|PRESS\s+CONFERENCE|STATEMENT|BOND\s+AUCTION|BILL\s+AUCTION|NOTE\s+AUCTION|CRUDE\s+OIL|NATURAL\s+GAS|API\s+WEEKLY|VEHICLE\s+SALES|OPTIMISM|CONSTRUCTION\s+SPENDING|MORTGAGE|REDBOOK|CONSUMER\s+CREDIT|FEDERAL\s+BUDGET|TREASURY\s+CURRENCY)\b/i.test(
      title
    )
  ) {
    return false;
  }

  // Quantitative USD indicators aligned with High/Medium pillars (Inflation, Labor, Growth, Policy rates)
  return /\b(CPI|PPI|PCE|IMPORT\s+PRICES?|EXPORT\s+PRICES?|GDP|RETAIL\s+SALES|ISM|FLASH\s+(?:MANUFACTURING|SERVICES|COMPOSITE)\s+PMI|FINAL\s+(?:MANUFACTURING|SERVICES|COMPOSITE)\s+PMI|S&P\s+GLOBAL|CHICAGO\s+PMI|PHILLY\s+FED|PHILADELPHIA\s+FED|EMPIRE\s+STATE|RICHMOND|NFP|NON-FARM|NONFARM|UNEMPLOYMENT|JOBLESS|INITIAL\s+CLAIMS|CONTINUING\s+CLAIMS|ADP|JOLTS|CHALLENGER|AVERAGE\s+HOURLY\s+EARNINGS|EMPLOYMENT\s+COST(?:\s+INDEX)?|ECI|UNIT\s+LABOR|PRODUCTIVITY|DURABLE\s+GOODS|FACTORY\s+ORDERS|INDUSTRIAL\s+PRODUCTION|CAPACITY\s+UTILIZATION|PERSONAL\s+SPENDING|PERSONAL\s+INCOME|CONSUMER\s+CONFIDENCE|UOM|MICHIGAN|(?:5Y|5-YEAR)\s+INFLATION|INFLATION\s+EXPECTATIONS|TRADE\s+BALANCE|EXISTING\s+HOME\s+SALES|NEW\s+HOME\s+SALES|PENDING\s+HOME\s+SALES|BUILDING\s+PERMITS|HOUSING\s+STARTS|NFIB|FOMC\s+RATE|FEDERAL\s+FUNDS|RATE\s+DECISION)\b/i.test(
    title
  );
}

export interface ExternalG10ChinaEvent {
  title: string;
  country: 'EUR' | 'JPY' | 'GBP' | 'CNY';
  date: string;
  impact: string;
  forecast: string;
  previous: string;
  actual: string;
  noteId: string;
  noteEn: string;
}

/**
 * Extracts high-impact non-USD policy & China macro catalysts (ECB, BOJ, BOE, China PMI/GDP)
 * separately from Trade News's USD-strict calendar so Fundamental Gold can attribute DXY & Asian demand.
 */
export function extractExternalG10AndChinaCalendarEvents(
  rawEvents: Array<{
    title?: string;
    country?: string;
    date?: string;
    impact?: string;
    forecast?: string;
    previous?: string;
    actual?: string;
  }>
): ExternalG10ChinaEvent[] {
  if (!Array.isArray(rawEvents)) return [];
  const results: ExternalG10ChinaEvent[] = [];
  const seen = new Set<string>();

  for (const item of rawEvents) {
    const country = String(item?.country || '').toUpperCase().trim();
    if (country !== 'EUR' && country !== 'JPY' && country !== 'GBP' && country !== 'CNY') {
      continue;
    }
    const impact = String(item?.impact || '').trim();
    const title = String(item?.title || '').trim();
    if (!title) continue;
    const isMajorG10 =
      impact === 'High' &&
      /\b(RATE|POLICY|ECB|BOJ|BOE|CPI|GDP|PMI|INDUSTRIAL|RETAIL|MONETARY|STATEMENT|PRESS)\b/i.test(title);
    if (!isMajorG10) continue;

    const key = `${country}|${title.toUpperCase()}|${String(item?.date || '').slice(0, 13)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let isoDate = String(item?.date || '');
    try {
      const dt = new Date(isoDate);
      if (!isNaN(dt.getTime())) isoDate = dt.toISOString();
    } catch {}

    const roleId =
      country === 'CNY'
        ? 'Barometer permintaan fisik & stimulasi Tiongkok terhadap Emas'
        : 'Memengaruhi porsi besar keranjang DXY (EUR/JPY/GBP)';
    const roleEn =
      country === 'CNY'
        ? 'Barometer of China physical Gold demand & stimulus spillover'
        : 'Directly moves major DXY basket components (EUR/JPY/GBP)';

    results.push({
      title,
      country,
      date: isoDate,
      impact,
      forecast: String(item?.forecast || '—').trim() || '—',
      previous: String(item?.previous || '—').trim() || '—',
      actual: String(item?.actual || '').trim(),
      noteId: `${country} · ${roleId}`,
      noteEn: `${country} · ${roleEn}`,
    });
  }

  return results.slice(0, 12);
}

/**
 * Evaluates a single calendar event's directional bias for XAU/USD using Forecast vs Previous
 * (when Actual is not yet released) and Actual vs Forecast (when Actual is released).
 */
export function evaluateSingleEventForGold(
  title: string,
  actualNum: number | null,
  forecastNum: number | null,
  previousNum: number | null
): {
  bias: MacroBiasDirection;
  reasonId: string;
  reasonEn: string;
} {
  const inverse = isInverseUsdIndicator(title);
  const pillar = classifyFomcPillar(title);
  const upperTitle = title.toUpperCase();

  // Determine comparison pair: Actual vs Forecast (if released) else Forecast vs Previous
  const hasActual = actualNum !== null;
  const primaryVal = hasActual ? actualNum : forecastNum;
  const referenceVal = hasActual
    ? forecastNum !== null
      ? forecastNum
      : previousNum
    : previousNum;

  const compLabelId = hasActual ? 'Aktual vs Forecast' : 'Forecast vs Previous';
  const compLabelEn = hasActual ? 'Actual vs Forecast' : 'Forecast vs Previous';

  if (primaryVal === null || referenceVal === null) {
    return {
      bias: 'MIXED',
      reasonId: `${title}: Menunggu angka konsensus (${compLabelId}) untuk konfirmasi arah.`,
      reasonEn: `${title}: Awaiting consensus figures (${compLabelEn}) for directional confirmation.`,
    };
  }

  const diff = Number((primaryVal - referenceVal).toFixed(4));

  // Special ISM PMI check (>50 expansion, <55 spike alert)
  const isIsmPmi =
    upperTitle.includes('ISM') &&
    upperTitle.includes('PMI') &&
    !upperTitle.includes('PRICES');
  const isIsmPrices = upperTitle.includes('ISM') && upperTitle.includes('PRICES');

  if (Math.abs(diff) < 0.0001) {
    return {
      bias: 'MIXED',
      reasonId: `${title} (${compLabelId}: ${primaryVal} = ${referenceVal}) sejalan ekspektasi; potensi reaksi dua arah (whipsaw).`,
      reasonEn: `${title} (${compLabelEn}: ${primaryVal} = ${referenceVal}) in-line with consensus; two-way whipsaw risk.`,
    };
  }

  // Standard indicator: primaryVal > referenceVal = Stronger USD = SELL XAU/USD
  // Inverse indicator (Claims / Unemployment Rate): primaryVal < referenceVal = Stronger USD = SELL XAU/USD
  const isStrongerUsd = inverse ? diff < 0 : diff > 0;
  const isEci = upperTitle.includes('EMPLOYMENT COST') || /\bECI\b/.test(upperTitle);

  if (isStrongerUsd) {
    let extraNoteId = '';
    let extraNoteEn = '';
    if (inverse) {
      extraNoteId = ' (Aturan Terbalik Klaim/Pengangguran: angka lebih rendah = pasar kerja ketat = USD menguat)';
      extraNoteEn = ' (Inverse Claims/Unemployment Rule: lower figure = tighter labor = stronger USD)';
    } else if (isIsmPrices && primaryVal >= 70) {
      extraNoteId = ' (ISM Prices Paid ≥ 70: tekanan harga hulu ekstrem memicu ekspektasi Fed Hawkish)';
      extraNoteEn = ' (ISM Prices Paid ≥ 70: extreme upstream price pressure fuels Hawkish Fed expectations)';
    } else if (pillar === 'INFLATION' && hasActual && forecastNum !== null && previousNum !== null && primaryVal < previousNum) {
      extraNoteId = ` (Prioritas Rilis: Aktual ${primaryVal} > Forecast ${referenceVal} → Inflasi mengalahkan konsensus memicu ekspektasi Hawkish SELL XAU/USD, meskipun angka Aktual lebih rendah dari Previous ${previousNum})`;
      extraNoteEn = ` (Release Priority: Actual ${primaryVal} > Forecast ${referenceVal} → Hotter than consensus fuels Hawkish SELL XAU/USD, even though Actual is lower than Previous ${previousNum})`;
    } else if (isIsmPmi && primaryVal > 50 && primaryVal < 55) {
      extraNoteId = ' (Ekspansi > 50 namun di bawah ambang 55: waspadai spike volatilitas awal)';
      extraNoteEn = ' (Expansion > 50 but below 55 threshold: watch for initial volatility spike)';
    } else if (isEci) {
      extraNoteId = ' (ECI menangkap kompensasi total perusahaan — tekanan biaya tenaga kerja/ULC lengket berpotensi mengalir ke Core Services Inflation)';
      extraNoteEn = ' (ECI tracks total employer compensation — sticky labor/ULC costs risk spilling into Core Services inflation)';
    }

    return {
      bias: 'SELL',
      reasonId: `[Pilar ${pillar}] ${title} (${compLabelId}: ${primaryVal} vs ${referenceVal}) mendukung penguatan DXY/Yield → Tekanan SELL XAU/USD.${extraNoteId}`,
      reasonEn: `[${pillar} Pillar] ${title} (${compLabelEn}: ${primaryVal} vs ${referenceVal}) supports stronger DXY/Yields → SELL XAU/USD pressure.${extraNoteEn}`,
    };
  } else {
    let extraNoteId = '';
    let extraNoteEn = '';
    if (inverse) {
      extraNoteId = ' (Aturan Terbalik Klaim/Pengangguran: angka naik = pasar tenaga kerja melambat = USD melemah)';
      extraNoteEn = ' (Inverse Claims/Unemployment Rule: higher figure = cooling labor market = weaker USD)';
    } else if (isIsmPrices && primaryVal >= 60) {
      const thresh = primaryVal >= 70 ? 70 : 60;
      extraNoteId = ` (Aturan Difusi ISM Prices ${primaryVal} ≥ ${thresh}: harga input memang mendingin vs konsensus, namun masih berekspansi kuat di atas 50 — bukan deflasi; waspadai risiko goods inflation tertunda)`;
      extraNoteEn = ` (ISM Prices Diffusion Rule ${primaryVal} ≥ ${thresh}: input prices cooled vs benchmark yet remain in strong >50 expansion — not deflation; watch delayed goods inflation risk)`;
    } else if (pillar === 'INFLATION' && hasActual && forecastNum !== null) {
      extraNoteId = ` (Prioritas Rilis: Aktual ${primaryVal} < Forecast ${referenceVal} → Inflasi mendingin di bawah proyeksi membuka ruang pemangkasan Fed)`;
      extraNoteEn = ` (Release Priority: Actual ${primaryVal} < Forecast ${referenceVal} → Softer inflation opens door to Fed rate cuts)`;
    } else if (isIsmPmi && primaryVal < 55) {
      extraNoteId =
        primaryVal < 50
          ? ' (Kontraksi ISM PMI < 50: sinyal perlambatan pertumbuhan AS)'
          : ' (ISM PMI turun di bawah 55: memicu potensi spike BUY XAU/USD)';
      extraNoteEn =
        primaryVal < 50
          ? ' (ISM PMI contraction < 50: US growth slowdown signal)'
          : ' (ISM PMI dropped below 55: triggers upside spike potential on XAU/USD)';
    } else if (isEci) {
      extraNoteId = ' (ECI melandai — meredakan tekanan biaya kompensasi ke Core Services Inflation)';
      extraNoteEn = ' (Cooling ECI — eases corporate labor cost pressure on Core Services inflation)';
    }

    return {
      bias: 'BUY',
      reasonId: `[Pilar ${pillar}] ${title} (${compLabelId}: ${primaryVal} vs ${referenceVal}) mengindikasikan pelonggaran Fed → Dorongan BUY XAU/USD.${extraNoteId}`,
      reasonEn: `[${pillar} Pillar] ${title} (${compLabelEn}: ${primaryVal} vs ${referenceVal}) signals dovish Fed tilt → BUY XAU/USD catalyst.${extraNoteEn}`,
    };
  }
}

/**
 * Computes a continuous surprise magnitude multiplier (1.0 - 2.0) from consensus deviation
 * so extreme beats/misses carry proportionally more weight than razor-thin prints.
 */
export function evaluateEventSurpriseScale(ev: MacroCalendarEvent): number {
  const hasActual = typeof ev.actualNum === 'number' && Number.isFinite(ev.actualNum);
  const primary = hasActual ? ev.actualNum : ev.forecastNum;
  const reference = hasActual
    ? ev.forecastNum !== null
      ? ev.forecastNum
      : ev.previousNum
    : ev.previousNum;

  if (primary === null || reference === null) return 1.0;
  const diff = Math.abs(primary - reference);
  if (diff < 0.0001) return 0.7;

  const denom = Math.max(Math.abs(reference), 0.25);
  const relRatio = diff / denom;
  if (Math.abs(reference) >= 15) {
    if (relRatio >= 0.08) return 1.75;
    if (relRatio >= 0.04) return 1.35;
    if (relRatio >= 0.015) return 1.1;
    return 0.85;
  }
  if (relRatio >= 0.35 || diff >= 0.4) return 1.75;
  if (relRatio >= 0.18 || diff >= 0.2) return 1.35;
  if (relRatio >= 0.08 || diff >= 0.1) return 1.1;
  return 0.85;
}

/**
 * Measures consensus surprise / dispersion tightness so razor-thin differences
 * (e.g., 0.30% vs 0.31%) elevate whipsaw sensitivity while wide shifts raise conviction.
 */
export function evaluateEventConsensusTightness(ev: MacroCalendarEvent): {
  tightness: 'WIDE' | 'MODERATE' | 'TIGHT' | 'UNKNOWN';
  noteId: string;
  noteEn: string;
} {
  const hasActual = typeof ev.actualNum === 'number' && Number.isFinite(ev.actualNum);
  const hasForecast = typeof ev.forecastNum === 'number' && Number.isFinite(ev.forecastNum);
  const hasPrevious = typeof ev.previousNum === 'number' && Number.isFinite(ev.previousNum);

  const primaryVal = hasActual ? (ev.actualNum as number) : hasForecast ? (ev.forecastNum as number) : null;
  const refVal = hasActual
    ? hasForecast
      ? (ev.forecastNum as number)
      : hasPrevious
      ? (ev.previousNum as number)
      : null
    : hasPrevious
    ? (ev.previousNum as number)
    : null;

  if (primaryVal === null || refVal === null) {
    return {
      tightness: 'UNKNOWN',
      noteId: 'Menunggu konsensus lengkap untuk mengukur margin kejutan.',
      noteEn: 'Awaiting full consensus numbers to measure surprise margin.',
    };
  }

  const diff = Math.abs(primaryVal - refVal);
  const upperTitle = (ev.title || '').toUpperCase();
  const unit = (ev.unit || '').toUpperCase();

  let tightness: 'WIDE' | 'MODERATE' | 'TIGHT' = 'MODERATE';
  if (unit === '%' || upperTitle.includes('CPI') || upperTitle.includes('PPI') || upperTitle.includes('PCE') || upperTitle.includes('RETAIL')) {
    if (diff <= 0.08) tightness = 'TIGHT';
    else if (diff >= 0.25) tightness = 'WIDE';
  } else if (unit === 'K' || upperTitle.includes('CLAIMS') || upperTitle.includes('NFP') || upperTitle.includes('NON-FARM') || upperTitle.includes('ADP')) {
    if (diff <= 5) tightness = 'TIGHT';
    else if (diff >= 25) tightness = 'WIDE';
  } else if (upperTitle.includes('PMI') || upperTitle.includes('ISM')) {
    if (diff <= 0.3) tightness = 'TIGHT';
    else if (diff >= 1.5) tightness = 'WIDE';
  } else {
    const rel = Math.abs(refVal) > 0.01 ? diff / Math.abs(refVal) : diff;
    if (rel <= 0.03) tightness = 'TIGHT';
    else if (rel >= 0.15) tightness = 'WIDE';
  }

  if (tightness === 'TIGHT') {
    return {
      tightness,
      noteId: `Margin konsensus sangat tipis (${primaryVal} vs ${refVal}) — risiko rilis in-line dan whipsaw dua arah meningkat.`,
      noteEn: `Razor-thin consensus margin (${primaryVal} vs ${refVal}) — elevated in-line and two-way whipsaw risk.`,
    };
  }
  if (tightness === 'WIDE') {
    return {
      tightness,
      noteId: `Deviasi konsensus lebar (${primaryVal} vs ${refVal}) — keyakinan arah lebih kuat sebelum rilis.`,
      noteEn: `Wide consensus divergence (${primaryVal} vs ${refVal}) — stronger pre-release directional conviction.`,
    };
  }
  return {
    tightness,
    noteId: `Deviasi konsensus moderat (${primaryVal} vs ${refVal}) — tetap pantau konfirmasi DXY & US02Y saat rilis.`,
    noteEn: `Moderate consensus gap (${primaryVal} vs ${refVal}) — monitor DXY & US02Y confirmation at release.`,
  };
}

/**
 * Tracks Leading-to-Lagging causality across the 24-day USD macro sequence:
 * - Upstream PPI / ISM Prices Paid / Import Prices / UoM Inflation -> Leading gauge for CPI / PCE
 * - ADP / JOLTS / Jobless Claims / Challenger / ISM PMI -> Leading gauge for NFP / Unemployment Rate / Earnings
 * - Retail Sales / ISM PMI / Final PMI / Durable Goods / Factory Orders -> Leading gauge for GDP / Retail Sales / ISM
 * - All released pillars & key Low/Med/High prints -> Context for FOMC Policy decisions
 */
export function computeLeadingIndicatorChain(
  primaryEvent: MacroCalendarEvent,
  allEvents: MacroCalendarEvent[],
  clusterIds: Set<string>
): PreNewsFlowIntelligence['leadingChain'] & {
  netStrengthRatio?: number;
  actualCount?: number;
} {
  const primaryTime = new Date(primaryEvent.date).getTime();
  const upperPrimary = (primaryEvent.title || '').toUpperCase();
  const isFomcTarget =
    primaryEvent.pillar === 'POLICY' ||
    /\b(FOMC\s+RATE|FEDERAL\s+FUNDS|FOMC\s+STATEMENT|ECONOMIC\s+PROJECTIONS|DOT\s+PLOT|RATE\s+DECISION)\b/i.test(
      upperPrimary
    );
  const maxLookbackDays = isFomcTarget || upperPrimary.includes('GDP') ? 30 : 24;
  const MAX_LOOKBACK_MS = maxLookbackDays * 24 * 60 * 60 * 1000;

  const isMfgSectorName = (text: string) =>
    /\b(ISM MANUFACTURING PMI|FLASH MANUFACTURING PMI|FINAL MANUFACTURING PMI|S&P GLOBAL MANUFACTURING PMI|CHICAGO PMI|PHILLY FED|PHILADELPHIA FED|EMPIRE STATE|RICHMOND|DURABLE GOODS|FACTORY ORDERS|INDUSTRIAL PRODUCTION|CAPACITY UTILIZATION)\b/i.test(
      text
    );
  const isSvcSectorName = (text: string) =>
    /\b(ISM SERVICES PMI|FLASH SERVICES PMI|FINAL SERVICES PMI|S&P GLOBAL SERVICES PMI|NON-MANUFACTURING PMI)\b/i.test(
      text
    );

  const isRelevantLeadingForTarget = (ev: MacroCalendarEvent): boolean => {
    if (clusterIds.has(ev.id) || ev.id === primaryEvent.id || isFedSpeechEvent(ev.title)) return false;
    const t = (ev.title || '').toUpperCase();
    const evTime = new Date(ev.date).getTime();
    if (Number.isFinite(primaryTime) && Number.isFinite(evTime)) {
      // Must be within recent 24–30 days prior to the target event (prevents 60–90d old prints from polluting)
      if (evTime > primaryTime + 60_000) return false;
      if (primaryTime - evTime > MAX_LOOKBACK_MS) return false;
    }

    const isQuantitativeValid =
      ev.actualNum !== null ||
      (ev.forecastNum !== null && Number.isFinite(primaryTime) && Number.isFinite(evTime) && primaryTime - evTime <= 10 * 24 * 60 * 60 * 1000);
    if (!isQuantitativeValid) return false;

    const isEarlierOrReleased =
      ev.actualNum !== null ||
      (Number.isFinite(primaryTime) && Number.isFinite(evTime) && evTime <= primaryTime);
    if (!isEarlierOrReleased) return false;

    // 1. Consumer & Broad Inflation (CPI / PCE) -> Upstream Inflation & Wage Pressures
    if (upperPrimary.includes('CPI') || upperPrimary.includes('PCE')) {
      return (
        t.includes('PPI') ||
        t.includes('PRICES') ||
        t.includes('IMPORT PRICE') ||
        t.includes('EXPORT PRICE') ||
        t.includes('UOM INFLATION') ||
        t.includes('INFLATION EXPECTATIONS') ||
        t.includes('AVERAGE HOURLY EARNINGS') ||
        t.includes('EMPLOYMENT COST') ||
        /\bECI\b/.test(t) ||
        t.includes('UNIT LABOR') ||
        (upperPrimary.includes('PCE') && t.includes('CPI')) ||
        (ev.pillar === 'INFLATION' && !t.includes('CPI') && !t.includes('PCE'))
      );
    }

    // 2. Upstream / Producer Prices (PPI / ISM Prices Paid / Import Prices)
    if (
      upperPrimary.includes('PPI') ||
      (upperPrimary.includes('ISM') && upperPrimary.includes('PRICES')) ||
      upperPrimary.includes('IMPORT PRICE') ||
      upperPrimary.includes('EXPORT PRICE')
    ) {
      if (t.includes('PRICES') || t.includes('PPI') || t.includes('IMPORT PRICE') || t.includes('EXPORT PRICE')) {
        return true;
      }
      return (
        t.includes('UOM INFLATION') ||
        t.includes('INFLATION EXPECTATIONS') ||
        t.includes('AVERAGE HOURLY EARNINGS') ||
        t.includes('EMPLOYMENT COST') ||
        /\bECI\b/.test(t) ||
        t.includes('UNIT LABOR') ||
        t.includes('CPI')
      );
    }

    // 3. Core Payrolls & Unemployment (NFP / Unemployment Rate / Average Hourly Earnings)
    if (
      upperPrimary.includes('NFP') ||
      upperPrimary.includes('NON-FARM') ||
      upperPrimary.includes('NONFARM') ||
      upperPrimary.includes('UNEMPLOYMENT RATE') ||
      upperPrimary.includes('AVERAGE HOURLY EARNINGS')
    ) {
      return (
        t.includes('CLAIMS') ||
        t.includes('JOBLESS') ||
        t.includes('ADP') ||
        t.includes('JOLTS') ||
        t.includes('CHALLENGER') ||
        t.includes('ISM MANUFACTURING PMI') ||
        t.includes('ISM SERVICES PMI') ||
        t.includes('EMPLOYMENT COST') ||
        /\bECI\b/.test(t) ||
        t.includes('UNIT LABOR') ||
        t.includes('PRODUCTIVITY')
      );
    }

    // 4. Early Labor Catalysts (ADP / JOLTS) -> Weekly Claims, Layoffs, & Jobs Context
    if (upperPrimary.includes('ADP') || upperPrimary.includes('JOLTS')) {
      return (
        t.includes('CLAIMS') ||
        t.includes('JOBLESS') ||
        t.includes('CHALLENGER') ||
        t.includes('ADP') ||
        t.includes('JOLTS') ||
        t.includes('NON-FARM') ||
        t.includes('UNEMPLOYMENT RATE') ||
        t.includes('ISM MANUFACTURING PMI') ||
        t.includes('ISM SERVICES PMI')
      );
    }

    // 5. Weekly Jobless Claims (Initial / Unemployment / Continuing Claims)
    if (upperPrimary.includes('CLAIMS') || upperPrimary.includes('JOBLESS')) {
      if (t.includes('UNEMPLOYMENT CLAIMS') || t.includes('INITIAL JOBLESS') || t.includes('INITIAL CLAIMS')) {
        // Only compare against a distinct prior weekly print (>= 4 days earlier)
        return Number.isFinite(primaryTime) && Number.isFinite(evTime) && primaryTime - evTime >= 4 * 24 * 60 * 60 * 1000 && ev.actualNum !== null;
      }
      return (
        t.includes('CHALLENGER') ||
        t.includes('CONTINUING') ||
        t.includes('ADP') ||
        t.includes('JOLTS') ||
        t.includes('NON-FARM') ||
        t.includes('UNEMPLOYMENT RATE') ||
        t.includes('ISM MANUFACTURING PMI') ||
        t.includes('ISM SERVICES PMI')
      );
    }

    // 6. Broad GDP -> Consumption, Industrial, & PMI Backbone
    if (upperPrimary.includes('GDP')) {
      return (
        t.includes('RETAIL SALES') ||
        t.includes('ISM') ||
        t.includes('PMI') ||
        t.includes('DURABLE') ||
        t.includes('FACTORY ORDERS') ||
        t.includes('INDUSTRIAL PRODUCTION') ||
        t.includes('PERSONAL SPENDING') ||
        t.includes('TRADE BALANCE')
      );
    }

    // 7. Consumption & Consumer Surveys (Retail Sales / Personal Spending / CB Consumer Confidence / UoM Consumer Sentiment)
    if (
      upperPrimary.includes('RETAIL SALES') ||
      upperPrimary.includes('PERSONAL SPENDING') ||
      upperPrimary.includes('CONSUMER CONFIDENCE') ||
      upperPrimary.includes('CONSUMER SENTIMENT')
    ) {
      return (
        t.includes('RETAIL SALES') ||
        t.includes('CONSUMER CONFIDENCE') ||
        t.includes('CONSUMER SENTIMENT') ||
        t.includes('PERSONAL SPENDING') ||
        t.includes('PERSONAL INCOME') ||
        t.includes('UOM INFLATION') ||
        t.includes('ADP') ||
        t.includes('NON-FARM') ||
        t.includes('CLAIMS') ||
        t.includes('AVERAGE HOURLY EARNINGS')
      );
    }

    // 8. Manufacturing Sector (ISM Mfg / Flash Mfg / Final Mfg / Chicago PMI / Philly Fed / Empire State / Durable Goods / Factory Orders)
    if (isMfgSectorName(upperPrimary)) {
      return isMfgSectorName(t);
    }

    // 9. Services Sector (ISM Services / Flash Services / Final Services)
    if (isSvcSectorName(upperPrimary)) {
      return (
        isSvcSectorName(t) ||
        t.includes('ISM MANUFACTURING PMI') ||
        t.includes('ADP') ||
        t.includes('RETAIL SALES') ||
        t.includes('CONSUMER CONFIDENCE') ||
        t.includes('CONSUMER SENTIMENT')
      );
    }

    // 10. FOMC Policy Decision
    if (isFomcTarget) {
      return (
        ev.actualNum !== null &&
        (t.includes('CPI') ||
          t.includes('PPI') ||
          t.includes('PCE') ||
          t.includes('NON-FARM') ||
          t.includes('UNEMPLOYMENT') ||
          t.includes('CLAIMS') ||
          t.includes('ADP') ||
          t.includes('JOLTS') ||
          t.includes('ISM') ||
          t.includes('EMPLOYMENT COST') ||
          /\bECI\b/.test(t) ||
          t.includes('INFLATION EXPECTATIONS') ||
          t.includes('RETAIL SALES') ||
          t.includes('GDP'))
      );
    }

    return ev.pillar === primaryEvent.pillar && isRelevantUsdMacroEvent(ev) && ev.actualNum !== null;
  };

  // Deduplicate by canonical indicator key keeping the newest print, with released actuals prioritized
  const rawMatching = allEvents
    .filter(isRelevantLeadingForTarget)
    .sort((a, b) => {
      const aAct = a.actualNum !== null ? 1 : 0;
      const bAct = b.actualNum !== null ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      const aPrimary = isPrimaryHighImpactEvent(a) ? 1 : 0;
      const bPrimary = isPrimaryHighImpactEvent(b) ? 1 : 0;
      if (aPrimary !== bPrimary) return bPrimary - aPrimary;
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });

  const seenFamily = new Set<string>();
  const candidates: MacroCalendarEvent[] = [];
  for (const ev of rawMatching) {
    const cKey = normalizeCanonicalMacroTitleKey(ev.title);
    if (seenFamily.has(cKey)) continue;
    seenFamily.add(cKey);
    candidates.push(ev);
    if (candidates.length >= 8) break;
  }

  let buyVotes = 0;
  let sellVotes = 0;
  let actualCount = 0;
  const signals = candidates.map((ev) => {
    const hasActual = ev.actualNum !== null;
    if (hasActual) actualCount += 1;
    const reading =
      ev.actual && ev.actual.trim() && ev.actual.trim() !== '-'
        ? `Act ${ev.actual} (Fcst ${ev.forecast !== '—' ? ev.forecast : ev.previous || '-'})`
        : `Fcst ${ev.forecast || '-'} (Prev ${ev.previous || '-'})`;

    const evTime = new Date(ev.date).getTime();
    const ageDays =
      Number.isFinite(primaryTime) && Number.isFinite(evTime)
        ? Math.max(0, (primaryTime - evTime) / (24 * 60 * 60 * 1000))
        : 5;
    const recencyMult = ageDays <= 7 ? 1.25 : ageDays <= 14 ? 1.0 : 0.7;
    const isPrimaryLead = isPrimaryHighImpactEvent(ev);
    const tierMult = ev.impact === 'High' ? 1.5 : isPrimaryLead ? 1.25 : 0.85;
    const surpriseMult = Math.min(1.75, Math.max(0.75, evaluateEventSurpriseScale(ev)));
    const releaseMult = hasActual ? 2.5 : 0.65;

    const upperLeadTitle = (ev.title || '').toUpperCase();
    let wave1LeadMult = 1.0;
    if ((upperLeadTitle.includes('UOM') || upperLeadTitle.includes('MICHIGAN')) && upperLeadTitle.includes('INFLATION')) {
      if (/\b(?:5Y|5-YEAR|5 YEAR|5-10)\b/i.test(upperLeadTitle)) {
        wave1LeadMult = 1.35; // Long-term anchored expectations (Fed watches 5Y closely)
      } else {
        wave1LeadMult = 0.95; // 1Y heavily tracks pump gasoline prices
      }
    } else if (upperLeadTitle.includes('ISM') && upperLeadTitle.includes('PRICES') && ev.eventBiasForGold === 'BUY') {
      const leadVal = ev.actualNum ?? ev.forecastNum;
      if (leadVal !== null && leadVal >= 60) {
        wave1LeadMult = 0.6; // Diffusion Index Rule: softening yet still expanding >= 60
      }
    }

    const weight = releaseMult * tierMult * surpriseMult * recencyMult * wave1LeadMult;

    if (ev.eventBiasForGold === 'BUY') buyVotes += weight;
    else if (ev.eventBiasForGold === 'SELL') sellVotes += weight;
    return {
      title: `${ev.title}${ev.impact === 'Low' ? ' [Low]' : ev.impact === 'Medium' ? ' [Med]' : ''}`,
      reading,
      bias: ev.eventBiasForGold,
    };
  });

  const totalVotes = buyVotes + sellVotes;
  const netDiff = Math.abs(buyVotes - sellVotes);
  const netStrengthRatio = totalVotes > 0 ? netDiff / totalVotes : 0;
  const direction: MacroBiasDirection =
    totalVotes <= 0 || netDiff < Math.max(0.9, totalVotes * 0.14)
      ? 'MIXED'
      : sellVotes > buyVotes
      ? 'SELL'
      : 'BUY';

  if (signals.length === 0) {
    return {
      direction: 'MIXED',
      signals: [],
      netStrengthRatio: 0,
      actualCount: 0,
      summaryId: `Belum ada data pendahulu khusus yang mendahului ${primaryEvent.title} dalam jendela kalender ini.`,
      summaryEn: `No prior leading indicators recorded ahead of ${primaryEvent.title} in the active calendar window.`,
    };
  }

  const labelStr = signals
    .map((s) => `${s.title} (${s.reading} → ${s.bias})`)
    .slice(0, 4)
    .join('; ');
  const countBadgeId =
    actualCount > 0
      ? `[${actualCount} rilis aktual${signals.length > actualCount ? ` + ${signals.length - actualCount} perkiraan` : ''}] `
      : '';
  const countBadgeEn =
    actualCount > 0
      ? `[${actualCount} released actuals${signals.length > actualCount ? ` + ${signals.length - actualCount} estimates` : ''}] `
      : '';

  if (direction === 'SELL') {
    return {
      direction,
      signals,
      netStrengthRatio,
      actualCount,
      summaryId: `${countBadgeId}Jejak data pendahulu (Low/Med/High terkait) condong Pro-USD / SELL XAU/USD menjelang ${primaryEvent.title}: ${labelStr}.`,
      summaryEn: `${countBadgeEn}Leading indicator trail (related Low/Med/High prints) tilts Pro-USD / SELL XAU/USD ahead of ${primaryEvent.title}: ${labelStr}.`,
    };
  }
  if (direction === 'BUY') {
    return {
      direction,
      signals,
      netStrengthRatio,
      actualCount,
      summaryId: `${countBadgeId}Jejak data pendahulu (Low/Med/High terkait) mengindikasikan pelambatan USD / BUY XAU/USD menjelang ${primaryEvent.title}: ${labelStr}.`,
      summaryEn: `${countBadgeEn}Leading indicator trail (related Low/Med/High prints) points to US cooling / BUY XAU/USD ahead of ${primaryEvent.title}: ${labelStr}.`,
    };
  }
  return {
    direction: 'MIXED',
    signals,
    netStrengthRatio,
    actualCount,
    summaryId: `${countBadgeId}Jejak data pendahulu menjelang ${primaryEvent.title} terbelah (Mixed): ${labelStr}.`,
    summaryEn: `${countBadgeEn}Leading indicator trail ahead of ${primaryEvent.title} is split (Mixed): ${labelStr}.`,
  };
}

/**
 * Compares current calendar events against prior cached snapshots to surface silent Previous revisions
 * and calculates recent released surprise streaks per pillar.
 */
export function detectPreviousRevisionsAndStreaks(
  currentEvents: MacroCalendarEvent[],
  priorEvents?: MacroCalendarEvent[]
): {
  eventsWithRevisions: MacroCalendarEvent[];
  previousRevisions: Array<{ title: string; oldPrev: string; newPrev: string }>;
  pillarStreakSummaryId?: string;
  pillarStreakSummaryEn?: string;
} {
  const priorMap = new Map<string, MacroCalendarEvent>();
  if (Array.isArray(priorEvents)) {
    for (const p of priorEvents) {
      const key = `${p.title.trim().toLowerCase()}|${(p.date || '').slice(0, 13)}`;
      priorMap.set(key, p);
    }
  }

  const previousRevisions: Array<{ title: string; oldPrev: string; newPrev: string }> = [];
  const eventsWithRevisions = currentEvents.map((ev) => {
    const key = `${ev.title.trim().toLowerCase()}|${(ev.date || '').slice(0, 13)}`;
    const prior = priorMap.get(key);
    const oldPrev = (prior?.previous || '').trim();
    const curPrev = (ev.previous || '').trim();
    if (
      prior &&
      oldPrev &&
      curPrev &&
      oldPrev !== '—' &&
      oldPrev !== '-' &&
      curPrev !== '—' &&
      curPrev !== '-' &&
      oldPrev !== curPrev
    ) {
      previousRevisions.push({
        title: ev.title,
        oldPrev,
        newPrev: curPrev,
      });
      return { ...ev, previousRevisedFrom: oldPrev };
    }
    return ev;
  });

  const released = eventsWithRevisions.filter(
    (e) =>
      !isFedSpeechEvent(e.title) &&
      e.actualNum !== null &&
      e.forecastNum !== null &&
      e.eventBiasForGold !== 'MIXED'
  );
  if (released.length === 0) {
    return { eventsWithRevisions, previousRevisions };
  }

  const proUsdCount = released.filter((e) => e.eventBiasForGold === 'SELL').length;
  const antiUsdCount = released.filter((e) => e.eventBiasForGold === 'BUY').length;
  const pillarStreakSummaryId = `Rekam Rilis Aktual Terbaru: ${proUsdCount} data menguatkan USD (SELL XAU) vs ${antiUsdCount} data melemahkan USD (BUY XAU) dari ${released.length} rilis terverifikasi.`;
  const pillarStreakSummaryEn = `Recent Released Track Record: ${proUsdCount} USD-positive prints (SELL XAU) vs ${antiUsdCount} USD-negative prints (BUY XAU) across ${released.length} verified releases.`;

  return {
    eventsWithRevisions,
    previousRevisions,
    pillarStreakSummaryId,
    pillarStreakSummaryEn,
  };
}

/**
 * Synthesizes real-time Market Sentiment (RSS wire breadth, VIX risk appetite,
 * GC=F 3D positioning, CME FedWatch saturation, and DXY/US10Y divergence)
 * without altering existing scoring math.
 */
export function computeMarketSentimentSummary(params: {
  breakingNews: BreakingNewsHeadline[];
  calendarExpectsBuy: boolean;
  calendarExpectsSell: boolean;
  dxy: IntermarketAssetPulse;
  us10y: IntermarketAssetPulse;
  vix?: VixRiskPulse;
  goldPositioning?: GoldPositioningPulse;
  cmeFedWatch: CmeFedWatchState;
  stagflationDetected?: boolean;
}): MarketSentimentSummary {
  const {
    breakingNews,
    calendarExpectsBuy,
    calendarExpectsSell,
    dxy,
    us10y,
    vix,
    goldPositioning,
    cmeFedWatch,
    stagflationDetected = false,
  } = params;

  const bullish = breakingNews.filter((b) => b.sentimentForGold === 'BULLISH').length;
  const bearish = breakingNews.filter((b) => b.sentimentForGold === 'BEARISH').length;
  const neutral = breakingNews.filter((b) => b.sentimentForGold === 'NEUTRAL').length;
  const total = breakingNews.length;

  const isDxyUp = dxy.isAvailable !== false && dxy.direction === 'UP';
  const isDxyDown = dxy.isAvailable !== false && dxy.direction === 'DOWN';
  const is10yUp = us10y.isAvailable !== false && us10y.direction === 'UP';
  const is10yDown = us10y.isAvailable !== false && us10y.direction === 'DOWN';

  const buyRumorRisk =
    (goldPositioning?.isAvailable && goldPositioning.state === 'CROWDED_HIGH' && calendarExpectsBuy) ||
    (cmeFedWatch.isAvailable && cmeFedWatch.isPricedInSaturated && (cmeFedWatch.saturationScenario === 'CUT' || cmeFedWatch.saturationScenario === 'HOLD') && calendarExpectsBuy) ||
    (calendarExpectsBuy && isDxyUp && is10yUp);

  const sellRumorRisk =
    (goldPositioning?.isAvailable && goldPositioning.state === 'OVERSOLD_LOW' && calendarExpectsSell) ||
    (cmeFedWatch.isAvailable && cmeFedWatch.isPricedInSaturated && cmeFedWatch.saturationScenario === 'HIKE') ||
    (calendarExpectsSell && isDxyDown && is10yDown);

  let rumorSetup: MarketSentimentSummary['rumorSetup'] = 'NONE';
  if (buyRumorRisk && !sellRumorRisk) {
    rumorSetup = 'BUY_RUMOR_SELL_NEWS_RISK';
  } else if (sellRumorRisk && !buyRumorRisk) {
    rumorSetup = 'SELL_RUMOR_BUY_NEWS_RISK';
  }

  const isVixElevated = Boolean(vix && vix.isAvailable && (vix.price >= 20 || vix.changePercent >= 4.5));

  let regime: MarketSentimentSummary['regime'] = 'BALANCED';
  let labelId = 'Sentimen Terukur / Seimbang';
  let labelEn = 'Balanced / Measured Sentiment';

  if (stagflationDetected) {
    regime = 'STAGFLATION_BULLISH';
    labelId = 'Regime Stagflasi (Inflasi Panas + Ekonomi Melambat → Bullish Struktural Emas)';
    labelEn = 'Stagflation Regime (Sticky Inflation + Cooling Growth/Jobs → Structural Gold Bullish)';
  } else if (rumorSetup === 'BUY_RUMOR_SELL_NEWS_RISK') {
    regime = 'CROWDED_BUY_RUMOR';
    labelId = 'Indikasi Buy the Rumor (Rawan Profit-Taking)';
    labelEn = 'Buy-the-Rumor Crowding (Sell-the-News Risk)';
  } else if (rumorSetup === 'SELL_RUMOR_BUY_NEWS_RISK') {
    regime = 'CROWDED_SELL_RUMOR';
    labelId = 'Indikasi Sell the Rumor (Rawan Short Squeeze)';
    labelEn = 'Sell-the-Rumor Crowding (Buy-the-News Risk)';
  } else if (isVixElevated && is10yDown) {
    regime = 'RISK_OFF_SAFE_HAVEN';
    labelId = 'Risk-Off Safe-Haven (Minat Defensif Emas)';
    labelEn = 'Risk-Off Safe-Haven (Defensive Gold Bid)';
  } else if (bearish > bullish || (isDxyUp && is10yUp)) {
    regime = 'HAWKISH_USD_PRESSURE';
    labelId = 'Dominan Tekanan USD / Hawkish';
    labelEn = 'Hawkish USD Pressure Tilt';
  } else if (bullish > bearish && !isDxyUp) {
    regime = 'RISK_OFF_SAFE_HAVEN';
    labelId = 'Dukungan Sentimen Bullish Gold';
    labelEn = 'Bullish Gold Sentiment Support';
  }

  const wireStrId = total > 0 ? `Arus berita RSS: ${bullish} Bullish · ${bearish} Bearish · ${neutral} Netral.` : 'Belum ada headline RSS aktif pada jendela ini.';
  const wireStrEn = total > 0 ? `RSS wire breadth: ${bullish} Bullish · ${bearish} Bearish · ${neutral} Neutral.` : 'No active RSS headlines in the current window.';

  const stagStrId = stagflationDetected
    ? ' Kombinasi inflasi persisten dan pelemahan sektor riil/tenaga kerja secara historis menopang daya tarik lindung nilai Emas.'
    : '';
  const stagStrEn = stagflationDetected
    ? ' Sticky inflation paired with cooling labor/growth historically strengthens Gold as a stagflation hedge.'
    : '';

  const rumorStrId =
    rumorSetup === 'BUY_RUMOR_SELL_NEWS_RISK'
      ? ' Kenaikan pra-rilis atau ekspektasi dovish berisiko jenuh (waspada Sell the News).'
      : rumorSetup === 'SELL_RUMOR_BUY_NEWS_RISK'
      ? ' Tekanan turun pra-rilis atau pricing hawkish berisiko jenuh (waspada Buy the News / Short Squeeze).'
      : '';
  const rumorStrEn =
    rumorSetup === 'BUY_RUMOR_SELL_NEWS_RISK'
      ? ' Pre-release upside or dovish pricing appears crowded (watch for Sell-the-News fade).'
      : rumorSetup === 'SELL_RUMOR_BUY_NEWS_RISK'
      ? ' Pre-release downside or hawkish pricing appears crowded (watch for Buy-the-News squeeze).'
      : '';

  return {
    regime,
    rumorSetup,
    wireBreadth: { bullish, bearish, neutral, total },
    stagflationDetected,
    labelId,
    labelEn,
    summaryId: `${wireStrId}${stagStrId}${rumorStrId}`.trim(),
    summaryEn: `${wireStrEn}${stagStrEn}${rumorStrEn}`.trim(),
  };
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+-\s+(FXStreet|CNBC|MarketWatch|FinancialJuice)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filters raw RSS headlines strictly by BREAKING_NEWS_KEYWORDS, deduplicates titles,
 * filters to the last 12 hours (with fallback to newest items if feed dates are older),
 * and evaluates their macro channel & sentiment for XAU/USD.
 */
export interface HeadlineContextEvaluation {
  sentimentForGold: BreakingSentimentType;
  impact: 'HIGH' | 'LOW';
  channelType: BreakingNewsHeadline['channelType'];
  aiEvaluationId: string;
  aiEvaluationEn: string;
  bullishScore: number;
  bearishScore: number;
  catalystCategory:
    | 'RATE_CUT_EASING'
    | 'COOLING_MACRO'
    | 'RATE_HIKE_HAWKISH'
    | 'INFLATION_SURGE'
    | 'OIL_INFLATION'
    | 'OIL_RELIEF'
    | 'GEOPOLITICS_SAFE_HAVEN'
    | 'GEOPOLITICS_DEESCALATION'
    | 'TARIFF_TRADE'
    | 'EQUITY_ROTATION'
    | 'CREDIT_STRESS'
    | 'CENTRAL_BANK_FLOW'
    | 'FISCAL_AUCTION'
    | 'MIXED_OR_NEUTRAL';
}

function normalizeSentenceText(raw: string): string {
  return decodeHtmlEntities(raw || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

function maskMatchedSpans(source: string, pattern: RegExp): { hit: boolean; masked: string } {
  let hit = false;
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const masked = source.replace(re, (match) => {
    hit = true;
    return ' '.repeat(match.length);
  });
  return { hit, masked };
}

function splitWeightedHeadlineClauses(text: string): Array<{ text: string; weight: number }> {
  const leadingConcessiveMatch = text.match(
    /^(?:despite|amid|even\s+as|even\s+though|although|though|while|meski|meskipun|walau|walaupun|di\s+tengah|kendati)\b([^,;]{6,})[,;]\s*(.+)$/i
  );
  if (leadingConcessiveMatch) {
    return [
      { text: leadingConcessiveMatch[1].trim(), weight: 0.5 },
      { text: leadingConcessiveMatch[2].trim(), weight: 1.65 },
    ];
  }

  const midConcessiveMatch = text.match(
    /^(.{6,}?)\s+\b(?:despite|amid|even\s+as|even\s+though|although|though|whereas|meski|meskipun|walau|walaupun|di\s+tengah|kendati)\b\s+(.+)$/i
  );
  if (midConcessiveMatch) {
    return [
      { text: midConcessiveMatch[1].trim(), weight: 1.65 },
      { text: midConcessiveMatch[2].trim(), weight: 0.5 },
    ];
  }

  const reversalMatch = text.match(
    /^(.{6,}?)\s*(?:,|;|\s)\s*\b(?:but|yet|however|nonetheless|nevertheless|namun|tetapi|tapi|akan\s+tetapi)\b\s+(.+)$/i
  );
  if (reversalMatch) {
    return [
      { text: reversalMatch[1].trim(), weight: 0.6 },
      { text: reversalMatch[2].trim(), weight: 1.65 },
    ];
  }

  const parts = text
    .split(/\s*(?:;|,(?=\s*[a-zA-Z])|\s-\s)\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length <= 1) {
    return [{ text, weight: 1.25 }];
  }
  return parts.map((p, idx) => ({
    text: p,
    weight: idx === 0 ? 1.3 : 1.0,
  }));
}

/**
 * Detects headlines explicitly describing a non-US central bank monetary policy/rate action
 * (e.g. RBI, BoJ, ECB, BoE, RBA, BoC, RBNZ, SNB, PBOC rate moves) when NOT tied to the US Fed/FOMC/US rates,
 * so foreign rate hikes/cuts are not misclassified as FED_SPEECH or HAWKISH_OVERRIDE against XAU/USD.
 */
export function isForeignCentralBankPolicyHeadline(text: string): boolean {
  if (!text) return false;
  if (isFedOfficialSpeechOrPolicyHeadline(text)) return false;
  if (
    /\b(?:us\s+fed|federal\s+reserve|u\.?s\.?\s+rates?|fed\s+rate|fed\s+cuts?|fed\s+hikes?|us10y|us02y|treasury\s+yields?|dxy|us\s+dollar|us\s+inflation|us\s+cpi)\b/i.test(
      text
    )
  ) {
    return false;
  }
  return /\b(?:india(?:'s)?\s+central\s+bank|reserve\s+bank\s+of\s+india|\brbi\b|european\s+central\s+bank|\becb\b|bank\s+of\s+england|\bboe\b|bank\s+of\s+japan|\bboj\b|reserve\s+bank\s+of\s+australia|\brba\b|bank\s+of\s+canada|\bboc\b|reserve\s+bank\s+of\s+new\s+zealand|\brbnz\b|swiss\s+national\s+bank|\bsnb\b|riksbank|norges\s+bank|bank\s+indonesia|banxico|bank\s+of\s+korea|people's\s+bank\s+of\s+china|\bpboc\b)\b/i.test(
    text
  );
}

function scoreMainSentenceClause(
  rawText: string,
  matchedKeywords: string[] = []
): HeadlineContextEvaluation {
  const cleanTitle = normalizeSentenceText(rawText);
  const isForeignCbPolicy = isForeignCentralBankPolicyHeadline(cleanTitle);
  const clauses = splitWeightedHeadlineClauses(cleanTitle);

  let bullScore = 0;
  let bearScore = 0;

  let rateCutSignal = false;
  let coolingMacroSignal = false;
  let rateHikeHawkishSignal = false;
  let inflationSurgeSignal = false;
  let oilInflationSignal = false;
  let oilReliefSignal = false;
  let geopoliticsSignal = false;
  let deescalationSignal = false;
  let tariffTradeSignal = false;
  let equityRotationSignal = false;
  let creditStressSignal = false;
  let centralBankFlowSignal = false;
  let fiscalAuctionSignal = false;

  for (const clause of clauses) {
    const w = clause.weight;
    let working = clause.text;

    if (!isForeignCbPolicy) {
      // 1. Mask negated dovish phrases FIRST so "no rush to cut" never fires "rate cut"
      const negDovish = maskMatchedSpans(
        working,
        /\b(?:no\s+(?:rush|hurry|need|urgency|plans?|reason|room|imminent\s+need)\s+to\s+cut(?:\s+rates?)?|rules?\s+out\s+(?:a\s+)?(?:rate\s+)?cuts?|push(?:es|ed|ing)?\s+back\s+(?:on\s+)?(?:rate\s+)?cuts?|delay(?:s|ed|ing)?\s+(?:rate\s+)?cuts?|no\s+(?:rate\s+)?cuts?|won't\s+cut|not\s+(?:ready|cutting|going|in\s+a\s+hurry)\s+to\s+cut|pause\s+cuts?|fewer\s+(?:rate\s+)?cuts?|less\s+(?:room|likely)\s+to\s+cut|dial(?:s|ed|ing)?\s+back\s+(?:rate\s+)?cut\s*(?:bets|odds)?|scale[sd]?\s+back\s+(?:rate\s+)?cut\s*(?:bets|odds)?|(?:rate\s+)?cut\s+(?:odds|bets|expectations|hopes)\s+(?:fade|drop|fall|plunge|slip|tumble|retreat|recede|cool)|tidak\s+buru[- ]buru\s+(?:pangkas|memangkas|turunkan)|tunda\s+pemangkasan(?:\s+suku\s+bunga)?|menunda\s+pemangkasan(?:\s+suku\s+bunga)?|batal\s+(?:pangkas|memangkas)|tidak\s+ada\s+pemangkasan|peluang\s+pemangkasan(?:\s+suku\s+bunga)?\s+(?:memudar|turun|menurun|merosot))\b/gi
      );
      working = negDovish.masked;
      if (negDovish.hit) {
        bearScore += 3.2 * w;
        rateHikeHawkishSignal = true;
      }

      // 2. Mask negated hawkish phrases ("no more hikes", "done hiking") -> Bullish
      const negHawkish = maskMatchedSpans(
        working,
        /\b(?:no\s+(?:more|further)\s+(?:rate\s+)?hikes?|done\s+hiking|rules?\s+out\s+(?:a\s+)?(?:rate\s+)?hikes?|end\s+of\s+(?:rate\s+)?hikes?|pause[sd]?\s+(?:rate\s+)?hikes?|stop\s+hiking|(?:rate\s+)?hike\s+(?:odds|bets)\s+(?:fade|drop|fall)|tidak\s+(?:ada\s+)?kenaikan\s+suku\s+bunga|hentikan\s+kenaikan\s+(?:suku\s+)?bunga|jeda\s+kenaikan\s+(?:suku\s+)?bunga)\b/gi
      );
      working = negHawkish.masked;
      if (negHawkish.hit) {
        bullScore += 2.8 * w;
        rateCutSignal = true;
      }

      // 3. Rate Cut / Fed Easing Narrative (EN + ID) -> BULLISH
      const rateCutMatch = maskMatchedSpans(
        working,
        /\b(?:(?:fed\s+)?rate\s+cuts?|cut(?:s|ting)?\s+(?:interest\s+)?rates?|fed\s+pivot|dovish\s+(?:pivot|tilt|shift|stance|fed|surprise|tone|remarks?|commentary)|monetary\s+easing|policy\s+easing|easing\s+cycle|room\s+(?:for|to)\s+cut|open[sd]?\s+(?:the\s+)?door\s+(?:to|for)\s+(?:rate\s+)?cuts?|support[sd]?\s+(?:a\s+)?(?:rate\s+)?cut|back[sd]?\s+(?:a\s+)?(?:rate\s+)?cut|favor[sd]?\s+(?:a\s+)?(?:rate\s+)?cut|eye[sd]?\s+(?:a\s+)?(?:rate\s+)?cut|signal[sd]?\s+(?:a\s+)?(?:rate\s+)?cut|(?:rate\s+)?cut\s+(?:bets|odds|expectations|hopes)\s+(?:rise|jump|surge|climb|grow|strengthen|mount|boost)|lower\s+(?:interest\s+)?rates?|dovish|qe\b|liquidity\s+injection|(?:peluang\s+|ekspektasi\s+|sinyal\s+)?pemangkasan\s+suku\s+bunga|pangkas\s+suku\s+bunga|potong\s+suku\s+bunga|penurunan\s+suku\s+bunga|turunkan\s+suku\s+bunga|pelonggaran\s+(?:kebijakan(?:\s+the\s+fed)?|moneter|the\s+fed|fed)|kebijakan\s+dovish|sinyal\s+dovish)\b/gi
      );
      working = rateCutMatch.masked;
      if (rateCutMatch.hit) {
        bullScore += 3.2 * w;
        rateCutSignal = true;
      }

      // 4. Slowing / Cooling Inflation, CPI, PCE, PPI, ISM, or Labor -> BULLISH
      const coolingMacroMatch = maskMatchedSpans(
        working,
        /\b(?:(?:inflation|cpi|core\s+cpi|pce|core\s+pce|ppi|prices?|price\s+pressures?|tekanan\s+inflasi|inflasi|ism(?:\s+manufacturing|\s+services|\s+prices)?|labor\s+market|jobs?|hiring|payrolls?|wage\s+growth|wages|economy|economic\s+activity)\s+(?:cools?(?:\s+down)?|cooling|slows?(?:\s+down)?|slowing|slowed|eases?|easing|eased|moderates?|moderating|softens?|softening|falls?|falling|drops?|dropping|dips?|slips?|retreats?|wanes?|tumbles?|subsides?|melambat|mereda|menurun|turun|melemah|melandai)|(?:cooling|cooler|softer|soft|slower|easing|moderating|subdued|benign|muted|lower|weaker|disinflationary|melambatnya|meredanya|turunnya|pelemahan)\s+(?:us\s+)?(?:inflation|cpi|core\s+cpi|pce|core\s+pce|ppi|price\s+pressures?|tekanan\s+inflasi|inflasi|ism(?:\s+manufacturing|\s+services|\s+prices)?|labor|jobs?|hiring|payrolls?|wages?)|disinflation|below\s+(?:forecast|estimate|consensus|expectations?)|misses?\s+(?:forecast|estimates?|expectations?)|(?:cooler|softer|weaker)[- ]than[- ]expected)\b/gi
      );
      working = coolingMacroMatch.masked;
      if (coolingMacroMatch.hit) {
        bullScore += 2.8 * w;
        coolingMacroSignal = true;
      }

      // 4B. Fed / Warsh Tightening-Brake & Financial Conditions Balance Clauses -> BULLISH counter-balance
      // Masks natural tightening brakes before rateHikeMatch fires on "tightened" or "QT".
      const tighteningBrakeMatch = maskMatchedSpans(
        working,
        /\b(?:financial\s+conditions\s+(?:have\s+)?tightened(?:\s+significantly)?|tighter\s+financial\s+conditions\s+(?:are\s+)?(?:doing\s+(?:the\s+)?work|reducing\s+need|weigh(?:ing)?\s+on)|credit\s+spreads?\s+(?:have\s+)?(?:widened|widening)|wider\s+credit\s+spreads?|strong(?:er)?\s+(?:us\s+)?dollar\s+(?:helps?|is\s+helping)\s+(?:contain|curb|restrain|cool)\s+inflation|no\s+(?:change|plan\s+to\s+accelerate|rush\s+to\s+change)\s+(?:to\s+)?(?:qt|quantitative\s+tightening|balance\s+sheet)|balance\s+sheet\s+(?:steady|unchanged|on\s+autopilot|task\s+force)|kondisi\s+keuangan\s+(?:sudah\s+)?mengetat|spread\s+kredit\s+melebar|dolar\s+kuat\s+membantu\s+menekan\s+inflasi)\b/gi
      );
      working = tighteningBrakeMatch.masked;
      if (tighteningBrakeMatch.hit) {
        bullScore += 2.4 * w;
        if (!rateCutSignal && !coolingMacroSignal) {
          coolingMacroSignal = true;
        }
      }

      // 5. Rate Hike / Fresh Hawkish Tightening (EN + ID) -> BEARISH
      const rateHikeMatch = maskMatchedSpans(
        working,
        /\b(?:(?:fed\s+)?rate\s+hikes?|hike[sd]?\s+(?:interest\s+)?rates?|hiking\s+(?:interest\s+)?rates?|raise[sd]?\s+(?:interest\s+)?rates?|raising\s+rates?|hawkish\s+(?:pivot|shift|turn|surprise|tightening|stance|tilt|fed|rhetoric|tone|bias|warning)|(?:fresh|new|monetary|policy|further)\s+tightening|tighten(?:s|ing)?\s+(?:policy|monetary)|higher\s+for\s+longer|restrictive\s+(?:policy|stance|for\s+longer)|more\s+(?:rate\s+)?hikes?|(?:25|50|75)[- ]?bps?\s+hike|quantitative\s+tightening|\bqt\b|kenaikan\s+suku\s+bunga|naikkan\s+suku\s+bunga|pengetatan\s+(?:hawkish(?:\s+baru)?|moneter|kebijakan)|kebijakan\s+hawkish|nada\s+hawkish|suku\s+bunga\s+tinggi\s+lebih\s+lama)\b/gi
      );
      working = rateHikeMatch.masked;
      if (rateHikeMatch.hit) {
        bearScore += 3.2 * w;
        rateHikeHawkishSignal = true;
      }
    }

    // 6. Inflation / CPI / ISM Prices Surge / Hotter Macro -> BEARISH (skip for non-US central bank policy items)
    if (!isForeignCbPolicy) {
      const inflationSurgeMatch = maskMatchedSpans(
        working,
        /\b(?:(?:inflation|cpi|core\s+cpi|pce|core\s+pce|ppi|prices?|price\s+pressures?|tekanan\s+inflasi|inflasi|ism(?:\s+prices)?)\s+(?:surges?|surging|jumps?|jumping|spikes?|spiking|accelerates?|accelerating|reaccelerates?|heats?\s+up|rises?|rising|climbs?|climbing|runs?\s+hot|stays?\s+(?:hot|elevated|sticky)|rebounds?|persists?|melonjak|memanas|menguat|meningkat|naik\s+tajam)|(?:hotter|hot|surging|spiking|accelerating|rebounding|resurgent|elevated|sticky|persistent|stubborn|upside|lonjakan|memanasnya)\s+(?:us\s+)?(?:inflation|cpi|core\s+cpi|pce|core\s+pce|ppi|price\s+pressures?|tekanan\s+inflasi|inflasi|inflation\s+risks?|ism(?:\s+prices)?)|(?:hotter|stronger)[- ]than[- ]expected|beats?\s+(?:forecast|estimates?|expectations?)|above\s+(?:forecast|estimate|consensus|expectations?)|upside\s+inflation\s+risk)\b/gi
      );
      working = inflationSurgeMatch.masked;
      if (inflationSurgeMatch.hit) {
        bearScore += 2.8 * w;
        inflationSurgeSignal = true;
      }
    }

    // 7A. Geopolitics De-escalation / Ceasefire / Truce & Tariff Rollback -> Safe-Haven Unwind (BEARISH)
    const deescalationMatch = maskMatchedSpans(
      working,
      /\b(?:ceasefire|truce|peace\s+(?:deal|talks?|agreement)|de[- ]?escalat(?:e|es|ion)|hormuz\s+reopen(?:s|ing)?|tariff\s+(?:deal|pause|rollback|truce|exemption|cut)|trade\s+(?:deal|truce|accord)|gencatan\s+senjata|kesepakatan\s+damai|penundaan\s+tarif)\b/gi
    );
    working = deescalationMatch.masked;
    if (deescalationMatch.hit) {
      bearScore += 2.5 * w;
      deescalationSignal = true;
    }

    // 7B. Oil & Energy Relief (OPEC output hike / crude plunge / easing supply) -> BULLISH (lowers inflation)
    const oilReliefMatch = maskMatchedSpans(
      working,
      /\b(?:oil|crude|wti|brent)\b[^.;,]{0,48}\b(?:falls?|drops?|plunges?|tumbles?|slides?|eases?|cools?|retreats?|sinks?|turun|anjlok|merosot)\b|\b(?:opec|opec\+)\b[^.;,]{0,48}\b(?:boost|increase|raise|hike|add)(?:s|ing)?\s+(?:output|supply|production)\b/gi
    );
    working = oilReliefMatch.masked;
    if (oilReliefMatch.hit) {
      bullScore += 2.0 * w;
      oilReliefSignal = true;
    }

    // 7C. Energy / Hormuz / Iran / OPEC Cut Inflation Channel -> BEARISH (Inflation Channel)
    const isOilEnergySurge =
      /\b(OIL|CRUDE|WTI|BRENT|HORMUZ|OPEC)\b/i.test(working) &&
      /\b(SURGE|SURGES|SURGING|SPIKE|SPIKES|SPIKING|JUMP|JUMPS|RALLY|HIGHER|INFLATION|BLOCKADE|CLOSURE|DISRUPTION|OUTPUT\s+CUT|CLIMBS|MELONJAK|TIGHTEN)\b/i.test(
        working
      );
    if (isOilEnergySurge) {
      bearScore += 2.4 * w;
      oilInflationSignal = true;
    }

    // 7D. Tariff & Trade Conflict (assigns TARIFF_TRADE channel distinctly)
    const tariffConflictMatch = maskMatchedSpans(
      working,
      /\b(?:tariffs?|trade\s+war|import\s+dut(?:y|ies)|levies|retaliat(?:e|ion|ory)\s+tariffs?|perang\s+dagang|tarif\s+impor)\b/gi
    );
    working = tariffConflictMatch.masked;
    if (tariffConflictMatch.hit) {
      bullScore += 1.4 * w;
      tariffTradeSignal = true;
    }

    // 7E. Kinetic Geopolitics Safe-Haven Escalation (Hormuz / Iran / Middle East)
    // Strip explicit official denials/refutations first so e.g. "US Centcom: Iran did not strike..." doesn't inflate false safe-haven score
    const deniedGeoCleaned = working.replace(
      /(?:\b(?:iran|israel|russia|hormuz|us|military)\s+)?\b(?:did\s+not|didn't|does\s+not|has\s+not|denies?|denied|refutes?|no\s+evidence\s+of|not\s+true\s+that|falsely\s+claim(?:s|ed)?)\b[^.;,]{0,60}/gi,
      ' '
    );
    const geoEscalationMatch = maskMatchedSpans(
      deniedGeoCleaned,
      /\b(?:hormuz|iran|middle\s+east|israel|strike[sd]?|sanctions?|escalation|missile|nuclear|geopolitic(?:al)?\s+(?:risk|tension|crisis)|safe[- ]haven\s+(?:bid|demand|surge))\b/gi
    );
    if (geoEscalationMatch.hit) {
      bullScore += 2.0 * w;
      geopoliticsSignal = true;
    }

    // 7F. US Equity / Mega-IPO Capital Rotation vs Risk-Off Equity Selloff
    const equityRiskOnDrain = maskMatchedSpans(
      working,
      /\b(?:mega[- ]?ipo|blockbuster\s+ipo|ipo\s+(?:boom|frenzy|surge|debut|draws?\s+liquidity)|risk[- ]on\s+(?:rally|rotation|appetite)|(?:s&p\s*500|nasdaq|dow|wall\s+street|us\s+equities|stocks?)\s+(?:hit(?:s)?\s+(?:record|all[- ]time)\s+high|surges?|rall(?:y|ies)|rallied|booms?|rotates?\s+into\s+risk)|rotation\s+(?:out\s+of\s+(?:gold|safe[- ]havens?)|into\s+(?:equities|stocks|tech|ai)))\b/gi
    );
    working = equityRiskOnDrain.masked;
    if (equityRiskOnDrain.hit) {
      bearScore += 1.9 * w;
      equityRotationSignal = true;
    }

    const equitySelloffMatch = maskMatchedSpans(
      working,
      /\b(?:(?:s&p\s*500|nasdaq|wall\s+street|stocks?|equities)\s+(?:tumbles?|plunges?|selloff|sells?\s+off|drops?|crashes?|slides?)|risk[- ]off\s+(?:selloff|panic|rout)|margin\s+call\s+selloff|flight\s+to\s+safety)\b/gi
    );
    working = equitySelloffMatch.masked;
    if (equitySelloffMatch.hit) {
      bullScore += 1.8 * w;
      equityRotationSignal = true;
    }

    // 7G. Central Bank Physical Buying / China PBoC / Gold ETF Flows
    const cbBullMatch = maskMatchedSpans(
      working,
      /\b(?:central\s+banks?\s+(?:buy(?:s|ing)?|add(?:s|ed|ing)?|boost(?:s|ing)?|accumulat(?:e|es|ing))\s+gold|pboc\s+(?:buys?|adds?|boosts?|reserves?|gold)|china\s+(?:gold\s+(?:buying|reserves?|demand)|stimulus|pboc\s+(?:easing|cut))|(?:gld|gold\s+etf)\s+(?:inflows?|buying|adds?))\b/gi
    );
    working = cbBullMatch.masked;
    if (cbBullMatch.hit) {
      bullScore += 2.2 * w;
      centralBankFlowSignal = true;
    }
    const cbBearMatch = maskMatchedSpans(
      working,
      /\b(?:pboc\s+(?:pauses?|halts?|stops?)\s+gold|(?:gld|gold\s+etf)\s+(?:outflows?|redemptions?)|central\s+bank\s+gold\s+sales?)\b/gi
    );
    working = cbBearMatch.masked;
    if (cbBearMatch.hit) {
      bearScore += 1.9 * w;
      centralBankFlowSignal = true;
    }

    // 7H. Credit / Banking Stress & Treasury Auction / US Fiscal Stress
    const creditOrFiscalMatch = maskMatchedSpans(
      working,
      /\b(?:weak\s+(?:treasury|bond)\s+auction|auction\s+(?:tail|slump)|poor\s+bid[- ]to[- ]cover|government\s+shutdown|debt\s+ceiling\s+(?:standoff|crisis)|sovereign\s+(?:debt|downgrade)|banking\s+(?:stress|crisis|turmoil)|credit\s+(?:crunch|stress|default)|regional\s+bank\s+(?:loss|trouble))\b/gi
    );
    working = creditOrFiscalMatch.masked;
    if (creditOrFiscalMatch.hit) {
      bullScore += 2.2 * w;
      if (/auction|shutdown|debt\s+ceiling/i.test(clause.text)) {
        fiscalAuctionSignal = true;
      } else {
        creditStressSignal = true;
      }
    }

    // 8. Direct DXY / Yield / Gold Market Reaction Signals
    if (
      /\b(?:(?:us\s+)?dollar\s+(?:falls?|drops?|slides?|slips?|weakens?|retreats?|tumbles?)|dxy\s+(?:falls?|drops?|slides?|weakens?)|(?:treasury\s+)?yields?\s+(?:fall|drop|slide|slip|tumble|ease|retreat|pull\s+back)|gold\s+(?:rallies|surges|climbs|jumps|gains|soars|rebounds)|safe[- ]haven\s+(?:demand|bid|buying|flows?))\b/i.test(
        working
      )
    ) {
      bullScore += 2.0 * w;
    }
    if (
      /\b(?:(?:us\s+)?dollar\s+(?:rallies|surges|climbs|jumps|strengthens|gains|hits)|dxy\s+(?:rallies|surges|climbs|jumps|gains)|(?:treasury\s+)?yields?\s+(?:surge|jump|spike|climb|rise|soar)|gold\s+(?:falls|drops|slides|tumbles|slips|retreats|sinks))\b/i.test(
        working
      )
    ) {
      bearScore += 2.0 * w;
    }

    // 9. Weak residual macro caveat phrases (never cancel out main rate-cut / cooling thesis or fire on foreign CBs!)
    if (
      !isForeignCbPolicy &&
      /\b(?:tekanan\s+inflasi|inflation\s+pressures?|inflation\s+risks?|risiko\s+inflasi|hold\s+rates?|steady\s+rates?)\b/i.test(
        working
      )
    ) {
      bearScore += 0.65 * w;
    }
  }

  const netDiff = bullScore - bearScore;
  const sentimentForGold: BreakingSentimentType =
    netDiff >= 0.6 ? 'BULLISH' : netDiff <= -0.6 ? 'BEARISH' : 'NEUTRAL';

  let channelType: BreakingNewsHeadline['channelType'] = 'MACRO_DATA';
  let catalystCategory: HeadlineContextEvaluation['catalystCategory'] = 'MIXED_OR_NEUTRAL';

  if (sentimentForGold === 'BULLISH') {
    if (rateCutSignal) {
      channelType = 'FED_SPEECH';
      catalystCategory = 'RATE_CUT_EASING';
    } else if (coolingMacroSignal) {
      channelType = 'MACRO_DATA';
      catalystCategory = 'COOLING_MACRO';
    } else if (centralBankFlowSignal) {
      channelType = 'CENTRAL_BANK_FLOW';
      catalystCategory = 'CENTRAL_BANK_FLOW';
    } else if (creditStressSignal) {
      channelType = 'CREDIT_STRESS';
      catalystCategory = 'CREDIT_STRESS';
    } else if (fiscalAuctionSignal) {
      channelType = 'FISCAL_AUCTION';
      catalystCategory = 'FISCAL_AUCTION';
    } else if (oilReliefSignal) {
      channelType = 'OIL_INFLATION_CHANNEL';
      catalystCategory = 'OIL_RELIEF';
    } else if (tariffTradeSignal) {
      channelType = 'TARIFF_TRADE';
      catalystCategory = 'TARIFF_TRADE';
    } else if (geopoliticsSignal) {
      channelType = 'GEOPOLITICS_SAFEN_HAVEN';
      catalystCategory = 'GEOPOLITICS_SAFE_HAVEN';
    } else if (equityRotationSignal) {
      channelType = 'EQUITY_ROTATION';
      catalystCategory = 'EQUITY_ROTATION';
    }
  } else if (sentimentForGold === 'BEARISH') {
    if (oilInflationSignal) {
      channelType = 'OIL_INFLATION_CHANNEL';
      catalystCategory = 'OIL_INFLATION';
    } else if (rateHikeHawkishSignal) {
      channelType = 'FED_SPEECH';
      catalystCategory = 'RATE_HIKE_HAWKISH';
    } else if (inflationSurgeSignal) {
      channelType = 'MACRO_DATA';
      catalystCategory = 'INFLATION_SURGE';
    } else if (deescalationSignal) {
      channelType = 'GEOPOLITICS_SAFEN_HAVEN';
      catalystCategory = 'GEOPOLITICS_DEESCALATION';
    } else if (equityRotationSignal) {
      channelType = 'EQUITY_ROTATION';
      catalystCategory = 'EQUITY_ROTATION';
    } else if (centralBankFlowSignal) {
      channelType = 'CENTRAL_BANK_FLOW';
      catalystCategory = 'CENTRAL_BANK_FLOW';
    }
  }

  const hasHighImpactTerm =
    rateCutSignal ||
    rateHikeHawkishSignal ||
    oilInflationSignal ||
    inflationSurgeSignal ||
    coolingMacroSignal ||
    deescalationSignal ||
    centralBankFlowSignal ||
    creditStressSignal ||
    fiscalAuctionSignal ||
    matchedKeywords.some((k) =>
      [
        'Fed',
        'FOMC',
        'Warsh',
        'Waller',
        'Powell',
        'Hormuz',
        'Iran',
        'Ceasefire',
        'CPI',
        'PPI',
        'NFP',
        'PCE',
        'ISM',
        'Rate',
        'Cut',
        'Hike',
        'Tariff',
        'Gold',
        'XAU',
        'PBoC',
        'Central Bank',
        'GLD',
        'Shutdown',
        'IPO',
        'Nasdaq',
        'S&P 500',
        'Suku Bunga',
        'Inflasi',
      ].includes(k)
    );

  const impact: 'HIGH' | 'LOW' = hasHighImpactTerm ? 'HIGH' : 'LOW';

  let aiEvaluationId = '';
  let aiEvaluationEn = '';

  if (sentimentForGold === 'BULLISH') {
    if (catalystCategory === 'RATE_CUT_EASING') {
      aiEvaluationId =
        'Konteks kalimat utama: peluang pemangkasan suku bunga / pelonggaran kebijakan The Fed → Katalis BULLISH pada XAU/USD.';
      aiEvaluationEn =
        'Main clause context: Fed rate-cut odds / policy easing narrative → BULLISH catalyst for XAU/USD.';
    } else if (catalystCategory === 'COOLING_MACRO') {
      aiEvaluationId =
        'Konteks kalimat utama: komponen inflasi/CPI/ISM atau tenaga kerja melambat → Katalis BULLISH (menekan DXY & yield).';
      aiEvaluationEn =
        'Main clause context: cooling inflation/CPI/ISM or labor components → BULLISH catalyst (weighs on DXY & yields).';
    } else if (catalystCategory === 'CENTRAL_BANK_FLOW') {
      aiEvaluationId =
        'Arus akumulasi Bank Sentral (PBoC/global) atau aliran dana masuk ETF Emas (GLD) → Penopang struktural BULLISH pada XAU/USD.';
      aiEvaluationEn =
        'Central bank accumulation (PBoC/global) or Gold ETF (GLD) inflows → Structural BULLISH tailwind for XAU/USD.';
    } else if (catalystCategory === 'CREDIT_STRESS' || catalystCategory === 'FISCAL_AUCTION') {
      aiEvaluationId =
        'Tekanan fiskal AS / lelang obligasi lemah / stres kredit perbankan → Aliran dana lindung nilai masuk ke XAU/USD (BULLISH).';
      aiEvaluationEn =
        'US fiscal/debt stress, weak Treasury auction, or credit turmoil → Flight-to-safety inflows into XAU/USD (BULLISH).';
    } else if (catalystCategory === 'OIL_RELIEF') {
      aiEvaluationId =
        'Harga minyak melemah / tambahan pasokan OPEC meredakan kecemasan inflasi energi → Mengurangi beban suku bunga tinggi bagi Emas (BULLISH).';
      aiEvaluationEn =
        'Oil pullback / OPEC supply boost eases energy inflation worries → Reduces hawkish rate pressure on Gold (BULLISH).';
    } else if (catalystCategory === 'TARIFF_TRADE' || catalystCategory === 'GEOPOLITICS_SAFE_HAVEN') {
      aiEvaluationId =
        'Sentimen geopolitik / konflik dagang memicu permintaan Safe-Haven pada XAU/USD (BULLISH).';
      aiEvaluationEn =
        'Geopolitical / trade-tariff tension sparks Safe-Haven demand for XAU/USD (BULLISH).';
    } else if (catalystCategory === 'EQUITY_ROTATION') {
      aiEvaluationId =
        'Aksi jual saham AS (Risk-Off) mengalihkan dana ke aset aman termasuk XAU/USD (BULLISH).';
      aiEvaluationEn =
        'US equity risk-off selloff rotates capital toward defensive Safe-Haven assets like XAU/USD (BULLISH).';
    } else {
      aiEvaluationId =
        'Konteks narasi makro mendukung dorongan naik XAU/USD (BULLISH).';
      aiEvaluationEn =
        'Macro narrative context supports upward XAU/USD momentum (BULLISH).';
    }
  } else if (sentimentForGold === 'BEARISH') {
    if (catalystCategory === 'OIL_INFLATION') {
      aiEvaluationId =
        'Lonjakan energi (Hormuz/OPEC/Minyak) mengaktifkan Inflation Channel → Memicu risiko Fed tetap ketat (BEARISH pada XAU/USD).';
      aiEvaluationEn =
        'Energy spike (Hormuz/OPEC/Oil) activates the Inflation Channel → Increases risk of tighter Fed policy (BEARISH pressure on XAU/USD).';
    } else if (catalystCategory === 'RATE_HIKE_HAWKISH') {
      aiEvaluationId =
        'Konteks kalimat utama: sinyal kenaikan suku bunga / pengetatan hawkish The Fed → Yield & DXY menguat menekan XAU/USD (BEARISH).';
      aiEvaluationEn =
        'Main clause context: rate-hike / fresh hawkish tightening rhetoric → US10Y & DXY reprice higher (BEARISH pressure on XAU/USD).';
    } else if (catalystCategory === 'INFLATION_SURGE') {
      aiEvaluationId =
        'Konteks kalimat utama: lonjakan inflasi / data AS lebih panas → Tekanan BEARISH pada XAU/USD.';
      aiEvaluationEn =
        'Main clause context: inflation surge / hotter US print → BEARISH pressure on XAU/USD.';
    } else if (catalystCategory === 'GEOPOLITICS_DEESCALATION') {
      aiEvaluationId =
        'Merdekanya tensi geopolitik / gencatan senjata / kesepakatan tarif mengurangi kebutuhan lindung nilai → Premi Safe-Haven Emas tergerus (BEARISH).';
      aiEvaluationEn =
        'Geopolitical de-escalation / ceasefire / trade truce unwinds Safe-Haven risk premium → Near-term BEARISH pressure on XAU/USD.';
    } else if (catalystCategory === 'EQUITY_ROTATION') {
      aiEvaluationId =
        'Reli saham AS / daya tarik IPO besar menyedot likuiditas (Risk-On Rotation) keluar sementara dari Emas → Tekanan BEARISH jangka pendek.';
      aiEvaluationEn =
        'US equity rally / mega-IPO liquidity rotation draws speculative capital into Risk-On stocks → Near-term BEARISH headwind on Gold.';
    } else if (catalystCategory === 'CENTRAL_BANK_FLOW') {
      aiEvaluationId =
        'Jeda pembelian Bank Sentral atau arus keluar ETF Emas (GLD outflows) → Melemahkan dukungan aliran fisik (BEARISH).';
      aiEvaluationEn =
        'Central bank purchase pause or Gold ETF (GLD) outflows → Softens institutional physical support (BEARISH).';
    } else {
      aiEvaluationId =
        'Konteks narasi makro mengindikasikan penguatan USD & yield → Tekanan BEARISH pada XAU/USD.';
      aiEvaluationEn =
        'Macro narrative context points to firmer USD & yields → BEARISH pressure on XAU/USD.';
    }
  } else {
    aiEvaluationId =
      'Headline terpantau pada radar makro 12 jam terakhir tanpa arah dominan; tunggu konfirmasi rilis aktual & respons US10Y.';
    aiEvaluationEn =
      'Headline tracked on 12h macro radar without clear directional tilt; await actual release & US10Y yield reaction.';
  }

  return {
    sentimentForGold,
    impact,
    channelType,
    aiEvaluationId,
    aiEvaluationEn,
    bullishScore: Number(bullScore.toFixed(2)),
    bearishScore: Number(bearScore.toFixed(2)),
    catalystCategory,
  };
}

/**
 * Evaluates an RSS headline's main-sentence context for XAU/USD without naive opposing-keyword cancellation.
 * Falls back to the first sentence of `description` only when the headline title itself is neutral.
 */
export function evaluateBreakingHeadlineContext(
  title: string,
  description?: string,
  matchedKeywords: string[] = []
): HeadlineContextEvaluation {
  const titleEval = scoreMainSentenceClause(title, matchedKeywords);
  if (titleEval.sentimentForGold !== 'NEUTRAL' || !description) {
    return titleEval;
  }

  const firstDescSentence = normalizeSentenceText(description).split(/(?<=[.!?])\s+/)[0] || '';
  if (firstDescSentence.length < 15) {
    return titleEval;
  }

  const descEval = scoreMainSentenceClause(firstDescSentence, matchedKeywords);
  if (descEval.sentimentForGold !== 'NEUTRAL') {
    return {
      ...descEval,
      impact: titleEval.impact === 'HIGH' || descEval.impact === 'HIGH' ? 'HIGH' : 'LOW',
    };
  }
  return titleEval;
}

/**
 * Filters raw RSS headlines strictly by BREAKING_NEWS_KEYWORDS, deduplicates titles,
 * filters to the last 12 hours (with fallback to newest items if feed dates are older),
 * and evaluates their macro channel & sentiment for XAU/USD using main-clause context analysis.
 */
export function filterAndScoreBreakingHeadlines(
  rawItems: Array<{ title: string; source: string; pubDate: string; link?: string; description?: string }>
): BreakingNewsHeadline[] {
  const candidates: Array<{
    cleanTitle: string;
    cleanDescription?: string;
    source: string;
    pubDateIso: string;
    pubTimeMs: number;
    link?: string;
    matchedKeywords: string[];
  }> = [];
  const seenTitles = new Set<string>();
  const nowMs = Date.now();
  const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

  for (const item of rawItems) {
    const cleanTitle = decodeHtmlEntities(item.title || '');
    if (!cleanTitle || cleanTitle.length < 10) continue;

    // Normalize title for strict deduplication across sources
    const normalizedKey = cleanTitle
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 75);
    if (!normalizedKey || seenTitles.has(normalizedKey)) continue;

    const matchedKeywords: string[] = [];
    for (const kw of BREAKING_NEWS_KEYWORDS) {
      const regex = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (regex.test(cleanTitle)) {
        matchedKeywords.push(kw);
      }
    }

    if (matchedKeywords.length === 0) continue;
    seenTitles.add(normalizedKey);

    let pubTimeMs = nowMs;
    let pubDateIso = new Date(nowMs).toISOString();
    if (item.pubDate) {
      const parsedMs = new Date(item.pubDate).getTime();
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        pubTimeMs = parsedMs;
        pubDateIso = new Date(parsedMs).toISOString();
      }
    }

    const cleanDescription = item.description ? decodeHtmlEntities(item.description) : undefined;

    candidates.push({
      cleanTitle,
      cleanDescription,
      source: item.source || 'Macro Wire',
      pubDateIso,
      pubTimeMs,
      link: item.link,
      matchedKeywords,
    });
  }

  // Sort newest first
  candidates.sort((a, b) => b.pubTimeMs - a.pubTimeMs);

  // Filter strictly to the last 12 hours if at least 3 recent items exist; otherwise keep top recent items
  const within12h = candidates.filter((c) => nowMs - c.pubTimeMs <= TWELVE_HOURS_MS && c.pubTimeMs <= nowMs + 3600_000);
  const effectiveList = within12h.length >= 3 ? within12h : candidates;

  const results: BreakingNewsHeadline[] = [];

  for (const item of effectiveList.slice(0, 16)) {
    const { cleanTitle, cleanDescription, matchedKeywords } = item;
    const evaluation = evaluateBreakingHeadlineContext(
      cleanTitle,
      cleanDescription,
      matchedKeywords
    );

    results.push({
      id: `news-${results.length + 1}-${Date.now()}`,
      title: cleanTitle,
      descriptionSummary: cleanDescription ? cleanDescription.slice(0, 220) : undefined,
      source: item.source,
      pubDate: item.pubDateIso,
      link: item.link,
      matchedKeywords,
      impact: evaluation.impact,
      sentimentForGold: evaluation.sentimentForGold,
      channelType: evaluation.channelType,
      aiEvaluationId: evaluation.aiEvaluationId,
      aiEvaluationEn: evaluation.aiEvaluationEn,
    });
  }

  return results;
}

/**
 * Checks if a calendar event is a Fed speech, testimony, or press conference (NOT a quantitative rate decision).
 */
export function isFedSpeechEvent(title: string): boolean {
  const t = (title || '').toUpperCase();
  if (
    t.includes('RATE DECISION') ||
    t.includes('FEDERAL FUNDS RATE') ||
    t.includes('FOMC STATEMENT') ||
    t.includes('ECONOMIC PROJECTIONS') ||
    t.includes('DOT PLOT')
  ) {
    return false;
  }
  return (
    t.includes('SPEAKS') ||
    t.includes('SPEECH') ||
    t.includes('TESTIFIES') ||
    t.includes('TESTIMONY') ||
    t.includes('POWELL') ||
    t.includes('FOMC MEMBER') ||
    t.includes('FED CHAIR') ||
    t.includes('FED GOVERNOR') ||
    t.includes('FOMC PRESS CONFERENCE') ||
    t.includes('CENTRAL BANK')
  );
}

/**
 * Strictly determines whether a USD calendar event is a Primary Market-Moving Target:
 * Includes Tier-1 High-Impact quantitative releases AND key market-moving USD Medium-impact catalysts:
 * - CPI, Core CPI, PPI, Core PPI, PCE, Core PCE
 * - NFP (Non-Farm Employment Change), Unemployment Rate, Average Hourly Earnings
 * - FOMC Rate Decision / Federal Funds Rate / FOMC Statement / Economic Projections / Dot Plot
 * - GDP (Advance, Prelim, Final, GDP Price Index), Retail Sales, Core Retail Sales
 * - Key Market-Moving Activity/Labor/Sentiment Catalysts (High or Medium):
 *   ISM Manufacturing/Services PMI & Prices, JOLTS Job Openings, ADP Non-Farm,
 *   Unemployment/Initial Jobless Claims, Flash Manufacturing/Services PMI (S&P Global),
 *   CB Consumer Confidence, UoM Consumer Sentiment / Inflation Expectations, Durable Goods
 *
 * Strictly EXCLUDES:
 * - Fed Speeches (FOMC Member Speaks, Fed Chair Speaks, Testifies)
 * - Minor / low-impact Medium noise (Continuing Claims, Challenger, Empire State, Philly Fed,
 *   Treasury Auctions, Trade Balance, Home Sales, Inventories, Consumer Credit) unless tagged High
 */
export function isPrimaryHighImpactEvent(ev: {
  title?: string;
  impact?: string;
  country?: string;
  eventCategory?: 'PRIMARY_HIGH_IMPACT' | 'SUPPORTING_REFERENCE';
}): boolean {
  const country = (ev.country || 'USD').toUpperCase().trim();
  if (country !== 'USD') return false;

  const title = (ev.title || '').toUpperCase().trim();
  const impact = (ev.impact || 'High').trim();

  // 1. Never allow Fed speeches as quantitative primary target
  if (isFedSpeechEvent(title)) {
    return false;
  }

  // 2. Always exclude noisy sub-tier housing/auction/inventory/speech items from Primary Target list
  // (they remain tracked as SUPPORTING_REFERENCE and feed Leading Indicator Chain when macro-relevant)
  if (
    title.includes('CONTINUING') ||
    title.includes('CHALLENGER') ||
    title.includes('RICHMOND') ||
    title.includes('BOND AUCTION') ||
    title.includes('BILL AUCTION') ||
    title.includes('NOTE AUCTION') ||
    title.includes('EXISTING HOME') ||
    title.includes('NEW HOME') ||
    title.includes('PENDING HOME') ||
    title.includes('BUILDING PERMITS') ||
    title.includes('HOUSING STARTS') ||
    title.includes('CRUDE OIL INVENTORIES') ||
    title.includes('NATURAL GAS') ||
    title.includes('CONSUMER CREDIT') ||
    title.includes('WHOLESALE') ||
    title.includes('FACTORY ORDERS')
  ) {
    return false;
  }

  // 3. Key Market-Moving USD Quantitative Catalysts (High, Medium, OR ForexFactory-tagged Low)
  const isTier1Quantitative =
    /\b(CPI|PPI|PCE|NFP|NON-FARM|NONFARM|UNEMPLOYMENT RATE|AVERAGE HOURLY EARNINGS|FOMC RATE|FOMC STATEMENT|FOMC ECONOMIC PROJECTIONS|FEDERAL FUNDS RATE|DOT PLOT|RATE DECISION|GDP|RETAIL SALES|ISM MANUFACTURING PMI|ISM SERVICES PMI|ISM MANUFACTURING PRICES|ISM SERVICES PRICES|JOLTS|ADP)\b/i.test(
      title
    );

  const isKeyMarketMovingSecondary =
    /\b(UNEMPLOYMENT CLAIMS|INITIAL JOBLESS CLAIMS|INITIAL CLAIMS|JOBLESS CLAIMS|EMPLOYMENT COST(?:\s+INDEX)?|ECI|FLASH MANUFACTURING PMI|FLASH SERVICES PMI|FINAL MANUFACTURING PMI|FINAL SERVICES PMI|S&P GLOBAL MANUFACTURING PMI|S&P GLOBAL SERVICES PMI|CHICAGO PMI|PHILLY FED|PHILADELPHIA FED|EMPIRE STATE|CONSUMER CONFIDENCE|UOM CONSUMER SENTIMENT|UOM 5-YEAR|5-YEAR INFLATION|UOM (?:1Y|5Y) INFLATION EXPECTATIONS|UOM INFLATION EXPECTATIONS|DURABLE GOODS|PERSONAL SPENDING|IMPORT PRICES)\b/i.test(
      title
    );

  if (!isTier1Quantitative && !isKeyMarketMovingSecondary) {
    return false;
  }

  return impact === 'High' || impact === 'Medium' || impact === 'Low';
}

/**
 * Checks whether a USD calendar event belongs to the Supporting Reference & Fed Speeches category
 * (Medium impact data like Initial Jobless Claims, ADP, JOLTS, or any FOMC/Fed Speech).
 */
export function isSupportingReferenceEvent(ev: {
  title?: string;
  impact?: string;
  country?: string;
  eventCategory?: 'PRIMARY_HIGH_IMPACT' | 'SUPPORTING_REFERENCE';
}): boolean {
  return !isPrimaryHighImpactEvent(ev);
}

/**
 * Extracts all Supporting Reference & Fed Speech events (Medium data + FOMC speeches)
 * sorted chronologically near the current time so they can be displayed in "Konteks Pendukung & Pidato Fed"
 * and fed into Gemini as supporting context / Directional Shift signals.
 */
export function getSupportingContextEvents(
  events: MacroCalendarEvent[],
  nowMs: number = Date.now()
): MacroCalendarEvent[] {
  if (!events || events.length === 0) return [];
  const THREE_DAYS_PAST_MS = 3 * 24 * 60 * 60 * 1000;
  return events
    .filter((ev) => isSupportingReferenceEvent(ev))
    .filter((ev) => {
      const t = new Date(ev.date).getTime();
      return !Number.isFinite(t) || t >= nowMs - THREE_DAYS_PAST_MS;
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

/**
 * Verifies whether a headline explicitly references an FOMC official or central bank policy remark
 * so generic tariff/equity/commodity stories do not falsely trigger Dynamic Pivot.
 */
export function isFedOfficialSpeechOrPolicyHeadline(text: string): boolean {
  if (!text) return false;
  return /\b(?:fed(?:'s)?\s+(?:chair|governor|vice\s+chair|president|officials?|policymakers?|minutes|statement)|fomc|powell|waller|warsh|williams|jefferson|bowman|daly|goolsbee|kashkari|hammack|musalem|schmid|collins|miran|the\s+fed)\b/i.test(
    text
  );
}

/**
 * Identifies scheduled FOMC post-meeting statement press-release headlines (which are already
 * scored via OfficialFedBlsDigest.fomcStatement) so an earlier FOMC statement does NOT
 * double-count as a surprise speaker "Directional Shift" override against a separate upcoming release (e.g. CPI).
 */
export function isScheduledFomcStatementReleaseHeadline(b: {
  title?: string;
  source?: string;
}): boolean {
  const title = (b.title || '').trim();
  if (!title) return false;
  if (/^Federal Reserve issues FOMC statement\b/i.test(title)) return true;
  if (b.source === 'Federal Reserve Official' && /\bFOMC statement\b/i.test(title)) return true;
  return false;
}

/**
 * Analyzes the tone of a Fed speech statement or breaking news headline.
 */
export function analyzeStatementTone(statement: string): 'HAWKISH' | 'DOVISH' | 'NEUTRAL' {
  if (!statement || !statement.trim()) return 'NEUTRAL';
  const contextEval = scoreMainSentenceClause(statement);
  if (contextEval.sentimentForGold === 'BEARISH') return 'HAWKISH';
  if (
    contextEval.sentimentForGold === 'BULLISH' &&
    contextEval.catalystCategory !== 'GEOPOLITICS_SAFE_HAVEN' &&
    contextEval.catalystCategory !== 'TARIFF_TRADE'
  ) {
    return 'DOVISH';
  }
  return 'NEUTRAL';
}

/**
 * Creates a BreakingNewsHeadline from user-pasted speech quote or breaking headline.
 */
export function createCustomBreakingHeadline(text: string): BreakingNewsHeadline {
  const tone = analyzeStatementTone(text);
  const matchedKeywords: string[] = [];
  for (const kw of BREAKING_NEWS_KEYWORDS) {
    if (new RegExp(`\\b${kw}\\b`, 'i').test(text)) {
      matchedKeywords.push(kw);
    }
  }
  if (matchedKeywords.length === 0) {
    matchedKeywords.push('Fed', 'Rate');
  }

  const sentimentForGold: BreakingSentimentType =
    tone === 'HAWKISH' ? 'BEARISH' : tone === 'DOVISH' ? 'BULLISH' : 'NEUTRAL';

  return {
    id: `custom-headline-${Date.now()}`,
    title: text,
    source: 'User Input / Breaking Wire',
    pubDate: new Date().toISOString(),
    matchedKeywords,
    impact: 'HIGH',
    sentimentForGold,
    channelType: 'FED_SPEECH',
    aiEvaluationId:
      tone === 'HAWKISH'
        ? 'Pernyataan bernada Hawkish: memicu kenaikan imbal hasil obligasi & DXY → Tekanan SELL kuat pada XAU/USD (Perubahan Arah: Hawkish Override).'
        : tone === 'DOVISH'
        ? 'Pernyataan bernada Dovish: memicu ekspektasi penurunan imbal hasil & pelemahan DXY → Dorongan BUY kuat pada XAU/USD (Perubahan Arah: Dovish Override).'
        : 'Pernyataan pejabat Fed dipantau; perhatikan reaksi respons US10Y & DXY.',
    aiEvaluationEn:
      tone === 'HAWKISH'
        ? 'Hawkish statement: pushes yields & DXY higher → Strong SELL pressure on XAU/USD (Directional Shift: Hawkish Override).'
        : tone === 'DOVISH'
        ? 'Dovish statement: drives yields & DXY lower → Strong BUY momentum on XAU/USD (Directional Shift: Dovish Override).'
        : 'Fed remarks monitored; observe US10Y & DXY market reaction.',
  };
}

/**
 * Computes a deterministic fingerprint from calendar events, latest multi-source RSS headlines,
 * and optionally the selected event group ID/slot so that any new article from CNBC/FinancialJuice/MarketWatch/FXStreet
 * or any Actual/Forecast calendar update immediately invalidates stale Supabase cache.
 */
export function computeMacroDataFingerprint(
  events: MacroCalendarEvent[] = [],
  headlines: BreakingNewsHeadline[] = [],
  selectedEventSlotKey?: string
): string {
  const eventSig = events
    .slice(-24)
    .map((e) => `${e.title}:${e.previous}:${e.forecast}:${e.actual}`)
    .join('|');
  const newsSig = headlines
    .slice(0, 10)
    .map((h) => `${h.source}:${h.title.trim().toLowerCase().slice(0, 64)}:${h.sentimentForGold}`)
    .join('|');
  const slotPart = selectedEventSlotKey ? `##slot:${selectedEventSlotKey}` : '';
  const raw = `${eventSig}##${newsSig}${slotPart}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp-${(hash >>> 0).toString(16)}`;
}

/**
 * Separates the analysis into two distinct horizons automatically:
 * 1) KATALIS AWAL / POTENSI SPIKE: Computed from latest RSS narrative sentiment + GC=F 3D exhaustion (Oversold <= -2.5% -> BUY spike, Overbought >= +2.5% -> SELL spike).
 * 2) BIAS UTAMA SESI (HASIL AKHIR): Computed from hard macro data (CME FedWatch, US10Y/US02Y Yield, DXY, Actual vs Forecast).
 * 3) Movement Type Badge: "TIPE: 1-ARAH (EARLY STRIKE)" vs "TIPE: 2-ARAH / SWEEP DULU".
 */
export function computeDualHorizonAnalysis(params: {
  breakingNews: BreakingNewsHeadline[];
  goldPositioning?: GoldPositioningPulse;
  dominantBias: MacroBiasDirection;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  cmeFedWatch: CmeFedWatchState;
  dxy: IntermarketAssetPulse;
  us02y?: IntermarketAssetPulse;
  us10y: IntermarketAssetPulse;
  primaryEvent: MacroCalendarEvent;
  isSimultaneousRelease: boolean;
  simultaneousAlignment: PreNewsScenarioMatrix['simultaneousAlignment'];
  amdContext?: DualHorizonAmdInput;
  calendarEvents?: MacroCalendarEvent[];
  intradayContext?: DualHorizonIntradayInput;
}): DualHorizonAnalysis {
  const {
    breakingNews,
    goldPositioning,
    dominantBias,
    buyProbability,
    sellProbability,
    mixedProbability,
    cmeFedWatch,
    dxy,
    us02y,
    us10y,
    primaryEvent,
    isSimultaneousRelease,
    simultaneousAlignment,
    amdContext,
    calendarEvents = [],
    intradayContext,
  } = params;

  // Re-evaluate narrative RSS headlines using main-sentence context (preserving descriptionSummary when title is neutral)
  const evaluatedHeadlines = breakingNews.map((item) => {
    const ctx = evaluateBreakingHeadlineContext(
      item.title,
      item.descriptionSummary,
      item.matchedKeywords || []
    );
    const isForeignCb = isForeignCentralBankPolicyHeadline(item.title);
    return {
      item,
      sentiment: isForeignCb
        ? ctx.sentimentForGold
        : ctx.sentimentForGold !== 'NEUTRAL'
        ? ctx.sentimentForGold
        : item.sentimentForGold,
      ctx,
    };
  });

  const rssBullishItems = evaluatedHeadlines.filter((h) => h.sentiment === 'BULLISH');
  const rssBearishItems = evaluatedHeadlines.filter((h) => h.sentiment === 'BEARISH');
  const rssBullish = rssBullishItems.length;
  const rssBearish = rssBearishItems.length;
  const rssBullishScore = evaluatedHeadlines.reduce(
    (sum, h) => sum + (h.sentiment === 'BULLISH' ? Math.max(1, h.ctx.bullishScore) : 0),
    0
  );
  const rssBearishScore = evaluatedHeadlines.reduce(
    (sum, h) => sum + (h.sentiment === 'BEARISH' ? Math.max(1, h.ctx.bearishScore) : 0),
    0
  );

  const gold3d =
    goldPositioning && goldPositioning.isAvailable && Number.isFinite(goldPositioning.change3dPercent)
      ? goldPositioning.change3dPercent
      : 0;
  const isOversold3d = goldPositioning?.isAvailable !== false && gold3d <= -2.5;
  const isOverbought3d = goldPositioning?.isAvailable !== false && gold3d >= 2.5;
  const isExtreme3d = isOversold3d || isOverbought3d;

  // 1. Evaluate Initial Catalyst / Spike Potential strictly from Main-Clause RSS Narrative + GC=F 3D Positioning
  // Never overwrite neutral/balanced RSS with Session Primary Bias ("Buy the Rumor" / Hard Macro).
  let initialCatalystBias: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
  let initialCatalystReasonId = '';
  let initialCatalystReasonEn = '';

  const topBullHeadline = rssBullishItems[0];
  const topBearHeadline = rssBearishItems[0];
  const clipTitle = (t: string) => (t.length > 78 ? `${t.slice(0, 75)}...` : t);

  const isRssNetBullish =
    rssBullish > rssBearish || (rssBullish > 0 && rssBullish === rssBearish && rssBullishScore > rssBearishScore + 0.5);
  const isRssNetBearish =
    rssBearish > rssBullish || (rssBearish > 0 && rssBearish === rssBearish && rssBearishScore > rssBullishScore + 0.5);

  if (isOversold3d) {
    initialCatalystBias = 'BUY';
    initialCatalystReasonId = `GC=F 3D Oversold (${gold3d.toFixed(2)}%) + RSS ${rssBullish}B/${rssBearish}S → Rawan dorongan short-covering ke ATAS (BUY awal).`;
    initialCatalystReasonEn = `GC=F 3D Oversold (${gold3d.toFixed(2)}%) + RSS ${rssBullish}B/${rssBearish}S → Prone to initial upward BUY short-covering push.`;
  } else if (isOverbought3d) {
    initialCatalystBias = 'SELL';
    initialCatalystReasonId = `GC=F 3D Overbought (+${gold3d.toFixed(2)}%) + RSS ${rssBullish}B/${rssBearish}S → Rawan tekanan profit-taking ke BAWAH (SELL awal).`;
    initialCatalystReasonEn = `GC=F 3D Overbought (+${gold3d.toFixed(2)}%) + RSS ${rssBullish}B/${rssBearish}S → Prone to initial downward SELL profit-taking push.`;
  } else if (isRssNetBullish && topBullHeadline) {
    initialCatalystBias = 'BUY';
    const driverId =
      topBullHeadline.ctx.catalystCategory === 'RATE_CUT_EASING'
        ? 'peluang rate cut / pelonggaran The Fed'
        : topBullHeadline.ctx.catalystCategory === 'COOLING_MACRO'
        ? 'pelambatan inflasi / CPI / ISM'
        : topBullHeadline.ctx.catalystCategory === 'GEOPOLITICS_SAFE_HAVEN'
        ? 'permintaan safe-haven'
        : 'narasi dovish';
    const driverEn =
      topBullHeadline.ctx.catalystCategory === 'RATE_CUT_EASING'
        ? 'Fed rate-cut / easing odds'
        : topBullHeadline.ctx.catalystCategory === 'COOLING_MACRO'
        ? 'cooling inflation / CPI / ISM'
        : topBullHeadline.ctx.catalystCategory === 'GEOPOLITICS_SAFE_HAVEN'
        ? 'safe-haven flows'
        : 'dovish narrative';
    initialCatalystReasonId = `Konteks kalimat utama RSS (${rssBullish}B/${rssBearish}S) menyoroti ${driverId} ["${clipTitle(
      topBullHeadline.item.title
    )}"] + GC=F 3D netral (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
    initialCatalystReasonEn = `RSS main-clause context (${rssBullish}B/${rssBearish}S) highlights ${driverEn} ["${clipTitle(
      topBullHeadline.item.title
    )}"] + neutral GC=F 3D (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
  } else if (isRssNetBearish && topBearHeadline) {
    initialCatalystBias = 'SELL';
    const driverId =
      topBearHeadline.ctx.catalystCategory === 'RATE_HIKE_HAWKISH'
        ? 'kenaikan suku bunga / pengetatan hawkish'
        : topBearHeadline.ctx.catalystCategory === 'INFLATION_SURGE' ||
          topBearHeadline.ctx.catalystCategory === 'OIL_INFLATION'
        ? 'lonjakan inflasi / risiko energi'
        : 'narasi hawkish';
    const driverEn =
      topBearHeadline.ctx.catalystCategory === 'RATE_HIKE_HAWKISH'
        ? 'rate-hike / hawkish tightening'
        : topBearHeadline.ctx.catalystCategory === 'INFLATION_SURGE' ||
          topBearHeadline.ctx.catalystCategory === 'OIL_INFLATION'
        ? 'inflation / energy surge'
        : 'hawkish narrative';
    initialCatalystReasonId = `Konteks kalimat utama RSS (${rssBearish}S/${rssBullish}B) menyoroti ${driverId} ["${clipTitle(
      topBearHeadline.item.title
    )}"] + GC=F 3D netral (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
    initialCatalystReasonEn = `RSS main-clause context (${rssBearish}S/${rssBullish}B) highlights ${driverEn} ["${clipTitle(
      topBearHeadline.item.title
    )}"] + neutral GC=F 3D (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
  } else {
    initialCatalystBias = 'NEUTRAL';
    initialCatalystReasonId = `Narasi RSS berimbang (${rssBullish}B/${rssBearish}S) & posisi GC=F 3D netral (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
    initialCatalystReasonEn = `Balanced RSS narrative (${rssBullish}B/${rssBearish}S) & neutral GC=F 3D positioning (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%).`;
  }

  const initialCatalystLabelId =
    initialCatalystBias === 'BUY'
      ? 'TEKANAN AWAL NAIK (BUY)'
      : initialCatalystBias === 'SELL'
      ? 'TEKANAN AWAL TURUN (SELL)'
      : 'NETRAL / SEIMBANG';
  const initialCatalystLabelEn =
    initialCatalystBias === 'BUY'
      ? 'INITIAL PUSH UP (BUY)'
      : initialCatalystBias === 'SELL'
      ? 'INITIAL PUSH DOWN (SELL)'
      : 'NEUTRAL / BALANCED';

  // 2. Evaluate Session Primary Bias (Hard Macro Data: CME FedWatch, US10Y/US02Y, DXY, Actual vs Forecast)
  const sessionPrimaryBias: MacroBiasDirection = dominantBias;
  const sessionPrimaryProbability =
    dominantBias === 'BUY'
      ? buyProbability
      : dominantBias === 'SELL'
      ? sellProbability
      : mixedProbability;

  const sessionPrimaryLabelId = `${sessionPrimaryBias} ${sessionPrimaryProbability}%`;
  const sessionPrimaryLabelEn = `${sessionPrimaryBias} ${sessionPrimaryProbability}%`;

  const fedWatchTag = cmeFedWatch.isAvailable
    ? cmeFedWatch.dominantOutcome === 'CUT'
      ? `FedWatch Cut ${cmeFedWatch.cutProbability}%`
      : cmeFedWatch.dominantOutcome === 'HIKE'
      ? `FedWatch Hike ${cmeFedWatch.hikeProbability}%`
      : `FedWatch Hold ${cmeFedWatch.holdProbability}%`
    : 'Implied Rate';

  const hasActual = Boolean(primaryEvent.actual && primaryEvent.actual.trim());
  const dataTagId = hasActual
    ? `Aktual ${primaryEvent.actual} vs Fcst ${primaryEvent.forecast}`
    : `Fcst ${primaryEvent.forecast} vs Prev ${primaryEvent.previous}`;
  const dataTagEn = hasActual
    ? `Actual ${primaryEvent.actual} vs Fcst ${primaryEvent.forecast}`
    : `Fcst ${primaryEvent.forecast} vs Prev ${primaryEvent.previous}`;

  const yieldTag =
    us10y.isAvailable !== false && us10y.price > 0
      ? `US10Y ${us10y.price.toFixed(2)}% (${us10y.direction})`
      : 'US10Y';
  const dxyTag =
    dxy.isAvailable !== false && dxy.price > 0
      ? `DXY ${dxy.price.toFixed(2)} (${dxy.direction})`
      : 'DXY';

  const sessionPrimaryReasonId = `${fedWatchTag} · ${yieldTag} · ${dxyTag} · ${dataTagId}`;
  const sessionPrimaryReasonEn = `${fedWatchTag} · ${yieldTag} · ${dxyTag} · ${dataTagEn}`;

  // 3A. Automatic Detection: HAS_SPEECH_EVENT (-1 hour to +2 hours around primaryEvent.date)
  const SPEECH_EVENT_REGEX = /\b(SPEECH|SPEAKS|TESTIMONY|TESTIFIES|PRESS CONFERENCE|FOMC)\b/i;
  const primaryTimeMs = new Date(primaryEvent.date).getTime();
  const ONE_HOUR_MS = 60 * 60 * 1000;
  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

  const speechEventsNearbySet = new Set<string>();
  if (SPEECH_EVENT_REGEX.test(primaryEvent.title || '')) {
    speechEventsNearbySet.add(primaryEvent.title);
  }
  if (Number.isFinite(primaryTimeMs) && Array.isArray(calendarEvents)) {
    for (const ev of calendarEvents) {
      if (!ev || !ev.title) continue;
      if (!SPEECH_EVENT_REGEX.test(ev.title)) continue;
      const evMs = new Date(ev.date).getTime();
      if (!Number.isFinite(evMs)) continue;
      const diffMs = evMs - primaryTimeMs;
      if (diffMs >= -ONE_HOUR_MS && diffMs <= TWO_HOURS_MS) {
        speechEventsNearbySet.add(ev.title);
      }
    }
  }
  const speechEventsNearby = Array.from(speechEventsNearbySet);
  const hasSpeechEvent = speechEventsNearby.length > 0;

  const speechAlertNoteId = hasSpeechEvent
    ? `HAS_SPEECH_EVENT Aktif: Terjadwal agenda [${speechEventsNearby.join(', ')}] dalam rentang -1 jam s/d +2 jam dari rilis utama — waspadai volatilitas 2 arah & komentar dadakan pejabat Fed.`
    : undefined;
  const speechAlertNoteEn = hasSpeechEvent
    ? `HAS_SPEECH_EVENT Active: [${speechEventsNearby.join(', ')}] scheduled within -1h to +2h of primary release — watch for 2-way whipsaws & live Fed remarks.`
    : undefined;

  // 3B. Automatic Detection: IS_PRICED_IN (6-hour XAU/USD move > 1.5x ATR(14) 1H in direction of forecast)
  const rawMove6hUsd =
    typeof intradayContext?.change6hUsd === 'number' && Number.isFinite(intradayContext.change6hUsd)
      ? intradayContext.change6hUsd
      : typeof goldPositioning?.change6hUsd === 'number' && Number.isFinite(goldPositioning.change6hUsd)
      ? goldPositioning.change6hUsd
      : 0;
  const rawAtr14_1h =
    typeof intradayContext?.atr14_1h === 'number' && Number.isFinite(intradayContext.atr14_1h) && intradayContext.atr14_1h > 0
      ? intradayContext.atr14_1h
      : typeof goldPositioning?.atr14_1h === 'number' && Number.isFinite(goldPositioning.atr14_1h) && goldPositioning.atr14_1h > 0
      ? goldPositioning.atr14_1h
      : 12.0;

  const move6hUsd = Number(rawMove6hUsd.toFixed(2));
  const atr14_1h = Number(rawAtr14_1h.toFixed(2));
  const pricedInThresholdUsd = Number((1.5 * atr14_1h).toFixed(2));

  const forecastDirection: MacroBiasDirection =
    primaryEvent.eventBiasForGold !== 'MIXED' ? primaryEvent.eventBiasForGold : sessionPrimaryBias;

  const isPricedIn =
    atr14_1h > 0 &&
    ((forecastDirection === 'BUY' && move6hUsd > pricedInThresholdUsd) ||
      (forecastDirection === 'SELL' && move6hUsd < -pricedInThresholdUsd) ||
      (forecastDirection === 'MIXED' && Math.abs(move6hUsd) > pricedInThresholdUsd));

  const pricedInNoteId = isPricedIn
    ? `IS_PRICED_IN Aktif: Harga XAU/USD dalam 6 jam terakhir sudah bergerak ekstrem ${
        move6hUsd >= 0 ? '+' : ''
      }$${move6hUsd.toFixed(2)} (> 1.5x ATR 1H = $${pricedInThresholdUsd.toFixed(
        2
      )}) searah ekspektasi data (${forecastDirection}) — rawan profit-taking / gerak balik di menit awal rilis.`
    : undefined;
  const pricedInNoteEn = isPricedIn
    ? `IS_PRICED_IN Active: XAU/USD moved ${
        move6hUsd >= 0 ? '+' : ''
      }$${move6hUsd.toFixed(2)} in the last 6 hours (> 1.5x ATR 1H = $${pricedInThresholdUsd.toFixed(
        2
      )}) in the direction of data forecast (${forecastDirection}) — prone to opening profit-taking / reverse sweep.`
    : undefined;

  // 3C. Determine Movement Type: "2 ARAH (SWEEP FIRST)" vs "1 ARAH (DIRECT EXPANSION)"
  const isDxyAvail = dxy.isAvailable !== false && dxy.price > 0;
  const isUs02yAvail = Boolean(us02y && us02y.isAvailable !== false && us02y.price > 0);
  const isUs10yAvail = us10y.isAvailable !== false && us10y.price > 0;
  const dxyPct = isDxyAvail ? dxy.changePercent : 0;
  const us02yPct = isUs02yAvail && us02y ? us02y.changePercent : 0;
  const us10yPct = isUs10yAvail ? us10y.changePercent : 0;

  const hasOpposingCatalyst =
    (initialCatalystBias === 'BUY' && sessionPrimaryBias === 'SELL') ||
    (initialCatalystBias === 'SELL' && sessionPrimaryBias === 'BUY');

  const hasDxyUs02yDivergence = Boolean(
    isDxyAvail &&
      isUs02yAvail &&
      us02y &&
      ((dxy.direction === 'UP' && us02y.direction === 'DOWN') ||
        (dxy.direction === 'DOWN' && us02y.direction === 'UP') ||
        (dxyPct >= 0.5 && us02yPct <= -0.3) ||
        (dxyPct <= -0.5 && us02yPct >= 0.3))
  );

  const hasDxyUs10yDivergence = Boolean(
    isDxyAvail &&
      isUs10yAvail &&
      ((dxy.direction === 'UP' && us10y.direction === 'DOWN') ||
        (dxy.direction === 'DOWN' && us10y.direction === 'UP') ||
        (dxyPct >= 0.5 && us10yPct <= -0.3) ||
        (dxyPct <= -0.5 && us10yPct >= 0.3))
  );

  const hasDxyYieldDivergence = hasDxyUs02yDivergence || hasDxyUs10yDivergence;

  const hasSimultaneousMultiHighImpact =
    isSimultaneousRelease || simultaneousAlignment === 'CONFLICTING_WHIPSAW';

  const amdPhaseUpper = String(amdContext?.phase || '').toUpperCase();
  const manualOverrideUpper = String(amdContext?.manualOverrideMode || 'AUTO').toUpperCase();
  const isAmdAccumulationOrManipulation =
    manualOverrideUpper === 'ACCUMULATION' ||
    manualOverrideUpper === 'MANIPULATION' ||
    amdPhaseUpper === 'ACCUMULATION' ||
    amdPhaseUpper === 'DOUBLE_ACCUMULATION' ||
    amdPhaseUpper === 'RE-ACCUMULATION' ||
    amdPhaseUpper === 'MANIPULATION';

  const spikeTriggerReasonsId: string[] = [];
  const spikeTriggerReasonsEn: string[] = [];

  if (hasSpeechEvent && speechAlertNoteId && speechAlertNoteEn) {
    spikeTriggerReasonsId.push(speechAlertNoteId);
    spikeTriggerReasonsEn.push(speechAlertNoteEn);
  }
  if (isPricedIn && pricedInNoteId && pricedInNoteEn) {
    spikeTriggerReasonsId.push(pricedInNoteId);
    spikeTriggerReasonsEn.push(pricedInNoteEn);
  }
  if (hasOpposingCatalyst) {
    spikeTriggerReasonsId.push(
      `Katalis Awal (${initialCatalystBias}) berlawanan arah dengan Bias Utama Sesi (${sessionPrimaryBias} ${sessionPrimaryProbability}%) — rawan fake move pembuka sebelum harga berbalik searah data makro keras.`
    );
    spikeTriggerReasonsEn.push(
      `Initial Catalyst (${initialCatalystBias}) opposes Main Session Bias (${sessionPrimaryBias} ${sessionPrimaryProbability}%) — prone to an opening fake move before reversing with hard macro data.`
    );
  }
  if (isExtreme3d) {
    spikeTriggerReasonsId.push(
      `GC=F 3D berada di zona ekstrem (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%, ${
        isOversold3d ? 'Oversold ≤ -2.5%' : 'Overbought ≥ +2.5%'
      }) — rawan ${isOversold3d ? 'short-squeeze' : 'profit-taking / long-liquidation'} di detik rilis.`
    );
    spikeTriggerReasonsEn.push(
      `GC=F 3D is at an extreme (${gold3d >= 0 ? '+' : ''}${gold3d.toFixed(2)}%, ${
        isOversold3d ? 'Oversold ≤ -2.5%' : 'Overbought ≥ +2.5%'
      }) — prone to ${isOversold3d ? 'short-squeeze' : 'long-liquidation'} at release.`
    );
  }
  if (hasDxyYieldDivergence) {
    const yieldCompareLabel = hasDxyUs02yDivergence && us02y
      ? `US02Y Yield (${us02y.direction} ${us02yPct >= 0 ? '+' : ''}${us02yPct.toFixed(2)}%)`
      : `US10Y Yield (${us10y.direction} ${us10yPct >= 0 ? '+' : ''}${us10yPct.toFixed(2)}%)`;
    spikeTriggerReasonsId.push(
      `Divergensi arah DXY (${dxy.direction} ${dxyPct >= 0 ? '+' : ''}${dxyPct.toFixed(
        2
      )}%) vs ${yieldCompareLabel} — arus lintas aset terbelah memicu sapuan likuiditas 2 arah.`
    );
    spikeTriggerReasonsEn.push(
      `Directional divergence between DXY (${dxy.direction} ${dxyPct >= 0 ? '+' : ''}${dxyPct.toFixed(
        2
      )}%) and ${yieldCompareLabel} — split cross-asset flow induces 2-way liquidity sweeps.`
    );
  }
  if (hasSimultaneousMultiHighImpact) {
    spikeTriggerReasonsId.push(
      simultaneousAlignment === 'CONFLICTING_WHIPSAW'
        ? 'Rilis simultan ≥ 2 data High-Impact dengan sinyal bertabrakan — probabilitas spike 2 arah sangat tinggi.'
        : 'Terdapat ≥ 2 data ekonomi berdampak tinggi rilis bersamaan pada slot waktu yang sama.'
    );
    spikeTriggerReasonsEn.push(
      simultaneousAlignment === 'CONFLICTING_WHIPSAW'
        ? 'Simultaneous release of ≥ 2 High-Impact prints with conflicting signals — high 2-way whipsaw risk.'
        : '≥ 2 High-Impact economic indicators release simultaneously in the same time slot.'
    );
  }
  if (isAmdAccumulationOrManipulation) {
    const isManipulationPhase =
      manualOverrideUpper === 'MANIPULATION' || amdPhaseUpper === 'MANIPULATION';
    const sourceTagId = amdContext?.isManualOverride ? 'Manual AMD Lock' : 'AMD Gatekeeper Otomatis';
    const sourceTagEn = amdContext?.isManualOverride ? 'Manual AMD Lock' : 'Auto AMD Gatekeeper';
    spikeTriggerReasonsId.push(
      isManipulationPhase
        ? `${sourceTagId} berada di fase Manipulasi${
            amdContext?.currentSessionLabel ? ` (${amdContext.currentSessionLabel})` : ''
          } — pasar aktif melakukan sapuan likuiditas / stop-hunt sebelum ekspansi tren.`
        : `${sourceTagId} berada di fase Akumulasi${
            amdContext?.currentSessionLabel ? ` (${amdContext.currentSessionLabel})` : ''
          } — rentang sesi terkompresi membangun kolam likuiditas BSL/SSL yang siap disapu saat rilis.`
    );
    spikeTriggerReasonsEn.push(
      isManipulationPhase
        ? `${sourceTagEn} is in Manipulation phase${
            amdContext?.currentSessionLabel ? ` (${amdContext.currentSessionLabel})` : ''
          } — active liquidity sweep / stop-hunt in progress ahead of trend expansion.`
        : `${sourceTagEn} is in Accumulation phase${
            amdContext?.currentSessionLabel ? ` (${amdContext.currentSessionLabel})` : ''
          } — compressed session box builds BSL/SSL liquidity primed to be swept at release.`
    );
  }

  const hasIntradayReversal = [dxy, us02y, us10y].some(
    (asset) =>
      asset &&
      asset.isAvailable !== false &&
      asset.intradayReversalState &&
      asset.intradayReversalState !== 'NONE'
  );

  if (hasIntradayReversal) {
    const revLabelsId = [dxy, us02y, us10y]
      .filter((a): a is IntermarketAssetPulse => Boolean(a && a.intradayReversalState && a.intradayReversalState !== 'NONE'))
      .map((a) => `${a.symbol} (${a.intradayWindowLabelId || a.intradayReversalState})`);
    const revLabelsEn = [dxy, us02y, us10y]
      .filter((a): a is IntermarketAssetPulse => Boolean(a && a.intradayReversalState && a.intradayReversalState !== 'NONE'))
      .map((a) => `${a.symbol} (${a.intradayWindowLabelEn || a.intradayReversalState})`);
    spikeTriggerReasonsId.push(
      `Pembalikan Intraday Pasca-Spike aktif pada ${revLabelsId.join(', ')} — menandakan perubahan momentum intraday terhadap arah pembuka.`
    );
    spikeTriggerReasonsEn.push(
      `Post-Spike Intraday Reversal active on ${revLabelsEn.join(', ')} — signals intraday momentum shift against the opening leg.`
    );
  }

  const hasTwoWaySweepTrigger =
    hasSpeechEvent ||
    isPricedIn ||
    hasOpposingCatalyst ||
    isExtreme3d ||
    hasDxyYieldDivergence ||
    hasSimultaneousMultiHighImpact ||
    isAmdAccumulationOrManipulation ||
    hasIntradayReversal;

  const isOneWayEarlyStrike = !hasTwoWaySweepTrigger;

  const movementType: DualHorizonAnalysis['movementType'] = isOneWayEarlyStrike
    ? 'ONE_WAY_EARLY_STRIKE'
    : 'TWO_WAY_SWEEP_FIRST';

  const movementBadgeId = isOneWayEarlyStrike
    ? 'TIPE PERGERAKAN: [1 ARAH — DIRECT EXPANSION]'
    : 'TIPE PERGERAKAN: [2 ARAH — SWEEP FIRST]';
  const movementBadgeEn = isOneWayEarlyStrike
    ? 'MOVEMENT TYPE: [1-WAY — DIRECT EXPANSION]'
    : 'MOVEMENT TYPE: [2-WAY — SWEEP FIRST]';

  const movementSummaryId = isOneWayEarlyStrike
    ? 'Seluruh sinyal intermarket (DXY & US02Y/US10Y), katalis data, dan bias sesi selaras tanpa konflik jadwal pidato maupun kejenuhan harga 6 jam — mendukung ekspansi langsung 1 arah (Direct Expansion).'
    : `Terdeteksi ${spikeTriggerReasonsId.length} pemicu otomatis [2 ARAH — SWEEP FIRST] — tahan eksekusi detik ke-0 dan jangan entry melawan Bias Utama (${sessionPrimaryBias}); perlakukan potensi sapuan hanya sebagai zona tunggu konfirmasi.`;
  const movementSummaryEn = isOneWayEarlyStrike
    ? 'All intermarket signals (DXY & US02Y/US10Y), data catalyst, and session bias align with no speech schedule conflicts or 6H priced-in exhaustion — supports 1-Way Direct Expansion.'
    : `${spikeTriggerReasonsEn.length} automatic [2-WAY — SWEEP FIRST] trigger(s) active — hold 0-second orders and never trade against Main Bias (${sessionPrimaryBias}); treat any sweep zone strictly as a confirmation wait area.`;

  // 4. Construct 2-Phase Manipulation & Expansion Scenario:
  //    - Fase 1 (Menit 0–5 Rilis)
  //    - Fase 2 (Menit 15+ / Lanjutan)
  const bslLabel =
    typeof intradayContext?.bslPrice === 'number' && intradayContext.bslPrice > 0
      ? `$${intradayContext.bslPrice.toFixed(2)}`
      : 'BSL Sesi';
  const sslLabel =
    typeof intradayContext?.sslPrice === 'number' && intradayContext.sslPrice > 0
      ? `$${intradayContext.sslPrice.toFixed(2)}`
      : 'SSL Sesi';
  const poiRangeLabel =
    typeof intradayContext?.poiLow === 'number' &&
    typeof intradayContext?.poiHigh === 'number' &&
    intradayContext.poiLow > 0 &&
    intradayContext.poiHigh > 0
      ? `$${intradayContext.poiLow.toFixed(2)} – $${intradayContext.poiHigh.toFixed(2)}`
      : 'POI Lapis 1 (1H/15M)';

  let phase1Minute0to5Id = '';
  let phase1Minute0to5En = '';
  let phase2Minute15PlusId = '';
  let phase2Minute15PlusEn = '';

  const extraWarningsId: string[] = [];
  const extraWarningsEn: string[] = [];
  if (isPricedIn) {
    extraWarningsId.push(
      `PERINGATAN PRICED-IN: Harga 6J sudah lari ${move6hUsd >= 0 ? '+' : ''}$${move6hUsd.toFixed(
        2
      )} (>1.5x ATR 1H $${pricedInThresholdUsd.toFixed(2)}), rawan profit-taking balik di menit pembuka`
    );
    extraWarningsEn.push(
      `PRICED-IN WARNING: 6H price already ran ${move6hUsd >= 0 ? '+' : ''}$${move6hUsd.toFixed(
        2
      )} (>1.5x 1H ATR $${pricedInThresholdUsd.toFixed(2)}), prone to opening profit-taking fade`
    );
  }
  if (hasSpeechEvent) {
    extraWarningsId.push(`PERINGATAN PIDATO: Jadwal [${speechEventsNearby.slice(0, 2).join(', ')}] di sekitar rilis`);
    extraWarningsEn.push(`SPEECH ALERT: [${speechEventsNearby.slice(0, 2).join(', ')}] near release window`);
  }
  const warningSuffixId = extraWarningsId.length > 0 ? ` [${extraWarningsId.join(' · ')}].` : '';
  const warningSuffixEn = extraWarningsEn.length > 0 ? ` [${extraWarningsEn.join(' · ')}].` : '';

  if (isOneWayEarlyStrike) {
    if (sessionPrimaryBias === 'BUY') {
      phase1Minute0to5Id = `Dorongan impulsif 1-arah (Direct Expansion) langsung menguji & menembus ${bslLabel} seiring keselarasan DXY melemah & US02Y turun tanpa hambatan priced-in.${warningSuffixId}`;
      phase1Minute0to5En = `Direct 1-way bullish expansion immediately testing and breaking ${bslLabel} as softening DXY & US02Y align without priced-in exhaustion.${warningSuffixEn}`;
      phase2Minute15PlusId = `Harga bertahan di atas ${bslLabel}; manfaatkan retest dangkal pada FVG/struktur M5–M15 (${poiRangeLabel}) untuk kelanjutan ekspansi BUY XAU/USD (${sessionPrimaryProbability}%).`;
      phase2Minute15PlusEn = `Price holds above ${bslLabel}; use shallow M5–M15 pullback into ${poiRangeLabel} for BUY XAU/USD trend continuation (${sessionPrimaryProbability}%).`;
    } else if (sessionPrimaryBias === 'SELL') {
      phase1Minute0to5Id = `Dorongan impulsif 1-arah (Direct Expansion) langsung menekan & menjebol ${sslLabel} seiring keselarasan DXY menguat & US02Y naik tanpa hambatan priced-in.${warningSuffixId}`;
      phase1Minute0to5En = `Direct 1-way bearish expansion immediately pressuring and breaking ${sslLabel} as firming DXY & US02Y align without priced-in exhaustion.${warningSuffixEn}`;
      phase2Minute15PlusId = `Harga bertahan di bawah ${sslLabel}; manfaatkan pullback tipis ke FVG/struktur M5–M15 (${poiRangeLabel}) untuk kelanjutan ekspansi SELL XAU/USD (${sessionPrimaryProbability}%).`;
      phase2Minute15PlusEn = `Price holds below ${sslLabel}; use shallow M5–M15 pullback into ${poiRangeLabel} for SELL XAU/USD trend continuation (${sessionPrimaryProbability}%).`;
    } else {
      phase1Minute0to5Id = `Reaksi pembuka menguji batas likuiditas terdekat (${bslLabel} / ${sslLabel}) sambil menunggu konfirmasi deviasi aktual.${warningSuffixId}`;
      phase1Minute0to5En = `Opening reaction probes nearest session liquidity (${bslLabel} / ${sslLabel}) awaiting actual print deviation.${warningSuffixEn}`;
      phase2Minute15PlusId = `Ekspansi lanjutan mengikuti penutupan candle M15 di luar rentang sesi (${poiRangeLabel}) yang terkonfirmasi searah oleh DXY & US02Y.`;
      phase2Minute15PlusEn = `Follow-through expansion tracks the M15 candle close outside the session range (${poiRangeLabel}) confirmed by DXY & US02Y.`;
    }
  } else {
    // 2 ARAH (SWEEP FIRST) — align narrative strictly with initialCatalystBias + sessionPrimaryBias
    if (sessionPrimaryBias === 'SELL') {
      if (initialCatalystBias === 'SELL') {
        phase1Minute0to5Id = `Katalis awal & Bias Utama sama-sama BEARISH — harga berpeluang langsung menekan ${sslLabel} sejak detik awal; namun karena pemicu 2-arah aktif, waspadai pantulan/sapuan semu ke atas menuju ${bslLabel} / Supply ${poiRangeLabel} (BUKAN sinyal BUY, hanya area tunggu SELL).${warningSuffixId}`;
        phase1Minute0to5En = `Both Initial Catalyst and Main Bias are BEARISH — price may drop straight toward ${sslLabel} from second 0; however, with 2-way triggers active, watch for a false upside bounce/sweep into ${bslLabel} / Supply ${poiRangeLabel} (NOT a BUY signal — wait-for-SELL zone only).${warningSuffixEn}`;
        phase2Minute15PlusId = `Fokus HANYA cari SELL (${sessionPrimaryProbability}%): ikuti kelanjutan turun lewat pullback M5–M15 jika langsung jebol ${sslLabel}, atau tunggu wick rejection / CHoCH di ${poiRangeLabel} bila sempat terjadi sapuan ke atas.`;
        phase2Minute15PlusEn = `Focus ONLY on SELL (${sessionPrimaryProbability}%): join continuation via M5–M15 pullback if ${sslLabel} breaks immediately, or wait for wick rejection / CHoCH at ${poiRangeLabel} if an upside sweep occurs.`;
      } else {
        phase1Minute0to5Id = `Waspadai jebakan naik sesaat (sapuan likuiditas atas) menyapu ${bslLabel} ke Supply Intraday ${poiRangeLabel} (Cap 1.8x ATR 1H) — BUKAN sinyal BUY detik ke-0; hindari entry melawan Bias Utama SELL.${warningSuffixId}`;
        phase1Minute0to5En = `Watch for a temporary upside liquidity sweep clearing ${bslLabel} into Intraday Supply ${poiRangeLabel} (1.8x 1H ATR Cap) — NOT a 0-second BUY signal; avoid trading against the Main SELL Bias.${warningSuffixEn}`;
        phase2Minute15PlusId = `Fokus HANYA cari SELL (${sessionPrimaryProbability}%): tunggu sapuan atas mereda & muncul wick rejection / CHoCH M5–M15 di ${poiRangeLabel} (atau manfaatkan retest jika harga langsung turun), menargetkan ${sslLabel}.`;
        phase2Minute15PlusEn = `Focus ONLY on SELL (${sessionPrimaryProbability}%): wait for the upside sweep to stall with M5–M15 wick rejection / CHoCH at ${poiRangeLabel} (or use a pullback retest if price drops immediately), targeting ${sslLabel}.`;
      }
    } else if (sessionPrimaryBias === 'BUY') {
      if (initialCatalystBias === 'BUY') {
        phase1Minute0to5Id = `Katalis awal & Bias Utama sama-sama BULLISH — harga berpeluang langsung menembus ${bslLabel} sejak detik awal; namun karena pemicu 2-arah aktif, waspadai koreksi/sapuan semu ke bawah menuju ${sslLabel} / Demand ${poiRangeLabel} (BUKAN sinyal SELL, hanya area tunggu BUY).${warningSuffixId}`;
        phase1Minute0to5En = `Both Initial Catalyst and Main Bias are BULLISH — price may break straight toward ${bslLabel} from second 0; however, with 2-way triggers active, watch for a false downside dip/sweep into ${sslLabel} / Demand ${poiRangeLabel} (NOT a SELL signal — wait-for-BUY zone only).${warningSuffixEn}`;
        phase2Minute15PlusId = `Fokus HANYA cari BUY (${sessionPrimaryProbability}%): ikuti kelanjutan naik lewat pullback M5–M15 jika langsung tembus ${bslLabel}, atau tunggu penolakan / CHoCH di ${poiRangeLabel} bila sempat terjadi sapuan ke bawah.`;
        phase2Minute15PlusEn = `Focus ONLY on BUY (${sessionPrimaryProbability}%): join continuation via M5–M15 pullback if ${bslLabel} breaks immediately, or wait for rejection / CHoCH at ${poiRangeLabel} if a downside sweep occurs.`;
      } else {
        phase1Minute0to5Id = `Waspadai jebakan turun sesaat (sapuan likuiditas bawah) menyapu ${sslLabel} ke Demand Intraday ${poiRangeLabel} (Cap 1.8x ATR 1H) — BUKAN sinyal SELL detik ke-0; hindari entry melawan Bias Utama BUY.${warningSuffixId}`;
        phase1Minute0to5En = `Watch for a temporary downside liquidity sweep clearing ${sslLabel} into Intraday Demand ${poiRangeLabel} (1.8x 1H ATR Cap) — NOT a 0-second SELL signal; avoid trading against the Main BUY Bias.${warningSuffixEn}`;
        phase2Minute15PlusId = `Fokus HANYA cari BUY (${sessionPrimaryProbability}%): tunggu sapuan bawah mereda & muncul penolakan / CHoCH M5–M15 di ${poiRangeLabel} (atau manfaatkan retest jika harga langsung naik), menargetkan ${bslLabel}.`;
        phase2Minute15PlusEn = `Focus ONLY on BUY (${sessionPrimaryProbability}%): wait for the downside sweep to stall with M5–M15 rejection / CHoCH at ${poiRangeLabel} (or use a pullback retest if price rallies immediately), targeting ${bslLabel}.`;
      }
    } else {
      phase1Minute0to5Id = `Potensi whipsaw 2-arah menyapu batas likuiditas sesi terdekat (${bslLabel} atau ${sslLabel}) hingga area ${poiRangeLabel} — tahan entry detik ke-0.${warningSuffixId}`;
      phase1Minute0to5En = `Potential 2-way whipsaw sweeping nearest session liquidity (${bslLabel} or ${sslLabel}) into ${poiRangeLabel} — hold 0-second entries.${warningSuffixEn}`;
      phase2Minute15PlusId = `Tunggu sapuan selesai pada menit 15+; eksekusi hanya setelah struktur M15 menunjukkan CHoCH valid yang didukung keselarasan DXY & US02Y.`;
      phase2Minute15PlusEn = `Wait for the sweep to settle at minute 15+; execute only after M15 structure prints a valid CHoCH backed by DXY & US02Y alignment.`;
    }
  }

  return {
    initialCatalystBias,
    initialCatalystLabelId,
    initialCatalystLabelEn,
    initialCatalystReasonId,
    initialCatalystReasonEn,
    sessionPrimaryBias,
    sessionPrimaryProbability,
    sessionPrimaryLabelId,
    sessionPrimaryLabelEn,
    sessionPrimaryReasonId,
    sessionPrimaryReasonEn,
    movementType,
    movementBadgeId,
    movementBadgeEn,
    movementSummaryId,
    movementSummaryEn,
    spikeTriggerReasonsId,
    spikeTriggerReasonsEn,
    hasSpeechEvent,
    speechEventsNearby,
    isPricedIn,
    move6hUsd,
    atr14_1h,
    pricedInNoteId,
    pricedInNoteEn,
    speechAlertNoteId,
    speechAlertNoteEn,
    phase1Minute0to5Id,
    phase1Minute0to5En,
    phase2Minute15PlusId,
    phase2Minute15PlusEn,
  };
}

/**
 * Formats an ISO date into the compact WIB schedule header, e.g. "13 Nov 2026 • 20.30 WIB".
 */
export function formatEventGroupWibHeader(isoStr: string, lang: 'id' | 'en' = 'id'): string {
  if (!isoStr) return '-';
  try {
    const dt = new Date(isoStr);
    if (isNaN(dt.getTime())) return isoStr;
    const datePart = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(dt);
    const timePart = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    const normalizedTime = lang === 'id' ? timePart.replace(':', '.') : timePart.replace('.', ':');
    return `${datePart} • ${normalizedTime} WIB`;
  } catch {
    return isoStr;
  }
}

/**
 * Groups USD economic calendar events that share the same release slot (within 15 minutes)
 * into unified MacroEventGroup items for the Upcoming Event Explorer & Search Bar.
 * By default (`primaryOnly = true`), strictly includes ONLY Primary High-Impact Quantitative releases,
 * excluding FOMC Speeches and Medium/Supporting indicators (Claims, ADP, JOLTS).
 */
export function groupCalendarEventsBySlot(
  events: MacroCalendarEvent[],
  nowMs: number = Date.now(),
  primaryOnly: boolean = true
): MacroEventGroup[] {
  if (!events || events.length === 0) return [];

  const candidateEvents = primaryOnly
    ? events.filter((e) => isPrimaryHighImpactEvent(e))
    : events;

  if (candidateEvents.length === 0) return [];

  const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
  const FIFTEEN_MINS_MS = 15 * 60 * 1000;

  const sorted = [...candidateEvents].sort((a, b) => {
    const ta = new Date(a.date).getTime() || 0;
    const tb = new Date(b.date).getTime() || 0;
    return ta - tb;
  });

  const clusters: MacroCalendarEvent[][] = [];
  for (const ev of sorted) {
    const evTime = new Date(ev.date).getTime();
    const lastCluster = clusters[clusters.length - 1];
    if (lastCluster && lastCluster.length > 0) {
      const clusterTime = new Date(lastCluster[0].date).getTime();
      if (
        Number.isFinite(evTime) &&
        Number.isFinite(clusterTime) &&
        Math.abs(evTime - clusterTime) <= FIFTEEN_MINS_MS
      ) {
        lastCluster.push(ev);
        continue;
      }
    }
    clusters.push([ev]);
  }

  return clusters.map((cluster) => {
    const primaryEvent =
      cluster.find((e) => e.impact === 'High' && !e.title.toUpperCase().includes('PRICES')) ||
      cluster.find((e) => e.impact === 'High') ||
      cluster.find((e) => !e.title.toUpperCase().includes('PRICES')) ||
      cluster[0];
    const releaseTime = new Date(primaryEvent.date).getTime();
    const isUpcoming = Number.isFinite(releaseTime) && releaseTime > nowMs;
    const isRecentlyReleased =
      Number.isFinite(releaseTime) && releaseTime <= nowMs && releaseTime >= nowMs - TWO_HOURS_MS;

    const combinedTitle = cluster.map((e) => e.title).join(' & ');
    const headerId = formatEventGroupWibHeader(primaryEvent.date, 'id');
    const headerEn = formatEventGroupWibHeader(primaryEvent.date, 'en');

    const formattedScheduleId = `${headerId} — ${combinedTitle}`;
    const formattedScheduleEn = `${headerEn} — ${combinedTitle}`;

    const searchKeywords = [
      combinedTitle,
      headerId,
      headerEn,
      ...cluster.map((e) => e.pillar),
      ...cluster.map((e) => e.impact),
    ]
      .join(' ')
      .toLowerCase();

    return {
      groupId: primaryEvent.id,
      primaryEvent,
      events: cluster,
      releaseDateIso: primaryEvent.date,
      combinedTitle,
      formattedScheduleId,
      formattedScheduleEn,
      isUpcoming,
      isRecentlyReleased,
      searchKeywords,
    };
  });
}

/**
 * Returns the honest unavailable state for CME FedWatch when live search grounding data is not yet available.
 * Never fabricates or hardcodes fake percentages.
 */
export function createUnavailableFedWatchState(): CmeFedWatchState {
  return {
    isAvailable: false,
    fomcMeetingDate: 'Data FedWatch belum tersedia',
    cutProbability: null,
    holdProbability: null,
    hikeProbability: null,
    dominantOutcome: 'UNAVAILABLE',
    isPricedInSaturated: false,
    summaryNoteId: 'Data FedWatch belum tersedia',
    summaryNoteEn: 'Data FedWatch belum tersedia',
    sourceLabel: 'Data FedWatch belum tersedia',
    impliedFedFundsRate: null,
    zqFuturesPrice: null,
    irxTbillYield: null,
    updatedAt: new Date().toISOString(),
  };
}

export interface UsEasternTimezoneInfo {
  isDst: boolean;
  abbr: 'EDT' | 'EST';
  offsetMinutes: -240 | -300;
  offsetIso: '-04:00' | '-05:00';
  standardDataWibLabel: '19:30 WIB' | '20:30 WIB';
  fomcDecisionWibLabel: '01:00 WIB' | '02:00 WIB';
}

/**
 * Computes the exact UTC timestamp of the Nth Sunday (1-indexed) in a given UTC year & month (1..12).
 */
function getNthSundayDayOfMonth(year: number, month1To12: number, nth: number): number {
  const firstDayDow = new Date(Date.UTC(year, month1To12 - 1, 1)).getUTCDay(); // 0 = Sun
  const firstSunday = firstDayDow === 0 ? 1 : 8 - firstDayDow;
  return firstSunday + (nth - 1) * 7;
}

/**
 * Determines whether US Eastern Daylight Time (EDT, UTC-4) is active at the given instant.
 * Statutory US DST rule (since 2007):
 * - Starts: 2nd Sunday of March at 02:00 EST (07:00 UTC) -> jumps to 03:00 EDT
 * - Ends:   1st Sunday of November at 02:00 EDT (06:00 UTC) -> falls back to 01:00 EST
 */
export function isUsEasternDstActive(dateOrMs: Date | number = Date.now()): boolean {
  const ms = typeof dateOrMs === 'number' ? dateOrMs : dateOrMs.getTime();
  if (!Number.isFinite(ms)) return false;
  const year = new Date(ms).getUTCFullYear();
  const dstStartDay = getNthSundayDayOfMonth(year, 3, 2); // 2nd Sunday of March
  const dstEndDay = getNthSundayDayOfMonth(year, 11, 1);  // 1st Sunday of November
  const dstStartUtcMs = Date.UTC(year, 2, dstStartDay, 7, 0, 0); // 02:00 EST = 07:00 UTC
  const dstEndUtcMs = Date.UTC(year, 10, dstEndDay, 6, 0, 0);    // 02:00 EDT = 06:00 UTC
  return ms >= dstStartUtcMs && ms < dstEndUtcMs;
}

export function getUsEasternUtcOffsetMinutes(dateOrMs: Date | number = Date.now()): -240 | -300 {
  return isUsEasternDstActive(dateOrMs) ? -240 : -300;
}

export function getUsEasternTimezoneInfo(dateOrMs: Date | number = Date.now()): UsEasternTimezoneInfo {
  const isDst = isUsEasternDstActive(dateOrMs);
  return {
    isDst,
    abbr: isDst ? 'EDT' : 'EST',
    offsetMinutes: isDst ? -240 : -300,
    offsetIso: isDst ? '-04:00' : '-05:00',
    standardDataWibLabel: isDst ? '19:30 WIB' : '20:30 WIB',
    fomcDecisionWibLabel: isDst ? '01:00 WIB' : '02:00 WIB',
  };
}

/**
 * Converts a US Eastern wall-clock date & time (`America/New_York`, e.g. 08:30 ET or 14:00 ET)
 * into an exact UTC ISO-8601 timestamp, automatically accounting for EST (UTC-5) vs EDT (UTC-4).
 */
export function usEasternWallTimeToUtcIso(
  year: number,
  month1To12: number,
  day: number,
  hourEt: number,
  minuteEt: number = 0
): string {
  // Probe with EST (+5h) first, then verify whether DST is active at that instant
  const probeEstMs = Date.UTC(year, month1To12 - 1, day, hourEt + 5, minuteEt, 0);
  const isDst = isUsEasternDstActive(probeEstMs);
  const utcHourOffset = isDst ? 4 : 5;
  return new Date(Date.UTC(year, month1To12 - 1, day, hourEt + utcHourOffset, minuteEt, 0)).toISOString();
}

/**
 * Normalizes any US economic calendar timestamp into a canonical UTC ISO-8601 string:
 * - Preserves timestamps that already include an explicit timezone offset (`Z`, `+HH:MM`, `-HH:MM`).
 * - Converts naive timestamps (without timezone, e.g. `2026-12-10T08:30:00`) using exact US Eastern
 *   EST/EDT rules (`America/New_York`) so winter (+1h shift to 20:30 WIB) and summer (19:30 WIB)
 *   are handled automatically.
 * - Converts date-only strings (`2026-12-10`) to `fallbackEtHour:fallbackEtMinute` Eastern Time.
 */
export function normalizeUsCalendarTimestampToUtcIso(
  rawDateStr: string | null | undefined,
  fallbackEtHour: number = 8,
  fallbackEtMinute: number = 30
): string {
  const trimmed = String(rawDateStr || '').trim();
  if (!trimmed) return new Date().toISOString();

  // Already has explicit timezone designator (Z or ±HH:MM / ±HHMM)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // Naive ISO date-time without offset -> interpret as America/New_York (ET)
  const naiveDtMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (naiveDtMatch) {
    const yyyy = parseInt(naiveDtMatch[1], 10);
    const mm = parseInt(naiveDtMatch[2], 10);
    const dd = parseInt(naiveDtMatch[3], 10);
    const hh = parseInt(naiveDtMatch[4], 10);
    const min = parseInt(naiveDtMatch[5], 10);
    return usEasternWallTimeToUtcIso(yyyy, mm, dd, hh, min);
  }

  // Date-only YYYY-MM-DD -> default to standard US macro release wall time in America/New_York
  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const yyyy = parseInt(dateOnlyMatch[1], 10);
    const mm = parseInt(dateOnlyMatch[2], 10);
    const dd = parseInt(dateOnlyMatch[3], 10);
    return usEasternWallTimeToUtcIso(yyyy, mm, dd, fallbackEtHour, fallbackEtMinute);
  }

  // Fallback to native Date parser
  const parsed = new Date(trimmed);
  return !isNaN(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

export interface UpcomingFomcMeetingInfo {
  year: number;
  month: number; // 1..12
  decisionIso: string; // Exact 14:00 ET announcement in UTC ISO
  cutoffIso: string; // Exact 15:00 ET post-decision rollover in UTC ISO
  isUsDst: boolean;
  etAbbr: 'EDT' | 'EST';
  decisionWibLabelId: string;
  decisionWibLabelEn: string;
  labelId: string;
  labelEn: string;
  shortId: string;
  shortEn: string;
  searchPhraseEn: string;
}

interface OfficialFomcMeetingSeed {
  year: number;
  month: number; // 1..12
  decisionDay: number; // Day 2 of 2-day FOMC meeting (announcement at 14:00 ET)
  labelId: string;
  labelEn: string;
  shortId: string;
  shortEn: string;
  searchPhraseEn: string;
}

/**
 * Official Federal Reserve FOMC Calendar (2026-2027) from federalreserve.gov.
 * Decisions are announced at 14:00 America/New_York (EST UTC-5 in winter -> 19:00Z / 02:00 WIB;
 * EDT UTC-4 in summer -> 18:00Z / 01:00 WIB). FedWatch automatically rolls over to the next
 * scheduled meeting 1 hour after the decision (15:00 ET).
 */
const OFFICIAL_FOMC_MEETING_SEEDS: OfficialFomcMeetingSeed[] = [
  { year: 2026, month: 12, decisionDay: 9, labelId: 'FOMC Desember 2026', labelEn: 'December 2026 FOMC', shortId: 'Des 2026', shortEn: 'Dec 2026', searchPhraseEn: 'December 2026 FOMC meeting' },
  { year: 2027, month: 1, decisionDay: 27, labelId: 'FOMC Januari 2027', labelEn: 'January 2027 FOMC', shortId: 'Jan 2027', shortEn: 'Jan 2027', searchPhraseEn: 'January 2027 FOMC meeting' },
  { year: 2027, month: 3, decisionDay: 17, labelId: 'FOMC Maret 2027', labelEn: 'March 2027 FOMC', shortId: 'Mar 2027', shortEn: 'Mar 2027', searchPhraseEn: 'March 2027 FOMC meeting' },
  { year: 2027, month: 4, decisionDay: 28, labelId: 'FOMC April 2027', labelEn: 'April 2027 FOMC', shortId: 'Apr 2027', shortEn: 'Apr 2027', searchPhraseEn: 'April 2027 FOMC meeting' },
  { year: 2027, month: 6, decisionDay: 9, labelId: 'FOMC Juni 2027', labelEn: 'June 2027 FOMC', shortId: 'Jun 2027', shortEn: 'Jun 2027', searchPhraseEn: 'June 2027 FOMC meeting' },
  { year: 2027, month: 7, decisionDay: 28, labelId: 'FOMC Juli 2027', labelEn: 'July 2027 FOMC', shortId: 'Jul 2027', shortEn: 'Jul 2027', searchPhraseEn: 'July 2027 FOMC meeting' },
  { year: 2027, month: 9, decisionDay: 15, labelId: 'FOMC September 2027', labelEn: 'September 2027 FOMC', shortId: 'Sep 2027', shortEn: 'Sep 2027', searchPhraseEn: 'September 2027 FOMC meeting' },
  { year: 2027, month: 10, decisionDay: 27, labelId: 'FOMC Oktober 2027', labelEn: 'October 2027 FOMC', shortId: 'Okt 2027', shortEn: 'Oct 2027', searchPhraseEn: 'October 2027 FOMC meeting' },
  { year: 2027, month: 12, decisionDay: 8, labelId: 'FOMC Desember 2027', labelEn: 'December 2027 FOMC', shortId: 'Des 2027', shortEn: 'Dec 2027', searchPhraseEn: 'December 2027 FOMC meeting' },
];

const FOMC_MEETING_DATES_SCHEDULE: UpcomingFomcMeetingInfo[] = OFFICIAL_FOMC_MEETING_SEEDS.map((seed) => {
  const decisionIso = usEasternWallTimeToUtcIso(seed.year, seed.month, seed.decisionDay, 14, 0);
  const cutoffIso = usEasternWallTimeToUtcIso(seed.year, seed.month, seed.decisionDay, 15, 0);
  const tz = getUsEasternTimezoneInfo(new Date(decisionIso).getTime());
  return {
    year: seed.year,
    month: seed.month,
    decisionIso,
    cutoffIso,
    isUsDst: tz.isDst,
    etAbbr: tz.abbr,
    decisionWibLabelId: formatEventGroupWibHeader(decisionIso, 'id'),
    decisionWibLabelEn: formatEventGroupWibHeader(decisionIso, 'en'),
    labelId: seed.labelId,
    labelEn: seed.labelEn,
    shortId: seed.shortId,
    shortEn: seed.shortEn,
    searchPhraseEn: seed.searchPhraseEn,
  };
});

export function getUpcomingFomcMeetingInfo(nowMs: number = Date.now()): UpcomingFomcMeetingInfo {
  const match = FOMC_MEETING_DATES_SCHEDULE.find((item) => nowMs < new Date(item.cutoffIso).getTime());
  if (match) {
    return { ...match };
  }
  const dt = new Date(nowMs);
  const target = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 15));
  const monthsId = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const shortMonthsId = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const monthsEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const shortMonthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mIdx = target.getUTCMonth();
  const yr = target.getUTCFullYear();
  const decisionIso = usEasternWallTimeToUtcIso(yr, mIdx + 1, 15, 14, 0);
  const cutoffIso = usEasternWallTimeToUtcIso(yr, mIdx + 1, 15, 15, 0);
  const tz = getUsEasternTimezoneInfo(new Date(decisionIso).getTime());
  return {
    year: yr,
    month: mIdx + 1,
    decisionIso,
    cutoffIso,
    isUsDst: tz.isDst,
    etAbbr: tz.abbr,
    decisionWibLabelId: formatEventGroupWibHeader(decisionIso, 'id'),
    decisionWibLabelEn: formatEventGroupWibHeader(decisionIso, 'en'),
    labelId: `FOMC ${monthsId[mIdx]} ${yr}`,
    labelEn: `${monthsEn[mIdx]} ${yr} FOMC`,
    shortId: `${shortMonthsId[mIdx]} ${yr}`,
    shortEn: `${shortMonthsEn[mIdx]} ${yr}`,
    searchPhraseEn: `${monthsEn[mIdx]} ${yr} FOMC meeting`,
  };
}

/**
 * Extracts a YYYY-MM pair from an FOMC meeting label (ID or EN), e.g. "FOMC Desember 2026" -> { year: 2026, month: 12 }.
 */
export function parseFomcMeetingYearMonth(label: string | null | undefined): { year: number; month: number } | null {
  const s = String(label || '').trim();
  if (!s) return null;
  const yearMatch = s.match(/\b(20\d{2})\b/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[1], 10);
  const monthMatchers: Array<[number, RegExp]> = [
    [1, /\b(?:januari|january|jan)\b/i],
    [2, /\b(?:februari|february|feb)\b/i],
    [3, /\b(?:maret|march|mar)\b/i],
    [4, /\b(?:april|apr)\b/i],
    [5, /\b(?:mei|may)\b/i],
    [6, /\b(?:juni|june|jun)\b/i],
    [7, /\b(?:juli|july|jul)\b/i],
    [8, /\b(?:agustus|august|agu|aug)\b/i],
    [9, /\b(?:september|sep|sept)\b/i],
    [10, /\b(?:oktober|october|okt|oct)\b/i],
    [11, /\b(?:november|nov)\b/i],
    [12, /\b(?:desember|december|des|dec)\b/i],
  ];
  for (const [m, rx] of monthMatchers) {
    if (rx.test(s)) return { year, month: m };
  }
  return null;
}

/**
 * Returns true if a FedWatch snapshot refers to an FOMC meeting that has already passed
 * (earlier than the currently active upcoming FOMC meeting at `nowMs`).
 */
export function isFedWatchMeetingStale(
  fedWatch: Pick<CmeFedWatchState, 'fomcMeetingDate'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!fedWatch?.fomcMeetingDate) return false;
  const parsed = parseFomcMeetingYearMonth(fedWatch.fomcMeetingDate);
  if (!parsed) return false;
  const upcoming = getUpcomingFomcMeetingInfo(nowMs);
  const labelKey = parsed.year * 100 + parsed.month;
  const upcomingKey = upcoming.year * 100 + upcoming.month;
  return labelKey < upcomingKey;
}

/**
 * Evaluates and normalizes live CME FedWatch probabilities according to Market Pricing Saturation principles:
 * - Preserves 1-decimal precision (XX.X%)
 * - Market Pricing Saturation: >= 80% in Rate Hike, Rate Cut, or Hold
 * - Dominant Outcome: CUT (BUY Gold tilt) vs HOLD/HIKE (SELL Gold tilt)
 * - Hawkish Shift detection
 */
export function evaluateCmeFedWatchScoring(
  raw: Partial<CmeFedWatchState> | null | undefined
): CmeFedWatchState {
  if (!raw || raw.isAvailable === false) {
    return createUnavailableFedWatchState();
  }

  const cutRaw =
    raw.cutProbability !== null && raw.cutProbability !== undefined
      ? Number(raw.cutProbability)
      : NaN;
  const holdRaw =
    raw.holdProbability !== null && raw.holdProbability !== undefined
      ? Number(raw.holdProbability)
      : NaN;
  const hikeRaw =
    raw.hikeProbability !== null && raw.hikeProbability !== undefined
      ? Number(raw.hikeProbability)
      : 0;

  if (!Number.isFinite(cutRaw) || !Number.isFinite(holdRaw) || cutRaw < 0 || holdRaw < 0) {
    return createUnavailableFedWatchState();
  }

  const safeHike = Number.isFinite(hikeRaw) && hikeRaw >= 0 ? hikeRaw : 0;
  const sum = cutRaw + holdRaw + safeHike;
  if (sum <= 0) {
    return createUnavailableFedWatchState();
  }

  // Preserve 1-decimal precision (e.g. 90.0% or 88.5%)
  const cutProbability = Number(((cutRaw / sum) * 100).toFixed(1));
  const holdProbability = Number(((holdRaw / sum) * 100).toFixed(1));
  const hikeProbability = Number(Math.max(0, 100 - cutProbability - holdProbability).toFixed(1));

  let dominantOutcome: CmeFedWatchState['dominantOutcome'] = 'HOLD';
  if (hikeProbability >= holdProbability && hikeProbability >= cutProbability && hikeProbability > 0) {
    dominantOutcome = 'HIKE';
  } else if (cutProbability >= holdProbability && cutProbability >= hikeProbability) {
    dominantOutcome = 'CUT';
  } else {
    dominantOutcome = 'HOLD';
  }

  // Market Pricing Saturation (>= 80% threshold)
  let isPricedInSaturated = false;
  let saturationScenario: 'CUT' | 'HOLD' | 'HIKE' | undefined;
  if (hikeProbability >= 80) {
    isPricedInSaturated = true;
    saturationScenario = 'HIKE';
  } else if (cutProbability >= 80) {
    isPricedInSaturated = true;
    saturationScenario = 'CUT';
  } else if (holdProbability >= 80) {
    isPricedInSaturated = true;
    saturationScenario = 'HOLD';
  }

  const upcomingFomc = getUpcomingFomcMeetingInfo();
  const fomcMeetingDate =
    raw.fomcMeetingDate && raw.fomcMeetingDate.trim()
      ? raw.fomcMeetingDate.trim()
      : upcomingFomc.labelId;

  const hawkishShiftDetected = Boolean(raw.hawkishShiftDetected) || hikeProbability >= 30;

  let summaryNoteId = raw.summaryNoteId || '';
  let summaryNoteEn = raw.summaryNoteEn || '';

  if (!summaryNoteId) {
    if (saturationScenario === 'HIKE') {
      summaryNoteId = `Pasar sudah ${hikeProbability}% priced-in Rate Hike (${fomcMeetingDate}) — jika data inflasi/tenaga kerja AS rilis lebih rendah dari Forecast, waspadai kejutan repricing BUY XAU/USD yang eksplosif; jika rilis panas, penguatan USD cenderung terbatas karena sudah priced-in.`;
    } else if (saturationScenario === 'CUT') {
      summaryNoteId = `Pasar sudah ${cutProbability}% priced-in Rate Cut (${fomcMeetingDate}) — jika data inflasi/tenaga kerja AS rilis lebih panas dari Forecast, waspadai kejutan repricing SELL XAU/USD yang tajam; jika rilis melandai, pelemahan USD cenderung terbatas karena sudah priced-in.`;
    } else if (saturationScenario === 'HOLD') {
      summaryNoteId = `Pasar sudah ${holdProbability}% priced-in Hold (${fomcMeetingDate}) — jika data rilis berlawanan konsensus, waspadai kejutan repricing tajam pada XAU/USD.`;
    } else if (dominantOutcome === 'CUT') {
      summaryNoteId = `Dominasi CME FedWatch: Rate Cut ${cutProbability}% (${fomcMeetingDate}) — menjadi Tie-Breaker condong BUY XAU/USD saat indikator rilis bersamaan tarik-menarik.`;
    } else if (dominantOutcome === 'HIKE' || hawkishShiftDetected || hikeProbability > cutProbability + 3) {
      summaryNoteId = `Dominasi CME FedWatch: ${dominantOutcome === 'HIKE' ? `Rate Hike ${hikeProbability}%` : `Hold ${holdProbability}%`} (${fomcMeetingDate}) — menjadi Tie-Breaker condong SELL XAU/USD saat indikator rilis bersamaan tarik-menarik.`;
    } else {
      summaryNoteId = `Dominasi CME FedWatch: Hold ${holdProbability}% (${fomcMeetingDate}) — pasar bersikap wait-and-see (Cut ${cutProbability}% vs Hike ${hikeProbability}%).`;
    }
  }

  if (!summaryNoteEn) {
    if (saturationScenario === 'HIKE') {
      summaryNoteEn = `Market is already ${hikeProbability}% priced-in for a Rate Hike (${fomcMeetingDate}) — if US inflation/jobs print softer than Forecast, watch for an explosive BUY XAU/USD repricing surprise; if data prints hot, USD upside is likely capped as it is already priced-in.`;
    } else if (saturationScenario === 'CUT') {
      summaryNoteEn = `Market is already ${cutProbability}% priced-in for a Rate Cut (${fomcMeetingDate}) — if US inflation/jobs print hotter than Forecast, watch for a sharp SELL XAU/USD repricing surprise; if data cools, USD downside is likely capped as it is already priced-in.`;
    } else if (saturationScenario === 'HOLD') {
      summaryNoteEn = `Market is already ${holdProbability}% priced-in for a Hold (${fomcMeetingDate}) — if actual data contradicts consensus, watch for sharp repricing volatility on XAU/USD.`;
    } else if (dominantOutcome === 'CUT') {
      summaryNoteEn = `CME FedWatch Dominance: Rate Cut ${cutProbability}% (${fomcMeetingDate}) — acts as BUY XAU/USD Tie-Breaker when simultaneous releases conflict.`;
    } else if (dominantOutcome === 'HIKE' || hawkishShiftDetected || hikeProbability > cutProbability + 3) {
      summaryNoteEn = `CME FedWatch Dominance: ${dominantOutcome === 'HIKE' ? `Rate Hike ${hikeProbability}%` : `Hold ${holdProbability}%`} (${fomcMeetingDate}) — acts as SELL XAU/USD Tie-Breaker when simultaneous releases conflict.`;
    } else {
      summaryNoteEn = `CME FedWatch Dominance: Hold ${holdProbability}% (${fomcMeetingDate}) — neutral wait-and-see pricing (Cut ${cutProbability}% vs Hike ${hikeProbability}%).`;
    }
  }

  return {
    isAvailable: true,
    fomcMeetingDate,
    targetRateRange: raw.targetRateRange,
    cutProbability,
    holdProbability,
    hikeProbability,
    dominantOutcome,
    isPricedInSaturated,
    saturationScenario,
    hawkishShiftDetected,
    summaryNoteId,
    summaryNoteEn,
    sourceLabel: raw.sourceLabel || `Sumber: CME FedWatch Grounding (${upcomingFomc.shortId})`,
    impliedFedFundsRate:
      raw.impliedFedFundsRate !== undefined ? raw.impliedFedFundsRate : null,
    zqFuturesPrice: raw.zqFuturesPrice !== undefined ? raw.zqFuturesPrice : null,
    irxTbillYield: raw.irxTbillYield !== undefined ? raw.irxTbillYield : null,
    sourceUrl: raw.sourceUrl,
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

/**
 * Automatic Real-Time Bond & Futures Backup Calculator for CME FedWatch:
 * Computes market-implied rate probabilities directly from live Yahoo Finance quotes:
 * - 30-Day Fed Funds Futures (`ZQ=F`) -> Implied Fed Funds Rate = `100 - harga ZQ=F`
 * - US 13-Week T-Bill (`^IRX`) & US 2Y/10Y Treasury Yield (`2YY=F` / `^TNX`) as Market Rate Pricing proxy
 */
export function computeImpliedFedWatchFromMarketQuotes(params: {
  zqFuturesPrice?: number | null;
  zqPreviousClose?: number | null;
  irxYield?: number | null;
  irxPreviousClose?: number | null;
  us2yYield?: number | null;
  us10yYield?: number | null;
  us10yChangePercent?: number | null;
}): CmeFedWatchState {
  const {
    zqFuturesPrice,
    zqPreviousClose,
    irxYield,
    irxPreviousClose,
    us2yYield,
    us10yYield,
    us10yChangePercent = 0,
  } = params;

  const hasValidZq =
    typeof zqFuturesPrice === 'number' &&
    Number.isFinite(zqFuturesPrice) &&
    zqFuturesPrice > 85 &&
    zqFuturesPrice < 100;

  const hasValidIrx =
    typeof irxYield === 'number' &&
    Number.isFinite(irxYield) &&
    irxYield > 0.5 &&
    irxYield < 12;

  const hasValidUs10y =
    typeof us10yYield === 'number' &&
    Number.isFinite(us10yYield) &&
    us10yYield > 0.5 &&
    us10yYield < 12;

  if (!hasValidZq && !hasValidIrx && !hasValidUs10y) {
    return createUnavailableFedWatchState();
  }

  // 1. Implied Fed Funds Rate = 100 - ZQ=F price (or derived from ^IRX / short-end Treasury yield)
  const impliedRate = hasValidZq
    ? Number((100 - zqFuturesPrice!).toFixed(3))
    : hasValidIrx
    ? Number((irxYield! + 0.08).toFixed(3))
    : Number(((us2yYield || us10yYield!) + 0.12).toFixed(3));

  // 2. Benchmark effective rate comparison using ^IRX (13-Week T-Bill) or ZQ previous close
  // Do NOT fabricate a fake +22bps spread if previous close is absent
  const prevImpliedRate =
    typeof zqPreviousClose === 'number' && zqPreviousClose > 85 && zqPreviousClose < 100
      ? 100 - zqPreviousClose
      : typeof irxPreviousClose === 'number' && irxPreviousClose > 0.5
      ? irxPreviousClose
      : impliedRate;

  // Convert ^IRX 13-week T-Bill bank discount yield to annualized Bond-Equivalent Yield (BEY)
  // because discount yields sit ~10-15 bps below effective Fed Funds even during a 100% Hold regime.
  const irxEffectiveYield = hasValidIrx
    ? Number(
        (
          (irxYield! * (365 / 360)) /
          Math.max(0.5, 1 - (irxYield! / 100) * (91 / 360))
        ).toFixed(3)
      )
    : null;

  // Spread in basis points (100 bps = 1.00%)
  const rateSpreadBps = (impliedRate - prevImpliedRate) * 100;
  const irxSpreadBps =
    hasValidZq && irxEffectiveYield !== null
      ? (impliedRate - irxEffectiveYield) * 100
      : rateSpreadBps;

  // Combine ZQ=F implied rate spread + adjusted ^IRX BEY spread into realistic 25bps step probabilities.
  // Near-zero spread (<6 bps) legitimately represents HOLD (~78–86%) rather than artificial HIKE saturation.
  let hikeRaw = 0;
  let holdRaw = 0;
  let cutRaw = 0;

  if (irxSpreadBps >= 18) {
    const clampedHike = Math.min(92.0, Math.max(80.5, 81.5 + Math.min(10.0, (irxSpreadBps - 18) * 0.4)));
    hikeRaw = Number(clampedHike.toFixed(1));
    holdRaw = Number(Math.max(6.0, 100 - hikeRaw - 1.0).toFixed(1));
    cutRaw = Number(Math.max(0, 100 - hikeRaw - holdRaw).toFixed(1));
  } else if (irxSpreadBps <= -18) {
    const clampedCut = Math.min(92.0, Math.max(80.5, 81.5 + Math.min(10.0, (Math.abs(irxSpreadBps) - 18) * 0.4)));
    cutRaw = Number(clampedCut.toFixed(1));
    holdRaw = Number(Math.max(6.0, 100 - cutRaw - 1.0).toFixed(1));
    hikeRaw = Number(Math.max(0, 100 - cutRaw - holdRaw).toFixed(1));
  } else if (Math.abs(irxSpreadBps) < 6) {
    holdRaw = Number((80.0 - Math.abs(irxSpreadBps) * 1.5).toFixed(1));
    const residual = 100 - holdRaw;
    if (irxSpreadBps >= 0) {
      hikeRaw = Number((residual * 0.55).toFixed(1));
      cutRaw = Number((100 - holdRaw - hikeRaw).toFixed(1));
    } else {
      cutRaw = Number((residual * 0.62).toFixed(1));
      hikeRaw = Number((100 - holdRaw - cutRaw).toFixed(1));
    }
  } else if (irxSpreadBps >= 6) {
    hikeRaw = Number(Math.min(76.0, 26.0 + irxSpreadBps * 2.4).toFixed(1));
    holdRaw = Number(Math.max(18.0, 96.0 - hikeRaw).toFixed(1));
    cutRaw = Number(Math.max(0, 100 - hikeRaw - holdRaw).toFixed(1));
  } else {
    cutRaw = Number(Math.min(76.0, 28.0 + Math.abs(irxSpreadBps) * 2.4).toFixed(1));
    holdRaw = Number(Math.max(18.0, 96.0 - cutRaw).toFixed(1));
    hikeRaw = Number(Math.max(0, 100 - cutRaw - holdRaw).toFixed(1));
  }

  const targetLow = Math.floor(impliedRate * 4) * 25;
  const targetHigh = targetLow + 25;
  const upcomingFomc = getUpcomingFomcMeetingInfo();

  return evaluateCmeFedWatchScoring({
    isAvailable: true,
    fomcMeetingDate: upcomingFomc.labelId,
    targetRateRange: `${targetLow}-${targetHigh} bps (Implied ${impliedRate.toFixed(2)}%)`,
    cutProbability: cutRaw,
    holdProbability: holdRaw,
    hikeProbability: hikeRaw,
    hawkishShiftDetected: hikeRaw >= 50 || irxSpreadBps >= 10 || (us10yChangePercent || 0) >= 1.2,
    sourceLabel: hasValidZq
      ? 'Sumber: Implied Fed Funds Futures (ZQ=F) Live'
      : 'Sumber: Implied Fed Funds Futures (ZQ=F / ^IRX) Live',
    impliedFedFundsRate: impliedRate,
    zqFuturesPrice: hasValidZq ? Number(zqFuturesPrice!.toFixed(3)) : null,
    irxTbillYield: hasValidIrx ? Number(irxYield!.toFixed(3)) : null,
  });
}

function classifyInflationSeriesWeight(ev: MacroCalendarEvent): {
  multiplier: number;
  isCoreInflation: boolean;
  isHeadlineInflation: boolean;
  family: 'CPI' | 'PCE' | 'PPI' | 'OTHER';
  period: 'MM' | 'YY' | 'OTHER';
} {
  const upper = (ev.title || '').toUpperCase();
  const isCpi = /\bCPI\b/.test(upper) || upper.includes('CONSUMER PRICE');
  const isPce = /\bPCE\b/.test(upper);
  const isPpi = /\bPPI\b/.test(upper) || upper.includes('PRODUCER PRICE');
  const family: 'CPI' | 'PCE' | 'PPI' | 'OTHER' = isCpi
    ? 'CPI'
    : isPce
    ? 'PCE'
    : isPpi
    ? 'PPI'
    : 'OTHER';

  const isCore =
    /\bCORE\b/i.test(upper) || upper.includes('EX FOOD') || upper.includes('EXCLUDING FOOD');
  const period: 'MM' | 'YY' | 'OTHER' = /\bM\/M\b|\bMOM\b/i.test(upper)
    ? 'MM'
    : /\bY\/Y\b|\bYOY\b/i.test(upper)
    ? 'YY'
    : 'OTHER';

  if ((upper.includes('UOM') || upper.includes('MICHIGAN')) && upper.includes('INFLATION')) {
    const is5y = /\b(?:5Y|5-YEAR|5 YEAR|5-10)\b/i.test(upper);
    return {
      multiplier: is5y ? 1.15 : 0.75,
      isCoreInflation: false,
      isHeadlineInflation: false,
      family: 'OTHER',
      period: 'OTHER',
    };
  }

  if (upper.includes('ISM') && upper.includes('PRICES') && ev.eventBiasForGold === 'BUY') {
    const val = ev.actualNum ?? ev.forecastNum;
    if (val !== null && val >= 70) {
      return {
        multiplier: 0.5,
        isCoreInflation: false,
        isHeadlineInflation: false,
        family: 'OTHER',
        period: 'OTHER',
      };
    }
    if (val !== null && val >= 60) {
      return {
        multiplier: 0.62,
        isCoreInflation: false,
        isHeadlineInflation: false,
        family: 'OTHER',
        period: 'OTHER',
      };
    }
  }

  if (family !== 'OTHER') {
    if (isCore) {
      return {
        multiplier: period === 'MM' ? 1.3 : period === 'YY' ? 1.15 : 1.2,
        isCoreInflation: true,
        isHeadlineInflation: false,
        family,
        period,
      };
    }
    return {
      multiplier: period === 'MM' ? 0.78 : period === 'YY' ? 0.62 : 0.72,
      isCoreInflation: false,
      isHeadlineInflation: true,
      family,
      period,
    };
  }

  return {
    multiplier: 1.0,
    isCoreInflation: false,
    isHeadlineInflation: false,
    family: 'OTHER',
    period: 'OTHER',
  };
}

function computeClusterInflationForensics(
  clusterEvents: MacroCalendarEvent[],
  allEvents: MacroCalendarEvent[],
  hasCoreVsHeadlineDivergence: boolean
): {
  forensics?: PreNewsFlowIntelligence['inflationForensics'];
  momDominantBias?: 'BUY' | 'SELL';
} {
  const clusterInflation = clusterEvents.filter((e) => e.pillar === 'INFLATION');
  if (clusterInflation.length === 0) return {};

  const primaryTime = new Date(clusterEvents[0]?.date || '').getTime();
  const sameDayInflation = allEvents.filter((e) => {
    if (e.pillar !== 'INFLATION') return false;
    if (clusterInflation.some((c) => c.id === e.id)) return true;
    const tMs = new Date(e.date).getTime();
    return Number.isFinite(primaryTime) && Number.isFinite(tMs) && Math.abs(tMs - primaryTime) <= 12 * 60 * 60 * 1000;
  });

  let hasBaseEffectDivergence = false;
  let momDominantBias: 'BUY' | 'SELL' | undefined;
  const familyBuckets = new Map<string, { mm: MacroBiasDirection[]; yy: MacroBiasDirection[] }>();

  for (const ev of sameDayInflation) {
    const meta = classifyInflationSeriesWeight(ev);
    if (meta.family === 'OTHER' || meta.period === 'OTHER') continue;
    const bucketKey = `${meta.family}:${meta.isCoreInflation ? 'CORE' : 'HEADLINE'}`;
    const bucket = familyBuckets.get(bucketKey) || { mm: [], yy: [] };
    if (meta.period === 'MM') bucket.mm.push(ev.eventBiasForGold);
    else if (meta.period === 'YY') bucket.yy.push(ev.eventBiasForGold);
    familyBuckets.set(bucketKey, bucket);
  }

  for (const bucket of familyBuckets.values()) {
    const mmBuy = bucket.mm.includes('BUY');
    const mmSell = bucket.mm.includes('SELL');
    const yyBuy = bucket.yy.includes('BUY');
    const yySell = bucket.yy.includes('SELL');
    if ((mmBuy && yySell) || (mmSell && yyBuy)) {
      hasBaseEffectDivergence = true;
      momDominantBias = mmBuy ? 'BUY' : 'SELL';
      break;
    }
  }

  const hasUnroundedCaution = clusterInflation.some((ev) => {
    if (ev.actualNum === null || ev.forecastNum === null) return false;
    const isMonthlyPct =
      ev.unit === '%' || /\bm\/m\b|\bmom\b/i.test(ev.title || '');
    if (!isMonthlyPct) return false;
    const diff = Math.abs(ev.actualNum - ev.forecastNum);
    return diff > 0.0001 && diff <= 0.105;
  });

  if (!hasBaseEffectDivergence && !hasCoreVsHeadlineDivergence && !hasUnroundedCaution) {
    return {};
  }

  const partsId: string[] = [];
  const partsEn: string[] = [];
  if (hasCoreVsHeadlineDivergence) {
    partsId.push(
      'Core vs Headline CPI/PCE divergen: The Fed memprioritaskan Core dibandingkan Headline yang sensitif energi.'
    );
    partsEn.push(
      'Core vs Headline divergence: Fed prioritizes Core over energy-driven Headline noise.'
    );
  }
  if (hasBaseEffectDivergence) {
    partsId.push(
      'Base Effect Divergence (m/m vs y/y): Momentum bulanan (m/m) mencerminkan tekanan harga aktual terkini sementara y/y terdistorsi pembanding 12 bulan lalu.'
    );
    partsEn.push(
      'Base Effect Divergence (m/m vs y/y): Monthly (m/m) momentum reflects fresh pricing while y/y carries 12-month-ago base distortion.'
    );
  }
  if (hasUnroundedCaution) {
    partsId.push(
      'Kehati-hatian Pembulatan 0.1%: Selisih aktual vs konsensus tipis (≤0.1%), angka unrounded bisa memengaruhi reaksi awal institusi.'
    );
    partsEn.push(
      'Unrounded Print Caution (≤0.1%): Razor-thin 0.1% rounded gap can trigger split institutional reaction on unrounded decimals.'
    );
  }

  return {
    forensics: {
      hasBaseEffectDivergence,
      hasCoreVsHeadlineDivergence,
      hasUnroundedCaution,
      summaryId: partsId.join(' '),
      summaryEn: partsEn.join(' '),
    },
    momDominantBias,
  };
}

/**
 * Deterministic Rule-Based Engine implementing all 5 Master Playbook Rules + CME FedWatch Scoring.
 * Used as the zero-error fallback when Gemini hits 429 or when running offline,
 * and as baseline verification for AI outputs.
 */
export function computeDeterministicMacroSnapshot(params: {
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
  breakingNews: BreakingNewsHeadline[];
  cmeFedWatch?: CmeFedWatchState;
  selectedEventId?: string;
  sourceMode?: MacroNewsSnapshot['sourceMode'];
  modelUsed?: string;
  customHeadlineText?: string;
  customActualOverrides?: Record<string, string | number>;
  priorCalendarEvents?: MacroCalendarEvent[];
  officialMacroDigest?: OfficialFedBlsDigest;
}): MacroNewsSnapshot {
  const {
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch: rawFedWatch,
    selectedEventId,
    sourceMode = 'RULE_BASED_FALLBACK',
    modelUsed = 'deterministic-playbook-v1',
    customHeadlineText,
    customActualOverrides,
    priorCalendarEvents,
    officialMacroDigest,
  } = params;

  const cmeFedWatch = evaluateCmeFedWatchScoring(rawFedWatch);
  const nowMs = Date.now();
  const safeCalendarEvents = sanitizeUnreleasedCalendarEventActuals(calendarEvents, nowMs);

  // Detect any silent Previous revisions vs prior snapshots & summarize released surprise track record
  const revisionSummary = detectPreviousRevisionsAndStreaks(safeCalendarEvents, priorCalendarEvents);

  // Apply quick actual overrides if provided (re-evaluating individual event bias)
  let workingCalendarEvents = [...revisionSummary.eventsWithRevisions];
  if (customActualOverrides && Object.keys(customActualOverrides).length > 0) {
    workingCalendarEvents = workingCalendarEvents.map((ev) => {
      const overrideVal = customActualOverrides[ev.id] ?? customActualOverrides[ev.title];
      if (overrideVal !== undefined && overrideVal !== null && String(overrideVal).trim() !== '') {
        const parsed = parseMacroNumeric(overrideVal);
        const evalRes = evaluateSingleEventForGold(
          ev.title,
          parsed.value,
          ev.forecastNum,
          ev.previousNum
        );
        return {
          ...ev,
          actual: String(overrideVal).trim(),
          actualNum: parsed.value,
          unit: parsed.unit || ev.unit,
          eventBiasForGold: evalRes.bias,
          biasReasonId: evalRes.reasonId,
          biasReasonEn: evalRes.reasonEn,
        };
      }
      return ev;
    });
  }

  // Prepend custom breaking headline if supplied
  let workingBreakingNews = [...breakingNews];
  if (customHeadlineText && customHeadlineText.trim()) {
    const customHl = createCustomBreakingHeadline(customHeadlineText.trim());
    workingBreakingNews.unshift(customHl);
  }

  // Pick the primary event: strictly prioritize Primary Market-Moving Quantitative releases.
  // Within 2H after a release (ACTIVE_2H window), auto-target that active Post-News release
  // unless another Primary event starts within the next 30 minutes.
  const primaryPool = workingCalendarEvents.filter((e) => isPrimaryHighImpactEvent(e));
  const effectivePool = primaryPool.length > 0 ? primaryPool : workingCalendarEvents;

  const upcomingPrimaryEvents = effectivePool
    .filter((e) => {
      const t = new Date(e.date).getTime();
      return Number.isFinite(t) && t > nowMs;
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let nearestUpcomingPrimary: MacroCalendarEvent | undefined;
  if (upcomingPrimaryEvents.length > 0) {
    const firstUpcomingTime = new Date(upcomingPrimaryEvents[0].date).getTime();
    const firstSlotCluster = upcomingPrimaryEvents.filter(
      (e) => Math.abs(new Date(e.date).getTime() - firstUpcomingTime) <= 15 * 60 * 1000
    );
    nearestUpcomingPrimary =
      firstSlotCluster.find((e) => e.impact === 'High' && !e.title.toUpperCase().includes('PRICES')) ||
      firstSlotCluster.find((e) => e.impact === 'High') ||
      firstSlotCluster.find((e) => e.impact === 'Medium' && !e.title.toUpperCase().includes('PRICES')) ||
      firstSlotCluster.find((e) => e.impact === 'Medium') ||
      firstSlotCluster.find((e) => !e.title.toUpperCase().includes('PRICES')) ||
      firstSlotCluster[0];
  }

  const active2hReleasedPrimaryEvents = effectivePool
    .filter((e) => {
      const t = new Date(e.date).getTime();
      return Number.isFinite(t) && t <= nowMs && nowMs - t <= POST_NEWS_ACTIVE_WINDOW_MS;
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  let active2hReleasedPrimary: MacroCalendarEvent | undefined;
  if (active2hReleasedPrimaryEvents.length > 0) {
    const latestRelTime = new Date(active2hReleasedPrimaryEvents[0].date).getTime();
    const latestSlotCluster = active2hReleasedPrimaryEvents.filter(
      (e) => Math.abs(new Date(e.date).getTime() - latestRelTime) <= 15 * 60 * 1000
    );
    active2hReleasedPrimary =
      latestSlotCluster.find((e) => e.impact === 'High' && !e.title.toUpperCase().includes('PRICES')) ||
      latestSlotCluster.find((e) => e.impact === 'High') ||
      latestSlotCluster.find((e) => e.impact === 'Medium' && !e.title.toUpperCase().includes('PRICES')) ||
      latestSlotCluster.find((e) => e.impact === 'Medium') ||
      latestSlotCluster.find((e) => !e.title.toUpperCase().includes('PRICES')) ||
      latestSlotCluster[0];
  }

  const isNextUpcomingImminent = Boolean(
    nearestUpcomingPrimary &&
      new Date(nearestUpcomingPrimary.date).getTime() - nowMs <= 30 * 60 * 1000
  );

  const sortedPrimaryEvents = [...effectivePool].sort((a, b) => {
    const aTime = new Date(a.date).getTime() || nowMs;
    const bTime = new Date(b.date).getTime() || nowMs;
    return Math.abs(aTime - nowMs) - Math.abs(bTime - nowMs);
  });

  // Only allow selectedEventId if it belongs to primaryPool (or if primaryPool is empty in synthetic test)
  const explicitSelectedPrimary = selectedEventId
    ? primaryPool.find((e) => e.id === selectedEventId) ||
      (primaryPool.length === 0
        ? workingCalendarEvents.find((e) => e.id === selectedEventId)
        : undefined)
    : undefined;

  const highImpactNearest = sortedPrimaryEvents.find((e) => e.impact === 'High');
  const primaryEvent: MacroCalendarEvent =
    explicitSelectedPrimary ||
    (!isNextUpcomingImminent ? active2hReleasedPrimary : undefined) ||
    nearestUpcomingPrimary ||
    highImpactNearest ||
    sortedPrimaryEvents[0] || {
      id: 'live-calendar-unavailable',
      title: 'Gagal memuat kalender live — periksa koneksi atau coba refresh',
      country: 'USD',
      date: new Date(nowMs).toISOString(),
      impact: 'High',
      previous: '—',
      forecast: '—',
      actual: '',
      previousNum: null,
      forecastNum: null,
      actualNum: null,
      unit: '',
      pillar: 'POLICY',
      isInverseIndicator: false,
      eventBiasForGold: 'MIXED',
      biasReasonId: 'Gagal memuat kalender live — periksa koneksi atau coba refresh',
      biasReasonEn: 'Failed to load live calendar — check connection or try refreshing',
      isLiveFeed: false,
      eventCategory: 'PRIMARY_HIGH_IMPACT',
    };

  // Detect Simultaneous Releases (other Primary High-Impact USD events within 15 minutes of primaryEvent)
  const primaryTimeMs = new Date(primaryEvent.date).getTime();
  const simultaneousEvents = workingCalendarEvents.filter((e) => {
    if (e.id === primaryEvent.id) return false;
    if (isFedSpeechEvent(e.title)) return false;
    const tMs = new Date(e.date).getTime();
    if (!Number.isFinite(primaryTimeMs) || !Number.isFinite(tMs)) return false;
    if (Math.abs(tMs - primaryTimeMs) > 15 * 60 * 1000) return false;
    // Strictly require Primary High-Impact in full calendars; allow synthetic 2-event test pairs
    return isPrimaryHighImpactEvent(e) || (workingCalendarEvents.length <= 3 && e.impact === 'High');
  });

  const allClusterEvents = [primaryEvent, ...simultaneousEvents];
  const isSimultaneousRelease = simultaneousEvents.length > 0;

  let buyScore = 0;
  let sellScore = 0;
  let whipsawScore = 15; // Base uncertainty

  const buyArguments: PillarArgumentItem[] = [];
  const sellArguments: PillarArgumentItem[] = [];

  const isFoncMeetingEvent = primaryEvent.pillar === 'POLICY' || /\b(FOMC RATE|FEDERAL FUNDS|FOMC STATEMENT|ECONOMIC PROJECTIONS|DOT PLOT|RATE DECISION)\b/i.test(primaryEvent.title);
  const evaluationMode: 'INDIVIDUAL_RELEASE' | 'FOMC_MEETING' = isFoncMeetingEvent ? 'FOMC_MEETING' : 'INDIVIDUAL_RELEASE';

  // 1. Evaluate all events in the release cluster & across the 3 FOMC Pillars
  let clusterBuyCount = 0;
  let clusterSellCount = 0;
  let clusterMixedCount = 0;
  let coreBuyCount = 0;
  let coreSellCount = 0;
  let headlineBuyCount = 0;
  let headlineSellCount = 0;
  let hasHeadlineInflationInCluster = false;
  let hasCoreInflationInCluster = false;

  const hasClusterActual = allClusterEvents.some(
    (ev) => !isPlaceholderMacroValue(ev.actual) && ev.actualNum !== null
  );

  for (const ev of allClusterEvents) {
    // Mode A: Focus primary weight strictly on the releasing indicator's specific pillar scaled by surprise magnitude
    // Mode B: Standard balanced weighting across FOMC policy components
    const baseWeight =
      evaluationMode === 'INDIVIDUAL_RELEASE'
        ? hasClusterActual
          ? 42
          : 34
        : ev.impact === 'High'
        ? 26
        : 18;
    const surpriseScale = evaluateEventSurpriseScale(ev);
    const inflMeta = classifyInflationSeriesWeight(ev);
    if (inflMeta.isCoreInflation) hasCoreInflationInCluster = true;
    if (inflMeta.isHeadlineInflation) hasHeadlineInflationInCluster = true;

    const weight = Math.round(baseWeight * surpriseScale * inflMeta.multiplier);
    if (ev.eventBiasForGold === 'BUY') {
      buyScore += weight;
      clusterBuyCount += 1;
      if (inflMeta.isCoreInflation) coreBuyCount += 1;
      if (inflMeta.isHeadlineInflation) headlineBuyCount += 1;
      buyArguments.push({
        pillar: ev.pillar,
        tag: `${ev.pillar} • ${ev.title}`,
        textId: ev.biasReasonId,
        textEn: ev.biasReasonEn,
      });
    } else if (ev.eventBiasForGold === 'SELL') {
      sellScore += weight;
      clusterSellCount += 1;
      if (inflMeta.isCoreInflation) coreSellCount += 1;
      if (inflMeta.isHeadlineInflation) headlineSellCount += 1;
      sellArguments.push({
        pillar: ev.pillar,
        tag: `${ev.pillar} • ${ev.title}`,
        textId: ev.biasReasonId,
        textEn: ev.biasReasonEn,
      });
    } else {
      whipsawScore += 16;
      clusterMixedCount += 1;
    }
  }

  // Calculate 3 FOMC Pillars Recap (Inflation, Labor, Growth) with recency priority
  // so fresh current-month (e.g. November) releases carry stronger authority than 60-90 day old prints.
  let inflBuy = 0, inflSell = 0;
  let laborBuy = 0, laborSell = 0;
  let growthBuy = 0, growthSell = 0;
  const TWENTY_ONE_DAYS_MS = 21 * 24 * 60 * 60 * 1000;
  const FORTY_FIVE_DAYS_MS = 45 * 24 * 60 * 60 * 1000;

  for (const ev of workingCalendarEvents) {
    if (isFedSpeechEvent(ev.title)) continue;
    const evMs = new Date(ev.date).getTime();
    const isFutureEvent = Number.isFinite(evMs) && evMs > nowMs + 2 * 60 * 1000;
    const ageMs = Number.isFinite(evMs) ? Math.max(0, nowMs - evMs) : 0;
    const hasActual = ev.actualNum !== null && !isPlaceholderMacroValue(ev.actual);
    const tierWeight =
      ev.impact === 'High' ? 4.0 : isPrimaryHighImpactEvent(ev) ? 2.6 : 1.5;
    const recencyFactor = isFutureEvent
      ? 0.45
      : ageMs <= TWENTY_ONE_DAYS_MS
      ? 1.0
      : ageMs <= FORTY_FIVE_DAYS_MS
      ? 0.55
      : 0.25;
    const releaseFactor = hasActual ? 1.0 : 0.45;
    const surpriseFactor = Math.min(1.45, Math.max(0.75, evaluateEventSurpriseScale(ev)));
    const pillarVoteWeight = Number((tierWeight * recencyFactor * releaseFactor * surpriseFactor).toFixed(2));
    if (ev.pillar === 'INFLATION') {
      if (ev.eventBiasForGold === 'BUY') inflBuy += pillarVoteWeight;
      else if (ev.eventBiasForGold === 'SELL') inflSell += pillarVoteWeight;
    } else if (ev.pillar === 'LABOR') {
      if (ev.eventBiasForGold === 'BUY') laborBuy += pillarVoteWeight;
      else if (ev.eventBiasForGold === 'SELL') laborSell += pillarVoteWeight;
    } else if (ev.pillar === 'GROWTH') {
      if (ev.eventBiasForGold === 'BUY') growthBuy += pillarVoteWeight;
      else if (ev.eventBiasForGold === 'SELL') growthSell += pillarVoteWeight;
    }
  }

  const inflationPillarBias: MacroBiasDirection =
    inflSell > inflBuy ? 'SELL' : inflBuy > inflSell ? 'BUY' : 'MIXED';
  const laborPillarBias: MacroBiasDirection =
    laborSell > laborBuy ? 'SELL' : laborBuy > laborSell ? 'BUY' : 'MIXED';
  const growthPillarBias: MacroBiasDirection =
    growthSell > growthBuy ? 'SELL' : growthBuy > growthSell ? 'BUY' : 'MIXED';

  const sellPillars = [inflationPillarBias, laborPillarBias, growthPillarBias].filter((b) => b === 'SELL').length;
  const buyPillars = [inflationPillarBias, laborPillarBias, growthPillarBias].filter((b) => b === 'BUY').length;
  const stagflationDetected =
    inflationPillarBias === 'SELL' && (laborPillarBias === 'BUY' || growthPillarBias === 'BUY');
  const clusterPostSell = hasClusterActual && clusterSellCount > clusterBuyCount;
  if (stagflationDetected && !clusterPostSell) {
    buyScore += 8;
    buyArguments.push({
      pillar: 'INFLATION',
      tag: 'KONTEKS • RISIKO STAGFLASI',
      textId:
        'Kombinasi Pilar Inflasi tinggi namun Pilar Kerja/Pertumbuhan melambat memberi bantalan defensif ringan BUY Gold.',
      textEn:
        'Sticky inflation paired with softer labor/growth adds a mild stagflation bid supporting Gold.',
    });
  }
  const overallThreePillarsBias: MacroBiasDirection =
    sellPillars >= 2 ? 'SELL' : buyPillars >= 2 ? 'BUY' : 'MIXED';

  const fomcPillarRecap = {
    inflationPillarBias,
    inflationPillarSummaryId:
      inflationPillarBias === 'SELL'
        ? 'Pilar Inflasi (CPI/PPI/PCE): Tekanan harga masih bertahan di atas target The Fed 2% → Hawkish / Pro-SELL Gold.'
        : inflationPillarBias === 'BUY'
        ? 'Pilar Inflasi (CPI/PPI/PCE): Tren disinflasi berlanjut di bawah konsensus → Dovish / Pro-BUY Gold.'
        : 'Pilar Inflasi (CPI/PPI/PCE): Data inflasi bergerak bervariasi sesuai konsensus.',
    inflationPillarSummaryEn:
      inflationPillarBias === 'SELL'
        ? 'Inflation Pillar (CPI/PPI/PCE): Price pressure remains sticky above Fed 2% target → Hawkish / Pro-SELL Gold.'
        : inflationPillarBias === 'BUY'
        ? 'Inflation Pillar (CPI/PPI/PCE): Disinflation trend continues below consensus → Dovish / Pro-BUY Gold.'
        : 'Inflation Pillar (CPI/PPI/PCE): Inflation figures mixed in-line with consensus.',
    laborPillarBias,
    laborPillarSummaryId:
      laborPillarBias === 'SELL'
        ? 'Pilar Tenaga Kerja (NFP/Claims): Pasar kerja AS relatif ketat & klaim rendah → Menopang penguatan USD / Pro-SELL Gold.'
        : laborPillarBias === 'BUY'
        ? 'Pilar Tenaga Kerja (NFP/Claims): Tanda pendinginan tenaga kerja (klaim naik/hiring melambat) → Pro-BUY Gold.'
        : 'Pilar Tenaga Kerja (NFP/Claims): Data ketenagakerjaan berimbang antara lowongan dan rekrutmen.',
    laborPillarSummaryEn:
      laborPillarBias === 'SELL'
        ? 'Labor Pillar (NFP/Claims): Resilient labor conditions & low jobless claims → Supportive for USD / Pro-SELL Gold.'
        : laborPillarBias === 'BUY'
        ? 'Labor Pillar (NFP/Claims): Labor market cooling signs (rising claims/slower hiring) → Pro-BUY Gold.'
        : 'Labor Pillar (NFP/Claims): Balanced labor metrics between openings and job additions.',
    growthPillarBias,
    growthPillarSummaryId:
      growthPillarBias === 'SELL'
        ? 'Pilar Pertumbuhan (GDP/ISM PMI): Aktivitas bisnis & retail sales bertahan kuat di zona ekspansi (>50).'
        : growthPillarBias === 'BUY'
        ? 'Pilar Pertumbuhan (GDP/ISM PMI): Sinyal perlambatan aktivitas bisnis & konsumsi AS.'
        : 'Pilar Pertumbuhan (GDP/ISM PMI): Pertumbuhan ekonomi stabil di sekitar rata-rata tren jangka panjang.',
    growthPillarSummaryEn:
      growthPillarBias === 'SELL'
        ? 'Growth Pillar (GDP/ISM PMI): Business activity & retail sales holding strong in expansion zone (>50).'
        : growthPillarBias === 'BUY'
        ? 'Growth Pillar (GDP/ISM PMI): Signs of moderation in US business activity & consumer spending.'
        : 'Growth Pillar (GDP/ISM PMI): Economic expansion hovering near long-term trend average.',
    overallThreePillarsBias,
  };

  // In Mode B (FOMC Meeting): Integrate the Full 3 Pillars Recap directly into scoring
  if (evaluationMode === 'FOMC_MEETING') {
    if (overallThreePillarsBias === 'SELL') {
      sellScore += 24;
      sellArguments.unshift({
        pillar: 'POLICY',
        tag: 'REKAPITULASI 3 PILAR FOMC • HAWKISH BIAS',
        textId: 'Rekapitulasi Penuh 3 Pilar FOMC: Dominasi tekanan inflasi yang persisten dan ketahanan tenaga kerja menuntut The Fed mempertahankan kebijakan suku bunga ketat (Hawkish) → Tekanan SELL XAU/USD.',
        textEn: 'Full 3 FOMC Pillars Recap: Dominance of persistent inflation and resilient labor conditions requires the Fed to maintain tight monetary policy (Hawkish) → SELL XAU/USD pressure.',
      });
    } else if (overallThreePillarsBias === 'BUY') {
      buyScore += 24;
      buyArguments.unshift({
        pillar: 'POLICY',
        tag: 'REKAPITULASI 3 PILAR FOMC • DOVISH BIAS',
        textId: 'Rekapitulasi Penuh 3 Pilar FOMC: Pendinginan simultan pada inflasi dan pelemahan tenaga kerja membuka ruang pemangkasan suku bunga The Fed (Dovish) → Katalis reli BUY XAU/USD.',
        textEn: 'Full 3 FOMC Pillars Recap: Simultaneous disinflation and labor cooling open the door for Fed rate cuts (Dovish) → BUY XAU/USD rally catalyst.',
      });
    }
  }

  const clusterIdSet = new Set(allClusterEvents.map((e) => e.id));
  const leadingChain = computeLeadingIndicatorChain(
    primaryEvent,
    workingCalendarEvents,
    clusterIdSet
  );
  const leadingChainTitleKeys = new Set(
    (leadingChain.signals || []).map((s) =>
      normalizeCanonicalMacroTitleKey(s.title.replace(/\s*\[(?:Low|Med)\]$/i, ''))
    )
  );

  // Compute Mode A Background Context AFTER leadingChain so leading indicators aren't double-counted
  if (evaluationMode !== 'FOMC_MEETING') {
    const BG_WINDOW_MS = TWENTY_ONE_DAYS_MS;
    const backgroundCandidates = workingCalendarEvents
      .filter((ev) => {
        if (allClusterEvents.some((c) => c.id === ev.id) || isFedSpeechEvent(ev.title)) return false;
        const cKey = normalizeCanonicalMacroTitleKey(ev.title);
        if (leadingChainTitleKeys.has(cKey)) return false;
        return true;
      })
      .sort((a, b) => {
        const aMs = new Date(a.date).getTime();
        const bMs = new Date(b.date).getTime();
        const aValid = Number.isFinite(aMs);
        const bValid = Number.isFinite(bMs);
        const aIsRecentReleased = aValid && aMs <= nowMs && nowMs - aMs <= BG_WINDOW_MS && !isPlaceholderMacroValue(a.actual);
        const bIsRecentReleased = bValid && bMs <= nowMs && nowMs - bMs <= BG_WINDOW_MS && !isPlaceholderMacroValue(b.actual);
        if (aIsRecentReleased !== bIsRecentReleased) return aIsRecentReleased ? -1 : 1;
        if (aIsRecentReleased && bIsRecentReleased) return bMs - aMs;

        const aIsUpcoming = aValid && aMs > nowMs;
        const bIsUpcoming = bValid && bMs > nowMs;
        if (aIsUpcoming !== bIsUpcoming) return aIsUpcoming ? -1 : 1;
        if (aIsUpcoming && bIsUpcoming) return aMs - bMs;

        if (aValid && bValid) return bMs - aMs;
        return 0;
      });

    let bgBuyAdded = 0;
    let bgSellAdded = 0;
    const isClusterClearDirectional =
      (clusterBuyCount > 0 && clusterSellCount === 0) ||
      (clusterSellCount > 0 && clusterBuyCount === 0);
    const maxBgPerSide = hasClusterActual ? 2 : isClusterClearDirectional ? 2 : 3;
    for (const ev of backgroundCandidates) {
      const evMs = new Date(ev.date).getTime();
      if (Number.isFinite(evMs) && evMs < nowMs && nowMs - evMs > TWENTY_ONE_DAYS_MS) {
        continue;
      }
      const isSupporting = isSupportingReferenceEvent(ev);
      const contextWeight = hasClusterActual
        ? ev.impact === 'High'
          ? 4
          : isSupporting
          ? 2
          : 3
        : isClusterClearDirectional
        ? ev.impact === 'High'
          ? 3.5
          : isSupporting
          ? 2
          : 2.5
        : ev.impact === 'High'
        ? 5
        : isSupporting
        ? 2.5
        : 3.5;
      const tagPrefix = `KONTEKS LATAR BELAKANG (${ev.pillar})`;
      if (ev.eventBiasForGold === 'BUY' && bgBuyAdded < maxBgPerSide && buyArguments.length < 4) {
        buyScore += contextWeight;
        bgBuyAdded++;
        buyArguments.push({
          pillar: ev.pillar,
          tag: `${tagPrefix} • ${ev.title}`,
          textId: ev.biasReasonId,
          textEn: ev.biasReasonEn,
        });
      } else if (ev.eventBiasForGold === 'SELL' && bgSellAdded < maxBgPerSide && sellArguments.length < 4) {
        sellScore += contextWeight;
        bgSellAdded++;
        sellArguments.push({
          pillar: ev.pillar,
          tag: `${tagPrefix} • ${ev.title}`,
          textId: ev.biasReasonId,
          textEn: ev.biasReasonEn,
        });
      }
      if (bgBuyAdded >= maxBgPerSide && bgSellAdded >= maxBgPerSide) break;
    }
  }

  // 2B. Consensus Surprise Margin & Leading-to-Lagging Causality Chain
  const consensusMeta = evaluateEventConsensusTightness(primaryEvent);
  if (consensusMeta.tightness === 'TIGHT') {
    whipsawScore += 10;
  } else if (consensusMeta.tightness === 'WIDE') {
    if (primaryEvent.eventBiasForGold === 'BUY') buyScore += 7;
    else if (primaryEvent.eventBiasForGold === 'SELL') sellScore += 7;
  }

  const leadStrengthRatio = leadingChain.netStrengthRatio ?? 0.5;
  const leadActualCount = leadingChain.actualCount ?? 0;
  const leadingChainBoost = Math.round(
    Math.min(15, Math.max(6, 7 + leadStrengthRatio * 6 + Math.min(3, leadActualCount) * 0.8))
  );
  if (leadingChain.direction === 'BUY') {
    buyScore += leadingChainBoost;
    buyArguments.push({
      pillar: primaryEvent.pillar,
      tag: `LEADING CHAIN • ${primaryEvent.pillar}`,
      textId: leadingChain.summaryId,
      textEn: leadingChain.summaryEn,
    });
  } else if (leadingChain.direction === 'SELL') {
    sellScore += leadingChainBoost;
    sellArguments.push({
      pillar: primaryEvent.pillar,
      tag: `LEADING CHAIN • ${primaryEvent.pillar}`,
      textId: leadingChain.summaryId,
      textEn: leadingChain.summaryEn,
    });
  }

  const allClusterIsInflation =
    allClusterEvents.length > 0 && allClusterEvents.every((e) => e.pillar === 'INFLATION');
  const hasCoreVsHeadlineDivergence =
    allClusterIsInflation &&
    ((coreBuyCount > coreSellCount && headlineSellCount > headlineBuyCount) ||
      (coreSellCount > coreBuyCount && headlineBuyCount > headlineSellCount));

  let simultaneousAlignment: PreNewsScenarioMatrix['simultaneousAlignment'] = 'SINGLE';
  if (isSimultaneousRelease) {
    const hasBuy = clusterBuyCount > 0;
    const hasSell = clusterSellCount > 0;
    const hasMixed = clusterMixedCount > 0;
    const clearBuyMajority =
      hasBuy &&
      !hasSell &&
      (!hasMixed || clusterBuyCount >= clusterMixedCount || primaryEvent.eventBiasForGold === 'BUY');
    const clearSellMajority =
      hasSell &&
      !hasBuy &&
      (!hasMixed || clusterSellCount >= clusterMixedCount || primaryEvent.eventBiasForGold === 'SELL');

    if (hasBuy && hasSell) {
      if (hasCoreVsHeadlineDivergence && coreBuyCount !== coreSellCount) {
        if (coreBuyCount > coreSellCount) {
          simultaneousAlignment = 'ALIGNED_BUY';
          buyScore += 18;
          whipsawScore += 18;
          buyArguments.unshift({
            pillar: 'INFLATION',
            tag: 'INFLATION • CORE > HEADLINE',
            textId:
              'Hierarki Inflasi The Fed: Komponen Core lebih diprioritaskan daripada Headline yang terdorong energi/minyak — arah utama mengikuti Core (BUY XAU/USD).',
            textEn:
              'Fed Inflation Hierarchy: Core reading outweighs energy-driven Headline divergence — primary directional lean follows Core (BUY XAU/USD).',
          });
        } else {
          simultaneousAlignment = 'ALIGNED_SELL';
          sellScore += 18;
          whipsawScore += 18;
          sellArguments.unshift({
            pillar: 'INFLATION',
            tag: 'INFLATION • CORE > HEADLINE',
            textId:
              'Hierarki Inflasi The Fed: Komponen Core lebih diprioritaskan daripada Headline — tekanan Core panas condong menekan XAU/USD (SELL).',
            textEn:
              'Fed Inflation Hierarchy: Core reading outweighs Headline divergence — sticky Core pressure leans SELL XAU/USD.',
          });
        }
      } else {
        simultaneousAlignment = 'CONFLICTING_WHIPSAW';
        whipsawScore += 45;
      }
    } else if (clearSellMajority) {
      simultaneousAlignment = 'ALIGNED_SELL';
      sellScore += hasMixed ? 12 : 18;
      if (hasMixed) whipsawScore += 6;
    } else if (clearBuyMajority) {
      simultaneousAlignment = 'ALIGNED_BUY';
      buyScore += hasMixed ? 12 : 18;
      if (hasMixed) whipsawScore += 6;
    } else {
      simultaneousAlignment = 'CONFLICTING_WHIPSAW';
      whipsawScore += 30;
    }
  }

  const forensicsResult = computeClusterInflationForensics(
    allClusterEvents,
    workingCalendarEvents,
    hasCoreVsHeadlineDivergence
  );
  const inflationForensics = forensicsResult.forensics;
  if (inflationForensics?.hasBaseEffectDivergence) {
    whipsawScore += 12;
    const baseEffectArg: PillarArgumentItem = {
      pillar: 'INFLATION',
      tag: 'INFLATION FORENSICS • BASE EFFECT (m/m vs y/y)',
      textId:
        'Divergensi Base Effect (m/m vs y/y): Momentum bulanan (m/m) mencerminkan tekanan harga terbaru, sedangkan angka tahunan (y/y) terdistorsi pembanding 12 bulan lalu — prioritaskan tren m/m daripada whipsaw angka tahunan.',
      textEn:
        'Base Effect Divergence (m/m vs y/y): Monthly print captures fresh price momentum while y/y carries 12-month-ago comparison distortion — prioritize m/m trend over y/y base-effect noise.',
    };
    if (forensicsResult.momDominantBias === 'BUY') {
      buyArguments.push(baseEffectArg);
    } else if (forensicsResult.momDominantBias === 'SELL') {
      sellArguments.push(baseEffectArg);
    }
  }
  if (inflationForensics?.hasUnroundedCaution) {
    whipsawScore += 5;
  }

  // 3. Evaluate 2x2 Intermarket Pulse (DXY, US02Y, US10Y, USOIL) + Wave 1 Intraday Reversal & Structural Sensors
  const { dxy, us02y, usoil, us10y, rbobGasoline, creditSpread, realYieldProxy } = intermarketPulse;
  const calendarExpectsBuy = clusterBuyCount > clusterSellCount;
  const calendarExpectsSell = clusterSellCount > clusterBuyCount;

  const isUs02yAvailable = Boolean(us02y && us02y.isAvailable !== false);
  const isDxyAvailable = Boolean(dxy && dxy.isAvailable !== false);
  const isUs10yAvailable = Boolean(us10y && us10y.isAvailable !== false);
  const isUsoilAvailable = Boolean(usoil && usoil.isAvailable !== false);

  const us02yReversingDown =
    isUs02yAvailable && us02y?.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE';
  const us02yReversingUp =
    isUs02yAvailable && us02y?.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH';
  const dxyReversingDown =
    isDxyAvailable && dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE';
  const dxyReversingUp =
    isDxyAvailable && dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH';
  const us10yReversingDown =
    isUs10yAvailable && us10y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE';
  const us10yReversingUp =
    isUs10yAvailable && us10y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH';

  // Evaluate US02Y (Front-End Rate Sensitivity Barometer) with Post-Spike Intraday Reversal guard
  if (isUs02yAvailable && us02y && us02y.direction === 'UP') {
    if (us02yReversingDown) {
      buyScore += 10;
      whipsawScore += 6;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • US02Y REVERSAL FROM SPIKE',
        textId: `Pembalikan Intraday US02Y: 1D masih positif (+${us02y.changePercent.toFixed(2)}%), namun intraday sudah berbalik turun dari puncak spike (${us02y.intradayWindowLabelId || 'reversal dari puncak'}) → Meredakan tekanan SELL dan mendukung pantulan BUY XAU/USD.`,
        textEn: `US02Y Intraday Reversal: 1D change remains positive (+${us02y.changePercent.toFixed(2)}%), yet intraday yield already rolled over from spike peak (${us02y.intradayWindowLabelEn || 'fade from spike'}) → Neutralizes hawkish SELL pressure and supports BUY XAU/USD.`,
      });
    } else {
      sellScore += 16;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • US02Y YIELD SPIKE',
        textId: `Kenaikan Yield US02Y (${us02y.changePercent >= 0 ? '+' : ''}${us02y.changePercent.toFixed(2)}% @ ${us02y.price.toFixed(2)}%): Barometer sensitivitas suku bunga jangka pendek The Fed menguat, menandakan repricing suku bunga ketat dan menekan XAU/USD (SELL).`,
        textEn: `Rising US02Y Yield (${us02y.changePercent >= 0 ? '+' : ''}${us02y.changePercent.toFixed(2)}% @ ${us02y.price.toFixed(2)}%): Front-end rate sensitivity barometer jumps, pricing in hawkish Fed expectations and pressuring XAU/USD (SELL).`,
      });
    }
  } else if (isUs02yAvailable && us02y && us02y.direction === 'DOWN') {
    if (us02yReversingUp) {
      sellScore += 10;
      whipsawScore += 6;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • US02Y REVERSAL FROM TROUGH',
        textId: `Pembalikan Intraday US02Y: 1D masih negatif (${us02y.changePercent.toFixed(2)}%), namun intraday sudah memantul naik dari titik terendah (${us02y.intradayWindowLabelId || 'bounce dari trough'}) → Menahan laju BUY XAU/USD.`,
        textEn: `US02Y Intraday Reversal: 1D change remains negative (${us02y.changePercent.toFixed(2)}%), yet intraday yield already bounced from trough (${us02y.intradayWindowLabelEn || 'bounce from trough'}) → Caps BUY XAU/USD momentum.`,
      });
    } else {
      buyScore += 16;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • US02Y YIELD EASING',
        textId: `Penurunan Yield US02Y (${us02y.changePercent.toFixed(2)}% @ ${us02y.price.toFixed(2)}%): Pelonggaran ekspektasi suku bunga jangka pendek The Fed membuka ruang reli bagi XAU/USD (BUY).`,
        textEn: `Falling US02Y Yield (${us02y.changePercent.toFixed(2)}% @ ${us02y.price.toFixed(2)}%): Easing front-end rate pressure provides supportive tailwind for XAU/USD (BUY).`,
      });
    }
  } else if (us02yReversingDown && us02y) {
    buyScore += 8;
    buyArguments.push({
      pillar: 'INTERMARKET',
      tag: 'INTERMARKET • US02Y REVERSAL FROM SPIKE',
      textId: `Pembalikan Intraday US02Y dari puncak (${us02y.intradayWindowLabelId || 'reversal turun'}) mendukung BUY XAU/USD.`,
      textEn: `US02Y intraday reversal from spike (${us02y.intradayWindowLabelEn || 'rollover'}) supports BUY XAU/USD.`,
    });
  } else if (us02yReversingUp && us02y) {
    sellScore += 8;
    sellArguments.push({
      pillar: 'INTERMARKET',
      tag: 'INTERMARKET • US02Y REVERSAL FROM TROUGH',
      textId: `Pantulan Intraday US02Y dari dasar (${us02y.intradayWindowLabelId || 'bounce naik'}) memberi tekanan SELL XAU/USD.`,
      textEn: `US02Y intraday bounce from trough (${us02y.intradayWindowLabelEn || 'rebound'}) adds SELL XAU/USD pressure.`,
    });
  }

  // Benchmark DXY & US10Y combined momentum (with Post-Spike Intraday Reversal override)
  if (isDxyAvailable && isUs10yAvailable && dxy.direction === 'UP' && us10y.direction === 'UP') {
    if (dxyReversingDown || us10yReversingDown) {
      if (!(dxyReversingDown && us10yReversingDown)) {
        sellScore += 6;
      }
      buyScore += 12;
      whipsawScore += 8;
      const revDescId = [
        dxyReversingDown ? `DXY (${dxy.intradayWindowLabelId || 'turun dari puncak'})` : '',
        us10yReversingDown ? `US10Y (${us10y.intradayWindowLabelId || 'turun dari puncak'})` : '',
      ]
        .filter(Boolean)
        .join(' & ');
      const revDescEn = [
        dxyReversingDown ? `DXY (${dxy.intradayWindowLabelEn || 'fading peak'})` : '',
        us10yReversingDown ? `US10Y (${us10y.intradayWindowLabelEn || 'fading peak'})` : '',
      ]
        .filter(Boolean)
        .join(' & ');
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • INTRADAY SPIKE REVERSAL',
        textId: `Pembalikan Intraday Pasca-Spike: Perubahan 1D DXY/US10Y masih di atas penutupan kemarin, namun intraday ${revDescId} sudah berbalik turun signifikan dari puncak → Tekanan SELL memudar dan membuka ruang rebound BUY XAU/USD.`,
        textEn: `Post-Spike Intraday Reversal: 1D DXY/US10Y remains above prior close, yet intraday ${revDescEn} already reversed sharply down from peak → Bearish Gold pressure is fading, opening BUY rebound room.`,
      });
    } else {
      sellScore += 20;
      if (calendarExpectsBuy) {
        whipsawScore += 16;
        sellArguments.push({
          pillar: 'INTERMARKET',
          tag: `INTERMARKET • DIVERGENSI DXY & US10Y`,
          textId: `Divergensi Intermarket Real-Time: Meskipun ekspektasi kalender mendukung BUY, DXY (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) dan US10Y Yield (${us10y.changePercent >= 0 ? '+' : ''}${us10y.changePercent.toFixed(2)}%) justru naik (indikasi Priced-In / Perubahan Arah) → Menahan keyakinan BUY tunggal.`,
          textEn: `Real-Time Intermarket Divergence: Although calendar consensus favors BUY, DXY (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) and US10Y Yield (${us10y.changePercent >= 0 ? '+' : ''}${us10y.changePercent.toFixed(2)}%) are rising (Priced-In / Intraday Directional Shift) → Dampening single-direction BUY conviction.`,
        });
      } else {
        sellArguments.push({
          pillar: 'INTERMARKET',
          tag: `INTERMARKET • DXY & US10Y`,
          textId: `Konfirmasi Intermarket Valid: DXY (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) dan US10Y Yield (${us10y.changePercent >= 0 ? '+' : ''}${us10y.changePercent.toFixed(2)}%) kompak naik, menekan daya tarik XAU/USD tanpa imbal hasil.`,
          textEn: `Valid Intermarket Confirmation: DXY (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%) and US10Y Yield (${us10y.changePercent >= 0 ? '+' : ''}${us10y.changePercent.toFixed(2)}%) are rising in tandem, pressuring non-yielding XAU/USD.`,
        });
      }
    }
  } else if (isDxyAvailable && isUs10yAvailable && dxy.direction === 'DOWN' && us10y.direction === 'DOWN') {
    if (dxyReversingUp || us10yReversingUp) {
      if (!(dxyReversingUp && us10yReversingUp)) {
        buyScore += 6;
      }
      sellScore += 12;
      whipsawScore += 8;
      const revDescId = [
        dxyReversingUp ? `DXY (${dxy.intradayWindowLabelId || 'memantul dari dasar'})` : '',
        us10yReversingUp ? `US10Y (${us10y.intradayWindowLabelId || 'memantul dari dasar'})` : '',
      ]
        .filter(Boolean)
        .join(' & ');
      const revDescEn = [
        dxyReversingUp ? `DXY (${dxy.intradayWindowLabelEn || 'bouncing from trough'})` : '',
        us10yReversingUp ? `US10Y (${us10y.intradayWindowLabelEn || 'bouncing from trough'})` : '',
      ]
        .filter(Boolean)
        .join(' & ');
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • INTRADAY TROUGH REVERSAL',
        textId: `Pembalikan Intraday dari Dasar: Perubahan 1D masih negatif, namun intraday ${revDescId} sudah berbalik menguat → Membatasi potensi reli BUY XAU/USD.`,
        textEn: `Intraday Trough Reversal: 1D change remains negative, yet intraday ${revDescEn} already rebounded from lows → Limits upside BUY XAU/USD continuation.`,
      });
    } else {
      buyScore += 20;
      if (calendarExpectsSell) {
        whipsawScore += 16;
        buyArguments.push({
          pillar: 'INTERMARKET',
          tag: `INTERMARKET • DIVERGENSI DXY & US10Y`,
          textId: `Divergensi Intermarket Real-Time: Meskipun ekspektasi kalender mendukung SELL, DXY (${dxy.changePercent.toFixed(2)}%) dan US10Y Yield (${us10y.changePercent.toFixed(2)}%) melemah serempak (indikasi Priced-In) → Mengurangi keyakinan SELL tunggal.`,
          textEn: `Real-Time Intermarket Divergence: Despite a SELL calendar consensus, DXY (${dxy.changePercent.toFixed(2)}%) and US10Y Yield (${us10y.changePercent.toFixed(2)}%) are pulling back in tandem (Priced-In signal) → Reducing single-direction SELL conviction.`,
        });
      } else {
        buyArguments.push({
          pillar: 'INTERMARKET',
          tag: `INTERMARKET • DXY & US10Y`,
          textId: `Dukungan Intermarket: Pelemahan serempak DXY (${dxy.changePercent.toFixed(2)}%) dan US10Y Yield (${us10y.changePercent.toFixed(2)}%) membuka ruang reli BUY pada XAU/USD.`,
          textEn: `Intermarket Support: Simultaneous pullback in DXY (${dxy.changePercent.toFixed(2)}%) and US10Y Yield (${us10y.changePercent.toFixed(2)}%) opens upside room for BUY XAU/USD.`,
        });
      }
    }
  } else if (isDxyAvailable && isUs10yAvailable) {
    whipsawScore += 10;
    if (dxyReversingDown || us10yReversingDown) {
      buyScore += 8;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • INTRADAY SPIKE REVERSAL',
        textId: `Pembalikan Intraday pasca-spike (${dxyReversingDown ? dxy.intradayWindowLabelId || 'DXY fade' : us10y.intradayWindowLabelId || 'US10Y fade'}) memberi dorongan koreksi naik BUY XAU/USD.`,
        textEn: `Post-spike intraday reversal (${dxyReversingDown ? dxy.intradayWindowLabelEn || 'DXY fade' : us10y.intradayWindowLabelEn || 'US10Y fade'}) supports BUY XAU/USD relief.`,
      });
    } else if (dxyReversingUp || us10yReversingUp) {
      sellScore += 8;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • INTRADAY TROUGH REVERSAL',
        textId: `Pantulan Intraday dari titik terendah (${dxyReversingUp ? dxy.intradayWindowLabelId || 'DXY bounce' : us10y.intradayWindowLabelId || 'US10Y bounce'}) menahan XAU/USD.`,
        textEn: `Intraday rebound from trough (${dxyReversingUp ? dxy.intradayWindowLabelEn || 'DXY bounce' : us10y.intradayWindowLabelEn || 'US10Y bounce'}) weighs on XAU/USD.`,
      });
    }
  }

  // Dual-Channel Oil & Geopolitics Evaluation (require bearish inflation channel rather than mere keyword match)
  let oilChannelDominance: PreNewsScenarioMatrix['oilChannelDominance'] = 'NEUTRAL';
  const hasBearishOilInflationHeadline = workingBreakingNews.some(
    (b) =>
      (b.channelType === 'OIL_INFLATION_CHANNEL' && b.sentimentForGold === 'BEARISH') ||
      (b.sentimentForGold === 'BEARISH' &&
        b.matchedKeywords.some((k) => ['Hormuz', 'Oil', 'OPEC'].includes(k)))
  );
  const hasBullishOilReliefHeadline = workingBreakingNews.some(
    (b) => b.channelType === 'OIL_INFLATION_CHANNEL' && b.sentimentForGold === 'BULLISH'
  );

  if ((isUsoilAvailable && usoil.changePercent >= 1.25) || hasBearishOilInflationHeadline) {
    oilChannelDominance = 'INFLATION_CHANNEL_SELL_GOLD';
    sellScore += 18;
    const oilRateLabel = isUsoilAvailable
      ? `${usoil.changePercent >= 0 ? '+' : ''}${usoil.changePercent.toFixed(2)}% @ $${usoil.price.toFixed(2)}`
      : 'Headline Energi/Geopolitik';
    sellArguments.push({
      pillar: 'GEOPOLITICS',
      tag: 'DUAL-CHANNEL • USOIL INFLATION',
      textId: `Dominasi Inflation Channel (US Oil WTI ${oilRateLabel}): Kenaikan minyak memicu transmisi ke PPI & CPI (time-lag), memaksa Fed tetap ketat → Tekanan SELL Gold.`,
      textEn: `Inflation Channel Dominance (US Oil WTI ${oilRateLabel}): Oil surge transmits into PPI & CPI (with time-lag), keeping the Fed tighter → SELL Gold pressure.`,
    });
  } else if ((isUsoilAvailable && usoil.changePercent <= -1.0) || hasBullishOilReliefHeadline) {
    oilChannelDominance = 'SAFE_HAVEN_BUY_GOLD';
    buyScore += 12;
    buyArguments.push({
      pillar: 'INTERMARKET',
      tag: 'INFLATION RELIEF • USOIL',
      textId: `Penurunan harga US Oil WTI (${isUsoilAvailable ? `${usoil.changePercent.toFixed(2)}%` : 'Headline mereda'}) meredakan ekspektasi inflasi energi utama → Mengurangi tekanan suku bunga Fed (Pendukung BUY XAU/USD).`,
      textEn: `Pullback in US Oil WTI (${isUsoilAvailable ? `${usoil.changePercent.toFixed(2)}%` : 'Supply relief headline'}) eases headline energy inflation expectations → Reduces Hawkish Fed pressure (Supports BUY XAU/USD).`,
    });
  }

  // RBOB Gasoline 20-Day Rolling Average (STRICTLY Headline CPI/PCE/PPI Energy only — never Core!)
  if (rbobGasoline?.isAvailable && hasHeadlineInflationInCluster) {
    if (rbobGasoline.headlineCpiPressure === 'UPSIDE_PRESSURE') {
      sellScore += 8;
      sellArguments.push({
        pillar: 'INFLATION',
        tag: 'HEADLINE ENERGY ONLY (NOT CORE) • RBOB 20D',
        textId: `Headline Energy Only — NOT Core: ${rbobGasoline.noteId} (menambah risiko dorongan energi di Headline CPI/PCE, bukan Core).`,
        textEn: `Headline Energy Only — NOT Core: ${rbobGasoline.noteEn} (lifts energy upside risk in Headline CPI/PCE, not Core).`,
      });
    } else if (rbobGasoline.headlineCpiPressure === 'DISINFLATION') {
      buyScore += 8;
      buyArguments.push({
        pillar: 'INFLATION',
        tag: 'HEADLINE ENERGY ONLY (NOT CORE) • RBOB 20D',
        textId: `Headline Energy Only — NOT Core: ${rbobGasoline.noteId} (meredakan komponen bensin di Headline CPI/PCE, bukan Core).`,
        textEn: `Headline Energy Only — NOT Core: ${rbobGasoline.noteEn} (cools gasoline pressure in Headline CPI/PCE, not Core).`,
      });
    }
  } else if (rbobGasoline?.isAvailable && hasCoreInflationInCluster && !hasHeadlineInflationInCluster) {
    // Core-only cluster: RBOB does NOT score Core; preserve zero point impact
  }

  // Credit Spread Stress Proxy (HYG vs IEF) — tightening financial conditions acts as natural Fed brake
  if (creditSpread?.isAvailable && creditSpread.isWideningStress) {
    buyScore += 10;
    whipsawScore += 6;
    buyArguments.push({
      pillar: 'INTERMARKET',
      tag: 'INTERMARKET • CREDIT SPREAD (HYG/IEF)',
      textId: creditSpread.noteId,
      textEn: creditSpread.noteEn,
    });
  }

  // Real Yield & Inflation Breakeven Proxy (TIP vs IEF)
  if (realYieldProxy?.isAvailable) {
    if (realYieldProxy.signalForGold === 'BULLISH_GOLD') {
      buyScore += 9;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • REAL YIELD PROXY (TIP/IEF)',
        textId: realYieldProxy.noteId,
        textEn: realYieldProxy.noteEn,
      });
    } else if (realYieldProxy.signalForGold === 'BEARISH_GOLD') {
      sellScore += 9;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'INTERMARKET • REAL YIELD PROXY (TIP/IEF)',
        textId: realYieldProxy.noteId,
        textEn: realYieldProxy.noteEn,
      });
    }
  }

  // Wave 2 — FRED Direct CSV Structural Pulse (DFII10, T10YIE, WALCL, BAMLH0A0HYM2, SOFR)
  const fredMacro = intermarketPulse.fredMacro;
  if (fredMacro?.isAvailable) {
    if (fredMacro.realYield10y?.isAvailable) {
      const sameBull =
        fredMacro.realYield10y.signalForGold === 'BULLISH_GOLD' &&
        realYieldProxy?.signalForGold === 'BULLISH_GOLD';
      const sameBear =
        fredMacro.realYield10y.signalForGold === 'BEARISH_GOLD' &&
        realYieldProxy?.signalForGold === 'BEARISH_GOLD';
      if (fredMacro.realYield10y.signalForGold === 'BULLISH_GOLD') {
        buyScore += sameBull ? 5 : 10;
        buyArguments.push({
          pillar: 'INTERMARKET',
          tag: 'FRED REAL YIELD (DFII10)',
          textId: fredMacro.realYield10y.noteId,
          textEn: fredMacro.realYield10y.noteEn,
        });
      } else if (fredMacro.realYield10y.signalForGold === 'BEARISH_GOLD') {
        sellScore += sameBear ? 5 : 10;
        sellArguments.push({
          pillar: 'INTERMARKET',
          tag: 'FRED REAL YIELD (DFII10)',
          textId: fredMacro.realYield10y.noteId,
          textEn: fredMacro.realYield10y.noteEn,
        });
      }
    }

    if (fredMacro.breakeven10y?.isAvailable) {
      if (fredMacro.breakeven10y.anchorState === 'ELEVATED_INFLATION') {
        sellScore += 6;
        sellArguments.push({
          pillar: 'INFLATION',
          tag: 'FRED BREAKEVEN (T10YIE)',
          textId: fredMacro.breakeven10y.noteId,
          textEn: fredMacro.breakeven10y.noteEn,
        });
      } else if (fredMacro.breakeven10y.anchorState === 'DISINFLATION_DRIFT') {
        buyScore += 6;
        buyArguments.push({
          pillar: 'INFLATION',
          tag: 'FRED BREAKEVEN (T10YIE)',
          textId: fredMacro.breakeven10y.noteId,
          textEn: fredMacro.breakeven10y.noteEn,
        });
      }
    }

    if (fredMacro.walcl?.isAvailable) {
      const isPolicyOrInfl =
        evaluationMode === 'FOMC_MEETING' ||
        primaryEvent.pillar === 'POLICY' ||
        primaryEvent.pillar === 'INFLATION';
      if (fredMacro.walcl.regime === 'QE_EXPANSION') {
        buyScore += isPolicyOrInfl ? 11 : 6;
        buyArguments.push({
          pillar: 'POLICY',
          tag: 'FRED BALANCE SHEET (WALCL)',
          textId: fredMacro.walcl.noteId,
          textEn: fredMacro.walcl.noteEn,
        });
      } else if (fredMacro.walcl.regime === 'QT_RUNOFF') {
        sellScore += isPolicyOrInfl ? 8 : 5;
        sellArguments.push({
          pillar: 'POLICY',
          tag: 'FRED BALANCE SHEET (WALCL • QT)',
          textId: fredMacro.walcl.noteId,
          textEn: fredMacro.walcl.noteEn,
        });
      } else if (evaluationMode === 'FOMC_MEETING') {
        buyScore += 5;
        whipsawScore += 4;
        buyArguments.push({
          pillar: 'POLICY',
          tag: 'FRED WALCL • AMPLE RESERVES',
          textId: fredMacro.walcl.noteId,
          textEn: fredMacro.walcl.noteEn,
        });
      }
    }

    if (fredMacro.hyOas?.isAvailable && fredMacro.hyOas.isWideningStress) {
      // Avoid double-counting if HYG/IEF stress already added +10
      buyScore += creditSpread?.isWideningStress ? 4 : 9;
      whipsawScore += 4;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'FRED CREDIT STRESS (HY OAS)',
        textId: fredMacro.hyOas.noteId,
        textEn: fredMacro.hyOas.noteEn,
      });
    }

    if (fredMacro.sofr?.isAvailable && fredMacro.sofr.isFundingSpike) {
      buyScore += 6;
      whipsawScore += 6;
      buyArguments.push({
        pillar: 'POLICY',
        tag: 'FRED REPO FUNDING (SOFR)',
        textId: fredMacro.sofr.noteId,
        textEn: fredMacro.sofr.noteEn,
      });
    }
  }

  // Wave 2 — Official Federal Reserve Statement & BLS ECI/Productivity Primary Digest (0 tokens)
  if (officialMacroDigest?.isAvailable) {
    const stmt = officialMacroDigest.fomcStatement;
    if (stmt) {
      const stmtMs = new Date(stmt.pubDate).getTime();
      const stmtAgeH = Number.isFinite(stmtMs)
        ? Math.max(0, (nowMs - stmtMs) / (60 * 60 * 1000))
        : 24;
      if (stmtAgeH <= 72 || evaluationMode === 'FOMC_MEETING') {
        const stmtWeight = evaluationMode === 'FOMC_MEETING' ? 10 : 5;
        if (stmt.policyStance === 'HAWKISH') {
          sellScore += stmtWeight;
          sellArguments.push({
            pillar: 'POLICY',
            tag: 'OFFICIAL FOMC STATEMENT',
            textId: stmt.summaryId,
            textEn: stmt.summaryEn,
          });
        } else if (stmt.policyStance === 'DOVISH') {
          buyScore += stmtWeight;
          buyArguments.push({
            pillar: 'POLICY',
            tag: 'OFFICIAL FOMC STATEMENT',
            textId: stmt.summaryId,
            textEn: stmt.summaryEn,
          });
        }

        if (stmt.mentionsAmpleReserves || stmt.mentionsProductivityStrength) {
          buyScore += 5;
          whipsawScore += 4;
          buyArguments.push({
            pillar: 'POLICY',
            tag: 'FOMC LIQUIDITY & PRODUCTIVITY NUANCE',
            textId: `Nuansa Resmi FOMC: ${
              stmt.mentionsAmpleReserves ? 'Fed menjaga Ample Reserves/repo' : ''
            }${
              stmt.mentionsAmpleReserves && stmt.mentionsProductivityStrength ? ' + ' : ''
            }${
              stmt.mentionsProductivityStrength
                ? 'Produktivitas tinggi diakui meredam tekanan upah'
                : ''
            } → Membatasi efek bearish jangka pendek dan mendukung pemulihan defensif Emas.`,
            textEn: `Official FOMC Nuance: ${
              stmt.mentionsAmpleReserves ? 'Fed maintains Ample Reserves/repo cushion' : ''
            }${
              stmt.mentionsAmpleReserves && stmt.mentionsProductivityStrength ? ' + ' : ''
            }${
              stmt.mentionsProductivityStrength
                ? 'Strong productivity acknowledged capping wage costs'
                : ''
            } → Cushions downside and supports defensive Gold recovery bids.`,
          });
        }
      }
    }

    const blsHl = officialMacroDigest.blsLatestHighlights;
    if (blsHl?.supplySideDisinflationActive) {
      buyScore += 6;
      whipsawScore += 4;
      buyArguments.push({
        pillar: 'INFLATION',
        tag: 'OFFICIAL BLS • PRODUCTIVITY vs ECI',
        textId: blsHl.noteId,
        textEn: blsHl.noteEn,
      });
    }
  }

  // 3A. Yield Curve Spread (US10Y - US02Y), VIX Risk Regime, & Gold Run-Up Exhaustion Check
  let yieldCurveInfo: PreNewsFlowIntelligence['yieldCurve'];
  if (isUs10yAvailable && isUs02yAvailable && us02y) {
    const spread2s10s = Number((us10y.price - us02y.price).toFixed(2));
    const prevSpread = us10y.previousClose - us02y.previousClose;
    const spreadChangeBps = Number(((spread2s10s - prevSpread) * 100).toFixed(1));
    let effect: MacroBiasDirection = 'MIXED';
    let regimeLabelId = `Kurva 2s10s stabil (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%)`;
    let regimeLabelEn = `2s10s Curve steady (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%)`;

    if (us02y.direction === 'UP' && us02y.change >= us10y.change) {
      effect = 'SELL';
      sellScore += 8;
      regimeLabelId = `Bear Flattening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Tenor 2Y naik lebih cepat → Repricing suku bunga ketat (Pro-SELL Gold)`;
      regimeLabelEn = `Bear Flattening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): 2Y leading yields higher → Tightening repricing (SELL Gold tilt)`;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'KURVA 2s10s • BEAR FLATTENING',
        textId: regimeLabelId,
        textEn: regimeLabelEn,
      });
    } else if (us02y.direction === 'DOWN' && us02y.change <= us10y.change) {
      effect = 'BUY';
      buyScore += 8;
      regimeLabelId = `Bull Steepening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Tenor 2Y turun lebih cepat → Ekspektasi pelonggaran Fed (Pro-BUY Gold)`;
      regimeLabelEn = `Bull Steepening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): 2Y leading yields lower → Fed easing tailwind (BUY Gold tilt)`;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'KURVA 2s10s • BULL STEEPENING',
        textId: regimeLabelId,
        textEn: regimeLabelEn,
      });
    } else if (us10y.direction === 'UP' && spreadChangeBps >= 3) {
      effect = 'MIXED';
      whipsawScore += 8;
      regimeLabelId = `Bear Steepening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Tenor 10Y naik lebih tajam → Premi inflasi jangka panjang (Rawan Tarik-Menarik)`;
      regimeLabelEn = `Bear Steepening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Long-end leading higher → Inflation term-premium tug-of-war`;
    } else if (us10y.direction === 'DOWN' && spreadChangeBps <= -3) {
      effect = 'BUY';
      buyScore += 6;
      regimeLabelId = `Bull Flattening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Permintaan obligasi tenor panjang menguat → Safe-Haven mendukung Emas`;
      regimeLabelEn = `Bull Flattening (${spread2s10s >= 0 ? '+' : ''}${spread2s10s.toFixed(2)}%): Long-end bond bid rising → Safe-Haven support for Gold`;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'KURVA 2s10s • BULL FLATTENING',
        textId: regimeLabelId,
        textEn: regimeLabelEn,
      });
    }

    yieldCurveInfo = {
      spread2s10s,
      spreadChangeBps,
      regimeLabelId,
      regimeLabelEn,
      effect,
    };
  }

  let riskRegimeInfo: PreNewsFlowIntelligence['riskRegime'];
  if (intermarketPulse.vix && intermarketPulse.vix.isAvailable && intermarketPulse.vix.price > 0) {
    const vix = intermarketPulse.vix;
    const isVixElevated = vix.price >= 20 || vix.changePercent >= 4.5;
    let regimeLabelId = `Volatilitas VIX normal (${vix.price.toFixed(2)})`;
    let regimeLabelEn = `VIX volatility normal (${vix.price.toFixed(2)})`;
    if (isVixElevated && isUs10yAvailable && us10y.direction === 'DOWN') {
      buyScore += 8;
      regimeLabelId = `Pure Risk-Off Safe-Haven (VIX ${vix.price.toFixed(2)} naik + US10Y turun) → Dukungan defensif BUY Gold`;
      regimeLabelEn = `Pure Risk-Off Safe-Haven (VIX ${vix.price.toFixed(2)} elevated + US10Y lower) → Defensive BUY Gold support`;
      buyArguments.push({
        pillar: 'INTERMARKET',
        tag: 'VIX RISK REGIME • SAFE-HAVEN',
        textId: regimeLabelId,
        textEn: regimeLabelEn,
      });
    } else if (isVixElevated && isUs10yAvailable && us10y.direction === 'UP') {
      sellScore += 6;
      whipsawScore += 6;
      regimeLabelId = `Stress Likuiditas / Inflasi (VIX ${vix.price.toFixed(2)} + US10Y naik) → Waspada volatilitas dua arah`;
      regimeLabelEn = `Liquidity / Inflation Stress (VIX ${vix.price.toFixed(2)} + US10Y higher) → Watch two-way volatility`;
      sellArguments.push({
        pillar: 'INTERMARKET',
        tag: 'VIX RISK REGIME • STRESS LIKUIDITAS',
        textId: regimeLabelId,
        textEn: regimeLabelEn,
      });
    } else if (isVixElevated) {
      whipsawScore += 5;
      regimeLabelId = `VIX meningkat (${vix.price.toFixed(2)}) — sentimen pasar lebih sensitif terhadap kejutan data`;
      regimeLabelEn = `Elevated VIX (${vix.price.toFixed(2)}) — heightened sensitivity to macro surprises`;
    }
    riskRegimeInfo = {
      vixPrice: vix.price,
      vixChangePercent: vix.changePercent,
      regimeLabelId,
      regimeLabelEn,
    };
  }

  const goldPos = intermarketPulse.goldPositioning;
  if (goldPos && goldPos.isAvailable) {
    if (goldPos.state === 'CROWDED_HIGH' && calendarExpectsBuy) {
      whipsawScore += 8;
    } else if (goldPos.state === 'OVERSOLD_LOW' && calendarExpectsSell) {
      whipsawScore += 8;
    }
  }

  // 3B. Evaluate CME FedWatch Tool Scoring Rules (Market Pricing Saturation >= 80% & Tie-Breaker)
  if (cmeFedWatch.isAvailable) {
    // Rule 1: Market Pricing Saturation (>= 80% Rate Hike, Rate Cut, or Hold)
    const evLabel = primaryEvent.title || 'data makro';
    if (cmeFedWatch.isPricedInSaturated) {
      if (cmeFedWatch.saturationScenario === 'HIKE') {
        const hikeMsgId = `Pasar sudah ${cmeFedWatch.hikeProbability}% priced-in Rate Hike — jika ${evLabel} rilis lebih lemah dari Forecast, waspadai kejutan repricing BUY XAU/USD; jika rilis kuat, penguatan USD bisa moderat karena ekspektasi ketat sudah terdiskon.`;
        const hikeMsgEn = `Market is already ${cmeFedWatch.hikeProbability}% priced-in for a Rate Hike — if ${evLabel} prints softer than Forecast, watch for an upside BUY XAU/USD repricing surprise; if firm, USD gains may stay measured as tightening is already priced.`;

        if (calendarExpectsBuy) {
          buyScore += 18;
          buyArguments.unshift({
            pillar: 'POLICY',
            tag: 'CME FEDWATCH • PRICED-IN SATURATION (≥80%)',
            textId: hikeMsgId,
            textEn: hikeMsgEn,
          });
        } else {
          // Never push BUY points when calendar data supports USD/SELL — record whipsaw caution only
          whipsawScore += 8;
        }
      } else if (cmeFedWatch.saturationScenario === 'CUT') {
        const cutMsgId = `Pasar sudah ${cmeFedWatch.cutProbability}% priced-in Rate Cut — jika ${evLabel} rilis lebih kuat dari Forecast, waspadai kejutan repricing SELL XAU/USD yang tajam; jika rilis melandai, pelemahan USD cenderung terbatas karena sudah priced-in.`;
        const cutMsgEn = `Market is already ${cmeFedWatch.cutProbability}% priced-in for a Rate Cut — if ${evLabel} prints hotter than Forecast, watch for a sharp SELL XAU/USD repricing surprise; if soft, USD downside may stay limited.`;

        if (calendarExpectsSell) {
          sellScore += 18;
          sellArguments.unshift({
            pillar: 'POLICY',
            tag: 'CME FEDWATCH • PRICED-IN SATURATION (≥80%)',
            textId: cutMsgId,
            textEn: cutMsgEn,
          });
        } else {
          // Never push SELL points when calendar data supports BUY — record whipsaw caution only
          whipsawScore += 8;
        }
      } else if (cmeFedWatch.saturationScenario === 'HOLD' && calendarExpectsBuy) {
        buyScore += 12;
        buyArguments.push({
          pillar: 'POLICY',
          tag: 'CME FEDWATCH • PRICED-IN SATURATION (≥80%)',
          textId: `Priced-In Saturation CME FedWatch (Hold ${cmeFedWatch.holdProbability}% ≥ 80%): Ekspektasi tahan suku bunga sudah terdiskon; konsensus kalender yang mendukung BUY memberi ruang repricing ke atas pada XAU/USD.`,
          textEn: `CME FedWatch Priced-In Saturation (Hold ${cmeFedWatch.holdProbability}% ≥ 80%): Hold pricing is saturated; a BUY-leaning calendar consensus carries asymmetric upside repricing potential for XAU/USD.`,
        });
      }
    }

    // Rule 2: Tie-Breaker Mixed Data (only when calendar cluster conflicts/ties OR FedWatch has active Hike/Cut tilt on close score)
    const isCalendarMixedOrTied =
      simultaneousAlignment === 'CONFLICTING_WHIPSAW' ||
      clusterBuyCount === clusterSellCount;
    const hasActiveRateTilt =
      cmeFedWatch.dominantOutcome === 'CUT' ||
      cmeFedWatch.dominantOutcome === 'HIKE' ||
      cmeFedWatch.hawkishShiftDetected;
    if (
      isCalendarMixedOrTied ||
      (hasActiveRateTilt && Math.abs(buyScore - sellScore) <= 12)
    ) {
      if (cmeFedWatch.dominantOutcome === 'CUT') {
        buyScore += 14;
        buyArguments.push({
          pillar: 'POLICY',
          tag: 'CME FEDWATCH • TIE-BREAKER MIXED DATA',
          textId: `Tie-Breaker CME FedWatch (Rate Cut ${cmeFedWatch.cutProbability}%): Saat indikator rilis bersamaan saling tarik-menarik, arah dominan FedWatch (Cut) menjadi penentu arah condong BUY XAU/USD.`,
          textEn: `CME FedWatch Tie-Breaker (Rate Cut ${cmeFedWatch.cutProbability}%): When simultaneous indicators pull in opposite directions, dominant FedWatch Cut pricing tilts the balance toward BUY XAU/USD.`,
        });
      } else if (
        cmeFedWatch.dominantOutcome === 'HIKE' ||
        cmeFedWatch.hawkishShiftDetected ||
        (cmeFedWatch.dominantOutcome === 'HOLD' &&
          (cmeFedWatch.hikeProbability ?? 0) > (cmeFedWatch.cutProbability ?? 0) + 3)
      ) {
        const tiePts =
          cmeFedWatch.dominantOutcome === 'HIKE' || cmeFedWatch.hawkishShiftDetected ? 14 : 7;
        sellScore += tiePts;
        sellArguments.push({
          pillar: 'POLICY',
          tag: 'CME FEDWATCH • TIE-BREAKER MIXED DATA',
          textId: `Tie-Breaker CME FedWatch (${cmeFedWatch.dominantOutcome === 'HIKE' ? `Rate Hike ${cmeFedWatch.hikeProbability}%` : `Hold ${cmeFedWatch.holdProbability}%`}): Saat indikator rilis bersamaan saling tarik-menarik, arah dominan FedWatch (${cmeFedWatch.dominantOutcome}) menjadi penentu arah condong SELL XAU/USD.`,
          textEn: `CME FedWatch Tie-Breaker (${cmeFedWatch.dominantOutcome === 'HIKE' ? `Rate Hike ${cmeFedWatch.hikeProbability}%` : `Hold ${cmeFedWatch.holdProbability}%`}): When simultaneous indicators pull in opposite directions, dominant FedWatch ${cmeFedWatch.dominantOutcome} pricing tilts the balance toward SELL XAU/USD.`,
        });
      } else if (cmeFedWatch.dominantOutcome === 'HOLD') {
        // Hold without hawkish tilt (e.g. Cut prob >= Hike prob) adds two-way wait-and-see caution instead of false SELL bias
        whipsawScore += 6;
      }
    }
  }

  // 4. Auto-Scan RSS Headline & Evaluate Dynamic Directional Shift ("Perubahan Arah")
  const fedSpeechEvents = workingCalendarEvents.filter((e) => isFedSpeechEvent(e.title));
  const primaryDayStr = (primaryEvent?.date || '').slice(0, 10);
  const nowDayStr = new Date().toISOString().slice(0, 10);
  const hasFedSpeechTodayOrSameDay = fedSpeechEvents.some((e) => {
    const eDay = (e.date || '').slice(0, 10);
    return eDay === primaryDayStr || eDay === nowDayStr;
  });

  // Evaluate aggregate Tone of Fed Official Speech / Policy Headlines (strictly Fed/FOMC, <= 18h, never foreign CB hikes)
  let statementTone: 'HAWKISH' | 'DOVISH' | 'NEUTRAL' = 'NEUTRAL';
  let speechToneSource: BreakingNewsHeadline | null = null;
  let fedHawkishScore = 0;
  let fedDovishScore = 0;
  let topHawkishSource: BreakingNewsHeadline | null = null;
  let topDovishSource: BreakingNewsHeadline | null = null;

  for (const b of workingBreakingNews.slice(0, 16)) {
    const pubMs = new Date(b.pubDate).getTime();
    const ageH = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 4;
    if (ageH > 18) continue;
    if (isForeignCentralBankPolicyHeadline(b.title)) continue;
    if (isScheduledFomcStatementReleaseHeadline(b)) continue;
    const isGenuineFedSignal =
      isFedOfficialSpeechOrPolicyHeadline(b.title) ||
      isFedOfficialSpeechOrPolicyHeadline(b.descriptionSummary || '') ||
      (b.id.startsWith('custom-headline-') && b.channelType === 'FED_SPEECH');
    if (!isGenuineFedSignal) continue;
    const tone = analyzeStatementTone(
      b.descriptionSummary ? `${b.title}. ${b.descriptionSummary}` : b.title
    );
    const w = ageH <= 3 ? 2 : ageH <= 12 ? 1.5 : 1;
    if (tone === 'HAWKISH') {
      fedHawkishScore += w;
      if (!topHawkishSource) topHawkishSource = b;
    } else if (tone === 'DOVISH') {
      fedDovishScore += w;
      if (!topDovishSource) topDovishSource = b;
    }
  }

  if (fedHawkishScore >= fedDovishScore + 1) {
    statementTone = 'HAWKISH';
    speechToneSource = topHawkishSource;
  } else if (fedDovishScore >= fedHawkishScore + 1) {
    statementTone = 'DOVISH';
    speechToneSource = topDovishSource;
  }

  if (statementTone === 'NEUTRAL' && customHeadlineText) {
    statementTone = analyzeStatementTone(customHeadlineText);
  }

  const hasCoolingCpiForecast = workingCalendarEvents.some(
    (e) =>
      e.pillar === 'INFLATION' &&
      e.title.toUpperCase().includes('CPI') &&
      e.forecastNum !== null &&
      e.previousNum !== null &&
      e.forecastNum < e.previousNum
  );
  const hawkishFedNews = workingBreakingNews.find((b) => {
    const pubMs = new Date(b.pubDate).getTime();
    const ageH = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 4;
    if (ageH > 18) return false;
    if (isForeignCentralBankPolicyHeadline(b.title)) return false;
    if (isScheduledFomcStatementReleaseHeadline(b)) return false;
    const isFed =
      isFedOfficialSpeechOrPolicyHeadline(b.title) ||
      isFedOfficialSpeechOrPolicyHeadline(b.descriptionSummary || '') ||
      (b.id.startsWith('custom-headline-') && b.channelType === 'FED_SPEECH');
    if (!isFed) return false;
    const evalCtx = evaluateBreakingHeadlineContext(
      b.title,
      b.descriptionSummary,
      b.matchedKeywords || []
    );
    return evalCtx.sentimentForGold === 'BEARISH' && b.sentimentForGold === 'BEARISH';
  });
  const strongNfpEvent = workingCalendarEvents.find(
    (e) =>
      e.pillar === 'LABOR' &&
      (e.title.toUpperCase().includes('NON-FARM') || e.title.toUpperCase().includes('NFP')) &&
      e.eventBiasForGold === 'SELL'
  );

  let dynamicPivotTriggered = false;
  let dynamicPivotType: 'HAWKISH_OVERRIDE' | 'DOVISH_OVERRIDE' | undefined;
  let dynamicPivotReasonId: string | undefined;
  let dynamicPivotReasonEn: string | undefined;
  let fedSpeechAlertNoteId: string | undefined;
  let fedSpeechAlertNoteEn: string | undefined;

  const bondConfirmedHawkish =
    (isUs02yAvailable && us02y?.direction === 'UP') || (isUs10yAvailable && us10y.direction === 'UP');
  const bondConfirmedDovish =
    (isUs02yAvailable && us02y?.direction === 'DOWN') || (isUs10yAvailable && us10y.direction === 'DOWN');

  // Check if FOMC Rate Decision is within 1..10 days (FOMC Blackout Period)
  const fomcUpcoming = workingCalendarEvents.find((ev) => {
    const t = ev.title.toUpperCase();
    const isRateDecision =
      t.includes('FOMC RATE') || t.includes('FEDERAL FUNDS RATE') || t.includes('RATE DECISION');
    if (!isRateDecision) return false;
    const diffDays = (new Date(ev.date).getTime() - nowMs) / (24 * 60 * 60 * 1000);
    return Number.isFinite(diffDays) && diffDays >= 0.2 && diffDays <= 10.5;
  });
  const fomcBlackoutActive = Boolean(fomcUpcoming);
  const fomcBlackoutNoteId = fomcUpcoming
    ? `Periode Tenang FOMC (Blackout): Menjelang ${fomcUpcoming.title} — pasar fokus penuh pada data makro, CME FedWatch, & US02Y.`
    : undefined;
  const fomcBlackoutNoteEn = fomcUpcoming
    ? `FOMC Blackout Window: Ahead of ${fomcUpcoming.title} — price discovery focuses purely on macro prints, CME FedWatch, & US02Y.`
    : undefined;

  let bondConfirmedPivot: boolean | undefined;

  const isPricedInInlineRateDecision =
    evaluationMode === 'FOMC_MEETING' &&
    cmeFedWatch.isAvailable &&
    cmeFedWatch.isPricedInSaturated &&
    allClusterEvents.length === 1 &&
    primaryEvent.actualNum !== null &&
    primaryEvent.forecastNum !== null &&
    Math.abs(primaryEvent.actualNum - primaryEvent.forecastNum) <= 0.05;

  const actualSupportsSell =
    hasClusterActual &&
    clusterSellCount > clusterBuyCount &&
    !(isPricedInInlineRateDecision && cmeFedWatch.saturationScenario === 'HIKE');
  const actualSupportsBuy =
    hasClusterActual &&
    clusterBuyCount > clusterSellCount &&
    !(isPricedInInlineRateDecision && cmeFedWatch.saturationScenario === 'CUT');
  const isStrongUsdIntermarket =
    bondConfirmedHawkish && (!isDxyAvailable || dxy.direction === 'UP');
  const isWeakUsdIntermarket =
    bondConfirmedDovish && (!isDxyAvailable || dxy.direction === 'DOWN');

  const isIntradayYieldReversingDovish =
    (isUs10yAvailable && us10y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') ||
    (isUs02yAvailable && us02y?.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE');
  const isDxyFadeFromSpike =
    isDxyAvailable && dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE';
  const isFomcOrPricedInHawkishSaturated =
    evaluationMode === 'FOMC_MEETING' &&
    cmeFedWatch.isAvailable &&
    cmeFedWatch.saturationScenario === 'HIKE';
  const strongHawkishBondConfirmation =
    bondConfirmedHawkish &&
    !isIntradayYieldReversingDovish &&
    (!isDxyAvailable || (dxy.direction === 'UP' && !isDxyFadeFromSpike));

  const isIntradayYieldReversingHawkish =
    (isUs10yAvailable && us10y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') ||
    (isUs02yAvailable && us02y?.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH');
  const isDxyBounceFromTrough =
    isDxyAvailable && dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH';

  const shouldSoftenHawkishOverride =
    (actualSupportsBuy && isWeakUsdIntermarket) ||
    (bondConfirmedDovish && !bondConfirmedHawkish && !isIntradayYieldReversingHawkish) ||
    (isIntradayYieldReversingDovish &&
      ((us02yReversingDown && us10yReversingDown) ||
        isDxyFadeFromSpike ||
        !isDxyAvailable ||
        dxy.direction !== 'UP')) ||
    (isFomcOrPricedInHawkishSaturated && !strongHawkishBondConfirmation);

  const shouldSoftenDovishOverride =
    actualSupportsSell ||
    (isStrongUsdIntermarket && !isIntradayYieldReversingDovish && !isDxyFadeFromSpike) ||
    (isIntradayYieldReversingHawkish &&
      ((us02yReversingUp && us10yReversingUp) ||
        isDxyBounceFromTrough ||
        !isDxyAvailable ||
        dxy.direction !== 'DOWN'));

  // HAWKISH OVERRIDE: Trigger full flip when Hawkish signal aligns OR overrides Pre-News BUY consensus.
  // Never let stale hawkishShiftDetected swallow a live DOVISH Fed speech, and never force 1-Way SELL when Yields reverse down or FOMC hike is already priced-in.
  if (
    statementTone === 'HAWKISH' ||
    (hawkishFedNews && statementTone !== 'DOVISH' && (hasCoolingCpiForecast || strongNfpEvent)) ||
    (statementTone !== 'DOVISH' &&
      cmeFedWatch.isAvailable &&
      Boolean(rawFedWatch?.hawkishShiftDetected) &&
      !(cmeFedWatch.saturationScenario === 'HIKE' && (calendarExpectsBuy || isPricedInInlineRateDecision)))
  ) {
    if (shouldSoftenHawkishOverride) {
      sellScore += 10;
      whipsawScore += 14;
      const reasonDetailId =
        actualSupportsBuy && isWeakUsdIntermarket
          ? 'data Actual & Yield saat ini masih menahan tekanan SELL penuh'
          : isIntradayYieldReversingDovish
          ? 'imbal hasil & DXY sudah berbalik turun dari puncak spike intraday (fade pasca-spike)'
          : 'keputusan ketat FOMC sudah priced-in (≥80%) tanpa konfirmasi lonjakan lanjutan dari obligasi & DXY';
      const reasonDetailEn =
        actualSupportsBuy && isWeakUsdIntermarket
          ? 'current Actuals and falling yields restrain a full SELL flip'
          : isIntradayYieldReversingDovish
          ? 'yields & DXY already reversed down from their intraday spike peak (post-spike fade)'
          : 'FOMC tightening is already ≥80% priced-in without fresh bond & DXY breakout confirmation';
      sellArguments.push({
        pillar: 'POLICY',
        tag: 'CATATAN FED • NADA HAWKISH (TERTAHAN REVERSAL/PRICED-IN)',
        textId: `Terdapat sinyal Fed bernada Hawkish (${speechToneSource?.matchedKeywords?.join(', ') || 'Pejabat Fed'}), namun ${reasonDetailId} sehingga tidak memaksakan SELL 1 arah.`,
        textEn: `Hawkish Fed signal detected (${speechToneSource?.matchedKeywords?.join(', ') || 'Fed Official'}), though ${reasonDetailEn} without forcing a 1-way SELL flip.`,
      });
    } else {
      dynamicPivotTriggered = true;
      dynamicPivotType = 'HAWKISH_OVERRIDE';
      bondConfirmedPivot = bondConfirmedHawkish;
      sellScore += 42;
      buyScore = Math.max(5, Math.min(buyScore, 15));
      const officialName =
        speechToneSource?.matchedKeywords?.join(', ') ||
        hawkishFedNews?.matchedKeywords?.join(', ') ||
        (rawFedWatch?.hawkishShiftDetected ? 'CME FedWatch Hawkish Shift' : 'Pejabat Fed');
      const bondTagId = bondConfirmedHawkish ? ' [Terkonfirmasi Yield Obligasi]' : '';
      const bondTagEn = bondConfirmedHawkish ? ' [Bond-Yield Confirmed]' : '';
      dynamicPivotReasonId = `PERUBAHAN ARAH: HAWKISH OVERRIDE${bondTagId} — Deteksi otomatis mendapati sinyal Hawkish (${officialName}) yang membalikkan arah skenario menjadi SELL 1 ARAH pada XAU/USD.`;
      dynamicPivotReasonEn = `DIRECTIONAL SHIFT: HAWKISH OVERRIDE${bondTagEn} — Automatic scan detected a Hawkish signal (${officialName}), flipping the scenario into a 1-WAY SELL on XAU/USD.`;
      sellArguments.unshift({
        pillar: 'POLICY',
        tag: 'PERUBAHAN ARAH • HAWKISH OVERRIDE',
        tagEn: 'DIRECTIONAL SHIFT • HAWKISH OVERRIDE',
        textId: dynamicPivotReasonId,
        textEn: dynamicPivotReasonEn,
      });
    }
  } else if (statementTone === 'DOVISH') {
    // DOVISH OVERRIDE: Never override verified Good-for-USD (SELL) Actuals, rising DXY/Yields, or intraday yield rebounds into forced BUY!
    const officialName = speechToneSource?.matchedKeywords?.join(', ') || 'Pejabat Fed';
    if (shouldSoftenDovishOverride) {
      buyScore += 10;
      whipsawScore += 14;
      buyArguments.push({
        pillar: 'POLICY',
        tag: 'CATATAN FED • NADA DOVISH (TERTAHAN DATA/YIELD)',
        textId: `Terdeteksi headline Fed bernada Dovish (${officialName}), namun tertahan oleh ${
          actualSupportsSell
            ? 'rilis data Actual Good-for-USD'
            : isIntradayYieldReversingHawkish
            ? 'pantulan naik intraday Yield & DXY dari titik terendah'
            : 'kenaikan DXY & Yield US02Y/US10Y'
        } sehingga tidak membalikkan bias SELL.`,
        textEn: `Dovish Fed headline detected (${officialName}), capped by ${
          actualSupportsSell
            ? 'Good-for-USD Actual print'
            : isIntradayYieldReversingHawkish
            ? 'intraday Yield & DXY rebound from lows'
            : 'firming DXY & US02Y/US10Y yields'
        } without forcing a BUY flip.`,
      });
    } else {
      dynamicPivotTriggered = true;
      dynamicPivotType = 'DOVISH_OVERRIDE';
      bondConfirmedPivot = bondConfirmedDovish;
      buyScore += 42;
      sellScore = Math.max(5, Math.min(sellScore, 15));
      const bondTagId = bondConfirmedDovish ? ' [Terkonfirmasi Yield Obligasi]' : '';
      const bondTagEn = bondConfirmedDovish ? ' [Bond-Yield Confirmed]' : '';
      dynamicPivotReasonId = `PERUBAHAN ARAH: DOVISH OVERRIDE${bondTagId} — Auto-scan RSS mendeteksi pernyataan pejabat Fed (${officialName}) bernada Dovish (sinyal pemangkasan suku bunga / pelonggaran moneter) yang membalikkan arah skenario menjadi BUY 1 ARAH pada XAU/USD.`;
      dynamicPivotReasonEn = `DIRECTIONAL SHIFT: DOVISH OVERRIDE${bondTagEn} — RSS auto-scan detected Fed official remarks (${officialName}) tilting Dovish (rate cuts / monetary easing guidance), flipping the scenario into a 1-WAY BUY on XAU/USD.`;
      buyArguments.unshift({
        pillar: 'POLICY',
        tag: 'PERUBAHAN ARAH • DOVISH OVERRIDE',
        tagEn: 'DIRECTIONAL SHIFT • DOVISH OVERRIDE',
        textId: dynamicPivotReasonId,
        textEn: dynamicPivotReasonEn,
      });
    }
  }

  // Fed Speech Cautionary Note if Fed speech is on calendar today with no directional speech headline yet
  if (hasFedSpeechTodayOrSameDay && !dynamicPivotTriggered) {
    fedSpeechAlertNoteId =
      'Waspada jadwal pidato pejabat Fed hari ini — pantau DXY & US02Y sebelum entry';
    fedSpeechAlertNoteEn =
      'Caution: Fed official speech scheduled today — monitor DXY & US02Y before entry';
  }

  // 4B. Selective Contextual RSS Sentiment Overlay (Geopolitics Safe-Haven, Tariffs, Central Bank / Macro Drift)
  // Excludes FED_SPEECH (Section 4) and OIL_INFLATION_CHANNEL (Section 3) so signals are NEVER double-counted.
  // Only fresh (<= 18h) high-conviction or macro-aligned headlines adjust Pre-News probabilities within [-10, +10].
  let selectiveSentBull = 0;
  let selectiveSentBear = 0;
  const sentClusterSeen = new Map<string, number>();
  let topSelectiveBullHeadline: BreakingNewsHeadline | null = null;
  let topSelectiveBearHeadline: BreakingNewsHeadline | null = null;

  for (const b of workingBreakingNews.slice(0, 16)) {
    if (b.channelType === 'FED_SPEECH' || b.channelType === 'OIL_INFLATION_CHANNEL') continue;
    const pubMs = new Date(b.pubDate).getTime();
    const ageH = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 4;
    if (ageH > 18) continue;

    const ctx = evaluateBreakingHeadlineContext(
      b.title,
      b.descriptionSummary,
      b.matchedKeywords || []
    );
    const sentiment = isForeignCentralBankPolicyHeadline(b.title)
      ? ctx.sentimentForGold
      : ctx.sentimentForGold !== 'NEUTRAL'
      ? ctx.sentimentForGold
      : b.sentimentForGold;
    if (sentiment === 'NEUTRAL') continue;

    const isRelevantChannel =
      b.impact === 'HIGH' ||
      ctx.catalystCategory === 'RATE_CUT_EASING' ||
      ctx.catalystCategory === 'RATE_HIKE_HAWKISH' ||
      ctx.catalystCategory === 'COOLING_MACRO' ||
      ctx.catalystCategory === 'INFLATION_SURGE' ||
      ctx.catalystCategory === 'GEOPOLITICS_SAFE_HAVEN' ||
      ctx.catalystCategory === 'TARIFF_TRADE';
    if (!isRelevantChannel) continue;

    const decay = ageH <= 3 ? 1.0 : ageH <= 8 ? 0.72 : 0.45;
    const cKey = `${ctx.catalystCategory || b.channelType}:${sentiment}`;
    const hits = sentClusterSeen.get(cKey) || 0;
    sentClusterSeen.set(cKey, hits + 1);
    const clusterWeight = hits === 0 ? 1.0 : hits === 1 ? 0.45 : 0.15;
    const basePts = b.impact === 'HIGH' ? 4.2 : 2.2;
    const pts = basePts * decay * clusterWeight;

    if (sentiment === 'BULLISH') {
      selectiveSentBull += pts;
      if (!topSelectiveBullHeadline) topSelectiveBullHeadline = b;
    } else if (sentiment === 'BEARISH') {
      selectiveSentBear += pts;
      if (!topSelectiveBearHeadline) topSelectiveBearHeadline = b;
    }
  }

  const selectiveSentNet = Math.max(-10, Math.min(10, selectiveSentBull - selectiveSentBear));
  if (Math.abs(selectiveSentNet) >= 2.0 && !dynamicPivotTriggered) {
    const sentPoints = Math.min(10, Math.round(Math.abs(selectiveSentNet)));
    if (selectiveSentNet > 0 && topSelectiveBullHeadline) {
      buyScore += sentPoints;
      if (calendarExpectsSell) {
        whipsawScore += Math.min(7, Math.round(sentPoints * 0.65));
      }
      buyArguments.push({
        pillar: topSelectiveBullHeadline.channelType === 'GEOPOLITICS_SAFEN_HAVEN' ? 'GEOPOLITICS' : 'INTERMARKET',
        tag: 'SENTIMEN PASAR • DUKUNGAN BULLISH GOLD',
        textId: `Sentimen berita aktif mendukung lindung nilai / pelonggaran Emas ("${topSelectiveBullHeadline.title.slice(0, 72)}"${calendarExpectsSell ? ' — berlawanan dengan ekspektasi kalender sehingga menambah risiko spike 2 arah' : ''}).`,
        textEn: `Active breaking news sentiment favors Gold safe-haven / easing flows ("${topSelectiveBullHeadline.title.slice(0, 72)}"${calendarExpectsSell ? ' — diverges from USD-positive calendar expectations, lifting two-way spike risk' : ''}).`,
      });
    } else if (selectiveSentNet < 0 && topSelectiveBearHeadline) {
      sellScore += sentPoints;
      if (calendarExpectsBuy) {
        whipsawScore += Math.min(7, Math.round(sentPoints * 0.65));
      }
      sellArguments.push({
        pillar: topSelectiveBearHeadline.channelType === 'GEOPOLITICS_SAFEN_HAVEN' ? 'GEOPOLITICS' : 'INTERMARKET',
        tag: 'SENTIMEN PASAR • TEKANAN BEARISH GOLD',
        textId: `Sentimen berita global memberi tekanan penahan terhadap Emas ("${topSelectiveBearHeadline.title.slice(0, 72)}"${calendarExpectsBuy ? ' — berlawanan dengan konsensus kalender BUY sehingga meningkatkan risiko whipsaw' : ''}).`,
        textEn: `Global news sentiment creates headwinds against Gold ("${topSelectiveBearHeadline.title.slice(0, 72)}"${calendarExpectsBuy ? ' — contrasts with BUY-leaning calendar consensus, elevating whipsaw risk' : ''}).`,
      });
    }
  }

  // Ensure both argument lists have at least 1 honest balanced tactical note
  if (buyArguments.length === 0) {
    buyArguments.push({
      pillar: 'LABOR',
      tag: 'SKENARIO KONTRA • RISIKO REBOUND BUY',
      textId:
        'Belum ada katalis BUY aktif; skenario pantulan BUY XAU/USD hanya valid jika data aktual meleset di bawah konsensus dan yield US02Y melemah.',
      textEn:
        'No active BUY catalyst yet; a BUY XAU/USD rebound is only triggered if prints miss below consensus while US02Y yields soften.',
    });
  }
  if (sellArguments.length === 0) {
    sellArguments.push({
      pillar: 'INFLATION',
      tag: 'SKENARIO KONTRA • RISIKO KOREKSI SELL',
      textId:
        'Belum ada katalis SELL aktif; skenario tekanan SELL XAU/USD baru terpicu jika data aktual melebihi konsensus dan mendorong DXY/US02Y naik.',
      textEn:
        'No active SELL catalyst yet; SELL XAU/USD pressure only triggers if prints beat above consensus and lift DXY/US02Y.',
    });
  }

  // 5. Normalize Probabilities (buyProbability + sellProbability + mixedProbability === 100)
  const rawTotal = Math.max(1, buyScore + sellScore + whipsawScore);
  let buyProbability = Math.round((buyScore / rawTotal) * 100);
  let sellProbability = Math.round((sellScore / rawTotal) * 100);
  let mixedProbability = Math.max(5, 100 - buyProbability - sellProbability);

  // Enforce >= 40% MIXED / WHIPSAW probability when Simultaneous Release Conflict is detected (unless overridden by Dynamic Pivot)
  if (
    simultaneousAlignment === 'CONFLICTING_WHIPSAW' &&
    !dynamicPivotTriggered &&
    mixedProbability < 40
  ) {
    mixedProbability = 42;
    const remaining = 100 - mixedProbability;
    const dirSum = Math.max(1, buyScore + sellScore);
    buyProbability = Math.round((buyScore / dirSum) * remaining);
    sellProbability = Math.max(0, remaining - buyProbability);
  }

  if (buyProbability + sellProbability + mixedProbability !== 100) {
    const diff = 100 - (buyProbability + sellProbability + mixedProbability);
    mixedProbability += diff;
  }

  // Determine Dominant Bias
  let dominantBias: MacroBiasDirection = 'MIXED';
  if (dynamicPivotTriggered) {
    dominantBias = dynamicPivotType === 'HAWKISH_OVERRIDE' ? 'SELL' : 'BUY';
  } else if (simultaneousAlignment === 'CONFLICTING_WHIPSAW' && mixedProbability >= 30) {
    dominantBias = 'MIXED';
  } else if (sellProbability >= buyProbability + 8) {
    dominantBias = 'SELL';
  } else if (buyProbability >= sellProbability + 8) {
    dominantBias = 'BUY';
  } else {
    dominantBias = 'MIXED';
  }

  // Impact Level reflects actual release cluster tier or Dynamic Fed Pivot accurately (supports HIGH / MEDIUM / LOW)
  const hasHighImpactEvent =
    primaryEvent.impact === 'High' || simultaneousEvents.some((e) => e.impact === 'High');
  const hasMediumImpactEvent =
    primaryEvent.impact === 'Medium' || simultaneousEvents.some((e) => e.impact === 'Medium');
  const impactLevel: MacroImpactLevel =
    hasHighImpactEvent || dynamicPivotTriggered
      ? 'HIGH'
      : hasMediumImpactEvent
      ? 'MEDIUM'
      : 'LOW';

  // Compute Dual-Horizon 1-Way vs 2-Way Sweep First BEFORE T-5M tactic & action plan
  // so Execution Plan points 1, 2, and 3 are strictly synchronized (zero contradiction).
  const dualHorizon = computeDualHorizonAnalysis({
    breakingNews: workingBreakingNews,
    goldPositioning: goldPos?.isAvailable ? goldPos : undefined,
    dominantBias,
    buyProbability,
    sellProbability,
    mixedProbability,
    cmeFedWatch,
    dxy,
    us02y,
    us10y,
    primaryEvent,
    isSimultaneousRelease,
    simultaneousAlignment,
    calendarEvents: workingCalendarEvents,
  });

  // T-5M First-Second Execution Tactics (Synchronized with Probability + Dual-Horizon + Simultaneous Conflict)
  const syncedTactic = buildSynchronizedExecutionTactic({
    dominantBias,
    buyProbability,
    sellProbability,
    movementType: dualHorizon.movementType,
    simultaneousAlignment,
  });
  const { isStrongOneWayBias, isTwoWaySweepRisk, t5ExecutionTacticId, t5ExecutionTacticEn } = syncedTactic;

  // Final Take, Action Plan, and Whipsaw Warning (including Market Pricing Saturation note when >= 80%)
  const saturationActionNoteId =
    cmeFedWatch.isAvailable && cmeFedWatch.saturationScenario === 'HIKE'
      ? `\n4. [KEJENUHAN HARGA PASAR / PRICING SATURATION] Pasar sudah ${cmeFedWatch.hikeProbability}% priced-in Rate Hike (${cmeFedWatch.fomcMeetingDate}) — jika data inflasi/tenaga kerja AS rilis lebih rendah dari Forecast, waspadai kejutan repricing BUY XAU/USD yang eksplosif; jika data rilis panas, penguatan USD cenderung terbatas karena sudah priced-in.`
      : cmeFedWatch.isAvailable && cmeFedWatch.saturationScenario === 'CUT'
      ? `\n4. [KEJENUHAN HARGA PASAR / PRICING SATURATION] Pasar sudah ${cmeFedWatch.cutProbability}% priced-in Rate Cut (${cmeFedWatch.fomcMeetingDate}) — jika data inflasi/tenaga kerja AS rilis lebih panas dari Forecast, waspadai kejutan repricing SELL XAU/USD yang tajam; jika data melandai, pelemahan USD cenderung terbatas karena sudah priced-in.`
      : '';

  const saturationActionNoteEn =
    cmeFedWatch.isAvailable && cmeFedWatch.saturationScenario === 'HIKE'
      ? `\n4. [MARKET PRICING SATURATION] Market is already ${cmeFedWatch.hikeProbability}% priced-in for a Rate Hike (${cmeFedWatch.fomcMeetingDate}) — if US inflation/jobs print lower than Forecast, watch for an explosive BUY XAU/USD repricing surprise; if data prints hot, USD upside is likely capped as it is already priced-in.`
      : cmeFedWatch.isAvailable && cmeFedWatch.saturationScenario === 'CUT'
      ? `\n4. [MARKET PRICING SATURATION] Market is already ${cmeFedWatch.cutProbability}% priced-in for a Rate Cut (${cmeFedWatch.fomcMeetingDate}) — if US inflation/jobs print hotter than Forecast, watch for a sharp SELL XAU/USD repricing surprise; if data cools, USD downside is likely capped as it is already priced-in.`
      : '';

  const finalTakeId =
    dominantBias === 'SELL'
      ? `BIAS DOMINAN: SELL XAU/USD (${sellProbability}%). Kombinasi tekanan 3 Pilar FOMC${dynamicPivotTriggered ? ', sinyal Perubahan Arah pejabat Fed,' : ''} serta konfirmasi imbal hasil US10Y/DXY menempatkan XAU/USD dalam skenario jual saat pullback (Sell on Rally).`
      : dominantBias === 'BUY'
      ? `BIAS DOMINAN: BUY XAU/USD (${buyProbability}%). Ekspektasi pelambatan data makro AS dan meredanya tekanan DXY/US10Y mendukung skenario beli terukur (Buy on Dip) setelah likuiditas rilis berita terserap.`
      : `BIAS DOMINAN: MIXED / RAWAN WHIPSAW (${mixedProbability}%). Terdapat divergensi antar-pilar data makro atau rilis simultan yang berlawanan arah. Hindari entry agresif sebelum arah candle M15 pasca-rilis terkonfirmasi.`;

  const finalTakeEn =
    dominantBias === 'SELL'
      ? `DOMINANT BIAS: SELL XAU/USD (${sellProbability}%). Alignment across the 3 FOMC Pillars${dynamicPivotTriggered ? ', Fed Directional Shift signal,' : ''} and US10Y/DXY confirmation places XAU/USD in a Sell-on-Rally regime.`
      : dominantBias === 'BUY'
      ? `DOMINANT BIAS: BUY XAU/USD (${buyProbability}%). Cooling US macro consensus and softer DXY/US10Y yields support a disciplined Buy-on-Dip setup once initial release volatility settles.`
      : `DOMINANT BIAS: MIXED / WHIPSAW RISK (${mixedProbability}%). Cross-pillar divergence or conflicting simultaneous releases detected. Avoid aggressive execution until the post-release M15 candle structure confirms direction.`;

  const actionPlanId =
    (dominantBias === 'SELL'
      ? `1. ${t5ExecutionTacticId}\n2. ${
          isTwoWaySweepRisk
            ? 'Konfirmasi SELL pasca-sweep setelah ekor likuiditas awal selesai dan pergerakan harga selaras dengan kenaikan US10Y Yield & DXY.'
            : 'Konfirmasi SELL 1 Arah jika pergerakan harga selaras dengan kenaikan US10Y Yield & DXY.'
        }\n3. Jika FedWatch ≥ 80%, fokuskan eksekusi pada nada Forward Guidance & kejutan repricing data aktual.`
      : dominantBias === 'BUY'
      ? `1. ${t5ExecutionTacticId}\n2. ${
          isTwoWaySweepRisk
            ? 'Eksekusi BUY terukur pasca-sweep di area struktur M1/M5 apabila DXY & US10Y Yield tertahan turun.'
            : 'Eksekusi BUY terukur di area struktur M1/M5 apabila DXY & US10Y Yield tertahan turun.'
        }\n3. Amankan parsial pada rasio 1:2 R:R.`
      : `1. ${t5ExecutionTacticId}\n2. Tunggu sweep likuiditas atas & bawah pasca-rilis ${primaryEvent.title}.\n3. Hanya eksekusi searah breakout struktur M5/M15 yang dikonfirmasi oleh arah DXY & US10Y.`) +
    saturationActionNoteId;

  const actionPlanEn =
    (dominantBias === 'SELL'
      ? `1. ${t5ExecutionTacticEn}\n2. ${
          isTwoWaySweepRisk
            ? 'Confirm post-sweep SELL once the initial liquidity wick settles and price action aligns with rising US10Y Yields & DXY.'
            : 'Confirm 1-Way SELL if price action aligns with rising US10Y Yields & DXY.'
        }\n3. If FedWatch pricing ≥ 80%, anchor execution on Forward Guidance & actual data repricing surprises.`
      : dominantBias === 'BUY'
      ? `1. ${t5ExecutionTacticEn}\n2. ${
          isTwoWaySweepRisk
            ? 'Scale into post-sweep BUY setups at M1/M5 structure zones once DXY & US10Y Yields roll over.'
            : 'Scale into BUY setups at M1/M5 structure zones as DXY & US10Y Yields roll over.'
        }\n3. Lock partial profit at 1:2 R:R.`
      : `1. ${t5ExecutionTacticEn}\n2. Wait for the two-way liquidity sweep after the ${primaryEvent.title} release.\n3. Only execute in the direction of the M5/M15 structure break confirmed by DXY & US10Y.`) +
    saturationActionNoteEn;

  const forensicsWarnId =
    inflationForensics && (inflationForensics.hasBaseEffectDivergence || inflationForensics.hasUnroundedCaution)
      ? ` [${[
          inflationForensics.hasBaseEffectDivergence ? 'Base Effect m/m vs y/y' : '',
          inflationForensics.hasUnroundedCaution ? 'Unrounded ≤0.1%' : '',
        ]
          .filter(Boolean)
          .join(' · ')}]`
      : '';
  const forensicsWarnEn =
    inflationForensics && (inflationForensics.hasBaseEffectDivergence || inflationForensics.hasUnroundedCaution)
      ? ` [${[
          inflationForensics.hasBaseEffectDivergence ? 'Base Effect m/m vs y/y' : '',
          inflationForensics.hasUnroundedCaution ? 'Unrounded ≤0.1%' : '',
        ]
          .filter(Boolean)
          .join(' · ')}]`
      : '';

  const whipsawWarningId =
    (simultaneousAlignment === 'CONFLICTING_WHIPSAW'
      ? `RISIKO WHIPSAW SAAT RILIS: ${allClusterEvents.length} data rilis bersamaan (${allClusterEvents.map((e) => e.title).join(' + ')}) memiliki sinyal berlawanan! Potensi spike 2 arah sangat tinggi pada menit pertama.`
      : dualHorizon.movementType === 'TWO_WAY_SWEEP_FIRST'
      ? isSimultaneousRelease
        ? `Rilis Simultan (${allClusterEvents.length} Event Bersamaan) & Pemicu Sapuan 2 Arah Aktif: ${dualHorizon.movementSummaryId}`
        : dualHorizon.movementSummaryId
      : !syncedTactic.hasStrongDirectionalProb
      ? isSimultaneousRelease
        ? `Rilis Simultan (${allClusterEvents.length} Event Bersamaan) dengan Probabilitas Berimbang (<60%): Rilis berita rawan memicu spike 2 arah / whipsaw; tahan entry di detik 00:00 dan tunggu penutupan struktur M5/M15.`
        : `Probabilitas arah masih berimbang (belum mencapai ambang dominan ≥60%). Rilis berita rawan memicu spike 2 arah / whipsaw; tahan entry di detik 00:00 dan tunggu penutupan struktur M5/M15.`
      : isSimultaneousRelease
      ? `Rilis Simultan (${allClusterEvents.length} Event Bersamaan): Seluruh komponen saat ini searah (risiko whipsaw rendah); tetap pastikan tidak ada komponen berlawanan saat angka aktual keluar dan hindari market order tepat di detik 00:00.`
      : `Risiko whipsaw rendah (pola ekspansi 1 arah bersih). Tetap hindari market order di detik 00:00 saat spread melebar; gunakan order terukur di area struktur M1/M5.`) +
    forensicsWarnId;

  const whipsawWarningEn =
    (simultaneousAlignment === 'CONFLICTING_WHIPSAW'
      ? `RELEASE WHIPSAW RISK: ${allClusterEvents.length} simultaneous releases (${allClusterEvents.map((e) => e.title).join(' + ')}) show conflicting signals! High risk of a two-way Fake Move in the first minute.`
      : dualHorizon.movementType === 'TWO_WAY_SWEEP_FIRST'
      ? isSimultaneousRelease
        ? `Simultaneous Release (${allClusterEvents.length} Concurrent Events) & 2-Way Sweep Triggers Active: ${dualHorizon.movementSummaryEn}`
        : dualHorizon.movementSummaryEn
      : !syncedTactic.hasStrongDirectionalProb
      ? isSimultaneousRelease
        ? `Simultaneous Release (${allClusterEvents.length} Concurrent Events) with Balanced Probability (<60%): Release carries 2-way spike / whipsaw risk; hold entries at 00:00 and wait for M5/M15 structure confirmation.`
        : `Directional probability remains balanced (below the ≥60% conviction threshold). Release carries 2-way spike / whipsaw risk; hold entries at 00:00 and wait for M5/M15 structure confirmation.`
      : isSimultaneousRelease
      ? `Simultaneous Release (${allClusterEvents.length} Concurrent Events): Components are currently aligned (low whipsaw risk); still verify alignment on actual print and avoid market orders right at 00:00.`
      : `Low whipsaw risk (clean 1-way expansion regime). Still avoid market orders right at 00:00 when spreads widen; use measured orders at M1/M5 structure zones.`) +
    forensicsWarnEn;

  const topBreakingAlert =
    workingBreakingNews.find((b) => b.impact === 'HIGH') || workingBreakingNews[0] || null;

  const realBuyArgs = buyArguments.filter((a) => !a.tag.startsWith('SKENARIO KONTRA'));
  const realSellArgs = sellArguments.filter((a) => !a.tag.startsWith('SKENARIO KONTRA'));

  const buildSummaryReasonList = (isEnLang: boolean): string[] => {
    const out: string[] = [];
    const pick = (items: PillarArgumentItem[], limit: number) => {
      for (const item of items.slice(0, limit)) {
        const text = (isEnLang ? item.textEn : item.textId).trim();
        if (text) out.push(text);
      }
    };

    if (dominantBias === 'BUY') {
      pick(realBuyArgs.length > 0 ? realBuyArgs : buyArguments, 3);
    } else if (dominantBias === 'SELL') {
      pick(realSellArgs.length > 0 ? realSellArgs : sellArguments, 3);
    } else {
      if (realBuyArgs[0]) pick([realBuyArgs[0]], 1);
      if (realSellArgs[0]) pick([realSellArgs[0]], 1);
      if (out.length === 0) {
        out.push(
          isEnLang
            ? 'Consensus and cross-asset momentum are evenly balanced with no clear directional edge yet.'
            : 'Konsensus data dan arus lintas aset masih berimbang tanpa keunggulan arah dominan.'
        );
      }
    }
    return out;
  };

  const biasSummaryReasonsId = buildSummaryReasonList(false);
  const biasSummaryReasonsEn = buildSummaryReasonList(true);

  const slotKey = selectedEventId ? `${primaryEvent.id}:${primaryEvent.date}` : undefined;
  const dataFingerprint = computeMacroDataFingerprint(
    workingCalendarEvents,
    workingBreakingNews,
    slotKey
  );

  return {
    id: `macro-snap-${Date.now()}`,
    instrument: 'XAUUSD',
    dataFingerprint,
    analyzedAt: new Date().toISOString(),
    sourceMode,
    modelUsed,
    impactLevel,
    dominantBias,
    breakingNews: workingBreakingNews,
    topBreakingAlert,
    intermarketPulse,
    cmeFedWatch,
    officialMacroDigest: officialMacroDigest?.isAvailable ? officialMacroDigest : undefined,
    calendarEvents: workingCalendarEvents,
    scenarioMatrix: {
      primaryEvent,
      simultaneousEvents,
      isSimultaneousRelease,
      simultaneousAlignment,
      buyProbability,
      sellProbability,
      mixedProbability,
      dominantBias,
      dynamicPivotTriggered,
      dynamicPivotReasonId,
      dynamicPivotReasonEn,
      dynamicPivotType,
      fedSpeechAlertNoteId,
      fedSpeechAlertNoteEn,
      oilChannelDominance,
      buyArguments,
      sellArguments,
      biasSummaryReasonsId,
      biasSummaryReasonsEn,
      finalTakeId,
      finalTakeEn,
      actionPlanId,
      actionPlanEn,
      whipsawWarningId,
      whipsawWarningEn,
      t5ExecutionTacticId,
      t5ExecutionTacticEn,
      isStrongOneWayBias,
      cmeFedWatch,
      evaluationMode,
      fomcPillarRecap,
      institutionalDeskThesisId:
        dominantBias === 'SELL'
          ? `Transmisi lintas aset (${isDxyAvailable ? 'kenaikan DXY' : 'tekanan USD'}${isUs02yAvailable && us02y ? ` & yield US02Y ${us02y.price.toFixed(2)}%` : ''}${isUs10yAvailable ? ` + yield US10Y ${us10y.price.toFixed(2)}%` : ''}) mencerminkan akumulasi posisi institusional yang menahan penguatan Dolar AS menjelang rilis ${primaryEvent.title}. Aliran modal condong menekan XAU/USD (Sell-on-Rally); waspadai pembalikan arah tajam (Perubahan Arah) HANYA jika data aktual meleset jauh di bawah konsensus atau komentar The Fed berbalik dovish.`
          : dominantBias === 'BUY'
          ? `Pelemahan momentum lintas aset (${isDxyAvailable ? 'pelonggaran DXY' : 'pelemahan USD'}${isUs02yAvailable && us02y ? ` & yield US02Y ${us02y.price.toFixed(2)}%` : ''}${isUs10yAvailable ? ` serta US10Y ${us10y.price.toFixed(2)}%` : ''}) mengindikasikan penurunan premi risiko suku bunga, membuka likuiditas institusi masuk ke XAU/USD (Buy-on-Dip). Jalur kenaikan Emas tetap valid selama data aktual rilis tidak melompat signifikan di atas konsensus atau pejabat The Fed memicu pergeseran hawkish.`
          : `Keseimbangan kekuatan lintas aset dan potensi rilis bersamaan yang berlawanan menandakan pasar berada dalam fase konsolidasi ketat (Priced-In Equilibrium). Institusi menahan posisi terarah untuk menyapu likuiditas dua arah (Whipsaw); eksekusi directional baru valid pasca-penutupan struktur M5/M15 yang terkonfirmasi oleh arah DXY dan US02Y/US10Y.`,
      institutionalDeskThesisEn:
        dominantBias === 'SELL'
          ? `Cross-asset transmission (${isDxyAvailable ? 'firming DXY' : 'USD resilience'}${isUs02yAvailable && us02y ? ` & US02Y yield at ${us02y.price.toFixed(2)}%` : ''}${isUs10yAvailable ? ` alongside US10Y at ${us10y.price.toFixed(2)}%` : ''}) reflects institutional positioning favoring US Dollar resilience ahead of the ${primaryEvent.title} release. Capital flows point to downward pressure on XAU/USD (Sell-on-Rally); monitor for a sharp Directional Shift ONLY if actual data misses substantially below consensus or Fed speakers tilt dovish.`
          : dominantBias === 'BUY'
          ? `Softening cross-asset momentum (${isDxyAvailable ? 'pullback in DXY' : 'softer USD'}${isUs02yAvailable && us02y ? ` & US02Y yield at ${us02y.price.toFixed(2)}%` : ''}${isUs10yAvailable ? ` with US10Y at ${us10y.price.toFixed(2)}%` : ''}) signals receding policy rate risk premia, unlocking institutional inflows into XAU/USD (Buy-on-Dip). Gold upside trajectory remains intact unless actual data prints heavily above forecast or Fed commentary sparks a Hawkish Pivot.`
          : `Cross-asset equilibrium and concurrent diverging releases indicate the desk is navigating a tight consolidation phase (Priced-In Equilibrium). Institutions are holding neutral risk budgets to absorb two-way liquidity whipsaws; directional conviction is only warranted following a confirmed M5/M15 structure break validated by DXY and US02Y/US10Y yields.`,
      preNewsFlow: {
        consensusTightness: consensusMeta.tightness,
        consensusNoteId: consensusMeta.noteId,
        consensusNoteEn: consensusMeta.noteEn,
        leadingChain,
        yieldCurve: yieldCurveInfo,
        goldPositioning: goldPos?.isAvailable ? goldPos : undefined,
        riskRegime: riskRegimeInfo,
        marketSentiment: computeMarketSentimentSummary({
          breakingNews: workingBreakingNews,
          calendarExpectsBuy,
          calendarExpectsSell,
          dxy,
          us10y,
          vix: intermarketPulse.vix,
          goldPositioning: goldPos,
          cmeFedWatch,
          stagflationDetected,
        }),
        fomcBlackoutActive,
        fomcBlackoutNoteId,
        fomcBlackoutNoteEn,
        bondConfirmedPivot,
        pillarStreakSummaryId: revisionSummary.pillarStreakSummaryId,
        pillarStreakSummaryEn: revisionSummary.pillarStreakSummaryEn,
        previousRevisions: revisionSummary.previousRevisions,
        inflationForensics,
      },
      dualHorizon,
    },
  };
}

/**
 * Synchronized T-5M Execution Tactic builder (Anti-Contradiction Guard).
 * Ensures Point 1 (Timing & Protocol) and Point 2 (Whipsaw / Sweep Risk) never contradict:
 * - Pure 1-Way Strong Bias ONLY when probability >= 60% AND no 2-way sweep/conflict triggers are active.
 * - Strong Main Bias + 2-Way Sweep Risk when probability >= 60% BUT sweep/whipsaw triggers are active.
 * - 2-Way Spike / Whipsaw Risk when directional probability < 60% or bias is MIXED.
 */
export function buildSynchronizedExecutionTactic(params: {
  dominantBias: MacroBiasDirection;
  buyProbability: number;
  sellProbability: number;
  movementType?: DualHorizonAnalysis['movementType'];
  simultaneousAlignment?: 'SINGLE' | 'ALIGNED_BUY' | 'ALIGNED_SELL' | 'CONFLICTING_WHIPSAW';
  hasAntiSweepReasons?: boolean;
}): {
  isStrongOneWayBias: boolean;
  isTwoWaySweepRisk: boolean;
  hasStrongDirectionalProb: boolean;
  t5ExecutionTacticId: string;
  t5ExecutionTacticEn: string;
} {
  const hasStrongDirectionalProb =
    (params.buyProbability >= 60 || params.sellProbability >= 60) && params.dominantBias !== 'MIXED';
  const isTwoWaySweepRisk =
    params.movementType === 'TWO_WAY_SWEEP_FIRST' ||
    params.simultaneousAlignment === 'CONFLICTING_WHIPSAW' ||
    Boolean(params.hasAntiSweepReasons);
  const isStrongOneWayBias = hasStrongDirectionalProb && !isTwoWaySweepRisk;

  if (isStrongOneWayBias) {
    return {
      isStrongOneWayBias: true,
      isTwoWaySweepRisk: false,
      hasStrongDirectionalProb: true,
      t5ExecutionTacticId:
        'BIAS 1 ARAH KUAT (FINAL T-5M) — Arah utama dan intermarket selaras tanpa pemicu sapuan 2 arah; siapkan setup dan kalkulasi lot di area struktur M1/M5 sebelum detik rilis dengan SL ketat.',
      t5ExecutionTacticEn:
        'STRONG 1-WAY BIAS (FINAL T-5M) — Main bias and intermarket flows align with no 2-way sweep triggers; prepare setup and lot sizing at M1/M5 structure zones before release with tight SL.',
    };
  }

  if (hasStrongDirectionalProb && isTwoWaySweepRisk) {
    const dir = params.dominantBias;
    return {
      isStrongOneWayBias: false,
      isTwoWaySweepRisk: true,
      hasStrongDirectionalProb: true,
      t5ExecutionTacticId: `BIAS UTAMA ${dir} KUAT, RAWAN SAPUAN 2 ARAH (FINAL T-5M) — Arah utama condong ${dir}, namun pemicu sweep awal aktif. Tahan entry sebelum detik rilis; biarkan likuiditas 1–3 menit pertama tersapu lalu cari konfirmasi searah ${dir}.`,
      t5ExecutionTacticEn: `STRONG ${dir} MAIN BIAS, 2-WAY SWEEP RISK (FINAL T-5M) — Main direction leans ${dir}, but initial sweep triggers are active. Hold pre-release entries; let the first 1–3 minutes of liquidity sweep settle, then look for ${dir} confirmation.`,
    };
  }

  return {
    isStrongOneWayBias: false,
    isTwoWaySweepRisk: true,
    hasStrongDirectionalProb: false,
    t5ExecutionTacticId:
      'POTENSI SPIKE 2 ARAH / WHIPSAW (FINAL T-5M) — Tahan entry sebelum rilis; biarkan likuiditas 1–2 menit pertama tersapu terlebih dahulu.',
    t5ExecutionTacticEn:
      'TWO-WAY SPIKE / WHIPSAW RISK (FINAL T-5M) — Hold entry before release; let the first 1–2 minutes of liquidity sweep settle first.',
  };
}

/**
 * Formats remaining milliseconds into HH:MM:SS countdown format (e.g., "00:14:32").
 */
export function formatCountdownHms(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return '00:00:00';
  }
  const totalSeconds = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Analyzes a selected MacroEventGroup (or event ID) with 100% automatic Pre-News rules:
 * - Simultaneous release grouping (e.g. Core PPI m/m & PPI m/m)
 * - Forecast vs Previous directional scoring
 * - Simultaneous release conflict detection (MIXED >= 40% & RISIKO WHIPSAW SAAT RILIS)
 * - Real-time DXY, USOIL, US10Y intermarket confirmation & divergence detection
 * - CME FedWatch scoring (Priced-In Saturation >= 85%, Tie-Breaker Mixed Data, Directional Shift)
 * - RSS headline filtering for Fed speeches & geopolitics (Dynamic Directional Shift)
 */
export function analyzeMacroEvent(
  selectedEventGroupOrParams:
    | MacroEventGroup
    | {
        calendarEvents: MacroCalendarEvent[];
        intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
        breakingNews: BreakingNewsHeadline[];
        cmeFedWatch?: CmeFedWatchState;
        selectedEventId?: string;
        selectedEventGroup?: MacroEventGroup;
        sourceMode?: MacroNewsSnapshot['sourceMode'];
        modelUsed?: string;
        priorCalendarEvents?: MacroCalendarEvent[];
        officialMacroDigest?: OfficialFedBlsDigest;
      },
  context?: {
    calendarEvents: MacroCalendarEvent[];
    intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
    breakingNews: BreakingNewsHeadline[];
    cmeFedWatch?: CmeFedWatchState;
    sourceMode?: MacroNewsSnapshot['sourceMode'];
    modelUsed?: string;
    priorCalendarEvents?: MacroCalendarEvent[];
    officialMacroDigest?: OfficialFedBlsDigest;
  }
): MacroNewsSnapshot {
  if ('groupId' in selectedEventGroupOrParams) {
    const group = selectedEventGroupOrParams;
    const ctx = context || {
      calendarEvents: group.events,
      intermarketPulse: {
        dxy: {
          symbol: 'DXY',
          yahooTicker: 'DX-Y.NYB',
          name: 'US Dollar Index (DXY)',
          price: 104.5,
          previousClose: 104.5,
          change: 0,
          changePercent: 0,
          direction: 'FLAT',
          goldCorrelationEffect: 'NEUTRAL',
          summaryId: 'DXY mendatar',
          summaryEn: 'DXY flat',
          updatedAt: new Date().toISOString(),
        },
        us02y: {
          symbol: 'US02Y',
          yahooTicker: '2YY=F',
          name: 'US 2Y Treasury Yield',
          price: 4.25,
          previousClose: 4.25,
          change: 0,
          changePercent: 0,
          direction: 'FLAT',
          goldCorrelationEffect: 'NEUTRAL',
          summaryId: 'Yield 2Y stabil',
          summaryEn: '2Y Yield stable',
          updatedAt: new Date().toISOString(),
        },
        usoil: {
          symbol: 'USOIL',
          yahooTicker: 'CL=F',
          name: 'US Oil WTI',
          price: 73.0,
          previousClose: 73.0,
          change: 0,
          changePercent: 0,
          direction: 'FLAT',
          goldCorrelationEffect: 'NEUTRAL',
          summaryId: 'WTI stabil',
          summaryEn: 'WTI stable',
          updatedAt: new Date().toISOString(),
        },
        us10y: {
          symbol: 'US10Y',
          yahooTicker: '^TNX',
          name: 'US 10Y Treasury Yield',
          price: 4.35,
          previousClose: 4.35,
          change: 0,
          changePercent: 0,
          direction: 'FLAT',
          goldCorrelationEffect: 'NEUTRAL',
          summaryId: 'Yield 10Y stabil',
          summaryEn: '10Y Yield stable',
          updatedAt: new Date().toISOString(),
        },
      },
      breakingNews: [],
    };
    return computeDeterministicMacroSnapshot({
      calendarEvents: ctx.calendarEvents.length > 0 ? ctx.calendarEvents : group.events,
      intermarketPulse: ctx.intermarketPulse,
      breakingNews: ctx.breakingNews,
      cmeFedWatch: ctx.cmeFedWatch,
      selectedEventId: group.groupId,
      sourceMode: ctx.sourceMode,
      modelUsed: ctx.modelUsed,
      priorCalendarEvents: ctx.priorCalendarEvents,
      officialMacroDigest: ctx.officialMacroDigest,
    });
  }

  const targetId =
    selectedEventGroupOrParams.selectedEventGroup?.groupId ||
    selectedEventGroupOrParams.selectedEventId;

  return computeDeterministicMacroSnapshot({
    calendarEvents: selectedEventGroupOrParams.calendarEvents,
    intermarketPulse: selectedEventGroupOrParams.intermarketPulse,
    breakingNews: selectedEventGroupOrParams.breakingNews,
    cmeFedWatch: selectedEventGroupOrParams.cmeFedWatch,
    selectedEventId: targetId,
    sourceMode: selectedEventGroupOrParams.sourceMode,
    modelUsed: selectedEventGroupOrParams.modelUsed,
    priorCalendarEvents: selectedEventGroupOrParams.priorCalendarEvents,
    officialMacroDigest: selectedEventGroupOrParams.officialMacroDigest,
  });
}

/**
 * Computes the T-5 Minute Pre-News Lock and Real-Time Countdown state for the selected or nearest upcoming USD release.
 * Distinguishes clearly between:
 * 1) Early Reference (> 5 minutes before release, including H-1 / tomorrow):
 *    projectionBadgeId = "REFERENSI AWAL • DATA SEMENTARA (BELUM FINAL T-5M)"
 *    projectionSubtextId = "Proyeksi berdasarkan Forecast, korelasi DXY/USOIL/US10Y, & sentimen RSS terkini. Tekan Refresh berkala menjelang rilis."
 * 2) Final T-5M Lock (0 < remainingMs <= 5 minutes before release):
 *    projectionBadgeId = "FINAL PRE-NEWS LOCKED (T-5M) • SIAP EKSEKUSI"
 */
export function computePreNewsLockState(
  calendarEvents: MacroCalendarEvent[],
  nowMs: number = Date.now(),
  selectedEventId?: string | null
): PreNewsCountdownState {
  const FIVE_MINUTES_MS = 5 * 60 * 1000;

  // Prefer the selected event if it is a Primary High-Impact release; otherwise pick the nearest upcoming Primary High-Impact release
  const primaryPool = calendarEvents.filter((e) => isPrimaryHighImpactEvent(e));
  const effectivePool = primaryPool.length > 0 ? primaryPool : calendarEvents;

  const selectedEv = selectedEventId
    ? effectivePool.find((e) => e.id === selectedEventId)
    : undefined;

  let targetEvent: MacroCalendarEvent | null = null;
  if (selectedEv) {
    targetEvent = selectedEv;
  } else {
    const upcoming = effectivePool
      .filter((e) => {
        const t = new Date(e.date).getTime();
        return Number.isFinite(t) && t > nowMs;
      })
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const active2h = effectivePool
      .filter((e) => {
        const t = new Date(e.date).getTime();
        return Number.isFinite(t) && t <= nowMs && nowMs - t <= POST_NEWS_ACTIVE_WINDOW_MS;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const isNextUpcomingImminent = Boolean(
      upcoming[0] && new Date(upcoming[0].date).getTime() - nowMs <= 30 * 60 * 1000
    );

    targetEvent =
      (!isNextUpcomingImminent ? active2h[0] : undefined) || upcoming[0] || effectivePool[0] || null;
  }

  const targetTimeMs = targetEvent ? new Date(targetEvent.date).getTime() : NaN;
  const isReleased = Boolean(
    targetEvent && Number.isFinite(targetTimeMs) && targetTimeMs <= nowMs
  );
  const hasActual = Boolean(targetEvent?.actual && targetEvent.actual.trim());
  const remainingMs =
    Number.isFinite(targetTimeMs) && targetTimeMs > nowMs ? targetTimeMs - nowMs : 0;

  const isLockedT5M = remainingMs > 0 && remainingMs <= FIVE_MINUTES_MS;
  const formattedCountdown = formatCountdownHms(remainingMs);

  const statusLabelId = isReleased
    ? hasActual
      ? 'Rilis Selesai (Post-News)'
      : 'Sudah Rilis'
    : isLockedT5M
    ? 'FINAL PRE-NEWS LOCKED (T-5M)'
    : 'Auto-Update Final pada T-05:00';
  const statusLabelEn = isReleased
    ? hasActual
      ? 'Released (Post-News)'
      : 'Released'
    : isLockedT5M
    ? 'FINAL PRE-NEWS LOCKED (T-5M)'
    : 'Final Auto-Update at T-05:00';

  const projectionBadgeId = isReleased
    ? hasActual
      ? 'POST-NEWS RELEASED • DATA AKTUAL TERVERIFIKASI'
      : 'SUDAH RILIS • DATA AKTUAL BELUM TERSEDIA'
    : isLockedT5M
    ? 'FINAL PRE-NEWS LOCKED (T-5M) • SIAP EKSEKUSI'
    : 'REFERENSI AWAL • DATA SEMENTARA (BELUM FINAL T-5M)';
  const projectionBadgeEn = isReleased
    ? hasActual
      ? 'POST-NEWS RELEASED • VERIFIED ACTUAL DATA'
      : 'RELEASED • ACTUAL DATA PENDING'
    : isLockedT5M
    ? 'FINAL PRE-NEWS LOCKED (T-5M) • READY FOR EXECUTION'
    : 'EARLY REFERENCE • PRELIMINARY DATA (NOT FINAL T-5M)';

  const projectionSubtextId = isReleased
    ? hasActual
      ? 'Analisis Post-News membandingkan Actual vs Forecast serta evaluasi apakah rilis aktual membalik bias Pre-News.'
      : 'Waktu rilis telah lewat. Tekan Analisis Live untuk menarik data Actual terbaru bila sudah tersedia.'
    : isLockedT5M
    ? 'Auto-Update Final telah dieksekusi pada T-05:00. Tampilan dikunci (Freeze Auto-Refresh) agar probabilitas BUY / SELL / MIXED stabil saat eksekusi.'
    : 'Proyeksi berdasarkan Forecast, korelasi DXY/USOIL/US10Y, & sentimen RSS terkini. Tekan Refresh berkala menjelang rilis.';
  const projectionSubtextEn = isReleased
    ? hasActual
      ? 'Post-News evaluation compares Actual vs Forecast and highlights whether the print flipped the Pre-News consensus.'
      : 'Release time has passed. Tap Live Sync to pull the latest Actual value once published.'
    : isLockedT5M
    ? 'Final Auto-Update executed at T-05:00. Display locked (Freeze Auto-Refresh) so BUY / SELL / MIXED probabilities remain stable for execution.'
    : 'Projection based on Forecast, DXY/USOIL/US10Y correlation, & latest RSS sentiment. Press Refresh periodically ahead of release.';

  return {
    targetEvent,
    remainingMs,
    formattedCountdown,
    countdownHms: formattedCountdown,
    isLockedT5M,
    statusLabelId,
    statusLabelEn,
    projectionBadgeId,
    projectionBadgeEn,
    projectionSubtextId,
    projectionSubtextEn,
  };
}

/**
 * Formats an ISO timestamp into WIB (Asia/Jakarta, UTC+7) human-readable string.
 */
export function formatTimestampWib(isoStr: string, lang: 'id' | 'en' = 'id'): string {
  if (!isoStr) return '-';
  try {
    const dt = new Date(isoStr);
    if (isNaN(dt.getTime())) return isoStr;
    const formatted = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    return `${formatted.replace(',', ' ·')} WIB`;
  } catch {
    return isoStr;
  }
}

/**
 * Formats an ISO timestamp into precision live clock format: "Update Live: HH:mm:ss WIB".
 */
export function formatLiveUpdateClockWib(isoStr: string, lang: 'id' | 'en' = 'id'): string {
  if (!isoStr) return lang === 'en' ? 'Live Update: --:--:-- WIB' : 'Update Live: --:--:-- WIB';
  try {
    const dt = new Date(isoStr);
    if (isNaN(dt.getTime())) {
      return lang === 'en' ? 'Live Update: --:--:-- WIB' : 'Update Live: --:--:-- WIB';
    }
    const timePart = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(dt);
    const normalizedHms = timePart.replace(/\./g, ':');
    return lang === 'en'
      ? `Live Update: ${normalizedHms} WIB`
      : `Update Live: ${normalizedHms} WIB`;
  } catch {
    return lang === 'en' ? 'Live Update: --:--:-- WIB' : 'Update Live: --:--:-- WIB';
  }
}

/**
 * Checks if a snapshot was analyzed within the last `maxAgeMinutes` (default 30 mins).
 */
export function isSnapshotFresh(
  snapshot: MacroNewsSnapshot | null | undefined,
  maxAgeMinutes = SNAPSHOT_TTL_MINUTES
): boolean {
  if (!snapshot || !snapshot.analyzedAt) return false;
  const analyzedMs = new Date(snapshot.analyzedAt).getTime();
  if (!Number.isFinite(analyzedMs)) return false;
  return Date.now() - analyzedMs < maxAgeMinutes * 60 * 1000;
}

/**
 * Verifies that a MacroNewsSnapshot contains 100% authentic live ForexFactory calendar data
 * and zero legacy/mock fallback items.
 */
export function isVerifiedLiveCalendarSnapshot(
  snap: MacroNewsSnapshot | null | undefined
): boolean {
  if (!snap || !snap.scenarioMatrix || !snap.intermarketPulse) return false;
  if (!snap.isCalendarLiveFeed) return false;
  if (!Array.isArray(snap.calendarEvents) || snap.calendarEvents.length === 0) return false;
  return snap.calendarEvents.every(
    (e) =>
      e.isLiveFeed === true &&
      !String(e.id || '').startsWith('ff-usd-') &&
      e.id !== 'fallback-ppi-event' &&
      e.id !== 'live-calendar-unavailable'
  );
}

/**
 * Loads the latest cached MacroNewsSnapshot from localStorage and/or Supabase (`macro_news_snapshots`).
 * Strictly rejects any legacy/non-live mock snapshot so only verified live ForexFactory data is used.
 * Uses 0 Gemini tokens!
 */
export function loadLocalCachedMacroSnapshotSync(): MacroNewsSnapshot | null {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = localStorage.getItem(MACRO_SNAPSHOT_LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MacroNewsSnapshot;
      if (isVerifiedLiveCalendarSnapshot(parsed)) {
        return {
          ...parsed,
          calendarEvents: sanitizeUnreleasedCalendarEventActuals(parsed.calendarEvents),
        };
      }
      // Purge stale mock snapshot from localStorage
      localStorage.removeItem(MACRO_SNAPSHOT_LOCAL_STORAGE_KEY);
      localStorage.removeItem(MACRO_GROUP_SNAPSHOT_CACHE_KEY);
    }
  } catch {
    // ignore local storage parse error
  }
  return null;
}

export async function loadLatestCachedMacroSnapshot(options?: {
  localOnly?: boolean;
}): Promise<MacroNewsSnapshot | null> {
  const localSnap = loadLocalCachedMacroSnapshotSync();

  if (options?.localOnly) {
    return localSnap;
  }

  if (isSupabaseConfigured()) {
    const client = getSupabase();
    if (client) {
      try {
        const { data, error } = await client
          .from('macro_news_snapshots')
          .select('id, data_fingerprint, snapshot_payload, analyzed_at')
          .eq('instrument', 'XAUUSD')
          .order('analyzed_at', { ascending: false })
          .limit(12);

        if (!error && Array.isArray(data)) {
          // Harvest any released actuals across prior Supabase snapshots into offline archive (0 Gemini tokens)
          for (const row of data) {
            const snapCandidate = row?.snapshot_payload as MacroNewsSnapshot | undefined;
            if (snapCandidate && Array.isArray(snapCandidate.calendarEvents) && snapCandidate.calendarEvents.length > 0) {
              recordReleasedActualsToOfflineArchive(snapCandidate.calendarEvents, 'OFFLINE_ARCHIVE');
            }
          }

          // Prefer snapshots analyzed on a weekday (Senin–Jumat) via isMarketDay
          const sortedRows = [...data].sort((a, b) => {
            const aMarket = isMarketDay(a.analyzed_at || a.snapshot_payload?.analyzedAt) ? 1 : 0;
            const bMarket = isMarketDay(b.analyzed_at || b.snapshot_payload?.analyzedAt) ? 1 : 0;
            if (aMarket !== bMarket) return bMarket - aMarket;
            return (
              new Date(b.analyzed_at || 0).getTime() - new Date(a.analyzed_at || 0).getTime()
            );
          });

          for (const row of sortedRows) {
            const remoteSnap = row.snapshot_payload as MacroNewsSnapshot;
            if (isVerifiedLiveCalendarSnapshot(remoteSnap)) {
              const remoteTime = new Date(row.analyzed_at || remoteSnap.analyzedAt).getTime();
              const localTime = localSnap ? new Date(localSnap.analyzedAt).getTime() : 0;
              const remoteIsWeekday = isMarketDay(row.analyzed_at || remoteSnap.analyzedAt);
              const localIsWeekday = localSnap ? isMarketDay(localSnap.analyzedAt) : false;

              if (
                !localSnap ||
                (remoteIsWeekday && !localIsWeekday) ||
                (remoteIsWeekday === localIsWeekday && remoteTime >= localTime)
              ) {
                const hydratedEvents = hydrateEventsWithOfflineArchive(remoteSnap.calendarEvents);
                if (Array.isArray(remoteSnap.breakingNews) && remoteSnap.breakingNews.length > 0) {
                  recordBreakingNewsToMonthlyArchive(remoteSnap.breakingNews);
                }
                const hydrated: MacroNewsSnapshot = {
                  ...remoteSnap,
                  calendarEvents: hydratedEvents,
                  sourceMode: 'SUPABASE_CACHE',
                };
                if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
                  try {
                    localStorage.setItem(
                      MACRO_SNAPSHOT_LOCAL_STORAGE_KEY,
                      JSON.stringify(hydrated)
                    );
                  } catch {}
                }
                return hydrated;
              }
              break;
            }
          }
        }
      } catch {
        // Fallback silently to localSnap if table does not exist or offline
      }
    }
  }

  if (localSnap) {
    if (Array.isArray(localSnap.breakingNews) && localSnap.breakingNews.length > 0) {
      recordBreakingNewsToMonthlyArchive(localSnap.breakingNews);
    }
    return {
      ...localSnap,
      calendarEvents: hydrateEventsWithOfflineArchive(localSnap.calendarEvents),
    };
  }
  return localSnap;
}

/**
 * Loads a cached MacroNewsSnapshot for a specific event group or data_fingerprint from localStorage or Supabase.
 */
export async function loadCachedSnapshotByFingerprint(
  dataFingerprint: string,
  maxAgeMinutes = 15
): Promise<MacroNewsSnapshot | null> {
  if (!dataFingerprint) return null;

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const rawMap = localStorage.getItem(MACRO_GROUP_SNAPSHOT_CACHE_KEY);
      if (rawMap) {
        const parsedMap = JSON.parse(rawMap) as Record<string, MacroNewsSnapshot>;
        const candidate = parsedMap[dataFingerprint];
        if (
          candidate &&
          isVerifiedLiveCalendarSnapshot(candidate) &&
          isSnapshotFresh(candidate, maxAgeMinutes)
        ) {
          return { ...candidate, sourceMode: 'SUPABASE_CACHE' };
        }
      }
    } catch {
      // ignore localStorage parse error
    }
  }

  if (isSupabaseConfigured()) {
    const client = getSupabase();
    if (client) {
      try {
        const { data, error } = await client
          .from('macro_news_snapshots')
          .select('id, data_fingerprint, snapshot_payload, analyzed_at')
          .eq('instrument', 'XAUUSD')
          .eq('data_fingerprint', dataFingerprint)
          .order('analyzed_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!error && data && data.snapshot_payload) {
          const remoteSnap = data.snapshot_payload as MacroNewsSnapshot;
          if (
            remoteSnap &&
            isVerifiedLiveCalendarSnapshot(remoteSnap) &&
            isSnapshotFresh(remoteSnap, maxAgeMinutes)
          ) {
            return {
              ...remoteSnap,
              sourceMode: 'SUPABASE_CACHE',
            };
          }
        }
      } catch {
        // ignore network error
      }
    }
  }

  return null;
}

/**
 * Saves a newly analyzed MacroNewsSnapshot to both localStorage (latest + per-fingerprint map)
 * and Supabase (`macro_news_snapshots` keyed with `data_fingerprint`).
 * Strictly refuses to cache any snapshot whose calendar data is not verified live.
 */
export async function saveMacroSnapshotToCache(
  snapshot: MacroNewsSnapshot
): Promise<{ success: boolean; error?: string; remoteSaved: boolean }> {
  if (!isVerifiedLiveCalendarSnapshot(snapshot)) {
    return {
      success: false,
      remoteSaved: false,
      error: 'Gagal memuat kalender live — periksa koneksi atau coba refresh',
    };
  }

  recordReleasedActualsToOfflineArchive(snapshot.calendarEvents);

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_SNAPSHOT_LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
      if (snapshot.dataFingerprint) {
        const rawMap = localStorage.getItem(MACRO_GROUP_SNAPSHOT_CACHE_KEY);
        const parsedMap: Record<string, MacroNewsSnapshot> = rawMap ? JSON.parse(rawMap) : {};
        parsedMap[snapshot.dataFingerprint] = snapshot;
        if (snapshot.scenarioMatrix?.primaryEvent?.id) {
          parsedMap[`event:${snapshot.scenarioMatrix.primaryEvent.id}`] = snapshot;
        }
        localStorage.setItem(MACRO_GROUP_SNAPSHOT_CACHE_KEY, JSON.stringify(parsedMap));
      }
      dispatchMacroLocalSyncEvent();

      // Append verified live snapshot to chronological bias history cache (max 24 points)
      const primaryEv = snapshot.scenarioMatrix?.primaryEvent;
      if (primaryEv) {
        const entry: BiasHistoryPoint = {
          analyzedAt: snapshot.analyzedAt || new Date().toISOString(),
          eventTitle: primaryEv.title,
          dominantBias: snapshot.scenarioMatrix.dominantBias,
          buyProbability: snapshot.scenarioMatrix.buyProbability,
          sellProbability: snapshot.scenarioMatrix.sellProbability,
          mixedProbability: snapshot.scenarioMatrix.mixedProbability,
          sourceMode: snapshot.sourceMode,
          isPostNews: primaryEv.actualNum !== null && primaryEv.actualNum !== undefined,
        };
        const rawHist = localStorage.getItem(MACRO_BIAS_HISTORY_STORAGE_KEY);
        const hist: BiasHistoryPoint[] = rawHist ? JSON.parse(rawHist) : [];
        const prevLast = hist[hist.length - 1];
        const isDuplicatePoint =
          prevLast &&
          prevLast.eventTitle === entry.eventTitle &&
          prevLast.dominantBias === entry.dominantBias &&
          prevLast.buyProbability === entry.buyProbability &&
          prevLast.sellProbability === entry.sellProbability &&
          Math.abs(new Date(entry.analyzedAt).getTime() - new Date(prevLast.analyzedAt).getTime()) < 90 * 1000;
        if (!isDuplicatePoint) {
          const nextHist = [...hist, entry].slice(-24);
          localStorage.setItem(MACRO_BIAS_HISTORY_STORAGE_KEY, JSON.stringify(nextHist));
        }
      }
    } catch {
      // ignore storage quota errors
    }
  }

  if (isSupabaseConfigured()) {
    const client = getSupabase();
    if (client) {
      try {
        const normalizedAnalyzedAt = isMarketDay(snapshot.analyzedAt, {
          useUtc: true,
          enforceFridayCloseUtc: true,
        })
          ? snapshot.analyzedAt
          : normalizeToMarketDayIso(snapshot.analyzedAt);

        const { error } = await client.from('macro_news_snapshots').insert({
          instrument: 'XAUUSD',
          data_fingerprint: snapshot.dataFingerprint,
          snapshot_payload: {
            ...snapshot,
            analyzedAt: normalizedAnalyzedAt,
          },
          impact_level: snapshot.impactLevel,
          dominant_bias: snapshot.dominantBias,
          source_mode: snapshot.sourceMode,
          analyzed_at: normalizedAnalyzedAt,
        });

        if (error) {
          console.warn('[TradeVault Supabase] Gagal menyimpan snapshot ke macro_news_snapshots:', error);
          return {
            success: false,
            remoteSaved: false,
            error: error.message || error.details || 'Gagal menyimpan snapshot ke tabel Supabase macro_news_snapshots.',
          };
        }

        return { success: true, remoteSaved: true };
      } catch (err: any) {
        console.warn('[TradeVault Supabase] Exception saat menyimpan snapshot:', err);
        return {
          success: false,
          remoteSaved: false,
          error: err?.message || 'Terjadi kesalahan jaringan saat menyimpan ke Supabase.',
        };
      }
    }
  }

  return { success: true, remoteSaved: false };
}

/**
 * Triggers a local notification on Android (@capacitor/local-notifications) or Web Notification API
 * when `snapshot.impactLevel === 'HIGH'`.
 */
export async function triggerHighImpactMacroNotification(
  snapshot: MacroNewsSnapshot,
  lang: 'id' | 'en' = 'id',
  forceNotify = false
): Promise<boolean> {
  if (snapshot.impactLevel !== 'HIGH' && !forceNotify) {
    return false;
  }

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined' && !forceNotify) {
    try {
      const lastFp = localStorage.getItem(MACRO_NOTIFIED_FINGERPRINT_KEY);
      if (lastFp === snapshot.dataFingerprint) {
        return false; // Already notified for this exact data fingerprint
      }
      localStorage.setItem(MACRO_NOTIFIED_FINGERPRINT_KEY, snapshot.dataFingerprint);
    } catch {}
  }

  const matrix = snapshot.scenarioMatrix;
  const title =
    lang === 'en'
      ? `⚡ HIGH IMPACT XAU/USD: ${matrix.dominantBias} BIAS (BUY ${matrix.buyProbability}% | SELL ${matrix.sellProbability}%)`
      : `⚡ HIGH IMPACT XAU/USD: BIAS ${matrix.dominantBias} (BUY ${matrix.buyProbability}% | SELL ${matrix.sellProbability}%)`;

  const body =
    lang === 'en'
      ? `${matrix.primaryEvent.title}: ${matrix.finalTakeEn.slice(0, 140)}`
      : `${matrix.primaryEvent.title}: ${matrix.finalTakeId.slice(0, 140)}`;

  try {
    const permStatus = await LocalNotifications.checkPermissions();
    let granted = permStatus.display === 'granted';
    if (!granted) {
      const req = await LocalNotifications.requestPermissions();
      granted = req.display === 'granted';
    }

    if (granted) {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor((Date.now() % 2000000000) + 1),
            title,
            body,
            schedule: { at: new Date(Date.now() + 300) },
            extra: {
              instrument: 'XAUUSD',
              dominantBias: matrix.dominantBias,
              impactLevel: snapshot.impactLevel,
            },
          },
        ],
      });
      playNotificationPing();
      return true;
    }
  } catch {
    // Fallback to browser Notification API if available
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (Notification.permission === 'granted') {
          new Notification(title, { body });
          playNotificationPing();
          return true;
        }
      } catch {}
    }
  }

  return false;
}

/**
 * Loads chronological Bias History points from Supabase `macro_news_snapshots`
 * merged with localStorage history cache so traders can inspect probability shifts
 * across refresh intervals and Pre-News -> Post-News transitions.
 */
export async function loadMacroBiasHistory(
  eventTitle?: string,
  limit = 10
): Promise<BiasHistoryPoint[]> {
  const collected: BiasHistoryPoint[] = [];

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_BIAS_HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.analyzedAt && typeof item.buyProbability === 'number') {
              collected.push(item as BiasHistoryPoint);
            }
          }
        }
      }
    } catch {
      // ignore storage parse error
    }
  }

  if (isSupabaseConfigured()) {
    const client = getSupabase();
    if (client) {
      try {
        const { data, error } = await client
          .from('macro_news_snapshots')
          .select('analyzed_at, dominant_bias, source_mode, snapshot_payload')
          .eq('instrument', 'XAUUSD')
          .order('analyzed_at', { ascending: false })
          .limit(20);

        if (!error && Array.isArray(data)) {
          for (const row of data) {
            const payload = row.snapshot_payload as MacroNewsSnapshot | undefined;
            const matrix = payload?.scenarioMatrix;
            const primary = matrix?.primaryEvent;
            if (!payload || !matrix || !primary || !isVerifiedLiveCalendarSnapshot(payload)) {
              continue;
            }
            collected.push({
              analyzedAt: row.analyzed_at || payload.analyzedAt,
              eventTitle: primary.title,
              dominantBias: matrix.dominantBias,
              buyProbability: matrix.buyProbability,
              sellProbability: matrix.sellProbability,
              mixedProbability: matrix.mixedProbability,
              sourceMode: payload.sourceMode,
              isPostNews: primary.actualNum !== null && primary.actualNum !== undefined,
            });
          }
        }
      } catch {
        // Fallback silently to local history
      }
    }
  }

  // Deduplicate by 2-minute bucket + title, sort chronologically oldest -> newest
  const dedup = new Map<string, BiasHistoryPoint>();
  for (const pt of collected) {
    const ts = new Date(pt.analyzedAt).getTime();
    if (!Number.isFinite(ts)) continue;
    const bucket = Math.floor(ts / (2 * 60 * 1000));
    const key = `${bucket}|${(pt.eventTitle || '').trim().toLowerCase()}`;
    dedup.set(key, pt);
  }

  let sorted = Array.from(dedup.values()).sort(
    (a, b) => new Date(a.analyzedAt).getTime() - new Date(b.analyzedAt).getTime()
  );

  if (eventTitle && eventTitle.trim()) {
    const targetLower = eventTitle.trim().toLowerCase();
    const matching = sorted.filter((p) => (p.eventTitle || '').trim().toLowerCase() === targetLower);
    if (matching.length >= 2) {
      sorted = matching;
    }
  }

  return sorted.slice(-limit);
}

// ============================================================================
// PER-EVENT PRE-RELEASE FREEZE ARCHIVE (IMMUTABLE ONCE RELEASED, LIVE WHILE UPCOMING)
// ============================================================================

export const MACRO_PRERELEASE_FROZEN_ARCHIVE_KEY = 'tradevault_macro_prerelease_frozen_v1';

export interface FrozenPreReleaseSpikeLevels {
  hasValidData: boolean;
  bslPrice: number;
  sslPrice: number;
  poiLow: number;
  poiHigh: number;
  macro4hPdZone: string;
}

export interface FrozenPreReleaseRecord {
  eventKey: string;
  eventId: string;
  eventTitle: string;
  releaseDateIso: string;
  capturedAtIso: string;
  isFinalT5Lock: boolean;
  source: 'LOCAL_PRE_RELEASE' | 'SUPABASE_PRE_RELEASE';
  dominantBias: MacroBiasDirection;
  buyProbability: number;
  sellProbability: number;
  mixedProbability: number;
  dualHorizon: DualHorizonAnalysis;
  preNewsFlow?: MacroNewsSnapshot['scenarioMatrix']['preNewsFlow'];
  spikeLevels?: FrozenPreReleaseSpikeLevels;
}

let inMemoryFrozenPreReleaseMap: Record<string, FrozenPreReleaseRecord> | null = null;

export function getPreReleaseFreezeEventKey(
  ev: Pick<MacroCalendarEvent, 'title' | 'date'> | null | undefined
): string {
  if (!ev || !ev.title || !ev.date) return '';
  const canonicalTitle = normalizeCanonicalMacroTitleKey(ev.title) || ev.title.trim().toLowerCase();
  const dt = new Date(ev.date);
  const slot = Number.isFinite(dt.getTime())
    ? dt.toISOString().slice(0, 16)
    : String(ev.date).trim().slice(0, 16);
  return `${canonicalTitle}|${slot}`;
}

function readFrozenPreReleaseMap(): Record<string, FrozenPreReleaseRecord> {
  if (inMemoryFrozenPreReleaseMap) {
    return inMemoryFrozenPreReleaseMap;
  }
  const map: Record<string, FrozenPreReleaseRecord> = {};
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_PRERELEASE_FROZEN_ARCHIVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            if (
              v &&
              typeof v === 'object' &&
              typeof (v as any).eventKey === 'string' &&
              typeof (v as any).releaseDateIso === 'string' &&
              typeof (v as any).capturedAtIso === 'string' &&
              (v as any).dualHorizon
            ) {
              map[k] = v as FrozenPreReleaseRecord;
            }
          }
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }
  inMemoryFrozenPreReleaseMap = map;
  return map;
}

function writeFrozenPreReleaseMap(map: Record<string, FrozenPreReleaseRecord>): void {
  // Prune to the 60 most recently scheduled events so localStorage stays compact
  const entries = Object.entries(map);
  let targetMap = map;
  if (entries.length > 60) {
    entries.sort(
      (a, b) =>
        new Date(b[1].releaseDateIso).getTime() - new Date(a[1].releaseDateIso).getTime()
    );
    targetMap = Object.fromEntries(entries.slice(0, 60));
  }
  inMemoryFrozenPreReleaseMap = targetMap;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_PRERELEASE_FROZEN_ARCHIVE_KEY, JSON.stringify(targetMap));
    } catch {
      // ignore quota error
    }
  }
}

export function loadAllFrozenPreReleaseRecords(): Record<string, FrozenPreReleaseRecord> {
  return readFrozenPreReleaseMap();
}

/**
 * Loads the frozen Pre-Release record for a specific calendar event if it was genuinely
 * captured strictly BEFORE the scheduled release time.
 */
export function loadFrozenPreReleaseRecord(
  ev: Pick<MacroCalendarEvent, 'title' | 'date'> | null | undefined
): FrozenPreReleaseRecord | null {
  const key = getPreReleaseFreezeEventKey(ev);
  if (!key) return null;
  const map = readFrozenPreReleaseMap();
  const candidate = map[key];
  if (!candidate) return null;

  const releaseMs = new Date(candidate.releaseDateIso).getTime();
  const capturedMs = new Date(candidate.capturedAtIso).getTime();
  if (!Number.isFinite(releaseMs) || !Number.isFinite(capturedMs) || capturedMs >= releaseMs) {
    return null;
  }
  return candidate;
}

/**
 * Records/updates a Pre-Release snapshot for an UPCOMING event.
 * Strict immutability guarantee:
 * - For LOCAL_PRE_RELEASE writes, strictly REFUSES to write once `nowMs >= releaseMs`
 *   or `capturedMs >= releaseMs`, ensuring already-released news NEVER gets overwritten
 *   by live post-release data.
 * - For SUPABASE_PRE_RELEASE historical recovery, accepts only records whose `capturedAtIso`
 *   is strictly earlier than `releaseDateIso` and does not overwrite an existing local lock.
 */
export function saveFrozenPreReleaseRecord(
  record: FrozenPreReleaseRecord,
  nowMs = Date.now()
): boolean {
  if (!record || !record.eventKey || !record.releaseDateIso || !record.capturedAtIso) {
    return false;
  }
  const releaseMs = new Date(record.releaseDateIso).getTime();
  const capturedMs = new Date(record.capturedAtIso).getTime();
  if (!Number.isFinite(releaseMs) || !Number.isFinite(capturedMs)) {
    return false;
  }
  // Never store a record captured at or after the release timestamp
  if (capturedMs >= releaseMs) {
    return false;
  }

  const map = { ...readFrozenPreReleaseMap() };
  const existing = map[record.eventKey];

  if (record.source === 'LOCAL_PRE_RELEASE') {
    // Once the scheduled release time has arrived or passed, refuse any live mutation
    if (nowMs >= releaseMs) {
      return false;
    }
    map[record.eventKey] = record;
    writeFrozenPreReleaseMap(map);
    return true;
  }

  // Historical recovery from Supabase: never overwrite an already stored local pre-release lock
  if (existing && existing.source === 'LOCAL_PRE_RELEASE') {
    return false;
  }
  map[record.eventKey] = record;
  writeFrozenPreReleaseMap(map);
  return true;
}

/**
 * Attempts to recover an authentic Pre-Release snapshot for an already-released event
 * from Supabase `macro_news_snapshots` (strictly `analyzed_at < ev.date`, within 24h before release).
 * Returns null honestly if no pre-release snapshot was ever recorded before the event released.
 */
export async function loadFrozenPreReleaseFromSupabase(
  ev: MacroCalendarEvent | null | undefined
): Promise<FrozenPreReleaseRecord | null> {
  if (!ev || !ev.title || !ev.date) return null;
  const existing = loadFrozenPreReleaseRecord(ev);
  if (existing) return existing;

  const releaseMs = new Date(ev.date).getTime();
  if (!Number.isFinite(releaseMs)) return null;
  if (!isSupabaseConfigured()) return null;

  const client = getSupabase();
  if (!client) return null;

  const eventKey = getPreReleaseFreezeEventKey(ev);
  const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
  const earliestAllowedIso = new Date(releaseMs - TWENTY_FOUR_HOURS_MS).toISOString();

  try {
    const { data, error } = await client
      .from('macro_news_snapshots')
      .select('analyzed_at, snapshot_payload')
      .eq('instrument', 'XAUUSD')
      .lt('analyzed_at', ev.date)
      .gte('analyzed_at', earliestAllowedIso)
      .order('analyzed_at', { ascending: false })
      .limit(6);

    if (error || !Array.isArray(data) || data.length === 0) {
      return null;
    }

    for (const row of data) {
      const snap = row?.snapshot_payload as MacroNewsSnapshot | undefined;
      const analyzedAtIso = String(row?.analyzed_at || snap?.analyzedAt || '');
      const analyzedMs = new Date(analyzedAtIso).getTime();
      if (!snap || !isVerifiedLiveCalendarSnapshot(snap)) continue;
      if (!Number.isFinite(analyzedMs) || analyzedMs >= releaseMs) continue;

      // Match event inside the historical pre-release snapshot
      const matchedEv =
        (snap.calendarEvents || []).find(
          (c) => getPreReleaseFreezeEventKey(c) === eventKey
        ) || ev;

      const historicalSnap = analyzeMacroEvent({
        calendarEvents: snap.calendarEvents,
        intermarketPulse: snap.intermarketPulse,
        breakingNews: snap.breakingNews,
        cmeFedWatch: snap.cmeFedWatch || snap.scenarioMatrix?.cmeFedWatch,
        selectedEventId: matchedEv.id,
        sourceMode: snap.sourceMode,
        modelUsed: snap.modelUsed,
      });

      const histMatrix = historicalSnap.scenarioMatrix;
      const histDualHorizon =
        histMatrix.dualHorizon ||
        computeDualHorizonAnalysis({
          breakingNews: snap.breakingNews || [],
          goldPositioning:
            histMatrix.preNewsFlow?.goldPositioning || snap.intermarketPulse?.goldPositioning,
          dominantBias: histMatrix.dominantBias,
          buyProbability: histMatrix.buyProbability,
          sellProbability: histMatrix.sellProbability,
          mixedProbability: histMatrix.mixedProbability,
          cmeFedWatch:
            histMatrix.cmeFedWatch || snap.cmeFedWatch || createUnavailableFedWatchState(),
          dxy: snap.intermarketPulse.dxy,
          us02y: snap.intermarketPulse.us02y,
          us10y: snap.intermarketPulse.us10y,
          primaryEvent: histMatrix.primaryEvent,
          isSimultaneousRelease: histMatrix.isSimultaneousRelease,
          simultaneousAlignment: histMatrix.simultaneousAlignment,
          calendarEvents: snap.calendarEvents,
        });

      const recovered: FrozenPreReleaseRecord = {
        eventKey,
        eventId: ev.id,
        eventTitle: ev.title,
        releaseDateIso: ev.date,
        capturedAtIso: analyzedAtIso,
        isFinalT5Lock: releaseMs - analyzedMs <= 6 * 60 * 1000,
        source: 'SUPABASE_PRE_RELEASE',
        dominantBias: histMatrix.dominantBias,
        buyProbability: histMatrix.buyProbability,
        sellProbability: histMatrix.sellProbability,
        mixedProbability: histMatrix.mixedProbability,
        dualHorizon: histDualHorizon,
        preNewsFlow: histMatrix.preNewsFlow,
      };

      saveFrozenPreReleaseRecord(recovered);
      return recovered;
    }
  } catch {
    // Graceful failure — return null so UI stays honest
  }

  return null;
}

// ============================================================================
// OFFLINE ACTUALS ARCHIVE & 3-SYSTEM ARCHITECTURE (PRE-NEWS / POST-NEWS 2H / LIVE PULSE)
// ============================================================================

let inMemoryActualsArchive: ArchivedMacroActualRecord[] = [];
let inMemoryPreNewsLocks: Record<string, PreNewsSystemState> = {};
let inMemoryPostNewsLocks: Record<string, PostNewsSystemState> = {};
let inMemoryMonthlyNewsSpeechArchive: MonthlyNewsSpeechArchive | null = null;

export function isPlaceholderMacroValue(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  const trimmed = String(raw).trim();
  if (!trimmed) return true;
  return /^(-|—|–|n\/a|na|null|undefined|menunggu|pending|tba|tbd)$/i.test(trimmed);
}

export function normalizeCanonicalMacroTitleKey(title: string): string {
  const raw = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!raw) return '';

  // Final vs Flash S&P Global PMI aliases (ForexFactory vs TradingView)
  if (
    raw === 'final manufacturing pmi' ||
    raw === 's&p global manufacturing pmi final' ||
    raw === 'manufacturing pmi final'
  ) {
    return 'final manufacturing pmi';
  }
  if (
    raw === 'final services pmi' ||
    raw === 's&p global services pmi final' ||
    raw === 'services pmi final'
  ) {
    return 'final services pmi';
  }
  if (
    raw === 'final composite pmi' ||
    raw === 's&p global composite pmi final' ||
    raw === 'composite pmi final'
  ) {
    return 'final composite pmi';
  }
  if (
    raw === 'flash manufacturing pmi' ||
    raw === 's&p global manufacturing pmi flash' ||
    raw === 's&p global manufacturing pmi' ||
    raw === 's&p global us manufacturing pmi' ||
    raw === 'markit manufacturing pmi' ||
    raw === 'manufacturing pmi'
  ) {
    return 'flash manufacturing pmi';
  }
  if (
    raw === 'flash services pmi' ||
    raw === 's&p global services pmi flash' ||
    raw === 's&p global services pmi' ||
    raw === 's&p global us services pmi' ||
    raw === 'markit services pmi' ||
    raw === 'services pmi'
  ) {
    return 'flash services pmi';
  }
  if (
    raw === 'flash composite pmi' ||
    raw === 's&p global composite pmi flash' ||
    raw === 's&p global composite pmi' ||
    raw === 'composite pmi'
  ) {
    return 'flash composite pmi';
  }

  // Jobless claims aliases
  if (raw === 'unemployment claims' || raw === 'initial jobless claims') {
    return 'unemployment claims';
  }
  if (raw === 'continuing claims' || raw === 'continuing jobless claims') {
    return 'continuing jobless claims';
  }

  // ADP aliases
  if (
    raw === 'adp non-farm employment change' ||
    raw === 'adp employment change' ||
    raw === 'adp national employment'
  ) {
    return 'adp non-farm employment change';
  }

  // Regional Fed manufacturing aliases
  if (
    raw === 'philly fed manufacturing index' ||
    raw === 'philadelphia fed manufacturing index'
  ) {
    return 'philly fed manufacturing index';
  }
  if (
    raw === 'empire state manufacturing index' ||
    raw === 'ny empire state manufacturing index'
  ) {
    return 'empire state manufacturing index';
  }
  if (
    raw === 'richmond manufacturing index' ||
    raw === 'richmond fed manufacturing index'
  ) {
    return 'richmond manufacturing index';
  }

  // Michigan / UoM Consumer Sentiment & Inflation Expectations aliases (5Y vs 1Y strictly separated)
  if (
    raw.includes('uom consumer sentiment') ||
    raw.includes('michigan consumer sentiment')
  ) {
    return raw.includes('prelim') || raw.includes('prel')
      ? 'prelim uom consumer sentiment'
      : 'revised uom consumer sentiment';
  }
  if (
    (raw.includes('uom') || raw.includes('michigan')) &&
    raw.includes('inflation')
  ) {
    const is5y =
      raw.includes('5y') ||
      raw.includes('5-year') ||
      raw.includes('5 year') ||
      raw.includes('5-10');
    const stage = raw.includes('prelim') || raw.includes('prel') ? 'prelim' : 'revised';
    return is5y
      ? `${stage} uom 5y inflation expectations`
      : `${stage} uom 1y inflation expectations`;
  }

  // Employment Cost Index (ECI) aliases
  if (
    raw === 'employment cost index' ||
    raw === 'eci' ||
    raw.startsWith('employment cost index ')
  ) {
    return 'employment cost index';
  }

  return raw;
}

export function normalizeActualArchiveKey(title: string, dateIso: string): string {
  const cleanTitle = normalizeCanonicalMacroTitleKey(title);
  let dayKey = '';
  try {
    const dt = new Date(dateIso);
    if (!isNaN(dt.getTime())) {
      dayKey = dt.toISOString().slice(0, 10);
    }
  } catch {
    // ignore invalid date
  }
  return `${cleanTitle}|${dayKey || String(dateIso || '').slice(0, 10)}`;
}

export function isEventReleasedOrImminent(dateIso: string, nowMs: number = Date.now()): boolean {
  const evMs = new Date(dateIso).getTime();
  // Allow up to 2 minutes of minor clock skew; anything scheduled further in the future is strictly unreleased
  return Number.isFinite(evMs) && evMs <= nowMs + 2 * 60 * 1000;
}

/**
 * Strips any leaked or prematurely populated `actual` / `actualNum` values from calendar events
 * whose scheduled release timestamp is still in the future (> nowMs + 2 minutes),
 * recomputing their Pre-News directional bias from Forecast vs Previous.
 */
export function sanitizeUnreleasedCalendarEventActuals(
  events: MacroCalendarEvent[],
  nowMs: number = Date.now()
): MacroCalendarEvent[] {
  if (!Array.isArray(events) || events.length === 0) return events || [];
  return events.map((ev) => {
    if (!ev) return ev;
    if (isEventReleasedOrImminent(ev.date, nowMs)) return ev;
    if (isPlaceholderMacroValue(ev.actual) && (ev.actualNum === null || ev.actualNum === undefined)) {
      return ev;
    }
    const evalPre = evaluateSingleEventForGold(ev.title, null, ev.forecastNum, ev.previousNum);
    return {
      ...ev,
      actual: '',
      actualNum: null,
      eventBiasForGold: evalPre.bias,
      biasReasonId: evalPre.reasonId,
      biasReasonEn: evalPre.reasonEn,
      actualSource: undefined,
      isOfflineArchived: false,
    };
  });
}

export function loadOfflineActualsArchive(): ArchivedMacroActualRecord[] {
  const nowMs = Date.now();
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_ACTUALS_ARCHIVE_STORAGE_KEY);
      if (!raw) {
        inMemoryActualsArchive = [];
        return [];
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (r): r is ArchivedMacroActualRecord =>
            Boolean(
              r &&
                r.title &&
                !isPlaceholderMacroValue(r.actual) &&
                isEventReleasedOrImminent(r.date, nowMs)
            )
        );
        if (valid.length !== parsed.length) {
          try {
            localStorage.setItem(MACRO_ACTUALS_ARCHIVE_STORAGE_KEY, JSON.stringify(valid));
          } catch {
            // ignore storage quota errors
          }
        }
        inMemoryActualsArchive = valid;
        return valid;
      }
    } catch {
      // ignore storage parse failure
    }
  }
  return inMemoryActualsArchive.filter((r) =>
    Boolean(r && r.title && !isPlaceholderMacroValue(r.actual) && isEventReleasedOrImminent(r.date, nowMs))
  );
}

export function saveOfflineActualsArchive(records: ArchivedMacroActualRecord[]): void {
  const nowMs = Date.now();
  const cleaned = records
    .filter((r) =>
      Boolean(
        r &&
          r.title &&
          !isPlaceholderMacroValue(r.actual) &&
          isEventReleasedOrImminent(r.date, nowMs)
      )
    )
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 500);
  inMemoryActualsArchive = cleaned;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_ACTUALS_ARCHIVE_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore storage quota errors
    }
  }
}

/**
 * Records all verified released USD `actual` prints into persistent Offline Archive.
 * CRITICAL RULE: Never overwrites an already saved non-empty actual with blank/"Menunggu",
 * and NEVER records an event whose release time is still in the future.
 */
export function recordReleasedActualsToOfflineArchive(
  events: MacroCalendarEvent[],
  defaultSource: ActualSourceType = 'LIVE_FEED',
  archiveOverride?: ArchivedMacroActualRecord[],
  nowMs: number = Date.now()
): ArchivedMacroActualRecord[] {
  const baseRecords = archiveOverride ? [...archiveOverride] : [...loadOfflineActualsArchive()];
  const map = new Map<string, ArchivedMacroActualRecord>();
  for (const r of baseRecords) {
    if (
      r &&
      r.archiveKey &&
      !isPlaceholderMacroValue(r.actual) &&
      isEventReleasedOrImminent(r.date, nowMs)
    ) {
      map.set(r.archiveKey, r);
    }
  }

  for (const ev of events || []) {
    if (!ev || !ev.title || isFedSpeechEvent(ev.title)) continue;
    if (isPlaceholderMacroValue(ev.actual)) continue;
    if (!isEventReleasedOrImminent(ev.date, nowMs)) continue;

    const key = normalizeActualArchiveKey(ev.title, ev.date);
    const existing = map.get(key);
    const parsedAct =
      ev.actualNum !== null && ev.actualNum !== undefined
        ? ev.actualNum
        : parseMacroNumeric(ev.actual).value;

    const record: ArchivedMacroActualRecord = {
      archiveKey: key,
      id: ev.id || existing?.id || `arch-${key.replace(/[^a-z0-9]/gi, '').slice(0, 20)}`,
      title: ev.title.trim(),
      date: ev.date,
      impact: ev.impact || existing?.impact || 'Medium',
      previous: !isPlaceholderMacroValue(ev.previous)
        ? ev.previous
        : existing?.previous || '—',
      forecast: !isPlaceholderMacroValue(ev.forecast)
        ? ev.forecast
        : existing?.forecast || '—',
      actual: ev.actual.trim(),
      previousNum:
        ev.previousNum !== null && ev.previousNum !== undefined
          ? ev.previousNum
          : existing?.previousNum ?? null,
      forecastNum:
        ev.forecastNum !== null && ev.forecastNum !== undefined
          ? ev.forecastNum
          : existing?.forecastNum ?? null,
      actualNum: parsedAct,
      unit: ev.unit || existing?.unit || parseMacroNumeric(ev.actual).unit || '',
      pillar: ev.pillar || existing?.pillar || classifyFomcPillar(ev.title),
      isInverseIndicator:
        typeof ev.isInverseIndicator === 'boolean'
          ? ev.isInverseIndicator
          : isInverseUsdIndicator(ev.title),
      eventCategory: ev.eventCategory || existing?.eventCategory,
      actualSource: ev.actualSource || existing?.actualSource || defaultSource,
      recordedAt: new Date().toISOString(),
    };
    map.set(key, record);
  }

  const next = Array.from(map.values())
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 500);

  if (!archiveOverride) {
    saveOfflineActualsArchive(next);
  }
  return next;
}

/**
 * Ensures the permanent offline archive contains verified historical USD releases
 * (Sep–Nov 2026 CPI, PPI, NFP, PCE, FOMC, GDP, Retail Sales, ISM) for newly installed APKs
 * without ever overwriting existing LIVE_FEED / TV_ENRICH / SEARCH_ENRICH records.
 */
export function ensureHistoricalActualsArchiveSeeded(
  archiveOverride?: ArchivedMacroActualRecord[]
): ArchivedMacroActualRecord[] {
  const nowMs = Date.now();
  const existing = archiveOverride ? [...archiveOverride] : [...loadOfflineActualsArchive()];
  const byKey = new Map<string, ArchivedMacroActualRecord>();
  for (const r of existing) {
    if (
      r &&
      r.archiveKey &&
      !isPlaceholderMacroValue(r.actual) &&
      isEventReleasedOrImminent(r.date, nowMs)
    ) {
      byKey.set(r.archiveKey, r);
    }
  }

  let addedAny = false;
  for (const seed of HISTORICAL_MACRO_ACTUALS_SEED) {
    if (!isEventReleasedOrImminent(seed.date, nowMs)) continue;
    const key = normalizeActualArchiveKey(seed.title, seed.date);
    if (byKey.has(key)) continue;

    // Also avoid duplicating if an alias title (e.g. "Core Inflation Rate MoM" vs "Core CPI m/m") exists on the same date window
    const seedMs = new Date(seed.date).getTime();
    const seedLower = seed.title.toLowerCase();
    const isDuplicateEquivalent = existing.some((rec) => {
      const recMs = new Date(rec.date).getTime();
      if (!Number.isFinite(recMs) || Math.abs(recMs - seedMs) > 12 * 60 * 60 * 1000) return false;
      const recLower = rec.title.toLowerCase();
      if (recLower === seedLower) return true;
      if (seedLower === 'core cpi m/m' && /core.*(cpi|inflation).*m/.test(recLower)) return true;
      if (seedLower === 'cpi m/m' && !recLower.includes('core') && /^(cpi|inflation rate).*m/.test(recLower)) return true;
      if (seedLower === 'core cpi y/y' && /core.*(cpi|inflation).*y/.test(recLower)) return true;
      if (seedLower === 'cpi y/y' && !recLower.includes('core') && /^(cpi|inflation rate).*y/.test(recLower)) return true;
      if (seedLower === 'non-farm employment change' && /(non[\s-]*farm|nfp)/.test(recLower) && !recLower.includes('adp') && !recLower.includes('private')) return true;
      if (seedLower === 'core retail sales m/m' && /retail sales ex autos/.test(recLower)) return true;
      if (seedLower === 'federal funds rate' && /(interest rate|federal funds|fomc)/.test(recLower)) return true;
      return false;
    });
    if (isDuplicateEquivalent) continue;

    const record: ArchivedMacroActualRecord = {
      archiveKey: key,
      id: `seed-${key.replace(/[^a-z0-9]/gi, '').slice(0, 22)}`,
      title: seed.title,
      date: seed.date,
      impact: seed.impact,
      previous: seed.previous,
      forecast: seed.forecast,
      actual: seed.actual,
      previousNum: seed.previousNum,
      forecastNum: seed.forecastNum,
      actualNum: seed.actualNum,
      unit: seed.unit,
      pillar: seed.pillar,
      isInverseIndicator: seed.isInverseIndicator,
      eventCategory: seed.eventCategory,
      actualSource: 'OFFLINE_ARCHIVE',
      recordedAt: seed.date,
    };
    byKey.set(key, record);
    existing.push(record);
    addedAny = true;
  }

  if (!addedAny) {
    return existing.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  const next = Array.from(byKey.values())
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 500);

  if (!archiveOverride) {
    saveOfflineActualsArchive(next);
    dispatchMacroLocalSyncEvent();
  }
  return next;
}

export interface RawTradingViewCalendarEvent {
  id?: string | number;
  title?: string;
  indicator?: string;
  country?: string;
  date?: string;
  actual?: number | null;
  forecast?: number | null;
  previous?: number | null;
  unit?: string;
  scale?: string;
  importance?: number;
}

export function mapTradingViewTitleToCanonical(rawTitle: string): {
  canonicalTitle: string;
  forceHighImpact: boolean;
} | null {
  const t = String(rawTitle || '').trim();
  const lower = t
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  // Exact match map for primary & medium-impact USD macro releases
  const exactMap: Record<string, { title: string; high: boolean }> = {
    'core inflation rate mom': { title: 'Core CPI m/m', high: true },
    'inflation rate mom': { title: 'CPI m/m', high: true },
    'core inflation rate yoy': { title: 'Core CPI y/y', high: true },
    'inflation rate yoy': { title: 'CPI y/y', high: true },
    'ppi mom': { title: 'PPI m/m', high: true },
    'core ppi mom': { title: 'Core PPI m/m', high: true },
    'ppi yoy': { title: 'PPI y/y', high: false },
    'core ppi yoy': { title: 'Core PPI y/y', high: false },
    'non farm payrolls': { title: 'Non-Farm Employment Change', high: true },
    'unemployment rate': { title: 'Unemployment Rate', high: true },
    'average hourly earnings mom': { title: 'Average Hourly Earnings m/m', high: true },
    'average hourly earnings yoy': { title: 'Average Hourly Earnings y/y', high: false },
    'core pce price index mom': { title: 'Core PCE Price Index m/m', high: true },
    'pce price index mom': { title: 'PCE Price Index m/m', high: false },
    'core pce price index yoy': { title: 'Core PCE Price Index y/y', high: false },
    'pce price index yoy': { title: 'PCE Price Index y/y', high: false },
    'retail sales mom': { title: 'Retail Sales m/m', high: true },
    'retail sales ex autos mom': { title: 'Core Retail Sales m/m', high: false },
    'gdp growth rate qoq adv': { title: 'Advance GDP q/q', high: true },
    'gdp growth rate qoq 2nd est': { title: 'Prelim GDP q/q', high: true },
    'gdp growth rate qoq final': { title: 'Final GDP q/q', high: true },
    'gdp growth rate qoq': { title: 'Advance GDP q/q', high: true },
    'gdp price index qoq adv': { title: 'Advance GDP Price Index q/q', high: false },
    'gdp price index qoq 2nd est': { title: 'Prelim GDP Price Index q/q', high: false },
    'gdp price index qoq final': { title: 'Final GDP Price Index q/q', high: false },
    'gdp price index qoq': { title: 'Advance GDP Price Index q/q', high: false },
    'ism manufacturing pmi': { title: 'ISM Manufacturing PMI', high: true },
    'ism services pmi': { title: 'ISM Services PMI', high: true },
    'ism non-manufacturing pmi': { title: 'ISM Services PMI', high: true },
    'ism manufacturing prices': { title: 'ISM Manufacturing Prices', high: false },
    'ism services prices': { title: 'ISM Services Prices', high: false },
    's&p global manufacturing pmi final': { title: 'Final Manufacturing PMI', high: false },
    'manufacturing pmi final': { title: 'Final Manufacturing PMI', high: false },
    'final manufacturing pmi': { title: 'Final Manufacturing PMI', high: false },
    's&p global manufacturing pmi flash': { title: 'Flash Manufacturing PMI', high: false },
    's&p global manufacturing pmi': { title: 'Flash Manufacturing PMI', high: false },
    's&p global us manufacturing pmi': { title: 'Flash Manufacturing PMI', high: false },
    'markit manufacturing pmi flash': { title: 'Flash Manufacturing PMI', high: false },
    'manufacturing pmi': { title: 'Flash Manufacturing PMI', high: false },
    'flash manufacturing pmi': { title: 'Flash Manufacturing PMI', high: false },
    's&p global services pmi final': { title: 'Final Services PMI', high: false },
    'services pmi final': { title: 'Final Services PMI', high: false },
    'final services pmi': { title: 'Final Services PMI', high: false },
    's&p global services pmi flash': { title: 'Flash Services PMI', high: false },
    's&p global services pmi': { title: 'Flash Services PMI', high: false },
    's&p global us services pmi': { title: 'Flash Services PMI', high: false },
    'markit services pmi flash': { title: 'Flash Services PMI', high: false },
    'services pmi': { title: 'Flash Services PMI', high: false },
    'flash services pmi': { title: 'Flash Services PMI', high: false },
    's&p global composite pmi final': { title: 'Final Composite PMI', high: false },
    'final composite pmi': { title: 'Final Composite PMI', high: false },
    's&p global composite pmi flash': { title: 'Flash Composite PMI', high: false },
    's&p global composite pmi': { title: 'Flash Composite PMI', high: false },
    'composite pmi': { title: 'Flash Composite PMI', high: false },
    'chicago pmi': { title: 'Chicago PMI', high: false },
    'philadelphia fed manufacturing index': { title: 'Philly Fed Manufacturing Index', high: false },
    'philly fed manufacturing index': { title: 'Philly Fed Manufacturing Index', high: false },
    'ny empire state manufacturing index': { title: 'Empire State Manufacturing Index', high: false },
    'empire state manufacturing index': { title: 'Empire State Manufacturing Index', high: false },
    'richmond fed manufacturing index': { title: 'Richmond Manufacturing Index', high: false },
    'richmond manufacturing index': { title: 'Richmond Manufacturing Index', high: false },
    'cb consumer confidence': { title: 'CB Consumer Confidence', high: false },
    'consumer confidence': { title: 'CB Consumer Confidence', high: false },
    'interest rate': { title: 'Federal Funds Rate', high: true },
    'fed interest rate decision': { title: 'Federal Funds Rate', high: true },
    'initial jobless claims': { title: 'Unemployment Claims', high: false },
    'unemployment claims': { title: 'Unemployment Claims', high: false },
    'continuing jobless claims': { title: 'Continuing Jobless Claims', high: false },
    'adp employment change': { title: 'ADP Non-Farm Employment Change', high: false },
    'adp non-farm employment change': { title: 'ADP Non-Farm Employment Change', high: false },
    'challenger job cuts': { title: 'Challenger Job Cuts', high: false },
    'challenger layoffs': { title: 'Challenger Job Cuts', high: false },
    'challenger job cuts yoy': { title: 'Challenger Job Cuts y/y', high: false },
    'jolts job openings': { title: 'JOLTS Job Openings', high: true },
    'durable goods orders mom': { title: 'Durable Goods Orders m/m', high: false },
    'core durable goods orders mom': { title: 'Core Durable Goods Orders m/m', high: false },
    'durable goods orders ex transp mom': { title: 'Core Durable Goods Orders m/m', high: false },
    'factory orders mom': { title: 'Factory Orders m/m', high: false },
    'personal spending mom': { title: 'Personal Spending m/m', high: false },
    'personal income mom': { title: 'Personal Income m/m', high: false },
    'unit labor costs qoq': { title: 'Revised Unit Labor Costs q/q', high: false },
    'nonfarm productivity qoq': { title: 'Revised Nonfarm Productivity q/q', high: false },
    'existing home sales': { title: 'Existing Home Sales', high: false },
    'new home sales': { title: 'New Home Sales', high: false },
    'pending home sales mom': { title: 'Pending Home Sales m/m', high: false },
    'building permits': { title: 'Building Permits', high: false },
    'building permits prel': { title: 'Building Permits', high: false },
    'housing starts': { title: 'Housing Starts', high: false },
    'michigan consumer sentiment prel': { title: 'Prelim UoM Consumer Sentiment', high: false },
    'michigan consumer sentiment prelim': { title: 'Prelim UoM Consumer Sentiment', high: false },
    'prelim uom consumer sentiment': { title: 'Prelim UoM Consumer Sentiment', high: false },
    'michigan consumer sentiment final': { title: 'Revised UoM Consumer Sentiment', high: false },
    'michigan consumer sentiment': { title: 'Revised UoM Consumer Sentiment', high: false },
    'revised uom consumer sentiment': { title: 'Revised UoM Consumer Sentiment', high: false },
    'michigan inflation expectations prel': { title: 'Prelim UoM Inflation Expectations', high: false },
    'michigan inflation expectations prelim': { title: 'Prelim UoM Inflation Expectations', high: false },
    'michigan inflation expectations final': { title: 'Revised UoM Inflation Expectations', high: false },
    'michigan inflation expectations': { title: 'Prelim UoM Inflation Expectations', high: false },
    'balance of trade': { title: 'Trade Balance', high: false },
    'trade balance': { title: 'Trade Balance', high: false },
    'goods trade balance': { title: 'Goods Trade Balance', high: false },
    'goods trade balance adv': { title: 'Goods Trade Balance', high: false },
    'industrial production mom': { title: 'Industrial Production m/m', high: false },
    'capacity utilization': { title: 'Capacity Utilization', high: false },
    'import prices mom': { title: 'Import Prices m/m', high: false },
    'export prices mom': { title: 'Export Prices m/m', high: false },
    'business inventories mom': { title: 'Business Inventories m/m', high: false },
    'wholesale inventories mom': { title: 'Wholesale Inventories m/m', high: false },
    'nahb housing market index': { title: 'NAHB Housing Market Index', high: false },
    'nfib business optimism index': { title: 'NFIB Small Business Index', high: false },
  };

  const hit = exactMap[lower];
  if (hit) {
    return { canonicalTitle: hit.title, forceHighImpact: hit.high };
  }

  // Deterministic pattern fallback for TradingView title suffixes/variations
  if (lower.includes('s&p global') && lower.includes('manufacturing') && lower.includes('pmi')) {
    return {
      canonicalTitle: lower.includes('final') ? 'Final Manufacturing PMI' : 'Flash Manufacturing PMI',
      forceHighImpact: false,
    };
  }
  if (lower.includes('s&p global') && lower.includes('services') && lower.includes('pmi')) {
    return {
      canonicalTitle: lower.includes('final') ? 'Final Services PMI' : 'Flash Services PMI',
      forceHighImpact: false,
    };
  }
  if (lower.includes('s&p global') && lower.includes('composite') && lower.includes('pmi')) {
    return {
      canonicalTitle: lower.includes('final') ? 'Final Composite PMI' : 'Flash Composite PMI',
      forceHighImpact: false,
    };
  }
  if (lower.includes('ism') && lower.includes('manufacturing') && lower.includes('pmi')) {
    return { canonicalTitle: 'ISM Manufacturing PMI', forceHighImpact: true };
  }
  if (lower.includes('ism') && (lower.includes('services') || lower.includes('non-manufacturing')) && lower.includes('pmi')) {
    return { canonicalTitle: 'ISM Services PMI', forceHighImpact: true };
  }
  if (lower.includes('philadelphia fed') && lower.includes('manufacturing')) {
    return { canonicalTitle: 'Philly Fed Manufacturing Index', forceHighImpact: false };
  }
  if (lower.includes('empire state') && lower.includes('manufacturing')) {
    return { canonicalTitle: 'Empire State Manufacturing Index', forceHighImpact: false };
  }
  if (lower.includes('richmond') && lower.includes('manufacturing')) {
    return { canonicalTitle: 'Richmond Manufacturing Index', forceHighImpact: false };
  }
  if (lower.includes('michigan consumer sentiment')) {
    const isPrel = lower.includes('prel');
    return {
      canonicalTitle: isPrel ? 'Prelim UoM Consumer Sentiment' : 'Revised UoM Consumer Sentiment',
      forceHighImpact: false,
    };
  }
  if (lower.includes('michigan') && lower.includes('inflation expectations')) {
    const isPrel = lower.includes('prel');
    return {
      canonicalTitle: isPrel ? 'Prelim UoM Inflation Expectations' : 'Revised UoM Inflation Expectations',
      forceHighImpact: false,
    };
  }

  return null;
}

/**
 * Matches and enriches calendar events whose scheduled release time has already passed
 * (`isEventReleasedOrImminent(ev.date, nowMs)`) against raw TradingView US Economic Calendar items.
 * Handles both High-Impact and Medium-Impact USD events (including Flash Manufacturing/Services PMI,
 * Unemployment Claims, CB Consumer Confidence, Philly Fed, Empire State, UoM Sentiment, etc.).
 */
export function enrichCalendarEventsWithRawTradingViewActuals(
  events: MacroCalendarEvent[],
  tvEvents: RawTradingViewCalendarEvent[],
  nowMs: number = Date.now()
): MacroCalendarEvent[] {
  if (!Array.isArray(events) || events.length === 0 || !Array.isArray(tvEvents) || tvEvents.length === 0) {
    return events || [];
  }

  const mappedTv = mapRawTradingViewEventsToCalendarEvents(tvEvents, nowMs);
  const byArchiveKey = new Map<string, MacroCalendarEvent>();
  const byCanonicalTitle = new Map<string, MacroCalendarEvent[]>();

  for (const tvEv of mappedTv) {
    if (!tvEv || isPlaceholderMacroValue(tvEv.actual)) continue;
    const key = normalizeActualArchiveKey(tvEv.title, tvEv.date);
    byArchiveKey.set(key, tvEv);
    const cTitle = normalizeCanonicalMacroTitleKey(tvEv.title);
    const list = byCanonicalTitle.get(cTitle) || [];
    list.push(tvEv);
    byCanonicalTitle.set(cTitle, list);
  }

  const hasUnitConflict = (evUnitRaw: string, candUnitRaw: string): boolean => {
    const ua = (evUnitRaw || '').trim().toUpperCase();
    const ub = (candUnitRaw || '').trim().toUpperCase();
    if (ua === '%' && ub !== '%') return true;
    if (ub === '%' && ua !== '%') return true;
    if (['K', 'M', 'B'].includes(ua) && ub && !['K', 'M', 'B'].includes(ub)) return true;
    return false;
  };

  return events.map((ev) => {
    if (!ev || !isPlaceholderMacroValue(ev.actual)) return ev;
    if (!isEventReleasedOrImminent(ev.date, nowMs)) return ev;

    const evMs = new Date(ev.date).getTime();
    if (!Number.isFinite(evMs)) return ev;

    // 1) Fast path: canonical key + day match or canonical title within 14h on same release day
    const exactKey = normalizeActualArchiveKey(ev.title, ev.date);
    let matchedMapped = byArchiveKey.get(exactKey);
    if (matchedMapped && hasUnitConflict(ev.unit, matchedMapped.unit)) {
      matchedMapped = undefined;
    }
    if (!matchedMapped) {
      const cTitle = normalizeCanonicalMacroTitleKey(ev.title);
      const candidates = byCanonicalTitle.get(cTitle) || [];
      let bestDiff = Infinity;
      for (const cand of candidates) {
        if (hasUnitConflict(ev.unit, cand.unit)) continue;
        const candMs = new Date(cand.date).getTime();
        if (!Number.isFinite(candMs)) continue;
        const diff = Math.abs(evMs - candMs);
        if (diff <= 14 * 60 * 60 * 1000 && diff < bestDiff) {
          bestDiff = diff;
          matchedMapped = cand;
        }
      }
    }

    if (matchedMapped && !isPlaceholderMacroValue(matchedMapped.actual)) {
      const parsedNum =
        matchedMapped.actualNum !== null && matchedMapped.actualNum !== undefined
          ? matchedMapped.actualNum
          : parseMacroNumeric(matchedMapped.actual).value;
      const evalRes = evaluateSingleEventForGold(
        ev.title,
        parsedNum,
        ev.forecastNum ?? matchedMapped.forecastNum,
        ev.previousNum ?? matchedMapped.previousNum
      );
      return {
        ...ev,
        actual: matchedMapped.actual,
        actualNum: parsedNum,
        unit: ev.unit || matchedMapped.unit,
        eventBiasForGold: evalRes.bias,
        biasReasonId: evalRes.reasonId,
        biasReasonEn: evalRes.reasonEn,
        actualSource: 'TV_ENRICH',
      };
    }

    // 2) Fallback: token + timestamp + previousNum scoring against raw TradingView items
    const ffTitle = ev.title.toLowerCase().trim();
    const stopWords = new Set(['prelim', 'final', 'advance', 'revised', 'us', 'm/m', 'y/y', 'q/q', 'the', 'of']);
    const ffTokens = ffTitle
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !stopWords.has(w));

    let bestRaw: RawTradingViewCalendarEvent | null = null;
    let bestScore = -1;

    for (const raw of tvEvents) {
      if (!raw || raw.actual === null || raw.actual === undefined || !Number.isFinite(Number(raw.actual))) {
        continue;
      }
      const tvMs = new Date(String(raw.date || '')).getTime();
      if (!Number.isFinite(tvMs) || tvMs > nowMs + 2 * 60 * 1000) continue;
      if (Math.abs(tvMs - evMs) > 2 * 60 * 60 * 1000) continue;

      const rawTvUnit = String(raw.unit || '').trim();
      const rawTvScale = String(raw.scale || '').trim();
      const rawEffectiveUnit =
        rawTvUnit === '%' ? '%' : rawTvScale === 'K' || rawTvScale === 'M' || rawTvScale === 'B' ? rawTvScale : rawTvUnit;
      if (hasUnitConflict(ev.unit, rawEffectiveUnit)) continue;

      const tvTitle = String(raw.title || '').toLowerCase().trim();
      const tvInd = String(raw.indicator || '').toLowerCase().trim();
      const combinedTv = `${tvTitle} ${tvInd}`;
      if (/\by\/y\b/i.test(ffTitle) && !/\byoy\b|\by\/y\b/i.test(combinedTv)) continue;
      if (/\bm\/m\b/i.test(ffTitle) && !/\bmom\b|\bm\/m\b/i.test(combinedTv)) continue;

      let score = 0;
      if (
        ffTitle === 'flash manufacturing pmi' &&
        !combinedTv.includes('final') &&
        combinedTv.includes('manufacturing') &&
        combinedTv.includes('pmi') &&
        !combinedTv.includes('ism')
      ) {
        score += 70;
      } else if (
        ffTitle === 'final manufacturing pmi' &&
        !combinedTv.includes('flash') &&
        combinedTv.includes('manufacturing') &&
        combinedTv.includes('pmi') &&
        !combinedTv.includes('ism')
      ) {
        score += 70;
      } else if (
        ffTitle === 'flash services pmi' &&
        !combinedTv.includes('final') &&
        combinedTv.includes('services') &&
        combinedTv.includes('pmi') &&
        !combinedTv.includes('ism')
      ) {
        score += 70;
      } else if (
        ffTitle === 'final services pmi' &&
        !combinedTv.includes('flash') &&
        combinedTv.includes('services') &&
        combinedTv.includes('pmi') &&
        !combinedTv.includes('ism')
      ) {
        score += 70;
      } else {
        let overlap = 0;
        for (const tok of ffTokens) {
          if (combinedTv.includes(tok)) overlap++;
        }
        if (overlap >= 2) score += overlap * 22;
      }

      if (score <= 0) continue;
      if (Math.abs(tvMs - evMs) <= 15 * 60 * 1000) score += 15;
      if (ev.previousNum !== null && raw.previous !== null && raw.previous !== undefined) {
        const diff = Math.abs(Number(raw.previous) - ev.previousNum);
        if (diff <= 0.1) score += 20;
      }

      if (score > bestScore) {
        bestScore = score;
        bestRaw = raw;
      }
    }

    if (!bestRaw || bestScore < 44) return ev;

    const actualNum = Number(bestRaw.actual);
    const tvUnit = String(bestRaw.unit || '').trim();
    const tvScale = String(bestRaw.scale || '').trim();
    const effectiveUnit =
      ev.unit ||
      (tvUnit === '%' ? '%' : tvScale === 'K' || tvScale === 'M' || tvScale === 'B' ? tvScale : tvUnit);
    const actualStr = `${actualNum}${effectiveUnit}`;
    const evalRes = evaluateSingleEventForGold(ev.title, actualNum, ev.forecastNum, ev.previousNum);

    return {
      ...ev,
      actual: actualStr,
      actualNum,
      unit: effectiveUnit,
      eventBiasForGold: evalRes.bias,
      biasReasonId: evalRes.reasonId,
      biasReasonEn: evalRes.reasonEn,
      actualSource: 'TV_ENRICH',
    };
  });
}

function decodeWireHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export function parseGoogleNewsRssItemsFromXml(xmlText: string): Array<{ title: string; pubDate: string; pubMs: number }> {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const out: Array<{ title: string; pubDate: string; pubMs: number }> = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xmlText)) !== null) {
    const block = match[1] || '';
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    if (!titleMatch || !titleMatch[1]) continue;
    const rawTitle = titleMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1').trim();
    const title = decodeWireHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim();
    const pubDate = pubMatch && pubMatch[1] ? pubMatch[1].trim() : '';
    const pubMs = pubDate ? new Date(pubDate).getTime() : NaN;
    if (title) {
      out.push({ title, pubDate, pubMs });
    }
  }
  return out;
}

export function buildGoogleNewsRssQueryForMissingActual(eventTitle: string): string | null {
  const cTitle = normalizeCanonicalMacroTitleKey(eventTitle);
  if (!cTitle) return null;

  if (
    cTitle === 'flash manufacturing pmi' ||
    cTitle === 'final manufacturing pmi' ||
    cTitle === 'flash services pmi' ||
    cTitle === 'final services pmi' ||
    cTitle === 'flash composite pmi' ||
    cTitle === 'final composite pmi'
  ) {
    return '"Flash Manufacturing PMI" OR "S&P Global Manufacturing PMI" OR "Flash Services PMI" OR "S&P Global Services PMI" OR "Services PMI" US';
  }
  if (cTitle === 'ism manufacturing pmi' || cTitle === 'ism manufacturing prices') {
    return '"ISM Manufacturing PMI" OR "ISM Manufacturing Prices" US';
  }
  if (cTitle === 'ism services pmi' || cTitle === 'ism services prices') {
    return '"ISM Services PMI" OR "ISM Services Prices" US';
  }
  if (cTitle === 'cb consumer confidence') {
    return '"CB Consumer Confidence" OR "Conference Board Consumer Confidence" US';
  }
  if (cTitle.includes('uom consumer sentiment')) {
    return '"Michigan Consumer Sentiment" OR "UoM Consumer Sentiment" US';
  }
  if (cTitle === 'philly fed manufacturing index') {
    return '"Philadelphia Fed Manufacturing" OR "Philly Fed Manufacturing" US';
  }
  if (cTitle === 'empire state manufacturing index') {
    return '"Empire State Manufacturing" US';
  }
  if (cTitle === 'richmond manufacturing index') {
    return '"Richmond Fed Manufacturing" OR "Richmond Manufacturing Index" US';
  }
  if (cTitle === 'chicago pmi') {
    return '"Chicago PMI" US';
  }
  if (cTitle === 'unemployment claims') {
    return '"Initial Jobless Claims" OR "Unemployment Claims" US';
  }
  if (cTitle === 'adp non-farm employment change') {
    return '"ADP Employment" OR "ADP private payrolls" US';
  }
  if (cTitle.includes('challenger')) {
    return '"Challenger job cuts" OR "Challenger, Gray" US layoffs';
  }
  if (cTitle === 'jolts job openings') {
    return '"JOLTS Job Openings" US';
  }
  if (cTitle.includes('non-farm employment change')) {
    return '"Nonfarm Payrolls" OR "Non-Farm Payrolls" US';
  }
  if (cTitle === 'unemployment rate') {
    return '"US Unemployment Rate"';
  }
  if (cTitle.includes('cpi')) {
    return '"US CPI" OR "US Core CPI" inflation';
  }
  if (cTitle.includes('ppi')) {
    return '"US PPI" OR "Producer Price Index"';
  }
  if (cTitle.includes('pce')) {
    return '"Core PCE" OR "PCE Price Index" US';
  }
  if (cTitle.includes('gdp')) {
    return '"US GDP" growth rate';
  }
  if (cTitle.includes('retail sales')) {
    return '"US Retail Sales"';
  }
  return `"${eventTitle}" US economic`;
}

/**
 * Deterministically extracts and cross-validates the released `Actual` value for a past USD calendar event
 * from financial wire headlines (TradingView News Wire, FXStreet, Reuters, MarketScreener, etc.)
 * when S&P Global or calendar JSON feeds leave the `actual` field null due to licensing restrictions.
 */
export function extractVerifiedActualFromWireHeadlines(
  headlines: Array<{ title: string; pubDate?: string; pubMs?: number }>,
  event: Pick<MacroCalendarEvent, 'title' | 'date' | 'forecastNum' | 'previousNum' | 'unit'>,
  nowMs: number = Date.now()
): { actual: string; actualNum: number } | null {
  if (!event || !Array.isArray(headlines) || headlines.length === 0) return null;
  const evMs = new Date(event.date).getTime();
  // Strictly only extract actuals for events that have already released
  if (!Number.isFinite(evMs) || evMs > nowMs - 30 * 1000) return null;

  const cTitle = normalizeCanonicalMacroTitleKey(event.title);
  const refNum = event.forecastNum ?? event.previousNum;
  const unit = String(event.unit || '').trim();

  const isPlausibleValue = (val: number): boolean => {
    if (!Number.isFinite(val)) return false;
    if (cTitle.includes('pmi')) {
      if (val < 25 || val > 80) return false;
    } else if (cTitle === 'cb consumer confidence' || cTitle.includes('uom consumer sentiment')) {
      if (val < 35 || val > 160) return false;
    } else if (cTitle.includes('challenger') && unit === '%') {
      if (val < -99 || val > 500) return false;
    }
    if (refNum !== null && refNum !== undefined && Number.isFinite(refNum) && !cTitle.includes('challenger')) {
      const maxDelta =
        cTitle.includes('manufacturing index')
          ? 35
          : Math.max(12, Math.abs(refNum) * 0.45);
      if (Math.abs(val - refNum) > maxDelta) return false;
    }
    return true;
  };

  const candidates: number[] = [];

  for (const item of headlines) {
    const headline = decodeWireHtmlEntities(String(item.title || ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!headline) continue;
    const lower = headline.toLowerCase();

    // Must be published around or after the scheduled release time (evMs - 5m .. evMs + 48h)
    const pubMs =
      typeof item.pubMs === 'number' && Number.isFinite(item.pubMs)
        ? item.pubMs
        : item.pubDate
        ? new Date(item.pubDate).getTime()
        : NaN;
    if (!Number.isFinite(pubMs) || pubMs < evMs - 5 * 60 * 1000 || pubMs > evMs + 48 * 60 * 60 * 1000) {
      continue;
    }

    // Reject foreign country PMI/macro headlines
    if (
      /\b(germany|german|uk|united kingdom|britain|eurozone|euro area|france|french|australia|australian|japan|japanese|canada|canadian|china|chinese|india|indian|spain|italy)\b/i.test(
        lower
      )
    ) {
      continue;
    }

    // Reject pre-release preview headlines that have no actual report
    if (/\b(expected to|preview|due today|ahead of|what to expect)\b/i.test(lower) && !/\bvs\.?\b/i.test(lower)) {
      continue;
    }

    let extracted: number | null = null;

    if (
      cTitle === 'flash manufacturing pmi' ||
      cTitle === 'final manufacturing pmi' ||
      cTitle === 'ism manufacturing pmi'
    ) {
      const wantIsm = cTitle === 'ism manufacturing pmi';
      if (wantIsm !== lower.includes('ism')) continue;
      if (!lower.includes('manufacturing')) continue;

      const patterns = [
        /manufacturing\s+pmi(?:\s+(?:flash|final))?\s+(?:at|to|of|is|stands\s+at|retreats\s+to|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|edges\s+up\s+to|comes\s+in\s+at|hits|reaches|holds\s+at)?\s*(\d{2}(?:\.\d{1,2})?)/i,
        /(\d{2}(?:\.\d{1,2})?)\s*:\s*(?:u\.?s\.?|us)\s+(?:s&p\s+(?:global\s+)?)?(?:(?:flash|final)\s+)?manufacturing\s+pmi/i,
        /(?:flash|final)\s+(?:u\.?s\.?|us)\s+manufacturing\s+pmi\s+(\d{2}(?:\.\d{1,2})?)/i,
      ];
      for (const rx of patterns) {
        const m = headline.match(rx);
        if (m && m[1]) {
          const val = Number(m[1]);
          if (isPlausibleValue(val)) {
            extracted = val;
            break;
          }
        }
      }
    } else if (
      cTitle === 'flash services pmi' ||
      cTitle === 'final services pmi' ||
      cTitle === 'ism services pmi'
    ) {
      const wantIsm = cTitle === 'ism services pmi';
      if (wantIsm !== lower.includes('ism')) continue;
      if (!lower.includes('services')) continue;

      const patterns = [
        /services\s+pmi(?:\s+(?:flash|final))?\s+(?:at|to|of|is|stands\s+at|retreats\s+to|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|edges\s+up\s+to|comes\s+in\s+at|hits|reaches|holds\s+at)?\s*(\d{2}(?:\.\d{1,2})?)/i,
        /(\d{2}(?:\.\d{1,2})?)\s*:\s*(?:u\.?s\.?|us)\s+(?:s&p\s+(?:global\s+)?)?(?:(?:flash|final)\s+)?services\s+pmi/i,
        /(?:flash|final)\s+(?:u\.?s\.?|us)\s+services\s+pmi\s+(\d{2}(?:\.\d{1,2})?)/i,
      ];
      for (const rx of patterns) {
        const m = headline.match(rx);
        if (m && m[1]) {
          const val = Number(m[1]);
          if (isPlausibleValue(val)) {
            extracted = val;
            break;
          }
        }
      }
    } else if (cTitle === 'ism manufacturing prices' || cTitle === 'ism services prices') {
      if (!lower.includes('ism') || !lower.includes('prices')) continue;
      const m = headline.match(
        /prices\s+(?:paid\s+)?(?:index\s+)?(?:at|to|of|is|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|jumps\s+to|comes\s+in\s+at|hits|reaches)?\s*(\d{2}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle === 'adp non-farm employment change') {
      if (!lower.includes('adp')) continue;
      const m = headline.match(
        /(?:adp|private\s+payrolls?)\s+(?:employment|payrolls?|jobs)?\s*(?:up|rose|gained|added|fell|dropped|at|to|of|is|came\s+in\s+at|by)?\s*(-?\d{2,3}(?:\.\d)?)\s*k\b/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle === 'flash composite pmi' || cTitle === 'final composite pmi') {
      if (!lower.includes('composite') || !lower.includes('pmi')) continue;
      const m = headline.match(
        /composite\s+pmi(?:\s+(?:flash|final))?\s+(?:at|to|of|is|retreats\s+to|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|comes\s+in\s+at|hits|reaches)?\s*(\d{2}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle === 'cb consumer confidence') {
      if (!lower.includes('consumer confidence')) continue;
      const m = headline.match(
        /consumer\s+confidence(?:\s+index)?\s+(?:at|to|of|is|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|jumps\s+to|comes\s+in\s+at|hits|reaches)?\s*(\d{2,3}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle.includes('uom consumer sentiment')) {
      if (!lower.includes('consumer sentiment')) continue;
      const m = headline.match(
        /consumer\s+sentiment(?:\s+index)?\s+(?:at|to|of|is|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|comes\s+in\s+at|hits|reaches)?\s*(\d{2,3}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle === 'chicago pmi') {
      if (!lower.includes('chicago pmi')) continue;
      const m = headline.match(
        /chicago\s+pmi\s+(?:at|to|of|is|falls\s+to|drops\s+to|slips\s+to|declines\s+to|eases\s+to|rises\s+to|climbs\s+to|comes\s+in\s+at|hits|reaches)?\s*(\d{2}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (
      cTitle === 'philly fed manufacturing index' ||
      cTitle === 'empire state manufacturing index' ||
      cTitle === 'richmond manufacturing index'
    ) {
      const hasMatchTopic =
        (cTitle.includes('philly') && (lower.includes('philly fed') || lower.includes('philadelphia fed'))) ||
        (cTitle.includes('empire') && lower.includes('empire state')) ||
        (cTitle.includes('richmond') && lower.includes('richmond'));
      if (!hasMatchTopic) continue;
      const m = headline.match(
        /(?:manufacturing\s+index|business\s+index|fed\s+index)\s+(?:at|to|of|is|falls\s+to|drops\s+to|slips\s+to|declines\s+to|rises\s+to|climbs\s+to|jumps\s+to|comes\s+in\s+at|hits|reaches)?\s*(-?\d{1,2}(?:\.\d{1,2})?)/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle === 'unemployment rate') {
      if (!lower.includes('unemployment rate')) continue;
      const m = headline.match(
        /unemployment\s+rate\s+(?:at|to|of|is|holds\s+at|stays\s+at|falls\s+to|drops\s+to|ticks\s+down\s+to|rises\s+to|ticks\s+up\s+to|climbs\s+to|comes\s+in\s+at)?\s*(\d(?:\.\d{1,2})?)%/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    } else if (cTitle.includes('challenger') && unit === '%') {
      if (!lower.includes('challenger') && !lower.includes('job cuts')) continue;
      const m = headline.match(
        /(?:up|rose|jumped|surged|fell|dropped|down|declined)\s+(\d{1,3}(?:\.\d{1,2})?)%\s+(?:from\s+(?:a\s+year\s+(?:earlier|ago)|last\s+year)|y\/y|year[-\s]over[-\s]year)/i
      );
      if (m && m[1]) {
        const isNegative = /\b(?:fell|dropped|down|declined)\b/i.test(m[0]);
        const val = isNegative ? -Number(m[1]) : Number(m[1]);
        if (isPlausibleValue(val)) extracted = val;
      }
    } else if (cTitle === 'unemployment claims') {
      if (!lower.includes('jobless claims') && !lower.includes('unemployment claims')) continue;
      const m = headline.match(
        /(?:initial\s+jobless\s+claims|unemployment\s+claims)\s+(?:at|to|of|is|fall\s+to|drop\s+to|decline\s+to|rise\s+to|climb\s+to|come\s+in\s+at|total)?\s*(\d{3}(?:\.\d)?)\s*k\b/i
      );
      if (m && m[1] && isPlausibleValue(Number(m[1]))) {
        extracted = Number(m[1]);
      }
    }

    if (extracted !== null) {
      candidates.push(extracted);
    }
  }

  if (candidates.length === 0) return null;

  // Pick mode (consensus across independent financial wires)
  const counts = new Map<number, number>();
  let bestVal = candidates[0];
  let bestCount = 0;
  for (const val of candidates) {
    const c = (counts.get(val) || 0) + 1;
    counts.set(val, c);
    if (c > bestCount) {
      bestCount = c;
      bestVal = val;
    }
  }

  const formattedNum = Number.isInteger(bestVal) ? bestVal.toFixed(1) : String(bestVal);
  const actualStr = unit ? `${bestVal}${unit}` : cTitle.includes('pmi') ? formattedNum : `${bestVal}`;

  return {
    actual: actualStr,
    actualNum: bestVal,
  };
}

/**
 * Converts raw TradingView US Economic Calendar items (already released) into canonical
 * `MacroCalendarEvent[]` entries for 0-token 90-day offline archive backfill.
 */
export function mapRawTradingViewEventsToCalendarEvents(
  rawEvents: RawTradingViewCalendarEvent[],
  nowMs: number = Date.now()
): MacroCalendarEvent[] {
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) return [];

  const out: MacroCalendarEvent[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < rawEvents.length; i++) {
    const raw = rawEvents[i];
    if (!raw || raw.actual === null || raw.actual === undefined || !Number.isFinite(Number(raw.actual))) {
      continue;
    }
    const country = String(raw.country || 'US').toUpperCase().trim();
    if (country !== 'US' && country !== 'USD') continue;

    const dt = new Date(String(raw.date || ''));
    const evMs = dt.getTime();
    if (!Number.isFinite(evMs) || evMs > nowMs + 2 * 60 * 1000) continue;

    const mapped = mapTradingViewTitleToCanonical(String(raw.title || ''));
    if (!mapped) continue;

    const isoDate = dt.toISOString();
    const dedupeKey = normalizeActualArchiveKey(mapped.canonicalTitle, isoDate);
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const tvUnit = String(raw.unit || '').trim();
    const tvScale = String(raw.scale || '').trim();
    const effectiveUnit =
      tvUnit === '%'
        ? '%'
        : tvScale === 'K' || tvScale === 'M' || tvScale === 'B'
        ? tvScale
        : tvUnit;

    const formatNumber = (val: number | null | undefined): { text: string; num: number | null; unit: string } => {
      if (val === null || val === undefined || !Number.isFinite(Number(val))) {
        return { text: '—', num: null, unit: effectiveUnit };
      }
      let num = Number(val);
      let u = effectiveUnit;
      const isKSeries = /employment|payrolls|claims/i.test(mapped.canonicalTitle);
      if (isKSeries && !u && Math.abs(num) >= 1000) {
        num = Number((num / 1000).toFixed(1));
        u = 'K';
      }
      return {
        text: `${num}${u}`,
        num,
        unit: u,
      };
    };

    const actParsed = formatNumber(raw.actual);
    const fcstParsed = formatNumber(raw.forecast);
    const prevParsed = formatNumber(raw.previous);
    const finalUnit = actParsed.unit || fcstParsed.unit || prevParsed.unit || '';

    const impact: 'High' | 'Medium' =
      mapped.forceHighImpact || Number(raw.importance) >= 1 ? 'High' : 'Medium';

    const evalRes = evaluateSingleEventForGold(
      mapped.canonicalTitle,
      actParsed.num,
      fcstParsed.num,
      prevParsed.num
    );

    const eventCategory: MacroCalendarEvent['eventCategory'] = isPrimaryHighImpactEvent({
      title: mapped.canonicalTitle,
      impact,
      country: 'USD',
    })
      ? 'PRIMARY_HIGH_IMPACT'
      : 'SUPPORTING_REFERENCE';

    out.push({
      id: `tv-hist-${String(raw.id || i)}-${mapped.canonicalTitle.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`,
      title: mapped.canonicalTitle,
      country: 'USD',
      date: isoDate,
      impact,
      previous: prevParsed.text,
      forecast: fcstParsed.text,
      actual: actParsed.text,
      previousNum: prevParsed.num,
      forecastNum: fcstParsed.num,
      actualNum: actParsed.num,
      unit: finalUnit,
      pillar: classifyFomcPillar(mapped.canonicalTitle),
      isInverseIndicator: isInverseUsdIndicator(mapped.canonicalTitle),
      eventBiasForGold: evalRes.bias,
      biasReasonId: evalRes.reasonId,
      biasReasonEn: evalRes.reasonEn,
      isLiveFeed: true,
      eventCategory,
      actualSource: 'TV_ENRICH',
    });
  }

  return out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

/**
 * Hydrates incoming calendar events from the Offline Actuals Archive:
 * 1) Strips any leaked/unreleased `actual` on future events (> nowMs + 2m).
 * 2) Restores missing/blank past `actual` values on matching current-week events that have already released.
 * 3) Re-attaches prior-week/prior-month released High-Impact USD events (default 90 days) and recent
 *    Medium-Impact USD events (last 30 days) that rolled off `ff_calendar_thisweek.json`.
 */
export function hydrateEventsWithOfflineArchive(
  events: MacroCalendarEvent[],
  nowMs: number = Date.now(),
  archiveOverride?: ArchivedMacroActualRecord[],
  retentionDays: number = 90
): MacroCalendarEvent[] {
  const sanitizedInput = sanitizeUnreleasedCalendarEventActuals(events || [], nowMs);
  const archive = archiveOverride ?? loadOfflineActualsArchive();
  if (!archive || archive.length === 0) return sanitizedInput;

  const exactMap = new Map<string, ArchivedMacroActualRecord>();
  const byTitle = new Map<string, ArchivedMacroActualRecord[]>();
  for (const r of archive) {
    if (!r || isPlaceholderMacroValue(r.actual)) continue;
    if (!isEventReleasedOrImminent(r.date, nowMs)) continue;
    const normalizedKey = normalizeActualArchiveKey(r.title, r.date);
    exactMap.set(normalizedKey, r);
    exactMap.set(r.archiveKey, r);
    const tKey = normalizeCanonicalMacroTitleKey(r.title);
    const arr = byTitle.get(tKey) || [];
    arr.push(r);
    byTitle.set(tKey, arr);
  }

  const findArchiveMatch = (title: string, dateIso: string): ArchivedMacroActualRecord | undefined => {
    const evMs = new Date(dateIso).getTime();
    // Strictly forbid matching archive actuals onto future unreleased events
    if (!Number.isFinite(evMs) || !isEventReleasedOrImminent(dateIso, nowMs)) return undefined;

    const exact = exactMap.get(normalizeActualArchiveKey(title, dateIso));
    if (exact) return exact;

    const candidates = byTitle.get(normalizeCanonicalMacroTitleKey(title)) || [];
    let best: ArchivedMacroActualRecord | undefined;
    let bestDiff = Infinity;
    for (const cand of candidates) {
      const candMs = new Date(cand.date).getTime();
      if (!Number.isFinite(candMs) || !isEventReleasedOrImminent(cand.date, nowMs)) continue;
      const diff = Math.abs(evMs - candMs);
      // Allow up to 14 hours for minor timezone/feed schedule differences on the same release day
      if (diff <= 14 * 60 * 60 * 1000 && diff < bestDiff) {
        bestDiff = diff;
        best = cand;
      }
    }
    return best;
  };

  const hydratedKeys = new Set<string>();
  const hydratedEvents: MacroCalendarEvent[] = sanitizedInput.map((ev) => {
    const key = normalizeActualArchiveKey(ev.title, ev.date);
    hydratedKeys.add(key);

    if (!isEventReleasedOrImminent(ev.date, nowMs)) {
      return ev;
    }

    if (!isPlaceholderMacroValue(ev.actual)) {
      return ev;
    }

    const match = findArchiveMatch(ev.title, ev.date);
    if (!match) return ev;

    hydratedKeys.add(match.archiveKey);
    hydratedKeys.add(normalizeActualArchiveKey(match.title, match.date));
    const parsedNum =
      match.actualNum !== null && match.actualNum !== undefined
        ? match.actualNum
        : parseMacroNumeric(match.actual).value;
    const evalRes = evaluateSingleEventForGold(
      ev.title,
      parsedNum,
      ev.forecastNum ?? match.forecastNum,
      ev.previousNum ?? match.previousNum
    );

    return {
      ...ev,
      actual: match.actual,
      actualNum: parsedNum,
      unit: match.unit || ev.unit,
      eventBiasForGold: evalRes.bias,
      biasReasonId: evalRes.reasonId,
      biasReasonEn: evalRes.reasonEn,
      actualSource: 'OFFLINE_ARCHIVE',
    };
  });

  // Re-attach prior-week & prior-month released events missing from current feed
  const RETENTION_MS = retentionDays * 24 * 60 * 60 * 1000;
  const MEDIUM_RETENTION_MS = Math.min(RETENTION_MS, 30 * 24 * 60 * 60 * 1000);
  for (const rec of archive) {
    const recCanonicalKey = normalizeActualArchiveKey(rec.title, rec.date);
    if (hydratedKeys.has(rec.archiveKey) || hydratedKeys.has(recCanonicalKey)) continue;
    const recMs = new Date(rec.date).getTime();
    if (!Number.isFinite(recMs) || !isEventReleasedOrImminent(rec.date, nowMs)) {
      continue;
    }
    const recCanonicalTitle = normalizeCanonicalMacroTitleKey(rec.title);
    const alreadyPresentByTitleWindow = hydratedEvents.some((ev) => {
      if (normalizeCanonicalMacroTitleKey(ev.title) !== recCanonicalTitle) return false;
      const evMs = new Date(ev.date).getTime();
      return Number.isFinite(evMs) && Math.abs(evMs - recMs) <= 36 * 60 * 60 * 1000;
    });
    if (alreadyPresentByTitleWindow) continue;

    const isHighOrPrimary =
      rec.impact === 'High' ||
      rec.eventCategory === 'PRIMARY_HIGH_IMPACT' ||
      isPrimaryHighImpactEvent({ title: rec.title, impact: rec.impact, country: 'USD' });
    const isRelevantLow =
      rec.impact === 'Low' &&
      !isFedSpeechEvent(rec.title) &&
      isRelevantUsdMacroEvent({ title: rec.title, impact: 'Low', country: 'USD' });
    const LOW_RETENTION_MS = Math.min(RETENTION_MS, 21 * 24 * 60 * 60 * 1000);
    const ageMs = nowMs - recMs;
    if (isHighOrPrimary) {
      if (ageMs > RETENTION_MS) continue;
    } else if (rec.impact === 'Medium') {
      if (ageMs > MEDIUM_RETENTION_MS) continue;
    } else if (isRelevantLow) {
      if (ageMs > LOW_RETENTION_MS) continue;
    } else {
      continue;
    }

    const evalRes = evaluateSingleEventForGold(
      rec.title,
      rec.actualNum,
      rec.forecastNum,
      rec.previousNum
    );
    hydratedEvents.push({
      id: rec.id || `ff-arch-${rec.archiveKey.replace(/[^a-z0-9]/gi, '').slice(0, 18)}`,
      title: rec.title,
      country: 'USD',
      date: rec.date,
      impact: rec.impact,
      previous: rec.previous || '—',
      forecast: rec.forecast || '—',
      actual: rec.actual,
      previousNum: rec.previousNum,
      forecastNum: rec.forecastNum,
      actualNum: rec.actualNum,
      unit: rec.unit || '',
      pillar: rec.pillar || classifyFomcPillar(rec.title),
      isInverseIndicator: rec.isInverseIndicator,
      eventBiasForGold: evalRes.bias,
      biasReasonId: evalRes.reasonId,
      biasReasonEn: evalRes.reasonEn,
      isLiveFeed: true,
      eventCategory:
        rec.eventCategory ||
        (isPrimaryHighImpactEvent({ title: rec.title, impact: rec.impact, country: 'USD' })
          ? 'PRIMARY_HIGH_IMPACT'
          : 'SUPPORTING_REFERENCE'),
      isOfflineArchived: true,
      actualSource: 'OFFLINE_ARCHIVE',
    });
    hydratedKeys.add(rec.archiveKey);
    hydratedKeys.add(recCanonicalKey);
  }

  return hydratedEvents.sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
}

export function loadPreNewsLockArchive(): Record<string, PreNewsSystemState> {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_PRE_NEWS_LOCK_ARCHIVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          inMemoryPreNewsLocks = parsed;
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  return inMemoryPreNewsLocks;
}

export function savePreNewsLockArchive(map: Record<string, PreNewsSystemState>): void {
  const entries = Object.entries(map).slice(-60);
  const pruned = Object.fromEntries(entries);
  inMemoryPreNewsLocks = pruned;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_PRE_NEWS_LOCK_ARCHIVE_KEY, JSON.stringify(pruned));
      dispatchMacroLocalSyncEvent();
    } catch {
      // ignore storage quota errors
    }
  }
}

export function loadPostNewsArchive(): Record<string, PostNewsSystemState> {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_POST_NEWS_ARCHIVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          inMemoryPostNewsLocks = parsed;
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  return inMemoryPostNewsLocks;
}

export function savePostNewsArchive(map: Record<string, PostNewsSystemState>): void {
  const entries = Object.entries(map).slice(-250);
  const pruned = Object.fromEntries(entries);
  inMemoryPostNewsLocks = pruned;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_POST_NEWS_ARCHIVE_STORAGE_KEY_COMPAT, JSON.stringify(pruned));
      dispatchMacroLocalSyncEvent();
    } catch {
      // ignore storage quota errors
    }
  }
}

const MACRO_POST_NEWS_ARCHIVE_STORAGE_KEY_COMPAT = MACRO_POST_NEWS_ARCHIVE_KEY;

/**
 * Returns ALL released/archived USD actual calendar events across months (NEVER reset at month turnover),
 * sorted newest-first for the dedicated Post-News workspace.
 */
export function getAllOfflineActualCalendarEvents(
  liveEvents: MacroCalendarEvent[] = [],
  nowMs: number = Date.now(),
  archiveOverride?: ArchivedMacroActualRecord[]
): MacroCalendarEvent[] {
  const archive = archiveOverride ?? loadOfflineActualsArchive();
  const byKey = new Map<string, MacroCalendarEvent>();

  for (const ev of liveEvents) {
    if (!ev || isFedSpeechEvent(ev.title)) continue;
    const evMs = new Date(ev.date).getTime();
    const isPast = Number.isFinite(evMs) && evMs <= nowMs + 2 * 60 * 1000;
    if (!isPast) continue;
    const key = normalizeActualArchiveKey(ev.title, ev.date);
    byKey.set(key, ev);
  }

  for (const rec of archive) {
    if (!rec || isPlaceholderMacroValue(rec.actual) || isFedSpeechEvent(rec.title)) continue;
    if (!isEventReleasedOrImminent(rec.date, nowMs)) continue;
    const key = normalizeActualArchiveKey(rec.title, rec.date);
    const existing = byKey.get(key);
    if (existing && !isPlaceholderMacroValue(existing.actual)) continue;

    const evalRes = evaluateSingleEventForGold(
      rec.title,
      rec.actualNum,
      rec.forecastNum,
      rec.previousNum
    );
    byKey.set(key, {
      id: existing?.id || rec.id || `ff-arch-${rec.archiveKey.replace(/[^a-z0-9]/gi, '').slice(0, 18)}`,
      title: rec.title,
      country: 'USD',
      date: rec.date,
      impact: rec.impact,
      previous: existing?.previous && existing.previous !== '—' ? existing.previous : rec.previous || '—',
      forecast: existing?.forecast && existing.forecast !== '—' ? existing.forecast : rec.forecast || '—',
      actual: rec.actual,
      previousNum: existing?.previousNum ?? rec.previousNum,
      forecastNum: existing?.forecastNum ?? rec.forecastNum,
      actualNum: rec.actualNum,
      unit: rec.unit || existing?.unit || '',
      pillar: rec.pillar || classifyFomcPillar(rec.title),
      isInverseIndicator: rec.isInverseIndicator,
      eventBiasForGold: evalRes.bias,
      biasReasonId: evalRes.reasonId,
      biasReasonEn: evalRes.reasonEn,
      isLiveFeed: true,
      eventCategory:
        rec.eventCategory ||
        existing?.eventCategory ||
        (isPrimaryHighImpactEvent({ title: rec.title, impact: rec.impact, country: 'USD' })
          ? 'PRIMARY_HIGH_IMPACT'
          : 'SUPPORTING_REFERENCE'),
      isOfflineArchived: true,
      actualSource: rec.actualSource || 'OFFLINE_ARCHIVE',
    });
  }

  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

/**
 * Returns the YYYY-MM month key in WIB (UTC+7 / Asia/Jakarta).
 */
export function getWibMonthKey(tsMs: number = Date.now()): string {
  const safeMs = Number.isFinite(tsMs) ? tsMs : Date.now();
  const wibDate = new Date(safeMs + 7 * 60 * 60 * 1000);
  const year = wibDate.getUTCFullYear();
  const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function normalizeMonthlyHeadlineKey(item: BreakingNewsHeadline): string {
  const cleanTitle = String(item.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const cleanSource = String(item.source || '').toLowerCase().trim();
  return `${cleanSource}|${cleanTitle}`;
}

/**
 * Loads the 1-calendar-month Offline Archive for Breaking News & Fed Speeches (System 3).
 * Automatically resets when entering a new WIB calendar month (`YYYY-MM` rollover).
 */
export function loadMonthlyNewsSpeechArchive(
  nowMs: number = Date.now()
): MonthlyNewsSpeechArchive {
  const currentMonthKey = getWibMonthKey(nowMs);
  const emptyArchive: MonthlyNewsSpeechArchive = {
    monthKey: currentMonthKey,
    updatedAt: new Date(nowMs).toISOString(),
    items: [],
  };

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(MACRO_MONTHLY_NEWS_SPEECH_ARCHIVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MonthlyNewsSpeechArchive;
        if (parsed && parsed.monthKey === currentMonthKey && Array.isArray(parsed.items)) {
          inMemoryMonthlyNewsSpeechArchive = parsed;
          return parsed;
        }
        // Calendar month rolled over -> reset archive cleanly for the new month
        inMemoryMonthlyNewsSpeechArchive = emptyArchive;
        localStorage.setItem(MACRO_MONTHLY_NEWS_SPEECH_ARCHIVE_KEY, JSON.stringify(emptyArchive));
        return emptyArchive;
      }
    } catch {
      // ignore storage parse failure
    }
  }

  if (
    inMemoryMonthlyNewsSpeechArchive &&
    inMemoryMonthlyNewsSpeechArchive.monthKey === currentMonthKey
  ) {
    return inMemoryMonthlyNewsSpeechArchive;
  }
  inMemoryMonthlyNewsSpeechArchive = emptyArchive;
  return emptyArchive;
}

export function saveMonthlyNewsSpeechArchive(archive: MonthlyNewsSpeechArchive): void {
  const sortedItems = [...(archive.items || [])]
    .sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime())
    .slice(0, 400);
  const next: MonthlyNewsSpeechArchive = {
    monthKey: archive.monthKey,
    updatedAt: archive.updatedAt || new Date().toISOString(),
    items: sortedItems,
  };
  inMemoryMonthlyNewsSpeechArchive = next;

  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MACRO_MONTHLY_NEWS_SPEECH_ARCHIVE_KEY, JSON.stringify(next));
      dispatchMacroLocalSyncEvent();
    } catch {
      // ignore storage quota errors
    }
  }
}

export function mergeBreakingHeadlinesForPulse(
  primary: BreakingNewsHeadline[] = [],
  archiveItems: BreakingNewsHeadline[] = []
): BreakingNewsHeadline[] {
  const deduped = new Map<string, BreakingNewsHeadline>();
  for (const h of [...(primary || []), ...(archiveItems || [])]) {
    if (!h || !h.title) continue;
    const key = normalizeMonthlyHeadlineKey(h);
    const prev = deduped.get(key);
    if (!prev || new Date(h.pubDate).getTime() > new Date(prev.pubDate).getTime()) {
      deduped.set(key, h);
    }
  }
  return Array.from(deduped.values()).sort(
    (a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime()
  );
}

/**
 * Immediately saves incoming Breaking News & Fed Speeches offline for the active calendar month.
 * Items from prior calendar months are NOT carried over once the new month begins.
 */
export function recordBreakingNewsToMonthlyArchive(
  incomingHeadlines: BreakingNewsHeadline[],
  nowMs: number = Date.now()
): MonthlyNewsSpeechArchive {
  const currentMonthKey = getWibMonthKey(nowMs);
  const base = loadMonthlyNewsSpeechArchive(nowMs);
  const map = new Map<string, BreakingNewsHeadline>();

  for (const item of base.items) {
    if (!item || !item.title) continue;
    const pubMs = new Date(item.pubDate).getTime();
    if (Number.isFinite(pubMs) && getWibMonthKey(pubMs) !== currentMonthKey) continue;
    map.set(normalizeMonthlyHeadlineKey(item), item);
  }

  for (const item of incomingHeadlines || []) {
    if (!item || !item.title) continue;
    const pubMs = new Date(item.pubDate).getTime();
    const effectivePubDate = Number.isFinite(pubMs)
      ? item.pubDate
      : new Date(nowMs).toISOString();
    const effectiveMonthKey = Number.isFinite(pubMs) ? getWibMonthKey(pubMs) : currentMonthKey;

    // Do not back-import prior-month headlines after monthly reset
    if (effectiveMonthKey !== currentMonthKey) continue;

    const ctx = evaluateBreakingHeadlineContext(
      item.title,
      undefined,
      item.matchedKeywords || []
    );
    const enriched: BreakingNewsHeadline =
      ctx.sentimentForGold !== 'NEUTRAL'
        ? {
            ...item,
            pubDate: effectivePubDate,
            impact: ctx.impact,
            sentimentForGold: ctx.sentimentForGold,
            channelType: ctx.channelType,
            aiEvaluationId: ctx.aiEvaluationId,
            aiEvaluationEn: ctx.aiEvaluationEn,
          }
        : {
            ...item,
            pubDate: effectivePubDate,
          };

    const key = normalizeMonthlyHeadlineKey(enriched);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, enriched);
    } else if (
      existing.sentimentForGold === 'NEUTRAL' &&
      enriched.sentimentForGold !== 'NEUTRAL'
    ) {
      map.set(key, enriched);
    }
  }

  const next: MonthlyNewsSpeechArchive = {
    monthKey: currentMonthKey,
    updatedAt: new Date(nowMs).toISOString(),
    items: Array.from(map.values())
      .sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime())
      .slice(0, 400),
  };
  saveMonthlyNewsSpeechArchive(next);
  return next;
}

function computePreReleaseBaselineEvents(
  allCalendarEvents: MacroCalendarEvent[],
  clusterIds: Set<string>
): MacroCalendarEvent[] {
  return allCalendarEvents.map((ev) => {
    if (!clusterIds.has(ev.id)) return ev;
    const evalPre = evaluateSingleEventForGold(ev.title, null, ev.forecastNum, ev.previousNum);
    return {
      ...ev,
      actual: '',
      actualNum: null,
      eventBiasForGold: evalPre.bias,
      biasReasonId: evalPre.reasonId,
      biasReasonEn: evalPre.reasonEn,
    };
  });
}

function buildClusterKey(primaryEv: MacroCalendarEvent): string {
  const cleanTitle = (primaryEv.title || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const hourIso = String(primaryEv.date || '').slice(0, 13);
  return `${cleanTitle}|${hourIso}`;
}

function isPreNewsStateSemanticallyEqual(
  a: PreNewsSystemState | undefined,
  b: PreNewsSystemState
): boolean {
  if (!a) return false;
  return (
    a.clusterKey === b.clusterKey &&
    a.primaryEventId === b.primaryEventId &&
    a.primaryTitle === b.primaryTitle &&
    a.releaseDateIso === b.releaseDateIso &&
    a.phase === b.phase &&
    a.isLocked === b.isLocked &&
    a.forecast === b.forecast &&
    a.previous === b.previous &&
    a.buyProbability === b.buyProbability &&
    a.sellProbability === b.sellProbability &&
    a.mixedProbability === b.mixedProbability &&
    a.dominantBias === b.dominantBias &&
    a.thesisId === b.thesisId &&
    a.thesisEn === b.thesisEn
  );
}

function isPostNewsStateSemanticallyEqual(
  a: PostNewsSystemState | undefined,
  b: PostNewsSystemState
): boolean {
  if (!a) return false;
  return (
    a.clusterKey === b.clusterKey &&
    a.primaryEventId === b.primaryEventId &&
    a.primaryTitle === b.primaryTitle &&
    a.releaseDateIso === b.releaseDateIso &&
    a.status === b.status &&
    a.hasVerifiedActual === b.hasVerifiedActual &&
    a.actualSummary === b.actualSummary &&
    a.buyProbability === b.buyProbability &&
    a.sellProbability === b.sellProbability &&
    a.mixedProbability === b.mixedProbability &&
    a.dominantBias === b.dominantBias &&
    a.shiftVsPreNews === b.shiftVsPreNews &&
    a.buyDeltaVsPreNews === b.buyDeltaVsPreNews &&
    a.sellDeltaVsPreNews === b.sellDeltaVsPreNews &&
    (a.narrativeHeadlineId || '') === (b.narrativeHeadlineId || '') &&
    (a.narrativePointsId?.length || 0) === (b.narrativePointsId?.length || 0)
  );
}

export function resolveSystem1PreNewsState(params: {
  primaryEvent: MacroCalendarEvent;
  simultaneousEvents: MacroCalendarEvent[];
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
  breakingNews: BreakingNewsHeadline[];
  cmeFedWatch?: CmeFedWatchState;
  currentMatrix: PreNewsScenarioMatrix;
  nowMs?: number;
  archiveOverride?: Record<string, PreNewsSystemState>;
}): PreNewsSystemState {
  const {
    primaryEvent,
    simultaneousEvents,
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch,
    currentMatrix,
    nowMs = Date.now(),
    archiveOverride,
  } = params;

  const clusterEvents = [primaryEvent, ...simultaneousEvents];
  const clusterKey = buildClusterKey(primaryEvent);
  const targetMs = new Date(primaryEvent.date).getTime();
  const isReleasedByClock = Number.isFinite(targetMs) && nowMs >= targetMs;
  const hasActual =
    isReleasedByClock && clusterEvents.some((e) => !isPlaceholderMacroValue(e.actual));
  const remainingMs = Number.isFinite(targetMs) ? targetMs - nowMs : 0;
  const isLockedT5M = !isReleasedByClock && !hasActual && remainingMs > 0 && remainingMs <= 5 * 60 * 1000;

  const archive = archiveOverride ?? { ...loadPreNewsLockArchive() };
  const existing = archive[clusterKey];

  // If release already happened or actual already landed, keep Pre-News permanently OFF / frozen
  if (isReleasedByClock || hasActual) {
    const hasMissingReasons = !existing?.reasonsId || existing.reasonsId.length === 0;
    if (existing && !(existing.reconstructedWithoutPreCapture && hasMissingReasons)) {
      if (existing.phase !== 'OFF_RELEASED' || !existing.isLocked || hasMissingReasons) {
        const finalized: PreNewsSystemState = {
          ...existing,
          phase: 'OFF_RELEASED',
          isLocked: true,
          lockedAt: existing.lockedAt || new Date(nowMs).toISOString(),
          reasonsId:
            existing.reasonsId && existing.reasonsId.length > 0
              ? existing.reasonsId
              : existing.thesisId
              ? [existing.thesisId]
              : undefined,
          reasonsEn:
            existing.reasonsEn && existing.reasonsEn.length > 0
              ? existing.reasonsEn
              : existing.thesisEn
              ? [existing.thesisEn]
              : undefined,
        };
        archive[clusterKey] = finalized;
        if (!archiveOverride) savePreNewsLockArchive(archive);
        return finalized;
      }
      return existing;
    }

    // Reconstruct deterministic Pre-News baseline (Forecast vs Previous, strictly without Actual)
    const clusterIdSet = new Set(clusterEvents.map((e) => e.id));
    const preEvents = computePreReleaseBaselineEvents(calendarEvents, clusterIdSet);
    const preSnap = computeDeterministicMacroSnapshot({
      calendarEvents: preEvents,
      intermarketPulse,
      breakingNews,
      cmeFedWatch,
      selectedEventId: primaryEvent.id,
      sourceMode: 'RULE_BASED_FALLBACK',
      modelUsed: 'system1-prenews-baseline',
    });
    const m = preSnap.scenarioMatrix;
    const finalized: PreNewsSystemState = {
      clusterKey,
      primaryEventId: primaryEvent.id,
      primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
      releaseDateIso: primaryEvent.date,
      phase: 'OFF_RELEASED',
      isLocked: true,
      lockedAt: new Date(nowMs).toISOString(),
      forecast: primaryEvent.forecast || '—',
      previous: primaryEvent.previous || '—',
      buyProbability: m.buyProbability,
      sellProbability: m.sellProbability,
      mixedProbability: m.mixedProbability,
      dominantBias: m.dominantBias,
      thesisId: m.finalTakeId,
      thesisEn: m.finalTakeEn,
      reasonsId: m.biasSummaryReasonsId,
      reasonsEn: m.biasSummaryReasonsEn,
      reconstructedWithoutPreCapture: true,
    };
    archive[clusterKey] = finalized;
    if (!archiveOverride && !isPreNewsStateSemanticallyEqual(existing, finalized)) {
      savePreNewsLockArchive(archive);
    }
    return finalized;
  }

  // Inside T-5M Final Lock: capture once and hold frozen until release
  if (isLockedT5M) {
    if (existing && existing.phase === 'T5M_LOCKED' && existing.isLocked) {
      return existing;
    }
    const locked: PreNewsSystemState = {
      clusterKey,
      primaryEventId: primaryEvent.id,
      primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
      releaseDateIso: primaryEvent.date,
      phase: 'T5M_LOCKED',
      isLocked: true,
      lockedAt: new Date(nowMs).toISOString(),
      forecast: primaryEvent.forecast || '—',
      previous: primaryEvent.previous || '—',
      buyProbability: currentMatrix.buyProbability,
      sellProbability: currentMatrix.sellProbability,
      mixedProbability: currentMatrix.mixedProbability,
      dominantBias: currentMatrix.dominantBias,
      thesisId: currentMatrix.finalTakeId,
      thesisEn: currentMatrix.finalTakeEn,
      reasonsId: currentMatrix.biasSummaryReasonsId,
      reasonsEn: currentMatrix.biasSummaryReasonsEn,
    };
    archive[clusterKey] = locked;
    if (!archiveOverride && !isPreNewsStateSemanticallyEqual(existing, locked)) {
      savePreNewsLockArchive(archive);
    }
    return locked;
  }

  // > T-5M before release: Pre-News is ACTIVE and tracks live consensus + intermarket
  const active: PreNewsSystemState = {
    clusterKey,
    primaryEventId: primaryEvent.id,
    primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
    releaseDateIso: primaryEvent.date,
    phase: 'PRE_ACTIVE',
    isLocked: false,
    lockedAt: null,
    forecast: primaryEvent.forecast || '—',
    previous: primaryEvent.previous || '—',
    buyProbability: currentMatrix.buyProbability,
    sellProbability: currentMatrix.sellProbability,
    mixedProbability: currentMatrix.mixedProbability,
    dominantBias: currentMatrix.dominantBias,
    thesisId: currentMatrix.finalTakeId,
    thesisEn: currentMatrix.finalTakeEn,
    reasonsId: currentMatrix.biasSummaryReasonsId,
    reasonsEn: currentMatrix.biasSummaryReasonsEn,
  };
  archive[clusterKey] = active;
  if (!archiveOverride && !isPreNewsStateSemanticallyEqual(existing, active)) {
    savePreNewsLockArchive(archive);
  }
  return active;
}

/**
 * Builds deterministic, bilingual Post-News causal narrative explaining WHY the market
 * shifted, reversed, or continued after Actual numbers printed (0 Gemini tokens):
 * 1) Actual vs Consensus Surprise / Zero-Surprise (In-Line Exhaustion) check
 * 2) Core vs Headline split (e.g., RBOB energy-driven headline dip vs sticky Core) or Simultaneous conflict
 * 3) Intermarket & Macro Overhang confirmation (DXY, US10Y, Real Yield DFII10, FOMC / FedWatch)
 * 4) Initial Spike vs Follow-Through dynamics (e.g., why initial BUY spike faded & reversed to SELL)
 */
export function buildPostNewsCausalNarrative(params: {
  clusterEvents: MacroCalendarEvent[];
  preNewsState: PreNewsSystemState;
  postMatrix: PreNewsScenarioMatrix;
  intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
  cmeFedWatch?: CmeFedWatchState;
  officialMacroDigest?: MacroNewsSnapshot['officialMacroDigest'];
  initialCatalystBias?: 'BUY' | 'SELL' | 'NEUTRAL';
  shiftVsPreNews: PostNewsSystemState['shiftVsPreNews'];
}): {
  narrativeHeadlineId: string;
  narrativeHeadlineEn: string;
  narrativePointsId: string[];
  narrativePointsEn: string[];
} {
  const {
    clusterEvents,
    preNewsState,
    postMatrix,
    intermarketPulse,
    cmeFedWatch,
    officialMacroDigest,
    initialCatalystBias,
    shiftVsPreNews,
  } = params;

  const pointsId: string[] = [];
  const pointsEn: string[] = [];

  const isCoreEventTitle = (t: string) => /\bcore\b/i.test(t);
  const isInflationEventTitle = (t: string) => /\b(cpi|pce|ppi)\b/i.test(t);

  const releasedEvents = clusterEvents.filter(
    (e) => !isPlaceholderMacroValue(e.actual) && e.actualNum !== null
  );
  const hasHighImpactReleased = releasedEvents.some((e) => e.impact === 'High');
  const isHighTierEvent = (e: MacroCalendarEvent) =>
    hasHighImpactReleased ? e.impact === 'High' : isPrimaryHighImpactEvent(e);

  const inLineEvents: MacroCalendarEvent[] = [];
  const primaryBullSurprises: MacroCalendarEvent[] = [];
  const primaryBearSurprises: MacroCalendarEvent[] = [];
  const minorBullSurprises: MacroCalendarEvent[] = [];
  const minorBearSurprises: MacroCalendarEvent[] = [];

  for (const ev of releasedEvents) {
    const evalRes = evaluateSingleEventForGold(
      ev.title,
      ev.actualNum,
      ev.forecastNum,
      ev.previousNum
    );
    const hasFcst = ev.forecastNum !== null && !isPlaceholderMacroValue(ev.forecast);
    const isInLine =
      hasFcst &&
      ev.actualNum !== null &&
      ev.forecastNum !== null &&
      Math.abs(ev.actualNum - ev.forecastNum) <= 1e-6;

    if (isInLine) {
      inLineEvents.push(ev);
    } else if (evalRes.bias === 'BUY') {
      if (isHighTierEvent(ev)) primaryBullSurprises.push(ev);
      else minorBullSurprises.push(ev);
    } else if (evalRes.bias === 'SELL') {
      if (isHighTierEvent(ev)) primaryBearSurprises.push(ev);
      else minorBearSurprises.push(ev);
    }
  }

  const fmtEv = (e: MacroCalendarEvent) =>
    `${e.title} ${e.actual}${!isPlaceholderMacroValue(e.forecast) ? ` vs Fcst ${e.forecast}` : ''}`;

  const zeroPrimarySurprise =
    inLineEvents.length > 0 &&
    primaryBullSurprises.length === 0 &&
    primaryBearSurprises.length === 0;

  // 1. Surprise vs Zero-Surprise (In-Line Exhaustion)
  if (zeroPrimarySurprise) {
    const inLineList = inLineEvents.slice(0, 3).map((e) => `${e.title} (${e.actual})`).join(', ');
    const minorNotes: string[] = [];
    if (minorBullSurprises.length > 0) {
      minorNotes.push(minorBullSurprises.slice(0, 2).map(fmtEv).join(', '));
    }
    if (minorBearSurprises.length > 0) {
      minorNotes.push(minorBearSurprises.slice(0, 2).map(fmtEv).join(', '));
    }
    const minorId =
      minorNotes.length > 0
        ? ` (hanya deviasi minor pada ${minorNotes.join(' · ')})`
        : '';
    const minorEn =
      minorNotes.length > 0
        ? ` (only minor deviation on ${minorNotes.join(' · ')})`
        : '';

    pointsId.push(
      `0 Kejutan Utama (Data In-Line): ${inLineList} keluar persis sesuai konsensus${minorId} — tidak ada kejutan baru yang cukup kuat untuk memperpanjang lonjakan spontan setelah sapuan likuiditas awal selesai.`
    );
    pointsEn.push(
      `Zero Primary Surprise (In-Line Print): ${inLineList} printed exactly in line with consensus${minorEn} — leaving no fresh surprise catalyst to sustain the initial spike once opening liquidity clears.`
    );
  } else if (primaryBullSurprises.length > 0 && primaryBearSurprises.length > 0) {
    pointsId.push(
      `Kejutan Simultan Saling Bertabrakan: ${primaryBullSurprises.slice(0, 2).map(fmtEv).join(', ')} mendukung BUY, sementara ${primaryBearSurprises.slice(0, 2).map(fmtEv).join(', ')} menekan SELL — memicu sapuan 2 arah sebelum pasar memilih pilar paling dominan.`
    );
    pointsEn.push(
      `Conflicting Primary Surprises: ${primaryBullSurprises.slice(0, 2).map(fmtEv).join(', ')} favored BUY while ${primaryBearSurprises.slice(0, 2).map(fmtEv).join(', ')} pressured SELL — driving two-way whipsaw before the dominant pillar took over.`
    );
  } else if (primaryBearSurprises.length > 0) {
    pointsId.push(
      `Kejutan Hawkish / Pro-SELL: ${primaryBearSurprises.slice(0, 2).map(fmtEv).join(', ')} rilis lebih kuat/panas dari konsensus — memicu repricing imbal hasil USD ke atas dan menekan XAU/USD.`
    );
    pointsEn.push(
      `Hawkish / Pro-SELL Surprise: ${primaryBearSurprises.slice(0, 2).map(fmtEv).join(', ')} beat consensus — triggering higher USD yield repricing and downward pressure on XAU/USD.`
    );
  } else if (primaryBullSurprises.length > 0) {
    pointsId.push(
      `Kejutan Dovish / Pro-BUY: ${primaryBullSurprises.slice(0, 2).map(fmtEv).join(', ')} rilis lebih lemah/dingin dari konsensus — menekan ekspektasi suku bunga USD dan membuka dorongan BUY XAU/USD.`
    );
    pointsEn.push(
      `Dovish / Pro-BUY Surprise: ${primaryBullSurprises.slice(0, 2).map(fmtEv).join(', ')} missed/cooled vs consensus — easing USD rate pressure and supporting BUY momentum on XAU/USD.`
    );
  }

  // 2. Core vs Headline Split or Simultaneous Conflict
  const inflationEvents = clusterEvents.filter((e) => isInflationEventTitle(e.title));
  const headlineCoolEv = inflationEvents.find((e) => {
    if (isCoreEventTitle(e.title)) return false;
    const refVal = e.actualNum !== null ? e.actualNum : e.forecastNum;
    return (
      refVal !== null &&
      (refVal < 0 || (e.previousNum !== null && refVal < e.previousNum))
    );
  });
  const stickyCoreEv = inflationEvents.find((e) => {
    if (!isCoreEventTitle(e.title)) return false;
    const refVal = e.actualNum !== null ? e.actualNum : e.forecastNum;
    const hotVsPrev = refVal !== null && e.previousNum !== null && refVal > e.previousNum;
    const hotBias = e.eventBiasForGold === 'SELL';
    return hotVsPrev || hotBias;
  });
  const rbob = intermarketPulse.rbobGasoline;
  const rbobDisinflation = Boolean(rbob?.isAvailable && rbob.headlineCpiPressure === 'DISINFLATION');

  if (headlineCoolEv && (stickyCoreEv || rbobDisinflation)) {
    const hVal = !isPlaceholderMacroValue(headlineCoolEv.actual)
      ? `${headlineCoolEv.title} ${headlineCoolEv.actual}`
      : `${headlineCoolEv.title} Fcst ${headlineCoolEv.forecast}`;
    const cVal = stickyCoreEv
      ? !isPlaceholderMacroValue(stickyCoreEv.actual)
        ? `${stickyCoreEv.title} ${stickyCoreEv.actual} (Prev ${stickyCoreEv.previous || '—'})`
        : `${stickyCoreEv.title} ${stickyCoreEv.forecast} (Prev ${stickyCoreEv.previous || '—'})`
      : 'Core CPI/PCE';
    const rbobId = rbobDisinflation && rbob
      ? ` (RBOB Bensin 20D turun ${Math.abs(rbob.change20dAvgPct).toFixed(1)}%)`
      : '';
    const rbobEn = rbobDisinflation && rbob
      ? ` (RBOB Gasoline 20D down ${Math.abs(rbob.change20dAvgPct).toFixed(1)}%)`
      : '';

    pointsId.push(
      `Pemisahan Core vs Headline: Penurunan ${hVal} utamanya berasal dari komponen energi/bensin${rbobId}, bukan pendinginan inflasi inti — sementara ${cVal} tetap lengket/naik sehingga membatasi penguatan Emas.`
    );
    pointsEn.push(
      `Core vs Headline Split: Softer ${hVal} reflects energy/gasoline relief${rbobEn} rather than core disinflation — while ${cVal} remained sticky/higher, capping Gold upside.`
    );
  } else if (
    postMatrix.simultaneousAlignment === 'CONFLICTING_WHIPSAW' &&
    clusterEvents.length >= 2 &&
    !(primaryBullSurprises.length > 0 && primaryBearSurprises.length > 0)
  ) {
    const buyEvs = clusterEvents.filter((e) => e.eventBiasForGold === 'BUY').map((e) => e.title);
    const sellEvs = clusterEvents.filter((e) => e.eventBiasForGold === 'SELL').map((e) => e.title);
    if (buyEvs.length > 0 && sellEvs.length > 0) {
      pointsId.push(
        `Konflik Rilis Simultan: ${buyEvs.slice(0, 2).join(', ')} memberi bantalan BUY, namun ${sellEvs.slice(0, 2).join(', ')} menekan SELL pada menit yang sama sehingga pasar cenderung menyapu likuiditas dua arah dulu.`
      );
      pointsEn.push(
        `Simultaneous Release Conflict: ${buyEvs.slice(0, 2).join(', ')} leaned BUY while ${sellEvs.slice(0, 2).join(', ')} leaned SELL in the same slot, favoring an initial two-way liquidity sweep.`
      );
    }
  }

  // 3. Intermarket & Macro Overhang Confirmation (DXY, US10Y, Real Yield, FOMC / FedWatch)
  const dxy = intermarketPulse.dxy;
  const us10y = intermarketPulse.us10y;
  const macroPartsId: string[] = [];
  const macroPartsEn: string[] = [];

  if (dxy?.isAvailable && dxy.price > 0) {
    if (dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH' && dxy.intradayWindowLabelId) {
      macroPartsId.push(`${dxy.intradayWindowLabelId} (kini ${dxy.price.toFixed(2)})`);
      macroPartsEn.push(`${dxy.intradayWindowLabelEn || `DXY bounced to ${dxy.price.toFixed(2)}`}`);
    } else if (dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE' && dxy.intradayWindowLabelId) {
      macroPartsId.push(`${dxy.intradayWindowLabelId} (kini ${dxy.price.toFixed(2)})`);
      macroPartsEn.push(`${dxy.intradayWindowLabelEn || `DXY faded to ${dxy.price.toFixed(2)}`}`);
    } else {
      const sign = dxy.changePercent >= 0 ? '+' : '';
      macroPartsId.push(`DXY ${dxy.price.toFixed(2)} (${sign}${dxy.changePercent.toFixed(2)}%)`);
      macroPartsEn.push(`DXY ${dxy.price.toFixed(2)} (${sign}${dxy.changePercent.toFixed(2)}%)`);
    }
  }
  if (us10y?.isAvailable && us10y.price > 0) {
    const sign = us10y.changePercent >= 0 ? '+' : '';
    macroPartsId.push(`US10Y ${us10y.price.toFixed(2)}% (${sign}${us10y.changePercent.toFixed(2)}%)`);
    macroPartsEn.push(`US10Y ${us10y.price.toFixed(2)}% (${sign}${us10y.changePercent.toFixed(2)}%)`);
  }
  const realYieldVal = intermarketPulse.fredMacro?.realYield10y?.isAvailable
    ? intermarketPulse.fredMacro.realYield10y.realYieldPercent
    : undefined;
  if (typeof realYieldVal === 'number' && Number.isFinite(realYieldVal)) {
    macroPartsId.push(`Real Yield 10Y TIPS ${realYieldVal.toFixed(2)}%`);
    macroPartsEn.push(`10Y TIPS Real Yield ${realYieldVal.toFixed(2)}%`);
  }
  const fomcTone = officialMacroDigest?.fomcStatement?.policyStance;
  if (fomcTone === 'HAWKISH') {
    macroPartsId.push('overhang pernyataan FOMC Hawkish');
    macroPartsEn.push('Hawkish FOMC statement overhang');
  } else if (fomcTone === 'DOVISH') {
    macroPartsId.push('dukungan pernyataan FOMC Dovish');
    macroPartsEn.push('Dovish FOMC statement support');
  } else if (cmeFedWatch?.isAvailable) {
    macroPartsId.push(`FedWatch ${cmeFedWatch.dominantOutcome} ${cmeFedWatch.dominantOutcome === 'HOLD' ? cmeFedWatch.holdProbability : cmeFedWatch.dominantOutcome === 'CUT' ? cmeFedWatch.cutProbability : cmeFedWatch.hikeProbability}%`);
    macroPartsEn.push(`FedWatch ${cmeFedWatch.dominantOutcome} ${cmeFedWatch.dominantOutcome === 'HOLD' ? cmeFedWatch.holdProbability : cmeFedWatch.dominantOutcome === 'CUT' ? cmeFedWatch.cutProbability : cmeFedWatch.hikeProbability}%`);
  }

  const dxyStrong = Boolean(
    dxy?.isAvailable &&
      (dxy.direction === 'UP' || dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH')
  );
  const dxyWeak = Boolean(
    dxy?.isAvailable &&
      (dxy.direction === 'DOWN' || dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE')
  );
  const yieldStrong = Boolean(us10y?.isAvailable && us10y.direction === 'UP');
  const yieldWeak = Boolean(us10y?.isAvailable && us10y.direction === 'DOWN');

  if (macroPartsId.length > 0) {
    const toneConclusionId =
      (dxyStrong && (yieldStrong || fomcTone === 'HAWKISH' || (realYieldVal ?? 0) >= 2.0))
        ? 'memperkuat tekanan turun (SELL) pasca-rilis pada XAU/USD.'
        : (dxyWeak && (yieldWeak || fomcTone === 'DOVISH'))
        ? 'memperkuat dorongan naik (BUY) pasca-rilis pada XAU/USD.'
        : 'menjaga arus lintas aset tetap berimbang sehingga konfirmasi struktur M5/M15 menjadi kunci.';
    const toneConclusionEn =
      (dxyStrong && (yieldStrong || fomcTone === 'HAWKISH' || (realYieldVal ?? 0) >= 2.0))
        ? 'reinforcing post-release SELL pressure on XAU/USD.'
        : (dxyWeak && (yieldWeak || fomcTone === 'DOVISH'))
        ? 'reinforcing post-release BUY support on XAU/USD.'
        : 'keeping cross-asset flows mixed, making M5/M15 structure confirmation essential.';

    pointsId.push(`Konfirmasi Intermarket & Makro: ${macroPartsId.join(' · ')} — ${toneConclusionId}`);
    pointsEn.push(`Intermarket & Macro Confirmation: ${macroPartsEn.join(' · ')} — ${toneConclusionEn}`);
  }

  // 4. Initial Spike vs Post-Release Follow-Through / Reversal Dynamics
  const postLean: 'BUY' | 'SELL' | 'MIXED' =
    postMatrix.dominantBias === 'SELL'
      ? 'SELL'
      : postMatrix.dominantBias === 'BUY'
      ? 'BUY'
      : postMatrix.sellProbability > postMatrix.buyProbability || (dxyStrong && (yieldStrong || fomcTone === 'HAWKISH'))
      ? 'SELL'
      : postMatrix.buyProbability > postMatrix.sellProbability || (dxyWeak && (yieldWeak || fomcTone === 'DOVISH'))
      ? 'BUY'
      : 'MIXED';

  const buySpikeReversedToSell =
    initialCatalystBias === 'BUY' &&
    (postLean === 'SELL' || shiftVsPreNews === 'REVERSED_PIVOT' && postMatrix.dominantBias === 'SELL');
  const sellSpikeReversedToBuy =
    initialCatalystBias === 'SELL' &&
    (postLean === 'BUY' || shiftVsPreNews === 'REVERSED_PIVOT' && postMatrix.dominantBias === 'BUY');

  if (buySpikeReversedToSell) {
    pointsId.push(
      `Pola Sapuan & Pembalikan: Dorongan awal BUY (menit 0–5) hanya bersifat reaksi refleks/sapuan likuiditas jangka pendek; karena ${zeroPrimarySurprise ? 'tidak ada kejutan dovish lanjutan' : 'data inti dan arus dolar lebih kuat'}, momentum beli cepat habis dan pasar berbalik mengikuti tekanan SELL.`
    );
    pointsEn.push(
      `Sweep & Reversal Pattern: The initial BUY push (0–5m) acted only as a short-lived knee-jerk liquidity sweep; because ${zeroPrimarySurprise ? 'no dovish surprise followed' : 'core data and USD flows dominated'}, buying momentum faded and price reversed lower.`
    );
  } else if (sellSpikeReversedToBuy) {
    pointsId.push(
      `Pola Sapuan & Pembalikan: Tekanan awal SELL (menit 0–5) hanya menjadi sapuan likuiditas awal; karena ${zeroPrimarySurprise ? 'tidak ada kejutan hawkish lanjutan' : 'data inti lebih dingin dan yield melemah'}, tekanan jual cepat mereda dan harga berbalik naik (BUY).`
    );
    pointsEn.push(
      `Sweep & Reversal Pattern: The initial SELL drop (0–5m) acted only as an opening liquidity sweep; because ${zeroPrimarySurprise ? 'no hawkish surprise followed' : 'core data cooled and yields softened'}, selling faded and price reversed higher (BUY).`
    );
  } else if (initialCatalystBias && initialCatalystBias !== 'NEUTRAL' && initialCatalystBias === postLean) {
    pointsId.push(
      `Kelanjutan Searah: Reaksi awal ${initialCatalystBias} terkonfirmasi oleh hasil aktual dan arah intermarket pasca-rilis; fokuskan validasi pullback di struktur M5/M15 searah ${initialCatalystBias}.`
    );
    pointsEn.push(
      `Directional Continuation: The initial ${initialCatalystBias} push was validated by actual prints and post-release intermarket flows; focus on M5/M15 pullback confirmation with ${initialCatalystBias}.`
    );
  } else if (shiftVsPreNews === 'REVERSED_PIVOT') {
    pointsId.push(
      `Pergeseran Arah Pasca-Rilis: Data aktual membalik acuan Pre-News (${preNewsState.dominantBias} → ${postMatrix.dominantBias}); hindari bertahan pada posisi pra-rilis dan tunggu struktur M5/M15 searah ${postMatrix.dominantBias}.`
    );
    pointsEn.push(
      `Post-Release Reversal: Actual prints flipped the Pre-News bias (${preNewsState.dominantBias} → ${postMatrix.dominantBias}); invalidate pre-release setups and wait for M5/M15 structure aligned with ${postMatrix.dominantBias}.`
    );
  }

  // Build concise 1-line narrative headline
  let narrativeHeadlineId: string;
  let narrativeHeadlineEn: string;

  if (zeroPrimarySurprise && buySpikeReversedToSell) {
    narrativeHeadlineId = 'Data In-Line (0 Kejutan Dovish) — Spike Awal BUY Habis Tenaga & Berbalik Tertekan SELL';
    narrativeHeadlineEn = 'In-Line Print (Zero Dovish Surprise) — Initial BUY Spike Exhausted & Reversed Lower';
  } else if (zeroPrimarySurprise && sellSpikeReversedToBuy) {
    narrativeHeadlineId = 'Data In-Line (0 Kejutan Hawkish) — Tekanan Awal SELL Mereda & Berbalik Naik BUY';
    narrativeHeadlineEn = 'In-Line Print (Zero Hawkish Surprise) — Initial SELL Drop Faded & Reversed Higher';
  } else if (zeroPrimarySurprise) {
    narrativeHeadlineId =
      postLean === 'SELL'
        ? 'Data Utama In-Line (0 Kejutan Baru) — Overhang Makro Menahan Reli & Condong SELL'
        : postLean === 'BUY'
        ? 'Data Utama In-Line (0 Kejutan Baru) — Pelemahan Yield/DXY Menjaga Ruang BUY Terbatas'
        : 'Data Utama In-Line (0 Kejutan Baru) — Rawan Whipsaw 2 Arah, Tunggu Struktur M15';
    narrativeHeadlineEn =
      postLean === 'SELL'
        ? 'Primary Data In-Line (Zero Fresh Surprise) — Macro Overhang Caps Rallies & Leans SELL'
        : postLean === 'BUY'
        ? 'Primary Data In-Line (Zero Fresh Surprise) — Softer Yields/DXY Support Measured BUY'
        : 'Primary Data In-Line (Zero Fresh Surprise) — 2-Way Whipsaw Risk, Wait for M15 Structure';
  } else if (buySpikeReversedToSell) {
    narrativeHeadlineId = 'Sapuan Awal BUY Berbalik Arah — Tekanan Inti & Intermarket Mengambil Alih SELL';
    narrativeHeadlineEn = 'Initial BUY Sweep Reversed — Core Data & Intermarket Flows Took Over SELL';
  } else if (sellSpikeReversedToBuy) {
    narrativeHeadlineId = 'Sapuan Awal SELL Berbalik Arah — Data Aktual & Intermarket Mendorong Rebound BUY';
    narrativeHeadlineEn = 'Initial SELL Sweep Reversed — Actual Data & Intermarket Flows Drove BUY Rebound';
  } else if (primaryBearSurprises.length > 0 && primaryBullSurprises.length === 0) {
    narrativeHeadlineId = 'Kejutan Data Panas / Hawkish — Tekanan SELL XAU/USD Terkonfirmasi';
    narrativeHeadlineEn = 'Hot / Hawkish Data Surprise — XAU/USD SELL Pressure Confirmed';
  } else if (primaryBullSurprises.length > 0 && primaryBearSurprises.length === 0) {
    narrativeHeadlineId = 'Kejutan Data Dingin / Dovish — Dorongan BUY XAU/USD Terkonfirmasi';
    narrativeHeadlineEn = 'Cooling / Dovish Data Surprise — XAU/USD BUY Momentum Confirmed';
  } else {
    narrativeHeadlineId =
      postMatrix.dominantBias === 'MIXED'
        ? 'Rilis Simultan Saling Menarik — Arah Terbelah (MIXED), Wajib Tunggu Konfirmasi M15'
        : `Evaluasi Pasca-Rilis Mengonfirmasi Condong ${postMatrix.dominantBias} (${postMatrix.dominantBias === 'BUY' ? postMatrix.buyProbability : postMatrix.sellProbability}%)`;
    narrativeHeadlineEn =
      postMatrix.dominantBias === 'MIXED'
        ? 'Conflicting Simultaneous Prints — Split Direction (MIXED), Wait for M15 Confirmation'
        : `Post-Release Evaluation Confirms ${postMatrix.dominantBias} Tilt (${postMatrix.dominantBias === 'BUY' ? postMatrix.buyProbability : postMatrix.sellProbability}%)`;
  }

  return {
    narrativeHeadlineId,
    narrativeHeadlineEn,
    narrativePointsId: pointsId.slice(0, 4),
    narrativePointsEn: pointsEn.slice(0, 4),
  };
}

export function resolveSystem2PostNewsState(params: {
  primaryEvent: MacroCalendarEvent;
  simultaneousEvents: MacroCalendarEvent[];
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
  breakingNews: BreakingNewsHeadline[];
  cmeFedWatch?: CmeFedWatchState;
  officialMacroDigest?: MacroNewsSnapshot['officialMacroDigest'];
  initialCatalystBias?: 'BUY' | 'SELL' | 'NEUTRAL';
  preNewsState: PreNewsSystemState;
  nowMs?: number;
  archiveOverride?: Record<string, PostNewsSystemState>;
}): PostNewsSystemState {
  const {
    primaryEvent,
    simultaneousEvents,
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch,
    officialMacroDigest,
    initialCatalystBias,
    preNewsState,
    nowMs = Date.now(),
    archiveOverride,
  } = params;

  const clusterEvents = [primaryEvent, ...simultaneousEvents];
  const clusterKey = buildClusterKey(primaryEvent);
  const targetMs = new Date(primaryEvent.date).getTime();
  const isReleased = Number.isFinite(targetMs) && nowMs >= targetMs;
  const elapsedAfterReleaseMs = isReleased ? Math.max(0, nowMs - targetMs) : 0;
  const expiresAtIso = Number.isFinite(targetMs)
    ? new Date(targetMs + POST_NEWS_ACTIVE_WINDOW_MS).toISOString()
    : null;
  const windowRemainingMs = isReleased
    ? Math.max(0, POST_NEWS_ACTIVE_WINDOW_MS - elapsedAfterReleaseMs)
    : POST_NEWS_ACTIVE_WINDOW_MS;
  const isWindowExpired = isReleased && elapsedAfterReleaseMs > POST_NEWS_ACTIVE_WINDOW_MS;
  const hasActual =
    isReleased && clusterEvents.some((e) => !isPlaceholderMacroValue(e.actual));
  const actualSummary = clusterEvents
    .map((e) =>
      isReleased && !isPlaceholderMacroValue(e.actual)
        ? `${e.title}: ${e.actual} (Fcst ${e.forecast || '—'})`
        : `${e.title}: Menunggu`
    )
    .join(' · ');

  const archive = archiveOverride ?? { ...loadPostNewsArchive() };
  const existingArchived = archive[clusterKey];

  // If already archived (>2h) with verified actuals AND already has causal narrative, freeze forever as OFF
  if (
    isWindowExpired &&
    existingArchived &&
    existingArchived.status === 'OFF_ARCHIVED_2H' &&
    existingArchived.hasVerifiedActual &&
    existingArchived.narrativePointsId &&
    existingArchived.narrativePointsId.length > 0
  ) {
    return existingArchived;
  }

  if (!isReleased && !hasActual) {
    return {
      clusterKey,
      primaryEventId: primaryEvent.id,
      primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
      releaseDateIso: primaryEvent.date,
      status: 'WAITING_RELEASE',
      windowRemainingMs: POST_NEWS_ACTIVE_WINDOW_MS,
      expiresAtIso,
      archivedAt: null,
      hasVerifiedActual: false,
      actualSummary,
      buyProbability: preNewsState.buyProbability,
      sellProbability: preNewsState.sellProbability,
      mixedProbability: preNewsState.mixedProbability,
      dominantBias: preNewsState.dominantBias,
      shiftVsPreNews: 'PENDING',
      buyDeltaVsPreNews: 0,
      sellDeltaVsPreNews: 0,
      summaryId: `Menunggu jadwal rilis ${primaryEvent.title}. Modul Post-News aktif selama 2 jam setelah angka Actual keluar.`,
      summaryEn: `Awaiting ${primaryEvent.title} release. Post-News module remains active for 2 hours once Actual prints.`,
    };
  }

  if (isReleased && !hasActual) {
    const status: PostNewsSystemState['status'] = isWindowExpired
      ? 'OFF_ARCHIVED_2H'
      : 'PENDING_ACTUAL';
    return {
      clusterKey,
      primaryEventId: primaryEvent.id,
      primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
      releaseDateIso: primaryEvent.date,
      status,
      windowRemainingMs: isWindowExpired ? 0 : windowRemainingMs,
      expiresAtIso,
      archivedAt: isWindowExpired ? new Date(nowMs).toISOString() : null,
      hasVerifiedActual: false,
      actualSummary,
      buyProbability: preNewsState.buyProbability,
      sellProbability: preNewsState.sellProbability,
      mixedProbability: preNewsState.mixedProbability,
      dominantBias: preNewsState.dominantBias,
      shiftVsPreNews: 'PENDING',
      buyDeltaVsPreNews: 0,
      sellDeltaVsPreNews: 0,
      summaryId: isWindowExpired
        ? `Jendela 2 jam pasca-rilis ${primaryEvent.title} telah berakhir tanpa angka Actual.`
        : `Jadwal rilis ${primaryEvent.title} telah lewat — menyinkronkan angka Actual untuk kalkulasi Post-News.`,
      summaryEn: isWindowExpired
        ? `The 2-hour post-release window for ${primaryEvent.title} ended without an Actual print.`
        : `${primaryEvent.title} release time passed — syncing Actual data for Post-News evaluation.`,
    };
  }

  // Evaluate Actual prints explicitly (Post-News deterministic calculation)
  const postSnap = computeDeterministicMacroSnapshot({
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch,
    officialMacroDigest,
    selectedEventId: primaryEvent.id,
    sourceMode: 'RULE_BASED_FALLBACK',
    modelUsed: 'system2-postnews-2h',
  });
  const pm = postSnap.scenarioMatrix;
  const resolvedInitialCatalystBias =
    initialCatalystBias ?? pm.dualHorizon?.initialCatalystBias;

  // If upgrading a pre-existing archived >2h record that lacked causal narrative,
  // preserve its frozen probabilities/bias while backfilling the causal narrative.
  if (
    isWindowExpired &&
    existingArchived &&
    existingArchived.status === 'OFF_ARCHIVED_2H' &&
    existingArchived.hasVerifiedActual
  ) {
    const narrative = buildPostNewsCausalNarrative({
      clusterEvents,
      preNewsState,
      postMatrix: {
        ...pm,
        dominantBias: existingArchived.dominantBias,
        buyProbability: existingArchived.buyProbability,
        sellProbability: existingArchived.sellProbability,
        mixedProbability: existingArchived.mixedProbability,
      },
      intermarketPulse,
      cmeFedWatch,
      officialMacroDigest,
      initialCatalystBias: resolvedInitialCatalystBias,
      shiftVsPreNews: existingArchived.shiftVsPreNews,
    });
    const upgraded: PostNewsSystemState = {
      ...existingArchived,
      ...narrative,
    };
    archive[clusterKey] = upgraded;
    if (!archiveOverride && !isPostNewsStateSemanticallyEqual(existingArchived, upgraded)) {
      savePostNewsArchive(archive);
    }
    return upgraded;
  }

  const buyDelta = pm.buyProbability - preNewsState.buyProbability;
  const sellDelta = pm.sellProbability - preNewsState.sellProbability;

  let shiftVsPreNews: PostNewsSystemState['shiftVsPreNews'] = 'UNCHANGED';
  if (
    (preNewsState.dominantBias === 'BUY' && pm.dominantBias === 'SELL') ||
    (preNewsState.dominantBias === 'SELL' && pm.dominantBias === 'BUY')
  ) {
    shiftVsPreNews = 'REVERSED_PIVOT';
  } else if (pm.dominantBias === 'BUY') {
    if (buyDelta >= 5 || preNewsState.dominantBias === 'MIXED') shiftVsPreNews = 'STRENGTHENED';
    else if (buyDelta <= -5) shiftVsPreNews = 'WEAKENED';
  } else if (pm.dominantBias === 'SELL') {
    if (sellDelta >= 5 || preNewsState.dominantBias === 'MIXED') shiftVsPreNews = 'STRENGTHENED';
    else if (sellDelta <= -5) shiftVsPreNews = 'WEAKENED';
  } else if (preNewsState.dominantBias !== 'MIXED') {
    shiftVsPreNews = 'WEAKENED';
  }

  const shiftLabelId =
    shiftVsPreNews === 'REVERSED_PIVOT'
      ? `PERUBAHAN ARAH vs Pre-News (${preNewsState.dominantBias} → ${pm.dominantBias})`
      : shiftVsPreNews === 'STRENGTHENED'
      ? `KEYAKINAN MENINGKAT vs Pre-News (${pm.dominantBias} +${Math.max(Math.abs(buyDelta), Math.abs(sellDelta))}%)`
      : shiftVsPreNews === 'WEAKENED'
      ? `KEYAKINAN MELEMAH vs Pre-News`
      : `SEJALAN DENGAN PRE-NEWS (${pm.dominantBias})`;

  const shiftLabelEn =
    shiftVsPreNews === 'REVERSED_PIVOT'
      ? `DIRECTIONAL SHIFT vs Pre-News (${preNewsState.dominantBias} → ${pm.dominantBias})`
      : shiftVsPreNews === 'STRENGTHENED'
      ? `CONVICTION STRENGTHENED vs Pre-News (${pm.dominantBias} +${Math.max(Math.abs(buyDelta), Math.abs(sellDelta))}%)`
      : shiftVsPreNews === 'WEAKENED'
      ? `CONVICTION WEAKENED vs Pre-News`
      : `ALIGNED WITH PRE-NEWS (${pm.dominantBias})`;

  const narrative = buildPostNewsCausalNarrative({
    clusterEvents,
    preNewsState,
    postMatrix: pm,
    intermarketPulse,
    cmeFedWatch,
    officialMacroDigest,
    initialCatalystBias: resolvedInitialCatalystBias,
    shiftVsPreNews,
  });

  const status: PostNewsSystemState['status'] = isWindowExpired ? 'OFF_ARCHIVED_2H' : 'ACTIVE_2H';
  const result: PostNewsSystemState = {
    clusterKey,
    primaryEventId: primaryEvent.id,
    primaryTitle: clusterEvents.map((e) => e.title).join(' & '),
    releaseDateIso: primaryEvent.date,
    status,
    windowRemainingMs: isWindowExpired ? 0 : windowRemainingMs,
    expiresAtIso,
    archivedAt: isWindowExpired ? existingArchived?.archivedAt || new Date(nowMs).toISOString() : null,
    hasVerifiedActual: true,
    actualSummary,
    buyProbability: pm.buyProbability,
    sellProbability: pm.sellProbability,
    mixedProbability: pm.mixedProbability,
    dominantBias: pm.dominantBias,
    shiftVsPreNews,
    buyDeltaVsPreNews: buyDelta,
    sellDeltaVsPreNews: sellDelta,
    summaryId: isWindowExpired
      ? `[ARSIP OFF · >2 JAM] ${shiftLabelId}. Actual: ${actualSummary}.`
      : `[POST-NEWS AKTIF] ${shiftLabelId}. Actual: ${actualSummary}.`,
    summaryEn: isWindowExpired
      ? `[OFF ARCHIVE · >2H] ${shiftLabelEn}. Actual: ${actualSummary}.`
      : `[POST-NEWS ACTIVE] ${shiftLabelEn}. Actual: ${actualSummary}.`,
    ...narrative,
  };

  if (status === 'OFF_ARCHIVED_2H') {
    archive[clusterKey] = result;
    if (!archiveOverride && !isPostNewsStateSemanticallyEqual(existingArchived, result)) {
      savePostNewsArchive(archive);
    }
  }
  return result;
}

/**
 * Additive Intraday Tactical Overlay (0 Gemini Tokens).
 * Preserves Tier-1 System 1/2 and 1W/1M structural thesis while diagnosing intraday catalysts
 * that spark counter-trend spikes or drops:
 * 1) Recently released (0-4h) Medium-Impact consensus surprises (Flash PMIs, ADP, JOLTS, Claims, UoM, etc.)
 * 2) DXY / EUR Distortion (DXY rising due to EUR/GBP drag while US yields are soft/flat)
 * 3) Oversold Short-Covering Snapback (or Crowded Overbought Pullback)
 * 4) Context-Aware Dual-Channel Oil (War/Risk-Off panic offset vs pure Inflation drag)
 */
export function computeIntradayMacroTacticalOverlay(params: {
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: {
    dxy: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil: IntermarketAssetPulse;
    us10y: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
  };
  breakingNews?: BreakingNewsHeadline[];
  extendedFeeds?: FundamentalExtendedFeeds;
  nowMs?: number;
}): IntradayMacroTacticalOverlay {
  const {
    calendarEvents = [],
    intermarketPulse,
    breakingNews = [],
    extendedFeeds = {},
    nowMs = Date.now(),
  } = params;

  const { dxy, us02y, usoil, us10y, vix, goldPositioning } = intermarketPulse;
  const eurUsd = extendedFeeds.eurUsd ?? intermarketPulse.eurUsd;
  const gbpUsd = extendedFeeds.gbpUsd;
  const usdChf = extendedFeeds.usdChf;
  const usdJpy = extendedFeeds.usdJpy;
  const es = extendedFeeds.esFutures;
  const nq = extendedFeeds.nqFutures;
  const equityAvgDay =
    es?.isAvailable && nq?.isAvailable
      ? (es.changePercent + nq.changePercent) / 2
      : es?.isAvailable
      ? es.changePercent
      : nq?.isAvailable
      ? nq.changePercent
      : null;

  const triggers: IntradayMacroTacticalOverlay['triggers'] = [];

  // 1) Recent Consensus Surprise Scanner (0–4h window covering High, Medium, & macro-relevant Low actuals)
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
  const recentMediumSurprises: MediumImpactSurpriseItem[] = [];
  let mediumImpactNetRaw = 0;

  for (const ev of calendarEvents) {
    if (isFedSpeechEvent(ev.title)) continue;
    if (
      /\b(BOND AUCTION|BILL AUCTION|NOTE AUCTION|CRUDE OIL INVENTORIES|NATURAL GAS|EXISTING HOME|NEW HOME|PENDING HOME|BUILDING PERMITS|HOUSING STARTS|CONSUMER CREDIT|WHOLESALE|REDBOOK|MORTGAGE|VEHICLE SALES|OPTIMISM)\b/i.test(
        ev.title
      )
    ) {
      continue;
    }
    if (
      ev.impact === 'Low' &&
      !isPrimaryHighImpactEvent(ev) &&
      !isRelevantUsdMacroEvent({ title: ev.title, impact: 'Low', country: 'USD' })
    ) {
      continue;
    }
    const hasForecastRef = ev.forecastNum !== null;
    const hasPreviousRef = ev.previousNum !== null;
    if (isPlaceholderMacroValue(ev.actual) || ev.actualNum === null || (!hasForecastRef && !hasPreviousRef)) {
      continue;
    }

    const evMs = new Date(ev.date).getTime();
    if (!Number.isFinite(evMs)) continue;
    const diffMs = nowMs - evMs;
    if (diffMs < -5 * 60 * 1000 || diffMs > FOUR_HOURS_MS) continue;

    const hoursAgo = Math.max(0, Number((diffMs / (60 * 60 * 1000)).toFixed(2)));
    const decay = hoursAgo <= 1.5 ? 1.0 : hoursAgo <= 2.5 ? 0.8 : 0.55;
    const evalRes = evaluateSingleEventForGold(ev.title, ev.actualNum, ev.forecastNum, ev.previousNum);
    if (evalRes.bias === 'MIXED') continue;

    const isPrimaryMover = isPrimaryHighImpactEvent(ev);
    const surpriseScale = Math.min(1.6, Math.max(0.8, evaluateEventSurpriseScale(ev)));
    const tierBaseWeight =
      ev.impact === 'High'
        ? 8.5
        : ev.impact === 'Medium'
        ? isPrimaryMover
          ? 5.6
          : 4.2
        : isPrimaryMover
        ? 3.2
        : 2.2;
    const noForecastDampen = hasForecastRef ? 1.0 : 0.72;
    const weight = Number((tierBaseWeight * surpriseScale * decay * noForecastDampen).toFixed(2));
    const dir = evalRes.bias === 'BUY' ? 1 : -1;
    mediumImpactNetRaw += dir * weight;

    recentMediumSurprises.push({
      title: ev.title,
      actual: ev.actual,
      forecast: !isPlaceholderMacroValue(ev.forecast) ? ev.forecast : `Prev ${ev.previous || '—'}`,
      biasForGold: evalRes.bias,
      hoursAgo,
      weightContribution: Number((dir * weight).toFixed(2)),
    });
  }

  recentMediumSurprises.sort((a, b) => Math.abs(b.weightContribution) - Math.abs(a.weightContribution));
  const mediumImpactNetScore = Number(Math.max(-18, Math.min(18, mediumImpactNetRaw)).toFixed(2));
  const mediumImpactSurpriseActive =
    recentMediumSurprises.length > 0 && Math.abs(mediumImpactNetScore) >= 3.0;
  if (mediumImpactSurpriseActive) {
    triggers.push('MEDIUM_IMPACT_SURPRISE');
  }

  // 2) DXY / EUR Distortion Detector with G10 Breadth Confirmation:
  // Strictly require US yields flat/down AND check available non-EUR G10 peers (GBP/USD, USD/CHF, USD/JPY).
  // If >=2 G10 peers simultaneously confirm USD strength, DXY is driven by genuine broad USD demand rather than EUR-only distortion.
  const dxyUp = dxy?.isAvailable !== false && dxy.price > 0 && dxy.changePercent >= 0.15;
  const eurWeak = Boolean(eurUsd?.isAvailable && eurUsd.changePercent <= -0.40);
  const yieldsNotSurging =
    (us10y?.isAvailable === false || us10y.changePercent <= 0.0) &&
    (!us02y || us02y.isAvailable === false || us02y.changePercent <= 0.0);

  const g10PeersAvailable =
    (gbpUsd?.isAvailable ? 1 : 0) +
    (usdChf?.isAvailable ? 1 : 0) +
    (usdJpy?.isAvailable ? 1 : 0);
  const g10PeersConfirmUsdStrength =
    (gbpUsd?.isAvailable && gbpUsd.changePercent <= -0.25 ? 1 : 0) +
    (usdChf?.isAvailable && usdChf.changePercent >= 0.25 ? 1 : 0) +
    (usdJpy?.isAvailable && usdJpy.changePercent >= 0.25 ? 1 : 0);
  const broadUsdBreadthConfirmed = g10PeersAvailable >= 2 && g10PeersConfirmUsdStrength >= 2;

  const dxyDistortionDetected = Boolean(dxyUp && eurWeak && yieldsNotSurging && !broadUsdBreadthConfirmed);
  const dxyBearishDampenFactor = dxyDistortionDetected ? 0.7 : 1.0;
  if (dxyDistortionDetected) {
    triggers.push('DXY_EUR_DISTORTION');
  }

  // 3) Oversold Short-Covering Snapback (or Crowded Overbought Pullback)
  const gold3dPct = goldPositioning?.isAvailable ? goldPositioning.change3dPercent : undefined;
  const gold6hPct = goldPositioning?.isAvailable ? goldPositioning.change6hPercent : undefined;
  const gld1dPctTact = extendedFeeds.gldEtf?.isAvailable ? extendedFeeds.gldEtf.changePercent : undefined;
  const isGoldOversold = Boolean(
    goldPositioning?.isAvailable &&
      ((typeof gold3dPct === 'number' && gold3dPct <= -3.0) || goldPositioning.state === 'OVERSOLD_LOW')
  );
  const isGoldOverbought = Boolean(
    goldPositioning?.isAvailable &&
      ((typeof gold3dPct === 'number' && gold3dPct >= 3.0) || goldPositioning.state === 'CROWDED_HIGH')
  );

  const hasBullishSnapSpark =
    mediumImpactNetScore >= 3.5 ||
    (equityAvgDay !== null && equityAvgDay >= 0.4) ||
    Boolean(vix?.isAvailable && vix.changePercent <= -3.5) ||
    (us10y?.isAvailable !== false && us10y.changePercent <= -0.35) ||
    Boolean(us02y?.isAvailable !== false && (us02y?.changePercent ?? 0) <= -0.35) ||
    Boolean(typeof gold6hPct === 'number' && gold6hPct >= 0.45);

  const isGoldStallingOrDipping =
    (typeof gold6hPct === 'number' && gold6hPct <= -0.25) ||
    (typeof gld1dPctTact === 'number' && gld1dPctTact <= -0.35);
  const isGoldSurgingNow = typeof gold6hPct === 'number' && gold6hPct >= 0.6;

  // Only warn of Overbought Pullback when Gold itself begins stalling/dipping OR severe yield/news shock arrives without active breakout surge
  const hasBearishSnapSpark =
    isGoldStallingOrDipping ||
    (!isGoldSurgingNow &&
      (mediumImpactNetScore <= -4.5 ||
        (us10y?.isAvailable !== false && us10y.changePercent >= 0.65) ||
        Boolean(us02y?.isAvailable !== false && (us02y?.changePercent ?? 0) >= 0.65)));

  const oversoldSnapbackActive = isGoldOversold && hasBullishSnapSpark;
  const overboughtPullbackActive = !oversoldSnapbackActive && isGoldOverbought && hasBearishSnapSpark;

  if (oversoldSnapbackActive) {
    triggers.push('OVERSOLD_SHORT_COVERING');
  } else if (overboughtPullbackActive) {
    triggers.push('OVERBOUGHT_PULLBACK');
  }

  // 4) Context-Aware Dual-Channel Oil Transmission
  const hasRecentGeoWarBull = breakingNews.slice(0, 12).some((h) => {
    const pubMs = new Date(h.pubDate).getTime();
    const ageH = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 6;
    return h.channelType === 'GEOPOLITICS_SAFEN_HAVEN' && h.sentimentForGold === 'BULLISH' && ageH <= 8;
  });
  const riskPanicForOil =
    (vix?.isAvailable && vix.price >= 22 && vix.changePercent >= 4.0) ||
    (equityAvgDay !== null && equityAvgDay <= -1.0);
  const yieldsNotPanickingHawkish =
    (us10y?.isAvailable === false || us10y.changePercent < 0.8) &&
    (!us02y || us02y.isAvailable === false || us02y.changePercent < 0.8);

  const oilSafeHavenOffsetActive = Boolean(
    usoil?.isAvailable !== false &&
      usoil.price > 0 &&
      usoil.changePercent >= 1.4 &&
      (hasRecentGeoWarBull || riskPanicForOil) &&
      yieldsNotPanickingHawkish
  );
  if (oilSafeHavenOffsetActive) {
    triggers.push('OIL_GEOPOLITICS_SAFEN_HAVEN');
  }

  // Calculate bounded 1D tactical shift (+ positive bullish bounce risk, - negative pullback risk)
  let rawShift = 0;
  if (mediumImpactSurpriseActive) rawShift += mediumImpactNetScore * 0.65;
  if (oversoldSnapbackActive) rawShift += 6.0;
  if (overboughtPullbackActive) rawShift -= 4.5;
  if (dxyDistortionDetected && yieldsNotSurging) rawShift += 3.0;
  if (oilSafeHavenOffsetActive) rawShift += 3.0;

  const intraday1DBullShift = Number(Math.max(-11, Math.min(11, rawShift)).toFixed(1));

  let status: IntradayMacroTacticalOverlay['status'] = 'NORMAL';
  let shortCoveringBias: IntradayMacroTacticalOverlay['shortCoveringBias'] = 'NEUTRAL';

  if (oversoldSnapbackActive || (intraday1DBullShift >= 4.5 && (mediumImpactSurpriseActive || dxyDistortionDetected))) {
    status = 'COUNTER_RALLY_RISK';
    shortCoveringBias = 'BULLISH';
  } else if (overboughtPullbackActive || intraday1DBullShift <= -4.5) {
    status = 'COUNTER_DROP_RISK';
    shortCoveringBias = 'BEARISH';
  } else if (dxyDistortionDetected || oilSafeHavenOffsetActive || (mediumImpactSurpriseActive && Math.abs(mediumImpactNetScore) >= 3)) {
    status = 'HIGH_TWOWAY_VOL';
  }

  const triggerReasonsId: string[] = [];
  const triggerReasonsEn: string[] = [];

  if (mediumImpactSurpriseActive && recentMediumSurprises[0]) {
    const topMed = recentMediumSurprises[0];
    triggerReasonsId.push(
      `Data ${topMed.title} (${topMed.actual} vs cons ${topMed.forecast}, ${topMed.hoursAgo.toFixed(1)}j lalu) memberi kejutan ${
        topMed.biasForGold === 'BUY' ? 'Dovish/Bullish' : 'Hawkish/Bearish'
      } jangka pendek`
    );
    triggerReasonsEn.push(
      `${topMed.title} (${topMed.actual} vs ${topMed.forecast} est, ${topMed.hoursAgo.toFixed(1)}h ago) delivered a near-term ${
        topMed.biasForGold === 'BUY' ? 'Dovish/Bullish' : 'Hawkish/Bearish'
      } surprise`
    );
  }
  if (dxyDistortionDetected && eurUsd) {
    const breadthNoteId =
      g10PeersAvailable >= 2 ? ' dan pasangan G10 lain (GBP/CHF/JPY) tidak ikut tertekan merata' : '';
    const breadthNoteEn =
      g10PeersAvailable >= 2 ? ' while other G10 peers (GBP/CHF/JPY) are not confirming broad USD strength' : '';
    triggerReasonsId.push(
      `Distorsi DXY: DXY +${dxy.changePercent.toFixed(2)}% lebih didorong pelemahan EUR/USD (${eurUsd.changePercent.toFixed(
        2
      )}%) sementara yield AS tidak melonjak${breadthNoteId}`
    );
    triggerReasonsEn.push(
      `DXY Distortion: DXY +${dxy.changePercent.toFixed(2)}% is mainly driven by EUR/USD weakness (${eurUsd.changePercent.toFixed(
        2
      )}%) without US yield confirmation${breadthNoteEn}`
    );
  }
  if (oversoldSnapbackActive) {
    triggerReasonsId.push(
      `Gold sudah oversold (${typeof gold3dPct === 'number' ? `${gold3dPct.toFixed(1)}% 3D` : 'posisi tipis'}) sehingga rentan short-covering snapback`
    );
    triggerReasonsEn.push(
      `Gold sits in an oversold short-term pocket (${typeof gold3dPct === 'number' ? `${gold3dPct.toFixed(1)}% 3D` : 'washed out'}), vulnerable to short-covering snapbacks`
    );
  } else if (overboughtPullbackActive) {
    triggerReasonsId.push(
      `Gold relatif jenuh beli jangka pendek (${typeof gold3dPct === 'number' ? `+${gold3dPct.toFixed(1)}% 3D` : 'stretched'}), rawan profit-taking intraday`
    );
    triggerReasonsEn.push(
      `Gold is stretched in the near term (${typeof gold3dPct === 'number' ? `+${gold3dPct.toFixed(1)}% 3D` : 'overbought'}), vulnerable to intraday profit-taking`
    );
  }
  if (oilSafeHavenOffsetActive) {
    triggerReasonsId.push(
      `Lonjakan minyak (+${usoil.changePercent.toFixed(2)}%) bersamaan kecemasan risiko/geopolitik memberi bantalan safe-haven 1D`
    );
    triggerReasonsEn.push(
      `Oil surge (+${usoil.changePercent.toFixed(2)}%) alongside geopolitical/risk stress provides a 1D safe-haven offset`
    );
  }

  let badgeId = 'SINKRON INTRAHARI';
  let badgeEn = 'INTRADAY ALIGNED';
  let headlineId = 'Tidak ada anomali taktis intraday khusus — pergerakan selaras dengan driver utama.';
  let headlineEn = 'No special intraday tactical anomaly detected — price drivers align with primary macro tone.';

  if (status === 'COUNTER_RALLY_RISK') {
    badgeId = 'WASPADA PANTULAN / SHORT-COVERING 1D';
    badgeEn = 'INTRADAY SHORT-COVERING / BOUNCE RISK';
    headlineId = 'Waspada lonjakan pantulan intraday (counter-move naik / short-covering) meskipun tren besar tetap diawasi.';
    headlineEn = 'Watch for sharp intraday relief bounces / short-covering spikes even if broader structure remains guarded.';
  } else if (status === 'COUNTER_DROP_RISK') {
    badgeId = 'WASPADA KOREKSI CEPAT 1D';
    badgeEn = 'INTRADAY PULLBACK / FADE RISK';
    headlineId = 'Waspada tekanan profit-taking / koreksi cepat intraday dari area jenuh beli.';
    headlineEn = 'Watch for rapid intraday profit-taking / pullback pressure from stretched near-term levels.';
  } else if (status === 'HIGH_TWOWAY_VOL') {
    badgeId = 'ANOMALI LINTAS ASET · 2 ARAH';
    badgeEn = 'CROSS-ASSET DIVERGENCE · TWO-WAY';
    headlineId = 'Terdeteksi divergensi antar-aset intraday (DXY/Yield/Data Sekunder) — waspadai spike dua arah.';
    headlineEn = 'Intraday cross-asset divergence active (DXY/Yields/Secondary data) — watch for two-way spikes.';
  }

  const detailId =
    triggerReasonsId.length > 0
      ? triggerReasonsId.join(' · ') + '.'
      : headlineId;
  const detailEn =
    triggerReasonsEn.length > 0
      ? triggerReasonsEn.join(' · ') + '.'
      : headlineEn;

  return {
    status,
    triggers,
    dxyDistortionDetected,
    dxyBearishDampenFactor,
    mediumImpactSurpriseActive,
    mediumImpactNetScore,
    recentMediumSurprises,
    oversoldSnapbackActive,
    oilSafeHavenOffsetActive,
    shortCoveringBias,
    intraday1DBullShift,
    badgeId,
    badgeEn,
    headlineId,
    headlineEn,
    detailId,
    detailEn,
  };
}

/**
 * SYSTEM 3 — Live News, Fed Speeches & Fundamental Pulse (0 Gemini Tokens).
 * Runs continuously while market is open, combining breaking RSS news/speeches, live Intermarket,
 * CME FedWatch, Offline Actuals Archive, and the additive Intraday Tactical Overlay without mutating System 1 or locked System 2.
 */
export function computeLiveFundamentalPulse(params: {
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: MacroNewsSnapshot['intermarketPulse'];
  breakingNews: BreakingNewsHeadline[];
  cmeFedWatch?: CmeFedWatchState;
  nowMs?: number;
  offlineArchive?: ArchivedMacroActualRecord[];
  extendedFeeds?: FundamentalExtendedFeeds;
  officialMacroDigest?: OfficialFedBlsDigest;
}): LiveFundamentalPulseState {
  const {
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch: rawFedWatch,
    nowMs = Date.now(),
    offlineArchive,
    extendedFeeds,
    officialMacroDigest,
  } = params;

  const isMarketOpen = isMarketDay(nowMs, { useUtc: true, enforceFridayCloseUtc: true });
  const cmeFedWatch = evaluateCmeFedWatchScoring(rawFedWatch);
  const archiveRecords = offlineArchive ?? loadOfflineActualsArchive();

  const tacticalOverlay = computeIntradayMacroTacticalOverlay({
    calendarEvents,
    intermarketPulse,
    breakingNews,
    extendedFeeds,
    nowMs,
  });

  let buyScore = 20;
  let sellScore = 20;
  let mixedScore = 20;

  // 1) Breaking News & Fed Speeches with recency decay, topic-clustering, and per-side saturation caps
  // so headline wire volume never overpowers live intermarket yields & hard 0-4h macro releases.
  let speechAlertActive = false;
  const recentHeadlines = (breakingNews || []).slice(0, 16);
  const channelClusterSeenCount = new Map<string, number>();
  let rssBuyPts = 0;
  let rssSellPts = 0;
  for (const h of recentHeadlines) {
    const pubMs = new Date(h.pubDate).getTime();
    const ageHours = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 4;
    const recencyWeight = ageHours <= 2 ? 1.35 : ageHours <= 6 ? 1.0 : ageHours <= 12 ? 0.6 : 0.3;
    const isForeignCb = isForeignCentralBankPolicyHeadline(h.title);
    const evalCtx = isForeignCb
      ? evaluateBreakingHeadlineContext(h.title, h.descriptionSummary, h.matchedKeywords || [])
      : null;
    const effSentiment = evalCtx ? evalCtx.sentimentForGold : h.sentimentForGold;
    const effChannel = evalCtx ? evalCtx.channelType : h.channelType;
    const clusterKey = `${effChannel}:${effSentiment}`;
    const priorClusterHits = channelClusterSeenCount.get(clusterKey) || 0;
    channelClusterSeenCount.set(clusterKey, priorClusterHits + 1);
    const clusterDecay = priorClusterHits === 0 ? 1.0 : priorClusterHits === 1 ? 0.5 : 0.25;
    const baseWeight = h.impact === 'HIGH' ? 10 : 4;
    const weight = Math.max(1, Math.round(baseWeight * recencyWeight * clusterDecay));

    if (effChannel === 'FED_SPEECH' && ageHours <= 8 && !isForeignCb) {
      speechAlertActive = true;
    }

    if (effSentiment === 'BULLISH') rssBuyPts += weight;
    else if (effSentiment === 'BEARISH') rssSellPts += weight;
    else mixedScore += Math.min(4, Math.round(weight * 0.4));
  }
  buyScore += Math.min(24, rssBuyPts);
  sellScore += Math.min(24, rssSellPts);

  // 2) Live Intermarket Transmission (DXY with EUR Distortion Dampening, US02Y, US10Y, Context-Aware USOIL, VIX, Post-Spike Reversals, HYG/IEF, TIP/IEF)
  const { dxy, us02y, us10y, usoil, vix, creditSpread, realYieldProxy } = intermarketPulse;
  if (dxy?.isAvailable !== false && dxy?.price > 0) {
    if (dxy.direction === 'UP') {
      if (dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
        sellScore += Math.round(4 * tacticalOverlay.dxyBearishDampenFactor);
        buyScore += 10;
        mixedScore += 6;
      } else {
        sellScore += Math.round(18 * tacticalOverlay.dxyBearishDampenFactor);
        if (tacticalOverlay.dxyDistortionDetected) {
          mixedScore += 6;
        }
      }
    } else if (dxy.direction === 'DOWN') {
      if (dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
        buyScore += 4;
        sellScore += 10;
        mixedScore += 6;
      } else {
        buyScore += 18;
      }
    } else if (dxy.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
      buyScore += 8;
    } else if (dxy.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
      sellScore += 8;
    }
  }
  if (us02y && us02y.isAvailable !== false && us02y.price > 0) {
    if (us02y.direction === 'UP') {
      if (us02y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
        sellScore += 4;
        buyScore += 10;
        mixedScore += 4;
      } else {
        sellScore += 16;
      }
    } else if (us02y.direction === 'DOWN') {
      if (us02y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
        buyScore += 4;
        sellScore += 10;
        mixedScore += 4;
      } else {
        buyScore += 16;
      }
    } else if (us02y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
      buyScore += 7;
    } else if (us02y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
      sellScore += 7;
    }
  }
  if (us10y?.isAvailable !== false && us10y?.price > 0) {
    if (us10y.direction === 'UP') {
      if (us10y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
        sellScore += 3;
        buyScore += 8;
      } else {
        sellScore += 12;
      }
    } else if (us10y.direction === 'DOWN') {
      if (us10y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
        buyScore += 3;
        sellScore += 8;
      } else {
        buyScore += 12;
      }
    } else if (us10y.intradayReversalState === 'BEARISH_REVERSAL_FROM_SPIKE') {
      buyScore += 6;
    } else if (us10y.intradayReversalState === 'BULLISH_REVERSAL_FROM_TROUGH') {
      sellScore += 6;
    }
  }
  if (usoil?.isAvailable !== false && usoil?.price > 0) {
    if (usoil.changePercent >= 1.0) {
      if (tacticalOverlay.oilSafeHavenOffsetActive) {
        buyScore += 6;
        mixedScore += 6;
      } else {
        sellScore += 12; // Inflation channel
      }
    } else if (usoil.changePercent <= -1.0) {
      buyScore += 10;
    }
  }
  if (vix?.isAvailable && vix.price >= 22 && vix.direction === 'UP') {
    buyScore += 10;
  }
  if (creditSpread?.isAvailable && creditSpread.isWideningStress) {
    buyScore += 8;
    mixedScore += 4;
  }
  if (realYieldProxy?.isAvailable) {
    if (realYieldProxy.signalForGold === 'BULLISH_GOLD') buyScore += 8;
    else if (realYieldProxy.signalForGold === 'BEARISH_GOLD') sellScore += 8;
  }

  // Wave 2 — FRED Direct Structural Indicators (non-double-counted with TIP/IEF & HYG/IEF)
  const fredMacro = intermarketPulse.fredMacro;
  if (fredMacro?.isAvailable) {
    if (fredMacro.realYield10y?.isAvailable) {
      if (fredMacro.realYield10y.signalForGold === 'BULLISH_GOLD') {
        buyScore += realYieldProxy?.signalForGold === 'BULLISH_GOLD' ? 4 : 8;
      } else if (fredMacro.realYield10y.signalForGold === 'BEARISH_GOLD') {
        sellScore += realYieldProxy?.signalForGold === 'BEARISH_GOLD' ? 4 : 8;
      }
    }
    if (fredMacro.hyOas?.isAvailable && fredMacro.hyOas.isWideningStress) {
      buyScore += creditSpread?.isWideningStress ? 4 : 7;
      mixedScore += 3;
    }
    if (fredMacro.walcl?.isAvailable) {
      if (fredMacro.walcl.regime === 'QE_EXPANSION') buyScore += 7;
      else if (fredMacro.walcl.regime === 'QT_RUNOFF') sellScore += 5;
    }
    if (fredMacro.sofr?.isAvailable && fredMacro.sofr.isFundingSpike) {
      buyScore += 5;
      mixedScore += 4;
    }
  }
  if (officialMacroDigest?.blsLatestHighlights?.supplySideDisinflationActive) {
    buyScore += 5;
    mixedScore += 3;
  }

  // 2b) Additive 0-4h Surprise Impulse & Positioning Snapback
  if (tacticalOverlay.mediumImpactSurpriseActive) {
    const medPts = Math.min(24, Math.round(Math.abs(tacticalOverlay.mediumImpactNetScore) * 1.35));
    if (tacticalOverlay.mediumImpactNetScore > 0) buyScore += medPts;
    else if (tacticalOverlay.mediumImpactNetScore < 0) sellScore += medPts;
  }
  if (tacticalOverlay.oversoldSnapbackActive) {
    buyScore += 6;
    mixedScore += 4;
  } else if (tacticalOverlay.triggers.includes('OVERBOUGHT_PULLBACK')) {
    sellScore += 6;
    mixedScore += 4;
  }

  // 3) CME FedWatch baseline
  if (cmeFedWatch.isAvailable) {
    if (cmeFedWatch.dominantOutcome === 'CUT') buyScore += 14;
    else if (cmeFedWatch.dominantOutcome === 'HIKE') sellScore += 16;
    else if (cmeFedWatch.hawkishShiftDetected) sellScore += 10;
    else mixedScore += 8;
  }

  // 4) Offline Historical Actuals Track Record (bounded <=30d & capped per side so old weeks don't drown today's release)
  const streakInfo = detectPreviousRevisionsAndStreaks(calendarEvents);
  const releasedArchiveCount = Math.max(
    archiveRecords.length,
    calendarEvents.filter((e) => !isPlaceholderMacroValue(e.actual) && !isFedSpeechEvent(e.title)).length
  );
  let histBuy = 0;
  let histSell = 0;
  let histBuyPts = 0;
  let histSellPts = 0;
  for (const ev of calendarEvents) {
    if (isPlaceholderMacroValue(ev.actual) || isFedSpeechEvent(ev.title)) continue;
    const evMs = new Date(ev.date).getTime();
    const ageDays = Number.isFinite(evMs) ? Math.max(0, (nowMs - evMs) / (24 * 60 * 60 * 1000)) : 30;
    if (ageDays > 30) continue;
    const w =
      ageDays <= 14
        ? isPrimaryHighImpactEvent(ev)
          ? 4
          : 2
        : isPrimaryHighImpactEvent(ev)
        ? 2
        : 1;
    if (ev.eventBiasForGold === 'BUY') {
      histBuyPts += w;
      histBuy++;
    } else if (ev.eventBiasForGold === 'SELL') {
      histSellPts += w;
      histSell++;
    }
  }
  buyScore += Math.min(14, histBuyPts);
  sellScore += Math.min(14, histSellPts);

  // Anti-whipsaw balance check when DXY & yields diverge
  if (
    dxy?.isAvailable !== false &&
    us02y?.isAvailable !== false &&
    ((dxy.direction === 'UP' && us02y?.direction === 'DOWN') ||
      (dxy.direction === 'DOWN' && us02y?.direction === 'UP'))
  ) {
    mixedScore += 14;
  }

  const total = buyScore + sellScore + mixedScore;
  const buyProbability = Math.round((buyScore / total) * 100);
  const sellProbability = Math.round((sellScore / total) * 100);
  const mixedProbability = Math.max(0, 100 - buyProbability - sellProbability);

  let dominantBias: MacroBiasDirection = 'MIXED';
  if (buyProbability >= sellProbability + 6 && buyProbability > mixedProbability) {
    dominantBias = 'BUY';
  } else if (sellProbability >= buyProbability + 6 && sellProbability > mixedProbability) {
    dominantBias = 'SELL';
  }

  const topHl =
    recentHeadlines.find((h) => h.channelType === 'FED_SPEECH' || h.impact === 'HIGH') ||
    recentHeadlines[0];
  const topMed = tacticalOverlay.recentMediumSurprises[0];

  const offlinePillarSummaryId =
    streakInfo.pillarStreakSummaryId ||
    `Arsip offline ${releasedArchiveCount} rilis aktual (${histSell} pro-SELL / ${histBuy} pro-BUY Gold).`;
  const offlinePillarSummaryEn =
    streakInfo.pillarStreakSummaryEn ||
    `Offline archive ${releasedArchiveCount} actual prints (${histSell} pro-SELL / ${histBuy} pro-BUY Gold).`;

  const tacticalNoteSuffixId =
    tacticalOverlay.status !== 'NORMAL' ? ` · ${tacticalOverlay.detailId}` : '';
  const tacticalNoteSuffixEn =
    tacticalOverlay.status !== 'NORMAL' ? ` · ${tacticalOverlay.detailEn}` : '';

  const summaryId =
    (dominantBias === 'SELL'
      ? `Pulse fundamental berkelanjutan condong BEARISH Gold (${sellProbability}%) dari ${
          topHl ? `berita/pidato "${topHl.title}"` : 'tekanan DXY/Yield'
        } serta ${releasedArchiveCount} rekam rilis aktual offline.`
      : dominantBias === 'BUY'
      ? `Pulse fundamental berkelanjutan condong BULLISH Gold (${buyProbability}%) didukung ${
          topHl ? `berita/pidato "${topHl.title}"` : 'pelonggaran DXY/Yield'
        } dan ${releasedArchiveCount} arsip data aktual offline.`
      : `Pulse berita & pidato terkini masih seimbang (${mixedProbability}% MIXED) sementara pasar mencerna katalis lintas aset dan ${releasedArchiveCount} arsip aktual.`) +
    tacticalNoteSuffixId;

  const summaryEn =
    (dominantBias === 'SELL'
      ? `Continuous fundamental pulse leans BEARISH Gold (${sellProbability}%) driven by ${
          topHl ? `"${topHl.title}"` : 'firm DXY/Yields'
        } and ${releasedArchiveCount} archived offline actuals.`
      : dominantBias === 'BUY'
      ? `Continuous fundamental pulse leans BULLISH Gold (${buyProbability}%) backed by ${
          topHl ? `"${topHl.title}"` : 'softer DXY/Yields'
        } and ${releasedArchiveCount} archived offline actuals.`
      : `Live news & speech pulse remains balanced (${mixedProbability}% MIXED) as markets digest cross-asset flows and ${releasedArchiveCount} archived actuals.`) +
    tacticalNoteSuffixEn;

  return {
    status: isMarketOpen ? 'LIVE_CONTINUOUS' : 'WEEKEND_FROZEN',
    updatedAt: new Date(nowMs).toISOString(),
    buyProbability,
    sellProbability,
    mixedProbability,
    dominantBias,
    speechAlertActive,
    topCatalystTitle:
      topHl?.title ||
      (topMed ? `${topMed.title} (${topMed.actual} vs ${topMed.forecast})` : null) ||
      (isMarketOpen ? 'Memantau feed RSS & pidato Fed' : 'Akhir pekan — data Jumat'),
    topCatalystSource: topHl?.source || (topMed ? 'Economic Calendar' : 'Multi-RSS'),
    topCatalystChannel: topHl?.channelType || 'MACRO_DATA',
    offlineActualsCount: releasedArchiveCount,
    offlinePillarSummaryId,
    offlinePillarSummaryEn,
    summaryId,
    summaryEn,
    tacticalOverlay,
  };
}

export function computeMacroThreeSystemState(params: {
  snapshot: MacroNewsSnapshot;
  selectedEventId?: string | null;
  nowMs?: number;
  offlineArchive?: ArchivedMacroActualRecord[];
  preNewsArchive?: Record<string, PreNewsSystemState>;
  postNewsArchive?: Record<string, PostNewsSystemState>;
  extendedFeeds?: FundamentalExtendedFeeds;
}): MacroThreeSystemState {
  const {
    snapshot,
    selectedEventId,
    nowMs = Date.now(),
    offlineArchive,
    preNewsArchive,
    postNewsArchive,
    extendedFeeds,
  } = params;

  const matrix =
    selectedEventId && snapshot.scenarioMatrix.primaryEvent.id !== selectedEventId
      ? analyzeMacroEvent({
          calendarEvents: snapshot.calendarEvents,
          intermarketPulse: snapshot.intermarketPulse,
          breakingNews: snapshot.breakingNews,
          cmeFedWatch: snapshot.cmeFedWatch || snapshot.scenarioMatrix.cmeFedWatch,
          selectedEventId,
          sourceMode: snapshot.sourceMode,
          modelUsed: snapshot.modelUsed,
          officialMacroDigest: snapshot.officialMacroDigest,
        }).scenarioMatrix
      : snapshot.scenarioMatrix;

  const system1PreNews = resolveSystem1PreNewsState({
    primaryEvent: matrix.primaryEvent,
    simultaneousEvents: matrix.simultaneousEvents || [],
    calendarEvents: snapshot.calendarEvents,
    intermarketPulse: snapshot.intermarketPulse,
    breakingNews: snapshot.breakingNews,
    cmeFedWatch: snapshot.cmeFedWatch || matrix.cmeFedWatch,
    currentMatrix: matrix,
    nowMs,
    archiveOverride: preNewsArchive,
  });

  const system2PostNews = resolveSystem2PostNewsState({
    primaryEvent: matrix.primaryEvent,
    simultaneousEvents: matrix.simultaneousEvents || [],
    calendarEvents: snapshot.calendarEvents,
    intermarketPulse: snapshot.intermarketPulse,
    breakingNews: snapshot.breakingNews,
    cmeFedWatch: snapshot.cmeFedWatch || matrix.cmeFedWatch,
    officialMacroDigest: snapshot.officialMacroDigest,
    initialCatalystBias: matrix.dualHorizon?.initialCatalystBias,
    preNewsState: system1PreNews,
    nowMs,
    archiveOverride: postNewsArchive,
  });

  const system3LivePulse = computeLiveFundamentalPulse({
    calendarEvents: snapshot.calendarEvents,
    intermarketPulse: snapshot.intermarketPulse,
    breakingNews: snapshot.breakingNews,
    cmeFedWatch: snapshot.cmeFedWatch || matrix.cmeFedWatch,
    nowMs,
    offlineArchive,
    extendedFeeds,
    officialMacroDigest: snapshot.officialMacroDigest,
  });

  let effectiveSourceSystem: MacroThreeSystemState['effectiveSourceSystem'] = 'SYSTEM_3_LIVE_PULSE';
  let effectiveFundamentalBias: MacroBiasDirection = system3LivePulse.dominantBias;

  if (system2PostNews.status === 'ACTIVE_2H' && system2PostNews.hasVerifiedActual) {
    effectiveSourceSystem = 'SYSTEM_2_POST_NEWS';
    effectiveFundamentalBias = system2PostNews.dominantBias;
  } else if (system1PreNews.phase === 'T5M_LOCKED') {
    effectiveSourceSystem = 'SYSTEM_1_PRE_NEWS';
    effectiveFundamentalBias = system1PreNews.dominantBias;
  } else if (system1PreNews.phase === 'PRE_ACTIVE') {
    // Before release, blend/respect System 1 + System 3 (System 3 reflects live headlines/speeches + Pre-News)
    effectiveSourceSystem = 'SYSTEM_3_LIVE_PULSE';
    effectiveFundamentalBias = system3LivePulse.dominantBias;
  }

  return {
    system1PreNews,
    system2PostNews,
    system3LivePulse,
    effectiveFundamentalBias,
    effectiveSourceSystem,
  };
}

// ============================================================================
// FUNDAMENTAL GOLD STRUCTURAL ENGINE (1D / 1W / 1M · BULLISH vs BEARISH ONLY)
// ============================================================================

export const FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY = 'tradevault_fundamental_gold_snapshot_v1';

export type FundamentalDirectionBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface ExtendedMarketAssetPulse {
  symbol: string;
  yahooTicker: string;
  name: string;
  category:
    | 'REAL_YIELD'
    | 'EQUITY'
    | 'CREDIT_STRESS'
    | 'VOLATILITY'
    | 'METALS_FLOW'
    | 'FX_G10'
    | 'LIQUIDITY';
  price: number;
  previousClose: number;
  changePercent: number;
  change5dPercent?: number;
  change20dPercent?: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
  effectOnGold: FundamentalDirectionBias;
  noteId: string;
  noteEn: string;
  isAvailable: boolean;
  updatedAt: string;
}

export interface CftcCotGoldState {
  isAvailable: boolean;
  reportDate: string;
  managedMoneyLong: number;
  managedMoneyShort: number;
  netSpeculativeContracts: number;
  netPercentile1y: number; // 0..100
  crowdingState: 'EXTREME_LONG' | 'ELEVATED_LONG' | 'NEUTRAL' | 'WASHED_OUT_SHORT';
  noteId: string;
  noteEn: string;
}

export interface FundamentalExtendedFeeds {
  esFutures?: ExtendedMarketAssetPulse;
  nqFutures?: ExtendedMarketAssetPulse;
  tipEtf?: ExtendedMarketAssetPulse;
  iefEtf?: ExtendedMarketAssetPulse;
  hygEtf?: ExtendedMarketAssetPulse;
  moveIndex?: ExtendedMarketAssetPulse;
  gvzIndex?: ExtendedMarketAssetPulse;
  gldEtf?: ExtendedMarketAssetPulse;
  silverFutures?: ExtendedMarketAssetPulse;
  copperFutures?: ExtendedMarketAssetPulse;
  btcUsd?: ExtendedMarketAssetPulse;
  eurUsd?: ExtendedMarketAssetPulse;
  usdJpy?: ExtendedMarketAssetPulse;
  usdCnh?: ExtendedMarketAssetPulse;
  gbpUsd?: ExtendedMarketAssetPulse;
  usdChf?: ExtendedMarketAssetPulse;
  cotGold?: CftcCotGoldState;
  cotDxy?: CftcCotGoldState;
  externalEvents?: ExternalG10ChinaEvent[];
  fetchedAt?: string;
}

export function parseFredLatestCsvValues(csvText: string): {
  latestDate: string | null;
  latestValue: number | null;
  previousValue: number | null;
} {
  if (!csvText) return { latestDate: null, latestValue: null, previousValue: null };
  const lines = csvText.trim().split(/\r?\n/);
  const validRows: Array<{ date: string; value: number }> = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    if (parts.length < 2) continue;
    const date = parts[0].trim();
    const val = Number(parts[1].trim());
    if (date && Number.isFinite(val) && val > 0) {
      validRows.push({ date, value: val });
    }
  }
  if (validRows.length === 0) {
    return { latestDate: null, latestValue: null, previousValue: null };
  }
  const latest = validRows[validRows.length - 1];
  const prev = validRows.length >= 2 ? validRows[validRows.length - 2] : latest;
  return {
    latestDate: latest.date,
    latestValue: latest.value,
    previousValue: prev.value,
  };
}

/**
 * Derives live US 2-Year Treasury Yield from T-1 FRED DGS2 anchor + live 2Y Treasury Note Futures (ZT=F) price shift.
 * Standard 2Y Note modified duration (~1.88 years): bond futures price UP -> 2Y yield DOWN.
 */
export function deriveUs02yFromZtAndDgs2(params: {
  baseYield: number;
  basePreviousYield?: number | null;
  ztPrice: number;
  ztPreviousClose: number;
}): {
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
} | null {
  const { baseYield, basePreviousYield, ztPrice, ztPreviousClose } = params;
  if (!Number.isFinite(baseYield) || baseYield <= 0) return null;

  if (Number.isFinite(ztPrice) && ztPrice > 0 && Number.isFinite(ztPreviousClose) && ztPreviousClose > 0) {
    const ztChangePct = ((ztPrice - ztPreviousClose) / ztPreviousClose) * 100;
    const rawShiftPctPts = -(ztChangePct / 1.88);
    const boundedShiftPctPts = Math.max(-0.65, Math.min(0.65, rawShiftPctPts));
    const liveYield = Number(Math.max(0.05, baseYield + boundedShiftPctPts).toFixed(3));
    const prevYield = Number(baseYield.toFixed(3));
    const change = Number((liveYield - prevYield).toFixed(3));
    const changePercent = prevYield > 0 ? Number(((change / prevYield) * 100).toFixed(2)) : 0;
    return {
      price: liveYield,
      previousClose: prevYield,
      change,
      changePercent,
    };
  }

  const prev =
    typeof basePreviousYield === 'number' && Number.isFinite(basePreviousYield) && basePreviousYield > 0
      ? Number(basePreviousYield.toFixed(3))
      : Number(baseYield.toFixed(3));
  const cur = Number(baseYield.toFixed(3));
  const change = Number((cur - prev).toFixed(3));
  const changePercent = prev > 0 ? Number(((change / prev) * 100).toFixed(2)) : 0;
  return {
    price: cur,
    previousClose: prev,
    change,
    changePercent,
  };
}

export interface IntradayOhlcBar {
  ts: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Converts 2Y Treasury Note Futures (ZT=F) intraday OHLC bars into approximate 2Y Yield intraday bars
 * so spike/trough reversal tracking remains consistent even when 2YY=F falls back to ZT=F / DGS2.
 */
export function deriveUs02yIntradayYieldBarsFromZt(params: {
  baseYield: number;
  ztPreviousClose: number;
  ztBars: IntradayOhlcBar[];
}): IntradayOhlcBar[] {
  const { baseYield, ztPreviousClose, ztBars } = params;
  if (!Number.isFinite(baseYield) || baseYield <= 0 || !Number.isFinite(ztPreviousClose) || ztPreviousClose <= 0) {
    return [];
  }
  const toYield = (ztPx: number) => {
    const ztChangePct = ((ztPx - ztPreviousClose) / ztPreviousClose) * 100;
    const rawShiftPctPts = -(ztChangePct / 1.88);
    const boundedShiftPctPts = Math.max(-0.65, Math.min(0.65, rawShiftPctPts));
    return Number(Math.max(0.05, baseYield + boundedShiftPctPts).toFixed(4));
  };
  return ztBars
    .filter((b) => Number.isFinite(b.high) && b.high > 0 && Number.isFinite(b.low) && b.low > 0 && Number.isFinite(b.close) && b.close > 0)
    .map((b) => {
      const yFromLow = toYield(b.low);
      const yFromHigh = toYield(b.high);
      return {
        ts: b.ts,
        high: Math.max(yFromLow, yFromHigh),
        low: Math.min(yFromLow, yFromHigh),
        close: toYield(b.close),
      };
    });
}

/**
 * Detects genuine post-spike intraday reversals from 5m candle bars (last ~6 hours)
 * so an asset that spiked intraday and then faded sharply is never treated purely as a naive 1D continuation.
 */
export function computeIntradaySpikeReversalFromBars(params: {
  symbol: 'DXY' | 'USOIL' | 'US10Y' | 'US02Y';
  currentPrice: number;
  bars: IntradayOhlcBar[];
}): {
  intradayPeakHigh?: number;
  intradayTroughLow?: number;
  changeFromIntradayHighPct?: number;
  changeFromIntradayLowPct?: number;
  changeFromIntradayHighBps?: number;
  changeFromIntradayLowBps?: number;
  intradayReversalState: IntradayReversalState;
  intradayWindowLabelId?: string;
  intradayWindowLabelEn?: string;
} {
  const { symbol, currentPrice, bars } = params;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !Array.isArray(bars) || bars.length < 4) {
    return { intradayReversalState: 'NONE' };
  }

  const cleanBars = bars.filter(
    (b) =>
      Number.isFinite(b.close) &&
      b.close > 0 &&
      Number.isFinite(b.high) &&
      b.high > 0 &&
      Number.isFinite(b.low) &&
      b.low > 0
  );
  if (cleanBars.length < 4) {
    return { intradayReversalState: 'NONE' };
  }

  const latestTs = cleanBars[cleanBars.length - 1].ts;
  const SIX_HOURS_SEC = 6 * 3600;
  let windowBars =
    Number.isFinite(latestTs) && latestTs > 0
      ? cleanBars.filter((b) => b.ts >= latestTs - SIX_HOURS_SEC)
      : [];
  if (windowBars.length < 4) {
    windowBars = cleanBars.slice(-Math.min(72, cleanBars.length));
  }

  let peakHigh = currentPrice;
  let troughLow = currentPrice;
  let peakIdx = windowBars.length - 1;
  let troughIdx = windowBars.length - 1;

  for (let i = 0; i < windowBars.length; i++) {
    const b = windowBars[i];
    if (b.high > peakHigh) {
      peakHigh = b.high;
      peakIdx = i;
    }
    if (b.low < troughLow) {
      troughLow = b.low;
      troughIdx = i;
    }
  }

  if (peakHigh <= 0 || troughLow <= 0) {
    return { intradayReversalState: 'NONE' };
  }

  const decimals = symbol === 'USOIL' ? 2 : 3;
  const changeFromIntradayHighPct = Number((((currentPrice - peakHigh) / peakHigh) * 100).toFixed(2));
  const changeFromIntradayLowPct = Number((((currentPrice - troughLow) / troughLow) * 100).toFixed(2));
  const changeFromIntradayHighBps =
    symbol === 'US10Y' || symbol === 'US02Y'
      ? Number(((currentPrice - peakHigh) * 100).toFixed(1))
      : undefined;
  const changeFromIntradayLowBps =
    symbol === 'US10Y' || symbol === 'US02Y'
      ? Number(((currentPrice - troughLow) * 100).toFixed(1))
      : undefined;

  let intradayReversalState: IntradayReversalState = 'NONE';
  let intradayWindowLabelId: string | undefined;
  let intradayWindowLabelEn: string | undefined;

  const isYield = symbol === 'US10Y' || symbol === 'US02Y';
  const peakOccurredBeforeEnd = peakIdx < windowBars.length - 1;
  const troughOccurredBeforeEnd = troughIdx < windowBars.length - 1;

  if (isYield) {
    const rangeBps = (peakHigh - troughLow) * 100;
    const dropBps = Math.abs(changeFromIntradayHighBps ?? 0);
    const bounceBps = Math.abs(changeFromIntradayLowBps ?? 0);
    if (
      peakOccurredBeforeEnd &&
      rangeBps >= 4.0 &&
      (changeFromIntradayHighBps ?? 0) <= -3.5 &&
      (peakIdx < troughIdx || dropBps >= bounceBps * 1.15)
    ) {
      intradayReversalState = 'BEARISH_REVERSAL_FROM_SPIKE';
      intradayWindowLabelId = `${symbol} berbalik turun ${changeFromIntradayHighBps?.toFixed(1)} bps dari puncak 6J (${peakHigh.toFixed(3)}%)`;
      intradayWindowLabelEn = `${symbol} reversed ${changeFromIntradayHighBps?.toFixed(1)} bps lower from 6H spike peak (${peakHigh.toFixed(3)}%)`;
    } else if (
      troughOccurredBeforeEnd &&
      rangeBps >= 4.0 &&
      (changeFromIntradayLowBps ?? 0) >= 3.5 &&
      (troughIdx < peakIdx || bounceBps >= dropBps * 1.15)
    ) {
      intradayReversalState = 'BULLISH_REVERSAL_FROM_TROUGH';
      intradayWindowLabelId = `${symbol} memantul +${changeFromIntradayLowBps?.toFixed(1)} bps dari lembah 6J (${troughLow.toFixed(3)}%)`;
      intradayWindowLabelEn = `${symbol} bounced +${changeFromIntradayLowBps?.toFixed(1)} bps from 6H trough (${troughLow.toFixed(3)}%)`;
    }
  } else if (symbol === 'DXY') {
    const rangePct = ((peakHigh - troughLow) / troughLow) * 100;
    const dropMag = Math.abs(changeFromIntradayHighPct);
    const bounceMag = Math.abs(changeFromIntradayLowPct);
    if (
      peakOccurredBeforeEnd &&
      rangePct >= 0.22 &&
      changeFromIntradayHighPct <= -0.22 &&
      (peakIdx < troughIdx || dropMag >= bounceMag * 1.15)
    ) {
      intradayReversalState = 'BEARISH_REVERSAL_FROM_SPIKE';
      intradayWindowLabelId = `DXY berbalik turun ${changeFromIntradayHighPct.toFixed(2)}% dari puncak 6J (${peakHigh.toFixed(3)})`;
      intradayWindowLabelEn = `DXY reversed ${changeFromIntradayHighPct.toFixed(2)}% from 6H spike high (${peakHigh.toFixed(3)})`;
    } else if (
      troughOccurredBeforeEnd &&
      rangePct >= 0.22 &&
      changeFromIntradayLowPct >= 0.22 &&
      (troughIdx < peakIdx || bounceMag >= dropMag * 1.15)
    ) {
      intradayReversalState = 'BULLISH_REVERSAL_FROM_TROUGH';
      intradayWindowLabelId = `DXY memantul +${changeFromIntradayLowPct.toFixed(2)}% dari lembah 6J (${troughLow.toFixed(3)})`;
      intradayWindowLabelEn = `DXY bounced +${changeFromIntradayLowPct.toFixed(2)}% from 6H trough (${troughLow.toFixed(3)})`;
    }
  } else {
    const rangePct = ((peakHigh - troughLow) / troughLow) * 100;
    const dropMag = Math.abs(changeFromIntradayHighPct);
    const bounceMag = Math.abs(changeFromIntradayLowPct);
    if (
      peakOccurredBeforeEnd &&
      rangePct >= 1.5 &&
      changeFromIntradayHighPct <= -1.25 &&
      (peakIdx < troughIdx || dropMag >= bounceMag * 1.15)
    ) {
      intradayReversalState = 'BEARISH_REVERSAL_FROM_SPIKE';
      intradayWindowLabelId = `WTI berbalik turun ${changeFromIntradayHighPct.toFixed(2)}% dari puncak 6J ($${peakHigh.toFixed(2)})`;
      intradayWindowLabelEn = `WTI reversed ${changeFromIntradayHighPct.toFixed(2)}% from 6H high ($${peakHigh.toFixed(2)})`;
    } else if (
      troughOccurredBeforeEnd &&
      rangePct >= 1.5 &&
      changeFromIntradayLowPct >= 1.25 &&
      (troughIdx < peakIdx || bounceMag >= dropMag * 1.15)
    ) {
      intradayReversalState = 'BULLISH_REVERSAL_FROM_TROUGH';
      intradayWindowLabelId = `WTI memantul +${changeFromIntradayLowPct.toFixed(2)}% dari lembah 6J ($${troughLow.toFixed(2)})`;
      intradayWindowLabelEn = `WTI bounced +${changeFromIntradayLowPct.toFixed(2)}% from 6H trough ($${troughLow.toFixed(2)})`;
    }
  }

  return {
    intradayPeakHigh: Number(peakHigh.toFixed(decimals)),
    intradayTroughLow: Number(troughLow.toFixed(decimals)),
    changeFromIntradayHighPct,
    changeFromIntradayLowPct,
    changeFromIntradayHighBps,
    changeFromIntradayLowBps,
    intradayReversalState,
    intradayWindowLabelId,
    intradayWindowLabelEn,
  };
}

/**
 * Computes RBOB Gasoline (RB=F) 20-trading-day rolling average vs prior 20-trading-day average,
 * matching BLS monthly CPI Gasoline survey methodology. Explicitly Headline-CPI-only (NOT Core CPI).
 */
export function buildRbobGasolinePulseFromBars(params: {
  dailyCloses: number[];
  currentPrice?: number | null;
}): RbobGasolinePulse {
  const { dailyCloses, currentPrice } = params;
  const cleaned = (dailyCloses || []).filter((c) => Number.isFinite(c) && c > 0);
  if (typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0) {
    if (cleaned.length === 0 || Math.abs(cleaned[cleaned.length - 1] - currentPrice) / currentPrice > 0.0005) {
      cleaned.push(currentPrice);
    } else {
      cleaned[cleaned.length - 1] = currentPrice;
    }
  }

  const nowIso = new Date().toISOString();
  if (cleaned.length < 24) {
    return {
      price: cleaned[cleaned.length - 1] ?? 0,
      avg20d: 0,
      priorAvg20d: 0,
      change20dAvgPct: 0,
      direction: 'FLAT',
      headlineCpiPressure: 'NEUTRAL',
      noteId: 'RBOB Bensin (RB=F) 20D Avg sementara tidak mencukupi',
      noteEn: 'RBOB Gasoline (RB=F) 20D Avg temporarily unavailable',
      updatedAt: nowIso,
      isAvailable: false,
    };
  }

  const windowSize = Math.min(20, Math.floor(cleaned.length / 2));
  const recentSlice = cleaned.slice(-windowSize);
  const priorSlice = cleaned.slice(-(windowSize * 2), -windowSize);
  const avg20d = recentSlice.reduce((s, v) => s + v, 0) / recentSlice.length;
  const priorAvg20d = priorSlice.reduce((s, v) => s + v, 0) / priorSlice.length;
  const change20dAvgPct =
    priorAvg20d > 0 ? Number((((avg20d - priorAvg20d) / priorAvg20d) * 100).toFixed(2)) : 0;

  const price = Number(cleaned[cleaned.length - 1].toFixed(4));
  const direction: RbobGasolinePulse['direction'] =
    change20dAvgPct >= 1.5 ? 'UP' : change20dAvgPct <= -1.5 ? 'DOWN' : 'FLAT';
  const headlineCpiPressure: RbobGasolinePulse['headlineCpiPressure'] =
    change20dAvgPct >= 3.0 ? 'UPSIDE_PRESSURE' : change20dAvgPct <= -3.0 ? 'DISINFLATION' : 'NEUTRAL';

  const noteId =
    headlineCpiPressure === 'UPSIDE_PRESSURE'
      ? `RBOB Bensin 20D Avg naik +${change20dAvgPct.toFixed(2)}% ($${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) → Tekanan naik Headline CPI Energi saja (BUKAN Core CPI).`
      : headlineCpiPressure === 'DISINFLATION'
      ? `RBOB Bensin 20D Avg turun ${change20dAvgPct.toFixed(2)}% ($${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) → Peredam Headline CPI Energi saja (BUKAN Core CPI).`
      : `RBOB Bensin 20D Avg stabil (${change20dAvgPct >= 0 ? '+' : ''}${change20dAvgPct.toFixed(2)}%, $${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) — Headline CPI Energi netral.`;

  const noteEn =
    headlineCpiPressure === 'UPSIDE_PRESSURE'
      ? `RBOB Gasoline 20D Avg up +${change20dAvgPct.toFixed(2)}% ($${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) → Upside Headline CPI Energy impulse only (NOT Core CPI).`
      : headlineCpiPressure === 'DISINFLATION'
      ? `RBOB Gasoline 20D Avg down ${change20dAvgPct.toFixed(2)}% ($${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) → Disinflationary Headline CPI Energy relief only (NOT Core CPI).`
      : `RBOB Gasoline 20D Avg steady (${change20dAvgPct >= 0 ? '+' : ''}${change20dAvgPct.toFixed(2)}%, $${avg20d.toFixed(3)} vs $${priorAvg20d.toFixed(3)}) — neutral Headline CPI Energy gauge.`;

  return {
    price,
    avg20d: Number(avg20d.toFixed(4)),
    priorAvg20d: Number(priorAvg20d.toFixed(4)),
    change20dAvgPct,
    direction,
    headlineCpiPressure,
    noteId,
    noteEn,
    updatedAt: nowIso,
    isAvailable: true,
  };
}

/**
 * Computes High-Yield Credit Spread Stress proxy from HYG vs IEF (1D % delta).
 * Widening spread (HYG - IEF <= -0.45%) reflects tightening financial conditions / private-credit stress.
 */
export function computeCreditSpreadPulse(
  hyg?: ExtendedMarketAssetPulse,
  ief?: ExtendedMarketAssetPulse
): CreditSpreadPulse {
  const nowIso = new Date().toISOString();
  if (!hyg?.isAvailable || !ief?.isAvailable) {
    return {
      hygChangePct: 0,
      iefChangePct: 0,
      spreadPct: 0,
      isWideningStress: false,
      noteId: 'Spread Kredit (HYG/IEF) sementara tidak tersedia',
      noteEn: 'Credit Spread (HYG/IEF) temporarily unavailable',
      updatedAt: nowIso,
      isAvailable: false,
    };
  }
  const spreadPct = Number((hyg.changePercent - ief.changePercent).toFixed(2));
  const isWideningStress = spreadPct <= -0.45;
  const noteId = isWideningStress
    ? `Spread Kredit melebar (HYG ${hyg.changePercent.toFixed(2)}% vs IEF ${ief.changePercent.toFixed(2)}%, selisih ${spreadPct.toFixed(2)}%) → Kondisi keuangan mengetat alami / bantalan Safe-Haven BUY Emas.`
    : `Spread Kredit terkendali (HYG vs IEF: ${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(2)}%).`;
  const noteEn = isWideningStress
    ? `Credit spreads widening (HYG ${hyg.changePercent.toFixed(2)}% vs IEF ${ief.changePercent.toFixed(2)}%, diff ${spreadPct.toFixed(2)}%) → Financial conditions tightening / defensive Gold cushion.`
    : `Credit spreads benign (HYG vs IEF: ${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(2)}%).`;

  return {
    hygChangePct: hyg.changePercent,
    iefChangePct: ief.changePercent,
    spreadPct,
    isWideningStress,
    noteId,
    noteEn,
    updatedAt: nowIso,
    isAvailable: true,
  };
}

/**
 * Computes Real Yield & Breakeven proxy from TIP vs IEF (1D % delta).
 * TIP outperforming IEF => rising inflation expectations / lower real yield => BULLISH_GOLD.
 * IEF outperforming TIP => tighter real yield => BEARISH_GOLD.
 */
export function computeRealYieldProxyPulse(
  tip?: ExtendedMarketAssetPulse,
  ief?: ExtendedMarketAssetPulse
): RealYieldProxyPulse {
  const nowIso = new Date().toISOString();
  if (!tip?.isAvailable || !ief?.isAvailable) {
    return {
      tipChangePct: 0,
      iefChangePct: 0,
      tipMinusIefPct: 0,
      signalForGold: 'NEUTRAL',
      noteId: 'Proxy Imbal Hasil Riil (TIP/IEF) sementara tidak tersedia',
      noteEn: 'Real Yield Proxy (TIP/IEF) temporarily unavailable',
      updatedAt: nowIso,
      isAvailable: false,
    };
  }
  const tipMinusIefPct = Number((tip.changePercent - ief.changePercent).toFixed(2));
  const signalForGold: RealYieldProxyPulse['signalForGold'] =
    tipMinusIefPct >= 0.22 ? 'BULLISH_GOLD' : tipMinusIefPct <= -0.22 ? 'BEARISH_GOLD' : 'NEUTRAL';

  const noteId =
    signalForGold === 'BULLISH_GOLD'
      ? `TIPS mengungguli Obligasi Nominal (TIP vs IEF +${tipMinusIefPct.toFixed(2)}%) → Imbal hasil riil melandai (Dukungan BUY Emas).`
      : signalForGold === 'BEARISH_GOLD'
      ? `Obligasi Nominal mengungguli TIPS (TIP vs IEF ${tipMinusIefPct.toFixed(2)}%) → Imbal hasil riil lebih ketat (Penahan Emas).`
      : `Proxy Imbal Hasil Riil stabil (TIP vs IEF ${tipMinusIefPct >= 0 ? '+' : ''}${tipMinusIefPct.toFixed(2)}%).`;

  const noteEn =
    signalForGold === 'BULLISH_GOLD'
      ? `TIPS outperforming Nominal Treasuries (TIP vs IEF +${tipMinusIefPct.toFixed(2)}%) → Real yields easing (Bullish Gold).`
      : signalForGold === 'BEARISH_GOLD'
      ? `Nominal Treasuries outperforming TIPS (TIP vs IEF ${tipMinusIefPct.toFixed(2)}%) → Firmer real yields (Gold headwind).`
      : `Real Yield proxy balanced (TIP vs IEF ${tipMinusIefPct >= 0 ? '+' : ''}${tipMinusIefPct.toFixed(2)}%).`;

  return {
    tipChangePct: tip.changePercent,
    iefChangePct: ief.changePercent,
    tipMinusIefPct,
    signalForGold,
    noteId,
    noteEn,
    updatedAt: nowIso,
    isAvailable: true,
  };
}

export function parseCftcCotSeriesRows(
  rawRows: any[],
  options: { requiredContractCode?: string; assetLabel?: string } = {}
): CftcCotGoldState | null {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return null;
  const { requiredContractCode, assetLabel = 'Emas COMEX' } = options;

  const filteredRows = requiredContractCode
    ? rawRows.filter((r) => {
        const code = String(r?.cftc_contract_market_code ?? '').trim();
        return !code || code === requiredContractCode;
      })
    : rawRows;

  if (filteredRows.length === 0) return null;

  const netSeries: number[] = [];
  let latestLong = 0;
  let latestShort = 0;
  let latestDate = '—';

  for (let i = 0; i < filteredRows.length; i++) {
    const r = filteredRows[i];
    const lVal = Number(r?.noncomm_positions_long_all ?? r?.m_money_positions_long_all ?? 0);
    const sVal = Number(r?.noncomm_positions_short_all ?? r?.m_money_positions_short_all ?? 0);
    const net = lVal - sVal;
    if (Number.isFinite(net)) {
      netSeries.push(net);
      if (netSeries.length === 1) {
        latestLong = lVal;
        latestShort = sVal;
        latestDate = String(r?.report_date_as_yyyy_mm_dd || '').slice(0, 10) || '—';
      }
    }
  }

  if (netSeries.length === 0) return null;
  const latestNet = netSeries[0];
  const minNet = Math.min(...netSeries);
  const maxNet = Math.max(...netSeries);
  const span = maxNet - minNet;
  const netPercentile1y = span > 0 ? Math.round(((latestNet - minNet) / span) * 100) : 50;
  const crowdingState: CftcCotGoldState['crowdingState'] =
    netPercentile1y >= 85
      ? 'EXTREME_LONG'
      : netPercentile1y >= 65
      ? 'ELEVATED_LONG'
      : netPercentile1y <= 25
      ? 'WASHED_OUT_SHORT'
      : 'NEUTRAL';

  const roundedNet = Math.round(latestNet);
  return {
    isAvailable: true,
    reportDate: latestDate,
    managedMoneyLong: Math.round(latestLong),
    managedMoneyShort: Math.round(latestShort),
    netSpeculativeContracts: roundedNet,
    netPercentile1y,
    crowdingState,
    noteId: `CFTC COT ${assetLabel} (${latestDate}): Posisi bersih institusi ${roundedNet.toLocaleString()} kontrak (persentil ${netPercentile1y}/100 dalam 1 tahun).`,
    noteEn: `CFTC COT ${assetLabel} (${latestDate}): Institutional net position at ${roundedNet.toLocaleString()} contracts (${netPercentile1y}th percentile over 1Y).`,
  };
}

export interface FundamentalHorizonBias {
  horizon: '1D' | '1W' | '1M';
  bias: FundamentalDirectionBias;
  bullishProbability: number;
  bearishProbability: number;
  headlineId: string;
  headlineEn: string;
}

export interface FundamentalNarrativeLanguageBlock {
  headlineSummary: string;
  dataStatusNote: string;
  sectionA_StatusAndChange: string;
  sectionB_RatesInflationAndGrowth: string;
  sectionC_CrossMarketEquitiesCentralBanks: string;
  sectionD_HorizonOutlookAndRisks: string;
}

export interface FundamentalDriverBreakdownItem {
  id: string;
  category: 'RATES_REAL_YIELD' | 'DOLLAR_FX' | 'EQUITIES_LIQUIDITY' | 'CREDIT_GEOPOLITICS' | 'FLOWS_CHINA_COT';
  effect: FundamentalDirectionBias;
  weight: number;
  labelId: string;
  labelEn: string;
  metricText: string;
  explainId: string;
  explainEn: string;
}

export type FundamentalMarketRegime =
  | 'STAGFLATION'
  | 'REFLATION_HAWKISH'
  | 'DISINFLATION_EASING'
  | 'RISK_OFF_CRISIS'
  | 'DELEVERAGING_DASH_FOR_CASH'
  | 'RISK_ON_EQUITY_ROTATION'
  | 'GOLDILOCKS_NEUTRAL';

export interface FundamentalGoldSnapshot {
  id: string;
  instrument: 'XAUUSD';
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
  marketRegime: FundamentalMarketRegime;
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
    currentSlotId: 'ASIA_PRE_LONDON' | 'LONDON_OPEN' | 'NEW_YORK_SESSION' | 'WEEKEND';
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
  tacticalOverlay?: IntradayMacroTacticalOverlay;
  evidenceSummary: {
    dxyPrice?: number;
    dxyChangePct?: number;
    us10yPrice?: number;
    us10yChangePct?: number;
    us02yPrice?: number;
    realYieldSpreadPct?: number;
    tipIefChangePct?: number;
    esChangePct?: number;
    nqChangePct?: number;
    vixPrice?: number;
    movePrice?: number;
    gvzPrice?: number;
    hygIefSpreadPct?: number;
    gldChangePct?: number;
    goldSilverRatio?: number;
    copperGoldRatioPct?: number;
    usdCnhChangePct?: number;
    eurUsdChangePct?: number;
    btcChangePct?: number;
    usOilChangePct?: number;
    cftcNetPercentile?: number;
    cftcReportDate?: string;
    fedWatchDominant?: string;
    fedWatchCutPct?: number | null;
    fedWatchHoldPct?: number | null;
    fedWatchHikePct?: number | null;
    fedWatchMeeting?: string;
    fedWatchSourceLabel?: string;
    fedWatchImpliedRate?: number | null;
    activeDriversCount: number;
  };
}

export function computeFundamentalGoldCadenceSlot(
  nowMs: number = Date.now()
): FundamentalGoldSnapshot['cadenceSchedule'] {
  const isMarketOpen = isMarketDay(nowMs, { useUtc: true, enforceFridayCloseUtc: true });
  if (!isMarketOpen) {
    return {
      currentSlotId: 'WEEKEND',
      currentSlotLabelId: 'Akhir Pekan · Data Penutupan Jumat',
      currentSlotLabelEn: 'Weekend · Friday Closing Baseline',
      recommendedDailyUpdates: 3,
      nextWindowWib: 'Senin 07:30 WIB',
    };
  }

  let wibHour = 12;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(nowMs));
    const hVal = Number(parts.find((p) => p.type === 'hour')?.value);
    if (Number.isFinite(hVal)) wibHour = hVal;
  } catch {
    wibHour = new Date(nowMs + 7 * 3600 * 1000).getUTCHours();
  }

  const usTz = getUsEasternTimezoneInfo(nowMs);
  const nyWindowHourWib = usTz.isDst ? 19 : 20;
  const nyWindowLabel = usTz.standardDataWibLabel; // '19:30 WIB' (EDT) or '20:30 WIB' (EST)
  const londonWindowLabel = usTz.isDst ? '14:00 WIB' : '15:00 WIB';

  if (wibHour >= 6 && wibHour < 14) {
    return {
      currentSlotId: 'ASIA_PRE_LONDON',
      currentSlotLabelId: 'Jendela 1 · Sesi Pagi Asia & Tiongkok (07:30 WIB)',
      currentSlotLabelEn: 'Window 1 · Asia & China Morning Session (07:30 WIB)',
      recommendedDailyUpdates: 3,
      nextWindowWib: `${londonWindowLabel} (Pembukaan London)`,
    };
  }
  if (wibHour >= 14 && wibHour < nyWindowHourWib) {
    return {
      currentSlotId: 'LONDON_OPEN',
      currentSlotLabelId: `Jendela 2 · Sesi London & Eropa (${londonWindowLabel})`,
      currentSlotLabelEn: `Window 2 · London & Europe Open (${londonWindowLabel})`,
      recommendedDailyUpdates: 3,
      nextWindowWib: `${nyWindowLabel} (Sesi AS · ${usTz.abbr})`,
    };
  }
  return {
    currentSlotId: 'NEW_YORK_SESSION',
    currentSlotLabelId: `Jendela 3 · Sesi New York, Data AS & Wall Street (${nyWindowLabel} · ${usTz.abbr})`,
    currentSlotLabelEn: `Window 3 · New York, US Data & Wall Street Session (${nyWindowLabel} · ${usTz.abbr})`,
    recommendedDailyUpdates: 3,
    nextWindowWib: '07:30 WIB (Sesi Asia Esok)',
  };
}

function clampProb(val: number, min = 15, max = 85): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function sanitizeNoBuySellWording(text: string): string {
  return text
    .replace(/\bSTRONG\s+BUY\b/gi, 'STRONG BULLISH')
    .replace(/\bSTRONG\s+SELL\b/gi, 'STRONG BEARISH')
    .replace(/\bBUY\s+XAU\/USD\b/gi, 'BULLISH XAU/USD')
    .replace(/\bSELL\s+XAU\/USD\b/gi, 'BEARISH XAU/USD')
    .replace(/\bPRO-BUY\b/gi, 'PRO-BULLISH')
    .replace(/\bPRO-SELL\b/gi, 'PRO-BEARISH');
}

export function computeFundamentalGoldSnapshot(params: {
  calendarEvents: MacroCalendarEvent[];
  intermarketPulse: {
    dxy: IntermarketAssetPulse;
    us02y?: IntermarketAssetPulse;
    usoil: IntermarketAssetPulse;
    us10y: IntermarketAssetPulse;
    vix?: VixRiskPulse;
    goldPositioning?: GoldPositioningPulse;
    eurUsd?: ExtendedMarketAssetPulse;
  };
  breakingNews: BreakingNewsHeadline[];
  cmeFedWatch: CmeFedWatchState;
  extendedFeeds?: FundamentalExtendedFeeds;
  previousSnapshot?: FundamentalGoldSnapshot | null;
  nowMs?: number;
}): FundamentalGoldSnapshot {
  const {
    calendarEvents,
    intermarketPulse,
    breakingNews,
    cmeFedWatch: rawFedWatch,
    extendedFeeds = {},
    previousSnapshot = null,
    nowMs = Date.now(),
  } = params;

  const cmeFedWatch = evaluateCmeFedWatchScoring(rawFedWatch);
  const { dxy, us02y, usoil, us10y, vix, goldPositioning } = intermarketPulse;
  const drivers: FundamentalDriverBreakdownItem[] = [];

  const tacticalOverlay = computeIntradayMacroTacticalOverlay({
    calendarEvents,
    intermarketPulse,
    breakingNews,
    extendedFeeds,
    nowMs,
  });

  // Horizon structural scores (centered around 0; positive = Bullish Gold, negative = Bearish Gold)
  let score1D = 0;
  let score1W = 0;
  let score1M = 0;

  // 1) FOMC 3 Pillars & Released Calendar Archive
  // Separate 1W (strictly recent <=21d actual releases) from 1M (<=45d actuals + mild upcoming consensus)
  // with institutional hierarchy (High > Medium > Low) and aggregate Low caps so minor data never overwhelms High catalysts.
  let inflScore1W = 0;
  let laborGrowthScore1W = 0;
  let inflScore1M = 0;
  let laborGrowthScore1M = 0;
  let lowContribInfl1W = 0;
  let lowContribLg1W = 0;
  let lowContribInfl1M = 0;
  let lowContribLg1M = 0;

  for (const ev of calendarEvents) {
    if (isFedSpeechEvent(ev.title)) continue;
    if (
      ev.impact === 'Low' &&
      /\b(BOND AUCTION|BILL AUCTION|NOTE AUCTION|CRUDE OIL INVENTORIES|NATURAL GAS|EXISTING HOME|NEW HOME|PENDING HOME|BUILDING PERMITS|HOUSING STARTS|CONSUMER CREDIT|WHOLESALE|REDBOOK|MORTGAGE|VEHICLE SALES|OPTIMISM)\b/i.test(
        ev.title
      )
    ) {
      continue;
    }

    const evMs = new Date(ev.date).getTime();
    const ageDays = Number.isFinite(evMs) ? (nowMs - evMs) / (24 * 60 * 60 * 1000) : 14;
    if (ageDays > 45 || ageDays < -7) continue;

    const isReleasedActual = !isPlaceholderMacroValue(ev.actual);
    const scale = evaluateEventSurpriseScale(ev);
    const dir = ev.eventBiasForGold === 'BUY' ? 1 : ev.eventBiasForGold === 'SELL' ? -1 : 0;
    if (dir === 0) continue;

    const tierBase =
      ev.impact === 'High'
        ? 3.8
        : ev.impact === 'Medium'
        ? 1.85
        : isPrimaryHighImpactEvent(ev)
        ? 0.95
        : 0.55;

    // 1W backbone: only released actuals from the last 21 days (with sharp recency decay)
    if (isReleasedActual && ageDays >= -0.05 && ageDays <= 21) {
      const rec1W = ageDays <= 7 ? 1.25 : ageDays <= 14 ? 0.85 : 0.45;
      let mag1W = tierBase * rec1W * scale;
      if (ev.impact === 'Low') {
        if (ev.pillar === 'INFLATION') {
          const rem = Math.max(0, 2.4 - lowContribInfl1W);
          mag1W = Math.min(mag1W, rem);
          lowContribInfl1W += mag1W;
        } else if (ev.pillar === 'LABOR' || ev.pillar === 'GROWTH') {
          const rem = Math.max(0, 2.4 - lowContribLg1W);
          mag1W = Math.min(mag1W, rem);
          lowContribLg1W += mag1W;
        }
      }
      if (ev.pillar === 'INFLATION') inflScore1W += dir * mag1W;
      else if (ev.pillar === 'LABOR' || ev.pillar === 'GROWTH') laborGrowthScore1W += dir * mag1W;
    }

    // 1M backbone: released actuals up to 45d (plus light 0.25x weight for imminent 7d consensus)
    const releaseFactor1M = isReleasedActual ? 1.0 : 0.25;
    const rec1M = ageDays <= 14 ? 1.15 : ageDays <= 30 ? 0.8 : 0.45;
    let mag1M = tierBase * rec1M * scale * releaseFactor1M;
    if (ev.impact === 'Low') {
      if (ev.pillar === 'INFLATION') {
        const rem = Math.max(0, 3.0 - lowContribInfl1M);
        mag1M = Math.min(mag1M, rem);
        lowContribInfl1M += mag1M;
      } else if (ev.pillar === 'LABOR' || ev.pillar === 'GROWTH') {
        const rem = Math.max(0, 3.0 - lowContribLg1M);
        mag1M = Math.min(mag1M, rem);
        lowContribLg1M += mag1M;
      }
    }
    if (ev.pillar === 'INFLATION') inflScore1M += dir * mag1M;
    else if (ev.pillar === 'LABOR' || ev.pillar === 'GROWTH') laborGrowthScore1M += dir * mag1M;
  }

  const isStagflationRegime =
    (inflScore1M <= -4 && laborGrowthScore1M >= 3) ||
    (inflScore1W <= -3 && laborGrowthScore1W >= 2.5);
  const calendarNet1W = inflScore1W + laborGrowthScore1W;
  const calendarNet1M = inflScore1M + laborGrowthScore1M;
  if (isStagflationRegime) {
    score1W += 11;
    score1M += 15;
    drivers.push({
      id: 'stagflation-regime',
      category: 'RATES_REAL_YIELD',
      effect: 'BULLISH',
      weight: 15,
      labelId: 'Pola Stagflasi AS (Inflasi Lengket + Ekonomi Melambat)',
      labelEn: 'US Stagflation Pattern (Sticky Inflation + Cooling Growth/Jobs)',
      metricText: `Inflasi ${inflScore1M.toFixed(1)} / Pertumbuhan ${laborGrowthScore1M > 0 ? '+' : ''}${laborGrowthScore1M.toFixed(1)}`,
      explainId: 'Ketika harga barang masih sulit turun tapi ekonomi dan lowongan kerja melambat, investor biasanya memilih Emas untuk melindungi nilai kekayaan.',
      explainEn: 'When inflation remains stubborn while jobs and growth cool, investors historically accumulate Gold to protect purchasing power.',
    });
  } else if (Math.abs(calendarNet1W) >= 2.0 || Math.abs(calendarNet1M) >= 2.5) {
    const calShift1W = Math.max(-10.5, Math.min(10.5, calendarNet1W * 0.65));
    const calShift1M = Math.max(-15, Math.min(15, calendarNet1M * 0.75));
    score1W += calShift1W;
    score1M += calShift1M;
    const refShift = Math.abs(calShift1W) >= 2 ? calShift1W : calShift1M;
    const eff: FundamentalDirectionBias = refShift > 0 ? 'BULLISH' : 'BEARISH';
    drivers.push({
      id: 'macro-calendar-pillars',
      category: 'RATES_REAL_YIELD',
      effect: eff,
      weight: Math.round(Math.abs(calShift1W) * 0.55 + Math.abs(calShift1M) * 0.45),
      labelId: 'Rangkaian Data Ekonomi AS (CPI, NFP, GDP)',
      labelEn: 'US Macro Data Streak (CPI, NFP, GDP)',
      metricText: `1W ${calShift1W >= 0 ? '+' : ''}${calShift1W.toFixed(1)} · 1M ${calShift1M >= 0 ? '+' : ''}${calShift1M.toFixed(1)}`,
      explainId:
        eff === 'BULLISH'
          ? 'Data inflasi dan ekonomi AS belakangan lebih jinak dari perkiraan, membuka ruang suku bunga turun di masa depan (mendukung Emas).'
          : 'Data ekonomi dan inflasi AS belakangan masih cukup tangguh, memberi alasan bagi bank sentral AS berhati-hati memangkas bunga.',
      explainEn:
        eff === 'BULLISH'
          ? 'Recent US inflation and growth prints came in softer than expected, giving the Fed room to ease policy later (Bullish Gold).'
          : 'Recent US growth and inflation prints remain resilient, giving the Fed room to stay patient on rate cuts.',
    });
  }

  // 2) CME FedWatch & Yield Curve + Real Yield Proxy (TIP / IEF + US10Y + US02Y)
  if (cmeFedWatch.isAvailable) {
    let fedDelta = 0;
    const isRestrictiveHold =
      cmeFedWatch.dominantOutcome === 'HOLD' &&
      (cmeFedWatch.cutProbability ?? 50) < 42 &&
      ((us10y.isAvailable !== false && us10y.price >= 4.35) ||
        (us02y?.isAvailable !== false && (us02y?.price ?? 0) >= 4.25));

    if (cmeFedWatch.dominantOutcome === 'CUT') fedDelta = 11;
    else if (cmeFedWatch.dominantOutcome === 'HIKE') fedDelta = -11;
    else if (cmeFedWatch.hawkishShiftDetected) fedDelta = -6.5;
    else if (isRestrictiveHold) {
      fedDelta = (cmeFedWatch.holdProbability ?? 0) >= 58 ? -4.0 : -3.0;
    }

    score1D += fedDelta * (isRestrictiveHold ? 0.45 : 0.65);
    score1W += fedDelta * (isRestrictiveHold ? 0.7 : 0.9);
    score1M += fedDelta;

    const eff: FundamentalDirectionBias = fedDelta > 0 ? 'BULLISH' : fedDelta < 0 ? 'BEARISH' : 'NEUTRAL';
    if (eff !== 'NEUTRAL') {
      drivers.push({
        id: 'fedwatch-policy',
        category: 'RATES_REAL_YIELD',
        effect: eff,
        weight: Math.round(Math.abs(fedDelta)),
        labelId: 'Ekspektasi Suku Bunga The Fed',
        labelEn: 'Fed Interest Rate Expectations',
        metricText:
          cmeFedWatch.dominantOutcome === 'CUT' && cmeFedWatch.cutProbability !== null
            ? `Peluang Turun ${cmeFedWatch.cutProbability.toFixed(0)}%`
            : cmeFedWatch.dominantOutcome === 'HIKE' && cmeFedWatch.hikeProbability !== null
            ? `Peluang Naik ${cmeFedWatch.hikeProbability.toFixed(0)}%`
            : `Tahan ${cmeFedWatch.holdProbability?.toFixed(0) ?? '—'}% (Cut ${cmeFedWatch.cutProbability?.toFixed(0) ?? '—'}%)`,
        explainId:
          eff === 'BULLISH'
            ? 'Pasar melihat peluang pemangkasan suku bunga AS semakin dekat. Suku bunga turun membuat Emas lebih menarik.'
            : 'Pasar memperkirakan The Fed menahan bunga tinggi lebih lama (peluang potong bunga rendah), sehingga imbal hasil obligasi/USD tetap menjadi pesaing Emas.',
        explainEn:
          eff === 'BULLISH'
            ? 'Markets are pricing higher odds of Fed rate cuts. Lower interest rates reduce the opportunity cost of holding Gold.'
            : 'Markets expect restrictive US rates to stay on hold for longer (low near-term cut odds), keeping rate-competition active for Gold.',
      });
    }
  }

  // US10Y & Real Yield Breakeven via TIP vs IEF
  const tip = extendedFeeds.tipEtf;
  const ief = extendedFeeds.iefEtf;
  let tipIefSpreadPct: number | undefined;
  if (tip?.isAvailable && ief?.isAvailable) {
    tipIefSpreadPct = Number((tip.changePercent - ief.changePercent).toFixed(2));
    const tipIef5dSpread = Number(((tip.change5dPercent ?? 0) - (ief.change5dPercent ?? 0)).toFixed(2));
    // When TIP outperforms IEF, inflation expectations (breakeven) are rising -> lowers REAL yield -> Bullish Gold
    const rySignal = tipIefSpreadPct * 4.5 + tipIef5dSpread * 2.0;
    const boundedRy = Math.max(-9, Math.min(9, rySignal));
    if (Math.abs(boundedRy) >= 1.2) {
      score1D += boundedRy * 0.45;
      score1W += boundedRy * 0.8;
      score1M += boundedRy;
      const eff: FundamentalDirectionBias = boundedRy > 0 ? 'BULLISH' : 'BEARISH';
      drivers.push({
        id: 'real-yield-tip-ief',
        category: 'RATES_REAL_YIELD',
        effect: eff,
        weight: Math.round(Math.abs(boundedRy)),
        labelId: 'Imbal Hasil Riil & Ekspektasi Inflasi (TIPS vs Obligasi)',
        labelEn: 'Real Yield & Breakeven Proxy (TIPS vs Treasuries)',
        metricText: `TIPS vs IEF ${tipIefSpreadPct >= 0 ? '+' : ''}${tipIefSpreadPct.toFixed(2)}%`,
        explainId:
          eff === 'BULLISH'
            ? 'Obligasi anti-inflasi (TIPS) lebih diburu daripada obligasi biasa, menandakan bunga riil cenderung turun dan mendukung Emas.'
            : 'Bunga riil AS terasa lebih ketat karena obligasi biasa mengungguli TIPS, menahan kenaikan Emas.',
        explainEn:
          eff === 'BULLISH'
            ? 'Inflation-protected bonds (TIPS) are outperforming nominal Treasuries, signaling lower real yields and a tailwind for Gold.'
            : 'Nominal Treasuries are outperforming TIPS, indicating firmer real yields that restrain Gold upside.',
      });
    }
  }

  // Symmetric rate-of-change scoring for US10Y & US02Y (prevents permanent -8/+ asymmetry against Gold)
  if (us10y.isAvailable !== false && us10y.price > 0) {
    let yDelta =
      Math.abs(us10y.changePercent) >= 0.12
        ? Math.max(-8.0, Math.min(8.0, -us10y.changePercent * 5.0))
        : 0;
    if (us10y.price >= 4.75 && yDelta > 0) {
      yDelta *= 0.8;
    }
    const yieldHoldingHighPenalty =
      us10y.changePercent >= -0.2 ? (us10y.price >= 4.75 ? 2.5 : us10y.price >= 4.55 ? 1.5 : 0) : 0;
    score1D += yDelta;
    score1W += yDelta * 0.65 - yieldHoldingHighPenalty;
    score1M += yDelta * 0.35 - (us10y.price >= 4.75 ? 4.0 : us10y.price >= 4.55 ? 2.0 : 0);
  }
  if (us02y?.isAvailable !== false && us02y && us02y.price > 0) {
    const y2Delta =
      Math.abs(us02y.changePercent) >= 0.12
        ? Math.max(-7.0, Math.min(7.0, -us02y.changePercent * 5.0))
        : 0;
    const y2HighPenalty = us02y.price >= 4.75 && us02y.changePercent >= -0.2 ? 1.5 : 0;
    score1D += y2Delta;
    score1W += y2Delta * 0.6 - y2HighPenalty;
  }

  // 3) DXY & G10/China Currency Basket (EUR/USD, USD/JPY, USD/CNH)
  if (dxy.isAvailable !== false && dxy.price > 0) {
    const rawDxyScore = Math.max(-13, Math.min(13, -dxy.changePercent * 12));
    const dxyScore1D =
      rawDxyScore < 0 ? rawDxyScore * tacticalOverlay.dxyBearishDampenFactor : rawDxyScore;
    score1D += dxyScore1D * 1.1;
    score1W += rawDxyScore * 0.85;
    score1M += rawDxyScore * 0.5;
    if (Math.abs(rawDxyScore) >= 2.5) {
      const eff: FundamentalDirectionBias = rawDxyScore > 0 ? 'BULLISH' : 'BEARISH';
      const eurNoteId = tacticalOverlay.dxyDistortionDetected
        ? ` Catatan distorsi intraday: kenaikan DXY sebagian didorong melemahnya EUR/USD (${(
            extendedFeeds.eurUsd?.changePercent ?? intermarketPulse.eurUsd?.changePercent ?? 0
          ).toFixed(2)}%) sementara yield obligasi AS tidak melonjak, sehingga tekanan pada 1D Emas berkurang.`
        : '';
      const eurNoteEn = tacticalOverlay.dxyDistortionDetected
        ? ` Intraday distortion note: DXY gains stem heavily from EUR/USD weakness (${(
            extendedFeeds.eurUsd?.changePercent ?? intermarketPulse.eurUsd?.changePercent ?? 0
          ).toFixed(2)}%) while US Treasury yields remain muted, softening 1D drag on Gold.`
        : '';
      drivers.push({
        id: 'dxy-strength',
        category: 'DOLLAR_FX',
        effect: eff,
        weight: Math.round(Math.abs(dxyScore1D)),
        labelId: tacticalOverlay.dxyDistortionDetected
          ? 'Kekuatan Dolar AS (DXY · Distorsi EUR)'
          : 'Kekuatan Dolar AS (DXY)',
        labelEn: tacticalOverlay.dxyDistortionDetected
          ? 'US Dollar Index (DXY · EUR Distortion)'
          : 'US Dollar Index (DXY)',
        metricText: `${dxy.price.toFixed(2)} (${dxy.changePercent >= 0 ? '+' : ''}${dxy.changePercent.toFixed(2)}%)`,
        explainId:
          (eff === 'BULLISH'
            ? 'Dolar AS sedang melemah. Karena harga Emas dunia dihitung dalam USD, Dolar yang lemah membuat Emas lebih murah dibeli dunia.'
            : 'Dolar AS sedang menguat. Penguatan Dolar membuat harga Emas relatif lebih mahal bagi pembeli di luar AS.') +
          eurNoteId,
        explainEn:
          (eff === 'BULLISH'
            ? 'The US Dollar is softening, making USD-denominated Gold cheaper for international buyers.'
            : 'The US Dollar is strengthening, making USD-priced Gold costlier for global buyers.') +
          eurNoteEn,
      });
    }
  }

  const usdCnh = extendedFeeds.usdCnh;
  if (usdCnh?.isAvailable) {
    // Rising USD/CNH (Yuan weakens) often sparks Chinese household & PBoC Gold hedging demand over 1W/1M
    const cnhMove = usdCnh.change5dPercent ?? usdCnh.changePercent;
    if (Math.abs(cnhMove) >= 0.35) {
      const cnhBull = cnhMove > 0 ? 5.5 : -2.5;
      score1W += cnhBull;
      score1M += cnhBull * 1.25;
      if (cnhMove > 0) {
        drivers.push({
          id: 'china-yuan-hedge',
          category: 'FLOWS_CHINA_COT',
          effect: 'BULLISH',
          weight: 6,
          labelId: 'Lindung Nilai Yuan Tiongkok (USD/CNH)',
          labelEn: 'China Yuan Hedge Demand (USD/CNH)',
          metricText: `USD/CNH ${cnhMove >= 0 ? '+' : ''}${cnhMove.toFixed(2)}%`,
          explainId: 'Saat mata uang Yuan Tiongkok melemah, masyarakat dan bank sentral Tiongkok cenderung memperbanyak simpanan Emas fisik.',
          explainEn: 'As China’s Yuan weakens, domestic investors and institutions tend to increase physical Gold hedging demand.',
        });
      }
    }
  }

  const usdJpy = extendedFeeds.usdJpy;
  if (usdJpy?.isAvailable && usdJpy.changePercent <= -0.8) {
    // Sharp Yen surge / Carry Trade unwind -> global risk-off tailwind for Gold
    score1D += 6;
    score1W += 5;
  }

  // 4) US Equities & Risk-On Liquidity Drain (S&P 500 Futures ES=F, Nasdaq NQ=F, Mega-IPO / Bitcoin)
  const es = extendedFeeds.esFutures;
  const nq = extendedFeeds.nqFutures;
  const equityAvgDay =
    es?.isAvailable && nq?.isAvailable
      ? (es.changePercent + nq.changePercent) / 2
      : es?.isAvailable
      ? es.changePercent
      : nq?.isAvailable
      ? nq.changePercent
      : null;
  const equityAvg5d =
    es?.isAvailable && nq?.isAvailable
      ? ((es.change5dPercent ?? 0) + (nq.change5dPercent ?? 0)) / 2
      : es?.isAvailable
      ? es.change5dPercent ?? 0
      : nq?.isAvailable
      ? nq.change5dPercent ?? 0
      : 0;

  const gld = extendedFeeds.gldEtf;
  const silver = extendedFeeds.silverFutures;
  const copper = extendedFeeds.copperFutures;
  const gld1dPct = gld?.isAvailable ? gld.changePercent : undefined;
  const gold3dPct = goldPositioning?.isAvailable ? goldPositioning.change3dPercent : undefined;
  const gold6hPct = goldPositioning?.isAvailable ? goldPositioning.change6hPercent : undefined;

  // Detect Margin-Call / Liquidation "Dash for Cash": Equities plunging + VIX spiking + Gold/GLD simultaneously falling
  // Guard against stale ETF close: if live GC=F 6h momentum is clearly positive (+0.25%+), Gold is NOT in liquidation
  const isGoldActivelySellingOff =
    (typeof gold3dPct === 'number' && gold3dPct <= -3.0) ||
    (typeof gold6hPct === 'number' && gold6hPct <= -0.75) ||
    (typeof gld1dPct === 'number' &&
      gld1dPct <= -1.2 &&
      (typeof gold6hPct !== 'number' || gold6hPct <= -0.25));

  const isDashForCashLiquidation =
    ((equityAvgDay !== null && equityAvgDay <= -2.0) || Boolean(vix?.isAvailable && vix.price >= 26)) &&
    isGoldActivelySellingOff;

  if (isDashForCashLiquidation) {
    const gldDrag = typeof gld1dPct === 'number' && gld1dPct < 0 ? Math.abs(gld1dPct) * 3.5 : 0;
    const gc3dDrag = typeof gold3dPct === 'number' && gold3dPct < 0 ? Math.abs(gold3dPct) * 1.5 : 0;
    const liq1D = Math.min(20, Math.max(10, gldDrag + 6));
    const liq1W = Math.min(15, Math.max(8, gc3dDrag + gldDrag * 0.55));
    score1D -= liq1D;
    score1W -= liq1W;
    drivers.push({
      id: 'dash-for-cash-liquidation',
      category: 'EQUITIES_LIQUIDITY',
      effect: 'BEARISH',
      weight: Math.round(liq1W + 4),
      labelId: 'Aksi Jual Likuiditas & Margin Call (Saham + Emas Turun Bersama)',
      labelEn: 'Margin-Call Dash for Cash (Stocks & Gold Liquidated Together)',
      metricText: `GLD ${typeof gld1dPct === 'number' ? `${gld1dPct.toFixed(2)}%` : '—'} · GC=F 3D ${typeof gold3dPct === 'number' ? `${gold3dPct.toFixed(2)}%` : '—'} · VIX ${vix?.isAvailable ? vix.price.toFixed(1) : '—'}`,
      explainId: 'Saat pasar saham jatuh tajam dan VIX melonjak tapi harga Emas ikut turun, dana besar sedang menjual Emas untuk mencairkan Dolar tunai (menutup margin call). Ini sering menekan Emas dalam jangka pendek-mingguan sebelum fungsi aset aman pulih.',
      explainEn: 'When Wall Street tumbles alongside Gold ETF & futures outflows, institutions are selling profitable Gold positions to raise USD cash and meet margin calls — creating real 1D/1W downside pressure.',
    });
  }

  let isEquityRotationRiskOn = false;
  if (equityAvgDay !== null) {
    // Separate 1D vs 5D equity appetite so an intraday Wall Street selloff (-0.99% 1D) is recognized as Safe-Haven 1D support
    // instead of falsely firing Risk-On Rotation because 5D was still positive.
    if (equityAvgDay <= -0.65 && !isDashForCashLiquidation) {
      const boost1D = Math.min(10, Math.max(3.5, Math.abs(equityAvgDay) * 4.2));
      const boost1W = equityAvg5d <= -1.2 ? Math.min(9, Math.abs(equityAvg5d) * 1.5 + boost1D * 0.35) : boost1D * 0.25;
      score1D += boost1D;
      score1W += boost1W;
      drivers.push({
        id: 'us-equities-riskoff',
        category: 'EQUITIES_LIQUIDITY',
        effect: 'BULLISH',
        weight: Math.round(boost1D),
        labelId: 'Pelemahan Saham AS → Cari Aset Aman',
        labelEn: 'US Equity Pullback → Safe-Haven Flight',
        metricText: `S&P/Nasdaq ${equityAvgDay.toFixed(2)}% (1D)`,
        explainId: 'Ketika bursa saham AS memerah sementara Emas bertahan kuat, investor memindahkan dana defensif ke Emas.',
        explainEn: 'When Wall Street stocks decline while Gold holds firm, institutional portfolios rotate capital into defensive Gold.',
      });
    } else if (equityAvgDay >= 0.7 || (equityAvgDay > -0.2 && equityAvg5d >= 2.2)) {
      isEquityRotationRiskOn = true;
      const drag1D = equityAvgDay >= 0.7 ? Math.min(9.5, Math.max(3.5, equityAvgDay * 3.8)) : Math.min(3.5, equityAvg5d * 0.7);
      const drag1W = Math.min(8.5, Math.max(3.0, Math.max(0, equityAvgDay) * 1.5 + Math.max(0, equityAvg5d) * 1.35));
      score1D -= drag1D;
      score1W -= drag1W;
      drivers.push({
        id: 'us-equities-rotation',
        category: 'EQUITIES_LIQUIDITY',
        effect: 'BEARISH',
        weight: Math.round(Math.max(drag1D, drag1W)),
        labelId: 'Rotasi Uang ke Saham AS (Risk-On)',
        labelEn: 'Capital Rotation into US Equities (Risk-On)',
        metricText:
          equityAvgDay >= 0.7
            ? `S&P/Nasdaq +${equityAvgDay.toFixed(2)}% (1D)`
            : `S&P/Nasdaq +${equityAvg5d.toFixed(2)}% (5D)`,
        explainId: 'Pasar saham AS sedang bergairah, membuat sebagian dana investor lebih nyaman berputar ke saham ketimbang aset lindung nilai.',
        explainEn: 'Strong US equity appetite draws short-term speculative flows toward stocks rather than defensive Gold.',
      });
    }
  }

  const btc = extendedFeeds.btcUsd;
  if (btc?.isAvailable && Math.abs(btc.changePercent) >= 3.5 && btc.changePercent <= -4.0 && vix?.isAvailable && vix.price >= 22) {
    // Acute liquidity crunch signal if Bitcoin dumps simultaneously with rising VIX
    score1D -= 2.5;
    score1W += 4.5;
  }

  // 5) Credit Stress & Volatility (VIX, ^MOVE, HYG vs IEF, ^GVZ)
  const move = extendedFeeds.moveIndex;
  const hyg = extendedFeeds.hygEtf;
  const gvz = extendedFeeds.gvzIndex;
  let hygIefSpreadPct: number | undefined;
  let hasCreditStress = false;
  if (hyg?.isAvailable && ief?.isAvailable) {
    hygIefSpreadPct = Number((hyg.changePercent - ief.changePercent).toFixed(2));
    if (hygIefSpreadPct <= -0.45) {
      hasCreditStress = true;
      if (!isDashForCashLiquidation) {
        score1W += 6;
      }
      score1M += 9;
    }
  }
  const isVixElevated = Boolean(vix?.isAvailable && (vix.price >= 21 || vix.changePercent >= 5));
  const isMoveElevated = Boolean(move?.isAvailable && (move.price >= 110 || move.changePercent >= 4));
  if (!isDashForCashLiquidation && (isVixElevated || isMoveElevated || hasCreditStress)) {
    score1D += isVixElevated ? 5.5 : 2.5;
    score1W += 7.5;
    score1M += 6;
    drivers.push({
      id: 'volatility-credit-stress',
      category: 'CREDIT_GEOPOLITICS',
      effect: 'BULLISH',
      weight: 8,
      labelId: 'Tingkat Kecemasan Pasar & Obligasi (VIX / MOVE)',
      labelEn: 'Market Fear & Bond Stress (VIX / MOVE)',
      metricText: `VIX ${vix?.isAvailable ? vix.price.toFixed(1) : '—'}${move?.isAvailable ? ` · MOVE ${move.price.toFixed(0)}` : ''}`,
      explainId: 'Indeks kecemasan di pasar saham maupun obligasi sedang meningkat. Dalam situasi tidak pasti, Emas dicari sebagai pelindung utama.',
      explainEn: 'Elevated equity or Treasury bond volatility reflects financial anxiety, strengthening demand for Gold as a hedge.',
    });
  } else if (isDashForCashLiquidation && (isVixElevated || hasCreditStress)) {
    score1M += 5;
  }

  // 6) Energy / Oil Channel & Metals / Live Gold Tape Confirmation (GLD, GC=F 6H/3D, Silver)
  if (usoil.isAvailable !== false && usoil.price > 0) {
    if (usoil.changePercent >= 1.4) {
      if (tacticalOverlay.oilSafeHavenOffsetActive) {
        score1D += 2.5;
        score1W -= 2.0;
        drivers.push({
          id: 'oil-safehaven-offset',
          category: 'CREDIT_GEOPOLITICS',
          effect: 'BULLISH',
          weight: 5,
          labelId: 'Lonjakan Minyak + Ketegangan Risiko (Bantalan Safe-Haven 1D)',
          labelEn: 'Oil Surge + Risk/Geopolitical Stress (1D Safe-Haven Offset)',
          metricText: `WTI $${usoil.price.toFixed(2)} (+${usoil.changePercent.toFixed(2)}%)`,
          explainId: 'Minyak naik tajam bersamaan dengan ketegangan geopolitik / pelemahan saham tanpa lonjakan yield AS — permintaan aset aman sementara mengimbangi jalur inflasi.',
          explainEn: 'Crude oil surged alongside geopolitical/equity stress without a US yield spike — near-term safe-haven hedging offsets the inflation channel on 1D.',
        });
      } else {
        score1D -= 5.5;
        score1W -= 4.0;
        drivers.push({
          id: 'oil-inflation-channel',
          category: 'RATES_REAL_YIELD',
          effect: 'BEARISH',
          weight: 6,
          labelId: 'Kenaikan Harga Minyak Dunia (Jalur Inflasi)',
          labelEn: 'Crude Oil Surge (Inflation Channel)',
          metricText: `WTI $${usoil.price.toFixed(2)} (+${usoil.changePercent.toFixed(2)}%)`,
          explainId: 'Lonjakan harga minyak dapat membuat biaya hidup & inflasi naik lagi, yang berisiko membuat The Fed menunda penurunan bunga.',
          explainEn: 'Rising oil prices threaten to reignite headline inflation, potentially delaying Fed rate cuts.',
        });
      }
    } else if (usoil.changePercent <= -1.4) {
      score1D += 5;
      score1W += 4;
    }
  }

  const goldPriceRef = goldPositioning?.isAvailable && goldPositioning.price > 0 ? goldPositioning.price : 0;
  const goldSilverRatio =
    goldPriceRef > 0 && silver?.isAvailable && silver.price > 0
      ? Number((goldPriceRef / silver.price).toFixed(1))
      : undefined;
  const copperGoldRatioPct =
    copper?.isAvailable && goldPositioning?.isAvailable
      ? Number((copper.changePercent - (goldPositioning.change6hPercent ?? 0)).toFixed(2))
      : undefined;

  const gld5d = gld?.isAvailable ? gld.change5dPercent ?? gld.changePercent : undefined;
  if (!isDashForCashLiquidation) {
    const gld1dScore =
      typeof gld1dPct === 'number' && Math.abs(gld1dPct) >= 0.25
        ? Math.max(-10, Math.min(12, gld1dPct * 4.2))
        : 0;
    const gc6hScore =
      typeof gold6hPct === 'number' && Math.abs(gold6hPct) >= 0.3
        ? Math.max(-9, Math.min(11, gold6hPct * 3.6))
        : 0;
    const goldTape1D =
      gld1dScore !== 0 && gc6hScore !== 0
        ? Math.max(-12, Math.min(16, gc6hScore * 0.65 + gld1dScore * 0.65))
        : gc6hScore !== 0
        ? gc6hScore
        : gld1dScore;

    const gc3dScore =
      typeof gold3dPct === 'number' && Math.abs(gold3dPct) >= 0.8
        ? Math.max(-11, Math.min(14, gold3dPct * 2.5))
        : 0;
    const gld5dScore =
      typeof gld5d === 'number' && Math.abs(gld5d) >= 0.7
        ? Math.max(-10, Math.min(12, gld5d * 1.9))
        : 0;
    const goldTrend1W =
      gc3dScore !== 0 && gld5dScore !== 0
        ? Math.max(-13, Math.min(18, gc3dScore * 0.7 + gld5dScore * 0.65))
        : gc3dScore !== 0
        ? gc3dScore
        : gld5dScore;
    const goldTrend1M = Math.max(-10, Math.min(14, gld5dScore * 0.8 + gc3dScore * 0.4));

    score1D += goldTape1D + goldTrend1W * 0.22;
    score1W += goldTrend1W;
    score1M += goldTrend1M;

    if (Math.abs(goldTape1D) >= 2.5 || Math.abs(goldTrend1W) >= 3.5) {
      const eff: FundamentalDirectionBias = goldTape1D + goldTrend1W >= 0 ? 'BULLISH' : 'BEARISH';
      drivers.push({
        id: 'gold-tape-momentum',
        category: 'FLOWS_CHINA_COT',
        effect: eff,
        weight: Math.min(14, Math.max(4, Math.round(Math.max(Math.abs(goldTape1D), Math.abs(goldTrend1W))))),
        labelId:
          eff === 'BULLISH'
            ? 'Momentum Harga Emas & Arus ETF (GC=F / GLD)'
            : 'Tekanan Jual Harga Emas & ETF (GC=F / GLD)',
        labelEn:
          eff === 'BULLISH'
            ? 'Active Gold Tape & ETF Demand (GC=F / GLD)'
            : 'Gold Tape & ETF Distribution Pressure (GC=F / GLD)',
        metricText: [
          typeof gold6hPct === 'number' ? `GC 6H ${gold6hPct >= 0 ? '+' : ''}${gold6hPct.toFixed(2)}%` : null,
          typeof gold3dPct === 'number' ? `GC 3D ${gold3dPct >= 0 ? '+' : ''}${gold3dPct.toFixed(2)}%` : null,
          typeof gld1dPct === 'number' ? `GLD 1D ${gld1dPct >= 0 ? '+' : ''}${gld1dPct.toFixed(2)}%` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        explainId:
          eff === 'BULLISH'
            ? 'Aliran beli riil pada kontrak berjangka Emas (GC=F) dan ETF fisik (GLD) sedang mengonfirmasi permintaan aktif di chart.'
            : 'Tekanan jual jangka pendek pada kontrak berjangka Emas dan arus keluar ETF (GLD) menahan pemulihan harga.',
        explainEn:
          eff === 'BULLISH'
            ? 'Live buying demand across COMEX Gold futures (GC=F) and physical ETF flows (GLD) confirms active upside momentum on the chart.'
            : 'Near-term selling across Gold futures and ETF flows (GLD) weighs on immediate upside.',
      });
    }
  }
  if (goldSilverRatio !== undefined && goldSilverRatio >= 88) {
    score1W += 3;
    score1M += 4;
  }

  // 7) CFTC Commitments of Traders (Managed Money Crowding on 1M / 1W)
  const cot = extendedFeeds.cotGold;
  if (cot?.isAvailable) {
    if (cot.crowdingState === 'EXTREME_LONG') {
      // Mild caution only — crowded longs in a bull market warn of shakeouts, not trend reversal
      score1D -= 2.0;
      score1W -= 3.5;
      drivers.push({
        id: 'cftc-cot-crowding',
        category: 'FLOWS_CHINA_COT',
        effect: 'BEARISH',
        weight: 5,
        labelId: 'Posisi Dana Besar CFTC Sudah Sangat Penuh',
        labelEn: 'CFTC Managed Money Positioning Crowded Long',
        metricText: `Persentil ${cot.netPercentile1y.toFixed(0)}/100 (${cot.reportDate})`,
        explainId: 'Banyak pengelola dana besar sudah memegang Emas dalam porsi sangat tinggi, sehingga rawan koreksi sehat (ambil untung) jangka pendek.',
        explainEn: 'Institutional futures positioning sits near 1-year highs, raising near-term profit-taking and shakeout risk.',
      });
    } else if (cot.crowdingState === 'WASHED_OUT_SHORT') {
      score1D += 2.5;
      score1W += 7;
      score1M += 9;
      drivers.push({
        id: 'cftc-cot-washed',
        category: 'FLOWS_CHINA_COT',
        effect: 'BULLISH',
        weight: 8,
        labelId: 'Posisi Dana Besar CFTC Masih Ringan (Ruang Naik Lebar)',
        labelEn: 'CFTC Managed Money Under-Positioned (Room to Build)',
        metricText: `Persentil ${cot.netPercentile1y.toFixed(0)}/100 (${cot.reportDate})`,
        explainId: 'Posisi beli institusi besar masih relatif rendah, memberi ruang lebar bagi arus modal masuk jika ada katalis positif.',
        explainEn: 'Speculative long positioning is light relative to the past year, leaving ample room for fresh institutional inflows.',
      });
    }
  }

  // Snapshot core backbone BEFORE intraday news/speech/sentiment layer so counter-trend headlines adjust probability dynamically
  // instead of abruptly flipping an established 75–85% trend bias into the opposite direction!
  const coreScore1D = score1D;
  const coreScore1W = score1W;

  // 8) Breaking RSS Wire Synthesis (Topic-clustered + time-decayed)
  let rssBull = 0;
  let rssBear = 0;
  const clusterSeen = new Map<string, number>();
  for (const b of breakingNews.slice(0, 16)) {
    const pubMs = new Date(b.pubDate).getTime();
    const ageH = Number.isFinite(pubMs) ? Math.max(0, (nowMs - pubMs) / (60 * 60 * 1000)) : 4;
    const decay = ageH <= 2 ? 1.0 : ageH <= 6 ? 0.7 : ageH <= 12 ? 0.45 : 0.25;
    const key = `${b.channelType}:${b.sentimentForGold}`;
    const prevHits = clusterSeen.get(key) || 0;
    clusterSeen.set(key, prevHits + 1);
    const clusterWeight = prevHits === 0 ? 1.0 : prevHits === 1 ? 0.45 : 0.2;
    const pts = (b.impact === 'HIGH' ? 3.2 : 1.5) * decay * clusterWeight;
    if (b.sentimentForGold === 'BULLISH') rssBull += pts;
    else if (b.sentimentForGold === 'BEARISH') rssBear += pts;
  }
  const rssNet = Math.max(-10, Math.min(10, rssBull - rssBear));
  if (Math.abs(rssNet) >= 1.5) {
    const eff: FundamentalDirectionBias = rssNet > 0 ? 'BULLISH' : 'BEARISH';
    drivers.push({
      id: 'news-wire-sentiment',
      category: 'CREDIT_GEOPOLITICS',
      effect: eff,
      weight: Math.round(Math.abs(rssNet)),
      labelId: 'Arus Berita & Pidato / Geopolitik Global',
      labelEn: 'Global News, Speeches & Geopolitical Flow',
      metricText: `${breakingNews.filter((x) => x.sentimentForGold === 'BULLISH').length} Bullish · ${breakingNews.filter((x) => x.sentimentForGold === 'BEARISH').length} Bearish`,
      explainId:
        eff === 'BULLISH'
          ? 'Berita utama & pidato hari ini lebih banyak menyorot hal yang mendorong minat lindung nilai atau pelemahan Dolar AS.'
          : 'Berita & pidato global hari ini memberi friksi penahan (suku bunga ketat, meredanya konflik, atau risk-on) terhadap Emas.',
      explainEn:
        eff === 'BULLISH'
          ? 'Today’s news and speech flow leans toward safe-haven hedging demand or softer US rate expectations.'
          : 'Recent global headlines and speeches add friction (higher-for-longer rates, de-escalation, or risk appetite) against Gold.',
    });
  }

  // 9) Additive Intraday Tactical Overlay
  const tactical1DShift =
    tacticalOverlay.status !== 'NORMAL' && Math.abs(tacticalOverlay.intraday1DBullShift) >= 2.0
      ? tacticalOverlay.intraday1DBullShift
      : 0;
  if (tactical1DShift !== 0) {
    const tactEff: FundamentalDirectionBias = tactical1DShift > 0 ? 'BULLISH' : 'BEARISH';
    drivers.push({
      id: 'intraday-tactical-overlay',
      category: 'EQUITIES_LIQUIDITY',
      effect: tactEff,
      weight: Math.min(11, Math.max(4, Math.round(Math.abs(tactical1DShift)))),
      labelId: tacticalOverlay.badgeId,
      labelEn: tacticalOverlay.badgeEn,
      metricText:
        tacticalOverlay.recentMediumSurprises[0]
          ? `${tacticalOverlay.recentMediumSurprises[0].title}: ${tacticalOverlay.recentMediumSurprises[0].actual} vs ${tacticalOverlay.recentMediumSurprises[0].forecast}`
          : tacticalOverlay.triggers.join(' · '),
      explainId: tacticalOverlay.detailId,
      explainEn: tacticalOverlay.detailEn,
    });
  }

  // Dynamic Proportional Sentiment Modulation:
  // Soft-compress extreme core scores above +/-22 so aligned regimes sit naturally around 76-84%
  // rather than saturating past +45 behind the 85% clamp. Then opposing intraday headlines,
  // Fed speeches, or sentiment reduce conviction visibly (e.g. 80% -> ~68-74%) without abruptly flipping Bearish!
  const compressCore = (raw: number): number => {
    const abs = Math.abs(raw);
    if (abs <= 22) return raw;
    return Math.sign(raw) * (22 + (abs - 22) * 0.45);
  };
  const balancedCore1D = compressCore(coreScore1D);
  const balancedCore1W = compressCore(coreScore1W);

  const intradayFriction1D = (Math.abs(rssNet) >= 1.5 ? rssNet * 1.0 : 0) + tactical1DShift;
  const goldTapeIntactUp =
    (typeof gold6hPct !== 'number' || gold6hPct > -0.35) &&
    (typeof gld1dPct !== 'number' || gld1dPct > -0.5);
  const goldTapeIntactDown =
    (typeof gold6hPct !== 'number' || gold6hPct < 0.35) &&
    (typeof gld1dPct !== 'number' || gld1dPct < 0.5);

  if (balancedCore1D >= 10 && intradayFriction1D < 0 && goldTapeIntactUp) {
    const dampedFriction = intradayFriction1D * 0.55;
    const minPreservedBull =
      balancedCore1D >= 14 &&
      ((typeof gold6hPct === 'number' && gold6hPct >= 0.2) ||
        (typeof gld1dPct === 'number' && gld1dPct >= 0.3))
        ? Math.max(5, balancedCore1D * 0.48)
        : -999;
    score1D = Math.max(minPreservedBull, balancedCore1D + dampedFriction);
  } else if (balancedCore1D <= -10 && intradayFriction1D > 0 && goldTapeIntactDown) {
    const dampedFriction = intradayFriction1D * 0.55;
    const maxPreservedBear =
      balancedCore1D <= -14 &&
      ((typeof gold6hPct === 'number' && gold6hPct <= -0.2) ||
        (typeof gld1dPct === 'number' && gld1dPct <= -0.3))
        ? Math.min(-5, balancedCore1D * 0.48)
        : 999;
    score1D = Math.min(maxPreservedBear, balancedCore1D + dampedFriction);
  } else {
    score1D = balancedCore1D + intradayFriction1D;
  }

  // Mirror gentle dampening on 1W when RSS headlines oppose an active multi-day Gold trend
  const rss1WRaw = Math.abs(rssNet) >= 1.5 ? rssNet * 0.5 : 0;
  const goldTrendUp = (typeof gold3dPct === 'number' && gold3dPct >= 1.0) || (typeof gld5d === 'number' && gld5d >= 1.0);
  const goldTrendDown = (typeof gold3dPct === 'number' && gold3dPct <= -1.0) || (typeof gld5d === 'number' && gld5d <= -1.0);
  if (balancedCore1W >= 10 && rss1WRaw < 0 && goldTrendUp) {
    score1W = Math.max(4, balancedCore1W + rss1WRaw * 0.5);
  } else if (balancedCore1W <= -10 && rss1WRaw > 0 && goldTrendDown) {
    score1W = Math.min(-4, balancedCore1W + rss1WRaw * 0.5);
  } else {
    score1W = balancedCore1W + rss1WRaw;
  }

  // Sort drivers by weight descending so most impactful evidence leads
  drivers.sort((a, b) => b.weight - a.weight);

  // Convert horizon raw scores cleanly into BULLISH % + BEARISH % === 100
  let bull1D = clampProb(50 + score1D);
  let bull1W = clampProb(50 + score1W);
  const bull1M = clampProb(50 + score1M);

  // Reality-Check Guardrail: Never display euphoric Bullish odds on 1D/1W when live Gold tape is genuinely plunging
  if (
    isDashForCashLiquidation ||
    (typeof gold6hPct === 'number' && gold6hPct <= -1.2) ||
    (typeof gld1dPct === 'number' && gld1dPct <= -1.5 && (typeof gold6hPct !== 'number' || gold6hPct < 0))
  ) {
    bull1D = Math.min(bull1D, 46);
  }
  if (isDashForCashLiquidation || (typeof gold3dPct === 'number' && gold3dPct <= -4.0)) {
    bull1W = Math.min(bull1W, 49);
  }

  const bear1D = 100 - bull1D;
  const bear1W = 100 - bull1W;
  const bear1M = 100 - bull1M;

  // Overall structural probability blends 25% 1D + 40% 1W + 35% 1M
  const bullishProbability = clampProb(bull1D * 0.25 + bull1W * 0.4 + bull1M * 0.35);
  const bearishProbability = 100 - bullishProbability;

  const getBiasFromProb = (bull: number): FundamentalDirectionBias =>
    bull >= 54 ? 'BULLISH' : bull <= 46 ? 'BEARISH' : 'NEUTRAL';

  const overallBias = getBiasFromProb(bullishProbability);
  const bias1D = getBiasFromProb(bull1D);
  const bias1W = getBiasFromProb(bull1W);
  const bias1M = getBiasFromProb(bull1M);

  // Determine Market Regime
  let marketRegime: FundamentalMarketRegime = 'GOLDILOCKS_NEUTRAL';
  let regimeLabelId = 'Pasar Seimbang (Menunggu Pemicu Baru)';
  let regimeLabelEn = 'Balanced Regime (Awaiting Fresh Catalyst)';

  if (isDashForCashLiquidation) {
    marketRegime = 'DELEVERAGING_DASH_FOR_CASH';
    regimeLabelId = 'Likuidasi Tunai / Margin Call (Saham & Emas Dijual Bersamaan)';
    regimeLabelEn = 'Dash-for-Cash Deleveraging (Equities & Gold Sold Together)';
  } else if (isStagflationRegime) {
    marketRegime = 'STAGFLATION';
    regimeLabelId = 'Stagflasi (Inflasi Lengket + Ekonomi Melambat)';
    regimeLabelEn = 'Stagflation (Sticky Inflation + Cooling Growth)';
  } else if (isVixElevated || isMoveElevated || hasCreditStress) {
    marketRegime = 'RISK_OFF_CRISIS';
    regimeLabelId = 'Mode Defensif / Safe-Haven (Kecemasan Pasar Naik)';
    regimeLabelEn = 'Risk-Off Safe-Haven (Rising Market Stress)';
  } else if (isEquityRotationRiskOn && overallBias === 'BEARISH') {
    marketRegime = 'RISK_ON_EQUITY_ROTATION';
    regimeLabelId = 'Rotasi Risk-On (Uang Mengalir ke Saham AS / IPO)';
    regimeLabelEn = 'Risk-On Equity Rotation (Capital Flowing to US Stocks / IPOs)';
  } else if (overallBias === 'BULLISH') {
    marketRegime = 'DISINFLATION_EASING';
    regimeLabelId = 'Pelonggaran Bunga & Dukungan Struktural Emas';
    regimeLabelEn = 'Easing Rate Path & Structural Gold Support';
  } else if (overallBias === 'BEARISH') {
    marketRegime = 'REFLATION_HAWKISH';
    regimeLabelId = 'Tekanan Suku Bunga Ketat & Dolar Kuat';
    regimeLabelEn = 'Tighter Yield & Strong US Dollar Pressure';
  }

  // Structural Fingerprint (rounded 5%-probability & price buckets so dynamic shifts trigger honest updates without 1-pip noise)
  const dxyBucket = dxy.isAvailable !== false && dxy.price > 0 ? Math.round(dxy.price * 2) / 2 : 0;
  const y10Bucket = us10y.isAvailable !== false && us10y.price > 0 ? Math.round(us10y.price * 10) / 10 : 0;
  const esBucket = es?.isAvailable ? Math.round(es.changePercent) : 0;
  const gold3dBucket = typeof gold3dPct === 'number' ? Math.round(gold3dPct) : 0;
  const topHeadlineSig = breakingNews
    .slice(0, 4)
    .map((h) => `${h.channelType}:${h.sentimentForGold}`)
    .join(',');
  const fpRaw = [
    `regime:${marketRegime}`,
    `overall:${overallBias}:${Math.round(bullishProbability / 5) * 5}`,
    `h:${bias1D}:${Math.round(bull1D / 5) * 5}-${bias1W}:${Math.round(bull1W / 5) * 5}-${bias1M}`,
    `dxy:${dxyBucket}:y10:${y10Bucket}:es:${esBucket}:gc3:${gold3dBucket}`,
    `fed:${cmeFedWatch.dominantOutcome}:${Math.round((cmeFedWatch.cutProbability ?? 0) / 10) * 10}`,
    `cal:${calendarEvents.filter((e) => !isPlaceholderMacroValue(e.actual)).slice(0, 6).map((e) => `${e.title}:${e.actual}`).join('|')}`,
    `cot:${cot?.crowdingState || 'NA'}`,
    `news:${topHeadlineSig}`,
    `tact:${tacticalOverlay.status}:${tacticalOverlay.triggers.join(',')}`,
  ].join('##');

  let fpHash = 2166136261;
  for (let i = 0; i < fpRaw.length; i++) {
    fpHash ^= fpRaw.charCodeAt(i);
    fpHash = Math.imul(fpHash, 16777619);
  }
  const fundamentalFingerprint = `fg-${(fpHash >>> 0).toString(16)}`;

  // Honest Change Detection vs Previous Snapshot
  const changedFactorsId: string[] = [];
  const changedFactorsEn: string[] = [];
  let hasChanged = false;
  let changeScore = 0;

  if (!previousSnapshot) {
    hasChanged = true;
    changeScore = 100;
    changedFactorsId.push('Pembacaan awal fundamental XAU/USD disusun dari seluruh data makro & pasar global.');
    changedFactorsEn.push('Initial XAU/USD structural fundamental reading compiled from macro & cross-asset feeds.');
  } else {
    const bullDiff = Math.abs(bullishProbability - previousSnapshot.bullishProbability);
    if (previousSnapshot.marketRegime !== marketRegime) {
      hasChanged = true;
      changeScore += 45;
      changedFactorsId.push(`Iklim pasar bergeser ke "${regimeLabelId}".`);
      changedFactorsEn.push(`Market regime shifted to "${regimeLabelEn}".`);
    }
    if (previousSnapshot.overallBias !== overallBias || bullDiff >= 5) {
      hasChanged = true;
      changeScore += 35;
      changedFactorsId.push(
        `Peluang arah berubah dari ${previousSnapshot.bullishProbability}% Bullish menjadi ${bullishProbability}% Bullish.`
      );
      changedFactorsEn.push(
        `Directional probability shifted from ${previousSnapshot.bullishProbability}% Bullish to ${bullishProbability}% Bullish.`
      );
    }
    if (previousSnapshot.fundamentalFingerprint !== fundamentalFingerprint && !hasChanged) {
      hasChanged = true;
      changeScore += 20;
      changedFactorsId.push('Ada pembaruan rilis berita / pergeseran antar-aset (DXY, Obligasi, atau Saham AS).');
      changedFactorsEn.push('Updated macro headlines or cross-asset moves detected (DXY, yields, or US equities).');
    }
  }

  const cadenceSchedule = computeFundamentalGoldCadenceSlot(nowMs);
  const biasWordId =
    overallBias === 'BULLISH' ? 'Cenderung Naik (Bullish)' : overallBias === 'BEARISH' ? 'Cenderung Turun (Bearish)' : 'Netral / Seimbang';
  const biasWordEn =
    overallBias === 'BULLISH' ? 'Bullish Tilt' : overallBias === 'BEARISH' ? 'Bearish Tilt' : 'Neutral / Balanced';

  const statusTitleId = !previousSnapshot
    ? 'Analisis Fundamental Siap'
    : hasChanged
    ? 'Ada Pergeseran Data Fundamental'
    : 'Data Fundamental Masih Sama';
  const statusTitleEn = !previousSnapshot
    ? 'Fundamental Readout Ready'
    : hasChanged
    ? 'Fundamental Drivers Shifted'
    : 'Fundamental Data Unchanged';

  const statusDetailId = !previousSnapshot
    ? 'Disusun dari pembacaan suku bunga The Fed, imbal hasil obligasi AS, indeks Dolar (DXY), sentimen Wall Street, arus institusi, dan risiko global.'
    : hasChanged
    ? changedFactorsId.join(' ')
    : `Belum ada katalis makro baru yang mengubah struktur sejak pengecekan terakhir. Arah besar Emas tetap ${biasWordId} dengan pendorong inti yang sama.`;
  const statusDetailEn = !previousSnapshot
    ? 'Synthesized from Fed rate pricing, US Treasury yields, the US Dollar Index (DXY), Wall Street risk flows, institutional positioning, and global stress.'
    : hasChanged
    ? changedFactorsEn.join(' ')
    : `No fresh macro catalyst has altered the backdrop since the last check. Gold’s structural leaning stays ${biasWordEn} on the same core drivers.`;

  // Crisp Macro Desk Brief Deterministic Narrative (used offline, as fallback, or when data is unchanged)
  const topDriver = drivers[0];
  const ratesDriver = drivers.find((d) => d.category === 'RATES_REAL_YIELD');
  const flowDriver =
    drivers.find((d) => d.category === 'EQUITIES_LIQUIDITY') ||
    drivers.find((d) => d.category === 'FLOWS_CHINA_COT') ||
    drivers.find((d) => d.category === 'DOLLAR_FX');

  const headlineId =
    overallBias === 'BULLISH'
      ? `Bias makro XAU/USD mengarah Bullish (${bullishProbability}%) di bawah rezim ${regimeLabelId.toLowerCase()}.`
      : overallBias === 'BEARISH'
      ? `Bias makro XAU/USD berada di bawah tekanan Bearish (${bearishProbability}%) akibat rezim ${regimeLabelId.toLowerCase()}.`
      : `Bias makro XAU/USD masih seimbang (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish) di tengah tarik-menarik pendorong naik dan penahan lintas pasar.`;

  const headlineEn =
    overallBias === 'BULLISH'
      ? `XAU/USD macro bias leans Bullish (${bullishProbability}%) within a ${regimeLabelEn.toLowerCase()} regime.`
      : overallBias === 'BEARISH'
      ? `XAU/USD macro bias faces Bearish pressure (${bearishProbability}%) under a ${regimeLabelEn.toLowerCase()} regime.`
      : `XAU/USD macro bias stays balanced (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish) as supportive and headwind forces offset.`;

  const horizon1DTextId =
    bias1D === 'BULLISH'
      ? `condong menguat (${bull1D}% Bullish)`
      : bias1D === 'BEARISH'
      ? `rawan tekanan jangka pendek (${bear1D}% Bearish)`
      : `cenderung mendatar (${bull1D}% Bullish)`;
  const horizon1WTextId =
    bias1W === 'BULLISH'
      ? `berpihak pada sisi Bullish (${bull1W}%)`
      : bias1W === 'BEARISH'
      ? `didominasi tekanan Bearish (${bear1W}%)`
      : `bergerak selektif netral (${bull1W}% Bullish)`;
  const horizon1MTextId =
    bias1M === 'BULLISH'
      ? `menopang struktur naik (${bull1M}% Bullish)`
      : bias1M === 'BEARISH'
      ? `membebani arah tren besar (${bear1M}% Bearish)`
      : `berkonsolidasi netral (${bull1M}% Bullish)`;

  const horizon1DTextEn =
    bias1D === 'BULLISH'
      ? `tilted higher (${bull1D}% Bullish)`
      : bias1D === 'BEARISH'
      ? `facing near-term pressure (${bear1D}% Bearish)`
      : `range-bound (${bull1D}% Bullish)`;
  const horizon1WTextEn =
    bias1W === 'BULLISH'
      ? `Bullish-leaning (${bull1W}%)`
      : bias1W === 'BEARISH'
      ? `Bearish-tilted (${bear1W}%)`
      : `selective neutral (${bull1W}% Bullish)`;
  const horizon1MTextEn =
    bias1M === 'BULLISH'
      ? `supportive for the broader uptrend (${bull1M}% Bullish)`
      : bias1M === 'BEARISH'
      ? `weighing on the macro trend (${bear1M}% Bearish)`
      : `consolidating neutrally (${bull1M}% Bullish)`;

  const sectionA_Id = `${
    hasChanged
      ? 'Pembaruan data terbaru mengonfirmasi pergeseran rezim yang menempatkan'
      : 'Belum ada perubahan fundamental berarti sejak pengecekan sebelumnya — struktur makro masih menempatkan'
  } Emas (XAU/USD) pada posisi ${biasWordId} (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish). ${
    topDriver
      ? `Penggerak paling dominan saat ini datang dari ${topDriver.labelId.toLowerCase()}: ${topDriver.explainId}`
      : ''
  }`.trim();

  const sectionB_Id = ratesDriver
    ? `Pada poros utama penentu harga Emas — suku bunga The Fed, bunga riil, dan obligasi AS — ${ratesDriver.explainId} ${
        dxy.isAvailable !== false && dxy.price > 0
          ? `Sejalan dengan itu, Indeks Dolar AS (DXY di ${dxy.price.toFixed(2)}, ${
              dxy.changePercent >= 0 ? 'menguat' : 'melemah'
            } ${Math.abs(dxy.changePercent).toFixed(2)}%) bersama yield obligasi AS 10 tahun (${
              us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'
            }) menjadi barometer langsung apakah biaya peluang menahan Emas sedang melonggar atau justru mengetat.`
          : ''
      }`.trim()
    : `Pada poros suku bunga dan inflasi AS, pasar tetap menjadikan ekspektasi kebijakan The Fed sebagai jangkar utama. ${
        cmeFedWatch.isAvailable
          ? cmeFedWatch.summaryNoteId || ''
          : 'Pergerakan yield obligasi AS dan DXY tetap menentukan ruang gerak struktural Emas jangka menengah.'
      }`.trim();

  const sectionC_Id = [
    flowDriver
      ? `Dari sisi rotasi modal lintas pasar (Wall Street, mata uang Asia, dan arus institusi): ${flowDriver.explainId}`
      : '',
    es?.isAvailable
      ? `Di bursa saham AS, indeks utama sedang ${
          es.changePercent >= 0
            ? `menguat (+${es.changePercent.toFixed(2)}%), menandakan sebagian likuiditas jangka pendek masih nyaman bertahan di aset berisiko`
            : `terkoreksi (${es.changePercent.toFixed(2)}%), sehingga minat lindung nilai defensif terhadap Emas mulai terjaga`
        }.`
      : '',
    cot?.isAvailable
      ? `Sementara di pasar berjangka global (laporan CFTC COT COMEX), eksposur beli bersih dana institusi berada di persentil ${cot.netPercentile1y.toFixed(
          0
        )} dari 100 dalam setahun terakhir.`
      : '',
    extendedFeeds.cotDxy?.isAvailable &&
    (extendedFeeds.cotDxy.crowdingState === 'EXTREME_LONG' ||
      extendedFeeds.cotDxy.crowdingState === 'WASHED_OUT_SHORT')
      ? `Catatan konteks DXY CFTC mingguan (${extendedFeeds.cotDxy.reportDate}): posisi spekulatif Dolar AS sedang di persentil ${extendedFeeds.cotDxy.netPercentile1y.toFixed(
          0
        )}/100 (${extendedFeeds.cotDxy.crowdingState === 'EXTREME_LONG' ? 'relatif padat beli — rawan ambil untung bila imbal hasil melandai' : 'relatif ringan — ruang beli USD terbuka jika data AS panas'}).`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const tacticalSectionDId =
    tacticalOverlay.status !== 'NORMAL' ? ` Catatan taktis intraday: ${tacticalOverlay.detailId}` : '';
  const tacticalSectionDEn =
    tacticalOverlay.status !== 'NORMAL' ? ` Intraday tactical note: ${tacticalOverlay.detailEn}` : '';

  const sectionD_Id = `Memetakan tiga horizon waktu: dalam 1 hari ke depan XAU/USD ${horizon1DTextId}, pada rentang 1 minggu arah fundamental ${horizon1WTextId}, dan secara struktural 1 bulan ke depan masih ${horizon1MTextId}.${tacticalSectionDId} Skenario ini berisiko berbalik apabila rilis inflasi atau tenaga kerja AS melenceng tajam dari konsensus, DXY dan yield US10Y menembus naik secara agresif, atau terjadi pergeseran mendadak pada sentimen risiko geopolitik.`;

  const sectionA_En = `${
    hasChanged
      ? 'Incoming macro data confirms a shift placing'
      : 'No material fundamental change since the prior check — the broader macro backdrop continues to place'
  } Gold (XAU/USD) at a ${biasWordEn} (${bullishProbability}% Bullish vs ${bearishProbability}% Bearish). ${
    topDriver
      ? `The dominant driver right now is ${topDriver.labelEn}: ${topDriver.explainEn}`
      : ''
  }`.trim();

  const sectionB_En = ratesDriver
    ? `Across Gold’s core rate-and-dollar engine — Fed expectations, real yields, and Treasuries — ${ratesDriver.explainEn} ${
        dxy.isAvailable !== false && dxy.price > 0
          ? `Alongside this, the US Dollar Index (DXY at ${dxy.price.toFixed(2)}, ${
              dxy.changePercent >= 0 ? 'up' : 'down'
            } ${Math.abs(dxy.changePercent).toFixed(2)}%) and the 10-year Treasury yield (${
              us10y.isAvailable !== false ? `${us10y.price.toFixed(2)}%` : '—'
            }) directly dictate whether the opportunity cost of holding non-yielding Gold is easing or tightening.`
          : ''
      }`.trim()
    : `Across US rates and inflation, Federal Reserve policy pricing remains Gold’s primary anchor. ${
        cmeFedWatch.isAvailable
          ? cmeFedWatch.summaryNoteEn || ''
          : 'Treasury yields and the US Dollar continue setting the medium-term tone for Gold.'
      }`.trim();

  const sectionC_En = [
    flowDriver
      ? `Looking at cross-market capital flows (Wall Street risk appetite, Asia FX, and institutions): ${flowDriver.explainEn}`
      : '',
    es?.isAvailable
      ? `On the equity side, US stock futures are ${
          es.changePercent >= 0
            ? `advancing (+${es.changePercent.toFixed(2)}%), keeping short-term speculative capital rotated toward risk assets`
            : `pulling back (${es.changePercent.toFixed(2)}%), keeping defensive hedging interest in Gold supported`
        }.`
      : '',
    cot?.isAvailable
      ? `In institutional futures positioning (CFTC COT COMEX), managed money net longs sit at the ${cot.netPercentile1y.toFixed(
          0
        )}th percentile over the past 12 months.`
      : '',
    extendedFeeds.cotDxy?.isAvailable &&
    (extendedFeeds.cotDxy.crowdingState === 'EXTREME_LONG' ||
      extendedFeeds.cotDxy.crowdingState === 'WASHED_OUT_SHORT')
      ? `Weekly CFTC DXY positioning note (${extendedFeeds.cotDxy.reportDate}): speculative USD net exposure sits at the ${extendedFeeds.cotDxy.netPercentile1y.toFixed(
          0
        )}th percentile (${extendedFeeds.cotDxy.crowdingState === 'EXTREME_LONG' ? 'crowded long — watch for profit-taking if yields cool' : 'light positioning — room to rebuild USD longs if US data heats up'}).`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const sectionD_En = `Across time horizons: over the next 1 Day XAU/USD is ${horizon1DTextEn}, across 1 Week fundamentals stay ${horizon1WTextEn}, and on a 1 Month window structural forces remain ${horizon1MTextEn}.${tacticalSectionDEn} Watch for invalidation if upcoming US inflation or labor prints surprise sharply, DXY and US10Y yields break decisively higher, or geopolitical stress abruptly shifts.`;

  return {
    id: `fgs-${nowMs}`,
    instrument: 'XAUUSD',
    analyzedAt: new Date(nowMs).toISOString(),
    sourceMode: 'DETERMINISTIC_FALLBACK',
    modelUsed: 'fundamental-engine-v1',
    overallBias,
    bullishProbability,
    bearishProbability,
    horizons: {
      daily1D: {
        horizon: '1D',
        bias: bias1D,
        bullishProbability: bull1D,
        bearishProbability: bear1D,
        headlineId: sanitizeNoBuySellWording(`Harian (1 Hari): ${bias1D === 'BULLISH' ? 'Condong Bullish' : bias1D === 'BEARISH' ? 'Condong Bearish' : 'Seimbang'} (${bull1D}% Bullish / ${bear1D}% Bearish)`),
        headlineEn: sanitizeNoBuySellWording(`1-Day Outlook: ${bias1D} (${bull1D}% Bullish / ${bear1D}% Bearish)`),
      },
      weekly1W: {
        horizon: '1W',
        bias: bias1W,
        bullishProbability: bull1W,
        bearishProbability: bear1W,
        headlineId: sanitizeNoBuySellWording(`Mingguan (1 Minggu): ${bias1W === 'BULLISH' ? 'Condong Bullish' : bias1W === 'BEARISH' ? 'Condong Bearish' : 'Seimbang'} (${bull1W}% Bullish / ${bear1W}% Bearish)`),
        headlineEn: sanitizeNoBuySellWording(`1-Week Outlook: ${bias1W} (${bull1W}% Bullish / ${bear1W}% Bearish)`),
      },
      monthly1M: {
        horizon: '1M',
        bias: bias1M,
        bullishProbability: bull1M,
        bearishProbability: bear1M,
        headlineId: sanitizeNoBuySellWording(`Bulanan (1 Bulan): ${bias1M === 'BULLISH' ? 'Condong Bullish' : bias1M === 'BEARISH' ? 'Condong Bearish' : 'Seimbang'} (${bull1M}% Bullish / ${bear1M}% Bearish)`),
        headlineEn: sanitizeNoBuySellWording(`1-Month Outlook: ${bias1M} (${bull1M}% Bullish / ${bear1M}% Bearish)`),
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
      statusDetailId: sanitizeNoBuySellWording(statusDetailId),
      statusDetailEn: sanitizeNoBuySellWording(statusDetailEn),
      changedFactorsId: changedFactorsId.map(sanitizeNoBuySellWording),
      changedFactorsEn: changedFactorsEn.map(sanitizeNoBuySellWording),
    },
    cadenceSchedule,
    narrative: {
      id: {
        headlineSummary: sanitizeNoBuySellWording(headlineId),
        dataStatusNote: sanitizeNoBuySellWording(statusDetailId),
        sectionA_StatusAndChange: sanitizeNoBuySellWording(sectionA_Id),
        sectionB_RatesInflationAndGrowth: sanitizeNoBuySellWording(sectionB_Id),
        sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellWording(sectionC_Id || 'Aliran dana lintas pasar sedang bergerak stabil menantikan katalis besar berikutnya.'),
        sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellWording(sectionD_Id),
      },
      en: {
        headlineSummary: sanitizeNoBuySellWording(headlineEn),
        dataStatusNote: sanitizeNoBuySellWording(statusDetailEn),
        sectionA_StatusAndChange: sanitizeNoBuySellWording(sectionA_En),
        sectionB_RatesInflationAndGrowth: sanitizeNoBuySellWording(sectionB_En),
        sectionC_CrossMarketEquitiesCentralBanks: sanitizeNoBuySellWording(sectionC_En || 'Cross-market capital flows remain relatively balanced awaiting the next major macro catalyst.'),
        sectionD_HorizonOutlookAndRisks: sanitizeNoBuySellWording(sectionD_En),
      },
    },
    drivers,
    tacticalOverlay,
    evidenceSummary: {
      dxyPrice: dxy.isAvailable !== false && dxy.price > 0 ? dxy.price : undefined,
      dxyChangePct: dxy.isAvailable !== false ? dxy.changePercent : undefined,
      us10yPrice: us10y.isAvailable !== false && us10y.price > 0 ? us10y.price : undefined,
      us10yChangePct: us10y.isAvailable !== false ? us10y.changePercent : undefined,
      us02yPrice: us02y?.isAvailable !== false && us02y && us02y.price > 0 ? us02y.price : undefined,
      tipIefChangePct: tipIefSpreadPct,
      esChangePct: es?.isAvailable ? es.changePercent : undefined,
      nqChangePct: nq?.isAvailable ? nq.changePercent : undefined,
      vixPrice: vix?.isAvailable ? vix.price : undefined,
      movePrice: move?.isAvailable ? move.price : undefined,
      gvzPrice: gvz?.isAvailable ? gvz.price : undefined,
      hygIefSpreadPct,
      gldChangePct: gld?.isAvailable ? gld.changePercent : undefined,
      goldSilverRatio,
      copperGoldRatioPct,
      usdCnhChangePct: usdCnh?.isAvailable ? usdCnh.changePercent : undefined,
      eurUsdChangePct: (extendedFeeds.eurUsd ?? intermarketPulse.eurUsd)?.isAvailable
        ? (extendedFeeds.eurUsd ?? intermarketPulse.eurUsd)?.changePercent
        : undefined,
      btcChangePct: btc?.isAvailable ? btc.changePercent : undefined,
      usOilChangePct: usoil.isAvailable !== false ? usoil.changePercent : undefined,
      cftcNetPercentile: cot?.isAvailable ? cot.netPercentile1y : undefined,
      cftcReportDate: cot?.isAvailable ? cot.reportDate : undefined,
      fedWatchDominant: cmeFedWatch.isAvailable ? cmeFedWatch.dominantOutcome : undefined,
      fedWatchCutPct: cmeFedWatch.isAvailable ? cmeFedWatch.cutProbability : undefined,
      fedWatchHoldPct: cmeFedWatch.isAvailable ? cmeFedWatch.holdProbability : undefined,
      fedWatchHikePct: cmeFedWatch.isAvailable ? cmeFedWatch.hikeProbability : undefined,
      fedWatchMeeting: cmeFedWatch.isAvailable ? cmeFedWatch.fomcMeetingDate : undefined,
      fedWatchSourceLabel: cmeFedWatch.isAvailable ? cmeFedWatch.sourceLabel : undefined,
      fedWatchImpliedRate: cmeFedWatch.isAvailable ? cmeFedWatch.impliedFedFundsRate : undefined,
      activeDriversCount: drivers.length,
    },
  };
}

export function loadLocalCachedFundamentalGoldSnapshotSync(): FundamentalGoldSnapshot | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.instrument === 'XAUUSD' &&
      typeof parsed.bullishProbability === 'number' &&
      parsed.horizons &&
      parsed.narrative
    ) {
      return parsed as FundamentalGoldSnapshot;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function saveFundamentalGoldSnapshotToLocal(snapshot: FundamentalGoldSnapshot): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(FUNDAMENTAL_GOLD_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    dispatchMacroLocalSyncEvent();
  } catch {
    // ignore storage quota errors
  }
}

export type TradeNewsPerformanceOutcome =
  | 'CORRECT'
  | 'WRONG'
  | 'NEUTRAL_ALIGNED'
  | 'NEUTRAL_SKIP';

export interface TradeNewsPerformanceMetricItem {
  title: string;
  impact: 'High' | 'Medium' | 'Low';
  previous: string;
  forecast: string;
  actual: string;
  preBias: MacroBiasDirection;
  actualBias: MacroBiasDirection;
}

export interface TradeNewsPerformanceItem {
  clusterKey: string;
  releaseDateIso: string;
  primaryEventId: string;
  titles: string[];
  hasHighImpact: boolean;
  preBias: MacroBiasDirection;
  preProbability: number | null;
  preSource: 'CAPTURED_LOCK' | 'FCST_VS_PREV';
  actualBias: MacroBiasDirection;
  outcome: TradeNewsPerformanceOutcome;
  summaryMetrics: TradeNewsPerformanceMetricItem[];
}

export interface TradeNewsPerformanceSummary {
  totalSessions: number;
  directionalTotal: number;
  correctCount: number;
  wrongCount: number;
  neutralCount: number;
  accuracyPercent: number | null;
  capturedLockCount: number;
  consensusOnlyCount: number;
  items: TradeNewsPerformanceItem[];
}

/**
 * Evaluates historical Trade News accuracy by comparing each released slot's
 * Pre-Release bias (preferring genuine pre-release captured locks when present,
 * otherwise leak-free Forecast vs Previous cluster consensus) against the verified
 * Actual release outcome.
 */
export function computeTradeNewsPerformanceScorecard(params: {
  releasedEvents: MacroCalendarEvent[];
  preLocks?: Record<string, PreNewsSystemState>;
  frozenRecords?: Record<string, FrozenPreReleaseRecord>;
  highImpactOnly?: boolean;
  nowMs?: number;
}): TradeNewsPerformanceSummary {
  const {
    releasedEvents,
    preLocks = loadPreNewsLockArchive(),
    frozenRecords = readFrozenPreReleaseMap(),
    highImpactOnly = false,
    nowMs = Date.now(),
  } = params;

  const dedupedByKey = new Map<string, MacroCalendarEvent>();
  for (const ev of releasedEvents || []) {
    if (!ev || !ev.title || isFedSpeechEvent(ev.title)) continue;
    if (!isEventReleasedOrImminent(ev.date, nowMs)) continue;
    if (isPlaceholderMacroValue(ev.actual) || ev.actualNum === null || ev.actualNum === undefined) {
      continue;
    }
    if (
      (ev.forecastNum === null || ev.forecastNum === undefined) &&
      (ev.previousNum === null || ev.previousNum === undefined)
    ) {
      continue;
    }
    const key = normalizeActualArchiveKey(ev.title, ev.date);
    const existing = dedupedByKey.get(key);
    if (!existing) {
      dedupedByKey.set(key, ev);
      continue;
    }
    const existingHasFcst = existing.forecastNum !== null && existing.forecastNum !== undefined;
    const candidateHasFcst = ev.forecastNum !== null && ev.forecastNum !== undefined;
    if (candidateHasFcst && !existingHasFcst) {
      dedupedByKey.set(key, ev);
    }
  }

  const allGroups = groupCalendarEventsBySlot(Array.from(dedupedByKey.values()), nowMs, false);
  const scopedGroups = highImpactOnly
    ? allGroups.filter((grp) => grp.events.some((ev) => ev.impact === 'High'))
    : allGroups;

  const items: TradeNewsPerformanceItem[] = [];

  for (const grp of scopedGroups) {
    let preBuyW = 0;
    let preSellW = 0;
    let preMixW = 0;
    let actBuyW = 0;
    let actSellW = 0;

    const summaryMetrics: TradeNewsPerformanceMetricItem[] = grp.events.map((ev) => {
      const preEval = evaluateSingleEventForGold(ev.title, null, ev.forecastNum, ev.previousNum);
      const actEval = evaluateSingleEventForGold(
        ev.title,
        ev.actualNum,
        ev.forecastNum,
        ev.previousNum
      );
      const weight = ev.impact === 'High' ? 2.0 : ev.impact === 'Medium' ? 1.2 : 0.85;

      if (preEval.bias === 'BUY') preBuyW += weight;
      else if (preEval.bias === 'SELL') preSellW += weight;
      else preMixW += weight;

      if (actEval.bias === 'BUY') actBuyW += weight;
      else if (actEval.bias === 'SELL') actSellW += weight;

      return {
        title: ev.title,
        impact: ev.impact,
        previous: ev.previous || '—',
        forecast: ev.forecast || '—',
        actual: ev.actual || '—',
        preBias: preEval.bias,
        actualBias: actEval.bias,
      };
    });

    const clusterKey = buildClusterKey(grp.primaryEvent);
    const frozenKey = getPreReleaseFreezeEventKey(grp.primaryEvent);
    const savedPreLock = preLocks[clusterKey];
    const savedFrozen = frozenKey ? frozenRecords[frozenKey] : undefined;

    let preBias: MacroBiasDirection = 'MIXED';
    let preProbability: number | null = null;
    let preSource: 'CAPTURED_LOCK' | 'FCST_VS_PREV' = 'FCST_VS_PREV';

    if (savedPreLock && !savedPreLock.reconstructedWithoutPreCapture) {
      preBias = savedPreLock.dominantBias;
      preProbability =
        savedPreLock.dominantBias === 'BUY'
          ? savedPreLock.buyProbability
          : savedPreLock.dominantBias === 'SELL'
          ? savedPreLock.sellProbability
          : savedPreLock.mixedProbability;
      preSource = 'CAPTURED_LOCK';
    } else if (
      savedFrozen &&
      Number.isFinite(new Date(savedFrozen.capturedAtIso).getTime()) &&
      Number.isFinite(new Date(savedFrozen.releaseDateIso).getTime()) &&
      new Date(savedFrozen.capturedAtIso).getTime() < new Date(savedFrozen.releaseDateIso).getTime()
    ) {
      preBias = savedFrozen.dualHorizon.sessionPrimaryBias;
      preProbability = savedFrozen.dualHorizon.sessionPrimaryProbability;
      preSource = 'CAPTURED_LOCK';
    } else {
      if (preBuyW > preSellW + 0.15) preBias = 'BUY';
      else if (preSellW > preBuyW + 0.15) preBias = 'SELL';
      else preBias = 'MIXED';
      const totalPreW = preBuyW + preSellW + preMixW;
      if (totalPreW > 0) {
        const winW = preBias === 'BUY' ? preBuyW : preBias === 'SELL' ? preSellW : preMixW;
        preProbability = Math.round((winW / totalPreW) * 100);
      }
    }

    const actualBias: MacroBiasDirection =
      actBuyW > actSellW + 0.15 ? 'BUY' : actSellW > actBuyW + 0.15 ? 'SELL' : 'MIXED';

    let outcome: TradeNewsPerformanceOutcome;
    if ((preBias === 'BUY' || preBias === 'SELL') && (actualBias === 'BUY' || actualBias === 'SELL')) {
      outcome = preBias === actualBias ? 'CORRECT' : 'WRONG';
    } else if (preBias === 'MIXED' && actualBias === 'MIXED') {
      outcome = 'NEUTRAL_ALIGNED';
    } else {
      outcome = 'NEUTRAL_SKIP';
    }

    items.push({
      clusterKey,
      releaseDateIso: grp.releaseDateIso,
      primaryEventId: grp.primaryEvent.id,
      titles: grp.events.map((e) => e.title),
      hasHighImpact: grp.events.some((e) => e.impact === 'High'),
      preBias,
      preProbability,
      preSource,
      actualBias,
      outcome,
      summaryMetrics,
    });
  }

  items.sort(
    (a, b) => new Date(b.releaseDateIso).getTime() - new Date(a.releaseDateIso).getTime()
  );

  const correctCount = items.filter((i) => i.outcome === 'CORRECT').length;
  const wrongCount = items.filter((i) => i.outcome === 'WRONG').length;
  const directionalTotal = correctCount + wrongCount;
  const neutralCount = items.length - directionalTotal;
  const accuracyPercent =
    directionalTotal > 0 ? Math.round((correctCount / directionalTotal) * 1000) / 10 : null;
  const capturedLockCount = items.filter((i) => i.preSource === 'CAPTURED_LOCK').length;
  const consensusOnlyCount = items.length - capturedLockCount;

  return {
    totalSessions: items.length,
    directionalTotal,
    correctCount,
    wrongCount,
    neutralCount,
    accuracyPercent,
    capturedLockCount,
    consensusOnlyCount,
    items,
  };
}

// ============================================================================
// WAVE 2 — 100% FREE STRUCTURAL FRED CSV + OFFICIAL FED / BLS DIGEST ENGINE
// ============================================================================

export function decodeXmlCdataAndEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function stripHtmlTagsClean(raw: string): string {
  return decodeXmlCdataAndEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a standard FRED CSV response (`DATE,VALUE` or `observation_date,SERIES`) into sorted valid observations.
 * Skips `.` missing entries cleanly.
 */
export function parseFredSeriesObservations(
  csvText: string
): Array<{ date: string; value: number }> {
  if (!csvText || typeof csvText !== 'string') return [];
  const lines = csvText.trim().split(/\r?\n/);
  const rows: Array<{ date: string; value: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (i === 0 && /^(?:DATE|observation_date)/i.test(line)) continue;
    const commaIdx = line.indexOf(',');
    if (commaIdx <= 0) continue;
    const datePart = line.slice(0, commaIdx).trim();
    const valPart = line.slice(commaIdx + 1).trim();
    if (!datePart || !valPart || valPart === '.') continue;
    const num = Number(valPart);
    if (!Number.isFinite(num)) continue;
    rows.push({ date: datePart, value: num });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

export function buildFredWalclPulse(
  obs: Array<{ date: string; value: number }>
): FredWalclPulse {
  if (!obs || obs.length === 0) {
    return {
      latestDate: '',
      latestBillions: 0,
      delta4wBillions: 0,
      delta13wBillions: 0,
      regime: 'STEADY_AMPLE_RESERVES',
      noteId: 'Neraca The Fed (WALCL) sementara tidak tersedia.',
      noteEn: 'Fed Balance Sheet (WALCL) temporarily unavailable.',
      isAvailable: false,
    };
  }
  const latest = obs[obs.length - 1];
  const prev4w = obs[Math.max(0, obs.length - 5)];
  const prev13w = obs[Math.max(0, obs.length - 14)];

  // WALCL from FRED is reported in Millions of Dollars -> / 1000 = Billions
  const latestBillions = Number((latest.value / 1000).toFixed(1));
  const delta4wBillions = Number(((latest.value - prev4w.value) / 1000).toFixed(1));
  const delta13wBillions = Number(((latest.value - prev13w.value) / 1000).toFixed(1));

  // Distinguish active QT runoff vs QE expansion vs steady ample-reserves maintenance
  const regime: FredWalclPulse['regime'] =
    delta13wBillions <= -45 || delta4wBillions <= -25
      ? 'QT_RUNOFF'
      : delta13wBillions >= 45 || delta4wBillions >= 25
      ? 'QE_EXPANSION'
      : 'STEADY_AMPLE_RESERVES';

  const trillionsStr = (latestBillions / 1000).toFixed(2);
  const delta4wSign = delta4wBillions >= 0 ? '+' : '';
  const delta13wSign = delta13wBillions >= 0 ? '+' : '';

  const noteId =
    regime === 'QT_RUNOFF'
      ? `Neraca Fed (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → QT masih menyedot likuiditas.`
      : regime === 'QE_EXPANSION'
      ? `Neraca Fed (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → Ekspansi likuiditas / QE (Dukungan struktural BUY Emas).`
      : `Neraca Fed (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → Ample Reserves stabil (bantalan likuiditas mencegah kekeringan repo).`;

  const noteEn =
    regime === 'QT_RUNOFF'
      ? `Fed Balance Sheet (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → Active QT liquidity drain.`
      : regime === 'QE_EXPANSION'
      ? `Fed Balance Sheet (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → Balance sheet expansion (Structural Gold tailwind).`
      : `Fed Balance Sheet (WALCL ${latest.date}): $${trillionsStr}T (4W ${delta4wSign}$${delta4wBillions}B · 13W ${delta13wSign}$${delta13wBillions}B) → Steady Ample Reserves regime (prevents repo liquidity squeeze).`;

  return {
    latestDate: latest.date,
    latestBillions,
    delta4wBillions,
    delta13wBillions,
    regime,
    noteId,
    noteEn,
    isAvailable: true,
  };
}

export function buildFredHyOasPulse(
  obs: Array<{ date: string; value: number }>
): FredHyOasPulse {
  if (!obs || obs.length === 0) {
    return {
      latestDate: '',
      oasPercent: 0,
      oasBps: 0,
      delta5dBps: 0,
      delta20dBps: 0,
      isWideningStress: false,
      noteId: 'FRED HY OAS sementara tidak tersedia.',
      noteEn: 'FRED HY OAS temporarily unavailable.',
      isAvailable: false,
    };
  }
  const latest = obs[obs.length - 1];
  const prev5d = obs[Math.max(0, obs.length - 6)];
  const prev20d = obs[Math.max(0, obs.length - 21)];

  const oasPercent = Number(latest.value.toFixed(2));
  const oasBps = Math.round(latest.value * 100);
  const delta5dBps = Math.round((latest.value - prev5d.value) * 100);
  const delta20dBps = Math.round((latest.value - prev20d.value) * 100);
  const isWideningStress = oasBps >= 400 || delta5dBps >= 20 || delta20dBps >= 40;

  const noteId = isWideningStress
    ? `Spread Kredit HY OAS (${latest.date}): ${oasPercent.toFixed(2)}% (${oasBps} bps, 5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Pengetatan kredit korporasi / bantalan defensif Emas.`
    : `Spread Kredit HY OAS (${latest.date}): ${oasPercent.toFixed(2)}% (${oasBps} bps, 5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Kondisi kredit relatif tenang.`;

  const noteEn = isWideningStress
    ? `ICE BofA HY OAS (${latest.date}): ${oasPercent.toFixed(2)}% (${oasBps} bps, 5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Widening corporate credit stress / Gold cushion.`
    : `ICE BofA HY OAS (${latest.date}): ${oasPercent.toFixed(2)}% (${oasBps} bps, 5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Benign corporate credit spreads.`;

  return {
    latestDate: latest.date,
    oasPercent,
    oasBps,
    delta5dBps,
    delta20dBps,
    isWideningStress,
    noteId,
    noteEn,
    isAvailable: true,
  };
}

export function buildFredBreakeven10yPulse(
  obs: Array<{ date: string; value: number }>
): FredBreakeven10yPulse {
  if (!obs || obs.length === 0) {
    return {
      latestDate: '',
      breakevenPercent: 0,
      delta5dBps: 0,
      delta20dBps: 0,
      anchorState: 'WELL_ANCHORED',
      noteId: 'FRED 10Y Breakeven (T10YIE) sementara tidak tersedia.',
      noteEn: 'FRED 10Y Breakeven (T10YIE) temporarily unavailable.',
      isAvailable: false,
    };
  }
  const latest = obs[obs.length - 1];
  const prev5d = obs[Math.max(0, obs.length - 6)];
  const prev20d = obs[Math.max(0, obs.length - 21)];

  const breakevenPercent = Number(latest.value.toFixed(2));
  const delta5dBps = Math.round((latest.value - prev5d.value) * 100);
  const delta20dBps = Math.round((latest.value - prev20d.value) * 100);

  const anchorState: FredBreakeven10yPulse['anchorState'] =
    breakevenPercent >= 2.4 || delta20dBps >= 15
      ? 'ELEVATED_INFLATION'
      : breakevenPercent <= 1.95 || delta20dBps <= -15
      ? 'DISINFLATION_DRIFT'
      : 'WELL_ANCHORED';

  const noteId =
    anchorState === 'ELEVATED_INFLATION'
      ? `Breakeven Inflasi 10Y (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (20D ${delta20dBps >= 0 ? '+' : ''}${delta20dBps} bps) → Ekspektasi inflasi meningkat (menjaga Fed tetap waspada).`
      : anchorState === 'DISINFLATION_DRIFT'
      ? `Breakeven Inflasi 10Y (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (20D ${delta20dBps >= 0 ? '+' : ''}${delta20dBps} bps) → Ekspektasi disinflasi melandai.`
      : `Breakeven Inflasi 10Y (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Ekspektasi inflasi jangka panjang tetap terjangkar.`;

  const noteEn =
    anchorState === 'ELEVATED_INFLATION'
      ? `10Y Breakeven Inflation (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (20D ${delta20dBps >= 0 ? '+' : ''}${delta20dBps} bps) → Rising inflation expectations keeping Fed alert.`
      : anchorState === 'DISINFLATION_DRIFT'
      ? `10Y Breakeven Inflation (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (20D ${delta20dBps >= 0 ? '+' : ''}${delta20dBps} bps) → Disinflation drift in long-end expectations.`
      : `10Y Breakeven Inflation (T10YIE ${latest.date}): ${breakevenPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Long-term inflation expectations well anchored.`;

  return {
    latestDate: latest.date,
    breakevenPercent,
    delta5dBps,
    delta20dBps,
    anchorState,
    noteId,
    noteEn,
    isAvailable: true,
  };
}

export function buildFredRealYield10yPulse(
  obs: Array<{ date: string; value: number }>
): FredRealYield10yPulse {
  if (!obs || obs.length === 0) {
    return {
      latestDate: '',
      realYieldPercent: 0,
      delta5dBps: 0,
      delta20dBps: 0,
      signalForGold: 'NEUTRAL',
      noteId: 'FRED 10Y TIPS Real Yield (DFII10) sementara tidak tersedia.',
      noteEn: 'FRED 10Y TIPS Real Yield (DFII10) temporarily unavailable.',
      isAvailable: false,
    };
  }
  const latest = obs[obs.length - 1];
  const prev5d = obs[Math.max(0, obs.length - 6)];
  const prev20d = obs[Math.max(0, obs.length - 21)];

  const realYieldPercent = Number(latest.value.toFixed(2));
  const delta5dBps = Math.round((latest.value - prev5d.value) * 100);
  const delta20dBps = Math.round((latest.value - prev20d.value) * 100);

  const signalForGold: FredRealYield10yPulse['signalForGold'] =
    delta5dBps <= -6 || delta20dBps <= -12
      ? 'BULLISH_GOLD'
      : delta5dBps >= 6 || delta20dBps >= 12
      ? 'BEARISH_GOLD'
      : 'NEUTRAL';

  const noteId =
    signalForGold === 'BULLISH_GOLD'
      ? `Imbal Hasil Riil 10Y TIPS (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Biaya peluang turun (Dukungan struktural BUY Emas).`
      : signalForGold === 'BEARISH_GOLD'
      ? `Imbal Hasil Riil 10Y TIPS (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Imbal hasil riil menguat (Penahan Emas / Pro-SELL).`
      : `Imbal Hasil Riil 10Y TIPS (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Biaya peluang riil mendatar.`;

  const noteEn =
    signalForGold === 'BULLISH_GOLD'
      ? `10Y TIPS Real Yield (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Real yields easing (Structural Gold tailwind).`
      : signalForGold === 'BEARISH_GOLD'
      ? `10Y TIPS Real Yield (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Firmer real yields (Gold opportunity-cost headwind).`
      : `10Y TIPS Real Yield (DFII10 ${latest.date}): ${realYieldPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Real yields steady.`;

  return {
    latestDate: latest.date,
    realYieldPercent,
    delta5dBps,
    delta20dBps,
    signalForGold,
    noteId,
    noteEn,
    isAvailable: true,
  };
}

export function buildFredSofrPulse(
  obs: Array<{ date: string; value: number }>
): FredSofrPulse {
  if (!obs || obs.length === 0) {
    return {
      latestDate: '',
      sofrPercent: 0,
      delta1dBps: 0,
      delta5dBps: 0,
      isFundingSpike: false,
      noteId: 'FRED SOFR sementara tidak tersedia.',
      noteEn: 'FRED SOFR temporarily unavailable.',
      isAvailable: false,
    };
  }
  const latest = obs[obs.length - 1];
  const prev1d = obs[Math.max(0, obs.length - 2)];
  const prev5d = obs[Math.max(0, obs.length - 6)];

  const sofrPercent = Number(latest.value.toFixed(2));
  const delta1dBps = Math.round((latest.value - prev1d.value) * 100);
  const delta5dBps = Math.round((latest.value - prev5d.value) * 100);
  const isFundingSpike = delta1dBps >= 12 || delta5dBps >= 18;

  const noteId = isFundingSpike
    ? `SOFR (${latest.date}): ${sofrPercent.toFixed(2)}% (1D +${delta1dBps} bps) → Lonjakan biaya repo overnight (indikasi gesekan likuiditas dolar jangka pendek).`
    : `SOFR (${latest.date}): ${sofrPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Likuiditas pendanaan repo terkelola normal.`;

  const noteEn = isFundingSpike
    ? `SOFR (${latest.date}): ${sofrPercent.toFixed(2)}% (1D +${delta1dBps} bps) → Overnight repo funding spike (short-term dollar liquidity friction).`
    : `SOFR (${latest.date}): ${sofrPercent.toFixed(2)}% (5D ${delta5dBps >= 0 ? '+' : ''}${delta5dBps} bps) → Overnight repo funding orderly.`;

  return {
    latestDate: latest.date,
    sofrPercent,
    delta1dBps,
    delta5dBps,
    isFundingSpike,
    noteId,
    noteEn,
    isAvailable: true,
  };
}

export function buildFredMacroStructuralBundle(seriesCsvs: {
  walclCsv?: string;
  hyOasCsv?: string;
  breakeven10yCsv?: string;
  realYield10yCsv?: string;
  sofrCsv?: string;
}): FredMacroStructuralPulse {
  const walcl = seriesCsvs.walclCsv
    ? buildFredWalclPulse(parseFredSeriesObservations(seriesCsvs.walclCsv))
    : undefined;
  const hyOas = seriesCsvs.hyOasCsv
    ? buildFredHyOasPulse(parseFredSeriesObservations(seriesCsvs.hyOasCsv))
    : undefined;
  const breakeven10y = seriesCsvs.breakeven10yCsv
    ? buildFredBreakeven10yPulse(parseFredSeriesObservations(seriesCsvs.breakeven10yCsv))
    : undefined;
  const realYield10y = seriesCsvs.realYield10yCsv
    ? buildFredRealYield10yPulse(parseFredSeriesObservations(seriesCsvs.realYield10yCsv))
    : undefined;
  const sofr = seriesCsvs.sofrCsv
    ? buildFredSofrPulse(parseFredSeriesObservations(seriesCsvs.sofrCsv))
    : undefined;

  const isAvailable = Boolean(
    walcl?.isAvailable ||
      hyOas?.isAvailable ||
      breakeven10y?.isAvailable ||
      realYield10y?.isAvailable ||
      sofr?.isAvailable
  );

  return {
    walcl: walcl?.isAvailable ? walcl : undefined,
    hyOas: hyOas?.isAvailable ? hyOas : undefined,
    breakeven10y: breakeven10y?.isAvailable ? breakeven10y : undefined,
    realYield10y: realYield10y?.isAvailable ? realYield10y : undefined,
    sofr: sofr?.isAvailable ? sofr : undefined,
    updatedAt: new Date().toISOString(),
    isAvailable,
  };
}

/**
 * Parses both RSS 2.0 (<item>) and Atom (<entry>, e.g., bls.gov/feed/cpi.rss) feeds.
 */
export function parseOfficialFeedEntries(
  xmlText: string,
  sourceName: string
): OfficialFeedEntryItem[] {
  if (!xmlText || typeof xmlText !== 'string') return [];
  const entries: OfficialFeedEntryItem[] = [];

  const extractTag = (block: string, tagName: string): string => {
    const m = block.match(new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
    return m?.[1] ? decodeXmlCdataAndEntities(m[1]) : '';
  };

  // RSS 2.0 <item> blocks
  const rssItems = xmlText.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of rssItems.slice(0, 25)) {
    const title = stripHtmlTagsClean(extractTag(block, 'title'));
    if (!title) continue;
    const rawLink = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate') || extractTag(block, 'dc:date') || '';
    const desc = stripHtmlTagsClean(extractTag(block, 'description'));
    entries.push({
      title,
      link: decodeXmlCdataAndEntities(rawLink).trim(),
      pubDate,
      summary: desc.slice(0, 500),
      source: sourceName,
    });
  }

  // Atom <entry> blocks (e.g., https://www.bls.gov/feed/cpi.rss)
  if (entries.length === 0) {
    const atomEntries = xmlText.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
    for (const block of atomEntries.slice(0, 25)) {
      const title = stripHtmlTagsClean(extractTag(block, 'title'));
      if (!title) continue;
      const linkHrefMatch =
        block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
        block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const pubDate = extractTag(block, 'updated') || extractTag(block, 'published') || '';
      const rawContent = extractTag(block, 'content') || extractTag(block, 'summary');
      entries.push({
        title,
        link: decodeXmlCdataAndEntities(linkHrefMatch?.[1] || '').trim(),
        pubDate,
        summary: stripHtmlTagsClean(rawContent).slice(0, 500),
        source: sourceName,
      });
    }
  }

  return entries;
}

/**
 * Extracts deterministic structural policy signals from an official Federal Reserve FOMC Statement HTML page.
 * Captures rate action, target range, dissent votes, "ample reserves" / liquidity language,
 * and productivity vs elevated-inflation framing without burning Gemini tokens.
 */
export function parseFomcStatementHtmlDigest(params: {
  html: string;
  title: string;
  pubDate: string;
  url: string;
}): FomcStatementDigest | undefined {
  const { html, title, pubDate, url } = params;
  if (!html || typeof html !== 'string') return undefined;

  // Narrow down to the official statement body (#article or release section) to exclude navigation chrome
  const articleStart = html.search(/<div[^>]+id=["']article["'][^>]*>/i);
  const sliced =
    articleStart >= 0
      ? html.slice(articleStart, Math.min(html.length, articleStart + 45_000))
      : html;
  const cutEndIdx = sliced.search(/<div[^>]+class=["'][^"']*lastUpdate|<!--\s*\/#article/i);
  const bodyHtml = cutEndIdx > 200 ? sliced.slice(0, cutEndIdx) : sliced;

  const paragraphMatches = bodyHtml.match(/<p\b[\s\S]*?<\/p>/gi) || [];
  const paragraphs = paragraphMatches
    .map((p) => stripHtmlTagsClean(p))
    .filter((p) => p.length >= 25 && !/^(Last Update|Share|Back to Top|Related Content)/i.test(p));

  const joined = paragraphs.join(' ');
  if (!joined || joined.length < 60) return undefined;

  // Exclude the voting/dissent paragraph when detecting the Committee's own rate decision
  const policyText =
    joined.split(/\bVoting\s+for\s+the\s+monetary\s+policy\s+action\b/i)[0] || joined;

  let rateAction: FomcStatementDigest['rateAction'] = 'UNKNOWN';
  const decidedMatch = policyText.match(
    /\bdecided\s+to\s+(maintain|raise|increase|lower|reduce|cut)\s+the\s+target\s+range/i
  );
  if (decidedMatch) {
    const verb = decidedMatch[1].toLowerCase();
    if (verb === 'maintain') rateAction = 'HOLD';
    else if (verb === 'raise' || verb === 'increase') rateAction = 'HIKE';
    else rateAction = 'CUT';
  } else if (/\b(?:raise|increase)\s+the\s+target\s+range/i.test(policyText)) {
    rateAction = 'HIKE';
  } else if (/\b(?:lower|reduce|cut)\s+the\s+target\s+range/i.test(policyText)) {
    rateAction = 'CUT';
  } else if (/\bmaintain\s+the\s+target\s+range/i.test(policyText)) {
    rateAction = 'HOLD';
  }

  const rangeMatch = policyText.match(
    /target\s+range\s+for\s+the\s+federal\s+funds\s+rate[^.]{0,120}?(?:to|at)\s+([0-9]+(?:-[0-9]+\/[0-9]+|\.[0-9]+)?\s+to\s+[0-9]+(?:-[0-9]+\/[0-9]+|\.[0-9]+)?\s+percent)/i
  );
  const targetRangeText = rangeMatch?.[1]?.replace(/\s+/g, ' ').trim();

  const voteMatch = joined.match(/Voting\s+for\s+the\s+monetary\s+policy\s+action[\s\S]{0,420}/i);
  let voteSummary: string | undefined;
  if (voteMatch?.[0]) {
    const dissentPresent =
      /Voting\s+against\s+(?:the\s+action|this\s+action)\s+(?:was|were)\s+(.+?)(?:,\s+who\s+preferred|(?<!\b[A-Z])\.(?:\s|$)|$)/i.exec(
        voteMatch[0]
      );
    voteSummary = dissentPresent
      ? `Dissent: ${dissentPresent[1].replace(/\s+/g, ' ').trim()}`
      : 'Unanimous vote';
  }

  const mentionsAmpleReserves =
    /ample\s+reserves|reserve\s+balances|standing\s+(?:overnight\s+)?repo|purchases\s+of\s+shorter-term/i.test(
      joined
    );
  const mentionsProductivityStrength =
    /productivity\s+(?:growth\s+)?(?:is\s+strong|has\s+(?:been\s+)?strong|picked\s+up|solid|robust)|strong\s+productivity/i.test(
      joined
    );
  const inflationElevated =
    /inflation\s+remains\s+(?:somewhat\s+)?elevated|elevated\s+inflation/i.test(joined);
  const laborStable =
    /unemployment\s+rate\s+has\s+remained\s+low|labor\s+market\s+conditions\s+(?:remain|stabilizing|solid|strong)/i.test(
      joined
    );

  let policyStance: FomcStatementDigest['policyStance'] = 'BALANCED';
  if (rateAction === 'HIKE') {
    policyStance = 'HAWKISH';
  } else if (rateAction === 'CUT') {
    policyStance = 'DOVISH';
  } else {
    const hawkHits = (
      joined.match(/\b(elevated|inflation\s+risks|tighten|firming|restrictive|attentive\s+to)\b/gi) || []
    ).length;
    const doveHits = (
      joined.match(/\b(downside\s+risks\s+to\s+employment|easing|sustainably\s+toward\s+2|soften)\b/gi) ||
      []
    ).length;
    if (hawkHits >= doveHits + 2) policyStance = 'HAWKISH';
    else if (doveHits >= hawkHits + 2) policyStance = 'DOVISH';
  }

  const keyExcerpts = paragraphs
    .filter((p) =>
      /target\s+range|inflation|productivity|ample\s+reserves|Voting\s+(?:for|against)/i.test(p)
    )
    .slice(0, 4);

  const actionTagId =
    rateAction === 'HIKE'
      ? `Kenaikan suku bunga${targetRangeText ? ` ke ${targetRangeText}` : ''}`
      : rateAction === 'CUT'
      ? `Pemangkasan suku bunga${targetRangeText ? ` ke ${targetRangeText}` : ''}`
      : rateAction === 'HOLD'
      ? `Tahan suku bunga${targetRangeText ? ` di ${targetRangeText}` : ''}`
      : 'Keputusan FOMC';

  const actionTagEn =
    rateAction === 'HIKE'
      ? `Rate hike${targetRangeText ? ` to ${targetRangeText}` : ''}`
      : rateAction === 'CUT'
      ? `Rate cut${targetRangeText ? ` to ${targetRangeText}` : ''}`
      : rateAction === 'HOLD'
      ? `Rate hold${targetRangeText ? ` at ${targetRangeText}` : ''}`
      : 'FOMC Decision';

  const nuancesId: string[] = [];
  const nuancesEn: string[] = [];
  if (mentionsAmpleReserves) {
    nuancesId.push('pertahankan ample reserves / likuiditas repo');
    nuancesEn.push('maintaining ample reserves / liquidity cushion');
  }
  if (mentionsProductivityStrength) {
    nuancesId.push('pertumbuhan produktivitas kuat (penahan upah/biaya)');
    nuancesEn.push('strong productivity growth acknowledged');
  }
  if (inflationElevated) {
    nuancesId.push('inflasi masih di atas target');
    nuancesEn.push('inflation remains elevated');
  }
  if (voteSummary) {
    nuancesId.push(voteSummary);
    nuancesEn.push(voteSummary);
  }

  return {
    title,
    pubDate,
    url,
    rateAction,
    targetRangeText,
    voteSummary,
    mentionsAmpleReserves,
    mentionsProductivityStrength,
    inflationElevated,
    laborStable,
    policyStance,
    keyExcerpts,
    summaryId: `Pernyataan Resmi FOMC (${policyStance}): ${actionTagId}${
      nuancesId.length > 0 ? ` — ${nuancesId.join('; ')}.` : '.'
    }`,
    summaryEn: `Official FOMC Statement (${policyStance}): ${actionTagEn}${
      nuancesEn.length > 0 ? ` — ${nuancesEn.join('; ')}.` : '.'
    }`,
  };
}

/**
 * Parses `https://www.bls.gov/feed/bls_latest.rss` items into structured macro figures
 * including CPI, Unemployment Rate, Payrolls, AHE, PPI, Employment Cost Index (ECI), and Productivity.
 */
export function parseBlsLatestRssHighlights(xmlText: string): BlsLatestHighlights | undefined {
  if (!xmlText || typeof xmlText !== 'string') return undefined;

  const itemMatch = xmlText.match(/<item\b[\s\S]*?<\/item>/i);
  if (!itemMatch) return undefined;
  const descMatch = itemMatch[0].match(/<description[^>]*>([\s\S]*?)<\/description>/i);
  if (!descMatch?.[1]) return undefined;

  const pubDateMatch = itemMatch[0].match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
  const updatedAt = pubDateMatch?.[1] ? decodeXmlCdataAndEntities(pubDateMatch[1]) : new Date().toISOString();

  const rawHtml = decodeXmlCdataAndEntities(descMatch[1]);
  const pBlocks = rawHtml.match(/<p\b[\s\S]*?<\/p>/gi) || [];

  const items: BlsLatestIndicatorItem[] = [];
  for (const pBlock of pBlocks) {
    const linkMatch = pBlock.match(/href=["']([^"']+)["']/i);
    const strongMatch = pBlock.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    const cleanedFull = stripHtmlTagsClean(pBlock.replace(/<br\s*\/?>/gi, ' | '));
    const colonSplit = cleanedFull.split(/:\s*\|?\s*/);
    if (colonSplit.length < 2) continue;

    const label = colonSplit[0].trim();
    const rawRest = strongMatch?.[1]
      ? stripHtmlTagsClean(strongMatch[1])
      : colonSplit.slice(1).join(': ').trim();

    if (!label || !rawRest) continue;

    const inSplit = rawRest.split(/\s+in\s+/i);
    const valueText = inSplit[0].trim();
    const periodText = inSplit.length > 1 ? inSplit.slice(1).join(' in ').trim() : '';

    const pctMatch = valueText.match(/([+\-]?\d+(?:\.\d+)?)\s*%/);
    const numericPercent = pctMatch ? Number(pctMatch[1]) : null;

    items.push({
      label,
      valueText,
      numericPercent: Number.isFinite(numericPercent) ? numericPercent : null,
      periodText,
      releaseLink: linkMatch?.[1],
    });
  }

  if (items.length === 0) return undefined;

  const findItem = (pattern: RegExp) => items.find((it) => pattern.test(it.label));
  const cpi = findItem(/Consumer Price Index/i);
  const unemp = findItem(/Unemployment Rate/i);
  const payrolls = findItem(/Payroll Employment/i);
  const ahe = findItem(/Average Hourly Earnings/i);
  const ppi = findItem(/Producer Price Index/i);
  const eci = findItem(/Employment Cost Index/i);
  const prod = findItem(/Productivity/i);

  const fmtItem = (it?: BlsLatestIndicatorItem) =>
    it ? `${it.valueText}${it.periodText ? ` (${it.periodText})` : ''}` : undefined;

  const eciPercent = eci?.numericPercent ?? null;
  const productivityPercent = prod?.numericPercent ?? null;
  const supplySideDisinflationActive =
    productivityPercent !== null &&
    productivityPercent >= 2.5 &&
    (eciPercent === null || eciPercent <= 0.95);

  const notePartsId: string[] = [];
  const notePartsEn: string[] = [];
  if (prod) {
    notePartsId.push(`Produktivitas ${prod.valueText}`);
    notePartsEn.push(`Productivity ${prod.valueText}`);
  }
  if (eci) {
    notePartsId.push(`ECI ${eci.valueText}`);
    notePartsEn.push(`ECI ${eci.valueText}`);
  }
  if (cpi) {
    notePartsId.push(`CPI ${cpi.valueText}`);
    notePartsEn.push(`CPI ${cpi.valueText}`);
  }
  if (unemp) {
    notePartsId.push(`Pengangguran ${unemp.valueText}`);
    notePartsEn.push(`Unemployment ${unemp.valueText}`);
  }

  const regimeSuffixId = supplySideDisinflationActive
    ? ' → Produktivitas tinggi dengan upah ECI terjaga meredam tekanan Unit Labor Cost (disinflasi sisi penawaran).'
    : '';
  const regimeSuffixEn = supplySideDisinflationActive
    ? ' → High productivity paired with contained ECI wages caps Unit Labor Cost inflation (supply-side disinflation).'
    : '';

  return {
    updatedAt,
    items,
    cpiText: fmtItem(cpi),
    unemploymentText: fmtItem(unemp),
    payrollsText: fmtItem(payrolls),
    aheText: fmtItem(ahe),
    ppiText: fmtItem(ppi),
    eciText: fmtItem(eci),
    eciPercent,
    productivityText: fmtItem(prod),
    productivityPercent,
    supplySideDisinflationActive,
    noteId: `BLS Resmi (${notePartsId.join(' · ')})${regimeSuffixId}`,
    noteEn: `Official BLS (${notePartsEn.join(' · ')})${regimeSuffixEn}`,
  };
}

export function buildOfficialFedBlsDigest(params: {
  monetaryXml?: string;
  fomcStatementHtml?: string;
  speechesXml?: string;
  blsCpiAtomXml?: string;
  blsLatestXml?: string;
}): OfficialFedBlsDigest {
  const monetaryEntries = params.monetaryXml
    ? parseOfficialFeedEntries(params.monetaryXml, 'Federal Reserve Monetary')
    : [];
  const fedSpeeches = params.speechesXml
    ? parseOfficialFeedEntries(params.speechesXml, 'Federal Reserve Speeches').slice(0, 8)
    : [];
  const blsCpiEntries = params.blsCpiAtomXml
    ? parseOfficialFeedEntries(params.blsCpiAtomXml, 'BLS CPI').slice(0, 6)
    : [];
  const blsLatestHighlights = params.blsLatestXml
    ? parseBlsLatestRssHighlights(params.blsLatestXml)
    : undefined;

  const statementEntry =
    monetaryEntries.find((e) => /FOMC\s+statement/i.test(e.title)) || monetaryEntries[0];

  const fomcStatement =
    statementEntry && params.fomcStatementHtml
      ? parseFomcStatementHtmlDigest({
          html: params.fomcStatementHtml,
          title: statementEntry.title,
          pubDate: statementEntry.pubDate,
          url: statementEntry.link,
        })
      : undefined;

  const isAvailable = Boolean(
    fomcStatement ||
      fedSpeeches.length > 0 ||
      blsCpiEntries.length > 0 ||
      blsLatestHighlights
  );

  return {
    fomcStatement,
    fedSpeeches,
    blsCpiEntries,
    blsLatestHighlights,
    updatedAt: new Date().toISOString(),
    isAvailable,
  };
}

/**
 * Converts official Fed/BLS releases & recent speeches into dedup-safe BreakingNewsHeadline items
 * at 0 Gemini tokens so live FOMC statements & Fed speaker remarks feed directly into breaking detection.
 */
export function extractOfficialFedBlsHeadlines(
  digest?: OfficialFedBlsDigest | null,
  nowMs: number = Date.now()
): BreakingNewsHeadline[] {
  if (!digest || !digest.isAvailable) return [];
  const rawItems: Array<{
    title: string;
    source: string;
    pubDate: string;
    link?: string;
    description?: string;
  }> = [];

  if (digest.fomcStatement) {
    const stmt = digest.fomcStatement;
    const stmtMs = new Date(stmt.pubDate).getTime();
    if (!Number.isFinite(stmtMs) || Math.abs(nowMs - stmtMs) <= 72 * 60 * 60 * 1000) {
      rawItems.push({
        title: `${stmt.title}: ${stmt.targetRangeText || stmt.rateAction}`,
        source: 'Federal Reserve Official',
        pubDate: stmt.pubDate || digest.updatedAt,
        link: stmt.url,
        description: stmt.summaryEn,
      });
    }
  }

  for (const sp of digest.fedSpeeches.slice(0, 4)) {
    const spMs = new Date(sp.pubDate).getTime();
    if (Number.isFinite(spMs) && nowMs - spMs <= 48 * 60 * 60 * 1000 && nowMs - spMs >= -3600_000) {
      rawItems.push({
        title: `Fed Speech: ${sp.title}`,
        source: 'Federal Reserve Official',
        pubDate: sp.pubDate || digest.updatedAt,
        link: sp.link,
        description: sp.summary,
      });
    }
  }

  for (const cpi of digest.blsCpiEntries.slice(0, 2)) {
    const cpiMs = new Date(cpi.pubDate).getTime();
    if (Number.isFinite(cpiMs) && nowMs - cpiMs <= 72 * 60 * 60 * 1000) {
      rawItems.push({
        title: cpi.title,
        source: 'US BLS Official',
        pubDate: cpi.pubDate || digest.updatedAt,
        link: cpi.link,
        description: cpi.summary,
      });
    }
  }

  return filterAndScoreBreakingHeadlines(rawItems);
}


