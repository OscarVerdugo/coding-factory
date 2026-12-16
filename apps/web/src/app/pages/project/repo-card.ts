import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { Repo, RepoStatus } from '@factory/shared';

@Component({
  selector: 'app-repo-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="card repo">
      <header>
        <strong>{{ repo().name }}</strong>
        <button type="button" class="link" (click)="remove.emit()">Remove</button>
      </header>
      <code class="path">{{ repo().path }}</code>

      @if (status(); as s) {
        <dl>
          <dt>Branch</dt>
          <dd>
            {{ s.branch ?? 'detached HEAD' }}
            @if (s.branch !== repo().baseBranch) {
              <span class="muted">(base: {{ repo().baseBranch }})</span>
            }
          </dd>
          <dt>Changes</dt>
          <dd>
            @if (s.clean) {
              <span class="ok-text">clean</span>
            } @else {
              @if (s.staged) {
                <span>{{ s.staged }} staged</span>
              }
              @if (s.unstaged) {
                <span>{{ s.unstaged }} modified</span>
              }
              @if (s.untracked) {
                <span>{{ s.untracked }} untracked</span>
              }
              @if (s.conflicted) {
                <span class="error-text">{{ s.conflicted }} conflicted</span>
              }
            }
          </dd>
          <dt>Remote</dt>
          <dd>
            @if (s.upstream) {
              {{ s.upstream }} · ↑{{ s.ahead }} ↓{{ s.behind }}
            } @else {
              <span class="muted">no upstream</span>
            }
          </dd>
        </dl>
      } @else if (statusError(); as message) {
        <p class="error" role="alert">{{ message }}</p>
      } @else {
        <p class="muted" role="status">Reading git status…</p>
      }
    </article>
  `,
  styles: `
    .repo header {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .path {
      display: block;
      font-size: 0.8rem;
      word-break: break-all;
      opacity: 0.8;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.25rem 0.75rem;
      margin: 0.75rem 0 0;
    }
    dt {
      opacity: 0.7;
    }
    dd {
      margin: 0;
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
  `,
})
export class RepoCard {
  readonly repo = input.required<Repo>();
  readonly status = input<RepoStatus | null>(null);
  readonly statusError = input<string | null>(null);
  readonly remove = output<void>();
}
