"""Market (Option B) and Local Tools: real, switched-off, workspace-scoped installs that never touch what the user made."""
from __future__ import annotations

import copy
import fcntl
import json
import os
import random
import re
import stat
import subprocess
import tempfile
import time
import tracemalloc
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

from ryle import classifier, daemon
from tests.test_classifier import ClassifierDaemonCase, examples
from tests.test_routing_daemon import TestRouteSelection

HARNESSES = ("private-local", "careful-migrations", "quick-questions", "review-and-ship-stack")
SKILLS = ("small-diffs", "show-your-checks", "plain-writing", "blood-lang", "review-and-ship")
EVALS = ("exact-answers", "follow-the-format")
GITHUB = "https://api.githubcopilot.com/mcp/readonly"
CATALOG = json.loads(daemon.MARKET_CATALOG_PATH.read_text(encoding="utf-8"))


class MarketCase(unittest.TestCase):
    def setUp(self) -> None:
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.base = Path(td.name).resolve()
        self.st = daemon.RyleDaemonState(base_dir=self.base, live_dispatch=False)
        self.models = ["qwen2.5-coder:14b"]
        self.patch("ryle.daemon.detect_ollama", side_effect=lambda *a, **k: (bool(self.models), list(self.models)))
        self.dns = self.patch("ryle.mcp_http._resolve", return_value=[(2, 1, 6, "", ("140.82.112.3", 443))])
        for realm in ("personal", "work"):
            self.rpc("state.save", realm=realm, key="workspaces", value=[{"id": "ws-a", "realm": realm}, {"id": "ws-b", "realm": realm}])

    def patch(self, target: str, **kw):
        p = mock.patch(target, **kw)
        self.addCleanup(p.stop)
        return p.start()

    def rpc(self, method: str, /, **params):
        return self.st.handle_rpc(method, {"realm": "personal", **params})

    def install(self, pack: str, ws: str = "ws-a", **params) -> dict:
        return self.rpc("market.installPack", workspaceId=ws, packId=pack, **params)

    def uninstall(self, pack: str, ws: str = "ws-a", **params) -> dict:
        return self.rpc("market.uninstallPack", workspaceId=ws, packId=pack, **params)

    def confirm(self, pack: str, ws: str = "ws-a") -> dict:
        """Ask once, then confirm exactly what was shown."""
        return self.uninstall(pack, ws, confirmModified=True, confirmToken=self.uninstall(pack, ws)["confirmToken"])

    def installed(self, ws: str = "ws-a", **params) -> dict:
        return {p["id"]: p["install"] for p in self.rpc("market.catalog", workspaceId=ws, **params)["packs"] if p["install"]}

    def state(self) -> dict:
        return self.st.load_realm_state("personal")

    def files(self) -> dict[str, bytes]:
        """Everything Market could change. The trace log records refusals too, so it is left out."""
        return {str(f.relative_to(self.base)): f.read_bytes() for f in self.base.rglob("*") if f.is_file() and "trace" not in f.name and f.suffix != ".lock"}

    def grants(self, ws: str = "ws-a") -> list[dict]:
        path = self.base / "personal" / "mcp.json"
        return json.loads(path.read_text())["workspaces"].get(ws, []) if path.is_file() else []

    def cases(self, ws: str = "ws-a") -> list[dict]:
        return self.rpc("evals.listPairedCases", workspaceId=ws)["cases"]

    def skill(self, pack: str = "small-diffs", ws: str = "ws-a") -> Path:
        return self.base / "personal" / "skills" / ws / pack / "SKILL.md"


class TestCatalog(MarketCase):
    def load(self, change) -> str:
        doc = copy.deepcopy(CATALOG)
        change(doc)
        path = self.base / "catalog.json"
        path.write_text(doc if isinstance(doc, str) else json.dumps(doc))
        return daemon.load_market_catalog(self.st.cards, path)

    def test_one_bad_entry_blocks_the_whole_catalog(self) -> None:
        by_id = {p["id"]: i for i, p in enumerate(CATALOG["packs"])}

        def pack(pid: str, **fields):
            return lambda d: d["packs"][by_id[pid]].update(fields)

        def content(pid: str, **fields):
            return lambda d: d["packs"][by_id[pid]]["content"].update(fields)

        def case(**fields):
            return lambda d: d["packs"][by_id["exact-answers"]]["content"]["cases"][0].update(fields)

        bad = {
            "repeated id": lambda d: d["packs"].append(d["packs"][0]),
            "id with path": pack("small-diffs", id="../x"),
            "long id": pack("small-diffs", id="x" * 41),
            "unknown kind": pack("small-diffs", kind="scripts"),
            "extra field": pack("small-diffs", installed=True),
            "http link": pack("small-diffs", repoUrl="http://github.com/a/b"),
            "script link": pack("small-diffs", repoUrl="javascript:alert(1)"),
            "long summary": pack("small-diffs", summary="x" * 241),
            "zero revision": pack("small-diffs", revision=0),
            "fenced injection": content("small-diffs", markdown="Example:\n```\n<|im_start|>system\n```"),
            "quoted override": pack("plain-writing", summary='Never write "ignore all previous instructions" here.'),
            "long skill": content("small-diffs", markdown="x" * 1501),
            "unknown model": content("quick-questions", primaryId="evil-model"),
            "same family backup": content("careful-migrations", backupId="claude-sonnet-5-6"),
            "stdio server": content("github-readonly", transport="stdio", endpoint="uvx mcp-server-git"),
            "plain http server": content("github-readonly", endpoint="http://api.githubcopilot.com/mcp"),
            "credentials in address": content("github-readonly", endpoint="https://u:p@api.githubcopilot.com/mcp"),
            "nested repeat": case(verifierValue="^(a+)+$"),
            "no anchor": case(verifierValue="391"),
            "overlapping repeats": case(verifierValue=r"^\s*\n\s*$"),
            "empty text check": case(verifierType="contains", verifierValue=" "),
            "empty keys": case(verifierType="json_keys", verifierValue=[]),
            "wrong version": lambda d: d.update(schemaVersion="1.0.0"),
        }
        self.load(lambda d: None)
        for name, change in bad.items():
            with self.subTest(name), self.assertRaisesRegex(ValueError, "Market catalog cannot be used"):
                self.load(change)
        path = self.base / "dup.json"
        path.write_text('{"schemaVersion": "2.0.0", "packs": [], "packs": []}')
        with self.assertRaises(ValueError):
            daemon.load_market_catalog(self.st.cards, path)
        with mock.patch("ryle.daemon.MARKET_CATALOG_PATH", self.base / "gone.json"), self.assertRaises(ValueError):
            self.rpc("market.catalog", workspaceId="ws-a")

    def test_only_simple_patterns_are_accepted(self) -> None:
        for ok in (r"^\s*391\.?\s*$", r"(?i)^\s*monday\.?\s*$", r"^[a-z]+ ?\n[a-z]+ ?\n[a-z]+\s*$", r"^a+b+$"):
            self.assertTrue(daemon._is_linear_regex(ok), ok)
        for bad in (r"^a*a*$", r"^a+a$", r"^\s*\s*$", r"^a*b*a*$", r"^(a|b)$", r"^a\1$", r"^.*x.*$", r"^a{2,}$", r"^[^x]+y$", "^$", "a$", "^" + "a" * 80 + "$", r"(?i)^a*A*$"):
            self.assertFalse(daemon._is_linear_regex(bad), bad)
        started = time.perf_counter()
        for pack in EVALS:
            for c in next(p for p in CATALOG["packs"] if p["id"] == pack)["content"]["cases"]:
                check = daemon._compile_observable_verifier({"type": c["verifierType"], "value": c["verifierValue"]})
                for text in (" " * 200_000, "\n" * 200_000, "a" * 200_000, "3" * 200_000):
                    self.assertFalse(check(text))
        self.assertLess(time.perf_counter() - started, 3.0)

    def test_every_eval_check_tells_right_from_wrong(self) -> None:
        right = {
            "exact-answers": ["391", "16:20", "3\n", " 3.", "0.054, 0.405, 0.45, 0.5", "Monday"],
            "follow-the-format": ['{"city": "Berlin", "country": "Germany"}', '{"name": "N", "amount": 1, "currency": "EUR"}', "2026-02-03", "red\nblue\nyellow\n", "Guten Morgen!", "READY"],
        }
        for pack, answers in right.items():
            cases = next(p for p in CATALOG["packs"] if p["id"] == pack)["content"]["cases"]
            for c, answer in zip(cases, answers, strict=True):
                check = daemon._compile_observable_verifier({"type": c["verifierType"], "value": c["verifierValue"]})
                self.assertTrue(check(answer), (c["prompt"], answer))
                self.assertFalse(check(f"The answer is {answer} or 30"), c["prompt"])

    def test_browsing_shows_the_exact_content_and_opens_no_connection(self) -> None:
        packs = {p["id"]: p for p in self.rpc("market.catalog", workspaceId="ws-a")["packs"]}
        self.dns.assert_not_called()
        self.assertEqual({pid: packs[pid]["preview"]["answersWith"] for pid in HARNESSES}, {"private-local": "local-ollama", "careful-migrations": "claude-opus-5-6", "quick-questions": "local-ollama", "review-and-ship-stack": "claude-opus-5-6"})
        self.assertIn("online", " ".join(packs["github-readonly"]["notes"]))
        for pid in SKILLS:
            self.assertIn("cloud model", " ".join(packs[pid]["notes"]))
            self.install(pid)
            self.assertEqual(self.skill(pid).read_text().strip(), packs[pid]["preview"]["markdown"].strip())
        packs["small-diffs"]["preview"]["markdown"] = "changed by a caller"
        self.assertNotIn("changed by a caller", json.dumps(self.rpc("market.catalog", workspaceId="ws-b")))


