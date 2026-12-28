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

export interface ParetoChartPoint {
  id: string;
  label: string;
  n: number;
  passes: number;
  quality: number | null;
  quality95: [number, number] | null;
  costUsd: string | null;
  cost95: [string, string] | null;
  knownCostN: number;
  unknownCostCount: number;
  costSource: string;
  dominated: boolean | null;
  status: 'frontier' | 'dominated' | 'insufficient_data' | 'unknown_cost' | 'missing_bounds';
}

export interface ParetoUnmatchedItem {
  id: string;
  n: number;
  reason: string;
}

function parseDecimal(val: string | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function formatUsdLabel(val: number): string {
  if (val === 0) return '$0.00';
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(3)}`;
}

export const ParetoFrontierChart: React.FC<{
  points: ParetoChartPoint[];
  unmatched?: ParetoUnmatchedItem[];
  windowDays?: number;
  cohortId?: string | null;
  onRunShootout?: () => void;
}> = ({ points, unmatched = [], windowDays = 30, cohortId = null, onRunShootout }) => {
  const [viewMode, setViewMode] = React.useState<'chart' | 'table'>('chart');

  const plottable = points.filter((p) => {
    const c = parseDecimal(p.costUsd);
    return (
      (p.status === 'frontier' || p.status === 'dominated') &&
      c !== null &&
      p.quality !== null &&
      Number.isFinite(p.quality) &&
      p.n >= 5
    );
  });

  const excluded = points.filter((p) => !plottable.includes(p));

  if (points.length === 0 && unmatched.length === 0) {
    return (
      <div
        style={{
          padding: '22px 16px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          textAlign: 'center',
          color: 'var(--ink-muted)',
          fontSize: 12,
        }}
      >
        <div>
          No matched cohort data yet ({windowDays}d). Run a paired A/B shootout on at least 5 dataset cases to plot measured cost against verified pass rate.
        </div>
        {onRunShootout && (
          <button type="button" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} onClick={onRunShootout}>
            Run Paired Shootout
          </button>
        )}
      </div>
    );
  }

  const frontierPts = plottable
    .filter((p) => p.status === 'frontier')
    .sort((a, b) => (parseDecimal(a.costUsd) ?? 0) - (parseDecimal(b.costUsd) ?? 0));

  const hasOverlap =
    frontierPts.length > 1 &&
    frontierPts.some((a, i) =>
      frontierPts.slice(i + 1).some((b) => {
        const aq = a.quality95 ?? [a.quality ?? 0, a.quality ?? 0];
        const bq = b.quality95 ?? [b.quality ?? 0, b.quality ?? 0];
        return Math.max(aq[0], bq[0]) <= Math.min(aq[1], bq[1]);
      })
    );

  const W = 560;
  const H = 228;
  const padL = 52;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxCostRaw = Math.max(
    0.001,
    ...plottable.map((p) => {
      const hi = p.cost95 ? parseDecimal(p.cost95[1]) : null;
      const mid = parseDecimal(p.costUsd) ?? 0;
      return Math.max(mid, hi ?? mid);
    })
  );
  const xMax = maxCostRaw * 1.18;
  const toX = (usd: number) => padL + (Math.max(0, Math.min(xMax, usd)) / xMax) * plotW;
  const toY = (q: number) => padT + plotH - Math.max(0, Math.min(1, q)) * plotH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => xMax * f);

  const frontierPath =
    frontierPts.length > 1
      ? frontierPts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(parseDecimal(p.costUsd) ?? 0).toFixed(1)} ${toY(p.quality ?? 0).toFixed(1)}`)
          .join(' ')
      : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-muted)' }}>
          <span className="mono-tag" style={{ fontSize: 10.5 }}>Window: {windowDays}d</span>
          {cohortId && <span className="mono-tag" style={{ fontSize: 10.5 }}>Cohort: {cohortId.slice(0, 12)}</span>}
          {hasOverlap && (
            <span className="mono-tag warn" style={{ fontSize: 10.5 }}>
              No clear winner (95% intervals overlap)
            </span>
          )}
        </div>
        <div className="seg-group" aria-label="Pareto display mode">
          <button
            type="button"
            className={`seg-btn ${viewMode === 'chart' ? 'active' : ''}`}
            onClick={() => setViewMode('chart')}
          >
            Chart
          </button>
          <button
            type="button"
            className={`seg-btn ${viewMode === 'table' ? 'active' : ''}`}
            onClick={() => setViewMode('table')}
          >
            Table
          </button>
        </div>
      </div>

      {viewMode === 'chart' ? (
        plottable.length === 0 ? (
          <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
            No arms meet the n &gt;= 5 and known-cost threshold for plotting yet. Inspect the excluded list below.
          </div>
        ) : (
          <>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: '100%', height: 228, display: 'block' }}
              role="img"
              aria-label="Cost versus verified pass rate Pareto scatter chart with 95 percent intervals"
            >
              {yTicks.map((v, i) => {
                const y = toY(v);
                return (
                  <g key={`y-${i}`}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={W - padR}
                      y2={y}
                      stroke="var(--border-hairline)"
                      strokeDasharray={i === 0 ? undefined : '2 3'}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="var(--ink-muted)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {Math.round(v * 100)}%
                    </text>
                  </g>
                );
              })}

              {xTicks.map((v, i) => {
                const x = toX(v);
                return (
                  <g key={`x-${i}`}>
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={padT + plotH}
                      stroke="var(--border-hairline)"
                      strokeDasharray="2 3"
                      opacity={i === 0 ? 0.9 : 0.45}
                    />
                    <text
                      x={x}
                      y={H - 12}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {formatUsdLabel(v)}
                    </text>
                  </g>
                );
              })}

              <text
                x={padL + plotW / 2}
                y={H - 1}
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontSize="9.5"
                fontFamily="var(--font-mono)"
              >
                Measured USD / request (lower is better)
              </text>

              {frontierPath && (
                <path
                  d={frontierPath}
                  fill="none"
                  stroke="var(--pass)"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                  opacity="0.8"
                />
              )}

              {plottable.map((p) => {
                const cx = toX(parseDecimal(p.costUsd) ?? 0);
                const cy = toY(p.quality ?? 0);
                const isFrontier = p.status === 'frontier';
                const stroke = isFrontier ? 'var(--pass)' : 'var(--ink-muted)';
                const qLo = p.quality95 ? toY(p.quality95[0]) : null;
                const qHi = p.quality95 ? toY(p.quality95[1]) : null;
                const cLo = p.cost95 ? parseDecimal(p.cost95[0]) : null;
                const cHi = p.cost95 ? parseDecimal(p.cost95[1]) : null;

                return (
                  <g key={p.id}>
                    {qLo !== null && qHi !== null && (
                      <line x1={cx} y1={qLo} x2={cx} y2={qHi} stroke={stroke} strokeWidth="1.2" opacity="0.65" />
                    )}
                    {cLo !== null && cHi !== null && (
                      <line x1={toX(cLo)} y1={cy} x2={toX(cHi)} y2={cy} stroke={stroke} strokeWidth="1.2" opacity="0.65" />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isFrontier ? 5 : 4}
                      fill={isFrontier ? 'var(--pass)' : 'var(--bg-surface)'}
                      stroke={stroke}
                      strokeWidth="1.6"
                    >
                      <title>
                        {`${p.label} (n=${p.n}): ${Math.round((p.quality ?? 0) * 100)}% pass, $${p.costUsd}/req [${p.status}] (${p.costSource})`}
                      </title>
                    </circle>
                    <text
                      x={Math.min(W - padR - 4, cx + 8)}
                      y={Math.max(padT + 10, cy - 6)}
                      fill="var(--ink-primary)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {p.label} (n={p.n})
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="pareto-legend">
              <span>
                <span className="pareto-swatch frontier" /> Undominated frontier
              </span>
              <span>
                <span className="pareto-swatch dominated" /> Dominated arm
              </span>
              <span>Whiskers: 95% Wilson pass CI &amp; paired cost CI</span>
            </div>
          </>
        )
      ) : (
        <table className="obs-table">
          <thead>
            <tr>
              <th>Arm</th>
              <th className="obs-num">n</th>
              <th className="obs-num">Pass Rate (95% CI)</th>
              <th className="obs-num">Measured USD (95% CI)</th>
              <th>Source</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.id}>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-primary)' }}>{p.label}</td>
                <td className="obs-num">{p.n}</td>
                <td className="obs-num">
                  {p.quality !== null ? `${Math.round(p.quality * 100)}%` : 'n/a'}
                  {p.quality95 ? ` (${Math.round(p.quality95[0] * 100)}-${Math.round(p.quality95[1] * 100)}%)` : ''}
                </td>
                <td className="obs-num">
                  {p.costUsd !== null ? `$${p.costUsd}` : 'Cost unavailable'}
                  {p.cost95 ? ` ($${p.cost95[0]}-$${p.cost95[1]})` : ''}
                </td>
                <td style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{p.costSource}</td>
                <td>
                  <span className={`mono-tag ${p.status === 'frontier' ? 'pass' : p.status === 'unknown_cost' ? 'warn' : ''}`} style={{ fontSize: 10 }}>
                    {p.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(excluded.length > 0 || unmatched.length > 0) && (
        <div className="pareto-callout">
          <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-primary)' }}>
            Excluded from plot (never plotted at $0.00 or with n &lt; 5)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {excluded.map((p) => (
              <span key={p.id} className="mono-tag warn" style={{ fontSize: 10.5 }}>
                {p.label}: n={p.n}, {p.status === 'unknown_cost' ? 'cost unavailable' : p.status}
              </span>
            ))}
            {unmatched.map((u) => (
              <span key={u.id} className="mono-tag" style={{ fontSize: 10.5 }}>
                {u.id}: n={u.n}, unmatched ({u.reason})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
