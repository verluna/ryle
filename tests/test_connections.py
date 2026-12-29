"""Connections Round 2: MCP grant lifecycle, stdio runner, Keychain vault, CLI probe, model downloads, mesh tokens."""
from __future__ import annotations

import io
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from ryle import daemon

SERVER = """
import json, os, subprocess, sys, time
if len(sys.argv) > 1:
    kid = subprocess.Popen(["sleep", "60"])
    open(sys.argv[1], "w").write(f"{os.getpid()} {kid.pid}")
    if len(sys.argv) > 2:
        time.sleep(60)
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "tools/list":
        res = {"tools": [{"name": "read"}, {"name": "env", "description": ",".join(sorted(os.environ))}]}
    elif m.get("method") == "tools/call":
        res = {"content": [{"type": "text", "text": "done"}]}
    else:
        continue
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": res}), flush=True)
time.sleep(60)
"""


class ConnectionsCase(unittest.TestCase):
    live = False

    def setUp(self) -> None:
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.base = Path(td.name)
        self.st = daemon.RyleDaemonState(base_dir=self.base, live_dispatch=self.live)
        # An in-memory Keychain: no test here may touch the real one
        self.vault: dict[tuple[str, str], str] = {}
        self.locked = False
        for name, fn in (
            ("keychain_set_secret", self.kc_set),
            ("keychain_get_secret", lambda r, w, k: self.vault.get((daemon.keychain_service(r, w), k))),
            ("keychain_status", self.kc_status),
            ("keychain_delete_secret", self.kc_delete),
        ):
            self.patch(f"ryle.daemon.{name}", side_effect=fn)

    def patch(self, target: str, **kw):
        p = mock.patch(target, **kw)
        self.addCleanup(p.stop)
        return p.start()

    def kc_set(self, realm, ws, key, value):
        self.vault[(daemon.keychain_service(realm, ws), key)] = value
        return {"ok": True, "stored": True, "status": "stored", "backend": "macOS Keychain", "key": key}

    def kc_status(self, realm, ws, key):
        return "locked" if self.locked else ("stored" if (daemon.keychain_service(realm, ws), key) in self.vault else "missing")

    def kc_delete(self, realm, ws, key):
        if self.locked:
            return "locked"
        return "removed" if self.vault.pop((daemon.keychain_service(realm, ws), key), None) else "not_found"

    def rpc(self, method: str, /, **params):
        return self.st.handle_rpc(method, {"realm": "personal", "workspaceId": "ws-1", **params})

    def grant(self, name: str = "Docs", ws: str = "ws-1") -> dict | None:
        return next((g for g in self.rpc("mcp.listGrants", workspaceId=ws)["grants"] if g["name"] == name), None)

    def docs(self, **over) -> dict:
        args = {"name": "Docs", "transport": "stdio", "endpoint": "python3 docs.py", "capability": "write_gated", "allowedTools": ["read", "write"], **over}
        return self.rpc("mcp.saveGrant", **args)

    def http(self, **over) -> dict:
        args = {"name": "Web", "transport": "http", "endpoint": "https://1.1.1.1/mcp", "capability": "write_gated", "allowedTools": ["read"], "tokenSecretKey": "TOK", **over}
        return self.rpc("mcp.saveGrant", **args)

    def propose(self, server: str = "Docs", ws: str = "ws-1") -> dict:
        block = f'```ryle-mcp\n{{"serverName": "{server}", "toolName": "read", "arguments": {{}}}}\n```'
        action = self.st._extract_proposed_actions("personal", ws, None, block)[0]
        self.assertEqual(action["status"], "pending")
        return {"serverName": server, "toolName": "read", "arguments": {}, "actionId": action["id"], "workspaceId": ws}


