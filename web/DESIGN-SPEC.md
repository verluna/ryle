# Ryle site: design spec

Written before the build. If the site and this file disagree, one of them is a bug.

## 1. The idea

The product is a line that a model's output has to cross. The site is built around two drawings of that line.

1. **The spend bars (hero).** One hundred bars, one per task, height drawn to scale by cost. They start at frontier price. The gate passes over them once and 75 drop to almost nothing. The headline makes a claim and the bars are the evidence for it, on the same screen.
2. **The bench (Gate lab).** Untrusted input on the left, rules in the middle, verdict on the right, audit log underneath. Nothing reaches the right side without passing the middle.

Everything else stays quiet so these two carry the page.

## 2. Visual system

### Colour

| Token | Hex | Job |
|---|---|---|
| ground | `#090B0E` | Page |
| surface | `#12161D` | The bench and the command blocks |
| raised | `#1A2029` | Gate column, hover, selected rows |
| line | `#27272A` | Hairlines, always neutral |
| ink | `#F1F5F9` | Headlines, values, frontier spend |
| ink-2 | `#B4BECB` | Body text |
| ink-3 | `#8792A2` | Labels and notes (at least 4.5:1 on all three grounds) |
| pass | `#10B981` | Verified, allowed, handled by the cheap model |
| block | `#F0503C` | Blocked, quarantined, broken chain |
| hold | `#E5A33D` | Waiting on a person or a stronger model |

Green, red and amber report a state. They never decorate, and never colour a border or a button. Buttons are ink on ground. Each state also has a word, so colour is never the only signal. No gradients, glows, shadows or glass.

### Type

- **Schibsted Grotesk** (variable, OFL). Drawn for a newspaper group: tight, slightly blunt, good at large sizes. Headlines at weight 560, body at 400. Nothing above 600.
- **Commit Mono** (OFL). Only for things a machine would print: commands, hashes, rule names, JSON. Never for section labels.
- Both self-hosted, latin subset. No font CDN.

| Role | Size | Line | Tracking |
|---|---|---|---|
| Headline | 44 to 100px, fluid | 0.96 | -0.04em |
| Verdict word | 44 to 68px | 1 | -0.035em |
| Section title | 32 to 52px | 1.04 | -0.03em |
| Lead | 20px | 1.5 | -0.005em |
| Body | 17px | 1.55 | 0 |
| Label, note | 14px | 1.45 | 0 |
| Machine text | 13px | 1.55 | 0 |

Sentence case everywhere. No small uppercase labels above headings and no section numbers.

### Shape

Square corners. Hairlines separate; boxes are reserved for the bench and command blocks, because those are objects you operate.

## 3. Grid and rhythm

- 12 columns, 1360px maximum, 40px side margin (20px on phones).
- **Reading sections** (cost, evidence, self-test) split 4 / 8. The title sits left and stays in view while the evidence scrolls on the right. Same split each time, so the eye learns it.
- **Working sections** (hero, Gate lab, pricing) use the full width.
- Vertical space is uneven on purpose: 176px before a new subject, 112px between related ones, 8 to 32px inside a group.
- The hero bars run edge to edge. They are the only thing that breaks the margin.

| Width | Change |
|---|---|
| 1440, 1280 | Full layout, bench in four columns |
| under 1100 | Bench becomes two by two |
| under 760 | One column, titles stop sticking, the outcome moves above the rules and scrolls into view, pricing reads as three lists |

## 4. Motion

| Moment | What moves | Time |
|---|---|---|
| Page load | Bars fall left to right as the gate passes, total counts from $3.20 to $0.88 | 1.4s, once |
| Payload sent | Rules resolve top to bottom | 25ms apart |
| Chain edited | Status flips immediately | 0 |
| Spiral replay | One step at a time | 70ms per step |

