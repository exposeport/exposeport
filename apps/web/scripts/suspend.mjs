// Suspends (or reinstates) an account and closes its live tunnels.
//   node scripts/suspend.mjs <email> "<reason>"
//   node scripts/suspend.mjs <email> --lift
import postgres from 'postgres';

const [email, second] = process.argv.slice(2);
if (!email || !second) {
  console.error('usage: suspend.mjs <email> "<reason>" | suspend.mjs <email> --lift');
  process.exit(1);
}
for (const key of ['DATABASE_URL', 'RELAY_MGMT_URL', 'RELAY_MGMT_TOKEN']) {
  if (!process.env[key]) {
    console.error(`${key} is not set`);
    process.exit(1);
  }
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
try {
  const [account] = await sql`select id from "user" where lower(email) = lower(${email})`;
  if (!account) {
    console.error(`no account with email ${email}`);
    process.exitCode = 1;
  } else if (second === '--lift') {
    // Keep the row: it may also hold a per-account tunnel limit set by an administrator.
    await sql`update account_flags set banned_at = null, reason = null where user_id = ${account.id}`;
    console.log(`suspension lifted for ${email}`);
  } else {
    await sql`
      insert into account_flags (user_id, banned_at, reason) values (${account.id}, now(), ${second})
      on conflict (user_id) do update set banned_at = now(), reason = excluded.reason`;
    console.log(`${email} suspended: no new tickets will be issued`);
    try {
      const response = await fetch(`${process.env.RELAY_MGMT_URL.replace(/\/$/, '')}/internal/kill`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.RELAY_MGMT_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: account.id, reason: 'suspended' }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      console.log(`closed ${(await response.json()).killed} live tunnel(s)`);
    } catch (error) {
      // Say so plainly: the suspension holds, but running tunnels were not closed right now.
      console.error(`WARNING: could not reach the relay (${error.message}). Live tunnels stay up until their ticket refresh is refused (up to 30 minutes).`);
      process.exitCode = 2;
    }
  }
} finally {
  await sql.end();
}
