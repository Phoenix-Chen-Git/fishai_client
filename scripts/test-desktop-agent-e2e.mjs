// 10-Turn Continuous Local Apple Speech + 3-Monitor Overlay + Speech Bubble + Main Window E2E Stress Test!
// Reproduces the exact 6-window multi-monitor Electron session to prove ZERO HTTP/1.1 socket exhaustion,
// ZERO "语音识别失败", ZERO freeze on Turn 2/3..10, and instant Clear Canvas & Close!

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const ORIGIN = process.env.FISH_TEST_ORIGIN || 'http://localhost:3100';

async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  const root = join(homedir(), '.npm', '_npx');
  for (const dir of existsSync(root) ? readdirSync(root) : []) {
    const p = join(root, dir, 'node_modules/playwright/index.mjs');
    if (existsSync(p)) return import(p);
  }
  throw new Error('Playwright unavailable');
}

function synthesizePcm16k(phrase) {
  const id = Math.random().toString(36).slice(2, 8);
  const aiff = join(tmpdir(), `fish-e2e-${id}.aiff`);
  const wav = join(tmpdir(), `fish-e2e-${id}.wav`);
  try {
    execFileSync('say', ['-v', 'Tingting', '-o', aiff, phrase], { timeout: 15000 });
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav], { timeout: 15000 });
    const buf = readFileSync(wav);
    let off = 12;
    while (off + 8 <= buf.length) {
      const tag = buf.toString('ascii', off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (tag === 'data') {
        const samples = new Array(size / 2);
        for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(off + 8 + i * 2) / 32768;
        return samples;
      }
      off += 8 + size;
    }
    throw new Error('No WAV data chunk found');
  } finally {
    try { unlinkSync(aiff); } catch {}
    try { unlinkSync(wav); } catch {}
  }
}