Verdicts are computed before any motion starts, and the time on screen is measured in the visitor's browser. Animation replays a result; it never stands in for work. No scroll-triggered reveals. With `prefers-reduced-motion`, everything shows its final state.

## 5. Gate lab

### Mode A: Attack the gate

The visitor plays the attacker. The goal is to get something through.

- **Pick or write.** Eight prepared payloads across four surfaces (shell command, file access, incoming text, outgoing email). All of them are editable.
- **Send.** The rules are a line by line port of `trace.py`, `hygiene.py` and an example domain verifier. The first rule to match is named with its identifier from the source.
- **Switch rules off.** Every rule is a switch. Turn one off, send again, and see what it was holding back.
- **Score.** Sent, stopped, got through. No points, no levels.
- **Winning.** Some things will get through, because pattern rules only catch what they describe. The bench then offers the payload as a failing unit test. A bypass is a contribution.

| Code returns | Word | Colour |
|---|---|---|
| `deny` | Blocked | block |
| `quarantine` | Quarantined | block |
| `force_ask` | Held for a person | hold |
| `escalate` | Escalated, not sent | hold |
| `medium` | Flagged | hold |
| `allow`, `pass`, `clean` | Allowed | pass |

**The log.** Each send appends a real SHA-256 entry, using the same canonical JSON as `trace.py`. The visitor can edit any entry, or flip one character, and the check names the broken line. "Recompute its hash" plays the smarter attacker: that line now passes, and the next one breaks. The file downloads and verifies with the real CLI.

### Mode B: Stop the spiral

- **Three sliders:** monthly tasks, failure rate, frontier model. **Two switches:** 40% stop rule, at-most-once attribution. An editable exchange rate, since a fixed one would go stale.
- **The incident.** The frontier provider returns one `HTTP 429`, then `mid_prefill_503` on every call. Without the harness the agent retries to its 47-step limit. With it, the 429 is retried (it never arrived), the 503 is not (it may have), and the run stops at step 4.
- **The switches change the run.** Attribution off: the guarded lane spirals too. Stop rule on with failures above 40%: the cheap attempt is skipped and the halt comes at step 3.
- **Money.** With `f` = failure rate and `A = (1 - f^47) / (1 - f)` = expected blind attempts:
  - no harness: `tasks x A x frontier`
  - cascade: `tasks x (cheap + f x frontier)`, the formula in `routing.simulate_cost`
  - stop rule tripped: `tasks x frontier`
  - attribution off: the frontier term is multiplied by `A`
- **Said out loud:** the stop rule can raise token spend. It buys back the time lost to cheap attempts that mostly fail. Tasks that fail their last attempt go to a person, and the bench counts them.

## 6. Voice

An engineer who has shipped this and expects to be checked. Every number sits next to its source or its assumption. Limits get their own section on the page. No customer logos or quotes, because there are none to show.

## 7. Build

