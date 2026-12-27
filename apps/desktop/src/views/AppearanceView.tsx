import React from 'react';
import { PACK_CATALOG } from '../transport/mockClient';
import type { DepthMode, PackId } from '../transport/types';

interface AppearanceViewProps {
  activePack: PackId;
  onSelectPack: (pack: PackId) => void;
  bundleFonts: boolean;
  onToggleBundleFonts: () => void;
  fontOverride: 'editorial' | 'swiss' | 'terminal';
  onSelectFontOverride: (f: 'editorial' | 'swiss' | 'terminal') => void;
  textScale: number;
  onChangeTextScale: (scale: number) => void;
  translucencyMode: 'clear' | 'glass';
  onChangeTranslucencyMode: (m: 'clear' | 'glass') => void;
  frostLevel: 'deep' | 'soft' | 'bright' | 'glare';
  onChangeFrostLevel: (f: 'deep' | 'soft' | 'bright' | 'glare') => void;
  translucencyArea: 'sidebar' | 'window';
  onChangeTranslucencyArea: (a: 'sidebar' | 'window') => void;
  defaultDepth: DepthMode;
  onChangeDefaultDepth: (d: DepthMode) => void;
  floatingComposer: boolean;
  onToggleFloatingComposer: () => void;
  chatBackdrop: boolean;
  onToggleChatBackdrop: () => void;
  threadTimeline: boolean;
  onToggleThreadTimeline: () => void;
  companionPet: boolean;
  onToggleCompanionPet: () => void;
  onOpenOnboarding: () => void;
}

const SCALE_STEPS = [0.85, 0.92, 1.0, 1.1, 1.22, 1.32];

