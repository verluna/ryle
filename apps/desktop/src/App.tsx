import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { FloatingWidgetView } from './components/FloatingWidgetView';
import { OnboardingModal } from './components/OnboardingModal';
import { BrandLogo } from './components/icons/BrandLogos';
import { WorkspaceFavicon } from './components/icons/RyleGlyphs';
import {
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
  ChatTurn,
  DepthMode,
  EffortLevel,
  NavTab,
  PackId,
  RealmId,
  ResearchDoc,
  StagedCitation,
  Workspace,
} from './transport/types';
import type { CustomWallpaperItem, WallpaperId } from './views/AppearanceView';
import { analyzeBackdropImage, type BackdropTone } from './utils/backdropAnalyzer';
import { WorkspaceView } from './views/WorkspaceView';

const AgentsView = lazy(() => import('./views/AgentsView').then((m) => ({ default: m.AgentsView })));
const AppearanceView = lazy(() => import('./views/AppearanceView').then((m) => ({ default: m.AppearanceView })));
const ConnectionsView = lazy(() => import('./views/ConnectionsView').then((m) => ({ default: m.ConnectionsView })));
const EvalsView = lazy(() => import('./views/EvalsView').then((m) => ({ default: m.EvalsView })));
const MarketView = lazy(() => import('./views/MarketView').then((m) => ({ default: m.MarketView })));
const MemoryView = lazy(() => import('./views/MemoryView').then((m) => ({ default: m.MemoryView })));
const ResearchView = lazy(() => import('./views/ResearchView').then((m) => ({ default: m.ResearchView })));
const RoutinesView = lazy(() => import('./views/RoutinesView').then((m) => ({ default: m.RoutinesView })));

interface NavSpec {
  id: NavTab;
  label: string;
  simpleVisible: boolean;
  icon: React.FC<{ size?: number }>;
}

