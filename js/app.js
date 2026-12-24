import { loadState, persist } from './store.js';
import {
  getConnInfo,
  fetchIpInfo,
  runLatencyTest,
  runSpeedTest,
} from './network.js';
import { CHANNELS_24, CHANNELS_5, CHANNELS_6, DEMO_NETWORKS, analyzeWifi, signalQuality, isWeakSecurity, BAND_LABELS } from './wifi.js';
import {
  ROOM_FINDINGS,
  MODEM_CHECKS,
  computeRoomRisk,
  cameraSupported,
  startCamera,
  stopCamera,
  sampleVideo,
  captureSnapshot,
} from './room.js';
import { analyzeLocal, reportToText, askRemoteAI, askRemoteChat, testRemoteAI, buildContextText, fetchModels, AI_PRESETS } from './ai.js';
import { initModem } from './modem.js';
import { diagnose } from './diagnose.js';
import { answerLocal } from './assistant.js';
import { initTools } from './tools.js';
import { parseDeviceList, identifyDevices, DEMO_DEVICES, TYPE_LABEL } from './devices.js';

const state = loadState();
const $ = (sel) => document.querySelector(sel);
const save = () => persist(state);
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n.toFixed(d) : '—');

// ---------------- Toast ----------------
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------------- Tabs ----------------
function setTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.goto)));

// ---------------- Network ----------------
function kvRow(label, value, ltr = false) {
  return `<div class="kv-row"><dt>${esc(label)}</dt><dd class="${ltr ? 'ltr' : ''}">${esc(value)}</dd></div>`;
}

function renderConnInfo() {
  const c = getConnInfo();
  $('#connInfo').innerHTML = [
    kvRow('حالة الاتصال', c.online ? 'متصل بالإنترنت' : 'غير متصل'),
    kvRow('نوع الشبكة (تقدير)', c.type),
    kvRow('سرعة تقديرية', c.downlink != null ? c.downlink + ' ميجابت/ث' : 'غير متاحة في هذا المتصفح'),
    kvRow('زمن الاستجابة التقديري', c.rtt != null ? c.rtt + ' مللي ثانية' : 'غير متاح في هذا المتصفح'),
    kvRow('توفير البيانات', c.saveData == null ? 'غير معروف' : c.saveData ? 'مفعّل' : 'غير مفعّل'),
    kvRow('نظام الجهاز', c.platform),
    kvRow('لغة المتصفح', c.language, true),
    kvRow('أنوية المعالج', c.cores != null ? c.cores : 'غير متاح'),
    kvRow('ذاكرة الجهاز التقديرية', c.memory != null ? c.memory + ' GB' : 'غير متاحة في هذا المتصفح'),
    kvRow('أبعاد الشاشة', c.screen, true),
    kvRow('شاشة لمس', c.touch ? 'نعم' : 'لا'),
  ].join('');
}

function renderIpInfo() {
  const box = $('#ipInfo');
  const d = state.network.ip;
  if (!d) {
    box.innerHTML = '<div class="empty">اضغط «جلب معلومات IP» لمعرفة عنوانك ومزود الخدمة.</div>';
    return;
  }
  box.innerHTML = [
    kvRow('عنوان IP', d.ip, true),
    kvRow('مزود الخدمة', d.isp),
    kvRow('المدينة', d.city),
    kvRow('الدولة', d.country),
    ...(d.asn ? [kvRow('ASN', 'AS' + d.asn, true)] : []),
    kvRow('آخر تحديث', new Date(d.fetchedAt).toLocaleString('ar')),
  ].join('');
}

