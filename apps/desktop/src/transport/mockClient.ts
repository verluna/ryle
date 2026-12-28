import type {
  BootstrapPayload,
  CapabilityLevel,
  ChatTurn,
  EffortLevel,
  EvalSuiteVersion,
  PackMeta,
  RealmId,
  ResearchDoc,
  RyleTransport,
} from './types';
import type { BrandId } from '../components/icons/BrandLogos';

export interface FrontierModelOption {
  id: string;
  name: string;
  shortName: string;
  brand: BrandId;
  tier: string;
  authMode: 'Auto' | 'Local' | 'CLI Sub / API' | 'API Key';
  cliCmd?: string;
  price: string;
  context: string;
}

export const PACK_CATALOG: PackMeta[] = [
  {
    id: 'quarn-obsidian',
    name: 'Quarn Obsidian',
    posture: 'Default · Seamless Void & Emerald Glass',
    mode: 'dark',
    canvas: '#060708',
    surface: '#111315',
    accent: '#72C64E',
    ink: '#EFF3F5',
    displayFont: 'Plus Jakarta Sans',
    bodyFont: 'Plus Jakarta Sans',
    monoFont: 'IBM Plex Mono',
    radiusLabel: '14px melt',
  },
  {
    id: 'vexto-slate',
    name: 'Vexto Slate',
    posture: 'Matte Graphite · Frosted Silver-Mist Glass',
    mode: 'dark',
    canvas: '#0B0D0F',
    surface: '#15181A',
    accent: '#CBD3D9',
    ink: '#F1F4F6',
    displayFont: 'Plus Jakarta Sans',
    bodyFont: 'Plus Jakarta Sans',
    monoFont: 'IBM Plex Mono',
    radiusLabel: '18px mist',
  },
  {
    id: 'alabaster-bloom',
    name: 'Alabaster Bloom',
    posture: 'Daylight Porcelain · Soft Diffused Gradients',
    mode: 'light',
    canvas: '#F2F2F0',
    surface: '#FFFFFF',
    accent: '#D98952',
    ink: '#171A1E',
    displayFont: 'Plus Jakarta Sans',
    bodyFont: 'Plus Jakarta Sans',
    monoFont: 'IBM Plex Mono',
    radiusLabel: '20px pearl',
  },
  {
    id: 'studio-glass',
    name: 'Studio Glass',
    posture: 'Smoked Carbon · Neo-Grotesque Minimal',
    mode: 'dark',
    canvas: '#0B0D0F',
    surface: '#15181C',
    accent: '#5BB98B',
    ink: '#F3F5F7',
    displayFont: 'Plus Jakarta Sans',
    bodyFont: 'Plus Jakarta Sans',
    monoFont: 'IBM Plex Mono',
    radiusLabel: '18px glass',
  },
  {
    id: 'oxblood-nocturne',
    name: 'Oxblood Nocturne',
    posture: 'Haute Editorial Crimson',
    mode: 'dark',
    canvas: '#0E0809',
    surface: '#1B1012',
    accent: '#C83E4D',
    ink: '#F5E9EA',
    displayFont: 'Instrument Serif',
    bodyFont: 'Familjen Grotesk',
    monoFont: 'Fragment Mono',
    radiusLabel: '6px razor',
  },
  {
    id: 'phosphor-99',
    name: 'Phosphor 99',
    posture: '1999 Matrix CRT Noir',
    mode: 'dark',
    canvas: '#060A07',
    surface: '#0D1710',
    accent: '#2CE66B',
    ink: '#E4F7E8',
    displayFont: 'Chakra Petch',
    bodyFont: 'IBM Plex Sans',
    monoFont: 'Space Mono',
    radiusLabel: '2px CRT',
  },
  {
    id: 'kuro-titanium',
    name: 'Kuro Titanium',
    posture: 'Japanese Carbon Architectural',
    mode: 'dark',
    canvas: '#0B0B0C',
    surface: '#161619',
    accent: '#C4533B',
    ink: '#F3F3F1',
    displayFont: 'Antonio',
    bodyFont: 'Geologica',
    monoFont: 'Spline Sans Mono',
    radiusLabel: '10px calm',
  },
  {
    id: 'cobalt-void',
    name: 'Cobalt Void',
    posture: 'Aerospace Telemetry Instrument',
    mode: 'dark',
    canvas: '#070B12',
    surface: '#111A2B',
    accent: '#4D8BFF',
    ink: '#EAF1FA',
    displayFont: 'Syne',
    bodyFont: 'Host Grotesk',
    monoFont: 'Azeret Mono',
    radiusLabel: '4px crisp',
  },
  {
    id: 'sumi-bone',
    name: 'Sumi Bone',
    posture: 'Japanese Rice Paper Monograph',
    mode: 'light',
    canvas: '#F4F1EA',
    surface: '#FAF8F4',
    accent: '#9E3223',
    ink: '#161513',
    displayFont: 'Cormorant Garamond',
    bodyFont: 'Onest',
    monoFont: 'IBM Plex Mono',
    radiusLabel: '8px paper',
  },
];

