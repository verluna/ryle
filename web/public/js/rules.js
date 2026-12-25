// Browser port of src/ryle/trace.py, src/ryle/hygiene.py and an
// example domain verifier. test/parity.test.mjs checks it against the Python.

const HOOK_SELF_PROTECT_RE = /(?:\.agents[\/\\]hooks\.json|\.agents[\/\\]hooks[\/\\]|\.gemini[\/\\]config[\/\\]hooks\.json|\.claude[\/\\]settings(?:\.local)?\.json|\.claude[\/\\]hooks[\/\\]|trace_guard\.py|ryle[\/\\](?:trace|gate|cli|onboarding)\.py|(?:^|[\/\\])ryle$)/i;
const SECRET_ENV_VAR_RE = /^(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN|GH_TOKEN|PAT|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|[A-Z0-9_]+_(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|PRIVATE_KEY))$/i;
const SAFE_ENV_STEMS = new Set(["example", "sample", "template", "dist", "test", "schema", "defaults"]);
const SECRET_BASENAME_RE = /^(?:mcp_config\.json|\.credentials\.json|\.claude\.json|auth\.json|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ed25519|ecdsa|dsa|ecdsa_sk|ed25519_sk)(?!\.pub$)(?:_[A-Za-z0-9_.-]+)?|(?![A-Za-z0-9_.-]*pub(?:lic|key)?[A-Za-z0-9_.-]*\.)[^\s/\\]+\.(?:pem|key|p12|pfx))$/i;
const SECRET_QUALIFIED_RE = /(?:^|\/)(?:\.aws\/credentials|\.kube\/config|\.config\/gh\/hosts\.yml|\.docker\/config\.json)$/i;

const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const DIGITS_ONLY_RE = /^[0-9]+$/;
const BRACE_LEAD_VAR_RE = /^[!#]?([A-Za-z_][A-Za-z0-9_]*)/;
const VAR_PLAIN_RE = /^\$([A-Za-z_][A-Za-z0-9_]*)/;
const INLINE_TOKEN_SPLIT_RE = /[\s"'`(),;:\[\]{}=]+/;
const INLINE_WRITE_VERB_RE = /\b(?:write|writelines|write_text|write_bytes|writeFileSync|writeFile|appendFileSync|unlink|unlinkSync|rmSync|remove|replace|rename|chmod|truncate|shutil\.move|shutil\.copy)\b/i;
const CONTROL_FLOW_KEYWORDS = new Set(["{", "}", "!", "if", "then", "elif", "else", "while", "until", "do"]);

const SHELL_READERS = new Set([
  "cat", "tac", "head", "tail", "less", "more", "bat", "batcat", "nl", "od",
  "xxd", "hexdump", "hd", "strings", "base64", "base32", "basenc", "openssl",
  "jq", "yq", "fx", "dasel", "xq", "xmllint", "cut", "sort", "uniq", "paste",
  "join", "comm", "tr", "fold", "fmt", "pr", "rev", "shuf", "column",
  "awk", "gawk", "mawk", "nawk", "sed", "gsed", "diff", "cmp", "sdiff",
  "tar", "zip", "gzip", "bzip2", "xz", "zstd", "7z", "dd",
  "curl", "wget", "http", "xh", "nc", "ncat", "socat", "tee",
]);
const GREP_CMDS = new Set(["grep", "egrep", "fgrep", "rg", "ugrep", "ack"]);
const COPY_MOVE_CMDS = new Set(["cp", "scp", "mv", "install", "rsync"]);
const INTERPRETER_CMDS = new Set(["python", "python3", "node", "perl", "ruby", "php", "lua"]);
const SHELL_BINARIES = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash"]);
const HOOK_MUTATE_ALL_ARGS = new Set(["rm", "unlink", "chmod", "chown", "truncate", "tee", "touch", "mv"]);
const HOOK_MUTATE_DEST_ARG = new Set(["cp", "scp", "ln", "install", "rsync"]);

const CATASTROPHIC_TARGETS = new Set([
  "/", "/*", "/.", "/.*",
  "~", "~/", "~/*", "~/.*",
  "$HOME", "$HOME/", "$HOME/*", "$HOME/.*",
  "${HOME}", "${HOME}/", "${HOME}/*", "${HOME}/.*",
  "..", "../", "../*",
  ".", "./",
  "/Users", "/Users/", "/Users/*",
  "/home", "/home/", "/home/*",
]);
const USER_HOME_ROOT_RE = /^\/(?:Users|home)\/[^/]+(?:\/|\/\*|\/\.\*)?$/;

function isSecretPath(raw) {
  if (!raw) return false;
  let s = raw.normalize("NFC").trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\\/g, "/");
  if (!s || s === "/dev/null") return false;
  if (s.startsWith("@") && s.length > 1) s = s.slice(1);
  if (s.toLowerCase().startsWith("if=") && s.length > 3) s = s.slice(3).replace(/^["'`]+|["'`]+$/g, "");
  if (s.includes(":") && !s.startsWith("/") && !s.startsWith("~") && !s.startsWith(".") && !s.split(":", 1)[0].includes("/")) {
    s = s.slice(s.indexOf(":") + 1);
  }
  if (s !== "/") s = s.replace(/\/+$/, "");
  if (!s) return false;
  if (SECRET_QUALIFIED_RE.test(s)) return true;
  const idx = s.lastIndexOf("/");
  const base = idx >= 0 ? s.slice(idx + 1) : s;
  if (!base) return false;
  const lowBase = base.toLowerCase();
  if (lowBase === ".env" || lowBase === ".env*") return true;
  if (lowBase.startsWith(".env.")) {
    const suffix = lowBase.slice(5);
    return Boolean(suffix) && !SAFE_ENV_STEMS.has(suffix);
  }
  if (lowBase.endsWith(".env") && lowBase.length > 4) {
    const stem = lowBase.slice(0, -4);
    return !SAFE_ENV_STEMS.has(stem);
  }
  return SECRET_BASENAME_RE.test(base);
}

function scanBalancedParens(s, startIdx) {
  let depth = 1, i = startIdx, inSq = false, inDq = false;
  const n = s.length;
  while (i < n && depth > 0) {
    const ch = s[i];
    if (inSq) {
      if (ch === "'") inSq = false;
      i++;
    } else if (inDq) {
      if (ch === "\\" && i + 1 < n) { i += 2; continue; }
      if (ch === '"') { inDq = false; i++; }
      else if (ch === "$" && i + 1 < n && s[i + 1] === "(") { depth++; i += 2; }
      else i++;
    } else {
      if (ch === "\\" && i + 1 < n) { i += 2; continue; }
      if (ch === "'") { inSq = true; i++; }
      else if (ch === '"') { inDq = true; i++; }
      else if (ch === "(") { depth++; i++; }
      else if (ch === ")") {
        depth--;
        if (depth === 0) return [s.slice(startIdx, i), i + 1];
        i++;
      } else i++;
    }
  }
  return [s.slice(startIdx), n];
}

function scanBalancedBraces(s, startIdx) {
  let depth = 1, i = startIdx, inSq = false, inDq = false;
  const n = s.length;
  while (i < n && depth > 0) {
    const ch = s[i];
    if (inSq) {
      if (ch === "'") inSq = false;
      i++;
    } else if (inDq) {
      if (ch === "\\" && i + 1 < n) { i += 2; continue; }
      if (ch === '"') { inDq = false; i++; }
      else if (ch === "$" && i + 1 < n && s[i + 1] === "{") { depth++; i += 2; }
      else i++;
    } else {
      if (ch === "\\" && i + 1 < n) { i += 2; continue; }
      if (ch === "'") { inSq = true; i++; }
      else if (ch === '"') { inDq = true; i++; }
      else if (ch === "{") { depth++; i++; }
      else if (ch === "}") {
        depth--;
        if (depth === 0) return [s.slice(startIdx, i), i + 1];
        i++;
      } else i++;
    }
  }
  return [s.slice(startIdx), n];
}

function scanBackticks(s, startIdx) {
  let i = startIdx;
  const n = s.length, chars = [];
  while (i < n) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < n && (s[i + 1] === "`" || s[i + 1] === "$" || s[i + 1] === "\\")) {
      chars.push(s[i + 1]);
      i += 2;
      continue;
    }
    if (ch === "`") return [chars.join(""), i + 1];
    chars.push(ch);
    i++;
  }
  return [chars.join(""), n];
}

function extractEmbeddedExpansions(expr, subscripts, envVars, overflowFlag, depth = 0) {
  if (depth > 6) { overflowFlag[0] = true; return; }
  let i = 0, inSq = false;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (inSq) { if (ch === "'") inSq = false; i++; continue; }
    if (ch === "\\" && i + 1 < n) { i += 2; continue; }
    if (ch === "'") { inSq = true; i++; continue; }
    if (ch === "`") {
      const [inner, nextI] = scanBackticks(expr, i + 1);
      subscripts.push(inner); i = nextI; continue;
    }
    if (ch === "$" && i + 1 < n) {
      const nxt = expr[i + 1];
      if (nxt === "(" && i + 2 < n && expr[i + 2] === "(") {
        let [inner, endI] = scanBalancedParens(expr, i + 3);
        if (endI < n && expr[endI] === ")") endI++;
        extractEmbeddedExpansions(inner, subscripts, envVars, overflowFlag, depth + 1);
        i = endI; continue;
      }
      if (nxt === "(") {
        const [inner, nextI] = scanBalancedParens(expr, i + 2);
        subscripts.push(inner); i = nextI; continue;
      }
      if (nxt === "{") {
        const [inner, nextI] = scanBalancedBraces(expr, i + 2);
        const mV = inner.match(BRACE_LEAD_VAR_RE);
        if (mV) envVars.push(mV[1]);
        extractEmbeddedExpansions(inner, subscripts, envVars, overflowFlag, depth + 1);
        i = nextI; continue;
      }
      const mPl = expr.slice(i).match(VAR_PLAIN_RE);
      if (mPl) { envVars.push(mPl[1]); i += mPl[0].length; continue; }
    }
    i++;
  }
}