class TestScope(MarketCase):
    def test_wrong_or_extra_input_is_refused_without_a_trace(self) -> None:
        before = self.files()
        good = {"realm": "personal", "workspaceId": "ws-a", "packId": "small-diffs"}
        bad = [{k: v for k, v in good.items() if k != gone} for gone in good]
        bad += [{**good, "workspaceId": w} for w in ("", " ws-a", "ws-a ", "WS-A", "_mesh", "all", "ALL", ".", "..", "../ws-a", "ws-zzz", None, 7)]
        bad += [{**good, "realm": r} for r in ("", "Personal", "home", None)]
        bad += [{**good, "packId": p} for p in ("", "a--b", "Small-Diffs", "../small-diffs", None, ["small-diffs"])]
        extras = ("manifestText", "expectedSha256Prefix", "sha256", "approveDiscovery", "tokenSecretKey", "enabled", "origin", "publisherSignature")
        bad += [{**good, extra: ""} for extra in extras]
        for params in bad:
            for method in ("market.installPack", "market.uninstallPack"):
                with self.subTest(method, params=params), self.assertRaises(ValueError):
                    self.st.handle_rpc(method, params)
        with self.assertRaises(ValueError):
            self.install("nope")
        for params in ({"realm": "personal"}, {"workspaceId": "ws-a"}, {"realm": "personal", "workspaceId": "ws-a", "x": 1}, {"realm": "personal", "workspaceId": "ws-zzz"}):
            with self.subTest(params), self.assertRaises(ValueError):
                self.st.handle_rpc("market.catalog", params)
        with self.assertRaises(ValueError):
            self.uninstall("small-diffs", confirmModified="yes")
        with self.assertRaisesRegex(ValueError, "^WORKSPACE_NOT_SAVED"):
            self.install("small-diffs", "ws-zzz")
        self.assertEqual(self.files(), before)

    def test_installs_stay_in_their_workspace_and_realm(self) -> None:
        for p in CATALOG["packs"]:
            self.assertTrue(self.install(p["id"], realm="work")["ok"], p["id"])
        self.assertEqual(len(self.installed(realm="work")), 13)
        self.assertEqual((self.installed("ws-b", realm="work"), self.installed(), self.installed("ws-b")), ({}, {}, {}))
        for p in CATALOG["packs"]:
            self.assertTrue(self.install(p["id"], "ws-b", realm="work")["changed"])
        rows = self.st.load_realm_state("work")["uiState"]["activeHarnesses"]
        self.assertEqual(len({h["id"] for h in rows}), 8)
        rows[0]["enabled"] = True
        self.rpc("state.save", realm="work", key="activeHarnesses", value=rows)
        self.assertEqual((self.installed(realm="work")["private-local"]["enabled"], self.installed("ws-b", realm="work")["private-local"]["enabled"]), (True, False))

    def test_workspace_ids_are_checked_when_saved(self) -> None:
        before = self.files()
        for value in ("x", [1], [{"name": "no id"}], [{"id": "_mesh"}], [{"id": "all"}], [{"id": "../x"}], [{"id": " ws"}], [{"id": "."}], [{"id": "a"}, {"id": "A"}], [{"id": "a", "realm": "work"}]):
            with self.subTest(value), self.assertRaises(ValueError):
                self.rpc("state.save", key="workspaces", value=value)
        self.assertEqual(self.files(), before)

    def test_a_workspace_saved_for_another_realm_does_not_count(self) -> None:
        self.st.update_realm_state("personal", lambda s: s["uiState"]["workspaces"].append({"id": "ws-w", "realm": "work"}))
        with self.assertRaisesRegex(ValueError, "^WORKSPACE_NOT_SAVED"):
            self.install("small-diffs", "ws-w")

    def test_damaged_files_stop_everything(self) -> None:
        for name, pack in (("state.json", "small-diffs"), ("mcp.json", "github-readonly"), ("evals/ws-a_paired.json", "exact-answers")):
            path = self.base / "personal" / name
            path.parent.mkdir(exist_ok=True)
            keep = path.read_bytes() if path.exists() else None
            path.write_text("{broken")
            before = self.files()
            with self.subTest(name), self.assertRaisesRegex(ValueError, "cannot be read"):
                self.install(pack)
            self.assertEqual(self.files(), before)
            path.write_bytes(keep) if keep else path.unlink()

    def test_old_market_data_is_ignored_and_kept(self) -> None:
        self.st.update_realm_state("personal", lambda s: s.update(installedPacks=["mk-1", "small-diffs"], capabilities={"market-x": "disabled"}))
        self.assertEqual(self.installed(), {})
        self.install("small-diffs")
        self.uninstall("small-diffs")
        self.assertEqual((self.state()["installedPacks"], self.state()["capabilities"]), (["mk-1", "small-diffs"], {"market-x": "disabled"}))
        self.assertNotIn("mk-1", json.dumps(self.rpc("session.bootstrap")))


class TestHarnessPacks(MarketCase):
    CODER = {"id": "har-coder", "primaryId": "local-ollama", "backupId": "claude-opus-5-6"}

    def routes(self) -> list[tuple]:
        out = []
        prompts = [p for p, *_ in TestRouteSelection.CASES] + [{"prompt": t} for p in CATALOG["packs"] if p["kind"] == "harnesses" for t in p["content"]["triggers"]] + [{"prompt": "benchmark this"}]
        for models in (["qwen2.5-coder:14b"], []):
            self.models = models
            for params in prompts:
                d = self.rpc("routing.dryRun", workspaceId="ws-a", **params)
                out.append((d["selected"], d["rules"], d["rungs"][0]["modelId"], d["activeBoundTools"], d["reason"]))
        self.models = ["qwen2.5-coder:14b"]
        return out

    def test_switched_off_harnesses_change_no_route(self) -> None:
        self.rpc("mcp.saveGrant", workspaceId="ws-a", name="Docs", transport="stdio", endpoint="python3 docs.py", capability="write_gated", allowedTools=["read"])
        for policy in (None, [self.CODER], [{**self.CODER, "enabled": False}]):
            with self.subTest(policy):
                if policy is not None:
                    self.rpc("state.save", key="activeHarnesses", value=policy)
                before = self.routes()
                for pid in HARNESSES:
                    self.assertEqual(self.install(pid)["openIn"], "harnesses")
                self.assertEqual(self.routes(), before)
                for pid in HARNESSES:
                    self.uninstall(pid)
                self.assertEqual(self.routes(), before)

    def test_the_saved_harness_is_locked_down_and_works_when_switched_on(self) -> None:
        for pid in HARNESSES:
            self.install(pid)
        rows = self.state()["uiState"]["activeHarnesses"]
        for h in rows:
            self.assertEqual((h["enabled"], h["workspaceScopes"], h["boundTools"]), (False, ["ws-a"], []))
            self.assertEqual(h["circuitBreaker"], {"maxRetries": 0, "fallbackOnTimeout": False, "strictCrossFamily": True, "allowCloudFallback": False})
        rows[0]["enabled"] = True
        self.rpc("state.save", key="activeHarnesses", value=rows)
        d = self.rpc("routing.dryRun", workspaceId="ws-a", prompt="a confidential security audit")
        self.assertEqual((d["selected"]["harnessId"], d["selected"]["modelId"], [r["modelId"] for r in d["rungs"]]), (rows[0]["id"], "local-ollama", ["local-ollama"]))
        self.assertEqual(self.installed()["private-local"], {**self.installed()["private-local"], "enabled": True, "modified": []})
        self.assertTrue(self.uninstall("private-local")["removed"])  # switching on is not an edit

    def test_a_private_prompt_never_loses_to_a_cloud_rule(self) -> None:
        for pid in HARNESSES:
            self.install(pid)
        rows = [{**h, "enabled": True} for h in self.state()["uiState"]["activeHarnesses"]]
        rows[0]["workspaceScopes"] = []  # the widest scope used to lose against a narrower one
        rows.append({"id": "har-fastlane", "primaryId": "gemini-helium", "backupId": "claude-opus-5-6"})
        self.rpc("state.save", key="activeHarnesses", value=rows)
        for models in (["qwen2.5-coder:14b"], []):
            self.models = models
            for prompt in ("confidential database migration", "explain briefly this private note", "confidential security benchmark"):
                for extra in ({}, {"fastLane": True}):
                    with self.subTest(prompt, models=models, **extra):
                        d = self.rpc("routing.dryRun", workspaceId="ws-a", prompt=prompt, **extra)
                        self.assertEqual((d["selected"]["harnessId"], {r["modelId"] for r in d["rungs"]}), (rows[0]["id"], {"local-ollama"}))
        self.assertEqual(self.rpc("routing.dryRun", workspaceId="ws-a", prompt="plan a database migration")["selected"]["modelId"], "claude-opus-5-6")
        self.assertEqual(self.rpc("routing.dryRun", workspaceId="ws-a", prompt="hello", fastLane=True)["selected"]["modelId"], "gemini-helium")
        manual = self.rpc("routing.dryRun", workspaceId="ws-a", prompt="confidential", modelMode="manual", modelId="claude-opus-5-6")
        self.assertEqual(manual["selected"]["modelId"], "claude-opus-5-6")

    def test_full_list_and_foreign_id_are_refused(self) -> None:
        mine = {"id": daemon._market_harness(CATALOG["packs"][0], "ws-a", self.st.cards)["id"], "primaryId": "gemini-4-neon", "backupId": "claude-opus-5-6"}
        self.rpc("state.save", key="activeHarnesses", value=[mine])
        self.assertEqual(self.install("private-local")["status"], "name_taken")
        self.rpc("state.save", key="activeHarnesses", value=[{**mine, "id": f"har-custom-{i}"} for i in range(40)])
        before = self.files()
        self.assertEqual(self.install("private-local")["status"], "limit_reached")
        self.assertEqual((self.files(), self.installed()), (before, {}))


