import { analyzeWifi } from './wifi.js';
import { diagnose } from './diagnose.js';

const has = (q, words) => words.some((w) => q.includes(w));

/**
 * مساعد راصد المحلي: يجيب عن أسئلة الشبكة دون إنترنت أو مفتاح API.
 * يحلل بيانات الفحص الفعلية ويعطي إجابة مختصرة عملية.
 */
export function answerLocal(state, question) {
  const q = String(question || '').trim().toLowerCase();
  const diag = diagnose(state);
  const net = state.network || {};
  const lat = net.latency && net.latency.overall;
  const sp = net.speed;
  const wifi = (state.wifi && state.wifi.networks) || [];
  const wifiRes = analyzeWifi(wifi);
  const issues = diag.issues.filter((i) => i.severity !== 'good');

  const noData = [];
  if (!lat || lat.avg == null) noData.push('اختبار الاستجابة (Ping)');
  if (!sp || sp.down == null) noData.push('اختبار السرعة');
  if (!wifi.length) noData.push('تحليل الترددات (أضف الشبكات أو افحصها من تطبيق أندرويد)');
  const missingNote = noData.length ? `\n\nملاحظة: لنتيجة أدق شغّل: ${noData.join('، ')}.` : '';

  if (has(q, ['بطيء', 'بطء', 'بطئ', 'بطيئ', 'slow', 'يسحب', 'تقطيع', 'تقطّع'])) {
    const lines = ['أسباب البطء المحتملة من بياناتك:'];
    if (lat && lat.avg != null) lines.push(`• الاستجابة ${lat.avg.toFixed(0)} ms والتذبذب ±${(lat.jitter || 0).toFixed(0)} ms${lat.avg > 50 ? ' — مرتفعة وتسبب بطئاً.' : ' — مقبولة.'}`);
    if (sp && sp.down != null) lines.push(`• سرعة التنزيل ${sp.down.toFixed(1)} Mbps${sp.down < 25 ? ' — منخفضة.' : ' — جيدة.'}`);
    if (sp && sp.bufferbloat && ['D', 'F'].includes(sp.bufferbloat.grade)) lines.push('• تأخير عالٍ تحت التحميل (Bufferbloat): الشبكة تتأخر عند استخدام كامل السرعة.');
    if (wifiRes.nets24.length >= 4) lines.push(`• ازدحام 2.4 GHz (${wifiRes.nets24.length} شبكات). الأفضل نقله إلى قناة ${wifiRes.best24.ch} بعرض 20 MHz.`);
    if (sp && sp.up != null && sp.up < 2) lines.push('• سرعة الرفع منخفضة وتؤثر على المكالمات والبث المباشر.');
    lines.push('الحلول بالترتيب: (1) قرّب الجهاز من الراوتر أو استخدم 5 GHz. (2) غيّر قناة الواي فاي للأقل ازدحاماً. (3) أعد تشغيل الراوتر. (4) افحص الأجهزة غير المعروفة.');
    return lines.join('\n') + missingNote;
  }

  if (has(q, ['أمان', 'امان', 'آمن', 'امن', 'اختراق', 'مخترق', 'هاكر', 'hacked', 'أحمي', 'احمي', 'حماية', 'secure', 'security'])) {
    const lines = [`درجة الأمان الحالية: ${(diag.scores.find((s) => s.key === 'security') || {}).value ?? '—'}/100.`];
    if (issues.some((i) => i.title.includes('ضعيفة'))) lines.push('• توجد شبكات بحماية ضعيفة أو مفتوحة قريبة. إن كانت شبكتك فاستخدم WPA2/WPA3 فوراً.');
    if ((state.room && state.room.unknownDevices || []).length) lines.push('• توجد أجهزة غير معروفة على الراوتر — غيّر كلمات المرور وراقب القائمة.');
    lines.push('قائمة التحصين: كلمة مرور قوية للراوتر، WPA3/WPA2، إيقاف WPS، تعطيل الإدارة عن بُعد، تحديث Firmware، شبكة ضيوف للأجهزة الذكية، وDNS مشفّر.');
    return lines.join('\n') + missingNote;
  }

  if (has(q, ['قناة', 'قناه', 'تردد', 'واي فاي', 'وايفاي', 'wifi', 'wi-fi', 'channel', '2.4', '5g', '5 ghz', '6e'])) {
    if (!wifi.length) return 'لم تُضف شبكات واي فاي بعد. افتح تبويب «تحليل الترددات» وأضف الشبكات المحيطة، أو استخدم «فحص شبكات الواي فاي الآن» في تطبيق أندرويد ثم اضغط «حلّل القنوات».\n\nبعدها سأحسب لك أفضل قناة لكل نطاق مع رسم الطيف.' + missingNote;
    const lines = [
      `أفضل قناة 2.4 GHz: ${wifiRes.best24.ch} (ازدحام ${wifiRes.best24.pct}%).`,
      `أفضل قناة 5 GHz: ${wifiRes.best5.ch} (ازدحام ${wifiRes.best5.pct}%).`,
    ];
    if (wifiRes.nets6.length) lines.push(`أفضل قناة 6 GHz: ${wifiRes.best6.ch} (ازدحام ${wifiRes.best6.pct}%).`);
    lines.push(wifiRes.nets24.length >= 4 ? 'نطاق 2.4 GHz مزدحم: استخدم 5 GHz للأجهزة القريبة و20 MHz في 2.4.' : 'الازدحام في 2.4 GHz مقبول. استخدم 20 MHz إذا كانت هناك شبكات متداخلة.');
    return lines.join('\n') + missingNote;
  }

  if (has(q, ['كاميرا', 'كاميره', 'تجسس', 'مراقبة', 'مخفي', 'غرفة', 'camera', 'spy'])) {
    const risk = diag.issues.find((i) => i.title.includes('الغرفة'));
    return (
      'فحص الغرفة في راصد يجمع: مسح بصري بكاميرا هاتفك مع وضع «كشف IR»، قائمة نقاط مشبوهة، وأجهزة غير معروفة على الراوتر.\n' +
      (risk ? `النتيجة الحالية: ${risk.title}.\n` : 'لم تُسجّل ملاحظات مقلقة بعد.\n') +
      'خطوات عملية: أطفئ الأنوار، شغّل كشف IR، مرّر الكاميرا ببطء على المرايا وأجهزة الدخان والشواحن، وافحص لوحة الراوتر. أي جهاز لا تعرفه أضفه إلى قائمة التحقق.\n' +
      'تنبيه: لا يوجد تطبيق يستطيع الجزم بوجود كاميرا مخفية برمجياً؛ النتيجة مساعدة للفحص اليدوي.'
    );
  }

  if (has(q, ['أجهزة', 'اجهزه', 'متصلة', 'متصلين', 'من على', 'devices', 'مجهول'])) {
    const devs = (state.devices && state.devices.list) || [];
    if (!devs.length) return 'لم تُفحص أجهزة الشبكة بعد. افتح تبويب «الأجهزة» والصق قائمة الأجهزة من لوحة الراوتر (ARP/Devices) ثم اضغط «حلّل الأجهزة»، وسأحدد نوع كل جهاز وأبرز المجهول.' + missingNote;
    const unknown = devs.filter((d) => d.unknown);
    const counts = {};
    for (const d of devs) counts[d.typeLabel || 'جهاز'] = (counts[d.typeLabel || 'جهاز'] || 0) + 1;
    return (
      `عدد الأجهزة: ${devs.length}. التوزيع: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('، ')}.\n` +
      (unknown.length ? `أجهزة مجهولة تحتاج انتباه: ${unknown.map((d) => d.hostname || d.ip || d.mac).join('، ')}. غيّر كلمة مرور الواي فاي والراوتر ثم راقبها.` : 'لا توجد أجهزة مجهولة في القائمة الحالية.')
    );
  }

  if (has(q, ['مودم', 'راوتر', 'router', 'pppoe', 'openwrt', 'kt708', 'باسورد', 'كلمة مرور'])) {
    const done = Object.values((state.modem && state.modem.checks) || {}).filter(Boolean).length;
    return (
      'تبويب «المودم والإعداد» فيه: معالج إعداد (راوتر رئيسي / AP / مكرر لاسلكي مع شبكة مفتوحة أو مخفية)، توليد سكربت OpenWrt، وقائمة تحصين.\n' +
      `أنجزت ${done} من 7 خطوات تحصين. أهمها: تغيير كلمة مرور اللوحة، WPA2/WPA3، إيقاف WPS، وتعطيل الإدارة عن بُعد.\n` +
      'لاستخدام كلمات مرور الراوتر الافتراضية ابحث عن الملصق أسفل الجهاز. غيّرها فوراً إن لم تكن غيّرتها.'
    );
  }

  if (has(q, ['سرعة', 'speed', 'تنزيل', 'رفع', 'نت', 'إنترنت', 'انترنت'])) {
    if (!sp || sp.down == null) return 'لم يُقس اختبار السرعة بعد. افتح تبويب «تحليل الشبكة» واضغط «تشغيل الاختبار» لقياس التنزيل والرفع والتأخير تحت التحميل (Bufferbloat).' + missingNote;
    return (
      `سرعة التنزيل: ${sp.down.toFixed(1)} Mbps، الرفع: ${sp.up != null ? sp.up.toFixed(1) + ' Mbps' : 'غير مقاس'}.\n` +
      (sp.idleMs != null ? `الاستجابة قبل التحميل ${sp.idleMs.toFixed(0)} ms` + (sp.loadedMs != null ? ` وتحت التحميل ${sp.loadedMs.toFixed(0)} ms (Bufferbloat ${sp.bufferbloat ? sp.bufferbloat.grade + ' — ' + sp.bufferbloat.label : '—'}).` : '.') + '\n' : '') +
      (sp.down < 10 ? 'السرعة منخفضة: أعد تشغيل الراوتر واختبر قرب الجهاز وراجع الباقة.' : 'السرعة كافية للاستخدام اليومي.')
    );
  }

  // سؤال عام: ملخص الحالة
  const top = issues.slice(0, 4).map((i) => `• ${i.title}${i.fix ? ' — ' + i.fix : ''}`);
  return (
    `ملخص شبكتك: ${diag.health == null ? 'لا توجد قياسات كافية بعد' : `الصحة ${diag.health}/100 (${diag.healthText})`}.\n` +
    (top.length ? `أهم النقاط:\n${top.join('\n')}` : 'لا توجد مشاكل مسجلة حتى الآن.') +
    '\n\nيمكنك سؤالي عن: البطء، الأمان، القنوات، الأجهزة المتصلة، فحص الكاميرات، أو إعداد المودم.' +
    missingNote
  );
}
