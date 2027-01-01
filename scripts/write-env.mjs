#!/usr/bin/env node
/**
 * بيكتب src/app/core/config/supabase.env.ts من متغيرات البيئة.
 *
 * ليه: كود Benzed OS بيتبني وينتشر من أكتر من حساب (ريبو المبرمج + حساب محمد على Vercel).
 * قبل كده كان اللي بينشر لمحمد بيعمل تعديل يدوي في supabase.config.ts عشان يوجّه التطبيق
 * على مشروع Supabase بتاعه — وده معناه إن أي نشر جديد من الريبو كان ممكن يرجع يكتب في
 * قاعدة بيانات تانية من غير ما حد ياخد باله.
 *
 * دلوقتي: حط المتغيرين دول في إعدادات Vercel (Environment Variables) وخلاص:
 *   BENZED_SUPABASE_URL
 *   BENZED_SUPABASE_ANON_KEY
 * ولو مش موجودين، التطبيق بيستخدم القيم الافتراضية اللي في supabase.config.ts.
 *
 * ملاحظة: الـ anon key مش سر (الحماية الحقيقية هي RLS) وبيتكتب في الباندل على أي حال.
 */
import fs from 'node:fs';
import path from 'node:path';

const url = (process.env.BENZED_SUPABASE_URL || '').trim();
const anonKey = (process.env.BENZED_SUPABASE_ANON_KEY || '').trim();

const target = path.join('src', 'app', 'core', 'config', 'supabase.env.ts');
const body = `/**
 * ملف مولّد أوتوماتيك من scripts/write-env.mjs — متعدلوش يدوي.
 * القيم جاية من متغيرات البيئة BENZED_SUPABASE_URL / BENZED_SUPABASE_ANON_KEY.
 */
export const SUPABASE_ENV: { url: string; anonKey: string } = {
  url: ${JSON.stringify(url)},
  anonKey: ${JSON.stringify(anonKey)},
};
`;
fs.writeFileSync(target, body, 'utf8');
console.log(`[write-env] ${target} ${url ? '→ ' + url : '(defaults)'}`);
