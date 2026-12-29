import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import FilePreviewModal from './FilePreviewModal.jsx';

const notesKey = (userId) => `lowkeyos:personal-notes:v1:${userId}`;
const recent = (value) => {
  const age = Date.now() - new Date(value).getTime();
  return Number.isFinite(age) && age >= 0 && age < 7 * 24 * 60 * 60 * 1000;
};
const shortDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const examLabel = (value) => value === 'midterm' ? 'Midterm' : value === 'endterm' ? 'Endterm' : value;

function Empty({ children }) { return <p className="dashboard-content-empty">{children}</p>; }
function Loading() { return <div className="dashboard-content-loading" aria-label="Loading widget content"><i /><i /><i /></div>; }
function WidgetHeading({ eyebrow, title, count }) {
  return <header className="dashboard-content-heading"><div>{eyebrow && <span>{eyebrow}</span>}<h2>{title}</h2></div>{count != null && <span className="dashboard-content-count">{count}</span>}</header>;
}

export function useDashboardWidgetData(userId, widgetIds, refreshKey) {
  const [data, setData] = useState({});
  const idKey = [...new Set(widgetIds)].sort().join(',');
  useEffect(() => {
    const ids = new Set(idKey.split(',').filter(Boolean));
    let alive = true;
    const load = (key, url, resultKey) => {
      if (!ids.has(key) && !(key === 'pyqs' && ids.has('tools')) && !(key === 'questions' && ids.has('tools'))) return;
      setData((current) => ({ ...current, [key]: { items: current[key]?.items ?? null, error: false } }));
      api.get(url).then((result) => {
        if (alive) setData((current) => ({ ...current, [key]: { items: result[resultKey] || [], error: false } }));
      }).catch(() => {
        if (alive) setData((current) => ({ ...current, [key]: { items: [], error: true } }));
      });
    };
    load('polls', '/polls', 'polls');
    load('pyqs', '/resources?kind=PYQ&limit=4', 'resources');
    load('questions', '/questions', 'questions');
    load('syllabus', '/syllabi', 'syllabi');
    load('campus', '/board/posts', 'posts');
    load('courses', '/resources/folders', 'folders');
    if (ids.has('notes') || ids.has('tools')) {
      try {
        const saved = JSON.parse(localStorage.getItem(notesKey(userId)) || '[]');
        const notes = Array.isArray(saved) ? [...saved].sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0)) : [];
        setData((current) => ({ ...current, notes: { items: notes, error: false } }));
      } catch {
        setData((current) => ({ ...current, notes: { items: [], error: true } }));
      }
    }
    return () => { alive = false; };
  }, [userId, idKey, refreshKey]);

  const replace = (key, items) => setData((current) => ({ ...current, [key]: { items, error: false } }));
  return { data, replace };
}

