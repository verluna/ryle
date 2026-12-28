/**
 * Zero-dependency, streaming-safe Markdown block parser for F-shaped chat replies.
 *
 * Security invariants (Codex 1A-A verdict):
 * - No raw HTML, no remote images, no model-authored file:// links.
 * - While streaming, completed blocks stay frozen and the unfinished tail block
 *   stays plain text so reading position and selection never jump.
 */

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'plain'; text: string };

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string };

export type DensityView = 'brief' | 'standard' | 'deep';

const EPISTEMIC_PREFIX_RE = /^(?:\*\*)?(Assumptions|Unverified|Uncertainty|Caveats?|Open risks?)(?:\*\*)?:/i;

export function isEpistemicBlock(block: MarkdownBlock): boolean {
  if (block.type === 'paragraph' || block.type === 'plain') {
    return EPISTEMIC_PREFIX_RE.test(block.text.trim());
  }
  return false;
}

export function selectBlocksForDensity(blocks: MarkdownBlock[], density: DensityView): MarkdownBlock[] {
  if (density !== 'brief' || blocks.length <= 1) return blocks;
  const firstNonHeading = blocks.findIndex((b) => b.type !== 'heading');
  const leadEnd = firstNonHeading === -1 ? 1 : firstNonHeading + 1;
  const epistemic = blocks.slice(leadEnd).filter(isEpistemicBlock);
  return [...blocks.slice(0, leadEnd), ...epistemic];
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function parseMarkdownBlocks(raw: string, isStreaming = false): MarkdownBlock[] {
  const normalized = (raw || '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];

  // During streaming, keep completed blocks frozen above the last paragraph boundary
  // and render the unfinished tail as plain text to avoid layout jumps.
  let stablePart = normalized;
  let streamingTail = '';
  if (isStreaming) {
    const fenceCount = (normalized.match(/^```/gm) || []).length;
    if (fenceCount % 2 === 1) {
      const lastFence = normalized.lastIndexOf('\n```');
      if (lastFence === -1) {
        return [{ type: 'plain', text: normalized }];
      }
      stablePart = normalized.slice(0, lastFence);
      streamingTail = normalized.slice(lastFence + 1);
    } else {
      const splitIdx = normalized.lastIndexOf('\n\n');
      if (splitIdx === -1) {
        return [{ type: 'plain', text: normalized }];
      }
      stablePart = normalized.slice(0, splitIdx);
      streamingTail = normalized.slice(splitIdx + 2);
    }
  }

  const blocks: MarkdownBlock[] = [];
  const lines = stablePart.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    // Pipe table (header + separator + 1+ rows)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('```') ||
        /^#{1,3}\s+/.test(next) ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ').trim() });
  }

  if (streamingTail.trim()) {
    blocks.push({ type: 'plain', text: streamingTail });
  }

  return blocks;
}

export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ type: 'text', text: text.slice(lastIdx, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ type: 'bold', text: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ type: 'italic', text: raw.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', text: raw });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < text.length) {
    tokens.push({ type: 'text', text: text.slice(lastIdx) });
  }

  return tokens;
}
