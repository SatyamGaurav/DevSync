import React from 'react';

const paths = {
  mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
  check: 'm4 12 5 5L20 6',
  close: 'm6 6 12 12M18 6 6 18',
  members: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM17 3a4 4 0 0 1 0 8',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0',
  plus: 'M12 5v14M5 12h14',
  save: 'M4 3h13l4 4v14H3V3z M7 3v6h10V3 M7 21v-8h10v8',
  folder: 'M3 5h7l2 3h9v12H3z M12 11v6m-3-3h6',
  file: 'M5 3h9l5 5v13H5z M14 3v6h5 M12 11v7m-3-3.5h6',
  rename: 'm4 16 12-12 4 4L8 20H4z M13 7l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13 M10 10v7m4-7v7'
};

export function Icon({name, size = 16}) {
  return <svg className="action-icon" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