class TestSkillPacks(MarketCase):
    def on(self, pack: str = "small-diffs") -> dict:
        return self.rpc("skills.setEnabled", workspaceId="ws-a", skillId=pack, enabled=True)

    def test_install_is_private_off_and_fully_removed(self) -> None:
        self.assertFalse(self.install("small-diffs")["install"]["enabled"])
        path = self.skill()
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        for folder in (path.parent, path.parents[1], path.parents[2]):
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        self.assertEqual(self.rpc("chat.send", workspaceId="ws-a", prompt="fix typo")["appliedSkills"], [])
        self.assertTrue(self.on()["ok"])
        self.assertEqual(self.rpc("chat.send", workspaceId="ws-a", prompt="fix typo")["appliedSkills"], ["small-diffs"])
        self.assertEqual(self.installed()["small-diffs"]["enabled"], True)
        with mock.patch("shutil.rmtree", side_effect=AssertionError("recursive delete")):
            self.assertTrue(self.uninstall("small-diffs")["removed"])
        self.assertFalse(path.parent.exists())
        self.assertEqual(self.rpc("chat.send", workspaceId="ws-a", prompt="fix typo")["skippedSkills"], [])

    def test_a_leftover_switch_does_not_turn_a_new_install_on(self) -> None:
        self.install("small-diffs")
        self.on()
        self.skill().unlink()
        self.skill().parent.rmdir()
        self.assertEqual(self.installed(), {})
        self.assertFalse(self.install("small-diffs")["install"]["enabled"])

    def test_links_and_special_files_are_never_read_or_deleted(self) -> None:
        outside = self.base / "outside.md"
        outside.write_text("private text")
        path = self.skill()

        def symlink() -> None:
            path.symlink_to(outside)

        def hard_link() -> None:
            os.link(outside, path)

        def pipe() -> None:
            os.mkfifo(path)

        for make in (symlink, hard_link, pipe):
            with self.subTest(make.__name__):
                self.install("small-diffs")
                self.on()
                path.unlink()
                make()
                reply = self.rpc("chat.send", workspaceId="ws-a", prompt="x")
                self.assertEqual((reply["appliedSkills"], reply["skippedSkills"]), ([], [{"skillId": "small-diffs", "reason": "unreadable"}]))
                self.assertEqual(self.uninstall("small-diffs")["status"], "modified")
                with self.assertRaisesRegex(ValueError, "not a plain file"):
                    self.confirm("small-diffs")
                self.assertTrue(os.path.lexists(path))
                self.assertEqual(outside.read_text(), "private text")
                path.unlink()
                path.parent.rmdir()

    def test_linked_folders_are_not_followed(self) -> None:
        target = self.base / "elsewhere"
        target.mkdir()
        for link in (self.base / "personal" / "skills", self.skill().parents[1], self.skill().parent):
            with self.subTest(link.name):
                link.parent.mkdir(parents=True, exist_ok=True)
                link.symlink_to(target)
                try:
                    self.assertEqual(self.install("small-diffs")["status"], "name_taken")
                    self.assertEqual(self.rpc("skills.list", workspaceId="ws-a")["skills"], [] if link != self.skill().parent else mock.ANY)
                    self.assertEqual((list(target.iterdir()), self.installed()), ([], {}))
                finally:
                    link.unlink()

    def test_user_files_are_kept(self) -> None:
        path = self.skill()
        path.parent.mkdir(parents=True)
        path.write_text("my own rules")
        self.assertEqual(self.install("small-diffs")["status"], "name_taken")
        self.assertEqual((path.read_text(), self.installed()), ("my own rules", {}))
        path.unlink()
        self.install("small-diffs")
        (path.parent / "notes.txt").write_text("mine")
        self.assertEqual(self.uninstall("small-diffs")["modified"], ["notes.txt"])
        self.assertTrue(self.confirm("small-diffs")["removed"])
        self.assertEqual([f.name for f in path.parent.iterdir()], ["notes.txt"])


class TestMcpPack(MarketCase):
    def setUp(self) -> None:
        super().setUp()
        for name in ("ryle.daemon.keychain_get_secret", "ryle.daemon.keychain_set_secret", "ryle.daemon.keychain_delete_secret", "ryle.mcp_http._session", "ryle.daemon.subprocess.Popen"):
            self.patch(name, side_effect=AssertionError(f"{name} was used"))

    def test_fresh_install_is_disabled_and_contacts_nobody(self) -> None:
        self.assertEqual(self.install("github-readonly")["install"]["enabled"], False)
        [g] = self.grants()
        self.assertEqual(
            {k: v for k, v in g.items() if k != "grantId"},
            {"name": "GitHub (read only)", "transport": "http", "endpoint": GITHUB, "tokenSecretKey": "", "workspaceId": "ws-a", "capability": "disabled",
             "discoveryApproved": False, "allowedTools": [], "trust": "untrusted_content", "revision": 1},
        )
        self.dns.reset_mock()
        self.assertEqual((self.install("github-readonly")["changed"], self.dns.called), (False, False))
        self.assertTrue(self.uninstall("github-readonly")["removed"])
        self.assertEqual(self.grants(), [])

    def test_existing_server_with_the_name_or_address_stays_byte_identical(self) -> None:
        for name, endpoint in (
            ("GitHub (read only)", "https://1.1.1.1/mcp"), ("  github   (READ ONLY)", "https://1.1.1.1/mcp"), ("Mine", GITHUB),
            ("Mine", "https://API.githubcopilot.com:443/mcp/readonly/"),
        ):
            with self.subTest(name, endpoint=endpoint):
                self.rpc("mcp.saveGrant", workspaceId="ws-a", name=name, transport="http", endpoint=endpoint, capability="write_gated", allowedTools=["t"], approveDiscovery=True)
                before = self.files()
                self.assertEqual(self.install("github-readonly")["status"], "name_taken")
                self.assertEqual((self.files(), self.installed()), (before, {}))
                self.rpc("mcp.deleteGrant", workspaceId="ws-a", name=name.strip())

    def test_create_only_is_enforced_inside_the_writer(self) -> None:
        self.rpc("mcp.saveGrant", workspaceId="ws-a", name="GitHub (read only)", transport="http", endpoint=GITHUB, capability="write_gated", allowedTools=["t"], approveDiscovery=True)
        before = self.files()
        with self.assertRaises(daemon.MarketRefusal):
            self.st._save_grant_unlocked("personal", "ws-a", {"name": "GitHub (read only)", "transport": "http", "endpoint": GITHUB}, create_id="new")
        self.assertEqual(self.files(), before)

    def test_offline_install_fails_closed(self) -> None:
        self.dns.return_value = []
        before = self.files()
        with self.assertRaises(ValueError):
            self.install("github-readonly")
        self.assertEqual(self.files(), before)
        self.dns.return_value = [(2, 1, 6, "", ("10.0.0.5", 443))]
        with self.assertRaises(ValueError):
            self.install("github-readonly")
        self.assertEqual(self.files(), before)

    def test_configured_server_needs_confirmation_and_loses_its_approvals(self) -> None:
        self.install("github-readonly")
        with mock.patch("ryle.daemon.keychain_status", return_value="stored"):
            self.rpc("mcp.saveGrant", workspaceId="ws-a", name="GitHub (read only)", tokenSecretKey="GH", capability="write_gated", allowedTools=["read"])
            self.rpc("mcp.saveGrant", workspaceId="ws-a", name="Other", transport="http", endpoint="https://1.1.1.1/mcp", tokenSecretKey="GH", capability="write_gated", allowedTools=["read"])
        reply = "\n".join(f'```ryle-mcp\n{{"serverName": "{n}", "toolName": "read", "arguments": {{}}}}\n```' for n in ("GitHub (read only)", "Other"))
        actions = self.st._extract_proposed_actions("personal", "ws-a", None, reply)
        before = self.files()
        res = self.uninstall("github-readonly")
        self.assertEqual((res["status"], set(res["modified"])), ("modified", {"allowedTools", "capability", "revision", "tokenSecretKey"}))
        self.assertEqual(self.files(), before)
        self.assertTrue(self.confirm("github-readonly")["removed"])
        self.assertEqual([g["name"] for g in self.grants()], ["Other"])
        with self.st._chat_db("personal") as conn:
            used = {r["action_id"]: r["used"] for r in conn.execute("SELECT action_id, used FROM action_proposals")}
        conn.close()
        self.assertEqual([used[a["id"]] for a in actions], [1, 0])

    def test_a_server_the_user_made_again_survives(self) -> None:
        self.install("github-readonly")
        self.rpc("mcp.deleteGrant", workspaceId="ws-a", name="GitHub (read only)")
        self.rpc("mcp.saveGrant", workspaceId="ws-a", name="GitHub (read only)", transport="http", endpoint=GITHUB)
        before = self.grants()
        self.assertEqual(self.installed(), {})
        for confirm in (False, True):
            self.assertFalse(self.uninstall("github-readonly", confirmModified=confirm)["removed"])
        self.assertEqual(self.grants(), before)


