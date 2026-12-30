import type { BrandId } from '../components/icons/BrandLogos';

export type PackId =
  | 'quarn-obsidian'
  | 'vexto-slate'
  | 'alabaster-bloom'
  | 'studio-glass'
  | 'oxblood-nocturne'
  | 'phosphor-99'
  | 'kuro-titanium'
  | 'cobalt-void'
  | 'sumi-bone';

export type DepthMode = 'simple' | 'studio' | 'forensic';
export type RealmId = 'personal' | 'work';
export type EffortLevel = 'low' | 'med' | 'high';
export type CapabilityLevel = 'disabled' | 'read_only' | 'write_gated' | 'autonomous_verified';

export type NavTab =
  | 'workspaces'
  | 'terminal'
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

export function formatTurnCost(costUsd?: number | null): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd)) {
    return 'Cost unavailable';
  }
  if (costUsd === 0) {
    return '$0.00';
  }
  return costUsd < 0.01 ? `$${costUsd.toFixed(4)}` : `$${costUsd.toFixed(3)}`;
}

export function summarizeTurnCosts(
  turns: ReadonlyArray<Pick<ChatTurn, 'role' | 'costUsd'>>
): { totalUsd: number; hasUnknown: boolean; label: string } {
  let totalUsd = 0;
  let hasUnknown = false;
  for (const t of turns) {
    if (t.role !== 'assistant') continue;
    if (typeof t.costUsd === 'number' && Number.isFinite(t.costUsd)) {
      totalUsd += t.costUsd;
    } else {
      hasUnknown = true;
    }
  }
  const formatted = `$${totalUsd.toFixed(3)}`;
  const label = hasUnknown
    ? totalUsd > 0
      ? `${formatted}+ (incomplete)`
      : 'Cost incomplete'
    : formatted;
  return { totalUsd, hasUnknown, label };
}

export function isPassingTurnStatus(status?: ChatTurn['executionStatus']): boolean {
  return status === 'completed' || status === 'responded';
}

export function inferModelBrand(
  modelId?: string,
  modelName?: string,
  explicitBrand?: BrandId
): BrandId {
  const combined = `${modelId || ''} ${modelName || ''}`.trim().toLowerCase();
  if (combined) {
    if (combined.includes('claude') || combined.includes('anthropic')) return 'claude';
    if (combined.includes('gemini') || combined.includes('gemma') || combined.includes('google') || combined.includes('agy')) return 'gemini';
    if (combined.includes('gpt') || combined.includes('codex') || combined.includes('openai') || combined.includes('astra')) return 'openai';
    if (combined.includes('deepseek')) return 'deepseek';
    if (combined.includes('mistral')) return 'mistral';
    if (combined.includes('intellect') || combined.includes('prime')) return 'prime';
    if (combined.includes('ollama') || combined.includes('qwen') || combined.includes('llama') || combined.includes('local')) return 'ollama';
    if (combined === 'auto' || combined.startsWith('auto ')) return 'ryle';
  }
  return explicitBrand || 'ryle';
}

export interface ChatCitationRef {
  topicId: string;
  docId: string;
  docRevision: string;
  startChar: number;
  endChar: number;
}

export interface StagedCitation extends ChatCitationRef {
  title: string;
  page: number;
  quote: string;
  verified: boolean;
  partial?: boolean;
  ocrEngine?: string | null;
}

export interface IncludedCitation {
  docId: string;
  topicId: string;
  title: string;
  docRevision: string;
  page: number;
  startChar: number;
  endChar: number;
  verified: boolean;
  current?: boolean;
  source?: 'staged' | 'harness';
}

export interface RejectedCitation {
  index: number;
  reason: 'invalid' | 'not_found' | 'snapshot_changed' | 'blocked_by_hygiene' | 'over_budget' | 'model_has_tools';
}

export interface ChatResearchInfo {
  status: 'off' | 'used' | 'no_relevant_match' | 'withheld_from_cloud' | 'unavailable';
  topicsSearched: string[];
  skippedTopics: Array<{ topicId: string; reason: 'topic_missing' | 'unreadable' }>;
}

