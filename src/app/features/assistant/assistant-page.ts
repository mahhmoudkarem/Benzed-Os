import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ToastService } from '../../core/services/toast.service';
import { DbService } from '../../core/services/db.service';
import { AiService } from '../../core/ai/ai.service';
import { AiAttachment } from '../../core/ai/ai.types';
import { aiErrorMessage } from '../../core/ai/gemini.client';
import { VoiceRecorder, fileToAttachments, recordingToAttachment } from '../../core/ai/media';
import { PageHeader } from '../../shared/components/page-header';
import { Icon } from '../../shared/components/icon';
import { ActionCard, Opt } from './action-card';

@Component({
  selector: 'app-assistant-page',
  imports: [PageHeader, Icon, ActionCard],
  template: `
    <app-page-header
      [title]="lang.t('AI assistant', 'المساعد الذكي')"
      [subtitle]="lang.t('Talk, type, paste a WhatsApp chat or attach screenshots. Review everything before it is saved.', 'اتكلم أو اكتب أو الصق شات واتساب أو ارفع صور. هتراجع كل حاجة قبل ما تتحفظ.')"
    />

    <!-- المدخلات -->
    <div class="card card-pad flex flex-col gap-3">
      <textarea
        class="textarea"
        rows="5"
        [placeholder]="placeholder()"
        [value]="ai.text()"
        (input)="ai.text.set($any($event.target).value)"
        (paste)="onPaste($event)"
      ></textarea>

      @if (ai.attachments().length) {
        <div class="flex flex-wrap gap-2">
          @for (f of ai.attachments(); track $index) {
            <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px]" style="background: var(--surface-2)">
              @if (f.kind === 'image' && f.previewUrl) {
                <img [src]="f.previewUrl" alt="" style="width: 28px; height: 28px; object-fit: cover; border-radius: 6px" />
              } @else {
                <span>{{ f.kind === 'audio' ? '🎙' : f.kind === 'pdf' ? '📄' : '💬' }}</span>
              }
              <span class="truncate" style="max-width: 180px">{{ f.name }}</span>
              @if (f.kind === 'audio' && f.previewUrl) {
                <audio [src]="f.previewUrl" controls style="height: 28px; max-width: 160px"></audio>
              }
              <button class="icon-btn" style="width: 24px; height: 24px" type="button" (click)="removeAttachment($index)"><app-icon name="x" [size]="13" /></button>
            </div>
          }
        </div>
      }

      <div class="flex flex-wrap items-center gap-2">
        <button class="btn" [class.btn-danger]="recording()" type="button" (click)="toggleRecord()" [disabled]="busy()">
          @if (recording()) {
            ⏹ {{ lang.t('Stop', 'وقّف') }} {{ timer() }}
          } @else {
            🎙 {{ lang.t('Record voice', 'سجّل صوت') }}
          }
        </button>
        <button class="btn" type="button" (click)="fileInput.click()" [disabled]="busy()">
          <app-icon name="upload" [size]="15" /> {{ lang.t('Attach', 'ارفع ملف') }}
        </button>
        <input #fileInput type="file" multiple hidden accept="image/*,application/pdf,.txt,.zip,audio/*" (change)="onFiles($any($event.target))" />
        <div class="flex-1"></div>
        @if (ai.text() || ai.attachments().length || ai.plan()) {
          <button class="btn btn-ghost" type="button" (click)="clear()" [disabled]="busy()">{{ lang.t('Clear', 'مسح') }}</button>
        }
        <button class="btn btn-primary" type="button" (click)="analyze()" [disabled]="busy() || recording() || (!ai.text().trim() && !ai.attachments().length)">
          <app-icon name="spark" [size]="15" /> {{ analyzing() ? lang.t('Analyzing…', 'بيحلّل…') : lang.t('Analyze', 'حلّل') }}
        </button>
      </div>
      <div class="text-[12px] text-muted">
        {{ lang.t('WhatsApp: open the chat → ⋮ → More → Export chat → Without media, then attach the .txt (or .zip on iPhone).', 'واتساب: افتح الشات ← ⋮ ← المزيد ← تصدير الدردشة ← بدون وسائط، وارفع ملف الـ .txt (أو الـ .zip من الآيفون).') }}
      </div>
    </div>

    <!-- الخطة -->
    @if (ai.plan(); as plan) {
      <div class="card card-pad mt-3">
        <div class="card-title">{{ lang.t('What I understood', 'اللي فهمته') }}</div>
        <p class="m-0 text-[14px]" style="white-space: pre-line">{{ plan.summary || '—' }}</p>
        @if (plan.questions.length) {
          <div class="mt-3 p-2.5 rounded-lg text-[13px]" style="background: var(--surface-2)">
            <div class="font-semibold mb-1">❓ {{ lang.t('Missing / unclear', 'محتاج توضيح') }}</div>
            @for (q of plan.questions; track $index) {
              <div>• {{ q }}</div>
            }
            <div class="text-muted text-[12px] mt-1">{{ lang.t('Add the answer to the text above and analyze again, or edit the actions below.', 'ضيف الإجابة في النص فوق وحلّل تاني، أو عدّل في الـ actions تحت.') }}</div>
          </div>
        }
      </div>

      @if (plan.actions.length) {
        <div class="flex flex-col gap-3 mt-3">
          @for (a of plan.actions; track $index) {
            <app-action-card [action]="a" [lookups]="lookups()" [version]="version()" (changed)="touch()" />
          }
        </div>

        @if (!allDone()) {
          <div class="card card-pad mt-3 flex items-center justify-between gap-3 flex-wrap" style="position: sticky; bottom: 8px; z-index: 5">
            <span class="text-[13px] text-muted">
              {{ selectedCount() }} {{ lang.t('selected · everything is saved together or nothing is saved', 'متختار · كله بيتحفظ مع بعض أو مفيش حاجة بتتحفظ') }}
            </span>
            <button class="btn btn-primary" type="button" (click)="execute()" [disabled]="busy() || !selectedCount()">
              <app-icon name="check" [size]="15" /> {{ executing() ? lang.t('Saving…', 'بيحفظ…') : lang.t('Confirm & save', 'تأكيد وحفظ') }}
            </button>
          </div>
        } @else {
          <div class="card card-pad mt-3 flex items-center justify-between gap-3 flex-wrap">
            <span class="text-[13px]" style="color: #16a34a">✓ {{ lang.t('All saved.', 'كله اتحفظ.') }}</span>
            <button class="btn btn-primary" type="button" (click)="clear()">{{ lang.t('New entry', 'إدخال جديد') }}</button>
          </div>
        }
      }
    }
  `,
})
export class AssistantPage implements OnInit, OnDestroy {
  protected readonly lang = inject(LanguageService);
  protected readonly ai = inject(AiService);
  private readonly toast = inject(ToastService);
  private readonly db = inject(DbService).db;

