export const CHANNELS_24 = Array.from({ length: 11 }, (_, i) => i + 1);

export const CHANNELS_5 = [
  36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165,
];

// ترتيب التفضيل عند تساوي الازدحام: قنوات 5 GHz الشائعة غير DFS أولاً
const PREF_5 = [36, 40, 44, 48, 149, 153, 157, 161, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 165];
const PREF_24 = [1, 6, 11, 3, 8, 13, 2, 4, 5, 7, 9, 10];

export const DEMO_NETWORKS = [
  { ssid: 'Home-2.4', band: '2.4', channel: 1, width: 20, signal: -48, security: 'WPA2' },
  { ssid: 'Neighbor-A', band: '2.4', channel: 1, width: 20, signal: -62, security: 'WPA2' },
  { ssid: 'Neighbor-B', band: '2.4', channel: 6, width: 20, signal: -55, security: 'WPA2' },
  { ssid: 'OldRouter', band: '2.4', channel: 6, width: 40, signal: -74, security: 'WEP' },
  { ssid: 'Neighbor-C', band: '2.4', channel: 11, width: 20, signal: -68, security: 'WPA2' },
  { ssid: 'Home-5G', band: '5', channel: 36, width: 80, signal: -52, security: 'WPA3' },
  { ssid: 'Neighbor-5G', band: '5', channel: 40, width: 80, signal: -70, security: 'WPA2' },
  { ssid: 'Neighbor-5G-2', band: '5', channel: 149, width: 80, signal: -66, security: 'WPA2' },
];

function signalWeight(dBm) {
  const v = (Number(dBm) + 95) / 60;
  return Math.min(1, Math.max(0.05, v));
}

// تداخل القنوات في 2.4 GHz: كل قناة تبعد 5MHz عن التالية
const OVERLAP_24 = [1, 0.77, 0.55, 0.32, 0.12, 0.03];
function overlap24(d) {
  return d < OVERLAP_24.length ? OVERLAP_24[d] : 0;
}

// 5 GHz: القنوات متباعدة 20MHz. الشبكة بعرض 80MHz تشغل 4 قنوات (نطاق ±6 حول المركز)
function overlap5(candidateCh, net) {
  const half = Math.max(0, (Number(net.width) / 20 - 1) * 2);
  const lo = net.channel - half;
  const hi = net.channel + half;
  const cLo = candidateCh - 2;
  const cHi = candidateCh + 2;
  return hi >= cLo && lo <= cHi ? 1 : 0;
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

  const total24 = nets24.reduce((a, n) => a + signalWeight(n.signal), 0) || 1;
  const total5 = nets5.reduce((a, n) => a + signalWeight(n.signal), 0) || 1;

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
    for (const n of nets5) score += signalWeight(n.signal) * overlap5(ch, n);
    return { ch, score };
  });
  const scores5 = raw5.map((s) => ({
    ch: s.ch,
    score: s.score,
    pct: Math.min(100, (s.score / total5) * 100),
  }));

  const best24 = byScoreThenPref(raw24, PREF_24);
  const best5 = byScoreThenPref(raw5, PREF_5);
  const pctOf = (list, ch) => {
    const f = list.find((s) => s.ch === ch);
    return f ? f.pct : 0;
  };

  return {
    nets24,
    nets5,
    scores24,
    scores5,
    best24: { ch: best24.ch, pct: pctOf(scores24, best24.ch) },
    best5: { ch: best5.ch, pct: Math.round(pctOf(scores5, best5.ch)) },
  };
}
