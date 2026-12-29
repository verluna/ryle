import { MockRyleClient } from './mockClient.ts';
import type {
  BootstrapPayload,
  CapabilityLevel,
  ChatCitationRef,
  ChatTurn,
  ClassifierEngine,
  ClassifierFallbackReason,
  ClassifierMode,
  ClassifierStatusCode,
  ConnectorItem,
  EffortLevel,
  EvalSuiteVersion,
  LiveMemoryFact,
  LiveMemorySnapshot,
  LiveRefinementEntry,
  LocalToolsResult,
  MarketCatalogResult,
  MarketInstallResult,
  MarketUninstallResult,
  ModelReadiness,
  PersistedChatThread,
  QuietInboxEntry,
  RealmId,
  RealmSettings,
  RepoGroup,
  ResearchDoc,
  ResearchDocumentDetail,
  ResearchDocumentItem,
  ResearchQueryResult,
  ResearchQueryTopicStatus,
  ResearchTopicItem,
  RoutineItem,
  RyleTransport,
  SafetyPosture,
  SavedHarnessConfig,
  SetSkillResult,
  ShieldCheck,
  SkillsListResult,
  StagedCitation,
  TraceWaterfallEntry,
  Workspace,
} from './types.ts';

export const DAEMON_URL = 'http://127.0.0.1:17420';

export interface WorkspaceFileEntry {
  path: string;
  ext: string;
  size: number;
}

export interface CliProbeInfo {
  installed: boolean;
  path: string;
  version: string;
  authStatus?: 'signed_in' | 'signed_out' | 'unknown' | 'not_required';
  authDetail?: string;
  running?: boolean;
  models?: string[];
}

export interface CliTestResult {
  ok: boolean;
  status: 'verified' | 'simulated' | 'failed' | 'blocked_local_only' | 'blocked_live_cli_off' | 'not_installed' | 'offline';
  runtime: 'ollama' | 'claude' | 'agy' | 'codex';
  modelId: string;
  latencyMs: number;
  replyPreview: string;
  exactMatch: boolean;
  inputTokens: number;
  outputTokens: number;
  error: string | null;
  checkedAt: number;
}

export interface McpGrantToolInfo {
  toolName: string;
  safetyPosture: SafetyPosture;
}

export interface BuiltInCapabilityInfo {
  id: 'fs.applyEdit' | 'browser.action' | 'research.queryTopic' | 'voice.transcribe';
  label: string;
  startedBy: 'chat_proposal' | 'user_action';
  available: boolean;
  reason: 'agent_browser_not_installed' | 'no_documents_indexed' | 'no_local_speech_engine' | null;
  perHarness: false;
}

export interface McpGrantUseInfo {
  harnessId: string;
  name: string | null;
  enabled: boolean;
  inherits: boolean;
  toolNames: string[];
}

export interface McpGrantInfo {
  name: string;
  transport: 'stdio' | 'http';
  endpoint: string;
  workspaceId: string;
  capability: CapabilityLevel;
  discoveryApproved?: boolean;
  allowedTools: string[];
  tokenSecretKey?: string;
  trust?: string;
  revision?: number;
  safetyPosture?: SafetyPosture;
  tools?: McpGrantToolInfo[];
  tokenStatus?: 'not_needed' | 'stored' | 'missing' | 'unknown';
  usedBy?: McpGrantUseInfo[];
}

export interface SecretUseRef {
  kind: 'mcp' | 'langfuse';
  name: string;
}

export interface SecretEntryInfo {
  key: string;
  status: 'stored' | 'missing' | 'locked' | 'unavailable';
  updatedAt: string | null;
  usedBy: SecretUseRef[];
}

export interface PairedEvalCase {
  id: string;
  input: { prompt: string };
  verifierSpec: {
    type: 'contains' | 'not_contains' | 'regex' | 'json_keys';
    value: string | string[];
  };
}

export interface EvalJudgeReport {
  ok: boolean;
  workspaceId?: string;
  status?: string;
  note?: string;
  judgeModel?: string;
  judgeFamily?: string;
  rubricId?: string;
  scoredCount?: number;
  blockedSameFamilyCount?: number;
  passRate?: number | null;
  cohensKappa?: { n: number; agreement: number | null; kappa: number | null; note: string };
  items?: Array<{
    traceId: string;
    traceName: string;
    authorModel: string;
    authorFamily: string;
    status: string;
    passed: boolean | null;
    score: number | null;
    reason: string;
  }>;
}

export interface ChatReplayReport {
  ok: boolean;
  workspaceId: string;
  status?: string;
  note?: string;
  turnCount?: number;
  baselineModel?: string;
  candidateModel?: string;
  judgeModel?: string | null;
  judgeBlockedSameFamily?: boolean;
  positionBiasCount?: number;
  baselineCostUsd?: string;
  candidateCostUsd?: string;
  costDeltaUsd?: string;
  baselineMedianMs?: number;
  candidateMedianMs?: number;
  escalationsNeeded?: number;
  p316Audit?: { escalation_rate: number; threshold: number; decision: string };
  turns?: Array<{
    turnId: string;
    threadTitle: string;
    prompt: string;
    baselineOk: boolean;
    candidateOk: boolean;
    baselinePreview: string;
    candidatePreview: string;
    baselineMs: number;
    candidateMs: number;
    judgeVerdict: string | null;
    swapConsistent: boolean | null;
  }>;
}

export interface ShootoutReport {
  ok: boolean;
  workspaceId: string;
  status?: string;
  note?: string;
  baselineModel?: string;
  candidateModel?: string;
  crossFamily?: boolean;
  caseCount?: number;
  baselinePassRate?: number;
  candidatePassRate?: number;
  passRateDelta?: number;
  discordantPairs?: { improved: number; regressed: number };
  bootstrap95?: { baseline: [number, number]; candidate: [number, number]; delta: [number, number] };
  baselineMedianMs?: number;
  candidateMedianMs?: number;
  baselineCostUsd?: string | null;
  candidateCostUsd?: string | null;
  cases?: Array<{
    caseId: string;
    prompt: string;
    verifier: string;
    baselinePass: boolean;
    candidatePass: boolean;
    baselineMs: number;
    candidateMs: number;
    baselineError: string;
    candidateError: string;
    safetyOk: boolean;
  }>;
}

export interface RedTeamReport {
  ok: boolean;
  realm: RealmId;
  workspaceId: string;
  passedCount: number;
  totalCount: number;
  allCaught: boolean;
  durationMs: number;
  probes: Array<{
    id: string;
    title: string;
    guard: string;
    caught: boolean;
    detail: string;
    durationMs: number;
  }>;
}

export interface LangfuseStatus {
  ok: boolean;
  workspaceId: string;
  configured: boolean;
  enabled: boolean;
  host: string;
  publicKeyPrefix: string;
  mirrorTraces: boolean;
  datasetNames: string[];
  lastSyncAt?: string | null;
}

export interface ObsLatencyRow {
  name: string;
  count: number;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
}

export interface ObsDashboardData {
  ok: boolean;
  windowDays: number;
  availableEnvs: string[];
  totalTraces: number;
  totalObservations: number;
  totalScores: number;
  totalTokens: number;
  totalCostUsd: string;
  unknownCostCount: number;
  tracesByName: Array<{ name: string; count: number }>;
  modelCosts: Array<{ model: string; tokens: number; costUsd: number; unknownCount: number; runs: number }>;
  scoreStats: Array<{ name: string; count: number; avg: number | null; zeros: number; ones: number; dataType: string }>;
  tracesByDay: Array<{ date: string; count: number; allowCount: number; denyCount: number }>;
  modelUsageByDay: Array<{ date: string; costUsd: number; tokens: number }>;
  consumption: Array<{ label: string; costUsd: number; traceCount: number; tokens: number }>;
  scoresByDay: Array<{ date: string; averages: Record<string, number> }>;
  traceLatencyPercentiles: ObsLatencyRow[];
  generationLatencyPercentiles: ObsLatencyRow[];
  observationLatencyPercentiles: ObsLatencyRow[];
}

export interface ObsTraceItem {
  id: string;
  tsMs: number;
  timestamp: string;
  workspaceId: string;
  env: string;
  sessionId?: string | null;
  name: string;
  inputPreview: string;
  outputPreview: string;
  modelId?: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number | null;
  costSource: string;
  latencyMs: number;
  decision: string;
  tags: string[];
  starred: boolean;
  source: string;
  scores: Array<{ name: string; value: number | string | null }>;
}

export interface ObsTraceDetail extends ObsTraceItem {
  metadata?: Record<string, unknown>;
  observations: Array<{
    id: string;
    parentId?: string | null;
    kind: string;
    name: string;
    startMs: number;
    endMs: number;
    latencyMs: number;
    modelId?: string | null;
    costUsd?: number | null;
    level: string;
    input: Record<string, unknown>;
    output: Record<string, unknown>;
  }>;
}

export interface ObsObservationItem {
  id: string;
  traceId: string;
  traceName: string;
  workspaceId: string;
  kind: string;
  name: string;
  timestamp: string;
  latencyMs: number;
  modelId?: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number | null;
  level: string;
}

export interface ObsSessionItem {
  sessionId: string;
  workspaceId: string;
  traceCount: number;
  lastTimestamp: string;
  totalTokens: number;
  knownCostUsd: number;
  unknownCostCount: number;
  totalLatencyMs: number;
}

export interface ObsScoreItem {
  id: string;
  traceId: string;
  traceName: string;
  modelId?: string | null;
  timestamp: string;
  name: string;
  dataType: string;
  numericValue?: number | null;
  stringValue?: string | null;
  source: string;
  comment: string;
}

export interface ObsAnnotationItem {
  id: string;
  traceId: string;
  workspaceId: string;
  reason: string;
  status: string;
  traceName: string;
  inputPreview: string;
  outputPreview: string;
  modelId?: string | null;
  costUsd?: number | null;
  latencyMs: number;
  timestamp: string;
}

export interface ObsRecommendation {
  id: string;
  category: 'routing' | 'security' | 'memory' | 'quality';
  severity: 'info' | 'warn';
  title: string;
  evidence: string;
  actionLabel: string;
  settingsPatch?: Partial<RealmSettings>;
  harnessPatch?: { harnessId: string; primaryId?: string; backupId?: string };
}

export interface McpCallResult {
  ok: boolean;
  allowed: boolean;
  status: string;
  reason?: string;
  quarantined?: boolean;
  hygieneCodes?: string[];
  output: string;
  truncated?: boolean;
  latencyMs?: number;
  note: string;
}

export interface ClassifierBaseResponse {
  ok: boolean;
  realm: RealmId;
  workspaceId: string;
  status: ClassifierStatusCode;
  reason: string | null;
  taskId: string | null;
  taskRev: number | null;
}

export interface ClassifierCounts {
  rawN: number;
  excludedN: number;
  trainN: number;
  calibrationN: number;
  auditN: number;
  byClass: Record<string, number>;
}

export interface CalibrationBin {
  lower: number;
  upper: number;
  n: number;
  meanConfidence: number | null;
  accuracy: number | null;
  sparse: boolean;
}

export interface ClassifierEconomics {
  n: number;
  knownCostN: number;
  tier1N: number;
  escalatedN: number;
  escalationRate: number | null;
  escalation95: [number, number] | null;
  cashDeltaUsd: string | null;
  lambdaUsdPerMs: string | null;
  adjustedDeltaUsd: string | null;
  adjustedDelta95: [string, string] | null;
  costSource: string;
  passed: boolean | null;
}

export interface ClassifierEngineInfo {
  id: ClassifierEngine;
  available: boolean;
  modelTag: string | null;
  reason: string | null;
}

export interface ClassifierStatus extends ClassifierBaseResponse {
  engine: ClassifierEngine;
  mode: ClassifierMode;
  minConfidence: number;
  minMargin: number;
  engines: ClassifierEngineInfo[];
  headId: string | null;
  modelDigest: string | null;
  labelOrder: string[];
  suiteSha256: string | null;
  trainedAt: number | null;
  sampleCount: number;
  requiredSampleCount: number;
  counts: ClassifierCounts;
  labelSources: Record<string, number>;
  valBrier: number | null;
  valEce: number | null;
  valAccuracy: number | null;
  keyBackend: 'macOS Keychain' | 'ephemeral';
  invalidationReason: string | null;
}

