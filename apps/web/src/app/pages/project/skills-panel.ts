import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { ProjectSkill, SkillCandidate, SkillCandidates, SkillContent } from '@factory/shared';
import { LucideCircleAlert, LucidePlus, LucideTrash2 } from '@lucide/angular';
import { ApiService, errorMessage } from '../../core/api.service';
import { UiButton } from '../../ui/button';
import { ConfirmService } from '../../ui/confirm';
import { DIALOG_DEFAULTS } from '../../ui/dialog';
import { UiEmptyState } from '../../ui/empty-state';
import { ToastService } from '../../ui/toast';
import { SkillDialog, SkillForm, type SkillDialogData, type SkillFormData } from './skill-dialogs';

/** Most results on screen: a longer list is a reason to write more words. */
export const MAX_RESULTS = 20;

/** About 4 characters per token in English text. */
const tokens = (text: string): number => Math.ceil(text.length / 4);

/** The skills of the project: on and off, and a search to add more. */
@Component({
  selector: 'app-skills-panel',
  imports: [UiButton, UiEmptyState, LucideCircleAlert, LucidePlus, LucideTrash2],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" aria-labelledby="skills-title">
      <div class="panel__header">
        <h2 class="panel__title" id="skills-title">Skills</h2>
        @if (skills(); as list) {
          <span class="panel__count">{{ onCount() }} on</span>
        }
        <div class="panel__actions">
          <button ui-button size="sm" type="button" (click)="edit(null)">
            <svg lucidePlus aria-hidden="true"></svg>New skill
          </button>
        </div>
      </div>
      @if (error(); as message) {
        <p class="callout callout--danger note" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not load the skills: {{ message }}
        </p>
      } @else if (skills(); as list) {
        @if (list.length === 0) {
          <ui-empty-state
            compact
            title="No skills yet"
            description="A skill is a set of instructions that the agent loads only when the task needs it. Add one below, or write your own."
          />
        } @else {
          <ul class="rows">
            @for (skill of list; track skill.name + (skill.repo?.id ?? '')) {
              <li class="row" [class.row--off]="!skill.enabled">
                <button
                  type="button"
                  role="switch"
                  class="switch"
                  [attr.aria-checked]="skill.enabled"
                  [attr.aria-label]="'Use ' + skill.name"
                  [title]="skill.enabled ? 'On: switch it off' : 'Off: switch it on'"
                  [disabled]="busy()"
                  (click)="toggle(skill)"
                ></button>
                <div class="row__main">
                  <button type="button" class="name" (click)="read(skill)">{{ skill.name }}</button>
                  <p class="description muted" [title]="skill.description">
                    {{ skill.description }}
                  </p>
                  <p class="subtle meta">
                    {{ skill.source }} · about {{ tokens(skill.description) }} tokens per session
                  </p>
                </div>
                @if (skill.origin === 'app') {
                  <button
                    ui-button
                    variant="ghost"
                    size="sm"
                    icon
                    type="button"
                    [attr.aria-label]="'Remove ' + skill.name"
                    title="Remove from the project"
                    [disabled]="busy()"
                    (click)="remove(skill)"
                  >
                    <svg lucideTrash2 aria-hidden="true"></svg>
                  </button>
                }
              </li>
            }
          </ul>
          <p class="note note--end subtle">
            Changes count from the next run or chat message; one in progress may already notice
            them. The skills you add stay in the app, not in your repos.
          </p>
        }
      } @else {
        <div class="panel__body wait" aria-busy="true">
          <span class="skeleton"></span><span class="skeleton"></span>
          <p class="cdk-visually-hidden" role="status">Loading the skills…</p>
        </div>
      }
    </section>

    <section class="panel" aria-labelledby="add-skills-title">
      <div class="panel__header">
        <h2 class="panel__title" id="add-skills-title">Add skills</h2>
        @if (found(); as f) {
          <div class="panel__actions">
            <button
              ui-button
              size="sm"
              type="button"
              title="Downloads github.com/anthropics/skills"
              [loading]="downloading()"
              (click)="download()"
            >
              {{ f.catalog === null ? "Get Anthropic's skills" : "Update Anthropic's skills" }}
            </button>
          </div>
        }
      </div>
      @if (searchError(); as message) {
        <p class="callout callout--danger note" role="alert">
          <svg lucideCircleAlert aria-hidden="true"></svg>Could not search: {{ message }}
        </p>
      } @else if (found(); as f) {
        <div class="search">
          <label class="cdk-visually-hidden" for="skill-search">Search skills</label>
          <input
            id="skill-search"
            class="input"
            type="search"
            placeholder="Search by name or what it does"
            autocomplete="off"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />
          <p class="subtle meta" role="status">{{ summary() }}</p>
        </div>
        @if (results().length > 0) {
          <ul class="rows rows--search">
            @for (c of shown(); track c.id) {
              <li class="row">
                <div class="row__main">
                  <button type="button" class="name" (click)="preview(c)">{{ c.name }}</button>
                  <p class="description muted" [title]="c.description">{{ c.description }}</p>
                  <p class="subtle meta">
                    {{ c.source }}
                    @if (c.matches.length > 0) {
                      · for {{ c.matches.join(', ') }}
                    }
                  </p>
                </div>
                <button
                  ui-button
                  size="sm"
                  icon
                  type="button"
                  [attr.aria-label]="'Read and add ' + c.name"
                  title="Read and add"
                  [disabled]="busy()"
                  (click)="preview(c)"
                >
                  <svg lucidePlus aria-hidden="true"></svg>
                </button>
              </li>
            }
          </ul>
        }
      } @else {
        <div class="panel__body wait" aria-busy="true">
          <span class="skeleton"></span><span class="skeleton"></span>
          <p class="cdk-visually-hidden" role="status">Looking for skills…</p>
        </div>
      }
    </section>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-4);
    }
    .note {
      margin: var(--space-4);
      font-size: var(--text-xs);
    }
    .note--end {
      margin: 0;
      padding: var(--space-3) var(--space-4);
      border-top: 1px solid var(--border);
    }
    .wait {
      display: grid;
      gap: var(--space-3);
    }
    .rows {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .rows--search {
      border-top: 1px solid var(--border);
    }
    .row {
      display: flex;
      align-items: flex-start;
      gap: var(--space-4);
      padding: var(--space-3) var(--space-4);
    }
    .row + .row {
      border-top: 1px solid var(--border);
    }
    .row__main {
      display: grid;
      flex: 1;
      gap: var(--space-1);
      min-width: 0;
    }
    .row--off .row__main {
      opacity: 0.65;
    }
    .name {
      justify-self: start;
      max-width: 100%;
      padding: 0;
      border: 0;
      background: none;
      color: var(--text);
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      font-weight: 600;
      text-align: left;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    .name:hover {
      color: var(--accent-text);
      text-decoration: underline;
    }
    .description {
      display: -webkit-box;
      overflow: hidden;
      max-width: 90ch;
      font-size: var(--text-sm);
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    .meta {
      font-size: var(--text-xs);
      overflow-wrap: anywhere;
    }
    .search {
      display: grid;
      gap: var(--space-2);
      padding: var(--space-4);
    }
    .search .input {
      max-width: 32rem;
    }
    .switch {
      position: relative;
      flex: none;
      width: 2.25rem;
      height: 1.25rem;
      margin-top: 0.125rem;
      padding: 0;
      border: 1px solid var(--border-strong);
      border-radius: 1rem;
      background: var(--bg-inset);
      cursor: pointer;
      transition: background var(--dur-fast) ease;
    }
    .switch::after {
      content: '';
      position: absolute;
      top: 0.125rem;
      left: 0.125rem;
      width: 0.875rem;
      height: 0.875rem;
      border-radius: 50%;
      background: var(--text-muted);
      transition: transform var(--dur-fast) ease;
    }
    .switch[aria-checked='true'] {
      border-color: var(--accent);
      background: var(--accent);
    }
    .switch[aria-checked='true']::after {
      background: var(--text-on-accent);
      transform: translateX(1rem);
    }
    .switch:disabled {
      cursor: progress;
    }
  `,
})
export class SkillsPanel {
  private readonly api = inject(ApiService);
  private readonly dialog = inject(Dialog);
  private readonly confirmer = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly projectId = input.required<number>();

  protected readonly tokens = tokens;
  protected readonly skills = signal<ProjectSkill[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly found = signal<SkillCandidates | null>(null);
  protected readonly searchError = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);

  protected readonly onCount = computed(
    () => (this.skills() ?? []).filter((skill) => skill.enabled).length,
  );
  /** Without words, the suggestions; with words, every skill that has all of them. */
  protected readonly results = computed(() => {
    const all = this.found()?.candidates ?? [];
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return all.filter((c) => c.matches.length > 0);
    return all.filter((c) => {
      const text = `${c.name} ${c.description}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  });
  protected readonly shown = computed(() => this.results().slice(0, MAX_RESULTS));
  protected readonly summary = computed(() => {
    const found = this.found();
    if (found === null) return '';
    const total = this.results().length;
    const more = total > MAX_RESULTS ? ` The first ${MAX_RESULTS} are shown.` : '';
    if (this.query().trim() !== '') {
      return total === 0
        ? 'No skill matches.'
        : `${total} of ${found.candidates.length} skills.${more}`;
    }
    const uses =
      found.stack.length > 0
        ? `This project uses ${found.stack.join(', ')}.`
        : 'The app does not recognize what this project uses.';
    return total === 0
      ? `${uses} Nothing to suggest from ${found.candidates.length} skills: search for one.`
      : `${uses} Suggested for it: ${total} of ${found.candidates.length} skills.${more}`;
  });

  constructor() {
    effect(() => {
      const id = this.projectId();
      untracked(() => {
        this.skills.set(null);
        this.found.set(null);
        void this.load(id);
      });
    });
  }

  protected async toggle(skill: ProjectSkill): Promise<void> {
    await this.change('Could not change the skill', () =>
      this.api.toggleSkill(this.projectId(), skill.name, {
        enabled: !skill.enabled,
        repoId: skill.repo?.id ?? null,
      }),
    );
  }

  protected async remove(skill: ProjectSkill): Promise<void> {
    const ok = await this.confirmer.confirm({
      title: `Remove ${skill.name}?`,
      message:
        'Its files are deleted from the app. To stop using it and keep it, switch it off instead.',
      target: skill.source,
      confirmLabel: 'Remove skill',
      tone: 'danger',
    });
    if (!ok) return;
    const done = await this.change('Could not remove the skill', () =>
      this.api.removeSkill(this.projectId(), skill.name),
    );
    if (done) {
      this.toast.success('Skill removed', skill.name);
      void this.search(this.projectId());
    }
  }

  protected async read(skill: ProjectSkill): Promise<void> {
    const content = await this.open(() =>
      this.api.getSkill(this.projectId(), skill.name, skill.repo?.id),
    );
    if (content === null) return;
    // An added skill keeps its author's text.
    const canEdit = content.editable;
    const result = await this.showSkill({ content, candidateId: null, canEdit });
    if (result === 'edit') this.edit(content);
  }

  protected async preview(candidate: SkillCandidate): Promise<void> {
    const content = await this.open(() => this.api.getSkillCandidate(candidate.id));
    if (content === null) return;
    const result = await this.showSkill({ content, candidateId: candidate.id, canEdit: false });
    if (!Array.isArray(result)) return;
    this.skills.set(result);
    this.toast.success('Skill added', candidate.name);
    void this.search(this.projectId());
  }

  protected edit(content: SkillContent | null): void {
    const ref = this.dialog.open<ProjectSkill[], SkillFormData>(SkillForm, {
      ...DIALOG_DEFAULTS,
      ariaLabelledBy: 'skill-form-title',
      data: { projectId: this.projectId(), content },
    });
    ref.closed.subscribe((list) => {
      if (!list) return;
      this.skills.set(list);
      this.toast.success('Skill saved');
    });
  }

  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      await this.api.refreshSkillCatalog();
      await this.search(this.projectId());
      this.toast.success("Anthropic's skills are up to date");
    } catch (error) {
      this.toast.error('Could not download the skills', errorMessage(error));
    } finally {
      this.downloading.set(false);
    }
  }

  private showSkill(
    data: Omit<SkillDialogData, 'projectId'>,
  ): Promise<ProjectSkill[] | 'edit' | undefined> {
    const ref = this.dialog.open<ProjectSkill[] | 'edit', SkillDialogData>(SkillDialog, {
      ...DIALOG_DEFAULTS,
      ariaLabelledBy: 'skill-title',
      data: { ...data, projectId: this.projectId() },
    });
    return new Promise((resolve) => ref.closed.subscribe(resolve));
  }

  private async open(load: () => Promise<SkillContent>): Promise<SkillContent | null> {
    this.busy.set(true);
    try {
      return await load();
    } catch (error) {
      this.toast.error('Could not open the skill', errorMessage(error));
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  private async change(failure: string, action: () => Promise<ProjectSkill[]>): Promise<boolean> {
    this.busy.set(true);
    try {
      this.skills.set(await action());
      return true;
    } catch (error) {
      this.toast.error(failure, errorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private async load(id: number): Promise<void> {
    void this.search(id);
    try {
      const skills = await this.api.listSkills(id);
      if (id !== this.projectId()) return;
      this.skills.set(skills);
      this.error.set(null);
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  private async search(id: number): Promise<void> {
    try {
      const found = await this.api.skillCandidates(id);
      if (id !== this.projectId()) return;
      this.found.set(found);
      this.searchError.set(null);
    } catch (error) {
      this.searchError.set(errorMessage(error));
    }
  }
}
