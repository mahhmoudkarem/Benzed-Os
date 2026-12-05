import { Injectable, inject } from '@angular/core';
import { DbService } from '../../core/services/db.service';
import { ToastService } from '../../core/services/toast.service';
import { LanguageService } from '../../core/services/LanguageService/language-service';
import { ActivityService } from '../../core/services/activity.service';
import { Task } from '../../core/models/business';
import { PRIORITY, optionLabel } from '../../core/constants/options';
import { openWhatsapp } from '../../core/utils/whatsapp';

/** إرسال التاسك للموظف المسؤول على واتساب (بيفتح الشات والرسالة جاهزة) */
@Injectable({ providedIn: 'root' })
export class TaskWhatsappService {
  private readonly db = inject(DbService).db;
  private readonly toast = inject(ToastService);
  private readonly lang = inject(LanguageService);
  private readonly activity = inject(ActivityService);

  async send(task: Task): Promise<void> {
    if (!task.assigneeId) {
      this.toast.warning(this.lang.t('Assign the task to an employee first.', 'اختار الموظف المسؤول عن التاسك الأول.'));
      return;
    }
    const [emp, client, project] = await Promise.all([
      this.db.employees.get(task.assigneeId),
      task.clientId ? this.db.clients.get(task.clientId) : undefined,
      task.projectId ? this.db.projects.get(task.projectId) : undefined,
    ]);
    if (!emp) return;
    const first = (emp.fullName || '').trim().split(/\s+/)[0];
    const lines = [
      `أهلًا ${first} 👋`,
      'عندك تاسك:',
      '',
      `📌 *${task.title}*`,
      client ? `👤 العميل: ${client.name}` : '',
      project ? `📁 المشروع: ${project.name}` : '',
      task.dueDate ? `📅 التسليم: ${formatDate(task.dueDate)}` : '',
      `⚡ الأولوية: ${optionLabel(PRIORITY, task.priority, 'ar')}`,
      task.estimatedHours ? `⏱ الوقت المتوقع: ${task.estimatedHours} ساعة` : '',
      task.description ? `\n📝 التفاصيل:\n${task.description}` : '',
      '',
      'ابعتلي أول ما تخلص 🙏',
    ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0));

    if (!openWhatsapp(emp.phone, lines.join('\n'))) {
      this.toast.warning(this.lang.t(`Add ${emp.fullName}'s phone number in the Team page first.`, `ضيف رقم ${emp.fullName} في صفحة الفريق الأول.`));
      return;
    }
    await this.activity.log('task_whatsapp', 'task', task.id, 'Task sent on WhatsApp to ' + emp.fullName + ': ' + task.title, 'اتبعتت التاسك على واتساب لـ ' + emp.fullName + ': ' + task.title);
  }
}

function formatDate(d: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d + 'T12:00:00'));
  } catch {
    return d;
  }
}
