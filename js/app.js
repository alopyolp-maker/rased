import { loadState, persist } from './store.js';
import {
  getConnInfo,
  fetchIpInfo,
  runLatencyTest,
  testDownload,
  testUpload,
} from './network.js';
import { CHANNELS_24, CHANNELS_5, DEMO_NETWORKS, analyzeWifi } from './wifi.js';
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
import { analyzeLocal, reportToText, askRemoteAI, testRemoteAI, buildContextText, fetchModels, AI_PRESETS } from './ai.js';
import { initModem } from './modem.js';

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
    save();
    renderLatency();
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
  box.innerHTML = `
    <div class="speed-grid">
      <div class="speed-box"><b>${fmt(sp.down, 1)}</b><span>تنزيل (ميجابت/ث)</span></div>
      <div class="speed-box"><b>${sp.up != null ? fmt(sp.up, 1) : '—'}</b><span>رفع (ميجابت/ث)</span></div>
    </div>
    <div class="muted small" style="margin-top:10px">آخر اختبار: ${new Date(sp.testedAt).toLocaleString('ar')}${
      sp.upError ? ' — تعذّر قياس الرفع.' : ''
    }</div>`;
}

async function onSpeed() {
  const btn = $('#btnSpeed');
  btn.disabled = true;
  btn.textContent = 'جارٍ اختبار التنزيل...';
  const box = $('#speedResults');
  box.innerHTML = '<div class="empty">جارٍ قياس سرعة التنزيل...</div>';
  const result = { down: null, up: null, testedAt: Date.now(), upError: false };
  try {
    const down = await testDownload(10_000_000);
    result.down = down.mbps;
    state.network.speed = result;
    save();
    renderSpeed();
    btn.textContent = 'جارٍ اختبار الرفع...';
    try {
      const up = await testUpload(2_000_000);
      result.up = up.mbps;
    } catch {
      result.upError = true;
    }
    result.testedAt = Date.now();
    state.network.speed = result;
    save();
    renderSpeed();
    updateDashboard();
    toast('اكتمل اختبار السرعة');
  } catch {
    box.innerHTML = '<div class="empty">فشل اختبار السرعة. قد يمنع اتصالك أو إضافات المتصفح الوصول إلى خادم القياس.</div>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'تشغيل الاختبار';
  }
}

// ---------------- Wi-Fi ----------------
function updateWifiForm() {
  const band = $('#wfBand').value;
  const chSel = $('#wfChannel');
  const prevCh = chSel.value;
  chSel.innerHTML = '';
  const channels = band === '2.4' ? CHANNELS_24 : CHANNELS_5;
  const prevNum = Number(prevCh);
  channels.forEach((c) => {
    const opt = new Option(c, c);
    chSel.add(opt);
  });
  if (channels.includes(prevNum)) chSel.value = String(prevNum);
  else chSel.value = String(band === '2.4' ? 1 : 36);

  const wSel = $('#wfWidth');
  const prevW = Number(wSel.value) || 0;
  wSel.innerHTML = '';
  const widths = band === '2.4' ? [20, 40] : [20, 40, 80];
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
  const weak = networks.filter((n) => ['WEP', 'بدون حماية', 'WPA'].includes(n.security));
  if (weak.length) {
    items.push(`<b>تحذير أمني:</b> توجد شبكات بحماية ضعيفة أو مفتوحة (${esc([...new Set(weak.map((n) => n.ssid))].join('، '))}). استخدم WPA2 أو WPA3.`);
  }
  if (res.nets24.length) {
    items.push(`<b>2.4 GHz:</b> اضبط الراوتر على القناة <b>${res.best24.ch}</b> بعرض 20 MHz. هذه القناة الأقل تداخلاً مع الشبكات القريبة.`);
  }
  if (res.nets5.length) {
    items.push(`<b>5 GHz:</b> القناة المقترحة <b>${res.best5.ch}</b> بعرض 80 MHz. سرعة أعلى ومدى أقصر.`);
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

function renderWifi() {
  const networks = state.wifi.networks || [];
  $('#wifiCount').textContent = String(networks.length);

  const list = $('#wifiList');
  if (!networks.length) {
    list.innerHTML = '<div class="empty">لا توجد شبكات بعد.</div>';
  } else {
    list.innerHTML = networks
      .map((n) => {
        const weak = ['WEP', 'بدون حماية', 'WPA'].includes(n.security);
        return `<div class="wifi-item">
          <div class="wifi-info">
            <b>${esc(n.ssid)}</b>
            <div class="wifi-meta">
              <span class="tag">${esc(n.band)} GHz</span>
              <span class="tag">قناة ${esc(n.channel)}</span>
              <span class="tag">${esc(n.width)} MHz</span>
              <span class="tag">${esc(n.signal)} dBm</span>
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

  const advice = $('#wifiAdvice');
  const cards = networks.length
    ? `<div class="advice-cards">
        <div class="advice-card"><span>أفضل قناة 2.4 GHz</span><b>القناة ${res.best24.ch}</b><small>ازدحام ${Math.round(res.best24.pct)}%</small></div>
        <div class="advice-card"><span>أفضل قناة 5 GHz</span><b>القناة ${res.best5.ch}</b><small>ازدحام ${res.best5.pct}%</small></div>
      </div>`
    : '';
  advice.innerHTML = cards + '<ul>' + buildWifiAdvice(res, networks).map((i) => `<li>${i}</li>`).join('') + '</ul>';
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

['#aiFormat', '#aiBaseUrl', '#aiModel', '#aiKey'].forEach((sel) => {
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
  renderWifi();
  renderRoomFindings();
  renderUnknownDevices();
  renderRoomRisk();
  renderAiSettings();
  renderAiReport();
  refreshServerAi();
  renderModemChecks();
  setCamUI(false);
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
