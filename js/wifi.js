export const CHANNELS_24 = Array.from({ length: 11 }, (_, i) => i + 1);

export const CHANNELS_5 = [
  36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165,
];

// قنوات 6 GHz (تبدأ من 1 وتتكرر كل 4 قنوات بخطوة 20 MHz حتى 233)
export const CHANNELS_6 = Array.from({ length: 59 }, (_, i) => i * 4 + 1);

// ترتيب التفضيل عند تساوي الازدحام: قنوات 5 GHz الشائعة غير DFS أولاً
const PREF_5 = [36, 40, 44, 48, 149, 153, 157, 161, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 165];
const PREF_24 = [1, 6, 11, 3, 8, 13, 2, 4, 5, 7, 9, 10];
// قنوات 6 GHz التفضيلية (Preferred Scanning Channels)
const PREF_6 = [5, 21, 37, 53, 69, 85, 101, 117, 133, 149, 165, 181, 197, 213, 229];

export const BAND_LABELS = { '2.4': '2.4 GHz', '5': '5 GHz', '6': '6 GHz' };

export const DEMO_NETWORKS = [
  { ssid: 'Home-2.4', band: '2.4', channel: 1, width: 20, signal: -48, security: 'WPA2' },
  { ssid: 'Neighbor-A', band: '2.4', channel: 1, width: 20, signal: -62, security: 'WPA2' },
  { ssid: 'Neighbor-B', band: '2.4', channel: 6, width: 20, signal: -55, security: 'WPA2' },
  { ssid: 'OldRouter', band: '2.4', channel: 6, width: 40, signal: -74, security: 'WEP' },
  { ssid: 'Neighbor-C', band: '2.4', channel: 11, width: 20, signal: -68, security: 'WPA2' },
  { ssid: 'Home-5G', band: '5', channel: 36, width: 80, signal: -52, security: 'WPA3' },
  { ssid: 'Neighbor-5G', band: '5', channel: 40, width: 80, signal: -70, security: 'WPA2' },
  { ssid: 'Neighbor-5G-2', band: '5', channel: 149, width: 80, signal: -66, security: 'WPA2' },
  { ssid: 'Home-6E', band: '6', channel: 37, width: 80, signal: -58, security: 'WPA3' },
];

export const WEAK_SECURITY = ['WEP', 'WPA', 'بدون حماية', 'مفتوحة'];

export function isWeakSecurity(security) {
  return WEAK_SECURITY.includes(security);
}

// جودة الإشارة من شدة الاستقبال (dBm)
export function signalQuality(dBm) {
  const v = Number(dBm);
  if (!isFinite(v)) return { label: '—', tone: '', pct: 0 };
  if (v >= -50) return { label: 'ممتازة', tone: 'good', pct: 100 };
  if (v >= -60) return { label: 'جيدة جداً', tone: 'good', pct: 85 };
  if (v >= -67) return { label: 'جيدة', tone: 'good', pct: 70 };
  if (v >= -75) return { label: 'متوسطة', tone: 'warn', pct: 50 };
  if (v >= -85) return { label: 'ضعيفة', tone: 'bad', pct: 30 };
  return { label: 'ضعيفة جداً', tone: 'bad', pct: 15 };
}

function signalWeight(dBm) {
  const v = (Number(dBm) + 95) / 60;
  return Math.min(1, Math.max(0.05, v));
}

// تداخل القنوات في 2.4 GHz: كل قناة تبعد 5MHz عن التالية
const OVERLAP_24 = [1, 0.77, 0.55, 0.32, 0.12, 0.03];
function overlap24(d) {
  return d < OVERLAP_24.length ? OVERLAP_24[d] : 0;
}

// التردد المركزي للقناة بالميجاهرتز
export function channelCenter(band, ch) {
  const c = Number(ch);
  if (band === '2.4') return c === 14 ? 2484 : 2412 + 5 * (c - 1);
  if (band === '6') return 5950 + 5 * c;
  return 5000 + 5 * c;
}