// Synced directly with configs/model-cards.json (Dec 2026 frontier landscape)
export const MODEL_OPTIONS: FrontierModelOption[] = [
  {
    id: 'auto',
    name: 'Auto · Best Model',
    shortName: 'Auto',
    brand: 'ryle',
    tier: 'Adaptive Ladder',
    authMode: 'Auto',
    price: '$0 -> Frontier',
    context: '1M',
  },
  {
    id: 'claude-opus-5-6',
    name: 'Claude Opus 5.6',
    shortName: 'Opus 5.6',
    brand: 'claude',
    tier: 'Tier 2 Frontier',
    authMode: 'CLI Sub / API',
    cliCmd: 'claude -p --output-format stream-json',
    price: '$4 / $20',
    context: '1M',
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    shortName: 'Gemini 4 Neon',
    brand: 'gemini',
    tier: 'Tier 2 Frontier',
    authMode: 'CLI Sub / API',
    cliCmd: 'agy acp / agy -p --model gemini-4-neon',
    price: '$3.50 / $18',
    context: '1M',
  },
  {
    id: 'gpt-6.3-astra',
    name: 'OpenAI GPT-6.3 Astra',
    shortName: 'GPT-6.3 Astra',
    brand: 'openai',
    tier: 'Tier 3 Frontier',
    authMode: 'CLI Sub / API',
    cliCmd: 'codex exec --json',
    price: '$8 / $40',
    context: '1.05M',
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    shortName: 'Gemini 4 Carbon',
    brand: 'gemini',
    tier: 'Tier 3 Deep',
    authMode: 'CLI Sub / API',
    cliCmd: 'agy acp / agy -p --model gemini-4-carbon',
    price: '$6 / $30',
    context: '1M',
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Claude Sonnet 5.6',
    shortName: 'Sonnet 5.6',
    brand: 'claude',
    tier: 'Tier 2 Workhorse',
    authMode: 'CLI Sub / API',
    cliCmd: 'claude -p --model sonnet-5-6',
    price: '$3 / $15',
    context: '1M',
  },
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    shortName: 'Fable 5.2',
    brand: 'claude',
    tier: 'Editorial',
    authMode: 'CLI Sub / API',
    cliCmd: 'claude -p --model fable-5-2',
    price: '$5 / $25',
    context: '1M',
  },
  {
    id: 'gemini-helium',
    name: 'Gemini Helium',
    shortName: 'Helium',
    brand: 'gemini',
    tier: 'Tier 1 Fast',
    authMode: 'CLI Sub / API',
    cliCmd: 'agy -p --model gemini-helium',
    price: '$0.30 / $1.20',
    context: '1M',
  },
  {
    id: 'intellect-4',
    name: 'Intellect 4 (MoE)',
    shortName: 'Intellect 4',
    brand: 'prime',
    tier: 'Tier 1 Long-Horizon',
    authMode: 'API Key',
    price: '$0.60 / $2.40',
    context: '1M',
  },
  {
    id: 'local-ollama',
    name: 'Ollama · Qwen 2.5 Coder 14B',
    shortName: 'Ollama 14B',
    brand: 'ollama',
    tier: 'Tier 1 Local M2 Pro',
    authMode: 'Local',
    price: '$0.00',
    context: '128K',
  },
];

