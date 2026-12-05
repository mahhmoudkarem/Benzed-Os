import { Injectable, inject, signal } from '@angular/core';
import { DbService } from '../services/db.service';
import { Repositories } from '../repositories/repositories';
import { Repo } from '../repositories/base.repository';
import { ActivityService } from '../services/activity.service';
import { AccountingService } from '../accounting/accounting.service';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, PAYMENT_METHODS, SERVICE_TYPES } from '../constants/options';
import { EntityConfig, FieldDef } from '../../shared/entity/entity.types';
import { cairoDate, isoNow } from '../utils/date';
import { uid } from '../utils/id';
import { fmt } from '../utils/format';
import { ChatContent, GeminiClient } from './gemini.client';
import { AiAction, AiAttachment, AiPart, AiPlan, ChatMsg } from './ai.types';
import { INVOICE_FIELDS, INVOICE_ITEM_HINT, PAYMENT_FIELDS, TRANSACTION_FIELDS, aiEntityConfigs, describeFields, fieldDefault } from './ai-entities';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(['create', 'update', 'invoice', 'payment', 'transaction']);
const CHAT_KEY = 'benzed-ai-chat';

function loadChat(): ChatMsg[] {
  try {
    return JSON.parse(localStorage.getItem(CHAT_KEY) || '[]');
  } catch {
    return [];
  }
}

/** خطأ في action معيّن (عشان الواجهة تعلّم عليه) */
class ActionError extends Error {
  constructor(
    readonly index: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * المساعد الذكي:
 *  1) send: شات — المستخدم يبعت (نص/صوت/صور/PDF/شات واتساب) والمساعد يرد باختصار: أسئلة + actions + اقتراحات
 *  2) المستخدم يراجع ويعدّل في شاشة الـ Preview
 *  3) execute: ينفّذ الخطة كلها في transaction واحدة عن طريق نفس الـ services بتاعة الصفحات
 *     (لو action واحد فشل، مفيش أي حاجة بتتحفظ)
 */
@Injectable({ providedIn: 'root' })
export class AiService {
  private readonly db = inject(DbService).db;
  private readonly repos = inject(Repositories);
  private readonly activity = inject(ActivityService);
  private readonly accounting = inject(AccountingService);
  private readonly gemini = inject(GeminiClient);
  readonly configs: Record<string, EntityConfig> = aiEntityConfigs();

  // الحالة محفوظة في الـ service (والشات في localStorage) عشان لو المستخدم راح صفحة تانية ورجع ميضيعش شغله
  readonly text = signal('');
  readonly attachments = signal<AiAttachment[]>([]);
  readonly messages = signal<ChatMsg[]>(loadChat());

  // ─────────────────────────── Chat ───────────────────────────

  /** يبعت رسالة المستخدم (نص + ملفات) ويستنى رد المساعد */
  async send(signal?: AbortSignal): Promise<ChatMsg> {
    const text = this.text().trim();
    const atts = this.attachments();
    if (!text && !atts.length) throw new Error('EMPTY');

    const userMsg: ChatMsg = { id: uid(), role: 'user', text, files: atts.map((a) => ({ name: a.name, kind: a.kind })), at: isoNow() };
    const history = this.messages();
    this.messages.set([...history, userMsg]);
    this.text.set('');
    this.attachments.set([]);

    try {
      const context = await this.buildContext();
      const contents = this.historyContents(history);
      contents.push({ role: 'user', parts: this.userParts(text, atts) });
      const raw = await this.gemini.chatJson<any>(this.systemPrompt(context), contents, signal);
      const plan = this.normalizePlan(raw);
      const reply: ChatMsg = { id: uid(), role: 'assistant', text: plan.summary, plan, at: isoNow() };
      // خطة جديدة فيها actions → الخطة اللي قبلها (لو ماتحفظتش) بقت قديمة
      if (plan.actions.length) for (const m of this.messages()) if (m.plan && !m.plan.saved) m.plan.superseded = true;
      this.messages.update((list) => [...list, reply]);
      this.persist();
      return reply;
    } catch (e) {
      // الرسالة ماتبعتتش: نرجّع النص والملفات عشان يقدر يبعت تاني
      this.messages.set(history);
      this.text.set(text);
      this.attachments.set(atts);
      throw e;
    }
  }

