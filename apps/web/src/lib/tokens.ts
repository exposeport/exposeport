import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { apiTokens } from '@/db/schema';
import { env } from '@/env';
import { killRelaySessions } from './relay-client';

export const TOKEN_PREFIX = 'xp_';
/** `xp_` followed by 32 random bytes in base64url (43 characters). */
const TOKEN_RE = /^xp_[A-Za-z0-9_-]{43}$/;
const BEARER_RE = /^Bearer\s+(\S+)$/i;
const LAST_USED_REFRESH_MS = 10 * 60 * 1000;

export const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

export class TokenLimitError extends Error {}

export interface TokenIdentity {
  userId: string;
  tokenId: string;
}

/** Creates a token and returns the plaintext once. Only its hash is stored. */
export async function createApiToken(userId: string, label: string): Promise<{ id: string; token: string }> {
  const db = getDb();
  const [active] = await db
    .select({ n: count() })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  if ((active?.n ?? 0) >= env.maxApiTokens) {
    throw new TokenLimitError(`You can have at most ${env.maxApiTokens} active tokens. Revoke one first.`);
  }
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const id = randomUUID();
  await db.insert(apiTokens).values({
    id,
    userId,
    tokenHash: sha256Hex(token),
    label: label.trim().slice(0, 80) || 'API token',
    hint: token.slice(-4),
  });
  return { id, token };
}

/** Resolves a bearer token from a request to its owner, or null. */
export async function authenticateToken(request: Request): Promise<TokenIdentity | null> {
  const raw = BEARER_RE.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!raw || !TOKEN_RE.test(raw)) return null;
  const db = getDb();
  const [row] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId, lastUsedAt: apiTokens.lastUsedAt })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, sha256Hex(raw)), isNull(apiTokens.revokedAt)))
    .limit(1);
  if (!row) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
    await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
  }
  return { userId: row.userId, tokenId: row.id };
}

export function listApiTokens(userId: string) {
  return getDb()
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      hint: apiTokens.hint,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .orderBy(desc(apiTokens.createdAt));
}

/**
 * Revokes one of the caller's tokens and closes the tunnels it opened.
 * `sessionsClosed` is null when the relay could not be reached: those tunnels then end when their next
 * ticket refresh is refused, not immediately. Callers must surface that.
 */
export async function revokeApiToken(userId: string, tokenId: string): Promise<{ revoked: boolean; sessionsClosed: number | null }> {
  const rows = await getDb()
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (rows.length === 0) return { revoked: false, sessionsClosed: 0 };
  return { revoked: true, sessionsClosed: await killRelaySessions({ tokenId }, 'revoked') };
}
