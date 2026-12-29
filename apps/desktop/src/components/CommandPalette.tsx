import React, { useMemo, useState } from 'react';
import { IconSearch } from './icons/UiIcons';
import { PACK_CATALOG } from '../transport/mockClient';
import type { DepthMode, NavTab, PackId } from '../transport/types';

interface CommandAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectPack: (pack: PackId) => void;
  onSelectDepth: (d: DepthMode) => void;
  onOpenOnboarding: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onNavigate,
  onSelectPack,
  onSelectDepth,
  onOpenOnboarding,
}) => {
  const [query, setQuery] = useState('');

  const actions = useMemo<CommandAction[]>(() => {
    const navs: { tab: NavTab; label: string }[] = [
      { tab: 'workspaces', label: 'Go to Workspaces' },
      { tab: 'terminal', label: 'Go to Terminal' },
      { tab: 'agents', label: 'Go to Harnesses & Routing' },
      { tab: 'evals', label: 'Go to Evals Studio' },
      { tab: 'connections', label: 'Go to Connections & MCP' },
      { tab: 'market', label: 'Go to Ryle Market' },
      { tab: 'research', label: 'Go to Research Corpus' },
      { tab: 'memory', label: 'Go to Recursive Memory' },
      { tab: 'routines', label: 'Go to Routines & Inbox' },
      { tab: 'appearance', label: 'Go to Appearance & Settings' },
    ];

    return [
      ...navs.map((n) => ({
        id: `nav-${n.tab}`,
        group: 'Navigation',
        label: n.label,
        run: () => onNavigate(n.tab),
      })),
      ...PACK_CATALOG.map((p) => ({
        id: `pack-${p.id}`,
        group: 'Atmosphere Pack',
        label: `Switch Pack: ${p.name}`,
        hint: p.posture,
        run: () => onSelectPack(p.id),
      })),
      ...(['simple', 'studio', 'forensic'] as DepthMode[]).map((d) => ({
        id: `depth-${d}`,
        group: 'Workspace Depth',
        label: `Set Depth: ${d[0].toUpperCase() + d.slice(1)}`,
        run: () => onSelectDepth(d),
      })),
      {
        id: 'act-onboarding',
        group: 'Setup',
        label: 'Open 60s Zero-Terminal Onboarding',
        run: onOpenOnboarding,
      },
    ];
  }, [onNavigate, onSelectPack, onSelectDepth, onOpenOnboarding]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = actions.filter(
    (a) => !q || a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: '1px solid var(--border-hairline)' }}>
          <IconSearch size={15} />
          <input
            autoFocus
            className="composer-input"
            style={{ minHeight: 24, height: 24, fontSize: 14 }}
            placeholder="Jump to workspace, switch Atmosphere Pack, set depth..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && filtered[0]) {
                filtered[0].run();
                onClose();
              }
            }}
          />
          <span className="kbd-hint">ESC</span>
        </div>

        <div className="scroll-col" style={{ maxHeight: 360, padding: 8, gap: 2 }}>
          {filtered.map((a) => (
            <button
              key={a.id}
              type="button"
              className="chat-item"
              style={{ padding: '8px 10px' }}
              onClick={() => {
                a.run();
                setQuery('');
                onClose();
              }}
            >
              <span style={{ color: 'var(--ink-primary)' }}>{a.label}</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                {a.hint ?? a.group}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
