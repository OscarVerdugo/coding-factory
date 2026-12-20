import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { TESTED_CLAUDE_VERSION } from '@factory/engine';
import { buildApp } from './app';
import { getClaudeCliStatus, isTestedVersion } from './claude/cli';
import { HOST, loadConfig } from './config';
import { openDb } from './db';
import { loadOrCreateToken } from './token';

const config = loadConfig();
const token = loadOrCreateToken(config.dataDir);
const { db, close } = openDb({ path: config.dbPath, ownerName: userInfo().username });

const app = await buildApp({
  db,
  token,
  port: config.port,
  defaultWorktreesDir: join(config.dataDir, 'worktrees'),
  skillsDir: join(config.dataDir, 'skills'),
  claudeDir: process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'),
  extraAllowedOrigins: config.extraAllowedOrigins,
  webDistDir: config.webDistDir,
  logger: { level: process.env['LOG_LEVEL'] ?? 'info' },
});

const shutdown = async (): Promise<void> => {
  await app.close();
  close();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

await app.listen({ host: HOST, port: config.port });

// The token is printed only here, never logged by the request logger.
const links = [
  ...(config.webDistDir !== null ? [`http://${HOST}:${config.port}/?token=${token}`] : []),
  ...config.extraAllowedOrigins.map((origin) => `${origin}/?token=${token}`),
];
console.log(
  links.length > 0
    ? `\nOpen coding-factory:\n${links.map((link) => `  ${link}`).join('\n')}\n`
    : '\nAPI ready. Build the web app (npm run build) or start it (npm run dev:web).\n',
);

// Contract check (design-v0.1 §4.2): the CLI flags and event format were tested on one version.
void getClaudeCliStatus().then((status) => {
  if (!status.installed || status.version === null) {
    console.warn(
      'Warning: the claude CLI was not found on PATH. Runs will fail until it is installed.',
    );
  } else if (!isTestedVersion(status.version)) {
    console.warn(
      `Warning: claude ${status.version} is installed; the engine was tested with ${TESTED_CLAUDE_VERSION}. Runs may misbehave if the stream format changed.`,
    );
  }
});
