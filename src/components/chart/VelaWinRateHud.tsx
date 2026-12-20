/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Floating collapsible & draggable Win Rate, Lot Sizing & Profit ($) HUD for Vela Chart.
 * Follows TradeVault's restrained monochrome surface DNA with semantic profit/loss numerals only.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  GripVertical,
  LocateFixed,
  RotateCcw,
} from 'lucide-react';
import {
  calcUsdProfitForLot,
  clampLotSize,
  formatUsdProfit,
  normalizeVelaTickerKey,
  type VelaReplayWrMode,
  type VelaSmcSnrSnapshot,
  type VelaWrSourceMode,
  type VelaWrStatsBucket,
} from '../../utils/velaSmcSnrIndicator';

export interface VelaWinRateHudProps {
  snapshot: VelaSmcSnrSnapshot;
  wrSourceMode: VelaWrSourceMode;
  replayWrMode: VelaReplayWrMode;
  defaultTargetLabel: string;
  lotSize: number;
  showProfitUsd: boolean;
  activeChartTimeframe?: string;
  isEn: boolean;
  onChangeWrSource: (mode: VelaWrSourceMode) => void;
  onChangeReplayWrMode: (mode: VelaReplayWrMode) => void;
  onChangeLotSize: (lot: number) => void;
  onOpenSignalManager: () => void;
}

interface HudPosition {
  x: number;
  y: number;
}

const WR_HUD_POS_STORAGE_KEY = 'tradevault_vela_wr_hud_pos_v1';
const HUD_EDGE_PADDING_PX = 6;
const DRAG_THRESHOLD_PX = 5;

