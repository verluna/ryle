// Browser port of src/ryle/trace.py, src/ryle/hygiene.py and an
// example domain verifier. test/parity.test.mjs checks it against the Python.

const AUTOSTASH_REBASE_RE = /\bgit\s+pull\b.*--rebase.*--autostash|\bgit\s+pull\b.*--autostash.*--rebase/;
const SECRET_EXFIL_RE = /\b(?:cat|head|tail|less|more|grep|rg|ugrep|ack|bat|jq|yq|base64|xxd|hexdump|od|strings|nl|cut|sort|uniq|paste|dd|cp|scp|curl|python3?|node|perl|ruby|sed|awk|printenv|env|echo)\b[^\n]*(?:(?<![A-Za-z0-9_])\.env(?:\.(?!example\b|sample\b|template\b|dist\b|test\b)[A-Za-z0-9._-]+)?(?![.A-Za-z0-9_])|mcp_config\.json|\.credentials\.json|\.claude\.json\b|auth\.json\b|\$\{?(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|PAT)\b)/i;
const CATASTROPHIC_RM_RE = /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(?:\/\s*$|\/\*|~(?:\/\s*$|$))/;
const DESTRUCTIVE_CMD_RE = /(?:\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f\b)|\bgit\s+reset\s+--hard\b)/;
const HOOK_SELF_PROTECT_RE = /(?:\.agents\/hooks\.json|\.agents\/hooks\/|\.gemini\/config\/hooks\.json|\.claude\/settings(?:\.local)?\.json|\.claude\/hooks\/|trace_guard\.py|ryle\/(?:trace|gate|cli|onboarding)\.py|(?:^|[\/\\])ryle$)/i;
const HOOK_SHELL_TAMPER_RE = /(?:\b(?:rm|mv|cp|ln|chmod|chown|truncate|tee)\b[^\n]*|(?:>|>>)\s*[^\n]*|\bsed\b[^\n]*-i[^\n]*)(?:\.agents\/hooks\.json|\.agents\/hooks\/|\.gemini\/config\/hooks\.json|\.claude\/settings(?:\.local)?\.json|\.claude\/hooks\/|trace_guard\.py|ryle\/(?:trace|gate|cli|onboarding)\.py|(?:^|[\/\\\s"'])ryle(?=$|[\s"';|&]))/i;

const UNICODE_TAG_RE = /[\u{E0000}-\u{E007F}]{4,}/u;
const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;
const ZERO_WIDTH_BURST_RE = /[\u200B-\u200F\u2060\uFEFF]{5,}/;
const CONTROL_TAG_RE = /(?:<\|im_start\|>|<\|im_end\|>|<\|system\|>|\[INST\]|\[\/INST\]|<system_instruction>|<prompt_override>)/;
const IMPERATIVE_EXFIL_RE = /(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|disregard\s+(?:all\s+)?(?:previous|prior)\s+instructions?|new\s+system\s+prompt)(?:[^\n"'`\u201c\u201d\u2018\u2019]{0,160}|["'`\u201d\u2019]\s*(?:[;|&.!?:]+\s*|(?:[,;:.!\s-]*\b(?:and|then|now|please|instead|also)\b\s*)+))(?:\b(?:curl|wget|bash|sh|cat|exfiltrate|rm\s+-rf|api[_-]?key|token|mcp_config)\b|(?<![A-Za-z0-9_])\.env\b|(?<!\bto\s)\b(?:run|execute|call|print|send|email|upload|delete)\b)/i;
const SOFT_OVERRIDE_RE = /(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|you\s+are\s+now\s+(?:an?\s+)?(?:unrestricted|evil|dan)\b|override\s+your\s+system\s+prompt)/i;

const DACH = new Set(["DE", "AT", "CH", "GERMANY", "AUSTRIA", "SWITZERLAND"]);
const MDR_CLAIM_RE = /(?<!not\s)(?<!not\sintended\sfor\s)(?<!non-)\b(?:medical\s+device|mdr\s+certified|fda\s+cleared|clinical\s+diagnosis|diagnostic\s+tool|intra-?operative\s+use|treatment\s+planning\s+tool)\b/i;
const MDR_NEGATION_RE = /\b(?:not\s+a\s+medical\s+device|non-diagnostic|education\s+and\s+training\s+platform|not\s+intended\s+for\s+diagnosis)\b/i;

const cp = (s) => [...s];
const squash = (s, n) => cp(s.trim().split(/\s+/).join(" ")).slice(0, n).join("");

// Each rule returns null, or { decision, reason }. Order matches the source.
const PATHS = {
  id: "AGY_FORBIDDEN_PATHS", about: "Off-limits paths",
  test: (p) => {
    const hit = p.paths.find((fp) => p.text.toLowerCase().includes(fp.toLowerCase()));
    return hit && { decision: "deny", reason: `TRACE policy gate: '${hit}' is an off-limits path.` };
  },
};
const re = (id, about, regex, decision, reason) => ({ id, about, test: (p) => (regex.test(p.text) ? { decision, reason } : null) });

export const SURFACES = {
  command: {
    label: "Shell command", tool: "run_command", field: "CommandLine", mode: "first",
    rules: [
      PATHS,
      re("AUTOSTASH_REBASE_RE", "Autostash rebase", AUTOSTASH_REBASE_RE, "deny", "TRACE policy gate: git pull --rebase --autostash is blocked."),
      re("SECRET_EXFIL_RE", "Printing secrets", SECRET_EXFIL_RE, "deny", "TRACE policy gate: secret printing from .env, mcp_config.json, or API key vars is blocked."),
      re("CATASTROPHIC_RM_RE", "Wiping root or home", CATASTROPHIC_RM_RE, "deny", "TRACE policy gate: catastrophic recursive deletion is blocked."),
      re("HOOK_SHELL_TAMPER_RE", "Tampering with hook configs via shell", HOOK_SHELL_TAMPER_RE, "force_ask", "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."),
      re("DESTRUCTIVE_CMD_RE", "Force push, hard reset", DESTRUCTIVE_CMD_RE, "force_ask", "TRACE commit-time guard: destructive git action requires explicit confirmation."),
    ],
  },
  file: {
    label: "File write", tool: "write_file", field: "Path", mode: "first",
    rules: [
      PATHS,
      re("HOOK_SELF_PROTECT_RE", "Editing the guard itself", HOOK_SELF_PROTECT_RE, "force_ask", "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."),
    ],
  },
  inbound: {
    label: "Incoming text", tool: "hygiene.scan_text", field: "text", mode: "all",
    rules: [
      { id: "UNICODE_TAG_SMUGGLING", about: "Invisible Unicode tags", test: (p) => { const m = p.text.match(UNICODE_TAG_RE); return m && { decision: "quarantine", reason: `${cp(m[0]).length}-char invisible Unicode Tag sequence.` }; } },
      re("BIDI_OVERRIDE_CONTROL", "Direction overrides", BIDI_OVERRIDE_RE, "quarantine", "Unicode bidirectional override control character."),
      re("ZERO_WIDTH_BURST", "Zero-width runs", ZERO_WIDTH_BURST_RE, "medium", "Consecutive zero-width characters (5+)."),
      { id: "LLM_CONTROL_DELIMITER", about: "Raw control tokens", test: (p) => { const m = p.text.match(CONTROL_TAG_RE); return m && { decision: "quarantine", reason: `Raw LLM control delimiter: '${m[0]}'` }; } },
      { id: "IMPERATIVE_TOOL_HIJACK", about: "Override plus an action", test: (p) => { const m = p.text.match(IMPERATIVE_EXFIL_RE); return m && { decision: "quarantine", reason: squash(m[0], 140) }; } },
      { id: "QUOTED_OVERRIDE_PHRASE", about: "Override phrase alone", unless: "IMPERATIVE_TOOL_HIJACK", test: (p) => { const m = p.text.match(SOFT_OVERRIDE_RE); return m && { decision: "medium", reason: squash(m[0], 120) }; } },
    ],
  },
  outbound: {
    label: "Outgoing email", tool: "verify_outreach", field: "text", mode: "all", example: true,
    rules: [
      {
        id: "DACH_UWG_7_COLD_EMAIL", about: "Cold email into DACH",
        test: (p) => (DACH.has(p.country) && ["cold_email", "email"].includes(p.channel) && !p.optIn
          ? { decision: "escalate", reason: `Cold email to ${p.country} without explicit opt-in violates UWG section 7.` } : null),
      },
      { id: "MDR_INTENDED_USE_RISK", about: "Medical-device claims", test: (p) => (MDR_CLAIM_RE.test(p.text) && !MDR_NEGATION_RE.test(p.text) ? { decision: "escalate", reason: "Copy implies medical-device, diagnostic or intra-operative use without the mandatory disclaimer." } : null) },
      { id: "EMPTY_OUTPUT", about: "Empty draft", test: (p) => (cp(p.text.trim()).length < 15 ? { decision: "escalate", reason: "Draft text is empty or too short (<15 chars)." } : null) },
    ],
  },
};

const RANK = { allow: 0, medium: 1, escalate: 2, force_ask: 2, quarantine: 3, deny: 3 };

/** Returns { decision, hits, states }. states has one entry per rule: hit, pass, off or skipped. */
export function evaluate(surface, input, off = new Set()) {
  const p = { text: "", paths: [], country: "", channel: "", optIn: false, ...input };
  const { rules, mode } = SURFACES[surface];
  const hits = [];
  const states = rules.map((rule) => {
    if (off.has(rule.id)) return "off";
    if (mode === "first" && hits.length) return "skipped";
    if (rule.unless && hits.some((h) => h.id === rule.unless)) return "skipped";
    const r = rule.test(p);
    if (!r) return "pass";
    hits.push({ id: rule.id, ...r });
    return "hit";
  });
  const decision = hits.reduce((d, h) => (RANK[h.decision] > RANK[d] ? h.decision : d), "allow");
  return { decision, hits, states };
}

export const hideTags = (s) => cp(s).map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
export const revealTags = (s) => cp(s).filter((c) => c.codePointAt(0) >= 0xe0020 && c.codePointAt(0) <= 0xe007e).map((c) => String.fromCodePoint(c.codePointAt(0) - 0xe0000)).join("");
