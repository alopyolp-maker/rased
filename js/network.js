const PING_TARGETS = [
  { name: 'Cloudflare', url: 'https://speed.cloudflare.com/__down?bytes=0' },
  { name: 'Google', url: 'https://www.gstatic.com/generate_204' },
  { name: 'ipify', url: 'https://api.ipify.org?format=json' },
  { name: 'GitHub', url: 'https://github.com/favicon.ico' },
  { name: 'Cloudflare DNS', url: 'https://cloudflare-dns.com/dns-query?name=example.com&type=A' },
];

function withTimeout(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(timer) };
}

export function getConnInfo() {
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
  return {
    online: navigator.onLine,
    type: c.effectiveType || 'غير معروف',
    downlink: typeof c.downlink === 'number' ? c.downlink : null,
    rtt: typeof c.rtt === 'number' ? c.rtt : null,
    saveData: typeof c.saveData === 'boolean' ? c.saveData : null,
    platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || 'غير معروف',
    language: navigator.language || '—',
    cores: navigator.hardwareConcurrency || null,
    memory: typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null,
    touch: 'ontouchstart' in window,
    screen: window.screen ? `${window.screen.width}×${window.screen.height}` : '—',
  };
}

export async function fetchIpInfo() {
  try {
    const r = await fetch('https://ipwho.is/', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      if (d && d.success) {
        return {
          ip: d.ip,
          city: d.city || '—',
          region: d.region || '—',
          country: d.country || '—',
          isp: (d.connection && (d.connection.isp || d.connection.org)) || '—',
          asn: (d.connection && d.connection.asn) || null,
        };
      }
    }
  } catch {
    /* نجرب البديل */
  }
  const r2 = await fetch('https://ipapi.co/json/', { cache: 'no-store' });
  if (!r2.ok) throw new Error('IP lookup failed');
  const d = await r2.json();
  return {
    ip: d.ip || '—',
    city: d.city || '—',
    region: d.region || '—',
    country: d.country_name || '—',
    isp: d.org || '—',
    asn: null,
  };
}

async function pingOnce(url, timeout = 5000) {
  const t = withTimeout(timeout);
  const sep = url.includes('?') ? '&' : '?';
  const t0 = performance.now();
  try {
    await fetch(url + sep + '_=' + Math.random(), {
      mode: 'no-cors',
      cache: 'no-store',
      signal: t.signal,
    });
    return performance.now() - t0;
  } catch {
    return null;
  } finally {
    t.done();
  }
}

export async function runLatencyTest({ samples = 4 } = {}) {
  const targets = [];
  for (const target of PING_TARGETS) {
    const values = [];
    for (let i = 0; i < samples; i++) {
      const ms = await pingOnce(target.url);
      if (ms !== null) values.push(ms);
      await new Promise((res) => setTimeout(res, 120));
    }
    const loss = samples - values.length;
    let min = null, avg = null, jitter = null;
    if (values.length) {
      min = Math.min(...values);
      avg = values.reduce((a, b) => a + b, 0) / values.length;
      if (values.length > 1) {
        let diff = 0;
        for (let i = 1; i < values.length; i++) diff += Math.abs(values[i] - values[i - 1]);
        jitter = diff / (values.length - 1);
      } else {
        jitter = 0;
      }
    }
    targets.push({ name: target.name, min, avg, jitter, loss, ok: values.length });
  }

  const okTargets = targets.filter((t) => t.ok > 0);
  const totalLoss = targets.reduce((a, t) => a + t.loss, 0);
  const totalSamples = samples * targets.length;
  const overall = { avg: null, min: null, jitter: null, loss: totalLoss, lossPct: null };
  if (okTargets.length) {
    overall.min = Math.min(...okTargets.map((t) => t.min));
    overall.avg = okTargets.reduce((a, t) => a + t.avg, 0) / okTargets.length;
    overall.jitter = okTargets.reduce((a, t) => a + (t.jitter || 0), 0) / okTargets.length;
  }
  overall.lossPct = Math.round((totalLoss / totalSamples) * 100);
  return { targets, overall, testedAt: Date.now() };
}

