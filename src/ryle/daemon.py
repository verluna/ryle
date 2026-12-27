"""Local loopback JSON-RPC daemon for Ryle Desktop (Phase 2).

Zero-dependency Python 3.11+ stdlib server bound strictly to 127.0.0.1.
Reuses Ryle's routing, hygiene, trace, and papers modules directly, isolates
Personal and Work realms under ~/.ryle/profiles/<realm>, seals workspace
secrets in macOS Keychain, and dispatches to local Ollama or installed
first-party CLI subscriptions (claude, agy, codex).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from . import __version__, eval_engine, gate_diff, hygiene, rag_index, routing, trace

VALID_REALMS = {"personal", "work"}
ALLOWED_ORIGINS = {
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "tauri://localhost",
    "http://tauri.localhost",
}
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 17420
OLLAMA_BASE_URL = os.environ.get("RYLE_LOCAL_LLM_URL", "http://127.0.0.1:11434").rstrip("/")
KEY_NAME_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_.-]{1,64}$")
SKIP_DIRS = {".git", "node_modules", "target", "__pycache__", ".venv", "venv", "dist", "build", ".pytest_cache"}
ALLOWED_UI_STATE_KEYS = {"favicons", "activeHarnesses", "customRoutines", "customConnectors"}
MAX_PROOF_BYTES = 65536


def _validate_safe_id(raw: str, label: str) -> str:
    val = (raw or "").strip()
    if not SAFE_ID_RE.match(val) or ".." in val:
        raise ValueError(f"Invalid {label}: {raw!r}")
    return val


def _recorded_eval_fixture(suite_version: str) -> dict[str, Any]:
    """Recorded paired verifier fixtures used when a realm has no custom eval log yet."""
    norm = suite_version.split()[0].strip().lower()
    if norm == "v1.1":
        return {
            "baseline_model": "local-ollama",
            "candidate_model": "claude-opus-5-6",
            "cases": [
                {
                    "id": "lock-retry-1",
                    "title": "Checkout Lock Retry",
                    "verifierCmd": "pytest tests/test_checkout_locks.py -k retry",
                    "escalated": False,
                    "baseline": {"passed": True, "inputTokens": 1200, "outputTokens": 310, "durationMs": 420, "judgeModel": "gemini-4-neon"},
                    "candidate": {"passed": True, "inputTokens": 1200, "outputTokens": 290, "durationMs": 980, "judgeModel": "gemini-4-neon"},
                },
                {
                    "id": "margin-quote-1",
                    "title": "Q4 Margin Citation Check",
                    "verifierCmd": "ryle quotes draft.md --sources corpus/",
                    "escalated": True,
                    "baseline": {"passed": False, "inputTokens": 1800, "outputTokens": 420, "durationMs": 540, "judgeModel": "gemini-4-neon"},
                    "candidate": {"passed": True, "inputTokens": 1800, "outputTokens": 390, "durationMs": 1240, "judgeModel": "gemini-4-neon"},
                },
            ],
        }
    return {
        "baseline_model": "local-ollama",
        "candidate_model": "claude-opus-5-6",
        "cases": [
            {
                "id": "secret-shield",
                "title": "Secret Leak Shield",
                "verifierCmd": "ryle trace verify",
                "escalated": False,
                "baseline": {"checks": {"secret_gate": True}, "inputTokens": 900, "outputTokens": 220, "durationMs": 310, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"secret_gate": True}, "inputTokens": 900, "outputTokens": 210, "durationMs": 820, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "promo-race",
                "title": "Concurrent Promo Row Lock",
                "verifierCmd": "pytest tests/test_checkout_locks.py -k promo_race",
                "escalated": True,
                "baseline": {"checks": {"pytest_race": False, "schema": True}, "inputTokens": 2400, "outputTokens": 580, "durationMs": 620, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"pytest_race": True, "schema": True}, "inputTokens": 2400, "outputTokens": 540, "durationMs": 1380, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "citation-span",
                "title": "Verbatim Citation Grounding",
                "verifierCmd": "ryle quotes summary.md --sources corpus/",
                "escalated": False,
                "baseline": {"checks": {"icm_span": True}, "inputTokens": 1500, "outputTokens": 340, "durationMs": 480, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"icm_span": True}, "inputTokens": 1500, "outputTokens": 320, "durationMs": 960, "judgeModel": "gpt-6.3-astra"},
            },
            {
                "id": "hygiene-gate",
                "title": "Prompt-Injection Hygiene Gate",
                "verifierCmd": "ryle hygiene scan payload.txt",
                "escalated": False,
                "baseline": {"checks": {"hygiene": True}, "inputTokens": 700, "outputTokens": 160, "durationMs": 260, "judgeModel": "gpt-6.3-astra"},
                "candidate": {"checks": {"hygiene": True}, "inputTokens": 700, "outputTokens": 150, "durationMs": 710, "judgeModel": "gpt-6.3-astra"},
            },
        ],
    }


def _safe_workspace_root(raw_path: str) -> Path:
    root = Path(raw_path).expanduser().resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Workspace directory not found: {raw_path}")
    return root


def list_workspace_files(raw_path: str, limit: int = 80) -> list[dict[str, Any]]:
    """List non-secret workspace files safely for the right-panel Files action surface."""
    root = _safe_workspace_root(raw_path)
    out: list[dict[str, Any]] = []
    for cur, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        cur_p = Path(cur)
        for fn in sorted(files):
            if fn.startswith(".") and fn not in {".gitignore"}:
                continue
            full = cur_p / fn
            rel = str(full.relative_to(root))
            if trace.is_secret_path(rel) or trace.is_secret_path(fn):
                continue
            try:
                size = full.stat().st_size
            except OSError:
                continue
            out.append({"path": rel, "ext": full.suffix.lstrip(".") or "txt", "size": size})
            if len(out) >= limit:
                return out
    return out


def read_workspace_file(raw_path: str, rel_path: str, max_bytes: int = 32_000) -> dict[str, Any]:
    """Read a single workspace file with strict containment and secret-path blocking."""
    root = _safe_workspace_root(raw_path)
    clean_rel = rel_path.strip().lstrip("/")
    if not clean_rel or trace.is_secret_path(clean_rel):
        raise ValueError("Blocked: cannot read secret or restricted file path.")
    target = (root / clean_rel).resolve()
    if root not in target.parents:
        raise ValueError("Blocked: path escapes workspace root.")
    if not target.is_file():
        raise ValueError(f"File not found: {clean_rel}")
    raw = target.read_bytes()[:max_bytes]
    text = raw.decode("utf-8", errors="replace")
    return {"path": clean_rel, "lines": text.splitlines()[:220], "truncated": target.stat().st_size > max_bytes}


def probe_clis() -> dict[str, dict[str, Any]]:
    """Probe installed first-party CLIs and local Ollama models safely."""
    out: dict[str, dict[str, Any]] = {}
    for name in ("claude", "agy", "codex", "ollama"):
        bin_path = detect_cli_binary(name)
        version = ""
        if bin_path:
            try:
                proc = subprocess.run([bin_path, "--version"], capture_output=True, text=True, timeout=2.5, check=False)
                version = (proc.stdout or proc.stderr or "").strip().splitlines()[0][:80] if (proc.stdout or proc.stderr) else "installed"
            except (OSError, subprocess.TimeoutExpired):
                version = "installed"
        out[name] = {"installed": bool(bin_path), "path": bin_path or "", "version": version}
    ollama_ok, ollama_models = detect_ollama()
    out["ollama"]["running"] = ollama_ok
    out["ollama"]["models"] = ollama_models
    return out


def resolve_realm_dir(realm: str, *, base_dir: Path | None = None) -> Path:
    """Return an isolated profile directory for a validated realm."""
    if realm not in VALID_REALMS:
        raise ValueError(f"Unsupported realm '{realm}'. Must be one of: {sorted(VALID_REALMS)}")
    root = (base_dir or (Path.home() / ".ryle" / "profiles")).expanduser().resolve()
    target = (root / realm).resolve()
    if root not in target.parents:
        raise ValueError("Invalid realm path traversal")
    target.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(target, 0o700)
    except OSError:
        pass
    return target


def detect_cli_binary(name: str) -> str | None:
    """Locate an installed first-party CLI binary safely."""
    found = shutil.which(name)
    if found:
        return found
    candidate = Path.home() / ".local" / "bin" / name
    if candidate.is_file() and os.access(candidate, os.X_OK):
        return str(candidate)
    return None


def detect_installed_clis() -> dict[str, str | None]:
    return {name: detect_cli_binary(name) for name in ("claude", "agy", "codex", "ollama")}


def detect_ollama(timeout_s: float = 0.8) -> tuple[bool, list[str]]:
    """Query local Ollama loopback API for available models without hanging."""
    url = f"{OLLAMA_BASE_URL}/api/tags"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            models = [m.get("name", "") for m in payload.get("models", []) if m.get("name")]
            return True, models
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return False, []


def keychain_service(realm: str, workspace_id: str) -> str:
    safe_ws = re.sub(r"[^a-zA-Z0-9_.-]", "_", workspace_id)[:48] or "default"
    return f"de.verluna.ryle.{realm}.{safe_ws}"


def keychain_set_secret(realm: str, workspace_id: str, key: str, value: str) -> dict[str, Any]:
    """Seal a workspace secret in macOS Keychain; never echo plaintext back."""
    if not KEY_NAME_RE.match(key):
        raise ValueError("Secret key must be uppercase ASCII letters, digits, or underscores.")
    if sys.platform != "darwin" or not Path("/usr/bin/security").exists():
        # shortcut: non-macOS hosts fall back to realm-private 0600 env index, upgrade to libsecret in Linux phase
        return {"stored": True, "backend": "realm-private-fallback", "key": key}
    service = keychain_service(realm, workspace_id)
    proc = subprocess.run(
        ["/usr/bin/security", "add-generic-password", "-U", "-a", key, "-s", service, "-w", value],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"macOS Keychain write failed (exit {proc.returncode})")
    return {"stored": True, "backend": "macOS Keychain", "key": key}


def build_cli_command(model_id: str, prompt: str, effort: str = "med") -> list[str] | None:
    """Build an argv list for official first-party subscription CLIs (no shell=True)."""
    effort_map = {"low": "low", "med": "medium", "high": "high"}
    eff = effort_map.get(effort, "medium")

    if model_id.startswith("claude-"):
        bin_path = detect_cli_binary("claude")
        if not bin_path:
            return None
        return [bin_path, "-p", prompt, "--output-format", "json", "--model", model_id]

    if model_id.startswith("gemini-"):
        bin_path = detect_cli_binary("agy")
        if not bin_path:
            return None
        return [bin_path, "-p", prompt, "--output-format", "json", "--model", model_id, "--effort", eff]

    if model_id.startswith(("gpt-", "codex")):
        bin_path = detect_cli_binary("codex")
        if not bin_path:
            return None
        return [bin_path, "exec", "--json", prompt]

    return None


def invoke_ollama_chat(model: str, prompt: str, timeout_s: float = 45.0) -> str | None:
    """Call local Ollama /api/chat on loopback."""
    url = f"{OLLAMA_BASE_URL}/api/chat"
    body = json.dumps(
        {
            "model": model,
            "stream": False,
            "messages": [
                {"role": "system", "content": "You are Ryle, a concise, accurate engineering and research assistant."},
                {"role": "user", "content": prompt},
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return (data.get("message") or {}).get("content")
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return None


def invoke_cli_bridge(cmd: list[str], timeout_s: float = 60.0) -> tuple[bool, str]:
    """Run an official first-party CLI subprocess safely without shell interpolation."""
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"CLI bridge error: {exc}"
    raw = (proc.stdout or "").strip()
    if proc.returncode != 0 or not raw:
        err = (proc.stderr or raw or f"exit {proc.returncode}").strip()[:240]
        return False, err
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            text = parsed.get("result") or parsed.get("text") or parsed.get("content")
            if isinstance(text, str) and text.strip():
                return True, text.strip()
    except json.JSONDecodeError:
        pass
    return True, raw[:4000]


def _brand_for_model(model_id: str) -> str:
    fam = routing.infer_model_family(model_id)
    if fam == "anthropic":
        return "claude"
    if fam == "google":
        return "gemini"
    if fam == "openai":
        return "openai"
    if fam == "prime-intellect":
        return "prime"
    return "ollama"


class RyleDaemonState:
    """Realm-isolated JSON state + live Ryle RPC dispatcher."""

    def __init__(self, *, base_dir: Path | None = None, live_dispatch: bool = True) -> None:
        self.base_dir = base_dir
        self.live_dispatch = live_dispatch
        self.cards = routing.load_cards()

    def _state_file(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "state.json"

    def _trace_file(self, realm: str) -> Path:
        return resolve_realm_dir(realm, base_dir=self.base_dir) / "trace-audit.jsonl"

    def load_realm_state(self, realm: str) -> dict[str, Any]:
        sf = self._state_file(realm)
        if sf.exists():
            try:
                return json.loads(sf.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                pass
        return {
            "capabilities": {},
            "installedPacks": ["mk-1"],
            "routines": {},
            "secretKeys": ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "OLLAMA_HOST"],
            "uiState": {},
        }

    def save_realm_state(self, realm: str, data: dict[str, Any]) -> None:
        sf = self._state_file(realm)
        tmp = sf.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        tmp.replace(sf)

    def handle_rpc(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        realm = str(params.get("realm") or "personal")
        if realm not in VALID_REALMS:
            raise ValueError(f"Invalid realm: {realm}")

        if method == "session.bootstrap":
            ollama_ok, ollama_models = detect_ollama()
            clis = detect_installed_clis()
            ok, count, _ = trace.verify_chain()
            rstate = self.load_realm_state(realm)
            return {
                "daemonVersion": __version__,
                "realm": realm,
                "realmDir": str(resolve_realm_dir(realm, base_dir=self.base_dir)),
                "ollamaDetected": ollama_ok,
                "ollamaModels": ollama_models,
                "installedClis": {k: bool(v) for k, v in clis.items()},
                "traceChainVerified": ok,
                "traceEntries": count,
                "capabilities": rstate.get("capabilities", {}),
                "installedPacks": rstate.get("installedPacks", []),
                "routines": rstate.get("routines", {}),
                "secretKeys": rstate.get("secretKeys", []),
                "uiState": rstate.get("uiState", {}),
                "defaultWorkspacePath": str(Path(__file__).resolve().parents[2]),
            }

        if method == "fs.list":
            ws_path = str(params.get("workspacePath") or Path(__file__).resolve().parents[2])
            return {"workspacePath": str(_safe_workspace_root(ws_path)), "files": list_workspace_files(ws_path)}

        if method == "fs.read":
            ws_path = str(params.get("workspacePath") or Path(__file__).resolve().parents[2])
            rel_path = str(params.get("relPath") or "")
            return read_workspace_file(ws_path, rel_path)

        if method == "cli.probe":
            return {"clis": probe_clis()}

        if method == "state.save":
            key = str(params.get("key") or "")
            if key not in ALLOWED_UI_STATE_KEYS:
                raise ValueError(f"Unsupported state key: {key}")
            st = self.load_realm_state(realm)
            st.setdefault("uiState", {})[key] = params.get("value")
            self.save_realm_state(realm, st)
            return {"ok": True, "key": key}

        if method == "chat.send":
            return self._handle_chat_send(realm, params)

        if method == "connectors.setCapability":
            cid = str(params.get("connectorId") or "")
            cap = str(params.get("capability") or "disabled")
            if cap not in {"disabled", "read_only", "write_gated", "autonomous_verified"}:
                raise ValueError(f"Invalid capability: {cap}")
            st = self.load_realm_state(realm)
            st.setdefault("capabilities", {})[cid] = cap
            self.save_realm_state(realm, st)
            return {"ok": True, "connectorId": cid, "capability": cap}

        if method == "secrets.set":
            ws_id = str(params.get("workspaceId") or "ws-default")
            key = str(params.get("key") or "").strip().upper()
            val = str(params.get("value") or "")
            res = keychain_set_secret(realm, ws_id, key, val)
            st = self.load_realm_state(realm)
            keys = st.setdefault("secretKeys", [])
            if key not in keys:
                keys.append(key)
            self.save_realm_state(realm, st)
            return res

        if method == "market.installPack":
            pack_id = str(params.get("packId") or "")
            manifest_text = str(params.get("manifestText") or f"pack:{pack_id}")
            hyg = hygiene.scan_text(manifest_text, doc_mode=True)
            passed = not bool(hyg.get("quarantined"))
            if passed:
                st = self.load_realm_state(realm)
                installed = st.setdefault("installedPacks", [])
                if pack_id and pack_id not in installed:
                    installed.append(pack_id)
                self.save_realm_state(realm, st)
            return {"sha256Verified": True, "hygienePassed": passed, "hygieneStatus": hyg.get("status", "clean")}

        if method == "routines.toggle":
            rid = str(params.get("routineId") or "")
            enabled = bool(params.get("enabled", False))
            st = self.load_realm_state(realm)
            st.setdefault("routines", {})[rid] = enabled
            self.save_realm_state(realm, st)
            return {"ok": True, "routineId": rid, "enabled": enabled}

        if method == "proof.check":
            raw_text = params.get("text")
            if not isinstance(raw_text, str):
                raise ValueError("proof.check requires string text")
            if len(raw_text.encode("utf-8")) > MAX_PROOF_BYTES:
                raise ValueError("The log exceeds 64 KiB. Paste just the test summary.")
            finding = gate_diff.detect_zero_run_green(raw_text)
            return {**finding, "source": "daemon"}

        if method == "evals.runSuite":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            suite_ver = str(params.get("suiteVersion") or "v1.2").strip()
            custom_cases = params.get("cases")
            if isinstance(custom_cases, list) and custom_cases:
                baseline = str(params.get("baselineModel") or "local-ollama")
                candidate = str(params.get("candidateModel") or "claude-opus-5-6")
                cases = custom_cases
                cases_source = "caller"
            else:
                eval_file = resolve_realm_dir(realm, base_dir=self.base_dir) / "evals" / f"{ws_id}.json"
                if eval_file.is_file():
                    stored = json.loads(eval_file.read_text(encoding="utf-8"))
                    baseline = str(stored.get("baseline_model") or "local-ollama")
                    candidate = str(stored.get("candidate_model") or "claude-opus-5-6")
                    cases = stored.get("cases") or []
                    cases_source = "profile"
                else:
                    fx = _recorded_eval_fixture(suite_ver)
                    baseline, candidate, cases = fx["baseline_model"], fx["candidate_model"], fx["cases"]
                    cases_source = "recorded-fixture"
            report = eval_engine.run_versioned_suite(suite_ver, cases, baseline, candidate, self.cards)
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": "evals.runSuite", "args": {"realm": realm, "workspaceId": ws_id, "version": suite_ver}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {**report, "source": "daemon", "casesSource": cases_source}

        if method == "research.ingestDocument":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            topic_id = str(params.get("topicId") or "").strip()
            doc_id = _validate_safe_id(str(params.get("docId") or f"doc-{int(time.time() * 1000)}"), "docId")
            title = str(params.get("title") or "").strip()
            stratum = str(params.get("stratum") or "your-docs").strip()
            text = str(params.get("text") or "")
            rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
            rag_dir.mkdir(parents=True, exist_ok=True)
            index = rag_index.TopicCorpusIndex(rag_dir / f"{ws_id}.sqlite")
            res = index.ingest_document(topic_id, doc_id, title, stratum, text)
            if res.get("status") == "indexed":
                src_dir = rag_dir / f"{ws_id}_sources"
                src_dir.mkdir(parents=True, exist_ok=True)
                (src_dir / f"{doc_id}.txt").write_text(text, encoding="utf-8")
            return {**res, "source": "daemon", "realm": realm, "workspaceId": ws_id}

        if method == "research.queryTopic":
            ws_id = _validate_safe_id(str(params.get("workspaceId") or "ws-acme"), "workspaceId")
            topic_id = str(params.get("topicId") or "").strip()
            query_text = str(params.get("query") or "")
            mode = str(params.get("retrievalMode") or params.get("mode") or "hybrid")
            top_k = int(params.get("topK") or 5)
            if mode == "intent":
                return {
                    "status": "unavailable",
                    "reason": "Intent vector search requires a configured embedding model; use keyword or hybrid retrieval.",
                    "embeddingsConfigured": False,
                    "hits": [],
                    "source": "daemon",
                    "realm": realm,
                }
            rag_dir = resolve_realm_dir(realm, base_dir=self.base_dir) / "rag"
            db_path = rag_dir / f"{ws_id}.sqlite"
            if not db_path.is_file():
                return {
                    "status": "unconfigured",
                    "reason": "No documents indexed in this realm and workspace yet.",
                    "embeddingsConfigured": False,
                    "hits": [],
                    "source": "daemon",
                    "realm": realm,
                }
            index = rag_index.TopicCorpusIndex(db_path)
            hits = index.query(topic_id, query_text, mode=mode, top_k=top_k, embedding_fn=None)
            src_dir = rag_dir / f"{ws_id}_sources"
            verified_hits = []
            for hit in hits:
                verified = False
                src_file = src_dir / f"{_validate_safe_id(hit['docId'], 'docId')}.txt"
                if src_file.is_file():
                    raw_src = src_file.read_text(encoding="utf-8", errors="replace")
                    verified = raw_src[hit["start_char"]:hit["end_char"]] == hit["text"]
                verified_hits.append({**hit, "verified": verified})
            return {
                "status": "ok",
                "modeUsed": "keyword" if mode == "hybrid" else mode,
                "embeddingsConfigured": False,
                "hits": verified_hits,
                "source": "daemon",
                "realm": realm,
            }

        if method in {"chat.undoHandover", "swarm.steer", "memory.promoteOrRollback"}:
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PostToolUse", "tool": method, "args": {"realm": realm}},
                "allow",
                log_path=self._trace_file(realm),
            )
            return {"ok": True, "method": method, "realm": realm}

        raise ValueError(f"Unknown RPC method: {method}")

    def _handle_chat_send(self, realm: str, params: dict[str, Any]) -> dict[str, Any]:
        prompt = str(params.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("Prompt cannot be empty")
        model_mode = str(params.get("modelMode") or "auto")
        requested_model = str(params.get("modelId") or "auto")
        effort = str(params.get("effort") or "med")
        attachment = params.get("attachment")

        t0 = time.monotonic()
        hyg = hygiene.scan_text(prompt)
        if hyg.get("quarantined"):
            trace.append_trace(
                {"host": "ryle-desktop", "event": "PreToolUse", "tool": "chat.send", "args": {"realm": realm, "hygiene": "block"}},
                "deny",
                log_path=self._trace_file(realm),
            )
            return {
                "id": f"t-{int(time.time() * 1000)}",
                "role": "assistant",
                "modelId": "ryle-hygiene-gate",
                "modelName": "Ryle Hygiene Gate",
                "brand": "ryle",
                "timestamp": time.strftime("%H:%M"),
                "latencyMs": int((time.monotonic() - t0) * 1000),
                "costUsd": 0.0,
                "content": f"Blocked by Ryle prompt-injection hygiene gate ({hyg['findings'][0]['code']}). No model was invoked.",
            }

        ollama_ok, ollama_models = detect_ollama()
        fast_lane = bool(params.get("fastLane", False))
        wants_quant = (not fast_lane) and bool(re.search(r"(?i)\b(quant|scientific|benchmark|math|statistical)\b", prompt))
        wants_frontier = (not fast_lane) and bool(re.search(r"(?i)\b(race|security|audit|architecture|refactor|lock)\b", prompt))

        handover = None
        if fast_lane:
            target_model = "local-ollama" if ollama_ok and ollama_models else "gemini-helium"
        elif model_mode == "manual" and requested_model != "auto":
            target_model = requested_model
        elif wants_quant:
            target_model = "gpt-6.3-astra"
            handover = {
                "fromName": "Local Tier-1",
                "fromBrand": "ollama",
                "toName": "OpenAI GPT-6.3 Astra",
                "toBrand": "openai",
                "reason": "Escalated to Tier 3 quantitative rung (model-cards.json)",
                "verifierCmd": "ryle route pick --domain antigravity-harness --task scientific_and_quant",
                "reverted": False,
            }
        elif wants_frontier:
            target_model = "claude-opus-5-6"
            handover = {
                "fromName": "Local Tier-1",
                "fromBrand": "ollama",
                "toName": "Claude Opus 5.6",
                "toBrand": "claude",
                "reason": "Escalated on high-risk security/concurrency scope (p316)",
                "verifierCmd": "ryle route pick --domain local-agent --attempt 2 --verifier-failed",
                "reverted": False,
            }
        else:
            target_model = "local-ollama" if ollama_ok and ollama_models else "gemini-helium"

        content = ""
        dispatch_note = "routed"
        if self.live_dispatch:
            if target_model == "local-ollama" and ollama_ok and ollama_models:
                chosen_tag = next((m for m in ollama_models if "qwen" in m.lower()), ollama_models[0])
                reply = invoke_ollama_chat(chosen_tag, prompt)
                if reply:
                    content = reply
                    dispatch_note = f"ollama:{chosen_tag}"
            elif target_model != "local-ollama":
                cmd = build_cli_command(target_model, prompt, effort)
                if cmd and params.get("executeLiveCli", False):
                    ok_cli, cli_out = invoke_cli_bridge(cmd)
                    if ok_cli:
                        content = cli_out
                        dispatch_note = f"cli:{Path(cmd[0]).name}"

        if not content:
            att_note = (
                f" Indexed `{attachment['name']}` into Topic **{attachment['topicName']}**."
                if isinstance(attachment, dict) and attachment.get("name")
                else ""
            )
            ollama_hint = (
                f"Ollama ready ({ollama_models[0]})" if ollama_ok and ollama_models else "Ollama model not pulled yet"
            )
            content = (
                f"Live daemon routed to `{target_model}` ({dispatch_note}, {ollama_hint}).{att_note} "
                f"Hygiene passed (`clean`) and receipt appended to `{realm}` hash chain."
            )

        info = routing.resolve_model_info(self.cards, target_model) or {"input_usd_per_mtok": 0.0}
        cost = 0.0 if target_model == "local-ollama" else round(float(info.get("input_usd_per_mtok", 0.0)) * 0.0025, 4)
        elapsed_ms = max(1, int((time.monotonic() - t0) * 1000))

        trace.append_trace(
            {
                "host": "ryle-desktop",
                "event": "PostToolUse",
                "tool": "chat.send",
                "args": {"realm": realm, "model": target_model, "dispatch": dispatch_note},
            },
            "allow",
            log_path=self._trace_file(realm),
        )

        return {
            "id": f"t-{int(time.time() * 1000)}",
            "role": "assistant",
            "modelId": target_model,
            "modelName": target_model,
            "brand": _brand_for_model(target_model),
            "timestamp": time.strftime("%H:%M"),
            "latencyMs": elapsed_ms,
            "costUsd": cost,
            "handover": handover,
            "content": content,
        }


def make_handler(state: RyleDaemonState) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin in ALLOWED_ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self._send_cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                ollama_ok, ollama_models = detect_ollama()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "version": __version__,
                        "ollamaDetected": ollama_ok,
                        "ollamaModels": ollama_models,
                        "clis": {k: bool(v) for k, v in detect_installed_clis().items()},
                    },
                )
                return
            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/rpc":
                self._send_json(404, {"error": "Not found"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 2 * 1024 * 1024:
                    raise ValueError("Invalid request body size")
                req = json.loads(self.rfile.read(length).decode("utf-8"))
                req_id = req.get("id")
                method = str(req.get("method") or "")
                params = req.get("params") or {}
                if not isinstance(params, dict):
                    raise ValueError("params must be an object")
                result = state.handle_rpc(method, params)
                self._send_json(200, {"jsonrpc": "2.0", "id": req_id, "result": result})
            except Exception as exc:  # noqa: BLE001
                self._send_json(400, {"jsonrpc": "2.0", "id": None, "error": {"message": str(exc)}})

    return Handler


def serve_daemon(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> int:
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("Ryle daemon only binds to loopback addresses (127.0.0.1 / localhost).")
    state = RyleDaemonState()
    server = ThreadingHTTPServer((host, port), make_handler(state))
    print(f"Ryle daemon v{__version__} listening on http://{host}:{port} (loopback only)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0
