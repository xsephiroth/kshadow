import {
  IndicatorSettings,
  SessionHistoryRecord,
  StockDataset,
  TrainingConfig,
} from '../types/trading';

const KEYS = {
  INDICATOR_SETTINGS: 'ashare_trainer_indicators_v1',
  TRAINING_CONFIG: 'ashare_trainer_config_v2',
  CUSTOM_DATASETS: 'ashare_trainer_datasets_v1',
  SESSION_HISTORY: 'ashare_trainer_history_v1',
  THEME: 'ashare_trainer_theme_v1',
  VISIBLE_COUNT: 'ashare_trainer_visible_count_v1',
  ACTIVE_DATASET_ID: 'ashare_trainer_active_dataset_id_v1',
};

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  mas: [
    { id: 'ma5', period: 5, type: 'SMA', color: '#f59e0b', enabled: true },
    { id: 'ma10', period: 10, type: 'SMA', color: '#38bdf8', enabled: true },
    { id: 'ma20', period: 20, type: 'SMA', color: '#e879f9', enabled: true },
    { id: 'ma60', period: 60, type: 'SMA', color: '#94a3b8', enabled: true },
  ],
  macd: { fast: 12, slow: 26, signal: 9 },
  kdj: { n: 9, m1: 3, m2: 3 },
  showVolume: true,
  showMACD: true,
  showKDJ: false,
};

export const DEFAULT_TRAINING_CONFIG: TrainingConfig = {
  initialCapital: 100000,
  commissionRate: 0.00025,
  minCommission: 5,
  stampDutyRate: 0.0005,
  roundLength: 60,
  warmupDays: 60,
  respectPriceLimits: true,
  blindMode: true,
  priceLimitPct: 10,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadIndicatorSettings(): IndicatorSettings {
  const saved = safeRead<Partial<IndicatorSettings> & { subMode?: string }>(
    KEYS.INDICATOR_SETTINGS,
    {}
  );
  const legacySub = saved.subMode;
  const showMACD =
    saved.showMACD ??
    (legacySub ? legacySub === 'macd' || legacySub === 'both' : DEFAULT_INDICATOR_SETTINGS.showMACD);
  const showKDJ =
    saved.showKDJ ??
    (legacySub ? legacySub === 'kdj' || legacySub === 'both' : DEFAULT_INDICATOR_SETTINGS.showKDJ);

  return {
    mas: Array.isArray(saved.mas) && saved.mas.length > 0 ? saved.mas : DEFAULT_INDICATOR_SETTINGS.mas,
    macd: { ...DEFAULT_INDICATOR_SETTINGS.macd, ...(saved.macd ?? {}) },
    kdj: { ...DEFAULT_INDICATOR_SETTINGS.kdj, ...(saved.kdj ?? {}) },
    showVolume: saved.showVolume ?? DEFAULT_INDICATOR_SETTINGS.showVolume,
    showMACD,
    showKDJ,
  };
}

export function saveIndicatorSettings(settings: IndicatorSettings): void {
  safeWrite(KEYS.INDICATOR_SETTINGS, settings);
}

export function loadTrainingConfig(): TrainingConfig {
  const saved = safeRead<Partial<TrainingConfig>>(KEYS.TRAINING_CONFIG, {});
  return { ...DEFAULT_TRAINING_CONFIG, ...saved };
}

export function saveTrainingConfig(config: TrainingConfig): void {
  safeWrite(KEYS.TRAINING_CONFIG, config);
}

export function loadCustomDatasets(): StockDataset[] {
  return safeRead<StockDataset[]>(KEYS.CUSTOM_DATASETS, []);
}

export function saveCustomDatasets(datasets: StockDataset[]): void {
  safeWrite(KEYS.CUSTOM_DATASETS, datasets);
}

export function loadSessionHistory(): SessionHistoryRecord[] {
  return safeRead<SessionHistoryRecord[]>(KEYS.SESSION_HISTORY, []);
}

export function saveSessionHistory(records: SessionHistoryRecord[]): void {
  safeWrite(KEYS.SESSION_HISTORY, records);
}

export function loadTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(KEYS.THEME);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

export function saveTheme(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(KEYS.THEME, theme);
  } catch {
    // ignore
  }
}

export function loadVisibleCount(fallback = 80): number {
  try {
    const raw = localStorage.getItem(KEYS.VISIBLE_COUNT);
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(12, Math.min(300, Math.round(n)));
  } catch {
    return fallback;
  }
}

export function saveVisibleCount(count: number): void {
  try {
    const clamped = Math.max(12, Math.min(300, Math.round(count)));
    localStorage.setItem(KEYS.VISIBLE_COUNT, String(clamped));
  } catch {
    // ignore
  }
}

export function loadActiveDatasetId(): string | null {
  try {
    const id = localStorage.getItem(KEYS.ACTIVE_DATASET_ID);
    return id && id.trim() ? id : null;
  } catch {
    return null;
  }
}

export function saveActiveDatasetId(id: string | null): void {
  try {
    if (id && id.trim()) {
      localStorage.setItem(KEYS.ACTIVE_DATASET_ID, id);
    } else {
      localStorage.removeItem(KEYS.ACTIVE_DATASET_ID);
    }
  } catch {
    // ignore
  }
}