export async function testDownload(bytes = 10_000_000) {
  const t = withTimeout(25000);
  const t0 = performance.now();
  try {
    const res = await fetch('https://speed.cloudflare.com/__down?bytes=' + bytes + '&_=' + Math.random(), {
      cache: 'no-store',
      signal: t.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    const sec = (performance.now() - t0) / 1000;
    return { mbps: (blob.size * 8) / (sec * 1e6), bytes: blob.size, sec };
  } finally {
    t.done();
  }
}

export async function testUpload(bytes = 2_000_000) {
  const t = withTimeout(20000);
  const t0 = performance.now();
  try {
    const res = await fetch('https://speed.cloudflare.com/__up', {
      method: 'POST',
      body: new Uint8Array(bytes),
      signal: t.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await res.arrayBuffer().catch(() => null);
    const sec = (performance.now() - t0) / 1000;
    return { mbps: (bytes * 8) / (sec * 1e6), bytes, sec };
  } finally {
    t.done();
  }
}

// قياس الاستجابة أثناء التحميل (Bufferbloat) بخمس محاولات خفيفة
async function measureLatency(url, count = 5) {
  const values = [];
  for (let i = 0; i < count; i++) {
    const ms = await pingOnce(url, 4000);
    if (ms !== null) values.push(ms);
    await new Promise((r) => setTimeout(r, 80));
  }
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function bufferbloatGrade(increase) {
  if (increase == null) return '';
  if (increase < 10) return 'A';
  if (increase < 30) return 'B';
  if (increase < 60) return 'C';
  if (increase < 120) return 'D';
  return 'F';
}

/**
 * اختبار سرعة موسّع: قياس خمول الاستجابة قبل التحميل، ثم التنزيل مع قياس الاستجابة تحت الحمل، ثم الرفع.
 * النتيجة: { down, up, idleMs, loadedMs, bloatMs, bufferbloat:{grade,label,bloatMs}, testedAt }
 */
export async function runSpeedTest({ onProgress } = {}) {
  const report = (stage, text) => {
    if (onProgress) {
      try {
        onProgress(stage, text);
      } catch {
        /* تجاهل */
      }
    }
  };
  const PING_URL = 'https://speed.cloudflare.com/__down?bytes=0';
  const result = { down: null, up: null, idleMs: null, loadedMs: null, bloatMs: null, bufferbloat: null, testedAt: null, upError: false };

  report('idle', 'جارٍ قياس الاستجابة الأساسية...');
  result.idleMs = await measureLatency(PING_URL, 3);

  report('down', 'جارٍ اختبار سرعة التنزيل...');
  let loadedSamples = [];
  const loadPromise = (async () => {
    // قياس الاستجابة أثناء التنزيل
    for (let i = 0; i < 4; i++) {
      const ms = await pingOnce(PING_URL, 5000);
      if (ms !== null) loadedSamples.push(ms);
      await new Promise((r) => setTimeout(r, 300));
    }
  })();
  try {
    const down = await testDownload(10_000_000);
    result.down = down.mbps;
  } finally {
    await loadPromise.catch(() => {});
  }

  if (result.idleMs != null && loadedSamples.length) {
    result.loadedMs = loadedSamples.reduce((a, b) => a + b, 0) / loadedSamples.length;
    result.bloatMs = Math.max(0, result.loadedMs - result.idleMs);
    const grade = bufferbloatGrade(result.bloatMs);
    const labels = { A: 'ممتاز', B: 'جيد', C: 'متوسط', D: 'ضعيف', F: 'سيئ' };
    result.bufferbloat = { grade, label: labels[grade] || '', bloatMs: result.bloatMs };
  }

  report('up', 'جارٍ اختبار سرعة الرفع...');
  try {
    const up = await testUpload(2_000_000);
    result.up = up.mbps;
  } catch {
    result.upError = true;
  }

  result.testedAt = Date.now();
  return result;
}
