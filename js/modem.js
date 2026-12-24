import { buildPlan, validateConfig } from './modem-plan.js';
import { analyzeWifi, CHANNELS_24, CHANNELS_5 } from './wifi.js';

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const cleanIp = (v) =>
  String(v || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');

export function initModem({ state, save, toast }) {
  const $ = (sel) => document.querySelector(sel);
  let agentOnline = false;

  state.modem = state.modem || {};
  state.modem.gateway = state.modem.gateway || null;
  state.modem.plan = state.modem.plan || null;

  // ---------------- API ----------------
  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* رد غير JSON */
    }
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || 'HTTP ' + res.status);
    return data;
  }

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg || 'نُسخ');
      return;
    } catch {
      /* نجرب الطريقة القديمة */
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast(okMsg || 'نُسخ');
    } catch {
      toast('تعذّر النسخ من المتصفح');
    }
    ta.remove();
  }

  // ---------------- حالة الوكيل ----------------
  function setAgent(online) {
    agentOnline = online;
    const b = $('#agentBadge');
    b.textContent = online ? 'الوكيل المحلي متاح' : 'الاكتشاف المباشر غير متاح على الرابط العام';
    b.className = 'badge ' + (online ? 'good' : 'warn');
    $('#agentNote').innerHTML = online
      ? 'التطبيق يعمل محلياً دون إنترنت. الاكتشاف والقراءة والتطبيق التلقائي جاهزة. تأكد أن جهازك متصل بشبكة المودم (كابل أو واي فاي).'
      : 'معالج الإعداد (الخطة وسكربت OpenWrt وخطوات كل مودم) يعمل الآن في الأسفل دون إنترنت. أما اكتشاف المودم وقراءة إعداداته وتطبيق الخطة فتحدث من جهازك المتصل بشبكة المودم عبر تشغيل <code dir="ltr">node server.mjs</code> ثم فتح <code dir="ltr">http://localhost:3000</code>؛ المتصفح على رابط عام لا يستطيع الوصول إلى العناوين المحلية للمودم.';
    $('#btnDiscoverModem').disabled = !online;
    $('#btnProbeModem').disabled = !online;
    $('#btnReadModem').disabled = !online;
  }

  function renderGatewayLine() {
    const g = state.modem.gateway;
    const line = $('#gatewayLine');
    if (!g) {
      line.innerHTML = '<span class="muted small">لم يُحدد مودم بعد.</span>';
      return;
    }
    line.innerHTML = `<span class="muted small">المودم المحدد:</span>
      <a class="badge info" href="${esc(g.ip)}/" target="_blank" rel="noopener" dir="ltr">${esc(cleanIp(g.ip))}</a>
      <span class="badge">${esc(g.vendorName || 'نوع غير معروف')}</span>`;
  }

  function syncGatewayFields() {
    const g = state.modem.gateway;
    if (!g) return;
    const ip = cleanIp(g.ip);
    if (!$('#modemIp').value) $('#modemIp').value = ip;
    if (!$('#owIp').value) $('#owIp').value = ip;
    renderGatewayLine();
  }

  // ---------------- فحص واكتشاف المودم ----------------
  function renderFound(list, out) {
    const found = list.filter((r) => r && r.reachable);
    const failed = list.filter((r) => r && !r.reachable);
    if (!found.length) {
      out.innerHTML =
        '<div class="empty">لم أجد مودماً على هذا العنوان.' +
        (failed[0] && failed[0].error ? ' (' + esc(failed[0].error) + ')' : '') +
        ' جرّب عنواناً آخر مثل 192.168.1.1 أو 192.168.1.254.</div>';
      return;
    }
    out.innerHTML = found
      .map((r) => {
        const vKey = (r.vendor && r.vendor.key) || 'generic';
        const vName = (r.vendor && r.vendor.name) || 'غير معروف';
        return `<div class="found-item">
          <div class="found-info">
            <b dir="ltr">${esc(cleanIp(r.ip))}</b>
            <div class="wifi-meta">
              <span class="tag">${esc(vName)}</span>
              ${r.title ? `<span class="tag">${esc(r.title)}</span>` : ''}
              ${r.needsLogin ? '<span class="tag">يحتاج تسجيل دخول</span>' : '<span class="tag">لا يحتاج تسجيل دخول</span>'}
            </div>
          </div>
          <div class="row">
            <button class="btn small primary" type="button" data-use-ip="${esc(r.ip)}" data-vendor="${esc(vKey)}" data-vendor-name="${esc(vName)}">استخدام هذا المودم</button>
            <a class="btn small ghost" href="${esc(r.ip)}/" target="_blank" rel="noopener">فتح اللوحة</a>
          </div>
        </div>`;
      })
      .join('');
  }

  async function onProbe() {
    const ip = ($('#modemIp').value || '').trim();
    const out = $('#modemProbeOut');
    if (!ip) {
      toast('اكتب عنوان IP للمودم أولاً');
      return;
    }
    out.innerHTML = '<div class="empty">جارٍ فحص العنوان ' + esc(ip) + '...</div>';
    try {
      const data = await api('/api/probe', { target: ip });
      renderFound(data.result ? [data.result] : [], out);
    } catch (e) {
      out.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
    }
  }

  async function onDiscover() {
    const out = $('#modemProbeOut');
    const btn = $('#btnDiscoverModem');
    btn.disabled = true;
    btn.textContent = 'جارٍ البحث...';
    out.innerHTML = '<div class="empty">أبحث عن المودم على عناوين الشبكة المحلية... قد يستغرق حتى 8 ثوانٍ.</div>';
    try {
      const data = await api('/api/discover', {});
      if (!data.found || !data.found.length) {
        out.innerHTML =
          '<div class="empty">لم أجد مودماً. تأكد من الكابل أو الواي فاي، أو اكتب عنوان لوحة المودم يدوياً (مثل 192.168.1.1 أو 192.168.1.254) واضغط «فحص العنوان».</div>';
      } else {
        renderFound(data.found, out);
      }
    } catch (e) {
      out.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
    } finally {
      btn.disabled = !agentOnline;
      btn.textContent = 'اكتشاف المودم تلقائياً';
    }
  }

  $('#modemProbeOut').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-use-ip]');
    if (!btn) return;
    state.modem.gateway = {
      ip: btn.dataset.useIp,
      vendorKey: btn.dataset.vendor || 'generic',
      vendorName: btn.dataset.vendorName || '',
      savedAt: Date.now(),
    };
    save();
    syncGatewayFields();
    const ip = cleanIp(btn.dataset.useIp);
    $('#modemIp').value = ip;
    $('#owIp').value = ip;
    renderGatewayLine();
    toast('تم تحديد المودم: ' + ip);
    if (btn.dataset.vendor === 'openwrt') {
      toast('المودم يدعم القراءة والتطبيق التلقائي عبر OpenWrt');
    }
  });

  // ---------------- قراءة إعدادات OpenWrt ----------------
  async function onRead() {
    const out = $('#modemReadOut');
    const ip = cleanIp($('#owIp').value || (state.modem.gateway && state.modem.gateway.ip) || $('#modemIp').value || '');
    if (!ip) {
      out.innerHTML = '<div class="empty">حدد عنوان المودم أولاً (اكتشفه أو اكتبه في خانة عنوان المودم).</div>';
      return;
    }
    $('#owIp').value = ip;
    const btn = $('#btnReadModem');
    btn.disabled = true;
    btn.textContent = 'جارٍ القراءة...';
    out.innerHTML = '<div class="empty">جارٍ تسجيل الدخول وقراءة الإعدادات من المودم...</div>';
    try {
      const data = await api('/api/openwrt', {
        action: 'info',
        ip,
        username: ($('#owUser').value || 'root').trim() || 'root',
        password: $('#owPass').value,
      });
      const info = data.info || {};
      const wan = info.wan || {};
      const protoText = { pppoe: 'PPPoE (اسم مستخدم وكلمة مرور)', dhcp: 'DHCP تلقائي', static: 'IP ثابت' }[wan.proto] || 'غير معروف';
      const ifaces = (info.wireless && info.wireless.ifaces) || [];
      const ifacesHtml = ifaces.length
        ? ifaces
            .map((i) => {
              const mode = i.mode === 'ap' ? 'AP' : i.mode === 'sta' ? 'عميل / Repeater' : i.mode || '—';
              return `${esc(i.ssid || '(بدون اسم)')} — ${esc(mode)} — ${esc(i.encryption || '—')}${i.hidden ? ' — مخفية' : ''}${i.disabled ? ' — معطلة' : ''}`;
            })
            .join('<br>')
        : '—';
      const rows = [
        ['الطراز', esc(info.model || '—')],
        ['اسم الجهاز', esc(info.hostname || '—')],
        ['إصدار النظام', esc(info.release || '—')],
        ['نوع اتصال الإنترنت (WAN)', esc(protoText)],
        ['اسم مستخدم PPPoE', esc(wan.username || '—')],
        ['DNS', esc(wan.dns || '—')],
        ['الشبكات اللاسلكية الحالية', ifacesHtml],
      ];
      out.innerHTML =
        rows.map(([k, v]) => `<div class="kv-row"><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('') +
        '<div class="muted small">قُرئت الإعدادات من الجهاز مباشرة. استخدم المعالج أدناه لتغييرها.</div>';
      state.modem.gateway = {
        ...(state.modem.gateway || {}),
        ip: 'http://' + ip,
        vendorKey: 'openwrt',
        vendorName: 'OpenWrt / LuCI',
        savedAt: Date.now(),
      };
      save();
      $('#modemIp').value = ip;
      renderGatewayLine();
    } catch (e) {
      out.innerHTML =
        '<div class="empty">' +
        esc(e.message) +
        '<br>القراءة المباشرة تعمل مع مودمات OpenWrt (ومنها KT708 بنظام OpenWrt). لـ TP-Link أو D-Link افتح لوحة المودم من الرابط واستخدم خطوات المعالج.</div>';
    } finally {
      btn.disabled = !agentOnline;
      btn.textContent = 'قراءة الإعدادات';
    }
  }

  // ---------------- المعالج ----------------
  function buildChannelOptions(band, select, keep) {
    const prev = keep != null ? String(keep) : select.value;
    select.innerHTML = '';
    select.add(new Option('تلقائية', 'auto'));
    const list = band === '5' ? CHANNELS_5 : band === '2.4' ? CHANNELS_24 : [];
    list.forEach((c) => select.add(new Option('قناة ' + c, c)));
    if ([...select.options].some((o) => o.value === prev)) select.value = prev;
    else select.value = 'auto';
    select.disabled = band === 'auto';
  }

  function buildWidthOptions(band, keep) {
    const sel = $('#mwWidth');
    const prev = keep != null ? String(keep) : sel.value;
    sel.innerHTML = '';
    const widths = band === '2.4' ? ['20', '40'] : ['20', '40', '80'];
    widths.forEach((w) => sel.add(new Option(w + ' MHz', w)));
    if (widths.includes(prev)) sel.value = prev;
    else sel.value = band === '5' ? '80' : '20';
  }

  function syncWizardFields() {
    const mode = $('#mwMode').value;
    const proto = $('#mwWanProto').value;
    $('#mwWanGroup').classList.toggle('hidden', mode !== 'router');
    $('#mwPppoeFields').classList.toggle('hidden', !(mode === 'router' && proto === 'pppoe'));
    $('#mwStaticFields').classList.toggle('hidden', !(mode === 'router' && proto === 'static'));
    $('#mwUpGroup').classList.toggle('hidden', mode !== 'repeater');
    $('#mwUpKeyField').classList.toggle('hidden', $('#mwUpType').value === 'open');
    $('#mwKeyField').classList.toggle('hidden', $('#mwSecurity').value === 'مفتوحة');
  }

  function getConfig() {
    return {
      mode: $('#mwMode').value,
      wan: {
        proto: $('#mwWanProto').value,
        username: $('#mwPppoeUser').value.trim(),
        password: $('#mwPppoePass').value,
        ip: $('#mwStaticIp').value.trim(),
        netmask: $('#mwStaticMask').value.trim() || '255.255.255.0',
        gateway: $('#mwStaticGw').value.trim(),
        dns: $('#mwStaticDns').value.trim(),
      },
      upstream: {
        ssid: $('#mwUpSsid').value.trim(),
        open: $('#mwUpType').value === 'open',
        key: $('#mwUpKey').value,
        hidden: $('#mwUpHidden').checked,
      },
      wifi: {
        ssid: $('#mwSsid').value.trim(),
        key: $('#mwKey').value,
        security: $('#mwSecurity').value,
        hidden: $('#mwHidden').checked,
        band: $('#mwBand').value,
        channel: $('#mwChannel').value,
        width: $('#mwWidth').value,
      },
    };
  }

  function setConfig(cfg) {
    if (!cfg) return;
    const wan = cfg.wan || {};
    const up = cfg.upstream || {};
    const wifi = cfg.wifi || {};
    $('#mwMode').value = cfg.mode || 'router';
    $('#mwWanProto').value = wan.proto || 'dhcp';
    $('#mwPppoeUser').value = wan.username || '';
    $('#mwPppoePass').value = wan.password || '';
    $('#mwStaticIp').value = wan.ip || '';
    $('#mwStaticMask').value = wan.netmask || '255.255.255.0';
    $('#mwStaticGw').value = wan.gateway || '';
    $('#mwStaticDns').value = wan.dns || '';
    $('#mwUpSsid').value = up.ssid || '';
    $('#mwUpType').value = up.open ? 'open' : 'protected';
    $('#mwUpKey').value = up.key || '';
    $('#mwUpHidden').checked = !!up.hidden;
    $('#mwSsid').value = wifi.ssid || '';
    $('#mwKey').value = wifi.key || '';
    $('#mwSecurity').value = wifi.security || 'WPA2';
    $('#mwHidden').checked = !!wifi.hidden;
    $('#mwBand').value = wifi.band || 'auto';
    buildChannelOptions(wifi.band || 'auto', $('#mwChannel'), wifi.channel || 'auto');
    buildWidthOptions(wifi.band || 'auto', wifi.width || '20');
    syncWizardFields();
  }

  function vendorFromState() {
    const g = state.modem.gateway;
    return {
      vendorKey: (g && g.vendorKey) || 'generic',
      ip: cleanIp((g && g.ip) || $('#modemIp').value || ''),
    };
  }

  function vendorLabel(key) {
    return (
      {
        openwrt: 'OpenWrt / KT708 (OpenWrt)',
        tplink: 'TP-Link',
        dlink: 'D-Link',
        kt708: 'KT708',
        generic: 'راوتر عام',
      }[key] || 'راوتر عام'
    );
  }

  function renderPlan() {
    const box = $('#modemPlanOut');
    const ps = state.modem.plan;
    if (!ps) {
      box.innerHTML = '<div class="empty">لم تُنشأ خطة بعد. اختر الخيارات ثم اضغط «إنشاء الخطة».</div>';
      return;
    }
    const cfg = ps.cfg;
    const plan = buildPlan(cfg, ps.vendorKey, ps.ip);
    const modeLabel = cfg.mode === 'router' ? 'راوتر رئيسي' : cfg.mode === 'ap' ? 'نقطة وصول (AP)' : 'مكرر لاسلكي (Repeater)';
    const protoLabel = cfg.wan.proto === 'pppoe' ? 'PPPoE' : cfg.wan.proto === 'static' ? 'IP ثابت' : 'DHCP تلقائي';
    const vLabel = vendorLabel(ps.vendorKey);
    const summary = `<div class="plan-summary">
      <div class="kv-row"><dt>الوضع</dt><dd>${esc(modeLabel)}</dd></div>
      <div class="kv-row"><dt>نوع المودم</dt><dd>${esc(vLabel)}</dd></div>
      <div class="kv-row"><dt>الشبكة الجديدة</dt><dd dir="ltr">${esc(cfg.wifi.ssid || '—')}</dd></div>
      ${
        cfg.mode === 'repeater'
          ? `<div class="kv-row"><dt>شبكة المصدر</dt><dd dir="ltr">${esc(cfg.upstream.ssid || '—')}${cfg.upstream.hidden ? ' (مخفية)' : ''}${cfg.upstream.open ? ' — مفتوحة' : ''}</dd></div>`
          : ''
      }
      ${cfg.mode === 'router' ? `<div class="kv-row"><dt>اتصال الإنترنت</dt><dd>${esc(protoLabel)}</dd></div>` : ''}
    </div>`;
    box.innerHTML =
      summary +
      `<div class="row plan-actions">
        <button class="btn small primary" type="button" id="btnApplyOwr">تطبيق تلقائي عبر OpenWrt</button>
        <button class="btn small ghost" type="button" id="btnCopyScript">نسخ سكربت OpenWrt</button>
        <button class="btn small ghost" type="button" id="btnCopySteps">نسخ خطوات الإعداد</button>
      </div>
      <div class="muted small">التطبيق التلقائي يعمل مع OpenWrt (ومنها KT708 بنظام OpenWrt) عبر الشبكة المحلية فقط. لـ TP-Link وD-Link والنسخ الأصلية استخدم الخطوات.</div>
      <div id="owrApplyOut"></div>
      <h4>سكربت OpenWrt (UCI)</h4>
      <pre class="script-pre" id="owrScript">${esc(plan.script)}</pre>
      <h4>خطوات الإعداد — ${esc(vLabel)}</h4>
      <ol class="recs">${plan.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  }

  async function onApplyOwr() {
    const ps = state.modem.plan;
    if (!ps) return;
    const out = $('#owrApplyOut');
    if (!agentOnline) {
      out.innerHTML = '<div class="empty">التطبيق التلقائي يحتاج تشغيل الوكيل المحلي (node server.mjs).</div>';
      return;
    }
    const ip = ps.ip || cleanIp((state.modem.gateway && state.modem.gateway.ip) || $('#owIp').value || '');
    if (!ip) {
      out.innerHTML = '<div class="empty">لا أعرف عنوان المودم. اكتشفه أولاً أو اكتبه في خانة عنوان المودم بالأعلى.</div>';
      return;
    }
    const ok =
      ps.vendorKey === 'openwrt'
        ? window.confirm('سيتم تطبيق الخطة على المودم وإعادة تحميل الشبكة. قد ينقطع الاتصال لبضع ثوانٍ. هل تريد المتابعة؟')
        : window.confirm('المودم المحدد ليس OpenWrt. التطبيق التلقائي سيعمل فقط إذا كان الجهاز يعمل بـ OpenWrt. هل تريد المتابعة؟');
    if (!ok) return;
    const btn = $('#btnApplyOwr');
    if (btn) btn.disabled = true;
    out.innerHTML = '<div class="empty">جارٍ إرسال الخطة إلى المودم...</div>';
    try {
      await api('/api/openwrt', {
        action: 'apply',
        ip,
        username: ($('#owUser').value || 'root').trim() || 'root',
        password: $('#owPass').value,
        config: ps.cfg,
      });
      out.innerHTML = '<div class="apply-ok">تم إرسال الإعدادات إلى المودم بنجاح. انتظر 10–20 ثانية ثم أعد الاتصال بالشبكة الجديدة.</div>';
      toast('طُبقت الخطة على المودم');
    } catch (e) {
      out.innerHTML =
        '<div class="apply-err">' +
        esc(e.message) +
        '<br>استخدم سكربت OpenWrt عبر SSH: <code dir="ltr">ssh root@' +
        esc(ip) +
        '</code> ثم الصق السكربت.</div>';
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---------------- ربط الأحداث ----------------
  $('#btnProbeModem').addEventListener('click', onProbe);
  $('#btnDiscoverModem').addEventListener('click', onDiscover);
  $('#btnReadModem').addEventListener('click', onRead);
  $('#modemIp').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onProbe();
  });

  $('#mwMode').addEventListener('change', syncWizardFields);
  $('#mwWanProto').addEventListener('change', syncWizardFields);
  $('#mwUpType').addEventListener('change', syncWizardFields);
  $('#mwSecurity').addEventListener('change', syncWizardFields);
  $('#mwBand').addEventListener('change', () => {
    const band = $('#mwBand').value;
    buildChannelOptions(band, $('#mwChannel'));
    buildWidthOptions(band);
  });

  $('#btnBestChannels').addEventListener('click', () => {
    const networks = (state.wifi && state.wifi.networks) || [];
    if (!networks.length) {
      toast('أضف شبكات الواي فاي في قسم «تحليل الترددات» أولاً');
      return;
    }
    const res = analyzeWifi(networks);
    $('#mwBand').value = '2.4';
    buildChannelOptions('2.4', $('#mwChannel'), res.best24.ch);
    buildWidthOptions('2.4', '20');
    toast(`أفضل قناة 2.4 GHz: ${res.best24.ch} — وأفضل قناة 5 GHz: ${res.best5.ch}`);
  });

  $('#btnBuildPlan').addEventListener('click', () => {
    const cfg = getConfig();
    const errors = validateConfig(cfg);
    if (errors.length) {
      toast(errors[0]);
      $('#modemPlanOut').innerHTML = '<div class="empty">' + errors.map(esc).join('<br>') + '</div>';
      return;
    }
    const v = vendorFromState();
    state.modem.plan = {
      cfg,
      vendorKey: v.vendorKey,
      ip: v.ip,
      createdAt: Date.now(),
    };
    save();
    renderPlan();
    toast('أُنشئت الخطة');
  });

  $('#modemPlanOut').addEventListener('click', (e) => {
    const ps = state.modem.plan;
    if (!ps) return;
    if (e.target.closest('#btnApplyOwr')) {
      onApplyOwr();
      return;
    }
    const plan = buildPlan(ps.cfg, ps.vendorKey, ps.ip);
    if (e.target.closest('#btnCopyScript')) copyText(plan.script, 'نُسخ سكربت OpenWrt');
    if (e.target.closest('#btnCopySteps')) copyText(plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), 'نُسخت الخطوات');
  });

  // ---------------- التهيئة ----------------
  renderGatewayLine();
  syncGatewayFields();
  buildChannelOptions($('#mwBand').value, $('#mwChannel'));
  buildWidthOptions($('#mwBand').value);
  syncWizardFields();

  if (state.modem.plan && state.modem.plan.cfg) {
    setConfig(state.modem.plan.cfg);
    renderPlan();
  } else {
    renderPlan();
  }

  // فحص الوكيل المحلي (يعمل دون إنترنت: الطلب محلي بالكامل).
  // عبر GitHub Pages (https) لا يوجد خادم، لذلك لا نرسل طلباً سيفشل.
  if (location.protocol === 'http:') {
    api('/api/health')
      .then(() => setAgent(true))
      .catch(() => setAgent(false));
  } else {
    setAgent(false);
  }
}