const INITIAL_DATA: BootstrapPayload = {
  realm: 'personal',
  ollamaDetected: true,
  ollamaModels: ['qwen2.5-coder:14b', 'llama3.3:8b', 'nomic-embed-text'],
  traceChainVerified: true,
  traceEntries: 3720,
  workspaces: [
    {
      id: 'ws-acme',
      name: 'Acme Web App',
      favicon: 'torii',
      realm: 'personal',
      repoLabel: 'github.com/acme/web-checkout',
      repoType: 'github',
      depth: 'studio',
      kvHitRate: 95,
      connectedBrands: ['ollama', 'claude', 'gemini', 'openai', 'github'],
      unreadAlerts: 0,
    },
    {
      id: 'ws-pricing',
      name: 'Pricing & Growth',
      favicon: 'mount',
      realm: 'personal',
      repoLabel: '~/Documents/pricing-q4',
      repoType: 'local',
      depth: 'simple',
      kvHitRate: 92,
      connectedBrands: ['gemini', 'notion', 'notebooklm'],
      unreadAlerts: 1,
    },
    {
      id: 'ws-api',
      name: 'Checkout Rate Limiter',
      favicon: 'wave',
      realm: 'personal',
      repoLabel: 'github.com/acme/edge-gateway',
      repoType: 'github',
      depth: 'forensic',
      kvHitRate: 97,
      connectedBrands: ['ollama', 'openai', 'cloudflare', 'github'],
      unreadAlerts: 0,
    },
    {
      id: 'ws-work',
      name: 'Enterprise Core API',
      favicon: 'shrine',
      realm: 'work',
      repoLabel: 'github.com/corp/core-services',
      repoType: 'github',
      depth: 'studio',
      kvHitRate: 96,
      connectedBrands: ['claude', 'github', 'slack'],
      unreadAlerts: 0,
    },
  ],
  turnsByWorkspace: {
    'ws-acme': [
      {
        id: 't-1',
        role: 'user',
        content:
          'Fix the checkout race condition when two users redeem the same promo code within 50ms, and cross-check our Q4 margin guardrails before touching orders.py.',
        timestamp: '09:41',
        attachment: { name: 'Q4 Revenue Review.pdf', topicName: 'Pricing & Guardrails' },
      },
      {
        id: 't-2',
        role: 'assistant',
        modelId: 'claude-opus-5-6',
        modelName: 'Claude Opus 5.6',
        brand: 'claude',
        timestamp: '09:41',
        latencyMs: 1380,
        costUsd: 0.014,
        handover: {
          fromName: 'Ollama · Qwen 14B',
          fromBrand: 'ollama',
          toName: 'Claude Opus 5.6',
          toBrand: 'claude',
          reason: '2 concurrency tests failed on row-lock retry',
          verifierCmd: 'pytest tests/test_checkout_locks.py -k promo_race',
          reverted: false,
        },
        content:
          'Added `SELECT ... FOR UPDATE SKIP LOCKED` inside `orders.py` around promo redemption and batched status writes into a single transaction. All 24 concurrent checkout tests now pass cleanly, and the Q4 Revenue Review margin floor (18.5% net) remains intact.',
      },
    ],
    'ws-pricing': [
      {
        id: 't-p1',
        role: 'user',
        content: 'Summarize the three pricing experiments from Q4 Revenue Review.pdf with exact page citations.',
        timestamp: '08:15',
        attachment: { name: 'Q4 Revenue Review.pdf', topicName: 'Pricing & Guardrails' },
      },
      {
        id: 't-p2',
        role: 'assistant',
        modelId: 'gemini-4-neon',
        modelName: 'Gemini 4 Neon',
        brand: 'gemini',
        timestamp: '08:15',
        latencyMs: 840,
        costUsd: 0.005,
        content:
          'Verified across 3 chunks in `Pricing & Guardrails`: (1) Annual seat bundles lifted net retention by 6.4% (p. 4), (2) Usage-based overage caps reduced churn tickets by 31% (p. 9), and (3) Free-tier API quota tightening had zero measurable drop in weekly active teams (p. 14).',
      },
    ],
    'ws-api': [
      {
        id: 't-a1',
        role: 'user',
        content: 'Benchmark token-bucket vs sliding-window latency on Cloudflare Workers edge state.',
        timestamp: 'Yesterday',
      },
      {
        id: 't-a2',
        role: 'assistant',
        modelId: 'gpt-6.3-astra',
        modelName: 'OpenAI GPT-6.3 Astra',
        brand: 'openai',
        timestamp: 'Yesterday',
        latencyMs: 1290,
        costUsd: 0.019,
        content:
          'Sliding-window counters held p99 overhead to 1.4ms inside Durable Objects while cutting burst false positives by 42% compared to fixed 60s buckets.',
      },
    ],
    'ws-work': [
      {
        id: 't-w1',
        role: 'user',
        content: 'Audit the service-to-service OAuth scope list before Friday release.',
        timestamp: '10:02',
      },
      {
        id: 't-w2',
        role: 'assistant',
        modelId: 'claude-opus-5-6',
        modelName: 'Claude Opus 5.6',
        brand: 'claude',
        timestamp: '10:02',
        latencyMs: 1020,
        costUsd: 0.009,
        content:
          'Work Realm sandbox active (zero cross-realm memory read). Two deprecated write scopes were flagged in `gateway.yaml` and narrowed to `read_only`.',
      },
    ],
  },
  swarmLanes: [
    {
      id: 'lane-1',
      role: 'Lock Verifier',
      modelName: 'Ollama 14B',
      brand: 'ollama',
      status: 'verified',
      progressPct: 100,
      currentNote: '24/24 pytest race cases green (0 deadlocks)',
      tokensUsed: 1840,
    },
    {
      id: 'lane-2',
      role: 'Margin Auditor',
      modelName: 'Gemini 4 Neon',
      brand: 'gemini',
      status: 'running',
      progressPct: 72,
      currentNote: 'Checking Q4 Revenue Review.pdf 18.5% floor against promo rules',
      tokensUsed: 2410,
    },
    {
      id: 'lane-3',
      role: 'Cross-Family Diff',
      modelName: 'GPT-6.3 Astra',
      brand: 'openai',
      status: 'running',
      progressPct: 58,
      currentNote: 'Independent review of orders.py transaction boundary (p183)',
      tokensUsed: 1290,
    },
  ],
  evalSuites: [
    {
      version: 'v1.2 (Active)',
      date: '2026-12-26',
      passRate: 96.4,
      localRatio: 74,
      monthlySavedUsd: 148,
      judgeModel: 'OpenAI GPT-6.3 Astra (Cross-Family)',
      judgeBrand: 'openai',
      shootoutWinner: 'Claude Opus 5.6 (+8.2% on concurrency locks, half cost of Astra)',
      shieldChecks: [
        {
          id: 'sc-1',
          title: 'Secret Leak Shield',
          plainSummary: 'Checked all 18 tool calls and responses. Zero API keys or .env tokens left your Mac.',
          status: 'pass',
          verifier: 'deterministic regex + Keychain boundary',
          durationMs: 4,
        },
        {
          id: 'sc-2',
          title: 'Citation Grounding Shield',
          plainSummary: 'Every claim referencing Q4 Revenue Review.pdf matched verbatim page text.',
          status: 'pass',
          verifier: 'icm.py exact span check',
          durationMs: 19,
        },
        {
          id: 'sc-3',
          title: 'Hallucinated Flag Caught & Fixed',
          plainSummary: 'Local model invented an unsupported SQLite pragma. Caught before run and escalated to Claude Opus 5.6.',
          status: 'caught',
          verifier: 'pytest + sqlite schema gate',
          durationMs: 142,
        },
        {
          id: 'sc-4',
          title: 'Prompt-Injection Hygiene Gate',
          plainSummary: 'Scanned 4 external web/MCP payloads. 1 hidden instruction strip neutralized.',
          status: 'pass',
          verifier: 'hygiene.py sanitizer',
          durationMs: 7,
        },
      ],
    },
    {
      version: 'v1.1',
      date: '2026-12-19',
      passRate: 91.2,
      localRatio: 68,
      monthlySavedUsd: 118,
      judgeModel: 'Gemini 4 Neon (Cross-Family)',
      judgeBrand: 'gemini',
      shootoutWinner: 'Claude Opus 5.6 (+5.1% on SQL migrations)',
      shieldChecks: [
        {
          id: 'sc-11',
          title: 'Secret Leak Shield',
          plainSummary: 'Zero secrets detected in outbound prompts.',
          status: 'pass',
          verifier: 'deterministic regex',
          durationMs: 4,
        },
        {
          id: 'sc-12',
          title: 'Citation Grounding Shield',
          plainSummary: '1 paraphrased number flagged for manual verification before export.',
          status: 'warn',
          verifier: 'icm.py span verifier',
          durationMs: 24,
        },
      ],
    },
    {
      version: 'v1.0 (Baseline)',
      date: '2026-12-11',
      passRate: 84.5,
      localRatio: 52,
      monthlySavedUsd: 74,
      judgeModel: 'Claude Sonnet 5.6',
      judgeBrand: 'claude',
      shootoutWinner: 'Baseline single-model run',
      shieldChecks: [
        {
          id: 'sc-21',
          title: 'Baseline Smoke Suite',
          plainSummary: 'Established initial routing thresholds before recursive memory promotion.',
          status: 'pass',
          verifier: 'smoke.py',
          durationMs: 31,
        },
      ],
    },
  ],
  connectors: [
    {
      id: 'c-claude-cli',
      section: 'models',
      name: 'Claude Code',
      subtitle: 'Opus 5.6 · Sonnet 5.6 · claude v2.1.358',
      brand: 'claude',
      capability: 'write_gated',
      scope: 'cli-sub',
    },
    {
      id: 'c-agy-cli',
      section: 'models',
      name: 'Antigravity',
      subtitle: 'Gemini 4 Neon · Carbon · Helium · agy acp',
      brand: 'antigravity',
      capability: 'write_gated',
      scope: 'cli-sub',
    },
    {
      id: 'c-codex-cli',
      section: 'models',
      name: 'OpenAI Codex',
      subtitle: 'GPT-6.3 Astra · codex v0.179.0',
      brand: 'openai',
      capability: 'read_only',
      scope: 'cli-sub',
    },
    {
      id: 'c-ollama',
      section: 'models',
      name: 'Ollama Local',
      subtitle: 'qwen2.5-coder:14b · Apple Silicon MLX ($0)',
      brand: 'ollama',
      capability: 'autonomous_verified',
      scope: 'local',
    },
    {
      id: 'c-aistudio',
      section: 'models',
      name: 'Google AI Studio',
      subtitle: 'Gemini API Key (Keychain) · Pay-as-you-go',
      brand: 'gemini',
      capability: 'read_only',
      scope: 'cloud',
    },
    {
      id: 'c-prime',
      section: 'models',
      name: 'Prime Intellect',
      subtitle: 'Intellect 4 MoE · $0.60/$2.40 per MTok',
      brand: 'prime',
      capability: 'disabled',
      scope: 'cloud',
    },

    { id: 'a-github', section: 'apps', name: 'GitHub', subtitle: 'PR diffs, branches, issues for acme/web-checkout', brand: 'github', capability: 'write_gated', scope: 'cloud' },
    { id: 'a-notion', section: 'apps', name: 'Notion', subtitle: 'Product specs and Q4 review databases', brand: 'notion', capability: 'read_only', scope: 'cloud' },
    { id: 'a-notebooklm', section: 'apps', name: 'NotebookLM', subtitle: 'Import curated research notebooks & citations', brand: 'notebooklm', capability: 'read_only', scope: 'cloud' },
    { id: 'a-linear', section: 'apps', name: 'Linear', subtitle: 'Track issues and sprint blockers', brand: 'linear', capability: 'write_gated', scope: 'cloud' },
    { id: 'a-slack', section: 'apps', name: 'Slack', subtitle: 'Quiet verified digests to #eng-releases', brand: 'slack', capability: 'disabled', scope: 'cloud' },
    { id: 'a-cf', section: 'apps', name: 'Cloudflare', subtitle: 'Workers KV & Durable Objects telemetry', brand: 'cloudflare', capability: 'read_only', scope: 'cloud' },

    { id: 's-rag', section: 'skills', name: 'Hybrid Topic RAG', subtitle: 'BM25 + local sqlite-vec semantic cluster retrieval', brand: 'ryle', capability: 'autonomous_verified', scope: 'local' },
    { id: 's-verif', section: 'skills', name: 'Deterministic Test Gate', subtitle: 'Run pytest / vitest before claiming fixes', brand: 'mcp', capability: 'autonomous_verified', scope: 'local' },
    { id: 's-pdf', section: 'skills', name: 'Auto-Ingest PDF & Docs', subtitle: 'Index chat attachments into chosen Topic Cluster', brand: 'notebooklm', capability: 'write_gated', scope: 'local' },

    { id: 'g-hygiene', section: 'guardrails', name: 'Prompt Injection Sanitizer', subtitle: 'PreContextHydrate · hygiene.py scans every MCP & web payload', brand: 'ryle', capability: 'autonomous_verified', scope: 'local', triggerEvent: 'PreContextHydrate' },
    { id: 'g-realm', section: 'guardrails', name: 'Realm Sandbox Isolation', subtitle: 'PreToolUse · OS Seatbelt blocks Personal <-> Work cross-reads', brand: 'ryle', capability: 'autonomous_verified', scope: 'local', triggerEvent: 'PreToolUse' },
    { id: 'g-write', section: 'guardrails', name: 'Destructive Write Gate', subtitle: 'PreToolUse · Requires click before git push, delete, or email send', brand: 'mcp', capability: 'write_gated', scope: 'local', triggerEvent: 'PreToolUse' },
  ],
  envSecrets: [
    { id: 'e-1', key: 'ANTHROPIC_API_KEY', maskedValue: 'sk-ant-api03-••••••••••49fA', storage: 'macOS Keychain', revealed: false },
    { id: 'e-2', key: 'GEMINI_API_KEY', maskedValue: 'AIzaSyD••••••••••••••82kQ', storage: 'macOS Keychain', revealed: false },
    { id: 'e-3', key: 'GITHUB_TOKEN', maskedValue: 'ghp_••••••••••••••••••9xLm', storage: 'macOS Keychain', revealed: false },
    { id: 'e-4', key: 'OLLAMA_HOST', maskedValue: 'http://127.0.0.1:11434', storage: 'macOS Keychain', revealed: false },
  ],
  marketPacks: [
    {
      id: 'mk-1',
      kind: 'plugins',
      title: 'First-Party CLI Subscription Pack',
      author: 'Ryle Verified',
      version: 'v1.3.0',
      summary: 'Connect your local claude, agy (Antigravity), and codex CLIs over stream-json/ACP so Ryle runs on your existing subscriptions.',
      details: 'Bridges Ryle directly to your authenticated first-party CLIs without scraping cookies or duplicating API charges. Supports structured JSON output and effort flags.',
      permissions: 'Local CLI subprocess only (OS Seatbelt isolated)',
      commands: ['claude -p --output-format json', 'agy acp', 'codex exec --json'],
      smokeEval: 'Verifies binary presence, JSON schema output, and zero leaked env tokens.',
      sha256Short: '9f4c...a812',
      hygieneStatus: 'verified',
      installed: true,
      heroImage: '/art/market-hero-collage.png',
      brand: 'claude',
    },
    {
      id: 'mk-cli-anything',
      kind: 'plugins',
      title: 'CLI-Anything · Agent-Native App Harness',
      author: 'HKUDS · Ryle Patch',
      version: 'v1.1.0',
      summary: 'Turn desktop apps (Blender, LibreOffice, GIMP, Audacity) into deterministic --json CLI modules you can combine inside Routines.',
      details: 'Integrates HKUDS/CLI-Anything and CLI-Hub into Ryle. Instead of brittle screen-clicking, agents build or install stateful CLI wrappers with mandatory --json output and undo/redo support.',
      permissions: 'Write-gated local subprocess (scoped per workspace)',
      commands: ['/cli-anything ./app-dir', 'cli-hub install blender', 'cli-anything-libreoffice --json'],
      smokeEval: 'Runs JSON contract validation + dry-run subcommand check before enabling in Routines.',
      sha256Short: '6b8e...21d4',
      hygieneStatus: 'verified',
      installed: false,
      brand: 'mcp',
    },
    {
      id: 'mk-2',
      kind: 'skills',
      title: 'ArXiv & NotebookLM Verbatim Corpus',
      author: 'Ryle Research',
      version: 'v1.4.1',
      summary: 'Pull scientific papers and NotebookLM sources into Topic Clusters with automatic verbatim quote verification.',
      details: 'Syncs uploaded PDFs, ArXiv preprints, and NotebookLM notebooks into local SQLite FTS5 + vector clusters. Every answer is checked word-for-word against source spans.',
      permissions: 'Read-only corpus & local SQLite index',
      commands: ['ryle quotes <file> --sources <dir>', 'ryle papers list'],
      smokeEval: 'Confirms 0 unverified quotes across 10 sample academic paragraphs.',
      sha256Short: '3e11...7b09',
      hygieneStatus: 'verified',
      installed: false,
      heroImage: '/art/market-astrolabe.png',
      brand: 'notebooklm',
    },
    {
      id: 'mk-3',
      kind: 'evals',
      title: 'Frontier Shootout (Opus 5.6 vs Neon vs Astra)',
      author: 'Ryle Labs',
      version: 'v2.1.0',
      summary: '32 deterministic race-condition and scientific benchmarks comparing local Qwen 14B against 2026 frontier models.',
      details: 'Benchmarks real coding locks, SQL migrations, and quantitative citation accuracy across Ollama 14B, Claude Opus 5.6, Gemini 4 Neon, and GPT-6.3 Astra with cross-family grading.',
      permissions: 'Sandbox test runner only (zero write access)',
      commands: ['ryle route simulate --domain local-agent', 'ryle doctor --run-tests'],
      smokeEval: 'Runs 3 fast baseline fixtures in under 2 seconds.',
      sha256Short: '7a20...c44e',
      hygieneStatus: 'verified',
      installed: false,
      brand: 'openai',
    },
    {
      id: 'mk-4',
      kind: 'plugins',
      title: 'Linear + GitHub Release Steward',
      author: 'Community Signed',
      version: 'v0.9.4',
      summary: 'Link PR checks, changelog drafts, and Linear ticket states under write-gated approval.',
      details: 'Keeps Linear issues, GitHub PR diffs, and release summaries synchronized while holding every external comment or merge behind explicit click confirmation.',
      permissions: 'Write-gated GitHub & Linear MCP scopes',
      commands: ['gh pr checks', 'linear issue sync --dry-run'],
      smokeEval: 'Validates dry-run diff preview and confirms write-gate blocks unapproved mutations.',
      sha256Short: 'd18b...02f1',
      hygieneStatus: 'verified',
      installed: false,
      brand: 'linear',
    },
  ],
  researchTopics: [
    { id: 'top-1', name: 'Pricing & Guardrails', docCount: 4, clusterColor: '#C83E4D', coords: 'x:0.42 y:0.78 z:-0.14' },
    { id: 'top-2', name: 'Agent Routing & Evals', docCount: 6, clusterColor: '#4D8BFF', coords: 'x:-0.61 y:0.25 z:0.52' },
    { id: 'top-3', name: 'KV Cache & Memory', docCount: 5, clusterColor: '#6A9A7B', coords: 'x:0.18 y:-0.49 z:0.66' },
  ],
  researchDocs: [
    {
      id: 'doc-1',
      title: 'Q4 Revenue Review.pdf',
      stratum: 'your-docs',
      topicId: 'top-1',
      yearOrDate: 'Dec 2026',
      verifiedQuote:
        'Promotional code redemptions must enforce a strict 18.5% net contribution floor and single-use atomic row locking at checkout.',
      citationRef: 'Page 7, Section 3.2 · Exact span verified',
      relevanceScore: 0.96,
    },
    {
      id: 'doc-2',
      title: 'Pricing Notebook (NotebookLM Sync)',
      stratum: 'notebooklm',
      topicId: 'top-1',
      yearOrDate: 'Synced 2h ago',
      verifiedQuote:
        'Annual seat tiers outperformed monthly usage surcharges by 6.4 points on 90-day cohort retention across mid-market teams.',
      citationRef: 'Notebook Source #4 · Verified',
      relevanceScore: 0.91,
    },
    {
      id: 'doc-3',
      title: 'Verification-Guided Model Cascades (p316)',
      stratum: 'papers',
      topicId: 'top-2',
      yearOrDate: '2026',
      verifiedQuote:
        'Escalating from local 14B coders to frontier models strictly on deterministic verifier failure preserves 98.4% pass@1 while cutting API spend by 68%.',
      citationRef: 'Section 4.1, Table 2 · icm.py verified',
      relevanceScore: 0.98,
    },
    {
      id: 'doc-4',
      title: 'Cross-Family LLM Judges & Self-Preference Bias (p183)',
      stratum: 'papers',
      topicId: 'top-2',
      yearOrDate: '2026',
      verifiedQuote:
        'Using a distinct model family as the rubric judge eliminates 9.7% self-preference inflation observed when identical families grade their own diffs.',
      citationRef: 'Section 3.4 · icm.py verified',
      relevanceScore: 0.94,
    },
    {
      id: 'doc-5',
      title: 'Prefix-Stable KV Cache Hydration in Long Sessions',
      stratum: 'papers',
      topicId: 'top-3',
      yearOrDate: '2026',
      verifiedQuote:
        'Deferring MEMORY.md mutations to session boundaries keeps system-prefix cache hit rates above 94% across 40-turn coding threads.',
      citationRef: 'Section 2.2 · icm.py verified',
      relevanceScore: 0.95,
    },
  ],
  memoryLessons: [
    {
      id: 'ml-1',
      zone: 'shadow-z1',
      title: 'Always lock promo rows with SKIP LOCKED before discount check',
      evidence: 'Derived from 2 failed concurrency runs in Acme Web App (verified green on retry)',
      sizeBytes: 184,
      status: 'pending',
    },
    {
      id: 'ml-2',
      zone: 'shadow-z1',
      title: 'Keep Q4 Revenue Review 18.5% margin floor pinned in Pricing topic',
      evidence: 'Auto-extracted from user PDF attachment + NotebookLM citation match',
      sizeBytes: 152,
      status: 'pending',
    },
    {
      id: 'ml-3',
      zone: 'hot-z0',
      title: 'Run pytest targeted test file before escalating to Claude Opus 5.6',
      evidence: 'Promoted in Epoch E6 · Saved $38 over 14 days',
      sizeBytes: 140,
      status: 'approved',
    },
    {
      id: 'ml-4',
      zone: 'hot-z0',
      title: 'Never mutate system prompt mid-thread (preserve 95% KV prefix hit)',
      evidence: 'Promoted in Epoch E5 · Verified across 62 turns',
      sizeBytes: 162,
      status: 'approved',
    },
  ],
  memoryEpochs: [
    {
      id: 'ep-7',
      label: 'E7 (Current)',
      date: 'Today 09:42',
      sizeKb: 5.4,
      summary: 'Pending promotion of checkout lock discipline + Q4 margin floor.',
      diffAdd: '+ rule: promo_redemption requires FOR UPDATE SKIP LOCKED + 18.5% net floor check',
      diffDel: '- note: check checkout tests manually before merge',
    },
    {
      id: 'ep-6',
      label: 'E6',
      date: 'Dec 24',
      sizeKb: 5.1,
      summary: 'Promoted deterministic pytest-first escalation ladder.',
      diffAdd: '+ escalation: escalate_on=verifier_fail_only (local_first=qwen2.5-coder:14b -> claude-opus-5-6)',
      diffDel: '- escalation: escalate_on=confidence_heuristic',
    },
    {
      id: 'ep-5',
      label: 'E5',
      date: 'Dec 20',
      sizeKb: 4.8,
      summary: 'Locked KV prefix immutability boundary.',
      diffAdd: '+ cache_policy: defer MEMORY.md writes to session_end (hit_floor=92%)',
      diffDel: '- cache_policy: flush memory every 3 turns',
    },
  ],
  routines: [
    {
      id: 'rt-1',
      title: 'Morning Research & ArXiv Digest',
      schedule: 'Weekdays · 08:00',
      host: 'Local M2 Pro',
      modelName: 'Ollama · Qwen 14B',
      brand: 'ollama',
      enabled: true,
      lastRunSummary: '2 new papers indexed into Agent Routing & Evals (0 noise alerts)',
    },
    {
      id: 'rt-2',
      title: 'Nightly Frontier Eval Regression',
      schedule: 'Daily · 02:30',
      host: 'Tailscale Node (Optional)',
      modelName: 'OpenAI GPT-6.3 Astra',
      brand: 'openai',
      enabled: false,
      lastRunSummary: 'Requires always-on remote node or awake Mac · Suite v1.2 ready',
    },
    {
      id: 'rt-3',
      title: 'Weekly Memory Compaction & Hygiene',
      schedule: 'Sundays · 19:00',
      host: 'Local M2 Pro',
      modelName: 'Gemini 4 Neon',
      brand: 'gemini',
      enabled: true,
      lastRunSummary: 'Compacted 1.2 KB stale lessons; kept MEMORY.md at 5.4 KB / 8 KB cap',
    },
  ],
};

