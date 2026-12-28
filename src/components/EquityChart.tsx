import React, { useEffect, useRef, useState } from 'react';
import { EquityPoint } from '../types/trading';
import { formatSignedPct } from '../utils/format';

interface EquityChartProps {
  points: EquityPoint[];
  initialCapital: number;
  isDark: boolean;
}

export const EquityChart: React.FC<EquityChartProps> = ({
  points,
  initialCapital,
  isDark,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 640, height: 220 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 60 && h > 60) setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || points.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = isDark ? '#161b22' : '#ffffff';
    const grid = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(15,23,42,0.07)';
    const textMuted = isDark ? '#8b949e' : '#64748b';
    const strategyColor = isDark ? '#e5484d' : '#dc2626';
    const benchColor = isDark ? '#60a5fa' : '#2563eb';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size.width, size.height);

    const padL = 56;
    const padR = 16;
    const padT = 26;
    const padB = 26;
    const plotW = Math.max(40, size.width - padL - padR);
    const plotH = Math.max(40, size.height - padT - padB);

    const stratPcts = points.map((p) => ((p.totalEquity - initialCapital) / initialCapital) * 100);
    const benchPcts = points.map(
      (p) => ((p.benchmarkEquity - initialCapital) / initialCapital) * 100
    );

    let minV = Math.min(0, ...stratPcts, ...benchPcts);
    let maxV = Math.max(0, ...stratPcts, ...benchPcts);
    const span = Math.max(2, maxV - minV);
    minV -= span * 0.1;
    maxV += span * 0.1;

    const xAt = (idx: number) =>
      points.length <= 1 ? padL : padL + (idx / (points.length - 1)) * plotW;
    const yAt = (v: number) => padT + ((maxV - v) / (maxV - minV)) * plotH;

    // Horizontal ticks
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let t = 0; t <= 4; t++) {
      const val = minV + ((maxV - minV) * t) / 4;
      const y = Math.round(yAt(val)) + 0.5;
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      ctx.fillStyle = textMuted;
      ctx.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(1)}%`, padL - 8, y);
    }

    // 0% dashed baseline
    const zeroY = Math.round(yAt(0)) + 0.5;
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(203,213,225,0.28)' : 'rgba(15,23,42,0.22)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, zeroY);
    ctx.lineTo(padL + plotW, zeroY);
    ctx.stroke();
    ctx.restore();

    // Draw Benchmark curve
    ctx.beginPath();
    ctx.strokeStyle = benchColor;
    ctx.lineWidth = 1.6;
    benchPcts.forEach((v, i) => {
      const x = xAt(i);
      const y = yAt(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Draw Strategy curve
    ctx.beginPath();
    ctx.strokeStyle = strategyColor;
    ctx.lineWidth = 2.2;
    stratPcts.forEach((v, i) => {
      const x = xAt(i);
      const y = yAt(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // X-axis first/middle/last dates
    ctx.fillStyle = textMuted;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(points[0].date, padL, padT + plotH + 8);
    if (points.length > 2) {
      const mid = points[Math.floor(points.length / 2)];
      ctx.textAlign = 'center';
      ctx.fillText(mid.date, xAt(Math.floor(points.length / 2)), padT + plotH + 8);
    }
    ctx.textAlign = 'right';
    ctx.fillText(points[points.length - 1].date, padL + plotW, padT + plotH + 8);

    // Inline legend top-left
    const lastStrat = stratPcts[stratPcts.length - 1] ?? 0;
    const lastBench = benchPcts[benchPcts.length - 1] ?? 0;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = strategyColor;
    ctx.fillRect(padL, 10, 12, 3);
    ctx.fillStyle = isDark ? '#e6edf3' : '#0f172a';
    ctx.fillText(`账户收益 ${formatSignedPct(lastStrat)}`, padL + 18, 12);

    const nextX = padL + 150;
    ctx.fillStyle = benchColor;
    ctx.fillRect(nextX, 10, 12, 3);
    ctx.fillStyle = isDark ? '#e6edf3' : '#0f172a';
    ctx.fillText(`标的基准 ${formatSignedPct(lastBench)}`, nextX + 18, 12);
  }, [points, initialCapital, isDark, size]);

  return (
    <div ref={containerRef} className="h-full w-full">
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        style={{ width: size.width, height: size.height }}
      />
    </div>
  );
};
