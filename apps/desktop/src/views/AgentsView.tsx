import React, { useEffect, useMemo, useState } from 'react';
import { TermTip } from '../components/EvalGuide';
import { BrandLogo, type BrandId } from '../components/icons/BrandLogos';
import { IconPlus, IconShield } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import { MODEL_OPTIONS } from '../transport/mockClient';
import type { DepthMode, SavedHarnessConfig } from '../transport/types';

interface HarnessBlueprint {
  id: string;
  name: string;
  category: 'Build' | 'Research' | 'Speed' | 'Trust' | 'Write';
  summary: string;
  qualityCheckPlain: string;
  qualityCheckTechnical: string;
  pairsWith: string[];
  defaultPrimaryId: string;
  defaultBackupId: string;
  defaultMode: 'cli-sub' | 'api-key' | 'local';
  boundTools: BrandId[];
}

interface ActiveHarness extends HarnessBlueprint {
  primaryId: string;
  backupId: string;
  executionMode: 'cli-sub' | 'api-key' | 'local';
}

type RoutingPreset = 'balanced' | 'cost-saver' | 'max-frontier' | 'local-only';

const SELECTABLE_MODELS = MODEL_OPTIONS.filter((m) => m.id !== 'auto');

const MODEL_INPUT_USD: Record<string, number> = {
  'local-ollama': 0,
  'gemini-helium': 0.3,
  'intellect-4': 0.6,
  'claude-sonnet-5-6': 3.0,
  'gemini-4-neon': 3.5,
  'claude-opus-5-6': 4.0,
  'claude-fable-5-2': 5.0,
  'gemini-4-carbon': 6.0,
  'gpt-6.3-astra': 8.0,
};

function modelFamily(id: string): string {
  if (id.startsWith('claude')) return 'anthropic';
  if (id.startsWith('gemini')) return 'google';
  if (id.startsWith('gpt')) return 'openai';
  if (id.startsWith('intellect')) return 'prime';
  return 'local';
}

