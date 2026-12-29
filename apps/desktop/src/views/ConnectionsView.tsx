import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandLogo, inferBrand, type BrandId } from '../components/icons/BrandLogos';
import {
  liveRyleClient,
  type CliProbeInfo,
  type CliTestResult,
  type McpCallResult,
  type McpGrantInfo,
  type SecretEntryInfo,
} from '../transport/liveClient';
import type { LocalToolInfo, NavTab, RealmId, RealmSettings, SavedHarnessConfig } from '../transport/types';

export type ConnSection = 'models' | 'mcp' | 'secrets' | 'tools';

interface RuntimeMeta {
  id: 'ollama' | 'claude' | 'agy' | 'codex';
  name: string;
  brand: BrandId;
  badge: string;
  loginCmd: string;
  loginNote: string;
  providerIds: string[];
}

const RUNTIMES: RuntimeMeta[] = [
  {
    id: 'ollama',
    name: 'Ollama Local',
    brand: 'ollama',
    badge: 'Local',
    loginCmd: 'brew services start ollama',
    loginNote: 'Runs locally on this Mac at $0.00. Nothing leaves your machine.',
    providerIds: ['local-ollama'],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    brand: 'claude',
    badge: 'CLI Sub',
    loginCmd: 'claude auth login',
    loginNote: 'Uses your signed-in Claude CLI subscription.',
    providerIds: ['claude-opus-5-6', 'claude-sonnet-4-6'],
  },
  {
    id: 'agy',
    name: 'Antigravity',
    brand: 'antigravity',
    badge: 'CLI Sub',
    loginCmd: 'agy usage',
    loginNote: 'Uses your signed-in Antigravity / Gemini CLI subscription (checked via agy usage).',
    providerIds: ['gemini-4-neon', 'gemini-4-carbon'],
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    brand: 'openai',
    badge: 'CLI Sub',
    loginCmd: 'codex login',
    loginNote: 'Uses your signed-in Codex CLI subscription (CLI default model).',
    providerIds: ['gpt-6.3-astra'],
  },
];

const QUICK_OLLAMA_TAGS = ['qwen2.5-coder:14b', 'nomic-embed-text'];

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatCheckedAgo(ts: number | null): string {
  if (!ts) return 'Not checked';
  const secs = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (secs < 10) return 'Just now';
  if (secs < 60) return `${secs}s ago`;
  return `${Math.round(secs / 60)}m ago`;
}

function friendlyError(err: string | undefined, fallback: string): string {
  if (!err) return fallback;
  if (err.startsWith('REVISION_CONFLICT')) return 'Changed elsewhere. Reloaded latest server state.';
  if (err.includes('stdio_credentials_unsupported')) {
    return 'This version cannot supply Keychain credentials to local stdio MCP servers.';
  }
  return err;
}

function hasUnsafeSecretChars(val: string): string | null {
  if (!val) return 'Secret value cannot be empty.';
  if (val.length > 3800) return 'Secret value is too long (max 3800 characters).';
  for (let i = 0; i < val.length; i += 1) {
    const code = val.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return 'Secrets must be a single line of plain printable ASCII characters (no line breaks or emoji).';
    }
  }
  return null;
}

