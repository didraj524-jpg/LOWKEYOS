const FOLDER_COLORS = [
  ['#E3A32B', '#B77715'], ['#5789E5', '#3564B5'], ['#9266D8', '#7149B4'],
  ['#2FAD91', '#20836E'], ['#DF7059', '#B9503C'], ['#D0659A', '#A94478'],
  ['#47A2BD', '#287D98'], ['#7CA845', '#58812A'],
  ['#D5843B', '#A75C23'], ['#6978D4', '#4758AB'], ['#B769C4', '#88459B'],
  ['#23A6AB', '#167C82'], ['#C58262', '#985A40'], ['#8494C4', '#5D709F'],
  ['#B39B35', '#87721E'], ['#D65F78', '#A83F57'],
];

function folderColor(name = '') {
  let hash = 2166136261;
  for (const char of name.trim().toLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0), 16777619) >>> 0;
  return FOLDER_COLORS[hash % FOLDER_COLORS.length];
}

export default function LibraryIcon({ type, mime, folder }) {
  if (type === 'subject' || type === 'chapter') {
    const [front, back] = folderColor(folder);
    return (
      <span className={`library-folder-art ${type}`} style={{ color: front }} aria-hidden="true">
        <svg viewBox="0 0 40 36" fill="none">
          <path d="M3 9a3 3 0 0 1 3-3h10l4 4h14a3 3 0 0 1 3 3v16H3V9Z" fill={back} />
          <path d="M3 14a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3l-2 15a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3L3 14Z" fill="currentColor" />
        </svg>
      </span>
    );
  }
  const pdf = mime === 'application/pdf';
  if (pdf) return (
    <span className="library-document-art pdf" aria-hidden="true">
      <svg viewBox="0 0 34 40" fill="none">
        <path d="M6 2h15l9 9v23a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z" fill="currentColor" opacity=".16" />
        <path d="M6 2h15l9 9v23a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z" stroke="currentColor" strokeWidth="1.8" />
        <path d="M21 2v9h9" fill="currentColor" opacity=".55" />
        <rect x="0" y="19" width="34" height="14" rx="3" fill="currentColor" />
        <path d="M6 29v-6h2.2a1.8 1.8 0 0 1 0 3.6H6m7 2.4v-6h1.5c3.5 0 3.5 6 0 6H13m8 0v-6h5m-5 3h4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
  return (
    <span className="library-document-art image" aria-hidden="true">
      <svg viewBox="0 0 32 38" fill="none">
        <path d="M6 2h13l8 8v23a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z" fill="currentColor" opacity=".16" />
        <path d="M6 2h13l8 8v23a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z M19 2v8h8" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx="12" cy="16" r="2" fill="currentColor" /><path d="m7 28 6-7 4 4 4-5 4 8H7Z" fill="currentColor" />
      </svg>
    </span>
  );
}
