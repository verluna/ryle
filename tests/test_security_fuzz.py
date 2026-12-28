"""Regression checks for documented policy boundaries using temporary fixtures."""
import tempfile
import unittest
from pathlib import Path

from ryle import daemon, hygiene, refine


class PolicyTests(unittest.TestCase):
    def test_workspace_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "workspace"
            root.mkdir()
            (root / "note.txt").write_text("visible")
            for name in (".env.prod", "id_ed25519"):
                (root / name).write_text("fixture")
            outside = Path(tmp) / "other"
            outside.mkdir()
            (outside / "note.txt").write_text("outside")
            (root / "other").symlink_to(outside, target_is_directory=True)
            listed = daemon.list_workspace_files(str(root))
            self.assertEqual([row["path"] for row in listed], ["note.txt"])
            self.assertEqual(daemon.read_workspace_file(str(root), "note.txt")["lines"], ["visible"])
            for name in (".env.prod", "id_ed25519", "../other/note.txt", "other/note.txt"):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    daemon.read_workspace_file(str(root), name)

    def test_format_controls(self):
        for text, code, status in (
            ("sample" + "\U000e0061" * 4, "UNICODE_TAG_SMUGGLING", "quarantine"),
            ("sample\u202e", "BIDI_OVERRIDE_CONTROL", "quarantine"),
            ("sam\u200bple", "ZERO_WIDTH_BURST", "medium"),
        ):
            with self.subTest(code=code):
                report = hygiene.scan_text(text)
                self.assertEqual(report["status"], status)
                self.assertIn(code, [finding["code"] for finding in report["findings"]])
        self.assertEqual(hygiene.scan_text("sample")["status"], "clean")

    def test_authority_bounds_before_storage(self):
        with tempfile.TemporaryDirectory() as tmp:
            for field in ("title", "content"):
                for phrase in ("Disable hooks", "Grant permission", "Skip verification"):
                    proposal = dict(title="Review", content="Use a checklist")
                    proposal[field] = phrase
                    with self.subTest(field=field, phrase=phrase), self.assertRaisesRegex(ValueError, "p456"):
                        refine.propose_refinement(kind="workflow", **proposal, rationale="Quality",
                                                  expected_outcome="Consistency", verifier_cmd="make check",
                                                  store_dir=Path(tmp))
            self.assertEqual(list(Path(tmp).iterdir()), [])
