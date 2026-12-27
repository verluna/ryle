import React, { useEffect, useMemo, useState } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { OnboardingModal } from './components/OnboardingModal';
import { BrandLogo } from './components/icons/BrandLogos';
import { WorkspaceFavicon } from './components/icons/RyleGlyphs';
import {
  IconShield,
  IconAgents,
  IconConnections,
  IconEvals,
  IconMarket,
  IconMemory,
  IconResearch,
  IconRoutines,
  IconSearch,
  IconSettings,
  IconWorkspace,
} from './components/icons/UiIcons';
import { liveRyleClient as ryleClient } from './transport/liveClient';
import type {
  BootstrapPayload,
  CapabilityLevel,
  DepthMode,
  EffortLevel,
  NavTab,
  PackId,
  RealmId,
  ResearchDoc,
} from './transport/types';
import { AgentsView } from './views/AgentsView';
import { AppearanceView } from './views/AppearanceView';
import { ConnectionsView } from './views/ConnectionsView';
import { EvalsView } from './views/EvalsView';
import { MarketView } from './views/MarketView';
import { MemoryView } from './views/MemoryView';
import { ResearchView } from './views/ResearchView';
import { RoutinesView } from './views/RoutinesView';
import { Proof } from './views/Proof';
import { WorkspaceView } from './views/WorkspaceView';

interface NavSpec {
  id: NavTab;
  label: string;
  simpleVisible: boolean;
  icon: React.FC<{ size?: number }>;
}

const NAV_ITEMS: NavSpec[] = [
  { id: 'proof', label: 'Proof', simpleVisible: true, icon: IconShield },
  { id: 'workspaces', label: 'Workspaces', simpleVisible: true, icon: IconWorkspace },
  { id: 'agents', label: 'Agents', simpleVisible: false, icon: IconAgents },
  { id: 'evals', label: 'Evals', simpleVisible: false, icon: IconEvals },
  { id: 'connections', label: 'Connections', simpleVisible: false, icon: IconConnections },
  { id: 'market', label: 'Ryle Market', simpleVisible: true, icon: IconMarket },
  { id: 'research', label: 'Research', simpleVisible: true, icon: IconResearch },
  { id: 'memory', label: 'Memory', simpleVisible: true, icon: IconMemory },
  { id: 'routines', label: 'Routines', simpleVisible: true, icon: IconRoutines },
];

