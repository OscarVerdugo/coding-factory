import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Update } from '@factory/shared';

/**
 * Picks which repo of a multi-repo update a panel shows (ADR 0011). Renders nothing for a
 * single-repo update. `undefined` is the main repo.
 */
@Component({
  selector: 'app-repo-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (repos().length > 1) {
      <label class="cdk-visually-hidden" [for]="selectId()">Repo</label>
      <select
        class="input input--mono repo-select"
        [id]="selectId()"
        (change)="pick(+$any($event.target).value)"
      >
        @for (repo of repos(); track repo.id) {
          <option [value]="repo.id" [selected]="repo.id === (selected() ?? update().repoId)">
            {{ repo.name }}
          </option>
        }
      </select>
    }
  `,
  styles: `
    .repo-select {
      width: auto;
      max-width: 12rem;
      height: var(--control-h-sm);
      font-size: var(--text-xs);
    }
  `,
})
export class RepoSelect {
  readonly update = input.required<Update>();
  readonly selected = input<number | undefined>(undefined);
  /** Unique per panel: both panels can be in the page. */
  readonly selectId = input.required<string>();
  readonly changed = output<number | undefined>();

  protected readonly repos = computed(() => {
    const u = this.update();
    return [
      { id: u.repoId, name: u.repoName },
      ...u.linkedRepos.map((repo) => ({ id: repo.repoId, name: repo.name })),
    ];
  });

  protected pick(repoId: number): void {
    this.changed.emit(repoId === this.update().repoId ? undefined : repoId);
  }
}
