import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { normalizeSearchText, smartSearchScore } from '../search.js';
import Icon from '../components/Icon.jsx';
import LibraryIcon from '../components/LibraryIcon.jsx';

const RELATED = [
  ['calculus', 'differentiation', 'derivatives', 'integration', 'integrals'],
  ['programming', 'coding', 'computer programming', 'c programming'],
  ['linear algebra', 'matrices', 'matrix', 'eigenvalues', 'eigenvectors'],
  ['mechanics', 'kinematics', 'newton laws', 'dynamics'],
  ['electricity', 'circuits', 'ohms law', 'current voltage'],
  ['basics', 'beginner', 'introduction', 'intro'],
];
function relevance(video, query) {
  const text = `${video.subject} ${video.topic} ${video.title}`;
  const direct = smartSearchScore(text, query);
  if (Number.isFinite(direct)) return direct;
  const q = normalizeSearchText(query);
  const normalized = normalizeSearchText(text);
  return RELATED.some((group) => group.some((term) => q.includes(term))
    && group.some((term) => normalized.includes(term))) ? 8 : Infinity;
}

export default function VideoLibrary() {
  const { user } = useAuth();
  const [videos, setVideos] = useState([]);
  const [tab, setTab] = useState('community');
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ url: '', title: '', subject: '', topic: '', collection: 'community' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetchingTitle, setFetchingTitle] = useState(false);
  useEffect(() => {
    const url = form.url.trim();
    if (!editing || !/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(url)) { setFetchingTitle(false); return undefined; }
    let active = true;
    const timer = setTimeout(() => {
      setFetchingTitle(true);
      api.post('/videos/metadata', { url }).then(({ title }) => {
        if (active && title) setForm((current) => ({ ...current, title: current.title || title }));
      }).catch(() => {}).finally(() => { if (active) setFetchingTitle(false); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [editing, form.url]);
  const refresh = () => api.get('/videos').then((data) => setVideos(data.videos || []));
  useEffect(() => {
    refresh().catch((err) => setError(err.message)).finally(() => setLoading(false));
  }, []);
  const collection = useMemo(() => videos.filter((v) => v.collection === tab), [videos, tab]);
  const subjects = [...new Set(collection.map((v) => v.subject))].sort();
  const topics = [...new Set(collection.filter((v) => v.subject === subject).map((v) => v.topic))].sort();
  const results = useMemo(() => {
    if (query.trim()) return videos.map((video, index) => ({ video, index, score: relevance(video, query) }))
      .filter(({ score }) => Number.isFinite(score)).sort((a, b) => a.score - b.score || a.index - b.index).map(({ video }) => video);
    return collection.filter((v) => (!subject || normalizeSearchText(v.subject).includes(normalizeSearchText(subject))) && (!topic || v.topic === topic));
  }, [videos, collection, query, subject, topic]);
  const publish = async (event) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await api.post('/videos', form);
      setTab(form.collection); setSubject(''); setTopic(''); setQuery(''); setEditing(false);
      setForm({ url: '', title: '', subject: '', topic: '', collection: 'community' });
      await refresh();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this video link?')) return;
    try { await api.del(`/videos/${id}`); await refresh(); } catch (err) { setError(err.message); }
  };
  const changeTab = (next) => { setTab(next); setSubject(''); setTopic(''); setQuery(''); };
  const field = (name) => ({ value: form[name], onChange: (event) => setForm({ ...form, [name]: event.target.value }) });
  return (
    <section className="page video-library-page">
      <div className="page-head"><h1>Video Library</h1><button className="btn" onClick={() => setEditing(!editing)}>{editing ? 'Close form' : 'Share a video'}</button></div>
      <p className="muted">Find subject-wise lessons and open them on YouTube.</p>
      {editing && <form className="card video-share-form" onSubmit={publish}>
        <h2>Share a YouTube link</h2>
        <label className="field">YouTube URL<input className="in" type="url" required placeholder="https://youtube.com/watch?v=…" {...field('url')} /></label>
        <label className="field">Video title<input className="in" required maxLength={150} placeholder={fetchingTitle ? 'Fetching title…' : 'Auto-filled from YouTube when available'} {...field('title')} /></label>
        <div className="form-row"><label className="field">Subject<input className="in" required maxLength={100} list="video-subjects" {...field('subject')} /></label>
          <label className="field">Topic<input className="in" required maxLength={100} {...field('topic')} /></label></div>
        <datalist id="video-subjects">{[...new Set(videos.map((v) => v.subject))].map((name) => <option key={name} value={name} />)}</datalist>
        {user?.isAdmin && <label className="field">Publish to<select className="in" {...field('collection')}><option value="community">Community Videos</option><option value="admin">Admin Picks</option></select></label>}
        <button className="btn" disabled={saving}>{saving ? 'Sharing…' : 'Share video'}</button>
      </form>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chips" aria-label="Video collections">{[['community', 'Community Videos'], ['admin', 'Admin Picks']].map(([key, label]) =>
        <button key={key} className={`chip${tab === key ? ' on' : ''}`} aria-pressed={tab === key} onClick={() => changeTab(key)}>{label}</button>)}</div>
      <label className="field">Search all videos<input className="in" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setSubject(''); setTopic(''); }} placeholder="Search a subject, topic or lesson…" /></label>
      {!query.trim() && <div className="video-browse">
        <div className="video-filters">
          <label className="field">Subject<input className="in" type="search" list="video-browse-subjects" value={subject}
            placeholder="Type or choose a subject…" onChange={(event) => { setSubject(event.target.value); setTopic(''); }} />
            <datalist id="video-browse-subjects">{subjects.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
          {subject && <label className="field">Topic<select className="in" value={topic} onChange={(event) => setTopic(event.target.value)}>
            <option value="">All topics</option>{topics.map((name) => <option key={name}>{name}</option>)}
          </select></label>}
        </div>
        {!subject && subjects.length > 0 && <div className="video-subject-grid">{subjects.map((name) => <button key={name} className="video-subject-card" onClick={() => { setSubject(name); setTopic(''); }}>
          <LibraryIcon type="subject" folder={name} /><span><strong>{name}</strong><small>{collection.filter((v) => v.subject === name).length} videos</small></span><Icon name="chevronRight" />
        </button>)}</div>}
      </div>}
      {loading ? <p className="muted">Loading videos…</p> : !results.length ? <p className="empty">{query ? 'No matching videos. Try a different topic.' : 'No videos here yet.'}</p> :
        <div className="video-grid">{results.map((video) => <article className="video-card" key={video.id}>
          <a href={`https://www.youtube.com/watch?v=${video.video_id}`} target="_blank" rel="noopener noreferrer" className="video-link">
            <img src={`https://i.ytimg.com/vi/${video.video_id}/mqdefault.jpg`} alt="" loading="lazy" />
            <div><strong>{video.title}</strong><p>{video.subject} · {video.topic}</p><span>Open on YouTube ↗</span></div>
          </a>
          <div className="video-card-footer"><span className="muted small">{query.trim() ? (video.collection === 'admin' ? 'Admin Pick' : 'Community Video') : `Shared by ${video.author || 'Former student'}`}</span>
            {(video.is_mine || user?.isAdmin) && <button className="link-btn" onClick={() => remove(video.id)}>Remove</button>}</div>
        </article>)}</div>}
    </section>
  );
}
