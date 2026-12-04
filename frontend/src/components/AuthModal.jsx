import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function AuthModal({ isOpen, onClose, initialMode = 'signup', onSuccess }) {
  const { pendingEmail, logout, login, signup, sendEmailCode, verifyEmailCode, loginDirect, loginGoogle, resetPassword, isConfigured } = useAuth();
  const { toast } = useToast();

  const [selectedMode, setMode] = useState(isConfigured && initialMode === 'direct' ? 'login' : initialMode); // 'login' | 'signup' | 'direct' | 'forgot'
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ message: '', error: false });

  const mode = pendingEmail ? 'verify' : selectedMode;
  const inputs = useRef([]);
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (!remaining) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [until, Boolean(remaining)]);
  const requestCode = async () => {
    await sendEmailCode();
    setNow(Date.now());
    setUntil(Date.now() + 60000);
  };
  const close = () => { if (!busy && mode !== 'verify') onClose(); };

  if (!isOpen) return null;

  const handleDirectAccess = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setStatus({ message: 'Entering directly…', error: false });
    try {
      const chosenName = name.trim() || 'Creator';
      await loginDirect(chosenName);
      toast(`Signed in directly as ${chosenName}.`, 'success');
      onClose();
      onSuccess?.();
    } catch (err) {
      setStatus({ message: err.message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus({ message: '', error: false });

    if (mode === 'direct') {
      return handleDirectAccess(e);
    }

    if (mode === 'signup' && password !== confirmPassword) {
      setStatus({ message: 'Passwords do not match.', error: true });
      return;
    }

    if (mode === 'forgot') {
      if (!email.trim()) {
        setStatus({ message: 'Enter your email address first.', error: true });
        return;
      }
      setBusy(true);
      try {
        await resetPassword(email);
        setStatus({ message: 'Password reset link sent to your email.', error: false });
        toast('Password reset email sent.', 'success');
      } catch (err) {
        setStatus({ message: err.message, error: true });
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setStatus({ message: 'Connecting securely…', error: false });

    try {
      if (mode === 'verify') {
        await verifyEmailCode(code);
        setCode('');
        toast('Email verified.', 'success');
        onClose();
        onSuccess?.();
        return;
      }
      const account = mode === 'login' ? await login(email, password) : await signup(email, password, name);
      if (account?.verificationRequired) {
        setMode('verify');
        setPassword('');
        setConfirmPassword('');
        await requestCode();
        setStatus({message: 'A six-digit code was sent to your email.', error: false});
        return;
      }
      if (mode === 'login') {
        toast('Welcome back to RotSac.', 'success');
      } else {
        toast('Your account was created successfully.', 'success');
      }
      onClose();
      onSuccess?.();
    } catch (err) {
      setStatus({ message: err.message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      await requestCode();
      setCode('');
      setStatus({message: 'A new code was sent to your email.', error: false});
    } catch (error) {
      setStatus({message: error.message, error: true});
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setBusy(true);
    setStatus({ message: 'Connecting with Google…', error: false });
    try {
      await loginGoogle(mode === 'signup');
      toast('Signed in with Google.', 'success');
      onClose();
      onSuccess?.();
    } catch (err) {
      setStatus({ message: err.message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={close} role="dialog" aria-modal="true">
      <div className="auth-dialog-card" onClick={e => e.stopPropagation()}>
        <button type="button" hidden={busy || mode === 'verify'} className="dialog-x" onClick={close} aria-label="Close dialog">
          ×
        </button>

        <div className="auth-dialog-head">
          <span className="auth-kicker">ROTSAC ACCOUNT ✳</span>
          <h2 className="auth-title">
            {mode === 'verify' ? 'Verify your email.' : mode === 'login' ? 'Welcome back.' : mode === 'direct' ? 'Instant Access.' : mode === 'forgot' ? 'Reset password.' : 'Welcome to RotSac.'}
          </h2>
          <p className="auth-subtitle">
            {mode === 'verify' ? `Enter the six-digit code for ${pendingEmail || email.trim()}.` : mode === 'login'
              ? 'Sign in directly with your email and password.'
              : mode === 'direct'
              ? 'Jump directly into your workspace without Google OAuth or email passwords.'
              : mode === 'forgot'
              ? 'Enter your email to receive a password reset link.'
              : 'Create your account directly and start building.'}
          </p>
        </div>

        {mode !== 'verify' && mode !== 'forgot' && (
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              className={`auth-tab ${mode === 'signup' ? 'is-active' : ''}`}
              onClick={() => { setMode('signup'); setStatus({ message: '', error: false }); }}
            >
              Sign up
            </button>
            <button
              type="button"
              className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
              onClick={() => { setMode('login'); setStatus({ message: '', error: false }); }}
            >
              Log in
            </button>
            {!isConfigured && <button
              type="button"
              className={`auth-tab ${mode === 'direct' ? 'is-active' : ''}`}
              onClick={() => { setMode('direct'); setStatus({ message: '', error: false }); }}
            >
              ⚡ Instant Direct
            </button>}
          </div>
        )}

        {mode === 'verify' ? (
          <form onSubmit={handleSubmit} className="auth-form">
            <div role="group" aria-label="Verification code">
              <p>Verification code</p>
              <div style={{display: 'flex', gap: 6}}>
                {Array.from({length: 6}, (_, i) => <input key={i}
                  ref={el => { inputs.current[i] = el; }}
                  aria-label={`Code digit ${i + 1}`} className="form-input"
                  style={{minWidth: 0, paddingInline: 0, textAlign: 'center'}}
                  inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'}
                  autoFocus={i === 0} value={code[i] || ''}
                  onFocus={event => event.target.select()}
                  onKeyDown={event => {
                    if (event.key === 'Backspace' && !code[i] && i) inputs.current[i - 1].focus();
                  }}
                  onChange={event => {
                    const digits = event.target.value.replace(/\D/g, '');
                    const start = Math.min(i, code.length);
                    const next = (code.slice(0, start) + digits + code.slice(start + Math.max(1, digits.length))).slice(0, 6);
                    setCode(next);
                    if (digits) inputs.current[Math.min(5, start + digits.length)].focus();
                  }} />)}
              </div>
            </div>
            {status.message && <p role={status.error ? 'alert' : 'status'}>{status.message}</p>}
            <button className="dark-btn wide-btn" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Please wait…' : 'Verify email'}</button>
            <button className="soft-btn" type="button" disabled={busy || remaining > 0} onClick={resend}>{remaining ? `Resend in ${remaining}s` : 'Resend code'}</button>
            <button className="soft-btn" type="button" disabled={busy} onClick={async () => {
              await logout();
              setUntil(0);
              setEmail('');
              setMode('signup');
              setCode('');
              setStatus({message: '', error: false});
            }}>Restart signup</button>
          </form>
        ) : mode === 'direct' ? (
          <form onSubmit={handleDirectAccess} className="auth-form-body">
            <div className="form-group">
              <label className="field-label" htmlFor="auth-direct-name">Your Display Name</label>
              <input
                id="auth-direct-name"
                className="form-input"
                type="text"
                placeholder="e.g. Satyam Gaurav or Guest Creator"
                value={name}
                onChange={e => setName(e.target.value)}
                autoFocus
              />
              <small style={{ color: 'var(--text-dim)', marginTop: 6, display: 'block', fontSize: 12, lineHeight: 1.4 }}>
                Instant access without Google or email registration. Your collaboration Member ID will be assigned directly.
              </small>
            </div>

            {status.message && (
              <p className={`form-feedback ${status.error ? 'is-error' : 'is-success'}`} role="alert">
                {status.message}
              </p>
            )}

            <button type="submit" className="dark-btn wide-btn" disabled={busy}>
              {busy ? 'Opening…' : 'Enter RotSac Directly ⚡'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="auth-form-body">
            {mode === 'signup' && (
              <div className="form-group">
                <label className="field-label" htmlFor="auth-name">Your name</label>
                <input
                  id="auth-name"
                  className="form-input"
                  type="text"
                  placeholder="Alex Morgan"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="form-group">
              <label className="field-label" htmlFor="auth-email">Email address</label>
              <input
                id="auth-email"
                className="form-input"
                type="email"
                placeholder="you@domain.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
            </div>

            {mode !== 'forgot' && (
              <>
                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="field-label" htmlFor="auth-password">Password</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        className="text-link-small"
                        onClick={() => setMode('forgot')}
                      >
                        Forgot?
                      </button>
                    )}
                  </div>
                  <div className="password-wrap">
                    <input
                      id="auth-password"
                      className="form-input"
                      type={showPassword ? 'text' : 'password'}
                      placeholder={mode === 'login' ? 'Enter your password' : 'At least 6 characters'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      minLength={6}
                    />
                    <button
                      type="button"
                      className="password-toggle-btn"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {mode === 'signup' && (
                  <div className="form-group">
                    <label className="field-label" htmlFor="auth-confirm">Confirm password</label>
                    <input
                      id="auth-confirm"
                      className="form-input"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Re-enter your password"
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      required
                      minLength={6}
                    />
                  </div>
                )}
              </>
            )}

            {status.message && (
              <p className={`form-feedback ${status.error ? 'is-error' : 'is-success'}`} role="alert">
                {status.message}
              </p>
            )}

            <button type="submit" className="dark-btn wide-btn" disabled={busy}>
              {busy ? 'Processing…' : mode === 'login' ? 'Direct Log in ↗' : mode === 'forgot' ? 'Send reset email ↗' : 'Direct Sign up ↗'}
            </button>

            {mode !== 'forgot' && (
              <>
                <div className="auth-divider">
                  <span>OR</span>
                </div>

                <button
                  type="button"
                  className="google-auth-button"
                  onClick={handleGoogle}
                  disabled={busy}
                >
                  <svg className="google-icon" viewBox="0 0 24 24" width="18" height="18">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>{mode === 'login' ? 'Log in with Google' : 'Sign up with Google'}</span>
                </button>

                {!isConfigured && <button
                  type="button"
                  className="soft-btn wide-btn"
                  style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 13 }}
                  onClick={handleDirectAccess}
                  disabled={busy}
                >
                  <span>⚡</span>
                  <span>Instant Direct Access (No Password or Google)</span>
                </button>}
              </>
            )}

            {mode === 'forgot' && (
              <button
                type="button"
                className="soft-btn wide-btn"
                style={{ marginTop: 10 }}
                onClick={() => setMode('login')}
              >
                ← Back to log in
              </button>
            )}
          </form>
        )}

        <div className="auth-footnote">
          {mode === 'login' ? (
            <p>New to RotSac? <button type="button" onClick={() => setMode('signup')}>Direct Sign up</button>{!isConfigured && <> · <button type="button" onClick={() => setMode('direct')}>Instant Access</button></>}</p>
          ) : mode === 'signup' ? (
            <p>Already have an account? <button type="button" onClick={() => setMode('login')}>Direct Log in</button>{!isConfigured && <> · <button type="button" onClick={() => setMode('direct')}>Instant Access</button></>}</p>
          ) : mode === 'direct' ? (
            <p>Prefer email and password? <button type="button" onClick={() => setMode('login')}>Direct Log in</button> or <button type="button" onClick={() => setMode('signup')}>Sign up</button></p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