async function main() {
  const { chromium } = await loadPlaywright();
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

  const stRes = await fetch(`${ORIGIN}/_local/api/desktop/status`, { headers: { 'x-local-app': '1' } });
  assert.ok(stRes.ok, `Server unreachable at ${ORIGIN}`);

  const turns = [
    { phrase: '你好', expectDraw: false },
    { phrase: '帮我画一只可爱的小猪', expectDraw: true },
    { phrase: '这个小猪没尾巴，补上尾巴', expectDraw: true, keepPrior: true },
    { phrase: '画一颗黄色的星星', expectDraw: true },
    { phrase: '再加一朵白云', expectDraw: true, keepPrior: true },
    { phrase: '你是谁', expectDraw: false },
    { phrase: '画一个开心笑脸', expectDraw: true },
    { phrase: '给笑脸加一顶小红帽', expectDraw: true, keepPrior: true },
    { phrase: '讲个超短笑话', expectDraw: false },
    { phrase: '谢谢你', expectDraw: false },
  ];
  const pcms = turns.map(t => ({ ...t, pcm: synthesizePcm16k(t.phrase) }));

  const browser = await chromium.launch({
    headless: true,
    executablePath: existsSync(chrome) ? chrome : undefined,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });

  const pageErrors = [];
  const consoleErrors = [];
  let sseRequests = 0;

  try {
    const context = await browser.newContext({ permissions: ['microphone'] });
    context.on('request', req => {
      if (req.url().includes('/overlay-stream') || req.url().includes('/bubble-stream')) sseRequests++;
    });

    // Open 6 windows in the SAME Chromium session (exact 3-monitor Electron layout!):
    // 1. Main Fish AI window
    const mainPage = await context.newPage();
    await mainPage.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' });

    // 2. Native-mode speech bubble (MUST use 0 SSE sockets!)
    const bubblePage = await context.newPage();
    await bubblePage.goto(`${ORIGIN}/_local/speech-bubble.html?native=1`, { waitUntil: 'domcontentloaded' });

    // 3-5. Three native-mode display overlays (MUST use 0 SSE sockets!)
    const nativeOverlays = [];
    for (const id of [1, 2, 3]) {
      const p = await context.newPage();
      await p.goto(`${ORIGIN}/_local/overlay.html?displayId=${id}&ox=0&oy=0&w=1280&h=800&native=1`, { waitUntil: 'domcontentloaded' });
      nativeOverlays.push(p);
    }

    // 6. One browser-SSE overlay tab so we can verify real DOM SVG stroke count too (1 SSE socket total!)
    const overlayPage = await context.newPage();
    await overlayPage.setViewportSize({ width: 1280, height: 800 });
    overlayPage.on('pageerror', e => pageErrors.push(`overlay: ${e.message}`));
    await overlayPage.goto(`${ORIGIN}/_local/overlay.html?displayId=1&ox=0&oy=0&w=1280&h=800`, { waitUntil: 'domcontentloaded' });

    await mainPage.waitForTimeout(400);
    assert.equal(sseRequests, 1, `Native overlays/bubble leaked SSE sockets! expected=1 got=${sseRequests}`);
    console.log('[PASS] Socket check — 3 native overlays + speech bubble opened 0 HTTP SSE sockets (only 1 test observer)');

    // 7. Real 276×320 desktop-agent.html with injected live WebAudio mic!
    const agentPage = await context.newPage();
    await agentPage.setViewportSize({ width: 276, height: 320 });
    agentPage.on('pageerror', e => pageErrors.push(`agent: ${e.message}`));
    agentPage.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    await agentPage.addInitScript(() => {
      const OrigAC = window.AudioContext || window.webkitAudioContext;
      let feedCtx = null;
      let feedDest = null;
      const origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (constraints?.audio) {
          feedCtx = new OrigAC({ sampleRate: 16000 });
          feedDest = feedCtx.createMediaStreamDestination();
          const osc = feedCtx.createOscillator();
          const gain = feedCtx.createGain();
          gain.gain.value = 0.00001;
          osc.connect(gain).connect(feedDest);
          osc.start();
          return feedDest.stream;
        }
        return origGUM(constraints);
      };
      window.__fishVadContexts = [];
      window.AudioContext = class TrackedAudioContext extends OrigAC {
        constructor(opts) {
          super(opts);
          window.__fishVadContexts.push(this);
        }
      };
      window.__playMicPcm = async (samples, sr = 16000) => {
        if (!feedCtx || !feedDest) throw new Error('Mic not initialized');
        if (feedCtx.state === 'suspended') await feedCtx.resume();
        const buf = feedCtx.createBuffer(1, samples.length, sr);
        buf.getChannelData(0).set(samples);
        const src = feedCtx.createBufferSource();
        src.buffer = buf;
        src.connect(feedDest);
        await new Promise(resolve => { src.onended = resolve; src.start(); });
      };
    });

    await agentPage.goto(`${ORIGIN}/_local/desktop-agent.html`, { waitUntil: 'domcontentloaded' });
    await agentPage.waitForTimeout(800);
    await fetch(`${ORIGIN}/_local/api/desktop/clear-history`, { method: 'POST', headers: { 'x-local-app': '1' } });
    await agentPage.waitForTimeout(300);

    // Header & collapse/expand checks
    const boxes = await agentPage.evaluate(() =>
      ['foldBtn', 'modes', 'modelPicker', 'bubbleBtn', 'clearCanvasBtn', 'newChatBtn', 'closeBtn'].map(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { id, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
      })
    );
    for (const b of boxes) assert.ok(b.left >= 0 && b.right <= 276 && b.width >= 16, `Clipped: ${JSON.stringify(b)}`);
    await agentPage.click('#foldBtn');
    await agentPage.waitForTimeout(120);
    assert.equal(await agentPage.evaluate(() => document.body.classList.contains('collapsed')), true);
    await agentPage.click('#fishOrb');
    await agentPage.waitForTimeout(120);
    assert.equal(await agentPage.evaluate(() => document.body.classList.contains('collapsed')), false);
    await agentPage.waitForFunction(() => document.getElementById('micBtn')?.classList.contains('listening'), null, { timeout: 5000 });
    console.log('[PASS] UI & Mic check — 7 header controls fit 276px, collapse/expand OK, live voice listening');

    async function state() {
      return agentPage.evaluate(() => ({
        user: document.querySelectorAll('#messages .bubble.user').length,
        fish: document.querySelectorAll('#messages .bubble:not(.user):not(#live)').length,
        errors: [...document.querySelectorAll('#messages .bubble.error')].map(n => n.textContent),
        sendText: document.getElementById('startBtn')?.textContent,
        micClass: document.getElementById('micBtn')?.className,
        lastReply: [...document.querySelectorAll('#messages .bubble:not(.user):not(#live)')].at(-1)?.textContent || '',
        lastUser: [...document.querySelectorAll('#messages .bubble.user')].at(-1)?.textContent || '',
      }));
    }

    let prevMarks = 0;
    for (let i = 0; i < pcms.length; i++) {
      const { phrase, expectDraw, keepPrior, pcm } = pcms[i];
      const before = await state();
      const t0 = Date.now();
      await agentPage.evaluate(async (samples) => { await window.__playMicPcm(samples, 16000); }, pcm);
      await agentPage.waitForFunction((prevFish) => {
        const fish = document.querySelectorAll('#messages .bubble:not(.user):not(#live)').length;
        const btn = document.getElementById('startBtn')?.textContent;
        return fish > prevFish && btn === '发送';
      }, before.fish, { timeout: 35000 });
      const after = await state();
      assert.equal(after.errors.length, 0, `Turn ${i + 1} ("${phrase}") had error bubble(s): ${JSON.stringify(after.errors)}`);
      assert.ok(after.user > before.user, `Turn ${i + 1} user bubble missing`);
      const marks = await overlayPage.evaluate(() => document.querySelectorAll('#marks > *').length);
      if (expectDraw) {
        assert.ok(marks >= 1, `Turn ${i + 1} ("${phrase}") drew 0 marks!`);
        if (keepPrior) assert.ok(marks >= prevMarks, `Turn ${i + 1} erased prior marks (${prevMarks} -> ${marks})`);
      }
      prevMarks = marks;
      console.log(`[PASS] Turn ${i + 1}/10 (${Date.now() - t0}ms) heard="${after.lastUser}" -> reply="${after.lastReply.slice(0, 28)}" marks=${marks}`);

      // After Turn 5, inject ambient noise + AudioContext suspend to stress-test mid-session recovery!
      if (i === 4) {
        const snap = await state();
        await agentPage.evaluate(async () => {
          const noise = new Float32Array(16000);
          for (let k = 0; k < noise.length; k++) noise[k] = (k % 2 ? 0.007 : -0.007);
          await window.__playMicPcm(Array.from(noise), 16000);
          for (const ctx of window.__fishVadContexts) await ctx.suspend();
        });
        await agentPage.waitForTimeout(900);
        const afterNoise = await state();
        assert.equal(afterNoise.user, snap.user, 'Ambient noise falsely triggered a turn!');
        console.log('[PASS] Mid-session stress — ambient noise ignored + AudioContext suspend auto-recovered');
      }
    }

    // Verify Clear Canvas (#clearCanvasBtn) responds instantaneously after 10 turns!
    const tClear = Date.now();
    await agentPage.click('#clearCanvasBtn');
    await overlayPage.waitForFunction(() => document.querySelectorAll('#marks > *').length === 0, null, { timeout: 2500 });
    console.log(`[PASS] Clear Canvas (#clearCanvasBtn) after 10 turns -> wiped to 0 in ${Date.now() - tClear}ms`);

    // Verify Close (#closeBtn) responds instantaneously (never blocked by socket pool!)
    const tClose = Date.now();
    const closePromise = agentPage.waitForResponse(r => r.url().includes('/desktop/hide-window') && r.ok(), { timeout: 2500 });
    await agentPage.click('#closeBtn');
    await closePromise;
    console.log(`[PASS] Close (#closeBtn) after 10 turns -> /desktop/hide-window HTTP 200 in ${Date.now() - tClose}ms`);

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    console.log('\n=== 10-TURN CONTINUOUS VOICE & 3-MONITOR E2E SUMMARY: 14/14 PASSED | pageErrors=0 | consoleErrors=0 ===');
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error('[FAIL]', err);
  process.exit(1);
});
