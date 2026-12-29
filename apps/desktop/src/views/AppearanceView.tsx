import React, { useRef, useState } from 'react';
import { SettingsPoliciesPanel, type SettingsSection } from '../components/SettingsPoliciesPanel';
import { PACK_CATALOG } from '../transport/mockClient';
import type { DepthMode, PackId, RealmId } from '../transport/types';
import type { BackdropTone } from '../utils/backdropAnalyzer';

export type WallpaperId =
  | 'none'
  | 'kyoto-twilight'
  | 'dark-forest'
  | 'comic-pop'
  | 'alpine-glacier'
  | 'amber-desert'
  | 'orbital-earth'
  | string;

export interface CustomWallpaperItem {
  id: string;
  name: string;
  dataUrl: string;
}

interface AppearanceViewProps {
  realm: RealmId;
  depth: DepthMode;
  daemonLive: boolean;
  onToggleRealm: () => void;
  onToggleWidgetMode: () => void;
  activePack: PackId;
  onSelectPack: (pack: PackId) => void;
  autoDayNight: boolean;
  onToggleAutoDayNight: () => void;
  wallpaperId: WallpaperId;
  onSelectWallpaper: (id: WallpaperId) => void;
  customWallpapers: CustomWallpaperItem[];
  onUploadCustomWallpaper: (name: string, dataUrl: string) => void;
  onRemoveCustomWallpaper: (id: string) => void;
  wallpaperVeil: number;
  onChangeWallpaperVeil: (v: number) => void;
  wallpaperBlur: number;
  onChangeWallpaperBlur: (v: number) => void;
  panelGlassAlpha: number;
  onChangePanelGlassAlpha: (v: number) => void;
  adaptiveWallpaper: boolean;
  onToggleAdaptiveWallpaper: () => void;
  backdropTone: BackdropTone | null;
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

const WALLPAPER_PRESETS: { id: WallpaperId; name: string; vibe: string; src: string }[] = [
  { id: 'none', name: 'Pure Void', vibe: 'No backdrop image', src: '' },
  { id: 'kyoto-twilight', name: 'Kyoto Twilight', vibe: 'Japanese sanctuary & mist', src: '/wallpapers/kyoto-twilight.jpg' },
  { id: 'dark-forest', name: 'Dark Pine Valley', vibe: 'Aerial evergreen fjord', src: '/wallpapers/dark-forest.jpg' },
  { id: 'comic-pop', name: 'Neo-Tokyo Comic', vibe: 'Stylized graphic pop-off', src: '/wallpapers/comic-pop.jpg' },
];

export const AppearanceView: React.FC<AppearanceViewProps> = ({
  realm,
  depth,
  daemonLive,
  onToggleRealm,
  onToggleWidgetMode,
  activePack,
  onSelectPack,
  autoDayNight,
  onToggleAutoDayNight,
  wallpaperId,
  onSelectWallpaper,
  customWallpapers,
  onUploadCustomWallpaper,
  onRemoveCustomWallpaper,
  wallpaperVeil,
  onChangeWallpaperVeil,
  wallpaperBlur,
  onChangeWallpaperBlur,
  panelGlassAlpha,
  onChangePanelGlassAlpha,
  adaptiveWallpaper,
  onToggleAdaptiveWallpaper,
  backdropTone,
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [section, setSection] = useState<SettingsSection>('appearance');

  const sectionTabs: Array<{ id: SettingsSection; label: string; simpleVisible: boolean }> = [
    { id: 'appearance', label: 'Appearance', simpleVisible: true },
    { id: 'routing', label: 'Routing & Cost', simpleVisible: false },
    { id: 'swarm', label: 'Swarm Policy', simpleVisible: false },
    { id: 'trust', label: 'Trust & Network', simpleVisible: true },
    { id: 'research', label: 'Research & OCR', simpleVisible: true },
    { id: 'system', label: 'System', simpleVisible: true },
  ];
  const visibleTabs = depth === 'simple' ? sectionTabs.filter((t) => t.simpleVisible) : sectionTabs;
  const activeSection: SettingsSection = visibleTabs.some((t) => t.id === section) ? section : 'appearance';

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const label = file.name.replace(/\.[^.]+$/, '').slice(0, 22) || 'Custom Photo';
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const maxW = 2200;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          onUploadCustomWallpaper(label, canvas.toDataURL('image/jpeg', 0.86));
        } else {
          onUploadCustomWallpaper(label, raw);
        }
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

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
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">
              Device look and feel, plus workspace safety and routing rules (cost caps, edit approvals, local OCR, and shortcuts).
            </p>
          </div>
          <span className="mono-tag">{realm === 'personal' ? 'Individual Realm' : 'Work Realm'}</span>
        </div>

        <div className="seg-group" style={{ padding: 3, alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`seg-btn ${activeSection === t.id ? 'active' : ''}`}
              style={{ padding: '5px 12px', fontSize: 12.5 }}
              onClick={() => setSection(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeSection !== 'appearance' && (
          <SettingsPoliciesPanel
            section={activeSection}
            realm={realm}
            daemonLive={daemonLive}
            defaultDepth={defaultDepth}
            onChangeDefaultDepth={onChangeDefaultDepth}
            onToggleRealm={onToggleRealm}
            onToggleWidgetMode={onToggleWidgetMode}
            onOpenOnboarding={onOpenOnboarding}
          />
        )}

        {activeSection === 'appearance' && (
          <>

        {/* Full-Bleed Translucent Environment Wallpapers + Custom Photo Upload */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span>Environment Backdrop (Translucent Glass Overlay)</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: 'none' }}
                onChange={handleFileUpload}
              />
              <button
                type="button"
                className="mini-btn primary"
                style={{ height: 26, padding: '0 11px' }}
                onClick={() => fileInputRef.current?.click()}
              >
                + Upload Photo
              </button>
            </div>
          </div>

          <div className="wallpaper-grid">
            {WALLPAPER_PRESETS.map((wp) => (
              <button
                key={wp.id}
                type="button"
                className={`pack-card ${wallpaperId === wp.id ? 'active' : ''}`}
                style={{ padding: 8 }}
                onClick={() => onSelectWallpaper(wp.id)}
              >
                <div
                  className="wallpaper-thumb"
                  style={
                    wp.src
                      ? { backgroundImage: `url("${wp.src}")` }
                      : { background: 'var(--bg-recessed)' }
                  }
                >
                  {!wp.src && <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>None</span>}
                </div>
                <div style={{ textAlign: 'left', padding: '2px 2px 0' }}>
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 12.5, fontWeight: 500 }}>{wp.name}</strong>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{wp.vibe}</div>
                </div>
              </button>
            ))}

            {customWallpapers.map((cw) => (
              <div
                key={cw.id}
                role="button"
                tabIndex={0}
                className={`pack-card ${wallpaperId === cw.id ? 'active' : ''}`}
                style={{ padding: 8, position: 'relative', cursor: 'pointer' }}
                onClick={() => onSelectWallpaper(cw.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectWallpaper(cw.id);
                  }
                }}
              >
                <div className="wallpaper-thumb" style={{ backgroundImage: `url("${cw.dataUrl}")`, position: 'relative' }}>
                  <button
                    type="button"
                    title="Remove uploaded photo"
                    aria-label={`Remove ${cw.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCustomWallpaper(cw.id);
                    }}
                    style={{
                      position: 'absolute',
                      top: 6,
                      right: 6,
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      border: '1px solid rgba(255,255,255,0.22)',
                      background: 'rgba(10, 12, 15, 0.72)',
                      color: '#F3F5F7',
                      fontSize: 12,
                      lineHeight: 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    ×
                  </button>
                </div>
                <div style={{ textAlign: 'left', padding: '2px 2px 0' }}>
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 12.5, fontWeight: 500, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {cw.name}
                  </strong>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Custom photo</div>
                </div>
              </div>
            ))}
          </div>

          {wallpaperId !== 'none' && (
            <div className="hairline-panel" style={{ marginTop: 10 }}>
              <div className="hairline-row" style={{ padding: '10px 14px' }}>
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 13 }}>
                    Adaptive Text Contrast &amp; Ambient Glass Tint
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Samples your photo in &lt;4ms to tune text legibility and infuse subtle ambient hue into panel glass
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {backdropTone && (
                    <span className="mono-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5 }}>
                      <span style={{ width: 9, height: 9, borderRadius: 99, background: backdropTone.tintHex, border: '1px solid rgba(255,255,255,0.25)' }} />
                      {Math.round(backdropTone.luminance * 100)}% lum · {backdropTone.tintHex}
                    </span>
                  )}
                  <button type="button" className={`switch ${adaptiveWallpaper ? 'on' : ''}`} onClick={onToggleAdaptiveWallpaper} />
                </div>
              </div>

              <div className="hairline-row" style={{ padding: '10px 14px' }}>
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 13 }}>Panel Glass Density</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Lower for sheer Vexto glass, higher for stronger card contrast</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="range"
                    min={0.2}
                    max={0.78}
                    step={0.02}
                    value={panelGlassAlpha}
                    onChange={(e) => onChangePanelGlassAlpha(Number(e.target.value))}
                    style={{ width: 130, accentColor: 'var(--accent)' }}
                  />
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, minWidth: 36, color: 'var(--ink-primary)' }}>
                    {Math.round(panelGlassAlpha * 100)}%
                  </span>
                </div>
              </div>

              <div className="hairline-row" style={{ padding: '10px 14px' }}>
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 13 }}>Backdrop Dim Veil</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Soft scrim over the full scene (0% raw photo, 75% quiet studio)</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.02}
                    value={wallpaperVeil}
                    onChange={(e) => onChangeWallpaperVeil(Number(e.target.value))}
                    style={{ width: 130, accentColor: 'var(--accent)' }}
                  />
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, minWidth: 36, color: 'var(--ink-primary)' }}>
                    {Math.round(wallpaperVeil * 100)}%
                  </span>
                </div>
              </div>

              <div className="hairline-row" style={{ padding: '10px 14px' }}>
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 13 }}>Backdrop Depth-of-Field Blur</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Keep 0px for crisp landscape or raise for dreamy bokeh behind panels</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="range"
                    min={0}
                    max={16}
                    step={1}
                    value={wallpaperBlur}
                    onChange={(e) => onChangeWallpaperBlur(Number(e.target.value))}
                    style={{ width: 130, accentColor: 'var(--accent)' }}
                  />
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, minWidth: 36, color: 'var(--ink-primary)' }}>
                    {wallpaperBlur}px
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 6 Bundled Atmosphere + Font Packs (Lock #1) */}
        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span>Atmosphere &amp; Typography Packs (97/3 Accent Restraint)</span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ink-body)', cursor: 'pointer', textTransform: 'none', letterSpacing: 0 }}>
              <span>Auto Day / Night (Alabaster &lt;-&gt; Quarn)</span>
              <button
                type="button"
                className={`switch ${autoDayNight ? 'on' : ''}`}
                aria-label="Toggle automatic Day/Night pack pairing"
                onClick={onToggleAutoDayNight}
              />
            </label>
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
              <div style={{ color: 'var(--ink-primary)', fontWeight: 500 }}>Workspace Depth Mode</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>Simple focuses on chat; Studio unlocks Harnesses, Evals, and Connections; Forensic adds full trace details</div>
            </div>
            <div className="seg-group">
              {(['simple', 'studio', 'forensic'] as DepthMode[]).map((d) => (
                <button key={d} type="button" className={`seg-btn ${depth === d ? 'active' : ''}`} onClick={() => onChangeDefaultDepth(d)} style={{ textTransform: 'capitalize' }}>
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
          </>
        )}
      </div>
    </div>
  );
};
