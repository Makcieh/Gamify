const paths = {
  gamepad: '<path d="M6.2 8h11.6a4 4 0 0 1 3.9 3.3l.8 4.1a2.7 2.7 0 0 1-4.5 2.5L15 15H9l-3 2.9a2.7 2.7 0 0 1-4.5-2.5l.8-4.1A4 4 0 0 1 6.2 8Z"/><path d="M7 10.5v4m-2-2h4m6.5 0h.01m2.5-2h.01"/>',
  grid: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.25"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.25"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.25"/><rect x="14" y="14" width="6.5" height="6.5" rx="1.25"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  user: '<circle cx="12" cy="8" r="3.1"/><path d="M5.5 19v-1.3a5.5 5.5 0 0 1 5.5-5.4h2a5.5 5.5 0 0 1 5.5 5.4V19"/>',
  search: '<circle cx="10.7" cy="10.7" r="5.7"/><path d="m15 15 4.2 4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 4v4m8-4v4M4 10h16"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  edit: '<path d="m14.5 5.5 4 4M4 20l4.4-.8L20 7.6 16.4 4 4.8 15.6Z"/>',
  chevrondown: '<path d="m6 9 6 6 6-6"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m5 0v6H5V8h6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  file: '<path d="M6 3h8l4 4v14H6V3Zm8 0v5h4M9 13h6m-6 4h6"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
}
