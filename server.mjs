// راصد — خادم محلي بدون أي اعتماديات خارجية.
// - يقدّم التطبيق من الذاكرة المحلية (يعمل دون إنترنت).
// - يكتشف المودم على الشبكة المحلية ويتعرف على نوعه.
// - يقرأ إعدادات OpenWrt عبر ubus ويطبق الخطة (يتضمن KT708 بنظام OpenWrt).
// التشغيل:  node server.mjs   ثم افتح http://localhost:3000

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildOpenwrtScript } from './js/modem-plan.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------------- أدوات عامة ----------------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('الطلب كبير جداً.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('صيغة JSON غير صحيحة.'));
      }
    });
    req.on('error', () => reject(new Error('فشل قراءة الطلب.')));
  });
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (h === 'localhost' || h === '::1') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const p = h.split('.').map(Number);
    if (p.some((n) => n > 255)) return false;
    if (p[0] === 10) return true;
    if (p[0] === 127) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    return false;
  }
  // أسماء محلية بسيطة مثل router أو my.router.lan
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h) && !h.includes('.') || h.endsWith('.lan') || h.endsWith('.local') || h.endsWith('.home');
}

function normalizeTarget(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  let host = s;
  let port = 80;
  const m = s.match(/^([^:]+):(\d{1,5})$/);
  if (m) {
    host = m[1];
    port = Number(m[2]);
  }
  if (!host || port < 1 || port > 65535) return null;
  if (!isPrivateHost(host)) return null;
  return { host, port, base: `http://${host}${port === 80 ? '' : ':' + port}` };
}

function httpRequest(urlStr, { method = 'GET', headers = {}, body = null, timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      resolve({ error: 'BAD_URL' });
      return;
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers,
        timeout,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          if (size < 250000) {
            chunks.push(c);
            size += c.length;
          }
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ error: 'TIMEOUT' });
    });
    req.on('error', (e) => resolve({ error: e.code || 'ERR' }));
    if (body) req.write(body);
    req.end();
  });
}

// ---------------- اكتشاف نوع المودم ----------------
function detectVendor(hay) {
  const h = hay.toLowerCase();
  const has = (re) => re.test(h);
  if (has(/kt\s*-?708|km08-708h/) && has(/openwrt|luci|ubus/)) return { key: 'openwrt', name: 'KT708 (OpenWrt)' };
  if (has(/kt\s*-?708|km08-708h/)) return { key: 'kt708', name: 'KT708' };
  if (has(/openwrt|luci|ubus|lede/)) return { key: 'openwrt', name: 'OpenWrt / LuCI' };
  if (has(/tp-?link|archer|tl-mr|tl-wr|tl-wa|tl-re/)) return { key: 'tplink', name: 'TP-Link' };
  if (has(/d-?link|dlink|dir-\d|dwr-/)) return { key: 'dlink', name: 'D-Link' };
  if (has(/huawei|echolife|hg8\d\d/)) return { key: 'huawei', name: 'Huawei' };
  if (has(/zte|f6\d\d|zlt-/)) return { key: 'zte', name: 'ZTE' };
  if (has(/tenda/)) return { key: 'tenda', name: 'Tenda' };
  if (has(/mikrotik|routeros/)) return { key: 'mikrotik', name: 'MikroTik' };
  if (has(/cudy/)) return { key: 'cudy', name: 'Cudy' };
  if (has(/xiaomi|miwifi/)) return { key: 'xiaomi', name: 'Xiaomi' };
  if (has(/asus|asuswrt/)) return { key: 'asus', name: 'ASUS' };
  if (has(/netgear/)) return { key: 'netgear', name: 'NETGEAR' };
  if (has(/mercusys|mercury/)) return { key: 'mercury', name: 'Mercusys / Mercury' };
  return { key: 'generic', name: 'راوتر (نوع غير معروف)' };
}

