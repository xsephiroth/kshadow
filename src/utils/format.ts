export function formatPrice(n: number | null | undefined, digits?: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '--';
  const prec = digits ?? (Math.abs(n) > 0 && Math.abs(n) < 1 ? 3 : 2);
  return n.toFixed(prec);
}

export function formatCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '--';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatSignedPct(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '--';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(digits)}%`;
}

export function formatSignedCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '--';
  const sign = n > 0 ? '+' : '';
  return `${sign}${formatCurrency(n)}`;
}

export function formatVolume(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '--';
  if (n === 0) return '0';
  if (n >= 100000000) return `${(n / 100000000).toFixed(2)}亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return Math.round(n).toString();
}

export function formatShares(n: number): string {
  return n.toLocaleString('zh-CN');
}

/**
 * Infer A-share daily price limit percentage from stock code/name:
 * - ST / *ST: 5%
 * - ChiNext (300/301) & STAR Market (688/689): 20%
 * - Beijing Stock Exchange (43/83/87/88/920): 30%
 * - Main Board (60/00) or unknown: fallback (default 10%)
 */
export function inferPriceLimitPct(code?: string, name?: string, fallback = 10): number {
  if (name && /ST/i.test(name)) return 5;
  const digits = (code ?? '').replace(/\D/g, '');
  if (/^(300|301|688|689)/.test(digits)) return 20;
  if (/^(43|83|87|88|920)/.test(digits)) return 30;
  if (/^(60|00)/.test(digits)) return 10;
  return fallback;
}

function roundByTick(n: number, refPrice: number): { price: number; eps: number } {
  if (refPrice < 1) {
    return { price: Math.round(n * 1000) / 1000, eps: 0.0001 };
  }
  return { price: Math.round(n * 100) / 100, eps: 0.001 };
}

/**
 * A-share limit-up check accounting for tick rounding & qfq/hfq small error
 * (e.g. prevClose=10.01 -> 11.01 = +9.99%, or 19.99% on 20% boards; 0.001 tick below 1 RMB).
 */
export function isLimitUp(close: number, prevClose: number, limitPct = 10): boolean {
  if (prevClose <= 0) return false;
  const { price: limitUpPrice, eps } = roundByTick(
    prevClose * (1 + limitPct / 100),
    prevClose
  );
  const pct = ((close - prevClose) / prevClose) * 100;
  return close >= limitUpPrice - eps || pct >= limitPct - 0.06;
}

/**
 * A-share limit-down check accounting for tick rounding & qfq/hfq small error
 * (e.g. -9.99% on 10% boards, -19.99% on 20% boards; 0.001 tick below 1 RMB).
 */
export function isLimitDown(close: number, prevClose: number, limitPct = 10): boolean {
  if (prevClose <= 0) return false;
  const { price: limitDownPrice, eps } = roundByTick(
    prevClose * (1 - limitPct / 100),
    prevClose
  );
  const pct = ((close - prevClose) / prevClose) * 100;
  return close <= limitDownPrice + eps || pct <= -(limitPct - 0.06);
}
