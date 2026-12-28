import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TermTip } from '../components/EvalGuide';
import { ParetoFrontierChart, formatDurationMs } from '../components/ObsCharts';
import { BrandLogo, type BrandId } from '../components/icons/BrandLogos';
import { IconPlus, IconShield, IconSidebarLeft } from '../components/icons/UiIcons';
import {
  liveRyleClient,
  type CalibrateResult,
  type ClassifierStatus,
  type CliProbeInfo,
  type DryRunResult,
  type HarnessTelemetryResult,
  type HarnessTelemetryRow,
  type McpGrantInfo,
  type ObsRecommendation,
  type ParetoResult,
} from '../transport/liveClient';
import { MODEL_OPTIONS } from '../transport/mockClient';
import type {
  ClassifierEngine,
  DepthMode,
  HarnessBoundTool,
  HarnessCircuitBreaker,
  ModelReadiness,
  NavTab,
  RealmId,
  RealmSettings,
  SavedHarnessConfig,
} from '../transport/types';

export interface HarnessBlueprint {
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

export interface ActiveHarness extends HarnessBlueprint {
  primaryId: string;
  backupId: string;
  arbiterId?: string | null;
  executionMode: 'cli-sub' | 'api-key' | 'local';
  baseId?: string;
  triggers?: string[];
  intentLabel?: string;
  workspaceScope?: 'all' | string;
  mcpBoundTools?: HarnessBoundTool[];
  qualityCheckPreset?: string;
  circuitBreaker: HarnessCircuitBreaker;
  isCustom?: boolean;
}

type RoutingPreset = 'balanced' | 'cost-saver' | 'max-frontier' | 'local-only';
type AgentsSection = 'stack' | 'simulator' | 'catalog';

const SELECTABLE_MODELS = MODEL_OPTIONS.filter((m) => m.id !== 'auto');

const DEFAULT_CIRCUIT_BREAKER: HarnessCircuitBreaker = {
  maxRetries: 1,
  fallbackOnTimeout: false,
  strictCrossFamily: true,
  allowCloudFallback: false,
};

const QUALITY_CHECK_PRESETS: Array<{ id: string; label: string; plain: string; technical: string }> = [
  {
    id: 'tests-exit-0',
    label: 'Project Test Runner (exit 0)',
    plain: 'Auto-runs your project tests. Only upgrades to the backup model if a test fails.',
    technical: 'pytest / vitest exit-code verifier + p316 escalation guard',
  },
  {
    id: 'citation-exact-span',
    label: 'Exact-Span Citation Verifier',
    plain: 'Checks every quote word-for-word against your uploaded sources before replying.',
    technical: 'icm.py exact-span citation verifier + hybrid RAG',
  },
  {
    id: 'cross-family-rubric',
    label: 'Cross-Family Audit (p183)',
    plain: 'Never lets an AI grade its own work. Uses an independent model family for review.',
    technical: 'p183 cross-family rubric audit + self-preference bias guard',
  },
  {
    id: 'ring0-write-gate',
    label: 'Ring-0 Write & Secret Gate',
    plain: 'Scans for leaked secrets and holds every external send or write for your click.',
    technical: 'PreToolUse write-gate + hygiene.py + Keychain boundary',
  },
  {
    id: 'fast-lane-ttft',
    label: 'Fast-Lane Scope Boundary',
    plain: 'Stays on the instant model for quick lookups; upgrades only for multi-file edits.',
    technical: 'TTFT <600ms fast-lane gate + scope boundary detector',
  },
];

export function modelFamily(id: string): string {
  if (id.startsWith('claude')) return 'anthropic';
  if (id.startsWith('gemini')) return 'google';
  if (id.startsWith('gpt')) return 'openai';
  if (id.startsWith('intellect')) return 'prime';
  return 'local';
}

export const HARNESS_CATALOG: HarnessBlueprint[] = [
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
    qualityCheckPlain: 'Checks for AI cliches, verifies numbers against your docs, and keeps prose direct.',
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

const SECTION_ORIENTATION: Record<AgentsSection, { summary: string; nextHint: string }> = {
  stack: {
    summary: 'Configure your System-1 classifier, review Evals routing recommendations, and tune active harnesses with live readiness checks.',
    nextHint: 'API Key dispatch is marked unavailable until wired; use Local or signed-in CLI Sub modes for live runs.',
  },
  simulator: {
    summary: 'Dry-run any prompt at $0.00 to inspect Ring-0 hygiene, rules vs classifier decisions, model readiness, and the cost-quality Pareto frontier.',
    nextHint: 'Dry-run prompts stay local and are never logged or sent to models. Save tricky prompts straight to your Evals dataset.',
  },
  catalog: {
    summary: 'Add built-in harnesses, duplicate and customize them, or create custom harnesses with literal triggers and MCP tool allowlists.',
    nextHint: 'Custom harnesses preserve all bound MCP tools and circuit breaker settings across saves.',
  },
};

const toActive = (bp: HarnessBlueprint): ActiveHarness => ({
  ...bp,
  primaryId: bp.defaultPrimaryId,
  backupId: bp.defaultBackupId,
  arbiterId: null,
  executionMode: bp.defaultMode,
  workspaceScope: 'all',
  circuitBreaker: { ...DEFAULT_CIRCUIT_BREAKER },
});

/**
 * Preserves unknown custom harness IDs and all extended H1 fields (triggers,
 * arbiterId, workspaceScope, boundTools, circuitBreaker) so opening or saving
 * the view never erases custom configurations.
 */
export function hydrateHarnesses(saved?: SavedHarnessConfig[]): ActiveHarness[] {
  if (!saved || saved.length === 0) {
    return [toActive(HARNESS_CATALOG[0]), toActive(HARNESS_CATALOG[1]), toActive(HARNESS_CATALOG[2])];
  }
  const byId = new Map(HARNESS_CATALOG.map((bp) => [bp.id, bp]));
  const restored: ActiveHarness[] = [];
  for (const cfg of saved) {
    if (!cfg || !cfg.id) continue;
    const bp = byId.get(cfg.id) ?? (cfg.baseId ? byId.get(cfg.baseId) : undefined);
    const presetMeta = QUALITY_CHECK_PRESETS.find((p) => p.id === cfg.qualityCheckPreset);
    const mergedBreaker: HarnessCircuitBreaker = {
      maxRetries: cfg.circuitBreaker?.maxRetries ?? DEFAULT_CIRCUIT_BREAKER.maxRetries,
      fallbackOnTimeout: cfg.circuitBreaker?.fallbackOnTimeout ?? DEFAULT_CIRCUIT_BREAKER.fallbackOnTimeout,
      strictCrossFamily: cfg.circuitBreaker?.strictCrossFamily ?? DEFAULT_CIRCUIT_BREAKER.strictCrossFamily,
      allowCloudFallback: cfg.circuitBreaker?.allowCloudFallback ?? DEFAULT_CIRCUIT_BREAKER.allowCloudFallback,
    };
    if (bp && !cfg.id.startsWith('har-custom-')) {
      restored.push({
        ...bp,
        id: cfg.id,
        name: cfg.name || bp.name,
        category: cfg.category || bp.category,
        summary: cfg.summary || bp.summary,
        qualityCheckPlain: presetMeta?.plain ?? bp.qualityCheckPlain,
        qualityCheckTechnical: presetMeta?.technical ?? bp.qualityCheckTechnical,
        primaryId: cfg.primaryId,
        backupId: cfg.backupId,
        arbiterId: cfg.arbiterId ?? null,
        executionMode: cfg.executionMode,
        baseId: cfg.baseId,
        triggers: cfg.triggers,
        intentLabel: cfg.intentLabel,
        workspaceScope: cfg.workspaceScope ?? 'all',
        mcpBoundTools: cfg.boundTools,
        qualityCheckPreset: cfg.qualityCheckPreset,
        circuitBreaker: mergedBreaker,
        isCustom: false,
      });
    } else {
      restored.push({
        id: cfg.id,
        name: cfg.name || bp?.name || cfg.id,
        category: cfg.category || bp?.category || 'Build',
        summary: cfg.summary || bp?.summary || 'Custom harness configured with literal trigger keywords and deterministic checks.',
        qualityCheckPlain: presetMeta?.plain ?? bp?.qualityCheckPlain ?? QUALITY_CHECK_PRESETS[0].plain,
        qualityCheckTechnical: presetMeta?.technical ?? bp?.qualityCheckTechnical ?? QUALITY_CHECK_PRESETS[0].technical,
        pairsWith: bp?.pairsWith ?? ['Second-Opinion Reviewer'],
        defaultPrimaryId: cfg.primaryId,
        defaultBackupId: cfg.backupId,
        defaultMode: cfg.executionMode,
        boundTools: bp?.boundTools ?? ['mcp'],
        primaryId: cfg.primaryId,
        backupId: cfg.backupId,
        arbiterId: cfg.arbiterId ?? null,
        executionMode: cfg.executionMode,
        baseId: cfg.baseId,
        triggers: cfg.triggers,
        intentLabel: cfg.intentLabel,
        workspaceScope: cfg.workspaceScope ?? 'all',
        mcpBoundTools: cfg.boundTools,
        qualityCheckPreset: cfg.qualityCheckPreset,
        circuitBreaker: mergedBreaker,
        isCustom: true,
      });
    }
  }
  return restored.length > 0 ? restored : [toActive(HARNESS_CATALOG[0]), toActive(HARNESS_CATALOG[1]), toActive(HARNESS_CATALOG[2])];
}

export function toSaved(items: ActiveHarness[]): SavedHarnessConfig[] {
  return items.map((h) => {
    const out: SavedHarnessConfig = {
      id: h.id,
      primaryId: h.primaryId,
      backupId: h.backupId,
      executionMode: h.executionMode,
    };
    if (h.isCustom || h.name) out.name = h.name;
    if (h.isCustom || h.category) out.category = h.category;
    if (h.isCustom && h.summary) out.summary = h.summary;
    if (h.baseId) out.baseId = h.baseId;
    if (h.triggers && h.triggers.length > 0) out.triggers = h.triggers;
    if (h.intentLabel) out.intentLabel = h.intentLabel;
    if (h.arbiterId) out.arbiterId = h.arbiterId;
    if (h.workspaceScope && h.workspaceScope !== 'all') out.workspaceScope = h.workspaceScope;
    if (h.mcpBoundTools !== undefined) out.boundTools = h.mcpBoundTools;
    if (h.qualityCheckPreset) out.qualityCheckPreset = h.qualityCheckPreset;
    if (h.circuitBreaker) out.circuitBreaker = { ...h.circuitBreaker };
    return out;
  });
}

function resolveModelReadiness(
  modelId: string,
  executionMode: 'cli-sub' | 'api-key' | 'local',
  ollamaModels: string[],
  cliProbes: Record<string, CliProbeInfo> | null,
  settings: RealmSettings | null
): { state: ModelReadiness; label: string; dotClass: 'ready' | 'warn' | 'blocked' | 'muted' } {
  if (modelId === 'local-ollama' || executionMode === 'local') {
    if (ollamaModels.length > 0) {
      return { state: 'ready', label: 'Ready (Ollama)', dotClass: 'ready' };
    }
    return { state: 'not_installed', label: 'Ollama not detected', dotClass: 'warn' };
  }
  if (executionMode === 'api-key') {
    return { state: 'unknown', label: 'API Key unavailable', dotClass: 'muted' };
  }
  if (settings && settings.dailySpendCapUsd === 0) {
    return { state: 'blocked_by_spend_cap', label: 'Blocked by $0 cap', dotClass: 'blocked' };
  }
  if (settings && !settings.executeLiveCli) {
    return { state: 'live_cli_disabled', label: 'Live CLI off', dotClass: 'warn' };
  }
  const fam = modelFamily(modelId);
  const cliKey = fam === 'anthropic' ? 'claude' : fam === 'openai' ? 'codex' : fam === 'google' ? 'agy' : null;
  if (cliKey && cliProbes && cliProbes[cliKey]) {
    const probe = cliProbes[cliKey];
    if (!probe.installed) return { state: 'not_installed', label: `Install ${cliKey} CLI`, dotClass: 'warn' };
    if (probe.authStatus === 'signed_out') return { state: 'needs_sign_in', label: `Needs Sign-In (${cliKey})`, dotClass: 'blocked' };
    if (probe.authStatus === 'signed_in' || probe.authStatus === 'not_required') {
      return { state: 'ready', label: `Ready (${cliKey} CLI)`, dotClass: 'ready' };
    }
  }
  return { state: 'unknown', label: 'Readiness unverified', dotClass: 'muted' };
}

function formatPct(frac: number | null | undefined): string {
  if (frac === null || frac === undefined || !Number.isFinite(frac)) return 'n/a';
  return `${Math.round(frac * 100)}%`;
}

function parseTriggersInput(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim().slice(0, 40))
    .filter((s) => s.length > 0)
    .slice(0, 20);
}

export interface AgentsViewProps {
  ollamaModels: string[];
  depth: DepthMode;
  savedHarnesses?: SavedHarnessConfig[];
  onSaveHarnesses?: (next: SavedHarnessConfig[]) => void;
  realm?: RealmId;
  workspaceId?: string;
  workspaceName?: string;
  onNavigateTab?: (tab: NavTab) => void;
}

export const AgentsView: React.FC<AgentsViewProps> = ({
  ollamaModels,
  depth,
  savedHarnesses,
  onSaveHarnesses,
  realm = 'personal',
  workspaceId = 'ws-acme',
  workspaceName = 'Active Workspace',
  onNavigateTab,
}) => {
  const [section, setSection] = useState<AgentsSection>('stack');
  const [navOpen, setNavOpen] = useState(true);
  const [windowDays, setWindowDays] = useState<7 | 30 | 90>(30);
  const [guideOpen, setGuideOpen] = useState(false);
  const [explainMode, setExplainMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ryle.agents.explainMode') !== 'off';
    } catch {
      return true;
    }
  });

  const [activeHarnesses, setActiveHarnesses] = useState<ActiveHarness[]>(() => hydrateHarnesses(savedHarnesses));
  useEffect(() => {
    if (savedHarnesses && savedHarnesses.length > 0) {
      setActiveHarnesses(hydrateHarnesses(savedHarnesses));
    }
  }, [savedHarnesses]);

  const [preset, setPreset] = useState<RoutingPreset>('balanced');
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  // Live daemon data (fetched on open and after explicit changes, never polled on render)
  const [classifierStatus, setClassifierStatus] = useState<ClassifierStatus | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [lastCalibrate, setLastCalibrate] = useState<CalibrateResult | null>(null);
  const [sliderConfidence, setSliderConfidence] = useState<number>(0.7);
  const [harnessTelemetry, setHarnessTelemetry] = useState<HarnessTelemetryResult | null>(null);
  const [paretoData, setParetoData] = useState<ParetoResult | null>(null);
  const [paretoGroupBy, setParetoGroupBy] = useState<'model' | 'harness'>('model');
  const [recommendations, setRecommendations] = useState<ObsRecommendation[]>([]);
  const [applyingRecId, setApplyingRecId] = useState<string | null>(null);
  const [settings, setSettings] = useState<RealmSettings | null>(null);
  const [cliProbes, setCliProbes] = useState<Record<string, CliProbeInfo> | null>(null);
  const [mcpGrants, setMcpGrants] = useState<McpGrantInfo[]>([]);
  const [provingHarnessId, setProvingHarnessId] = useState<string | null>(null);

  // Route Dry-Run Simulator state (debounced 300ms with stale-response guard)
  const [dryRunPrompt, setDryRunPrompt] = useState('');
  const [dryRunBusy, setDryRunBusy] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null);
  const dryRunSeqRef = useRef(0);
  const [saveDatasetOpen, setSaveDatasetOpen] = useState(false);
  const [saveVerifierType, setSaveVerifierType] = useState<'contains' | 'not_contains' | 'regex' | 'json_keys'>('contains');
  const [saveVerifierVal, setSaveVerifierVal] = useState('');
  const [savingCase, setSavingCase] = useState(false);

  // Catalog & Custom Builder state
  const [categoryFilter, setCategoryFilter] = useState<'All' | HarnessBlueprint['category']>('All');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderBaseId, setBuilderBaseId] = useState<string | undefined>(undefined);
  const [builderName, setBuilderName] = useState('');
  const [builderCategory, setBuilderCategory] = useState<HarnessBlueprint['category']>('Build');
  const [builderSummary, setBuilderSummary] = useState('');
  const [builderTriggers, setBuilderTriggers] = useState('');
  const [builderPrimary, setBuilderPrimary] = useState('local-ollama');
  const [builderBackup, setBuilderBackup] = useState('claude-opus-5-6');
  const [builderArbiter, setBuilderArbiter] = useState('');
  const [builderMode, setBuilderMode] = useState<'cli-sub' | 'api-key' | 'local'>('cli-sub');
  const [builderScope, setBuilderScope] = useState<'all' | string>('all');
  const [builderCheckPreset, setBuilderCheckPreset] = useState(QUALITY_CHECK_PRESETS[0].id);
  const [builderBoundTools, setBuilderBoundTools] = useState<HarnessBoundTool[]>([]);
  const [builderRestrictTools, setBuilderRestrictTools] = useState(false);
  const [builderBreaker, setBuilderBreaker] = useState<HarnessCircuitBreaker>({ ...DEFAULT_CIRCUIT_BREAKER });

  const toggleExplainMode = () => {
    setExplainMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ryle.agents.explainMode', next ? 'on' : 'off');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const refreshData = useCallback(async () => {
    const [cls, hTel, par, recs, st, probes, grants] = await Promise.all([
      liveRyleClient.classifierStatus(workspaceId),
      liveRyleClient.routingHarnessTelemetry({ workspaceId, windowDays }),
      liveRyleClient.routingParetoMap({ workspaceId, windowDays, groupBy: paretoGroupBy }),
      liveRyleClient.obsRecommendations({ workspaceId, windowDays }).catch(() => ({ ok: false, recommendations: [] as ObsRecommendation[] })),
      liveRyleClient.getSettings().catch(() => null),
      liveRyleClient.probeClis().catch(() => null),
      liveRyleClient.listMcpGrants(workspaceId).catch(() => ({ ok: false, grants: [] as McpGrantInfo[] })),
    ]);
    setClassifierStatus(cls);
    setSliderConfidence(cls.minConfidence);
    setHarnessTelemetry(hTel);
    setParetoData(par);
    setRecommendations((recs.recommendations ?? []).filter((r) => r.category === 'routing'));
    if (st?.settings) setSettings(st.settings);
    if (probes) setCliProbes(probes);
    setMcpGrants(grants.grants ?? []);
  }, [workspaceId, windowDays, paretoGroupBy]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Debounced dry-run with stale-response guard
  const executeDryRun = useCallback(
    async (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) {
        setDryRunResult(null);
        setDryRunBusy(false);
        return;
      }
      const seq = ++dryRunSeqRef.current;
      setDryRunBusy(true);
      const res = await liveRyleClient.routingDryRun({
        workspaceId,
        prompt: trimmed,
        modelMode: 'auto',
      });
      if (seq !== dryRunSeqRef.current) return;
      setDryRunResult(res);
      setDryRunBusy(false);
    },
    [workspaceId]
  );

  useEffect(() => {
    if (!dryRunPrompt.trim()) {
      setDryRunResult(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void executeDryRun(dryRunPrompt);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [dryRunPrompt, executeDryRun]);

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

  const telemetryByHarness = useMemo(() => {
    const map = new Map<string, HarnessTelemetryRow>();
    for (const row of harnessTelemetry?.harnesses ?? []) {
      map.set(row.harnessId, row);
    }
    return map;
  }, [harnessTelemetry]);

  const updateActive = (id: string, patch: Partial<ActiveHarness>) => {
    commitHarnesses((prev) => prev.map((h) => (h.id === id ? { ...h, ...patch } : h)));
  };

  const removeActive = (id: string) => {
    commitHarnesses((prev) => prev.filter((h) => h.id !== id));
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
    setToast({ text: `Applied "${p}" routing preference across active harnesses.` });
  };

  const handleEngineSelect = async (engineId: ClassifierEngine) => {
    const res = await liveRyleClient.saveSettings({ classifierEngine: engineId });
    if (res.ok) {
      setSettings(res.settings);
      setToast({ text: `System-1 classifier engine set to ${engineId} (shadow mode).` });
      await refreshData();
    } else {
      setToast({ text: 'Start ./ryle daemon to persist classifier engine changes.', isError: true });
    }
  };

  const handleRecalibrate = async () => {
    setCalibrating(true);
    const res = await liveRyleClient.classifierCalibrate({
      workspaceId,
      windowDays,
      lambdaUsdPerMs: '0',
      latencyBudgetMs: 15000,
    });
    setLastCalibrate(res);
    setCalibrating(false);
    if (res.promoted) {
      setToast({ text: `Calibrated & promoted head ${res.candidateId ?? ''} (audit n=${res.counts.auditN}).` });
    } else {
      setToast({
        text: `Calibration stayed in shadow mode (${res.status}: ${res.reason ?? (res.failedGates.join(', ') || 'insufficient paired data')}).`,
        isError: res.status === 'failed' || res.status === 'blocked',
      });
    }
    await refreshData();
  };

  const handleApplyRecommendation = async (rec: ObsRecommendation) => {
    setApplyingRecId(rec.id);
    const res = await liveRyleClient.obsApplyRecommendation({
      workspaceId,
      recommendationId: rec.id,
      settingsPatch: rec.settingsPatch,
      harnessPatch: rec.harnessPatch,
    });
    setApplyingRecId(null);
    if (res.ok) {
      setToast({ text: `Applied recommendation: ${rec.title}` });
      await refreshData();
    } else {
      setToast({ text: 'Could not apply recommendation while daemon is offline.', isError: true });
    }
  };

  const handleProveOnDataset = async (har: ActiveHarness) => {
    setProvingHarnessId(har.id);
    const casesRes = await liveRyleClient.listPairedEvalCases(workspaceId);
    if (!casesRes.cases || casesRes.cases.length === 0) {
      setProvingHarnessId(null);
      setToast({
        text: 'No dataset cases in this workspace yet. Open Evals -> Datasets to seed 5 starter cases or save a dry-run prompt.',
        isError: true,
      });
      if (onNavigateTab) onNavigateTab('evals');
      return;
    }
    const report = await liveRyleClient.runEvalShootout({
      workspaceId,
      baselineModel: har.primaryId,
      candidateModel: har.backupId,
    });
    setProvingHarnessId(null);
    if (report.ok) {
      setToast({
        text: `Shootout finished for ${har.name}: ${har.primaryId} ${Math.round((report.baselinePassRate ?? 0) * 100)}% vs ${har.backupId} ${Math.round((report.candidatePassRate ?? 0) * 100)}% (n=${report.caseCount ?? 0}).`,
      });
      await refreshData();
    } else {
      setToast({ text: report.note || 'Shootout could not run (check daemon & model readiness).', isError: true });
    }
  };

  const handleSaveDryRunToDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dryRunPrompt.trim() || !saveVerifierVal.trim()) return;
    setSavingCase(true);
    const value =
      saveVerifierType === 'json_keys'
        ? saveVerifierVal.split(',').map((s) => s.trim()).filter(Boolean)
        : saveVerifierVal.trim();
    const res = await liveRyleClient.savePairedEvalCase({
      workspaceId,
      prompt: dryRunPrompt.trim(),
      verifierType: saveVerifierType,
      verifierValue: value,
    });
    setSavingCase(false);
    if (res.ok) {
      setSaveDatasetOpen(false);
      setSaveVerifierVal('');
      setToast({ text: `Saved prompt to Evals dataset (${res.caseCount} total cases).` });
    } else {
      setToast({ text: 'Start ./ryle daemon to save cases to your Evals dataset.', isError: true });
    }
  };

  const openBuilder = (base?: HarnessBlueprint | ActiveHarness) => {
    if (base) {
      const isAct = 'primaryId' in base;
      setBuilderBaseId(base.id);
      setBuilderName(`${base.name} (Custom)`);
      setBuilderCategory(base.category);
      setBuilderSummary(base.summary);
      setBuilderTriggers(isAct && base.triggers ? base.triggers.join(', ') : '');
      setBuilderPrimary(isAct ? base.primaryId : base.defaultPrimaryId);
      setBuilderBackup(isAct ? base.backupId : base.defaultBackupId);
      setBuilderArbiter(isAct && base.arbiterId ? base.arbiterId : '');
      setBuilderMode(isAct ? base.executionMode : base.defaultMode);
      setBuilderScope(isAct && base.workspaceScope ? base.workspaceScope : 'all');
      setBuilderCheckPreset((isAct && base.qualityCheckPreset) || QUALITY_CHECK_PRESETS[0].id);
      setBuilderBoundTools(isAct && base.mcpBoundTools ? base.mcpBoundTools : []);
      setBuilderRestrictTools(isAct && base.mcpBoundTools !== undefined);
      setBuilderBreaker(isAct ? { ...base.circuitBreaker } : { ...DEFAULT_CIRCUIT_BREAKER });
    } else {
      setBuilderBaseId(undefined);
      setBuilderName('');
      setBuilderCategory('Build');
      setBuilderSummary('');
      setBuilderTriggers('');
      setBuilderPrimary('local-ollama');
      setBuilderBackup('claude-opus-5-6');
      setBuilderArbiter('');
      setBuilderMode('cli-sub');
      setBuilderScope('all');
      setBuilderCheckPreset(QUALITY_CHECK_PRESETS[0].id);
      setBuilderBoundTools([]);
      setBuilderRestrictTools(false);
      setBuilderBreaker({ ...DEFAULT_CIRCUIT_BREAKER });
    }
    setBuilderOpen(true);
  };

  const availableMcpTools = useMemo(() => {
    const pairs: HarnessBoundTool[] = [];
    for (const g of mcpGrants) {
      for (const t of g.allowedTools ?? []) {
        pairs.push({ serverName: g.name, toolName: t });
      }
    }
    return pairs;
  }, [mcpGrants]);

  const toggleBuilderTool = (pair: HarnessBoundTool) => {
    setBuilderBoundTools((prev) => {
      const exists = prev.some((p) => p.serverName === pair.serverName && p.toolName === pair.toolName);
      if (exists) return prev.filter((p) => !(p.serverName === pair.serverName && p.toolName === pair.toolName));
      return [...prev, pair];
    });
  };

  const handleSaveCustomHarness = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = builderName.trim();
    if (!cleanName) return;
    if (
      builderBreaker.strictCrossFamily &&
      builderPrimary !== 'local-ollama' &&
      modelFamily(builderPrimary) === modelFamily(builderBackup)
    ) {
      setToast({
        text: 'Strict cross-family is enabled: pick a backup model from a different provider family than Rung 1.',
        isError: true,
      });
      return;
    }
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
    const id = `har-custom-${slug || 'unit'}-${Date.now().toString(36).slice(-4)}`;
    const presetMeta = QUALITY_CHECK_PRESETS.find((p) => p.id === builderCheckPreset) ?? QUALITY_CHECK_PRESETS[0];
    const triggers = parseTriggersInput(builderTriggers);

    const newHar: ActiveHarness = {
      id,
      name: cleanName,
      category: builderCategory,
      summary: builderSummary.trim() || 'Custom harness with scoped triggers, verifier preset, and circuit breaker.',
      qualityCheckPlain: presetMeta.plain,
      qualityCheckTechnical: presetMeta.technical,
      pairsWith: ['Second-Opinion Reviewer'],
      defaultPrimaryId: builderPrimary,
      defaultBackupId: builderBackup,
      defaultMode: builderMode,
      boundTools: ['mcp'],
      primaryId: builderPrimary,
      backupId: builderBackup,
      arbiterId: builderArbiter || null,
      executionMode: builderMode,
      baseId: builderBaseId,
      triggers,
      workspaceScope: builderScope,
      mcpBoundTools: builderRestrictTools ? builderBoundTools : undefined,
      qualityCheckPreset: builderCheckPreset,
      circuitBreaker: { ...builderBreaker },
      isCustom: true,
    };

    commitHarnesses((prev) => [...prev, newHar]);
    setBuilderOpen(false);
    setSection('stack');
    setToast({ text: `Created custom harness "${cleanName}" and added it to Active Stack.` });
  };

  const catalogItems = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return HARNESS_CATALOG.filter((bp) => {
      if (categoryFilter !== 'All' && bp.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        bp.name.toLowerCase().includes(q) ||
        bp.summary.toLowerCase().includes(q) ||
        bp.category.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, catalogSearch]);

  const isShadowMode = (classifierStatus?.mode ?? 'shadow') === 'shadow';
  const sampleCount = classifierStatus?.sampleCount ?? 0;
  const requiredSampleCount = classifierStatus?.requiredSampleCount ?? 250;

  return (
    <div className="evals-shell">
      {/* Left Collapsible Sub-Sidebar (Symmetric with EvalsView.tsx) */}
      <aside className={`evals-subnav ${navOpen ? '' : 'collapsed'}`} aria-label="Harnesses and Routing navigation">
        <div>
          <div className="evals-nav-group-label">Harnesses &amp; Routing</div>
          <div className="evals-nav-list">
            <button
              type="button"
              className={`evals-nav-btn ${section === 'stack' ? 'active' : ''}`}
              onClick={() => setSection('stack')}
            >
              <span>Active Stack</span>
              <span className="evals-nav-count">{activeHarnesses.length}</span>
            </button>
            <button
              type="button"
              className={`evals-nav-btn ${section === 'simulator' ? 'active' : ''}`}
              onClick={() => setSection('simulator')}
            >
              <span>Route Simulator</span>
              <span className="evals-nav-count">Dry-Run</span>
            </button>
            <button
              type="button"
              className={`evals-nav-btn ${section === 'catalog' ? 'active' : ''}`}
              onClick={() => setSection('catalog')}
            >
              <span>Catalog &amp; Builder</span>
              <span className="evals-nav-count">{HARNESS_CATALOG.length}</span>
            </button>
          </div>
        </div>

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 6px 2px', borderTop: '1px solid var(--border-hairline)' }}>
          <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
            Scope: {realm} / {workspaceName}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
            Task: {classifierStatus?.taskId ?? 'local_pass_v1'}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
            Ollama: {ollamaModels.length} local model{ollamaModels.length === 1 ? '' : 's'}
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="evals-main">
        {/* Full-Width Topbar */}
        <header className="evals-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="mini-btn"
              style={{ width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
              onClick={() => setNavOpen((v) => !v)}
              aria-label="Toggle routing sidebar"
            >
              <IconSidebarLeft size={14} />
            </button>
            <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink-primary)', whiteSpace: 'nowrap' }}>
              {section === 'stack'
                ? 'Active Stack'
                : section === 'simulator'
                  ? 'Route Simulator & Economics'
                  : 'Harness Catalog & Builder'}
            </span>
            <span className="mono-tag" style={{ fontSize: 10.5 }}>
              {isShadowMode ? 'Classifier: Shadow (Preview only)' : 'Classifier: Active'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="seg-group" aria-label="Telemetry window">
              {([7, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`seg-btn ${windowDays === d ? 'active' : ''}`}
                  onClick={() => setWindowDays(d)}
                >
                  {d}d
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`mini-btn ${explainMode ? 'primary' : ''}`}
              style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
              onClick={toggleExplainMode}
            >
              Explain: {explainMode ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              className="mini-btn"
              style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
              onClick={() => setGuideOpen(true)}
            >
              ? How Routing Works
            </button>
          </div>
        </header>

        {/* Plain-English Orientation Strip */}
        {explainMode && (
          <div className="evals-orient-bar">
            <span>{SECTION_ORIENTATION[section].summary}</span>
            <span style={{ color: 'var(--ink-muted)', fontSize: 11.5 }}>{SECTION_ORIENTATION[section].nextHint}</span>
          </div>
        )}

        <div className="evals-scroll">
          {toast && (
            <div
              className="hairline-panel"
              style={{
                padding: '9px 14px',
                borderColor: toast.isError ? 'var(--warn)' : 'var(--pass)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: toast.isError ? 'var(--warn)' : 'var(--pass)' }}>
                {toast.text}
              </span>
              <button type="button" className="text-link-btn" onClick={() => setToast(null)}>
                Dismiss
              </button>
            </div>
          )}

          {/* ==============================================================
              VIEW 1: ACTIVE STACK
              ============================================================== */}
          {section === 'stack' && (
            <>
              {/* System-1 Classifier Control Card */}
              <div className="obs-card">
                <div className="obs-card-head" style={{ flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="obs-card-title">
                      <TermTip term="system1_classifier">System-1 Classifier</TermTip>
                    </span>
                    <span className={`mono-tag ${classifierStatus?.status === 'ready' ? 'pass' : 'warn'}`} style={{ fontSize: 10.5 }}>
                      {isShadowMode ? 'Preview only (Shadow)' : classifierStatus?.status ?? 'unavailable'}
                    </span>
                    <span className="mono-tag" style={{ fontSize: 10.5 }}>
                      Samples: {sampleCount} / {requiredSampleCount} paired groups
                    </span>
                    {classifierStatus?.keyBackend === 'ephemeral' && (
                      <span className="mono-tag warn" style={{ fontSize: 10.5 }} title="Persistent activation requires macOS Keychain signing">
                        Key: ephemeral (promotion locked)
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="mini-btn"
                      style={{ height: 27, padding: '0 11px' }}
                      disabled={calibrating}
                      onClick={() => void handleRecalibrate()}
                    >
                      {calibrating ? 'Calibrating...' : 'Recalibrate from Evals'}
                    </button>
                  </div>
                </div>

                <div className="obs-grid-2">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Classifier Engine</div>
                    <div className="seg-group" style={{ flexWrap: 'wrap' }}>
                      {(
                        [
                          { id: 'off', label: 'Rules Only' },
                          { id: 'embed-prototype', label: 'Local nomic-embed-text' },
                          { id: 'qwen-single-token', label: 'Local Tiny Qwen' },
                          { id: 'jev-cloud', label: 'Jev Cloud' },
                        ] as const
                      ).map((eng) => {
                        const info = classifierStatus?.engines.find((e) => e.id === eng.id);
                        const disabled = eng.id !== 'off' && info ? !info.available : false;
                        return (
                          <button
                            key={eng.id}
                            type="button"
                            className={`seg-btn ${(classifierStatus?.engine ?? 'off') === eng.id ? 'active' : ''}`}
                            disabled={disabled}
                            title={disabled ? info?.reason ?? 'Engine unavailable' : eng.label}
                            onClick={() => void handleEngineSelect(eng.id)}
                          >
                            {eng.label}
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                      <label htmlFor="cls-conf-slider" style={{ fontSize: 11.5, color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>
                        Confidence Threshold: <strong style={{ color: 'var(--ink-primary)', fontFamily: 'var(--font-mono)' }}>{sliderConfidence.toFixed(2)}</strong>
                      </label>
                      <input
                        id="cls-conf-slider"
                        type="range"
                        min={0.5}
                        max={0.95}
                        step={0.05}
                        value={sliderConfidence}
                        disabled={isShadowMode}
                        onChange={(e) => setSliderConfidence(Number(e.target.value))}
                        onMouseUp={() => {
                          if (!isShadowMode) void liveRyleClient.saveSettings({ classifierMinConfidence: sliderConfidence });
                        }}
                        style={{ flex: 1 }}
                      />
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {isShadowMode
                        ? 'Shadow mode: the slider does not change live routes yet. Build paired eval cases to unlock calibrated active routing.'
                        : 'Predictions below this threshold abstain and fall back to deterministic rules.'}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'center' }}>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      <TermTip term="brier_ece">Calibration &amp; Audit Status</TermTip>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                      <span className="mono-tag">
                        Audit n={classifierStatus?.counts.auditN ?? 0}
                      </span>
                      <span className="mono-tag">
                        Brier: {classifierStatus?.valBrier !== null && classifierStatus?.valBrier !== undefined ? classifierStatus.valBrier.toFixed(3) : 'uncalibrated'}
                      </span>
                      <span className="mono-tag">
                        ECE: {classifierStatus?.valEce !== null && classifierStatus?.valEce !== undefined ? classifierStatus.valEce.toFixed(3) : 'uncalibrated'}
                      </span>
                      <span className="mono-tag">
                        Acc: {formatPct(classifierStatus?.valAccuracy)}
                      </span>
                    </div>
                    {sampleCount < requiredSampleCount && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                        Collected {sampleCount} of ~{requiredSampleCount} paired groups needed for locked-audit promotion. Run paired shootouts in Evals to accumulate verified cases.
                      </div>
                    )}
                    {lastCalibrate && !lastCalibrate.promoted && lastCalibrate.failedGates.length > 0 && (
                      <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--warn)' }}>
                        Gates held: {lastCalibrate.failedGates.join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Active Evals Policy Loop Routing Recommendations */}
              {recommendations.length > 0 && (
                <div className="obs-policy-strip">
                  {recommendations.map((rec) => (
                    <div key={rec.id} className={`obs-policy-row ${rec.severity === 'warn' ? 'warn' : ''}`}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className={`mono-tag ${rec.severity === 'warn' ? 'warn' : 'pass'}`} style={{ fontSize: 10 }}>
                            Policy Loop
                          </span>
                          <strong style={{ fontSize: 12.5, color: 'var(--ink-primary)', fontWeight: 500 }}>{rec.title}</strong>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>{rec.evidence}</div>
                      </div>
                      <button
                        type="button"
                        className="mini-btn primary"
                        style={{ height: 27, padding: '0 11px', flexShrink: 0 }}
                        disabled={applyingRecId === rec.id}
                        onClick={() => void handleApplyRecommendation(rec)}
                      >
                        {applyingRecId === rec.id ? 'Applying...' : rec.actionLabel}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Posture Bar + Honest Measured Summary */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>
                    <TermTip term="harness">Active Harnesses</TermTip> ({activeHarnesses.length})
                  </span>
                  {harnessTelemetry && harnessTelemetry.totalRuns > 0 ? (
                    <span className="mono-tag" style={{ fontSize: 10.5 }}>
                      Measured ({windowDays}d): n={harnessTelemetry.totalRuns} runs
                    </span>
                  ) : (
                    <span className="mono-tag" style={{ fontSize: 10.5 }}>
                      No measured runs yet ({windowDays}d)
                    </span>
                  )}
                </div>

                <div className="seg-group" title="One-click routing posture">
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
              </div>

              {/* Active Harness Cards */}
              {activeHarnesses.length === 0 ? (
                <div className="obs-card" style={{ alignItems: 'center', textAlign: 'center', padding: 24 }}>
                  <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                    No harnesses active yet. Add a built-in blueprint or create a custom harness to start routing.
                  </div>
                  <button type="button" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} onClick={() => setSection('catalog')}>
                    Open Harness Catalog
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {activeHarnesses.map((har) => {
                    const pModel = modelById(har.primaryId);
                    const bModel = modelById(har.backupId);
                    const pReady = resolveModelReadiness(har.primaryId, har.executionMode, ollamaModels, cliProbes, settings);
                    const bReady = resolveModelReadiness(har.backupId, har.executionMode, ollamaModels, cliProbes, settings);
                    const rowTel = telemetryByHarness.get(har.id);
                    const distinctFamily =
                      modelFamily(har.primaryId) !== modelFamily(har.backupId) ||
                      har.primaryId === 'local-ollama';

                    return (
                      <div key={har.id} className="ladder-row-card">
                        <div className="ladder-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <BrandLogo brand={pModel.brand} size={20} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                <span style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 14.5 }}>
                                  {har.name}
                                </span>
                                <span className="mono-tag" style={{ fontSize: 10 }}>{har.category}</span>
                                {har.isCustom && <span className="mono-tag pass" style={{ fontSize: 10 }}>Custom</span>}
                                {har.workspaceScope && har.workspaceScope !== 'all' && (
                                  <span className="mono-tag" style={{ fontSize: 10 }}>WS: {har.workspaceScope}</span>
                                )}
                              </div>
                              <div style={{ color: 'var(--ink-muted)', fontSize: 12 }}>{har.summary}</div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            <div className="seg-group" title="Connection mode">
                              {(
                                [
                                  { id: 'cli-sub', label: 'CLI Sub' },
                                  { id: 'api-key', label: 'API Key (N/A)' },
                                  { id: 'local', label: 'Local' },
                                ] as const
                              ).map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className={`seg-btn ${har.executionMode === m.id ? 'active' : ''}`}
                                  title={m.id === 'api-key' ? 'Direct API Key dispatch is not wired yet; choose CLI Sub or Local' : m.label}
                                  onClick={() => updateActive(har.id, { executionMode: m.id })}
                                >
                                  {m.label}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="text-link-btn"
                              onClick={() => openBuilder(har)}
                              title="Duplicate and customize this harness"
                            >
                              Duplicate
                            </button>
                            <button
                              type="button"
                              className="text-link-btn"
                              onClick={() => removeActive(har.id)}
                              title="Remove from active stack"
                            >
                              Remove
                            </button>
                          </div>
                        </div>

                        {/* 3-Part Cascade with Live Readiness Dots */}
                        <div className="ladder-pipeline">
                          <div className="ladder-stage">
                            <div className="ladder-stage-kicker">
                              <span>
                                1 · <TermTip term="escalation_cascade" compact>Rung 1 (Everyday)</TermTip>
                              </span>
                              <span className="readiness-pill">
                                <span className={`readiness-dot ${pReady.dotClass}`} />
                                {pReady.label}
                              </span>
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
                                    {m.shortName} ({m.tier})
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
                              <span>2 · Rung 2 (Backup)</span>
                              <span className="readiness-pill">
                                <span className={`readiness-dot ${bReady.dotClass}`} />
                                {bReady.label}
                              </span>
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
                                    {m.shortName} ({m.tier})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>

                        {/* Real Per-Harness Telemetry Strip */}
                        <div className="harness-telemetry-strip">
                          {!rowTel || rowTel.runs === 0 ? (
                            <span style={{ color: 'var(--ink-muted)' }}>
                              No measured runs yet ({windowDays}d). Send a chat or click Prove on Dataset.
                            </span>
                          ) : (
                            <>
                              <span>Runs: <strong>{rowTel.runs}</strong></span>
                              <span>
                                Local Solve:{' '}
                                <strong>{rowTel.verifiedN > 0 ? formatPct(rowTel.localSolveRate) : 'No verified labels'}</strong>
                              </span>
                              <span>
                                Preselected Frontier: <strong>{formatPct(rowTel.preselectedFrontierRate)}</strong> (n={rowTel.preselectedFrontierN})
                              </span>
                              <span>
                                Escalations:{' '}
                                <strong>
                                  {rowTel.escalationDenominator > 0
                                    ? `${rowTel.escalationN}/${rowTel.escalationDenominator} (${formatPct(rowTel.escalationRate)})`
                                    : '0/0'}
                                </strong>
                              </span>
                              <span>p50: <strong>{formatDurationMs(rowTel.p50LatencyMs)}</strong></span>
                              <span>
                                Measured USD: <strong>${rowTel.measuredUsd}</strong>
                                {rowTel.unknownCostCount > 0 ? ` (+${rowTel.unknownCostCount} unknown)` : ''}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Compact Circuit Breaker & Cross-Family Footer */}
                        <div className="ladder-foot">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <TermTip term="circuit_breaker" compact>
                              <span className="mono-tag" style={{ fontSize: 10.5 }}>
                                Retries: {har.circuitBreaker.maxRetries}
                              </span>
                            </TermTip>
                            <span className="mono-tag" style={{ fontSize: 10.5 }}>
                              Timeout fallback: {har.circuitBreaker.fallbackOnTimeout ? 'On' : 'Off'}
                            </span>
                            <span className={`mono-tag ${har.circuitBreaker.allowCloudFallback ? 'warn' : ''}`} style={{ fontSize: 10.5 }}>
                              Cloud fallback: {har.circuitBreaker.allowCloudFallback ? 'Opted in' : 'Off'}
                            </span>
                            {har.arbiterId && (
                              <span className="mono-tag" style={{ fontSize: 10.5 }}>
                                Rung 3: {modelById(har.arbiterId).shortName}
                              </span>
                            )}
                            {har.mcpBoundTools !== undefined && (
                              <span className="mono-tag" style={{ fontSize: 10.5 }}>
                                MCP allowlist: {har.mcpBoundTools.length} tool{har.mcpBoundTools.length === 1 ? '' : 's'}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className={`mono-tag ${distinctFamily ? 'pass' : 'warn'}`} style={{ fontSize: 10.5 }}>
                              {distinctFamily ? 'Independent family (p183)' : 'Same model family'}
                            </span>
                            <button
                              type="button"
                              className="mini-btn"
                              style={{ height: 25, padding: '0 10px', fontSize: 11 }}
                              disabled={provingHarnessId === har.id}
                              onClick={() => void handleProveOnDataset(har)}
                            >
                              {provingHarnessId === har.id ? 'Running...' : 'Prove on Dataset'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ==============================================================
              VIEW 2: ROUTE SIMULATOR & ECONOMICS
              ============================================================== */}
          {section === 'simulator' && (
            <>
              {/* Interactive Zero-Cost Route Dry-Run Simulator */}
              <div className="obs-card">
                <div className="obs-card-head" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <span className="obs-card-title">Zero-Cost Route Dry-Run Simulator</span>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      Prompt stays local, writes zero traces, and spends $0.00.
                    </div>
                  </div>
                  {dryRunResult && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="mono-tag" style={{ fontSize: 10.5 }}>
                        Route {dryRunResult.routeLatencyMs}ms
                        {dryRunResult.classifierLatencyMs !== null ? ` · Cls ${dryRunResult.classifierLatencyMs}ms` : ''}
                      </span>
                      <button
                        type="button"
                        className="mini-btn"
                        style={{ height: 25, padding: '0 10px', fontSize: 11 }}
                        onClick={() => setSaveDatasetOpen((v) => !v)}
                      >
                        Save to Evals Dataset
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="input-field"
                    style={{ flex: 1, height: 34, fontSize: 12.5 }}
                    placeholder="Test how Ryle routes any prompt (e.g. 'Audit checkout race condition in SQL')..."
                    value={dryRunPrompt}
                    onChange={(e) => setDryRunPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void executeDryRun(dryRunPrompt);
                    }}
                  />
                  <button
                    type="button"
                    className="mini-btn primary"
                    style={{ height: 34, padding: '0 14px' }}
                    disabled={dryRunBusy || !dryRunPrompt.trim()}
                    onClick={() => void executeDryRun(dryRunPrompt)}
                  >
                    {dryRunBusy ? 'Simulating...' : 'Dry-Run'}
                  </button>
                </div>

                {!dryRunResult ? (
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '6px 0' }}>
                    Enter any prompt above to preview Ring-0 hygiene, rules vs System-1 classifier probabilities, matched harness, and cached model readiness.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {/* Outcome first + 1 reason + What Rules Would Pick side-by-side */}
                    <div className="obs-grid-2">
                      <div className="obs-pref-pill">
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Dry-Run Outcome</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 13, color: 'var(--ink-primary)' }}>
                            {dryRunResult.selected
                              ? `${dryRunResult.selected.modelId} (${dryRunResult.selected.harnessId})`
                              : 'No dispatch selected'}
                          </strong>
                          <span
                            className={`mono-tag ${
                              dryRunResult.wouldDispatch
                                ? 'pass'
                                : dryRunResult.status === 'blocked'
                                  ? 'warn'
                                  : ''
                            }`}
                            style={{ fontSize: 10 }}
                          >
                            {dryRunResult.wouldDispatch
                              ? `Would dispatch (${dryRunResult.selected?.decidedBy ?? 'rules'})`
                              : dryRunResult.status}
                          </span>
                          {dryRunResult.preselectedFrontier && (
                            <span className="mono-tag warn" style={{ fontSize: 10 }}>Preselected frontier</span>
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {dryRunResult.reason ||
                            (dryRunResult.blockedBy.length > 0
                              ? `Blocked by: ${dryRunResult.blockedBy.join(', ')}`
                              : dryRunResult.fallbackReason
                                ? `Fallback: ${dryRunResult.fallbackReason}`
                                : `Policy rev: ${dryRunResult.policyRev}`)}
                        </div>
                      </div>

                      <div className="obs-pref-pill">
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>What Deterministic Rules Would Pick</div>
                        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>
                          {dryRunResult.rules.modelId} ({dryRunResult.rules.harnessId})
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                          Rule: {dryRunResult.rules.matchedRule}
                        </div>
                      </div>
                    </div>

                    {/* Horizontal Decision Pipeline */}
                    <div className="dryrun-pipeline">
                      <div className="dryrun-step">
                        <div className="dryrun-step-label">1. Ring-0 Hygiene</div>
                        <span className={`mono-tag ${dryRunResult.hygiene.status === 'clean' ? 'pass' : 'warn'}`} style={{ fontSize: 10.5 }}>
                          {dryRunResult.hygiene.status}
                        </span>
                        {dryRunResult.hygiene.codes.length > 0 && (
                          <div style={{ fontSize: 10.5, fontFamily: 'var(--font-mono)', color: 'var(--warn)' }}>
                            {dryRunResult.hygiene.codes.join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="dryrun-step">
                        <div className="dryrun-step-label">2. System-1 Classifier</div>
                        {!dryRunResult.classifier ? (
                          <span className="mono-tag" style={{ fontSize: 10.5 }}>
                            Skipped ({dryRunResult.fallbackReason ?? 'engine_off'})
                          </span>
                        ) : (
                          <>
                            <span className={`mono-tag ${dryRunResult.classifier.abstained ? 'warn' : 'pass'}`} style={{ fontSize: 10.5 }}>
                              {dryRunResult.classifier.abstained
                                ? 'Abstained'
                                : dryRunResult.classifier.calibrated
                                  ? `p=${dryRunResult.classifier.confidence?.toFixed(2) ?? 'n/a'}`
                                  : 'Preview only (uncalibrated)'}
                            </span>
                            {dryRunResult.classifier.probs && (
                              <div className="classifier-prob-bar">
                                {dryRunResult.classifier.labelOrder.map((lbl, idx) => (
                                  <div key={lbl} style={{ fontSize: 10.5, fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>
                                    {lbl}: {Math.round((dryRunResult.classifier?.probs?.[idx] ?? 0) * 100)}%
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      <div className="dryrun-step">
                        <div className="dryrun-step-label">3. Cascade Rungs</div>
                        {dryRunResult.rungs.map((rg) => (
                          <div key={`${rg.role}-${rg.modelId}`} style={{ fontSize: 11, fontFamily: 'var(--font-mono)', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                            <span>{rg.role}: {rg.modelId}</span>
                            <span style={{ color: rg.readiness === 'ready' ? 'var(--pass)' : 'var(--ink-muted)' }}>{rg.readiness}</span>
                          </div>
                        ))}
                      </div>

                      <div className="dryrun-step">
                        <div className="dryrun-step-label">4. Estimated Cost Range</div>
                        <div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-primary)' }}>
                          {dryRunResult.estimatedCostRangeUsd
                            ? `$${dryRunResult.estimatedCostRangeUsd[0]} - $${dryRunResult.estimatedCostRangeUsd[1]}`
                            : 'Cost unavailable'}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          {dryRunResult.costSource ?? 'No pricing card / offline'}
                        </div>
                      </div>
                    </div>

                    {/* Inline Save-to-Dataset form */}
                    {saveDatasetOpen && (
                      <form
                        onSubmit={handleSaveDryRunToDataset}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--border-hairline)',
                          background: 'var(--bg-recessed)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <select
                          className="select-field"
                          style={{ height: 28, fontSize: 12 }}
                          value={saveVerifierType}
                          onChange={(e) => setSaveVerifierType(e.target.value as typeof saveVerifierType)}
                        >
                          <option value="contains">Contains text</option>
                          <option value="not_contains">Must not contain</option>
                          <option value="regex">Matches regex</option>
                          <option value="json_keys">JSON keys (comma-separated)</option>
                        </select>
                        <input
                          type="text"
                          className="input-field"
                          style={{ flex: 1, minWidth: 180, height: 28, fontSize: 12 }}
                          placeholder="Expected pass condition..."
                          value={saveVerifierVal}
                          onChange={(e) => setSaveVerifierVal(e.target.value)}
                          required
                        />
                        <button type="submit" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} disabled={savingCase}>
                          {savingCase ? 'Saving...' : 'Save Case'}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {/* Cost-vs-Quality Pareto Frontier Chart */}
              <div className="obs-card">
                <div className="obs-card-head" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <span className="obs-card-title">
                      <TermTip term="pareto_frontier">Cost vs. Quality Pareto Frontier</TermTip>
                    </span>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      Paired cohort data only. Unknown costs and small samples (n &lt; 5) stay listed separately.
                    </div>
                  </div>
                  <div className="seg-group">
                    <button
                      type="button"
                      className={`seg-btn ${paretoGroupBy === 'model' ? 'active' : ''}`}
                      onClick={() => setParetoGroupBy('model')}
                    >
                      By Model
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${paretoGroupBy === 'harness' ? 'active' : ''}`}
                      onClick={() => setParetoGroupBy('harness')}
                    >
                      By Harness
                    </button>
                  </div>
                </div>

                <ParetoFrontierChart
                  points={paretoData?.points ?? []}
                  unmatched={paretoData?.unmatched ?? []}
                  windowDays={windowDays}
                  cohortId={paretoData?.cohortId ?? null}
                  onRunShootout={() => onNavigateTab?.('evals')}
                />
              </div>

              {/* Per-Harness Escalation & Latency Breakdown Table */}
              <div className="obs-card">
                <div className="obs-card-head">
                  <span className="obs-card-title">Per-Harness Telemetry &amp; Latency Breakdown ({windowDays}d)</span>
                  <span className="mono-tag" style={{ fontSize: 10.5 }}>
                    Total runs: {harnessTelemetry?.totalRuns ?? 0}
                  </span>
                </div>
                {!harnessTelemetry || harnessTelemetry.harnesses.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '12px 0' }}>
                    No per-harness telemetry recorded in this {windowDays}-day window yet.
                  </div>
                ) : (
                  <table className="obs-table">
                    <thead>
                      <tr>
                        <th>Harness</th>
                        <th className="obs-num">Runs</th>
                        <th className="obs-num">Verified Solve %</th>
                        <th className="obs-num">Preselected Frontier</th>
                        <th className="obs-num">Escalations</th>
                        <th className="obs-num">p50 / p95</th>
                        <th className="obs-num">Measured USD</th>
                        <th>p316</th>
                      </tr>
                    </thead>
                    <tbody>
                      {harnessTelemetry.harnesses.map((row) => (
                        <tr key={row.harnessId}>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-primary)' }}>
                            {row.harnessId}
                          </td>
                          <td className="obs-num">{row.runs}</td>
                          <td className="obs-num">
                            {row.verifiedN > 0 ? `${formatPct(row.localSolveRate)} (n=${row.verifiedN})` : 'n/a'}
                          </td>
                          <td className="obs-num">
                            {formatPct(row.preselectedFrontierRate)} ({row.preselectedFrontierN})
                          </td>
                          <td className="obs-num">
                            {row.escalationDenominator > 0
                              ? `${row.escalationN}/${row.escalationDenominator} (${formatPct(row.escalationRate)})`
                              : '0/0'}
                          </td>
                          <td className="obs-num">
                            {formatDurationMs(row.p50LatencyMs)} / {formatDurationMs(row.p95LatencyMs)}
                          </td>
                          <td className="obs-num">
                            ${row.measuredUsd}
                            {row.unknownCostCount > 0 ? ` (+${row.unknownCostCount} unk)` : ''}
                          </td>
                          <td>
                            {row.p316 ? (
                              <span className={`mono-tag ${row.p316.advisory ? 'warn' : 'pass'}`} style={{ fontSize: 10 }}>
                                {row.p316.advisory ? `>${row.p316.threshold}%` : 'OK'} (n={row.p316.n})
                              </span>
                            ) : (
                              <span className="mono-tag" style={{ fontSize: 10 }}>n/a</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* ==============================================================
              VIEW 3: HARNESS CATALOG & BUILDER
              ============================================================== */}
          {section === 'catalog' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                  <input
                    type="text"
                    className="input-field"
                    style={{ width: 210, height: 28, fontSize: 12 }}
                    placeholder="Search blueprints..."
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                  />
                </div>

                <button
                  type="button"
                  className="mini-btn primary"
                  style={{ height: 29, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  onClick={() => openBuilder()}
                >
                  <IconPlus size={12} /> Create Custom Harness
                </button>
              </div>

              <div className="obs-grid-2">
                {catalogItems.map((bp) => {
                  const isAdded = activeIds.has(bp.id);
                  const defPrimary = modelById(bp.defaultPrimaryId);
                  const defBackup = modelById(bp.defaultBackupId);

                  return (
                    <div key={bp.id} className="obs-card" style={{ gap: 10 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          <strong style={{ color: 'var(--ink-primary)', fontSize: 14, fontWeight: 500 }}>
                            {bp.name}
                          </strong>
                          <span className="mono-tag" style={{ fontSize: 10 }}>{bp.category}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>{bp.summary}</div>
                      </div>

                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 7,
                          background: 'var(--bg-recessed)',
                          border: '1px solid var(--border-hairline)',
                          fontSize: 11.5,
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
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          <BrandLogo brand={defPrimary.brand} size={13} />
                          <span>{defPrimary.shortName}</span>
                          <span>-&gt;</span>
                          <BrandLogo brand={defBackup.brand} size={13} />
                          <span>{defBackup.shortName}</span>
                        </span>

                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="mini-btn"
                            style={{ height: 26, padding: '0 9px' }}
                            onClick={() => openBuilder(bp)}
                          >
                            Customize
                          </button>
                          <button
                            type="button"
                            className={`mini-btn ${isAdded ? '' : 'primary'}`}
                            style={{ height: 26, padding: '0 10px' }}
                            disabled={isAdded}
                            onClick={() => {
                              commitHarnesses((prev) => [...prev, toActive(bp)]);
                              setToast({ text: `Added "${bp.name}" to Active Stack.` });
                            }}
                          >
                            {isAdded ? 'Active' : 'Add'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Custom Harness Builder Modal */}
      {builderOpen && (
        <div className="modal-backdrop" onClick={() => setBuilderOpen(false)}>
          <div className="guide-sheet" style={{ maxWidth: 680, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <form onSubmit={handleSaveCustomHarness} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div className="guide-header">
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                    {builderBaseId ? 'Duplicate & Customize Harness' : 'Create Custom Harness'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    Literal keyword triggers (no regex), optional Rung 3 arbiter, and MCP tool allowlist from workspace grants.
                  </div>
                </div>
                <button type="button" className="mini-btn" onClick={() => setBuilderOpen(false)}>Esc</button>
              </div>

              <div className="guide-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="obs-grid-2">
                  <div className="guide-field">
                    <label>Harness Name</label>
                    <input
                      type="text"
                      className="input-field"
                      style={{ height: 32 }}
                      placeholder="e.g. SQL Migration Verifier"
                      value={builderName}
                      onChange={(e) => setBuilderName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="guide-field">
                    <label>Category</label>
                    <select
                      className="select-field"
                      style={{ height: 32 }}
                      value={builderCategory}
                      onChange={(e) => setBuilderCategory(e.target.value as HarnessBlueprint['category'])}
                    >
                      {(['Build', 'Research', 'Speed', 'Trust', 'Write'] as const).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="guide-field">
                  <label>Summary</label>
                  <input
                    type="text"
                    className="input-field"
                    style={{ height: 32 }}
                    placeholder="Short description of what this harness handles"
                    value={builderSummary}
                    onChange={(e) => setBuilderSummary(e.target.value)}
                  />
                </div>

                <div className="obs-grid-2">
                  <div className="guide-field">
                    <label>Trigger Keywords (comma-separated, max 20)</label>
                    <input
                      type="text"
                      className="input-field"
                      style={{ height: 32 }}
                      placeholder="migration, schema, postgres, alembic"
                      value={builderTriggers}
                      onChange={(e) => setBuilderTriggers(e.target.value)}
                    />
                  </div>
                  <div className="guide-field">
                    <label>Workspace Scope</label>
                    <select
                      className="select-field"
                      style={{ height: 32 }}
                      value={builderScope}
                      onChange={(e) => setBuilderScope(e.target.value)}
                    >
                      <option value="all">All Workspaces</option>
                      <option value={workspaceId}>Only {workspaceName} ({workspaceId})</option>
                    </select>
                  </div>
                </div>

                <div className="obs-grid-3">
                  <div className="guide-field">
                    <label>Rung 1 (Everyday)</label>
                    <select className="select-field" style={{ height: 32 }} value={builderPrimary} onChange={(e) => setBuilderPrimary(e.target.value)}>
                      {SELECTABLE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.shortName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="guide-field">
                    <label>Rung 2 (Backup)</label>
                    <select className="select-field" style={{ height: 32 }} value={builderBackup} onChange={(e) => setBuilderBackup(e.target.value)}>
                      {SELECTABLE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.shortName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="guide-field">
                    <label>Rung 3 (Optional Arbiter)</label>
                    <select className="select-field" style={{ height: 32 }} value={builderArbiter} onChange={(e) => setBuilderArbiter(e.target.value)}>
                      <option value="">None</option>
                      {SELECTABLE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.shortName}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="obs-grid-2">
                  <div className="guide-field">
                    <label>Deterministic Quality Check Preset</label>
                    <select className="select-field" style={{ height: 32 }} value={builderCheckPreset} onChange={(e) => setBuilderCheckPreset(e.target.value)}>
                      {QUALITY_CHECK_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="guide-field">
                    <label>Connection Mode</label>
                    <div className="seg-group" style={{ width: '100%' }}>
                      {(
                        [
                          { id: 'cli-sub', label: 'CLI Sub' },
                          { id: 'api-key', label: 'API Key (N/A)' },
                          { id: 'local', label: 'Local' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`seg-btn ${builderMode === m.id ? 'active' : ''}`}
                          style={{ flex: 1 }}
                          onClick={() => setBuilderMode(m.id)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Circuit Breaker Controls */}
                <div style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-hairline)', background: 'var(--bg-recessed)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-primary)' }}>Circuit Breaker &amp; Safety</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--ink-body)', alignItems: 'center' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      Max retries:
                      <select
                        className="select-field"
                        style={{ height: 26, fontSize: 11.5 }}
                        value={builderBreaker.maxRetries}
                        onChange={(e) => setBuilderBreaker((b) => ({ ...b, maxRetries: Number(e.target.value) as 0 | 1 | 2 }))}
                      >
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                      </select>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={builderBreaker.fallbackOnTimeout}
                        onChange={(e) => setBuilderBreaker((b) => ({ ...b, fallbackOnTimeout: e.target.checked }))}
                      />
                      Fallback on local timeout
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={builderBreaker.strictCrossFamily}
                        onChange={(e) => setBuilderBreaker((b) => ({ ...b, strictCrossFamily: e.target.checked }))}
                      />
                      Strict cross-family (p183)
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={builderBreaker.allowCloudFallback}
                        onChange={(e) => setBuilderBreaker((b) => ({ ...b, allowCloudFallback: e.target.checked }))}
                      />
                      Allow cloud fallback (off-Mac opt-in)
                    </label>
                  </div>
                </div>

                {/* Bound MCP Tools (Intersection with Workspace Grants) */}
                <div style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border-hairline)', background: 'var(--bg-recessed)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500, color: 'var(--ink-primary)' }}>
                    <input
                      type="checkbox"
                      checked={builderRestrictTools}
                      onChange={(e) => setBuilderRestrictTools(e.target.checked)}
                    />
                    Restrict MCP Tools to Allowlist (p655)
                  </label>
                  {builderRestrictTools && (
                    availableMcpTools.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        No approved MCP tool grants found in this workspace. Saving with an empty allowlist blocks all MCP tools for this harness.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {availableMcpTools.map((pair) => {
                          const key = `${pair.serverName}:${pair.toolName}`;
                          const checked = builderBoundTools.some(
                            (p) => p.serverName === pair.serverName && p.toolName === pair.toolName
                          );
                          return (
                            <label key={key} className={`mono-tag ${checked ? 'pass' : ''}`} style={{ cursor: 'pointer', fontSize: 10.5 }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleBuilderTool(pair)}
                                style={{ marginRight: 4 }}
                              />
                              {pair.serverName}.{pair.toolName}
                            </label>
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              </div>

              <div className="guide-footer">
                <span className="mono-tag" style={{ fontSize: 10.5 }}>Saved to activeHarnesses</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setBuilderOpen(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>
                    Save Custom Harness
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ? How Routing Works Compact Guide Modal */}
      {guideOpen && (
        <div className="modal-backdrop" onClick={() => setGuideOpen(false)}>
          <div className="guide-sheet" style={{ maxWidth: 720, maxHeight: '84vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="guide-header">
              <div>
                <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>How Ryle Routing &amp; Harnesses Work</div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Plain-English overview of Ring-0 checks, System-1 shadow classification, and verified cost-quality tradeoffs.
                </div>
              </div>
              <button type="button" className="mini-btn" onClick={() => setGuideOpen(false)}>Close</button>
            </div>
            <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5, color: 'var(--ink-body)', lineHeight: 1.55 }}>
              <div className="obs-card">
                <span className="obs-card-title">1. Deterministic Order of Checks</span>
                <div>
                  Every prompt passes Ring-0 hygiene first, then spend-cap and local-only overrides, then deterministic harness rules, and finally the optional System-1 classifier (shadow-only until calibrated on ~250 paired cases).
                </div>
              </div>
              <div className="obs-card">
                <span className="obs-card-title">2. Preselected Frontier vs True Escalation</span>
                <div>
                  When a keyword rule sends a prompt straight to a frontier model, Ryle labels it <strong>Preselected Frontier</strong>. <strong>Escalation</strong> is reserved for turns where a local model ran first and failed a check.
                </div>
              </div>
              <div className="obs-card">
                <span className="obs-card-title">3. Honest Cost &amp; Readiness</span>
                <div>
                  Unknown provider costs are never plotted at $0.00. API Key mode is marked unavailable until direct API dispatch is wired, and cloud fallback on timeout is off by default until you explicitly opt in per harness.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
