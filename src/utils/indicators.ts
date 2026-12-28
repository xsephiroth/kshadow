import {
  CalculatedIndicators,
  KDJConfig,
  KDJPoint,
  KLineBar,
  MAConfig,
  MACDConfig,
  MACDPoint,
} from '../types/trading';

export function computeSMA(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length === 0) return result;

  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = sum / period;
    }
  }
  return result;
}

export function computeEMA(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length === 0) return result;

  const k = 2 / (period + 1);
  let ema = values[0];
  result[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = ema;
  }
  return result;
}

/**
 * Standard A-share MACD calculation:
 * DIF = EMA(close, fast) - EMA(close, slow)
 * DEA = EMA(DIF, signal)
 * MACD histogram = (DIF - DEA) * 2
 */
export function computeMACD(bars: KLineBar[], cfg: MACDConfig): MACDPoint[] {
  const closes = bars.map((b) => b.close);
  if (closes.length === 0) return [];

  const fastPeriod = Math.max(2, cfg.fast);
  const slowPeriod = Math.max(fastPeriod + 1, cfg.slow);
  const signalPeriod = Math.max(2, cfg.signal);

  const emaFast = computeEMA(closes, fastPeriod);
  const emaSlow = computeEMA(closes, slowPeriod);

  const difValues: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    difValues.push((emaFast[i] ?? closes[i]) - (emaSlow[i] ?? closes[i]));
  }

  const deaValues = computeEMA(difValues, signalPeriod);

  return closes.map((_, i) => {
    const dif = difValues[i];
    const dea = deaValues[i] ?? dif;
    return {
      dif,
      dea,
      macd: (dif - dea) * 2,
    };
  });
}

/**
 * Standard A-share KDJ calculation (Tongdaxin / Tonghuashun convention):
 * RSV = (Close - LLV(Low, n)) / (HHV(High, n) - LLV(Low, n)) * 100
 * K = SMA(RSV, m1, 1) => prevK * (m1-1)/m1 + RSV * 1/m1 (initial 50)
 * D = SMA(K, m2, 1)   => prevD * (m2-1)/m2 + K * 1/m2   (initial 50)
 * J = 3 * K - 2 * D
 */
export function computeKDJ(bars: KLineBar[], cfg: KDJConfig): KDJPoint[] {
  const n = Math.max(2, cfg.n);
  const m1 = Math.max(1, cfg.m1);
  const m2 = Math.max(1, cfg.m2);

  const result: KDJPoint[] = [];
  let prevK = 50;
  let prevD = 50;

  for (let i = 0; i < bars.length; i++) {
    const start = Math.max(0, i - n + 1);
    let lowN = Infinity;
    let highN = -Infinity;
    for (let j = start; j <= i; j++) {
      if (bars[j].low < lowN) lowN = bars[j].low;
      if (bars[j].high > highN) highN = bars[j].high;
    }
    const rsv = highN === lowN ? 50 : ((bars[i].close - lowN) / (highN - lowN)) * 100;
    const k = (prevK * (m1 - 1) + rsv) / m1;
    const d = (prevD * (m2 - 1) + k) / m2;
    const jVal = 3 * k - 2 * d;

    prevK = k;
    prevD = d;

    result.push({ k, d, j: jVal });
  }
  return result;
}

export function calculateAllIndicators(
  bars: KLineBar[],
  mas: MAConfig[],
  macdCfg: MACDConfig,
  kdjCfg: KDJConfig
): CalculatedIndicators {
  const closes = bars.map((b) => b.close);
  const volumes = bars.map((b) => b.volume);

  const maSeries: Record<string, (number | null)[]> = {};
  for (const ma of mas) {
    if (ma.enabled && ma.period > 0) {
      maSeries[ma.id] =
        ma.type === 'EMA' ? computeEMA(closes, ma.period) : computeSMA(closes, ma.period);
    }
  }

  return {
    maSeries,
    volMa5: computeSMA(volumes, 5),
    volMa10: computeSMA(volumes, 10),
    macd: computeMACD(bars, macdCfg),
    kdj: computeKDJ(bars, kdjCfg),
  };
}
