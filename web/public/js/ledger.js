// Browser port of the hash chain in src/ryle/trace.py.

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
  let n = 0;
  for (let c = 2; n < 64; c++) {
    let prime = true;
    for (let d = 2; d * d <= c; d++) if (c % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) H0[n] = frac(Math.sqrt(c));
    K[n++] = frac(Math.cbrt(c));
  }
}

export function sha256(str) {
  const msg = new TextEncoder().encode(str);
  const buf = new Uint8Array(((msg.length + 72) >> 6) << 6);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor(msg.length / 2 ** 29));
  view.setUint32(buf.length - 4, (msg.length * 8) >>> 0);
  const h = H0.slice();
  const w = new Uint32Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < buf.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      j = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, j].forEach((v, i) => { h[i] += v; });
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
export const canonical = (o) => JSON.stringify(sortKeys(o));

const GENESIS = "0".repeat(64);
const clip = (v) => { const c = typeof v === "string" ? [...v] : null; return c && c.length > 240 ? c.slice(0, 240).join("") + "..." : v; };

export const rehash = ({ hash, ...body }) => ({ ...body, hash: sha256(body.prevHash + "|" + canonical(body)) });

export function append(log, { event, tool, args, decision }) {
  let ts = Math.round(Date.now()) / 1000;
  if (Number.isInteger(ts)) ts += 0.001; // Python would print 5.0 where JS prints 5
  log.push(rehash({
    ts, event, conversationId: "gate-lab", stepIdx: log.length, tool, toolId: "", decision, error: "",
    argsHash: sha256(canonical(args)).slice(0, 16),
    argsPreview: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, clip(v)])),
    cwd: "", prevHash: log.length ? log.at(-1).hash : GENESIS,
  }));
}

/** Same messages as trace.verify_chain. bad is the index of the first broken line, or -1. */
export function verify(log) {
  let prev = GENESIS;
  for (let i = 0; i < log.length; i++) {
    if (log[i].prevHash !== prev) return { ok: false, bad: i, message: `line ${i + 1}: prevHash mismatch` };
    if (rehash(log[i]).hash !== log[i].hash) return { ok: false, bad: i, message: `line ${i + 1}: entry hash tampered` };
    prev = log[i].hash;
  }
  return { ok: true, bad: -1, message: `OK: ${log.length} hash-chained trace entries verified` };
}

export const toJsonl = (log) => log.map((e) => canonical(e) + "\n").join("");