export class MockRyleClient implements RyleTransport {
  readonly mode = 'mock' as const;
  private state: BootstrapPayload = structuredClone(INITIAL_DATA);

  async bootstrap(realm: RealmId): Promise<BootstrapPayload> {
    this.state.realm = realm;
    return structuredClone(this.state);
  }

  async sendChat(params: {
    workspaceId: string;
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
  }): Promise<ChatTurn> {
    const selected = MODEL_OPTIONS.find((m) => m.id === params.modelId) ?? MODEL_OPTIONS[1];
    const isAuto = params.modelMode === 'auto';
    const wantsQuant = isAuto && /quant|scientific|benchmark|math|statistical/i.test(params.prompt);
    const wantsFrontier =
      isAuto && /race|security|audit|architecture|refactor|lock/i.test(params.prompt);

    const activeBrand = wantsQuant
      ? 'openai'
      : wantsFrontier
        ? 'claude'
        : isAuto
          ? 'ollama'
          : selected.brand;
    const activeName = wantsQuant
      ? 'OpenAI GPT-6.3 Astra'
      : wantsFrontier
        ? 'Claude Opus 5.6'
        : isAuto
          ? 'Ollama · Qwen 2.5 Coder 14B'
          : selected.name;

    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    return {
      id: `t-${Date.now()}`,
      role: 'assistant',
      modelId: wantsQuant ? 'gpt-6.3-astra' : wantsFrontier ? 'claude-opus-5-6' : params.modelId,
      modelName: activeName,
      brand: activeBrand,
      timestamp: ts,
      latencyMs: activeBrand === 'ollama' ? 460 : 1190,
      costUsd: activeBrand === 'ollama' ? 0 : wantsQuant ? 0.022 : 0.013,
      handover:
        wantsFrontier || wantsQuant
          ? {
              fromName: 'Ollama · Qwen 14B',
              fromBrand: 'ollama',
              toName: activeName,
              toBrand: activeBrand,
              reason: wantsQuant
                ? 'Escalated to Tier 3 quantitative verifier rung'
                : 'Escalated after local verifier flagged high-risk diff scope',
              verifierCmd: 'ryle gate-diff --strict',
              reverted: false,
            }
          : undefined,
      content: params.attachment
        ? `Indexed \`${params.attachment.name}\` into Topic Cluster **${params.attachment.topicName}** and verified verbatim spans. Routed on ${activeName}${!isAuto ? ` (${params.effort} effort)` : ''} while keeping KV prefix cache warm at 95%.`
        : `Handled cleanly on ${activeName}${!isAuto ? ` (${params.effort} effort)` : ''}. Context prefix stayed intact (95% KV hit), zero unapproved writes triggered, and deterministic trace receipt appended to the hash chain.`,
    };
  }

