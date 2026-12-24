// التعرف على الأجهزة المتصلة بالشبكة من قائمة الراوتر أو ARP:
// - بادئة MAC → الشركة المصنعة (قاعدة IEEE OUI كاملة تُحمَّل وتُحفظ للعمل دون إنترنت)
// - اسم الجهاز (Hostname) → نوع الجهاز (هاتف، تلفاز، كاميرا، طابعة، منزل ذكي...)

const OUI_URL = 'https://cdn.jsdelivr.net/npm/oui/oui.json';
const OUI_CACHE = 'rased-oui-v1';

// مجموعة محلية مختارة من IEEE OUI للعمل دون إنترنت قبل أول تحميل.
const LOCAL_OUI = [
  '500084|Apple', '001F71|Apple', '94B8C5|Apple', '781DBA|Huawei', '00259E|Huawei', 'FC48EF|Huawei',
  '58B623|Xiaomi', '04CF8C|Xiaomi', '40313C|Xiaomi', '4C83FE|TP-Link', 'BC2978|Hikvision', '24B105|Hikvision',
  'AC800A|Sony', '143FA6|Sony', '8099E7|Sony', '70F8AE|Microsoft', '201642|Microsoft', 'C461C7|Microsoft',
  '008033|Tenda', '08CBE5|Tenda', 'F01B24|ZTE', '98EE8C|ZTE', '90C710|ZTE', '0080B8|OPPO', '000A33|OPPO',
  'F02A23|OPPO', 'D0431E|Dell', '00B0D0|Dell', '0019B9|Dell', 'E4BAD9|Canon', '001D51|Canon', 'D82477|Canon',
  '9CFFBE|Roku', '00018E|Roku', '3495DB|Roku', '085531|MikroTik', 'B869F4|MikroTik', 'F41E57|MikroTik',
  '0010B3|Nokia', '48C35A|Lenovo', 'D853BC|Lenovo',
];

const localMap = new Map(LOCAL_OUI.map((row) => row.split('|')));
let fullMap = null;
let loadingPromise = null;

export function normalizeMac(mac) {
  const hex = String(mac || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (hex.length < 12) return '';
  const m = hex.slice(0, 12);
  return m.replace(/(..)(?=.)/g, '$1:');
}

function prefixOf(mac) {
  const hex = String(mac || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  return hex.length >= 6 ? hex.slice(0, 6) : '';
}

async function loadFullOui() {
  if (fullMap) return fullMap;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    let json = null;
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(OUI_CACHE);
        try {
          const res = await fetch(OUI_URL, { cache: 'force-cache' });
          if (res.ok) {
            json = await res.json();
            cache.put(OUI_URL, new Response(JSON.stringify(json), { headers: { 'Content-Type': 'application/json' } })).catch(() => {});
          }
        } catch {
          /* نجرب الكاش */
        }
        if (!json) {
          const cached = await cache.match(OUI_URL);
          if (cached) json = await cached.json();
        }
      }
    } catch {
      /* بدون كاش */
    }
    if (json && typeof json === 'object') {
      const map = new Map();
      for (const [prefix, org] of Object.entries(json)) {
        if (/^[0-9A-Fa-f]{6}$/.test(prefix) && org) {
          const clean = String(org).split('\n')[0].trim();
          if (clean) map.set(prefix.toUpperCase(), clean);
        }
      }
      if (map.size) fullMap = map;
    }
    return fullMap;
  })();
  try {
    return await loadingPromise;
  } finally {
    loadingPromise = null;
  }
}

/** الشركة المصنعة من MAC: محلي فوراً، ثم القاعدة الكاملة */
export async function lookupVendor(mac) {
  const prefix = prefixOf(mac);
  if (!prefix) return { vendor: '', source: 'none' };
  if (localMap.has(prefix)) return { vendor: localMap.get(prefix), source: 'local' };
  const map = await loadFullOui();
  if (map && map.has(prefix)) return { vendor: map.get(prefix), source: 'online' };
  return { vendor: map ? 'شركة غير معروفة' : 'غير متاح دون إنترنت', source: map ? 'online' : 'offline' };
}