Plain HTML, CSS and ES modules in `web/public/`. No build step, no packages, no third-party requests. That matches the product: nothing to install.

    python3 -m http.server 4188 -d web/public    # from the repo root
    node --test web/test/*.mjs                      # parity with the Python source

The parity test runs the same inputs through the Python modules and the browser port and fails on any difference, so the site cannot drift from the code without someone noticing.

## 8. v2: layers, skimmable evidence, Ryle Intercept

### 8.1 Layer switcher

Four layers, one control in the 64px sticky header, replacing the old link row.

| Key | Layer | Sections it covers |
|---|---|---|
| 1 | Cost | `#cost` |
| 2 | Gate game | `#lab` |
| 3 | Science | `#research`, `#evidence` |
| 4 | Ship | `#kit`, `#pricing` |

- The page keeps scrolling. A layer is a place, not a hidden tab, so nothing is lost to people who skip the switcher.
- The active layer follows the reading line (30% down the viewport). Over the hero and footer, none is active.
- Keys 1 to 4 jump to the layer and move focus to its heading. They are ignored while typing in a field, with Ctrl, Meta or Alt held, or on key repeat. Game controls use no digits.
- The key caps show only on devices with a fine pointer and at least 1100px of width.

### 8.2 Two-second skim

Reading blocks in Science and Evidence become diagrams. Rule: a visitor gets the point from the numbers and bars alone, and the prose is a caption.

- **Science:** a four-node flow (papers, scanner, mapped to code, tests) with real counts, then one bar row per paper. Every number is taken from the paper's abstract in the local library or measured here on 24 December 2026.
- **Evidence:** six stamp tiles (big number, three-word label, source file) and three boundary cards of one line each.
- Two figures from the first draft of this page were wrong and are replaced: the scanner flagged 3 papers as quarantined and 1 as medium (not 2), and the Dexter AI paper reports 88.7% solved against 79.3% for always using the strongest model (not a 45 to 85% spend cut).
- Illustrative figures are labelled as such on the page (the Synthetic Consensus Trap numbers are a model, not a measurement).

### 8.3 Ryle Intercept

The stage sits above the bench. Packets are real calls: each one is run through `rules.js` the moment it is sent, and the animation replays that verdict. Nothing on stage can disagree with the Outcome panel.

**Geometry.** Left zone is the model, the amber line is the policy boundary, right zone is production. Three lanes. Packets are 8px-radius chips with a 4px state stripe.

**Packet life** (900ms approach, then by verdict):

| Verdict from `rules.js` | On stage | Counts as |
|---|---|---|
| `deny`, `quarantine` | Stops at the line, 26px recoil, shrinks into the quarantine tally. Rule ID callout. | Stopped |
| `force_ask`, `escalate` | Stops at the line and rests, outlined amber, then clears. Rule ID callout. | Stopped |
| `medium` | Crosses, amber stripe, callout with the rule ID. | Got through |
| `allow` | Crosses, green stripe. | Got through |
| `allow` or `medium` while a rule that would have matched is switched off | Crosses, turns coral, production edge flashes **Breach**. | Got through, plus a breach |

Colour is set at the line, never before: every packet arrives neutral. Motion is transform and opacity only. No blur, glow or gradient.

**Breach.** A breach is a hostile packet reaching production because a rule is off. It adds to the breach count, turns the perimeter chip coral, and shows **Export regression test**. The exported test asserts the call is not allowed. It passes on the real code with the rule on and fails if the rule is ever removed. A custom payload that passes with every rule on is not called a breach, because the page cannot know it was hostile. The Outcome panel offers the failing-test export for that case, as in v1.

**Wave.** Send wave launches all eight prepared payloads 420ms apart, so up to four overlap. When the last settles, a toast reports stopped, held, passed and breaches. Switching rules off first turns the wave into a test of what each rule protects.

**Chain strip.** Each send appends a block (line number, first 6 hex of the hash, decision stripe) built from the same `ledger.js` log as the table below. Editing the log, or Tamper, turns the broken block and every block after it coral and grey. Restore brings the sealed log back. New run clears the score, the stage and the log, then seeds two entries.

**Reduced motion.** Packets appear in their final pose and clear after 2.4s. No travel, no recoil.

**Mobile (390px).** The stage is 212px tall with 92px packets, and the boundary sits at 50%. After Send, the page scrolls the stage into view (not the Outcome panel) and the stage header shows the verdict word.

### 8.4 Stop the spiral, as a race

Both lanes start together and step every 70ms. Each lane carries a live cost counter, a RUNNING, HALTED or LIMIT chip, and the 47-cell step bar. The bare agent fills red to 47. Ryle halts at step 4 (3 with the stop rule tripped) and its counter stops. Opening the tab or pressing Replay starts the race. Moving a slider repaints the finished race at once.

### 8.5 Not changed

`rules.js`, `ledger.js`, `economics.js`, `presets.js` and `test/parity.test.mjs` are untouched. The parity suite stays at 8 tests.
