import React from 'react';

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '-';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(2)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return String(n);
}

interface LineSeriesPoint {
  label: string;
  value: number;
}

export const LineSeriesChart: React.FC<{
  points: LineSeriesPoint[];
  stroke?: string;
  formatY?: (v: number) => string;
  emptyText?: string;
}> = ({ points, stroke = '#4F46E5', formatY = (v) => String(Math.round(v)), emptyText = 'No time-series data in selected window.' }) => {
  if (!points.length) {
    return (
      <div style={{ height: 168, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
        {emptyText}
      </div>
    );
  }
  const W = 500;
  const H = 168;
  const padL = 46;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(1e-6, ...points.map((p) => p.value));
  const yMax = maxVal <= 0 ? 1 : maxVal * 1.15;

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
    const y = padT + plotH - (p.value / yMax) * plotH;
    return { x, y, ...p };
  });

  const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
    val: yMax * frac,
    y: padT + plotH - frac * plotH,
  }));
  const xIndices = points.length <= 5 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 3), Math.floor(((points.length - 1) * 2) / 3), points.length - 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 168, display: 'block' }} role="img" aria-label="Time series chart">
      {yTicks.map((t, idx) => (
        <g key={idx}>
          <line x1={padL} y1={t.y} x2={W - padR} y2={t.y} stroke="var(--border-hairline)" strokeDasharray={idx === 0 ? undefined : '2 3'} />
          <text x={padL - 8} y={t.y + 4} textAnchor="end" fill="var(--ink-muted)" fontSize="10.5" fontFamily="var(--font-mono)">
            {formatY(t.val)}
          </text>
        </g>
      ))}
      <path d={pathD} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {coords.map((c, idx) => (
        <circle key={idx} cx={c.x} cy={c.y} r={points.length <= 12 ? 3 : 2} fill={stroke}>
          <title>{`${c.label}: ${formatY(c.value)}`}</title>
        </circle>
      ))}
      {Array.from(new Set(xIndices)).map((i) => {
        const c = coords[i];
        return (
          <text key={i} x={c.x} y={H - 6} textAnchor="middle" fill="var(--ink-muted)" fontSize="10.5" fontFamily="var(--font-mono)">
            {c.label.slice(5)}
          </text>
        );
      })}
    </svg>
  );
};

const SCORE_COLORS = ['#6366F1', '#22D3EE', '#A855F7', '#5BB98B', '#F59E0B'];

export const ScoreTrendChart: React.FC<{
  rows: Array<{ date: string; averages: Record<string, number> }>;
}> = ({ rows }) => {
  const seriesNames = Array.from(new Set(rows.flatMap((r) => Object.keys(r.averages)))).slice(0, 5);
  if (!rows.length || !seriesNames.length) {
    return (
      <div style={{ height: 168, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
        No numeric score trends recorded in this window yet.
      </div>
    );
  }
  const W = 500;
  const H = 160;
  const padL = 36;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yTicks = [0, 0.25, 0.5, 0.75, 1.0].map((v) => ({
    val: v,
    y: padT + plotH - v * plotH,
  }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 156, display: 'block' }} role="img" aria-label="Scores moving average">
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={padL} y1={t.y} x2={W - padR} y2={t.y} stroke="var(--border-hairline)" strokeDasharray={i === 0 ? undefined : '2 3'} />
            <text x={padL - 6} y={t.y + 4} textAnchor="end" fill="var(--ink-muted)" fontSize="10.5" fontFamily="var(--font-mono)">
              {t.val.toFixed(1)}
            </text>
          </g>
        ))}
        {seriesNames.map((sn, sIdx) => {
          const color = SCORE_COLORS[sIdx % SCORE_COLORS.length];
          const pts = rows
            .map((r, rIdx) => {
              const v = r.averages[sn];
              if (v === undefined) return null;
              const x = rows.length === 1 ? padL + plotW / 2 : padL + (rIdx / (rows.length - 1)) * plotW;
              const clamped = Math.max(0, Math.min(1, v));
              const y = padT + plotH - clamped * plotH;
              return { x, y, date: r.date, v };
            })
            .filter(Boolean) as Array<{ x: number; y: number; date: string; v: number }>;
          return (
            <g key={sn}>
              {pts.length > 1 && (
                <path
                  d={pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                  opacity="0.7"
                />
              )}
              {pts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r="3.5" fill={color}>
                  <title>{`${sn} (${p.date}): ${p.v.toFixed(3)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        {rows.map((r, idx) => {
          if (rows.length > 6 && idx !== 0 && idx !== rows.length - 1 && idx !== Math.floor(rows.length / 2)) return null;
          const x = rows.length === 1 ? padL + plotW / 2 : padL + (idx / (rows.length - 1)) * plotW;
          return (
            <text key={r.date} x={x} y={H - 6} textAnchor="middle" fill="var(--ink-muted)" fontSize="10.5" fontFamily="var(--font-mono)">
              {r.date.slice(5)}
            </text>
          );
        })}
      </svg>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', fontSize: 11, color: 'var(--ink-muted)' }}>
        {seriesNames.map((sn, idx) => (
          <span key={sn} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)' }}>
            <span style={{ width: 7, height: 7, borderRadius: 2, background: SCORE_COLORS[idx % SCORE_COLORS.length] }} />
            {sn}
          </span>
        ))}
      </div>
    </div>
  );
};
