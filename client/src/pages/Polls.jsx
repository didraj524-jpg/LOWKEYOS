import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { markActivityRead } from '../notifications.js';
import { usePageActivation } from '../components/usePageActivation.js';
import LoadingSkeleton from '../components/LoadingSkeleton.jsx';

const prettyDate = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const localDateTime = (date) => {
  const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return adjusted.toISOString().slice(0, 16);
};
const initialOptions = ['', ''];

export default function Polls() {
  const { user } = useAuth();
  const [polls, setPolls] = useState(null);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(initialOptions);
  const [closesAt, setClosesAt] = useState('');
  const [showVoters, setShowVoters] = useState(false);
  const [busyCreate, setBusyCreate] = useState(false);
  const [pending, setPending] = useState({});
  const [now, setNow] = useState(Date.now());
  const pendingVotes = useRef(new Set());
  const [error, setError] = useState('');

  const refresh = async () => {
    const data = await api.get('/polls');
    setPolls(data.polls);
    setError('');
  };

  useEffect(() => {
    markActivityRead('polls');
    refresh().catch((err) => setError(err.message));
  }, []);
  usePageActivation('/polls', () => refresh().catch((err) => setError(err.message)));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const createPoll = async (event) => {
    event.preventDefault();
    setBusyCreate(true);
    setError('');
    try {
      await api.post('/polls', {
        question: question.trim(),
        options: options.map((option) => option.trim()),
        closesAt: closesAt ? new Date(closesAt).toISOString() : null,
        showVoters,
      });
      setQuestion('');
      setOptions(initialOptions);
      setClosesAt('');
      setShowVoters(false);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyCreate(false);
    }
  };

  const vote = async (poll, option) => {
    if (poll.closed || pendingVotes.current.has(String(poll.id))) return;
    const pollKey = String(poll.id);
    pendingVotes.current.add(pollKey);
    setPending((current) => ({ ...current, [pollKey]: true }));
    setError('');
    const oldPoll = poll;
    const previousOption = poll.myOptionId;
    setPolls((current) => current.map((item) => {
      if (String(item.id) !== pollKey) return item;
      return {
        ...item,
        myOptionId: option.id,
        options: item.options.map((choice) => ({
          ...choice,
          voteCount: Math.max(0, Number(choice.voteCount) + (String(choice.id) === String(option.id) ? 1 : 0)
            - (String(choice.id) === String(previousOption) ? 1 : 0)),
          voters: choice.voters || [],
        })),
      };
    }));
    try {
      const result = await api.put(`/polls/${poll.id}/vote`, { optionId: option.id });
      setPolls((current) => current.map((item) => String(item.id) !== pollKey ? item : {
        ...item,
        myOptionId: result.myOptionId,
        options: item.options.map((choice) => ({
          ...choice,
          voteCount: result.options.find((count) => String(count.id) === String(choice.id))?.voteCount ?? choice.voteCount,
          voters: result.options.find((count) => String(count.id) === String(choice.id))?.voters ?? choice.voters,
        })),
      }));
    } catch (err) {
      setPolls((current) => current.map((item) => String(item.id) === pollKey ? oldPoll : item));
      setError(err.message);
    } finally {
      pendingVotes.current.delete(pollKey);
      setPending((current) => ({ ...current, [pollKey]: false }));
    }
  };

  const deletePoll = async (poll) => {
    if (!window.confirm('Delete this poll and all its votes permanently?')) return;
    setError('');
    try {
      await api.del(`/polls/${poll.id}`);
      setPolls((current) => current.filter((item) => String(item.id) !== String(poll.id)));
    } catch (err) { setError(err.message); }
  };

  return (
    <section className="page campus-polls">
      <header className="page-header">
        <div>
          <p className="eyebrow">CampusOS</p>
          <h1>Campus Polls</h1>
          <p className="muted">Quick questions for the campus. Your vote can be changed until a poll closes.</p>
        </div>
      </header>

      {error && <div className="notice error" role="alert">{error}</div>}

      {user?.isAdmin && (
        <details className="card composer-disclosure poll-create-disclosure">
          <summary>
            <span className="composer-disclosure-copy">
              <strong>Create a poll</strong>
              <span className="muted small">Ask a quick question for the campus</span>
            </span>
            <span className="composer-disclosure-chevron" aria-hidden="true" />
          </summary>
        <form className="poll-create" onSubmit={createPoll}>
          <p className="muted small">Add a question, 2–8 choices, and an optional closing time.</p>
          <label className="field">Question
            <input className="in" maxLength={240} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="What should we decide?" required />
          </label>
          <div className="poll-choice-fields">
            {options.map((option, index) => (
              <label className="field" key={index}>Option {index + 1}
                <div className="poll-option-input">
                  <input className="in" maxLength={120} value={option} onChange={(event) => setOptions((current) => current.map((item, i) => i === index ? event.target.value : item))} placeholder={`Choice ${index + 1}`} required />
                  {options.length > 2 && <button type="button" className="ghost poll-remove-option" aria-label={`Remove option ${index + 1}`} onClick={() => setOptions((current) => current.filter((_, i) => i !== index))}>×</button>}
                </div>
              </label>
            ))}
          </div>
          {options.length < 8 && <button type="button" className="link-btn poll-add-option" onClick={() => setOptions((current) => [...current, ''])}>+ Add option</button>}
          <div className="poll-create-bottom">
            <label className="field poll-close-field">Voting closes (optional)
              <input className="in" type="datetime-local" min={localDateTime(new Date(Date.now() + 60_000))} value={closesAt} onChange={(event) => setClosesAt(event.target.value)} />
            </label>
            <label className="poll-privacy-toggle">
              <input type="checkbox" role="switch" aria-checked={showVoters} checked={showVoters} onChange={(event) => setShowVoters(event.target.checked)} />
              <span className="toggle-switch-track" aria-hidden="true" />
              <span className="poll-privacy-copy"><strong>Show who voted</strong><small>{showVoters ? 'Everyone can see names and choices' : 'Anonymous: everyone sees totals only'}</small></span>
            </label>
            <button className="btn" type="submit" disabled={busyCreate}>{busyCreate ? 'Creating…' : 'Publish poll'}</button>
          </div>
        </form>
        </details>
      )}

      <div className="poll-feed-heading"><h2>Open and recent polls</h2>{polls && <span className="muted small">{polls.length} poll{polls.length === 1 ? '' : 's'}</span>}</div>
      {polls === null ? <LoadingSkeleton label="Loading polls" /> : polls.length === 0 ? (
        <div className="card poll-empty"><h3>No polls yet</h3><p className="muted">When an admin posts a poll, it will show up here.</p></div>
      ) : (
        <div className="poll-feed">
          {polls.map((poll) => {
            const closed = poll.closed || (poll.closesAt && new Date(poll.closesAt).getTime() <= now);
            const total = poll.options.reduce((sum, option) => sum + Number(option.voteCount), 0);
            const isPending = pending[String(poll.id)];
            return (
              <article className="card poll-card" key={poll.id}>
                <div className="poll-card-header">
                  <div><h3>{poll.question}</h3><p className="muted small">{closed ? 'Voting closed' : poll.closesAt ? `Closes ${prettyDate(poll.closesAt)}` : 'No closing time'} · {total} vote{total === 1 ? '' : 's'}</p></div>
                  <div className="poll-card-actions">
                    <span className={`pill ${closed ? 'poll-closed' : 'poll-open'}`}>{closed ? 'Closed' : 'Open'}</span>
                    {user?.isAdmin && <button type="button" className="ghost danger poll-delete" onClick={() => deletePoll(poll)}>Delete</button>}
                  </div>
                </div>
                <div className="poll-options">
                  {poll.options.map((option) => {
                    const selected = String(poll.myOptionId) === String(option.id);
                    const percent = total ? Math.round((Number(option.voteCount) / total) * 100) : 0;
                    return (
                      <div className={`poll-option ${selected ? 'selected' : ''}`} key={option.id}>
                        <button className="poll-vote" type="button" disabled={closed || isPending} aria-pressed={selected} onClick={(event) => { if (event.detail > 0) event.currentTarget.blur(); vote(poll, option); }}>
                          <span className="poll-option-copy"><span className="poll-radio" aria-hidden="true">{selected ? '✓' : ''}</span><span>{option.label}</span></span>
                          <span className="poll-result-count">{Number(option.voteCount)} <span className="muted">· {percent}%</span></span>
                          <span className="poll-result-bar" style={{ width: `${percent}%` }} />
                        </button>
                        {poll.showVoters && option.voters.length > 0 && <div className="poll-voters"><span className="muted small">Voted:</span> {option.voters.map((voter) => voter.name).join(', ')}</div>}
                      </div>
                    );
                  })}
                </div>
                <p className="poll-privacy-note">{poll.showVoters ? 'Voter names and choices are visible to everyone.' : 'Anonymous poll · only totals are visible.'}</p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