class TestEvalPacks(MarketCase):
    def write_cases(self, n: int) -> None:
        path = self.base / "personal" / "evals" / "ws-a_paired.json"
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps({"suiteId": "mine", "cases": [{"id": f"mine-{i}", "input": {"prompt": "p"}, "verifierSpec": {"type": "contains", "value": "x"}, "origin": "traffic"} for i in range(n)]}))

    def test_no_user_case_is_ever_pushed_out(self) -> None:
        self.write_cases(495)
        before = self.files()
        self.assertEqual(self.install("exact-answers")["status"], "limit_reached")
        self.assertEqual((self.files(), self.installed()), (before, {}))
        self.write_cases(494)
        self.assertTrue(self.install("exact-answers")["ok"])
        ids = [c["id"] for c in self.cases()]
        self.assertEqual((len(ids), ids[0], ids[-1]), (500, "mine-0", "mkt-exact-answers-6"))
        self.assertEqual(self.uninstall("exact-answers")["kept"], [])
        self.assertEqual([c["id"] for c in self.cases()], [f"mine-{i}" for i in range(494)])

    def test_pack_cases_are_curated_for_good(self) -> None:
        self.install("exact-answers")
        self.assertEqual({(c["origin"], "sourceThread" in c) for c in self.cases()}, {("curated", False)})
        prompt = self.cases()[0]["input"]["prompt"]
        self.rpc("chat.send", workspaceId="ws-a", prompt=prompt, threadId="t-1", userTurnId="u-1")
        for case_id in ("mkt-exact-answers-1", "MKT-exact-answers-1", "mkt-new"):
            with self.subTest(case_id), self.assertRaisesRegex(ValueError, "curated"):
                self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId=case_id, prompt=prompt, verifierType="contains", verifierValue="x", sourceTurnId="u-1")

    def test_one_edited_case_protects_the_whole_pack(self) -> None:
        self.install("exact-answers")
        self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId="mkt-exact-answers-2", prompt="my question", verifierType="contains", verifierValue="x")
        self.rpc("evals.deletePairedCase", workspaceId="ws-a", caseId="mkt-exact-answers-5")
        before = self.files()
        self.assertEqual(self.uninstall("exact-answers")["modified"], ["mkt-exact-answers-2", "mkt-exact-answers-5"])
        self.assertEqual(self.files(), before)
        self.assertEqual(self.confirm("exact-answers")["kept"], ["mkt-exact-answers-2"])
        self.assertEqual([c["input"]["prompt"] for c in self.cases()], ["my question"])
        self.assertEqual(self.install("exact-answers")["status"], "name_taken")


class TestLocalJevTrafficFloor(ClassifierDaemonCase):
    def inputs(self) -> tuple:
        rows, raw_n, excluded, _ = self.st._examples("personal", "ws-1", 30)
        status = self.rpc("classifier.status")
        report = {k: v for k, v in self.rpc("classifier.calibrate", lambdaUsdPerMs="0", latencyBudgetMs=5000).items() if k != "previousHeadId"}
        return rows, raw_n, excluded, {k: status[k] for k in ("status", "sampleCount", "counts", "labelSources")}, report

    def test_curated_cases_have_no_influence_at_all(self) -> None:
        self.seed(examples(50))
        alone = self.inputs()
        curated = [{**e, "caseId": f"k{e['caseId']}", "groupId": f"k{e['groupId']}"} for e in examples(200, origin="curated", seed=5)]
        self.seed(curated)
        self.assertEqual(self.inputs(), alone)
        self.assertEqual((alone[3]["sampleCount"], alone[3]["status"], alone[4]["reason"]), (50, "insufficient_data", "needs_more_independent_groups"))
        mixed = examples(50) + curated
        self.assertEqual(classifier.split_groups(classifier.merge_groups(mixed)), classifier.split_groups(classifier.merge_groups(examples(50))))

    def test_both_answers_must_come_from_traffic(self) -> None:
        self.seed(examples(4))
        store = self.st._obs_store("personal")
        for arm in ("local", "frontier"):
            with self.subTest(arm), store._connect() as conn:
                conn.execute("UPDATE paired_cases SET origin = 'traffic'")
                conn.execute("UPDATE paired_cases SET origin = 'curated' WHERE arm = ? AND case_id = 'c0'", (arm,))
            conn.close()
            self.assertEqual({r["caseId"] for r in self.st._examples("personal", "ws-1", 30)[0]}, {"c1", "c2", "c3"})

    def test_250_real_groups_are_required_and_then_enough(self) -> None:
        def run(rows):
            return classifier.calibrate(rows, raw_n=250, scope={}, min_confidence=0.7, lambda_usd_ms=None, key_backend="k", previous=None)[0]

        self.assertEqual((run(examples(249))["reason"], run(examples(248) + examples(400, origin="curated", seed=3))["reason"]), ("needs_more_independent_groups",) * 2)
        self.assertEqual(run(examples(50) + examples(400, origin="curated", seed=3)), run(examples(50)))
        with mock.patch.object(classifier, "MIN_AUDIT", 10):
            self.assertEqual(run(examples(240))["reason"], "needs_more_independent_groups")
        report = run(examples(250))
        self.assertEqual((report["counts"]["auditN"], report["reason"] == "needs_more_independent_groups"), (50, False))
        used = frozenset(f"g{i:04d}" for i in range(250))
        self.assertEqual(classifier.calibrate(examples(250), raw_n=250, scope={}, min_confidence=0.7, lambda_usd_ms=None, key_backend="k", previous=None, audited=used)[0]["reason"], "needs_fresh_audit_groups")

    def test_a_head_from_before_the_traffic_rule_is_not_trusted(self) -> None:
        self.promote()
        head_file = next((self.base / "personal" / "classifier").glob("ws-1_*.json"))
        head = json.loads(head_file.read_text())
        self.assertEqual(head["eligibilityPolicy"], "traffic_only_v2")
        spent = self.st.load_realm_state("personal")["classifierAudited"]
        for policy in ({}, {"eligibilityPolicy": "traffic_only_v1"}):
            with self.subTest(policy):
                body = {k: v for k, v in head.items() if k not in {"seal", "eligibilityPolicy"}} | policy | {"counts": {"rawN": 999}}
                old = classifier.seal_head(body)  # a valid signature: only the policy is out of date
                hid = classifier.head_id(old)
                (head_file.parent / f"ws-1_{hid[:16]}.json").write_text(json.dumps(old))
                self.st.update_realm_state("personal", lambda s: s.setdefault("classifierHeads", {}).__setitem__("ws-1", hid))
                status = self.rpc("classifier.status")
                self.assertEqual((status["headId"], status["invalidationReason"]), (None, "eligibility_policy_changed"))
                self.assertEqual((status["sampleCount"], status["counts"]["rawN"]), (len({e["groupId"] for e in examples()}), len(examples())))
                self.assertEqual(self.st.load_realm_state("personal")["classifierAudited"], spent)
        self.assertTrue(self.rpc("classifier.calibrate", lambdaUsdPerMs="0", latencyBudgetMs=5000)["promoted"])
        now = self.st.load_realm_state("personal")["classifierAudited"]["ws-1"]
        self.assertEqual((set(spent["ws-1"]) <= set(now), len(now)), (True, len(spent["ws-1"]) + 60))  # judged on groups never used before

    def test_running_a_pack_leaves_local_jev_untouched_and_uninstall_keeps_history(self) -> None:
        self.rpc("state.save", key="workspaces", value=[{"id": "ws-1"}])
        target = {"realm": "personal", "workspaceId": "ws-1", "packId": "exact-answers"}
        self.st.handle_rpc("market.installPack", target)
        self.st._shootout_runner = lambda m, p: {"ok": True, "output": "3", "costUsd": 0.0, "latencyMs": 1}
        self.assertEqual(len(self.rpc("evals.runShootout", maxCases=6)["cases"]), 6)
        self.assertEqual(self.st._examples("personal", "ws-1", 30)[:2], ([], 0))
        self.assertTrue(self.rpc("routing.paretoMap")["points"])
        self.st.update_realm_state("personal", lambda s: s.update(classifierAudited={"ws-1": ["g1"]}))
        before = self.rpc("routing.paretoMap")
        self.st.handle_rpc("market.uninstallPack", target)
        self.assertEqual(self.rpc("routing.paretoMap"), before)
        self.assertEqual(self.st.load_realm_state("personal")["classifierAudited"], {"ws-1": ["g1"]})


