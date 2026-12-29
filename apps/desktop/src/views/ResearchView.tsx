import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TermTip } from '../components/EvalGuide';
import { IconPlus, IconSearch, IconShield, IconSidebarLeft, IconSidebarRight } from '../components/icons/UiIcons';
import { liveRyleClient } from '../transport/liveClient';
import type {
  NavTab,
  RealmId,
  ResearchDoc,
  ResearchDocumentDetail,
  ResearchDocumentItem,
  ResearchQueryResult,
  ResearchTopic,
  ResearchTopicItem,
  SavedHarnessConfig,
  StagedCitation,
} from '../transport/types';

interface ResearchViewProps {
  workspaceId: string;
  workspaceName: string;
  realm: RealmId;
  topics: ResearchTopic[];
  docs: ResearchDoc[];
  savedHarnesses?: SavedHarnessConfig[];
  onCiteInChat?: (citation: StagedCitation) => void;
  onNavigateTab?: (tab: NavTab) => void;
  onHarnessesRevisionBump?: (nextRevision: number) => void;
}

type StratumFilter = 'all' | 'your-docs' | 'notebooklm' | 'papers';
type AddMode = 'file' | 'paste' | 'paper';

interface ActiveSelection {
  topicId: string;
  docId: string;
  docRevision?: string;
  span?: { startChar: number; endChar: number };
  fallbackHit?: ResearchDoc;
}

function stratumLabel(s: string): string {
  if (s === 'your-docs') return 'Your Docs';
  if (s === 'notebooklm') return 'Notes';
  if (s === 'papers') return 'Papers';
  return s;
}

function embeddingBadge(t: ResearchTopicItem): { label: string; tone: 'pass' | 'warn' | 'neutral'; needsReindex: boolean } {
  if (t.docCount === 0) return { label: 'Empty', tone: 'neutral', needsReindex: false };
  if (t.embeddingState === 'mismatch') return { label: 'Model mismatch', tone: 'warn', needsReindex: true };
  if (t.embeddingState === 'incomplete' || t.unembeddedChunks > 0) {
    return { label: `${t.unembeddedChunks} unembedded`, tone: 'warn', needsReindex: true };
  }
  if (t.embeddingState === 'ready') return { label: 'Hybrid ready', tone: 'pass', needsReindex: false };
  return { label: 'Keyword only', tone: 'neutral', needsReindex: false };
}

