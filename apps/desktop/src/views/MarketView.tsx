import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandLogo } from '../components/icons/BrandLogos';
import { liveRyleClient } from '../transport/liveClient';
import type {
  MarketPackKind,
  MarketStorePack,
  NavTab,
  PackId,
  RealmId,
  SkillItemInfo,
  Workspace,
} from '../transport/types';

interface MarketViewProps {
  realm: RealmId;
  workspaceId: string;
  workspaceName: string;
  workspaces: Workspace[];
  activePack: PackId;
  onNavigateTab: (tab: NavTab) => void;
  onOpenLocalTools?: () => void;
  onRefreshState: () => Promise<void>;
}

const KIND_FILTERS: Array<{ id: 'all' | MarketPackKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'harnesses', label: 'Harnesses' },
  { id: 'skills', label: 'Skills' },
  { id: 'plugins', label: 'MCP Plugins' },
  { id: 'evals', label: 'Eval Packs' },
];

const KIND_LABELS: Record<MarketPackKind, string> = {
  harnesses: 'Harness',
  skills: 'Skill',
  plugins: 'MCP Plugin',
  evals: 'Eval Pack',
};

function artPath(tone: 'dark' | 'light', kind: MarketPackKind | 'hero'): string {
  const file = kind === 'plugins' ? 'mcp' : kind;
  return `/art/market/${tone}/${file}.webp`;
}

function DiamondMark({ state }: { state: 'on' | 'off' }) {
  return (
    <span
      className={`mkt-diamond ${state}`}
      aria-hidden="true"
      title={state === 'on' ? 'Active in this workspace' : 'Installed, switched off'}
    />
  );
}

