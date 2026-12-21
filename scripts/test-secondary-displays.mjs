// Run with node scripts/test-secondary-displays.mjs. Leave the pointer stationary
// on a secondary display: the native helper posts a move at its restore point.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapNormToGlobal, mapShotToGlobal, parseCommandLine } from '../desktop-agent/commands.mjs';
import { createDesktopAgent } from '../desktop-agent/index.mjs';
import { runDesktopLoop } from '../desktop-agent/loop.mjs';
import { NativeBridge } from '../desktop-agent/native-bridge.mjs';
import { createVadDetector, encodeWav16k, isNoiseTranscript } from '../local/voice-vad.js';

const shapes = [
  // Name, Quartz bounds in points, screenshot dimensions in pixels.
  ['MacBook Retina', 0, 0, 1512, 982, 3024, 1964],
  ['Portrait 4K', 1512, -938, 1080, 1920, 576, 1024],
  ['Ultrawide', -3440, -458, 3440, 1440, 1024, 429],
  ['Standard 4:3', 0, 0, 1024, 768, 1024, 768],
  ['Narrow split pane', 1920, 0, 640, 1080, 607, 1024],
];

function frameFor([name, x, y, width, height, sw, sh], displayId = name) {
  return {
    ok: true, displayId, coordSpace: 'norm1000', base64: Buffer.from(name).toString('base64'),
    origin: { x, y }, displaySize: { width, height }, shotSize: { width: sw, height: sh },
  };
}

// Feed the real streaming command parser without a model, screen capture or OS input.
function modelReply(text) {
  const event = { type: 'content_block_delta', delta: { type: 'text_delta', text } };
  return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n');
}

const penStroke = 'pen 200 200 500 300 800 200 pink 4';

async function geometry() {
  // Older parsers may lack fill or text. A recognized command with bad arguments must fail.
  const examples = [
    penStroke,
    'fill 200 200 500 300 800 200 pink',
    'text 500 300 "Fish AI"',
  ].filter(line => {
    const op = line.split(' ')[0];
    if (op !== 'pen' && parseCommandLine(op)?.error === 'Unknown command: ' + op) {
      console.log(`[SKIP] ${op} mapping — command unavailable in this build`);
      return false;
    }
    const parsed = parseCommandLine(line);
    assert.equal(parsed?.op, op, parsed?.error || line);
    return true;
  });
  const commands = ['circle 500 500 125', 'box 250 125 500 250', ...examples, 'done "ok"'];
  for (const shape of shapes) {
    const [name, x, y, w, h, sw, sh] = shape;
    const grid = frameFor(shape);
    const pixels = { ...grid, coordSpace: 'pixels' };
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
      const expected = { x: x + u * w, y: y + v * h };
      const label = `${name} at (${u}, ${v})`;
      assert.deepEqual(mapNormToGlobal(u * 1000, v * 1000, grid), expected, label);
      assert.deepEqual(mapShotToGlobal(u * 1000, v * 1000, grid), expected, label);
      // First/last screenshot pixels represent centers half a pixel inside each edge.
      const p = mapShotToGlobal(u * (sw - 1), v * (sh - 1), pixels);
      assert.ok(Math.abs(p.x - expected.x - (0.5 - u) * w / sw) < 1e-9, label + ' pixel X');
      assert.ok(Math.abs(p.y - expected.y - (0.5 - v) * h / sh) < 1e-9, label + ' pixel Y');
    }

    const drawings = [];
    let terminal;
    const result = await runDesktopLoop({
      goal: 'Annotate the fixture', mode: 'guide', maxSteps: 1,
      captureScreen: async () => grid,
      stream: async () => modelReply(commands.join('\n')),
      overlay(event) {
        if (event.type === 'clear') drawings.length = 0;
        if (event.type === 'draw') drawings.push(event);
      },
      emit(event) { terminal = event; },
    });
    assert.equal(terminal?.type, 'done', terminal?.message || name);
    assert.equal(result?.drewSomething, true, name + ' drawing completion flag');
    assert.equal(drawings.length, 2 + examples.length, name);
    const [circle, box] = drawings;
    assert.deepEqual([circle.op, circle.x, circle.y, circle.r],
      ['circle', x + w / 2, y + h / 2, Math.min(w, h) / 8], name + ' circle radius and center');
    assert.deepEqual([box.op, box.x, box.y, box.w, box.h],
      ['box', x + w / 4, y + h / 8, w / 2, h / 4], name + ' box position and size');
    const expected = [
      { x: x + 0.2 * w, y: y + 0.2 * h },
      { x: x + 0.5 * w, y: y + 0.3 * h },
      { x: x + 0.8 * w, y: y + 0.2 * h },
    ];
    for (const [i, line] of examples.entries()) {
      const event = drawings[i + 2];
      const op = line.split(' ')[0];
      assert.equal(event.op, op, name);
      assert.equal(event.displayId, grid.displayId, name + ' ' + op + ' display');
      if (op === 'text') {
        assert.deepEqual({ x: event.x, y: event.y }, expected[1], name + ' text anchor');
        assert.equal(event.text, 'Fish AI', name + ' text content');
      } else {
        assert.deepEqual(event.points, expected, name + ' ' + op + ' vertices');
        assert.equal(event.color, 'pink', name + ' ' + op + ' color');
        if (op === 'pen') assert.equal(event.width, 4, name + ' pen width');
      }
    }
  }
  return `all five screen shapes, including ${examples.map(line => line.split(' ')[0]).join(', ')}`;
}

