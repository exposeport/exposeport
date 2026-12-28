# ExposePort wire contract, version 1

This is the boundary every ExposePort client implements, in any language. The TypeScript reference is
`packages/exposeport` (client) and `apps/relay` (relay); `packages/exposeport/test/tunnel.e2e.test.ts` is the
behavioural reference. A client needs only an HTTP client and a WebSocket client.

There are two services:

- **Control plane** (`https://exposeport.com`): authenticates the account and issues tickets.
- **Relay** (`wss://connect.exposeport.com`): carries traffic. It trusts tickets, not accounts.

## 1. Credentials

An API token is `xp_` followed by 43 base64url characters. Send it as `Authorization: Bearer <token>` to the
control plane only. Never send it to the relay. Read it from `EXPOSEPORT_TOKEN`, else from the CLI's config
file (`$XDG_CONFIG_HOME/exposeport/config.json`, `%APPDATA%\exposeport\config.json` on Windows; JSON with a
`token` field, mode 0600).

Every control-plane error is JSON `{ "error": "<code>", "message": "<text>" }` with a matching HTTP status.

## 2. Get a ticket

```
POST /api/v1/tunnels/connect
Authorization: Bearer xp_...
Content-Type: application/json

{ "name": "my-app" }        // omit "name" for a temporary random name
```

```
200 { "ticket": "...", "connectUrl": "wss://connect.exposeport.com/v1/connect",
      "publicUrl": "https://my-app.exposeport.com", "name": "my-app" }
```

| Status | `error` | Meaning | Retry? |
|---|---|---|---|
| 400 | `name_invalid`, `name_reserved`, `bad_request` | Name is not 3-40 chars of `a-z 0-9 -` (no leading, trailing or double hyphen), or is reserved | No |
| 401 | `unauthorized` | Token missing, malformed or revoked | No |
| 403 | `account_suspended` | Account suspended | No |
| 409 | `name_taken` | Another account owns the name | No |
| 409 | `name_limit` | Too many reserved or temporary names | No |
| 400 | `name_reserved` | The name is on the built-in or the operator's block list | No |
| 429 | `rate_limited` | Slow down (`Retry-After`) | Yes |
| 5xx / network | | Control plane unreachable | Yes |

A ticket is valid for 60 seconds and for one tunnel. After the first grant, always send the granted `name`
back, so a temporary name survives reconnects.

Ticket format (opaque to clients): `base64url(JSON) "." base64url(Ed25519 signature)`. Payload fields:
`v, sub, tid, name, tok, max, iat, exp`, and optionally `hosts`: up to 5 lower-case custom hostnames the
control plane has verified for this tunnel. The relay serves the tunnel on exactly that set, replaces it at
every refresh, and never accepts a hostname from the client itself.

Related calls, all with the same bearer token: `POST /api/v1/tunnels {name}` reserves a name without
connecting (201 `{name, url}`; it does not expire). `GET /api/v1/domains`, `POST /api/v1/domains
{hostname, tunnel}`, `POST /api/v1/domains/<id>/verify` and `DELETE /api/v1/domains/<id>` manage custom
domains (errors `domain_invalid` 400, `domain_limit` 409, `domain_taken` 409).

## 3. Connect to the relay

Open a WebSocket to `connectUrl` with:

- `Sec-WebSocket-Protocol: exposeport.v1` (the protocol major version)
- `Authorization: Bearer <ticket>`
- `ExposePort-Features: websocket`, only if the client implements WebSocket passthrough (section 4). The value
  is a comma-separated list; the relay ignores names it does not know.

The relay answers either `101` or a plain HTTP error with the same JSON error body:

| Status | `error` | Meaning | Retry? |
|---|---|---|---|
| 401 | `unauthorized`, `ticket_invalid`, `ticket_expired` | Bad or stale ticket | Get a new ticket, then yes |
| 426 | `unsupported_protocol` | Relay does not speak the offered version | No: update the client |
| 429 | `tunnel_limit` | The account's concurrent tunnels are all in use | Yes, with backoff |
| 429 | `rate_limited` | Too many handshakes from this address | Yes, with backoff |

Connecting with a ticket for a tunnel that is already online **replaces** the older connection (it is closed
with code 4000). It does not use a second slot.

## 4. Messages

**Text frames are control messages**, one JSON object each:

| Direction | Message |
|---|---|
| relay → client | `{ "type": "ready", "url", "sessionId", "ticketExp" }` once, right after the upgrade. The tunnel is online. |
| client → relay | `{ "type": "refresh", "ticket" }` |
| relay → client | `{ "type": "refreshed", "ticketExp" }` |
| relay → client | `{ "type": "error", "error", "message" }` explains a refusal or an imminent close |

**Binary frames are stream frames:**

```
byte 0      type
bytes 1..4  stream id, unsigned 32-bit big-endian, never 0
bytes 5..   payload
```

| Type | Name | Direction | Payload |
|---|---|---|---|
| 1 | OPEN | relay → client | JSON `{ "method", "path", "headers": [[name, value], ...] }`, plus `"upgrade": "websocket"` for a WebSocket request |
| 2 | HEAD | client → relay | JSON `{ "status": 200-599 (or 101, see below), "headers": [[name, value], ...] }` |
| 3 | DATA | both | body bytes, at most 65,536 per frame |
| 4 | END | both | empty: this side's body is complete |
| 5 | RESET | both | JSON `{ "code", "message" }`: the stream is aborted |
| 6 | WINDOW | both | unsigned 32-bit big-endian credit, greater than 0 |

