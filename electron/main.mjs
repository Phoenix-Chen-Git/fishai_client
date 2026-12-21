// Electron desktop wrapper for the local Fish AI client.
// Run after `npm install -D electron electron-builder`:
//   npm run desktop
// Package installers:
//   npm run build:mac   /   npm run build:win
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, globalShortcut, powerSaveBlocker, screen, session, shell, systemPreferences } from 'electron';
import { createOverlayManager, getScreenSource } from './overlay-manager.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Point all local data (keys, chats, projects, designs, uploads) at the OS userData folder BEFORE importing backend.
app.setName('Fish AI');
if (!process.env.APP_DATA_DIR) process.env.APP_DATA_DIR = path.join(app.getPath('userData'), 'data');

let serverHandle = null;
let mainWindow = null;
let sleepBlockerId = null;
let quickWindow = null;
let desktopAgentWindow = null;
const overlayManager = createOverlayManager({
  getOrigin: () => serverHandle?.origin || '',
  getPreferredPoint: () => {
    const win = desktopAgentWindow;
    if (!win || win.isDestroyed() || !win.isVisible()) return null;
    const b = win.getBounds();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  },
});
let speechBubbleWindow = null;
let speechBubbleHeight = 84;
const SPEECH_BUBBLE_WIDTH = 264;
let speechBubbleReady = null;
let speechBubbleRequested = false;
const DESKTOP_AGENT_DEFAULT_SIZE = { width: 276, height: 320 };
const DESKTOP_AGENT_ORB_SIZE = 68;
let desktopAgentCollapsed = false;
let desktopAgentResizing = false;
let snipWindow = null;
let activeSnipSource = null;
let activeSnipResolve = null;
let registeredShortcuts = {
  quickAsk: process.platform === 'darwin' ? 'Option+Space' : 'Alt+Space',
  screenshotAsk: process.platform === 'darwin' ? 'Option+Shift+S' : 'Alt+Shift+S',
};

const isSleepBlocked = () => sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId);

