import React, { useMemo, useState } from 'react';
import { IconPlus, IconShield } from '../components/icons/UiIcons';
import type { MemoryEpoch, MemoryLesson } from '../transport/types';

interface MemoryViewProps {
  lessons: MemoryLesson[];
  epochs: MemoryEpoch[];
  onApproveLesson: (id: string) => void;
  onRejectLesson: (id: string) => void;
  onRollbackEpoch: (epochId: string) => void;
}

interface MemoryFact {
  id: string;
  category: 'preference' | 'workspace-rule' | 'domain-fact';
  statement: string;
  provenance: string;
  lastUsed: string;
  usesCount: number;
  sizeBytes: number;
  state: 'active' | 'superseded';
  supersededNote?: string;
}

interface LearningProposal {
  id: string;
  kind: 'routing' | 'skill' | 'prompt' | 'workflow';
  stage: 'observed' | 'shadow' | 'promoted' | 'reverted';
  title: string;
  triggerEvidence: string;
  beforeRule: string;
  afterRule: string;
  baselinePassPct: number;
  candidatePassPct: number;
  monthlyDeltaUsd: number;
  regressions: number;
  authoritySafe: boolean;
}

const INITIAL_FACTS: MemoryFact[] = [
  {
    id: 'f-1',
    category: 'workspace-rule',
    statement: 'Promo code redemptions require FOR UPDATE SKIP LOCKED and a single transaction commit.',
    provenance: 'Learned from Checkout race chat (Today 09:41)',
    lastUsed: '12m ago',
    usesCount: 9,
    sizeBytes: 184,
    state: 'active',
  },
  {
    id: 'f-2',
    category: 'domain-fact',
    statement: 'Q4 net contribution margin floor is 18.5% across all promotional discounts.',
    provenance: 'Grounded in Q4 Revenue Review.pdf (p. 7, verbatim)',
    lastUsed: '12m ago',
    usesCount: 6,
    sizeBytes: 162,
    state: 'active',
  },
  {
    id: 'f-3',
    category: 'preference',
    statement: 'Keep replies direct, zero filler, and avoid em-dash punctuation in all writing.',
    provenance: 'User preference rule (Personal Realm)',
    lastUsed: '2m ago',
    usesCount: 41,
    sizeBytes: 140,
    state: 'active',
  },
  {
    id: 'f-4',
    category: 'workspace-rule',
    statement: 'Defer memory updates to session boundaries to keep KV prompt cache above 94%.',
    provenance: 'Confirmed in Epoch E5 benchmark',
    lastUsed: '1h ago',
    usesCount: 28,
    sizeBytes: 158,
    state: 'active',
  },
  {
    id: 'f-5',
    category: 'workspace-rule',
    statement: 'Check checkout concurrency tests manually before opening a PR.',
    provenance: 'Initial workspace note (Dec 11)',
    lastUsed: 'Dec 23',
    usesCount: 3,
    sizeBytes: 112,
    state: 'superseded',
    supersededNote: 'Replaced by automated pytest lock check in Epoch E6',
  },
];

