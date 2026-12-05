import { Injectable, effect, inject, untracked } from '@angular/core';
import { AuthService } from './auth.service';
import { SyncService } from '../sync/sync.service';
import { SeedService } from '../services/seed.service';
import { SettingsService } from '../services/settings.service';
import { ConfirmService } from '../services/confirm.service';

/**
 * بيرتّب خطوات الدخول والخروج:
 * login → أول sync → تجهيز دليل الحسابات (لو فاضي) → تحميل الإعدادات → sync تلقائي
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly auth = inject(AuthService);
  private readonly sync = inject(SyncService);
  private readonly seed = inject(SeedService);
  private readonly settings = inject(SettingsService);
  private readonly confirm = inject(ConfirmService);

  constructor() {
    // لو الإعدادات (زي حالة الإعداد الأولي أو هدف الربح) اتغيرت من جهاز تاني نعيد تحميلها
    effect(() => {
      this.sync.remoteRevision();
      const tables = untracked(() => this.sync.remoteTables());
      if (tables.includes('settings')) void this.settings.load();
    });
  }

  /** بيتنده في الـ app initializer: لو فيه session محفوظة نكمّل من غير login */
  async restore(): Promise<void> {
    await this.auth.init();
    const user = this.auth.user();
    if (!user) return;
    if (!this.sync.isInitialized(user.id)) {
      // الجهاز مكملش أول sync قبل كده → يدخل تاني من صفحة الـ login
      await this.auth.signOut();
      return;
    }
    await this.seed.ensureAccounts();
    await this.settings.load();
    this.sync.start(user.id); // في الخلفية، الشاشة تفتح فورًا من الداتا المحلية
  }

  /** بيرجّع false لو المستخدم لغى (اختار مايكملش) */
  async login(username: string, password: string): Promise<boolean> {
    const user = await this.auth.signIn(username, password);
    try {
      const ok = await this.sync.initialSync(user.id, () => this.askWhichData());
      if (!ok) {
        await this.auth.signOut();
        return false;
      }
    } catch (e) {
      await this.auth.signOut();
      throw e;
    }
    await this.seed.ensureAccounts();
    await this.settings.load();
    this.sync.start(user.id);
    return true;
  }

  async logout(): Promise<boolean> {
    const flushed = await this.sync.flush();
    if (!flushed) {
      const ok = await this.confirm.confirm({
        titleEn: 'Unsynced changes',
        titleAr: 'فيه تعديلات لسه ماترفعتش',
        messageEn: 'Some changes on this device have not reached the cloud yet (no internet?). If you log out now they will be lost.',
        messageAr: 'فيه تعديلات على الجهاز ده لسه ماوصلتش للسحابة (ممكن النت فاصل). لو خرجت دلوقتي هتضيع.',
        confirmEn: 'Log out anyway',
        confirmAr: 'اخرج برضه',
        danger: true,
      });
      if (!ok) return false;
    }
    await this.sync.resetDevice();
    await this.auth.signOut();
    await this.settings.load();
    return true;
  }

  /** الجهاز عليه داتا والسحابة عليها داتا: المستخدم يختار */
  private async askWhichData(): Promise<'cloud' | 'device' | 'cancel'> {
    const useCloud = await this.confirm.confirm({
      titleEn: 'Data found on this device and in the cloud',
      titleAr: 'فيه داتا على الجهاز ده وفي السحابة',
      messageEn: 'Use the cloud data on this device?\nThe data currently stored on this device will be replaced by the cloud data.',
      messageAr: 'تستعمل داتا السحابة على الجهاز ده؟\nالداتا الموجودة على الجهاز دلوقتي هتتشال وتتحط مكانها داتا السحابة.',
      confirmEn: 'Use cloud data',
      confirmAr: 'استعمل داتا السحابة',
    });
    if (useCloud) return 'cloud';
    const useDevice = await this.confirm.confirm({
      titleEn: 'Upload this device instead?',
      titleAr: 'ترفع داتا الجهاز ده بدلها؟',
      messageEn: 'This REPLACES all cloud data with the data on this device. Your other devices will get this device’s data.',
      messageAr: 'ده هيمسح كل داتا السحابة ويحط مكانها داتا الجهاز ده، والأجهزة التانية هتاخد داتا الجهاز ده.',
      confirmEn: 'Replace cloud data',
      confirmAr: 'استبدل داتا السحابة',
      danger: true,
      requireText: 'REPLACE',
    });
    return useDevice ? 'device' : 'cancel';
  }
}
