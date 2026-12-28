/** A tunnel name is one DNS label: 3–40 chars, lowercase letters, digits and inner hyphens. */
export const TUNNEL_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;

/**
 * Labels no account may claim: hosts the platform uses or may use, and names that would help phishing.
 * Checked by the control plane on claim and again by the relay when routing.
 */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'www', 'connect', 'relay', 'api', 'app', 'admin', 'dashboard', 'auth', 'login', 'signin', 'signup',
  'account', 'accounts', 'billing', 'pay', 'payment', 'payments', 'docs', 'doc', 'help', 'support', 'status',
  'blog', 'mail', 'email', 'smtp', 'imap', 'pop', 'mx', 'ns', 'ns1', 'ns2', 'dns', 'ftp', 'ssh', 'vpn',
  'cdn', 'static', 'assets', 'img', 'download', 'downloads', 'get', 'install', 'cli', 'mcp', 'sdk',
  'internal', 'localhost', 'local', 'test', 'staging', 'dev', 'prod', 'production', 'security', 'abuse',
  'legal', 'terms', 'privacy', 'about', 'pricing', 'exposeport', 'fasthotspot', 'fasttunnel', 'root',
  'webmaster', 'postmaster', 'hostmaster', 'autoconfig', 'autodiscover', 'wpad', 'isatap', 'tunnel', 'tunnels',
]);

export type NameCheck = { ok: true; name: string } | { ok: false; error: 'name_invalid' | 'name_reserved'; message: string };

export function checkTunnelName(input: string): NameCheck {
  const name = String(input).trim().toLowerCase();
  if (!TUNNEL_NAME_RE.test(name) || name.includes('--')) {
    return {
      ok: false,
      error: 'name_invalid',
      message: 'Tunnel names are 3-40 characters: lowercase letters, digits and single hyphens, not at either end.',
    };
  }
  if (RESERVED_NAMES.has(name)) {
    return { ok: false, error: 'name_reserved', message: `"${name}" is reserved. Pick another name.` };
  }
  return { ok: true, name };
}

const ADJECTIVES = ['amber', 'brisk', 'calm', 'clever', 'cosmic', 'crisp', 'eager', 'fleet', 'gentle', 'keen',
  'lucid', 'mellow', 'nimble', 'quiet', 'rapid', 'silver', 'solar', 'swift', 'tidy', 'vivid'];
const NOUNS = ['badger', 'comet', 'falcon', 'harbor', 'heron', 'lantern', 'maple', 'meadow', 'otter', 'pebble',
  'pine', 'quartz', 'raven', 'river', 'sparrow', 'summit', 'thistle', 'tiger', 'willow', 'zephyr'];

/** Random name for a tunnel started without `--name`, e.g. `swift-otter-4f9a2c`. */
export function generateTunnelName(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(5);
  const adjective = ADJECTIVES[bytes[0]! % ADJECTIVES.length]!;
  const noun = NOUNS[bytes[1]! % NOUNS.length]!;
  const suffix = Buffer.from(bytes.subarray(2)).toString('hex');
  return `${adjective}-${noun}-${suffix}`;
}

/**
 * Extracts the tunnel name from a Host header for a given base domain.
 * Returns null unless the host is exactly `<one-label>.<baseDomain>`.
 */
export function tunnelNameFromHost(host: string | undefined, baseDomain: string): string | null {
  if (!host) return null;
  const bare = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const suffix = `.${baseDomain.toLowerCase()}`;
  if (!bare.endsWith(suffix)) return null;
  const label = bare.slice(0, -suffix.length);
  return TUNNEL_NAME_RE.test(label) ? label : null;
}

/** Most custom domains one tunnel can answer on (keeps tickets small). */
export const MAX_CUSTOM_HOSTS_PER_TUNNEL = 5;

const HOSTNAME_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export type HostnameCheck = { ok: true; hostname: string } | { ok: false; message: string };

/**
 * Validates a customer-owned hostname (custom domain) for a tunnel. It must be a plain DNS name,
 * not an IP address, and not inside `baseDomain` (those are tunnel names, claimed differently).
 */
export function checkCustomHostname(input: string, baseDomain: string): HostnameCheck {
  const hostname = String(input ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME_RE.test(hostname)) {
    return { ok: false, message: 'Enter a full domain name such as tunnel.example.com (letters, digits and hyphens).' };
  }
  const base = baseDomain.toLowerCase();
  if (hostname === base || hostname.endsWith(`.${base}`)) {
    return { ok: false, message: `Names under ${base} are tunnel names: reserve one instead of adding it as a custom domain.` };
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { ok: false, message: 'That is not a public domain name.' };
  }
  return { ok: true, hostname };
}