async function probeTarget(input, { timeout = 5000 } = {}) {
  const t = normalizeTarget(input);
  if (!t) return { reachable: false, ip: String(input || ''), error: 'عنوان غير صالح. استخدم عنواناً محلياً مثل 192.168.1.1' };

  let url = t.base + '/';
  let last = null;
  for (let i = 0; i < 4; i++) {
    const r = await httpRequest(url, {
      timeout,
      headers: { 'User-Agent': 'Mozilla/5.0 (RasedLocalAgent)', Accept: 'text/html,application/xhtml+xml,*/*' },
    });
    if (r.error) {
      last = r;
      break;
    }
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      try {
        const next = new URL(r.headers.location, url);
        if (next.hostname !== new URL(url).hostname) break;
        url = next.toString();
        continue;
      } catch {
        break;
      }
    }
    last = r;
    break;
  }

  if (!last || last.error) {
    return { reachable: false, ip: t.base, error: last && last.error === 'TIMEOUT' ? 'لا يوجد رد (انتهت المهلة)' : 'تعذّر الوصول إلى هذا العنوان' };
  }

  const html = last.body || '';
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const server = String(last.headers.server || '');
  const hay = [title, server, text.slice(0, 400), html.slice(0, 20000)].join(' ');
  const vendor = detectVendor(hay);
  const needsLogin = /type\s*=\s*["']?password|name\s*=\s*["']?password|password|login|كلمة المرور|تسجيل الدخول/i.test(hay);

  return {
    reachable: true,
    ip: t.base,
    status: last.status,
    finalUrl: url,
    server: server.slice(0, 80),
    title: title.slice(0, 140) || 'بدون عنوان',
    snippet: text.slice(0, 160),
    vendor,
    needsLogin,
  };
}

// ---------------- معلومات الشبكة المحلية ----------------
function detectLinuxGateway() {
  try {
    const raw = fs.readFileSync('/proc/net/route', 'utf8');
    for (const line of raw.trim().split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols[1] === '00000000' && cols[2] !== '00000000') {
        const hex = cols[2];
        const bytes = [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2), 16)).reverse();
        if (bytes.every((b) => Number.isFinite(b))) return bytes.join('.');
      }
    }
  } catch {
    /* غير متاح */
  }
  return null;
}

function netInfo() {
  const interfaces = [];
  const candidates = [];
  const push = (ip) => {
    if (ip && !candidates.includes(ip)) candidates.push(ip);
  };
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      interfaces.push({ name, address: a.address, netmask: a.netmask });
      const p = a.address.split('.').map(Number);
      if (p.length === 4) {
        const prefix = p[0] + '.' + p[1] + '.' + p[2];
        push(prefix + '.1');
        push(prefix + '.254');
      }
    }
  }
  const gw = detectLinuxGateway();
  if (gw) candidates.unshift(gw);
  for (const ip of ['192.168.1.1', '192.168.1.254', '192.168.0.1', '192.168.8.1', '192.168.3.1', '192.168.100.1', '10.0.0.1', '172.30.1.254']) {
    push(ip);
  }
  return { hostname: os.hostname(), interfaces, gateway: gw || null, candidates: candidates.slice(0, 12) };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      try {
        out[i] = await fn(items[i]);
      } catch {
        out[i] = null;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------- OpenWrt ubus ----------------
const NULL_SESSION = '00000000000000000000000000000000';

async function ubusCall(base, sid, object, method, params = {}) {
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [sid, object, method, params] });
  const r = await httpRequest(base + '/ubus', {
    method: 'POST',
    timeout: 8000,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    body: payload,
  });
  if (r.error) throw new Error(r.error === 'TIMEOUT' ? 'انتهت مهلة الاتصال بالمودم.' : 'تعذّر الاتصال بالمودم. تأكد أنك على شبكته.');
  if (r.status === 404 || r.status === 405) {
    throw new Error('واجهة OpenWrt (ubus) غير متاحة على هذا العنوان. الجهاز قد لا يعمل بـ OpenWrt.');
  }
  let data;
  try {
    data = JSON.parse(r.body);
  } catch {
    throw new Error('رد غير مفهوم من المودم. تأكد أن العنوان هو لوحة OpenWrt.');
  }
  if (data.error) throw new Error('خطأ من المودم: ' + (data.error.message || JSON.stringify(data.error)));
  if (!Array.isArray(data.result)) throw new Error('رد غير متوقع من المودم.');
  return data.result;
}

