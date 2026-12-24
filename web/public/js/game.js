// Ryle Intercept stage. Verdicts come from rules.js before anything moves; this file only replays them.
const NS = "http://www.w3.org/2000/svg";
const mk = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.append(n);
  return n;
};
const clamp = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const inCubic = (t) => t * t * t;
const outCubic = (t) => 1 - (1 - t) ** 3;
const APPROACH = 900;   // ms from the model to the boundary, for every packet
const REST = 2400;      // ms a settled packet stays when motion is reduced
const LIFT = 29;        // px a callout rises so it never covers a packet that is crossing

export function createStage(svg, { still }) {
  const zones = mk("g", {}, svg), flashes = mk("g", {}, svg), packets = mk("g", {}, svg), callouts = mk("g", {}, svg);
  const live = new Set(), fx = new Set();
  let W = 0, H = 0, gx = 0, pw = 124, lanes = [], cursor = 0, raf = 0;
  let gate, edge, tally;
  const count = { stopped: 0, held: 0 };

  const drawTally = () => { if (tally) tally.textContent = `STOPPED ${count.stopped} · HELD ${count.held}`; };

  function layout() {
    const r = svg.getBoundingClientRect();
    W = Math.max(280, Math.round(r.width)); H = Math.round(r.height) || 244;
    const compact = W < 640;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    pw = compact ? 92 : 124;
    gx = Math.round(W * (compact ? 0.5 : 0.56));
    lanes = [0.34, 0.57, 0.8].map((f) => Math.round(H * f));
    zones.replaceChildren();
    mk("rect", { class: "sg-zone", x: gx, y: 0, width: W - gx, height: H }, zones);
    const lab = (txt, x, y, extra = "", anchor = "start") => { const t = mk("text", { class: `sg-lab ${extra}`, x, y, "text-anchor": anchor }, zones); t.textContent = txt; };
    lab("MODEL OUTPUT", 14, 18);
    lab(compact ? "PRODUCTION" : "PRODUCTION / EXTERNAL API", W - 14, 18, "", "end");
    lab(compact ? "RYLE BOUNDARY" : "RYLE POLICY BOUNDARY", gx, 18, "amber", "middle");
    lanes.forEach((y) => mk("rect", { class: "sg-lane", x: 0, y, width: W, height: 1 }, zones));
    gate = mk("g", {}, zones);
    mk("rect", { class: "sg-band", x: gx - 7, y: 26, width: 14, height: H - 40 }, gate);
    mk("rect", { class: "sg-line", x: gx - 1, y: 26, width: 2, height: H - 40 }, gate);
    lanes.forEach((y) => mk("circle", { class: "sg-port", cx: gx, cy: y, r: 3.5 }, gate));
    edge = mk("rect", { class: "sg-edge", x: W - 3, y: 26, width: 3, height: H - 40 }, zones);
    tally = mk("text", { class: "sg-tally", x: gx - 12, y: H - 8, "text-anchor": "end" }, zones);
    drawTally();
  }

  function addFx(item) {
    if (still) {
      item.tick?.(0.5);
      setTimeout(() => { item.end?.(); }, item.life);
    } else { item.t0 = performance.now(); fx.add(item); start(); }
  }
  const flash = (y, tone, life = 420) => {
    const r = mk("rect", { class: "fx-flash", "data-tone": tone, x: gx - 5, y: y - 26, width: 10, height: 52, rx: 2 }, flashes);
    addFx({ life, tick: (u) => r.setAttribute("opacity", String(0.9 * (1 - u))), end: () => r.remove() });
  };
  const kick = () => { if (still) return; addFx({ life: 150, tick: (u) => gate.setAttribute("transform", `translate(${(1 - u) * 2.5} 0)`), end: () => gate.removeAttribute("transform") }); };
  const edgeTone = (tone) => {
    edge.setAttribute("data-tone", tone);
    addFx({ life: 600, end: () => edge.removeAttribute("data-tone") });
  };
  function callout(y, tone, text, breach = false, lift = 0) {
    const g = mk("g", { class: breach ? "co breach" : "co", "data-tone": tone }, callouts);
    const pill = mk("rect", { class: "pill", x: 0, y: -11, height: 22, rx: 6, width: 10 }, g);
    const t = mk("text", { x: 8, y: 4 }, g);
    t.textContent = text;
    const w = Math.ceil(t.getComputedTextLength()) + 16;
    pill.setAttribute("width", w);
    const x0 = Math.max(gx + 12, 6), x = Math.min(x0, W - w - 6);
    const place = (dx) => g.setAttribute("transform", `translate(${x + dx} ${y - lift})`);
    place(0);
    addFx({
      life: breach ? 2200 : 1500,
      tick: (u) => { place((1 - Math.min(1, u * 14)) * 8); g.setAttribute("opacity", String(u > 0.8 ? (1 - u) * 5 : 1)); },
      end: () => g.remove(),
    });
  }

  const pose = (p, x, k = 1) => p.g.setAttribute("transform", `translate(${x + pw / 2} ${p.y}) scale(${k}) translate(${-pw / 2} 0)`);
  const retire = (p) => { live.delete(p); p.g.remove(); p.resolve(); };

  function credit(p) {
    if (p.counted) return;
    if (p.kind === "stop") { p.counted = true; count.stopped++; drawTally(); }
    else if (p.kind === "hold") { p.counted = true; count.held++; drawTally(); }
  }

  function impact(p) {            // stop and hold: the boundary does its work
    p.g.setAttribute("data-tone", p.tone);
    flash(p.y, p.tone); kick();
    if (p.rule) callout(p.y, p.tone, p.rule);
    if (p.kind === "hold") { p.g.classList.add("held"); credit(p); }
  }
  function inspect(p) {           // pass: the call crosses, and the boundary colours it
    p.g.setAttribute("data-tone", p.tone);
    if (p.breach) p.g.classList.add("breached");
    flash(p.y, p.tone, 520);
    if (p.breach) callout(p.y, "block", "BREACH · RULE OFF", true, LIFT);
    else if (p.rule) callout(p.y, p.tone, p.rule, false, LIFT);
  }
  const arrive = (p) => edgeTone(p.breach ? "block" : p.tone);

  function step(p, now) {
    const dt = now - p.t0, xs = gx - pw - 4;
    if (p.kind === "pass") {
      const xc = gx - pw / 2;
      if (dt < APPROACH) return pose(p, lerp(-pw, xc, clamp(dt / APPROACH)));
      if (!p.hit) { p.hit = true; inspect(p); }
      if (dt < 1500) return pose(p, lerp(xc, W + 6, inCubic((dt - APPROACH) / 600)));
      arrive(p); return retire(p);
    }
    if (dt < APPROACH) return pose(p, lerp(-pw, xs, inCubic(dt / APPROACH)));
    if (!p.hit) { p.hit = true; impact(p); }
    if (p.kind === "stop") {
      if (dt < 1080) return pose(p, xs - 26 * outCubic((dt - APPROACH) / 180));
      if (dt < 1500) { const u = (dt - 1080) / 420; p.g.setAttribute("opacity", String(1 - u)); return pose(p, xs - 26, 1 - 0.35 * u); }
      credit(p); return retire(p);
    }
    if (dt < 1900) return pose(p, xs);
    if (dt < 2200) { p.g.setAttribute("opacity", String(1 - (dt - 1900) / 300)); return pose(p, xs); }
    return retire(p);
  }

  function frame(now) {
    for (const p of [...live]) step(p, now);
    for (const f of [...fx]) {
      const u = (now - f.t0) / f.life;
      if (u >= 1) { f.end?.(); fx.delete(f); } else f.tick?.(clamp(u));
    }
    raf = live.size || fx.size ? requestAnimationFrame(frame) : 0;
  }
  function start() { if (!raf) raf = requestAnimationFrame(frame); }

  function settle(p) {            // reduced motion: final pose, no travel
    const xs = gx - pw - 4;
    p.hit = true;
    if (p.kind === "pass") { pose(p, W - pw - 14); inspect(p); arrive(p); }
    else { pose(p, xs); impact(p); credit(p); }
    setTimeout(() => retire(p), REST);
  }

  function launch(spec) {
    if (!W) layout();
    return new Promise((resolve) => {
      const lane = cursor++ % lanes.length;
      const g = mk("g", { class: "pk", "data-tone": "ink" }, packets);
      mk("rect", { class: "body", x: 0, y: -16, width: pw, height: 32, rx: 8 }, g);
      mk("rect", { class: "stripe", x: 0, y: -16, width: 4, height: 32, rx: 2 }, g);
      const t = mk("text", { class: "name", x: 14, y: 4 }, g);
      t.textContent = spec.name;
      for (let n = spec.name.length; n > 2 && t.getComputedTextLength() > pw - 22; n--) t.textContent = spec.name.slice(0, n - 1).trimEnd() + "…";
      const p = { ...spec, g, y: lanes[lane], t0: performance.now(), resolve, hit: false, counted: false };
      live.add(p);
      if (still) settle(p); else { pose(p, -pw); start(); }
    });
  }

  function clear() {
    for (const p of [...live]) retire(p);
    for (const f of [...fx]) { f.end?.(); fx.delete(f); }
    callouts.replaceChildren(); flashes.replaceChildren();
    gate?.removeAttribute("transform"); edge?.removeAttribute("data-tone");
  }
  function reset() { clear(); count.stopped = 0; count.held = 0; drawTally(); }

  let lastW = 0;
  new ResizeObserver(() => {
    const w = Math.round(svg.getBoundingClientRect().width);
    if (!w || w === lastW) return;
    lastW = w;
    if (live.size) {
      for (const p of [...live]) credit(p);
      clear();
    }
    layout();
  }).observe(svg);

  return { launch, clear, reset };
}
