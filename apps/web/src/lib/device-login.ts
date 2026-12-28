import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lt } from 'drizzle-orm';
import { getDb } from '@/db';
import { cliDeviceCodes } from '@/db/schema';
import { env } from '@/env';
import { createApiToken, sha256Hex, TokenLimitError } from './tokens';

const CODE_TTL_SECONDS = 10 * 60;
const POLL_INTERVAL_SECONDS = 3;
/** No 0/O, 1/I/L: the code is read off a terminal and may be typed by hand. */
const USER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const normalizeUserCode = (input: string): string => input.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newUserCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
  return code;
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresIn: number;
}

/** Step 1 (CLI, unauthenticated): creates a pending login. */
export async function startDeviceLogin(label: string): Promise<DeviceStart> {
  const deviceCode = randomBytes(32).toString('base64url');
  const userCode = newUserCode();
  await getDb().insert(cliDeviceCodes).values({
    id: randomUUID(),
    deviceCodeHash: sha256Hex(deviceCode),
    userCodeHash: sha256Hex(userCode),
    label: label.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80) || 'CLI',
    expiresAt: new Date(Date.now() + CODE_TTL_SECONDS * 1000),
  });
  const pretty = `${userCode.slice(0, 4)}-${userCode.slice(4)}`;
  return {
    deviceCode,
    userCode: pretty,
    verificationUrl: `${env.appOrigin}/cli?code=${pretty}`,
    interval: POLL_INTERVAL_SECONDS,
    expiresIn: CODE_TTL_SECONDS,
  };
}

/** Looks up a pending, unapproved code for the approval page. */
export async function findPendingDeviceLogin(userCode: string): Promise<{ label: string } | null> {
  const [row] = await getDb()
    .select({ label: cliDeviceCodes.label })
    .from(cliDeviceCodes)
    .where(and(
      eq(cliDeviceCodes.userCodeHash, sha256Hex(normalizeUserCode(userCode))),
      isNull(cliDeviceCodes.userId),
      gt(cliDeviceCodes.expiresAt, new Date()),
    ));
  return row ?? null;
}

/** Step 2 (browser, signed in): binds the pending login to the approving user. Single use. */
export async function approveDeviceLogin(userId: string, userCode: string): Promise<boolean> {
  const rows = await getDb()
    .update(cliDeviceCodes)
    .set({ userId, approvedAt: new Date() })
    .where(and(
      eq(cliDeviceCodes.userCodeHash, sha256Hex(normalizeUserCode(userCode))),
      isNull(cliDeviceCodes.userId),
      gt(cliDeviceCodes.expiresAt, new Date()),
    ))
    .returning({ id: cliDeviceCodes.id });
  return rows.length === 1;
}

export type DevicePoll =
  | { status: 'pending' }
  | { status: 'approved'; token: string }
  | { status: 'expired' }
  | { status: 'token_limit'; message: string };

/** Step 3 (CLI): exchanges an approved device code for an API token, exactly once. */
export async function claimDeviceLogin(deviceCode: string): Promise<DevicePoll> {
  const db = getDb();
  const hash = sha256Hex(deviceCode);
  // Atomic claim: only one poller can flip claimedAt, so a code can never mint two tokens.
  const [claimed] = await db
    .update(cliDeviceCodes)
    .set({ claimedAt: new Date() })
    .where(and(
      eq(cliDeviceCodes.deviceCodeHash, hash),
      isNotNull(cliDeviceCodes.userId),
      isNull(cliDeviceCodes.claimedAt),
      gt(cliDeviceCodes.expiresAt, new Date()),
    ))
    .returning({ userId: cliDeviceCodes.userId, label: cliDeviceCodes.label });
  if (claimed?.userId) {
    try {
      const { token } = await createApiToken(claimed.userId, `CLI on ${claimed.label}`);
      return { status: 'approved', token };
    } catch (error) {
      if (!(error instanceof TokenLimitError)) throw error;
      // No token was minted: hand the code back so it is not burned, and say why.
      await db.update(cliDeviceCodes).set({ claimedAt: null }).where(eq(cliDeviceCodes.deviceCodeHash, hash));
      return { status: 'token_limit', message: error.message };
    }
  }
  const [row] = await db
    .select({ claimedAt: cliDeviceCodes.claimedAt, expiresAt: cliDeviceCodes.expiresAt })
    .from(cliDeviceCodes)
    .where(eq(cliDeviceCodes.deviceCodeHash, hash));
  if (!row || row.claimedAt || row.expiresAt.getTime() <= Date.now()) return { status: 'expired' };
  return { status: 'pending' };
}

export const purgeExpiredDeviceLogins = (): Promise<unknown> =>
  getDb().delete(cliDeviceCodes).where(lt(cliDeviceCodes.expiresAt, new Date(Date.now() - 60 * 60 * 1000)));
