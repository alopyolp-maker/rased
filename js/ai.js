import { analyzeWifi } from './wifi.js';
import { ROOM_FINDINGS, MODEM_CHECKS, computeRoomRisk } from './room.js';
import { diagnose } from './diagnose.js';

const fmt = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n.toFixed(d) : '—');

export function analyzeLocal(state) {
  const findings = [];
  const recs = [];
  const add = (type, text) => findings.push({ type, text });
  const rec = (text) => {
    if (!recs.includes(text)) recs.push(text);
  };

  const net = state.network || {};
  const wifi = (state.wifi && state.wifi.networks) || [];
  const roomFindings = (state.room && state.room.findings) || {};
  const unknown = (state.room && state.room.unknownDevices) || [];
  const modemChecks = (state.modem && state.modem.checks) || {};

  // ---------- الشبكة ----------
  if (net.ip) {
    add('info', `عنوان IP الحالي: ${net.ip.ip} — المزود: ${net.ip.isp} (${net.ip.city}، ${net.ip.country}).`);
  } else {
    add('info', 'لم تُجلب معلومات المزود بعد. اضغط «جلب معلومات IP» في قسم تحليل الشبكة.');
  }

  const lat = net.latency && net.latency.overall;
  if (lat && lat.avg != null) {
    if (lat.avg > 100) {
      add('bad', `متوسط الاستجابة مرتفع (${fmt(lat.avg)} مللي ثانية). قد تشعر بتقطيع في المكالمات والألعاب.`);
      rec('قرّب جهازك من الراوتر أو استخدم كابل شبكة، وتأكد من عدم تنزيل أجهزة أخرى أثناء الاستخدام.');
    } else if (lat.avg > 50) {
      add('warn', `متوسط الاستجابة متوسط (${fmt(lat.avg)} مللي ثانية). مقبول للتصفح والاجتماعات.`);
      rec('للألعاب والاستجابة الفورية، فضّل 5 GHz وقلّل الأجهزة المتصلة.');
    } else {
      add('good', `الاستجابة جيدة (${fmt(lat.avg)} مللي ثانية).`);
    }
    if (lat.jitter != null && lat.jitter > 40) {
      add('bad', `تذبذب عالٍ في الاستجابة (±${fmt(lat.jitter)} مللي ثانية).`);
      rec('التذبذب العالي يشير إلى ازدحام أو تشويش. غيّر قناة الواي فاي ثم أعد الاختبار.');
    } else if (lat.jitter != null && lat.jitter > 20) {
      add('warn', `تذبذب متوسط في الاستجابة (±${fmt(lat.jitter)} مللي ثانية).`);
    }
    if (lat.lossPct > 0) {
      add('warn', `فقدان حزم بنسبة ${lat.lossPct}%.`);
      rec('إن تكرر فقدان الحزم، أعد تشغيل الراوتر وافحص الكابل.');
    }
  } else {
    add('info', 'لم يُشغّل اختبار الاستجابة بعد. شغّله من قسم تحليل الشبكة.');
  }

  const speed = net.speed;
  if (speed && speed.down != null) {
    const d = speed.down;
    if (d < 10) {
      add('bad', `سرعة التنزيل منخفضة (${fmt(d, 1)} ميجابت/ث).`);
      rec('تأكد من باقتك ومن عدم استهلاك أجهزة أخرى للشبكة، واختبر قرب الراوتر.');
    } else if (d < 30) {
      add('warn', `سرعة التنزيل متوسطة (${fmt(d, 1)} ميجابت/ث). تكفي لمعظم الاستخدامات.`);
    } else {
      add('good', `سرعة التنزيل جيدة (${fmt(d, 1)} ميجابت/ث).`);
    }
    if (speed.up != null) add('info', `سرعة الرفع: ${fmt(speed.up, 1)} ميجابت/ث.`);
  } else {
    add('info', 'لم يُشغّل اختبار السرعة بعد. شغّله من قسم تحليل الشبكة.');
  }

  // ---------- الواي فاي ----------
  const res = analyzeWifi(wifi);
  if (!wifi.length) {
    add('info', 'لم تُضف شبكات واي فاي. أضف شبكات الجيران للحصول على توصية قناة دقيقة.');
  } else {
    const weak = wifi.filter((n) => ['WEP', 'بدون حماية', 'WPA'].includes(n.security));
    if (weak.length) {
      const names = [...new Set(weak.map((n) => n.ssid))].join('، ');
      add('bad', `شبكات بحماية ضعيفة أو معدومة: ${names}.`);
      rec('استخدم WPA2 أو WPA3 فقط. لا تستخدم WEP أو شبكة مفتوحة. إن كانت إحداها شبكتك فغيّر إعداد الأمان فوراً.');
    } else {
      add('good', 'جميع الشبكات المضافة تستخدم WPA2 أو WPA3.');
    }

    add(
      'info',
      `أفضل قناة لـ 2.4 GHz: القناة ${res.best24.ch} (ازدحام ${fmt(res.best24.pct)}%). أفضل قناة لـ 5 GHz: القناة ${res.best5.ch} (ازدحام ${fmt(res.best5.pct)}%).`
    );

    const crowded = res.scores24.filter((s) => s.pct >= 60 && s.ch <= 11).length;
    if (res.nets24.length >= 3 || crowded >= 3) {
      rec(`نطاق 2.4 GHz مزدحم (${res.nets24.length} شبكات). اضبط راوترك على القناة ${res.best24.ch} بعرض 20 MHz، واستخدم 5 GHz للأجهزة القريبة.`);
    } else if (res.nets24.length > 0) {
      rec(`اضبط قناة 2.4 GHz على ${res.best24.ch} بعرض 20 MHz.`);
    }
    if (res.nets5.length > 0) {
      rec(`اضبط قناة 5 GHz على ${res.best5.ch} بعرض 80 MHz إن كانت الأجهزة تدعمها.`);
    }
  }

  // ---------- الغرفة ----------
  const risk = computeRoomRisk(roomFindings, unknown.length);
  const checkedFindings = ROOM_FINDINGS.filter((f) => roomFindings[f.id]);
  if (checkedFindings.length === 0 && unknown.length === 0) {
    add('good', 'لا توجد نتائج مقلقة مسجلة في فحص الغرفة. أكمل خطوات الفحص للتأكد.');
  } else {
    if (checkedFindings.length) {
      add(
        risk.tone === 'bad' ? 'bad' : 'warn',
        `نتائج فحص الغرفة تستدعي الانتباه: ${checkedFindings.length} ملاحظة، مستوى الخطر ${risk.level} (${risk.pct}%).`
      );
      rec('أعد فحص النقاط المشبوهة بالكاميرا (وضع IR) وبكاشف RF، وافحصها يدوياً. عند التأكد من وجود كاميرا أو مسجل، افصل الجهاز واطلب المساعدة المختصة.');
    }
    if (unknown.length) {
      add(risk.tone === 'bad' ? 'bad' : 'warn', `أجهزة غير معروفة في الراوتر: ${unknown.join('، ')}.`);
      rec('غيّر كلمة مرور الواي فاي وكلمة مرور الراوتر فوراً، ثم راقب قائمة الأجهزة المتصلة.');
    }
  }

  // ---------- المودم ----------
  const modemDone = MODEM_CHECKS.filter((c) => modemChecks[c.id]).length;
  const modemPct = Math.round((modemDone / MODEM_CHECKS.length) * 100);
  if (modemDone === 0) {
    add('warn', 'لم تُنفّذ أي خطوة من قائمة تحصين المودم.');
  } else if (modemPct < 60) {
    add('warn', `أنجزت ${modemDone} من ${MODEM_CHECKS.length} خطوات لتحصين المودم.`);
  } else {
    add('good', `أنجزت ${modemDone} من ${MODEM_CHECKS.length} خطوات لتحصين المودم.`);
  }
  if (modemPct < 100) {
    rec('أكمل قائمة تحصين المودم: كلمة مرور قوية للوحة الراوتر، WPA3/WPA2، إيقاف WPS، تحديث النظام، وتعطيل الإدارة عن بُعد.');
  }
  const gw = state.modem && state.modem.gateway;
  if (gw) {
    add('info', `المودم المكتشف: ${gw.vendorName || 'نوع غير معروف'} على العنوان ${String(gw.ip || '').replace(/^https?:\/\//, '')}.`);
  }
  const plan = state.modem && state.modem.plan;
  if (plan && plan.cfg) {
    const modeLabel = plan.cfg.mode === 'router' ? 'راوتر رئيسي' : plan.cfg.mode === 'ap' ? 'نقطة وصول (AP)' : 'مكرر لاسلكي (Repeater)';
    add('info', `توجد خطة إعداد محفوظة للمودم: ${modeLabel} — شبكة «${plan.cfg.wifi.ssid || '—'}».`);
  }

  // ---------- المستوى العام ----------
  const badCount = findings.filter((f) => f.type === 'bad').length;
  const warnCount = findings.filter((f) => f.type === 'warn').length;
  const goodCount = findings.filter((f) => f.type === 'good').length;
  let level = 'جيد';
  let tone = 'good';
  if (badCount > 0) {
    level = 'يحتاج تدخلاً';
    tone = 'bad';
  } else if (warnCount > 0) {
    level = 'يحتاج متابعة';
    tone = 'warn';
  } else if (goodCount === 0) {
    level = 'بيانات غير كافية';
    tone = 'info';
  }

  const summaryParts = [];
  summaryParts.push(`ملاحظات حرجة: ${badCount}`);
  summaryParts.push(`تحذيرات: ${warnCount}`);
  summaryParts.push(`إيجابيات: ${goodCount}`);
  const summary = `النتيجة العامة: ${level}. ${summaryParts.join('، ')}.`;

  return { level, tone, summary, findings, recs, generatedAt: Date.now() };
}