export const DEVICE_TYPES = [
  { key: 'camera', label: 'كاميرا / مراقبة' },
  { key: 'tv', label: 'تلفاز / وسائط' },
  { key: 'speaker', label: 'مكبر صوت ذكي' },
  { key: 'printer', label: 'طابعة' },
  { key: 'console', label: 'جهاز ألعاب' },
  { key: 'nas', label: 'خادم ملفات (NAS)' },
  { key: 'router', label: 'راوتر / شبكة' },
  { key: 'smart', label: 'منزل ذكي' },
  { key: 'computer', label: 'حاسوب' },
  { key: 'phone', label: 'هاتف / جهاز لوحي' },
  { key: 'wearable', label: 'ساعة ذكية' },
  { key: 'unknown', label: 'جهاز غير معروف' },
];
const TYPE_LABEL = Object.fromEntries(DEVICE_TYPES.map((t) => [t.key, t.label]));

const HOST_RULES = [
  ['camera', /(camera|ipcam|ipc\b|hikvision|dahua|ezviz|reolink|ring[-_]|arlo|blink|wyze|tapo[-_ ]?cam|webcam|nvr|dvr|nest[-_]?cam|doorbell)/i],
  ['printer', /(printer|print|brother|epson|canon|hp[-_ ]?(officejet|laserjet|deskjet|envy)|lexmark|xerox)/i],
  ['console', /(playstation|ps[345]\b|xbox|nintendo|switch[-_]?console)/i],
  ['nas', /(synology|diskstation|qnap|nas\b|truenas|openmediavault)/i],
  ['tv', /(smart[-_]?tv|android[-_]?tv|google[-_]?tv|bravia|webostv|lg[-_]?tv|samsung[-_]?tv|roku|fire[-_]?tv|chromecast|appletv|apple[-_]?tv|shield|mi[-_]?tv|mibox|hisense|tcl[-_]?tv|tv\b)/i],
  ['speaker', /(speaker|sonos|echo\b|alexa|homepod|bose|soundbar|jbl|harman)/i],
  ['router', /(router|gateway|openwrt|repeater|extender|mesh|tp[-_]?link|d[-_]?link|netgear|unifi|ubiquiti|mikrotik|access[-_]?point)/i],
  ['smart', /(esp[_-]|espressif|shelly|tasmota|sonoff|tuya|smart[-_]?plug|hue\b|philips[-_]?hue|smartthings|aqara|switchbot|smart[-_]?bulb|smart[-_]?lock)/i],
  ['wearable', /(watch|band\b|fitbit|garmin)/i],
  ['phone', /(iphone|ipad|android|galaxy|sm-[a-z]\d|pixel|redmi|oneplus|oppo|vivo|realme|honor|huawei|mate\b|poco|infinix|tecno)/i],
  ['computer', /(desktop|laptop|macbook|imac|windows|win-|linux|ubuntu|raspberrypi|raspberry|pc\b|workstation|chromebook)/i],
];

const VENDOR_RULES = [
  ['camera', /(hikvision|dahua|ezviz|reolink|ring llc|arlo|blink|wyze|uniview|axis comm)/i],
  ['router', /(tp-link|d-link|netgear|asustek|tenda|zte|mikrotik|ubiquiti|nokia|huawei|ruckus|aruba)/i],
  ['smart', /(espressif|tuya|sonoff|itead|shelly|signify|ikea|smart home|google|amazon)/i],
  ['speaker', /(sonos|bose)/i],
  ['tv', /(roku|lg electronics|sony)/i],
  ['printer', /(brother|epson|canon|hp inc|hewlett)/i],
  ['nas', /(synology|qnap)/i],
  ['computer', /(intel|dell|lenovo|raspberry pi|micro-star|gigabyte|asrock)/i],
  ['phone', /(apple|samsung|xiaomi|oppo|vivo|oneplus|motorola|realme|honor)/i],
];

