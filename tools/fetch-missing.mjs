// Downloads files the app asked for but the capture lacks (logs/missing-assets.log) from the official
// public asset host into assets-extra/<same url path>. Plain GET, no cookies, nothing about you is sent.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const HOST = 'https://assets-proxy.anthropic.com';
const log = path.join(ROOT, 'logs', 'missing-assets.log');
const paths = [...new Set(fs.readFileSync(log, 'utf8').split('\n').map((l) => l.split(' ')[2]).filter((p) => p && p.startsWith('/claude-ai/v2/assets/v1/')))];
let ok = 0, fail = [];
for (const p of paths) {
  const dest = path.join(ROOT, 'assets-extra', p);
  if (fs.existsSync(dest)) continue;
  try {
    const r = await fetch(HOST + p, { headers: { 'user-agent': 'Mozilla/5.0', accept: '*/*' } });
    if (!r.ok) { fail.push(p + ' ' + r.status); continue; }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); ok++;
  } catch (e) { fail.push(p + ' ' + e.message); }
}
console.log(`requested ${paths.length}, downloaded ${ok}, failed ${fail.length}`); fail.slice(0, 10).forEach((f) => console.log('  FAIL', f));
