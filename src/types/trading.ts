export interface KLineBar {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // shares or lots (normalized to shares or raw unit)
  amount?: number;
}

export type MAType = 'SMA' | 'EMA';

export interface MAConfig {
  id: string;
  period: number;
  type: MAType;
  color: string;
  enabled: boolean;
}

export interface MACDConfig {
  fast: number; // default 12
  slow: number; // default 26
  signal: number; // default 9
}

export interface KDJConfig {
  n: number; // default 9
  m1: number; // default 3
  m2: number; // default 3
}

export interface IndicatorSettings {
  mas: MAConfig[];
  macd: MACDConfig;
  kdj: KDJConfig;
  showVolume: boolean;
  showMACD: boolean;
  showKDJ: boolean;
}

export interface TrainingConfig {
  initialCapital: number; // default 100000
  commissionRate: number; // default 0.00025 (万2.5)
  minCommission: number; // default 5 RMB
  stampDutyRate: number; // default 0.0005 (万5 sell only)
  roundLength: number; // default 60 trading days
  warmupDays: number; // default 60 historical days shown before day 1
  respectPriceLimits: boolean; // default false: block buy at limit-up / sell at limit-down
  blindMode: boolean; // default true: hide dataset real name/dates hint during round
  priceLimitPct: number; // default 10 (±10% for main board, 20 for ChiNext/STAR)
}

export interface CustomSessionOptions {
  startDate?: string | null; // YYYY-MM-DD, null/empty = random/default start
  maxDays?: number | null; // positive integer, null = unlimited (until end of dataset)
}

export interface StockDataset {
  id: string;
  name: string;
  code: string;
  source: 'simulated' | 'imported';
  bars: KLineBar[];
  createdAt: string;
  regimeNote?: string;
  priceLimitPct?: number; // 10, 20, 30, or 5
  lastOptions?: CustomSessionOptions;
}

export type TradeSide = 'buy' | 'sell';

export interface TradeRecord {
  id: string;
  barIndex: number;
  date: string;
  side: TradeSide;
  price: number;
  shares: number;
  amount: number; // gross trade value
  fee: number;
  realizedPnl?: number; // for sell trades
  returnPct?: number; // for sell trades relative to avgCost
  reason?: string;
}

export interface EquityPoint {
  barIndex: number;
  date: string;
  totalEquity: number;
  benchmarkEquity: number; // buy-and-hold starting from training start bar close
  positionPct: number;
}

export interface TrainingMetrics {
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  finalEquity: number;
  maxDrawdownPct: number;
  totalTrades: number;
  buyCount: number;
  sellCount: number;
  winningSells: number;
  losingSells: number;
  winRatePct: number;
  profitLossRatio: number | null;
  totalFees: number;
}

export interface SessionHistoryRecord {
  id: string;
  completedAt: string;
  datasetName: string;
  datasetCode: string;
  source: 'simulated' | 'imported';
  startDate: string;
  endDate: string;
  tradingDays: number;
  initialCapital: number;
  metrics: TrainingMetrics;
}

export interface MACDPoint {
  dif: number | null;
  dea: number | null;
  macd: number | null;
}

export interface KDJPoint {
  k: number | null;
  d: number | null;
  j: number | null;
}

export interface CalculatedIndicators {
  maSeries: Record<string, (number | null)[]>;
  volMa5: (number | null)[];
  volMa10: (number | null)[];
  macd: MACDPoint[];
  kdj: KDJPoint[];
}

export type ActiveTab = 'train' | 'history' | 'data';

export type OrderRatio = 0.25 | 0.5 | 0.75 | 1;