async function openwrtLogin(ip, username, password) {
  const t = normalizeTarget(ip);
  if (!t) throw new Error('عنوان IP غير صالح. استخدم عنواناً محلياً مثل 192.168.1.1');
  const result = await ubusCall(t.base, NULL_SESSION, 'session', 'login', {
    username: username || 'root',
    password: password || '',
    timeout: 900,
  });
  const code = result[0];
  if (code !== 0) {
    if (code === 6) throw new Error('بيانات الدخول غير صحيحة (اسم المستخدم أو كلمة المرور).');
    throw new Error('فشل تسجيل الدخول إلى OpenWrt (رمز ' + code + ').');
  }
  const sid = result[1] && result[1].ubus_rpc_session;
  if (!sid) throw new Error('لم يرجع المودم جلسة صالحة.');
  return { base: t.base, host: t.host, sid };
}

async function ubusSafe(base, sid, object, method, params = {}) {
  try {
    const r = await ubusCall(base, sid, object, method, params);
    if (r[0] !== 0) return null;
    return r[1] || {};
  } catch {
    return null;
  }
}

function parseWifi(values) {
  const radios = [];
  const ifaces = [];
  for (const [name, sec] of Object.entries(values || {})) {
    if (!sec || typeof sec !== 'object' || Array.isArray(sec)) continue;
    const t = sec['.type'] || sec.type;
    const isIface = t === 'wifi-iface' || ('mode' in sec && ('ssid' in sec || 'network' in sec || 'device' in sec));
    if (isIface) {
      ifaces.push({
        section: name,
        device: sec.device || '',
        mode: sec.mode || '',
        ssid: sec.ssid || '',
        encryption: sec.encryption || '',
        key: sec.key ? '••••••••' : '',
        hidden: sec.hidden === '1' || sec.hidden === 1 || sec.hidden === true,
        network: sec.network || '',
        disabled: sec.disabled === '1' || sec.disabled === 1,
      });
      continue;
    }
    const isRadio = t === 'wifi-device' || /^radio\d+$/.test(name) || ('channel' in sec && ('band' in sec || 'hwmode' in sec));
    if (isRadio) {
      radios.push({
        section: name,
        band: sec.band || sec.hwmode || '',
        channel: sec.channel || '',
        htmode: sec.htmode || '',
      });
    }
  }
  return { radios, ifaces };
}

