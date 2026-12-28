import {
  AdminError, adminDisconnectTunnel, adminReleaseTunnel, adminReserveName, adminRevokeToken, blockName, deleteUser,
  grantAdmin, liftSuspension, removeDomainAsAdmin, revokeAdmin, setMaxTunnels, signOutUser, suspendUser, unblockName,
  verifyDomainAsAdmin, type ActionResult,
} from '@/lib/admin/actions';
import { requireAdmin, type AdminActor } from '@/lib/admin/guard';
import { fail, ok, readJsonBody } from '@/lib/http';
import { TunnelError } from '@/lib/tunnels';

export const dynamic = 'force-dynamic';

type Body = Record<string, unknown>;
const text = (body: Body, key: string): string => {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) throw new AdminError('bad_request', 400, `"${key}" is required.`);
  return value.trim();
};

/** Every administrative write goes through here, so there is one guard and one audit trail. */
const ACTIONS: Record<string, (actor: AdminActor, body: Body) => Promise<ActionResult>> = {
  'user.suspend': (a, b) => suspendUser(a, text(b, 'userId'), text(b, 'reason')),
  'user.unsuspend': (a, b) => liftSuspension(a, text(b, 'userId')),
  'user.delete': (a, b) => deleteUser(a, text(b, 'userId')),
  'user.sign_out': (a, b) => signOutUser(a, text(b, 'userId')),
  'user.set_max_tunnels': (a, b) =>
    setMaxTunnels(a, text(b, 'userId'), b.value === null || b.value === '' || b.value === undefined ? null : Number(b.value)),
  'admin.grant': (a, b) => grantAdmin(a, text(b, 'userId')),
  'admin.revoke': (a, b) => revokeAdmin(a, text(b, 'userId')),
  'tunnel.reserve': (a, b) => adminReserveName(a, text(b, 'userId'), text(b, 'name')),
  'tunnel.release': (a, b) => adminReleaseTunnel(a, text(b, 'tunnelId')),
  'tunnel.disconnect': (a, b) => adminDisconnectTunnel(a, text(b, 'tunnelId')),
  'token.revoke': (a, b) => adminRevokeToken(a, text(b, 'tokenId')),
  'name.block': (a, b) => blockName(a, text(b, 'name'), typeof b.reason === 'string' ? b.reason : ''),
  'name.unblock': (a, b) => unblockName(a, text(b, 'name')),
  'domain.verify': (a, b) => verifyDomainAsAdmin(a, text(b, 'domainId')),
  'domain.remove': (a, b) => removeDomainAsAdmin(a, text(b, 'domainId')),
};

export async function POST(request: Request) {
  const actor = await requireAdmin(request);
  if (actor instanceof Response) return actor;
  const body = await readJsonBody(request);
  const run = body && typeof body.action === 'string' ? ACTIONS[body.action] : undefined;
  if (!body || !run) return fail('bad_request', 'Unknown action.', 400);
  try {
    return ok(await run(actor, body));
  } catch (error) {
    if (error instanceof AdminError || error instanceof TunnelError) return fail(error.code, error.message, error.status);
    throw error;
  }
}