  clearChat(): void {
    this.messages.set([]);
    this.persist();
  }

  /** بعد أي تعديل على خطة في الشات (أو بعد الحفظ) */
  touch(): void {
    this.messages.update((l) => [...l]);
    this.persist();
  }

  private userParts(text: string, atts: AiAttachment[]): AiPart[] {
    const parts: AiPart[] = [];
    if (text) parts.push({ text });
    for (const a of atts) {
      if (a.kind === 'text') parts.push({ text: `[Attached text file "${a.name}" — e.g. WhatsApp chat export]\n` + (a.text || '').slice(0, 200_000) });
      else if (a.data) {
        parts.push({ text: `[Attached ${a.kind} "${a.name}"]` });
        parts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
      }
    }
    if (!parts.length) parts.push({ text: '(empty)' });
    return parts;
  }

  /** آخر رسايل الشات كـ history (الملفات القديمة مابتتبعتش تاني، ردود المساعد فيها اللي اتفهم منها) */
  private historyContents(history: ChatMsg[]): ChatContent[] {
    const out: ChatContent[] = [];
    for (const m of history.slice(-14)) {
      if (m.role === 'user') {
        const files = m.files?.length ? '\n[files sent earlier: ' + m.files.map((f) => f.kind + ' "' + f.name + '"').join(', ') + ']' : '';
        out.push({ role: 'user', parts: [{ text: (m.text || '') + files || '(files)' }] });
      } else if (m.plan) {
        const p = m.plan;
        const state = p.saved ? 'SAVED by the user (already in CONTEXT, do not propose again)' : p.superseded ? 'replaced by a newer plan' : 'PENDING — not saved yet';
        const actions = p.actions.map((a) => ({ ref: a.ref, kind: a.kind, entity: a.entity, id: a.id, values: a.values, include: a.include }));
        out.push({ role: 'model', parts: [{ text: JSON.stringify({ reply: p.summary, questions: p.questions, actions, suggestions: p.suggestions || [], status: state }) }] });
      }
    }
    // Gemini محتاج الأدوار تتبادل: ندمج المتتالي من نفس الدور
    const merged: ChatContent[] = [];
    for (const c of out) {
      const prev = merged[merged.length - 1];
      if (prev && prev.role === c.role) prev.parts.push(...c.parts);
      else merged.push({ role: c.role, parts: [...c.parts] });
    }
    if (merged[0]?.role === 'model') merged.shift();
    if (merged[merged.length - 1]?.role === 'user') merged.push({ role: 'model', parts: [{ text: '{"reply":"","questions":[],"actions":[]}' }] });
    return merged;
  }

  private persist(): void {
    try {
      localStorage.setItem(CHAT_KEY, JSON.stringify(this.messages().slice(-40)));
    } catch {
      /* ignore */
    }
  }

  private normalizePlan(raw: any): AiPlan {
    const actions: AiAction[] = [];
    for (const a of Array.isArray(raw?.actions) ? raw.actions : []) {
      if (!a || !KINDS.has(a.kind)) continue;
      if ((a.kind === 'create' || a.kind === 'update') && !this.configs[a.entity]) continue;
      const values = a.values && typeof a.values === 'object' ? { ...a.values } : {};
      if (a.kind === 'invoice' && !Array.isArray(values['items'])) values['items'] = [];
      actions.push({ ref: a.ref ? String(a.ref) : undefined, kind: a.kind, entity: a.entity, id: a.id ? String(a.id) : undefined, values, note: a.note ? String(a.note) : '', include: a.include !== false });
    }
    const list = (x: any, n: number) => (Array.isArray(x) ? x.map(String).filter(Boolean).slice(0, n) : []);
    return {
      summary: String(raw?.reply ?? raw?.summary ?? ''),
      questions: list(raw?.questions, 3),
      suggestions: list(raw?.suggestions, 2),
      actions,
    };
  }

  // ─────────────────────────── Prompt ───────────────────────────