const sampleRate = 16000;
async function voice() {
  const quiet = new Float32Array(sampleRate);
  // Deterministic random signs keep the ambient RMS at 0.008 in every frame.
  let seed = 1;
  const ambient = Float32Array.from({ length: sampleRate * 2 }, () => {
    seed = seed * 16807 % 2147483647;
    return seed % 2 ? 0.008 : -0.008;
  });
  const click = ambient.slice(0, sampleRate * 0.04).map((v, i, samples) => v * 50 * Math.exp(-2 * i / samples.length));
  const tone = Float32Array.from({ length: sampleRate * 0.6 },
    (_, i) => 0.1 * Math.sin(2 * Math.PI * 450 * i / sampleRate));
  for (const [name, chunks, expected] of [
    ['silence', [quiet, quiet], 0],
    ['ambient RMS 0.008', [ambient], 0],
    ['40 ms keystrokes', [click, quiet, click, quiet, click], 0],
    ['positive control', [tone], 1],
  ]) {
    let starts = 0, utterances = 0;
    const vad = createVadDetector({
      sampleRate, onSpeechStart() { starts++; }, onUtterance() { utterances++; },
    });
    for (const chunk of [quiet, ...chunks, quiet]) vad.push(chunk);
    assert.equal(utterances, expected, name + ' utterances');
    assert.equal(starts, expected, name + ' speech starts');
    assert.equal(vad.speaking, false, name + ' left the detector active');
  }

  const blocked = ['帅鱼', '帅鱼。', 'Handsome Fish', 'Fish AI', '嗯', '谢谢观看', 'Thank you for watching', '...'];
  const allowed = ['停', '往下滚', '帅鱼打开浏览器', 'scroll down'];
  for (const stats of [undefined, { peakRms: 0.03, durationMs: 500, voicedRatio: 1 }]) {
    for (const text of blocked) assert.equal(isNoiseTranscript(text, stats), true, 'Leaked noise: ' + text);
    for (const text of allowed) assert.equal(isNoiseTranscript(text, stats), false, 'Lost command: ' + text);
  }

  const url = new URL('/_local/api/voice/transcribe', process.env.FISH_TEST_ORIGIN || 'http://localhost:3100');
  const wav = encodeWav16k(quiet.subarray(0, sampleRate / 2), sampleRate);
  assert.equal(wav.length, 44 + sampleRate);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', headers: { 'x-local-app': '1', 'content-type': 'audio/wav' },
      body: wav, redirect: 'error', signal: AbortSignal.timeout(65000),
    });
  } catch (error) {
    if (!['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH'].includes(error.cause?.code)) throw error;
    return `VAD and transcripts passed, optional WAV probe skipped (${url.origin} unreachable)`;
  }
  assert.ok(response.ok, 'Silent WAV returned HTTP ' + response.status);
  const result = await response.json();
  assert.equal(result.ok, true, result.error);
  assert.equal(typeof result.text, 'string');
  assert.doesNotMatch(result.text.normalize('NFKC').replace(/[\p{P}\p{S}\s]/gu, ''), /帅鱼|handsomefish|fishai/i);
  return 'VAD, transcripts and 0.5 s silent WAV';
}

