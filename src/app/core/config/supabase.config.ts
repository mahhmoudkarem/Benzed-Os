/**
 * إعدادات Supabase.
 * الـ URL والـ anon key بتوع Supabase مش أسرار: الحماية الحقيقية هي Row Level Security في الداتابيز
 * (اليوزر مايقدرش يقرا أو يكتب غير السجلات بتاعته).
 * هاتهم من: Supabase Dashboard → Project Settings → API (أو Data API).
 */
export const SUPABASE_CONFIG = {
  url: 'https://gilhbufypypvswhzzdwb.supabase.co',
  anonKey: 'sb_publishable_PAqTuU9OiXfoc8ekTim2zw_Yvg6X_J5',
  /**
   * لو كتب في خانة اليوزر اسم من غير "@" بنكمّله بالدومين ده.
   * يعني "admin" تبقى "admin@benzed.app" — لازم تعمل اليوزر في Supabase بنفس الإيميل ده.
   */
  usernameDomain: 'benzed.app',
} as const;
