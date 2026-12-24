// Prices come from configs/model-cards.json (USD per million tokens, December 2026).
// test/parity.test.mjs fails if they drift.
export const MODELS = {
  "local-ollama": { name: "Local Ollama ($0)", in: 0, out: 0 },
  "gemini-3.5-flash-lite": { name: "Gemini 3.5 Flash-Lite", in: 0.1, out: 0.4 },
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", in: 1, out: 5 },
  "claude-sonnet-4-6": { name: "Claude Sonnet 4.6", in: 3, out: 15 },
  "gemini-4-neon": { name: "Gemini 4 Neon", in: 3.5, out: 18 },
  "claude-opus-5-6": { name: "Claude Opus 5.6", in: 4, out: 20 },
  "gemini-4-carbon": { name: "Gemini 4 Carbon", in: 6, out: 30 },
  "gpt-6.3-astra": { name: "GPT-6.3 Astra", in: 8, out: 40 },
};
export const CHEAP = "gemini-3.5-flash-lite";
export const FRONTIER = ["claude-sonnet-4-6", "gemini-4-neon", "claude-opus-5-6", "gemini-4-carbon", "gpt-6.3-astra"];
export const LADDERS = [
  { id: "google", label: "Flash-Lite -> Neon", cheap: "gemini-3.5-flash-lite", top: "gemini-4-neon" },
  { id: "local", label: "Local ($0) -> Sonnet", cheap: "local-ollama", top: "claude-sonnet-4-6" },
  { id: "claude", label: "Haiku -> Opus 5.6", cheap: "claude-haiku-5-5", top: "claude-opus-5-6" },
  { id: "openai", label: "Flash-Lite -> Astra", cheap: "gemini-3.5-flash-lite", top: "gpt-6.3-astra" },
];
export const STOP_RATE = 0.4;
export const STEP_LIMIT = 47;
const IN = 4000, OUT = 1000;

export const inputCost = (id) => (IN / 1e6) * MODELS[id].in;
export const taskCost = (id) => inputCost(id) + (OUT / 1e6) * MODELS[id].out;

/** routing.simulate_cost */
export const cascade = (tasks, rate, frontier = "gemini-4-neon", cheap = CHEAP) => tasks * (taskCost(cheap) + rate * taskCost(frontier));

/** Expected attempts when every failure is retried, up to the step limit. */
export const blindAttempts = (f) => (1 - f ** STEP_LIMIT) / (1 - f);

export function monthly({ tasks, fail, frontier, stopRule, attribution }) {
  const top = taskCost(frontier);
  const tripped = stopRule && fail > STOP_RATE;
  const retry = attribution ? 1 : blindAttempts(fail);
  const bare = tasks * blindAttempts(fail) * top;
  const guarded = tripped ? tasks * top * retry : tasks * (taskCost(CHEAP) + fail * top * retry);
  return {
    bare, guarded, saved: bare - guarded, tripped,
    stopRuleDelta: tripped ? guarded - tasks * (taskCost(CHEAP) + fail * top * retry) : 0,
    toPerson: attribution ? Math.round(tasks * (tripped ? fail : fail * fail)) : 0,
  };
}

/** One incident: the frontier provider returns one 429, then mid_prefill_503 every time. */
export function replay({ harness, fail, frontier, stopRule, attribution }) {
  const steps = [];
  const top = MODELS[frontier].name;
  const add = (kind, text, usd) => steps.push({ n: steps.length + 1, kind, text, usd });
  if (harness && !(stopRule && fail > STOP_RATE)) add("cheap", `${MODELS[CHEAP].name} answers. Check fails, escalate.`, taskCost(CHEAP));
  add("retry", `${top}: HTTP 429. Never arrived, retry is safe.`, 0);
  if (!harness) steps[0].text = `${top}: HTTP 429. Retry.`;
  if (harness && attribution) {
    add("fault", `${top}: mid_prefill_503. It may have run.`, inputCost(frontier));
    add("halt", "Halt. Check the idempotency key before any retry.", 0);
    return steps;
  }
  while (steps.length < STEP_LIMIT) add("fault", `${top}: mid_prefill_503. Retry anyway.`, inputCost(frontier));
  return steps;
}
