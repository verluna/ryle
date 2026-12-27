import type { BrandId } from '../components/icons/BrandLogos';

export type PackId =
  | 'oxblood-nocturne'
  | 'phosphor-99'
  | 'kuro-titanium'
  | 'cobalt-void'
  | 'aubergine-studio'
  | 'sumi-bone';

export type DepthMode = 'simple' | 'studio' | 'forensic';
export type RealmId = 'personal' | 'work';
export type EffortLevel = 'low' | 'med' | 'high';
export type CapabilityLevel = 'disabled' | 'read_only' | 'write_gated' | 'autonomous_verified';

export type NavTab =
  | 'proof'
  | 'workspaces'
  | 'agents'
  | 'evals'
  | 'connections'
  | 'market'
  | 'research'
  | 'memory'
  | 'routines'
  | 'appearance';

export interface PackMeta {
  id: PackId;
  name: string;
  posture: string;
  mode: 'dark' | 'light';
  canvas: string;
  surface: string;
  accent: string;
  ink: string;
  displayFont: string;
  bodyFont: string;
  monoFont: string;
  radiusLabel: string;
}

export interface Workspace {
  id: string;
  name: string;
  favicon?: string;
  realm: RealmId;
  repoLabel: string;
  repoType: 'github' | 'local';
  depth: DepthMode;
  kvHitRate: number;
  connectedBrands: BrandId[];
  unreadAlerts: number;
}

export interface ChatTurn {
  logSummary?: string;
  source?: 'daemon' | 'demo' | 'unavailable';
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  attachment?: { name: string; topicName: string };
  modelId?: string;
  modelName?: string;
  brand?: BrandId;
  latencyMs?: number;
  costUsd?: number;
  handover?: {
    fromName: string;
    fromBrand: BrandId;
    toName: string;
    toBrand: BrandId;
    reason: string;
    verifierCmd: string;
    reverted: boolean;
  };
}

export interface SwarmLane {
  id: string;
  role: string;
  modelName: string;
  brand: BrandId;
  status: 'running' | 'paused' | 'verified';
  progressPct: number;
  currentNote: string;
  tokensUsed: number;
}

export interface ShieldCheck {
  id: string;
  title: string;
  plainSummary: string;
  status: 'pass' | 'caught' | 'warn';
  verifier: string;
  durationMs: number;
}

export interface EvalSuiteVersion {
  version: string;
  date: string;
  source?: 'daemon' | 'demo' | 'unavailable';
  casesSource?: string;
  passRate: number;
  localRatio: number;
  monthlySavedUsd?: number;
  baselinePassRate?: number;
  candidatePassRate?: number;
  passRateDelta?: number;
  bootstrap95?: { baseline: [number, number]; candidate: [number, number]; delta: [number, number] };
  baselineCostUsd?: string;
  candidateCostUsd?: string;
  costDeltaUsd?: string;
  escalationRate?: number;
  recommendDropTier1?: boolean;
  judgeModel: string;
  judgeBrand: BrandId;
  shootoutWinner: string;
  shieldChecks: ShieldCheck[];
}

export interface ProofFinding {
  runner: string | null;
  testsRan: number | null;
  zeroRun: boolean;
  source?: 'daemon' | 'vite';
}

export interface ResearchQueryResult {
  status: 'ok' | 'unconfigured' | 'unavailable' | 'demo';
  source: 'daemon' | 'demo';
  reason?: string;
  modeUsed?: string;
  embeddingsConfigured?: boolean;
  realm?: RealmId;
  hits: ResearchDoc[];
}

export interface ConnectorItem {
  id: string;
  section: 'models' | 'apps' | 'skills' | 'guardrails';
  name: string;
  subtitle: string;
  brand: BrandId;
  capability: CapabilityLevel;
  scope: 'local' | 'cloud' | 'cli-sub';
  endpoint?: string;
  triggerEvent?: string;
}

export interface EnvSecret {
  id: string;
  key: string;
  maskedValue: string;
  storage: 'macOS Keychain';
  revealed: boolean;
}

export interface MarketPack {
  id: string;
  kind: 'skills' | 'plugins' | 'evals';
  title: string;
  author: string;
  version: string;
  summary: string;
  details?: string;
  permissions?: string;
  commands?: string[];
  smokeEval?: string;
  sha256Short: string;
  hygieneStatus: 'verified' | 'scanning';
  installed: boolean;
  heroImage?: string;
  brand: BrandId;
}

export interface ResearchTopic {
  id: string;
  name: string;
  docCount: number;
  clusterColor: string;
  coords: string;
}

export interface ResearchDoc {
  id: string;
  title: string;
  stratum: 'your-docs' | 'notebooklm' | 'papers';
  topicId: string;
  yearOrDate: string;
  verifiedQuote: string;
  citationRef: string;
  relevanceScore: number;
  compiledRule?: string;
}

export interface MemoryLesson {
  id: string;
  zone: 'shadow-z1' | 'hot-z0';
  title: string;
  evidence: string;
  sizeBytes: number;
  status: 'pending' | 'approved' | 'rejected';
}

export interface MemoryEpoch {
  id: string;
  label: string;
  date: string;
  sizeKb: number;
  summary: string;
  diffAdd: string;
  diffDel: string;
}

export interface RoutineItem {
  id: string;
  title: string;
  schedule: string;
  host: 'Local M2 Pro' | 'Tailscale Node (Optional)';
  modelName: string;
  brand: BrandId;
  enabled: boolean;
  lastRunSummary: string;
}

export interface BootstrapPayload {
  realm: RealmId;
  ollamaDetected: boolean;
  ollamaModels: string[];
  traceChainVerified: boolean;
  traceEntries: number;
  workspaces: Workspace[];
  turnsByWorkspace: Record<string, ChatTurn[]>;
  swarmLanes: SwarmLane[];
  evalSuites: EvalSuiteVersion[];
  connectors: ConnectorItem[];
  envSecrets: EnvSecret[];
  marketPacks: MarketPack[];
  researchTopics: ResearchTopic[];
  researchDocs: ResearchDoc[];
  memoryLessons: MemoryLesson[];
  memoryEpochs: MemoryEpoch[];
  routines: RoutineItem[];
}

export interface RyleTransport {
  readonly mode: 'mock' | 'local-uds' | 'remote-tailscale';
  bootstrap(realm: RealmId): Promise<BootstrapPayload>;
  sendChat(params: {
    workspaceId: string;
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
  }): Promise<ChatTurn>;
  undoHandover(turnId: string): Promise<void>;
  steerSwarm(laneId: string, action: 'steer' | 'pause' | 'resume' | 'swap_model', payload: string): Promise<void>;
  runEvalSuite(workspaceId: string, suiteVersion: string): Promise<EvalSuiteVersion>;
  setConnectorCapability(connectorId: string, capability: CapabilityLevel): Promise<void>;
  installMarketPack(packId: string): Promise<{ sha256Verified: boolean; hygienePassed: boolean }>;
  queryResearchTopic(topicId: string, query: string, mode: 'hybrid' | 'intent' | 'keyword'): Promise<ResearchDoc[]>;
  promoteOrRollbackMemory(action: 'approve' | 'reject' | 'rollback', targetId: string): Promise<void>;
  toggleRoutine(routineId: string, enabled: boolean): Promise<void>;
}
