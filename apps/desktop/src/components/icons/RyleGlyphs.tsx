import React from 'react';

export type RyleGlyphId =
  | 'torii'
  | 'bonsai'
  | 'katana'
  | 'lantern'
  | 'wave'
  | 'origami'
  | 'enso'
  | 'mount'
  | 'bamboo'
  | 'compass'
  | 'shrine'
  | 'sakura';

export interface RyleGlyphMeta {
  id: RyleGlyphId;
  label: string;
}

export const RYLE_GLYPHS: RyleGlyphMeta[] = [
  { id: 'torii', label: 'Torii' },
  { id: 'enso', label: 'Enso' },
  { id: 'wave', label: 'Seigaiha' },
  { id: 'mount', label: 'Fuji' },
  { id: 'lantern', label: 'Chochin' },
  { id: 'origami', label: 'Tsuru' },
  { id: 'bamboo', label: 'Take' },
  { id: 'katana', label: 'Katana' },
  { id: 'bonsai', label: 'Bonsai' },
  { id: 'compass', label: 'Hoi' },
  { id: 'shrine', label: 'Kura' },
  { id: 'sakura', label: 'Sakura' },
];

const GLYPH_SET = new Set<string>(RYLE_GLYPHS.map((g) => g.id));

/** Zero-cost deterministic Ryle seal selector from workspace name keywords or hash. */
export function pickDefaultGlyph(name: string): RyleGlyphId {
  const low = name.toLowerCase();
  if (/web|app|core|gate|ryle/.test(low)) return 'torii';
  if (/price|pricing|growth|rev|metric|plan/.test(low)) return 'mount';
  if (/edge|rate|stream|net|cloud|api/.test(low)) return 'wave';
  if (/enterprise|corp|vault|sec|auth/.test(low)) return 'shrine';
  if (/research|paper|doc|study|note/.test(low)) return 'lantern';
  if (/design|ui|brand|studio|art/.test(low)) return 'sakura';
  if (/agent|swarm|flow|auto/.test(low)) return 'origami';
  let h = 0;
  for (let i = 0; i < low.length; i += 1) h = (h * 31 + low.charCodeAt(i)) >>> 0;
  return RYLE_GLYPHS[h % RYLE_GLYPHS.length].id;
}

