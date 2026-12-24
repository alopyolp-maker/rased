// خطة إعداد المودم: مولّد سكربت OpenWrt وخطوات الإعداد لكل نوع.
// هذا الملف نقي (بدون DOM) ويُستخدم في المتصفح والخادم المحلي معاً.

export function shQuote(v) {
  return "'" + String(v == null ? '' : v).replace(/'/g, "'\\''") + "'";
}

function uciSet(key, value) {
  return `uci set ${key}=${shQuote(value)}`;
}

export const SECURITY_MAP = {
  'WPA2': 'psk2',
  'WPA3': 'sae',
  'WPA2/WPA3': 'sae-mixed',
  'مفتوحة': 'none',
};

function normalizeMode(mode) {
  return ['router', 'ap', 'repeater'].includes(mode) ? mode : 'router';
}

function setWifiRadio(lines, radioIdx, wifi) {
  if (!wifi || !wifi.channel || wifi.channel === 'auto') return;
  const is24 = radioIdx === 0;
  let htmode = 'HT20';
  if (wifi.width === '80' && !is24) htmode = 'VHT80';
  else if (wifi.width === '40') htmode = 'HT40';
  lines.push(uciSet(`wireless.@wifi-device[${radioIdx}].channel`, String(wifi.channel)));
  lines.push(uciSet(`wireless.@wifi-device[${radioIdx}].htmode`, htmode));
  lines.push(uciSet(`wireless.@wifi-device[${radioIdx}].disabled`, '0'));
}

function applyApIface(lines, idx, wifi) {
  const isOpen = wifi.security === 'مفتوحة';
  const enc = SECURITY_MAP[wifi.security] || 'psk2';
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].mode`, 'ap'));
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].network`, 'lan'));
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].ssid`, wifi.ssid || 'Rased-WiFi'));
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].encryption`, enc));
  lines.push(`uci -q delete wireless.@wifi-iface[${idx}].key || true`);
  if (!isOpen && wifi.key) lines.push(uciSet(`wireless.@wifi-iface[${idx}].key`, wifi.key));
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].hidden`, wifi.hidden ? '1' : '0'));
  lines.push(uciSet(`wireless.@wifi-iface[${idx}].disabled`, '0'));
}

export function buildOpenwrtScript(cfg) {
  const lines = [];
  const mode = normalizeMode(cfg.mode);
  const wifi = cfg.wifi || {};
  const wan = cfg.wan || {};
  const up = cfg.upstream || {};
  const band = wifi.band || 'auto';

  lines.push('#!/bin/sh');
  lines.push('# Rased modem plan - OpenWrt UCI script');
  lines.push('# يعمل دون إنترنت. نفّذه عبر SSH: ssh root@<ip> ثم الصق السكربت.');

  // ---------- WAN (وضع الراوتر الرئيسي) ----------
  if (mode === 'router') {
    lines.push('');
    lines.push('# --- WAN connection ---');
    if (wan.proto === 'pppoe') {
      lines.push(uciSet('network.wan.proto', 'pppoe'));
      lines.push(`uci -q delete network.wan.ipaddr || true`);
      lines.push(`uci -q delete network.wan.netmask || true`);
      lines.push(`uci -q delete network.wan.gateway || true`);
      lines.push(uciSet('network.wan.username', wan.username || ''));
      lines.push(uciSet('network.wan.password', wan.password || ''));
    } else if (wan.proto === 'static') {
      lines.push(uciSet('network.wan.proto', 'static'));
      lines.push(uciSet('network.wan.ipaddr', wan.ip || ''));
      lines.push(uciSet('network.wan.netmask', wan.netmask || '255.255.255.0'));
      lines.push(uciSet('network.wan.gateway', wan.gateway || ''));
      lines.push(`uci -q delete network.wan.username || true`);
      lines.push(`uci -q delete network.wan.password || true`);
      if (wan.dns) {
        lines.push(`uci -q delete network.wan.dns || true`);
        for (const d of String(wan.dns).split(/[\s,]+/).filter(Boolean)) {
          lines.push(`uci add_list network.wan.dns=${shQuote(d)}`);
        }
      }
    } else {
      lines.push(uciSet('network.wan.proto', 'dhcp'));
      lines.push(`uci -q delete network.wan.username || true`);
      lines.push(`uci -q delete network.wan.password || true`);
    }
    lines.push('uci commit network');
  }

  // ---------- AP: إيقاف سيرفر DHCP للشبكة المحلية ----------
  if (mode === 'ap') {
    lines.push('');
    lines.push('# --- Access Point: disable DHCP server on LAN ---');
    lines.push(`uci set dhcp.lan.ignore='1'`);
    lines.push('uci commit dhcp');
  }

  // ---------- Repeater: الاتصال بشبكة المصدر ----------
  if (mode === 'repeater') {
    lines.push('');
    lines.push('# --- Upstream Wi-Fi (client / STA) on interface 0 ---');
    lines.push(uciSet('wireless.@wifi-iface[0].mode', 'sta'));
    lines.push(uciSet('wireless.@wifi-iface[0].ssid', up.ssid || ''));
    lines.push(uciSet('wireless.@wifi-iface[0].network', 'wwan'));
    lines.push(uciSet('wireless.@wifi-iface[0].disabled', '0'));
    lines.push(`uci -q delete wireless.@wifi-iface[0].key || true`);
    if (up.open) {
      lines.push(uciSet('wireless.@wifi-iface[0].encryption', 'none'));
    } else {
      lines.push(uciSet('wireless.@wifi-iface[0].encryption', 'psk2'));
      lines.push(uciSet('wireless.@wifi-iface[0].key', up.key || ''));
    }
    lines.push(`uci set network.wwan='interface'`);
    lines.push(uciSet('network.wwan.proto', 'dhcp'));
    lines.push(`uci -q del_list firewall.@zone[1].network='wwan' || true`);
    lines.push(`uci add_list firewall.@zone[1].network='wwan'`);
    lines.push('uci commit network');
    lines.push('uci commit firewall');

    lines.push('');
    lines.push('# --- Local Wi-Fi (AP) on interface 1 ---');
    applyApIface(lines, 1, wifi);
    lines.push('uci commit wireless');
  }

  // ---------- Wi-Fi للراوتر الرئيسي و AP ----------
  if (mode === 'router' || mode === 'ap') {
    lines.push('');
    lines.push('# --- Wi-Fi ---');
    const idxs = band === '5' ? [1] : band === '2.4' ? [0] : [0, 1];
    for (const idx of idxs) {
      applyApIface(lines, idx, wifi);
      setWifiRadio(lines, idx, wifi);
    }
    lines.push('uci commit wireless');
  }

  // ---------- إعادة تحميل الخدمات بعد الإرجاع ----------
  lines.push('');
  lines.push('# --- Reload services in background ---');
  lines.push('(sleep 2; wifi reload; /etc/init.d/network reload; /etc/init.d/firewall reload) >/dev/null 2>&1 &');
  return lines.join('\n') + '\n';
}

function describeWanted(cfg) {
  const mode = normalizeMode(cfg.mode);
  const wifi = cfg.wifi || {};
  const wan = cfg.wan || {};
  const up = cfg.upstream || {};
  const modeLabel = mode === 'router' ? 'راوتر رئيسي (Router)' : mode === 'ap' ? 'نقطة وصول (Access Point)' : 'مكرر لاسلكي (Repeater / CPE)';
  const out = [];
  out.push(`الوضع: ${modeLabel}.`);
  if (mode === 'router') {
    if (wan.proto === 'pppoe') out.push(`الاتصال: PPPoE باسم المستخدم «${wan.username || '—'}».`);
    else if (wan.proto === 'static') out.push(`الاتصال: IP ثابت ${wan.ip || '—'} والبوابة ${wan.gateway || '—'}.`);
    else out.push('الاتصال: DHCP تلقائي.');
  }
  if (mode === 'repeater') {
    out.push(`شبكة المصدر: «${up.ssid || '—'}»${up.hidden ? ' (شبكة مخفية)' : ''} — ${up.open ? 'مفتوحة بدون كلمة مرور' : 'محمية بكلمة مرور'}.`);
  }
  const sec = wifi.security === 'مفتوحة' ? 'بدون كلمة مرور' : wifi.security || 'WPA2';
  out.push(`شبكتك: «${wifi.ssid || '—'}» — أمان ${sec}${wifi.hidden ? ' — مخفية' : ''}.`);
  out.push(`النطاق: ${wifi.band === '5' ? '5 GHz' : wifi.band === '2.4' ? '2.4 GHz' : 'تلقائي'} — القناة: ${wifi.channel && wifi.channel !== 'auto' ? wifi.channel : 'تلقائية'} — العرض: ${wifi.width || '20'} MHz.`);
  return out;
}

function stepsFor(cfg, vendorKey, ip) {
  const mode = normalizeMode(cfg.mode);
  const wifi = cfg.wifi || {};
  const wan = cfg.wan || {};
  const up = cfg.upstream || {};
  const gw = ip || (cfg.gateway && cfg.gateway.ip) || '192.168.1.1';
  const steps = [];
  steps.push(`افتح لوحة المودم من المتصفح: http://${gw} ثم سجّل الدخول. بيانات الدخول الافتراضية على ملصق الجهاز.`);
  steps.push(...describeWanted(cfg));

  const apWifi = `في قسم الواي فاي أدخل اسم الشبكة «${wifi.ssid || '—'}»، والأمان ${wifi.security === 'مفتوحة' ? 'بدون كلمة مرور' : wifi.security || 'WPA2'}${wifi.security !== 'مفتوحة' && wifi.key ? ` وكلمة المرور التي اخترتها` : ''}، والقناة ${wifi.channel && wifi.channel !== 'auto' ? wifi.channel : 'تلقائية'}${wifi.hidden ? '، وفعّل إخفاء الشبكة إن توفر' : ''}.`;

  if (vendorKey === 'openwrt') {
    steps.push('في OpenWrt يمكنك استخدام زر «تطبيق تلقائي عبر OpenWrt» في الأعلى.');
    steps.push(`أو نفّذ السكربت يدوياً: ssh root@${gw} ثم الصق محتوى سكربت OpenWrt.`);
    steps.push('انتظر 10–20 ثانية لإعادة تحميل الشبكة، ثم أعد الاتصال بالشبكة الجديدة.');
  } else if (vendorKey === 'tplink') {
    if (mode === 'router') {
      steps.push('اذهب إلى Quick Setup واختر Operation Mode: Router (أو Wireless Router).');
      steps.push(
        wan.proto === 'pppoe'
          ? 'اختر نوع الاتصال PPPoE وأدخل اسم المستخدم وكلمة المرور من مزود الخدمة.'
          : wan.proto === 'static'
          ? 'اختر نوع الاتصال Static IP وأدخل عنوان IP والبوابة وDNS.'
          : 'اختر نوع الاتصال Dynamic IP (DHCP).'
      );
      steps.push('أكمل Wireless Settings: اسم الشبكة وكلمة المرور، ثم اضغط Finish.');
    } else if (mode === 'ap') {
      steps.push('اذهب إلى Quick Setup واختر Operation Mode: Access Point (نقطة وصول).');
      steps.push('اربط كابل شبكة من منفذ LAN في الراوتر الرئيسي إلى منفذ LAN في هذا الجهاز (وليس WAN).');
      steps.push(apWifi);
      steps.push('أوقف DHCP من Advanced → Network → DHCP Server → Disable إن كنت تستخدم نفس شبكة الراوتر الرئيسي.');
    } else {
      steps.push('اذهب إلى Quick Setup واختر Operation Mode: Range Extender (مكرر المدى).');
      steps.push('اضغط Scan واختر شبكة المصدر. إن كانت الشبكة مخفية اختر «Enter manually» واكتب اسمها.');
      steps.push(up.open ? 'شبكة المصدر مفتوحة: اختر عدم استخدام كلمة مرور.' : 'أدخل كلمة مرور شبكة المصدر.');
      steps.push(apWifi);
    }
    steps.push('من Advanced → Network → Wireless يمكنك ضبط القناة وعرض القناة يدوياً إن لم تظهر في المعالج.');
    steps.push('احفظ الإعدادات ثم أعد تشغيل الجهاز من System → Reboot.');
  } else if (vendorKey === 'dlink') {
    if (mode === 'router') {
      steps.push('اذهب إلى Setup → Internet Setup واختر Internet Connection Type: ' + (wan.proto === 'pppoe' ? 'PPPoE' : wan.proto === 'static' ? 'Static IP' : 'Dynamic IP (DHCP)') + '.');
      if (wan.proto === 'pppoe') steps.push('أدخل اسم المستخدم وكلمة المرور ثم اضغط Save Settings.');
      if (wan.proto === 'static') steps.push('أدخل عنوان IP والبوابة وDNS ثم اضغط Save Settings.');
    } else if (mode === 'ap') {
      steps.push('اذهب إلى Setup → Operation Mode واختر Access Point، ثم احفظ.');
      steps.push('اربط كابل LAN من الراوتر الرئيسي إلى منفذ LAN في هذا الجهاز.');
      steps.push('أوقف DHCP: Setup → Network Settings → DHCP Server → Disable.');
    } else {
      steps.push('اذهب إلى Setup → Operation Mode واختر Repeater، ثم احفظ.');
      steps.push('من Setup → Wireless Repeater اختر شبكة المصدر، أو اكتب اسمها يدوياً إن كانت مخفية.');
      steps.push(up.open ? 'شبكة المصدر مفتوحة: اختر Open/None.' : 'أدخل كلمة مرور شبكة المصدر.');
    }
    steps.push(apWifi);
    steps.push('اضغط Save Settings ثم أعد تشغيل الجهاز من Tools → System.');
  } else if (vendorKey === 'kt708') {
    steps.push('عنوان الدخول الشائع لـ KT708: 192.168.1.254 أو 192.168.1.1 أو 192.168.3.1 حسب النسخة.');
    steps.push('إن كان عليه OpenWrt: استخدم زر «تطبيق تلقائي عبر OpenWrt» أو السكربت.');
    steps.push('إن كان بالسوفت الأصلي: اذهب إلى Network / WAN واختر نوع الاتصال.');
    steps.push(mode === 'repeater' ? 'اذهب إلى Wireless واختر وضع Repeater / Client، ثم Scan واختر شبكة المصدر أو أدخل اسمها يدوياً إن كانت مخفية.' : 'اذهب إلى Wireless واضبط وضع AP أو الراوتر الرئيسي.');
    steps.push(apWifi);
    steps.push('احفظ الإعدادات ثم أعد تشغيل الجهاز.');
  } else {
    steps.push('ابحث في لوحة المودم عن قسم Internet / WAN واضبط نوع الاتصال المطلوب.');
    if (mode === 'repeater') steps.push('ابحث عن Wireless Mode أو Operation Mode واختر Repeater / Range Extender / WISP، ثم اختر شبكة المصدر أو اكتب اسمها إن كانت مخفية.');
    if (mode === 'ap') steps.push('ابحث عن Operation Mode واختر Access Point، وأوقف DHCP.');
    steps.push(apWifi);
    steps.push('احفظ الإعدادات ثم أعد تشغيل الجهاز.');
  }
  steps.push('قبل التغيير: احفظ نسخة من الإعدادات الحالية من قسم Backup/Administration، وإن انقطعت الشبكة أعد ضبط الجهاز بالضغط على زر Reset.');
  return steps;
}