class SkipTest extends Error {}

// NSScreen.main can follow keyboard focus. Use the Quartz primary display as
// the Y reference, in logical points, and verify the transform against Quartz.
const screenProbe = `
import AppKit
func id(_ s: NSScreen) -> CGDirectDisplayID {
  (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
}
let screens = NSScreen.screens
guard let primary = screens.first(where: { id($0) == CGMainDisplayID() && id($0) != 0 }) else {
  print("[]")
  exit(0)
}
func quartz(_ f: CGRect) -> CGRect {
  CGRect(x: f.minX, y: primary.frame.maxY - f.maxY, width: f.width, height: f.height)
}
func rect(_ r: CGRect) -> [String: CGFloat] {
  ["x": r.minX, "y": r.minY, "width": r.width, "height": r.height]
}
var result: [[String: Any]] = []
for s in screens {
  let bounds = quartz(s.frame)
  guard id(s) != 0, bounds == CGDisplayBounds(id(s)) else { exit(2) }
  result.append(["id": id(s), "primary": id(s) == CGMainDisplayID(),
                 "mirrored": CGDisplayIsInMirrorSet(id(s)) != 0,
                 "bounds": rect(bounds), "workArea": rect(quartz(s.visibleFrame))])
}
if let xs = ProcessInfo.processInfo.environment["FISH_PROBE_X"],
   let ys = ProcessInfo.processInfo.environment["FISH_PROBE_Y"],
   let x = Double(xs), let y = Double(ys) {
  let p = CGPoint(x: x, y: y)
  guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                kCGNullWindowID) as? [[String: Any]] else { exit(3) }
  for w in windows {
    guard let b = w[kCGWindowBounds as String] as? [String: Any],
          let r = CGRect(dictionaryRepresentation: b as CFDictionary), r.contains(p) else { continue }
    result.append(["pid": w[kCGWindowOwnerPID as String] ?? -1, "layer": w[kCGWindowLayer as String] ?? 0, "bounds": rect(r)])
    break
  }
}
print(String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self))
`;

function probe(point) {
  const env = { ...process.env };
  if (point) { env.FISH_PROBE_X = String(point.x); env.FISH_PROBE_Y = String(point.y); }
  else { delete env.FISH_PROBE_X; delete env.FISH_PROBE_Y; }
  const rows = JSON.parse(execFileSync('/usr/bin/swift', [
    '-module-cache-path', join(tmpdir(), 'fish-swift-cache'), '-e', screenProbe,
  ], { encoding: 'utf8', timeout: 60000, env }));
  const screens = rows.filter(s => s.id != null);
  if (screens.length < 2) throw new SkipTest('macOS reported fewer than two displays');
  const primary = screens.filter(s => s.primary || (s.bounds.x === 0 && s.bounds.y === 0));
  assert.ok(primary.length === 1 && primary[0].primary && !primary[0].mirrored &&
    primary[0].bounds.x === 0 && primary[0].bounds.y === 0, 'Ambiguous or mirrored primary');
  return { screens, front: rows.find(row => row.pid != null) };
}

function inside(b, { x, y, width = 0, height = 0 }) {
  return x > b.x && y > b.y && x + width < b.x + b.width && y + height < b.y + b.height;
}

function raisePid(pid) {
  if (!pid || pid <= 0) return;
  try {
    execFileSync('/usr/bin/osascript', [
      '-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`,
    ], { timeout: 5000, stdio: 'ignore' });
  } catch {}
}

function secondary(screens, cursor) {
  const main = screens.find(s => s.primary).bounds;
  const candidates = screens.filter(({ primary, mirrored, bounds: b }) =>
    primary === false && !mirrored && (b.x !== 0 || b.y !== 0) &&
    (b.x + b.width <= main.x || b.x >= main.x + main.width ||
     b.y + b.height <= main.y || b.y >= main.y + main.height));
  if (!candidates.length) throw new SkipTest('No unmirrored secondary display attached');
  // Never fall back to a center covered by a floating window.
  const unobstructed = candidates.filter(({ workArea: w }) => {
    const center = { x: Math.floor(w.x + w.width / 2), y: Math.floor(w.y + w.height / 2) };
    const { screens: current, front } = probe(center);
    assert.deepEqual(current, screens, 'Display layout changed');
    return !front || front.layer <= 0;
  });
  if (!unobstructed.length) throw new SkipTest('All secondary display centers are obstructed');
  const target = (cursor && unobstructed.find(({ bounds }) => inside(bounds, cursor))) || unobstructed[0];
  return target;
}

