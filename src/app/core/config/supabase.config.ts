/**
 * إعدادات Supabase.
 * الـ URL والـ anon key بتوع Supabase مش أسرار: الحماية الحقيقية هي Row Level Security في الداتابيز
 * (اليوزر مايقدرش يقرا أو يكتب غير السجلات بتاعته).
 * هاتهم من: Supabase Dashboard → Project Settings → API (أو Data API).
 */
import { SUPABASE_ENV } from './supabase.env';

export const SUPABASE_CONFIG = {
  /**
   * لو المتغيرات BENZED_SUPABASE_URL / BENZED_SUPABASE_ANON_KEY موجودة وقت البناء
   * (زي ما هي في Vercel) بتغلب على القيم الافتراضية اللي تحت.
   * كده النشر لمحمد مايحتاجش تعديل يدوي في الملف ده.
   */
  url: SUPABASE_ENV.url || 'https://gilhbufypypvswhzzdwb.supabase.co',
  anonKey: SUPABASE_ENV.anonKey || 'sb_publishable_PAqTuU9OiXfoc8ekTim2zw_Yvg6X_J5',
  /**
   * لو كتب في خانة اليوزر اسم من غير "@" بنكمّله بالدومين ده.
   * يعني "admin" تبقى "admin@benzed.app" — لازم تعمل اليوزر في Supabase بنفس الإيميل ده.
   */
  usernameDomain: 'benzed.app',
} as const;