class TestGrantLifecycle(ConnectionsCase):
    def setUp(self) -> None:
        super().setUp()
        self.run_tool = self.patch("ryle.daemon.invoke_mcp_stdio_tool", return_value={"ok": True, "status": "ok", "output": "x"})

    def test_editing_keeps_omitted_fields(self) -> None:
        self.http(approveDiscovery=True)
        with mock.patch("ryle.mcp_http.validate_remote_mcp_url", side_effect=ValueError("offline")):
            res = self.rpc("mcp.saveGrant", name="Web", capability="disabled")
        self.assertEqual((res["serverChanged"], res["grant"]["revision"]), (False, 2))
        g = self.grant("Web")
        self.assertEqual(
            (g["transport"], g["endpoint"], g["tokenSecretKey"], g["allowedTools"], g["discoveryApproved"], g["capability"]),
            ("http", "https://1.1.1.1/mcp", "TOK", ["read"], True, "disabled"),
        )
        self.assertEqual(self.rpc("mcp.saveGrant", name="Web", tokenSecretKey=None)["grant"]["tokenSecretKey"], "")
        self.assertEqual((self.base / "personal" / "mcp.json").stat().st_mode & 0o777, 0o600)

    def test_probe_never_changes_an_existing_grant(self) -> None:
        self.docs()
        for endpoint in ("python3 docs.py", "python3 other.py"):
            res = self.rpc("mcp.probe", name="Docs", transport="stdio", endpoint=endpoint, save=True)
            self.assertEqual((res["contacted"], res["saved"]), (False, False))
        self.assertEqual((self.grant()["revision"], self.grant()["endpoint"]), (1, "python3 docs.py"))
        self.assertTrue(self.rpc("mcp.probe", name="Docs", transport="stdio", endpoint="python3 docs.py", save=True, approveDiscovery=True)["saved"])
        g = self.grant()
        self.assertEqual((g["discoveryApproved"], g["capability"], g["allowedTools"]), (True, "write_gated", ["read", "write"]))
        res = self.rpc("mcp.probe", name="W", transport="http", endpoint="https://1.1.1.1/mcp")
        self.assertEqual((res["ok"], res["reachable"], res["status"]), (True, False, "url_valid"))

    def test_changed_destination_is_a_new_server(self) -> None:
        self.docs(approveDiscovery=True)
        call = self.propose()
        res = self.rpc("mcp.saveGrant", name="Docs", endpoint="python3 other.py")
        self.assertEqual((res["serverChanged"], res["voidedProposals"]), (True, 1))
        g = res["grant"]
        self.assertEqual((g["capability"], g["allowedTools"], g["discoveryApproved"]), ("disabled", [], False))
        with self.assertRaisesRegex(ValueError, "discovery consent"):
            self.rpc("mcp.listTools", transport="stdio", endpoint="python3 other.py")
        self.docs(endpoint="python3 other.py")
        self.assertFalse(self.rpc("mcp.callTool", **call)["ok"])
        self.http(approveDiscovery=True)
        self.assertTrue(self.rpc("mcp.saveGrant", name="Web", tokenSecretKey="OTHER")["serverChanged"])
        self.run_tool.assert_not_called()

    def test_old_approval_fails_even_if_voiding_did_not_happen(self) -> None:
        self.docs()
        call = self.propose()
        with mock.patch.object(self.st, "_void_server_proposals", return_value=0):
            self.docs(allowedTools=["read"])
            self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "grant_changed")
            call = self.propose()
            self.rpc("mcp.deleteGrant", name="Docs")
            self.docs()  # same name, tools and revision number as an earlier grant
            self.docs()
            self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "grant_changed")
        self.run_tool.assert_not_called()

    def test_edit_during_approval_wins(self) -> None:
        self.docs()
        call = self.propose()
        claim = self.st._claim_action

        def slow_claim(*args):
            out = claim(*args)
            self.rpc("mcp.saveGrant", name="Docs", capability="disabled")
            return out

        with mock.patch.object(self.st, "_claim_action", side_effect=slow_claim):
            self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "grant_changed")
        self.run_tool.assert_not_called()

    def test_reject_and_delete_are_final(self) -> None:
        self.docs()
        call = self.propose()
        self.assertFalse(self.rpc("action.reject", actionId=call["actionId"], workspaceId="ws-2")["voided"])
        self.assertTrue(self.rpc("action.reject", actionId=call["actionId"], kind="mcp_call")["voided"])
        self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "action_already_used")
        call = self.propose()
        first, second = self.rpc("mcp.deleteGrant", name="Docs"), self.rpc("mcp.deleteGrant", name="Docs")
        self.assertEqual((first["removed"], first["voidedProposals"], second["removed"]), (True, 1, False))
        self.docs()
        self.assertFalse(self.rpc("mcp.callTool", **call)["ok"])
        self.run_tool.assert_not_called()

    def test_stale_revision_cannot_overwrite_or_delete(self) -> None:
        self.docs()
        self.docs(allowedTools=["read"], expectedRev=1)
        for method in ("mcp.saveGrant", "mcp.deleteGrant"):
            with self.subTest(method), self.assertRaisesRegex(ValueError, "^REVISION_CONFLICT"):
                self.rpc(method, name="Docs", expectedRev=1)
        with self.assertRaises(ValueError):
            self.rpc("mcp.saveGrant", name="Docs", expectedRev=True)
        self.assertEqual((self.grant()["revision"], self.grant()["allowedTools"]), (2, ["read"]))
        self.assertTrue(self.rpc("mcp.deleteGrant", name="Docs", expectedRev=2)["removed"])

    def test_deleting_in_one_repo_leaves_the_other_working(self) -> None:
        har = {"id": "har-custom-x", "name": "X", "primaryId": "local-ollama", "backupId": "local-ollama", "workspaceScopes": ["ws-1", "ws-2"],
               "boundTools": [{"serverName": "Docs", "toolName": "read"}]}
        self.rpc("state.save", key="activeHarnesses", value=[har])
        self.docs()
        self.docs(workspaceId="ws-2")
        use = {"harnessId": "har-custom-x", "name": "X", "enabled": True, "inherits": False, "toolNames": ["read"]}
        self.assertEqual(self.grant()["usedBy"], [use])
        before = self.st.load_realm_state("personal")["uiState"]
        call_b = self.propose(ws="ws-2")
        self.assertEqual(self.rpc("mcp.deleteGrant", name="Docs")["usedBy"], [use])
        self.assertEqual(self.rpc("mcp.listGrants")["staleBindings"], [{"harnessId": "har-custom-x", "serverName": "Docs", "toolName": "read"}])
        self.assertEqual(self.rpc("mcp.listGrants", workspaceId="ws-2")["staleBindings"], [])
        self.assertEqual(self.st.load_realm_state("personal")["uiState"], before)
        self.assertTrue(self.rpc("mcp.callTool", **call_b)["ok"])

    def test_invalid_grants_are_refused(self) -> None:
        for bad in (
            {"name": ""}, {"name": "x" * 65}, {"name": "a\nb"}, {"transport": "ftp"}, {"transport": None}, {"endpoint": ""}, {"endpoint": "rm -rf /"},
            {"endpoint": "/tmp/npx x"}, {"endpoint": "./npx x"}, {"endpoint": "npx x; id"}, {"capability": "root"}, {"allowedTools": "read"},
            {"allowedTools": [1]}, {"allowedTools": ["x" * 101]}, {"tokenSecretKey": "TOK"}, {"approveDiscovery": "yes"}, {"workspaceId": ""},
            {"workspaceId": "_mesh"}, {"transport": "http", "endpoint": "https://10.0.0.1/mcp"},
            {"transport": "http", "endpoint": "https://1.1.1.1/mcp", "tokenSecretKey": "bad-key"},
        ):
            with self.subTest(bad), self.assertRaises(ValueError):
                self.docs(**bad)
        self.assertEqual(self.rpc("mcp.listGrants")["grants"], [])

    def test_damaged_settings_are_an_error_not_an_empty_list(self) -> None:
        self.docs()
        path = self.base / "personal" / "mcp.json"
        path.write_text("{broken")
        for method in ("mcp.listGrants", "mcp.deleteGrant"):
            with self.subTest(method), self.assertRaisesRegex(ValueError, "cannot be read"):
                self.rpc(method, name="Docs")
        with self.assertRaises(ValueError):
            self.docs()
        self.assertEqual(path.read_text(), "{broken")


