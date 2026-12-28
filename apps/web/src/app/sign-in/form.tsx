'use client';

import { useState, type FormEvent } from 'react';
import { buttonClass, ghostButtonClass, inputClass } from '@/components/site';
import { authClient } from '@/lib/auth-client';

type Mode = 'link' | 'password' | 'signup';
type Notice = { kind: 'ok' | 'error'; text: string } | null;

const PROVIDER_LABEL = { github: 'Continue with GitHub', google: 'Continue with Google' } as const;

export function SignInForm({ next, providers, emailEnabled }: { next: string; providers: ('github' | 'google')[]; emailEnabled: boolean }) {
  const [mode, setMode] = useState<Mode>('link');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function social(provider: 'github' | 'google') {
    setBusy(true);
    setNotice(null);
    const { error } = await authClient.signIn.social({ provider, callbackURL: next });
    if (error) {
      setNotice({ kind: 'error', text: error.message ?? 'Could not start sign-in. Try again.' });
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      if (mode === 'link') {
        const { error } = await authClient.signIn.magicLink({ email, callbackURL: next });
        if (error) throw new Error(error.message ?? 'Could not send the link.');
        setNotice({ kind: 'ok', text: `Check ${email} for a sign-in link. It expires in five minutes.` });
      } else if (mode === 'signup') {
        const { error } = await authClient.signUp.email({ email, password, name: name || email.split('@')[0]!, callbackURL: next });
        if (error) throw new Error(error.message ?? 'Could not create the account.');
        setNotice({ kind: 'ok', text: `Check ${email} and confirm your address to finish signing up.` });
      } else {
        const { error } = await authClient.signIn.email({ email, password, callbackURL: next });
        if (error) {
          throw new Error(
            error.status === 403
              ? 'Confirm your email address first. We sent you a new confirmation link.'
              : (error.message ?? 'Wrong email or password.'),
          );
        }
        // One full navigation, so the server renders the destination with the new session cookie.
        window.location.assign(next);
      }
    } catch (error) {
      setNotice({ kind: 'error', text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const tab = (value: Mode, label: string) => (
    <button
      type="button"
      onClick={() => { setMode(value); setNotice(null); }}
      aria-pressed={mode === value}
      className={`flex-1 rounded-md px-2 py-1.5 text-sm ${mode === value ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
    >
      {label}
    </button>
  );

  if (!emailEnabled && providers.length === 0) {
    return (
      <p role="alert" className="mt-6 rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
        Sign-in is not configured on this server yet. Please try again later.
      </p>
    );
  }

  return (
    <div className="mt-6 space-y-5">
      {providers.length > 0 && (
        <>
          <div className="space-y-2">
            {providers.map((provider) => (
              <button key={provider} type="button" disabled={busy} onClick={() => social(provider)} className={`${ghostButtonClass} w-full py-2`}>
                {PROVIDER_LABEL[provider]}
              </button>
            ))}
          </div>
          {emailEnabled && <p className="text-center text-xs uppercase tracking-widest text-muted-foreground">or with email</p>}
        </>
      )}

      {emailEnabled && (<>

      <div className="flex gap-1 rounded-lg border border-border bg-muted/40 p-1">
        {tab('link', 'Email link')}
        {tab('password', 'Password')}
        {tab('signup', 'Sign up')}
      </div>

      <form onSubmit={submit} className="space-y-3">
        {mode === 'signup' && (
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">Name</span>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Email</span>
          <input className={inputClass} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        {mode !== 'link' && (
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">Password{mode === 'signup' ? ' (10 characters or more)' : ''}</span>
            <input
              className={inputClass}
              type="password"
              required
              minLength={mode === 'signup' ? 10 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            />
          </label>
        )}
        <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
          {busy ? 'Working...' : mode === 'link' ? 'Email me a sign-in link' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
      </form>
      </>)}

      {notice && (
        <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${notice.kind === 'ok' ? 'border-green-600/40 text-green-600 dark:text-green-400' : 'border-destructive/40 text-destructive'}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
