import React from 'react';
import { Download, RotateCw, X } from 'lucide-react';
import {
  EquityPoint,
  StockDataset,
  TradeRecord,
  TrainingMetrics,
} from '../types/trading';
import { exportTradesCSV } from '../utils/csvParser';
import {
  formatCurrency,
  formatPrice,
  formatShares,
  formatSignedCurrency,
  formatSignedPct,
} from '../utils/format';
import { EquityChart } from './EquityChart';

interface ReviewSummaryProps {
  dataset: StockDataset;
  startDate: string;
  endDate: string;
  initialCapital: number;
  metrics: TrainingMetrics;
  equityPoints: EquityPoint[];
  trades: TradeRecord[];
  isDark: boolean;
  onSelectTradeBar: (barIndex: number) => void;
  onNewRound: () => void;
  onCloseOverlay: () => void;
}

export const ReviewSummary: React.FC<ReviewSummaryProps> = ({
  dataset,
  startDate,
  endDate,
  initialCapital,
  metrics,
  equityPoints,
  trades,
  isDark,
  onSelectTradeBar,
  onNewRound,
  onCloseOverlay,
}) => {
  const colorBySign = (v: number) =>
    v > 0
      ? 'text-red-600 dark:text-red-400'
      : v < 0
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-600 dark:text-slate-300';
  const periodPnl = metrics.finalEquity - initialCapital;

  return (
    <div className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161b22]">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
        <div className="flex flex-wrap items-baseline gap-3">
          <h3 className="text-base font-semibold">复盘结算</h3>
          <span className="text-sm text-slate-500 dark:text-slate-400">
            {dataset.name} ({dataset.code}) · {startDate} 至 {endDate} · {equityPoints.length} 个交易日
            {dataset.regimeNote ? ` · ${dataset.regimeNote}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          {trades.length > 0 && (
            <button
              onClick={() => exportTradesCSV(trades, dataset.code)}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              导出交割单
            </button>
          )}
          <button
            onClick={onNewRound}
            className="inline-flex items-center gap-1.5 rounded bg-red-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
          >
            <RotateCw className="h-3.5 w-3.5" />
            再来一局
          </button>
          <button
            onClick={onCloseOverlay}
            aria-label="收起结算面板查看完整K线"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 border-b border-slate-200 sm:grid-cols-4 lg:grid-cols-8 lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">总收益率</div>
          <div className={`mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg ${colorBySign(metrics.totalReturnPct)}`}>
            {formatSignedPct(metrics.totalReturnPct)}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">同期标的涨跌</div>
          <div className={`mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg ${colorBySign(metrics.benchmarkReturnPct)}`}>
            {formatSignedPct(metrics.benchmarkReturnPct)}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">超额收益</div>
          <div className={`mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg ${colorBySign(metrics.alphaPct)}`}>
            {formatSignedPct(metrics.alphaPct)}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">当期收益</div>
          <div className={`mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg ${colorBySign(periodPnl)}`}>
            {formatSignedCurrency(periodPnl)}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">期末总资产</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg">
            {formatCurrency(metrics.finalEquity)}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">最大回撤</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-600 xl:text-lg dark:text-emerald-400">
            -{metrics.maxDrawdownPct.toFixed(2)}%
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">卖出胜率</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums xl:text-lg">
            {metrics.sellCount > 0 ? `${metrics.winRatePct.toFixed(1)}%` : '--'}
          </div>
        </div>
        <div className="px-3 py-3 xl:px-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">盈亏比 / 手续费</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
            {metrics.profitLossRatio !== null ? metrics.profitLossRatio.toFixed(2) : '--'}
            <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
              费 {formatCurrency(metrics.totalFees)}
            </span>
          </div>
        </div>
      </div>

      {/* Equity Curve & Trade Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="h-[220px] border-b border-slate-200 p-3 lg:col-span-6 lg:border-r lg:border-b-0 dark:border-slate-800">
          <EquityChart
            points={equityPoints}
            initialCapital={initialCapital}
            isDark={isDark}
          />
        </div>
        <div className="max-h-[220px] overflow-y-auto lg:col-span-6">
          {trades.length === 0 ? (
            <div className="flex h-full min-h-[140px] items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              本局未执行任何买卖操作，全周期空仓。
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-[#0d1117] dark:text-slate-400">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="px-3 py-2 font-medium">日期</th>
                  <th className="px-3 py-2 font-medium">方向</th>
                  <th className="px-3 py-2 text-right font-medium">成交价</th>
                  <th className="px-3 py-2 text-right font-medium">股数</th>
                  <th className="px-3 py-2 text-right font-medium">实现盈亏</th>
                  <th className="px-3 py-2 text-right font-medium">比例</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {trades.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => onSelectTradeBar(t.barIndex)}
                    className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <td className="px-3 py-2 font-mono tabular-nums">{t.date}</td>
                    <td
                      className={`px-3 py-2 font-medium whitespace-nowrap ${
                        t.side === 'buy'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {t.side === 'buy' ? '买入' : t.reason ? `卖出(${t.reason})` : '卖出'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatPrice(t.price)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatShares(t.shares)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums ${
                        t.realizedPnl !== undefined ? colorBySign(t.realizedPnl) : 'text-slate-400'
                      }`}
                    >
                      {t.realizedPnl !== undefined ? formatSignedCurrency(t.realizedPnl) : '--'}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums ${
                        t.returnPct !== undefined ? colorBySign(t.returnPct) : 'text-slate-400'
                      }`}
                    >
                      {t.returnPct !== undefined ? formatSignedPct(t.returnPct) : '--'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
