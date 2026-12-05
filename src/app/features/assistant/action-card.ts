import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { AiService } from '../../core/ai/ai.service';
import { AiAction } from '../../core/ai/ai.types';
import { FieldDef } from '../../shared/entity/entity.types';
import { SERVICE_TYPES } from '../../core/constants/options';
import { Icon } from '../../shared/components/icon';

export interface Opt {
  value: string;
  label: string;
}

/** كارت action واحد في شاشة المراجعة: تقدر تعدّل أي قيمة قبل الحفظ أو تستبعده */
@Component({
  selector: 'app-action-card',
  imports: [Icon, RouterLink],
  template: `
    @let a = action();
    <div class="card card-pad" [style.opacity]="a.include ? 1 : 0.55" [style.border-inline-start]="'4px solid ' + color()">
      <div class="flex items-start justify-between gap-2">
        <label class="flex items-center gap-2 cursor-pointer min-w-0">
          <input type="checkbox" [checked]="a.include" [disabled]="a.status === 'done' || readonly()" (change)="setInclude($any($event.target).checked)" />
          <span class="font-semibold truncate">{{ ai.actionTitle(a, lang.isArabic() ? 'ar' : 'en') }}</span>
          @if (a.ref) {
            <span class="badge badge-gray" dir="ltr">&#64;{{ a.ref }}</span>
          }
        </label>
        @if (a.status !== 'done' && !readonly()) {
          <button class="btn btn-sm btn-ghost" type="button" (click)="expanded.set(!expanded())">{{ expanded() ? lang.t('Done', 'تمام') : lang.t('Edit', 'تعديل') }}</button>
        }
      </div>

      @if (a.note && expanded()) {
        <div class="text-[12.5px] text-muted mt-1">{{ a.note }}</div>
      }
      @if (a.kind === 'update' && a.id) {
        <div class="text-[12.5px] mt-1">{{ lang.t('Record:', 'السجل:') }} <b>{{ optionLabel(a.entity || '', a.id) }}</b></div>
      }

      @if (a.status === 'done') {
        <div class="mt-2 text-[13px] flex items-center gap-2" style="color: #16a34a">
          <app-icon name="check" [size]="15" /> {{ lang.t('Saved', 'اتحفظ') }}: <b>{{ a.resultLabel }}</b>
          @if (a.resultRoute) {
            <a class="btn btn-sm" [routerLink]="a.resultRoute">{{ lang.t('Open', 'افتح') }}</a>
          }
        </div>
      } @else if (!expanded()) {
        @if (a.error) {
          <div class="mt-1.5 text-[12.5px]" style="color: var(--danger)">{{ a.error }}</div>
        }
        <div class="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[12.5px]">
          @for (x of summaryLine(); track $index) {
            <span><span class="text-muted">{{ x.label }}:</span> <b>{{ x.value }}</b></span>
          }
        </div>
      } @else {
        <div class="flex justify-end mt-1">
          <button class="btn btn-sm btn-ghost" type="button" (click)="showAll.set(!showAll())">{{ showAll() ? lang.t('Fewer fields', 'حقول أقل') : lang.t('All fields', 'كل الحقول') }}</button>
        </div>
        @if (a.error) {
          <div class="mt-2 text-[13px] p-2 rounded-lg" style="background: var(--surface-2); color: var(--danger)">{{ a.error }}</div>
        }
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2 mt-3">
          @for (f of visibleFields(); track f.key) {
            <div [style.grid-column]="f.type === 'textarea' || f.colSpan === 2 ? '1 / -1' : null">
              <label class="label">{{ lang.l(f.label) }}@if (f.required) {<span> *</span>}</label>
              @switch (kindOf(f)) {
                @case ('select') {
                  <select class="select" [value]="a.values[f.key] ?? ''" (change)="set(f, $any($event.target).value)">
                    <option value="">—</option>
                    @for (o of optionsOf(f); track o.value) {
                      <option [value]="o.value" [selected]="o.value === a.values[f.key]">{{ o.label }}</option>
                    }
                  </select>
                }
                @case ('multi') {
                  <select class="select" multiple size="3" (change)="setMulti(f, $any($event.target))">
                    @for (o of optionsOf(f); track o.value) {
                      <option [value]="o.value" [selected]="(a.values[f.key] || []).includes(o.value)">{{ o.label }}</option>
                    }
                  </select>
                }
                @case ('checkbox') {
                  <input type="checkbox" [checked]="a.values[f.key] ?? f.default ?? false" (change)="set(f, $any($event.target).checked)" />
                }
                @case ('textarea') {
                  <textarea class="textarea" rows="2" [value]="a.values[f.key] ?? ''" (input)="set(f, $any($event.target).value)"></textarea>
                }
                @default {
                  <input class="input" [type]="f.type === 'date' ? 'date' : f.type === 'number' || f.type === 'money' ? 'number' : 'text'" [value]="a.values[f.key] ?? ''" (input)="set(f, $any($event.target).value)" />
                }
              }
            </div>
          }
        </div>

        @if (a.kind === 'invoice') {
          <div class="mt-3">
            <div class="label">{{ lang.t('Invoice items', 'بنود الفاتورة') }} *</div>
            @for (it of a.values['items']; track $index) {
              <div class="grid gap-2 mb-2" style="grid-template-columns: 1fr 110px 70px 100px 34px">
                <input class="input" [placeholder]="lang.t('Description', 'الوصف')" [value]="it.description ?? ''" (input)="setItem(it, 'description', $any($event.target).value)" />
                <select class="select" (change)="setItem(it, 'service', $any($event.target).value)">
                  @for (s of services; track s.value) {
                    <option [value]="s.value" [selected]="s.value === it.service">{{ lang.l(s.label) }}</option>
                  }
                </select>
                <input class="input" type="number" min="1" [value]="it.quantity ?? 1" (input)="setItem(it, 'quantity', toNum($any($event.target).value))" />
                <input class="input" type="number" min="0" [placeholder]="lang.t('Price', 'السعر')" [value]="it.unitPrice ?? ''" (input)="setItem(it, 'unitPrice', toNum($any($event.target).value))" />
                <button class="icon-btn" type="button" (click)="removeItem($index)"><app-icon name="trash" [size]="15" /></button>
              </div>
            }
            <button class="btn btn-sm" type="button" (click)="addItem()">
              <app-icon name="plus" [size]="14" /> {{ lang.t('Add item', 'إضافة بند') }}
            </button>
          </div>
        }
      }
    </div>
  `,
})
export class ActionCard {
  protected readonly lang = inject(LanguageService);
  protected readonly ai = inject(AiService);

