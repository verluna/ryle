import React, { useRef, useState } from 'react';

export type EvalSectionId = 'dashboard' | 'tracing' | 'datasets' | 'scores' | 'guards';

export interface TermEntry {
  label: string;
  plain: string;
  why: string;
}

export const EVAL_GLOSSARY: Record<string, TermEntry> = {
  trace: {
    label: 'Trace',
    plain: 'One complete AI run from your prompt to the final answer or tool action.',
    why: 'Think of it as a flight recorder: inspect it whenever a reply looks slow, expensive, or wrong.',
  },
  span: {
    label: 'Observation / Span',
    plain: 'One individual step inside a Trace, such as a model call, safety check, or tool call.',
    why: 'Shows exactly which step took the time or failed inside a multi-step run.',
  },
  session: {
    label: 'Session',
    plain: 'A conversation thread that groups related Traces together in order.',
    why: 'Lets you see total cost, token growth, and latency across a whole multi-turn chat.',
  },
  score: {
    label: 'Score',
    plain: 'A 0-to-1 or Pass/Fail grade attached to a Trace by an automated check or by you.',
    why: 'Turns gut feel into numbers so you can spot quality drift early.',
  },
  percentiles: {
    label: 'Latency Percentiles (p50 / p95 / p99)',
    plain: 'p50 is typical speed (median). p95 and p99 are the slowest 5% and 1% of runs.',
    why: 'Averages hide occasional 20-second stalls; p95/p99 expose real tail lag.',
  },
  env: {
    label: 'Environment (Env)',
    plain: 'Tag showing where a run came from: default (live app), ci (suites), policy (auto-tuned rules), or otlp (external apps).',
    why: 'Keeps test runs separated from real daily work.',
  },
  dataset: {
    label: 'Held-Out Dataset',
    plain: 'A saved bank of real prompts paired with automatic Pass/Fail checks (like "contains X" or valid JSON keys).',
    why: 'Held-out means you do not cherry-pick answers by hand, so model comparisons stay honest.',
  },
  shootout: {
    label: 'Model Shootout (A/B)',
    plain: 'Runs two models on the exact same Dataset side-by-side and measures pass rate, speed, and 95% confidence interval.',
    why: 'Proves whether a pricier cloud model actually beats your free local model on your tasks.',
  },
  cross_family: {
    label: 'Cross-Family Check (p183)',
    plain: 'Compares or grades using a different model family than the drafter (for example, local Qwen vs Claude).',
    why: 'Avoids self-grading bias where a model approves its own mistakes.',
  },
  human_review: {
    label: 'Human Review',
    plain: 'Your own Pass/Fail rating on escalated or risky replies.',
    why: 'If your pass rate drops below 75%, Ryle automatically recommends stricter edit confirmation.',
  },
  ring0: {
    label: 'Ring-0 Safety Guards',
    plain: 'Deterministic local checks that block prompt hijacks, secret leaks, bad shell commands, and unsafe network calls before tools run.',
    why: 'Runs in milliseconds without trusting an LLM to police itself.',
  },
  p316: {
    label: 'p316 Escalation Cap',
    plain: 'Target ceiling for what % of auto-routed chats escalate from free local models to paid cloud models.',
    why: 'Keeps daily costs predictable; Evals recommends tuning it after 5+ auto-routed turns.',
  },
  policy_loop: {
    label: 'Self-Driven Policy Loop',
    plain: 'Reads your real traces, review scores, safety probes, and shootouts to propose 1-click System Preference updates.',
    why: 'Nothing changes silently: every recommendation shows exact sample sizes and waits for your click.',
  },
  otlp: {
    label: 'OTLP Loopback',
    plain: 'Standard OpenTelemetry endpoint running locally on port 17420 so external scripts or agents can send traces to Ryle.',
    why: 'Zero cloud required; incoming spans are still scanned for prompt injection.',
  },
  suite_sha: {
    label: 'suiteSha256 Lock',
    plain: 'A cryptographic fingerprint of your exact Dataset cases at the moment a test ran.',
    why: 'Prevents promoting a memory rule using stale evidence after you edited your test cases.',
  },
  model_costs: {
    label: 'Model Costs & Tokens',
    plain: 'Measured USD spend calculated from canonical model pricing and token counts. Local models cost $0.00.',
    why: 'When a provider does not report tokens, Ryle labels cost as unknown instead of guessing $0.00.',
  },
  ai_judge: {
    label: 'Cross-Family AI Judge (p183)',
    plain: 'Uses an independent model from a different vendor family to grade replies against a written rubric.',
    why: 'Ryle automatically blocks a model from judging its own family so self-grading bias cannot inflate scores.',
  },
  position_bias: {
    label: 'A/B Position-Swap Check',
    plain: 'Asks the pairwise judge twice: first (A then B), then swapped (B then A).',
    why: 'Many LLM judges favor whichever answer appears first; if the winner flips on swap, Ryle flags it as position bias.',
  },
  cohens_kappa: {
    label: "Cohen's Kappa Calibration",
    plain: 'Measures how well the AI Judge agrees with your own Human Reviews, adjusted for random chance (-1 to +1).',
    why: 'Kappa above 0.60 means the automated judge aligns well with your judgment; below 0.40 means refine your rubric.',
  },
  chat_replay: {
    label: 'Real Chat Replay',
    plain: 'Re-runs your actual recent workspace chat prompts against two models side-by-side.',
    why: 'Shows whether a cheaper local model handles your real day-to-day prompts cleanly or if p316 recommends starting on Tier 2.',
  },
  keychain: {
    label: 'macOS Keychain Vault',
    plain: 'Stores API keys and peer tokens inside your Mac’s encrypted Keychain instead of plaintext files.',
    why: 'Agents and repo git diffs can never accidentally read or leak your secrets.',
  },
  mcp: {
    label: 'MCP (Model Context Protocol)',
    plain: 'Standard way for Ryle to talk to external tools and apps (like GitHub, Notion, or local scripts) with per-tool permissions.',
    why: 'Every MCP starts Disabled until you explicitly approve which workspace and tools may run.',
  },
  hybrid_rag: {
    label: 'Hybrid Local Search + Exact Spans',
    plain: 'Combines exact keyword matching (SQLite FTS5) with semantic meaning vectors (local Ollama), then checks every quote character-for-character.',
    why: 'Prevents hallucinated citations: every verified quote matches the saved source snapshot verbatim.',
  },
  authority_wall: {
    label: 'Authority Wall (Methods Only)',
    plain: 'Learned lessons can improve checklists and methods, but can never grant permissions, weaken safety hooks, or skip verification.',
    why: 'Keeps recursive self-improvement safe even if a noisy trace suggests a bad shortcut.',
  },
  tailscale_cgnat: {
    label: 'Private Tailscale CGNAT (100.64.0.0/10)',
    plain: 'Restricts remote worker connections strictly to your private Tailscale mesh IP range (or localhost) with mutual bearer + daemonId verification.',
    why: 'Blocks public internet exposure and private LAN SSRF by design.',
  },
  quiet_inbox: {
    label: 'Quiet Verified Inbox',
    plain: 'Receives calm, timestamped receipts only when scheduled routines complete or verify something concrete.',
    why: 'Replaces noisy agent notifications with auditable, zero-fluff outcomes.',
  },
  harness: {
    label: 'Harness',
    plain: 'A reusable task bundle combining a primary model, a backup model, a built-in quality check, and an optional tool allowlist.',
    why: 'Lets you route coding, research, and ops tasks with different cost and safety rules instead of one global model.',
  },
  escalation_cascade: {
    label: 'Escalation Cascade',
    plain: 'Starts on a fast or local Rung 1 model and only upgrades to Rung 2 when a verifier fails or a circuit breaker triggers.',
    why: 'Distinguishes preselected frontier routes from true escalations after a local attempt runs.',
  },
  system1_classifier: {
    label: 'System-1 Classifier',
    plain: 'A fast local prototype or single-token classifier that predicts whether a local model will pass the task verifier.',
    why: 'Runs in shadow mode first until enough paired eval cases exist to prove it beats deterministic rules.',
  },
  brier_ece: {
    label: 'Brier & ECE Calibration',
    plain: 'Brier measures probability accuracy (lower is better). ECE measures how closely stated confidence matches actual pass rate.',
    why: 'Prevents an overconfident router from trusting 90% scores that only pass 60% of the time.',
  },
  pareto_frontier: {
    label: 'Pareto Frontier',
    plain: 'Models or harnesses that are not beaten on both measured cost and verified pass rate with 95% confidence intervals.',
    why: 'Overlapping intervals mean no clear winner yet; unknown-cost models are listed separately instead of plotted at $0.00.',
  },
  circuit_breaker: {
    label: 'Circuit Breaker',
    plain: 'Controls retry caps, timeout fallback, cross-family checks, and explicit cloud fallback opt-in for a harness.',
    why: 'Stops infinite retry loops and prevents silent cloud spend without your permission.',
  },
  connection_modes: {
    label: 'CLI Sub vs API Key vs Local',
    plain: 'CLI Sub uses signed-in local CLIs (claude, codex, agy), Local runs on Ollama at $0.00 token cost, and API Key is direct provider billing.',
    why: 'Ryle marks API Key mode unavailable until direct API dispatch is wired, so readiness dots stay honest.',
  },
};

