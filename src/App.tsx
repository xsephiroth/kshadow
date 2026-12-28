import { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import iconMinimal from './assets/images/kshadow_icon_minimal_1798437286150.jpg';
import {
  ActiveTab,
  CustomSessionOptions,
  IndicatorSettings,
  SessionHistoryRecord,
  StockDataset,
  TrainingConfig,
} from './types/trading';
import { generateSimulatedDataset } from './utils/dataGenerator';
import {
  loadCustomDatasets,
  loadIndicatorSettings,
  loadSessionHistory,
  loadTheme,
  loadTrainingConfig,
  saveCustomDatasets,
  saveIndicatorSettings,
  saveSessionHistory,
  saveTheme,
  saveTrainingConfig,
} from './utils/storage';
import { TrainingView } from './components/TrainingView';
import { DataManagerView } from './components/DataManagerView';
import { HistoryView } from './components/HistoryView';
import { SettingsModal } from './components/SettingsModal';

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme());
  const [activeTab, setActiveTab] = useState<ActiveTab>('train');
  const [indicators, setIndicators] = useState<IndicatorSettings>(() =>
    loadIndicatorSettings()
  );
  const [trainingConfig, setTrainingConfig] = useState<TrainingConfig>(() =>
    loadTrainingConfig()
  );
  const [customDatasets, setCustomDatasets] = useState<StockDataset[]>(() =>
    loadCustomDatasets()
  );
  const [history, setHistory] = useState<SessionHistoryRecord[]>(() =>
    loadSessionHistory()
  );
  const [activeDataset, setActiveDataset] = useState<StockDataset>(() =>
    generateSimulatedDataset(240)
  );
  const [sessionOptions, setSessionOptions] = useState<CustomSessionOptions | null>(null);
  const [roundKey, setRoundKey] = useState(1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'indicators' | 'training'>('indicators');

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    saveTheme(theme);
  }, [theme]);

  // Dynamically resolve canonical URL and og:url for SPA routing/sharing
  useEffect(() => {
    const currentUrl = `${window.location.origin}${window.location.pathname}`;
    let canonical = document.querySelector<HTMLLinkElement>("link[rel='canonical']");
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = currentUrl;

    let ogUrl = document.querySelector<HTMLMetaElement>("meta[property='og:url']");
    if (!ogUrl) {
      ogUrl = document.createElement('meta');
      ogUrl.setAttribute('property', 'og:url');
      document.head.appendChild(ogUrl);
    }
    ogUrl.content = currentUrl;
  }, []);

  const handleUpdateIndicators = useCallback((next: IndicatorSettings) => {
    setIndicators(next);
    saveIndicatorSettings(next);
  }, []);

  const handleUpdateTrainingConfig = useCallback((next: TrainingConfig) => {
    setTrainingConfig(next);
    saveTrainingConfig(next);
  }, []);

  const handleNewRound = useCallback(() => {
    if (activeDataset.source === 'simulated') {
      const totalNeeded = Math.max(
        200,
        trainingConfig.warmupDays + trainingConfig.roundLength + 60
      );
      setActiveDataset(generateSimulatedDataset(totalNeeded, trainingConfig.priceLimitPct));
    }
    setRoundKey((k) => k + 1);
    setActiveTab('train');
  }, [
    activeDataset.source,
    trainingConfig.warmupDays,
    trainingConfig.roundLength,
    trainingConfig.priceLimitPct,
  ]);

  const handleStartNewSimulated = useCallback(() => {
    const totalNeeded = Math.max(
      200,
      trainingConfig.warmupDays + trainingConfig.roundLength + 60
    );
    setActiveDataset(generateSimulatedDataset(totalNeeded, trainingConfig.priceLimitPct));
    setSessionOptions(null);
    setRoundKey((k) => k + 1);
    setActiveTab('train');
  }, [trainingConfig.warmupDays, trainingConfig.roundLength, trainingConfig.priceLimitPct]);

  const handleImportDataset = useCallback((dataset: StockDataset) => {
    setCustomDatasets((prev) => {
      const next = [dataset, ...prev];
      saveCustomDatasets(next);
      return next;
    });
  }, []);

  const handleDeleteDataset = useCallback(
    (id: string) => {
      setCustomDatasets((prev) => {
        const next = prev.filter((d) => d.id !== id);
        saveCustomDatasets(next);
        return next;
      });
      if (activeDataset.id === id) {
        setActiveDataset(generateSimulatedDataset(240));
        setSessionOptions(null);
        setRoundKey((k) => k + 1);
      }
    },
    [activeDataset.id]
  );

  const handleStartWithDataset = useCallback(
    (dataset: StockDataset, options?: CustomSessionOptions, priceLimitPct?: number) => {
      const nextOpts = options ?? dataset.lastOptions ?? null;
      const updatedDataset: StockDataset = {
        ...dataset,
        ...(options ? { lastOptions: options } : {}),
        ...(priceLimitPct !== undefined ? { priceLimitPct } : {}),
      };
      if (options || priceLimitPct !== undefined) {
        setCustomDatasets((prev) => {
          const next = prev.map((d) => (d.id === dataset.id ? updatedDataset : d));
          saveCustomDatasets(next);
          return next;
        });
      }
      setActiveDataset(updatedDataset);
      setSessionOptions(nextOpts);
      setRoundKey((k) => k + 1);
      setActiveTab('train');
    },
    []
  );

  const handleRecordCompleted = useCallback((record: SessionHistoryRecord) => {
    setHistory((prev) => {
      const next = [record, ...prev].slice(0, 100);
      saveSessionHistory(next);
      return next;
    });
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    saveSessionHistory([]);
  }, []);

  const openSettings = useCallback((tab: 'indicators' | 'training' = 'indicators') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'train', label: '训练' },
    { id: 'history', label: '战绩' },
    { id: 'data', label: '数据' },
  ];

  return (
    <div className="min-h-screen bg-[#f6f8fa] text-slate-900 dark:bg-[#0d1117] dark:text-[#e6edf3]">
      {/* Clean 3-Zone Top Bar */}
      <header className="flex h-[52px] items-center justify-between gap-8 border-b border-slate-200 bg-white px-5 dark:border-slate-800 dark:bg-[#0d1117]">
        {/* Zone 1: Brand icon + wordmark */}
        <button
          onClick={() => setActiveTab('train')}
          className="inline-flex items-center gap-2.5 text-base font-bold tracking-tight whitespace-nowrap shrink-0"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#0d1117] ring-1 ring-slate-300/60 dark:ring-slate-700/80">
            <img
              src={iconMinimal}
              alt="烛影K线训练复盘"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover scale-[1.32]"
            />
          </span>
          烛影K线训练复盘
        </button>

        {/* Zone 2: Navigation links */}
        <nav className="flex h-full items-center gap-7 text-sm">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full items-center font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute right-0 bottom-0 left-0 h-0.5 bg-red-600 dark:bg-red-500" />
                )}
              </button>
            );
          })}
          <a
            href="/guide.html"
            className="relative flex h-full items-center font-medium text-slate-500 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-400 dark:hover:text-slate-100"
          >
            说明
          </a>
        </nav>

        {/* Zone 3: Theme toggle + 1 Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            onClick={handleNewRound}
            className="rounded bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            开始新局
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main>
        {activeTab === 'train' && (
          <TrainingView
            dataset={activeDataset}
            sessionOptions={sessionOptions}
            roundKey={roundKey}
            indicators={indicators}
            trainingConfig={trainingConfig}
            isDark={theme === 'dark'}
            isModalOpen={settingsOpen}
            onUpdateIndicators={handleUpdateIndicators}
            onOpenSettings={openSettings}
            onNewRound={handleNewRound}
            onRecordCompleted={handleRecordCompleted}
          />
        )}
        {activeTab === 'history' && (
          <HistoryView
            records={history}
            onClearHistory={handleClearHistory}
            onStartTraining={() => setActiveTab('train')}
          />
        )}
        {activeTab === 'data' && (
          <DataManagerView
            datasets={customDatasets}
            activeDatasetId={activeDataset.id}
            defaultRoundLength={trainingConfig.roundLength}
            onImportDataset={handleImportDataset}
            onDeleteDataset={handleDeleteDataset}
            onStartWithDataset={handleStartWithDataset}
            onStartNewSimulated={handleStartNewSimulated}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        indicators={indicators}
        trainingConfig={trainingConfig}
        onSaveIndicators={handleUpdateIndicators}
        onSaveTraining={handleUpdateTrainingConfig}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
