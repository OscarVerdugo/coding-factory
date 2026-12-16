import { Injectable, inject, signal } from '@angular/core';
import type { Project } from '@factory/shared';
import { ApiService, errorMessage } from './api.service';

/** The project list, shared by the sidebar and the Projects page. */
@Injectable({ providedIn: 'root' })
export class ProjectsStore {
  private readonly api = inject(ApiService);
  private readonly list = signal<Project[] | null>(null);
  private readonly failure = signal<string | null>(null);
  readonly projects = this.list.asReadonly();
  readonly error = this.failure.asReadonly();

  async refresh(): Promise<void> {
    try {
      this.list.set(await this.api.listProjects());
      this.failure.set(null);
    } catch (error) {
      this.failure.set(errorMessage(error));
    }
  }
}