export const SECTION_ORIENTATION: Record<EvalSectionId, { summary: string; nextHint: string }> = {
  dashboard: {
    summary: 'Health overview of your AI: total runs, real spend, quality scores, tail speed, and data-backed preference updates.',
    nextHint: 'Hover any dotted term for a plain-English definition, or open How to Eval for a 4-step walkthrough.',
  },
  tracing: {
    summary: 'Flight recorder for every prompt, reply, tool call, and multi-turn session. Click any row to inspect step-by-step spans.',
    nextHint: 'Spot a bug or tricky prompt? Open its trace and click "+ Promote to Dataset" so it never regresses.',
  },
  datasets: {
    summary: 'Save real prompts with automatic Pass/Fail checks, then race two models head-to-head on the exact same test bank.',
    nextHint: 'Start with 5 cases: that unlocks both statistically meaningful shootouts and gated Memory promotions.',
  },
  scores: {
    summary: 'Grade escalated or uncertain replies yourself (Pass/Fail) and watch whether quality improves or drifts over time.',
    nextHint: 'Tags: EVAL = automated test, RING0 = safety guard, ANNOTATION = your own human review.',
  },
  guards: {
    summary: 'Test Ryle’s deterministic safety walls in <50ms and inspect the live System Preferences currently tuned by your evals.',
    nextHint: 'Run the 8-probe battery anytime after changing policies, tools, or MCP connections.',
  },
};

