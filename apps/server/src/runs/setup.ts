import { agentEnv } from '@factory/engine';
import {
  SETUP_OUTPUT_MAX_LENGTH,
  parseSetupCommand,
  type RunEventOf,
  type SetupProgram,
} from '@factory/shared';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { isInside } from '../fs/paths';

/** Fixed in v0.1 (spec CF-4). */
export const SETUP_TIMEOUT_MS = 10 * 60 * 1000;
/** A child left behind can keep the output open after the command ended: do not wait for it. */
const OUTPUT_GRACE_MS = 1000;
/** If the system cannot end a killed command, the run must still end. */
const KILL_GRACE_MS = 5000;

export interface ResolveOptions {
  platform: NodeJS.Platform;
  /** Value of PATH. */
  path: string;
  /** The worktree. Nothing inside it is ever used as the program. */
  cwd: string;
  /** The Node that runs the server, for npm when its own folder has no node.exe. */
  execPath: string;
}

export type ResolvedProgram =
  { ok: true; file: string; args: string[] } | { ok: false; message: string };

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isExecutable = (path: string): boolean => {
  if (!isFile(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const real = (path: string): string | null => {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
};

/** Folders of PATH that can be trusted: absolute, existing and outside the worktree. */
function searchFolders({ platform, path, cwd }: ResolveOptions): string[] {
  const worktree = real(cwd) ?? resolve(cwd);
  return path
    .split(platform === 'win32' ? ';' : ':')
    .map((entry) => (platform === 'win32' ? entry.replace(/^"(.*)"$/, '$1') : entry))
    .filter((entry) => {
      if (!isAbsolute(entry)) return false;
      // `\tools` is absolute for Node on Windows, but it depends on the current drive.
      if (process.platform === 'win32' && parse(entry).root.length < 2) return false;
      const folder = real(entry);
      return (
        folder !== null && !isInside(folder, worktree) && !isInside(resolve(entry), resolve(cwd))
      );
    });
}

/**
 * Finds the program of a setup command and returns it as an absolute path, to be started
 * without a shell (ADR 0009). On Windows npm and npx are `.cmd` files, which only a shell
 * can start, so their JavaScript entry point is run with Node instead.
 */
export function resolveProgram(command: SetupProgram, options: ResolveOptions): ResolvedProgram {
  const { program, args } = command;
  const folders = searchFolders(options);
  const find = (name: string, test = isFile): string | undefined =>
    folders.map((folder) => join(folder, name)).find(test);
  const notFound: ResolvedProgram = {
    ok: false,
    message: `${program} was not found in the PATH of the server`,
  };

  if (options.platform !== 'win32') {
    const file = find(program, isExecutable);
    return file !== undefined ? { ok: true, file, args } : notFound;
  }

  const name = program.toLowerCase();
  if (name === 'npm' || name === 'npx') {
    const folder = folders.find((f) => isFile(join(f, `${name}.cmd`)));
    if (folder !== undefined) {
      const cli = join(folder, 'node_modules', 'npm', 'bin', `${name}-cli.js`);
      if (!isFile(cli)) {
        return {
          ok: false,
          message: `${name}.cmd was found in ${folder}, but not the npm installation it belongs to (${cli})`,
        };
      }
      const node = join(folder, 'node.exe');
      return { ok: true, file: isFile(node) ? node : options.execPath, args: [cli, ...args] };
    }
  }

  const file = find(name.endsWith('.exe') ? program : `${program}.exe`);
  if (file !== undefined) return { ok: true, file, args };
  const script = [program, `${program}.cmd`, `${program}.bat`, `${program}.ps1`].find(
    (candidate) => /\.(cmd|bat|ps1)$/i.test(candidate) && find(candidate) !== undefined,
  );
  if (script === undefined) return notFound;
  return {
    ok: false,
    message: `${program} only exists as a script (${script}). On Windows a setup command can use npm, npx or a program with an .exe`,
  };
}

/** Turns raw output chunks into plain text: no colors, no control characters, `\n` line ends. */
export class OutputCleaner {
  private held = '';

  push(chunk: string): string {
    const text = this.held + chunk;
    // An escape sequence or a `\r\n` cut by the end of the chunk waits for the next one.

    const cut = /(?:\r|\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]{0,2000})?)$/.exec(text);
    this.held = cut?.[0] ?? '';
    return OutputCleaner.clean(cut ? text.slice(0, cut.index) : text);
  }

  end(): string {
    const text = this.held;
    this.held = '';
    return OutputCleaner.clean(text);
  }

  private static clean(text: string): string {
    return stripVTControlCharacters(text)
      .replace(/\r\n?/g, '\n')

      .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  }
}

/** Ends the command and everything it started: killing only the parent leaves its children. */
async function killTree(child: ChildProcess): Promise<void> {
  const { pid } = child;
  if (pid === undefined) return;
  if (process.platform !== 'win32') {
    try {
      // The command leads its own process group.
      process.kill(-pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    return;
  }
  // Once it exited, Windows may give its pid to another program.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const taskkill = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  await new Promise<void>((done) => {
    execFile(
      taskkill,
      ['/pid', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: KILL_GRACE_MS },
      () => done(),
    );
  });
  child.kill();
}

const timeoutText = (ms: number): string =>
  ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${ms / 1000} seconds`;

export type SetupResult = Omit<RunEventOf<'setup.ended'>, 'type'>;

export interface SetupHandle {
  /** Resolves when the command ended, however it ended. Never rejects. */
  readonly finished: Promise<SetupResult>;
  /** Ends the command and its children; resolves once it ended. */
  stop(): Promise<void>;
}

export interface SetupOptions {
  command: string;
  /** The update's worktree. */
  cwd: string;
  timeoutMs: number;
  onOutput: (text: string) => void;
}

/**
 * Runs a repo's setup command in the worktree, without a shell (ADR 0009). Every failure,
 * including a command that cannot start, is a result: this function does not throw.
 */
export function startSetup({ command, cwd, timeoutMs, onOutput }: SetupOptions): SetupHandle {
  const startedAt = Date.now();
  let output = '';
  const result = (exitCode: number | null, error: string | null): SetupResult => ({
    ok: error === null,
    exitCode,
    durationMs: Date.now() - startedAt,
    error,
    output,
  });
  const failed = (message: string): SetupHandle => ({
    finished: Promise.resolve(result(null, message)),
    stop: () => Promise.resolve(),
  });

  const env = { ...agentEnv(process.env), NO_COLOR: '1' };
  const parsed = parseSetupCommand(command);
  if (!parsed.ok) return failed(parsed.message);
  // Windows spells it `Path`, and a copied environment is no longer case-insensitive.
  const path = Object.entries(env).find(([key]) =>
    process.platform === 'win32' ? key.toUpperCase() === 'PATH' : key === 'PATH',
  )?.[1];
  const program = resolveProgram(parsed, {
    platform: process.platform,
    path: path ?? '',
    cwd,
    execPath: process.execPath,
  });
  if (!program.ok) return failed(program.message);

  let child: ChildProcess;
  try {
    child = spawn(program.file, program.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
  } catch (error) {
    return failed(`it could not start: ${error instanceof Error ? error.message : String(error)}`);
  }

  /** Why the app ended the command: Stop or the timeout. */
  let endedByApp: string | null = null;
  let settled = false;
  let resolveFinished: (value: SetupResult) => void;
  const finished = new Promise<SetupResult>((done) => (resolveFinished = done));

  const emit = (text: string): void => {
    if (text === '') return;
    output = (output + text).slice(-SETUP_OUTPUT_MAX_LENGTH);
    onOutput(text);
  };
  // Node leaves the streams out when the system cannot start one more process.
  const streams = [child.stdout, child.stderr].filter((stream) => !!stream);
  const cleaners = streams.map((stream) => {
    const cleaner = new OutputCleaner();
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      if (!settled) emit(cleaner.push(chunk));
    });
    stream.on('error', () => undefined);
    return cleaner;
  });

  const settle = (exitCode: number | null, error: string | null): void => {
    if (settled) return;
    for (const cleaner of cleaners) emit(cleaner.end());
    settled = true;
    clearTimeout(timeout);
    for (const stream of streams) stream.destroy();
    resolveFinished(result(exitCode, error));
  };
  const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (endedByApp !== null) settle(null, endedByApp);
    else if (code === 0) settle(0, null);
    else settle(code, code !== null ? `it exited with code ${code}` : `it was ended by ${signal}`);
  };
  const kill = async (reason: string): Promise<void> => {
    if (settled) return;
    if (endedByApp === null) {
      endedByApp = reason;
      setTimeout(() => settle(null, reason), KILL_GRACE_MS).unref();
      await killTree(child);
    }
    await finished;
  };

  const timeout = setTimeout(
    () => void kill(`it did not finish within ${timeoutText(timeoutMs)}`),
    timeoutMs,
  );
  child.on('error', (error) => {
    // Also emitted when a kill fails: only a command that never started ends here.
    if (child.pid === undefined) settle(null, `it could not start: ${error.message}`);
  });
  child.on('exit', (code, signal) => {
    // It finished in time, even if a child it left behind still holds the output.
    clearTimeout(timeout);
    setTimeout(() => onExit(code, signal), OUTPUT_GRACE_MS).unref();
  });
  child.on('close', onExit);

  return { finished, stop: () => kill('it was stopped') };
}