  protected readonly analyzing = signal(false);
  protected readonly executing = signal(false);
  protected readonly busy = computed(() => this.analyzing() || this.executing());
  protected readonly recording = signal(false);
  protected readonly seconds = signal(0);
  protected readonly timer = computed(() => {
    const s = this.seconds();
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  });
  protected readonly version = signal(0);
  protected readonly lookups = signal<Record<string, Opt[]>>({});

  protected readonly selectedCount = computed(() => {
    this.version();
    return (this.ai.plan()?.actions || []).filter((a) => a.include && a.status !== 'done').length;
  });
  protected readonly allDone = computed(() => {
    this.version();
    const acts = (this.ai.plan()?.actions || []).filter((a) => a.include);
    return acts.length > 0 && acts.every((a) => a.status === 'done');
  });

  private recorder = new VoiceRecorder();
  private tick: any;
  private abort: AbortController | null = null;

  protected placeholder(): string {
    return this.lang.t(
      'e.g. "Signed with Nour Cafe today for 12,000 EGP a month: 12 designs + 8 reels, social media team. First month paid by InstaPay."',
      'مثال: "اتعاقدت النهاردة مع نور كافيه بـ 12 ألف في الشهر: 12 تصميم و8 ريلز، تبع قسم السوشيال. دفعوا أول شهر إنستاباي."',
    );
  }

