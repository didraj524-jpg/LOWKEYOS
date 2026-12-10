// Small inline icons (24x24 stroke icons). Use like: <Icon name="notes" />
const PATHS = {
  dashboard: 'M4 4.5h7v6H4zM13 4.5h7v6h-7zM4 13.5h7v6H4zM13 13.5h7v6h-7z',
  timetable: 'M5 5.5h14a1.5 1.5 0 011.5 1.5v12H3.5V7A1.5 1.5 0 015 5.5zM7.5 3.5v4M16.5 3.5v4M3.5 10h17',
  deadlines: 'M12 21a9 9 0 110-18 9 9 0 010 18zM8 12.5l2.5 2.5L16 9',
  notes: 'M6 3.5h8l4 4V20a.5.5 0 01-.5.5h-11A.5.5 0 016 20zM14 3.5v5h5M9 13h6M9 17h6',
  library: 'M4 5.5h5v14H5a2 2 0 01-2-2v-10a2 2 0 011-2zM11 4h9v15h-9zM13 8h5M13 12h5',
  board: 'M5 3.5h14A1.5 1.5 0 0120.5 5v14H3.5V5A1.5 1.5 0 015 3.5zM7 8h10M7 12h10M7 16h6',
  question: 'M20 11.5a8 8 0 01-8 8H8l-4 2v-5a8 8 0 1116-5zM10 9a2 2 0 113.5 1.3c-.9.8-1.5 1.2-1.5 2.7M12 16h.01',
  syllabus: 'M4 5.5c3-1.4 5.7-1.4 8 0v14c-2.3-1.4-5-1.4-8 0zM20 5.5c-3-1.4-5.7-1.4-8 0v14c2.3-1.4 5-1.4 8 0zM12 5.5v14',
  polls: 'M4 20h16M6.5 16v-5M12 16V5M17.5 16v-8',
  courses: 'M2.5 9 12 4l9.5 5-9.5 5zM6 11v5c3.5 2.7 8.5 2.7 12 0v-5M21.5 9v6',
  students: 'M16 20a4 4 0 00-8 0M12 13a3 3 0 100-6 3 3 0 000 6zM19 8a2.5 2.5 0 010 5M5 8a2.5 2.5 0 000 5M19 16a4 4 0 012.5 3M5 16a4 4 0 00-2.5 3',
  support: 'M3.5 12a8.5 8.5 0 0117 0M4 12h3v6H5a2 2 0 01-2-2zM20 12h-3v6h2a2 2 0 002-2zM17 20h-5',
  folder: 'M3 6a2 2 0 012-2h5l2 2h7a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 9h18',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  trash: 'M5 7h14M10 4h4M8 7l1 13h6l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  message: 'M20 11.5a7.5 7.5 0 01-7.5 7.5H7l-4 2v-5.5a7.5 7.5 0 117 3.5',
  more: 'M5 12a.75.75 0 101.5 0 .75.75 0 00-1.5 0M11.25 12a.75.75 0 101.5 0 .75.75 0 00-1.5 0M17.5 12a.75.75 0 101.5 0 .75.75 0 00-1.5 0',
  user: 'M20 21a8 8 0 00-16 0M12 13a5 5 0 100-10 5 5 0 000 10z',
  chevronUp: 'M6 14l6-6 6 6',
  chevronDown: 'M6 10l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  refresh: 'M20 11a8.1 8.1 0 00-14.9-4L4 9m0 0V5m0 4h4m-4 4a8.1 8.1 0 0014.9 4L20 15m0 0v4m0-4h-4',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.5v15l12-7.5z',
};

export default function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
