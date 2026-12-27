# Ryle Proof

Ryle Proof verifies test-runner summaries locally using Ryle's PL-2 detector (`ryle.gate_diff.detect_zero_run_green`). The full Workspace, Evals, Research, Memory, Connections, and Routines views are one click away on port 1420.

## Run locally

From `apps/desktop/`, use Node 22 and any Python 3.11+ interpreter:

```sh
export RYLE_PYTHON="$(command -v python3)"
npm ci
npm test
node --test proof-server.test.mjs
npm run build
npm run dev -- --host 127.0.0.1
```

In a second terminal from the repository root, start the local loopback daemon for live chat, paired evaluations, topic-scoped retrieval, and packaged-app Proof support:

```sh
./ryle daemon
```

Open `http://localhost:1420/`.

## Try it

1. Compare **The skipped test** to **The rerun**. Both examples say `OK`, while Proof surfaces that 0 tests executed on the skipped run.
2. Select **A failing suite**. A positive count includes failures; verify assertions and exit status separately.
3. Switch between **Simple**, **Studio**, and **Forensic** to inspect the same finding at different depths.
4. Open **Workspaces**, click **Check a log in Proof**, paste a runner summary, and attach the parsed count to that reply. Examples cannot be attached.
5. Preview the anonymous PNG share card before downloading. Raw log contents never enter the image.

## Boundaries and honesty

- Up to 64 KiB of plain text is sent locally via `proof.check` on `127.0.0.1:17420` (or the Vite dev/preview `/__ryle/check` bridge).
- No pasted text is ever executed as a command, argument, or filename.
- A parsed test count does not prove a passing exit status, authenticity, or delivery.
- Demo replies, sample cache values, and unavailable states are visibly labelled so unmeasured data is never presented as live telemetry.