export interface ProposedAction {
  id: string;
  kind: 'file_edit' | 'mcp_call';
  status: 'pending' | 'approved' | 'rejected' | 'blocked' | 'failed';
  summary: string;
  workspacePath?: string;
  relPath?: string;
  isNewFile?: boolean;
  find?: string | null;
  replace?: string | null;
  newContent?: string | null;
  baseSha256?: string;
  afterSha256?: string;
  diffPreview?: string;
  linesAdded?: number;
  linesRemoved?: number;
  serverName?: string;
  toolName?: string;
  arguments?: Record<string, unknown>;
  blockReason?: string;
  resultNote?: string;
  resultOutput?: string;
  latencyMs?: number;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  attachment?: { name: string; topicName: string };
  includedCitations?: IncludedCitation[];
  rejectedCitations?: RejectedCitation[];
  research?: ChatResearchInfo;
  proposedActions?: ProposedAction[];
  modelId?: string;
  modelName?: string;
  brand?: BrandId;
  latencyMs?: number;
  costUsd?: number | null;
  requestId?: string;
  executionStatus?: 'completed' | 'responded' | 'failed' | 'blocked' | 'simulated' | 'interrupted' | 'pending';
  dispatched?: boolean;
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
  provenance?: 'recorded-fixture' | 'workspace-replay' | 'caller-replay';
  casesSource?: string;
  passRate: number;
  localRatio: number;
  monthlySavedUsd?: number;
  baselinePassRate?: number;
  candidatePassRate?: number;
  passRateDelta?: number;
  bootstrap95?: { baseline: [number, number]; candidate: [number, number]; delta: [number, number] };
  bootstrapMethod?: string;
  discordantPairs?: { improved: number; regressed: number };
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

export interface ResearchTopicItem {
  topicId: string;
  name: string;
  createdAt: number | null;
  docCount: number;
  chunkCount: number;
  unembeddedChunks: number;
  pinnedEmbeddingModel: string | null;
  embeddingState: 'ready' | 'keyword_only' | 'incomplete' | 'mismatch';
}

export interface ResearchDocumentItem {
  topicId: string;
  docId: string;
  title: string;
  stratum: 'your-docs' | 'notebooklm' | 'papers';
  docRevision: string;
  chunkCount: number;
  pageCount: number | null;
  ocrEngine: string | null;
  partial: boolean;
  abstractOnly: boolean;
  indexedAt: number | null;
  preview: string;
  current?: boolean;
}

export interface ResearchDocumentDetail {
  ok: boolean;
  document: ResearchDocumentItem;
  verified: boolean;
  totalChars: number;
  offset: number;
  text: string;
  nextOffset: number | null;
  span: { before: string; quote: string; after: string; page: number } | null;
}

export interface ResearchQueryTopicStatus {
  topicId: string;
  modeUsed: 'hybrid' | 'intent' | 'keyword' | 'skipped';
  embeddingState: string;
}

export interface ResearchQueryResult {
  status: 'ok' | 'empty' | 'unconfigured' | 'unavailable' | 'demo' | 'embedding_mismatch';
  source: 'daemon' | 'demo';
  reason?: string;
  modeUsed?: string;
  topics?: ResearchQueryTopicStatus[];
  embeddingsConfigured?: boolean;
  embeddingModel?: string | null;
  pinnedEmbeddingModel?: string | null;
  embeddingMismatch?: boolean;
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

export type MarketPackKind = 'harnesses' | 'skills' | 'plugins' | 'evals';

export interface HarnessPreview {
  kind: 'harnesses';
  name: string;
  primaryId: string;
  backupId: string;
  executionMode: 'cli-sub' | 'local';
  triggers: string[];
  allowCloudFallback: false;
  answersWith: string;
}

export interface SkillPreview {
  kind: 'skills';
  markdown: string;
}

export interface McpPreview {
  kind: 'plugins';
  serverName: string;
  transport: 'http';
  endpoint: string;
  setup: string[];
}

export interface EvalPreview {
  kind: 'evals';
  cases: Array<{
    prompt: string;
    verifierType: 'contains' | 'not_contains' | 'regex' | 'json_keys';
    verifierValue: string | string[];
  }>;
}

export interface PackInstall {
  installedAt: string;
  enabled: boolean | null;
  modified: string[];
}

export interface MarketStorePack {
  id: string;
  revision: number;
  kind: MarketPackKind;
  title: string;
  summary: string;
  author: string;
  license: string;
  repoUrl: string | null;
  brand: BrandId;
  notes: string[];
  installs: string;
  preview: HarnessPreview | SkillPreview | McpPreview | EvalPreview;
  install: PackInstall | null;
}

export interface MarketCatalogResult {
  ok: boolean;
  realm: RealmId;
  workspaceId: string;
  packs: MarketStorePack[];
  error?: string;
  code?: 'offline' | 'workspace_not_saved' | 'error';
}

export type MarketInstallResult =
  | {
      ok: true;
      packId: string;
      changed: boolean;
      install: PackInstall;
      openIn: 'harnesses' | 'connections' | 'evals' | 'market';
    }
  | {
      ok: false;
      packId: string;
      status: 'name_taken' | 'limit_reached' | 'offline' | 'error';
      note: string;
    };

export type MarketUninstallResult =
  | {
      ok: true;
      packId: string;
      removed: boolean;
      deletedCount: number;
      kept: string[];
    }
  | {
      ok: false;
      packId: string;
      status: 'modified' | 'offline' | 'error';
      modified?: string[];
      confirmToken?: string;
      note: string;
    };

export type SkillProblem =
  | 'missing'
  | 'unreadable'
  | 'too_long'
  | 'blocked_by_hygiene'
  | 'modified_needs_reapproval';

export interface SkillItemInfo {
  skillId: string;
  enabled: boolean;
  status: 'ready' | SkillProblem;
  markdown: string | null;
  contentSha256: string | null;
}

export interface SkillsListResult {
  ok: boolean;
  realm: RealmId;
  workspaceId: string;
  folder: string;
  maxEnabled: number;
  maxChars: number;
  skills: SkillItemInfo[];
  error?: string;
}

export interface SetSkillResult {
  ok: boolean;
  skillId: string;
  enabled: boolean;
  status: 'ok' | SkillProblem | 'limit_reached' | 'offline' | 'error';
  note: string;
}

export interface LocalToolFile {
  name: string;
  found: boolean;
  path: string | null;
}

export interface LocalToolInfo {
  id: 'poppler' | 'agent-browser' | 'local-voice' | 'docling' | 'blood';
  title: string;
  usedIn: 'chat' | 'research';
  summary: string;
  found: boolean;
  missing: string | null;
  files: LocalToolFile[];
  install: string[];
  note: string | null;
  license: string;
  repoUrl: string;
}

export interface LocalToolsResult {
  ok: boolean;
  tools: LocalToolInfo[];
  checkedAt: number | null;
  error?: string;
}

export interface MarketPack {
  id: string;
  kind: 'skills' | 'plugins' | 'evals';
  title: string;
  author: string;
  license?: string;
  repoUrl?: string;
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
  docId?: string;
  title: string;
  stratum: 'your-docs' | 'notebooklm' | 'papers';
  topicId: string;
  yearOrDate: string;
  verifiedQuote: string;
  citationRef: string;
  relevanceScore: number;
  rank?: number;
  matchedBy?: Array<'keyword' | 'meaning'>;
  verified?: boolean;
  docRevision?: string;
  page?: number;
  startChar?: number;
  endChar?: number;
  partial?: boolean;
  abstractOnly?: boolean;
  ocrEngine?: string | null;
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
  kind?: 'memory' | 'eval' | 'research' | 'cli';
  title: string;
  schedule: string;
  host: 'Local M2 Pro' | 'Tailscale Node (Optional)';
  modelName: string;
  brand: BrandId;
  enabled: boolean;
  lastRunSummary: string;
}

export type SafetyPosture = 'disabled' | 'read_only' | 'ask_before_write' | 'full';

export interface RepoGroup {
  id: string;
  name: string;
  workspaceIds: string[];
}

export interface HarnessBoundTool {
  serverName: string;
  toolName: string;
}

export interface HarnessCircuitBreaker {
  maxRetries: 0 | 1 | 2;
  fallbackOnTimeout: boolean;
  strictCrossFamily: boolean;
  allowCloudFallback: boolean;
}

export interface SavedHarnessConfig {
  id: string;
  primaryId: string;
  backupId: string;
  executionMode: 'cli-sub' | 'api-key' | 'local';
  name?: string;
  category?: 'Build' | 'Research' | 'Speed' | 'Trust' | 'Write';
  summary?: string;
  baseId?: string;
  enabled?: boolean;
  triggers?: string[];
  intentLabel?: string;
  arbiterId?: string | null;
  workspaceScope?: 'all' | string;
  workspaceScopes?: string[];
  boundTools?: HarnessBoundTool[];
  qualityCheckPreset?: string;
  circuitBreaker?: HarnessCircuitBreaker;
  researchTopics?: Array<{ workspaceId: string; topicId: string }>;
  researchCloudAllowed?: boolean;
}

export type ClassifierStatusCode =
  | 'ready'
  | 'uncalibrated'
  | 'insufficient_data'
  | 'unavailable'
  | 'blocked'
  | 'failed';

export type ClassifierEngine = 'off' | 'embed-prototype' | 'qwen-single-token' | 'sidecar' | 'jev-cloud';
export type ClassifierMode = 'shadow' | 'active';
export type ClassifierFallbackReason =
  | 'engine_off'
  | 'forced_local'
  | 'user_selected'
  | 'busy'
  | 'timeout'
  | 'engine_unavailable'
  | 'digest_mismatch'
  | 'seal_invalid'
  | 'uncalibrated'
  | 'low_confidence'
  | 'low_margin'
  | 'tie';

export type ModelReadiness =
  | 'ready'
  | 'not_installed'
  | 'needs_sign_in'
  | 'live_cli_disabled'
  | 'blocked_by_spend_cap'
  | 'offline'
  | 'unknown';

export interface LiveRefinementEntry {
  id: string;
  kind: 'prompt' | 'memory' | 'skill' | 'subagent' | 'workflow';
  scope: 'local' | 'global';
  status: 'proposed' | 'promoted' | 'verification_failed' | 'rolled_back';
  title: string;
  rationale: string;
  expectedOutcome: string;
  content: string;
  verifierCmd: string;
  createdAt: string;
  verifiedAt?: string | null;
  promotedAt?: string | null;
  rolledBackAt?: string | null;
  lastVerifierExit?: number;
  lastVerifierTail?: string;
}

export interface LiveMemoryFact {
  id: string;
  category: 'preference' | 'workspace-rule' | 'domain-fact';
  statement: string;
  provenance: string;
  lastUsed: string;
  usesCount: number;
  sizeBytes: number;
  state: 'active' | 'superseded';
  supersededNote?: string | null;
}

export interface LiveMemorySnapshot {
  source: 'daemon' | 'demo';
  realm: RealmId;
  refinements: LiveRefinementEntry[];
  facts: LiveMemoryFact[];
  memoryMdBytes: number;
  memoryMdCapBytes: number;
  memoryMdPreview: string;
}

export interface QuietInboxEntry {
  id: string;
  routineId: string;
  title: string;
  timestamp: string;
  summary: string;
  badge: string;
}

export interface PersistedChatThread {
  id: string;
  workspaceId: string;
  title: string;
  time: string;
  turns: ChatTurn[];
}

export interface TraceWaterfallEntry {
  ts: string;
  event: string;
  tool: string;
  decision: string;
  model: string;
  dispatch: string;
  hash: string;
}

export interface RealmSettings {
  executeLiveCli: boolean;
  dailySpendCapUsd: number;
  escalationStopRulePct: number;
  swarmMaxConcurrency: number;
  swarmWritePosture: 'ask_every_edit' | 'write_gated' | 'autonomous_verified';
  swarmCrossFamilyReview: boolean;
  swarmAutoPauseOnFailure: boolean;
  hygieneMode: 'strict' | 'warn';
  mcpDefaultCapability: 'disabled' | 'read_only';
  shadowRequireWorkspaceReplay: boolean;
  autoIngestAttachments: boolean;
  ocrPreference: 'auto' | 'ollama' | 'apple-vision';
  voiceEngine: 'macos-dictation' | 'parakeet-mlx' | 'whisper-cpp';
  classifierEngine?: ClassifierEngine;
  classifierMode?: ClassifierMode;
  classifierMinConfidence?: number;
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
  savedHarnesses?: SavedHarnessConfig[];
  activeHarnessesRevision?: number;
  repoGroups?: RepoGroup[];
  quietInbox?: QuietInboxEntry[];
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
  steerSwarm(laneId: string, action: 'steer' | 'pause' | 'resume' | 'swap_model', payload: string): Promise<{ ok: boolean; supported?: boolean; reason?: string } | void>;
  runEvalSuite(workspaceId: string, suiteVersion: string): Promise<EvalSuiteVersion>;
  setConnectorCapability(connectorId: string, capability: CapabilityLevel): Promise<void>;
  installMarketPack(packId: string): Promise<{ sha256Verified: boolean; hygienePassed: boolean }>;
  queryResearchTopic(topicId: string, query: string, mode: 'hybrid' | 'intent' | 'keyword'): Promise<ResearchDoc[]>;
  promoteOrRollbackMemory(action: 'approve' | 'reject' | 'rollback', targetId: string): Promise<{ ok: boolean; supported?: boolean; reason?: string } | void>;
  toggleRoutine(routineId: string, enabled: boolean): Promise<void>;
}

const COMPOSER_MODEL_KEY = 'ryle.composerModel.v1';
const COMPOSER_EFFORT_KEY = 'ryle.composerEffort.v1';
const VALID_EFFORTS = new Set<EffortLevel>(['low', 'med', 'high']);

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function readJsonMap(storage: StorageLike | null | undefined, key: string): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadStickyComposerPrefs(
  storage: StorageLike | null | undefined,
  realm: RealmId,
  workspaceId: string,
  validModelIds: ReadonlySet<string>
): { modelId: string; effort: EffortLevel } {
  const models = readJsonMap(storage, COMPOSER_MODEL_KEY);
  const efforts = readJsonMap(storage, COMPOSER_EFFORT_KEY);
  const scopeKey = `${realm}:${workspaceId}`;
  const realmFallback = `${realm}:*`;
  const rawModel = models[scopeKey] ?? models[realmFallback] ?? 'auto';
  const modelId = validModelIds.has(rawModel) ? rawModel : 'auto';
  const rawEffort = (efforts[scopeKey] ?? efforts[realmFallback] ?? 'med') as EffortLevel;
  const effort: EffortLevel = VALID_EFFORTS.has(rawEffort) ? rawEffort : 'med';
  return { modelId, effort };
}

export function saveStickyComposerPrefs(
  storage: StorageLike | null | undefined,
  realm: RealmId,
  workspaceId: string,
  patch: { modelId?: string; effort?: EffortLevel }
): void {
  if (!storage) return;
  const scopeKey = `${realm}:${workspaceId}`;
  const realmFallback = `${realm}:*`;
  try {
    if (typeof patch.modelId === 'string' && patch.modelId.trim()) {
      const models = readJsonMap(storage, COMPOSER_MODEL_KEY);
      models[scopeKey] = patch.modelId;
      models[realmFallback] = patch.modelId;
      storage.setItem(COMPOSER_MODEL_KEY, JSON.stringify(models));
    }
    if (patch.effort && VALID_EFFORTS.has(patch.effort)) {
      const efforts = readJsonMap(storage, COMPOSER_EFFORT_KEY);
      efforts[scopeKey] = patch.effort;
      efforts[realmFallback] = patch.effort;
      storage.setItem(COMPOSER_EFFORT_KEY, JSON.stringify(efforts));
    }
  } catch {
    // ignore storage quota/privacy errors
  }
}