export function reportToText(report) {
  if (!report) return '';
  const marks = { good: '[جيد]', warn: '[تحذير]', bad: '[خطر]', info: '[معلومة]' };
  const lines = [];
  lines.push('تقرير راصد — تحليل الشبكة والخصوصية');
  lines.push(`المستوى: ${report.level}`);
  lines.push(report.summary);
  lines.push('');
  lines.push('النتائج:');
  for (const f of report.findings) lines.push(`- ${marks[f.type] || ''} ${f.text}`);
  if (report.recs.length) {
    lines.push('');
    lines.push('التوصيات:');
    report.recs.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  }
  lines.push('');
  lines.push('ملاحظة: التقرير استرشادي ولا يغني عن الفحص المتخصص عند الشك الجدي.');
  return lines.join('\n');
}

export function buildContextText(state) {
  const net = state.network || {};
  const wifi = (state.wifi && state.wifi.networks) || [];
  const res = analyzeWifi(wifi);
  const unknown = (state.room && state.room.unknownDevices) || [];
  const roomFindings = (state.room && state.room.findings) || {};
  const risk = computeRoomRisk(roomFindings, unknown.length);
  const checked = ROOM_FINDINGS.filter((f) => roomFindings[f.id]).map((f) => f.label);
  const modemDone = MODEM_CHECKS.filter((c) => state.modem && state.modem.checks && state.modem.checks[c.id]).length;

  const lines = [];
  lines.push('بيانات الفحص:');
  lines.push(`- الشبكة: ${navigator.onLine ? 'متصل' : 'غير متصل'}`);
  if (net.ip) lines.push(`- IP: ${net.ip.ip} | المزود: ${net.ip.isp} | الموقع: ${net.ip.city}, ${net.ip.country}`);
  if (net.latency && net.latency.overall && net.latency.overall.avg != null) {
    const o = net.latency.overall;
    lines.push(`- الاستجابة: متوسط ${fmt(o.avg)}ms، أدنى ${fmt(o.min)}ms، تذبذب ${fmt(o.jitter)}ms، فقدان حزم ${o.lossPct}%`);
    for (const t of net.latency.targets) {
      lines.push(`  * ${t.name}: ${t.avg != null ? fmt(t.avg) + 'ms' : 'فشل'} (فقدان ${t.loss})`);
    }
  } else {
    lines.push('- الاستجابة: لم تُختبر');
  }
  if (net.speed && net.speed.down != null) {
    lines.push(`- السرعة: تنزيل ${fmt(net.speed.down, 1)}Mbps، رفع ${net.speed.up != null ? fmt(net.speed.up, 1) + 'Mbps' : 'غير مقاس'}`);
  } else {
    lines.push('- السرعة: لم تُختبر');
  }
  lines.push(`- شبكات الواي فاي المحيطة (${wifi.length}):`);
  for (const n of wifi) lines.push(`  * ${n.ssid}: ${n.band}GHz، قناة ${n.channel}، عرض ${n.width}MHz، إشارة ${n.signal}dBm، أمان ${n.security}`);
  if (wifi.length) {
    lines.push(`- أفضل قناة 2.4GHz: ${res.best24.ch} (ازدحام ${fmt(res.best24.pct)}%)؛ أفضل قناة 5GHz: ${res.best5.ch} (ازدحام ${fmt(res.best5.pct)}%)`);
  }
  lines.push(`- فحص الغرفة: مستوى الخطر ${risk.level} (${risk.pct}%)، ملاحظات: ${checked.length ? checked.join('؛ ') : 'لا شيء'}، أجهزة مجهولة: ${unknown.length ? unknown.join('، ') : 'لا شيء'}`);
  lines.push(`- تحصين المودم: ${modemDone} من ${MODEM_CHECKS.length} خطوات.`);

  // التشخيص الذكي: درجات الاستخدام والمشاكل المرتبة
  try {
    const diag = diagnose(state);
    lines.push(`- صحة الشبكة العامة: ${diag.health == null ? 'غير كافية' : diag.health + '/100'} (${diag.healthText})`);
    const scoreLine = diag.scores.filter((s) => s.value != null).map((s) => `${s.label} ${s.value}/100`).join('، ');
    if (scoreLine) lines.push(`- درجات الاستخدام: ${scoreLine}`);
    if (diag.issues.length) {
      lines.push('- أهم المشاكل المكتشفة:');
      for (const it of diag.issues.filter((i) => i.severity !== 'good').slice(0, 8)) {
        lines.push(`  * [${it.severity === 'bad' ? 'حرج' : 'تحذير'}] ${it.title}${it.fix ? ' — الحل: ' + it.fix : ''}`);
      }
    }
  } catch {
    /* تجاهل */
  }

  // الأجهزة المتصلة (إن أضافها المستخدم أو فحصها)
  const devs = (state.devices && state.devices.list) || [];
  if (devs.length) {
    lines.push(`- أجهزة الشبكة المعروفة (${devs.length}):`);
    for (const d of devs.slice(0, 25)) {
      lines.push(`  * ${d.ip || '—'} | ${d.hostname || 'بدون اسم'} | ${d.vendor || 'شركة غير معروفة'} | ${d.typeLabel || 'جهاز'}${d.unknown ? ' | مجهول!' : ''}`);
    }
  }
  if (state.wifi && state.wifi.scannedAt) {
    lines.push(`- مصدر بيانات الواي فاي: مسح مباشر من الجهاز (${new Date(state.wifi.scannedAt).toLocaleString('ar')}).`);
  }
  const hist = (net.history || []).slice(-5);
  if (hist.length) {
    lines.push('- سجل آخر القياسات: ' + hist.map((h) => `تنزيل ${fmt(h.down, 1)}Mbps/استجابة ${fmt(h.avg)}ms`).join('؛ '));
  }
  return lines.join('\n');
}

