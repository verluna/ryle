"""Stdlib-only Langfuse REST client (Cloud & Self-Hosted) for Ryle Evals Studio.

Supports Basic Auth via Keychain-sealed public/secret keys, dataset import with
hygiene scanning, and sanitized metadata-only trace/score ingestion. Never echoes
credentials in exceptions or return values.
"""
from __future__ import annotations

import base64
import ipaddress
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from . import hygiene

MAX_RESPONSE_BYTES = 512_000


def validate_langfuse_host(url: str) -> str:
    """Validate a Langfuse base URL (https public host, or loopback for self-hosted Docker)."""
    clean = str(url or "").strip().rstrip("/")
    if not clean or any(c.isspace() for c in clean):
        raise ValueError("Langfuse host URL cannot be empty or contain whitespace.")
    parsed = urllib.parse.urlsplit(clean)
    host = (parsed.hostname or "").strip().lower()
    if parsed.scheme not in {"https", "http"} or not host or parsed.username or parsed.password:
        raise ValueError("Langfuse host must be a valid https:// URL (or http://localhost for local self-hosted).")
    is_local = host in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme == "http" and not is_local:
        raise ValueError("Plain http:// is allowed only for localhost / 127.0.0.1 self-hosted Langfuse.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast:
            raise ValueError("Link-local and multicast Langfuse hosts are blocked.")
        if not is_local and not ip.is_global:
            raise ValueError("Private non-loopback IP Langfuse hosts are blocked.")
    except ValueError as exc:
        if "blocked" in str(exc):
            raise
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}".rstrip("/")


def _auth_header(public_key: str, secret_key: str) -> str:
    if not public_key.strip() or not secret_key.strip():
        raise ValueError("Both Langfuse public key and secret key are required.")
    raw = f"{public_key.strip()}:{secret_key.strip()}".encode("utf-8")
    return "Basic " + base64.b64encode(raw).decode("ascii")


def _http_json(
    method: str,
    url: str,
    *,
    auth: str,
    payload: dict[str, Any] | None = None,
    timeout_s: float = 8.0,
) -> tuple[int, Any]:
    headers = {
        "Authorization": auth,
        "Accept": "application/json",
        "User-Agent": "Ryle-Evals/1.0.0",
    }
    body: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            raw = resp.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                raise ValueError("Langfuse response exceeded 512 KB cap.")
            text = raw.decode("utf-8", errors="replace").strip()
            return int(resp.status), (json.loads(text) if text else {})
    except urllib.error.HTTPError as exc:
        return int(exc.code), {"error": f"HTTP {exc.code}"}
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, {"error": "network_unreachable"}
    except json.JSONDecodeError:
        return 0, {"error": "invalid_json"}


def test_langfuse_connection(
    host: str,
    public_key: str,
    secret_key: str,
    *,
    timeout_s: float = 6.0,
) -> dict[str, Any]:
    """Verify Langfuse host reachability and API key authentication without exposing secrets."""
    base = validate_langfuse_host(host)
    auth = _auth_header(public_key, secret_key)
    status, data = _http_json("GET", f"{base}/api/public/datasets?limit=5", auth=auth, timeout_s=timeout_s)
    if status == 200 and isinstance(data, dict):
        items = data.get("data") if isinstance(data.get("data"), list) else []
        names = [str(d.get("name")) for d in items if isinstance(d, dict) and d.get("name")]
        return {
            "ok": True,
            "status": "connected",
            "host": base,
            "datasetCount": len(names),
            "datasetNames": names[:10],
            "note": f"Authenticated with Langfuse ({base}). Found {len(names)} dataset(s).",
        }
    if status in (401, 403):
        return {
            "ok": False,
            "status": "auth_failed",
            "host": base,
            "datasetCount": 0,
            "datasetNames": [],
            "note": f"Langfuse rejected credentials (HTTP {status}). Check Public Key and Secret Key.",
        }
    return {
        "ok": False,
        "status": "unreachable" if status == 0 else f"http_{status}",
        "host": base,
        "datasetCount": 0,
        "datasetNames": [],
        "note": f"Could not reach Langfuse at {base} ({data.get('error', status) if isinstance(data, dict) else status}).",
    }


def fetch_langfuse_dataset_items(
    host: str,
    public_key: str,
    secret_key: str,
    dataset_name: str,
    *,
    limit: int = 25,
    timeout_s: float = 8.0,
) -> dict[str, Any]:
    """Fetch dataset items from Langfuse and convert clean items into Ryle verifiable paired cases."""
    base = validate_langfuse_host(host)
    ds = str(dataset_name or "").strip()
    if not ds:
        raise ValueError("Dataset name is required.")
    auth = _auth_header(public_key, secret_key)
    q = urllib.parse.urlencode({"datasetName": ds, "limit": max(1, min(50, int(limit)))})
    status, data = _http_json("GET", f"{base}/api/public/dataset-items?{q}", auth=auth, timeout_s=timeout_s)
    if status != 200 or not isinstance(data, dict):
        return {
            "ok": False,
            "status": "auth_failed" if status in (401, 403) else f"http_{status}",
            "items": [],
            "quarantinedCount": 0,
            "note": f"Failed to fetch Langfuse dataset '{ds}' (HTTP {status}).",
        }
    raw_items = data.get("data") if isinstance(data.get("data"), list) else []
    imported: list[dict[str, Any]] = []
    quarantined = 0
    for idx, item in enumerate(raw_items):
        if not isinstance(item, dict):
            continue
        inp = item.get("input")
        exp = item.get("expectedOutput")
        if isinstance(inp, dict):
            prompt = str(inp.get("prompt") or inp.get("question") or inp.get("query") or json.dumps(inp, ensure_ascii=False))
        else:
            prompt = str(inp or "").strip()
        if not prompt:
            continue
        if isinstance(exp, dict):
            expected_str = str(exp.get("contains") or exp.get("answer") or exp.get("expected") or json.dumps(exp, ensure_ascii=False))
        else:
            expected_str = str(exp or "").strip()
        hyg = hygiene.scan_text(f"{prompt}\n{expected_str}", doc_mode=False)
        if hyg.get("quarantined"):
            quarantined += 1
            continue
        item_id = str(item.get("id") or f"lf-{idx}")
        safe_id = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in f"lf-{item_id}")[:40]
        if expected_str:
            vspec: dict[str, Any] = {"type": "contains", "value": expected_str[:180]}
        else:
            vspec = {"type": "not_contains", "value": "Traceback (most recent call last)"}
        imported.append(
            {
                "id": safe_id,
                "input": {"prompt": prompt[:2000]},
                "verifierSpec": vspec,
                "source": f"langfuse:{ds}",
            }
        )
    return {
        "ok": True,
        "status": "ok",
        "datasetName": ds,
        "items": imported,
        "quarantinedCount": quarantined,
        "note": f"Pulled {len(imported)} clean item(s) from Langfuse dataset '{ds}'"
        + (f" ({quarantined} quarantined by hygiene.py)." if quarantined else "."),
    }


