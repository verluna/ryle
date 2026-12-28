import React, { useState } from 'react';
import { BrandLogo } from '../components/icons/BrandLogos';
import { IconShield } from '../components/icons/UiIcons';
import type { MarketPack } from '../transport/types';

interface MarketViewProps {
  packs: MarketPack[];
  onInstallPack: (
    pack: MarketPack
  ) => Promise<{
    sha256Verified: boolean;
    hygienePassed: boolean;
    sha256?: string;
    publisherStatus?: string;
    enabled?: boolean;
    receiptPath?: string | null;
  }>;
  onUninstallPack?: (pack: MarketPack) => Promise<void>;
}

export const MarketView: React.FC<MarketViewProps> = ({ packs, onInstallPack, onUninstallPack }) => {
  const [filter, setFilter] = useState<'all' | 'plugins' | 'skills' | 'evals'>('all');
  const [search, setSearch] = useState('');
  const [selectedPackId, setSelectedPackId] = useState<string | null>(packs[1]?.id ?? packs[0]?.id ?? null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  const q = search.trim().toLowerCase();
  const visible = packs.filter((p) => {
    if (filter !== 'all' && p.kind !== filter) return false;
    if (!q) return true;
    return `${p.title} ${p.summary} ${p.author} ${p.kind}`.toLowerCase().includes(q);
  });
  const heroPack = filter === 'all' && !q ? visible[0] ?? null : null;
  const gridPacks = heroPack ? visible.filter((p) => p.id !== heroPack.id) : visible;
  const selectedPack = packs.find((p) => p.id === selectedPackId) ?? null;

  const handleInstall = async (pack: MarketPack) => {
    setInstallingId(pack.id);
    setReceipt(null);
    try {
      const res = await onInstallPack(pack);
      const shortSha = res.sha256 ? res.sha256.slice(0, 12) : pack.sha256Short;
      if (!res.hygienePassed || !res.sha256Verified) {
        setReceipt(`Blocked "${pack.title}": sha256=${res.sha256Verified}, hygiene=${res.hygienePassed}`);
      } else if (res.publisherStatus !== 'verified_publisher' || !res.enabled) {
        setReceipt(
          `SHA-256 (${shortSha}) + hygiene clean · Unverified publisher (kept disabled until publisher signature + smoke check pass)`
        );
      } else {
        setReceipt(
          `Verified publisher + SHA-256 (${shortSha}) + smoke check -> Enabled "${pack.title}"`
        );
      }
    } finally {
      setInstallingId(null);
    }
  };

  return (
    <div className="market-shell">
      <div className="scroll-col page-frame">
        <div className="page-narrow">
          <div className="page-header">
            <div>
              <h1 className="page-title">Ryle Market</h1>
              <p className="page-subtitle">
                Click any plugin, skill, eval suite, or CLI-Anything pack to inspect permissions, commands, and SHA-256 verification on the right.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input-field"
                style={{ height: 30, width: 190, fontSize: 12 }}
                placeholder="Filter packs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="seg-group">
                {(['all', 'plugins', 'skills', 'evals'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`seg-btn ${filter === k ? 'active' : ''}`}
                    onClick={() => setFilter(k)}
                    style={{ textTransform: 'capitalize' }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {receipt && (
            <div className="hairline-panel" style={{ padding: '10px 14px', borderColor: 'var(--pass)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <IconShield size={15} />
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--pass)' }}>{receipt}</span>
            </div>
          )}

          {/* Editorial Hero Card (Clickable to open right detail inspector) */}
          {heroPack && (
            <div
              role="button"
              tabIndex={0}
              className="hairline-panel"
              style={{
                display: 'grid',
                gridTemplateColumns: '1.15fr 1fr',
                minHeight: 206,
                cursor: 'pointer',
                borderColor: selectedPackId === heroPack.id ? 'var(--accent)' : undefined,
              }}
              onClick={() => setSelectedPackId(heroPack.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setSelectedPackId(heroPack.id);
              }}
            >
              <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <BrandLogo brand={heroPack.brand} size={18} />
                  <span className="mono-tag">{heroPack.author} · {heroPack.version}</span>
                  <span className="mono-tag pass">SHA-256 {heroPack.sha256Short}</span>
                </div>
                <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 400, color: 'var(--ink-primary)' }}>
                  {heroPack.title}
                </h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-body)' }}>{heroPack.summary}</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                  <button
                    type="button"
                    className={`mini-btn ${heroPack.installed ? '' : 'primary'}`}
                    style={{ height: 28, padding: '0 12px' }}
                    disabled={heroPack.installed || installingId === heroPack.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleInstall(heroPack);
                    }}
                  >
                    {heroPack.installed ? 'Installed (disabled)' : installingId === heroPack.id ? 'Verifying...' : '+ Install'}
                  </button>
                  <span className="text-link-btn">Inspect details -&gt;</span>
                </div>
              </div>
              <div style={{ position: 'relative', minHeight: 196, overflow: 'hidden', borderLeft: '1px solid var(--border-hairline)' }}>
                <img
                  src={heroPack.heroImage || '/art/market-hero-collage.png'}
                  alt={heroPack.title}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              </div>
            </div>
          )}

          {/* Pack Grid (Every card clickable to inspect in the right panel) */}
          {gridPacks.length === 0 && !heroPack ? (
            <div className="hairline-panel" style={{ padding: 22, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 12.5 }}>
              No packs match "{search || filter}".
            </div>
          ) : (
            <div className="two-col-grid">
              {gridPacks.map((pack) => {
              const selected = selectedPackId === pack.id;
              return (
                <div
                  key={pack.id}
                  role="button"
                  tabIndex={0}
                  className="hairline-panel"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    cursor: 'pointer',
                    borderColor: selected ? 'var(--accent)' : undefined,
                    boxShadow: selected ? 'inset 0 0 0 1px var(--accent)' : undefined,
                  }}
                  onClick={() => setSelectedPackId(pack.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedPackId(pack.id);
                  }}
                >
                  {pack.heroImage && (
                    <div style={{ height: 124, overflow: 'hidden', borderBottom: '1px solid var(--border-hairline)' }}>
                      <img src={pack.heroImage} alt={pack.title} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </div>
                  )}
                  <div style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 9, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <BrandLogo brand={pack.brand} size={17} />
                        <span style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {pack.title}
                        </span>
                      </div>
                      <span className="mono-tag" style={{ fontSize: 10 }}>{pack.kind}</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>{pack.summary}</div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border-hairline)' }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                        {pack.author} · {pack.version}
                      </span>
                      <button
                        type="button"
                        className={`mini-btn ${pack.installed ? '' : 'primary'}`}
                        disabled={pack.installed || installingId === pack.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleInstall(pack);
                        }}
                      >
                        {pack.installed ? 'Installed' : installingId === pack.id ? 'Scanning...' : '+ Install'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          )}
        </div>
      </div>

      {/* Right Detail Inspector Panel (Opens on any Market item click) */}
      {selectedPack && (
        <aside className="scroll-col market-detail-drawer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="mono-tag" style={{ textTransform: 'capitalize' }}>{selectedPack.kind} Inspector</span>
            <button type="button" className="mini-btn" onClick={() => setSelectedPackId(null)}>
              Close
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <span className="apple-icon-well" style={{ width: 38, height: 38 }}>
              <BrandLogo brand={selectedPack.brand} size={20} />
            </span>
            <div>
              <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 400, color: 'var(--ink-primary)', lineHeight: 1.15 }}>
                {selectedPack.title}
              </h2>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }}>
                {selectedPack.author} · {selectedPack.version}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="mono-tag pass">SHA-256 {selectedPack.sha256Short}</span>
            <span className="mono-tag pass">hygiene.py clean</span>
            {selectedPack.license && <span className="mono-tag">{selectedPack.license}</span>}
          </div>

          {selectedPack.repoUrl && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)', wordBreak: 'break-all' }}>
              Upstream: {selectedPack.repoUrl}
            </div>
          )}

          <div style={{ fontSize: 13, color: 'var(--ink-body)', lineHeight: 1.55 }}>
            {selectedPack.details || selectedPack.summary}
          </div>

          {selectedPack.permissions && (
            <div className="hairline-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
                Security &amp; Permissions
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--ink-primary)' }}>{selectedPack.permissions}</span>
            </div>
          )}

          {selectedPack.commands && selectedPack.commands.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
                Included Commands / Modules
              </span>
              <div className="diff-block" style={{ fontSize: 11 }}>
                {selectedPack.commands.map((cmd) => (
                  <div key={cmd} style={{ color: 'var(--ink-primary)' }}>$ {cmd}</div>
                ))}
              </div>
            </div>
          )}

          {selectedPack.smokeEval && (
            <div className="hairline-panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
                Post-Install Smoke Check
              </span>
              <span style={{ fontSize: 12, color: 'var(--ink-body)' }}>{selectedPack.smokeEval}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className={`mini-btn ${selectedPack.installed ? '' : 'primary'}`}
              style={{ height: 34, flex: 1 }}
              disabled={selectedPack.installed || installingId === selectedPack.id}
              onClick={() => void handleInstall(selectedPack)}
            >
              {selectedPack.installed
                ? 'Installed (wired to Connections, disabled)'
                : installingId === selectedPack.id
                  ? 'Verifying SHA-256 & hygiene...'
                  : 'Verify & Install Pack'}
            </button>
            {selectedPack.installed && onUninstallPack && (
              <button
                type="button"
                className="mini-btn"
                style={{ height: 34, padding: '0 12px', color: 'var(--block)' }}
                disabled={installingId === selectedPack.id}
                onClick={async () => {
                  setInstallingId(selectedPack.id);
                  try {
                    await onUninstallPack(selectedPack);
                    setReceipt(`Uninstalled "${selectedPack.title}" and revoked wired capability.`);
                  } finally {
                    setInstallingId(null);
                  }
                }}
              >
                Uninstall
              </button>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
