import { inject } from '@angular/core';
import type { CanDeactivateFn, Routes } from '@angular/router';
import { ConfirmService } from './ui/confirm';

/** Pages with editors expose `hasUnsavedChanges`; leaving one with changes asks first. */
interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

const confirmLeave: CanDeactivateFn<HasUnsavedChanges> = (page) =>
  !page.hasUnsavedChanges() ||
  inject(ConfirmService).confirm({
    title: 'Leave without saving?',
    message: 'Your changes to the spec are not saved and will be lost.',
    confirmLabel: 'Leave page',
    tone: 'danger',
  });

export const routes: Routes = [
  {
    path: '',
    title: 'Projects · coding-factory',
    loadComponent: () => import('./pages/projects/projects.page').then((m) => m.ProjectsPage),
  },
  {
    path: 'projects/:id',
    title: 'Project · coding-factory',
    loadComponent: () => import('./pages/project/project.page').then((m) => m.ProjectPage),
  },
  {
    path: 'updates/:id',
    title: 'Update · coding-factory',
    loadComponent: () => import('./pages/update/update.page').then((m) => m.UpdatePage),
    canDeactivate: [confirmLeave],
  },
  {
    path: 'settings',
    title: 'Settings · coding-factory',
    loadComponent: () => import('./pages/settings/settings.page').then((m) => m.SettingsPage),
  },
  { path: '**', redirectTo: '' },
];
