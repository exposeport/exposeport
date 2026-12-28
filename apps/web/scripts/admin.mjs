// Manages platform administrators from the command line. This is how the first administrator is
// created; after that, administrators can grant and revoke each other in /admin.
//
//   node scripts/admin.mjs grant <email>
//   node scripts/admin.mjs revoke <email>
//   node scripts/admin.mjs list
import postgres from 'postgres';

const [command, emailArg] = process.argv.slice(2);
if (!['grant', 'revoke', 'list'].includes(command) || (command !== 'list' && !emailArg)) {
  console.error('usage: admin.mjs grant <email> | revoke <email> | list');
  process.exit(64);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(78);
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
let code = 0;
try {
  if (command === 'list') {
    const rows = await sql`select u.email, a.created_at from admins a join "user" u on u.id = a.user_id order by a.created_at`;
    console.log(rows.length ? rows.map((r) => `${r.email}  (since ${r.created_at.toISOString().slice(0, 10)})`).join('\n') : 'no administrators yet');
  } else {
    const email = emailArg.trim().toLowerCase();
    const [account] = await sql`select id, email_verified from "user" where lower(email) = ${email}`;
    if (!account) {
      console.error(`no account with email ${email}. The person must sign up first.`);
      code = 1;
    } else if (command === 'grant') {
      if (!account.email_verified) {
        console.error(`${email} has not confirmed their email address yet`);
        code = 1;
      } else {
        await sql`insert into admins (user_id, granted_by) values (${account.id}, 'cli') on conflict do nothing`;
        await sql`insert into admin_audit_log (id, actor_id, actor_email, action, target_type, target_id, detail)
                  values (${crypto.randomUUID()}, 'cli', 'cli', 'admin.grant', 'user', ${account.id}, ${email})`;
        console.log(`${email} is now an administrator`);
      }
    } else {
      const removed = await sql`delete from admins where user_id = ${account.id} returning user_id`;
      if (removed.length) {
        await sql`insert into admin_audit_log (id, actor_id, actor_email, action, target_type, target_id, detail)
                  values (${crypto.randomUUID()}, 'cli', 'cli', 'admin.revoke', 'user', ${account.id}, ${email})`;
      }
      console.log(removed.length ? `${email} is no longer an administrator` : `${email} was not an administrator`);
    }
  }
} finally {
  await sql.end();
}
process.exit(code);
