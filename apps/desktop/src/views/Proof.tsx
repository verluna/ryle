import { useEffect, useRef, useState } from 'react';
import { IconShield } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type { DepthMode } from '../transport/types';
import '../styles/proof.css';

const samples = [
  { title: 'The skipped test', log: 's\n----------------------------------------------------------------------\nRan 1 test in 0.000s\n\nOK (skipped=1)' },
  { title: 'The rerun', log: '.\n----------------------------------------------------------------------\nRan 1 test in 0.128s\n\nOK' },
  { title: 'A failing suite', log: '================== 2 failed, 5 passed in 0.42s ==================' },
  { title: 'An agent’s word', log: 'All fixed. Everything passed. Ready to publish!' },
];
type Finding = { runner: string | null; testsRan: number | null; zeroRun: boolean };
type Entry = { result: Finding; sample: number; time: string };
const label = (n: number) => samples[n]?.title ?? 'Your log';
function summary(r: Finding) {
  if (r.testsRan === null) return 'No count found';
  if (r.runner === 'go') return r.zeroRun ? 'No tests ran' : 'Go package activity';
  return r.testsRan === 1 ? '1 test ran' : r.testsRan + ' tests ran';
}
function exportCard(entry: Entry) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 630;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#180e11'; c.fillRect(0,0,1200,630);
  c.fillStyle = '#e9b288'; c.font = '26px monospace';
  c.fillText('RYLE   /   PROOF                                     PL-2', 70, 87);
  c.fillRect(70, 135, 1060, 2);
  c.fillStyle = '#fff2e4'; c.font = '92px Georgia';
  c.fillText(summary(entry.result), 65, 303, 1050);
  c.font = '34px sans-serif';
  c.fillText(entry.result.zeroRun ? 'Check what was skipped before shipping.' : 'Execution alone cannot establish success.', 70, 389);
  c.font = '24px monospace'; c.fillStyle = '#e9b288';
  c.fillText((entry.sample < 0 ? 'PASTED LOG' : 'EXAMPLE') + '   /   ' + (entry.result.runner ?? 'unknown runner').toUpperCase(), 70, 556);
  c.fillText('ryle.verluna.de', 887, 556);
  return canvas.toDataURL('image/png');
}

