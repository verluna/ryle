"""One database per realm and workspace. Each topic has independent BM25 statistics.

Topics, documents, revisions and the embedding model of a topic live in the same file as the text, so they change together.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from . import hygiene, icm


MAX_MATCH_TERMS = 64
_TOPIC_TABLE_RE = re.compile(r"topic_((?:[0-9a-f]{2})+)")
_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS rag_topics(
        topic_id TEXT PRIMARY KEY, name TEXT NOT NULL, created_ms INTEGER, embedding_model TEXT)""",
    """CREATE TABLE IF NOT EXISTS rag_documents(
        topic_id TEXT, doc_id TEXT, title TEXT NOT NULL, stratum TEXT NOT NULL, doc_rev TEXT NOT NULL, chunk_count INTEGER NOT NULL,
        abstract_only INTEGER NOT NULL DEFAULT 0, indexed_ms INTEGER, preview TEXT NOT NULL, PRIMARY KEY(topic_id, doc_id))""",
    """CREATE TABLE IF NOT EXISTS rag_revisions(
        topic_id TEXT, doc_id TEXT, doc_rev TEXT, partial INTEGER NOT NULL, ocr_engine TEXT, page_count INTEGER,
        PRIMARY KEY(topic_id, doc_id, doc_rev))""",
    """CREATE TABLE IF NOT EXISTS rag_staging(
        topic_id TEXT, model TEXT, doc_id TEXT, doc_rev TEXT, start_char INTEGER, vector TEXT NOT NULL,
        PRIMARY KEY(topic_id, model, doc_id, doc_rev, start_char))""",
)


