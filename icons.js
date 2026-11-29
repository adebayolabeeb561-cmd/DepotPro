// Small inline SVG icons for table buttons. They are part of our own code,
// so they show even if the icon library fails or doesn't know an icon name.
const svg = (inner) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
        aria-hidden="true">${inner}</svg>`;

export const ICON_VIEW = svg(
  `<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>`
);
export const ICON_EDIT = svg(
  `<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>`
);
export const ICON_DELETE = svg(
  `<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
   <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
   <line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>`
);
export const ICON_BAN = svg(
  `<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>`
);
export const ICON_RESTORE = svg(
  `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>`
);