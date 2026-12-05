import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { PersonalAiService } from '../../core/ai/personal-ai.service';
import { aiErrorMessage } from '../../core/ai/gemini.client';
import { Icon } from './icon';

/** زرار عائم في كل الصفحات بيفتح شات صغير مع المساعد الشخصي */
@Component({
  selector: 'app-personal-chat',
  imports: [Icon],
  styles: [
    `
      .fab { position: fixed; bottom: 18px; inset-inline-end: 18px; z-index: 40; width: 52px; height: 52px; border-radius: 50%; border: 0; background: var(--primary); color: #fff; font-size: 22px; box-shadow: 0 6px 20px rgba(0,0,0,.25); cursor: pointer; }
      .panel { position: fixed; bottom: 18px; inset-inline-end: 18px; z-index: 41; width: min(380px, calc(100vw - 24px)); height: min(560px, calc(100dvh - 90px)); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 12px 40px rgba(0,0,0,.3); overflow: hidden; }
      .msgs { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
      .b { max-width: 88%; padding: 8px 11px; border-radius: 13px; font-size: 14px; line-height: 1.6; white-space: pre-line; }
      .me { align-self: flex-end; background: var(--primary); color: #fff; }
      .bot { align-self: flex-start; background: var(--surface-2); }
      @media (max-width: 640px) { .panel { inset-inline-end: 12px; bottom: 12px; } }
    `,
  ],
  template: `
    @if (visible()) {
      @if (!open()) {
        <button class="fab" type="button" (click)="toggle()" [title]="lang.t('Personal assistant', 'المساعد الشخصي')">💬</button>
      } @else {
        <div class="panel">
          <div class="flex items-center justify-between px-3 py-2.5 border-b border-line">
            <div class="font-semibold text-[14px]">💬 {{ lang.t('Personal assistant', 'المساعد الشخصي') }}</div>
            <div class="flex gap-1">
              @if (ai.messages().length) {
                <button class="btn btn-sm btn-ghost" type="button" (click)="ai.clear()">{{ lang.t('Clear', 'مسح') }}</button>
              }
              <button class="icon-btn" type="button" (click)="toggle()"><app-icon name="x" [size]="16" /></button>
            </div>
          </div>
          <div class="msgs" #msgs>
            @if (!ai.messages().length) {
              <div class="text-[13px] text-muted">{{ lang.t('Ask me anything — food, drinks, your day…', 'اسألني أي حاجة — آكل إيه، أشرب إيه، يومك…') }}</div>
              @for (q of quick(); track $index) {
                <button class="btn btn-sm" style="align-self: flex-start" type="button" (click)="send(q)">{{ q }}</button>
              }
            }
            @for (m of ai.messages(); track $index) {
              <div class="b" [class.me]="m.role === 'user'" [class.bot]="m.role !== 'user'">{{ m.text }}</div>
            }
            @if (ai.learned().length) {
              <div class="text-[11.5px] text-muted">🧠 {{ lang.t('Noted:', 'اتعلمت:') }} {{ ai.learned().join(' · ') }}</div>
            }
            @if (busy()) {
              <div class="b bot text-muted">…</div>
            }
          </div>
          <div class="flex gap-1.5 p-2 border-t border-line">
            <input #box class="input flex-1" [placeholder]="lang.t('Type…', 'اكتب…')" [value]="text()" (input)="text.set($any($event.target).value)" (keydown.enter)="send(text())" [disabled]="busy()" />
            <button class="btn btn-primary" type="button" (click)="send(text())" [disabled]="busy() || !text().trim()"><app-icon name="send" [size]="15" /></button>
          </div>
          @if (error()) {
            <div class="text-[12px] px-3 pb-2" style="color: var(--danger)">{{ error() }}</div>
          }
        </div>
      }
    }
  `,
})
export class PersonalChat {
  protected readonly lang = inject(LanguageService);
  protected readonly ai = inject(PersonalAiService);
  private readonly router = inject(Router);
  private readonly msgs = viewChild<ElementRef<HTMLElement>>('msgs');
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly text = signal('');
  protected readonly error = signal('');
  private readonly url = signal(this.router.url);
  /** مش بيظهر في صفحة مساعد الشغل عشان مايغطيش على الكتابة */
  protected readonly visible = computed(() => !this.url().startsWith('/assistant'));

  constructor() {
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd) this.url.set(e.urlAfterRedirects);
    });
  }

  protected quick(): string[] {
    return this.lang.isArabic() ? ['آكل إيه النهارده؟', 'أشرب إيه دلوقتي؟', 'أبدأ يومي بإيه؟'] : ['What should I eat today?', 'What should I drink now?', 'How should I start my day?'];
  }

  protected toggle(): void {
    this.open.update((v) => !v);
    if (this.open()) this.scroll(true);
  }

  protected async send(q: string): Promise<void> {
    if (!q.trim() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.text.set('');
    this.scroll();
    try {
      await this.ai.ask(q);
    } catch (e) {
      this.text.set(q);
      this.error.set(aiErrorMessage(e, (en, ar) => this.lang.t(en, ar)));
    } finally {
      this.busy.set(false);
      this.scroll(true);
    }
  }

  private scroll(focus = false): void {
    setTimeout(() => {
      const el = this.msgs()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
      if (focus && matchMedia('(pointer: fine)').matches) this.box()?.nativeElement.focus();
    }, 30);
  }
}