async function onFetchIp() {
  const btn = $('#btnIpInfo');
  btn.disabled = true;
  btn.textContent = 'جارٍ الجلب...';
  try {
    const info = await fetchIpInfo();
    state.network.ip = { ...info, fetchedAt: Date.now() };
    save();
    renderIpInfo();
    updateDashboard();
    toast('تم جلب معلومات المزود');
  } catch {
    toast('تعذّر جلب معلومات IP. تحقق من الاتصال.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'جلب معلومات IP';
  }
}

function latencyTone(avg) {
  if (avg == null) return '';
  if (avg > 100) return 'bad';
  if (avg > 50) return 'warn';
  return '';
}

function renderLatency() {
  const box = $('#latencyResults');
  const lat = state.network.latency;
  if (!lat) {
    box.innerHTML = '<div class="empty">لم يُشغّل الاختبار بعد.</div>';
    return;
  }
  const o = lat.overall;
  const rows = lat.targets
    .map((t) => {
      const w = t.avg != null ? clamp((t.avg / 200) * 100, 4, 100) : 0;
      const tone = latencyTone(t.avg);
      const val = t.avg != null ? `${fmt(t.avg)} ms` : 'فشل';
      const sub = t.avg != null ? `±${fmt(t.jitter)} | فقدان ${t.loss}` : `فقدان ${t.loss}`;
      return `<div class="ping-row">
        <span class="ping-name">${esc(t.name)}</span>
        <div class="ping-bar"><i class="${tone}" style="width:${w}%"></i></div>
        <span class="ping-val">${val}<small>${sub}</small></span>
      </div>`;
    })
    .join('');
  const overall =
    o.avg != null
      ? `<div class="ping-row">
          <span class="ping-name"><b>المتوسط</b></span>
          <div class="ping-bar"><i class="${latencyTone(o.avg)}" style="width:${clamp((o.avg / 200) * 100, 4, 100)}%"></i></div>
          <span class="ping-val">${fmt(o.avg)} ms<small>تذبذب ±${fmt(o.jitter)}</small></span>
        </div>`
      : '<div class="empty">فشلت كل المحاولات. قد يمنع اتصالك أو جدار الحماية هذه الطلبات.</div>';
  box.innerHTML = rows + overall + `<div class="muted small">آخر اختبار: ${new Date(lat.testedAt).toLocaleString('ar')}</div>`;
}

async function onLatency() {
  const btn = $('#btnLatency');
  btn.disabled = true;
  btn.textContent = 'جارٍ القياس...';
  $('#latencyResults').innerHTML = '<div class="empty">جارٍ قياس الاستجابة لثلاثة خوادم...</div>';
  try {
    const res = await runLatencyTest({ samples: 4 });
    state.network.latency = res;
    pushHistory();
    save();
    renderLatency();
    renderHistory();
    updateDashboard();
  } catch {
    $('#latencyResults').innerHTML = '<div class="empty">تعذّر إكمال الاختبار.</div>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'تشغيل الاختبار';
  }
}

function renderSpeed() {
  const box = $('#speedResults');
  const sp = state.network.speed;
  if (!sp) {
    box.innerHTML = '<div class="empty">لم يُشغّل الاختبار بعد.</div>';
    return;
  }
  const bb = sp.bufferbloat;
  const bbTone = bb ? (bb.grade === 'A' ? 'good' : bb.grade === 'B' ? 'info' : bb.grade === 'C' ? 'warn' : 'bad') : '';
  const bloat =
    bb && !sp.upError
      ? `<div class="bloat-row"><span class="badge ${bbTone}">Bufferbloat ${esc(bb.grade)} — ${esc(bb.label)}</span><span class="muted small">الاستجابة قبل التحميل ${fmt(sp.idleMs)} ms ← تحت التحميل ${fmt(sp.loadedMs)} ms</span></div>`
      : sp.idleMs != null
      ? `<div class="muted small">الاستجابة قبل التحميل: ${fmt(sp.idleMs)} ms${sp.loadedMs != null ? ` ← تحت التحميل ${fmt(sp.loadedMs)} ms` : ''}</div>`
      : '';
  box.innerHTML = `
    <div class="speed-grid">
      <div class="speed-box"><b>${fmt(sp.down, 1)}</b><span>تنزيل (ميجابت/ث)</span></div>
      <div class="speed-box"><b>${sp.up != null ? fmt(sp.up, 1) : '—'}</b><span>رفع (ميجابت/ث)</span></div>
    </div>
    ${bloat}
    <div class="muted small" style="margin-top:10px">آخر اختبار: ${new Date(sp.testedAt).toLocaleString('ar')}${
      sp.upError ? ' — تعذّر قياس الرفع.' : ''
    }</div>`;
}

async function onSpeed() {
  const btn = $('#btnSpeed');
  btn.disabled = true;
  btn.textContent = 'جارٍ اختبار التنزيل...';
  const box = $('#speedResults');
  box.innerHTML = '<div class="empty">جارٍ قياس الاستجابة ثم سرعة التنزيل والرفع...</div>';
  try {
    const result = await runSpeedTest({
      onProgress: (stage, text) => {
        btn.textContent = stage === 'up' ? 'جارٍ اختبار الرفع...' : stage === 'idle' ? 'جارٍ قياس الاستجابة...' : 'جارٍ اختبار التنزيل...';
        if (stage === 'down') box.innerHTML = '<div class="empty">' + text + '</div>';
      },
    });
    if (result.down == null) throw new Error('no down');
    state.network.speed = result;
    pushHistory();
    save();
    renderSpeed();
    renderHistory();
    updateDashboard();
    toast('اكتمل اختبار السرعة' + (result.bufferbloat ? ` — Bufferbloat ${result.bufferbloat.grade}` : ''));
  } catch {
    box.innerHTML = '<div class="empty">فشل اختبار السرعة. قد يمنع اتصالك أو إضافات المتصفح الوصول إلى خادم القياس.</div>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'تشغيل الاختبار';
  }
}

// ---------------- سجل القياسات ----------------
function pushHistory() {
  const net = state.network;
  const lat = net.latency && net.latency.overall;
  const sp = net.speed;
  const entry = {
    at: Date.now(),
    avg: lat && lat.avg != null ? Math.round(lat.avg) : null,
    jitter: lat && lat.jitter != null ? Math.round(lat.jitter) : null,
    lossPct: lat && lat.lossPct != null ? lat.lossPct : null,
    down: sp && sp.down != null ? Math.round(sp.down * 10) / 10 : null,
    up: sp && sp.up != null ? Math.round(sp.up * 10) / 10 : null,
  };
  if (entry.avg == null && entry.down == null) return;
  net.history = net.history || [];
  net.history.push(entry);
  if (net.history.length > 40) net.history = net.history.slice(-40);
}

function historyChart(history) {
  const pts = history.filter((h) => h.down != null);
  if (pts.length < 1) return '';
  const w = 760, h = 170, pl = 46, pr = 16, pt = 16, pb = 30;
  const max = Math.max(10, ...pts.map((p) => p.down)) * 1.15;
  const xs = (i) => pl + (pts.length === 1 ? (w - pl - pr) / 2 : (i / (pts.length - 1)) * (w - pl - pr));
  const ys = (v) => h - pb - (v / max) * (h - pt - pb);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(p.down).toFixed(1)}`).join(' ');
  const area = `${line} L${xs(pts.length - 1).toFixed(1)},${h - pb} L${xs(0).toFixed(1)},${h - pb} Z`;
  const dots = pts.map((p, i) => `<circle cx="${xs(i).toFixed(1)}" cy="${ys(p.down).toFixed(1)}" r="3.5" fill="#2dd4bf"><title>${new Date(p.at).toLocaleString('ar')}: ${p.down} Mbps</title></circle>`).join('');
  const grid = [0, 0.5, 1].map((f) => {
    const y = ys(max * f);
    return `<line x1="${pl}" x2="${w - pr}" y1="${y}" y2="${y}" stroke="rgba(148,163,184,.16)" stroke-dasharray="3 4"/><text x="${pl - 8}" y="${y + 4}" text-anchor="end" fill="#93a4bd" font-size="10">${(max * f).toFixed(0)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" class="line-chart" role="img" aria-label="سجل سرعة التنزيل">${grid}<path d="${area}" fill="rgba(45,212,191,.12)"/><path d="${line}" fill="none" stroke="#2dd4bf" stroke-width="2.5" stroke-linejoin="round"/>${dots}<text x="${w - pr}" y="${h - 8}" text-anchor="end" fill="#93a4bd" font-size="10">Mbps — آخر ${pts.length} قياس</text></svg>`;
}

function renderHistory() {
  const box = $('#historyChart');
  if (!box) return;
  const history = (state.network && state.network.history) || [];
  $('#historyCount').textContent = `${history.length} قياس`;
  if (!history.length) {
    box.innerHTML = '<div class="empty">لم تُجرَ قياسات بعد.</div>';
    return;
  }
  const rows = history
    .slice(-8)
    .reverse()
    .map((h) => {
      const parts = [];
      if (h.down != null) parts.push(`تنزيل ${h.down} Mbps`);
      if (h.up != null) parts.push(`رفع ${h.up} Mbps`);
      if (h.avg != null) parts.push(`استجابة ${h.avg} ms`);
      if (h.jitter != null) parts.push(`تذبذب ±${h.jitter} ms`);
      return `<div class="history-row"><span class="muted small">${new Date(h.at).toLocaleString('ar')}</span><b>${parts.join(' | ')}</b></div>`;
    })
    .join('');
  box.innerHTML = historyChart(history) + `<div class="history-list">${rows}</div>`;
}

$('#btnClearHistory').addEventListener('click', () => {
  state.network.history = [];
  save();
  renderHistory();
  toast('مُسح سجل القياسات');
});

// ---------------- Wi-Fi ----------------
function updateWifiForm() {
  const band = $('#wfBand').value;
  const chSel = $('#wfChannel');
  const prevCh = chSel.value;
  chSel.innerHTML = '';
  const channels = band === '2.4' ? CHANNELS_24 : band === '6' ? CHANNELS_6 : CHANNELS_5;
  const prevNum = Number(prevCh);
  channels.forEach((c) => {
    const opt = new Option(c, c);
    chSel.add(opt);
  });
  if (channels.includes(prevNum)) chSel.value = String(prevNum);
  else chSel.value = String(band === '2.4' ? 1 : band === '6' ? 37 : 36);

  const wSel = $('#wfWidth');
  const prevW = Number(wSel.value) || 0;
  wSel.innerHTML = '';
  const widths = band === '2.4' ? [20, 40] : [20, 40, 80, 160];
  widths.forEach((w) => wSel.add(new Option(w + ' MHz', w)));
  if (widths.includes(prevW)) wSel.value = String(prevW);
  else wSel.value = String(band === '2.4' ? 20 : 80);
}

function renderChart(el, scores, bestCh, is5 = false) {
  if (!scores.length) {
    el.innerHTML = '<div class="empty">لا توجد بيانات.</div>';
    return;
  }
  const maxPct = Math.max(5, ...scores.map((s) => s.pct));
  el.innerHTML = scores
    .map((s) => {
      const height = clamp((s.pct / maxPct) * 100, 3, 100);
      const cls = s.ch === bestCh ? 'best' : s.pct >= 60 ? 'high' : '';
      return `<div class="col ${cls}" title="القناة ${s.ch}: ازدحام ${Math.round(s.pct)}%">
        <div class="track"><div class="bar" style="height:${height}%"></div></div>
        <span>${s.ch}</span>
      </div>`;
    })
    .join('');
}

function buildWifiAdvice(res, networks) {
  const items = [];
  const weak = networks.filter((n) => isWeakSecurity(n.security));
  if (weak.length) {
    items.push(`<b>تحذير أمني:</b> توجد شبكات بحماية ضعيفة أو مفتوحة (${esc([...new Set(weak.map((n) => n.ssid))].join('، '))}). استخدم WPA2 أو WPA3.`);
  }
  if (res.nets24.length) {
    items.push(`<b>2.4 GHz:</b> اضبط الراوتر على القناة <b>${res.best24.ch}</b> بعرض 20 MHz. هذه القناة الأقل تداخلاً مع الشبكات القريبة.`);
  }
  if (res.nets5.length) {
    items.push(`<b>5 GHz:</b> القناة المقترحة <b>${res.best5.ch}</b> بعرض 80 MHz إن كانت غير مزدحمة. سرعة أعلى ومدى أقصر.`);
  }
  if (res.nets6.length) {
    items.push(`<b>6 GHz:</b> القناة المقترحة <b>${res.best6.ch}</b> — نطاق نظيف وسرعة عالية مع مدى أقصر جداً.`);
  }
  if (res.nets24.length >= 3) {
    items.push('نطاق 2.4 GHz مزدحم. استخدم 5 GHz للأجهزة القريبة (الهاتف، اللابتوب، التلفاز) واترك 2.4 للأجهزة البعيدة وأجهزة المنزل الذكية.');
  }
  if (!networks.length) {
    items.push('أضف الشبكات القريبة أو اضغط «بيانات تجريبية» لرؤية كيف يعمل التحليل. البيانات التجريبية للتوضيح فقط وليست قياساً حقيقياً.');
  }
  items.push('عند اختيار قناة 5 GHz، فضّل 36–48 أو 149–161 لأنها الأكثر دعماً في الأجهزة. اجعل اسم الشبكتين متطابقاً (Band Steering) للتنقل التلقائي.');
  return items;
}

function buildWifiAudit(res, networks) {
  const items = [];
  const weak = networks.filter((n) => isWeakSecurity(n.security));
  const open = networks.filter((n) => ['بدون حماية', 'مفتوحة'].includes(n.security));
  if (weak.length) items.push({ type: 'bad', text: `${weak.length} شبكة بحماية ضعيفة أو مفتوحة: ${[...new Set(weak.map((n) => n.ssid))].join('، ')}. إن ظهرت واحدة منها باسم شبكتك فغيّر الأمان فوراً إلى WPA2/WPA3.` });
  else if (networks.length) items.push({ type: 'good', text: 'كل الشبكات في القائمة تستخدم WPA2 أو WPA3 أو WPA2/WPA3.' });
  if (open.length) items.push({ type: 'bad', text: `شبكة مفتوحة بدون كلمة مرور: ${[...new Set(open.map((n) => n.ssid))].join('، ')}. أي شخص قريب يستطيع الاتصال بها.` });
  if (res.nets24.length) {
    const best = res.best24;
    items.push({ type: best.pct >= 60 ? 'bad' : best.pct >= 35 ? 'warn' : 'good', text: `القناة ${best.ch} هي الأقل ازدحاماً في 2.4 GHz (${best.pct}%). ${best.pct >= 60 ? 'النطاق مزدحم جداً — انقل الأجهزة القريبة إلى 5 GHz.' : 'ازدحام مقبول.'}` });
  }
  if (res.nets5.length) {
    const best = res.best5;
    items.push({ type: best.pct >= 60 ? 'warn' : 'good', text: `القناة ${best.ch} هي الأقل ازدحاماً في 5 GHz (${best.pct}%).` });
  }
  if (res.nets6.length) items.push({ type: 'info', text: `توجد ${res.nets6.length} شبكة على 6 GHz. أفضل قناة ${res.best6.ch} (${res.best6.pct}%).` });
  const highs = networks.filter((n) => Number(n.signal) > -35);
  if (highs.length) items.push({ type: 'info', text: 'إشارة قوية جداً (> -35 dBm): أنت قريب جداً من الراوتر. ابتعد قليلاً إن ظهرت مشاكل تشويش.' });
  if (!networks.length) items.push({ type: 'info', text: 'لا توجد بيانات. في تطبيق أندرويد استخدم «فحص شبكات الواي فاي الآن»، وعلى المتصفح أضف الشبكات يدوياً أو اضغط «بيانات تجريبية».' });
  return `<h4>تدقيق النتيجة</h4><ul class="findings">${items.map((i) => `<li class="f-${i.type}"><span class="dot"></span><span>${esc(i.text)}</span></li>`).join('')}</ul>`;
}

const SPECTRUM_COLORS = ['#2dd4bf', '#38bdf8', '#a78bfa', '#f472b6', '#fbbf24', '#34d399', '#fb7185', '#60a5fa', '#c084fc', '#22d3ee'];
const BAND_DOMAIN = { '2.4': [2405, 2495], '5': [5150, 5855], '6': [5935, 7135] };
const BAND_TICKS = {
  '2.4': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  '5': [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165],
  '6': [1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109, 113, 117, 121, 125, 129, 133, 137, 141, 145, 149, 153, 157, 161, 165, 169, 173, 177, 181, 185, 189, 193, 197, 201, 205, 209, 213, 217, 221, 225, 229, 233],
};
function bandCenter(band, ch) {
  const c = Number(ch);
  if (band === '2.4') return c === 14 ? 2484 : 2412 + 5 * (c - 1);
  if (band === '6') return 5950 + 5 * c;
  return 5000 + 5 * c;
}

// رسم طيف التداخل: منحنى لكل شبكة على محور الترددات + خط القناة الأفضل
function renderSpectrum(el, networks, band, bestCh) {
  if (!el) return '';
  if (!networks.length) {
    el.innerHTML = `<div class="empty">لا توجد شبكات على ${BAND_LABELS[band]}.</div>`;
    return '';
  }
  const W = 820, H = 196, base = 164, padX = 14;
  const [fLo, fHi] = BAND_DOMAIN[band];
  const xOf = (f) => padX + ((f - fLo) / (fHi - fLo)) * (W - padX * 2);
  const ticks = BAND_TICKS[band];
  const labelEvery = band === '6' ? 8 : band === '5' ? 2 : 1;
  let grid = '';
  ticks.forEach((ch, i) => {
    const x = xOf(bandCenter(band, ch));
    if (x < padX - 1 || x > W - padX + 1) return;
    grid += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="14" y2="${base}" stroke="rgba(148,163,184,.10)"/>`;
    if (i % labelEvery === 0) grid += `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#93a4bd" font-size="10">${ch}</text>`;
  });
  const bestX = xOf(bandCenter(band, bestCh));
  const bestLine = `<line x1="${bestX.toFixed(1)}" x2="${bestX.toFixed(1)}" y1="10" y2="${base}" stroke="#34d399" stroke-width="1.5" stroke-dasharray="5 4" opacity=".85"/><rect x="${(bestX - 26).toFixed(1)}" y="2" width="52" height="16" rx="8" fill="rgba(52,211,153,.18)"/><text x="${bestX.toFixed(1)}" y="14" text-anchor="middle" fill="#34d399" font-size="10" font-weight="700">الأفضل ${bestCh}</text>`;
  const sorted = [...networks].sort((a, b) => Number(a.signal) - Number(b.signal));
  const curves = sorted
    .map((n) => {
      const idx = networks.indexOf(n);
      const color = SPECTRUM_COLORS[idx % SPECTRUM_COLORS.length];
      const fc = bandCenter(band, n.channel);
      const width = Math.max(20, Number(n.width) || 20);
      const wgt = clamp((Number(n.signal) + 95) / 60, 0.12, 1);
      const h = 30 + wgt * 108;
      const sigma = width * 0.42;
      const from = Math.max(fLo + 1, fc - width * 1.9);
      const to = Math.min(fHi - 1, fc + width * 1.9);
      const pts = [];
      for (let i = 0; i <= 56; i++) {
        const f = from + ((to - from) * i) / 56;
        const g = Math.exp(-Math.pow(f - fc, 2) / (2 * sigma * sigma));
        pts.push(`${xOf(f).toFixed(1)},${(base - g * h).toFixed(1)}`);
      }
      const q = signalQuality(n.signal);
      const d = `M${xOf(from).toFixed(1)},${base} L${pts.join(' L')} L${xOf(to).toFixed(1)},${base} Z`;
      return `<path d="${d}" fill="${color}" fill-opacity=".20" stroke="${color}" stroke-width="2" stroke-linejoin="round"><title>${esc(n.ssid)} — قناة ${esc(n.channel)} — ${esc(n.width)} MHz — ${esc(n.signal)} dBm (${esc(q.label)}) — ${esc(n.security)}</title></path>`;
    })
    .join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="spectrum-svg" role="img" aria-label="طيف قنوات ${BAND_LABELS[band]}" dir="ltr">${grid}${bestLine}${curves}</svg>`;
  return networks
    .map((n, i) => `<span class="legend-item"><i style="background:${SPECTRUM_COLORS[i % SPECTRUM_COLORS.length]}"></i>${esc(n.ssid)} <small>${esc(n.channel)}</small></span>`)
    .join('');
}

// ---------------- المسح المباشر لشبكات الواي فاي (تطبيق أندرويد) ----------------
function getWifiScanPlugin() {
  try {
    const cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    if (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'android') return null;
    const p = window.RasedWifiScan || (cap.Plugins && cap.Plugins.WifiScan);
    return p && typeof p.scan === 'function' ? p : null;
  } catch {
    return null;
  }
}

function parseScanCapabilities(cap) {
  const s = String(cap || '');
  if (/WPA3/.test(s) && /WPA2/.test(s)) return 'WPA2/WPA3';
  if (/WPA3/.test(s)) return 'WPA3';
  if (/WPA2/.test(s)) return 'WPA2';
  if (/WPA/.test(s)) return 'WPA';
  if (/WEP/.test(s)) return 'WEP';
  return 'بدون حماية';
}

function scanResultToNetwork(r) {
  const freq = Number(r.frequency) || 0;
  let band = '2.4';
  let channel = 1;
  if (freq >= 5925) {
    band = '6';
    channel = Math.round((freq - 5950) / 5);
  } else if (freq >= 4900) {
    band = '5';
    channel = Math.round((freq - 5000) / 5);
  } else {
    band = '2.4';
    channel = freq === 2484 ? 14 : Math.round((freq - 2407) / 5);
  }
  if (!isFinite(channel) || channel < 1) channel = 1;
  const widthByCode = { 0: 20, 1: 40, 2: 80, 3: 160, 4: 160, 5: 320 };
  return {
    ssid: r.ssid && String(r.ssid).trim() ? String(r.ssid).trim() : 'شبكة مخفية',
    band,
    channel,
    width: widthByCode[r.channelWidth] || 20,
    signal: Number(r.rssi != null ? r.rssi : r.level) || -70,
    security: parseScanCapabilities(r.capabilities),
    bssid: r.bssid || '',
    hidden: !(r.ssid && String(r.ssid).trim()),
  };
}

let wifiScanSync = null;
function initWifiScan() {
  const plugin = getWifiScanPlugin();
  const note = $('#wifiScanNote');
  const badge = $('#wifiScanBadge');
  const btn = $('#btnWifiScan');
  const btnClear = $('#btnWifiScanClear');
  wifiScanSync = () => btnClear.classList.toggle('hidden', !(state.wifi.networks || []).length || !plugin);
  if (!plugin) {
    note.innerHTML =
      'المسح المباشر لشبكات الواي فاي متاح في <b>تطبيق أندرويد (APK)</b> لأنه يحتاج صلاحية المسح من النظام. على رابط المتصفح أضف الشبكات المحيطة يدوياً في الأسفل أو اضغط «بيانات تجريبية» للتجربة. كل التحليلات (الطيف، أفضل قناة، التدقيق، التشخيص) تعمل على البيانات المضافة.';
    badge.textContent = 'إدخال يدوي على المتصفح';
    badge.className = 'badge info';
    btn.classList.add('hidden');
    btnClear.classList.add('hidden');
    return;
  }
  badge.textContent = 'المسح المباشر متاح';
  badge.className = 'badge good';
  btn.classList.remove('hidden');
  note.innerHTML =
    'اضغط الزر لقراءة شبكات الواي فاي المحيطة بجهازك مباشرة (الاسم، القناة، شدة الإشارة، الأمان، وعرض القناة). قد يطلب أندرويد صلاحية الموقع مؤقتاً لأن النظام يطلبها لمسح الواي فاي؛ التطبيق لا يستخدم موقعك ولا يرسله لأي مكان.';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'جارٍ المسح...';
    try {
      const res = await plugin.scan();
      const raw = Array.isArray(res && res.networks) ? res.networks : [];
      if (!raw.length) {
        toast('لم يرجع المسح أي شبكة. تأكد من تشغيل الواي فاي والموقع (GPS) ثم أعد المحاولة.');
        return;
      }
      const map = new Map();
      for (const r of raw) {
        const n = scanResultToNetwork(r);
        const key = `${n.ssid}|${n.band}|${n.channel}`;
        if (!map.has(key) || n.signal > map.get(key).signal) map.set(key, n);
      }
      const list = [...map.values()]
        .sort((a, b) => b.signal - a.signal)
        .slice(0, 60)
        .map((n, i) => ({ ...n, id: 'scan' + Date.now() + '_' + i }));
      state.wifi.networks = list;
      state.wifi.scannedAt = Date.now();
      state.wifi.scanSource = 'android';
      save();
      renderWifi();
      updateDashboard();
      toast(`عثرت على ${list.length} شبكة — حُلّلت القنوات والطيف تلقائياً`);
    } catch (e) {
      const msg = e && e.message ? e.message : 'فشل المسح.';
      toast('تعذّر المسح: ' + msg + ' — تأكد من منح صلاحية الموقع وتشغيل GPS.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'فحص شبكات الواي فاي الآن';
    }
  });
  btnClear.addEventListener('click', () => {
    state.wifi.networks = [];
    state.wifi.scannedAt = null;
    state.wifi.scanSource = null;
    save();
    renderWifi();
    updateDashboard();
    toast('مُسحت نتائج المسح');
  });
}

function renderWifi() {
  const networks = state.wifi.networks || [];
  $('#wifiCount').textContent = String(networks.length);

  const list = $('#wifiList');
  if (!networks.length) {
    list.innerHTML = '<div class="empty">لا توجد شبكات بعد.</div>';
  } else {
    list.innerHTML = networks
      .map((n) => {
        const weak = isWeakSecurity(n.security);
        return `<div class="wifi-item">
          <div class="wifi-info">
            <b>${esc(n.ssid)}</b>
            <div class="wifi-meta">
              <span class="tag">${esc(BAND_LABELS[n.band] || n.band + ' GHz')}</span>
              <span class="tag">قناة ${esc(n.channel)}</span>
              <span class="tag">${esc(n.width)} MHz</span>
              <span class="tag">${esc(n.signal)} dBm · ${esc(signalQuality(n.signal).label)}</span>
              <span class="tag ${weak ? 'danger' : ''}">${esc(n.security)}</span>
            </div>
          </div>
          <button class="wifi-del" type="button" data-del="${esc(n.id)}" title="حذف">×</button>
        </div>`;
      })
      .join('');
  }

  const res = analyzeWifi(networks);
  renderChart($('#chart24'), res.scores24, res.best24.ch);
  renderChart($('#chart5'), res.scores5, res.best5.ch, true);
  const has6 = res.nets6.length > 0;
  $('#chart6').classList.toggle('hidden', !has6);
  $('#specTitle6').classList.toggle('hidden', !has6);
  $('#spectrum6').classList.toggle('hidden', !has6);
  if (has6) renderChart($('#chart6'), res.scores6, res.best6.ch, true);

  const leg24 = renderSpectrum($('#spectrum24'), res.nets24, '2.4', res.best24.ch);
  const leg5 = renderSpectrum($('#spectrum5'), res.nets5, '5', res.best5.ch);
  const leg6 = has6 ? renderSpectrum($('#spectrum6'), res.nets6, '6', res.best6.ch) : '';
  $('#spectrumLegend').innerHTML =
    `<div class="legend-group"><b>2.4 GHz</b><div class="legend-items">${leg24 || '<span class="muted small">لا شبكات</span>'}</div></div>` +
    `<div class="legend-group"><b>5 GHz</b><div class="legend-items">${leg5 || '<span class="muted small">لا شبكات</span>'}</div></div>` +
    (has6 ? `<div class="legend-group"><b>6 GHz</b><div class="legend-items">${leg6}</div></div>` : '');
  $('#spectrumCount').textContent = `${networks.length} شبكة`;
  $('#wifiSourceNote').innerHTML = state.wifi.scannedAt
    ? `مصدر البيانات: <b>مسح مباشر من الجهاز</b> في ${new Date(state.wifi.scannedAt).toLocaleString('ar')}.`
    : networks.length
    ? 'مصدر البيانات: إدخال يدوي أو بيانات تجريبية.'
    : '';
  if (wifiScanSync) wifiScanSync();

  const advice = $('#wifiAdvice');
  const cards = networks.length
    ? `<div class="advice-cards">
        <div class="advice-card"><span>أفضل قناة <bdi dir="ltr">2.4 GHz</bdi></span><b>القناة ${res.best24.ch}</b><small>ازدحام ${Math.round(res.best24.pct)}%</small></div>
        <div class="advice-card"><span>أفضل قناة <bdi dir="ltr">5 GHz</bdi></span><b>القناة ${res.best5.ch}</b><small>ازدحام ${res.best5.pct}%</small></div>
        ${has6 ? `<div class="advice-card"><span>أفضل قناة <bdi dir="ltr">6 GHz</bdi></span><b>القناة ${res.best6.ch}</b><small>ازدحام ${res.best6.pct}%</small></div>` : ''}
      </div>`
    : '';
  advice.innerHTML = cards + '<ul>' + buildWifiAdvice(res, networks).map((i) => `<li>${i}</li>`).join('') + '</ul>';
  $('#wifiAudit').innerHTML = buildWifiAudit(res, networks);
}

$('#wfBand').addEventListener('change', updateWifiForm);
$('#wifiForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const ssid = $('#wfSsid').value.trim() || 'شبكة بدون اسم';
  const net = {
    id: 'n' + Date.now() + Math.floor(Math.random() * 1000),
    ssid,
    band: $('#wfBand').value,
    channel: Number($('#wfChannel').value),
    width: Number($('#wfWidth').value),
    signal: Number($('#wfSignal').value),
    security: $('#wfSecurity').value,
  };
  state.wifi.networks.push(net);
  save();
  $('#wfSsid').value = '';
  renderWifi();
  updateDashboard();
  toast('أُضيفت الشبكة');
});
$('#wifiList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-del]');
  if (!btn) return;
  state.wifi.networks = state.wifi.networks.filter((n) => n.id !== btn.dataset.del);
  save();
  renderWifi();
  updateDashboard();
});
$('#btnDemoWifi').addEventListener('click', () => {
  state.wifi.networks = DEMO_NETWORKS.map((n, i) => ({ ...n, id: 'demo' + i }));
  save();
  renderWifi();
  updateDashboard();
  toast('حُمّلت بيانات تجريبية للتوضيح');
});
$('#btnClearWifi').addEventListener('click', () => {
  state.wifi.networks = [];
  save();
  renderWifi();
  updateDashboard();
});

// ---------------- الأجهزة المتصلة ----------------
function deviceInitial(typeKey) {
  return { camera: 'كام', tv: 'TV', speaker: 'صوت', printer: 'طبع', console: 'ألعاب', nas: 'NAS', router: 'شبكة', smart: 'ذكي', computer: 'PC', phone: 'هاتف', wearable: 'ساعة', unknown: '؟' }[typeKey] || '؟';
}

function renderDevices() {
  const list = (state.devices && state.devices.list) || [];
  const trusted = (state.devices && state.devices.trusted) || {};
  const count = $('#devicesCount');
  const unk = $('#devicesUnknownCount');
  const summary = $('#devicesSummary');
  const box = $('#devicesList');
  if (!box) return;
  if (!list.length) {
    count.textContent = '0';
    unk.textContent = '0 مجهول';
    unk.className = 'badge';
    summary.innerHTML = '<div class="empty">لم تُحلّل أي قائمة بعد.</div>';
    box.innerHTML = '<div class="empty">لم تُحلّل أي قائمة بعد. الصق القائمة ثم اضغط «حلّل الأجهزة».</div>';
    return;
  }
  const unknown = list.filter((d) => d.unknown && !trusted[d.id]);
  count.textContent = `${list.length} جهاز`;
  unk.textContent = `${unknown.length} مجهول`;
  unk.className = 'badge ' + (unknown.length ? 'warn' : 'good');
  const byType = {};
  for (const d of list) byType[d.typeKey || 'unknown'] = (byType[d.typeKey || 'unknown'] || 0) + 1;
  summary.innerHTML = `<div class="type-chips">${Object.entries(byType)
    .map(([k, v]) => `<span class="type-chip"><i>${esc(deviceInitial(k))}</i>${esc(TYPE_LABEL[k] || 'جهاز')} <b>${v}</b></span>`)
    .join('')}</div>`;
  box.innerHTML = list
    .map((d) => {
      const isUnk = d.unknown && !trusted[d.id];
      return `<div class="device-item ${isUnk ? 'is-unknown' : ''}">
        <span class="device-icon">${esc(deviceInitial(d.typeKey))}</span>
        <div class="device-info">
          <b dir="auto">${esc(d.hostname || 'بدون اسم')}</b>
          <div class="wifi-meta">
            ${d.ip ? `<span class="tag ltr">${esc(d.ip)}</span>` : ''}
            ${d.mac ? `<span class="tag ltr">${esc(d.mac)}</span>` : ''}
            <span class="tag">${esc(d.vendor || 'شركة غير معروفة')}</span>
            <span class="tag">${esc(d.typeLabel || 'جهاز')}</span>
            ${isUnk ? '<span class="tag danger">غير معروف</span>' : trusted[d.id] ? '<span class="tag good-tag">موثوق</span>' : ''}
          </div>
        </div>
        <label class="checkline small"><input type="checkbox" data-trust="${esc(d.id)}" ${trusted[d.id] ? 'checked' : ''}><span>موثوق</span></label>
      </div>`;
    })
    .join('');
}

async function analyzeDevices() {
  const raw = $('#devicesInput').value;
  const parsed = parseDeviceList(raw);
  if (!parsed.length) {
    toast('لم أجد أسطراً صالحة. الصق قائمة فيها عناوين IP أو MAC.');
    return;
  }
  const btn = $('#btnDevicesAnalyze');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارٍ التعرف...';
  try {
    const list = await identifyDevices(parsed);
    state.devices.raw = raw;
    state.devices.list = list;
    save();
    renderDevices();
    updateDashboard();
    toast(`حُلّل ${list.length} جهاز`);
  } catch {
    toast('تعذّر تحليل القائمة');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

$('#btnDevicesAnalyze').addEventListener('click', analyzeDevices);
$('#btnDevicesDemo').addEventListener('click', () => {
  $('#devicesInput').value = DEMO_DEVICES;
  analyzeDevices();
});
$('#btnDevicesClear').addEventListener('click', () => {
  $('#devicesInput').value = '';
  state.devices = { raw: '', list: [], trusted: {} };
  save();
  renderDevices();
  updateDashboard();
});
$('#devicesList').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-trust]');
  if (!cb) return;
  state.devices.trusted = state.devices.trusted || {};
  if (cb.checked) state.devices.trusted[cb.dataset.trust] = true;
  else delete state.devices.trusted[cb.dataset.trust];
  save();
  renderDevices();
  updateDashboard();
});
$('#btnDevicesToRoom').addEventListener('click', () => {
  const list = state.devices.list || [];
  const trusted = (state.devices && state.devices.trusted) || {};
  const unknown = list
    .filter((d) => d.unknown && !trusted[d.id])
    .map((d) => d.hostname || d.mac || d.ip)
    .filter(Boolean);
  if (!unknown.length) {
    toast('لا توجد أجهزة مجهولة غير موثوقة');
    return;
  }
  state.room.unknownDevices = [...new Set([...(state.room.unknownDevices || []), ...unknown])].slice(0, 20);
  save();
  renderUnknownDevices();
  renderRoomRisk();
  updateDashboard();
  toast(`أُضيف ${unknown.length} جهاز مجهول إلى فحص الغرفة`);
});

// ---------------- Room ----------------
function renderRoomFindings() {
  const box = $('#roomFindings');
  const f = state.room.findings || {};
  box.innerHTML = ROOM_FINDINGS.map(
    (item) => `<label class="check-item ${f[item.id] ? 'checked' : ''}">
      <input type="checkbox" data-finding="${item.id}" ${f[item.id] ? 'checked' : ''}>
      <span>${esc(item.label)}</span>
    </label>`
  ).join('');
}

function renderUnknownDevices() {
  const list = state.room.unknownDevices || [];
  $('#unknownDevices').value = list.join('\n');
  $('#unknownChips').innerHTML = list.map((d) => `<span class="chip">${esc(d)}</span>`).join('');
}

function renderRoomRisk() {
  const list = state.room.unknownDevices || [];
  const risk = computeRoomRisk(state.room.findings || {}, list.length);
  const badge = $('#roomLevel');
  badge.textContent = risk.level;
  badge.className = 'badge ' + risk.tone;
  const fill = $('#roomRiskFill');
  fill.style.width = risk.pct + '%';
  fill.className = 'bar-fill ' + (risk.tone === 'good' ? '' : risk.tone);
  $('#roomRiskVal').textContent = risk.pct + '%';
  return risk;
}

$('#roomFindings').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-finding]');
  if (!cb) return;
  state.room.findings = state.room.findings || {};
  state.room.findings[cb.dataset.finding] = cb.checked;
  save();
  renderRoomFindings();
  renderRoomRisk();
  updateDashboard();
});

$('#unknownDevices').addEventListener('input', (e) => {
  const list = e.target.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  state.room.unknownDevices = list;
  save();
  $('#unknownChips').innerHTML = list.map((d) => `<span class="chip">${esc(d)}</span>`).join('');
  renderRoomRisk();
  updateDashboard();
});

// الكاميرا
const video = $('#camVideo');
const FILTER_CSS = {
  normal: 'none',
  ir: 'invert(1) contrast(1.8) grayscale(1) brightness(1.1)',
  contrast: 'contrast(2.2) brightness(1.1) saturate(1.6)',
};
let currentFilter = 'normal';
let lumaTimer = null;

function setCamUI(running, msg) {
  video.classList.toggle('on', running);
  $('#camPlaceholder').style.display = running ? 'none' : 'flex';
  if (msg) $('#camPlaceholder').textContent = msg;
  $('#btnCamStart').disabled = running;
  $('#btnCamStop').disabled = !running;
  $('#btnCamShot').disabled = !running;
  $('#camStatus').textContent = running ? 'الكاميرا تعمل' : 'الكاميرا متوقفة';
  $('#camStatus').className = 'badge ' + (running ? 'good' : '');
}

function applyFilter(name) {
  currentFilter = name;
  video.classList.remove('filter-ir', 'filter-contrast');
  if (name === 'ir') video.classList.add('filter-ir');
  if (name === 'contrast') video.classList.add('filter-contrast');
  document.querySelectorAll('#camFilters .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.filter === name));
}

async function onCamStart() {
  if (!cameraSupported()) {
    setCamUI(false, 'الكاميرا غير مدعومة في هذا المتصفح. جرّب متصفحاً حديثاً أو استخدم هاتفك. يجب أيضاً فتح الموقع عبر HTTPS.');
    return;
  }
  try {
    await startCamera(video);
    applyFilter(currentFilter);
    setCamUI(true);
    clearInterval(lumaTimer);
    lumaTimer = setInterval(() => {
      const s = sampleVideo(video);
      if (!s) return;
      const pct = Math.round((s.mean / 255) * 100);
      $('#lumaFill').style.width = pct + '%';
      $('#lumaVal').textContent = pct + '%';
    }, 600);
  } catch (err) {
    setCamUI(false, 'تعذّر تشغيل الكاميرا: ' + (err && err.message ? err.message : 'تحقق من الإذن.'));
  }
}

function onCamStop() {
  stopCamera();
  clearInterval(lumaTimer);
  video.srcObject = null;
  setCamUI(false, 'شغّل الكاميرا ثم وجّهها نحو الغرفة. جرّب وضع «كشف IR» لرؤية نقاط بنفسجية أو بيضاء من كاميرات مخفية.');
  $('#lumaFill').style.width = '0%';
  $('#lumaVal').textContent = '—';
}

function onCamShot() {
  const data = captureSnapshot(video, FILTER_CSS[currentFilter]);
  if (!data) {
    toast('الكاميرا لم تجهز بعد');
    return;
  }
  const a = document.createElement('a');
  a.href = data;
  a.download = 'rased-room-' + Date.now() + '.png';
  a.click();
  toast('حُفظت الصورة');
}

$('#btnCamStart').addEventListener('click', onCamStart);
$('#btnCamStop').addEventListener('click', onCamStop);
$('#btnCamShot').addEventListener('click', onCamShot);
document.querySelectorAll('#camFilters .seg-btn').forEach((b) =>
  b.addEventListener('click', () => applyFilter(b.dataset.filter))
);
window.addEventListener('beforeunload', () => stopCamera());

// ---------------- AI ----------------
const TYPE_LABELS = { good: 'جيد', warn: 'تحذير', bad: 'خطر', info: 'معلومة' };

function reportHtml(report) {
  const findings = report.findings
    .map((f) => `<li class="f-${f.type}"><span class="dot"></span><span>${esc(f.text)}</span></li>`)
    .join('');
  const recs = report.recs.length
    ? `<h4>التوصيات</h4><ol class="recs">${report.recs.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>`
    : '';
  return `<div class="report-head">
      <span class="badge ${report.tone}">${esc(report.level)}</span>
      <p>${esc(report.summary)}</p>
    </div>
    <ul class="findings">${findings}</ul>${recs}`;
}

function renderAiReport() {
  const box = $('#aiReport');
  const report = state.ai.report;
  if (!report) {
    box.innerHTML = '<div class="empty">اضغط «تحليل النتائج» لإنشاء التقرير.</div>';
    return;
  }
  box.innerHTML = reportHtml(report);
}

function currentAiSettings() {
  return {
    preset: $('#aiPreset').value,
    format: $('#aiFormat').value,
    baseUrl: $('#aiBaseUrl').value.trim(),
    model: $('#aiModel').value.trim(),
    apiKey: $('#aiKey').value.trim(),
    relay: $('#aiRelay').value.trim(),
  };
}

function updateAiStatus() {
  const s = currentAiSettings();
  const badge = $('#aiCfgStatus');
  if (s.baseUrl && s.model && s.apiKey) {
    badge.textContent = 'جاهز — المفتاح محفوظ في جهازك';
    badge.className = 'badge good';
  } else if (!s.apiKey) {
    badge.textContent = 'أدخل مفتاح API';
    badge.className = 'badge warn';
  } else if (!s.model) {
    badge.textContent = 'أدخل اسم النموذج';
    badge.className = 'badge warn';
  } else {
    badge.textContent = 'أدخل عنوان الخدمة';
    badge.className = 'badge warn';
  }
}

function applyPreset(key) {
  const p = AI_PRESETS[key];
  if (!p) return;
  $('#aiFormat').value = p.format;
  $('#aiBaseUrl').value = p.baseUrl;
  $('#aiModel').value = p.model || '';
  $('#aiModel').placeholder = p.model ? p.model : 'اضغط «جلب النماذج المتاحة» أو اكتب الاسم';
  $('#aiModelList').innerHTML = '';
}

function renderAiSettings() {
  const s = state.ai.settings || {};
  const presetKey = AI_PRESETS[s.preset] ? s.preset : 'custom';
  const p = AI_PRESETS[presetKey] || {};
  $('#aiPreset').value = presetKey;
  $('#aiFormat').value = s.format || p.format || 'openai';
  $('#aiBaseUrl').value = s.baseUrl || p.baseUrl || '';
  $('#aiModel').value = s.model || p.model || '';
  $('#aiModel').placeholder = p.model ? p.model : 'اضغط «جلب النماذج المتاحة» أو اكتب الاسم';
  $('#aiKey').value = s.apiKey || '';
  $('#aiRelay').value = s.relay || '';
  updateAiStatus();
}

let serverAi = { configured: false, format: '', baseUrl: '', model: '' };

async function refreshServerAi() {
  const serverNote = $('#aiServerNote');
  const serverBadge = $('#aiServerBadge');
  const serverBtn = $('#btnAnalyzeServer');
  const unavailable =
    'المتاح الآن عبر الرابط العام: المحرك المحلي (يعمل دون مفتاح) والتحليل بالذكاء الاصطناعي الخارجي بعد إدخال مفتاح API بالأعلى. مزوّد الخادم يحتاج تشغيل <code dir="ltr">node server.mjs</code> على جهازك، واكتشاف المودم يحتاج اتصالاً مباشراً بشبكة المودم.';
  // الخادم المحلي يعمل عبر http فقط (localhost أو عنوان الشبكة المحلية).
  if (location.protocol !== 'http:') {
    serverNote.innerHTML = unavailable;
    serverBadge.classList.add('hidden');
    serverBtn.classList.add('hidden');
    return;
  }
  try {
    const res = await fetch('/api/ai/config', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !data.ok) throw new Error('bad');
    serverAi = data;
    serverBadge.classList.remove('hidden');
    serverBadge.textContent = data.configured ? 'مزوّد الخادم: ' + data.model : 'مزوّد الخادم: غير مهيأ';
    serverBadge.className = 'badge ' + (data.configured ? 'good' : '');
    serverBtn.disabled = !data.configured;
    serverBtn.classList.toggle('hidden', !data.configured);
    serverNote.textContent = data.configured
      ? `مزوّد الخادم المحلي مهيأ (${data.format === 'anthropic' ? 'Anthropic' : 'OpenAI'} — ${data.model}). الزر يحلل دون إدخال أي مفتاح في المتصفح.`
      : 'الخادم المحلي يعمل، لكن مزوّد الذكاء الاصطناعي على الخادم غير مهيأ. أعد تشغيل server.mjs مع RASED_AI_KEY وRASED_AI_MODEL وRASED_AI_BASE_URL وRASED_AI_FORMAT.';
  } catch {
    serverAi = { configured: false };
    serverBadge.classList.add('hidden');
    serverBtn.classList.add('hidden');
    serverNote.innerHTML = unavailable;
  }
}

$('#aiPreset').addEventListener('change', () => {
  applyPreset($('#aiPreset').value);
  updateAiStatus();
});

['#aiFormat', '#aiBaseUrl', '#aiModel', '#aiKey', '#aiRelay'].forEach((sel) => {
  $(sel).addEventListener('input', updateAiStatus);
  $(sel).addEventListener('change', updateAiStatus);
});

$('#btnLoadModels').addEventListener('click', async () => {
  const btn = $('#btnLoadModels');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارٍ الجلب...';
  try {
    const settings = currentAiSettings();
    if (!settings.baseUrl) throw new Error('أدخل عنوان الخدمة (Base URL) أولاً.');
    const models = await fetchModels(settings);
    if (!models.length) {
      toast('القائمة فارغة. اكتب اسم النموذج يدوياً.');
      return;
    }
    $('#aiModelList').innerHTML = models.map((id) => `<option value="${esc(id)}"></option>`).join('');
    if (!$('#aiModel').value.trim()) $('#aiModel').value = models[0];
    updateAiStatus();
    toast(`تم جلب ${models.length} نموذجاً — افتح حقل النموذج لاختيار واحد`);
  } catch (e) {
    const msg = e && e.message ? e.message : 'تعذّر جلب النماذج.';
    $('#aiTestOut').innerHTML = `<div class="empty">${esc(msg)}<br>يمكنك كتابة اسم النموذج يدوياً في الحقل الثالث.</div>`;
    toast('تعذّر جلب النماذج — راجع التفاصيل تحت الأزرار');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
});

$('#btnAnalyzeServer').addEventListener('click', async () => {
  const out = $('#aiRemoteOut');
  const btn = $('#btnAnalyzeServer');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارٍ التحليل...';
  out.innerHTML = '<div class="empty">جارٍ إرسال ملخص الفحص إلى مزوّد الخادم المحلي...</div>';
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: buildContextText(state) }),
    });
    const data = await res.json();
    if (!data || !data.ok) throw new Error((data && data.error) || 'فشل الطلب.');
    out.innerHTML = `<div class="remote-text">${esc(data.text)}</div>`;
  } catch (e) {
    out.innerHTML = `<div class="empty">${esc(e && e.message ? e.message : 'فشل الطلب.')}</div>`;
  } finally {
    btn.disabled = !serverAi.configured;
    btn.textContent = old;
  }
});

$('#btnAnalyzeLocal').addEventListener('click', () => {
  const report = analyzeLocal(state);
  state.ai.report = report;
  save();
  renderAiReport();
  updateDashboard();
  toast('أُنشئ التقرير');
});

$('#btnCopyReport').addEventListener('click', async () => {
  const report = analyzeLocal(state);
  state.ai.report = report;
  save();
  renderAiReport();
  const text = reportToText(report);
  try {
    await navigator.clipboard.writeText(text);
    toast('نُسخ التقرير');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('نُسخ التقرير');
    } catch {
      toast('تعذّر النسخ من المتصفح');
    }
    ta.remove();
  }
});

$('#btnSaveAi').addEventListener('click', () => {
  const settings = currentAiSettings();
  state.ai.settings = settings;
  save();
  renderAiSettings();
  toast(settings.apiKey && settings.model && settings.baseUrl ? 'حُفظت الإعدادات والمفتاح على جهازك فقط' : 'حُفظت الإعدادات — أكمل الحقول الناقصة');
});

$('#btnTestAi').addEventListener('click', async () => {
  const settings = currentAiSettings();
  const out = $('#aiTestOut');
  const btn = $('#btnTestAi');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارٍ الاختبار...';
  out.innerHTML = '<div class="empty">جارٍ إرسال طلب تجريبي إلى المزوّد...</div>';
  try {
    const reply = await testRemoteAI(settings);
    out.innerHTML = `<div class="apply-ok">الاتصال ناجح ✓ — رد المزوّد: «${esc(reply.slice(0, 80))}»</div>`;
    state.ai.settings = settings;
    save();
    updateAiStatus();
    toast('الاتصال بالمزوّد ناجح');
  } catch (err) {
    out.innerHTML = `<div class="apply-err">${esc(err && err.message ? err.message : 'فشل الاتصال.')}</div>`;
    toast('فشل اختبار الاتصال');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
});

$('#btnAnalyzeRemote').addEventListener('click', async () => {
  const settings = currentAiSettings();
  const out = $('#aiRemoteOut');
  const btn = $('#btnAnalyzeRemote');
  const oldLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'جارٍ التحليل...';
  out.innerHTML = '<div class="empty">جارٍ إرسال ملخص الفحص إلى المزوّد...</div>';
  try {
    const text = await askRemoteAI(state, settings);
    out.innerHTML = `<div class="remote-text">${esc(text)}</div>`;
    state.ai.settings = settings;
    save();
    renderAiSettings();
    toast('اكتمل التحليل الذكي');
  } catch (err) {
    out.innerHTML = `<div class="empty">${esc(err && err.message ? err.message : 'فشل الطلب.')}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
});

// ---------------- مساعد راصد (محادثة) ----------------
function renderChat() {
  const box = $('#chatLog');
  if (!box) return;
  const log = (state.ai && state.ai.chat) || [];
  if (!log.length) {
    box.innerHTML = '<div class="chat-hint">اسأل عن أي شيء يخص شبكتك: البطء، الأمان، القنوات، الأجهزة، الكاميرات، أو المودم. مثال: «لماذا الإنترنت بطيء؟»</div>';
    return;
  }
  box.innerHTML = log
    .map(
      (m) => `<div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}"><div class="chat-bubble">${esc(m.content)}</div><div class="chat-meta">${m.role === 'user' ? 'أنت' : 'مساعد راصد'}${m.role !== 'user' ? (m.engine === 'ai' ? ' — ذكاء اصطناعي خارجي' : ' — محلي') : ''}</div></div>`
    )
    .join('');
  box.scrollTop = box.scrollHeight;
}

let chatBusy = false;
async function sendChat(text) {
  const q = String(text || '').trim();
  if (!q || chatBusy) return;
  chatBusy = true;
  const useAi = $('#chatUseAi').checked;
  state.ai.chat = state.ai.chat || [];
  state.ai.chat.push({ role: 'user', content: q });
  const btn = $('#btnChatSend');
  btn.disabled = true;
  btn.textContent = 'جارٍ...';
  renderChat();
  save();
  let answer = '';
  let engine = 'local';
  try {
    if (useAi) {
      const settings = currentAiSettings();
      const history = state.ai.chat.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
      answer = await askRemoteChat(state, settings, history, q);
      engine = 'ai';
      if (settings.apiKey && settings.model && settings.baseUrl) {
        state.ai.settings = settings;
        save();
      }
    } else {
      answer = answerLocal(state, q);
    }
  } catch (e) {
    answer = 'تعذّر استخدام الذكاء الاصطناعي الخارجي: ' + (e && e.message ? e.message : 'فشل الطلب.') + '\n\nإليك إجابة المساعد المحلي:\n' + answerLocal(state, q);
    engine = 'local';
  }
  state.ai.chat.push({ role: 'assistant', content: answer, engine });
  if (state.ai.chat.length > 30) state.ai.chat = state.ai.chat.slice(-30);
  save();
  renderChat();
  btn.disabled = false;
  btn.textContent = 'إرسال';
  chatBusy = false;
}

$('#btnChatSend').addEventListener('click', () => {
  const v = $('#chatInput').value;
  $('#chatInput').value = '';
  sendChat(v);
});
$('#chatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const v = e.target.value;
    e.target.value = '';
    sendChat(v);
  }
});
$('#chatQuick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-q]');
  if (b) sendChat(b.dataset.q);
});
$('#btnChatClear').addEventListener('click', () => {
  state.ai.chat = [];
  save();
  renderChat();
  toast('مُسحت المحادثة');
});
$('#chatUseAi').addEventListener('change', () => {
  const on = $('#chatUseAi').checked;
  const b = $('#chatMode');
  b.textContent = on ? 'ذكاء اصطناعي خارجي' : 'مساعد محلي';
  b.className = 'badge ' + (on ? 'good' : 'info');
});

