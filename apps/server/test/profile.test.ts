import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOnlyProfile, sessionProfile } from '../src/runs/profile';

const CWD = join(tmpdir(), 'factory-test-unused-profile');

describe.each([
  ['sessionProfile', sessionProfile],
  ['readOnlyProfile', readOnlyProfile],
])('%s model', (_name, profile) => {
  it('uses the model saved in the settings', () => {
    expect(profile(CWD, { defaultModel: 'sonnet' }).model).toBe('sonnet');
  });

  it('uses opus when no model is saved', () => {
    expect(profile(CWD, { defaultModel: null }).model).toBe('opus');
  });
});
