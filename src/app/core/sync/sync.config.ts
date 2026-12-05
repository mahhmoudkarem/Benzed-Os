import { BACKUP_TABLES } from '../db/benzed-db';

/**
 * الجداول اللي بتتزامن بين الأجهزة.
 * مستبعد منها:
 *  - notifications: كل جهاز بيولّدها لوحده من نفس الداتا (ولو اتزامنت هتتكرر بنفس الـ key)
 *  - dailyReports: فيها ملف Excel (ArrayBuffer) وكل جهاز بيولّد تقاريره
 *  - backups: سجل النسخ الاحتياطي بتاع الجهاز نفسه
 */
const LOCAL_ONLY = new Set<string>(['notifications', 'dailyReports', 'backups']);

export const SYNC_TABLES: string[] = BACKUP_TABLES.filter((t) => !LOCAL_ONLY.has(t));

/**
 * جداول ممكن نحل فيها تعارض الـ unique index أوتوماتيك (نسخة السحابة تكسب).
 * الجداول المحاسبية (journalEntries / invoices / accounts) مش هنا: أي تعارض فيها بيظهر كتحذير ومابيتمسحش حاجة.
 */
export const AUTO_RESOLVE_TABLES = new Set<string>(['periods', 'packageUsage']);
