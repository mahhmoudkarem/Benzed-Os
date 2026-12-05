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
