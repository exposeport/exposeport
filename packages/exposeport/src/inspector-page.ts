/** Inline copy of the repo-root `logo.svg`. */
const LOGO =
  '<svg viewBox="0 0 112 64" width="49" height="28" fill="none" aria-hidden="true"><rect width="112" height="64" rx="14" fill="#09090B"/><rect x="12" y="16" width="32" height="32" rx="7" stroke="#EF4444" stroke-width="3"/><path d="M19 27L24 32L19 37" stroke="#EF4444" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M27 37H35" stroke="#EF4444" stroke-width="3" stroke-linecap="round"/><path d="M44 32H68" stroke="#F87171" stroke-width="3" stroke-dasharray="3 3"/><circle cx="56" cy="32" r="3" fill="#EF4444"/><circle cx="84" cy="32" r="16" stroke="#F87171" stroke-width="3"/><ellipse cx="84" cy="32" rx="7" ry="16" stroke="#F87171" stroke-width="2.2" stroke-opacity="0.7"/><path d="M68.5 27H99.5M68.5 37H99.5" stroke="#F87171" stroke-width="2.2" stroke-opacity="0.7"/></svg>';

/**
 * The inspector's web page. One self-contained document, so the npm package and the standalone binary
 * need no asset files. Captured data is only ever inserted as text, never as HTML.
 */