  readonly action = input.required<AiAction>();
  /** القوايم: table → options (السجلات الموجودة + الجديدة من الخطة) */
  readonly lookups = input.required<Record<string, Opt[]>>();
  readonly version = input(0);
  /** خطة قديمة أو اتحفظت: عرض بس */
  readonly readonly = input(false);
  protected readonly expanded = signal(false);
  readonly changed = output<void>();

  protected readonly showAll = signal(false);
  protected readonly services = SERVICE_TYPES;

  protected readonly color = computed(() => {
    this.version();
    const a = this.action();
    if (a.status === 'done') return '#16a34a';
    if (a.error) return 'var(--danger)';
    if (a.kind === 'update') return '#f59e0b';
    if (a.kind === 'invoice' || a.kind === 'payment' || a.kind === 'transaction') return '#7c3aed';
    return 'var(--primary, #0f5c63)';
  });

  protected readonly visibleFields = computed<FieldDef[]>(() => {
    this.version();
    const a = this.action();
    const fields = this.ai.fieldsFor(a);
    if (this.showAll()) return fields;
    return fields.filter((f) => (a.values[f.key] !== undefined && a.values[f.key] !== '') || (f.required && a.kind !== 'update'));
  });

  protected kindOf(f: FieldDef): 'select' | 'multi' | 'checkbox' | 'textarea' | 'input' {
    if (f.type === 'multiselect') return 'multi';
    if (f.type === 'select' || f.options?.length || f.lookup) return 'select';
    if (f.type === 'checkbox') return 'checkbox';
    if (f.type === 'textarea') return 'textarea';
    return 'input';
  }