class TestStdioRunner(ConnectionsCase):
    def setUp(self) -> None:
        super().setUp()
        self.script = self.base / "server.py"
        self.script.write_text(SERVER)

    def assert_gone(self, pid: int) -> None:
        for _ in range(100):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return
            time.sleep(0.02)
        self.fail(f"process {pid} is still running")

    def test_server_that_stays_open_answers_quickly_and_leaves_nothing_behind(self) -> None:
        pids = self.base / "pids"
        started = time.monotonic()
        with mock.patch.dict(os.environ, {"RYLE_DAEMON_TOKEN": "x", "GITHUB_TOKEN": "x"}):
            found = daemon.discover_mcp_stdio_tools(f"python3 {self.script} {pids}")
        called = daemon.invoke_mcp_stdio_tool(f"python3 {self.script}", "read", {})
        self.assertLess(time.monotonic() - started, 4.0)  # the old runner needed 6 s plus 8 s
        self.assertEqual((found["ok"], [t["name"] for t in found["tools"]], called["output"]), (True, ["read", "env"], "done"))
        self.assertNotIn("TOKEN", found["tools"][1]["description"])
        for pid in map(int, pids.read_text().split()):
            self.assert_gone(pid)

    def test_stdio_never_receives_or_looks_up_a_credential(self) -> None:
        ep = f"python3 {self.script}"
        base = {"name": "Local", "transport": "stdio", "endpoint": ep}
        read = self.patch("ryle.daemon.keychain_get_secret", side_effect=AssertionError("Keychain was read"))
        spawn = mock.patch("ryle.daemon.subprocess.Popen", side_effect=AssertionError("server was started"))
        with spawn:
            for method in ("mcp.probe", "mcp.saveGrant", "mcp.listTools"):
                with self.subTest(method), self.assertRaisesRegex(ValueError, "^stdio_credentials_unsupported"):
                    self.rpc(method, tokenSecretKey="TOK", **base)
            self.assertEqual(self.rpc("mcp.listGrants")["grants"], [])
            # A record written by an older version stays blocked until its key is cleared, but can be switched off
            self.rpc("mcp.saveGrant", capability="write_gated", allowedTools=["env"], **base)
            path = self.base / "personal" / "mcp.json"
            path.write_text(path.read_text().replace('"tokenSecretKey": ""', '"tokenSecretKey": "TOK"'))
            self.assertEqual(self.rpc("mcp.callTool", serverName="Local", toolName="env")["reason"], "stdio_credentials_unsupported")
            with self.assertRaisesRegex(ValueError, "^stdio_credentials_unsupported"):
                self.rpc("mcp.listTools", transport="stdio", endpoint=ep)
            self.assertEqual(self.rpc("mcp.saveGrant", name="Local", capability="disabled")["grant"]["capability"], "disabled")
        self.rpc("mcp.saveGrant", name="Local", tokenSecretKey=None, capability="write_gated", allowedTools=["read"], approveDiscovery=True)
        self.assertTrue(self.rpc("mcp.listTools", transport="stdio", endpoint=ep)["ok"])
        self.assertTrue(self.rpc("mcp.callTool", serverName="Local", toolName="read")["ok"])
        read.assert_not_called()

    def test_switching_to_a_local_server_drops_the_key(self) -> None:
        self.http()
        res = self.rpc("mcp.saveGrant", name="Web", transport="stdio", endpoint=f"python3 {self.script}")
        self.assertEqual((res["serverChanged"], res["grant"]["tokenSecretKey"], res["grant"]["capability"]), (True, "", "disabled"))
        res = self.rpc("mcp.saveGrant", name="Web", transport="http", endpoint="https://1.1.1.1/mcp")
        self.assertEqual((res["grant"]["tokenSecretKey"], res["grant"]["tokenStatus"]), ("", "missing"))

    def test_discovery_uses_only_the_approved_key(self) -> None:
        self.http(approveDiscovery=True)
        self.kc_set("personal", "ws-1", "OTHER", "v")
        with mock.patch("ryle.mcp_http.list_remote_mcp_tools") as remote, self.assertRaisesRegex(ValueError, "discovery consent"):
            self.rpc("mcp.listTools", transport="http", endpoint="https://1.1.1.1/mcp", tokenSecretKey="OTHER")
        remote.assert_not_called()

    def test_timeout_stops_the_whole_process_group(self) -> None:
        pids = self.base / "pids"
        self.assertEqual(daemon.discover_mcp_stdio_tools(f"python3 {self.script} {pids} hang", timeout_s=1.5)["status"], "timeout")
        for pid in map(int, pids.read_text().split()):
            self.assert_gone(pid)

    def test_failures_are_not_reported_as_empty_success(self) -> None:
        for body, status in (("", "no-mcp-response"), ('print(\'{"jsonrpc":"2.0","id":2,"error":{"message":"no"}}\', flush=True)', "rpc-error"), ("print('x' * 9000, flush=True)", "response-too-large")):
            self.script.write_text(body)
            res = daemon.discover_mcp_stdio_tools(f"python3 {self.script}", max_output_bytes=4000)
            self.assertEqual((res["ok"], res["status"]), (False, status))


