// أدوات الشبكة التي تعمل من المتصفح مباشرة (دون خادم): DNS عبر DoH، حاسبة الشبكات،
// جيولوكيشن IP، فحص المنافذ المكشوفة، هوية MAC، ومولّد كلمات مرور قوية.
import { lookupVendor, classifyDevice, normalizeMac } from './devices.js';

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------- DNS (DNS-over-HTTPS) ----------------
const DNS_TYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 257: 'CAA' };
const DNS_STATUS = { 0: 'نجح الاستعلام', 2: 'فشل الخادم', 3: 'النطاق غير موجود (NXDOMAIN)', 5: 'رفض الخادم' };

export function validateDomain(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return true;
  if (s.length > 253) return false;
  return /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.?$/i.test(s);
}

export async function lookupDoh(name, type = 'A') {
  let qname = String(name || '').trim();
  if (!qname) throw new Error('اكتب اسم النطاق أو عنوان IP أولاً.');
  const qtype = String(type || 'A').toUpperCase();
  if (qtype === 'PTR' && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(qname)) {
    qname = qname.split('.').reverse().join('.') + '.in-addr.arpa';
  }
  if (!validateDomain(qname.replace(/\.in-addr\.arpa$/i, ''))) throw new Error('اسم النطاق غير صالح. مثال: example.com');
  const tryResolvers = [
    { name: 'Google', url: `https://dns.google/resolve?name=${encodeURIComponent(qname)}&type=${encodeURIComponent(qtype)}`, headers: { Accept: 'application/json' } },
    {
      name: 'Cloudflare',
      url: `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(qname)}&type=${encodeURIComponent(qtype)}`,
      headers: { Accept: 'application/dns-json' },
    },
  ];
  let lastErr = null;
  for (const r of tryResolvers) {
    try {
      const res = await fetch(r.url, { headers: r.headers, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const answers = (data.Answer || []).map((a) => ({
        name: a.name,
        type: DNS_TYPES[a.type] || String(a.type),
        ttl: a.TTL,
        data: String(a.data || ''),
      }));
      const authority = (data.Authority || []).map((a) => ({ name: a.name, type: DNS_TYPES[a.type] || String(a.type), data: String(a.data || '') }));
      return { resolver: r.name, status: data.Status, statusText: DNS_STATUS[data.Status] || 'رمز ' + data.Status, answers, authority };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error('تعذّر الاستعلام عبر DNS المشفّر (DoH). تحقق من الإنترنت. ' + (lastErr && lastErr.message ? '(' + lastErr.message + ')' : ''));
}

// ---------------- حاسبة عناوين IPv4 ----------------
function parseIpv4(s) {
  const parts = String(s || '').trim().split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}
const toU32 = (p) => ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
const fromU32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

export function calcSubnet(input) {
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, error: 'اكتب عنواناً مثل 192.168.1.10/24' };
  let ipPart = raw;
  let prefix = 24;
  const slash = raw.includes('/');
  if (slash) {
    const [a, b] = raw.split('/');
    ipPart = a.trim();
    if (/^\d{1,2}$/.test((b || '').trim())) prefix = Number(b.trim());
    else {
      const mp = parseIpv4(b);
      if (!mp) return { ok: false, error: 'قناع الشبكة غير صالح. استخدم /24 أو 255.255.255.0' };
      const m = toU32(mp);
      const inv = ~m >>> 0;
      if ((inv & (inv + 1)) !== 0) return { ok: false, error: 'قناع الشبكة غير متصل (يجب أن تكون البتات متتالية).' };
      prefix = 32 - Math.round(Math.log2(inv + 1));
    }
  }
  if (prefix < 0 || prefix > 32) return { ok: false, error: 'طول البادئة يجب أن يكون بين 0 و32.' };
  const ip = parseIpv4(ipPart);
  if (!ip) return { ok: false, error: 'عنوان IP غير صالح. مثال: 192.168.1.10/24' };
  const ipNum = toU32(ip);
  const maskNum = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const netNum = (ipNum & maskNum) >>> 0;
  const bcastNum = (netNum | (~maskNum >>> 0)) >>> 0;
  const total = Math.pow(2, 32 - prefix);
  let hosts;
  let firstHost;
  let lastHost;
  if (prefix === 32) {
    hosts = 1;
    firstHost = lastHost = fromU32(netNum);
  } else if (prefix === 31) {
    hosts = 2;
    firstHost = fromU32(netNum);
    lastHost = fromU32(bcastNum);
  } else {
    hosts = total - 2;
    firstHost = fromU32((netNum + 1) >>> 0);
    lastHost = fromU32((bcastNum - 1) >>> 0);
  }
  const p0 = ip[0];
  const p1 = ip[1];
  let ipClass = 'C';
  if (p0 < 128) ipClass = 'A';
  else if (p0 < 192) ipClass = 'B';
  else if (p0 < 224) ipClass = 'C';
  else if (p0 < 240) ipClass = 'D (متعدد البث)';
  else ipClass = 'E (محجوز)';
  const isPrivate =
    p0 === 10 ||
    (p0 === 172 && p1 >= 16 && p1 <= 31) ||
    (p0 === 192 && p1 === 168) ||
    p0 === 127 ||
    (p0 === 169 && p1 === 254) ||
    (p0 === 100 && p1 >= 64 && p1 <= 127);
  const isLoopback = p0 === 127;
  const scope = isLoopback ? 'جهازك المحلي (Loopback)' : isPrivate ? 'شبكة خاصة (غير قابلة للتوجيه على الإنترنت)' : 'عنوان عام على الإنترنت';
  const usable = prefix >= 31 ? hosts : hosts;
  return {
    ok: true,
    ip: fromU32(ipNum),
    prefix,
    mask: fromU32(maskNum),
    wildcard: fromU32(~maskNum >>> 0),
    network: fromU32(netNum),
    broadcast: fromU32(bcastNum),
    firstHost,
    lastHost,
    hosts: usable,
    total,
    ipClass,
    isPrivate,
    scope,
    cidr: fromU32(netNum) + '/' + prefix,
    binary: [24, 16, 8, 0].map((s) => ((ipNum >>> s) & 255).toString(2).padStart(8, '0')).join('.'),
  };
}

// ---------------- جيولوكيشن IP ----------------
export async function geoIp(ip = '') {
  const target = String(ip || '').trim();
  if (target && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(target) && !/^[0-9a-f:]+$/i.test(target)) {
    throw new Error('عنوان IP غير صالح. اكتب عنواناً مثل 8.8.8.8 أو اتركه فارغاً لعنوانك.');
  }
  const res = await fetch('https://ipwho.is/' + encodeURIComponent(target), { cache: 'no-store' });
  if (!res.ok) throw new Error('تعذّر جلب معلومات العنوان (HTTP ' + res.status + ').');
  const d = await res.json();
  if (!d || !d.success) throw new Error((d && d.message) || 'تعذّر جلب معلومات هذا العنوان.');
  return {
    ip: d.ip,
    type: d.type,
    continent: d.continent,
    country: d.country,
    region: d.region,
    city: d.city,
    postal: d.postal,
    latitude: d.latitude,
    longitude: d.longitude,
    timezone: d.timezone && d.timezone.id,
    isp: d.connection && (d.connection.isp || d.connection.org),
    org: d.connection && d.connection.org,
    asn: d.connection && d.connection.asn,
    domain: d.connection && d.connection.domain,
  };
}

// ---------------- فحص التعرّض على الإنترنت (Shodan InternetDB) ----------------
export async function checkExposure(ip) {
  const target = String(ip || '').trim();
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(target)) throw new Error('اكتب عنوان IP عاماً مثل 8.8.8.8 (أو اضغط «استخدم عنواني الحالي»).');
  const res = await fetch('https://internetdb.shodan.io/' + encodeURIComponent(target), { cache: 'no-store' });
  if (res.status === 404) return { ip: target, ports: [], hostnames: [], tags: [], vulns: [], cpes: [], empty: true };
  if (!res.ok) throw new Error('تعذّر فحص العنوان (HTTP ' + res.status + ').');
  const d = await res.json();
  return {
    ip: d.ip || target,
    ports: Array.isArray(d.ports) ? d.ports : [],
    hostnames: Array.isArray(d.hostnames) ? d.hostnames : [],
    tags: Array.isArray(d.tags) ? d.tags : [],
    vulns: Array.isArray(d.vulns) ? d.vulns : [],
    cpes: Array.isArray(d.cpes) ? d.cpes : [],
    empty: false,
  };
}

// ---------------- MAC ----------------
export function validateMac(mac) {
  return /^(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(String(mac || '').trim());
}

export async function macInfo(mac) {
  const clean = normalizeMac(mac);
  if (!clean) throw new Error('عنوان MAC غير صالح. مثال: 50:C7:BF:12:34:56');
  const { vendor, source } = await lookupVendor(clean);
  const type = classifyDevice({ vendor });
  const bits = clean.slice(0, 2);
  const b = parseInt(bits, 16);
  const multicast = (b & 1) === 1;
  const locallyAdministered = (b & 2) === 2;
  const randomMac = locallyAdministered;
  return { mac: clean, vendor: vendor || 'غير معروف', source, type, multicast, randomMac };
}

// ---------------- مولّد كلمات المرور ----------------
export function genPassword({ length = 16, upper = true, lower = true, digits = true, symbols = true } = {}) {
  let pools = [];
  if (lower) pools.push('abcdefghijkmnopqrstuvwxyz');
  if (upper) pools.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
  if (digits) pools.push('23456789');
  if (symbols) pools.push('!@#$%^&*-_=+?');
  if (!pools.length) pools.push('abcdefghijkmnopqrstuvwxyz');
  const len = Math.min(64, Math.max(8, Number(length) || 16));
  const all = pools.join('');
  const rnd = (n) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % n;
  };
  const chars = [];
  for (const p of pools) chars.push(p[rnd(p.length)]);
  while (chars.length < len) chars.push(all[rnd(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join('');
  return { password, ...passwordStrength(password) };
}

export function passwordStrength(pw) {
  const s = String(pw || '');
  let pool = 0;
  if (/[a-z]/.test(s)) pool += 24;
  if (/[A-Z]/.test(s)) pool += 24;
  if (/\d/.test(s)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(s)) pool += 17;
  const entropy = Math.round(s.length * Math.log2(pool || 1));
  let label = 'ضعيفة جداً';
  let tone = 'bad';
  if (entropy >= 90) {
    label = 'قوية جداً';
    tone = 'good';
  } else if (entropy >= 65) {
    label = 'قوية';
    tone = 'good';
  } else if (entropy >= 45) {
    label = 'متوسطة';
    tone = 'warn';
  }
  return { length: s.length, entropy, label, tone };
}

// ---------------- ربط الواجهة ----------------
export function initTools({ state, save, toast }) {
  const $ = (sel) => document.querySelector(sel);
  const setBusy = (btn, busy, label) => {
    if (!btn) return;
    if (busy) {
      btn.dataset.old = btn.textContent;
      btn.textContent = label || 'جارٍ...';
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.old || btn.textContent;
      btn.disabled = false;
    }
  };
  const row = (k, v, ltr = false) => `<div class="kv-row"><dt>${esc(k)}</dt><dd class="${ltr ? 'ltr' : ''}">${esc(v)}</dd></div>`;

  // DNS
  const btnDns = $('#btnToolDns');
  if (btnDns) {
    btnDns.addEventListener('click', async () => {
      const out = $('#toolDnsOut');
      const name = $('#toolDnsName').value.trim();
      const type = $('#toolDnsType').value;
      setBusy(btnDns, true, 'جارٍ الاستعلام...');
      out.innerHTML = '<div class="empty">جارٍ الاستعلام عبر DNS مشفّر...</div>';
      try {
        const r = await lookupDoh(name, type);
        const rows = r.answers
          .map((a) => `<div class="tool-answer"><span class="tag">${esc(a.type)}</span><b dir="ltr">${esc(a.data)}</b><small>TTL ${esc(a.ttl)}</small></div>`)
          .join('');
        out.innerHTML =
          `<div class="kv-row"><dt>الحالة</dt><dd>${esc(r.statusText)}</dd></div>` +
          row('الخادم المستخدم', r.resolver) +
          (rows ? `<div class="tool-answers">${rows}</div>` : '<div class="empty">لا توجد نتائج لهذا النوع. جرّب نوعاً آخر (TXT أو MX أو AAAA).</div>');
      } catch (e) {
        out.innerHTML = `<div class="apply-err">${esc(e.message || 'فشل الاستعلام.')}</div>`;
      } finally {
        setBusy(btnDns, false);
      }
    });
  }

  // حاسبة الشبكة
  const btnSubnet = $('#btnToolSubnet');
  if (btnSubnet) {
    const run = () => {
      const out = $('#toolSubnetOut');
      const r = calcSubnet($('#toolSubnetInput').value);
      if (!r.ok) {
        out.innerHTML = `<div class="apply-err">${esc(r.error)}</div>`;
        return;
      }
      out.innerHTML = [
        row('العنوان', r.ip, true),
        row('البادئة (CIDR)', '/' + r.prefix, true),
        row('قناع الشبكة', r.mask, true),
        row('القناع العكسي (Wildcard)', r.wildcard, true),
        row('عنوان الشبكة', r.network, true),
        row('عنوان البث (Broadcast)', r.broadcast, true),
        row('أول جهاز', r.firstHost, true),
        row('آخر جهاز', r.lastHost, true),
        row('عدد الأجهزة المتاحة', r.hosts.toLocaleString('en-US'), true),
        row('نطاق العناوين', r.cidr, true),
        row('فئة العنوان', r.ipClass, true),
        row('النطاق', r.scope),
        row('ثنائي', r.binary, true),
      ].join('');
    };
    btnSubnet.addEventListener('click', run);
    $('#toolSubnetInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        run();
      }
    });
  }

  // جيولوكيشن
  const btnGeo = $('#btnToolGeo');
  if (btnGeo) {
    const runGeo = async (ip) => {
      const out = $('#toolGeoOut');
      setBusy(btnGeo, true, 'جارٍ الجلب...');
      out.innerHTML = '<div class="empty">جارٍ جلب بيانات الموقع...</div>';
      try {
        const g = await geoIp(ip);
        out.innerHTML = [
          row('عنوان IP', g.ip, true),
          row('النوع', g.type || '—', true),
          row('القارة', g.continent || '—'),
          row('الدولة', g.country || '—'),
          row('المنطقة', g.region || '—'),
          row('المدينة', g.city || '—'),
          row('مزود الخدمة', g.isp || '—'),
          row('المنظمة', g.org || '—'),
          row('ASN', g.asn || '—', true),
          row('النطاق', g.domain || '—', true),
          row('الإحداثيات', g.latitude != null ? `${g.latitude}, ${g.longitude}` : '—', true),
          row('المنطقة الزمنية', g.timezone || '—', true),
        ].join('');
      } catch (e) {
        out.innerHTML = `<div class="apply-err">${esc(e.message || 'فشل الجلب.')}</div>`;
      } finally {
        setBusy(btnGeo, false);
      }
    };
    btnGeo.addEventListener('click', () => runGeo($('#toolGeoIp').value.trim()));
    $('#btnToolGeoMine').addEventListener('click', () => {
      const ip = state.network && state.network.ip && state.network.ip.ip;
      if (!ip) {
        toast('اجلب معلومات IP أولاً من تبويب تحليل الشبكة');
        return;
      }
      $('#toolGeoIp').value = ip;
      runGeo(ip);
    });
  }

  // فحص التعرّض
  const btnExp = $('#btnToolExposure');
  if (btnExp) {
    const runExp = async (ip) => {
      const out = $('#toolExposureOut');
      if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(String(ip || '').trim())) {
        out.innerHTML = '<div class="apply-err">اكتب عنوان IP عاماً صحيحاً (مثل 8.8.8.8) أو اضغط «استخدم عنواني الحالي».</div>';
        return;
      }
      setBusy(btnExp, true, 'جارٍ الفحص...');
      out.innerHTML = '<div class="empty">جارٍ فحص المنافذ والخدمات المكشوفة على الإنترنت...</div>';
      try {
        const r = await checkExposure(ip);
        if (r.empty) {
          out.innerHTML = '<div class="apply-ok">لا توجد منافذ أو خدمات مكشوفة معروفة لهذا العنوان في قاعدة Shodan InternetDB. هذا مؤشر جيد وليس ضماناً كاملاً.</div>';
        } else {
          const ports = r.ports.length ? r.ports.map((p) => `<span class="chip good-chip">${esc(p)}</span>`).join(' ') : '<span class="muted">لا شيء</span>';
          const vulns = r.vulns.length ? r.vulns.map((v) => `<span class="chip">${esc(v)}</span>`).join(' ') : '<span class="muted small">لا شيء</span>';
          out.innerHTML =
            row('العنوان', r.ip, true) +
            row('أسماء النطاقات', r.hostnames.length ? r.hostnames.join('، ') : '—', true) +
            row('الوسوم', r.tags.length ? r.tags.join('، ') : '—') +
            `<div class="tool-block"><span class="tool-label">المنافذ المفتوحة (${r.ports.length})</span><div class="chips">${ports}</div></div>` +
            `<div class="tool-block"><span class="tool-label">ثغرات معروفة (${r.vulns.length})</span><div class="chips">${vulns}</div></div>` +
            '<div class="muted small">المصدر: Shodan InternetDB. النتائج من مسح دوري للإنترنت العام، وقد لا تشمل كل المنافذ. أغلق أي منفذ لا تحتاجه ولا تفتح لوحة الراوتر على الإنترنت.</div>';
        }
      } catch (e) {
        out.innerHTML = `<div class="apply-err">${esc(e.message || 'فشل الفحص.')}</div>`;
      } finally {
        setBusy(btnExp, false);
      }
    };
    btnExp.addEventListener('click', () => runExp($('#toolExposureIp').value.trim()));
    $('#btnToolExposureMine').addEventListener('click', () => {
      const ip = state.network && state.network.ip && state.network.ip.ip;
      if (!ip) {
        toast('اجلب معلومات IP أولاً من تبويب تحليل الشبكة');
        return;
      }
      $('#toolExposureIp').value = ip;
      runExp(ip);
    });
  }

  // MAC
  const btnMac = $('#btnToolMac');
  if (btnMac) {
    btnMac.addEventListener('click', async () => {
      const out = $('#toolMacOut');
      setBusy(btnMac, true, 'جارٍ البحث...');
      out.innerHTML = '<div class="empty">جارٍ البحث في قاعدة IEEE OUI...</div>';
      try {
        const r = await macInfo($('#toolMacInput').value);
        const sourceNote = r.source === 'local' ? 'قاعدة محلية مختارة' : r.source === 'online' ? 'قاعدة IEEE OUI الكاملة' : 'تعذّر تحميل القاعدة (لا إنترنت)';
        out.innerHTML = [
          row('MAC', r.mac, true),
          row('الشركة المصنعة', r.vendor),
          row('نوع الجهاز (تقدير)', r.type.label),
          row('المصدر', sourceNote),
          row('MAC محلي/عشوائي', r.randomMac ? 'نعم — على الأرجح عنوان عشوائي للخصوصية (iOS/Android)' : 'لا — عنوان ثابت مسجّل'),
          row('عنوان متعدد البث', r.multicast ? 'نعم' : 'لا'),
        ].join('') + (r.randomMac ? '<div class="muted small">الأجهزة الحديثة تستخدم MAC عشوائياً لكل شبكة، لذلك قد لا تجد الشركة المصنعة. اسم الجهاز (Hostname) يبقى أدق للتعرف عليه.</div>' : '');
      } catch (e) {
        out.innerHTML = `<div class="apply-err">${esc(e.message || 'فشل البحث.')}</div>`;
      } finally {
        setBusy(btnMac, false);
      }
    });
  }

  // كلمة المرور
  const btnPw = $('#btnToolPw');
  if (btnPw) {
    let lastPw = '';
    const generate = () => {
      const r = genPassword({
        length: Number($('#toolPwLen').value) || 16,
        upper: $('#toolPwUpper').checked,
        lower: true,
        digits: $('#toolPwDigits').checked,
        symbols: $('#toolPwSymbols').checked,
      });
      lastPw = r.password;
      $('#toolPwOut').innerHTML = `<div class="pw-box"><code dir="ltr" id="toolPwValue">${esc(r.password)}</code></div>
        <div class="meter"><span>القوة</span><div class="bar"><div class="bar-fill ${r.tone === 'good' ? '' : r.tone}" style="width:${Math.min(100, Math.round((r.entropy / 100) * 100))}%"></div></div><span>${esc(r.label)}</span></div>
        <div class="muted small">الطول ${r.length} حرفاً — إنتروبيا ${r.entropy} بت. كلمة المرور هذه مناسبة للواي فاي (WPA2/WPA3) وتحتاج 8 أحرف على الأقل.</div>`;
      state.tools = state.tools || {};
      state.tools.lastPw = r.password;
      save();
    };
    btnPw.addEventListener('click', generate);
    $('#btnToolPwCopy').addEventListener('click', async () => {
      if (!lastPw) {
        toast('ولّد كلمة مرور أولاً');
        return;
      }
      try {
        await navigator.clipboard.writeText(lastPw);
        toast('نُسخت كلمة المرور');
      } catch {
        toast('انسخها يدوياً من الصندوق');
      }
    });
    if (!lastPw) generate();
  }
}