export interface ConnectionsViewProps {
  realm: RealmId;
  workspaceId: string;
  workspaceName: string;
  ollamaModels: string[];
  savedHarnesses: SavedHarnessConfig[];
  initialSection?: ConnSection;
  onNavigateTab: (tab: NavTab) => void;
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  realm,
  workspaceId,
  workspaceName,
  ollamaModels,
  savedHarnesses,
  initialSection = 'models',
  onNavigateTab,
}) => {
  const [section, setSection] = useState<ConnSection>(initialSection);
  const [splitPct, setSplitPct] = useState(52);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  // Generation guard: discard late replies after workspace/realm switch
  const genRef = useRef(0);
  const probedOnceRef = useRef(false);

  // 4. Local Tools state (non-executing PATH lookup only)
  const [localTools, setLocalTools] = useState<LocalToolInfo[]>([]);
  const [toolsState, setToolsState] = useState<'idle' | 'loading' | 'ready' | 'offline' | 'error'>('idle');
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [toolsCheckedAt, setToolsCheckedAt] = useState<number | null>(null);
  const [selectedToolId, setSelectedToolId] = useState<LocalToolInfo['id']>('poppler');
  const [copiedToolCmd, setCopiedToolCmd] = useState<string | null>(null);

  // 1. Models & CLIs state
  const [selectedRuntimeId, setSelectedRuntimeId] = useState<RuntimeMeta['id']>('ollama');
  const [probeMap, setProbeMap] = useState<Record<string, CliProbeInfo> | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [settings, setSettings] = useState<RealmSettings | null>(null);
  const [pullTag, setPullTag] = useState('qwen2.5-coder:14b');
  const [pullState, setPullState] = useState<{
    model: string;
    status: string;
    completedBytes: number | null;
    totalBytes: number | null;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [testResults, setTestResults] = useState<Partial<Record<RuntimeMeta['id'], CliTestResult>>>({});
  const [testingRuntime, setTestingRuntime] = useState<RuntimeMeta['id'] | 'all' | null>(null);

  // 2. MCP Servers state
  const [grants, setGrants] = useState<McpGrantInfo[]>([]);
  const [mcpStats, setMcpStats] = useState<Record<string, { allow: number; deny: number }>>({});
  const [staleBindings, setStaleBindings] = useState<Array<{ harnessId: string; serverName: string; toolName: string }>>([]);
  const [grantsState, setGrantsState] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [selectedGrantName, setSelectedGrantName] = useState<string | null>(null);
  const [creatingMcp, setCreatingMcp] = useState(false);

  // MCP Draft / Inspector state
  const [draftName, setDraftName] = useState('');
  const [draftTransport, setDraftTransport] = useState<'stdio' | 'http'>('stdio');
  const [draftEndpoint, setDraftEndpoint] = useState('');
  const [draftTokenKey, setDraftTokenKey] = useState('');
  const [draftTools, setDraftTools] = useState<string[]>([]);
  const [probeNote, setProbeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [discovered, setDiscovered] = useState<Array<{ name: string; description: string; hygieneStatus: string; quarantined: boolean }>>([]);
  const [discovering, setDiscovering] = useState(false);
  const [savingMcp, setSavingMcp] = useState(false);
  const [confirmDeleteMcp, setConfirmDeleteMcp] = useState(false);

  // MCP Runner state
  const [runnerTool, setRunnerTool] = useState('');
  const [runnerArgs, setRunnerArgs] = useState('{}');
  const [runnerBusy, setRunnerBusy] = useState(false);
  const [runnerRes, setRunnerRes] = useState<McpCallResult | null>(null);

  // 3. Secrets state
  const [secrets, setSecrets] = useState<SecretEntryInfo[]>([]);
  const [secretsBackend, setSecretsBackend] = useState<'macOS Keychain' | 'unavailable'>('unavailable');
  const [unverifiedSecrets, setUnverifiedSecrets] = useState(0);
  const [secretsState, setSecretsState] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const [secretsError, setSecretsError] = useState<string | null>(null);
  const [selectedSecretKey, setSelectedSecretKey] = useState<string | null>(null);
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [rotateVal, setRotateVal] = useState('');
  const [savingSecret, setSavingSecret] = useState(false);
  const [confirmDeleteSecret, setConfirmDeleteSecret] = useState(false);

  const loadGrants = useCallback(async (gen: number) => {
    setGrantsState('loading');
    setGrantsError(null);
    const res = await liveRyleClient.listMcpGrants(workspaceId);
    if (gen !== genRef.current) return;
    if (!res.ok) {
      setGrantsState(liveRyleClient.isLive ? 'error' : 'offline');
      setGrantsError(res.error || 'Could not load MCP servers.');
      return;
    }
    setGrants(res.grants);
    setMcpStats(res.stats);
    setStaleBindings(res.staleBindings ?? []);
    setGrantsState('ready');
    setSelectedGrantName((prev) => {
      if (prev && res.grants.some((g) => g.name === prev)) return prev;
      return res.grants[0]?.name ?? null;
    });
  }, [workspaceId]);

  const loadSecrets = useCallback(async (gen: number) => {
    setSecretsState('loading');
    setSecretsError(null);
    const res = await liveRyleClient.listSecrets(workspaceId);
    if (gen !== genRef.current) return;
    if (!res.ok) {
      setSecretsState(liveRyleClient.isLive ? 'error' : 'offline');
      setSecretsError(res.error || 'Could not load Keychain secrets.');
      return;
    }
    setSecrets(res.secrets);
    setSecretsBackend(res.backend);
    setUnverifiedSecrets(res.unverifiedCount);
    setSecretsState('ready');
    setSelectedSecretKey((prev) => {
      if (prev && res.secrets.some((s) => s.key === prev)) return prev;
      return res.secrets[0]?.key ?? null;
    });
  }, [workspaceId]);

  const runCliProbe = useCallback(async (gen?: number) => {
    const activeGen = gen ?? genRef.current;
    setProbing(true);
    setProbeError(null);
    const res = await liveRyleClient.probeClisWithMeta();
    if (activeGen !== genRef.current) return;
    setProbing(false);
    if (!res.ok) {
      setProbeError(res.error || 'Could not probe local CLIs.');
      return;
    }
    setProbeMap(res.clis);
    setCheckedAt(res.checkedAt);
  }, []);

  const loadLocalTools = useCallback(async (gen?: number) => {
    const activeGen = gen ?? genRef.current;
    setToolsState('loading');
    setToolsError(null);
    const res = await liveRyleClient.listLocalTools(realm);
    if (activeGen !== genRef.current) return;
    if (!res.ok) {
      setToolsState(liveRyleClient.isLive ? 'error' : 'offline');
      setToolsError(res.error || 'Could not check local tools on PATH.');
      return;
    }
    setLocalTools(res.tools);
    setToolsCheckedAt(res.checkedAt);
    setToolsState('ready');
    setSelectedToolId((prev) => (res.tools.some((t) => t.id === prev) ? prev : res.tools[0]?.id ?? 'poppler'));
  }, [realm]);

  useEffect(() => {
    const gen = ++genRef.current;
    probedOnceRef.current = false;
    void loadGrants(gen);
    void loadSecrets(gen);
    void liveRyleClient.getSettings().then((st) => {
      if (gen === genRef.current && st.ok) setSettings(st.settings);
    });
    return () => {
      genRef.current += 1;
    };
  }, [realm, workspaceId, loadGrants, loadSecrets]);

  // Gate CLI probe strictly to Models tab so opening Local Tools executes zero processes
  useEffect(() => {
    const gen = genRef.current;
    if (section === 'models' && !probedOnceRef.current) {
      probedOnceRef.current = true;
      void runCliProbe(gen);
    } else if (section === 'tools') {
      void loadLocalTools(gen);
    }
  }, [section, realm, workspaceId, runCliProbe, loadLocalTools]);

  // Keyboard shortcuts 1-4
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '1') setSection('models');
      else if (e.key === '2') setSection('mcp');
      else if (e.key === '3') setSection('secrets');
      else if (e.key === '4') setSection('tools');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Poll Ollama download strictly while status === 'pulling'
  useEffect(() => {
    if (!pullState || pullState.status !== 'pulling') return;
    const gen = genRef.current;
    const timer = window.setTimeout(async () => {
      const res = await liveRyleClient.pullOllamaModel(pullState.model);
      if (gen !== genRef.current) return;
      setPullState({
        model: res.model,
        status: res.status,
        completedBytes: res.completedBytes ?? null,
        totalBytes: res.totalBytes ?? null,
      });
      if (res.status === 'success' || res.status === 'already_installed') {
        setNotice({ text: `Ollama model ${res.model} is installed on this Mac.` });
        void runCliProbe(gen);
      } else if (res.status !== 'pulling' && !res.ok) {
        setNotice({ text: res.status || 'Model download failed.', isError: true });
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [pullState, runCliProbe]);

  const selectedGrant = useMemo(
    () => (creatingMcp ? null : grants.find((g) => g.name === selectedGrantName) ?? null),
    [creatingMcp, grants, selectedGrantName]
  );

  // Sync draft editor when selecting an existing grant
  useEffect(() => {
    setProbeNote(null);
    setDiscovered([]);
    setConfirmDeleteMcp(false);
    setRunnerRes(null);
    if (selectedGrant) {
      setDraftName(selectedGrant.name);
      setDraftTransport(selectedGrant.transport);
      setDraftEndpoint(selectedGrant.endpoint);
      setDraftTokenKey(selectedGrant.transport === 'http' ? selectedGrant.tokenSecretKey || '' : '');
      setDraftTools([...selectedGrant.allowedTools]);
      setRunnerTool(selectedGrant.allowedTools[0] ?? '');
      setRunnerArgs('{}');
    } else if (creatingMcp) {
      setDraftName('');
      setDraftTransport('stdio');
      setDraftEndpoint('');
      setDraftTokenKey('');
      setDraftTools([]);
      setRunnerTool('');
      setRunnerArgs('{}');
    }
  }, [selectedGrant, creatingMcp]);

  const selectedSecret = useMemo(
    () => secrets.find((s) => s.key === selectedSecretKey) ?? null,
    [secrets, selectedSecretKey]
  );

  useEffect(() => {
    setRotateVal('');
    setConfirmDeleteSecret(false);
  }, [selectedSecretKey]);

  const liveOllamaModels = useMemo(() => {
    const probed = probeMap?.ollama?.models;
    if (Array.isArray(probed)) return probed;
    return ollamaModels;
  }, [probeMap, ollamaModels]);

  const runtimeStatus = (rt: RuntimeMeta): { dot: 'pass' | 'warn' | 'muted'; label: string; detail: string } => {
    if (!probeMap) {
      return { dot: 'muted', label: probing ? 'Checking...' : 'Unchecked', detail: probeError || rt.loginNote };
    }
    const p = probeMap[rt.id];
    if (!p) return { dot: 'muted', label: 'Unchecked', detail: rt.loginNote };
    if (rt.id === 'ollama') {
      return p.running
        ? { dot: 'pass', label: `Live · ${p.models?.length ?? 0} models`, detail: p.authDetail || rt.loginNote }
        : { dot: 'muted', label: 'Stopped', detail: 'Start Ollama on this Mac to run local models.' };
    }
    if (!p.installed) return { dot: 'muted', label: 'Not installed', detail: p.authDetail || `${rt.name} CLI not found.` };
    if (p.authStatus === 'signed_in') return { dot: 'pass', label: 'Signed in', detail: p.authDetail || p.version };
    if (p.authStatus === 'signed_out') return { dot: 'warn', label: 'Sign in needed', detail: p.authDetail || `Run ${rt.loginCmd} in Terminal.` };
    return { dot: 'warn', label: 'Installed · Sign-in unverified', detail: p.authDetail || rt.loginNote };
  };

  const handleToggleRealmSetting = async (patch: Partial<RealmSettings>, label: string) => {
    const res = await liveRyleClient.saveSettings(patch);
    if (!res.ok) {
      setNotice({ text: 'Could not save realm setting (daemon offline or rejected).', isError: true });
      return;
    }
    setSettings(res.settings);
    setNotice({ text: label });
  };

  const runLivePing = async (rtId: RuntimeMeta['id']) => {
    const activeGen = genRef.current;
    setTestingRuntime(rtId);
    const res = await liveRyleClient.testCliRuntime(rtId);
    if (activeGen !== genRef.current) return;
    setTestingRuntime(null);
    setTestResults((prev) => ({ ...prev, [rtId]: res }));
    if (res.ok) {
      setNotice({ text: `${rtId} live ping verified (${res.modelId} in ${(res.latencyMs / 1000).toFixed(1)}s).` });
      void runCliProbe(activeGen);
    } else if (res.error) {
      setNotice({ text: `${rtId}: ${res.error}`, isError: true });
    }
  };

  const runTestAllLive = async () => {
    const activeGen = genRef.current;
    setTestingRuntime('all');
    const entries = await Promise.all(
      RUNTIMES.map(async (rt) => [rt.id, await liveRyleClient.testCliRuntime(rt.id)] as const)
    );
    if (activeGen !== genRef.current) return;
    setTestingRuntime(null);
    const next: Partial<Record<RuntimeMeta['id'], CliTestResult>> = {};
    let passed = 0;
    for (const [id, res] of entries) {
      next[id] = res;
      if (res.ok) passed += 1;
    }
    setTestResults((prev) => ({ ...prev, ...next }));
    setNotice({
      text: `Live ping proof finished: ${passed}/${RUNTIMES.length} runtimes responded live.`,
      isError: passed === 0,
    });
    if (passed > 0) void runCliProbe(activeGen);
  };

  const handleStartPull = async (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    setPullTag(clean);
    const res = await liveRyleClient.pullOllamaModel(clean);
    setPullState({
      model: res.model,
      status: res.status,
      completedBytes: res.completedBytes ?? null,
      totalBytes: res.totalBytes ?? null,
    });
    if (!res.ok) {
      setNotice({ text: res.status || 'Download could not start.', isError: true });
    } else if (res.status === 'already_installed' || res.status === 'success') {
      setNotice({ text: `${res.model} is already ready on this Mac.` });
      void runCliProbe();
    }
  };

  const handleValidateMcp = async () => {
    const ep = draftEndpoint.trim();
    if (!ep) {
      setProbeNote({ ok: false, text: 'Enter a command or HTTPS URL first.' });
      return;
    }
    const res = await liveRyleClient.probeMcp(
      draftTransport,
      draftName.trim() || 'draft-mcp',
      ep,
      false,
      workspaceId,
      false,
      draftTransport === 'http' ? draftTokenKey.trim().toUpperCase() : ''
    );
    const label =
      res.status === 'url_valid'
        ? 'URL validated (does not contact the server).'
        : res.status === 'connectivity_ok'
          ? 'Runner found on this Mac (does not start the server).'
          : res.note;
    setProbeNote({ ok: res.ok, text: label });
  };

  const handleSaveGrant = async (opts?: { approveDiscovery?: boolean; capability?: 'disabled' | 'write_gated' }) => {
    const name = (selectedGrant?.name || draftName).trim();
    const ep = draftEndpoint.trim();
    if (!name || !ep) {
      setNotice({ text: 'Server name and command/URL are required.', isError: true });
      return null;
    }
    setSavingMcp(true);
    try {
      const destChanged = Boolean(
        selectedGrant &&
          (selectedGrant.transport !== draftTransport ||
            selectedGrant.endpoint !== ep ||
            (draftTransport === 'http' ? draftTokenKey.trim().toUpperCase() : '') !== (selectedGrant.tokenSecretKey || ''))
      );
      const res = await liveRyleClient.saveMcpGrant({
        workspaceId,
        name,
        transport: draftTransport,
        endpoint: ep,
        capability: opts?.capability ?? (selectedGrant ? selectedGrant.capability : 'disabled'),
        allowedTools: destChanged ? [] : draftTools,
        tokenSecretKey: draftTransport === 'http' ? (draftTokenKey.trim().toUpperCase() || null) : null,
        approveDiscovery: opts?.approveDiscovery,
        expectedRev: selectedGrant?.revision,
      });
      if (!res.ok) {
        const msg = friendlyError(res.error, 'Could not save MCP server.');
        setNotice({ text: msg, isError: true });
        if (res.error?.startsWith('REVISION_CONFLICT')) void loadGrants(genRef.current);
        return null;
      }
      setCreatingMcp(false);
      setSelectedGrantName(name);
      await loadGrants(genRef.current);
      if (res.serverChanged) {
        setNotice({ text: `Saved "${name}". Destination changed, so approval and tools were reset.` });
      } else if (!opts?.approveDiscovery) {
        setNotice({ text: `Saved "${name}".` });
      }
      return res.grant ?? null;
    } finally {
      setSavingMcp(false);
    }
  };

  const handleDiscoverTools = async () => {
    const saved = await handleSaveGrant({ approveDiscovery: true });
    if (!saved) return;
    setDiscovering(true);
    setProbeNote(null);
    try {
      const res = await liveRyleClient.listMcpTools(
        workspaceId,
        saved.transport,
        saved.endpoint,
        saved.transport === 'http' ? saved.tokenSecretKey || '' : ''
      );
      if (!res.ok) {
        setProbeNote({ ok: false, text: friendlyError(res.note, 'Tool discovery failed.') });
        return;
      }
      setDiscovered(res.tools ?? []);
      setProbeNote({
        ok: true,
        text: `Discovered ${res.tools?.length ?? 0} tool(s). Tick the ones you want to allow, then click Save.`,
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleToggleGrantOnOff = async (g: McpGrantInfo) => {
    const turningOn = g.capability === 'disabled';
    const res = await liveRyleClient.saveMcpGrant({
      workspaceId,
      name: g.name,
      capability: turningOn ? 'write_gated' : 'disabled',
      expectedRev: g.revision,
    });
    if (!res.ok) {
      setNotice({ text: friendlyError(res.error, 'Could not update server.'), isError: true });
      if (res.error?.startsWith('REVISION_CONFLICT')) void loadGrants(genRef.current);
      return;
    }
    await loadGrants(genRef.current);
    setNotice({ text: `${g.name} switched ${turningOn ? 'On' : 'Off'}.` });
  };

  const handleDeleteGrant = async (g: McpGrantInfo) => {
    const res = await liveRyleClient.deleteMcpGrant(workspaceId, g.name, g.revision);
    if (!res.ok) {
      setNotice({ text: friendlyError(res.error, 'Could not delete MCP server.'), isError: true });
      return;
    }
    setConfirmDeleteMcp(false);
    setSelectedGrantName(null);
    await loadGrants(genRef.current);
    setNotice({
      text: `Removed "${g.name}" (${res.voidedProposals} pending ${res.voidedProposals === 1 ? 'approval' : 'approvals'} canceled).`,
    });
  };

  const handleRunTool = async () => {
    if (!selectedGrant || !runnerTool) return;
    let parsed: Record<string, unknown> = {};
    try {
      const v = JSON.parse(runnerArgs || '{}');
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('JSON object required');
      parsed = v as Record<string, unknown>;
    } catch {
      setNotice({ text: 'Tool arguments must be a valid JSON object.', isError: true });
      return;
    }
    setRunnerBusy(true);
    setRunnerRes(null);
    try {
      const res = await liveRyleClient.callMcpTool({
        workspaceId,
        serverName: selectedGrant.name,
        toolName: runnerTool,
        arguments: parsed,
      });
      setRunnerRes(res);
      await loadGrants(genRef.current);
    } finally {
      setRunnerBusy(false);
    }
  };

  const handleSaveSecret = async (keyRaw: string, valueRaw: string, clearCb: () => void) => {
    const key = keyRaw.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) {
      setNotice({ text: 'Secret key must be uppercase letters, numbers, and underscores (e.g. GITHUB_TOKEN).', isError: true });
      return;
    }
    const err = hasUnsafeSecretChars(valueRaw);
    if (err) {
      setNotice({ text: err, isError: true });
      return;
    }
    setSavingSecret(true);
    try {
      const res = await liveRyleClient.sealSecret(workspaceId, key, valueRaw);
      clearCb();
      if (!res.ok || !res.stored) {
        setNotice({ text: res.reason || 'Keychain did not store the secret.', isError: true });
        return;
      }
      await loadSecrets(genRef.current);
      await loadGrants(genRef.current);
      setSelectedSecretKey(key);
      setNotice({ text: `Stored ${key} in macOS Keychain for ${workspaceName}.` });
    } finally {
      setSavingSecret(false);
    }
  };

  const handleDeleteSecret = async (key: string) => {
    const res = await liveRyleClient.deleteSecret(workspaceId, key);
    setConfirmDeleteSecret(false);
    if (!res.ok) {
      setNotice({ text: res.error || `Keychain remove failed (${res.status}).`, isError: true });
      return;
    }
    await loadSecrets(genRef.current);
    await loadGrants(genRef.current);
    setNotice({ text: `Removed ${key} from macOS Keychain.` });
  };

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = e.currentTarget.parentElement as HTMLElement | null;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(36, Math.min(66, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const selectedRuntime = RUNTIMES.find((r) => r.id === selectedRuntimeId) ?? RUNTIMES[0];
  const selectedRuntimeHarnesses = savedHarnesses.filter(
    (h) => selectedRuntime.providerIds.includes(h.primaryId) || selectedRuntime.providerIds.includes(h.backupId)
  );
  const discoveredNames = useMemo(() => {
    const merged = new Set<string>(draftTools);
    for (const d of discovered) {
      if (!d.quarantined) merged.add(d.name);
    }
    return Array.from(merged);
  }, [draftTools, discovered]);

  return (
    <div className="sv2-root">
      {/* Top Bar */}
      <header className="sv2-topbar">
        <div className="sv2-top-title">
          <strong>Connections</strong>
          <span className="sv2-top-scope">
            {realm === 'work' ? 'Work' : 'Personal'} / {workspaceName}
          </span>
        </div>

        <div className="sv2-notice-actions" style={{ marginLeft: 'auto' }}>
          <span className="sv2-hint">{checkedAt ? `Checked ${formatCheckedAgo(checkedAt)}` : 'Not checked'}</span>
          <button
            type="button"
            className="sv2-secondary-btn"
            disabled={probing}
            onClick={() => void runCliProbe()}
          >
            {probing ? 'Checking...' : 'Recheck CLIs'}
          </button>
          <button
            type="button"
            className="sv2-secondary-btn"
            onClick={() => onNavigateTab('appearance')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <BrandLogo brand="tailscale" size={13} />
              Mesh &amp; Security
            </span>
          </button>
          <button
            type="button"
            className="sv2-primary-btn"
            onClick={() => {
              setSection('mcp');
              setCreatingMcp(true);
              setSelectedGrantName(null);
            }}
          >
            + Add MCP Server
          </button>
        </div>
      </header>

      {notice && (
        <div className={`sv2-notice ${notice.isError ? 'error' : ''}`}>
          <span>{notice.text}</span>
          <button type="button" className="sv2-link-btn" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="sv2-split">
        {/* LEFT PANE: 4 CLEAN SECTIONS */}
        <section className="sv2-left" style={{ width: `${splitPct}%` }}>
          <nav className="sv2-step-nav" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} aria-label="Connections sections">
            {(
              [
                { id: 'models', num: '1', label: 'Models & CLIs', meta: `${RUNTIMES.length}` },
                { id: 'mcp', num: '2', label: 'MCP Servers', meta: grantsState === 'ready' ? `${grants.length}` : '-' },
                { id: 'secrets', num: '3', label: 'Secrets', meta: secretsState === 'ready' ? `${secrets.length}` : '-' },
                { id: 'tools', num: '4', label: 'Local Tools', meta: toolsState === 'ready' ? `${localTools.filter((t) => t.found).length}/${localTools.length}` : '5' },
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
            {/* 1. MODELS & CLIS */}
            {section === 'models' && (
              <div className="sv2-section">
                <div className="sv2-sec-head">
                  <div>
                    <h3>Models &amp; CLIs</h3>
                    <p>Local Ollama and signed-in CLI subscriptions installed on this Mac.</p>
                  </div>
                  <div className="sv2-chip-row">
                    <button
                      type="button"
                      className="sv2-secondary-btn sm"
                      disabled={testingRuntime !== null}
                      onClick={() => void runTestAllLive()}
                    >
                      {testingRuntime === 'all' ? 'Pinging all...' : 'Test All Live'}
                    </button>
                  </div>
                </div>

                {/* Compact Realm Policy Strip */}
                <div className="sv2-card">
                  <div className="sv2-card-row">
                    <div>
                      <div className="sv2-card-title">Live Cloud CLIs</div>
                      <div className="sv2-card-sub">Allow harnesses in {realm === 'work' ? 'Work' : 'Personal'} to call signed-in CLIs.</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(settings?.executeLiveCli)}
                      className={`sv2-switch ${settings?.executeLiveCli ? 'on' : ''}`}
                      disabled={!settings}
                      onClick={() =>
                        void handleToggleRealmSetting(
                          { executeLiveCli: !settings?.executeLiveCli },
                          `Live Cloud CLIs switched ${!settings?.executeLiveCli ? 'On' : 'Off'}.`
                        )
                      }
                    />
                  </div>
                  <div className="sv2-field-group" style={{ paddingBottom: 0 }}>
                    <div className="sv2-card-row">
                      <div>
                        <div className="sv2-card-title">Local Models Only</div>
                        <div className="sv2-card-sub">Keep every prompt on this Mac via Ollama.</div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings?.dailySpendCapUsd === 0}
                        className={`sv2-switch ${settings?.dailySpendCapUsd === 0 ? 'on' : ''}`}
                        disabled={!settings}
                        onClick={() =>
                          void handleToggleRealmSetting(
                            { dailySpendCapUsd: settings?.dailySpendCapUsd === 0 ? -1 : 0 },
                            settings?.dailySpendCapUsd === 0 ? 'Cloud models permitted when Live CLIs are on.' : 'Locked to local Ollama models only.'
                          )
                        }
                      />
                    </div>
                  </div>
                </div>

                {/* Runtime Rows */}
                <div className="sv2-list">
                  {RUNTIMES.map((rt) => {
                    const st = runtimeStatus(rt);
                    const isSel = selectedRuntimeId === rt.id;
                    const liveRes = testResults[rt.id];
                    return (
                      <div
                        key={rt.id}
                        className={`sv2-card ${isSel ? 'selected' : ''}`}
                        onClick={() => setSelectedRuntimeId(rt.id)}
                      >
                        <div className="sv2-card-row clickable">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                            <span className="apple-icon-well">
                              <BrandLogo brand={rt.brand} size={18} />
                            </span>
                            <div className="sv2-card-main">
                              <div className="sv2-card-title">
                                <span>{rt.name}</span>
                                <span className="sv2-tag">{rt.badge}</span>
                              </div>
                              <div className="sv2-card-sub">
                                <span className="sv2-ready">
                                  <i className={`sv2-dot ${st.dot}`} />
                                  {st.label}
                                </span>
                              </div>
                            </div>
                          </div>
                          {liveRes ? (
                            <span className={`sv2-tag ${liveRes.ok ? 'tone-pass' : 'tone-warn'}`}>
                              {liveRes.ok ? `Live · ${(liveRes.latencyMs / 1000).toFixed(1)}s` : liveRes.status === 'blocked_local_only' ? 'Local Only' : 'Failed'}
                            </span>
                          ) : (
                            <span className="sv2-hint">Inspect</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. MCP SERVERS */}
            {section === 'mcp' && (
              <div className="sv2-section">
                <div className="sv2-sec-head">
                  <div>
                    <h3>MCP Servers</h3>
                    <p>Workspace-scoped servers in {workspaceName}. Switch On to allowlisted tools only; every chat call still asks for your click.</p>
                  </div>
                  <span className="sv2-tag">Workspace</span>
                </div>

                {grantsState === 'loading' && <div className="sv2-empty"><p>Loading workspace MCP servers...</p></div>}
                {grantsState === 'offline' && <div className="sv2-empty"><p>Daemon offline. Start Ryle to manage MCP servers.</p></div>}
                {grantsState === 'error' && (
                  <div className="sv2-empty">
                    <p>{grantsError || 'Failed to read MCP servers.'}</p>
                    <button type="button" className="sv2-secondary-btn" onClick={() => void loadGrants(genRef.current)}>
                      Retry
                    </button>
                  </div>
                )}

                {grantsState === 'ready' && grants.length === 0 && (
                  <div className="sv2-empty">
                    <p>No MCP servers connected to {workspaceName} yet.</p>
                    <div className="sv2-btn-row">
                      <button
                        type="button"
                        className="sv2-primary-btn sm"
                        onClick={() => {
                          setCreatingMcp(true);
                          setSelectedGrantName(null);
                        }}
                      >
                        + Add MCP Server
                      </button>
                      <button type="button" className="sv2-secondary-btn" onClick={() => onNavigateTab('market')}>
                        Browse Ryle Market
                      </button>
                    </div>
                  </div>
                )}

                {grantsState === 'ready' && grants.length > 0 && (
                  <div className="sv2-list">
                    {grants.map((g) => {
                      const isOn = g.capability !== 'disabled';
                      const isSel = !creatingMcp && selectedGrantName === g.name;
                      const brand = inferBrand(`${g.name} ${g.endpoint}`, 'mcp');
                      const stat = mcpStats[g.name];
                      return (
                        <div
                          key={g.name}
                          className={`sv2-card ${isSel ? 'selected' : ''} ${!isOn ? 'muted' : ''}`}
                          onClick={() => {
                            setCreatingMcp(false);
                            setSelectedGrantName(g.name);
                          }}
                        >
                          <div className="sv2-card-row clickable">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                              <span className="apple-icon-well">
                                <BrandLogo brand={brand} size={18} />
                              </span>
                              <div className="sv2-card-main">
                                <div className="sv2-card-title">
                                  <span>{g.name}</span>
                                  <span className="sv2-tag">{g.transport === 'http' ? 'Streamable HTTP' : 'stdio'}</span>
                                  {g.tokenStatus === 'missing' && <span className="sv2-tag tone-warn">Secret missing</span>}
                                </div>
                                <div className="sv2-card-sub">
                                  {g.allowedTools.length} {g.allowedTools.length === 1 ? 'tool' : 'tools'} allowed
                                  {g.usedBy && g.usedBy.length > 0 ? ` · ${g.usedBy.length} harness${g.usedBy.length === 1 ? '' : 'es'}` : ''}
                                  {stat && (stat.allow > 0 || stat.deny > 0) ? ` · ${stat.allow} ok / ${stat.deny} deny` : ''}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isOn}
                              aria-label={`Toggle ${g.name}`}
                              className={`sv2-switch ${isOn ? 'on' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleGrantOnOff(g);
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {staleBindings.length > 0 && (
                  <div className="sv2-card">
                    <div className="sv2-card-title">Not available in this repo ({staleBindings.length})</div>
                    <div className="sv2-card-sub">
                      These harness tool bindings have no matching grant in {workspaceName}. They may still apply in another repo.
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. SECRETS */}
            {section === 'secrets' && (
              <div className="sv2-section">
                <div className="sv2-sec-head">
                  <div>
                    <h3>Secrets (macOS Keychain)</h3>
                    <p>Write-only Keychain items scoped to {workspaceName}. Values are never shown back in Ryle.</p>
                  </div>
                  <span className="sv2-tag">{secretsBackend}</span>
                </div>

                {/* Inline Add Secret */}
                <form
                  className="sv2-card"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveSecret(newKey, newVal, () => {
                      setNewKey('');
                      setNewVal('');
                    });
                  }}
                >
                  <div className="sv2-field-row">
                    <input
                      className="sv2-input"
                      style={{ flex: 1 }}
                      placeholder="KEY_NAME (e.g. NOTION_TOKEN)"
                      value={newKey}
                      onChange={(e) => setNewKey(e.target.value)}
                    />
                    <input
                      type="password"
                      className="sv2-input"
                      style={{ flex: 1 }}
                      placeholder="Secret value (hidden after save)"
                      value={newVal}
                      onChange={(e) => setNewVal(e.target.value)}
                    />
                    <button type="submit" className="sv2-primary-btn sm" disabled={savingSecret || !newKey.trim() || !newVal}>
                      {savingSecret ? 'Storing...' : 'Store'}
                    </button>
                  </div>
                </form>

                {unverifiedSecrets > 0 && (
                  <div className="sv2-confirm-strip">
                    <span>Some saved secrets ({unverifiedSecrets}) could not be verified while Keychain is locked or unavailable.</span>
                  </div>
                )}

                {secretsState === 'loading' && <div className="sv2-empty"><p>Checking macOS Keychain metadata...</p></div>}
                {secretsState === 'offline' && <div className="sv2-empty"><p>Daemon offline. Start Ryle to manage Keychain secrets.</p></div>}
                {secretsState === 'error' && (
                  <div className="sv2-empty">
                    <p>{secretsError || 'Could not load Keychain secrets.'}</p>
                    <button type="button" className="sv2-secondary-btn" onClick={() => void loadSecrets(genRef.current)}>Retry</button>
                  </div>
                )}

                {secretsState === 'ready' && secrets.length === 0 && (
                  <div className="sv2-empty">
                    <p>No Keychain secrets stored in {workspaceName} yet.</p>
                  </div>
                )}

                {secretsState === 'ready' && secrets.length > 0 && (
                  <div className="sv2-list">
                    {secrets.map((sec) => {
                      const isSel = selectedSecretKey === sec.key;
                      const brand = inferBrand(sec.key, 'ryle');
                      return (
                        <div
                          key={sec.key}
                          className={`sv2-card ${isSel ? 'selected' : ''}`}
                          onClick={() => setSelectedSecretKey(sec.key)}
                        >
                          <div className="sv2-card-row clickable">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                              <span className="apple-icon-well">
                                <BrandLogo brand={brand} size={17} />
                              </span>
                              <div className="sv2-card-main">
                                <div className="sv2-card-title">
                                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>{sec.key}</span>
                                  <span className={`sv2-tag ${sec.status === 'stored' ? 'tone-pass' : 'tone-warn'}`}>
                                    {sec.status === 'stored' ? 'Stored' : sec.status === 'missing' ? 'Missing' : sec.status}
                                  </span>
                                </div>
                                <div className="sv2-card-sub">
                                  {sec.usedBy.length > 0
                                    ? `Used by ${sec.usedBy.map((u) => u.name).join(', ')}`
                                    : 'Hidden in Ryle · macOS Keychain'}
                                </div>
                              </div>
                            </div>
                            <span className="sv2-hint">Inspect</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 4. LOCAL TOOLS (Non-Executing PATH Discovery) */}
            {section === 'tools' && (
              <div className="sv2-section">
                <div className="sv2-sec-head">
                  <div>
                    <h3>Local Tools</h3>
                    <p>Optional command-line tools Ryle looks up on your Mac PATH. Checking starts nothing and never installs packages.</p>
                  </div>
                  <button
                    type="button"
                    className="sv2-secondary-btn sm"
                    onClick={() => void loadLocalTools()}
                  >
                    {toolsState === 'loading' ? 'Checking...' : 'Recheck PATH'}
                  </button>
                </div>

                {toolsState === 'offline' || toolsState === 'error' ? (
                  <div className="sv2-empty">
                    <p>{toolsError || 'Could not inspect local tools on PATH.'}</p>
                  </div>
                ) : (
                  <div className="sv2-list">
                    {localTools.map((tool) => {
                      const isSel = selectedToolId === tool.id;
                      return (
                        <div
                          key={tool.id}
                          className={`sv2-card ${isSel ? 'selected' : ''}`}
                          onClick={() => setSelectedToolId(tool.id)}
                        >
                          <div className="sv2-card-row clickable">
                            <div className="sv2-card-main">
                              <div className="sv2-card-title">
                                <span>{tool.title}</span>
                                <span className="sv2-tag">{tool.usedIn === 'research' ? 'Research' : 'Chat'}</span>
                                <span className={`sv2-tag ${tool.found ? 'tone-pass' : ''}`}>
                                  {tool.found ? 'Found' : 'Not found'}
                                </span>
                              </div>
                              <div className="sv2-card-sub">
                                {tool.missing ? tool.missing : tool.summary}
                              </div>
                            </div>
                            <span className="sv2-hint">Inspect</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        <div className="sv2-splitter" role="separator" aria-orientation="vertical" onMouseDown={startSplitDrag} />

        {/* RIGHT PANE: LIVE CONNECTION INSPECTOR */}
        <section className="sv2-right" style={{ width: `${100 - splitPct}%` }}>
          <div className="sv2-right-head">
            <span className="sv2-label">
              {section === 'models'
                ? 'Model Inspector'
                : section === 'mcp'
                  ? creatingMcp
                    ? 'New MCP Server'
                    : 'MCP Server Inspector'
                  : section === 'secrets'
                    ? 'Secret Inspector'
                    : 'Local Tool Inspector'}
            </span>
            {section === 'tools' && toolsCheckedAt && (
              <span className="sv2-hint">Checked {formatCheckedAgo(toolsCheckedAt)}</span>
            )}
          </div>

          <div className="sv2-left-scroll" style={{ paddingTop: 14 }}>
            {/* RIGHT: MODEL INSPECTOR */}
            {section === 'models' && (
              <div className="sv2-section">
                <div className="sv2-card">
                  <div className="sv2-card-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span className="apple-icon-well">
                        <BrandLogo brand={selectedRuntime.brand} size={22} />
                      </span>
                      <div>
                        <div className="sv2-card-title">{selectedRuntime.name}</div>
                        <div className="sv2-card-sub">{runtimeStatus(selectedRuntime).detail}</div>
                      </div>
                    </div>
                  </div>

                  <div className="sv2-editor">
                    <div className="sv2-field-group">
                      <div className="sv2-field-head">
                        <span className="sv2-label">Runtime Probe</span>
                        <span className="sv2-ready">
                          <i className={`sv2-dot ${runtimeStatus(selectedRuntime).dot}`} />
                          {runtimeStatus(selectedRuntime).label}
                        </span>
                      </div>
                      {probeMap?.[selectedRuntime.id]?.path && (
                        <div className="sv2-card-sub" style={{ fontFamily: 'var(--font-mono)' }}>
                          {probeMap[selectedRuntime.id].path} {probeMap[selectedRuntime.id].version ? `(${probeMap[selectedRuntime.id].version})` : ''}
                        </div>
                      )}
                      <div className="sv2-field-row">
                        <code className="sv2-tag">{selectedRuntime.loginCmd}</code>
                        <button
                          type="button"
                          className="sv2-secondary-btn sm"
                          onClick={() => {
                            void navigator.clipboard?.writeText(selectedRuntime.loginCmd);
                            setCopiedCmd(true);
                            window.setTimeout(() => setCopiedCmd(false), 1200);
                          }}
                        >
                          {copiedCmd ? 'Copied' : 'Copy command'}
                        </button>
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          disabled={testingRuntime !== null}
                          onClick={() => void runLivePing(selectedRuntime.id)}
                        >
                          {testingRuntime === selectedRuntime.id || testingRuntime === 'all'
                            ? 'Testing...'
                            : 'Test Live Ping'}
                        </button>
                      </div>
                      {testResults[selectedRuntime.id] && (() => {
                        const tr = testResults[selectedRuntime.id]!;
                        return (
                          <div
                            className="sv2-card-sub"
                            style={{
                              marginTop: 8,
                              padding: '8px 10px',
                              borderRadius: 8,
                              border: '1px solid var(--border-hairline)',
                              background: 'var(--bg-recessed)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <span className="sv2-ready">
                                <i className={`sv2-dot ${tr.ok ? 'pass' : 'warn'}`} />
                                {tr.ok
                                  ? `Live verified (${tr.modelId})`
                                  : tr.status === 'blocked_local_only'
                                    ? 'Blocked by Local Models Only ($0 cap)'
                                    : tr.status === 'blocked_live_cli_off'
                                      ? 'Blocked by Live Cloud CLIs: Off'
                                      : `Ping failed (${tr.status})`}
                              </span>
                              <span className="sv2-hint" style={{ fontFamily: 'var(--font-mono)' }}>
                                {tr.latencyMs > 0 ? `${(tr.latencyMs / 1000).toFixed(1)}s` : ''}
                              </span>
                            </div>
                            {tr.ok ? (
                              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-primary)' }}>
                                Reply: &quot;{tr.replyPreview || 'OK'}&quot;
                                {tr.inputTokens > 0 || tr.outputTokens > 0
                                  ? ` · ${tr.inputTokens} in / ${tr.outputTokens} out tok`
                                  : ''}
                              </div>
                            ) : (
                              <div style={{ fontSize: 11.5, color: 'var(--ink-body)' }}>
                                {tr.error || 'No response received.'}
                              </div>
                            )}
                            {tr.status === 'blocked_local_only' && (
                              <div>
                                <button
                                  type="button"
                                  className="sv2-secondary-btn sm"
                                  onClick={() =>
                                    void handleToggleRealmSetting(
                                      { dailySpendCapUsd: -1 },
                                      'Local Models Only turned Off. Click Test Live Ping again.'
                                    )
                                  }
                                >
                                  Turn Off Local Models Only
                                </button>
                              </div>
                            )}
                            {tr.status === 'blocked_live_cli_off' && (
                              <div>
                                <button
                                  type="button"
                                  className="sv2-secondary-btn sm"
                                  onClick={() =>
                                    void handleToggleRealmSetting(
                                      { executeLiveCli: true },
                                      'Live Cloud CLIs turned On. Click Test Live Ping again.'
                                    )
                                  }
                                >
                                  Enable Live Cloud CLIs
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {selectedRuntime.id === 'ollama' && (
                      <div className="sv2-field-group">
                        <div className="sv2-field-head">
                          <span className="sv2-label">Installed Local Models</span>
                          <span className="sv2-hint">{liveOllamaModels.length} ready</span>
                        </div>
                        <div className="sv2-chip-row">
                          {liveOllamaModels.length === 0 ? (
                            <span className="sv2-muted-note">No local models detected yet.</span>
                          ) : (
                            liveOllamaModels.map((m) => (
                              <span key={m} className="sv2-chip active">{m}</span>
                            ))
                          )}
                        </div>
                        <form
                          className="sv2-inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleStartPull(pullTag);
                          }}
                        >
                          <input
                            className="sv2-input"
                            value={pullTag}
                            onChange={(e) => setPullTag(e.target.value)}
                            placeholder="Ollama model tag (e.g. qwen2.5-coder:14b)"
                          />
                          <button
                            type="submit"
                            className="sv2-primary-btn sm"
                            disabled={pullState?.status === 'pulling' || !pullTag.trim()}
                          >
                            {pullState?.status === 'pulling' ? 'Pulling...' : 'Pull Model'}
                          </button>
                        </form>
                        <div className="sv2-chip-row">
                          {QUICK_OLLAMA_TAGS.map((t) => (
                            <button key={t} type="button" className="sv2-chip sm" onClick={() => setPullTag(t)}>
                              {t}
                            </button>
                          ))}
                        </div>
                        {pullState && (
                          <div className="sv2-card-sub">
                            {pullState.status === 'pulling'
                              ? `Downloading ${pullState.model}: ${formatBytes(pullState.completedBytes)}${pullState.totalBytes ? ` / ${formatBytes(pullState.totalBytes)}` : ''}`
                              : `${pullState.model}: ${pullState.status}`}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="sv2-field-group">
                      <div className="sv2-field-head">
                        <span className="sv2-label">Configured Harnesses</span>
                        <button type="button" className="sv2-link-btn" onClick={() => onNavigateTab('agents')}>
                          Open Harnesses
                        </button>
                      </div>
                      {selectedRuntimeHarnesses.length === 0 ? (
                        <span className="sv2-muted-note">No saved harnesses currently reference this runtime.</span>
                      ) : (
                        <div className="sv2-chip-row">
                          {selectedRuntimeHarnesses.map((h) => (
                            <span key={h.id} className="sv2-chip">{h.name || h.id}</span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="sv2-field-group">
                      <div className="sv2-field-head">
                        <span className="sv2-label">API Keys &amp; Subscriptions</span>
                        <button type="button" className="sv2-link-btn" onClick={() => setSection('secrets')}>
                          Open Secrets
                        </button>
                      </div>
                      <div className="sv2-card-sub">
                        Chat and Evals dispatch through Ollama or signed-in CLI subscriptions above. Workspace API keys for HTTP MCP servers and Langfuse live in macOS Keychain under 3 Secrets.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* RIGHT: MCP SERVER INSPECTOR */}
            {section === 'mcp' && (
              <div className="sv2-section">
                {!creatingMcp && !selectedGrant ? (
                  <div className="sv2-empty">
                    <p>Select an MCP server on the left or click + Add MCP Server to connect one to {workspaceName}.</p>
                  </div>
                ) : (
                  <div className="sv2-card">
                    <div className="sv2-card-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span className="apple-icon-well">
                          <BrandLogo brand={inferBrand(`${draftName} ${draftEndpoint}`, 'mcp')} size={22} />
                        </span>
                        <div>
                          <div className="sv2-card-title">{creatingMcp ? 'Add MCP Server' : selectedGrant?.name}</div>
                          <div className="sv2-card-sub">
                            {draftTransport === 'stdio'
                              ? 'Local stdio server (runs with your OS user privileges, no credentials passed).'
                              : 'Remote Streamable HTTP server (public HTTPS, pinned destination).'}
                          </div>
                        </div>
                      </div>
                      {selectedGrant?.revision && <span className="sv2-tag">rev {selectedGrant.revision}</span>}
                    </div>

                    <div className="sv2-editor">
                      {creatingMcp && (
                        <div className="sv2-field-group">
                          <span className="sv2-label">Server Name</span>
                          <input
                            className="sv2-input"
                            placeholder="e.g. github-mcp or local-docs"
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                          />
                        </div>
                      )}

                      <div className="sv2-field-group">
                        <div className="sv2-field-head">
                          <span className="sv2-label">Transport &amp; Endpoint</span>
                          <div className="sv2-seg">
                            <button
                              type="button"
                              className={draftTransport === 'stdio' ? 'active' : ''}
                              onClick={() => {
                                setDraftTransport('stdio');
                                setDraftTokenKey('');
                              }}
                            >
                              Local stdio
                            </button>
                            <button
                              type="button"
                              className={draftTransport === 'http' ? 'active' : ''}
                              onClick={() => setDraftTransport('http')}
                            >
                              Streamable HTTP
                            </button>
                          </div>
                        </div>
                        <input
                          className="sv2-input"
                          placeholder={draftTransport === 'stdio' ? 'python3 path/to/server.py' : 'https://mcp.example.com/v1'}
                          value={draftEndpoint}
                          onChange={(e) => setDraftEndpoint(e.target.value)}
                        />
                        {draftTransport === 'http' && (
                          <input
                            className="sv2-input"
                            placeholder="Optional Keychain secret key (e.g. NOTION_TOKEN)"
                            value={draftTokenKey}
                            onChange={(e) => setDraftTokenKey(e.target.value)}
                          />
                        )}
                        <div className="sv2-btn-row">
                          <button type="button" className="sv2-secondary-btn sm" onClick={() => void handleValidateMcp()}>
                            Validate
                          </button>
                          <button
                            type="button"
                            className="sv2-secondary-btn sm"
                            disabled={discovering || savingMcp}
                            onClick={() => void handleDiscoverTools()}
                          >
                            {discovering ? 'Discovering...' : 'Discover Tools'}
                          </button>
                          <button
                            type="button"
                            className="sv2-primary-btn sm"
                            disabled={savingMcp}
                            onClick={() => void handleSaveGrant()}
                          >
                            {savingMcp ? 'Saving...' : 'Save Server'}
                          </button>
                        </div>
                        {probeNote && (
                          <div className="sv2-card-sub" style={{ color: probeNote.ok ? 'var(--ink-primary)' : 'var(--warn)' }}>
                            {probeNote.text}
                          </div>
                        )}
                      </div>

                      {/* Discovered & Allowed Tools */}
                      <div className="sv2-field-group">
                        <div className="sv2-field-head">
                          <span className="sv2-label">Allowed Tools ({draftTools.length})</span>
                          <button type="button" className="sv2-link-btn" onClick={() => onNavigateTab('agents')}>
                            Bind per harness
                          </button>
                        </div>
                        {discovered.some((d) => d.quarantined) && (
                          <div className="sv2-confirm-strip">
                            <span>Blocked quarantined tool descriptions detected by hygiene.py.</span>
                          </div>
                        )}
                        {discoveredNames.length === 0 ? (
                          <span className="sv2-muted-note">Click Discover Tools to inspect and allowlist tools from this server.</span>
                        ) : (
                          <div className="sv2-chip-row">
                            {discoveredNames.map((tname) => {
                              const checked = draftTools.includes(tname);
                              return (
                                <button
                                  key={tname}
                                  type="button"
                                  className={`sv2-chip ${checked ? 'active' : ''}`}
                                  onClick={() =>
                                    setDraftTools((prev) => (prev.includes(tname) ? prev.filter((x) => x !== tname) : [...prev, tname]))
                                  }
                                >
                                  {checked ? '✓ ' : '+ '}
                                  {tname}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Run a tool (honest, never "Sandboxed") */}
                      {selectedGrant && selectedGrant.capability !== 'disabled' && selectedGrant.allowedTools.length > 0 && (
                        <div className="sv2-field-group">
                          <div className="sv2-field-head">
                            <span className="sv2-label">Run a Tool</span>
                            <span className="sv2-hint">Runs with your OS privileges</span>
                          </div>
                          <div className="sv2-inline-form">
                            <select
                              className="sv2-select"
                              value={runnerTool}
                              onChange={(e) => setRunnerTool(e.target.value)}
                            >
                              {selectedGrant.allowedTools.map((t) => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="sv2-secondary-btn"
                              disabled={runnerBusy || !runnerTool}
                              onClick={() => void handleRunTool()}
                            >
                              {runnerBusy ? 'Running...' : 'Run'}
                            </button>
                          </div>
                          <input
                            className="sv2-input"
                            style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                            value={runnerArgs}
                            onChange={(e) => setRunnerArgs(e.target.value)}
                            placeholder='{"key": "value"}'
                          />
                          {runnerRes && (
                            <pre
                              style={{
                                margin: 0,
                                padding: 10,
                                borderRadius: 8,
                                background: 'var(--bg-recessed)',
                                fontFamily: 'var(--font-mono)',
                                fontSize: 11.5,
                                whiteSpace: 'pre-wrap',
                                maxHeight: 150,
                                overflow: 'auto',
                              }}
                            >
                              {runnerRes.output || runnerRes.note}
                            </pre>
                          )}
                        </div>
                      )}

                      {/* Revoke Server */}
                      {selectedGrant && (
                        <div className="sv2-field-group">
                          {confirmDeleteMcp ? (
                            <div className="sv2-confirm-strip">
                              <div>
                                <strong>Revoke {selectedGrant.name}?</strong>
                                <p>
                                  {selectedGrant.usedBy && selectedGrant.usedBy.length > 0
                                    ? `Affects harnesses: ${selectedGrant.usedBy.map((u) => u.name || u.harnessId).join(', ')}. Pending approvals will be canceled.`
                                    : 'Removes this server grant and cancels any pending approvals.'}
                                </p>
                              </div>
                              <div className="sv2-notice-actions">
                                <button type="button" className="sv2-secondary-btn sm" onClick={() => setConfirmDeleteMcp(false)}>Cancel</button>
                                <button type="button" className="sv2-danger-btn" onClick={() => void handleDeleteGrant(selectedGrant)}>Revoke</button>
                              </div>
                            </div>
                          ) : (
                            <div className="sv2-field-row">
                              <span className="sv2-muted-note">
                                {selectedGrant.usedBy && selectedGrant.usedBy.length > 0
                                  ? `Used by: ${selectedGrant.usedBy.map((u) => u.name || u.harnessId).join(', ')}`
                                  : 'Not bound by any harness yet.'}
                              </span>
                              <button type="button" className="sv2-danger-btn" onClick={() => setConfirmDeleteMcp(true)}>
                                Revoke Server
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* RIGHT: SECRET INSPECTOR */}
            {section === 'secrets' && (
              <div className="sv2-section">
                {!selectedSecret ? (
                  <div className="sv2-empty">
                    <p>Select a Keychain secret on the left, or store a new one above.</p>
                  </div>
                ) : (
                  <div className="sv2-card">
                    <div className="sv2-card-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span className="apple-icon-well">
                          <BrandLogo brand={inferBrand(selectedSecret.key, 'ryle')} size={20} />
                        </span>
                        <div>
                          <div className="sv2-card-title" style={{ fontFamily: 'var(--font-mono)' }}>{selectedSecret.key}</div>
                          <div className="sv2-card-sub">
                            Hidden in Ryle · Stored in {secretsBackend}
                            {selectedSecret.updatedAt ? ` · Updated ${selectedSecret.updatedAt.slice(0, 10)}` : ''}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="sv2-editor">
                      <div className="sv2-field-group">
                        <span className="sv2-label">Used By</span>
                        {selectedSecret.usedBy.length === 0 ? (
                          <span className="sv2-muted-note">No MCP server or integration in {workspaceName} references this key.</span>
                        ) : (
                          <div className="sv2-chip-row">
                            {selectedSecret.usedBy.map((u) => (
                              <span key={`${u.kind}-${u.name}`} className="sv2-chip">
                                <BrandLogo brand={inferBrand(u.name, 'mcp')} size={13} />
                                {u.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="sv2-field-group">
                        <span className="sv2-label">Rotate Secret</span>
                        <form
                          className="sv2-inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSaveSecret(selectedSecret.key, rotateVal, () => setRotateVal(''));
                          }}
                        >
                          <input
                            type="password"
                            className="sv2-input"
                            placeholder="Paste new secret value"
                            value={rotateVal}
                            onChange={(e) => setRotateVal(e.target.value)}
                          />
                          <button type="submit" className="sv2-secondary-btn" disabled={savingSecret || !rotateVal}>
                            Rotate
                          </button>
                        </form>
                      </div>

                      <div className="sv2-field-group">
                        {confirmDeleteSecret ? (
                          <div className="sv2-confirm-strip">
                            <div>
                              <strong>Remove {selectedSecret.key} from Keychain?</strong>
                              <p>
                                {selectedSecret.usedBy.length > 0
                                  ? `Calls from ${selectedSecret.usedBy.map((u) => u.name).join(', ')} will fail until a new value is stored.`
                                  : 'Removes this item from macOS Keychain for this repo.'}
                              </p>
                            </div>
                            <div className="sv2-notice-actions">
                              <button type="button" className="sv2-secondary-btn sm" onClick={() => setConfirmDeleteSecret(false)}>Cancel</button>
                              <button type="button" className="sv2-danger-btn" onClick={() => void handleDeleteSecret(selectedSecret.key)}>Remove</button>
                            </div>
                          </div>
                        ) : (
                          <div className="sv2-field-row">
                            <span className="sv2-muted-note">Removing does not revoke the token at the provider.</span>
                            <button type="button" className="sv2-danger-btn" onClick={() => setConfirmDeleteSecret(true)}>
                              Remove from Keychain
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* RIGHT: LOCAL TOOL INSPECTOR */}
            {section === 'tools' && (() => {
              const selectedTool = localTools.find((t) => t.id === selectedToolId) ?? localTools[0] ?? null;
              if (!selectedTool) {
                return (
                  <div className="sv2-empty">
                    <p>{toolsError || 'Select a local tool on the left to see its PATH files and copyable install commands.'}</p>
                  </div>
                );
              }
              return (
                <div className="sv2-section">
                  <div className="sv2-card">
                    <div className="sv2-card-row">
                      <div>
                        <div className="sv2-card-title">{selectedTool.title}</div>
                        <div className="sv2-card-sub">
                          Used in {selectedTool.usedIn} · {selectedTool.license}
                        </div>
                      </div>
                      <span className={`sv2-tag ${selectedTool.found ? 'tone-pass' : ''}`}>
                        {selectedTool.found ? 'Found on daemon PATH' : 'Not found on daemon PATH'}
                      </span>
                    </div>

                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-body)', lineHeight: 1.5 }}>
                      {selectedTool.summary}
                    </p>

                    {selectedTool.missing && (
                      <div className="sv2-confirm-strip">
                        <div>
                          <strong>Missing component</strong>
                          <p>{selectedTool.missing}</p>
                        </div>
                      </div>
                    )}

                    <div className="sv2-editor">
                      <div className="sv2-field-group">
                        <span className="sv2-label">Checked binaries (no execution)</span>
                        {selectedTool.files.map((f) => (
                          <div key={f.name} className="sv2-field-row">
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-primary)' }}>{f.name}</span>
                            <span className="sv2-hint" style={{ fontFamily: 'var(--font-mono)' }}>
                              {f.found ? f.path : 'Not found'}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="sv2-field-group">
                        <span className="sv2-label">Install manually in Terminal (Ryle never runs these)</span>
                        {selectedTool.install.map((cmd) => (
                          <div key={cmd} className="sv2-field-row">
                            <code className="sv2-tag" style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>{cmd}</code>
                            <button
                              type="button"
                              className="sv2-secondary-btn sm"
                              onClick={() => {
                                void navigator.clipboard?.writeText(cmd);
                                setCopiedToolCmd(cmd);
                                window.setTimeout(() => setCopiedToolCmd((cur) => (cur === cmd ? null : cur)), 1800);
                              }}
                            >
                              {copiedToolCmd === cmd ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        ))}
                        {selectedTool.note && <div className="sv2-muted-note">{selectedTool.note}</div>}
                      </div>

                      <div className="sv2-field-group">
                        <span className="sv2-label">Upstream</span>
                        <div className="sv2-muted-note" style={{ fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>
                          {selectedTool.repoUrl}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </section>
      </div>
    </div>
  );
};