export const AI_SYSTEM_PROMPT =
  'أنت خبير في أمن الشبكات والشبكات اللاسلكية وفحص الخصوصية. حلّل بيانات الفحص التالية بالعربية. ' +
  'أعطِ: ملخصاً من 3 أسطر، ثم أهم 5 نتائج، ثم خطة عمل مرقمة بالأولوية. ' +
  'كن دقيقاً ولا تخترع قياسات غير موجودة. ذكّر أن فحص الكاميرات المخفية يحتاج تأكيداً يدوياً.';

// إعدادات جاهزة. لا تحتوي أي مفاتيح: المفتاح يدخله المستخدم في متصفحه أو في متغيرات بيئة الخادم.
export const AI_PRESETS = {
  'coarena-openai': { format: 'openai', baseUrl: 'https://coarena.ai/api/v1', model: 'gpt-6-1-sol' },
  'coarena-anthropic': { format: 'anthropic', baseUrl: 'https://coarena.ai/api', model: 'gpt-6-1-sol' },
  'grok-anthropic': { format: 'anthropic', baseUrl: 'https://100miliongrok.top/v1', model: 'deepseek-v4.1-flash' },
  openai: { format: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
  custom: { format: 'openai', baseUrl: '', model: '' },
};

export function resolveEndpoint(settings) {
  const format = settings.format === 'anthropic' ? 'anthropic' : 'openai';
  let base = (settings.baseUrl || '').trim().replace(/\/+$/, '');
  if (format === 'anthropic') {
    if (!base) base = 'https://api.anthropic.com';
    if (/\/v1\/messages$/.test(base)) return { format, url: base, modelsUrl: base.replace(/\/v1\/messages$/, '') + '/v1/models' };
    if (/\/v1$/.test(base)) return { format, url: base + '/messages', modelsUrl: base + '/models' };
    return { format, url: base + '/v1/messages', modelsUrl: base + '/v1/models' };
  }
  if (!base) base = 'https://api.openai.com/v1';
  return { format, url: base + '/chat/completions', modelsUrl: base + '/models' };
}

// رابط وسيط اختياري (Cloudflare Worker مثلاً) لحل مشكلة CORS على رابط GitHub Pages.
// الصيغة: POST/GET  <relay>?url=<encoded target url>  بنفس الهيدرز والجسم.
export function applyRelay(url, relay) {
  const r = String(relay || '').trim().replace(/\/+$/, '');
  if (!r) return url;
  return r + (r.includes('?') ? '&' : '?') + 'url=' + encodeURIComponent(url);
}

async function readError(res) {
  let detail = '';
  try {
    const raw = await res.text();
    try {
      const j = JSON.parse(raw);
      detail = (j.error && (j.error.message || j.error.type)) || raw.slice(0, 200);
    } catch {
      detail = raw.slice(0, 200);
    }
  } catch {
    /* تجاهل */
  }
  return detail;
}

export async function fetchModels(settings) {
  const ep = resolveEndpoint(settings);
  const key = (settings.apiKey || '').trim();
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (ep.format === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  }
  const res = await fetch(applyRelay(ep.modelsUrl, settings.relay), { headers, cache: 'no-store' });
  if (!res.ok) throw new Error('فشل جلب النماذج (HTTP ' + res.status + '). ' + (await readError(res)));
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('رد غير مفهوم من المزوّد.');
  }
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data && data.data)
    ? data.data
    : Array.isArray(data && data.models)
    ? data.models
    : [];
  return list.map((m) => (typeof m === 'string' ? m : m && (m.id || m.name))).filter(Boolean);
}