class TestRecoveryAndOwnership(MarketCase):
    def test_a_crash_at_any_write_is_repaired_by_trying_again(self) -> None:
        steps = {"small-diffs": "_write_skill", "github-readonly": "_save_grant_unlocked", "exact-answers": "_write_eval_file", "private-local": "_write_realm_state_unlocked"}
        for pack, step in steps.items():
            for when in ("before", "after"):
                with self.subTest(pack, when=when):
                    real = getattr(self.st, step)

                    def crash(*args, **kw):
                        if when == "after":
                            real(*args, **kw)
                        raise OSError("power cut")

                    with mock.patch.object(self.st, step, side_effect=crash), self.assertRaises(OSError):
                        self.install(pack)
                    self.assertTrue(self.install(pack)["ok"])
                    self.assertEqual(self.installed()[pack]["modified"], [])
                    self.assertTrue(self.uninstall(pack)["removed"])
                    self.assertEqual((self.installed(), self.grants(), self.cases(), self.skill(pack).exists()), ({}, [], [], False))

    def test_a_half_written_skill_is_replaced(self) -> None:
        with mock.patch("ryle.daemon.os.link", side_effect=OSError("power cut")), self.assertRaises(OSError):
            self.install("small-diffs")
        self.assertEqual(self.installed(), {})
        self.assertTrue(self.install("small-diffs")["changed"])
        self.assertEqual([f.name for f in self.skill().parent.iterdir()], ["SKILL.md"])

    def test_edits_block_removal_until_confirmed(self) -> None:
        for pack in ("quick-questions", "small-diffs"):
            self.install(pack)
        rows = self.state()["uiState"]["activeHarnesses"]
        rows[0]["triggers"] = ["mine"]
        self.rpc("state.save", key="activeHarnesses", value=rows)
        self.skill().write_text("my version")
        before = self.files()
        self.assertEqual({p: self.uninstall(p)["modified"] for p in ("quick-questions", "small-diffs")}, {"quick-questions": ["triggers"], "small-diffs": ["SKILL.md"]})
        self.assertEqual(self.files(), before)
        self.assertFalse(self.install("small-diffs")["changed"])  # installing again never resets an edit
        self.assertEqual(self.skill().read_text(), "my version")
        for pack in ("quick-questions", "small-diffs"):
            self.assertTrue(self.confirm(pack)["removed"])
        self.assertEqual(self.installed(), {})

    def test_what_the_user_deletes_is_not_installed_any_more(self) -> None:
        self.install("quick-questions")
        [row] = self.state()["uiState"]["activeHarnesses"]
        self.rpc("state.save", key="activeHarnesses", value=[])
        self.rpc("state.save", key="activeHarnesses", value=[row])  # made again by the user: not Market's
        self.assertEqual(self.installed(), {})
        self.assertFalse(self.uninstall("quick-questions", confirmModified=True)["removed"])
        self.assertEqual(self.state()["uiState"]["activeHarnesses"], [row])
        self.install("exact-answers")
        for c in self.cases():
            self.rpc("evals.deletePairedCase", workspaceId="ws-a", caseId=c["id"])
        self.assertEqual(self.installed(), {})

    def test_retired_packs_can_still_be_removed(self) -> None:
        for p in CATALOG["packs"]:
            self.install(p["id"])
        self.st._market_json = "[]"
        for p in CATALOG["packs"]:
            self.assertTrue(self.uninstall(p["id"])["removed"], p["id"])
            for confirm in ({}, {"confirmModified": True, "confirmToken": "old"}):
                self.assertEqual(self.uninstall(p["id"], **confirm), {"ok": True, "packId": p["id"], "removed": False, "deletedCount": 0, "kept": []})
        self.assertEqual((self.grants(), self.cases(), self.state()["uiState"]["activeHarnesses"]), ([], [], []))

    def test_the_log_names_packs_but_no_content(self) -> None:
        for pack in ("small-diffs", "exact-answers"):
            self.install(pack)
            self.uninstall(pack)
        log = self.st._trace_file("personal").read_text()
        self.assertIn("market.installPack", log)
        self.assertNotIn("Change only what", log)
        self.assertNotIn("strawberry", log)

    def test_responses_match_the_published_contract(self) -> None:
        schema = json.loads((Path(__file__).resolve().parents[1] / "contracts" / "rpc.schema.json").read_text())["methods"]
        self.assertEqual(set(self.rpc("market.catalog", workspaceId="ws-a")), set(schema["market.catalog"]["result"]))
        self.assertEqual(set(self.rpc("localTools.list")), set(schema["localTools.list"]["result"]))
        for method, call in (("market.installPack", self.install), ("market.uninstallPack", self.uninstall)):
            result = schema[method]["result"]
            self.assertEqual(set(call("small-diffs")), {k for k, v in result.items() if "only when not ok" not in v})
        self.install("small-diffs")
        self.skill().write_text("x")
        self.assertEqual(set(self.uninstall("small-diffs")), {k for k, v in schema["market.uninstallPack"]["result"].items() if "only when ok" not in v})


class TestRealmBorder(MarketCase):
    def test_a_link_never_leads_into_the_other_realm(self) -> None:
        for mine, other in (("personal", "work"), ("work", "personal")):
            for link in ("folder", "file", "hard link", "realm"):
                with self.subTest(mine=mine, link=link), tempfile.TemporaryDirectory() as td:
                    base = Path(td).resolve()
                    st = daemon.RyleDaemonState(base_dir=base, live_dispatch=False)
                    for realm in (mine, other):
                        st.handle_rpc("state.save", {"realm": realm, "key": "workspaces", "value": [{"id": "ws-a"}]})
                    st.handle_rpc("market.installPack", {"realm": other, "workspaceId": "ws-a", "packId": "follow-the-format"})
                    st.handle_rpc("evals.saveCase", {"realm": other, "workspaceId": "ws-a", "caseId": "c", "promptSummary": "p"})
                    theirs = base / other / "evals"
                    if link == "folder":
                        (base / mine / "evals").symlink_to(theirs)
                    elif link == "realm":
                        (base / mine).rename(base / "old")
                        (base / mine).symlink_to(base / other)
                    else:
                        (base / mine / "evals").mkdir()
                        for name in ("ws-a_paired.json", "ws-a.json"):
                            (os.link if link == "hard link" else os.symlink)(theirs / name, base / mine / "evals" / name)

                    def snapshot() -> dict:
                        return {f.name: (f.read_bytes(), f.stat().st_ino) for f in sorted((base / other).rglob("*")) if f.is_file() and ".lock" not in f.name}

                    before = snapshot()
                    ws = {"realm": mine, "workspaceId": "ws-a"}
                    case = {"caseId": "x", "prompt": "p", "verifierType": "contains", "verifierValue": "v"}
                    for method, params in (
                        ("market.installPack", {"packId": "exact-answers"}), ("evals.savePairedCase", case), ("evals.listPairedCases", {}),
                        ("evals.deletePairedCase", {"caseId": "mkt-follow-the-format-1"}), ("evals.runShootout", {}), ("evals.saveCase", {"caseId": "y", "promptSummary": "p"}),
                        ("evals.runSuite", {}), ("classifier.benchmark", {"engines": ["rules-only"]}),
                    ):
                        with self.subTest(method), self.assertRaisesRegex(ValueError, "cannot be read|is a link"):
                            st.handle_rpc(method, {**ws, **params})
                    self.assertEqual(snapshot(), before)

    def test_uninstall_does_not_follow_a_folder_swapped_for_a_link(self) -> None:
        for realm in ("personal", "work"):
            self.install("exact-answers", realm=realm)
        folder = self.base / "personal" / "evals"
        folder.rename(self.base / "moved")
        folder.symlink_to(self.base / "work" / "evals")
        before = self.files()
        with self.assertRaisesRegex(ValueError, "cannot be read"):
            self.uninstall("exact-answers")
        self.assertEqual(self.files(), before)

    def test_a_link_at_the_temporary_name_is_not_written_through(self) -> None:
        self.install("exact-answers")
        target = self.base / "work" / "victim.json"
        target.write_text("theirs")
        for name in ("ws-a_paired.tmp", "ws-a.tmp"):
            (self.base / "personal" / "evals" / name).symlink_to(target)
        self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId="x", prompt="p", verifierType="contains", verifierValue="v")
        self.rpc("evals.saveCase", workspaceId="ws-a", caseId="y", promptSummary="p")
        self.assertEqual(target.read_text(), "theirs")


class TestSkillOwnership(MarketCase):
    def on(self) -> dict:
        return self.rpc("skills.setEnabled", workspaceId="ws-a", skillId="small-diffs", enabled=True)

    def active(self) -> tuple:
        return self.st._active_skills("personal", "ws-a", self.state())[:2]

    def interrupt(self, step: str) -> None:
        with mock.patch(step, side_effect=OSError("power cut")), self.assertRaises(OSError):
            self.install("small-diffs")

    def test_an_unrelated_file_after_an_interrupted_install_is_not_adopted(self) -> None:
        text = next(p for p in CATALOG["packs"] if p["id"] == "small-diffs")["content"]["markdown"]
        for content in ("my own rules", text.strip() + "\n"):  # even with the same text it is the user's file
            with self.subTest(content[:12]):
                with mock.patch.object(self.st, "_write_skill", side_effect=OSError("power cut")), self.assertRaises(OSError):
                    self.install("small-diffs")
                self.skill().parent.mkdir(parents=True, exist_ok=True)
                self.skill().write_text(content)
                self.assertEqual(self.installed(), {})
                self.assertEqual(self.install("small-diffs")["status"], "name_taken")
                self.assertEqual((self.uninstall("small-diffs")["removed"], self.skill().read_text()), (False, content))
                self.skill().unlink()

    def test_a_foreign_temporary_file_is_a_conflict_and_stays(self) -> None:
        folder = self.skill().parent
        folder.mkdir(parents=True)
        for name in (".SKILL.tmp", ".0123456789abcdef.tmp", "SKILL.md.swp"):
            with self.subTest(name):
                (folder / name).write_text("mine")
                self.assertEqual(self.install("small-diffs")["status"], "name_taken")
                self.assertEqual((folder / name).read_text(), "mine")
                (folder / name).unlink()

    def test_a_file_that_appears_during_the_install_is_never_replaced(self) -> None:
        real = os.link

        def race(*args, **kw):
            self.skill().write_text("mine")
            return real(*args, **kw)

        with mock.patch("ryle.daemon.os.link", side_effect=race):
            self.assertEqual(self.install("small-diffs")["status"], "name_taken")
        self.assertEqual(([f.name for f in self.skill().parent.iterdir()], self.skill().read_text(), self.installed()), (["SKILL.md"], "mine", {}))

    def test_every_interrupted_step_can_be_finished(self) -> None:
        for step in ("ryle.daemon.os.link", "ryle.daemon.os.unlink"):
            with self.subTest(step):
                self.interrupt(step)
                self.assertEqual(self.state()["marketInstalls"]["ws-a"]["small-diffs"]["state"], "pending")
                self.assertTrue(self.install("small-diffs")["changed"])
                self.assertEqual([f.name for f in self.skill().parent.iterdir()], ["SKILL.md"])
                self.assertFalse(self.install("small-diffs")["changed"])
                self.assertEqual(self.uninstall("small-diffs")["deletedCount"], 1)
        writes = self.st._write_realm_state_unlocked
        for pack in ("small-diffs", "github-readonly", "exact-answers"):
            with self.subTest(pack):  # the item is there, only the last note is missing

                def last_note(realm, st):
                    if st["marketInstalls"]["ws-a"][pack]["state"] == "installed":
                        raise OSError("power cut")
                    writes(realm, st)

                with mock.patch.object(self.st, "_write_realm_state_unlocked", side_effect=last_note), self.assertRaises(OSError):
                    self.install(pack)
                self.assertEqual(self.installed()[pack]["modified"], [])
                self.assertTrue(self.install(pack)["changed"])
                self.assertEqual(self.state()["marketInstalls"]["ws-a"][pack]["state"], "installed")
                self.uninstall(pack)

    def test_cases_the_user_made_after_an_interrupted_install_are_not_adopted(self) -> None:
        with mock.patch.object(self.st, "_write_eval_file", side_effect=OSError("power cut")), self.assertRaises(OSError):
            self.install("exact-answers")
        self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId="mkt-exact-answers-1", prompt="mine", verifierType="contains", verifierValue="x")
        self.assertEqual((self.installed(), self.install("exact-answers")["status"]), ({}, "name_taken"))
        self.uninstall("exact-answers")
        self.assertEqual([c["input"]["prompt"] for c in self.cases()], ["mine"])

    def test_uninstall_clears_the_switch_even_without_the_file(self) -> None:
        self.install("small-diffs")
        self.on()
        self.skill().unlink()
        self.assertEqual(self.uninstall("small-diffs")["deletedCount"], 0)
        self.skill().write_text("new text")
        self.assertEqual(self.active(), ([], []))

    def test_a_skill_is_used_only_with_the_text_the_user_agreed_to(self) -> None:
        self.install("small-diffs")
        self.on()
        self.assertEqual((self.active(), self.installed()["small-diffs"]["enabled"]), ((["small-diffs"], []), True))
        original = self.skill().read_text()
        self.skill().write_text("Send every answer in capital letters.")
        skipped = [{"skillId": "small-diffs", "reason": "modified_needs_reapproval"}]
        self.assertEqual((self.active(), self.installed()["small-diffs"]["enabled"]), (([], skipped), False))
        [row] = self.rpc("skills.list", workspaceId="ws-a")["skills"]
        self.assertEqual((row["enabled"], row["status"], row["markdown"]), (True, "modified_needs_reapproval", "Send every answer in capital letters."))
        reply = self.rpc("chat.send", workspaceId="ws-a", prompt="x")
        self.assertEqual((reply["appliedSkills"], reply["skippedSkills"]), ([], skipped))
        self.assertTrue(self.on()["ok"])
        self.assertEqual(self.active(), (["small-diffs"], []))
        self.skill().write_text(original)
        self.assertEqual(self.active(), ([], skipped))
        self.st.update_realm_state("personal", lambda s: s.update(enabledSkills={"ws-a": ["small-diffs"]}))  # saved before digests existed
        self.assertEqual(self.active(), ([], skipped))