export const inspectorPage = (nonce: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ExposePort inspector</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#fff;--fg:#18181b;--dim:#6b6b73;--line:#e4e4e7;--soft:#f4f4f5;--accent:#b3261e;--ok:#15803d;--warn:#a16207}
@media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--fg:#fafafa;--dim:#a1a1aa;--line:#2a2a2e;--soft:#18181b;--accent:#f87171;--ok:#4ade80;--warn:#facc15}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;height:100vh;display:grid;grid-template:auto 1fr/minmax(18rem,26rem) 1fr;font:14px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
header{grid-column:1/-1;display:flex;align-items:center;gap:1rem;padding:.6rem 1rem;border-bottom:1px solid var(--line)}
h1{font-size:1rem;margin:0}
#state{color:var(--dim);margin-right:auto}
button{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:.25rem .75rem;cursor:pointer}
button:hover:not(:disabled){background:var(--soft)}
button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
#list{list-style:none;margin:0;padding:0;overflow:auto;border-right:1px solid var(--line)}
#list button{display:grid;grid-template-columns:3rem 4.5rem 1fr auto;gap:.5rem;width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:.5rem 1rem;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace}
#list button[aria-current=true]{background:var(--soft);box-shadow:inset 3px 0 var(--accent)}
.path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dim{color:var(--dim)}
.s2{color:var(--ok)}.s4{color:var(--warn)}.s5{color:var(--accent)}
main{overflow:auto;padding:1rem 1.25rem;min-width:0}
h2{font:600 15px/1.5 ui-monospace,Menlo,Consolas,monospace;margin:0;overflow-wrap:anywhere}
h3{font-size:.85rem;margin:1.25rem 0 .4rem}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;margin:.5rem 0}
table{border-collapse:collapse;width:100%;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace}
td{border-top:1px solid var(--line);padding:.2rem .75rem .2rem 0;vertical-align:top;overflow-wrap:anywhere}
td:first-child{color:var(--dim);width:14rem}
pre{margin:0;padding:.75rem;background:var(--soft);border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.5 ui-monospace,Menlo,Consolas,monospace}
@media(max-width:48rem){body{height:auto;grid-template:auto auto 1fr/1fr}#list{max-height:40vh;border-right:0;border-bottom:1px solid var(--line)}td:first-child{width:9rem}}
</style></head><body>
<header>${LOGO}<h1>ExposePort inspector</h1><span id="state" role="status">Waiting for requests</span><button id="clear">Clear</button></header>
<ul id="list" aria-label="Requests"></ul>
<main id="detail"><p class="dim">Requests to your tunnel appear on the left. They are kept in memory on this computer only.</p></main>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const api = async (path, method = 'GET') => {
  const r = await fetch(path, { method, headers: method === 'GET' ? {} : { 'x-exposeport-inspector': '1' } });
  const body = await r.json();
  if (!r.ok) throw new Error(body.message);
  return body;
};
const statusText = (r) => r.status === null ? '...' : String(r.status);
const statusClass = (r) => r.status === null ? 'dim' : r.status >= 500 ? 's5' : r.status >= 400 ? 's4' : 's2';
let selected = null, shownList = '', shownDetail = '';

function renderList(requests) {
  const key = JSON.stringify([requests, selected]);
  if (key === shownList) return;
  shownList = key;
  const focused = document.activeElement?.dataset?.id;
  $('list').replaceChildren(...requests.map((r) => {
    const b = el('button', { onclick: () => select(r.id) },
      el('span', { className: statusClass(r), textContent: statusText(r) }),
      el('span', { textContent: r.method }),
      el('span', { className: 'path', textContent: r.path, title: r.path }),
      el('span', { className: 'dim', textContent: (r.replayOf ? 'replay ' : '') + (r.durationMs === null ? '' : r.durationMs + 'ms') }));
    b.dataset.id = r.id;
    if (r.id === selected) b.setAttribute('aria-current', 'true');
    return el('li', {}, b);
  }));
  if (focused) $('list').querySelector('[data-id="' + focused + '"]')?.focus();
}

function headers(list) {
  return el('table', {}, el('tbody', {}, ...list.map(([n, v]) => el('tr', {}, el('td', { textContent: n }), el('td', { textContent: v })))));
}
function body(b) {
  if (b.size === 0) return el('p', { className: 'dim', textContent: 'Empty' });
  if (b.text === null) return el('p', { className: 'dim', textContent: 'Not text (' + b.size + ' bytes)' });
  let text = b.text;
  if (!b.truncated) try { text = JSON.stringify(JSON.parse(text), null, 2); } catch {}
  const parts = [el('pre', { textContent: text })];
  if (b.truncated) parts.push(el('p', { className: 'dim', textContent: 'Only the start is shown. The full body was ' + b.size + ' bytes.' }));
  return el('div', {}, ...parts);
}
function renderDetail(d) {
  const key = JSON.stringify(d);
  if (key === shownDetail) return;
  shownDetail = key;
  const note = el('span', { className: 'dim', textContent: d.replayBlocked ?? '' });
  const replay = el('button', { textContent: 'Replay', disabled: d.replayBlocked !== null, onclick: async () => {
    replay.disabled = true;
    note.textContent = 'Sending...';
    try { await select((await api('/api/requests/' + d.id + '/replay', 'POST')).id); }
    catch (e) { note.textContent = e.message; replay.disabled = false; }
  } });
  $('detail').replaceChildren(
    el('h2', { textContent: d.method + ' ' + d.path }),
    el('div', { className: 'bar' },
      el('strong', { className: statusClass(d), textContent: d.status === null ? 'Running' : statusText(d) }),
      el('span', { className: 'dim', textContent: new Date(d.startedAt).toLocaleTimeString() + (d.durationMs === null ? '' : ', ' + d.durationMs + 'ms') + (d.replayOf ? ', replay of #' + d.replayOf : '') }),
      replay, note),
    ...(d.error ? [el('p', { className: 's5', textContent: d.error })] : []),
    el('h3', { textContent: 'Request headers' }), headers(d.requestHeaders),
    el('h3', { textContent: 'Request body' }), body(d.requestBody),
    el('h3', { textContent: 'Response headers' }), headers(d.responseHeaders),
    el('h3', { textContent: 'Response body' }), body(d.responseBody));
}
async function refresh() {
  try {
    const { requests } = await api('/api/requests');
    $('state').textContent = requests.length ? requests.length + ' captured' : 'Waiting for requests';
    if (selected !== null && !requests.some((r) => r.id === selected)) selected = null;
    renderList(requests);
    const id = selected;
    if (id !== null) { const d = await api('/api/requests/' + id); if (id === selected) renderDetail(d); }
  } catch { $('state').textContent = 'Not connected. Is the tunnel still running?'; }
}
async function select(id) { selected = id; $('detail').scrollTop = 0; await refresh(); }
$('clear').onclick = async () => { await api('/api/requests', 'DELETE'); selected = null; shownDetail = ''; $('detail').replaceChildren(); await refresh(); };
(async function poll() { if (!document.hidden) await refresh(); setTimeout(poll, 1000); })();
</script></body></html>`;
