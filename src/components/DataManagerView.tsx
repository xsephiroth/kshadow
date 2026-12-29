import React, { useRef, useState } from 'react';
import { Calendar, Download, Play, QrCode, Trash2, Upload } from 'lucide-react';
import { CustomSessionOptions, StockDataset } from '../types/trading';
import {
  buildBarsFromTable,
  ColumnMapping,
  decodeMarketBuffer,
  downloadTextFile,
  generateSampleCSV,
  parseExcelBuffer,
  ParsedTableResult,
  parseRawMarketData,
} from '../utils/csvParser';
import { inferPriceLimitPct } from '../utils/format';
import { tryParseDatasetsBundle } from '../utils/datasetSync';
import { LanSyncModal } from './LanSyncModal';

interface DataManagerViewProps {
  datasets: StockDataset[];
  activeDatasetId: string;
  defaultRoundLength: number;
  onImportDataset: (dataset: StockDataset) => void;
  onImportDatasetsBatch: (datasets: StockDataset[]) => void;
  onDeleteDataset: (id: string) => void;
  onStartWithDataset: (
    dataset: StockDataset,
    options?: CustomSessionOptions,
    priceLimitPct?: number
  ) => void;
  onStartNewSimulated: () => void;
}

const FIELD_LABELS: { key: keyof ColumnMapping; label: string; required: boolean }[] = [
  { key: 'date', label: '日期 (Date)', required: true },
  { key: 'open', label: '开盘价 (Open)', required: true },
  { key: 'high', label: '最高价 (High)', required: true },
  { key: 'low', label: '最低价 (Low)', required: true },
  { key: 'close', label: '收盘价 (Close)', required: true },
  { key: 'volume', label: '成交量 (Volume)', required: false },
  { key: 'amount', label: '成交额 (Amount)', required: false },
];

