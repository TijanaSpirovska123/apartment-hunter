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
    // A link to share with someone who should create an account: the same page, opened on "Create an account".
    path: 'sign-up',
    canActivate: [signedOutGuard],
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
    title: 'Create an account · Apartment Hunter',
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
  {
    path: 'searches',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/searches/searches').then((m) => m.SearchesPage),
    title: 'Searches · Apartment Hunter',
  },
  {
    path: 'searches/new',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/search-edit/search-edit').then((m) => m.SearchEditPage),
    title: 'New search · Apartment Hunter',
  },
  {
    path: 'searches/:id',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/search-edit/search-edit').then((m) => m.SearchEditPage),
    title: 'Edit search · Apartment Hunter',
  },
  {
    path: 'portals',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/portals/portals').then((m) => m.PortalsPage),
    title: 'Portal accounts · Apartment Hunter',
  },
  {
    path: 'matches',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/matches/matches').then((m) => m.MatchesPage),
    title: 'Found flats · Apartment Hunter',
  },
  {
    path: 'favorites',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/favorites/favorites').then((m) => m.FavoritesPage),
    title: 'Favorites · Apartment Hunter',
  },
  {
    path: 'applications',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/applications/applications').then((m) => m.ApplicationsPage),
    title: 'Applications · Apartment Hunter',
  },
  {
    path: 'notifications',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/notifications/notifications').then((m) => m.NotificationsPage),
    title: 'Notifications · Apartment Hunter',
  },
  { path: '**', redirectTo: '' },
];
