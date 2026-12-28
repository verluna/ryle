"""One authenticated Streamable HTTP session per operation. Callers authorize
the workspace, endpoint, tool and arguments before passing a scoped credential.
"""
from __future__ import annotations

import http.client
import ipaddress
import json
import math
import queue
import socket
import ssl
import threading
import time
from contextlib import suppress
from urllib.parse import urlsplit

from . import __version__, hygiene

_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")


def _remaining(deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError
    return remaining


def _resolve(host, port, deadline):
    # getaddrinfo has no portable per-call timeout. Its worker never sees credentials.
    answers = queue.Queue()

    def lookup():
        try:
            answers.put(socket.getaddrinfo(host, port, type=socket.SOCK_STREAM))
        except (OSError, UnicodeError):
            answers.put([])

    threading.Thread(target=lookup, daemon=True).start()
    try:
        return answers.get(timeout=_remaining(deadline))
    except queue.Empty:
        raise TimeoutError from None


def _target(url, allow_loopback, deadline):
    if not isinstance(url, str) or not url.isprintable() or any(c.isspace() for c in url):
        raise ValueError
    parts = urlsplit(url)
    host = parts.hostname
    if not host or parts.username is not None or "#" in url or "%" in host or "\\" in url:
        raise ValueError
    local = allow_loopback is True and host == "127.0.0.1"
    if parts.scheme != "https" and not (local and parts.scheme == "http"):
        raise ValueError
    port = parts.port if parts.port is not None else (443 if parts.scheme == "https" else 80)
    if not port:
        raise ValueError
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        addresses = _resolve(host, port, deadline)
    else:
        family = socket.AF_INET if literal.version == 4 else socket.AF_INET6
        addresses = [(family, None, None, None, (str(literal), port))]
    if not addresses:
        raise ValueError
    for family, _, _, _, addr in addresses:
        ip = ipaddress.ip_address(addr[0])
        if family not in (socket.AF_INET, socket.AF_INET6) or addr[1] != port:
            raise ValueError
        if local and str(ip) == "127.0.0.1":
            continue
        if local or not ip.is_global or ip.is_multicast or ip.is_reserved or getattr(ip, "ipv4_mapped", None):
            raise ValueError
    # Pin this validated numeric address for the entire session, retaining the
    # original hostname for Host, TLS certificate validation and SNI.
    return parts, addresses[0][0], addresses[0][4]


def validate_remote_mcp_url(url, *, allow_loopback=False) -> str:
    """Return the validated URL or raise ValueError. Each operation validates again."""
    try:
        _target(url, allow_loopback, time.monotonic() + 8)
    except (ValueError, OSError, TypeError):
        raise ValueError("Invalid or non-public MCP endpoint") from None
    return url


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, child in value.items():
            yield key
            yield from _strings(child)
    elif isinstance(value, (list, tuple)):
        for child in value:
            yield from _strings(child)


def _unsafe(value, token):
    text = "\n".join(_strings(value))
    return (token in text or token in json.dumps(value, ensure_ascii=False, allow_nan=False)
            or hygiene.scan_text(text, doc_mode=False)["status"] != "clean")


class _TooLarge(Exception):
    pass


def _response(resp, request_id, budget, deadline):
    """Stop at our JSON-RPC response, even if an SSE stream stays open."""
    kind = resp.headers.get_content_type()
    if kind == "application/json":
        data = resp.read(budget + 1)
        if len(data) > budget:
            raise _TooLarge
        return json.loads(data), budget - len(data)
    if kind != "text/event-stream":
        raise ValueError
    lines = []
    while True:
        _remaining(deadline)
        line = resp.readline(budget + 1)
        budget -= len(line)
        if budget < 0:
            raise _TooLarge
        if not line:
            raise ValueError
        line = line.rstrip(b"\r\n")
        if line.startswith(b"data:"):
            lines.append(line[5:].lstrip(b" "))
        elif not line and lines:
            raw = b"\n".join(lines)
            lines.clear()
            if raw:
                msg = json.loads(raw)
                if isinstance(msg, dict) and msg.get("id") == request_id and "method" not in msg:
                    return msg, budget


def _shutdown(sock):
    with suppress(OSError):
        sock.shutdown(socket.SHUT_RDWR)


def _session(url, token, timeout_s, max_bytes, allow_loopback, method, params):
    if not isinstance(token, str) or not token or not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError
    if not math.isfinite(timeout_s) or timeout_s <= 0 or type(max_bytes) is not int or max_bytes <= 0:
        raise ValueError
    deadline = time.monotonic() + timeout_s
    if _unsafe(params, token):
        return {"ok": False, "status": "quarantined", "quarantined": True}
    parts, family, addr = _target(url, allow_loopback, deadline)
    tls = ssl.create_default_context() if parts.scheme == "https" else None
    path = (parts.path or "/") + ("?" + parts.query if parts.query else "")
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "Accept": "application/json, text/event-stream"}
    budget = max_bytes

    def post(name, payload, rid=None):
        nonlocal budget
        rpc = {"jsonrpc": "2.0", "method": name, "params": payload}
        if rid is not None:
            rpc["id"] = rid
        body = json.dumps(rpc, allow_nan=False).encode()
        # No proxy, redirects, automatic replay or second hostname resolution.
        cls = http.client.HTTPSConnection if tls else http.client.HTTPConnection
        conn = cls(parts.hostname, addr[1], **({"context": tls} if tls else {}))
        timer = None
        try:
            sock = conn.sock = socket.socket(family, socket.SOCK_STREAM)
            sock.settimeout(_remaining(deadline))
            sock.connect(addr)
            if tls:
                sock.settimeout(_remaining(deadline))
                sock = conn.sock = tls.wrap_socket(sock, server_hostname=parts.hostname)
            # Socket timeouts alone reset on every read, including trickled headers.
            timer = threading.Timer(_remaining(deadline), _shutdown, (sock,))
            timer.daemon = True
            timer.start()
            _remaining(deadline)
            conn.request("POST", path, body, headers)
            with conn.getresponse() as resp:
                if rid is None and resp.status == 202:
                    return
                if rid is None or resp.status != 200:
                    raise ValueError
                msg, budget = _response(resp, rid, budget, deadline)
                _remaining(deadline)
                if (not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0"
                        or type(msg.get("id")) is not int or msg["id"] != rid
                        or "error" in msg or not isinstance(msg.get("result"), dict)):
                    raise ValueError
                if name == "initialize":
                    session_id = resp.getheader("Mcp-Session-Id")
                    if session_id:
                        if not session_id.isascii() or not session_id.isprintable() or " " in session_id:
                            raise ValueError
                        headers["Mcp-Session-Id"] = session_id
                return msg["result"]
        except (OSError, http.client.HTTPException, ValueError):
            _remaining(deadline)
            raise
        finally:
            if timer:
                timer.cancel()
            conn.close()

    init = post("initialize", {"protocolVersion": _VERSIONS[0], "capabilities": {},
                               "clientInfo": {"name": "ryle", "version": __version__}}, 1)
    if init.get("protocolVersion") not in _VERSIONS:
        raise ValueError
    headers["MCP-Protocol-Version"] = init["protocolVersion"]
    post("notifications/initialized", {})
    tools = []
    rid = 2
    while True:
        result = post(method, params, rid)
        if _unsafe(result, token):
            return {"ok": False, "status": "quarantined", "quarantined": True}
        if method == "tools/call":
            if type(result.get("isError", False)) is not bool or not isinstance(result.get("content"), list):
                raise ValueError
            return {"ok": not result.get("isError", False), "result": result, "trust": "untrusted_content"}
        page = result.get("tools")
        if not isinstance(page, list) or not all(
            isinstance(t, dict) and isinstance(t.get("name"), str) and t["name"].strip() for t in page
        ):
            raise ValueError
        tools.extend(page)
        cursor = result.get("nextCursor")
        if not cursor:
            return {"ok": True, "tools": tools, "trust": "untrusted_content"}
        if not isinstance(cursor, str) or cursor == params.get("cursor"):
            raise ValueError
        params = {"cursor": cursor}
        rid += 1


def _request(*args):
    # Never echo HTTP errors, reason phrases, server diagnostics or credentials.
    try:
        return _session(*args)
    except _TooLarge:
        status = "response_too_large"
    except TimeoutError:
        status = "timeout"
    except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError, OverflowError):
        status = "request_failed"
    return {"ok": False, "status": status}


def list_remote_mcp_tools(url, *, bearer_token, timeout_s=8.0, max_bytes=262144,
                          allow_loopback=False) -> dict:
    """List all pages within one budget. Raw metadata remains untrusted."""
    return _request(url, bearer_token, timeout_s, max_bytes, allow_loopback, "tools/list", {})


def call_remote_mcp_tool(url, tool_name, arguments, *, bearer_token, timeout_s=10.0,
                         max_bytes=262144, allow_loopback=False) -> dict:
    """Dispatch once. A transport failure does not establish that the tool did not run."""
    if not isinstance(tool_name, str) or not tool_name.strip() or not isinstance(arguments, dict):
        return {"ok": False, "status": "invalid_arguments"}
    return _request(url, bearer_token, timeout_s, max_bytes, allow_loopback,
                    "tools/call", {"name": tool_name, "arguments": arguments})
