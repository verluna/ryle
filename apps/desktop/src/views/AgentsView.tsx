import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  liveRyleClient,
  type BuiltInCapabilityInfo,
  type CalibrateResult,
  type ClassifierStatus,
  type CliProbeInfo,
  type DryRunResult,
  type HarnessTelemetryResult,
  type McpGrantInfo,
  type ParetoResult,
} from '../transport/liveClient';
import type {
  ClassifierEngine,
  DepthMode,
  HarnessBoundTool,
  HarnessCircuitBreaker,
  NavTab,
  RealmId,
  RealmSettings,
  RepoGroup,
  SafetyPosture,
  SavedHarnessConfig,
  Workspace,
} from '../transport/types';
import { ParetoFrontierChart } from '../components/ObsCharts';

type StudioSection = 'repos' | 'harnesses' | 'skills' | 'router';
type RightPaneTab = 'map' | 'pareto';

interface ModelOption {
  id: string;
  label: string;
  shortLabel: string;
  family: 'local' | 'anthropic' | 'openai' | 'google';
  provider: 'ollama' | 'claude' | 'codex' | 'agy';
  costHint: string;
}

const MODELS: ModelOption[] = [
  { id: 'local-ollama', label: 'Ollama Local (M2 Pro)', shortLabel: 'Ollama Local', family: 'local', provider: 'ollama', costHint: '$0.00' },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', shortLabel: 'Opus 5.6', family: 'anthropic', provider: 'claude', costHint: 'CLI Sub' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', shortLabel: 'Sonnet 4.6', family: 'anthropic', provider: 'claude', costHint: 'CLI Sub' },
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', shortLabel: 'GPT-6.3 Astra', family: 'openai', provider: 'codex', costHint: 'CLI Sub' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', shortLabel: 'Gemini 4', family: 'google', provider: 'agy', costHint: 'CLI Sub' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', shortLabel: 'Gemini 4 Fast', family: 'google', provider: 'agy', costHint: 'CLI Sub' },
];

const BUILTIN_ROUTED_IDS = new Set(['har-coder', 'har-fastlane', 'har-research', 'har-reviewer']);

const DEFAULT_BREAKER: HarnessCircuitBreaker = {
  maxRetries: 0,
  fallbackOnTimeout: false,
  strictCrossFamily: false,
  allowCloudFallback: false,
};

function makeDefaultHarnesses(): SavedHarnessConfig[] {
  return [
    {
      id: 'har-coder',
      name: 'Code & Bug-Fix',
      category: 'Build',
      summary: 'Starts free on this Mac. Only uses backup if local cannot run and cloud fallback is on.',
      primaryId: 'local-ollama',
      backupId: 'claude-opus-5-6',
      arbiterId: null,
      executionMode: 'local',
      enabled: true,
      workspaceScope: 'all',
      circuitBreaker: { ...DEFAULT_BREAKER, strictCrossFamily: true },
    },
    {
      id: 'har-fastlane',
      name: 'Fast-Lane Workspace',
      category: 'Speed',
      summary: 'Stays on your local Mac model for quick folder reads and fast lookups.',
      primaryId: 'local-ollama',
      backupId: 'local-ollama',
      arbiterId: null,
      executionMode: 'local',
      enabled: true,
      workspaceScope: 'all',
      circuitBreaker: { ...DEFAULT_BREAKER, strictCrossFamily: false },
    },
    {
      id: 'har-research',
      name: 'Research & Citations',
      category: 'Research',
      summary: 'Long-context research and paper synthesis with a separate-family backup.',
      primaryId: 'gemini-4-neon',
      backupId: 'claude-opus-5-6',
      arbiterId: null,
      executionMode: 'cli-sub',
      enabled: true,
      workspaceScope: 'all',
      circuitBreaker: { ...DEFAULT_BREAKER, strictCrossFamily: true },
    },
    {
      id: 'har-reviewer',
      name: 'Security & Architecture',
      category: 'Trust',
      summary: 'High-stakes security and architecture prompts paired with a second provider family.',
      primaryId: 'claude-opus-5-6',
      backupId: 'gpt-6.3-astra',
      arbiterId: null,
      executionMode: 'cli-sub',
      enabled: true,
      workspaceScope: 'all',
      circuitBreaker: { ...DEFAULT_BREAKER, strictCrossFamily: true },
    },
  ];
}

interface HarnessTemplate {
  id: string;
  title: string;
  desc: string;
  category: 'Build' | 'Research' | 'Speed' | 'Trust' | 'Write';
  primaryId: string;
  backupId: string;
  executionMode: 'local' | 'cli-sub';
  triggers: string[];
}

const HARNESS_TEMPLATES: HarnessTemplate[] = [
  {
    id: 'tpl-bugfix',
    title: 'Local-First Bug Fix',
    desc: 'Runs locally on your Mac for test, lint, and bug-fix prompts.',
    category: 'Build',
    primaryId: 'local-ollama',
    backupId: 'claude-opus-5-6',
    executionMode: 'local',
    triggers: ['fix test', 'debug', 'stack trace'],
  },
  {
    id: 'tpl-review',
    title: 'Multi-Repo Code Review',
    desc: 'Reviews PR diffs and migrations across selected repos.',
    category: 'Trust',
    primaryId: 'claude-opus-5-6',
    backupId: 'gpt-6.3-astra',
    executionMode: 'cli-sub',
    triggers: ['review pr', 'diff audit', 'migration'],
  },
  {
    id: 'tpl-research',
    title: 'Research & Citations',
    desc: 'Summarizes papers and long documents with verified spans.',
    category: 'Research',
    primaryId: 'gemini-4-neon',
    backupId: 'claude-opus-5-6',
    executionMode: 'cli-sub',
    triggers: ['paper', 'arxiv', 'literature'],
  },
  {
    id: 'tpl-blank',
    title: 'Start from Scratch',
    desc: 'Empty local-only harness with no tools bound.',
    category: 'Build',
    primaryId: 'local-ollama',
    backupId: 'claude-opus-5-6',
    executionMode: 'local',
    triggers: [],
  },
];

const QUICK_PROMPTS = [
  'Fix the flaky login test',
  'Summarize ArXiv paper citations',
  'Security audit of auth token flow',
];

function modelInfo(id: string | null | undefined): ModelOption {
  return MODELS.find((m) => m.id === id) ?? {
    id: id || 'local-ollama',
    label: id || 'Local Ollama',
    shortLabel: id || 'Local',
    family: 'local',
    provider: 'ollama',
    costHint: 'Unknown',
  };
}

function hydrateHarnesses(saved?: SavedHarnessConfig[]): SavedHarnessConfig[] {
  const defaults = makeDefaultHarnesses();
  if (saved === undefined || saved.length === 0) return defaults;
  const defaultsById = new Map(defaults.map((d) => [d.id, d]));
  const savedById = new Map<string, SavedHarnessConfig>();
  const normalizedSaved = saved
    .filter((h) => h && typeof h.id === 'string' && h.id !== 'har-writing' && h.id !== 'har-ops')
    .map((h) => {
      const def = defaultsById.get(h.id);
      const primaryId = h.primaryId || def?.primaryId || 'local-ollama';
      const backupId = h.backupId || def?.backupId || 'claude-opus-5-6';
      const sameFam = modelInfo(primaryId).family === modelInfo(backupId).family;
      const cb: HarnessCircuitBreaker = {
        maxRetries: h.circuitBreaker?.maxRetries ?? def?.circuitBreaker?.maxRetries ?? 0,
        fallbackOnTimeout: h.circuitBreaker?.fallbackOnTimeout ?? def?.circuitBreaker?.fallbackOnTimeout ?? false,
        strictCrossFamily: sameFam ? false : (h.circuitBreaker?.strictCrossFamily ?? def?.circuitBreaker?.strictCrossFamily ?? false),
        allowCloudFallback: h.circuitBreaker?.allowCloudFallback ?? def?.circuitBreaker?.allowCloudFallback ?? false,
      };
      const row: SavedHarnessConfig = {
        ...def,
        ...h,
        name: h.name || def?.name || h.id,
        category: h.category || def?.category || 'Build',
        primaryId,
        backupId,
        arbiterId: h.arbiterId ?? null,
        executionMode: h.executionMode || def?.executionMode || 'local',
        enabled: h.enabled !== false,
        workspaceScopes: Array.isArray(h.workspaceScopes) && h.workspaceScopes.length > 0 ? h.workspaceScopes : undefined,
        workspaceScope: Array.isArray(h.workspaceScopes) && h.workspaceScopes.length > 0 ? undefined : (h.workspaceScope || 'all'),
        boundTools: h.boundTools,
        triggers: h.triggers,
        circuitBreaker: cb,
        researchTopics: Array.isArray(h.researchTopics)
          ? h.researchTopics.filter((rt) => rt && typeof rt.workspaceId === 'string' && typeof rt.topicId === 'string')
          : undefined,
        researchCloudAllowed: h.executionMode === 'local' ? false : Boolean(h.researchCloudAllowed),
      };
      savedById.set(row.id, row);
      return row;
    });
  // B6: Keep implicit built-in defaults visible when only Market/custom rows were saved
  const missingBuiltins = defaults.filter((d) => !savedById.has(d.id));
  return [...missingBuiltins, ...normalizedSaved];
}

