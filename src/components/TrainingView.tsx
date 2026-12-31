import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Flag,
  Maximize2,
  ReceiptText,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CustomSessionOptions,
  EquityPoint,
  IndicatorSettings,
  OrderRatio,
  SessionHistoryRecord,
  StockDataset,
  TradeRecord,
  TrainingConfig,
  TrainingMetrics,
} from '../types/trading';
import { calculateAllIndicators } from '../utils/indicators';
import {
  formatCurrency,
  formatPrice,
  formatShares,
  formatSignedCurrency,
  formatSignedPct,
  formatVolume,
  inferPriceLimitPct,
  isLimitDown,
  isLimitUp,
} from '../utils/format';
import { loadVisibleCount, saveVisibleCount } from '../utils/storage';
import { KlineChart } from './KlineChart';
import { ReviewSummary } from './ReviewSummary';

interface TrainingViewProps {
  dataset: StockDataset;
  sessionOptions?: CustomSessionOptions | null;
  roundKey: number;
  indicators: IndicatorSettings;
  trainingConfig: TrainingConfig;
  isDark: boolean;
  isModalOpen: boolean;
  onUpdateIndicators: (next: IndicatorSettings) => void;
  onOpenSettings: (tab?: 'indicators' | 'training') => void;
  onNewRound: () => void;
  onRecordCompleted: (record: SessionHistoryRecord) => void;
}

const RATIOS: { label: string; value: OrderRatio }[] = [
  { label: '25%', value: 0.25 },
  { label: '50%', value: 0.5 },
  { label: '75%', value: 0.75 },
  { label: '全仓', value: 1 },
];