// ---------------- Modem ----------------
function renderModemChecks() {
  const box = $('#modemChecks');
  const checks = state.modem.checks || {};
  box.innerHTML = MODEM_CHECKS.map(
    (c) => `<label class="check-item ${checks[c.id] ? 'checked' : ''}">
      <input type="checkbox" data-modem="${c.id}" ${checks[c.id] ? 'checked' : ''}>
      <span>${esc(c.label)}</span>
    </label>`
  ).join('');
  const done = MODEM_CHECKS.filter((c) => checks[c.id]).length;
  $('#modemProgress').textContent = `${done} / ${MODEM_CHECKS.length}`;
  $('#modemProgress').className = 'badge ' + (done === MODEM_CHECKS.length ? 'good' : done > 0 ? 'warn' : '');
}

$('#modemChecks').addEventListener('change', (e) => {
  const cb = e.target.closest('[data-modem]');
  if (!cb) return;
  state.modem.checks = state.modem.checks || {};
  state.modem.checks[cb.dataset.modem] = cb.checked;
  save();
  renderModemChecks();
  updateDashboard();
});

// ---------------- التشخيص الذكي ----------------
function renderDiagnose() {
  const box = $('#diagScores');
  if (!box) return;
  const d = diagnose(state);
  const health = $('#diagHealth');
  health.textContent = d.health == null ? 'بانتظار القياسات' : `الصحة ${d.health}/100 — ${d.healthText}`;
  health.className = 'badge ' + (d.health == null ? '' : d.health >= 75 ? 'good' : d.health >= 50 ? 'warn' : 'bad');
  box.innerHTML = d.scores
    .map(
      (s) => `<div class="diag-item diag-${s.tone || 'none'}">
        <div class="diag-top"><span>${esc(s.label)}</span><b>${s.value == null ? '—' : s.value}</b></div>
        <div class="bar"><div class="bar-fill ${s.tone === 'good' ? '' : s.tone}" style="width:${s.value == null ? 0 : s.value}%"></div></div>
        <small>${esc(s.text)}</small>
      </div>`
    )
    .join('');
  const issues = d.issues.slice(0, 7);
  $('#diagIssues').innerHTML = issues.length
    ? `<ul class="diag-list">${issues
        .map((i) => `<li class="diag-issue ${i.severity}"><span class="dot"></span><div><b>${esc(i.title)}</b>${i.fix ? `<p>${esc(i.fix)}</p>` : ''}</div></li>`)
        .join('')}</ul>`
    : '<div class="empty">لا توجد ملاحظات. شغّل اختبار الاستجابة والسرعة وأضف شبكات الواي فاي للحصول على تشخيص كامل.</div>';
}

