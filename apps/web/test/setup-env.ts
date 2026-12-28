import { generateTicketKeyPair } from '@exposeport/protocol';

const keys = generateTicketKeyPair();
Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://exposeport:exposeport@127.0.0.1:5446/exposeport',
  APP_ORIGIN: 'https://exposeport.test',
  TUNNEL_BASE_DOMAIN: 'exposeport.test',
  RELAY_CONNECT_URL: 'wss://connect.exposeport.test/v1/connect',
  // Nothing listens here: tests assert that an unreachable relay is reported, not hidden.
  RELAY_MGMT_URL: 'http://127.0.0.1:9',
  RELAY_MGMT_TOKEN: 't'.repeat(40),
  TICKET_PRIVATE_KEY: keys.privateKey,
  TEST_TICKET_PUBLIC_KEY: keys.publicKey,
  BETTER_AUTH_SECRET: 's'.repeat(40),
});
