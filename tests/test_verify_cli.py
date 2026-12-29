from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ryle import cli


class VerifyCliTests(unittest.TestCase):
    def test_verify_invokes_up_to_date_blood_binary(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td)
            pkg = repo / "tools" / "ryle-verify-blood"
            (pkg / "bin").mkdir(parents=True)
            src = pkg / "main.blood"
            bin_p = pkg / "bin" / "ryle-verify"
            src.write_text("namespace ryle_verify\n", encoding="utf-8")
            bin_p.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            os.utime(src, (1000, 1000))
            os.utime(bin_p, (2000, 2000))
            ev = repo / "ev"

            seen: list[list[str]] = []

            def fake_run(cmd, cwd=None):
                seen.append(list(cmd))
                return mock.Mock(returncode=0)

            with mock.patch.object(cli.subprocess, "run", side_effect=fake_run):
                rc = cli.main(["verify", "profile", "--repo", str(repo), "--evidence", str(ev)])

            self.assertEqual(rc, 0)
            self.assertEqual(seen, [[str(bin_p), "profile", "--repo", str(repo), "--evidence", str(ev)]])

    def test_verify_fails_closed_when_blood_missing_and_binary_absent(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td)
            pkg = repo / "tools" / "ryle-verify-blood"
            pkg.mkdir(parents=True)
            (pkg / "main.blood").write_text("namespace ryle_verify\n", encoding="utf-8")

            with mock.patch.object(cli, "_find_blood_bin", return_value=None):
                rc = cli.main(["verify", "doctor", "--repo", str(repo)])

            self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()
