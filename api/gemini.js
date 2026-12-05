/**
 * Vercel Serverless Function: POST /api/gemini
 *
 * بيكلم Gemini بالمفتاح اللي في Vercel Environment Variables، فالمفتاح عمره ما بيوصل للمتصفح.
 * وبيتأكد إن اللي بيطلب عامل login في Supabase، فمحدش يقدر يستعمل مفتاحك من برا السيستم.
 *
 * Environment Variables:
 *   GEMINI_API_KEY          مفتاح Gemini (سري)                         — مطلوب
 *   SUPABASE_URL            نفس الـ Project URL                          — مطلوب
 *   SUPABASE_ANON_KEY       نفس الـ publishable / anon key               — مطلوب
 *   GEMINI_MODEL            الافتراضي gemini-flash-latest                — اختياري
 *   GEMINI_FALLBACK_MODEL   لو الأساسي عليه ضغط (503) — الافتراضي gemini-flash-lite-latest
 *
 * السرعة:
 *  - "التفكير" (thinking) بيتقلّل لأقل مستوى، لأن استخراج الداتا مش محتاج تفكير طويل
 *  - لو Gemini رد 503 (ضغط) بنعيد مرة، وبعدين بنجرب الموديل الاحتياطي
 */

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';

// أنسب شكل لإعدادات الـ thinking (بيتحفظ طول ما الـ function دافية)
// Gemini 3: thinkingLevel | Gemini 2.5: thinkingBudget | غيرهم: من غير
const THINKING_VARIANTS = [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }, { thinkingBudget: 0 }, null];
const thinkingIndex = {};

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const key = process.env.GEMINI_API_KEY;
  const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  const primary = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const fallback = process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest';
  if (!key || !supabaseUrl || !supabaseKey) {
    return res.status(500).json({ error: 'Server is missing GEMINI_API_KEY, SUPABASE_URL or SUPABASE_ANON_KEY environment variables.' });
  }

  // ── لازم يكون عامل login ──
  const auth = req.headers['authorization'] || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Not signed in.' });
  try {
    const who = await fetch(supabaseUrl + '/auth/v1/user', { headers: { Authorization: auth, apikey: supabaseKey } });
    if (!who.ok) return res.status(401).json({ error: 'Session expired. Sign in again.' });
  } catch {
    return res.status(502).json({ error: 'Could not verify the session.' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};

  let contents;
  if (body.test) contents = [{ role: 'user', parts: [{ text: 'Reply with the word OK.' }] }];
  else if (Array.isArray(body.contents)) contents = body.contents.filter((c) => c && (c.role === 'user' || c.role === 'model') && Array.isArray(c.parts));
  else contents = [{ role: 'user', parts: Array.isArray(body.parts) ? body.parts : [] }];

  const base = {
    systemInstruction: body.system ? { parts: [{ text: String(body.system) }] } : undefined,
    contents,
    generationConfig: body.test ? {} : { responseMimeType: 'application/json', temperature: 0.2 },
  };

  // الأساسي، إعادة مرة لو فيه ضغط، وبعدين الاحتياطي
  const attempts = [primary, primary, fallback].filter((m, i, a) => m && (i < 2 || m !== primary));
  let last = { status: 500, error: 'Unknown error' };
  for (let i = 0; i < attempts.length; i++) {
    const model = attempts[i];
    if (i === 1) await sleep(800);
    const r = await callModel(key, model, base);
    if (r.ok) return res.status(200).json({ model, ...r.data });
    last = r;
    if (r.status !== 503 && r.status !== 500) break; // 429 (الحد) أو 400: مفيش فايدة نعيد
  }
  return res.status(last.status).json({ error: last.error });
};

async function callModel(key, model, base) {
  let idx = thinkingIndex[model] ?? 0;
  for (; idx < THINKING_VARIANTS.length; idx++) {
    const thinking = THINKING_VARIANTS[idx];
    const payload = { ...base, generationConfig: { ...base.generationConfig, ...(thinking ? { thinkingConfig: thinking } : {}) } };
    let r;
    try {
      r = await fetch(`${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      return { ok: false, status: 502, error: 'Could not reach Gemini: ' + (e && e.message ? e.message : e) };
    }
    const data = await r.json().catch(() => null);
    const message = (data && data.error && data.error.message) || 'Gemini error ' + r.status;
    // الموديل مابيدعمش شكل الـ thinking ده → جرّب اللي بعده
    if (r.status === 400 && /thinking/i.test(message) && idx < THINKING_VARIANTS.length - 1) continue;
    if (r.ok) thinkingIndex[model] = idx;
    return r.ok ? { ok: true, data } : { ok: false, status: r.status, error: message };
  }
  return { ok: false, status: 400, error: 'Gemini rejected the request.' };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