def push_langfuse_batch(
    host: str,
    public_key: str,
    secret_key: str,
    batch: list[dict[str, Any]],
    *,
    timeout_s: float = 8.0,
) -> dict[str, Any]:
    """Push sanitized trace/score events to Langfuse /api/public/ingestion."""
    base = validate_langfuse_host(host)
    if not batch:
        return {"ok": True, "status": "empty", "pushed": 0, "note": "No events to push."}
    auth = _auth_header(public_key, secret_key)
    ts_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    normalized = []
    for idx, ev in enumerate(batch[:100]):
        if not isinstance(ev, dict):
            continue
        item = dict(ev)
        item.setdefault("id", f"ryle-ev-{int(time.time() * 1000)}-{idx}")
        item.setdefault("timestamp", ts_iso)
        normalized.append(item)
    status, data = _http_json(
        "POST",
        f"{base}/api/public/ingestion",
        auth=auth,
        payload={"batch": normalized},
        timeout_s=timeout_s,
    )
    if status in (200, 201, 207):
        errs = data.get("errors") if isinstance(data, dict) and isinstance(data.get("errors"), list) else []
        return {
            "ok": len(errs) == 0,
            "status": "ok" if not errs else "partial",
            "pushed": len(normalized) - len(errs),
            "errorCount": len(errs),
            "note": f"Pushed {len(normalized) - len(errs)} event(s) to Langfuse ({base}).",
        }
    return {
        "ok": False,
        "status": "auth_failed" if status in (401, 403) else f"http_{status}",
        "pushed": 0,
        "errorCount": len(normalized),
        "note": f"Langfuse ingestion failed (HTTP {status}).",
    }


def fetch_langfuse_traces(
    host: str,
    public_key: str,
    secret_key: str,
    *,
    limit: int = 30,
    timeout_s: float = 8.0,
) -> dict[str, Any]:
    """Pull recent sanitized traces from Langfuse /api/public/traces for local Dashboard/Tracing views."""
    base = validate_langfuse_host(host)
    auth = _auth_header(public_key, secret_key)
    q = urllib.parse.urlencode({"limit": max(1, min(50, int(limit)))})
    status, data = _http_json("GET", f"{base}/api/public/traces?{q}", auth=auth, timeout_s=timeout_s)
    if status != 200 or not isinstance(data, dict):
        return {
            "ok": False,
            "status": "auth_failed" if status in (401, 403) else f"http_{status}",
            "traces": [],
            "quarantinedCount": 0,
            "note": f"Failed to pull Langfuse traces (HTTP {status}).",
        }
    raw_rows = data.get("data") if isinstance(data.get("data"), list) else []
    clean_rows: list[dict[str, Any]] = []
    quarantined = 0
    for r in raw_rows:
        if not isinstance(r, dict) or not r.get("id"):
            continue
        name = str(r.get("name") or "langfuse.trace")[:160]
        inp = r.get("input")
        out = r.get("output")
        inp_s = (inp if isinstance(inp, str) else json.dumps(inp, ensure_ascii=False))[:600] if inp is not None else ""
        out_s = (out if isinstance(out, str) else json.dumps(out, ensure_ascii=False))[:600] if out is not None else ""
        if hygiene.scan_text(f"{name}\n{inp_s}\n{out_s}", doc_mode=False).get("quarantined"):
            quarantined += 1
            continue
        lat_s = r.get("latency")
        lat_ms = int(float(lat_s) * 1000) if isinstance(lat_s, (int, float)) else 0
        cost = r.get("totalCost")
        cost_usd = float(cost) if isinstance(cost, (int, float)) else None
        clean_rows.append(
            {
                "id": f"lf-{str(r['id'])[:56]}",
                "name": name,
                "env": str(r.get("environment") or "langfuse")[:32],
                "sessionId": str(r.get("sessionId") or "") or None,
                "inputPreview": inp_s,
                "outputPreview": out_s,
                "costUsd": cost_usd,
                "latencyMs": max(0, lat_ms),
                "tags": [str(t)[:40] for t in (r.get("tags") or []) if isinstance(t, str)][:10],
            }
        )
    return {
        "ok": True,
        "status": "ok",
        "traces": clean_rows,
        "quarantinedCount": quarantined,
        "note": f"Pulled {len(clean_rows)} trace(s) from Langfuse ({base})"
        + (f" ({quarantined} quarantined by hygiene.py)." if quarantined else "."),
    }