$('#btnDiagRefresh').addEventListener('click', () => {
  renderDiagnose();
  toast('حُدّث التشخيص');
});

// ---------------- Dashboard ----------------
function computeOverall() {
  const parts = [];
  const lat = state.network.latency && state.network.latency.overall;
  if (lat && lat.avg != null) {
    parts.push(clamp(100 - lat.avg * 0.8 - (lat.jitter || 0) * 0.4 - (lat.lossPct || 0), 0, 100));
  }
  const sp = state.network.speed;
  if (sp && sp.down != null) parts.push(clamp(sp.down * 2, 0, 100));
  const risk = computeRoomRisk(state.room.findings || {}, (state.room.unknownDevices || []).length);
  if (risk.scanned) parts.push(100 - risk.pct);
  const networks = state.wifi.networks || [];
  if (networks.length) {
    const res = analyzeWifi(networks);
    let wifiScore = clamp(100 - res.best24.pct, 0, 100);
    const weakCount = networks.filter((n) => ['WEP', 'بدون حماية', 'WPA'].includes(n.security)).length;
    if (weakCount > 0) wifiScore = Math.min(wifiScore, 35);
    parts.push(wifiScore);
  }
  const done = MODEM_CHECKS.filter((c) => state.modem.checks && state.modem.checks[c.id]).length;
  if (done > 0) parts.push((done / MODEM_CHECKS.length) * 100);
  if (!parts.length) return null;
  return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
}

