import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { routes } from './app.routes';
import { DbService } from './core/services/db.service';
import { SettingsService } from './core/services/settings.service';
import { SyncService } from './core/sync/sync.service';
import { SessionService } from './core/auth/session.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })),
    // تهيئة قاعدة البيانات قبل ظهور أي شاشة
    // ملاحظة: لازم كل inject() تتعمل قبل أول await، لأن بعد الـ await بنخرج من الـ injection context
    provideAppInitializer(() => {
      const db = inject(DbService).db;
      const sync = inject(SyncService);
      const session = inject(SessionService);
      const settings = inject(SettingsService);
      return (async () => {
        await db.open();
        // الـ hooks لازم تتركّب قبل أي كتابة عشان أي تغيير يتسجل للـ sync
        sync.installHooks();
        // لو فيه login محفوظ: يجهّز الداتا ويبدأ الـ sync. لو مفيش: الـ authGuard هيوديه على /login
        // (دليل الحسابات مابيتعملش قبل الـ login عشان مايتعارضش مع داتا السحابة)
        await session.restore();
        if (!settings.setup().done) await settings.load();
      })();
    }),
  ],
};
