# @exposeport/cli

Expose a local HTTP service on a public HTTPS URL. Free developer tunnels for webhook testing and AI agents,
by [Fasthotspot](https://fasthotspot.net).

```bash
npm install -g @exposeport/cli
exposeport login
exposeport http 3000 --name my-app     # -> https://my-app.exposeport.com
```

WebSocket connections pass through too, so dev servers keep hot reload. Add `--inspect` to see each request
and response in a page on `http://127.0.0.1:4040` and replay them; captures stay in memory on your machine.
Run `exposeport help` for every command.

## SDK

Needs Node.js 22 or newer.

```ts
import { connect, Inspector } from '@exposeport/cli';

const tunnel = await connect({ port: 3000, name: 'my-app' });   // token from EXPOSEPORT_TOKEN
console.log(tunnel.url);
tunnel.on('request', (r) => console.log(r.method, r.path, r.status));
tunnel.on('close', (error) => error && console.error(error.code, error.message));
await tunnel.close();
```

Failures are `ExposePortError` with a stable `.code` (`unauthorized`, `name_taken`, `tunnel_limit`, ...).
Pass `inspector: new Inspector()` to `connect` to capture traffic; read it with `inspector.list()` and
`inspector.get(id)`, for example to assert on a webhook in a test.
