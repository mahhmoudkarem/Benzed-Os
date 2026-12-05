import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ThemeService } from '../../core/services/theme.service';
import { NotificationService } from '../../core/services/notification.service';
import { BackgroundService } from '../../core/services/background.service';
import { SettingsService } from '../../core/services/settings.service';
import { SyncService } from '../../core/sync/sync.service';
import { SessionService } from '../../core/auth/session.service';
import { AuthService } from '../../core/auth/auth.service';
import { Icon } from '../../shared/components/icon';
import { Breadcrumb } from '../../shared/components/breadcrumb';
import { ToastHost } from '../../shared/components/toast-host';
import { ConfirmDialog } from '../../shared/components/confirm-dialog';
import { BrandLogo } from '../../shared/components/brand-logo';
import { PersonalChat } from '../../shared/components/personal-chat';

interface NavItem {
  path: string;
  icon: string;
  en: string;
  ar: string;
  exact?: boolean;
}
interface NavGroup {
  en: string;
  ar: string;
  items: NavItem[];
}

@Component({
  selector: 'app-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, Breadcrumb, ToastHost, ConfirmDialog, BrandLogo, PersonalChat],
  template: `
    <div class="flex h-screen overflow-hidden">
      @if (menuOpen()) {
        <div class="fixed inset-0 z-40 lg:hidden" style="background: rgba(10,13,30,.5)" (click)="menuOpen.set(false)"></div>
      }
      <aside
        class="fixed lg:static lg:translate-x-0 z-50 top-0 bottom-0 start-0 w-64 flex-shrink-0 flex flex-col bg-surface border-e border-line transition-transform duration-200"
        [class.-translate-x-full]="!menuOpen() && !lang.isArabic()"
        [class.translate-x-full]="!menuOpen() && lang.isArabic()"
      >
        <div class="flex items-center gap-2.5 px-4 h-16 border-b border-line">
          <app-brand-logo [size]="38" />
          <div class="leading-tight">
            <div class="font-bold text-[15px]">BENZED OS</div>
            <div class="text-[11px] text-muted">{{ settings.setup().companyName || 'BENZED X Marketing' }}</div>
          </div>
        </div>
        <nav class="flex-1 overflow-y-auto p-3">
          @for (g of groups; track g.en) {
            <div class="nav-group">{{ lang.t(g.en, g.ar) }}</div>
            @for (i of g.items; track i.path) {
              <a class="nav-link" [routerLink]="i.path" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: !!i.exact }">
                <app-icon [name]="i.icon" [size]="17" />
                <span class="flex-1">{{ lang.t(i.en, i.ar) }}</span>
                @if (i.path === '/notifications' && notify.unread() > 0) {
                  <span class="badge badge-red">{{ notify.unread() }}</span>
                }
              </a>
            }
          }
        </nav>
        <div class="p-3 border-t border-line text-[11px] text-muted flex flex-col gap-1.5">
          <div class="flex items-center gap-1.5">
            <span class="inline-block w-2 h-2 rounded-full" [style.background]="syncColor()"></span>
            <span>{{ syncLabel() }}</span>
            @if (sync.pending() > 0) {
              <span>· {{ sync.pending() }} {{ lang.t('pending', 'مستني الرفع') }}</span>
            }
          </div>
          <div class="truncate" dir="ltr" [style.text-align]="lang.isArabic() ? 'right' : 'left'">{{ auth.user()?.email }}</div>
          <button class="btn btn-sm w-full" type="button" (click)="logout()">{{ lang.t('Log out', 'تسجيل الخروج') }}</button>
        </div>
      </aside>

      <div class="flex-1 flex flex-col min-w-0">
        <header class="h-16 flex items-center gap-3 px-4 bg-surface border-b border-line flex-shrink-0">
          <button class="icon-btn lg:hidden" type="button" (click)="menuOpen.set(true)" aria-label="Menu"><app-icon name="menu" /></button>
          <app-breadcrumb />
          <div class="flex-1"></div>
          <a class="btn btn-sm btn-primary" routerLink="/assistant" [title]="lang.t('AI assistant', 'المساعد الذكي')">
            <app-icon name="spark" [size]="15" /><span class="hidden sm:inline">{{ lang.t('Assistant', 'المساعد') }}</span>
          </a>
          <button class="icon-btn" type="button" (click)="sync.syncNow()" [title]="lang.t('Sync now', 'زامن دلوقتي') + ' · ' + syncLabel()">
            <span [class.animate-spin]="sync.status() === 'syncing'" class="inline-flex"><app-icon name="refresh" /></span>
            <span class="absolute top-1 end-1 w-2 h-2 rounded-full" [style.background]="syncColor()"></span>
          </button>
          <button class="btn btn-sm" type="button" (click)="lang.toggle()" [title]="lang.t('Switch language', 'تغيير اللغة')">
            <app-icon name="globe" [size]="15" /> {{ lang.isArabic() ? 'English' : 'العربية' }}
          </button>
          <button class="icon-btn" type="button" (click)="theme.toggle()" [title]="lang.t('Toggle theme', 'تغيير المظهر')">
            <app-icon [name]="theme.theme() === 'dark' ? 'sun' : 'moon'" />
          </button>
          <a class="icon-btn" routerLink="/notifications" [title]="lang.t('Notifications', 'الإشعارات')">
            <app-icon name="bell" />
            @if (notify.unread() > 0) {
              <span class="absolute -top-0.5 -end-0.5 badge badge-red" style="padding: 0 5px; font-size: 10px">{{ notify.unread() }}</span>
            }
          </a>
        </header>
        <main class="flex-1 overflow-y-auto p-4 md:p-6">
          @if (showRefresh()) {
            <div class="card card-pad mb-3 flex items-center justify-between gap-3 flex-wrap">
              <span class="text-[13px]">{{ lang.t('New data arrived from your other device.', 'فيه داتا جديدة جت من جهازك التاني.') }}</span>
              <button class="btn btn-sm btn-primary" type="button" (click)="reloadView()">{{ lang.t('Refresh page', 'حدّث الصفحة') }}</button>
            </div>
          }
          @if (sync.conflicts().length) {
            <div class="card card-pad mb-3 text-[13px]" style="border-inline-start: 4px solid var(--danger)">
              {{ lang.t('Some records from the cloud were not applied because their number already exists on this device (e.g. the same invoice number created on two devices while offline). Check them:', 'فيه سجلات من السحابة ماتطبقتش لأن رقمها موجود بالفعل على الجهاز (مثلًا نفس رقم الفاتورة اتعمل على جهازين والنت فاصل). راجعها:') }}
              <span dir="ltr"> {{ sync.conflicts().join(', ') }}</span>
            </div>
          }
          <router-outlet />
        </main>
      </div>
    </div>
    <app-personal-chat />
    <app-toast-host />
    <app-confirm-dialog />
  `,
})
export class AppLayout implements OnInit {
  protected readonly lang = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  protected readonly notify = inject(NotificationService);
  protected readonly settings = inject(SettingsService);
  private readonly background = inject(BackgroundService);
  private readonly router = inject(Router);
  protected readonly sync = inject(SyncService);
  protected readonly auth = inject(AuthService);
  private readonly session = inject(SessionService);
  /** رقم آخر تحديث من السحابة الصفحة الحالية شافته */
  private readonly seenRevision = signal(this.sync.remoteRevision());
  protected readonly showRefresh = computed(() => this.sync.remoteRevision() !== this.seenRevision());
  protected readonly syncColor = computed(() => ({ idle: '#16a34a', syncing: '#f59e0b', offline: '#9ca3af', error: '#dc2626' })[this.sync.status()]);
  protected readonly syncLabel = computed(() => {
    const s = this.sync.status();
    if (s === 'syncing') return this.lang.t('Syncing…', 'بيزامن…');
    if (s === 'offline') return this.lang.t('Offline · saved on device', 'أوفلاين · محفوظ على الجهاز');
    if (s === 'error') return this.lang.t('Sync error', 'خطأ في المزامنة');
    return this.lang.t('Synced', 'متزامن');
  });
  protected readonly menuOpen = signal(false);