const NAV_ITEMS: NavSpec[] = [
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
  const [activeTab, setActiveTab] = useState<NavTab>('workspaces');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState('ws-acme');
  const [railExpanded, setRailExpanded] = useState(false);

  // Appearance & Ergonomics State (Default: Quarn Obsidian)
  const [autoDayNight, setAutoDayNight] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ryle.autoDayNight') === 'true';
    } catch {
      return false;
    }
  });
  const [activePack, setActivePack] = useState<PackId>(() => {
    try {
      const saved = localStorage.getItem('ryle.activePack.v2') as PackId | null;
      return saved && saved !== ('aubergine-studio' as string) ? saved : 'quarn-obsidian';
    } catch {
      return 'quarn-obsidian';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('ryle.autoDayNight', autoDayNight ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
    if (!autoDayNight || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setActivePack(mq.matches ? 'quarn-obsidian' : 'alabaster-bloom');
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [autoDayNight]);
  const [wallpaperId, setWallpaperId] = useState<WallpaperId>(() => {
    try {
      return (localStorage.getItem('ryle.wallpaperId') as WallpaperId) || 'none';
    } catch {
      return 'none';
    }
  });
  const [customWallpapers, setCustomWallpapers] = useState<CustomWallpaperItem[]>(() => {
    try {
      const rawList = localStorage.getItem('ryle.customWallpapers');
      if (rawList) {
        const parsed = JSON.parse(rawList) as CustomWallpaperItem[];
        if (Array.isArray(parsed)) return parsed;
      }
      const legacy = localStorage.getItem('ryle.customWallpaper');
      if (legacy) {
        return [{ id: 'custom-legacy', name: 'Your Photo', dataUrl: legacy }];
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [extraChatsByWs, setExtraChatsByWs] = useState<
    Record<string, { id: string; title: string; time: string; turns: ChatTurn[] }[]>
  >({});
  const [activeChatByWs, setActiveChatByWs] = useState<Record<string, string>>({});
  const [stagedCitationsByScope, setStagedCitationsByScope] = useState<Record<string, StagedCitation[]>>({});
  const [wallpaperVeil, setWallpaperVeil] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('ryle.wallpaperVeil'));
      return Number.isFinite(v) && v >= 0 && v <= 0.8 ? v : 0.2;
    } catch {
      return 0.2;
    }
  });
  const [wallpaperBlur, setWallpaperBlur] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('ryle.wallpaperBlur'));
      return Number.isFinite(v) && v >= 0 && v <= 18 ? v : 0;
    } catch {
      return 0;
    }
  });
  const [panelGlassAlpha, setPanelGlassAlpha] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('ryle.panelGlassAlpha'));
      return Number.isFinite(v) && v >= 0.2 && v <= 0.8 ? v : 0.44;
    } catch {
      return 0.44;
    }
  });
  const [adaptiveWallpaper, setAdaptiveWallpaper] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ryle.adaptiveWallpaper') !== 'false';
    } catch {
      return true;
    }
  });
  const [backdropTone, setBackdropTone] = useState<BackdropTone | null>(null);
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
  const [widgetMode, setWidgetMode] = useState(false);

  const isNativeDesktop = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke),
    []
  );

  const invokeNative = (cmd: string, args?: Record<string, unknown>) => {
    const tauri = (
      window as unknown as {
        __TAURI_INTERNALS__?: { invoke?: (c: string, a?: Record<string, unknown>) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    if (tauri?.invoke) void tauri.invoke(cmd, args);
  };

  const toggleWidgetMode = () => {
    setWidgetMode((prev) => {
      const next = !prev;
      invokeNative('window_set_widget_mode', { enabled: next });
      return next;
    });
  };

  // Antigravity Responsive Cascade (<1080px fades Right Inspector first, <800px fades Left Drawer)
  const [viewportWidth, setViewportWidth] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1360
  );
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  // CAX-006: track active realm across async RPC boundaries so delayed responses never leak across realms
  const activeRealmRef = useRef<RealmId>(realm);
  activeRealmRef.current = realm;

  const refreshBootstrap = (targetRealm: RealmId, retryOnCold = false) => {
    void ryleClient.bootstrap(targetRealm).then((payload) => {
      if (activeRealmRef.current !== targetRealm) return;
      setData(payload);
      setDaemonLive(ryleClient.isLive);
      const inRealm = payload.workspaces.filter((w) => w.realm === targetRealm);
      if (inRealm[0]) setActiveWorkspaceId(inRealm[0].id);
      if (retryOnCold && isNativeDesktop && !ryleClient.isLive) {
        window.setTimeout(() => {
          if (activeRealmRef.current === targetRealm) refreshBootstrap(targetRealm, false);
        }, 650);
      }
    });
  };

  useEffect(() => {
    refreshBootstrap(realm, true);
  }, [realm]);

  // CAX-019: hydrate custom uploaded wallpapers from ~/.ryle/profiles/<realm>/wallpapers/ (no 5 MB localStorage ceiling)
  useEffect(() => {
    if (!daemonLive) return;
    let cancelled = false;
    const targetRealm = realm;
    void ryleClient.listWallpapers().then((items) => {
      if (cancelled || activeRealmRef.current !== targetRealm) return;
      // CAX-042: always replace customWallpapers even when empty so realm switches never leak prior realm photos
      setCustomWallpapers(items.map((w) => ({ id: w.id, name: w.name, dataUrl: w.dataUrl })));
    });
    return () => {
      cancelled = true;
    };
  }, [realm, daemonLive]);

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

  const activeWallpaperSrc = useMemo(() => {
    if (wallpaperId === 'kyoto-twilight') return '/wallpapers/kyoto-twilight.jpg';
    if (wallpaperId === 'dark-forest') return '/wallpapers/dark-forest.jpg';
    if (wallpaperId === 'comic-pop') return '/wallpapers/comic-pop.jpg';
    if (wallpaperId === 'alpine-glacier') return '/wallpapers/alpine-glacier.jpg';
    if (wallpaperId === 'amber-desert') return '/wallpapers/amber-desert.jpg';
    if (wallpaperId === 'orbital-earth') return '/wallpapers/orbital-earth.jpg';
    const customMatch = customWallpapers.find((c) => c.id === wallpaperId || (wallpaperId === 'custom' && c.id === 'custom-legacy'));
    if (customMatch) return customMatch.dataUrl;
    return '';
  }, [wallpaperId, customWallpapers]);

  useEffect(() => {
    let cancelled = false;
    if (!activeWallpaperSrc) {
      setBackdropTone(null);
      return;
    }
    void analyzeBackdropImage(activeWallpaperSrc).then((tone) => {
      if (!cancelled) setBackdropTone(tone);
    });
    return () => {
      cancelled = true;
    };
  }, [activeWallpaperSrc]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.pack = activePack;
    try {
      localStorage.setItem('ryle.activePack.v2', activePack);
      localStorage.setItem('ryle.wallpaperId', wallpaperId);
      localStorage.setItem('ryle.wallpaperVeil', String(wallpaperVeil));
      localStorage.setItem('ryle.wallpaperBlur', String(wallpaperBlur));
      localStorage.setItem('ryle.panelGlassAlpha', String(panelGlassAlpha));
      localStorage.setItem('ryle.adaptiveWallpaper', String(adaptiveWallpaper));
      if (!daemonLive) {
        localStorage.setItem('ryle.customWallpapers', JSON.stringify(customWallpapers));
      }
      localStorage.removeItem('ryle.customWallpaper');
    } catch {
      // ignore storage errors
    }
    root.dataset.realm = realm;
    if (isNativeDesktop) {
      root.dataset.nativeMacos = 'true';
    } else {
      delete root.dataset.nativeMacos;
    }
    if (bundleFonts) {
      delete root.dataset.fontOverride;
    } else {
      root.dataset.fontOverride = fontOverride;
    }
    root.style.setProperty('--ryle-scale', String(textScale));
    const blurMap = { deep: '28px', soft: '18px', bright: '12px', glare: '7px' };
    root.style.setProperty('--frost-blur', translucencyMode === 'glass' ? blurMap[frostLevel] : '0px');
    root.style.setProperty('--wp-bg-blur', `${wallpaperBlur}px`);
    root.style.setProperty('--wp-panel-alpha', String(panelGlassAlpha));

    if (activeWallpaperSrc && adaptiveWallpaper && backdropTone) {
      root.dataset.wpAdaptive = backdropTone.brightness;
      root.style.setProperty('--wp-tint-rgb', backdropTone.tintRgb);
    } else {
      delete root.dataset.wpAdaptive;
      root.style.removeProperty('--wp-tint-rgb');
    }
  }, [
    activePack,
    realm,
    bundleFonts,
    fontOverride,
    textScale,
    translucencyMode,
    frostLevel,
    isNativeDesktop,
    wallpaperId,
    customWallpapers,
    wallpaperVeil,
    wallpaperBlur,
    panelGlassAlpha,
    adaptiveWallpaper,
    activeWallpaperSrc,
    backdropTone,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        toggleWidgetMode();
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

  useEffect(() => {
    if (!activeWorkspaceId || !daemonLive) return;
    let cancelled = false;
    const targetRealm = realm;
    const mainThreadKey = `main-${activeWorkspaceId}`;
    void ryleClient.listChats(activeWorkspaceId).then((threads) => {
      if (cancelled || activeRealmRef.current !== targetRealm) return;
      const mainPersisted = threads.find((t) => t.id === mainThreadKey);
      if (mainPersisted && mainPersisted.turns.length > 0) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                turnsByWorkspace: {
                  ...prev.turnsByWorkspace,
                  [activeWorkspaceId]: mainPersisted.turns,
                },
              }
            : prev
        );
      }
      const extras = threads.filter((t) => t.id !== mainThreadKey);
      setExtraChatsByWs((prev) => ({
        ...prev,
        [activeWorkspaceId]: extras.map((t) => ({ id: t.id, title: t.title, time: t.time, turns: t.turns })),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, realm, daemonLive]);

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

  if (widgetMode) {
    const wsId = activeWorkspace.id;
    const activeChatId = activeChatByWs[wsId] ?? 'main';
    const extraThreads = extraChatsByWs[wsId] ?? [];
    const activeExtra = extraThreads.find((t) => t.id === activeChatId);
    const widgetTurns = activeChatId === 'main' ? (data.turnsByWorkspace[wsId] ?? []) : (activeExtra?.turns ?? []);
    const activeThreadTitle = activeChatId === 'main' ? 'Main Thread' : (activeExtra?.title ?? 'Chat');
    const durableThreadId = activeChatId === 'main' ? `main-${wsId}` : activeChatId;
    return (
      <FloatingWidgetView
        workspace={activeWorkspace}
        activeThreadTitle={activeThreadTitle}
        cloudAllowed={false}
        realm={realm}
        daemonLive={daemonLive}
        isNativeDesktop={isNativeDesktop}
        turns={widgetTurns}
        quietInbox={data.quietInbox ?? []}
        topics={data.researchTopics}
        onStartDrag={() => invokeNative('window_start_drag')}
        onExitWidget={toggleWidgetMode}
        onToggleRealm={() => setRealm((r) => (r === 'personal' ? 'work' : 'personal'))}
        onQuickAsk={async (prompt) => {
          const sendRealm = realm;
          const now = new Date();
          const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', content: prompt, timestamp: ts, requestId: `u-${Date.now()}` };
          const streamId = `stream-${Date.now()}`;
          const appendToTarget = (items: ChatTurn[]) => {
            if (activeChatId === 'main') {
              setData((prev) =>
                prev
                  ? { ...prev, turnsByWorkspace: { ...prev.turnsByWorkspace, [wsId]: [...(prev.turnsByWorkspace[wsId] ?? []), ...items] } }
                  : prev
              );
            } else {
              setExtraChatsByWs((prev) => ({
                ...prev,
                [wsId]: (prev[wsId] ?? []).map((th) => (th.id === activeChatId ? { ...th, turns: [...th.turns, ...items] } : th)),
              }));
            }
          };
          const replaceInTarget = (updater: (t: ChatTurn) => ChatTurn) => {
            if (activeChatId === 'main') {
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      turnsByWorkspace: {
                        ...prev.turnsByWorkspace,
                        [wsId]: (prev.turnsByWorkspace[wsId] ?? []).map((t) => (t.id === streamId ? updater(t) : t)),
                      },
                    }
                  : prev
              );
            } else {
              setExtraChatsByWs((prev) => ({
                ...prev,
                [wsId]: (prev[wsId] ?? []).map((th) =>
                  th.id === activeChatId ? { ...th, turns: th.turns.map((t) => (t.id === streamId ? updater(t) : t)) } : th
                ),
              }));
            }
          };
          appendToTarget([userTurn, { id: streamId, role: 'assistant', modelName: 'Streaming...', brand: 'ollama', timestamp: ts, content: '', requestId: userTurn.id }]);
          const reply = await ryleClient.sendChatStream(
            {
              workspaceId: wsId,
              threadId: durableThreadId,
              userTurnId: userTurn.id,
              prompt,
              modelMode: 'auto',
              modelId: 'auto',
              effort: 'med',
              attachment: null,
              realm: sendRealm,
            },
            (delta) => {
              if (activeRealmRef.current !== sendRealm) return;
              replaceInTarget((t) => ({ ...t, content: t.content + delta }));
            }
          );
          if (activeRealmRef.current !== sendRealm) return;
          replaceInTarget(() => ({ ...reply, requestId: userTurn.id }));
        }}
      />
    );
  }

  return (
    <div className="app-shell" data-wallpaper={activeWallpaperSrc ? 'on' : 'off'}>
      {activeWallpaperSrc && (
        <>
          <div className="wallpaper-stage" style={{ backgroundImage: `url("${activeWallpaperSrc}")` }} />
          <div className="wallpaper-scrim" style={{ opacity: wallpaperVeil }} />
        </>
      )}
      <div className="crt-overlay" />

      {/* Sumi Twilight Canopy Translucent Top Header */}
      <header
        className="top-header"
        data-tauri-drag-region
        onMouseDown={(e) => {
          if (!isNativeDesktop || e.button !== 0) return;
          const target = e.target as HTMLElement;
          if (target.closest('button, input, select, a')) return;
          invokeNative('window_start_drag');
        }}
        onDoubleClick={(e) => {
          if (!isNativeDesktop) return;
          const target = e.target as HTMLElement;
          if (target.closest('button, input, select, a')) return;
          invokeNative('window_toggle_maximize');
        }}
      >
        <div className="header-left">
          {isNativeDesktop && (
            <>
              <div className="native-window-controls" aria-label="Window controls">
                <button
                  type="button"
                  className="win-dot win-close"
                  title="Close window"
                  aria-label="Close window"
                  onClick={() => invokeNative('window_close')}
                >
                  <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                    <path d="M1.5 1.5l5 5M6.5 1.5l-5 5" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="win-dot win-min"
                  title="Minimize window"
                  aria-label="Minimize window"
                  onClick={() => invokeNative('window_minimize')}
                >
                  <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                    <path d="M1.5 4h5" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="win-dot win-max"
                  title="Expand window"
                  aria-label="Expand window"
                  onClick={() => invokeNative('window_toggle_maximize')}
                >
                  <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                    <path d="M1.5 4h5M4 1.5v5" />
                  </svg>
                </button>
              </div>
              <span className="header-sep" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            className="brand-lockup"
            onClick={() => setRailExpanded((v) => !v)}
            title="Expand or collapse navigation rail"
          >
            <BrandLogo brand="ryle" size={18} />
            <span>Ryle</span>
          </button>

          <span className="header-crumb">
            <span>/</span>
            <WorkspaceFavicon value={activeWorkspace.favicon} name={activeWorkspace.name} size={14} />
            <strong>{activeWorkspace.name}</strong>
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
            <span>{daemonLive ? 'Daemon Live' : 'Mock'}</span>
          </button>

          {/* Phase 6.5: Floating Glass Desktop Widget Toggle */}
          <button
            type="button"
            className="mono-tag"
            style={{ height: 28, cursor: 'pointer' }}
            title="Switch to compact Floating Glass Widget (Cmd+Shift+W)"
            onClick={toggleWidgetMode}
          >
            <span>Widget</span>
          </button>

          {/* Silent Individual Realm + 1-Click Isolated Work Realm */}
          <button
            type="button"
            className="realm-pill"
            title="Switch between OS-isolated Individual and Work profiles"
            onClick={() => setRealm((r) => (r === 'personal' ? 'work' : 'personal'))}
          >
            <span className="realm-dot" />
            <span>{realm === 'personal' ? 'Individual' : 'Work'}</span>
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
          {activeTab === 'workspaces' && (() => {
            const wsId = activeWorkspace.id;
            const buildThreadsForWs = (w: Workspace) => {
              const mTurns = data.turnsByWorkspace[w.id] ?? [];
              const firstU = mTurns.find((t) => t.role === 'user');
              const mTitle = firstU
                ? firstU.content.slice(0, 34) + (firstU.content.length > 34 ? '...' : '')
                : `${w.name} thread`;
              const extras = extraChatsByWs[w.id] ?? [];
              return [
                ...extras.map((t) => ({ id: t.id, title: t.title, time: t.time, workspaceId: w.id, workspaceName: w.name, workspaceFavicon: w.favicon })),
                { id: 'main', title: mTitle, time: mTurns[mTurns.length - 1]?.timestamp || 'Today', workspaceId: w.id, workspaceName: w.name, workspaceFavicon: w.favicon },
              ];
            };
            const threadsByWorkspace = Object.fromEntries(
              realmWorkspaces.map((w) => [w.id, buildThreadsForWs(w)])
            );
            const allRecentChats = realmWorkspaces.flatMap((w) => threadsByWorkspace[w.id] ?? []);
            const mainTurns = data.turnsByWorkspace[wsId] ?? [];
            const extraThreads = extraChatsByWs[wsId] ?? [];
            const chatThreads = threadsByWorkspace[wsId] ?? [];
            const activeChatId = activeChatByWs[wsId] ?? 'main';
            const activeExtra = extraThreads.find((t) => t.id === activeChatId);
            const activeTurns = activeExtra ? activeExtra.turns : mainTurns;

            const appendTurn = (turn: ChatTurn, maybeTitle?: string) => {
              if (activeChatId === 'main') {
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        turnsByWorkspace: {
                          ...prev.turnsByWorkspace,
                          [wsId]: [...(prev.turnsByWorkspace[wsId] ?? []), turn],
                        },
                      }
                    : prev
                );
              } else {
                setExtraChatsByWs((prev) => ({
                  ...prev,
                  [wsId]: (prev[wsId] ?? []).map((th) =>
                    th.id === activeChatId
                      ? {
                          ...th,
                          title: th.title === 'New chat' && maybeTitle ? maybeTitle : th.title,
                          time: turn.timestamp,
                          turns: [...th.turns, turn],
                        }
                      : th
                  ),
                }));
              }
            };

            return (
              <WorkspaceView
                realm={realm}
                daemonLive={daemonLive}
                workspaces={realmWorkspaces}
                activeWorkspace={activeWorkspace}
                onSelectWorkspace={setActiveWorkspaceId}
                onAddWorkspace={(name, repoLabel, repoType, favicon) => {
                  const newId = `ws-${Date.now()}`;
                  const createdWs: Workspace = {
                    id: newId,
                    name,
                    favicon,
                    realm,
                    repoLabel,
                    repoType,
                    depth: defaultDepth,
                    kvHitRate: daemonLive ? 0 : 94,
                    connectedBrands: daemonLive ? [] : ['ollama', 'github'],
                    unreadAlerts: 0,
                  };
                  setData((prev) => {
                    if (!prev) return prev;
                    const nextWs = [...prev.workspaces, createdWs];
                    void ryleClient.saveUiState(
                      'workspaces',
                      nextWs.filter((w) => w.realm === realm)
                    );
                    return {
                      ...prev,
                      workspaces: nextWs,
                      turnsByWorkspace: { ...prev.turnsByWorkspace, [newId]: [] },
                    };
                  });
                  setActiveWorkspaceId(newId);
                }}
                onRenameWorkspace={(targetWsId, nextName) => {
                  const trimmed = nextName.trim();
                  if (!trimmed) return;
                  setData((prev) => {
                    if (!prev) return prev;
                    const nextWs = prev.workspaces.map((w) => (w.id === targetWsId ? { ...w, name: trimmed } : w));
                    void ryleClient.saveUiState(
                      'workspaces',
                      nextWs.filter((w) => w.realm === realm)
                    );
                    return { ...prev, workspaces: nextWs };
                  });
                }}
                onCloseWorkspace={(targetWsId) => {
                  setData((prev) => {
                    if (!prev) return prev;
                    const inRealm = prev.workspaces.filter((w) => w.realm === realm);
                    if (inRealm.length <= 1) return prev;
                    const nextWs = prev.workspaces.filter((w) => w.id !== targetWsId);
                    void ryleClient.saveUiState(
                      'workspaces',
                      nextWs.filter((w) => w.realm === realm)
                    );
                    if (activeWorkspaceId === targetWsId) {
                      const fallback = nextWs.find((w) => w.realm === realm);
                      if (fallback) setActiveWorkspaceId(fallback.id);
                    }
                    return { ...prev, workspaces: nextWs };
                  });
                }}
                onUpdateWorkspaceFavicon={(targetWsId, favicon) => {
                  setData((prev) => {
                    if (!prev) return prev;
                    const nextWs = prev.workspaces.map((w) => (w.id === targetWsId ? { ...w, favicon } : w));
                    const favMap = Object.fromEntries(nextWs.filter((w) => w.favicon).map((w) => [w.id, w.favicon!]));
                    void ryleClient.saveUiState('favicons', favMap);
                    return { ...prev, workspaces: nextWs };
                  });
                }}
                chatThreads={chatThreads}
                threadsByWorkspace={threadsByWorkspace}
                allRecentChats={allRecentChats}
                activeChatId={activeChatId}
                onSelectChat={(chatId) => setActiveChatByWs((prev) => ({ ...prev, [wsId]: chatId }))}
                onSelectWorkspaceChat={(targetWsId, targetChatId) => {
                  setActiveWorkspaceId(targetWsId);
                  setActiveChatByWs((prev) => ({ ...prev, [targetWsId]: targetChatId }));
                }}
                onCreateNewChat={(targetWsId?: string) => {
                  const destWsId = targetWsId || wsId;
                  const newChatId = `chat-${Date.now()}`;
                  if (destWsId !== wsId) setActiveWorkspaceId(destWsId);
                  setExtraChatsByWs((prev) => ({
                    ...prev,
                    [destWsId]: [{ id: newChatId, title: 'New chat', time: 'Now', turns: [] }, ...(prev[destWsId] ?? [])],
                  }));
                  setActiveChatByWs((prev) => ({ ...prev, [destWsId]: newChatId }));
                  void ryleClient.createChat(destWsId, newChatId, 'New chat');
                }}
                onDeleteChat={(chatId, targetWsId?: string) => {
                  const destWsId = targetWsId || wsId;
                  setExtraChatsByWs((prev) => ({
                    ...prev,
                    [destWsId]: (prev[destWsId] ?? []).filter((th) => th.id !== chatId),
                  }));
                  if (destWsId === wsId && activeChatId === chatId) {
                    setActiveChatByWs((prev) => ({ ...prev, [destWsId]: 'main' }));
                  }
                  void ryleClient.deleteChat(destWsId, chatId);
                }}
                onRenameChat={async (chatId, title, targetWsId?: string) => {
                  const trimmed = title.trim();
                  if (!trimmed) return;
                  const destWsId = targetWsId || wsId;
                  const durableId = chatId === 'main' ? `main-${destWsId}` : chatId;
                  const res = await ryleClient.renameChat(destWsId, durableId, trimmed);
                  if (!res.ok) return;
                  setExtraChatsByWs((prev) => ({
                    ...prev,
                    [destWsId]: (prev[destWsId] ?? []).map((th) => (th.id === chatId ? { ...th, title: trimmed } : th)),
                  }));
                }}
                onReconcileRequest={async (requestId) => {
                  const durableThreadId = activeChatId === 'main' ? `main-${wsId}` : activeChatId;
                  const res = await ryleClient.getRequestStatus(wsId, durableThreadId, requestId);
                  if (res.ok && res.assistantTurn) {
                    const recovered = res.assistantTurn;
                    const patchTurns = (list: ChatTurn[]) => {
                      const idx = list.findIndex((t) => t.role === 'assistant' && (t.requestId === requestId || t.id === `t-int-${requestId}`));
                      if (idx >= 0) return list.map((t, i) => (i === idx ? recovered : t));
                      return [...list, recovered];
                    };
                    if (activeChatId === 'main') {
                      setData((prev) =>
                        prev
                          ? { ...prev, turnsByWorkspace: { ...prev.turnsByWorkspace, [wsId]: patchTurns(prev.turnsByWorkspace[wsId] ?? []) } }
                          : prev
                      );
                    } else {
                      setExtraChatsByWs((prev) => ({
                        ...prev,
                        [wsId]: (prev[wsId] ?? []).map((th) => (th.id === activeChatId ? { ...th, turns: patchTurns(th.turns) } : th)),
                      }));
                    }
                  }
                  return res;
                }}
                stagedCitations={stagedCitationsByScope[`${realm}:${wsId}:${activeChatId}`] ?? []}
                onRemoveStagedCitation={(docId, startChar) => {
                  const sk = `${realm}:${wsId}:${activeChatId}`;
                  setStagedCitationsByScope((prev) => ({
                    ...prev,
                    [sk]: (prev[sk] ?? []).filter((c) => !(c.docId === docId && c.startChar === startChar)),
                  }));
                }}
                onClearStagedCitations={() => {
                  const sk = `${realm}:${wsId}:${activeChatId}`;
                  setStagedCitationsByScope((prev) => ({ ...prev, [sk]: [] }));
                }}
                turns={activeTurns}
                onSendChat={async ({ prompt, modelMode, modelId, effort, attachment, citations, fastLane, signal, workspacePath }) => {
                  const sendRealm = realm;
                  const resolvedWsPath =
                    workspacePath ||
                    (activeWorkspace.repoType === 'local' ? activeWorkspace.repoLabel : undefined);
                  const now = new Date();
                  const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                  const userTurn: ChatTurn = {
                    id: `u-${Date.now()}`,
                    role: 'user',
                    content: prompt,
                    timestamp: ts,
                    attachment: attachment ?? undefined,
                  };
                  userTurn.requestId = userTurn.id;
                  const autoTitle = prompt.slice(0, 34) + (prompt.length > 34 ? '...' : '');
                  appendTurn(userTurn, autoTitle);
                  const durableThreadId = activeChatId === 'main' ? `main-${wsId}` : activeChatId;
                  const streamId = `stream-${Date.now()}`;
                  const placeholder: ChatTurn = {
                    id: streamId,
                    role: 'assistant',
                    modelId: modelId || 'auto',
                    modelName: modelId === 'auto' ? 'Local Ollama' : modelId,
                    brand: 'ollama',
                    timestamp: ts,
                    content: '',
                    requestId: userTurn.id,
                  };
                  appendTurn(placeholder);

                  const replaceStreamTurn = (updater: (t: ChatTurn) => ChatTurn) => {
                    if (activeChatId === 'main') {
                      setData((prev) =>
                        prev
                          ? {
                              ...prev,
                              turnsByWorkspace: {
                                ...prev.turnsByWorkspace,
                                [wsId]: (prev.turnsByWorkspace[wsId] ?? []).map((t) => (t.id === streamId ? updater(t) : t)),
                              },
                            }
                          : prev
                      );
                    } else {
                      setExtraChatsByWs((prev) => ({
                        ...prev,
                        [wsId]: (prev[wsId] ?? []).map((th) =>
                          th.id === activeChatId
                            ? { ...th, turns: th.turns.map((t) => (t.id === streamId ? updater(t) : t)) }
                            : th
                        ),
                      }));
                    }
                  };

                  const reply = await ryleClient.sendChatStream(
                    {
                      workspaceId: wsId,
                      workspacePath: resolvedWsPath,
                      threadId: durableThreadId,
                      userTurnId: userTurn.id,
                      prompt,
                      modelMode,
                      modelId,
                      effort: effort as EffortLevel,
                      attachment,
                      citations,
                      fastLane,
                      realm: sendRealm,
                    },
                    (delta) => {
                      if (activeRealmRef.current !== sendRealm) return;
                      replaceStreamTurn((t) => ({ ...t, content: t.content + delta }));
                    },
                    signal
                  );
                  // CAX-006: discard delayed reply if user switched realms mid-flight
                  if (activeRealmRef.current !== sendRealm) return;
                  replaceStreamTurn(() => ({ ...reply, requestId: userTurn.id }));
                }}
                onUndoHandover={(turnId) => {
                  // CAX-002: preserve historical model & spend intact; mark reversed and route NEXT turn local-only
                  void ryleClient.undoHandover(turnId, wsId);
                  const mapUndo = (t: ChatTurn): ChatTurn =>
                    t.id === turnId && t.handover
                      ? {
                          ...t,
                          handover: { ...t.handover, reverted: true },
                        }
                      : t;
                  if (activeChatId === 'main') {
                    setData((prev) =>
                      prev
                        ? {
                            ...prev,
                            turnsByWorkspace: {
                              ...prev.turnsByWorkspace,
                              [wsId]: (prev.turnsByWorkspace[wsId] ?? []).map(mapUndo),
                            },
                          }
                        : prev
                    );
                  } else {
                    setExtraChatsByWs((prev) => ({
                      ...prev,
                      [wsId]: (prev[wsId] ?? []).map((th) =>
                        th.id === activeChatId ? { ...th, turns: th.turns.map(mapUndo) } : th
                      ),
                    }));
                  }
                }}
                swarmLanes={data.swarmLanes}
                onSteerLane={(laneId, action, payload) => {
                  void ryleClient.steerSwarm(laneId, action, payload).then((res) => {
                    // CAX-036: never optimistically mutate when live daemon reports unsupported
                    if (daemonLive && (!res.ok || res.supported === false)) return;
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
                  });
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
            );
          })()}

          <Suspense fallback={null}>
          {activeTab === 'agents' && (
            <AgentsView
              key={`${realm}:${activeWorkspace.id}`}
              realm={realm}
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              workspaces={realmWorkspaces}
              ollamaModels={data.ollamaModels}
              depth={activeDepth}
              savedHarnesses={data.savedHarnesses}
              repoGroups={data.repoGroups ?? []}
              onSelectWorkspace={setActiveWorkspaceId}
              onSaveHarnesses={async (next) => {
                const res = await ryleClient.saveUiState('activeHarnesses', next);
                if (res.ok) {
                  setData((prev) => (prev ? { ...prev, savedHarnesses: next } : prev));
                }
                return res;
              }}
              onSaveRepoGroups={async (next) => {
                const res = await ryleClient.saveUiState('repoGroups', next);
                if (res.ok) {
                  setData((prev) => (prev ? { ...prev, repoGroups: next } : prev));
                }
                return res;
              }}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'evals' && (
            <EvalsView
              key={`${realm}:${activeWorkspace.id}`}
              realm={realm}
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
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
              workspaceId={activeWorkspace.id}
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
              onAddSecret={async (key, val) => {
                // CAX-008: only record secret metadata after verified OS Keychain storage
                try {
                  const res = await ryleClient.sealSecret(activeWorkspace.id, key, val);
                  if (!res.stored) {
                    return { ok: false, reason: res.reason || `Keychain storage ${res.status}` };
                  }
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
                  return { ok: true };
                } catch (err) {
                  return { ok: false, reason: err instanceof Error ? err.message : 'Keychain write failed' };
                }
              }}
            />
          )}

          {activeTab === 'market' && (
            <MarketView
              packs={data.marketPacks}
              onInstallPack={async (pack) => {
                const manifestText = JSON.stringify({
                  id: pack.id,
                  title: pack.title,
                  author: pack.author,
                  version: pack.version,
                  commands: pack.commands ?? [],
                  permissions: pack.permissions ?? '',
                });
                const res = await ryleClient.installMarketPack(pack.id, manifestText);
                if (res.sha256Verified && res.hygienePassed) {
                  setData((prev) => {
                    if (!prev) return prev;
                    const wiredId = `market-${pack.id}`;
                    const exists = prev.connectors.some((c) => c.id === wiredId);
                    const nextConnectors = exists
                      ? prev.connectors
                      : [
                          ...prev.connectors,
                          {
                            id: wiredId,
                            section: (pack.kind === 'skills' ? 'skills' : 'apps') as 'skills' | 'apps',
                            name: pack.title,
                            subtitle: `${pack.summary} (installed from Market; disabled until enabled)`,
                            brand: pack.brand,
                            capability: 'disabled' as CapabilityLevel,
                            scope: 'local' as const,
                          },
                        ];
                    return {
                      ...prev,
                      connectors: nextConnectors,
                      marketPacks: prev.marketPacks.map((p) =>
                        p.id === pack.id ? { ...p, installed: true } : p
                      ),
                    };
                  });
                }
                return res;
              }}
              onUninstallPack={async (pack) => {
                await ryleClient.uninstallMarketPack(pack.id);
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        connectors: prev.connectors.filter((c) => c.id !== `market-${pack.id}`),
                        marketPacks: prev.marketPacks.map((p) =>
                          p.id === pack.id ? { ...p, installed: false } : p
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
                    `Indexed "${title}" into local SQLite topic cluster. Ready for verbatim span verification.`,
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
              onCiteInChat={(citation) => {
                const wsId = activeWorkspace.id;
                const activeChatId = activeChatByWs[wsId] ?? 'main';
                const sk = `${realm}:${wsId}:${activeChatId}`;
                setStagedCitationsByScope((prev) => {
                  const cur = prev[sk] ?? [];
                  const exists = cur.some(
                    (c) => c.docId === citation.docId && c.docRevision === citation.docRevision && c.startChar === citation.startChar
                  );
                  return { ...prev, [sk]: exists ? cur : [...cur, citation].slice(-4) };
                });
                setActiveTab('workspaces');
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
              key={realm}
              realm={realm}
              workspaceId={activeWorkspace.id}
              lessons={data.memoryLessons}
              epochs={data.memoryEpochs}
              onApproveLesson={(id) => {
                void ryleClient.promoteOrRollbackMemory('approve', id).then((res) => {
                  if (daemonLive && (!res.ok || res.supported === false)) return;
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
                });
              }}
              onRejectLesson={(id) => {
                void ryleClient.promoteOrRollbackMemory('reject', id).then((res) => {
                  if (daemonLive && (!res.ok || res.supported === false)) return;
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
                });
              }}
              onRollbackEpoch={(epochId) => {
                void ryleClient.promoteOrRollbackMemory('rollback', epochId);
              }}
            />
          )}

          {activeTab === 'routines' && (
            <RoutinesView
              routines={data.routines}
              quietInbox={data.quietInbox ?? []}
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
              onRunRoutine={async (rt) => {
                const res = await ryleClient.runRoutineNow(rt.id, rt.title, rt.kind ?? '');
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        quietInbox: res.quietInbox.length ? res.quietInbox : [res.entry, ...(prev.quietInbox ?? [])],
                        routines: prev.routines.map((r) =>
                          r.id === rt.id ? { ...r, lastRunSummary: res.entry.summary } : r
                        ),
                      }
                    : prev
                );
              }}
            />
          )}

          {activeTab === 'appearance' && (
            <AppearanceView
              realm={realm}
              depth={activeDepth}
              daemonLive={daemonLive}
              onToggleRealm={() => setRealm((r) => (r === 'personal' ? 'work' : 'personal'))}
              onToggleWidgetMode={toggleWidgetMode}
              activePack={activePack}
              onSelectPack={(p) => {
                setAutoDayNight(false);
                setActivePack(p);
              }}
              autoDayNight={autoDayNight}
              onToggleAutoDayNight={() => setAutoDayNight((v) => !v)}
              wallpaperId={wallpaperId}
              onSelectWallpaper={setWallpaperId}
              customWallpapers={customWallpapers}
              onUploadCustomWallpaper={(name, dataUrl) => {
                if (daemonLive) {
                  void ryleClient.saveWallpaper(name, dataUrl).then((saved) => {
                    if (!saved) return;
                    setCustomWallpapers((prev) => [{ id: saved.id, name: saved.name, dataUrl: saved.dataUrl }, ...prev.filter((i) => i.id !== saved.id)]);
                    setWallpaperId(saved.id);
                  });
                  return;
                }
                const id = `custom-${Date.now()}`;
                setCustomWallpapers((prev) => [{ id, name, dataUrl }, ...prev]);
                setWallpaperId(id);
              }}
              onRemoveCustomWallpaper={(id) => {
                if (daemonLive) void ryleClient.deleteWallpaper(id);
                setCustomWallpapers((prev) => prev.filter((item) => item.id !== id));
                if (wallpaperId === id || (wallpaperId === 'custom' && id === 'custom-legacy')) {
                  setWallpaperId('none');
                }
              }}
              wallpaperVeil={wallpaperVeil}
              onChangeWallpaperVeil={setWallpaperVeil}
              wallpaperBlur={wallpaperBlur}
              onChangeWallpaperBlur={setWallpaperBlur}
              panelGlassAlpha={panelGlassAlpha}
              onChangePanelGlassAlpha={setPanelGlassAlpha}
              adaptiveWallpaper={adaptiveWallpaper}
              onToggleAdaptiveWallpaper={() => setAdaptiveWallpaper((v) => !v)}
              backdropTone={backdropTone}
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
          </Suspense>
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
