// Prints a fresh set of secrets for .env. Nothing is written to disk.
import { randomBytes } from 'node:crypto';
import { generateTicketKeyPair } from '@exposeport/protocol';

const keys = generateTicketKeyPair();
console.log(`# web only: signs tunnel tickets. Never give this to the relay.
TICKET_PRIVATE_KEY="${keys.privateKey}"
# relay only: verifies tickets.
TICKET_PUBLIC_KEY="${keys.publicKey}"
# web and relay: authenticates the relay's private management API.
RELAY_MGMT_TOKEN="${randomBytes(32).toString('base64url')}"
# web only.
BETTER_AUTH_SECRET="${randomBytes(32).toString('base64url')}"`);