const HARNESS_CATALOG: HarnessBlueprint[] = [
  {
    id: 'har-coder',
    name: 'Code & Bug-Fix Harness',
    category: 'Build',
    summary: 'Handles repo edits, fixes, and refactors starting locally and calling a frontier model only when a test fails.',
    qualityCheckPlain: 'Auto-runs your project tests. Only upgrades to the backup model if a test fails.',
    qualityCheckTechnical: 'pytest / vitest exit-code verifier + p316 monotonic escalation',
    pairsWith: ['Second-Opinion Reviewer', 'Fast-Lane Workspace'],
    defaultPrimaryId: 'local-ollama',
    defaultBackupId: 'claude-opus-5-6',
    defaultMode: 'cli-sub',
    boundTools: ['github', 'linear', 'mcp'],
  },
  {
    id: 'har-fastlane',
    name: 'Fast-Lane Workspace Harness',
    category: 'Speed',
    summary: 'Keeps right-pane folder reads, quick lookups, and live browser clicks under 0.6 seconds.',
    qualityCheckPlain: 'Stays on the instant model for browsing and clicks; upgrades only for complex multi-file edits.',
    qualityCheckTechnical: 'TTFT <600ms fast-lane gate + scope boundary detector',
    pairsWith: ['Code & Bug-Fix Harness', 'Research & Citation Harness'],
    defaultPrimaryId: 'gemini-helium',
    defaultBackupId: 'claude-sonnet-5-6',
    defaultMode: 'cli-sub',
    boundTools: ['github', 'mcp'],
  },
  {
    id: 'har-research',
    name: 'Research & Citation Harness',
    category: 'Research',
    summary: 'Reads your PDFs, NotebookLM notebooks, and scientific papers without inventing facts or numbers.',
    qualityCheckPlain: 'Checks every quote word-for-word against your uploaded sources before replying.',
    qualityCheckTechnical: 'icm.py exact-span citation verifier + Topic Cluster hybrid RAG',
    pairsWith: ['Executive Writing Harness', 'Second-Opinion Reviewer'],
    defaultPrimaryId: 'gemini-4-neon',
    defaultBackupId: 'gemini-4-carbon',
    defaultMode: 'cli-sub',
    boundTools: ['notebooklm', 'notion'],
  },
  {
    id: 'har-reviewer',
    name: 'Second-Opinion Reviewer',
    category: 'Trust',
    summary: 'Double-checks high-stakes plans, numbers, and security diffs using a completely different AI family.',
    qualityCheckPlain: 'Never lets an AI grade its own work. Automatically picks a reviewer from another provider.',
    qualityCheckTechnical: 'p183 cross-family rubric audit + self-preference bias guard',
    pairsWith: ['Code & Bug-Fix Harness', 'Research & Citation Harness'],
    defaultPrimaryId: 'gpt-6.3-astra',
    defaultBackupId: 'claude-opus-5-6',
    defaultMode: 'cli-sub',
    boundTools: ['github', 'cloudflare'],
  },
  {
    id: 'har-writing',
    name: 'Executive Writing & Strategy',
    category: 'Write',
    summary: 'Drafts crisp memos, investor updates, and product specs in your own voice with zero robotic filler.',
    qualityCheckPlain: 'Checks for AI clichés, verifies numbers against your docs, and keeps prose direct.',
    qualityCheckTechnical: 'hygiene.scan_slop() + citation grounding gate (p613, p614)',
    pairsWith: ['Research & Citation Harness'],
    defaultPrimaryId: 'claude-fable-5-2',
    defaultBackupId: 'claude-opus-5-6',
    defaultMode: 'cli-sub',
    boundTools: ['notion', 'gmail'],
  },
  {
    id: 'har-ops',
    name: 'Safe Ops & Outreach Harness',
    category: 'Trust',
    summary: 'Prepares emails, Slack digests, and calendar actions while holding every external send for your click.',
    qualityCheckPlain: 'Drafts automatically, scans for leaked secrets, and always asks before sending anything out.',
    qualityCheckTechnical: 'PreToolUse write-gate + hygiene.py + Keychain boundary',
    pairsWith: ['Executive Writing & Strategy', 'Fast-Lane Workspace'],
    defaultPrimaryId: 'local-ollama',
    defaultBackupId: 'gemini-4-neon',
    defaultMode: 'cli-sub',
    boundTools: ['gmail', 'gcal', 'slack'],
  },
];

const toActive = (bp: HarnessBlueprint): ActiveHarness => ({
  ...bp,
  primaryId: bp.defaultPrimaryId,
  backupId: bp.defaultBackupId,
  executionMode: bp.defaultMode,
});

const hydrateHarnesses = (saved?: SavedHarnessConfig[]): ActiveHarness[] => {
  if (!saved || saved.length === 0) {
    return [toActive(HARNESS_CATALOG[0]), toActive(HARNESS_CATALOG[1]), toActive(HARNESS_CATALOG[2])];
  }
  const byId = new Map(HARNESS_CATALOG.map((bp) => [bp.id, bp]));
  const restored = saved
    .map((cfg) => {
      const bp = byId.get(cfg.id);
      if (!bp) return null;
      return { ...bp, primaryId: cfg.primaryId, backupId: cfg.backupId, executionMode: cfg.executionMode };
    })
    .filter((h): h is ActiveHarness => h !== null);
  return restored.length > 0 ? restored : [toActive(HARNESS_CATALOG[0]), toActive(HARNESS_CATALOG[1]), toActive(HARNESS_CATALOG[2])];
};

const toSaved = (items: ActiveHarness[]): SavedHarnessConfig[] =>
  items.map((h) => ({ id: h.id, primaryId: h.primaryId, backupId: h.backupId, executionMode: h.executionMode }));

