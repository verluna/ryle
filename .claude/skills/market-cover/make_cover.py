#!/usr/bin/env python3
"""Create the dark and light Market cover of one or more packs from covers.json. Needs the higgsfield CLI and cwebp."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ART = ROOT / "apps" / "desktop" / "public" / "art" / "market"
MODEL = "gpt_image_2_6"

DARK = (
    "Use the reference image only for its world: the same dark worn workbench, near-black background, soft window light from the upper left, "
    "charred black cedar with silver-grey grain, pale raw hinoki cut faces, slim matte black steel supports, and the same small rhombus of pale sage "
    "green cast glass. Do not show the torii gate. New subject: a museum-quality still life of {subject}. One single small rhombus of pale sage green "
    "cast glass, the same as in the reference, lies flat on the bench in front, not inserted into anything. Wide panoramic framing: the whole subject is "
    "visible, sits slightly right of center and fills about two thirds of the height. The upper left corner stays empty and near-black. Realistic contact "
    "shadows, 85mm lens, camera about 20 degrees above the bench, sharp focus, subtle film grain. Restrained, precise, handmade, calm. No text, no "
    "letters, no numbers, no logos, no people, no hands, no glow, no neon, no floating objects, no gradient background."
)
LIGHT = (
    "Relight and recolor this photograph for a bright daylight version. Keep the exact same objects, object count, positions, proportions, joints, gaps, "
    "camera angle and framing. Background and bench become seamless warm off-white, close to #F2F2F0, smooth matte plaster and pale limewashed wood with "
    "no dark areas. All charred black wooden parts become pale honey-toned raw hinoki wood with fine straight grain. All parts that were pale raw wood "
    "become charred black cedar, so the contrast is reversed. Parts made of blue-black steel or red lacquer keep their material and color. Black steel "
    "supports stay slim and dark grey. The small glass rhombus stays the same shape and place, in a slightly deeper muted sage green. Early morning window "
    "light from the upper left, soft light grey contact shadows, gentle and quiet, not overexposed. No text, no letters, no logos, no people, no glow, no "
    "neon, no gradient background."
)


def generate(prompt: str, reference: Path, out: Path) -> None:
    argv = ["higgsfield", "generate", "create", MODEL, "--prompt", prompt, "--image", str(reference), "--aspect_ratio", "21:9",
            "--resolution", "2k", "--quality", "high", "--wait", "--json"]
    done = subprocess.run(argv, capture_output=True, text=True, timeout=600)
    if done.returncode != 0:
        raise RuntimeError(done.stderr.strip()[-400:] or "higgsfield failed")
    job = json.loads(done.stdout)
    job = job[0] if isinstance(job, list) else job
    url = job.get("result_url") or ""
    if not url.startswith("https://"):
        raise RuntimeError(f"no image in the answer: {done.stdout[:300]}")
    with urllib.request.urlopen(url, timeout=120) as resp:
        out.write_bytes(resp.read())


def publish(png: Path, tone: str, pack_id: str) -> None:
    target = ART / tone / "packs" / f"{pack_id}.webp"
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["cwebp", "-quiet", "-q", "82", "-resize", "1280", "0", str(png), "-o", str(target)], check=True)


def make(pack_id: str, entry: dict[str, str], tones: list[str], work: Path) -> str:
    dark = work / f"{pack_id}-dark.png"
    if "dark" in tones:
        generate(DARK.format(subject=entry["subject"]), ART / "dark" / "hero.webp", dark)
        publish(dark, "dark", pack_id)
    if "light" in tones:
        light = work / f"{pack_id}-light.png"
        generate(LIGHT, dark if dark.is_file() else ART / "dark" / "packs" / f"{pack_id}.webp", light)
        publish(light, "light", pack_id)
    return pack_id


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("packs", nargs="+", help="pack ids from covers.json")
    ap.add_argument("--tone", choices=["both", "dark", "light"], default="both", help="light is always made from the dark cover")
    ap.add_argument("--work", type=Path, help="keep the full-size PNG files in this folder")
    args = ap.parse_args()
    covers = json.loads((HERE / "covers.json").read_text(encoding="utf-8"))
    unknown = [p for p in args.packs if p not in covers]
    if unknown:
        ap.error(f"add these packs to covers.json first: {', '.join(unknown)}")
    tones = ["dark", "light"] if args.tone == "both" else [args.tone]
    failed = 0
    with tempfile.TemporaryDirectory() as td, ThreadPoolExecutor(12) as pool:
        work = args.work or Path(td)
        work.mkdir(parents=True, exist_ok=True)
        jobs = {p: pool.submit(make, p, covers[p], tones, work) for p in args.packs}
        for pack_id, job in jobs.items():
            try:
                print("done", job.result(), flush=True)
            except Exception as exc:  # one failed cover must not stop the others
                failed += 1
                print("FAILED", pack_id, exc, file=sys.stderr, flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