class TestSecrets(ConnectionsCase):
    def names(self, **params) -> dict[str, str]:
        return {s["key"]: s["status"] for s in self.rpc("secrets.list", **params)["secrets"]}

    def test_list_shows_only_what_keychain_holds_per_workspace(self) -> None:
        self.assertEqual(self.rpc("session.bootstrap")["secretKeys"], [])
        self.assertEqual(self.names(), {})
        fake = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "OLLAMA_HOST"]
        self.st.update_realm_state("personal", lambda s: s.update(secretKeys=fake))
        self.assertEqual(self.names(), {})
        self.kc_set("personal", "ws-1", "GITHUB_TOKEN", "older-secret")
        res = self.rpc("secrets.set", key="MY_KEY", value="sk-very-secret")
        listed = self.rpc("secrets.list")
        self.assertEqual({s["key"]: (s["status"], bool(s["updatedAt"])) for s in listed["secrets"]}, {"GITHUB_TOKEN": ("stored", False), "MY_KEY": ("stored", True)})
        self.assertEqual(self.names(workspaceId="ws-2"), {})
        self.rpc("secrets.delete", key="MY_KEY")
        trace = self.st._trace_file("personal").read_text() + self.st._state_file("personal").read_text()
        for text in (json.dumps([res, listed]), trace):
            self.assertNotIn("sk-v", text)
            self.assertNotIn("older-s", text)

    def test_delete_and_rotation_cancel_approvals(self) -> None:
        self.http()
        self.assertEqual((self.grant("Web")["tokenStatus"], self.names()), ("missing", {"TOK": "missing"}))
        self.rpc("secrets.set", key="TOK", value="one")
        self.assertEqual(self.grant("Web")["tokenStatus"], "stored")
        users = [{"kind": "mcp", "name": "Web"}]
        with mock.patch("ryle.mcp_http.call_remote_mcp_tool") as remote:
            call = self.propose("Web")
            self.rpc("secrets.set", key="TOK", value="two")
            self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "action_already_used")
            call = self.propose("Web")
            self.assertEqual(self.rpc("secrets.delete", key="TOK"), {"ok": True, "key": "TOK", "removed": True, "status": "removed", "usedBy": users})
            self.assertEqual(self.rpc("mcp.callTool", **call)["reason"], "action_already_used")
            self.assertEqual(self.rpc("mcp.callTool", serverName="Web", toolName="read")["reason"], "missing_keychain_token")
            remote.assert_not_called()
        again = self.rpc("secrets.delete", key="TOK")
        self.assertEqual((again["ok"], again["removed"], again["status"]), (True, False, "not_found"))

    def test_locked_keychain_is_never_read_as_absence(self) -> None:
        self.http()
        self.rpc("secrets.set", key="MINE", value="v")
        self.st.update_realm_state("personal", lambda s: s.update(secretKeys=["GITHUB_TOKEN"]))
        self.locked = True
        res = self.rpc("secrets.list")
        self.assertEqual(({s["key"]: s["status"] for s in res["secrets"]}, res["unverifiedCount"]), ({"MINE": "locked", "TOK": "locked"}, 3))
        self.assertEqual(self.grant("Web")["tokenStatus"], "unknown")
        self.assertEqual((self.rpc("secrets.delete", key="MINE")["ok"], self.rpc("secrets.delete", key="MINE")["status"]), (False, "locked"))
        self.locked = False
        self.assertEqual(self.names()["MINE"], "stored")

    def test_workspace_must_be_explicit_and_unreserved(self) -> None:
        for method in ("secrets.set", "secrets.list", "secrets.delete", "mcp.saveGrant", "mcp.deleteGrant"):
            for ws in ("", None, "_mesh", "../x"):
                with self.subTest(method, ws=ws), self.assertRaises(ValueError):
                    self.rpc(method, workspaceId=ws, key="KEY", value="v", name="N")
        self.assertEqual(self.vault, {})
        web = {"transport": "http", "name": "W", "endpoint": "https://1.1.1.1/mcp", "tokenSecretKey": "MESH_PEER_TOKEN"}
        for method in ("mcp.probe", "mcp.listTools", "mcp.listGrants", "mcp.callTool", "oauth.startPkce"):
            with self.subTest(method), self.assertRaisesRegex(ValueError, "reserved"):
                self.rpc(method, workspaceId="_mesh", save=True, approveDiscovery=True, serverName="W", toolName="t", **web)
        self.assertFalse((self.base / "personal" / "mcp.json").exists())

    def test_long_workspace_ids_do_not_share_secrets(self) -> None:
        a, b = "w" * 48 + "-a", "w" * 48 + "-b"
        self.rpc("secrets.set", workspaceId=a, key="KEY", value="v")
        self.assertEqual((self.names(workspaceId=a), self.names(workspaceId=b)), ({"KEY": "stored"}, {}))
        self.assertEqual(daemon.keychain_service("work", "w" * 48), "de.verluna.ryle.work." + "w" * 48)
        self.assertIsNone(daemon.SAFE_ID_RE.match(daemon.keychain_service("work", a).split("work.", 1)[1]))  # no short id can equal it