function updateDashboard() {
  // حالة الاتصال
  const online = navigator.onLine;
  $('#onlinePill').classList.toggle('off', !online);
  $('#onlineText').textContent = online ? 'متصل' : 'غير متصل';

  // الاستجابة
  const lat = state.network.latency && state.network.latency.overall;
  if (lat && lat.avg != null) {
    $('#dashLatency').textContent = fmt(lat.avg) + ' ms';
    $('#dashLatencyFoot').textContent = `تذبذب ±${fmt(lat.jitter)} ms | فقدان ${lat.lossPct}%`;
  } else {
    $('#dashLatency').textContent = '—';
    $('#dashLatencyFoot').textContent = 'لم يُختبر بعد';
  }

  // السرعة
  const sp = state.network.speed;
  if (sp && sp.down != null) {
    $('#dashSpeed').textContent = fmt(sp.down, 1) + ' Mbps';
    $('#dashSpeedFoot').textContent = sp.up != null ? `رفع ${fmt(sp.up, 1)} Mbps` : 'لم يُقس الرفع';
  } else {
    $('#dashSpeed').textContent = '—';
    $('#dashSpeedFoot').textContent = 'لم يُختبر بعد';
  }

  // الغرفة
  const risk = computeRoomRisk(state.room.findings || {}, (state.room.unknownDevices || []).length);
  if (risk.scanned) {
    $('#dashRoom').textContent = risk.level;
    $('#dashRoomFoot').textContent = `مستوى الخطر ${risk.pct}%`;
  } else {
    $('#dashRoom').textContent = '—';
    $('#dashRoomFoot').textContent = 'لم يُفحص بعد';
  }

  // المودم
  const done = MODEM_CHECKS.filter((c) => state.modem.checks && state.modem.checks[c.id]).length;
  const modemPct = Math.round((done / MODEM_CHECKS.length) * 100);
  $('#dashModem').textContent = done > 0 ? modemPct + '%' : '—';
  $('#dashModemFoot').textContent = `${done} من ${MODEM_CHECKS.length} خطوات`;

  // الحالة العامة
  const score = computeOverall();
  const ring = $('#overallRing');
  ring.style.setProperty('--score', score == null ? 0 : score);
  $('#overallScore').textContent = score == null ? '—' : String(score);
  const headline = $('#dashHeadline');
  const sub = $('#dashSub');
  if (score == null) {
    headline.textContent = 'ابدأ بفحص شبكتك';
    sub.textContent = 'شغّل فحص الشبكة، ثم أضف شبكات الواي فاي القريبة، وبعدها افحص الغرفة.';
  } else if (score >= 75) {
    headline.textContent = 'شبكتك بحالة جيدة';
    sub.textContent = 'أكمل أي فحص ناقص، وراجع قسم التحليل الذكي للحصول على توصيات مفصلة.';
  } else if (score >= 45) {
    headline.textContent = 'هناك تحسينات مطلوبة';
    sub.textContent = 'راجع التوصيات في قسم التحليل الذكي: القناة الأفضل، الأمان، ونتائج فحص الغرفة.';
  } else {
    headline.textContent = 'هناك ملاحظات تحتاج انتباهك';
    sub.textContent = 'افتح قسم التحليل الذكي لمعرفة المشاكل وطريقة إصلاحها خطوة بخطوة.';
  }
  renderDiagnose();
}