// 5 و6 GHz: قنوات متباعدة 20MHz. الشبكة تشغل عرض القناة (20/40/80/160/320).
function overlapWide(candidateCh, net, band) {
  const netWidth = Number(net.width) || 20;
  const half = (netWidth + 20) / 2;
  return Math.abs(channelCenter(band, candidateCh) - channelCenter(band, net.channel)) < half ? 1 : 0;
}

function byScoreThenPref(scores, pref) {
  const rank = (ch) => {
    const i = pref.indexOf(ch);
    return i === -1 ? 999 : i;
  };
  return [...scores].sort((a, b) => {
    const diff = Math.round(a.score * 1000) - Math.round(b.score * 1000);
    if (diff !== 0) return diff;
    return rank(a.ch) - rank(b.ch);
  })[0];
}

export function analyzeWifi(networks = []) {
  const nets24 = networks.filter((n) => n.band === '2.4');
  const nets5 = networks.filter((n) => n.band === '5');
  const nets6 = networks.filter((n) => n.band === '6');

  const total24 = nets24.reduce((a, n) => a + signalWeight(n.signal), 0) || 1;
  const total5 = nets5.reduce((a, n) => a + signalWeight(n.signal), 0) || 1;
  const total6 = nets6.reduce((a, n) => a + signalWeight(n.signal), 0) || 1;

  const raw24 = CHANNELS_24.map((ch) => {
    let score = 0;
    for (const n of nets24) {
      const extra = Number(n.width) >= 40 ? 2 : 0;
      const d = Math.max(0, Math.abs(ch - n.channel) - extra);
      score += signalWeight(n.signal) * overlap24(d);
    }
    return { ch, score };
  });
  const scores24 = raw24.map((s) => ({
    ch: s.ch,
    score: s.score,
    pct: Math.min(100, (s.score / total24) * 100),
  }));

  const raw5 = CHANNELS_5.map((ch) => {
    let score = 0;
    for (const n of nets5) score += signalWeight(n.signal) * overlapWide(ch, n, '5');
    return { ch, score };
  });
  const scores5 = raw5.map((s) => ({
    ch: s.ch,
    score: s.score,
    pct: Math.min(100, (s.score / total5) * 100),
  }));

  const raw6 = CHANNELS_6.map((ch) => {
    let score = 0;
    for (const n of nets6) score += signalWeight(n.signal) * overlapWide(ch, n, '6');
    return { ch, score };
  });
  const scores6 = raw6.map((s) => ({
    ch: s.ch,
    score: s.score,
    pct: Math.min(100, (s.score / total6) * 100),
  }));

  const best24 = byScoreThenPref(raw24, PREF_24);
  const best5 = byScoreThenPref(raw5, PREF_5);
  const best6 = byScoreThenPref(raw6, PREF_6);
  const pctOf = (list, ch) => {
    const f = list.find((s) => s.ch === ch);
    return f ? f.pct : 0;
  };
  const coverage5 = nets5.length ? Math.round((nets5.reduce((a, n) => a + signalWeight(n.signal), 0) / nets5.length) * 100) : 0;

  return {
    nets24,
    nets5,
    nets6,
    scores24,
    scores5,
    scores6,
    best24: { ch: best24.ch, pct: Math.round(pctOf(scores24, best24.ch)) },
    best5: { ch: best5.ch, pct: Math.round(pctOf(scores5, best5.ch)) },
    best6: { ch: best6.ch, pct: Math.round(pctOf(scores6, best6.ch)) },
    // كثافة 2.4 GHz: عدد الشبكات وعدد القنوات المزدحمة (≥60%)
    crowded24: scores24.filter((s) => s.pct >= 60 && s.ch <= 11).length,
    crowded5: scores5.filter((s) => s.pct >= 60).length,
    coverage5,
  };
}
