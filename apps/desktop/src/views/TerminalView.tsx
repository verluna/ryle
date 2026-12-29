import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { PackId, Workspace } from '../transport/types';

type Tool = 'codex' | 'agy' | 'claude' | 'shell';
type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

const TOOLS: { id: Tool; label: string }[] = [
  { id: 'codex', label: 'Codex' },
  { id: 'agy', label: 'Gemini' },
  { id: 'claude', label: 'Claude' },
  { id: 'shell', label: 'Shell' },
];

interface Session {
  id: number;
  label: string;
  cwd: string;
  ended: boolean;
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
}

const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke;

// Kept outside React, so programs keep running and drawing while another tab is open
let sessions: Session[] = [];
let lastActive: number | null = null;
let notify: () => void = () => {};
const ready = invoke ? invoke('terminal_close_all').catch(() => {}) : null;

/** Theme colors can be mixed or see-through. A canvas turns any of them into the plain color xterm needs. */
function themeFrom(el: HTMLElement) {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const css = getComputedStyle(el);
  const plain = (...layers: string[]) => {
    for (const layer of layers) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, 1, 1);
    }
    return `#${[...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  };
  const background = plain(getComputedStyle(document.body).backgroundColor, css.backgroundColor);
  const foreground = plain(css.color);
  return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: `${foreground}40` };
}

async function openSession(tool: Tool, label: string, cwd: string, area: HTMLElement): Promise<number> {
  await ready;
  await document.fonts.load('13px "IBM Plex Mono"').catch(() => {});
  const host = document.createElement('div');
  host.className = 'term-host';
  const term = new Terminal({
    fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 10000,
    minimumContrastRatio: 4.5,
    theme: themeFrom(area),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  area.replaceChildren(host);
  term.open(host);
  fit.fit();

  let id: number;
  try {
    id = await invoke!<number>('terminal_open', { tool, cwd, cols: term.cols, rows: term.rows });
  } catch (err) {
    term.dispose();
    host.remove();
    throw err;
  }
  const session: Session = { id, label, cwd, ended: false, term, fit, host };
  sessions = [...sessions, session];

  let queue: Promise<unknown> = Promise.resolve(); // one write at a time, so keys never arrive out of order
  const send = (data: string) => {
    if (!session.ended) queue = queue.then(() => invoke!('terminal_write', { id, data })).catch(() => {});
  };
  term.onData(send);
  term.onResize(({ cols, rows }) => void invoke!('terminal_resize', { id, cols, rows }).catch(() => {}));
  term.attachCustomKeyEventHandler((e) => {
    if (e.ctrlKey && !e.metaKey) e.stopPropagation(); // Ctrl+K belongs to the program here, Cmd+K still opens Ryle's palette
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (e.type === 'keydown') send('\n'); // new line instead of sending the prompt
      return false;
    }
    return true;
  });

  void (async () => {
    try {
      for (;;) {
        const bytes = new Uint8Array(await invoke!<ArrayBuffer>('terminal_read', { id }));
        if (!bytes.length) break;
        await new Promise<void>((done) => term.write(bytes, done));
      }
    } catch {
      // closed by the user
    }
    if (!sessions.includes(session)) return;
    session.ended = true;
    const code = await invoke!<number | null>('terminal_close', { id }).catch(() => null);
    term.write(`\r\n\x1b[2m[Ended${code ? ` with code ${code}` : ''}]\x1b[0m\x1b[?25l`);
    notify();
  })();
  return id;
}

function closeSession(s: Session) {
  sessions = sessions.filter((x) => x !== s);
  if (!s.ended) void invoke!('terminal_close', { id: s.id }).catch(() => {});
  s.term.dispose();
  s.host.remove();
}

const folderKey = (wsId: string) => `ryle.terminalFolder.${wsId}`;

function savedFolder(ws: Workspace): string {
  try {
    return localStorage.getItem(folderKey(ws.id)) || (ws.repoType === 'local' ? ws.repoLabel : '');
  } catch {
    return ws.repoType === 'local' ? ws.repoLabel : '';
  }
}

export const TerminalView: React.FC<{ workspace: Workspace; activePack: PackId }> = ({ workspace, activePack }) => {
  const areaRef = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);
  const [activeId, setActiveId] = useState<number | null>(lastActive);
  const [cwd, setCwd] = useState(() => savedFolder(workspace));
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const active = sessions.find((s) => s.id === activeId) ?? sessions[sessions.length - 1];
  lastActive = active?.id ?? null;

  useEffect(() => {
    notify = () => redraw((n) => n + 1);
    return () => {
      notify = () => {};
    };
  }, []);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.replaceChildren(...(active ? [active.host] : []));
    if (!active) return;
    const refit = () => {
      if (area.clientWidth && area.clientHeight) active.fit.fit();
    };
    refit();
    active.term.focus();
    const observer = new ResizeObserver(refit);
    observer.observe(area);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    // One frame later the new theme is on the page
    const frame = requestAnimationFrame(() => {
      if (!areaRef.current) return;
      const theme = themeFrom(areaRef.current);
      for (const s of sessions) s.term.options.theme = theme;
    });
    return () => cancelAnimationFrame(frame);
  }, [activePack]);

  const start = async (tool: Tool, label: string) => {
    if (!areaRef.current || starting) return;
    setStarting(true);
    setError('');
    try {
      const folder = cwd.trim();
      const id = await openSession(tool, label, folder, areaRef.current);
      try {
        localStorage.setItem(folderKey(workspace.id), folder);
      } catch {
        // the folder is only a convenience
      }
      setActiveId(id);
    } catch (err) {
      setError(String(err));
      if (active) areaRef.current?.replaceChildren(active.host);
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="term-shell">
      <div className="sv2-topbar">
        <div className="sv2-top-title">
          <strong>Terminal</strong>
        </div>
        <input
          className="input-field term-folder"
          aria-label="Project folder"
          placeholder="Project folder, for example ~/Projects/my-app"
          value={cwd}
          spellCheck={false}
          onChange={(e) => setCwd(e.target.value)}
        />
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className="mini-btn term-start" disabled={!invoke || starting || !cwd.trim()} onClick={() => void start(t.id, t.label)}>
            + {t.label}
          </button>
        ))}
      </div>

      {sessions.length > 0 && (
        <div className="term-tabs">
          {sessions.map((s) => (
            <span key={s.id} className={`term-tab ${s === active ? 'active' : ''}`}>
              <button type="button" title={s.cwd} onClick={() => setActiveId(s.id)}>
                {s.label} · {s.cwd.replace(/\/+$/, '').split('/').pop() || s.cwd}
                {s.ended ? ' (ended)' : ''}
              </button>
              <button
                type="button"
                aria-label={`Close ${s.label}`}
                onBlur={() => setConfirmId(null)}
                onClick={() => {
                  if (!s.ended && confirmId !== s.id) return setConfirmId(s.id);
                  closeSession(s);
                  setConfirmId(null);
                  redraw((n) => n + 1);
                }}
              >
                {confirmId === s.id ? 'Stop it?' : '×'}
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <div className="term-note term-error" role="alert">{error}</div>}
      {!sessions.length && (
        <div className="term-note">
          {invoke
            ? 'Choose a folder, then start a program. It runs with your own account and settings, just like in Terminal.'
            : 'Terminals work only in the Ryle Mac app, not in a browser.'}
        </div>
      )}
      <div ref={areaRef} className="term-area" />
      <div className="term-note">Ryle's routing, spending limit and checks do not apply to programs in this tab.</div>
    </div>
  );
};
