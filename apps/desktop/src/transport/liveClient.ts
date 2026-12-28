import { MockRyleClient } from './mockClient.ts';
import type {
  BootstrapPayload,
  CapabilityLevel,
  ChatTurn,
  ConnectorItem,
  EffortLevel,
  EvalSuiteVersion,
  LiveMemoryFact,
  LiveMemorySnapshot,
  LiveRefinementEntry,
  PersistedChatThread,
  QuietInboxEntry,
  RealmId,
  RealmSettings,
  ResearchDoc,
  ResearchQueryResult,
  RoutineItem,
  RyleTransport,
  SavedHarnessConfig,
  ShieldCheck,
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
  running?: boolean;
  models?: string[];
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
          workspaces?: Workspace[];
        };
      }>('session.bootstrap', { realm });

      this._live = true;
      this._wasEverLive = true;
      this._defaultWorkspacePath = live.defaultWorkspacePath || '';
      const installedSet = new Set(live.installedPacks ?? []);
      const favMap = live.uiState?.favicons ?? {};
      const extraRoutines = Array.isArray(live.uiState?.customRoutines) ? live.uiState!.customRoutines! : [];
      const extraConnectors = Array.isArray(live.uiState?.customConnectors) ? live.uiState!.customConnectors! : [];
      const savedHarnesses = Array.isArray(live.uiState?.activeHarnesses) ? live.uiState!.activeHarnesses : undefined;
      const savedWorkspaces = Array.isArray(live.uiState?.workspaces) ? live.uiState!.workspaces : [];
      const quietInbox = Array.isArray(live.quietInbox) ? live.quietInbox : undefined;

      const catalogPacks = Array.isArray(live.marketCatalog) ? live.marketCatalog : [];
      const existingIds = new Set(base.marketPacks.map((p) => p.id));
      const mergedPacks = [...base.marketPacks, ...catalogPacks.filter((p) => !existingIds.has(p.id))];

      const existingWsIds = new Set(base.workspaces.map((w) => w.id));
      const mergedWorkspaces = [
        ...base.workspaces,
        ...savedWorkspaces.filter((w) => w && w.id && !existingWsIds.has(w.id)),
      ].map((w) => (favMap[w.id] ? { ...w, favicon: favMap[w.id] } : w));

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
        marketPacks: mergedPacks.map((p) =>
          installedSet.has(p.id) ? { ...p, installed: true } : p
        ),
        routines: [...extraRoutines, ...base.routines].map((r) =>
          typeof live.routines?.[r.id] === 'boolean' ? { ...r, enabled: live.routines[r.id] } : r
        ),
        savedHarnesses,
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
      return await this.rpc<ChatTurn>('chat.send', params, params.realm);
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
      requestSent = true;
      const res = await fetch(`${url}/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...params, realm: targetRealm }),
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

  async probeClis(): Promise<Record<string, CliProbeInfo> | null> {
    if (!this._live) return null;
    try {
      const res = await this.rpc<{ clis: Record<string, CliProbeInfo> }>('cli.probe', {});
      return res.clis;
    } catch {
      return null;
    }
  }

  async saveUiState(key: 'favicons' | 'activeHarnesses' | 'customRoutines' | 'customConnectors' | 'workspaces', value: unknown): Promise<void> {
    if (!this._live) return;
    await this.rpc('state.save', { key, value }).catch(() => {});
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

  async installMarketPack(
    packId: string,
    manifestText?: string
  ): Promise<{
    sha256Verified: boolean;
    hygienePassed: boolean;
    sha256?: string;
    installed?: boolean;
    publisherStatus?: string;
    enabled?: boolean;
    receiptPath?: string | null;
  }> {
    if (!this._live) return this.fallback.installMarketPack(packId);
    try {
      return await this.rpc<{
        sha256Verified: boolean;
        hygienePassed: boolean;
        sha256?: string;
        installed?: boolean;
        publisherStatus?: string;
        enabled?: boolean;
        receiptPath?: string | null;
      }>('market.installPack', { packId, ...(manifestText ? { manifestText } : {}) });
    } catch {
      return this.fallback.installMarketPack(packId);
    }
  }

  async ingestResearchDocument(params: {
    workspaceId: string;
    topicId: string;
    docId: string;
    title: string;
    stratum: string;
    text: string;
  }): Promise<{ status: string; chunkCount?: number; codes?: string[]; embeddingModel?: string | null; source: 'daemon' | 'demo' }> {
    if (!this._live) return { status: 'demo', chunkCount: 1, source: 'demo' };
    return this.rpc('research.ingestDocument', params);
  }

  async ingestResearchFile(params: {
    workspaceId: string;
    topicId: string;
    fileName: string;
    fileBase64: string;
    title?: string;
    stratum?: string;
  }): Promise<{
    status: string;
    docId?: string;
    chunkCount?: number;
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
    retrievalMode: 'hybrid' | 'intent' | 'keyword'
  ): Promise<ResearchQueryResult> {
    if (!this._live && !this._wasEverLive) {
      const demoHits = await this.fallback.queryResearchTopic(topicId, query, retrievalMode);
      return { status: 'demo', source: 'demo', realm: this.realm, hits: demoHits };
    }
    try {
      const res = await this.rpc<{
        status: 'ok' | 'unconfigured' | 'unavailable' | 'embedding_mismatch';
        reason?: string;
        modeUsed?: string;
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
          start_char: number;
          end_char: number;
          text: string;
          relevanceScore: number;
          verified?: boolean;
          docRevision?: string;
          partial?: boolean;
          ocrEngine?: string | null;
        }>;
      }>('research.queryTopic', { workspaceId, topicId, query, retrievalMode });

      const fallbackReason =
        res.reason ||
        (res.embeddingMismatch
          ? `Embedding revision mismatch (pinned ${res.pinnedEmbeddingModel ?? 'unknown'}, active ${res.embeddingModel ?? 'unknown'}); fell back to keyword search.`
          : undefined);

      return {
        status: res.status,
        source: 'daemon',
        reason: fallbackReason,
        modeUsed: res.modeUsed,
        embeddingsConfigured: res.embeddingsConfigured,
        embeddingModel: res.embeddingModel,
        pinnedEmbeddingModel: res.pinnedEmbeddingModel,
        embeddingMismatch: Boolean(res.embeddingMismatch),
        realm: res.realm ?? this.realm,
        hits: (res.hits ?? []).map((h) => ({
          id: `${h.docId}:${h.docRevision ?? 'cur'}:${h.start_char}`,
          docId: h.docId,
          title: h.title,
          stratum: h.stratum,
          topicId: h.topicId,
          yearOrDate: `p.${h.page}`,
          verifiedQuote: h.text,
          citationRef: `Page ${h.page} [${h.start_char}:${h.end_char}]${h.docRevision ? ` · rev ${h.docRevision}` : ''} · ${h.verified ? 'Matches extracted text' : 'Unverified'}`,
          relevanceScore: Math.min(1, Math.max(0.01, Number(h.relevanceScore) || 0.5)),
          verified: Boolean(h.verified),
          docRevision: h.docRevision,
          page: h.page,
          startChar: h.start_char,
          endChar: h.end_char,
          partial: Boolean(h.partial),
          ocrEngine: h.ocrEngine ?? null,
        })),
      };
    } catch {
      return {
        status: 'unavailable',
        source: 'daemon',
        reason: 'Daemon retrieval request failed.',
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

  async pullOllamaModel(model: string): Promise<{ ok: boolean; model: string; status: string; models: string[] }> {
    if (!this._live) return { ok: false, model, status: 'Start ./ryle daemon to pull Ollama models.', models: [] };
    return this.rpc('ollama.pullModel', { model });
  }

  async probeMcp(
    transport: 'stdio' | 'http',
    name: string,
    endpoint: string,
    save = false,
    workspaceId = 'ws-acme',
    approveDiscovery = false
  ): Promise<{ ok: boolean; reachable: boolean; status: string; note: string }> {
    if (!this._live) {
      return { ok: true, reachable: true, status: 'demo', note: 'Demo mode: start ./ryle daemon for live MCP probe.' };
    }
    return this.rpc('mcp.probe', { transport, name, endpoint, save, workspaceId, approveDiscovery });
  }

  async listMcpTools(
    workspaceId: string,
    transport: 'stdio' | 'http',
    endpoint: string
  ): Promise<{
    ok: boolean;
    status: string;
    note: string;
    tools: Array<{ name: string; description: string; hygieneStatus: string; quarantined: boolean }>;
  }> {
    if (!this._live) {
      return { ok: false, status: 'offline', note: 'Start ./ryle daemon to discover live MCP tools.', tools: [] };
    }
    return this.rpc('mcp.listTools', { workspaceId, transport, endpoint });
  }

  async saveMcpGrant(params: {
    workspaceId: string;
    name: string;
    transport: 'stdio' | 'http';
    endpoint: string;
    capability: CapabilityLevel;
    allowedTools: string[];
  }): Promise<{ ok: boolean }> {
    if (!this._live) return { ok: false };
    return this.rpc('mcp.saveGrant', params);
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
}

export const liveRyleClient = new LiveRyleClient();
