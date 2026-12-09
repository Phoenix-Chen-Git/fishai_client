// Electron desktop wrapper for the local Fish AI client.
// Run after `npm install -D electron electron-builder`:
//   npm run desktop
// Package installers:
//   npm run build:mac   /   npm run build:win
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, shell } from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Point all local data (keys, chats, projects, designs, uploads) at the OS userData folder BEFORE importing backend.
app.setName('Fish AI');
process.env.APP_DATA_DIR = path.join(app.getPath('userData'), 'data');

let serverHandle = null;
let mainWindow = null;

async function ensureServer() {
  if (serverHandle) return serverHandle;
  const { startServer } = await import('../server.mjs');
  serverHandle = await startServer({ port: 0, sandboxPort: 0, host: '127.0.0.1' });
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
