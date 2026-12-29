# Chat & Workspaces

## Sub-features

- Workspace switching and realm isolation (`Personal` vs `Work`).
- Model brand favicons/logos on every assistant turn (streaming placeholder, completed reply, handover seam, and reloaded SQLite turns) matching the actual model (`Gemini`, `Claude`, `OpenAI`, `Ollama`, `DeepSeek`, `Mistral`, `Prime`, `Ryle`).
- Verified citation pills (`Cited` / `Auto`), `withheld_from_cloud` notices, and `rejectedCitations` reasons (`model_has_tools`, `snapshot_changed`, `blocked_by_hygiene`, `over_budget`).
- Real paperclip file upload into a saved Research topic (with inline topic creation when empty).

## How to get to it (user POV)

Open Ryle. `Workspaces` is the default first icon on the left navigation rail. Select a workspace and chat thread, pick a model from the composer dropdown, or click the paperclip icon to index a document into a Research topic.

## Driving it with live_ecosystem_probe.py

- **RPC:** `live_ecosystem_probe.py --mode rpc` sends `chat.send` with forged `title: "FORGED"` and `page: 999` on a real citation reference and asserts the daemon strips client fields and returns `title: "Enterprise Terms"`, `page: 1`.
- **UI:** `live_ecosystem_probe.py --mode ui` seeds a `gemini-helium` turn in `chats.sqlite` (even with stale `brand: "ollama"`), loads the Workspaces tab in `agent-browser`, inspects `.turn-meta` SVG DOM, asserts Gemini sparkle SVG renders without the Ollama llama path, and saves `01-workspaces-model-logo.png`.

## Gotchas

- `liveClient.ts` strips `title`, `page`, and `quote` from `citations` before sending over `/rpc` or `/stream`; never pass unverified text directly into prompt construction.
- Streaming placeholder turns previously hardcoded `brand: 'ollama'`; `inferModelBrand()` in `BrandLogos.tsx` must be used on both placeholders and rendered turns.
