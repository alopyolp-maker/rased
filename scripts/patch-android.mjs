// تعديل AndroidManifest بعد إضافة منصة أندرويد: كاميرا + HTTP محلي + الإنترنت.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.log('AndroidManifest.xml غير موجود، تخطي التعديل.');
  process.exit(0);
}

let xml = fs.readFileSync(manifestPath, 'utf8');
const perms = [];

if (!xml.includes('android.permission.INTERNET')) {
  perms.push('    <uses-permission android:name="android.permission.INTERNET" />');
}
if (!xml.includes('android.permission.CAMERA')) {
  perms.push('    <uses-permission android:name="android.permission.CAMERA" />');
}
if (!xml.includes('android.permission.ACCESS_NETWORK_STATE')) {
  perms.push('    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />');
}
if (!xml.includes('android.hardware.camera')) {
  perms.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}
if (perms.length) {
  const i = xml.indexOf('<application');
  if (i !== -1) {
    xml = xml.slice(0, i) + perms.join('\n') + '\n    ' + xml.slice(i);
  } else {
    xml = xml.replace('</manifest>', perms.join('\n') + '\n</manifest>');
  }
}
if (!xml.includes('usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}

fs.writeFileSync(manifestPath, xml);
console.log('AndroidManifest patched.');
