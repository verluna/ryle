import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_OPTIONS, MockRyleClient } from './mockClient.ts';
import { LiveRyleClient } from './liveClient.ts';
import { formatTurnCost, isPassingTurnStatus, summarizeTurnCosts } from './types.ts';
import { isEpistemicBlock, parseMarkdownBlocks, selectBlocksForDensity, tokenizeInline } from '../utils/chatMarkdown.ts';

test('bootstrap returns locked frontier models and realm workspaces', async () => {
  const client = new MockRyleClient();
  const data = await client.bootstrap('personal');

  assert.equal(data.realm, 'personal');
  assert.ok(data.workspaces.some((w) => w.realm === 'personal'));
  assert.ok(data.workspaces.some((w) => w.realm === 'work'));

  const ids = new Set(MODEL_OPTIONS.map((m) => m.id));
  assert.ok(ids.has('claude-opus-5-6'));
  assert.ok(ids.has('gemini-4-neon'));
  assert.ok(ids.has('gpt-6.3-astra'));
  assert.ok(ids.has('local-ollama'));
});

test('sendChat escalates strictly on high-risk or quant tasks in auto mode', async () => {
  const client = new MockRyleClient();

  const localTurn = await client.sendChat({
    workspaceId: 'ws-acme',
    prompt: 'format readme list',
    modelMode: 'auto',
    modelId: 'auto',
    effort: 'med',
    attachment: null,
  });
  assert.equal(localTurn.brand, 'ollama');
  assert.equal(localTurn.costUsd, 0);
  assert.equal(localTurn.handover, undefined);

  const opusTurn = await client.sendChat({
    workspaceId: 'ws-acme',
    prompt: 'audit checkout race condition',
    modelMode: 'auto',
    modelId: 'auto',
    effort: 'med',
    attachment: null,
  });
  assert.equal(opusTurn.modelId, 'claude-opus-5-6');
  assert.ok(opusTurn.handover);
  assert.equal(opusTurn.handover?.toName, 'Claude Opus 5.6');

  const astraTurn = await client.sendChat({
    workspaceId: 'ws-acme',
    prompt: 'run scientific benchmark on lock throughput',
    modelMode: 'auto',
    modelId: 'auto',
    effort: 'high',
    attachment: null,
  });
  assert.equal(astraTurn.modelId, 'gpt-6.3-astra');
  assert.ok(astraTurn.handover);
});

test('connector capability, market install, research query, and routine toggles work', async () => {
  const client = new MockRyleClient();

  await client.setConnectorCapability('a-slack', 'read_only');
  const receipt = await client.installMarketPack('mk-2');
  assert.deepEqual(receipt, { sha256Verified: true, hygienePassed: true });

  const docs = await client.queryResearchTopic('top-1', 'contribution', 'hybrid');
  assert.ok(docs.length >= 1);

  await client.toggleRoutine('rt-2', true);
  const refreshed = await client.bootstrap('personal');
  assert.equal(refreshed.connectors.find((c) => c.id === 'a-slack')?.capability, 'read_only');
  assert.equal(refreshed.marketPacks.find((p) => p.id === 'mk-2')?.installed, true);
  assert.equal(refreshed.routines.find((r) => r.id === 'rt-2')?.enabled, true);
});

test('LiveRyleClient falls back cleanly to mock when daemon is unreachable', async () => {
  const client = new LiveRyleClient('http://127.0.0.1:1');
  const data = await client.bootstrap('personal');
  assert.equal(client.isLive, false);
  assert.equal(client.mode, 'mock');
  assert.ok(data.workspaces.length >= 1);

  const suite = await client.runEvalSuite('ws-acme', 'v1.2');
  assert.equal(suite.source, 'demo');

  const queryRes = await client.queryTopicLive('ws-acme', 'top-1', 'contribution', 'hybrid');
  assert.equal(queryRes.source, 'demo');
  assert.ok(queryRes.hits.length >= 1);

  const memSnap = await client.listMemory();
  assert.equal(memSnap.source, 'demo');
  assert.equal(memSnap.memoryMdCapBytes, 8192);

  const runRes = await client.runRoutineNow('rt-3', 'Weekly Memory Compaction');
  assert.equal(runRes.ok, true);
  assert.equal(runRes.entry.badge, 'Demo');

  const chats = await client.listChats('ws-acme');
  assert.deepEqual(chats, []);

  const traces = await client.recentTraces(10);
  assert.equal(traces.source, 'demo');

  // CAX-008: sealSecret fails closed when daemon is offline
  const sec = await client.sealSecret('ws-acme', 'API_KEY', 'secret-val');
  assert.equal(sec.ok, false);
  assert.equal(sec.stored, false);
  assert.equal(sec.status, 'unavailable');
});

test('LiveRyleClient never silently falls back to mock on failed live chat.send (CAX-001)', async () => {
  const client = new LiveRyleClient('http://127.0.0.1:1');
  // Simulate an active live session whose GET /health fails before any POST dispatch
  (client as unknown as { _live: boolean })._live = true;
  const reply = await client.sendChat({
    workspaceId: 'ws-acme',
    userTurnId: 'u-drop-1',
    prompt: 'hello live',
    modelMode: 'auto',
    modelId: 'auto',
    effort: 'med',
    attachment: null,
  });
  assert.equal(reply.executionStatus, 'failed');
  assert.equal(reply.dispatched, false);
  assert.equal(reply.costUsd, 0);

  const streamReply = await client.sendChatStream(
    {
      workspaceId: 'ws-acme',
      userTurnId: 'u-drop-2',
      prompt: 'hello stream',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
    },
    () => {}
  );
  assert.equal(streamReply.executionStatus, 'failed');
  assert.equal(streamReply.dispatched, false);
  assert.equal(streamReply.costUsd, 0);
});