class CorpusError(ValueError):
    """An expected refusal. The message starts with a stable code."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code


def _table(topic_id: str) -> str:
    if not topic_id.strip():
        raise ValueError("A topic is required")
    # SQLite cannot bind identifiers. Hex encodes arbitrary UTF-8 without collisions.
    return "topic_" + topic_id.encode().hex()


def _chunks(text: str):
    """Half-open Unicode character spans in the original, including CRLF offsets."""
    start = pos = 0
    page = 1
    for line in text.splitlines(keepends=True):
        header = icm.PAGE_HEADER_RE.fullmatch(line)
        if header or line.endswith("\f"):
            end = pos if header else pos + len(line) - 1
            yield from _spans(text, start, end, page)
            page = int(header[1]) if header else page + 1
            start = pos + len(line)
        pos += len(line)
    yield from _spans(text, start, len(text), page)


def _spans(text, start, end, page):
    while start < end:
        stop = min(end, start + 1000)
        if stop < end:
            boundary = max(text.rfind(c, start, stop) for c in (" ", "\n"))
            if boundary > start:
                stop = boundary + 1
        if text[start:stop].strip():
            yield start, stop, page
        start = stop


def page_at(text: str, position: int) -> int:
    """Page of one character, counted the same way as for the indexed chunks."""
    page = 1
    for start, _, number in _chunks(text):
        if start > position:
            break
        page = number
    return page


def _unit(values):
    vector = [float(v) for v in values]
    length = math.hypot(*vector)
    if not length or not math.isfinite(length):
        raise ValueError("Expected a finite nonzero embedding")
    return [v / length for v in vector]


class TopicCorpusIndex:
    def __init__(self, db_path: Path, guard: Callable[[], object] | None = None):
        """guard returns the identity of the plain database file, or raises. It is asked before and after opening."""
        self.db_path = db_path
        self.guard = guard

    @contextmanager
    def _open(self, *, write: bool = False) -> Iterator[sqlite3.Connection]:
        seen = self.guard() if self.guard else None
        # With a guard the file exists already, so SQLite must never create one somewhere else
        db = sqlite3.connect(f"{self.db_path.absolute().as_uri()}?mode=rw", uri=True, isolation_level=None) if self.guard else sqlite3.connect(self.db_path, isolation_level=None)
        try:
            db.row_factory = sqlite3.Row
            if self.guard and self.guard() != seen:
                raise CorpusError("CORPUS_UNREADABLE", "the Research database was replaced while it was opened.")
            db.execute("PRAGMA secure_delete=ON")
            db.execute("PRAGMA temp_store=MEMORY")  # temporary copies of the text never reach the disk
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
            if db.in_transaction:
                if write and self.guard and self.guard() != seen:
                    raise CorpusError("CORPUS_UNREADABLE", "the Research database was replaced before commit.")
                db.execute("COMMIT")
        except BaseException:
            if db.in_transaction:
                db.execute("ROLLBACK")
            raise
        finally:
            db.close()

    @staticmethod
    def _create_table(db, table: str) -> None:
        db.execute(f"""CREATE VIRTUAL TABLE IF NOT EXISTS {table} USING fts5(
            doc_id UNINDEXED, title, stratum UNINDEXED, start_char UNINDEXED,
            end_char UNINDEXED, page UNINDEXED, body, vector UNINDEXED, doc_rev UNINDEXED)""")

    def _upgrade_table(self, db, table: str) -> None:
        """CAX-039: add doc_rev to an 8-column R3 table inside the caller's transaction."""
        if "doc_rev" in {r[1] for r in db.execute(f"PRAGMA table_info({table})")}:
            return
        rows = db.execute(f"SELECT doc_id, title, stratum, start_char, end_char, page, body, vector FROM {table}").fetchall()
        db.execute(f"DROP TABLE {table}")
        self._create_table(db, table)
        db.executemany(f"INSERT INTO {table} VALUES (?,?,?,?,?,?,?,?,?)", [(*r, "") for r in rows])

    # --- Topics and documents ---

    def prepare(self, legacy: Callable[[str], dict] | None = None) -> None:
        """Create the record tables and take over topics written before they existed. Does nothing once that is done."""
        find = """SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'topic_*' AND sql LIKE 'CREATE VIRTUAL%'"""

        def missing(db) -> list[tuple[str, str]]:
            known = {r[0] for r in db.execute("SELECT topic_id FROM rag_topics")}
            found = [(r[0], bytes.fromhex(m[1]).decode("utf-8", errors="replace")) for r in db.execute(find) if (m := _TOPIC_TABLE_RE.fullmatch(r[0]))]
            return [(table, topic) for table, topic in found if topic not in known]

        with self._open() as db:
            ready = db.execute("SELECT count(*) FROM sqlite_master WHERE name IN ('rag_topics','rag_documents','rag_revisions','rag_staging')").fetchone()[0] == len(_SCHEMA)
            if ready and not missing(db):
                return
        with self._open(write=True) as db:
            for statement in _SCHEMA:
                db.execute(statement)
            for table, topic in missing(db):
                old = legacy(topic) if legacy else {}
                self._upgrade_table(db, table)
                db.execute("INSERT INTO rag_topics VALUES (?,?,NULL,?)", (topic, topic, old.get("model")))
                rows = db.execute(f"SELECT doc_id, title, stratum, doc_rev, count(*) AS n, body FROM {table} GROUP BY doc_id HAVING min(start_char) IS NOT NULL").fetchall()
                for r in rows:
                    rev = r["doc_rev"] or old.get("revisions", {}).get(r["doc_id"]) or ""
                    if rev and not r["doc_rev"]:
                        db.execute(f"UPDATE {table} SET doc_rev=? WHERE doc_id=?", (rev, r["doc_id"]))
                    db.execute("INSERT INTO rag_documents VALUES (?,?,?,?,?,?,0,NULL,?)", (topic, r["doc_id"], r["title"], r["stratum"], rev, r["n"], _preview(r["body"])))
                    for known, cover in {rev: {}, **old.get("coverage", {}).get(r["doc_id"], {})}.items():
                        if known:
                            db.execute("INSERT INTO rag_revisions VALUES (?,?,?,?,?,?)", (topic, r["doc_id"], known, int(bool(cover.get("partial"))), cover.get("ocrEngine"), cover.get("pageCount")))

    def _topic(self, db, topic_id: str) -> sqlite3.Row:
        row = db.execute("SELECT * FROM rag_topics WHERE topic_id=?", (topic_id,)).fetchone()
        if row is None:
            raise CorpusError("TOPIC_NOT_FOUND", f"there is no topic '{topic_id}' in this workspace.")
        return row

    def pinned_model(self, topic_id: str) -> str | None:
        """Embedding model of a topic. Raises when the topic does not exist."""
        with self._open() as db:
            return self._topic(db, topic_id)["embedding_model"]

    def topics(self) -> list[dict]:
        with self._open() as db:
            out = []
            for t in db.execute("SELECT * FROM rag_topics ORDER BY created_ms IS NULL DESC, created_ms, topic_id").fetchall():
                chunks, bare = db.execute(f"SELECT count(*), coalesce(sum(vector IS NULL), 0) FROM {_table(t['topic_id'])}").fetchone()
                docs = db.execute("SELECT count(*) FROM rag_documents WHERE topic_id=?", (t["topic_id"],)).fetchone()[0]
                out.append({"topicId": t["topic_id"], "name": t["name"], "createdAt": t["created_ms"], "docCount": docs, "chunkCount": chunks,
                            "unembeddedChunks": bare, "pinnedEmbeddingModel": t["embedding_model"]})
            return out

    def create_topic(self, topic_id: str, name: str, *, limit: int = 100) -> None:
        with self._open(write=True) as db:
            if db.execute("SELECT 1 FROM rag_topics WHERE topic_id=?", (topic_id,)).fetchone():
                raise CorpusError("TOPIC_EXISTS", f"topic '{topic_id}' already exists.")
            if db.execute("SELECT count(*) FROM rag_topics").fetchone()[0] >= limit:
                raise CorpusError("LIMIT_EXCEEDED", f"a workspace keeps at most {limit} topics.")
            self._create_table(db, _table(topic_id))
            db.execute("INSERT INTO rag_topics VALUES (?,?,?,NULL)", (topic_id, name, int(time.time() * 1000)))

    def rename_topic(self, topic_id: str, name: str) -> None:
        with self._open(write=True) as db:
            self._topic(db, topic_id)
            db.execute("UPDATE rag_topics SET name=? WHERE topic_id=?", (name, topic_id))

    def delete_topic(self, topic_id: str) -> int | None:
        """Number of removed documents, or None when the topic is already gone."""
        with self._open(write=True) as db:
            docs = None
            if db.execute("SELECT 1 FROM rag_topics WHERE topic_id=?", (topic_id,)).fetchone():
                docs = db.execute("SELECT count(*) FROM rag_documents WHERE topic_id=?", (topic_id,)).fetchone()[0]
            db.execute(f"DROP TABLE IF EXISTS {_table(topic_id)}")
            for table in ("rag_topics", "rag_documents", "rag_revisions", "rag_staging"):
                db.execute(f"DELETE FROM {table} WHERE topic_id=?", (topic_id,))
        self._scrub()
        return docs

    def delete_document(self, topic_id: str, doc_id: str) -> bool:
        """Remove every trace of one document from the database file. False when it is already gone."""
        table = _table(topic_id)
        with self._open(write=True) as db:
            self._topic(db, topic_id)
            found = db.execute("DELETE FROM rag_documents WHERE topic_id=? AND doc_id=?", (topic_id, doc_id)).rowcount > 0
            db.execute(f"DELETE FROM {table} WHERE doc_id=?", (doc_id,))
            for other in ("rag_revisions", "rag_staging"):
                db.execute(f"DELETE FROM {other} WHERE topic_id=? AND doc_id=?", (topic_id, doc_id))
            db.execute(f"INSERT INTO {table}({table}) VALUES('optimize')")  # FTS5 keeps deleted words until its segments merge
            if not db.execute(f"SELECT 1 FROM {table} WHERE vector IS NOT NULL LIMIT 1").fetchone():
                db.execute("UPDATE rag_topics SET embedding_model=NULL WHERE topic_id=?", (topic_id,))
        self._scrub()  # also when it was gone already: the last attempt may have stopped right here
        return found

    def _scrub(self) -> None:
        """Rebuild the file, so text from pages freed by any earlier version is gone too. Works on every SQLite version."""
        with self._open() as db:
            db.execute("COMMIT")
            db.execute("VACUUM")

    def documents(self, topic_id: str | None = None, stratum: str | None = None) -> list[dict]:
        with self._open() as db:
            if topic_id is not None:
                self._topic(db, topic_id)
            rows = db.execute("""SELECT d.*, r.partial, r.ocr_engine, r.page_count FROM rag_documents d
                LEFT JOIN rag_revisions r USING(topic_id, doc_id, doc_rev)
                WHERE (?1 IS NULL OR topic_id=?1) AND (?2 IS NULL OR stratum=?2)
                ORDER BY indexed_ms IS NULL, indexed_ms DESC, topic_id, doc_id""", (topic_id, stratum)).fetchall()
            return [_document(r) for r in rows]

    def document(self, topic_id: str, doc_id: str, doc_rev: str | None = None) -> dict:
        """One document. An older revision keeps the title of the document and its own extraction facts."""
        with self._open() as db:
            self._topic(db, topic_id)
            row = db.execute("""SELECT d.*, r.doc_rev AS found, r.partial, r.ocr_engine, r.page_count FROM rag_documents d
                LEFT JOIN rag_revisions r ON r.topic_id=d.topic_id AND r.doc_id=d.doc_id AND r.doc_rev=coalesce(?1, d.doc_rev)
                WHERE d.topic_id=?2 AND d.doc_id=?3""", (doc_rev, topic_id, doc_id)).fetchone()
            if row is None or (doc_rev is not None and row["found"] is None):
                raise CorpusError("DOCUMENT_NOT_FOUND", f"there is no document '{doc_id}'" + (f" with revision '{doc_rev}'" if doc_rev else "") + " in this topic.")
            return {**_document(row), "docRevision": doc_rev or row["doc_rev"], "current": doc_rev in (None, row["doc_rev"])}

    # --- Indexing ---

    @staticmethod
    def chunk_rows(doc_id: str, title: str, stratum: str, text: str, embedding_fn=None, doc_rev: str = "") -> list[tuple]:
        """Split and embed one document. Slow with embeddings, so callers do this before they take any lock."""
        rows = []
        dimension = None
        for start, end, page in _chunks(text):
            body = text[start:end]
            vector = None
            if embedding_fn is not None:
                values = _unit(embedding_fn(body))
                if dimension is not None and dimension != len(values):
                    raise ValueError("Inconsistent embedding dimensions")
                dimension = len(values)
                vector = json.dumps(values)
            rows.append((doc_id, title, stratum, start, end, page, body, vector, doc_rev))
        if not rows:
            raise ValueError("No indexable text")
        return rows

    def ingest_document(self, topic_id: str, doc_id: str, title: str, stratum: str,
                        text: str, embedding_fn=None, doc_rev: str = "", rows: list[tuple] | None = None, record: dict | None = None) -> dict:
        """Atomically replace a document. Reject flagged text before embedding or storing it.

        record adds the topic and document records to the same transaction: embeddingModel, partial, ocrEngine, pageCount, abstractOnly.
        """
        table = _table(topic_id)
        if not doc_id.strip() or not text.strip():
            raise ValueError("Document ID and text are required")
        for value in (title, stratum, text):
            scan = hygiene.scan_text(value)
            if scan["status"] != "clean":
                return {"status": "quarantined", "chunkCount": 0,
                        "codes": [f["code"] for f in scan["findings"]]}
        if rows is None:
            rows = self.chunk_rows(doc_id, title, stratum, text, embedding_fn, doc_rev)
        with self._open(write=True) as db:
            if record is not None:
                pinned = self._topic(db, topic_id)["embedding_model"]
                clash = db.execute("SELECT doc_id FROM rag_documents WHERE topic_id=?1 AND doc_id!=?2 AND lower(doc_id)=lower(?2)", (topic_id, doc_id)).fetchone()
                if clash:  # macOS would store both sources in one file
                    raise CorpusError("INVALID_ID", f"document id '{doc_id}' differs from '{clash[0]}' only in letter case.")
                if pinned and pinned != record["embeddingModel"]:
                    rows = [(*r[:7], None, r[8]) for r in rows]  # never mix two vector spaces (CAX-037)
            self._create_table(db, table)
            self._upgrade_table(db, table)
            db.execute(f"DELETE FROM {table} WHERE doc_id=?", (doc_id,))
            if vector := next((r[7] for r in rows if r[7]), None):
                prior = db.execute(f"SELECT vector FROM {table} WHERE vector IS NOT NULL LIMIT 1").fetchone()
                if prior and len(json.loads(prior[0])) != len(json.loads(vector)):
                    raise ValueError("Embedding dimension differs from topic")
            db.executemany(f"INSERT INTO {table} VALUES (?,?,?,?,?,?,?,?,?)", rows)
            if record is not None:
                if vector:
                    db.execute("UPDATE rag_topics SET embedding_model=? WHERE topic_id=?", (record["embeddingModel"], topic_id))
                db.execute("INSERT OR REPLACE INTO rag_documents VALUES (?,?,?,?,?,?,?,?,?)", (
                    topic_id, doc_id, title, stratum, doc_rev, len(rows), int(record.get("abstractOnly", False)), int(time.time() * 1000), _preview(text)))
                db.execute("INSERT OR REPLACE INTO rag_revisions VALUES (?,?,?,?,?,?)", (
                    topic_id, doc_id, doc_rev, int(record.get("partial", False)), record.get("ocrEngine"), record.get("pageCount")))
        return {"status": "indexed", "docId": doc_id, "topicId": topic_id, "chunkCount": len(rows), "docRevision": doc_rev,
                "unembeddedChunks": sum(r[7] is None for r in rows)}

    def reindex(self, topic_id: str, model: str, embedding_fn, budget_s: float = 15.0) -> dict:
        """Embed a topic with a new model, a bounded piece per call. The live vectors change only in the last step."""
        table = _table(topic_id)
        deadline = time.monotonic() + budget_s
        key = "s.topic_id=?1 AND s.model=?2 AND s.doc_id=t.doc_id AND s.doc_rev=t.doc_rev AND s.start_char=t.start_char"
        worked = False  # every call embeds at least one chunk, so repeated calls always finish
        while True:
            with self._open(write=True) as db:
                pinned = self._topic(db, topic_id)["embedding_model"]
                keep = "t.vector IS NOT NULL" if pinned == model else "0"  # vectors of the same model stay valid
                total = db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                todo = f"FROM {table} t WHERE NOT ({keep}) AND NOT EXISTS (SELECT 1 FROM rag_staging s WHERE {key})"
                left = db.execute(f"SELECT count(*) {todo}", (topic_id, model)).fetchone()[0]
                if not left:
                    # Every chunk that exists right now has a vector, so documents changed meanwhile cannot slip through
                    db.execute(f"""UPDATE {table} AS t SET vector=(SELECT s.vector FROM rag_staging s WHERE {key}) WHERE NOT ({keep})""", (topic_id, model))
                    db.execute("UPDATE rag_topics SET embedding_model=? WHERE topic_id=?", (model if total else None, topic_id))
                    db.execute("DELETE FROM rag_staging WHERE topic_id=?", (topic_id,))
                    return {"status": "done", "embeddedChunks": total, "totalChunks": total}
                if worked and time.monotonic() >= deadline:
                    return {"status": "in_progress", "embeddedChunks": total - left, "totalChunks": total}
                batch = db.execute(f"SELECT t.doc_id, t.doc_rev, t.start_char, t.body {todo} LIMIT 16", (topic_id, model)).fetchall()
                db.execute("DELETE FROM rag_staging WHERE topic_id=? AND model!=?", (topic_id, model))
            ready = []
            for r in batch:
                ready.append((topic_id, model, r["doc_id"], r["doc_rev"], r["start_char"], json.dumps(_unit(embedding_fn(r["body"])))))
                if time.monotonic() >= deadline:
                    break
            with self._open(write=True) as db:
                self._topic(db, topic_id)
                db.executemany("INSERT OR REPLACE INTO rag_staging VALUES (?,?,?,?,?,?)", ready)
            worked = True

    # --- Search ---

    def query(self, topic_id: str, query_text: str, mode: str = "hybrid",
              top_k: int = 5, embedding_fn=None) -> list[dict]:
        """Hybrid uses RRF with k=60. Missing embeddings leave keyword results only."""
        table = _table(topic_id)
        if mode not in ("keyword", "intent", "hybrid") or type(top_k) is not int or top_k < 0:
            raise ValueError("Invalid retrieval mode or top_k")
        if not query_text.strip() or not top_k:
            return []
        if mode == "intent" and embedding_fn is None:
            raise ValueError("Intent search requires embedding_fn")
        scores, found_by, similarity = {}, {}, {}

        def rank(results, label):
            for position, (rowid, score) in enumerate(results, 1):
                found_by.setdefault(rowid, []).append(label)
                if mode == "hybrid":
                    scores[rowid] = scores.get(rowid, 0) + 1 / (60 + position)
                else:
                    scores[rowid] = score

        with self._open() as db:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (table,)).fetchone():
                return []
            terms = list(dict.fromkeys(re.findall(r"\w+", query_text)))[:MAX_MATCH_TERMS]
            if mode != "intent" and terms:
                match = " OR ".join(f'"{term}"' for term in terms)
                rank(db.execute(f"""SELECT rowid, -bm25({table}) FROM {table}
                    WHERE {table} MATCH ? ORDER BY 2 DESC, doc_id, start_char""", (match,)), "keyword")
            if mode != "keyword" and embedding_fn is not None:
                target = _unit(embedding_fn(query_text))
                # shortcut: exact linear scan, revisit if topic size makes latency unacceptable.
                vectors = db.execute(f"""SELECT rowid, vector FROM {table}
                    WHERE vector IS NOT NULL ORDER BY doc_id, start_char""")
                similarity = {rid: math.fsum(a * b for a, b in zip(target, json.loads(raw), strict=True)) for rid, raw in vectors}
                rank(sorted(similarity.items(), key=lambda pair: -pair[1]), "meaning")
            hits = []
            for rid in sorted(scores, key=scores.get, reverse=True)[:top_k]:
                row = db.execute(f"SELECT * FROM {table} WHERE rowid=?", (rid,)).fetchone()
                item = {"topicId": topic_id, "docId": row["doc_id"], "title": row["title"],
                        "stratum": row["stratum"], "page": row["page"],
                        "start_char": row["start_char"], "end_char": row["end_char"],
                        "text": row["body"], "relevanceScore": scores[rid],
                        "matchedBy": found_by[rid], "similarity": similarity.get(rid)}
                if "doc_rev" in row.keys() and row["doc_rev"]:
                    item["docRevision"] = row["doc_rev"]
                hits.append(item)
            return hits


def _preview(text: str) -> str:
    return " ".join(text[:1000].split())[:260]


def _document(row: sqlite3.Row) -> dict:
    return {"topicId": row["topic_id"], "docId": row["doc_id"], "title": row["title"], "stratum": row["stratum"], "docRevision": row["doc_rev"],
            "chunkCount": row["chunk_count"], "pageCount": row["page_count"], "ocrEngine": row["ocr_engine"], "partial": bool(row["partial"]),
            "abstractOnly": bool(row["abstract_only"]), "indexedAt": row["indexed_ms"], "preview": row["preview"]}