export const TrainingView: React.FC<TrainingViewProps> = ({
  dataset,
  sessionOptions = null,
  roundKey,
  indicators,
  trainingConfig,
  isDark,
  isModalOpen,
  onUpdateIndicators,
  onOpenSettings,
  onNewRound,
  onRecordCompleted,
}) => {
  // Compute valid training window indices for the dataset
  const bounds = useMemo(() => {
    const total = dataset.bars.length;
    if (total === 0) {
      return { startIdx: 0, endIdx: 0, roundLen: 0 };
    }

    // Explicit start date & max duration for imported/custom datasets
    const explicitStart = sessionOptions?.startDate?.trim() || null;
    const hasExplicitMax = sessionOptions?.maxDays !== undefined;
    const explicitMax = sessionOptions?.maxDays;

    if (dataset.source === 'imported' && (explicitStart || hasExplicitMax)) {
      let startIdx: number;
      if (explicitStart) {
        const found = dataset.bars.findIndex((b) => b.date >= explicitStart);
        startIdx = found === -1 ? Math.max(0, total - 1) : found;
      } else {
        const minWarmup = Math.min(trainingConfig.warmupDays, Math.max(0, Math.floor(total * 0.35)));
        const maxPossible = Math.max(1, total - minWarmup);
        const targetLen =
          explicitMax === null ? maxPossible : Math.min(explicitMax ?? trainingConfig.roundLength, maxPossible);
        const slack = Math.max(0, total - minWarmup - targetLen);
        if (slack > 10) {
          const hash = Math.abs(Math.sin(roundKey * 12.9898) * 43758.5453) % 1;
          startIdx = minWarmup + Math.floor(hash * (slack + 1));
        } else {
          startIdx = minWarmup;
        }
      }

      let endIdx: number;
      if (explicitMax === null) {
        // Unlimited: train until the last bar
        endIdx = total - 1;
      } else {
        const len = Math.max(1, explicitMax ?? trainingConfig.roundLength);
        endIdx = Math.min(total - 1, startIdx + len - 1);
      }
      return { startIdx, endIdx, roundLen: Math.max(1, endIdx - startIdx + 1) };
    }

    // Default window logic
    const minWarmup = Math.min(
      trainingConfig.warmupDays,
      Math.max(0, total - 1),
      Math.max(15, Math.floor(total * 0.35))
    );
    const maxPossibleRound = Math.max(1, total - minWarmup - 1);
    const roundLen = Math.min(trainingConfig.roundLength, maxPossibleRound);

    const slack = total - minWarmup - roundLen;
    let startIdx = minWarmup;
    if (slack > 15 && dataset.source === 'imported') {
      const hash = Math.abs(Math.sin(roundKey * 12.9898) * 43758.5453) % 1;
      startIdx = minWarmup + Math.floor(hash * (slack + 1));
    } else if (slack > 0 && dataset.source === 'simulated') {
      startIdx = minWarmup + Math.floor(slack * 0.4);
    }
    const endIdx = Math.min(total - 1, startIdx + roundLen - 1);
    return { startIdx, endIdx, roundLen: Math.max(1, endIdx - startIdx + 1) };
  }, [dataset, sessionOptions, trainingConfig.warmupDays, trainingConfig.roundLength, roundKey]);

  const [currentIdx, setCurrentIdx] = useState(bounds.startIdx);
  const [cash, setCash] = useState(trainingConfig.initialCapital);
  const [shares, setShares] = useState(0);
  const [avgCost, setAvgCost] = useState<number | null>(null);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [equityPoints, setEquityPoints] = useState<EquityPoint[]>([]);
  const [ratio, setRatio] = useState<OrderRatio>(1);
  const [statusMessage, setStatusMessage] = useState<string>(
    '查看当日 K 线与指标，选择买入、卖出或跳过至下一日'
  );
  const [statusTone, setStatusTone] = useState<'neutral' | 'buy' | 'sell' | 'warn'>('neutral');
  const [isFinished, setIsFinished] = useState(false);
  const [showReviewPanel, setShowReviewPanel] = useState(true);
  const [visibleCount, setVisibleCount] = useState<number>(() => loadVisibleCount());
  const [focusBarIndex, setFocusBarIndex] = useState<number | null>(null);
  const [savedHistoryFlag, setSavedHistoryFlag] = useState(false);
  const [mobileInfoOpen, setMobileInfoOpen] = useState(false);

  // Persist zoom level across page reloads
  useEffect(() => {
    saveVisibleCount(visibleCount);
  }, [visibleCount]);

  // Reset state when dataset or roundKey changes
  useEffect(() => {
    const startBar = dataset.bars[bounds.startIdx];
    setCurrentIdx(bounds.startIdx);
    setCash(trainingConfig.initialCapital);
    setShares(0);
    setAvgCost(null);
    setTrades([]);
    setEquityPoints(
      startBar
        ? [
            {
              barIndex: bounds.startIdx,
              date: startBar.date,
              totalEquity: trainingConfig.initialCapital,
              benchmarkEquity: trainingConfig.initialCapital,
              positionPct: 0,
            },
          ]
        : []
    );
    setIsFinished(false);
    setShowReviewPanel(true);
    setFocusBarIndex(null);
    setSavedHistoryFlag(false);
    setMobileInfoOpen(false);
    setStatusMessage('新局已就绪：决定当日操作后将自动跳转至下一交易日');
    setStatusTone('neutral');
  }, [dataset.id, roundKey, bounds.startIdx, trainingConfig.initialCapital, dataset.bars]);

  // Visible bars (strictly zero lookahead while training!)
  const visibleBars = useMemo(
    () => (isFinished ? dataset.bars : dataset.bars.slice(0, currentIdx + 1)),
    [dataset.bars, currentIdx, isFinished]
  );

  // Pre-compute indicators strictly on visible bars
  const calculatedIndicators = useMemo(
    () =>
      calculateAllIndicators(
        visibleBars,
        indicators.mas,
        indicators.macd,
        indicators.kdj
      ),
    [visibleBars, indicators.mas, indicators.macd, indicators.kdj]
  );

  const currentBar = dataset.bars[currentIdx];
  const prevBar = currentIdx > 0 ? dataset.bars[currentIdx - 1] : null;
  const startBaseClose = dataset.bars[bounds.startIdx]?.close ?? currentBar?.close ?? 1;

  const effectiveLimitPct = useMemo(
    () =>
      dataset.priceLimitPct ??
      inferPriceLimitPct(dataset.code, dataset.name, trainingConfig.priceLimitPct),
    [dataset.priceLimitPct, dataset.code, dataset.name, trainingConfig.priceLimitPct]
  );

  const dayChangePct =
    currentBar && prevBar ? ((currentBar.close - prevBar.close) / prevBar.close) * 100 : 0;
  const hitLimitUp =
    currentBar && prevBar
      ? isLimitUp(currentBar.close, prevBar.close, effectiveLimitPct)
      : false;
  const hitLimitDown =
    currentBar && prevBar
      ? isLimitDown(currentBar.close, prevBar.close, effectiveLimitPct)
      : false;
  const isBuyLimitLocked = trainingConfig.respectPriceLimits && hitLimitUp;
  const isSellLimitLocked = trainingConfig.respectPriceLimits && hitLimitDown;

  const positionValue = shares * (currentBar?.close ?? 0);
  const totalEquity = cash + positionValue;
  const totalReturnPct =
    ((totalEquity - trainingConfig.initialCapital) / trainingConfig.initialCapital) * 100;
  const benchmarkReturnPct = ((currentBar?.close ?? startBaseClose) / startBaseClose - 1) * 100;
  const floatingPnl =
    shares > 0 && avgCost !== null ? ((currentBar?.close ?? avgCost) - avgCost) * shares : 0;
  const floatingPnlPct =
    shares > 0 && avgCost !== null && avgCost > 0
      ? (((currentBar?.close ?? avgCost) - avgCost) / avgCost) * 100
      : 0;
  const positionPct = totalEquity > 0 ? (positionValue / totalEquity) * 100 : 0;

  // Estimate buy shares (100-share lot size)
  const calcFee = useCallback(
    (amount: number, side: 'buy' | 'sell') => {
      if (amount <= 0) return 0;
      const commission = Math.max(
        trainingConfig.minCommission,
        amount * trainingConfig.commissionRate
      );
      const stampDuty = side === 'sell' ? amount * trainingConfig.stampDutyRate : 0;
      return commission + stampDuty;
    },
    [trainingConfig.commissionRate, trainingConfig.minCommission, trainingConfig.stampDutyRate]
  );

  const estimatedBuyShares = useMemo(() => {
    if (!currentBar || currentBar.close <= 0) return 0;
    const budget = cash * ratio;
    const unitLotCost = currentBar.close * 100;
    let lots = Math.floor(budget / unitLotCost);
    while (lots > 0) {
      const amt = lots * unitLotCost;
      const fee = calcFee(amt, 'buy');
      if (amt + fee <= cash + 0.001) break;
      lots -= 1;
    }
    return lots * 100;
  }, [cash, ratio, currentBar, calcFee]);

  const estimatedSellShares = useMemo(() => {
    if (shares <= 0) return 0;
    if (ratio === 1) return shares;
    const raw = Math.floor((shares * ratio) / 100) * 100;
    return raw > 0 ? Math.min(shares, raw) : Math.min(shares, 100);
  }, [shares, ratio]);

  // Compute complete session metrics
  const computeMetrics = useCallback(
    (pts: EquityPoint[], tradeList: TradeRecord[]): TrainingMetrics => {
      const finalEquity = pts[pts.length - 1]?.totalEquity ?? trainingConfig.initialCapital;
      const finalBench = pts[pts.length - 1]?.benchmarkEquity ?? trainingConfig.initialCapital;
      const totalRet =
        ((finalEquity - trainingConfig.initialCapital) / trainingConfig.initialCapital) * 100;
      const benchRet =
        ((finalBench - trainingConfig.initialCapital) / trainingConfig.initialCapital) * 100;

      let peak = trainingConfig.initialCapital;
      let maxDd = 0;
      for (const p of pts) {
        if (p.totalEquity > peak) peak = p.totalEquity;
        const dd = peak > 0 ? ((peak - p.totalEquity) / peak) * 100 : 0;
        if (dd > maxDd) maxDd = dd;
      }

      const sells = tradeList.filter((t) => t.side === 'sell');
      const wins = sells.filter((t) => (t.realizedPnl ?? 0) > 0);
      const losses = sells.filter((t) => (t.realizedPnl ?? 0) < 0);
      const avgWin =
        wins.length > 0
          ? wins.reduce((acc, t) => acc + (t.realizedPnl ?? 0), 0) / wins.length
          : 0;
      const avgLoss =
        losses.length > 0
          ? Math.abs(losses.reduce((acc, t) => acc + (t.realizedPnl ?? 0), 0) / losses.length)
          : 0;

      return {
        totalReturnPct: totalRet,
        benchmarkReturnPct: benchRet,
        alphaPct: totalRet - benchRet,
        finalEquity,
        maxDrawdownPct: maxDd,
        totalTrades: tradeList.length,
        buyCount: tradeList.filter((t) => t.side === 'buy').length,
        sellCount: sells.length,
        winningSells: wins.length,
        losingSells: losses.length,
        winRatePct: sells.length > 0 ? (wins.length / sells.length) * 100 : 0,
        profitLossRatio: avgLoss > 0 ? avgWin / avgLoss : wins.length > 0 ? null : null,
        totalFees: tradeList.reduce((acc, t) => acc + t.fee, 0),
      };
    },
    [trainingConfig.initialCapital]
  );

  const finalizeRound = useCallback(
    (
      rawPts: EquityPoint[],
      rawTrades: TradeRecord[],
      endBarIdx: number,
      endCash: number,
      endShares: number,
      endAvgCost: number | null
    ) => {
      let finalCash = endCash;
      let finalShares = endShares;
      let finalAvgCost = endAvgCost;
      let finalTrades = rawTrades;
      let finalPts = rawPts;

      const endBar = dataset.bars[endBarIdx];
      if (finalShares > 0 && endBar) {
        const amount = finalShares * endBar.close;
        const fee = calcFee(amount, 'sell');
        const netProceeds = amount - fee;
        const costBasis = (finalAvgCost ?? endBar.close) * finalShares;
        const realizedPnl = netProceeds - costBasis;
        const returnPct = costBasis > 0 ? (realizedPnl / costBasis) * 100 : 0;

        const autoSellTrade: TradeRecord = {
          id: `t-auto-${Date.now()}-${rawTrades.length}`,
          barIndex: endBarIdx,
          date: endBar.date,
          side: 'sell',
          price: endBar.close,
          shares: finalShares,
          amount,
          fee,
          realizedPnl,
          returnPct,
          reason: '结算清仓',
        };

        const liquidatedShares = finalShares;
        finalCash = endCash + netProceeds;
        finalShares = 0;
        finalAvgCost = null;
        finalTrades = [...rawTrades, autoSellTrade];

        const benchEq = trainingConfig.initialCapital * (endBar.close / startBaseClose);
        const settledPoint: EquityPoint = {
          barIndex: endBarIdx,
          date: endBar.date,
          totalEquity: finalCash,
          benchmarkEquity: benchEq,
          positionPct: 0,
        };
        finalPts = rawPts.some((p) => p.barIndex === endBarIdx)
          ? rawPts.map((p) => (p.barIndex === endBarIdx ? settledPoint : p))
          : [...rawPts, settledPoint];

        setCash(finalCash);
        setShares(0);
        setAvgCost(null);
        setTrades(finalTrades);
        setEquityPoints(finalPts);
        setStatusMessage(
          `本局已结束，已按收盘价 ${formatPrice(endBar.close)} 自动清仓 ${formatShares(liquidatedShares)} 股（盈亏 ${formatSignedCurrency(realizedPnl)} / ${formatSignedPct(returnPct)}，手续费 ${formatCurrency(fee)}）`
        );
        setStatusTone('sell');
      }

      setIsFinished(true);
      setShowReviewPanel(true);
      const metrics = computeMetrics(finalPts, finalTrades);
      if (!savedHistoryFlag) {
        setSavedHistoryFlag(true);
        const startBar = dataset.bars[bounds.startIdx];
        onRecordCompleted({
          id: `hist-${Date.now()}`,
          completedAt: new Date().toISOString(),
          datasetName: dataset.name,
          datasetCode: dataset.code,
          source: dataset.source,
          startDate: startBar?.date ?? '',
          endDate: endBar?.date ?? '',
          tradingDays: Math.max(1, endBarIdx - bounds.startIdx + 1),
          initialCapital: trainingConfig.initialCapital,
          metrics,
        });
      }
    },
    [
      calcFee,
      computeMetrics,
      dataset,
      bounds.startIdx,
      startBaseClose,
      trainingConfig.initialCapital,
      onRecordCompleted,
      savedHistoryFlag,
    ]
  );

  // Advance day helper
  const stepForward = useCallback(
    (
      nextCash: number,
      nextShares: number,
      nextAvgCost: number | null,
      nextTrades: TradeRecord[],
      feedback: string,
      tone: 'neutral' | 'buy' | 'sell' | 'warn'
    ) => {
      const nextIdx = currentIdx + 1;
      const isLastReached = nextIdx > bounds.endIdx;
      const evalIdx = isLastReached ? currentIdx : nextIdx;
      const evalBar = dataset.bars[evalIdx];
      const eq = nextCash + nextShares * evalBar.close;
      const benchEq = trainingConfig.initialCapital * (evalBar.close / startBaseClose);

      const newPoint: EquityPoint = {
        barIndex: evalIdx,
        date: evalBar.date,
        totalEquity: eq,
        benchmarkEquity: benchEq,
        positionPct: eq > 0 ? ((nextShares * evalBar.close) / eq) * 100 : 0,
      };

      const updatedPts =
        equityPoints.some((p) => p.barIndex === evalIdx)
          ? equityPoints.map((p) => (p.barIndex === evalIdx ? newPoint : p))
          : [...equityPoints, newPoint];

      setEquityPoints(updatedPts);
      setStatusMessage(feedback);
      setStatusTone(tone);

      if (isLastReached) {
        finalizeRound(updatedPts, nextTrades, currentIdx, nextCash, nextShares, nextAvgCost);
      } else {
        setCurrentIdx(nextIdx);
      }
    },
    [
      currentIdx,
      bounds.endIdx,
      dataset.bars,
      trainingConfig.initialCapital,
      startBaseClose,
      equityPoints,
      finalizeRound,
    ]
  );

  // Action: Buy at Close & auto advance
  const handleBuy = useCallback(() => {
    if (isFinished || !currentBar) return;
    if (isBuyLimitLocked) {
      setStatusMessage(
        `当日涨停（${formatSignedPct(dayChangePct)}），无法买入，可选择卖出或进入下一日`
      );
      setStatusTone('warn');
      return;
    }
    if (estimatedBuyShares <= 0) {
      setStatusMessage('可用资金不足买入 1 手（100 股）');
      setStatusTone('warn');
      return;
    }

    const amount = estimatedBuyShares * currentBar.close;
    const fee = calcFee(amount, 'buy');
    const nextCash = Math.max(0, cash - amount - fee);
    const nextShares = shares + estimatedBuyShares;
    const prevTotalCost = shares > 0 && avgCost !== null ? shares * avgCost : 0;
    const nextAvgCost = (prevTotalCost + amount + fee) / nextShares;

    const trade: TradeRecord = {
      id: `t-${Date.now()}-${trades.length}`,
      barIndex: currentIdx,
      date: currentBar.date,
      side: 'buy',
      price: currentBar.close,
      shares: estimatedBuyShares,
      amount,
      fee,
    };
    const nextTrades = [...trades, trade];

    setCash(nextCash);
    setShares(nextShares);
    setAvgCost(nextAvgCost);
    setTrades(nextTrades);

    const dayLabel = trainingConfig.blindMode
      ? `第 ${currentIdx - bounds.startIdx + 1} 日`
      : currentBar.date;
    stepForward(
      nextCash,
      nextShares,
      nextAvgCost,
      nextTrades,
      `已于 ${dayLabel} 以 ${formatPrice(currentBar.close)} 买入 ${formatShares(estimatedBuyShares)} 股（手续费 ${formatCurrency(fee)}），已跳转下一日`,
      'buy'
    );
  }, [
    isFinished,
    currentBar,
    isBuyLimitLocked,
    dayChangePct,
    trainingConfig.blindMode,
    estimatedBuyShares,
    calcFee,
    cash,
    shares,
    avgCost,
    trades,
    currentIdx,
    bounds.startIdx,
    stepForward,
  ]);

  // Action: Sell at Close & auto advance
  const handleSell = useCallback(() => {
    if (isFinished || !currentBar) return;
    if (shares <= 0 || estimatedSellShares <= 0) {
      setStatusMessage('当前无持仓可卖');
      setStatusTone('warn');
      return;
    }
    if (isSellLimitLocked) {
      setStatusMessage(
        `当日跌停（${formatSignedPct(dayChangePct)}），无法卖出，可选择买入或进入下一日`
      );
      setStatusTone('warn');
      return;
    }

    const amount = estimatedSellShares * currentBar.close;
    const fee = calcFee(amount, 'sell');
    const netProceeds = amount - fee;
    const costBasis = (avgCost ?? currentBar.close) * estimatedSellShares;
    const realizedPnl = netProceeds - costBasis;
    const returnPct = costBasis > 0 ? (realizedPnl / costBasis) * 100 : 0;

    const nextCash = cash + netProceeds;
    const nextShares = shares - estimatedSellShares;
    const nextAvgCost = nextShares > 0 ? avgCost : null;

    const trade: TradeRecord = {
      id: `t-${Date.now()}-${trades.length}`,
      barIndex: currentIdx,
      date: currentBar.date,
      side: 'sell',
      price: currentBar.close,
      shares: estimatedSellShares,
      amount,
      fee,
      realizedPnl,
      returnPct,
    };
    const nextTrades = [...trades, trade];

    setCash(nextCash);
    setShares(nextShares);
    setAvgCost(nextAvgCost);
    setTrades(nextTrades);

    const dayLabel = trainingConfig.blindMode
      ? `第 ${currentIdx - bounds.startIdx + 1} 日`
      : currentBar.date;
    stepForward(
      nextCash,
      nextShares,
      nextAvgCost,
      nextTrades,
      `已于 ${dayLabel} 以 ${formatPrice(currentBar.close)} 卖出 ${formatShares(estimatedSellShares)} 股（盈亏 ${formatSignedCurrency(realizedPnl)} / ${formatSignedPct(returnPct)}），已跳转下一日`,
      'sell'
    );
  }, [
    isFinished,
    currentBar,
    shares,
    estimatedSellShares,
    isSellLimitLocked,
    dayChangePct,
    trainingConfig.blindMode,
    calcFee,
    avgCost,
    cash,
    trades,
    currentIdx,
    bounds.startIdx,
    stepForward,
  ]);

  // Action: Skip / Hold to next day
  const handleSkip = useCallback(() => {
    if (isFinished || !currentBar) return;
    const dayLabel = trainingConfig.blindMode
      ? `第 ${currentIdx - bounds.startIdx + 1} 日`
      : currentBar.date;
    stepForward(cash, shares, avgCost, trades, `${dayLabel} 未操作，已进入下一交易日`, 'neutral');
  }, [
    isFinished,
    currentBar,
    trainingConfig.blindMode,
    currentIdx,
    bounds.startIdx,
    cash,
    shares,
    avgCost,
    trades,
    stepForward,
  ]);

  const handleFinishEarly = () => {
    if (isFinished) return;
    finalizeRound(equityPoints, trades, currentIdx, cash, shares, avgCost);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mobileInfoOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setMobileInfoOpen(false);
        }
        return;
      }
      if (isModalOpen) return;
      const target = e.target as HTMLElement | null;
      const isTextEditable =
        target &&
        ((target.tagName === 'INPUT' &&
          !['range', 'button', 'checkbox', 'radio'].includes(
            (target as HTMLInputElement).type.toLowerCase()
          )) ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTextEditable) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const numLockOn =
        typeof e.getModifierState === 'function' ? e.getModifierState('NumLock') : true;
      const k = e.key;
      const c = e.code;
      const kc = e.keyCode;
      if (
        !e.shiftKey &&
        (k === '1' || k === '１' || c === 'Digit1' || (numLockOn && c === 'Numpad1') || kc === 49)
      ) {
        e.preventDefault();
        setRatio(0.25);
        return;
      }
      if (
        !e.shiftKey &&
        (k === '2' || k === '２' || c === 'Digit2' || (numLockOn && c === 'Numpad2') || kc === 50)
      ) {
        e.preventDefault();
        setRatio(0.5);
        return;
      }
      if (
        !e.shiftKey &&
        (k === '3' || k === '３' || c === 'Digit3' || (numLockOn && c === 'Numpad3') || kc === 51)
      ) {
        e.preventDefault();
        setRatio(0.75);
        return;
      }
      if (
        !e.shiftKey &&
        (k === '4' || k === '４' || c === 'Digit4' || (numLockOn && c === 'Numpad4') || kc === 52)
      ) {
        e.preventDefault();
        setRatio(1);
        return;
      }

      if (k === '+' || k === '=') {
        setVisibleCount((v) =>
          Math.max(12, Math.min(v - 4, Math.round(v * 0.82)))
        );
      } else if (k === '-' || k === '_') {
        setVisibleCount((v) =>
          Math.min(300, Math.max(v + 4, Math.round(v * 1.22)))
        );
      } else if (!isFinished) {
        if (k === 'b' || k === 'B' || k === 'ArrowUp' || c === 'ArrowUp') {
          e.preventDefault();
          handleBuy();
        } else if (k === 's' || k === 'S' || k === 'ArrowDown' || c === 'ArrowDown') {
          e.preventDefault();
          handleSell();
        } else if (k === ' ' || k === 'Enter' || k === 'ArrowRight' || c === 'ArrowRight') {
          e.preventDefault();
          handleSkip();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [mobileInfoOpen, isModalOpen, isFinished, handleBuy, handleSell, handleSkip, visibleBars.length]);

  const activeMetrics = useMemo(
    () => computeMetrics(equityPoints, trades),
    [computeMetrics, equityPoints, trades]
  );

  const colorBySign = (v: number) =>
    v > 0
      ? 'text-red-600 dark:text-red-400'
      : v < 0
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-600 dark:text-slate-300';

  const dayNumber = Math.max(1, currentIdx - bounds.startIdx + 1);
  const progressPct = Math.min(100, (dayNumber / bounds.roundLen) * 100);
  const effectiveBlind = trainingConfig.blindMode && !isFinished;

  const renderSidePanelContent = (isMobileModal: boolean) => (
    <>
      {/* Current Bar Quote */}
      <div className="border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
        <div className="flex items-baseline justify-between">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            当日收盘价 · ±{effectiveLimitPct}%
          </span>
          <span
            className={`text-xs ${
              hitLimitUp
                ? 'font-semibold text-red-600 dark:text-red-400'
                : hitLimitDown
                ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {hitLimitUp ? '涨停' : hitLimitDown ? '跌停' : effectiveBlind ? `第${dayNumber}日` : currentBar?.date}
          </span>
        </div>
        <div className="mt-1 flex items-baseline gap-2.5">
          <span
            className={`font-mono text-2xl font-semibold tabular-nums ${colorBySign(dayChangePct)}`}
          >
            {formatPrice(currentBar?.close)}
          </span>
          <span className={`font-mono text-sm font-medium tabular-nums ${colorBySign(dayChangePct)}`}>
            {formatSignedPct(dayChangePct)}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-xs tabular-nums">
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">开盘</span>
            <span>{formatPrice(currentBar?.open)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">最高</span>
            <span>{formatPrice(currentBar?.high)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">最低</span>
            <span>{formatPrice(currentBar?.low)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">成交量</span>
            <span>{formatVolume(currentBar?.volume)}</span>
          </div>
        </div>
      </div>

      {/* Account & Position */}
      <div className="border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
        <h3 className="mb-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
          模拟账户
        </h3>
        <div className="space-y-2 text-xs">
          <div className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-slate-400">总资产</span>
            <span className="font-mono text-sm font-semibold tabular-nums">
              {formatCurrency(totalEquity)}
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-slate-400">累计收益</span>
            <span className={`font-mono font-semibold tabular-nums ${colorBySign(totalReturnPct)}`}>
              {formatSignedPct(totalReturnPct)}
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-slate-400">同期标的</span>
            <span className={`font-mono tabular-nums ${colorBySign(benchmarkReturnPct)}`}>
              {formatSignedPct(benchmarkReturnPct)}
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-slate-400">可用资金</span>
            <span className="font-mono tabular-nums">{formatCurrency(cash)}</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-slate-400">当前仓位</span>
            <span className="font-mono tabular-nums">{positionPct.toFixed(1)}%</span>
          </div>
        </div>

        <div className="mt-3.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-500 dark:text-slate-400">当前持仓</span>
            <span className="font-mono tabular-nums">
              {shares > 0 ? `${formatShares(shares)} 股` : '空仓'}
            </span>
          </div>
          {shares > 0 && (
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">持仓成本</span>
                <span className="font-mono tabular-nums">{formatPrice(avgCost)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">持仓市值</span>
                <span className="font-mono tabular-nums">{formatCurrency(positionValue)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">浮动盈亏</span>
                <span className={`font-mono font-semibold tabular-nums ${colorBySign(floatingPnl)}`}>
                  {formatSignedCurrency(floatingPnl)} ({formatSignedPct(floatingPnlPct)})
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Current Session Trades */}
      <div className={isMobileModal ? 'flex flex-col' : 'flex min-h-0 flex-1 flex-col'}>
        <div className="flex items-center justify-between px-4 py-2.5">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            本局交易记录 ({trades.length})
          </h3>
        </div>
        <div className={isMobileModal ? 'px-4 pb-4' : 'flex-1 overflow-y-auto px-4 pb-3'}>
          {trades.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              暂无成交记录
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {[...trades].reverse().map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    setFocusBarIndex(t.barIndex);
                    if (isMobileModal) setMobileInfoOpen(false);
                  }}
                  className="flex w-full flex-col gap-0.5 py-2.5 text-left transition-colors hover:opacity-85"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={`font-semibold ${
                        t.side === 'buy'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {t.side === 'buy' ? '买入' : t.reason ? `卖出(${t.reason})` : '卖出'} ·{' '}
                      {formatPrice(t.price)}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {effectiveBlind ? `第${t.barIndex - bounds.startIdx + 1}日` : t.date.slice(5)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    <span>{formatShares(t.shares)} 股</span>
                    {t.realizedPnl !== undefined ? (
                      <span className={colorBySign(t.realizedPnl)}>
                        {formatSignedCurrency(t.realizedPnl)} ({formatSignedPct(t.returnPct)})
                      </span>
                    ) : (
                      <span>费 {formatCurrency(t.fee)}</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white py-2 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:gap-3 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] dark:border-slate-800 dark:bg-[#0d1117]">
        {/* Left: Symbol & Progress */}
        {(() => {
          const symbolLabel = effectiveBlind
            ? dataset.source === 'simulated'
              ? '模拟盲测标的'
              : dataset.name || '自定义盲测标的'
            : `${dataset.name} (${dataset.code})`;
          return (
            <div className="flex min-w-0 max-w-full items-center gap-2 text-xs sm:gap-3 sm:text-sm">
              <span
                className="max-w-[140px] truncate font-semibold sm:max-w-[220px] lg:max-w-[320px]"
                title={symbolLabel}
              >
                {symbolLabel}
              </span>
              <span className="shrink-0 text-slate-300 dark:text-slate-700" aria-hidden="true">
                |
              </span>
              <span className="shrink-0 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                第 {dayNumber} / {bounds.roundLen} 日
              </span>
              <div className="hidden h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-slate-200 sm:block dark:bg-slate-800">
                <div
                  className="h-full bg-red-600 transition-transform duration-200 dark:bg-red-500"
                  style={{
                    width: '100%',
                    transform: `scaleX(${progressPct / 100})`,
                    transformOrigin: 'left',
                  }}
                />
              </div>
              {!effectiveBlind && currentBar && (
                <span className="shrink-0 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                  {currentBar.date}
                </span>
              )}
            </div>
          );
        })()}

        {/* Right: Indicator & Chart Controls */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            onClick={() => onOpenSettings('indicators')}
            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="h-3 w-3" />
            均线/指标
          </button>

          <button
            onClick={() =>
              onUpdateIndicators({ ...indicators, showVolume: !indicators.showVolume })
            }
            className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              indicators.showVolume
                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            成交量
          </button>

          <button
            onClick={() =>
              onUpdateIndicators({ ...indicators, showMACD: !indicators.showMACD })
            }
            className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              indicators.showMACD
                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            MACD
          </button>

          <button
            onClick={() =>
              onUpdateIndicators({ ...indicators, showKDJ: !indicators.showKDJ })
            }
            className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              indicators.showKDJ
                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            KDJ
          </button>

          <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 dark:border-slate-800">
            {(() => {
              const minSlots = 12;
              const maxSlots = 300;
              const effectiveVis = Math.max(minSlots, Math.min(maxSlots, visibleCount));
              return (
                <>
                  <button
                    onClick={() =>
                      setVisibleCount((v) =>
                        Math.min(maxSlots, Math.max(v + 4, Math.round(v * 1.22)))
                      )
                    }
                    title="缩小K线 (-)"
                    aria-label="缩小K线"
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="range"
                    min={minSlots}
                    max={maxSlots}
                    step={1}
                    value={minSlots + maxSlots - effectiveVis}
                    onChange={(e) => {
                      const nextVis = minSlots + maxSlots - Number(e.target.value);
                      setVisibleCount(Math.max(minSlots, Math.min(maxSlots, nextVis)));
                    }}
                    onPointerUp={(e) => e.currentTarget.blur()}
                    title="拖动调整 K 线显示大小"
                    aria-label="调整K线大小"
                    className="hidden h-1 w-16 cursor-pointer accent-red-600 md:block"
                  />
                  <button
                    onClick={() =>
                      setVisibleCount((v) =>
                        Math.max(minSlots, Math.min(v - 4, Math.round(v * 0.82)))
                      )
                    }
                    title="放大K线 (+)"
                    aria-label="放大K线"
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <span className="hidden font-mono text-[11px] text-slate-500 tabular-nums lg:inline dark:text-slate-400">
                    {effectiveVis}根
                  </span>
                  <button
                    onClick={() => setVisibleCount(80)}
                    title="重置缩放"
                    aria-label="重置缩放"
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                </>
              );
            })()}
          </div>

          {!isFinished ? (
            <button
              onClick={handleFinishEarly}
              className="ml-1 inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-amber-500 hover:text-amber-600 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:border-amber-500 dark:hover:text-amber-400"
            >
              <Flag className="h-3 w-3" />
              结束复盘
            </button>
          ) : (
            <button
              onClick={() => setShowReviewPanel((s) => !s)}
              className="ml-1 rounded border border-amber-500/60 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50 whitespace-nowrap dark:text-amber-400 dark:hover:bg-amber-500/10"
            >
              {showReviewPanel ? '收起结算' : '查看结算'}
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left: Chart + Decision Dock */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 min-w-0 w-full flex-1 overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] lg:pl-0 lg:pr-0">
            <KlineChart
              bars={visibleBars}
              indicators={calculatedIndicators}
              settings={indicators}
              trades={trades}
              avgCost={shares > 0 ? avgCost : null}
              isDark={isDark}
              blindMode={effectiveBlind}
              trainingStartIndex={bounds.startIdx}
              reviewEndIndex={isFinished ? currentIdx : null}
              visibleCount={visibleCount}
              onVisibleCountChange={setVisibleCount}
              focusBarIndex={focusBarIndex}
              onFocusHandled={() => setFocusBarIndex(null)}
              priceLimitPct={effectiveLimitPct}
              resetKey={`${dataset.id}-${roundKey}-${bounds.startIdx}`}
            />
          </div>

          {/* Review Summary Panel OR Bottom Decision Dock */}
          {isFinished && showReviewPanel ? (
            <div className="max-h-[48dvh] shrink-0 overflow-y-auto lg:max-h-none lg:overflow-visible">
              <ReviewSummary
                dataset={dataset}
                startDate={dataset.bars[bounds.startIdx]?.date ?? ''}
                endDate={dataset.bars[currentIdx]?.date ?? ''}
                initialCapital={trainingConfig.initialCapital}
                metrics={activeMetrics}
                equityPoints={equityPoints}
                trades={trades}
                isDark={isDark}
                onSelectTradeBar={(idx) => setFocusBarIndex(idx)}
                onNewRound={onNewRound}
                onCloseOverlay={() => setShowReviewPanel(false)}
              />
            </div>
          ) : (
            <div className="shrink-0 border-t border-slate-200 bg-white pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:py-3 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] lg:pb-3 dark:border-slate-800 dark:bg-[#161b22]">
              {/* Mobile Compact Quote/Account Bar (opens modal with full quote, account & trade log) */}
              <button
                type="button"
                onClick={() => setMobileInfoOpen(true)}
                className="mb-2 flex w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-left text-xs transition-colors active:bg-slate-100 lg:hidden dark:border-slate-700/80 dark:bg-[#0d1117] dark:active:bg-slate-800"
              >
                <div className="flex min-w-0 items-center gap-2 font-mono tabular-nums">
                  <span className={`font-semibold ${colorBySign(dayChangePct)}`}>
                    {formatPrice(currentBar?.close)}
                  </span>
                  <span className={`text-[11px] font-medium ${colorBySign(dayChangePct)}`}>
                    {hitLimitUp ? '涨停' : hitLimitDown ? '跌停' : formatSignedPct(dayChangePct)}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    |
                  </span>
                  <span className={`truncate text-[11px] font-medium ${colorBySign(totalReturnPct)}`}>
                    {formatSignedPct(totalReturnPct)}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    仓{positionPct.toFixed(0)}%
                  </span>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 font-medium text-slate-700 whitespace-nowrap dark:text-slate-200">
                  <ReceiptText className="h-3.5 w-3.5" />
                  <span>记录({trades.length})</span>
                </span>
              </button>

              {/* Last action feedback line */}
              <div
                className={`mb-2 flex items-center justify-between gap-3 text-xs sm:mb-2.5 ${
                  statusTone === 'buy'
                    ? 'text-red-600 dark:text-red-400'
                    : statusTone === 'sell'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : statusTone === 'warn'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span className="truncate font-medium">
                  {!isFinished && isBuyLimitLocked
                    ? `当日涨停（${formatSignedPct(dayChangePct)}），不可买入，可卖出`
                    : !isFinished && isSellLimitLocked
                    ? `当日跌停（${formatSignedPct(dayChangePct)}），不可卖出，可买入`
                    : statusMessage}
                </span>
                <span className="hidden shrink-0 font-mono text-[11px] text-slate-400 md:inline">
                  快捷键: B/↑ 买入 · S/↓ 卖出 · Space/→ 下一日 · 1-4 仓位
                </span>
              </div>

              {/* Action Controls */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                {/* Position ratio selector */}
                <div className="flex w-full items-center gap-3 sm:w-auto">
                  <div className="grid w-full grid-cols-4 gap-1 rounded-md bg-slate-100 p-1 sm:flex sm:w-auto sm:items-center dark:bg-[#0d1117]">
                    {RATIOS.map((r, idx) => (
                      <button
                        key={r.value}
                        onClick={() => setRatio(r.value)}
                        title={`${r.label} (快捷键 ${idx + 1})`}
                        className={`rounded px-2 py-1.5 text-center text-xs font-medium transition-colors whitespace-nowrap sm:px-3 ${
                          ratio === r.value
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  <div className="hidden font-mono text-xs text-slate-500 tabular-nums xl:block dark:text-slate-400">
                    预计可买{' '}
                    <span className="text-slate-900 dark:text-slate-100">
                      {formatShares(estimatedBuyShares)}
                    </span>{' '}
                    股
                    {shares > 0 && (
                      <>
                        {' · '}可卖{' '}
                        <span className="text-slate-900 dark:text-slate-100">
                          {formatShares(estimatedSellShares)}
                        </span>{' '}
                        股
                      </>
                    )}
                  </div>
                </div>

                {/* Primary decision buttons */}
                {isFinished ? (
                  <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-2.5">
                    <button
                      onClick={() => setShowReviewPanel(true)}
                      className="rounded-md border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap sm:px-5 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      打开结算面板
                    </button>
                    <button
                      onClick={onNewRound}
                      className="rounded-md bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 whitespace-nowrap sm:px-6"
                    >
                      再来一局
                    </button>
                  </div>
                ) : (
                  <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-2.5">
                    <button
                      onClick={handleBuy}
                      disabled={estimatedBuyShares <= 0 || isBuyLimitLocked}
                      className="inline-flex h-[40px] items-center justify-center rounded-md bg-red-600 px-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:bg-red-600/35 disabled:text-white/60 whitespace-nowrap sm:h-[42px] sm:min-w-[126px] sm:px-5"
                    >
                      <span>买入</span>
                      <span className="hidden sm:inline">&nbsp;(B)</span>
                    </button>
                    <button
                      onClick={handleSkip}
                      className="inline-flex h-[40px] items-center justify-center gap-0.5 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 whitespace-nowrap sm:h-[42px] sm:min-w-[138px] sm:gap-1 sm:px-5 dark:border-slate-600 dark:bg-[#0d1117] dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>下一日</span>
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <button
                      onClick={handleSell}
                      disabled={shares <= 0 || isSellLimitLocked}
                      className="inline-flex h-[40px] items-center justify-center rounded-md bg-emerald-600 px-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:bg-emerald-600/30 disabled:text-white/55 whitespace-nowrap sm:h-[42px] sm:min-w-[126px] sm:px-5"
                    >
                      <span>卖出</span>
                      <span className="hidden sm:inline">&nbsp;(S)</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Desktop Right Panel: Day Quote, Account & Trade Log */}
        <aside className="hidden w-[290px] shrink-0 flex-col border-l border-slate-200 bg-white lg:flex dark:border-slate-800 dark:bg-[#0d1117]">
          {renderSidePanelContent(false)}
        </aside>
      </div>

      {/* Mobile / Tablet Modal: Day Quote, Account & Trade Log */}
      {mobileInfoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[1px] sm:items-center sm:p-4 lg:hidden"
          onClick={() => setMobileInfoOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="行情与交易记录"
            className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-xl border border-slate-200 bg-white shadow-xl sm:max-w-md sm:rounded-xl dark:border-slate-700 dark:bg-[#0d1117]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <span className="text-sm font-semibold">行情 · 账户 · 交易记录</span>
              <button
                type="button"
                onClick={() => setMobileInfoOpen(false)}
                aria-label="关闭"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)]">
              {renderSidePanelContent(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
