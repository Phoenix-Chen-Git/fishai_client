// Reusable full-matrix E2E test:
// Tests all 3 modes (Chat / Work / Design) x 4 input formats (Text / Image PNG / PDF / Word DOCX)
// verifying BOTH upload (HTTP 200) and actual model reading accuracy (+ live Artifacts preview in Design).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  if (fs.existsSync(npxRoot)) {
    for (const d of fs.readdirSync(npxRoot)) {
      const cand = path.join(npxRoot, d, 'node_modules', 'playwright', 'index.mjs');
      if (fs.existsSync(cand)) return await import(cand);
    }
  }
  throw new Error('Playwright not found. Install it or run via npx playwright.');
}
const { chromium } = await loadPlaywright();

const BASE = (process.env.FISH_BASE_URL || 'http://localhost:3100').replace(/\/+$/, '');
const appOrigin = new URL(BASE).origin;
const chatUrl = id => `${BASE}/api/chats/${encodeURIComponent(id)}`;
const FIX_DIR = path.join(os.tmpdir(), 'fishai-matrix-fixtures');
fs.mkdirSync(FIX_DIR, { recursive: true });

const PNG_PATH = path.join(FIX_DIR, 'fish-test-7429.png');
const PDF_PATH = path.join(FIX_DIR, 'fish-test-8314.pdf');
const DOCX_PATH = path.join(FIX_DIR, 'fish-test-9527.docx');

// Build a real valid OOXML .docx (paragraph + table) with Python zipfile
function createTestDocx(outPath) {
  const py = `
import zipfile, sys
out = sys.argv[1]
content_types = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>'''
rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>'''
doc = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Fish AI Word 实测文档</w:t></w:r></w:p>
    <w:p><w:r><w:t>文档校验码：DOCX-9527</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>项目名称</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>预算金额</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>蓝鱼海洋研究计划</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>48600 RMB</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>'''
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
  z.writestr('[Content_Types].xml', content_types)
  z.writestr('_rels/.rels', rels)
  z.writestr('word/document.xml', doc)
`;
  execFileSync('python3', ['-c', py, outPath]);
}

async function createVisualFixtures(browser) {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 260 } });
  const p = await ctx.newPage();

  // 1. High-contrast PNG with clear text
  await p.setContent(`
    <html><body style="margin:0;width:640px;height:260px;background:#1d4ed8;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:-apple-system,sans-serif">
      <div style="font-size:26px;opacity:.88;letter-spacing:2px">FISH AI VISION TEST</div>
      <div style="font-size:66px;font-weight:800;margin-top:8px;letter-spacing:4px">IMG-7429</div>
      <div style="margin-top:10px;padding:6px 18px;border-radius:999px;background:#facc15;color:#111827;font-size:22px;font-weight:700">COLOR: BLUE-GOLD</div>
    </body></html>
  `);
  await p.screenshot({ path: PNG_PATH });

  // 2. Clean 1-page PDF with clear text
  await p.setContent(`
    <html><body style="font-family:-apple-system,PingFang SC,sans-serif;padding:40px;color:#111">
      <h1>Fish AI PDF 上传与读取实测报告</h1>
      <p>实验编号：<strong>PDF-8314</strong></p>
      <p>核心蛋白名称：<strong>Ocr 噬菌体抑制蛋白</strong></p>
      <p>转化效率提升倍数：<strong>1000 倍</strong></p>
    </body></html>
  `);
  await p.pdf({ path: PDF_PATH, format: 'A4', printBackground: true });
  await ctx.close();
}

createTestDocx(DOCX_PATH);

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});

await createVisualFixtures(browser);

const context = await browser.newContext({ viewport: { width: 1360, height: 840 } });
const page = await context.newPage();

const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

// Track upload HTTP responses & completion headers per test case
let activeUploads = [];
let activeCompletionHdr = null;
const createdConvIds = new Set();

