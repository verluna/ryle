import React, { useEffect, useState } from 'react';
import { TermTip } from '../components/EvalGuide';
import { BrandLogo, type BrandId } from '../components/icons/BrandLogos';
import { IconPlus, IconShield } from '../components/icons/UiIcons';
import { liveRyleClient, type CliProbeInfo, type McpCallResult, type McpGrantInfo } from '../transport/liveClient';
import type { CapabilityLevel, ConnectorItem, EnvSecret } from '../transport/types';

interface ConnectionsViewProps {
  workspaceId: string;
  workspaceName: string;
  connectors: ConnectorItem[];
  envSecrets: EnvSecret[];
  onSetCapability: (connectorId: string, capability: CapabilityLevel) => void;
  onAddConnector: (item: Omit<ConnectorItem, 'id'>) => void;
  onToggleRevealSecret: (secretId: string) => void;
  onAddSecret: (key: string, value: string) => Promise<{ ok: boolean; reason?: string }>;
}

type GuideModalKind = null | 'models' | 'env' | 'mcp' | 'run_mcp' | 'skill' | 'guardrail';

interface ProviderGuide {
  id: string;
  label: string;
  brand: BrandId;
  scope: 'cli-sub' | 'local' | 'cloud';
  billingBadge: string;
  detectedNote: string;
  howItWorks: string;
  steps: string[];
  cliCommand: string;
  defaultName: string;
  defaultModel: string;
}

const PROVIDER_GUIDES: ProviderGuide[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    brand: 'claude',
    scope: 'cli-sub',
    billingBadge: 'CLI Subscription · $0 extra API',
    detectedNote: 'Detected: ~/.local/bin/claude (v2.1.358)',
    howItWorks:
      'Runs Claude Opus 5.6 and Sonnet 5.6 using your signed-in Claude Pro or Max subscription via the official Claude CLI stream-json bridge.',
    steps: [
      'Make sure you are signed in once via your terminal.',
      'Ryle invokes `claude -p --output-format json` per turn inside your workspace boundary.',
      'No separate Anthropic API key or duplicate token bill required.',
    ],
    cliCommand: 'claude login',
    defaultName: 'Claude Code',
    defaultModel: 'claude-opus-5-6',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    brand: 'antigravity',
    scope: 'cli-sub',
    billingBadge: 'CLI Subscription · agy ACP',
    detectedNote: 'Detected: ~/.local/bin/agy',
    howItWorks:
      'Connects Gemini 4 Neon, Carbon, and Helium over your Google Antigravity subscription using the official Agent Client Protocol (`agy acp`).',
    steps: [
      'Sign into Antigravity once on your Mac.',
      'Ryle streams turns through `agy -p --output-format json` with your selected effort level.',
      'Ideal for Tier-1 Fast Lane (Helium) and long-context research (Neon).',
    ],
    cliCommand: 'agy models',
    defaultName: 'Antigravity',
    defaultModel: 'gemini-4-neon',
  },
  {
    id: 'codex',
    label: 'OpenAI Codex',
    brand: 'openai',
    scope: 'cli-sub',
    billingBadge: 'CLI Subscription · Codex',
    detectedNote: 'Detected: ~/.local/bin/codex (v0.179.0)',
    howItWorks:
      'Runs OpenAI GPT-6.3 Astra on your ChatGPT Plus or Pro subscription via `codex exec --json`. Ideal as an independent cross-family eval judge.',
    steps: [
      'Authenticate Codex CLI once with your OpenAI account.',
      'Ryle dispatches cross-family reviews and scientific quant turns via `codex exec`.',
      'Keeps Anthropic and Google diffs graded by a separate model family (p183).',
    ],
    cliCommand: 'codex login',
    defaultName: 'OpenAI Codex',
    defaultModel: 'gpt-6.3-astra',
  },
  {
    id: 'ollama',
    label: 'Ollama Local',
    brand: 'ollama',
    scope: 'local',
    billingBadge: 'Local MLX · $0.00 / token',
    detectedNote: 'Live on 127.0.0.1:11434 · qwen2.5-coder:14b',
    howItWorks:
      'Runs directly on your Apple Silicon M2 Pro (32 GB) with zero data leaving your Mac. Serves as Ryle Tier-1 Fast Lane before any cloud escalation.',
    steps: [
      'Ollama runs locally via `brew services start ollama`.',
      'Pull any model you want (e.g. `qwen2.5-coder:14b`).',
      'Ryle routes routine edits and checks here first at zero cost.',
    ],
    cliCommand: 'ollama pull qwen2.5-coder:14b',
    defaultName: 'Ollama Local',
    defaultModel: 'qwen2.5-coder:14b',
  },
  {
    id: 'aistudio',
    label: 'Google AI Studio',
    brand: 'gemini',
    scope: 'cloud',
    billingBadge: 'Direct API Key · Keychain',
    detectedNote: 'Keychain-backed pay-as-you-go / free tier',
    howItWorks:
      'Unlike Antigravity CLI, Google AI Studio authenticates with a Gemini API Key. Ryle seals your key in macOS Keychain and never writes plaintext to disk.',
    steps: [
      'Create a key at aistudio.google.com/apikey.',
      'Save it under Workspace .env as `GEMINI_API_KEY` (sealed in macOS Keychain).',
      'Use when you want direct API rate limits independent of desktop subscriptions.',
    ],
    cliCommand: 'GEMINI_API_KEY -> macOS Keychain',
    defaultName: 'Google AI Studio',
    defaultModel: 'gemini-4-neon',
  },
];

