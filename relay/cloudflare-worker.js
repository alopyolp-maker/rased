// راصد — وسيط CORS اختياري (Cloudflare Worker) لتشغيل الذكاء الاصطناعي الخارجي على رابط GitHub Pages.
// النشر:
//   1. أنشئ حساب Cloudflare مجاناً ثم Workers & Pages ← Create Worker.
//   2. الصق هذا الملف كاملاً واضغط Deploy.
//   3. ضع رابط العامل في التطبيق: التحليل الذكي ← «رابط وسيط اختياري (Relay)».
// ملاحظة أمنية:
//   - العامل يمرر المفتاح من جهازك إلى المزوّد فقط، ولا يخزّن أي طلب أو مفتاح.
//   - لا يحفظ أي شيء. إن أردت منع الآخرين من استخدامه، اضبط ALLOWED_ORIGINS أدناه على رابط تطبيقك.
//
// الصيغة التي يستخدمها التطبيق:  GET/POST  https://<worker>/?url=<encoded target url>

const ALLOWED_HOSTS = ['coarena.ai', '100miliongrok.top', 'api.openai.com', 'api.anthropic.com'];
// غيّر هذا إلى رابط تطبيقك بعد النشر إن أردت تقييد الاستخدام:
const ALLOWED_ORIGINS = ['https://alopyolp-maker.github.io', 'http://localhost:3000', 'http://127.0.0.1:3000'];

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) || origin === '' ? origin || '*' : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access, Accept',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    if (!target) return json({ error: 'missing url parameter' }, 400, cors);

    let t;
    try {
      t = new URL(target);
    } catch {
      return json({ error: 'invalid url' }, 400, cors);
    }
    if (t.protocol !== 'https:' || !ALLOWED_HOSTS.some((h) => t.hostname === h || t.hostname.endsWith('.' + h))) {
      return json({ error: 'target host is not allowed' }, 403, cors);
    }

    const headers = new Headers();
    for (const name of ['Content-Type', 'Authorization', 'x-api-key', 'anthropic-version', 'anthropic-dangerous-direct-browser-access', 'Accept']) {
      const v = request.headers.get(name);
      if (v) headers.set(name, v);
    }
    let body = undefined;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      body = await request.arrayBuffer();
    }
    let upstream;
    try {
      upstream = await fetch(t.toString(), { method: request.method, headers, body });
    } catch (e) {
      return json({ error: 'upstream request failed: ' + (e && e.message ? e.message : 'unknown') }, 502, cors);
    }
    const outHeaders = new Headers(cors);
    outHeaders.set('Content-Type', upstream.headers.get('Content-Type') || 'application/json');
    outHeaders.set('Cache-Control', 'no-store');
    return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
  },
};

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}