async function loadPlaywright() {
  try { return await import('playwright'); } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  // Use the same local npx fallback as test-modes-matrix, without installing anything.
  const root = join(homedir(), '.npm', '_npx');
  for (const dir of existsSync(root) ? readdirSync(root) : []) {
    const path = join(root, dir, 'node_modules/playwright/index.mjs');
    if (existsSync(path)) return import(path);
  }
  throw new Error('Playwright is unavailable');
}

async function liveScroll() {
  return runSecondaryScroll({
    maxWidth: 600, maxHeight: 500, distance: 360, minDown: 100,
    prepare: page => page.setContent('<!doctype html><title>Fish AI scroll test</title><body style="margin:0;height:4000px">Scroll test</body>'),
  });
}

async function liveAmazonScroll() {
  return runSecondaryScroll({
    maxWidth: 960, maxHeight: 720, distance: 480, minDown: 150,
    async prepare(page) {
      const url = 'https://www.amazon.com/s?k=The+Silmarillion+Tolkien';
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1500);
      const { challenge, height, viewport } = await page.evaluate(() => ({
        challenge: /validateCaptcha|Type the characters you see|Enter the characters you see|Robot Check/i
          .test([document.title, document.body.innerText, location.href].join('\n')) ||
          !!document.querySelector('form[action*="validateCaptcha"]'),
        height: document.documentElement.scrollHeight,
        viewport: window.innerHeight,
      }));
      if (challenge) throw new SkipTest('Amazon served a CAPTCHA or robot check. No input sent.');
      assert.ok(response?.ok(), 'Amazon search returned HTTP ' + response?.status());
      const finalUrl = new URL(page.url());
      assert.equal(finalUrl.origin, 'https://www.amazon.com', 'Amazon search redirected off site');
      assert.equal(finalUrl.searchParams.get('k'), 'The Silmarillion Tolkien', 'Unexpected Amazon search');
      assert.ok(height > viewport + 300, `Amazon search is too short to scroll (${height} vs ${viewport})`);
    },
  });
}

