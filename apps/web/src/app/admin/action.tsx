'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button-variants';
import { inputClass } from '@/components/site';

type Payload = Record<string, string | number | null>;

async function runAction(payload: Payload): Promise<{ ok: boolean; message: string }> {
  try {
    const response = await fetch('/api/admin/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => ({}))) as { message?: unknown };
    const message = typeof body.message === 'string' ? body.message : response.ok ? 'Done.' : `Request failed (${response.status}).`;
    return { ok: response.ok, message };
  } catch {
    return { ok: false, message: 'Network error. Nothing was changed.' };
  }
}

function Result({ result }: { result: { ok: boolean; message: string } | null }) {
  if (!result) return null;
  return (
    <span role={result.ok ? 'status' : 'alert'} className={`max-w-sm text-xs ${result.ok ? 'text-muted-foreground' : 'text-destructive'}`}>
      {result.message}
    </span>
  );
}

/**
 * One administrative action as a button. `confirm` asks first; `promptFor` also collects a value
 * (for example the reason for a suspension) and sends it under that key.
 */
export function AdminActionButton(props: {
  label: string;
  payload: Payload;
  confirm?: string;
  promptFor?: { key: string; question: string };
  danger?: boolean;
  redirectTo?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy}
        className={buttonVariants({ variant: props.danger ? 'destructive' : 'outline', size: 'sm' })}
        onClick={async () => {
          const payload = { ...props.payload };
          if (props.promptFor) {
            const answer = window.prompt(props.promptFor.question);
            if (answer === null) return;
            payload[props.promptFor.key] = answer;
          } else if (props.confirm && !window.confirm(props.confirm)) {
            return;
          }
          setBusy(true);
          const outcome = await runAction(payload);
          setBusy(false);
          setResult(outcome);
          if (outcome.ok && props.redirectTo) router.push(props.redirectTo);
          router.refresh();
        }}
      >
        {busy ? 'Working...' : props.label}
      </button>
      <Result result={result} />
    </span>
  );
}

/** One administrative action with typed inputs (reserve a name, block a name, set a limit). */
export function AdminActionForm(props: {
  action: string;
  fixed?: Payload;
  fields: { key: string; placeholder: string; required?: boolean; type?: 'text' | 'number'; defaultValue?: string; width?: string }[];
  submit: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload: Payload = { action: props.action, ...props.fixed };
    for (const field of props.fields) payload[field.key] = String(data.get(field.key) ?? '');
    setBusy(true);
    const outcome = await runAction(payload);
    setBusy(false);
    setResult(outcome);
    if (outcome.ok) form.reset();
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      {props.fields.map((field) => (
        <input
          key={field.key}
          name={field.key}
          type={field.type ?? 'text'}
          placeholder={field.placeholder}
          aria-label={field.placeholder}
          required={field.required}
          defaultValue={field.defaultValue}
          className={`${inputClass} ${field.width ?? 'max-w-xs'}`}
        />
      ))}
      <button type="submit" disabled={busy} className={buttonVariants({ variant: 'outline' })}>
        {busy ? 'Working...' : props.submit}
      </button>
      <Result result={result} />
      {props.children}
    </form>
  );
}