export const RyleGlyphSvg: React.FC<{ id: RyleGlyphId; size?: number }> = ({ id, size = 15 }) => {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    style: { flexShrink: 0, display: 'block' } as React.CSSProperties,
  };

  switch (id) {
    case 'torii':
      return (
        <svg {...props}>
          <path d="M3.5 6.5c4 .9 13 .9 17 0" />
          <path d="M5.5 10.2h13M8 7.2v12.8M16 7.2v12.8" />
          <circle cx="12" cy="14.2" r="1.6" fill="var(--accent)" stroke="none" />
        </svg>
      );
    case 'enso':
      return (
        <svg {...props}>
          <path d="M18.4 7.5A8 8 0 1 0 19.6 14" strokeWidth="2.1" />
          <circle cx="12" cy="12" r="1.5" fill="var(--accent)" stroke="none" />
        </svg>
      );
    case 'wave':
      return (
        <svg {...props}>
          <path d="M3 16c2-2.2 4.5-2.2 6.5 0s4.5 2.2 6.5 0 3.5-2.2 5 0" />
          <path d="M4.5 12c1.8-2 4-2 5.8 0s4 2 5.8 0 3-2 4.4 0" strokeOpacity="0.72" />
          <circle cx="12" cy="7" r="1.6" fill="var(--accent)" stroke="none" />
        </svg>
      );
    case 'mount':
      return (
        <svg {...props}>
          <path d="M3 18.5 9.5 7.5h5L21 18.5H3Z" />
          <path d="M8.3 10.2 10.5 11.4 12 10.2 13.5 11.4 15.7 10.2" stroke="var(--accent)" />
        </svg>
      );
    case 'lantern':
      return (
        <svg {...props}>
          <path d="M9 4.5h6M9 19.5h6M12 2.5v2M12 19.5v2" />
          <rect x="6.5" y="6.2" width="11" height="11.6" rx="5.2" />
          <path d="M7 10h10M7 14h10" strokeOpacity="0.55" />
          <circle cx="12" cy="12" r="1.4" fill="var(--accent)" stroke="none" />
        </svg>
      );
    case 'origami':
      return (
        <svg {...props}>
          <path d="M3.5 13.5 12 5l3 6 5.5-2.5L15 16l-3 3.5-2.5-4.5-6-1.5Z" />
          <circle cx="12" cy="11.5" r="1.3" fill="var(--accent)" stroke="none" />
        </svg>
      );
    case 'bamboo':
      return (
        <svg {...props}>
          <path d="M12 3.5v17M9.2 9h5.6M9.2 15h5.6" />
          <path d="M12 9.5c2.2-2.2 4.5-2.6 6.2-1.8-1 1.8-3 2.8-6.2 1.8Z" fill="var(--accent)" stroke="none" />
          <path d="M12 14.5c-2.2-2.2-4.5-2.6-6.2-1.8 1 1.8 3 2.8 6.2 1.8Z" strokeOpacity="0.8" />
        </svg>
      );
    case 'katana':
      return (
        <svg {...props}>
          <path d="M5 19 18.5 5.5" strokeWidth="1.7" />
          <path d="M8 12.8 11.2 16" stroke="var(--accent)" strokeWidth="2" />
          <path d="M15.5 4.8 19.2 8.5" strokeOpacity="0.6" />
        </svg>
      );
    case 'bonsai':
      return (
        <svg {...props}>
          <path d="M7 19.5h10l-1.2-2.5H8.2L7 19.5Z" />
          <path d="M12 17c0-3.5-2-4.5-2-7s2.2-3 4.5-3" />
          <path d="M6.5 10.5c0-1.6 1.6-2.5 3.6-2.5s3.2.9 3.2 2.5H6.5Z" fill="var(--accent)" fillOpacity="0.85" stroke="none" />
          <path d="M11.8 7.5c0-1.4 1.5-2.3 3.3-2.3s3 .9 3 2.3h-6.3Z" />
        </svg>
      );
    case 'compass':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.2" />
          <polygon points="12,6.4 14.2,12 12,17.6 9.8,12" stroke="var(--accent)" fill="var(--accent)" fillOpacity="0.22" />
        </svg>
      );
    case 'shrine':
      return (
        <svg {...props}>
          <path d="M4.5 9 12 4.2 19.5 9" />
          <path d="M6.5 9v10.5h11V9" />
          <rect x="10.2" y="13" width="3.6" height="6.5" fill="var(--accent)" fillOpacity="0.8" stroke="none" />
        </svg>
      );
    case 'sakura':
    default:
      return (
        <svg {...props}>
          <circle cx="12" cy="6.8" r="2.6" />
          <circle cx="16.9" cy="10.4" r="2.6" />
          <circle cx="15" cy="16.2" r="2.6" />
          <circle cx="9" cy="16.2" r="2.6" />
          <circle cx="7.1" cy="10.4" r="2.6" />
          <circle cx="12" cy="12" r="1.8" fill="var(--accent)" stroke="none" />
        </svg>
      );
  }
};

export const WorkspaceFavicon: React.FC<{ value?: string; name: string; size?: number }> = ({
  value,
  name,
  size = 15,
}) => {
  const token = (value || '').trim();
  if (token.startsWith('data:image/') || token.startsWith('http://') || token.startsWith('https://')) {
    return (
      <img
        src={token}
        alt=""
        style={{
          width: size,
          height: size,
          borderRadius: 3,
          objectFit: 'cover',
          flexShrink: 0,
          display: 'block',
        }}
      />
    );
  }
  if (token && !GLYPH_SET.has(token)) {
    return (
      <span
        style={{
          width: size,
          height: size,
          fontSize: Math.max(11, size - 2),
          lineHeight: 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {token.slice(0, 2)}
      </span>
    );
  }
  const glyphId = (GLYPH_SET.has(token) ? token : pickDefaultGlyph(name)) as RyleGlyphId;
  return <RyleGlyphSvg id={glyphId} size={size} />;
};