const TAG_DECODER: Array<{ tag: string; group: string; meaning: string }> = [
  { tag: 'default', group: 'Env', meaning: 'Normal live chat, file edit, and MCP tool runs.' },
  { tag: 'ci', group: 'Env', meaning: 'Automated test suites, shootouts, and red-team runs.' },
  { tag: 'policy', group: 'Env', meaning: 'Audit trail when you apply an Evals recommendation to System Preferences.' },
  { tag: 'otlp', group: 'Env', meaning: 'External traces pushed to your local :17420/v1/traces endpoint.' },
  { tag: 'EVAL', group: 'Score Source', meaning: 'Graded automatically by a deterministic verifier (contains, regex, JSON keys).' },
  { tag: 'RING0', group: 'Score Source', meaning: 'Produced by Ryle’s built-in security/hygiene guards or approved tool gates.' },
  { tag: 'ANNOTATION', group: 'Score Source', meaning: 'Graded manually by you in Review & Scores.' },
  { tag: 'p50 / p95 / p99', group: 'Latency', meaning: 'Median speed vs slowest 5% and slowest 1% of runs.' },
  { tag: '95% CI', group: 'Stats', meaning: 'Bootstrap confidence interval showing if a model win is real or noise.' },
  { tag: 'Kappa (k)', group: 'Calibration', meaning: 'Chance-adjusted agreement between AI Judge and your own Human Reviews.' },
  { tag: 'Swap Check', group: 'Bias Guard', meaning: 'Pairwise judge tested in both (A,B) and (B,A) orders to catch first-position bias.' },
  { tag: 'suiteSha256', group: 'Integrity', meaning: 'Locks promotion evidence to the exact version of your Dataset.' },
];

