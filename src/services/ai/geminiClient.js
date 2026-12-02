// @ts-check

const DEFAULT_TIMEOUT_MS = 25000;

/**
 * Map HTTP / network errors to clear Arabic messages without ever leaking the API key.
 */
function mapGeminiError(status, rawMessage) {
  const msg = (rawMessage || '').toLowerCase();
  if (status === 400 && msg.includes('api key')) return 'مفتاح Gemini API غير صالح. تأكد من نسخه بشكل صحيح.';
  if (status === 401 || status === 403) return 'تم رفض مفتاح API أو لا يملك صلاحية الوصول لهذا الموديل.';
  if (status === 404) return 'الموديل المحدد غير موجود أو غير متاح. تحقق من اسم الموديل (Model ID).';
  if (status === 429) return 'تم تجاوز حد الاستخدام أو الحصة المجانية (Rate limit / Quota exceeded). حاول لاحقاً.';
  if (status >= 500) return 'خطأ مؤقت في خوادم Google Gemini. حاول مرة أخرى بعد قليل.';
  return rawMessage ? `خطأ من Gemini: ${rawMessage}` : `تعذر الاتصال بخدمة Gemini (كود ${status}).`;
}

/**
 * Send a chat request directly from the browser to Google Gemini API.
 * @param {{ apiKey: string, model: string, systemInstruction: string, messages: Array<{ role: 'user' | 'model', text: string }>, timeoutMs?: number }} opts
 * @returns {Promise<{ ok: true, text: string } | { ok: false, error: string }>}
 */
export async function sendGeminiChat({ apiKey, model, systemInstruction, messages, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'مساعد الذكاء الاصطناعي يتطلب اتصالاً بالإنترنت.' };
  }
  const key = (apiKey || '').trim();
  const mdl = (model || '').trim();
  if (!key) return { ok: false, error: 'لم يتم إدخال مفتاح Gemini API.' };
  if (!mdl) return { ok: false, error: 'لم يتم تحديد اسم الموديل (Model ID).' };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const payload = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: messages.map((m) => ({
      role: m.role === 'model' ? 'model' : 'user',
      parts: [{ text: m.text }]
    }))
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);

    let data = null;
    try { data = await res.json(); } catch {}

    if (!res.ok) {
      const errMsg = data?.error?.message || '';
      return { ok: false, error: mapGeminiError(res.status, errMsg) };
    }

    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!text) return { ok: false, error: 'استجاب Gemini برد فارغ أو غير صالح.' };
    return { ok: true, text };
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      return { ok: false, error: 'انتهت مهلة الاتصال بـ Gemini (Timeout). تحقق من سرعة الإنترنت.' };
    }
    return { ok: false, error: 'فشل الاتصال بالشبكة. تأكد من اتصالك بالإنترنت أو أن المتصفح لا يحجب الطلب.' };
  }
}
