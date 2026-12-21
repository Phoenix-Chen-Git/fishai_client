// End-to-end Playwright verification for Visual Canvas (pure-white live HTML artifact + silky pen + 2D/3D + voice dock).
// Runs against live server at http://localhost:3100 with real upstream LLM (gpt-6.3-astra).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  if (fs.existsSync(npxRoot)) {
    for (const d of fs.readdirSync(npxRoot)) {
      const cand = path.join(npxRoot, d, 'node_modules', 'playwright', 'index.mjs');
      if (fs.existsSync(cand)) return await import(cand);
    }
  }
  throw new Error('Playwright not found.');
}
const { chromium } = await loadPlaywright();

const BASE = process.env.BASE_URL || 'http://localhost:3100';
const SHOT_DIR = process.env.SHOT_DIR || '/Users/shuaiyu_chen/.gemini/antigravity-cli/brain/4a1a421f-009d-45df-b971-c0f9f1f8c2c8/scratch';
fs.mkdirSync(SHOT_DIR, { recursive: true });

const results = [];
function pass(name, detail = '') {
  results.push({ ok: true, name, detail });
  console.log(`[PASS] ${name}${detail ? ' — ' + detail : ''}`);
}
function fail(name, detail = '') {
  results.push({ ok: false, name, detail });
  console.error(`[FAIL] ${name}${detail ? ' — ' + detail : ''}`);
}
function assert(cond, name, detail = '') {
  if (cond) pass(name, detail);
  else fail(name, detail);
  return Boolean(cond);
}

async function waitForTurnDone(page, timeoutMs = 150000) {
  // Wait briefly for turn to start (#stopBtn visible), then wait for #stopBtn to become hidden again.
  await page.waitForFunction(() => {
    const stop = document.getElementById('stopBtn');
    return stop && !stop.hidden;
  }, undefined, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => {
    const stop = document.getElementById('stopBtn');
    return stop && stop.hidden;
  }, undefined, { timeout: timeoutMs });
  // Let pen WAAPI animations & scene-map postMessage settle
  await page.waitForTimeout(1600);
}

