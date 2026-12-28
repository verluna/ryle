import React, { useEffect, useRef, useState } from 'react';
import { liveRyleClient, type ObsRecommendation } from '../transport/liveClient';
import type { DepthMode, RealmId, RealmSettings } from '../transport/types';

export type SettingsSection = 'appearance' | 'routing' | 'swarm' | 'trust' | 'research' | 'system';

interface SettingsPoliciesPanelProps {
  section: Exclude<SettingsSection, 'appearance'>;
  realm: RealmId;
  daemonLive: boolean;
  defaultDepth: DepthMode;
  onChangeDefaultDepth: (d: DepthMode) => void;
  onToggleRealm: () => void;
  onToggleWidgetMode: () => void;
  onOpenOnboarding: () => void;
}

const DEFAULT_SETTINGS: RealmSettings = {
  executeLiveCli: false,
  dailySpendCapUsd: -1.0,
  escalationStopRulePct: 40,
  swarmMaxConcurrency: 3,
  swarmWritePosture: 'write_gated',
  swarmCrossFamilyReview: true,
  swarmAutoPauseOnFailure: true,
  hygieneMode: 'strict',
  mcpDefaultCapability: 'disabled',
  shadowRequireWorkspaceReplay: false,
  autoIngestAttachments: true,
  ocrPreference: 'auto',
  voiceEngine: 'macos-dictation',
};

