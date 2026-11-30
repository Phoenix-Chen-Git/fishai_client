// Prompts for your unified relay key (no echo), saves to .env (chmod 600), and verifies it.
// Running server.mjs automatically picks up .env changes without restarting.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.resolve(ROOT, '..', '.env');
const BASE_URL = process.env.ANTHROPIC_BASE_URL || 'https://fishapi.kdns.fr';
const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5-medium';

function readSecret(prompt) {
  process.stdout.write(prompt);
  if (!process.stdin.isTTY) {
    return fs.readFileSync(0, 'utf8').trim();
  }
  const sttyState = execFileSync('stty', ['-g'], { stdio: ['inherit', 'pipe', 'inherit'] }).toString().trim();
  try {
    execFileSync('stty', ['-echo'], { stdio: ['inherit', 'inherit', 'inherit'] });
    const buf = [];
    const chunk = Buffer.alloc(1);
    while (true) {
      const n = fs.readSync(0, chunk, 0, 1, null);
      if (n === 0) break;
      if (chunk[0] === 0x0a || chunk[0] === 0x0d) break;
      if (chunk[0] === 0x03) process.exit(130);
      buf.push(chunk[0]);
    }
    process.stdout.write('\n');
    return Buffer.from(buf).toString('utf8').trim();
  } finally {
    try { execFileSync('stty', [sttyState], { stdio: ['inherit', 'inherit', 'inherit'] }); } catch {}
  }
}

const key = process.argv[2]?.trim() || readSecret('粘贴统一中转 key，然后按回车（输入不回显）：');
if (!key) {
  console.error('未输入 key，已取消。');
  process.exit(1);
}
if (!key.startsWith('relay-') && !key.startsWith('sk-ant-')) {
  console.error('请输入 relay- 开头的中转 key（或 sk-ant- 官方 key）。');
  process.exit(1);
}

const content = [
  '# Configured for unified relay (never commit .env)',
  `ANTHROPIC_BASE_URL=${BASE_URL}`,
  `ANTHROPIC_AUTH_TOKEN=${key}`,
  `ANTHROPIC_MODEL=${DEFAULT_MODEL}`,
  'ANTHROPIC_UNIFIED=1',
  '',
].join('\n');

fs.writeFileSync(ENV_PATH, content, { mode: 0o600 });
fs.chmodSync(ENV_PATH, 0o600);
console.log(`已写入 .env (${BASE_URL}，默认模型 ${DEFAULT_MODEL})，正在校验连通性...`);

try {
  const r = await fetch(`${BASE_URL.replace(/\/$/, '')}/v1/models`, {
    headers: {
      authorization: `Bearer ${key}`,
      'anthropic-version': '2023-06-01',
      'user-agent': 'claude-cli/2.1.327 (external, sdk-cli)',
      'x-app': 'cli',
    },
  });
  if (r.ok) {
    console.log(`校验通过 (HTTP ${r.status})！如果本地服务已启动，直接刷新页面即可聊天。`);
  } else {
    const body = (await r.text()).slice(0, 200);
    console.error(`校验返回 HTTP ${r.status}: ${body}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error('校验请求失败:', e.message);
  process.exitCode = 1;
}
