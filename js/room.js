export const ROOM_FINDINGS = [
  { id: 'lens', label: 'عدسة أو نقطة سوداء صغيرة مشبوهة في جهاز أو مرآة أو فتحة', weight: 3 },
  { id: 'ir', label: 'نقطة بنفسجية أو بيضاء ظهرت في كاميرا الهاتف (أشعة تحت الحمراء)', weight: 3 },
  { id: 'reflect', label: 'انعكاس غريب أو عدسة صغيرة في المرآة', weight: 3 },
  { id: 'rf', label: 'إشارة RF أو طنين قرب جدار أو جهاز', weight: 2 },
  { id: 'device', label: 'جهاز أو علبة معدّلة أو أسلاك غريبة', weight: 2 },
  { id: 'smoke', label: 'دخان أو إنذار أو شاحن أو ساعة بها فتحة أو بطارية غريبة', weight: 2 },
];

export const MODEM_CHECKS = [
  { id: 'adminPass', label: 'تغيير كلمة مرور لوحة الراوتر الافتراضية' },
  { id: 'wpa', label: 'تشغيل WPA2 أو WPA3 بدلاً من WEP أو الشبكة المفتوحة' },
  { id: 'wps', label: 'إيقاف WPS' },
  { id: 'remote', label: 'تعطيل الإدارة عن بُعد' },
  { id: 'firmware', label: 'تحديث نظام الراوتر (Firmware)' },
  { id: 'guest', label: 'تفعيل شبكة ضيوف لأجهزة المنزل الذكية' },
  { id: 'dns', label: 'استخدام DNS موثوق أو DNS مشفّر' },
];

export function computeRoomRisk(findings = {}, unknownCount = 0) {
  let score = 0;
  for (const f of ROOM_FINDINGS) if (findings[f.id]) score += f.weight;
  score += Math.min(unknownCount, 3) * 2;
  const pct = Math.min(100, Math.round((score / 21) * 100));
  let level = 'منخفض';
  let tone = 'good';
  if (pct >= 55) {
    level = 'مرتفع';
    tone = 'bad';
  } else if (pct >= 25) {
    level = 'متوسط';
    tone = 'warn';
  }
  if (score === 0) level = 'آمن مبدئياً';
  const scanned = score > 0 || Object.values(findings).some(Boolean);
  return { score, pct, level, tone, scanned };
}

// ---------------- الكاميرا ----------------
let stream = null;

export function cameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export async function startCamera(video) {
  if (!cameraSupported()) throw new Error('الكاميرا غير مدعومة في هذا المتصفح أو الاتصال غير آمن.');
  stopCamera();
  stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
}

export function stopCamera() {
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
}

export function sampleVideo(video) {
  if (!video || !video.videoWidth) return null;
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 72;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, 96, 72);
  const d = ctx.getImageData(0, 0, 96, 72).data;
  let sum = 0, max = 0, bright = 0;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    sum += l;
    if (l > max) max = l;
    if (l > 240) bright++;
  }
  const n = d.length / 4;
  return { mean: sum / n, max, brightRatio: bright / n };
}

export function captureSnapshot(video, filterCss = 'none') {
  if (!video || !video.videoWidth) return null;
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  const ctx = c.getContext('2d');
  ctx.filter = filterCss;
  ctx.drawImage(video, 0, 0);
  return c.toDataURL('image/png');
}
