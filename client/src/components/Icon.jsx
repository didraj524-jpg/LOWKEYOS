// Small inline icons (24x24 stroke icons). Use like: <Icon name="notes" />
const PATHS = {
  dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  timetable: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  deadlines: 'M5 12l4 4 10-10',
  notes: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
  library: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 19V5',
  folder: 'M3 6a2 2 0 012-2h5l2 2h7a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 9h18',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  trash: 'M5 7h14M10 4h4M8 7l1 13h6l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  message: 'M20 11.5a7.5 7.5 0 01-7.5 7.5H7l-4 2v-5.5a7.5 7.5 0 117 3.5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  user: 'M20 21a8 8 0 00-16 0M12 13a5 5 0 100-10 5 5 0 000 10z',
  chevronUp: 'M6 14l6-6 6 6',
  chevronDown: 'M6 10l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  refresh: 'M20 11a8.1 8.1 0 00-14.9-4L4 9m0 0V5m0 4h4m-4 4a8.1 8.1 0 0014.9 4L20 15m0 0v4m0-4h-4',
};

export default function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 4 : 2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
