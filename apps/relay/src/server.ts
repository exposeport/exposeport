import { configFromEnv } from './config.js';
import { createRelay } from './relay.js';

// Refuses to start on missing or weak configuration (see config.ts) rather than running half-secured.
const config = configFromEnv();

const relay = createRelay(config, (event, fields) => {
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), event, ...fields })}\n`);
});

const publicPort = Number(process.env.RELAY_PUBLIC_PORT ?? 8080);
const mgmtPort = Number(process.env.RELAY_MGMT_PORT ?? 8081);
if (publicPort === mgmtPort) throw new Error('RELAY_PUBLIC_PORT and RELAY_MGMT_PORT must differ');

const ports = await relay.listen({ publicPort, mgmtPort, host: process.env.RELAY_BIND_HOST ?? '0.0.0.0' });
process.stdout.write(
  `${JSON.stringify({ t: new Date().toISOString(), event: 'listening', ...ports, baseDomain: config.tunnelBaseDomain })}\n`,
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void relay.close().then(() => process.exit(0));
  });
}