const INITIAL_PROPOSALS: LearningProposal[] = [
  {
    id: 'lp-1',
    kind: 'skill',
    stage: 'shadow',
    title: 'Auto-add row-locking checklist on database write diffs',
    triggerEvidence: 'Observed 2 failed local concurrency attempts on orders.py before Claude Opus 5.6 solved it.',
    beforeRule: '- Local coder edits SQL writes directly without checking lock scope.',
    afterRule: '+ Inject 3-line transaction & SKIP LOCKED check before running local coder on SQL files.',
    baselinePassPct: 86.2,
    candidatePassPct: 95.8,
    monthlyDeltaUsd: -34,
    regressions: 0,
    authoritySafe: true,
  },
  {
    id: 'lp-2',
    kind: 'routing',
    stage: 'observed',
    title: 'Route Pricing & Guardrails queries directly to Gemini 4 Neon',
    triggerEvidence: 'Local 14B missed 2 multi-table PDF citations on Q4 Revenue Review.pdf (escalation hit 44% > 40% cap).',
    beforeRule: '- Pricing PDF synthesis starts on Ollama 14B -> retries on Gemini 4 Neon.',
    afterRule: '+ Start multi-page PDF synthesis directly on Gemini 4 Neon (saves 1 wasted retry turn).',
    baselinePassPct: 88.0,
    candidatePassPct: 97.1,
    monthlyDeltaUsd: -11,
    regressions: 0,
    authoritySafe: true,
  },
  {
    id: 'lp-3',
    kind: 'prompt',
    stage: 'promoted',
    title: 'Defer MEMORY.md writes to session boundary',
    triggerEvidence: 'Mid-thread memory edits caused 62% KV cache misses across long coding sessions.',
    beforeRule: '- Flush new memory notes into system prompt every 3 turns.',
    afterRule: '+ Queue memory updates in shadow buffer and flush cleanly between sessions (95% KV hit).',
    baselinePassPct: 91.2,
    candidatePassPct: 96.4,
    monthlyDeltaUsd: -48,
    regressions: 0,
    authoritySafe: true,
  },
];

