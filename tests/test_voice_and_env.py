"""Local Voice with stand-in engines that behave like the real ones, and the daemon token kept away from child processes."""
from __future__ import annotations

import base64
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

from ryle import daemon

# Like parakeet-mlx: result goes to {output-dir}/{name}.{format} (srt in the current folder by default), status text to stdout, always exit 0
PARAKEET = """#!/bin/sh
fmt=srt; dir=.; in=$1; shift
while [ $# -gt 0 ]; do case $1 in --output-format) fmt=$2;; --output-dir) dir=$2;; esac; shift 2; done
if [ -z "$FAKE_FAIL" ]; then mkdir -p "$dir"; b=$(basename "$in"); echo "fix the login test" > "$dir/${b%.*}.$fmt"; fi
echo "parakeet-tdt-0.6b-v3 transcription complete. Outputs saved in '$dir'."
"""
# Like whisper-cli: fails without a readable model
WHISPER = """#!/bin/sh
model=models/ggml-base.en.bin
while [ $# -gt 0 ]; do case $1 in -m) model=$2; shift;; esac; shift; done
[ -f "$model" ] || { echo "failed to open '$model'" >&2; exit 3; }
echo " fix the login test"
"""


class TestLocalVoice(unittest.TestCase):
    def setUp(self) -> None:
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.home = Path(td.name).resolve()
        self.bin, self.cwd = self.home / "bin", self.home / "cwd"
        self.bin.mkdir()
        self.cwd.mkdir()
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.cwd)
        env = mock.patch.dict(os.environ, {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home)})
        env.start()
        self.addCleanup(env.stop)
        self.st = daemon.RyleDaemonState(base_dir=self.home / "profiles", live_dispatch=False)

    def install(self, name: str, body: str) -> None:
        (self.bin / name).write_text(body)
        (self.bin / name).chmod(0o755)

    def model(self) -> None:
        (self.home / ".ryle" / "models").mkdir(parents=True)
        (self.home / ".ryle" / "models" / "ggml-base.en.bin").write_text("m")

    def say(self, **params) -> dict:
        clip = base64.b64encode(b"RIFF....WAVEfmt ").decode("ascii")
        return self.st.handle_rpc("voice.transcribe", {"realm": "personal", "workspaceId": "ws-1", "audioBase64": clip, "mimeType": "audio/wav", **params})

    def test_parakeet_returns_the_speech_and_leaves_no_file(self) -> None:
        self.install("parakeet-mlx", PARAKEET)
        res = self.say()
        self.assertEqual((res["ok"], res["engine"], res["transcript"]), (True, "parakeet-mlx", "fix the login test"))
        self.assertEqual(list(self.cwd.iterdir()), [])

    def test_parakeet_status_text_is_never_a_transcript(self) -> None:
        self.install("parakeet-mlx", PARAKEET)
        with mock.patch.dict(os.environ, {"FAKE_FAIL": "1"}):
            res = self.say()
        self.assertEqual((res["ok"], res["status"], res["transcript"]), (False, "error", ""))
        self.assertIn("ffmpeg", res["note"])

    def test_whisper_needs_a_model_and_then_uses_it(self) -> None:
        self.install("whisper-cli", WHISPER)
        res = self.say(engine="whisper-cpp")
        self.assertEqual((res["ok"], res["status"]), (False, "engine_unavailable"))
        self.assertIn("~/.ryle/models", res["note"])
        self.assertFalse({c["id"]: c for c in self.st._builtin_capabilities("personal", "ws-1")}["voice.transcribe"]["available"])
        self.model()
        self.assertEqual(self.say(engine="whisper-cpp")["transcript"], "fix the login test")
        self.assertTrue({c["id"]: c for c in self.st._builtin_capabilities("personal", "ws-1")}["voice.transcribe"]["available"])

    def test_engine_choice(self) -> None:
        self.install("parakeet-mlx", PARAKEET)
        self.install("whisper-cli", WHISPER)
        self.assertEqual(self.say(engine="whisper-cpp")["engine"], "parakeet-mlx")  # whisper has no model yet
        self.model()
        self.assertEqual([self.say(engine=e)["engine"] for e in ("whisper-cpp", "parakeet-mlx", "macos-dictation")], ["whisper-cli", "parakeet-mlx", "parakeet-mlx"])

    def test_timeout_is_a_clear_answer(self) -> None:
        self.install("parakeet-mlx", PARAKEET)
        with mock.patch("ryle.daemon.subprocess.run", side_effect=subprocess.TimeoutExpired(["parakeet-mlx"], 30)):
            res = self.say()
        self.assertEqual((res["ok"], res["status"]), (False, "error"))
        self.assertIn("downloads a speech model", res["note"])


class TestDaemonToken(unittest.TestCase):
    def test_child_processes_do_not_inherit_the_daemon_token(self) -> None:
        seen: list[str] = []
        with (
            mock.patch.dict(os.environ, {"RYLE_DAEMON_TOKEN": "secret-bearer"}),
            mock.patch("ryle.daemon.RyleDaemonState"),
            mock.patch("ryle.daemon.RyleRoutineScheduler"),
            mock.patch("ryle.daemon.make_handler") as handler,
            mock.patch("ryle.daemon.ThreadingHTTPServer") as server,
            mock.patch("builtins.print"),
        ):
            server.return_value.serve_forever.side_effect = lambda: seen.append(subprocess.run(["/usr/bin/env"], capture_output=True, text=True).stdout)
            daemon.serve_daemon(port=0)
        self.assertEqual(handler.call_args.kwargs["auth_token"], "secret-bearer")
        self.assertIn("PATH=", seen[0])
        self.assertNotIn("secret-bearer", seen[0])

    def test_token_on_stdin_is_accepted_and_invisible_to_ps(self) -> None:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        with tempfile.TemporaryDirectory() as home:
            env = {"PATH": "/usr/bin:/bin", "HOME": home, "PYTHONPATH": str(Path(daemon.__file__).parents[1])}
            cmd = [sys.executable, "-m", "ryle.cli", "daemon", "--port", str(port), "--token-stdin"]
            proc = subprocess.Popen(cmd, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.addCleanup(proc.wait)
            self.addCleanup(proc.kill)
            proc.stdin.write(b"stdin-secret\n")
            proc.stdin.close()

            def status(token: str) -> int:
                body = json.dumps({"id": 1, "method": "settings.get", "params": {"realm": "personal"}}).encode()
                req = urllib.request.Request(f"http://127.0.0.1:{port}/rpc", body, {"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
                try:
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        return resp.status
                except urllib.error.HTTPError as exc:
                    with exc:
                        return exc.code

            for _ in range(100):
                try:
                    self.assertEqual(status("wrong"), 401)
                    break
                except OSError:
                    time.sleep(0.05)
            self.assertEqual(status("stdin-secret"), 200)
            shown = subprocess.run(["ps", "eww", "-p", str(proc.pid)], capture_output=True, text=True).stdout
            self.assertIn("--token-stdin", shown)
            self.assertNotIn("stdin-secret", shown)
            proc.kill()
            proc.wait()

    def test_missing_stdin_token_refuses_to_start(self) -> None:
        for text in ("", "\n"):
            with self.subTest(repr(text)), mock.patch("sys.stdin", io.StringIO(text)), mock.patch("ryle.daemon.ThreadingHTTPServer") as server:
                with self.assertRaisesRegex(ValueError, "Fail-closed"):
                    daemon.serve_daemon(port=0, token_stdin=True)
                server.assert_not_called()


if __name__ == "__main__":
    unittest.main()
