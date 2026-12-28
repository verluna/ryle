"""One database per realm and workspace. Each topic has independent BM25 statistics."""
from __future__ import annotations

import json
import math
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from . import hygiene, icm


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


def _unit(values):
    vector = [float(v) for v in values]
    length = math.hypot(*vector)
    if not length or not math.isfinite(length):
        raise ValueError("Expected a finite nonzero embedding")
    return [v / length for v in vector]


class TopicCorpusIndex:
    def __init__(self, db_path: Path):
        self.db_path = db_path

    def ingest_document(self, topic_id: str, doc_id: str, title: str, stratum: str,
                        text: str, embedding_fn=None, doc_rev: str = "") -> dict:
        """Atomically replace a document. Reject flagged text before embedding or storing it."""
        table = _table(topic_id)
        if not doc_id.strip() or not text.strip():
            raise ValueError("Document ID and text are required")
        for value in (title, stratum, text):
            scan = hygiene.scan_text(value)
            if scan["status"] != "clean":
                return {"status": "quarantined", "chunkCount": 0,
                        "codes": [f["code"] for f in scan["findings"]]}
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
        with closing(sqlite3.connect(self.db_path, isolation_level=None)) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                db.execute(f"""CREATE VIRTUAL TABLE IF NOT EXISTS {table} USING fts5(
                    doc_id UNINDEXED, title, stratum UNINDEXED, start_char UNINDEXED,
                    end_char UNINDEXED, page UNINDEXED, body, vector UNINDEXED, doc_rev UNINDEXED)""")
                cols = {r[1] for r in db.execute(f"PRAGMA table_info({table})").fetchall()}
                if "doc_rev" not in cols:
                    # CAX-039: atomically migrate legacy 8-column R3 FTS5 table inside BEGIN IMMEDIATE transaction
                    legacy_rows = db.execute(
                        f"SELECT doc_id, title, stratum, start_char, end_char, page, body, vector FROM {table}"
                    ).fetchall()
                    db.execute(f"DROP TABLE {table}")
                    db.execute(f"""CREATE VIRTUAL TABLE {table} USING fts5(
                        doc_id UNINDEXED, title, stratum UNINDEXED, start_char UNINDEXED,
                        end_char UNINDEXED, page UNINDEXED, body, vector UNINDEXED, doc_rev UNINDEXED)""")
                    if legacy_rows:
                        db.executemany(
                            f"INSERT INTO {table} VALUES (?,?,?,?,?,?,?,?,?)",
                            [(*r, "") for r in legacy_rows],
                        )
                db.execute(f"DELETE FROM {table} WHERE doc_id=?", (doc_id,))
                if dimension is not None:
                    prior = db.execute(f"SELECT vector FROM {table} WHERE vector IS NOT NULL LIMIT 1").fetchone()
                    if prior and len(json.loads(prior[0])) != dimension:
                        raise ValueError("Embedding dimension differs from topic")
                db.executemany(f"INSERT INTO {table} VALUES (?,?,?,?,?,?,?,?,?)", rows)
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise
        return {"status": "indexed", "docId": doc_id, "topicId": topic_id, "chunkCount": len(rows), "docRevision": doc_rev}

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
        scores = {}

        def rank(results):
            for position, (rowid, score) in enumerate(results, 1):
                if mode == "hybrid":
                    scores[rowid] = scores.get(rowid, 0) + 1 / (60 + position)
                else:
                    scores[rowid] = score

        with closing(sqlite3.connect(self.db_path)) as db:
            db.row_factory = sqlite3.Row
            db.execute("BEGIN")
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (table,)).fetchone():
                return []
            terms = re.findall(r"\w+", query_text)
            if mode != "intent" and terms:
                match = " OR ".join(f'"{term}"' for term in dict.fromkeys(terms))
                rank(db.execute(f"""SELECT rowid, -bm25({table}) FROM {table}
                    WHERE {table} MATCH ? ORDER BY 2 DESC, doc_id, start_char""", (match,)))
            if mode != "keyword" and embedding_fn is not None:
                target = _unit(embedding_fn(query_text))
                # shortcut: exact linear scan, revisit if topic size makes latency unacceptable.
                vectors = db.execute(f"""SELECT rowid, vector FROM {table}
                    WHERE vector IS NOT NULL ORDER BY doc_id, start_char""")
                matches = [(rid, math.fsum(a * b for a, b in zip(target, json.loads(raw), strict=True)))
                           for rid, raw in vectors]
                rank(sorted(matches, key=lambda pair: -pair[1]))
            hits = []
            for rid in sorted(scores, key=scores.get, reverse=True)[:top_k]:
                row = db.execute(f"SELECT * FROM {table} WHERE rowid=?", (rid,)).fetchone()
                item = {"topicId": topic_id, "docId": row["doc_id"], "title": row["title"],
                        "stratum": row["stratum"], "page": row["page"],
                        "start_char": row["start_char"], "end_char": row["end_char"],
                        "text": row["body"], "relevanceScore": scores[rid]}
                if "doc_rev" in row.keys() and row["doc_rev"]:
                    item["docRevision"] = row["doc_rev"]
                hits.append(item)
            return hits
