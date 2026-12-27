import React, { useEffect, useMemo, useState } from 'react';
import { BrandLogo } from '../components/icons/BrandLogos';
import { RYLE_GLYPHS, RyleGlyphSvg, WorkspaceFavicon, pickDefaultGlyph } from '../components/icons/RyleGlyphs';
import { liveRyleClient, type WorkspaceFileEntry } from '../transport/liveClient';
import {
  IconArrowUp,
  IconFolder,
  IconMic,
  IconPaperclip,
  IconPlus,
  IconShield,
  IconSidebarLeft,
  IconSidebarRight,
  IconSpark,
} from '../components/icons/UiIcons';
import { MODEL_OPTIONS } from '../transport/mockClient';
import type {
  ChatTurn,
  DepthMode,
  EffortLevel,
  ResearchTopic,
  SwarmLane,
  Workspace,
} from '../transport/types';

interface WorkspaceViewProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  onSelectWorkspace: (id: string) => void;
  onAddWorkspace: (name: string, repoLabel: string, repoType: 'github' | 'local', favicon?: string) => void;
  onUpdateWorkspaceFavicon: (workspaceId: string, favicon: string) => void;
  turns: ChatTurn[];
  onSendChat: (params: {
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
    fastLane?: boolean;
  }) => Promise<void>;
  onUndoHandover: (turnId: string) => void;
  swarmLanes: SwarmLane[];
  onSteerLane: (laneId: string, action: 'steer' | 'pause' | 'resume' | 'swap_model', payload: string) => void;
  topics: ResearchTopic[];
  depth: DepthMode;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  isNarrowLeft: boolean;
  isNarrowRight: boolean;
  floatingComposer: boolean;
  chatBackdrop: boolean;
  threadTimeline: boolean;
  onProof: (turn: string) => void;
  onNavigateEvals: () => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onAddWorkspace,
  onUpdateWorkspaceFavicon,
  turns,
  onSendChat,
  onUndoHandover,
  swarmLanes,
  onSteerLane,
  topics,
  depth,
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
  isNarrowLeft,
  isNarrowRight,
  floatingComposer,
  chatBackdrop,
  threadTimeline,
  onProof,
  onNavigateEvals,
}) => {
  const [prompt, setPrompt] = useState('');
  const [modelId, setModelId] = useState('auto');
  const [effort, setEffort] = useState<EffortLevel>('med');
  const [expandedHandoverId, setExpandedHandoverId] = useState<string | null>(null);
  const [swarmTrayOpen, setSwarmTrayOpen] = useState(false);
  const [selectedLaneId, setSelectedLaneId] = useState<string>(swarmLanes[0]?.id ?? 'lane-1');
  const [steerNote, setSteerNote] = useState('');
  const [voiceActive, setVoiceActive] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachFileName, setAttachFileName] = useState('Q4 Revenue Review.pdf');
  const [attachTopicId, setAttachTopicId] = useState(topics[0]?.id ?? 'top-1');
  const [pendingAttachment, setPendingAttachment] = useState<{ name: string; topicName: string } | null>(null);
  const [addingRepo, setAddingRepo] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoPath, setNewRepoPath] = useState('');
  const [faviconTargetId, setFaviconTargetId] = useState<string | null>(null);
  const [customEmojiDraft, setCustomEmojiDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [rightTab, setRightTab] = useState<'context' | 'files' | 'browser'>('context');
  const [activeFile, setActiveFile] = useState('orders.py');
  const [liveFolderPath, setLiveFolderPath] = useState('');
  const [liveFiles, setLiveFiles] = useState<WorkspaceFileEntry[] | null>(null);
  const [liveFileLines, setLiveFileLines] = useState<string[] | null>(null);
  const [browserUrl, setBrowserUrl] = useState('http://localhost:1420');
  const [browserLiveFrame, setBrowserLiveFrame] = useState(false);

  const loadRealFolder = async (pathOverride?: string) => {
    const res = await liveRyleClient.listWorkspaceFiles(pathOverride ?? (liveFolderPath || undefined));
    if (!res) {
      setLiveFiles(null);
      setLiveFileLines(null);
      return;
    }
    setLiveFolderPath(res.workspacePath);
    setLiveFiles(res.files);
    if (res.files[0]) {
      setActiveFile(res.files[0].path);
      const content = await liveRyleClient.readWorkspaceFile(res.workspacePath, res.files[0].path);
      setLiveFileLines(content ? content.lines : null);
    }
  };

  useEffect(() => {
    if (rightTab === 'files' && liveRyleClient.isLive && liveFiles === null) {
      void loadRealFolder();
    }
  }, [rightTab]);

  const handleSelectFile = async (fname: string) => {
    setActiveFile(fname);
    if (liveFiles && liveFolderPath) {
      const content = await liveRyleClient.readWorkspaceFile(liveFolderPath, fname);
      setLiveFileLines(content ? content.lines : ['(Binary or restricted file blocked by secret guard)']);
    }
  };

  const runFastLanePrompt = async (fastPrompt: string) => {
    if (sending) return;
    setSending(true);
    try {
      await onSendChat({
        prompt: fastPrompt,
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'low',
        attachment: null,
        fastLane: true,
      });
    } finally {
      setSending(false);
    }
  };

  const workspaceFiles: Record<string, { lang: string; lines: string[] }> = {
    'orders.py': {
      lang: 'python',
      lines: [
        'def redeem_promo(tx, code: str, order_id: str):',
        '    row = tx.execute(',
        '        "SELECT * FROM promos WHERE code = %s FOR UPDATE SKIP LOCKED",',
        '        (code,),',
        '    ).fetchone()',
        '    assert row.net_margin_pct >= 18.5, "Q4 margin floor breach"',
        '    return tx.commit_batch(order_id, row.discount_cents)',
      ],
    },
    'test_checkout_locks.py': {
      lang: 'python',
      lines: [
        'def test_promo_race_50ms():',
        '    results = run_concurrent(redeem_promo, workers=24)',
        '    assert sum(r.applied for r in results) == 1',
        '    assert all(r.deadlocks == 0 for r in results)',
      ],
    },
    'MEMORY.md': {
      lang: 'markdown',
      lines: [
        '# Workspace Hot Habits (5.4 KB / 8.0 KB cap)',
        '- Lock promo rows with FOR UPDATE SKIP LOCKED.',
        '- Enforce 18.5% net margin floor (Q4 Revenue Review p.7).',
        '- Run targeted pytest before escalating to Claude Opus 5.6.',
      ],
    },
  };

  const openActionPane = (tab: 'files' | 'browser') => {
    setRightTab(tab);
    if (!rightOpen) onToggleRight();
  };

  const selectedModel = useMemo(
    () => MODEL_OPTIONS.find((m) => m.id === modelId) ?? MODEL_OPTIONS[0],
    [modelId]
  );

  const isAutoModel = modelId === 'auto';
  const activeLane = swarmLanes.find((l) => l.id === selectedLaneId) ?? swarmLanes[0];

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setPrompt('');
    try {
      await onSendChat({
        prompt: trimmed,
        modelMode: isAutoModel ? 'auto' : 'manual',
        modelId,
        effort,
        attachment: pendingAttachment,
      });
      setPendingAttachment(null);
    } finally {
      setSending(false);
    }
  };

  const handleAttachConfirm = () => {
    const topicName = topics.find((t) => t.id === attachTopicId)?.name ?? 'General Research';
    setPendingAttachment({ name: attachFileName.trim() || 'Document.pdf', topicName });
    setAttachOpen(false);
  };

  const handleCreateWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    const label = newRepoPath.trim() || `github.com/acme/${newRepoName.toLowerCase().replace(/\s+/g, '-')}`;
    const repoType = label.startsWith('github.com') ? 'github' : 'local';
    onAddWorkspace(newRepoName.trim(), label, repoType, pickDefaultGlyph(newRepoName.trim()));
    setNewRepoName('');
    setNewRepoPath('');
    setAddingRepo(false);
  };

  const faviconTargetWs = workspaces.find((w) => w.id === faviconTargetId) ?? null;

  const recentChats = [
    { id: 'rc-1', title: 'Checkout promo race lock', time: '9m' },
    { id: 'rc-2', title: 'Q4 margin floor audit', time: '2h' },
    { id: 'rc-3', title: 'Edge rate-limiter p99', time: '1d' },
  ];

  const swapTargets = MODEL_OPTIONS.filter((m) => m.id !== 'auto');

  return (
    <div className="workspace-grid">
      {/* Left Workspace Drawer (Antigravity Cascade: auto-fades < 800px) */}
      <aside className={`ws-drawer ${!leftOpen ? 'collapsed' : ''} ${leftOpen && isNarrowLeft ? 'overlay-peek' : ''}`}>
        <div className="scroll-col drawer-scroll">
          <div>
            <div className="section-heading">
              <span className="section-heading-left">
                <IconFolder size={13} /> Workspaces
              </span>
              <button
                type="button"
                className="icon-toggle"
                title="Connect local folder or GitHub repo"
                onClick={() => setAddingRepo((v) => !v)}
              >
                <IconPlus size={13} />
              </button>
            </div>

            {addingRepo && (
              <form
                onSubmit={handleCreateWorkspace}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 8,
                  marginBottom: 8,
                  borderRadius: 'var(--radius-control)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-recessed)',
                }}
              >
                <input
                  className="input-field"
                  placeholder="Workspace name"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                />
                <input
                  className="input-field"
                  placeholder="github.com/org/repo or ~/path"
                  value={newRepoPath}
                  onChange={(e) => setNewRepoPath(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button type="button" className="mini-btn" onClick={() => setAddingRepo(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="mini-btn primary">
                    Connect
                  </button>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {workspaces.map((ws) => (
                <div
                  key={ws.id}
                  role="button"
                  tabIndex={0}
                  className={`ws-card ${ws.id === activeWorkspace.id ? 'active' : ''}`}
                  onClick={() => onSelectWorkspace(ws.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectWorkspace(ws.id);
                    }
                  }}
                >
                  <div className="ws-card-top">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <button
                        type="button"
                        className="ws-seal-btn"
                        title="Change workspace seal or favicon"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFaviconTargetId(ws.id);
                          setCustomEmojiDraft('');
                        }}
                      >
                        <WorkspaceFavicon value={ws.favicon} name={ws.name} size={14} />
                      </button>
                      <span className="ws-card-name">{ws.name}</span>
                    </span>
                    <span className="ws-depth-tag">{ws.depth}</span>
                  </div>
                  <div className="ws-repo-tag">
                    {ws.repoType === 'github' ? <BrandLogo brand="github" size={12} /> : <IconFolder size={12} />}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{ws.repoLabel}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="section-heading">
              <span className="section-heading-left">Recent Chats</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {recentChats.map((c, idx) => (
                <button key={c.id} type="button" className={`chat-item ${idx === 0 ? 'active' : ''}`}>
                  <span className="chat-item-title">{c.title}</span>
                  <span className="chat-item-time">{c.time}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="section-heading">
              <span className="section-heading-left">Connected Here</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                {activeWorkspace.connectedBrands.length} live
              </span>
            </div>
            <div className="connected-strip">
              {activeWorkspace.connectedBrands.map((b) => (
                <span key={b} className="connected-chip">
                  <BrandLogo brand={b} size={13} />
                  <span style={{ textTransform: 'capitalize' }}>{b}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* Center Chat Stage */}
      <section className="chat-stage">
        {chatBackdrop && <div className="chat-backdrop-img" />}

        <div className="chat-topbar">
          <div className="chat-topbar-left">
            <button
              type="button"
              className={`icon-toggle ${leftOpen ? 'on' : ''}`}
              title="Toggle Workspaces panel"
              onClick={onToggleLeft}
            >
              <IconSidebarLeft size={15} />
            </button>
            <span className="chat-thread-title">{activeWorkspace.name}</span>
            <button
              type="button"
              className="mono-tag"
              title="Open repository files in right action panel (Fast Lane)"
              onClick={() => openActionPane('files')}
            >
              {activeWorkspace.repoLabel}
            </button>
          </div>

          <div className="chat-topbar-right">
            <button
              type="button"
              className="mini-btn"
              title="Open folder tree in right panel"
              onClick={() => openActionPane('files')}
            >
              Files
            </button>
            <button
              type="button"
              className="mini-btn"
              title="Open live browser preview in right panel"
              onClick={() => openActionPane('browser')}
            >
              Browser
            </button>
            <span className="mono-tag pass">Demo KV {activeWorkspace.kvHitRate}%</span>
            <button
              type="button"
              className={`icon-toggle ${rightOpen ? 'on' : ''}`}
              title="Toggle Right Action Panel"
              onClick={onToggleRight}
            >
              <IconSidebarRight size={15} />
            </button>
          </div>
        </div>

        <div className="chat-scroll-wrap">
          <div className="scroll-col chat-stream">
            <div className="chat-inner">
              {turns.map((turn) =>
                turn.role === 'user' ? (
                  <div key={turn.id} className="turn-user">
                    <div>{turn.content}</div>
                    {turn.attachment && (
                      <div className="turn-attachment">
                        <IconPaperclip size={11} />
                        <span>{turn.attachment.name}</span>
                        <span>·</span>
                        <span style={{ color: 'var(--ink-body)' }}>Topic: {turn.attachment.topicName}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div key={turn.id} className="turn-assistant">
                    {turn.handover && (
                      <div className="handover-seam">
                        <div className="handover-row">
                          <div className="handover-main">
                            <span className="handover-dot" />
                            <BrandLogo brand={turn.handover.fromBrand} size={14} />
                            <span>{turn.handover.fromName}</span>
                            <span>to</span>
                            <BrandLogo brand={turn.handover.toBrand} size={14} />
                            <strong style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>
                              {turn.handover.toName}
                            </strong>
                            <span style={{ color: 'var(--ink-muted)' }}>
                              ({turn.handover.reverted ? 'demo route dismissed' : turn.handover.reason})
                            </span>
                          </div>
                          <div className="handover-actions">
                            <button
                              type="button"
                              className="text-link-btn"
                              onClick={() =>
                                setExpandedHandoverId((prev) => (prev === turn.id ? null : turn.id))
                              }
                            >
                              {expandedHandoverId === turn.id ? 'Hide check' : 'Inspect'}
                            </button>
                            <button type="button" className="text-link-btn" onClick={onNavigateEvals}>
                              Eval
                            </button>
                            {turn.source !== 'daemon' && !turn.handover.reverted && (
                              <button
                                type="button"
                                className="text-link-btn accent"
                                onClick={() => onUndoHandover(turn.id)}
                              >
                                Dismiss demo route
                              </button>
                            )}
                          </div>
                        </div>

                        {expandedHandoverId === turn.id && (
                          <div className="handover-detail">
                            <div>verifier: {turn.handover.verifierCmd}</div>
                            <div>Route reported by the model. Check the original runner output.</div>
                            <div>Cache reuse has not been measured.</div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="turn-meta">
                      {turn.brand && <BrandLogo brand={turn.brand} size={15} />}
                      <span className="mono-tag">{turn.source === 'daemon' ? 'Daemon reply' : turn.source === 'unavailable' ? 'Disconnected' : 'Demo reply'}</span>
                      <span className="turn-model-name">{turn.modelName}</span>
                      <span className="turn-mono-stat">
                        {turn.timestamp}
                        {turn.latencyMs ? ` · ${(turn.latencyMs / 1000).toFixed(2)}s` : ''}
                        {turn.costUsd !== undefined
                          ? turn.costUsd === 0
                            ? ' · $0.00 local'
                            : ` · $${turn.costUsd.toFixed(3)}`
                          : ''}
                      </span>
                    </div>

                    <div className="turn-body">
                      <p>{turn.content}</p>
                      {turn.source !== 'unavailable' && <div className="proof-link">
                        <span>{turn.logSummary ?? 'No independent test log attached'}</span>
                        <button onClick={() => onProof(turn.id)}>{turn.logSummary ? 'Replace summary' : 'Check a log in Proof'} ↗</button>
                      </div>}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {threadTimeline && (
            <div className="thread-scrubber" title="Thread Timeline">
              {turns.map((t, i) => (
                <div
                  key={t.id}
                  className={`scrub-tick ${i === turns.length - 1 ? 'active' : ''}`}
                  title={`${t.role === 'user' ? 'Prompt' : t.modelName} (${t.timestamp})`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Whisper-Quiet Single-Line Sub-Agent Swarm Ticker right above Composer */}
        <div className="swarm-ticker-anchor">
          {swarmTrayOpen && activeLane && (
            <div className="swarm-popover-tray">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <BrandLogo brand={activeLane.brand} size={13} />
                  <strong style={{ fontSize: 12, color: 'var(--ink-primary)', fontWeight: 500 }}>
                    {activeLane.role}
                  </strong>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    {activeLane.modelName} · {activeLane.progressPct}% · {activeLane.tokensUsed} tok
                  </span>
                </div>
                <button type="button" className="text-link-btn" onClick={() => setSwarmTrayOpen(false)}>
                  Close
                </button>
              </div>

              <div style={{ fontSize: 11.5, color: 'var(--ink-body)' }}>{activeLane.currentNote}</div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() =>
                    onSteerLane(activeLane.id, activeLane.status === 'paused' ? 'resume' : 'pause', '')
                  }
                >
                  {activeLane.status === 'paused' ? 'Resume' : 'Pause'}
                </button>

                <select
                  className="select-field"
                  style={{ height: 24, fontSize: 11 }}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) onSteerLane(activeLane.id, 'swap_model', e.target.value);
                  }}
                >
                  <option value="">Swap lane model...</option>
                  {swapTargets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.price})
                    </option>
                  ))}
                </select>

                <input
                  className="input-field"
                  style={{ height: 24, flex: 1, minWidth: 140, fontSize: 11 }}
                  placeholder="Steer this sub-agent mid-flight..."
                  value={steerNote}
                  onChange={(e) => setSteerNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && steerNote.trim()) {
                      onSteerLane(activeLane.id, 'steer', steerNote.trim());
                      setSteerNote('');
                    }
                  }}
                />
                <button
                  type="button"
                  className="mini-btn primary"
                  style={{ height: 24 }}
                  onClick={() => {
                    if (steerNote.trim()) {
                      onSteerLane(activeLane.id, 'steer', steerNote.trim());
                      setSteerNote('');
                    }
                  }}
                >
                  Steer
                </button>
              </div>
            </div>
          )}

          <div className="swarm-one-line" role="region" aria-label="Active sub-agents">
            <span className="swarm-one-label">
              {depth === 'simple' ? 'Checks' : 'Swarm'}
            </span>
            <div className="swarm-one-lanes">
              {swarmLanes.map((lane) => (
                <button
                  key={lane.id}
                  type="button"
                  className={`swarm-micro-item ${swarmTrayOpen && selectedLaneId === lane.id ? 'active' : ''}`}
                  onClick={() => {
                    if (swarmTrayOpen && selectedLaneId === lane.id) {
                      setSwarmTrayOpen(false);
                    } else {
                      setSelectedLaneId(lane.id);
                      setSwarmTrayOpen(true);
                    }
                  }}
                  title={`${lane.role} (${lane.modelName}): ${lane.currentNote}`}
                >
                  <span
                    className={`status-dot ${
                      lane.status === 'verified' ? 'pass' : lane.status === 'paused' ? 'warn' : 'accent'
                    }`}
                  />
                  <BrandLogo brand={lane.brand} size={11} />
                  <span>{lane.role}</span>
                  <span className="swarm-micro-pct">{lane.progressPct}%</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="text-link-btn"
              style={{ fontSize: 10.5, marginLeft: 'auto', flexShrink: 0 }}
              onClick={() => setSwarmTrayOpen((v) => !v)}
            >
              {swarmTrayOpen ? 'Hide' : 'Steer'}
            </button>
          </div>
        </div>

        {/* Floating or Docked Composer */}
        <div className={`composer-zone ${floatingComposer ? '' : 'docked'}`}>
          <form className="composer-box" onSubmit={handleSubmit}>
            {pendingAttachment && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="mono-tag accent">
                  <IconPaperclip size={11} />
                  {pendingAttachment.name} -&gt; Topic: {pendingAttachment.topicName}
                </span>
                <button
                  type="button"
                  className="text-link-btn"
                  onClick={() => setPendingAttachment(null)}
                >
                  Remove
                </button>
              </div>
            )}

            {attachOpen && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: 8,
                  borderRadius: 'var(--radius-control)',
                  background: 'var(--bg-recessed)',
                  border: '1px solid var(--border-hairline)',
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Auto-ingest to Research:</span>
                <input
                  className="input-field"
                  style={{ height: 26, width: 170 }}
                  value={attachFileName}
                  onChange={(e) => setAttachFileName(e.target.value)}
                />
                <select
                  className="select-field"
                  style={{ height: 26 }}
                  value={attachTopicId}
                  onChange={(e) => setAttachTopicId(e.target.value)}
                >
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      Topic: {t.name}
                    </option>
                  ))}
                </select>
                <button type="button" className="mini-btn primary" onClick={handleAttachConfirm}>
                  Attach &amp; Index
                </button>
              </div>
            )}

            <textarea
              className="composer-input"
              placeholder={`Ask ${activeWorkspace.name}... (try "audit race condition" or "scientific benchmark")`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
            />

            <div className="composer-bar">
              <div className="composer-left">
                <label className="model-select-btn" title="Choose Auto routing or pin any top 2026 frontier or local model">
                  <BrandLogo brand={selectedModel.brand} size={14} />
                  <select
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--ink-primary)',
                      fontSize: 12,
                      outline: 'none',
                      cursor: 'pointer',
                    }}
                  >
                    {MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id} style={{ background: '#140B0D', color: '#F5E9EA' }}>
                        {m.name} ({m.authMode === 'CLI Sub / API' ? 'CLI Sub · ' : ''}{m.price})
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className={`icon-toggle ${attachOpen || pendingAttachment ? 'on' : ''}`}
                  title="Attach PDF or document and route into a Research Topic Cluster"
                  onClick={() => setAttachOpen((v) => !v)}
                >
                  <IconPaperclip size={15} />
                </button>

                <span className="kv-whisper" title="Example cache rate">
                  Demo KV {activeWorkspace.kvHitRate}%
                </span>
              </div>

              <div className="composer-right">
                {!isAutoModel && (
                  <div className="seg-group" title="Reasoning effort for pinned model">
                    {(['low', 'med', 'high'] as EffortLevel[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`seg-btn ${effort === lvl ? 'active' : ''}`}
                        onClick={() => setEffort(lvl)}
                      >
                        {lvl === 'low' ? 'Low' : lvl === 'med' ? 'Med' : 'High'}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  className={`icon-toggle ${voiceActive ? 'on' : ''}`}
                  title="Voice dictation"
                  onClick={() => {
                    setVoiceActive((v) => !v);
                    if (!voiceActive && !prompt) {
                      setPrompt('Run a scientific benchmark comparing sliding-window vs token-bucket locks');
                    }
                  }}
                >
                  <IconMic size={15} />
                </button>

                <button type="submit" className="send-btn" title="Send (Enter)" disabled={sending}>
                  <IconArrowUp size={15} />
                </button>
              </div>
            </div>
          </form>
        </div>
      </section>

      {/* Right Live Action Surface (Context | Files | Browser, auto-opens on folder/URL) */}
      <aside className={`ws-inspector ${!rightOpen ? 'collapsed' : ''} ${rightOpen && isNarrowRight ? 'overlay-peek' : ''}`}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 10px',
            borderBottom: '1px solid var(--border-hairline)',
            flexShrink: 0,
          }}
        >
          <div className="seg-group" style={{ width: '100%' }}>
            {(
              [
                { id: 'context', label: 'Context' },
                { id: 'files', label: 'Files' },
                { id: 'browser', label: 'Browser' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                className={`seg-btn ${rightTab === t.id ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setRightTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="scroll-col drawer-scroll">
          {rightTab === 'context' && (
            <>
              <div>
                <div className="section-heading">
                  <span className="section-heading-left">
                    <IconSpark size={12} /> Demo cache
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--pass)' }}>
                    {activeWorkspace.kvHitRate}% hit
                  </span>
                </div>
                <div className="hairline-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="meter-track" style={{ height: 8 }}>
                    <div className="meter-fill" style={{ width: `${activeWorkspace.kvHitRate}%`, background: 'var(--pass)' }} />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>System + Workspace Rules</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--pass)' }}>Locked · 100%</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>MEMORY.md (5.4 KB / 8 KB)</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--pass)' }}>Deferred · 96%</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Active Turn Tail</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>Dynamic · 410 tok</span>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <div className="section-heading">
                  <span className="section-heading-left">Pulled Evidence</span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>icm.py</span>
                </div>
                <div className="hairline-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-primary)', fontWeight: 500 }}>
                    Q4 Revenue Review.pdf
                  </div>
                  <blockquote className="verbatim-quote" style={{ fontSize: 13.5 }}>
                    Promotional code redemptions must enforce a strict 18.5% net contribution floor and single-use atomic row locking.
                  </blockquote>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className="mono-tag pass">Verbatim p.7</span>
                    <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Pricing &amp; Guardrails</span>
                  </div>
                </div>
              </div>

              <div>
                <div className="section-heading">
                  <span className="section-heading-left">
                    <IconShield size={12} /> Active Guardrails
                  </span>
                </div>
                <div className="hairline-panel">
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Realm Seatbelt</span>
                    <span className="mono-tag pass">{activeWorkspace.realm}</span>
                  </div>
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Keychain .env</span>
                    <span className="mono-tag pass">4 sealed</span>
                  </div>
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>CLI Subscriptions</span>
                    <span className="mono-tag pass">claude · agy · codex</span>
                  </div>
                </div>
              </div>
            </>
          )}

          {rightTab === 'files' && (
            <>
              <div className="hairline-panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>
                    {liveFiles ? 'Live Local Repo' : activeWorkspace.repoLabel}
                  </span>
                  <span className="mono-tag pass">Fast Lane · Tier-1</span>
                </div>
                {liveRyleClient.isLive && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void loadRealFolder(liveFolderPath);
                    }}
                    style={{ display: 'flex', gap: 5 }}
                  >
                    <input
                      className="input-field"
                      style={{ flex: 1, height: 26, fontFamily: 'var(--font-mono)', fontSize: 11 }}
                      placeholder="/path/to/local/repo"
                      value={liveFolderPath}
                      onChange={(e) => setLiveFolderPath(e.target.value)}
                    />
                    <button type="submit" className="mini-btn" style={{ height: 26 }}>Open</button>
                  </form>
                )}
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  Secret paths (.env, keys) are automatically excluded. Quick file reads route to Ollama / Gemini Helium.
                </div>
              </div>

              <div>
                <div className="section-heading">
                  <span className="section-heading-left">
                    <IconFolder size={12} /> {liveFiles ? `Files (${liveFiles.length})` : 'Workspace Tree'}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 190, overflowY: 'auto' }}>
                  {(liveFiles
                    ? liveFiles.map((f) => ({ name: f.path, tag: f.ext }))
                    : Object.keys(workspaceFiles).map((k) => ({ name: k, tag: workspaceFiles[k].lang }))
                  ).map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      className={`chat-item ${activeFile === item.name ? 'active' : ''}`}
                      onClick={() => void handleSelectFile(item.name)}
                    >
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.name}
                      </span>
                      <span className="mono-tag" style={{ fontSize: 10 }}>{item.tag}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="section-heading">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activeFile}</span>
                  <button
                    type="button"
                    className="text-link-btn accent"
                    onClick={() => void runFastLanePrompt(`Quick Fast-Lane inspect of ${activeFile}: summarize key logic and edge cases.`)}
                  >
                    Ask Fast Lane
                  </button>
                </div>
                <div className="diff-block" style={{ fontSize: 11, lineHeight: 1.5, maxHeight: 240, overflowY: 'auto' }}>
                  {(liveFileLines ?? workspaceFiles[activeFile]?.lines ?? []).map((ln, idx) => (
                    <div key={idx} style={{ whiteSpace: 'pre' }}>
                      <span style={{ color: 'var(--ink-muted)', marginRight: 8 }}>{idx + 1}</span>
                      <span style={{ color: 'var(--ink-primary)' }}>{ln}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {rightTab === 'browser' && (
            <>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="input-field"
                  style={{ flex: 1, height: 28, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
                  value={browserUrl}
                  onChange={(e) => setBrowserUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="mini-btn"
                  style={{ height: 28 }}
                  onClick={() => setBrowserLiveFrame((v) => !v)}
                >
                  {browserLiveFrame ? 'DOM' : 'Live'}
                </button>
              </div>

              <div className="hairline-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-primary)', fontWeight: 500 }}>
                    <BrandLogo brand="gemini" size={13} /> Fast-Lane DOM Agent
                  </span>
                  <span className="mono-tag pass">Tier-1 · &lt;600ms</span>
                </div>

                {browserLiveFrame && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(browserUrl) ? (
                  <iframe
                    src={browserUrl}
                    title="Localhost Live Preview"
                    sandbox="allow-scripts allow-same-origin allow-forms"
                    style={{
                      width: '100%',
                      height: 220,
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-control)',
                      background: '#0E0809',
                    }}
                  />
                ) : (
                  <div
                    style={{
                      height: 150,
                      borderRadius: 'var(--radius-control)',
                      border: '1px solid var(--border-hairline)',
                      background: 'var(--bg-recessed)',
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                      {browserLiveFrame ? 'Sandbox iframe restricted to localhost URLs' : `PREVIEW · ${browserUrl}`}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-primary)' }}>
                      Interactive DOM surface ready for Fast-Lane inspection
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="mono-tag pass">a11y tree ready</span>
                      <span className="mono-tag">0 console errors</span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  className="mini-btn primary"
                  style={{ height: 28 }}
                  onClick={() => void runFastLanePrompt(`Fast-Lane browser check on ${browserUrl}: verify primary actions and layout.`)}
                >
                  Run Fast-Lane Browser Check
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
      {/* Compact Floating Ryle Seal & Custom Favicon Picker */}
      {faviconTargetWs && (
        <div className="modal-backdrop" onClick={() => setFaviconTargetId(null)}>
          <div className="guide-sheet" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="guide-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span className="ws-seal-btn" style={{ width: 28, height: 28 }}>
                  <WorkspaceFavicon value={faviconTargetWs.favicon} name={faviconTargetWs.name} size={16} />
                </span>
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 14 }}>
                    Workspace Seal · {faviconTargetWs.name}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Pick a Ryle Japanese crest ($0 vector), paste an emoji, or upload a favicon.
                  </div>
                </div>
              </div>
              <button type="button" className="mini-btn" onClick={() => setFaviconTargetId(null)}>Esc</button>
            </div>

            <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="glyph-grid">
                {RYLE_GLYPHS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`glyph-tile ${faviconTargetWs.favicon === g.id ? 'active' : ''}`}
                    onClick={() => {
                      onUpdateWorkspaceFavicon(faviconTargetWs.id, g.id);
                      setFaviconTargetId(null);
                    }}
                  >
                    <RyleGlyphSvg id={g.id} size={18} />
                    <span>{g.label}</span>
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  className="input-field"
                  style={{ flex: 1 }}
                  placeholder="Or paste custom emoji / letter..."
                  value={customEmojiDraft}
                  onChange={(e) => setCustomEmojiDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="mini-btn primary"
                  style={{ height: 32, padding: '0 12px' }}
                  onClick={() => {
                    if (!customEmojiDraft.trim()) return;
                    onUpdateWorkspaceFavicon(faviconTargetWs.id, customEmojiDraft.trim());
                    setFaviconTargetId(null);
                  }}
                >
                  Apply
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <label className="mini-btn" style={{ height: 28, padding: '0 10px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                  Upload PNG / SVG
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') {
                          onUpdateWorkspaceFavicon(faviconTargetWs.id, reader.result);
                          setFaviconTargetId(null);
                        }
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>

                <button
                  type="button"
                  className="text-link-btn"
                  onClick={() => {
                    onUpdateWorkspaceFavicon(faviconTargetWs.id, pickDefaultGlyph(faviconTargetWs.name));
                    setFaviconTargetId(null);
                  }}
                >
                  Auto-assign Ryle Seal ($0)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
