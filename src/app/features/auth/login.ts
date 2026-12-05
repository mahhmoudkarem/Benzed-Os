import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ThemeService } from '../../core/services/theme.service';
import { SessionService } from '../../core/auth/session.service';
import { Icon } from '../../shared/components/icon';
import { BrandLogo } from '../../shared/components/brand-logo';
import { ConfirmDialog } from '../../shared/components/confirm-dialog';

@Component({
  selector: 'app-login',
  imports: [Icon, BrandLogo, ConfirmDialog],
  template: `
    <div class="min-h-screen flex items-center justify-center p-4">
      <form class="card w-full" style="max-width: 420px" (submit)="submit($event)">
        <div class="flex items-center justify-between p-5 border-b border-line">
          <div class="flex items-center gap-3">
            <app-brand-logo [size]="46" />
            <div>
              <div class="font-bold text-lg leading-tight">BENZED OS</div>
              <div class="text-muted text-xs">{{ lang.t('Sign in', 'تسجيل الدخول') }}</div>
            </div>
          </div>
          <div class="flex gap-1">
            <button class="btn btn-sm" type="button" (click)="lang.toggle()"><app-icon name="globe" [size]="14" /> {{ lang.isArabic() ? 'English' : 'العربية' }}</button>
            <button class="icon-btn" type="button" (click)="theme.toggle()"><app-icon [name]="theme.theme() === 'dark' ? 'sun' : 'moon'" /></button>
          </div>
        </div>
        <div class="p-5 flex flex-col gap-4">
          <div>
            <label class="label" for="u">{{ lang.t('Username', 'اسم المستخدم') }}</label>
            <input id="u" class="input" autocomplete="username" autocapitalize="none" dir="ltr" [value]="username()" (input)="username.set($any($event.target).value)" />
          </div>
          <div>
            <label class="label" for="p">{{ lang.t('Password', 'كلمة المرور') }}</label>
            <input id="p" class="input" type="password" autocomplete="current-password" dir="ltr" [value]="password()" (input)="password.set($any($event.target).value)" />
          </div>
          @if (error()) {
            <div class="text-[13px] p-2.5 rounded-lg" style="background: var(--surface-2); color: var(--danger, #dc2626)">{{ error() }}</div>
          }
          @if (busy()) {
            <div class="text-[12px] text-muted">{{ lang.t('Signing in and syncing your data…', 'بنسجّل الدخول وبنزامن الداتا…') }}</div>
          }
          <button class="btn btn-primary w-full" type="submit" [disabled]="busy() || !username() || !password()">
            {{ lang.t('Sign in', 'دخول') }}
          </button>
        </div>
      </form>
    </div>
    <app-confirm-dialog />
  `,
})
export class Login {
  protected readonly lang = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  async submit(e: Event): Promise<void> {
    e.preventDefault();
    if (this.busy()) return;
    if (!navigator.onLine) {
      this.error.set(this.lang.t('You need an internet connection to sign in.', 'محتاج نت عشان تسجّل الدخول.'));
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const ok = await this.session.login(this.username(), this.password());
      if (ok) await this.router.navigateByUrl('/');
    } catch (err: any) {
      const msg = errorText(err);
      this.error.set(
        /invalid login credentials/i.test(msg)
          ? this.lang.t('Wrong username or password.', 'اسم المستخدم أو كلمة المرور غلط.')
          : this.lang.t('Could not sign in: ', 'مقدرناش نسجّل الدخول: ') + msg,
      );
    } finally {
      this.busy.set(false);
    }
  }
}

/** أخطاء Supabase ساعات بتبقى object من غير message */
function errorText(err: any): string {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  const parts = [err.message, err.details, err.hint, err.code ? 'code: ' + err.code : '', err.status ? 'status: ' + err.status : ''].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
