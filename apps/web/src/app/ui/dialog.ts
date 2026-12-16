import type { DialogConfig } from '@angular/cdk/dialog';

/** Shared CDK dialog settings: themed backdrop, focus trapped, focus restored on close. */
export const DIALOG_DEFAULTS = {
  backdropClass: 'ui-backdrop',
  panelClass: 'ui-dialog-panel',
  autoFocus: 'first-tabbable',
  restoreFocus: true,
} satisfies DialogConfig;