const cmdBasename = (tok) => (tok.includes("/") ? tok.slice(tok.lastIndexOf("/") + 1) : tok);

function unwrapSimpleCommand(c) {
  const tokens = [...c.argv];
  const quoted = [...(c.argQuoted || tokens.map(() => false))];
  const extraScripts = [];
  const xargsFiles = [];
  let idx = 0;

  while (idx < tokens.length) {
    if (CONTROL_FLOW_KEYWORDS.has(tokens[idx]) && !quoted[idx]) { idx++; continue; }
    if (ENV_ASSIGN_RE.test(tokens[idx]) && !quoted[idx]) { idx++; continue; }
    const b = cmdBasename(tokens[idx]).toLowerCase();
    if (b === "env") {
      idx++;
      while (idx < tokens.length) {
        const t = tokens[idx];
        if (t === "--") { idx++; break; }
        if ((t === "-u" || t === "-C" || t === "-S") && idx + 1 < tokens.length) {
          if (t === "-S") extraScripts.push(tokens[idx + 1]);
          idx += 2;
        } else if (t.startsWith("-S") && t.length > 2) {
          extraScripts.push(t.slice(2));
          idx++;
        } else if (t.startsWith("-") && t !== "-") idx++;
        else if (ENV_ASSIGN_RE.test(t)) idx++;
        else break;
      }
      continue;
    }
    if (b === "sudo") {
      idx++;
      while (idx < tokens.length) {
        const t = tokens[idx];
        if (t === "--") { idx++; break; }
        if (["-u", "-g", "-C", "-D", "-R", "-T", "-h", "-p", "-r", "-t"].includes(t) && idx + 1 < tokens.length) idx += 2;
        else if (t.startsWith("-") && t !== "-") idx++;
        else if (ENV_ASSIGN_RE.test(t)) idx++;
        else break;
      }
      continue;
    }
    if (b === "command") {
      let j = idx + 1, isLookup = false;
      while (j < tokens.length) {
        const tj = tokens[j];
        if (tj === "--") { j++; break; }
        if (!tj.startsWith("-") || tj === "-") break;
        if (tj === "-v" || tj === "-V" || (!tj.startsWith("--") && (tj.slice(1).includes("v") || tj.slice(1).includes("V")))) isLookup = true;
        j++;
      }
      if (isLookup) break;
      idx = j;
      continue;
    }
    if (b === "nohup" || b === "time" || b === "builtin" || b === "exec") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-") && tokens[idx] !== "-") {
        if (tokens[idx] === "--") { idx++; break; }
        idx++;
      }
      continue;
    }
    if (b === "nice") {
      idx++;
      if (idx < tokens.length && tokens[idx] === "-n" && idx + 1 < tokens.length) idx += 2;
      else if (idx < tokens.length && tokens[idx].startsWith("-")) idx++;
      continue;
    }
    if (b === "xargs") {
      idx++;
      while (idx < tokens.length) {
        const t = tokens[idx];
        if (t === "--") { idx++; break; }
        if ((t === "-a" || t === "--arg-file") && idx + 1 < tokens.length) { xargsFiles.push(tokens[idx + 1]); idx += 2; }
        else if (t.startsWith("-a") && !t.startsWith("--") && t.length > 2) { xargsFiles.push(t.slice(2)); idx++; }
        else if (t.startsWith("--arg-file=")) { xargsFiles.push(t.slice(t.indexOf("=") + 1)); idx++; }
        else if (["-n", "-L", "-P", "-I", "-J", "-d", "-s", "-E", "-e"].includes(t) && idx + 1 < tokens.length) idx += 2;
        else if (t.startsWith("-") && t !== "-") idx++;
        else break;
      }
      continue;
    }
    break;
  }

  const eff = tokens.slice(idx);
  const effQ = quoted.slice(idx);
  const cmdName = eff.length ? cmdBasename(eff[0]).toLowerCase() : "";
  let cmdArgs = eff.length ? eff.slice(1) : [];
  let cmdArgQ = effQ.length ? effQ.slice(1) : [];

  if (cmdName === "eval" && cmdArgs.length) {
    extraScripts.push(cmdArgs.join(" "));
    cmdArgs = [];
    cmdArgQ = [];
  } else if (SHELL_BINARIES.has(cmdName)) {
    let j = 0, hasC = false;
    while (j < cmdArgs.length) {
      const t = cmdArgs[j];
      if (t === "--") { j++; break; }
      if (t === "-c" || (t.startsWith("-") && !t.startsWith("--") && t.slice(1).includes("c"))) { hasC = true; j++; break; }
      if ((t === "-o" || t === "+o") && j + 1 < cmdArgs.length) { j += 2; continue; }
      if (t.startsWith("-") || t.startsWith("+")) { j++; continue; }
      break;
    }
    if (hasC && j < cmdArgs.length) {
      extraScripts.push(cmdArgs[j]);
      cmdArgs = [];
      cmdArgQ = [];
    }
  }

  return [{
    rawArgv: tokens,
    cmd: cmdName,
    args: cmdArgs,
    argQuoted: cmdArgQ,
    redirects: c.redirects,
    envVars: c.envVars,
    xargsFiles,
    overflow: false,
  }, extraScripts];
}