window.addEventListener('online', updateDashboard);
window.addEventListener('offline', updateDashboard);

// ---------------- تثبيت التطبيق (PWA) ----------------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  const b = $('#btnInstall');
  if (b) b.classList.remove('hidden');
});

$('#btnInstall').addEventListener('click', async () => {
  const btn = $('#btnInstall');
  if (!deferredInstall) {
    toast('افتح قائمة المتصفح واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».');
    return;
  }
  deferredInstall.prompt();
  try {
    await deferredInstall.userChoice;
  } catch {
    /* تجاهل */
  }
  deferredInstall = null;
  btn.classList.add('hidden');
});

window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  $('#btnInstall').classList.add('hidden');
  toast('تم تثبيت التطبيق');
});

// ---------------- Init ----------------
function init() {
  updateWifiForm();
  renderConnInfo();
  renderIpInfo();
  renderLatency();
  renderSpeed();
  renderHistory();
  initWifiScan();
  renderWifi();
  renderRoomFindings();
  renderUnknownDevices();
  renderRoomRisk();
  renderDevices();
  renderAiSettings();
  renderAiReport();
  renderChat();
  refreshServerAi();
  renderModemChecks();
  setCamUI(false);
  initTools({ state, save, toast });
  updateDashboard();

  $('#btnConnInfo').addEventListener('click', () => {
    renderConnInfo();
    toast('حُدّثت معلومات الاتصال');
  });
  $('#btnIpInfo').addEventListener('click', onFetchIp);
  $('#btnLatency').addEventListener('click', onLatency);
  $('#btnSpeed').addEventListener('click', onSpeed);

  initModem({ state, save, toast });
}
init();
