"""Zero-dependency OAuth 2.1 PKCE (RFC 7636) loopback broker for Ryle remote MCPs.

Generates S256 code verifier/challenge + cryptographic state, binds an ephemeral
127.0.0.1:0 callback listener, validates state with constant-time comparison,
and never writes access or refresh tokens in plaintext to disk.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any


def generate_pkce_pair() -> tuple[str, str]:
    """Return (code_verifier, S256_code_challenge) per RFC 7636."""
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode("ascii")
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_authorize_url(
    auth_endpoint: str,
    *,
    client_id: str,
    redirect_uri: str,
    code_challenge: str,
    state: str,
    scope: str = "mcp:tools",
    resource: str = "",
) -> str:
    parsed = urllib.parse.urlparse(auth_endpoint)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("OAuth authorization endpoint must use https://")
    query: dict[str, str] = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "state": state,
        "scope": scope,
    }
    if resource:
        query["resource"] = resource
    return f"{auth_endpoint}?{urllib.parse.urlencode(query)}"


class LoopbackPkceSession:
    """Ephemeral 127.0.0.1:0 callback catcher for a single OAuth 2.1 PKCE handshake."""

    def __init__(self, *, expected_state: str, code_verifier: str, timeout_s: float = 180.0) -> None:
        self.expected_state = expected_state
        self.code_verifier = code_verifier
        self.timeout_s = timeout_s
        self.created_at = time.time()
        self.auth_code: str | None = None
        self.error: str | None = None
        self.done = threading.Event()
        self._server = self._bind_server()
        self.port = int(self._server.server_address[1])
        self.redirect_uri = f"http://127.0.0.1:{self.port}/callback"
        self._thread = threading.Thread(target=self._serve_once, daemon=True)
        self._thread.start()

    def _bind_server(self) -> HTTPServer:
        parent = self

        class _CallbackHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def do_GET(self) -> None:  # noqa: N802
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path != "/callback":
                    self.send_response(404)
                    self.end_headers()
                    return
                qs = urllib.parse.parse_qs(parsed.query)
                supplied_state = (qs.get("state") or [""])[0]
                code = (qs.get("code") or [""])[0]
                err = (qs.get("error") or [""])[0]
                if not supplied_state or not hmac.compare_digest(supplied_state, parent.expected_state):
                    parent.error = "state_mismatch"
                    parent.done.set()
                    self.send_response(400)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(b"Ryle OAuth error: state mismatch. Close this tab.")
                    return
                if err:
                    parent.error = err[:120]
                    parent.done.set()
                    self.send_response(400)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(b"Ryle OAuth cancelled or denied. Close this tab.")
                    return
                if not code:
                    parent.error = "missing_code"
                    parent.done.set()
                    self.send_response(400)
                    self.end_headers()
                    return
                parent.auth_code = code
                parent.done.set()
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.end_headers()
                self.wfile.write(b"Ryle OAuth callback received. You can close this tab and return to Ryle.")

        srv = HTTPServer(("127.0.0.1", 0), _CallbackHandler)
        srv.timeout = 1.0
        return srv

    def _serve_once(self) -> None:
        deadline = self.created_at + self.timeout_s
        try:
            while not self.done.is_set() and time.time() < deadline:
                self._server.handle_request()
        finally:
            self._server.server_close()

    def close(self) -> None:
        self.done.set()
        try:
            self._server.server_close()
        except OSError:
            pass


def exchange_pkce_code(
    token_endpoint: str,
    *,
    client_id: str,
    code: str,
    redirect_uri: str,
    code_verifier: str,
    timeout_s: float = 15.0,
) -> dict[str, Any]:
    """Exchange authorization code + PKCE verifier for token response over HTTPS."""
    parsed = urllib.parse.urlparse(token_endpoint)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("OAuth token endpoint must use https://")
    body = urllib.parse.urlencode(
        {
            "grant_type": "authorization_code",
            "client_id": client_id,
            "code": code,
            "redirect_uri": redirect_uri,
            "code_verifier": code_verifier,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        token_endpoint,
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, dict) or not data.get("access_token"):
        raise ValueError("OAuth token endpoint did not return an access_token")
    return data