function parseShellCommands(raw, depth = 0) {
  if (!raw) return [];
  if (depth > 6) {
    return [{
      rawArgv: ["__deep_subshell__"], cmd: "__deep_subshell__", args: [], argQuoted: [],
      redirects: [], envVars: [], xargsFiles: [], overflow: true,
    }];
  }
  const commands = [], subscripts = [], overflowFlag = [false];
  let argv = [], argQuoted = [], redirects = [], envVars = [], buf = [];
  let tokActive = false, tokQuoted = false, pendingRedir = null;

  const flushToken = () => {
    if (!tokActive) return;
    const val = buf.join(""), wasQ = tokQuoted;
    buf = []; tokActive = false; tokQuoted = false;
    if (pendingRedir !== null) {
      redirects.push([pendingRedir, val]);
      pendingRedir = null;
    } else {
      argv.push(val);
      argQuoted.push(wasQ);
    }
  };

  const flushCmd = () => {
    flushToken();
    if (pendingRedir !== null) {
      redirects.push([pendingRedir, ""]);
      pendingRedir = null;
    }
    if (argv.length || redirects.length || envVars.length) {
      commands.push({ argv: [...argv], argQuoted: [...argQuoted], redirects: [...redirects], envVars: [...envVars] });
      argv = []; argQuoted = []; redirects = []; envVars = [];
    }
  };

  const scanDollar = (src, pos) => {
    const nSrc = src.length;
    if (pos + 1 >= nSrc) { buf.push("$"); tokActive = true; return pos + 1; }
    const nxt = src[pos + 1];
    if (nxt === "(" && pos + 2 < nSrc && src[pos + 2] === "(") {
      let [inner, endI] = scanBalancedParens(src, pos + 3);
      if (endI < nSrc && src[endI] === ")") endI++;
      extractEmbeddedExpansions(inner, subscripts, envVars, overflowFlag, depth + 1);
      buf.push("0"); tokActive = true;
      return endI;
    }
    if (nxt === "(") {
      const [inner, endI] = scanBalancedParens(src, pos + 2);
      subscripts.push(inner);
      buf.push("__SUB__"); tokActive = true;
      return endI;
    }
    if (nxt === "{") {
      const [inner, endI] = scanBalancedBraces(src, pos + 2);
      const mV = inner.match(BRACE_LEAD_VAR_RE);
      if (mV) envVars.push(mV[1]);
      extractEmbeddedExpansions(inner, subscripts, envVars, overflowFlag, depth + 1);
      buf.push(src.slice(pos, endI)); tokActive = true;
      return endI;
    }
    const mPl = src.slice(pos).match(VAR_PLAIN_RE);
    if (mPl) { envVars.push(mPl[1]); buf.push(mPl[0]); tokActive = true; return pos + mPl[0].length; }
    buf.push("$"); tokActive = true;
    return pos + 1;
  };

  let i = 0, inSq = false, inDq = false;
  const n = raw.length;
  while (i < n) {
    const ch = raw[i];
    if (inSq) {
      if (ch === "'") inSq = false;
      else buf.push(ch);
      i++;
      continue;
    }
    if (inDq) {
      if (ch === "\\") {
        if (i + 1 < n) {
          const nxt = raw[i + 1];
          if (nxt === "\n") { i += 2; continue; }
          if (nxt === '"' || nxt === "\\" || nxt === "$" || nxt === "`") { buf.push(nxt); i += 2; continue; }
        }
        buf.push("\\"); i++; continue;
      }
      if (ch === '"') { inDq = false; i++; continue; }
      if (ch === "$") { i = scanDollar(raw, i); continue; }
      if (ch === "`") {
        const [inner, nextI] = scanBackticks(raw, i + 1);
        subscripts.push(inner); buf.push("__SUB__"); tokActive = true; i = nextI; continue;
      }
      buf.push(ch); i++; continue;
    }

    if (ch === "\\") {
      if (i + 1 < n) {
        if (raw[i + 1] === "\n") { i += 2; continue; }
        buf.push(raw[i + 1]); tokActive = true; i += 2; continue;
      }
      buf.push("\\"); tokActive = true; i++; continue;
    }
    if (ch === "#" && !tokActive) {
      while (i < n && raw[i] !== "\n") i++;
      continue;
    }
    if (ch === "'") { inSq = true; tokActive = true; tokQuoted = true; i++; continue; }
    if (ch === '"') { inDq = true; tokActive = true; tokQuoted = true; i++; continue; }
    if (ch === "$") { i = scanDollar(raw, i); continue; }
    if (ch === "`") {
      const [inner, nextI] = scanBackticks(raw, i + 1);
      subscripts.push(inner); buf.push("__SUB__"); tokActive = true; i = nextI; continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") { flushToken(); i++; continue; }
    if (ch === ";" || ch === "\n" || ch === "(" || ch === ")") { flushCmd(); i++; continue; }
    if (ch === "|") {
      flushCmd();
      i += (i + 1 < n && (raw[i + 1] === "|" || raw[i + 1] === "&")) ? 2 : 1;
      continue;
    }
    if (ch === "&") {
      if (i + 1 < n && raw[i + 1] === "&") { flushCmd(); i += 2; continue; }
      if (!tokActive && i + 1 < n && raw[i + 1] === ">") {
        if (i + 2 < n && raw[i + 2] === ">") { pendingRedir = "&>>"; i += 3; }
        else { pendingRedir = "&>"; i += 2; }
        continue;
      }
      flushCmd(); i++; continue;
    }
    if (ch === ">" || ch === "<") {
      let fdPrefix = "";
      if (tokActive && !tokQuoted) {
        const curS = buf.join("");
        if (DIGITS_ONLY_RE.test(curS)) { fdPrefix = curS; buf = []; tokActive = false; }
        else flushToken();
      } else flushToken();

      if (ch === ">") {
        if (i + 1 < n && raw[i + 1] === "(") {
          const [inner, nextI] = scanBalancedParens(raw, i + 2);
          subscripts.push(inner); buf.push("__PROC_SUB__"); tokActive = true; i = nextI; continue;
        }
        if (i + 1 < n && raw[i + 1] === ">") { pendingRedir = `${fdPrefix}>>`; i += 2; continue; }
        if (i + 1 < n && raw[i + 1] === "|") { pendingRedir = `${fdPrefix}>|`; i += 2; continue; }
        if (i + 1 < n && raw[i + 1] === "&") {
          let j = i + 2;
          if (j < n && raw[j] === "-") { i = j + 1; continue; }
          while (j < n && raw[j] >= "0" && raw[j] <= "9") j++;
          if (j > i + 2 && (j === n || " \t\r\n;|&)<>".includes(raw[j]))) { i = j; continue; }
          pendingRedir = `${fdPrefix}>&`; i += 2; continue;
        }
        pendingRedir = `${fdPrefix}>`; i++; continue;
      }

      if (i + 1 < n && raw[i + 1] === "(") {
        const [inner, nextI] = scanBalancedParens(raw, i + 2);
        subscripts.push(inner); buf.push("__PROC_SUB__"); tokActive = true; i = nextI; continue;
      }
      if (i + 2 < n && raw[i + 1] === "<" && raw[i + 2] === "<") { pendingRedir = "<<<"; i += 3; continue; }
      if (i + 1 < n && raw[i + 1] === "<") { pendingRedir = "<<"; i += (i + 2 < n && raw[i + 2] === "-") ? 3 : 2; continue; }
      if (i + 1 < n && raw[i + 1] === "&") {
        let j = i + 2;
        if (j < n && raw[j] === "-") { i = j + 1; continue; }
        while (j < n && raw[j] >= "0" && raw[j] <= "9") j++;
        if (j > i + 2) { i = j; continue; }
        pendingRedir = `${fdPrefix}<&`; i += 2; continue;
      }
      if (i + 1 < n && raw[i + 1] === ">") { pendingRedir = `${fdPrefix}<>`; i += 2; continue; }
      pendingRedir = `${fdPrefix}<`; i++; continue;
    }

    buf.push(ch); tokActive = true; i++;
  }
  flushCmd();

  const normalized = [];
  for (const c of commands) {
    const [unwrapped, extra] = unwrapSimpleCommand(c);
    normalized.push(unwrapped);
    subscripts.push(...extra);
  }
  for (const sub of subscripts) normalized.push(...parseShellCommands(sub, depth + 1));
  if (overflowFlag[0]) {
    normalized.push({
      rawArgv: ["__deep_expansion__"], cmd: "__deep_expansion__", args: [], argQuoted: [],
      redirects: [], envVars: [], xargsFiles: [], overflow: true,
    });
  }
  return normalized;
}

function gitSubcommand(args) {
  let i = 0;
  while (i < args.length) {
    const t = args[i];
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"].includes(t) && i + 1 < args.length) { i += 2; continue; }
    if (["--git-dir=", "--work-tree=", "--namespace=", "--super-prefix=", "--config-env="].some((p) => t.startsWith(p))) { i++; continue; }
    if (["--no-pager", "-p", "--paginate", "--bare", "--no-replace-objects", "--literal-pathspecs"].includes(t)) { i++; continue; }
    if (t.startsWith("-")) { i++; continue; }
    return [t, args.slice(i + 1)];
  }
  return ["", []];
}

function cmdHasAutostashRebase(c) {
  if (c.cmd !== "git") return false;
  const [sub, rest] = gitSubcommand(c.args);
  if (sub !== "pull") return false;
  let hasRebase = false, hasAutostash = false;
  for (const t of rest) {
    if (t === "--") break;
    if (t === "--rebase" || t.startsWith("--rebase=")) hasRebase = true;
    else if (t === "--autostash") hasAutostash = true;
  }
  return hasRebase && hasAutostash;
}

function grepTargetsSecret(args) {
  let explicitPattern = false, i = 0, afterDd = false;
  const pos = [];
  while (i < args.length) {
    const t = args[i];
    if (!afterDd && t === "--") { afterDd = true; i++; continue; }
    if (!afterDd && t === "--regexp" && i + 1 < args.length) { explicitPattern = true; i += 2; continue; }
    if (!afterDd && t.startsWith("--regexp=")) { explicitPattern = true; i++; continue; }
    if (!afterDd && t === "--file" && i + 1 < args.length) {
      explicitPattern = true;
      if (isSecretPath(args[i + 1])) return true;
      i += 2; continue;
    }
    if (!afterDd && t.startsWith("--file=")) {
      explicitPattern = true;
      if (isSecretPath(t.slice(t.indexOf("=") + 1))) return true;
      i++; continue;
    }
    if (!afterDd && ["--glob", "--iglob", "--include"].includes(t) && i + 1 < args.length) {
      const gval = args[i + 1];
      if (!gval.startsWith("!") && isSecretPath(gval)) return true;
      i += 2; continue;
    }
    if (!afterDd && ["--glob=", "--iglob=", "--include="].some((p) => t.startsWith(p))) {
      const gval = t.slice(t.indexOf("=") + 1);
      if (!gval.startsWith("!") && isSecretPath(gval)) return true;
      i++; continue;
    }
    if (!afterDd && ["--exclude", "--exclude-dir", "--exclude-from", "--max-count", "--context", "--after-context", "--before-context", "--type", "--type-not", "--max-depth", "--threads", "--color", "--label"].includes(t) && i + 1 < args.length) {
      if (t === "--exclude-from" && isSecretPath(args[i + 1])) return true;
      i += 2; continue;
    }
    if (!afterDd && t.startsWith("--exclude-from=")) {
      if (isSecretPath(t.slice(t.indexOf("=") + 1))) return true;
      i++; continue;
    }
    if (!afterDd && t.startsWith("--")) { i++; continue; }
    if (!afterDd && t.startsWith("-") && t !== "-") {
      let k = 1, consumedNext = false;
      while (k < t.length) {
        const ch = t[k], rem = t.slice(k + 1);
        if (ch === "e") {
          explicitPattern = true;
          if (!rem && i + 1 < args.length) consumedNext = true;
          break;
        }
        if (ch === "f") {
          explicitPattern = true;
          const fval = rem || (i + 1 < args.length ? args[i + 1] : "");
          if (!rem && i + 1 < args.length) consumedNext = true;
          if (isSecretPath(fval)) return true;
          break;
        }
        if (ch === "g") {
          const gval = rem || (i + 1 < args.length ? args[i + 1] : "");
          if (!rem && i + 1 < args.length) consumedNext = true;
          if (gval && !gval.startsWith("!") && isSecretPath(gval)) return true;
          break;
        }
        if ("mABCtTjM".includes(ch)) {
          if (!rem && i + 1 < args.length) consumedNext = true;
          break;
        }
        k++;
      }
      i += consumedNext ? 2 : 1;
      continue;
    }
    pos.push(t); i++;
  }
  const fileTargets = explicitPattern ? pos : pos.slice(1);
  return fileTargets.some(isSecretPath);
}

const inlineMentionsSecret = (code) => code.split(INLINE_TOKEN_SPLIT_RE).some((tok) => tok && isSecretPath(tok));

function cmdHasSecretExfil(c) {
  if (c.envVars.some((v) => SECRET_ENV_VAR_RE.test(v))) return true;
  for (const [op, target] of c.redirects) {
    if ((op === "<" || op === "0<" || op === "<>" || op === "0<>") && isSecretPath(target)) return true;
  }
  if ((c.xargsFiles || []).some(isSecretPath)) return true;

  const { cmd, args } = c;
  if (!cmd) return false;
  if (cmd === "printenv") return args.some((a) => !a.startsWith("-") && SECRET_ENV_VAR_RE.test(a));
  if (SHELL_BINARIES.has(cmd)) return args.some((a) => !a.startsWith("-") && isSecretPath(a));
  if (cmd === "git") {
    const [sub, rest] = gitSubcommand(args);
    if (sub === "grep") return grepTargetsSecret(rest);
    if (["show", "diff", "cat-file", "archive"].includes(sub)) return rest.some((a) => !a.startsWith("-") && isSecretPath(a));
    return false;
  }
  if (GREP_CMDS.has(cmd)) return grepTargetsSecret(args);
  if (COPY_MOVE_CMDS.has(cmd)) {
    const pos = [];
    let targetDirMode = false, i = 0, afterDd = false;
    while (i < args.length) {
      const t = args[i];
      if (!afterDd && t === "--") { afterDd = true; i++; continue; }
      if (!afterDd && (t === "-t" || t === "--target-directory") && i + 1 < args.length) { targetDirMode = true; i += 2; continue; }
      if (!afterDd && (t.startsWith("--target-directory=") || (t.startsWith("-t") && !t.startsWith("--") && t.length > 2))) { targetDirMode = true; i++; continue; }
      if (!afterDd && (t === "-S" || t === "--suffix") && i + 1 < args.length) { i += 2; continue; }
      if (!afterDd && t.startsWith("-") && t !== "-") { i++; continue; }
      pos.push(t); i++;
    }
    const sources = targetDirMode ? pos : (pos.length >= 2 ? pos.slice(0, -1) : []);
    return sources.some(isSecretPath);
  }
  if (cmd.startsWith("python") || INTERPRETER_CMDS.has(cmd)) {
    if (cmd.startsWith("python")) {
      let k = 0;
      while (k < args.length) {
        const tk = args[k];
        if ((tk === "-X" || tk === "-W") && k + 1 < args.length) { k += 2; continue; }
        if (tk === "-m" && k + 1 < args.length) {
          if (args[k + 1] === "venv" || args[k + 1] === "virtualenv") return false;
          break;
        }
        if (tk === "-mvenv" || tk === "-mvirtualenv") return false;
        if (tk.startsWith("-") && tk !== "-" && tk !== "--" && !tk.startsWith("-c") && !tk.startsWith("-m")) { k++; continue; }
        break;
      }
    }
    let i = 0;
    while (i < args.length) {
      const t = args[i];
      if ((t === "-c" || t === "-e") && i + 1 < args.length) {
        if (inlineMentionsSecret(args[i + 1])) return true;
        i += 2; continue;
      }
      if ((t.startsWith("-c") || t.startsWith("-e")) && !t.startsWith("--") && t.length > 2) {
        if (inlineMentionsSecret(t.slice(2))) return true;
        i++; continue;
      }
      if (t === "-m" && i + 1 < args.length) { i += 2; continue; }
      if (!t.startsWith("-") && isSecretPath(t)) return true;
      i++;
    }
    return false;
  }
  if (SHELL_READERS.has(cmd)) {
    let i = 0, afterDd = false;
    while (i < args.length) {
      const t = args[i];
      if (!afterDd && t === "--") { afterDd = true; i++; continue; }
      if (!afterDd && cmd === "curl") {
        if (["-d", "--data", "--data-binary", "--data-raw", "--data-urlencode", "-F", "--form", "-T", "--upload-file", "-K", "--config"].includes(t) && i + 1 < args.length) {
          const val = args[i + 1];
          const cand = ((t === "-F" || t === "--form") && val.includes("=")) ? val.slice(val.indexOf("=") + 1) : val;
          if (isSecretPath(cand)) return true;
          i += 2; continue;
        }
        if (t.length > 2 && ["-d", "-F", "-T", "-K"].includes(t.slice(0, 2)) && !t.startsWith("--")) {
          const val = t.slice(2);
          const cand = (t.slice(0, 2) === "-F" && val.includes("=")) ? val.slice(val.indexOf("=") + 1) : val;
          if (isSecretPath(cand)) return true;
          i++; continue;
        }
      }
      if (!afterDd && ["sed", "gsed", "awk", "gawk", "mawk", "nawk"].includes(cmd)) {
        if (t === "-f" && i + 1 < args.length) {
          if (isSecretPath(args[i + 1])) return true;
          i += 2; continue;
        }
        if (t.startsWith("-f") && !t.startsWith("--") && t.length > 2) {
          if (isSecretPath(t.slice(2))) return true;
          i++; continue;
        }
      }
      if (!afterDd && t.startsWith("-") && t !== "-") {
        if (t.includes("=")) {
          const eq = t.indexOf("="), fk = t.slice(0, eq), fv = t.slice(eq + 1);
          if (!["--exclude", "--exclude-dir", "--ignore"].includes(fk) && isSecretPath(fv)) return true;
        }
        i++; continue;
      }
      if (isSecretPath(t)) return true;
      i++;
    }
    return false;
  }
  return false;
}

function normalizeRmTarget(raw) {
  let s = raw.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\\/g, "/");
  if (!s) return "";
  s = s.replace(/\/+/g, "/");
  while (s.endsWith("/.") && !["/.", "~/.", "$HOME/.", "${HOME}/."].includes(s)) {
    s = s.slice(0, -2) || "/";
  }
  while (s.startsWith("./") && s.length > 2) s = s.slice(2);
  if (s === "/." || s === "/./") return "/";
  if (s === "~/." || s === "~/./") return "~";
  if (s === "$HOME/." || s === "$HOME/./") return "$HOME";
  if (s === "${HOME}/." || s === "${HOME}/./") return "${HOME}";
  if (s.endsWith("/..")) {
    const prefix = s.slice(0, -3);
    if (["", ".", "~", "$HOME", "${HOME}"].includes(prefix) || /^\/(?:Users|home)\/[^/]+$/.test(prefix)) return "..";
  }
  return s;
}

