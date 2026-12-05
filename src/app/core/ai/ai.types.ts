/** أنواع الـ actions اللي Gemini بيرجّعها والمساعد بينفّذها بعد تأكيد المستخدم */

export type AiActionKind = 'create' | 'update' | 'invoice' | 'payment' | 'transaction';

export interface AiAction {
  /** مرجع للـ action ده (مثلًا "c1") عشان actions بعده تستعمله كـ "@c1" */
  ref?: string;
  kind: AiActionKind;
  /** للـ create / update: اسم الجدول (clients, tasks, ...) */
  entity?: string;
  /** للـ update: id السجل الموجود */
  id?: string;
  values: Record<string, any>;
  /** سبب أو ملاحظة من الـ AI على الـ action ده */
  note?: string;

  // ── حالة الواجهة (مش من Gemini) ──
  include: boolean;
  status?: 'done' | 'error';
  error?: string;
  resultId?: string;
  resultLabel?: string;
  resultRoute?: any[];
}

export interface AiPlan {
  summary: string;
  /** معلومات ناقصة أو حاجات محتاجة توضيح */
  questions: string[];
  actions: AiAction[];
  /** اقتراحات قصيرة مفيدة للشغل */
  suggestions?: string[];
  /** اتحفظت خلاص */
  saved?: boolean;
  /** فيه خطة أحدث منها في الشات (بعد ما المستخدم جاوب أو عدّل) */
  superseded?: boolean;
}

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** أسماء الملفات اللي اتبعتت (الملفات نفسها مابتتخزنش) */
  files?: { name: string; kind: AiAttachment['kind'] }[];
  /** رد المساعد: أسئلة + actions + اقتراحات */
  plan?: AiPlan;
  error?: string;
  at: string;
}

/** جزء من المدخلات بيتبعت لـ Gemini (نص أو ملف base64) */
export type AiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export interface AiAttachment {
  name: string;
  kind: 'audio' | 'image' | 'pdf' | 'text';
  mimeType: string;
  /** base64 للصور والصوت والـ PDF */
  data?: string;
  /** نص للـ txt (شات واتساب) */
  text?: string;
  size: number;
  previewUrl?: string;
}