Headers are an ordered list of pairs so repeated headers survive. Neither side forwards hop-by-hop headers
(`Connection`, `Keep-Alive`, `Proxy-*`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade`, and anything named
by `Connection`). An unknown frame type, stream id 0 or a malformed payload is a protocol error: the relay
closes with 4003.

### One request

1. Relay sends `OPEN` with a new stream id. The request carries `X-Forwarded-For`, `X-Forwarded-Proto` and
   `X-Forwarded-Host` set by the relay; the `Host` header is the public host.
2. Relay sends the request body as `DATA` frames, then `END`.
3. Client makes the local HTTP request. It sends `HEAD`, then the response body as `DATA`, then `END`.
4. If the local service cannot be reached, the client sends `RESET` with code `local_unreachable` instead
   of `HEAD`; the relay answers the caller with 502. Any other failure before `HEAD`: `RESET` with
   `local_error`.
5. Either side may send `RESET` at any time (caller hung up: `client_aborted`; timeout: `timeout`). Frames
   for an unknown stream id are ignored.

### One WebSocket

Optional. The relay only does this for clients that announced the `websocket` feature; for others it answers
the caller with 501.

1. Relay sends `OPEN` with `"upgrade": "websocket"` and nothing after it: no body and no `END`. The caller's
   `Sec-WebSocket-*` headers are in the list; `Connection` and `Upgrade` are not, as they are hop-by-hop.
2. Client opens the local connection and sends the request with those headers plus its own
   `Connection: Upgrade` and `Upgrade: websocket`.
3. If the local service answers 101, the client sends `HEAD` with status 101 and the response headers (again
   without `Connection` and `Upgrade`). Any other answer is sent as a normal `HEAD`, `DATA`, `END`, and
   failures use `RESET` as above.
4. After a 101, `DATA` in both directions carries the **raw bytes** of the upgraded connection. The client
   must not parse, unmask or re-frame them: WebSocket pings, compression and close frames pass through
   untouched, and `DATA` boundaries mean nothing. Do not lose bytes that arrived together with the 101.
5. `END` means that side of the TCP connection finished sending (a half-close); the stream is over when both
   sides have sent it. `RESET` means it broke. Flow control is the same as for bodies.

### Flow control

Each stream has two independent directions. A sender starts with a window of **262,144 bytes** per
direction and must not send more `DATA` bytes than its window. The receiver sends `WINDOW` frames to add
credit once it has passed the bytes on (the reference batches grants of at least 65,536 bytes). A sender
that overruns its window is a protocol error. `OPEN`, `HEAD`, `END`, `RESET` and `WINDOW` do not consume
credit.

## 5. Staying online

- **Heartbeat.** The relay sends WebSocket pings every 20 seconds, counts any incoming frame or pong as
  liveness, and drops a connection after 3 consecutive missed pings. Clients answer pings (most libraries
  do) and should treat 70 seconds of silence as a dead connection.
- **Ticket refresh.** Every 10 minutes, get a new ticket for the same `name` and send `refresh`. A
  connection with no accepted refresh for 30 minutes is closed with 4002. If the control plane is briefly
  unreachable, keep the tunnel up and try again at the next interval. If it answers with a non-retryable
  error, close the tunnel: the account can no longer hold it.
- **Reconnect.** After an unexpected close, get a new ticket and reconnect with exponential backoff
  (reference: 0.5 s doubling to 30 s, with jitter).

| Close code | Meaning | Reconnect? |
|---|---|---|
| 4000 | Replaced by a newer connection for the same tunnel | No |
| 4001 | Closed by the control plane. A preceding `error` control message says why: `unauthorized` (token revoked), `tunnel_released` (name released), `account_suspended` or `tunnel_limit` | No |
| 4002 | Ticket refresh grace expired | Yes, with a new ticket |
| 4003 | Protocol error | No |
| 1001, 1006, others | Relay restart or network loss | Yes |

## 6. What callers of the public URL see

Responses generated by the relay, never by the tunneled application, carry `X-ExposePort-Error`:

| Status | `X-ExposePort-Error` | Cause |
|---|---|---|
| 404 | `unknown_host`, `tunnel_offline` | Not a tunnel address (including a custom domain with no live tunnel, registered or not), or no client connected |
| 413 | `request_too_large` | Body over the relay's limit |
| 429 | `tunnel_rate_limited` | Per-tunnel request ceiling |
| 501 | `websocket_not_supported`, `upgrade_not_supported` | WebSocket request to a client without the feature; an upgrade other than WebSocket |
| 502 | `local_unreachable`, `tunnel_reset`, `tunnel_disconnected`, `bad_response` | Client could not serve the request |
| 503 | `tunnel_busy`, `relay_busy` | Too many requests in flight |
| 504 | `tunnel_timeout` | No response head, or the stream sat idle |

All tunnel responses carry `X-Robots-Tag: noindex, nofollow`.

## 7. Not in version 1

Raw TCP, and HTTP upgrades other than WebSocket. Anything new must be announced by the client in
`ExposePort-Features` before the relay uses it, because clients treat unknown frame types as a protocol
error. A change that cannot work that way bumps the subprotocol to `exposeport.v2`.