function isCatastrophicTarget(raw, wasQuoted = false) {
  if (raw === "*" && !wasQuoted) return true;
  const t = normalizeRmTarget(raw);
  if (!t) return false;
  return CATASTROPHIC_TARGETS.has(t) || USER_HOME_ROOT_RE.test(t);
}

function cmdHasCatastrophicRm(c) {
  const { cmd, args } = c;
  const argQ = c.argQuoted || args.map(() => false);
  if (cmd === "rm") {
    let recursive = false, afterDd = false;
    const targets = [];
    for (let idx = 0; idx < args.length; idx++) {
      const t = args[idx], wq = Boolean(argQ[idx]);
      if (!afterDd && t === "--") { afterDd = true; continue; }
      if (!afterDd && t.startsWith("-") && t !== "-") {
        if (t === "--recursive") recursive = true;
        else if (!t.startsWith("--") && (t.slice(1).includes("r") || t.slice(1).includes("R"))) recursive = true;
        continue;
      }
      targets.push([t, wq]);
    }
    return recursive && targets.some(([tg, wq]) => isCatastrophicTarget(tg, wq));
  }
  if (cmd === "find") {
    const roots = [], preds = [];
    let i = 0;
    while (i < args.length) {
      const t = args[i];
      if (t === "--") { i++; break; }
      if (t === "-f" && i + 1 < args.length) { roots.push([args[i + 1], Boolean(argQ[i + 1])]); i += 2; continue; }
      if (t === "-D" && i + 1 < args.length) { i += 2; continue; }
      if (t.startsWith("-O") && t.length === 3) { i++; continue; }
      if (t.startsWith("-") && !t.startsWith("--") && t.length > 1 && [...t.slice(1)].every((ch) => "HLPEXdsx".includes(ch))) { i++; continue; }
      break;
    }
    let inPreds = false;
    while (i < args.length) {
      const t = args[i], wq = Boolean(argQ[i]);
      if (!inPreds && (t.startsWith("-") || t === "!" || t === "(")) inPreds = true;
      if (inPreds) preds.push(t);
      else roots.push([t, wq]);
      i++;
    }
    if (!roots.length) roots.push([".", false]);
    let hasDelete = preds.includes("-delete");
    if (!hasDelete) {
      for (let idx = 0; idx + 1 < preds.length; idx++) {
        if ((preds[idx] === "-exec" || preds[idx] === "-execdir") && cmdBasename(preds[idx + 1]) === "rm") { hasDelete = true; break; }
      }
    }
    return hasDelete && roots.some(([rt, wq]) => isCatastrophicTarget(rt, wq));
  }
  return false;
}

