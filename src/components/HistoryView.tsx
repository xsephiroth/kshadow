import React, { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { SessionHistoryRecord } from '../types/trading';
import { formatSignedPct } from '../utils/format';

interface HistoryViewProps {
  records: SessionHistoryRecord[];
  onClearHistory: () => void;
  onStartTraining: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  records,
  onClearHistory,
  onStartTraining,
}) => {
  const stats = useMemo(() => {
    if (records.length === 0) return null;
    const avgReturn =
      records.reduce((s, r) => s + r.metrics.totalReturnPct, 0) / records.length;
    const avgAlpha =
      records.reduce((s, r) => s + r.metrics.alphaPct, 0) / records.length;
    const profitableRounds = records.filter((r) => r.metrics.totalReturnPct > 0).length;
    const beatBenchRounds = records.filter((r) => r.metrics.alphaPct > 0).length;
    const bestReturn = Math.max(...records.map((r) => r.metrics.totalReturnPct));
    return {
      totalRounds: records.length,
      avgReturn,
      avgAlpha,
      roundWinRate: (profitableRounds / records.length) * 100,
      beatBenchRate: (beatBenchRounds / records.length) * 100,
      bestReturn,
    };
  }, [records]);

  const colorBySign = (v: number) =>
    v > 0
      ? 'text-red-600 dark:text-red-400'
      : v < 0
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-600 dark:text-slate-300';

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">历史战绩</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            汇总历次复盘训练的收益率、超额收益与最大回撤表现
          </p>
        </div>
        {records.length > 0 && (
          <button
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-red-500 hover:text-red-600 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:border-red-500 dark:hover:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空记录
          </button>
        )}
      </div>

      {records.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-16 text-center dark:border-slate-800 dark:bg-[#161b22]">
          <p className="text-base font-medium">还没有已完成的训练记录</p>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            完成一局 K 线训练或点击「结束复盘」后，成绩将自动保存在这里。
          </p>
          <button
            onClick={onStartTraining}
            className="mt-6 rounded-md bg-red-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-red-700"
          >
            前往训练
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Aggregate stats */}
          {stats && (
            <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-[#161b22]">
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">累计局数</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {stats.totalRounds}
                </div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">平均收益率</div>
                <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${colorBySign(stats.avgReturn)}`}>
                  {formatSignedPct(stats.avgReturn)}
                </div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">平均超额收益</div>
                <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${colorBySign(stats.avgAlpha)}`}>
                  {formatSignedPct(stats.avgAlpha)}
                </div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">盈利局占比</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {stats.roundWinRate.toFixed(0)}%
                </div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">跑赢基准占比</div>
                <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
                  {stats.beatBenchRate.toFixed(0)}%
                </div>
              </div>
              <div className="px-4 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">最佳单局</div>
                <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${colorBySign(stats.bestReturn)}`}>
                  {formatSignedPct(stats.bestReturn)}
                </div>
              </div>
            </div>
          )}

          {/* Records Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161b22]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0d1117] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">标的</th>
                  <th className="px-4 py-3 font-medium">来源</th>
                  <th className="px-4 py-3 font-medium">训练区间</th>
                  <th className="px-4 py-3 text-right font-medium">天数</th>
                  <th className="px-4 py-3 text-right font-medium">成交笔数</th>
                  <th className="px-4 py-3 text-right font-medium">收益率</th>
                  <th className="px-4 py-3 text-right font-medium">标的涨跌</th>
                  <th className="px-4 py-3 text-right font-medium">超额收益</th>
                  <th className="px-4 py-3 text-right font-medium">最大回撤</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {records.map((r) => (
                  <tr
                    key={r.id}
                    className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium">{r.datasetName}</div>
                      <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {r.datasetCode}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      {r.source === 'simulated' ? '随机模拟' : '导入数据'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                      {r.startDate} ~ {r.endDate}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.tradingDays}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.metrics.totalTrades}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${colorBySign(r.metrics.totalReturnPct)}`}>
                      {formatSignedPct(r.metrics.totalReturnPct)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums ${colorBySign(r.metrics.benchmarkReturnPct)}`}>
                      {formatSignedPct(r.metrics.benchmarkReturnPct)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums ${colorBySign(r.metrics.alphaPct)}`}>
                      {formatSignedPct(r.metrics.alphaPct)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      -{r.metrics.maxDrawdownPct.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
