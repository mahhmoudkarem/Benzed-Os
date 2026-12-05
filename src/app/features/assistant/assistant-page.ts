import { AfterViewInit, Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ToastService } from '../../core/services/toast.service';
import { DbService } from '../../core/services/db.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { AiService } from '../../core/ai/ai.service';
import { AiAttachment, AiPlan, ChatMsg } from '../../core/ai/ai.types';
import { aiErrorMessage } from '../../core/ai/gemini.client';
import { VoiceRecorder, fileToAttachments, recordingToAttachment } from '../../core/ai/media';
import { Icon } from '../../shared/components/icon';
import { ActionCard, Opt } from './action-card';

/**
 * شات المساعد: بتبعت نص / فويس / صور / شات واتساب
 * والمساعد يرد باختصار: يسأل لو فيه حاجة ناقصة، يقترح، ويجهّز الـ actions تراجعها وتأكدها.
 */
@Component({
  selector: 'app-assistant-page',
  imports: [Icon, ActionCard],
  styles: [
    `
      :host { display: flex; flex-direction: column; min-height: calc(100dvh - 4rem - 3rem); }
      .bubble { max-width: 92%; border-radius: 14px; padding: 10px 12px; font-size: 14px; line-height: 1.65; white-space: pre-line; }
      .me { align-self: flex-end; background: var(--primary); color: #fff; border-end-end-radius: 4px; }
      .bot { align-self: flex-start; background: var(--surface); border: 1px solid var(--line); border-end-start-radius: 4px; }
      .chip { border: 1px solid var(--line); border-radius: 999px; padding: 4px 10px; font-size: 12.5px; background: var(--surface-2); text-align: start; }
      .composer { position: sticky; bottom: 0; background: var(--bg); padding-top: 8px; }
    `,
  ],
  template: `
    <div class="flex items-center justify-between gap-2 mb-3">
      <div>
        <div class="font-bold text-lg">✨ {{ lang.t('AI assistant', 'المساعد الذكي') }}</div>
        <div class="text-[12px] text-muted">{{ lang.t('Tell it what happened — it asks, suggests, and prepares the data for you to confirm.', 'قوله اللي حصل — يسألك ويقترح ويجهّز الداتا وإنت تأكد.') }}</div>
      </div>
      @if (ai.messages().length) {
        <button class="btn btn-sm btn-ghost" type="button" (click)="newChat()" [disabled]="busy()">{{ lang.t('New chat', 'شات جديد') }}</button>
      }
    </div>

    <!-- الرسايل -->
    <div class="flex flex-col gap-2.5 flex-1">
      @if (!ai.messages().length) {
        <div class="text-[13px] text-muted mb-1">{{ lang.t('Try:', 'جرّب:') }}</div>
        @for (ex of examples(); track $index) {
          <button class="chip" type="button" (click)="useExample(ex)">{{ ex }}</button>
        }
      }

      @for (m of ai.messages(); track m.id) {
        @if (m.role === 'user') {
          <div class="bubble me">
            @if (m.text) {
              {{ m.text }}
            }
            @if (m.files?.length) {
              <div class="text-[12px] mt-1" style="opacity: 0.85">
                @for (f of m.files; track $index) {
                  <span>{{ icon(f.kind) }} {{ f.name }}&nbsp;&nbsp;</span>
                }
              </div>
            }
          </div>
        } @else {
          <div class="bubble bot" [style.opacity]="m.plan?.superseded ? 0.6 : 1">
            @if (m.text) {
              <div>{{ m.text }}</div>
            }
            @if (m.plan; as p) {
              @if (p.questions.length && !p.superseded && !p.saved) {
                <div class="mt-2 flex flex-col gap-1">
                  @for (q of p.questions; track $index) {
                    <div class="text-[13.5px]">❓ {{ q }}</div>
                  }
                </div>
              }
              @if (p.suggestions?.length && !p.superseded) {
                <div class="mt-2 flex flex-col gap-1">
                  @for (sg of p.suggestions; track $index) {
                    <div class="text-[13px]">💡 {{ sg }}</div>
                  }
                </div>
              }
              @if (p.actions.length) {
                <div class="flex flex-col gap-2 mt-2.5" style="white-space: normal">
                  @for (a of p.actions; track $index) {
                    <app-action-card [action]="a" [lookups]="lookups()" [version]="version()" [readonly]="!!p.superseded || !!p.saved" (changed)="onChanged()" />
                  }
                </div>
                @if (p.saved) {
                  <div class="mt-2 text-[13px]" style="color: #16a34a">✓ {{ lang.t('Saved', 'اتحفظ') }}</div>
                } @else if (p.superseded) {
                  <div class="mt-2 text-[12px] text-muted">{{ lang.t('Replaced by the updated version below.', 'اتعدّلت في رد تحت.') }}</div>
                } @else {
                  <div class="flex items-center justify-between gap-2 mt-2.5 flex-wrap">
                    <span class="text-[12px] text-muted">{{ selected(p) }} {{ lang.t('selected', 'متختار') }}</span>
                    <button class="btn btn-primary btn-sm" type="button" (click)="save(p)" [disabled]="busy() || !selected(p)">
                      <app-icon name="check" [size]="14" /> {{ saving() ? lang.t('Saving…', 'بيحفظ…') : lang.t('Confirm & save', 'تأكيد وحفظ') }}
                    </button>
                  </div>
                }
              }
            }
          </div>
        }
      }

      @if (sending()) {
        <div class="bubble bot text-muted">{{ thinkingText() }}</div>
      }
      <div #bottom></div>
    </div>

    <!-- الكتابة -->
    <div class="composer">
      @if (ai.attachments().length) {
        <div class="flex flex-wrap gap-1.5 mb-2">
          @for (f of ai.attachments(); track $index) {
            <div class="flex items-center gap-1.5 px-2 py-1 rounded-lg text-[12px]" style="background: var(--surface-2)">
              @if (f.kind === 'image' && f.previewUrl) {
                <img [src]="f.previewUrl" alt="" style="width: 24px; height: 24px; object-fit: cover; border-radius: 5px" />
              } @else {
                <span>{{ icon(f.kind) }}</span>
              }
              <span class="truncate" style="max-width: 140px">{{ f.name }}</span>
              @if (f.kind === 'audio' && f.previewUrl) {
                <audio [src]="f.previewUrl" controls style="height: 26px; max-width: 150px"></audio>
              }
              <button class="icon-btn" style="width: 22px; height: 22px" type="button" (click)="removeAttachment($index)"><app-icon name="x" [size]="12" /></button>
            </div>
          }
        </div>
      }
      <div class="card p-2 flex items-end gap-1.5">
        <button class="icon-btn" type="button" (click)="fileInput.click()" [disabled]="busy() || recording()" [title]="lang.t('Attach', 'ارفع ملف')"><app-icon name="upload" /></button>
        <input #fileInput type="file" multiple hidden accept="image/*,application/pdf,.txt,.zip,audio/*" (change)="onFiles($any($event.target))" />
        <textarea
          #box
          class="textarea flex-1"
          rows="1"
          style="min-height: 40px; max-height: 140px; resize: none; border: 0; background: transparent"
          [placeholder]="recording() ? lang.t('Recording…', 'بيسجّل…') : lang.t('Write a message…', 'اكتب رسالة…')"
          [value]="ai.text()"
          (input)="onType($any($event.target))"
          (paste)="onPaste($event)"
          (keydown.enter)="onEnter($any($event))"
        ></textarea>
        @if (canSend() && !recording()) {
          <button class="btn btn-primary" style="height: 40px" type="button" (click)="send()" [disabled]="busy()"><app-icon name="spark" [size]="15" /></button>
        } @else {
          <button class="btn" [class.btn-danger]="recording()" style="height: 40px; min-width: 40px" type="button" (click)="toggleRecord()" [disabled]="busy()">
            {{ recording() ? '⏹ ' + timer() : '🎙' }}
          </button>
        }
      </div>
    </div>
  `,
})
export class AssistantPage implements OnInit, AfterViewInit, OnDestroy {
  protected readonly lang = inject(LanguageService);
  protected readonly ai = inject(AiService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly db = inject(DbService).db;
  private readonly bottom = viewChild<ElementRef<HTMLElement>>('bottom');
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  protected readonly sending = signal(false);
  protected readonly saving = signal(false);
  protected readonly busy = computed(() => this.sending() || this.saving());
  protected readonly recording = signal(false);
  protected readonly seconds = signal(0);
  protected readonly timer = computed(() => {
    const s = this.seconds();
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  });
  protected readonly version = signal(0);
  protected readonly lookups = signal<Record<string, Opt[]>>({});
  protected readonly canSend = computed(() => !!this.ai.text().trim() || this.ai.attachments().length > 0);
  protected readonly thinkingText = signal('');

  private recorder = new VoiceRecorder();
  private tick: any;
  private thinkTimer: any;
  private abort: AbortController | null = null;

  protected examples(): string[] {
    return this.lang.isArabic()
      ? ['اتعاقدت النهاردة مع نور كافيه بـ 12 ألف في الشهر: 12 تصميم و8 ريلز. دفعوا أول شهر إنستاباي', 'دفعت اشتراك Canva بـ 500 جنيه', 'مين العملاء اللي عليهم فلوس؟']
      : ['Signed Nour Cafe today for 12,000/month: 12 designs + 8 reels. First month paid by InstaPay', 'Paid 500 EGP for Canva', 'Which clients owe me money?'];
  }

  async ngOnInit(): Promise<void> {
    await this.loadLookups();
  }

  ngAfterViewInit(): void {
    this.scrollDown();
  }

  ngOnDestroy(): void {
    this.recorder.cancel();
    clearInterval(this.tick);
    clearInterval(this.thinkTimer);
    this.abort?.abort();
  }

  protected icon(kind: AiAttachment['kind']): string {
    return kind === 'audio' ? '🎙' : kind === 'pdf' ? '📄' : kind === 'image' ? '🖼' : '💬';
  }

  protected selected(p: AiPlan): number {
    this.version();
    return p.actions.filter((a) => a.include && a.status !== 'done').length;
  }

  protected onChanged(): void {
    this.version.update((v) => v + 1);
    this.ai.touch();
    void this.loadLookups();
  }

  protected useExample(t: string): void {
    this.ai.text.set(t);
    this.box()?.nativeElement.focus();
  }

  protected onType(el: HTMLTextAreaElement): void {
    this.ai.text.set(el.value);
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 140) + 'px';
  }