async function runSecondaryScroll({ maxWidth, maxHeight, distance, minDown, prepare }) {
  if (process.platform !== 'darwin') throw new SkipTest('macOS is required');
  const { screens } = probe();
  const native = new NativeBridge();
  const binary = fileURLToPath(new URL('../resources/bin/fish-native-mac', import.meta.url));
  assert.equal(native.resolveBinaryPath(), binary, 'Expected the repository fish-native-mac executable');
  let browser;
  let prevFrontPid = -1;
  try {
    const doctor = await native.doctor();
    assert.ok(doctor.ok, doctor.error || 'Native helper health check failed');
    if (!doctor.accessibility) throw new SkipTest('Native helper requires Accessibility permission');
    const original = doctor.cursor;
    const target = secondary(screens, original);
    const { workArea } = target;
    // Even dimensions keep the wheel point exactly at the center checked by secondary().
    const width = Math.min(maxWidth, 2 * Math.floor(workArea.width / 2) - 2);
    const height = Math.min(maxHeight, 2 * Math.floor(workArea.height / 2) - 2);
    const left = Math.floor(workArea.x + (workArea.width - width) / 2);
    const top = Math.floor(workArea.y + (workArea.height - height) / 2);
    const bounds = { x: left, y: top, width, height };
    const center = { x: left + width / 2, y: top + height / 2 };
    if (width < 600 || height < 500 || !inside(workArea, bounds) || !inside(target.bounds, bounds)) {
      throw new SkipTest('No safe placement for the test Chrome window');
    }
    assert.notDeepEqual(original, center, 'Cursor already at scroll target, cannot test restoration');

    async function readCursor() {
      const { ok, x, y } = await native.cursor();
      assert.ok(ok, 'Cannot read native cursor');
      return { x, y };
    }
    const { chromium } = await loadPlaywright();
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    prevFrontPid = Number(execFileSync('/usr/bin/swift', [
      '-e', 'import AppKit; print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)',
    ], { encoding: 'utf8', timeout: 10000 }).trim());
    assert.ok(prevFrontPid > 0, 'Cannot identify the application to restore');
    browser = await chromium.launch({
      headless: false, executablePath: existsSync(chrome) ? chrome : undefined,
      args: ['--no-startup-window', `--window-position=${left},${top}`, `--window-size=${width},${height}`],
    });
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(p => p.type === 'browser')?.id;
    assert.ok(pid, 'Could not identify the test Chrome process');
    const context = await browser.newContext({ viewport: null });
    const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
    assert.equal(browserContextIds.length, 1, 'Expected one isolated Chrome context');

    // Verify the only new window's placement before activating it or navigating.
    assert.deepEqual(secondary(probe().screens, await readCursor()), target, 'Display layout changed');
    const [page, { targetId }] = await Promise.all([
      context.waitForEvent('page', { timeout: 10000 }),
      cdp.send('Target.createTarget', {
        url: 'about:blank', browserContextId: browserContextIds[0], newWindow: true,
        left, top, width, height, background: true, focus: false,
      }),
    ]);
    const win = await cdp.send('Browser.getWindowForTarget', { targetId });
    assert.deepEqual(win.bounds, { left, top, width, height, windowState: 'normal' }, 'Chrome ignored secondary placement');
    assert.deepEqual(probe().screens, screens, 'Display layout changed');
    await page.bringToFront();
    raisePid(pid);
    await new Promise(r => setTimeout(r, 250));
    function verifyWindow() {
      const { screens: current, front } = probe(center);
      assert.deepEqual(current, screens, 'Display layout changed');
      assert.equal(front?.pid, pid, 'Test Chrome is not frontmost at the target');
      assert.equal(front.layer, 0, 'Test window is obstructed');
      assert.deepEqual(front.bounds, bounds, 'Test window moved or resized');
    }
    verifyWindow();
    await prepare(page);
    await page.waitForFunction(() => document.visibilityState === 'visible', null, { timeout: 5000 });
    const scrollY = () => page.evaluate(() => window.scrollY);
    const positions = [];
    for (const dy of [-distance, distance]) {
      verifyWindow();
      const before = await scrollY();
      assert.ok(dy < 0 ? before === 0 : before > minDown, 'Unexpected page position before scroll: ' + before);
      positions.push(before);
      const beforeCursor = await readCursor();
      const result = await native.scroll({ ...center, dx: 0, dy, restoreCursor: true });
      assert.ok(result.ok, result.error || 'Native scroll failed');
      const afterCursor = await readCursor();
      assert.ok(Math.hypot(afterCursor.x - beforeCursor.x, afterCursor.y - beforeCursor.y) <= 8,
        `Cursor was not restored: before=(${beforeCursor.x},${beforeCursor.y}) after=(${afterCursor.x},${afterCursor.y})`);
      await page.waitForFunction(({ dy, before, minDown }) => dy < 0 ? window.scrollY > minDown : window.scrollY < before - 100,
        { dy, before, minDown }, { timeout: 4000 });
    }
    positions.push(await scrollY());
    return `display ${target.id}, scrollY ${positions.join(' → ')}, cursor restored twice`;
  } finally {
    try { await browser?.close(); } finally {
      try { await native.stop(); } finally { raisePid(prevFrontPid); }
    }
  }
}