export const MemoryView: React.FC<MemoryViewProps> = ({
  lessons,
  epochs,
  onApproveLesson,
  onRejectLesson,
  onRollbackEpoch,
}) => {
  const [activeInstrument, setActiveInstrument] = useState<'memory' | 'learning'>('learning');
  const [facts, setFacts] = useState<MemoryFact[]>(INITIAL_FACTS);
  const [factFilter, setFactFilter] = useState<'active' | 'superseded' | 'all'>('active');
  const [newFactText, setNewFactText] = useState('');
  const [newFactCat, setNewFactCat] = useState<MemoryFact['category']>('workspace-rule');

  const [proposals, setProposals] = useState<LearningProposal[]>(INITIAL_PROPOSALS);
  const [stageFilter, setStageFilter] = useState<'all' | LearningProposal['stage']>('all');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeFacts = useMemo(() => facts.filter((f) => f.state === 'active'), [facts]);
  const visibleFacts = useMemo(
    () => (factFilter === 'all' ? facts : facts.filter((f) => f.state === factFilter)),
    [facts, factFilter]
  );

  // Compute real segmented 8 KB context budget breakdown
  const budgetBreakdown = useMemo(() => {
    const cap = 8192;
    const sum = (cat: MemoryFact['category']) =>
      activeFacts.filter((f) => f.category === cat).reduce((acc, f) => acc + f.sizeBytes, 0);
    // Base system hydration + active facts
    const pref = 1280 + sum('preference');
    const rules = 2320 + sum('workspace-rule');
    const domain = 1120 + sum('domain-fact');
    const total = pref + rules + domain;
    return {
      totalKb: (total / 1024).toFixed(1),
      prefPct: Math.round((pref / cap) * 100),
      rulesPct: Math.round((rules / cap) * 100),
      domainPct: Math.round((domain / cap) * 100),
      freeKb: Math.max(0, (cap - total) / 1024).toFixed(1),
    };
  }, [activeFacts]);

  const stageCounts = useMemo(
    () => ({
      observed: proposals.filter((p) => p.stage === 'observed').length,
      shadow: proposals.filter((p) => p.stage === 'shadow').length,
      promoted: proposals.filter((p) => p.stage === 'promoted').length,
      reverted: proposals.filter((p) => p.stage === 'reverted').length,
    }),
    [proposals]
  );

  const visibleProposals = useMemo(
    () => (stageFilter === 'all' ? proposals : proposals.filter((p) => p.stage === stageFilter)),
    [proposals, stageFilter]
  );

  const runShadowTest = (id: string) => {
    setTestingId(id);
    window.setTimeout(() => {
      setProposals((prev) =>
        prev.map((p) => (p.id === id ? { ...p, stage: 'shadow' } : p))
      );
      setTestingId(null);
      setNotice('Shadow A/B test passed (0 regressions). Ready to promote.');
    }, 550);
  };

  const promoteProposal = (p: LearningProposal) => {
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'promoted' } : x)));
    if (lessons[0]) onApproveLesson(lessons[0].id);
    setNotice(`Promoted "${p.title}" cleanly into active workspace behavior (rollback snapshot saved).`);
  };

  const revertProposal = (p: LearningProposal) => {
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'reverted' } : x)));
    if (epochs[0]) onRollbackEpoch(epochs[0].id);
    setNotice(`Reverted "${p.title}" atomically to prior verified baseline.`);
  };

  const rejectProposal = (p: LearningProposal) => {
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'reverted' } : x)));
    if (lessons[0]) onRejectLesson(lessons[0].id);
    setNotice(`Dismissed proposal "${p.title}".`);
  };

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow" style={{ maxWidth: 1060 }}>
        {/* Header with Explicit Split: Recursive Learning vs Memory */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Memory &amp; Recursive Learning</h1>
            <p className="page-subtitle">
              Two distinct systems: <strong>Memory</strong> is what Ryle remembers about your work; <strong>Recursive Learning</strong> is how Ryle tests and proves upgrades to its own behavior.
            </p>
          </div>

          <div className="seg-group" style={{ padding: 3 }}>
            <button
              type="button"
              className={`seg-btn ${activeInstrument === 'learning' ? 'active' : ''}`}
              style={{ padding: '5px 12px', fontSize: 12.5 }}
              onClick={() => setActiveInstrument('learning')}
            >
              Recursive Learning ({stageCounts.observed + stageCounts.shadow})
            </button>
            <button
              type="button"
              className={`seg-btn ${activeInstrument === 'memory' ? 'active' : ''}`}
              style={{ padding: '5px 12px', fontSize: 12.5 }}
              onClick={() => setActiveInstrument('memory')}
            >
              Memory Vault ({activeFacts.length})
            </button>
          </div>
        </div>

        {notice && (
          <div className="hairline-panel" style={{ padding: '9px 14px', borderColor: 'var(--pass)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--pass)' }}>{notice}</span>
            <button type="button" className="text-link-btn" onClick={() => setNotice(null)}>Dismiss</button>
          </div>
        )}

        {/* ================================================================
            INSTRUMENT 1: RECURSIVE LEARNING (Closed-Loop Scientific Engine)
            ================================================================ */}
        {activeInstrument === 'learning' && (
          <>
            {/* Interactive 4-Stage Closed-Loop Pipeline (Replaces lazy static PNG) */}
            <div>
              <div className="section-heading" style={{ padding: 0 }}>
                <span>How Ryle Teaches Itself (Click any stage to filter)</span>
                <span className="mono-tag pass">
                  <IconShield size={11} /> p456 Authority Wall: optimizes methods only, never permissions
                </span>
              </div>

              <div className="loop-pipeline">
                {(
                  [
                    {
                      id: 'observed' as const,
                      step: '1 · Friction Observed',
                      count: stageCounts.observed,
                      desc: 'Repeated retries, failed checks, or escalations above 40%.',
                    },
                    {
                      id: 'shadow' as const,
                      step: '2 · Shadow Tested (A/B)',
                      count: stageCounts.shadow,
                      desc: 'Replayed against past tasks to prove lift with 0 regressions.',
                    },
                    {
                      id: 'promoted' as const,
                      step: '3 · Promoted Live',
                      count: stageCounts.promoted,
                      desc: 'Active upgrades with 1-click atomic rollback snapshots.',
                    },
                    {
                      id: 'reverted' as const,
                      step: '4 · Reverted / Dismissed',
                      count: stageCounts.reverted,
                      desc: 'Blocked or rolled-back ideas kept for audit traceability.',
                    },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`loop-step ${stageFilter === s.id ? 'active' : ''}`}
                    onClick={() => setStageFilter((prev) => (prev === s.id ? 'all' : s.id))}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                        {s.step}
                      </span>
                      <span className="mono-tag" style={{ fontSize: 10.5 }}>{s.count}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-body)', lineHeight: 1.45 }}>{s.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Refinement Cards with Before/After Diff + Shadow A/B Scorecard */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {visibleProposals.map((p) => {
                const lift = Number((p.candidatePassPct - p.baselinePassPct).toFixed(1));
                return (
                  <div key={p.id} className="hairline-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ color: 'var(--ink-primary)', fontSize: 15, fontWeight: 500 }}>{p.title}</strong>
                          <span className="mono-tag" style={{ fontSize: 10, textTransform: 'capitalize' }}>{p.kind}</span>
                          <span
                            className={`mono-tag ${
                              p.stage === 'promoted' ? 'pass' : p.stage === 'shadow' ? 'accent' : ''
                            }`}
                            style={{ fontSize: 10, textTransform: 'capitalize' }}
                          >
                            {p.stage}
                          </span>
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 4 }}>
                          <strong>Trigger:</strong> {p.triggerEvidence}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                        {p.stage === 'observed' && (
                          <button
                            type="button"
                            className="mini-btn primary"
                            style={{ height: 28, padding: '0 12px' }}
                            disabled={testingId === p.id}
                            onClick={() => runShadowTest(p.id)}
                          >
                            {testingId === p.id ? 'Testing A/B...' : 'Run Shadow Test'}
                          </button>
                        )}
                        {p.stage === 'shadow' && (
                          <>
                            <button type="button" className="mini-btn" style={{ height: 28, padding: '0 10px' }} onClick={() => rejectProposal(p)}>
                              Dismiss
                            </button>
                            <button type="button" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} onClick={() => promoteProposal(p)}>
                              Promote Live
                            </button>
                          </>
                        )}
                        {p.stage === 'promoted' && (
                          <button type="button" className="mini-btn" style={{ height: 28, padding: '0 11px' }} onClick={() => revertProposal(p)}>
                            Atomic Rollback
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Exact Behavior Diff */}
                    <div className="diff-block">
                      <div className="diff-del">{p.beforeRule}</div>
                      <div className="diff-add">{p.afterRule}</div>
                    </div>

                    {/* Measured Shadow A/B Evidence Strip */}
                    <div className="ab-score-bar">
                      <div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>ACCURACY (A -&gt; B)</div>
                        <div style={{ fontSize: 13, color: 'var(--ink-primary)', marginTop: 2 }}>
                          {p.baselinePassPct}% -&gt; <strong style={{ color: 'var(--pass)' }}>{p.candidatePassPct}% (+{lift}%)</strong>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>EST. COST IMPACT</div>
                        <div style={{ fontSize: 13, color: 'var(--pass)', marginTop: 2 }}>
                          {p.monthlyDeltaUsd < 0 ? `Saves $${Math.abs(p.monthlyDeltaUsd)}/mo` : `+$${p.monthlyDeltaUsd}/mo`} · {p.regressions} regressions
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>SAFETY WALL</div>
                        <div style={{ fontSize: 13, color: 'var(--pass)', marginTop: 2 }}>
                          {p.authoritySafe ? 'No permission or gate changes' : 'Blocked'}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* ================================================================
            INSTRUMENT 2: MEMORY VAULT (Temporal Facts, Provenance, 8 KB Cap)
            ================================================================ */}
        {activeInstrument === 'memory' && (
          <>
            {/* Segmented 8 KB Context Budget Composition Bar */}
            <div className="hairline-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ color: 'var(--ink-primary)', fontSize: 14, fontWeight: 500 }}>
                  Active Context Budget (Deferred Write Policy · KV Cache Safe)
                </strong>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-primary)' }}>
                  {budgetBreakdown.totalKb} KB / 8.0 KB used · {budgetBreakdown.freeKb} KB headroom
                </span>
              </div>

              <div className="budget-segments">
                <div className="budget-seg" style={{ width: `${budgetBreakdown.prefPct}%`, background: '#4D8BFF' }} title="Preferences" />
                <div className="budget-seg" style={{ width: `${budgetBreakdown.rulesPct}%`, background: 'var(--accent)' }} title="Workspace Rules" />
                <div className="budget-seg" style={{ width: `${budgetBreakdown.domainPct}%`, background: 'var(--pass)' }} title="Verified Domain Facts" />
              </div>

              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: '#4D8BFF' }} /> Preferences ({budgetBreakdown.prefPct}%)
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--accent)' }} /> Workspace Rules ({budgetBreakdown.rulesPct}%)
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--pass)' }} /> Verified Facts ({budgetBreakdown.domainPct}%)
                </span>
              </div>
            </div>

            {/* Teach Ryle a Fact Directly */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newFactText.trim()) return;
                setFacts((prev) => [
                  {
                    id: `f-${Date.now()}`,
                    category: newFactCat,
                    statement: newFactText.trim(),
                    provenance: 'Added directly by you (Just now)',
                    lastUsed: 'Just now',
                    usesCount: 1,
                    sizeBytes: Math.max(80, newFactText.trim().length * 2),
                    state: 'active',
                  },
                  ...prev,
                ]);
                setNewFactText('');
                setNotice('Saved to Memory Vault (queued for next session boundary so KV cache stays warm).');
              }}
              className="hairline-panel"
              style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
            >
              <select
                className="select-field"
                style={{ height: 32 }}
                value={newFactCat}
                onChange={(e) => setNewFactCat(e.target.value as MemoryFact['category'])}
              >
                <option value="workspace-rule">Workspace Rule</option>
                <option value="domain-fact">Domain Fact</option>
                <option value="preference">Personal Preference</option>
              </select>
              <input
                className="input-field"
                style={{ flex: 1, minWidth: 220 }}
                placeholder="Teach Ryle something to remember (e.g. Always cite EUR alongside USD)..."
                value={newFactText}
                onChange={(e) => setNewFactText(e.target.value)}
              />
              <button type="submit" className="mini-btn primary" style={{ height: 32, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <IconPlus size={12} /> Remember
              </button>
            </form>

            {/* Temporal Fact Ledger (Active vs Superseded History) */}
            <div>
              <div className="section-heading" style={{ padding: 0, marginBottom: 8 }}>
                <span>Stored Facts &amp; Temporal Provenance</span>
                <div className="seg-group">
                  {(['active', 'superseded', 'all'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={`seg-btn ${factFilter === f ? 'active' : ''}`}
                      onClick={() => setFactFilter(f)}
                      style={{ textTransform: 'capitalize' }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hairline-panel">
                {visibleFacts.map((fact) => (
                  <div
                    key={fact.id}
                    className="hairline-row"
                    style={{ alignItems: 'flex-start', opacity: fact.state === 'superseded' ? 0.65 : 1 }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span className={`mono-tag ${fact.state === 'active' ? 'pass' : ''}`} style={{ fontSize: 10 }}>
                          {fact.state === 'active' ? 'Active' : 'Superseded'}
                        </span>
                        <span className="mono-tag" style={{ fontSize: 10 }}>{fact.category}</span>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          Used {fact.usesCount}x · {fact.lastUsed} · {fact.sizeBytes} B
                        </span>
                      </div>
                      <div style={{ color: 'var(--ink-primary)', fontSize: 13.5 }}>{fact.statement}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        {fact.provenance}
                        {fact.supersededNote ? ` · ${fact.supersededNote}` : ''}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      {fact.state === 'active' ? (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() =>
                            setFacts((prev) =>
                              prev.map((x) =>
                                x.id === fact.id
                                  ? { ...x, state: 'superseded', supersededNote: 'Archived by you' }
                                  : x
                              )
                            )
                          }
                        >
                          Forget
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() =>
                            setFacts((prev) =>
                              prev.map((x) =>
                                x.id === fact.id ? { ...x, state: 'active', supersededNote: undefined } : x
                              )
                            )
                          }
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