  /** سطر مختصر بأهم القيم (العرض المقفول) */
  protected readonly summaryLine = computed(() => {
    this.version();
    const a = this.action();
    const out: { label: string; value: string }[] = [];
    for (const f of this.ai.fieldsFor(a)) {
      const v = a.values[f.key];
      if (v === undefined || v === '' || v === null || (Array.isArray(v) && !v.length)) continue;
      let shown: string;
      if (f.options?.length) shown = this.lang.l(f.options.find((o) => o.value === v)?.label) || String(v);
      else if (f.lookup) shown = (Array.isArray(v) ? v : [v]).map((x) => this.optionLabel(f.lookup!.table, String(x)).replace('🆕 ', '')).join('، ');
      else if (f.type === 'checkbox') shown = v ? '✓' : '✗';
      else if (f.type === 'money') shown = Number(v).toLocaleString() + ' ج.م';
      else shown = String(v);
      out.push({ label: this.lang.l(f.label), value: shown.length > 60 ? shown.slice(0, 60) + '…' : shown });
      if (out.length >= 5) break;
    }
    if (a.kind === 'invoice') {
      const items = (a.values['items'] || []) as any[];
      const total = items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0);
      out.push({ label: this.lang.t('Total', 'الإجمالي'), value: total.toLocaleString() + ' ج.م' });
    }
    return out;
  });

  protected optionsOf(f: FieldDef): Opt[] {
    const cur = this.action().values[f.key];
    let opts: Opt[] = f.options ? f.options.map((o) => ({ value: o.value, label: this.lang.l(o.label) })) : this.lookups()[f.lookup?.table || ''] || [];
    // القيمة الحالية لو مش في القايمة (id قديم أو قيمة غلط من الـ AI) تفضل ظاهرة
    const curList = Array.isArray(cur) ? cur : cur ? [cur] : [];
    for (const c of curList) if (!opts.some((o) => o.value === c)) opts = [{ value: String(c), label: '⚠ ' + c }, ...opts];
    return opts;
  }

  protected optionLabel(table: string, id: string): string {
    return (this.lookups()[table] || []).find((o) => o.value === id)?.label || id;
  }

  protected set(f: FieldDef, v: any): void {
    const a = this.action();
    if (v === '' || v === undefined) delete a.values[f.key];
    else a.values[f.key] = f.type === 'number' || f.type === 'money' ? Number(v) : v;
    a.error = undefined;
    this.changed.emit();
  }

  protected setInclude(v: boolean): void {
    this.action().include = v;
    this.changed.emit();
  }

  protected setItem(it: any, key: string, v: any): void {
    it[key] = v;
    this.action().error = undefined;
    this.changed.emit();
  }

  protected toNum(v: string): number {
    return Number(v) || 0;
  }

  protected addItem(): void {
    const a = this.action();
    if (!Array.isArray(a.values['items'])) a.values['items'] = [];
    a.values['items'].push({ description: '', service: 'other', quantity: 1, unitPrice: 0 });
    this.changed.emit();
  }

  protected removeItem(i: number): void {
    this.action().values['items'].splice(i, 1);
    this.changed.emit();
  }

  protected setMulti(f: FieldDef, el: HTMLSelectElement): void {
    this.action().values[f.key] = Array.from(el.selectedOptions).map((o) => o.value);
    this.changed.emit();
  }
}