export const SettingsPoliciesPanel: React.FC<SettingsPoliciesPanelProps> = ({
  section,
  realm,
  daemonLive,
  defaultDepth,
  onChangeDefaultDepth,
  onToggleRealm,
  onToggleWidgetMode,
  onOpenOnboarding,
}) => {
  const [settings, setSettings] = useState<RealmSettings>(DEFAULT_SETTINGS);
  const [spendCapNeedsSelection, setSpendCapNeedsSelection] = useState(false);
  const [profileDir, setProfileDir] = useState(`~/.ryle/profiles/${realm}`);
  const [meshNote, setMeshNote] = useState('Local Machine · Tailscale optional');
  const [evalRecs, setEvalRecs] = useState<ObsRecommendation[]>([]);
  const [applyingRecId, setApplyingRecId] = useState<string | null>(null);
  const [voiceBins, setVoiceBins] = useState<{ parakeet: boolean; whisper: boolean }>({ parakeet: false, whisper: false });
  const [peerUrl, setPeerUrl] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusIsError, setStatusIsError] = useState(false);
  const activeRealmRef = useRef(realm);
  activeRealmRef.current = realm;
  const acknowledgedRef = useRef<RealmSettings>(DEFAULT_SETTINGS);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const reqRealm = realm;
    setStatusMsg(null);
    setStatusIsError(false);
    void liveRyleClient.getSettings().then((res) => {
      if (activeRealmRef.current !== reqRealm) return;
      acknowledgedRef.current = res.settings;
      setSettings(res.settings);
      setSpendCapNeedsSelection(Boolean(res.spendCapNeedsSelection) || res.settings.dailySpendCapUsd > 0);
      if (res.profileDir) setProfileDir(res.profileDir);
    }).catch(() => {});
    if (daemonLive) {
      void liveRyleClient.probeClis().then((clis) => {
        if (activeRealmRef.current !== reqRealm || !clis) return;
        setVoiceBins({
          parakeet: Boolean(clis['parakeet-mlx']?.installed),
          whisper: Boolean(clis['whisper-cli']?.installed),
        });
      }).catch(() => {});
      void liveRyleClient.meshStatus().then((m) => {
        if (activeRealmRef.current !== reqRealm) return;
        if (m.running && m.selfIp) setMeshNote(`Tailnet active: ${m.selfIp} (${m.onlinePeers.length} online peer(s))`);
        else if (m.installed) setMeshNote('Tailscale installed but idle');
        else setMeshNote('Tailscale not installed (optional via Ryle Market)');
      }).catch(() => {});
      void liveRyleClient.obsRecommendations({ workspaceId: 'all', windowDays: 30 }).then((r) => {
        if (activeRealmRef.current !== reqRealm) return;
        setEvalRecs(r.ok ? r.recommendations.filter((rec) => Boolean(rec.settingsPatch)) : []);
      }).catch(() => {});
    } else {
      setEvalRecs([]);
    }
  }, [realm, daemonLive]);

  const update = (patch: Partial<RealmSettings>, label?: string) => {
    const reqRealm = realm;
    setSettings((prev) => ({ ...prev, ...patch }));
    // Phase 3: serialize same-realm saves in order so delayed responses never overwrite newer intent
    saveChainRef.current = saveChainRef.current.then(async () => {
      if (activeRealmRef.current !== reqRealm) return;
      try {
        const res = await liveRyleClient.saveSettings(patch);
        if (activeRealmRef.current !== reqRealm) return;
        if (!res.ok) {
          const ack = acknowledgedRef.current;
          setSettings(ack);
          setSpendCapNeedsSelection(ack.dailySpendCapUsd > 0);
          setStatusIsError(true);
          setStatusMsg(`Policy not saved: daemon offline or rejected change (${reqRealm} realm unchanged).`);
          return;
        }
        acknowledgedRef.current = res.settings;
        setSettings(res.settings);
        setSpendCapNeedsSelection(res.settings.dailySpendCapUsd > 0);
        setStatusIsError(false);
        setStatusMsg(label ? `Saved to ${reqRealm} realm policy: ${label}` : `Saved to ${reqRealm} realm policy.`);
      } catch (err) {
        if (activeRealmRef.current !== reqRealm) return;
        const ack = acknowledgedRef.current;
        setSettings(ack);
        setSpendCapNeedsSelection(ack.dailySpendCapUsd > 0);
        setStatusIsError(true);
        setStatusMsg(err instanceof Error ? err.message : 'Failed to save policy');
      }
    });
  };

  const sectionRecs = evalRecs.filter((rec) => {
    if (section === 'routing') return rec.category === 'routing';
    if (section === 'swarm') return rec.category === 'quality';
    if (section === 'trust') return rec.category === 'security' || rec.category === 'memory';
    return false;
  });

  const applyEvalRec = async (rec: ObsRecommendation) => {
    setApplyingRecId(rec.id);
    try {
      const res = await liveRyleClient.obsApplyRecommendation({
        workspaceId: 'ws-acme',
        recommendationId: rec.id,
        settingsPatch: rec.settingsPatch,
        harnessPatch: rec.harnessPatch,
      });
      if (res.ok && res.settings) {
        acknowledgedRef.current = res.settings;
        setSettings(res.settings);
        setEvalRecs((prev) => prev.filter((x) => x.id !== rec.id));
        setStatusIsError(false);
        setStatusMsg(`Applied Evals recommendation: ${rec.title}`);
      }
    } finally {
      setApplyingRecId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {sectionRecs.map((rec) => (
        <div key={rec.id} className={`obs-policy-row ${rec.severity}`}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={`mono-tag ${rec.severity === 'warn' ? 'warn' : 'pass'}`} style={{ fontSize: 10 }}>
                Evals Policy Loop
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-primary)' }}>{rec.title}</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>{rec.evidence}</div>
          </div>
          <button
            type="button"
            className="mini-btn primary"
            style={{ height: 26, padding: '0 11px', flexShrink: 0 }}
            disabled={applyingRecId === rec.id}
            onClick={() => void applyEvalRec(rec)}
          >
            {applyingRecId === rec.id ? 'Applying...' : rec.actionLabel}
          </button>
        </div>
      ))}

      {statusMsg && (
        <div
          className="hairline-panel"
          style={{
            padding: '8px 12px',
            borderColor: statusIsError ? 'var(--warn)' : 'var(--pass)',
            fontFamily: 'var(--font-mono)',
            fontSize: 11.5,
            color: statusIsError ? 'var(--warn)' : 'var(--pass)',
          }}
        >
          {statusMsg}
        </div>
      )}

      {section === 'routing' && (
        <div className="hairline-panel">
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Default Workspace Depth</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Controls visible tabs and forensic telemetry on new workspaces</div>
            </div>
            <div className="seg-group">
              {(['simple', 'studio', 'forensic'] as DepthMode[]).map((d) => (
                <button key={d} type="button" className={`seg-btn ${defaultDepth === d ? 'active' : ''}`} onClick={() => onChangeDefaultDepth(d)} style={{ textTransform: 'capitalize' }}>
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Live Cloud CLI Execution Gate</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Allow daemon to invoke installed claude / agy / codex CLIs with real token metering</div>
            </div>
            <button
              type="button"
              className={`switch ${settings.executeLiveCli ? 'on' : ''}`}
              onClick={() => void update({ executeLiveCli: !settings.executeLiveCli }, 'Live CLI gate')}
            />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Daily Spend Policy</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                $0 Local forces 100% Local Ollama. Positive dollar caps are planned for v1.0; any legacy positive cap fails closed to Local Ollama until you select a supported policy.
              </div>
              {spendCapNeedsSelection && (
                <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: 'var(--warn)', marginTop: 4 }}>
                  Saved legacy cap (${settings.dailySpendCapUsd.toFixed(2)}/day) is not enforced in v0.9. Cloud dispatch is paused until you select $0 Local or Unlimited (CLI Sub).
                </div>
              )}
            </div>
            <div className="seg-group">
              {[
                { v: 0, label: '$0 Local' },
                { v: -1, label: 'Unlimited (CLI Sub)' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`seg-btn ${settings.dailySpendCapUsd === opt.v ? 'active' : ''}`}
                  onClick={() => void update({ dailySpendCapUsd: opt.v }, `Spend policy ${opt.label}`)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Escalation Stop-Rule Alert (p316)</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Warn when Tier-1 local escalation rate exceeds this threshold</div>
            </div>
            <div className="seg-group">
              {[25, 40, 60].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`seg-btn ${settings.escalationStopRulePct === pct ? 'active' : ''}`}
                  onClick={() => void update({ escalationStopRulePct: pct }, `Stop-rule ${pct}%`)}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'swarm' && (
        <div className="hairline-panel" style={{ opacity: 0.72 }}>
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Parallel Sub-Agent Swarm Controls</span>
                <span className="mono-tag warn">Planned (v1.0)</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                v0.9 runs a verified single-turn router. Multi-lane swarm concurrency, write posture, and auto-pause controls are disabled until live swarm execution ships (CAX-051).
              </div>
            </div>
          </div>
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Max Concurrent Sub-Agents</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Caps parallel lanes to protect Apple Silicon RAM and API rate limits</div>
            </div>
            <div className="seg-group">
              {[1, 2, 3, 4, 6].map((n) => (
                <button key={n} type="button" disabled className={`seg-btn ${settings.swarmMaxConcurrency === n ? 'active' : ''}`}>
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Sub-Agent Write &amp; Tool Posture</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Default approval level for parallel worker lanes</div>
            </div>
            <div className="seg-group">
              {[
                { id: 'ask_every_edit' as const, label: 'Ask Every Edit' },
                { id: 'write_gated' as const, label: 'Read Auto · Writes Gated' },
                { id: 'autonomous_verified' as const, label: 'Autonomous on Green' },
              ].map((opt) => (
                <button key={opt.id} type="button" disabled className={`seg-btn ${settings.swarmWritePosture === opt.id ? 'active' : ''}`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Cross-Family Review Rule (p183)</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Require a distinct model family to review diffs or grade outputs</div>
            </div>
            <button type="button" disabled className={`switch ${settings.swarmCrossFamilyReview ? 'on' : ''}`} />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Auto-Pause Sibling Lanes on Failure</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Freeze parallel swarm lanes immediately when a deterministic verifier fails</div>
            </div>
            <button type="button" disabled className={`switch ${settings.swarmAutoPauseOnFailure ? 'on' : ''}`} />
          </div>
        </div>
      )}

      {section === 'trust' && (
        <div className="hairline-panel">
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Active Trust Realm</div>
              <div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>{profileDir}</div>
            </div>
            <button type="button" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} onClick={onToggleRealm}>
              {realm === 'personal' ? 'Individual -> Switch to Work' : 'Work -> Switch to Individual'}
            </button>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Prompt-Injection Hygiene Gate (hygiene.py)</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Strict quarantine is always enforced in v0.9 (warn-only mode planned for v1.0)</div>
            </div>
            <div className="seg-group">
              <button type="button" className="seg-btn active" disabled>
                Strict (Locked)
              </button>
              <button type="button" className="seg-btn" disabled title="Planned (v1.0)">
                Warn (v1.0)
              </button>
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Default Capability for New MCP Servers</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Locked to Disabled (Safe) in v0.9 until explicit workspace discovery &amp; tool allowlisting</div>
            </div>
            <div className="seg-group">
              <button type="button" className="seg-btn active" disabled>
                Disabled (Safe)
              </button>
              <button type="button" className="seg-btn" disabled title="Planned (v1.0)">
                Read-only (v1.0)
              </button>
            </div>
          </div>

          <div className="hairline-row">
            <div style={{ flex: 1 }}>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Private Tailscale Mesh Peer (100.64.0.0/10 only)</div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{meshNote}</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input-field"
                style={{ width: 200, height: 28 }}
                placeholder="http://100.64.0.2:17420"
                value={peerUrl}
                onChange={(e) => setPeerUrl(e.target.value)}
              />
              <button
                type="button"
                className="mini-btn"
                style={{ height: 28, padding: '0 10px' }}
                onClick={async () => {
                  try {
                    await liveRyleClient.setMeshRemotePeer(peerUrl, Boolean(peerUrl.trim()));
                    setStatusMsg(peerUrl.trim() ? `Saved Tailscale CGNAT peer ${peerUrl.trim()}` : 'Cleared remote peer');
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : 'Rejected peer URL');
                  }
                }}
              >
                Save Peer
              </button>
            </div>
          </div>
        </div>
      )}

      {section === 'research' && (
        <div className="hairline-panel">
          <div className="hairline-row" style={{ opacity: 0.7 }}>
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Memory Promotion Gate</span>
                <span className="mono-tag warn">Disabled (v0.9)</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Memory promotion is disabled in v0.9 until paired live evaluation measures each proposed lesson independently (CAX-022)</div>
            </div>
            <button type="button" disabled className="switch" />
          </div>

          <div className="hairline-row" style={{ opacity: 0.7 }}>
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Auto-Ingest Chat Attachments into Research</span>
                <span className="mono-tag warn">Planned (v1.0)</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Manual upload in Research is active in v0.9; automatic chat-attachment ingestion is planned for v1.0 (CAX-051)</div>
            </div>
            <button type="button" disabled className="switch" />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Local Scientific OCR Engine Cascade</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Zero cloud upload: GLM-OCR / DeepSeek-OCR / Docling -&gt; Apple Vision</div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="seg-group">
                {(['auto', 'ollama', 'apple-vision'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`seg-btn ${settings.ocrPreference === m ? 'active' : ''}`}
                    onClick={() => void update({ ocrPreference: m }, `OCR engine: ${m}`)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {daemonLive && (
                <button
                  type="button"
                  className="mini-btn"
                  style={{ height: 28, padding: '0 10px' }}
                  onClick={async () => {
                    setStatusMsg('Pulling glm-ocr (0.9B) into local Ollama...');
                    const r = await liveRyleClient.pullOllamaModel('glm-ocr');
                    setStatusMsg(r.ok ? `glm-ocr ready (${r.status})` : `Pull failed: ${r.status}`);
                  }}
                >
                  Pull glm-ocr
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'system' && (
        <div className="hairline-panel">
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Voice Dictation Engine</span>
                <span className="mono-tag pass">macOS Native Live</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                macOS Native Speech works out of the box. Install Parakeet MLX or whisper.cpp from Ryle Market to unlock 100% offline Apple Silicon engines.
              </div>
            </div>
            <div className="seg-group">
              {[
                { id: 'macos-dictation' as const, label: 'macOS Native', ready: true },
                { id: 'parakeet-mlx' as const, label: voiceBins.parakeet ? 'Parakeet MLX' : 'Parakeet (Install)', ready: voiceBins.parakeet },
                { id: 'whisper-cpp' as const, label: voiceBins.whisper ? 'whisper.cpp' : 'whisper (Install)', ready: voiceBins.whisper },
              ].map((v) => (
                <button
                  key={v.id}
                  type="button"
                  disabled={!v.ready}
                  title={v.ready ? `Use ${v.label}` : 'Install from Ryle Market to enable this offline engine'}
                  className={`seg-btn ${settings.voiceEngine === v.id ? 'active' : ''}`}
                  onClick={() => void update({ voiceEngine: v.id }, `Voice engine: ${v.label}`)}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Floating Glass Desktop Widget</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Toggle compact always-on-top companion (Shortcut: Cmd+Shift+W)</div>
            </div>
            <button type="button" className="mini-btn primary" style={{ height: 28, padding: '0 12px' }} onClick={onToggleWidgetMode}>
              Open Widget Mode
            </button>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Keyboard Shortcuts</div>
              <div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>
                Cmd+K Command Palette · Cmd+Shift+W Floating Widget · Enter Send
              </div>
            </div>
            <span className={`mono-tag ${daemonLive ? 'pass' : 'warn'}`}>{daemonLive ? 'Daemon Live · Bearer Auth' : 'Mock Mode'}</span>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Setup Wizard</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Re-run the 60-second local Ollama &amp; atmosphere onboarding walkthrough</div>
            </div>
            <button type="button" className="mini-btn" style={{ height: 28, padding: '0 12px' }} onClick={onOpenOnboarding}>
              Re-run Onboarding
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
