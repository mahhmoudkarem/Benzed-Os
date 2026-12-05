/**
 * Vercel Serverless Function: POST /api/gemini
 *
 * بيكلم Gemini بالمفتاح اللي في Vercel Environment Variables، فالمفتاح عمره ما بيوصل للمتصفح.
 * وبيتأكد إن اللي بيطلب عامل login في Supabase، فمحدش يقدر يستعمل مفتاحك من برا السيستم.
 *
 * Environment Variables المطلوبة في Vercel:
 *   GEMINI_API_KEY      مفتاح Gemini (سري)
 *   SUPABASE_URL        نفس الـ Project URL
 *   SUPABASE_ANON_KEY   نفس الـ publishable / anon key
 *   GEMINI_MODEL        (اختياري) الافتراضي gemini-flash-latest
 */

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const key = process.env.GEMINI_API_KEY;
  const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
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

  // ── اختبار الاتصال من صفحة الإعدادات ──
  const payload = body.test
    ? { contents: [{ role: 'user', parts: [{ text: 'Reply with the word OK.' }] }] }
    : {
        systemInstruction: body.system ? { parts: [{ text: String(body.system) }] } : undefined,
        contents: [{ role: 'user', parts: Array.isArray(body.parts) ? body.parts : [] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      };

  try {
    const r = await fetch(`${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) return res.status(r.status).json({ error: (data && data.error && data.error.message) || 'Gemini error ' + r.status });
    return res.status(200).json({ model, ...data });
  } catch (e) {
    return res.status(502).json({ error: 'Could not reach Gemini: ' + (e && e.message ? e.message : e) });
  }
};

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
