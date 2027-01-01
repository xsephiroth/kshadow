import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CalculatedIndicators,
  IndicatorSettings,
  KLineBar,
  TradeRecord,
} from '../types/trading';
import {
  formatPrice,
  formatSignedPct,
  formatVolume,
  isLimitDown,
  isLimitUp,
} from '../utils/format';

interface KlineChartProps {
  bars: KLineBar[]; // Visible bars (up to current training day, or all bars in review mode)
  indicators: CalculatedIndicators;
  settings: IndicatorSettings;
  trades: TradeRecord[];
  avgCost: number | null;
  isDark: boolean;
  blindMode?: boolean;
  trainingStartIndex: number;
  reviewEndIndex?: number | null; // Set when in review mode after round ends
  visibleCount: number;
  onVisibleCountChange: (next: number) => void;
  focusBarIndex?: number | null;
  onFocusHandled?: () => void;
  priceLimitPct?: number;
  resetKey?: string | number;
}

interface PaneRect {
  top: number;
  height: number;
  bottom: number;
  label: string;
}

const DEFAULT_RIGHT_AXIS_W = 68;
const LEFT_PAD = 10;
const BOTTOM_AXIS_H = 24;
const MIN_VISIBLE = 12;
const MAX_VISIBLE = 300;
const TAP_THRESHOLD = 6;
const CROSSHAIR_HIDE_MS = 2000;
const MIN_VSCALE = 0.25;
const MAX_VSCALE = 8;

type VerticalPaneKey = 'main' | 'macd' | 'kdj';
interface VerticalRange {
  min: number;
  max: number;
}
type ManualVRanges = Record<VerticalPaneKey, VerticalRange | null>;

const DEFAULT_MANUAL_RANGES: ManualVRanges = { main: null, macd: null, kdj: null };

const scaleVerticalRange = (
  range: VerticalRange,
  factor: number,
  pane: VerticalPaneKey
): VerticalRange => {
  const span = Math.max(1e-6, range.max - range.min);
  const mid = (range.min + range.max) / 2;
  const minHalf = pane === 'kdj' ? 1 : 5e-5;
  const maxHalf = pane === 'kdj' ? Math.max(500, span * 10) : Math.max(span * 10, pane === 'macd' ? 5000 : 5e5);
  const clampedFactor = Math.max(MIN_VSCALE, Math.min(MAX_VSCALE, factor));
  const nextHalf = Math.max(minHalf, Math.min(maxHalf, (span / 2) / clampedFactor));
  return { min: mid - nextHalf, max: mid + nextHalf };
};

