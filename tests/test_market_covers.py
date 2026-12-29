"""Every Market pack has its own cover, made with the market-cover skill."""
from __future__ import annotations

import hashlib
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "apps" / "desktop" / "public" / "art" / "market"


class TestMarketCovers(unittest.TestCase):
    def test_every_pack_has_its_own_dark_and_light_cover(self) -> None:
        packs = {p["id"]: p["kind"] for p in json.loads((ROOT / "configs" / "market-catalog.json").read_text(encoding="utf-8"))["packs"]}
        covers = json.loads((ROOT / ".claude" / "skills" / "market-cover" / "covers.json").read_text(encoding="utf-8"))
        self.assertEqual({i: c["kind"] for i, c in covers.items()}, packs, "Follow .claude/skills/market-cover/SKILL.md for each new pack.")
        seen: set[str] = set()
        for tone in ("dark", "light"):
            files = {f.stem: f.read_bytes() for f in (ART / tone / "packs").glob("*.webp")}
            self.assertEqual(set(files), set(packs), f"{tone} covers")
            for name, data in files.items():
                with self.subTest(tone, pack=name):
                    self.assertEqual((data[:4], data[8:12]), (b"RIFF", b"WEBP"))
                    self.assertLess(len(data), 300_000)
                    seen.add(hashlib.sha256(data).hexdigest())
        self.assertEqual(len(seen), 2 * len(packs), "Two packs share the same picture.")


if __name__ == "__main__":
    unittest.main()
