"""Tests for pure-Python argv-only `./ryle verify` (read-only doctor, symlink containment, quoting, skipped bundle)."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ryle import cli, verify


class TestVerifyCli(unittest.TestCase):
    def test_doctor_is_read_only_and_rejects_symlinks_and_missing_dist(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td) / "repo"
            outside = Path(td) / "outside.txt"
            outside.write_text("secret", encoding="utf-8")
            repo.mkdir()
            for rel in verify.REQUIRED_FILES:
                p = repo / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("ok\n", encoding="utf-8")
            (repo / "apps/desktop/node_modules").mkdir(parents=True, exist_ok=True)
            (repo / "apps/desktop/dist").mkdir(parents=True, exist_ok=True)
            (repo / "apps/desktop/dist/index.html").write_text("<html></html>", encoding="utf-8")

            before_files = sorted(str(p.relative_to(repo)) for p in repo.rglob("*"))
            with (
                mock.patch("ryle.verify.shutil.which", return_value="/usr/bin/tool"),
                mock.patch("ryle.verify._port_free", return_value=True),
            ):
                rc, rep = verify.run_doctor(repo)
            after_files = sorted(str(p.relative_to(repo)) for p in repo.rglob("*"))
            self.assertEqual(rc, 0)
            self.assertEqual(before_files, after_files)
            bundle_check = next(c for c in rep["levels"] if c["id"] == "macos_bundle_presence")
            self.assertEqual(bundle_check["status"], "skipped")

            # Replace a required file with a symlink pointing outside the repo -> must fail!
            target = repo / "AGENTS.md"
            target.unlink()
            target.symlink_to(outside)
            with (
                mock.patch("ryle.verify.shutil.which", return_value="/usr/bin/tool"),
                mock.patch("ryle.verify._port_free", return_value=True),
            ):
                rc_sym, rep_sym = verify.run_doctor(repo)
            self.assertEqual(rc_sym, 1)
            self.assertEqual(rep_sym["levels"][0]["status"], "fail")
            self.assertIn("symlink rejected", rep_sym["levels"][0]["summary"])

            # Missing dist/index.html -> doctor must fail!
            target.unlink()
            target.write_text("ok\n", encoding="utf-8")
            (repo / "apps/desktop/dist/index.html").unlink()
            with (
                mock.patch("ryle.verify.shutil.which", return_value="/usr/bin/tool"),
                mock.patch("ryle.verify._port_free", return_value=True),
            ):
                rc_dist, rep_dist = verify.run_doctor(repo)
            self.assertEqual(rc_dist, 1)
            fe = next(c for c in rep_dist["levels"] if c["id"] == "desktop_artifacts")
            self.assertEqual(fe["status"], "fail")

    def test_run_all_handles_adversarial_evidence_path_clears_stale_proof_and_marks_absent_bundle_skipped(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td) / "repo"
            (repo / "src/ryle").mkdir(parents=True)
            (repo / "src/ryle/ok.py").write_text("x = 1\n", encoding="utf-8")
            # Adversarial path with single quote + shell metacharacters (must NEVER execute shell syntax!)
            pwn_marker = repo / "pwned"
            ev = Path(td) / "ev'$(touch pwned)'dir"
            ev.mkdir()
            stale_rpc = ev / "rpc-proof.json"
            stale_rpc.write_text('{"ok": true, "passed": 99}', encoding="utf-8")

            seen_argvs: list[list[str]] = []

            def fake_run_argv(argv, *, cwd, timeout_s, log_path=None):
                seen_argvs.append(list(argv))
                if log_path is not None:
                    log_path.write_text("full log line\n", encoding="utf-8")
                return 0, 12, "ok"

            with mock.patch("ryle.verify._run_argv", side_effect=fake_run_argv):
                rc, rep = verify.run_all(repo, evidence=ev)

            self.assertEqual(rc, 0)
            self.assertFalse(pwn_marker.exists(), "Shell injection executed via evidence path!")
            self.assertFalse(stale_rpc.exists(), "Stale rpc-proof.json was not cleared before run!")
            self.assertIn("commit", rep)
            self.assertIn("ranAt", rep)
            self.assertEqual(rep["skipped"], 1)
            l6b = next(lv for lv in rep["levels"] if lv["id"] == "L6b_bundle_signature")
            self.assertEqual(l6b["status"], "skipped")
            # Evidence directory path passed directly as one argv element
            l4_argv = next(a for a in seen_argvs if "--mode" in a and "rpc" in a)
            self.assertIn(str(ev.resolve()), l4_argv)

    def test_validate_evidence_dir_rejects_symlink(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            real_dir = Path(td) / "real"
            real_dir.mkdir()
            link_dir = Path(td) / "link"
            link_dir.symlink_to(real_dir)
            with self.assertRaisesRegex(ValueError, "symlink"):
                verify._validate_evidence_dir(link_dir)

    def test_cli_verify_dispatches_doctor_json(self) -> None:
        with mock.patch("ryle.verify.run_doctor", return_value=(0, {"mode": "doctor", "overall": "pass", "passed": 4, "failed": 0, "skipped": 1, "levels": []})) as fn:
            rc = cli.main(["verify", "doctor", "--json"])
        self.assertEqual(rc, 0)
        fn.assert_called_once()


if __name__ == "__main__":
    unittest.main()