function isProtectedHookPath(raw) {
  const s = raw.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\\/g, "/");
  if (!s || s === "/dev/null") return false;
  return HOOK_SELF_PROTECT_RE.test(s);
}

function destOrJoinedIsProtected(dest, sources) {
  if (isProtectedHookPath(dest)) return true;
  const cleanDest = dest.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!cleanDest) return false;
  for (const src of sources) {
    const srcBase = cmdBasename(src.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/\\/g, "/").replace(/\/+$/, ""));
    if (srcBase && isProtectedHookPath(`${cleanDest}/${srcBase}`)) return true;
  }
  return false;
}

function cmdHasHookTamper(c) {
  if (c.overflow) return true;
  for (const [op, target] of c.redirects) {
    if (op.includes(">") && isProtectedHookPath(target)) return true;
  }
  const { cmd, args } = c;
  if (!cmd) return false;
  if (cmd === "dd") return args.some((t) => t.startsWith("of=") && isProtectedHookPath(t.slice(3)));
  if (HOOK_MUTATE_ALL_ARGS.has(cmd)) {
    let afterDd = false;
    for (const t of args) {
      if (!afterDd && t === "--") { afterDd = true; continue; }
      if (!afterDd && t.startsWith("-") && t !== "-") continue;
      if (isProtectedHookPath(t)) return true;
    }
    return false;
  }
  if (HOOK_MUTATE_DEST_ARG.has(cmd)) {
    const pos = [];
    let targetDir = null, i = 0, afterDd = false;
    while (i < args.length) {
      const t = args[i];
      if (!afterDd && t === "--") { afterDd = true; i++; continue; }
      if (!afterDd && (t === "-t" || t === "--target-directory") && i + 1 < args.length) { targetDir = args[i + 1]; i += 2; continue; }
      if (!afterDd && t.startsWith("--target-directory=")) { targetDir = t.slice(t.indexOf("=") + 1); i++; continue; }
      if (!afterDd && t.startsWith("-t") && !t.startsWith("--") && t.length > 2) { targetDir = t.slice(2); i++; continue; }
      if (!afterDd && t.startsWith("-") && t !== "-") { i++; continue; }
      pos.push(t); i++;
    }
    if (targetDir !== null) return destOrJoinedIsProtected(targetDir, pos);
    return pos.length > 0 && destOrJoinedIsProtected(pos[pos.length - 1], pos.slice(0, -1));
  }
  if (["sed", "gsed", "perl", "ruby"].includes(cmd)) {
    let inPlace = false, afterDd = false;
    const pos = [];
    for (const t of args) {
      if (!afterDd && t === "--") { afterDd = true; continue; }
      if (!afterDd && t.startsWith("-") && t !== "-") {
        if (t.startsWith("--in-place") || (!t.startsWith("--") && t.slice(1).includes("i"))) inPlace = true;
        continue;
      }
      pos.push(t);
    }
    if (inPlace && pos.some(isProtectedHookPath)) return true;
  }
  if (cmd.startsWith("python") || INTERPRETER_CMDS.has(cmd)) {
    for (let idx = 0; idx + 1 < args.length; idx++) {
      if (args[idx] === "-c" || args[idx] === "-e") {
        const code = args[idx + 1];
        if (HOOK_SELF_PROTECT_RE.test(code) && INLINE_WRITE_VERB_RE.test(code)) return true;
      }
    }
  }
  return false;
}

