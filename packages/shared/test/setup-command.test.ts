import { describe, expect, it } from 'vitest';
import { SETUP_COMMAND_MAX_LENGTH, parseSetupCommand } from '../src';

describe('parseSetupCommand', () => {
  it('splits a program name and plain arguments', () => {
    expect(parseSetupCommand('npm ci')).toEqual({ ok: true, program: 'npm', args: ['ci'] });
    expect(parseSetupCommand('  npm   ci  --prefix=apps/web @scope/x:1.0,~2+b ')).toEqual({
      ok: true,
      program: 'npm',
      args: ['ci', '--prefix=apps/web', '@scope/x:1.0,~2+b'],
    });
    expect(parseSetupCommand('python3.12')).toEqual({ ok: true, program: 'python3.12', args: [] });
  });

  it.each([
    'npm ci && x',
    'npm ci; x',
    'npm ci | x',
    'npm ci > x',
    'npm "ci"',
    "npm 'ci'",
    'npm $HOME',
    'npm %PATH%',
    'npm `x`',
    'npm a\\b',
    'npm ci ^x',
    './setup.sh',
    '/bin/sh',
    'C:\\x.exe',
    'C:x.exe',
    'npm ci\nx',
    'npm ci\r\n',
    '\n',
    'npm\tci',
    '',
    '   ',
  ])('refuses %j', (command) => {
    expect(parseSetupCommand(command)).toMatchObject({ ok: false });
  });

  it('limits the length', () => {
    const longest = `npm ${'a'.repeat(SETUP_COMMAND_MAX_LENGTH - 4)}`;
    expect(parseSetupCommand(longest).ok).toBe(true);
    expect(parseSetupCommand(`${longest}a`)).toMatchObject({
      ok: false,
      message: expect.stringContaining('200 characters') as string,
    });
  });
});
