import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../supabase/supabase.service';
import { AiPart } from './ai.types';

export interface ChatContent {
  role: 'user' | 'model';
  parts: AiPart[];
}

/** Vercel بيرفض أي طلب أكبر من ~4.5MB، فبنوقف قبلها برسالة واضحة */
const MAX_REQUEST_BYTES = 4_200_000;

/**
 * بيكلم Gemini عن طريق Vercel Function (/api/gemini).
 * المفتاح في Vercel Environment Variables (GEMINI_API_KEY) ومش بيوصل للمتصفح خالص،
 * والـ function بتتأكد من الـ Supabase session قبل ما تكلم Gemini.
 */
@Injectable({ providedIn: 'root' })
export class GeminiClient {
  private readonly sb = inject(SupabaseService).client;

  /** بيرجّع JSON (الموديل مطلوب منه يرد JSON بس) */
  generateJson<T>(systemPrompt: string, parts: AiPart[], signal?: AbortSignal): Promise<T> {
    return this.chatJson<T>(systemPrompt, [{ role: 'user', parts }], signal);
  }

  /** محادثة كاملة (user / model بالتبادل) والرد JSON */
  async chatJson<T>(systemPrompt: string, contents: ChatContent[], signal?: AbortSignal): Promise<T> {
    const body = await this.call({ system: systemPrompt, contents }, signal);
    const cand = body?.candidates?.[0];
    const text = (cand?.content?.parts || [])
      .filter((p: any) => !p.thought && typeof p.text === 'string')
      .map((p: any) => p.text)
      .join('');
    if (!text) {
      const reason = cand?.finishReason || body?.promptFeedback?.blockReason || 'empty response';
      throw new Error('Gemini returned no answer (' + reason + ')');
    }
    return parseJson<T>(text);
  }

  /** اختبار الاتصال (من صفحة الإعدادات). بيرجّع اسم الموديل */
  async test(): Promise<string> {
    const body = await this.call({ test: true });
    return String(body?.model || '');
  }

  private async call(payload: Record<string, any>, signal?: AbortSignal): Promise<any> {
    const json = JSON.stringify(payload);
    if (json.length > MAX_REQUEST_BYTES) throw new Error('TOO_BIG');
    const { data } = await this.sb.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Not signed in.');
    const res = await fetch('/api/gemini', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: json,
    });
    const body = await res.json().catch(() => null);
    if (res.status === 413) throw new Error('TOO_BIG');
    if (res.status === 429) throw new Error('QUOTA');
    if (res.status === 503) throw new Error('BUSY');
    if (!res.ok) throw new Error(body?.error || 'Server error ' + res.status + (res.status === 404 ? ' (/api/gemini not found — run on Vercel or with "vercel dev")' : ''));
    return body;
  }
}

function parseJson<T>(text: string): T {
  const clean = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '');
  try {
    return JSON.parse(clean) as T;
  } catch {
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1)) as T;
    throw new Error('Could not read the AI response as JSON.');
  }
}

/** رسالة مفهومة لأخطاء الـ AI */
export function aiErrorMessage(e: any, t: (en: string, ar: string) => string): string {
  const msg = String(e?.message || e);
  if (msg === 'TOO_BIG') return t('Too large to send (max ~4 MB per request). Record a shorter voice note (about 1.5 min) or attach fewer images.', 'الطلب ده حجمه كبير (أقصى حاجة ~4 ميجا للطلب الواحد). سجّل فويس أقصر (حوالي دقيقة ونص) أو ارفع صور أقل.');
  if (msg === 'QUOTA') return t('Gemini free limit reached (too many requests per minute or per day). Wait a minute and try again; if it keeps happening the daily free quota is used up — it resets tomorrow, or enable billing on the key in Google AI Studio.', 'خلص الحد المجاني بتاع Gemini (طلبات كتير في الدقيقة أو في اليوم). استنى دقيقة وجرّب تاني، ولو فضلت تظهر يبقى الحد اليومي خلص وهيرجع بكرة، أو فعّل الـ billing على المفتاح من Google AI Studio.');
  if (msg === 'BUSY') return t('Gemini is overloaded right now. Try again in a few seconds.', 'Gemini عليه ضغط دلوقتي. جرّب تاني بعد ثواني.');
  return t('AI error: ', 'خطأ من الـ AI: ') + msg;
}
