import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../src/', import.meta.url));
const program = [
  'import json,sys',
  'from ryle.gate_diff import detect_zero_run_green',
  'print(json.dumps(detect_zero_run_green(sys.stdin.read())))',
].join('\n');

// Local development only. No submitted text becomes a command, argument or filename.
export function proofServer(server) {
  server.middlewares.use('/__ryle/check', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const fail = status => { res.statusCode = status; res.end('{}'); };
    if (req.method !== 'POST' || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(req.headers.origin ?? '')
        || req.headers.origin !== 'http://' + req.headers.host
        || req.headers['content-type'] !== 'text/plain') return fail(403);
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size <= 65536) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > 65536) return fail(413);
      if (!process.env.RYLE_PYTHON) return fail(503);
      const child = execFile(process.env.RYLE_PYTHON, ['-B', '-c', program],
        { cwd: root, timeout: 3500, maxBuffer: 4096, env: { PYTHONUTF8: '1' } },
        (error, stdout) => error ? fail(502) : res.end(stdout));
      child.stdin.on('error', () => {});
      child.stdin.end(Buffer.concat(chunks));
    });
  });
}