page.on('request', (req) => {
  const { origin, pathname } = new URL(req.url());
  if (origin === appOrigin && req.method() === 'POST' && /^\/api\/chats\/[^/]+\/(completion|retry)$/.test(pathname)) {
    const h = req.headers();
    activeCompletionHdr = {
      codeMode: h['x-code-mode'] || null,
      codeWs: h['x-code-workspace'] || null,
      designMode: h['x-design-mode'] || null,
      designKind: h['x-design-kind'] || null,
    };
  }
});
page.on('response', async (res) => {
  const { origin, pathname } = new URL(res.url());
  if (origin !== appOrigin || res.request().method() !== 'POST') return;
  if (/^\/api\/files\/(upload|convert)$/.test(pathname)) {
    activeUploads.push({ url: pathname, status: res.status() });
  }
  if (pathname === '/api/chats' && res.ok()) {
    try {
      const j = await res.json();
      if (j?.uuid) createdConvIds.add(j.uuid);
    } catch {}
  }
});

async function runCell({ mode, kind, filePath, prompt, expectedRe, expectArtifact = false }) {
  activeUploads = [];
  activeCompletionHdr = null;

  await page.goto(BASE + '/new', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="fish-chat-input"]', { timeout: 20000 });
  await page.waitForSelector('.df-pills[data-lc-pills3="1"] button[data-mode="design"]', { timeout: 15000 });
  await page.click(`.df-pills button[data-mode="${mode}"]`);
  await page.waitForTimeout(350);

  if (mode === 'design') {
    await page.waitForSelector('#__lc_composer_designbar', { timeout: 5000 });
    await page.click('#__lc_composer_designbar button.dkind[data-dk="poster"]');
    await page.waitForTimeout(150);
  }

  if (filePath) {
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles(filePath);
    // Wait for the upload or conversion response (up to 15s)
    const t0 = Date.now();
    while (activeUploads.length === 0 && Date.now() - t0 < 15000) {
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(800);
  }

  const input = page.locator('[data-testid="fish-chat-input"]');
  await input.click();
  await page.keyboard.type(prompt, { delay: 2 });
  await page.keyboard.press('Enter');

  // Wait for navigation to /chat/<id>
  await page.waitForFunction(() => /^\/chat\/[^/]+/.test(location.pathname), null, { timeout: 30000 });
  const convId = await page.evaluate(() => location.pathname.match(/^\/chat\/([^/?#]+)/)?.[1] || '');
  if (convId) createdConvIds.add(convId);

  // Poll backend store directly from Node (never pass async fn to Playwright waitForFunction!)
  let asst = null;
  const pollStart = Date.now();
  while (Date.now() - pollStart < 120000) {
    await page.waitForTimeout(800);
    const stopVisible = await page.evaluate(() => Boolean(document.querySelector('button[aria-label*="Stop"], button[aria-label*="停止"]')));
    if (stopVisible) continue;
    try {
      const r = await fetch(chatUrl(convId), { headers: { 'x-local-app': '1' } });
      if (!r.ok) continue;
      const j = await r.json();
      const assts = (j.chat_messages || []).filter((m) => m.sender === 'assistant');
      if (!assts.length) continue;
      const last = assts[assts.length - 1];
      const blocks = Array.isArray(last.content) ? last.content : [];
      const hasContent = (last.text || '').trim().length > 0 || blocks.some((b) => (b.type === 'text' && (b.text || '').trim()) || (b.type === 'tool_use' && b.name === 'artifacts'));
      if (hasContent) {
        asst = last;
        break;
      }
    } catch {}
  }
  await page.waitForTimeout(700);
  const blocks = Array.isArray(asst?.content) ? asst.content : [];
  const textCombined = [
    asst?.text || '',
    ...blocks.map((b) => {
      if (b.type === 'text') return b.text || '';
      if (b.type === 'tool_use' && b.name === 'artifacts') return JSON.stringify(b.input || {});
      return '';
    }),
  ].join('\n');

  const hasArtifactTool = blocks.some((b) => b.type === 'tool_use' && b.name === 'artifacts');
  const hasArtifactIframe = await page.locator('#art iframe[sandbox]').isVisible();

  const expectedUpload = kind === 'word' ? '/api/files/convert' : '/api/files/upload';
  const uploadOk = !filePath || activeUploads.some((u) => u.url === expectedUpload && u.status === 200);
  const readOk = expectedRe.test(textCombined);
  const modeHdrOk = mode === 'code'
    ? activeCompletionHdr?.codeMode === '1'
    : mode === 'design'
      ? activeCompletionHdr?.designMode === '1'
      : (!!activeCompletionHdr && !activeCompletionHdr.codeMode && !activeCompletionHdr.designMode);
  const artifactOk = !expectArtifact || (hasArtifactTool && hasArtifactIframe);

  const ok = uploadOk && readOk && modeHdrOk && artifactOk;
  const snippet = (asst?.text || '').replace(/\s+/g, ' ').slice(0, 100);
  const row = {
    mode,
    kind,
    ok,
    uploadOk,
    uploads: activeUploads,
    readOk,
    modeHdrOk,
    artifactOk: expectArtifact ? { hasArtifactTool, hasArtifactIframe } : 'n/a',
    snippet,
  };
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${mode.padEnd(6)} | ${kind.padEnd(5)} | upload=${uploadOk} read=${readOk} hdr=${modeHdrOk}${expectArtifact ? ` artifact=${hasArtifactTool && hasArtifactIframe}` : ''} | "${snippet}"`);
  return row;
}

const CASES = [
  {
    kind: 'text',
    filePath: null,
    promptFor: (mode) => mode === 'design'
      ? '请直接用 artifacts 工具制作一个简短 HTML 卡片，里面必须清晰写上测试口令 TXT-6102。'
      : '请直接回复测试口令 TXT-6102，不要调用任何本地或联网工具，一句话即可。',
    expectedRe: /6102/,
  },
  {
    kind: 'image',
    filePath: PNG_PATH,
    promptFor: (mode) => mode === 'design'
      ? '请读取我上传的图片上的编号，并用 artifacts 工具制作一个包含该编号和图片预览的简短 HTML 卡片。'
      : '请读取我上传图片中的编号和颜色文字，直接简短回复，不要调用任何多余工具。',
    expectedRe: /7429/,
  },
  {
    kind: 'pdf',
    filePath: PDF_PATH,
    promptFor: (mode) => mode === 'design'
      ? '请读取我上传的 PDF 中的实验编号和蛋白名称，并用 artifacts 工具制作一个包含这些信息的简短 HTML 卡片。'
      : '请读取我上传的 PDF 中的实验编号和核心蛋白名称，直接简短回复，不要调用任何多余工具。',
    expectedRe: /^(?=.*8314)(?=.*\bOcr\b)/is,
  },
  {
    kind: 'word',
    filePath: DOCX_PATH,
    promptFor: (mode) => mode === 'design'
      ? '请读取我上传的 Word (.docx) 文档中的校验码和预算金额，并用 artifacts 工具制作一个包含这些数据的简短 HTML 卡片。'
      : '请读取我上传的 Word (.docx) 文档中的文档校验码和预算金额，直接简短回复，不要调用任何多余工具。',
    expectedRe: /^(?=.*9527)(?=.*48[,，\s]?600)/s,
  },
];

const results = [];
try {
  const workspace = await fetch(`${BASE}/_local/api/agent/folders/select`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-local-app': '1' },
    body: JSON.stringify({ path: process.cwd() }),
  });
  if (!workspace.ok) throw new Error(`Failed to select Work folder (HTTP ${workspace.status})`);
  for (const mode of ['chat', 'code', 'design']) {
    for (const c of CASES) {
      const r = await runCell({
        mode,
        kind: c.kind,
        filePath: c.filePath,
        prompt: c.promptFor(mode),
        expectedRe: c.expectedRe,
        expectArtifact: mode === 'design',
      });
      results.push(r);
    }
  }
} finally {
  // Clean up all temporary conversations
  for (const cid of createdConvIds) {
    try {
      const response = await fetch(chatUrl(cid), {
        method: 'DELETE',
        headers: { 'x-local-app': '1' },
      });
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      console.error('Failed to delete temporary chat', cid, error.message);
      process.exitCode = 1;
    }
  }
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== SUMMARY: ${passed}/${results.length} PASSED | pageErrors=${pageErrors.length} ===`);
if (pageErrors.length) console.log('Page errors:', pageErrors);
if (passed !== results.length || pageErrors.length || process.exitCode) {
  console.log('Failed cells:', JSON.stringify(results.filter((r) => !r.ok), null, 2));
  process.exit(1);
}
process.exit(0);
