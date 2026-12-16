// Electron desktop wrapper for the local Fish AI client.
// Run after `npm install -D electron electron-builder`:
//   npm run desktop
// Package installers:
//   npm run build:mac   /   npm run build:win
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, shell } from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Point all local data (keys, chats, projects, designs, uploads) at the OS userData folder BEFORE importing backend.
app.setName('Fish AI');
if (!process.env.APP_DATA_DIR) process.env.APP_DATA_DIR = path.join(app.getPath('userData'), 'data');

let serverHandle = null;
let mainWindow = null;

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
  mainWindow.on('closed', () => { mainWindow = null; });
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
  app.whenReady().then(() => createWindow().catch(handleStartupError));
  app.on('activate', () => { if (!mainWindow) createWindow().catch(handleStartupError); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { serverHandle?.close(); });
}
