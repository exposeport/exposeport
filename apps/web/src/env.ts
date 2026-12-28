/**
 * Server-side configuration. Read lazily so `next build` works without secrets, and fail loudly at
 * first use instead of running half-configured.
 */
function required(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`${key} is not set (see .env.example)`);
  return value;
}

function positiveInt(key: string, fallback: number): number {
  const raw = process.env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${key} must be a positive integer`);
  return value;
}

export const env = {
  get databaseUrl(): string {
    return required('DATABASE_URL');
  },
  /** Exact origin of the dashboard, e.g. `https://exposeport.com`. Never a wildcard. */
  get appOrigin(): string {
    return required('APP_ORIGIN').replace(/\/$/, '');
  },
  /** Tunnels are served at `<name>.<tunnelBaseDomain>`. Separate from the app origin on purpose. */
  get tunnelBaseDomain(): string {
    return required('TUNNEL_BASE_DOMAIN').toLowerCase();
  },
  get tunnelPublicScheme(): string {
    return process.env.PUBLIC_SCHEME?.trim() || 'https';
  },
  get tunnelPublicPortSuffix(): string {
    return process.env.PUBLIC_PORT_SUFFIX?.trim() || '';
  },
  /** WebSocket URL clients dial, e.g. `wss://connect.exposeport.com/v1/connect`. */
  get relayConnectUrl(): string {
    return required('RELAY_CONNECT_URL');
  },
  /** Private management API of the relay, reachable only inside the Docker network. */
  get relayMgmtUrl(): string {
    return required('RELAY_MGMT_URL').replace(/\/$/, '');
  },
  get relayMgmtToken(): string {
    return required('RELAY_MGMT_TOKEN');
  },
  get ticketPrivateKey(): string {
    return required('TICKET_PRIVATE_KEY');
  },

  // ── Published plan limits ──
  get maxOnlineTunnels(): number {
    return positiveInt('PLAN_MAX_ONLINE_TUNNELS', 5);
  },
  // ── Internal fair-use controls ──
  get maxReservedNames(): number {
    return positiveInt('LIMIT_MAX_RESERVED_NAMES', 20);
  },
  get maxTemporaryNames(): number {
    return positiveInt('LIMIT_MAX_TEMPORARY_NAMES', 50);
  },
  /** Published: custom domains per account. */
  get maxCustomDomains(): number {
    return positiveInt('PLAN_MAX_CUSTOM_DOMAINS', 3);
  },
  /** Traefik HTTP-provider settings: how the proxy learns which custom domains need a certificate. */
  get traefikProviderToken(): string | undefined {
    return process.env.TRAEFIK_PROVIDER_TOKEN?.trim() || undefined;
  },
  get traefikRelayService(): string {
    return process.env.TRAEFIK_RELAY_SERVICE?.trim() || 'exposeport-relay@docker';
  },
  get traefikCertResolver(): string {
    return process.env.TRAEFIK_CERT_RESOLVER?.trim() || 'letsencrypt';
  },
  get traefikEntryPoint(): string {
    return process.env.TRAEFIK_ENTRYPOINT?.trim() || 'websecure';
  },
  get maxApiTokens(): number {
    return positiveInt('LIMIT_MAX_API_TOKENS', 20);
  },

  get resendApiKey(): string | undefined {
    return process.env.RESEND_API_KEY?.trim() || undefined;
  },
  get emailFrom(): string {
    return process.env.EMAIL_FROM?.trim() || 'ExposePort <no-reply@exposeport.com>';
  },
};

export const tunnelUrl = (name: string): string =>
  `${env.tunnelPublicScheme}://${name}.${env.tunnelBaseDomain}${env.tunnelPublicPortSuffix}`;
