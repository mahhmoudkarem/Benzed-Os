import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { DbService } from '../../core/services/db.service';
import { ToastService } from '../../core/services/toast.service';
import { CompanyProfile, CompanyProfileService, DEFAULT_LOGO } from '../../core/services/company-profile.service';
import { Client } from '../../core/models/business';
import { Invoice, Payment } from '../../core/models/accounting';
import { PAYMENT_METHODS, SERVICE_TYPES, optionLabel } from '../../core/constants/options';
import { openWhatsapp } from '../../core/utils/whatsapp';
import { ToastHost } from '../../shared/components/toast-host';

type Kind = 'paid' | 'partial' | 'unpaid' | 'overdue' | 'cancelled' | 'draft';

/**
 * الفاتورة للطباعة / PDF (عربي + إنجليزي) باللوجو وبيانات الشركة.
 * - "مشاركة PDF": بيعمل ملف PDF ويفتح المشاركة (على الموبايل تختار واتساب والعميل)، أو ينزّله على الكمبيوتر
 * - "طباعة": طباعة عادية أو Save as PDF من المتصفح
 * - "واتساب": رسالة جاهزة للعميل بملخص الفاتورة
 */
@Component({
  selector: 'app-invoice-print',
  imports: [ToastHost],
  styles: [
    `
      :host { display: block; min-height: 100vh; background: #e9edf2; padding: 16px 8px 40px; color: #111827; }
      .bar { max-width: 794px; margin: 0 auto 12px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      .bar button { font: inherit; font-size: 14px; padding: 9px 14px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; color: #111827; cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
      .bar .primary { background: #0f5c63; border-color: #0f5c63; color: #fff; }
      .bar .wa { background: #16a34a; border-color: #16a34a; color: #fff; }
      .bar button:disabled { opacity: 0.6; }
      .sheet-wrap { overflow-x: auto; }
      .sheet { width: 794px; min-height: 1123px; margin: 0 auto; background: #fff; padding: 44px 48px; box-sizing: border-box; font-family: 'Cairo', 'Inter', system-ui, sans-serif; font-size: 13px; line-height: 1.55; position: relative; direction: rtl; color: #111827; }
      .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; padding-bottom: 18px; border-bottom: 3px solid #0f5c63; }
      .brand { display: flex; gap: 14px; align-items: center; }
      .brand img { width: 72px; height: 72px; object-fit: contain; }
      .brand .name { font-size: 22px; font-weight: 800; color: #0f5c63; }
      .muted { color: #6b7280; }
      .title { text-align: left; }
      .title .t1 { font-size: 26px; font-weight: 800; color: #0f5c63; letter-spacing: 1px; }
      .title .t2 { font-size: 13px; color: #6b7280; }
      .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 22px; }
      .box { border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px 14px; }
      .lbl { font-size: 11px; color: #6b7280; }
      .row { display: flex; justify-content: space-between; gap: 10px; padding: 2px 0; }
      table { width: 100%; border-collapse: collapse; margin-top: 22px; }
      th { background: #0f5c63; color: #fff; font-weight: 700; font-size: 12px; padding: 9px 10px; text-align: start; }
      th small { display: block; font-weight: 400; opacity: 0.85; font-size: 10.5px; }
      td { padding: 9px 10px; border-bottom: 1px solid #eef0f3; vertical-align: top; }
      tr:nth-child(even) td { background: #f8fafc; }
      .num { text-align: left; direction: ltr; white-space: nowrap; }
      .bottom { display: flex; justify-content: space-between; gap: 24px; margin-top: 20px; align-items: flex-start; }
      .totals { width: 320px; }
      .totals .row { padding: 5px 0; border-bottom: 1px dashed #e5e7eb; }
      .grand { font-size: 16px; font-weight: 800; color: #0f5c63; border-bottom: 0 !important; }
      .due { margin-top: 10px; border-radius: 10px; padding: 12px 14px; color: #fff; display: flex; justify-content: space-between; align-items: center; font-weight: 800; font-size: 17px; }
      .stamp { display: inline-block; margin-top: 22px; transform: rotate(-8deg); border: 4px solid; border-radius: 12px; padding: 6px 20px; font-size: 24px; font-weight: 900; opacity: 0.85; text-align: center; line-height: 1.25; }
      .ltr { direction: ltr; unicode-bidi: isolate; display: inline-block; }
      .stamp small { display: block; font-size: 13px; font-weight: 700; }
      .pays { flex: 1; }
      .pays h4 { margin: 0 0 6px; font-size: 13px; }
      .foot { position: absolute; bottom: 36px; left: 48px; right: 48px; border-top: 1px solid #e5e7eb; padding-top: 10px; font-size: 11.5px; color: #6b7280; display: flex; justify-content: space-between; gap: 12px; }
      @media print {
        :host { background: #fff; padding: 0; }
        .bar { display: none !important; }
        .sheet { margin: 0; box-shadow: none; }
      }
    `,
  ],
  template: `
    <div class="bar">
      <button type="button" (click)="back()">→ رجوع</button>
      <div style="flex: 1"></div>
      <button type="button" class="primary" (click)="sharePdf()" [disabled]="busy() || !inv()">📄 {{ busy() ? 'بيجهّز…' : canShare ? 'مشاركة PDF' : 'تنزيل PDF' }}</button>
      <button type="button" (click)="print()" [disabled]="!inv()">🖨 طباعة</button>
      <button type="button" class="wa" (click)="whatsapp()" [disabled]="!inv()">💬 واتساب للعميل</button>
    </div>

    @if (inv(); as v) {
      <div class="sheet-wrap">
        <div class="sheet" #sheet>
          <div class="head">
            <div class="brand">
              <img [src]="logo()" alt="" crossorigin="anonymous" />
              <div>
                <div class="name">{{ company().name }}</div>
                @if (company().phone) {
                  <div class="muted"><span class="ltr">{{ company().phone }}</span></div>
                }
                @if (company().address) {
                  <div class="muted">{{ company().address }}</div>
                }
              </div>
            </div>
            <div class="title">
              <div class="t1">{{ kind() === 'paid' ? 'RECEIPT' : 'INVOICE' }}</div>
              <div class="t2" style="text-align: left">{{ kind() === 'paid' ? 'إيصال سداد' : 'فاتورة' }}</div>
              <div style="margin-top: 8px; font-weight: 700; direction: ltr">{{ v.number }}</div>
            </div>
          </div>


          <div class="meta">
            <div class="box">
              <div class="lbl">فاتورة إلى / Bill to</div>
              <div style="font-weight: 800; font-size: 15px">{{ client()?.name }}</div>
              @if (client()?.companyName && client()?.companyName !== client()?.name) {
                <div>{{ client()?.companyName }}</div>
              }
              @if (client()?.phone || client()?.whatsapp) {
                <div class="muted"><span class="ltr">{{ client()?.phone || client()?.whatsapp }}</span></div>
              }
              @if (clientAddress()) {
                <div class="muted">{{ clientAddress() }}</div>
              }
            </div>
            <div class="box">
              <div class="row"><span>تاريخ الإصدار / Issue date</span><b class="num">{{ v.issueDate }}</b></div>
              <div class="row"><span>تاريخ الاستحقاق / Due date</span><b class="num">{{ v.dueDate }}</b></div>
              <div class="row"><span>الحالة / Status</span><b [style.color]="stamp().color">{{ stamp().ar }} · {{ stamp().en }}</b></div>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 34px">#</th>
                <th>الوصف<small>Description</small></th>
                <th>الخدمة<small>Service</small></th>
                <th class="num">الكمية<small>Qty</small></th>
                <th class="num">السعر<small>Unit price</small></th>
                <th class="num">الإجمالي<small>Amount</small></th>
              </tr>
            </thead>
            <tbody>
              @for (it of v.items; track $index) {
                <tr>
                  <td>{{ $index + 1 }}</td>
                  <td>{{ it.description || '—' }}</td>
                  <td>{{ svc(it.service) }}</td>
                  <td class="num">{{ it.quantity }}</td>
                  <td class="num">{{ money(it.unitPrice) }}</td>
                  <td class="num"><b>{{ money(it.quantity * it.unitPrice) }}</b></td>
                </tr>
              }
            </tbody>
          </table>

          <div class="bottom">
            <div class="pays">
              @if (activePayments().length) {
                <h4>المدفوعات / Payments</h4>
                @for (p of activePayments(); track p.id) {
                  <div class="row" style="border-bottom: 1px dashed #e5e7eb">
                    <span>{{ p.date }} · {{ method(p.method) }}@if (p.reference) {<span class="muted"> · {{ p.reference }}</span>}</span>
                    <b class="num">{{ money(p.amount) }}</b>
                  </div>
                }
              }
              <div class="stamp" [style.color]="stamp().color" [style.border-color]="stamp().color">{{ stamp().ar }}<small>{{ stamp().en }}</small></div>
              @if (v.notes) {
                <div style="margin-top: 12px"><div class="lbl">ملاحظات / Notes</div><div style="white-space: pre-line">{{ v.notes }}</div></div>
              }
            </div>
            <div class="totals">
              <div class="row"><span>المجموع / Subtotal</span><span class="num">{{ money(v.subtotal) }}</span></div>
              @if (v.discount) {
                <div class="row"><span>الخصم / Discount</span><span class="num">- {{ money(v.discount) }}</span></div>
              }
              @if (v.taxAmount) {
                <div class="row"><span>الضريبة {{ v.taxRate }}% / Tax</span><span class="num">{{ money(v.taxAmount) }}</span></div>
              }
              <div class="row grand"><span>الإجمالي / Total</span><span class="num">{{ money(v.total) }}</span></div>
              <div class="row"><span>المدفوع / Paid</span><span class="num">{{ money(v.amountPaid) }}</span></div>
              <div class="due" [style.background]="remaining() > 0 ? (kind() === 'overdue' ? '#dc2626' : '#b45309') : '#16a34a'">
                <span>{{ remaining() > 0 ? 'المستحق · Due' : 'مدفوعة · Paid' }}</span>
                <span class="num">{{ money(remaining()) }}</span>
              </div>
            </div>
          </div>

          <div class="foot">
            <span>{{ company().footer || 'شكرًا لتعاملكم معنا · Thank you for your business' }}</span>
            <span dir="ltr">{{ v.number }}</span>
          </div>
        </div>
      </div>
    } @else if (notFound()) {
      <div style="text-align: center; margin-top: 60px">الفاتورة مش موجودة.</div>
    }
    <app-toast-host />
  `,
})
export class InvoicePrint implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly db = inject(DbService).db;
  private readonly toast = inject(ToastService);
  private readonly profile = inject(CompanyProfileService);
  private readonly title = inject(Title);
  private readonly sheet = viewChild<ElementRef<HTMLElement>>('sheet');

  protected readonly inv = signal<Invoice | null>(null);
  protected readonly client = signal<Client | null>(null);
  protected readonly payments = signal<Payment[]>([]);
  protected readonly company = signal<CompanyProfile>({ name: '', phone: '', address: '', logo: '', footer: '' });
  protected readonly notFound = signal(false);
  protected readonly busy = signal(false);
  protected readonly canShare = typeof navigator !== 'undefined' && !!(navigator as any).canShare && matchMedia('(pointer: coarse)').matches;

  protected readonly logo = computed(() => this.company().logo || DEFAULT_LOGO);
  protected readonly activePayments = computed(() => this.payments().filter((p) => !p.voided).sort((a, b) => a.date.localeCompare(b.date)));
  protected readonly remaining = computed(() => Math.max(0, Math.round(((this.inv()?.total || 0) - (this.inv()?.amountPaid || 0)) * 100) / 100));
  protected readonly kind = computed<Kind>(() => {
    const v = this.inv();
    if (!v) return 'draft';
    if (v.status === 'cancelled') return 'cancelled';
    if (v.status === 'draft') return 'draft';
    if (this.remaining() <= 0) return 'paid';
    if (v.dueDate < today()) return 'overdue';
    return v.amountPaid > 0 ? 'partial' : 'unpaid';
  });
  protected readonly stamp = computed(() => {
    const m: Record<Kind, { ar: string; en: string; color: string }> = {
      paid: { ar: 'مدفوعة', en: 'PAID', color: '#16a34a' },
      partial: { ar: 'مدفوعة جزئيًا', en: 'PARTIALLY PAID', color: '#b45309' },
      unpaid: { ar: 'مستحقة', en: 'UNPAID', color: '#b45309' },
      overdue: { ar: 'متأخرة', en: 'OVERDUE', color: '#dc2626' },
      cancelled: { ar: 'ملغاة', en: 'CANCELLED', color: '#6b7280' },
      draft: { ar: 'مسودة', en: 'DRAFT', color: '#6b7280' },
    };
    return m[this.kind()];
  });

  async ngOnInit(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id') || '';
    const inv = await this.db.invoices.get(id);
    if (!inv) {
      this.notFound.set(true);
      return;
    }
    const [client, payments, company] = await Promise.all([this.db.clients.get(inv.clientId), this.db.payments.where('invoiceId').equals(id).toArray(), this.profile.get()]);
    this.inv.set(inv);
    this.client.set(client || null);
    this.payments.set(payments);
    this.company.set(company);
    this.title.setTitle(inv.number + ' - ' + (client?.name || ''));
  }

  protected readonly clientAddress = computed(() => [this.client()?.address, this.client()?.city].filter((x) => !!x).join('، '));

  protected money(n: number): string {
    return (Math.round((n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' EGP';
  }
  protected svc(s: string): string {
    return optionLabel(SERVICE_TYPES, s, 'ar');
  }
  protected method(m: string): string {
    return optionLabel(PAYMENT_METHODS, m, 'ar');
  }

  protected back(): void {
    if (history.length > 1) history.back();
    else void this.router.navigateByUrl('/accounting/invoices');
  }

  protected print(): void {
    window.print();
  }

  /** PDF كصورة عالية الجودة (عشان العربي يطلع مظبوط) */
  protected async sharePdf(): Promise<void> {
    const el = this.sheet()?.nativeElement;
    const v = this.inv();
    if (!el || !v) return;
    this.busy.set(true);
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
      const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
      const pageW = 210;
      const pageH = 297;
      const imgH = (canvas.height * pageW) / canvas.width;
      const img = canvas.toDataURL('image/jpeg', 0.92);
      let y = 0;
      pdf.addImage(img, 'JPEG', 0, y, pageW, imgH);
      while (imgH + y > pageH + 1) {
        y -= pageH;
        pdf.addPage();
        pdf.addImage(img, 'JPEG', 0, y, pageW, imgH);
      }
      const fileName = `${v.number}${this.client()?.name ? ' - ' + safeName(this.client()!.name) : ''}.pdf`;
      const blob = pdf.output('blob');
      const file = new File([blob], fileName, { type: 'application/pdf' });
      if (this.canShare && (navigator as any).canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: fileName });
        } catch (e: any) {
          if (e?.name !== 'AbortError') throw e;
        }
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } catch (e: any) {
      console.error(e);
      this.toast.error('مقدرناش نعمل الـ PDF: ' + (e?.message || e) + ' — جرّب زرار الطباعة واختار Save as PDF');
    } finally {
      this.busy.set(false);
    }
  }

  protected whatsapp(): void {
    const v = this.inv();
    const c = this.client();
    if (!v) return;
    const rem = this.remaining();
    const name = c?.name || '';
    const lines =
      rem > 0
        ? [
            `أهلًا ${name} 👋`,
            `دي فاتورة رقم ${v.number} من ${this.company().name}:`,
            `• الإجمالي: ${this.money(v.total)}`,
            v.amountPaid ? `• المدفوع: ${this.money(v.amountPaid)}` : '',
            `• المستحق: *${this.money(rem)}*`,
            `• تاريخ الاستحقاق: ${v.dueDate}`,
            this.company().footer ? '\n' + this.company().footer : '',
            '\nشكرًا ليك 🙏',
          ]
        : [`أهلًا ${name} 👋`, `ده إيصال سداد فاتورة رقم ${v.number} بمبلغ ${this.money(v.total)} ✅`, 'شكرًا لتعاملك معانا 🙏'];
    const ok = openWhatsapp(c?.whatsapp || c?.phone, lines.filter(Boolean).join('\n'));
    if (!ok) this.toast.warning('مفيش رقم واتساب للعميل ده. ضيفه في صفحة العميل.');
  }
}

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
}

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40);
}