  async undoHandover(_turnId: string): Promise<void> {
    return;
  }

  async steerSwarm(
    _laneId: string,
    _action: 'steer' | 'pause' | 'resume' | 'swap_model',
    _payload: string
  ): Promise<void> {
    return;
  }

  async runEvalSuite(_workspaceId: string, suiteVersion: string): Promise<EvalSuiteVersion> {
    const found = this.state.evalSuites.find((s) => s.version === suiteVersion) ?? this.state.evalSuites[0];
    return {
      ...structuredClone(found),
      passRate: Math.min(99.2, Number((found.passRate + 0.4).toFixed(1))),
    };
  }

  async setConnectorCapability(connectorId: string, capability: CapabilityLevel): Promise<void> {
    const item = this.state.connectors.find((c) => c.id === connectorId);
    if (item) item.capability = capability;
  }

  async installMarketPack(packId: string): Promise<{ sha256Verified: boolean; hygienePassed: boolean }> {
    const pack = this.state.marketPacks.find((p) => p.id === packId);
    if (pack) pack.installed = true;
    return { sha256Verified: true, hygienePassed: true };
  }

  async queryResearchTopic(
    topicId: string,
    query: string,
    _mode: 'hybrid' | 'intent' | 'keyword'
  ): Promise<ResearchDoc[]> {
    const q = query.trim().toLowerCase();
    return this.state.researchDocs.filter(
      (d) =>
        (topicId === 'all' || d.topicId === topicId) &&
        (!q || d.title.toLowerCase().includes(q) || d.verifiedQuote.toLowerCase().includes(q))
    );
  }

  async promoteOrRollbackMemory(_action: 'approve' | 'reject' | 'rollback', _targetId: string): Promise<void> {
    return;
  }

  async toggleRoutine(routineId: string, enabled: boolean): Promise<void> {
    const rt = this.state.routines.find((r) => r.id === routineId);
    if (rt) rt.enabled = enabled;
  }
}

export const ryleClient: RyleTransport = new MockRyleClient();
