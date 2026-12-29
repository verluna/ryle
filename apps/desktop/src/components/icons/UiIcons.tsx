import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const base = (size = 16, className?: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  style: { flexShrink: 0 } as React.CSSProperties,
});

export const IconWorkspace: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9 4.5v15" />
  </svg>
);

export const IconTerminal: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="m7.5 9.5 3 2.5-3 2.5M12.5 15h4" />
  </svg>
);

export const IconAgents: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <circle cx="12" cy="7" r="3" />
    <circle cx="6" cy="17" r="2.5" />
    <circle cx="18" cy="17" r="2.5" />
    <path d="M10.4 9.5 7.4 14.8M13.6 9.5l3 5.3" />
  </svg>
);

export const IconEvals: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <polygon points="12 3.5 20.5 18.5 3.5 18.5" />
    <path d="M12 3.5v15M8 14l8-4" />
  </svg>
);

export const IconConnections: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <circle cx="7" cy="12" r="3" />
    <circle cx="17" cy="7" r="2.5" />
    <circle cx="17" cy="17" r="2.5" />
    <path d="M9.7 10.7 14.7 8.2M9.7 13.3l5 2.5" />
  </svg>
);

export const IconMarket: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M4.5 9.5 6 4.5h12l1.5 5" />
    <path d="M4.5 9.5h15v10h-15z" />
    <path d="M9.5 13.5h5" />
  </svg>
);

export const IconResearch: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v17.5H7.5A2.5 2.5 0 0 0 5 22V5.5Z" />
    <path d="M9 8h6M9 12h4" />
  </svg>
);

export const IconMemory: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M12 3.5 20 8l-8 4.5L4 8l8-4.5Z" />
    <path d="M4 12.2 12 16.7l8-4.5" />
    <path d="M4 16.2 12 20.7l8-4.5" />
  </svg>
);

export const IconRoutines: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5v4.8l3.2 2" />
  </svg>
);

export const IconSettings: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z" />
  </svg>
);

export const IconSidebarLeft: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9.5 4.5v15" />
  </svg>
);

export const IconSidebarRight: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </svg>
);

export const IconSearch: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </svg>
);

export const IconMic: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <rect x="9" y="3.5" width="6" height="11" rx="3" />
    <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5V21" />
  </svg>
);

export const IconPaperclip: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="m17.5 11.5-6.9 6.9a4 4 0 0 1-5.6-5.6l8.2-8.2a2.6 2.6 0 0 1 3.7 3.7l-8.2 8.2a1.2 1.2 0 0 1-1.7-1.7l6.9-6.9" />
  </svg>
);

export const IconArrowUp: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />
  </svg>
);

export const IconShield: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M12 3.5 19 6.2v5.4c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6.2l7-2.7Z" />
    <path d="m9.2 12.2 2 2 3.8-4" />
  </svg>
);

export const IconFolder: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2H18.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z" />
  </svg>
);

export const IconSpark: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M12 3.5 14 9.5 20 11.5 14 13.5 12 19.5 10 13.5 4 11.5 10 9.5 12 3.5Z" />
  </svg>
);

export const IconPlus: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconChatPlus: React.FC<IconProps> = ({ size, className }) => (
  <svg {...base(size, className)}>
    <path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6.5l-4.5 3v-3H6.5a2 2 0 0 1-2-2v-8Z" />
    <path d="M12 8v5M9.5 10.5h5" />
  </svg>
);

export const IconChevron: React.FC<IconProps & { rotated?: boolean }> = ({ size, className, rotated }) => (
  <svg
    {...base(size, className)}
    style={{
      flexShrink: 0,
      transform: rotated ? 'rotate(90deg)' : 'none',
      transition: 'transform 140ms ease',
    }}
  >
    <path d="m9 6 6 6-6 6" />
  </svg>
);
