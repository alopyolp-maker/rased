// تجهيز مجلد www لتطبيق أندرويد (Capacitor) وGitHub Pages.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const www = path.join(root, 'www');

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });

for (const file of ['index.html', 'manifest.webmanifest', 'sw.js']) {
  fs.copyFileSync(path.join(root, file), path.join(www, file));
}
for (const dir of ['css', 'js', 'icons']) {
  fs.cpSync(path.join(root, dir), path.join(www, dir), { recursive: true });
}

console.log('www ready:', fs.readdirSync(www).join(', '));
