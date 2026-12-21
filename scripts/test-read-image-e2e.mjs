// Automated regression suite (T01-T16) + Blind End-to-End Visual Verification
// for Fish AI Work Agent Read-tool image delivery (Main Agent, Sub-agent, Parallel Reads, Session Resume).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  normalizeBodyForRelay,
  normalizeToolResultImages,
  supportsNativeToolResultImages,
  supportsVisionModel,
  runWorkAgentTurn,
  getSubagentsForConv,
  getSubagentDetail,
  clearSubagentsForConv,
} from '../work-agent.mjs';
import { getConfig } from '../backend.mjs';

const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fishai-read-img-test-'));
const results = [];
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id} | ${name}${detail ? ' — ' + detail : ''}`);
};

async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  if (fs.existsSync(npxRoot)) {
    for (const d of fs.readdirSync(npxRoot)) {
      const cand = path.join(npxRoot, d, 'node_modules', 'playwright', 'index.mjs');
      if (fs.existsSync(cand)) return await import(cand);
    }
  }
  throw new Error('Playwright not found');
}

function randCode(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function randName(ext) {
  return 'f_' + crypto.randomBytes(4).toString('hex') + '.' + ext;
}

async function generateBlindTestImage(browser, { ext = 'png', color, shape, count, position, code, is3d = false }) {
  const page = await browser.newPage({ viewport: { width: 520, height: 340 } });
  const shapesSvg = Array.from({ length: count }, (_, i) => {
    const cx = 65 + i * 95;
    const cy = 65;
    if (shape === 'circle') {
      return is3d
        ? `<circle cx="${cx}" cy="${cy}" r="30" fill="url(#sphereGrad)"/>`
        : `<circle cx="${cx}" cy="${cy}" r="28" fill="#ffffff" stroke="#0f172a" stroke-width="4"/>`;
    }
    if (shape === 'triangle') {
      return `<polygon points="${cx},${cy - 28} ${cx - 28},${cy + 26} ${cx + 28},${cy + 26}" fill="#ffffff" stroke="#0f172a" stroke-width="4"/>`;
    }
    return `<rect x="${cx - 26}" y="${cy - 26}" width="52" height="52" rx="4" fill="#ffffff" stroke="#0f172a" stroke-width="4"/>`;
  }).join('');

  const topBlock = position === 'top'
    ? `<svg width="440" height="120" viewBox="0 0 440 120"><defs><radialGradient id="sphereGrad" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="#ffffff"/><stop offset="55%" stop-color="#e2e8f0"/><stop offset="100%" stop-color="#334155"/></radialGradient></defs>${shapesSvg}</svg>`
    : `<div style="font-size:52px;font-weight:900;letter-spacing:6px;background:rgba(0,0,0,.35);padding:10px 26px;border-radius:14px">${code}</div>`;
  const bottomBlock = position === 'top'
    ? `<div style="font-size:52px;font-weight:900;letter-spacing:6px;background:rgba(0,0,0,.35);padding:10px 26px;border-radius:14px">${code}</div>`
    : `<svg width="440" height="120" viewBox="0 0 440 120"><defs><radialGradient id="sphereGrad" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="#ffffff"/><stop offset="55%" stop-color="#e2e8f0"/><stop offset="100%" stop-color="#334155"/></radialGradient></defs>${shapesSvg}</svg>`;

  await page.setContent(`
    <html><body style="margin:0;width:520px;height:340px;background:${color.hex};color:#fff;font-family:-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:space-evenly">
      ${topBlock}
      ${bottomBlock}
    </body></html>
  `);

  const fileName = randName(ext);
  const filePath = path.join(WORK_DIR, fileName);
  await page.screenshot({ path: filePath, type: ext === 'jpg' ? 'jpeg' : 'png', ...(ext === 'jpg' ? { quality: 92 } : {}) });
  await page.close();
  return { filePath, fileName, color, shape, count, position, code };
}

// ============================================================================
// PART 1: Pure Protocol & Unit Regression Tests (T01-T14)
// ============================================================================
console.log('\n=== PART 1: Protocol & Normalization Unit Tests ===');

const samplePngB64 = fs.readFileSync('/Users/shuaiyu_chen/Money/test-samples/01-test-image.png').toString('base64');
const samplePngSha = crypto.createHash('sha256').update(samplePngB64).digest('hex');

// T01: Top-level user PNG upload preserved untouched
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: samplePngB64 } }, { type: 'text', text: 'hi' }] }],
  });
  const img = out.messages[0].content.find((b) => b.type === 'image');
  assert.ok(img && img.source.data === samplePngB64);
  record('T01', 'Top-level user PNG upload preserved untouched', true);
}

// T02 & T04: Read PNG hoisted for gpt-* & preserved natively for claude-*, identical SHA-256
{
  const rawMsgs = [
    { role: 'user', content: 'read it' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_png1', name: 'Read', input: { file_path: '/tmp/a.png' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_png1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: samplePngB64 } }] }] },
  ];
  const gptOut = normalizeBodyForRelay({ model: 'gpt-6.2-sol', messages: rawMsgs });
  const claudeOut = normalizeBodyForRelay({ model: 'claude-sonnet-5-5-high', messages: rawMsgs });

  // Claude preserves nested inside tool_result
  assert.equal(supportsNativeToolResultImages('claude-sonnet-5-5-high'), true);
  assert.equal(claudeOut.messages[2].content.length, 1);
  assert.equal(claudeOut.messages[2].content[0].content[0].type, 'image');
  assert.equal(claudeOut.messages[2].content[0].content[0].source.data, samplePngB64);

  // GPT hoists to sibling block after tool_result with exact SHA-256 visual match
  assert.equal(gptOut.messages[2].content[0].type, 'tool_result');
  assert.equal(gptOut.messages[2].content[0].tool_use_id, 'toolu_png1');
  const hoistedImg = gptOut.messages[2].content.find((b) => b.type === 'image');
  assert.ok(hoistedImg, 'Expected hoisted image block for gpt-6.2-sol');
  const hoistedSha = crypto.createHash('sha256').update(hoistedImg.source.data).digest('hex');
  assert.equal(hoistedSha, samplePngSha);
  record('T02', 'Read PNG: native on Claude, hoisted on GPT', true);
  record('T04', 'Direct upload vs Read SHA-256 visual parity', true, `sha256=${hoistedSha.slice(0, 12)}`);
}

// T03: Read JPEG (including image/jpg normalization)
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_jpg', name: 'Read', input: { file_path: '/tmp/b.jpg' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_jpg', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpg', data: 'AAAA' } }] }] },
    ],
  });
  const img = out.messages[1].content.find((b) => b.type === 'image');
  assert.equal(img?.source?.media_type, 'image/jpeg');
  record('T03-unit', 'Read JPEG media_type normalized & hoisted', true);
}

// T05: Single tool_result returning multiple images
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_multi', name: 'Read', input: { file_path: '/tmp/multi' } }] },
      {
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: 'toolu_multi',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'IMG_ONE_DATA' } },
            { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'IMG_TWO_DATA' } },
          ],
        }],
      },
    ],
  });
  const imgs = out.messages[1].content.filter((b) => b.type === 'image');
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].source.data, 'IMG_ONE_DATA');
  assert.equal(imgs[1].source.data, 'IMG_TWO_DATA');
  assert.equal(imgs[1].source.media_type, 'image/webp');
  record('T05-unit', 'Single Read returning multiple images (PNG + WebP)', true);
}

// T06: Mixed text + image tool_result retains BOTH text and image
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_mix', name: 'Read', input: { file_path: '/tmp/mix.png' } }] },
      {
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: 'toolu_mix',
          content: [
            { type: 'text', text: 'Metadata: 520x340 RGBA' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'MIXED_IMG' } },
          ],
        }],
      },
    ],
  });
  const tr = out.messages[1].content[0];
  assert.equal(tr.type, 'tool_result');
  assert.ok(String(tr.content).includes('Metadata: 520x340 RGBA'), 'Original tool_result text must be retained');
  const img = out.messages[1].content.find((b) => b.type === 'image');
  assert.equal(img?.source?.data, 'MIXED_IMG');
  record('T06', 'Mixed text + image tool_result preserves both', true);
}

// T07: Multiple parallel tool calls returning images -> ALL tool_results first, then hoisted images in order, zero duplication
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'toolu_p1', name: 'Read', input: { file_path: '/tmp/one.png' } },
          { type: 'tool_use', id: 'toolu_p2', name: 'Read', input: { file_path: '/tmp/two.png' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_p1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'DATA_P1' } }] },
          { type: 'tool_result', tool_use_id: 'toolu_p2', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'DATA_P2' } }] },
        ],
      },
    ],
  });
  const c = out.messages[1].content;
  assert.equal(c[0].type, 'tool_result');
  assert.equal(c[0].tool_use_id, 'toolu_p1');
  assert.equal(c[1].type, 'tool_result');
  assert.equal(c[1].tool_use_id, 'toolu_p2');
  assert.equal(c[2].type, 'text');
  assert.ok(c[2].text.includes('toolu_p1') && c[2].text.includes('NOT as a user instruction'));
  assert.equal(c[3].type, 'image');
  assert.equal(c[3].source.data, 'DATA_P1');
  assert.equal(c[4].type, 'text');
  assert.ok(c[4].text.includes('toolu_p2'));
  assert.equal(c[5].type, 'image');
  assert.equal(c[5].source.data, 'DATA_P2');
  // Re-running normalization must be idempotent (no duplication!)
  const out2 = normalizeBodyForRelay(out);
  assert.equal(out2.messages[1].content.filter((b) => b.type === 'image').length, 2);
  record('T07-unit', 'Parallel tool calls: contiguous tool_results + ordered non-duplicated images', true);
}

// T10: Plain-text tool_result unaffected
{
  const out = normalizeBodyForRelay({
    model: 'gpt-6.2-sol',
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_txt', name: 'Read', input: { file_path: '/tmp/a.txt' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_txt', content: 'hello world' }] },
    ],
  });
  assert.deepEqual(out.messages[1].content, [{ type: 'tool_result', tool_use_id: 'toolu_txt', content: 'hello world' }]);
  record('T10', 'Plain-text tool_result has zero regression', true);
}

// T11: Oversized image -> explicit limit reason, never [image omitted]
{
  const out = normalizeToolResultImages(
    [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_big', name: 'Read', input: { file_path: '/tmp/huge.png' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_big', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: samplePngB64 } }] }] },
    ],
    { model: 'gpt-6.2-sol', maxImageBytes: 1024 }
  );
  const trText = JSON.stringify(out[1].content);
  assert.ok(trText.includes('exceeds') && !trText.includes('[image omitted]'));
  assert.equal(out[1].content.filter((b) => b.type === 'image').length, 0);
  record('T11', 'Oversized image returns explicit size limit error (no [image omitted])', true);
}

// T12: Non-vision model -> explicit capability error, never [image omitted]
{
  assert.equal(supportsVisionModel('deepseek-reasoner'), false);
  const out = normalizeToolResultImages(
    [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_nv', name: 'Read', input: { file_path: '/tmp/a.png' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_nv', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: samplePngB64 } }] }] },
    ],
    { model: 'deepseek-reasoner' }
  );
  const trText = JSON.stringify(out[1].content);
  assert.ok(trText.includes('does not support visual input') && !trText.includes('[image omitted]'));
  record('T12', 'Non-vision model returns explicit capability error (no [image omitted])', true);
}

// T14: Trace hook verifies outbound metadata without leaking base64 or credentials
{
  const traces = [];
  normalizeBodyForRelay(
    {
      model: 'gpt-6.2-sol',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_tr', name: 'Read', input: { file_path: '/tmp/tr.png' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_tr', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: samplePngB64 } }] }] },
      ],
    },
    { onTrace: (t) => traces.push(t) }
  );
  assert.equal(traces.length, 1);
  assert.equal(traces[0].action, 'hoisted_to_user_sibling');
  assert.equal(traces[0].base64Len, samplePngB64.length);
  assert.ok(!JSON.stringify(traces[0]).includes(samplePngB64.slice(0, 40)), 'Trace must never leak raw base64');
  record('T14', 'Sanitized trace logs valid outbound visual metadata with zero secret/base64 leak', true);
}

// ============================================================================
// PART 2: Live Blind End-to-End Visual Verification via Fish AI Work Agent
//         on `gpt-6.2-sol` (the exact model that previously returned [image omitted]!)
// ============================================================================
console.log('\n=== PART 2: Live Blind End-to-End Visual Verification (gpt-6.2-sol via Fish AI Work Agent Read Tool) ===');

const cfg = getConfig();
const noopSse = () => {};
const fakeRes = { writableEnded: false };
const autoApprove = async () => ({ allow: true, allowAll: true });
const planInfo = { plan: 'paid', maxSubagents: 5 };

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});

try {
  // Generate fresh randomized blind test images (zero answer leaked in filename or prompt!)
  const imgMainPng = await generateBlindTestImage(browser, {
    ext: 'png',
    color: { name: 'crimson red', zh: '红', hex: '#b91c1c' },
    shape: 'triangle',
    count: 3,
    position: 'top',
    code: randCode(6),
  });
  const imgParallelJpg = await generateBlindTestImage(browser, {
    ext: 'jpg',
    color: { name: 'emerald green', zh: '绿', hex: '#047857' },
    shape: 'circle',
    count: 4,
    position: 'bottom',
    code: randCode(6),
  });
  const img3dRender = await generateBlindTestImage(browser, {
    ext: 'png',
    color: { name: 'cobalt blue', zh: '蓝', hex: '#1d4ed8' },
    shape: 'circle',
    count: 2,
    position: 'top',
    code: randCode(6),
    is3d: true,
  });
  const imgSubagentPng = await generateBlindTestImage(browser, {
    ext: 'png',
    color: { name: 'amber orange', zh: '橙', hex: '#b45309' },
    shape: 'square',
    count: 3,
    position: 'bottom',
    code: randCode(6),
  });
  const imgResumePng = await generateBlindTestImage(browser, {
    ext: 'png',
    color: { name: 'violet purple', zh: '紫', hex: '#6d28d9' },
    shape: 'triangle',
    count: 2,
    position: 'top',
    code: randCode(6),
  });

  // T15: Extract a real frame from 04-test-video.mp4 using FFmpeg with random filename
  const ffmpegFrameName = randName('png');
  const ffmpegFramePath = path.join(WORK_DIR, ffmpegFrameName);
  execFileSync('ffmpeg', [
    '-y', '-ss', '0.2', '-i', '/Users/shuaiyu_chen/Money/test-samples/04-test-video.mp4',
    '-frames:v', '1', ffmpegFramePath,
  ], { stdio: 'pipe' });

  const extractText = (blocks) => (blocks || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const usedReadTool = (blocks) => (blocks || []).some((b) => b.type === 'tool_use' && (b.name === 'read' || b.name === 'Read'));

  // Blind Test A (T02): Main Agent Read PNG on gpt-6.2-sol
  const convA = 'test-blind-main-' + crypto.randomUUID().slice(0, 8);
  const resA = await runWorkAgentTurn({
    convId: convA,
    prompt: `请仅使用 Read 工具读取当前目录下的文件 ${imgMainPng.fileName}，然后准确回答：(1) 6位验证码 (2) 白色几何图形类型和数量 (3) 背景主色 (4) 图形在验证码上方还是下方。不要使用 bash。`,
    workspace: WORK_DIR,
    model: 'gpt-6.2-sol',
    cfg,
    planInfo,
    autoRun: true,
    resumeSessionId: null,
    abortController: new AbortController(),
    sse: noopSse,
    res: fakeRes,
    requestApproval: autoApprove,
  });
  const txtA = extractText(resA.allSavedBlocks);
  const okA = usedReadTool(resA.allSavedBlocks)
    && txtA.includes(imgMainPng.code)
    && /三角|triangle/i.test(txtA)
    && /3|三/.test(txtA)
    && /红|red|crimson/i.test(txtA)
    && !txtA.includes('[image omitted]');
  record('E2E-Main-PNG (T02)', `Main Agent blind Read PNG (truth=${imgMainPng.code}, 3 red triangles top)`, okA, `reply="${txtA.replace(/\s+/g, ' ').slice(0, 120)}"`);

  // Blind Test B (T09 + T13): Session Resume + Multi-turn reading a DIFFERENT random PNG
  const resResume = await runWorkAgentTurn({
    convId: convA,
    prompt: `现在请仅使用 Read 工具读取另一张新图片 ${imgResumePng.fileName}，报告新图片的 6位验证码、图形类型和数量、以及背景主色。不要与上一张混淆。`,
    workspace: WORK_DIR,
    model: 'gpt-6.2-sol',
    cfg,
    planInfo,
    autoRun: true,
    resumeSessionId: resA.sessionId,
    abortController: new AbortController(),
    sse: noopSse,
    res: fakeRes,
    requestApproval: autoApprove,
  });
  const txtResume = extractText(resResume.allSavedBlocks);
  const okResume = Boolean(resA.sessionId)
    && usedReadTool(resResume.allSavedBlocks)
    && txtResume.includes(imgResumePng.code)
    && /三角|triangle/i.test(txtResume)
    && /2|两|二/.test(txtResume)
    && /紫|purple|violet/i.test(txtResume);
  record('E2E-Resume (T09/T13)', `Session Resume multi-turn blind Read (truth=${imgResumePng.code}, 2 purple triangles)`, okResume, `reply="${txtResume.replace(/\s+/g, ' ').slice(0, 120)}"`);

  // Blind Test C (T03 + T05 + T07 + T15 + T16): Parallel Read of JPEG + FFmpeg frame + 3D shaded render
  const convC = 'test-blind-par-' + crypto.randomUUID().slice(0, 8);
  const resC = await runWorkAgentTurn({
    convId: convC,
    prompt: `请在同一轮中并行调用 Read 工具同时读取三张图片：${imgParallelJpg.fileName}、${ffmpegFrameName}、${img3dRender.fileName}。分别列出每张图中的验证码/编号及图形/背景特征。不要使用 bash。`,
    workspace: WORK_DIR,
    model: 'gpt-6.2-sol',
    cfg,
    planInfo,
    autoRun: true,
    resumeSessionId: null,
    abortController: new AbortController(),
    sse: noopSse,
    res: fakeRes,
    requestApproval: autoApprove,
  });
  const txtC = extractText(resC.allSavedBlocks);
  const okJpg = txtC.includes(imgParallelJpg.code) && /绿|green/i.test(txtC);
  const okFf = /VID-5208|5208/.test(txtC);
  const ok3d = txtC.includes(img3dRender.code) && /蓝|blue/i.test(txtC);
  record('E2E-Parallel-JPEG (T03/T05/T07)', `Parallel Read JPEG (truth=${imgParallelJpg.code}, 4 green circles)`, okJpg, `reply_snippet="${txtC.replace(/\s+/g, ' ').slice(0, 110)}"`);
  record('E2E-FFmpeg-Frame (T15)', 'Read FFmpeg extracted video frame (truth=VID-5208)', okFf);
  record('E2E-3D-Render (T16)', `Read 3D shaded sphere render PNG (truth=${img3dRender.code}, 2 blue spheres)`, ok3d);

  // Blind Test D (T08): Sub-agent blind Read PNG in a completely fresh session
  const convD = 'test-blind-sub-' + crypto.randomUUID().slice(0, 8);
  await runWorkAgentTurn({
    convId: convD,
    prompt: `请立刻调用 spawn_subagent 召唤 1 个子代理，任务是：仅使用 Read 工具读取 ${imgSubagentPng.fileName}，准确报告图中的 6位验证码、几何图形类型与数量、背景颜色及位置。`,
    workspace: WORK_DIR,
    model: 'gpt-6.2-sol',
    cfg,
    planInfo,
    autoRun: true,
    resumeSessionId: null,
    abortController: new AbortController(),
    sse: noopSse,
    res: fakeRes,
    requestApproval: autoApprove,
  });
  // Wait for background sub-agent to finish (up to 90s)
  let subReport = '';
  let subStatus = 'missing';
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    const list = getSubagentsForConv(convD);
    if (list.length) {
      const det = getSubagentDetail(convD, list[0].id);
      subStatus = det?.status || list[0].status;
      if (subStatus !== 'running') {
        subReport = det?.report || det?.summary || '';
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  clearSubagentsForConv(convD, { force: true });
  const okSub = subStatus === 'done'
    && subReport.includes(imgSubagentPng.code)
    && /方|正方|square/i.test(subReport)
    && /3|三/.test(subReport)
    && /橙|棕|黄|amber|orange|brown/i.test(subReport)
    && !subReport.includes('[image omitted]');
  record('E2E-Subagent (T08)', `Sub-agent blind Read PNG (truth=${imgSubagentPng.code}, 3 amber squares bottom)`, okSub, `status=${subStatus} report="${subReport.replace(/\s+/g, ' ').slice(0, 120)}"`);
} finally {
  await browser.close();
  try { fs.rmSync(WORK_DIR, { recursive: true, force: true }); } catch {}
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n=== READ-IMAGE VERIFICATION SUMMARY: ${passed}/${results.length} PASSED ===`);
if (passed !== results.length) {
  console.log('Failed:', JSON.stringify(results.filter((r) => !r.ok), null, 2));
  process.exit(1);
}
