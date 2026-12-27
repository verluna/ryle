import { MockRyleClient } from './mockClient.ts';
import type {
  BootstrapPayload,
  CapabilityLevel,
  ChatTurn,
  ConnectorItem,
  EffortLevel,
  EvalSuiteVersion,
  ProofFinding,
  RealmId,
  ResearchDoc,
  ResearchQueryResult,
  RoutineItem,
  RyleTransport,
  ShieldCheck,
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
  private _defaultWorkspacePath = '';
  private readonly baseUrl: string;

  constructor(baseUrl: string = DAEMON_URL) {
    this.baseUrl = baseUrl;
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

  private async rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.baseUrl}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: { realm: this.realm, ...params } }),
    });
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
        defaultWorkspacePath?: string;
        uiState?: {
          favicons?: Record<string, string>;
          customRoutines?: RoutineItem[];
          customConnectors?: ConnectorItem[];
        };
      }>('session.bootstrap', { realm });

      this._live = true;
      this._defaultWorkspacePath = live.defaultWorkspacePath || '';
      const installedSet = new Set(live.installedPacks ?? []);
      const favMap = live.uiState?.favicons ?? {};
      const extraRoutines = Array.isArray(live.uiState?.customRoutines) ? live.uiState!.customRoutines! : [];
      const extraConnectors = Array.isArray(live.uiState?.customConnectors) ? live.uiState!.customConnectors! : [];

      return {
        ...base,
        realm,
        ollamaDetected: live.ollamaDetected,
        ollamaModels: live.ollamaModels.length ? live.ollamaModels : base.ollamaModels,
        traceChainVerified: live.traceChainVerified,
        traceEntries: live.traceEntries,
        workspaces: base.workspaces.map((w) => (favMap[w.id] ? { ...w, favicon: favMap[w.id] } : w)),
        connectors: [...base.connectors, ...extraConnectors].map((c) =>
          live.capabilities?.[c.id] ? { ...c, capability: live.capabilities[c.id] } : c
        ),
        marketPacks: base.marketPacks.map((p) =>
          installedSet.has(p.id) ? { ...p, installed: true } : p
        ),
        routines: [...extraRoutines, ...base.routines].map((r) =>
          typeof live.routines?.[r.id] === 'boolean' ? { ...r, enabled: live.routines[r.id] } : r
        ),
      };
    } catch {
      this._live = false;
      return base;
    }
  }

  async sendChat(params: {
    workspaceId: string;
    prompt: string;
    modelMode: 'auto' | 'manual';
    modelId: string;
    effort: EffortLevel;
    attachment: { name: string; topicName: string } | null;
    fastLane?: boolean;
  }): Promise<ChatTurn> {
    if (!this._live) return { ...await this.fallback.sendChat(params), source: 'demo' };
    try {
      return { ...await this.rpc<ChatTurn>('chat.send', params), source: 'daemon' };
    } catch {
      return {
        id: crypto.randomUUID(), role: 'assistant', source: 'unavailable',
        timestamp: new Date().toLocaleTimeString(), modelName: 'No response',
        content: 'The daemon did not return a reply. Check its status before trying again.',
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

  async saveUiState(key: 'favicons' | 'activeHarnesses' | 'customRoutines' | 'customConnectors', value: unknown): Promise<void> {
    if (!this._live) return;
    await this.rpc('state.save', { key, value }).catch(() => {});
  }

  async sealSecret(workspaceId: string, key: string, value: string): Promise<void> {
    if (!this._live) return;
    await this.rpc('secrets.set', { workspaceId, key, value });
  }

  async undoHandover(turnId: string): Promise<void> {
    if (this._live) await this.rpc('chat.undoHandover', { turnId }).catch(() => {});
  }

  async steerSwarm(laneId: string, action: 'steer' | 'pause' | 'resume' | 'swap_model', payload: string): Promise<void> {
    if (this._live) await this.rpc('swarm.steer', { laneId, action, payload }).catch(() => {});
  }

  async checkProof(text: string): Promise<ProofFinding | null> {
    if (!this._live) return null;
    return this.rpc<ProofFinding>('proof.check', { text });
  }

  async runEvalSuite(workspaceId: string, suiteVersion: string): Promise<EvalSuiteVersion> {
    if (!this._live) {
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
        casesSource: live.casesSource,
        passRate: Number(live.candidatePassRate.toFixed(1)),
        localRatio: Math.max(0, Math.min(100, Math.round((1 - escRate) * 100))),
        baselinePassRate: Number(live.baselinePassRate.toFixed(1)),
        candidatePassRate: Number(live.candidatePassRate.toFixed(1)),
        passRateDelta: Number(live.passRateDelta.toFixed(1)),
        bootstrap95: live.bootstrap95,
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

  async installMarketPack(packId: string): Promise<{ sha256Verified: boolean; hygienePassed: boolean }> {
    if (!this._live) return this.fallback.installMarketPack(packId);
    try {
      return await this.rpc<{ sha256Verified: boolean; hygienePassed: boolean }>('market.installPack', { packId });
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
  }): Promise<{ status: string; chunkCount?: number; codes?: string[]; source: 'daemon' | 'demo' }> {
    if (!this._live) return { status: 'demo', chunkCount: 1, source: 'demo' };
    return this.rpc('research.ingestDocument', params);
  }

  async queryTopicLive(
    workspaceId: string,
    topicId: string,
    query: string,
    retrievalMode: 'hybrid' | 'intent' | 'keyword'
  ): Promise<ResearchQueryResult> {
    if (!this._live) {
      const demoHits = await this.fallback.queryResearchTopic(topicId, query, retrievalMode);
      return { status: 'demo', source: 'demo', realm: this.realm, hits: demoHits };
    }
    try {
      const res = await this.rpc<{
        status: 'ok' | 'unconfigured' | 'unavailable';
        reason?: string;
        modeUsed?: string;
        embeddingsConfigured?: boolean;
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
        }>;
      }>('research.queryTopic', { workspaceId, topicId, query, retrievalMode });

      return {
        status: res.status,
        source: 'daemon',
        reason: res.reason,
        modeUsed: res.modeUsed,
        embeddingsConfigured: res.embeddingsConfigured,
        realm: res.realm ?? this.realm,
        hits: (res.hits ?? []).map((h) => ({
          id: `${h.docId}:${h.start_char}`,
          title: h.title,
          stratum: h.stratum,
          topicId: h.topicId,
          yearOrDate: `p.${h.page}`,
          verifiedQuote: h.text,
          citationRef: `Page ${h.page} [${h.start_char}:${h.end_char}] · ${h.verified ? 'icm verified' : 'unverified'}`,
          relevanceScore: Math.min(1, Math.max(0.01, Number(h.relevanceScore) || 0.5)),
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

  async promoteOrRollbackMemory(action: 'approve' | 'reject' | 'rollback', targetId: string): Promise<void> {
    if (this._live) await this.rpc('memory.promoteOrRollback', { action, targetId }).catch(() => {});
  }

  async toggleRoutine(routineId: string, enabled: boolean): Promise<void> {
    await this.fallback.toggleRoutine(routineId, enabled);
    if (this._live) await this.rpc('routines.toggle', { routineId, enabled }).catch(() => {});
  }
}

export const liveRyleClient = new LiveRyleClient();