async function isolation() {
  const frames = [frameFor(shapes[0], '1'), frameFor(shapes[2], '2')];
  const displays = frames.map(({ displayId, origin, displaySize }) => ({
    id: Number(displayId), primary: displayId === '1', bounds: { ...origin, ...displaySize },
  }));
  const cursor = { x: 500, y: 500 };
  const captures = [], scrolls = [];
  const nativeBridge = Object.assign(new EventEmitter(), {
    isAvailable: () => true, start() {}, stop() {}, cancelAll() {},
    cursor: async () => ({ ok: true, ...cursor }),
    scroll: async command => { scrolls.push(command); return { ok: true }; },
  });
  let turns = 0, targetReads = 0;
  const replies = [
    'scroll 250 500 0 -360', 'scroll 750 500 0 360\ndone "ok"',
    penStroke + '\ndone "ok"', 'pen 200 400 800 400 blue 4\ndone "ok"',
  ];
  const agent = createDesktopAgent({
    nativeBridge,
    stream: async () => modelReply(replies[turns++]),
  });
  agent.configure({
    getDisplays: () => displays,
    getTargetDisplayId() { targetReads++; return '2'; },
    captureScreen({ displayId } = {}) {
      // Like the overlay manager, an omitted target falls back to the cursor's screen.
      const frame = frames.find(f => f.displayId === String(displayId)) || frames[0];
      captures.push({ displayId, x: frame.origin.x });
      return { ...frame, cursor };
    },
  });
  async function task(goal) {
    const previousReads = targetReads;
    const client = new EventEmitter();
    client.headersSent = true;
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    client.write = line => {
      const event = JSON.parse(line.slice('data: '.length));
      if (['done', 'error', 'interrupted'].includes(event.type)) finish(event);
    };
    const unsubscribe = agent.addEventClient(client);
    const timer = setTimeout(() => finish({ type: 'timeout' }), 5000);
    try {
      const { taskId } = agent.startTask({ goal, mode: 'drive', preventSleep: false, restoreCursor: true, maxSteps: 2 });
      const terminal = await done;
      assert.equal(terminal.type, 'done', terminal.message || goal);
      assert.equal(terminal.taskId, taskId);
      assert.ok(targetReads > previousReads, 'Target display hook ignored for ' + goal);
    } finally {
      clearTimeout(timer);
      unsubscribe();
    }
  }
  try {
    await task('Inspect both parts of the document');
    const planned = scrolls.splice(0);
    await task('往下滚');
    assert.equal(turns, 2, 'Instant scroll must bypass the planner');
    assert.deepEqual(captures, [{ displayId: '2', x: -3440 }, { displayId: '2', x: -3440 }]);
    assert.equal(planned.length, 2);
    assert.equal(scrolls.length, 1);
    for (const action of [...planned, ...scrolls]) {
      assert.ok(action.x < 0 && inside(displays[1].bounds, action), 'Scroll escaped the ultrawide');
      assert.equal(action.restoreCursor, true);
    }
    assert.ok(scrolls[0].dy < 0, 'Instant command did not scroll down');

    // Observe the real agent's overlay stream without creating any OS windows.
    const ink = [];
    const client = new EventEmitter();
    client.headersSent = true;
    client.write = line => {
      if (!line.startsWith('data: ')) return;
      const event = JSON.parse(line.slice('data: '.length));
      if (event.type === 'clear') ink.length = 0;
      if (event.type === 'draw') ink.push([event.displayId, event.op, event.color]);
      if (event.type === 'cursor_hide') client.emit('cursor_hide');
    };
    const unsubscribe = agent.addOverlayClient(client);
    try {
      await task('Draw a pink stroke');
      assert.deepEqual(ink, [['2', 'pen', 'pink']], 'Completion erased the drawing');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Drawing cursor did not hide')), 5000);
        client.once('cursor_hide', () => { clearTimeout(timer); resolve(); });
      });
      assert.deepEqual(ink, [['2', 'pen', 'pink']], 'Hiding the cursor erased the drawing');
      await task('Continue drawing with a blue stroke');
      assert.deepEqual(ink, [['2', 'pen', 'pink'], ['2', 'pen', 'blue']], 'Follow-up lost previous ink');
      agent.clearOverlay();
      assert.deepEqual(ink, [], 'Explicit clear left drawings behind');
    } finally {
      unsubscribe();
    }
    return 'planner and instant scrolls, persistent drawings and explicit clear on display 2';
  } finally {
    await agent.shutdown();
  }
}

const tests = [
  ['Geometry and annotation mapping', geometry],
  ['Noise and hallucination guard', voice],
  ['Live secondary-screen wheel', liveScroll],
  ['Live secondary-screen Amazon scroll', liveAmazonScroll],
  ['Desktop targeting isolation', isolation],
];
let passed = 0, skipped = 0;
for (const [name, test] of tests) {
  try {
    console.log(`[PASS] ${name} — ${await test()}`);
    passed++;
  } catch (error) {
    if (error instanceof SkipTest) {
      console.log(`[SKIP] ${name} — ${error.message}`);
      skipped++;
    } else {
      console.error(`[FAIL] ${name} — ${error.message}`);
    }
  }
}
const failed = tests.length - passed - skipped;
console.log(`[${failed ? 'FAIL' : skipped ? 'SKIP' : 'PASS'}] Summary — ${passed}/${tests.length} checks passed, ${skipped} skipped`);
process.exitCode = failed ? 1 : 0;
