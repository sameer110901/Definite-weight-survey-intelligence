import React, { useState } from 'react';
import type { StatisticalAnalysis } from '../types/domain';

export const WeightHistogramChart: React.FC<{
  stats: StatisticalAnalysis;
  unitLabel?: string;
  height?: number;
}> = ({ stats, unitLabel = 'kg', height = 230 }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const bins = stats.histogramBins;

  if (stats.n === 0 || bins.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded border border-dashed border-[#E2E8F0] bg-[#F5F7FA] text-xs text-[#64748B]">
        No eligible observations available to render distribution histogram.
      </div>
    );
  }

  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const svgW = 640;
  const svgH = height;
  const padL = 42;
  const padR = 16;
  const padT = 24;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const minVal = bins[0].min;
  const maxVal = bins[bins.length - 1].max;
  const valSpan = Math.max(1, maxVal - minVal);
  const toX = (val: number) => padL + ((val - minVal) / valSpan) * plotW;

  const yTicks = [0, Math.round(maxCount / 2), maxCount];

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full overflow-visible"
        role="img"
        aria-label="Mass distribution histogram"
      >
        {/* Horizontal grid lines */}
        {yTicks.map((tick, i) => {
          const yPos = padT + plotH - (tick / maxCount) * plotH;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={yPos}
                x2={svgW - padR}
                y2={yPos}
                stroke="#E2E8F0"
                strokeDasharray={tick === 0 ? undefined : '3 3'}
              />
              <text
                x={padL - 6}
                y={yPos + 4}
                textAnchor="end"
                className="fill-[#64748B] font-mono text-[10px]"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Bars */}
        {bins.map((b, idx) => {
          const x1 = toX(b.min) + 1.5;
          const x2 = toX(b.max) - 1.5;
          const barW = Math.max(2, x2 - x1);
          const barH = (b.count / maxCount) * plotH;
          const yPos = padT + plotH - barH;
          const isHovered = hoverIdx === idx;
          return (
            <g
              key={b.label}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={x1}
                y={yPos}
                width={barW}
                height={Math.max(0, barH)}
                rx={2}
                fill={isHovered ? '#10243A' : '#2463A6'}
                opacity={isHovered ? 1 : 0.88}
              />
              {(bins.length <= 16 || idx % 2 === 0) && (
                <text
                  x={x1 + barW / 2}
                  y={svgH - 12}
                  textAnchor="middle"
                  className="fill-[#64748B] font-mono text-[9.5px]"
                >
                  {b.min}
                </text>
              )}
            </g>
          );
        })}

        {/* Mean & Median reference markers */}
        {stats.mean !== null && stats.mean >= minVal && stats.mean <= maxVal && (
          <g>
            <line
              x1={toX(stats.mean)}
              y1={padT - 4}
              x2={toX(stats.mean)}
              y2={padT + plotH}
              stroke="#16845B"
              strokeWidth={1.75}
            />
            <text
              x={toX(stats.mean)}
              y={padT - 8}
              textAnchor="middle"
              className="fill-[#16845B] font-mono text-[10px] font-semibold"
            >
              Mean {stats.mean.toFixed(1)}
            </text>
          </g>
        )}

        {stats.median !== null && stats.median >= minVal && stats.median <= maxVal && (
          <g>
            <line
              x1={toX(stats.median)}
              y1={padT + 4}
              x2={toX(stats.median)}
              y2={padT + plotH}
              stroke="#D98B20"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          </g>
        )}
      </svg>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#2463A6]" />
            Observations ({unitLabel} bins)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 bg-[#16845B]" />
            Mean ({stats.mean !== null ? `${stats.mean.toFixed(2)} ${unitLabel}` : 'N/A'})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-[#D98B20]" />
            Median ({stats.median !== null ? `${stats.median.toFixed(2)} ${unitLabel}` : 'N/A'})
          </span>
        </div>
        {hoverIdx !== null && bins[hoverIdx] && (
          <span className="font-mono font-medium text-[#172B3A] tabular-nums">
            Range {bins[hoverIdx].label} {unitLabel}: {bins[hoverIdx].count} obs (
            {((bins[hoverIdx].count / stats.n) * 100).toFixed(1)}%)
          </span>
        )}
      </div>
    </div>
  );
};

export const BoxPlotChart: React.FC<{
  stats: StatisticalAnalysis;
  unitLabel?: string;
}> = ({ stats, unitLabel = 'kg' }) => {
  if (
    stats.n === 0 ||
    stats.min === null ||
    stats.max === null ||
    stats.lowerWhisker === null ||
    stats.upperWhisker === null ||
    stats.q1 === null ||
    stats.q3 === null ||
    stats.median === null ||
    stats.mean === null
  ) {
    return (
      <div className="flex h-36 items-center justify-center rounded border border-dashed border-[#E2E8F0] bg-[#F5F7FA] text-xs text-[#64748B]">
        No eligible observations available for box plot.
      </div>
    );
  }

  if (stats.n === 1) {
    return (
      <div className="flex h-36 flex-col items-center justify-center rounded border border-dashed border-[#E2E8F0] bg-[#F5F7FA] px-4 text-center text-xs text-[#64748B]">
        <div className="font-mono font-semibold text-[#172B3A]">
          Single observation: {stats.mean.toFixed(2)} {unitLabel} (n = 1)
        </div>
        <div className="mt-1">Quartiles and dispersion whiskers require at least 2 observations.</div>
      </div>
    );
  }

  const svgW = 640;
  const svgH = 140;
  const padL = 40;
  const padR = 40;
  const minDomain = Math.floor(Math.min(stats.min, stats.lowerWhisker) / 10) * 10;
  const maxDomain = Math.ceil(Math.max(stats.max, stats.upperWhisker) / 10) * 10;
  const span = Math.max(10, maxDomain - minDomain);
  const toX = (v: number) => padL + ((v - minDomain) / span) * (svgW - padL - padR);
  const cy = 62;

  const ticks = 6;
  const tickVals = Array.from({ length: ticks + 1 }, (_, i) => minDomain + (span * i) / ticks);

  return (
    <div>
      <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full" role="img" aria-label="Box plot of mass distribution">
        {/* Axis */}
        <line x1={padL} y1={108} x2={svgW - padR} y2={108} stroke="#CBD5E1" />
        {tickVals.map((tv) => (
          <g key={tv}>
            <line x1={toX(tv)} y1={104} x2={toX(tv)} y2={112} stroke="#94A3B8" />
            <text x={toX(tv)} y={126} textAnchor="middle" className="fill-[#64748B] font-mono text-[10px]">
              {tv.toFixed(0)} {unitLabel}
            </text>
          </g>
        ))}

        {/* Whisker line */}
        <line
          x1={toX(stats.lowerWhisker)}
          y1={cy}
          x2={toX(stats.upperWhisker)}
          y2={cy}
          stroke="#10243A"
          strokeWidth={1.5}
        />
        <line
          x1={toX(stats.lowerWhisker)}
          y1={cy - 12}
          x2={toX(stats.lowerWhisker)}
          y2={cy + 12}
          stroke="#10243A"
          strokeWidth={1.5}
        />
        <line
          x1={toX(stats.upperWhisker)}
          y1={cy - 12}
          x2={toX(stats.upperWhisker)}
          y2={cy + 12}
          stroke="#10243A"
          strokeWidth={1.5}
        />

        {/* IQR Box */}
        <rect
          x={toX(stats.q1)}
          y={cy - 20}
          width={Math.max(4, toX(stats.q3) - toX(stats.q1))}
          height={40}
          fill="#EAF2FA"
          stroke="#2463A6"
          strokeWidth={2}
          rx={3}
        />

        {/* Median line */}
        <line
          x1={toX(stats.median)}
          y1={cy - 20}
          x2={toX(stats.median)}
          y2={cy + 20}
          stroke="#10243A"
          strokeWidth={2.5}
        />

        {/* Mean diamond */}
        <polygon
          points={`${toX(stats.mean)},${cy - 6} ${toX(stats.mean) + 6},${cy} ${toX(stats.mean)},${cy + 6} ${toX(stats.mean) - 6},${cy}`}
          fill="#16845B"
        />

        {/* Outliers */}
        {stats.outliers.slice(0, 40).map((o, idx) => (
          <circle
            key={idx}
            cx={toX(o)}
            cy={cy}
            r={3}
            fill="none"
            stroke="#C74646"
            strokeWidth={1.5}
          />
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-4 font-mono text-xs text-[#64748B] tabular-nums">
        <span>Whisker Min: {stats.lowerWhisker.toFixed(1)} {unitLabel}</span>
        <span>Q1 (25%): {stats.q1.toFixed(1)} {unitLabel}</span>
        <span>Median: {stats.median.toFixed(1)} {unitLabel}</span>
        <span>Q3 (75%): {stats.q3.toFixed(1)} {unitLabel}</span>
        <span>Whisker Max: {stats.upperWhisker.toFixed(1)} {unitLabel}</span>
        <span>Outliers (&gt;1.5×IQR): {stats.outliers.length}</span>
      </div>
    </div>
  );
};

export const CumulativeAndDensityChart: React.FC<{
  stats: StatisticalAnalysis;
  mode: 'cdf' | 'density';
  unitLabel?: string;
}> = ({ stats, mode, unitLabel = 'kg' }) => {
  const bins = stats.histogramBins;
  if (stats.n === 0 || bins.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded border border-dashed border-[#E2E8F0] bg-[#F5F7FA] text-xs text-[#64748B]">
        No eligible observations available.
      </div>
    );
  }

  const svgW = 640;
  const svgH = 210;
  const padL = 46;
  const padR = 20;
  const padT = 20;
  const padB = 32;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxY =
    mode === 'cdf'
      ? 100
      : Math.max(0.005, ...bins.map((b) => b.density));

  const points = bins.map((b, idx) => {
    const x = padL + ((idx + 0.5) / bins.length) * plotW;
    const val = mode === 'cdf' ? b.cumulativePct : b.density;
    const y = padT + plotH - (val / maxY) * plotH;
    return { x, y, label: b.min, val };
  });

  const pathD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  return (
    <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full" role="img" aria-label={mode === 'cdf' ? 'Cumulative distribution chart' : 'Density distribution chart'}>
      {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
        const y = padT + plotH - frac * plotH;
        const label = mode === 'cdf' ? `${Math.round(frac * 100)}%` : (frac * maxY).toFixed(3);
        return (
          <g key={frac}>
            <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#E2E8F0" strokeDasharray={frac === 0 ? undefined : '3 3'} />
            <text x={padL - 6} y={y + 4} textAnchor="end" className="fill-[#64748B] font-mono text-[10px]">
              {label}
            </text>
          </g>
        );
      })}
      <path d={areaD} fill="#EAF2FA" opacity={0.7} />
      <path d={pathD} fill="none" stroke="#2463A6" strokeWidth={2.25} />
      {points.map((p, idx) => (
        <g key={idx}>
          <circle cx={p.x} cy={p.y} r={3} fill="#10243A" />
          {(bins.length <= 16 || idx % 2 === 0) && (
            <text x={p.x} y={svgH - 10} textAnchor="middle" className="fill-[#64748B] font-mono text-[9.5px]">
              {p.label}{unitLabel}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
};

export const HorizontalBarComparison: React.FC<{
  items: { label: string; value: number | null; subLabel?: string; color?: string }[];
  unit?: string;
}> = ({ items, unit = '' }) => {
  const numericValues = items
    .map((i) => i.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const maxVal = Math.max(1, ...numericValues);
  if (items.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-[#64748B]">
        No comparison data available.
      </div>
    );
  }
  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const hasVal = item.value !== null && Number.isFinite(item.value) && item.value > 0;
        const pct = hasVal ? Math.max(2, ((item.value as number) / maxVal) * 100) : 0;
        return (
          <div key={item.label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-[#172B3A]">{item.label}</span>
              <span className="font-mono text-[#172B3A] tabular-nums">
                {item.value !== null && Number.isFinite(item.value)
                  ? `${item.value.toLocaleString()}${unit}`
                  : 'N/A'}
                {item.subLabel ? (
                  <span className="ml-1.5 text-[#64748B]">({item.subLabel})</span>
                ) : null}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5F7FA]">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${pct}%`,
                  backgroundColor: item.color || '#2463A6',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