class TestKeychainCommands(unittest.TestCase):
    """The real helpers with the security tool replaced."""

    def setUp(self) -> None:
        for target, value in (("ryle.daemon.sys.platform", "darwin"), ("ryle.daemon.Path.exists", lambda _self: True)):
            p = mock.patch(target, value)
            p.start()
            self.addCleanup(p.stop)

    def test_unsafe_values_never_reach_the_security_tool(self) -> None:
        with mock.patch("ryle.daemon.subprocess.run") as run:
            for value in ("", "a\nhelp", "a\rb", "a\x00b", "a\x7fb", "a\tb", " a", "a ", "\u00fc", "x" * 3990, '"' * 2000):
                with self.subTest(value[:9]), self.assertRaisesRegex(ValueError, "^Secret value"):
                    daemon.keychain_set_secret("personal", "ws-1", "KEY", value)
            run.assert_not_called()

    def test_quoting_matches_the_security_tool(self) -> None:
        with mock.patch("ryle.daemon.subprocess.run", return_value=mock.Mock(returncode=0)) as run:
            daemon.keychain_set_secret("personal", "ws-1", "KEY", 'it\'s "a\\b"')
        self.assertEqual(run.call_args.kwargs["input"], 'add-generic-password -U -a "KEY" -s "de.verluna.ryle.personal.ws-1" -w "it\'s \\"a\\\\b\\""\n')
        self.assertNotIn("it's", " ".join(run.call_args.args[0]))

    def test_locked_keychain_write_is_a_clear_failure(self) -> None:
        with mock.patch("ryle.daemon.subprocess.run", side_effect=subprocess.TimeoutExpired(["security"], 10, stderr=b"")):
            res = daemon.keychain_set_secret("personal", "ws-1", "KEY", "hidden-value")
        self.assertEqual((res["ok"], res["stored"], res["status"]), (False, False, "failed"))
        self.assertNotIn("hidden-value", json.dumps(res))

    def test_exit_codes_are_told_apart_and_values_are_not_requested(self) -> None:
        for code, want in ((0, "stored"), (44, "missing"), (36, "locked"), (51, "locked"), (1, "unavailable")):
            with mock.patch("ryle.daemon.subprocess.run", return_value=mock.Mock(returncode=code)) as run:
                self.assertEqual(daemon.keychain_status("personal", "ws-1", "KEY"), want)
                self.assertNotIn("-w", run.call_args.args[0])
        for codes, want in (((0, 44), "removed"), ((0, 0), "failed"), ((0, 36), "failed"), ((44,), "not_found"), ((36,), "locked")):
            with mock.patch("ryle.daemon.subprocess.run", side_effect=[mock.Mock(returncode=c) for c in codes]):
                self.assertEqual(daemon.keychain_delete_secret("personal", "ws-1", "KEY"), want)


