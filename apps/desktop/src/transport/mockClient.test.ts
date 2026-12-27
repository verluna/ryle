import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_OPTIONS, MockRyleClient } from './mockClient.ts';
import { LiveRyleClient } from './liveClient.ts';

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
  const suite = await client.runEvalSuite('ws-acme', 'v1.2 (Active)');
  assert.equal(suite.source, 'demo');
  const rag = await client.queryTopicLive('ws-acme', 'top-1', 'contribution', 'hybrid');
  assert.equal(rag.source, 'demo');
});

test('a live chat failure cannot masquerade as an example reply', async (t) => {
  const client = new LiveRyleClient();
  const response = t.mock.method(globalThis, 'fetch', async () => Response.json({
    result: { ollamaModels: [], installedPacks: [], secretKeys: [], capabilities: {} },
  }));
  await client.bootstrap('personal');
  assert.equal(client.isLive, true);
  response.mock.mockImplementation(async () => { throw new Error('offline'); });
  const reply = await client.sendChat({ workspaceId: 'ws-acme', prompt:'check',
    modelMode:'auto', modelId:'auto', effort:'low', attachment:null });
  assert.equal(reply.source, 'unavailable');
  assert.equal(reply.handover, undefined);
});
