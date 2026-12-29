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
  loadActiveDatasetId,
  loadCustomDatasets,
  loadIndicatorSettings,
  loadSessionHistory,
  loadTheme,
  loadTrainingConfig,
  saveActiveDatasetId,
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
import { PWAInstallButton } from './components/PWAInstallButton';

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
  const [activeDataset, setActiveDataset] = useState<StockDataset>(() => {
    const savedId = loadActiveDatasetId();
    if (savedId) {
      const matched = customDatasets.find((d) => d.id === savedId);
      if (matched) return matched;
    }
    const totalNeeded = Math.max(
      200,
      trainingConfig.warmupDays + trainingConfig.roundLength + 60
    );
    return generateSimulatedDataset(totalNeeded, trainingConfig.priceLimitPct);
  });
  const [sessionOptions, setSessionOptions] = useState<CustomSessionOptions | null>(() => {
    const savedId = loadActiveDatasetId();
    if (savedId) {
      const matched = customDatasets.find((d) => d.id === savedId);
      if (matched) return matched.lastOptions ?? null;
    }
    return null;
  });
  const [roundKey, setRoundKey] = useState(1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'indicators' | 'training'>('indicators');

  // Persist active imported dataset selection; clear when using simulated data or after deletion fallback
  useEffect(() => {
    saveActiveDatasetId(activeDataset.source === 'imported' ? activeDataset.id : null);
  }, [activeDataset.id, activeDataset.source]);

  // Sync theme class on <html> and browser status bar theme-color
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    const themeColorMeta = document.querySelector<HTMLMetaElement>("meta[name='theme-color']");
    if (themeColorMeta) {
      themeColorMeta.content = theme === 'dark' ? '#0d1117' : '#ffffff';
    }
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

  const handleImportDatasetsBatch = useCallback((incoming: StockDataset[]) => {
    if (incoming.length === 0) return;
    setCustomDatasets((prev) => {
      const byId = new Map<string, StockDataset>();
      for (const item of incoming) {
        byId.set(item.id, item);
      }
      const updatedExisting = prev.map((existing) => byId.get(existing.id) ?? existing);
      const existingIds = new Set(prev.map((d) => d.id));
      const brandNew = incoming.filter((item) => !existingIds.has(item.id));
      const next = [...brandNew, ...updatedExisting];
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
        const totalNeeded = Math.max(
          200,
          trainingConfig.warmupDays + trainingConfig.roundLength + 60
        );
        setActiveDataset(generateSimulatedDataset(totalNeeded, trainingConfig.priceLimitPct));
        setSessionOptions(null);
        setRoundKey((k) => k + 1);
      }
    },
    [
      activeDataset.id,
      trainingConfig.warmupDays,
      trainingConfig.roundLength,
      trainingConfig.priceLimitPct,
    ]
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
    <div
      className={`w-full bg-[#f6f8fa] text-slate-900 dark:bg-[#0d1117] dark:text-[#e6edf3] ${
        activeTab === 'train'
          ? 'flex h-dvh flex-col overflow-hidden lg:min-h-[652px]'
          : 'min-h-screen overflow-x-hidden'
      }`}
    >
      {/* Clean Responsive Top Bar: 2 compact rows on mobile, single 3-zone 52px row on desktop */}
      <header className="flex max-w-full shrink-0 flex-wrap items-center justify-between border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:h-[52px] md:flex-nowrap md:gap-8 md:pl-[max(1.25rem,env(safe-area-inset-left))] md:pr-[max(1.25rem,env(safe-area-inset-right))] md:pt-0 dark:border-slate-800 dark:bg-[#0d1117]">
        {/* Zone 1: Brand icon + wordmark */}
        <button
          onClick={() => setActiveTab('train')}
          className="order-1 inline-flex min-w-0 items-center gap-2 py-2.5 pl-3 pr-2 text-sm font-bold tracking-tight whitespace-nowrap sm:text-base md:shrink-0 md:p-0"
        >
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#0d1117] ring-1 ring-slate-300/60 sm:h-7 sm:w-7 dark:ring-slate-700/80">
            <img
              src={iconMinimal}
              alt="烛影K线训练复盘"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover scale-[1.32]"
            />
          </span>
          <span className="truncate">烛影K线训练复盘</span>
        </button>

        {/* Zone 2: Navigation links */}
        <nav className="order-3 flex h-10 w-full items-center justify-around border-t border-slate-100 text-sm md:order-2 md:h-full md:w-auto md:justify-start md:gap-7 md:border-t-0 dark:border-slate-800/80">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full items-center px-2 font-medium transition-colors whitespace-nowrap shrink-0 md:px-0 ${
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
            className="relative flex h-full items-center px-2 font-medium text-slate-500 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0 md:px-0 dark:text-slate-400 dark:hover:text-slate-100"
          >
            说明
          </a>
        </nav>

        {/* Zone 3: Install + GitHub + Theme toggle + 1 Primary Action */}
        <div className="order-2 flex shrink-0 items-center gap-1.5 py-2 pr-3 sm:gap-2 md:order-3 md:gap-3 md:p-0">
          <PWAInstallButton />
          <a
            href="https://github.com/xsephiroth/kshadow"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub 仓库"
            title="GitHub 仓库"
            className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
            </svg>
          </a>
          <button
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            onClick={handleNewRound}
            className="rounded bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0 sm:px-3.5"
          >
            开始新局
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className={activeTab === 'train' ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden' : 'min-w-0'}>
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
            onImportDatasetsBatch={handleImportDatasetsBatch}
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
