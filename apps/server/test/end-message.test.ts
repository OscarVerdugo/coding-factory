import { describe, expect, it } from 'vitest';
import { endMessage } from '../src/runs/end-message';

describe('endMessage', () => {
  const none = { driverError: null, turnErrors: [] };

  it('is null when the agent finished', () => {
    expect(endMessage('done', none)).toBeNull();
  });

  it('explains every way a run can end early', () => {
    expect(endMessage('stopped', none)).toBe('You stopped the run before the agent finished.');
    expect(endMessage('interrupted', none)).toMatch(/after an interrupt/);
    expect(
      endMessage('budget', { driverError: null, turnErrors: ['Reached maximum budget ($0.5)'] }),
    ).toBe(
      'The run reached its cost limit before the agent finished. Details: Reached maximum budget ($0.5)',
    );
    expect(endMessage('error', { driverError: 'Not logged in.', turnErrors: [] })).toBe(
      'The run ended with an error before the agent finished. Details: Not logged in.',
    );
  });

  it('hides internal CLI diagnostics', () => {
    expect(
      endMessage('error', { driverError: null, turnErrors: ['[ede_diagnostic] result_type=user'] }),
    ).toBe('The run ended with an error before the agent finished.');
  });
});