  private async buildContext(): Promise<Record<string, any>> {
    const [clients, employees, projects, packages, clientPackages, tasks, invoices, campaigns] = await Promise.all([
      this.db.clients.toArray(),
      this.db.employees.toArray(),
      this.db.projects.toArray(),
      this.db.packages.toArray(),
      this.db.clientPackages.toArray(),
      this.db.tasks.toArray(),
      this.db.invoices.toArray(),
      this.db.campaigns.toArray(),
    ]);
    const openTasks = tasks
      .filter((t) => t.status !== 'completed')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 150);
    return {
      clients: clients.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, company: c.companyName || undefined, brand: c.brandName || undefined, phone: c.phone || c.whatsapp || undefined, status: c.status })),
      employees: employees.filter((e) => !e.archived && e.employmentStatus !== 'terminated').map((e) => ({ id: e.id, name: e.fullName, department: e.department, title: e.jobTitle || undefined })),
      projects: projects.filter((p) => !p.archived && p.status !== 'cancelled').map((p) => ({ id: p.id, name: p.name, clientId: p.clientId, status: p.status, deadline: p.deadline })),
      packages: packages.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, price: p.price, services: p.services })),
      clientPackages: clientPackages.filter((c) => c.status === 'active').map((c) => ({ id: c.id, clientId: c.clientId, packageId: c.packageId, customPrice: c.customPrice })),
      openTasks: openTasks.map((t) => ({ id: t.id, title: t.title, clientId: t.clientId, assigneeId: t.assigneeId, status: t.status, dueDate: t.dueDate })),
      openInvoices: invoices
        .filter((i) => i.status === 'issued' || i.status === 'partial')
        .map((i) => ({ id: i.id, number: i.number, clientId: i.clientId, total: i.total, paid: i.amountPaid, remaining: Math.round((i.total - i.amountPaid) * 100) / 100, dueDate: i.dueDate })),
      campaigns: campaigns.filter((c) => c.status === 'active' || c.status === 'draft').map((c) => ({ id: c.id, name: c.name, clientId: c.clientId, status: c.status })),
    };
  }

  private systemPrompt(context: Record<string, any>): string {
    const entities = Object.values(this.configs)
      .map((c) => `- "${c.table}" (${c.singular.en} / ${c.singular.ar}):\n${describeFields(c.fields)}`)
      .join('\n');
    const today = cairoDate();
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Africa/Cairo' }).format(new Date());
    return `You are the AI assistant inside BENZED OS, the management system of a digital marketing & software agency in Egypt (currency EGP, timezone Africa/Cairo). Today is ${weekday} ${today}.
You chat with the agency owner. He sends text, voice notes, WhatsApp chat exports, screenshots or PDFs. You:
(a) turn what he says into database ACTIONS (he reviews and confirms them; you never save),
(b) ask short questions when something important is missing or unclear,
(c) answer quick questions about his data from CONTEXT,
(d) give a short business suggestion only when it is clearly useful.

STYLE — very important:
- Egyptian Arabic, direct, no greetings, no filler, no repeating what he said.
- "reply": max 2 short sentences.
- "questions": max 3, each one short (under ~12 words), only things that change the data. Don't ask about optional details.
- "suggestions": 0-2 short practical tips (under ~15 words each), only when valuable (e.g. "اعمل فاتورة أول شهر دلوقتي عشان تتابع التحصيل"). Usually [].

Return ONLY a JSON object:
{"reply": string, "questions": string[], "actions": Action[], "suggestions": string[]}

CONVERSATION:
- Earlier assistant turns in the history are your previous JSON replies with a "status".
- If the newest message answers your questions or corrects a PENDING plan, return the FULL corrected list of actions (it replaces the pending plan).
- If the message is only a question or chit-chat, return "actions": [] (the pending plan stays as is).
- Never re-propose actions whose status is SAVED.
- If important info is missing, still return the actions you can, leave the unknown fields out, and ask about them.

Action shapes, in execution order:
  {"ref":"a1","kind":"create","entity":"<table>","values":{...},"note":"<very short Arabic reason>"}
  {"kind":"update","entity":"<table>","id":"<existing id from CONTEXT>","values":{ONLY changed fields},"note":"..."}
  {"ref":"i1","kind":"invoice","values":{...},"note":"..."}
  {"kind":"payment","values":{...},"note":"..."}
  {"kind":"transaction","values":{...},"note":"..."}
A later action can point to a record created by an earlier action with "@<ref>" (e.g. "clientId":"@a1"). Give every create and invoice action a unique ref.

RULES
1. Reuse existing records from CONTEXT. Match clients loosely by name / company / brand / phone across Arabic, English and Franco spellings. Never create a duplicate client, employee or package.
2. Only fill fields you actually know. Never invent emails, phone numbers, prices or amounts. Omit unknown optional fields. For a missing REQUIRED date you may choose a sensible date and say so in "note". For missing money amounts: ask in "questions" and do not create the money action until he answers.
3. Resolve relative dates (بكرة، الخميس الجاي، أول الشهر، آخر الشهر) against today. Always YYYY-MM-DD.
4. Monthly contract / retainer ("اتعاقدت مع ... بمبلغ ... في الشهر"): create the client if new (status "active", startDate). Then a "clientPackages" record (status "active", startDate). If an existing package matches the services, use its id and set customPrice when the price differs. Otherwise first create a "packages" record (name "<client name> - Custom", price = monthly amount, qty_* fields for the quantities mentioned, active true) and reference it. Do not create an invoice unless billing / invoice / payment is mentioned.
5. One-off work (website, app, store, campaign setup...): a "projects" record (budget = agreed total).
6. Deliverables and to-dos ("هعمل لهم كذا وكذا") → one "tasks" record per item, linked to clientId / projectId. If a department is mentioned and exactly one active employee is in it, assign them; otherwise leave assigneeId empty and mention the department in description.
7. Money received from a client: if CONTEXT.openInvoices has an open invoice for that client → "payment" on it (amount ≤ remaining). Otherwise create an "invoice" (issue: true) and then a "payment" with invoiceId "@<invoice ref>". Money spent by the agency (subscriptions, freelancers, ads budget paid by the agency, rent, salaries, equipment...) → "transaction" with type "expense" and the best category. Other income without a client invoice → "transaction" type "income".
8. Content / posts plan → "contentItems". Ad campaigns → "campaigns". A client's social pages → "socialAccounts". Hours an employee worked → "workSessions". New team member → "employees".
9. Status or detail changes on existing records (خلصت التاسك، العميل وقف، غيّر الديدلاين) → "update" with the existing id and only the changed fields.
10. WhatsApp chats: extract only what was actually agreed (final price, deliverables, deadlines, payments sent). Ignore greetings and offers that were not accepted. Chat lines from the agency side are the user.
11. Nothing to save → "actions": [].

ENTITIES for create / update:
${entities}

"invoice" values:
${describeFields(INVOICE_FIELDS)}
    - ${INVOICE_ITEM_HINT}

"payment" values:
${describeFields(PAYMENT_FIELDS)}

"transaction" values:
${describeFields(TRANSACTION_FIELDS)}
    expense categories: ${EXPENSE_CATEGORIES.map((c) => c.value + ' (' + c.label.en + ')').join(', ')}
    income categories: ${INCOME_CATEGORIES.map((c) => c.value + ' (' + c.label.en + ')').join(', ')}
Payment methods: ${PAYMENT_METHODS.map((m) => m.value).join(', ')}. Service types: ${SERVICE_TYPES.map((s) => s.value).join(', ')}.

CONTEXT (existing data):
${JSON.stringify(context)}`;
  }

  // ─────────────────────────── Fields helpers (الواجهة بتستعملها) ───────────────────────────

  fieldsFor(a: AiAction): FieldDef[] {
    if (a.kind === 'invoice') return INVOICE_FIELDS;
    if (a.kind === 'payment') return PAYMENT_FIELDS;
    if (a.kind === 'transaction') return TRANSACTION_FIELDS;
    return this.configs[a.entity || '']?.fields || [];
  }

  /** اسم يوصف الـ action في الواجهة */
  actionTitle(a: AiAction, lang: 'en' | 'ar'): string {
    const ar = lang === 'ar';
    if (a.kind === 'invoice') return ar ? 'فاتورة جديدة' : 'New invoice';
    if (a.kind === 'payment') return ar ? 'تسجيل دفعة' : 'Record payment';
    if (a.kind === 'transaction') return a.values['type'] === 'income' ? (ar ? 'إيراد' : 'Income') : ar ? 'مصروف' : 'Expense';
    const c = this.configs[a.entity || ''];
    const name = c ? c.singular[lang] : a.entity;
    return a.kind === 'update' ? (ar ? 'تعديل ' : 'Update ') + name : (ar ? 'إضافة ' : 'New ') + name;
  }

  /** عنوان مختصر للسجل اللي هيتعمل (للـ @refs في القوايم) */
  actionLabel(a: AiAction): string {
    const v = a.values;
    return String(v['name'] || v['title'] || v['fullName'] || v['accountName'] || v['description'] || a.ref || '');
  }

  // ─────────────────────────── Execute ───────────────────────────

  /** بينفّذ الـ actions المختارة كلها أو ولا واحدة */
  async execute(plan: AiPlan): Promise<void> {
    const chosen = plan.actions.map((a, i) => ({ a, i })).filter((x) => x.a.include);
    if (!chosen.length) throw new Error('No actions selected.');
    for (const a of plan.actions) {
      a.status = undefined;
      a.error = undefined;
    }
    const results = new Map<number, { id: string; label: string; route?: any[] }>();
    try {
      await this.db.transaction('rw', this.db.tables, async () => {
        const refs = new Map<string, string>();
        for (const { a, i } of chosen) {
          try {
            const r = await this.runOne(a, refs, plan);
            if (a.ref) refs.set(a.ref, r.id);
            results.set(i, r);
          } catch (e: any) {
            throw new ActionError(i, String(e?.message || e));
          }
        }
      });
    } catch (e: any) {
      if (e instanceof ActionError) {
        plan.actions[e.index].status = 'error';
        plan.actions[e.index].error = e.message;
      }
      this.touch();
      throw e;
    }
    for (const [i, r] of results) {
      const a = plan.actions[i];
      a.status = 'done';
      a.resultId = r.id;
      a.resultLabel = r.label;
      a.resultRoute = r.route;
    }
    plan.saved = true;
    this.touch();
  }

  private async runOne(a: AiAction, refs: Map<string, string>, plan: AiPlan): Promise<{ id: string; label: string; route?: any[] }> {
    const resolve = (v: any) => this.resolveRef(v, refs, plan);

    if (a.kind === 'create' || a.kind === 'update') {
      const cfg = this.configs[a.entity || ''];
      if (!cfg) throw new Error('Unknown table: ' + a.entity);
      return a.kind === 'create' ? this.createEntity(cfg, a.values, resolve) : this.updateEntity(cfg, resolve(a.id), a.values, resolve);
    }

    if (a.kind === 'invoice') {
      const iv = { ...a.values };
      if (!iv['dueDate']) iv['dueDate'] = iv['issueDate'] || cairoDate();
      const v = await this.coerceAll(INVOICE_FIELDS, iv, resolve, true);
      const items = (Array.isArray(a.values['items']) ? a.values['items'] : []).map((it: any) => ({
        description: String(it?.description || ''),
        service: SERVICE_TYPES.some((s) => s.value === it?.service) ? it.service : 'other',
        quantity: num(it?.quantity ?? 1),
        unitPrice: num(it?.unitPrice ?? 0),
      }));
      const inv = await this.accounting.saveInvoice(
        { clientId: v['clientId'], projectId: v['projectId'], items, discount: v['discount'] || 0, taxRate: v['taxRate'] || 0, issueDate: v['issueDate'], dueDate: v['dueDate'], notes: v['notes'] || '' },
        v['issue'] !== false,
      );
      return { id: inv.id, label: inv.number + ' · ' + fmt.money(inv.total, 'en'), route: ['/accounting/invoices'] };
    }

    if (a.kind === 'payment') {
      const v = await this.coerceAll(PAYMENT_FIELDS, a.values, resolve, true, true);
      let invoiceId = v['invoiceId'];
      if (invoiceId && !(await this.db.invoices.get(invoiceId))) {
        const byNumber = await this.db.invoices.where('number').equals(invoiceId).first();
        if (byNumber) invoiceId = byNumber.id;
      }
      const p = await this.accounting.recordPayment({ invoiceId, amount: v['amount'], date: v['date'], method: v['method'], reference: v['reference'] || '', notes: v['notes'] || '' });
      return { id: p.id, label: p.number + ' · ' + fmt.money(p.amount, 'en'), route: ['/accounting/payments'] };
    }

    // transaction
    const v = await this.coerceAll(TRANSACTION_FIELDS, a.values, resolve, true);
    const t = await this.accounting.recordTransaction({ ...v, type: v['type'], amount: v['amount'], category: v['category'], date: v['date'] } as any);
    return { id: t.id, label: fmt.money(t.amount, 'en') + (t.description ? ' · ' + t.description : ''), route: ['/accounting/transactions'] };
  }

  private async createEntity(cfg: EntityConfig, values: Record<string, any>, resolve: (v: any) => any) {
    const model: Record<string, any> = {};
    for (const f of cfg.fields) model[f.key] = fieldDefault(f);
    Object.assign(model, cfg.defaults ? cfg.defaults() : {});
    const coerced = await this.coerceAll(cfg.fields, values, resolve, false);
    for (const [k, v] of Object.entries(coerced)) if (v !== undefined) model[k] = v;

    const value: Record<string, any> = {};
    for (const f of cfg.fields) value[f.key] = this.finalize(f, model[f.key]);
    for (const [k, v] of Object.entries(model)) if (!(k in value)) value[k] = v; // defaults() الإضافية زي archived
    this.checkRequired(cfg.fields, value);
    await this.checkLookups(cfg.fields, value);
    this.checkValidate(cfg, value);

    const final = cfg.beforeSave ? await cfg.beforeSave(value, null) : value;
    const saved = cfg.persist ? await cfg.persist(final, null) : await new Repo<any>(this.repos.table(cfg.table)).create(final);
    const title = cfg.titleOf(saved);
    await this.activity.log('created', cfg.table, saved?.id, cfg.singular.en + ' created (AI): ' + title, 'تم إنشاء ' + cfg.singular.ar + ' (المساعد): ' + title);
    return { id: saved.id, label: title, route: cfg.detailRoute ? cfg.detailRoute(saved) : undefined };
  }

  private async updateEntity(cfg: EntityConfig, id: string, values: Record<string, any>, resolve: (v: any) => any) {
    const existing = id ? await this.repos.table(cfg.table).get(id) : undefined;
    if (!existing) throw new Error('Record not found to update (' + cfg.singular.en + ').');
    const base = cfg.toForm ? cfg.toForm(existing) : { ...existing };
    const changes = await this.coerceAll(cfg.fields, values, resolve, false);

    const value: Record<string, any> = {};
    for (const f of cfg.fields) value[f.key] = this.finalize(f, f.key in changes && changes[f.key] !== undefined ? changes[f.key] : base[f.key]);
    this.checkRequired(cfg.fields, value);
    await this.checkLookups(cfg.fields, value);
    this.checkValidate(cfg, value);

    const final = cfg.beforeSave ? await cfg.beforeSave(value, existing) : value;
    const saved = cfg.persist ? await cfg.persist(final, existing) : await new Repo<any>(this.repos.table(cfg.table)).update(existing.id, final);
    const title = cfg.titleOf(saved);
    await this.activity.log('updated', cfg.table, saved?.id, cfg.singular.en + ' updated (AI): ' + title, 'تم تعديل ' + cfg.singular.ar + ' (المساعد): ' + title);
    return { id: saved.id, label: title, route: cfg.detailRoute ? cfg.detailRoute(saved) : undefined };
  }

  /** نفس تحويلات الفورم: الأرقام أرقام، النص متقصوص، الـ select الفاضي undefined */
  private finalize(f: FieldDef, v: any): any {
    if (f.type === 'number' || f.type === 'money') return v === '' || v === undefined || v === null ? 0 : Number(v);
    if (f.type === 'checkbox') return !!v;
    if (f.type === 'multiselect') return Array.isArray(v) ? v : [];
    if (typeof v === 'string') v = v.trim();
    if (f.type === 'select' && f.lookup && v === '') return undefined;
    return v;
  }

  /** بيحوّل قيم الـ AI لأنواع الحقول ويتأكد منها. withDefaults = يكمّل القيم الافتراضية (للـ actions المحاسبية) */
  private async coerceAll(fields: FieldDef[], values: Record<string, any>, resolve: (v: any) => any, withDefaults: boolean, required = withDefaults): Promise<Record<string, any>> {
    const out: Record<string, any> = {};
    for (const f of fields) {
      let v = values[f.key];
      if ((v === undefined || v === null || v === '') && withDefaults) v = fieldDefault(f);
      if (v === undefined || v === null || v === '') continue;
      out[f.key] = this.coerce(f, v, resolve);
    }
    if (required) {
      this.checkRequired(fields, out);
      await this.checkLookups(fields, out);
    }
    return out;
  }

  private coerce(f: FieldDef, v: any, resolve: (v: any) => any): any {
    const label = f.label.en;
    if (f.type === 'multiselect') return (Array.isArray(v) ? v : String(v).split(',')).map((x) => resolve(String(x).trim())).filter(Boolean);
    if (f.lookup) return resolve(String(v));
    if (f.type === 'number' || f.type === 'money') {
      const n = num(v);
      if (!Number.isFinite(n)) throw new Error(label + ': invalid number');
      if (f.min !== undefined && n < f.min) throw new Error(label + ': must be ≥ ' + f.min);
      if (f.max !== undefined && n > f.max) throw new Error(label + ': must be ≤ ' + f.max);
      return n;
    }
    if (f.type === 'checkbox') return v === true || v === 'true' || v === 1;
    if (f.type === 'date') {
      const s = String(v).slice(0, 10);
      if (!DATE_RE.test(s)) throw new Error(label + ': invalid date (' + v + ')');
      return s;
    }
    if (f.options?.length) {
      const s = String(v);
      if (!f.options.some((o) => o.value === s)) throw new Error(label + ': invalid value "' + s + '"');
      return s;
    }
    return String(v);
  }

  private checkRequired(fields: FieldDef[], value: Record<string, any>): void {
    const missing = fields.filter((f) => f.required && f.type !== 'checkbox' && (value[f.key] === undefined || value[f.key] === null || value[f.key] === '')).map((f) => f.label.en);
    if (missing.length) throw new Error('Missing required: ' + missing.join(', '));
  }

  private async checkLookups(fields: FieldDef[], value: Record<string, any>): Promise<void> {
    for (const f of fields) {
      if (!f.lookup) continue;
      const ids: string[] = f.type === 'multiselect' ? value[f.key] || [] : value[f.key] ? [value[f.key]] : [];
      for (const id of ids) {
        if (f.lookup.table === 'invoices') continue; // ممكن يبقى رقم فاتورة، بيتحل في runOne
        if (!(await this.repos.table(f.lookup.table).get(id))) throw new Error(f.label.en + ': record not found (' + id + ')');
      }
    }
  }

  private checkValidate(cfg: EntityConfig, value: Record<string, any>): void {
    const errs = cfg.validate ? cfg.validate(value) : null;
    if (errs) {
      const first = Object.values(errs)[0];
      if (first) throw new Error(first.en);
    }
  }

  private resolveRef(v: any, refs: Map<string, string>, plan: AiPlan): any {
    if (typeof v !== 'string' || !v.startsWith('@')) return v;
    const ref = v.slice(1);
    const id = refs.get(ref);
    if (id) return id;
    const src = plan.actions.find((a) => a.ref === ref);
    if (src && !src.include) throw new Error('Depends on an excluded action (' + this.actionLabel(src) + ')');
    throw new Error('Reference not found: ' + v);
  }
}

function num(v: any): number {
  if (typeof v === 'number') return v;
  // أرقام عربي → إنجليزي، وشيل الفواصل والعملة
  const s = String(v)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[,\s٬]|ج\.?م|egp|جنيه/gi, '');
  return Number(s);
}
