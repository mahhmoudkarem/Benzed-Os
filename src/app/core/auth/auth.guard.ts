import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** أي صفحة جوه السيستم محتاجة login */
export const authGuard: CanActivateFn = () => {
  return inject(AuthService).user() ? true : inject(Router).createUrlTree(['/login']);
};

/** صفحة الـ login نفسها: لو داخل خلاص نوديه على السيستم */
export const guestGuard: CanActivateFn = () => {
  return inject(AuthService).user() ? inject(Router).createUrlTree(['/']) : true;
};