class TestModelsAndSettings(ConnectionsCase):
    live = True

    def setUp(self) -> None:
        super().setUp()
        self.models: list[str] = []
        self.patch("ryle.daemon.detect_ollama", side_effect=lambda *a, **k: (True, list(self.models)))
        self.gate = threading.Event()
        self.addCleanup(self.gate.set)

    def pull(self, events: list[dict], model: str = "qwen2.5-coder:14b"):
        """Serve events, waiting at the gate before the last one."""

        def lines():
            for ev in events[:-1]:
                yield json.dumps(ev).encode()
            self.gate.wait(5)
            yield json.dumps(events[-1]).encode()

        resp = mock.MagicMock()
        resp.__enter__.return_value = lines()
        self.opened = self.patch("ryle.daemon._LOOPBACK_OPENER", **{"open": mock.Mock(return_value=resp)})
        return self.rpc("ollama.pullModel", model=model)

    def poll(self, until, model: str = "qwen2.5-coder:14b") -> dict:
        for _ in range(300):
            res = self.rpc("ollama.pullModel", model=model)
            if until(res):
                return res
            time.sleep(0.01)
        self.fail(f"last result: {res}")

    def test_pull_runs_in_the_background_and_reports_progress(self) -> None:
        first = self.pull([{"status": "pulling", "digest": "a", "total": 100, "completed": 40}, {"digest": "b", "total": 50}, {"status": "success"}])
        self.assertEqual((first["status"], first["totalBytes"]), ("pulling", None))
        res = self.poll(lambda r: r["totalBytes"] == 150)
        self.assertEqual((res["ok"], res["status"], res["completedBytes"]), (True, "pulling", 40))
        self.assertEqual(self.opened.open.call_count, 1)
        self.models = ["qwen2.5-coder:14b"]
        self.gate.set()
        self.assertEqual(self.poll(lambda r: r["status"] != "pulling")["status"], "success")
        self.assertEqual(self.rpc("ollama.pullModel", model="qwen2.5-coder:14b")["status"], "already_installed")

    def test_pull_is_not_successful_until_the_model_is_installed(self) -> None:
        self.gate.set()
        self.pull([{"status": "success"}])
        res = self.poll(lambda r: r["status"] != "pulling")
        self.assertEqual((res["ok"], "not installed" in res["status"]), (False, True))
        self.pull([{"error": "no such model"}])
        self.assertIn("no such model", self.poll(lambda r: r["status"] != "pulling")["status"])
        self.models = ["qwen2.5-coder:14b"]
        self.pull([{"error": "x"}], model="qwen2.5-coder")  # another tag is installed, not :latest
        self.assertFalse(self.poll(lambda r: r["status"] != "pulling", "qwen2.5-coder")["ok"])

    def test_pull_refuses_other_sources(self) -> None:
        for tag in ("http://10.0.0.1/x", "evil.example/x", "user/model", "gpt-oss:120b-cloud", "kimi:cloud", "-x", "a:b:c", ""):
            with self.subTest(tag), self.assertRaises(ValueError):
                self.rpc("ollama.pullModel", model=tag)

    def test_redirects_are_not_followed(self) -> None:
        self.assertIsNone(daemon._NoRedirect().redirect_request(None, io.BytesIO(), 302, "", {}, "http://x"))

    def test_probe_updates_routing_at_once(self) -> None:
        status = {"claude": {"authStatus": "signed_out"}}
        self.st._cli_prober = lambda: dict(status)
        self.rpc("settings.save", settings={"executeLiveCli": True})
        with mock.patch("ryle.daemon.detect_cli_binary", return_value="/x"):
            self.assertGreater(self.rpc("cli.probe")["checkedAt"], 0)
            self.assertEqual(self.rpc("routing.dryRun", prompt="security audit")["blockedBy"], ["needs_sign_in"])
            status["claude"] = {"authStatus": "signed_in"}
            self.rpc("cli.probe")
            self.assertEqual(self.rpc("routing.dryRun", prompt="security audit")["blockedBy"], [])

    def test_probes_run_in_parallel_and_failures_are_unknown(self) -> None:
        def slow(cmd, **_):
            time.sleep(0.15)
            return mock.Mock(returncode=2, stdout="", stderr="network down")

        with mock.patch("ryle.daemon.detect_cli_binary", return_value="/x"), mock.patch("ryle.daemon.subprocess.run", side_effect=slow):
            started = time.monotonic()
            clis = daemon.probe_clis()
        self.assertLess(time.monotonic() - started, 0.8)  # one after another would take 1.2 s
        self.assertEqual({clis[c]["authStatus"] for c in ("claude", "agy", "codex")}, {"unknown"})

    def test_settings_need_real_booleans(self) -> None:
        for key in ("executeLiveCli", "swarmCrossFamilyReview", "autoIngestAttachments"):
            for bad in ("false", 1, None):
                with self.subTest(key, bad=bad), self.assertRaises(ValueError):
                    self.rpc("settings.save", settings={key: bad})
        self.assertFalse(self.rpc("settings.get")["settings"]["executeLiveCli"])


