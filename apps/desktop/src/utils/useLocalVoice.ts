import { useCallback, useEffect, useRef, useState } from 'react';
import { liveRyleClient } from '../transport/liveClient';

interface SpeechRecInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Unified local push-to-talk hook (RYL-V1) for Chat & Floating Widget.
 * 1) Uses local daemon parakeet-mlx / whisper-cli via MediaRecorder when available (zero cloud audio).
 * 2) Falls back cleanly to macOS WebKit on-device SpeechRecognition, or surfaces Fn+Fn guidance.
 */
export function useLocalVoice(workspaceId: string, onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    recRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setListening(false);
  }, []);

  useEffect(() => () => stop(), [stop]);

  const startWebKitFallback = useCallback(() => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const RecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!RecCtor) {
      setNote('Local ASR binary not installed and WebKit Speech unavailable; see Connections -> Local Tools for Parakeet MLX setup, or press Fn+Fn.');
      return;
    }
    try {
      const rec = new RecCtor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = navigator.language || 'en-US';
      rec.onresult = (ev) => {
        const finals: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          if (item?.isFinal && item[0]?.transcript) finals.push(item[0].transcript.trim());
        }
        const joined = finals.join(' ').trim();
        if (joined) onTranscript(joined);
      };
      rec.onerror = (ev) => {
        setListening(false);
        setNote(
          ev.error === 'not-allowed'
            ? 'Mic permission denied. Allow microphone in macOS System Settings or use Fn+Fn.'
            : `Voice stopped (${ev.error || 'unavailable'}).`
        );
      };
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };
      recRef.current = rec;
      setNote(null);
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setNote('Unable to start dictation here; use macOS Dictation (Fn+Fn).');
    }
  }, [onTranscript]);

  const toggle = useCallback(async () => {
    if (listening) {
      stop();
      return;
    }
    setNote(null);

    // Prefer 100% local daemon ASR (parakeet-mlx / whisper-cli) when live and MediaRecorder is supported
    if (liveRyleClient.isLive && typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const clis = await liveRyleClient.probeClis();
        const hasLocalAsr = Boolean(clis?.['parakeet-mlx']?.installed || clis?.['whisper-cli']?.installed);
        if (hasLocalAsr) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          streamRef.current = stream;
          const chunks: Blob[] = [];
          const recorder = new MediaRecorder(stream);
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) chunks.push(ev.data);
          };
          recorder.onstop = () => {
            stream.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
            const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            if (blob.size < 256) return;
            setTranscribing(true);
            const reader = new FileReader();
            reader.onload = async () => {
              try {
                const res = await liveRyleClient.transcribeVoice({
                  workspaceId,
                  audioBase64: String(reader.result || ''),
                  mimeType: blob.type || 'audio/webm',
                });
                if (res.ok && res.transcript) {
                  onTranscript(res.transcript);
                  setNote(`Transcribed locally via ${res.engine} (${res.latencyMs ?? 0}ms, 0 cloud bytes).`);
                } else {
                  setNote(res.note || 'Local transcription returned empty.');
                }
              } finally {
                setTranscribing(false);
              }
            };
            reader.readAsDataURL(blob);
          };
          recRef.current = recorder;
          setListening(true);
          recorder.start();
          return;
        }
      } catch {
        // Fall through cleanly to native WebKit SpeechRecognition
      }
    }

    startWebKitFallback();
  }, [listening, onTranscript, startWebKitFallback, stop, workspaceId]);

  return { listening, transcribing, note, clearNote: () => setNote(null), toggle, stop };
}