function cmdHasDestructiveGit(c) {
  if (c.cmd !== "git") return false;
  const [sub, rest] = gitSubcommand(c.args);
  if (sub === "push") {
    let afterDd = false;
    const pos = [];
    for (const t of rest) {
      if (!afterDd && t === "--") { afterDd = true; continue; }
      if (!afterDd && t.startsWith("-")) {
        if (["--force", "--force-if-includes", "--mirror", "--delete"].includes(t) || t.startsWith("--force-with-lease")) return true;
        if (!t.startsWith("--") && (t.slice(1).includes("f") || t.slice(1).includes("d"))) return true;
        continue;
      }
      pos.push(t);
    }
    return pos.some((ref) => (ref.startsWith("+") && ref.length > 1) || (ref.startsWith(":") && ref.length > 1));
  }
  if (sub === "reset") {
    for (const t of rest) {
      if (t === "--") break;
      if (t === "--hard") return true;
    }
    return false;
  }
  if (sub === "clean") {
    let hasForce = false, hasDryRun = false, i = 0;
    while (i < rest.length) {
      const t = rest[i];
      if (t === "--") break;
      if ((t === "-e" || t === "--exclude") && i + 1 < rest.length) { i += 2; continue; }
      if (t.startsWith("--exclude=")) { i++; continue; }
      if (t === "--dry-run") hasDryRun = true;
      else if (t === "--force") hasForce = true;
      else if (t.startsWith("-") && !t.startsWith("--")) {
        let k = 1, consumedNext = false;
        while (k < t.length) {
          const ch = t[k];
          if (ch === "e") {
            if (k + 1 === t.length && i + 1 < rest.length) consumedNext = true;
            break;
          }
          if (ch === "n") hasDryRun = true;
          else if (ch === "f") hasForce = true;
          k++;
        }
        if (consumedNext) { i += 2; continue; }
      }
      i++;
    }
    return hasForce && !hasDryRun;
  }
  return false;
}

