import React, { useState } from 'react';
import { BrandLogo } from './icons/BrandLogos';
import { PACK_CATALOG } from '../transport/mockClient';
import type { DepthMode, PackId } from '../transport/types';

interface OnboardingModalProps {
  open: boolean;
  ollamaDetected: boolean;
  ollamaModels: string[];
  activePack: PackId;
  depth: DepthMode;
  onSelectPack: (pack: PackId) => void;
  onSelectDepth: (d: DepthMode) => void;
  onClose: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  ollamaDetected,
  ollamaModels,
  activePack,
  depth,
  onSelectPack,
  onSelectDepth,
  onClose,
}) => {
  const [step, setStep] = useState(0);
  const [apiKeyDraft, setApiKeyDraft] = useState('');

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        {step === 0 && (
          <>
            <div style={{ height: 220, position: 'relative', overflow: 'hidden', borderBottom: '1px solid var(--border-hairline)' }}>
              <img
                src="/art/torii-point-cloud.png"
                alt="Ryle Point-Cloud Torii Gateway"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            </div>
            <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BrandLogo brand="ryle" size={20} />
                <span className="mono-tag">Step 1 of 4 · Zero-Terminal Setup</span>
              </div>
              <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 400, color: 'var(--ink-primary)' }}>
                Welcome to Ryle
              </h2>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-body)' }}>
                One calm desktop workspace that routes across your local Ollama models and cloud frontier providers, backed by live evals and verified scientific research.
              </p>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" className="mini-btn" onClick={onClose}>Skip</button>
                <button type="button" className="mini-btn primary" style={{ height: 32, padding: '0 16px' }} onClick={() => setStep(1)}>
                  Choose Atmosphere -&gt;
                </button>
              </div>
            </div>
          </>
        )}

        {step === 1 && (
          <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <span className="mono-tag" style={{ alignSelf: 'flex-start' }}>Step 2 of 4 · Visual Atmosphere</span>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 400, color: 'var(--ink-primary)' }}>
              Pick your studio mood
            </h2>
            <div className="two-col-grid">
              {PACK_CATALOG.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`pack-card ${activePack === p.id ? 'active' : ''}`}
                  style={{ padding: 10 }}
                  onClick={() => onSelectPack(p.id)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13 }}>{p.name}</strong>
                    <span style={{ width: 12, height: 12, borderRadius: 3, background: p.accent }} />
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{p.posture}</div>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="mini-btn" onClick={() => setStep(0)}>Back</button>
              <button type="button" className="mini-btn primary" style={{ height: 32, padding: '0 16px' }} onClick={() => setStep(2)}>
                Connect Models -&gt;
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <span className="mono-tag" style={{ alignSelf: 'flex-start' }}>Step 3 of 4 · Local &amp; Cloud Models</span>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 400, color: 'var(--ink-primary)' }}>
              Local Ollama ready on Apple Silicon
            </h2>
            <div className="hairline-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink-primary)', fontWeight: 500 }}>
                  <BrandLogo brand="ollama" size={18} /> Ollama Auto-Detected
                </span>
                <span className="mono-tag pass">{ollamaDetected ? 'Connected' : 'Not Found'}</span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                {ollamaModels.join(' · ')}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>
                Optional: Seal a cloud provider key in macOS Keychain (never written to plaintext)
              </label>
              <input
                className="input-field"
                type="password"
                placeholder="sk-ant-... or AIza... (optional)"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="mini-btn" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="mini-btn primary" style={{ height: 32, padding: '0 16px' }} onClick={() => setStep(3)}>
                Choose Depth -&gt;
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <span className="mono-tag" style={{ alignSelf: 'flex-start' }}>Step 4 of 4 · Working Depth</span>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 400, color: 'var(--ink-primary)' }}>
              Start calm, go deep whenever you want
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                { id: 'simple' as DepthMode, title: 'Simple', desc: '5-item rail, Guided Evals with plain-English safety shields, zero clutter.' },
                { id: 'studio' as DepthMode, title: 'Studio (Recommended)', desc: 'Full 8-item cockpit, live Swarm Lane Split, Connections, and Market.' },
                { id: 'forensic' as DepthMode, title: 'Forensic', desc: 'Optical Prism bench, full verifier command traces, and cross-family judge logs.' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`pack-card ${depth === opt.id ? 'active' : ''}`}
                  style={{ padding: 12, gap: 4 }}
                  onClick={() => onSelectDepth(opt.id)}
                >
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 14 }}>{opt.title}</strong>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>{opt.desc}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="mini-btn" onClick={() => setStep(2)}>Back</button>
              <button type="button" className="mini-btn primary" style={{ height: 32, padding: '0 18px' }} onClick={onClose}>
                Enter Workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
