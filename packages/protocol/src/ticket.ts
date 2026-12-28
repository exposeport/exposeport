import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';

/**
 * A ticket is a short-lived, Ed25519-signed permission to hold one tunnel open on the relay.
 * Wire format: `base64url(JSON payload) + "." + base64url(signature over the first part's ASCII bytes)`.
 * Only the control plane holds the private key; the relay holds the public key and cannot mint tickets.
 */import { MAX_CUSTOM_HOSTS_PER_TUNNEL } from './names.js';

export interface TicketPayload {
  /** Ticket format version. */
  v: 1;
  /** Account (user) id. */
  sub: string;
  /** Tunnel id (stable for a reserved name). */
  tid: string;
  /** Tunnel name: the single DNS label in front of the tunnel base domain. */
  name: string;
  /** Id of the API token that requested the ticket (for revocation kills). */
  tok: string;
  /** Maximum concurrent tunnels for this account. */
  max: number;
  /**
   * Verified custom domains that also route to this tunnel (optional, lower-case, at most
   * MAX_CUSTOM_HOSTS_PER_TUNNEL). The relay serves exactly this set and replaces it on each refresh.
   */
  hosts?: string[];
  /** Issued-at and expiry, seconds since the Unix epoch. */
  iat: number;
  exp: number;
}

export const TICKET_TTL_SECONDS = 60;
/** Clock skew the relay tolerates when checking `iat`/`exp`. */
const SKEW_SECONDS = 10;

export class TicketError extends Error {
  constructor(
    public readonly code: 'ticket_invalid' | 'ticket_expired',
    message: string,
  ) {
    super(message);
    this.name = 'TicketError';
  }
}

const b64u = (data: Uint8Array | string): string => Buffer.from(data).toString('base64url');

export function signTicket(payload: TicketPayload, privateKey: KeyObject): string {
  const body = b64u(JSON.stringify(payload));
  return `${body}.${b64u(sign(null, Buffer.from(body, 'ascii'), privateKey))}`;
}

export function verifyTicket(ticket: string, publicKey: KeyObject, nowMs: number = Date.now()): TicketPayload {
  if (typeof ticket !== 'string' || ticket.length > 4096) throw new TicketError('ticket_invalid', 'malformed ticket');
  const parts = ticket.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || !/^[A-Za-z0-9_-]+$/.test(parts[0] + parts[1])) {
    throw new TicketError('ticket_invalid', 'malformed ticket');
  }
  const [body, signature] = parts as [string, string];
  let ok = false;
  try {
    ok = verify(null, Buffer.from(body, 'ascii'), publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    ok = false;
  }
  if (!ok) throw new TicketError('ticket_invalid', 'ticket signature is not valid');

  let payload: TicketPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TicketPayload;
  } catch {
    throw new TicketError('ticket_invalid', 'ticket payload is not JSON');
  }
  if (
    payload?.v !== 1 ||
    typeof payload.sub !== 'string' || !payload.sub ||
    typeof payload.tid !== 'string' || !payload.tid ||
    typeof payload.name !== 'string' || !payload.name ||
    typeof payload.tok !== 'string' ||
    !Number.isInteger(payload.max) || payload.max < 1 ||
    !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) ||
    (payload.hosts !== undefined && (
      !Array.isArray(payload.hosts) || payload.hosts.length > MAX_CUSTOM_HOSTS_PER_TUNNEL ||
      payload.hosts.some((h) => typeof h !== 'string' || !h || h.length > 253 || h !== h.toLowerCase())
    ))
  ) {
    throw new TicketError('ticket_invalid', 'ticket payload is incomplete');
  }
  const now = Math.floor(nowMs / 1000);
  if (payload.iat > now + SKEW_SECONDS) throw new TicketError('ticket_invalid', 'ticket is not valid yet');
  if (payload.exp < now - SKEW_SECONDS) throw new TicketError('ticket_expired', 'ticket has expired');
  return payload;
}

/** Keys travel as base64-encoded DER (PKCS#8 private, SPKI public) so they fit in one env var. */
export function generateTicketKeyPair(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync('ed25519');
  return {
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

export const loadTicketPrivateKey = (base64Der: string): KeyObject =>
  createPrivateKey({ key: Buffer.from(base64Der, 'base64'), format: 'der', type: 'pkcs8' });

export const loadTicketPublicKey = (base64Der: string): KeyObject =>
  createPublicKey({ key: Buffer.from(base64Der, 'base64'), format: 'der', type: 'spki' });
