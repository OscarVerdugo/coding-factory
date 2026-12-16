import type { Routes } from '@angular/router';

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
    path: 'settings',
    title: 'Settings · coding-factory',
    loadComponent: () => import('./pages/settings/settings.page').then((m) => m.SettingsPage),
  },
  { path: '**', redirectTo: '' },
];