export const DataManagerView: React.FC<DataManagerViewProps> = ({
  datasets,
  activeDatasetId,
  defaultRoundLength,
  onImportDataset,
  onImportDatasetsBatch,
  onDeleteDataset,
  onStartWithDataset,
  onStartNewSimulated,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<ParsedTableResult | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);

  // Per-dataset inline launch config state
  const [configOpenId, setConfigOpenId] = useState<string | null>(null);
  const [draftStartDate, setDraftStartDate] = useState<string>('');
  const [draftUnlimited, setDraftUnlimited] = useState<boolean>(false);
  const [draftMaxDays, setDraftMaxDays] = useState<number>(defaultRoundLength);
  const [draftLimitPct, setDraftLimitPct] = useState<number>(10);
  const [importLimitPct, setImportLimitPct] = useState<string>('auto');

  const openDatasetConfig = (ds: StockDataset) => {
    if (configOpenId === ds.id) {
      setConfigOpenId(null);
      return;
    }
    setConfigOpenId(ds.id);
    setDraftStartDate(ds.lastOptions?.startDate ?? '');
    setDraftLimitPct(ds.priceLimitPct ?? inferPriceLimitPct(ds.code, ds.name, 10));
    if (ds.lastOptions && 'maxDays' in ds.lastOptions) {
      if (ds.lastOptions.maxDays === null) {
        setDraftUnlimited(true);
        setDraftMaxDays(defaultRoundLength);
      } else {
        setDraftUnlimited(false);
        setDraftMaxDays(ds.lastOptions.maxDays ?? defaultRoundLength);
      }
    } else {
      setDraftUnlimited(false);
      setDraftMaxDays(defaultRoundLength);
    }
  };

  const applyParsedResult = (result: ParsedTableResult, fallbackName?: string) => {
    setParsed(result);
    setMapping(result.suggestedMapping);
    if (fallbackName && !nameInput) {
      const clean = fallbackName.replace(/\.(csv|tsv|txt|xlsx?|html?|json)$/i, '');
      setNameInput(clean);
      const codeMatch = clean.match(/\b(\d{6})\b/);
      if (codeMatch && !codeInput) setCodeInput(codeMatch[1]);
    }
  };

  const handleParseText = (text: string, fallbackName?: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = parseRawMarketData(text);
      applyParsedResult(result, fallbackName);
    } catch (err) {
      setParsed(null);
      setMapping(null);
      setErrorMsg(err instanceof Error ? err.message : '数据解析失败，请检查格式。');
    }
  };

  const handleFile = (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const buffer = reader.result as ArrayBuffer;
        const decoded = decodeMarketBuffer(buffer);
        if (decoded.kind === 'excel') {
          const result = parseExcelBuffer(buffer);
          const previewText = [
            result.headers.join('\t'),
            ...result.rows.slice(0, 100).map((r) => r.join('\t')),
          ].join('\n');
          setRawText(previewText);
          applyParsedResult(result, file.name);
        } else {
          if (/\.json$/i.test(file.name)) {
            const bundle = tryParseDatasetsBundle(decoded.text);
            if (bundle && bundle.length > 0) {
              onImportDatasetsBatch(bundle);
              setParsed(null);
              setMapping(null);
              setRawText('');
              setSuccessMsg(
                `已从数据包导入 ${bundle.length} 组数据源：${bundle.map((d) => d.name).join('、')}。`
              );
              return;
            }
          }
          setRawText(decoded.text.slice(0, 80000));
          handleParseText(decoded.text, file.name);
        }
      } catch (err) {
        setParsed(null);
        setMapping(null);
        setErrorMsg(err instanceof Error ? err.message : '文件解析失败，请检查格式。');
      }
    };
    reader.onerror = () => setErrorMsg('文件读取失败。');
    reader.readAsArrayBuffer(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const handleConfirmImport = () => {
    if (!parsed || !mapping) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const { bars, skippedCount } = buildBarsFromTable(parsed.rows, mapping);
      const finalName = nameInput.trim() || `导入标的 ${datasets.length + 1}`;
      const finalCode = codeInput.trim() || `DS${String(Date.now()).slice(-4)}`;
      const detectedLimit =
        importLimitPct === 'auto'
          ? inferPriceLimitPct(finalCode, finalName, 10)
          : Number(importLimitPct);
      const newDataset: StockDataset = {
        id: `imp-${Date.now()}`,
        name: finalName,
        code: finalCode,
        source: 'imported',
        bars,
        priceLimitPct: detectedLimit,
        createdAt: new Date().toISOString(),
      };
      onImportDataset(newDataset);
      setSuccessMsg(
        `已成功导入「${finalName}」共 ${bars.length} 根日 K 线（涨跌幅 ±${detectedLimit}%）${
          skippedCount > 0 ? `，已跳过 ${skippedCount} 行异常数据` : ''
        }${bars.length < 30 ? '。数据量较少，建议导入 30 根以上以完整展示均线与指标' : ''}。`
      );
      setParsed(null);
      setMapping(null);
      setRawText('');
      setNameInput('');
      setCodeInput('');
      setImportLimitPct('auto');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '导入失败。');
    }
  };

  const handleDownloadSample = () => {
    downloadTextFile('A股日K线导入示例.csv', generateSampleCSV());
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      {/* Header */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">数据源管理</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            导入自定义 A 股日 K 线 TXT / CSV 文件，或使用随机模拟行情进行复盘训练
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setSyncOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <QrCode className="h-3.5 w-3.5" />
            跨设备同步
          </button>
          <button
            onClick={handleDownloadSample}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            下载 CSV 示例模板
          </button>
          <button
            onClick={onStartNewSimulated}
            className="inline-flex items-center gap-1.5 rounded bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            生成随机行情并训练
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Import Workflow */}
        <section className="space-y-5 lg:col-span-7">
          <h2 className="text-base font-semibold">导入自定义行情文件</h2>

          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${
              isDragging
                ? 'border-red-500 bg-red-500/5'
                : 'border-slate-300 bg-white hover:border-slate-400 dark:border-slate-700 dark:bg-[#161b22] dark:hover:border-slate-500'
            }`}
          >
            <Upload className="mb-2.5 h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium">拖拽 TXT / CSV 文件到此处，或点击选择</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              已适配同花顺 PC 版和同花顺远航版导出的数据格式，自动识别 UTF-8 / UTF-16 / GBK 编码
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt,.xls,.xlsx,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
                e.target.value = '';
              }}
            />
          </div>

          {/* Paste area */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                或者直接粘贴 TXT / CSV 文本
              </label>
              <button
                onClick={() => handleParseText(rawText)}
                disabled={!rawText.trim()}
                className="text-xs font-medium text-red-600 hover:underline disabled:text-slate-400 dark:text-red-400"
              >
                解析文本
              </button>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData('text');
                if (pasted && pasted.includes('\n')) {
                  window.setTimeout(() => handleParseText(pasted), 0);
                }
              }}
              placeholder={`日期,开盘,最高,最低,收盘,成交量\n2024-01-02,16.50,16.92,16.38,16.80,12450000`}
              rows={5}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-[#161b22]"
            />
          </div>

          {errorMsg && (
            <div className="rounded border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
              {successMsg}
            </div>
          )}

          {/* Column Mapping & Preview */}
          {parsed && mapping && (
            <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#161b22]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  字段映射与预览（共检测到 {parsed.rows.length} 行）
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  格式:{' '}
                  {parsed.format === 'space'
                    ? '空格对齐'
                    : parsed.format === 'tsv'
                    ? 'TSV'
                    : parsed.format === 'excel'
                    ? 'Excel'
                    : parsed.format === 'html'
                    ? 'HTML表格'
                    : parsed.format.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    标的备注名称
                  </span>
                  <input
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="如：贵州茅台 / 宁德时代"
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    股票代码（可选）
                  </span>
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="如：300750"
                    className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    涨幅限制
                  </span>
                  <select
                    value={importLimitPct}
                    onChange={(e) => setImportLimitPct(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-transparent px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                  >
                    <option value="auto">
                      自动（±{inferPriceLimitPct(codeInput, nameInput, 10)}%）
                    </option>
                    <option value="10">±10%（主板）</option>
                    <option value="20">±20%（创业板/科创板）</option>
                    <option value="30">±30%（北交所）</option>
                    <option value="5">±5%（ST）</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {FIELD_LABELS.map((f) => (
                  <label key={f.key} className="block">
                    <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                      {f.label}
                      {f.required ? ' *' : ''}
                    </span>
                    <select
                      value={mapping[f.key]}
                      onChange={(e) =>
                        setMapping((m) =>
                          m ? { ...m, [f.key]: Number(e.target.value) } : m
                        )
                      }
                      className="w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                    >
                      <option value={-1}>{f.required ? '请选择' : '（无）'}</option>
                      {parsed.headers.map((h, idx) => (
                        <option key={`${h}-${idx}`} value={idx}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              {/* Preview table */}
              <div className="overflow-x-auto border-t border-slate-200 pt-3 dark:border-slate-800">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      {parsed.headers.map((h, idx) => (
                        <th key={idx} className="px-2 py-1.5 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {parsed.rows.slice(0, 5).map((r, rIdx) => (
                      <tr key={rIdx}>
                        {parsed.headers.map((_, cIdx) => (
                          <td key={cIdx} className="px-2 py-1 whitespace-nowrap">
                            {r[cIdx] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2.5 pt-1">
                <button
                  onClick={() => {
                    setParsed(null);
                    setMapping(null);
                  }}
                  className="rounded border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  onClick={handleConfirmImport}
                  className="rounded bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                >
                  确认导入并保存到本地
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right: Saved Datasets */}
        <section className="space-y-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">已保存的自定义数据源</h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {datasets.length} 组
            </span>
          </div>

          {datasets.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white px-5 py-10 text-center dark:border-slate-800 dark:bg-[#161b22]">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                暂未导入外部数据
              </p>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                当前默认使用系统内置的随机模拟行情。在左侧上传任意 A 股日线 TXT / CSV 文件后即可反复加载训练。
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#161b22]">
              {datasets.map((ds) => {
                const isActive = ds.id === activeDatasetId;
                const firstDate = ds.bars[0]?.date ?? '';
                const lastDate = ds.bars[ds.bars.length - 1]?.date ?? '';
                const isExpanded = configOpenId === ds.id;

                // Compute live preview when expanded
                let matchedStartIdx = 0;
                if (draftStartDate) {
                  const found = ds.bars.findIndex((b) => b.date >= draftStartDate);
                  matchedStartIdx = found === -1 ? Math.max(0, ds.bars.length - 1) : found;
                }
                const remainingAfterStart = Math.max(1, ds.bars.length - matchedStartIdx);
                const actualLen = draftUnlimited
                  ? remainingAfterStart
                  : Math.min(Math.max(1, draftMaxDays || 1), remainingAfterStart);
                const projectedEndIdx = Math.min(ds.bars.length - 1, matchedStartIdx + actualLen - 1);
                const savedHint = ds.lastOptions
                  ? `${ds.lastOptions.startDate ? `自 ${ds.lastOptions.startDate}` : '随机起点'} · ${
                      ds.lastOptions.maxDays === null
                        ? '不限时长'
                        : `上限 ${ds.lastOptions.maxDays ?? defaultRoundLength} 日`
                    }`
                  : null;

                return (
                  <div key={ds.id} className="px-4 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold">{ds.name}</span>
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {ds.code}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {ds.bars.length} 根日线 · ±{ds.priceLimitPct ?? inferPriceLimitPct(ds.code, ds.name, 10)}% · {firstDate} 至 {lastDate}
                          {isActive ? ' · 当前使用' : ''}
                        </div>
                        {savedHint && !isExpanded && (
                          <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                            上次配置：{savedHint}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => openDatasetConfig(ds)}
                          title="配置开始日期与时长上限"
                          aria-label="配置开始日期与时长上限"
                          className={`rounded border px-2 py-1.5 text-xs transition-colors ${
                            isExpanded
                              ? 'border-red-500/60 bg-red-500/10 text-red-600 dark:text-red-400'
                              : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Calendar className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => onStartWithDataset(ds, ds.lastOptions)}
                          className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white whitespace-nowrap"
                        >
                          <Play className="h-3 w-3" />
                          训练
                        </button>
                        <button
                          onClick={() => onDeleteDataset(ds.id)}
                          aria-label={`删除 ${ds.name}`}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-500 dark:hover:bg-slate-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3.5 space-y-3 border-t border-slate-200 pt-3.5 dark:border-slate-800">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <label className="block">
                            <div className="mb-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                              <span>开始日期（留空则随机）</span>
                              <div className="flex items-center gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setDraftStartDate(firstDate.slice(0, 10))}
                                  className="hover:text-slate-900 dark:hover:text-slate-200"
                                >
                                  最早
                                </button>
                                {draftStartDate && (
                                  <button
                                    type="button"
                                    onClick={() => setDraftStartDate('')}
                                    className="hover:text-red-500"
                                  >
                                    清空
                                  </button>
                                )}
                              </div>
                            </div>
                            <input
                              type="date"
                              min={firstDate.slice(0, 10)}
                              max={lastDate.slice(0, 10)}
                              value={draftStartDate}
                              onChange={(e) => setDraftStartDate(e.target.value)}
                              className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-[#0d1117]"
                            />
                          </label>

                          <div>
                            <div className="mb-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                              <span>时长上限（交易日）</span>
                              <label className="inline-flex cursor-pointer items-center gap-1 text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={draftUnlimited}
                                  onChange={(e) => setDraftUnlimited(e.target.checked)}
                                  className="h-3 w-3 accent-red-600"
                                />
                                不限
                              </label>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={1}
                                max={ds.bars.length}
                                disabled={draftUnlimited}
                                value={draftUnlimited ? remainingAfterStart : draftMaxDays}
                                onChange={(e) =>
                                  setDraftMaxDays(
                                    Math.max(1, Math.min(ds.bars.length, Number(e.target.value) || 1))
                                  )
                                }
                                className="w-full rounded border border-slate-300 bg-transparent px-2.5 py-1.5 font-mono text-xs tabular-nums disabled:opacity-50 dark:border-slate-700 dark:bg-[#0d1117]"
                              />
                              {[60, 120, 250].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    setDraftUnlimited(false);
                                    setDraftMaxDays(Math.min(preset, ds.bars.length));
                                  }}
                                  className="shrink-0 rounded border border-slate-300 px-1.5 py-1 font-mono text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <label className="inline-flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                涨幅
                              </span>
                              <select
                                value={draftLimitPct}
                                onChange={(e) => setDraftLimitPct(Number(e.target.value))}
                                aria-label="涨幅限制"
                                className="rounded border border-slate-300 bg-transparent px-1.5 py-0.5 font-mono text-[11px] dark:border-slate-700 dark:bg-[#0d1117]"
                              >
                                <option value={10}>±10%</option>
                                <option value={20}>±20%</option>
                                <option value={30}>±30%</option>
                                <option value={5}>±5%</option>
                              </select>
                            </label>
                            <span className="font-mono tabular-nums">
                              {draftStartDate
                                ? `起点 ${ds.bars[matchedStartIdx]?.date}（历史 ${matchedStartIdx} 根）→ ${
                                    draftUnlimited ? '至末尾' : ds.bars[projectedEndIdx]?.date
                                  } · 共 ${actualLen} 日`
                                : `随机起点 · ${
                                    draftUnlimited
                                      ? '训练至末尾'
                                      : `最多 ${Math.min(Math.max(1, draftMaxDays || 1), ds.bars.length)} 日`
                                  }`}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const opts: CustomSessionOptions = {
                                startDate: draftStartDate || null,
                                maxDays: draftUnlimited
                                  ? null
                                  : Math.max(1, Math.round(draftMaxDays || defaultRoundLength)),
                              };
                              setConfigOpenId(null);
                              onStartWithDataset(ds, opts, draftLimitPct);
                            }}
                            className="inline-flex items-center gap-1 rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                          >
                            <Play className="h-3 w-3" />
                            按此配置开始
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            数据格式说明：导入数据仅保存在浏览器本地（localStorage），不会上传至任何服务器；跨设备同步通过二维码或局域网 P2P 直连完成，数据不经任何中转。目前已测试支持同花顺 PC 版与同花顺远航版导出的 TXT / CSV 文件。
          </div>
        </section>
      </div>

      <LanSyncModal
        open={syncOpen}
        datasets={datasets}
        activeDatasetId={activeDatasetId}
        onImportDatasets={(incoming) => {
          onImportDatasetsBatch(incoming);
          setSuccessMsg(
            `已通过跨设备同步导入 ${incoming.length} 组数据源：${incoming
              .map((d) => d.name)
              .join('、')}。`
          );
          setErrorMsg(null);
        }}
        onClose={() => setSyncOpen(false)}
      />
    </div>
  );
};
