// Option C: Fixed left-edge vertical ruler rail with draggable Split-O Amber marker and 1-4 shortcuts.
const LAYERS = [
  { id: "cost", name: "Cost", fact: "72.5% less" },
  { id: "lab", name: "Gate Game", fact: "<20 ms check" },
  { id: "research", name: "Science", fact: "612+ sci papers" },
  { id: "kit", name: "Ship", fact: "60 seconds" },
];
const LAST = LAYERS.length - 1;
const KEYS = ["Digit1", "Digit2", "Digit3", "Digit4"];
const NUMPAD = ["Numpad1", "Numpad2", "Numpad3", "Numpad4"];
const TICKS = 40;
const PER = TICKS / LAYERS.length;

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

const nav = document.getElementById("rail");
const sections = LAYERS.map((l) => document.getElementById(l.id));

if (nav && sections.every(Boolean)) {
  const ticks = Array.from({ length: TICKS + 1 }, (_, k) => {
    const t = el("i", {
      className: k % PER === 0 ? "rail-tick rail-tick-major" : k % (PER / 2) === 0 ? "rail-tick rail-tick-mid" : "rail-tick",
    });
    t.style.top = `${(k / TICKS) * 100}%`;
    return t;
  });
  const scale = el("div", { className: "rail-ticks" }, ...ticks);
  scale.setAttribute("aria-hidden", "true");

  const items = LAYERS.map((l, i) => {
    const b = el("button", {
      type: "button",
      className: "rail-seg",
      innerHTML: `<span class="rail-seg-lab"><span class="rail-seg-num">${i + 1}</span><span class="rail-seg-name">${l.name}</span><span class="rail-seg-fact" aria-hidden="true">${l.fact.replace("<", "&lt;")}</span></span>`,
    });
    b.setAttribute("aria-keyshortcuts", String(i + 1));
    b.addEventListener("click", () => go(i, { focusHeading: true }));
    return b;
  });

  const grip = el("span", { className: "rail-grip" }, el("i"));
  const marker = el("div", { className: "rail-marker" }, grip);
  marker.setAttribute("aria-hidden", "true");
  const ruler = el("div", { className: "rail-ruler" }, scale, el("div", { className: "rail-segs" }, ...items), marker);
  nav.replaceChildren(ruler);

  let starts = [0, 0, 0, 0];
  let maxScroll = 1;
  let current = -2;
  let passed = -1;
  let raf = 0;

  function measure() {
    maxScroll = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    starts = sections.map((s) => clamp(Math.round(s.getBoundingClientRect().top + scrollY - 84), 0, maxScroll));
  }
  const endOf = (i) => (i < LAST ? starts[i + 1] : maxScroll);

  function readPos() {
    const y = scrollY;
    if (y <= starts[0]) return { at: 0, part: 0, active: y + innerHeight * 0.35 >= starts[0] ? 0 : -1 };
    let at = 0;
    while (at < LAST && y >= starts[at + 1] - 2) at++;
    const span = Math.max(1, endOf(at) - starts[at]);
    const part = clamp((y - starts[at]) / span, 0, 1);
    return { at, part: part > 0.998 ? 1 : part, active: at };
  }

  function paint() {
    raf = 0;
    const { at, part, active } = readPos();
    const pos = clamp(at + part, 0, LAYERS.length);
    marker.style.transform = `translateY(${(pos / LAYERS.length) * 100}%)`;

    const nowTicks = Math.floor(pos * PER + 0.001);
    if (nowTicks !== passed) {
      passed = nowTicks;
      ticks.forEach((t, k) => t.classList.toggle("rail-tick-on", k <= nowTicks));
    }

    if (active !== current) {
      current = active;
      items.forEach((b, i) => {
        b.tabIndex = i === Math.max(0, current) ? 0 : -1;
        if (i === current) b.setAttribute("aria-current", "location");
        else b.removeAttribute("aria-current");
      });
    }
  }

  const queue = () => { if (!raf) raf = requestAnimationFrame(paint); };

  function go(i, { focusHeading = false } = {}) {
    const target = sections[i];
    target.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${target.id}`);
    if (focusHeading) {
      const h = target.querySelector("h2");
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    }
    queue();
  }

  function scrub(pos) {
    measure();
    const i = Math.min(LAST, Math.floor(pos));
    const y = starts[i] + (pos - i) * (endOf(i) - starts[i]);
    scrollTo({ top: y, behavior: "instant" });
  }

  let drag = null;
  const posAt = (clientY) => {
    const r = ruler.getBoundingClientRect();
    return clamp(((clientY - r.top) / r.height) * LAYERS.length, 0, LAYERS.length);
  };

  grip.addEventListener("pointerdown", (e) => {
    if (e.button || drag) return;
    const r = ruler.getBoundingClientRect();
    const { at, part } = readPos();
    grip.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      from: e.clientY,
      grab: e.clientY - (r.top + ((at + part) / LAYERS.length) * r.height),
      moved: false,
    };
  });
  grip.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientY - drag.from) < 4) return;
    drag.moved = true;
    nav.classList.add("rail-dragging");
    scrub(posAt(e.clientY - drag.grab));
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const tap = e.type === "pointerup" && !drag.moved;
    drag = null;
    nav.classList.remove("rail-dragging");
    if (tap) go(Math.min(LAST, Math.floor(posAt(e.clientY + 20))), { focusHeading: true });
  };
  grip.addEventListener("pointerup", drop);
  grip.addEventListener("pointercancel", drop);
  grip.addEventListener("lostpointercapture", drop);

  nav.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    const next = e.key === "Home" ? 0 : e.key === "End" ? LAST : step ? clamp(at + step, 0, LAST) : -1;
    if (next < 0 || next === at) return;
    e.preventDefault();
    items[next].focus({ preventScroll: true });
    go(next, { focusHeading: false });
  });

  addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const i = Math.max(KEYS.indexOf(e.code), NUMPAD.indexOf(e.code));
    if (i < 0) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    go(i, { focusHeading: true });
  });

  const ro = new ResizeObserver(() => { measure(); queue(); });
  ro.observe(document.body);
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", () => { measure(); queue(); });
  measure();
  paint();
}