class TestMeshToken(ConnectionsCase):
    A, B = "http://100.64.0.1:17420", "http://100.64.0.2:17420"

    def verify(self, url: str, token: str = "", ok: bool = True) -> list[tuple[str, str]]:
        sent: list[tuple[str, str]] = []

        def urlopen(req, timeout=0):
            sent.append((req.full_url, req.get_header("Authorization") or ""))
            if not ok and req.full_url.endswith("/rpc"):
                raise OSError("rejected")
            resp = mock.MagicMock()
            resp.__enter__.return_value.read.return_value = json.dumps({"ok": True, "app": "ryle-daemon", "authRequired": True, "daemonId": "d", "result": {}}).encode()
            return resp

        with mock.patch("urllib.request.urlopen", side_effect=urlopen):
            try:
                self.rpc("mesh.verifyPeer", peerUrl=url, peerToken=token)
            except (ValueError, OSError):
                pass
        return sent

    def token(self) -> str | None:
        return self.vault.get((daemon.keychain_service("personal", "_mesh"), "MESH_PEER_TOKEN"))

    def test_failed_verification_keeps_the_working_token(self) -> None:
        self.verify(self.A, "good")
        self.verify(self.A, "bad", ok=False)
        self.assertEqual(self.token(), "good")
        self.assertEqual(self.verify(self.A)[-1], (f"{self.A}/rpc", "Bearer good"))
        self.assertEqual(self.token(), "good")

    def test_saved_token_never_goes_to_another_peer(self) -> None:
        self.verify(self.A, "good")
        self.assertEqual(self.verify(self.B), [])
        self.rpc("mesh.setRemotePeer", peerUrl=self.A, enabled=True)
        self.assertEqual(self.token(), "good")
        self.locked = True  # even if Keychain refuses to delete it
        self.rpc("mesh.setRemotePeer", peerUrl=self.B, enabled=True)
        self.assertEqual((self.token(), self.verify(self.B)), ("good", []))
        self.locked = False
        self.verify(self.A, "good")
        self.rpc("mesh.setRemotePeer", peerUrl="", enabled=False)
        self.assertIsNone(self.token())


    def test_token_keychain_refused_never_falls_back_to_the_old_peer(self) -> None:
        self.verify(self.A, "token-a")
        with mock.patch("ryle.daemon.keychain_set_secret", return_value={"stored": False}):
            self.verify(self.B, "token-b")
        self.assertEqual(self.token(), "token-a")
        self.assertEqual(self.verify(self.B)[-1][1], "Bearer token-b")
        sent: list[str] = []

        def urlopen(req, timeout=0):
            sent.append(req.get_header("Authorization") or "")
            resp = mock.MagicMock()
            resp.__enter__.return_value.read.return_value = json.dumps({"daemonId": "d", "authRequired": True, "result": {}}).encode()
            return resp

        with mock.patch("urllib.request.urlopen", side_effect=urlopen):
            self.rpc("mesh.dispatch", method="session.bootstrap")
            self.assertEqual(sent, ["", "Bearer token-b"])
            self.st._mesh_token_cache.clear()  # as after a restart
            with self.assertRaisesRegex(ValueError, "Missing sealed peer token"):
                self.rpc("mesh.dispatch", method="session.bootstrap")
        self.rpc("mesh.setRemotePeer", peerUrl=self.B, enabled=True)
        self.assertEqual(self.verify(self.B), [])


