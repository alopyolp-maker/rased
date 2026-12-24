import { analyzeWifi, isWeakSecurity } from './wifi.js';
import { computeRoomRisk, MODEM_CHECKS } from './room.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function tone(score) {
  if (score == null) return '';
  if (score >= 75) return 'good';
  if (score >= 50) return 'warn';
  return 'bad';
}

function rating(score) {
  if (score == null) return 'لا توجد بيانات';
  if (score >= 85) return 'ممتاز';
  if (score >= 70) return 'جيد';
  if (score >= 50) return 'متوسط';
  if (score >= 30) return 'ضعيف';
  return 'سيئ';
}

/**
 * تشخيص ذكي فوري: يحوّل القياسات إلى درجات لكل استخدام (تصفح، بث، مكالمات، ألعاب، أمان)
 * وإلى قائمة مشاكل مرتبة مع حل عملي لكل مشكلة.
 */
export function diagnose(state = {}) {
  const net = state.network || {};
  const lat = net.latency && net.latency.overall;
  const hasLat = !!(lat && lat.avg != null);
  const avg = hasLat ? lat.avg : null;
  const jitter = hasLat ? Number(lat.jitter || 0) : null;
  const loss = hasLat ? Number(lat.lossPct || 0) : 0;
  const sp = net.speed;
  const down = sp && sp.down != null ? Number(sp.down) : null;
  const up = sp && sp.up != null ? Number(sp.up) : null;

  const wifi = (state.wifi && state.wifi.networks) || [];
  const wifiRes = analyzeWifi(wifi);
  const weakNets = wifi.filter((n) => isWeakSecurity(n.security));
  const unknown = (state.room && state.room.unknownDevices) || [];
  const roomRisk = computeRoomRisk((state.room && state.room.findings) || {}, unknown.length);
  const modemDone = MODEM_CHECKS.filter((c) => state.modem && state.modem.checks && state.modem.checks[c.id]).length;

  const scores = [];

  // --- التصفح: يتأثر بالاستجابة وفقدان الحزم وسرعة التنزيل ---
  let browsing = null;
  if (hasLat) {
    browsing = 100;
    browsing -= Math.max(0, avg - 40) * 0.45;
    browsing -= loss * 3;
    if (jitter > 25) browsing -= (jitter - 25) * 0.5;
  }
  if (down != null) {
    const speedScore = clamp((down / 25) * 100, 10, 100);
    browsing = browsing == null ? speedScore : browsing * 0.65 + speedScore * 0.35;
  }
  if (browsing != null) browsing = Math.round(clamp(browsing, 0, 100));

  // --- بث الفيديو: سرعة التنزيل والتذبذب ---
  let streaming = null;
  if (down != null) {
    streaming = clamp((down / 40) * 100, 0, 100);
    if (jitter > 20) streaming -= (jitter - 20) * 0.8;
    if (loss > 0) streaming -= loss * 2.5;
    streaming = Math.round(clamp(streaming, 0, 100));
  }

  // --- المكالمات: الاستجابة والتذبذب وفقدان الحزم ---
  let calls = null;
  if (hasLat) {
    calls = 100 - Math.max(0, avg - 35) * 0.6 - Math.max(0, jitter - 10) * 1.3 - loss * 4;
    calls = Math.round(clamp(calls, 0, 100));
  }

  // --- الألعاب: استجابة منخفضة وتذبذب منخفض ---
  let gaming = null;
  if (hasLat) {
    gaming = 100 - Math.max(0, avg - 20) * 0.85 - Math.max(0, jitter - 5) * 1.6 - loss * 5;
    if (loss > 1) gaming = Math.min(gaming, 55);
    gaming = Math.round(clamp(gaming, 0, 100));
  }

  // --- الأمان: الشبكات الضعيفة + الغرفة + تحصين المودم ---
  let security = 100;
  security -= Math.min(weakNets.length, 3) * 18;
  security -= Math.round(roomRisk.pct * 0.45);
  security -= Math.round(((MODEM_CHECKS.length - modemDone) / MODEM_CHECKS.length) * 30);
  security = Math.round(clamp(security, 0, 100));

  scores.push(
    { key: 'browsing', label: 'التصفح', value: browsing, text: rating(browsing) },
    { key: 'streaming', label: 'بث الفيديو', value: streaming, text: rating(streaming) },
    { key: 'calls', label: 'المكالمات', value: calls, text: rating(calls) },
    { key: 'gaming', label: 'الألعاب', value: gaming, text: rating(gaming) },
    { key: 'security', label: 'الأمان', value: security, text: rating(security) }
  );

  // --- المشاكل مرتبة حسب الخطورة ---
  const issues = [];
  const add = (severity, title, fix) => issues.push({ severity, title, fix });

  if (hasLat) {
    if (avg > 100) add('bad', `الاستجابة مرتفعة (${avg.toFixed(0)} ms)`, 'قرّب الجهاز من الراوتر أو استخدم كابل شبكة، وتأكد أن أحداً لا يحمّل الشبكة أثناء الاستخدام.');
    else if (avg > 50) add('warn', `الاستجابة متوسطة (${avg.toFixed(0)} ms)`, 'للألعاب والمكالمات فضّل 5 GHz وقلّل الأجهزة المتصلة.');
    if (jitter > 35) add('bad', `تذبذب عالٍ (±${jitter.toFixed(0)} ms)`, 'التذبذب يعني ازدحام القناة أو تشويشاً. غيّر قناة الواي فاي ثم أعد القياس.');
    else if (jitter > 20) add('warn', `تذبذب متوسط (±${jitter.toFixed(0)} ms)`, 'جرّب قناة أقل ازدحاماً في قسم تحليل الترددات.');
    if (loss > 0) add(loss >= 3 ? 'bad' : 'warn', `فقدان حزم ${loss}%`, 'أعد تشغيل الراوتر وافحص الكابل أو مسافة الواي فاي.');
    if (avg >= 30 && avg <= 60 && jitter <= 20 && loss === 0) add('good', 'الاستجابة مستقرة ومناسبة للاستخدام اليومي', '');
  }
  if (down != null) {
    if (down < 10) add('bad', `سرعة التنزيل منخفضة (${down.toFixed(1)} Mbps)`, 'أعد تشغيل الراوتر واختبر قرب الجهاز من الراوتر، ثم راجع باقتك مع المزود.');
    else if (down < 25) add('warn', `سرعة التنزيل متوسطة (${down.toFixed(1)} Mbps)`, 'قد يكفي للتصفح، لكن البث بجودة عالية قد يتقطع.');
    if (up != null && up < 2) add('warn', `سرعة الرفع منخفضة (${up.toFixed(1)} Mbps)`, 'الرفع المنخفض يسبب تقطيع المكالمات والبث المباشر.');
    if (sp && sp.bufferbloat && sp.bufferbloat.grade && ['D', 'F'].includes(sp.bufferbloat.grade)) {
      add('warn', `تأخير تحت التحميل (Bufferbloat ${sp.bufferbloat.grade})`, 'الاستجابة ترتفع كثيراً عند استخدام كامل السرعة. فعّل QoS/SQM في الراوتر إن توفر.');
    }
  }
  if (weakNets.length) add('bad', `شبكات بحماية ضعيفة قريبة: ${[...new Set(weakNets.map((n) => n.ssid))].join('، ')}`, 'إن كانت إحداها شبكتك فاستخدم WPA2 أو WPA3 فوراً وأوقف WEP.');
  if (wifiRes.nets24.length >= 4 || wifiRes.crowded24 >= 3) {
    add('warn', `نطاق 2.4 GHz مزدحم (${wifiRes.nets24.length} شبكات)`, `اضبط قناة 2.4 GHz على ${wifiRes.best24.ch} بعرض 20 MHz، وانقل الأجهزة القريبة إلى 5 GHz.`);
  }
  if (roomRisk.pct >= 55) add('bad', `فحص الغرفة: مستوى خطر مرتفع (${roomRisk.pct}%)`, 'أعد فحص النقاط المشبوهة يدوياً. عند التأكد من كاميرا أو مسجل مفصول الجهاز واطلب مساعدة مختصة.');
  else if (roomRisk.pct >= 25) add('warn', `فحص الغرفة: مستوى خطر متوسط (${roomRisk.pct}%)`, 'راجع ملاحظات فحص الغرفة وأكمل مسح كشف IR.');
  if (unknown.length) add('bad', `أجهزة غير معروفة على الراوتر: ${unknown.join('، ')}`, 'غيّر كلمة مرور الواي فاي وكلمة مرور الراوتر فوراً، ثم راقب قائمة الأجهزة.');
  if (modemDone < MODEM_CHECKS.length) {
    add(modemDone < 3 ? 'warn' : 'warn', `تحصين المودم: ${modemDone} من ${MODEM_CHECKS.length} خطوات`, 'أكمل قائمة التحصين: كلمة مرور قوية، WPA3/WPA2، إيقاف WPS، تحديث النظام، وتعطيل الإدارة عن بُعد.');
  }
  const sevRank = { bad: 0, warn: 1, good: 2 };
  issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  // الصحة العامة تحتاج قياسات فعلية (استجابة أو سرعة)؛ درجة الأمان وحدها لا تكفي.
  const usage = scores.filter((s) => s.value != null && s.key !== 'security');
  const health = usage.length ? Math.round(usage.reduce((a, s) => a + s.value, 0) / usage.length) : null;

  return {
    scores: scores.map((s) => ({ ...s, tone: tone(s.value) })),
    issues,
    health,
    healthText: rating(health),
    hasLatency: hasLat,
    hasSpeed: down != null,
  };
}