export const AgentsView: React.FC<{
  ollamaModels: string[];
  depth: DepthMode;
  savedHarnesses?: SavedHarnessConfig[];
  onSaveHarnesses?: (next: SavedHarnessConfig[]) => void;
}> = ({ ollamaModels, depth, savedHarnesses, onSaveHarnesses }) => {
  const [activeHarnesses, setActiveHarnesses] = useState<ActiveHarness[]>(() => hydrateHarnesses(savedHarnesses));

  useEffect(() => {
    if (savedHarnesses && savedHarnesses.length > 0) {
      setActiveHarnesses(hydrateHarnesses(savedHarnesses));
    }
  }, [savedHarnesses]);
  const [preset, setPreset] = useState<RoutingPreset>('balanced');
  const [categoryFilter, setCategoryFilter] = useState<'All' | HarnessBlueprint['category']>('All');
  const [setupBlueprint, setSetupBlueprint] = useState<HarnessBlueprint | null>(null);
  const [pickPrimary, setPickPrimary] = useState('local-ollama');
  const [pickBackup, setPickBackup] = useState('claude-opus-5-6');
  const [pickMode, setPickMode] = useState<'cli-sub' | 'api-key' | 'local'>('cli-sub');
  const [toast, setToast] = useState<string | null>(null);

  const commitHarnesses = (updater: (prev: ActiveHarness[]) => ActiveHarness[]) => {
    setActiveHarnesses((prev) => {
      const next = updater(prev);
      onSaveHarnesses?.(toSaved(next));
      return next;
    });
  };

  const isForensic = depth === 'forensic';
  const activeIds = useMemo(() => new Set(activeHarnesses.map((h) => h.id)), [activeHarnesses]);
  const modelById = (id: string) => SELECTABLE_MODELS.find((m) => m.id === id) ?? SELECTABLE_MODELS[0];

  const updateActive = (id: string, patch: Partial<ActiveHarness>) => {
    commitHarnesses((prev) => prev.map((h) => (h.id === id ? { ...h, ...patch } : h)));
  };

  const removeActive = (id: string) => {
    commitHarnesses((prev) => prev.filter((h) => h.id !== id));
  };

  const openIntegrateModal = (bp: HarnessBlueprint) => {
    setSetupBlueprint(bp);
    setPickPrimary(bp.defaultPrimaryId);
    setPickBackup(bp.defaultBackupId);
    setPickMode(bp.defaultMode);
  };

  const applyPreset = (p: RoutingPreset) => {
    setPreset(p);
    commitHarnesses((prev) =>
      prev.map((h) => {
        if (p === 'local-only') {
          return { ...h, primaryId: 'local-ollama', backupId: 'local-ollama', executionMode: 'local' };
        }
        if (p === 'cost-saver') {
          return {
            ...h,
            primaryId: 'local-ollama',
            backupId: h.category === 'Research' ? 'gemini-4-neon' : 'claude-sonnet-5-6',
            executionMode: 'cli-sub',
          };
        }
        if (p === 'max-frontier') {
          return {
            ...h,
            primaryId: h.category === 'Research' ? 'gemini-4-carbon' : 'claude-opus-5-6',
            backupId: 'gpt-6.3-astra',
            executionMode: 'cli-sub',
          };
        }
        return { ...h, primaryId: h.defaultPrimaryId, backupId: h.defaultBackupId, executionMode: h.defaultMode };
      })
    );
    setToast(`Applied "${p}" routing preference across your active harnesses`);
  };

  const costSim = useMemo(() => {
    if (!activeHarnesses.length) return { cascade: 0, frontier: 0, savedPct: 0 };
    let cascade = 0;
    let frontier = 0;
    for (const h of activeHarnesses) {
      const p1 = MODEL_INPUT_USD[h.primaryId] ?? 1.0;
      const p2 = MODEL_INPUT_USD[h.backupId] ?? 4.0;
      cascade += 0.4 * (p1 + 0.22 * p2);
      frontier += 0.4 * Math.max(p1, p2, 4.0);
    }
    const c = cascade / activeHarnesses.length;
    const f = frontier / activeHarnesses.length;
    return {
      cascade: Number(c.toFixed(2)),
      frontier: Number(f.toFixed(2)),
      savedPct: f > 0 ? Math.max(0, Math.round((1 - c / f) * 100)) : 0,
    };
  }, [activeHarnesses]);

  const catalogItems = HARNESS_CATALOG.filter(
    (bp) => categoryFilter === 'All' || bp.category === categoryFilter
  );

  const [telemetry, setTelemetry] = useState<Awaited<ReturnType<typeof liveRyleClient.telemetrySummary>> | null>(null);

  useEffect(() => {
    void liveRyleClient.telemetrySummary(undefined, 30).then(setTelemetry).catch(() => {});
  }, []);

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        <div className="page-header">
          <div>
            <h1 className="page-title">Harnesses &amp; Routing</h1>
            <p className="page-subtitle">
              Combine ready-made harnesses into your system and pick which models they use. Each harness includes its own built-in Quality Check so you never have to configure code checks by hand.
            </p>
            {telemetry && telemetry.source === 'daemon' && (
              <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                {telemetry.totalRuns === 0 ? (
                  <span className="mono-tag">No measured runs yet ({telemetry.windowDays}d)</span>
                ) : (
                  <>
                    <span className="mono-tag pass">n={telemetry.totalRuns} ({telemetry.completedRuns} ok)</span>
                    <span className="mono-tag">
                      Escalations {telemetry.escalationNumerator}/{telemetry.escalationDenominator}
                      {telemetry.escalationDenominator > 0 ? ` (${Math.round(telemetry.escalationRate * 100)}%)` : ''}
                    </span>
                    {telemetry.medianLatencyMs !== null && (
                      <span className="mono-tag">Median {(telemetry.medianLatencyMs / 1000).toFixed(2)}s</span>
                    )}
                    <span className="mono-tag">
                      Spend ${telemetry.knownSpendUsd}
                      {telemetry.unknownCostCount > 0 ? ` (+${telemetry.unknownCostCount} unknown)` : ''}
                    </span>
                    {telemetry.lastRoute && (
                      <span className="mono-tag">
                        Last: {telemetry.lastRoute.modelId} ({telemetry.lastRoute.harnessId})
                      </span>
                    )}
                  </>
                )}
                {telemetry.advisoryTriggered && (
                  <span className="mono-tag warn">
                    <TermTip term="p316" compact>p316 advisory</TermTip>: &gt;{telemetry.stopRulePct}% escalation
                  </span>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="seg-group" title="One-click cost vs power posture">
              {(
                [
                  { id: 'cost-saver', label: 'Cost Saver' },
                  { id: 'balanced', label: 'Balanced' },
                  { id: 'max-frontier', label: 'Max Frontier' },
                  { id: 'local-only', label: '100% Local' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`seg-btn ${preset === opt.id ? 'active' : ''}`}
                  onClick={() => applyPreset(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="mono-tag pass" title="Illustrative routing-mix estimate assuming 22% escalation; real measured spend is tracked in Evals -> Dashboard">
              Model est. ${costSim.cascade.toFixed(2)} / 100 tasks (-{costSim.savedPct}%)
            </span>
          </div>
        </div>

        {toast && (
          <div className="hairline-panel" style={{ padding: '9px 14px', borderColor: 'var(--pass)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--pass)' }}>{toast}</span>
            <button type="button" className="text-link-btn" onClick={() => setToast(null)}>Dismiss</button>
          </div>
        )}

        {/* Section 1: Active Composable Harness Stack */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              Active in Your System ({activeHarnesses.length} working together)
            </span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              Ollama ({ollamaModels.length}) · CLIs: claude, agy, codex
            </span>
          </div>

          {activeHarnesses.length === 0 ? (
            <div className="hairline-panel" style={{ padding: 20, textAlign: 'center', color: 'var(--ink-muted)' }}>
              No harnesses active yet. Pick one from the Harness Catalog below to start.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {activeHarnesses.map((har) => {
                const pModel = modelById(har.primaryId);
                const bModel = modelById(har.backupId);
                const distinctFamily =
                  modelFamily(har.primaryId) !== modelFamily(har.backupId) ||
                  har.primaryId === 'local-ollama';

                return (
                  <div key={har.id} className="ladder-row-card">
                    <div className="ladder-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <BrandLogo brand={pModel.brand} size={20} />
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                              {har.name}
                            </span>
                            <span className="mono-tag" style={{ fontSize: 10 }}>{har.category}</span>
                          </div>
                          <div style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>{har.summary}</div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className="seg-group" title="How Ryle calls this harness">
                          {(
                            [
                              { id: 'cli-sub', label: 'CLI Sub' },
                              { id: 'api-key', label: 'API Key' },
                              { id: 'local', label: 'Local' },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              className={`seg-btn ${har.executionMode === m.id ? 'active' : ''}`}
                              onClick={() => updateActive(har.id, { executionMode: m.id })}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="text-link-btn"
                          onClick={() => removeActive(har.id)}
                          title="Remove from active system"
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    {/* Clean 3-Part Flow: Everyday Model -> Built-In Quality Check -> Backup Frontier Model */}
                    <div className="ladder-pipeline">
                      <div className="ladder-stage">
                        <div className="ladder-stage-kicker">
                          <span>1 · Everyday Model</span>
                          <span>{pModel.price}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <BrandLogo brand={pModel.brand} size={16} />
                          <select
                            className="select-field"
                            style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12.5 }}
                            value={har.primaryId}
                            onChange={(e) => updateActive(har.id, { primaryId: e.target.value })}
                          >
                            {SELECTABLE_MODELS.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.shortName} · {m.tier}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="ladder-connector">-&gt;</div>

                      <div className="ladder-stage gate">
                        <div className="ladder-stage-kicker">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <IconShield size={11} /> Built-In Quality Check
                          </span>
                          <span style={{ color: 'var(--pass)' }}>Auto</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-body)', lineHeight: 1.45 }}>
                          {har.qualityCheckPlain}
                        </div>
                        {isForensic && (
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                            {har.qualityCheckTechnical}
                          </div>
                        )}
                      </div>

                      <div className="ladder-connector">-&gt;</div>

                      <div className="ladder-stage">
                        <div className="ladder-stage-kicker">
                          <span>2 · Backup When Needed</span>
                          <span>{bModel.price}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <BrandLogo brand={bModel.brand} size={16} />
                          <select
                            className="select-field"
                            style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12.5 }}
                            value={har.backupId}
                            onChange={(e) => updateActive(har.id, { backupId: e.target.value })}
                          >
                            {SELECTABLE_MODELS.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.shortName} · {m.tier}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="ladder-foot">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Combines with:</span>
                        {har.pairsWith.map((pw) => (
                          <span key={pw} className="mono-tag" style={{ fontSize: 10.5 }}>{pw}</span>
                        ))}
                      </div>
                      <span className={`mono-tag ${distinctFamily ? 'pass' : 'warn'}`} style={{ fontSize: 10.5 }}>
                        {distinctFamily ? 'Independent backup family' : 'Same model family'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 2: Composable Harness Catalog (Marketplace-Style Picker) */}
        <div>
          <div className="section-heading" style={{ padding: 0, marginBottom: 10 }}>
            <span className="section-heading-left">Harness Catalog · Add &amp; Combine</span>
            <div className="seg-group">
              {(['All', 'Build', 'Research', 'Speed', 'Trust', 'Write'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`seg-btn ${categoryFilter === cat ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="two-col-grid">
            {catalogItems.map((bp) => {
              const isAdded = activeIds.has(bp.id);
              const defPrimary = modelById(bp.defaultPrimaryId);
              const defBackup = modelById(bp.defaultBackupId);

              return (
                <div
                  key={bp.id}
                  className="hairline-panel"
                  style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 11 }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <strong style={{ color: 'var(--ink-primary)', fontSize: 14.5, fontWeight: 500 }}>
                          {bp.name}
                        </strong>
                        <span className="mono-tag" style={{ fontSize: 10 }}>{bp.category}</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 3 }}>
                        {bp.summary}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '9px 11px',
                      borderRadius: 'var(--radius-control)',
                      background: 'var(--bg-recessed)',
                      border: '1px solid var(--border-hairline)',
                      fontSize: 12,
                      color: 'var(--ink-body)',
                      display: 'flex',
                      gap: 7,
                      alignItems: 'flex-start',
                    }}
                  >
                    <IconShield size={13} />
                    <span>{bp.qualityCheckPlain}</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 'auto', paddingTop: 8, borderTop: '1px solid var(--border-hairline)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      <BrandLogo brand={defPrimary.brand} size={13} />
                      <span>{defPrimary.shortName}</span>
                      <span>-&gt;</span>
                      <BrandLogo brand={defBackup.brand} size={13} />
                      <span>{defBackup.shortName}</span>
                    </span>

                    <button
                      type="button"
                      className={`mini-btn ${isAdded ? '' : 'primary'}`}
                      style={{ height: 27, padding: '0 11px', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                      disabled={isAdded}
                      onClick={() => openIntegrateModal(bp)}
                    >
                      {isAdded ? 'Active in System' : (
                        <>
                          <IconPlus size={11} /> Add Harness
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Simple 2-Question Floating Modal when Adding a Harness from the Catalog */}
      {setupBlueprint && (
        <div className="modal-backdrop" onClick={() => setSetupBlueprint(null)}>
          <div className="guide-sheet" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitHarnesses((prev) => [
                  ...prev,
                  {
                    ...setupBlueprint,
                    primaryId: pickPrimary,
                    backupId: pickBackup,
                    executionMode: pickMode,
                  },
                ]);
                setToast(`Added "${setupBlueprint.name}" to your system with automatic quality checks`);
                setSetupBlueprint(null);
              }}
            >
              <div className="guide-header">
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                    Add {setupBlueprint.name}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    Just pick which models to route. Its Quality Check is pre-configured automatically.
                  </div>
                </div>
                <button type="button" className="mini-btn" onClick={() => setSetupBlueprint(null)}>Esc</button>
              </div>

              <div className="guide-body">
                <div className="guide-callout">
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>
                    Built-In Quality Check (Included)
                  </strong>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                    {setupBlueprint.qualityCheckPlain}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Works seamlessly alongside: {setupBlueprint.pairsWith.join(', ')}.
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="guide-field">
                    <label>1. Everyday Model (Start here)</label>
                    <select className="select-field" style={{ height: 32 }} value={pickPrimary} onChange={(e) => setPickPrimary(e.target.value)}>
                      {SELECTABLE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.name} ({m.price})</option>
                      ))}
                    </select>
                  </div>

                  <div className="guide-field">
                    <label>2. Backup Frontier Model (Only if check fails)</label>
                    <select className="select-field" style={{ height: 32 }} value={pickBackup} onChange={(e) => setPickBackup(e.target.value)}>
                      {SELECTABLE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.name} ({m.price})</option>
                      ))}
                    </select>
                  </div>

                  <div className="guide-field">
                    <label>3. Connection Mode</label>
                    <div className="seg-group" style={{ width: '100%' }}>
                      {(
                        [
                          { id: 'cli-sub', label: 'CLI Sub' },
                          { id: 'api-key', label: 'API Key' },
                          { id: 'local', label: 'Local' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`seg-btn ${pickMode === m.id ? 'active' : ''}`}
                          style={{ flex: 1 }}
                          onClick={() => setPickMode(m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="guide-footer">
                <span className="mono-tag pass">Zero manual verifier setup</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setSetupBlueprint(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>
                    Add to My System
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
