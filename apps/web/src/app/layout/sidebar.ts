import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideFactory,
  LucideLayoutGrid,
  LucidePanelLeftClose,
  LucidePanelLeftOpen,
  LucidePlus,
  LucideSettings,
} from '@lucide/angular';
import { ProjectsStore } from '../core/projects.store';
import { UiButton } from '../ui/button';

@Component({
  selector: 'app-sidebar',
  imports: [
    RouterLink,
    RouterLinkActive,
    UiButton,
    LucideFactory,
    LucideLayoutGrid,
    LucidePanelLeftClose,
    LucidePanelLeftOpen,
    LucidePlus,
    LucideSettings,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sidebar__brand">
      <span class="sidebar__mark" aria-hidden="true"><svg lucideFactory [size]="14"></svg></span>
      <a class="sidebar__name" routerLink="/">coding-factory</a>
      <button
        ui-button
        variant="ghost"
        size="sm"
        icon
        class="sidebar__toggle"
        type="button"
        [attr.aria-label]="collapsed() ? 'Expand sidebar' : 'Collapse sidebar'"
        [attr.aria-expanded]="!collapsed()"
        [title]="collapsed() ? 'Expand sidebar' : 'Collapse sidebar'"
        (click)="toggleCollapsed.emit()"
      >
        @if (collapsed()) {
          <svg lucidePanelLeftOpen aria-hidden="true"></svg>
        } @else {
          <svg lucidePanelLeftClose aria-hidden="true"></svg>
        }
      </button>
    </div>

    <nav class="sidebar__scroll" aria-label="Main">
      <a
        class="nav-item"
        routerLink="/"
        routerLinkActive="nav-item--active"
        [routerLinkActiveOptions]="{ exact: true }"
        title="Projects"
      >
        <svg lucideLayoutGrid aria-hidden="true"></svg>
        <span class="nav-item__label">Projects</span>
      </a>

      <p class="sidebar__section" id="sidebar-projects">Projects</p>
      <ul aria-labelledby="sidebar-projects">
        @for (p of store.projects(); track p.id) {
          <li>
            <a
              class="nav-item"
              [routerLink]="['/projects', p.id]"
              routerLinkActive="nav-item--active"
              [title]="p.name"
            >
              <span class="key">{{ p.keyPrefix }}</span>
              <span class="nav-item__label">{{ p.name }}</span>
            </a>
          </li>
        } @empty {
          @if (store.projects() !== null) {
            <li class="sidebar__empty">No projects yet</li>
          }
        }
        <li>
          <a class="nav-item" routerLink="/" [queryParams]="{ new: 1 }" title="New project">
            <svg lucidePlus aria-hidden="true"></svg>
            <span class="nav-item__label">New project</span>
          </a>
        </li>
      </ul>
    </nav>

    <a
      class="nav-item sidebar__settings"
      routerLink="/settings"
      routerLinkActive="nav-item--active"
      title="Settings"
    >
      <svg lucideSettings aria-hidden="true"></svg>
      <span class="nav-item__label">Settings</span>
    </a>

    <div class="sidebar__footer" role="status">
      <span class="dot dot--ok" aria-hidden="true"></span>
      <span class="sidebar__footer-text">
        Connected as <span class="sidebar__user">{{ user() }}</span> · v{{ version() }}
      </span>
    </div>
  `,
  host: { class: 'sidebar' },
  styles: `
    .sidebar__settings {
      margin: 0 var(--space-2) var(--space-2);
    }
  `,
})
export class Sidebar {
  protected readonly store = inject(ProjectsStore);
  readonly collapsed = input(false);
  readonly user = input.required<string>();
  readonly version = input.required<string>();
  readonly toggleCollapsed = output<void>();
}