export const MarketView: React.FC<MarketViewProps> = ({
  realm,
  workspaceId,
  workspaceName,
  workspaces,
  activePack,
  onNavigateTab,
  onOpenLocalTools,
  onRefreshState,
}) => {
  const [filter, setFilter] = useState<'all' | MarketPackKind>('all');
  const [packs, setPacks] = useState<MarketStorePack[]>([]);
  const [skillsById, setSkillsById] = useState<Record<string, SkillItemInfo>>({});
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'offline' | 'workspace_not_saved' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingWs, setSavingWs] = useState(false);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean; openIn?: NavTab } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    packId: string;
    modified: string[];
    confirmToken: string;
    note: string;
  } | null>(null);

  const genRef = useRef(0);
  const realmLabel = realm === 'work' ? 'Work' : 'Personal';
  const artTone: 'dark' | 'light' =
    activePack === 'alabaster-bloom' || activePack === 'sumi-bone' ? 'light' : 'dark';

  const loadCatalog = useCallback(async (gen: number, targetRealm: RealmId, targetWs: string) => {
    setLoadState('loading');
    setLoadError(null);
    const [catRes, skillsRes] = await Promise.all([
      liveRyleClient.listMarketCatalog(targetWs, targetRealm),
      liveRyleClient.listSkills(targetWs, targetRealm),
    ]);
    if (gen !== genRef.current) return;

    if (skillsRes.ok) {
      const map: Record<string, SkillItemInfo> = {};
      for (const s of skillsRes.skills) map[s.skillId] = s;
      setSkillsById(map);
    } else {
      setSkillsById({});
    }

    if (!catRes.ok) {
      setPacks([]);
      setLoadState(catRes.code === 'offline' ? 'offline' : catRes.code === 'workspace_not_saved' ? 'workspace_not_saved' : 'error');
      setLoadError(catRes.error || 'Could not load Ryle Market catalog.');
      return;
    }

    setPacks(catRes.packs);
    setLoadState('ready');
    setSelectedId((prev) => {
      if (prev && catRes.packs.some((p) => p.id === prev)) return prev;
      return catRes.packs[0]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    const gen = ++genRef.current;
    setPendingConfirm(null);
    setNotice(null);
    void loadCatalog(gen, realm, workspaceId);
    return () => {
      genRef.current += 1;
    };
  }, [realm, workspaceId, loadCatalog]);

  const counts = useMemo(() => {
    const c: Record<'all' | MarketPackKind, number> = {
      all: packs.length,
      harnesses: 0,
      skills: 0,
      plugins: 0,
      evals: 0,
    };
    for (const p of packs) c[p.kind] += 1;
    return c;
  }, [packs]);

  const visiblePacks = useMemo(
    () => (filter === 'all' ? packs : packs.filter((p) => p.kind === filter)),
    [packs, filter]
  );

  const selectedPack = useMemo(
    () => packs.find((p) => p.id === selectedId) ?? visiblePacks[0] ?? null,
    [packs, visiblePacks, selectedId]
  );

  const selectedSkillInfo = selectedPack?.kind === 'skills' ? skillsById[selectedPack.id] ?? null : null;

  const packVisualState = (pack: MarketStorePack): { mark: 'on' | 'off' | 'none'; label: string } => {
    if (!pack.install) return { mark: 'none', label: 'Not installed' };
    if (pack.kind === 'evals') return { mark: 'none', label: 'Added' };
    if (pack.kind === 'skills') {
      const sk = skillsById[pack.id];
      if (sk?.status === 'modified_needs_reapproval') {
        return { mark: 'off', label: 'Needs re-approval' };
      }
      if (pack.install.enabled) return { mark: 'on', label: 'On' };
      return { mark: 'off', label: 'Installed, off' };
    }
    if (pack.install.enabled) return { mark: 'on', label: 'On' };
    return { mark: 'off', label: 'Installed, off' };
  };

  const handleSaveDefaultWorkspaces = async () => {
    const reqGen = genRef.current;
    const reqRealm = realm;
    const reqWs = workspaceId;
    setSavingWs(true);
    setNotice(null);
    const realmRows = workspaces.filter((w) => w.realm === reqRealm);
    const res = await liveRyleClient.saveUiState('workspaces', realmRows, { realm: reqRealm });
    if (reqGen !== genRef.current) return;
    setSavingWs(false);
    if (!res.ok) {
      setNotice({ text: res.error || 'Could not save workspaces to this profile.', isError: true });
      return;
    }
    await loadCatalog(reqGen, reqRealm, reqWs);
  };

  const handleInstall = async (pack: MarketStorePack) => {
    const reqGen = genRef.current;
    const reqRealm = realm;
    const reqWs = workspaceId;
    setBusyId(pack.id);
    setPendingConfirm(null);
    setNotice(null);
    const res = await liveRyleClient.installMarketStorePack(reqWs, pack.id, reqRealm);
    if (reqGen !== genRef.current) return;
    setBusyId(null);

    if (!res.ok) {
      setNotice({ text: res.note || `Could not install ${pack.title}.`, isError: true });
      await loadCatalog(reqGen, reqRealm, reqWs);
      return;
    }

    const openTab: NavTab | undefined =
      res.openIn === 'harnesses'
        ? 'agents'
        : res.openIn === 'connections'
          ? 'connections'
          : res.openIn === 'evals'
            ? 'evals'
            : undefined;

    setNotice({
      text: res.changed
        ? `Installed "${pack.title}" into ${realmLabel} / ${workspaceName} (switched off).`
        : `"${pack.title}" is already installed in ${realmLabel} / ${workspaceName}.`,
      openIn: openTab,
    });
    await loadCatalog(reqGen, reqRealm, reqWs);
    await onRefreshState();
  };

  const handleUninstall = async (pack: MarketStorePack, confirm?: { confirmToken: string }) => {
    const reqGen = genRef.current;
    const reqRealm = realm;
    const reqWs = workspaceId;
    setBusyId(pack.id);
    setNotice(null);
    const res = await liveRyleClient.uninstallMarketPack(reqWs, pack.id, {
      realm: reqRealm,
      ...(confirm ? { confirmModified: true, confirmToken: confirm.confirmToken } : {}),
    });
    if (reqGen !== genRef.current) return;
    setBusyId(null);

    if (!res.ok) {
      if (res.status === 'modified' && res.confirmToken) {
        setPendingConfirm({
          packId: pack.id,
          modified: res.modified ?? [],
          confirmToken: res.confirmToken,
          note: res.note,
        });
        return;
      }
      setNotice({ text: res.note || `Could not remove ${pack.title}.`, isError: true });
      return;
    }

    setPendingConfirm(null);
    if (res.removed && res.deletedCount === 0 && res.kept.length > 0) {
      setNotice({
        text: `Retired "${pack.title}" from ${realmLabel} / ${workspaceName}. Kept all ${res.kept.length} edited eval case(s) in Evals.`,
      });
    } else if (res.removed && res.kept.length > 0) {
      setNotice({
        text: `Removed ${res.deletedCount} unchanged item(s) from "${pack.title}". Kept ${res.kept.length} edited case(s) in Evals.`,
      });
    } else if (res.removed) {
      setNotice({ text: `Removed "${pack.title}" from ${realmLabel} / ${workspaceName}.` });
    } else {
      setNotice({ text: `"${pack.title}" was already absent in ${realmLabel} / ${workspaceName}.` });
    }
    await loadCatalog(reqGen, reqRealm, reqWs);
    await onRefreshState();
  };

  const handleToggleSkill = async (pack: MarketStorePack, nextEnabled: boolean) => {
    const reqGen = genRef.current;
    const reqRealm = realm;
    const reqWs = workspaceId;
    const expectedSha256 = nextEnabled ? skillsById[pack.id]?.contentSha256 ?? null : null;
    if (nextEnabled && !expectedSha256) {
      setNotice({
        text: `Could not verify the current SKILL.md on disk for "${pack.title}". Click Refresh to review it before enabling.`,
        isError: true,
      });
      return;
    }
    setBusyId(pack.id);
    setNotice(null);
    const res = await liveRyleClient.setSkillEnabled(reqWs, pack.id, nextEnabled, {
      realm: reqRealm,
      expectedSha256,
    });
    if (reqGen !== genRef.current) return;
    setBusyId(null);

    if (!res.ok) {
      setNotice({ text: res.note || `Could not update skill "${pack.title}".`, isError: true });
      await loadCatalog(reqGen, reqRealm, reqWs);
      return;
    }

    setNotice({
      text: nextEnabled
        ? `Switched on "${pack.title}" for ${realmLabel} / ${workspaceName}. Ryle asks the model to follow these rules in chat.`
        : `Switched off "${pack.title}" for ${realmLabel} / ${workspaceName}.`,
    });
    await loadCatalog(reqGen, reqRealm, reqWs);
  };

  return (
    <div className="sv2-root mkt-root">
      <header className="sv2-topbar">
        <div className="sv2-top-title">
          <strong>Ryle Market</strong>
          <span className="sv2-top-scope">
            {realmLabel} / {workspaceName}
          </span>
        </div>
        <div className="sv2-notice-actions" style={{ marginLeft: 'auto' }}>
          <button
            type="button"
            className="sv2-secondary-btn"
            onClick={() => void loadCatalog(++genRef.current, realm, workspaceId)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="sv2-secondary-btn"
            onClick={() => (onOpenLocalTools ? onOpenLocalTools() : onNavigateTab('connections'))}
          >
            Local Tools
          </button>
        </div>
      </header>

      {notice && (
        <div className={`sv2-notice ${notice.isError ? 'error' : ''}`}>
          <span>{notice.text}</span>
          <div className="sv2-notice-actions">
            {notice.openIn && (
              <button
                type="button"
                className="sv2-link-btn"
                onClick={() => onNavigateTab(notice.openIn!)}
              >
                Open in {notice.openIn === 'agents' ? 'Harnesses' : notice.openIn === 'connections' ? 'Connections' : 'Evals'}
              </button>
            )}
            <button type="button" className="sv2-link-btn" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="sv2-split">
        <section className="sv2-left mkt-left">
          <div className="sv2-left-scroll mkt-scroll">
            {/* Dry Fit Editorial Hero */}
            <div className="mkt-hero sv2-card">
              <div className="mkt-hero-copy">
                <div className="mkt-eyebrow">
                  <DiamondMark state="off" />
                  <span>DRY FIT · CURATED BY RYLE</span>
                </div>
                <h1 className="mkt-hero-title">Nothing locks until you say so.</h1>
                <p className="mkt-hero-sub">
                  Look at every part first. Every pack installs switched off into{' '}
                  <strong>
                    {realmLabel} / {workspaceName}
                  </strong>
                  . You decide what becomes part of Ryle.
                </p>
                <div className="mkt-legend">
                  <span className="mkt-legend-item">
                    <DiamondMark state="off" /> Installed, off
                  </span>
                  <span className="mkt-legend-item">
                    <DiamondMark state="on" /> On
                  </span>
                </div>
              </div>
              <div className="mkt-hero-art">
                <img src={artPath(artTone, 'hero')} alt="Ryle Dry Fit five-part timber joinery" />
              </div>
            </div>

            {/* 4-Kind Filter Bar */}
            <nav className="sv2-step-nav mkt-filter-nav" aria-label="Market pack categories">
              {KIND_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`sv2-step-pill ${filter === f.id ? 'active' : ''}`}
                  onClick={() => setFilter(f.id)}
                >
                  <span>{f.label}</span>
                  <span className="sv2-step-meta">{counts[f.id]}</span>
                </button>
              ))}
            </nav>

            {/* Honest Offline / Unsaved Workspace / Error States */}
            {loadState === 'loading' && (
              <div className="sv2-empty">
                <p>Loading catalog for {realmLabel} / {workspaceName}...</p>
              </div>
            )}

            {loadState === 'offline' && (
              <div className="sv2-empty">
                <p>{loadError || 'Daemon offline. Start `./ryle daemon` to browse and install real packs.'}</p>
              </div>
            )}

            {loadState === 'workspace_not_saved' && (
              <div className="sv2-empty">
                <p>
                  This workspace ({realmLabel} / {workspaceName}) has not been saved to your local profile yet. Save your workspaces first so Market installs attach to a real workspace record.
                </p>
                <button
                  type="button"
                  className="sv2-primary-btn sm"
                  disabled={savingWs}
                  onClick={() => void handleSaveDefaultWorkspaces()}
                >
                  {savingWs ? 'Saving workspace...' : `Save ${workspaceName} to ${realmLabel}`}
                </button>
              </div>
            )}

            {loadState === 'error' && (
              <div className="sv2-empty">
                <p>{loadError || 'Could not load catalog.'}</p>
                <button
                  type="button"
                  className="sv2-secondary-btn sm"
                  onClick={() => void loadCatalog(++genRef.current, realm, workspaceId)}
                >
                  Retry
                </button>
              </div>
            )}

            {/* Dry Fit Pack Grid */}
            {loadState === 'ready' && (
              <div className="mkt-grid">
                {visiblePacks.map((pack) => {
                  const isSel = selectedPack?.id === pack.id;
                  const st = packVisualState(pack);
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      className={`sv2-card mkt-card ${isSel ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedId(pack.id);
                        setPendingConfirm(null);
                      }}
                    >
                      <div className="mkt-card-art">
                        <img src={artPath(artTone, pack.kind)} alt={`${pack.title} dry-fit diagram`} />
                        <span className="mkt-kind-badge">{KIND_LABELS[pack.kind]}</span>
                      </div>
                      <div className="mkt-card-body">
                        <div className="mkt-card-head">
                          <span className="mkt-card-brand">
                            <BrandLogo brand={pack.brand} size={15} />
                            <strong>{pack.title}</strong>
                          </span>
                          <span className={`mkt-status-pill ${st.mark}`}>
                            {st.mark !== 'none' && <DiamondMark state={st.mark} />}
                            <span>{st.label}</span>
                          </span>
                        </div>
                        <p className="mkt-card-summary">{pack.summary}</p>
                        <div className="mkt-card-foot">
                          <span>{pack.installs}</span>
                          {pack.install && pack.install.modified.length > 0 && (
                            <span className="sv2-tag tone-warn">Edited</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Sticky Right Inspector */}
        <aside className="sv2-right mkt-inspector">
          <div className="sv2-right-head">
            <span className="sv2-label">Part Inspector</span>
            <span className="sv2-hint">
              {realmLabel} / {workspaceName}
            </span>
          </div>

          {!selectedPack ? (
            <div className="sv2-left-scroll">
              <div className="sv2-empty">
                <p>Select a pack on the left to inspect its exact payload, notes, and scope before installing.</p>
              </div>
            </div>
          ) : (
            <div className="sv2-left-scroll mkt-inspector-scroll">
              <div className="sv2-card">
                <div className="sv2-card-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span className="apple-icon-well">
                      <BrandLogo brand={selectedPack.brand} size={18} />
                    </span>
                    <div className="sv2-card-main">
                      <div className="sv2-card-title">{selectedPack.title}</div>
                      <div className="sv2-card-sub">
                        {selectedPack.author} · {selectedPack.license} · rev {selectedPack.revision}
                      </div>
                    </div>
                  </div>
                  {(() => {
                    const st = packVisualState(selectedPack);
                    return (
                      <span className={`mkt-status-pill ${st.mark}`}>
                        {st.mark !== 'none' && <DiamondMark state={st.mark} />}
                        <span>{st.label}</span>
                      </span>
                    );
                  })()}
                </div>

                <p className="mkt-inspector-desc">{selectedPack.summary}</p>

                <div className="sv2-chip-row">
                  <span className="sv2-tag">{KIND_LABELS[selectedPack.kind]}</span>
                  <span className="sv2-tag">{selectedPack.installs}</span>
                  <span className="sv2-tag">Target: {realmLabel} / {workspaceName}</span>
                </div>

                {selectedPack.repoUrl && (
                  <div className="mkt-source-line">
                    Source: <code>{selectedPack.repoUrl}</code>
                  </div>
                )}

                {/* Skill On/Off Switch right inside Inspector once installed */}
                {selectedPack.kind === 'skills' && selectedPack.install && (
                  <div className="sv2-field-group">
                    <div className="sv2-card-row">
                      <div>
                        <div className="sv2-card-title">Use in {workspaceName} chats</div>
                        <div className="sv2-card-sub">
                          {!selectedSkillInfo?.contentSha256
                            ? 'Live SKILL.md could not be verified from disk. Click Refresh to review the file before enabling.'
                            : selectedSkillInfo.status === 'modified_needs_reapproval'
                              ? 'SKILL.md changed on disk. Review the updated text below and re-approve before chat uses it.'
                              : 'Ryle asks the model to follow these rules. Enabled skill text is also sent to cloud models when one answers.'}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(selectedPack.install.enabled)}
                        aria-label={`Toggle ${selectedPack.title}`}
                        className={`sv2-switch ${selectedPack.install.enabled ? 'on' : ''}`}
                        disabled={busyId === selectedPack.id || (!selectedPack.install.enabled && !selectedSkillInfo?.contentSha256)}
                        onClick={() => void handleToggleSkill(selectedPack, !selectedPack.install?.enabled)}
                      />
                    </div>
                    {selectedSkillInfo?.status === 'modified_needs_reapproval' && (
                      <div className="sv2-confirm-strip">
                        <div>
                          <strong>File changed on disk</strong>
                          <p>Skipped in chat until you approve the updated text.</p>
                        </div>
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          disabled={busyId === selectedPack.id || !selectedSkillInfo.contentSha256}
                          onClick={() => void handleToggleSkill(selectedPack, true)}
                        >
                          Approve updated text
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Exact Payload Preview BEFORE Install */}
                <div className="sv2-field-group">
                  <span className="sv2-label">Exact payload</span>
                  {selectedPack.preview.kind === 'harnesses' && (
                    <div className="mkt-preview-box">
                      <div className="mkt-kv">
                        <span>Answers with</span>
                        <code>{selectedPack.preview.answersWith}</code>
                      </div>
                      <div className="mkt-kv">
                        <span>Execution mode</span>
                        <code>{selectedPack.preview.executionMode}</code>
                      </div>
                      <div className="mkt-kv">
                        <span>Cloud fallback</span>
                        <code>Off (manual choice only)</code>
                      </div>
                      <div className="mkt-kv">
                        <span>Triggers</span>
                        <span>{selectedPack.preview.triggers.join(', ')}</span>
                      </div>
                    </div>
                  )}

                  {selectedPack.preview.kind === 'skills' && (
                    selectedPack.install && !selectedSkillInfo?.contentSha256 ? (
                      <div className="sv2-empty">
                        <p>Live SKILL.md on disk could not be read. Click Refresh before enabling so you only approve text you have actually seen.</p>
                      </div>
                    ) : (
                      <pre className="mkt-code-preview">
                        {selectedSkillInfo?.markdown ?? selectedPack.preview.markdown}
                      </pre>
                    )
                  )}

                  {selectedPack.preview.kind === 'plugins' && (
                    <div className="mkt-preview-box">
                      <div className="mkt-kv">
                        <span>Server name</span>
                        <code>{selectedPack.preview.serverName}</code>
                      </div>
                      <div className="mkt-kv">
                        <span>Transport</span>
                        <code>Streamable HTTP</code>
                      </div>
                      <div className="mkt-kv">
                        <span>Endpoint</span>
                        <code>{selectedPack.preview.endpoint}</code>
                      </div>
                      <div className="mkt-setup-steps">
                        <span className="sv2-label">Setup after install (in Connections)</span>
                        <ol>
                          {selectedPack.preview.setup.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  )}

                  {selectedPack.preview.kind === 'evals' && (
                    <div className="mkt-eval-list">
                      {selectedPack.preview.cases.map((c, idx) => (
                        <div key={idx} className="mkt-eval-item">
                          <div className="mkt-eval-prompt">{c.prompt}</div>
                          <div className="mkt-eval-check">
                            <code>{c.verifierType}</code>:{' '}
                            <code>{Array.isArray(c.verifierValue) ? c.verifierValue.join(', ') : c.verifierValue}</code>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Before-Install Notes */}
                {selectedPack.notes.length > 0 && (
                  <div className="sv2-field-group">
                    <span className="sv2-label">Before you install</span>
                    <ul className="mkt-notes-list">
                      {selectedPack.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Revision-Bound Modified Uninstall Confirmation */}
                {pendingConfirm && pendingConfirm.packId === selectedPack.id && (
                  <div className="sv2-confirm-strip" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div>
                      <strong>Changes detected since install</strong>
                      <p>{pendingConfirm.note}</p>
                      {pendingConfirm.modified.length > 0 && (
                        <p className="sv2-hint" style={{ marginTop: 4 }}>
                          Changed: {pendingConfirm.modified.join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="sv2-btn-row">
                      <button
                        type="button"
                        className="sv2-danger-btn"
                        disabled={busyId === selectedPack.id}
                        onClick={() => void handleUninstall(selectedPack, { confirmToken: pendingConfirm.confirmToken })}
                      >
                        {selectedPack.kind === 'evals' ? 'Remove unchanged cases (keep edits)' : 'Confirm removal'}
                      </button>
                      <button
                        type="button"
                        className="sv2-secondary-btn sm"
                        onClick={() => setPendingConfirm(null)}
                      >
                        Keep my changes
                      </button>
                    </div>
                  </div>
                )}

                {/* Primary Actions */}
                <div className="sv2-btn-row" style={{ paddingTop: 4 }}>
                  {!selectedPack.install ? (
                    <button
                      type="button"
                      className="sv2-primary-btn"
                      disabled={busyId === selectedPack.id}
                      onClick={() => void handleInstall(selectedPack)}
                    >
                      {busyId === selectedPack.id
                        ? 'Installing...'
                        : `Install in ${realmLabel} / ${workspaceName}`}
                    </button>
                  ) : (
                    <>
                      {selectedPack.kind === 'harnesses' && (
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          onClick={() => onNavigateTab('agents')}
                        >
                          Open in Harnesses
                        </button>
                      )}
                      {selectedPack.kind === 'plugins' && (
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          onClick={() => onNavigateTab('connections')}
                        >
                          Configure in Connections
                        </button>
                      )}
                      {selectedPack.kind === 'evals' && (
                        <button
                          type="button"
                          className="sv2-primary-btn sm"
                          onClick={() => onNavigateTab('evals')}
                        >
                          Run in Evals
                        </button>
                      )}
                      <button
                        type="button"
                        className="sv2-danger-btn"
                        disabled={busyId === selectedPack.id}
                        onClick={() => void handleUninstall(selectedPack)}
                      >
                        {busyId === selectedPack.id ? 'Removing...' : 'Uninstall'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