export default function DashboardContentWidget({ id, state, dataBundle, onReplace, onChanged }) {
  const items = state?.items;
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [notice, setNotice] = useState('');
  const [textPreview, setTextPreview] = useState(null);

  useEffect(() => () => {
    if (preview?.blobUrl?.startsWith('blob:')) URL.revokeObjectURL(preview.blobUrl);
  }, [preview?.blobUrl]);

  const openResource = async (resource) => {
    setBusy(true); setNotice('');
    try {
      const blobUrl = await api.previewUrl(`/resources/${resource.id}/download?inline=true`, {
        version: `${resource.created_at}:${resource.size_bytes}:${resource.file_name}`,
      });
      setPreview({ blobUrl, name: resource.file_name, contentType: resource.mime_type });
    } catch (error) { setNotice(error.message || 'Could not open this file.'); }
    finally { setBusy(false); }
  };
  const openSyllabus = async (entry) => {
    setBusy(true); setNotice('');
    try {
      if (!entry.has_pdf && !entry.has_image) {
        setTextPreview(entry);
        return;
      }
      setTextPreview(null);
      const route = entry.has_pdf ? 'download' : 'image';
      const blobUrl = await api.previewUrl(`/syllabi/${entry.id}/${route}`, { version: entry.updated_at });
      setPreview({ blobUrl, name: entry.file_name || `${entry.subject} ${examLabel(entry.exam_type)} syllabus`, contentType: entry.has_pdf ? 'application/pdf' : entry.file_type || 'image/jpeg' });
    } catch (error) { setNotice(error.message || 'Could not open this syllabus.'); }
    finally { setBusy(false); }
  };

  const content = (() => {
    if (id === 'tools') {
      const note = dataBundle?.notes?.items?.[0];
      const paper = dataBundle?.pyqs?.items?.[0];
      const question = dataBundle?.questions?.items?.[0];
      if (!dataBundle?.notes || !dataBundle?.pyqs || !dataBundle?.questions
        || dataBundle.notes.items === null || dataBundle.pyqs.items === null || dataBundle.questions.items === null) return <Loading />;
      const recentItems = [
        note && { label: 'Last note', title: note.title || 'Untitled note', detail: (note.body || '').replace(/\s+/g, ' ').trim() || 'Saved on this device', to: '/notes' },
        paper && { label: 'New PYQ', title: paper.title, detail: `${paper.subject}${paper.year ? ` · ${paper.year}` : ''}`, to: '/library' },
        question && { label: 'Course Q&A', title: question.body, detail: `${question.subject} · ${question.answers?.length || 0} answers`, to: '/questions' },
      ].filter(Boolean);
      if (!recentItems.length) return <Empty>Notes, papers and course discussions will show here as you use them.</Empty>;
      return <div className="dashboard-recent-work">{recentItems.map((entry) => <Link className="dashboard-recent-work-row" to={entry.to} key={entry.label}>
        <span>{entry.label}</span><strong>{entry.title}</strong><small>{entry.detail}</small>
      </Link>)}</div>;
    }
    if (id === 'notes') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Notes could not load on this device.</Empty>;
      if (!items?.length) return <Empty>No saved notes yet. Create one from My notes.</Empty>;
      const visible = items.slice(0, 3);
      return <div className="dashboard-content-list">{visible.map((note) => <Link className="dashboard-content-row" to="/notes" key={note.id}>
        <span className="dashboard-row-main"><strong>{note.title || 'Untitled note'}</strong><small>{(note.body || '').replace(/\s+/g, ' ').trim() || 'No note text yet'} </small></span>
        <span className="dashboard-row-trailing">{shortDate(note.updated_at)}</span>
      </Link>)}</div>;
    }
    if (id === 'pyqs') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Recent papers could not load.</Empty>;
      if (!items?.length) return <Empty>No papers have been shared yet.</Empty>;
      return <div className="dashboard-content-list">{items.slice(0, 4).map((resource) => <article className="dashboard-content-row" key={resource.id}>
        <span className="dashboard-row-file">PDF</span><span className="dashboard-row-main"><strong>{resource.title}</strong><small>{resource.subject}{resource.year ? ` · ${resource.year}` : ''}</small></span>
        {recent(resource.created_at) && <span className="dashboard-new-badge">New</span>}
        <button className="dashboard-inline-action" type="button" onClick={() => openResource(resource)} disabled={busy} aria-label={`Preview ${resource.title}`}>Preview</button>
      </article>)}</div>;
    }
    if (id === 'polls') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Polls could not load.</Empty>;
      const poll = items.find((item) => !item.closed && (!item.closesAt || new Date(item.closesAt).getTime() > Date.now())) || items[0];
      if (!poll) return <Empty>No campus polls yet.</Empty>;
      const closed = poll.closed || (poll.closesAt && new Date(poll.closesAt).getTime() <= Date.now());
      const total = poll.options.reduce((sum, option) => sum + Number(option.voteCount || 0), 0);
      const vote = async (option) => {
        if (busy || closed) return;
        setBusy(true); setNotice('');
        const previous = poll.myOptionId;
        const optimistic = { ...poll, myOptionId: option.id, options: poll.options.map((choice) => ({ ...choice, voteCount: Math.max(0, Number(choice.voteCount || 0) + (String(choice.id) === String(option.id) ? 1 : 0) - (String(choice.id) === String(previous) ? 1 : 0)) })) };
        onReplace('polls', items.map((entry) => String(entry.id) === String(poll.id) ? optimistic : entry));
        try {
          const result = await api.put(`/polls/${poll.id}/vote`, { optionId: option.id });
          const updated = { ...optimistic, myOptionId: result.myOptionId, options: optimistic.options.map((choice) => ({ ...choice, voteCount: result.options.find((row) => String(row.id) === String(choice.id))?.voteCount ?? choice.voteCount })) };
          onReplace('polls', items.map((entry) => String(entry.id) === String(poll.id) ? updated : entry));
        } catch (error) {
          onReplace('polls', items.map((entry) => String(entry.id) === String(poll.id) ? poll : entry));
          setNotice(error.message || 'Your vote could not be saved.');
        } finally { setBusy(false); }
      };
      return <div className="dashboard-poll-body"><p className="dashboard-poll-question">{poll.question}</p><div className="dashboard-poll-options">
        {poll.options.map((option) => {
          const selected = String(poll.myOptionId) === String(option.id);
          const percent = total ? Math.round(Number(option.voteCount || 0) * 100 / total) : 0;
          return <button className={`dashboard-poll-option ${selected ? 'is-selected' : ''} ${poll.myOptionId || closed ? 'show-results' : ''}`} type="button" key={option.id} onClick={() => vote(option)} disabled={busy || closed}>
            {poll.myOptionId || closed ? <span className="dashboard-poll-fill" style={{ width: `${percent}%` }} /> : null}
            <span className="dashboard-poll-option-label">{option.label}{selected ? ' · Your vote' : ''}</span>
            {(poll.myOptionId || closed) && <span className="dashboard-poll-percent">{percent}%</span>}
          </button>;
        })}
      </div><p className="dashboard-widget-footnote">{closed ? 'Voting closed' : poll.myOptionId ? `${total} votes · Tap another option to change your vote` : 'Choose an option to vote'}</p></div>;
    }
    if (id === 'questions') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Questions could not load.</Empty>;
      const question = items[0];
      if (!question) return <Empty>No course questions yet.</Empty>;
      const submitReply = async (event) => {
        event.preventDefault();
        const body = reply.trim();
        if (!body || busy) return;
        setBusy(true); setNotice('');
        try { await api.post(`/questions/${question.id}/answers`, { body }); setReply(''); setNotice('Reply shared.'); onChanged(); }
        catch (error) { setNotice(error.message || 'Could not share your reply.'); }
        finally { setBusy(false); }
      };
      return <div className="dashboard-question-body"><div className="dashboard-question-subject">{question.subject}<span>{question.status === 'open' ? 'Open' : 'Resolved'}</span></div><p>{question.body}</p><div className="dashboard-question-footer"><small>{question.answers?.length || 0} answers · {question.author_name}</small><Link to="/questions">See discussion</Link></div>
        {question.status === 'open' && <form className="dashboard-inline-reply" onSubmit={submitReply}><input value={reply} onChange={(event) => setReply(event.target.value)} maxLength={2000} placeholder="Add a helpful answer…" aria-label="Add a course question answer" /><button type="submit" disabled={busy || !reply.trim()}>{busy ? 'Sending…' : 'Reply'}</button></form>}
      </div>;
    }
    if (id === 'syllabus') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Syllabus updates could not load.</Empty>;
      if (textPreview) return <article className="dashboard-syllabus-text"><button type="button" className="dashboard-inline-action" onClick={() => setTextPreview(null)}>← Updates</button><h3>{textPreview.subject} · {examLabel(textPreview.exam_type)}</h3><p>{textPreview.content_text || 'This syllabus has no text to preview.'}</p></article>;
      const latest = [...items].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 3);
      if (!latest.length) return <Empty>No syllabus has been published yet.</Empty>;
      return <div className="dashboard-content-list">{latest.map((entry) => <article className="dashboard-content-row" key={entry.id}>
        <span className="dashboard-row-main"><strong>{entry.subject}</strong><small>{examLabel(entry.exam_type)} · Updated {shortDate(entry.updated_at)}</small></span>
        {recent(entry.updated_at) && <span className="dashboard-new-badge">Updated</span>}
        <button className="dashboard-inline-action" type="button" onClick={() => openSyllabus(entry)} disabled={busy}>{entry.has_pdf || entry.has_image ? 'Preview' : 'Read'}</button>
      </article>)}</div>;
    }
    if (id === 'courses') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Course folders could not load.</Empty>;
      const folders = items.slice(0, 4);
      if (!folders.length) return <Empty>Subject folders will appear as course resources are shared.</Empty>;
      return <div className="dashboard-content-list">{folders.map((folder) => <Link className="dashboard-content-row" to="/courses" key={folder.subject}>
        <span className="dashboard-row-main"><strong>{folder.subject}</strong><small>{folder.chapters?.length || 0} chapter folders · Study materials and questions</small></span><span className="dashboard-row-trailing">Open</span>
      </Link>)}</div>;
    }
    if (id === 'campus') {
      if (!state || items === null) return <Loading />;
      if (state?.error) return <Empty>Campus Board could not load.</Empty>;
      const post = items[0];
      if (!post) return <Empty>No recent campus posts.</Empty>;
      const updateLike = async () => {
        if (busy) return;
        setBusy(true); setNotice('');
        const liked = !post.liked_by_me;
        onReplace('campus', items.map((entry) => String(entry.id) === String(post.id) ? { ...entry, liked_by_me: liked, like_count: Math.max(0, Number(entry.like_count) + (liked ? 1 : -1)) } : entry));
        try {
          const result = liked ? await api.put(`/board/posts/${post.id}/like`) : await api.del(`/board/posts/${post.id}/like`);
          onReplace('campus', items.map((entry) => String(entry.id) === String(post.id) ? { ...entry, liked_by_me: result.likedByMe, like_count: result.likeCount } : entry));
        } catch (error) { onReplace('campus', items); setNotice(error.message || 'Could not update like.'); }
        finally { setBusy(false); }
      };
      const comment = async (event) => {
        event.preventDefault(); if (!reply.trim() || busy) return;
        setBusy(true); setNotice('');
        try {
          const result = await api.post(`/board/posts/${post.id}/comments`, { body: reply.trim() });
          onReplace('campus', items.map((entry) => String(entry.id) === String(post.id) ? { ...entry, comments: [...(entry.comments || []), { ...result.comment, authorName: 'You', isMine: true }] } : entry));
          setReply('');
        } catch (error) { setNotice(error.message || 'Could not post your reply.'); }
        finally { setBusy(false); }
      };
      return <div className="dashboard-campus-body"><div className="dashboard-campus-author">{post.author_name}<span>{post.category}</span><time>{shortDate(post.created_at)}</time></div><p>{post.body}</p><div className="dashboard-campus-actions"><button type="button" className={post.liked_by_me ? 'is-liked' : ''} onClick={updateLike} disabled={busy} aria-pressed={Boolean(post.liked_by_me)}>{post.liked_by_me ? '♥' : '♡'} {post.like_count || 0}</button><span>{post.comments?.length || 0} replies</span><Link to="/board">More posts</Link></div><form className="dashboard-inline-reply" onSubmit={comment}><input value={reply} onChange={(event) => setReply(event.target.value)} maxLength={2000} placeholder="Write a quick reply…" aria-label="Add a Campus Board comment" /><button type="submit" disabled={busy || !reply.trim()}>Reply</button></form></div>;
    }
    return null;
  })();

  const eyebrow = ({ notes: 'PERSONAL', tools: 'YOUR STUDY SPACE', pyqs: 'LATEST UPLOADS', polls: 'HAVE YOUR SAY', questions: 'STUDENT HELP', syllabus: 'COURSE PLANNING', courses: 'YOUR SUBJECTS', campus: 'CAMPUS COMMUNITY' })[id];
  const title = ({ notes: 'Recent notes', tools: 'Pick up where you left off', pyqs: 'New in PYQs', polls: 'Latest poll', questions: 'Latest question', syllabus: 'Syllabus changes', courses: 'Course folders', campus: 'Around campus' })[id];
  const count = id === 'notes' ? items?.length : null;
  return <section className={`card dashboard-content-widget dashboard-content-${id}`}>
    <WidgetHeading eyebrow={eyebrow} title={title} count={count} />
    <div className="dashboard-content-body">{content}</div>
    {notice && <p className="dashboard-widget-notice" role="status">{notice}</p>}
    {preview && <FilePreviewModal file={preview} onClose={() => setPreview(null)} onDownload={() => {
      if (id === 'syllabus') {
        const entry = items?.find((item) => item.file_name === preview.name);
        return entry ? api.download(`/syllabi/${entry.id}/download`, preview.name) : Promise.resolve();
      }
      const resource = items?.find((item) => item.file_name === preview.name);
      return resource ? api.download(`/resources/${resource.id}/download`, preview.name) : Promise.resolve();
    }} />}
  </section>;
}

