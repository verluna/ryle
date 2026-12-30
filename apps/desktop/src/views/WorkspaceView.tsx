import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatMarkdown } from '../components/ChatMarkdown';
import { BrandLogo, inferModelBrand } from '../components/icons/BrandLogos';
import { RYLE_GLYPHS, RyleGlyphSvg, WorkspaceFavicon, pickDefaultGlyph } from '../components/icons/RyleGlyphs';
import { liveRyleClient, type WorkspaceFileEntry } from '../transport/liveClient';
import { useLocalVoice } from '../utils/useLocalVoice';
import {
  IconArrowUp,
  IconChatPlus,
  IconFolder,
  IconMic,
  IconPaperclip,
  IconPlus,
  IconShield,
  IconSidebarLeft,
  IconSidebarRight,
} from '../components/icons/UiIcons';
import { MODEL_OPTIONS } from '../transport/mockClient';
import {
  formatTurnCost,
  isPassingTurnStatus,
  loadStickyComposerPrefs,
  saveStickyComposerPrefs,
  type ChatTurn,
  type DepthMode,
  type EffortLevel,
  type ProposedAction,
  type RealmId,
  type RealmSettings,
  type ResearchTopic,
  type StagedCitation,
  type SwarmLane,
  type Workspace,
} from '../transport/types';

export interface ChatThreadSummary {
  id: string;
  title: string;
  time: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceFavicon?: string;
}