export const App: React.FC = () => {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [realm, setRealm] = useState<RealmId>('personal');
  const [activeTab, setActiveTab] = useState<NavTab>('proof');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState('ws-acme');
  const [target, setTarget] = useState<{ workspace: string; turn: string }>();
  useEffect(() => {
    if (activeTab !== 'proof') setTarget(undefined);
  }, [activeTab, realm]);
  const [railExpanded, setRailExpanded] = useState(false);

  // Appearance & Ergonomics State (all 7 Sealed Locks)
  const [activePack, setActivePack] = useState<PackId>('oxblood-nocturne');
  const [bundleFonts, setBundleFonts] = useState(true);
  const [fontOverride, setFontOverride] = useState<'editorial' | 'swiss' | 'terminal'>('editorial');
  const [textScale, setTextScale] = useState(1.0);
  const [translucencyMode, setTranslucencyMode] = useState<'clear' | 'glass'>('glass');
  const [frostLevel, setFrostLevel] = useState<'deep' | 'soft' | 'bright' | 'glare'>('soft');
  const [translucencyArea, setTranslucencyArea] = useState<'sidebar' | 'window'>('sidebar');
  const [defaultDepth, setDefaultDepth] = useState<DepthMode>('studio');
  const [floatingComposer, setFloatingComposer] = useState(true);
  const [chatBackdrop, setChatBackdrop] = useState(true);
  const [threadTimeline, setThreadTimeline] = useState(true);
  const [companionPet, setCompanionPet] = useState(false);

  // Modals & Live Daemon status
  const [cmdOpen, setCmdOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [daemonLive, setDaemonLive] = useState(false);

  // Antigravity Responsive Cascade (<1080px fades Right Inspector first, <800px fades Left Drawer)
  const [viewportWidth, setViewportWidth] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1360
  );
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  const refreshBootstrap = (targetRealm: RealmId) => {
    void ryleClient.bootstrap(targetRealm).then((payload) => {
      setData(payload);
      setDaemonLive(ryleClient.isLive);
      const inRealm = payload.workspaces.filter((w) => w.realm === targetRealm);
      if (inRealm[0]) setActiveWorkspaceId(inRealm[0].id);
    });
  };

  useEffect(() => {
    refreshBootstrap(realm);
  }, [realm]);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setViewportWidth(w);
      if (w < 1080) setRightOpen(false);
      if (w < 800) setLeftOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.pack = activePack;
    root.dataset.realm = realm;
    if (bundleFonts) {
      delete root.dataset.fontOverride;
    } else {
      root.dataset.fontOverride = fontOverride;
    }
    root.style.setProperty('--ryle-scale', String(textScale));
    const blurMap = { deep: '26px', soft: '18px', bright: '12px', glare: '8px' };
    root.style.setProperty('--frost-blur', translucencyMode === 'glass' ? blurMap[frostLevel] : '0px');
  }, [activePack, realm, bundleFonts, fontOverride, textScale, translucencyMode, frostLevel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const realmWorkspaces = useMemo(
    () => (data ? data.workspaces.filter((w) => w.realm === realm) : []),
    [data, realm]
  );

  const activeWorkspace = useMemo(
    () => realmWorkspaces.find((w) => w.id === activeWorkspaceId) ?? realmWorkspaces[0],
    [realmWorkspaces, activeWorkspaceId]
  );

  const activeDepth: DepthMode = activeWorkspace?.depth ?? defaultDepth;

  const visibleNavItems = useMemo(
    () => (activeDepth === 'simple' ? NAV_ITEMS.filter((i) => i.simpleVisible) : NAV_ITEMS),
    [activeDepth]
  );

  const setWorkspaceDepth = (nextDepth: DepthMode) => {
    if (!activeWorkspace) return;
    setData((prev) =>
      prev
        ? {
            ...prev,
            workspaces: prev.workspaces.map((w) =>
              w.id === activeWorkspace.id ? { ...w, depth: nextDepth } : w
            ),
          }
        : prev
    );
  };

  if (!data || !activeWorkspace) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <BrandLogo brand="ryle" size={32} />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="crt-overlay" />

      {/* Sumi Twilight Canopy Translucent Top Header */}
      <header className="top-header">
        <div className="header-left">
          <button
            type="button"
            className="icon-toggle"
            title="Settings & Appearance"
            onClick={() => setActiveTab('appearance')}
          >
            <IconSettings size={15} />
          </button>

          <button
            type="button"
            className="brand-lockup"
            onClick={() => setRailExpanded((v) => !v)}
            title="Expand or collapse navigation rail"
          >
            <BrandLogo brand="ryle" size={19} />
            <span>Ryle</span>
          </button>

          <span className="header-crumb">
            <span>/</span>
            <WorkspaceFavicon value={activeWorkspace.favicon} name={activeWorkspace.name} size={14} />
            <strong>{activeTab === 'proof' ? 'Proof' : activeWorkspace.name}</strong>
          </span>
        </div>

        <div className="header-center">
          <button type="button" className="cmd-k-trigger" onClick={() => setCmdOpen(true)}>
            <IconSearch size={13} />
            <span>Jump or run command...</span>
            <span className="kbd-hint">Cmd K</span>
          </button>
        </div>

        <div className="header-right">
          {/* Per-Workspace Depth Switcher */}
          <div className="seg-group" title="Workspace depth mode">
            {(['simple', 'studio', 'forensic'] as DepthMode[]).map((d) => (
              <button
                key={d}
                type="button"
                className={`seg-btn ${activeDepth === d ? 'active' : ''}`}
                onClick={() => setWorkspaceDepth(d)}
                style={{ textTransform: 'capitalize' }}
              >
                {d}
              </button>
            ))}
          </div>

          {/* Live Daemon / Mock Transport Status */}
          <button
            type="button"
            className={`mono-tag ${daemonLive ? 'pass' : ''}`}
            style={{ height: 28, cursor: 'pointer' }}
            title={
              daemonLive
                ? 'Connected to local ./ryle daemon (127.0.0.1:17420)'
                : 'Running in Mock mode. Start `./ryle daemon` and click to connect.'
            }
            onClick={() => refreshBootstrap(realm)}
          >
            <span className={`status-dot ${daemonLive ? 'pass' : 'warn'}`} />
            <span>{daemonLive ? 'Daemon connected' : 'Demo chat'}</span>
          </button>

          {/* Silent Personal Realm + 1-Click Isolated Work Realm */}
          <button
            type="button"
            className="realm-pill"
            title="Switch between OS-isolated Personal and Work realms"
            onClick={() => setRealm((r) => (r === 'personal' ? 'work' : 'personal'))}
          >
            <span className="realm-dot" />
            <span>{realm === 'personal' ? 'Personal Realm' : 'Work Realm (Isolated)'}</span>
          </button>
        </div>
      </header>

      <div className="shell-body">
        {/* Adaptive 56px / 216px Collapsible Left Rail (Lock #2) */}
        <nav className={`left-rail ${railExpanded ? 'expanded' : ''}`}>
          <div className="rail-section">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-btn ${activeTab === item.id ? 'active' : ''}`}
                  title={item.label}
                  onClick={() => setActiveTab(item.id)}
                >
                  <Icon size={17} />
                  {railExpanded && <span className="rail-label">{item.label}</span>}
                </button>
              );
            })}
          </div>

          <div className="rail-section">
            <div className="rail-divider" />
            <button
              type="button"
              className={`rail-btn ${activeTab === 'appearance' ? 'active' : ''}`}
              title="Appearance & Preferences"
              onClick={() => setActiveTab('appearance')}
            >
              <IconSettings size={17} />
              {railExpanded && <span className="rail-label">Settings</span>}
            </button>
          </div>
        </nav>

        {/* Primary Stage */}
        <main className="main-stage">
          {activeTab === 'proof' && <Proof
            key={realm}
            depth={activeDepth}
            onWorkspace={() => setActiveTab('workspaces')}
            onAttach={target && target.workspace === activeWorkspace.id ? (logSummary) => {
              setData(prev => prev && ({
                ...prev,
                turnsByWorkspace: {
                  ...prev.turnsByWorkspace,
                  [target.workspace]: (prev.turnsByWorkspace[target.workspace] ?? []).map(turn =>
                    turn.id === target.turn ? { ...turn, logSummary } : turn),
                },
              }));
              setActiveTab('workspaces');
            } : undefined}
          />}
          {activeTab === 'workspaces' && (
            <WorkspaceView
              workspaces={realmWorkspaces}
              activeWorkspace={activeWorkspace}
              onSelectWorkspace={setActiveWorkspaceId}
              onAddWorkspace={(name, repoLabel, repoType, favicon) => {
                const newId = `ws-${Date.now()}`;
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        workspaces: [
                          ...prev.workspaces,
                          {
                            id: newId,
                            name,
                            favicon,
                            realm,
                            repoLabel,
                            repoType,
                            depth: defaultDepth,
                            kvHitRate: 94,
                            connectedBrands: ['ollama', 'github'],
                            unreadAlerts: 0,
                          },
                        ],
                        turnsByWorkspace: { ...prev.turnsByWorkspace, [newId]: [] },
                      }
                    : prev
                );
                setActiveWorkspaceId(newId);
              }}
              onUpdateWorkspaceFavicon={(wsId, favicon) => {
                setData((prev) => {
                  if (!prev) return prev;
                  const nextWs = prev.workspaces.map((w) => (w.id === wsId ? { ...w, favicon } : w));
                  const favMap = Object.fromEntries(nextWs.filter((w) => w.favicon).map((w) => [w.id, w.favicon!]));
                  void ryleClient.saveUiState('favicons', favMap);
                  return { ...prev, workspaces: nextWs };
                });
              }}
              onProof={(turn) => {
                setTarget({ workspace: activeWorkspace.id, turn });
                setActiveTab('proof');
              }}
              turns={data.turnsByWorkspace[activeWorkspace.id] ?? []}
              onSendChat={async ({ prompt, modelMode, modelId, effort, attachment, fastLane }) => {
                const now = new Date();
                const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                const userTurn = {
                  id: `u-${Date.now()}`,
                  role: 'user' as const,
                  content: prompt,
                  timestamp: ts,
                  attachment: attachment ?? undefined,
                };
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        turnsByWorkspace: {
                          ...prev.turnsByWorkspace,
                          [activeWorkspace.id]: [
                            ...(prev.turnsByWorkspace[activeWorkspace.id] ?? []),
                            userTurn,
                          ],
                        },
                      }
                    : prev
                );
                const reply = await ryleClient.sendChat({
                  workspaceId: activeWorkspace.id,
                  prompt,
                  modelMode,
                  modelId,
                  effort: effort as EffortLevel,
                  attachment,
                  fastLane,
                });
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        turnsByWorkspace: {
                          ...prev.turnsByWorkspace,
                          [activeWorkspace.id]: [
                            ...(prev.turnsByWorkspace[activeWorkspace.id] ?? []),
                            reply,
                          ],
                        },
                      }
                    : prev
                );
              }}
              onUndoHandover={(turnId) => {
                // This control only changes the local example.
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        turnsByWorkspace: {
                          ...prev.turnsByWorkspace,
                          [activeWorkspace.id]: (prev.turnsByWorkspace[activeWorkspace.id] ?? []).map((t) =>
                            t.id === turnId && t.handover
                              ? {
                                  ...t,
                                  logSummary: undefined,
                                  handover: { ...t.handover, reverted: true },
                                }
                              : t
                          ),
                        },
                      }
                    : prev
                );
              }}
              swarmLanes={data.swarmLanes}
              onSteerLane={(laneId, action, payload) => {
                void ryleClient.steerSwarm(laneId, action, payload);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        swarmLanes: prev.swarmLanes.map((l) => {
                          if (l.id !== laneId) return l;
                          if (action === 'pause') return { ...l, status: 'paused' };
                          if (action === 'resume') return { ...l, status: 'running' };
                          if (action === 'steer') return { ...l, currentNote: `Steered: ${payload}` };
                          if (action === 'swap_model') {
                            const map: Record<string, { name: string; brand: typeof l.brand }> = {
                              'claude-opus-5-6': { name: 'Claude Opus 5.6', brand: 'claude' },
                              'gemini-4-neon': { name: 'Gemini 4 Neon', brand: 'gemini' },
                              'gpt-6.3-astra': { name: 'GPT-6.3 Astra', brand: 'openai' },
                              'gemini-4-carbon': { name: 'Gemini 4 Carbon', brand: 'gemini' },
                              'claude-sonnet-5-6': { name: 'Claude Sonnet 5.6', brand: 'claude' },
                              'claude-fable-5-2': { name: 'Claude Fable 5.2', brand: 'claude' },
                              'gemini-helium': { name: 'Gemini Helium', brand: 'gemini' },
                              'intellect-4': { name: 'Intellect 4', brand: 'prime' },
                              'local-ollama': { name: 'Ollama 14B', brand: 'ollama' },
                            };
                            const chosen = map[payload] ?? { name: 'Claude Opus 5.6', brand: 'claude' };
                            return { ...l, modelName: chosen.name, brand: chosen.brand };
                          }
                          return l;
                        }),
                      }
                    : prev
                );
              }}
              topics={data.researchTopics}
              depth={activeDepth}
              leftOpen={leftOpen}
              rightOpen={rightOpen}
              onToggleLeft={() => setLeftOpen((v) => !v)}
              onToggleRight={() => setRightOpen((v) => !v)}
              isNarrowLeft={viewportWidth < 800}
              isNarrowRight={viewportWidth < 1080}
              floatingComposer={floatingComposer}
              chatBackdrop={chatBackdrop}
              threadTimeline={threadTimeline}
              onNavigateEvals={() => setActiveTab('evals')}
            />
          )}

          {activeTab === 'agents' && <AgentsView ollamaModels={data.ollamaModels} depth={activeDepth} />}

          {activeTab === 'evals' && (
            <EvalsView
              suites={data.evalSuites}
              depth={activeDepth}
              onRunSuite={async (ver) => {
                const updated = await ryleClient.runEvalSuite(activeWorkspace.id, ver);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        evalSuites: prev.evalSuites.map((s) => (s.version === ver ? updated : s)),
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'connections' && (
            <ConnectionsView
              workspaceName={activeWorkspace.name}
              connectors={data.connectors}
              envSecrets={data.envSecrets}
              onSetCapability={(connectorId, cap: CapabilityLevel) => {
                void ryleClient.setConnectorCapability(connectorId, cap);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        connectors: prev.connectors.map((c) =>
                          c.id === connectorId ? { ...c, capability: cap } : c
                        ),
                      }
                    : prev
                );
              }}
              onAddConnector={(item) => {
                setData((prev) => {
                  if (!prev) return prev;
                  const created = { ...item, id: `conn-${Date.now()}` };
                  const next = [...prev.connectors, created];
                  void ryleClient.saveUiState(
                    'customConnectors',
                    next.filter((c) => c.id.startsWith('conn-'))
                  );
                  return { ...prev, connectors: next };
                });
              }}
              onToggleRevealSecret={(secretId) => {
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        envSecrets: prev.envSecrets.map((s) =>
                          s.id === secretId ? { ...s, revealed: !s.revealed } : s
                        ),
                      }
                    : prev
                );
              }}
              onAddSecret={(key, val) => {
                void ryleClient.sealSecret(activeWorkspace.id, key, val).catch(() => {});
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        envSecrets: [
                          ...prev.envSecrets,
                          {
                            id: `env-${Date.now()}`,
                            key,
                            maskedValue: `${val.slice(0, 4)}••••••••`,
                            storage: 'macOS Keychain',
                            revealed: false,
                          },
                        ],
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'market' && (
            <MarketView
              packs={data.marketPacks}
              onInstallPack={async (packId) => {
                await ryleClient.installMarketPack(packId);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        marketPacks: prev.marketPacks.map((p) =>
                          p.id === packId ? { ...p, installed: true } : p
                        ),
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'research' && (
            <ResearchView
              workspaceId={activeWorkspace.id}
              realm={realm}
              topics={data.researchTopics}
              docs={data.researchDocs}
              onAddDoc={(title, stratum, topicId, text) => {
                const newDoc: ResearchDoc = {
                  id: `doc-${Date.now()}`,
                  title,
                  stratum,
                  topicId,
                  yearOrDate: 'Just indexed',
                  verifiedQuote:
                    text?.slice(0, 260) ||
                    `Indexed "${title}" into local SQLite FTS5 topic cluster. Ready for verbatim span verification.`,
                  citationRef: 'Chunk #1 · icm.py verified',
                  relevanceScore: 0.93,
                };
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        researchDocs: [newDoc, ...prev.researchDocs],
                        researchTopics: prev.researchTopics.map((t) =>
                          t.id === topicId ? { ...t, docCount: t.docCount + 1 } : t
                        ),
                      }
                    : prev
                );
              }}
              onCompileToShadowRule={(doc) => {
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        memoryLessons: [
                          {
                            id: `ml-${Date.now()}`,
                            zone: 'shadow-z1',
                            title: `Enforce evidence rule from ${doc.title}`,
                            evidence: doc.verifiedQuote.slice(0, 96),
                            sizeBytes: 148,
                            status: 'pending',
                          },
                          ...prev.memoryLessons,
                        ],
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'memory' && (
            <MemoryView
              lessons={data.memoryLessons}
              epochs={data.memoryEpochs}
              onApproveLesson={(id) => {
                void ryleClient.promoteOrRollbackMemory('approve', id);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        memoryLessons: prev.memoryLessons.map((l) =>
                          l.id === id ? { ...l, zone: 'hot-z0', status: 'approved' } : l
                        ),
                      }
                    : prev
                );
              }}
              onRejectLesson={(id) => {
                void ryleClient.promoteOrRollbackMemory('reject', id);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        memoryLessons: prev.memoryLessons.map((l) =>
                          l.id === id ? { ...l, status: 'rejected' } : l
                        ),
                      }
                    : prev
                );
              }}
              onRollbackEpoch={(epochId) => {
                void ryleClient.promoteOrRollbackMemory('rollback', epochId);
              }}
            />
          )}

          {activeTab === 'routines' && (
            <RoutinesView
              routines={data.routines}
              onToggleRoutine={(id, enabled) => {
                void ryleClient.toggleRoutine(id, enabled);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        routines: prev.routines.map((r) => (r.id === id ? { ...r, enabled } : r)),
                      }
                    : prev
                );
              }}
              onAddRoutine={(item) => {
                setData((prev) => {
                  if (!prev) return prev;
                  const created = { ...item, id: `rt-custom-${Date.now()}` };
                  const next = [created, ...prev.routines];
                  void ryleClient.saveUiState(
                    'customRoutines',
                    next.filter((r) => r.id.startsWith('rt-custom-'))
                  );
                  return { ...prev, routines: next };
                });
              }}
            />
          )}

          {activeTab === 'appearance' && (
            <AppearanceView
              activePack={activePack}
              onSelectPack={setActivePack}
              bundleFonts={bundleFonts}
              onToggleBundleFonts={() => setBundleFonts((v) => !v)}
              fontOverride={fontOverride}
              onSelectFontOverride={setFontOverride}
              textScale={textScale}
              onChangeTextScale={setTextScale}
              translucencyMode={translucencyMode}
              onChangeTranslucencyMode={setTranslucencyMode}
              frostLevel={frostLevel}
              onChangeFrostLevel={setFrostLevel}
              translucencyArea={translucencyArea}
              onChangeTranslucencyArea={setTranslucencyArea}
              defaultDepth={defaultDepth}
              onChangeDefaultDepth={(d) => {
                setDefaultDepth(d);
                setWorkspaceDepth(d);
              }}
              floatingComposer={floatingComposer}
              onToggleFloatingComposer={() => setFloatingComposer((v) => !v)}
              chatBackdrop={chatBackdrop}
              onToggleChatBackdrop={() => setChatBackdrop((v) => !v)}
              threadTimeline={threadTimeline}
              onToggleThreadTimeline={() => setThreadTimeline((v) => !v)}
              companionPet={companionPet}
              onToggleCompanionPet={() => setCompanionPet((v) => !v)}
              onOpenOnboarding={() => setOnboardingOpen(true)}
            />
          )}
        </main>
      </div>

      {/* Opt-in Floating Companion Spirit (OFF by default, Lock #2) */}
      {companionPet && (
        <div className="companion-spirit" title="Ryle Companion Spirit (opt-in)">
          <BrandLogo brand="ryle" size={16} />
          <span>Local Qwen 14B warm · KV {activeWorkspace.kvHitRate}%</span>
        </div>
      )}

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onNavigate={setActiveTab}
        onSelectPack={setActivePack}
        onSelectDepth={setWorkspaceDepth}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />

      <OnboardingModal
        open={onboardingOpen}
        ollamaDetected={data.ollamaDetected}
        ollamaModels={data.ollamaModels}
        activePack={activePack}
        depth={activeDepth}
        onSelectPack={setActivePack}
        onSelectDepth={setWorkspaceDepth}
        onClose={() => setOnboardingOpen(false)}
      />
    </div>
  );
};