export const AppearanceView: React.FC<AppearanceViewProps> = ({
  activePack,
  onSelectPack,
  bundleFonts,
  onToggleBundleFonts,
  fontOverride,
  onSelectFontOverride,
  textScale,
  onChangeTextScale,
  translucencyMode,
  onChangeTranslucencyMode,
  frostLevel,
  onChangeFrostLevel,
  translucencyArea,
  onChangeTranslucencyArea,
  defaultDepth,
  onChangeDefaultDepth,
  floatingComposer,
  onToggleFloatingComposer,
  chatBackdrop,
  onToggleChatBackdrop,
  threadTimeline,
  onToggleThreadTimeline,
  companionPet,
  onToggleCompanionPet,
  onOpenOnboarding,
}) => {
  const stepDown = () => {
    const idx = SCALE_STEPS.findIndex((s) => s >= textScale - 0.01);
    const next = SCALE_STEPS[Math.max(0, (idx === -1 ? 2 : idx) - 1)];
    onChangeTextScale(next);
  };

  const stepUp = () => {
    const idx = SCALE_STEPS.findIndex((s) => s >= textScale - 0.01);
    const next = SCALE_STEPS[Math.min(SCALE_STEPS.length - 1, (idx === -1 ? 2 : idx) + 1)];
    onChangeTextScale(next);
  };

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        <div className="page-header">
          <div>
            <h1 className="page-title">Appearance &amp; Preferences</h1>
            <p className="page-subtitle">
              Six curated Atmosphere + Typography packs, macOS glass translucency, fluid text scaling, and workspace ergonomics.
            </p>
          </div>
          <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={onOpenOnboarding}>
            Replay 60s Onboarding
          </button>
        </div>

        {/* 6 Bundled Atmosphere + Font Packs (Lock #1) */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span>Atmosphere &amp; Typography Packs (97/3 Accent Restraint)</span>
            <span style={{ fontFamily: 'var(--font-mono)' }}>Live preview</span>
          </div>
          <div className="three-col-grid">
            {PACK_CATALOG.map((pack) => (
              <button
                key={pack.id}
                type="button"
                className={`pack-card ${activePack === pack.id ? 'active' : ''}`}
                onClick={() => onSelectPack(pack.id)}
              >
                <div className="pack-preview" style={{ background: pack.canvas }}>
                  <span style={{ fontFamily: pack.displayFont, color: pack.ink, fontSize: 18 }}>Aa</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 16, height: 16, borderRadius: 4, background: pack.surface, border: '1px solid rgba(255,255,255,0.12)' }} />
                    <span style={{ width: 16, height: 16, borderRadius: 4, background: pack.accent }} />
                  </div>
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{pack.name}</strong>
                    <span className="mono-tag" style={{ fontSize: 10 }}>{pack.radiusLabel}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>{pack.posture}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 4 }}>
                    {pack.displayFont} · {pack.bodyFont}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Typography & Text Scaling */}
        <div className="hairline-panel">
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Bundle typography with Atmosphere Pack</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                Each pack switches Display, Body, Mono fonts and corner radius together. Toggle off to override independently.
              </div>
            </div>
            <button type="button" className={`switch ${bundleFonts ? 'on' : ''}`} onClick={onToggleBundleFonts} />
          </div>

          {!bundleFonts && (
            <div className="hairline-row">
              <div>
                <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Independent Typography Override</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Applies across any color atmosphere</div>
              </div>
              <div className="seg-group">
                {(['editorial', 'swiss', 'terminal'] as const).map((f) => (
                  <button key={f} type="button" className={`seg-btn ${fontOverride === f ? 'active' : ''}`} onClick={() => onSelectFontOverride(f)} style={{ textTransform: 'capitalize' }}>
                    {f}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Interface Text Size</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Scales chat prose, code blocks, and headers fluidly</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button type="button" className="mini-btn" style={{ width: 32, height: 28 }} onClick={stepDown}>A-</button>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, minWidth: 44, textAlign: 'center', color: 'var(--ink-primary)' }}>
                {Math.round(textScale * 100)}%
              </span>
              <button type="button" className="mini-btn" style={{ width: 32, height: 28 }} onClick={stepUp}>A+</button>
            </div>
          </div>
        </div>

        {/* Window Translucency & Ergonomics */}
        <div className="hairline-panel">
          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Window Translucency</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Default: Glass · Soft Frost · Sidebar only</div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <div className="seg-group">
                {(['clear', 'glass'] as const).map((m) => (
                  <button key={m} type="button" className={`seg-btn ${translucencyMode === m ? 'active' : ''}`} onClick={() => onChangeTranslucencyMode(m)} style={{ textTransform: 'capitalize' }}>
                    {m}
                  </button>
                ))}
              </div>
              <div className="seg-group">
                {(['deep', 'soft', 'bright', 'glare'] as const).map((f) => (
                  <button key={f} type="button" className={`seg-btn ${frostLevel === f ? 'active' : ''}`} onClick={() => onChangeFrostLevel(f)} style={{ textTransform: 'capitalize' }}>
                    {f}
                  </button>
                ))}
              </div>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${translucencyArea === 'sidebar' ? 'active' : ''}`} onClick={() => onChangeTranslucencyArea('sidebar')}>Sidebar only</button>
                <button type="button" className={`seg-btn ${translucencyArea === 'window' ? 'active' : ''}`} onClick={() => onChangeTranslucencyArea('window')}>Whole window</button>
              </div>
            </div>
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Global Default Workspace Depth</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Individual workspaces can override this in the header</div>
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
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Floating Composer</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Float above the stream (off docks cleanly to bottom edge)</div>
            </div>
            <button type="button" className={`switch ${floatingComposer ? 'on' : ''}`} onClick={onToggleFloatingComposer} />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Sumi Chat Backdrop</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Faint Sumi twilight brushwork behind the conversation canvas</div>
            </div>
            <button type="button" className={`switch ${chatBackdrop ? 'on' : ''}`} onClick={onToggleChatBackdrop} />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Thread Timeline Scrubber</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Quiet navigation ticks along the right edge of each thread</div>
            </div>
            <button type="button" className={`switch ${threadTimeline ? 'on' : ''}`} onClick={onToggleThreadTimeline} />
          </div>

          <div className="hairline-row">
            <div>
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Floating Companion Spirit</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Off by default. Opt-in ambient Torii status indicator that reacts to live agent runs.</div>
            </div>
            <button type="button" className={`switch ${companionPet ? 'on' : ''}`} onClick={onToggleCompanionPet} />
          </div>
        </div>
      </div>
    </div>
  );
};