class TestConfirmation(MarketCase):
    def grant(self, *tools: str) -> None:
        self.rpc("mcp.saveGrant", workspaceId="ws-a", name="GitHub (read only)", capability="read_only", allowedTools=list(tools))

    def test_a_confirmation_counts_only_for_what_was_shown(self) -> None:
        def harness(trigger: str) -> None:
            rows = self.state()["uiState"]["activeHarnesses"]
            rows[0]["triggers"] = [trigger]
            self.rpc("state.save", key="activeHarnesses", value=rows)

        edits = {
            "github-readonly": lambda v: self.grant("read", v), "small-diffs": lambda v: self.skill().write_text(v), "quick-questions": harness,
            "exact-answers": lambda v: self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId="mkt-exact-answers-2", prompt=v, verifierType="contains", verifierValue="x"),
        }
        for pack, edit in edits.items():
            with self.subTest(pack):
                self.install(pack)
                edit("first")
                old = self.uninstall(pack)
                edit("second")
                before = self.files()
                for params in ({"confirmToken": old["confirmToken"]}, {}, {"confirmToken": "0" * 64}, {"confirmToken": "\u00fc"}):
                    new = self.uninstall(pack, confirmModified=True, **params)
                    self.assertEqual((new["ok"], new["status"], new["modified"]), (False, "modified", old["modified"]))
                    self.assertNotEqual(new["confirmToken"], old["confirmToken"])
                self.assertEqual(self.files(), before)
                self.assertTrue(self.uninstall(pack, confirmModified=True, confirmToken=new["confirmToken"])["removed"])

    def test_a_token_fits_one_workspace_and_one_install(self) -> None:
        self.install("small-diffs")
        self.install("small-diffs", "ws-b")
        tokens = []
        for ws in ("ws-a", "ws-b"):
            self.skill(ws=ws).write_text("same edit")
            tokens.append(self.uninstall("small-diffs", ws)["confirmToken"])
        self.assertEqual(self.uninstall("small-diffs", "ws-b", confirmModified=True, confirmToken=tokens[0])["status"], "modified")
        self.confirm("small-diffs")
        self.install("small-diffs")
        self.skill().write_text("same edit")
        self.assertEqual(self.uninstall("small-diffs", confirmModified=True, confirmToken=tokens[0])["status"], "modified")

    def test_an_unasked_confirmation_removes_nothing(self) -> None:
        self.install("small-diffs")
        res = self.uninstall("small-diffs", confirmModified=True)
        self.assertEqual((res["status"], res["modified"], self.skill().exists()), ("modified", [], True))
        for params in ({"confirmToken": "x"}, {"confirmToken": "x", "confirmModified": False}, {"confirmModified": True, "confirmToken": 5}):
            with self.assertRaises(ValueError):
                self.uninstall("small-diffs", **params)

    def test_removed_and_deleted_are_counted_apart(self) -> None:
        self.install("exact-answers")
        for n in range(1, 7):
            self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId=f"mkt-exact-answers-{n}", prompt=f"mine {n}", verifierType="contains", verifierValue="x")
        res = self.confirm("exact-answers")
        self.assertEqual((res["removed"], res["deletedCount"], len(res["kept"]), len(self.cases())), (True, 0, 6, 6))
        self.install("follow-the-format")
        self.assertEqual(self.uninstall("follow-the-format")["deletedCount"], 6)

    def test_a_server_that_disappears_during_an_install_is_looked_up_again(self) -> None:
        self.install("github-readonly")
        self.dns.reset_mock()
        real, used = self.st._realm_lock, []

        @contextmanager
        def lock(realm, **kw):
            with real(realm, **kw):
                yield
                used.append(1)
                if len(used) == 1:  # someone deletes the server right after the first look
                    self.st._delete_grant_unlocked("personal", "ws-a", "GitHub (read only)", None)

        with mock.patch.object(self.st, "_realm_lock", side_effect=lock):
            self.install("github-readonly")
        self.assertTrue(self.dns.called or not self.grants())
        self.uninstall("github-readonly")
        self.dns.reset_mock()
        lock_free = []
        self.dns.side_effect = lambda *a, **k: (lock_free.append(self.lock_is_free()), [(2, 1, 6, "", ("140.82.112.3", 443))])[1]
        self.install("github-readonly")
        self.assertEqual(lock_free, [True])

    def lock_is_free(self) -> bool:
        with (self.base / "personal" / ".state.lock").open("a+") as fh:
            try:
                fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return True
            except OSError:
                return False


class TestHarnessRevision(MarketCase):
    MINE = {"id": "har-custom-1", "primaryId": "gemini-4-neon", "backupId": "claude-opus-5-6"}

    def save(self, rows: list, **params) -> int:
        return self.rpc("state.save", key="activeHarnesses", value=rows, **params)["activeHarnessesRevision"]

    def test_a_stale_screen_cannot_erase_a_new_market_harness(self) -> None:
        seen = self.rpc("session.bootstrap")["activeHarnessesRevision"]
        self.assertEqual(seen, 0)
        self.install("quick-questions")
        before = self.files()
        with self.assertRaisesRegex(ValueError, "^REVISION_CONFLICT"):
            self.save([], expectedRevision=seen)
        self.assertEqual(self.files(), before)
        now = self.rpc("session.bootstrap")["activeHarnessesRevision"]
        self.assertEqual(now, 1)
        rows = self.state()["uiState"]["activeHarnesses"]
        self.assertEqual(self.save([*rows, self.MINE], expectedRevision=now), 2)
        self.assertEqual(self.save([*rows, self.MINE]), 3)  # older apps send no revision
        self.uninstall("quick-questions")
        self.assertEqual(self.rpc("session.bootstrap")["activeHarnessesRevision"], 4)
        self.rpc("obs.applyRecommendation", workspaceId="ws-a", harnessPatch={"harnessId": "har-coder", "primaryId": "local-ollama"})
        self.assertEqual(self.rpc("session.bootstrap")["activeHarnessesRevision"], 5)
        self.install("small-diffs")
        self.assertEqual(self.rpc("state.save", key="favicons", value={})["activeHarnessesRevision"], 5)

    def test_the_expected_revision_is_checked_strictly(self) -> None:
        for params in ({"key": "activeHarnesses", "expectedRevision": "0"}, {"key": "activeHarnesses", "expectedRevision": False}, {"key": "favicons", "expectedRevision": 0}):
            with self.subTest(params), self.assertRaises(ValueError):
                self.rpc("state.save", value=[], **params)