test('LiveRyleClient never silently transitions a failed live session into demo mode (CAX-033)', async () => {
  const origFetch = globalThis.fetch;
  let mode: 'live' | 'unauthorized' | 'recovered' = 'live';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-test-1', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (mode === 'unauthorized') {
      return new Response(JSON.stringify({ error: { message: 'unauthorized' } }), { status: 401 });
    }
    if (url.endsWith('/stream')) {
      const turn = {
        id: 't-live-stream',
        role: 'assistant',
        content: 'Recovered live stream',
        timestamp: '12:00',
        modelId: 'local-ollama',
        modelName: 'local-ollama',
        costUsd: 0,
        executionStatus: 'responded',
        dispatched: true,
      };
      const body = `data: ${JSON.stringify({ type: 'delta', text: 'Recovered live stream' })}\n\ndata: ${JSON.stringify({ type: 'done', turn })}\n\n`;
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    const parsed = JSON.parse(String(init?.body || '{}')) as { method?: string };
    if (parsed.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 1,
            capabilities: {},
            installedPacks: [],
            routines: {},
            secretKeys: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          id: 't-live-1',
          role: 'assistant',
          content: 'Live reply',
          timestamp: '12:00',
          modelId: 'local-ollama',
          modelName: 'local-ollama',
          costUsd: null,
          executionStatus: 'responded',
          dispatched: true,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const client = new LiveRyleClient('http://127.0.0.1:17420');
    let mockCalls = 0;
    const fb = (client as unknown as { fallback: MockRyleClient }).fallback;
    const origSend = fb.sendChat.bind(fb);
    fb.sendChat = async (p) => {
      mockCalls += 1;
      return origSend(p);
    };

    // 1. Live connect succeeds
    await client.bootstrap('personal');
    assert.equal(client.isLive, true);

    // 2. 401 disconnects live session
    mode = 'unauthorized';
    const failedFirst = await client.sendChat({
      workspaceId: 'ws-acme',
      prompt: 'trigger 401',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
    });
    assert.equal(failedFirst.executionStatus, 'failed');
    assert.equal(client.isLive, false);

    // 3. Subsequent sendChat and sendChatStream while offline MUST NOT invoke mock fallback
    const offlineChat = await client.sendChat({
      workspaceId: 'ws-acme',
      prompt: 'still offline',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
    });
    assert.equal(offlineChat.executionStatus, 'failed');
    assert.equal(offlineChat.dispatched, false);
    assert.equal(offlineChat.costUsd, null);

    const offlineStream = await client.sendChatStream(
      {
        workspaceId: 'ws-acme',
        prompt: 'still offline stream',
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'med',
        attachment: null,
      },
      () => {}
    );
    assert.equal(offlineStream.executionStatus, 'failed');
    assert.equal(offlineStream.dispatched, false);
    assert.equal(offlineStream.costUsd, null);
    assert.equal(mockCalls, 0);

    // 4. Recovery after reconnect restores live chat & stream
    mode = 'recovered';
    await client.bootstrap('personal');
    assert.equal(client.isLive, true);
    const recoveredStream = await client.sendChatStream(
      {
        workspaceId: 'ws-acme',
        prompt: 'back online',
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'med',
        attachment: null,
      },
      () => {}
    );
    assert.equal(recoveredStream.executionStatus, 'responded');
    assert.equal(mockCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient rejects missing or mismatched daemonId and authRequired=false (CAX-025)', async () => {
  const origFetch = globalThis.fetch;
  let healthPayload: Record<string, unknown> = { ok: true, app: 'ryle-daemon', authRequired: true };
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(healthPayload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const clientMissingId = new LiveRyleClient('http://127.0.0.1:17420');
    (clientMissingId as unknown as { _expectedDaemonId: string })._expectedDaemonId = 'expected-id';
    (clientMissingId as unknown as { _wasEverLive: boolean })._wasEverLive = true;
    await assert.rejects(() => clientMissingId.bootstrap('personal'), /missing or mismatch/i);

    healthPayload = { ok: true, app: 'ryle-daemon', daemonId: 'wrong-id', authRequired: true };
    const clientWrongId = new LiveRyleClient('http://127.0.0.1:17420');
    (clientWrongId as unknown as { _expectedDaemonId: string })._expectedDaemonId = 'expected-id';
    (clientWrongId as unknown as { _wasEverLive: boolean })._wasEverLive = true;
    await assert.rejects(() => clientWrongId.bootstrap('personal'), /missing or mismatch/i);

    healthPayload = { ok: true, app: 'ryle-daemon', daemonId: 'expected-id', authRequired: false };
    const clientNoAuth = new LiveRyleClient('http://127.0.0.1:17420');
    (clientNoAuth as unknown as { _expectedDaemonId: string })._expectedDaemonId = 'expected-id';
    (clientNoAuth as unknown as { _wasEverLive: boolean })._wasEverLive = true;
    await assert.rejects(() => clientNoAuth.bootstrap('personal'), /authentication is not enabled/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('formatTurnCost and summarizeTurnCosts handle null, undefined, zero, positive, and mixed totals (CAX-050)', () => {
  assert.equal(formatTurnCost(null), 'Cost unavailable');
  assert.equal(formatTurnCost(undefined), 'Cost unavailable');
  assert.equal(formatTurnCost(0), '$0.00');
  assert.equal(formatTurnCost(0.0042), '$0.0042');
  assert.equal(formatTurnCost(0.018), '$0.018');

  const mixed = summarizeTurnCosts([
    { role: 'user', costUsd: undefined },
    { role: 'assistant', costUsd: 0.018 },
    { role: 'assistant', costUsd: null },
  ]);
  assert.equal(mixed.totalUsd, 0.018);
  assert.equal(mixed.hasUnknown, true);
  assert.equal(mixed.label, '$0.018+ (incomplete)');

  const allUnknown = summarizeTurnCosts([{ role: 'assistant', costUsd: null }]);
  assert.equal(allUnknown.hasUnknown, true);
  assert.equal(allUnknown.label, 'Cost incomplete');
});

test('sendChatStream preserves partial delta and marks unknown cost when SSE ends without receipt (CAX-001/CAX-027)', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-sse', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/stream')) {
      const partialBody = `data: ${JSON.stringify({ type: 'delta', text: 'Hello' })}\n\n`;
      return new Response(partialBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    throw new Error('simulated disconnect after dispatch');
  }) as typeof fetch;

  try {
    const client = new LiveRyleClient('http://127.0.0.1:17420');
    (client as unknown as { _live: boolean })._live = true;
    (client as unknown as { _wasEverLive: boolean })._wasEverLive = true;

    const deltas: string[] = [];
    const res = await client.sendChatStream(
      {
        workspaceId: 'ws-acme',
        userTurnId: 'u-sse-1',
        prompt: 'say hello',
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'med',
        attachment: null,
      },
      (c) => deltas.push(c)
    );
    assert.deepEqual(deltas, ['Hello']);
    assert.equal(res.content, 'Hello');
    assert.equal(res.executionStatus, 'interrupted');
    assert.equal(res.dispatched, true);
    assert.equal(res.costUsd, null);
    assert.match(res.id, /u-sse-1/);

    // Ambiguous RPC disconnect after dispatch also marks interrupted + null cost
    const rpcDrop = await client.sendChat({
      workspaceId: 'ws-acme',
      userTurnId: 'u-rpc-1',
      prompt: 'dropped rpc',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
    });
    assert.equal(rpcDrop.executionStatus, 'interrupted');
    assert.equal(rpcDrop.dispatched, true);
    assert.equal(rpcDrop.costUsd, null);
    assert.match(rpcDrop.id, /u-rpc-1/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient exposes embeddingMismatch reason, preserves docRevision, and flags offline saveSettings ok=false (CAX-037/039/051)', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const saveOffline = await offline.saveSettings({ escalationStopRulePct: 25 });
  assert.equal(saveOffline.ok, false);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-rag', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          status: 'ok',
          modeUsed: 'keyword',
          embeddingsConfigured: true,
          embeddingModel: 'nomic-embed-text:latest@sha256:bbbb',
          pinnedEmbeddingModel: 'nomic-embed-text:latest@sha256:aaaa',
          embeddingMismatch: true,
          realm: 'personal',
          hits: [
            {
              topicId: 't1',
              docId: 'd1',
              title: 'Spec',
              stratum: 'your-docs',
              page: 1,
              start_char: 0,
              end_char: 10,
              text: 'Exact span',
              relevanceScore: 0.9,
              verified: true,
              docRevision: 'abc123def456',
              partial: true,
              ocrEngine: 'apple-vision',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const qr = await live.queryTopicLive('ws-acme', 't1', 'Exact', 'hybrid');
    assert.equal(qr.embeddingMismatch, true);
    assert.match(qr.reason ?? '', /mismatch/i);
    assert.equal(qr.hits[0]?.docRevision, 'abc123def456');
    assert.equal(qr.hits[0]?.partial, true);
    assert.equal(qr.hits[0]?.ocrEngine, 'apple-vision');
    assert.match(qr.hits[0]?.citationRef ?? '', /rev abc123def456/);
    assert.match(qr.hits[0]?.citationRef ?? '', /Matches extracted text/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Failed GET /health issues zero POSTs with dispatched=false, and interrupted turns cannot pass (CAX-001/CAX-027)', async () => {
  const origFetch = globalThis.fetch;
  let postCount = 0;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    if ((init?.method || 'GET').toUpperCase() === 'POST') {
      postCount += 1;
    }
    return new Response('down', { status: 503 });
  }) as typeof fetch;

  try {
    const client = new LiveRyleClient('http://127.0.0.1:17420');
    (client as unknown as { _live: boolean })._live = true;
    (client as unknown as { _wasEverLive: boolean })._wasEverLive = true;

    const r1 = await client.sendChat({
      workspaceId: 'ws-acme',
      userTurnId: 'u-h1',
      prompt: 'test health fail',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
    });
    assert.equal(postCount, 0);
    assert.equal(r1.dispatched, false);
    assert.equal(r1.executionStatus, 'failed');
    assert.equal(r1.costUsd, 0);

    const r2 = await client.sendChatStream(
      {
        workspaceId: 'ws-acme',
        userTurnId: 'u-h2',
        prompt: 'test health fail stream',
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'med',
        attachment: null,
      },
      () => {}
    );
    assert.equal(postCount, 0);
    assert.equal(r2.dispatched, false);
    assert.equal(r2.executionStatus, 'failed');
    assert.equal(r2.costUsd, 0);

    assert.equal(isPassingTurnStatus('interrupted'), false);
    assert.equal(isPassingTurnStatus('failed'), false);
    assert.equal(isPassingTurnStatus('pending'), false);
    assert.equal(isPassingTurnStatus('responded'), true);
    assert.equal(isPassingTurnStatus('completed'), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Malformed HTTP 200 health bodies (empty, invalid JSON, null) issue zero POSTs with dispatched=false (CAX-001/CAX-027)', async () => {
  const origFetch = globalThis.fetch;
  for (const body of ['', '{bad-json', 'null']) {
    let postCount = 0;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      if ((init?.method || 'GET').toUpperCase() === 'POST') {
        postCount += 1;
      }
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    try {
      const client = new LiveRyleClient('http://127.0.0.1:17420');
      (client as unknown as { _live: boolean })._live = true;
      (client as unknown as { _wasEverLive: boolean })._wasEverLive = true;

      const r1 = await client.sendChat({
        workspaceId: 'ws-acme',
        userTurnId: 'u-mal-1',
        prompt: 'test malformed health',
        modelMode: 'auto',
        modelId: 'auto',
        effort: 'med',
        attachment: null,
      });
      assert.equal(postCount, 0);
      assert.equal(r1.dispatched, false);
      assert.equal(r1.executionStatus, 'failed');
      assert.equal(r1.costUsd, 0);

      const r2 = await client.sendChatStream(
        {
          workspaceId: 'ws-acme',
          userTurnId: 'u-mal-2',
          prompt: 'test malformed health stream',
          modelMode: 'auto',
          modelId: 'auto',
          effort: 'med',
          attachment: null,
        },
        () => {}
      );
      assert.equal(postCount, 0);
      assert.equal(r2.dispatched, false);
      assert.equal(r2.executionStatus, 'failed');
      assert.equal(r2.costUsd, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  }
});

test('parseMarkdownBlocks renders F-shaped structure safely and keeps streaming tail plain (Phase 1A)', () => {
  const sample = [
    '## Refund Summary',
    '',
    'Annual plans now have 14 days to request a refund.',
    '',
    '- **Window:** 14 calendar days from charge',
    '- **Scope:** Applies to `annual-pro` plans',
    '',
    '```python',
    'def eligible(days: int) -> bool:',
    '    return days <= 14',
    '```',
    '',
    '| Plan | Days |',
    '| --- | --- |',
    '| Annual | 14 |',
  ].join('\n');

  const blocks = parseMarkdownBlocks(sample, false);
  assert.equal(blocks[0]?.type, 'heading');
  assert.equal(blocks[1]?.type, 'paragraph');
  assert.equal(blocks[2]?.type, 'list');
  assert.equal(blocks[3]?.type, 'code');
  assert.equal(blocks[4]?.type, 'table');

  const inline = tokenizeInline('**Window:** 14 days (`annual-pro`) <script>alert(1)</script>');
  assert.equal(inline[0]?.type, 'bold');
  assert.equal(inline[2]?.type, 'code');
  assert.equal(inline[3]?.type, 'text');
  assert.match(inline[3]?.text ?? '', /<script>/);

  // Streaming keeps completed blocks frozen and leaves unfinished tail plain
  const streaming = parseMarkdownBlocks('First completed paragraph.\n\n**Unfinished', true);
  assert.equal(streaming.length, 2);
  assert.equal(streaming[0]?.type, 'paragraph');
  assert.equal(streaming[1]?.type, 'plain');

  // Overview-Detail Brief mode preserves lead signal + epistemic assumptions block
  const withAssumptions = parseMarkdownBlocks(
    'Direct answer up front.\n\n- **Detail:** long supporting bullet\n\nAssumptions: Verified only against local mock.',
    false
  );
  assert.equal(isEpistemicBlock(withAssumptions[2]!), true);
  const brief = selectBlocksForDensity(withAssumptions, 'brief');
  assert.equal(brief.length, 2);
  assert.equal(brief[0]?.type, 'paragraph');
  assert.equal(isEpistemicBlock(brief[1]!), true);
});

test('LiveRyleClient renameChat and getRequestStatus call scoped RPCs (Phase 1)', async () => {
  const origFetch = globalThis.fetch;
  const seenMethods: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-p1', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}')) as { method?: string };
    if (body.method) seenMethods.push(body.method);
    if (body.method === 'chats.rename') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, title: 'Renamed' } }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { ok: true, found: true, status: 'responded', inFlight: false, assistantTurn: { id: 'a1', role: 'assistant', content: 'Recovered', timestamp: '12:00' } },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const client = new LiveRyleClient('http://127.0.0.1:17420');
    (client as unknown as { _live: boolean })._live = true;
    const ren = await client.renameChat('ws-1', 'th-1', 'Renamed');
    assert.equal(ren.ok, true);
    const req = await client.getRequestStatus('ws-1', 'th-1', 'u-1');
    assert.equal(req.found, true);
    assert.equal(req.assistantTurn?.content, 'Recovered');
    assert.deepEqual(seenMethods, ['chats.rename', 'chats.getRequest']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient telemetrySummary returns structured daemon metrics (Phase 3)', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const demoSumm = await offline.telemetrySummary();
  assert.equal(demoSumm.source, 'demo');
  assert.equal(demoSumm.totalRuns, 0);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-p3', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          ok: true,
          realm: 'work',
          windowDays: 30,
          totalRuns: 3,
          completedRuns: 3,
          failedRuns: 0,
          interruptedRuns: 0,
          escalationNumerator: 1,
          escalationDenominator: 2,
          escalationRate: 0.5,
          stopRulePct: 40,
          advisoryTriggered: false,
          medianLatencyMs: 420,
          knownSpendUsd: '0.0180',
          unknownCostCount: 1,
          lastRoute: { modelId: 'claude-opus-5-6', harnessId: 'har-coder:backup', selectionReason: 'cli:claude', status: 'responded', costUsd: 0.018, tsMs: 1234 },
          byHarness: {},
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const summ = await live.telemetrySummary('ws-tel', 30);
    assert.equal(summ.source, 'daemon');
    assert.equal(summ.totalRuns, 3);
    assert.equal(summ.unknownCostCount, 1);
    assert.equal(summ.lastRoute?.modelId, 'claude-opus-5-6');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient listMcpGrants and callMcpTool enforce offline guard and call Ring-0 RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const offGrants = await offline.listMcpGrants('ws-a');
  assert.equal(offGrants.ok, false);
  const offCall = await offline.callMcpTool({ workspaceId: 'ws-a', serverName: 'EchoMCP', toolName: 'safe_echo' });
  assert.equal(offCall.ok, false);
  assert.equal(offCall.status, 'offline');

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-mcp', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'mcp.listGrants') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ok: true,
            grants: [{ name: 'EchoMCP', transport: 'stdio', endpoint: 'python3 m.py', workspaceId: 'ws-a', capability: 'read_only', allowedTools: ['safe_echo'] }],
            stats: { EchoMCP: { allow: 1, deny: 0 } },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        result: { ok: true, allowed: true, status: 'ok', output: 'echo:hi', latencyMs: 12, note: 'ok' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const grants = await live.listMcpGrants('ws-a');
    assert.equal(grants.ok, true);
    assert.equal(grants.grants[0].name, 'EchoMCP');
    const called = await live.callMcpTool({ workspaceId: 'ws-a', serverName: 'EchoMCP', toolName: 'safe_echo', arguments: { msg: 'hi' } });
    assert.equal(called.ok, true);
    assert.equal(called.output, 'echo:hi');
    assert.deepEqual(seen, ['mcp.listGrants', 'mcp.callTool']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient applyWorkspaceEdit and rejectAction guard offline state and call Ring-0 RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const offApply = await offline.applyWorkspaceEdit({
    workspaceId: 'ws-a',
    workspacePath: '/tmp/repo',
    relPath: 'app.py',
    newContent: 'x = 1',
  });
  assert.equal(offApply.ok, false);
  assert.equal(offApply.applied, false);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-edit', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'fs.applyEdit') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, applied: true, relPath: 'app.py', afterSha256: 'abc123', note: 'Applied' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, status: 'rejected' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const applied = await live.applyWorkspaceEdit({
      workspaceId: 'ws-a',
      workspacePath: '/tmp/repo',
      relPath: 'app.py',
      find: 'a',
      replace: 'b',
      expectedBaseSha256: '0000',
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    const rej = await live.rejectAction({ workspaceId: 'ws-a', actionId: 'act-1', kind: 'file_edit', target: 'app.py' });
    assert.equal(rej.ok, true);
    assert.deepEqual(seen, ['fs.applyEdit', 'action.reject']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient paired evals, shootout, and red-team RPCs enforce offline guard and return typed reports', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.listPairedEvalCases('ws-ev')).ok, false);
  assert.equal((await offline.runEvalShootout({ workspaceId: 'ws-ev', baselineModel: 'local-ollama', candidateModel: 'claude-opus-5-6' })).ok, false);
  assert.equal(await offline.runRedTeamBattery('ws-ev'), null);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-ev', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'evals.listPairedCases') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, suiteId: 'ws-ev-paired-v1', cases: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (body.method === 'evals.runShootout') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, workspaceId: 'ws-ev', baselinePassRate: 80, candidatePassRate: 100, crossFamily: true, cases: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { ok: true, realm: 'personal', workspaceId: 'ws-ev', passedCount: 8, totalCount: 8, allCaught: true, durationMs: 5, probes: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    assert.equal((await live.listPairedEvalCases('ws-ev')).ok, true);
    const sh = await live.runEvalShootout({ workspaceId: 'ws-ev', baselineModel: 'local-ollama', candidateModel: 'claude-opus-5-6' });
    assert.equal(sh.ok, true);
    assert.equal(sh.crossFamily, true);
    const rt = await live.runRedTeamBattery('ws-ev');
    assert.equal(rt?.allCaught, true);
    assert.deepEqual(seen, ['evals.listPairedCases', 'evals.runShootout', 'evals.runRedTeam']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient langfuse RPCs enforce offline guard and call Keychain-backed daemon endpoints', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.langfuseStatus('ws-lf')).configured, false);
  assert.equal((await offline.configureLangfuse({ workspaceId: 'ws-lf', host: 'https://cloud.langfuse.com' })).ok, false);
  assert.equal((await offline.pullLangfuseDataset('ws-lf', 'ds')).ok, false);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-lf', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'langfuse.status') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, workspaceId: 'ws-lf', configured: true, enabled: true, host: 'https://cloud.langfuse.com', publicKeyPrefix: 'pk-lf-1234...', mirrorTraces: true, datasetNames: ['prod'] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, imported: 3, quarantinedCount: 0, pushed: 3, note: 'ok' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const st = await live.langfuseStatus('ws-lf');
    assert.equal(st.configured, true);
    const pulled = await live.pullLangfuseDataset('ws-lf', 'prod');
    assert.equal(pulled.imported, 3);
    assert.deepEqual(seen, ['langfuse.status', 'langfuse.pullDataset']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient observability dashboard and tracing RPCs guard offline state and return structured metrics', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal(await offline.obsDashboard({ windowDays: 30 }), null);
  assert.equal((await offline.obsListTraces()).total, 0);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-obs', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'obs.dashboard') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ok: true,
            windowDays: 30,
            availableEnvs: ['default'],
            totalTraces: 4,
            totalObservations: 8,
            totalScores: 4,
            totalTokens: 5000,
            totalCostUsd: '0.0540',
            unknownCostCount: 0,
            tracesByName: [],
            modelCosts: [],
            scoreStats: [],
            tracesByDay: [],
            modelUsageByDay: [],
            consumption: [],
            scoresByDay: [],
            traceLatencyPercentiles: [],
            generationLatencyPercentiles: [],
            observationLatencyPercentiles: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, total: 1, page: 1, pageSize: 25, totalPages: 1, items: [], facets: { envs: [], names: [], models: [] } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const d = await live.obsDashboard({ windowDays: 30 });
    assert.equal(d?.totalTraces, 4);
    const t = await live.obsListTraces({ windowDays: 30 });
    assert.equal(t.total, 1);
    assert.deepEqual(seen, ['obs.dashboard', 'obs.listTraces']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient obsRecommendations and obsApplyRecommendation guard offline state and call policy RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.obsRecommendations({ workspaceId: 'ws-p' })).ok, false);
  assert.equal((await offline.obsApplyRecommendation({ workspaceId: 'ws-p', recommendationId: 'rec-1', settingsPatch: { escalationStopRulePct: 30 } })).ok, false);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-pol', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'obs.recommendations') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ok: true,
            currentSettings: { escalationStopRulePct: 40 },
            recommendations: [
              {
                id: 'rec-p316-tighten',
                category: 'routing',
                severity: 'info',
                title: 'Tighten cap',
                evidence: 'n=8',
                actionLabel: 'Tighten to 30%',
                settingsPatch: { escalationStopRulePct: 30 },
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, recommendationId: 'rec-p316-tighten', settings: { escalationStopRulePct: 30 }, note: 'Applied' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const recs = await live.obsRecommendations({ workspaceId: 'ws-p', windowDays: 30 });
    assert.equal(recs.ok, true);
    assert.equal(recs.recommendations.length, 1);
    const applied = await live.obsApplyRecommendation({
      workspaceId: 'ws-p',
      recommendationId: 'rec-p316-tighten',
      settingsPatch: { escalationStopRulePct: 30 },
    });
    assert.equal(applied.ok, true);
    assert.deepEqual(seen, ['obs.recommendations', 'obs.applyRecommendation']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient runEvalJudge and replayWorkspaceChats guard offline state and call evals RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.runEvalJudge({ workspaceId: 'ws-j', judgeModel: 'claude-opus-5-6' })).ok, false);
  assert.equal((await offline.replayWorkspaceChats({ workspaceId: 'ws-j', baselineModel: 'local-ollama', candidateModel: 'claude-opus-5-6' })).ok, false);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-jr', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'evals.runJudge') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, scoredCount: 2, blockedSameFamilyCount: 1, passRate: 50, cohensKappa: { n: 2, agreement: 1, kappa: 1, note: 'ok' }, items: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, workspaceId: 'ws-j', turnCount: 2, baselineCostUsd: '0.0000', candidateCostUsd: '0.0200', costDeltaUsd: '0.0200', p316Audit: { escalation_rate: 0.5, threshold: 0.4, decision: 'STOP_TIER1_START_TIER2' }, turns: [] } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const j = await live.runEvalJudge({ workspaceId: 'ws-j', judgeModel: 'claude-opus-5-6', rubricId: 'accuracy' });
    assert.equal(j.ok, true);
    assert.equal(j.cohensKappa?.kappa, 1);
    const rp = await live.replayWorkspaceChats({ workspaceId: 'ws-j', baselineModel: 'local-ollama', candidateModel: 'claude-opus-5-6', judgeModel: 'gemini-4-neon' });
    assert.equal(rp.ok, true);
    assert.equal(rp.p316Audit?.decision, 'STOP_TIER1_START_TIER2');
    assert.deepEqual(seen, ['evals.runJudge', 'evals.replayChats']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient uninstallMarketPack and importResearchPaper enforce offline guards and call daemon RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.importResearchPaper('ws-p', 'top-1', '2503.18813')).status, 'offline');
  const offUninstall = await offline.uninstallMarketPack('ws-p', 'plain-writing');
  assert.equal(offUninstall.ok, false);
  assert.equal(offUninstall.status, 'offline');

  const seen: Array<{ method: string; params: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-mr', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push({ method: body.method, params: body.params });
    if (body.method === 'market.uninstallPack') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, packId: 'plain-writing', removed: true, deletedCount: 1, kept: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { status: 'indexed', kind: 'arxiv', identifier: '2503.18813', title: 'CaMeL', chunkCount: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const un = await live.uninstallMarketPack('ws-p', 'plain-writing', { confirmModified: true, confirmToken: 'tok-1' });
    assert.equal(un.ok, true);
    if (un.ok) {
      assert.equal(un.removed, true);
      assert.equal(un.deletedCount, 1);
    }
    const imp = await live.importResearchPaper('ws-p', 'top-1', '2503.18813');
    assert.equal(imp.status, 'indexed');
    assert.equal(imp.identifier, '2503.18813');
    assert.deepEqual(seen.map((s) => s.method), ['market.uninstallPack', 'research.importPaper']);
    assert.equal(seen[0].params.workspaceId, 'ws-p');
    assert.equal(seen[0].params.confirmToken, 'tok-1');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient browserAction and transcribeVoice guard offline state and call daemon RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.browserAction({ workspaceId: 'ws-b', action: 'open', url: 'http://127.0.0.1:1420' })).status, 'offline');
  assert.equal((await offline.transcribeVoice({ workspaceId: 'ws-b', audioBase64: 'AA==' })).status, 'offline');

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-bv', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'browser.action') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, status: 'ok', action: 'open', output: '@e1 button "Go"' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, status: 'ok', engine: 'parakeet-mlx', transcript: 'Hello local' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const br = await live.browserAction({ workspaceId: 'ws-b', action: 'open', url: 'http://127.0.0.1:1420' });
    assert.equal(br.ok, true);
    const vc = await live.transcribeVoice({ workspaceId: 'ws-b', audioBase64: 'AA==' });
    assert.equal(vc.ok, true);
    assert.equal(vc.transcript, 'Hello local');
    assert.deepEqual(seen, ['browser.action', 'voice.transcribe']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient verifyMeshPeer and dispatchMeshWorker guard offline state and call mesh RPCs', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.verifyMeshPeer({ peerUrl: 'http://100.64.0.2:17420' })).ok, false);
  assert.equal((await offline.dispatchMeshWorker({ method: 'evals.runRedTeam' })).ok, false);

  const seen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-mesh', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    seen.push(body.method);
    if (body.method === 'mesh.verifyPeer') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true, remotePeer: { identityVerified: true, verifiedDaemonId: 'p-1' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, remoteMethod: 'evals.runRedTeam', peerDaemonId: 'p-1', result: { allCaught: true } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean })._live = true;
    const v = await live.verifyMeshPeer({ peerUrl: 'http://100.64.0.2:17420', peerToken: 'tok' });
    assert.equal(v.ok, true);
    const d = await live.dispatchMeshWorker({ method: 'evals.runRedTeam', params: { workspaceId: 'ws-m' } });
    assert.equal(d.ok, true);
    assert.deepEqual(seen, ['mesh.verifyPeer', 'mesh.dispatch']);
  } finally {
    globalThis.fetch = origFetch;
  }
});


test('LiveRyleClient v1.1 classifier and routing RPCs return honest empty/unavailable fallbacks when offline', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');

  const st = await offline.classifierStatus('ws-acme');
  assert.equal(st.ok, false);
  assert.equal(st.status, 'unavailable');
  assert.equal(st.mode, 'shadow');
  assert.equal(st.sampleCount, 0);
  assert.equal(st.requiredSampleCount, 250);
  assert.equal(st.valBrier, null);
  assert.equal(st.valEce, null);

  const cls = await offline.classifierClassify({ workspaceId: 'ws-acme', prompt: 'test', kind: 'bool' });
  assert.equal(cls.ok, false);
  assert.equal(cls.abstained, true);
  assert.equal(cls.value, null);
  assert.equal(cls.probs, null);

  const cal = await offline.classifierCalibrate({ workspaceId: 'ws-acme', windowDays: 30 });
  assert.equal(cal.ok, false);
  assert.equal(cal.promoted, false);
  assert.equal(cal.status, 'insufficient_data');

  const bench = await offline.classifierBenchmark({ workspaceId: 'ws-acme', engines: ['rules-only', 'embed-prototype'] });
  assert.equal(bench.ok, false);
  assert.equal(bench.status, 'insufficient_data');
  assert.deepEqual(bench.arms, []);

  const dry = await offline.routingDryRun({ workspaceId: 'ws-acme', prompt: 'audit sql lock' });
  assert.equal(dry.ok, false);
  assert.equal(dry.status, 'unavailable');
  assert.equal(dry.wouldDispatch, false);
  assert.equal(dry.estimatedCostRangeUsd, null);
  assert.ok(dry.blockedBy.includes('daemon_offline'));

  const tel = await offline.routingHarnessTelemetry({ workspaceId: 'ws-acme', windowDays: 30 });
  assert.equal(tel.ok, false);
  assert.equal(tel.totalRuns, 0);
  assert.deepEqual(tel.harnesses, []);

  const par = await offline.routingParetoMap({ workspaceId: 'ws-acme', windowDays: 30, groupBy: 'model' });
  assert.equal(par.ok, false);
  assert.equal(par.status, 'insufficient_data');
  assert.deepEqual(par.points, []);
});

test('LiveRyleClient dispatches v1.1 classifier/routing RPCs and forwards actionId on callMcpTool', async () => {
  const seen: Array<{ method: string; params: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-v11', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}')) as { method: string; params: Record<string, unknown> };
    seen.push(body);
    if (body.method === 'routing.dryRun') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ok: true,
            realm: 'personal',
            workspaceId: 'ws-acme',
            status: 'ready',
            reason: null,
            taskId: 'local_pass_v1',
            taskRev: 1,
            hygiene: { status: 'clean', codes: [] },
            rules: { harnessId: 'har-coder', modelId: 'local-ollama', matchedRule: 'default-local' },
            classifier: null,
            selected: { harnessId: 'har-coder', modelId: 'local-ollama', decidedBy: 'rules' },
            rungs: [{ role: 'primary', modelId: 'local-ollama', family: 'local', readiness: 'ready', checkedAt: 1735000000000 }],
            preselectedFrontier: false,
            wouldDispatch: true,
            blockedBy: [],
            fallbackReason: 'engine_off',
            estimatedCostRangeUsd: ['0.0000', '0.0000'],
            costSource: 'local_zero',
            priceRev: 'v1',
            tokenAssumptions: { inputTokens: 40, outputTokens: [100, 400] },
            rangeBasis: 'card_estimate',
            policyRev: 'p1',
            routeLatencyMs: 4,
            classifierLatencyMs: null,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'mcp.callTool') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          result: { ok: true, allowed: true, status: 'ok', output: 'done', note: 'verified' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          result: {
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 5,
            capabilities: {},
            installedPacks: [],
            routines: {},
            secretKeys: [],
            uiState: {
              activeHarnesses: [
                {
                  id: 'har-custom-sql-1',
                  name: 'SQL Migration Guard',
                  category: 'Build',
                  primaryId: 'local-ollama',
                  backupId: 'claude-opus-5-6',
                  arbiterId: 'gpt-6.3-astra',
                  executionMode: 'cli-sub',
                  triggers: ['migration', 'postgres'],
                  workspaceScope: 'ws-acme',
                  boundTools: [{ serverName: 'github', toolName: 'get_pull_request' }],
                  circuitBreaker: {
                    maxRetries: 1,
                    fallbackOnTimeout: false,
                    strictCrossFamily: true,
                    allowCloudFallback: false,
                  },
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const boot = await live.bootstrap('personal');
    assert.equal(boot.savedHarnesses?.length, 1);
    assert.equal(boot.savedHarnesses?.[0].id, 'har-custom-sql-1');
    assert.deepEqual(boot.savedHarnesses?.[0].triggers, ['migration', 'postgres']);
    assert.deepEqual(boot.savedHarnesses?.[0].boundTools, [{ serverName: 'github', toolName: 'get_pull_request' }]);
    assert.equal(boot.savedHarnesses?.[0].circuitBreaker?.allowCloudFallback, false);

    const dry = await live.routingDryRun({ workspaceId: 'ws-acme', prompt: 'format readme' });
    assert.equal(dry.ok, true);
    assert.equal(dry.selected?.modelId, 'local-ollama');
    assert.equal(dry.routeLatencyMs, 4);

    const mcp = await live.callMcpTool({
      workspaceId: 'ws-acme',
      serverName: 'github',
      toolName: 'get_pull_request',
      arguments: { number: 42 },
      actionId: 'act-prop-99',
    });
    assert.equal(mcp.ok, true);

    const mcpCall = seen.find((s) => s.method === 'mcp.callTool');
    assert.equal(mcpCall?.params.actionId, 'act-prop-99');

    await live.savePairedEvalCase({
      workspaceId: 'ws-acme',
      prompt: 'Explain the race condition',
      verifierType: 'not_contains',
      verifierValue: 'Traceback',
      sourceTurnId: 'u-turn-42',
    });
    const pairedCall = seen.find((s) => s.method === 'evals.savePairedCase');
    assert.equal(pairedCall?.params.sourceTurnId, 'u-turn-42');

    await live.classifierCalibrate({
      workspaceId: 'ws-acme',
      windowDays: 30,
      lambdaUsdPerMs: '0',
      latencyBudgetMs: 15000,
    });
    const calCall = seen.find((s) => s.method === 'classifier.calibrate');
    assert.equal(calCall?.params.lambdaUsdPerMs, '0');
    assert.equal(calCall?.params.latencyBudgetMs, 15000);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient Studio v2 surfaces saveUiState errors and parses repoGroups, grant postures, and dryRun summary', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const offSave = await offline.saveUiState('activeHarnesses', []);
  assert.equal(offSave.ok, false);
  assert.match(offSave.error || '', /offline/i);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-sv2', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}')) as { method?: string; params?: Record<string, unknown> };
    if (body.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 5,
            capabilities: {},
            installedPacks: [],
            routines: {},
            secretKeys: [],
            uiState: {
              repoGroups: [{ id: 'grp-1', name: 'Product Web', workspaceIds: ['ws-acme'] }],
              activeHarnesses: [],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'state.save' && body.params?.key === 'activeHarnesses') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -32602, message: 'p183 independent family violation' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'mcp.listGrants') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          result: {
            ok: true,
            grants: [
              {
                name: 'github',
                transport: 'http',
                endpoint: 'https://api.github.com/mcp',
                workspaceId: 'ws-acme',
                capability: 'write_gated',
                allowedTools: ['get_pr'],
                safetyPosture: 'ask_before_write',
                tools: [{ toolName: 'get_pr', safetyPosture: 'ask_before_write' }],
              },
            ],
            stats: {},
            builtInCapabilities: [
              { id: 'fs.applyEdit', label: 'File Edits', startedBy: 'chat_proposal', available: true, reason: null, perHarness: false },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const boot = await live.bootstrap('personal');
    assert.deepEqual(boot.repoGroups, [{ id: 'grp-1', name: 'Product Web', workspaceIds: ['ws-acme'] }]);
    assert.deepEqual(boot.savedHarnesses, []);

    const rejected = await live.saveUiState('activeHarnesses', [{ id: 'har-research' }]);
    assert.equal(rejected.ok, false);
    assert.match(rejected.error || '', /p183/i);

    const grants = await live.listMcpGrants('ws-acme');
    assert.equal(grants.ok, true);
    assert.equal(grants.grants[0].safetyPosture, 'ask_before_write');
    assert.equal(grants.builtInCapabilities.length, 1);
    assert.equal(grants.builtInCapabilities[0].id, 'fs.applyEdit');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient Connections R2 exposes secrets.list, secrets.delete, mcp.deleteGrant, and never merges mock secrets when live', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const offProbe = await offline.probeMcp('http', 'gh', 'https://api.github.com/mcp');
  assert.equal(offProbe.ok, false);
  assert.equal(offProbe.reachable, false);

  const offSecrets = await offline.listSecrets('ws-acme');
  assert.equal(offSecrets.ok, false);
  assert.deepEqual(offSecrets.secrets, []);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-conn2', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}')) as { method?: string; params?: Record<string, unknown> };
    if (body.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 2,
            capabilities: {},
            installedPacks: [],
            routines: {},
            secretKeys: [],
            uiState: {},
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'secrets.list') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          result: {
            ok: true,
            backend: 'macOS Keychain',
            secrets: [{ key: 'NOTION_TOKEN', status: 'stored', updatedAt: '2026-12-29T00:00:00Z', usedBy: [{ kind: 'mcp', name: 'notion' }] }],
            unverifiedCount: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'secrets.delete') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          result: { ok: true, key: 'NOTION_TOKEN', removed: true, status: 'removed', usedBy: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'mcp.deleteGrant') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          result: { ok: true, name: 'notion', removed: true, voidedProposals: 2, usedBy: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const boot = await live.bootstrap('personal');
    assert.deepEqual(boot.envSecrets, []);

    const secList = await live.listSecrets('ws-acme');
    assert.equal(secList.ok, true);
    assert.equal(secList.secrets[0].key, 'NOTION_TOKEN');

    const delSec = await live.deleteSecret('ws-acme', 'NOTION_TOKEN');
    assert.equal(delSec.ok, true);
    assert.equal(delSec.removed, true);

    const delGrant = await live.deleteMcpGrant('ws-acme', 'notion', 3);
    assert.equal(delGrant.ok, true);
    assert.equal(delGrant.voidedProposals, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LiveRyleClient Market Option B, localTools, skills digest approval, and expectedRevision honor strict contracts', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  assert.equal((await offline.listMarketCatalog('ws-acme')).code, 'offline');
  assert.equal((await offline.installMarketStorePack('ws-acme', 'plain-writing')).ok, false);
  assert.equal((await offline.listLocalTools('personal')).ok, false);
  assert.equal((await offline.setSkillEnabled('ws-acme', 'plain-writing', true, { expectedSha256: 'abc' })).status, 'offline');

  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-mkt', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    calls.push({ method: body.method, params: body.params });
    if (body.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            realm: 'personal',
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 2,
            capabilities: {},
            installedPacks: [],
            marketCatalog: [],
            routines: {},
            activeHarnessesRevision: 4,
            uiState: {},
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'localTools.list') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true, tools: [{ id: 'poppler', title: 'Poppler', usedIn: 'research', summary: 'PDF text', found: true, missing: null, files: [], install: ['brew install poppler'], note: null, license: 'GPL', repoUrl: 'https://poppler.freedesktop.org' }], checkedAt: 1234 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'market.catalog') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 3, result: { ok: true, realm: 'personal', workspaceId: 'ws-acme', packs: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'skills.setEnabled') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 4, result: { ok: true, skillId: 'plain-writing', enabled: true, status: 'ok', note: '' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'state.save') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 5, result: { ok: true, key: 'activeHarnesses', activeHarnessesRevision: 5 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const boot = await live.bootstrap('personal');
    assert.deepEqual(boot.marketPacks, []);
    assert.equal(boot.activeHarnessesRevision, 4);

    const lt = await live.listLocalTools('personal');
    assert.equal(lt.ok, true);
    assert.equal(lt.tools[0].id, 'poppler');

    const cat = await live.listMarketCatalog('ws-acme', 'personal');
    assert.equal(cat.ok, true);

    const sk = await live.setSkillEnabled('ws-acme', 'plain-writing', true, { expectedSha256: 'sha-123', realm: 'personal' });
    assert.equal(sk.ok, true);

    const saved = await live.saveUiState('activeHarnesses', [], { expectedRevision: 4, realm: 'personal' });
    assert.equal(saved.ok, true);
    assert.equal(saved.activeHarnessesRevision, 5);

    const skCall = calls.find((c) => c.method === 'skills.setEnabled');
    assert.equal(skCall?.params.expectedSha256, 'sha-123');
    const saveCall = calls.find((c) => c.method === 'state.save');
    assert.equal(saveCall?.params.expectedRevision, 4);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Research R2 RPCs: live bootstrap leaks zero demo docs, sendChat strips client quote fields, and all topic/doc calls dispatch cleanly', async () => {
  const origFetch = globalThis.fetch;
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', daemonId: 'd-res', authRequired: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { method: string; params: Record<string, unknown> };
    calls.push(body);
    if (body.method === 'session.bootstrap') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            realm: 'personal',
            ollamaDetected: true,
            ollamaModels: ['qwen2.5-coder:14b'],
            traceChainVerified: true,
            traceEntries: 1,
            capabilities: {},
            routines: {},
            secretKeys: [],
            activeHarnessesRevision: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'research.listTopics') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          result: {
            ok: true,
            activeEmbeddingModel: 'nomic-embed-text:latest',
            topics: [
              {
                topicId: 't-policy',
                name: 'Refund Policy',
                createdAt: 1700000000,
                docCount: 1,
                chunkCount: 2,
                unembeddedChunks: 0,
                pinnedEmbeddingModel: 'nomic-embed-text:latest',
                embeddingState: 'ready',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'research.queryTopic') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          result: {
            ok: true,
            status: 'ok',
            modeUsed: 'hybrid',
            hits: [
              {
                topicId: 't-policy',
                docId: 'd-1',
                docRevision: 'abcdef123456',
                title: 'Refund Guide',
                stratum: 'your-docs',
                page: 2,
                startChar: 10,
                endChar: 42,
                rank: 1,
                matchedBy: ['keyword', 'meaning'],
                text: 'Refund window is 14 days.',
                verified: true,
                partial: false,
                ocrEngine: null,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'research.getDocument') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          result: {
            ok: true,
            verified: true,
            totalChars: 60,
            offset: 0,
            text: 'Refund window is 14 days.',
            nextOffset: null,
            span: { before: 'Policy: ', quote: 'Refund window is 14 days.', after: ' Applies to annual.', page: 2 },
            document: {
              topicId: 't-policy',
              docId: 'd-1',
              title: 'Refund Guide',
              stratum: 'your-docs',
              docRevision: 'abcdef123456',
              chunkCount: 1,
              pageCount: 2,
              ocrEngine: null,
              partial: false,
              abstractOnly: false,
              indexedAt: 1700000000,
              preview: 'Refund window is 14 days.',
              current: true,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.method === 'chat.send') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          result: {
            id: 't-1',
            role: 'assistant',
            content: '14 days.',
            timestamp: '10:00',
            includedCitations: [],
            rejectedCitations: [],
            research: { status: 'off', topicsSearched: [], skippedTopics: [] },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true, removedDocuments: 0, unlinkedHarnessIds: [], activeHarnessesRevision: 2 } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const boot = await live.bootstrap('personal');
    assert.deepEqual(boot.researchTopics, []);
    assert.deepEqual(boot.researchDocs, []);

    const list = await live.listResearchTopics('ws-acme');
    assert.equal(list.ok, true);
    assert.equal(list.topics[0].topicId, 't-policy');

    const q = await live.queryTopicLive('ws-acme', 't-policy', 'refund', 'hybrid');
    assert.equal(q.status, 'ok');
    assert.equal(q.hits[0].rank, 1);
    assert.deepEqual(q.hits[0].matchedBy, ['keyword', 'meaning']);
    assert.equal(q.hits[0].startChar, 10);
    assert.equal(q.hits[0].endChar, 42);

    const detail = await live.getResearchDocument('ws-acme', 't-policy', 'd-1', {
      docRevision: 'abcdef123456',
      span: { startChar: 10, endChar: 42 },
    });
    assert.equal(detail.verified, true);
    assert.equal(detail.span?.quote, 'Refund window is 14 days.');

    await live.sendChat({
      workspaceId: 'ws-acme',
      prompt: 'What is the refund window?',
      modelMode: 'auto',
      modelId: 'auto',
      effort: 'med',
      attachment: null,
      citations: [
        {
          topicId: 't-policy',
          docId: 'd-1',
          docRevision: 'abcdef123456',
          startChar: 10,
          endChar: 42,
          title: 'FORGED TITLE SHOULD BE STRIPPED',
          page: 999,
          quote: 'FORGED QUOTE SHOULD BE STRIPPED',
          verified: true,
        },
      ],
    });
    const chatCall = calls.find((c) => c.method === 'chat.send');
    assert.deepEqual(chatCall?.params.citations, [
      { topicId: 't-policy', docId: 'd-1', docRevision: 'abcdef123456', startChar: 10, endChar: 42 },
    ]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('inferModelBrand resolves exact model brand icons instead of defaulting to ollama', async () => {
  const { inferModelBrand } = await import('./types.ts');
  assert.equal(inferModelBrand('gemini-helium', 'gemini-helium', 'ollama'), 'gemini');
  assert.equal(inferModelBrand('gemini-4-neon', 'Gemini 4 Neon'), 'gemini');
  assert.equal(inferModelBrand('claude-opus-5-6', 'Claude Opus 5.6', 'ollama'), 'claude');
  assert.equal(inferModelBrand('gpt-6.3-astra', 'GPT-6.3 Astra', 'ollama'), 'openai');
  assert.equal(inferModelBrand('codex', 'Codex'), 'openai');
  assert.equal(inferModelBrand('deepseek-r1', 'DeepSeek R1'), 'deepseek');
  assert.equal(inferModelBrand('intellect-4', 'Intellect 4'), 'prime');
  assert.equal(inferModelBrand('local-ollama', 'qwen2.5-coder:14b (Local)'), 'ollama');
  assert.equal(inferModelBrand('auto', 'Auto Routing'), 'ryle');
});

test('LiveRyleClient.testCliRuntime returns honest offline result and dispatches cli.test when live', async () => {
  const offline = new LiveRyleClient('http://127.0.0.1:1');
  const offRes = await offline.testCliRuntime('agy');
  assert.equal(offRes.ok, false);
  assert.equal(offRes.status, 'offline');
  assert.equal(offRes.modelId, 'gemini-4-neon');

  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/health')) {
      return new Response(
        JSON.stringify({ ok: true, app: 'ryle-daemon', version: '1.1', daemonId: 'd-test', authRequired: true })
      );
    }
    const body = JSON.parse(String(init?.body || '{}'));
    calls.push({ method: body.method, params: body.params });
    if (body.method === 'cli.test') {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            ok: true,
            status: 'verified',
            runtime: 'agy',
            modelId: 'gemini-4-neon',
            latencyMs: 3120,
            replyPreview: 'RYLE_PING_OK',
            exactMatch: true,
            inputTokens: 120,
            outputTokens: 3,
            error: null,
            checkedAt: 1700000000000,
          },
        })
      );
    }
    return new Response(JSON.stringify({ ok: true, result: {} }));
  }) as typeof fetch;

  try {
    const live = new LiveRyleClient('http://127.0.0.1:17420');
    (live as unknown as { _live: boolean; _authToken: string; _tokenChecked: boolean })._live = true;
    (live as unknown as { _live: boolean; _authToken: string; _tokenChecked: boolean })._authToken = 'test-tok';
    (live as unknown as { _live: boolean; _authToken: string; _tokenChecked: boolean })._tokenChecked = true;
    const res = await live.testCliRuntime('agy');
    assert.equal(res.ok, true);
    assert.equal(res.status, 'verified');
    assert.equal(res.replyPreview, 'RYLE_PING_OK');
    assert.ok(calls.some((c) => c.method === 'cli.test' && c.params.runtime === 'agy'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('sticky composer model and effort persist per workspace and isolate realms', async () => {
  const { loadStickyComposerPrefs, saveStickyComposerPrefs } = await import('./types.ts');
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
  const valid = new Set(MODEL_OPTIONS.map((m) => m.id));

  // Defaults to auto + med
  assert.deepEqual(loadStickyComposerPrefs(storage, 'personal', 'ws-ryle', valid), { modelId: 'auto', effort: 'med' });

  // Pinning GPT-6.3 Astra + high sticks for ws-ryle and acts as realm fallback for new personal workspaces
  saveStickyComposerPrefs(storage, 'personal', 'ws-ryle', { modelId: 'gpt-6.3-astra', effort: 'high' });
  assert.deepEqual(loadStickyComposerPrefs(storage, 'personal', 'ws-ryle', valid), { modelId: 'gpt-6.3-astra', effort: 'high' });
  assert.deepEqual(loadStickyComposerPrefs(storage, 'personal', 'ws-trove', valid), { modelId: 'gpt-6.3-astra', effort: 'high' });

  // Work realm stays completely isolated
  assert.deepEqual(loadStickyComposerPrefs(storage, 'work', 'ws-work-1', valid), { modelId: 'auto', effort: 'med' });

  // Invalid stored model falls back safely to auto
  storage.setItem('ryle.composerModel.v1', JSON.stringify({ 'personal:ws-ryle': 'deleted-model-99' }));
  assert.equal(loadStickyComposerPrefs(storage, 'personal', 'ws-ryle', valid).modelId, 'auto');
});