export function Proof({depth, onWorkspace, onAttach}: {depth: DepthMode; onWorkspace: () => void; onAttach?: (text: string) => void}) {
  const [sample, select] = useState(onAttach ? -1 : 0);
  const [log, edit] = useState(onAttach ? '' : samples[0].log);
  const [entry, setEntry] = useState<Entry>();
  const [history, setHistory] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [image, setImage] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  function reset() {
    request.current?.abort();
    setBusy(false); setEntry(undefined); setError('');
  }
  async function check(text: string, id: number) {
    reset();
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy(true);
    try {
      if (new TextEncoder().encode(text).length > 65536) {
        throw new Error('The log exceeds 64 KB. Paste just the test summary.');
      }
      let result: Finding | null = null;
      if (liveRyleClient.isLive) {
        try {
          result = await liveRyleClient.checkProof(text);
        } catch (err) {
          if (err instanceof Error && err.message.includes('64')) throw err;
          result = null;
        }
      }
      if (!result) {
        const response = await fetch('/__ryle/check', {
          method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: text, signal: ctrl.signal,
        });
        if (response.status === 413) throw new Error('The log exceeds 64 KB. Paste just the test summary.');
        if (!response.ok) throw new Error('Local checker unavailable. Start `./ryle daemon` or the Proof dev server with RYLE_PYTHON set.');
        result = await response.json();
      }
      if (ctrl.signal.aborted || !result) return;
      const item = { result, sample: id, time: new Date().toLocaleTimeString([], { hour12: false }) };
      setEntry(item);
      setHistory(prev => [item, ...prev].slice(0, 6));
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'Check failed.');
    } finally { if (!ctrl.signal.aborted) setBusy(false); }
  }
  function load(i: number) {
    reset(); select(i); edit(samples[i]?.log ?? '');
    if (i >= 0) void check(samples[i].log,i);
    else input.current?.focus();
  }
  useEffect(() => {
    if (onAttach) input.current?.focus();
    else void check(samples[0].log, 0);
    return () => request.current?.abort();
  }, []);
  const r = entry?.result;
  const unknown = r?.testsRan == null;
  const detail = unknown ? 'Paste the runner’s final summary. A model’s message alone cannot establish execution.'
    : r.zeroRun ? 'Check the skip conditions and run the test again before accepting this work.'
    : 'This count can include failed tests. Check the assertions and exit status before accepting the work.';
  return <section className="proof" aria-label="Proof">
    <div className="pf-wrap">
      <div className="pf-heading"><div><small>RYLE &nbsp; / &nbsp; VERIFICATION</small><h1>What actually ran?</h1></div>
        <button className="pf-plain" onClick={onWorkspace}>Open workspace ↗</button></div>
      <div className="pf-layout">
        <div>
          {onAttach && <p>Paste a log for this reply. Only the count is attached for this session. Examples cannot be attached.</p>}
          <div className="pf-tabs">
            {samples.map((s,i)=><button key={i} aria-pressed={i===sample} onClick={()=>load(i)}>{s.title}</button>)}
            <button aria-pressed={sample===-1} onClick={()=>load(-1)}>+ Your log</button>
          </div>
          <div className="pf-editor">
            <div className="pf-row"><small>{sample < 0 ? 'PASTED LOG' : 'EXAMPLE OUTPUT'}</small><button onClick={()=>load(-1)}>Clear</button></div>
            <textarea spellCheck={false} aria-label="Test output" value={log} ref={input}
              placeholder="Paste test output here. Remove secrets first."
              onKeyDown={e=>{if ((e.ctrlKey || e.metaKey) && e.key==='Enter' && log.trim() && !busy) void check(log,sample)}}
              onChange={e=>{reset(); select(-1); edit(e.target.value)}}/>
            <div className="pf-row"><span>Local analysis only · 64 KB max</span>
              <button className="pf-primary" disabled={busy || !log.trim()} onClick={()=>check(log,sample)}>{busy?'Checking…':'Check output'} <span>⌘ ↵</span></button></div>
          </div>
          <div className="pf-flow"><i/><IconShield size={20}/><span>Ryle</span><i/></div>
          <div className="pf-result" aria-live="polite">
            <small>{error ? 'UNAVAILABLE' : busy ? 'CHECKING' : r ? 'EXECUTION CHECK' : 'AWAITING INPUT'}</small>
            <h2 className={r?.zeroRun?'pf-warn':''}>{r ? summary(r) : error ? 'Check unavailable' : busy ? 'Reading the summary…' : 'Ready when you are.'}</h2>
            <p>{error || (r ? detail : 'Run a check to see what the log establishes.')}</p>
            {r && depth !== 'simple' && <div className="pf-facts"><span>Runner <b>{r.runner ?? 'Unknown'}</b></span><span>Source <b>{sample<0?'Pasted text':'Example'}</b></span><span>Exit code <b>Unverified</b></span></div>}
            {onAttach && r && sample < 0 && !unknown && <button className="pf-primary" onClick={()=>onAttach('Pasted log · ' + summary(r) + ' · outcome unverified')}>Attach summary to reply</button>}
            {r && depth === 'forensic' && <pre>ryle.gate_diff.detect_zero_run_green{ '\n' }{JSON.stringify(r,null,2)}</pre>}
          </div>
        </div>
        <aside>
          <div className="pf-card">
            <img src="/art/torii-point-cloud.png" alt=""/>
            <div><small>PROOF &nbsp; / &nbsp; PL-2</small><h3>{sample===0 ? 'The fine print in “OK”' : 'What this proves'}</h3>
              <p>{sample===0 ? 'The runner found one test and skipped it. Compare the rerun to see what changed.' : 'Ryle reads the summary you supply. It cannot authenticate the log or guarantee that the right thing was tested.'}</p>
              {sample===0 && <button className="pf-next" onClick={()=>load(1)}>Compare the rerun →</button>}
            </div>
          </div>
          <div className="pf-row"><small>THIS SESSION</small><button onClick={()=>setHistory([])}>Clear history</button></div>
          {history.length===0 && <p>No recent checks.</p>}
          {history.map((item,i)=><div className="pf-item" key={i}><span>{label(item.sample)}</span>
            <span className={item.result.zeroRun?'pf-warn':''}>{summary(item.result)}</span>
            {depth==='forensic' && <time>{item.time}</time>}</div>)}
          <button className="pf-share" disabled={!entry} onClick={()=>{if(entry){setImage(exportCard(entry));dialog.current?.showModal()}}}>Preview share card ↗</button>
        </aside>
      </div>
      <dialog ref={dialog}><div className="pf-row"><small>SHARE PREVIEW</small><button onClick={()=>dialog.current?.close()}>Close</button></div>
        {image && <img alt="Preview of the exported result" src={image}/>}
        <p>Only the result, runner and source type are included. Your log stays out of the image.</p>
        <a className="pf-primary" download="Ryle-Proof.png" href={image}>Download PNG</a>
      </dialog>
    </div>
  </section>;
}
