import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TermTip } from '../components/EvalGuide';
import { BrandLogo } from '../components/icons/BrandLogos';
import { IconPlus, IconSearch, IconShield, IconSidebarLeft, IconSidebarRight } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type { RealmId, ResearchDoc, ResearchQueryResult, ResearchTopic, StagedCitation } from '../transport/types';

interface ResearchViewProps {
  workspaceId: string;
  realm: RealmId;
  topics: ResearchTopic[];
  docs: ResearchDoc[];
  onAddDoc: (title: string, stratum: ResearchDoc['stratum'], topicId: string, text?: string) => void;
  onCompileToShadowRule: (doc: ResearchDoc) => void;
  onCiteInChat?: (citation: StagedCitation) => void;
}

export const ResearchView: React.FC<ResearchViewProps> = ({
  workspaceId,
  realm,
  topics,
  docs,
  onAddDoc,
  onCompileToShadowRule,
  onCiteInChat,
}) => {
  const [selectedTopicId, setSelectedTopicId] = useState<string>(topics[0]?.id ?? 'top-1');
  const [stratumFilter, setStratumFilter] = useState<'all' | ResearchDoc['stratum']>('all');
  const [retrievalMode, setRetrievalMode] = useState<'hybrid' | 'intent' | 'keyword'>('hybrid');
  const [query, setQuery] = useState('');
  const [is3D, setIs3D] = useState(!liveRyleClient.isLive);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [selectedDocId, setSelectedDocId] = useState<string>(docs[0]?.id ?? 'doc-1');
  const [addingDoc, setAddingDoc] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');
  const [newStratum, setNewStratum] = useState<ResearchDoc['stratum']>('your-docs');
  const [newTopicId, setNewTopicId] = useState(topics[0]?.id ?? 'top-1');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [paperIdent, setPaperIdent] = useState('');
  const [importingPaper, setImportingPaper] = useState(false);
  const [compiledBanner, setCompiledBanner] = useState<string | null>(null);
  const [liveQueryRes, setLiveQueryRes] = useState<ResearchQueryResult | null>(null);
  const querySeqRef = useRef(0);
  const scopeRef = useRef(`${realm}:${workspaceId}:${selectedTopicId}`);
  scopeRef.current = `${realm}:${workspaceId}:${selectedTopicId}`;

  const activeTopic = topics.find((t) => t.id === selectedTopicId) ?? topics[0];

  useEffect(() => {
    querySeqRef.current += 1;
    setLiveQueryRes(null);
  }, [realm, workspaceId, selectedTopicId]);

  const runLiveSearch = async (qOverride?: string, modeOverride?: 'hybrid' | 'intent' | 'keyword') => {
    const qVal = (qOverride ?? query).trim();
    const mVal = modeOverride ?? retrievalMode;
    if (!liveRyleClient.isLive || selectedTopicId === 'all' || (!qVal && mVal !== 'intent')) {
      setLiveQueryRes(null);
      return;
    }
    const seq = ++querySeqRef.current;
    const reqScope = scopeRef.current;
    const res = await liveRyleClient.queryTopicLive(workspaceId, selectedTopicId, qVal || 'summary', mVal);
    // Discard stale or cross-realm query responses (Codex Research implementation note)
    if (querySeqRef.current !== seq || scopeRef.current !== reqScope) return;
    setLiveQueryRes(res);
    if (res.hits[0]) setSelectedDocId(res.hits[0].id);
  };

  const filteredDocs = useMemo(() => {
    if (liveQueryRes && liveQueryRes.source === 'daemon') {
      return liveQueryRes.hits.filter((d) => stratumFilter === 'all' || d.stratum === stratumFilter);
    }
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (selectedTopicId !== 'all' && d.topicId !== selectedTopicId) return false;
      if (stratumFilter !== 'all' && d.stratum !== stratumFilter) return false;
      if (q && !d.title.toLowerCase().includes(q) && !d.verifiedQuote.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [docs, selectedTopicId, stratumFilter, query, liveQueryRes]);

  const activeDoc =
    filteredDocs.find((d) => d.id === selectedDocId) ?? docs.find((d) => d.id === selectedDocId) ?? filteredDocs[0] ?? docs[0];

  const handleAddDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const body = newText.trim() || `Approved workspace source: ${newTitle.trim()}`;
    const docId = `doc-${Date.now()}`;
    if (liveRyleClient.isLive) {
      const res = await liveRyleClient.ingestResearchDocument({
        workspaceId,
        topicId: newTopicId,
        docId,
        title: newTitle.trim(),
        stratum: newStratum,
        text: body,
      });
      if (res.status === 'quarantined') {
        setCompiledBanner(`Blocked by hygiene.py before indexing (${(res.codes ?? []).join(', ')})`);
        return;
      }
      setCompiledBanner(
        `Indexed "${newTitle.trim()}" into ${realm} SQLite topic ${newTopicId} (${res.chunkCount ?? 1} chunks${res.embeddingModel ? ` · ${res.embeddingModel}` : ''})`
      );
    }
    onAddDoc(newTitle.trim(), newStratum, newTopicId, body);
    setNewTitle('');
    setNewText('');
    setAddingDoc(false);
  };

  const handleLocalFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingFile(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read local file'));
        reader.readAsDataURL(file);
      });
      const title = newTitle.trim() || file.name.replace(/\.[^.]+$/, '');
      const res = await liveRyleClient.ingestResearchFile({
        workspaceId,
        topicId: newTopicId,
        fileName: file.name,
        fileBase64: dataUrl,
        title,
        stratum: newStratum,
      });
      if (res.status === 'quarantined') {
        setCompiledBanner(`Blocked "${file.name}" by hygiene.py before indexing (${(res.codes ?? []).join(', ')})`);
        return;
      }
      setCompiledBanner(
        res.partial
          ? `Partial extraction for "${file.name}" (${res.pageCount ?? 1}p, ${res.chunkCount ?? 1} chunks${res.ocrEngine ? ` · ${res.ocrEngine}` : ''}): some pages failed OCR or hit extraction limits (incomplete coverage).`
          : `Extracted & indexed "${file.name}" (${res.pageCount ?? 1}p, ${res.chunkCount ?? 1} chunks${res.ocrEngine ? ` · ${res.ocrEngine}` : ''}${res.embeddingModel ? ` · ${res.embeddingModel}` : ''}) into topic ${newTopicId}`
      );
      onAddDoc(title, newStratum, newTopicId, res.preview || `Indexed local file ${file.name}`);
      setNewTitle('');
      setNewText('');
      setAddingDoc(false);
    } catch (err) {
      setCompiledBanner(err instanceof Error ? err.message : 'Local PDF/DOCX extraction failed');
    } finally {
      setUploadingFile(false);
    }
  };

  return (
    <div className="research-shell">
      {/* Left 264px Topic Atlas & Source Strata (Lock #7A) */}
      {leftOpen && (
        <aside className="scroll-col topic-atlas">
          <div>
            <div className="section-heading">
              <span>Topic Clusters</span>
              <button type="button" className="icon-toggle" title="Add document to a topic" onClick={() => setAddingDoc((v) => !v)}>
                <IconPlus size={13} />
              </button>
            </div>

            {addingDoc && (
              <form
                onSubmit={handleAddDoc}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 8,
                  marginBottom: 10,
                  borderRadius: 'var(--radius-control)',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-recessed)',
                }}
              >
                <label
                  className="mini-btn"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: 28,
                    cursor: 'pointer',
                    borderStyle: 'dashed',
                  }}
                >
                  {uploadingFile ? 'Extracting / OCR locally...' : 'Drop / Choose PDF, Scan, Image, or DOCX'}
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg,.webp"
                    style={{ display: 'none' }}
                    disabled={uploadingFile}
                    onChange={(ev) => void handleLocalFilePick(ev)}
                  />
                </label>
                {liveRyleClient.isLive && (
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      className="input-field"
                      style={{ flex: 1, minWidth: 0, height: 26, fontSize: 11, fontFamily: 'var(--font-mono)' }}
                      placeholder="arXiv ID (2503.18813) or DOI"
                      value={paperIdent}
                      onChange={(e) => setPaperIdent(e.target.value)}
                    />
                    <button
                      type="button"
                      className="mini-btn"
                      style={{ height: 26, padding: '0 8px' }}
                      disabled={importingPaper || !paperIdent.trim()}
                      onClick={async () => {
                        setImportingPaper(true);
                        try {
                          const r = await liveRyleClient.importResearchPaper(workspaceId, newTopicId, paperIdent.trim());
                          if (r.status === 'indexed') {
                            setCompiledBanner(`Imported ${r.kind}:${r.identifier} ("${r.title}", ${r.chunkCount ?? 1} chunks · rev ${r.docRevision ?? 'ok'})`);
                            onAddDoc(r.title || paperIdent.trim(), 'papers', newTopicId, r.preview || r.title);
                            setPaperIdent('');
                            setAddingDoc(false);
                          } else {
                            setCompiledBanner(`Import blocked (${r.status}): ${r.reason ?? 'quarantined or not found'}`);
                          }
                        } catch (err) {
                          setCompiledBanner(err instanceof Error ? err.message : 'Paper import failed');
                        } finally {
                          setImportingPaper(false);
                        }
                      }}
                    >
                      {importingPaper ? '...' : 'Fetch'}
                    </button>
                  </div>
                )}
                {liveRyleClient.isLive && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    <span>Local OCR: Apple Vision ready</span>
                    <button
                      type="button"
                      className="text-link-btn"
                      title="Pull Zhipu GLM-OCR (0.9B) into local Ollama for scientific tables & formulas"
                      onClick={async () => {
                        setCompiledBanner('Pulling glm-ocr (0.9B) into local Ollama...');
                        const r = await liveRyleClient.pullOllamaModel('glm-ocr');
                        setCompiledBanner(r.ok ? `Local scientific OCR ready: glm-ocr (${r.status})` : `Ollama pull failed: ${r.status}`);
                      }}
                    >
                      + Pull glm-ocr (0.9B)
                    </button>
                  </div>
                )}
                <input
                  className="input-field"
                  placeholder="Document or Notebook title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
                <textarea
                  className="input-field"
                  style={{ height: 58, paddingTop: 6, resize: 'vertical' }}
                  placeholder="Paste approved document text to index locally..."
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                />
                <select className="select-field" value={newStratum} onChange={(e) => setNewStratum(e.target.value as ResearchDoc['stratum'])}>
                  <option value="your-docs">Your Docs (PDF / MD)</option>
                  <option value="notebooklm">NotebookLM Import</option>
                  <option value="papers">Scientific Paper</option>
                </select>
                <select className="select-field" value={newTopicId} onChange={(e) => setNewTopicId(e.target.value)}>
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>Topic: {t.name}</option>
                  ))}
                </select>
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button type="button" className="mini-btn" onClick={() => setAddingDoc(false)}>Cancel</button>
                  <button type="submit" className="mini-btn primary">Index</button>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <button
                type="button"
                className={`ws-card ${selectedTopicId === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedTopicId('all')}
              >
                <div className="ws-card-top">
                  <span className="ws-card-name">All Topics</span>
                  <span className="ws-depth-tag">{docs.length}</span>
                </div>
              </button>
              {topics.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`ws-card ${selectedTopicId === t.id ? 'active' : ''}`}
                  onClick={() => setSelectedTopicId(t.id)}
                >
                  <div className="ws-card-top">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: t.clusterColor, flexShrink: 0 }} />
                      <span className="ws-card-name">{t.name}</span>
                    </span>
                    <span className="ws-depth-tag">{t.docCount}</span>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    {t.coords}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="section-heading">
              <span>Source Strata</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {[
                { id: 'all', label: 'All Sources' },
                { id: 'your-docs', label: 'Your Docs (PDF / Reviews)' },
                { id: 'notebooklm', label: 'NotebookLM Sync' },
                { id: 'papers', label: 'Scientific Papers' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`chat-item ${stratumFilter === s.id ? 'active' : ''}`}
                  onClick={() => setStratumFilter(s.id as typeof stratumFilter)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    {s.id === 'notebooklm' && <BrandLogo brand="notebooklm" size={13} />}
                    <span>{s.label}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      )}

      {/* Center Dual-Plane Research Stage */}
      <section className="scroll-col research-center">
        <div className="research-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className={`icon-toggle ${leftOpen ? 'on' : ''}`} onClick={() => setLeftOpen((v) => !v)} title="Toggle Topic Atlas">
              <IconSidebarLeft size={15} />
            </button>
            <h1 className="page-title" style={{ fontSize: 26 }}>Research Corpus</h1>
            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              <TermTip term="hybrid_rag" compact>Hybrid + Exact Spans</TermTip>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!liveRyleClient.isLive && (
              <div className="seg-group">
                <button type="button" className={`seg-btn ${is3D ? 'active' : ''}`} onClick={() => setIs3D(true)}>
                  3D Nebula
                </button>
                <button type="button" className={`seg-btn ${!is3D ? 'active' : ''}`} onClick={() => setIs3D(false)}>
                  2D Table
                </button>
              </div>
            )}
            <button type="button" className={`icon-toggle ${rightOpen ? 'on' : ''}`} onClick={() => setRightOpen((v) => !v)} title="Toggle Verbatim Examiner">
              <IconSidebarRight size={15} />
            </button>
          </div>
        </div>

        {/* Hybrid / Intent / Keyword Query Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLiveSearch();
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <input
              className="input-field"
              style={{ width: '100%', paddingLeft: 30 }}
              placeholder="Search topic SQLite index by keyword, hybrid, or semantic intent (Enter)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span style={{ position: 'absolute', left: 9, top: 8, color: 'var(--ink-muted)', pointerEvents: 'none' }}>
              <IconSearch size={14} />
            </span>
          </div>
          <div className="seg-group">
            {(
              [
                { id: 'hybrid', tip: 'Best default: combines exact words + semantic meaning' },
                { id: 'intent', tip: 'Semantic meaning search via local embeddings' },
                { id: 'keyword', tip: 'Exact text match via local SQLite FTS5' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.tip}
                className={`seg-btn ${retrievalMode === m.id ? 'active' : ''}`}
                onClick={() => {
                  setRetrievalMode(m.id);
                  void runLiveSearch(query, m.id);
                }}
                style={{ textTransform: 'capitalize' }}
              >
                {m.id}
              </button>
            ))}
          </div>
          {liveRyleClient.isLive && (
            <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 10px' }}>
              Search SQLite
            </button>
          )}
        </form>

        {liveQueryRes && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
            <span className={`mono-tag ${liveQueryRes.status === 'ok' ? 'pass' : 'warn'}`}>
              {liveQueryRes.status === 'ok'
                ? `Live SQLite (${liveQueryRes.modeUsed}${liveQueryRes.embeddingModel ? ` · ${liveQueryRes.embeddingModel}` : ''}) · Realm: ${liveQueryRes.realm}`
                : `${liveQueryRes.status.toUpperCase()} · ${liveQueryRes.reason ?? 'No live hits'}`}
            </span>
            <button type="button" className="text-link-btn" onClick={() => setLiveQueryRes(null)}>
              Clear live search
            </button>
          </div>
        )}

        {/* Decorative Semantic Nebula only in Demo mode (Codex 6B: List + Split Reader in live mode) */}
        {is3D && !liveRyleClient.isLive && (
          <div className="art-stage" style={{ height: 240 }}>
            <img src="/art/semantic-nebula-3d.png" alt="3D Semantic Topic Vector Nebula" />
            <div className="art-overlay-chip">
              <div>
                <div style={{ fontSize: 13, color: 'var(--ink-primary)', fontWeight: 500 }}>
                  Active Cluster: {selectedTopicId === 'all' ? 'All Corpus Vectors' : activeTopic?.name}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  Hybrid BM25 + sqlite-vec retrieval ({retrievalMode} mode) · {filteredDocs.length} matched sources
                </div>
              </div>
              <span className="mono-tag pass">0% GPU idle</span>
            </div>
          </div>
        )}

        {/* Matched Documents List */}
        <div className="hairline-panel">
          {filteredDocs.map((doc) => (
            <button
              key={doc.id}
              type="button"
              className="hairline-row"
              style={{
                width: '100%',
                textAlign: 'left',
                background: activeDoc?.id === doc.id ? 'color-mix(in srgb, var(--accent) 8%, var(--bg-surface))' : 'transparent',
              }}
              onClick={() => {
                setSelectedDocId(doc.id);
                setRightOpen(true);
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {doc.stratum === 'notebooklm' && <BrandLogo brand="notebooklm" size={14} />}
                  <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{doc.title}</strong>
                  <span className="mono-tag">{doc.stratum}</span>
                  {doc.docRevision && <span className="mono-tag">rev {doc.docRevision}</span>}
                  {doc.partial && <span className="mono-tag warn">Partial OCR</span>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {doc.verifiedQuote}
                </div>
              </div>
              <span className="mono-tag pass" style={{ flexShrink: 0 }}>
                {Math.round(doc.relevanceScore * 100)}%
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Right 370px Newsreader Verbatim Examiner */}
      {rightOpen && activeDoc && (
        <aside className="scroll-col verbatim-examiner">
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              <IconShield size={12} /> Verbatim Reader
            </span>
            <span className={`mono-tag ${activeDoc.verified === true ? 'pass' : 'warn'}`}>
              {activeDoc.verified === true ? 'Matches extracted text' : 'Unverified / fixture'}
            </span>
          </div>

          <div>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 400, color: 'var(--ink-primary)', lineHeight: 1.2 }}>
              {activeDoc.title}
            </h2>
            <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-muted)' }}>
              {activeDoc.citationRef} · {activeDoc.yearOrDate}
              {activeDoc.ocrEngine ? ` · ${activeDoc.ocrEngine}` : ''}
            </div>
            {activeDoc.partial && (
              <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--warn)' }}>
                Incomplete extraction coverage: some pages failed OCR or exceeded limits.
              </div>
            )}
          </div>

          <blockquote className="verbatim-quote">{activeDoc.verifiedQuote}</blockquote>

          {compiledBanner && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--pass)', padding: 10, borderRadius: 'var(--radius-control)', background: 'var(--bg-recessed)', border: '1px solid var(--border-hairline)' }}>
              {compiledBanner}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
            {onCiteInChat && (
              <button
                type="button"
                className="mini-btn primary"
                style={{ height: 32 }}
                onClick={() => {
                  onCiteInChat({
                    docId: activeDoc.docId || activeDoc.id,
                    topicId: activeDoc.topicId,
                    title: activeDoc.title,
                    docRevision: activeDoc.docRevision || 'demo',
                    page: activeDoc.page ?? 1,
                    startChar: activeDoc.startChar ?? 0,
                    endChar: activeDoc.endChar ?? activeDoc.verifiedQuote.length,
                    quote: activeDoc.verifiedQuote,
                    verified: Boolean(activeDoc.verified),
                    partial: activeDoc.partial,
                    ocrEngine: activeDoc.ocrEngine,
                  });
                }}
              >
                Cite in Chat -&gt;
              </button>
            )}
            <button
              type="button"
              className="mini-btn"
              style={{ height: 30 }}
              onClick={() => {
                onCompileToShadowRule(activeDoc);
                setCompiledBanner(`Staged in Memory Shadow Gate (Z1) from "${activeDoc.title}"`);
              }}
            >
              Stage as Memory Lesson (Preview)
            </button>
          </div>
        </aside>
      )}
    </div>
  );
};