function serializeHarnesses(list: SavedHarnessConfig[]): SavedHarnessConfig[] {
  return list.map((h) => {
    const isBuiltin = BUILTIN_ROUTED_IDS.has(h.id);
    const sameFam = modelInfo(h.primaryId).family === modelInfo(h.backupId).family;
    const out: SavedHarnessConfig = {
      id: h.id,
      primaryId: h.primaryId,
      backupId: h.backupId,
      executionMode: h.executionMode === 'api-key' ? 'cli-sub' : h.executionMode,
      enabled: h.enabled !== false,
      circuitBreaker: {
        maxRetries: h.circuitBreaker?.maxRetries ?? 0,
        fallbackOnTimeout: Boolean(h.circuitBreaker?.fallbackOnTimeout),
        strictCrossFamily: sameFam ? false : Boolean(h.circuitBreaker?.strictCrossFamily),
        allowCloudFallback: Boolean(h.circuitBreaker?.allowCloudFallback),
      },
    };
    if (h.name) out.name = h.name.slice(0, 80);
    if (h.category) out.category = h.category;
    if (h.summary) out.summary = h.summary.slice(0, 400);
    if (h.baseId) out.baseId = h.baseId;
    if (h.arbiterId) out.arbiterId = h.arbiterId;
    if (h.workspaceScopes && h.workspaceScopes.length > 0) {
      out.workspaceScopes = Array.from(new Set(h.workspaceScopes)).slice(0, 20);
    } else {
      out.workspaceScope = h.workspaceScope || 'all';
    }
    if (!isBuiltin && h.triggers && h.triggers.length > 0) {
      out.triggers = h.triggers.map((t) => t.trim()).filter((t) => t.length >= 2 && t.length <= 40).slice(0, 20);
    }
    if (h.boundTools !== undefined) {
      out.boundTools = h.boundTools.map((t) => ({ serverName: t.serverName, toolName: t.toolName }));
    }
    if (Array.isArray(h.researchTopics) && h.researchTopics.length > 0) {
      out.researchTopics = h.researchTopics
        .filter((rt) => rt && rt.workspaceId && rt.topicId)
        .slice(0, 20)
        .map((rt) => ({ workspaceId: rt.workspaceId, topicId: rt.topicId }));
    }
    if (out.executionMode !== 'local' && h.researchCloudAllowed === true) {
      out.researchCloudAllowed = true;
    }
    return out;
  });
}

function harnessAppliesToWorkspace(h: SavedHarnessConfig, wsId: string): boolean {
  if (h.workspaceScopes && h.workspaceScopes.length > 0) {
    return h.workspaceScopes.includes(wsId);
  }
  const scope = h.workspaceScope || 'all';
  return scope === 'all' || scope === wsId;
}

function harnessScopeLabel(h: SavedHarnessConfig, workspaces: Workspace[]): string {
  if (h.workspaceScopes && h.workspaceScopes.length > 0) {
    if (h.workspaceScopes.length === 1) {
      return workspaces.find((w) => w.id === h.workspaceScopes![0])?.name ?? h.workspaceScopes[0];
    }
    return `${h.workspaceScopes.length} repos`;
  }
  if (!h.workspaceScope || h.workspaceScope === 'all') return 'All repos';
  return workspaces.find((w) => w.id === h.workspaceScope)?.name ?? h.workspaceScope;
}

function postureLabel(posture: SafetyPosture | undefined): string {
  if (posture === 'read_only') return 'Set to read-only';
  if (posture === 'ask_before_write') return 'Asks before running';
  if (posture === 'full') return 'Autonomous under policy';
  return 'Disabled';
}

function familyStatusFor(h: SavedHarnessConfig, dryRun: DryRunResult | null): { tone: 'neutral' | 'pass' | 'warn'; label: string } {
  if (h.executionMode === 'local' && !h.circuitBreaker?.allowCloudFallback) {
    return { tone: 'neutral', label: 'Single local model' };
  }
  if (dryRun?.selected?.harnessId === h.id && dryRun.familyChecks && dryRun.familyChecks.length > 0) {
    if (dryRun.familyChecks.some((c) => c.status === 'same')) return { tone: 'warn', label: 'Same family warning' };
    if (dryRun.familyChecks.some((c) => c.status === 'unknown')) return { tone: 'warn', label: 'Family unverified' };
    return { tone: 'pass', label: 'Different model families' };
  }
  if (h.primaryId === h.backupId) return { tone: 'neutral', label: 'Single model' };
  const f1 = modelInfo(h.primaryId).family;
  const f2 = modelInfo(h.backupId).family;
  if (f1 === f2) return { tone: 'warn', label: 'Same family warning' };
  return { tone: 'pass', label: 'Different model families' };
}

function flowSummaryLine(h: SavedHarnessConfig): string {
  const p = modelInfo(h.primaryId).shortLabel;
  const b = modelInfo(h.backupId).shortLabel;
  if (h.enabled === false) return 'Off. Skipped in chats and dry-run.';
  if (h.executionMode === 'local' || !h.circuitBreaker?.allowCloudFallback) {
    return `Starts on ${p}. Cloud fallback is off.`;
  }
  return `Starts on ${p}. Falls back to ${b} if unreachable.`;
}

interface MapWire {
  id: string;
  d: string;
  tone: 'focus' | 'amber' | 'dim' | 'dryrun';
  note: string;
}

export interface AgentsViewProps {
  ollamaModels: string[];
  depth: DepthMode;
  savedHarnesses?: SavedHarnessConfig[];
  activeHarnessesRevision?: number;
  repoGroups?: RepoGroup[];
  workspaces?: Workspace[];
  onSaveHarnesses?: (next: SavedHarnessConfig[], expectedRevision?: number) => Promise<{ ok: boolean; activeHarnessesRevision?: number; error?: string }> | void;
  onReloadHarnesses?: () => Promise<void>;
  onSaveRepoGroups?: (next: RepoGroup[]) => Promise<{ ok: boolean; error?: string }> | void;
  onSelectWorkspace?: (workspaceId: string) => void;
  realm?: RealmId;
  workspaceId?: string;
  workspaceName?: string;
  onNavigateTab?: (tab: NavTab) => void;
}

