import { EntityConfig, FieldDef } from '../../shared/entity/entity.types';
import { clientConfig } from '../../features/clients/clients.config';
import { employeeConfig, workSessionConfig } from '../../features/team/team.config';
import { projectConfig } from '../../features/projects/projects.config';
import { taskConfig } from '../../features/tasks/tasks.config';
import { clientPackageConfig, packageConfig } from '../../features/packages/packages.config';
import { contentConfig } from '../../features/content/content.config';
import { socialConfig } from '../../features/social/social.config';
import { campaignConfig } from '../../features/campaigns/campaigns.config';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, PAYMENT_METHODS, SERVICE_TYPES } from '../constants/options';
import { cairoDate } from '../utils/date';

/**
 * الجداول اللي المساعد يقدر يضيف/يعدّل فيها.
 * بنستعمل نفس الـ EntityConfig بتاع الصفحات، فأي validation أو beforeSave موجود بيتطبق على شغل الـ AI كمان.
 * لازم تتنده جوه injection context.
 */
export function aiEntityConfigs(): Record<string, EntityConfig> {
  const list = [
    clientConfig(),
    employeeConfig(),
    projectConfig(),
    taskConfig(),
    packageConfig(),
    clientPackageConfig(),
    contentConfig(),
    socialConfig(),
    campaignConfig(),
    workSessionConfig(),
  ];
  const map: Record<string, EntityConfig> = {};
  for (const c of list) map[c.table] = c;
  return map;
}

/** وصف الحقول للـ prompt */
export function describeFields(fields: FieldDef[]): string {
  return fields
    .map((f) => {
      let t: string = f.type;
      if (f.options?.length) t = 'one of [' + f.options.map((o) => o.value).join(' | ') + ']';
      else if (f.lookup) t = 'id from "' + f.lookup.table + '" (existing id or @ref)';
      else if (f.type === 'money') t = 'number (EGP)';
      else if (f.type === 'date') t = 'date YYYY-MM-DD';
      else if (f.type === 'checkbox') t = 'boolean';
      else if (f.type === 'multiselect') t = 'array of ids';
      const flags = [f.required ? 'REQUIRED' : '', f.default !== undefined ? 'default ' + JSON.stringify(f.default) : ''].filter(Boolean).join(', ');
      return `    - ${f.key}: ${t}${flags ? ' (' + flags + ')' : ''} — ${f.label.en}`;
    })
    .join('\n');
}

/** حقول الـ actions المحاسبية (مش EntityConfig) — بتتستعمل في الـ prompt وفي شاشة المراجعة */
export const INVOICE_FIELDS: FieldDef[] = [
  { key: 'clientId', label: { en: 'Client', ar: 'العميل' }, type: 'select', lookup: { table: 'clients', label: 'name' }, required: true },
  { key: 'projectId', label: { en: 'Project', ar: 'المشروع' }, type: 'select', lookup: { table: 'projects', label: 'name' } },
  { key: 'issueDate', label: { en: 'Issue date', ar: 'تاريخ الإصدار' }, type: 'date', required: true, default: '$today' },
  { key: 'dueDate', label: { en: 'Due date', ar: 'تاريخ الاستحقاق' }, type: 'date', required: true },
  { key: 'discount', label: { en: 'Discount (EGP)', ar: 'الخصم (ج.م)' }, type: 'money', default: 0 },
  { key: 'taxRate', label: { en: 'Tax rate %', ar: 'نسبة الضريبة %' }, type: 'number', default: 0 },
  { key: 'issue', label: { en: 'Issue now (post to ledger)', ar: 'إصدار الآن (ترحيل للدفاتر)' }, type: 'checkbox', default: true },
  { key: 'notes', label: { en: 'Notes', ar: 'ملاحظات' }, type: 'textarea' },
];

export const PAYMENT_FIELDS: FieldDef[] = [
  { key: 'invoiceId', label: { en: 'Invoice', ar: 'الفاتورة' }, type: 'select', lookup: { table: 'invoices', label: 'number' }, required: true },
  { key: 'amount', label: { en: 'Amount (EGP)', ar: 'المبلغ (ج.م)' }, type: 'money', required: true },
  { key: 'date', label: { en: 'Date', ar: 'التاريخ' }, type: 'date', required: true, default: '$today' },
  { key: 'method', label: { en: 'Method', ar: 'طريقة الدفع' }, type: 'select', options: PAYMENT_METHODS, required: true, default: 'cash' },
  { key: 'reference', label: { en: 'Reference', ar: 'مرجع' }, type: 'text' },
  { key: 'notes', label: { en: 'Notes', ar: 'ملاحظات' }, type: 'textarea' },
];

export const TRANSACTION_FIELDS: FieldDef[] = [
  {
    key: 'type',
    label: { en: 'Type', ar: 'النوع' },
    type: 'select',
    required: true,
    options: [
      { value: 'expense', label: { en: 'Expense', ar: 'مصروف' } },
      { value: 'income', label: { en: 'Income', ar: 'إيراد' } },
    ],
  },
  { key: 'amount', label: { en: 'Amount (EGP)', ar: 'المبلغ (ج.م)' }, type: 'money', required: true },
  { key: 'category', label: { en: 'Category', ar: 'التصنيف' }, type: 'select', options: [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES], required: true },
  { key: 'date', label: { en: 'Date', ar: 'التاريخ' }, type: 'date', required: true, default: '$today' },
  { key: 'description', label: { en: 'Description', ar: 'الوصف' }, type: 'text' },
  { key: 'paymentMethod', label: { en: 'Payment method', ar: 'طريقة الدفع' }, type: 'select', options: PAYMENT_METHODS, default: 'cash' },
  { key: 'paid', label: { en: 'Paid (expense)', ar: 'مدفوع (للمصروف)' }, type: 'checkbox', default: true },
  { key: 'clientId', label: { en: 'Client', ar: 'العميل' }, type: 'select', lookup: { table: 'clients', label: 'name' } },
  { key: 'projectId', label: { en: 'Project', ar: 'المشروع' }, type: 'select', lookup: { table: 'projects', label: 'name' } },
  { key: 'employeeId', label: { en: 'Employee', ar: 'الموظف' }, type: 'select', lookup: { table: 'employees', label: 'fullName' } },
  { key: 'supplier', label: { en: 'Supplier', ar: 'المورد' }, type: 'text' },
  { key: 'service', label: { en: 'Service', ar: 'الخدمة' }, type: 'select', options: SERVICE_TYPES },
  { key: 'notes', label: { en: 'Notes', ar: 'ملاحظات' }, type: 'textarea' },
];

export const INVOICE_ITEM_HINT = 'items: array of { description: string, service: one of [' + SERVICE_TYPES.map((s) => s.value).join(' | ') + '], quantity: number, unitPrice: number } (REQUIRED, at least one)';

/** القيمة الافتراضية لحقل (بيفهم '$today') */
export function fieldDefault(f: FieldDef): any {
  if (f.default === '$today') return cairoDate();
  if (f.type === 'multiselect' && f.default === undefined) return [];
  return f.default;
}
