import json
import tempfile
import unittest
from pathlib import Path

from ryle.rag_index import TopicCorpusIndex


class CorpusTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.index = TopicCorpusIndex(self.root / "work.sqlite")

    def test_offsets_and_replacement(self):
        text = "é 🌊 north\r\n\fsecond\r\n--- Page 7 ---\r\n" + "word " * 480 + "south"
        result = self.index.ingest_document("t", "d", "Atlas", "papers", text)
        self.assertEqual(result["chunkCount"], 5)
        hits = self.index.query("t", "north second word south")
        self.assertEqual({h["page"] for h in hits}, {1, 2, 7})
        for h in hits:
            self.assertEqual(h["text"], text[h["start_char"]:h["end_char"]])
        self.assertEqual(self.index.query("t", "south")[0]["page"], 7)
        self.index.ingest_document("t", "d", "Atlas", "papers", "east")
        self.assertEqual(self.index.query("t", "south"), [])
        self.assertEqual(len(self.index.query("t", "east")), 1)

    def test_ranking_and_scope(self):
        def embed(text):
            return [0, 3] if "stone" in text else [2, 0]

        put = self.index.ingest_document
        put("A", "1", "Rock", "papers", "shore stone shore", embed)
        put("A", "2", "Sea", "papers", "shore sand", embed)
        put("A", "3", "Water", "papers", "ocean", embed)
        before = self.index.query("A", "shore", "keyword")
        self.assertEqual(before[0]["docId"], "1")
        put("a", "1", "Other", "papers", "shore private", embed)
        personal = TopicCorpusIndex(self.root / "personal.sqlite")
        personal.ingest_document("A", "1", "Other", "papers", "shore private", embed)
        self.assertEqual(before, self.index.query("A", "shore", "keyword"))
        self.assertEqual(self.index.query("A", "private"), [])
        self.assertEqual(self.index.query("a", "stone"), [])
        self.assertEqual(self.index.query("a' OR 1", "shore"), [])
        self.assertEqual(personal.query("A", "shore")[0]["title"], "Other")
        semantic = self.index.query("A", "shore", "intent", 2, embed)
        self.assertEqual([x["docId"] for x in semantic], ["2", "3"])
        self.assertEqual(semantic[0]["relevanceScore"], 1)
        fused = self.index.query("A", "shore", "hybrid", 1, embed)
        self.assertEqual(fused[0]["docId"], "2")
        self.assertAlmostEqual(fused[0]["relevanceScore"], 1/62 + 1/61)
        json.dumps(fused, allow_nan=False)

    def test_hygiene_precedes_embedding(self):
        put = self.index.ingest_document
        put("t", "d", "Original", "papers", "prior")
        result = put("t", "d", "Other", "papers", "untrusted\u202e", self.fail)
        self.assertEqual(result["status"], "quarantined")
        self.assertEqual(self.index.query("t", "prior")[0]["title"], "Original")
        self.assertEqual(self.index.query("t", "untrusted"), [])

    def test_bad_vectors_and_search(self):
        for vector in ([0], [float("nan")], []):
            with self.assertRaises(ValueError):
                self.index.ingest_document("t", "d", "title", "papers", "text", lambda _: vector)
        for mode in ("bad", "intent"):
            with self.assertRaises(ValueError):
                self.index.query("t", "text", mode)
        self.assertEqual(self.index.query("t", "text", top_k=0), [])

    def test_incompatible_replacement_rolls_back(self):
        for doc in ("x", "y"):
            self.index.ingest_document("t", doc, "title", "papers", "original", lambda _: [1, 0])
        with self.assertRaises(ValueError):
            self.index.ingest_document("t", "x", "title", "papers", "revised", lambda _: [1])
        self.assertEqual(len(self.index.query("t", "original")), 2)
        with self.assertRaises(ValueError):
            self.index.query("t", "original", "intent", embedding_fn=lambda _: [1])