function loadSavedHudPosition(): HudPosition | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WR_HUD_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HudPosition>;
    if (
      typeof parsed?.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed?.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveHudPosition(pos: HudPosition | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (pos === null) {
      window.localStorage.removeItem(WR_HUD_POS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(WR_HUD_POS_STORAGE_KEY, JSON.stringify(pos));
    }
  } catch {
    // ignore storage errors
  }
}

export const VelaWinRateHud: React.FC<VelaWinRateHudProps> = ({
  snapshot,
  wrSourceMode,
  replayWrMode,
  defaultTargetLabel,
  lotSize,
  showProfitUsd,
  activeChartTimeframe,
  isEn,
  onChangeWrSource,
  onChangeReplayWrMode,
  onChangeLotSize,
  onOpenSignalManager,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [tierTab, setTierTab] = useState<'all' | 'aPlus' | 'bStandard' | 'highRisk'>('all');
  const [useFiltered, setUseFiltered] = useState<boolean>(true);
  const [pos, setPos] = useState<HudPosition | null>(() => loadSavedHudPosition());
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const effectiveLot = clampLotSize(lotSize, 0.1);
  const [lotDraft, setLotDraft] = useState<string>(() => effectiveLot.toFixed(2));

  useEffect(() => {
    const parsed = Number(lotDraft.replace(',', '.'));
    if (!Number.isFinite(parsed) || Math.abs(parsed - effectiveLot) >= 0.005) {
      setLotDraft(effectiveLot.toFixed(2));
    }
    // Only sync externally when prop changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveLot]);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef<HudPosition | null>(pos);
  posRef.current = pos;

  const dragCleanupRef = useRef<(() => void) | null>(null);

  const tr = (idText: string, enText: string) => (isEn ? enText : idText);

  const commitLotValue = useCallback(
    (rawVal: string) => {
      const parsed = Number(rawVal.replace(',', '.'));
      const next = clampLotSize(parsed, effectiveLot);
      setLotDraft(next.toFixed(2));
      if (next !== effectiveLot) {
        onChangeLotSize(next);
      }
    },
    [effectiveLot, onChangeLotSize]
  );

  const stepLot = useCallback(
    (delta: number) => {
      const next = clampLotSize(effectiveLot + delta, effectiveLot);
      setLotDraft(next.toFixed(2));
      onChangeLotSize(next);
    },
    [effectiveLot, onChangeLotSize]
  );

  const clampPosition = useCallback((x: number, y: number): HudPosition => {
    const cardEl = cardRef.current;
    const parentEl = cardEl?.parentElement;
    if (!cardEl || !parentEl || parentEl.clientWidth === 0 || parentEl.clientHeight === 0) {
      return {
        x: Math.max(HUD_EDGE_PADDING_PX, Math.round(x)),
        y: Math.max(HUD_EDGE_PADDING_PX, Math.round(y)),
      };
    }
    const maxX = Math.max(
      HUD_EDGE_PADDING_PX,
      parentEl.clientWidth - cardEl.offsetWidth - HUD_EDGE_PADDING_PX
    );
    const maxY = Math.max(
      HUD_EDGE_PADDING_PX,
      parentEl.clientHeight - cardEl.offsetHeight - HUD_EDGE_PADDING_PX
    );
    return {
      x: Math.round(Math.min(maxX, Math.max(HUD_EDGE_PADDING_PX, x))),
      y: Math.round(Math.min(maxY, Math.max(HUD_EDGE_PADDING_PX, y))),
    };
  }, []);

  const handleResetPosition = useCallback(() => {
    setPos(null);
    saveHudPosition(null);
  }, []);

  // Keep custom position safely clamped inside the chart container when collapsing/expanding or resizing
  useLayoutEffect(() => {
    if (pos === null) return;
    const clamped = clampPosition(pos.x, pos.y);
    if (clamped.x !== pos.x || clamped.y !== pos.y) {
      setPos(clamped);
      saveHudPosition(clamped);
    }
  }, [collapsed, showProfitUsd, pos, clampPosition]);

  useEffect(() => {
    const parentEl = cardRef.current?.parentElement;
    if (!parentEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const current = posRef.current;
      if (!current) return;
      const clamped = clampPosition(current.x, current.y);
      if (clamped.x !== current.x || clamped.y !== current.y) {
        setPos(clamped);
        saveHudPosition(clamped);
      }
    });
    ro.observe(parentEl);
    return () => ro.disconnect();
  }, [clampPosition]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, fromCollapsed: boolean) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const cardEl = cardRef.current;
      const parentEl = cardEl?.parentElement;
      if (!cardEl || !parentEl) return;

      const currentPos = posRef.current;
      let originX: number;
      let originY: number;
      if (currentPos) {
        originX = currentPos.x;
        originY = currentPos.y;
      } else {
        const cardRect = cardEl.getBoundingClientRect();
        const parentRect = parentEl.getBoundingClientRect();
        originX = cardRect.left - parentRect.left;
        originY = cardRect.top - parentRect.top;
      }

      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      let moved = false;
      let latestPos: HudPosition | null = currentPos;

      const cleanupListeners = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        dragCleanupRef.current = null;
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startClientX;
        const dy = ev.clientY - startClientY;
        if (!moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
          moved = true;
          setIsDragging(true);
        }
        if (moved) {
          ev.preventDefault();
          const clamped = clampPosition(originX + dx, originY + dy);
          latestPos = clamped;
          setPos(clamped);
        }
      };

      const onPointerEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanupListeners();
        setIsDragging(false);
        if (moved && latestPos) {
          saveHudPosition(latestPos);
        } else if (fromCollapsed && ev.type === 'pointerup') {
          setCollapsed(false);
        }
      };

      dragCleanupRef.current?.();
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      dragCleanupRef.current = cleanupListeners;
    },
    [clampPosition]
  );

  const isReplay = snapshot.isReplay;
  const effectiveSource: VelaWrSourceMode = isReplay ? 'CHART_HISTORY' : wrSourceMode;
  const displayTicker = normalizeVelaTickerKey(snapshot.ticker);
  const isBackgroundM5 =
    Boolean(activeChartTimeframe) &&
    activeChartTimeframe !== '5' &&
    snapshot.isScalpingTf &&
    !isReplay;

  const statsGroup =
    effectiveSource === 'LIVE_APP'
      ? snapshot.liveAppTierStats
      : useFiltered && snapshot.dismissedCount > 0
        ? snapshot.filteredTierStats
        : snapshot.tierStats;

  const bucket: VelaWrStatsBucket = statsGroup[tierTab];
  const resolved = bucket.wins + bucket.losses;
  const wrDisplay = bucket.winRatePct !== null ? `${bucket.winRatePct.toFixed(1)}%` : '—';

  const totalProfitUsd = calcUsdProfitForLot(bucket.netProfitUsdPerLot, effectiveLot);
  const profitUsdStr = formatUsdProfit(totalProfitUsd);
  const pipValuePerLotAtActiveLot = (snapshot.pipValuePerStdLotUsd || 10) * effectiveLot;
  const pipValText =
    pipValuePerLotAtActiveLot >= 1
      ? `$${pipValuePerLotAtActiveLot.toFixed(2)}`
      : `$${pipValuePerLotAtActiveLot.toFixed(3)}`;

  const wrToneClass =
    bucket.winRatePct === null
      ? 'text-[#0F172A] dark:text-[#F2F4F7]'
      : bucket.netR > 0 || bucket.winRatePct >= 50
        ? 'text-[#059669] dark:text-[#00A878]'
        : bucket.netR === 0
          ? 'text-[#D97706] dark:text-[#F59E0B]'
          : 'text-[#E11D48] dark:text-[#E05260]';

  const netRToneClass =
    bucket.netR > 0
      ? 'text-[#059669] dark:text-[#00A878]'
      : bucket.netR < 0
        ? 'text-[#E11D48] dark:text-[#E05260]'
        : 'text-[#526071] dark:text-[#929BA9]';

  const profitToneClass =
    totalProfitUsd > 0
      ? 'text-[#059669] dark:text-[#00A878]'
      : totalProfitUsd < 0
        ? 'text-[#E11D48] dark:text-[#E05260]'
        : 'text-[#526071] dark:text-[#929BA9]';

  const positionClass = pos === null ? 'bottom-9 left-2.5' : '';
  const positionStyle: React.CSSProperties | undefined =
    pos !== null ? { left: `${pos.x}px`, top: `${pos.y}px` } : undefined;
  const dragOutlineClass = isDragging
    ? 'ring-1 ring-[#0F172A]/25 dark:ring-[#F2F4F7]/30'
    : '';

  if (collapsed) {
    return (
      <div
        ref={cardRef}
        data-testid="vela-wr-hud-collapsed"
        role="button"
        tabIndex={0}
        style={positionStyle}
        onPointerDown={(e) => handlePointerDown(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setCollapsed(false);
          }
        }}
        title={tr(
          'Geser untuk memindahkan · Tap untuk membuka ringkasan Win Rate',
          'Drag to move · Tap to expand Win Rate card'
        )}
        className={`absolute ${positionClass} z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] shadow-[0_2px_10px_rgba(15,23,42,0.08)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.55)] text-[11px] select-none touch-none cursor-grab active:cursor-grabbing ${dragOutlineClass}`}
      >
        <GripVertical className="h-3 w-3 stroke-[1.75] text-[#94A3B8] dark:text-[#64748B] shrink-0" />
        <BarChart3 className="h-3.5 w-3.5 stroke-[1.75] text-[#526071] dark:text-[#929BA9] shrink-0" />
        <span className="font-medium text-[#526071] dark:text-[#929BA9] whitespace-nowrap">
          {displayTicker} {isReplay ? 'Replay' : 'WR'}
        </span>
        <span className={`font-mono-numbers tabular-nums font-bold ${wrToneClass}`}>
          {wrDisplay}
        </span>
        {showProfitUsd && resolved > 0 ? (
          <span className={`font-mono-numbers tabular-nums font-semibold text-[10.5px] whitespace-nowrap ${profitToneClass}`}>
            {profitUsdStr}
          </span>
        ) : (
          <span className="font-mono-numbers tabular-nums text-[10px] text-[#526071] dark:text-[#929BA9] whitespace-nowrap">
            {bucket.wins}W{bucket.breakevens > 0 ? `/${bucket.breakevens}BE` : ''}/{bucket.losses}L
          </span>
        )}
        <ChevronUp className="h-3 w-3 stroke-[1.75] text-[#526071] dark:text-[#929BA9] shrink-0" />
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      data-testid="vela-wr-hud"
      style={positionStyle}
      className={`absolute ${positionClass} z-20 w-[256px] rounded-xl bg-white dark:bg-[#101318] border border-[#E4E4E7] dark:border-[#20252D] shadow-[0_6px_20px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_32px_-8px_rgba(0,0,0,0.72)] text-[#0F172A] dark:text-[#F2F4F7] p-3 space-y-2.5 text-[11px] select-none ${dragOutlineClass}`}
    >
      {/* Top Drag Handle Row: Grip + Monochrome Icon + Ticker/Title + Target + Reset/Collapse */}
      <div
        data-testid="vela-wr-hud-drag-handle"
        onPointerDown={(e) => handlePointerDown(e, false)}
        onDoubleClick={handleResetPosition}
        title={tr(
          'Geser untuk pindahkan · Klik ganda untuk kembali ke posisi awal',
          'Drag to move · Double-click to reset position'
        )}
        className="flex items-center justify-between gap-1 touch-none cursor-grab active:cursor-grabbing -mx-1 px-1 py-0.5 rounded-md hover:bg-[#FAFAFA] dark:hover:bg-[#161A22]/70 transition-colors"
      >
        <div className="flex items-center gap-1 min-w-0">
          <GripVertical className="h-3.5 w-3.5 stroke-[1.75] shrink-0 text-[#94A3B8] dark:text-[#64748B]" />
          <BarChart3 className="h-3.5 w-3.5 stroke-[1.75] shrink-0 text-[#526071] dark:text-[#929BA9]" />
          <span className="font-semibold text-[11.5px] tracking-tight truncate">
            {isReplay
              ? 'Replay WR'
              : effectiveSource === 'LIVE_APP'
                ? 'Live App WR'
                : isBackgroundM5
                  ? 'M5 WR'
                  : 'Chart WR'}
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#333B48]">
            ·
          </span>
          <span className="text-[10px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9] whitespace-nowrap truncate">
            {displayTicker} {defaultTargetLabel}
          </span>
        </div>
        <div
          className="flex items-center gap-0.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {pos !== null && (
            <button
              type="button"
              data-testid="vela-wr-hud-reset-pos"
              onClick={handleResetPosition}
              aria-label={tr('Kembalikan posisi kartu WR', 'Reset WR card position')}
              title={tr('Reset posisi ke kiri bawah', 'Reset to bottom-left')}
              className="inline-flex items-center justify-center h-5 w-5 rounded text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] cursor-pointer"
            >
              <LocateFixed className="h-3 w-3 stroke-[1.75]" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label={tr('Ciutkan kartu WR', 'Collapse WR card')}
            className="inline-flex items-center justify-center h-5 w-5 rounded text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] hover:bg-[#F4F4F5] dark:hover:bg-[#161A22] cursor-pointer"
          >
            <ChevronDown className="h-3.5 w-3.5 stroke-[1.75]" />
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#F4F4F5] dark:bg-[#050607] border border-[#E4E4E7] dark:border-[#20252D] text-[10px]">
        {isReplay ? (
          <>
            <button
              type="button"
              onClick={() => onChangeReplayWrMode('SESSION_RESET')}
              className={`h-6 rounded-md font-medium cursor-pointer transition-colors ${
                replayWrMode === 'SESSION_RESET'
                  ? 'bg-white dark:bg-[#161A22] text-[#0F172A] dark:text-[#F2F4F7] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Sesi Replay', 'Replay Session')}
            </button>
            <button
              type="button"
              onClick={() => onChangeReplayWrMode('CUMULATIVE')}
              className={`h-6 rounded-md font-medium cursor-pointer transition-colors ${
                replayWrMode === 'CUMULATIVE'
                  ? 'bg-white dark:bg-[#161A22] text-[#0F172A] dark:text-[#F2F4F7] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Kumulatif', 'Cumulative')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onChangeWrSource('CHART_HISTORY')}
              className={`h-6 rounded-md font-medium cursor-pointer transition-colors ${
                effectiveSource === 'CHART_HISTORY'
                  ? 'bg-white dark:bg-[#161A22] text-[#0F172A] dark:text-[#F2F4F7] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Histori Chart', 'Chart History')}
            </button>
            <button
              type="button"
              onClick={() => onChangeWrSource('LIVE_APP')}
              className={`h-6 rounded-md font-medium cursor-pointer transition-colors ${
                effectiveSource === 'LIVE_APP'
                  ? 'bg-white dark:bg-[#161A22] text-[#0F172A] dark:text-[#F2F4F7] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none'
                  : 'text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              {tr('Sinyal Live', 'Live Signals')}
            </button>
          </>
        )}
      </div>

      {/* Main WR Readout or HTF Structure Notice */}
      {effectiveSource === 'CHART_HISTORY' && !snapshot.isScalpingTf ? (
        <div className="rounded-lg border border-[#E4E4E7] dark:border-[#20252D] bg-[#FAFAFA] dark:bg-[#0B0D11] px-2.5 py-2 text-[10.5px] leading-snug text-[#526071] dark:text-[#929BA9]">
          <div className="font-semibold text-[#0F172A] dark:text-[#F2F4F7]">
            {tr('Struktur M15 · Eksekusi M5', 'M15 Structure · M5 Execution')}
          </div>
          <p className="mt-0.5 text-[10px]">
            {tr(
              'Pindah ke TF M5 untuk statistik eksekusi scalping. TF M15+ menampilkan peta struktur.',
              'Switch to M5 for scalping execution stats. M15+ displays structure zones only.'
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className={`text-xl font-bold font-mono-numbers tabular-nums leading-none ${wrToneClass}`}>
                {wrDisplay}
              </div>
              <div className="mt-1 text-[10px] font-mono-numbers tabular-nums text-[#526071] dark:text-[#929BA9]">
                {resolved > 0 || bucket.breakevens > 0
                  ? `${bucket.wins}W${bucket.breakevens > 0 ? ` · ${bucket.breakevens}BE` : ''} · ${bucket.losses}L${bucket.running > 0 ? ` · ${bucket.running} run` : ''}`
                  : bucket.running > 0
                    ? tr(`${bucket.running} berjalan`, `${bucket.running} running`)
                    : tr('Belum ada hasil close', 'No closed fills yet')}
              </div>
            </div>
            <div className="text-right font-mono-numbers tabular-nums">
              {showProfitUsd ? (
                <>
                  <div
                    data-testid="vela-wr-hud-profit-usd"
                    className={`text-[13.5px] font-bold leading-none ${profitToneClass}`}
                  >
                    {profitUsdStr}
                  </div>
                  <div className="mt-1 text-[10px] text-[#526071] dark:text-[#929BA9]">
                    <span className={netRToneClass}>
                      {bucket.netR > 0 ? `+${bucket.netR}R` : `${bucket.netR}R`}
                    </span>
                    {' · '}
                    {bucket.netPips > 0 ? `+${bucket.netPips}` : bucket.netPips}p
                  </div>
                </>
              ) : (
                <>
                  <div className={`text-[12.5px] font-semibold leading-none ${netRToneClass}`}>
                    {bucket.netR > 0 ? `+${bucket.netR}R` : `${bucket.netR}R`}
                  </div>
                  <div className="mt-1 text-[10px] text-[#526071] dark:text-[#929BA9]">
                    {bucket.netPips > 0 ? `+${bucket.netPips}` : bucket.netPips} pips
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Inline Custom Lot Control (Monochrome Ledger Strip) */}
          {showProfitUsd && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#FAFAFA] dark:bg-[#0B0D11] border border-[#E4E4E7] dark:border-[#20252D] text-[10px]"
            >
              <div className="flex items-center gap-1">
                <span className="text-[#526071] dark:text-[#929BA9] font-medium">Lot</span>
                <button
                  type="button"
                  onClick={() => stepLot(effectiveLot > 0.1 ? -0.05 : -0.01)}
                  aria-label={tr('Kurangi lot', 'Decrease lot')}
                  className="inline-flex items-center justify-center h-5 w-5 rounded border border-[#E4E4E7] dark:border-[#20252D] bg-white dark:bg-[#101318] text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] cursor-pointer"
                >
                  −
                </button>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="vela-wr-hud-lot-input"
                  aria-label={tr('Ukuran Lot Custom', 'Custom Lot Size')}
                  value={lotDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!/^[0-9.,]*$/.test(val)) return;
                    setLotDraft(val);
                    const parsed = Number(val.replace(',', '.'));
                    if (Number.isFinite(parsed) && parsed >= 0.01 && parsed <= 100) {
                      onChangeLotSize(Math.round(parsed * 100) / 100);
                    }
                  }}
                  onBlur={() => commitLotValue(lotDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitLotValue(lotDraft);
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  className="w-12 h-5 px-1 rounded border border-[#E4E4E7] dark:border-[#20252D] bg-white dark:bg-[#101318] text-center font-mono-numbers tabular-nums font-semibold text-[#0F172A] dark:text-[#F2F4F7] focus:outline-none focus:border-[#0F172A] dark:focus:border-[#F2F4F7]"
                />
                <button
                  type="button"
                  onClick={() => stepLot(effectiveLot >= 0.1 ? 0.05 : 0.01)}
                  aria-label={tr('Tambah lot', 'Increase lot')}
                  className="inline-flex items-center justify-center h-5 w-5 rounded border border-[#E4E4E7] dark:border-[#20252D] bg-white dark:bg-[#101318] text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7] cursor-pointer"
                >
                  +
                </button>
              </div>
              <span className="font-mono-numbers tabular-nums text-[#64748B] dark:text-[#929BA9] whitespace-nowrap">
                {pipValText}/pip
              </span>
            </div>
          )}
        </>
      )}

      {/* Tier Breakdown Tabs (Monochrome Segmented Selector) */}
      <div className="grid grid-cols-4 gap-1 text-[10px]">
        {(
          [
            { id: 'all', label: tr('Semua', 'All') },
            { id: 'aPlus', label: 'A+' },
            { id: 'bStandard', label: 'B' },
            { id: 'highRisk', label: 'HR' },
          ] as const
        ).map((tab) => {
          const b = statsGroup[tab.id];
          const active = tierTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTierTab(tab.id)}
              className={`py-1 px-1 rounded-md border text-center cursor-pointer transition-colors ${
                active
                  ? 'bg-[#0F172A] border-[#0F172A] text-white dark:bg-[#F2F4F7] dark:border-[#F2F4F7] dark:text-[#050607]'
                  : 'border-[#E4E4E7] dark:border-[#20252D] bg-transparent text-[#526071] dark:text-[#929BA9] hover:text-[#0F172A] dark:hover:text-[#F2F4F7]'
              }`}
            >
              <div className="font-medium leading-tight">{tab.label}</div>
              <div
                className={`font-mono-numbers tabular-nums text-[9px] ${
                  active ? 'opacity-85' : 'text-[#64748B] dark:text-[#64748B]'
                }`}
              >
                {b.winRatePct !== null ? `${Math.round(b.winRatePct)}%` : '—'} ({b.wins + b.losses})
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer: HTF Bias + Sample Count + Filtered vs Engine toggle */}
      <div className="pt-2 border-t border-[#E4E4E7] dark:border-[#20252D] flex items-center justify-between gap-1 text-[10px] text-[#526071] dark:text-[#929BA9]">
        <span className="font-mono-numbers tabular-nums truncate">
          {isBackgroundM5 ? 'M5 Aktif · ' : ''}
          {snapshot.htfLabel} {snapshot.htfTrendBias} · {bucket.filled} fill
        </span>
        {effectiveSource === 'CHART_HISTORY' && snapshot.dismissedCount > 0 ? (
          <button
            type="button"
            onClick={() => setUseFiltered((prev) => !prev)}
            className="inline-flex items-center gap-1 font-medium text-[#0F172A] dark:text-[#F2F4F7] hover:underline cursor-pointer shrink-0"
            title={tr(
              'Bandingkan WR murni mesin vs setelah filter manual',
              'Toggle between raw engine WR vs manually filtered WR'
            )}
          >
            <RotateCcw className="h-2.5 w-2.5 stroke-[1.75]" />
            <span>{useFiltered ? tr('Pilihan', 'Filtered') : tr('Mesin', 'Engine')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenSignalManager}
            className="font-medium text-[#0F172A] dark:text-[#F2F4F7] hover:underline cursor-pointer shrink-0"
          >
            {tr('Kelola', 'Manage')}
          </button>
        )}
      </div>
    </div>
  );
};
