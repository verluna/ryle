---
name: market-cover
description: Design and create the cover picture of a Ryle Market pack in the Dry Fit art direction. Use whenever a pack is added to configs/market-catalog.json, when a pack changes what it does, or when someone asks for a new or better Market cover.
---

# Market cover

Every pack has its own cover, in a dark and a daylight version. A test fails when one is missing.

## The idea behind Dry Fit

Before a joiner glues anything, they put all parts together dry to see if they fit. Market works the same way: you look at every part first, and nothing locks until you say so. Each cover shows one small wooden object on a workbench that explains what the pack does.

Every material has a fixed meaning:

| Material | Meaning |
|---|---|
| Charred black cedar | What is already there and stays as it is |
| Pale raw hinoki | What this pack adds or changes. It is the brightest thing in the picture |
| Blue-black machined steel | Something from outside Ryle, or a second, different party |
| Oxblood red lacquer | Experimental. Only on one part, only for packs that say so |
| Sage green glass wedge | Your decision. It always lies loose in front and is never inserted |

The daylight version swaps the two woods, so there the charred part is the new one. Steel, lacquer and glass stay the same. `make_cover.py` does this.

## Each category has its own kind of scene

| Kind | Scene | Question it answers | Tag glow |
|---|---|---|---|
| `harnesses` | Something is carried, crossed or passed on | Who takes the weight? | Amber |
| `skills` | A joiner's piece, tool or pattern on the work | How is the work done? | Sage green |
| `plugins` | Steel meets wood, with a clear gap | What comes from outside, and how close does it get? | Blue |
| `evals` | A piece that must fit an exact shape | Does it fit or not? | Violet |

The glow is set in `apps/desktop/src/styles/app.css` (`.mkt-kind-badge`). A new pack gets it from its kind. Keep it barely visible.

## Steps

1. **Read the pack** in `configs/market-catalog.json`. Write down in one sentence what it really does.
2. **Find one object** that shows this sentence without words. Compare with the other entries in `covers.json`: same family, but not the same object.
3. **Add an entry** to `covers.json` with `kind`, `idea` (the sentence) and `subject` (the object, for the image model).
4. **Create both versions.** This uses paid Higgsfield credits, about 4 per pack. Ask the user first if they have not already agreed.

   ```bash
   python3 .claude/skills/market-cover/make_cover.py --tone dark --work /tmp/covers <pack-id>
   ```

   Look at the picture. If it passes the check below, make the daylight version from it:

   ```bash
   python3 .claude/skills/market-cover/make_cover.py --tone light --work /tmp/covers <pack-id>
   ```

5. **Look at the card in the app**, in a dark and a light theme.
6. **Run the test:** `PYTHONPATH=src python3 -m unittest tests.test_market_covers`

## Writing a good subject

- Name every object, its material and where it stands. Give exact counts and keep them at five or fewer.
- Put the pale part where nothing hides it. If the point of the picture sits behind something, it is lost at card size.
- Say what does not touch, and how wide the gap is.
- Say what holds a raised part, for example "on two slim matte black steel supports". Nothing floats.
- Leave out light, camera, bench and glass wedge. `make_cover.py` adds them.

## Check before you accept a cover

- The idea is clear in two seconds at 400 pixels wide.
- The counts are right, and the object could really be built and stand like this.
- There is exactly one glass wedge, loose in front.
- The upper left corner is empty, because the tag sits there.
- No text, letters, logos, hands or neon in the picture itself.
- The daylight version shows the same objects in the same places.

If one point fails, change `subject` and create the cover again. Do not edit the picture by hand.
