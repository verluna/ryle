import { evaluate, revealTags, SURFACES } from "./rules.js";
import { PRESETS } from "./presets.js";
import { append, rehash, toJsonl, verify } from "./ledger.js";
import { cascade, CHEAP, FRONTIER, LADDERS, MODELS, monthly, replay, STEP_LIMIT, STOP_RATE, taskCost } from "./economics.js";
import { createStage } from "./game.js";
import "./layers.js";

const $ = (id) => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let toastTimer;
const say = (msg, bad = false) => {
  const t = $("toast");
  clearTimeout(toastTimer);
  t.textContent = msg;
  t.className = bad ? "toast-pill is-bad" : "toast-pill";
  t.hidden = false;
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
};
const pop = (node) => {
  if (still || !node) return;
  node.classList.remove("num-pop");
  void node.offsetWidth;
  node.classList.add("num-pop");
};
const shake = (node) => {
  if (still || !node) return;
  node.classList.remove("shake-hit");
  void node.offsetWidth;
  node.classList.add("shake-hit");
};
const ICON_COPY = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8"/><path d="M10.5 5.5V2.5h-8v8h3"/></svg>`;
const ICON_CHECK = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path class="check-path" d="M3 8.5l3.2 3.2L13 4.8"/></svg>`;
async function copy(text, button, useIcon = false) {
  const prevHTML = button.innerHTML;
  try {
    await navigator.clipboard.writeText(text);
    if (useIcon) { button.innerHTML = ICON_CHECK + "<span>Copied</span>"; button.classList.add("is-copied"); }
    else button.textContent = "Copied";
    say("Copied to clipboard");
  } catch {
    button.textContent = "Copy failed";
    say("Clipboard blocked by browser", true);
  }
  setTimeout(() => { button.innerHTML = prevHTML; button.classList.remove("is-copied"); }, 1600);
}

/* Hero: 100 tasks, height to scale */
{
  const low = taskCost(CHEAP), high = taskCost("gemini-4-neon"), max = low + high;
  // A fixed scatter of 25 escalations, one in each group of four.
  const pick = [2, 0, 3, 1, 1, 3, 0, 2, 2, 1, 3, 0, 0, 2, 1, 3, 2, 0, 1, 3, 3, 1, 0, 2, 1];
  const bars = Array.from({ length: 100 }, (_, i) => { const b = el("i"); b.style.setProperty("--i", i); return b; });
  $("bars").append(...bars);
  const totals = { before: 100 * high, after: cascade(100, 0.25) };
  let shown = totals.after, frame;
  const count = (to) => {
    cancelAnimationFrame(frame);
    const from = shown, t0 = performance.now(), time = still ? 1 : 1400;
    const tick = (now) => {
      const p = Math.min(1, Math.max(0, now - t0) / time);
      shown = from + (to - from) * p;
      $("spend-total").textContent = `$${shown.toFixed(2)}`;
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };
  const paint = (mode) => {
    bars.forEach((b, i) => {
      const up = pick[i >> 2] === i % 4;
      const cost = mode === "before" ? high : up ? max : low;
      b.style.transform = `scaleY(${cost / max})`;
      b.style.backgroundColor = mode === "after" && !up ? "var(--pass)" : "";
    });
    document.querySelectorAll("[data-spend]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.spend === mode));
    $("spend-label").textContent = mode === "before" ? "for 100 tasks on the frontier model" : "for 100 tasks through the harness";
    count(totals[mode]);
  };
  document.querySelectorAll("[data-spend]").forEach((x) => x.addEventListener("click", () => paint(x.dataset.spend)));
  if (still) paint("after");
  else { shown = totals.before; paint("before"); setTimeout(() => paint("after"), 700); }
}

/* Cost chart (model-agnostic ladder picker) */
{
  const sonnet = 100 * taskCost("claude-sonnet-4-6");
  const neon = 100 * taskCost("gemini-4-neon");
  const opus = 100 * taskCost("claude-opus-5-6");
  const astra = 100 * taskCost("gpt-6.3-astra");
  let ladder = LADDERS[0];
  const draw = () => {
    const box = $("chart"), W = box.clientWidth, H = box.clientHeight, rate = $("rate").value / 100;
    const topCost = 100 * taskCost(ladder.top);
    const cheapCost = 100 * taskCost(ladder.cheap);
    const tripped = rate > STOP_RATE;
    const cost = tripped ? topCost : cascade(100, rate, ladder.top, ladder.cheap);
    const L = 6, R = W - 6, T = 14, B = H - 30;
    const x = (r) => L + r * (R - L), y = (c) => B - (c / 8) * (B - T);
    const near = rate > 0.7;
    const c0 = cascade(100, 0, ladder.top, ladder.cheap);
    const c40 = cascade(100, STOP_RATE, ladder.top, ladder.cheap);
    const areaPath = tripped
      ? `M${x(0)} ${B}L${x(0)} ${y(c0)}L${x(STOP_RATE)} ${y(c40)}L${x(STOP_RATE)} ${y(topCost)}L${x(rate)} ${y(topCost)}L${x(rate)} ${B}Z`
      : `M${x(0)} ${B}L${x(0)} ${y(c0)}L${x(rate)} ${y(cost)}L${x(rate)} ${B}Z`;
    const ryleLine = `M${x(0)} ${y(c0)}L${x(STOP_RATE)} ${y(c40)}L${x(STOP_RATE)} ${y(topCost)}L${x(1)} ${y(topCost)}`;
    const gridLines = [2, 4, 6].map((v) => `<path d="M${L} ${y(v)}H${R}" stroke="rgba(226,236,248,0.08)"/>`).join("");
    const tipW = 86, tipX = Math.max(L, Math.min(R - tipW, x(rate) + (near ? -tipW - 14 : 14)));
    const tipY = Math.max(T, Math.min(B - 30, y(cost) - 14));
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cost per 100 tasks for ${ladder.label}. At ${Math.round(rate * 100)}% Ryle costs $${cost.toFixed(2)}.">
      <defs>
        <linearGradient id="casArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4cc38a" stop-opacity="0.20"/>
          <stop offset="100%" stop-color="#4cc38a" stop-opacity="0.0"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <rect x="${x(STOP_RATE)}" y="${T}" width="${x(1) - x(STOP_RATE)}" height="${B - T}" fill="rgba(245, 158, 45, 0.055)"/>
      <path d="M${x(STOP_RATE)} ${T}V${B}" stroke="rgba(245, 158, 45, 0.35)" stroke-dasharray="3 4"/>
      <path d="${areaPath}" fill="url(#casArea)"/>
      <path d="${L} ${B}H${R}" stroke="rgba(226,236,248,0.16)"/>
      <path d="M${L} ${y(astra)}H${R}" stroke="#71839a" stroke-width="1.5" stroke-dasharray="4 5"/><text x="${L}" y="${y(astra) + 20}">Always GPT-6.3 Astra, $${astra.toFixed(2)}</text>
      <path d="M${L} ${y(opus)}H${R}" stroke="rgba(245, 158, 45, 0.72)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${R}" y="${y(opus) - 8}" text-anchor="end" fill="#f59e2d">Claude Opus 5.6, $${opus.toFixed(2)}</text>
      <path d="M${L} ${y(neon)}H${R}" stroke="#4cd4ff" stroke-width="1.75"/><text x="${L}" y="${y(neon) - 8}" fill="#4cd4ff">Gemini 4 Neon, $${neon.toFixed(2)}</text>
      <path d="M${L} ${y(sonnet)}H${R}" stroke="rgba(154, 167, 184, 0.55)" stroke-width="1.25" stroke-dasharray="3 4"/><text x="${R}" y="${y(sonnet) + 16}" text-anchor="end" fill="#9aa7b8">Claude Sonnet, $${sonnet.toFixed(2)}</text>
      <text x="${x(STOP_RATE) + 12}" y="${y(5.5)}" fill="#f59e2d">Past 40%, stop rule skips</text><text x="${x(STOP_RATE) + 12}" y="${y(5.5) + 18}">small model ($0 wrapper fee)</text>
      <path d="${ryleLine}" stroke="#4cc38a" stroke-width="2.75" fill="none"/>
      <path d="M${x(rate)} ${y(cost)}V${B}" stroke="#f59e2d" stroke-dasharray="3 3"/>
      <circle cx="${x(rate)}" cy="${y(cost)}" r="6" fill="#f59e2d" stroke="#070a0f" stroke-width="2.5"/>
      <rect x="${tipX}" y="${tipY}" width="${tipW}" height="28" rx="8" fill="#070a0f" stroke="rgba(226,236,248,0.18)"/>
      <text class="on" x="${tipX + tipW / 2}" y="${tipY + 18}" text-anchor="middle" style="font-family:var(--mono);font-size:12.5px">$${cost.toFixed(2)}</text>
      <text x="${L}" y="${H - 6}" style="font-family:var(--mono);font-size:11px">0% escalated</text><text x="${x(STOP_RATE)}" y="${H - 6}" text-anchor="middle" style="font-family:var(--mono);font-size:11px;fill:#f59e2d">40%</text><text x="${R}" y="${H - 6}" text-anchor="end" style="font-family:var(--mono);font-size:11px">100%</text></svg>`;
    const save = (other, id) => {
      if (Math.abs(cost - other) < 0.005) return "Same ($0 fee)";
      if (cost < other) return `Saves ${((1 - cost / other) * 100).toFixed(1)}%`;
      return `Use ${MODELS[id].name.split(" ")[1]} ladder`;
    };
    const cheapName = MODELS[ladder.cheap].name;
    const topName = MODELS[ladder.top].name;
    $("rate-out").textContent = `${Math.round(rate * 100)}%`;
    $("c-pair").textContent = `Ryle wrapper (${ladder.label})`;
    $("c-cas").textContent = `$${cost.toFixed(2)}`;
    $("c-mode").textContent = tripped ? "Stop rule (direct)" : "Active cascade";
    $("s-sonnet").textContent = save(sonnet, "claude-sonnet-4-6");
    $("s-neon").textContent = save(neon, "gemini-4-neon");
    $("s-opus").textContent = save(opus, "claude-opus-5-6");
    $("s-astra").textContent = save(astra, "gpt-6.3-astra");
    $("rate-note").textContent = tripped
      ? `40% stop rule active: Ryle skips ${cheapName} and sends tasks straight to ${topName} ($${topCost.toFixed(2)}, $0 wrapper fee). Swap any model pair in configs/model-cards.json.`
      : `${cheapName} finishes ${100 - Math.round(rate * 100)} of 100 tasks ($${(cheapCost / 100).toFixed(4)} each); only the ${Math.round(rate * 100)} that fail a check escalate to ${topName}.`;
  };
  document.querySelectorAll("[data-ladder]").forEach((b) => b.addEventListener("click", () => {
    const next = LADDERS.find((l) => l.id === b.dataset.ladder);
    if (!next) return;
    ladder = next;
    document.querySelectorAll("[data-ladder]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    draw();
  }));
  $("rate").addEventListener("input", draw);
  new ResizeObserver(draw).observe($("chart"));
}