const NETWORK_ERROR =
  'تعذّر الوصول إلى المزوّد من المتصفح. تحقق من الإنترنت ومن عنوان الخدمة. غالباً سياسة CORS تمنع الطلب من المتصفح: الحل (1) استخدم تطبيق أندرويد APK حيث تمر الطلبات عبر طبقة أندرويد، أو (2) ضع رابط وسيط (Relay) في الحقل المخصص، أو (3) شغّل الخادم المحلي.';

async function postJson(url, headers, body, relay = '') {
  try {
    return await fetch(applyRelay(url, relay), { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new Error(NETWORK_ERROR);
  }
}

async function askOpenAI(state, settings) {
  const { url } = resolveEndpoint({ ...settings, format: 'openai' });
  const res = await postJson(
    url,
    {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (settings.apiKey || '').trim(),
    },
    {
      model: (settings.model || '').trim(),
      temperature: 0.3,
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        { role: 'user', content: buildContextText(state) },
      ],
    },
    settings.relay
  );
  if (!res.ok) {
    throw new Error(`فشل الطلب (HTTP ${res.status}). تحقق من المفتاح واسم النموذج. ${await readError(res)}`);
  }
  const data = await res.json();
  const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!out) throw new Error('لم يرجع المزوّد أي نص.');
  return out;
}