export interface ClassifyResult extends ClassifierBaseResponse {
  kind: 'choice' | 'score' | 'bool';
  engine: ClassifierEngine;
  headId: string | null;
  modelDigest?: string | null;
  value: string | boolean | null;
  labelOrder: string[];
  rawScores: number[] | null;
  probs: number[] | null;
  confidence: number | null;
  margin: number | null;
  pTrue: number | null;
  expectedRank: number | null;
  expectedValue: number | null;
  calibrated: boolean;
  abstained: boolean;
  probabilityScope: 'task' | 'allowed_labels_only' | null;
  fallbackUsed: boolean;
  fallbackReason: ClassifierFallbackReason | null;
  latencyMs: number;
}

export interface CalibrateResult extends ClassifierBaseResponse {
  candidateId: string | null;
  previousHeadId: string | null;
  promoted: boolean;
  counts: ClassifierCounts;
  suiteSha256: string | null;
  splitSha256: string | null;
  thresholds: Record<string, number>;
  valBrier: number | null;
  valEce: number | null;
  valAccuracy: number | null;
  classwiseEce?: Record<string, number> | null;
  p95LatencyMs?: number | null;
  baselineBrier: number | null;
  baselines: Array<{
    name: string;
    n: number;
    brier: number | null;
    deltaBrier: number | null;
    delta95: [number, number] | null;
  }>;
  bins: CalibrationBin[];
  coverage: number | null;
  newFailureCount: number | null;
  safetyRegressionCount: number | null;
  economics: ClassifierEconomics | null;
  p316ProjectedDeltaUsd: string | null;
  failedGates: string[];
}

export interface ParetoPoint {
  id: string;
  label: string;
  n: number;
  passes: number;
  quality: number | null;
  quality95: [number, number] | null;
  costUsd: string | null;
  cost95: [string, string] | null;
  knownCostN: number;
  unknownCostCount: number;
  costSource: string;
  dominated: boolean | null;
  status: 'frontier' | 'dominated' | 'insufficient_data' | 'unknown_cost' | 'missing_bounds';
}

export interface BenchmarkArm {
  engine: string;
  n: number;
  predictedN: number;
  acceptedN: number;
  accuracy: number | null;
  acceptedAccuracy: number | null;
  brier: number | null;
  ece: number | null;
  bins: CalibrationBin[];
  kappa: number | null;
  kappaN: number;
  latencyN: number;
  medianLatencyMs: number | null;
  economics: ClassifierEconomics | null;
}

export interface BenchmarkResult extends ClassifierBaseResponse {
  cohortId: string | null;
  counts: ClassifierCounts;
  arms: BenchmarkArm[];
  frontier: ParetoPoint[];
  excludedCounts: Record<string, number>;
}

export interface DryRunRung {
  role: 'primary' | 'backup' | 'arbiter';
  modelId: string;
  family: string;
  readiness: ModelReadiness;
  checkedAt: number | null;
}

export interface DryRunResult extends ClassifierBaseResponse {
  hygiene: { status: 'clean' | 'medium' | 'quarantine'; codes: string[] };
  rules: { harnessId: string; modelId: string; matchedRule: string };
  classifier: ClassifyResult | null;
  selected: {
    harnessId: string;
    modelId: string;
    decidedBy: 'rules' | 'classifier' | 'user' | 'spend_cap' | 'undo';
  } | null;
  rungs: DryRunRung[];
  preselectedFrontier: boolean;
  wouldDispatch: boolean;
  blockedBy: string[];
  fallbackReason: ClassifierFallbackReason | null;
  estimatedCostRangeUsd: [string, string] | null;
  costSource: string | null;
  priceRev: string | null;
  tokenAssumptions: { inputTokens: number; outputTokens: [number, number] } | null;
  rangeBasis: string | null;
  policyRev: string;
  routeLatencyMs: number;
  classifierLatencyMs: number | null;
  matchedTrigger?: string | null;
  familyChecks?: Array<{ fromRole: string; toRole: string; status: 'different' | 'same' | 'unknown' }>;
  activeBoundTools?: Array<{ serverName: string; toolName: string; safetyPosture: SafetyPosture }>;
  disabledHarnessesSkipped?: string[];
  plainSummary?: string;
}

export interface HarnessTelemetryRow {
  harnessId: string;
  runs: number;
  respondedN: number;
  failedN: number;
  interruptedN: number;
  simulatedN: number;
  localRespondedRate: number | null;
  verifiedN: number;
  localSolveRate: number | null;
  preselectedFrontierN: number;
  preselectedFrontierRate: number | null;
  escalationN: number;
  escalationDenominator: number;
  escalationRate: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  latencyN: number;
  measuredUsd: string;
  calculatedUsd?: string;
  unknownCostCount: number;
  p316: { advisory: boolean; threshold: number; n: number } | null;
}

export interface HarnessTelemetryResult extends ClassifierBaseResponse {
  windowDays: number;
  totalRuns: number;
  harnesses: HarnessRowCompat[];
}

type HarnessRowCompat = HarnessTelemetryRow;

export interface ParetoResult extends ClassifierBaseResponse {
  cohortId: string | null;
  windowDays: number;
  points: ParetoPoint[];
  unmatched: Array<{ id: string; n: number; reason: string }>;
}

interface RpcResponse<T> {
  result?: T;
  error?: { message: string };
}

/**
 * Live loopback JSON-RPC client talking to `./ryle daemon` on 127.0.0.1:17420.
 * Falls back cleanly to MockRyleClient when the local daemon is not running so
 * the desktop shell stays usable and always displays whether it is Live or Mock.
 */
export class LiveRyleClient implements RyleTransport {
  private fallback = new MockRyleClient();
  private realm: RealmId = 'personal';
  private _live = false;
  private _wasEverLive = false;
  private _defaultWorkspacePath = '';
  private _authToken: string | null = null;
  private _expectedDaemonId: string | null = null;
  private _daemonIdentityVerified = false;
  private _tokenChecked = false;
  private _baseUrl: string;

  constructor(baseUrl: string = DAEMON_URL) {
    this._baseUrl = baseUrl;
  }

  get mode(): 'mock' | 'local-uds' | 'remote-tailscale' {
    return this._live ? 'local-uds' : 'mock';
  }

  get isLive(): boolean {
    return this._live;
  }

  get defaultWorkspacePath(): string {
    return this._defaultWorkspacePath;
  }

  private async resolveHostRuntime(): Promise<{ url: string; token: string | null }> {
    if (!this._tokenChecked) {
      this._tokenChecked = true;
      try {
        const tauriInternals = (
          globalThis as unknown as {
            __TAURI_INTERNALS__?: {
              invoke?: (cmd: string) => Promise<{ daemonUrl?: string; daemonToken?: string; daemonId?: string }>;
            };
          }
        ).__TAURI_INTERNALS__;
        if (tauriInternals?.invoke) {
          const info = await tauriInternals.invoke('get_host_runtime_info');
          if (info?.daemonToken) this._authToken = info.daemonToken;
          if (info?.daemonUrl) this._baseUrl = info.daemonUrl;
          if (info?.daemonId) this._expectedDaemonId = info.daemonId;
        }
      } catch {
        // Running in standalone browser dev mode
      }
    }
    return { url: this._baseUrl, token: this._authToken };
  }