  protected readonly groups: NavGroup[] = [
    { en: 'Overview', ar: 'نظرة عامة', items: [
        { path: '/dashboard', icon: 'home', en: 'Dashboard', ar: 'لوحة التحكم' },
        { path: '/assistant', icon: 'spark', en: 'AI Assistant', ar: 'المساعد الذكي' },
      ] },
    {
      en: 'Operations',
      ar: 'التشغيل',
      items: [
        { path: '/clients', icon: 'users', en: 'Clients', ar: 'العملاء' },
        { path: '/team', icon: 'user', en: 'Team', ar: 'الفريق' },
        { path: '/projects', icon: 'briefcase', en: 'Projects', ar: 'المشاريع' },
        { path: '/tasks', icon: 'tasks', en: 'Tasks', ar: 'المهام' },
      ],
    },
    {
      en: 'Marketing',
      ar: 'التسويق',
      items: [
        { path: '/packages', icon: 'package', en: 'Monthly Packages', ar: 'الباقات الشهرية' },
        { path: '/content', icon: 'calendar', en: 'Content Calendar', ar: 'تقويم المحتوى' },
        { path: '/social', icon: 'globe', en: 'Social Accounts', ar: 'حسابات السوشيال' },
        { path: '/campaigns', icon: 'target', en: 'Campaigns', ar: 'الحملات' },
      ],
    },
    {
      en: 'Finance',
      ar: 'المالية',
      items: [
        { path: '/accounting', icon: 'dollar', en: 'Accounting', ar: 'المحاسبة', exact: true },
        { path: '/accounting/invoices', icon: 'file', en: 'Invoices', ar: 'الفواتير' },
        { path: '/accounting/payments', icon: 'wallet', en: 'Payments', ar: 'المدفوعات' },
        { path: '/accounting/transactions', icon: 'trend', en: 'Income & Expenses', ar: 'الإيرادات والمصروفات' },
        { path: '/accounting/capital', icon: 'layers', en: 'Capital', ar: 'رأس المال' },
        { path: '/accounting/assets', icon: 'cpu', en: 'Assets', ar: 'الأصول' },
        { path: '/accounting/journal', icon: 'book', en: 'Journal', ar: 'دفتر اليومية' },
        { path: '/accounting/chart', icon: 'list', en: 'Chart of Accounts', ar: 'دليل الحسابات' },
        { path: '/accounting/reports', icon: 'bar', en: 'Financial Reports', ar: 'التقارير المالية' },
        { path: '/intelligence', icon: 'spark', en: 'Financial Intelligence', ar: 'الذكاء المالي' },
      ],
    },
    {
      en: 'System',
      ar: 'النظام',
      items: [
        { path: '/reports', icon: 'download', en: 'Daily Reports', ar: 'التقارير اليومية' },
        { path: '/notifications', icon: 'bell', en: 'Notifications', ar: 'الإشعارات' },
        { path: '/activity', icon: 'clock', en: 'Activity History', ar: 'سجل النشاط' },
        { path: '/backup', icon: 'database', en: 'Backup & Restore', ar: 'النسخ الاحتياطي' },
        { path: '/settings', icon: 'sliders', en: 'Settings', ar: 'الإعدادات' },
      ],
    },
  ];

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) {
        this.menuOpen.set(false);
        // أي صفحة بتتفتح بتقرا أحدث داتا، فمش محتاجين زرار التحديث
        this.seenRevision.set(this.sync.remoteRevision());
      }
    });
  }

  ngOnInit(): void {
    void this.notify.refreshCount();
    this.background.start();
  }

  /** بيعيد فتح الصفحة الحالية عشان تقرا الداتا الجديدة */
  async reloadView(): Promise<void> {
    const url = this.router.url;
    const tmp = url.startsWith('/settings') ? '/dashboard' : '/settings';
    await this.router.navigateByUrl(tmp, { skipLocationChange: true });
    await this.router.navigateByUrl(url);
  }

  async logout(): Promise<void> {
    if (await this.session.logout()) await this.router.navigateByUrl('/login');
  }

  @HostListener('window:resize')
  onResize(): void {
    if (window.innerWidth >= 1024) this.menuOpen.set(false);
  }
}