interface WorkspaceViewProps {
  realm: RealmId;
  daemonLive: boolean;
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  onSelectWorkspace: (id: string) => void;
  onAddWorkspace: (name: string, repoLabel: string, repoType: 'github' | 'local', favicon?: string) => void;
  onRenameWorkspace?: (workspaceId: string, name: string) => void;
  onCloseWorkspace?: (workspaceId: string) => void;
  onUpdateWorkspaceFavicon: (workspaceId: string, favicon: string) => void;
  chatThreads: ChatThreadSummary[];
  threadsByWorkspace?: Record<string, ChatThreadSummary[]>;
  allRecentChats?: ChatThreadSummary[];
  activeChatId: string;
  onSelectChat: (chatId: string) => void;
  onSelectWorkspaceChat?: (workspaceId: string, chatId: string) => void;
  onCreateNewChat: (targetWorkspaceId?: string) => void;
  onDeleteChat: (chatId: string, targetWorkspaceId?: string) => void;
  onRenameChat: (chatId: string, title: string, targetWorkspaceId?: string) => Promise<void>;
  onReconcileRequest: (requestId: string) => Promise<{ ok: boolean; found: boolean; status: string; inFlight?: boolean; assistantTurn: ChatTurn | null }>;
  stagedCitations?: StagedCitation[];
  onRemoveStagedCitation?: (docId: string, startChar: number) => void;
  onClearStagedCitations?: () => void;
  turns: ChatTurn[];
  onSendChat: (params: {
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
    citations?: StagedCitation[];
    fastLane?: boolean;
    signal?: AbortSignal;
    workspacePath?: string;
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
  onNavigateEvals: () => void;
  onNavigateConnections?: () => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  realm,
  daemonLive,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onAddWorkspace,
  onRenameWorkspace,
  onCloseWorkspace,
  onUpdateWorkspaceFavicon,
  chatThreads,
  threadsByWorkspace,
  allRecentChats,
  activeChatId,
  onSelectChat,
  onSelectWorkspaceChat,
  onCreateNewChat,
  onDeleteChat,
  onRenameChat,
  onReconcileRequest,
  stagedCitations = [],
  onRemoveStagedCitation,
  onClearStagedCitations,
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
  onNavigateEvals,
  onNavigateConnections,
}) => {
  const scopeKey = `${realm}:${activeWorkspace.id}:${activeChatId}`;
  const [draftsByScope, setDraftsByScope] = useState<Record<string, string>>({});
  const prompt = draftsByScope[scopeKey] ?? '';
  const setPrompt = (val: string) => setDraftsByScope((prev) => ({ ...prev, [scopeKey]: val }));

  const validModelIds = useMemo(() => new Set(MODEL_OPTIONS.map((m) => m.id)), []);
  const initialSticky = useMemo(
    () => loadStickyComposerPrefs(typeof window !== 'undefined' ? window.localStorage : null, realm, activeWorkspace.id, validModelIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [modelId, setModelIdState] = useState(initialSticky.modelId);
  const [effort, setEffortState] = useState<EffortLevel>(initialSticky.effort);

  useEffect(() => {
    const next = loadStickyComposerPrefs(typeof window !== 'undefined' ? window.localStorage : null, realm, activeWorkspace.id, validModelIds);
    setModelIdState(next.modelId);
    setEffortState(next.effort);
  }, [realm, activeWorkspace.id, validModelIds]);

  const setModelId = (nextId: string) => {
    setModelIdState(nextId);
    saveStickyComposerPrefs(typeof window !== 'undefined' ? window.localStorage : null, realm, activeWorkspace.id, { modelId: nextId });
  };

  const setEffort = (nextEffort: EffortLevel) => {
    setEffortState(nextEffort);
    saveStickyComposerPrefs(typeof window !== 'undefined' ? window.localStorage : null, realm, activeWorkspace.id, { effort: nextEffort });
  };

  const [realmPolicy, setRealmPolicy] = useState<RealmSettings | null>(null);

  useEffect(() => {
    if (!daemonLive) {
      setRealmPolicy(null);
      return;
    }
    let cancelled = false;
    void liveRyleClient.getSettings().then((res) => {
      if (!cancelled && res.ok) setRealmPolicy(res.settings);
    });
    return () => {
      cancelled = true;
    };
  }, [realm, daemonLive]);
  const [expandedHandoverId, setExpandedHandoverId] = useState<string | null>(null);
  const [inspectTurnId, setInspectTurnId] = useState<string | null>(null);
  const [moreTurnId, setMoreTurnId] = useState<string | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [reconcileNoteByTurn, setReconcileNoteByTurn] = useState<Record<string, string>>({});
  const [savedEvalIds, setSavedEvalIds] = useState<Record<string, boolean>>({});
  const [swarmTrayOpen, setSwarmTrayOpen] = useState(false);
  const [selectedLaneId, setSelectedLaneId] = useState<string>(swarmLanes[0]?.id ?? 'lane-1');
  const [steerNote, setSteerNote] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachTopicId, setAttachTopicId] = useState('');
  const [attachTopics, setAttachTopics] = useState<Array<{ topicId: string; name: string }>>([]);
  const [attachQuickTopic, setAttachQuickTopic] = useState('');
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<{ name: string; topicName: string } | null>(null);
  const [addingRepo, setAddingRepo] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoPath, setNewRepoPath] = useState('');
  const [chatFilter, setChatFilter] = useState('');
  const [expandedWsIds, setExpandedWsIds] = useState<Record<string, boolean>>({ [activeWorkspace.id]: true });
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [faviconTargetId, setFaviconTargetId] = useState<string | null>(null);
  const [customEmojiDraft, setCustomEmojiDraft] = useState('');
  const [sending, setSending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const chatStreamRef = useRef<HTMLDivElement | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [rightTab, setRightTab] = useState<'context' | 'files' | 'browser'>('context');
  const [browserUrl, setBrowserUrl] = useState('http://127.0.0.1:1420');
  const [browserRef, setBrowserRef] = useState('');
  const [browserFillText, setBrowserFillText] = useState('');
  const [browserSnapshot, setBrowserSnapshot] = useState('');
  const [browserStatus, setBrowserStatus] = useState<string | null>(null);
  const [browserBusy, setBrowserBusy] = useState(false);
  const [activeFile, setActiveFile] = useState('orders.py');
  const [liveFolderPath, setLiveFolderPath] = useState('');
  const [liveFiles, setLiveFiles] = useState<WorkspaceFileEntry[] | null>(null);
  const [liveFileLines, setLiveFileLines] = useState<string[] | null>(null);
  const [selLineStart, setSelLineStart] = useState<number | null>(null);
  const [selLineEnd, setSelLineEnd] = useState<number | null>(null);
  const [actionOverrides, setActionOverrides] = useState<Record<string, Partial<ProposedAction>>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [renamingWsId, setRenamingWsId] = useState<string | null>(null);
  const [renameWsDraft, setRenameWsDraft] = useState('');
  const [ctxMenu, setCtxMenu] = useState<
    | null
    | { kind: 'workspace'; x: number; y: number; ws: Workspace }
    | { kind: 'chat'; x: number; y: number; wsId: string; chatId: string; title: string }
  >(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const openWorkspaceContextMenu = (e: React.MouseEvent, ws: Workspace) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({
      kind: 'workspace',
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 196)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 172)),
      ws,
    });
  };

  const openChatContextMenu = (e: React.MouseEvent, targetWsId: string, chatId: string, title: string) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({
      kind: 'chat',
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 196)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 140)),
      wsId: targetWsId,
      chatId,
      title,
    });
  };

  const handleApproveProposedAction = async (act: ProposedAction) => {
    setBusyActionId(act.id);
    try {
      if (act.kind === 'file_edit') {
        const wsPath = act.workspacePath || liveFolderPath || (activeWorkspace.repoType === 'local' ? activeWorkspace.repoLabel : '');
        const res = await liveRyleClient.applyWorkspaceEdit({
          workspaceId: activeWorkspace.id,
          workspacePath: wsPath,
          relPath: act.relPath || '',
          find: act.find,
          replace: act.replace,
          newContent: act.newContent,
          expectedBaseSha256: act.baseSha256,
        });
        setActionOverrides((prev) => ({
          ...prev,
          [act.id]: {
            status: res.ok && res.applied ? 'approved' : 'failed',
            afterSha256: res.afterSha256,
            resultNote: res.note,
          },
        }));
        if (res.ok && res.applied && liveFolderPath) {
          void loadRealFolder(liveFolderPath);
        }
      } else {
        const res = await liveRyleClient.callMcpTool({
          workspaceId: activeWorkspace.id,
          serverName: act.serverName || '',
          toolName: act.toolName || '',
          arguments: act.arguments ?? {},
          actionId: act.id,
        });
        setActionOverrides((prev) => ({
          ...prev,
          [act.id]: {
            status: res.ok ? 'approved' : res.quarantined ? 'blocked' : 'failed',
            resultNote: res.note,
            resultOutput: res.output,
            latencyMs: res.latencyMs,
          },
        }));
      }
    } catch (err) {
      setActionOverrides((prev) => ({
        ...prev,
        [act.id]: {
          status: 'failed',
          resultNote: err instanceof Error ? err.message : 'Action execution failed',
        },
      }));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSaveTurnOutcome = async (turn: ChatTurn, turnIdx: number) => {
    const passed = isPassingTurnStatus(turn.executionStatus);
    await liveRyleClient.saveEvalCase({
      workspaceId: activeWorkspace.id,
      caseId: `turn-${turn.id}`,
      promptSummary: turn.content.slice(0, 180),
      escalated: Boolean(turn.handover),
      baselinePassed: !turn.handover && passed,
      candidatePassed: passed,
    });
    const userTurn =
      (turn.requestId ? turns.find((t) => t.id === turn.requestId && t.role === 'user') : undefined) ??
      [...turns.slice(0, turnIdx)].reverse().find((t) => t.role === 'user');
    if (userTurn && userTurn.content.trim()) {
      const safeCaseId = `pc-${userTurn.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48)}`;
      await liveRyleClient
        .savePairedEvalCase({
          workspaceId: activeWorkspace.id,
          caseId: safeCaseId,
          prompt: userTurn.content.trim().slice(0, 2000),
          verifierType: 'not_contains',
          verifierValue: 'Traceback (most recent call last)',
          sourceTurnId: userTurn.id,
        })
        .catch(() => {});
    }
    setSavedEvalIds((prev) => ({ ...prev, [turn.id]: true }));
  };

  const handleRejectProposedAction = async (act: ProposedAction) => {
    const target = act.kind === 'file_edit' ? act.relPath || 'file' : `${act.serverName || 'mcp'}.${act.toolName || 'tool'}`;
    await liveRyleClient.rejectAction({
      workspaceId: activeWorkspace.id,
      actionId: act.id,
      kind: act.kind,
      target,
    });
    setActionOverrides((prev) => ({
      ...prev,
      [act.id]: { status: 'rejected', resultNote: 'Rejected by user; logged to trace-audit.jsonl.' },
    }));
  };

  const appendVoiceTranscript = useCallback(
    (spoken: string) => {
      setDraftsByScope((prev) => {
        const cur = prev[scopeKey] ?? '';
        return { ...prev, [scopeKey]: cur ? `${cur} ${spoken}` : spoken };
      });
    },
    [scopeKey]
  );
  const voice = useLocalVoice(activeWorkspace.id, appendVoiceTranscript);
  const voiceListening = voice.listening;
  const voiceNote = voice.note;
  const toggleVoiceDictation = () => void voice.toggle();

  // Clear transient attachments, voice dictation & line selection on scope switch (Codex Proposal #2)
  useEffect(() => {
    voice.stop();
    voice.clearNote();
    setPendingAttachment(null);
    setAttachOpen(false);
    setMoreTurnId(null);
    setSelLineStart(null);
    setSelLineEnd(null);
  }, [scopeKey]);

  const runBrowser = async (action: 'open' | 'snapshot' | 'click' | 'fill' | 'close') => {
    setBrowserBusy(true);
    setBrowserStatus(null);
    try {
      const res = await liveRyleClient.browserAction({
        workspaceId: activeWorkspace.id,
        action,
        ...(action === 'open' ? { url: browserUrl.trim() } : {}),
        ...(action === 'click' || action === 'fill' ? { ref: browserRef.trim() } : {}),
        ...(action === 'fill' ? { text: browserFillText } : {}),
      });
      if (res.output) setBrowserSnapshot(res.output);
      if (action === 'close') setBrowserSnapshot('');
      setBrowserStatus(res.ok ? `${action} OK (${res.latencyMs ?? 0}ms)` : (res.note || res.status));
    } catch (err) {
      setBrowserStatus(err instanceof Error ? err.message : 'Browser action failed');
    } finally {
      setBrowserBusy(false);
    }
  };

  // Escape dismisses transient UI first (Codex 1D-A verdict)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (faviconTargetId) { setFaviconTargetId(null); return; }
      if (renamingChatId) { setRenamingChatId(null); return; }
      if (attachOpen) { setAttachOpen(false); return; }
      if (addingRepo) { setAddingRepo(false); return; }
      if (moreTurnId) { setMoreTurnId(null); return; }
      if (swarmTrayOpen) { setSwarmTrayOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [faviconTargetId, renamingChatId, attachOpen, addingRepo, moreTurnId, swarmTrayOpen]);

  // Hold the reader's place: auto-follow only when near bottom (Codex Proposal #4)
  useEffect(() => {
    const el = chatStreamRef.current;
    if (!el || !isNearBottom) return;
    el.scrollTop = el.scrollHeight;
  }, [turns, isNearBottom]);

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

  const toggleActionPane = (tab: 'context' | 'files') => {
    if (rightOpen && rightTab === tab) {
      onToggleRight();
    } else {
      setRightTab(tab);
      if (!rightOpen) onToggleRight();
    }
  };

  const selectedModel = useMemo(
    () => MODEL_OPTIONS.find((m) => m.id === modelId) ?? MODEL_OPTIONS[0],
    [modelId]
  );

  const isAutoModel = modelId === 'auto';
  const activeLane = swarmLanes.find((l) => l.id === selectedLaneId) ?? swarmLanes[0];
  const activeThreadTitle = chatThreads.find((c) => c.id === activeChatId)?.title ?? 'Main Thread';
  const recentSource = allRecentChats && allRecentChats.length > 0 ? allRecentChats : chatThreads;
  const filteredThreads = useMemo(() => {
    const q = chatFilter.trim().toLowerCase();
    if (!q) return recentSource;
    return recentSource.filter(
      (c) => c.title.toLowerCase().includes(q) || (c.workspaceName || '').toLowerCase().includes(q)
    );
  }, [recentSource, chatFilter]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || sending) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setSending(true);
    setPrompt('');
    try {
      await onSendChat({
        prompt: trimmed,
        modelMode: isAutoModel ? 'auto' : 'manual',
        modelId,
        effort,
        attachment: pendingAttachment,
        citations: stagedCitations.length ? stagedCitations : undefined,
        signal: ctrl.signal,
        workspacePath: liveFolderPath || (activeWorkspace.repoType === 'local' ? activeWorkspace.repoLabel : undefined),
      });
      setPendingAttachment(null);
      onClearStagedCitations?.();
    } catch {
      // Restore draft on preflight error (Codex Proposal #2)
      setPrompt(trimmed);
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  };

  useEffect(() => {
    if (!attachOpen) return;
    setAttachError(null);
    if (!liveRyleClient.isLive) {
      const demo = topics.map((t) => ({ topicId: t.id, name: t.name }));
      setAttachTopics(demo);
      setAttachTopicId((prev) => (demo.some((t) => t.topicId === prev) ? prev : (demo[0]?.topicId ?? '')));
      return;
    }
    let alive = true;
    void liveRyleClient.listResearchTopics(activeWorkspace.id).then((res) => {
      if (!alive) return;
      if (!res.ok) {
        setAttachError(res.error || 'Could not load Research topics.');
        setAttachTopics([]);
        return;
      }
      const list = res.topics.map((t) => ({ topicId: t.topicId, name: t.name }));
      setAttachTopics(list);
      setAttachTopicId((prev) => (list.some((t) => t.topicId === prev) ? prev : (list[0]?.topicId ?? '')));
    });
    return () => {
      alive = false;
    };
  }, [attachOpen, activeWorkspace.id, topics]);

  const handleCreateAttachTopic = async () => {
    const trimmed = attachQuickTopic.trim();
    if (!trimmed) return;
    setAttachBusy(true);
    setAttachError(null);
    try {
      const res = await liveRyleClient.createResearchTopic(activeWorkspace.id, trimmed);
      if (!res.ok || !res.topic) {
        setAttachError(res.error || 'Could not create topic.');
        return;
      }
      setAttachTopics((prev) => [...prev, { topicId: res.topic!.topicId, name: res.topic!.name }]);
      setAttachTopicId(res.topic.topicId);
      setAttachQuickTopic('');
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : 'Could not create topic.');
    } finally {
      setAttachBusy(false);
    }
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
              <form onSubmit={handleCreateWorkspace} className="ws-create-card">
                <input
                  className="input-field"
                  placeholder="Workspace name"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                />
                <div className="ws-create-path-row">
                  <input
                    className="input-field"
                    style={{ flex: 1, minWidth: 0 }}
                    placeholder="~/path or repo"
                    value={newRepoPath}
                    onChange={(e) => setNewRepoPath(e.target.value)}
                  />
                  <button
                    type="button"
                    className="ws-create-browse"
                    title="Choose local folder via macOS Finder"
                    onClick={async () => {
                      const picked = await liveRyleClient.pickDirectory();
                      if (picked.ok && picked.path) {
                        setNewRepoPath(picked.path);
                        if (!newRepoName.trim() && picked.name) setNewRepoName(picked.name);
                      }
                    }}
                  >
                    <IconFolder size={12} />
                    <span>Pick</span>
                  </button>
                </div>
                <div className="ws-create-actions">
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
              {workspaces.map((ws) => {
                const isExpanded = Boolean(expandedWsIds[ws.id]);
                const wsChats = threadsByWorkspace?.[ws.id] ?? (ws.id === activeWorkspace.id ? chatThreads : []);
                return (
                  <div key={ws.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div
                      role="button"
                      tabIndex={0}
                      className={`ws-card ${ws.id === activeWorkspace.id ? 'active' : ''}`}
                      onClick={() => {
                        if (renamingWsId === ws.id) return;
                        onSelectWorkspace(ws.id);
                        setExpandedWsIds((prev) => ({ [ws.id]: !prev[ws.id] }));
                      }}
                      onContextMenu={(e) => openWorkspaceContextMenu(e, ws)}
                      onKeyDown={(e) => {
                        if (renamingWsId === ws.id) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectWorkspace(ws.id);
                          setExpandedWsIds((prev) => ({ [ws.id]: !prev[ws.id] }));
                        }
                      }}
                    >
                      <div className="ws-card-top">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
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
                          {renamingWsId === ws.id ? (
                            <input
                              className="input-field"
                              autoFocus
                              style={{ flex: 1, minWidth: 0, height: 22, fontSize: 12, padding: '0 6px' }}
                              value={renameWsDraft}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenameWsDraft(e.target.value)}
                              onBlur={() => {
                                if (renameWsDraft.trim()) onRenameWorkspace?.(ws.id, renameWsDraft);
                                setRenamingWsId(null);
                              }}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                  if (renameWsDraft.trim()) onRenameWorkspace?.(ws.id, renameWsDraft);
                                  setRenamingWsId(null);
                                } else if (e.key === 'Escape') {
                                  setRenamingWsId(null);
                                }
                              }}
                            />
                          ) : (
                            <span className="ws-card-name">{ws.name}</span>
                          )}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                          {ws.id === activeWorkspace.id && (
                            <button
                              type="button"
                              className="icon-toggle"
                              style={{ width: 22, height: 22 }}
                              aria-label={`New chat in ${ws.name}`}
                              title={`New chat in ${ws.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedWsIds({ [ws.id]: true });
                                onCreateNewChat(ws.id);
                              }}
                            >
                              <IconChatPlus size={13} />
                            </button>
                          )}
                          <span className="ws-depth-tag">{ws.depth}</span>
                        </span>
                      </div>
                      <div className="ws-repo-tag">
                        {ws.repoType === 'github' ? <BrandLogo brand="github" size={12} /> : <IconFolder size={12} />}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{ws.repoLabel}</span>
                      </div>
                    </div>

                    {isExpanded && wsChats.length > 0 && (
                      <div className="ws-nested-chats">
                        {wsChats.map((wc) => {
                          const isCurrent = ws.id === activeWorkspace.id && wc.id === activeChatId;
                          return (
                            <button
                              key={`${ws.id}:${wc.id}`}
                              type="button"
                              className={`chat-item ws-nested-item ${isCurrent ? 'active' : ''}`}
                              onContextMenu={(e) => openChatContextMenu(e, ws.id, wc.id, wc.title)}
                              onClick={() => {
                                if (onSelectWorkspaceChat) onSelectWorkspaceChat(ws.id, wc.id);
                                else {
                                  onSelectWorkspace(ws.id);
                                  onSelectChat(wc.id);
                                }
                              }}
                            >
                              {renamingChatId === wc.id && ws.id === activeWorkspace.id ? (
                                <input
                                  className="input-field"
                                  autoFocus
                                  style={{ flex: 1, minWidth: 0, height: 22, fontSize: 11.5, padding: '0 6px' }}
                                  value={renameDraft}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onBlur={() => {
                                    void onRenameChat(wc.id, renameDraft, ws.id);
                                    setRenamingChatId(null);
                                  }}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                      void onRenameChat(wc.id, renameDraft, ws.id);
                                      setRenamingChatId(null);
                                    } else if (e.key === 'Escape') {
                                      setRenamingChatId(null);
                                    }
                                  }}
                                />
                              ) : (
                                <span className="chat-item-title">{wc.title}</span>
                              )}
                              <span className="chat-item-time">{wc.time}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="section-heading">
              <span className="section-heading-left">Recent Chats</span>
              <button
                type="button"
                className="icon-toggle"
                aria-label="New chat"
                title="Start a new chat in this workspace"
                onClick={() => onCreateNewChat()}
              >
                <IconChatPlus size={14} />
              </button>
            </div>
            {chatThreads.length > 2 && (
              <input
                className="input-field"
                style={{ width: '100%', height: 26, marginBottom: 6, fontSize: 11.5 }}
                placeholder="Filter loaded chats..."
                aria-label="Filter loaded chat titles"
                value={chatFilter}
                onChange={(e) => setChatFilter(e.target.value)}
              />
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {filteredThreads.map((c) => {
                const targetWsId = c.workspaceId || activeWorkspace.id;
                const isActiveRecent = targetWsId === activeWorkspace.id && c.id === activeChatId;
                return (
                <div
                  key={`${targetWsId}:${c.id}`}
                  role="button"
                  tabIndex={0}
                  className={`chat-item ${isActiveRecent ? 'active' : ''}`}
                  onContextMenu={(e) => openChatContextMenu(e, targetWsId, c.id, c.title)}
                  onClick={() => {
                    setExpandedWsIds({ [targetWsId]: true });
                    if (onSelectWorkspaceChat) onSelectWorkspaceChat(targetWsId, c.id);
                    else onSelectChat(c.id);
                  }}
                  onDoubleClick={() => {
                    if (c.id === 'main' || targetWsId !== activeWorkspace.id) return;
                    setRenamingChatId(c.id);
                    setRenameDraft(c.title);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (onSelectWorkspaceChat) onSelectWorkspaceChat(targetWsId, c.id);
                      else onSelectChat(c.id);
                    }
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                    <span title={c.workspaceName || activeWorkspace.name} style={{ flexShrink: 0, display: 'inline-flex', opacity: 0.85 }}>
                      <WorkspaceFavicon value={c.workspaceFavicon ?? activeWorkspace.favicon} name={c.workspaceName || activeWorkspace.name} size={12} />
                    </span>
                    {renamingChatId === c.id && targetWsId === activeWorkspace.id ? (
                      <input
                        className="input-field"
                        autoFocus
                        style={{ flex: 1, height: 22, fontSize: 11.5, padding: '0 6px' }}
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => {
                          void onRenameChat(c.id, renameDraft);
                          setRenamingChatId(null);
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            void onRenameChat(c.id, renameDraft);
                            setRenamingChatId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingChatId(null);
                          }
                        }}
                      />
                    ) : (
                      <span className="chat-item-title">{c.title}</span>
                    )}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <span className="chat-item-time">{c.time}</span>
                    {c.id !== 'main' && targetWsId === activeWorkspace.id && renamingChatId !== c.id && (
                      <>
                        <button
                          type="button"
                          title="Rename chat thread"
                          aria-label={`Rename ${c.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingChatId(c.id);
                            setRenameDraft(c.title);
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--ink-muted)',
                            fontSize: 10.5,
                            lineHeight: 1,
                            padding: '0 2px',
                            cursor: 'pointer',
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          title="Delete chat thread"
                          aria-label={`Delete ${c.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteChat(c.id);
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--ink-muted)',
                            fontSize: 12,
                            lineHeight: 1,
                            padding: '0 2px',
                            cursor: 'pointer',
                          }}
                        >
                          ×
                        </button>
                      </>
                    )}
                  </span>
                </div>
                );
              })}
            </div>
          </div>

          {activeWorkspace.connectedBrands.length > 0 && (
            <div>
              <div className="section-heading">
                <span className="section-heading-left">Connected Here</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                  {activeWorkspace.connectedBrands.length} active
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
          )}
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
              aria-label="Toggle Workspaces panel"
              title="Toggle Workspaces panel"
              onClick={onToggleLeft}
            >
              <IconSidebarLeft size={15} />
            </button>
            <span className="chat-breadcrumb" title={`${realm === 'personal' ? 'Personal' : 'Work'} / ${activeWorkspace.name} / ${activeThreadTitle}`}>
              <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>{realm === 'personal' ? 'Personal' : 'Work'}</span>
              <span style={{ color: 'var(--ink-muted)', margin: '0 5px' }}>/</span>
              <span className="chat-thread-title">{activeWorkspace.name}</span>
              <span style={{ color: 'var(--ink-muted)', margin: '0 5px' }}>/</span>
              <span style={{ color: 'var(--ink-body)', fontSize: 12.5 }}>{activeThreadTitle}</span>
            </span>
            <button
              type="button"
              className="mono-tag"
              title="Open repository files in right inspector"
              onClick={() => toggleActionPane('files')}
            >
              {activeWorkspace.repoLabel}
            </button>
          </div>

          <div className="chat-topbar-right">
            <button
              type="button"
              className="icon-toggle"
              aria-label="New chat"
              title="Start a fresh chat thread"
              onClick={() => onCreateNewChat()}
            >
              <IconChatPlus size={15} />
            </button>
            <div className="seg-group" role="tablist" aria-label="Right inspector pane">
              <button
                type="button"
                role="tab"
                aria-selected={rightOpen && rightTab === 'context'}
                className={`seg-btn ${rightOpen && rightTab === 'context' ? 'active' : ''}`}
                onClick={() => toggleActionPane('context')}
              >
                Context
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightOpen && rightTab === 'files'}
                className={`seg-btn ${rightOpen && rightTab === 'files' ? 'active' : ''}`}
                onClick={() => toggleActionPane('files')}
              >
                Files
              </button>
            </div>
            <button
              type="button"
              className={`icon-toggle ${rightOpen ? 'on' : ''}`}
              aria-label="Toggle Right Inspector"
              title="Toggle Right Inspector"
              onClick={onToggleRight}
            >
              <IconSidebarRight size={15} />
            </button>
          </div>
        </div>

        <div className="chat-scroll-wrap">
          <div
            ref={chatStreamRef}
            className="scroll-col chat-stream"
            onScroll={(e) => {
              const el = e.currentTarget;
              const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
              setIsNearBottom(dist < 80);
            }}
          >
            <div className="chat-inner">
              {turns.length === 0 && (
                <div className="hairline-panel" style={{ padding: '26px 22px', textAlign: 'center', marginTop: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                  <WorkspaceFavicon value={activeWorkspace.favicon} name={activeWorkspace.name} size={22} />
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color: 'var(--ink-primary)' }}>
                    New chat in {activeWorkspace.name}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink-muted)', maxWidth: 420 }}>
                    Local-first routing is active. Ask a question, attach a PDF or document into a Research topic, or inspect local workspace files on the right.
                  </div>
                </div>
              )}
              {turns.map((turn, turnIdx) => {
                const isLatestTurn = turnIdx === turns.length - 1;
                const isUnresolved = turn.executionStatus === 'failed' || turn.executionStatus === 'interrupted';
                const isStreamingTurn = sending && isLatestTurn && turn.role === 'assistant';
                return turn.role === 'user' ? (
                  <div key={turn.id} className="turn-user">
                    <div>{turn.content}</div>
                    {turn.executionStatus === 'interrupted' && (
                      <div className="turn-attachment" style={{ color: 'var(--warn)' }}>
                        <span>Interrupted before final receipt</span>
                        <span>·</span>
                        <button
                          type="button"
                          className="text-link-btn accent"
                          onClick={async () => {
                            const reqId = turn.requestId || turn.id;
                            const status = await onReconcileRequest(reqId);
                            if (status.found && status.assistantTurn) {
                              setReconcileNoteByTurn((prev) => ({ ...prev, [turn.id]: 'Recovered saved reply from daemon.' }));
                              return;
                            }
                            if (status.inFlight) {
                              setReconcileNoteByTurn((prev) => ({ ...prev, [turn.id]: 'Request is still running on daemon.' }));
                              return;
                            }
                            setReconcileNoteByTurn((prev) => ({ ...prev, [turn.id]: 'No receipt found; you can send a fresh attempt.' }));
                          }}
                        >
                          Check status
                        </button>
                        {reconcileNoteByTurn[turn.id] && (
                          <span style={{ color: 'var(--ink-muted)' }}>{reconcileNoteByTurn[turn.id]}</span>
                        )}
                      </div>
                    )}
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
                            <BrandLogo brand={inferModelBrand(turn.handover.fromName, undefined, turn.handover.fromBrand)} size={14} />
                            <span>{turn.handover.fromName}</span>
                            <span>to</span>
                            <BrandLogo brand={inferModelBrand(turn.handover.toName, undefined, turn.handover.toBrand)} size={14} />
                            <strong style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>
                              {turn.handover.toName}
                            </strong>
                            <span style={{ color: 'var(--ink-muted)' }}>
                              ({turn.handover.reverted ? 'next turn local-only' : turn.handover.reason})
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
                              {expandedHandoverId === turn.id ? 'Hide' : 'Inspect'}
                            </button>
                            <button type="button" className="text-link-btn" onClick={onNavigateEvals}>
                              Eval
                            </button>
                            {!turn.handover.reverted && (
                              <button
                                type="button"
                                className="text-link-btn accent"
                                onClick={() => onUndoHandover(turn.id)}
                              >
                                Use local next turn
                              </button>
                            )}
                          </div>
                        </div>

                        {expandedHandoverId === turn.id && (
                          <div className="handover-detail">
                            <div>verifier: {turn.handover.verifierCmd}</div>
                            <div>policy: escalate strictly on deterministic check failure (p316)</div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="turn-meta">
                      <BrandLogo brand={inferModelBrand(turn.modelId, turn.modelName, turn.brand)} size={15} />
                      <span className="turn-model-name">{turn.modelName}</span>
                      {turn.executionStatus === 'failed' && (
                        <span className="mono-tag warn" style={{ fontSize: 10 }}>Failed · not billed</span>
                      )}
                      {turn.executionStatus === 'interrupted' && (
                        <span className="mono-tag warn" style={{ fontSize: 10 }}>Interrupted · cost unknown</span>
                      )}
                      {turn.executionStatus === 'simulated' && (
                        <span className="mono-tag" style={{ fontSize: 10 }}>Simulated</span>
                      )}
                      <span className="turn-mono-stat">
                        {turn.timestamp}
                        {` · ${formatTurnCost(turn.costUsd)}`}
                      </span>
                    </div>

                    <div className="turn-body">
                      {isStreamingTurn && !turn.content.trim() ? (
                        <span className="ryle-pulse-dots" aria-label="Generating response">
                          <span />
                          <span />
                          <span />
                        </span>
                      ) : (
                        <ChatMarkdown
                          content={turn.content}
                          isStreaming={isStreamingTurn}
                          hideActionBlocks={Boolean(turn.proposedActions && turn.proposedActions.length > 0)}
                        />
                      )}
                    </div>

                    {turn.proposedActions && turn.proposedActions.length > 0 && (
                      <div className="action-cards-stack">
                        {turn.proposedActions.map((rawAct) => {
                          const act: ProposedAction = { ...rawAct, ...(actionOverrides[rawAct.id] ?? {}) };
                          const isBusy = busyActionId === act.id;
                          const targetLabel =
                            act.kind === 'file_edit'
                              ? act.relPath || 'file'
                              : `${act.serverName || 'mcp'}.${act.toolName || 'tool'}`;
                          return (
                            <div key={act.id} className={`action-card ${act.status}`}>
                              <div className="action-card-head">
                                <div className="action-card-title">
                                  <IconShield size={13} />
                                  <span className="mono-tag" style={{ fontSize: 10 }}>
                                    {act.kind === 'file_edit' ? (act.isNewFile ? 'New File' : 'File Edit') : 'MCP Tool'}
                                  </span>
                                  <span className="action-card-target" title={targetLabel}>
                                    {targetLabel}
                                  </span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                  {act.kind === 'file_edit' &&
                                    typeof act.linesAdded === 'number' &&
                                    typeof act.linesRemoved === 'number' && (
                                      <span className="mono-tag" style={{ fontSize: 10 }}>
                                        +{act.linesAdded} / -{act.linesRemoved}
                                      </span>
                                    )}
                                  <span
                                    className={`mono-tag ${act.status === 'approved' ? 'pass' : act.status === 'blocked' || act.status === 'failed' ? 'warn' : ''}`}
                                    style={{ fontSize: 10 }}
                                  >
                                    {act.status === 'pending'
                                      ? 'Awaiting approval'
                                      : act.status === 'approved'
                                        ? 'Approved'
                                        : act.status === 'rejected'
                                          ? 'Rejected'
                                          : act.status === 'blocked'
                                            ? 'Blocked'
                                            : 'Failed'}
                                  </span>
                                </div>
                              </div>

                              {act.summary && <div className="action-card-summary">{act.summary}</div>}

                              {act.kind === 'file_edit' && act.diffPreview && (
                                <pre className="action-diff-pre">
                                  {act.diffPreview.split('\n').map((line, lIdx) => {
                                    const cls =
                                      line.startsWith('+') && !line.startsWith('+++')
                                        ? 'add'
                                        : line.startsWith('-') && !line.startsWith('---')
                                          ? 'del'
                                          : line.startsWith('@@')
                                            ? 'hunk'
                                            : '';
                                    return (
                                      <span key={lIdx} className={`action-diff-line ${cls}`}>
                                        {line}
                                      </span>
                                    );
                                  })}
                                </pre>
                              )}

                              {act.kind === 'mcp_call' && (
                                <pre className="action-diff-pre">
                                  {JSON.stringify(act.arguments ?? {}, null, 2)}
                                </pre>
                              )}

                              {(act.blockReason || act.resultNote) && (
                                <div
                                  className="action-card-summary"
                                  style={{
                                    fontFamily: 'var(--font-mono)',
                                    fontSize: 11,
                                    color: act.status === 'approved' ? 'var(--pass)' : 'var(--accent)',
                                  }}
                                >
                                  {act.blockReason || act.resultNote}
                                  {act.afterSha256 ? ` · sha256:${act.afterSha256}` : ''}
                                  {typeof act.latencyMs === 'number' ? ` · ${act.latencyMs}ms` : ''}
                                </div>
                              )}

                              {act.resultOutput && (
                                <pre className="action-diff-pre" style={{ maxHeight: 140 }}>
                                  {act.resultOutput}
                                </pre>
                              )}

                              {act.status === 'pending' && (
                                <div className="action-card-foot">
                                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                                    Ring-0 gated · trace-audit receipt
                                  </span>
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <button
                                      type="button"
                                      className="mini-btn"
                                      disabled={isBusy}
                                      onClick={() => void handleRejectProposedAction(act)}
                                    >
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      className="mini-btn primary"
                                      disabled={isBusy}
                                      onClick={() => void handleApproveProposedAction(act)}
                                    >
                                      {isBusy
                                        ? 'Running...'
                                        : act.kind === 'file_edit'
                                          ? 'Approve & Apply'
                                          : 'Approve & Run'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {turn.includedCitations && turn.includedCitations.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                        {turn.includedCitations.map((c, idx) => (
                          <span
                            key={`${c.docId}:${c.docRevision}:${c.startChar}:${idx}`}
                            className="mono-tag pass"
                            title={`${c.title} · rev ${c.docRevision} · p.${c.page} [${c.startChar}:${c.endChar}]`}
                          >
                            {c.source === 'harness' ? 'Auto' : 'Cited'}: {c.title} p.{c.page}
                          </span>
                        ))}
                      </div>
                    )}

                    {turn.research?.status === 'withheld_from_cloud' && (
                      <div className="handover-detail" style={{ marginTop: 8 }}>
                        Answered without linked Research topics (cloud grounding is off or blocked for this model).
                      </div>
                    )}

                    {turn.rejectedCitations && turn.rejectedCitations.length > 0 && (
                      <div className="handover-detail" style={{ marginTop: 8 }}>
                        {turn.rejectedCitations.map((r) => (
                          <div key={`${r.index}:${r.reason}`}>
                            Quote #{r.index + 1} withheld ({r.reason}):{' '}
                            {r.reason === 'model_has_tools'
                              ? 'Codex keeps shell tools enabled and cannot read document text. Switch to Claude, Gemini, or Local Ollama.'
                              : r.reason === 'snapshot_changed'
                                ? 'Stored file changed on disk since staging.'
                                : r.reason === 'blocked_by_hygiene'
                                  ? 'Blocked by hygiene scan.'
                                  : r.reason === 'over_budget'
                                    ? 'Exceeded the 4 excerpt / 4,000 char budget.'
                                    : 'Citation could not be verified on disk.'}
                          </div>
                        ))}
                      </div>
                    )}

                    {inspectTurnId === turn.id && (
                      <div className="handover-detail" style={{ marginTop: 8 }}>
                        <div>model: {turn.modelId || turn.modelName || 'auto'}</div>
                        <div>status: {turn.executionStatus || 'completed'}</div>
                        {turn.latencyMs ? <div>latency: {(turn.latencyMs / 1000).toFixed(2)}s</div> : null}
                        {turn.requestId ? <div>request_id: {turn.requestId}</div> : null}
                        {turn.includedCitations && turn.includedCitations.length > 0 ? (
                          <div>
                            included_sources:{' '}
                            {turn.includedCitations
                              .map((c) => `${c.title} (rev ${c.docRevision}, p.${c.page} [${c.startChar}:${c.endChar}])`)
                              .join('; ')}
                          </div>
                        ) : (
                          <div>included_sources: none</div>
                        )}
                      </div>
                    )}

                    <div className={`turn-footer ${isLatestTurn || isUnresolved ? 'visible' : 'quiet'}`}>
                      {(isLatestTurn || isUnresolved) ? (
                        <>
                          <button
                            type="button"
                            className="text-link-btn"
                            onClick={() => {
                              void navigator.clipboard?.writeText(turn.content);
                              setCopiedTurnId(turn.id);
                              window.setTimeout(() => setCopiedTurnId(null), 1300);
                            }}
                          >
                            {copiedTurnId === turn.id ? 'Copied' : 'Copy'}
                          </button>
                          <button
                            type="button"
                            className="text-link-btn"
                            onClick={() => setInspectTurnId((prev) => (prev === turn.id ? null : turn.id))}
                          >
                            {inspectTurnId === turn.id ? 'Hide details' : 'Inspect'}
                          </button>
                          {turn.executionStatus === 'interrupted' && turn.requestId && (
                            <button
                              type="button"
                              className="text-link-btn accent"
                              onClick={async () => {
                                const st = await onReconcileRequest(turn.requestId!);
                                setReconcileNoteByTurn((prev) => ({
                                  ...prev,
                                  [turn.id]: st.assistantTurn
                                    ? 'Recovered final receipt.'
                                    : st.inFlight
                                      ? 'Still running on daemon.'
                                      : 'No daemon receipt; send a new prompt to retry.',
                                }));
                              }}
                            >
                              Check status
                            </button>
                          )}
                          {reconcileNoteByTurn[turn.id] && (
                            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{reconcileNoteByTurn[turn.id]}</span>
                          )}
                          <button
                            type="button"
                            className="text-link-btn"
                            style={{ marginLeft: 'auto', opacity: turn.executionStatus === 'interrupted' || turn.executionStatus === 'pending' ? 0.45 : 1 }}
                            disabled={turn.executionStatus === 'interrupted' || turn.executionStatus === 'pending'}
                            onClick={() => void handleSaveTurnOutcome(turn, turnIdx)}
                          >
                            {savedEvalIds[turn.id] ? 'Saved outcome' : '+ Save Outcome'}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="text-link-btn"
                            onClick={() => setMoreTurnId((prev) => (prev === turn.id ? null : turn.id))}
                          >
                            {moreTurnId === turn.id ? 'Less' : 'More'}
                          </button>
                          {moreTurnId === turn.id && (
                            <>
                              <button
                                type="button"
                                className="text-link-btn"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(turn.content);
                                  setCopiedTurnId(turn.id);
                                  window.setTimeout(() => setCopiedTurnId(null), 1300);
                                }}
                              >
                                {copiedTurnId === turn.id ? 'Copied' : 'Copy'}
                              </button>
                              <button
                                type="button"
                                className="text-link-btn"
                                onClick={() => setInspectTurnId((prev) => (prev === turn.id ? null : turn.id))}
                              >
                                Inspect
                              </button>
                              <button
                                type="button"
                                className="text-link-btn"
                                disabled={turn.executionStatus === 'interrupted' || turn.executionStatus === 'pending'}
                                onClick={() => void handleSaveTurnOutcome(turn, turnIdx)}
                              >
                                {savedEvalIds[turn.id] ? 'Saved outcome' : '+ Save Outcome'}
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {!isNearBottom && turns.length > 0 && (
            <button
              type="button"
              className="jump-latest-btn"
              onClick={() => {
                const el = chatStreamRef.current;
                if (el) el.scrollTop = el.scrollHeight;
                setIsNearBottom(true);
              }}
            >
              Jump to latest
            </button>
          )}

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

        {/* Hide simulated Swarm lanes in live mode (Codex 1D-A verdict) */}
        {!daemonLive && (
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
        )}

        {/* Floating or Docked Composer */}
        <div className={`composer-zone ${floatingComposer ? '' : 'docked'}`}>
          <form className="composer-box" onSubmit={handleSubmit}>
            {stagedCitations.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {stagedCitations.map((c) => (
                  <span
                    key={`${c.docId}:${c.docRevision}:${c.startChar}`}
                    className={`mono-tag ${c.verified ? 'pass' : 'warn'}`}
                    title={c.quote}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    <span>
                      {c.title} · rev {c.docRevision} · p.{c.page} [{c.startChar}:{c.endChar}]
                    </span>
                    {onRemoveStagedCitation && (
                      <button
                        type="button"
                        aria-label={`Remove citation ${c.title}`}
                        onClick={() => onRemoveStagedCitation(c.docId, c.startChar)}
                        style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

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
                  flexDirection: 'column',
                  gap: 8,
                  padding: 10,
                  borderRadius: 'var(--radius-control)',
                  background: 'var(--bg-recessed)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Index a file into a Research topic:</span>
                  <button type="button" className="text-link-btn" onClick={() => setAttachOpen(false)}>
                    Close
                  </button>
                </div>

                {attachTopics.length === 0 ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      className="input-field"
                      style={{ height: 28, flex: 1, minWidth: 160 }}
                      placeholder="Create a topic first (e.g. Project Docs)"
                      maxLength={80}
                      value={attachQuickTopic}
                      onChange={(e) => setAttachQuickTopic(e.target.value)}
                    />
                    <button
                      type="button"
                      className="mini-btn primary"
                      disabled={attachBusy || !attachQuickTopic.trim()}
                      onClick={() => void handleCreateAttachTopic()}
                    >
                      {attachBusy ? 'Creating...' : 'Create Topic'}
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      className="select-field"
                      style={{ height: 28 }}
                      value={attachTopicId}
                      onChange={(e) => setAttachTopicId(e.target.value)}
                    >
                      {attachTopics.map((t) => (
                        <option key={t.topicId} value={t.topicId}>
                          Topic: {t.name}
                        </option>
                      ))}
                    </select>
                    <label className="mini-btn primary" style={{ cursor: attachBusy ? 'wait' : 'pointer', display: 'inline-flex', alignItems: 'center', height: 28 }}>
                      {attachBusy ? 'Indexing...' : 'Choose File & Index'}
                      <input
                        type="file"
                        accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg,.webp"
                        style={{ display: 'none' }}
                        disabled={attachBusy || !attachTopicId}
                        onChange={async (ev) => {
                          const f = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!f || !attachTopicId) return;
                          setAttachBusy(true);
                          setAttachError(null);
                          try {
                            const topicName = attachTopics.find((t) => t.topicId === attachTopicId)?.name ?? attachTopicId;
                            const dataUrl = await new Promise<string>((resolve, reject) => {
                              const r = new FileReader();
                              r.onload = () => resolve(String(r.result || ''));
                              r.onerror = () => reject(new Error('Could not read file from disk.'));
                              r.readAsDataURL(f);
                            });
                            const res = await liveRyleClient.ingestResearchFile({
                              workspaceId: activeWorkspace.id,
                              topicId: attachTopicId,
                              fileName: f.name,
                              fileBase64: dataUrl,
                              stratum: 'your-docs',
                            });
                            if (res.status === 'quarantined') {
                              setAttachError(`Blocked by hygiene check (${(res.codes ?? []).join(', ')}).`);
                              return;
                            }
                            setPendingAttachment({ name: f.name, topicName });
                            setAttachOpen(false);
                          } catch (err) {
                            setAttachError(err instanceof Error ? err.message : 'File indexing failed.');
                          } finally {
                            setAttachBusy(false);
                          }
                        }}
                      />
                    </label>
                  </div>
                )}

                {attachError && (
                  <div style={{ fontSize: 11.5, color: 'var(--danger, #e5484d)' }}>{attachError}</div>
                )}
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

                {daemonLive &&
                  selectedModel.id !== 'auto' &&
                  selectedModel.id !== 'local-ollama' &&
                  realmPolicy &&
                  (realmPolicy.dailySpendCapUsd >= 0 || !realmPolicy.executeLiveCli) && (
                    <button
                      type="button"
                      className="mono-tag warn"
                      style={{ cursor: onNavigateConnections ? 'pointer' : 'default', fontSize: 10.5 }}
                      title="Open Connections -> Models & CLIs to change this policy"
                      onClick={() => onNavigateConnections?.()}
                    >
                      {realmPolicy.dailySpendCapUsd >= 0
                        ? 'Local Only active (will run Ollama)'
                        : 'Live Cloud CLIs Off'}
                    </button>
                  )}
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
                  className={`icon-toggle ${voiceListening ? 'on' : ''}`}
                  aria-label={voiceListening ? 'Stop voice dictation' : 'Start voice dictation'}
                  title={voiceListening ? 'Listening... click to stop' : 'Voice dictation (macOS Native Speech)'}
                  onClick={toggleVoiceDictation}
                >
                  <IconMic size={15} />
                </button>

                {sending ? (
                  <button
                    type="button"
                    className="mini-btn"
                    title="Stop viewing this live stream (daemon status can be checked via Check status)"
                    onClick={() => abortRef.current?.abort()}
                  >
                    Stop viewing
                  </button>
                ) : (
                  <button type="submit" className="send-btn" aria-label="Send message" title="Send (Enter)" disabled={!prompt.trim()}>
                    <IconArrowUp size={15} />
                  </button>
                )}
              </div>
            </div>
            {voiceNote && (
              <div style={{ fontSize: 11, color: 'var(--warn)', fontFamily: 'var(--font-mono)', padding: '2px 2px 0' }}>
                {voiceNote}
              </div>
            )}
          </form>
          <div
            className="composer-dest-caption"
            title={`${realm === 'personal' ? 'Personal' : 'Work'} / ${activeWorkspace.name} / ${activeThreadTitle}`}
          >
            <span className="composer-dest-path">
              {realm === 'personal' ? 'Personal' : 'Work'} / {activeWorkspace.name} / {activeThreadTitle}
            </span>
            <span className="composer-dest-mode">
              {selectedModel.id === 'local-ollama' ? 'Local only' : isAutoModel ? 'Local-first' : `Pinned · ${selectedModel.shortName}`}
            </span>
          </div>
        </div>
      </section>

      {/* Right Read-Only Inspector (Context | Files) */}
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
                    <IconShield size={12} /> Active Request Scope
                  </span>
                </div>
                <div className="hairline-panel">
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Realm</span>
                    <span className="mono-tag pass">{realm === 'personal' ? 'Personal' : 'Work'}</span>
                  </div>
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Workspace</span>
                    <span className="mono-tag">{activeWorkspace.name}</span>
                  </div>
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Thread</span>
                    <span className="mono-tag">{activeThreadTitle}</span>
                  </div>
                  <div className="hairline-row" style={{ padding: '9px 12px', fontSize: 12 }}>
                    <span>Attachment</span>
                    <span className="mono-tag">{pendingAttachment ? pendingAttachment.name : 'None staged'}</span>
                  </div>
                </div>
              </div>

              <div className="hairline-panel" style={{ padding: 12, fontSize: 12, color: 'var(--ink-muted)' }}>
                {daemonLive
                  ? 'Live mode: only approved workspace memory (MEMORY.md) and explicit attachments leave this view. Open Files to inspect or cite local code.'
                  : 'Demo mode: start ./ryle daemon to inspect live files and persisted SQLite threads.'}
              </div>
            </>
          )}

          {rightTab === 'files' && (
            <>
              <div className="hairline-panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>
                    {liveFiles ? 'Local Workspace' : activeWorkspace.repoLabel}
                  </span>
                  <span className="mono-tag">Read-only</span>
                </div>
                {daemonLive && (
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
                  Secret paths (.env, keys) are automatically excluded. Click any line number to select a range and cite it in chat.
                </div>
              </div>

              <div>
                <div className="section-heading">
                  <span className="section-heading-left">
                    <IconFolder size={12} /> {liveFiles ? `Files (${liveFiles.length})` : daemonLive ? 'No folder opened' : 'Example Tree'}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 190, overflowY: 'auto' }}>
                  {(liveFiles
                    ? liveFiles.map((f) => ({ name: f.path, tag: f.ext }))
                    : daemonLive
                      ? []
                      : Object.keys(workspaceFiles).map((k) => ({ name: k, tag: workspaceFiles[k].lang }))
                  ).map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      className={`chat-item ${activeFile === item.name ? 'active' : ''}`}
                      onClick={() => {
                        setSelLineStart(null);
                        setSelLineEnd(null);
                        void handleSelectFile(item.name);
                      }}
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
                    disabled={daemonLive && !liveFileLines}
                    onClick={() => {
                      const lo = selLineStart !== null && selLineEnd !== null ? Math.min(selLineStart, selLineEnd) : selLineStart;
                      const hi = selLineStart !== null && selLineEnd !== null ? Math.max(selLineStart, selLineEnd) : selLineStart;
                      const ref = lo ? (hi && hi !== lo ? `@${activeFile}:L${lo}-L${hi}` : `@${activeFile}:L${lo}`) : `@${activeFile}`;
                      setPrompt(prompt ? `${prompt} ${ref}` : `${ref} `);
                    }}
                  >
                    Cite in Chat
                  </button>
                </div>
                <div className="diff-block" style={{ fontSize: 11, lineHeight: 1.5, maxHeight: 240, overflowY: 'auto' }}>
                  {(liveFileLines ?? (daemonLive ? [] : workspaceFiles[activeFile]?.lines ?? [])).map((ln, idx) => {
                    const lineNo = idx + 1;
                    const lo = selLineStart !== null && selLineEnd !== null ? Math.min(selLineStart, selLineEnd) : selLineStart;
                    const hi = selLineStart !== null && selLineEnd !== null ? Math.max(selLineStart, selLineEnd) : selLineStart;
                    const isSelected = lo !== null && hi !== null && lineNo >= lo && lineNo <= hi;
                    return (
                      <div
                        key={idx}
                        className={`file-line-row ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          if (selLineStart === null || selLineEnd !== null) {
                            setSelLineStart(lineNo);
                            setSelLineEnd(null);
                          } else {
                            setSelLineEnd(lineNo);
                          }
                        }}
                      >
                        <span className="file-line-num">{lineNo}</span>
                        <span style={{ color: 'var(--ink-primary)' }}>{ln}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {rightTab === 'browser' && (
            <>
              <div className="hairline-panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Headless Browser</span>
                  <span className="mono-tag pass">Ring-0 SSRF Guard</span>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runBrowser('open');
                  }}
                  style={{ display: 'flex', gap: 5 }}
                >
                  <input
                    className="input-field"
                    style={{ flex: 1, minWidth: 0, height: 26, fontFamily: 'var(--font-mono)', fontSize: 11 }}
                    placeholder="https://... or http://127.0.0.1:..."
                    value={browserUrl}
                    onChange={(e) => setBrowserUrl(e.target.value)}
                  />
                  <button type="submit" className="mini-btn primary" style={{ height: 26 }} disabled={browserBusy || !browserUrl.trim()}>
                    {browserBusy ? '...' : 'Open'}
                  </button>
                </form>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    className="input-field"
                    style={{ width: 64, height: 26, fontFamily: 'var(--font-mono)', fontSize: 11 }}
                    placeholder="@e1"
                    value={browserRef}
                    onChange={(e) => setBrowserRef(e.target.value)}
                  />
                  <input
                    className="input-field"
                    style={{ flex: 1, minWidth: 0, height: 26, fontSize: 11 }}
                    placeholder="Fill text (optional)"
                    value={browserFillText}
                    onChange={(e) => setBrowserFillText(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <button type="button" className="mini-btn" style={{ height: 24 }} disabled={browserBusy || !browserRef.trim()} onClick={() => void runBrowser('click')}>Click</button>
                  <button type="button" className="mini-btn" style={{ height: 24 }} disabled={browserBusy || !browserRef.trim()} onClick={() => void runBrowser('fill')}>Fill</button>
                  <button type="button" className="mini-btn" style={{ height: 24 }} disabled={browserBusy} onClick={() => void runBrowser('snapshot')}>Snapshot</button>
                  <button type="button" className="mini-btn" style={{ height: 24 }} disabled={browserBusy} onClick={() => void runBrowser('close')}>Close</button>
                </div>
                {browserStatus && (
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: browserStatus.includes('OK') ? 'var(--pass)' : 'var(--warn)' }}>
                    {browserStatus}
                  </div>
                )}
              </div>

              <div>
                <div className="section-heading">
                  <span>Interactive DOM Snapshot</span>
                  {browserSnapshot && (
                    <button
                      type="button"
                      className="text-link-btn accent"
                      onClick={() => setPrompt(prompt ? `${prompt}\n\nBrowser (${browserUrl}):\n${browserSnapshot.slice(0, 800)}` : `Inspect this page (${browserUrl}):\n${browserSnapshot.slice(0, 800)}`)}
                    >
                      Cite in Chat
                    </button>
                  )}
                </div>
                <div className="diff-block" style={{ fontSize: 10.5, lineHeight: 1.48, maxHeight: 300, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
                  {browserSnapshot || 'Open a public HTTPS page or localhost dev server to inspect interactive @eN elements (hygiene-scanned).'}
                </div>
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

      {ctxMenu && (
        <div
          className="ryle-context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'workspace' ? (
            <>
              <button
                type="button"
                className="ryle-context-item"
                role="menuitem"
                onClick={() => {
                  const target = ctxMenu.ws;
                  setCtxMenu(null);
                  setExpandedWsIds({ [target.id]: true });
                  onCreateNewChat(target.id);
                }}
              >
                <span>New Chat</span>
              </button>
              <button
                type="button"
                className="ryle-context-item"
                role="menuitem"
                onClick={() => {
                  const target = ctxMenu.ws;
                  setCtxMenu(null);
                  setRenamingWsId(target.id);
                  setRenameWsDraft(target.name);
                }}
              >
                <span>Rename Workspace</span>
              </button>
              <button
                type="button"
                className="ryle-context-item"
                role="menuitem"
                onClick={() => {
                  const target = ctxMenu.ws;
                  setCtxMenu(null);
                  setFaviconTargetId(target.id);
                  setCustomEmojiDraft('');
                }}
              >
                <span>Change Icon</span>
              </button>
              <div className="ryle-context-sep" />
              <button
                type="button"
                className="ryle-context-item danger"
                role="menuitem"
                disabled={workspaces.length <= 1}
                title={workspaces.length <= 1 ? 'At least one workspace stays open' : `Close ${ctxMenu.ws.name}`}
                onClick={() => {
                  const target = ctxMenu.ws;
                  setCtxMenu(null);
                  onCloseWorkspace?.(target.id);
                }}
              >
                <span>Close Workspace</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="ryle-context-item"
                role="menuitem"
                onClick={() => {
                  const { wsId: tWs, chatId: tChat } = ctxMenu;
                  setCtxMenu(null);
                  setExpandedWsIds({ [tWs]: true });
                  if (onSelectWorkspaceChat) onSelectWorkspaceChat(tWs, tChat);
                  else {
                    onSelectWorkspace(tWs);
                    onSelectChat(tChat);
                  }
                }}
              >
                <span>Open Chat</span>
              </button>
              <button
                type="button"
                className="ryle-context-item"
                role="menuitem"
                disabled={ctxMenu.chatId === 'main'}
                title={ctxMenu.chatId === 'main' ? 'Main workspace thread keeps its auto title' : 'Rename chat'}
                onClick={() => {
                  const { wsId: tWs, chatId: tChat, title: tTitle } = ctxMenu;
                  setCtxMenu(null);
                  if (tWs !== activeWorkspace.id) onSelectWorkspace(tWs);
                  setExpandedWsIds({ [tWs]: true });
                  setRenamingChatId(tChat);
                  setRenameDraft(tTitle);
                }}
              >
                <span>Rename Chat</span>
              </button>
              <div className="ryle-context-sep" />
              <button
                type="button"
                className="ryle-context-item danger"
                role="menuitem"
                disabled={ctxMenu.chatId === 'main'}
                title={ctxMenu.chatId === 'main' ? 'Main workspace thread cannot be closed' : 'Close chat'}
                onClick={() => {
                  const { wsId: tWs, chatId: tChat } = ctxMenu;
                  setCtxMenu(null);
                  onDeleteChat(tChat, tWs);
                }}
              >
                <span>{ctxMenu.chatId === 'main' ? 'Main Thread (Pinned)' : 'Close Chat'}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
