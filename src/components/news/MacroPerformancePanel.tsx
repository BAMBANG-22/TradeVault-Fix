import React, { useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import { useLanguage } from '../../utils/language';
import {
  formatTimestampWib,
  type MacroBiasDirection,
  type TradeNewsPerformanceSummary,
} from '../../utils/macroNewsEngine';

interface MacroPerformancePanelProps {
  summary: TradeNewsPerformanceSummary;
  highImpactOnly: boolean;
  onHighImpactOnlyChange: (value: boolean) => void;
  selectableEventIds?: Set<string>;
  activeClusterKey?: string;
  onSelectEventGroup: (groupId: string) => void;
}

const biasColorClass = (bias: MacroBiasDirection): string => {
  if (bias === 'BUY') return 'text-[#059669] dark:text-[#00A878]';
  if (bias === 'SELL') return 'text-[#E11D48] dark:text-[#E05260]';
  return 'text-[#526071] dark:text-[#929BA9]';
};

export const MacroPerformancePanel: React.FC<MacroPerformancePanelProps> = ({
  summary,
  highImpactOnly,
  onHighImpactOnlyChange,
  selectableEventIds,
  activeClusterKey,
  onSelectEventGroup,
}) => {
  const { isEn, tr } = useLanguage();
  const [showAllRows, setShowAllRows] = useState(false);
  const [expandedClusterKey, setExpandedClusterKey] = useState<string | null>(null);

  const visibleItems = showAllRows ? summary.items : summary.items.slice(0, 8);
  const accuracyPct = summary.accuracyPercent;
  const wrongPct =
    summary.directionalTotal > 0 && accuracyPct !== null
      ? Math.round((100 - accuracyPct) * 10) / 10
      : null;

  const accuracyColorClass =
    accuracyPct === null
      ? 'text-[#0F172A] dark:text-[#F2F4F7]'
      : accuracyPct >= 55
      ? 'text-[#059669] dark:text-[#00A878]'
      : accuracyPct < 45
      ? 'text-[#E11D48] dark:text-[#E05260]'
      : 'text-[#0F172A] dark:text-[#F2F4F7]';

  return (
    <section
      aria-label={tr('Kinerja Akurasi Trade News', 'Trade News Accuracy Performance')}
      data-testid="macro-performance-scorecard-card"
      className="rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] p-5 sm:p-6 space-y-5"
    >
      {/* Header Row: Title + Tier Scope Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#526071] dark:text-[#929BA9]">
            {tr('KINERJA AKURASI PRA-RILIS VS ACTUAL', 'PRE-RELEASE VS ACTUAL ACCURACY')}
          </h2>
          <p className="text-xs text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
            {tr(
              'Perbandingan langsung bias Pra-Rilis terhadap hasil Actual pada data rilis sebelumnya.',
              'Direct comparison of Pre-Release bias against Actual outcomes across prior releases.'
            )}
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#0B0E13] border border-[#E4E4E7] dark:border-[#20252D] shrink-0">
          <button
            type="button"
            data-testid="macro-perf-filter-all"
            onClick={() => onHighImpactOnlyChange(false)}
            className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              !highImpactOnly
                ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
            }`}
          >
            {tr('Semua Tier', 'All Tiers')}
          </button>
          <button
            type="button"
            data-testid="macro-perf-filter-high"
            onClick={() => onHighImpactOnlyChange(true)}
            className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              highImpactOnly
                ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
            }`}
          >
            {tr('High Impact', 'High Impact')}
          </button>
        </div>
      </div>

      {/* KPI Matrix Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#E4E4E7] dark:bg-[#20252D] border border-[#E4E4E7] dark:border-[#20252D] rounded-lg overflow-hidden">
        {/* KPI 1: Win-Rate Accuracy */}
        <div className="p-3.5 sm:p-4 bg-[#FAFAFA] dark:bg-[#0B0E13] flex flex-col justify-between gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            {tr('Akurasi Arah (Win-Rate)', 'Directional Win-Rate')}
          </span>
          <div className="space-y-1.5">
            <span
              data-testid="macro-perf-winrate-value"
              className={`text-2xl sm:text-3xl font-bold font-mono-numbers tabular-nums tracking-tight block ${accuracyColorClass}`}
            >
              {accuracyPct !== null ? `${accuracyPct.toFixed(1)}%` : '—'}
            </span>
            {summary.directionalTotal > 0 && accuracyPct !== null && (
              <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-[#E4E4E7] dark:bg-[#161A22]">
                <div
                  style={{ width: `${accuracyPct}%` }}
                  className="bg-[#059669] dark:bg-[#00A878]"
                />
                <div
                  style={{ width: `${Math.max(0, 100 - accuracyPct)}%` }}
                  className="bg-[#E11D48] dark:bg-[#E05260]"
                />
              </div>
            )}
          </div>
          <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
            {summary.directionalTotal}{' '}
            {tr('sesi terarah (BUY/SELL)', 'directional calls')}
          </span>
        </div>

        {/* KPI 2: Correct Calls */}
        <div className="p-3.5 sm:p-4 bg-[#FAFAFA] dark:bg-[#0B0E13] flex flex-col justify-between gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            {tr('Keputusan Benar', 'Correct Calls')}
          </span>
          <div className="flex items-baseline gap-2 font-mono-numbers tabular-nums">
            <span
              data-testid="macro-perf-correct-count"
              className="text-2xl sm:text-3xl font-bold text-[#059669] dark:text-[#00A878]"
            >
              {summary.correctCount}
            </span>
            {accuracyPct !== null && (
              <span className="text-xs font-semibold text-[#526071] dark:text-[#929BA9]">
                ({accuracyPct.toFixed(1)}%)
              </span>
            )}
          </div>
          <span className="text-[11px] text-[#526071] dark:text-[#929BA9]">
            {tr('Pra-Rilis searah hasil Actual', 'Pre-Release matched Actual')}
          </span>
        </div>

        {/* KPI 3: Wrong Calls */}
        <div className="p-3.5 sm:p-4 bg-[#FAFAFA] dark:bg-[#0B0E13] flex flex-col justify-between gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            {tr('Keputusan Salah', 'Missed Calls')}
          </span>
          <div className="flex items-baseline gap-2 font-mono-numbers tabular-nums">
            <span
              data-testid="macro-perf-wrong-count"
              className="text-2xl sm:text-3xl font-bold text-[#E11D48] dark:text-[#E05260]"
            >
              {summary.wrongCount}
            </span>
            {wrongPct !== null && (
              <span className="text-xs font-semibold text-[#526071] dark:text-[#929BA9]">
                ({wrongPct.toFixed(1)}%)
              </span>
            )}
          </div>
          <span className="text-[11px] text-[#526071] dark:text-[#929BA9]">
            {tr('Kejutan Actual berbalik arah', 'Actual surprise reversed')}
          </span>
        </div>

        {/* KPI 4: Neutral & Dataset Coverage */}
        <div className="p-3.5 sm:p-4 bg-[#FAFAFA] dark:bg-[#0B0E13] flex flex-col justify-between gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            {tr('Netral & Cakupan', 'Neutral & Scope')}
          </span>
          <div className="flex items-baseline gap-2 font-mono-numbers tabular-nums">
            <span className="text-2xl sm:text-3xl font-bold text-[#0F172A] dark:text-[#F2F4F7]">
              {summary.totalSessions}
            </span>
            <span className="text-xs font-medium text-[#526071] dark:text-[#929BA9]">
              {tr('sesi', 'sessions')}
            </span>
          </div>
          <span className="text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] truncate">
            {summary.neutralCount} {tr('netral', 'neutral')} · {summary.capturedLockCount}{' '}
            {tr('terkunci', 'locked')}
          </span>
        </div>
      </div>

      {/* Comparison Table */}
      {summary.items.length === 0 ? (
        <div className="py-6 text-center border-t border-[#E4E4E7] dark:border-[#20252D]">
          <p className="text-xs text-[#526071] dark:text-[#929BA9]">
            {tr(
              'Belum ada riwayat rilis dengan angka Actual & Forecast/Previous yang lengkap untuk dievaluasi.',
              'No prior releases with verified Actual and Forecast/Previous baseline available yet.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="border-t border-[#E4E4E7] dark:border-[#20252D]">
            {/* Desktop Table Column Header */}
            <div className="hidden md:grid md:grid-cols-12 md:gap-x-3 py-2 px-1 border-b border-[#E4E4E7] dark:border-[#20252D] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
              <div className="md:col-span-2">{tr('Waktu & Acuan', 'Time & Source')}</div>
              <div className="md:col-span-5">{tr('Rilis Berita & Data', 'Release & Figures')}</div>
              <div className="md:col-span-2 text-right">{tr('Pra-Rilis', 'Pre-Release')}</div>
              <div className="md:col-span-2 text-right">{tr('Actual', 'Actual')}</div>
              <div className="md:col-span-1 text-right">{tr('Hasil', 'Result')}</div>
            </div>

            <div
              data-testid="macro-perf-comparison-list"
              className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]"
            >
              {visibleItems.map((item) => {
                const isSelected = activeClusterKey === item.clusterKey;
                const isExpanded = expandedClusterKey === item.clusterKey;
                const canInspectTop = Boolean(
                  selectableEventIds && selectableEventIds.has(item.primaryEventId)
                );

                const outcomeLabel =
                  item.outcome === 'CORRECT'
                    ? tr('Benar', 'Hit')
                    : item.outcome === 'WRONG'
                    ? tr('Salah', 'Miss')
                    : tr('Netral', 'Neutral');

                const outcomeClass =
                  item.outcome === 'CORRECT'
                    ? 'text-[#059669] dark:text-[#00A878]'
                    : item.outcome === 'WRONG'
                    ? 'text-[#E11D48] dark:text-[#E05260]'
                    : 'text-[#526071] dark:text-[#929BA9]';

                return (
                  <div
                    key={item.clusterKey}
                    className={isSelected ? 'bg-[#FAFAFA] dark:bg-[#0B0E13]' : undefined}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedClusterKey((prev) =>
                          prev === item.clusterKey ? null : item.clusterKey
                        )
                      }
                      className="w-full text-left py-3 px-1.5 grid grid-cols-1 md:grid-cols-12 md:gap-x-3 gap-y-2 items-center hover:bg-[#FAFAFA] dark:hover:bg-[#161A22]/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
                    >
                      {/* Col 1: Timestamp + Pre Source */}
                      <div className="md:col-span-2 min-w-0 space-y-0.5">
                        <span className="text-xs font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7] block">
                          {formatTimestampWib(item.releaseDateIso, isEn ? 'en' : 'id')}
                        </span>
                        <span className="text-[11px] text-[#526071] dark:text-[#929BA9] block truncate">
                          {item.preSource === 'CAPTURED_LOCK'
                            ? tr('Terkunci Pra-Rilis', 'Locked Pre-Release')
                            : tr('Konsensus Fcst/Prev', 'Fcst vs Prev')}
                        </span>
                      </div>

                      {/* Col 2: Event Titles + Prev/Fcst/Actual metrics */}
                      <div className="md:col-span-5 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {item.titles.map((t, idx) => (
                            <React.Fragment key={`${t}-${idx}`}>
                              <span>{t}</span>
                              {idx < item.titles.length - 1 && (
                                <span
                                  aria-hidden="true"
                                  className="text-[#D4D4D8] dark:text-[#3A4250]"
                                >
                                  |
                                </span>
                              )}
                            </React.Fragment>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                          {item.summaryMetrics.slice(0, 3).map((m, idx) => (
                            <span key={`${m.title}-${idx}`} className="truncate max-w-full">
                              {item.summaryMetrics.length > 1 ? `${m.title.split(' ')[0]}: ` : ''}
                              Prev {m.previous} · Fcst {m.forecast} · Act{' '}
                              <strong className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                                {m.actual}
                              </strong>
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Mobile compact Pre vs Actual + Result bar */}
                      <div className="flex items-center justify-between gap-3 md:hidden pt-1 border-t border-[#E4E4E7]/60 dark:border-[#20252D]/60 text-xs font-mono-numbers tabular-nums">
                        <span>
                          <span className="font-sans text-[#526071] dark:text-[#929BA9]">
                            {tr('Pra:', 'Pre:')}{' '}
                          </span>
                          <strong className={`font-bold ${biasColorClass(item.preBias)}`}>
                            {item.preBias}
                            {item.preProbability !== null ? ` ${item.preProbability}%` : ''}
                          </strong>
                        </span>
                        <span>
                          <span className="font-sans text-[#526071] dark:text-[#929BA9]">
                            {tr('Act:', 'Act:')}{' '}
                          </span>
                          <strong className={`font-bold ${biasColorClass(item.actualBias)}`}>
                            {item.actualBias}
                          </strong>
                        </span>
                        <span className={`inline-flex items-center gap-1 font-sans font-bold ${outcomeClass}`}>
                          {item.outcome === 'CORRECT' && <Check className="w-3.5 h-3.5 stroke-[2.2]" />}
                          {item.outcome === 'WRONG' && <X className="w-3.5 h-3.5 stroke-[2.2]" />}
                          {outcomeLabel}
                        </span>
                      </div>

                      {/* Col 3 (Desktop): Pre-Release Bias */}
                      <div className="hidden md:block md:col-span-2 text-right font-mono-numbers tabular-nums">
                        <span className={`text-xs font-bold ${biasColorClass(item.preBias)}`}>
                          {item.preBias}
                        </span>
                        {item.preProbability !== null && (
                          <span className="text-[11px] text-[#526071] dark:text-[#929BA9] ml-1">
                            {item.preProbability}%
                          </span>
                        )}
                      </div>

                      {/* Col 4 (Desktop): Actual Bias */}
                      <div className="hidden md:block md:col-span-2 text-right font-mono-numbers tabular-nums">
                        <span className={`text-xs font-bold ${biasColorClass(item.actualBias)}`}>
                          {item.actualBias}
                        </span>
                      </div>

                      {/* Col 5 (Desktop): Outcome */}
                      <div className="hidden md:flex md:col-span-1 items-center justify-end gap-1 text-xs font-bold">
                        {item.outcome === 'CORRECT' && (
                          <Check className={`w-3.5 h-3.5 stroke-[2.2] shrink-0 ${outcomeClass}`} />
                        )}
                        {item.outcome === 'WRONG' && (
                          <X className={`w-3.5 h-3.5 stroke-[2.2] shrink-0 ${outcomeClass}`} />
                        )}
                        <span className={outcomeClass}>{outcomeLabel}</span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-2 pb-3 pt-1 space-y-2 border-t border-dashed border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA]/70 dark:bg-[#0B0E13]/70">
                        <div className="divide-y divide-[#E4E4E7]/70 dark:divide-[#20252D]">
                          {item.summaryMetrics.map((m, idx) => (
                            <div
                              key={`${m.title}-detail-${idx}`}
                              className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-numbers tabular-nums"
                            >
                              <span className="font-sans font-medium text-[#0F172A] dark:text-[#F2F4F7]">
                                {m.title}{' '}
                                <span className="text-[11px] text-[#526071] dark:text-[#929BA9]">
                                  ({m.impact})
                                </span>
                              </span>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#526071] dark:text-[#929BA9]">
                                <span>Prev {m.previous}</span>
                                <span>Fcst {m.forecast}</span>
                                <span>
                                  Act{' '}
                                  <strong className="text-[#0F172A] dark:text-[#F2F4F7]">
                                    {m.actual}
                                  </strong>
                                </span>
                                <span>
                                  {tr('Pra:', 'Pre:')}{' '}
                                  <strong className={biasColorClass(m.preBias)}>{m.preBias}</strong>
                                </span>
                                <span>
                                  {tr('Act:', 'Act:')}{' '}
                                  <strong className={biasColorClass(m.actualBias)}>
                                    {m.actualBias}
                                  </strong>
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {canInspectTop && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => onSelectEventGroup(item.primaryEventId)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:underline cursor-pointer"
                            >
                              <span>
                                {tr('Buka di Evaluasi Post-News Atas', 'Open in Post-News Inspector')}
                              </span>
                              <ArrowUpRight className="w-3 h-3 stroke-[2]" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#526071] dark:text-[#929BA9]">
            <p className="text-editorial-justify leading-relaxed flex-1 min-w-[240px]">
              {tr(
                'Win-rate dihitung dari rilis berarah tegas (BUY vs SELL); rilis Netral/Inline ditampilkan terpisah. Klik baris untuk rincian per indikator.',
                'Win-rate measures directional calls (BUY vs SELL); Neutral/Inline prints are tracked separately. Tap a row for indicator breakdown.'
              )}
            </p>

            {summary.items.length > 8 && (
              <button
                type="button"
                data-testid="macro-perf-toggle-all"
                onClick={() => setShowAllRows((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>
                  {showAllRows
                    ? tr('Ringkas (8)', 'Show Less (8)')
                    : tr(`Lihat Semua (${summary.items.length})`, `Show All (${summary.items.length})`)}
                </span>
                {showAllRows ? (
                  <ChevronUp className="w-3.5 h-3.5 stroke-[2]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 stroke-[2]" />
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