export const AgentsView: React.FC<AgentsViewProps> = ({
  ollamaModels,
  savedHarnesses,
  activeHarnessesRevision = 0,
  repoGroups = [],
  workspaces = [],
  onSaveHarnesses,
  onReloadHarnesses,
  onSaveRepoGroups,
  onSelectWorkspace,
  realm = 'personal',
  workspaceId = 'ws-acme',
  workspaceName = 'Acme Web App',
  onNavigateTab,
}) => {
  const [section, setSection] = useState<StudioSection>('harnesses');
  const [rightTab, setRightTab] = useState<RightPaneTab>('map');
  const [focusSelected, setFocusSelected] = useState(true);
  const [expandMap, setExpandMap] = useState(false);
  const [splitPct, setSplitPct] = useState(54);
  const [activeGroupId, setActiveGroupId] = useState<string>('all');

  const [harnesses, setHarnesses] = useState<SavedHarnessConfig[]>(() => hydrateHarnesses(savedHarnesses));
  const [groups, setGroups] = useState<RepoGroup[]>(repoGroups);
  const [selectedHarnessId, setSelectedHarnessId] = useState<string>(() => hydrateHarnesses(savedHarnesses)[0]?.id ?? 'har-coder');
  const [triggerDraft, setTriggerDraft] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [addingGroup, setAddingGroup] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [tplId, setTplId] = useState<string>('tpl-bugfix');
  const [newName, setNewName] = useState('Local-First Bug Fix');
  const [newScopes, setNewScopes] = useState<string[]>([workspaceId]);
  const [pendingToolConfirm, setPendingToolConfirm] = useState<{
    harnessId: string;
    serverName: string;
    toolName: string;
    safetyPosture: SafetyPosture;
  } | null>(null);
  const [showRouterDetails, setShowRouterDetails] = useState(false);

  // Live daemon telemetry
  const [classifierStatus, setClassifierStatus] = useState<ClassifierStatus | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [lastCalibrate, setLastCalibrate] = useState<CalibrateResult | null>(null);
  const [paretoData, setParetoData] = useState<ParetoResult | null>(null);
  const [telemetry, setTelemetry] = useState<HarnessTelemetryResult | null>(null);
  const [settings, setSettings] = useState<RealmSettings | null>(null);
  const [cliProbes, setCliProbes] = useState<Record<string, CliProbeInfo> | null>(null);
  const [mcpGrants, setMcpGrants] = useState<McpGrantInfo[]>([]);
  const [builtIns, setBuiltIns] = useState<BuiltInCapabilityInfo[]>([]);
  const [grantsLoaded, setGrantsLoaded] = useState(false);
  const [workspaceTopics, setWorkspaceTopics] = useState<Array<{ topicId: string; name: string; docCount: number }>>([]);

  // Dry-run tracer
  const [dryPrompt, setDryPrompt] = useState('');
  const [dryResult, setDryResult] = useState<DryRunResult | null>(null);
  const [dryBusy, setDryBusy] = useState(false);
  const drySeqRef = useRef(0);
  const dryInputRef = useRef<HTMLInputElement | null>(null);

  // Feedback / undo
  const [notice, setNotice] = useState<{ text: string; isError?: boolean; undo?: () => void } | null>(null);
  const [saving, setSaving] = useState(false);

  // SVG wire measurement refs
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLElement | null>>({});
  const [wires, setWires] = useState<MapWire[]>([]);
  const [hoveredWire, setHoveredWire] = useState<string | null>(null);

  useEffect(() => {
    setHarnesses(hydrateHarnesses(savedHarnesses));
  }, [savedHarnesses]);

  useEffect(() => {
    setGroups(repoGroups);
  }, [repoGroups]);

  const effectiveWorkspaces = useMemo<Workspace[]>(() => {
    if (workspaces.length > 0) return workspaces;
    return [
      {
        id: workspaceId,
        name: workspaceName,
        repoLabel: workspaceName,
        repoType: 'local',
        realm,
        depth: 'studio',
        kvHitRate: 0,
        connectedBrands: ['ollama'],
        unreadAlerts: 0,
      },
    ];
  }, [workspaces, workspaceId, workspaceName, realm]);

  const selectedHarness = useMemo(
    () => harnesses.find((h) => h.id === selectedHarnessId) ?? harnesses[0] ?? null,
    [harnesses, selectedHarnessId]
  );

  const visibleHarnessesInRepo = useMemo(
    () => harnesses.filter((h) => harnessAppliesToWorkspace(h, workspaceId)),
    [harnesses, workspaceId]
  );

  const allWorkspaceTools = useMemo(() => {
    const out: Array<{ serverName: string; toolName: string; safetyPosture: SafetyPosture; capability: string }> = [];
    for (const g of mcpGrants) {
      if (g.tools && g.tools.length > 0) {
        for (const t of g.tools) {
          out.push({ serverName: g.name, toolName: t.toolName, safetyPosture: t.safetyPosture, capability: g.capability });
        }
      } else {
        for (const tn of g.allowedTools ?? []) {
          out.push({
            serverName: g.name,
            toolName: tn,
            safetyPosture: g.safetyPosture ?? (g.capability === 'read_only' ? 'read_only' : g.capability === 'write_gated' ? 'ask_before_write' : 'disabled'),
            capability: g.capability,
          });
        }
      }
    }
    return out;
  }, [mcpGrants]);

  const refreshLive = useCallback(async () => {
    void liveRyleClient
      .probeClis()
      .then((probes) => {
        if (probes) setCliProbes(probes);
      })
      .catch(() => null);
    const [cls, par, tel, st, grantsRes, topicsRes] = await Promise.all([
      liveRyleClient.classifierStatus(workspaceId),
      liveRyleClient.routingParetoMap({ workspaceId, windowDays: 90, groupBy: 'model' }),
      liveRyleClient.routingHarnessTelemetry({ workspaceId, windowDays: 30 }),
      liveRyleClient.getSettings().catch(() => null),
      liveRyleClient.listMcpGrants(workspaceId),
      liveRyleClient.listResearchTopics(workspaceId).catch(() => ({ ok: false, topics: [], activeEmbeddingModel: null })),
    ]);
    setClassifierStatus(cls);
    setParetoData(par);
    setTelemetry(tel);
    if (st?.settings) setSettings(st.settings);
    setMcpGrants(grantsRes.grants ?? []);
    setBuiltIns(grantsRes.builtInCapabilities ?? []);
    setGrantsLoaded(grantsRes.ok);
    setWorkspaceTopics(
      topicsRes.ok ? topicsRes.topics.map((t) => ({ topicId: t.topicId, name: t.name, docCount: t.docCount })) : []
    );
  }, [workspaceId]);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive]);

  const runDry = useCallback(
    async (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) {
        setDryResult(null);
        setDryBusy(false);
        return;
      }
      const seq = ++drySeqRef.current;
      setDryBusy(true);
      const res = await liveRyleClient.routingDryRun({
        workspaceId,
        prompt: trimmed,
        modelMode: 'auto',
      });
      if (seq !== drySeqRef.current) return;
      setDryResult(res);
      setDryBusy(false);
    },
    [workspaceId]
  );

  useEffect(() => {
    if (!dryPrompt.trim()) {
      setDryResult(null);
      return;
    }
    const timer = window.setTimeout(() => void runDry(dryPrompt), 280);
    return () => window.clearTimeout(timer);
  }, [dryPrompt, runDry]);

  // Keyboard shortcuts: 1-4 switches section, / focuses dry-run
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || newModalOpen) return;
      if (e.key === '1') setSection('repos');
      else if (e.key === '2') setSection('harnesses');
      else if (e.key === '3') setSection('skills');
      else if (e.key === '4') setSection('router');
      else if (e.key === '/') {
        e.preventDefault();
        dryInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newModalOpen]);

  // Sync local list whenever Market installs/uninstalls bump activeHarnessesRevision (B7)
  useEffect(() => {
    setHarnesses(hydrateHarnesses(savedHarnesses));
  }, [savedHarnesses, activeHarnessesRevision]);

  const commitHarnesses = useCallback(
    async (next: SavedHarnessConfig[], label: string) => {
      const prev = harnesses;
      const serialized = serializeHarnesses(next);
      setSaving(true);
      try {
        if (onSaveHarnesses) {
          const res = await onSaveHarnesses(serialized, activeHarnessesRevision);
          if (res && !res.ok) {
            const isConflict = Boolean(res.error && res.error.includes('REVISION_CONFLICT'));
            setNotice({
              text: isConflict
                ? 'Harnesses changed in Market or another view. Reloaded the latest list so nothing was overwritten.'
                : res.error || 'Daemon rejected this change. Kept last saved state.',
              isError: true,
            });
            if (isConflict && onReloadHarnesses) {
              await onReloadHarnesses();
            }
            return false;
          }
        }
        setHarnesses(hydrateHarnesses(serialized));
        setNotice({
          text: label,
          undo: () => {
            void commitHarnesses(prev, 'Reverted last harness change.');
          },
        });
        if (dryPrompt.trim()) void runDry(dryPrompt);
        return true;
      } finally {
        setSaving(false);
      }
    },
    [harnesses, activeHarnessesRevision, onSaveHarnesses, onReloadHarnesses, dryPrompt, runDry]
  );

  const commitGroups = useCallback(
    async (next: RepoGroup[], label: string) => {
      if (onSaveRepoGroups) {
        const res = await onSaveRepoGroups(next);
        if (res && !res.ok) {
          setNotice({ text: res.error || 'Could not save repo group.', isError: true });
          return;
        }
      }
      setGroups(next);
      setNotice({ text: label });
    },
    [onSaveRepoGroups]
  );

  const updateHarness = (id: string, patch: Partial<SavedHarnessConfig>, label: string) => {
    const next = harnesses.map((h) => (h.id === id ? { ...h, ...patch } : h));
    void commitHarnesses(next, label);
  };

  const handleToggleRepoScope = (h: SavedHarnessConfig, targetWsId: string) => {
    const current = h.workspaceScopes && h.workspaceScopes.length > 0
      ? h.workspaceScopes
      : h.workspaceScope && h.workspaceScope !== 'all'
        ? [h.workspaceScope]
        : effectiveWorkspaces.map((w) => w.id);
    const exists = current.includes(targetWsId);
    const nextScopes = exists ? current.filter((id) => id !== targetWsId) : [...current, targetWsId];
    if (nextScopes.length === 0) {
      setNotice({ text: 'Keep at least one repo selected, or switch the harness Off.', isError: true });
      return;
    }
    const allSelected = effectiveWorkspaces.length > 1 && nextScopes.length === effectiveWorkspaces.length;
    updateHarness(
      h.id,
      allSelected
        ? { workspaceScope: 'all', workspaceScopes: undefined }
        : { workspaceScope: undefined, workspaceScopes: nextScopes },
      `Updated repo scope for ${h.name || h.id}.`
    );
  };

  const handleCustomizeBuiltin = async (h: SavedHarnessConfig) => {
    const copyId = `har-custom-${h.id.replace(/^har-/, '')}-${Date.now().toString(36).slice(-4)}`;
    const copy: SavedHarnessConfig = {
      ...h,
      id: copyId,
      baseId: h.id,
      name: `${h.name || h.id} (Custom)`,
      enabled: false,
      workspaceScope: undefined,
      workspaceScopes: [workspaceId],
      boundTools: [],
      triggers: [],
      circuitBreaker: {
        ...(h.circuitBreaker ?? DEFAULT_BREAKER),
        allowCloudFallback: false,
      },
    };
    const ok = await commitHarnesses([copy, ...harnesses], `Created disabled custom copy "${copy.name}". Add keywords, then switch it On.`);
    if (ok) setSelectedHarnessId(copyId);
  };

  const handleCreateFromTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const tpl = HARNESS_TEMPLATES.find((t) => t.id === tplId) ?? HARNESS_TEMPLATES[0];
    const cleanName = newName.trim() || tpl.title;
    const id = `har-custom-${Date.now().toString(36)}`;
    const sameFam = modelInfo(tpl.primaryId).family === modelInfo(tpl.backupId).family;
    const created: SavedHarnessConfig = {
      id,
      name: cleanName.slice(0, 80),
      category: tpl.category,
      summary: tpl.desc,
      primaryId: tpl.primaryId,
      backupId: tpl.backupId,
      arbiterId: null,
      executionMode: tpl.executionMode,
      enabled: true,
      workspaceScope: newScopes.length === 0 ? 'all' : undefined,
      workspaceScopes: newScopes.length > 0 ? newScopes : undefined,
      triggers: tpl.triggers,
      boundTools: [],
      circuitBreaker: {
        maxRetries: 0,
        fallbackOnTimeout: false,
        strictCrossFamily: !sameFam,
        allowCloudFallback: false,
      },
    };
    const ok = await commitHarnesses([created, ...harnesses], `Created "${created.name}".`);
    if (ok) {
      setSelectedHarnessId(id);
      setNewModalOpen(false);
      setSection('harnesses');
    }
  };

  const isToolBound = (h: SavedHarnessConfig, serverName: string, toolName: string): boolean => {
    if (h.boundTools === undefined) return true; // inherits workspace grant
    return h.boundTools.some((t) => t.serverName === serverName && t.toolName === toolName);
  };

  const applyToolToggle = (h: SavedHarnessConfig, serverName: string, toolName: string) => {
    const baseList: HarnessBoundTool[] =
      h.boundTools !== undefined
        ? h.boundTools
        : allWorkspaceTools.map((t) => ({ serverName: t.serverName, toolName: t.toolName }));
    const exists = baseList.some((t) => t.serverName === serverName && t.toolName === toolName);
    const nextTools = exists
      ? baseList.filter((t) => !(t.serverName === serverName && t.toolName === toolName))
      : [...baseList, { serverName, toolName }];
    updateHarness(
      h.id,
      { boundTools: nextTools },
      exists ? `Unbound ${serverName}.${toolName} from ${h.name || h.id}.` : `Bound ${serverName}.${toolName} to ${h.name || h.id}.`
    );
  };

  const requestToolToggle = (
    h: SavedHarnessConfig,
    serverName: string,
    toolName: string,
    safetyPosture: SafetyPosture
  ) => {
    const currentlyBound = isToolBound(h, serverName, toolName);
    if (!currentlyBound && (safetyPosture === 'ask_before_write' || safetyPosture === 'full')) {
      setPendingToolConfirm({ harnessId: h.id, serverName, toolName, safetyPosture });
      return;
    }
    applyToolToggle(h, serverName, toolName);
  };

  const modelReadiness = (modelId: string): { dot: 'pass' | 'warn' | 'muted'; text: string } => {
    const m = modelInfo(modelId);
    if (m.provider === 'ollama') {
      return ollamaModels.length > 0
        ? { dot: 'pass', text: 'Ready on Mac' }
        : { dot: 'muted', text: 'Ollama offline' };
    }
    if (settings && !settings.executeLiveCli) {
      return { dot: 'warn', text: 'Live CLI off' };
    }
    const probe = cliProbes?.[m.provider];
    if (!probe) return { dot: 'muted', text: 'Unchecked' };
    if (probe.installed) return { dot: 'pass', text: 'CLI installed' };
    return { dot: 'muted', text: 'Not installed' };
  };

  // Compute live SVG Bezier wires for the 4-tier right-hand Topology Map
  const recomputeWires = useCallback(() => {
    const stage = mapStageRef.current;
    if (!stage || rightTab !== 'map') {
      setWires([]);
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width < 40 || stageRect.height < 40) return;

    const anchor = (key: string, side: 'top' | 'bottom'): { x: number; y: number } | null => {
      const el = nodeRefs.current[key];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      return {
        x: r.left - stageRect.left + r.width / 2,
        y: side === 'top' ? r.top - stageRect.top : r.bottom - stageRect.top,
      };
    };

    const curve = (a: { x: number; y: number }, b: { x: number; y: number }): string => {
      const dy = Math.max(18, Math.abs(b.y - a.y) * 0.52);
      return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${a.x.toFixed(1)} ${(a.y + dy).toFixed(1)}, ${b.x.toFixed(1)} ${(b.y - dy).toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    };

    const nextWires: MapWire[] = [];
    const isTracing = Boolean(dryPrompt.trim() && dryResult && dryResult.ok);
    const activeHarId = isTracing ? dryResult?.selected?.harnessId ?? null : selectedHarness?.id ?? null;

    // Tier 1 (Repo) -> Tier 2 (Router)
    const repoPt = anchor(`repo:${workspaceId}`, 'bottom');
    const routerTop = anchor('router:main', 'top');
    if (repoPt && routerTop) {
      nextWires.push({
        id: `w-repo-router`,
        d: curve(repoPt, routerTop),
        tone: isTracing ? 'dryrun' : 'focus',
        note: `Active repo: ${workspaceName}`,
      });
    }

    // Tier 2 (Router) -> Tier 3 (Harnesses)
    const routerBot = anchor('router:main', 'bottom');
    const mapHarnesses = visibleHarnessesInRepo.length > 0 ? visibleHarnessesInRepo : harnesses.slice(0, 4);
    for (const h of mapHarnesses) {
      const hTop = anchor(`har:${h.id}`, 'top');
      if (!routerBot || !hTop) continue;
      const isWinner = activeHarId === h.id;
      const isDisabled = h.enabled === false;
      if (focusSelected && !isWinner && !isTracing) {
        nextWires.push({
          id: `w-r-${h.id}`,
          d: curve(routerBot, hTop),
          tone: 'dim',
          note: `${h.name || h.id} (${isDisabled ? 'Off' : 'Eligible'})`,
        });
        continue;
      }
      nextWires.push({
        id: `w-r-${h.id}`,
        d: curve(routerBot, hTop),
        tone: isWinner ? (isTracing ? 'dryrun' : 'focus') : 'dim',
        note: isWinner && isTracing
          ? dryResult?.matchedTrigger
            ? `Matched trigger "${dryResult.matchedTrigger}"`
            : `Selected by ${dryResult?.selected?.decidedBy ?? 'rules'}`
          : `${h.name || h.id}: ${flowSummaryLine(h)}`,
      });
    }

    // Tier 3 (Harnesses) -> Tier 4 (MCP Tools)
    const activeBoundSet = new Set(
      (dryResult?.activeBoundTools ?? []).map((t) => `${t.serverName}::${t.toolName}`)
    );
    for (const h of mapHarnesses) {
      const hBot = anchor(`har:${h.id}`, 'bottom');
      if (!hBot || h.enabled === false) continue;
      const isWinner = activeHarId === h.id;
      for (const tool of allWorkspaceTools) {
        if (tool.safetyPosture === 'disabled') continue;
        const bound = isTracing && isWinner
          ? activeBoundSet.has(`${tool.serverName}::${tool.toolName}`)
          : isToolBound(h, tool.serverName, tool.toolName);
        if (!bound) continue;
        const tTop = anchor(`tool:${tool.serverName}::${tool.toolName}`, 'top');
        if (!tTop) continue;
        const needsAsk = tool.safetyPosture === 'ask_before_write' || tool.safetyPosture === 'full';
        const tone: MapWire['tone'] = !isWinner && focusSelected
          ? 'dim'
          : isTracing && isWinner
            ? (needsAsk ? 'amber' : 'dryrun')
            : isWinner
              ? (needsAsk ? 'amber' : 'focus')
              : 'dim';
        nextWires.push({
          id: `w-${h.id}-${tool.serverName}-${tool.toolName}`,
          d: curve(hBot, tTop),
          tone,
          note: `${h.name || h.id} -> ${tool.serverName}.${tool.toolName} (${postureLabel(tool.safetyPosture)})`,
        });
      }
    }

    setWires(nextWires);
  }, [rightTab, workspaceId, workspaceName, harnesses, visibleHarnessesInRepo, allWorkspaceTools, selectedHarness, dryPrompt, dryResult, focusSelected]);

  useLayoutEffect(() => {
    recomputeWires();
    const ro = new ResizeObserver(() => recomputeWires());
    if (mapStageRef.current) ro.observe(mapStageRef.current);
    return () => ro.disconnect();
  }, [recomputeWires, splitPct, expandMap]);

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = (e.currentTarget.parentElement as HTMLElement | null);
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(36, Math.min(68, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const trafficCount = classifierStatus?.labelSources?.traffic ?? 0;
  const requiredCount = classifierStatus?.requiredSampleCount ?? 250;
  const progressPct = Math.min(100, Math.round((trafficCount / Math.max(1, requiredCount)) * 100));
  const routerModeLabel =
    !classifierStatus || classifierStatus.engine === 'off'
      ? 'Rules Only'
      : classifierStatus.mode === 'active'
        ? 'Auto (Active)'
        : 'Practice (Shadow)';

  const filteredWorkspaces = useMemo(() => {
    if (activeGroupId === 'all') return effectiveWorkspaces;
    const grp = groups.find((g) => g.id === activeGroupId);
    if (!grp) return effectiveWorkspaces;
    return effectiveWorkspaces.filter((w) => grp.workspaceIds.includes(w.id));
  }, [effectiveWorkspaces, groups, activeGroupId]);

  const mapHarnesses = visibleHarnessesInRepo.length > 0 ? visibleHarnessesInRepo : harnesses.slice(0, 4);
  const isDryTracing = Boolean(dryPrompt.trim() && dryResult);
  const mapWinnerId = isDryTracing ? dryResult?.selected?.harnessId ?? null : selectedHarness?.id ?? null;

  return (
    <div className="sv2-root">
      {/* Top Studio Bar */}
      <header className="sv2-topbar">
        <div className="sv2-top-title">
          <strong>Harnesses &amp; Routing</strong>
          <span className="sv2-top-scope">
            {realm === 'work' ? 'Work' : 'Personal'} / {workspaceName}
          </span>
        </div>

        <div className="sv2-drybar">
          <input
            ref={dryInputRef}
            className="sv2-dry-input"
            value={dryPrompt}
            onChange={(e) => setDryPrompt(e.target.value)}
            placeholder="Test a prompt to trace live routing... (press /)"
            aria-label="Test a prompt to trace live routing"
          />
          {dryPrompt && (
            <button type="button" className="sv2-dry-clear" onClick={() => setDryPrompt('')}>
              Clear
            </button>
          )}
          <button
            type="button"
            className="sv2-dry-btn"
            disabled={!dryPrompt.trim() || dryBusy}
            onClick={() => void runDry(dryPrompt)}
          >
            {dryBusy ? 'Tracing...' : 'Trace'}
          </button>
        </div>

        <button
          type="button"
          className="sv2-primary-btn"
          onClick={() => {
            setNewScopes([workspaceId]);
            setNewModalOpen(true);
          }}
        >
          + New Harness
        </button>
      </header>

      {/* Notice / Save Error / Undo Strip */}
      {notice && (
        <div className={`sv2-notice ${notice.isError ? 'error' : ''}`}>
          <span>{notice.text}</span>
          <div className="sv2-notice-actions">
            {notice.undo && (
              <button type="button" className="sv2-link-btn" onClick={notice.undo}>
                Undo
              </button>
            )}
            <button type="button" className="sv2-link-btn" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Split Workspace */}
      <div className="sv2-split">
        {/* LEFT PANE: 4-SECTION BUILDER */}
        {!expandMap && (
          <section className="sv2-left" style={{ width: `${splitPct}%` }}>
            <nav className="sv2-step-nav" aria-label="Studio sections">
              {(
                [
                  { id: 'repos', num: '1', label: 'Repos', meta: `${effectiveWorkspaces.length}` },
                  { id: 'harnesses', num: '2', label: 'Harnesses', meta: `${harnesses.filter((h) => h.enabled !== false).length}/${harnesses.length}` },
                  { id: 'skills', num: '3', label: 'Tools', meta: `${allWorkspaceTools.length}` },
                  { id: 'router', num: '4', label: 'Smart Router', meta: routerModeLabel.split(' ')[0] },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`sv2-step-pill ${section === item.id ? 'active' : ''}`}
                  onClick={() => setSection(item.id)}
                >
                  <span className="sv2-step-num">{item.num}</span>
                  <span>{item.label}</span>
                  <span className="sv2-step-meta">{item.meta}</span>
                </button>
              ))}
            </nav>

            <div className="sv2-left-scroll">
              {/* SECTION 1: REPOS */}
              {section === 'repos' && (
                <div className="sv2-section">
                  <div className="sv2-sec-head">
                    <div>
                      <h3>Repos in {realm === 'work' ? 'Work' : 'Personal'}</h3>
                      <p>Choose a repo to inspect its harnesses and tools. Files, citations, and MCP tools stay per repo; memory is shared across this realm.</p>
                    </div>
                  </div>

                  {/* Visual Repo Group Filter */}
                  <div className="sv2-chip-row">
                    <button
                      type="button"
                      className={`sv2-chip ${activeGroupId === 'all' ? 'active' : ''}`}
                      onClick={() => setActiveGroupId('all')}
                    >
                      All ({effectiveWorkspaces.length})
                    </button>
                    {groups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className={`sv2-chip ${activeGroupId === g.id ? 'active' : ''}`}
                        onClick={() => setActiveGroupId(g.id)}
                      >
                        {g.name} ({g.workspaceIds.length})
                      </button>
                    ))}
                    <button type="button" className="sv2-chip ghost" onClick={() => setAddingGroup((v) => !v)}>
                      + Group
                    </button>
                  </div>

                  {addingGroup && (
                    <form
                      className="sv2-inline-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = newGroupName.trim();
                        if (!name) return;
                        const next: RepoGroup[] = [
                          ...groups,
                          { id: `grp-${Date.now().toString(36)}`, name: name.slice(0, 48), workspaceIds: [workspaceId] },
                        ];
                        void commitGroups(next, `Saved visual group "${name}".`);
                        setNewGroupName('');
                        setAddingGroup(false);
                      }}
                    >
                      <input
                        className="sv2-input"
                        placeholder="Group name (visual filter only)"
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                      />
                      <button type="submit" className="sv2-secondary-btn">Save</button>
                    </form>
                  )}

                  <div className="sv2-list">
                    {filteredWorkspaces.map((ws) => {
                      const isActive = ws.id === workspaceId;
                      const matching = harnesses.filter((h) => h.enabled !== false && harnessAppliesToWorkspace(h, ws.id));
                      return (
                        <div
                          key={ws.id}
                          className={`sv2-card ${isActive ? 'selected' : ''}`}
                          onClick={() => onSelectWorkspace?.(ws.id)}
                        >
                          <div className="sv2-card-row">
                            <div>
                              <div className="sv2-card-title">
                                {ws.name}
                                {isActive && <span className="sv2-tag">Active</span>}
                              </div>
                              <div className="sv2-card-sub">
                                {ws.repoLabel} · {matching.length} active {matching.length === 1 ? 'harness' : 'harnesses'}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="sv2-secondary-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectWorkspace?.(ws.id);
                                onNavigateTab?.('workspaces');
                              }}
                            >
                              Open Chat
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SECTION 2: HARNESSES */}
              {section === 'harnesses' && (
                <div className="sv2-section">
                  <div className="sv2-sec-head">
                    <div>
                      <h3>Harnesses</h3>
                      <p>Switch a harness off to skip it in chats and dry-runs. If all harnesses here are off, prompts run locally on this Mac with no tools.</p>
                    </div>
                  </div>

                  {harnesses.length === 0 ? (
                    <div className="sv2-empty">
                      <p>No harnesses saved in this realm. Prompts currently run locally on this Mac.</p>
                      <button type="button" className="sv2-secondary-btn" onClick={() => void commitHarnesses(makeDefaultHarnesses(), 'Restored default harnesses.')}>
                        Restore Default Stack
                      </button>
                    </div>
                  ) : (
                    <div className="sv2-list">
                      {harnesses.map((h) => {
                        const isSelected = selectedHarness?.id === h.id;
                        const isBuiltin = BUILTIN_ROUTED_IDS.has(h.id);
                        const isEnabled = h.enabled !== false;
                        const fam = familyStatusFor(h, dryResult);
                        const telRow = telemetry?.harnesses.find((r) => r.harnessId === h.id);
                        const primaryReady = modelReadiness(h.primaryId);
                        const backupReady = modelReadiness(h.backupId);

                        return (
                          <div
                            key={h.id}
                            className={`sv2-card ${isSelected ? 'selected' : ''} ${!isEnabled ? 'muted' : ''}`}
                          >
                            <div
                              className="sv2-card-row clickable"
                              onClick={() => setSelectedHarnessId(h.id)}
                            >
                              <div className="sv2-card-main">
                                <div className="sv2-card-title">
                                  <span>{h.name || h.id}</span>
                                  <span className="sv2-tag">{h.executionMode === 'local' ? 'Local Only' : 'CLI Sub'}</span>
                                  <span className={`sv2-tag tone-${fam.tone}`}>{fam.label}</span>
                                </div>
                                <div className="sv2-card-sub">
                                  {flowSummaryLine(h)} · {harnessScopeLabel(h, effectiveWorkspaces)}
                                  {telRow && telRow.runs > 0 ? ` · ${telRow.runs} runs (30d)` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isEnabled}
                                aria-label={`Toggle ${h.name || h.id}`}
                                className={`sv2-switch ${isEnabled ? 'on' : ''}`}
                                disabled={saving}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateHarness(h.id, { enabled: !isEnabled }, `${h.name || h.id} switched ${!isEnabled ? 'On' : 'Off'}.`);
                                }}
                              />
                            </div>

                            {isSelected && (
                              <div className="sv2-editor">
                                {/* Execution Mode & Cloud Fallback */}
                                <div className="sv2-field-group">
                                  <div className="sv2-field-head">
                                    <span className="sv2-label">Execution Mode</span>
                                    <span className="sv2-hint">
                                      {h.executionMode === 'local' ? 'Never leaves this Mac' : 'Uses signed-in CLI subscriptions'}
                                    </span>
                                  </div>
                                  <div className="sv2-field-row">
                                    <div className="sv2-seg">
                                      <button
                                        type="button"
                                        className={h.executionMode === 'local' ? 'active' : ''}
                                        onClick={() =>
                                          updateHarness(
                                            h.id,
                                            {
                                              executionMode: 'local',
                                              primaryId: 'local-ollama',
                                              researchCloudAllowed: false,
                                              circuitBreaker: { ...(h.circuitBreaker ?? DEFAULT_BREAKER), allowCloudFallback: false },
                                            },
                                            `${h.name || h.id} set to Local Only.`
                                          )
                                        }
                                      >
                                        Local Only
                                      </button>
                                      <button
                                        type="button"
                                        className={h.executionMode !== 'local' ? 'active' : ''}
                                        onClick={() =>
                                          updateHarness(h.id, { executionMode: 'cli-sub' }, `${h.name || h.id} set to CLI Sub.`)
                                        }
                                      >
                                        CLI Sub
                                      </button>
                                    </div>
                                    <label className="sv2-toggle-inline">
                                      <span>Allow Cloud Fallback</span>
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(h.circuitBreaker?.allowCloudFallback)}
                                        className={`sv2-switch sm ${h.circuitBreaker?.allowCloudFallback ? 'on' : ''}`}
                                        disabled={h.executionMode === 'local'}
                                        onClick={() =>
                                          updateHarness(
                                            h.id,
                                            {
                                              circuitBreaker: {
                                                ...(h.circuitBreaker ?? DEFAULT_BREAKER),
                                                allowCloudFallback: !h.circuitBreaker?.allowCloudFallback,
                                              },
                                            },
                                            `Cloud fallback ${!h.circuitBreaker?.allowCloudFallback ? 'enabled' : 'disabled'} for ${h.name || h.id}.`
                                          )
                                        }
                                      />
                                    </label>
                                  </div>
                                </div>

                                {/* Combined Repos */}
                                <div className="sv2-field-group">
                                  <div className="sv2-field-head">
                                    <span className="sv2-label">Repos</span>
                                    <span className="sv2-hint">Where this harness can run</span>
                                  </div>
                                  <div className="sv2-chip-row">
                                    <button
                                      type="button"
                                      className={`sv2-chip ${!h.workspaceScopes && (!h.workspaceScope || h.workspaceScope === 'all') ? 'active' : ''}`}
                                      onClick={() =>
                                        updateHarness(
                                          h.id,
                                          { workspaceScope: 'all', workspaceScopes: undefined },
                                          `${h.name || h.id} now applies to all repos in this realm.`
                                        )
                                      }
                                    >
                                      All repos
                                    </button>
                                    {effectiveWorkspaces.map((ws) => {
                                      const on = harnessAppliesToWorkspace(h, ws.id);
                                      return (
                                        <button
                                          key={ws.id}
                                          type="button"
                                          className={`sv2-chip ${on && (h.workspaceScopes || h.workspaceScope !== 'all') ? 'active' : ''}`}
                                          onClick={() => handleToggleRepoScope(h, ws.id)}
                                        >
                                          {ws.name}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* Trigger Keywords */}
                                <div className="sv2-field-group">
                                  <div className="sv2-field-head">
                                    <span className="sv2-label">Trigger Keywords</span>
                                    <span className="sv2-hint">{isBuiltin ? 'Built-in rules are fixed' : 'Literal phrases (2 to 40 chars)'}</span>
                                  </div>
                                  {isBuiltin ? (
                                    <div className="sv2-field-row">
                                      <span className="sv2-muted-note">Built-in rules stay fixed so routing stays predictable.</span>
                                      <button
                                        type="button"
                                        className="sv2-secondary-btn"
                                        onClick={() => void handleCustomizeBuiltin(h)}
                                      >
                                        Customize keywords
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="sv2-chip-row">
                                      {(h.triggers ?? []).map((kw) => (
                                        <span key={kw} className="sv2-chip active">
                                          {kw}
                                          <button
                                            type="button"
                                            className="sv2-chip-x"
                                            aria-label={`Remove trigger ${kw}`}
                                            onClick={() =>
                                              updateHarness(
                                                h.id,
                                                { triggers: (h.triggers ?? []).filter((t) => t !== kw) },
                                                `Removed trigger "${kw}".`
                                              )
                                            }
                                          >
                                            ×
                                          </button>
                                        </span>
                                      ))}
                                      <form
                                        className="sv2-mini-add"
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          const kw = triggerDraft.trim();
                                          if (kw.length < 2 || kw.length > 40) return;
                                          const nextKw = Array.from(new Set([...(h.triggers ?? []), kw])).slice(0, 20);
                                          updateHarness(h.id, { triggers: nextKw }, `Added trigger "${kw}".`);
                                          setTriggerDraft('');
                                        }}
                                      >
                                        <input
                                          className="sv2-input sm"
                                          placeholder="+ Add keyword"
                                          value={triggerDraft}
                                          onChange={(e) => setTriggerDraft(e.target.value)}
                                        />
                                      </form>
                                    </div>
                                  )}
                                </div>

                                {/* Linked Research Topics */}
                                <div className="sv2-field-group">
                                  <div className="sv2-field-head">
                                    <span className="sv2-label">Research Topics ({workspaceName})</span>
                                    <span className="sv2-hint">Auto-attach verified excerpts when relevant</span>
                                  </div>
                                  {workspaceTopics.length > 0 ? (
                                    <div className="sv2-chip-row">
                                      {workspaceTopics.map((tp) => {
                                        const linked = (h.researchTopics ?? []).some(
                                          (rt) => rt.workspaceId === workspaceId && rt.topicId === tp.topicId
                                        );
                                        return (
                                          <button
                                            key={tp.topicId}
                                            type="button"
                                            className={`sv2-chip ${linked ? 'active' : ''}`}
                                            onClick={() => {
                                              const existing = h.researchTopics ?? [];
                                              const nextLinks = linked
                                                ? existing.filter((rt) => !(rt.workspaceId === workspaceId && rt.topicId === tp.topicId))
                                                : [...existing, { workspaceId, topicId: tp.topicId }].slice(0, 20);
                                              updateHarness(
                                                h.id,
                                                { researchTopics: nextLinks },
                                                `${linked ? 'Unlinked' : 'Linked'} Research topic "${tp.name}".`
                                              );
                                            }}
                                          >
                                            {tp.name} ({tp.docCount})
                                          </button>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <div className="sv2-field-row">
                                      <span className="sv2-muted-note">No Research topics in {workspaceName} yet.</span>
                                      {onNavigateTab && (
                                        <button
                                          type="button"
                                          className="sv2-secondary-btn"
                                          onClick={() => onNavigateTab('research')}
                                        >
                                          Open Research
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  <div className="sv2-field-row" style={{ marginTop: 8 }}>
                                    <label className="sv2-toggle-inline">
                                      <span>Allow Cloud Research Excerpts</span>
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(h.researchCloudAllowed && h.executionMode !== 'local')}
                                        className={`sv2-switch sm ${h.researchCloudAllowed && h.executionMode !== 'local' ? 'on' : ''}`}
                                        disabled={h.executionMode === 'local'}
                                        onClick={() =>
                                          updateHarness(
                                            h.id,
                                            { researchCloudAllowed: !h.researchCloudAllowed },
                                            `Cloud research excerpts ${!h.researchCloudAllowed ? 'enabled' : 'disabled'} for ${h.name || h.id}.`
                                          )
                                        }
                                      />
                                    </label>
                                    <span className="sv2-hint">
                                      {h.executionMode === 'local'
                                        ? 'Stays on this Mac (Local Only)'
                                        : h.researchCloudAllowed
                                          ? 'Claude and Gemini may read excerpts without tools'
                                          : 'Withheld from cloud models'}
                                    </span>
                                  </div>

                                  {(h.primaryId.startsWith('gpt-') || h.primaryId.startsWith('codex') || h.backupId.startsWith('gpt-') || h.backupId.startsWith('codex')) && (
                                    <div className="sv2-muted-note" style={{ marginTop: 6 }}>
                                      Note: Codex cannot receive document excerpts because its shell tools stay enabled. Use Local Ollama, Claude, or Gemini for grounded answers.
                                    </div>
                                  )}
                                </div>

                                {/* Model Ladder (Honest) */}
                                <div className="sv2-field-group">
                                  <div className="sv2-field-head">
                                    <span className="sv2-label">Model Ladder</span>
                                    <span className="sv2-hint">Fallback only if an earlier model cannot be reached</span>
                                  </div>
                                  <div className={`sv2-ladder ${h.executionMode === 'local' ? 'one-col' : ''}`}>
                                    <div className="sv2-rung">
                                      <div className="sv2-rung-head">
                                        <span>1. Primary (Everyday)</span>
                                        <span className="sv2-ready">
                                          <i className={`sv2-dot ${primaryReady.dot}`} />
                                          {primaryReady.text}
                                        </span>
                                      </div>
                                      <select
                                        className="sv2-select"
                                        value={h.primaryId}
                                        disabled={h.executionMode === 'local'}
                                        onChange={(e) => updateHarness(h.id, { primaryId: e.target.value }, `Updated primary model for ${h.name || h.id}.`)}
                                      >
                                        {MODELS.map((m) => (
                                          <option key={m.id} value={m.id}>{m.label} ({m.costHint})</option>
                                        ))}
                                      </select>
                                    </div>

                                    {h.executionMode !== 'local' && (
                                      <>
                                        <div className="sv2-rung">
                                          <div className="sv2-rung-head">
                                            <span>2. Backup (Fallback)</span>
                                            <span className="sv2-ready">
                                              <i className={`sv2-dot ${backupReady.dot}`} />
                                              {backupReady.text}
                                            </span>
                                          </div>
                                          <select
                                            className="sv2-select"
                                            value={h.backupId}
                                            onChange={(e) => updateHarness(h.id, { backupId: e.target.value }, `Updated backup model for ${h.name || h.id}.`)}
                                          >
                                            {MODELS.map((m) => (
                                              <option key={m.id} value={m.id}>{m.label} ({m.costHint})</option>
                                            ))}
                                          </select>
                                        </div>

                                        <div className="sv2-rung">
                                          <div className="sv2-rung-head">
                                            <span>3. Last Fallback (Optional)</span>
                                          </div>
                                          <select
                                            className="sv2-select"
                                            value={h.arbiterId || ''}
                                            onChange={(e) =>
                                              updateHarness(
                                                h.id,
                                                { arbiterId: e.target.value || null },
                                                `Updated last fallback for ${h.name || h.id}.`
                                              )
                                            }
                                          >
                                            <option value="">None</option>
                                            {MODELS.map((m) => (
                                              <option key={m.id} value={m.id}>{m.label}</option>
                                            ))}
                                          </select>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {/* Footer actions */}
                                {!isBuiltin && (
                                  <div className="sv2-field-group">
                                    <div className="sv2-field-row">
                                      <span className="sv2-muted-note">Custom harness ({h.id})</span>
                                      <button
                                        type="button"
                                        className="sv2-danger-btn"
                                        onClick={() => {
                                          const next = harnesses.filter((x) => x.id !== h.id);
                                          void commitHarnesses(next, `Removed "${h.name || h.id}".`);
                                          setSelectedHarnessId(next[0]?.id ?? '');
                                        }}
                                      >
                                        Delete
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION 3: SKILLS & MCP TOOLS */}
              {section === 'skills' && (
                <div className="sv2-section">
                  <div className="sv2-sec-head">
                    <div>
                      <h3>MCP Tools in {workspaceName}</h3>
                      <p>
                        Bind allowlisted workspace tools to{' '}
                        <strong>{selectedHarness?.name || 'your selected harness'}</strong>. Every tool call in chat still asks for your click.
                      </p>
                    </div>
                    {harnesses.length > 0 && (
                      <select
                        className="sv2-select compact"
                        value={selectedHarness?.id ?? ''}
                        onChange={(e) => setSelectedHarnessId(e.target.value)}
                        aria-label="Target harness for tool binding"
                      >
                        {harnesses.map((h) => (
                          <option key={h.id} value={h.id}>{h.name || h.id}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  {pendingToolConfirm && selectedHarness && (
                    <div className="sv2-confirm-strip">
                      <div>
                        <strong>Confirm tool access</strong>
                        <p>
                          Allow <code>{selectedHarness.name || selectedHarness.id}</code> in <code>{workspaceName}</code> to propose{' '}
                          <code>{pendingToolConfirm.serverName}.{pendingToolConfirm.toolName}</code> ({postureLabel(pendingToolConfirm.safetyPosture)})?
                        </p>
                      </div>
                      <div className="sv2-notice-actions">
                        <button type="button" className="sv2-secondary-btn" onClick={() => setPendingToolConfirm(null)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          onClick={() => {
                            applyToolToggle(selectedHarness, pendingToolConfirm.serverName, pendingToolConfirm.toolName);
                            setPendingToolConfirm(null);
                          }}
                        >
                          Allow
                        </button>
                      </div>
                    </div>
                  )}

                  {allWorkspaceTools.length === 0 ? (
                    <div className="sv2-empty">
                      <p>
                        {grantsLoaded
                          ? 'No MCP tools connected to this repo yet.'
                          : 'Start the Ryle daemon to load workspace MCP tools.'}
                      </p>
                      <div className="sv2-btn-row">
                        <button type="button" className="sv2-secondary-btn" onClick={() => onNavigateTab?.('connections')}>
                          Open Connections
                        </button>
                        <button type="button" className="sv2-secondary-btn" onClick={() => onNavigateTab?.('market')}>
                          Browse Ryle Market
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="sv2-list">
                      {allWorkspaceTools.map((tool) => {
                        const bound = selectedHarness ? isToolBound(selectedHarness, tool.serverName, tool.toolName) : false;
                        const disabledByGrant = tool.safetyPosture === 'disabled';
                        const isWrite = tool.safetyPosture === 'ask_before_write' || tool.safetyPosture === 'full';
                        return (
                          <div key={`${tool.serverName}::${tool.toolName}`} className={`sv2-card ${disabledByGrant ? 'muted' : ''}`}>
                            <div className="sv2-card-row">
                              <div>
                                <div className="sv2-card-title">
                                  <span>{tool.toolName}</span>
                                  <span className="sv2-tag">{tool.serverName}</span>
                                  <span className={`sv2-tag ${isWrite ? 'tone-warn' : 'tone-neutral'}`}>
                                    {postureLabel(tool.safetyPosture)}
                                  </span>
                                </div>
                                <div className="sv2-card-sub">
                                  {disabledByGrant
                                    ? 'Disabled in Connections for this repo.'
                                    : selectedHarness?.boundTools === undefined
                                      ? 'Inherited from workspace grant.'
                                      : bound
                                        ? `Bound to ${selectedHarness.name || selectedHarness.id}.`
                                        : 'Not offered to this harness.'}
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={bound && !disabledByGrant}
                                disabled={disabledByGrant || !selectedHarness || saving}
                                className={`sv2-switch ${bound && !disabledByGrant ? 'on' : ''}`}
                                onClick={() =>
                                  selectedHarness && requestToolToggle(selectedHarness, tool.serverName, tool.toolName, tool.safetyPosture)
                                }
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Built-in Ryle Capabilities (Separate, workspace-level) */}
                  <div className="sv2-divider-head">
                    <h4>Built-in Ryle Capabilities</h4>
                    <span>Workspace level (not bound per harness)</span>
                  </div>
                  <div className="sv2-builtin-grid">
                    {(builtIns.length > 0
                      ? builtIns
                      : ([
                          { id: 'fs.applyEdit', label: 'File Edits', startedBy: 'chat_proposal', available: true, reason: null, perHarness: false },
                          { id: 'browser.action', label: 'Browser Actions', startedBy: 'user_action', available: false, reason: 'agent_browser_not_installed', perHarness: false },
                          { id: 'research.queryTopic', label: 'Research Citations', startedBy: 'user_action', available: false, reason: 'no_documents_indexed', perHarness: false },
                          { id: 'voice.transcribe', label: 'Local Voice', startedBy: 'user_action', available: false, reason: 'no_local_speech_engine', perHarness: false },
                        ] as BuiltInCapabilityInfo[])
                    ).map((cap) => (
                      <div key={cap.id} className="sv2-builtin-item">
                        <div className="sv2-card-title">
                          <i className={`sv2-dot ${cap.available ? 'pass' : 'muted'}`} />
                          <span>{cap.label}</span>
                        </div>
                        <div className="sv2-card-sub">
                          {cap.available ? 'Available' : 'Not set up yet'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* SECTION 4: SMART ROUTER */}
              {section === 'router' && (
                <div className="sv2-section">
                  <div className="sv2-sec-head">
                    <div>
                      <h3>Smart Router (Local Jev)</h3>
                      <p>Learns from your saved chat outcomes in this repo so routine prompts can stay free on your Mac.</p>
                    </div>
                  </div>

                  {/* Mode Picker */}
                  <div className="sv2-mode-grid">
                    {(
                      [
                        {
                          id: 'off' as ClassifierEngine,
                          title: 'Rules Only',
                          desc: 'Your rules pick the model. Classifier is off.',
                          active: !classifierStatus || classifierStatus.engine === 'off',
                          disabled: false,
                        },
                        {
                          id: 'embed-prototype' as ClassifierEngine,
                          title: 'Practice Mode',
                          desc: 'Compares suggestions in the background. Routes stay unchanged.',
                          active: classifierStatus?.engine === 'embed-prototype' && classifierStatus?.mode !== 'active',
                          disabled: Boolean(classifierStatus && !classifierStatus.engines.find((e) => e.id === 'embed-prototype')?.available),
                        },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`sv2-mode-card ${m.active ? 'active' : ''}`}
                        disabled={m.disabled}
                        onClick={async () => {
                          const res = await liveRyleClient.saveSettings({ classifierEngine: m.id, classifierMode: 'shadow' });
                          if (res.ok) {
                            setSettings(res.settings);
                            setNotice({ text: `Smart Router set to ${m.title}.` });
                            await refreshLive();
                          } else {
                            setNotice({ text: 'Start Ryle daemon to save Smart Router settings.', isError: true });
                          }
                        }}
                      >
                        <div className="sv2-card-title">{m.title}</div>
                        <div className="sv2-card-sub">{m.desc}</div>
                      </button>
                    ))}

                    <div className={`sv2-mode-card ${classifierStatus?.mode === 'active' ? 'active' : 'locked'}`}>
                      <div className="sv2-card-title">
                        Auto (Active)
                        {classifierStatus?.mode !== 'active' && <span className="sv2-tag">Locked</span>}
                      </div>
                      <div className="sv2-card-sub">
                        Unlocks only after calibration passes on real traffic in this repo.
                      </div>
                    </div>
                  </div>

                  {/* Honest Progress Meter */}
                  <div className="sv2-card">
                    <div className="sv2-card-row">
                      <div>
                        <div className="sv2-card-title">
                          {trafficCount} of {requiredCount} real traffic examples in {workspaceName}
                        </div>
                        <div className="sv2-card-sub">
                          Save real chat turns with + Save Outcome and run paired Evals Shootouts to collect examples.
                        </div>
                      </div>
                    </div>
                    <div className="sv2-progress-track">
                      <div className="sv2-progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                    <div className="sv2-btn-row">
                      <button type="button" className="sv2-secondary-btn" onClick={() => onNavigateTab?.('evals')}>
                        Open Evals
                      </button>
                      <button
                        type="button"
                        className="sv2-secondary-btn"
                        disabled={calibrating}
                        onClick={async () => {
                          setCalibrating(true);
                          const res = await liveRyleClient.classifierCalibrate({
                            workspaceId,
                            windowDays: 30,
                            lambdaUsdPerMs: '0',
                            latencyBudgetMs: 15000,
                          });
                          setLastCalibrate(res);
                          setCalibrating(false);
                          setNotice({
                            text: res.promoted
                              ? `Calibration passed and promoted head (audit n=${res.counts.auditN}).`
                              : 'Calibration stayed in Practice Mode. More independent real chat examples are needed.',
                            isError: res.status === 'failed',
                          });
                          await refreshLive();
                        }}
                      >
                        {calibrating ? 'Checking...' : 'Run Calibration'}
                      </button>
                      <button
                        type="button"
                        className="sv2-link-btn"
                        onClick={() => setShowRouterDetails((v) => !v)}
                      >
                        {showRouterDetails ? 'Hide details' : 'Technical details'}
                      </button>
                    </div>

                    {showRouterDetails && (
                      <div className="sv2-tech-details">
                        <span>Audit n={classifierStatus?.counts.auditN ?? 0}</span>
                        <span>Brier: {classifierStatus?.valBrier != null ? classifierStatus.valBrier.toFixed(3) : 'uncalibrated'}</span>
                        <span>ECE: {classifierStatus?.valEce != null ? classifierStatus.valEce.toFixed(3) : 'uncalibrated'}</span>
                        <span>Key: {classifierStatus?.keyBackend ?? 'ephemeral'}</span>
                        {lastCalibrate && lastCalibrate.failedGates.length > 0 && (
                          <span>Held gates: {lastCalibrate.failedGates.join(', ')}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* DRAGGABLE SPLITTER */}
        {!expandMap && (
          <div
            className="sv2-splitter"
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize"
            onMouseDown={startSplitDrag}
          />
        )}

        {/* RIGHT PANE: LIVE MAP | COST VS QUALITY */}
        <section className="sv2-right" style={{ width: expandMap ? '100%' : `${100 - splitPct}%` }}>
          <div className="sv2-right-head">
            <div className="sv2-seg">
              <button type="button" className={rightTab === 'map' ? 'active' : ''} onClick={() => setRightTab('map')}>
                Live Map
              </button>
              <button type="button" className={rightTab === 'pareto' ? 'active' : ''} onClick={() => setRightTab('pareto')}>
                Cost vs Quality
              </button>
            </div>

            <div className="sv2-right-controls">
              {rightTab === 'map' && (
                <div className="sv2-seg">
                  <button type="button" className={focusSelected ? 'active' : ''} onClick={() => setFocusSelected(true)}>
                    Focus
                  </button>
                  <button type="button" className={!focusSelected ? 'active' : ''} onClick={() => setFocusSelected(false)}>
                    All
                  </button>
                </div>
              )}
              <button type="button" className="sv2-secondary-btn sm" onClick={() => setExpandMap((v) => !v)}>
                {expandMap ? 'Split View' : 'Expand'}
              </button>
            </div>
          </div>

          {rightTab === 'map' ? (
            <div className="sv2-map-wrap">
              {/* Quick prompt chips */}
              <div className="sv2-try-strip">
                <span>Try:</span>
                {QUICK_PROMPTS.map((q) => (
                  <button key={q} type="button" className="sv2-chip sm" onClick={() => setDryPrompt(q)}>
                    {q}
                  </button>
                ))}
              </div>

              {/* 4-Tier Synchronized Topology */}
              <div className="sv2-map-stage" ref={mapStageRef}>
                <svg className="sv2-wire-svg" aria-hidden="true">
                  {wires.map((w) => (
                    <path
                      key={w.id}
                      d={w.d}
                      className={`sv2-wire ${w.tone}`}
                      onMouseEnter={() => setHoveredWire(w.note)}
                      onMouseLeave={() => setHoveredWire(null)}
                    >
                      <title>{w.note}</title>
                    </path>
                  ))}
                </svg>

                {/* Tier 1: Active Repo */}
                <div className="sv2-tier">
                  <div className="sv2-tier-label">1. Active Repo</div>
                  <div className="sv2-tier-nodes">
                    <button
                      type="button"
                      ref={(el) => { nodeRefs.current[`repo:${workspaceId}`] = el; }}
                      className="sv2-node active"
                      onClick={() => setSection('repos')}
                    >
                      <div className="sv2-node-title">{workspaceName}</div>
                      <div className="sv2-node-sub">{realm === 'work' ? 'Work realm' : 'Personal realm'}</div>
                    </button>
                  </div>
                </div>

                {/* Tier 2: Router */}
                <div className="sv2-tier">
                  <div className="sv2-tier-label">2. Router</div>
                  <div className="sv2-tier-nodes">
                    <button
                      type="button"
                      ref={(el) => { nodeRefs.current['router:main'] = el; }}
                      className={`sv2-node ${section === 'router' || isDryTracing ? 'active' : ''}`}
                      onClick={() => setSection('router')}
                    >
                      <div className="sv2-node-title">{routerModeLabel}</div>
                      <div className="sv2-node-sub">{trafficCount} / {requiredCount} real traffic</div>
                    </button>
                  </div>
                </div>

                {/* Tier 3: Harnesses */}
                <div className="sv2-tier">
                  <div className="sv2-tier-label">3. Harnesses</div>
                  <div className="sv2-tier-nodes">
                    {mapHarnesses.map((h) => {
                      const isWinner = mapWinnerId === h.id;
                      const dimmed = focusSelected && !isWinner;
                      return (
                        <button
                          key={h.id}
                          type="button"
                          ref={(el) => { nodeRefs.current[`har:${h.id}`] = el; }}
                          className={`sv2-node ${isWinner ? 'active' : ''} ${dimmed || h.enabled === false ? 'dim' : ''}`}
                          onClick={() => {
                            setSelectedHarnessId(h.id);
                            setSection('harnesses');
                          }}
                        >
                          <div className="sv2-node-title">{h.name || h.id}</div>
                          <div className="sv2-node-sub">
                            {h.enabled === false ? 'Off' : modelInfo(h.primaryId).shortLabel}
                          </div>
                        </button>
                      );
                    })}
                    {isDryTracing && dryResult?.selected?.harnessId === 'local-fallback' && (
                      <div className="sv2-node active">
                        <div className="sv2-node-title">Local Fallback</div>
                        <div className="sv2-node-sub">All harnesses off · No tools</div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Tier 4: MCP Tools */}
                <div className="sv2-tier">
                  <div className="sv2-tier-label">4. Workspace MCP Tools</div>
                  <div className="sv2-tier-nodes">
                    {allWorkspaceTools.length === 0 ? (
                      <button
                        type="button"
                        className="sv2-node empty"
                        onClick={() => setSection('skills')}
                      >
                        <div className="sv2-node-title">No MCP tools connected</div>
                        <div className="sv2-node-sub">Click to open Connections or Market</div>
                      </button>
                    ) : (
                      allWorkspaceTools.map((tool) => {
                        const targetHar = harnesses.find((h) => h.id === mapWinnerId) ?? selectedHarness;
                        const bound = targetHar ? isToolBound(targetHar, tool.serverName, tool.toolName) : false;
                        const isWrite = tool.safetyPosture === 'ask_before_write' || tool.safetyPosture === 'full';
                        return (
                          <button
                            key={`${tool.serverName}::${tool.toolName}`}
                            type="button"
                            ref={(el) => { nodeRefs.current[`tool:${tool.serverName}::${tool.toolName}`] = el; }}
                            className={`sv2-node ${bound ? (isWrite ? 'warn' : 'active') : 'dim'}`}
                            onClick={() => setSection('skills')}
                          >
                            <div className="sv2-node-title">{tool.toolName}</div>
                            <div className="sv2-node-sub">{postureLabel(tool.safetyPosture)}</div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Bottom Honest Summary Bar */}
              <div className="sv2-map-footer">
                {hoveredWire ? (
                  <span>{hoveredWire}</span>
                ) : isDryTracing && dryResult ? (
                  <>
                    <span className="sv2-tag">Preview · Nothing dispatched</span>
                    <span>{dryResult.plainSummary || dryResult.reason || 'Preview complete.'}</span>
                  </>
                ) : (
                  <span>
                    {selectedHarness
                      ? `${selectedHarness.name || selectedHarness.id}: ${flowSummaryLine(selectedHarness)}`
                      : 'Select any node to edit, or type a prompt above to trace live routing.'}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="sv2-pareto-wrap">
              <div className="sv2-sec-head">
                <div>
                  <h3>Cost vs Quality</h3>
                  <p>Real matched evaluations in {workspaceName}. Models need at least 5 shared cases with recorded costs to compare.</p>
                </div>
              </div>
              <ParetoFrontierChart
                points={paretoData?.points ?? []}
                unmatched={paretoData?.unmatched ?? []}
                windowDays={paretoData?.windowDays ?? 90}
                cohortId={paretoData?.cohortId ?? null}
                onRunShootout={() => onNavigateTab?.('evals')}
              />
            </div>
          )}
        </section>
      </div>

      {/* + New Harness Template Modal */}
      {newModalOpen && (
        <div className="sv2-modal-backdrop" onClick={() => setNewModalOpen(false)}>
          <form className="sv2-modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void handleCreateFromTemplate(e)}>
            <div className="sv2-card-row">
              <h3>New Harness</h3>
              <button type="button" className="sv2-link-btn" onClick={() => setNewModalOpen(false)}>Close</button>
            </div>

            <div className="sv2-tpl-grid">
              {HARNESS_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className={`sv2-mode-card ${tplId === tpl.id ? 'active' : ''}`}
                  onClick={() => {
                    setTplId(tpl.id);
                    setNewName(tpl.title);
                  }}
                >
                  <div className="sv2-card-title">{tpl.title}</div>
                  <div className="sv2-card-sub">{tpl.desc}</div>
                </button>
              ))}
            </div>

            <div className="sv2-field-group">
              <span className="sv2-label">Name</span>
              <input
                className="sv2-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Harness name"
              />
            </div>

            <div className="sv2-field-group">
              <span className="sv2-label">Repos to include</span>
              <div className="sv2-chip-row">
                {effectiveWorkspaces.map((ws) => {
                  const active = newScopes.includes(ws.id);
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      className={`sv2-chip ${active ? 'active' : ''}`}
                      onClick={() =>
                        setNewScopes((prev) => (prev.includes(ws.id) ? prev.filter((id) => id !== ws.id) : [...prev, ws.id]))
                      }
                    >
                      {ws.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sv2-modal-foot">
              <button type="button" className="sv2-secondary-btn" onClick={() => setNewModalOpen(false)}>Cancel</button>
              <button type="submit" className="sv2-primary-btn" disabled={saving}>Create Harness</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