  async ngOnInit(): Promise<void> {
    if (this.ai.plan()) await this.loadLookups();
  }

  ngOnDestroy(): void {
    this.recorder.cancel();
    clearInterval(this.tick);
    this.abort?.abort();
  }

  protected touch(): void {
    this.version.update((v) => v + 1);
    void this.loadLookups();
  }

  // ── المدخلات ──

  protected async toggleRecord(): Promise<void> {
    if (this.recording()) {
      clearInterval(this.tick);
      this.recording.set(false);
      try {
        const blob = await this.recorder.stop();
        if (blob.size) this.addAttachments([await recordingToAttachment(blob)]);
      } catch (e: any) {
        this.toast.error(this.lang.t('Could not process the recording: ', 'مقدرناش نجهّز التسجيل: ') + (e?.message || e));
      }
      return;
    }
    try {
      await this.recorder.start();
      this.seconds.set(0);
      this.recording.set(true);
      this.tick = setInterval(() => this.seconds.update((s) => s + 1), 1000);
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
        this.addAttachments(await fileToAttachments(f));
      } catch (e: any) {
        this.toast.error(String(e?.message || e));
      }
    }
  }

  private addAttachments(list: AiAttachment[]): void {
    this.ai.attachments.update((cur) => [...cur, ...list]);
  }

  protected removeAttachment(i: number): void {
    this.ai.attachments.update((cur) => cur.filter((_, idx) => idx !== i));
  }

  protected clear(): void {
    this.ai.text.set('');
    this.ai.attachments.set([]);
    this.ai.plan.set(null);
  }

  // ── التحليل والتنفيذ ──

  protected async analyze(): Promise<void> {
    this.analyzing.set(true);
    this.abort = new AbortController();
    try {
      await this.ai.analyze(this.abort.signal);
      await this.loadLookups();
      this.version.update((v) => v + 1);
      if (!this.ai.plan()?.actions.length) this.toast.info(this.lang.t('Nothing to save was found.', 'مالقيتش حاجة تتحفظ.'));
    } catch (e: any) {
      if (e?.name !== 'AbortError') this.toast.error(aiErrorMessage(e, (en, ar) => this.lang.t(en, ar)));
    } finally {
      this.analyzing.set(false);
      this.abort = null;
    }
  }

  protected async execute(): Promise<void> {
    const plan = this.ai.plan();
    if (!plan) return;
    this.executing.set(true);
    try {
      await this.ai.execute(plan);
      // الصور والفويس والنص مش محتاجينهم بعد الحفظ: بنشيلهم من الذاكرة
      this.ai.text.set('');
      this.ai.attachments.set([]);
      this.toast.success(this.lang.t('Saved successfully', 'تم الحفظ بنجاح'));
    } catch (e: any) {
      this.toast.error(this.lang.t('Nothing was saved. Fix the highlighted action: ', 'مفيش حاجة اتحفظت. صلّح الـ action المعلّم: ') + String(e?.message || e));
    } finally {
      this.executing.set(false);
      this.version.update((v) => v + 1);
    }
  }

  /** قوايم الاختيار: السجلات الموجودة + اللي هتتعمل من الخطة (@ref) */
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
    // السجلات الجديدة من الخطة نفسها
    for (const a of this.ai.plan()?.actions || []) {
      if (!a.ref || !a.include) continue;
      const table = a.kind === 'invoice' ? 'invoices' : a.kind === 'create' ? a.entity : '';
      if (!table) continue;
      (map[table] ||= []).unshift({ value: '@' + a.ref, label: '🆕 ' + (this.ai.actionLabel(a) || (a.kind === 'invoice' ? this.lang.t('New invoice', 'فاتورة جديدة') : a.ref)) });
    }
    this.lookups.set(map);
  }
}
