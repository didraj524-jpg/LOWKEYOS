import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { markActivityRead } from '../notifications.js';
import { usePageActivation } from '../components/usePageActivation.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const ONLINE_WINDOW_MS = 5 * 60 * 1000;

function lastActiveLabel(value, now) {
  if (!value) return 'No activity recorded yet';
  const timestamp = new Date(value);
  const elapsed = Math.max(0, now - timestamp.getTime());
  if (elapsed < 60_000) return 'Just now';
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)} min ago`;
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))} hr ago`;
  return timestamp.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function Admin() {
  const [section, setSection] = useState('students');
  const [roster, setRoster] = useState(null);
  const [views, setViews] = useState(null);
  const [supportThreads, setSupportThreads] = useState(null);
  const [selectedSupportStudent, setSelectedSupportStudent] = useState(null);
  const [supportConversation, setSupportConversation] = useState(null);
  const [supportReply, setSupportReply] = useState('');
  const [supportBusy, setSupportBusy] = useState(false);
  const [recoveryRequests, setRecoveryRequests] = useState(null);
  const [recoveryCode, setRecoveryCode] = useState(null);
  const [recoveryBusyId, setRecoveryBusyId] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());

  const refreshRoster = () => api.get('/admin/students').then(setRoster);
  const refreshViews = () => api.get('/admin/resource-views').then(setViews);
  const refreshRecoveryRequests = () => api.get('/admin/recovery-requests').then((result) => setRecoveryRequests(result.requests));
  const refreshSupport = async () => {
    const result = await api.get('/admin/support/threads');
    setSupportThreads(result.threads);
  };

  useEffect(() => {
    markActivityRead('students');
    refreshRoster().catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (section !== 'students') return undefined;
    const timer = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [section]);

  useEffect(() => {
    if (section === 'views') refreshViews().catch((err) => setError(err.message));
  }, [section]);

  useEffect(() => {
    if (section === 'support') refreshSupport().catch((err) => setError(err.message));
  }, [section]);

  useEffect(() => {
    if (section === 'recovery') refreshRecoveryRequests().catch((err) => setError(err.message));
    else setRecoveryCode(null);
  }, [section]);

  usePageActivation('/admin', () => {
    refreshRoster().catch((err) => setError(err.message));
    if (section === 'views') refreshViews().catch((err) => setError(err.message));
    if (section === 'support') refreshSupport().catch((err) => setError(err.message));
    if (section === 'recovery') refreshRecoveryRequests().catch((err) => setError(err.message));
    if (section === 'support' && selectedSupportStudent) {
      api.get(`/admin/support/threads/${selectedSupportStudent}`)
        .then(setSupportConversation)
        .catch((err) => setError(err.message));
    }
  });

  useEffect(() => {
    if (section !== 'support' || !selectedSupportStudent) {
      setSupportConversation(null);
      return;
    }
    let active = true;
    setSupportConversation(null);
    api.get(`/admin/support/threads/${selectedSupportStudent}`)
      .then(async (conversation) => {
        if (!active) return;
        setSupportConversation(conversation);
        window.dispatchEvent(new Event('campusos:support-read'));
        await refreshSupport();
      })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [section, selectedSupportStudent]);

  const sendSupportReply = async (event) => {
    event.preventDefault();
    const body = supportReply.trim();
    if (!body || !selectedSupportStudent) return;
    setSupportBusy(true);
    setError('');
    try {
      await api.post(`/admin/support/threads/${selectedSupportStudent}/messages`, { body });
      setSupportReply('');
      const [conversation] = await Promise.all([
        api.get(`/admin/support/threads/${selectedSupportStudent}`),
        refreshSupport(),
      ]);
      setSupportConversation(conversation);
    } catch (err) {
      setError(err.message);
    } finally {
      setSupportBusy(false);
    }
  };

  const setSupportStatus = async () => {
    if (!supportConversation?.thread) return;
    const status = supportConversation.thread.status === 'resolved' ? 'open' : 'resolved';
    setError('');
    try {
      const result = await api.patch(`/admin/support/threads/${selectedSupportStudent}`, { status });
      setSupportConversation((current) => ({ ...current, thread: { ...current.thread, ...result.thread } }));
      await refreshSupport();
    } catch (err) {
      setError(err.message);
    }
  };

  const issueRecoveryCode = async (request) => {
    const approved = window.confirm(
      `Verify ${request.student_name} through a trusted campus channel before issuing a code. It expires in 30 minutes and is shown only once. If replacing a code, the earlier code stops working. Continue?`,
    );
    if (!approved) return;
    setRecoveryBusyId(request.id);
    setRecoveryCode(null);
    setError('');
    try {
      const result = await api.post(`/admin/recovery-requests/${request.id}/code`, {});
      setRecoveryCode({ id: request.id, code: result.recoveryCode, expiresAt: result.request.recovery_code_expires_at });
      await refreshRecoveryRequests();
    } catch (err) {
      setError(err.message);
    } finally {
      setRecoveryBusyId(null);
    }
  };

  const denyRecoveryRequest = async (request) => {
    if (!window.confirm(`Deny ${request.student_name}'s recovery request? Any code already issued will stop working.`)) return;
    setRecoveryBusyId(request.id);
    setError('');
    try {
      await api.patch(`/admin/recovery-requests/${request.id}`, { status: 'denied' });
      if (recoveryCode?.id === request.id) setRecoveryCode(null);
      await refreshRecoveryRequests();
    } catch (err) {
      setError(err.message);
    } finally {
      setRecoveryBusyId(null);
    }
  };

  const toggleBan = async (student) => {
    const nextState = !student.banned_at;
    if (!window.confirm(`${nextState ? 'Ban' : 'Restore'} ${student.name}'s account?`)) return;
    setBusyId(student.id);
    setError('');
    try {
      await api.patch(`/admin/students/${student.id}/ban`, { banned: nextState });
      await refreshRoster();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const deleteStudent = async (student) => {
    if (!window.confirm(`Permanently delete ${student.name}'s account? Their private notes, timetable, deadlines, and bookmarks will be deleted. Shared uploads will remain available.`)) return;
    setBusyId(student.id);
    setError('');
    try {
      await api.del(`/admin/students/${student.id}`);
      await refreshRoster();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const unreadSupportCount = supportThreads?.reduce((total, thread) => total + Number(thread.unread_count || 0), 0) || 0;

  return (
    <section className={`page admin-page admin-page-${section}`}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Admin tools</h1>
          <p className="muted">Manage student accounts, recovery requests, and shared-file activity.</p>
        </div>
      </header>

      <div className="chips" role="tablist" aria-label="Admin tools">
        <button role="tab" aria-selected={section === 'students'} className={`chip${section === 'students' ? ' on' : ''}`} onClick={() => setSection('students')}>Students</button>
        <button role="tab" aria-selected={section === 'views'} className={`chip${section === 'views' ? ' on' : ''}`} onClick={() => setSection('views')}>File activity</button>
        <button role="tab" aria-selected={section === 'recovery'} className={`chip${section === 'recovery' ? ' on' : ''}`} onClick={() => setSection('recovery')}>Account recovery{recoveryRequests?.filter((item) => item.status === 'pending').length ? ` (${recoveryRequests.filter((item) => item.status === 'pending').length})` : ''}</button>
        <button role="tab" aria-selected={section === 'support'} className={`chip${section === 'support' ? ' on' : ''}`} onClick={() => { setSelectedSupportStudent(null); setSupportConversation(null); setSection('support'); }}>Support messages{unreadSupportCount ? ` (${unreadSupportCount} new)` : ''}</button>
      </div>

      {error && <div className="notice error">{error}</div>}

      {section === 'students' && (
        <>
          {!roster && !error && <LoadingSkeleton variant="rows" count={4} label="Loading students" />}
          {roster && (
            <>
              <article className="card" style={{ marginBottom: 20 }}>
                <span className="muted">Total enrolled</span>
                <div style={{ fontSize: 32, fontWeight: 700 }}>{roster.count}</div>
              </article>
              <section className="card">
                <h2>Student accounts</h2>
                <p className="muted small">Online means the app was used within the last 5 minutes.</p>
                {roster.students.length ? (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr>
                          <th style={{ padding: '10px 8px' }}>Name</th>
                          <th style={{ padding: '10px 8px' }}>Email</th>
                          <th style={{ padding: '10px 8px' }}>Status</th>
                          <th style={{ padding: '10px 8px' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {roster.students.map((student) => (
                          <tr key={student.id} style={{ borderTop: '1px solid var(--line, #e5e7eb)' }}>
                            <td style={{ padding: '10px 8px' }}>
                              <span className="student-name-cell">
                                <span>{student.name}</span>
                                {student.is_admin && <span className="tag admin-tag">Admin</span>}
                                {student.last_seen_at && clockNow - new Date(student.last_seen_at).getTime() < ONLINE_WINDOW_MS
                                  && <span className="tag student-online-tag">Online</span>}
                              </span>
                              <span className="muted small student-last-active"
                                title={student.last_seen_at ? new Date(student.last_seen_at).toLocaleString() : undefined}>
                                Last active: {lastActiveLabel(student.last_seen_at, clockNow)}
                              </span>
                            </td>
                            <td style={{ padding: '10px 8px' }}>{student.email}</td>
                            <td style={{ padding: '10px 8px' }}>{student.banned_at ? 'Banned' : 'Active'}</td>
                            <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                              <button className="ghost" disabled={busyId === student.id} onClick={() => toggleBan(student)}>
                                {student.banned_at ? 'Unban' : 'Ban'}
                              </button>{' '}
                              <button className="ghost" disabled={busyId === student.id} onClick={() => deleteStudent(student)}>
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="muted">No student accounts yet.</p>}
              </section>
            </>
          )}
        </>
      )}

      {section === 'views' && (
        <section className="card">
          <h2>Recent file activity</h2>
          <p className="muted small">These entries confirm a successful download, not that the student read the file. Showing the latest 200.</p>
          {!views && !error && <LoadingSkeleton variant="rows" count={4} label="Loading activity" />}
          {views && views.views.length === 0 && <p className="empty">No shared files have been downloaded yet.</p>}
          {views?.views.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr>
                    <th style={{ padding: '10px 8px' }}>Student</th>
                    <th style={{ padding: '10px 8px' }}>File</th>
                    <th style={{ padding: '10px 8px' }}>Type</th>
                    <th style={{ padding: '10px 8px' }}>Downloaded</th>
                  </tr>
                </thead>
                <tbody>
                  {views.views.map((view) => (
                    <tr key={view.id} style={{ borderTop: '1px solid var(--line, #e5e7eb)' }}>
                      <td style={{ padding: '10px 8px' }}>
                        <strong>{view.student_name}</strong><br />
                        <span className="muted small">{view.student_email}</span>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        <strong>{view.resource_title}</strong><br />
                        <span className="muted small">{view.subject}</span>
                      </td>
                      <td style={{ padding: '10px 8px' }}>{view.kind}</td>
                      <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>{new Date(view.viewed_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {section === 'recovery' && (
        <section className="card">
          <div className="page-head">
            <div>
              <h2>Account recovery requests</h2>
              <p className="muted small">Verify each student through a trusted campus channel before issuing a reset code. Never ask for their current password or other account codes.</p>
            </div>
            <button className="ghost" type="button" onClick={() => refreshRecoveryRequests().catch((err) => setError(err.message))}>Refresh</button>
          </div>
          {recoveryCode && (
            <div className="success" role="status" style={{ marginTop: 16 }}>
              <strong>One-time code for {recoveryRequests?.find((item) => item.id === recoveryCode.id)?.student_name || 'student'}</strong>
              <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: '.08em', margin: '8px 0', userSelect: 'all' }}>{recoveryCode.code}</div>
              <span className="small">Give it to the verified student through a trusted campus channel. It expires {new Date(recoveryCode.expiresAt).toLocaleString()}. This code cannot be viewed again after you leave this section.</span>
            </div>
          )}
          {!recoveryRequests && !error && <LoadingSkeleton variant="rows" count={3} label="Loading requests" />}
          {recoveryRequests?.length === 0 && <p className="empty">No recovery requests yet.</p>}
          {!!recoveryRequests?.length && (
            <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
              {recoveryRequests.map((request) => (
                <article key={request.id} className="card" style={{ padding: 16 }}>
                  <div className="page-head">
                    <div>
                      <strong>{request.student_name}</strong>
                      <div className="muted small">{request.student_email} · Submitted {new Date(request.created_at).toLocaleString()}</div>
                      {request.message && <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{request.message}</p>}
                    </div>
                    <span className="tag">{request.status}{request.status === 'approved' && request.recovery_code_expires_at ? ` · code expires ${new Date(request.recovery_code_expires_at).toLocaleString()}` : ''}</span>
                  </div>
                  {['pending', 'approved'].includes(request.status) && (
                    <div className="chips" style={{ marginTop: 12 }}>
                      <button className="btn" type="button" disabled={recoveryBusyId === request.id} onClick={() => issueRecoveryCode(request)}>
                        {recoveryBusyId === request.id ? 'Working…' : request.status === 'approved' ? 'Issue replacement code' : 'Verify & issue code'}
                      </button>
                      <button className="ghost" type="button" disabled={recoveryBusyId === request.id} onClick={() => denyRecoveryRequest(request)}>Deny request</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'support' && (
        <section className="card">
          <div className="page-head">
            <div>
              <h2>Student support</h2>
              <p className="muted small">Private text conversations with students. Messages are limited to 4,000 characters.</p>
            </div>
            <button className="ghost" type="button" onClick={() => refreshSupport().catch((err) => setError(err.message))}>Refresh</button>
          </div>

          {!supportThreads && !error && <LoadingSkeleton variant="rows" count={4} label="Loading support messages" />}
          {supportThreads?.length === 0 && <p className="empty">No student messages yet.</p>}
          {!!supportThreads?.length && (
            <div className={`support-admin-grid${selectedSupportStudent ? ' has-selection' : ''}`} style={{ marginTop: 18 }}>
              <div className={`support-thread-list${selectedSupportStudent ? ' has-selection' : ''}`} aria-label="Student conversations">
                {supportThreads.map((thread) => (
                  <button key={thread.student_id} type="button" className="support-thread-select"
                    aria-pressed={selectedSupportStudent === thread.student_id}
                    onClick={() => setSelectedSupportStudent(thread.student_id)}>
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong>{thread.student_name}</strong>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className="muted small">{thread.status}</span>
                        {Number(thread.unread_count) > 0 && <span className="notification-badge">{thread.unread_count > 99 ? '99+' : thread.unread_count}</span>}
                      </span>
                    </span>
                    <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
                      {thread.latest_sender_role === 'admin' ? 'Admin' : 'Student'}: {thread.latest_message}
                    </span>
                    <span className="muted small" style={{ display: 'block', marginTop: 4 }}>{thread.student_email}</span>
                  </button>
                ))}
              </div>

              <div className="support-thread-content">
                {selectedSupportStudent && <button className="ghost support-back-button" type="button"
                  onClick={() => { setSelectedSupportStudent(null); setSupportConversation(null); }}>← All student messages</button>}
                {!selectedSupportStudent && <p className="muted">Select a student conversation to read and reply.</p>}
                {selectedSupportStudent && !supportConversation && !error && <LoadingSkeleton variant="rows" count={3} label="Loading conversation" />}
                {supportConversation && (
                  <>
                    <div className="page-head" style={{ marginBottom: 12 }}>
                      <div>
                        <h3>{supportConversation.thread.student_name}</h3>
                        <span className="muted small">{supportConversation.thread.student_email}</span>
                      </div>
                      <button className="ghost" type="button" onClick={setSupportStatus}>
                        {supportConversation.thread.status === 'resolved' ? 'Reopen' : 'Mark resolved'}
                      </button>
                    </div>
                    <div className="support-messages" role="log" aria-label="Student support conversation" aria-live="polite">
                      {supportConversation.messages.map((item) => (
                        <article key={item.id} className={`support-message${item.sender_role === 'admin' ? ' mine' : ''}`}>
                          <div className="muted small" style={{ marginBottom: 4 }}>
                            {item.sender_role === 'admin' ? 'Admin' : 'Student'} · {new Date(item.created_at).toLocaleString()}
                          </div>
                          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.body}</div>
                        </article>
                      ))}
                    </div>
                    <form onSubmit={sendSupportReply} style={{ marginTop: 14 }}>
                      <label className="field">Reply
                        <textarea className="in" value={supportReply} onChange={(event) => setSupportReply(event.target.value)}
                          rows={3} maxLength={4000} required placeholder="Write a reply…" />
                      </label>
                      <div className="page-head" style={{ marginTop: 8 }}>
                        <span className="muted small">{supportReply.length}/4000</span>
                        <button className="btn" disabled={supportBusy || !supportReply.trim()}>{supportBusy ? 'Sending…' : 'Send reply'}</button>
                      </div>
                    </form>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
