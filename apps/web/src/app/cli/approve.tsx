'use client';

import { useState, type FormEvent } from 'react';
import { buttonClass, inputClass } from '@/components/site';

export function ApproveForm({ initialCode, machine, email }: { initialCode: string; machine: string | null; email: string }) {
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'idle' | 'approved' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch('/api/v1/cli/device/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userCode: code }),
      });
      const body = (await response.json().catch(() => ({}))) as { message?: string };
      if (response.ok) {
        setState('approved');
      } else {
        setState('error');
        setMessage(body.message ?? 'Could not approve this code.');
      }
    } catch {
      setState('error');
      setMessage('Network error. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (state === 'approved') {
    return (
      <p role="status" className="mt-6 rounded-lg border border-green-600/40 px-4 py-3 text-sm text-green-600 dark:text-green-400">
        Approved. Go back to your terminal: the CLI is now signed in as {email}. You can close this tab.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      <p className="text-sm text-muted-foreground">
        Check that this code matches the one shown in your terminal. Approving gives that terminal an API token
        for <strong className="text-foreground">{email}</strong>.
      </p>
      <label className="block text-sm">
        <span className="mb-1 block text-muted-foreground">Code from your terminal</span>
        <input
          className={`${inputClass} font-mono text-lg tracking-widest`}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABCD-EFGH"
          maxLength={9}
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>
      {machine && code === initialCode && (
        <p className="text-sm">
          Requested from a machine named <strong>{machine}</strong>.
        </p>
      )}
      <p className="rounded-lg border border-amber-600/40 px-3 py-2 text-sm text-amber-600 dark:text-amber-500">
        Only approve if you ran <code className="font-mono">exposeport login</code> yourself just now. If someone
        sent you this link, close this page.
      </p>
      <button type="submit" disabled={busy} className={buttonClass}>
        {busy ? 'Approving...' : 'Approve this terminal'}
      </button>
      {state === 'error' && <p role="alert" className="text-sm text-destructive">{message}</p>}
    </form>
  );
}
