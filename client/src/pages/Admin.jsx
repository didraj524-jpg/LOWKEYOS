import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Admin() {
  const [section, setSection] = useState('students');
  const [roster, setRoster] = useState(null);
  const [views, setViews] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const refreshRoster = () => api.get('/admin/students').then(setRoster);
  const refreshViews = () => api.get('/admin/resource-views').then(setViews);

  useEffect(() => {
    refreshRoster().catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (section === 'views') refreshViews().catch((err) => setError(err.message));
  }, [section]);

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

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Admin tools</h1>
          <p className="muted">Manage student accounts and review shared-file downloads.</p>
        </div>
      </header>

      <div className="chips" role="tablist" aria-label="Admin tools">
        <button role="tab" aria-selected={section === 'students'} className={`chip${section === 'students' ? ' on' : ''}`} onClick={() => setSection('students')}>Students</button>
        <button role="tab" aria-selected={section === 'views'} className={`chip${section === 'views' ? ' on' : ''}`} onClick={() => setSection('views')}>File activity</button>
      </div>

      {error && <div className="notice error">{error}</div>}

      {section === 'students' && (
        <>
          {!roster && !error && <p className="muted">Loading student list…</p>}
          {roster && (
            <>
              <article className="card" style={{ marginBottom: 20 }}>
                <span className="muted">Total enrolled</span>
                <div style={{ fontSize: 32, fontWeight: 700 }}>{roster.count}</div>
              </article>
              <section className="card">
                <h2>Student accounts</h2>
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
                            <td style={{ padding: '10px 8px' }}>{student.name}</td>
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
          {!views && !error && <p className="muted">Loading activity…</p>}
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
    </section>
  );
}