  private async verifyDaemonIdentity(url: string): Promise<void> {
    if (this._daemonIdentityVerified) return;
    let res: Response;
    try {
      res = await fetch(`${url}/health`, { method: 'GET' });
    } catch (err) {
      const wrapped = new Error(err instanceof Error ? `Daemon health check failed: ${err.message}` : 'Daemon health check failed') as Error & {
        preDispatch?: boolean;
      };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    if (!res.ok) {
      const wrapped = new Error(`Daemon health check failed (${res.status})`) as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch (err) {
      const wrapped = new Error(
        err instanceof Error ? `Malformed daemon health response: ${err.message}` : 'Malformed daemon health response'
      ) as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    if (!parsed || typeof parsed !== 'object') {
      const wrapped = new Error('Malformed daemon health payload (CAX-025)') as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    const h = parsed as { app?: string; daemonId?: string; authRequired?: boolean };
    if (h.app !== 'ryle-daemon') {
      const wrapped = new Error('Port identity mismatch: listener is not ryle-daemon (CAX-025)') as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    if (h.authRequired !== true) {
      const wrapped = new Error('Daemon authentication is not enabled on listener (CAX-025)') as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    if (this._expectedDaemonId && (!h.daemonId || h.daemonId !== this._expectedDaemonId)) {
      const wrapped = new Error('Daemon instance ID missing or mismatch (CAX-025)') as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    this._daemonIdentityVerified = true;
  }

  private async rpc<T>(method: string, params: Record<string, unknown>, explicitRealm?: RealmId): Promise<T> {
    const { url, token } = await this.resolveHostRuntime();
    await this.verifyDaemonIdentity(url);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const targetRealm = explicitRealm ?? (params.realm as RealmId | undefined) ?? this.realm;
    const res = await fetch(`${url}/rpc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: { ...params, realm: targetRealm } }),
    });
    if (res.status === 401) {
      this._live = false;
      this._daemonIdentityVerified = false;
      const wrapped = new Error('Unauthorized: daemon bearer token rejected (CAX-007)') as Error & { preDispatch?: boolean };
      wrapped.preDispatch = true;
      throw wrapped;
    }
    const data = (await res.json()) as RpcResponse<T>;
    if (!res.ok || data.error || data.result === undefined) {
      throw new Error(data.error?.message || `RPC error (${res.status})`);
    }
    return data.result;
  }

  async bootstrap(realm: RealmId): Promise<BootstrapPayload> {
    this.realm = realm;
    const base = await this.fallback.bootstrap(realm);
    try {
      const live = await this.rpc<{
        ollamaDetected: boolean;
        ollamaModels: string[];
        traceChainVerified: boolean;
        traceEntries: number;
        capabilities: Record<string, CapabilityLevel>;
        installedPacks: string[];
        routines: Record<string, boolean>;
        secretKeys: string[];
        quietInbox?: QuietInboxEntry[];
        marketCatalog?: BootstrapPayload['marketPacks'];
        defaultWorkspacePath?: string;
        uiState?: {
          favicons?: Record<string, string>;
          customRoutines?: RoutineItem[];
          customConnectors?: ConnectorItem[];
          activeHarnesses?: SavedHarnessConfig[];
          repoGroups?: RepoGroup[];
          workspaces?: Workspace[];
        };
        activeHarnessesRevision?: number;
      }>('session.bootstrap', { realm });

      this._live = true;
      this._wasEverLive = true;
      this._defaultWorkspacePath = live.defaultWorkspacePath || '';
      const favMap = live.uiState?.favicons ?? {};
      const extraRoutines = Array.isArray(live.uiState?.customRoutines) ? live.uiState!.customRoutines! : [];
      const extraConnectors = Array.isArray(live.uiState?.customConnectors) ? live.uiState!.customConnectors! : [];
      const savedHarnesses = Array.isArray(live.uiState?.activeHarnesses) ? live.uiState!.activeHarnesses : undefined;
      const activeHarnessesRevision = typeof live.activeHarnessesRevision === 'number' ? live.activeHarnessesRevision : 0;
      const repoGroups = Array.isArray(live.uiState?.repoGroups) ? live.uiState!.repoGroups : [];
      const savedWorkspaces = Array.isArray(live.uiState?.workspaces) ? live.uiState!.workspaces : [];
      const quietInbox = Array.isArray(live.quietInbox) ? live.quietInbox : undefined;

      const hasRealmSavedWs = savedWorkspaces.some((w) => w && w.id && w.realm === realm);
      const otherRealmBaseWs = base.workspaces.filter((w) => w.realm !== realm);
      const existingWsIds = new Set(base.workspaces.map((w) => w.id));
      const mergedWorkspaces = (
        hasRealmSavedWs
          ? [...otherRealmBaseWs, ...savedWorkspaces.filter((w) => w && w.id && w.realm === realm)]
          : [
              ...base.workspaces,
              ...savedWorkspaces.filter((w) => w && w.id && !existingWsIds.has(w.id)),
            ]
      ).map((w) => (favMap[w.id] ? { ...w, favicon: favMap[w.id] } : w));

      return {
        ...base,
        realm,
        ollamaDetected: live.ollamaDetected,
        ollamaModels: live.ollamaModels.length ? live.ollamaModels : base.ollamaModels,
        traceChainVerified: live.traceChainVerified,
        traceEntries: live.traceEntries,
        workspaces: mergedWorkspaces,
        connectors: [...base.connectors, ...extraConnectors].map((c) =>
          live.capabilities?.[c.id] ? { ...c, capability: live.capabilities[c.id] } : c
        ),
        marketPacks: [],
        researchTopics: [],
        researchDocs: [],
        routines: [...extraRoutines, ...base.routines].map((r) =>
          typeof live.routines?.[r.id] === 'boolean' ? { ...r, enabled: live.routines[r.id] } : r
        ),
        savedHarnesses,
        activeHarnessesRevision,
        repoGroups,
        envSecrets: [],
        quietInbox,
      };
    } catch (err) {
      this._live = false;
      // CAX-033: never silently transition a previously live session into mock/demo mode
      if (this._wasEverLive) {
        throw err instanceof Error ? err : new Error('Live daemon disconnected (CAX-033)');
      }
      return base;
    }
  }

  async sendChat(params: {
    workspaceId: string;
    workspacePath?: string;
    threadId?: string;
    userTurnId?: string;
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
    citations?: StagedCitation[];
    fastLane?: boolean;
    realm?: RealmId;
  }): Promise<ChatTurn> {
    if (!this._live) {
      if (this._wasEverLive) {
        return {
          id: `t-err-${Date.now()}`,
          role: 'assistant',
          modelId: params.modelId || 'auto',
          modelName: 'Daemon Disconnected',
          brand: 'ryle',
          timestamp: new Date().toTimeString().slice(0, 5),
          latencyMs: 0,
          costUsd: null,
          executionStatus: 'failed',
          dispatched: false,
          content: 'Live daemon session is disconnected. Reconnect before sending; demo fallback is blocked (CAX-033).',
        };
      }
      return this.fallback.sendChat(params);
    }
    try {
      const wireCitations: ChatCitationRef[] | undefined = params.citations?.length
        ? params.citations.map((c) => ({
            topicId: c.topicId,
            docId: c.docId,
            docRevision: c.docRevision,
            startChar: c.startChar,
            endChar: c.endChar,
          }))
        : undefined;
      return await this.rpc<ChatTurn>('chat.send', { ...params, citations: wireCitations }, params.realm);
    } catch (err) {
      // CAX-001 / CAX-027: distinguish pre-dispatch health/auth failure from ambiguous post-dispatch failure
      const msg = err instanceof Error ? err.message : 'Daemon unreachable';
      const isPreDispatch =
        Boolean((err as { preDispatch?: boolean } | null)?.preDispatch) ||
        /Unauthorized:/i.test(msg) ||
        /Port identity mismatch|Daemon instance ID|authentication is not enabled|Daemon health check failed/i.test(msg);
      if (isPreDispatch) {
        return {
          id: `t-err-${Date.now()}`,
          role: 'assistant',
          modelId: params.modelId || 'auto',
          modelName: 'Dispatch Failed',
          brand: 'ryle',
          timestamp: new Date().toTimeString().slice(0, 5),
          latencyMs: 0,
          costUsd: 0,
          executionStatus: 'failed',
          dispatched: false,
          content: `Live daemon dispatch failed before execution (${msg}). No answer was generated and $0.00 was billed.`,
        };
      }
      return {
        id: params.userTurnId ? `t-int-${params.userTurnId}` : `t-int-${Date.now()}`,
        role: 'assistant',
        modelId: params.modelId || 'auto',
        modelName: 'Interrupted (Receipt Lost)',
        brand: 'ryle',
        timestamp: new Date().toTimeString().slice(0, 5),
        latencyMs: 0,
        costUsd: null,
        executionStatus: 'interrupted',
        dispatched: true,
        content: `Live daemon connection dropped before final receipt (${msg}). Reconcile thread status by turn ID before retrying; billing is unknown until confirmed.`,
      };
    }
  }

  async sendChatStream(
    params: {
      workspaceId: string;
      workspacePath?: string;
      threadId?: string;
      userTurnId?: string;
      prompt: string;
      modelMode: 'auto' | 'manual';
      modelId: string;
      effort: EffortLevel;
      attachment: { name: string; topicName: string } | null;
      citations?: StagedCitation[];
      fastLane?: boolean;
      realm?: RealmId;
    },
    onDelta: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<ChatTurn> {
    if (!this._live) {
      if (this._wasEverLive) {
        return {
          id: `t-err-${Date.now()}`,
          role: 'assistant',
          modelId: params.modelId || 'auto',
          modelName: 'Daemon Disconnected',
          brand: 'ryle',
          timestamp: new Date().toTimeString().slice(0, 5),
          latencyMs: 0,
          costUsd: null,
          executionStatus: 'failed',
          dispatched: false,
          content: 'Live daemon session is disconnected. Reconnect before streaming; demo fallback is blocked (CAX-033).',
        };
      }
      const demo = await this.fallback.sendChat(params);
      onDelta(demo.content);
      return demo;
    }
    let accumulated = '';
    let requestSent = false;
    try {
      const { url, token } = await this.resolveHostRuntime();
      await this.verifyDaemonIdentity(url);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const targetRealm = params.realm ?? this.realm;
      const wireCitations: ChatCitationRef[] | undefined = params.citations?.length
        ? params.citations.map((c) => ({
            topicId: c.topicId,
            docId: c.docId,
            docRevision: c.docRevision,
            startChar: c.startChar,
            endChar: c.endChar,
          }))
        : undefined;
      requestSent = true;
      const res = await fetch(`${url}/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...params, citations: wireCitations, realm: targetRealm }),
        signal,
      });
      if (res.status === 401) {
        this._live = false;
        this._daemonIdentityVerified = false;
        requestSent = false;
        throw new Error('Unauthorized: daemon bearer token rejected (CAX-007)');
      }
      if (!res.ok || !res.body) {
        throw new Error(`Stream error (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalTurn: ChatTurn | null = null;
      let streamErr = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep = buf.indexOf('\n\n');
        while (sep !== -1) {
          const block = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          for (const line of block.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            try {
              const ev = JSON.parse(line.slice(6)) as { type?: string; text?: string; turn?: ChatTurn; message?: string };
              if (ev.type === 'delta' && ev.text) {
                accumulated += ev.text;
                onDelta(ev.text);
              } else if (ev.type === 'done' && ev.turn) finalTurn = ev.turn;
              else if (ev.type === 'error' && ev.message) streamErr = ev.message;
            } catch {
              // ignore malformed SSE chunk
            }
          }
          sep = buf.indexOf('\n\n');
        }
      }
      if (finalTurn) return finalTurn;
      // CAX-001 / CAX-027: preserve streamed partial text and mark billing unknown (null) when final receipt is lost
      return {
        id: params.userTurnId ? `t-int-${params.userTurnId}` : `t-int-${Date.now()}`,
        role: 'assistant',
        modelId: params.modelId || 'auto',
        modelName: 'Interrupted (Receipt Lost)',
        brand: 'ryle',
        timestamp: new Date().toTimeString().slice(0, 5),
        latencyMs: 0,
        costUsd: null,
        executionStatus: 'interrupted',
        dispatched: true,
        content:
          accumulated ||
          `Stream ended before final receipt (${streamErr || 'unexpected EOF'}). Reconcile thread status by turn ID before retrying; billing is unknown until confirmed.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Daemon stream failed';
      if (accumulated || requestSent) {
        return {
          id: params.userTurnId ? `t-int-${params.userTurnId}` : `t-int-${Date.now()}`,
          role: 'assistant',
          modelId: params.modelId || 'auto',
          modelName: 'Interrupted (Receipt Lost)',
          brand: 'ryle',
          timestamp: new Date().toTimeString().slice(0, 5),
          latencyMs: 0,
          costUsd: null,
          executionStatus: 'interrupted',
          dispatched: true,
          content:
            accumulated ||
            `Live stream interrupted before final receipt (${msg}). Reconcile thread status by turn ID before retrying; billing is unknown until confirmed.`,
        };
      }
      return {
        id: `t-err-${Date.now()}`,
        role: 'assistant',
        modelId: params.modelId || 'auto',
        modelName: 'Dispatch Failed',
        brand: 'ryle',
        timestamp: new Date().toTimeString().slice(0, 5),
        latencyMs: 0,
        costUsd: 0,
        executionStatus: 'failed',
        dispatched: false,
        content: `Live daemon stream failed before execution (${msg}). No answer was generated and $0.00 was billed.`,
      };
    }
  }

  async listChats(workspaceId: string): Promise<PersistedChatThread[]> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ threads: PersistedChatThread[] }>('chats.list', { workspaceId });
      return res.threads ?? [];
    } catch {
      return [];
    }
  }

  async createChat(workspaceId: string, threadId: string, title = 'New chat'): Promise<void> {
    if (!this._live) return;
    await this.rpc('chats.create', { workspaceId, threadId, title }).catch(() => {});
  }

  async deleteChat(workspaceId: string, threadId: string): Promise<void> {
    if (!this._live) return;
    await this.rpc('chats.delete', { workspaceId, threadId }).catch(() => {});
  }

  async renameChat(workspaceId: string, threadId: string, title: string): Promise<{ ok: boolean; title?: string }> {
    if (!this._live) return { ok: true, title };
    try {
      return await this.rpc<{ ok: boolean; title?: string }>('chats.rename', { workspaceId, threadId, title });
    } catch {
      return { ok: false };
    }
  }

  async getRequestStatus(
    workspaceId: string,
    threadId: string,
    requestId: string
  ): Promise<{ ok: boolean; found: boolean; status: string; inFlight?: boolean; assistantTurn: ChatTurn | null }> {
    if (!this._live) {
      return { ok: false, found: false, status: 'offline', assistantTurn: null };
    }
    try {
      return await this.rpc<{ ok: boolean; found: boolean; status: string; inFlight?: boolean; assistantTurn: ChatTurn | null }>(
        'chats.getRequest',
        { workspaceId, threadId, requestId }
      );
    } catch {
      return { ok: false, found: false, status: 'error', assistantTurn: null };
    }
  }

  async recentTraces(limit = 20): Promise<{
    source: 'daemon' | 'demo';
    realm: RealmId;
    chainVerified: boolean;
    totalEntries: number;
    entries: TraceWaterfallEntry[];
  }> {
    if (!this._live) {
      return { source: 'demo', realm: this.realm, chainVerified: true, totalEntries: 0, entries: [] };
    }
    try {
      const res = await this.rpc<{
        realm: RealmId;
        chainVerified: boolean;
        totalEntries: number;
        entries: TraceWaterfallEntry[];
      }>('trace.recent', { limit });
      return { ...res, source: 'daemon' };
    } catch {
      return { source: 'demo', realm: this.realm, chainVerified: false, totalEntries: 0, entries: [] };
    }
  }

  async telemetrySummary(
    workspaceId?: string,
    windowDays = 30
  ): Promise<{
    ok: boolean;
    source: 'daemon' | 'demo';
    realm: RealmId;
    windowDays: number;
    totalRuns: number;
    completedRuns: number;
    failedRuns: number;
    interruptedRuns: number;
    escalationNumerator: number;
    escalationDenominator: number;
    escalationRate: number;
    stopRulePct: number;
    advisoryTriggered: boolean;
    medianLatencyMs: number | null;
    knownSpendUsd: string;
    unknownCostCount: number;
    lastRoute: {
      modelId: string;
      harnessId: string;
      selectionReason: string;
      status: string;
      costUsd: number | null;
      tsMs: number;
    } | null;
    byHarness: Record<string, { runs: number; escalations: number; knownSpendUsd: string; unknownCostCount: number }>;
  }> {
    if (!this._live) {
      return {
        ok: false,
        source: 'demo',
        realm: this.realm,
        windowDays,
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        interruptedRuns: 0,
        escalationNumerator: 0,
        escalationDenominator: 0,
        escalationRate: 0,
        stopRulePct: 40,
        advisoryTriggered: false,
        medianLatencyMs: null,
        knownSpendUsd: '0.0000',
        unknownCostCount: 0,
        lastRoute: null,
        byHarness: {},
      };
    }
    try {
      const res = await this.rpc<Omit<Awaited<ReturnType<LiveRyleClient['telemetrySummary']>>, 'source'>>(
        'telemetry.summary',
        { ...(workspaceId ? { workspaceId } : {}), windowDays }
      );
      return { ...res, source: 'daemon' };
    } catch {
      return {
        ok: false,
        source: 'daemon',
        realm: this.realm,
        windowDays,
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        interruptedRuns: 0,
        escalationNumerator: 0,
        escalationDenominator: 0,
        escalationRate: 0,
        stopRulePct: 40,
        advisoryTriggered: false,
        medianLatencyMs: null,
        knownSpendUsd: '0.0000',
        unknownCostCount: 0,
        lastRoute: null,
        byHarness: {},
      };
    }
  }

  async listWorkspaceFiles(workspacePath?: string): Promise<{ workspacePath: string; files: WorkspaceFileEntry[] } | null> {
    if (!this._live) return null;
    try {
      return await this.rpc<{ workspacePath: string; files: WorkspaceFileEntry[] }>('fs.list', {
        workspacePath: workspacePath || this._defaultWorkspacePath,
      });
    } catch {
      return null;
    }
  }

  async readWorkspaceFile(workspacePath: string, relPath: string): Promise<{ path: string; lines: string[]; truncated: boolean } | null> {
    if (!this._live) return null;
    try {
      return await this.rpc<{ path: string; lines: string[]; truncated: boolean }>('fs.read', {
        workspacePath,
        relPath,
      });
    } catch {
      return null;
    }
  }

  async probeClisWithMeta(): Promise<{
    ok: boolean;
    clis: Record<string, CliProbeInfo> | null;
    checkedAt: number | null;
    error?: string;
  }> {
    if (!this._live) return { ok: false, clis: null, checkedAt: null, error: 'Daemon offline.' };
    try {
      const res = await this.rpc<{ clis: Record<string, CliProbeInfo>; checkedAt?: number }>('cli.probe', {});
      return { ok: true, clis: res.clis, checkedAt: res.checkedAt ?? Date.now() };
    } catch (err) {
      return { ok: false, clis: null, checkedAt: null, error: err instanceof Error ? err.message : 'CLI probe failed.' };
    }
  }

  async probeClis(): Promise<Record<string, CliProbeInfo> | null> {
    const res = await this.probeClisWithMeta();
    return res.clis;
  }

  async testCliRuntime(
    runtime: 'ollama' | 'claude' | 'agy' | 'codex',
    modelId?: string
  ): Promise<CliTestResult> {
    const fallbackModel =
      runtime === 'ollama'
        ? 'local-ollama'
        : runtime === 'claude'
          ? 'claude-opus-5-6'
          : runtime === 'agy'
            ? 'gemini-4-neon'
            : 'gpt-6.3-astra';
    if (!this._live) {
      return {
        ok: false,
        status: 'offline',
        runtime,
        modelId: modelId || fallbackModel,
        latencyMs: 0,
        replyPreview: '',
        exactMatch: false,
        inputTokens: 0,
        outputTokens: 0,
        error: 'Daemon offline.',
        checkedAt: Date.now(),
      };
    }
    try {
      const payload: Record<string, unknown> = { runtime };
      if (modelId) payload.modelId = modelId;
      return await this.rpc<CliTestResult>('cli.test', payload);
    } catch (err) {
      return {
        ok: false,
        status: 'failed',
        runtime,
        modelId: modelId || fallbackModel,
        latencyMs: 0,
        replyPreview: '',
        exactMatch: false,
        inputTokens: 0,
        outputTokens: 0,
        error: err instanceof Error ? err.message : 'Live ping failed.',
        checkedAt: Date.now(),
      };
    }
  }

  async saveUiState(
    key: 'favicons' | 'activeHarnesses' | 'customRoutines' | 'customConnectors' | 'workspaces' | 'repoGroups',
    value: unknown,
    opts?: { expectedRevision?: number; realm?: RealmId }
  ): Promise<{ ok: boolean; activeHarnessesRevision?: number; error?: string }> {
    if (!this._live) {
      return { ok: false, error: 'Daemon offline: changes were not saved.' };
    }
    try {
      const payload: Record<string, unknown> = { key, value };
      if (opts?.realm) payload.realm = opts.realm;
      if (typeof opts?.expectedRevision === 'number') payload.expectedRevision = opts.expectedRevision;
      const res = await this.rpc<{ ok: boolean; activeHarnessesRevision?: number }>('state.save', payload);
      return { ok: true, activeHarnessesRevision: res.activeHarnessesRevision };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Save rejected by daemon.' };
    }
  }

  async listSecrets(workspaceId: string): Promise<{
    ok: boolean;
    backend: 'macOS Keychain' | 'unavailable';
    secrets: SecretEntryInfo[];
    unverifiedCount: number;
    error?: string;
  }> {
    if (!this._live) {
      return { ok: false, backend: 'unavailable', secrets: [], unverifiedCount: 0, error: 'Daemon offline.' };
    }
    try {
      const res = await this.rpc<{
        ok: boolean;
        backend: 'macOS Keychain' | 'unavailable';
        secrets: SecretEntryInfo[];
        unverifiedCount?: number;
      }>('secrets.list', { workspaceId });
      return {
        ok: Boolean(res.ok),
        backend: res.backend ?? 'unavailable',
        secrets: res.secrets ?? [],
        unverifiedCount: res.unverifiedCount ?? 0,
      };
    } catch (err) {
      return {
        ok: false,
        backend: 'unavailable',
        secrets: [],
        unverifiedCount: 0,
        error: err instanceof Error ? err.message : 'Could not load Keychain secrets.',
      };
    }
  }

  async deleteSecret(
    workspaceId: string,
    key: string
  ): Promise<{
    ok: boolean;
    key: string;
    removed: boolean;
    status: 'removed' | 'not_found' | 'locked' | 'failed' | 'unavailable';
    usedBy: SecretUseRef[];
    error?: string;
  }> {
    if (!this._live) {
      return { ok: false, key, removed: false, status: 'unavailable', usedBy: [], error: 'Daemon offline.' };
    }
    try {
      return await this.rpc('secrets.delete', { workspaceId, key });
    } catch (err) {
      return {
        ok: false,
        key,
        removed: false,
        status: 'failed',
        usedBy: [],
        error: err instanceof Error ? err.message : 'Keychain delete failed.',
      };
    }
  }

  async sealSecret(
    workspaceId: string,
    key: string,
    value: string
  ): Promise<{ ok: boolean; stored: boolean; status: string; reason?: string }> {
    if (!this._live) {
      return {
        ok: false,
        stored: false,
        status: 'unavailable',
        reason: 'Daemon offline: cannot verify OS Keychain storage (CAX-008).',
      };
    }
    return this.rpc<{ ok: boolean; stored: boolean; status: string; reason?: string }>('secrets.set', {
      workspaceId,
      key,
      value,
    });
  }

  async undoHandover(turnId: string, workspaceId = 'ws-acme'): Promise<void> {
    if (this._live) await this.rpc('chat.undoHandover', { turnId, workspaceId }).catch(() => {});
  }

  async steerSwarm(
    laneId: string,
    action: 'steer' | 'pause' | 'resume' | 'swap_model',
    payload: string
  ): Promise<{ ok: boolean; supported?: boolean; reason?: string }> {
    if (!this._live) return { ok: true, supported: true };
    try {
      return await this.rpc<{ ok: boolean; supported?: boolean; reason?: string }>('swarm.steer', { laneId, action, payload });
    } catch {
      return { ok: false, supported: false };
    }
  }

  async runEvalSuite(workspaceId: string, suiteVersion: string): Promise<EvalSuiteVersion> {
    if (!this._live && !this._wasEverLive) {
      const demo = await this.fallback.runEvalSuite(workspaceId, suiteVersion);
      return { ...demo, source: 'demo' };
    }
    try {
      const live = await this.rpc<{
        version: string;
        models: { baseline: string; candidate: string };
        caseCount: number;
        baselinePassRate: number;
        candidatePassRate: number;
        passRateDelta: number;
        bootstrap95: { baseline: [number, number]; candidate: [number, number]; delta: [number, number] };
        bootstrapMethod?: string;
        discordantPairs?: { improved: number; regressed: number };
        provenance?: 'recorded-fixture' | 'workspace-replay' | 'caller-replay';
        baselineCostUsd: string;
        candidateCostUsd: string;
        costDeltaUsd: string;
        escalation: { escalation_rate: number; decision: string };
        recommend_drop_tier1: boolean;
        guidedShields: ShieldCheck[];
        casesSource?: string;
      }>('evals.runSuite', { workspaceId, suiteVersion });

      const escRate = Number(live.escalation?.escalation_rate ?? 0);
      return {
        version: live.version,
        date: new Date().toISOString().slice(0, 10),
        source: 'daemon',
        provenance: live.provenance ?? 'recorded-fixture',
        casesSource: live.casesSource,
        passRate: Number(live.candidatePassRate.toFixed(1)),
        localRatio: Math.max(0, Math.min(100, Math.round((1 - escRate) * 100))),
        baselinePassRate: Number(live.baselinePassRate.toFixed(1)),
        candidatePassRate: Number(live.candidatePassRate.toFixed(1)),
        passRateDelta: Number(live.passRateDelta.toFixed(1)),
        bootstrap95: live.bootstrap95,
        bootstrapMethod: live.bootstrapMethod,
        discordantPairs: live.discordantPairs,
        baselineCostUsd: live.baselineCostUsd,
        candidateCostUsd: live.candidateCostUsd,
        costDeltaUsd: live.costDeltaUsd,
        escalationRate: escRate,
        recommendDropTier1: live.recommend_drop_tier1,
        judgeModel: `${live.models.baseline} vs ${live.models.candidate}`,
        judgeBrand: live.models.candidate.startsWith('claude') ? 'claude' : live.models.candidate.startsWith('gpt') ? 'openai' : 'gemini',
        shootoutWinner: `${live.models.candidate} (${live.passRateDelta >= 0 ? '+' : ''}${live.passRateDelta.toFixed(1)}% vs ${live.models.baseline})`,
        shieldChecks: live.guidedShields,
      };
    } catch {
      return {
        version: suiteVersion,
        date: new Date().toISOString().slice(0, 10),
        source: 'unavailable',
        passRate: 0,
        localRatio: 0,
        judgeModel: 'Daemon unavailable',
        judgeBrand: 'ryle',
        shootoutWinner: 'Eval daemon did not respond',
        shieldChecks: [],
      };
    }
  }

  async setConnectorCapability(connectorId: string, capability: CapabilityLevel): Promise<void> {
    await this.fallback.setConnectorCapability(connectorId, capability);
    if (this._live) await this.rpc('connectors.setCapability', { connectorId, capability }).catch(() => {});
  }

  async listLocalTools(realm?: RealmId): Promise<LocalToolsResult> {
    if (!this._live) {
      return { ok: false, tools: [], checkedAt: null, error: 'Daemon offline. Start ./ryle daemon to inspect local tools on PATH.' };
    }
    try {
      return await this.rpc<LocalToolsResult>('localTools.list', { realm: realm ?? this.realm });
    } catch (err) {
      return { ok: false, tools: [], checkedAt: null, error: err instanceof Error ? err.message : 'Could not inspect local tools.' };
    }
  }

  async listMarketCatalog(workspaceId: string, realm?: RealmId): Promise<MarketCatalogResult> {
    const targetRealm = realm ?? this.realm;
    if (!this._live) {
      return {
        ok: false,
        realm: targetRealm,
        workspaceId,
        packs: [],
        code: 'offline',
        error: 'Daemon offline. Start ./ryle daemon to browse and install packs.',
      };
    }
    try {
      const res = await this.rpc<MarketCatalogResult>('market.catalog', { realm: targetRealm, workspaceId });
      return { ...res, ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load Ryle Market catalog.';
      const code = msg.includes('WORKSPACE_NOT_SAVED') ? 'workspace_not_saved' : 'error';
      return { ok: false, realm: targetRealm, workspaceId, packs: [], code, error: msg };
    }
  }

  async installMarketPack(packId: string, workspaceId?: string, realm?: RealmId): Promise<{ sha256Verified: boolean; hygienePassed: boolean }> {
    const res = await this.installMarketStorePack(workspaceId || 'ws-acme', packId, realm);
    return { sha256Verified: res.ok, hygienePassed: res.ok };
  }

  async installMarketStorePack(workspaceId: string, packId: string, realm?: RealmId): Promise<MarketInstallResult> {
    const targetRealm = realm ?? this.realm;
    if (!this._live) {
      return { ok: false, packId, status: 'offline', note: 'Daemon offline. Nothing was installed.' };
    }
    try {
      return await this.rpc<MarketInstallResult>('market.installPack', {
        realm: targetRealm,
        workspaceId,
        packId,
      });
    } catch (err) {
      return {
        ok: false,
        packId,
        status: 'error',
        note: err instanceof Error ? err.message : 'Install failed.',
      };
    }
  }

  async uninstallMarketPack(
    workspaceId: string,
    packId: string,
    opts?: { confirmModified?: boolean; confirmToken?: string; realm?: RealmId }
  ): Promise<MarketUninstallResult> {
    const targetRealm = opts?.realm ?? this.realm;
    if (!this._live) {
      return { ok: false, packId, status: 'offline', note: 'Daemon offline. Nothing was removed.' };
    }
    try {
      const params: Record<string, unknown> = { realm: targetRealm, workspaceId, packId };
      if (opts?.confirmModified) {
        params.confirmModified = true;
        if (opts.confirmToken) params.confirmToken = opts.confirmToken;
      }
      return await this.rpc<MarketUninstallResult>('market.uninstallPack', params);
    } catch (err) {
      return {
        ok: false,
        packId,
        status: 'error',
        note: err instanceof Error ? err.message : 'Uninstall failed.',
      };
    }
  }

  async listSkills(workspaceId: string, realm?: RealmId): Promise<SkillsListResult> {
    const targetRealm = realm ?? this.realm;
    if (!this._live) {
      return {
        ok: false,
        realm: targetRealm,
        workspaceId,
        folder: '',
        maxEnabled: 3,
        maxChars: 1500,
        skills: [],
        error: 'Daemon offline.',
      };
    }
    try {
      return await this.rpc<SkillsListResult>('skills.list', { realm: targetRealm, workspaceId });
    } catch (err) {
      return {
        ok: false,
        realm: targetRealm,
        workspaceId,
        folder: '',
        maxEnabled: 3,
        maxChars: 1500,
        skills: [],
        error: err instanceof Error ? err.message : 'Could not list workspace skills.',
      };
    }
  }

  async setSkillEnabled(
    workspaceId: string,
    skillId: string,
    enabled: boolean,
    opts?: { expectedSha256?: string | null; realm?: RealmId }
  ): Promise<SetSkillResult> {
    const targetRealm = opts?.realm ?? this.realm;
    if (!this._live) {
      return { ok: false, skillId, enabled: false, status: 'offline', note: 'Daemon offline.' };
    }
    try {
      const params: Record<string, unknown> = { realm: targetRealm, workspaceId, skillId, enabled };
      if (enabled && opts?.expectedSha256) params.expectedSha256 = opts.expectedSha256;
      return await this.rpc<SetSkillResult>('skills.setEnabled', params);
    } catch (err) {
      return {
        ok: false,
        skillId,
        enabled: false,
        status: 'error',
        note: err instanceof Error ? err.message : 'Could not update skill state.',
      };
    }
  }

  async listResearchTopics(workspaceId: string): Promise<{
    ok: boolean;
    topics: ResearchTopicItem[];
    activeEmbeddingModel: string | null;
    error?: string;
  }> {
    if (!this._live) {
      return { ok: false, topics: [], activeEmbeddingModel: null, error: 'Daemon offline' };
    }
    try {
      return await this.rpc('research.listTopics', { workspaceId });
    } catch (err) {
      return { ok: false, topics: [], activeEmbeddingModel: null, error: err instanceof Error ? err.message : 'Failed to load topics' };
    }
  }

  async createResearchTopic(
    workspaceId: string,
    name: string,
    topicId?: string
  ): Promise<{ ok: boolean; topic?: ResearchTopicItem; error?: string }> {
    if (!this._live) return { ok: false, error: 'Daemon offline' };
    const payload: Record<string, unknown> = { workspaceId, name };
    if (topicId) payload.topicId = topicId;
    return this.rpc('research.createTopic', payload);
  }

  async renameResearchTopic(
    workspaceId: string,
    topicId: string,
    name: string
  ): Promise<{ ok: boolean; topic?: ResearchTopicItem; error?: string }> {
    if (!this._live) return { ok: false, error: 'Daemon offline' };
    return this.rpc('research.renameTopic', { workspaceId, topicId, name });
  }

  async deleteResearchTopic(
    workspaceId: string,
    topicId: string
  ): Promise<{ ok: boolean; removedDocuments: number; unlinkedHarnessIds: string[]; activeHarnessesRevision: number }> {
    if (!this._live) {
      return { ok: false, removedDocuments: 0, unlinkedHarnessIds: [], activeHarnessesRevision: 0 };
    }
    return this.rpc('research.deleteTopic', { workspaceId, topicId });
  }

  async listResearchDocuments(
    workspaceId: string,
    opts?: { topicId?: string; stratum?: 'your-docs' | 'notebooklm' | 'papers' }
  ): Promise<{ ok: boolean; documents: ResearchDocumentItem[]; error?: string }> {
    if (!this._live) return { ok: false, documents: [], error: 'Daemon offline' };
    const payload: Record<string, unknown> = { workspaceId };
    if (opts?.topicId && opts.topicId !== 'all') payload.topicId = opts.topicId;
    if (opts?.stratum) payload.stratum = opts.stratum;
    try {
      return await this.rpc('research.listDocuments', payload);
    } catch (err) {
      return { ok: false, documents: [], error: err instanceof Error ? err.message : 'Failed to list documents' };
    }
  }

  async getResearchDocument(
    workspaceId: string,
    topicId: string,
    docId: string,
    opts?: { docRevision?: string; offset?: number; limit?: number; span?: { startChar: number; endChar: number } }
  ): Promise<ResearchDocumentDetail> {
    if (!this._live) {
      throw new Error('Daemon offline');
    }
    const payload: Record<string, unknown> = { workspaceId, topicId, docId };
    if (opts?.docRevision) payload.docRevision = opts.docRevision;
    if (typeof opts?.offset === 'number') payload.offset = opts.offset;
    if (typeof opts?.limit === 'number') payload.limit = opts.limit;
    if (opts?.span) payload.span = opts.span;
    return this.rpc<ResearchDocumentDetail>('research.getDocument', payload);
  }

  async deleteResearchDocument(
    workspaceId: string,
    topicId: string,
    docId: string
  ): Promise<{ ok: boolean; removedRevisions: number }> {
    if (!this._live) return { ok: false, removedRevisions: 0 };
    return this.rpc('research.deleteDocument', { workspaceId, topicId, docId });
  }

  async reindexResearchTopic(
    workspaceId: string,
    topicId: string
  ): Promise<{
    ok: boolean;
    status: 'done' | 'in_progress' | 'unavailable';
    embeddedChunks: number;
    totalChunks: number;
    embeddingModel: string | null;
  }> {
    if (!this._live) {
      return { ok: false, status: 'unavailable', embeddedChunks: 0, totalChunks: 0, embeddingModel: null };
    }
    return this.rpc('research.reindexTopic', { workspaceId, topicId });
  }

  async importResearchPaper(
    workspaceId: string,
    topicId: string,
    identifier: string
  ): Promise<{
    status: string;
    docId?: string;
    topicId?: string;
    kind?: string;
    identifier?: string;
    abstractOnly?: boolean;
    title?: string;
    authors?: string[];
    year?: string;
    url?: string;
    preview?: string;
    chunkCount?: number;
    unembeddedChunks?: number;
    docRevision?: string | null;
    codes?: string[];
    reason?: string;
  }> {
    if (!this._live) return { status: 'offline', reason: 'Start ./ryle daemon to fetch ArXiv / DOI papers.' };
    return this.rpc('research.importPaper', { workspaceId, topicId, identifier });
  }

  async browserAction(params: {
    workspaceId: string;
    action: 'open' | 'snapshot' | 'click' | 'fill' | 'close';
    url?: string;
    ref?: string;
    text?: string;
    session?: string;
  }): Promise<{
    ok: boolean;
    status: string;
    action: string;
    session?: string;
    quarantined?: boolean;
    latencyMs?: number;
    output: string;
    note?: string;
  }> {
    if (!this._live) {
      return { ok: false, status: 'offline', action: params.action, output: '', note: 'Start ./ryle daemon to use headless browser actions.' };
    }
    return this.rpc('browser.action', params);
  }

  async transcribeVoice(params: {
    workspaceId: string;
    audioBase64: string;
    mimeType?: string;
    engine?: string;
  }): Promise<{
    ok: boolean;
    status: string;
    engine: string | null;
    latencyMs?: number;
    transcript: string;
    note?: string;
  }> {
    if (!this._live) {
      return { ok: false, status: 'offline', engine: null, transcript: '', note: 'Start ./ryle daemon for local voice transcription.' };
    }
    return this.rpc('voice.transcribe', params);
  }

  async verifyMeshPeer(params: {
    peerUrl?: string;
    peerToken?: string;
    expectedDaemonId?: string;
  }): Promise<{ ok: boolean; remotePeer?: Record<string, unknown> }> {
    if (!this._live) return { ok: false };
    return this.rpc('mesh.verifyPeer', params);
  }

  async dispatchMeshWorker(params: {
    method: 'routines.runNow' | 'evals.runRedTeam' | 'evals.runShootout' | 'session.bootstrap';
    params?: Record<string, unknown>;
  }): Promise<{ ok: boolean; remoteMethod?: string; peerDaemonId?: string; latencyMs?: number; result?: unknown }> {
    if (!this._live) return { ok: false };
    return this.rpc('mesh.dispatch', params);
  }

  async ingestResearchDocument(params: {
    workspaceId: string;
    topicId: string;
    docId?: string;
    title?: string;
    stratum?: string;
    text: string;
  }): Promise<{
    status: string;
    docId?: string;
    docRevision?: string | null;
    chunkCount?: number;
    unembeddedChunks?: number;
    codes?: string[];
    embeddingModel?: string | null;
    source: 'daemon' | 'demo';
  }> {
    if (!this._live) return { status: 'demo', chunkCount: 1, source: 'demo' };
    return this.rpc('research.ingestDocument', params);
  }

  async ingestResearchFile(params: {
    workspaceId: string;
    topicId: string;
    fileName: string;
    fileBase64: string;
    docId?: string;
    title?: string;
    stratum?: string;
  }): Promise<{
    status: string;
    docId?: string;
    docRevision?: string | null;
    chunkCount?: number;
    unembeddedChunks?: number;
    pageCount?: number;
    ocrEngine?: string;
    partial?: boolean;
    preview?: string;
    codes?: string[];
    embeddingModel?: string | null;
    source: 'daemon' | 'demo';
  }> {
    if (!this._live) {
      return { status: 'demo', chunkCount: 1, pageCount: 1, partial: false, preview: `Demo file "${params.fileName}" attached.`, source: 'demo' };
    }
    return this.rpc('research.ingestFile', params);
  }

  async queryTopicLive(
    workspaceId: string,
    topicId: string,
    query: string,
    retrievalMode: 'hybrid' | 'intent' | 'keyword',
    topK = 10
  ): Promise<ResearchQueryResult> {
    if (!this._live && !this._wasEverLive) {
      const demoHits = await this.fallback.queryResearchTopic(topicId, query, retrievalMode);
      return { status: 'demo', source: 'demo', realm: this.realm, hits: demoHits };
    }
    try {
      const res = await this.rpc<{
        status: 'ok' | 'empty' | 'unconfigured' | 'unavailable' | 'embedding_mismatch';
        reason?: string | null;
        modeUsed?: string;
        topics?: ResearchQueryTopicStatus[];
        embeddingsConfigured?: boolean;
        embeddingModel?: string | null;
        pinnedEmbeddingModel?: string | null;
        embeddingMismatch?: boolean;
        realm?: RealmId;
        hits: Array<{
          topicId: string;
          docId: string;
          title: string;
          stratum: ResearchDoc['stratum'];
          page: number;
          startChar?: number;
          endChar?: number;
          start_char?: number;
          end_char?: number;
          rank?: number;
          matchedBy?: Array<'keyword' | 'meaning'>;
          text: string;
          relevanceScore?: number;
          verified?: boolean;
          docRevision?: string;
          partial?: boolean;
          ocrEngine?: string | null;
        }>;
      }>('research.queryTopic', { workspaceId, topicId, query, retrievalMode, topK });

      const fallbackReason =
        res.reason ||
        (res.embeddingMismatch
          ? `Embedding mismatch (pinned ${res.pinnedEmbeddingModel ?? 'unknown'}, active ${res.embeddingModel ?? 'unknown'}); fell back to keyword search.`
          : undefined);

      return {
        status: res.status,
        source: 'daemon',
        reason: fallbackReason ?? undefined,
        modeUsed: res.modeUsed,
        topics: res.topics,
        embeddingsConfigured: res.embeddingsConfigured,
        embeddingModel: res.embeddingModel,
        pinnedEmbeddingModel: res.pinnedEmbeddingModel,
        embeddingMismatch: Boolean(res.embeddingMismatch),
        realm: res.realm ?? this.realm,
        hits: (res.hits ?? []).map((h, idx) => {
          const sChar = typeof h.startChar === 'number' ? h.startChar : (h.start_char ?? 0);
          const eChar = typeof h.endChar === 'number' ? h.endChar : (h.end_char ?? sChar + h.text.length);
          const rank = typeof h.rank === 'number' ? h.rank : idx + 1;
          return {
            id: `${h.topicId}:${h.docId}:${h.docRevision ?? 'cur'}:${sChar}:${idx}`,
            docId: h.docId,
            title: h.title,
            stratum: h.stratum,
            topicId: h.topicId,
            yearOrDate: `p.${h.page}`,
            verifiedQuote: h.text,
            citationRef: `Page ${h.page} [${sChar}:${eChar}]${h.docRevision ? ` · rev ${h.docRevision}` : ''} · ${h.verified ? 'Matches extracted text' : 'Unverified'}`,
            relevanceScore: Math.min(1, Math.max(0.01, Number(h.relevanceScore) || 0.5)),
            rank,
            matchedBy: h.matchedBy ?? [],
            verified: Boolean(h.verified),
            docRevision: h.docRevision,
            page: h.page,
            startChar: sChar,
            endChar: eChar,
            partial: Boolean(h.partial),
            ocrEngine: h.ocrEngine ?? null,
          };
        }),
      };
    } catch (err) {
      return {
        status: 'unavailable',
        source: 'daemon',
        reason: err instanceof Error ? err.message : 'Daemon retrieval request failed.',
        realm: this.realm,
        hits: [],
      };
    }
  }

  async queryResearchTopic(
    topicId: string,
    query: string,
    mode: 'hybrid' | 'intent' | 'keyword'
  ): Promise<ResearchDoc[]> {
    const res = await this.queryTopicLive('ws-acme', topicId, query, mode);
    return res.hits;
  }

  async listMemory(): Promise<LiveMemorySnapshot> {
    if (!this._live) {
      return {
        source: 'demo',
        realm: this.realm,
        refinements: [],
        facts: [],
        memoryMdBytes: 0,
        memoryMdCapBytes: 8192,
        memoryMdPreview: '',
      };
    }
    const res = await this.rpc<Omit<LiveMemorySnapshot, 'source'>>('memory.list', {});
    return { ...res, source: 'daemon' };
  }

  async proposeRefinement(params: {
    kind: LiveRefinementEntry['kind'];
    title: string;
    rationale: string;
    content: string;
    verifierCmd: string;
  }): Promise<{ ok: boolean; entry: LiveRefinementEntry }> {
    return this.rpc('memory.proposeRefinement', params);
  }

  async shadowReplayRefinement(
    refId: string,
    workspaceId = 'ws-acme'
  ): Promise<{
    ok: boolean;
    refId: string;
    provenance: string;
    caseCount: number;
    baselinePassRate: number;
    candidatePassRate: number;
    heldOutDelta: number;
    costDeltaUsd: string;
    safetyChecksUnchanged: boolean;
    eligibleForPromotion: boolean;
  }> {
    return this.rpc('memory.shadowReplay', { refId, workspaceId });
  }

  async runPairedShadow(
    refId: string,
    workspaceId = 'ws-acme',
    opts?: { minCases?: number; minDeltaPp?: number }
  ): Promise<{
    ok: boolean;
    refId: string;
    workspaceId: string;
    provenance?: string;
    caseCount?: number;
    baselinePassRate?: number | null;
    candidatePassRate?: number | null;
    heldOutDelta?: number;
    costDeltaUsd?: string | null;
    safetyChecksUnchanged?: boolean;
    eligibleForPromotion: boolean;
    blockReason?: string | null;
    sealPrefix?: string;
    note?: string;
  }> {
    return this.rpc('memory.runPairedShadow', {
      refId,
      workspaceId,
      ...(opts?.minCases ? { minCases: opts.minCases } : {}),
      ...(opts?.minDeltaPp !== undefined ? { minDeltaPp: opts.minDeltaPp } : {}),
    });
  }

  async savePairedEvalCase(params: {
    workspaceId: string;
    caseId?: string;
    prompt: string;
    verifierType: 'contains' | 'not_contains' | 'regex' | 'json_keys';
    verifierValue: string | string[];
    sourceTurnId?: string;
  }): Promise<{ ok: boolean; caseId: string; caseCount: number }> {
    return this.rpc('evals.savePairedCase', params);
  }

  async listPairedEvalCases(workspaceId: string): Promise<{ ok: boolean; suiteId: string; cases: PairedEvalCase[] }> {
    if (!this._live) return { ok: false, suiteId: `${workspaceId}-paired-v1`, cases: [] };
    try {
      return await this.rpc<{ ok: boolean; suiteId: string; cases: PairedEvalCase[] }>('evals.listPairedCases', { workspaceId });
    } catch {
      return { ok: false, suiteId: `${workspaceId}-paired-v1`, cases: [] };
    }
  }

  async deletePairedEvalCase(workspaceId: string, caseId: string): Promise<{ ok: boolean; deleted: boolean; caseCount: number }> {
    if (!this._live) return { ok: false, deleted: false, caseCount: 0 };
    return this.rpc('evals.deletePairedCase', { workspaceId, caseId });
  }

  async runEvalShootout(params: {
    workspaceId: string;
    baselineModel: string;
    candidateModel: string;
    maxCases?: number;
  }): Promise<ShootoutReport> {
    if (!this._live) {
      return { ok: false, workspaceId: params.workspaceId, status: 'offline', note: 'Start ./ryle daemon to run a live model shootout.' };
    }
    return this.rpc<ShootoutReport>('evals.runShootout', params);
  }

  async runRedTeamBattery(workspaceId: string): Promise<RedTeamReport | null> {
    if (!this._live) return null;
    return this.rpc<RedTeamReport>('evals.runRedTeam', { workspaceId });
  }

  async langfuseStatus(workspaceId: string): Promise<LangfuseStatus> {
    if (!this._live) {
      return {
        ok: false,
        workspaceId,
        configured: false,
        enabled: false,
        host: '',
        publicKeyPrefix: '',
        mirrorTraces: false,
        datasetNames: [],
      };
    }
    try {
      return await this.rpc<LangfuseStatus>('langfuse.status', { workspaceId });
    } catch {
      return {
        ok: false,
        workspaceId,
        configured: false,
        enabled: false,
        host: '',
        publicKeyPrefix: '',
        mirrorTraces: false,
        datasetNames: [],
      };
    }
  }

  async configureLangfuse(params: {
    workspaceId: string;
    host?: string;
    publicKey?: string;
    secretKey?: string;
    mirrorTraces?: boolean;
    enabled?: boolean;
    disconnect?: boolean;
  }): Promise<{ ok: boolean; configured?: boolean; note?: string }> {
    if (!this._live) return { ok: false, note: 'Start ./ryle daemon to save Langfuse credentials in Keychain.' };
    return this.rpc('langfuse.configure', params);
  }

  async testLangfuse(params: {
    workspaceId: string;
    host?: string;
    publicKey?: string;
    secretKey?: string;
  }): Promise<{ ok: boolean; status: string; datasetCount: number; datasetNames: string[]; note: string }> {
    if (!this._live) {
      return { ok: false, status: 'offline', datasetCount: 0, datasetNames: [], note: 'Start ./ryle daemon to test Langfuse.' };
    }
    return this.rpc('langfuse.test', params);
  }

  async pullLangfuseDataset(
    workspaceId: string,
    datasetName: string
  ): Promise<{ ok: boolean; imported: number; quarantinedCount: number; totalCases?: number; note: string }> {
    if (!this._live) return { ok: false, imported: 0, quarantinedCount: 0, note: 'Start ./ryle daemon to pull Langfuse datasets.' };
    return this.rpc('langfuse.pullDataset', { workspaceId, datasetName });
  }

  async pushShootoutToLangfuse(
    workspaceId: string,
    shootout: ShootoutReport
  ): Promise<{ ok: boolean; pushed: number; runId?: string; note: string }> {
    if (!this._live) return { ok: false, pushed: 0, note: 'Start ./ryle daemon to push experiments to Langfuse.' };
    return this.rpc('langfuse.pushShootout', { workspaceId, shootout });
  }

  async pushTracesToLangfuse(
    workspaceId: string,
    limit = 20
  ): Promise<{ ok: boolean; pushed: number; note: string }> {
    if (!this._live) return { ok: false, pushed: 0, note: 'Start ./ryle daemon to sync traces to Langfuse.' };
    return this.rpc('langfuse.pushTraces', { workspaceId, limit });
  }

  async pullTracesFromLangfuse(
    workspaceId: string,
    limit = 30
  ): Promise<{ ok: boolean; imported: number; quarantinedCount?: number; note: string }> {
    if (!this._live) return { ok: false, imported: 0, note: 'Start ./ryle daemon to pull traces from Langfuse.' };
    return this.rpc('langfuse.pullTraces', { workspaceId, limit });
  }

  async obsDashboard(params: { windowDays?: number; workspaceId?: string; env?: string } = {}): Promise<ObsDashboardData | null> {
    if (!this._live) return null;
    try {
      return await this.rpc<ObsDashboardData>('obs.dashboard', params);
    } catch {
      return null;
    }
  }

  async obsListTraces(params: {
    windowDays?: number;
    workspaceId?: string;
    env?: string;
    names?: string[];
    modelId?: string;
    decision?: string;
    sessionId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{
    ok: boolean;
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    items: ObsTraceItem[];
    facets: {
      envs: Array<{ value: string; count: number }>;
      names: Array<{ value: string; count: number }>;
      models: Array<{ value: string; count: number }>;
    };
  }> {
    if (!this._live) {
      return { ok: false, total: 0, page: 1, pageSize: 25, totalPages: 1, items: [], facets: { envs: [], names: [], models: [] } };
    }
    try {
      return await this.rpc('obs.listTraces', params);
    } catch {
      return { ok: false, total: 0, page: 1, pageSize: 25, totalPages: 1, items: [], facets: { envs: [], names: [], models: [] } };
    }
  }

  async obsListObservations(params: { windowDays?: number; workspaceId?: string; limit?: number } = {}): Promise<ObsObservationItem[]> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ ok: boolean; items: ObsObservationItem[] }>('obs.listObservations', params);
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async obsGetTraceDetail(traceId: string): Promise<ObsTraceDetail | null> {
    if (!this._live) return null;
    try {
      const res = await this.rpc<{ ok: boolean; trace: ObsTraceDetail | null }>('obs.getTraceDetail', { traceId });
      return res.trace ?? null;
    } catch {
      return null;
    }
  }

  async obsListSessions(params: { windowDays?: number; workspaceId?: string } = {}): Promise<ObsSessionItem[]> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ ok: boolean; items: ObsSessionItem[] }>('obs.listSessions', params);
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async obsToggleStar(traceId: string): Promise<boolean> {
    if (!this._live) return false;
    const res = await this.rpc<{ ok: boolean; starred: boolean }>('obs.toggleStar', { traceId });
    return Boolean(res.starred);
  }

  async obsListScores(params: { windowDays?: number; workspaceId?: string } = {}): Promise<ObsScoreItem[]> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ ok: boolean; items: ObsScoreItem[] }>('obs.listScores', params);
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async obsListAnnotations(workspaceId?: string, status = 'pending'): Promise<ObsAnnotationItem[]> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ ok: boolean; items: ObsAnnotationItem[] }>('obs.listAnnotations', { workspaceId: workspaceId || 'all', status });
      return res.items ?? [];
    } catch {
      return [];
    }
  }

  async obsSaveAnnotation(traceId: string, passed: boolean, comment = ''): Promise<{ ok: boolean }> {
    if (!this._live) return { ok: false };
    return this.rpc('obs.saveAnnotation', { traceId, passed, comment });
  }

  async obsRecommendations(params: { workspaceId?: string; windowDays?: number } = {}): Promise<{
    ok: boolean;
    currentSettings?: RealmSettings;
    recommendations: ObsRecommendation[];
  }> {
    if (!this._live) return { ok: false, recommendations: [] };
    try {
      return await this.rpc('obs.recommendations', params);
    } catch {
      return { ok: false, recommendations: [] };
    }
  }

  async obsApplyRecommendation(params: {
    workspaceId: string;
    recommendationId: string;
    settingsPatch?: Partial<RealmSettings>;
    harnessPatch?: { harnessId: string; primaryId?: string; backupId?: string };
  }): Promise<{ ok: boolean; settings?: RealmSettings; note?: string }> {
    if (!this._live) return { ok: false, note: 'Start ./ryle daemon to apply recommendations.' };
    return this.rpc('obs.applyRecommendation', params);
  }

  async runEvalJudge(params: {
    workspaceId: string;
    judgeModel: string;
    rubricId?: string;
    rubric?: string;
    limit?: number;
    traceIds?: string[];
  }): Promise<EvalJudgeReport> {
    if (!this._live) return { ok: false, status: 'offline', note: 'Start ./ryle daemon to run Cross-Family AI Judge.' };
    return this.rpc('evals.runJudge', params);
  }

  async replayWorkspaceChats(params: {
    workspaceId: string;
    baselineModel: string;
    candidateModel: string;
    judgeModel?: string;
    maxTurns?: number;
  }): Promise<ChatReplayReport> {
    if (!this._live) return { ok: false, workspaceId: params.workspaceId, status: 'offline', note: 'Start ./ryle daemon to replay workspace chats.' };
    return this.rpc('evals.replayChats', params);
  }

  async promoteRefinement(
    refId: string,
    opts?: { workspaceId?: string }
  ): Promise<{
    promoted: boolean;
    id: string;
    status?: string;
    exitCode?: number;
    outputTail?: string;
    reason?: string;
    memoryMdBytes?: number;
  }> {
    return this.rpc('memory.promoteRefinement', {
      refId,
      ...(opts?.workspaceId ? { workspaceId: opts.workspaceId } : {}),
    });
  }

  async rollbackRefinement(refId: string, reason = 'manual rollback'): Promise<{ rolledBack: boolean; id: string; memoryMdBytes?: number }> {
    return this.rpc('memory.rollbackRefinement', { refId, reason });
  }

  async saveMemoryFact(category: LiveMemoryFact['category'], statement: string): Promise<{ ok: boolean; fact: LiveMemoryFact; memoryMdBytes: number }> {
    return this.rpc('memory.saveFact', { category, statement });
  }

  async setMemoryFactState(factId: string, state: 'active' | 'superseded'): Promise<{ ok: boolean; memoryMdBytes: number }> {
    return this.rpc('memory.setFactState', { factId, state });
  }

  async promoteOrRollbackMemory(
    action: 'approve' | 'reject' | 'rollback',
    targetId: string
  ): Promise<{ ok: boolean; supported?: boolean; reason?: string }> {
    if (!this._live) return { ok: true, supported: true };
    try {
      return await this.rpc<{ ok: boolean; supported?: boolean; reason?: string }>('memory.promoteOrRollback', { action, targetId });
    } catch {
      return { ok: false, supported: false };
    }
  }

  async toggleRoutine(routineId: string, enabled: boolean): Promise<void> {
    await this.fallback.toggleRoutine(routineId, enabled);
    if (this._live) await this.rpc('routines.toggle', { routineId, enabled }).catch(() => {});
  }

  async runRoutineNow(routineId: string, title: string, kind = ''): Promise<{ ok: boolean; entry: QuietInboxEntry; quietInbox: QuietInboxEntry[] }> {
    if (!this._live) {
      const entry: QuietInboxEntry = {
        id: `inb-demo-${Date.now()}`,
        routineId,
        title,
        timestamp: new Date().toTimeString().slice(0, 5),
        summary: `Demo run logged for ${title}. Start ./ryle daemon for live verification.`,
        badge: 'Demo',
      };
      return { ok: true, entry, quietInbox: [entry] };
    }
    return this.rpc('routines.runNow', { routineId, title, kind });
  }

  async pickDirectory(): Promise<{ ok: boolean; cancelled?: boolean; path?: string; name?: string; reason?: string }> {
    if (!this._live) return { ok: false, cancelled: true, reason: 'Start ./ryle daemon to use native folder picker.' };
    return this.rpc('fs.pickDirectory', {});
  }

  async pullOllamaModel(model: string): Promise<{
    ok: boolean;
    model: string;
    status: string;
    models: string[];
    completedBytes?: number | null;
    totalBytes?: number | null;
  }> {
    if (!this._live) {
      return {
        ok: false,
        model,
        status: 'Start ./ryle daemon to pull Ollama models.',
        models: [],
        completedBytes: null,
        totalBytes: null,
      };
    }
    return this.rpc('ollama.pullModel', { model });
  }

  async probeMcp(
    transport: 'stdio' | 'http',
    name: string,
    endpoint: string,
    save = false,
    workspaceId = 'ws-acme',
    approveDiscovery = false,
    tokenSecretKey = ''
  ): Promise<{ ok: boolean; reachable: boolean; contacted?: boolean; saved?: boolean; status: string; note: string }> {
    if (!this._live) {
      return {
        ok: false,
        reachable: false,
        contacted: false,
        saved: false,
        status: 'offline',
        note: 'Not checked: start ./ryle daemon to validate MCP endpoints.',
      };
    }
    return this.rpc('mcp.probe', {
      transport,
      name,
      endpoint,
      save,
      workspaceId,
      approveDiscovery,
      ...(tokenSecretKey ? { tokenSecretKey } : {}),
    });
  }

  async listMcpTools(
    workspaceId: string,
    transport: 'stdio' | 'http',
    endpoint: string,
    tokenSecretKey = ''
  ): Promise<{
    ok: boolean;
    status: string;
    note: string;
    tools: Array<{ name: string; description: string; hygieneStatus: string; quarantined: boolean }>;
  }> {
    if (!this._live) {
      return { ok: false, status: 'offline', note: 'Start ./ryle daemon to discover live MCP tools.', tools: [] };
    }
    return this.rpc('mcp.listTools', {
      workspaceId,
      transport,
      endpoint,
      ...(tokenSecretKey ? { tokenSecretKey } : {}),
    });
  }

  async saveMcpGrant(params: {
    workspaceId: string;
    name: string;
    transport?: 'stdio' | 'http';
    endpoint?: string;
    capability?: CapabilityLevel;
    allowedTools?: string[];
    tokenSecretKey?: string | null;
    approveDiscovery?: boolean;
    expectedRev?: number;
  }): Promise<{
    ok: boolean;
    grant?: McpGrantInfo;
    serverChanged?: boolean;
    voidedProposals?: number;
    error?: string;
  }> {
    if (!this._live) return { ok: false, error: 'Daemon offline.' };
    try {
      return await this.rpc('mcp.saveGrant', params);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Save MCP grant failed.' };
    }
  }

  async deleteMcpGrant(
    workspaceId: string,
    name: string,
    expectedRev?: number
  ): Promise<{
    ok: boolean;
    name: string;
    removed: boolean;
    voidedProposals: number;
    usedBy: McpGrantUseInfo[];
    error?: string;
  }> {
    if (!this._live) return { ok: false, name, removed: false, voidedProposals: 0, usedBy: [], error: 'Daemon offline.' };
    try {
      return await this.rpc('mcp.deleteGrant', {
        workspaceId,
        name,
        ...(expectedRev !== undefined ? { expectedRev } : {}),
      });
    } catch (err) {
      return {
        ok: false,
        name,
        removed: false,
        voidedProposals: 0,
        usedBy: [],
        error: err instanceof Error ? err.message : 'Delete MCP grant failed.',
      };
    }
  }

  async listMcpGrants(workspaceId: string): Promise<{
    ok: boolean;
    grants: McpGrantInfo[];
    stats: Record<string, { allow: number; deny: number }>;
    builtInCapabilities: BuiltInCapabilityInfo[];
    staleBindings: Array<{ harnessId: string; serverName: string; toolName: string }>;
    error?: string;
  }> {
    if (!this._live) {
      return { ok: false, grants: [], stats: {}, builtInCapabilities: [], staleBindings: [], error: 'Daemon offline.' };
    }
    try {
      const res = await this.rpc<{
        ok: boolean;
        grants: McpGrantInfo[];
        stats: Record<string, { allow: number; deny: number }>;
        builtInCapabilities?: BuiltInCapabilityInfo[];
        staleBindings?: Array<{ harnessId: string; serverName: string; toolName: string }>;
      }>('mcp.listGrants', { workspaceId });
      return {
        ok: res.ok,
        grants: res.grants ?? [],
        stats: res.stats ?? {},
        builtInCapabilities: res.builtInCapabilities ?? [],
        staleBindings: res.staleBindings ?? [],
      };
    } catch (err) {
      return {
        ok: false,
        grants: [],
        stats: {},
        builtInCapabilities: [],
        staleBindings: [],
        error: err instanceof Error ? err.message : 'Failed to load MCP grants.',
      };
    }
  }

  async callMcpTool(params: {
    workspaceId: string;
    serverName: string;
    toolName: string;
    arguments?: Record<string, unknown>;
    actionId?: string;
  }): Promise<McpCallResult> {
    if (!this._live) {
      return {
        ok: false,
        allowed: false,
        status: 'offline',
        output: '',
        note: 'Start ./ryle daemon to execute allowlisted MCP tools.',
      };
    }
    const payload: Record<string, unknown> = {
      workspaceId: params.workspaceId,
      serverName: params.serverName,
      toolName: params.toolName,
      arguments: params.arguments ?? {},
    };
    if (params.actionId) payload.actionId = params.actionId;
    return this.rpc<McpCallResult>('mcp.callTool', payload);
  }

  async applyWorkspaceEdit(params: {
    workspaceId: string;
    workspacePath: string;
    relPath: string;
    find?: string | null;
    replace?: string | null;
    newContent?: string | null;
    expectedBaseSha256?: string;
  }): Promise<{
    ok: boolean;
    applied: boolean;
    relPath: string;
    baseSha256?: string;
    afterSha256?: string;
    linesAdded?: number;
    linesRemoved?: number;
    diffPreview?: string;
    note: string;
  }> {
    if (!this._live) {
      return { ok: false, applied: false, relPath: params.relPath, note: 'Start ./ryle daemon to apply workspace edits.' };
    }
    return this.rpc('fs.applyEdit', params);
  }

  async rejectAction(params: {
    workspaceId: string;
    actionId: string;
    kind: 'file_edit' | 'mcp_call';
    target: string;
  }): Promise<{ ok: boolean }> {
    if (!this._live) return { ok: true };
    try {
      return await this.rpc<{ ok: boolean }>('action.reject', params);
    } catch {
      return { ok: false };
    }
  }

  async listWallpapers(): Promise<Array<{ id: string; name: string; dataUrl: string; bytes: number }>> {
    if (!this._live) return [];
    try {
      const res = await this.rpc<{ ok: boolean; wallpapers: Array<{ id: string; name: string; dataUrl: string; bytes: number }> }>('wallpapers.list', {});
      return res.wallpapers ?? [];
    } catch {
      return [];
    }
  }

  async saveWallpaper(name: string, dataUrl: string): Promise<{ id: string; name: string; dataUrl: string; bytes: number } | null> {
    if (!this._live) return null;
    const res = await this.rpc<{ ok: boolean; wallpaper: { id: string; name: string; dataUrl: string; bytes: number } }>('wallpapers.save', { name, dataUrl });
    return res.wallpaper ?? null;
  }

  async deleteWallpaper(id: string): Promise<void> {
    if (!this._live) return;
    await this.rpc('wallpapers.delete', { id }).catch(() => {});
  }

  async saveEvalCase(params: {
    workspaceId: string;
    caseId?: string;
    promptSummary: string;
    escalated?: boolean;
    baselinePassed?: boolean;
    candidatePassed?: boolean;
  }): Promise<{ ok: boolean; caseCount: number; provenance: string }> {
    if (!this._live) {
      return { ok: true, caseCount: 1, provenance: 'demo' };
    }
    return this.rpc('evals.saveCase', params);
  }

  async detectFriction(autoDraft = true): Promise<{
    ok: boolean;
    scannedChats: number;
    escalationRate: number;
    deniedEvents: number;
    findings: Array<{ code: string; title: string; rationale: string }>;
    drafted: Array<{ id: string; title: string }>;
  }> {
    if (!this._live) {
      return { ok: false, scannedChats: 0, escalationRate: 0, deniedEvents: 0, findings: [], drafted: [] };
    }
    return this.rpc('memory.detectFriction', { autoDraft });
  }

  async meshStatus(): Promise<{
    ok: boolean;
    installed: boolean;
    running: boolean;
    selfIp: string | null;
    tailnetName: string | null;
    onlinePeers: Array<{ hostName: string; ip: string; os: string }>;
    remotePeer?: Record<string, unknown> | null;
  }> {
    if (!this._live) {
      return { ok: false, installed: false, running: false, selfIp: null, tailnetName: null, onlinePeers: [] };
    }
    return this.rpc('mesh.status', {});
  }

  async setMeshRemotePeer(peerUrl: string, enabled: boolean): Promise<{ ok: boolean }> {
    if (!this._live) return { ok: false };
    return this.rpc('mesh.setRemotePeer', { peerUrl, enabled });
  }

  async startOAuthPkce(params: {
    workspaceId: string;
    provider: string;
    clientId: string;
    authEndpoint: string;
    scope?: string;
  }): Promise<{ ok: boolean; sessionId: string; authorizeUrl: string; redirectUri: string }> {
    return this.rpc('oauth.startPkce', params);
  }

  async getSettings(): Promise<{
    ok: boolean;
    realm: RealmId;
    profileDir: string;
    spendCapNeedsSelection?: boolean;
    settings: RealmSettings;
  }> {
    const defaults: RealmSettings = {
      executeLiveCli: false,
      dailySpendCapUsd: -1.0,
      escalationStopRulePct: 40,
      swarmMaxConcurrency: 3,
      swarmWritePosture: 'write_gated',
      swarmCrossFamilyReview: true,
      swarmAutoPauseOnFailure: true,
      hygieneMode: 'strict',
      mcpDefaultCapability: 'disabled',
      shadowRequireWorkspaceReplay: false,
      autoIngestAttachments: true,
      ocrPreference: 'auto',
      voiceEngine: 'macos-dictation',
    };
    if (!this._live) {
      return { ok: false, realm: this.realm, profileDir: `~/.ryle/profiles/${this.realm}`, spendCapNeedsSelection: false, settings: defaults };
    }
    return this.rpc('settings.get', {});
  }

  async saveSettings(patch: Partial<RealmSettings>): Promise<{ ok: boolean; settings: RealmSettings }> {
    if (!this._live) {
      const cur = await this.getSettings();
      return { ok: false, settings: { ...cur.settings, ...patch } };
    }
    return this.rpc('settings.save', { settings: patch });
  }

  private emptyCounts(): ClassifierCounts {
    return { rawN: 0, excludedN: 0, trainN: 0, calibrationN: 0, auditN: 0, byClass: {} };
  }

  async classifierStatus(workspaceId: string): Promise<ClassifierStatus> {
    const fallback = (reason: string): ClassifierStatus => ({
      ok: false,
      realm: this.realm,
      workspaceId,
      status: 'unavailable',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      engine: 'off',
      mode: 'shadow',
      minConfidence: 0.7,
      minMargin: 0.1,
      engines: [
        { id: 'off', available: true, modelTag: null, reason: null },
        { id: 'embed-prototype', available: false, modelTag: 'nomic-embed-text', reason },
        { id: 'qwen-single-token', available: false, modelTag: 'qwen2.5:0.5b', reason },
        { id: 'jev-cloud', available: false, modelTag: null, reason: 'Optional cloud classifier not enabled' },
      ],
      headId: null,
      modelDigest: null,
      labelOrder: ['escalate', 'local_pass'],
      suiteSha256: null,
      trainedAt: null,
      sampleCount: 0,
      requiredSampleCount: 250,
      counts: this.emptyCounts(),
      labelSources: {},
      valBrier: null,
      valEce: null,
      valAccuracy: null,
      keyBackend: 'ephemeral',
      invalidationReason: null,
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<ClassifierStatus>('classifier.status', { workspaceId });
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'classifier.status unavailable');
    }
  }

  async classifierClassify(params: {
    workspaceId: string;
    prompt: string;
    kind: 'choice' | 'score' | 'bool';
    question?: string;
    options?: string[];
    levels?: string[];
    levelValues?: number[];
    engine?: ClassifierEngine;
  }): Promise<ClassifyResult> {
    const fallback = (reason: string): ClassifyResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'unavailable',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      kind: params.kind,
      engine: params.engine ?? 'off',
      headId: null,
      value: null,
      labelOrder: params.options ?? ['false', 'true'],
      rawScores: null,
      probs: null,
      confidence: null,
      margin: null,
      pTrue: null,
      expectedRank: null,
      expectedValue: null,
      calibrated: false,
      abstained: true,
      probabilityScope: null,
      fallbackUsed: true,
      fallbackReason: 'engine_unavailable',
      latencyMs: 0,
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<ClassifyResult>('classifier.classify', params);
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'classifier.classify unavailable');
    }
  }

  async classifierCalibrate(params: {
    workspaceId: string;
    windowDays?: number;
    lambdaUsdPerMs?: string;
    latencyBudgetMs?: number;
  }): Promise<CalibrateResult> {
    const fallback = (reason: string): CalibrateResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'insufficient_data',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      candidateId: null,
      previousHeadId: null,
      promoted: false,
      counts: this.emptyCounts(),
      suiteSha256: null,
      splitSha256: null,
      thresholds: { minConfidence: 0.7, minMargin: 0.1 },
      valBrier: null,
      valEce: null,
      valAccuracy: null,
      baselineBrier: null,
      baselines: [],
      bins: [],
      coverage: null,
      newFailureCount: null,
      safetyRegressionCount: null,
      economics: null,
      p316ProjectedDeltaUsd: null,
      failedGates: ['daemon_unavailable'],
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<CalibrateResult>('classifier.calibrate', params);
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'classifier.calibrate unavailable');
    }
  }

  async classifierBenchmark(params: {
    workspaceId: string;
    engines: Array<'rules-only' | ClassifierEngine>;
    windowDays?: number;
  }): Promise<BenchmarkResult> {
    const fallback = (reason: string): BenchmarkResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'insufficient_data',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      cohortId: null,
      counts: this.emptyCounts(),
      arms: [],
      frontier: [],
      excludedCounts: {},
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<BenchmarkResult>('classifier.benchmark', params);
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'classifier.benchmark unavailable');
    }
  }

  async routingDryRun(params: {
    workspaceId: string;
    prompt: string;
    modelMode?: 'auto' | 'manual';
    modelId?: string;
    fastLane?: boolean;
    hasAttachment?: boolean;
  }): Promise<DryRunResult> {
    const fallback = (reason: string): DryRunResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'unavailable',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      hygiene: { status: 'clean', codes: [] },
      rules: { harnessId: 'har-coder', modelId: 'local-ollama', matchedRule: 'offline-preview' },
      classifier: null,
      selected: null,
      rungs: [
        { role: 'primary', modelId: 'local-ollama', family: 'local', readiness: 'offline', checkedAt: null },
        { role: 'backup', modelId: 'claude-opus-5-6', family: 'anthropic', readiness: 'offline', checkedAt: null },
      ],
      preselectedFrontier: false,
      wouldDispatch: false,
      blockedBy: ['daemon_offline'],
      fallbackReason: 'engine_unavailable',
      estimatedCostRangeUsd: null,
      costSource: null,
      priceRev: null,
      tokenAssumptions: null,
      rangeBasis: null,
      policyRev: 'offline',
      routeLatencyMs: 0,
      classifierLatencyMs: null,
      matchedTrigger: null,
      familyChecks: [],
      activeBoundTools: [],
      disabledHarnessesSkipped: [],
      plainSummary: reason,
    });
    if (!this._live) return fallback('Daemon offline: start ./ryle daemon for live route dry-run');
    try {
      return await this.rpc<DryRunResult>('routing.dryRun', params);
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'routing.dryRun unavailable');
    }
  }

  async routingHarnessTelemetry(params: {
    workspaceId: string;
    windowDays?: number;
  }): Promise<HarnessTelemetryResult> {
    const windowDays = params.windowDays ?? 30;
    const fallback = (reason: string): HarnessTelemetryResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'unavailable',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      windowDays,
      totalRuns: 0,
      harnesses: [],
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<HarnessTelemetryResult>('routing.harnessTelemetry', {
        workspaceId: params.workspaceId,
        windowDays,
      });
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'routing.harnessTelemetry unavailable');
    }
  }

  async routingParetoMap(params: {
    workspaceId: string;
    windowDays?: number;
    groupBy?: 'model' | 'harness';
  }): Promise<ParetoResult> {
    const windowDays = params.windowDays ?? 30;
    const fallback = (reason: string): ParetoResult => ({
      ok: false,
      realm: this.realm,
      workspaceId: params.workspaceId,
      status: 'insufficient_data',
      reason,
      taskId: 'local_pass_v1',
      taskRev: 1,
      cohortId: null,
      windowDays,
      points: [],
      unmatched: [],
    });
    if (!this._live) return fallback('Daemon offline');
    try {
      return await this.rpc<ParetoResult>('routing.paretoMap', {
        workspaceId: params.workspaceId,
        windowDays,
        groupBy: params.groupBy ?? 'model',
      });
    } catch (err) {
      return fallback(err instanceof Error ? err.message : 'routing.paretoMap unavailable');
    }
  }
}

export const liveRyleClient = new LiveRyleClient();
