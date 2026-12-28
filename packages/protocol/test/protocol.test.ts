import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkTunnelName,
  decodeFrame,
  encodeFrame,
  encodeJsonFrame,
  encodeWindow,
  FrameType,
  generateTicketKeyPair,
  generateTunnelName,
  INITIAL_WINDOW,
  loadTicketPrivateKey,
  loadTicketPublicKey,
  MAX_DATA_FRAME,
  parseRequestHead,
  parseResponseHead,
  parseWindow,
  ProtocolError,
  ReceiveWindow,
  SendGate,
  SendWindow,
  signTicket,
  checkCustomHostname,
  stripHopByHop,
  TicketError,
  tunnelNameFromHost,
  verifyTicket,
  type TicketPayload,
} from '../src/index.js';

describe('frames', () => {
  it('round-trips a DATA frame', () => {
    const payload = new Uint8Array([1, 2, 3, 250]);
    const frame = decodeFrame(encodeFrame(FrameType.DATA, 0xfffffffe, payload));
    expect(frame.type).toBe(FrameType.DATA);
    expect(frame.streamId).toBe(0xfffffffe);
    expect([...frame.payload]).toEqual([1, 2, 3, 250]);
  });

  it('decodes a frame that is a view into a larger buffer', () => {
    const encoded = encodeFrame(FrameType.END, 7);
    const padded = new Uint8Array(encoded.length + 10);
    padded.set(encoded, 5);
    expect(decodeFrame(padded.subarray(5, 5 + encoded.length)).streamId).toBe(7);
  });

  it('rejects malformed frames', () => {
    expect(() => decodeFrame(new Uint8Array([1, 0, 0]))).toThrow(ProtocolError);
    expect(() => decodeFrame(new Uint8Array([99, 0, 0, 0, 1]))).toThrow(/unknown frame type/);
    expect(() => decodeFrame(new Uint8Array([FrameType.END, 0, 0, 0, 0]))).toThrow(/reserved/);
    expect(() => encodeFrame(FrameType.DATA, 1, new Uint8Array(MAX_DATA_FRAME + 1))).toThrow(ProtocolError);
    expect(() => encodeFrame(FrameType.DATA, 0)).toThrow(ProtocolError);
  });

  it('validates request and response heads', () => {
    const open = decodeFrame(encodeJsonFrame(FrameType.OPEN, 1, { method: 'POST', path: '/a?b=1', headers: [['A', 'b']] }));
    expect(parseRequestHead(open.payload)).toEqual({ method: 'POST', path: '/a?b=1', headers: [['A', 'b']] });
    const socket = { method: 'GET', path: '/', headers: [], upgrade: 'websocket' };
    expect(parseRequestHead(decodeFrame(encodeJsonFrame(FrameType.OPEN, 1, socket)).payload)).toEqual(socket);
    const bad = (value: unknown): Uint8Array => decodeFrame(encodeJsonFrame(FrameType.HEAD, 1, value)).payload;
    expect(() => parseResponseHead(bad({ status: 99, headers: [] }))).toThrow(ProtocolError);
    expect(() => parseResponseHead(bad({ status: 200, headers: { a: 'b' } }))).toThrow(ProtocolError);
    expect(() => parseRequestHead(bad({ method: 'GET', path: 'no-slash', headers: [] }))).toThrow(ProtocolError);
    expect(() => parseRequestHead(bad({ ...socket, upgrade: 'h2c' }))).toThrow(ProtocolError);
    expect(() => parseRequestHead(new Uint8Array([0xff, 0xfe]))).toThrow(ProtocolError);
  });

  it('round-trips WINDOW credit and rejects zero', () => {
    expect(parseWindow(decodeFrame(encodeWindow(3, 65536)).payload)).toBe(65536);
    expect(() => parseWindow(new Uint8Array(4))).toThrow(ProtocolError);
    expect(() => encodeWindow(3, 0)).toThrow(ProtocolError);
  });

  it('strips hop-by-hop headers including ones named by Connection', () => {
    const result = stripHopByHop([
      ['Connection', 'keep-alive, X-Secret-Hop'],
      ['X-Secret-Hop', '1'],
      ['Transfer-Encoding', 'chunked'],
      ['Set-Cookie', 'a=1'],
      ['Set-Cookie', 'b=2'],
    ]);
    expect(result).toEqual([['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']]);
  });
});

