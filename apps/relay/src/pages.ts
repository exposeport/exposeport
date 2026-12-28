import type { ServerResponse } from 'node:http';

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface PageInput {
  status: number;
  code: string;
  title: string;
  detail: string;
  siteUrl: string;
}

/**
 * Relay-generated responses. `X-ExposePort-Error` lets API clients tell a relay error from one produced
 * by the tunneled application, which never carries that header.
 */
export function sendErrorPage(res: ServerResponse, wantsHtml: boolean, input: PageInput): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const headers: Record<string, string> = {
    'x-exposeport-error': input.code,
    'x-robots-tag': 'noindex, nofollow',
    'cache-control': 'no-store',
  };
  if (!wantsHtml) {
    res.writeHead(input.status, { ...headers, 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: input.code, message: `${input.title}. ${input.detail}` }));
    return;
  }
  res.writeHead(input.status, { ...headers, 'content-type': 'text/html; charset=utf-8' });
  res.end(shell(`${input.status} ${input.title}`, `
    <p class="code">${input.status} &middot; ${escapeHtml(input.code)}</p>
    <h1>${escapeHtml(input.title)}</h1>
    <p>${escapeHtml(input.detail)}</p>`, input.siteUrl));
}

export function sendInterstitial(res: ServerResponse, host: string, siteUrl: string): void {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'x-exposeport-interstitial': '1',
    'x-robots-tag': 'noindex, nofollow',
    'cache-control': 'no-store',
  });
  res.end(shell('Developer tunnel', `
    <p class="code">developer tunnel</p>
    <h1>You are about to visit ${escapeHtml(host)}</h1>
    <p>This address is served from someone's own computer through ExposePort. ExposePort does not control
    its content. Only continue if you trust whoever sent you this link, and never enter passwords or card
    details on a page you do not recognise.</p>
    <p><button onclick="document.cookie='${INTERSTITIAL_COOKIE}=1; Path=/; Max-Age=604800; SameSite=Lax';location.reload()">Continue to site</button>
    &nbsp; <a href="${escapeHtml(siteUrl)}/abuse?host=${encodeURIComponent(host)}">Report abuse</a></p>`, siteUrl));
}

export const INTERSTITIAL_COOKIE = 'xp_tunnel_ok';

/** Inline copy of the repo-root `logo.svg`: these pages are served on tunnel hosts, which have no assets. */
const LOGO =
  '<svg viewBox="0 0 112 64" width="70" height="40" fill="none" aria-hidden="true" class="logo"><rect width="112" height="64" rx="14" fill="#09090B"/><rect x="12" y="16" width="32" height="32" rx="7" stroke="#EF4444" stroke-width="3"/><path d="M19 27L24 32L19 37" stroke="#EF4444" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M27 37H35" stroke="#EF4444" stroke-width="3" stroke-linecap="round"/><path d="M44 32H68" stroke="#F87171" stroke-width="3" stroke-dasharray="3 3"/><circle cx="56" cy="32" r="3" fill="#EF4444"/><circle cx="84" cy="32" r="16" stroke="#F87171" stroke-width="3"/><ellipse cx="84" cy="32" rx="7" ry="16" stroke="#F87171" stroke-width="2.2" stroke-opacity="0.7"/><path d="M68.5 27H99.5M68.5 37H99.5" stroke="#F87171" stroke-width="2.2" stroke-opacity="0.7"/></svg>';

function shell(title: string, body: string, siteUrl: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)} - ExposePort</title>
<style>
:root{color-scheme:light dark;--p:oklch(0.524 0.192 28.6)}
@media(prefers-color-scheme:dark){:root{--p:oklch(0.65 0.19 28.6)}}
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:34rem;padding:2rem;line-height:1.55}
h1{font-size:1.5rem;margin:.25rem 0 .75rem;text-wrap:balance}
.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.8rem;color:var(--p);margin:0;text-transform:uppercase;letter-spacing:.06em}
.logo{display:block;margin-bottom:1.5rem}
footer{margin-top:2rem;font-size:.85rem;opacity:.7}
a{color:inherit}
button{font:inherit;padding:.5rem 1rem;border-radius:.4rem;border:0;background:oklch(0.524 0.192 28.6);color:#fff;cursor:pointer}
</style></head><body><main>${LOGO}${body}
<footer><a href="${escapeHtml(siteUrl)}">ExposePort</a> &middot; free developer tunnels by Fasthotspot</footer>
</main></body></html>`;
}