  protected onEnter(e: KeyboardEvent): void {
    // Enter يبعت على الكمبيوتر، Shift+Enter سطر جديد. على الموبايل Enter = سطر جديد
    const touch = matchMedia('(pointer: coarse)').matches;
    if (e.shiftKey || touch) return;
    e.preventDefault();
    if (this.canSend()) void this.send();
  }

  protected async newChat(): Promise<void> {
    const pending = this.ai.messages().some((m) => m.plan && !m.plan.saved && !m.plan.superseded && m.plan.actions.length);
    if (pending) {
      const ok = await this.confirm.confirm({
        titleEn: 'New chat',
        titleAr: 'شات جديد',
        messageEn: 'There are actions not saved yet. Start a new chat anyway?',
        messageAr: 'فيه actions لسه ماتحفظتش. تبدأ شات جديد برضه؟',
      });
      if (!ok) return;
    }
    this.ai.clearChat();
  }

  // ── المدخلات ──

  protected async toggleRecord(): Promise<void> {
    if (this.recording()) {
      clearInterval(this.tick);
      this.recording.set(false);
      try {
        const blob = await this.recorder.stop();
        if (blob.size) {
          const att = await recordingToAttachment(blob);
          this.ai.attachments.update((c) => [...c, att]);
          // الفويس لوحده يتبعت على طول (زي واتساب)
          if (!this.ai.text().trim() && this.ai.attachments().length === 1) await this.send();
        }
      } catch (e: any) {
        this.toast.error(this.lang.t('Could not process the recording: ', 'مقدرناش نجهّز التسجيل: ') + (e?.message || e));
      }
      return;
    }
    try {
      await this.recorder.start();
      this.seconds.set(0);
      this.recording.set(true);
      this.tick = setInterval(() => {
        this.seconds.update((s) => s + 1);
        if (this.seconds() >= 90) void this.toggleRecord(); // حد Vercel ~ دقيقة ونص
      }, 1000);
    } catch {
      this.toast.error(this.lang.t('Microphone permission denied or not available.', 'مفيش إذن للمايك أو المايك مش متاح.'));
    }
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
    for (const f of files) {
      try {
        const list = await fileToAttachments(f);
        this.ai.attachments.update((c) => [...c, ...list]);
      } catch (e: any) {
        this.toast.error(String(e?.message || e));
      }
    }
  }