export const TermTip: React.FC<{
  term: keyof typeof EVAL_GLOSSARY;
  children?: React.ReactNode;
  compact?: boolean;
  placement?: 'bottom' | 'top';
}> = ({ term, children, compact = false, placement = 'bottom' }) => {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const entry = EVAL_GLOSSARY[term];
  if (!entry) return <>{children}</>;

  const reveal = () => {
    if (wrapRef.current && typeof window !== 'undefined') {
      const rect = wrapRef.current.getBoundingClientRect();
      setAlignRight(rect.left + 284 > window.innerWidth);
    }
    setOpen(true);
  };

  return (
    <span
      ref={wrapRef}
      className="term-tip-wrap"
      onMouseEnter={reveal}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={`term-tip-trigger ${compact ? 'compact' : ''}`}
        aria-label={`Explain ${entry.label}`}
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else reveal();
        }}
        onBlur={() => setOpen(false)}
      >
        {children ?? entry.label}
        <span className="term-tip-dot" aria-hidden="true">?</span>
      </button>
      {open && (
        <span className={`term-tip-pop ${placement === 'top' ? 'top' : ''} ${alignRight ? 'align-right' : ''}`} role="tooltip">
          <strong>{entry.label}</strong>
          <span>{entry.plain}</span>
          <span className="term-tip-why">{entry.why}</span>
        </span>
      )}
    </span>
  );
};

interface PlaybookProps {
  totalTraces: number;
  pairedCaseCount: number;
  totalScores: number;
  hasShootout: boolean;
  onJump: (sec: EvalSectionId) => void;
  onRunRedTeam: () => void;
  onSeedStarter: () => void;
  onOpenFullGuide?: () => void;
  onDismiss?: () => void;
}

