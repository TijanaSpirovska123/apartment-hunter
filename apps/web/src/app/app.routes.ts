import { Routes } from '@angular/router';
import { signedInGuard, signedOutGuard } from './core/auth.guards';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [signedOutGuard],
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
    title: 'Sign in · Apartment Hunter',
  },
  {
    path: '',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/home/home').then((m) => m.Home),
    title: 'Apartment Hunter',
  },
  {
    path: 'profile',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/profile/profile').then((m) => m.ProfilePage),
    title: 'Profile · Apartment Hunter',
  },
  { path: '**', redirectTo: '' },
];