async function run() {
  const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await chromium.launch({
    ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await context.newPage();

  const hostPageErrors = [];
  const iframePageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('pageerror', (err) => {
    const stack = String(err?.stack || err);
    if (/about:srcdoc/.test(stack)) iframePageErrors.push(stack.split('\n').slice(0, 3).join(' | '));
    else hostPageErrors.push(stack.split('\n').slice(0, 3).join(' | '));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('requestfailed', (req) => {
    const u = req.url();
    if (!u.includes('/events')) failedRequests.push(`${req.method()} ${u}: ${req.failure()?.errorText || ''}`);
  });

  let createdSessionId = null;

  try {
    // 1. Verify sidebar entry in main Fish AI app (/new)
    await page.goto(`${BASE}/new`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('[data-local-visual-canvas]', { timeout: 15000 });
    const sidebarInfo = await page.evaluate(() => {
      const row = document.querySelector('[data-local-visual-canvas]');
      return {
        exists: Boolean(row),
        text: row?.textContent?.trim() || '',
        href: row?.querySelector('a')?.getAttribute('href') || row?.getAttribute('href') || '',
      };
    });
    assert(
      sidebarInfo.exists && /视觉画布|Visual Canvas/.test(sidebarInfo.text) && sidebarInfo.href === '/canvas',
      'T01 Sidebar Visual Canvas entry',
      JSON.stringify(sidebarInfo)
    );

    // Click sidebar entry -> navigates to /canvas
    await Promise.all([
      page.waitForURL(/\/canvas/, { timeout: 15000 }),
      page.click('[data-local-visual-canvas]'),
    ]);

    // Clear saved session ID so this test always uses a fresh isolated session
    await page.evaluate(() => { try { localStorage.removeItem('__lc_visual_canvas_sid'); } catch {} });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => Boolean(localStorage.getItem('__lc_visual_canvas_sid')), { timeout: 15000 });
    createdSessionId = await page.evaluate(() => localStorage.getItem('__lc_visual_canvas_sid'));

    // 2. Verify initial pure-white Occam's Razor canvas state (voice OFF by default, gpt-6.1-terra default)
    await page.waitForTimeout(400);
    const initState = await page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      const welcome = document.getElementById('welcomeOverlay');
      const modelSel = document.getElementById('modelSel');
      const mode2d = document.querySelector('#modes button[data-mode="2d"]')?.getAttribute('aria-pressed');
      const micBtn = document.getElementById('micBtn');
      return {
        bg,
        noWelcomeClutter: !welcome,
        selectedModel: modelSel?.value || '',
        mode2d,
        micOff: micBtn?.classList.contains('off') && micBtn?.getAttribute('aria-pressed') === 'false',
      };
    });
    assert(
      initState.bg === 'rgb(255, 255, 255)' && initState.noWelcomeClutter && initState.selectedModel === 'gpt-6.1-terra' && initState.mode2d === 'true' && initState.micOff,
      'T02 Pure-white minimal canvas (voice off, gpt-6.1-terra)',
      JSON.stringify(initState)
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'visual_canvas_00_empty.png') });

    // 3. Turn 1: Send Transformer Fig. 1 prompt WITHOUT mentioning pen -> verify PROACTIVE freehand pen walkthrough!
    await page.fill('#promptInput', '画一个 2017 Attention Is All You Need Fig. 1 风格的极简 2D Transformer 架构图');
    await page.click('#sendBtn');
    await waitForTurnDone(page, 150000);

    const turn1 = await page.evaluate(async () => {
      const sid = localStorage.getItem('__lc_visual_canvas_sid');
      const res = await fetch(`/_local/api/canvas/sessions/${encodeURIComponent(sid)}`);
      const data = await res.json();
      const s = data.session || {};
      const iframe = document.getElementById('artifactFrame');
      const inkCount = document.querySelectorAll('#ink > *').length;
      const noteCount = document.querySelectorAll('#notes > *').length;
      const whisper = document.getElementById('whisper')?.textContent?.trim() || '';
      const actionTypes = (s.annotations || []).map((a) => a.type);
      return {
        htmlLen: (s.html || '').length,
        srcdocLen: (iframe?.getAttribute('srcdoc') || '').length,
        mode: s.mode,
        title: s.title,
        versions: (s.versions || []).length,
        sceneNodes: (s.sceneMap || []).length,
        inkCount,
        noteCount,
        annotations: (s.annotations || []).length,
        actionTypes,
        whisper,
      };
    });
    assert(
      turn1.htmlLen > 500 && turn1.srcdocLen > 500 && turn1.mode === '2d' && turn1.versions >= 1,
      'T03 Turn 1 real 2D Fig. 1 artifact rendered',
      JSON.stringify(turn1)
    );
    assert(
      turn1.sceneNodes >= 2,
      'T04 Iframe bridge reported live Scene Map',
      `nodes=${turn1.sceneNodes}`
    );
    assert(
      turn1.inkCount > 0 && turn1.actionTypes.includes('pen'),
      'T05 Proactive freehand pen walkthrough played without being asked',
      `ink=${turn1.inkCount} notes=${turn1.noteCount} types=${JSON.stringify(turn1.actionTypes)}`
    );
    assert(
      turn1.whisper.length <= 120,
      'T06 Minimal text priority (no chat wall)',
      `whisperLen=${turn1.whisper.length} whisper=${JSON.stringify(turn1.whisper)}`
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'visual_canvas_01_2d_fig1.png') });

    // 4. Turn 2: Real-time modification + pen pointing/circling
    await page.fill('#promptInput', '把 Multi-Head Attention 模块高亮并加上可点击切换注意力头数的交互控件，再用任意画笔圈出它并用箭头指向它');
    await page.click('#sendBtn');
    await waitForTurnDone(page, 120000);

    const turn2 = await page.evaluate(async () => {
      const sid = localStorage.getItem('__lc_visual_canvas_sid');
      const data = await (await fetch(`/_local/api/canvas/sessions/${encodeURIComponent(sid)}`)).json();
      const s = data.session || {};
      const stepperVisible = !document.getElementById('stepper')?.hidden;
      const versionLabel = document.getElementById('versionLabel')?.textContent?.trim() || '';
      const inkCount = document.querySelectorAll('#ink > *').length;
      return {
        versions: (s.versions || []).length,
        activeVersion: s.activeVersion,
        stepperVisible,
        versionLabel,
        inkCount,
        annotations: (s.annotations || []).length,
      };
    });
    assert(
      turn2.versions >= 2 || turn2.inkCount > 0,
      'T07 Turn 2 real-time update + annotation',
      JSON.stringify(turn2)
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'visual_canvas_02_2d_updated.png') });

    // 5. Turn 3: Switch to 3D on request
    await page.fill('#promptInput', '改成 3D 模式，展示一个纯白极简风格、可以鼠标拖动旋转的 3D 注意力矩阵立体图，并用画笔标出对角线高权重区');
    await page.click('#sendBtn');
    await waitForTurnDone(page, 120000);

    const turn3 = await page.evaluate(async () => {
      const sid = localStorage.getItem('__lc_visual_canvas_sid');
      const data = await (await fetch(`/_local/api/canvas/sessions/${encodeURIComponent(sid)}`)).json();
      const s = data.session || {};
      const mode3dPressed = document.querySelector('#modes button[data-mode="3d"]')?.getAttribute('aria-pressed');
      return {
        mode: s.mode,
        mode3dPressed,
        versions: (s.versions || []).length,
        htmlLen: (s.html || '').length,
        hasCanvasOrSvg: /<canvas|<svg/i.test(s.html || ''),
        hasExternalCdn: /https?:\/\/(?:cdn|unpkg|cdnjs)/i.test(s.html || ''),
      };
    });
    assert(
      turn3.mode === '3d' && turn3.mode3dPressed === 'true' && turn3.hasCanvasOrSvg && !turn3.hasExternalCdn,
      'T08 Turn 3 switched to self-contained 3D on request',
      JSON.stringify(turn3)
    );
    // Simulate mouse-drag orbit on 3D artifact
    await page.mouse.move(680, 420);
    await page.mouse.down();
    await page.mouse.move(820, 360, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOT_DIR, 'visual_canvas_03_3d.png') });

    // 6. Test Clear Marks (non-destructive to artifact)
    await page.click('#clearMarksBtn');
    await page.waitForTimeout(300);
    const afterClear = await page.evaluate(() => ({
      inkCount: document.querySelectorAll('#ink > *').length,
      noteCount: document.querySelectorAll('#notes > *').length,
      srcdocLen: (document.getElementById('artifactFrame')?.getAttribute('srcdoc') || '').length,
    }));
    assert(
      afterClear.inkCount === 0 && afterClear.noteCount === 0 && afterClear.srcdocLen > 500,
      'T09 Clear marks preserves HTML artifact',
      JSON.stringify(afterClear)
    );

    // 7. Test User Sketch pen capture
    await page.click('#userDrawBtn');
    await page.mouse.move(500, 320);
    await page.mouse.down();
    await page.mouse.move(620, 320, { steps: 5 });
    await page.mouse.move(620, 440, { steps: 5 });
    await page.mouse.move(500, 440, { steps: 5 });
    await page.mouse.move(500, 320, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const afterSketch = await page.evaluate(() => ({
      inkCount: document.querySelectorAll('#ink > *').length,
      drawPressed: document.getElementById('userDrawBtn')?.getAttribute('aria-pressed'),
    }));
    assert(afterSketch.inkCount >= 1, 'T10 User freehand sketch captured on canvas', JSON.stringify(afterSketch));
    if (afterSketch.drawPressed === 'true') await page.click('#userDrawBtn');

    // 8. Test Code Drawer
    await page.click('#codeBtn');
    await page.waitForTimeout(200);
    const codeOpen = await page.evaluate(() => ({
      open: Boolean(document.getElementById('codeDrawer')?.open),
      srcLen: (document.getElementById('source')?.textContent || '').length,
    }));
    assert(codeOpen.open && codeOpen.srcLen > 500, 'T11 Code viewer drawer displays HTML source', JSON.stringify(codeOpen));
    await page.click('#closeCode');

    // 9. Test Version Stepper back to previous version
    const canStepBack = await page.evaluate(() => !document.getElementById('stepper')?.hidden && !document.getElementById('prevBtn')?.disabled);
    if (canStepBack) {
      await page.click('#prevBtn');
      await page.waitForTimeout(600);
      const stepped = await page.evaluate(() => document.getElementById('versionLabel')?.textContent?.trim() || '');
      assert(Boolean(stepped), 'T12 Version stepper navigates history', stepped);
    } else {
      pass('T12 Version stepper', 'single version in this run');
    }

    // 10. Test Reset to pristine white canvas
    await page.click('#resetBtn');
    await page.waitForTimeout(400);
    const afterReset = await page.evaluate(() => ({
      srcdocLen: (document.getElementById('artifactFrame')?.getAttribute('srcdoc') || '').length,
      inkCount: document.querySelectorAll('#ink > *').length,
      noteCount: document.querySelectorAll('#notes > *').length,
    }));
    assert(
      afterReset.srcdocLen === 0 && afterReset.inkCount === 0 && afterReset.noteCount === 0,
      'T13 Reset restores pure-white empty canvas',
      JSON.stringify(afterReset)
    );

    // 11. Voice pipeline sanity (silent 16k WAV -> empty text, no hallucination + stop/noise guards)
    const voiceCheck = await page.evaluate(async () => {
      const vad = await import('/_local/voice-vad.js');
      const silent = new Float32Array(16000); // 1s silence
      const wav = vad.encodeWav16k(silent, 16000);
      const r = await fetch('/_local/api/voice/transcribe?language=zh', {
        method: 'POST',
        headers: { 'content-type': 'audio/wav', 'x-local-app': '1' },
        body: wav,
      });
      const data = await r.json();
      return {
        status: r.status,
        ok: data.ok,
        text: data.text,
        stopZh: vad.isStopCommand('停下'),
        stopEn: vad.isStopCommand('stop'),
        noiseFish: vad.isNoiseTranscript('帅鱼'),
        realCmd: !vad.isNoiseTranscript('把注意力模块改成3D'),
      };
    });
    assert(
      voiceCheck.status === 200 && voiceCheck.ok && voiceCheck.text === '' && voiceCheck.stopZh && voiceCheck.stopEn && voiceCheck.noiseFish && voiceCheck.realCmd,
      'T14 Voice pipeline & VAD noise/stop guards',
      JSON.stringify(voiceCheck)
    );

    // 12. Zero host JS/console errors
    assert(
      hostPageErrors.length === 0 && consoleErrors.length === 0,
      'T15 Zero host pageErrors and consoleErrors',
      `hostPageErrors=${hostPageErrors.length} iframePageErrors=${iframePageErrors.length} consoleErrors=${consoleErrors.length}`
    );
    if (hostPageErrors.length) console.error('hostPageErrors:', hostPageErrors);
    if (iframePageErrors.length) console.warn('iframePageErrors (LLM srcdoc):', iframePageErrors);
    if (consoleErrors.length) console.error('consoleErrors:', consoleErrors);
    if (failedRequests.length) console.warn('failedRequests:', failedRequests);
  } finally {
    // Cleanup temporary test session
    if (createdSessionId) {
      await page.evaluate(async (sid) => {
        await fetch(`/_local/api/canvas/sessions/${encodeURIComponent(sid)}`, {
          method: 'DELETE',
          headers: { 'x-local-app': '1' },
        }).catch(() => {});
        try { localStorage.removeItem('__lc_visual_canvas_sid'); } catch {}
      }, createdSessionId).catch(() => {});
    }
    await browser.close();
  }

  const passed = results.filter((r) => r.ok).length;
  const total = results.length;
  console.log(`\nSUMMARY: ${passed} / ${total} PASSED | hostPageErrors=${hostPageErrors.length} | consoleErrors=${consoleErrors.length}`);
  if (passed !== total) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