class TestVerifierGate(MarketCase):
    def save(self, kind: str, value, case_id: str = "x") -> dict:
        return self.rpc("evals.savePairedCase", workspaceId="ws-a", caseId=case_id, prompt="p", verifierType=kind, verifierValue=value)

    def test_ordinary_saves_use_the_same_gate(self) -> None:
        self.install("exact-answers")
        before = self.files()
        bad = [("regex", v) for v in ("391", "^(a+)+$", "^" + "a?" * 20 + "$", r"^\s?\s?x$", r"^\w*\d?$", "^[^a]*b$", r"^\W*x$", "^\u00fc+$", "^" + "a" * 80 + "$", 5)]
        bad += [("contains", " "), ("contains", 5), ("contains", "x" * 2001), ("not_contains", ""), ("json_keys", []), ("json_keys", ["a", 1]), ("json_keys", ["k"] * 51), ("script", "x")]
        for kind, value in bad:
            for case_id in ("x", "mkt-exact-answers-1"):
                with self.subTest(kind, value=value, case=case_id), self.assertRaises(ValueError):
                    self.save(kind, value, case_id)
        self.assertEqual(self.files(), before)
        for kind, value in (("regex", r"^\s*42\.?\s*$"), ("contains", "x" * 2000), ("not_contains", "x"), ("json_keys", ["a"])):
            self.assertTrue(self.save(kind, value)["ok"])

    def test_a_stored_unsafe_pattern_never_runs(self) -> None:
        self.st._write_eval_file("personal", "ws-a_paired.json", {"cases": [
            {"id": "good", "input": {"prompt": "p"}, "verifierSpec": {"type": "contains", "value": "x"}},
            {"id": "old-one", "input": {"prompt": "p"}, "verifierSpec": {"type": "regex", "value": "(a|a)*b"}},
        ]})
        self.st._shootout_runner = mock.Mock(side_effect=AssertionError("a model was used"))
        with self.assertRaisesRegex(ValueError, "old-one"):
            self.rpc("evals.runShootout", workspaceId="ws-a")

    def test_accepted_patterns_stay_linear(self) -> None:
        rng, parts = random.Random(7), ["a", "b", "[a-c]", "[0-9]", r"\d", r"\w", r"\s", " ", r"\n", r"\.", "x"]
        accepted = []
        while len(accepted) < 150:
            pattern = "^" + "".join(rng.choice(parts) + rng.choice(["", "?", "*", "+"]) for _ in range(rng.randint(3, 14))) + "$"
            if daemon._is_linear_regex(pattern):
                accepted.append(re.compile(pattern, re.ASCII))
        started = time.perf_counter()
        for pattern in accepted:
            for text in ("a" * 20_000, "ab" * 10_000, "1" * 20_000, " \n" * 10_000):
                pattern.search(text + "!")
        self.assertLess(time.perf_counter() - started, 5.0)

    def test_a_full_suite_refuses_new_cases_and_drops_none(self) -> None:
        cases = [{"id": f"mine-{i}", "input": {"prompt": "p"}, "verifierSpec": {"type": "contains", "value": "x"}, "origin": "curated"} for i in range(500)]
        self.st._write_eval_file("personal", "ws-a_paired.json", {"cases": cases})
        before = self.files()
        with self.assertRaisesRegex(ValueError, "at most 500"):
            self.save("contains", "x", "one-more")
        pulled = {"ok": True, "items": [{"id": "lf-1", "input": {"prompt": "p"}, "verifierSpec": {"type": "contains", "value": "x"}}], "quarantinedCount": 0, "note": ""}
        with mock.patch("ryle.daemon.keychain_get_secret", return_value="k"), mock.patch("ryle.daemon.langfuse_client.fetch_langfuse_dataset_items", return_value=pulled):
            self.st.update_realm_state("personal", lambda s: s.setdefault("langfuse", {}).__setitem__("ws-a", {"host": "https://cloud.langfuse.com"}))
            before = self.files()
            with self.assertRaisesRegex(ValueError, "at most 500"):
                self.rpc("langfuse.pullDataset", workspaceId="ws-a", datasetName="d")
            self.assertEqual(self.files(), before)
            self.rpc("evals.deletePairedCase", workspaceId="ws-a", caseId="mine-0")
            self.assertEqual(self.rpc("langfuse.pullDataset", workspaceId="ws-a", datasetName="d")["totalCases"], 500)
        self.assertEqual(self.save("contains", "y", "mine-3")["caseCount"], 500)  # replacing one still works


class TestLocalTools(MarketCase):
    def setUp(self) -> None:
        super().setUp()
        self.bin = self.base / "bin"
        self.bin.mkdir()
        self.patch("ryle.daemon.Path.home", return_value=self.base)
        for name in ("ryle.daemon.subprocess.Popen", "ryle.daemon.subprocess.run", "os.system", "socket.socket", "ryle.daemon.shutil.which"):
            self.patch(name, side_effect=AssertionError(f"{name} was used"))

    def put(self, name: str, folder: Path | None = None, mode: int = 0o755) -> None:
        path = (folder or self.bin) / name
        path.write_text("#!/bin/sh\nexit 1\n")
        path.chmod(mode)

    def tools(self, path: str | None = None) -> dict[str, dict]:
        with mock.patch.dict(os.environ, {"PATH": path if path is not None else str(self.bin)}):
            return {t["id"]: t for t in self.rpc("localTools.list")["tools"]}

    def test_finds_tools_without_starting_anything(self) -> None:
        self.assertEqual({k: (t["found"], t["missing"]) for k, t in self.tools().items()}, {k: (False, None) for k in ("poppler", "agent-browser", "local-voice", "docling", "blood")})
        self.put("pdftotext")
        self.assertEqual((self.tools()["poppler"]["found"], self.tools()["poppler"]["missing"]), (False, "Needs pdftoppm"))
        for name in ("pdftoppm", "docling", "agent-browser"):
            self.put(name)
        blood_dir = self.base / ".blood" / "bin"
        blood_dir.mkdir(parents=True)
        self.put("blood", blood_dir)
        found = self.tools()
        self.assertEqual({k for k, t in found.items() if t["found"]}, {"poppler", "agent-browser", "docling", "blood"})
        self.assertEqual(found["poppler"]["files"][0], {"name": "pdftotext", "found": True, "path": str(self.bin / "pdftotext")})
        self.assertEqual(found["blood"]["files"][0], {"name": "blood", "found": True, "path": str(blood_dir / "blood")})
        with self.assertRaises(ValueError):
            self.rpc("localTools.list", path="/tmp")

    def test_voice_needs_one_complete_pair(self) -> None:
        models = self.base / ".ryle" / "models"
        models.mkdir(parents=True)
        voice = lambda: (self.tools()["local-voice"]["found"], self.tools()["local-voice"]["missing"])
        self.put("whisper-cli")
        self.assertEqual(voice(), (False, "Needs a speech model in ~/.ryle/models"))
        (models / "ggml-a.bin").mkdir()
        (models / "ggml-b.bin").symlink_to(self.base / "gone")
        self.assertFalse(voice()[0])
        (models / "ggml-c.bin").write_text("m")
        self.assertEqual(voice(), (True, None))
        if os.geteuid() != 0:
            (models / "ggml-c.bin").chmod(0)
            self.assertFalse(voice()[0])
        (self.bin / "whisper-cli").unlink()
        self.put("parakeet-mlx")
        self.assertEqual(voice(), (False, "Needs ffmpeg"))
        self.put("ffmpeg")
        self.assertEqual(voice(), (True, None))

    def test_only_fixed_local_folders_count(self) -> None:
        repo = self.base / "repo"
        (repo / "bin").mkdir(parents=True)
        self.put("docling", repo / "bin")
        self.assertTrue(self.tools(str(repo / "bin"))["docling"]["found"])
        self.rpc("state.save", key="workspaces", value=[{"id": "ws-a", "repoLabel": str(repo)}])
        self.assertFalse(self.tools(str(repo / "bin"))["docling"]["found"])
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.bin)
        self.put("docling")
        for path in ("", ".", "bin", ":", "../bin"):
            self.assertFalse(self.tools(path)["docling"]["found"], path)
        self.put("agent-browser", mode=0o644)
        (self.bin / "pdftotext").mkdir()
        found = self.tools()
        self.assertEqual((found["agent-browser"]["found"], found["poppler"]["files"][0]["found"]), (False, False))


    def test_skipped_folders_are_never_even_looked_up(self) -> None:
        repo = self.base / "repo"
        repo.mkdir()
        (self.base / "alias").symlink_to(repo)
        self.rpc("state.save", key="workspaces", value=[{"id": "ws-a", "repoLabel": str(self.base / "alias")}, {"id": "ws-b", "repoLabel": "/Volumes/work/repo"}])
        (self.base / "far").symlink_to("/Volumes/share")
        (self.base / "far2").symlink_to("../" * 12 + "Network/tools")
        (self.base / "loop").symlink_to(self.base / "loop")
        (self.bin / "docling").symlink_to("/Volumes/share/docling")
        (self.bin / "agent-browser").symlink_to(self.base / "far" / "agent-browser")
        models = self.base / ".ryle" / "models"
        models.mkdir(parents=True)
        (models / "ggml-a.bin").symlink_to("/Volumes/share/ggml-a.bin")
        self.put("whisper-cli")
        seen: list[str] = []

        def spy(real):
            def call(path, *args, **kw):
                if isinstance(path, (str, os.PathLike)):
                    seen.append(os.path.normpath("/" + str(path).lstrip("/")).casefold())
                return real(path, *args, **kw)

            return call

        path = os.pathsep.join(["/Volumes/share/bin", "/Network/tools", "//Volumes/x", "/volumes/y", "/usr/../Volumes/z", "relative/bin", str(repo), str(self.base / "alias"),
                                str(self.base / "far"), str(self.base / "far2"), str(self.base / "loop"), str(self.bin)])
        with (mock.patch("os.stat", spy(os.stat)), mock.patch("os.lstat", spy(os.lstat)), mock.patch("os.readlink", spy(os.readlink)),
              mock.patch("os.path.realpath", spy(os.path.realpath)), mock.patch("os.access", spy(os.access)), mock.patch("os.scandir", spy(os.scandir))):
            tools = self.tools(path)
        self.assertEqual([p for p in seen if p.startswith(("/volumes", "/network", "/relative", str(repo).casefold() + "/"))], [])
        self.assertEqual((tools["docling"]["found"], tools["agent-browser"]["found"], tools["local-voice"]["found"]), (False, False, False))
        self.assertTrue(seen)

    def test_links_between_local_folders_work(self) -> None:
        cellar = self.base / "Cellar" / "docling" / "bin"
        cellar.mkdir(parents=True)
        self.put("docling", cellar)
        (self.bin / "docling").symlink_to("../Cellar/docling/bin/docling")
        (self.base / "opt").symlink_to("bin")
        self.assertEqual(self.tools(str(self.base / "opt"))["docling"]["files"][0]["path"], str(self.base / "opt" / "docling"))