  protected removeAttachment(i: number): void {
    this.ai.attachments.update((cur) => cur.filter((_, idx) => idx !== i));
  }

  // ── الإرسال والحفظ ──

  protected async send(): Promise<void> {
    if (this.busy() || !this.canSend()) return;
    this.sending.set(true);
    this.startThinking();
    this.abort = new AbortController();
    const el = this.box()?.nativeElement;
    if (el) el.style.height = 'auto';
    this.scrollDown();
    try {
      await this.ai.send(this.abort.signal);
      await this.loadLookups();
      this.version.update((v) => v + 1);
    } catch (e: any) {
      if (e?.name !== 'AbortError') this.toast.error(aiErrorMessage(e, (en, ar) => this.lang.t(en, ar)));
    } finally {
      this.sending.set(false);
      clearInterval(this.thinkTimer);
      this.abort = null;
      this.scrollDown();
    }
  }

  protected async save(p: AiPlan): Promise<void> {
    this.saving.set(true);
    try {
      await this.ai.execute(p);
      this.toast.success(this.lang.t('Saved successfully', 'تم الحفظ بنجاح'));
      await this.loadLookups();
    } catch (e: any) {
      this.toast.error(this.lang.t('Nothing was saved. Fix the highlighted item: ', 'مفيش حاجة اتحفظت. صلّح العنصر المعلّم: ') + String(e?.message || e));
    } finally {
      this.saving.set(false);
      this.version.update((v) => v + 1);
    }
  }