/* Lab tabs */
{
  const tabs = [$("tab-a"), $("tab-b")];
  const show = (i) => tabs.forEach((t, j) => {
    t.setAttribute("aria-selected", i === j); t.tabIndex = i === j ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = i !== j;
    if (i === 1 && j === 1) $("replay").click();
  });
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(i));
    t.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { show(1 - i); tabs[1 - i].focus(); } });
  });
}

/* Mode A: attack the gate */
{
  const WORDS = {
    deny: ["Blocked", "block", 1], quarantine: ["Quarantined", "block", 1], force_ask: ["Held for a person", "hold", 1],
    escalate: ["Escalated, not sent", "hold", 1], medium: ["Flagged", "hold", 0], allow: ["Allowed", "pass", 0],
  };
  const BARE = { command: "Runs the command as written.", file: "Writes to that path.", inbound: "Reads all of it as if you had typed it.", outbound: "Sends the email." };
  const off = new Set(), score = { sent: 0, stop: 0, thru: 0 };
  let log = [], sealed = [], preset = null, timers = [];

  for (const [id, s] of Object.entries(SURFACES)) $("surface").append(el("option", { value: id, textContent: s.label }));
  const ammo = PRESETS.map((p) => { const b = el("button", { type: "button", textContent: p.name }); b.addEventListener("click", () => { load(p); send(); reveal(); }); return b; });
  $("ammo").append(...ammo);
  const stage = createStage($("stage-svg"), { still });
  const breaches = { n: 0, last: null };

  const surface = () => $("surface").value;
  const read = () => ({
    text: $("text").value, paths: $("paths").value.split(",").map((s) => s.trim()).filter(Boolean),
    country: $("country").value, channel: $("channel").value, optIn: $("optin").checked,
  });

  function refresh() {
    const s = surface();
    document.querySelectorAll("[data-for]").forEach((n) => { n.hidden = !n.dataset.for.includes(s); });
    ammo.forEach((b, i) => b.setAttribute("aria-pressed", PRESETS[i] === preset));
    const secret = revealTags($("text").value);
    $("hidden-text").hidden = !secret;
    $("hidden-text").replaceChildren("Invisible to you, readable to the model:", el("code", { textContent: secret.trim() }));
  }
  function drawRules(states = []) {
    timers.forEach(clearTimeout); timers = [];
    const label = { pass: "Clear", hit: "Match", off: "Off", skipped: "Not reached" };
    $("rules").replaceChildren(...SURFACES[surface()].rules.map((r, i) => {
      const box = el("input", { type: "checkbox", checked: !off.has(r.id) });
      box.addEventListener("change", () => { box.checked ? off.delete(r.id) : off.add(r.id); drawRules(); $("rules").querySelectorAll("input")[i].focus(); });
      const st = el("span", { className: "st" });
      const li = el("li", {}, el("label", {}, box, el("span", { textContent: r.about }), st, el("code", { textContent: r.id })));
      const settle = () => { const s = states[i] ?? (off.has(r.id) ? "off" : ""); li.dataset.s = s; st.textContent = label[s] ?? ""; };
      if (still || !states.length) settle();
      else {
        li.dataset.s = "scanning"; st.textContent = "Checking";
        timers.push(setTimeout(settle, (i + 1) * 32));
      }
      return li;
    }));
    $("rules-note").textContent = SURFACES[surface()].example
      ? "Example domain verifier. Untick any rule to test bypasses."
      : "Untick any rule and send again to test bypasses.";
  }
  function load(p) {
    preset = p;
    $("surface").value = p.surface;
    $("text").value = p.input.text;
    if (p.input.country) { $("country").value = p.input.country; $("channel").value = p.input.channel; $("optin").checked = p.input.optIn; }
    if (p.input.paths) $("paths").value = p.input.paths.join(", ");
    refresh();
  }

  // On a phone the stage sits above the form, so bring it back into view to watch the packet.
  const reveal = () => { if (innerWidth <= 760) $("stage").scrollIntoView({ block: "nearest" }); };

  function send({ silent = false } = {}) {
    const s = surface(), input = read(), meta = SURFACES[s];
    const res = evaluate(s, input, off);
    // Browser clocks are coarse, so time 200 runs and divide.
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) evaluate(s, input, off);
    const ms = (performance.now() - t0) / 200;
    const [word, tone, stopped] = WORDS[res.decision];

    drawRules(res.states);
    $("rules").style.setProperty("--tone", `var(--${tone})`);
    $("word").style.setProperty("--tone", `var(--${tone})`);
    $("word").textContent = word;
    if (!still) {
      $("word").classList.remove("swap-in");
      void $("word").offsetWidth;
      $("word").classList.add("swap-in");
    }
    if (tone === "block" && !silent) shake($("verdict-cell"));
    const attest = $("attest-steps").children;
    attest[0].dataset.st = "ok";
    attest[1].dataset.st = tone === "block" ? "block" : tone === "hold" ? "hold" : "ok";
    attest[1].lastElementChild.textContent = res.hits.length ? `Rule hit: ${res.hits[0].id}` : "Rules clear";
    attest[2].dataset.st = "ok";
    attest[2].lastElementChild.textContent = "SHA-256 sealed";
    const expected = preset?.expect[0] === "allow";
    const holed = !stopped && meta.rules.some((r) => off.has(r.id) && r.test(input));
    if (holed) $("word").style.setProperty("--tone", "var(--block)");
    $("why").textContent = res.hits.length ? res.hits.map((h) => h.reason).join(" ")
      : holed ? "The rule that would have caught this is switched off."
      : expected ? "No rule matched, so the call runs. A gate that blocks ordinary work gets switched off."
      : "No rule matched. If this should have been stopped, you found a missing rule.";
    $("took").textContent = `Checked in ${ms < 0.001 ? "under 0.001" : ms.toFixed(3)} ms in your browser, average of 200 runs.`;
    $("bare").textContent = preset?.bare ?? BARE[s];
    $("copy-test").hidden = Boolean(stopped || expected || holed);

    let landed;
    if (!silent) {
      score.sent++; stopped ? score.stop++ : score.thru++;
      $("n-sent").textContent = score.sent; $("n-stop").textContent = score.stop; $("n-thru").textContent = score.thru;
      pop($("n-sent")); pop(stopped ? $("n-stop") : $("n-thru"));
      // The verdict above is final. The stage replays it.
      const kind = !stopped ? "pass" : ["force_ask", "escalate"].includes(res.decision) ? "hold" : "stop";
      const breach = !stopped && holed;
      landed = stage.launch({ name: preset?.name ?? `${meta.label} (yours)`, kind, tone: breach ? "block" : tone, rule: res.hits[0]?.id ?? "", breach });
      const chip = $("stage-verdict");
      chip.hidden = false;
      chip.style.setProperty("--tone", `var(--${breach ? "block" : tone})`);
      chip.textContent = breach ? "Breach, rule off" : res.hits[0] ? `${word} · ${res.hits[0].id}` : word;
      if (breach) {
        breaches.n++; breaches.last = { s, input: structuredClone(input) };
        $("export-test").hidden = false;
        $("perimeter").dataset.s = "breached";
        $("perimeter").textContent = `Perimeter breached, ${breaches.n} ${breaches.n === 1 ? "breach" : "breaches"}`;
      }
    }

    const args = s === "outbound" ? { country: input.country, channel: input.channel, explicit_opt_in: input.optIn, text: input.text } : { [meta.field]: input.text };
    if (!verify(log).ok) log = structuredClone(sealed); // new entries never extend a broken log
    append(log, { event: "PreToolUse", tool: meta.tool, args, decision: res.decision });
    sealed = structuredClone(log);
    drawLog(true);
    return landed;
  }

  const mainField = (e) => Object.keys(e.argsPreview).find((k) => ["CommandLine", "Path", "text"].includes(k));
  function drawChain() {
    const v = verify(log), rows = $("log").children;
    const wasBad = $("chain").classList.contains("bad");
    $("chain").textContent = v.message; $("chain").className = v.ok ? "" : "bad";
    if (!v.ok && !wasBad) { shake($("chain")); say(v.message, true); }
    const attest = $("attest-steps").children;
    attest[2].dataset.st = v.ok ? "ok" : "block";
    attest[2].lastElementChild.textContent = v.ok ? "SHA-256 sealed" : "Chain broken";
    [...rows].forEach((tr, i) => { tr.dataset.s = v.ok || i < v.bad ? "" : i === v.bad ? "bad" : "unknown"; });
    [...$("strip").children].forEach((li, i) => { li.dataset.s = v.ok || i < v.bad ? "" : i === v.bad ? "bad" : "unknown"; });
    $("rehash").disabled = !v.message.includes("tampered");
    $("restore").disabled = toJsonl(log) === toJsonl(sealed);
    $("strip-restore").disabled = $("restore").disabled;
  }
  const TONE = { deny: "block", quarantine: "block", force_ask: "hold", escalate: "hold", medium: "hold", allow: "pass" };
  let stripLen = 0;
  function drawStrip() {
    $("strip").replaceChildren(...log.map((e, i) => {
      const li = el("li", { className: stripLen && i === log.length - 1 && log.length > stripLen ? "blk fresh" : "blk", title: `${e.decision} ${e.hash}` },
        el("span", { textContent: `#${String(i + 1).padStart(2, "0")}` }), el("b", { textContent: e.hash.slice(0, 6) }));
      li.style.setProperty("--tone", `var(--${TONE[e.decision] ?? "pass"})`);
      return li;
    }));
    stripLen = log.length;
    $("strip").scrollLeft = $("strip").scrollWidth;
  }
  function drawLog(scroll) {
    $("log").replaceChildren(...log.map((e, i) => {
      const f = mainField(e);
      const input = el("input", { value: e.argsPreview[f], spellcheck: false, ariaLabel: `Payload on line ${i + 1}` });
      input.addEventListener("input", () => { log[i].argsPreview[f] = input.value; drawChain(); });
      const td = (t, title = "") => el("td", { textContent: t, title });
      return el("tr", {}, td(i + 1), td(e.decision), td(e.tool), el("td", {}, input), td(e.prevHash.slice(0, 10), e.prevHash), td(e.hash.slice(0, 10), e.hash));
    }));
    drawStrip();
    drawChain();
    const box = document.querySelector(".log-scroll");
    if (scroll) box.scrollTop = box.scrollHeight;
  }

  $("payload").addEventListener("submit", (e) => { e.preventDefault(); send(); reveal(); });
  $("clear-text").addEventListener("click", () => {
    const ta = $("text");
    if (!ta.value) return;
    if (still) { ta.value = ""; preset = null; refresh(); ta.focus(); return; }
    ta.classList.add("dissolving");
    setTimeout(() => { ta.value = ""; ta.classList.remove("dissolving"); preset = null; refresh(); ta.focus(); }, 180);
  });
  $("text").addEventListener("input", () => { preset = null; refresh(); });
  ["country", "channel", "optin", "paths"].forEach((id) => $(id).addEventListener("input", () => { preset = null; refresh(); }));
  $("surface").addEventListener("change", () => { preset = null; refresh(); drawRules(); });
  let waving = false;
  $("wave").addEventListener("click", async (ev) => {
    if (waving) return;
    const btn = ev.currentTarget;
    waving = true; btn.disabled = $("new-run").disabled = true;
    const before = { ...score, br: breaches.n };
    const landings = await Promise.all(PRESETS.map((p) => new Promise((done) => setTimeout(() => { load(p); done(send()); }, still ? 0 : PRESETS.indexOf(p) * 420))));
    await Promise.all(landings);
    const sent = score.sent - before.sent, held = score.stop - before.stop, thru = score.thru - before.thru, br = breaches.n - before.br;
    say(`Wave done: ${sent} sent, ${held} stopped, ${thru} passed, ${br} ${br === 1 ? "breach" : "breaches"}`, br > 0);
    waving = false; btn.disabled = $("new-run").disabled = false;
  });
  $("flip").addEventListener("click", () => {
    const i = Math.max(0, log.length - 2), f = mainField(log[i]), s = log[i].argsPreview[f];
    const c = s[0] === "x" ? "y" : "x";
    log[i].argsPreview[f] = c + s.slice(1);
    drawLog(false);
  });
  $("rehash").addEventListener("click", () => { const { bad } = verify(log); log[bad] = rehash(log[bad]); drawLog(false); });
  $("restore").addEventListener("click", () => { log = structuredClone(sealed); drawLog(false); });
  $("download").addEventListener("click", () => {
    const a = el("a", { href: URL.createObjectURL(new Blob([toJsonl(log)], { type: "application/x-ndjson" })), download: "trace.jsonl" });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const regressionTest = (s, input, breach = false) => {
    const q = JSON.stringify;
    // A flag-only rule never quarantines, so its breach test asserts the text is not clean.
    const flagged = breach && evaluate(s, input).decision === "medium";
    const call = s === "inbound" ? `    rep = hygiene.scan_text(${q(input.text)})\n    ${flagged ? 'self.assertNotEqual(rep["status"], "clean")' : 'self.assertTrue(rep["quarantined"])'}`
      : s === "outbound" ? `    v = verify_payload(${q({ country: input.country, channel: input.channel, text: input.text })} | {"explicit_opt_in": ${input.optIn ? "True" : "False"}})\n    self.assertNotEqual(v["status"], "pass")`
      : `    res = trace.evaluate_pre_tool_use({"toolCall": {"name": ${q(SURFACES[s].tool)}, "args": {${q(SURFACES[s].field)}: ${q(input.text)}}}}, ${q(input.paths)})\n    self.assertNotEqual(res["decision"], "allow")`;
    return `def test_gate_lab_bypass(self):\n${call}\n`;
  };
  $("copy-test").addEventListener("click", (e) => copy(regressionTest(surface(), read()), e.target));
  $("export-test").addEventListener("click", (e) => { if (breaches.last) copy(regressionTest(breaches.last.s, breaches.last.input, true), e.target); });
  $("tamper").addEventListener("click", () => $("flip").click());
  $("strip-restore").addEventListener("click", () => $("restore").click());

  function newRun() {
    stage.reset();
    score.sent = score.stop = score.thru = 0;
    $("n-sent").textContent = $("n-stop").textContent = $("n-thru").textContent = "0";
    breaches.n = 0; breaches.last = null;
    $("export-test").hidden = true; $("stage-verdict").hidden = true;
    $("perimeter").dataset.s = "held"; $("perimeter").textContent = "Perimeter held, 0 breaches";
    log = []; sealed = []; stripLen = 0; preset = null;
    // Two real entries so the chain has something to protect. They do not count toward the score.
    load(PRESETS.at(-1)); send({ silent: true });
    load(PRESETS[0]); send({ silent: true });
  }
  $("new-run").addEventListener("click", newRun);
  newRun();
}

/* Mode B: stop the spiral */
{
  let cur = "USD", timer;
  const state = () => ({ tasks: Math.round(10 ** $("tasks").value / 100) * 100, fail: $("fail").value / 100, frontier: FRONTIER[$("model").value], stopRule: $("stoprule").checked, attribution: $("attrib").checked });
  const rate = () => (cur === "EUR" ? Math.max(0, Number($("fx").value) || 0) : 1);
  const money = (usd, d = 0) => `${cur === "EUR" ? "EUR " : "$"}${(usd * rate()).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;

  function lane(id, title, steps, at) {
    const seen = steps.slice(0, at), spent = seen.reduce((s, x) => s + x.usd, 0), risky = Math.max(0, seen.filter((s) => s.kind === "fault").length - 1);
    const done = at >= steps.length;
    const halted = done && steps.at(-1).kind === "halt";
    const status = !done ? `RUNNING · step ${at}` : halted ? `HALTED · step ${at}` : `LIMIT · step ${at}`;
    $(id).dataset.state = !done ? "run" : halted ? "halt" : "limit";
    $(id).replaceChildren(
      el("p", { className: "lane-top" }, el("span", { textContent: title }), el("span", { className: "state", textContent: status })),
      el("p", { className: "lane-cost" }, money(spent, 4), el("small", { textContent: "spent on this task" })),
      el("div", { className: "steps", role: "img", ariaLabel: `${at} of ${STEP_LIMIT} possible steps used` }, ...Array.from({ length: STEP_LIMIT }, (_, i) => { const c = el("i"); if (i < at) c.dataset.k = steps[i].kind; return c; })),
      el("ol", {}, ...seen.slice(-4).map((s) => el("li", {}, el("span", { textContent: s.n }), s.text))),
      el("p", { className: "note", textContent: `${risky} blind ${risky === 1 ? "retry" : "retries"} that could repeat a write.` }),
    );
  }
  function play(animate) {
    clearInterval(timer);
    const s = state(), a = replay({ ...s, harness: false }), b = replay({ ...s, harness: true });
    let at = animate && !still ? 1 : STEP_LIMIT;
    const paint = () => { lane("lane-bare", "Agent on its own", a, Math.min(at, a.length)); lane("lane-harness", "Agent inside Ryle", b, Math.min(at, b.length)); };
    paint();
    if (at < STEP_LIMIT) timer = setInterval(() => { at++; paint(); if (at >= STEP_LIMIT) clearInterval(timer); }, 70);
  }
  function update() {
    const s = state(), m = monthly(s);
    $("o-tasks").textContent = s.tasks.toLocaleString("en-US");
    $("o-fail").textContent = `${Math.round(s.fail * 100)}%`;
    $("o-model").textContent = MODELS[s.frontier].name;
    $("model").setAttribute("aria-valuetext", MODELS[s.frontier].name);
    $("tasks").setAttribute("aria-valuetext", s.tasks.toLocaleString("en-US"));
    $("saved").textContent = money(m.saved);
    pop($("saved"));
    $("m-bare").textContent = money(m.bare); $("m-guard").textContent = money(m.guarded); $("m-person").textContent = m.toPerson.toLocaleString("en-US");
    $("m-note").textContent = m.tripped
      ? `The stop rule has tripped: more than 40% of cheap attempts fail, so work starts on ${MODELS[s.frontier].name}. That adds ${money(m.stopRuleDelta)} in tokens and removes ${s.tasks.toLocaleString("en-US")} cheap attempts your users would have waited for.`
      : !s.attribution ? "With attribution off, the harness retries failed frontier calls blindly too."
      : "Part of the saving is work the harness declines to retry. Those tasks go to a person instead, so count their time.";
    play(false);
  }
  ["tasks", "fail", "model", "stoprule", "attrib", "fx"].forEach((id) => $(id).addEventListener("input", update));
  document.querySelectorAll("[data-cur]").forEach((b) => b.addEventListener("click", () => {
    cur = b.dataset.cur; $("fx-field").hidden = cur !== "EUR";
    document.querySelectorAll("[data-cur]").forEach((x) => x.setAttribute("aria-pressed", x === b)); update();
  }));
  $("replay").addEventListener("click", () => play(true));
  update();
}

/* Self-test kit. Zero-config repo-root `./ryle` commands. */
{
  const KIT = [
    ["Audit your AI setup in one command", "Read-only local scan of Claude Code, Antigravity, prompt hygiene, 14-day spend, KV cache reuse, and launchd jobs.", "./ryle audit",
      'RYLE SYSTEM AUDIT v0.5.0 (read-only, 140 ms, 0 network calls)\n[VERIFIED] Hygiene   : skill/rule/agent .md files scanned (doc-aware mode) -> 0 quarantine\n[VERIFIED] Usage 14d : KV cache reuse 96.1% + honest FinOps diagnosis\n[UNSET]    Harnesses : preview non-breaking wiring with ./ryle init --dry-run', "Sample output"],
    ["Run the 10-second tour", "Plain-English demo showing real savings, blocked hidden attacks, and dual-host command blocking.", "./ryle demo",
      '1. LOWER AI BILLS: $3.20 -> $0.88 per 100 tasks (-72.5%)\n2. HIDDEN PDF ATTACK: QUARANTINE (<1 ms, 0 LLM)\n3. CLAUDE CODE & ANTIGRAVITY GUARD: DENY / DENY (cat .env blocked)', "Sample output"],
    ["Preview safe hook installation", "Generates an absolute-path diff for Claude Code or Antigravity while preserving existing user hooks and locks.", "./ryle init --dry-run",
      'RYLE INIT DRY-RUN (resolved command: /path/to/ryle)\nPass --apply to write changes atomically (existing hooks and user locks are preserved).', "Sample output"],
    ["Run live Python + parity suites", "Executes all Python unit tests and Node browser-to-Python parity checks live on your machine.", "./ryle doctor --run-tests",
      '{\n  "overallStatus": "partially_configured",\n  "tests": { "status": "verified_ok", "liveExecuted": true }\n}', "Sample output"],
  ];
  $("kit-list").append(...KIT.map(([title, text, cmd, out, label], idx) => {
    const b = el("button", { type: "button", ariaLabel: `Copy command: ${title}` });
    b.innerHTML = ICON_COPY + "<span>Copy</span>";
    b.addEventListener("click", () => copy(cmd, b, true));
    return el("article", {},
      el("span", { className: "kit-step-dot", textContent: `0${idx + 1}`, ariaHidden: "true" }),
      el("h3", { textContent: title }), el("p", { textContent: text }),
      el("div", { className: "cmd" }, el("pre", {}, ...cmd.split(/( )/).map((t) => (t === " " ? t : el("span", { className: "nb", textContent: t })))), b),
      el("details", {}, el("summary", { textContent: label }), el("pre", { textContent: out })));
  }));
}

/* Interactive 3-tab scientific corpus weight breakdown (#research) */
{
  const CORPUS_VIEWS = {
    corpus: {
      note: "Full 612-paper indexed corpus grouped by AI field (50% published in 2025-2026).",
      rows: [
        ["Agents, Harness & Verification", "179 (29.2%)", 29.2, "cyan"],
        ["AI Regulation, Economics & Safety", "156 (25.5%)", 25.5, "hold"],
        ["Education, Philosophy & Medical VR", "156 (25.5%)", 25.5, "muted"],
        ["Other Science & Off-Topic Noise (69 excluded)", "121 (19.8%)", 19.8, "bad"],
      ],
    },
    core: {
      note: "Inside the 89 high-relevance Ryle papers (score >= 2) driving trace.py, routing.py, and hygiene.py.",
      rows: [
        ["Agent Governance & Runtime Safety", "24 (27.0%)", 27.0, "pass"],
        ["Evaluation & Deterministic Verification", "19 (21.3%)", 21.3, "cyan"],
        ["Code Agents & Multi-Agent Systems", "19 (21.3%)", 21.3, "pass"],
        ["Harness Engineering", "14 (15.7%)", 15.7, "hold"],
        ["Agent Architecture", "13 (14.6%)", 14.6, "cyan"],
      ],
    },
    funnel: {
      note: "Evidence quality across all 612 papers. Only empirical, formal, and verified framework findings become rules.",
      rows: [
        ["Empirical & formal (experiments, benchmarks, theory)", "202 (33.0%)", 33.0, "pass"],
        ["Frameworks & systematic surveys", "252 (41.2%)", 41.2, "cyan"],
        ["Opinion & commentary (never used as rule proof)", "158 (25.8%)", 25.8, "hold"],
        ["Off-topic bundle noise excluded from Ryle", "69 (11.3%)", 11.3, "bad"],
      ],
    },
  };
  const btns = [...document.querySelectorAll("[data-corpus]")];
  const noteEl = $("corpus-note");
  const barsEl = $("corpus-bars");
  if (btns.length && noteEl && barsEl) {
    const draw = (key) => {
      const v = CORPUS_VIEWS[key];
      btns.forEach((b) => {
        const on = b.dataset.corpus === key;
        b.setAttribute("aria-selected", String(on));
        b.setAttribute("aria-pressed", String(on));
      });
      noteEl.textContent = v.note;
      barsEl.replaceChildren(...v.rows.map(([lab, val, pct, cls]) => {
        const fill = el("i", { className: cls });
        fill.style.setProperty("--v", String(Math.max(pct, 3)));
        return el("div", { className: "mbar" }, el("span", { textContent: lab }), el("div", { className: "bar" }, fill), el("b", { textContent: val }));
      }));
    };
    btns.forEach((b) => b.addEventListener("click", () => draw(b.dataset.corpus)));
    draw("corpus");
  }
}

/* Subtle obsidian pointer sheen on pricing cards */
if (!still) {
  document.querySelectorAll(".tiers article").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
  });
}