export function buildPlan(cfg, vendorKey, ip) {
  return {
    vendorKey: vendorKey || 'generic',
    script: buildOpenwrtScript(cfg),
    steps: stepsFor(cfg, vendorKey || 'generic', ip),
  };
}

export function validateConfig(cfg) {
  const errors = [];
  const mode = normalizeMode(cfg.mode);
  const wifi = cfg.wifi || {};
  const wan = cfg.wan || {};
  const up = cfg.upstream || {};

  if (!wifi.ssid) errors.push('اكتب اسم الشبكة الجديدة (SSID).');
  if (wifi.security !== 'مفتوحة' && (!wifi.key || wifi.key.length < 8)) {
    errors.push('كلمة مرور الواي فاي يجب أن تكون 8 أحرف على الأقل.');
  }
  if (mode === 'router') {
    if (wan.proto === 'pppoe') {
      if (!wan.username) errors.push('أدخل اسم مستخدم PPPoE.');
      if (!wan.password) errors.push('أدخل كلمة مرور PPPoE.');
    }
    if (wan.proto === 'static') {
      if (!wan.ip) errors.push('أدخل عنوان IP الثابت للـ WAN.');
      if (!wan.gateway) errors.push('أدخل بوابة WAN.');
    }
  }
  if (mode === 'repeater') {
    if (!up.ssid) errors.push('أدخل اسم شبكة المصدر (SSID).');
    if (!up.open && (!up.key || up.key.length < 8)) errors.push('كلمة مرور شبكة المصدر يجب أن تكون 8 أحرف على الأقل.');
  }
  return errors;
}
