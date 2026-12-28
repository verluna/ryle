import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { IconPlus, IconShield } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type { LiveMemoryFact, LiveRefinementEntry, MemoryEpoch, MemoryLesson, RealmId } from '../transport/types';

interface MemoryViewProps {
  realm: RealmId;
  workspaceId: string;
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
  realm,
  workspaceId,
  lessons,
  epochs,
  onApproveLesson,
  onRejectLesson,
  onRollbackEpoch,
}) => {
  const [activeInstrument, setActiveInstrument] = useState<'memory' | 'learning'>('learning');
  const [liveSource, setLiveSource] = useState<'daemon' | 'demo'>('demo');
  const [liveRefs, setLiveRefs] = useState<LiveRefinementEntry[]>([]);
  const [pairedDatasetCount, setPairedDatasetCount] = useState<number | null>(null);
  const [memoryMdBytes, setMemoryMdBytes] = useState<number>(0);
  const [memoryMdCapBytes, setMemoryMdCapBytes] = useState<number>(8192);
  const [memoryMdPreview, setMemoryMdPreview] = useState<string>('');
  const [showMdPreview, setShowMdPreview] = useState(false);

  const [facts, setFacts] = useState<MemoryFact[]>(INITIAL_FACTS);
  const [factFilter, setFactFilter] = useState<'active' | 'superseded' | 'all'>('active');
  const [newFactText, setNewFactText] = useState('');
  const [newFactCat, setNewFactCat] = useState<MemoryFact['category']>('workspace-rule');

  const [proposing, setProposing] = useState(false);
  const [propTitle, setPropTitle] = useState('');
  const [propKind, setPropKind] = useState<LiveRefinementEntry['kind']>('memory');
  const [propContent, setPropContent] = useState('');
  const [propVerifier, setPropVerifier] = useState('python3 -c "print(1)"');

  const [proposals, setProposals] = useState<LearningProposal[]>(INITIAL_PROPOSALS);
  const [stageFilter, setStageFilter] = useState<'all' | LearningProposal['stage']>('all');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [shadowMap, setShadowMap] = useState<
    Record<string, { heldOutDelta: number; safetyChecksUnchanged: boolean; provenance: string; costDeltaUsd: string }>
  >({});
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const refreshMemory = useCallback(async () => {
    try {
      const snap = await liveRyleClient.listMemory();
      setLiveSource(snap.source);
      if (snap.source === 'daemon') {
        setLiveRefs(snap.refinements);
        setMemoryMdBytes(snap.memoryMdBytes);
        setMemoryMdCapBytes(snap.memoryMdCapBytes || 8192);
        setMemoryMdPreview(snap.memoryMdPreview);
        void liveRyleClient.listPairedEvalCases(workspaceId).then((r) => {
          if (r.ok) setPairedDatasetCount(r.cases.length);
        }).catch(() => {});
        if (snap.facts.length > 0) {
          setFacts(
            snap.facts.map((f: LiveMemoryFact) => ({
              id: f.id,
              category: f.category,
              statement: f.statement,
              provenance: f.provenance,
              lastUsed: f.lastUsed,
              usesCount: f.usesCount,
              sizeBytes: f.sizeBytes,
              state: f.state,
              supersededNote: f.supersededNote ?? undefined,
            }))
          );
        } else {
          setFacts([]);
        }
      }
    } catch {
      setLiveSource('demo');
    }
  }, []);

  useEffect(() => {
    void refreshMemory();
  }, [refreshMemory, realm]);

  const activeFacts = useMemo(() => facts.filter((f) => f.state === 'active'), [facts]);
  const visibleFacts = useMemo(
    () => (factFilter === 'all' ? facts : facts.filter((f) => f.state === factFilter)),
    [facts, factFilter]
  );

  // Compute real segmented 8 KB context budget breakdown
  const budgetBreakdown = useMemo(() => {
    const cap = memoryMdCapBytes || 8192;
    const sum = (cat: MemoryFact['category']) =>
      activeFacts.filter((f) => f.category === cat).reduce((acc, f) => acc + f.sizeBytes, 0);
    const basePref = liveSource === 'daemon' ? 0 : 1280;
    const baseRules = liveSource === 'daemon' ? 0 : 2320;
    const baseDomain = liveSource === 'daemon' ? 0 : 1120;
    const pref = basePref + sum('preference');
    const rules = baseRules + sum('workspace-rule');
    const domain = baseDomain + sum('domain-fact');
    const total = liveSource === 'daemon' ? memoryMdBytes : pref + rules + domain;
    return {
      totalBytes: total,
      totalKb: (total / 1024).toFixed(2),
      prefPct: Math.min(100, Math.round((pref / cap) * 100)),
      rulesPct: Math.min(100, Math.round((rules / cap) * 100)),
      domainPct: Math.min(100, Math.round((domain / cap) * 100)),
      freeKb: Math.max(0, (cap - total) / 1024).toFixed(2),
    };
  }, [activeFacts, liveSource, memoryMdBytes, memoryMdCapBytes]);

  const mappedLiveProposals: LearningProposal[] = useMemo(
    () =>
      liveRefs.map((r) => ({
        id: r.id,
        kind: r.kind === 'memory' || r.kind === 'subagent' ? 'prompt' : r.kind,
        stage:
          r.status === 'promoted'
            ? 'promoted'
            : r.status === 'rolled_back'
              ? 'reverted'
              : r.status === 'verification_failed'
                ? 'observed'
                : 'shadow',
        title: r.title,
        triggerEvidence: `${r.rationale} · verifier: ${r.verifierCmd}${r.lastVerifierExit ? ` (last exit ${r.lastVerifierExit})` : ''}`,
        beforeRule: `- Previous baseline behavior (scope: ${r.scope})`,
        afterRule: `+ ${r.content}`,
        baselinePassPct: 0,
        candidatePassPct: 0,
        monthlyDeltaUsd: 0,
        regressions: r.lastVerifierExit ? 1 : 0,
        authoritySafe: true,
      })),
    [liveRefs]
  );

  const displayedProposals = liveSource === 'daemon' ? mappedLiveProposals : proposals;

  const stageCounts = useMemo(
    () => ({
      observed: displayedProposals.filter((p) => p.stage === 'observed').length,
      shadow: displayedProposals.filter((p) => p.stage === 'shadow').length,
      promoted: displayedProposals.filter((p) => p.stage === 'promoted').length,
      reverted: displayedProposals.filter((p) => p.stage === 'reverted').length,
    }),
    [displayedProposals]
  );

  const visibleProposals = useMemo(
    () => (stageFilter === 'all' ? displayedProposals : displayedProposals.filter((p) => p.stage === stageFilter)),
    [displayedProposals, stageFilter]
  );

  const handleProposeRefinement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propTitle.trim() || !propContent.trim()) return;
    if (liveSource === 'daemon') {
      try {
        await liveRyleClient.proposeRefinement({
          kind: propKind,
          title: propTitle.trim(),
          rationale: `Proposed in ${realm} realm`,
          content: propContent.trim(),
          verifierCmd: propVerifier.trim() || 'python3 -c "print(1)"',
        });
        setPropTitle('');
        setPropContent('');
        setProposing(false);
        setNotice({ text: 'Proposed local refinement into refine.py ledger. Run external verifier to promote.' });
        await refreshMemory();
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : 'Proposal blocked by policy', isError: true });
      }
      return;
    }
    setProposals((prev) => [
      {
        id: `lp-${Date.now()}`,
        kind: 'skill',
        stage: 'shadow',
        title: propTitle.trim(),
        triggerEvidence: 'Added in demo mode',
        beforeRule: '- Previous behavior',
        afterRule: `+ ${propContent.trim()}`,
        baselinePassPct: 90,
        candidatePassPct: 95,
        monthlyDeltaUsd: -12,
        regressions: 0,
        authoritySafe: true,
      },
      ...prev,
    ]);
    setPropTitle('');
    setPropContent('');
    setProposing(false);
  };

  const runShadowTest = async (id: string) => {
    if (liveSource === 'daemon') {
      setTestingId(id);
      try {
        const rep = await liveRyleClient.runPairedShadow(id, workspaceId);
        if (rep.ok) {
          const delta = Number(rep.heldOutDelta ?? 0);
          const safe = Boolean(rep.safetyChecksUnchanged);
          setShadowMap((prev) => ({
            ...prev,
            [id]: {
              heldOutDelta: delta,
              safetyChecksUnchanged: safe,
              provenance: rep.provenance || 'paired-live',
              costDeltaUsd: rep.costDeltaUsd ?? 'unknown',
            },
          }));
          setNotice({
            text: rep.eligibleForPromotion
              ? `Paired Live A/B (${rep.caseCount ?? 0} cases, seal ${rep.sealPrefix || 'verified'}): +${delta.toFixed(1)}% pass lift, safety intact -> Ready to Promote.`
              : `Paired Live A/B (${rep.caseCount ?? 0} cases): delta ${delta.toFixed(1)}%, safety=${safe} -> Blocked (${rep.blockReason || 'threshold not met'}).`,
            isError: !rep.eligibleForPromotion,
          });
        } else {
          setNotice({
            text: rep.note || `Paired live A/B unavailable (${rep.blockReason || 'missing_paired_suite'}).`,
            isError: true,
          });
        }
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : 'Paired shadow eval failed', isError: true });
      } finally {
        setTestingId(null);
      }
      return;
    }
    setTestingId(id);
    window.setTimeout(() => {
      setProposals((prev) =>
        prev.map((p) => (p.id === id ? { ...p, stage: 'shadow' } : p))
      );
      setTestingId(null);
      setNotice({ text: 'Shadow A/B test passed (0 regressions). Ready to promote.' });
    }, 550);
  };

  const promoteProposal = async (p: LearningProposal) => {
    if (liveSource === 'daemon') {
      setTestingId(p.id);
      try {
        let shadow = shadowMap[p.id];
        if (!shadow) {
          const rep = await liveRyleClient.shadowReplayRefinement(p.id, workspaceId);
          shadow = {
            heldOutDelta: rep.heldOutDelta,
            safetyChecksUnchanged: rep.safetyChecksUnchanged,
            provenance: rep.provenance,
            costDeltaUsd: rep.costDeltaUsd,
          };
          setShadowMap((prev) => ({ ...prev, [p.id]: shadow }));
        }
        const res = await liveRyleClient.promoteRefinement(p.id, { workspaceId });
        if (res.promoted) {
          setNotice({
            text: `Verified Shadow A/B (+${shadow.heldOutDelta.toFixed(1)}%, ${shadow.provenance}) + external verifier exit 0 -> Promoted into MEMORY.md (${res.memoryMdBytes ?? 0} B / ${memoryMdCapBytes} B).`,
          });
        } else {
          setNotice({
            text: res.reason || `Promotion blocked (${res.status || `exit ${res.exitCode ?? 1}`})`,
            isError: true,
          });
        }
        await refreshMemory();
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : 'Promotion failed', isError: true });
      } finally {
        setTestingId(null);
      }
      return;
    }
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'promoted' } : x)));
    if (lessons[0]) onApproveLesson(lessons[0].id);
    setNotice({ text: `Promoted "${p.title}" cleanly into active workspace behavior (rollback snapshot saved).` });
  };

  const revertProposal = async (p: LearningProposal) => {
    if (liveSource === 'daemon') {
      try {
        const res = await liveRyleClient.rollbackRefinement(p.id, 'User atomic rollback');
        setNotice({ text: `Atomically rolled back "${p.title}" (MEMORY.md now ${res.memoryMdBytes ?? 0} B).` });
        await refreshMemory();
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : 'Rollback failed', isError: true });
      }
      return;
    }
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'reverted' } : x)));
    if (epochs[0]) onRollbackEpoch(epochs[0].id);
    setNotice({ text: `Reverted "${p.title}" atomically to prior verified baseline.` });
  };

  const rejectProposal = async (p: LearningProposal) => {
    if (liveSource === 'daemon') {
      await revertProposal(p);
      return;
    }
    setProposals((prev) => prev.map((x) => (x.id === p.id ? { ...x, stage: 'reverted' } : x)));
    if (lessons[0]) onRejectLesson(lessons[0].id);
    setNotice({ text: `Dismissed proposal "${p.title}".` });
  };

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        {/* Header with Explicit Split: Recursive Learning vs Memory */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Memory &amp; Recursive Learning</h1>
            <p className="page-subtitle">
              Two distinct systems: <strong>Memory</strong> is what Ryle remembers about your work; <strong>Recursive Learning</strong> is how Ryle tests and proves upgrades to its own behavior.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {liveSource === 'daemon' && (
              <button
                type="button"
                className="mini-btn"
                style={{ height: 28, padding: '0 10px' }}
                title="Scan realm trace-audit.jsonl for high escalation (>40%) or repeated denials and draft candidate lessons"
                onClick={async () => {
                  const res = await liveRyleClient.detectFriction(true);
                  if (res.drafted.length > 0) {
                    setNotice({ text: `Drafted ${res.drafted.length} candidate lesson(s) from ${res.scannedChats} recent trace turns.` });
                    await refreshMemory();
                  } else if (res.findings.length > 0) {
                    setNotice({ text: `${res.findings.length} friction signal(s) already tracked in Recursive Learning.` });
                  } else {
                    setNotice({ text: `Trace hygiene clean: ${res.scannedChats} chats scanned, ${(res.escalationRate * 100).toFixed(0)}% escalation, ${res.deniedEvents} denials.` });
                  }
                }}
              >
                Scan Trace Friction
              </button>
            )}
            {pairedDatasetCount !== null && (
              <span
                className={`mono-tag ${pairedDatasetCount >= 5 ? 'pass' : 'warn'}`}
                style={{ fontSize: 10.5 }}
                title="Shadow promotion requires at least 5 held-out test cases in Evals -> Datasets"
              >
                Evals Dataset: {pairedDatasetCount}/5
              </span>
            )}
            <span className={`mono-tag ${liveSource === 'daemon' ? 'pass' : ''}`} style={{ fontSize: 10.5 }}>
              {liveSource === 'daemon' ? `Live Engine · ${realm}` : 'Demo fixture'}
            </span>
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
        </div>

        {notice && (
          <div
            className="hairline-panel"
            style={{
              padding: '9px 14px',
              borderColor: notice.isError ? 'var(--accent)' : 'var(--pass)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: notice.isError ? 'var(--accent)' : 'var(--pass)' }}>
              {notice.text}
            </span>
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className="mono-tag pass"
                    title="Authority wall: learned lessons may only adjust methods and checklists, never override your core safety or permission rules"
                  >
                    <IconShield size={11} /> Authority Wall: methods only
                  </span>
                  <button
                    type="button"
                    className="mini-btn primary"
                    style={{ height: 26, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => setProposing((v) => !v)}
                  >
                    <IconPlus size={11} /> {proposing ? 'Cancel' : 'Propose Lesson'}
                  </button>
                </div>
              </div>

              {proposing && (
                <form
                  onSubmit={(e) => void handleProposeRefinement(e)}
                  className="hairline-panel"
                  style={{ padding: 14, marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 10, borderColor: 'var(--border-strong)' }}
                >
                  <div className="two-col-grid">
                    <div className="guide-field">
                      <label>Lesson Title</label>
                      <input
                        className="input-field"
                        placeholder="e.g. Lock promo rows with SKIP LOCKED"
                        value={propTitle}
                        onChange={(e) => setPropTitle(e.target.value)}
                      />
                    </div>
                    <div className="guide-field">
                      <label>Kind</label>
                      <select className="select-field" style={{ height: 32 }} value={propKind} onChange={(e) => setPropKind(e.target.value as LiveRefinementEntry['kind'])}>
                        <option value="memory">Memory Rule</option>
                        <option value="skill">Skill Improvement</option>
                        <option value="prompt">Prompt Policy</option>
                        <option value="workflow">Workflow</option>
                      </select>
                    </div>
                  </div>
                  <div className="guide-field">
                    <label>Rule Content (scanned for safety + methods-only check)</label>
                    <input
                      className="input-field"
                      placeholder="Exact behavior rule to write into MEMORY.md once external verifier exits 0"
                      value={propContent}
                      onChange={(e) => setPropContent(e.target.value)}
                    />
                  </div>
                  <div className="guide-field">
                    <label>External Verifier Command (safe argv, no shell)</label>
                    <input
                      className="input-field"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                      value={propVerifier}
                      onChange={(e) => setPropVerifier(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button type="button" className="mini-btn" onClick={() => setProposing(false)}>Cancel</button>
                    <button type="submit" className="mini-btn primary">Stage Local Proposal</button>
                  </div>
                </form>
              )}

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
              {visibleProposals.length === 0 && (
                <div className="hairline-panel" style={{ padding: 18, color: 'var(--ink-muted)', fontSize: 13 }}>
                  No refinements recorded in the <strong>{realm}</strong> realm ledger yet. Click <strong>Propose Lesson</strong> above to stage a verifier-gated refinement.
                </div>
              )}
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
                            onClick={() => void runShadowTest(p.id)}
                          >
                            {testingId === p.id ? 'Verifying...' : liveSource === 'daemon' ? 'Re-run Verifier' : 'Run Shadow Test'}
                          </button>
                        )}
                        {p.stage === 'shadow' && (
                          <>
                            <button type="button" className="mini-btn" style={{ height: 28, padding: '0 10px' }} onClick={() => void rejectProposal(p)}>
                              Dismiss
                            </button>
                            <button
                              type="button"
                              className="mini-btn primary"
                              style={{ height: 28, padding: '0 12px', opacity: liveSource === 'daemon' ? 0.5 : 1 }}
                              disabled={liveSource === 'daemon' || testingId === p.id}
                              title={
                                liveSource === 'daemon'
                                  ? 'Memory promotion is disabled in v0.9 until paired live evaluation measures the proposed lesson independently (CAX-022/CAX-038).'
                                  : 'Promote this demo proposal'
                              }
                              onClick={() => void promoteProposal(p)}
                            >
                              {testingId === p.id ? 'Running verifier...' : liveSource === 'daemon' ? 'Promotion Disabled (v0.9)' : 'Promote Live'}
                            </button>
                          </>
                        )}
                        {p.stage === 'promoted' && (
                          <button type="button" className="mini-btn" style={{ height: 28, padding: '0 11px' }} onClick={() => void revertProposal(p)}>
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
                    {liveSource === 'demo' && (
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
                    )}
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
                  Active Context Budget (MEMORY.md · Hard 8 KB Cap · Applies to new chats in {realm === 'personal' ? 'Individual' : 'Work'})
                </strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-primary)' }}>
                    {budgetBreakdown.totalBytes} B / {memoryMdCapBytes} B ({budgetBreakdown.totalKb} KB · {budgetBreakdown.freeKb} KB free)
                  </span>
                  {liveSource === 'daemon' && (
                    <button type="button" className="mini-btn" onClick={() => setShowMdPreview((v) => !v)}>
                      {showMdPreview ? 'Hide MEMORY.md' : 'Inspect MEMORY.md'}
                    </button>
                  )}
                </div>
              </div>

              {showMdPreview && memoryMdPreview && (
                <pre className="diff-block" style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 11.5, color: 'var(--ink-body)' }}>
                  {memoryMdPreview}
                </pre>
              )}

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
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newFactText.trim()) return;
                if (liveSource === 'daemon') {
                  try {
                    const res = await liveRyleClient.saveMemoryFact(newFactCat, newFactText.trim());
                    setNewFactText('');
                    setNotice({ text: `Saved to ${realm} MEMORY.md (${res.memoryMdBytes} B / ${memoryMdCapBytes} B).` });
                    await refreshMemory();
                  } catch (err) {
                    setNotice({ text: err instanceof Error ? err.message : 'Failed to save fact', isError: true });
                  }
                  return;
                }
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
                setNotice({ text: 'Saved to Memory Vault (queued for next session boundary so KV cache stays warm).' });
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
                          onClick={async () => {
                            if (liveSource === 'daemon') {
                              await liveRyleClient.setMemoryFactState(fact.id, 'superseded');
                              await refreshMemory();
                              return;
                            }
                            setFacts((prev) =>
                              prev.map((x) =>
                                x.id === fact.id
                                  ? { ...x, state: 'superseded', supersededNote: 'Archived by you' }
                                  : x
                              )
                            );
                          }}
                        >
                          Forget
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={async () => {
                            if (liveSource === 'daemon') {
                              await liveRyleClient.setMemoryFactState(fact.id, 'active');
                              await refreshMemory();
                              return;
                            }
                            setFacts((prev) =>
                              prev.map((x) =>
                                x.id === fact.id ? { ...x, state: 'active', supersededNote: undefined } : x
                              )
                            );
                          }}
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
