import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

interface StoredConfig {
  token?: string;
  apiUrl?: string;
}

/** `$XDG_CONFIG_HOME/exposeport/config.json`, or `%APPDATA%` on Windows. Owner-readable only. */
export function configPath(): string {
  if (process.env.EXPOSEPORT_CONFIG) return process.env.EXPOSEPORT_CONFIG;
  const base =
    process.platform === 'win32'
      ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));
  return join(base, 'exposeport', 'config.json');
}

export function readStore(): StoredConfig {
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as StoredConfig) : {};
  } catch {
    return {};
  }
}

export function writeStore(config: StoredConfig): void {
  const path = configPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  // writeFileSync only applies `mode` when it creates the file.
  if (process.platform !== 'win32') chmodSync(path, 0o600);
}

export function clearStore(): void {
  rmSync(configPath(), { force: true });
}

/** Token for SDK users who logged in with the CLI: `EXPOSEPORT_TOKEN` wins over the stored one. */
export function loadStoredToken(): string | undefined {
  return process.env.EXPOSEPORT_TOKEN || readStore().token;
}