class TestCliTestAndAuth(ConnectionsCase):
    def test_agy_usage_auth_probe_states(self) -> None:
        ok_usage = mock.Mock(
            returncode=0,
            stdout="\rQuota:\nGemini Models          Weekly Limit Remaining     92%   2027-01-03 15:02 CET\n",
            stderr="",
        )
        with mock.patch("ryle.daemon.subprocess.run", return_value=ok_usage):
            st, detail = daemon._probe_cli_auth("agy", "/usr/local/bin/agy")
        self.assertEqual(st, "signed_in")
        self.assertIn("92%", detail)

        signed_out = mock.Mock(returncode=1, stdout="", stderr="Not logged in. Run agy login.")
        with mock.patch("ryle.daemon.subprocess.run", return_value=signed_out):
            st, _ = daemon._probe_cli_auth("agy", "/usr/local/bin/agy")
        self.assertEqual(st, "signed_out")

        errored = mock.Mock(returncode=1, stdout="", stderr="network timeout")
        with mock.patch("ryle.daemon.subprocess.run", return_value=errored):
            st, _ = daemon._probe_cli_auth("agy", "/usr/local/bin/agy")
        self.assertEqual(st, "unknown")

    def test_parse_cli_usage_agy_codex_and_errors(self) -> None:
        agy_raw = json.dumps({"status": "SUCCESS", "response": "RYLE_PING_OK\n", "usage": {"input_tokens": 100, "output_tokens": 4}})
        p_agy = daemon.parse_cli_usage(agy_raw)
        self.assertEqual((p_agy["text"], p_agy["inputTokens"], p_agy["outputTokens"], p_agy["error"]), ("RYLE_PING_OK", 100, 4, None))

        codex_ok = "\n".join([
            json.dumps({"type": "thread.started", "thread_id": "t1"}),
            json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "RYLE_PING_OK"}}),
            json.dumps({"type": "turn.completed", "usage": {"input_tokens": 500, "output_tokens": 6}}),
        ])
        p_cx = daemon.parse_cli_usage(codex_ok)
        self.assertEqual((p_cx["text"], p_cx["inputTokens"], p_cx["outputTokens"], p_cx["error"]), ("RYLE_PING_OK", 500, 6, None))

        codex_err = "\n".join([
            json.dumps({"type": "turn.started"}),
            json.dumps({"type": "turn.failed", "error": {"message": "Missing environment variable: OPENAI_API_KEY"}}),
        ])
        with mock.patch("ryle.daemon.subprocess.run", return_value=mock.Mock(returncode=0, stdout=codex_err, stderr="")):
            ok, msg, _ = daemon.invoke_cli_bridge(["/mock/codex", "exec", "--json", "hi"])
        self.assertFalse(ok)
        self.assertIn("OPENAI_API_KEY", msg)

    def test_codex_command_uses_chatgpt_provider_when_api_key_absent(self) -> None:
        with mock.patch("ryle.daemon.detect_cli_binary", return_value="/mock/codex"):
            with mock.patch.dict(os.environ, {}, clear=False):
                os.environ.pop("OPENAI_API_KEY", None)
                cmd = daemon.build_cli_command("gpt-6.3-astra", "ping")
            self.assertIsNotNone(cmd)
            self.assertIn("--skip-git-repo-check", cmd)
            self.assertIn("model_provider=openai", cmd)
            with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-test"}, clear=False):
                cmd_key = daemon.build_cli_command("gpt-6.3-astra", "ping")
            self.assertIn("--skip-git-repo-check", cmd_key)
            self.assertNotIn("model_provider=openai", cmd_key)

    def test_cli_test_policy_gates_and_live_verification(self) -> None:
        # Offline/simulated daemon must NEVER report verified
        sim = self.rpc("cli.test", runtime="ollama")
        self.assertEqual((sim["ok"], sim["status"], sim["exactMatch"]), (False, "simulated", False))

        self.st.live_dispatch = True
        # Local Models Only blocks cloud test with actionable status
        self.rpc("settings.save", settings={"executeLiveCli": True, "dailySpendCapUsd": 0.0})
        r_local = self.rpc("cli.test", runtime="agy")
        self.assertEqual((r_local["ok"], r_local["status"]), (False, "blocked_local_only"))

        # Live CLIs Off blocks cloud test
        self.rpc("settings.save", settings={"executeLiveCli": False, "dailySpendCapUsd": -1.0})
        r_off = self.rpc("cli.test", runtime="claude")
        self.assertEqual((r_off["ok"], r_off["status"]), (False, "blocked_live_cli_off"))

        # Enabled + live bridge succeeds and returns exact preview
        self.rpc("settings.save", settings={"executeLiveCli": True, "dailySpendCapUsd": -1.0})
        with (
            mock.patch("ryle.daemon.detect_cli_binary", return_value="/mock/agy"),
            mock.patch("ryle.daemon.invoke_cli_bridge", return_value=(True, "RYLE_PING_OK", {"inputTokens": 42, "outputTokens": 3})),
        ):
            r_ok = self.rpc("cli.test", runtime="agy")
        self.assertTrue(r_ok["ok"])
        self.assertEqual((r_ok["status"], r_ok["exactMatch"], r_ok["replyPreview"]), ("verified", True, "RYLE_PING_OK"))

        # Failed bridge returns honest failed status with no fallback
        with (
            mock.patch("ryle.daemon.detect_cli_binary", return_value="/mock/codex"),
            mock.patch("ryle.daemon.invoke_cli_bridge", return_value=(False, "auth expired", {"started": True})),
        ):
            r_fail = self.rpc("cli.test", runtime="codex")
        self.assertEqual((r_fail["ok"], r_fail["status"]), (False, "failed"))
        self.assertIn("auth expired", r_fail["error"])

        # Manual cloud pick under $0 cap attaches explicit handover reason
        self.rpc("settings.save", settings={"executeLiveCli": True, "dailySpendCapUsd": 0.0})
        self.st.live_dispatch = False
        reply = self.rpc("chat.send", prompt="hello", modelMode="manual", modelId="gemini-4-neon")
        self.assertEqual(reply["modelId"], "local-ollama")
        self.assertIsNotNone(reply["handover"])
        self.assertIn("Local Models Only", reply["handover"]["reason"])


class TestContract(ConnectionsCase):
    def test_responses_match_the_published_contract(self) -> None:
        schema = json.loads((Path(__file__).resolve().parents[1] / "contracts" / "rpc.schema.json").read_text())["methods"]
        self.st._cli_prober = dict
        calls = [
            ("mcp.saveGrant", {"name": "Docs", "transport": "stdio", "endpoint": "python3 docs.py"}),
            ("mcp.probe", {"name": "Docs", "transport": "stdio", "endpoint": "python3 docs.py"}),
            ("mcp.listGrants", {}),
            ("mcp.deleteGrant", {"name": "Docs"}),
            ("secrets.list", {}),
            ("secrets.delete", {"key": "KEY"}),
            ("cli.probe", {}),
            ("cli.test", {"runtime": "ollama"}),
            ("ollama.pullModel", {"model": "nomic-embed-text"}),
        ]
        for method, params in calls:
            with self.subTest(method):
                self.assertEqual(set(self.rpc(method, **params)), set(schema[method]["result"]))


if __name__ == "__main__":
    unittest.main()
