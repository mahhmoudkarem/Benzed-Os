import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ThemeService } from '../../core/services/theme.service';
import { SettingsService } from '../../core/services/settings.service';
import { BackupService } from '../../core/services/backup.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { ToastService } from '../../core/services/toast.service';
import { APP_CONFIG } from '../../core/config/app-config';
import { PageHeader } from '../../shared/components/page-header';
import { Icon } from '../../shared/components/icon';
import { CompanyProfile, CompanyProfileService, DEFAULT_LOGO } from '../../core/services/company-profile.service';
import { PERSONAL_KEYS } from '../../core/ai/personal-ai.service';
import { GeminiClient, aiErrorMessage } from '../../core/ai/gemini.client';

@Component({
  selector: 'app-settings-page',
  imports: [PageHeader, Icon],
  template: `
    <app-page-header [title]="lang.t('Settings', 'الإعدادات')" />
    <div class="grid gap-3 grid-cols-1 lg:grid-cols-2">
      <div class="card card-pad flex flex-col gap-3">
        <div class="card-title">{{ lang.t('General', 'عام') }}</div>
        <div><label class="label">{{ lang.t('Company name', 'اسم الشركة') }}</label>
          <div class="flex gap-2"><input class="input" [value]="company()" (input)="company.set($any($event.target).value)" /><button class="btn btn-primary" type="button" (click)="saveCompany()">{{ lang.t('Save', 'حفظ') }}</button></div></div>
        <div><label class="label">{{ lang.t('Language', 'اللغة') }}</label>
          <div class="flex gap-2"><button class="btn" [class.btn-primary]="!lang.isArabic()" type="button" (click)="lang.set('en')">English (LTR)</button><button class="btn" [class.btn-primary]="lang.isArabic()" type="button" (click)="lang.set('ar')">العربية (RTL)</button></div></div>
        <div><label class="label">{{ lang.t('Theme', 'المظهر') }}</label>
          <div class="flex gap-2"><button class="btn" [class.btn-primary]="theme.theme() === 'light'" type="button" (click)="setTheme('light')">{{ lang.t('Light', 'فاتح') }}</button><button class="btn" [class.btn-primary]="theme.theme() === 'dark'" type="button" (click)="setTheme('dark')">{{ lang.t('Dark', 'داكن') }}</button></div></div>
      </div>
      <div class="card card-pad flex flex-col gap-2 text-[13px]">
        <div class="card-title">{{ lang.t('System information', 'معلومات النظام') }}</div>
        <div class="flex justify-between"><span class="text-muted">{{ lang.t('Application', 'التطبيق') }}</span><b>{{ cfg.name }} {{ cfg.appVersion }}</b></div>
        <div class="flex justify-between"><span class="text-muted">{{ lang.t('Company', 'الشركة') }}</span><b>{{ cfg.company }}</b></div>
        <div class="flex justify-between"><span class="text-muted">{{ lang.t('Currency', 'العملة') }}</span><b>{{ cfg.currency }}</b></div>
        <div class="flex justify-between"><span class="text-muted">{{ lang.t('Timezone', 'المنطقة الزمنية') }}</span><b>{{ cfg.timezone }}</b></div>
        <div class="flex justify-between"><span class="text-muted">{{ lang.t('Database', 'قاعدة البيانات') }}</span><b>IndexedDB (Dexie) v{{ cfg.dbVersion }}</b></div>
        <div class="text-muted text-[12px] mt-2">{{ lang.t('Data is stored on this device and synced to the cloud (Supabase) for your other devices.', 'البيانات محفوظة على الجهاز ومتزامنة مع السحابة (Supabase) عشان تظهر على أجهزتك التانية.') }}</div>
      </div>
      <div class="card card-pad flex flex-col gap-3 lg:col-span-2">
        <div class="card-title">✨ {{ lang.t('AI assistant (Gemini)', 'المساعد الذكي (Gemini)') }}</div>
        <p class="m-0 text-muted text-[13px]">
          {{ lang.t('The Gemini key lives in Vercel → Settings → Environment Variables (GEMINI_API_KEY). It never reaches the browser.', 'مفتاح Gemini متخزن في Vercel ← Settings ← Environment Variables باسم GEMINI_API_KEY، ومابيوصلش للمتصفح خالص.') }}
        </p>
        <div class="flex gap-2 flex-wrap items-center">
          <button class="btn" type="button" (click)="testAi()" [disabled]="aiBusy()">{{ aiBusy() ? lang.t('Testing…', 'بيجرّب…') : lang.t('Test connection', 'جرّب الاتصال') }}</button>
          @if (aiStatus()) {
            <span class="text-[13px]">{{ aiStatus() }}</span>
          }
        </div>
      </div>
      <div class="card card-pad flex flex-col gap-3">
        <div class="card-title">🧾 {{ lang.t('Invoice details', 'بيانات الفاتورة') }}</div>
        <div class="flex items-center gap-3">
          <img [src]="profile().logo || defaultLogo" alt="" style="width: 56px; height: 56px; object-fit: contain; border-radius: 10px; background: #fff; padding: 4px" />
          <div class="flex gap-2 flex-wrap">
            <button class="btn btn-sm" type="button" (click)="logoInput.click()">{{ lang.t('Change logo', 'غيّر اللوجو') }}</button>
            @if (profile().logo) {
              <button class="btn btn-sm btn-ghost" type="button" (click)="setProfile('logo', '')">{{ lang.t('Default', 'الافتراضي') }}</button>
            }
          </div>
          <input #logoInput type="file" accept="image/*" hidden (change)="onLogo($any($event.target))" />
        </div>
        <div><label class="label">{{ lang.t('Name on invoice', 'الاسم على الفاتورة') }}</label><input class="input" [value]="profile().name" (input)="setProfile('name', $any($event.target).value)" /></div>
        <div><label class="label">{{ lang.t('Phone / WhatsApp', 'التليفون / واتساب') }}</label><input class="input" dir="ltr" [value]="profile().phone" (input)="setProfile('phone', $any($event.target).value)" /></div>
        <div><label class="label">{{ lang.t('Address', 'العنوان') }}</label><input class="input" [value]="profile().address" (input)="setProfile('address', $any($event.target).value)" /></div>
        <div><label class="label">{{ lang.t('Footer line (payment info / thanks)', 'سطر آخر الفاتورة (طرق الدفع / شكر)') }}</label><input class="input" [placeholder]="lang.t('e.g. InstaPay: 01xxxxxxxxx', 'مثلًا: إنستاباي 01xxxxxxxxx')" [value]="profile().footer" (input)="setProfile('footer', $any($event.target).value)" /></div>
        <div><button class="btn btn-primary" type="button" (click)="saveProfile()">{{ lang.t('Save', 'حفظ') }}</button></div>
      </div>
      <div class="card card-pad flex flex-col gap-3">
        <div class="card-title">💬 {{ lang.t('Personal assistant', 'المساعد الشخصي') }}</div>
        <div>
          <label class="label">{{ lang.t('About me', 'عني') }}</label>
          <textarea class="textarea" rows="4" [placeholder]="lang.t('e.g. I don’t eat seafood, I drink coffee without sugar, I go to the gym at night…', 'مثلًا: مش باكل سي فود، بشرب القهوة من غير سكر، بروح الجيم بالليل…')" [value]="about()" (input)="about.set($any($event.target).value)"></textarea>
        </div>
        <div><button class="btn btn-primary" type="button" (click)="saveAbout()">{{ lang.t('Save', 'حفظ') }}</button></div>
        <div>
          <div class="label">{{ lang.t('What it learned from the chat', 'اللي اتعلمه من الشات') }}</div>
          @for (m of memory(); track $index) {
            <div class="flex items-center justify-between gap-2 text-[13px] py-1 border-b border-line">
              <span>{{ m }}</span>
              <button class="icon-btn" style="width: 26px; height: 26px" type="button" (click)="forget($index)"><app-icon name="x" [size]="13" /></button>
            </div>
          } @empty {
            <div class="text-[12.5px] text-muted">{{ lang.t('Nothing yet.', 'لسه مفيش.') }}</div>
          }
        </div>
      </div>
      <div class="card card-pad lg:col-span-2" style="border-color: var(--danger)">
        <div class="card-title" style="color: var(--danger)">{{ lang.t('Danger zone', 'منطقة الخطر') }}</div>
        <p class="text-muted text-[13px]">{{ lang.t('Erase ALL data on this device (clients, accounting, reports…) and return to first-time setup. Download a backup first.', 'مسح كل البيانات على هذا الجهاز (العملاء والمحاسبة والتقارير…) والعودة للإعداد الأولي. حمّل نسخة احتياطية أولًا.') }}</p>
        <div class="flex gap-2">
          <button class="btn" type="button" (click)="backupNow()">{{ lang.t('Download backup first', 'تنزيل نسخة احتياطية أولًا') }}</button>
          <button class="btn btn-danger" type="button" (click)="reset()">{{ lang.t('Erase all data…', 'مسح كل البيانات…') }}</button>
        </div>
      </div>
    </div>
  `,
})
export class SettingsPage implements OnInit {
  protected readonly lang = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  private readonly settings = inject(SettingsService);
  private readonly backup = inject(BackupService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly cfg = APP_CONFIG;
  protected readonly company = signal(this.settings.setup().companyName);
  private readonly gemini = inject(GeminiClient);
  private readonly profiles = inject(CompanyProfileService);
  protected readonly defaultLogo = DEFAULT_LOGO;
  protected readonly profile = signal<CompanyProfile>({ name: '', phone: '', address: '', logo: '', footer: '' });
  protected readonly about = signal('');
  protected readonly memory = signal<string[]>([]);

  async ngOnInit(): Promise<void> {
    this.profile.set(await this.profiles.get());
    this.about.set(await this.settings.get<string>(PERSONAL_KEYS.about, ''));
    this.memory.set(await this.settings.get<string[]>(PERSONAL_KEYS.memory, []));
  }

  protected setProfile(key: keyof CompanyProfile, v: string): void {
    this.profile.update((p) => ({ ...p, [key]: v }));
  }

  protected async onLogo(el: HTMLInputElement): Promise<void> {
    const f = el.files?.[0];
    el.value = '';
    if (!f) return;
    try {
      this.setProfile('logo', await this.profiles.logoFromFile(f));
      await this.saveProfile();
    } catch (e: any) {
      this.toast.error(String(e?.message || e));
    }
  }

  protected async saveProfile(): Promise<void> {
    await this.profiles.save(this.profile());
    this.toast.success(this.lang.t('Saved', 'تم الحفظ'));
  }

  protected async saveAbout(): Promise<void> {
    await this.settings.set(PERSONAL_KEYS.about, this.about().trim());
    this.toast.success(this.lang.t('Saved', 'تم الحفظ'));
  }

  protected async forget(i: number): Promise<void> {
    const next = this.memory().filter((_, idx) => idx !== i);
    this.memory.set(next);
    await this.settings.set(PERSONAL_KEYS.memory, next);
  }
  protected readonly aiBusy = signal(false);
  protected readonly aiStatus = signal('');

  protected async testAi(): Promise<void> {
    this.aiBusy.set(true);
    this.aiStatus.set('');
    try {
      const model = await this.gemini.test();
      this.aiStatus.set('✓ ' + this.lang.t('Connected', 'شغال') + (model ? ' · ' + model : ''));
    } catch (e: any) {
      this.aiStatus.set('✗ ' + aiErrorMessage(e, (en, ar) => this.lang.t(en, ar)));
    } finally {
      this.aiBusy.set(false);
    }
  }

  protected setTheme(t: 'light' | 'dark'): void {
    if (this.theme.theme() !== t) this.theme.toggle();
  }

  protected async saveCompany(): Promise<void> {
    const name = this.company().trim();
    if (!name) return void this.toast.warning(this.lang.t('Company name is required', 'اسم الشركة مطلوب'));
    await this.settings.saveSetup({ ...this.settings.setup(), companyName: name });
    this.toast.success(this.lang.t('Saved', 'تم الحفظ'));
  }

  protected async backupNow(): Promise<void> {
    try {
      await this.backup.exportAndDownload();
    } catch (e: any) {
      this.toast.error(String(e?.message || e));
    }
  }

  protected async reset(): Promise<void> {
    const r = await this.confirm.ask({ titleEn: 'Erase all data', titleAr: 'مسح كل البيانات', messageEn: 'This permanently deletes everything stored on this device. This cannot be undone.', messageAr: 'سيتم حذف كل ما هو مخزّن على هذا الجهاز نهائيًا. لا يمكن التراجع.', danger: true, requireText: 'RESET', confirmEn: 'Erase everything', confirmAr: 'مسح كل شيء' });
    if (!r.ok) return;
    try {
      await this.backup.resetAll();
      this.toast.success(this.lang.t('All data erased', 'تم مسح كل البيانات'));
      await this.router.navigateByUrl('/setup');
    } catch (e: any) {
      this.toast.error(String(e?.message || e));
    }
  }
}
