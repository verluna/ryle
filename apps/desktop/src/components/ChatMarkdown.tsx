import React, { useMemo, useState } from 'react';
import {
  isEpistemicBlock,
  parseMarkdownBlocks,
  selectBlocksForDensity,
  tokenizeInline,
  type DensityView,
  type MarkdownBlock,
} from '../utils/chatMarkdown';

interface ChatMarkdownProps {
  content: string;
  isStreaming?: boolean;
  hideActionBlocks?: boolean;
}

const InlineText: React.FC<{ text: string }> = ({ text }) => {
  const tokens = useMemo(() => tokenizeInline(text), [text]);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.type === 'code') {
          return (
            <code key={idx} className="md-inline-code">
              {tok.text}
            </code>
          );
        }
        if (tok.type === 'bold') {
          return (
            <strong key={idx} className="md-bold">
              {tok.text}
            </strong>
          );
        }
        if (tok.type === 'italic') {
          return <em key={idx}>{tok.text}</em>;
        }
        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
      })}
    </>
  );
};

const CodeBlock: React.FC<{ lang: string; code: string; compact: boolean }> = ({ lang, code, compact }) => {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(() => code.split('\n'), [code]);
  const isLong = compact && lines.length > 14 && !expanded;
  const shown = isLong ? lines.slice(0, 12).join('\n') : code;

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="md-code-wrap">
      <div className="md-code-head">
        <span className="md-code-lang">
          {lang || 'text'} · {lines.length}L
        </span>
        <div style={{ display: 'inline-flex', gap: 10 }}>
          {compact && lines.length > 14 && (
            <button type="button" className="text-link-btn" style={{ fontSize: 11 }} onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'Collapse' : `Show all (${lines.length}L)`}
            </button>
          )}
          <button type="button" className="text-link-btn" style={{ fontSize: 11 }} onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre className="md-code-pre">
        <code>{shown}</code>
      </pre>
    </div>
  );
};

const BlockView: React.FC<{ block: MarkdownBlock; isLead: boolean; compactCode: boolean }> = ({
  block,
  isLead,
  compactCode,
}) => {
  if (block.type === 'heading') {
    const Tag = block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4';
    return (
      <Tag className={`md-heading md-h${block.level}`}>
        <InlineText text={block.text} />
      </Tag>
    );
  }
  if (block.type === 'paragraph') {
    if (isEpistemicBlock(block)) {
      return (
        <div className="md-epistemic">
          <InlineText text={block.text} />
        </div>
      );
    }
    return (
      <p className={isLead ? 'md-para md-lead' : 'md-para'}>
        <InlineText text={block.text} />
      </p>
    );
  }
  if (block.type === 'list') {
    const ListTag = block.ordered ? 'ol' : 'ul';
    return (
      <ListTag className={`md-list ${block.ordered ? 'ordered' : 'unordered'}`}>
        {block.items.map((item, idx) => (
          <li key={idx} className="md-list-item">
            <InlineText text={item} />
          </li>
        ))}
      </ListTag>
    );
  }
  if (block.type === 'code') {
    return <CodeBlock lang={block.lang} code={block.code} compact={compactCode} />;
  }
  if (block.type === 'table') {
    return (
      <div className="md-table-wrap">
        <table className="md-table">
          <thead>
            <tr>
              {block.headers.map((h, i) => (
                <th key={i}>
                  <InlineText text={h} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {block.headers.map((_, cIdx) => (
                  <td key={cIdx}>
                    <InlineText text={row[cIdx] ?? ''} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return <p className="md-para md-plain-tail">{block.text}</p>;
};

export const ChatMarkdown: React.FC<ChatMarkdownProps> = ({ content, isStreaming = false, hideActionBlocks = false }) => {
  const [density, setDensity] = useState<DensityView>('standard');
  const blocks = useMemo(() => {
    const parsed = parseMarkdownBlocks(content, isStreaming);
    if (!hideActionBlocks) return parsed;
    return parsed.filter((b) => !(b.type === 'code' && (b.lang === 'ryle-edit' || b.lang === 'ryle-mcp')));
  }, [content, isStreaming, hideActionBlocks]);
  const visibleBlocks = useMemo(
    () => (isStreaming ? blocks : selectBlocksForDensity(blocks, density)),
    [blocks, density, isStreaming]
  );

  if (blocks.length === 0) {
    return null;
  }

  const canSwitchDensity = !isStreaming && blocks.length >= 2;
  const hiddenCount = blocks.length - visibleBlocks.length;

  return (
    <div className={`md-root md-density-${density}`}>
      {canSwitchDensity && (
        <div className="md-density-bar" role="group" aria-label="Output detail level">
          {(['brief', 'standard', 'deep'] as DensityView[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`md-density-chip ${density === mode ? 'active' : ''}`}
              onClick={() => setDensity(mode)}
            >
              {mode === 'brief' ? 'Brief' : mode === 'standard' ? 'Standard' : 'Deep'}
            </button>
          ))}
        </div>
      )}
      {visibleBlocks.map((block, idx) => (
        <BlockView
          key={`${idx}-${block.type}`}
          block={block}
          isLead={idx === 0 && block.type === 'paragraph' && blocks.length > 1}
          compactCode={density === 'standard'}
        />
      ))}
      {hiddenCount > 0 && (
        <button type="button" className="text-link-btn" style={{ alignSelf: 'flex-start', fontSize: 11.5 }} onClick={() => setDensity('standard')}>
          + Show {hiddenCount} more {hiddenCount === 1 ? 'section' : 'sections'}
        </button>
      )}
    </div>
  );
};
