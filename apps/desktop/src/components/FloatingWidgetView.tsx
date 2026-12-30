import React, { useCallback, useState } from 'react';
import { BrandLogo } from './icons/BrandLogos';
import { WorkspaceFavicon } from './icons/RyleGlyphs';
import { IconMic, IconPaperclip } from './icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import { summarizeTurnCosts, type ChatTurn, type QuietInboxEntry, type RealmId, type ResearchTopic, type Workspace } from '../transport/types';
import { useLocalVoice } from '../utils/useLocalVoice';

interface FloatingWidgetViewProps {
  workspace: Workspace;
  activeThreadTitle?: string;
  cloudAllowed?: boolean;
  realm: RealmId;
  daemonLive: boolean;
  isNativeDesktop: boolean;
  turns: ChatTurn[];
  quietInbox: QuietInboxEntry[];
  topics: ResearchTopic[];
  onStartDrag: () => void;
  onExitWidget: () => void;
  onToggleRealm: () => void;
  onQuickAsk: (prompt: string) => Promise<void>;
}

export const FloatingWidgetView: React.FC<FloatingWidgetViewProps> = ({
  workspace,
  activeThreadTitle = 'Main Thread',
  cloudAllowed = false,
  realm,
  daemonLive,
  isNativeDesktop,
  turns,
  quietInbox,
  topics,
  onStartDrag,
  onExitWidget,
  onToggleRealm,
  onQuickAsk,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const appendVoice = useCallback((spoken: string) => {
    setDraft((prev) => (prev ? `${prev} ${spoken}` : spoken));
  }, []);
  const voice = useLocalVoice(workspace.id, appendVoice);

  const recentTurns = turns.slice(-2);
  const spendSummary = summarizeTurnCosts(turns);
  const latestModel = [...turns].reverse().find((t) => t.role === 'assistant')?.modelName ?? 'Local Ollama';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = draft.trim();
    if (!q || sending) return;
    setSending(true);
    setDraft('');
    try {
      await onQuickAsk(q);
    } finally {
      setSending(false);
    }
  };

  const handleQuickIngest = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDropNotice(`Extracting ${file.name}...`);
    try {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      const topicId = topics[0]?.id ?? 'top-1';
      const res = await liveRyleClient.ingestResearchFile({
        workspaceId: workspace.id,
        topicId,
        fileName: file.name,
        fileBase64: dataUrl,
        stratum: 'your-docs',
      });
      setDropNotice(
        res.status === 'indexed'
          ? `Indexed ${file.name} (${res.ocrEngine ?? 'local'})`
          : `Status: ${res.status}`
      );
    } catch (err) {
      setDropNotice(err instanceof Error ? err.message : 'Extract failed');
    }
  };

  return (
    <div className={`widget-shell ${isNativeDesktop ? 'native' : 'preview'}`}>
      {/* Draggable Translucent Header */}
      <div
        className="widget-header"
        onMouseDown={(e) => {
          if (!isNativeDesktop || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('button, input, select, a, [role="button"]')) return;
          if (e.detail >= 2) {
            e.preventDefault();
            onExitWidget();
            return;
          }
          const startX = e.screenX;
          const startY = e.screenY;
          const onMove = (mv: MouseEvent) => {
            if (Math.hypot(mv.screenX - startX, mv.screenY - startY) >= 4) {
              cleanup();
              onStartDrag();
            }
          };
          const cleanup = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', cleanup);
            window.removeEventListener('blur', cleanup);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', cleanup);
          window.addEventListener('blur', cleanup);
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {isNativeDesktop && <div className="native-traffic-light-spacer" aria-hidden="true" />}
          <BrandLogo brand="ryle" size={16} />
          <WorkspaceFavicon value={workspace.favicon} name={workspace.name} size={13} />
          <strong style={{ fontSize: 12.5, color: 'var(--ink-primary)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {workspace.name}
          </strong>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="mini-btn"
            style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
            onClick={onToggleRealm}
            title="Switch Personal / Work realm"
          >
            {realm === 'personal' ? 'Personal' : 'Work'}
          </button>
          <button
            type="button"
            className="mini-btn primary"
            style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
            onClick={onExitWidget}
            title="Return to full Ryle cockpit (Cmd+Shift+W)"
          >
            Expand
          </button>
        </div>
      </div>

      {/* 1. Routing & Cost Pulse */}
      <div className="widget-pulse-card">
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
          <div>
            <div style={{ fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
              Active Route
            </div>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink-primary)', marginTop: 2 }}>
              {latestModel}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
              Session Spend
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 600, color: spendSummary.hasUnknown ? 'var(--warn)' : 'var(--ink-primary)', marginTop: 2 }}>
              {spendSummary.label}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>
          <span>
            <span className={`status-dot ${daemonLive ? 'pass' : 'warn'}`} style={{ marginRight: 5 }} />
            {daemonLive ? 'Daemon Live' : 'Demo'}
          </span>
          <span title="Send destination">{realm === 'personal' ? 'Personal' : 'Work'} / {activeThreadTitle}</span>
          <span>{cloudAllowed ? 'Cloud allowed' : 'Local only'}</span>
        </div>
      </div>

      {/* 2. Quiet Verified Inbox & Live Thread Preview */}
      <div className="widget-feed scroll-col">
        {quietInbox.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
              Quiet Verified Inbox
            </div>
            {quietInbox.slice(0, 2).map((item) => (
              <div key={item.id} className="widget-row">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <strong style={{ fontSize: 11.5, color: 'var(--ink-primary)', fontWeight: 500 }}>{item.title}</strong>
                  <span className="mono-tag pass" style={{ fontSize: 9.5 }}>{item.badge}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>{item.summary}</div>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
            Live Thread
          </div>
          {recentTurns.length === 0 ? (
            <div className="widget-row" style={{ color: 'var(--ink-muted)', fontSize: 11.5 }}>
              Ask anything below or drop a PDF/screenshot into Research.
            </div>
          ) : (
            recentTurns.map((t) => (
              <div key={t.id} className="widget-row">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ink-muted)', fontFamily: 'var(--font-mono)' }}>
                  <span>{t.role === 'user' ? 'You' : t.modelName || 'Ryle'}</span>
                  <span>{t.timestamp}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-body)', marginTop: 3, whiteSpace: 'pre-wrap' }}>
                  {t.content.slice(0, 220)}
                  {t.content.length > 220 ? '...' : ''}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 3. Instant Ask + Local Voice + Drop-to-Research Bar */}
      <form className="widget-composer" onSubmit={(e) => void handleSubmit(e)}>
        {(dropNotice || voice.note) && (
          <div style={{ fontSize: 10.5, fontFamily: 'var(--font-mono)', color: 'var(--pass)', padding: '0 4px 4px' }}>
            {voice.note || dropNotice}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <label className="icon-toggle" title="Drop PDF, scan, or screenshot into Research" style={{ cursor: 'pointer' }}>
            <IconPaperclip size={14} />
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
              style={{ display: 'none' }}
              onChange={(ev) => void handleQuickIngest(ev)}
            />
          </label>
          <button
            type="button"
            className={`icon-toggle ${voice.listening ? 'on' : ''}`}
            title={voice.listening ? 'Stop local voice dictation' : 'Push-to-talk local voice (0 cloud bytes)'}
            aria-label={voice.listening ? 'Stop voice dictation' : 'Start voice dictation'}
            onClick={() => void voice.toggle()}
          >
            <IconMic size={14} />
          </button>
          <input
            className="input-field"
            style={{ flex: 1, height: 30, fontSize: 12 }}
            placeholder={voice.listening ? 'Listening locally...' : voice.transcribing ? 'Transcribing...' : sending ? 'Streaming...' : 'Instant ask (local-first)...'}
            value={draft}
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            type="submit"
            className="mini-btn primary"
            style={{ height: 30, width: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
            disabled={sending || !draft.trim()}
            title="Send"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" />
            </svg>
          </button>
        </div>
      </form>
    </div>
  );
};
