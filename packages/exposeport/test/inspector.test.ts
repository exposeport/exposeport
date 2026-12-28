import { request } from 'node:http';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Inspector } from '../src/index.js';

const target = { host: '127.0.0.1', port: 9 };
let inspector: Inspector;
let port: number;

beforeEach(async () => {
  inspector = new Inspector({ maxExchanges: 3 });
  port = Number(new URL(await inspector.listen(0)).port);
});
afterEach(() => inspector.close());

function call(path: string, method = 'GET', headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers }, agent: false }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const add = (path = '/', headers: [string, string][] = []) => {
  const recording = inspector.record({ method: 'POST', path, headers }, target);
  recording.requestComplete = true;
  recording.finish(200);
  return recording;
};

describe('inspector page', () => {
  it('serves the page under a strict policy, and never puts captured data into it', async () => {
    add('/<script>alert(1)</script>');
    const page = await call('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.body).not.toContain('alert(1)');
  });

  it('refuses other hosts and origins, so web sites cannot read or replay requests', async () => {
    add();
    for (const host of ['evil.example', `evil.example:${port}`, 'demo.exposeport.com', '127.0.0.1']) {
      expect((await call('/api/requests', 'GET', { host })).status).toBe(403);
    }
    expect((await call('/api/requests', 'GET', { origin: 'https://evil.example' })).status).toBe(403);
    // A cross-site form post has no custom header.
    expect((await call('/api/requests/1/replay', 'POST')).status).toBe(403);
    expect((await call('/api/requests', 'DELETE')).status).toBe(403);
    expect((await call('/api/requests/1/replay', 'POST', { 'x-exposeport-inspector': '1', origin: 'null' })).status).toBe(403);
    expect(inspector.list()).toHaveLength(1);
  });

  it('lists, shows, replays and clears', async () => {
    add('/a');
    const own = { 'x-exposeport-inspector': '1', origin: `http://127.0.0.1:${port}` };
    expect(JSON.parse((await call('/api/requests')).body).requests).toMatchObject([{ id: 1, path: '/a', status: 200 }]);
    expect(JSON.parse((await call('/api/requests/1')).body).path).toBe('/a');
    expect((await call('/api/requests/99')).status).toBe(404);
    // Nothing listens on the target port: the replay is recorded as a failure, not hidden.
    const replay = JSON.parse((await call('/api/requests/1/replay', 'POST', own)).body);
    expect(replay).toMatchObject({ replayOf: 1, status: 502 });
    expect(replay.error).toContain('ECONNREFUSED');
    expect((await call('/api/requests/99/replay', 'POST', own)).status).toBe(404);
    expect((await call('/api/requests', 'DELETE', own)).status).toBe(200);
    expect(inspector.list()).toEqual([]);
  });
});

describe('capture', () => {
  it('keeps only the newest exchanges', () => {
    for (const path of ['/1', '/2', '/3', '/4']) add(path);
    expect(inspector.list().map((r) => r.path)).toEqual(['/4', '/3', '/2']);
    expect(inspector.get(1)).toBeUndefined();
  });

  it('shows compressed text, and says so when a body is not text', () => {
    const show = (bytes: Buffer, encoding?: string): string | null => {
      const recording = add();
      recording.responseHeaders = encoding ? [['Content-Encoding', encoding]] : [];
      recording.responseBody.add(bytes);
      return recording.detail().responseBody.text;
    };
    expect(show(gzipSync('hello'), 'gzip')).toBe('hello');
    expect(show(brotliCompressSync('hello'), 'br')).toBe('hello');
    expect(show(Buffer.from([0xff, 0xfe, 0]))).toBeNull();
    expect(show(gzipSync(Buffer.alloc(50 * 1024 * 1024)), 'gzip')).toBeNull(); // decompression bomb
  });

  it('does not offer a replay for a WebSocket or an unfinished body', () => {
    expect(inspector.record({ method: 'GET', path: '/', headers: [], upgrade: 'websocket' }, target).replayBlocked).toContain('WebSocket');
    expect(inspector.record({ method: 'POST', path: '/', headers: [] }, target).replayBlocked).toContain('not arrived');
  });
});
