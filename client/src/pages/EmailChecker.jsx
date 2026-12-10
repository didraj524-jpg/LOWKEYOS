
import { useState } from 'react';
import { api } from '../api.js';

export default function EmailChecker() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const checkEmail = async (e) => {
    e.preventDefault();

    setResult(null);
    setError('');
    setLoading(true);

    try {
      const data = await api.post('/email-checker', { email });
      setResult(data);
    } catch (err) {
      setError(err.message || 'Unable to check email.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <h1>Email Checker</h1>
      <p className="muted">
        Check email format and domain mail records.
      </p>

      <div className="card">
        <form onSubmit={checkEmail}>
          <label>
            Email address

            <input
              className="in"
              type="email"
              placeholder="example@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={254}
              required
            />
          </label>

          <button
            className="btn"
            type="submit"
            disabled={loading || !email.trim()}
          >
            {loading ? 'Checking...' : 'Check Email'}
          </button>
        </form>
      </div>

      {error && (
        <div className="card">
          <p className="error">{error}</p>
        </div>
      )}

      {result && (
        <div className="card">
          <h2>
            {result.valid ? 'Domain check passed' : 'Domain check failed'}
          </h2>

          <p><strong>Email:</strong> {result.email || email}</p>
          <p><strong>Format:</strong> {result.formatValid ? 'Valid' : 'Invalid'}</p>
          <p><strong>Domain:</strong> {result.domainExists ? 'Found' : 'Not found'}</p>
          <p><strong>Mail records:</strong> {result.mxRecordsFound ? 'Found' : 'Not found'}</p>
          <p>{result.message}</p>

          <p className="muted">
            Note: This check cannot confirm whether the individual mailbox exists.
          </p>
        </div>
      )}
    </div>
  );
}
