import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { markActivityRead } from '../notifications.js';
import FilePreviewModal from '../components/FilePreviewModal.jsx';
import { usePageActivation } from '../components/usePageActivation.js';
import { compressBoardImage } from '../imageCompression.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const CATEGORIES = [
  ['thought', 'Thought'],
  ['question', 'Question'],
  ['idea', 'Idea'],
  ['issue', 'Issue'],
];
const STATUSES = [
  ['open', 'Open'],
  ['in_progress', 'In progress'],
  ['resolved', 'Resolved'],
  ['hidden', 'Hidden from students'],
];
const MAX_POST_LENGTH = 4000;
const MAX_ATTACHMENT_BYTES = 300 * 1024;
const formatBytes = (bytes) => bytes >= 1024 * 1024
  ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  : `${Math.ceil(bytes / 1024)} KB`;

function dateLabel(value) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function HeartIcon({ liked }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={liked ? 'heart-icon filled' : 'heart-icon'}>
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z" />
      <path className="heart-liquid-highlight" d="M6.2 6.3a3.1 3.1 0 0 1 4.3 0" />
    </svg>
  );
}

export default function Board() {
  const { user } = useAuth();
  const [posts, setPosts] = useState(null);
  const [quota, setQuota] = useState(null);
  const [category, setCategory] = useState('thought');
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [compressingAttachment, setCompressingAttachment] = useState(false);
  const [compressionProgress, setCompressionProgress] = useState(null);
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [fileWasOptimized, setFileWasOptimized] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [commentDrafts, setCommentDrafts] = useState({});
  const [postLikers, setPostLikers] = useState({});
  const [pendingLikes, setPendingLikes] = useState({});
  const pendingLikeOperations = useRef(new Map());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewingPostId, setPreviewingPostId] = useState(null);
  const isPdfAttachment = Boolean(file && (/\.pdf$/i.test(file.name) || file.type === 'application/pdf'));

  const refresh = async () => {
    const [feed, allowance] = await Promise.all([api.get('/board/posts'), api.get('/board/quota')]);
    setPosts(feed.posts);
    setQuota(allowance);
    setError('');
  };

  useEffect(() => {
    markActivityRead('board');
    refresh().catch((err) => setError(err.message));
  }, []);
  usePageActivation('/board', () => refresh().catch((err) => setError(err.message)));

  const selectAttachment = async (event) => {
    const selected = event.target.files?.[0];
    setFile(null);
    setFileWasOptimized(false);
    setAttachmentNotice('');
    setError('');
    if (!selected) return;
    if (/\.pdf$/i.test(selected.name) || selected.type === 'application/pdf') {
      const adminUpload = Boolean(user?.isAdmin);
      setCompressingAttachment(true);
      setCompressionProgress({ kind: 'pdf', phase: 'Loading PDF optimizer', percent: 0 });
      try {
        const { compressPDF } = await import('@fileslim/compress');
        const result = await compressPDF(selected, {
          mode: adminUpload ? 'balanced' : 'high',
          ...(adminUpload ? {} : { targetSize: MAX_ATTACHMENT_BYTES }),
          onProgress: (phase, percent) => setCompressionProgress({ kind: 'pdf', phase, percent }),
        });
        const optimizedFile = new File([result.blob], selected.name, {
          type: 'application/pdf',
          lastModified: selected.lastModified,
        });
        if (!adminUpload && optimizedFile.size > MAX_ATTACHMENT_BYTES) {
          setFile(selected);
          setAttachmentNotice('This PDF could not be reduced enough in the browser. The server will try once after upload.');
          return;
        }
        setFile(optimizedFile);
        setFileWasOptimized(optimizedFile.size < selected.size);
      } catch {
        setFile(selected);
        setAttachmentNotice(adminUpload
          ? 'Browser optimization was unavailable; the original PDF will be uploaded.'
          : 'Browser optimization was unavailable; the server will try once after upload.');
      } finally {
        setCompressingAttachment(false);
        setCompressionProgress(null);
      }
      return;
    }
    if (/\.(png|jpe?g|webp)$/i.test(selected.name) || selected.type.startsWith('image/')) {
      const adminUpload = Boolean(user?.isAdmin);
      setCompressingAttachment(true);
      setCompressionProgress({ kind: 'image', phase: 'Optimizing image', percent: null });
      try {
        const compressed = await compressBoardImage(selected, { bestEffort: adminUpload });
        if (!adminUpload && compressed.size > MAX_ATTACHMENT_BYTES) {
          throw new Error('This image is too large after compression. Try a smaller image.');
        }
        setFile(compressed);
        setFileWasOptimized(compressed.size < selected.size);
      } catch (err) {
        setError(err.message);
        event.target.value = '';
      } finally {
        setCompressingAttachment(false);
        setCompressionProgress(null);
      }
      return;
    }
    setFile(selected);
  };

  const submitPost = async (event) => {
    event.preventDefault();
    if (!body.trim() || compressingAttachment) return;
    if (file && quota && !quota.exempt && quota.remainingBytes <= 0) {
      setError('You have reached the 5 MB monthly attachment limit. It resets next month.');
      return;
    }
    if (file && !isPdfAttachment && quota && !quota.exempt && file.size > quota.remainingBytes) {
      setError(`That file is larger than your remaining monthly allowance (${formatBytes(quota.remainingBytes)}).`);
      return;
    }
    setBusy(true);
    setError('');
    setUploadProgress(file ? { phase: 'sending', percent: 0 } : null);
    try {
      const form = new FormData();
      form.append('category', category);
      form.append('body', body.trim());
      if (file) form.append('attachment', file);
      if (!file) {
        await api.upload('/board/posts', form);
      } else {
        const extension = file.name.split('.').pop()?.toLowerCase();
        const contentType = ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' })[extension];
        const directEligible = Boolean(contentType) && (user?.isAdmin || file.size <= MAX_ATTACHMENT_BYTES);
        let target = null;
        if (directEligible) {
          try {
            target = await api.post('/board/posts/upload-url', {
              fileName: file.name,
              fileSize: file.size,
              contentType,
              category,
              body: body.trim(),
            });
          } catch (err) {
            if (err.status && err.status < 500) throw err;
          }
        }
        if (target) {
          let directSucceeded = false;
          try {
            await api.uploadToUrl(target.uploadUrl, file, target.contentType, setUploadProgress);
            directSucceeded = true;
          } catch {
            await api.post('/board/posts/abort-upload', { key: target.key }).catch(() => {});
            await api.uploadWithProgress('/board/posts', form, setUploadProgress);
          }
          if (directSucceeded) {
            setUploadProgress({ phase: 'processing', percent: 100 });
            await api.post('/board/posts/complete-upload', {
              key: target.key,
              fileName: file.name,
              category,
              body: body.trim(),
            });
          }
        } else {
          await api.uploadWithProgress('/board/posts', form, setUploadProgress);
        }
      }
      if (file) setUploadProgress({ phase: 'refreshing', percent: 100 });
      setBody('');
      setFile(null);
      setFileWasOptimized(false);
      setAttachmentNotice('');
      const input = document.getElementById('board-attachment');
      if (input) input.value = '';
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  };

  const submitComment = async (event, postId) => {
    event.preventDefault();
    const comment = String(commentDrafts[postId] || '').trim();
    if (!comment) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/board/posts/${postId}/comments`, { body: comment });
      setCommentDrafts((current) => ({ ...current, [postId]: '' }));
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const updateStatus = async (postId, status) => {
    setBusy(true);
    setError('');
    try {
      await api.patch(`/board/posts/${postId}/status`, { status });
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const updateLikeInFeed = (targetType, postId, targetId, liked, likeCount) => {
    setPosts((current) => {
      if (!current) return current;
      return current.map((post) => {
        if (String(post.id) !== String(postId)) return post;
        if (targetType === 'post') return { ...post, liked_by_me: liked, like_count: likeCount };
        return {
          ...post,
          comments: post.comments.map((comment) => String(comment.id) === String(targetId)
            ? { ...comment, likedByMe: liked, likeCount }
            : comment),
        };
      });
    });
  };

  const toggleLike = async (url, targetType, postId, targetId, liked, likeCount) => {
    const key = targetType === 'post' ? `post:${postId}` : `comment:${targetId}`;
    let operation = pendingLikeOperations.current.get(key);
    const currentLiked = operation ? operation.desired : liked;
    const currentCount = operation ? operation.optimisticCount : Number(likeCount) || 0;
    const nextLiked = !currentLiked;
    const nextCount = Math.max(0, currentCount + (nextLiked ? 1 : -1));
    if (operation) {
      operation.desired = nextLiked;
      operation.optimisticCount = nextCount;
      updateLikeInFeed(targetType, postId, targetId, nextLiked, nextCount);
      return;
    }

    operation = { desired: nextLiked, optimisticCount: nextCount, confirmedLiked: currentLiked, confirmedCount: currentCount };
    pendingLikeOperations.current.set(key, operation);
    setPendingLikes((current) => ({ ...current, [key]: true }));
    setError('');
    updateLikeInFeed(targetType, postId, targetId, nextLiked, nextCount);
    try {
      while (operation.confirmedLiked !== operation.desired) {
        const requestedLiked = operation.desired;
        const result = requestedLiked ? await api.put(url, {}) : await api.del(url);
        operation.confirmedLiked = Boolean(result.likedByMe);
        operation.confirmedCount = Number(result.likeCount) || 0;
        if (operation.confirmedLiked === operation.desired) {
          operation.optimisticCount = operation.confirmedCount;
          updateLikeInFeed(targetType, postId, targetId, operation.confirmedLiked, operation.confirmedCount);
        } else {
          operation.optimisticCount = Math.max(0, operation.confirmedCount + (operation.desired ? 1 : -1));
          updateLikeInFeed(targetType, postId, targetId, operation.desired, operation.optimisticCount);
        }
      }
    } catch (err) {
      updateLikeInFeed(targetType, postId, targetId, operation.confirmedLiked, operation.confirmedCount);
      setError(err.message);
    } finally {
      pendingLikeOperations.current.delete(key);
      setPendingLikes((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  };

  const togglePostLikers = async (post) => {
    const key = String(post.id);
    const current = postLikers[key];
    if (current?.likers) {
      setPostLikers((entries) => {
        const next = { ...entries };
        delete next[key];
        return next;
      });
      return;
    }
    if (current?.loading) return;

    setPostLikers((entries) => ({ ...entries, [key]: { loading: true } }));
    try {
      const result = await api.get(`/board/posts/${post.id}/likes`);
      setPostLikers((entries) => ({ ...entries, [key]: { likers: result.likers } }));
    } catch (err) {
      setPostLikers((entries) => {
        const next = { ...entries };
        delete next[key];
        return next;
      });
      setError(err.message);
    }
  };

  const deletePost = async (post) => {
    if (!window.confirm('Delete this post permanently? Its comments, likes, and attachment will also be deleted. Monthly attachment use will not be refunded.')) return;
    setBusy(true);
    setError('');
    try {
      await api.del(`/board/posts/${post.id}`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteComment = async (post, comment) => {
    const prompt = user?.isAdmin && !comment.isMine
      ? `Delete ${comment.authorName}'s comment and its likes permanently?`
      : 'Delete your comment and its likes permanently?';
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setError('');
    try {
      await api.del(`/board/posts/${post.id}/comments/${comment.id}`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadAttachment = async (post) => {
    try {
      await api.download(`/board/posts/${post.id}/attachment`, post.attachment_name);
    } catch (err) {
      setError(err.message);
    }
  };

  const previewAttachment = async (post) => {
    setError('');
    setPreviewingPostId(post.id);
    try {
      const blobUrl = await api.previewUrl(`/board/posts/${post.id}/attachment?inline=true`, {
        version: `${post.attachment_bytes}:${post.attachment_name}`,
      });
      setPreview({ blobUrl, name: post.attachment_name, contentType: post.attachment_type,
        download: () => api.download(`/board/posts/${post.id}/attachment`, post.attachment_name) });
    } catch (err) {
      setError(err.message);
    } finally {
      setPreviewingPostId(null);
    }
  };

  return (
    <section className="page campus-board">
      <header className="page-header">
        <div>
          <p className="eyebrow">Campus community</p>
          <h1>Campus Board</h1>
          <p className="muted">Share a thought, ask a question, suggest an idea, or raise a campus issue.</p>
        </div>
      </header>

      <div className="board-privacy muted small">
        Posts are visible to everyone with a CampusOS account. For private or sensitive issues, <Link to="/support">message an admin</Link> instead.
      </div>

      {error && <div className="notice error" role="alert">{error} <button className="ghost" type="button" onClick={() => refresh().catch((err) => setError(err.message))}>Reload page data</button></div>}

      <details className="card composer-disclosure board-compose-disclosure">
        <summary>
          <span className="composer-disclosure-copy">
            <strong>Start a conversation</strong>
            <span className="muted small">Share a thought, question, idea, or campus issue</span>
          </span>
          <span className="composer-disclosure-chevron" aria-hidden="true" />
        </summary>
        <form className="board-compose" onSubmit={submitPost} aria-busy={busy || compressingAttachment}>
          <div className="board-compose-heading">
            <h2>Post details</h2>
            {quota?.exempt
              ? <span className="pill">Admins are exempt from student upload limits</span>
              : quota && <span className="muted small">Monthly compressed attachment use: {formatBytes(quota.usedBytes)} / 5 MB</span>}
          </div>
        {!quota?.exempt && quota && (
          <div className="board-quota-track" role="progressbar" aria-label="Monthly attachment allowance"
            aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, Math.round((quota.usedBytes / quota.limitBytes) * 100))}>
            <span style={{ width: `${Math.min(100, (quota.usedBytes / quota.limitBytes) * 100)}%` }} />
          </div>
        )}
        <label className="field">Post type
          <select className="in" value={category} onChange={(event) => setCategory(event.target.value)}>
            {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="field">Your post
          <textarea className="in" value={body} onChange={(event) => setBody(event.target.value)} rows={4}
            maxLength={MAX_POST_LENGTH} required placeholder="What’s on your mind about campus?" />
        </label>
        <div className="board-compose-footer">
          <label className="field board-attachment-field">Optional attachment
            <input id="board-attachment" className="in" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp"
              disabled={busy || compressingAttachment} onChange={selectAttachment} />
            <span className="muted small">PDFs and images are optimized in this browser before upload. Students share 5 MB per calendar month; admins are exempt from student upload limits.</span>
            {compressingAttachment && <span className="board-compressing muted small" role="status">
              <span className="board-upload-spinner" aria-hidden="true" />
              {compressionProgress?.kind === 'pdf'
                ? `Optimizing PDF in browser${compressionProgress.phase ? ` · ${compressionProgress.phase}` : ''}${Number.isFinite(compressionProgress.percent) ? ` · ${compressionProgress.percent}%` : ''}…`
                : 'Preparing image on this device…'}
            </span>}
            {attachmentNotice && <span className="muted small" role="status">{attachmentNotice}</span>}
            {file && <span className="tag soon">Selected · {file.name} · {formatBytes(file.size)}{isPdfAttachment
              ? fileWasOptimized ? ' after browser optimization' : ' original file size'
              : fileWasOptimized ? ' after image optimization' : ' original file size'}</span>}
          </label>
          <div className="board-compose-actions">
            <span className="muted small">{body.length}/{MAX_POST_LENGTH}</span>
            <button className="btn" disabled={busy || compressingAttachment || !body.trim()}>{compressingAttachment ? 'Compressing image…' : busy ? 'Posting…' : 'Post to board'}</button>
          </div>
        </div>
        {busy && uploadProgress && (
          <div className="board-upload-status" role="status" aria-live="polite">
            <div className="board-upload-status-copy">
              <span className="board-upload-spinner" aria-hidden="true" />
              <strong>{uploadProgress?.phase === 'sending'
                ? `Uploading attachment… ${uploadProgress.percent}%`
                : uploadProgress?.phase === 'refreshing'
                  ? 'Post saved. Refreshing the board…'
                  : 'File received. Compressing and saving…'}</strong>
            </div>
            <div className={`board-upload-progress${uploadProgress?.phase === 'sending' ? '' : ' is-indeterminate'}`}
              role="progressbar"
              aria-label={uploadProgress?.phase === 'sending' ? 'Attachment upload progress' : 'Saving attachment'}
              aria-valuemin="0" aria-valuemax="100"
              {...(uploadProgress?.phase === 'sending' ? { 'aria-valuenow': uploadProgress.percent } : {})}>
              <span style={uploadProgress?.phase === 'sending' ? { width: `${uploadProgress.percent}%` } : undefined} />
            </div>
            <span className="muted small">Keep this page open until the post appears.</span>
          </div>
        )}
        </form>
      </details>

      <section className="board-feed" aria-label="Campus posts">
        <div className="board-feed-heading"><h2>Recent conversations</h2><span className="muted small">Newest first</span></div>
        {posts === null && !error && <LoadingSkeleton label="Loading board posts" />}
        {posts?.length === 0 && <div className="card empty">No posts yet. Start the first campus conversation.</div>}
        {posts?.map((post) => (
          <article className={`card board-post${post.status === 'hidden' ? ' board-post-hidden' : ''}`} key={post.id}>
            <header className="board-post-header">
              <div>
                <div className="board-author">{post.author_name}{post.author_is_admin && <span className="pill">Admin</span>}</div>
                <div className="muted small">{dateLabel(post.created_at)}</div>
              </div>
              <div className="board-post-badges">
                <span className={`tag board-category category-${post.category}`}>{CATEGORIES.find(([value]) => value === post.category)?.[1]}</span>
                {post.status !== 'open' && <span className="tag board-status">{post.status === 'hidden' && post.is_mine && !user?.isAdmin ? 'Hidden from others' : STATUSES.find(([value]) => value === post.status)?.[1]}</span>}
              </div>
            </header>
            <p className="board-post-body">{post.body}</p>
            {post.attachment_key && (
              <div className="board-attachment-actions">
                <button className="ghost board-download" type="button" onClick={() => previewAttachment(post)} disabled={previewingPostId === post.id}>
                  {previewingPostId === post.id ? 'Opening preview…' : `Preview ${post.attachment_name}`}
                </button>
                <button className="ghost board-download" type="button" onClick={() => downloadAttachment(post)}>
                  Download <span className="muted small">({formatBytes(Number(post.attachment_bytes) || 0)})</span>
                </button>
              </div>
            )}
            <div className="board-post-actions">
              {(post.status !== 'hidden' || user?.isAdmin) && (
                <button className={`board-like${post.liked_by_me ? ' liked' : ''}`} type="button"
                  aria-label={`${post.liked_by_me ? 'Unlike' : 'Like'} post${post.like_count ? `, ${post.like_count} likes` : ''}`}
                  aria-pressed={post.liked_by_me} aria-busy={Boolean(pendingLikes[`post:${post.id}`])}
                  onClick={() => toggleLike(`/board/posts/${post.id}/like`, 'post', post.id, post.id, post.liked_by_me, post.like_count)}>
                  <HeartIcon liked={post.liked_by_me} /><span>{post.like_count}</span>
                </button>
              )}
              {Number(post.like_count) > 0 && (
                <button className="ghost board-likers-toggle" type="button"
                  disabled={postLikers[String(post.id)]?.loading}
                  aria-expanded={Boolean(postLikers[String(post.id)]?.likers)}
                  aria-controls={`post-likers-${post.id}`}
                  onClick={() => togglePostLikers(post)}>
                  {postLikers[String(post.id)]?.loading
                    ? 'Loading names…'
                    : postLikers[String(post.id)]?.likers ? 'Hide names' : `Who liked this (${post.like_count})`}
                </button>
              )}
              {(post.is_mine || user?.isAdmin) && (
                <button className="ghost danger" type="button" disabled={busy} onClick={() => deletePost(post)}>
                  Delete post
                </button>
              )}
            </div>
            {postLikers[String(post.id)]?.likers && (
              <div className="board-liker-list" id={`post-likers-${post.id}`} role="status">
                <span className="muted small">Liked by</span>
                <span>{postLikers[String(post.id)].likers.map((liker) => liker.name).join(', ') || 'No likes yet.'}</span>
              </div>
            )}
            {user?.isAdmin && (
              <label className="field board-moderation">Admin status
                <select className="in" value={post.status} disabled={busy} onChange={(event) => updateStatus(post.id, event.target.value)}>
                  {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            )}
            <div className="board-comments">
              <h3>Comments <span className="muted small">({post.comments.length})</span></h3>
              {post.comments.map((comment) => (
                <div className="board-comment" key={comment.id}>
                  <div className="board-comment-header">
                    <div className="board-author">{comment.authorName}{comment.isAdmin && <span className="pill">Admin</span>}
                      <span className="muted small"> · {dateLabel(comment.createdAt)}</span></div>
                    <div className="board-post-actions">
                      {(post.status !== 'hidden' || user?.isAdmin) && (
                        <button className={`board-like${comment.likedByMe ? ' liked' : ''}`} type="button"
                          aria-label={`${comment.likedByMe ? 'Unlike' : 'Like'} comment${comment.likeCount ? `, ${comment.likeCount} likes` : ''}`}
                          aria-pressed={comment.likedByMe} aria-busy={Boolean(pendingLikes[`comment:${comment.id}`])}
                          onClick={() => toggleLike(`/board/posts/${post.id}/comments/${comment.id}/like`, 'comment', post.id, comment.id, comment.likedByMe, comment.likeCount)}>
                          <HeartIcon liked={comment.likedByMe} /><span>{comment.likeCount}</span>
                        </button>
                      )}
                      {(comment.isMine || user?.isAdmin) && <button className="ghost danger" type="button" disabled={busy} onClick={() => deleteComment(post, comment)}>Delete</button>}
                    </div>
                  </div>
                  <p>{comment.body}</p>
                </div>
              ))}
              {(post.status !== 'hidden' || user?.isAdmin) && (
                <form className="board-reply-form" onSubmit={(event) => submitComment(event, post.id)}>
                  <label className="visually-hidden" htmlFor={`comment-${post.id}`}>Comment on {post.author_name}'s post</label>
                  <input id={`comment-${post.id}`} className="in" value={commentDrafts[post.id] || ''}
                    maxLength={2000} onChange={(event) => setCommentDrafts((current) => ({ ...current, [post.id]: event.target.value }))}
                    placeholder="Write a comment…" />
                  <button className="ghost" disabled={busy || !String(commentDrafts[post.id] || '').trim()}>Comment</button>
                </form>
              )}
            </div>
          </article>
        ))}
      </section>
      {preview && <FilePreviewModal file={preview} onClose={() => setPreview(null)} onDownload={preview.download} />}
    </section>
  );
}
