import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/** A repo as the picker needs it. */
export interface PickableRepo {
  id: number;
  name: string;
}

/**
 * Checkboxes for the other repos of the project that an update touches (ADR 0011). The main
 * repo is never offered. Renders nothing when there is no other repo. Controlled: a box shows
 * `selected` only, so a change the parent does not keep (a save that failed) is not shown.
 */
@Component({
  selector: 'app-linked-repos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (others().length > 0) {
      <fieldset class="field linked" [attr.aria-describedby]="hint() ? hintId() : null">
        <legend class="field__label">{{ label() }}</legend>
        <div class="linked__options">
          @for (repo of others(); track repo.id) {
            <label class="linked__option">
              <input
                type="checkbox"
                [name]="name() + '-' + repo.id"
                [checked]="selected().has(repo.id)"
                [disabled]="disabled()"
                (change)="toggle(repo.id, $event)"
              />
              <span class="mono truncate">{{ repo.name }}</span>
            </label>
          }
        </div>
        @if (hint(); as text) {
          <p class="field__hint" [id]="hintId()">{{ text }}</p>
        }
      </fieldset>
    }
  `,
  styles: `
    .linked {
      margin: 0;
      padding: 0;
      border: 0;
      min-width: 0;
    }
    .linked legend {
      padding: 0;
      margin-bottom: var(--space-1);
    }
    .linked__options {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2) var(--space-4);
    }
    .linked__option {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 0;
      font-size: var(--text-sm);
      color: var(--text);
      cursor: pointer;
    }
    .linked__option input {
      accent-color: var(--accent);
    }
  `,
})
export class LinkedRepos {
  readonly repos = input.required<readonly PickableRepo[]>();
  /** The update's main repo: left out of the choices. */
  readonly mainRepoId = input.required<number>();
  readonly selected = input.required<ReadonlySet<number>>();
  /** The new choice. The boxes change when `selected` does. */
  readonly selectedChange = output<ReadonlySet<number>>();
  readonly label = input('Also touches');
  readonly hint = input<string | null>(null);
  readonly disabled = input(false);
  /** Prefix of the inputs' names and of the hint's id: unique on the page. */
  readonly name = input('linked');

  protected readonly others = computed(() =>
    this.repos().filter((repo) => repo.id !== this.mainRepoId()),
  );
  protected readonly hintId = computed(() => `${this.name()}-msg`);

  protected toggle(repoId: number, event: Event): void {
    const next = new Set(this.selected());
    if (next.has(repoId)) next.delete(repoId);
    else next.add(repoId);
    // Back to what `selected` says until the parent passes the new value.
    (event.target as HTMLInputElement).checked = this.selected().has(repoId);
    this.selectedChange.emit(next);
  }
}