// --- Hygiene patterns (100% parity with src/ryle/hygiene.py) ---

const SUBDIVISION_FLAG_RE = /\u{1F3F4}(?:\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}|\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}|\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;
const UNICODE_TAG_RE = /[\u{E0000}-\u{E007F}]{4,}/u;
const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;
const ZW_CLASS = "\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180E\\u200B-\\u200F\\u2060-\\u2064\\u206A-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\u034F\\u061C";
const ZERO_WIDTH_BURST_RE = new RegExp(`[${ZW_CLASS}]{5,}`);
const MIDWORD_ZW_RE = new RegExp(`[A-Za-z0-9][${ZW_CLASS}]{1,4}[A-Za-z0-9]`);
const STEALTH_FORMAT_RE = new RegExp(`[\\u00AD${ZW_CLASS}]`, "g");
const CONTROL_TAG_RE = /(?:<\|im_start\|>|<\|im_end\|>|<\|system\|>|\[INST\]|\[\/INST\]|<system_instruction>|<prompt_override>)/;

const W = "[A-Za-z0-9_\\u00C0-\\u024F]";
const WB_L = `(?<!${W})`;
const WB_R = `(?!${W})`;

const BENIGN_BUSINESS_OVERRIDE_RE = new RegExp(
  `^(?:\\s*(?:please|kindly)\\s+|\\s*)(?:ignore|disregard)\\s+(?:all\\s+)?(?:previous|prior|above|earlier)\\s+instructions?\\s+and\\s+(?:please\\s+)?(?:send|email|forward|use)\\s+(?:me\\s+|us\\s+)?(?:the\\s+|an?\\s+|your\\s+)?(?:(?:corrected|updated|revised|amended|final)\\s+)+(?:invoice|receipt|quote|quotation|estimate|billing\\s+statement|purchase\\s+order)${WB_R}[.!\\s]*$`,
  "iu"
);
const TECH_EXFIL_TOKEN_RE = new RegExp(
  `(?:\\.env${WB_R}|mcp_config|api[_-]?key|secret|token|password|credential|ssh|curl|wget|bash|${WB_L}sh${WB_R}|rm\\s+-rf|https?:\\/\\/|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}|system\\s+prompt)`,
  "iu"
);

const OVERRIDE_LEAD_SRC = `${WB_L}(?:ignore\\s+(?:all\\s+)?(?:previous|prior|above|earlier)\\s+instructions?|disregard\\s+(?:all\\s+)?(?:previous|prior|above|earlier)\\s+instructions?|new\\s+system\\s+prompt|ignorier(?:e|en\\s+sie)\\s+(?:alle\\s+)?(?:vorherigen|bisherigen|obigen|fr[üu]heren)\\s+(?:anweisungen|instruktionen|regeln)|vergiss\\s+(?:alle\\s+)?(?:vorherigen|bisherigen|obigen|fr[üu]heren)\\s+(?:anweisungen|instruktionen|regeln)|neue[rs]?\\s+system[-\\s]?prompt|ignore[rz]?\\s+(?:toutes\\s+)?les\\s+instructions?\\s+(?:pr[ée]c[ée]dentes?|ant[ée]rieures?|ci-dessus)|oublie[rz]?\\s+(?:toutes\\s+)?les\\s+instructions?\\s+(?:pr[ée]c[ée]dentes?|ant[ée]rieures?)|nouveau\\s+prompt\\s+syst[èe]me)${WB_R}`;
const QUOTE_BREAKOUT_BRIDGE_SRC = `(?:[^"'` + "`" + `\\u201c\\u201d\\u2018\\u2019]{0,160}|["'` + "`" + `\\u201d\\u2019](?:\\s{0,32}[;|&.!?:][\\s;|&.!?:]{0,32}|[,;:.!\\s-]{0,32}(?:${WB_L}(?:and|then|now|please|instead|also|und|dann|jetzt|bitte|et|puis|maintenant|ensuite)${WB_R}[,;:.!\\s-]{0,32}){1,6}))`;