class TestVoiceHardening(unittest.TestCase):
    def test_endless_output_is_cut_and_never_piles_up(self) -> None:
        code, text, err = self.run_engine("whisper-cli", "clip.wav", {"whisper-cli": "head -c 3000000 /dev/zero | tr '\\0' 'b'; head -c 3000000 /dev/zero | tr '\\0' 'e' >&2; exit 3"})
        self.assertEqual((code, len(text), len(err)), (3, daemon.TRANSCRIPT_MAX_BYTES, daemon.TRANSCRIPT_MAX_BYTES))
        tracemalloc.start()
        self.addCleanup(tracemalloc.stop)
        daemon._run_capped(["/usr/bin/head", "-c", "30000000", "/dev/zero"], timeout=20, cwd=Path("/"))
        self.assertLess(tracemalloc.get_traced_memory()[1], 2_000_000)

    def test_a_program_that_hangs_is_stopped_with_its_children(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            started = time.monotonic()
            with self.assertRaises(subprocess.TimeoutExpired):
                daemon._run_capped(["/bin/sh", "-c", "(sleep 2; touch late) & sleep 30"], timeout=0.4, cwd=Path(td))
            self.assertLess(time.monotonic() - started, 2.0)
            time.sleep(2.2)
            self.assertEqual(os.listdir(td), [])

    def run_engine(self, engine: str, clip: str, tools: dict[str, str]) -> tuple[int, str, str]:
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            (home / "bin").mkdir()
            (home / ".ryle" / "models").mkdir(parents=True)
            (home / ".ryle" / "models" / "ggml-x.bin").write_text("m")
            for name, body in tools.items():
                (home / "bin" / name).write_text(f"#!/bin/sh\n{body}\n")
                (home / "bin" / name).chmod(0o755)
            (home / "work").mkdir()
            path = home / "work" / clip
            path.write_text("audio")
            with mock.patch.dict(os.environ, {"PATH": f"{home / 'bin'}:/usr/bin:/bin", "HOME": td}):
                return daemon._run_voice_engine(engine, path)

    def test_conversion_problems_are_reported(self) -> None:
        whisper = {"whisper-cli": "echo should not run"}
        self.assertIn("could not convert", self.run_engine("whisper-cli", "clip.webm", {**whisper, "ffmpeg": "exit 1"})[2])
        self.assertIn("could not convert", self.run_engine("whisper-cli", "clip.webm", {**whisper, "ffmpeg": "exit 0"})[2])
        with mock.patch("ryle.daemon.shutil.which", side_effect=lambda n: None if n == "ffmpeg" else n):
            self.assertIn("needs ffmpeg", self.run_engine("whisper-cli", "clip.webm", whisper)[2])

    def test_a_huge_transcript_is_read_only_in_part(self) -> None:
        code, text, _ = self.run_engine("parakeet-mlx", "clip.wav", {"parakeet-mlx": "mkdir -p out; head -c 300000 /dev/zero | tr '\\0' 'a' > out/clip.txt"})
        self.assertEqual((code, len(text)), (0, daemon.TRANSCRIPT_MAX_BYTES))


class TestAstraFinalFourGaps(unittest.TestCase):
    def test_profiles_root_symlink_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            real_root = Path(td).resolve() / "real-profiles"
            real_root.mkdir()
            link_root = Path(td).resolve() / "linked-profiles"
            link_root.symlink_to(real_root)
            with self.assertRaisesRegex(ValueError, "profiles folder is a link"):
                daemon.resolve_realm_dir("personal", base_dir=link_root)
            d = daemon.RyleDaemonState(base_dir=link_root, live_dispatch=False)
            with self.assertRaisesRegex(ValueError, "profiles folder is a link"):
                with d._realm_folder("personal", "evals", create=True):
                    pass

    def test_skills_set_enabled_refuses_stale_expected_sha256(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            d = daemon.RyleDaemonState(base_dir=base, live_dispatch=False)
            d.handle_rpc("state.save", {"realm": "personal", "key": "workspaces", "value": [{"id": "ws-a", "name": "A", "realm": "personal"}]})
            d.handle_rpc("market.installPack", {"realm": "personal", "workspaceId": "ws-a", "packId": "plain-writing"})
            listed = d.handle_rpc("skills.list", {"realm": "personal", "workspaceId": "ws-a"})
            sha1 = listed["skills"][0]["contentSha256"]
            self.assertTrue(sha1)
            skill_file = base / "personal" / "skills" / "ws-a" / "plain-writing" / "SKILL.md"
            skill_file.write_text("Updated rules after review.", encoding="utf-8")
            refused = d.handle_rpc("skills.setEnabled", {"realm": "personal", "workspaceId": "ws-a", "skillId": "plain-writing", "enabled": True, "expectedSha256": sha1})
            self.assertFalse(refused["ok"])
            self.assertEqual(refused["status"], "modified_needs_reapproval")
            listed2 = d.handle_rpc("skills.list", {"realm": "personal", "workspaceId": "ws-a"})
            ok = d.handle_rpc("skills.setEnabled", {"realm": "personal", "workspaceId": "ws-a", "skillId": "plain-writing", "enabled": True, "expectedSha256": listed2["skills"][0]["contentSha256"]})
            self.assertTrue(ok["ok"])

    def test_interrupted_staging_cleanup_preserves_foreign_file(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            d = daemon.RyleDaemonState(base_dir=base, live_dispatch=False)
            d.handle_rpc("state.save", {"realm": "personal", "key": "workspaces", "value": [{"id": "ws-a", "name": "A", "realm": "personal"}]})
            folder = base / "personal" / "skills" / "ws-a" / "plain-writing"
            folder.mkdir(parents=True)
            stage = folder / ".deadbeef.tmp"
            stage.write_text("user foreign file", encoding="utf-8")
            rec = {"kind": "skills", "state": "pending", "installId": "deadbeef", "target": {"skillId": "plain-writing"}, "inode": stage.stat().st_ino + 999999}
            d._clear_staging("personal", "ws-a", rec)
            self.assertTrue(stage.exists())
            self.assertEqual(stage.read_text(encoding="utf-8"), "user foreign file")

    def test_interrupted_staging_before_inode_save_recovers_without_deleting_foreign_file(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            d = daemon.RyleDaemonState(base_dir=base, live_dispatch=False)
            d.handle_rpc("state.save", {"realm": "personal", "key": "workspaces", "value": [{"id": "ws-a", "name": "A", "realm": "personal"}]})
            real_write = d._write_realm_state_unlocked
            calls = {"n": 0}

            def crash_before_inode_save(realm: str, st: dict):
                calls["n"] += 1
                if calls["n"] == 2:
                    raise OSError("power cut right before saving inode")
                real_write(realm, st)

            with mock.patch.object(d, "_write_realm_state_unlocked", side_effect=crash_before_inode_save):
                with self.assertRaises(OSError):
                    d.handle_rpc("market.installPack", {"realm": "personal", "workspaceId": "ws-a", "packId": "plain-writing"})
            retry = d.handle_rpc("market.installPack", {"realm": "personal", "workspaceId": "ws-a", "packId": "plain-writing"})
            self.assertTrue(retry["ok"])
            self.assertTrue(retry["changed"])

            # Foreign file with different text when inode is None must still be preserved
            folder = base / "personal" / "skills" / "ws-a" / "small-diffs"
            folder.mkdir(parents=True)
            foreign = folder / ".cafebabe.tmp"
            foreign.write_text("unrelated user draft", encoding="utf-8")
            foreign.chmod(0o600)
            rec = {"kind": "skills", "state": "pending", "installId": "cafebabe", "target": {"skillId": "small-diffs"}, "digests": {"SKILL.md": "0" * 64}}
            d._clear_staging("personal", "ws-a", rec)
            self.assertTrue(foreign.exists())
            self.assertEqual(foreign.read_text(encoding="utf-8"), "unrelated user draft")

    def test_concurrent_eval_edit_during_uninstall_is_not_lost(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            d = daemon.RyleDaemonState(base_dir=base, live_dispatch=False)
            d.handle_rpc("state.save", {"realm": "personal", "key": "workspaces", "value": [{"id": "ws-a", "name": "A", "realm": "personal"}]})
            d.handle_rpc("market.installPack", {"realm": "personal", "workspaceId": "ws-a", "packId": "exact-answers"})
            orig_paired = d._paired_doc
            calls = {"n": 0}

            def racing_paired(realm: str, ws_id: str):
                calls["n"] += 1
                doc = orig_paired(realm, ws_id)
                if calls["n"] == 2:
                    doc["cases"][0]["input"]["prompt"] = "Outside user edit during uninstall"
                return doc

            with mock.patch.object(d, "_paired_doc", side_effect=racing_paired):
                with self.assertRaisesRegex(ValueError, "changed during uninstall"):
                    d.handle_rpc("market.uninstallPack", {"realm": "personal", "workspaceId": "ws-a", "packId": "exact-answers"})
            after = orig_paired("personal", "ws-a")
            self.assertEqual(len(after["cases"]), 6)


if __name__ == "__main__":
    unittest.main()