async function askAnthropic(state, settings) {
  const { url } = resolveEndpoint({ ...settings, format: 'anthropic' });
  const key = (settings.apiKey || '').trim();
  const res = await postJson(
    url,
    {
      'Content-Type': 'application/json',
      'x-api-key': key,
      Authorization: 'Bearer ' + key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    {
      model: (settings.model || '').trim(),
      max_tokens: 1400,
      temperature: 0.3,
      system: AI_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildContextText(state) }],
    },
    settings.relay
  );
  if (!res.ok) {
    throw new Error(`فشل الطلب (HTTP ${res.status}). تحقق من المفتاح واسم النموذج. ${await readError(res)}`);
  }
  const data = await res.json();
  const out = Array.isArray(data && data.content)
    ? data.content
        .filter((c) => c && c.type === 'text')
        .map((c) => c.text)
        .join('\n')
    : '';
  if (!out) throw new Error('لم يرجع المزوّد أي نص.');
  return out;
}

export async function testRemoteAI(settings) {
  const base = (settings.baseUrl || '').trim();
  const model = (settings.model || '').trim();
  const key = (settings.apiKey || '').trim();
  if (!base) throw new Error('أدخل عنوان الخدمة (Base URL) أولاً.');
  if (!model) throw new Error('أدخل اسم النموذج أولاً.');
  if (!key) throw new Error('أدخل المفتاح (API Key) أولاً.');
  const format = settings.format === 'anthropic' ? 'anthropic' : 'openai';
  const { url } = resolveEndpoint({ ...settings, format });
  const headers =
    format === 'anthropic'
      ? {
          'Content-Type': 'application/json',
          'x-api-key': key,
          Authorization: 'Bearer ' + key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        }
      : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key };
  const body = {
    model,
    max_tokens: 16,
    messages: [{ role: 'user', content: 'اكتب كلمة: متصل' }],
  };
  const res = await postJson(url, headers, body, settings.relay);
  if (!res.ok) {
    throw new Error(`فشل الاتصال (HTTP ${res.status}). تحقق من المفتاح واسم النموذج. ${await readError(res)}`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    throw new Error('رد غير مفهوم من المزوّد.');
  }
  const out =
    format === 'anthropic'
      ? Array.isArray(data && data.content)
        ? data.content.filter((c) => c && c.type === 'text').map((c) => c.text).join(' ')
        : ''
      : (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
  if (!out) throw new Error('اتصل المزوّد لكنه لم يرجع نصاً. تحقق من اسم النموذج.');
  return out;
}

/** محادثة متعددة الأدوار مع المزوّد الخارجي (أسئلة متابعة). history: [{role:'user'|'assistant', content}] */
export async function askRemoteChat(state, settings, history = [], question = '') {
  const base = (settings.baseUrl || '').trim();
  const model = (settings.model || '').trim();
  const key = (settings.apiKey || '').trim();
  if (!base) throw new Error('أدخل عنوان الخدمة (Base URL) أولاً.');
  if (!model) throw new Error('أدخل اسم النموذج أو اجلبه من قائمة النماذج.');
  if (!key) throw new Error('أدخل المفتاح (API Key) في إعداد الذكاء الاصطناعي أولاً.');
  const q = String(question || '').trim();
  if (!q) throw new Error('اكتب سؤالك أولاً.');
  const turns = history.slice(-8).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) }));
  const firstUser = 'بيانات الفحص الحالية من تطبيق راصد:\n' + buildContextText(state);
  const chatSystem =
    AI_SYSTEM_PROMPT + '\nأنت الآن في محادثة: أجب عن سؤال المستخدم بدقة وباختصار، مستعيناً ببيانات الفحص أعلاه، ولا تخترع أرقاماً.';
  const format = settings.format === 'anthropic' ? 'anthropic' : 'openai';
  const { url } = resolveEndpoint({ ...settings, format });
  let headers;
  let body;
  if (format === 'anthropic') {
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': key,
      Authorization: 'Bearer ' + key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    body = {
      model,
      max_tokens: 1200,
      temperature: 0.3,
      system: chatSystem,
      messages: [{ role: 'user', content: firstUser }, ...turns, { role: 'user', content: q }],
    };
  } else {
    headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key };
    body = {
      model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: chatSystem },
        { role: 'user', content: firstUser },
        ...turns,
        { role: 'user', content: q },
      ],
    };
  }
  const res = await postJson(url, headers, body, settings.relay);
  if (!res.ok) throw new Error(`فشل الطلب (HTTP ${res.status}). تحقق من المفتاح واسم النموذج. ${await readError(res)}`);
  const data = await res.json();
  const out =
    format === 'anthropic'
      ? Array.isArray(data && data.content)
        ? data.content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n')
        : ''
      : (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
  if (!out) throw new Error('لم يرجع المزوّد أي نص.');
  return out;
}

export async function askRemoteAI(state, settings) {
  const base = (settings.baseUrl || '').trim();
  const model = (settings.model || '').trim();
  const key = (settings.apiKey || '').trim();
  if (!base) throw new Error('أدخل عنوان الخدمة (Base URL) أولاً.');
  if (!model) throw new Error('أدخل اسم النموذج أو اجلبه من قائمة النماذج.');
  if (!key) throw new Error('أدخل المفتاح (API Key) أو استخدم «تحليل عبر مزوّد الخادم المحلي».');
  return settings.format === 'anthropic' ? askAnthropic(state, settings) : askOpenAI(state, settings);
}
