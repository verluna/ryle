import React, { useCallback, useEffect, useState } from 'react';
import { OpticalRoutingBench } from '../components/OpticalRoutingBench';
import { IconShield } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type { DepthMode, EvalSuiteVersion, RealmId, TraceWaterfallEntry } from '../transport/types';

interface EvalsViewProps {
  realm: RealmId;
  suites: EvalSuiteVersion[];
  depth: DepthMode;
  onRunSuite: (version: string) => Promise<void>;
}

export const EvalsView: React.FC<EvalsViewProps> = ({ realm, suites, depth, onRunSuite }) => {
  const [viewMode, setViewMode] = useState<'guided' | 'forensic'>(depth === 'simple' ? 'guided' : 'forensic');
  const [selectedVersion, setSelectedVersion] = useState(suites[0]?.version ?? 'v1.2 (Active)');
  const [running, setRunning] = useState(false);
  const [traceData, setTraceData] = useState<{
    source: 'daemon' | 'demo';
    chainVerified: boolean;
    totalEntries: number;
    entries: TraceWaterfallEntry[];
  } | null>(null);
  const [traceFilter, setTraceFilter] = useState<'all' | 'allow' | 'deny'>('all');

  const loadTraces = useCallback(async () => {
    const res = await liveRyleClient.recentTraces(20);
    setTraceData(res);
  }, []);

  useEffect(() => {
    setViewMode(depth === 'simple' ? 'guided' : 'forensic');
  }, [depth]);

  useEffect(() => {
    void loadTraces();
  }, [loadTraces, realm]);

  const activeSuite = suites.find((s) => s.version === selectedVersion) ?? suites[0];

  const handleRun = async () => {
    setRunning(true);
    try {
      await onRunSuite(activeSuite.version);
      await loadTraces();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        <div className="page-header">
          <div>
            <h1 className="page-title">Evals Studio</h1>
            <p className="page-subtitle">
              Observable 3D routing bench, versioned verification suites, plain-English safety shields, and cross-family frontier shootouts.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <select
              className="select-field"
              value={selectedVersion}
              onChange={(e) => setSelectedVersion(e.target.value)}
            >
              {suites.map((s) => (
                <option key={s.version} value={s.version}>
                  Suite {s.version} · {s.date}
                </option>
              ))}
            </select>

            <div className="seg-group">
              <button
                type="button"
                className={`seg-btn ${viewMode === 'guided' ? 'active' : ''}`}
                onClick={() => setViewMode('guided')}
              >
                Guided Trust
              </button>
              <button
                type="button"
                className={`seg-btn ${viewMode === 'forensic' ? 'active' : ''}`}
                onClick={() => setViewMode('forensic')}
              >
                Forensic Chamber
              </button>
            </div>

            <button
              type="button"
              className="mini-btn primary"
              style={{ height: 28, padding: '0 12px' }}
              onClick={handleRun}
              disabled={running}
            >
              {running ? 'Running...' : 'Run Suite'}
            </button>
          </div>
        </div>

        {/* Honest Eval Provenance & Paired Percentile Bootstrap CI Strip (CAX-011, CAX-012) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            className={`mono-tag ${
              activeSuite.source === 'daemon' && activeSuite.provenance !== 'recorded-fixture'
                ? 'pass'
                : activeSuite.source === 'unavailable'
                  ? 'warn'
                  : ''
            }`}
          >
            {activeSuite.source === 'daemon'
              ? activeSuite.provenance === 'recorded-fixture'
                ? 'Recorded fixture (scored by daemon, not live run)'
                : `Workspace replay (${activeSuite.casesSource ?? 'profile'})`
              : activeSuite.source === 'unavailable'
                ? 'Daemon unavailable'
                : 'Demo fixture (click Run Suite to score recorded cases)'}
          </span>
          {activeSuite.bootstrap95 && (
            <span className="mono-tag">
              95% paired percentile CI: [{activeSuite.bootstrap95.delta[0].toFixed(1)}%, {activeSuite.bootstrap95.delta[1].toFixed(1)}%]
              {activeSuite.discordantPairs
                ? ` · +${activeSuite.discordantPairs.improved}/-${activeSuite.discordantPairs.regressed} discordant`
                : ''}
            </span>
          )}
          {activeSuite.recommendDropTier1 && (
            <span className="mono-tag warn">p316 Policy Default (&gt;40% escalation)</span>
          )}
        </div>

        {/* 3 Clean KPI Ledger Strip */}
        <div className="three-col-grid">
          <div className="hairline-panel" style={{ padding: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {activeSuite.source === 'daemon' ? 'Candidate Pass Rate (Paired)' : 'Verified Pass Rate'}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 34, color: 'var(--ink-primary)', lineHeight: 1.15, marginTop: 4 }}>
              {activeSuite.passRate}%
            </div>
            <div style={{ fontSize: 12, color: 'var(--pass)', marginTop: 4 }}>
              {activeSuite.baselinePassRate !== undefined
                ? `Baseline ${activeSuite.baselinePassRate}% (${(activeSuite.passRateDelta ?? 0) >= 0 ? '+' : ''}${activeSuite.passRateDelta}%)`
                : `Suite ${activeSuite.version}`}
            </div>
          </div>

          <div className="hairline-panel" style={{ padding: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {activeSuite.escalationRate !== undefined ? 'Recorded Escalation Rate' : 'Local Ollama Resolution'}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 34, color: 'var(--ink-primary)', lineHeight: 1.15, marginTop: 4 }}>
              {activeSuite.escalationRate !== undefined
                ? `${Math.round(activeSuite.escalationRate * 100)}%`
                : `${activeSuite.localRatio}%`}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
              {activeSuite.escalationRate !== undefined
                ? 'p316 cap: 40% max before dropping Tier 1'
                : 'Zero API cost on routine tasks'}
            </div>
          </div>

          <div className="hairline-panel" style={{ padding: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {activeSuite.candidateCostUsd !== undefined ? 'Measured Run Cost (Decimal USD)' : 'Sample Monthly Estimate'}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 30, color: 'var(--ink-primary)', lineHeight: 1.2, marginTop: 4 }}>
              {activeSuite.candidateCostUsd !== undefined
                ? `$${activeSuite.candidateCostUsd}`
                : `$${activeSuite.monthlySavedUsd ?? 0}`}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
              {activeSuite.costDeltaUsd !== undefined
                ? `Delta vs baseline: $${activeSuite.costDeltaUsd}`
                : 'Demo estimate (run suite for exact USD)'}
            </div>
          </div>
        </div>

        {/* Genuine Interactive 3D Observable Optical Routing & Escalation Bench */}
        <OpticalRoutingBench
          localRatio={activeSuite.localRatio}
          judgeModel={activeSuite.judgeModel}
          judgeBrand={activeSuite.judgeBrand}
          shootoutWinner={activeSuite.shootoutWinner}
        />

        {/* Deterministic Shield Checks */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              <IconShield size={13} />
              {viewMode === 'guided'
                ? 'Active Safety & Quality Shields (Plain-English Receipts)'
                : 'Deterministic Verifier & Judge Trace Ledger'}
            </span>
            <span style={{ fontFamily: 'var(--font-mono)' }}>{activeSuite.shieldChecks.length} checks</span>
          </div>

          <div className="hairline-panel">
            {activeSuite.shieldChecks.map((check) => (
              <div key={check.id} className="hairline-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className={`status-dot ${
                        check.status === 'pass' ? 'pass' : check.status === 'caught' ? 'accent' : 'warn'
                      }`}
                    />
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 14, fontWeight: 500 }}>
                      {check.title}
                    </strong>
                    <span
                      className={`mono-tag ${
                        check.status === 'pass' ? 'pass' : check.status === 'caught' ? 'accent' : 'warn'
                      }`}
                    >
                      {check.status === 'pass' ? 'Verified' : check.status === 'caught' ? 'Caught & Fixed' : 'Needs Review'}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink-body)', paddingLeft: 14 }}>
                    {check.plainSummary}
                  </div>
                </div>

                {viewMode === 'forensic' && (
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-primary)' }}>
                      {check.verifier}
                    </div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                      {check.durationMs}ms · hash-chained
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Live Hash-Chained Recent Trace Events (trace.py) */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              Recent Events ({realm} realm · trace.py)
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="seg-group">
                {(['all', 'allow', 'deny'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`seg-btn ${traceFilter === f ? 'active' : ''}`}
                    style={{ textTransform: 'capitalize' }}
                    onClick={() => setTraceFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {traceData && (
                <span className={`mono-tag ${traceData.chainVerified && traceData.source === 'daemon' ? 'pass' : ''}`} style={{ fontSize: 10.5 }}>
                  {traceData.source === 'daemon'
                    ? `${traceData.chainVerified ? 'SHA-256 chain verified' : 'Chain mismatch'} · ${traceData.totalEntries} entries`
                    : 'Demo mode'}
                </span>
              )}
              <button type="button" className="mini-btn" style={{ height: 24, padding: '0 9px' }} onClick={() => void loadTraces()}>
                Refresh
              </button>
            </div>
          </div>

          <div className="hairline-panel">
            {!traceData || traceData.entries.filter((e) => traceFilter === 'all' || e.decision === traceFilter).length === 0 ? (
              <div style={{ padding: 14, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                No matching trace entries in recent events for this realm.
              </div>
            ) : (
              traceData.entries
                .filter((e) => traceFilter === 'all' || e.decision === traceFilter)
                .slice(0, 12)
                .map((entry, idx) => (
                <div key={`${entry.hash}-${idx}`} className="hairline-row" style={{ padding: '8px 14px', fontSize: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span className={`status-dot ${entry.decision === 'allow' ? 'pass' : 'block'}`} />
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-primary)', fontWeight: 500 }}>
                      {entry.tool}
                    </span>
                    {entry.model && <span className="mono-tag" style={{ fontSize: 10 }}>{entry.model}</span>}
                    {entry.dispatch && (
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.dispatch}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    <span className={`mono-tag ${entry.decision === 'allow' ? 'pass' : 'block'}`} style={{ fontSize: 10 }}>
                      {entry.decision}
                    </span>
                    {entry.hash && <span>#{entry.hash}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