export const KlineChart: React.FC<KlineChartProps> = ({
  bars,
  indicators,
  settings,
  trades,
  avgCost,
  isDark,
  blindMode = false,
  trainingStartIndex,
  reviewEndIndex = null,
  visibleCount,
  onVisibleCountChange,
  focusBarIndex = null,
  onFocusHandled,
  priceLimitPct = 10,
  resetKey,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rightOffset, setRightOffset] = useState(0); // How many bars from the latest end
  const [hoverIdx, setHoverIdx] = useState<number | null>(null); // Global bar index
  const [hoverY, setHoverY] = useState<number | null>(null);
  const [crosshairMode, setCrosshairMode] = useState(false);
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [manualRanges, setManualRanges] = useState<ManualVRanges>(DEFAULT_MANUAL_RANGES);
  const [isDraggingVScale, setIsDraggingVScale] = useState(false);
  const [hoverAxisPane, setHoverAxisPane] = useState<VerticalPaneKey | null>(null);
  const lastRangesRef = useRef<Record<VerticalPaneKey, VerticalRange>>({
    main: { min: 0, max: 100 },
    macd: { min: -0.01, max: 0.01 },
    kdj: { min: 0, max: 100 },
  });
  const dragState = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startOffset: number;
    startPane: VerticalPaneKey | null;
    startRange: VerticalRange | null;
    startInnerH: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startOffset: 0,
    startPane: null,
    startRange: null,
    startInnerH: 100,
    moved: false,
  });
  const vDragState = useRef<{
    active: boolean;
    pane: VerticalPaneKey;
    startY: number;
    startRange: VerticalRange;
  }>({
    active: false,
    pane: 'main',
    startY: 0,
    startRange: { min: 0, max: 100 },
  });
  const vTouchState = useRef<{
    active: boolean;
    pane: VerticalPaneKey;
    startClientY: number;
    startRange: VerticalRange;
  }>({
    active: false,
    pane: 'main',
    startClientY: 0,
    startRange: { min: 0, max: 100 },
  });
  const pinchState = useRef<{ active: boolean; startDist: number; startCount: number }>({
    active: false,
    startDist: 0,
    startCount: visibleCount,
  });
  const touchState = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startClientX: number;
    startClientY: number;
    startOffset: number;
    startPane: VerticalPaneKey | null;
    startRange: VerticalRange | null;
    startInnerH: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startClientX: 0,
    startClientY: 0,
    startOffset: 0,
    startPane: null,
    startRange: null,
    startInnerH: 100,
    moved: false,
  });
  const hideTimerRef = useRef<number | null>(null);
  const prevLenRef = useRef(bars.length);
  const prevReviewEndRef = useRef<number | null>(reviewEndIndex);

  // Reset viewport back to the latest starting bar when a new round/dataset begins
  useEffect(() => {
    if (resetKey === undefined) return;
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    dragState.current.active = false;
    vDragState.current.active = false;
    vTouchState.current.active = false;
    touchState.current.active = false;
    pinchState.current.active = false;
    setRightOffset(0);
    setManualRanges(DEFAULT_MANUAL_RANGES);
    setHoverIdx(null);
    setHoverY(null);
    setCrosshairMode(false);
    setIsDraggingPan(false);
    setIsDraggingVScale(false);
    setHoverAxisPane(null);
    prevLenRef.current = bars.length;
    prevReviewEndRef.current = reviewEndIndex;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Center the chart on the [trainingStartIndex, reviewEndIndex] range when entering review mode
  useEffect(() => {
    if (reviewEndIndex !== null && prevReviewEndRef.current === null && bars.length > 0) {
      const clampedVis = Math.max(MIN_VISIBLE, Math.min(MAX_VISIBLE, visibleCount));
      const rangeCenter = Math.floor((trainingStartIndex + reviewEndIndex) / 2);
      const defaultStartSlot = Math.max(0, bars.length - clampedVis);
      const desiredStartSlot = rangeCenter - Math.floor(clampedVis / 2);
      const minOffset = defaultStartSlot - (bars.length - 1);
      const maxOffset = defaultStartSlot + (clampedVis - 1);
      const nextOffset = Math.max(
        minOffset,
        Math.min(maxOffset, defaultStartSlot - desiredStartSlot)
      );
      setRightOffset(nextOffset);
      prevLenRef.current = bars.length;
    }
    prevReviewEndRef.current = reviewEndIndex;
  }, [reviewEndIndex, trainingStartIndex, bars.length, visibleCount]);

  // When a new day arrives during training, snap back to latest bar if user wasn't far away
  useEffect(() => {
    if (reviewEndIndex === null && bars.length > prevLenRef.current) {
      if (Math.abs(rightOffset) <= 3) {
        setRightOffset(0);
      }
    }
    prevLenRef.current = bars.length;
  }, [bars.length, rightOffset, reviewEndIndex]);

  // Reset rightOffset if focusBarIndex is requested
  useEffect(() => {
    if (focusBarIndex !== null && bars.length > 0) {
      const clampedVis = Math.max(MIN_VISIBLE, Math.min(MAX_VISIBLE, visibleCount));
      const defaultStartSlot = Math.max(0, bars.length - clampedVis);
      const half = Math.floor(clampedVis / 2);
      const desiredEnd = Math.min(bars.length - 1, focusBarIndex + half);
      const desiredStartSlot = desiredEnd - clampedVis + 1;
      const minOffset = defaultStartSlot - (bars.length - 1);
      const maxOffset = defaultStartSlot + (clampedVis - 1);
      const offset = Math.max(minOffset, Math.min(maxOffset, defaultStartSlot - desiredStartSlot));
      setRightOffset(offset);
      setHoverIdx(focusBarIndex);
      if (onFocusHandled) {
        const timer = window.setTimeout(onFocusHandled, 120);
        return () => window.clearTimeout(timer);
      }
    }
  }, [focusBarIndex, bars.length, visibleCount, onFocusHandled]);

  // Synchronous initial measurement + ResizeObserver/orientationchange/visualViewport sync
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      if (w > 0 && h > 0) {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };

    measure();

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w > 0 && h > 0) {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });
    observer.observe(el);

    const onWindowResize = () => {
      window.requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onWindowResize);
    window.addEventListener('orientationchange', onWindowResize);
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', onWindowResize);
    }

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('orientationchange', onWindowResize);
      if (vv) {
        vv.removeEventListener('resize', onWindowResize);
      }
    };
  }, []);

  // Compute clamped visible slice indices (allow panning past both ends while keeping >= 1 bar visible)
  const view = useMemo(() => {
    const total = bars.length;
    const clampedVis = Math.max(MIN_VISIBLE, Math.min(MAX_VISIBLE, visibleCount));
    if (total === 0) {
      return {
        startSlot: 0,
        startIdx: 0,
        endIdx: -1,
        count: 0,
        minOffset: 0,
        maxOffset: 0,
        clampedVis,
      };
    }
    const defaultStartSlot = Math.max(0, total - clampedVis);
    const minOffset = defaultStartSlot - (total - 1);
    const maxOffset = defaultStartSlot + (clampedVis - 1);
    const clampedOffset = Math.max(minOffset, Math.min(maxOffset, rightOffset));
    const startSlot = defaultStartSlot - clampedOffset;
    const startIdx = Math.max(0, startSlot);
    const endIdx = Math.min(total - 1, startSlot + clampedVis - 1);
    return {
      startSlot,
      startIdx,
      endIdx,
      count: Math.max(0, endIdx - startIdx + 1),
      minOffset,
      maxOffset,
      clampedVis,
    };
  }, [bars.length, visibleCount, rightOffset]);

  // Index trades by barIndex for fast rendering
  const tradesByBar = useMemo(() => {
    const map = new Map<number, TradeRecord[]>();
    for (const t of trades) {
      const list = map.get(t.barIndex) ?? [];
      list.push(t);
      map.set(t.barIndex, list);
    }
    return map;
  }, [trades]);

  // Palette based on theme (A-share convention: Red = Up, Green = Down)
  const palette = useMemo(() => {
    if (isDark) {
      return {
        bg: '#0d1117',
        grid: 'rgba(148, 163, 184, 0.08)',
        border: 'rgba(148, 163, 184, 0.16)',
        axisText: '#8b949e',
        textPrimary: '#e6edf3',
        textMuted: '#7d8590',
        up: '#e5484d',
        down: '#20b27c',
        doji: '#94a3b8',
        crosshair: 'rgba(203, 213, 225, 0.45)',
        tagBg: '#1f2937',
        tagText: '#f8fafc',
        costLine: '#f59e0b',
        priceLine: '#60a5fa',
        boundaryLine: 'rgba(96, 165, 250, 0.5)',
        reviewOverlay: 'rgba(59, 130, 246, 0.04)',
        volMa5: '#f59e0b',
        volMa10: '#38bdf8',
        dif: '#e2e8f0',
        dea: '#f59e0b',
        k: '#e2e8f0',
        d: '#f59e0b',
        j: '#e879f9',
      };
    }
    return {
      bg: '#ffffff',
      grid: 'rgba(15, 23, 42, 0.06)',
      border: 'rgba(15, 23, 42, 0.12)',
      axisText: '#64748b',
      textPrimary: '#0f172a',
      textMuted: '#64748b',
      up: '#dc2626',
      down: '#059669',
      doji: '#64748b',
      crosshair: 'rgba(71, 85, 105, 0.45)',
      tagBg: '#0f172a',
      tagText: '#f8fafc',
      costLine: '#d97706',
      priceLine: '#2563eb',
      boundaryLine: 'rgba(37, 99, 235, 0.45)',
      reviewOverlay: 'rgba(37, 99, 235, 0.035)',
      volMa5: '#d97706',
      volMa10: '#0284c7',
      dif: '#0f172a',
      dea: '#d97706',
      k: '#0f172a',
      d: '#d97706',
      j: '#a21caf',
    };
  }, [isDark]);

  // Responsive right price axis width based on formatted price magnitude
  const rightAxisW = useMemo(() => {
    let maxMag = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (b.high > maxMag) maxMag = b.high;
    }
    if (avgCost !== null && avgCost > maxMag) maxMag = avgCost;
    if (maxMag <= 0) return DEFAULT_RIGHT_AXIS_W;
    const len = formatPrice(maxMag).length;
    if (len >= 8) return 82;
    if (len === 7) return 74;
    if (len === 6) return 68;
    return 62;
  }, [bars, avgCost]);

  // Compute pane vertical layout (guarantee LEFT_PAD + plotW + rightAxisW <= size.width)
  const layout = useMemo(() => {
    const effectiveRightW =
      size.width > 0 ? Math.min(rightAxisW, Math.max(48, Math.floor(size.width * 0.28))) : rightAxisW;
    const plotW = Math.max(0, size.width - LEFT_PAD - effectiveRightW);
    const totalH = Math.max(0, size.height - BOTTOM_AXIS_H);

    const hasVol = settings.showVolume;
    const hasMacd = settings.showMACD;
    const hasKdj = settings.showKDJ;

    let mainRatio = 1;
    let volRatio = hasVol ? 0.16 : 0;
    let macdRatio = hasMacd ? (hasKdj ? 0.17 : 0.24) : 0;
    let kdjRatio = hasKdj ? (hasMacd ? 0.17 : 0.24) : 0;

    mainRatio = 1 - volRatio - macdRatio - kdjRatio;

    let cursorY = 0;
    const panes: Record<'main' | 'vol' | 'macd' | 'kdj', PaneRect | null> = {
      main: null,
      vol: null,
      macd: null,
      kdj: null,
    };

    const mainH = Math.floor(totalH * mainRatio);
    panes.main = { top: cursorY, height: mainH, bottom: cursorY + mainH, label: 'MAIN' };
    cursorY += mainH;

    if (hasVol) {
      const h = Math.floor(totalH * volRatio);
      panes.vol = { top: cursorY, height: h, bottom: cursorY + h, label: 'VOL' };
      cursorY += h;
    }
    if (hasMacd) {
      const h = Math.floor(totalH * macdRatio);
      panes.macd = { top: cursorY, height: h, bottom: cursorY + h, label: 'MACD' };
      cursorY += h;
    }
    if (hasKdj) {
      const h = totalH - cursorY;
      panes.kdj = { top: cursorY, height: h, bottom: totalH, label: 'KDJ' };
    } else if (panes.macd) {
      panes.macd.height = totalH - panes.macd.top;
      panes.macd.bottom = totalH;
    } else if (panes.vol) {
      panes.vol.height = totalH - panes.vol.top;
      panes.vol.bottom = totalH;
    } else if (panes.main) {
      panes.main.height = totalH;
      panes.main.bottom = totalH;
    }

    const isCompactHeader = plotW > 0 && plotW < 760;
    const mainTopPad = isCompactHeader ? (plotW < 360 ? 54 : 44) : 28;

    return { plotW, totalH, rightAxisW: effectiveRightW, isCompactHeader, mainTopPad, panes };
  }, [size.width, size.height, rightAxisW, settings.showVolume, settings.showMACD, settings.showKDJ]);

  // Draw the entire synchronized chart
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (size.width <= 0 || size.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const pixelW = Math.max(1, Math.round(size.width * dpr));
    const pixelH = Math.max(1, Math.round(size.height * dpr));
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
    ctx.setTransform(pixelW / size.width, 0, 0, pixelH / size.height, 0, 0);

    // Clear canvas
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, size.width, size.height);

    if (view.count === 0 || !layout.panes.main || layout.plotW <= 20 || layout.totalH <= 40) return;

    const dprX = pixelW / size.width;
    const dprY = pixelH / size.height;
    const { plotW, totalH, rightAxisW: axisW, panes } = layout;
    const axisLabelMaxW = Math.max(24, axisW - 10);
    const axisBadgeTextMaxW = Math.max(24, axisW - 10);
    const mainPane = layout.panes.main;
    const slotCount = Math.max(1, view.clampedVis);
    const stepX = plotW / slotCount;
    const xAt = (globalIdx: number) =>
      LEFT_PAD + (globalIdx - view.startSlot + 0.5) * stepX;

    // Integer device-pixel bar geometry so wicks are ALWAYS dead-center inside bodies at any zoom/DPR
    const wickPx = Math.max(1, Math.round(dprX));
    const wickOffsetPx = Math.floor(wickPx / 2);
    const rawBodyPx = Math.max(
      wickPx,
      Math.min(Math.round(38 * dprX), Math.floor(stepX * 0.72 * dprX))
    );
    const bodyPx = rawBodyPx > wickPx && rawBodyPx % 2 !== wickPx % 2 ? rawBodyPx - 1 : rawBodyPx;
    const bodyOffsetPx = Math.floor(bodyPx / 2);
    const rawHistPx = Math.max(
      wickPx,
      Math.min(Math.round(14 * dprX), Math.floor(stepX * 0.5 * dprX))
    );
    const histPx = rawHistPx > wickPx && rawHistPx % 2 !== wickPx % 2 ? rawHistPx - 1 : rawHistPx;
    const histOffsetPx = Math.floor(histPx / 2);
    const xCenterPx = (globalIdx: number) => Math.round(xAt(globalIdx) * dprX);
    const xSnap = (globalIdx: number) => (xCenterPx(globalIdx) - wickOffsetPx + wickPx / 2) / dprX;

    // 1. Subtle shade for post-training future bars in Review mode
    if (reviewEndIndex !== null && reviewEndIndex < view.endIdx) {
      const xStart =
        reviewEndIndex < view.startIdx
          ? xAt(view.startIdx) - stepX / 2
          : xAt(reviewEndIndex) + stepX / 2;
      const xEnd = xAt(view.endIdx) + stepX / 2;
      ctx.fillStyle = palette.reviewOverlay;
      ctx.fillRect(xStart, 0, Math.max(0, xEnd - xStart), totalH);
    }

    // 2. Vertical date gridlines & bottom X-axis labels
    const isIntraday = bars.length > 0 && bars[0].date.length > 10;
    const maxLabels = Math.max(2, Math.floor(plotW / (isIntraday ? 124 : 110)));
    const labelStep = Math.max(1, Math.ceil(slotCount / maxLabels));
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = view.startIdx; i <= view.endIdx; i++) {
      if ((i - view.startIdx) % labelStep === 0 || i === view.endIdx) {
        if (i !== view.endIdx && view.endIdx - i < labelStep * 0.45) continue;
        const x = xSnap(i);
        ctx.strokeStyle = palette.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, totalH);
        ctx.stroke();

        const rawDate = bars[i].date;
        const dateLabel = blindMode
          ? `D${i - trainingStartIndex + 1}`
          : rawDate.length > 10
          ? rawDate.slice(5, 16)
          : rawDate.slice(2);
        const displayLabel =
          blindMode && i < trainingStartIndex ? `H${trainingStartIndex - i}` : dateLabel;
        const halfPad = isIntraday ? 40 : 30;
        ctx.fillStyle = palette.axisText;
        ctx.fillText(
          displayLabel,
          Math.max(halfPad, Math.min(LEFT_PAD + plotW - halfPad, x)),
          totalH + BOTTOM_AXIS_H / 2
        );
      }
    }

    // Review end boundary line
    if (
      reviewEndIndex !== null &&
      reviewEndIndex >= view.startIdx &&
      reviewEndIndex <= view.endIdx
    ) {
      const bx = xAt(reviewEndIndex) + stepX / 2;
      ctx.save();
      ctx.strokeStyle = palette.costLine;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx, totalH);
      ctx.stroke();
      ctx.restore();
    }

    // Active inspection index
    const activeIdx =
      hoverIdx !== null && hoverIdx >= 0 && hoverIdx < bars.length ? hoverIdx : view.endIdx;

    // 3. Draw MAIN K-line pane
    const mainTopPad = layout.mainTopPad;
    const mainBottomPad = 22;
    const mainInnerH = Math.max(40, mainPane.height - mainTopPad - mainBottomPad);

    let minPrice: number;
    let maxPrice: number;
    if (manualRanges.main) {
      minPrice = manualRanges.main.min;
      maxPrice = manualRanges.main.max;
    } else {
      minPrice = Infinity;
      maxPrice = -Infinity;
      for (let i = view.startIdx; i <= view.endIdx; i++) {
        const b = bars[i];
        if (b.low < minPrice) minPrice = b.low;
        if (b.high > maxPrice) maxPrice = b.high;
        for (const ma of settings.mas) {
          if (!ma.enabled) continue;
          const val = indicators.maSeries[ma.id]?.[i];
          if (val !== null && val !== undefined) {
            if (val < minPrice) minPrice = val;
            if (val > maxPrice) maxPrice = val;
          }
        }
      }
      if (avgCost !== null && avgCost > 0) {
        // Only stretch gently if avgCost is reasonably close (within 35%)
        if (avgCost >= minPrice * 0.65 && avgCost <= maxPrice * 1.35) {
          minPrice = Math.min(minPrice, avgCost);
          maxPrice = Math.max(maxPrice, avgCost);
        }
      }
      if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
        minPrice = 0;
        maxPrice = 100;
      }
      const priceSpan = Math.max(0.01, maxPrice - minPrice);
      minPrice -= priceSpan * 0.06;
      maxPrice += priceSpan * 0.06;
    }
    lastRangesRef.current.main = { min: minPrice, max: maxPrice };
    const yPrice = (p: number) =>
      mainPane.top + mainTopPad + ((maxPrice - p) / (maxPrice - minPrice)) * mainInnerH;

    // Horizontal gridlines & right price axis
    const priceTicks = 5;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '11px "JetBrains Mono", monospace';
    for (let t = 0; t <= priceTicks; t++) {
      const p = minPrice + ((maxPrice - minPrice) * t) / priceTicks;
      const y = Math.round(yPrice(p)) + 0.5;
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LEFT_PAD, y);
      ctx.lineTo(LEFT_PAD + plotW, y);
      ctx.stroke();

      ctx.fillStyle = palette.axisText;
      ctx.fillText(formatPrice(p), LEFT_PAD + plotW + 6, y, axisLabelMaxW);
    }

    // Clip MAs, candlesticks, and trade markers strictly to main pane plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(LEFT_PAD, mainPane.top, plotW, mainPane.height);
    ctx.clip();

    // Draw Moving Averages
    for (const ma of settings.mas) {
      if (!ma.enabled) continue;
      const series = indicators.maSeries[ma.id];
      if (!series) continue;
      ctx.beginPath();
      ctx.strokeStyle = ma.color;
      ctx.lineWidth = 1.35;
      let started = false;
      for (let i = view.startIdx; i <= view.endIdx; i++) {
        const val = series[i];
        if (val === null || val === undefined) continue;
        const x = xSnap(i);
        const y = yPrice(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // Draw Candlesticks (pure device-pixel rect fills for razor-sharp aligned wicks & bodies)
    const minBodyPx = Math.max(1, Math.round(dprY));
    const getBarColor = (i: number) => {
      const b = bars[i];
      const isUp = b.close > b.open;
      const isFlat = b.close === b.open;
      const prevClose = i > 0 ? bars[i - 1].close : b.open;
      return isFlat
        ? b.close >= prevClose
          ? palette.up
          : palette.down
        : isUp
        ? palette.up
        : palette.down;
    };

    if (focusBarIndex !== null && focusBarIndex >= view.startIdx && focusBarIndex <= view.endIdx) {
      const fx = xSnap(focusBarIndex);
      ctx.fillStyle = isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.18)';
      ctx.fillRect(fx - stepX / 2, mainPane.top, stepX, totalH - mainPane.top);
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = view.startIdx; i <= view.endIdx; i++) {
      const b = bars[i];
      const cxPx = xCenterPx(i);
      const color = getBarColor(i);
      const topPx = Math.round(yPrice(b.high) * dprY);
      const botPx = Math.round(yPrice(b.low) * dprY);
      const y1Px = Math.round(yPrice(b.open) * dprY);
      const y2Px = Math.round(yPrice(b.close) * dprY);
      const bodyTopPx = Math.min(y1Px, y2Px);
      const bodyHPx = Math.max(minBodyPx, Math.abs(y2Px - y1Px));

      ctx.fillStyle = color;
      // Wick (exact center column)
      ctx.fillRect(cxPx - wickOffsetPx, topPx, wickPx, Math.max(1, botPx - topPx));
      // Body (same odd/even parity as wickPx -> exact symmetric alignment)
      ctx.fillRect(cxPx - bodyOffsetPx, bodyTopPx, bodyPx, bodyHPx);
    }
    ctx.restore();

    for (let i = view.startIdx; i <= view.endIdx; i++) {
      const x = xSnap(i);
      const yHigh = yPrice(bars[i].high);
      const yLow = yPrice(bars[i].low);

      // Draw trade markers (B / S)
      const barTrades = tradesByBar.get(i);
      if (barTrades && barTrades.length > 0) {
        for (let k = 0; k < barTrades.length; k++) {
          const t = barTrades[k];
          const isBuy = t.side === 'buy';
          const rawMarkerY = isBuy
            ? yLow + 13 + k * 15
            : yHigh - 13 - k * 15;
          const markerY = manualRanges.main
            ? rawMarkerY
            : isBuy
            ? Math.min(mainPane.bottom - 10, rawMarkerY)
            : Math.max(mainPane.top + mainTopPad + 6, rawMarkerY);
          ctx.fillStyle = isBuy ? palette.up : palette.down;
          ctx.beginPath();
          if (isBuy) {
            ctx.moveTo(x, markerY - 6);
            ctx.lineTo(x - 5.5, markerY + 4);
            ctx.lineTo(x + 5.5, markerY + 4);
          } else {
            ctx.moveTo(x, markerY + 6);
            ctx.lineTo(x - 5.5, markerY - 4);
            ctx.lineTo(x + 5.5, markerY - 4);
          }
          ctx.closePath();
          ctx.fill();

          ctx.font = 'bold 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isBuy ? palette.up : palette.down;
          ctx.fillText(isBuy ? 'B' : 'S', x, isBuy ? markerY + 11 : markerY - 11);
        }
      }
    }
    ctx.restore();

    // Training start marker pinned to the bottom strip of the main K-line pane (never overlaps candles)
    if (trainingStartIndex >= view.startIdx && trainingStartIndex <= view.endIdx) {
      const sx = xSnap(trainingStartIndex);

      ctx.save();
      const labelText = '起点';
      ctx.font = 'bold 10px "JetBrains Mono", "PingFang SC", "Microsoft YaHei", sans-serif';
      const pillW = Math.max(30, ctx.measureText(labelText).width + 10);
      const pillH = 15;
      const pillX = Math.max(LEFT_PAD, Math.min(LEFT_PAD + plotW - pillW, sx - pillW / 2));
      const pillY = mainPane.bottom - pillH - 2;
      const pointerX = Math.max(pillX + 4, Math.min(pillX + pillW - 4, sx));
      const radius = 3;

      // Solid soft-tinted pill so moving averages behind it do not bleed through
      ctx.fillStyle = isDark ? '#142238' : '#eff6ff';
      ctx.strokeStyle = palette.boundaryLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pillX + radius, pillY);
      ctx.lineTo(pillX + pillW - radius, pillY);
      ctx.quadraticCurveTo(pillX + pillW, pillY, pillX + pillW, pillY + radius);
      ctx.lineTo(pillX + pillW, pillY + pillH - radius);
      ctx.quadraticCurveTo(pillX + pillW, pillY + pillH, pillX + pillW - radius, pillY + pillH);
      ctx.lineTo(pillX + radius, pillY + pillH);
      ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - radius);
      ctx.lineTo(pillX, pillY + radius);
      ctx.quadraticCurveTo(pillX, pillY, pillX + radius, pillY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Tiny upward pointer triangle aimed at the starting K-line
      ctx.fillStyle = palette.priceLine;
      ctx.beginPath();
      ctx.moveTo(pointerX, pillY - 4);
      ctx.lineTo(pointerX - 3.5, pillY);
      ctx.lineTo(pointerX + 3.5, pillY);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = palette.priceLine;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }

    // Avg cost horizontal dashed line (only when holding)
    const priceLineMinY = mainPane.top + Math.max(8, mainTopPad - 6);
    if (avgCost !== null && avgCost > 0 && avgCost >= minPrice && avgCost <= maxPrice) {
      const cy = Math.round(yPrice(avgCost)) + 0.5;
      if (cy >= priceLineMinY && cy <= mainPane.bottom - 8) {
        ctx.save();
        ctx.strokeStyle = palette.costLine;
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(LEFT_PAD, cy);
        ctx.lineTo(LEFT_PAD + plotW, cy);
        ctx.stroke();
        ctx.restore();

        // Axis badge for cost
        ctx.fillStyle = palette.costLine;
        ctx.fillRect(LEFT_PAD + plotW + 2, cy - 8, axisW - 4, 16);
        ctx.fillStyle = '#0d1117';
        ctx.font = 'bold 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatPrice(avgCost), LEFT_PAD + plotW + 6, cy, axisBadgeTextMaxW);
      }
    }

    // Last visible close dashed line
    const latestBar = bars[bars.length - 1];
    const ly = Math.round(yPrice(latestBar.close)) + 0.5;
    if (ly >= priceLineMinY && ly <= mainPane.bottom - 8) {
      ctx.save();
      ctx.strokeStyle = palette.priceLine;
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LEFT_PAD, ly);
      ctx.lineTo(LEFT_PAD + plotW, ly);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = palette.priceLine;
      ctx.fillRect(LEFT_PAD + plotW + 2, ly - 8, axisW - 4, 16);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(latestBar.close), LEFT_PAD + plotW + 6, ly, axisBadgeTextMaxW);
    }

    // Top-left MA readout strip inside main pane (clipped strictly to plot area)
    ctx.save();
    ctx.beginPath();
    ctx.rect(LEFT_PAD, mainPane.top, plotW, 24);
    ctx.clip();
    let lx = LEFT_PAD + 4;
    ctx.font = layout.isCompactHeader
      ? '10px "JetBrains Mono", monospace'
      : '11px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const maGap = layout.isCompactHeader ? 8 : 10;
    for (const ma of settings.mas) {
      if (!ma.enabled) continue;
      const val = indicators.maSeries[ma.id]?.[activeIdx];
      const prefix = ma.type === 'EMA' ? `EMA${ma.period}` : `MA${ma.period}`;
      const text = `${prefix}:${val !== null && val !== undefined ? formatPrice(val) : '--'}`;
      const textW = ctx.measureText(text).width;
      if (lx > LEFT_PAD + 4 && lx + textW > LEFT_PAD + plotW - 4) break;
      ctx.fillStyle = ma.color;
      ctx.fillText(text, lx, mainPane.top + (layout.isCompactHeader ? 7 : 8));
      lx += textW + maGap;
    }
    ctx.restore();

    // Pane separator line
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mainPane.bottom + 0.5);
    ctx.lineTo(size.width, mainPane.bottom + 0.5);
    ctx.stroke();

    // 4. Draw VOLUME pane
    if (panes.vol) {
      const vp = panes.vol;
      const vTopPad = 20;
      const vInnerH = Math.max(20, vp.height - vTopPad - 4);
      let maxVol = 1;
      for (let i = view.startIdx; i <= view.endIdx; i++) {
        maxVol = Math.max(
          maxVol,
          bars[i].volume,
          indicators.volMa5[i] ?? 0,
          indicators.volMa10[i] ?? 0
        );
      }
      const yVol = (v: number) => vp.bottom - 4 - (v / maxVol) * vInnerH;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const volBasePx = Math.round((vp.bottom - 4) * dprY);
      for (let i = view.startIdx; i <= view.endIdx; i++) {
        const b = bars[i];
        const cxPx = xCenterPx(i);
        const prevClose = i > 0 ? bars[i - 1].close : b.open;
        const isUp = b.close > b.open || (b.close === b.open && b.close >= prevClose);
        const hPx = Math.max(1, Math.round((b.volume / maxVol) * vInnerH * dprY));
        ctx.fillStyle = isUp ? `${palette.up}cc` : `${palette.down}cc`;
        ctx.fillRect(cxPx - bodyOffsetPx, volBasePx - hPx, bodyPx, hPx);
      }
      ctx.restore();

      // VOL MA5 & MA10
      const drawVolLine = (series: (number | null)[], color: string) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.1;
        let started = false;
        for (let i = view.startIdx; i <= view.endIdx; i++) {
          const val = series[i];
          if (val === null) continue;
          const x = xSnap(i);
          const y = yVol(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };
      drawVolLine(indicators.volMa5, palette.volMa5);
      drawVolLine(indicators.volMa10, palette.volMa10);

      // Axis label
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = palette.axisText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(formatVolume(maxVol), LEFT_PAD + plotW + 6, vp.top + vTopPad, axisLabelMaxW);

      // Top-left readout (clipped strictly to plot area)
      const subReadoutFont = layout.isCompactHeader
        ? plotW < 360
          ? '9px "JetBrains Mono", monospace'
          : '10px "JetBrains Mono", monospace'
        : '11px "JetBrains Mono", monospace';
      const subReadoutGap = layout.isCompactHeader ? (plotW < 360 ? 6 : 8) : 10;
      const subReadoutY = vp.top + (layout.isCompactHeader ? 6 : 5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT_PAD, vp.top, plotW, 20);
      ctx.clip();
      const aVol = bars[activeIdx]?.volume ?? 0;
      const aV5 = indicators.volMa5[activeIdx];
      const aV10 = indicators.volMa10[activeIdx];
      let vx = LEFT_PAD + 4;
      ctx.font = subReadoutFont;
      const vTxt = `VOL:${formatVolume(aVol)}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(vTxt, vx, subReadoutY);
      vx += ctx.measureText(vTxt).width + subReadoutGap;

      const m5Txt = `MA5:${formatVolume(aV5)}`;
      ctx.fillStyle = palette.volMa5;
      ctx.fillText(m5Txt, vx, subReadoutY);
      vx += ctx.measureText(m5Txt).width + subReadoutGap;

      const m10Txt = `MA10:${formatVolume(aV10)}`;
      ctx.fillStyle = palette.volMa10;
      ctx.fillText(m10Txt, vx, subReadoutY);
      ctx.restore();

      ctx.strokeStyle = palette.border;
      ctx.beginPath();
      ctx.moveTo(0, vp.bottom + 0.5);
      ctx.lineTo(size.width, vp.bottom + 0.5);
      ctx.stroke();
    }

    // 5. Draw MACD pane
    if (panes.macd) {
      const mp = panes.macd;
      const topPad = 20;
      const botPad = 6;
      const innerH = Math.max(24, mp.height - topPad - botPad);

      let minMacd: number;
      let maxMacd: number;
      if (manualRanges.macd) {
        minMacd = manualRanges.macd.min;
        maxMacd = manualRanges.macd.max;
      } else {
        let maxAbs = 0.01;
        for (let i = view.startIdx; i <= view.endIdx; i++) {
          const pt = indicators.macd[i];
          if (!pt) continue;
          maxAbs = Math.max(
            maxAbs,
            Math.abs(pt.dif ?? 0),
            Math.abs(pt.dea ?? 0),
            Math.abs(pt.macd ?? 0)
          );
        }
        maxAbs = Math.max(0.0001, maxAbs * 1.12);
        minMacd = -maxAbs;
        maxMacd = maxAbs;
      }
      lastRangesRef.current.macd = { min: minMacd, max: maxMacd };
      const yMacd = (v: number) => mp.top + topPad + ((maxMacd - v) / (maxMacd - minMacd)) * innerH;
      const zeroY = Math.round(yMacd(0)) + 0.5;

      // Zero line (only draw when inside visible pane range)
      if (zeroY >= mp.top + topPad - 2 && zeroY <= mp.bottom - botPad + 2) {
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(LEFT_PAD, zeroY);
        ctx.lineTo(LEFT_PAD + plotW, zeroY);
        ctx.stroke();
      }

      // Clip MACD histogram & lines to MACD pane
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT_PAD, mp.top + topPad - 2, plotW, innerH + 4);
      ctx.clip();

      // MACD Histogram bars (device-pixel snapped to the same column center as K-lines)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const zeroPx = Math.round(zeroY * dprY);
      for (let i = view.startIdx; i <= view.endIdx; i++) {
        const val = indicators.macd[i]?.macd ?? 0;
        const cxPx = xCenterPx(i);
        const yPx = Math.round(yMacd(val) * dprY);
        const topPx = Math.min(zeroPx, yPx);
        const hPx = Math.max(1, Math.abs(yPx - zeroPx));
        ctx.fillStyle = val >= 0 ? palette.up : palette.down;
        ctx.fillRect(cxPx - histOffsetPx, topPx, histPx, hPx);
      }
      ctx.restore();

      // DIF & DEA lines
      const drawMacdLine = (field: 'dif' | 'dea', color: string) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        let started = false;
        for (let i = view.startIdx; i <= view.endIdx; i++) {
          const val = indicators.macd[i]?.[field];
          if (val === null || val === undefined) continue;
          const x = xSnap(i);
          const y = yMacd(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };
      drawMacdLine('dif', palette.dif);
      drawMacdLine('dea', palette.dea);
      ctx.restore();

      // Right axis ticks
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = palette.axisText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(maxMacd.toFixed(2), LEFT_PAD + plotW + 6, mp.top + topPad + 2, axisLabelMaxW);
      if (zeroY >= mp.top + topPad + 8 && zeroY <= mp.bottom - botPad - 8) {
        ctx.fillText('0.00', LEFT_PAD + plotW + 6, zeroY, axisLabelMaxW);
      }
      ctx.fillText(minMacd.toFixed(2), LEFT_PAD + plotW + 6, mp.bottom - botPad - 2, axisLabelMaxW);

      // Top-left readout (clipped strictly to plot area)
      const macdReadoutFont = layout.isCompactHeader
        ? plotW < 360
          ? '9px "JetBrains Mono", monospace'
          : '10px "JetBrains Mono", monospace'
        : '11px "JetBrains Mono", monospace';
      const macdReadoutGap = layout.isCompactHeader ? (plotW < 360 ? 6 : 8) : 10;
      const macdReadoutY = mp.top + (layout.isCompactHeader ? 6 : 5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT_PAD, mp.top, plotW, 20);
      ctx.clip();
      const am = indicators.macd[activeIdx];
      let mx = LEFT_PAD + 4;
      ctx.font = macdReadoutFont;
      ctx.textBaseline = 'top';
      const title = `MACD(${settings.macd.fast},${settings.macd.slow},${settings.macd.signal})`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(title, mx, macdReadoutY);
      mx += ctx.measureText(title).width + macdReadoutGap;

      const difTxt = `DIF:${am?.dif !== null && am?.dif !== undefined ? am.dif.toFixed(3) : '--'}`;
      ctx.fillStyle = palette.dif;
      ctx.fillText(difTxt, mx, macdReadoutY);
      mx += ctx.measureText(difTxt).width + macdReadoutGap;

      const deaTxt = `DEA:${am?.dea !== null && am?.dea !== undefined ? am.dea.toFixed(3) : '--'}`;
      ctx.fillStyle = palette.dea;
      ctx.fillText(deaTxt, mx, macdReadoutY);
      mx += ctx.measureText(deaTxt).width + macdReadoutGap;

      const mVal = am?.macd ?? null;
      const mTxt = `MACD:${mVal !== null ? mVal.toFixed(3) : '--'}`;
      ctx.fillStyle = mVal !== null && mVal >= 0 ? palette.up : palette.down;
      ctx.fillText(mTxt, mx, macdReadoutY);
      ctx.restore();

      ctx.strokeStyle = palette.border;
      ctx.beginPath();
      ctx.moveTo(0, mp.bottom + 0.5);
      ctx.lineTo(size.width, mp.bottom + 0.5);
      ctx.stroke();
    }

    // 6. Draw KDJ pane
    if (panes.kdj) {
      const kp = panes.kdj;
      const topPad = 20;
      const botPad = 6;
      const innerH = Math.max(24, kp.height - topPad - botPad);

      let minK: number;
      let maxK: number;
      if (manualRanges.kdj) {
        minK = manualRanges.kdj.min;
        maxK = manualRanges.kdj.max;
      } else {
        minK = 0;
        maxK = 100;
        for (let i = view.startIdx; i <= view.endIdx; i++) {
          const pt = indicators.kdj[i];
          if (!pt) continue;
          if (pt.j !== null) {
            minK = Math.min(minK, pt.j);
            maxK = Math.max(maxK, pt.j);
          }
        }
        const spanK = Math.max(20, maxK - minK);
        minK -= spanK * 0.06;
        maxK += spanK * 0.06;
      }
      lastRangesRef.current.kdj = { min: minK, max: maxK };
      const yKdj = (v: number) => kp.top + topPad + ((maxK - v) / (maxK - minK)) * innerH;

      // Reference lines 20 / 50 / 80 (only draw lines inside visible pane range)
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = palette.grid;
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = palette.axisText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const ref of [20, 50, 80]) {
        const ry = Math.round(yKdj(ref)) + 0.5;
        if (ry < kp.top + topPad - 2 || ry > kp.bottom - botPad + 2) continue;
        ctx.beginPath();
        ctx.moveTo(LEFT_PAD, ry);
        ctx.lineTo(LEFT_PAD + plotW, ry);
        ctx.stroke();
        ctx.fillText(String(ref), LEFT_PAD + plotW + 6, ry, axisLabelMaxW);
      }
      ctx.restore();

      // Clip K/D/J lines strictly to KDJ pane
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT_PAD, kp.top + topPad - 2, plotW, innerH + 4);
      ctx.clip();

      const drawKdjLine = (field: 'k' | 'd' | 'j', color: string) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        let started = false;
        for (let i = view.startIdx; i <= view.endIdx; i++) {
          const val = indicators.kdj[i]?.[field];
          if (val === null || val === undefined) continue;
          const x = xSnap(i);
          const y = yKdj(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };
      drawKdjLine('k', palette.k);
      drawKdjLine('d', palette.d);
      drawKdjLine('j', palette.j);
      ctx.restore();

      // Top-left readout (clipped strictly to plot area)
      const kdjReadoutFont = layout.isCompactHeader
        ? plotW < 360
          ? '9px "JetBrains Mono", monospace'
          : '10px "JetBrains Mono", monospace'
        : '11px "JetBrains Mono", monospace';
      const kdjReadoutGap = layout.isCompactHeader ? (plotW < 360 ? 6 : 8) : 10;
      const kdjReadoutY = kp.top + (layout.isCompactHeader ? 6 : 5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT_PAD, kp.top, plotW, 20);
      ctx.clip();
      const ak = indicators.kdj[activeIdx];
      let kx = LEFT_PAD + 4;
      ctx.font = kdjReadoutFont;
      ctx.textBaseline = 'top';
      const title = `KDJ(${settings.kdj.n},${settings.kdj.m1},${settings.kdj.m2})`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(title, kx, kdjReadoutY);
      kx += ctx.measureText(title).width + kdjReadoutGap;

      const kTxt = `K:${ak?.k !== null && ak?.k !== undefined ? ak.k.toFixed(1) : '--'}`;
      ctx.fillStyle = palette.k;
      ctx.fillText(kTxt, kx, kdjReadoutY);
      kx += ctx.measureText(kTxt).width + kdjReadoutGap;

      const dTxt = `D:${ak?.d !== null && ak?.d !== undefined ? ak.d.toFixed(1) : '--'}`;
      ctx.fillStyle = palette.d;
      ctx.fillText(dTxt, kx, kdjReadoutY);
      kx += ctx.measureText(dTxt).width + kdjReadoutGap;

      const jTxt = `J:${ak?.j !== null && ak?.j !== undefined ? ak.j.toFixed(1) : '--'}`;
      ctx.fillStyle = palette.j;
      ctx.fillText(jTxt, kx, kdjReadoutY);
      ctx.restore();

      ctx.strokeStyle = palette.border;
      ctx.beginPath();
      ctx.moveTo(0, kp.bottom + 0.5);
      ctx.lineTo(size.width, kp.bottom + 0.5);
      ctx.stroke();
    }

    // 7. Right axis vertical divider
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LEFT_PAD + plotW + 0.5, 0);
    ctx.lineTo(LEFT_PAD + plotW + 0.5, totalH);
    ctx.stroke();

    // Bottom axis top divider
    ctx.beginPath();
    ctx.moveTo(0, totalH + 0.5);
    ctx.lineTo(size.width, totalH + 0.5);
    ctx.stroke();

    // 8. Synchronized crosshair overlay
    if (hoverIdx !== null && hoverIdx >= view.startIdx && hoverIdx <= view.endIdx) {
      const cx = xSnap(hoverIdx);
      ctx.save();
      ctx.strokeStyle = palette.crosshair;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, totalH);
      ctx.stroke();

      if (hoverY !== null && hoverY >= 0 && hoverY <= totalH) {
        const cy = Math.round(hoverY) + 0.5;
        ctx.beginPath();
        ctx.moveTo(LEFT_PAD, cy);
        ctx.lineTo(LEFT_PAD + plotW, cy);
        ctx.stroke();

        // Price tag if inside main pane
        if (hoverY >= mainPane.top + mainTopPad && hoverY <= mainPane.bottom - mainBottomPad) {
          const hoveredPrice =
            maxPrice - ((hoverY - mainPane.top - mainTopPad) / mainInnerH) * (maxPrice - minPrice);
          ctx.setLineDash([]);
          ctx.fillStyle = palette.tagBg;
          ctx.fillRect(LEFT_PAD + plotW + 2, cy - 9, axisW - 4, 18);
          ctx.fillStyle = palette.tagText;
          ctx.font = '11px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(formatPrice(hoveredPrice), LEFT_PAD + plotW + 6, cy, axisBadgeTextMaxW);
        }
      }

      // Bottom date tag
      const hDate = blindMode
        ? hoverIdx < trainingStartIndex
          ? `历史-${trainingStartIndex - hoverIdx}`
          : `第${hoverIdx - trainingStartIndex + 1}日`
        : bars[hoverIdx].date;
      ctx.setLineDash([]);
      const tagW = Math.max(66, ctx.measureText(hDate).width + 14);
      const tagX = Math.max(4, Math.min(LEFT_PAD + plotW - tagW, cx - tagW / 2));
      ctx.fillStyle = palette.tagBg;
      ctx.fillRect(tagX, totalH + 3, tagW, BOTTOM_AXIS_H - 6);
      ctx.fillStyle = palette.tagText;
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hDate, tagX + tagW / 2, totalH + BOTTOM_AXIS_H / 2);

      ctx.restore();
    }
  }, [
    bars,
    indicators,
    settings,
    tradesByBar,
    avgCost,
    palette,
    size,
    view,
    layout,
    hoverIdx,
    hoverY,
    blindMode,
    trainingStartIndex,
    reviewEndIndex,
    focusBarIndex,
    isDark,
    manualRanges,
  ]);

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  // Exit crosshair mode via Escape key
  useEffect(() => {
    if (!crosshairMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      clearHideTimer();
      setCrosshairMode(false);
      setHoverIdx(null);
      setHoverY(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [crosshairMode]);

  const setCrosshairAtLocal = (x: number, y: number): boolean => {
    if (x < LEFT_PAD || x > LEFT_PAD + layout.plotW || y < 0 || y > layout.totalH || view.count === 0) {
      setHoverIdx(null);
      setHoverY(null);
      return false;
    }
    const stepX = layout.plotW / Math.max(1, view.clampedVis);
    const localIdx = Math.floor((x - LEFT_PAD) / stepX);
    const globalIdx = view.startSlot + localIdx;
    if (globalIdx < view.startIdx || globalIdx > view.endIdx) {
      setHoverIdx(null);
      setHoverY(null);
      return false;
    }
    setHoverIdx(globalIdx);
    setHoverY(y);
    return true;
  };

  const getScalePaneAt = (x: number, y: number): VerticalPaneKey | null => {
    if (x < LEFT_PAD + layout.plotW || x > size.width) return null;
    const { panes } = layout;
    if (panes.main && y >= panes.main.top && y < panes.main.bottom) return 'main';
    if (panes.macd && y >= panes.macd.top && y < panes.macd.bottom) return 'macd';
    if (panes.kdj && y >= panes.kdj.top && y < panes.kdj.bottom) return 'kdj';
    return null;
  };

  const getPlotPaneAt = (
    x: number,
    y: number
  ): { pane: VerticalPaneKey; innerH: number } | null => {
    if (x < LEFT_PAD || x > LEFT_PAD + layout.plotW) return null;
    const { panes } = layout;
    if (panes.main && y >= panes.main.top && y < panes.main.bottom) {
      return {
        pane: 'main',
        innerH: Math.max(40, panes.main.height - layout.mainTopPad - 22),
      };
    }
    if (panes.macd && y >= panes.macd.top && y < panes.macd.bottom) {
      return { pane: 'macd', innerH: Math.max(24, panes.macd.height - 26) };
    }
    if (panes.kdj && y >= panes.kdj.top && y < panes.kdj.bottom) {
      return { pane: 'kdj', innerH: Math.max(24, panes.kdj.height - 26) };
    }
    return null;
  };

  // Track mouse movement globally while dragging a vertical price/indicator axis
  useEffect(() => {
    if (!isDraggingVScale) return;
    const onWindowMove = (e: MouseEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !vDragState.current.active) return;
      const rect = canvas.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const dy = y - vDragState.current.startY;
      const { pane, startRange } = vDragState.current;
      if (Math.abs(dy) < 2) return;
      const nextRange = scaleVerticalRange(startRange, Math.exp(-dy / 160), pane);
      setManualRanges((prev) => {
        const cur = prev[pane];
        if (cur && cur.min === nextRange.min && cur.max === nextRange.max) return prev;
        return { ...prev, [pane]: nextRange };
      });
    };
    const onWindowUp = () => {
      vDragState.current.active = false;
      setIsDraggingVScale(false);
    };
    window.addEventListener('mousemove', onWindowMove);
    window.addEventListener('mouseup', onWindowUp);
    return () => {
      window.removeEventListener('mousemove', onWindowMove);
      window.removeEventListener('mouseup', onWindowUp);
    };
  }, [isDraggingVScale]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (vDragState.current.active) return;
    clearHideTimer();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const axisPane = getScalePaneAt(x, y);
    if (axisPane !== hoverAxisPane) {
      setHoverAxisPane(axisPane);
    }

    if (dragState.current.active) {
      const dx = x - dragState.current.startX;
      const dy = y - dragState.current.startY;
      if (!dragState.current.moved && Math.hypot(dx, dy) > TAP_THRESHOLD) {
        dragState.current.moved = true;
      }
    }

    if (crosshairMode) {
      if (axisPane) {
        setHoverIdx(null);
        setHoverY(null);
      } else {
        setCrosshairAtLocal(x, y);
      }
      return;
    }

    if (dragState.current.active && dragState.current.moved && view.count > 0) {
      const dx = x - dragState.current.startX;
      const dy = y - dragState.current.startY;
      const stepX = layout.plotW / Math.max(1, view.clampedVis);
      const barShift = Math.round(dx / stepX);
      const nextOffset = Math.max(
        view.minOffset,
        Math.min(view.maxOffset, dragState.current.startOffset + barShift)
      );
      setRightOffset(nextOffset);

      const { startPane, startRange, startInnerH } = dragState.current;
      if (startPane && startRange) {
        const span = startRange.max - startRange.min;
        const delta = (dy / Math.max(40, startInnerH)) * span;
        const nextRange: VerticalRange = {
          min: startRange.min + delta,
          max: startRange.max + delta,
        };
        setManualRanges((prev) => {
          const cur = prev[startPane];
          if (cur && cur.min === nextRange.min && cur.max === nextRange.max) return prev;
          return { ...prev, [startPane]: nextRange };
        });
      }
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    clearHideTimer();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const axisPane = getScalePaneAt(x, y);
    if (axisPane) {
      const currentRange = manualRanges[axisPane] ?? lastRangesRef.current[axisPane];
      vDragState.current = {
        active: true,
        pane: axisPane,
        startY: y,
        startRange: { min: currentRange.min, max: currentRange.max },
      };
      setIsDraggingVScale(true);
      return;
    }

    const plotPane = getPlotPaneAt(x, y);
    const lockedRange = plotPane ? manualRanges[plotPane.pane] : null;
    dragState.current = {
      active: true,
      startX: x,
      startY: y,
      startOffset: rightOffset,
      startPane: plotPane?.pane ?? null,
      startRange: lockedRange ? { min: lockedRange.min, max: lockedRange.max } : null,
      startInnerH: plotPane?.innerH ?? 100,
      moved: false,
    };
    if (!crosshairMode) {
      setIsDraggingPan(true);
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (vDragState.current.active) {
      vDragState.current.active = false;
      setIsDraggingVScale(false);
      return;
    }
    if (dragState.current.active && !dragState.current.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (crosshairMode) {
        setCrosshairMode(false);
        setHoverIdx(null);
        setHoverY(null);
      } else if (setCrosshairAtLocal(x, y)) {
        setCrosshairMode(true);
      }
    }
    dragState.current.active = false;
    setIsDraggingPan(false);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const axisPane = getScalePaneAt(e.clientX - rect.left, e.clientY - rect.top);
    if (axisPane) {
      setManualRanges((prev) => (prev[axisPane] === null ? prev : { ...prev, [axisPane]: null }));
    }
  };

  const handleMouseLeave = () => {
    clearHideTimer();
    dragState.current.active = false;
    setIsDraggingPan(false);
    setHoverAxisPane(null);
    if (!vDragState.current.active) {
      setCrosshairMode(false);
      setHoverIdx(null);
      setHoverY(null);
    }
  };

  // Native non-passive wheel zoom (cursor-anchored), pinch-to-zoom, vertical axis drag, pan & tap-to-toggle crosshair
  const zoomRef = useRef({
    visibleCount,
    clampedVis: view.clampedVis,
    barsLength: bars.length,
    rightOffset,
    minOffset: view.minOffset,
    maxOffset: view.maxOffset,
    startSlot: view.startSlot,
    startIdx: view.startIdx,
    endIdx: view.endIdx,
    count: view.count,
    plotW: layout.plotW,
    totalH: layout.totalH,
    width: size.width,
    panes: layout.panes,
    mainTopPad: layout.mainTopPad,
    manualRanges,
    crosshairMode,
    onVisibleCountChange,
  });
  zoomRef.current = {
    visibleCount,
    clampedVis: view.clampedVis,
    barsLength: bars.length,
    rightOffset,
    minOffset: view.minOffset,
    maxOffset: view.maxOffset,
    startSlot: view.startSlot,
    startIdx: view.startIdx,
    endIdx: view.endIdx,
    count: view.count,
    plotW: layout.plotW,
    totalH: layout.totalH,
    width: size.width,
    panes: layout.panes,
    mainTopPad: layout.mainTopPad,
    manualRanges,
    crosshairMode,
    onVisibleCountChange,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const findAxisPane = (x: number, y: number): VerticalPaneKey | null => {
      const z = zoomRef.current;
      if (x < LEFT_PAD + z.plotW || x > z.width) return null;
      if (z.panes.main && y >= z.panes.main.top && y < z.panes.main.bottom) return 'main';
      if (z.panes.macd && y >= z.panes.macd.top && y < z.panes.macd.bottom) return 'macd';
      if (z.panes.kdj && y >= z.panes.kdj.top && y < z.panes.kdj.bottom) return 'kdj';
      return null;
    };

    const findPlotPane = (
      x: number,
      y: number
    ): { pane: VerticalPaneKey; innerH: number } | null => {
      const z = zoomRef.current;
      if (x < LEFT_PAD || x > LEFT_PAD + z.plotW) return null;
      if (z.panes.main && y >= z.panes.main.top && y < z.panes.main.bottom) {
        return {
          pane: 'main',
          innerH: Math.max(40, z.panes.main.height - z.mainTopPad - 22),
        };
      }
      if (z.panes.macd && y >= z.panes.macd.top && y < z.panes.macd.bottom) {
        return { pane: 'macd', innerH: Math.max(24, z.panes.macd.height - 26) };
      }
      if (z.panes.kdj && y >= z.panes.kdj.top && y < z.panes.kdj.bottom) {
        return { pane: 'kdj', innerH: Math.max(24, z.panes.kdj.height - 26) };
      }
      return null;
    };

    const applyZoom = (nextRaw: number, anchorX?: number) => {
      const z = zoomRef.current;
      const next = Math.max(MIN_VISIBLE, Math.min(MAX_VISIBLE, Math.round(nextRaw)));
      if (next === z.clampedVis) return;

      const newDefaultStartSlot = Math.max(0, z.barsLength - next);
      const newMinOffset = z.barsLength > 0 ? newDefaultStartSlot - (z.barsLength - 1) : 0;
      const newMaxOffset = z.barsLength > 0 ? newDefaultStartSlot + (next - 1) : 0;

      if (z.barsLength === 0) {
        setRightOffset(0);
      } else if (anchorX !== undefined && z.count > 0 && z.plotW > 0) {
        const rel = Math.max(0, Math.min(1, (anchorX - LEFT_PAD) / z.plotW));
        const anchorBar = z.startSlot + rel * z.clampedVis;
        if (anchorBar < z.startIdx || anchorBar > z.endIdx) {
          // Hovering over blank space: preserve default 0 or clamp current offset smoothly
          setRightOffset(
            z.rightOffset === 0 ? 0 : Math.max(newMinOffset, Math.min(newMaxOffset, z.rightOffset))
          );
        } else {
          // Anchor bar under mouse cursor so candles expand/contract smoothly around it
          const desiredStartSlot = Math.round(anchorBar - rel * next);
          const nextOffset = Math.max(
            newMinOffset,
            Math.min(newMaxOffset, newDefaultStartSlot - desiredStartSlot)
          );
          setRightOffset(nextOffset);
        }
      } else {
        setRightOffset(Math.max(newMinOffset, Math.min(newMaxOffset, z.rightOffset)));
      }
      z.onVisibleCountChange(next);
    };

    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const z = zoomRef.current;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Wheel over right price/indicator axis zooms vertically like TradingView
      const axisPane = findAxisPane(x, y);
      if (axisPane) {
        const factor = e.deltaY > 0 ? 0.87 : 1.15;
        setManualRanges((prev) => {
          const base = prev[axisPane] ?? lastRangesRef.current[axisPane];
          return { ...prev, [axisPane]: scaleVerticalRange(base, factor, axisPane) };
        });
        return;
      }

      const base = z.clampedVis;
      const stepFactor = e.deltaY > 0 ? 1.15 : 0.87;
      const candidate =
        e.deltaY > 0
          ? Math.max(base + 2, Math.round(base * stepFactor))
          : Math.min(base - 2, Math.round(base * stepFactor));
      applyZoom(candidate, x);
    };

    const touchDist = (t: TouchList) => {
      const dx = t[0].clientX - t[1].clientX;
      const dy = t[0].clientY - t[1].clientY;
      return Math.hypot(dx, dy);
    };

    const clearTimer = () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const scheduleExitCrosshair = () => {
      clearTimer();
      hideTimerRef.current = window.setTimeout(() => {
        setCrosshairMode(false);
        setHoverIdx(null);
        setHoverY(null);
        hideTimerRef.current = null;
      }, CROSSHAIR_HIDE_MS);
    };

    const updateCrosshairFromPoint = (clientX: number, clientY: number): boolean => {
      const z = zoomRef.current;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      if (x < LEFT_PAD || x > LEFT_PAD + z.plotW || y < 0 || y > z.totalH || z.count === 0) {
        setHoverIdx(null);
        setHoverY(null);
        return false;
      }

      const stepX = z.plotW / Math.max(1, z.clampedVis);
      const localIdx = Math.floor((x - LEFT_PAD) / stepX);
      const globalIdx = z.startSlot + localIdx;
      if (globalIdx < z.startIdx || globalIdx > z.endIdx) {
        setHoverIdx(null);
        setHoverY(null);
        return false;
      }
      setHoverIdx(globalIdx);
      setHoverY(y);
      return true;
    };

    const onTouchStart = (e: TouchEvent) => {
      clearTimer();
      if (e.touches.length === 2) {
        e.preventDefault();
        touchState.current.active = false;
        vTouchState.current.active = false;
        pinchState.current = {
          active: true,
          startDist: Math.max(10, touchDist(e.touches)),
          startCount: zoomRef.current.clampedVis,
        };
      } else if (e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        const rect = canvas.getBoundingClientRect();
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;

        const axisPane = findAxisPane(x, y);
        if (axisPane) {
          touchState.current.active = false;
          const currentRange = zoomRef.current.manualRanges[axisPane] ?? lastRangesRef.current[axisPane];
          vTouchState.current = {
            active: true,
            pane: axisPane,
            startClientY: t.clientY,
            startRange: { min: currentRange.min, max: currentRange.max },
          };
          return;
        }

        vTouchState.current.active = false;
        const plotPane = findPlotPane(x, y);
        const lockedRange = plotPane ? zoomRef.current.manualRanges[plotPane.pane] : null;
        touchState.current = {
          active: true,
          startX: x,
          startY: y,
          startClientX: t.clientX,
          startClientY: t.clientY,
          startOffset: zoomRef.current.rightOffset,
          startPane: plotPane?.pane ?? null,
          startRange: lockedRange ? { min: lockedRange.min, max: lockedRange.max } : null,
          startInnerH: plotPane?.innerH ?? 100,
          moved: false,
        };
        if (zoomRef.current.crosshairMode) {
          updateCrosshairFromPoint(t.clientX, t.clientY);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchState.current.active) {
        e.preventDefault();
        const dist = Math.max(10, touchDist(e.touches));
        const scale = pinchState.current.startDist / dist;
        const rect = canvas.getBoundingClientRect();
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        applyZoom(pinchState.current.startCount * scale, midX);
      } else if (e.touches.length === 1 && vTouchState.current.active) {
        e.preventDefault();
        const t = e.touches[0];
        const dy = t.clientY - vTouchState.current.startClientY;
        if (Math.abs(dy) < 2) return;
        const { pane, startRange } = vTouchState.current;
        const nextRange = scaleVerticalRange(startRange, Math.exp(-dy / 160), pane);
        setManualRanges((prev) => {
          const cur = prev[pane];
          if (cur && cur.min === nextRange.min && cur.max === nextRange.max) return prev;
          return { ...prev, [pane]: nextRange };
        });
      } else if (e.touches.length === 1 && touchState.current.active) {
        e.preventDefault();
        const z = zoomRef.current;
        const t = e.touches[0];
        const dx = t.clientX - touchState.current.startClientX;
        const dy = t.clientY - touchState.current.startClientY;
        if (!touchState.current.moved && Math.hypot(dx, dy) > TAP_THRESHOLD) {
          touchState.current.moved = true;
        }
        if (z.crosshairMode) {
          updateCrosshairFromPoint(t.clientX, t.clientY);
        } else if (touchState.current.moved && z.count > 0) {
          const stepX = z.plotW / Math.max(1, z.clampedVis);
          const barShift = Math.round(dx / stepX);
          const nextOffset = Math.max(
            z.minOffset,
            Math.min(z.maxOffset, touchState.current.startOffset + barShift)
          );
          setRightOffset(nextOffset);

          const { startPane, startRange, startInnerH } = touchState.current;
          if (startPane && startRange) {
            const span = startRange.max - startRange.min;
            const delta = (dy / Math.max(40, startInnerH)) * span;
            const nextRange: VerticalRange = {
              min: startRange.min + delta,
              max: startRange.max + delta,
            };
            setManualRanges((prev) => {
              const cur = prev[startPane];
              if (cur && cur.min === nextRange.min && cur.max === nextRange.max) return prev;
              return { ...prev, [startPane]: nextRange };
            });
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchState.current.active = false;
      }
      if (e.touches.length === 0 && vTouchState.current.active) {
        vTouchState.current.active = false;
        return;
      }
      if (e.touches.length === 0 && touchState.current.active) {
        const { moved, startClientX, startClientY } = touchState.current;
        const inCrosshair = zoomRef.current.crosshairMode;
        touchState.current.active = false;

        if (e.type === 'touchcancel') {
          if (inCrosshair) {
            scheduleExitCrosshair();
          }
          return;
        }

        if (!moved) {
          if (inCrosshair) {
            clearTimer();
            setCrosshairMode(false);
            setHoverIdx(null);
            setHoverY(null);
          } else if (updateCrosshairFromPoint(startClientX, startClientY)) {
            setCrosshairMode(true);
            scheduleExitCrosshair();
          }
        } else if (inCrosshair) {
          scheduleExitCrosshair();
        }
      }
    };

    canvas.addEventListener('wheel', onWheelNative, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchEnd);
    return () => {
      clearTimer();
      canvas.removeEventListener('wheel', onWheelNative);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  // Hover OHLC quick tooltip bar
  const inspectIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < bars.length ? hoverIdx : bars.length - 1;
  const inspectBar = bars[inspectIdx];
  const prevBar = inspectIdx > 0 ? bars[inspectIdx - 1] : null;
  const changePct =
    inspectBar && prevBar ? ((inspectBar.close - prevBar.close) / prevBar.close) * 100 : 0;
  const isInspectLimitUp =
    inspectBar && prevBar ? isLimitUp(inspectBar.close, prevBar.close, priceLimitPct) : false;
  const isInspectLimitDown =
    inspectBar && prevBar ? isLimitDown(inspectBar.close, prevBar.close, priceLimitPct) : false;

  return (
    <div ref={containerRef} className="relative h-full w-full select-none overflow-hidden">
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        onMouseLeave={handleMouseLeave}
        className={`block h-full w-full touch-none ${
          isDraggingVScale || hoverAxisPane
            ? 'cursor-ns-resize'
            : crosshairMode
            ? 'cursor-crosshair'
            : isDraggingPan
            ? 'cursor-grabbing'
            : 'cursor-grab'
        }`}
      />
      {(['main', 'macd', 'kdj'] as VerticalPaneKey[]).map((key) => {
        const pane = layout.panes[key];
        if (!pane || manualRanges[key] === null) {
          return null;
        }
        return (
          <button
            key={key}
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setManualRanges((prev) => (prev[key] === null ? prev : { ...prev, [key]: null }));
            }}
            title="恢复自动缩放（双击坐标轴也可恢复）"
            aria-label="恢复自动缩放"
            className="absolute right-1 z-10 inline-flex h-[18px] items-center justify-center rounded border border-blue-500/50 bg-white/95 px-1.5 text-[10px] font-medium leading-none text-blue-600 shadow-xs backdrop-blur-xs transition-colors hover:bg-blue-50 dark:border-blue-400/50 dark:bg-[#161b22]/95 dark:text-blue-400 dark:hover:bg-blue-500/15"
            style={{ top: Math.max(pane.top + 4, pane.bottom - 22) }}
          >
            自动
          </button>
        );
      })}
      {inspectBar && hoverIdx !== null && (() => {
        const dateText = blindMode
          ? inspectIdx < trainingStartIndex
            ? `历史-${trainingStartIndex - inspectIdx}`
            : `第${inspectIdx - trainingStartIndex + 1}日`
          : layout.isCompactHeader && inspectBar.date.length > 10
          ? inspectBar.date.slice(5, 16)
          : layout.isCompactHeader
          ? inspectBar.date.slice(2)
          : inspectBar.date;
        const closeTone =
          changePct > 0
            ? 'text-red-600 dark:text-red-400'
            : changePct < 0
            ? 'text-emerald-600 dark:text-emerald-400'
            : '';

        if (layout.isCompactHeader) {
          return (
            <div
              className="pointer-events-none absolute top-[21px] flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] leading-tight text-slate-600 dark:text-slate-300"
              style={{
                left: LEFT_PAD + 4,
                maxWidth: Math.max(0, layout.plotW - 8),
              }}
            >
              <span className="tabular-nums text-slate-500 dark:text-slate-400">{dateText}</span>
              <span className="tabular-nums">开{formatPrice(inspectBar.open)}</span>
              <span className="tabular-nums">高{formatPrice(inspectBar.high)}</span>
              <span className="tabular-nums">低{formatPrice(inspectBar.low)}</span>
              <span className={`font-semibold tabular-nums ${closeTone}`}>
                收{formatPrice(inspectBar.close)} ({formatSignedPct(changePct)})
                {isInspectLimitUp ? ' 涨停' : isInspectLimitDown ? ' 跌停' : ''}
              </span>
            </div>
          );
        }

        return (
          <div
            className="pointer-events-none absolute top-1.5 flex items-center gap-3 rounded border border-slate-300/70 bg-white/90 px-2.5 py-1 font-mono text-[11px] text-slate-700 backdrop-blur-sm dark:border-slate-700/80 dark:bg-[#161b22]/90 dark:text-slate-300"
            style={{ right: layout.rightAxisW + 8 }}
          >
            <span>{dateText}</span>
            <span className="tabular-nums">开 {formatPrice(inspectBar.open)}</span>
            <span className="tabular-nums">高 {formatPrice(inspectBar.high)}</span>
            <span className="tabular-nums">低 {formatPrice(inspectBar.low)}</span>
            <span className={`font-semibold tabular-nums ${closeTone}`}>
              收 {formatPrice(inspectBar.close)} ({formatSignedPct(changePct)})
              {isInspectLimitUp ? ' 涨停' : isInspectLimitDown ? ' 跌停' : ''}
            </span>
          </div>
        );
      })()}
    </div>
  );
};