function setPreventSleep(enabled) {
  if (enabled) {
    if (!isSleepBlocked()) sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  } else {
    if (isSleepBlocked()) powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
}

function formatAcceleratorLabel(acc) {
  if (process.platform === 'darwin') {
    return acc.replace(/CommandOrControl/g, '⌘').replace(/Alt/g, 'Option');
  }
  return acc.replace(/CommandOrControl/g, 'Ctrl');
}

async function captureRegionMac() {
  const tmpFile = path.join(os.tmpdir(), `fishai-snip-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);
  return new Promise((resolve) => {
    execFile('/usr/sbin/screencapture', ['-i', '-r', '-x', tmpFile], { timeout: 120000 }, (err) => {
      try {
        if (fs.existsSync(tmpFile)) {
          const buffer = fs.readFileSync(tmpFile);
          try { fs.unlinkSync(tmpFile); } catch {}
          if (buffer.length > 0) return resolve({ buffer });
        }
      } catch (readErr) {
        return resolve({ error: String(readErr?.message || readErr) });
      }
      if (err && err.killed) return resolve({ error: 'Screenshot timed out' });
      // When user presses Esc in screencapture -i, file is not created -> treat as clean cancel
      return resolve({ canceled: true });
    });
  });
}

async function captureRegionOverlay() {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const sf = display.scaleFactor || 1;
  const thumbW = Math.max(1, Math.round(display.bounds.width * sf));
  const thumbH = Math.max(1, Math.round(display.bounds.height * sf));
  const src = await getScreenSource(display, { width: thumbW, height: thumbH });
  if (!src || src.thumbnail.isEmpty()) {
    return { error: 'Could not capture screen (please check screen recording permission).' };
  }
  activeSnipSource = { dataUrl: src.thumbnail.toDataURL(), width: thumbW, height: thumbH };
  return new Promise((resolve) => {
    activeSnipResolve = (res) => {
      activeSnipResolve = null;
      activeSnipSource = null;
      if (snipWindow && !snipWindow.isDestroyed()) {
        try { snipWindow.close(); } catch {}
      }
      snipWindow = null;
      resolve(res || { canceled: true });
    };
    snipWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    snipWindow.setAlwaysOnTop(true, 'screen-saver');
    snipWindow.on('closed', () => {
      if (activeSnipResolve) activeSnipResolve({ canceled: true });
    });
    snipWindow.loadURL(`${serverHandle.origin}/_local/snip.html`).catch(() => {
      if (activeSnipResolve) activeSnipResolve({ canceled: true });
    });
  });
}

async function captureScreenRegion() {
  const wasQuickVis = Boolean(quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible());
  if (wasQuickVis) {
    quickWindow.hide();
    await new Promise((r) => setTimeout(r, 140));
  }
  let res;
  try {
    if (process.platform === 'darwin') {
      res = await captureRegionMac();
    } else {
      res = await captureRegionOverlay();
    }
  } catch (e) {
    res = { error: String(e?.message || e) };
  }
  if (wasQuickVis && quickWindow && !quickWindow.isDestroyed()) {
    quickWindow.show();
    quickWindow.focus();
  }
  return res;
}

async function ensureQuickWindow() {
  await ensureServer();
  if (quickWindow && !quickWindow.isDestroyed()) return quickWindow;
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const w = 680;
  const h = 500;
  const x = Math.round(display.workArea.x + (display.workArea.width - w) / 2);
  const y = Math.round(display.workArea.y + Math.min(96, Math.max(24, (display.workArea.height - h) * 0.25)));
  quickWindow = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    minWidth: 480,
    minHeight: 340,
    frame: false,
    transparent: true,
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: 'Fish AI Quick Ask',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  quickWindow.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  quickWindow.on('closed', () => { quickWindow = null; });
  await quickWindow.loadURL(`${serverHandle.origin}/_local/quick.html`);
  return quickWindow;
}

function positionQuickOnActiveDisplay(win) {
  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const [w, h] = win.getSize();
    const x = Math.round(display.workArea.x + (display.workArea.width - w) / 2);
    const y = Math.round(display.workArea.y + Math.min(96, Math.max(24, (display.workArea.height - h) * 0.25)));
    win.setPosition(x, y);
  } catch {}
}

async function openQuickWindow({ capture = false } = {}) {
  try {
    await ensureServer();
    if (capture) {
      const cap = await captureScreenRegion();
      if (cap && !cap.canceled && !cap.error) {
        const { saveBufferAsUpload } = await import('../backend.mjs');
        const { setPendingQuickScreenshot } = await import('../local.mjs');
        let buf = cap.buffer || null;
        if (!buf && cap.dataUrl) {
          const m = String(cap.dataUrl).match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
          if (m) buf = Buffer.from(m[1], 'base64');
        }
        if (buf && buf.length) {
          const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          setPendingQuickScreenshot(saveBufferAsUpload({ buffer: buf, fileName: `screenshot-${ts}.png`, mimeType: 'image/png' }));
        }
      } else if (cap?.canceled) {
        return;
      }
    }
    const win = await ensureQuickWindow();
    positionQuickOnActiveDisplay(win);
    win.show();
    win.focus();
  } catch (e) {
    console.error('[Fish AI] openQuickWindow failed:', e);
  }
}

async function toggleQuickWindow() {
  if (quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible() && quickWindow.isFocused()) {
    quickWindow.hide();
    return;
  }
  await openQuickWindow({ capture: false });
}

function hideQuickWindow() {
  if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide();
}

function desktopAgentBounds(workArea, right, top, size) {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);
  return {
    x: Math.max(workArea.x, Math.min(right, workArea.x + workArea.width) - width),
    y: Math.max(workArea.y, Math.min(top, workArea.y + workArea.height - height)),
    width,
    height,
  };
}

function keepDesktopAgentOnTop(win) {
  win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.setAlwaysOnTop(true, 'screen-saver', 1);
}

function positionSpeechBubble() {
  if (!speechBubbleWindow || speechBubbleWindow.isDestroyed() || !desktopAgentWindow || desktopAgentWindow.isDestroyed()) return;
  const anchor = desktopAgentWindow.getBounds();
  const { workArea } = screen.getDisplayMatching(anchor);
  let x = anchor.x - SPEECH_BUBBLE_WIDTH - 10;
  if (x < workArea.x + 8) x = anchor.x + anchor.width + 10;
  x = Math.max(workArea.x + 8, Math.min(x, workArea.x + workArea.width - SPEECH_BUBBLE_WIDTH - 8));
  const y = Math.max(workArea.y + 8, Math.min(anchor.y, workArea.y + workArea.height - speechBubbleHeight - 8));
  speechBubbleWindow.setBounds({
    x: Math.round(x), y: Math.round(y), width: SPEECH_BUBBLE_WIDTH, height: speechBubbleHeight,
  });
}

async function ensureSpeechBubbleWindow() {
  await ensureServer();
  if (speechBubbleWindow && !speechBubbleWindow.isDestroyed()) return speechBubbleReady;
  const win = speechBubbleWindow = new BrowserWindow({
    width: SPEECH_BUBBLE_WIDTH,
    height: speechBubbleHeight,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    focusable: false,
    skipTaskbar: true,
    hasShadow: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on('closed', () => {
    speechBubbleWindow = null;
    speechBubbleReady = null;
  });
  try {
    win.setContentProtection(true);
    keepDesktopAgentOnTop(win);
    // Replies can arrive in chunks while the first navigation is still pending.
    speechBubbleReady = win.loadURL(`${serverHandle.origin}/_local/speech-bubble.html?native=1`).then(() => win);
    return await speechBubbleReady;
  } catch (e) {
    if (!win.isDestroyed()) win.destroy();
    throw e;
  }
}

function pushSpeechBubbleEvent(payload) {
  if (!payload) return;
  const json = JSON.stringify(payload);
  const code = `(window.__onBubbleEvent ? window.__onBubbleEvent(${json}) : (window.__pendingBubbleEvents = window.__pendingBubbleEvents || []).push(${json}))`;
  const send = (win) => {
    if (win && !win.isDestroyed?.()) win.webContents?.executeJavaScript(code).catch(() => {});
  };
  if (speechBubbleReady) speechBubbleReady.then(send).catch(() => {});
  else send(speechBubbleWindow);
}

async function showSpeechBubble() {
  if (!desktopAgentWindow || desktopAgentWindow.isDestroyed() || !desktopAgentWindow.isVisible()) return;
  speechBubbleRequested = true;
  const win = await ensureSpeechBubbleWindow();
  if (!speechBubbleRequested || win.isDestroyed()) return;
  positionSpeechBubble();
  keepDesktopAgentOnTop(win);
  win.showInactive();
}

function resizeSpeechBubble(height) {
  speechBubbleHeight = Math.max(54, Math.min(240, Math.round(height)));
  positionSpeechBubble();
}

function hideSpeechBubble() {
  speechBubbleRequested = false;
  if (speechBubbleWindow && !speechBubbleWindow.isDestroyed()) speechBubbleWindow.hide();
}

function expectedDesktopAgentSize(collapsed = desktopAgentCollapsed) {
  return collapsed
    ? { width: DESKTOP_AGENT_ORB_SIZE, height: DESKTOP_AGENT_ORB_SIZE }
    : { ...DESKTOP_AGENT_DEFAULT_SIZE };
}

function applyDesktopAgentBounds(win, bounds) {
  if (!win || win.isDestroyed()) return;
  desktopAgentResizing = true;
  try {
    win.setResizable(true);
    win.setMinimumSize(bounds.width, bounds.height);
    win.setMaximumSize(bounds.width, bounds.height);
    win.setBounds(bounds, false);
    win.setContentSize(bounds.width, bounds.height, false);
    win.setResizable(false);
  } finally {
    desktopAgentResizing = false;
  }
}

function enforceDesktopAgentSize() {
  const win = desktopAgentWindow;
  if (!win || win.isDestroyed() || desktopAgentResizing) return;
  const want = expectedDesktopAgentSize();
  const b = win.getBounds();
  if (b.width === want.width && b.height === want.height) return;
  const { workArea } = screen.getDisplayMatching(b);
  applyDesktopAgentBounds(win, desktopAgentBounds(workArea, b.x + b.width, b.y, want));
  positionSpeechBubble();
}

async function ensureDesktopAgentWindow() {
  await ensureServer();
  if (desktopAgentWindow && !desktopAgentWindow.isDestroyed()) return desktopAgentWindow;
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const right = workArea.x + workArea.width - 20;
  const top = workArea.y + Math.round((workArea.height - DESKTOP_AGENT_DEFAULT_SIZE.height) / 2);
  const initBounds = desktopAgentBounds(workArea, right, top, DESKTOP_AGENT_DEFAULT_SIZE);
  desktopAgentWindow = new BrowserWindow({
    ...initBounds,
    minWidth: initBounds.width,
    minHeight: initBounds.height,
    maxWidth: initBounds.width,
    maxHeight: initBounds.height,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    fullscreenable: false,
    show: false,
    title: '帅鱼 · Handsome Fish',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const win = desktopAgentWindow;
  win.on('move', positionSpeechBubble);
  win.on('moved', enforceDesktopAgentSize);
  win.on('resize', () => { enforceDesktopAgentSize(); positionSpeechBubble(); });
  win.on('closed', () => {
    hideSpeechBubble();
    desktopAgentWindow = null;
    desktopAgentCollapsed = false;
  });
  try {
    keepDesktopAgentOnTop(win);
    win.setContentProtection(true);
    await win.loadURL(`${serverHandle.origin}/_local/desktop-agent.html`);
    applyDesktopAgentBounds(win, initBounds);
    return win;
  } catch (e) {
    if (!win.isDestroyed()) win.destroy();
    throw e;
  }
}

async function openDesktopAgentWindow() {
  const win = await ensureDesktopAgentWindow();
  enforceDesktopAgentSize();
  keepDesktopAgentOnTop(win);
  if (typeof win.showInactive === 'function') win.showInactive();
  else win.show();
  win.focus();
}

function hideDesktopAgentWindow() {
  hideSpeechBubble();
  if (desktopAgentWindow && !desktopAgentWindow.isDestroyed()) desktopAgentWindow.hide();
}

function setDesktopAgentCollapsed(collapsed) {
  const win = desktopAgentWindow;
  if (!win || win.isDestroyed()) return { ok: false, collapsed: desktopAgentCollapsed };
  const nextCollapsed = Boolean(collapsed);
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const size = expectedDesktopAgentSize(nextCollapsed);
  const bounds = desktopAgentBounds(workArea, b.x + b.width, b.y, size);
  desktopAgentCollapsed = nextCollapsed;
  win.setHasShadow?.(!nextCollapsed);
  applyDesktopAgentBounds(win, bounds);
  positionSpeechBubble();
  keepDesktopAgentOnTop(win);
  if (!nextCollapsed) win.focus();
  return { ok: true, collapsed: desktopAgentCollapsed, bounds: win.getBounds() };
}

function moveDesktopAgentWindow({ dx, dy }) {
  const win = desktopAgentWindow;
  if (!win || win.isDestroyed() || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const b = win.getBounds();
  const want = expectedDesktopAgentSize();
  applyDesktopAgentBounds(win, {
    x: Math.round(b.x + dx),
    y: Math.round(b.y + dy),
    width: want.width,
    height: want.height,
  });
  positionSpeechBubble();
}

async function openConversationInMain(convId = '') {
  hideQuickWindow();
  await ensureServer();
  const targetUrl = convId ? `${serverHandle.origin}/chat/${encodeURIComponent(convId)}` : `${serverHandle.origin}/new`;
  if (!mainWindow || mainWindow.isDestroyed()) {
    await createWindow();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    try { await mainWindow.loadURL(targetUrl); } catch {}
  }
}

function registerGlobalShortcuts() {
  globalShortcut.unregisterAll();
  const quickCandidates = ['Alt+Space', 'CommandOrControl+Shift+Space'];
  let quickAcc = null;
  for (const acc of quickCandidates) {
    try {
      if (globalShortcut.register(acc, () => { toggleQuickWindow(); })) {
        quickAcc = acc;
        break;
      }
    } catch {}
  }
  const snipCandidates = ['Alt+Shift+S', 'CommandOrControl+Shift+A'];
  let snipAcc = null;
  for (const acc of snipCandidates) {
    try {
      if (globalShortcut.register(acc, () => { openQuickWindow({ capture: true }); })) {
        snipAcc = acc;
        break;
      }
    } catch {}
  }
  try {
    const registered = globalShortcut.register('CommandOrControl+Shift+Escape', () => {
      import('../desktop-agent/index.mjs')
        .then(({ desktopAgent }) => desktopAgent.stopTask('shortcut'))
        .catch((e) => console.error('[Fish AI] Desktop emergency stop failed:', e));
    });
    if (!registered) console.warn('[Fish AI] Desktop emergency stop shortcut unavailable');
  } catch (e) {
    console.warn('[Fish AI] Could not register desktop emergency stop shortcut:', e);
  }
  registeredShortcuts = {
    quickAsk: quickAcc ? formatAcceleratorLabel(quickAcc) : formatAcceleratorLabel(quickCandidates[0]),
    screenshotAsk: snipAcc ? formatAcceleratorLabel(snipAcc) : formatAcceleratorLabel(snipCandidates[0]),
  };
  console.log(`[Fish AI] Global shortcuts: QuickAsk=${registeredShortcuts.quickAsk}, Screenshot=${registeredShortcuts.screenshotAsk}`);
}

async function pickNativeFolder({ defaultPath = '' } = {}) {
  const opts = {
    properties: ['openDirectory', 'createDirectory'],
    title: '选择工作目录 / Choose Workspace Folder',
  };
  if (defaultPath && defaultPath !== '__drives__' && fs.existsSync(defaultPath)) {
    opts.defaultPath = defaultPath;
  }
  const res = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths?.length) return '';
  return res.filePaths[0];
}

function quitAndInstallUpdate(installerPath) {
  // Microsoft Store Policy 10.2.2: Store-packaged builds must receive updates through Microsoft Store only.
  if (process.windowsStore) return;
  if (!installerPath || !fs.existsSync(installerPath)) return;
  if (!app.isPackaged) {
    shell.showItemInFolder(installerPath);
    return;
  }
  if (process.platform === 'darwin') {
    const guessedApp = path.resolve(process.execPath, '../../..');
    const targetApp = guessedApp.endsWith('.app') ? guessedApp : '/Applications/Fish AI.app';
    const scriptPath = path.join(os.tmpdir(), `fishai-update-${process.pid}.sh`);
    const script = `#!/usr/bin/env bash
set -e
PID="${process.pid}"
DMG="$1"
TARGET="$2"
for _ in $(seq 1 60); do
  kill -0 "$PID" 2>/dev/null || break
  sleep 0.25
done
xattr -cr "$DMG" 2>/dev/null || true
MNT=$(hdiutil attach -nobrowse "$DMG" | awk '/\\/Volumes\\//{print substr($0, index($0, "/Volumes/")); exit}')
if [ -n "$MNT" ] && [ -d "$MNT/Fish AI.app" ]; then
  STAGE="\${TARGET}.new"
  BAK="\${TARGET}.old"
  rm -rf "$STAGE" "$BAK"
  cp -R "$MNT/Fish AI.app" "$STAGE"
  hdiutil detach "$MNT" -quiet 2>/dev/null || true
  if [ -d "$TARGET" ]; then mv "$TARGET" "$BAK"; fi
  mv "$STAGE" "$TARGET"
  rm -rf "$BAK"
  xattr -cr "$TARGET" 2>/dev/null || true
  codesign --force --deep --sign - "$TARGET" 2>/dev/null || true
  open "$TARGET"
else
  [ -n "$MNT" ] && hdiutil detach "$MNT" -quiet 2>/dev/null || true
  open "$DMG"
fi
rm -f "$DMG" "$0" 2>/dev/null || true
`;
    fs.writeFileSync(scriptPath, script, { mode: 0o700 });
    const child = spawn('/bin/bash', [scriptPath, installerPath, targetApp], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    app.quit();
    return;
  }
  if (process.platform === 'win32') {
    const child = spawn(installerPath, [], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    app.quit();
    return;
  }
  shell.showItemInFolder(installerPath);
}

function configureSessionPermissions() {
  const allowed = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'display-capture', 'fullscreen']);
  const isAppUrl = (url) => Boolean(serverHandle?.origin && (url === serverHandle.origin || url?.startsWith(serverHandle.origin + '/')));
  const canGrant = (permission, url, details) => {
    if (!allowed.has(permission) || !isAppUrl(url)) return false;
    if (details?.securityOrigin && !isAppUrl(details.securityOrigin)) return false;
    // Voice only needs the microphone. Screen capture has its own permission.
    return permission !== 'media' || !(details?.mediaType === 'video' || details?.mediaTypes?.includes('video'));
  };

  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) =>
    canGrant(permission, requestingOrigin, details));
  session.defaultSession.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    const url = details?.requestingUrl || webContents?.getURL?.() || '';
    if (!canGrant(permission, url, details)) return callback(false);
    let granted = true;
    if (permission === 'media' && process.platform === 'darwin' && typeof systemPreferences?.askForMediaAccess === 'function') {
      try { granted = await systemPreferences.askForMediaAccess('microphone'); } catch {}
    }
    callback(Boolean(granted));
  });
}

async function ensureServer() {
  if (serverHandle) return serverHandle;
  const { startServer } = await import('../server.mjs');
  serverHandle = await startServer({
    port: 0,
    sandboxPort: 0,
    host: '127.0.0.1',
    desktopHooks: {
      pickFolder: pickNativeFolder,
      quitAndInstall: quitAndInstallUpdate,
      captureRegion: captureScreenRegion,
      openQuickWindow,
      hideQuickWindow,
      openDesktopAgentWindow,
      hideDesktopAgentWindow,
      setDesktopAgentCollapsed,
      moveDesktopAgentWindow,
      showSpeechBubble,
      resizeSpeechBubble,
      hideSpeechBubble,
      pushSpeechBubbleEvent,
      openConversationInMain,
      getQuickShortcuts: () => registeredShortcuts,
      getSnipSource: () => activeSnipSource,
      resolveSnip: (res) => { if (activeSnipResolve) activeSnipResolve(res); },
      captureScreen: (opts) => overlayManager.captureScreenForAgent(opts),
      getTargetDisplayId: () => {
        const display = overlayManager.getPreferredDisplay();
        return display ? String(display.id) : null;
      },
      ensureOverlays: () => overlayManager.ensureOverlays(),
      destroyOverlays: () => overlayManager.destroyOverlays(),
      pushOverlayEvent: (ev) => overlayManager.pushOverlayEvent(ev),
      getDisplays: () => overlayManager.getDisplays(),
      setPreventSleep,
      isSleepBlocked,
      minimizeMainWindow: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
      },
    },
  });
  configureSessionPermissions();
  return serverHandle;
}

async function createWindow() {
  await ensureServer();

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    title: 'Fish AI',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Open external links and mailto: in the user's native browser / mail app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(serverHandle.origin)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('mailto:') || (!url.startsWith(serverHandle.origin) && !url.startsWith(serverHandle.sandboxOrigin))) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  try {
    await mainWindow.loadURL(`${serverHandle.origin}/new`);
  } catch (err) {
    // Chromium fires ERR_ABORTED (-3) if the SPA triggers an in-flight redirect/reload during initial load.
    if (err?.errno !== -3 && err?.code !== 'ERR_ABORTED') throw err;
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (process.platform !== 'darwin') {
      // Overlay windows would otherwise keep window-all-closed from firing.
      overlayManager.destroyOverlays();
      if (quickWindow && !quickWindow.isDestroyed()) quickWindow.close();
      if (desktopAgentWindow && !desktopAgentWindow.isDestroyed()) desktopAgentWindow.destroy();
      if (speechBubbleWindow && !speechBubbleWindow.isDestroyed()) speechBubbleWindow.destroy();
    }
  });
}

function handleStartupError(err) {
  console.error('[Fish AI] Startup failed:', err);
  try {
    dialog.showErrorBox(
      'Fish AI 启动失败',
      String(err && (err.stack || err.message) || err)
    );
  } catch {}
  app.quit();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      createWindow().catch(handleStartupError);
    }
  });
  app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      try { app.dock?.setIcon(path.join(ROOT, 'build', 'icon.png')); } catch {}
    }
    setPreventSleep(true);
    await createWindow().catch(handleStartupError);
    registerGlobalShortcuts();
  });
  app.on('activate', () => { if (!mainWindow) createWindow().catch(handleStartupError); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => {
    setPreventSleep(false);
    globalShortcut.unregisterAll();
  });
  app.on('before-quit', () => {
    setPreventSleep(false);
    overlayManager.destroyOverlays();
    if (desktopAgentWindow && !desktopAgentWindow.isDestroyed()) desktopAgentWindow.destroy();
    if (speechBubbleWindow && !speechBubbleWindow.isDestroyed()) speechBubbleWindow.destroy();
    import('../desktop-agent/index.mjs').then((m) => m.desktopAgent.shutdown()).catch(() => {});
    serverHandle?.close();
  });
}
