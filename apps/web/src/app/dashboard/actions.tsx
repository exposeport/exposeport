'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { buttonClass, ghostButtonClass, inputClass } from '@/components/site';
import { authClient } from '@/lib/auth-client';

async function call(path: string, init: RequestInit): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  try {
    const response = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: response.ok, body };
  } catch {
    return { ok: false, body: { message: 'Network error. Check your connection and try again.' } };
  }
}

/** The relay could not be told to close tunnels: say so instead of implying they are closed. */
const RELAY_LAG_NOTE = ' The relay could not be reached, so a running tunnel may stay up for up to 30 minutes.';

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className={ghostButtonClass}
      onClick={async () => {
        await authClient.signOut();
        router.push('/');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

export function CreateTokenForm() {
  const router = useRouter();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, body } = await call('/api/v1/tokens', { method: 'POST', body: JSON.stringify({ label }) });
    setBusy(false);
    if (!ok || typeof body.token !== 'string') {
      setError(typeof body.message === 'string' ? body.message : 'Could not create the token.');
      return;
    }
    setToken(body.token);
    setCopied(false);
    setLabel('');
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <input
          className={`${inputClass} max-w-xs`}
          placeholder="Label, e.g. CI or my-agent"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
          required
          aria-label="Token label"
        />
        <button type="submit" disabled={busy} className={buttonClass}>
          {busy ? 'Creating...' : 'Create token'}
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {token && (
        <div className="rounded-lg border border-green-600/40 p-3">
          <p className="text-sm font-medium">Copy this token now. It will not be shown again.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-muted/40 px-2 py-1 font-mono text-xs">{token}</code>
            <button
              type="button"
              className={ghostButtonClass}
              onClick={async () => {
                await navigator.clipboard.writeText(token);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button type="button" className={ghostButtonClass} onClick={() => setToken(null)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ConfirmButton(props: { label: string; confirm: string; run: () => Promise<string | null> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-3">
      {message && <span role="status" className="max-w-xs text-xs text-amber-600 dark:text-amber-500">{message}</span>}
      <button
        type="button"
        disabled={busy}
        className={ghostButtonClass}
        onClick={async () => {
          if (!window.confirm(props.confirm)) return;
          setBusy(true);
          setMessage(await props.run());
          setBusy(false);
          router.refresh();
        }}
      >
        {busy ? 'Working...' : props.label}
      </button>
    </span>
  );
}

export function RevokeTokenButton({ id, label }: { id: string; label: string }) {
  return (
    <ConfirmButton
      label="Revoke"
      confirm={`Revoke "${label}"? Anything using it stops working, and tunnels it opened are closed.`}
      run={async () => {
        const { ok, body } = await call(`/api/v1/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!ok) return typeof body.message === 'string' ? body.message : 'Could not revoke the token.';
        return body.sessionsClosed === null ? `Token revoked.${RELAY_LAG_NOTE}` : null;
      }}
    />
  );
}

export function ReleaseTunnelButton({ name, online }: { name: string; online: boolean }) {
  return (
    <ConfirmButton
      label="Release"
      confirm={`Release "${name}"?${online ? ' It is online and will be disconnected.' : ''} Someone else can then claim this name.`}
      run={async () => {
        const { ok, body } = await call(`/api/v1/tunnels/${encodeURIComponent(name)}`, { method: 'DELETE' });
        if (!ok) return typeof body.message === 'string' ? body.message : 'Could not release the name.';
        return body.sessionsClosed === null ? `Name released.${RELAY_LAG_NOTE}` : null;
      }}
    />
  );
}

/** Reserves a name without starting a tunnel. */
export function ReserveNameForm({ baseDomain }: { baseDomain: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, body } = await call('/api/v1/tunnels', { method: 'POST', body: JSON.stringify({ name }) });
    setBusy(false);
    if (!ok) {
      setError(typeof body.message === 'string' ? body.message : 'Could not reserve the name.');
      return;
    }
    setName('');
    router.refresh();
  }

  return (
    <div className="space-y-2">
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <div className="flex max-w-sm flex-1 items-center gap-1.5">
          <input
            className={inputClass}
            placeholder="my-app"
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            maxLength={40}
            required
            aria-label="Name to reserve"
          />
          <span className="shrink-0 font-mono text-xs text-muted-foreground">.{baseDomain}</span>
        </div>
        <button type="submit" disabled={busy} className={ghostButtonClass}>
          {busy ? 'Reserving...' : 'Reserve name'}
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function AddDomainForm({ tunnels }: { tunnels: string[] }) {
  const router = useRouter();
  const [hostname, setHostname] = useState('');
  const [tunnel, setTunnel] = useState(tunnels[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, body } = await call('/api/v1/domains', { method: 'POST', body: JSON.stringify({ hostname, tunnel }) });
    setBusy(false);
    if (!ok) {
      setError(typeof body.message === 'string' ? body.message : 'Could not add the domain.');
      return;
    }
    setHostname('');
    router.refresh();
  }

  if (tunnels.length === 0) {
    return <p className="text-sm text-muted-foreground">Reserve a tunnel name above first. A custom domain points at a reserved name.</p>;
  }
  return (
    <div className="space-y-2">
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <input
          className={`${inputClass} max-w-xs`}
          placeholder="dev.example.com"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          maxLength={253}
          required
          aria-label="Custom domain"
        />
        <span className="text-sm text-muted-foreground">to</span>
        <select className={`${inputClass} max-w-[12rem]`} value={tunnel} onChange={(e) => setTunnel(e.target.value)} aria-label="Tunnel name">
          {tunnels.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button type="submit" disabled={busy} className={ghostButtonClass}>
          {busy ? 'Adding...' : 'Add domain'}
        </button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function VerifyDomainButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-3">
      {error && <span role="alert" className="max-w-xs text-xs text-destructive">{error}</span>}
      <button
        type="button"
        disabled={busy}
        className={ghostButtonClass}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const { ok, body } = await call(`/api/v1/domains/${encodeURIComponent(id)}/verify`, { method: 'POST' });
          setBusy(false);
          // A failed check is shown from the saved result after the refresh; this covers request errors.
          if (!ok) setError(typeof body.message === 'string' ? body.message : 'Could not check the domain.');
          router.refresh();
        }}
      >
        {busy ? 'Checking DNS...' : 'Check DNS'}
      </button>
    </span>
  );
}

export function RemoveDomainButton({ id, hostname }: { id: string; hostname: string }) {
  return (
    <ConfirmButton
      label="Remove"
      confirm={`Remove ${hostname}? It stops reaching your tunnel.`}
      run={async () => {
        const { ok, body } = await call(`/api/v1/domains/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!ok) return typeof body.message === 'string' ? body.message : 'Could not remove the domain.';
        return body.relayUpdated === null ? 'Domain removed. The relay could not be reached, so it may keep serving it for up to 30 minutes.' : null;
      }}
    />
  );
}
