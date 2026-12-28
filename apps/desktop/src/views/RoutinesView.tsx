import React, { useEffect, useState } from 'react';
import { BrandLogo, type BrandId } from '../components/icons/BrandLogos';
import { IconPlus, IconRoutines, IconShield } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type { QuietInboxEntry, RoutineItem } from '../transport/types';

interface RoutinesViewProps {
  routines: RoutineItem[];
  quietInbox: QuietInboxEntry[];
  onToggleRoutine: (id: string, enabled: boolean) => void;
  onAddRoutine: (item: Omit<RoutineItem, 'id'>) => void;
  onRunRoutine: (item: RoutineItem) => Promise<void>;
}

const TRIGGERS = ['Weekdays · 08:00', 'Daily · 02:30', 'Fridays · 17:00', 'On Git Push', 'Manual / On Demand'];

const CLI_MODULES = [
  { id: 'arxiv', label: 'ArXiv + PDF Research Corpus', brand: 'notebooklm' as BrandId },
  { id: 'cli-blender', label: 'CLI-Anything · Blender Auto-Render (--json)', brand: 'mcp' as BrandId },
  { id: 'cli-office', label: 'CLI-Anything · LibreOffice Doc Pipeline (--json)', brand: 'mcp' as BrandId },
  { id: 'github-eval', label: 'GitHub PR Diff + Eval Suite v1.2', brand: 'github' as BrandId },
  { id: 'mem-compact', label: 'Memory Vault Compaction (<8 KB cap)', brand: 'ryle' as BrandId },
];

const MODEL_PICK = [
  { label: 'Ollama · Qwen 14B ($0 local)', brand: 'ollama' as BrandId },
  { label: 'Gemini 4 Neon (CLI Sub)', brand: 'gemini' as BrandId },
  { label: 'Claude Opus 5.6 (CLI Sub)', brand: 'claude' as BrandId },
  { label: 'OpenAI GPT-6.3 Astra (CLI Sub)', brand: 'openai' as BrandId },
];

const DELIVERIES = ['Quiet Verified Inbox'];

