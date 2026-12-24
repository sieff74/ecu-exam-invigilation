// Launcher for `npm start`: checks the setup, builds the site if needed, then starts the server.
// Plain CommonJS so it runs (and explains the problem) even on an old Node.js.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const line = '='.repeat(62);
const box = (lines) => console.log(['', line, ...lines.map((l) => '  ' + l), line, ''].join('\n'));

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 5)) {
  box([
    `❌ Node.js ${process.versions.node} قديم – الموقع محتاج نسخة 22.5 أو أحدث`,
    '   نزّل نسخة LTS من: https://nodejs.org  وبعد التثبيت اقفل الـ Terminal وافتحه تاني',
    '',
    `   Node.js ${process.versions.node} is too old – install the LTS version from https://nodejs.org`,
  ]);
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'node_modules', 'express'))) {
  box(['❌ مجلد node_modules مش موجود – استخدم النسخة الكاملة (exam-invigilation-ready.zip) وفك ضغطها كلها',
    '   The node_modules folder is missing – unzip the complete copy (exam-invigilation-ready.zip)']);
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.log('\n⏳ أول تشغيل: جاري تجهيز صفحات الموقع (npm run build)…  First start: building the website…\n');
  const r = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) { box(['❌ تجهيز الصفحات ما نجحش – ابعت صورة من الرسالة اللي فوق', '   Building the website failed – see the message above']); process.exit(1); }
}
// Trust the certificates installed in Windows / macOS (like the browser does). Needed on networks or with antivirus
// programs that inspect HTTPS – otherwise reading Google Sheets fails with "unable to verify the first certificate".
const flags = ['--experimental-sqlite', '--no-warnings=ExperimentalWarning'];
if (spawnSync(process.execPath, ['--use-system-ca', '-e', '0']).status === 0) flags.push('--use-system-ca');
const child = spawn(process.execPath, [...flags, path.join(root, 'server', 'index.js')],
  { cwd: root, stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
