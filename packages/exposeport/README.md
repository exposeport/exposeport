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
Use `--host-header rewrite` to set the `Host` header sent to your local service to `<host>:<port>`, or pass an
explicit value such as `--host-header app.local:8080` for local virtual hosts that validate `Host`.
Run `exposeport help` for every command.

## SDK

Needs Node.js 22 or newer.

```ts
import { connect, Inspector } from '@exposeport/cli';

const tunnel = await connect({ port: 3000, name: 'my-app', hostHeader: 'rewrite' });   // token from EXPOSEPORT_TOKEN
console.log(tunnel.url);
tunnel.on('request', (r) => console.log(r.method, r.path, r.status));
tunnel.on('close', (error) => error && console.error(error.code, error.message));
await tunnel.close();
```

`connect()` options:
- `port` (required): local port to forward to.
- `host`: local host, default `127.0.0.1`.
- `hostHeader`: rewrite the HTTP `Host` header sent to the local service — `"rewrite"` uses `<host>:<port>`, or pass an explicit value such as `app.local:8080`; `X-Forwarded-Host` is preserved.
- `name`: reserved tunnel name; omit for a temporary random name.
- `token`: API token; falls back to `EXPOSEPORT_TOKEN` or the token saved by `exposeport login`.
- `apiUrl`: control-plane URL; falls back to `EXPOSEPORT_API_URL`, then `https://exposeport.com`.
- `inspector`: capture traffic in memory; pass `inspector: new Inspector()` and read it with `inspector.list()` / `inspector.get(id)`, for example to assert on a webhook in a test.
- `reconnect`: reconnect automatically after a dropped connection, default `true`.

Failures are `ExposePortError` with a stable `.code` (`unauthorized`, `name_taken`, `tunnel_limit`, ...).
