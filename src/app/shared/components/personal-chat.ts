import { Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { PersonalAiService } from '../../core/ai/personal-ai.service';
import { aiErrorMessage } from '../../core/ai/gemini.client';
import { AiAttachment } from '../../core/ai/ai.types';
import { VoiceRecorder, fileToAttachments, recordingToAttachment } from '../../core/ai/media';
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
                <button class="btn btn-sm" style="align-self: flex-start" type="button" (click)="text.set(q); send()">{{ q }}</button>
              }
            }
            @for (m of ai.messages(); track $index) {
              <div class="b" [class.me]="m.role === 'user'" [class.bot]="m.role !== 'user'">
                @if (m.text) {
                  {{ m.text }}
                }
                @if (m.files?.length) {
                  <div class="text-[12px]" style="opacity: 0.85">
                    @for (f of m.files; track $index) {
                      <span>{{ icon(f.kind) }} {{ f.name }}&nbsp;</span>
                    }
                  </div>
                }
              </div>
            }
            @if (ai.learned().length) {
              <div class="text-[11.5px] text-muted">🧠 {{ lang.t('Noted:', 'اتعلمت:') }} {{ ai.learned().join(' · ') }}</div>
            }
            @if (busy()) {
              <div class="b bot text-muted">…</div>
            }
          </div>
          @if (atts().length) {
            <div class="flex flex-wrap gap-1.5 px-2 pt-2 border-t border-line">
              @for (f of atts(); track $index) {
                <div class="flex items-center gap-1 px-2 py-1 rounded-lg text-[12px]" style="background: var(--surface-2)">
                  @if (f.kind === 'image' && f.previewUrl) {
                    <img [src]="f.previewUrl" alt="" style="width: 22px; height: 22px; object-fit: cover; border-radius: 4px" />
                  } @else {
                    <span>{{ icon(f.kind) }}</span>
                  }
                  <span class="truncate" style="max-width: 110px">{{ f.name }}</span>
                  <button class="icon-btn" style="width: 20px; height: 20px" type="button" (click)="removeAtt($index)"><app-icon name="x" [size]="11" /></button>
                </div>
              }
            </div>
          }
          <div class="flex gap-1.5 p-2 border-t border-line items-center">
            <button class="icon-btn" type="button" (click)="fileInput.click()" [disabled]="busy() || recording()" [title]="lang.t('Attach', 'ارفع ملف')"><app-icon name="upload" [size]="17" /></button>
            <input #fileInput type="file" multiple hidden accept="image/*,application/pdf,.txt,.zip,audio/*" (change)="onFiles($any($event.target))" />
            <input
              #box
              class="input flex-1"
              [placeholder]="recording() ? lang.t('Recording… ', 'بيسجّل… ') + timer() : lang.t('Type…', 'اكتب…')"
              [value]="text()"
              (input)="text.set($any($event.target).value)"
              (keydown.enter)="send()"
              (paste)="onPaste($event)"
              [disabled]="busy() || recording()"
            />
            @if (canSend() && !recording()) {
              <button class="btn btn-primary" type="button" (click)="send()" [disabled]="busy()"><app-icon name="send" [size]="15" /></button>
            } @else {
              <button class="btn" [class.btn-danger]="recording()" style="min-width: 42px" type="button" (click)="toggleRecord()" [disabled]="busy()">{{ recording() ? '⏹' : '🎙' }}</button>
            }
          </div>
          @if (error()) {
            <div class="text-[12px] px-3 pb-2" style="color: var(--danger)">{{ error() }}</div>
          }
        </div>
      }
    }
  `,
})
export class PersonalChat implements OnDestroy {
  protected readonly lang = inject(LanguageService);
  protected readonly ai = inject(PersonalAiService);
  private readonly router = inject(Router);
  private readonly msgs = viewChild<ElementRef<HTMLElement>>('msgs');
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly text = signal('');
  protected readonly error = signal('');
  protected readonly atts = signal<AiAttachment[]>([]);
  protected readonly recording = signal(false);
  private readonly seconds = signal(0);
  protected readonly timer = computed(() => Math.floor(this.seconds() / 60) + ':' + String(this.seconds() % 60).padStart(2, '0'));
  protected readonly canSend = computed(() => !!this.text().trim() || this.atts().length > 0);
  private recorder = new VoiceRecorder();
  private tick: any;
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

  ngOnDestroy(): void {
    this.recorder.cancel();
    clearInterval(this.tick);
  }

  protected icon(kind: AiAttachment['kind']): string {
    return kind === 'audio' ? '🎙' : kind === 'pdf' ? '📄' : kind === 'image' ? '🖼' : '💬';
  }

  protected removeAtt(i: number): void {
    this.atts.update((l) => l.filter((_, idx) => idx !== i));
  }

  protected async onFiles(el: HTMLInputElement): Promise<void> {
    const files = Array.from(el.files || []);
    el.value = '';
    await this.readFiles(files);
  }

  protected async onPaste(e: ClipboardEvent): Promise<void> {
    const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    await this.readFiles(files);
  }

  private async readFiles(files: File[]): Promise<void> {
    this.error.set('');
    for (const f of files) {
      try {
        const list = await fileToAttachments(f);
        this.atts.update((l) => [...l, ...list]);
      } catch (e: any) {
        this.error.set(String(e?.message || e));
      }
    }
  }

  protected async toggleRecord(): Promise<void> {
    if (this.recording()) {
      clearInterval(this.tick);
      this.recording.set(false);
      try {
        const blob = await this.recorder.stop();
        if (!blob.size) return;
        const att = await recordingToAttachment(blob);
        this.atts.update((l) => [...l, att]);
        // الفويس لوحده يتبعت على طول (زي واتساب)
        if (!this.text().trim() && this.atts().length === 1) await this.send();
      } catch (e: any) {
        this.error.set(this.lang.t('Could not process the recording: ', 'مقدرناش نجهّز التسجيل: ') + (e?.message || e));
      }
      return;
    }
    try {
      await this.recorder.start();
      this.seconds.set(0);
      this.recording.set(true);
      this.tick = setInterval(() => {
        this.seconds.update((s) => s + 1);
        if (this.seconds() >= 90) void this.toggleRecord();
      }, 1000);
    } catch {
      this.error.set(this.lang.t('Microphone permission denied or not available.', 'مفيش إذن للمايك أو المايك مش متاح.'));
    }
  }

  protected async send(): Promise<void> {
    const q = this.text();
    const atts = this.atts();
    if ((!q.trim() && !atts.length) || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.text.set('');
    this.atts.set([]);
    this.scroll();
    try {
      await this.ai.ask(q, atts);
    } catch (e) {
      this.text.set(q);
      this.atts.set(atts);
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
