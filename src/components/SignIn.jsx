import { useEffect, useRef, useState } from 'react';
import * as db from '../lib/db.js';
import { Field } from './ui.jsx';

/** One step: sign in, or on an invited email's first visit the typed password becomes the password. */
export default function SignIn({ onDone }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const googleBox = useRef(null);
  const googleId = db.account.info().googleClientId;

  // Google's own sign-in button (Google Identity Services).
  useEffect(() => {
    if (!googleId || !googleBox.current) return undefined;
    let gone = false;
    const draw = () => {
      if (gone || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: googleId,
        callback: async ({ credential }) => {
          setError(''); setBusy(true);
          try { await db.account.googleLogin(credential); onDone(); } catch (err) { setError(err?.message || 'Google sign-in failed.'); } finally { setBusy(false); }
        },
      });
      window.google.accounts.id.renderButton(googleBox.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', width: 320 });
    };
    if (window.google?.accounts?.id) draw();
    else {
      let tag = document.getElementById('gsi-client');
      if (!tag) {
        tag = document.createElement('script');
        tag.id = 'gsi-client';
        tag.src = 'https://accounts.google.com/gsi/client';
        tag.async = true;
        document.head.appendChild(tag);
      }
      tag.addEventListener('load', draw);
      tag.addEventListener('error', () => setError('Could not load Google sign-in. Check your connection or use email and password.'));
    }
    return () => { gone = true; };
  }, [googleId, onDone]);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await db.account.enter(email, password);
      onDone();
    } catch (err) {
      setError(err?.message || 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin-wrap">
      <form className="card signin" onSubmit={submit}>
        <div className="brand">Outreach</div>
        <h1>Sign in</h1>
        <p className="muted">Enter your work email and password. Your contacts and history are saved in your account, on any computer.</p>
        {googleId && (
          <>
            <div className="google-box" ref={googleBox} />
            <div className="or-line"><span>or with email</span></div>
          </>
        )}
        <Field label="Work email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
        <Field label="Password" hint="First time? The password you type now becomes your password (8 characters or more).">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        {error && <p className="notice bad" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Please wait…' : 'Continue'}</button>
      </form>
    </div>
  );
}
