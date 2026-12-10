import React, { useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import {
  BiasHistoryPoint,
  DualHorizonAnalysis,
  FrozenPreReleaseRecord,
  MacroCalendarEvent,
  OfficialFedBlsDigest,
  PreNewsFlowIntelligence,
  PreNewsScenarioMatrix,
  formatLiveUpdateClockWib,
  formatTimestampWib,
} from '../../utils/macroNewsEngine';
import {
  IntradaySpikeTargetMap,
  ManualAmdOverrideMode,
  getSessionLabelId,
} from '../../utils/confluenceEngine';
import { useLanguage } from '../../utils/language';

export type DeepDiveSubTab = 'EXECUTION' | 'THESIS' | 'SPIKE_MAP' | 'HISTORY';

interface MacroDeepDivePanelProps {
  primaryEv: MacroCalendarEvent;
  activeMatrix: PreNewsScenarioMatrix;
  dualHorizon: DualHorizonAnalysis;
  displayedPreNewsFlow?: PreNewsFlowIntelligence;
  isPreReleaseUnrecorded: boolean;
  activeFrozenPreRelease: FrozenPreReleaseRecord | null;
  spikeTargetMap: IntradaySpikeTargetMap;
  hasConfluenceCandles: boolean;
  hasConfluenceLevels: boolean;
  amdPhase?: string;
  amdGatekeeperStatus?: string;
  amdIsManualOverride?: boolean;
  amdHeadlineId?: string;
  amdDetailId?: string;
  amdNextSessionProjectionId?: string;
  manualAmdOverride: ManualAmdOverrideMode;
  sessionLabelForAmd?: string;
  confluenceStatus: {
    isLoading: boolean;
    isRefreshing: boolean;
    isMarketOpen: boolean;
    twelveDataError?: string | null;
    onRefresh: () => void;
    onLoadSampleOrCache: () => void;
  };
  biasHistory: BiasHistoryPoint[];
  conciseExecutionPoints: Array<{ title: string; body: string; tone?: 'normal' | 'warning' }>;
  conciseThesisPoints: Array<{ title: string; body: string }>;
  pillarBadgeLabel: (pillar: string) => string;
  officialMacroDigest?: OfficialFedBlsDigest;
}

export const MacroDeepDivePanel: React.FC<MacroDeepDivePanelProps> = ({
  primaryEv,
  activeMatrix,
  dualHorizon,
  displayedPreNewsFlow,
  isPreReleaseUnrecorded,
  activeFrozenPreRelease,
  spikeTargetMap,
  hasConfluenceCandles,
  hasConfluenceLevels,
  amdPhase,
  amdGatekeeperStatus,
  amdIsManualOverride,
  amdHeadlineId,
  amdDetailId,
  amdNextSessionProjectionId,
  manualAmdOverride,
  sessionLabelForAmd,
  confluenceStatus,
  biasHistory,
  conciseExecutionPoints,
  conciseThesisPoints,
  pillarBadgeLabel,
  officialMacroDigest,
}) => {
  const { isEn, tr } = useLanguage();
  const [activeSubTab, setActiveSubTab] = useState<DeepDiveSubTab>('EXECUTION');

  const tabs: Array<{ id: DeepDiveSubTab; label: string; testId: string; meta?: string }> = [
    {
      id: 'EXECUTION',
      label: tr('Rencana Eksekusi', 'Execution Plan'),
      testId: 'macro-tab-execution-plan',
    },
    {
      id: 'THESIS',
      label: tr('Tesis & Leading', 'Thesis & Leading'),
      testId: 'macro-tab-thesis-pillars',
    },
    {
      id: 'SPIKE_MAP',
      label: tr('Peta Likuiditas', 'Spike Map'),
      testId: 'macro-manipulation-map-toggle',
      meta:
        hasConfluenceLevels && spikeTargetMap.hasValidData
          ? spikeTargetMap.spikeTracking.overallState === 'SWEPT'
            ? tr('Tersapu', 'Swept')
            : spikeTargetMap.spikeTracking.overallState === 'IN_ZONE'
            ? tr('Di POI', 'In POI')
            : undefined
          : undefined,
    },
    {
      id: 'HISTORY',
      label: tr('Riwayat Bias', 'Bias History'),
      testId: 'macro-bias-history-toggle',
      meta: biasHistory.length > 0 ? String(biasHistory.length) : undefined,
    },
  ];

  return (
    <section
      aria-label={tr('Bedah Analisa Makro', 'Macro Deep-Dive Analysis')}
      data-testid="macro-tactic-thesis-tab-card"
      className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] overflow-hidden"
    >
      {/* Header + Underline Tab Strip */}
      <div className="px-4 sm:px-5 pt-3.5 border-b border-[#E4E4E7] dark:border-[#20252D] flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label={tr('Sub-menu Bedah Analisa', 'Deep-Dive Submenu')}
          className="flex items-center gap-5 overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const isSelected = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.testId}
                onClick={() => setActiveSubTab(tab.id)}
                className={`pb-3 -mb-px border-b-2 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none ${
                  isSelected
                    ? 'border-[#0F172A] dark:border-white text-[#0F172A] dark:text-[#F2F4F7]'
                    : 'border-transparent text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.meta && (
                  <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                    · {tab.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <span className="pb-3 text-[11px] text-[#526071] dark:text-[#929BA9] whitespace-nowrap hidden sm:inline">
          {activeMatrix.evaluationMode === 'FOMC_MEETING'
            ? tr('Cakupan: 3 Pilar FOMC', 'Scope: Full 3 FOMC Pillars')
            : pillarBadgeLabel(primaryEv.pillar)}
        </span>
      </div>

      {/* Tab Body */}
      <div className="p-4 sm:p-5">
        {activeSubTab === 'EXECUTION' && (
          <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
            {conciseExecutionPoints.slice(0, 3).map((pt, idx) => (
              <div key={idx} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                <span className="text-xs font-semibold flex items-center gap-1.5 text-[#526071] dark:text-[#929BA9]">
                  {pt.tone === 'warning' && (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#D97706] dark:text-[#F59E0B]" />
                  )}
                  <span className={pt.tone === 'warning' ? 'text-[#B45309] dark:text-[#F59E0B]' : 'text-[#0F172A] dark:text-[#F2F4F7]'}>
                    {pt.title}
                  </span>
                </span>
                <p className="text-xs sm:text-[13px] text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                  {pt.body}
                </p>
              </div>
            ))}
          </div>
        )}

        {activeSubTab === 'THESIS' && (
          <div className="space-y-4">
            <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
              {conciseThesisPoints.slice(0, 3).map((pt, idx) => (
                <div key={idx} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                  <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                    {pt.title}
                  </span>
                  <p className="text-xs sm:text-[13px] text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                    {pt.body}
                  </p>
                </div>
              ))}
            </div>

            {displayedPreNewsFlow && (
              <div
                data-testid="macro-prenews-flow-panel"
                className="pt-4 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
                    {tr('Alur Pra-Rilis & Indikator Pendahulu', 'Pre-Release Flow & Leading Chain')}
                  </span>
                  {activeFrozenPreRelease && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono-numbers text-[#526071] dark:text-[#929BA9]">
                      <Lock className="w-3 h-3" />
                      {formatLiveUpdateClockWib(activeFrozenPreRelease.capturedAtIso)}
                    </span>
                  )}
                </div>

                {isPreReleaseUnrecorded ? (
                  <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                    {tr(
                      'Detail Alur Pra-Rilis tidak terekam karena aplikasi dibuka setelah waktu rilis lewat. Pilih news mendatang untuk pemantauan real-time.',
                      'Pre-News Flow details were not captured because the app opened after release time. Select an upcoming release for real-time tracking.'
                    )}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                    <div className="space-y-1">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {tr('Margin Konsensus', 'Consensus Margin')} · {displayedPreNewsFlow.consensusTightness}
                      </span>
                      <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn ? displayedPreNewsFlow.consensusNoteEn : displayedPreNewsFlow.consensusNoteId}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {tr('Rantai Indikator Pendahulu', 'Leading Indicator Chain')} ·{' '}
                        {displayedPreNewsFlow.leadingChain.direction}
                      </span>
                      <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn
                          ? displayedPreNewsFlow.leadingChain.summaryEn
                          : displayedPreNewsFlow.leadingChain.summaryId}
                      </p>
                    </div>

                    {displayedPreNewsFlow.marketSentiment && (
                      <div className="space-y-1">
                        <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                          {tr('Iklim Sentimen Pasar', 'Market Sentiment Regime')} ·{' '}
                          {isEn
                            ? displayedPreNewsFlow.marketSentiment.labelEn
                            : displayedPreNewsFlow.marketSentiment.labelId}
                        </span>
                        <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                          {displayedPreNewsFlow.riskRegime
                            ? isEn
                              ? displayedPreNewsFlow.riskRegime.regimeLabelEn
                              : displayedPreNewsFlow.riskRegime.regimeLabelId
                            : displayedPreNewsFlow.marketSentiment.regime}
                          {displayedPreNewsFlow.marketSentiment.stagflationDetected
                            ? tr(
                                ' · Sinyal Stagflasi terdeteksi (Inflasi tinggi + Ekonomi melambat → Dukungan struktural Emas).',
                                ' · Stagflation regime detected (Hot inflation + Cooling growth → Structural Gold support).'
                              )
                            : ''}
                        </p>
                      </div>
                    )}

                    {Array.isArray(displayedPreNewsFlow.previousRevisions) &&
                      displayedPreNewsFlow.previousRevisions.length > 0 && (
                        <div className="space-y-1">
                          <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                            {tr('Revisi Data Sebelumnya', 'Prior Data Revisions')}
                          </span>
                          <ul className="space-y-0.5 text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums">
                            {displayedPreNewsFlow.previousRevisions.slice(0, 3).map((rev, idx) => (
                              <li key={`${rev.title}-${idx}`}>
                                · {rev.title}: {rev.oldPrev} → {rev.newPrev}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                    {displayedPreNewsFlow.inflationForensics &&
                      (displayedPreNewsFlow.inflationForensics.summaryId ||
                        displayedPreNewsFlow.inflationForensics.summaryEn) && (
                        <div
                          data-testid="macro-inflation-forensics-block"
                          className="space-y-1 md:col-span-2"
                        >
                          <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                            {tr('Forensik Struktur Inflasi', 'Inflation Forensics')}
                          </span>
                          <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                            {isEn
                              ? displayedPreNewsFlow.inflationForensics.summaryEn
                              : displayedPreNewsFlow.inflationForensics.summaryId}
                          </p>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}

            {officialMacroDigest?.isAvailable && (
              <div
                data-testid="macro-official-fed-bls-block"
                className="pt-4 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
                    {tr('Rilis Resmi Fed & BLS (Primer)', 'Official Fed & BLS Releases (Primary)')}
                  </span>
                  {officialMacroDigest.fomcStatement && (
                    <span
                      className={`text-[11px] font-semibold font-mono-numbers tabular-nums ${
                        officialMacroDigest.fomcStatement.policyStance === 'HAWKISH'
                          ? 'text-[#E11D48] dark:text-[#E05260]'
                          : officialMacroDigest.fomcStatement.policyStance === 'DOVISH'
                          ? 'text-[#059669] dark:text-[#00A878]'
                          : 'text-[#0F172A] dark:text-[#F2F4F7]'
                      }`}
                    >
                      FOMC {officialMacroDigest.fomcStatement.policyStance}
                      {officialMacroDigest.fomcStatement.targetRangeText
                        ? ` · ${officialMacroDigest.fomcStatement.targetRangeText}`
                        : ''}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {officialMacroDigest.fomcStatement && (
                    <div className="space-y-1">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {tr('Pernyataan FOMC Resmi', 'Official FOMC Statement')}
                        {officialMacroDigest.fomcStatement.voteSummary
                          ? ` (${officialMacroDigest.fomcStatement.voteSummary})`
                          : ''}
                      </span>
                      <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn
                          ? officialMacroDigest.fomcStatement.summaryEn
                          : officialMacroDigest.fomcStatement.summaryId}
                      </p>
                    </div>
                  )}

                  {officialMacroDigest.blsLatestHighlights && (
                    <div className="space-y-1">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {tr('Indikator Resmi BLS (ECI & Produktivitas)', 'BLS Official Highlights (ECI & Productivity)')}
                        {officialMacroDigest.blsLatestHighlights.supplySideDisinflationActive
                          ? tr(' · Disinflasi Suplai', ' · Supply Disinflation')
                          : ''}
                      </span>
                      <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                        {isEn
                          ? officialMacroDigest.blsLatestHighlights.noteEn
                          : officialMacroDigest.blsLatestHighlights.noteId}
                      </p>
                      {(officialMacroDigest.blsLatestHighlights.eciText ||
                        officialMacroDigest.blsLatestHighlights.productivityText ||
                        officialMacroDigest.blsLatestHighlights.cpiText ||
                        officialMacroDigest.blsLatestHighlights.payrollsText) && (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] pt-0.5">
                          {officialMacroDigest.blsLatestHighlights.productivityText && (
                            <span>
                              Prod:{' '}
                              <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                                {officialMacroDigest.blsLatestHighlights.productivityText}
                              </strong>
                            </span>
                          )}
                          {officialMacroDigest.blsLatestHighlights.eciText && (
                            <span>
                              ECI:{' '}
                              <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                                {officialMacroDigest.blsLatestHighlights.eciText}
                              </strong>
                            </span>
                          )}
                          {officialMacroDigest.blsLatestHighlights.cpiText && (
                            <span>
                              CPI:{' '}
                              <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                                {officialMacroDigest.blsLatestHighlights.cpiText}
                              </strong>
                            </span>
                          )}
                          {officialMacroDigest.blsLatestHighlights.payrollsText && (
                            <span>
                              NFP:{' '}
                              <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                                {officialMacroDigest.blsLatestHighlights.payrollsText}
                              </strong>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {officialMacroDigest.fedSpeeches.length > 0 && (
                    <div className="space-y-1 md:col-span-2">
                      <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                        {tr('Pidato Resmi Federal Reserve Terbaru', 'Latest Official Federal Reserve Speeches')}
                      </span>
                      <ul className="space-y-1 text-[#526071] dark:text-[#929BA9]">
                        {officialMacroDigest.fedSpeeches.slice(0, 2).map((speech, idx) => (
                          <li key={`${speech.link || speech.title}-${idx}`} className="flex items-start justify-between gap-3">
                            <span className="min-w-0 truncate text-[#0F172A] dark:text-[#F2F4F7]">
                              · {speech.title}
                            </span>
                            {speech.pubDate && (
                              <span className="shrink-0 text-[11px] font-mono-numbers tabular-nums">
                                {formatTimestampWib(speech.pubDate, isEn ? 'en' : 'id')}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeSubTab === 'SPIKE_MAP' && (
          <div data-testid="macro-manipulation-map-box" className="space-y-4">
            {isPreReleaseUnrecorded ? (
              <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                {tr(
                  'Peta manipulasi sebelum rilis tidak terekam untuk event lampau ini. Pilih rilis mendatang untuk memantau zona sapuan BSL/SSL secara live.',
                  'Pre-release manipulation map was not recorded for this past event. Select an upcoming release for live BSL/SSL sweep zones.'
                )}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E4E4E7] dark:border-[#20252D]">
                  <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                    {tr('Jembatan Likuiditas Cycle & Confluence', 'Cycle & Confluence Liquidity Bridge')}
                  </span>
                  <span
                    data-testid="macro-spike-map-subheader"
                    className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]"
                  >
                    {hasConfluenceCandles && amdPhase
                      ? `${amdIsManualOverride ? 'Manual · ' : ''}${amdPhase} · ${amdGatekeeperStatus}`
                      : manualAmdOverride !== 'AUTO'
                      ? `Manual · ${manualAmdOverride}`
                      : tr('Menyinkronkan candle...', 'Syncing candles...')}{' '}
                    · TF 4H: {spikeTargetMap.macro4hPdZone}
                  </span>
                </div>

                {/* Trigger Reasons */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9] block">
                    {tr('Deteksi Pra-Rilis & Pemicu Spike', 'Pre-Release Detection & Spike Triggers')}
                  </span>
                  {(dualHorizon.spikeTriggerReasonsId?.length ?? 0) > 0 ? (
                    <ul className="space-y-1.5 text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed">
                      {(isEn ? dualHorizon.spikeTriggerReasonsEn : dualHorizon.spikeTriggerReasonsId)?.map(
                        (reason, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span
                              className="font-mono-numbers tabular-nums text-[11px] font-semibold text-[#526071] dark:text-[#929BA9] shrink-0 pt-0.5"
                              aria-hidden="true"
                            >
                              {idx + 1}.
                            </span>
                            <span className="flex-1 text-editorial-justify">{reason}</span>
                          </li>
                        )
                      )}
                    </ul>
                  ) : (
                    <p className="text-xs text-[#0F172A] dark:text-[#F2F4F7] leading-relaxed text-editorial-justify">
                      {isEn ? dualHorizon.movementSummaryEn : dualHorizon.movementSummaryId}
                    </p>
                  )}
                </div>

                {/* 2-Phase Manipulation Scenario */}
                <div
                  data-testid="macro-manipulation-two-phases"
                  className="pt-3 border-t border-[#E4E4E7] dark:border-[#20252D] grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed"
                >
                  <div className="rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] p-3 space-y-1">
                    <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                      {tr('Fase 1 (Menit 0–5 Rilis)', 'Phase 1 (Min 0–5 Release)')}
                    </span>
                    <p className="text-[#526071] dark:text-[#929BA9] text-editorial-justify">
                      {isEn ? dualHorizon.phase1Minute0to5En : dualHorizon.phase1Minute0to5Id}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] p-3 space-y-1">
                    <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7] block">
                      {tr('Fase 2 (Menit 15+ / Lanjutan)', 'Phase 2 (Min 15+ / Continuation)')}
                    </span>
                    <p className="text-[#526071] dark:text-[#929BA9] text-editorial-justify">
                      {isEn ? dualHorizon.phase2Minute15PlusEn : dualHorizon.phase2Minute15PlusId}
                    </p>
                  </div>
                  {dualHorizon.movementType === 'TWO_WAY_SWEEP_FIRST' &&
                    dualHorizon.sessionPrimaryBias !== 'MIXED' && (
                      <p className="md:col-span-2 text-xs font-medium text-[#B45309] dark:text-[#F59E0B] leading-relaxed text-editorial-justify">
                        {tr(
                          `Aturan Eksekusi: Potensi sapuan awal bukan sinyal entry lawan arah di detik ke-0 — tetap fokus cari ${dualHorizon.sessionPrimaryBias} searah Bias Utama.`,
                          `Execution Rule: An initial sweep is not a 0-second counter-trend entry signal — stay focused strictly on ${dualHorizon.sessionPrimaryBias} with Main Bias.`
                        )}
                      </p>
                    )}
                </div>

                {/* BSL/SSL/POI Grid */}
                {hasConfluenceLevels && spikeTargetMap.hasValidData && amdPhase ? (
                  <div
                    data-testid="macro-spike-levels-status-grid"
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E4E7] dark:divide-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] text-xs font-mono-numbers tabular-nums"
                  >
                    <div className="p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 text-[11px] font-sans text-[#526071] dark:text-[#929BA9]">
                        <span>BSL ({getSessionLabelId(spikeTargetMap.bslSourceSession)})</span>
                        <span className="font-semibold">
                          {spikeTargetMap.spikeTracking.bslState === 'SWEPT'
                            ? tr('Tersapu', 'Swept')
                            : spikeTargetMap.spikeTracking.bslState === 'IN_ZONE'
                            ? tr('Diuji', 'Testing')
                            : tr('Menunggu', 'Pending')}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                        ${spikeTargetMap.bslPrice.toFixed(2)}
                      </p>
                      <p className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                        +${spikeTargetMap.spikeTracking.bslDistanceUsd.toFixed(2)} ·{' '}
                        {spikeTargetMap.spikeTracking.bslCapRatioPct}% ATR
                      </p>
                    </div>

                    <div className="p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 text-[11px] font-sans text-[#526071] dark:text-[#929BA9]">
                        <span>SSL ({getSessionLabelId(spikeTargetMap.sslSourceSession)})</span>
                        <span className="font-semibold">
                          {spikeTargetMap.spikeTracking.sslState === 'SWEPT'
                            ? tr('Tersapu', 'Swept')
                            : spikeTargetMap.spikeTracking.sslState === 'IN_ZONE'
                            ? tr('Diuji', 'Testing')
                            : tr('Menunggu', 'Pending')}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                        ${spikeTargetMap.sslPrice.toFixed(2)}
                      </p>
                      <p className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                        -${spikeTargetMap.spikeTracking.sslDistanceUsd.toFixed(2)} ·{' '}
                        {spikeTargetMap.spikeTracking.sslCapRatioPct}% ATR
                      </p>
                    </div>

                    <div className="p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 text-[11px] font-sans text-[#526071] dark:text-[#929BA9]">
                        <span>{tr('POI 1 (FVG/OTE)', 'Layer 1 POI')}</span>
                        <span className="font-semibold">
                          {spikeTargetMap.spikeTracking.layer1State === 'SWEPT'
                            ? tr('Termitigasi', 'Mitigated')
                            : spikeTargetMap.spikeTracking.layer1State === 'IN_ZONE'
                            ? tr('Di Zona', 'In Zone')
                            : tr('Menunggu', 'Pending')}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                        ${spikeTargetMap.layer1FvgOte.low.toFixed(2)}–$
                        {spikeTargetMap.layer1FvgOte.high.toFixed(2)}
                      </p>
                      <p className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                        Δ ${spikeTargetMap.spikeTracking.layer1DistanceUsd.toFixed(2)}
                      </p>
                    </div>

                    <div className="p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 text-[11px] font-sans text-[#526071] dark:text-[#929BA9]">
                        <span>{tr('POI 2 (Extreme OB)', 'Layer 2 POI')}</span>
                        <span className="font-semibold">
                          {spikeTargetMap.spikeTracking.layer2State === 'SWEPT'
                            ? tr('Termitigasi', 'Mitigated')
                            : spikeTargetMap.spikeTracking.layer2State === 'IN_ZONE'
                            ? tr('Di Zona', 'In Zone')
                            : tr('Cadangan', 'Standby')}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#0F172A] dark:text-[#F2F4F7]">
                        ${spikeTargetMap.layer2ExtremeOb.low.toFixed(2)}–$
                        {spikeTargetMap.layer2ExtremeOb.high.toFixed(2)}
                      </p>
                      <p className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                        Δ ${spikeTargetMap.spikeTracking.layer2DistanceUsd.toFixed(2)}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2 px-3 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#526071] dark:text-[#929BA9]">
                    <span>
                      {confluenceStatus.isLoading || confluenceStatus.isRefreshing
                        ? tr(
                            'Menarik level BSL/SSL & POI OB/OTE XAU/USD...',
                            'Fetching XAU/USD BSL/SSL & OB/OTE levels...'
                          )
                        : confluenceStatus.twelveDataError ||
                          tr(
                            'Level BSL/SSL belum tersedia karena data candle XAU/USD belum termuat.',
                            'BSL/SSL levels unavailable until XAU/USD candles load.'
                          )}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={confluenceStatus.onRefresh}
                        disabled={confluenceStatus.isRefreshing}
                        className="h-8 px-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {tr('Sync Candle', 'Sync Candles')}
                      </button>
                      {!hasConfluenceCandles && (
                        <button
                          type="button"
                          onClick={confluenceStatus.onLoadSampleOrCache}
                          className="h-8 px-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs font-medium text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] transition-colors cursor-pointer"
                        >
                          {tr('Muat Cache', 'Load Cache')}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* AMD Context & Integration Audit */}
                <div className="pt-3 border-t border-[#E4E4E7] dark:border-[#20252D] space-y-2 text-xs">
                  {hasConfluenceCandles && amdHeadlineId ? (
                    <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                      <strong className="text-[#0F172A] dark:text-[#F2F4F7] font-semibold">
                        {sessionLabelForAmd ? `${sessionLabelForAmd} · ` : ''}
                        {amdHeadlineId}
                      </strong>{' '}
                      — {amdDetailId} {amdNextSessionProjectionId}
                    </p>
                  ) : null}

                  {hasConfluenceLevels && spikeTargetMap.hasValidData && (
                    <div
                      data-testid="macro-spike-integration-audit"
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]"
                    >
                      <span>
                        Spot{' '}
                        <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                          ${spikeTargetMap.spotPrice.toFixed(2)}
                        </strong>
                      </span>
                      <span>
                        ATR(14) 1H{' '}
                        <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                          ${spikeTargetMap.atr14_1h.toFixed(2)}
                        </strong>
                      </span>
                      <span>
                        Cap 1.8x{' '}
                        <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                          ±${spikeTargetMap.maxSweepDistance.toFixed(2)}
                        </strong>
                      </span>
                      <span>
                        Priced-In 6H{' '}
                        <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                          {dualHorizon.move6hUsd >= 0 ? '+' : ''}${dualHorizon.move6hUsd.toFixed(2)}
                        </strong>
                      </span>
                      <span>
                        Candle 4H({spikeTargetMap.integrationAudit.candleCount4h}) · 1H(
                        {spikeTargetMap.integrationAudit.candleCount1h}) · 15M(
                        {spikeTargetMap.integrationAudit.candleCount15m})
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeSubTab === 'HISTORY' && (
          <div data-testid="macro-bias-history-panel" className="space-y-3">
            {biasHistory.length >= 2 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526071] dark:text-[#929BA9]">
                  <span>{tr('Tren Pergeseran Probabilitas', 'Probability Shift Trajectory')}</span>
                  <span className="font-mono-numbers tabular-nums">
                    {biasHistory[0].dominantBias} (
                    {Math.max(
                      biasHistory[0].buyProbability,
                      biasHistory[0].sellProbability,
                      biasHistory[0].mixedProbability
                    )}
                    %) →{' '}
                    <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                      {biasHistory[biasHistory.length - 1].dominantBias} (
                      {Math.max(
                        biasHistory[biasHistory.length - 1].buyProbability,
                        biasHistory[biasHistory.length - 1].sellProbability,
                        biasHistory[biasHistory.length - 1].mixedProbability
                      )}
                      %)
                    </strong>
                  </span>
                </div>

                <div className="w-full h-14">
                  <svg
                    viewBox="0 0 320 56"
                    preserveAspectRatio="none"
                    className="w-full h-full overflow-visible"
                    aria-label={tr('Grafik riwayat pergeseran bias', 'Bias shift history chart')}
                  >
                    <line
                      x1="0"
                      y1="28"
                      x2="320"
                      y2="28"
                      stroke="currentColor"
                      className="text-[#E4E4E7] dark:text-[#20252D]"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    {(['buyProbability', 'sellProbability', 'mixedProbability'] as const).map((key) => {
                      const strokeClass =
                        key === 'buyProbability'
                          ? 'text-[#059669] dark:text-[#00A878]'
                          : key === 'sellProbability'
                          ? 'text-[#E11D48] dark:text-[#E05260]'
                          : 'text-[#526071] dark:text-[#929BA9]';
                      const pts = biasHistory
                        .map((pt, idx) => {
                          const x = biasHistory.length === 1 ? 160 : (idx / (biasHistory.length - 1)) * 320;
                          const y = 52 - (Math.max(0, Math.min(100, pt[key])) / 100) * 48;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <polyline
                          key={key}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          className={strokeClass}
                          points={pts}
                        />
                      );
                    })}
                  </svg>
                </div>

                <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D] border-t border-[#E4E4E7] dark:border-[#20252D]">
                  {[...biasHistory]
                    .reverse()
                    .slice(0, 6)
                    .map((pt, idx) => (
                      <div
                        key={`${pt.analyzedAt}-${idx}`}
                        className="py-2 flex items-center justify-between gap-3 text-xs font-mono-numbers tabular-nums"
                      >
                        <div className="min-w-0 truncate text-[#526071] dark:text-[#929BA9]">
                          <span>{formatTimestampWib(pt.analyzedAt, isEn ? 'en' : 'id')}</span>
                          <span aria-hidden="true"> · </span>
                          <span className="font-sans font-medium text-[#0F172A] dark:text-[#F2F4F7]">
                            {pt.isPostNews ? 'Post-News' : 'Pre-News'}
                          </span>
                        </div>
                        <div className="shrink-0 flex items-center gap-2.5">
                          <span
                            className={`font-bold ${
                              pt.dominantBias === 'BUY'
                                ? 'text-[#059669] dark:text-[#00A878]'
                                : pt.dominantBias === 'SELL'
                                ? 'text-[#E11D48] dark:text-[#E05260]'
                                : 'text-[#0F172A] dark:text-[#F2F4F7]'
                            }`}
                          >
                            {pt.dominantBias}
                          </span>
                          <span className="text-[#526071] dark:text-[#929BA9]">
                            {pt.buyProbability}% / {pt.mixedProbability}% / {pt.sellProbability}%
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
                {biasHistory.length === 1
                  ? tr(
                      'Titik histori bias pertama sudah tercatat. Grafik tren pergeseran probabilitas akan muncul otomatis setelah pembaruan snapshot berikutnya.',
                      'First bias snapshot recorded. The probability shift trajectory will appear after the next refresh.'
                    )
                  : tr(
                      'Belum ada riwayat pergeseran bias tersimpan untuk rilis ini.',
                      'No bias shift history recorded yet for this release.'
                    )}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
