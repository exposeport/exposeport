import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { user } from './auth-schema';

export * from './auth-schema';

/** API tokens for the CLI, SDKs and the MCP server. Only the SHA-256 hash is stored. */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    label: varchar('label', { length: 80 }).notNull(),
    /** Last four characters, so a user can tell tokens apart in the dashboard. */
    hint: varchar('hint', { length: 4 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at'),
    revokedAt: timestamp('revoked_at'),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
);

/** Pending `exposeport login` approvals. Both codes are stored hashed and expire after ten minutes. */
export const cliDeviceCodes = pgTable('cli_device_codes', {
  id: text('id').primaryKey(),
  deviceCodeHash: varchar('device_code_hash', { length: 64 }).notNull().unique(),
  userCodeHash: varchar('user_code_hash', { length: 64 }).notNull().unique(),
  /** Machine name sent by the CLI, shown on the approval page and used as the token label. */
  label: varchar('label', { length: 80 }).notNull(),
  /** Set when a signed-in user approves. */
  userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
  approvedAt: timestamp('approved_at'),
  /** Set when the CLI collected its token; a code yields at most one token. */
  claimedAt: timestamp('claimed_at'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Tunnel names. The unique index on `name` is what decides ownership under concurrent claims.
 * A chosen name stays with its account after disconnect; `ephemeral` (auto-generated) names are
 * garbage-collected after 24 hours offline.
 */
export const tunnels = pgTable(
  'tunnels',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 40 }).notNull().unique(),
    ephemeral: boolean('ephemeral').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastOnlineAt: timestamp('last_online_at'),
  },
  (t) => [index('tunnels_user_idx').on(t.userId)],
);

/** Usage reporting only. Nothing is capped by these numbers. */
export const usageDaily = pgTable(
  'usage_daily',
  {
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    requests: bigint('requests', { mode: 'number' }).notNull().default(0),
    bytesIn: bigint('bytes_in', { mode: 'number' }).notNull().default(0),
    bytesOut: bigint('bytes_out', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** Abuse control: a suspended account cannot obtain tickets. */
export const accountFlags = pgTable('account_flags', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  bannedAt: timestamp('banned_at'),
  reason: text('reason'),
  /** Administrator override of the plan's concurrent-tunnel limit for this account. Null = plan default. */
  maxTunnels: integer('max_tunnels'),
});

/**
 * Platform administrators. A separate table keyed by user id, so nothing a user can submit through
 * sign-up or profile endpoints can grant it. The first admin is created with `scripts/admin.mjs`.
 */
export const admins = pgTable('admins', {
  userId: text('user_id').primaryKey().references(() => user.id, { onDelete: 'cascade' }),
  grantedBy: text('granted_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/** Every administrative action. Actor and target are plain text so the record outlives deleted accounts. */
export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    actorEmail: text('actor_email').notNull(),
    action: varchar('action', { length: 60 }).notNull(),
    targetType: varchar('target_type', { length: 30 }).notNull(),
    targetId: text('target_id').notNull(),
    /** Human-readable summary: names and reasons, never credentials. */
    detail: text('detail'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('admin_audit_created_idx').on(t.createdAt)],
);

/** Tunnel names nobody may claim (brand impersonation and similar), on top of the built-in reserved list. */
export const blockedNames = pgTable('blocked_names', {
  name: varchar('name', { length: 40 }).primaryKey(),
  reason: text('reason'),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Customer-owned hostnames routed to a reserved tunnel. A hostname becomes `active` only after its
 * owner proves control by DNS. Several accounts may hold the same hostname as `pending`, so nobody
 * can block a domain they do not control; only one row per hostname can be `active`.
 */
export const customDomains = pgTable(
  'custom_domains',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    tunnelId: text('tunnel_id').notNull().references(() => tunnels.id, { onDelete: 'cascade' }),
    hostname: varchar('hostname', { length: 253 }).notNull(),
    /** pending | active | failed */
    status: varchar('status', { length: 10 }).notNull().default('pending'),
    /** Value the owner publishes in a TXT record. Not a credential: it only proves DNS control. */
    verifyToken: varchar('verify_token', { length: 64 }).notNull(),
    lastCheckAt: timestamp('last_check_at'),
    lastError: text('last_error'),
    failedChecks: integer('failed_checks').notNull().default(0),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('custom_domains_user_host_idx').on(t.userId, t.hostname),
    uniqueIndex('custom_domains_active_host_idx').on(t.hostname).where(sql`${t.status} = 'active'`),
    index('custom_domains_tunnel_idx').on(t.tunnelId),
  ],
);

export type ApiToken = typeof apiTokens.$inferSelect;
export type TunnelRow = typeof tunnels.$inferSelect;
export type CustomDomainRow = typeof customDomains.$inferSelect;