function formatError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export const ResearchView: React.FC<ResearchViewProps> = ({
  workspaceId,
  workspaceName,
  realm,
  topics: demoTopics,
  docs: demoDocs,
  savedHarnesses = [],
  onCiteInChat,
  onNavigateTab,
  onHarnessesRevisionBump,
}) => {
  const isLive = liveRyleClient.isLive;

  // Layout rails
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  // Live SQLite corpus state
  const [liveTopics, setLiveTopics] = useState<ResearchTopicItem[]>([]);
  const [activeEmbeddingModel, setActiveEmbeddingModel] = useState<string | null>(null);
  const [liveDocs, setLiveDocs] = useState<ResearchDocumentItem[]>([]);
  const [loadingCorpus, setLoadingCorpus] = useState(false);
  const [corpusError, setCorpusError] = useState<string | null>(null);

  // Navigation & filters
  const [selectedTopicId, setSelectedTopicId] = useState<string>('all');
  const [stratumFilter, setStratumFilter] = useState<StratumFilter>('all');
  const [retrievalMode, setRetrievalMode] = useState<'hybrid' | 'intent' | 'keyword'>('hybrid');
  const [query, setQuery] = useState('');
  const [liveQueryRes, setLiveQueryRes] = useState<ResearchQueryResult | null>(null);
  const [searching, setSearching] = useState(false);

  // Topic CRUD
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [newTopicName, setNewTopicName] = useState('');
  const [renamingTopicId, setRenamingTopicId] = useState<string | null>(null);
  const [renameTopicDraft, setRenameTopicDraft] = useState('');
  const [confirmDeleteTopicId, setConfirmDeleteTopicId] = useState<string | null>(null);
  const [reindexingTopicId, setReindexingTopicId] = useState<string | null>(null);
  const [reindexProgress, setReindexProgress] = useState<string | null>(null);

  // Add Source drawer
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [addMode, setAddMode] = useState<AddMode>('file');
  const [targetTopicId, setTargetTopicId] = useState<string>('');
  const [quickTopicName, setQuickTopicName] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteStratum, setPasteStratum] = useState<'your-docs' | 'notebooklm' | 'papers'>('your-docs');
  const [paperIdent, setPaperIdent] = useState('');
  const [ingesting, setIngesting] = useState(false);

  // Banner feedback
  const [banner, setBanner] = useState<{ text: string; tone: 'pass' | 'warn' | 'error'; reindexTopicId?: string } | null>(null);

  // Reader state
  const [selection, setSelection] = useState<ActiveSelection | null>(null);
  const [docDetail, setDocDetail] = useState<ResearchDocumentDetail | null>(null);
  const [docDetailText, setDocDetailText] = useState<string>('');
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [confirmDeleteDocKey, setConfirmDeleteDocKey] = useState<string | null>(null);

  // Downstream action drawers inside reader
  const [memoryFormOpen, setMemoryFormOpen] = useState(false);
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memVerifier, setMemVerifier] = useState('python3 -m unittest');
  const [memSubmitting, setMemSubmitting] = useState(false);

  const [evalFormOpen, setEvalFormOpen] = useState(false);
  const [evalQuestion, setEvalQuestion] = useState('');
  const [evalExpected, setEvalExpected] = useState('');
  const [evalSubmitting, setEvalSubmitting] = useState(false);

  // Concurrency guards
  const scopeKey = `${realm}:${workspaceId}`;
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const querySeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  const refreshTopicsAndDocs = useCallback(
    async (topicOverride?: string, stratumOverride?: StratumFilter) => {
      if (!liveRyleClient.isLive) return;
      const reqScope = scopeRef.current;
      setLoadingCorpus(true);
      setCorpusError(null);
      try {
        const tRes = await liveRyleClient.listResearchTopics(workspaceId);
        if (scopeRef.current !== reqScope) return;
        if (!tRes.ok) {
          setCorpusError(tRes.error || 'Could not load Research topics.');
          setLiveTopics([]);
          setLiveDocs([]);
          return;
        }
        setLiveTopics(tRes.topics);
        setActiveEmbeddingModel(tRes.activeEmbeddingModel);

        const nextTopic = topicOverride ?? selectedTopicId;
        const validTopic =
          nextTopic === 'all' || tRes.topics.some((t) => t.topicId === nextTopic)
            ? nextTopic
            : 'all';
        if (validTopic !== selectedTopicId && topicOverride === undefined) {
          setSelectedTopicId(validTopic);
        }
        setTargetTopicId((prev) =>
          tRes.topics.some((t) => t.topicId === prev) ? prev : (tRes.topics[0]?.topicId ?? '')
        );

        const nextStratum = stratumOverride ?? stratumFilter;
        const dRes = await liveRyleClient.listResearchDocuments(workspaceId, {
          topicId: validTopic === 'all' ? undefined : validTopic,
          stratum: nextStratum === 'all' ? undefined : nextStratum,
        });
        if (scopeRef.current !== reqScope) return;
        if (!dRes.ok) {
          setCorpusError(dRes.error || 'Could not list documents.');
          setLiveDocs([]);
        } else {
          setLiveDocs(dRes.documents);
        }
      } catch (err) {
        if (scopeRef.current === reqScope) {
          setCorpusError(formatError(err, 'Failed to load Research corpus.'));
        }
      } finally {
        if (scopeRef.current === reqScope) setLoadingCorpus(false);
      }
    },
    [workspaceId, selectedTopicId, stratumFilter]
  );

  // Reset on realm / workspace change
  useEffect(() => {
    querySeqRef.current += 1;
    detailSeqRef.current += 1;
    setSelectedTopicId('all');
    setStratumFilter('all');
    setQuery('');
    setLiveQueryRes(null);
    setSelection(null);
    setDocDetail(null);
    setDocDetailText('');
    setDetailError(null);
    setBanner(null);
    setConfirmDeleteTopicId(null);
    setConfirmDeleteDocKey(null);
    setMemoryFormOpen(false);
    setEvalFormOpen(false);
    if (liveRyleClient.isLive) {
      void refreshTopicsAndDocs('all', 'all');
    }
  }, [realm, workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fetch documents when topic or stratum changes in live mode
  useEffect(() => {
    querySeqRef.current += 1;
    setLiveQueryRes(null);
    if (!liveRyleClient.isLive) return;
    const reqScope = scopeRef.current;
    void liveRyleClient
      .listResearchDocuments(workspaceId, {
        topicId: selectedTopicId === 'all' ? undefined : selectedTopicId,
        stratum: stratumFilter === 'all' ? undefined : stratumFilter,
      })
      .then((res) => {
        if (scopeRef.current !== reqScope) return;
        if (res.ok) setLiveDocs(res.documents);
      });
  }, [selectedTopicId, stratumFilter, workspaceId]);

  // Fetch verified verbatim document detail when selection changes
  const loadDocumentDetail = useCallback(
    async (sel: ActiveSelection, offset = 0, append = false) => {
      if (!liveRyleClient.isLive) return;
      const seq = ++detailSeqRef.current;
      const reqScope = scopeRef.current;
      setLoadingDetail(true);
      setDetailError(null);
      try {
        const detail = await liveRyleClient.getResearchDocument(workspaceId, sel.topicId, sel.docId, {
          docRevision: sel.docRevision || undefined,
          offset,
          limit: 20000,
          span: !append ? sel.span : undefined,
        });
        if (detailSeqRef.current !== seq || scopeRef.current !== reqScope) return;
        setDocDetail(detail);
        setDocDetailText((prev) => (append ? `${prev}${detail.text}` : detail.text));
      } catch (err) {
        if (detailSeqRef.current === seq && scopeRef.current === reqScope) {
          setDetailError(formatError(err, 'Could not read document from disk.'));
          setDocDetail(null);
        }
      } finally {
        if (detailSeqRef.current === seq && scopeRef.current === reqScope) {
          setLoadingDetail(false);
        }
      }
    },
    [workspaceId]
  );

  useEffect(() => {
    setConfirmDeleteDocKey(null);
    setMemoryFormOpen(false);
    setEvalFormOpen(false);
    if (!selection) {
      setDocDetail(null);
      setDocDetailText('');
      setDetailError(null);
      return;
    }
    if (liveRyleClient.isLive) {
      void loadDocumentDetail(selection, 0, false);
    }
  }, [selection, loadDocumentDetail]);

  const handleRunSearch = async (qOverride?: string, modeOverride?: 'hybrid' | 'intent' | 'keyword') => {
    const qVal = (qOverride ?? query).trim();
    const mVal = modeOverride ?? retrievalMode;
    if (!qVal) {
      setLiveQueryRes(null);
      return;
    }
    const seq = ++querySeqRef.current;
    const reqScope = scopeRef.current;
    setSearching(true);
    try {
      const res = await liveRyleClient.queryTopicLive(workspaceId, selectedTopicId, qVal, mVal, 12);
      if (querySeqRef.current !== seq || scopeRef.current !== reqScope) return;
      setLiveQueryRes(res);
      if (res.hits[0]) {
        const h = res.hits[0];
        setSelection({
          topicId: h.topicId,
          docId: h.docId || h.id,
          docRevision: h.docRevision,
          span:
            typeof h.startChar === 'number' && typeof h.endChar === 'number' && h.endChar > h.startChar
              ? { startChar: h.startChar, endChar: h.endChar }
              : undefined,
          fallbackHit: h,
        });
        setRightOpen(true);
      }
    } finally {
      if (querySeqRef.current === seq && scopeRef.current === reqScope) setSearching(false);
    }
  };

  const handleCreateTopic = async (nameInput: string): Promise<string | null> => {
    const trimmed = nameInput.trim();
    if (!trimmed) return null;
    try {
      const res = await liveRyleClient.createResearchTopic(workspaceId, trimmed);
      if (!res.ok || !res.topic) {
        setBanner({ text: res.error || 'Could not create topic.', tone: 'error' });
        return null;
      }
      const createdId = res.topic.topicId;
      setNewTopicName('');
      setQuickTopicName('');
      setCreatingTopic(false);
      setSelectedTopicId(createdId);
      setTargetTopicId(createdId);
      setBanner({ text: `Created topic "${res.topic.name}".`, tone: 'pass' });
      await refreshTopicsAndDocs(createdId);
      return createdId;
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not create topic.'), tone: 'error' });
      return null;
    }
  };

  const handleRenameTopic = async (topicId: string) => {
    const trimmed = renameTopicDraft.trim();
    if (!trimmed) return;
    try {
      const res = await liveRyleClient.renameResearchTopic(workspaceId, topicId, trimmed);
      if (res.ok && res.topic) {
        setRenamingTopicId(null);
        setRenameTopicDraft('');
        setBanner({ text: `Renamed topic to "${res.topic.name}".`, tone: 'pass' });
        await refreshTopicsAndDocs();
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not rename topic.'), tone: 'error' });
    }
  };

  const handleDeleteTopic = async (topicId: string) => {
    try {
      const res = await liveRyleClient.deleteResearchTopic(workspaceId, topicId);
      if (res.ok) {
        setConfirmDeleteTopicId(null);
        if (selectedTopicId === topicId) setSelectedTopicId('all');
        if (selection?.topicId === topicId) setSelection(null);
        if (typeof res.activeHarnessesRevision === 'number') {
          onHarnessesRevisionBump?.(res.activeHarnessesRevision);
        }
        const unlinkNote =
          res.unlinkedHarnessIds.length > 0
            ? ` Unlinked ${res.unlinkedHarnessIds.length} harness${res.unlinkedHarnessIds.length === 1 ? '' : 'es'}.`
            : '';
        setBanner({
          text: `Deleted topic and scrubbed ${res.removedDocuments} document${res.removedDocuments === 1 ? '' : 's'} from SQLite.${unlinkNote}`,
          tone: 'pass',
        });
        await refreshTopicsAndDocs('all');
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not delete topic.'), tone: 'error' });
    }
  };

  const handleReindexTopic = async (topicId: string) => {
    if (!liveRyleClient.isLive || reindexingTopicId) return;
    setReindexingTopicId(topicId);
    setReindexProgress('Starting...');
    const reqScope = scopeRef.current;
    try {
      let guard = 0;
      while (guard < 40) {
        guard += 1;
        const res = await liveRyleClient.reindexResearchTopic(workspaceId, topicId);
        if (scopeRef.current !== reqScope) return;
        setReindexProgress(`${res.embeddedChunks} / ${res.totalChunks} chunks`);
        if (res.status === 'done') {
          setBanner({
            text: `Re-indexed ${res.embeddedChunks} chunks with ${res.embeddingModel || 'local embeddings'}.`,
            tone: 'pass',
          });
          await refreshTopicsAndDocs();
          return;
        }
        if (res.status === 'unavailable') {
          setBanner({
            text: 'Local embedding model is not running in Ollama. Pull nomic-embed-text or search by keyword.',
            tone: 'warn',
          });
          return;
        }
      }
      setBanner({ text: 'Re-index paused after 40 batches. Click Re-index again to continue.', tone: 'warn', reindexTopicId: topicId });
    } catch (err) {
      setBanner({ text: formatError(err, 'Re-index failed.'), tone: 'error' });
    } finally {
      if (scopeRef.current === reqScope) {
        setReindexingTopicId(null);
        setReindexProgress(null);
      }
    }
  };

  const handleFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !targetTopicId) return;
    setIngesting(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file from disk.'));
        reader.readAsDataURL(file);
      });
      const res = await liveRyleClient.ingestResearchFile({
        workspaceId,
        topicId: targetTopicId,
        fileName: file.name,
        fileBase64: dataUrl,
        title: file.name.replace(/\.[^.]+$/, ''),
        stratum: pasteStratum,
      });
      if (res.status === 'quarantined') {
        setBanner({ text: `Blocked "${file.name}" by hygiene check (${(res.codes ?? []).join(', ')}).`, tone: 'error' });
        return;
      }
      const unemb = res.unembeddedChunks ?? 0;
      const parts = [
        `Indexed "${file.name}" (${res.pageCount ?? 1}p, ${res.chunkCount ?? 1} chunks`,
        res.ocrEngine ? `, ${res.ocrEngine}` : '',
        ').',
        res.partial ? ' Partial extraction: some pages hit limits or failed OCR.' : '',
        unemb > 0 ? ` ${unemb} chunks saved keyword-only; re-index to enable meaning search.` : '',
      ];
      setBanner({
        text: parts.join(''),
        tone: res.partial || unemb > 0 ? 'warn' : 'pass',
        reindexTopicId: unemb > 0 ? targetTopicId : undefined,
      });
      setAddPanelOpen(false);
      await refreshTopicsAndDocs(selectedTopicId === 'all' ? 'all' : targetTopicId);
      if (res.docId) {
        setSelection({ topicId: targetTopicId, docId: res.docId, docRevision: res.docRevision || undefined });
        setRightOpen(true);
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Local file extraction failed.'), tone: 'error' });
    } finally {
      setIngesting(false);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTopicId || !pasteText.trim()) return;
    setIngesting(true);
    try {
      const title = pasteTitle.trim() || 'Untitled note';
      const res = await liveRyleClient.ingestResearchDocument({
        workspaceId,
        topicId: targetTopicId,
        title,
        stratum: pasteStratum,
        text: pasteText,
      });
      if (res.status === 'quarantined') {
        setBanner({ text: `Blocked by hygiene check (${(res.codes ?? []).join(', ')}).`, tone: 'error' });
        return;
      }
      const unemb = res.unembeddedChunks ?? 0;
      setBanner({
        text:
          unemb > 0
            ? `Indexed "${title}" (${res.chunkCount ?? 1} chunks, ${unemb} unembedded). Re-index for meaning search.`
            : `Indexed "${title}" (${res.chunkCount ?? 1} chunks${res.embeddingModel ? `, ${res.embeddingModel}` : ''}).`,
        tone: unemb > 0 ? 'warn' : 'pass',
        reindexTopicId: unemb > 0 ? targetTopicId : undefined,
      });
      setPasteTitle('');
      setPasteText('');
      setAddPanelOpen(false);
      await refreshTopicsAndDocs(selectedTopicId === 'all' ? 'all' : targetTopicId);
      if (res.docId) {
        setSelection({ topicId: targetTopicId, docId: res.docId, docRevision: res.docRevision || undefined });
        setRightOpen(true);
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not index text.'), tone: 'error' });
    } finally {
      setIngesting(false);
    }
  };

  const handlePaperImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTopicId || !paperIdent.trim()) return;
    setIngesting(true);
    try {
      const res = await liveRyleClient.importResearchPaper(workspaceId, targetTopicId, paperIdent.trim());
      if (res.status === 'indexed') {
        const unemb = res.unembeddedChunks ?? 0;
        setBanner({
          text: `Imported abstract for ${res.kind}:${res.identifier} ("${res.title}", ${res.chunkCount ?? 1} chunks).${unemb > 0 ? ' Re-index for meaning search.' : ''}`,
          tone: unemb > 0 ? 'warn' : 'pass',
          reindexTopicId: unemb > 0 ? targetTopicId : undefined,
        });
        setPaperIdent('');
        setAddPanelOpen(false);
        await refreshTopicsAndDocs(selectedTopicId === 'all' ? 'all' : targetTopicId);
        if (res.docId) {
          setSelection({ topicId: targetTopicId, docId: res.docId, docRevision: res.docRevision || undefined });
          setRightOpen(true);
        }
      } else {
        setBanner({ text: `Paper import blocked (${res.status}): ${res.reason ?? (res.codes ?? []).join(', ')}.`, tone: 'error' });
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Paper import failed.'), tone: 'error' });
    } finally {
      setIngesting(false);
    }
  };

  const handleDeleteDocument = async (topicId: string, docId: string) => {
    try {
      const res = await liveRyleClient.deleteResearchDocument(workspaceId, topicId, docId);
      if (res.ok) {
        setConfirmDeleteDocKey(null);
        setSelection(null);
        setLiveQueryRes(null);
        setBanner({
          text: `Deleted document (${res.removedRevisions} revision${res.removedRevisions === 1 ? '' : 's'}) and erased its text from SQLite.`,
          tone: 'pass',
        });
        await refreshTopicsAndDocs();
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not delete document.'), tone: 'error' });
    }
  };

  const handleProposeMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim() || !memVerifier.trim()) return;
    setMemSubmitting(true);
    try {
      const res = await liveRyleClient.proposeRefinement({
        kind: 'memory',
        title: memTitle.trim(),
        rationale: `Grounded in ${docDetail?.document.title || 'Research document'} (rev ${docDetail?.document.docRevision || 'n/a'}).`,
        content: memContent.trim(),
        verifierCmd: memVerifier.trim(),
      });
      if (res.ok) {
        setMemoryFormOpen(false);
        setBanner({ text: `Proposed Memory rule "${res.entry.title}" in Shadow Gate (Z1).`, tone: 'pass' });
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not propose Memory rule.'), tone: 'error' });
    } finally {
      setMemSubmitting(false);
    }
  };

  const handleSaveEvalCase = async (e: React.FormEvent) => {
    e.preventDefault();
    const quoteText = docDetail?.span?.quote || docDetailText.slice(0, 600);
    const fullPrompt = `${evalQuestion.trim()}\n\nSource excerpt:\n${quoteText}`.trim();
    if (!evalQuestion.trim() || !evalExpected.trim()) return;
    if (fullPrompt.length > 2000) {
      setBanner({ text: `Eval prompt is ${fullPrompt.length} chars (max 2,000). Shorten the question or pick a shorter span.`, tone: 'error' });
      return;
    }
    setEvalSubmitting(true);
    try {
      const res = await liveRyleClient.savePairedEvalCase({
        workspaceId,
        prompt: fullPrompt,
        verifierType: 'contains',
        verifierValue: evalExpected.trim(),
      });
      if (res.ok) {
        setEvalFormOpen(false);
        setEvalQuestion('');
        setEvalExpected('');
        setBanner({ text: `Saved held-out Eval case (${res.caseCount} cases in workspace suite).`, tone: 'pass' });
      }
    } catch (err) {
      setBanner({ text: formatError(err, 'Could not save Eval case.'), tone: 'error' });
    } finally {
      setEvalSubmitting(false);
    }
  };

  // Harnesses linked to the active workspace / topic
  const linkedHarnessesForTopic = useMemo(() => {
    return savedHarnesses.filter((h) => {
      const links = h.researchTopics ?? [];
      if (selectedTopicId === 'all') return links.some((l) => l.workspaceId === workspaceId);
      return links.some((l) => l.workspaceId === workspaceId && l.topicId === selectedTopicId);
    });
  }, [savedHarnesses, workspaceId, selectedTopicId]);

  const topicNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of liveTopics) m.set(t.topicId, t.name);
    for (const t of demoTopics) if (!m.has(t.id)) m.set(t.id, t.name);
    return m;
  }, [liveTopics, demoTopics]);

  const filteredDemoDocs = useMemo(() => {
    if (isLive) return [];
    const q = query.trim().toLowerCase();
    return demoDocs.filter((d) => {
      if (selectedTopicId !== 'all' && d.topicId !== selectedTopicId) return false;
      if (stratumFilter !== 'all' && d.stratum !== stratumFilter) return false;
      if (q && !d.title.toLowerCase().includes(q) && !d.verifiedQuote.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [isLive, demoDocs, selectedTopicId, stratumFilter, query]);

  const searchHits = useMemo(() => {
    if (!liveQueryRes) return null;
    return liveQueryRes.hits.filter((h) => stratumFilter === 'all' || h.stratum === stratumFilter);
  }, [liveQueryRes, stratumFilter]);

  const totalLiveDocs = useMemo(() => liveTopics.reduce((sum, t) => sum + t.docCount, 0), [liveTopics]);
  const selectedTopicObj = liveTopics.find((t) => t.topicId === selectedTopicId) ?? null;

  const canCiteSelected = Boolean(
    isLive && docDetail && docDetail.verified && docDetail.document.docRevision && onCiteInChat
  );

  const openMemoryDrawer = () => {
    const docTitle = docDetail?.document.title || selection?.fallbackHit?.title || 'Research finding';
    const quote = docDetail?.span?.quote || docDetailText.slice(0, 320);
    setMemTitle(`Follow ${docTitle}`);
    setMemContent(quote);
    setEvalFormOpen(false);
    setMemoryFormOpen((v) => !v);
  };

  const openEvalDrawer = () => {
    const docTitle = docDetail?.document.title || selection?.fallbackHit?.title || 'source';
    setEvalQuestion(`According to "${docTitle}", what is the exact policy or value stated in the excerpt?`);
    setEvalExpected('');
    setMemoryFormOpen(false);
    setEvalFormOpen((v) => !v);
  };

  const currentEvalPromptLength = useMemo(() => {
    const quoteText = docDetail?.span?.quote || docDetailText.slice(0, 600);
    return `${evalQuestion.trim()}\n\nSource excerpt:\n${quoteText}`.trim().length;
  }, [evalQuestion, docDetail, docDetailText]);

  return (
    <div className="research-shell">
      {/* Left Rail: Topic Atlas, Strata, & Harness Links */}
      {leftOpen && (
        <aside className="scroll-col topic-atlas">
          <div>
            <div className="section-heading">
              <span>Topics ({isLive ? liveTopics.length : demoTopics.length})</span>
              {isLive && (
                <button
                  type="button"
                  className="icon-toggle"
                  title="New topic"
                  onClick={() => setCreatingTopic((v) => !v)}
                >
                  <IconPlus size={13} />
                </button>
              )}
            </div>

            {isLive && creatingTopic && (
              <form
                className="research-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateTopic(newTopicName);
                }}
              >
                <input
                  className="input-field"
                  placeholder="Topic name (e.g. Refund Policy)"
                  maxLength={80}
                  value={newTopicName}
                  onChange={(e) => setNewTopicName(e.target.value)}
                  autoFocus
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button type="button" className="mini-btn" onClick={() => setCreatingTopic(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="mini-btn primary" disabled={!newTopicName.trim()}>
                    Create
                  </button>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button
                type="button"
                className={`ws-card ${selectedTopicId === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedTopicId('all')}
              >
                <div className="ws-card-top">
                  <span className="ws-card-name">All Topics</span>
                  <span className="ws-depth-tag">{isLive ? totalLiveDocs : demoDocs.length}</span>
                </div>
              </button>

              {isLive
                ? liveTopics.map((t) => {
                    const emb = embeddingBadge(t);
                    const isSelected = selectedTopicId === t.topicId;
                    const isRenaming = renamingTopicId === t.topicId;
                    const isDeleting = confirmDeleteTopicId === t.topicId;
                    const isReindexing = reindexingTopicId === t.topicId;

                    return (
                      <div key={t.topicId} className={`ws-card research-topic-card ${isSelected ? 'active' : ''}`}>
                        {isRenaming ? (
                          <form
                            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleRenameTopic(t.topicId);
                            }}
                          >
                            <input
                              className="input-field"
                              maxLength={80}
                              value={renameTopicDraft}
                              onChange={(e) => setRenameTopicDraft(e.target.value)}
                              autoFocus
                            />
                            <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end' }}>
                              <button type="button" className="mini-btn" onClick={() => setRenamingTopicId(null)}>
                                Cancel
                              </button>
                              <button type="submit" className="mini-btn primary" disabled={!renameTopicDraft.trim()}>
                                Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="research-topic-btn"
                              onClick={() => setSelectedTopicId(t.topicId)}
                            >
                              <div className="ws-card-top">
                                <span className="ws-card-name">{t.name}</span>
                                <span className="ws-depth-tag">{t.docCount}</span>
                              </div>
                              <div className="research-topic-meta">
                                <span className={`research-dot ${emb.tone}`} />
                                <span>{isReindexing ? `Re-indexing (${reindexProgress ?? '...'})` : emb.label}</span>
                              </div>
                            </button>

                            {isSelected && (
                              <div className="research-topic-actions">
                                {emb.needsReindex && (
                                  <button
                                    type="button"
                                    className="text-link-btn accent"
                                    disabled={Boolean(reindexingTopicId)}
                                    onClick={() => void handleReindexTopic(t.topicId)}
                                  >
                                    {isReindexing ? 'Re-indexing...' : 'Re-index'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="text-link-btn"
                                  onClick={() => {
                                    setRenamingTopicId(t.topicId);
                                    setRenameTopicDraft(t.name);
                                    setConfirmDeleteTopicId(null);
                                  }}
                                >
                                  Rename
                                </button>
                                {isDeleting ? (
                                  <>
                                    <button
                                      type="button"
                                      className="text-link-btn"
                                      style={{ color: 'var(--danger, #e5484d)' }}
                                      onClick={() => void handleDeleteTopic(t.topicId)}
                                    >
                                      Confirm delete
                                    </button>
                                    <button
                                      type="button"
                                      className="text-link-btn"
                                      onClick={() => setConfirmDeleteTopicId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    className="text-link-btn"
                                    onClick={() => setConfirmDeleteTopicId(t.topicId)}
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })
                : demoTopics.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`ws-card ${selectedTopicId === t.id ? 'active' : ''}`}
                      onClick={() => setSelectedTopicId(t.id)}
                    >
                      <div className="ws-card-top">
                        <span className="ws-card-name">{t.name}</span>
                        <span className="ws-depth-tag">{t.docCount}</span>
                      </div>
                    </button>
                  ))}

              {isLive && !loadingCorpus && liveTopics.length === 0 && (
                <div className="research-empty-hint">
                  No topics in {workspaceName} yet. Create a topic before adding files or papers.
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="section-heading">
              <span>Source Strata</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {(
                [
                  { id: 'all', label: 'All Sources' },
                  { id: 'your-docs', label: 'Your Docs' },
                  { id: 'notebooklm', label: 'Notes' },
                  { id: 'papers', label: 'Papers' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`chat-item ${stratumFilter === s.id ? 'active' : ''}`}
                  onClick={() => setStratumFilter(s.id)}
                >
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Harness Grounding Connection Card */}
          <div className="research-rail-card">
            <div className="section-heading" style={{ padding: 0, marginBottom: 6 }}>
              <span>Linked Harnesses</span>
              <span className="mono-tag">{linkedHarnessesForTopic.length}</span>
            </div>
            {linkedHarnessesForTopic.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {linkedHarnessesForTopic.map((h) => (
                  <div key={h.id} className="research-harness-row">
                    <span style={{ fontSize: 12, color: 'var(--ink-primary)' }}>{h.name || h.id}</span>
                    <span className={`mono-tag ${h.researchCloudAllowed ? 'warn' : 'pass'}`}>
                      {h.researchCloudAllowed ? 'Cloud opt-in' : 'Local only'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
                No harnesses link {selectedTopicObj ? `"${selectedTopicObj.name}"` : 'topics in this workspace'} yet.
              </div>
            )}
            {onNavigateTab && (
              <button
                type="button"
                className="text-link-btn accent"
                style={{ marginTop: 8, textAlign: 'left' }}
                onClick={() => onNavigateTab('agents')}
              >
                Link topics in Harnesses -&gt;
              </button>
            )}
          </div>

          {isLive && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-muted)', padding: '0 4px' }}>
              Embedder: {activeEmbeddingModel || 'none (keyword search only)'}
            </div>
          )}
        </aside>
      )}

      {/* Center Stage: Search, Add Source, & Document / Hit Feed */}
      <section className="scroll-col research-center">
        <div className="research-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`icon-toggle ${leftOpen ? 'on' : ''}`}
              onClick={() => setLeftOpen((v) => !v)}
              title="Toggle Topic Atlas"
            >
              <IconSidebarLeft size={15} />
            </button>
            <h1 className="page-title" style={{ fontSize: 24, margin: 0 }}>
              Research
            </h1>
            <span className="mono-tag">{realm === 'work' ? 'Work' : 'Personal'} / {workspaceName}</span>
            <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              <TermTip term="hybrid_rag" compact>Verified Spans</TermTip>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isLive && (
              <button
                type="button"
                className={`mini-btn ${addPanelOpen ? '' : 'primary'}`}
                style={{ height: 30, padding: '0 12px' }}
                onClick={() => {
                  setAddPanelOpen((v) => !v);
                  if (selectedTopicId !== 'all') setTargetTopicId(selectedTopicId);
                }}
              >
                {addPanelOpen ? 'Close Add Source' : '+ Add Source'}
              </button>
            )}
            <button
              type="button"
              className={`icon-toggle ${rightOpen ? 'on' : ''}`}
              onClick={() => setRightOpen((v) => !v)}
              title="Toggle Verbatim Reader"
            >
              <IconSidebarRight size={15} />
            </button>
          </div>
        </div>

        {!isLive && (
          <div className="research-banner warn">
            Offline Demo Mode: start the local Ryle daemon to create topics, upload PDFs, import papers, and verify spans against disk.
          </div>
        )}

        {corpusError && (
          <div className="research-banner error">
            <span>{corpusError}</span>
            <button type="button" className="text-link-btn" onClick={() => void refreshTopicsAndDocs()}>
              Retry
            </button>
          </div>
        )}

        {banner && (
          <div className={`research-banner ${banner.tone}`}>
            <span>{banner.text}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              {banner.reindexTopicId && (
                <button
                  type="button"
                  className="mini-btn primary"
                  disabled={Boolean(reindexingTopicId)}
                  onClick={() => void handleReindexTopic(banner.reindexTopicId!)}
                >
                  Re-index now
                </button>
              )}
              <button type="button" className="text-link-btn" onClick={() => setBanner(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Add Source Drawer */}
        {isLive && addPanelOpen && (
          <div className="hairline-panel research-add-panel">
            {liveTopics.length === 0 ? (
              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateTopic(quickTopicName);
                }}
              >
                <div style={{ fontSize: 13, color: 'var(--ink-primary)', fontWeight: 500 }}>
                  Create your first topic in {workspaceName}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Documents always live inside a saved topic so harnesses can link them cleanly without mixing workspaces.
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input-field"
                    style={{ flex: 1 }}
                    placeholder="e.g. Architecture Notes, Customer Contracts, Papers"
                    maxLength={80}
                    value={quickTopicName}
                    onChange={(e) => setQuickTopicName(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="mini-btn primary" disabled={!quickTopicName.trim()}>
                    Create Topic
                  </button>
                </div>
              </form>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div className="seg-group">
                    {(
                      [
                        { id: 'file', label: 'Upload File' },
                        { id: 'paste', label: 'Paste Text' },
                        { id: 'paper', label: 'Import Paper' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`seg-btn ${addMode === m.id ? 'active' : ''}`}
                        onClick={() => setAddMode(m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      className="select-field"
                      style={{ height: 28 }}
                      value={targetTopicId}
                      onChange={(e) => setTargetTopicId(e.target.value)}
                      aria-label="Target topic"
                    >
                      {liveTopics.map((t) => (
                        <option key={t.topicId} value={t.topicId}>
                          Topic: {t.name}
                        </option>
                      ))}
                    </select>
                    {addMode !== 'paper' && (
                      <select
                        className="select-field"
                        style={{ height: 28 }}
                        value={pasteStratum}
                        onChange={(e) => setPasteStratum(e.target.value as 'your-docs' | 'notebooklm' | 'papers')}
                        aria-label="Source stratum"
                      >
                        <option value="your-docs">Your Docs</option>
                        <option value="notebooklm">Notes</option>
                        <option value="papers">Papers</option>
                      </select>
                    )}
                  </div>
                </div>

                {addMode === 'file' && (
                  <label className="research-dropzone">
                    <span style={{ fontSize: 13, color: 'var(--ink-primary)', fontWeight: 500 }}>
                      {ingesting ? 'Extracting and indexing locally...' : 'Choose PDF, DOCX, Markdown, Text, or Image (max 10 MB)'}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      Extracted strictly on this Mac, scanned by hygiene.py, and stored with a SHA-256 snapshot for verbatim citations.
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg,.webp"
                      style={{ display: 'none' }}
                      disabled={ingesting}
                      onChange={(e) => void handleFileUpload(e)}
                    />
                  </label>
                )}

                {addMode === 'paste' && (
                  <form style={{ display: 'flex', flexDirection: 'column', gap: 8 }} onSubmit={(e) => void handlePasteSubmit(e)}>
                    <input
                      className="input-field"
                      placeholder="Document title (max 300 chars)"
                      maxLength={300}
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                    />
                    <textarea
                      className="input-field"
                      style={{ height: 96, paddingTop: 8, resize: 'vertical' }}
                      placeholder="Paste approved text to index locally..."
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button type="button" className="mini-btn" onClick={() => setAddPanelOpen(false)}>
                        Cancel
                      </button>
                      <button type="submit" className="mini-btn primary" disabled={ingesting || !pasteText.trim()}>
                        {ingesting ? 'Indexing...' : 'Index Text'}
                      </button>
                    </div>
                  </form>
                )}

                {addMode === 'paper' && (
                  <form style={{ display: 'flex', flexDirection: 'column', gap: 8 }} onSubmit={(e) => void handlePaperImport(e)}>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input-field"
                        style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                        placeholder="arXiv ID (e.g. 2503.18813) or DOI (e.g. 10.1145/...)"
                        value={paperIdent}
                        onChange={(e) => setPaperIdent(e.target.value)}
                      />
                      <button type="submit" className="mini-btn primary" disabled={ingesting || !paperIdent.trim()}>
                        {ingesting ? 'Fetching...' : 'Fetch Abstract'}
                      </button>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      Fetches title, authors, and abstract only from export.arxiv.org or api.crossref.org. Redirects are refused and full PDFs are never downloaded automatically.
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        )}

        {/* Search Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunSearch();
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <input
              className="input-field"
              style={{ width: '100%', paddingLeft: 30 }}
              placeholder={
                selectedTopicObj
                  ? `Search "${selectedTopicObj.name}" by keyword or meaning (Enter)...`
                  : `Search all topics in ${workspaceName} (Enter)...`
              }
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!e.target.value.trim()) setLiveQueryRes(null);
              }}
            />
            <span style={{ position: 'absolute', left: 9, top: 8, color: 'var(--ink-muted)', pointerEvents: 'none' }}>
              <IconSearch size={14} />
            </span>
          </div>
          <div className="seg-group">
            {(
              [
                { id: 'hybrid', label: 'Hybrid', tip: 'Exact words plus local embedding meaning' },
                { id: 'intent', label: 'Meaning', tip: 'Local embedding similarity only' },
                { id: 'keyword', label: 'Keyword', tip: 'Exact SQLite FTS5 match only' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.tip}
                className={`seg-btn ${retrievalMode === m.id ? 'active' : ''}`}
                onClick={() => {
                  setRetrievalMode(m.id);
                  if (query.trim()) void handleRunSearch(query, m.id);
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
          <button type="submit" className="mini-btn primary" style={{ height: 30, padding: '0 12px' }} disabled={searching || !query.trim()}>
            {searching ? 'Searching...' : 'Search'}
          </button>
        </form>

        {/* Live Search Status Strip */}
        {liveQueryRes && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                className={`mono-tag ${
                  liveQueryRes.status === 'ok'
                    ? 'pass'
                    : liveQueryRes.status === 'empty' || liveQueryRes.status === 'unconfigured'
                      ? ''
                      : 'warn'
                }`}
              >
                {liveQueryRes.status === 'ok'
                  ? `${searchHits?.length ?? 0} match${searchHits?.length === 1 ? '' : 'es'} (${liveQueryRes.modeUsed || retrievalMode})`
                  : liveQueryRes.status === 'empty' || liveQueryRes.status === 'unconfigured'
                    ? 'No matching passages'
                    : `${liveQueryRes.status}: ${liveQueryRes.reason || 'Search limited'}`}
              </span>
              {liveQueryRes.embeddingMismatch && selectedTopicObj && (
                <button
                  type="button"
                  className="text-link-btn accent"
                  disabled={Boolean(reindexingTopicId)}
                  onClick={() => void handleReindexTopic(selectedTopicObj.topicId)}
                >
                  Re-index topic
                </button>
              )}
            </div>
            <button
              type="button"
              className="text-link-btn"
              onClick={() => {
                setLiveQueryRes(null);
                setQuery('');
              }}
            >
              Clear search
            </button>
          </div>
        )}

        {/* Center List: Search Hits OR Document Catalog */}
        <div className="hairline-panel">
          {searchHits ? (
            searchHits.length > 0 ? (
              searchHits.map((hit) => {
                const isActive =
                  selection?.topicId === hit.topicId &&
                  selection?.docId === (hit.docId || hit.id) &&
                  selection?.span?.startChar === hit.startChar;
                return (
                  <button
                    key={hit.id}
                    type="button"
                    className={`hairline-row research-list-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelection({
                        topicId: hit.topicId,
                        docId: hit.docId || hit.id,
                        docRevision: hit.docRevision,
                        span:
                          typeof hit.startChar === 'number' && typeof hit.endChar === 'number' && hit.endChar > hit.startChar
                            ? { startChar: hit.startChar, endChar: hit.endChar }
                            : undefined,
                        fallbackHit: hit,
                      });
                      setRightOpen(true);
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="mono-tag">#{hit.rank ?? 1}</span>
                        <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{hit.title}</strong>
                        <span className="mono-tag">{stratumLabel(hit.stratum)}</span>
                        {selectedTopicId === 'all' && (
                          <span className="mono-tag">{topicNameById.get(hit.topicId) ?? hit.topicId}</span>
                        )}
                        <span className="mono-tag">p.{hit.page ?? 1}</span>
                        {hit.partial && <span className="mono-tag warn">Partial OCR</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {hit.verifiedQuote}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      {(hit.matchedBy ?? []).map((kind) => (
                        <span key={kind} className={`mono-tag ${kind === 'meaning' ? 'pass' : ''}`}>
                          {kind}
                        </span>
                      ))}
                      <span className={`mono-tag ${hit.verified ? 'pass' : 'warn'}`}>
                        {hit.verified ? 'Verified' : 'Unverified'}
                      </span>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="research-empty-stage">
                <div style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>No passages matched "{query}".</div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Try fewer words, switch to Keyword mode, or check if a topic needs re-indexing for meaning search.
                </div>
              </div>
            )
          ) : isLive ? (
            liveDocs.length > 0 ? (
              liveDocs.map((doc) => {
                const isActive = selection?.topicId === doc.topicId && selection?.docId === doc.docId && !selection?.span;
                return (
                  <button
                    key={`${doc.topicId}:${doc.docId}`}
                    type="button"
                    className={`hairline-row research-list-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelection({
                        topicId: doc.topicId,
                        docId: doc.docId,
                        docRevision: doc.docRevision || undefined,
                      });
                      setRightOpen(true);
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{doc.title}</strong>
                        <span className="mono-tag">{stratumLabel(doc.stratum)}</span>
                        {selectedTopicId === 'all' && (
                          <span className="mono-tag">{topicNameById.get(doc.topicId) ?? doc.topicId}</span>
                        )}
                        {doc.abstractOnly && <span className="mono-tag">Abstract only</span>}
                        {doc.partial && <span className="mono-tag warn">Partial OCR</span>}
                        {!doc.docRevision && <span className="mono-tag warn">Legacy: re-add to cite</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {doc.preview || 'Click to inspect stored source text.'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {doc.pageCount ? <span className="mono-tag">{doc.pageCount}p</span> : null}
                      <span className="mono-tag">{doc.chunkCount} ch</span>
                      {doc.docRevision ? <span className="mono-tag">rev {doc.docRevision}</span> : null}
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="research-empty-stage">
                <div style={{ fontSize: 14, color: 'var(--ink-primary)', fontWeight: 500 }}>
                  {loadingCorpus
                    ? 'Loading workspace corpus...'
                    : liveTopics.length === 0
                      ? `No Research topics in ${workspaceName} yet`
                      : `No documents in ${selectedTopicObj ? `"${selectedTopicObj.name}"` : workspaceName} yet`}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', maxWidth: 420 }}>
                  Upload PDFs, DOCX, notes, or arXiv/DOI abstracts. Every source stays isolated inside this workspace and realm, verified by SHA-256 before reaching any model.
                </div>
                {!loadingCorpus && (
                  <button
                    type="button"
                    className="mini-btn primary"
                    onClick={() => {
                      setAddPanelOpen(true);
                      if (selectedTopicId !== 'all') setTargetTopicId(selectedTopicId);
                    }}
                  >
                    {liveTopics.length === 0 ? '+ Create First Topic' : '+ Add Source'}
                  </button>
                )}
              </div>
            )
          ) : (
            filteredDemoDocs.map((doc) => (
              <button
                key={doc.id}
                type="button"
                className={`hairline-row research-list-row ${selection?.docId === doc.id ? 'active' : ''}`}
                onClick={() => {
                  setSelection({ topicId: doc.topicId, docId: doc.id, docRevision: doc.docRevision, fallbackHit: doc });
                  setRightOpen(true);
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <strong style={{ color: 'var(--ink-primary)', fontSize: 13.5, fontWeight: 500 }}>{doc.title}</strong>
                    <span className="mono-tag">{stratumLabel(doc.stratum)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {doc.verifiedQuote}
                  </div>
                </div>
                <span className="mono-tag warn">Demo</span>
              </button>
            ))
          )}
        </div>
      </section>

      {/* Right Rail: Verbatim Reader & Downstream Grounding Actions */}
      {rightOpen && (
        <aside className="scroll-col verbatim-examiner">
          <div className="section-heading" style={{ padding: 0 }}>
            <span className="section-heading-left">
              <IconShield size={12} /> Verbatim Reader
            </span>
            {isLive && docDetail ? (
              <span className={`mono-tag ${docDetail.verified ? 'pass' : 'warn'}`}>
                {!docDetail.document.docRevision
                  ? 'Legacy import'
                  : docDetail.verified
                    ? 'Verified on disk'
                    : 'Modified on disk'}
              </span>
            ) : !isLive && selection?.fallbackHit ? (
              <span className="mono-tag warn">Offline demo</span>
            ) : null}
          </div>

          {!selection ? (
            <div className="research-empty-hint" style={{ marginTop: 12 }}>
              Select a document or search hit to inspect its verified text on disk, cite it in Chat, propose a Memory rule, or save an Eval case.
            </div>
          ) : isLive ? (
            loadingDetail && !docDetail ? (
              <div className="research-empty-hint">Reading verified source from disk...</div>
            ) : detailError ? (
              <div className="research-banner error">{detailError}</div>
            ) : docDetail ? (
              <>
                <div>
                  <h2 className="research-reader-title">{docDetail.document.title}</h2>
                  <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className="mono-tag">{stratumLabel(docDetail.document.stratum)}</span>
                    {docDetail.document.docRevision && <span className="mono-tag">rev {docDetail.document.docRevision}</span>}
                    {docDetail.span ? (
                      <span className="mono-tag">p.{docDetail.span.page}</span>
                    ) : docDetail.document.pageCount ? (
                      <span className="mono-tag">{docDetail.document.pageCount}p</span>
                    ) : null}
                    {docDetail.document.ocrEngine && <span className="mono-tag">{docDetail.document.ocrEngine}</span>}
                    {docDetail.document.abstractOnly && <span className="mono-tag">Abstract only</span>}
                    {docDetail.document.partial && <span className="mono-tag warn">Partial extraction</span>}
                  </div>
                </div>

                {!docDetail.document.docRevision ? (
                  <div className="research-banner warn">
                    Imported by an older Ryle version without a revision hash. Re-add this document to enable verified citations.
                  </div>
                ) : !docDetail.verified ? (
                  <div className="research-banner error">
                    Stored snapshot hash does not match revision {docDetail.document.docRevision}. Ryle withholds unverified text from chat and citations.
                  </div>
                ) : docDetail.span ? (
                  <div className="research-reader-body">
                    <blockquote className="verbatim-quote">
                      <span>{docDetail.span.before}</span>
                      <mark className="research-quote-mark">{docDetail.span.quote}</mark>
                      <span>{docDetail.span.after}</span>
                    </blockquote>
                  </div>
                ) : (
                  <div className="research-reader-body">
                    <pre className="research-plain-text">{docDetailText || docDetail.document.preview}</pre>
                    {docDetail.nextOffset !== null && (
                      <button
                        type="button"
                        className="mini-btn"
                        style={{ marginTop: 8 }}
                        disabled={loadingDetail}
                        onClick={() => void loadDocumentDetail(selection, docDetail.nextOffset!, true)}
                      >
                        {loadingDetail
                          ? 'Loading...'
                          : `Load more (${docDetailText.length.toLocaleString()} / ${docDetail.totalChars.toLocaleString()} chars)`}
                      </button>
                    )}
                  </div>
                )}

                {/* Downstream Actions */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="mini-btn primary"
                    style={{ height: 32 }}
                    disabled={!canCiteSelected}
                    title={
                      canCiteSelected
                        ? 'Attach this verified span reference to Chat'
                        : 'Only verified documents with a revision hash can be cited'
                    }
                    onClick={() => {
                      if (!docDetail || !onCiteInChat) return;
                      const spanStart = selection.span?.startChar ?? 0;
                      const fallbackEnd = Math.min(docDetail.totalChars || docDetailText.length, 800);
                      const spanEnd = selection.span?.endChar ?? fallbackEnd;
                      if (spanEnd <= spanStart) return;
                      onCiteInChat({
                        topicId: docDetail.document.topicId,
                        docId: docDetail.document.docId,
                        docRevision: docDetail.document.docRevision,
                        startChar: spanStart,
                        endChar: spanEnd,
                        title: docDetail.document.title,
                        page: docDetail.span?.page ?? 1,
                        quote: docDetail.span?.quote ?? docDetailText.slice(0, Math.min(400, spanEnd)),
                        verified: docDetail.verified,
                        partial: docDetail.document.partial,
                        ocrEngine: docDetail.document.ocrEngine,
                      });
                    }}
                  >
                    Cite in Chat -&gt;
                  </button>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="mini-btn" style={{ flex: 1, height: 30 }} onClick={openMemoryDrawer}>
                      Propose Memory Rule
                    </button>
                    <button type="button" className="mini-btn" style={{ flex: 1, height: 30 }} onClick={openEvalDrawer}>
                      Save to Evals
                    </button>
                  </div>

                  {memoryFormOpen && (
                    <form className="research-drawer-form" onSubmit={(e) => void handleProposeMemory(e)}>
                      <div style={{ fontSize: 11, color: 'var(--warn)', lineHeight: 1.45 }}>
                        Memory is shared across all workspaces in {realm === 'work' ? 'Work' : 'Personal'} and is included when a cloud harness runs.
                      </div>
                      <input
                        className="input-field"
                        placeholder="Rule title"
                        value={memTitle}
                        onChange={(e) => setMemTitle(e.target.value)}
                      />
                      <textarea
                        className="input-field"
                        style={{ height: 68, paddingTop: 6 }}
                        placeholder="Concise lesson to stage in Memory Shadow Gate (Z1)"
                        value={memContent}
                        onChange={(e) => setMemContent(e.target.value)}
                      />
                      <input
                        className="input-field"
                        style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
                        placeholder="Verifier command (e.g. python3 -m unittest)"
                        value={memVerifier}
                        onChange={(e) => setMemVerifier(e.target.value)}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button type="button" className="mini-btn" onClick={() => setMemoryFormOpen(false)}>
                          Cancel
                        </button>
                        <button type="submit" className="mini-btn primary" disabled={memSubmitting || !memTitle.trim() || !memContent.trim()}>
                          {memSubmitting ? 'Staging...' : 'Stage in Memory'}
                        </button>
                      </div>
                    </form>
                  )}

                  {evalFormOpen && (
                    <form className="research-drawer-form" onSubmit={(e) => void handleSaveEvalCase(e)}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-muted)' }}>
                        <span>Held-out case with source excerpt</span>
                        <span style={{ color: currentEvalPromptLength > 2000 ? 'var(--danger, #e5484d)' : 'inherit' }}>
                          {currentEvalPromptLength} / 2000 chars
                        </span>
                      </div>
                      <textarea
                        className="input-field"
                        style={{ height: 60, paddingTop: 6 }}
                        placeholder="Question to test models on this excerpt..."
                        value={evalQuestion}
                        onChange={(e) => setEvalQuestion(e.target.value)}
                      />
                      <input
                        className="input-field"
                        placeholder="Expected text that a passing answer must contain"
                        value={evalExpected}
                        onChange={(e) => setEvalExpected(e.target.value)}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button type="button" className="mini-btn" onClick={() => setEvalFormOpen(false)}>
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="mini-btn primary"
                          disabled={evalSubmitting || !evalQuestion.trim() || !evalExpected.trim() || currentEvalPromptLength > 2000}
                        >
                          {evalSubmitting ? 'Saving...' : 'Save Eval Case'}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="research-danger-row">
                    {confirmDeleteDocKey === `${docDetail.document.topicId}:${docDetail.document.docId}` ? (
                      <>
                        <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Erases all revisions from SQLite.</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="mini-btn" onClick={() => setConfirmDeleteDocKey(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="mini-btn"
                            style={{ color: 'var(--danger, #e5484d)', borderColor: 'var(--danger, #e5484d)' }}
                            onClick={() => void handleDeleteDocument(docDetail.document.topicId, docDetail.document.docId)}
                          >
                            Delete permanently
                          </button>
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="text-link-btn"
                        onClick={() => setConfirmDeleteDocKey(`${docDetail.document.topicId}:${docDetail.document.docId}`)}
                      >
                        Delete document from SQLite
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : null
          ) : selection.fallbackHit ? (
            <>
              <div>
                <h2 className="research-reader-title">{selection.fallbackHit.title}</h2>
                <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                  {selection.fallbackHit.citationRef}
                </div>
              </div>
              <blockquote className="verbatim-quote">{selection.fallbackHit.verifiedQuote}</blockquote>
            </>
          ) : null}
        </aside>
      )}
    </div>
  );
};
