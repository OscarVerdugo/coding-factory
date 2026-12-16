import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The server only ever listens on the loopback interface (ADR 0001). */
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 4317;
export const VERSION = '0.0.0';

export interface ServerConfig {
  port: number;
  /** Folder for the database, the access token and (later) worktrees. */
  dataDir: string;
  dbPath: string;
  /** Built Angular app to serve, or null when it has not been built. */
  webDistDir: string | null;
  /** Extra browser origins allowed to call the API, e.g. the Angular dev server. */
  extraAllowedOrigins: string[];
}

const here = fileURLToPath(new URL('.', import.meta.url));
const defaultWebDist = resolve(here, '../../web/dist/web/browser');

/**
 * Reads the configuration from environment variables and command-line flags.
 * `--dev-web-origin=<origin>` works in every shell (cmd, PowerShell, bash), unlike inline env vars.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv.slice(2),
): ServerConfig {
  const port = parsePort(env['FACTORY_PORT']);
  const dataDir = resolve(env['FACTORY_DATA_DIR'] ?? join(homedir(), '.coding-factory'));
  return {
    port,
    dataDir,
    dbPath: join(dataDir, 'factory.sqlite'),
    webDistDir: existsSync(defaultWebDist) ? defaultWebDist : null,
    extraAllowedOrigins: [
      ...splitList(env['FACTORY_DEV_WEB_ORIGIN']),
      ...argv
        .filter((arg) => arg.startsWith(DEV_ORIGIN_FLAG))
        .flatMap((arg) => splitList(arg.slice(DEV_ORIGIN_FLAG.length))),
    ],
  };
}

const DEV_ORIGIN_FLAG = '--dev-web-origin=';

function splitList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`FACTORY_PORT must be an integer between 1 and 65535, got "${raw}"`);
  }
  return port;
}
