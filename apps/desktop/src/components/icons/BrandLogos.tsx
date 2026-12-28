import React from 'react';

export type BrandId =
  | 'ryle'
  | 'claude'
  | 'gemini'
  | 'openai'
  | 'ollama'
  | 'mistral'
  | 'deepseek'
  | 'meta'
  | 'github'
  | 'notion'
  | 'notebooklm'
  | 'slack'
  | 'linear'
  | 'cloudflare'
  | 'mcp'
  | 'gmail'
  | 'gcal'
  | 'prime'
  | 'antigravity';

interface BrandLogoProps {
  brand: BrandId;
  size?: number;
  className?: string;
}

/**
 * Authentic geometric vector marks for Ryle (Torii Prism Gateway), frontier
 * AI providers, local runtimes, and workspace connectors.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ brand, size = 18, className }) => {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    className,
    style: { flexShrink: 0, display: 'inline-block' } as React.CSSProperties,
  };

  switch (brand) {
    case 'ryle':
      // Polished Torii Prism Gateway: sculpted kasagi lintel + gakuzuka strut + faceted prism core
      return (
        <svg {...props}>
          <path
            d="M2.6 5.6C7.2 7.2 16.8 7.2 21.4 5.6"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M4.6 9.8H19.4"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeOpacity="0.92"
          />
          <path d="M12 6.8V9.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.85" />
          <path
            d="M7.3 7.1V20.6M16.7 7.1V20.6"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <polygon
            points="12,11.3 15.1,15.6 12,19.9 8.9,15.6"
            fill="var(--accent)"
            fillOpacity="0.94"
          />
          <polygon
            points="12,11.3 13.7,15.6 12,19.9"
            fill="#FFFFFF"
            fillOpacity="0.22"
          />
        </svg>
      );

    case 'claude':
      // Anthropic Claude starburst spark
      return (
        <svg {...props}>
          <g stroke="#D97757" strokeWidth="1.85" strokeLinecap="round">
            <line x1="12" y1="3" x2="12" y2="21" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" />
            <line x1="18.4" y1="5.6" x2="5.6" y2="18.4" />
            <line x1="8.4" y1="3.8" x2="15.6" y2="20.2" strokeWidth="1.25" />
            <line x1="20.2" y1="8.4" x2="3.8" y2="15.6" strokeWidth="1.25" />
          </g>
        </svg>
      );

    case 'gemini':
      // Google Gemini 4-point hyperbola star
      return (
        <svg {...props}>
          <defs>
            <linearGradient id="ryle-gemini-grad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4E8DF5" />
              <stop offset="55%" stopColor="#8F7AF6" />
              <stop offset="100%" stopColor="#D76E87" />
            </linearGradient>
          </defs>
          <path
            d="M12 2.2C12.9 7.9 16.1 11.1 21.8 12C16.1 12.9 12.9 16.1 12 21.8C11.1 16.1 7.9 12.9 2.2 12C7.9 11.1 11.1 7.9 12 2.2Z"
            fill="url(#ryle-gemini-grad)"
          />
        </svg>
      );

    case 'openai':
      // OpenAI / Codex hexagonal aperture knot
      return (
        <svg {...props}>
          <g stroke="#10A37F" strokeWidth="1.5" strokeLinejoin="round">
            <path d="M12 3.2a4.1 4.1 0 0 1 3.7 2.3l2.6 4.5a4.1 4.1 0 0 1-1.5 5.6l-4.5 2.6" />
            <path d="M20.3 12a4.1 4.1 0 0 1-2.3 3.7l-4.5 2.6a4.1 4.1 0 0 1-5.6-1.5l-2.6-4.5" />
            <path d="M12 20.8a4.1 4.1 0 0 1-3.7-2.3l-2.6-4.5a4.1 4.1 0 0 1 1.5-5.6l4.5-2.6" />
            <circle cx="12" cy="12" r="2.6" />
          </g>
        </svg>
      );

    case 'ollama':
      // Ollama crisp silhouette llama head (adapts to dark & light themes via currentColor)
      return (
        <svg {...props}>
          <path
            d="M8.2 9.2V4.8c0-1 .8-1.6 1.5-1.2l1.2 1.8h2.2l1.2-1.8c.7-.4 1.5.2 1.5 1.2v4.4c1.5.9 2.4 2.5 2.4 4.5 0 3.3-2.5 6.1-6.2 6.1s-6.2-2.8-6.2-6.1c0-2 .9-3.6 2.4-4.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="9.8" cy="13.2" r="1" fill="currentColor" />
          <circle cx="14.2" cy="13.2" r="1" fill="currentColor" />
          <path d="M10.5 16.2c.5.5 2.5.5 3 0" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );

    case 'mistral':
      // Mistral stepped pixel M mark
      return (
        <svg {...props}>
          <rect x="3" y="4" width="3.5" height="3.2" fill="#FFD800" />
          <rect x="17.5" y="4" width="3.5" height="3.2" fill="#FFD800" />
          <rect x="3" y="7.5" width="7" height="3.2" fill="#FFAF00" />
          <rect x="14" y="7.5" width="7" height="3.2" fill="#FFAF00" />
          <rect x="3" y="11" width="18" height="3.2" fill="#FF8205" />
          <rect x="3" y="14.5" width="3.5" height="3.2" fill="#FA500F" />
          <rect x="10.25" y="14.5" width="3.5" height="3.2" fill="#FA500F" />
          <rect x="17.5" y="14.5" width="3.5" height="3.2" fill="#FA500F" />
          <rect x="3" y="18" width="4.5" height="2.6" fill="#E10500" />
          <rect x="16.5" y="18" width="4.5" height="2.6" fill="#E10500" />
        </svg>
      );

    case 'deepseek':
      // DeepSeek stylized ocean whale crest
      return (
        <svg {...props}>
          <path
            d="M4.2 13.8c.5-4.3 4.3-7.3 8.8-7.3 4.1 0 7 2.5 7 5.7 0 3.7-3.4 6.5-8.1 6.5-3.2 0-5.8-1.4-7.7-3.3 1.4.2 2.9-.2 3.8-1.1"
            stroke="#4D6BFE"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="15" cy="11.2" r="1.2" fill="#4D6BFE" />
        </svg>
      );

    case 'meta':
      // Meta infinity ribbon
      return (
        <svg {...props}>
          <path
            d="M6.4 16.5c-2.2 0-3.4-1.8-3.4-4.2 0-3.1 1.7-5.8 4-5.8 2 0 3.5 1.8 5 4.6 1.5-2.8 3-4.6 5-4.6 2.3 0 4 2.7 4 5.8 0 2.4-1.2 4.2-3.4 4.2-2.2 0-3.7-1.9-5.6-5.2-1.9 3.3-3.4 5.2-5.6 5.2Z"
            stroke="#0082FB"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'github':
      return (
        <svg {...props}>
          <path
            d="M12 2.8a9.2 9.2 0 0 0-2.9 17.9c.46.08.63-.2.63-.44v-1.6c-2.56.55-3.1-1.08-3.1-1.08-.42-1.06-1.02-1.35-1.02-1.35-.83-.57.06-.56.06-.56.92.07 1.4.95 1.4.95.82 1.4 2.15 1 2.68.76.08-.6.32-1 .58-1.23-2.04-.23-4.18-1.02-4.18-4.54 0-1 .36-1.82.95-2.46-.1-.23-.41-1.17.09-2.43 0 0 .77-.25 2.53.94a8.8 8.8 0 0 1 4.6 0c1.76-1.19 2.53-.94 2.53-.94.5 1.26.19 2.2.09 2.43.59.64.95 1.46.95 2.46 0 3.53-2.15 4.3-4.2 4.53.33.29.62.85.62 1.71v2.54c0 .24.17.53.64.44A9.2 9.2 0 0 0 12 2.8Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'notion':
      return (
        <svg {...props}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8.5 16V8.5l7 7.5V8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'notebooklm':
      // NotebookLM concentric acoustic/corpus arcs
      return (
        <svg {...props}>
          <path d="M4.5 16.5a7.5 7.5 0 0 1 15 0" stroke="#7FA8FF" strokeWidth="1.65" strokeLinecap="round" />
          <path d="M7.5 16.5a4.5 4.5 0 0 1 9 0" stroke="#A8C5FF" strokeWidth="1.65" strokeLinecap="round" />
          <circle cx="12" cy="16.5" r="1.6" fill="#7FA8FF" />
        </svg>
      );

    case 'slack':
      return (
        <svg {...props}>
          <path d="M6.5 13.8a1.6 1.6 0 1 1-1.6-1.6h1.6v1.6Zm.8 0a1.6 1.6 0 0 1 3.2 0v4a1.6 1.6 0 1 1-3.2 0v-4Z" fill="#E01E5A" />
          <path d="M10.2 6.5a1.6 1.6 0 1 1 1.6-1.6v1.6h-1.6Zm0 .8a1.6 1.6 0 0 1 0 3.2h-4a1.6 1.6 0 1 1 0-3.2h4Z" fill="#36C5F0" />
          <path d="M17.5 10.2a1.6 1.6 0 1 1 1.6 1.6h-1.6v-1.6Zm-.8 0a1.6 1.6 0 0 1-3.2 0v-4a1.6 1.6 0 1 1 3.2 0v4Z" fill="#2EB67D" />
          <path d="M13.8 17.5a1.6 1.6 0 1 1-1.6 1.6v-1.6h1.6Zm0-.8a1.6 1.6 0 0 1 0-3.2h4a1.6 1.6 0 1 1 0 3.2h-4Z" fill="#ECB22E" />
        </svg>
      );

    case 'linear':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.5" stroke="#5E6AD2" strokeWidth="1.6" />
          <path d="M5.4 14.2 9.8 18.6M4.4 10.8 13.2 19.6M7.2 7.2 16.8 16.8" stroke="#5E6AD2" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'cloudflare':
      return (
        <svg {...props}>
          <path
            d="M7.4 16.8h9.8a2.8 2.8 0 0 0 .5-5.55 4.4 4.4 0 0 0-8.4-1.35A3.2 3.2 0 0 0 7.4 16.8Z"
            fill="#F38020"
            fillOpacity="0.9"
          />
        </svg>
      );

    case 'gmail':
      return (
        <svg {...props}>
          <rect x="3.5" y="6" width="17" height="12" rx="2" stroke="#EA4335" strokeWidth="1.5" />
          <path d="M4.5 7.2 12 12.8 19.5 7.2" stroke="#EA4335" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'gcal':
      return (
        <svg {...props}>
          <rect x="4" y="5" width="16" height="15" rx="2" stroke="#4285F4" strokeWidth="1.5" />
          <path d="M4 9.5h16M8.5 3.5v3M15.5 3.5v3" stroke="#4285F4" strokeWidth="1.5" strokeLinecap="round" />
          <text x="12" y="16.5" textAnchor="middle" fill="#4285F4" fontSize="6.5" fontWeight="700" fontFamily="monospace">
            26
          </text>
        </svg>
      );

    case 'prime':
      // Prime Intellect geometric hexagonal prism
      return (
        <svg {...props}>
          <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" stroke="#A78BFA" strokeWidth="1.5" />
          <path d="M12 3v18M4 7.5l8 4.5 8-4.5" stroke="#A78BFA" strokeWidth="1.2" strokeOpacity="0.7" />
        </svg>
      );

    case 'antigravity':
      // Antigravity ascending chevron orbit
      return (
        <svg {...props}>
          <path d="M5 18.5 12 4.5l7 14" stroke="#60A5FA" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M7.8 14.5c2.6-1.4 5.8-1.4 8.4 0" stroke="#A78BFA" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'mcp':
    default:
      // Model Context Protocol interlocking plug nodes
      return (
        <svg {...props}>
          <circle cx="7.5" cy="12" r="3" stroke="var(--accent)" strokeWidth="1.5" />
          <circle cx="16.5" cy="12" r="3" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10.5 12h3M12 6.5v2.2M12 15.3v2.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
};