function findWanSection(values) {
  if (values && values.wan && typeof values.wan === 'object') return values.wan;
  for (const [k, v] of Object.entries(values || {})) {
    if (k === 'lan' || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    if (v.proto === 'pppoe' || v.proto === 'dhcp' || v.proto === 'static') return v;
  }
  return null;
}

async function openwrtInfo(body) {
  const { base, sid } = await openwrtLogin(body.ip, body.username, body.password);
  const [board, sys, wireless, network] = await Promise.all([
    ubusSafe(base, sid, 'system', 'board', {}),
    ubusSafe(base, sid, 'system', 'info', {}),
    ubusSafe(base, sid, 'uci', 'get', { config: 'wireless' }),
    ubusSafe(base, sid, 'uci', 'get', { config: 'network' }),
  ]);
  const wifi = parseWifi(wireless && wireless.values);
  const wan = findWanSection(network && network.values);
  return {
    model: (board && (board.model || board.board_name)) || 'غير معروف',
    hostname: (board && board.hostname) || (sys && sys.hostname) || '',
    release: (sys && sys.release && (sys.release.description || sys.release.version)) || '',
    uptime: (sys && sys.uptime) || null,
    wan: wan
      ? {
          proto: wan.proto || '',
          username: wan.username || '',
          device: wan.device || '',
          dns: Array.isArray(wan.dns) ? wan.dns.join(', ') : wan.dns || '',
        }
      : null,
    wireless: wifi,
  };
}

async function openwrtApply(body) {
  const cfg = body.config;
  if (!cfg || typeof cfg !== 'object') throw new Error('لا توجد خطة إعداد.');
  const { base, sid } = await openwrtLogin(body.ip, body.username, body.password);
  const script = buildOpenwrtScript(cfg);

  // نحاول التنفيذ المباشر عبر ubus file exec (يتطلب rpcd-mod-file مع صلاحية التنفيذ)
  const result = await ubusCall(base, sid, 'file', 'exec', { command: '/bin/sh', params: ['-c', script] });
  const code = result[0];
  const info = result[1] || {};
  if (code !== 0) {
    throw new Error(
      'المودم رفض التنفيذ المباشر (' + (info.stderr || info.stdout || 'رمز ' + code).toString().slice(0, 200) + '). استخدم السكربت عبر SSH.'
    );
  }
  return { applied: true, script, output: { code: info.code == null ? 0 : info.code, stdout: String(info.stdout || '').slice(0, 500), stderr: String(info.stderr || '').slice(0, 500) } };
}

// ---------------- مزوّد الذكاء الاصطناعي (المفتاح يبقى على الخادم) ----------------
function getAiConfig() {
  const env = process.env;
  let format = (env.RASED_AI_FORMAT || '').toLowerCase();
  let baseUrl = env.RASED_AI_BASE_URL || '';
  let model = env.RASED_AI_MODEL || '';
  let key = env.RASED_AI_KEY || env.RASED_AI_API_KEY || '';
  if (!key && env.ANTHROPIC_AUTH_TOKEN) {
    format = format || 'anthropic';
    baseUrl = baseUrl || env.ANTHROPIC_BASE_URL || '';
    model = model || env.ANTHROPIC_MODEL || '';
    key = env.ANTHROPIC_AUTH_TOKEN;
  }
  if (!key && env.ANTHROPIC_API_KEY) {
    format = format || 'anthropic';
    baseUrl = baseUrl || env.ANTHROPIC_BASE_URL || '';
    model = model || env.ANTHROPIC_MODEL || '';
    key = env.ANTHROPIC_API_KEY;
  }
  if (!key && env.OPENAI_API_KEY) {
    format = format || 'openai';
    baseUrl = baseUrl || env.OPENAI_BASE_URL || '';
    model = model || env.OPENAI_MODEL || '';
    key = env.OPENAI_API_KEY;
  }
  format = format === 'anthropic' ? 'anthropic' : 'openai';
  return { format, baseUrl: String(baseUrl).trim().replace(/\/+$/, ''), model: String(model).trim(), key: String(key).trim() };
}

function aiEndpoint(cfg) {
  let base = cfg.baseUrl;
  if (cfg.format === 'anthropic') {
    if (!base) base = 'https://api.anthropic.com';
    if (/\/v1\/messages$/.test(base)) return base;
    if (/\/v1$/.test(base)) return base + '/messages';
    return base + '/v1/messages';
  }
  if (!base) base = 'https://api.openai.com/v1';
  return base + '/chat/completions';
}

const AI_SYSTEM_PROMPT =
  'أنت خبير في أمن الشبكات والشبكات اللاسلكية وفحص الخصوصية. حلّل بيانات الفحص التالية بالعربية. ' +
  'أعطِ: ملخصاً من 3 أسطر، ثم أهم 5 نتائج، ثم خطة عمل مرقمة بالأولوية. ' +
  'كن دقيقاً ولا تخترع قياسات غير موجودة. ذكّر أن فحص الكاميرات المخفية يحتاج تأكيداً يدوياً.';

async function aiChat(context) {
  const cfg = getAiConfig();
  if (!cfg.key) {
    throw new Error('لم يُضبط مفتاح مزوّد الذكاء الاصطناعي على الخادم. أعد تشغيل server.mjs مع RASED_AI_KEY أو ANTHROPIC_AUTH_TOKEN.');
  }
  if (!cfg.model) throw new Error('لم يُضبط اسم النموذج على الخادم (RASED_AI_MODEL أو ANTHROPIC_MODEL).');
  const url = aiEndpoint(cfg);
  let headers;
  let body;
  if (cfg.format === 'anthropic') {
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': cfg.key,
      Authorization: 'Bearer ' + cfg.key,
      'anthropic-version': '2023-06-01',
    };
    body = { model: cfg.model, max_tokens: 1400, temperature: 0.3, system: AI_SYSTEM_PROMPT, messages: [{ role: 'user', content: context }] };
  } else {
    headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key };
    body = {
      model: cfg.model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        { role: 'user', content: context },
      ],
    };
  }
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(55000) });
  } catch {
    throw new Error('تعذّر الوصول إلى مزوّد الذكاء الاصطناعي. تحقق من الاتصال بالإنترنت ومن عنوان الخدمة.');
  }
  const raw = await res.text();
  if (!res.ok) throw new Error('فشل الطلب (HTTP ' + res.status + '). ' + raw.slice(0, 200));
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('رد غير مفهوم من المزوّد.');
  }
  const text =
    cfg.format === 'anthropic'
      ? Array.isArray(data.content)
        ? data.content
            .filter((c) => c && c.type === 'text')
            .map((c) => c.text)
            .join('\n')
        : ''
      : (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
  if (!text) throw new Error('لم يرجع المزوّد أي نص.');
  return text;
}

