import type { EndReason } from '@factory/shared';

export const SERVER_RESTART_MESSAGE =
  'The server stopped during the run. Run the update again to continue.';

export interface EndDetails {
  /** Error from the driver: the process failed to start or exited early (stderr tail). */
  driverError: string | null;
  /** Errors the CLI reported in the last turn's `result`. */
  turnErrors: string[];
}

/** CLI diagnostics such as `[ede_diagnostic] ...` are for Anthropic, not for the user. */
const useful = (errors: string[]): string[] =>
  errors.map((e) => e.trim()).filter((e) => e !== '' && !e.startsWith('['));

/**
 * The message shown to the user (and kept in the run and the audit log) when a run does
 * not finish with `done`. Null for `done`.
 */
export function endMessage(reason: EndReason, details: EndDetails): string | null {
  const cli = useful(details.turnErrors).join(' ');
  const detail = details.driverError ?? (cli !== '' ? cli : null);
  const withDetail = (text: string): string =>
    detail !== null ? `${text} Details: ${detail}` : text;
  switch (reason) {
    case 'done':
      return null;
    case 'stopped':
      return 'You stopped the run before the agent finished.';
    case 'interrupted':
      return 'The run ended after an interrupt, before the agent finished.';
    case 'budget':
      return withDetail('The run reached its cost limit before the agent finished.');
    case 'error':
      return withDetail('The run ended with an error before the agent finished.');
  }
}
