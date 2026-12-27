import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { proofServer } from './proof-server.mjs';

test('local detector distinguishes skipped, executed, failed and inconclusive logs', async t => {
  const server = createServer();
  proofServer({middlewares:{use(path, handler) {
    assert.equal(path, '/__ryle/check');
    server.on('request', handler);
  }}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (body, origin = base) => fetch(base + '/__ryle/check', {
    method:'POST', headers:{origin, 'content-type':'text/plain'}, body,
  });
  assert.equal((await post('hello','https://example.com')).status,403);
  assert.equal((await post('x'.repeat(65537))).status,413);
  for (const [body, count] of [
    ['Ran 1 test in 0.000s\nOK (skipped=1)',0],
    ['Ran 1 test in 0.128s\nOK',1],
    ['=== 2 failed, 5 passed in 0.42s ===',7],
    ['All fixed!',null],
  ]) {
    const response = await post(body);
    assert.equal(response.status,200);
    const data = await response.json();
    assert.equal(data.testsRan,count);
    assert.equal(data.zeroRun,count===0);
    assert.deepEqual(Object.keys(data).sort(),['runner','testsRan','zeroRun']);
  }
});