export const EvalPlaybookStrip: React.FC<PlaybookProps> = ({
  totalTraces,
  pairedCaseCount,
  totalScores,
  hasShootout,
  onJump,
  onRunRedTeam,
  onSeedStarter,
  onOpenFullGuide,
  onDismiss,
}) => {
  const steps = [
    {
      num: '1',
      done: totalTraces > 0,
      title: 'Capture a live Trace',
      desc: 'Chat normally or run the 8-probe safety check to record your first timed, scored trace in <50ms.',
      cta: totalTraces > 0 ? 'View Traces' : 'Run Safety Check',
      onClick: () => (totalTraces > 0 ? onJump('tracing') : onRunRedTeam()),
    },
    {
      num: '2',
      done: pairedCaseCount >= 5,
      title: 'Build a 5-case Dataset',
      desc: 'Save 5 real prompts with automatic Pass/Fail verifiers (no manual grading needed).',
      cta: pairedCaseCount >= 5 ? 'View Dataset' : 'Seed 5 Starter Cases',
      onClick: () => (pairedCaseCount >= 5 ? onJump('datasets') : onSeedStarter()),
    },
    {
      num: '3',
      done: hasShootout,
      title: 'Run an A/B Shootout',
      desc: 'Race your free local model vs a frontier model on those exact cases with 95% CI stats.',
      cta: 'Open Shootout',
      onClick: () => onJump('datasets'),
    },
    {
      num: '4',
      done: totalScores >= 2,
      title: 'Review & Tune Policy',
      desc: 'Grade tricky replies Pass/Fail and apply data-backed updates straight to System Preferences.',
      cta: 'Open Review',
      onClick: () => onJump('scores'),
    },
  ];

  return (
    <div className="obs-card" style={{ gap: 12 }}>
      <div className="obs-card-head" style={{ flexWrap: 'wrap' }}>
        <div>
          <span className="obs-card-title">How to Eval in Ryle (4-Step Scientific Loop)</span>
          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
            New to observability or evals? Follow these 4 steps to turn real usage into measurable model and policy upgrades.
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onOpenFullGuide && (
            <button type="button" className="mini-btn" style={{ height: 26, padding: '0 10px' }} onClick={onOpenFullGuide}>
              Full Glossary &amp; Tags
            </button>
          )}
          {onDismiss && (
            <button type="button" className="text-link-btn" style={{ fontSize: 11.5 }} onClick={onDismiss}>
              Hide
            </button>
          )}
        </div>
      </div>

      <div className="eval-step-grid">
        {steps.map((st) => (
          <div key={st.num} className={`eval-step-card ${st.done ? 'done' : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span className={`mono-tag ${st.done ? 'pass' : ''}`} style={{ fontSize: 10 }}>
                {st.done ? `Step ${st.num} · Done` : `Step ${st.num}`}
              </span>
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-primary)' }}>{st.title}</div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.45, flex: 1 }}>{st.desc}</div>
            <button
              type="button"
              className={`mini-btn ${!st.done && st.num === '1' ? 'primary' : ''}`}
              style={{ height: 26, alignSelf: 'flex-start', padding: '0 10px' }}
              onClick={st.onClick}
            >
              {st.cta}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const EvalGuideModal: React.FC<
  PlaybookProps & {
    open: boolean;
    onClose: () => void;
  }
> = ({ open, onClose, ...playbookProps }) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="guide-sheet" style={{ maxWidth: 820, maxHeight: '86vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
        <div className="guide-header">
          <div>
            <div style={{ color: 'var(--ink-primary)', fontWeight: 500, fontSize: 15 }}>How to Eval &amp; Observability Guide</div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Plain-English guide to every page, metric, and tag in Ryle Evals. Technical users can toggle inline hints off anytime via the Explain button.
            </div>
          </div>
          <button type="button" className="mini-btn" onClick={onClose}>Close</button>
        </div>

        <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <EvalPlaybookStrip
            {...playbookProps}
            onJump={(sec) => {
              playbookProps.onJump(sec);
              onClose();
            }}
            onRunRedTeam={() => {
              playbookProps.onRunRedTeam();
              onClose();
            }}
            onSeedStarter={() => {
              playbookProps.onSeedStarter();
              onClose();
            }}
          />

          <div className="obs-card">
            <span className="obs-card-title">What each of the 5 pages does</span>
            <table className="obs-table">
              <thead>
                <tr>
                  <th style={{ width: 155 }}>Page</th>
                  <th>Plain-English Purpose</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['Dashboard', SECTION_ORIENTATION.dashboard.summary],
                    ['Traces & Sessions', SECTION_ORIENTATION.tracing.summary],
                    ['Datasets & Shootout', SECTION_ORIENTATION.datasets.summary],
                    ['Review & Scores', SECTION_ORIENTATION.scores.summary],
                    ['Guards & Policy', SECTION_ORIENTATION.guards.summary],
                  ] as const
                ).map(([name, desc]) => (
                  <tr key={name}>
                    <td style={{ fontWeight: 500, color: 'var(--ink-primary)', whiteSpace: 'nowrap' }}>{name}</td>
                    <td style={{ fontSize: 12 }}>{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="obs-card">
            <span className="obs-card-title">Tags, Badges &amp; Metric Decoder</span>
            <table className="obs-table">
              <thead>
                <tr>
                  <th style={{ width: 130 }}>Tag / Term</th>
                  <th style={{ width: 110 }}>Category</th>
                  <th>What it means</th>
                </tr>
              </thead>
              <tbody>
                {TAG_DECODER.map((row) => (
                  <tr key={row.tag}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-primary)' }}>{row.tag}</td>
                    <td><span className="mono-tag" style={{ fontSize: 10 }}>{row.group}</span></td>
                    <td style={{ fontSize: 12 }}>{row.meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
