import { useState } from 'react';
import {
  authLoginAccount,
  authRegister,
  generateExtensionToken,
  type AppUser,
} from '../api';

interface Props {
  user: AppUser | null;
  required?: boolean;
  onAuthenticated: (user: AppUser) => void;
  onClose: () => void;
}

export default function AuthModal({ user, required = false, onAuthenticated, onClose }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [extToken, setExtToken] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await authLoginAccount({ emailOrUsername: username, password })
          : await authRegister({ username, email: email || undefined, password });
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateExtToken() {
    setError('');
    setBusy(true);
    try {
      const { extensionToken } = await generateExtensionToken();
      setExtToken(extensionToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate extension token');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={required ? undefined : onClose}>
      <div className="add-panel pixel-panel" onClick={(e) => e.stopPropagation()}>
        <div className="add-panel-header">
          <span>{user ? `ACCOUNT · @${user.username}` : mode === 'login' ? 'SIGN IN' : 'CREATE ACCOUNT'}</span>
          {!required && (
            <button className="pixel-btn small ghost close-btn" onClick={onClose}>
              ✕
            </button>
          )}
        </div>

        {user ? (
          <div className="manual-form">
            <p className="manual-connect-hint">
              Signed in as <strong>@{user.username}</strong>. Your deck, streaks, SM-2 reviews,
              mistake logs, and retention model are isolated to your account.
            </p>
            <button
              type="button"
              className="pixel-btn accent"
              onClick={handleGenerateExtToken}
              disabled={busy}
            >
              {busy ? 'Generating…' : 'Generate Chrome Extension Token'}
            </button>
            {extToken && (
              <div className="manual-connect-form">
                <p className="manual-connect-hint">
                  Paste this token into the HaLeeCo Chrome Extension popup (shown once):
                </p>
                <input readOnly value={extToken} onFocus={(e) => e.target.select()} />
              </div>
            )}
            {error && <div className="add-panel-error">{error}</div>}
          </div>
        ) : (
          <>
            <div className="add-panel-tabs">
              <button
                type="button"
                className={mode === 'login' ? 'active' : ''}
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={mode === 'register' ? 'active' : ''}
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
              >
                Register
              </button>
            </div>

            <form className="manual-form" onSubmit={handleSubmit}>
              <input
                type="text"
                placeholder={mode === 'login' ? 'Username or email' : 'Username'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
              {mode === 'register' && (
                <input
                  type="email"
                  placeholder="Email (optional)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}
              <input
                type="password"
                placeholder="Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {error && <div className="add-panel-error">{error}</div>}
              <button type="submit" className="pixel-btn accent" disabled={busy}>
                {busy ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
