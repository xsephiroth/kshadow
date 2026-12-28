import { KLineBar, StockDataset } from '../types/trading';

interface MarketRegime {
  name: string;
  drift: number; // daily expected return
  volatility: number; // daily std dev
  minDays: number;
  maxDays: number;
  volumeMult: number;
}

const REGIMES: MarketRegime[] = [
  { name: '震荡蓄势', drift: 0.0002, volatility: 0.017, minDays: 18, maxDays: 45, volumeMult: 0.85 },
  { name: '温和上行', drift: 0.0042, volatility: 0.02, minDays: 16, maxDays: 38, volumeMult: 1.25 },
  { name: '强势主升', drift: 0.0085, volatility: 0.028, minDays: 10, maxDays: 24, volumeMult: 1.85 },
  { name: '高位派发', drift: -0.0012, volatility: 0.027, minDays: 10, maxDays: 22, volumeMult: 1.45 },
  { name: '缩量回调', drift: -0.0042, volatility: 0.019, minDays: 12, maxDays: 30, volumeMult: 0.78 },
  { name: '放量下跌', drift: -0.0072, volatility: 0.029, minDays: 8, maxDays: 18, volumeMult: 1.5 },
  { name: '筑底反弹', drift: 0.0055, volatility: 0.024, minDays: 10, maxDays: 22, volumeMult: 1.35 },
];

const SIM_NAMES = [
  '华信智控',
  '星原半导体',
  '中海新能',
  '澜沧医药',
  '锐科激光模拟',
  '江城精密',
  '恒远材料',
  '天辰云计算',
  '锦程消费',
  '东吴高端装备',
  '云岭化工',
  '泰和电气',
  '清源环保',
  '明德光学',
  '博远汽车部件',
];

function gaussianRandom(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isWeekday(date: Date): boolean {
  const d = date.getDay();
  return d !== 0 && d !== 6;
}

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function pickNextRegime(currentIdx: number): number {
  // Natural Markov-like transitions between A-share market phases
  const transitions: Record<number, number[]> = {
    0: [1, 1, 2, 4, 6],
    1: [0, 2, 2, 3, 4],
    2: [3, 3, 4, 1],
    3: [4, 4, 5, 0],
    4: [0, 0, 6, 5],
    5: [6, 6, 0, 4],
    6: [0, 1, 1, 2, 4],
  };
  const candidates = transitions[currentIdx] ?? [0, 1, 4];
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function generateSimulatedDataset(totalBars = 240, limitPct = 10): StockDataset {
  const bars: KLineBar[] = [];
  // Random start date between 2022 and 2025
  const startYear = 2022 + Math.floor(Math.random() * 3);
  const startMonth = Math.floor(Math.random() * 12);
  const currentDate = new Date(startYear, startMonth, 1);

  // Starting price between 8 and 85 RMB
  const priceBands = [
    [8, 18],
    [15, 36],
    [30, 72],
    [60, 130],
  ];
  const band = priceBands[Math.floor(Math.random() * priceBands.length)];
  let prevClose = round2(band[0] + Math.random() * (band[1] - band[0]));
  const baseVolume = Math.round(4500000 + Math.random() * 22000000); // shares

  let regimeIdx = Math.floor(Math.random() * REGIMES.length);
  let regime = REGIMES[regimeIdx];
  let daysLeft =
    regime.minDays + Math.floor(Math.random() * (regime.maxDays - regime.minDays + 1));
  const visitedRegimes = new Set<string>([regime.name]);

  let i = 0;
  while (i < totalBars) {
    while (!isWeekday(currentDate)) {
      currentDate.setDate(currentDate.getDate() + 1);
    }

    if (daysLeft <= 0) {
      regimeIdx = pickNextRegime(regimeIdx);
      regime = REGIMES[regimeIdx];
      visitedRegimes.add(regime.name);
      daysLeft =
        regime.minDays + Math.floor(Math.random() * (regime.maxDays - regime.minDays + 1));
    }

    const limitUp = round2(prevClose * (1 + limitPct / 100));
    const limitDown = Math.max(0.5, round2(prevClose * (1 - limitPct / 100)));

    // Slight overnight gap
    const gapReturn = gaussianRandom() * regime.volatility * 0.3;
    let open = round2(prevClose * (1 + gapReturn));
    open = Math.min(limitUp, Math.max(limitDown, open));

    // Daily return relative to prevClose
    const rawReturn = regime.drift + gaussianRandom() * regime.volatility;
    // Occasional momentum spike / news day
    const isNewsDay = Math.random() < 0.045;
    const spike = isNewsDay ? (Math.random() > 0.45 ? 1 : -1) * (0.04 + Math.random() * 0.05) : 0;
    let close = round2(prevClose * (1 + rawReturn + spike));
    close = Math.min(limitUp, Math.max(limitDown, close));

    // Avoid price collapsing to near-zero
    if (close < 2.2) {
      close = round2(prevClose * (1 + Math.abs(rawReturn) * 0.8 + 0.01));
    }

    const bodyHigh = Math.max(open, close);
    const bodyLow = Math.min(open, close);

    const upperWickPct = Math.abs(gaussianRandom()) * regime.volatility * 0.65;
    const lowerWickPct = Math.abs(gaussianRandom()) * regime.volatility * 0.65;

    let high = round2(bodyHigh * (1 + upperWickPct));
    let low = round2(bodyLow * (1 - lowerWickPct));

    high = Math.min(limitUp, Math.max(bodyHigh, high));
    low = Math.max(limitDown, Math.min(bodyLow, low));

    // Volume reacts strongly to price swing magnitude and regime
    const swingPct = Math.abs(close - prevClose) / prevClose;
    const volNoise = Math.exp(gaussianRandom() * 0.28);
    const swingBoost = 1 + swingPct * 14;
    const volume = Math.max(
      100000,
      Math.round(baseVolume * regime.volumeMult * swingBoost * volNoise)
    );
    const avgPrice = (open + high + low + close) / 4;
    const amount = Math.round(volume * avgPrice);

    bars.push({
      date: formatDate(currentDate),
      open,
      high,
      low,
      close,
      volume,
      amount,
    });

    prevClose = close;
    daysLeft -= 1;
    i += 1;
    currentDate.setDate(currentDate.getDate() + 1);
  }

  const codePrefix =
    limitPct === 20
      ? Math.random() > 0.5
        ? '30'
        : '68'
      : limitPct === 30
      ? '83'
      : Math.random() > 0.45
      ? '60'
      : '00';
  const codeSuffix = String(Math.floor(Math.random() * 9000) + 1000);
  const code = `${codePrefix}${codeSuffix}`;
  const name = SIM_NAMES[Math.floor(Math.random() * SIM_NAMES.length)];

  return {
    id: `sim-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    name,
    code,
    source: 'simulated',
    bars,
    createdAt: new Date().toISOString(),
    regimeNote: Array.from(visitedRegimes).slice(0, 3).join(' → '),
    priceLimitPct: limitPct,
  };
}