describe('flow control', () => {
  it('blocks a sender at the window and resumes on credit', async () => {
    const sent: number[] = [];
    const window = new SendWindow((chunk) => sent.push(chunk.length));
    let finished = false;
    const write = window.write(new Uint8Array(INITIAL_WINDOW + 1000)).then(() => (finished = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(finished).toBe(false);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(INITIAL_WINDOW);
    expect(Math.max(...sent)).toBeLessThanOrEqual(MAX_DATA_FRAME);
    window.addCredit(1000);
    await write;
    expect(sent.reduce((a, b) => a + b, 0)).toBe(INITIAL_WINDOW + 1000);
  });

  it('fails a blocked write when the stream closes', async () => {
    const window = new SendWindow(() => {});
    const write = window.write(new Uint8Array(INITIAL_WINDOW + 1));
    window.close(new Error('gone'));
    await expect(write).rejects.toThrow('gone');
  });

  it('detects a peer that ignores its window and batches grants', () => {
    const grants: number[] = [];
    const window = new ReceiveWindow((credit) => grants.push(credit));
    window.received(INITIAL_WINDOW);
    expect(() => window.received(1)).toThrow(ProtocolError);
    window.consumed(10);
    expect(grants).toEqual([]);
    window.consumed(INITIAL_WINDOW / 4);
    expect(grants).toEqual([INITIAL_WINDOW / 4 + 10]);
  });

  it('pauses sends while the shared SendGate is congested and wakes waiters FIFO', async () => {
    let congested = true;
    const gate = new SendGate(() => congested);
    const order: string[] = [];
    const a = new SendWindow((chunk) => order.push(`a:${chunk.length}`), gate);
    const b = new SendWindow((chunk) => order.push(`b:${chunk.length}`), gate);

    const wa = a.write(new Uint8Array(10));
    const wb = b.write(new Uint8Array(20));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual([]);

    congested = false;
    gate.drain();
    await Promise.all([wa, wb]);
    expect(order).toEqual(['a:10', 'b:20']);
  });

  it('cancels a write blocked on a congested SendGate when the stream closes', async () => {
    let congested = true;
    const gate = new SendGate(() => congested);
    const sent: number[] = [];
    const a = new SendWindow((chunk) => sent.push(chunk.length), gate);
    const b = new SendWindow((chunk) => sent.push(chunk.length), gate);

    const wa = a.write(new Uint8Array(10));
    const wb = b.write(new Uint8Array(20));
    a.close(new Error('reset'));
    await expect(wa).rejects.toThrow('reset');

    congested = false;
    gate.drain();
    await wb;
    expect(sent).toEqual([20]);
  });

  it('wakes all blocked waiters when closing a SendGate', async () => {
    const gate = new SendGate(() => true);
    const w1 = gate.wait()!;
    const w2 = gate.wait()!;
    gate.drain(true);
    await Promise.all([w1, w2]);
  });
});

describe('tickets', () => {
  const keys = generateTicketKeyPair();
  const privateKey = loadTicketPrivateKey(keys.privateKey);
  const publicKey = loadTicketPublicKey(keys.publicKey);
  const now = 1_800_000_000_000;
  const payload = (over: Partial<TicketPayload> = {}): TicketPayload => ({
    v: 1, sub: 'user_1', tid: 'tun_1', name: 'demo', tok: 'tok_1', max: 5,
    iat: now / 1000, exp: now / 1000 + 60, ...over,
  });

  it('carries custom domains and rejects malformed ones', () => {
    const withHosts = { ...payload(), hosts: ['app.customer.test'] };
    expect(verifyTicket(signTicket(withHosts, privateKey), publicKey, now).hosts).toEqual(['app.customer.test']);
    for (const hosts of [['UPPER.customer.test'], [''], 'app.customer.test', Array.from({ length: 6 }, (_, i) => `h${i}.customer.test`), [42]]) {
      expect(() => verifyTicket(signTicket({ ...payload(), hosts } as never, privateKey), publicKey, now), JSON.stringify(hosts)).toThrow();
    }
  });

  it('accepts only customer-owned hostnames as custom domains', () => {
    expect(checkCustomHostname(' App.Example.COM ', 'exposeport.com')).toEqual({ ok: true, hostname: 'app.example.com' });
    for (const bad of ['exposeport.com', 'x.exposeport.com', 'a.b.exposeport.com', 'localhost', 'printer.local', 'db.internal', 'nodots', '-bad.example.com', 'a..b.com', '203.0.113.7', `${'a'.repeat(64)}.com`, 'exa mple.com', 'example.com/path']) {
      expect(checkCustomHostname(bad, 'exposeport.com').ok, bad).toBe(false);
    }
  });

  it('verifies a ticket it signed', () => {
    expect(verifyTicket(signTicket(payload(), privateKey), publicKey, now)).toEqual(payload());
  });

  it('rejects a ticket signed by another key', () => {
    const other = loadTicketPrivateKey(generateTicketKeyPair().privateKey);
    expect(() => verifyTicket(signTicket(payload(), other), publicKey, now)).toThrow(TicketError);
  });

  it('rejects a payload swapped under a valid signature', () => {
    const [, signature] = signTicket(payload(), privateKey).split('.');
    const forged = `${Buffer.from(JSON.stringify(payload({ sub: 'attacker' }))).toString('base64url')}.${signature}`;
    expect(() => verifyTicket(forged, publicKey, now)).toThrow(/signature/);
  });

  it('rejects expired, future-dated and malformed tickets', () => {
    const expired = signTicket(payload({ exp: now / 1000 - 30 }), privateKey);
    expect(() => verifyTicket(expired, publicKey, now)).toThrow(expect.objectContaining({ code: 'ticket_expired' }));
    const future = signTicket(payload({ iat: now / 1000 + 120 }), privateKey);
    expect(() => verifyTicket(future, publicKey, now)).toThrow(expect.objectContaining({ code: 'ticket_invalid' }));
    for (const bad of ['', 'abc', 'a.b.c', '!!.??', 'x'.repeat(3000)]) {
      expect(() => verifyTicket(bad, publicKey, now)).toThrow(TicketError);
    }
    const incomplete = signTicket({ ...payload(), max: 0 }, privateKey);
    expect(() => verifyTicket(incomplete, publicKey, now)).toThrow(/incomplete/);
  });
});

describe('tunnel names', () => {
  it('accepts valid names and normalises case', () => {
    expect(checkTunnelName('My-App-2')).toEqual({ ok: true, name: 'my-app-2' });
    expect(checkTunnelName('abc').ok).toBe(true);
    expect(checkTunnelName('a'.repeat(40)).ok).toBe(true);
  });

  it('rejects invalid and reserved names', () => {
    for (const bad of ['ab', '-abc', 'abc-', 'a_b_c', 'a.b.c', 'a'.repeat(41), 'ab--cd', 'héllo', '']) {
      expect(checkTunnelName(bad)).toMatchObject({ ok: false, error: 'name_invalid' });
    }
    for (const reserved of ['www', 'connect', 'api', 'admin', 'login', 'exposeport']) {
      expect(checkTunnelName(reserved)).toMatchObject({ ok: false, error: 'name_reserved' });
    }
  });

  it('generates names that pass its own validation', () => {
    for (let i = 0; i < 200; i++) {
      const name = generateTunnelName((n) => randomBytes(n));
      expect(checkTunnelName(name)).toEqual({ ok: true, name });
    }
  });

  it('extracts a name only from exactly one label under the base domain', () => {
    expect(tunnelNameFromHost('Demo.ExposePort.com:443', 'exposeport.com')).toBe('demo');
    expect(tunnelNameFromHost('demo.exposeport.com.', 'exposeport.com')).toBe('demo');
    expect(tunnelNameFromHost('a.demo.exposeport.com', 'exposeport.com')).toBeNull();
    expect(tunnelNameFromHost('exposeport.com', 'exposeport.com')).toBeNull();
    expect(tunnelNameFromHost('demo.exposeport.com.evil.net', 'exposeport.com')).toBeNull();
    expect(tunnelNameFromHost('demoexposeport.com', 'exposeport.com')).toBeNull();
    expect(tunnelNameFromHost(undefined, 'exposeport.com')).toBeNull();
  });
});