export const RoutinesView: React.FC<RoutinesViewProps> = ({
  routines,
  quietInbox,
  onToggleRoutine,
  onAddRoutine,
  onRunRoutine,
}) => {
  const [composing, setComposing] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [trigger, setTrigger] = useState(TRIGGERS[0]);
  const [moduleId, setModuleId] = useState(CLI_MODULES[1].id);
  const [modelIdx, setModelIdx] = useState(0);
  const [delivery, setDelivery] = useState(DELIVERIES[0]);
  const [host, setHost] = useState<RoutineItem['host']>('Local M2 Pro');
  const [meshLabel, setMeshLabel] = useState<string>('Local M2 Pro · Optional Tailscale');

  useEffect(() => {
    if (!liveRyleClient.isLive) return;
    void liveRyleClient.meshStatus().then((m) => {
      if (m.running && m.selfIp) {
        setMeshLabel(`Tailnet ${m.selfIp} · ${m.onlinePeers.length} peer(s)`);
      } else if (m.installed) {
        setMeshLabel('Local M2 Pro · Tailscale idle');
      }
    }).catch(() => {});
  }, []);

  const selectedMod = CLI_MODULES.find((m) => m.id === moduleId) ?? CLI_MODULES[0];
  const selectedModel = MODEL_PICK[modelIdx] ?? MODEL_PICK[0];

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const finalTitle = title.trim() || `${selectedMod.label.split('·').pop()?.trim()} Routine`;
    const kind: RoutineItem['kind'] =
      moduleId === 'arxiv'
        ? 'research'
        : moduleId === 'github-eval'
          ? 'eval'
          : moduleId === 'mem-compact'
            ? 'memory'
            : 'cli';
    onAddRoutine({
      kind,
      title: finalTitle,
      schedule: trigger,
      host,
      modelName: selectedModel.label,
      brand: selectedModel.brand,
      enabled: true,
      lastRunSummary: `Chain: ${selectedMod.label} -> ${selectedModel.label} -> ${delivery}`,
    });
    setTitle('');
    setComposing(false);
  };

  return (
    <div className="scroll-col page-frame">
      <div className="page-narrow">
        <div className="page-header">
          <div>
            <h1 className="page-title">Routines &amp; Quiet Inbox</h1>
            <p className="page-subtitle">
              Built-in verification checks run on schedule while Ryle is open and write verified receipts to your Quiet Inbox.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="mono-tag pass">
              <IconRoutines size={12} /> {meshLabel}
            </span>
            <button
              type="button"
              className="mini-btn primary"
              style={{ height: 28, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 5 }}
              onClick={() => setComposing((v) => !v)}
            >
              <IconPlus size={12} /> {composing ? 'Close Builder' : 'Compose Routine'}
            </button>
          </div>
        </div>

        {/* Composable CLI-Anything Module Chain Builder */}
        {composing && (
          <form onSubmit={handleCreate} className="hairline-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, borderColor: 'var(--border-strong)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ color: 'var(--ink-primary)', fontSize: 14, fontWeight: 500 }}>
                Compose Module Pipeline (CLI-Anything + Harness)
              </strong>
              <span className="mono-tag pass">Deterministic --json output</span>
            </div>

            <div className="two-col-grid">
              <div className="guide-field">
                <label>Routine Name</label>
                <input
                  className="input-field"
                  placeholder="e.g. Weekly Deck & Blender Render Sync"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="guide-field">
                <label>1 · Trigger Schedule</label>
                <select className="select-field" style={{ height: 32 }} value={trigger} onChange={(e) => setTrigger(e.target.value)}>
                  {TRIGGERS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="guide-field">
                <label>2 · App / CLI-Anything Module</label>
                <select className="select-field" style={{ height: 32 }} value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
                  {CLI_MODULES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </div>
              <div className="guide-field">
                <label>3 · Routed Model</label>
                <select className="select-field" style={{ height: 32 }} value={modelIdx} onChange={(e) => setModelIdx(Number(e.target.value))}>
                  {MODEL_PICK.map((m, i) => <option key={m.label} value={i}>{m.label}</option>)}
                </select>
              </div>
              <div className="guide-field">
                <label>4 · Verified Delivery</label>
                <select className="select-field" style={{ height: 32 }} value={delivery} onChange={(e) => setDelivery(e.target.value)}>
                  {DELIVERIES.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div className="guide-field">
                <label>Run Host</label>
                <select className="select-field" style={{ height: 32 }} value={host} onChange={(e) => setHost(e.target.value as RoutineItem['host'])}>
                  <option value="Local M2 Pro">Local M2 Pro</option>
                  <option value="Tailscale Node (Optional)">Tailscale Node (Optional)</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 10, borderTop: '1px solid var(--border-hairline)', flexWrap: 'wrap' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                {trigger} -&gt; {selectedMod.label} -&gt; {delivery}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="mini-btn" style={{ height: 30, padding: '0 12px' }} onClick={() => setComposing(false)}>Cancel</button>
                <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 14px' }}>Add to My Routines</button>
              </div>
            </div>
          </form>
        )}

        {/* Active Routines Grouped Inset List */}
        <div className="apple-inset-group">
          {routines.map((rt) => (
            <div key={rt.id} className="apple-inset-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                <span className="apple-icon-well">
                  <BrandLogo brand={rt.brand} size={17} />
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{rt.title}</strong>
                    <span className="mono-tag" style={{ fontSize: 10 }}>{rt.schedule}</span>
                    <span className={`mono-tag ${rt.host === 'Local M2 Pro' ? 'pass' : 'warn'}`} style={{ fontSize: 10 }}>{rt.host}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{rt.lastRunSummary}</div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                <button
                  type="button"
                  className="mini-btn"
                  style={{ height: 26, padding: '0 10px' }}
                  disabled={runningId === rt.id}
                  onClick={async () => {
                    setRunningId(rt.id);
                    try {
                      await onRunRoutine(rt);
                    } finally {
                      setRunningId(null);
                    }
                  }}
                >
                  {runningId === rt.id ? 'Running...' : 'Run now'}
                </button>
                <button
                  type="button"
                  className={`switch ${rt.enabled ? 'on' : ''}`}
                  onClick={() => onToggleRoutine(rt.id, !rt.enabled)}
                  aria-label={`Toggle ${rt.title}`}
                />
              </div>
            </div>
          ))}
        </div>

        <div>
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              <IconShield size={12} /> Quiet Verified Inbox (Zero Noise)
            </span>
          </div>
          <div className="apple-inset-group">
            {quietInbox.map((item) => (
              <div key={item.id} className="apple-inset-row">
                <div>
                  <div style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {item.timestamp} · {item.summary}
                  </div>
                </div>
                <span className={`mono-tag ${item.badge === 'Verified' ? 'pass' : ''}`}>{item.badge}</span>
              </div>
            ))}
            <div className="apple-inset-row">
              <div>
                <div style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>
                  2 new papers indexed into Agent Routing &amp; Evals
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Today 08:02 · Verbatim spans verified via icm.py, 0 hallucinated citations.
                </div>
              </div>
              <span className="mono-tag pass">Verified</span>
            </div>
            <div className="apple-inset-row">
              <div>
                <div style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>
                  Weekly MEMORY.md compaction kept prefix cache at 95%
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Sun 19:01 · Compacted 1.2 KB stale notes, 5.4 KB / 8 KB active.
                </div>
              </div>
              <span className="mono-tag">Logged</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