// ---------------- الخادم ----------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pn = url.pathname;

    if (pn === '/api/health') return sendJson(res, 200, { ok: true, agent: 'rased', version: 1 });

    if (pn === '/api/netinfo' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, ...netInfo() });
    }

    if (pn === '/api/ai/config' && req.method === 'GET') {
      const c = getAiConfig();
      return sendJson(res, 200, { ok: true, configured: !!(c.key && c.model), format: c.format, baseUrl: c.baseUrl, model: c.model });
    }

    if (pn === '/api/probe' || pn === '/api/discover' || pn === '/api/openwrt' || pn === '/api/ai/chat') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST فقط.' });
      if (!String(req.headers['content-type'] || '').includes('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'نوع المحتوى يجب أن يكون application/json.' });
      }
      const body = await readJsonBody(req);

      if (pn === '/api/probe') {
        const result = await probeTarget(body.target, { timeout: 5000 });
        return sendJson(res, 200, { ok: true, result });
      }

      if (pn === '/api/discover') {
        const info = netInfo();
        const list = await mapLimit(info.candidates, 6, (ip) => probeTarget(ip, { timeout: 3000 }));
        const found = list.filter((r) => r && r.reachable);
        found.sort((a, b) => (a.ip === info.gateway ? -1 : 0) - (b.ip === info.gateway ? -1 : 0));
        return sendJson(res, 200, { ok: true, gateway: info.gateway, found });
      }

      if (pn === '/api/ai/chat') {
        try {
          const context = String(body.context || '').slice(0, 14000);
          if (!context) throw new Error('لا توجد بيانات للتحليل.');
          const text = await aiChat(context);
          return sendJson(res, 200, { ok: true, text });
        } catch (e) {
          return sendJson(res, 200, { ok: false, error: (e && e.message) || 'فشل التحليل.' });
        }
      }

      if (pn === '/api/openwrt') {
        try {
          if (body.action === 'info') {
            const info = await openwrtInfo(body);
            return sendJson(res, 200, { ok: true, info });
          }
          if (body.action === 'apply') {
            const out = await openwrtApply(body);
            return sendJson(res, 200, { ok: true, ...out });
          }
          return sendJson(res, 400, { ok: false, error: 'إجراء غير معروف.' });
        } catch (e) {
          return sendJson(res, 200, { ok: false, error: (e && e.message) || 'فشل الاتصال بالمودم.' });
        }
      }
    }

    // ---------- الملفات الثابتة ----------
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { ok: false, error: 'غير مسموح.' });
    }
    let rel = decodeURIComponent(pn);
    if (rel === '/') rel = '/index.html';
    const allowed =
      rel === '/index.html' ||
      rel === '/manifest.webmanifest' ||
      rel === '/sw.js' ||
      rel.startsWith('/css/') ||
      rel.startsWith('/js/') ||
      rel.startsWith('/icons/');
    if (!allowed || rel.includes('..') || rel.includes('\0')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const filePath = path.join(__dirname, rel);
    if (!filePath.startsWith(__dirname + path.sep)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'Content-Length': data.length,
      });
      if (req.method === 'HEAD') res.end();
      else res.end(data);
    });
  } catch (e) {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: (e && e.message) || 'خطأ في الخادم.' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Rased local server: http://localhost:${PORT}  (agent API at /api/*)`);
  console.log('يعمل دون إنترنت. افصل الإنترنت وابقَ متصلاً بشبكة المودم فقط.');
  console.log('مزوّد الذكاء الاصطناعي (اختياري): RASED_AI_FORMAT / RASED_AI_BASE_URL / RASED_AI_MODEL / RASED_AI_KEY أو ANTHROPIC_*');
});
