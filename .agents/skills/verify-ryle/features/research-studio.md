# Research Studio v2

## Sub-features

- Workspace-scoped Topic Atlas with create, rename, delete, embedding health dots, and resumable batched re-indexing (`research.reindexTopic`).
- Add Source panel supporting local file upload (`PDF`, `DOCX`, images, Markdown/text via `research.ingestFile`), pasted text (`research.ingestDocument`), and `arXiv` / `DOI` abstract import (`research.importPaper`, blocking redirects and payloads >256 KiB).
- Hybrid, Meaning (`intent`), and Keyword (`SQLite FTS5`) search with `#rank` and `keyword`/`meaning` badges.
- Right-rail Verbatim Reader with Unicode-safe server highlights (`span.before`, `span.quote`, `span.after`), `VERIFIED ON DISK` hash check, `Cite in Chat`, `Propose Memory Rule`, `Save to Evals`, and full SQLite text scrub on delete.

## How to get to it (user POV)

Click `Research` on the left rail. Create a topic via `+` or `+ Add Source`, add a document, click a document or search hit to inspect its verified text on disk, and cite it into Chat.

## Driving it with live_ecosystem_probe.py

- **RPC (`Level 4`):** Creates a topic, ingests a document with an emoji, queries by hybrid search, verifies `getDocument` returns exact `span.quote` + `verified: true`, deletes the document and asserts raw SQLite bytes no longer contain the document text, then deletes the topic.
- **UI (`Level 5`):** Clicks `Research`, clicks the first document row, asserts `2026 Enterprise Refund Terms` and `VERIFIED ON DISK` appear with zero `Q4 Revenue Review` or `Offline Demo Mode` leak, and saves `04-research-studio.png`.

## Gotchas

- Never silently substitute `top-1` when a workspace has zero topics; the daemon rejects uploads to nonexistent topics with `TOPIC_NOT_FOUND`.
- Never slice document strings in JavaScript using Python character offsets; emojis shift UTF-16 code units. Always render server `span.before`, `quote`, and `after`.
