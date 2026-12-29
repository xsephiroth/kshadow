import React, { useState } from 'react';
import { Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  IndicatorSettings,
  MAConfig,
  MAType,
  TrainingConfig,
} from '../types/trading';
import {
  DEFAULT_INDICATOR_SETTINGS,
  DEFAULT_TRAINING_CONFIG,
} from '../utils/storage';

interface SettingsModalProps {
  open: boolean;
  initialTab?: 'indicators' | 'training';
  indicators: IndicatorSettings;
  trainingConfig: TrainingConfig;
  onSaveIndicators: (next: IndicatorSettings) => void;
  onSaveTraining: (next: TrainingConfig) => void;
  onClose: () => void;
}

const MA_COLOR_PRESETS = [
  '#f59e0b',
  '#38bdf8',
  '#e879f9',
  '#94a3b8',
  '#fb7185',
  '#34d399',
  '#a78bfa',
  '#facc15',
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'indicators',
  indicators,
  trainingConfig,
  onSaveIndicators,
  onSaveTraining,
  onClose,
}) => {
  const [tab, setTab] = useState<'indicators' | 'training'>(initialTab);
  const [draftInd, setDraftInd] = useState<IndicatorSettings>(indicators);
  const [draftTrain, setDraftTrain] = useState<TrainingConfig>(trainingConfig);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      setDraftInd(indicators);
      setDraftTrain(trainingConfig);
    }
  }, [open, initialTab, indicators, trainingConfig]);

  if (!open) return null;

  const updateMA = (id: string, patch: Partial<MAConfig>) => {
    setDraftInd((prev) => ({
      ...prev,
      mas: prev.mas.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }));
  };

  const addMA = () => {
    const usedPeriods = new Set(draftInd.mas.map((m) => m.period));
    const candidates = [5, 10, 20, 30, 60, 120, 250];
    const nextPeriod = candidates.find((p) => !usedPeriods.has(p)) ?? 30;
    const nextColor = MA_COLOR_PRESETS[draftInd.mas.length % MA_COLOR_PRESETS.length];
    const newMA: MAConfig = {
      id: `ma_${Date.now()}`,
      period: nextPeriod,
      type: 'SMA',
      color: nextColor,
      enabled: true,
    };
    setDraftInd((prev) => ({ ...prev, mas: [...prev.mas, newMA] }));
  };

  const removeMA = (id: string) => {
    setDraftInd((prev) => ({
      ...prev,
      mas: prev.mas.filter((m) => m.id !== id),
    }));
  };

  const handleReset = () => {
    if (tab === 'indicators') {
      setDraftInd(DEFAULT_INDICATOR_SETTINGS);
    } else {
      setDraftTrain(DEFAULT_TRAINING_CONFIG);
    }
  };

  const handleApply = () => {
    const sanitizedMas = draftInd.mas.map((m) => ({
      ...m,
      period: Math.max(1, Math.min(300, Math.round(m.period || 5))),
    }));
    const fast = Math.max(2, Math.min(100, Math.round(draftInd.macd.fast || 12)));
    const slow = Math.max(fast + 1, Math.min(200, Math.round(draftInd.macd.slow || 26)));
    const signal = Math.max(2, Math.min(100, Math.round(draftInd.macd.signal || 9)));

    onSaveIndicators({
      ...draftInd,
      mas: sanitizedMas,
      macd: { fast, slow, signal },
      kdj: {
        n: Math.max(2, Math.min(100, Math.round(draftInd.kdj.n || 9))),
        m1: Math.max(1, Math.min(50, Math.round(draftInd.kdj.m1 || 3))),
        m2: Math.max(1, Math.min(50, Math.round(draftInd.kdj.m2 || 3))),
      },
    });
    onSaveTraining({
      ...draftTrain,
      initialCapital: Math.max(10000, Math.round(draftTrain.initialCapital || 100000)),
      roundLength: Math.max(10, Math.min(2000, Math.round(draftTrain.roundLength || 60))),
      warmupDays: Math.max(20, Math.min(150, Math.round(draftTrain.warmupDays || 60))),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900 dark:border-slate-700/80 dark:bg-[#161b22] dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-6">
            <h2 className="text-base font-semibold">参数设置</h2>
            <div className="flex items-center gap-4 text-sm">
              <button
                onClick={() => setTab('indicators')}
                className={`border-b-2 pb-1 transition-colors whitespace-nowrap ${
                  tab === 'indicators'
                    ? 'border-red-600 font-medium text-slate-900 dark:border-red-500 dark:text-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                均线与指标
              </button>
              <button
                onClick={() => setTab('training')}
                className={`border-b-2 pb-1 transition-colors whitespace-nowrap ${
                  tab === 'training'
                    ? 'border-red-600 font-medium text-slate-900 dark:border-red-500 dark:text-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                交易规则
              </button>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭设置"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'indicators' ? (
            <div className="space-y-6">
              {/* Moving Averages */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold">主图均线配置</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      支持自定义周期、SMA / EMA 类型与线条颜色
                    </p>
                  </div>
                  <button
                    onClick={addMA}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加均线
                  </button>
                </div>
                <div className="divide-y divide-slate-200 border-t border-b border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {draftInd.mas.map((ma) => (
                    <div key={ma.id} className="flex items-center gap-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={ma.enabled}
                        onChange={(e) => updateMA(ma.id, { enabled: e.target.checked })}
                        className="h-4 w-4 rounded accent-red-600"
                      />
                      <select
                        value={ma.type}
                        onChange={(e) =>
                          updateMA(ma.id, { type: e.target.value as MAType })
                        }
                        className="rounded border border-slate-300 bg-transparent px-2 py-1 text-xs font-medium dark:border-slate-700 dark:bg-[#0d1117]"
                      >
                        <option value="SMA">SMA</option>
                        <option value="EMA">EMA</option>
                      </select>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-500 dark:text-slate-400">周期</span>
                        <input
                          type="number"
                          min={1}
                          max={300}
                          value={ma.period}
                          onChange={(e) =>
                            updateMA(ma.id, { period: Number(e.target.value) })
                          }
                          className="w-16 rounded border border-slate-300 bg-transparent px-2 py-1 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                        />
                        <span className="text-xs text-slate-500 dark:text-slate-400">日</span>
                      </div>
                      <input
                        type="color"
                        value={ma.color}
                        onChange={(e) => updateMA(ma.id, { color: e.target.value })}
                        className="h-6 w-8 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
                      />
                      <div className="ml-auto flex items-center gap-1">
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {ma.type}
                          {ma.period}
                        </span>
                        <button
                          onClick={() => removeMA(ma.id)}
                          aria-label="删除均线"
                          className="ml-2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-500 dark:hover:bg-slate-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {draftInd.mas.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-500">
                      暂无均线，点击右上角「添加均线」即可配置。
                    </p>
                  )}
                </div>
              </div>

              {/* MACD Config */}
              <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
                <h3 className="mb-1 text-sm font-semibold">MACD 参数</h3>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                  采用 A 股通用公式：MACD 柱状线 = (DIF - DEA) × 2
                </p>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      快线周期 (Short)
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      value={draftInd.macd.fast}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          macd: { ...p.macd, fast: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      慢线周期 (Long)
                    </span>
                    <input
                      type="number"
                      min={3}
                      max={200}
                      value={draftInd.macd.slow}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          macd: { ...p.macd, slow: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      信号周期 (M)
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      value={draftInd.macd.signal}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          macd: { ...p.macd, signal: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                </div>
              </div>

              {/* KDJ Config */}
              <div>
                <h3 className="mb-1 text-sm font-semibold">KDJ 参数</h3>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                  默认 (9, 3, 3)，参考线为 20 / 50 / 80
                </p>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      周期 (N)
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      value={draftInd.kdj.n}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          kdj: { ...p.kdj, n: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      K 平滑 (M1)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={draftInd.kdj.m1}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          kdj: { ...p.kdj, m1: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      D 平滑 (M2)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={draftInd.kdj.m2}
                      onChange={(e) =>
                        setDraftInd((p) => ({
                          ...p,
                          kdj: { ...p.kdj, m2: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    初始资金（元）
                  </span>
                  <input
                    type="number"
                    min={10000}
                    step={10000}
                    value={draftTrain.initialCapital}
                    onChange={(e) =>
                      setDraftTrain((p) => ({
                        ...p,
                        initialCapital: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    涨幅限制（%）
                  </span>
                  <select
                    value={draftTrain.priceLimitPct}
                    onChange={(e) =>
                      setDraftTrain((p) => ({
                        ...p,
                        priceLimitPct: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm dark:border-slate-700 dark:bg-[#0d1117]"
                  >
                    <option value={10}>±10%（主板）</option>
                    <option value={20}>±20%（创业板/科创板）</option>
                    <option value={30}>±30%（北交所）</option>
                    <option value={5}>±5%（ST）</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    单局训练交易日数
                  </span>
                  <input
                    type="number"
                    min={10}
                    max={2000}
                    step={10}
                    value={draftTrain.roundLength}
                    onChange={(e) =>
                      setDraftTrain((p) => ({
                        ...p,
                        roundLength: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    前置历史 K 线数
                  </span>
                  <input
                    type="number"
                    min={20}
                    max={150}
                    step={10}
                    value={draftTrain.warmupDays}
                    onChange={(e) =>
                      setDraftTrain((p) => ({
                        ...p,
                        warmupDays: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                  />
                </label>
              </div>

              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <h3 className="mb-3 text-sm font-semibold">交易费率（A 股模拟）</h3>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      佣金（万分之）
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.5}
                      value={Number((draftTrain.commissionRate * 10000).toFixed(2))}
                      onChange={(e) =>
                        setDraftTrain((p) => ({
                          ...p,
                          commissionRate: Number(e.target.value) / 10000,
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      最低佣金（元）
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={draftTrain.minCommission}
                      onChange={(e) =>
                        setDraftTrain((p) => ({
                          ...p,
                          minCommission: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="flex flex-col justify-end">
                    <span className="mb-1 block text-[11px] leading-tight text-slate-500 sm:text-xs dark:text-slate-400">
                      卖出印花税（万分之）
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      step={1}
                      value={Number((draftTrain.stampDutyRate * 10000).toFixed(2))}
                      onChange={(e) =>
                        setDraftTrain((p) => ({
                          ...p,
                          stampDutyRate: Number(e.target.value) / 10000,
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-[#0d1117]"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={draftTrain.blindMode}
                    onChange={(e) =>
                      setDraftTrain((p) => ({ ...p, blindMode: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-red-600"
                  />
                  <div>
                    <div className="text-sm font-medium">盲测模式</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      训练过程中隐藏股票名称与真实日期，结束复盘时统一揭晓
                    </div>
                  </div>
                </label>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={draftTrain.respectPriceLimits}
                    onChange={(e) =>
                      setDraftTrain((p) => ({
                        ...p,
                        respectPriceLimits: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 accent-red-600"
                  />
                  <div>
                    <div className="text-sm font-medium">启用涨跌停成交限制</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      涨停可卖不可买，跌停可买不可卖（含 9.99% / 19.99% 等四舍五入误差；创业板/科创板自动按 ±20% 识别）
                    </div>
                  </div>
                </label>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                提示：训练规则修改将在「开始新局」后生效；均线与 MACD/KDJ 参数保存后立即生效。
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </button>
          <div className="flex items-center gap-2.5">
            <button
              onClick={onClose}
              className="rounded border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              onClick={handleApply}
              className="rounded bg-red-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-700"
            >
              保存设置
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
