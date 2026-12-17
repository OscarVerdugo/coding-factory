import { TESTED_CLAUDE_VERSION } from '@factory/engine';
import type { ClaudeCliStatus } from '@factory/shared';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type ExecFn = (file: string, args: readonly string[]) => Promise<string>;

const execFileAsync = promisify(execFile);

export const execClaude: ExecFn = async (file, args) => {
  const { stdout } = await execFileAsync(file, [...args], { timeout: 15_000, windowsHide: true });
  return stdout;
};

/**
 * Reads the installed `claude` version and login state.
 * Only non-identifying fields are returned: no email, organization or tokens.
 */
export async function getClaudeCliStatus(exec: ExecFn = execClaude): Promise<ClaudeCliStatus> {
  const testedVersion = TESTED_CLAUDE_VERSION;
  let version: string;
  try {
    version = (await exec('claude', ['--version'])).trim();
  } catch {
    return {
      installed: false,
      version: null,
      loggedIn: null,
      authMethod: null,
      plan: null,
      testedVersion,
    };
  }

  try {
    const raw: unknown = JSON.parse(await exec('claude', ['auth', 'status']));
    const auth = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    return {
      installed: true,
      version,
      loggedIn: typeof auth['loggedIn'] === 'boolean' ? auth['loggedIn'] : null,
      authMethod: typeof auth['authMethod'] === 'string' ? auth['authMethod'] : null,
      plan: typeof auth['subscriptionType'] === 'string' ? auth['subscriptionType'] : null,
      testedVersion,
    };
  } catch {
    return {
      installed: true,
      version,
      loggedIn: null,
      authMethod: null,
      plan: null,
      testedVersion,
    };
  }
}

/** True when `claude --version` output (e.g. `2.1.351 (Claude Code)`) names the tested version. */
export function isTestedVersion(version: string): boolean {
  return version.split(/\s+/)[0] === TESTED_CLAUDE_VERSION;
}
