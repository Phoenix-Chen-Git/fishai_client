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
import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, screen, shell } from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Point all local data (keys, chats, projects, designs, uploads) at the OS userData folder BEFORE importing backend.
app.setName('Fish AI');
if (!process.env.APP_DATA_DIR) process.env.APP_DATA_DIR = path.join(app.getPath('userData'), 'data');

let serverHandle = null;
let mainWindow = null;
let quickWindow = null;
let snipWindow = null;
let activeSnipSource = null;
let activeSnipResolve = null;
let registeredShortcuts = {
  quickAsk: process.platform === 'darwin' ? 'Option+Space' : 'Alt+Space',
  screenshotAsk: process.platform === 'darwin' ? 'Option+Shift+S' : 'Alt+Shift+S',
};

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
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: thumbW, height: thumbH },
  });
  const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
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
      openConversationInMain,
      getQuickShortcuts: () => registeredShortcuts,
      getSnipSource: () => activeSnipSource,
      resolveSnip: (res) => { if (activeSnipResolve) activeSnipResolve(res); },
    },
  });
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
      if (quickWindow && !quickWindow.isDestroyed()) quickWindow.close();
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
    await createWindow().catch(handleStartupError);
    registerGlobalShortcuts();
  });
  app.on('activate', () => { if (!mainWindow) createWindow().catch(handleStartupError); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); });
  app.on('before-quit', () => { serverHandle?.close(); });
}
