import React from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Search } from 'lucide-react';
import {
  MacroCalendarEvent,
  MacroEventGroup,
  evaluateSingleEventForGold,
  formatTimestampWib,
  isPrimaryHighImpactEvent,
} from '../../utils/macroNewsEngine';
import { useLanguage } from '../../utils/language';

const COMPACT_QUICK_KEYWORDS = ['ALL', 'CPI', 'PPI', 'NFP', 'FOMC', 'PMI', 'CLAIMS'] as const;

interface InstitutionalEventRowProps {
  ev: MacroCalendarEvent;
  rowKey: string;
  isPrimaryItem: boolean;
  isActiveTarget: boolean;
  isPastItem: boolean;
  hasActualItem: boolean;
  isExpanded: boolean;
  showOfflineTag?: boolean;
  onToggleExpand: () => void;
  onSelectTarget: () => void;
  pillarBadgeLabel: (pillar: string) => string;
}

const InstitutionalEventRow: React.FC<InstitutionalEventRowProps> = ({
  ev,
  rowKey,
  isPrimaryItem,
  isActiveTarget,
  isPastItem,
  hasActualItem,
  isExpanded,
  showOfflineTag = false,
  onToggleExpand,
  onSelectTarget,
  pillarBadgeLabel,
}) => {
  const { isEn, tr } = useLanguage();

  const actualColorClass = !hasActualItem
    ? 'text-[#0F172A] dark:text-[#F2F4F7]'
    : ev.eventBiasForGold === 'BUY'
    ? 'text-[#059669] dark:text-[#00A878]'
    : ev.eventBiasForGold === 'SELL'
    ? 'text-[#E11D48] dark:text-[#E05260]'
    : 'text-[#0F172A] dark:text-[#F2F4F7]';

  const impactLabelColor =
    ev.eventBiasForGold === 'BUY'
      ? 'text-[#059669] dark:text-[#00A878]'
      : ev.eventBiasForGold === 'SELL'
      ? 'text-[#E11D48] dark:text-[#E05260]'
      : 'text-[#526071] dark:text-[#929BA9]';

  const shortBiasLabel = !hasActualItem
    ? ev.eventBiasForGold === 'BUY'
      ? tr('Pro BUY', 'Pre BUY')
      : ev.eventBiasForGold === 'SELL'
      ? tr('Pro SELL', 'Pre SELL')
      : tr('Netral', 'Neutral')
    : ev.eventBiasForGold === 'BUY'
    ? tr('BUY XAU', 'BUY XAU')
    : ev.eventBiasForGold === 'SELL'
    ? tr('SELL XAU', 'SELL XAU')
    : tr('Netral', 'Neutral');

  const preNewsEval =
    hasActualItem && ev.forecastNum !== null && ev.previousNum !== null
      ? evaluateSingleEventForGold(ev.title, null, ev.forecastNum, ev.previousNum)
      : null;
  const isFlipped = Boolean(
    preNewsEval &&
      preNewsEval.bias !== 'MIXED' &&
      ev.eventBiasForGold !== 'MIXED' &&
      preNewsEval.bias !== ev.eventBiasForGold
  );

  return (
    <div key={rowKey} className="transition-colors hover:bg-[#FAFAFA] dark:hover:bg-[#131720]/70">
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
        className="w-full py-3 px-1 text-left grid grid-cols-1 lg:grid-cols-12 gap-y-2 lg:gap-x-4 items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35 rounded-md"
      >
        {/* Schedule & Pillar (3 cols) */}
        <div className="lg:col-span-3 min-w-0">
          <p className="text-xs font-mono-numbers tabular-nums text-[#0F172A] dark:text-[#F2F4F7] truncate">
            {formatTimestampWib(ev.date, isEn ? 'en' : 'id')}
          </p>
          <p className="text-[11px] text-[#526071] dark:text-[#929BA9] truncate">
            {pillarBadgeLabel(ev.pillar)} · {ev.impact}
            {isActiveTarget ? ` · ${tr('Target Aktif', 'Active Target')}` : ''}
            {showOfflineTag && (ev.isOfflineArchived || ev.actualSource === 'OFFLINE_ARCHIVE') && hasActualItem
              ? ` · ${tr('Arsip', 'Archived')}`
              : ''}
          </p>
        </div>

        {/* Title (4 cols) */}
        <div className="lg:col-span-4 min-w-0 flex items-center justify-between gap-2 lg:block">
          <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F2F4F7] truncate">
            {ev.title}
          </p>
          <span className={`lg:hidden text-xs font-semibold shrink-0 ${impactLabelColor}`}>
            {shortBiasLabel}
          </span>
        </div>

        {/* Prev / Fcst / Actual (3 cols) */}
        <div className="lg:col-span-3 grid grid-cols-3 gap-2 font-mono-numbers tabular-nums text-xs lg:text-right">
          <div>
            <span className="lg:hidden text-[10px] font-sans text-[#526071] dark:text-[#929BA9] block">
              Prev
            </span>
            <span className="text-[#526071] dark:text-[#929BA9]">{ev.previous || '—'}</span>
          </div>
          <div>
            <span className="lg:hidden text-[10px] font-sans text-[#526071] dark:text-[#929BA9] block">
              Fcst
            </span>
            <span className="font-medium text-[#0F172A] dark:text-[#F2F4F7]">
              {ev.forecast || '—'}
            </span>
          </div>
          <div>
            <span className="lg:hidden text-[10px] font-sans text-[#526071] dark:text-[#929BA9] block">
              Actual
            </span>
            <span
              data-testid={`calendar-actual-${ev.id}`}
              className={`font-bold ${actualColorClass}`}
            >
              {hasActualItem ? ev.actual : isPastItem ? tr('Sync', 'Sync') : '—'}
            </span>
          </div>
        </div>

        {/* Bias & Expand Indicator (2 cols) */}
        <div className="hidden lg:flex lg:col-span-2 items-center justify-end gap-2">
          <span className={`text-xs font-semibold whitespace-nowrap ${impactLabelColor}`}>
            {shortBiasLabel}
          </span>
          {isExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] shrink-0" />
          )}
        </div>
      </button>

      {isExpanded && (
        <div className="pb-3.5 px-2 pt-1 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs border-t border-dashed border-[#E4E4E7] dark:border-[#20252D]">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#526071] dark:text-[#929BA9]">
              <span className={`font-semibold ${impactLabelColor}`}>
                {hasActualItem
                  ? ev.eventBiasForGold === 'SELL'
                    ? tr('SELL XAU/USD · Menguatkan USD', 'SELL XAU/USD · USD Positive')
                    : ev.eventBiasForGold === 'BUY'
                    ? tr('BUY XAU/USD · Melemahkan USD', 'BUY XAU/USD · USD Negative')
                    : tr('Netral terhadap XAU/USD', 'Neutral for XAU/USD')
                  : ev.eventBiasForGold === 'SELL'
                  ? tr('Bias Data (Fcst vs Prev): Pro SELL XAU/USD', 'Data Bias (Fcst vs Prev): Pre SELL XAU/USD')
                  : ev.eventBiasForGold === 'BUY'
                  ? tr('Bias Data (Fcst vs Prev): Pro BUY XAU/USD', 'Data Bias (Fcst vs Prev): Pre BUY XAU/USD')
                  : tr('Bias Data (Fcst vs Prev): Netral', 'Data Bias (Fcst vs Prev): Neutral')}
              </span>
              {preNewsEval && (
                <span className="font-mono-numbers tabular-nums">
                  · Pre {preNewsEval.bias} → Post {ev.eventBiasForGold}
                </span>
              )}
              {isFlipped && (
                <span className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                  · {tr('Surprise Reversal', 'Surprise Reversal')}
                </span>
              )}
              {ev.previousRevisedFrom && (
                <span className="font-mono-numbers tabular-nums">
                  · {tr(`Rev. dari ${ev.previousRevisedFrom}`, `Rev. from ${ev.previousRevisedFrom}`)}
                </span>
              )}
            </div>
            <p className="text-[#526071] dark:text-[#929BA9] leading-relaxed text-editorial-justify">
              {isEn ? ev.biasReasonEn : ev.biasReasonId}
            </p>
          </div>

          {isPrimaryItem && !isActiveTarget && (
            <button
              type="button"
              onClick={onSelectTarget}
              className="h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              {tr('Jadikan Target Analisis', 'Set as Analysis Target')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface PreNewsCalendarSectionProps {
  events: MacroCalendarEvent[];
  timelineClusters: MacroEventGroup[];
  clusterEvents: MacroCalendarEvent[];
  nowMs: number;
  calendarViewMode: 'LIST' | 'TIMELINE';
  onCalendarViewModeChange: (mode: 'LIST' | 'TIMELINE') => void;
  showFullCalendar: boolean;
  onShowFullCalendarChange: (showAll: boolean) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  expandedIds: Record<string, boolean>;
  onToggleExpand: (evId: string) => void;
  onSelectEventGroup: (groupId: string) => void;
  onSwitchToPostNews: () => void;
  pillarBadgeLabel: (pillar: string) => string;
}

export const PreNewsCalendarSection: React.FC<PreNewsCalendarSectionProps> = ({
  events,
  timelineClusters,
  clusterEvents,
  nowMs,
  calendarViewMode,
  onCalendarViewModeChange,
  showFullCalendar,
  onShowFullCalendarChange,
  searchQuery,
  onSearchQueryChange,
  expandedIds,
  onToggleExpand,
  onSelectEventGroup,
  onSwitchToPostNews,
  pillarBadgeLabel,
}) => {
  const { isEn, tr } = useLanguage();

  return (
    <section
      aria-label={tr('Kalender Pra-News USD', 'USD Pre-News Calendar')}
      data-testid="macro-calendar-section"
      className="space-y-4"
    >
      {/* Header & Clean Segmented Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7]">
            {tr('Kalender Rilis Mendatang (USD)', 'Upcoming USD Release Calendar')}
          </h2>
          <p className="text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums">
            {events.length}{' '}
            {tr('jadwal mendatang · klik baris untuk detail interpretasi', 'upcoming events · tap any row for details')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            data-testid="macro-calendar-view-switch"
            className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D]"
          >
            <button
              type="button"
              onClick={() => onCalendarViewModeChange('LIST')}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                calendarViewMode === 'LIST'
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Tabel', 'Table')}
            </button>
            <button
              type="button"
              onClick={() => onCalendarViewModeChange('TIMELINE')}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                calendarViewMode === 'TIMELINE'
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Timeline', 'Timeline')}
            </button>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D]">
            <button
              type="button"
              onClick={() => onShowFullCalendarChange(false)}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !showFullCalendar
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Rilis Utama', 'Key Releases')}
            </button>
            <button
              type="button"
              onClick={() => onShowFullCalendarChange(true)}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showFullCalendar
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Semua Tier', 'All Tiers')}
            </button>
          </div>
        </div>
      </div>

      {/* Compact Search + Quiet Unboxed Quick Text Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder={tr('Cari jadwal (CPI, PPI, NFP, ISM, Claims, PMI)...', 'Search releases (CPI, PPI, NFP, ISM, Claims, PMI)...')}
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#0F172A] dark:text-[#F2F4F7] placeholder-[#526071] dark:placeholder-[#929BA9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
          />
        </div>

        <div className="flex items-center gap-2 text-xs overflow-x-auto no-scrollbar">
          <span className="text-[11px] text-[#526071] dark:text-[#929BA9] shrink-0">
            {tr('Filter:', 'Quick:')}
          </span>
          {COMPACT_QUICK_KEYWORDS.map((kw, idx) => {
            const active = (kw === 'ALL' && !searchQuery) || searchQuery.toUpperCase() === kw;
            return (
              <React.Fragment key={kw}>
                {idx > 0 && (
                  <span className="text-[#D4D4D8] dark:text-[#2B313C]" aria-hidden="true">
                    ·
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onSearchQueryChange(kw === 'ALL' ? '' : kw)}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'font-bold text-[#0F172A] dark:text-white underline underline-offset-4'
                      : 'font-medium text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                  }`}
                >
                  {kw === 'ALL' ? tr('Semua', 'All') : kw}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {events.length === 0 ? (
        <div className="py-8 text-center space-y-2.5 border-t border-[#E4E4E7] dark:border-[#20252D]">
          <p className="text-sm text-[#526071] dark:text-[#929BA9]">
            {tr('Tidak ada jadwal Pra-News mendatang yang cocok dengan filter ini.', 'No upcoming Pre-News events match this filter.')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(searchQuery || !showFullCalendar) && (
              <button
                type="button"
                onClick={() => {
                  onSearchQueryChange('');
                  onShowFullCalendarChange(true);
                }}
                className="h-8 px-3.5 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] cursor-pointer"
              >
                {tr('Tampilkan Semua Jadwal', 'Show All Upcoming')}
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchToPostNews}
              className="h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-white text-white dark:text-[#050607] text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              {tr('Lihat Arsip Actual di Post-News →', 'Open Post-News Archive →')}
            </button>
          </div>
        </div>
      ) : calendarViewMode === 'TIMELINE' ? (
        <div
          data-testid="macro-event-impact-timeline"
          className="relative border-t border-[#E4E4E7] dark:border-[#20252D] pt-4 space-y-5"
        >
          {timelineClusters.map((grp, idx) => {
            const grpTimeMs = new Date(grp.releaseDateIso).getTime();
            const isPastGrp = Number.isFinite(grpTimeMs) && grpTimeMs <= nowMs;
            const isTargetGrp = grp.events.some((e) => clusterEvents.some((c) => c.id === e.id));
            const hasActualInGrp =
              isPastGrp &&
              grp.events.some((e) => Boolean(e.actual && e.actual.trim() && e.actual.trim() !== '-'));
            const hasPrimaryInGrp = grp.events.some((e) => isPrimaryHighImpactEvent(e));

            const nodeColorClass = isTargetGrp
              ? 'bg-[#0F172A] dark:bg-white'
              : hasActualInGrp
              ? 'bg-[#526071] dark:bg-[#929BA9]'
              : 'bg-[#D4D4D8] dark:bg-[#3A4250]';

            return (
              <div key={grp.groupId} className="relative pl-6">
                {idx < timelineClusters.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute left-[3.5px] top-3 bottom-[-22px] w-px bg-[#E4E4E7] dark:bg-[#20252D]"
                  />
                )}
                <span aria-hidden="true" className={`absolute left-0 top-1.5 w-2 h-2 rounded-sm ${nodeColorClass}`} />

                <div className="space-y-1.5 pb-3 border-b border-[#E4E4E7] dark:border-[#20252D]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums">
                        <span>{isEn ? grp.formattedScheduleEn : grp.formattedScheduleId}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans font-medium text-[#0F172A] dark:text-[#F2F4F7]">
                          {hasActualInGrp
                            ? tr('Post-News', 'Post-News')
                            : isPastGrp
                            ? tr('Menunggu Actual', 'Pending Actual')
                            : tr('Pre-News', 'Pre-News')}
                        </span>
                        {isTargetGrp && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans font-semibold text-[#0F172A] dark:text-white">
                              {tr('Target Aktif', 'Active Target')}
                            </span>
                          </>
                        )}
                      </div>
                      {grp.events.length > 1 ? (
                        <h3 className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {grp.events.map((ev, evIdx) => (
                            <span key={ev.id || `${ev.title}-${evIdx}`} className="leading-snug">
                              {ev.title}
                            </span>
                          ))}
                        </h3>
                      ) : (
                        <h3 className="text-sm font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
                          {grp.combinedTitle}
                        </h3>
                      )}
                    </div>

                    {hasPrimaryInGrp && !isTargetGrp && (
                      <button
                        type="button"
                        onClick={() => onSelectEventGroup(grp.primaryEvent.id)}
                        className="h-8 px-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {tr('Analisis', 'Analyze')}
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    {grp.events.map((ev) => {
                      const evMs = new Date(ev.date).getTime();
                      const isPastEv = isPastGrp || (Number.isFinite(evMs) && evMs <= nowMs);
                      const hasAct =
                        isPastEv && Boolean(ev.actual && ev.actual.trim() && ev.actual.trim() !== '-');
                      const actColor = !hasAct
                        ? 'text-[#0F172A] dark:text-[#F2F4F7]'
                        : ev.eventBiasForGold === 'BUY'
                        ? 'text-[#059669] dark:text-[#00A878]'
                        : ev.eventBiasForGold === 'SELL'
                        ? 'text-[#E11D48] dark:text-[#E05260]'
                        : 'text-[#0F172A] dark:text-[#F2F4F7]';

                      return (
                        <div
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-numbers tabular-nums"
                        >
                          <span className="font-sans text-[#526071] dark:text-[#929BA9]">
                            {ev.title} · {pillarBadgeLabel(ev.pillar)}
                          </span>
                          <div className="flex flex-wrap items-center gap-2 text-[#0F172A] dark:text-[#F2F4F7]">
                            <span>Prev {ev.previous || '—'}</span>
                            <span>· Fcst {ev.forecast || '—'}</span>
                            <span>
                              · Act{' '}
                              <span className={`font-bold ${actColor}`}>
                                {hasAct ? ev.actual : tr('Menunggu', 'Pending')}
                              </span>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="border-t border-[#E4E4E7] dark:border-[#20252D]">
          {/* Institutional Table Header */}
          <div className="hidden lg:grid lg:grid-cols-12 lg:gap-x-4 py-2 px-1 border-b border-[#E4E4E7] dark:border-[#20252D] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            <div className="lg:col-span-3">{tr('Jadwal & Pilar', 'Schedule & Pillar')}</div>
            <div className="lg:col-span-4">{tr('Indikator Ekonomi', 'Economic Indicator')}</div>
            <div className="lg:col-span-3 grid grid-cols-3 gap-2 text-right">
              <span>Prev</span>
              <span>Fcst</span>
              <span>Actual</span>
            </div>
            <div className="lg:col-span-2 text-right">{tr('Bias Data (Fcst)', 'Data Bias (Fcst)')}</div>
          </div>

          <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
            {events.map((ev) => {
              const evTimeMs = new Date(ev.date).getTime();
              const isPastItem = Number.isFinite(evTimeMs) && evTimeMs <= nowMs;
              const hasActualItem =
                isPastItem && Boolean(ev.actual && ev.actual.trim() && ev.actual.trim() !== '-');
              return (
                <InstitutionalEventRow
                  key={ev.id}
                  rowKey={ev.id}
                  ev={ev}
                  isPrimaryItem={isPrimaryHighImpactEvent(ev)}
                  isActiveTarget={clusterEvents.some((c) => c.id === ev.id)}
                  isPastItem={isPastItem}
                  hasActualItem={hasActualItem}
                  isExpanded={Boolean(expandedIds[ev.id])}
                  showOfflineTag
                  onToggleExpand={() => onToggleExpand(ev.id)}
                  onSelectTarget={() => onSelectEventGroup(ev.id)}
                  pillarBadgeLabel={pillarBadgeLabel}
                />
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

interface PostNewsArchiveSectionProps {
  events: MacroCalendarEvent[];
  calendarEventsLive: MacroCalendarEvent[];
  clusterEvents: MacroCalendarEvent[];
  isOfflineMode: boolean;
  isSyncingArchive: boolean;
  archiveSyncFeedback: string | null;
  postNewsHighImpactOnly: boolean;
  onPostNewsHighImpactOnlyChange: (highOnly: boolean) => void;
  postNewsSearch: string;
  onPostNewsSearchChange: (q: string) => void;
  expandedIds: Record<string, boolean>;
  onToggleExpand: (evId: string) => void;
  onManualArchiveBackfill: () => void;
  onSelectEventGroup: (groupId: string) => void;
  pillarBadgeLabel: (pillar: string) => string;
}

export const PostNewsArchiveSection: React.FC<PostNewsArchiveSectionProps> = ({
  events,
  calendarEventsLive,
  clusterEvents,
  isOfflineMode,
  isSyncingArchive,
  archiveSyncFeedback,
  postNewsHighImpactOnly,
  onPostNewsHighImpactOnlyChange,
  postNewsSearch,
  onPostNewsSearchChange,
  expandedIds,
  onToggleExpand,
  onManualArchiveBackfill,
  onSelectEventGroup,
  pillarBadgeLabel,
}) => {
  const { tr } = useLanguage();

  return (
    <section
      aria-label={tr('Arsip Actual News Offline', 'Offline Released Actuals Archive')}
      data-testid="macro-post-news-actuals-archive"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-[#0F172A] dark:text-[#F2F4F7]">
            {tr('Arsip Data Actual (Lintas Bulan)', 'Released Actuals Archive (Cross-Month)')}
          </h2>
          <p className="text-xs text-[#526071] dark:text-[#929BA9] font-mono-numbers tabular-nums">
            {events.length}{' '}
            {tr('rilis tersimpan offline · klik baris untuk interpretasi', 'releases stored offline · tap row for note')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isOfflineMode && (
            <button
              type="button"
              data-testid="macro-sync-archive-button"
              onClick={onManualArchiveBackfill}
              disabled={isSyncingArchive}
              className="h-8 px-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs font-semibold text-[#0F172A] dark:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingArchive ? 'animate-spin' : ''}`} />
              <span>{isSyncingArchive ? tr('Sync...', 'Syncing...') : tr('Sinkron 90H', 'Sync 90D')}</span>
            </button>
          )}

          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D]">
            <button
              type="button"
              onClick={() => onPostNewsHighImpactOnlyChange(false)}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                !postNewsHighImpactOnly
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Semua Tier', 'All Tiers')}
            </button>
            <button
              type="button"
              onClick={() => onPostNewsHighImpactOnlyChange(true)}
              className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                postNewsHighImpactOnly
                  ? 'bg-white dark:bg-[#1B2029] text-[#0F172A] dark:text-[#F2F4F7] shadow-xs'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Rilis Utama', 'Key Only')}
            </button>
          </div>
        </div>
      </div>

      {archiveSyncFeedback && (
        <p className="text-xs text-[#526071] dark:text-[#929BA9] px-3 py-2 rounded-lg bg-[#FAFAFA] dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] leading-relaxed text-editorial-justify">
          {archiveSyncFeedback}
        </p>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#526071] dark:text-[#929BA9] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={postNewsSearch}
            onChange={(e) => onPostNewsSearchChange(e.target.value)}
            placeholder={tr('Cari arsip actual (CPI, PPI, NFP, ISM, Claims)...', 'Search actual archive (CPI, PPI, NFP, ISM, Claims)...')}
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] text-xs text-[#0F172A] dark:text-[#F2F4F7] placeholder-[#526071] dark:placeholder-[#929BA9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]/35 dark:focus-visible:ring-white/35"
          />
        </div>

        <div className="flex items-center gap-2 text-xs overflow-x-auto no-scrollbar">
          <span className="text-[11px] text-[#526071] dark:text-[#929BA9] shrink-0">
            {tr('Filter:', 'Quick:')}
          </span>
          {COMPACT_QUICK_KEYWORDS.map((kw, idx) => {
            const active = (kw === 'ALL' && !postNewsSearch) || postNewsSearch.toUpperCase() === kw;
            return (
              <React.Fragment key={`post-${kw}`}>
                {idx > 0 && (
                  <span className="text-[#D4D4D8] dark:text-[#2B313C]" aria-hidden="true">
                    ·
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onPostNewsSearchChange(kw === 'ALL' ? '' : kw)}
                  className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'font-bold text-[#0F172A] dark:text-white underline underline-offset-4'
                      : 'font-medium text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
                  }`}
                >
                  {kw === 'ALL' ? tr('Semua', 'All') : kw}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {events.length === 0 ? (
        <div className="py-8 text-center border-t border-[#E4E4E7] dark:border-[#20252D]">
          <p className="text-sm text-[#526071] dark:text-[#929BA9]">
            {tr('Belum ada arsip data actual offline yang cocok dengan filter ini.', 'No offline actual releases match this filter yet.')}
          </p>
        </div>
      ) : (
        <div className="border-t border-[#E4E4E7] dark:border-[#20252D]">
          <div className="hidden lg:grid lg:grid-cols-12 lg:gap-x-4 py-2 px-1 border-b border-[#E4E4E7] dark:border-[#20252D] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#526071] dark:text-[#929BA9]">
            <div className="lg:col-span-3">{tr('Waktu & Pilar', 'Time & Pillar')}</div>
            <div className="lg:col-span-4">{tr('Indikator Ekonomi', 'Economic Indicator')}</div>
            <div className="lg:col-span-3 grid grid-cols-3 gap-2 text-right">
              <span>Prev</span>
              <span>Fcst</span>
              <span>Actual</span>
            </div>
            <div className="lg:col-span-2 text-right">{tr('Dampak XAU', 'XAU Bias')}</div>
          </div>

          <div className="divide-y divide-[#E4E4E7] dark:divide-[#20252D]">
            {events.map((ev) => (
              <InstitutionalEventRow
                key={`post-ev-${ev.id}-${ev.date}`}
                rowKey={`post-ev-${ev.id}-${ev.date}`}
                ev={ev}
                isPrimaryItem={
                  isPrimaryHighImpactEvent(ev) && calendarEventsLive.some((c) => c.id === ev.id)
                }
                isActiveTarget={clusterEvents.some((c) => c.id === ev.id)}
                isPastItem
                hasActualItem
                isExpanded={Boolean(expandedIds[`post-${ev.id}`])}
                showOfflineTag
                onToggleExpand={() => onToggleExpand(`post-${ev.id}`)}
                onSelectTarget={() => onSelectEventGroup(ev.id)}
                pillarBadgeLabel={pillarBadgeLabel}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
