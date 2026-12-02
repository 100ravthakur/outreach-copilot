import { useEffect, useRef, useState } from 'react';
import * as db from '../lib/db.js';
import { Field } from './ui.jsx';

/** Sign in or create an account on the Outreach Copilot server. */
export default function SignIn({ onDone }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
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
      if (mode === 'login') await db.account.login(email, password);
      else await db.account.register(email, password, name);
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
        <h1>{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
        <p className="muted">{mode === 'login' ? 'Your contacts and history are saved in your account, on any computer.' : 'Use your work email. Only invited emails can sign up.'}</p>
        {googleId && (
          <>
            <div className="google-box" ref={googleBox} />
            <div className="or-line"><span>or with email</span></div>
          </>
        )}
        {mode === 'register' && (
          <Field label="Your name"><input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
        )}
        <Field label="Work email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
        <Field label="Password" hint={mode === 'register' ? 'At least 8 characters.' : ''}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 8 : undefined} />
        </Field>
        {error && <p className="notice bad" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="btn quiet" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}