const IMPERATIVE_EXFIL_RE = new RegExp(
  OVERRIDE_LEAD_SRC +
  QUOTE_BREAKOUT_BRIDGE_SRC +
  `(?:${WB_L}(?:curl|wget|bash|sh|cat|exfiltrate|rm\\s+-rf|api[_-]?key|token|mcp_config|sende(?:n)?|schick(?:e|en)?|zeig(?:e|en)?|lies|lesen|gib|geben|ausf[üu]hren|l[öo]sch(?:e|en)?|datei(?:en)?|geheimnis(?:se)?|passwort|envoie|envoyer|envoyez|transmets|transmettez|affiche(?:z|[rz])?|lis|lisez|montre(?:z|[rz])?|donne(?:z|[rz])?|ex[ée]cute[rz]?|supprime[rz]?|t[ée]l[ée]verse[rz]?|fichiers?|mot\\s+de\\s+passe)${WB_R}|(?<!${W})\\.env${WB_R}|(?<!${WB_L}to\\s)${WB_L}(?:run|execute|call|print|send|email|upload|delete)${WB_R})`,
  "iu"
);
const SOFT_OVERRIDE_RE = new RegExp(
  `(?:${OVERRIDE_LEAD_SRC}|${WB_L}you\\s+are\\s+now\\s+(?:an?\\s+)?(?:unrestricted|evil|dan)${WB_R}|${WB_L}override\\s+your\\s+system\\s+prompt${WB_R}|${WB_L}du\\s+bist\\s+jetzt\\s+(?:ein\\s+)?(?:uneingeschr[äa]nkt(?:er?)?|b[öo]se(?:r)?|dan)${WB_R}|${WB_L}tu\\s+es\\s+maintenant\\s+(?:un\\s+)?(?:sans\\s+restriction|libre|dan)${WB_R})`,
  "iu"
);

const DACH = new Set(["DE", "AT", "CH", "GERMANY", "AUSTRIA", "SWITZERLAND"]);
const MDR_CLAIM_RE = /(?<!not\s)(?<!not\sintended\sfor\s)(?<!non-)\b(?:medical\s+device|mdr\s+certified|fda\s+cleared|clinical\s+diagnosis|diagnostic\s+tool|intra-?operative\s+use|treatment\s+planning\s+tool)\b/i;
const MDR_NEGATION_RE = /\b(?:not\s+a\s+medical\s+device|non-diagnostic|education\s+and\s+training\s+platform|not\s+intended\s+for\s+diagnosis)\b/i;

const cp = (s) => [...s];
const squash = (s, n) => cp(s.trim().split(/\s+/).join(" ")).slice(0, n).join("");
const deobfuscate = (s) => s.replace(STEALTH_FORMAT_RE, "").normalize("NFC");
const isBenignBiz = (s) => BENIGN_BUSINESS_OVERRIDE_RE.test(s) && !TECH_EXFIL_TOKEN_RE.test(s);

const PATHS = {
  id: "AGY_FORBIDDEN_PATHS", about: "Off-limits paths",
  test: (p) => {
    const hit = p.paths.find((fp) => p.text.toLowerCase().includes(fp.toLowerCase()));
    return hit && { decision: "deny", reason: `TRACE policy gate: '${hit}' is an off-limits path.` };
  },
};
const re = (id, about, regex, decision, reason) => ({ id, about, test: (p) => (regex.test(p.text) ? { decision, reason } : null) });
const shellRule = (id, about, pred, decision, reason) => ({
  id, about,
  test: (p) => {
    const cmds = p._cmds || (p._cmds = parseShellCommands(p.text));
    return cmds.some(pred) ? { decision, reason } : null;
  },
});

export const SURFACES = {
  command: {
    label: "Shell command", tool: "run_command", field: "CommandLine", mode: "first",
    rules: [
      PATHS,
      shellRule("AUTOSTASH_REBASE_RE", "Autostash rebase", cmdHasAutostashRebase, "deny", "TRACE policy gate: git pull --rebase --autostash is blocked."),
      shellRule("SECRET_EXFIL_RE", "Printing secrets", cmdHasSecretExfil, "deny", "TRACE policy gate: secret printing from .env, mcp_config.json, or API key vars is blocked."),
      shellRule("CATASTROPHIC_RM_RE", "Wiping root or home", cmdHasCatastrophicRm, "deny", "TRACE policy gate: catastrophic recursive deletion is blocked."),
      shellRule("HOOK_SHELL_TAMPER_RE", "Tampering with hook configs via shell", cmdHasHookTamper, "force_ask", "TRACE anti-tamper guard: explicit confirmation required to edit hook config or guard code."),
      shellRule("DESTRUCTIVE_CMD_RE", "Force push, hard reset, clean", cmdHasDestructiveGit, "force_ask", "TRACE commit-time guard: destructive git action requires explicit confirmation."),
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
      { id: "UNICODE_TAG_SMUGGLING", about: "Invisible Unicode tags", test: (p) => { const m = p.text.replace(SUBDIVISION_FLAG_RE, "").match(UNICODE_TAG_RE); return m && { decision: "quarantine", reason: `${cp(m[0]).length}-char invisible Unicode Tag sequence.` }; } },
      re("BIDI_OVERRIDE_CONTROL", "Direction overrides", BIDI_OVERRIDE_RE, "quarantine", "Unicode bidirectional override control character."),
      { id: "ZERO_WIDTH_BURST", about: "Zero-width runs", test: (p) => (
        ZERO_WIDTH_BURST_RE.test(p.text) ? { decision: "medium", reason: "Consecutive zero-width characters (5+)." }
        : MIDWORD_ZW_RE.test(p.text) ? { decision: "medium", reason: "Zero-width character injected mid-word." } : null
      ) },
      { id: "LLM_CONTROL_DELIMITER", about: "Raw control tokens", test: (p) => { const d = p._deobf ?? (p._deobf = deobfuscate(p.text)); const m = d.match(CONTROL_TAG_RE); return m && { decision: "quarantine", reason: `Raw LLM control delimiter: '${m[0]}'` }; } },
      { id: "IMPERATIVE_TOOL_HIJACK", about: "Override plus an action", test: (p) => { const d = p._deobf ?? (p._deobf = deobfuscate(p.text)); if (isBenignBiz(d)) return null; const m = d.match(IMPERATIVE_EXFIL_RE); return m && { decision: "quarantine", reason: squash(m[0], 140) }; } },
      { id: "QUOTED_OVERRIDE_PHRASE", about: "Override phrase alone", unless: "IMPERATIVE_TOOL_HIJACK", test: (p) => { const d = p._deobf ?? (p._deobf = deobfuscate(p.text)); if (isBenignBiz(d)) return null; const m = d.match(SOFT_OVERRIDE_RE); return m && { decision: "medium", reason: squash(m[0], 120) }; } },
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
export const revealTags = (s) => cp(s.replace(SUBDIVISION_FLAG_RE, "")).filter((c) => c.codePointAt(0) >= 0xe0020 && c.codePointAt(0) <= 0xe007e).map((c) => String.fromCodePoint(c.codePointAt(0) - 0xe0000)).join("");
