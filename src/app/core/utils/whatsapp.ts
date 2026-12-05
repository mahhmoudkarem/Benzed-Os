/**
 * لينكات واتساب (wa.me): بتفتح شات الشخص والرسالة مكتوبة جاهزة، وإنت تدوس إرسال.
 */

/** رقم مصري زي 01012345678 أو +20 10 1234 5678 → 201012345678 */
export function normalizePhone(raw: string | undefined | null, defaultCountry = '20'): string {
  let d = String(raw || '').replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x)));
  d = d.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = defaultCountry + d.slice(1);
  return d.replace(/\D/g, '');
}

export function whatsappLink(phone: string | undefined | null, text: string): string | null {
  const n = normalizePhone(phone);
  if (n.length < 10) return null;
  return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
}

/** بيفتح واتساب. بيرجّع false لو الرقم مش موجود أو غلط */
export function openWhatsapp(phone: string | undefined | null, text: string): boolean {
  const url = whatsappLink(phone, text);
  if (!url) return false;
  window.open(url, '_blank', 'noopener');
  return true;
}