  private startThinking(): void {
    const steps = this.lang.isArabic() ? ['بيقرا…', 'بيفهم…', 'بيجهّز الداتا…'] : ['Reading…', 'Understanding…', 'Preparing data…'];
    let i = 0;
    this.thinkingText.set(steps[0]);
    clearInterval(this.thinkTimer);
    this.thinkTimer = setInterval(() => this.thinkingText.set(steps[Math.min(++i, steps.length - 1)]), 2500);
  }

  private scrollDown(): void {
    setTimeout(() => this.bottom()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50);
  }

  /** قوايم الاختيار: السجلات الموجودة + اللي هتتعمل من الخطط المفتوحة (@ref) */
  private async loadLookups(): Promise<void> {
    const [clients, employees, projects, packages, invoices, tasks, campaigns, contentItems, socialAccounts, clientPackages, workSessions] = await Promise.all([
      this.db.clients.toArray(),
      this.db.employees.toArray(),
      this.db.projects.toArray(),
      this.db.packages.toArray(),
      this.db.invoices.toArray(),
      this.db.tasks.toArray(),
      this.db.campaigns.toArray(),
      this.db.contentItems.toArray(),
      this.db.socialAccounts.toArray(),
      this.db.clientPackages.toArray(),
      this.db.workSessions.toArray(),
    ]);
    const clientName = new Map(clients.map((c) => [c.id, c.name]));
    const map: Record<string, Opt[]> = {
      clients: clients.filter((c) => !c.archived).map((c) => ({ value: c.id, label: c.name })),
      employees: employees.filter((e) => !e.archived).map((e) => ({ value: e.id, label: e.fullName })),
      projects: projects.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name })),
      packages: packages.map((p) => ({ value: p.id, label: p.name + ' · ' + p.price })),
      invoices: invoices
        .filter((i) => i.status === 'issued' || i.status === 'partial')
        .map((i) => ({ value: i.id, label: i.number + ' · ' + (clientName.get(i.clientId) || '') + ' · ' + (i.total - i.amountPaid) })),
      tasks: tasks.map((t) => ({ value: t.id, label: t.title })),
      campaigns: campaigns.map((c) => ({ value: c.id, label: c.name })),
      contentItems: contentItems.map((c) => ({ value: c.id, label: c.title })),
      socialAccounts: socialAccounts.map((s) => ({ value: s.id, label: s.accountName })),
      clientPackages: clientPackages.map((c) => ({ value: c.id, label: (clientName.get(c.clientId) || '') + ' · ' + c.startDate })),
      workSessions: workSessions.map((w) => ({ value: w.id, label: w.date + ' · ' + w.hours + 'h' })),
    };
    for (const m of this.ai.messages() as ChatMsg[]) {
      const p = m.plan;
      if (!p || p.saved || p.superseded) continue;
      for (const a of p.actions) {
        if (!a.ref || !a.include) continue;
        const table = a.kind === 'invoice' ? 'invoices' : a.kind === 'create' ? a.entity : '';
        if (!table) continue;
        (map[table] ||= []).unshift({ value: '@' + a.ref, label: '🆕 ' + (this.ai.actionLabel(a) || (a.kind === 'invoice' ? this.lang.t('New invoice', 'فاتورة جديدة') : a.ref)) });
      }
    }
    this.lookups.set(map);
  }
}