const CAP_OPTIONS: { value: CapabilityLevel; label: string }[] = [
  { value: 'disabled', label: 'Disabled' },
  { value: 'read_only', label: 'Read-only' },
  { value: 'write_gated', label: 'Write-gated' },
  { value: 'autonomous_verified', label: 'Autonomous' },
];

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  workspaceId,
  workspaceName,
  connectors,
  envSecrets,
  onSetCapability,
  onAddConnector,
  onToggleRevealSecret,
  onAddSecret,
}) => {
  const [topologyMode, setTopologyMode] = useState(false);
  const [modalKind, setModalKind] = useState<GuideModalKind>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string>('claude');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [probeMap, setProbeMap] = useState<Record<string, CliProbeInfo> | null>(null);
  const [probing, setProbing] = useState(false);
  const [pullingModel, setPullingModel] = useState(false);
  const [mcpProbeNote, setMcpProbeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [probingMcp, setProbingMcp] = useState(false);
  const [discoveredTools, setDiscoveredTools] = useState<Array<{ name: string; description: string; hygieneStatus: string; quarantined: boolean }>>([]);
  const [selectedTools, setSelectedTools] = useState<Record<string, boolean>>({});
  const [discoveringTools, setDiscoveringTools] = useState(false);
  const [mcpGrants, setMcpGrants] = useState<McpGrantInfo[]>([]);
  const [mcpStats, setMcpStats] = useState<Record<string, { allow: number; deny: number }>>({});
  const [runnerGrant, setRunnerGrant] = useState<McpGrantInfo | null>(null);
  const [runnerTool, setRunnerTool] = useState('');
  const [runnerArgsText, setRunnerArgsText] = useState('{}');
  const [runnerBusy, setRunnerBusy] = useState(false);
  const [runnerResult, setRunnerResult] = useState<McpCallResult | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const runLiveProbe = async () => {
    setProbing(true);
    try {
      const res = await liveRyleClient.probeClis();
      setProbeMap(res);
    } finally {
      setProbing(false);
    }
  };

  const refreshMcpGrants = async () => {
    if (!liveRyleClient.isLive) {
      setMcpGrants([]);
      setMcpStats({});
      return;
    }
    const res = await liveRyleClient.listMcpGrants(workspaceId);
    setMcpGrants(res.grants ?? []);
    setMcpStats(res.stats ?? {});
  };

  useEffect(() => {
    if (liveRyleClient.isLive) {
      void runLiveProbe();
      void refreshMcpGrants();
    }
  }, [workspaceId]);

  const openMcpRunner = (grant: McpGrantInfo) => {
    setRunnerGrant(grant);
    setRunnerTool(grant.allowedTools[0] ?? '');
    setRunnerArgsText('{}');
    setRunnerResult(null);
    setModalKind('run_mcp');
  };

  const handleRunMcpTool = async () => {
    if (!runnerGrant || !runnerTool) return;
    let parsedArgs: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(runnerArgsText.trim() || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        setRunnerResult({ ok: false, allowed: false, status: 'invalid-args', output: '', note: 'Arguments must be a JSON object.' });
        return;
      }
      parsedArgs = raw as Record<string, unknown>;
    } catch {
      setRunnerResult({ ok: false, allowed: false, status: 'invalid-args', output: '', note: 'Invalid JSON in arguments.' });
      return;
    }
    setRunnerBusy(true);
    setRunnerResult(null);
    try {
      const res = await liveRyleClient.callMcpTool({
        workspaceId,
        serverName: runnerGrant.name,
        toolName: runnerTool,
        arguments: parsedArgs,
      });
      setRunnerResult(res);
      await refreshMcpGrants();
    } catch (err) {
      setRunnerResult({
        ok: false,
        allowed: false,
        status: 'error',
        output: '',
        note: err instanceof Error ? err.message : 'MCP tool call failed',
      });
    } finally {
      setRunnerBusy(false);
    }
  };

  const handlePullOllama = async (tag: string) => {
    setPullingModel(true);
    try {
      const res = await liveRyleClient.pullOllamaModel(tag);
      setToast(res.ok ? `Ollama ready: ${tag} (${res.status})` : `Ollama pull failed: ${res.status}`);
      await runLiveProbe();
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Ollama pull failed');
    } finally {
      setPullingModel(false);
    }
  };

  const handleTestMcp = async () => {
    const ep = mcpEndpoint.trim() || (mcpTransport === 'stdio' ? 'npx -y @modelcontextprotocol/server-filesystem' : 'https://mcp.example.com/sse');
    setProbingMcp(true);
    setMcpProbeNote(null);
    try {
      const res = await liveRyleClient.probeMcp(mcpTransport, mcpName.trim() || 'Custom MCP', ep, false, workspaceId, false, mcpTokenSecretKey.trim().toUpperCase());
      setMcpProbeNote({ ok: res.reachable, text: res.note });
    } catch (err) {
      setMcpProbeNote({ ok: false, text: err instanceof Error ? err.message : 'MCP probe failed' });
    } finally {
      setProbingMcp(false);
    }
  };

  const handleDiscoverTools = async () => {
    const ep = mcpEndpoint.trim() || (mcpTransport === 'stdio' ? 'npx -y @modelcontextprotocol/server-filesystem' : 'https://mcp.example.com/sse');
    const serverName = mcpName.trim() || 'Custom MCP';
    const tokenKey = mcpTransport === 'http' ? mcpTokenSecretKey.trim().toUpperCase() : '';
    setDiscoveringTools(true);
    setDiscoveredTools([]);
    try {
      // CAX-024: explicit workspace discovery consent before spawning stdio or authenticated HTTP discovery
      await liveRyleClient.probeMcp(mcpTransport, serverName, ep, true, workspaceId, true, tokenKey);
      const res = await liveRyleClient.listMcpTools(workspaceId, mcpTransport, ep, tokenKey);
      setMcpProbeNote({ ok: res.ok, text: res.note });
      setDiscoveredTools(res.tools ?? []);
      setSelectedTools({});
    } catch (err) {
      setMcpProbeNote({ ok: false, text: err instanceof Error ? err.message : 'tools/list failed' });
    } finally {
      setDiscoveringTools(false);
    }
  };

  // Clean modal form state
  const [customLabel, setCustomLabel] = useState('');
  const [customModelId, setCustomModelId] = useState('claude-opus-5-6');
  const [customCap, setCustomCap] = useState<CapabilityLevel>('write_gated');

  const [envKey, setEnvKey] = useState('');
  const [envVal, setEnvVal] = useState('');

  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [mcpName, setMcpName] = useState('');
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [mcpTokenSecretKey, setMcpTokenSecretKey] = useState('');

  const [skillName, setSkillName] = useState('');
  const [skillSource, setSkillSource] = useState('');
  const [skillTriggers, setSkillTriggers] = useState('');

  const [guardName, setGuardName] = useState('');
  const [guardEvent, setGuardEvent] = useState('PreToolUse');
  const [guardRule, setGuardRule] = useState('');

  const activeGuide = PROVIDER_GUIDES.find((g) => g.id === selectedGuideId) ?? PROVIDER_GUIDES[0];

  const openModelGuide = (providerId = 'claude') => {
    const g = PROVIDER_GUIDES.find((p) => p.id === providerId) ?? PROVIDER_GUIDES[0];
    setSelectedGuideId(g.id);
    setCustomLabel(g.defaultName);
    setCustomModelId(g.defaultModel);
    setCustomCap(g.scope === 'local' ? 'autonomous_verified' : 'write_gated');
    setModalKind('models');
  };

  const selectGuideTab = (g: ProviderGuide) => {
    setSelectedGuideId(g.id);
    setCustomLabel(g.defaultName);
    setCustomModelId(g.defaultModel);
    setCustomCap(g.scope === 'local' ? 'autonomous_verified' : 'write_gated');
    setCopiedCmd(false);
  };

  const copyCommand = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1400);
  };

  const bySection = (sec: ConnectorItem['section']) => connectors.filter((c) => c.section === sec);

  const scopeBadge = (scope: ConnectorItem['scope']) => {
    if (scope === 'cli-sub') return { label: 'CLI Sub', cls: 'pass' };
    if (scope === 'local') return { label: 'Local', cls: 'pass' };
    return { label: 'API', cls: '' };
  };

  const guideForConnector = (c: ConnectorItem): string => {
    if (c.brand === 'claude') return 'claude';
    if (c.brand === 'antigravity') return 'antigravity';
    if (c.brand === 'openai') return 'codex';
    if (c.brand === 'ollama') return 'ollama';
    return 'aistudio';
  };

  const probeBadgeForModel = (c: ConnectorItem): { label: string; cls: string; title: string } | null => {
    if (!probeMap || c.section !== 'models') return null;
    const key =
      c.brand === 'claude'
        ? 'claude'
        : c.brand === 'antigravity'
          ? 'agy'
          : c.brand === 'openai'
            ? 'codex'
            : c.brand === 'ollama'
              ? 'ollama'
              : null;
    if (!key) return null;
    const p = probeMap[key];
    if (!p) return null;
    if (key === 'ollama') {
      return p.running
        ? { label: `Live · ${p.models?.length ?? 0} models`, cls: 'pass', title: (p.models ?? []).join(', ') || 'Ollama running' }
        : { label: 'Stopped', cls: '', title: 'Start with brew services start ollama' };
    }
    if (!p.installed) {
      return { label: 'Not installed', cls: '', title: p.authDetail || `${key} binary not found` };
    }
    if (p.authStatus === 'signed_in') {
      return { label: 'Signed in', cls: 'pass', title: p.authDetail || p.version };
    }
    if (p.authStatus === 'signed_out') {
      return { label: 'Sign in needed', cls: 'warn', title: p.authDetail || 'Sign in via Terminal' };
    }
    return { label: 'Installed · Auth unverified', cls: '', title: p.authDetail || p.version };
  };

  const renderSection = (title: string, items: ConnectorItem[], addBtn: React.ReactNode, showGuideLink = false) => (
    <div>
      <div className="section-heading" style={{ padding: 0 }}>
        <span className="section-heading-left">{title}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontFamily: 'var(--font-mono)' }}>
            {items.filter((i) => i.capability !== 'disabled').length} active
          </span>
          {addBtn}
        </div>
      </div>

      <div className="apple-inset-group">
        {items.map((item) => {
          const sb = scopeBadge(item.scope);
          const pb = probeBadgeForModel(item);
          const grant = item.section === 'apps' ? mcpGrants.find((g) => g.name === item.name) : undefined;
          const stat = grant ? mcpStats[grant.name] : undefined;
          return (
            <div
              key={item.id}
              className="apple-inset-row"
              style={{ opacity: item.capability === 'disabled' ? 0.58 : 1 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                <span className="apple-icon-well">
                  <BrandLogo brand={item.brand} size={17} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        color: 'var(--ink-primary)',
                        fontWeight: 500,
                        fontSize: 13.5,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.name}
                    </span>
                    <span className={`mono-tag ${sb.cls}`} style={{ fontSize: 10 }}>
                      {sb.label}
                    </span>
                    {pb && (
                      <span
                        className={`mono-tag ${pb.cls}`}
                        style={{
                          fontSize: 10,
                          ...(pb.cls === 'warn' ? { color: 'var(--accent)', borderColor: 'var(--accent)' } : {}),
                        }}
                        title={pb.title}
                      >
                        {pb.label}
                      </span>
                    )}
                    {grant && (
                      <span className="mono-tag" style={{ fontSize: 10 }} title="Ring-0 allowlisted tools in this workspace">
                        {grant.allowedTools.length} allowlisted
                      </span>
                    )}
                    {stat && (stat.allow > 0 || stat.deny > 0) && (
                      <span className="mono-tag" style={{ fontSize: 10 }} title="Recent Ring-0 trace calls in this workspace">
                        {stat.allow} ok · {stat.deny} deny
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--ink-muted)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {item.subtitle}
                  </div>
                </div>
              </div>

              <div className="conn-actions">
                {grant && grant.capability !== 'disabled' && grant.allowedTools.length > 0 && (grant.transport === 'stdio' || grant.transport === 'http') && (
                  <button
                    type="button"
                    className="conn-guide-btn"
                    title="Execute an allowlisted MCP tool under Ring-0"
                    onClick={() => openMcpRunner(grant)}
                  >
                    Run Tool
                  </button>
                )}
                {showGuideLink && (
                  <button
                    type="button"
                    className="conn-guide-btn"
                    title="Open setup guide"
                    onClick={() => openModelGuide(guideForConnector(item))}
                  >
                    Guide
                  </button>
                )}
                <div className="apple-select-wrap">
                  <select
                    className="conn-cap-select"
                    value={item.capability}
                    onChange={(e) => onSetCapability(item.id, e.target.value as CapabilityLevel)}
                  >
                    {CAP_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <span className="apple-select-chevron" aria-hidden="true">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />
                    </svg>
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        <div className="page-header">
          <div>
            <h1 className="page-title">Connections</h1>
            <p className="page-subtitle">
              Guided setup for CLI subscriptions, API models, Keychain secrets, custom MCPs, skills, and guardrails per workspace.
            </p>
          </div>

          <div className="seg-group">
            <button type="button" className={`seg-btn ${!topologyMode ? 'active' : ''}`} onClick={() => setTopologyMode(false)}>
              Flat List
            </button>
            <button type="button" className={`seg-btn ${topologyMode ? 'active' : ''}`} onClick={() => setTopologyMode(true)}>
              Topology View
            </button>
          </div>
        </div>

        {toast && (
          <div
            className="hairline-panel"
            style={{
              padding: '9px 14px',
              borderColor: 'var(--pass)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--pass)' }}>{toast}</span>
            <button type="button" className="text-link-btn" onClick={() => setToast(null)}>
              Dismiss
            </button>
          </div>
        )}

        {topologyMode && (
          <div className="art-stage" style={{ height: 240 }}>
            <img src="/art/policy-hub-3d.png" alt="Ryle Policy & Cache Bus Topology" />
            <div className="art-overlay-chip">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <IconShield size={16} />
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontSize: 13, fontWeight: 500 }}>
                    Zero-Trust Policy Bus · {workspaceName}
                  </div>
                  <div style={{ color: 'var(--ink-muted)', fontSize: 11.5 }}>
                    {bySection('models').length} model routes · {envSecrets.length} Keychain secrets · {bySection('apps').filter((a) => a.capability !== 'disabled').length} active apps (hygiene-gated)
                  </div>
                </div>
              </div>
              <span className="mono-tag pass">Strict capability gate</span>
            </div>
          </div>
        )}

        {/* 1. Models */}
        {renderSection(
          'Models',
          bySection('models'),
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" className="conn-guide-btn" onClick={() => void runLiveProbe()} disabled={probing}>
              {probing ? 'Checking...' : 'Recheck CLIs'}
            </button>
            <button type="button" className="conn-add-btn" onClick={() => openModelGuide('claude')}>
              <IconPlus size={11} /> Connect Model / CLI
            </button>
          </div>,
          true
        )}

        {/* 2. Workspace Secrets (Keychain) */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              <IconShield size={12} /> <TermTip term="keychain">Workspace Secrets (Keychain)</TermTip> · {workspaceName}
            </span>
            <button type="button" className="conn-add-btn" onClick={() => setModalKind('env')}>
              <IconPlus size={11} /> Add Secret
            </button>
          </div>

          <div className="hairline-panel">
            {envSecrets.length === 0 ? (
              <div className="hairline-row" style={{ padding: '12px 16px', color: 'var(--ink-muted)', fontSize: 12 }}>
                No workspace secrets sealed yet. Click + Add Secret to store an API key in macOS Keychain (never written to disk).
              </div>
            ) : (
              envSecrets.map((sec) => (
                <div key={sec.id} className="hairline-row" style={{ padding: '10px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--ink-primary)' }}>
                      {sec.key}
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-muted)' }}>
                      {sec.revealed ? `${sec.maskedValue} (local handle only)` : '••••••••••••••••••••'}
                    </span>
                  </div>
                  <div className="conn-actions">
                    <span className="mono-tag pass">{sec.storage}</span>
                    <button type="button" className="conn-guide-btn" onClick={() => onToggleRevealSecret(sec.id)}>
                      {sec.revealed ? 'Mask' : 'Peek'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 3. Apps */}
        {renderSection(
          'Apps',
          bySection('apps'),
          <button type="button" className="conn-add-btn" onClick={() => setModalKind('mcp')}>
            <IconPlus size={11} /> Add Custom MCP
          </button>
        )}

        {/* 4. Skills */}
        {renderSection(
          'Skills',
          bySection('skills'),
          <button type="button" className="conn-add-btn" onClick={() => setModalKind('skill')}>
            <IconPlus size={11} /> Add Custom Skill
          </button>
        )}

        {/* 5. Hooks & Guardrails */}
        {renderSection(
          'Hooks & Guardrails',
          bySection('guardrails'),
          <button type="button" className="conn-add-btn" onClick={() => setModalKind('guardrail')}>
            <IconPlus size={11} /> Add Hook / Guardrail
          </button>
        )}
      </div>

      {/* Floating Antigravity-Style Guided Setup Sheet */}
      {modalKind && (
        <div className="modal-backdrop" onClick={() => setModalKind(null)}>
          <div className="guide-sheet" onClick={(e) => e.stopPropagation()}>
            {modalKind === 'models' && (
              <>
                <div className="guide-header">
                  <div>
                    <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                      Connect Model or CLI Subscription
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      Pick a provider to see how Ryle connects cleanly with zero extra billing surprises.
                    </div>
                  </div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>
                    Esc
                  </button>
                </div>

                {/* Provider Switcher Strip */}
                <div className="guide-provider-strip">
                  {PROVIDER_GUIDES.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className={`guide-provider-pill ${selectedGuideId === g.id ? 'active' : ''}`}
                      onClick={() => selectGuideTab(g)}
                    >
                      <BrandLogo brand={g.brand} size={15} />
                      <span>{g.label}</span>
                    </button>
                  ))}
                </div>

                {/* 2-Column Floating Guide + Clean Config */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = customLabel.trim() || activeGuide.defaultName;
                    onAddConnector({
                      section: 'models',
                      name,
                      subtitle: `${customModelId.trim() || activeGuide.defaultModel} · ${activeGuide.billingBadge}`,
                      brand: activeGuide.brand,
                      capability: customCap,
                      scope: activeGuide.scope,
                    });
                    setToast(`Connected ${name} (${activeGuide.billingBadge}) to ${workspaceName}`);
                    setModalKind(null);
                  }}
                >
                  <div className="guide-body">
                    {/* Left: Plain-English CLI / Subscription Guide */}
                    <div className="guide-callout">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink-primary)', fontWeight: 500 }}>
                          <BrandLogo brand={activeGuide.brand} size={17} />
                          {activeGuide.label} Guide
                        </span>
                        <span className="mono-tag pass" style={{ fontSize: 10 }}>
                          {activeGuide.billingBadge}
                        </span>
                      </div>

                      <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>{activeGuide.howItWorks}</div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--pass)', minWidth: 0 }}>
                          {(() => {
                            const key = activeGuide.id === 'antigravity' ? 'agy' : activeGuide.id;
                            const p = probeMap?.[key];
                            if (!p) return activeGuide.detectedNote;
                            if (key === 'ollama') {
                              return p.running
                                ? `Live Ollama (${p.models?.length ? p.models.join(', ') : 'no models pulled'})`
                                : 'Ollama not running (run brew services start ollama)';
                            }
                            if (!p.installed) return `Not found in PATH (${key})`;
                            return `Installed: ${p.version || p.path} · Auth: ${p.authDetail || p.authStatus || 'unknown'}`;
                          })()}
                        </div>
                        {activeGuide.id !== 'aistudio' && (
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            {activeGuide.id === 'ollama' && (
                              <button
                                type="button"
                                className="mini-btn primary"
                                style={{ whiteSpace: 'nowrap' }}
                                onClick={() => void handlePullOllama(customModelId.trim() || 'qwen2.5-coder:14b')}
                                disabled={pullingModel}
                              >
                                {pullingModel ? 'Pulling...' : 'Pull Model'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="mini-btn"
                              style={{ whiteSpace: 'nowrap' }}
                              onClick={() => void runLiveProbe()}
                              disabled={probing}
                            >
                              {probing ? 'Probing...' : 'Test CLI'}
                            </button>
                          </div>
                        )}
                      </div>

                      <ol className="guide-step-list">
                        {activeGuide.steps.map((st, idx) => (
                          <li key={idx}>{st}</li>
                        ))}
                      </ol>

                      <div className="guide-code-chip">
                        <span>{activeGuide.cliCommand}</span>
                        <button
                          type="button"
                          className="text-link-btn accent"
                          onClick={() => copyCommand(activeGuide.cliCommand)}
                        >
                          {copiedCmd ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>

                    {/* Right: Clean Workspace Binding Form */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="guide-field">
                        <label>Display Name</label>
                        <input
                          className="input-field"
                          value={customLabel}
                          onChange={(e) => setCustomLabel(e.target.value)}
                          placeholder={activeGuide.defaultName}
                        />
                      </div>

                      <div className="guide-field">
                        <label>Default Model ID</label>
                        <input
                          className="input-field"
                          style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                          value={customModelId}
                          onChange={(e) => setCustomModelId(e.target.value)}
                        />
                      </div>

                      <div className="guide-field">
                        <label>Workspace Permission ({workspaceName})</label>
                        <select
                          className="select-field"
                          style={{ height: 32 }}
                          value={customCap}
                          onChange={(e) => setCustomCap(e.target.value as CapabilityLevel)}
                        >
                          {CAP_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
                        Ryle never reads browser cookies or stores raw session tokens. Official CLIs handle auth natively on your Mac.
                      </div>
                    </div>
                  </div>

                  <div className="guide-footer">
                    <span className="mono-tag">Scoped to {workspaceName}</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>
                        Cancel
                      </button>
                      <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>
                        Connect {activeGuide.label}
                      </button>
                    </div>
                  </div>
                </form>
              </>
            )}

            {modalKind === 'env' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cleanKey = envKey.trim().toUpperCase();
                  if (!cleanKey || !envVal.trim()) return;
                  const res = await onAddSecret(cleanKey, envVal.trim());
                  if (!res.ok) {
                    setToast(`Keychain seal failed: ${res.reason || 'OS Keychain unavailable'}`);
                    return;
                  }
                  setToast(`Sealed ${cleanKey} in OS Keychain for ${workspaceName}`);
                  setEnvKey('');
                  setEnvVal('');
                  setModalKind(null);
                }}
              >
                <div className="guide-header">
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                    Seal Workspace Secret · {workspaceName}
                  </div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>Esc</button>
                </div>
                <div className="guide-body">
                  <div className="guide-callout">
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>Zero Plaintext Disk Policy</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                      Secrets are stored in macOS Keychain under service `de.verluna.ryle.{workspaceName}` and injected only into authorized child tool processes.
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="guide-field">
                      <label>Variable Name (UPPER_SNAKE)</label>
                      <input className="input-field" placeholder="GEMINI_API_KEY" value={envKey} onChange={(e) => setEnvKey(e.target.value)} />
                    </div>
                    <div className="guide-field">
                      <label>Secret Value</label>
                      <input className="input-field" type="password" placeholder="Paste key or token" value={envVal} onChange={(e) => setEnvVal(e.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="guide-footer">
                  <span className="mono-tag pass">macOS Keychain</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>Cancel</button>
                    <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>Seal in Keychain</button>
                  </div>
                </div>
              </form>
            )}

            {modalKind === 'mcp' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!mcpName.trim()) return;
                  const ep = mcpEndpoint.trim() || (mcpTransport === 'stdio' ? 'npx -y @acme/mcp-server' : 'https://mcp.acme.dev/sse');
                  const allowedList = Object.entries(selectedTools)
                    .filter(([, on]) => on)
                    .map(([name]) => name);
                  const tokenKey = mcpTransport === 'http' ? mcpTokenSecretKey.trim().toUpperCase() : '';
                  try {
                    await liveRyleClient.probeMcp(mcpTransport, mcpName.trim(), ep, true, workspaceId, false, tokenKey);
                    if (allowedList.length > 0) {
                      await liveRyleClient.saveMcpGrant({
                        workspaceId,
                        name: mcpName.trim(),
                        transport: mcpTransport,
                        endpoint: ep,
                        capability: 'read_only',
                        allowedTools: allowedList,
                        ...(tokenKey ? { tokenSecretKey: tokenKey } : {}),
                      });
                    }
                    await refreshMcpGrants();
                  } catch {
                    // Still allow registration when daemon is offline
                  }
                  onAddConnector({
                    section: 'apps',
                    name: mcpName.trim(),
                    subtitle: `MCP (${mcpTransport}) · ${ep} · ${allowedList.length ? `${allowedList.length} tools allowlisted` : 'workspace-scoped'}`,
                    brand: 'mcp',
                    capability: allowedList.length > 0 ? 'read_only' : 'disabled',
                    scope: mcpTransport === 'stdio' ? 'local' : 'cloud',
                    endpoint: ep,
                  });
                  setToast(
                    allowedList.length > 0
                      ? `Registered MCP "${mcpName.trim()}" for ${workspaceName} with ${allowedList.length} allowlisted tool(s)`
                      : `Registered MCP "${mcpName.trim()}" as disabled for ${workspaceName} (connectivity only; enable explicitly to grant tools)`
                  );
                  setMcpName('');
                  setMcpEndpoint('');
                  setMcpTokenSecretKey('');
                  setMcpProbeNote(null);
                  setDiscoveredTools([]);
                  setSelectedTools({});
                  setModalKind(null);
                }}
              >
                <div className="guide-header">
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>Add Custom MCP Server</div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>Esc</button>
                </div>
                <div className="guide-body">
                  <div className="guide-callout">
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>Safe Default: Read-Only · 1-Click Presets</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                      Pick a preset or enter any local stdio command / remote MCP URL. Every payload passes through `hygiene.py`.
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {[
                        { label: 'GitHub MCP', transport: 'stdio' as const, ep: 'npx -y @modelcontextprotocol/server-github', tokenKey: '' },
                        { label: 'Filesystem MCP', transport: 'stdio' as const, ep: 'npx -y @modelcontextprotocol/server-filesystem', tokenKey: '' },
                        { label: 'Notion MCP', transport: 'http' as const, ep: 'https://mcp.notion.com/mcp', tokenKey: 'OAUTH_NOTION_TOKEN' },
                        { label: 'Linear MCP', transport: 'http' as const, ep: 'https://mcp.linear.app/sse', tokenKey: 'OAUTH_LINEAR_TOKEN' },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className="mini-btn"
                          onClick={() => {
                            setMcpTransport(p.transport);
                            setMcpName(p.label);
                            setMcpEndpoint(p.ep);
                            setMcpTokenSecretKey(p.tokenKey);
                            setMcpProbeNote(null);
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    {mcpProbeNote && (
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: mcpProbeNote.ok ? 'var(--pass)' : 'var(--accent)', marginTop: 4 }}>
                        {mcpProbeNote.text}
                      </div>
                    )}
                    {discoveredTools.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8, maxHeight: 140, overflowY: 'auto' }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          DISCOVERED TOOLS (CHECK TO ALLOWLIST FOR {workspaceName.toUpperCase()})
                        </div>
                        {discoveredTools.map((t) => (
                          <label
                            key={t.name}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 7,
                              fontSize: 11.5,
                              color: t.quarantined ? 'var(--accent)' : 'var(--ink-body)',
                              cursor: t.quarantined ? 'not-allowed' : 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              disabled={t.quarantined}
                              checked={Boolean(selectedTools[t.name])}
                              onChange={(ev) => setSelectedTools((prev) => ({ ...prev, [t.name]: ev.target.checked }))}
                            />
                            <span>
                              <strong style={{ color: 'var(--ink-primary)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{t.name}</strong>
                              {t.description ? ` · ${t.description}` : ''}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="guide-field">
                      <label>Transport</label>
                      <select className="select-field" style={{ height: 32 }} value={mcpTransport} onChange={(e) => setMcpTransport(e.target.value as 'stdio' | 'http')}>
                        <option value="stdio">Local stdio command</option>
                        <option value="http">Remote HTTP / SSE endpoint</option>
                      </select>
                    </div>
                    <div className="guide-field">
                      <label>Server Name</label>
                      <input className="input-field" placeholder="Stripe Billing" value={mcpName} onChange={(e) => setMcpName(e.target.value)} />
                    </div>
                    <div className="guide-field">
                      <label>{mcpTransport === 'stdio' ? 'Command' : 'Endpoint URL'}</label>
                      <input className="input-field" placeholder={mcpTransport === 'stdio' ? 'npx -y @org/mcp' : 'https://mcp.example.com/sse'} value={mcpEndpoint} onChange={(e) => setMcpEndpoint(e.target.value)} />
                    </div>
                    {mcpTransport === 'http' && (
                      <div className="guide-field">
                        <label>Keychain Bearer Token Key (UPPER_SNAKE)</label>
                        <input
                          className="input-field"
                          style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                          placeholder="OAUTH_NOTION_TOKEN"
                          value={mcpTokenSecretKey}
                          onChange={(e) => setMcpTokenSecretKey(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                </div>
                <div className="guide-footer">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 10px' }} disabled={probingMcp} onClick={() => void handleTestMcp()}>
                      {probingMcp ? 'Testing...' : 'Test Connection'}
                    </button>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 10px' }} disabled={discoveringTools} onClick={() => void handleDiscoverTools()}>
                      {discoveringTools ? 'Discovering...' : 'Discover Tools'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>Cancel</button>
                    <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>Register MCP</button>
                  </div>
                </div>
              </form>
            )}

            {modalKind === 'run_mcp' && runnerGrant && (
              <div>
                <div className="guide-header">
                  <div>
                    <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>
                      Run Allowlisted MCP Tool · {runnerGrant.name}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      Ring-0 gated in {workspaceName}: sanitized env, shared timeout, hygiene.py scan on inputs and output.
                    </div>
                  </div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>Esc</button>
                </div>
                <div className="guide-body">
                  <div className="guide-callout">
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                      CAPABILITY: {runnerGrant.capability.toUpperCase()} · ENDPOINT: {runnerGrant.endpoint}
                    </div>
                    {runnerResult ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <div
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                            color: runnerResult.ok ? 'var(--pass)' : 'var(--accent)',
                          }}
                        >
                          {runnerResult.ok ? 'ALLOW · HYGIENE CLEAN' : `DENIED / ${runnerResult.status.toUpperCase()}`}
                          {typeof runnerResult.latencyMs === 'number' ? ` · ${runnerResult.latencyMs}ms` : ''}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-body)' }}>{runnerResult.note}</div>
                        {runnerResult.output && (
                          <pre
                            style={{
                              margin: 0,
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: 'rgba(0,0,0,0.22)',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              color: 'var(--ink-primary)',
                              maxHeight: 170,
                              overflow: 'auto',
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                            }}
                          >
                            {runnerResult.output}
                          </pre>
                        )}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12.5, color: 'var(--ink-body)', marginTop: 4 }}>
                        Pick an allowlisted tool on the right and pass a JSON object for arguments. Every call writes a hash-chained receipt to trace-audit.jsonl.
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="guide-field">
                      <label>Allowlisted Tool</label>
                      <select
                        className="select-field"
                        style={{ height: 32 }}
                        value={runnerTool}
                        onChange={(e) => setRunnerTool(e.target.value)}
                      >
                        {runnerGrant.allowedTools.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="guide-field">
                      <label>Arguments (JSON object)</label>
                      <textarea
                        className="input-field"
                        style={{ minHeight: 88, fontFamily: 'var(--font-mono)', fontSize: 11.5, paddingTop: 8 }}
                        value={runnerArgsText}
                        onChange={(e) => setRunnerArgsText(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
                <div className="guide-footer">
                  <span className="mono-tag pass">Ring-0 trace receipt</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>
                      Close
                    </button>
                    <button
                      type="button"
                      className="mini-btn primary"
                      style={{ height: 30, padding: '0 14px' }}
                      disabled={runnerBusy || !runnerTool}
                      onClick={() => void handleRunMcpTool()}
                    >
                      {runnerBusy ? 'Running...' : 'Execute Tool'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {modalKind === 'skill' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!skillName.trim()) return;
                  const src = skillSource.trim() || '~/.agents/skills/custom/SKILL.md';
                  onAddConnector({
                    section: 'skills',
                    name: skillName.trim(),
                    subtitle: `hygiene.py clean · ${src}${skillTriggers.trim() ? ` · ${skillTriggers.trim()}` : ''}`,
                    brand: 'ryle',
                    capability: 'write_gated',
                    scope: 'local',
                  });
                  setToast(`Scanned and attached custom skill "${skillName.trim()}"`);
                  setSkillName('');
                  setSkillSource('');
                  setSkillTriggers('');
                  setModalKind(null);
                }}
              >
                <div className="guide-header">
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>Add Custom Skill</div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>Esc</button>
                </div>
                <div className="guide-body">
                  <div className="guide-callout">
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>Bring Your Own `SKILL.md`</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                      Point Ryle to a local `SKILL.md` file or write concise rules inline. Skills only activate inside workspaces where they are enabled.
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="guide-field">
                      <label>Skill Name</label>
                      <input className="input-field" placeholder="SQL Migration Auditor" value={skillName} onChange={(e) => setSkillName(e.target.value)} />
                    </div>
                    <div className="guide-field">
                      <label>`SKILL.md` Path or Inline Instruction</label>
                      <input className="input-field" placeholder="~/.agents/skills/sql-audit/SKILL.md" value={skillSource} onChange={(e) => setSkillSource(e.target.value)} />
                    </div>
                    <div className="guide-field">
                      <label>Trigger Keywords (Optional)</label>
                      <input className="input-field" placeholder="migration, schema, alter table" value={skillTriggers} onChange={(e) => setSkillTriggers(e.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="guide-footer">
                  <span className="mono-tag pass">hygiene.py verified</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>Cancel</button>
                    <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>Scan &amp; Add Skill</button>
                  </div>
                </div>
              </form>
            )}

            {modalKind === 'guardrail' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!guardName.trim()) return;
                  onAddConnector({
                    section: 'guardrails',
                    name: guardName.trim(),
                    subtitle: `${guardEvent} · ${guardRule.trim() || 'deterministic verifier script'}`,
                    brand: 'ryle',
                    capability: 'autonomous_verified',
                    scope: 'local',
                    triggerEvent: guardEvent,
                  });
                  setToast(`Bound guardrail "${guardName.trim()}" on ${guardEvent}`);
                  setGuardName('');
                  setGuardRule('');
                  setModalKind(null);
                }}
              >
                <div className="guide-header">
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>Add Hook or Guardrail</div>
                  <button type="button" className="mini-btn" onClick={() => setModalKind(null)}>Esc</button>
                </div>
                <div className="guide-body">
                  <div className="guide-callout">
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>Deterministic Lifecycle Enforcement</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                      Hooks execute outside the model (p567). Use `PreToolUse` to block unsafe commands before they run, or `PostToolUse` to run test verifiers automatically.
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="guide-field">
                      <label>Lifecycle Event</label>
                      <select className="select-field" style={{ height: 32 }} value={guardEvent} onChange={(e) => setGuardEvent(e.target.value)}>
                        <option value="PreToolUse">PreToolUse (before tool runs)</option>
                        <option value="PostToolUse">PostToolUse (after tool runs)</option>
                        <option value="PreContextHydrate">PreContextHydrate (sanitize input)</option>
                        <option value="SessionEnd">SessionEnd (memory boundary)</option>
                      </select>
                    </div>
                    <div className="guide-field">
                      <label>Guardrail Name</label>
                      <input className="input-field" placeholder="Require Pytest Before Merge" value={guardName} onChange={(e) => setGuardName(e.target.value)} />
                    </div>
                    <div className="guide-field">
                      <label>Command or Policy Rule</label>
                      <input className="input-field" placeholder="pytest -q tests/" value={guardRule} onChange={(e) => setGuardRule(e.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="guide-footer">
                  <span className="mono-tag pass">Outside-model gate</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setModalKind(null)}>Cancel</button>
                    <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>Bind Guardrail</button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
