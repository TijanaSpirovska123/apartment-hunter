import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthService } from './auth.service';

/** Pages behind the login. */
export const signedInGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(AuthService).isSignedIn()) ? true : router.parseUrl('/login');
};

/** The login page: a signed-in owner goes straight to the app. */
export const signedOutGuard: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(AuthService).isSignedIn()) ? router.parseUrl('/') : true;
};
