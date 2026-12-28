import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { usageDaily } from '@/db/schema';

export interface UsageSummary {
  requests: number;
  bytesIn: number;
  bytesOut: number;
}

/** Totals for the last `days` days. Reporting only: nothing is capped by these numbers. */
export async function getUsageSummary(userId: string, days = 30): Promise<UsageSummary> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [row] = await getDb()
    .select({
      // postgres.js returns bigint aggregates as strings.
      requests: sql<number>`coalesce(sum(${usageDaily.requests}), 0)`.mapWith(Number),
      bytesIn: sql<number>`coalesce(sum(${usageDaily.bytesIn}), 0)`.mapWith(Number),
      bytesOut: sql<number>`coalesce(sum(${usageDaily.bytesOut}), 0)`.mapWith(Number),
    })
    .from(usageDaily)
    .where(and(eq(usageDaily.userId, userId), gte(usageDaily.day, since)));
  return row ?? { requests: 0, bytesIn: 0, bytesOut: 0 };
}
