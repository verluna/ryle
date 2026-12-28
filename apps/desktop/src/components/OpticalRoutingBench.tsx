import React, { useState } from 'react';
import { BrandLogo, type BrandId } from './icons/BrandLogos';
import { IconShield } from './icons/UiIcons';

export type RouteBeamId = 'local' | 'escalated' | 'judge';

interface BeamSpec {
  id: RouteBeamId;
  label: string;
  pct: number;
  modelName: string;
  brand: BrandId;
  colorVar: string;
  costLabel: string;
  latencyLabel: string;
  plainWhy: string;
  samplePrompt: string;
  verifierCheck: string;
  outcome: string;
}

interface OpticalRoutingBenchProps {
  localRatio: number;
  judgeModel: string;
  judgeBrand: BrandId;
  shootoutWinner: string;
}

export const OpticalRoutingBench: React.FC<OpticalRoutingBenchProps> = ({
  localRatio,
  judgeModel,
  judgeBrand,
  shootoutWinner,
}) => {
  const escalatedPct = Math.max(5, 100 - localRatio - 5);
  const judgePct = 5;

  const beams: BeamSpec[] = [
    {
      id: 'local',
      label: 'Local / Fast Pass',
      pct: localRatio,
      modelName: 'Ollama 14B · Gemini Helium',
      brand: 'ollama',
      colorVar: 'var(--pass)',
      costLabel: '$0.00 / turn',
      latencyLabel: '0.46s avg',
      plainWhy: 'Passed deterministic checks on first attempt. No cloud escalation needed.',
      samplePrompt: 'Format checkout webhook schema and verify unit fixtures',
      verifierCheck: 'pytest tests/test_webhooks.py -> 14/14 passed (exit 0)',
      outcome: 'Resolved locally at zero token cost; KV prefix stayed 95% warm.',
    },
    {
      id: 'escalated',
      label: 'Verified Escalation',
      pct: escalatedPct,
      modelName: 'Claude Opus 5.6 · Gemini 4 Neon',
      brand: 'claude',
      colorVar: 'var(--accent)',
      costLabel: '$0.014 / turn',
      latencyLabel: '1.38s avg',
      plainWhy: 'Local rung failed 2 concurrency lock tests -> Ryle handed baton to Claude Opus 5.6.',
      samplePrompt: 'Fix 50ms promo-code race condition inside orders.py',
      verifierCheck: 'pytest tests/test_checkout_locks.py -> 24/24 passed on retry',
      outcome: 'Baton pass verified green. One-click Undo & Replay logged in hash chain.',
    },
    {
      id: 'judge',
      label: 'Cross-Family Audit',
      pct: judgePct,
      modelName: judgeModel,
      brand: judgeBrand,
      colorVar: '#4D8BFF',
      costLabel: 'Async shadow',
      latencyLabel: 'Background',
      plainWhy: 'High-stakes diff graded by a different model family so no model grades itself (p183).',
      samplePrompt: 'Audit SQL row-lock diff + Q4 18.5% margin floor compliance',
      verifierCheck: 'cross-family rubric + icm.py exact span check -> 98/100',
      outcome: `Shootout note: ${shootoutWinner}`,
    },
  ];

  const [selectedBeamId, setSelectedBeamId] = useState<RouteBeamId>('escalated');
  const [spatial3D, setSpatial3D] = useState(true);
  const [tilt, setTilt] = useState({ rx: 9, ry: -6 });
  const [pulseCount, setPulseCount] = useState(0);
  const [simulating, setSimulating] = useState(false);

  const activeBeam = beams.find((b) => b.id === selectedBeamId) ?? beams[0];
  const stopRuleHealthy = escalatedPct <= 40;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!spatial3D) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((6 - ny * 10).toFixed(2)),
      ry: Number((nx * 12).toFixed(2)),
    });
  };

  const handleMouseLeave = () => {
    setTilt({ rx: 9, ry: -6 });
  };

  const triggerSimulation = () => {
    const order: RouteBeamId[] = ['local', 'escalated', 'judge'];
    const next = order[(order.indexOf(selectedBeamId) + 1) % order.length];
    setSelectedBeamId(next);
    setPulseCount((c) => c + 1);
    setSimulating(true);
    window.setTimeout(() => setSimulating(false), 1100);
  };

  return (
    <div className="hairline-panel optical-bench-wrap">
      {/* Header Bar */}
      <div className="hairline-row" style={{ padding: '10px 15px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--ink-primary)', fontWeight: 500 }}>
            Optical Routing &amp; Escalation Bench
          </span>
          <span className={`mono-tag ${stopRuleHealthy ? 'pass' : 'warn'}`}>
            p316 Escalation: {escalatedPct}% / 40% cap ({stopRuleHealthy ? 'Healthy' : 'Drop Tier 1'})
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="mini-btn primary"
            style={{ height: 24, padding: '0 10px' }}
            onClick={triggerSimulation}
          >
            {simulating ? 'Tracing ray...' : 'Simulate Task Flow'}
          </button>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${spatial3D ? 'active' : ''}`}
              onClick={() => setSpatial3D(true)}
            >
              3D Spatial
            </button>
            <button
              type="button"
              className={`seg-btn ${!spatial3D ? 'active' : ''}`}
              onClick={() => setSpatial3D(false)}
            >
              2D Flat
            </button>
          </div>
        </div>
      </div>

      {/* Interactive 3D Isometric Spatial Chamber */}
      <div
        className="optical-stage"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        <div
          className="optical-plane"
          style={{
            transform: spatial3D
              ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`
              : 'rotateX(0deg) rotateY(0deg)',
          }}
        >
          {/* Architectural Depth Grid Floor */}
          <div className="optical-grid-floor" />

          {/* Interactive SVG Optical Rays + Faceted 3D Torii Glass Prism */}
          <svg
            viewBox="0 0 880 250"
            className="optical-svg"
            role="img"
            aria-label="Interactive 3D routing prism showing how tasks split across local, escalated frontier, and cross-family judge models"
          >
            <defs>
              <linearGradient id="prism-face-left" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--ink-primary)" stopOpacity="0.18" />
                <stop offset="100%" stopColor="var(--bg-surface)" stopOpacity="0.55" />
              </linearGradient>
              <linearGradient id="prism-face-right" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--bg-recessed)" stopOpacity="0.82" />
              </linearGradient>
              <filter id="beam-glow" x="-20%" y="-40%" width="140%" height="180%">
                <feGaussianBlur stdDeviation="3.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Incoming Task Beam (Ingress -> Prism) */}
            <path
              d="M 122 125 L 336 125"
              stroke="var(--ink-primary)"
              strokeOpacity="0.45"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <path
              key={`in-${pulseCount}`}
              d="M 122 125 L 336 125"
              stroke="var(--ink-primary)"
              strokeWidth="2.5"
              strokeDasharray="18 220"
              className="optical-pulse"
            />

            {/* Outgoing Beam 1: Local Pass (Top Ray) */}
            <path
              d="M 418 112 C 490 95, 530 50, 622 48"
              fill="none"
              stroke="var(--pass)"
              strokeOpacity={selectedBeamId === 'local' ? 0.95 : 0.35}
              strokeWidth={selectedBeamId === 'local' ? 4 : 2.2}
              filter={selectedBeamId === 'local' ? 'url(#beam-glow)' : undefined}
              style={{ cursor: 'pointer', transition: 'all 180ms ease' }}
              onClick={() => setSelectedBeamId('local')}
            />
            {selectedBeamId === 'local' && (
              <path
                key={`b1-${pulseCount}`}
                d="M 418 112 C 490 95, 530 50, 622 48"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
                strokeDasharray="16 240"
                className="optical-pulse"
              />
            )}

            {/* Outgoing Beam 2: Verified Frontier Escalation (Center Ray) */}
            <path
              d="M 424 126 C 495 126, 535 126, 622 126"
              fill="none"
              stroke="var(--accent)"
              strokeOpacity={selectedBeamId === 'escalated' ? 0.98 : 0.38}
              strokeWidth={selectedBeamId === 'escalated' ? 4.2 : 2.2}
              filter={selectedBeamId === 'escalated' ? 'url(#beam-glow)' : undefined}
              style={{ cursor: 'pointer', transition: 'all 180ms ease' }}
              onClick={() => setSelectedBeamId('escalated')}
            />
            {selectedBeamId === 'escalated' && (
              <path
                key={`b2-${pulseCount}`}
                d="M 424 126 C 495 126, 535 126, 622 126"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
                strokeDasharray="16 240"
                className="optical-pulse"
              />
            )}

            {/* Outgoing Beam 3: Cross-Family Judge (Bottom Ray) */}
            <path
              d="M 418 140 C 490 156, 530 200, 622 204"
              fill="none"
              stroke="#4D8BFF"
              strokeOpacity={selectedBeamId === 'judge' ? 0.95 : 0.35}
              strokeWidth={selectedBeamId === 'judge' ? 4 : 2.2}
              filter={selectedBeamId === 'judge' ? 'url(#beam-glow)' : undefined}
              style={{ cursor: 'pointer', transition: 'all 180ms ease' }}
              onClick={() => setSelectedBeamId('judge')}
            />
            {selectedBeamId === 'judge' && (
              <path
                key={`b3-${pulseCount}`}
                d="M 418 140 C 490 156, 530 200, 622 204"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
                strokeDasharray="16 240"
                className="optical-pulse"
              />
            )}

            {/* Center 3D Faceted Glass Torii Prism (Multi-plane Isometric Geometry) */}
            <g transform="translate(332, 46)">
              {/* Ground reflection halo */}
              <ellipse cx="48" cy="166" rx="54" ry="12" fill="var(--accent)" fillOpacity="0.14" />
              {/* Left translucent glass face */}
              <polygon
                points="48,8 8,79 48,150 48,8"
                fill="url(#prism-face-left)"
                stroke="var(--border-strong)"
                strokeWidth="1.2"
              />
              {/* Right refractive face */}
              <polygon
                points="48,8 92,79 48,150 48,8"
                fill="url(#prism-face-right)"
                stroke="var(--accent)"
                strokeOpacity="0.65"
                strokeWidth="1.2"
              />
              {/* Inner Torii lintel crystal structure */}
              <path d="M 24 58 C 36 62, 60 62, 72 58" stroke="var(--ink-primary)" strokeWidth="1.6" strokeOpacity="0.85" fill="none" />
              <path d="M 30 72 L 66 72" stroke="var(--ink-primary)" strokeWidth="1.2" strokeOpacity="0.65" />
              <path d="M 36 60 L 36 106 M 60 60 L 60 106" stroke="var(--ink-primary)" strokeWidth="1.2" strokeOpacity="0.7" />
              <polygon points="48,79 56,92 48,104 40,92" fill="var(--accent)" fillOpacity="0.92" />
            </g>
          </svg>

          {/* Left 3D Floating Node: Incoming Task Stream */}
          <div className="optical-node optical-node-ingress">
            <span className="optical-node-kicker">Incoming</span>
            <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>100% Tasks</strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
              Verifier Gate
            </span>
          </div>

          {/* Center Prism Caption */}
          <div className="optical-prism-caption">
            <span>Torii Verifier Gate</span>
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>
              pytest · icm.py · hygiene.py
            </span>
          </div>

          {/* Right 3D Interactive Outcome Cards (Click any to inspect) */}
          <div className="optical-outcomes-col">
            {beams.map((beam) => {
              const active = selectedBeamId === beam.id;
              return (
                <button
                  key={beam.id}
                  type="button"
                  className={`optical-outcome-card ${active ? 'active' : ''}`}
                  style={{ borderLeftColor: beam.colorVar }}
                  onClick={() => setSelectedBeamId(beam.id)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <BrandLogo brand={beam.brand} size={13} />
                      <strong style={{ fontSize: 12, color: 'var(--ink-primary)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {beam.label}
                      </strong>
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: beam.colorVar, fontWeight: 600 }}>
                      {beam.pct}%
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{beam.modelName}</span>
                    <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{beam.costLabel}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Observable Receipt Bar for the Selected Optical Path */}
      <div className="optical-receipt-bar">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconShield size={14} />
            <strong style={{ fontSize: 13, color: 'var(--ink-primary)', fontWeight: 500 }}>
              {activeBeam.label} ({activeBeam.pct}%)
            </strong>
            <span className="mono-tag">{activeBeam.latencyLabel}</span>
            <span className="mono-tag">{activeBeam.costLabel}</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ink-body)' }}>{activeBeam.plainWhy}</span>
        </div>

        <div className="optical-receipt-grid">
          <div>
            <div className="optical-receipt-label">Example Task</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-primary)' }}>{activeBeam.samplePrompt}</div>
          </div>
          <div>
            <div className="optical-receipt-label">Deterministic Check</div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--pass)' }}>
              {activeBeam.verifierCheck}
            </div>
          </div>
          <div>
            <div className="optical-receipt-label">Observable Outcome</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>{activeBeam.outcome}</div>
          </div>
        </div>
      </div>
    </div>
  );
};