export function classifyDevice({ hostname = '', vendor = '' }) {
  const h = String(hostname || '').trim();
  const v = String(vendor || '').trim();
  for (const [key, re] of HOST_RULES) if (h && re.test(h)) return { key, label: TYPE_LABEL[key] };
  for (const [key, re] of VENDOR_RULES) if (v && re.test(v)) return { key, label: TYPE_LABEL[key] };
  return { key: 'unknown', label: TYPE_LABEL.unknown };
}

const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
const MAC_RE = /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/;

/** تحليل نص قائمة الأجهزة: كل سطر قد يحتوي IP وMAC واسم الجهاز بأي ترتيب */
export function parseDeviceList(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const macMatch = line.match(MAC_RE);
    const ipMatch = line.match(IP_RE);
    if (!macMatch && !ipMatch) continue;
    const mac = macMatch ? normalizeMac(macMatch[0]) : '';
    const ip = ipMatch ? ipMatch[0] : '';
    const ipOk = ip && ip.split('.').every((n) => Number(n) >= 0 && Number(n) <= 255);
    let rest = line;
    if (macMatch) rest = rest.replace(macMatch[0], ' ');
    if (ipMatch) rest = rest.replace(ipMatch[0], ' ');
    // صيغة OpenWrt dhcp leases: timestamp MAC IP hostname clientid
    let hostname = rest
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter((t) => t && !/^\d+$/.test(t) && !/^(\*|0|00:00:00:00:00:00)$/.test(t) && !/^(reachable|stale|delay|dynamic|static|permanent|complete|incomplete)$/i.test(t))
      .slice(0, 2)
      .join(' ')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 48);
    if (hostname === '*') hostname = '';
    const dedupe = (mac || ip || hostname).toLowerCase();
    if (!dedupe || seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push({ ip: ipOk ? ip : '', mac, hostname, id: mac || ip || hostname });
  }
  return out.slice(0, 120);
}

export const DEMO_DEVICES = `192.168.1.1   50:C7:BF:12:34:56   router-main
192.168.1.5   3C:22:FB:AA:11:22   iPhone-14
192.168.1.8   A4:83:E7:00:10:20   MacBook-Pro
192.168.1.12  BC:29:78:1A:2B:3C   Hikvision-Camera
192.168.1.15  B8:27:EB:44:55:66   raspberrypi
192.168.1.18  50:02:91:77:88:99   ESP_1A2B3C
192.168.1.21  00:1F:71:0A:0B:0C   iPhone-Ahmed
192.168.1.30  9C:FF:BE:12:34:56   Roku-Ultra
192.168.1.44  DA:A1:19:5B:6C:7D   unknown-device-01`;

/** هل الجهاز مجهول؟ (فشل التعرف على نوعه) */
export function isUnknownDevice(dev) {
  if (dev.typeKey) return dev.typeKey === 'unknown';
  return !dev.hostname && (!dev.vendor || dev.vendor === 'شركة غير معروفة' || dev.vendor === 'غير متاح دون إنترنت');
}

/** إثراء قائمة الأجهزة: الشركة + النوع + هل مجهول */
export async function identifyDevices(list) {
  const out = [];
  for (const d of list) {
    const mac = d.mac && d.mac !== '00:00:00:00:00:00' ? d.mac : '';
    const { vendor } = mac ? await lookupVendor(mac) : { vendor: '' };
    const type = classifyDevice({ hostname: d.hostname, vendor });
    out.push({ ...d, mac, vendor, typeKey: type.key, typeLabel: type.label, unknown: type.key === 'unknown' });
  }
  return out;
}

export { TYPE_LABEL };
