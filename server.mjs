// Local host for the Fish AI desktop/local client.
//   node server.mjs            -> http://localhost:3100
//   PORT=8080 node server.mjs
//   Or import { startServer } from './server.mjs' (used by electron/main.mjs with dynamic ports)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, startModelDiscovery } from './backend.mjs';
import { handleLocal, LOCAL_DIR, registerDesktopHooks } from './local.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = process.env.APP_DATA_DIR ? path.join(path.resolve(process.env.APP_DATA_DIR), 'logs') : path.join(ROOT, 'logs');
const PDFJS_DIR = path.join(ROOT, 'node_modules', 'unpdf', 'dist');
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const send = (res, code, type, body, extra = {}) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
};

const notFound = (res) => send(res, 404, 'text/plain; charset=utf-8', 'Not found');

async function serveFile(res, directory, name, { headers, headScript } = {}) {
  try {
    // Check both the requested path and the symlink target against the same root.
    const root = await fs.promises.realpath(directory);
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return notFound(res);
    const target = await fs.promises.realpath(file);
    if (!target.startsWith(root + path.sep)) return notFound(res);

    const type = CONTENT_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    let body = await fs.promises.readFile(target);
    if (headScript) body = body.toString('utf8').replace(/<\/head>/i, headScript + '$&');
    return send(res, 200, type, body, headers);
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'ENAMETOOLONG'].includes(err.code)) return notFound(res);
    console.error(err);
    return send(res, 500, 'text/plain; charset=utf-8', 'Internal server error');
  }
}

const serveSandbox = (res) => serveFile(res, ROOT, 'artifact-sandbox.html', {
  headers: { 'access-control-allow-origin': '*' },
});

export async function startServer({
  port = Number(process.env.PORT ?? 3100),
  sandboxPort = Number(process.env.SANDBOX_PORT ?? (port ? port + 1 : 0)),
  host = process.env.HOST || '127.0.0.1',
  desktopHooks = null,
} = {}) {
  if (desktopHooks) registerDesktopHooks(desktopHooks);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const apiLog = fs.createWriteStream(path.join(LOG_DIR, 'api-requests.log'), { flags: 'a' });

  // Start the cross-origin Artifacts preview before configuring the app.
  const sandboxServer = http.createServer((req, res) => serveSandbox(res));
  await new Promise((resolve, reject) => {
    sandboxServer.once('error', reject);
    sandboxServer.listen(sandboxPort, host, resolve);
  });
  const actualSandboxPort = sandboxServer.address().port;
  const SANDBOX_ORIGIN = `http://localhost:${actualSandboxPort}`;
  const headScript = `<script>window.__FISH_SANDBOX_ORIGIN__ = ${JSON.stringify(SANDBOX_ORIGIN)};</script>`;
  console.log(`Artifact sandbox at ${SANDBOX_ORIGIN}`);

  let ORIGIN = '';
  let LOCAL_GUARD = null;

  const mainServer = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, ORIGIN); } catch { return notFound(res); }
    const p = url.pathname;

    if (p === '/_artifact_sandbox' || p.startsWith('/_artifact_sandbox/')) return serveSandbox(res);
    if (p === '/favicon.ico') return serveFile(res, LOCAL_DIR, 'fish-icon.svg');
    if (p.startsWith('/_local/api/')) {
      return handleLocal(req, res, url, LOCAL_GUARD).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, 'application/json', JSON.stringify({ error: String(e.message || e) })); else res.end(); });
    }
    if (p.startsWith('/_local/')) {
      let name;
      try { name = decodeURIComponent(p.slice('/_local/'.length)); } catch { return notFound(res); }
      if (name.includes('\0') || name.includes('\\')) return notFound(res);
      if (name.startsWith('pdfjs/')) {
        const module = name.slice('pdfjs/'.length);
        if (module.includes('/') || !module.endsWith('.mjs')) return notFound(res);
        return serveFile(res, PDFJS_DIR, module);
      }
      return serveFile(res, LOCAL_DIR, name);
    }

    if (/^\/(api|v1)\//.test(p)) {
      apiLog.write(`${new Date().toISOString()} ${req.method} ${p}${url.search}\n`);
      try {
        if (await handle(req, res, url)) return;
      } catch (e) {
        console.error(e);
        return send(res, 500, 'application/json', JSON.stringify({ error: { message: String(e) } }));
      }
      apiLog.write(`   ^ UNHANDLED\n`);
      return send(res, 501, 'application/json', JSON.stringify({ error: { type: 'not_implemented', message: 'No local backend for ' + p } }));
    }

    if (p === '/code' || p.startsWith('/code/')) {
      res.writeHead(302, { location: '/new?mode=code' });
      return res.end();
    }
    if (path.extname(p)) return notFound(res);
    if (p === '/design' || p.startsWith('/design/') || p === '/artifacts/design') return serveFile(res, LOCAL_DIR, 'design.html');
    if (p === '/canvas' || p.startsWith('/canvas/')) return serveFile(res, LOCAL_DIR, 'canvas.html');
    if (p === '/customize' || p.startsWith('/customize/')) return serveFile(res, LOCAL_DIR, 'customize.html');
    if (p === '/' || p === '/new' || p === '/recents' || /^\/(chat|projects)(\/|$)/.test(p)) {
      return serveFile(res, LOCAL_DIR, 'app/index.html', { headScript });
    }
    return notFound(res);
  });

  await new Promise((resolve, reject) => {
    mainServer.once('error', reject);
    mainServer.listen(port, host, resolve);
  });
  const actualPort = mainServer.address().port;
  ORIGIN = `http://localhost:${actualPort}`;
  LOCAL_GUARD = {
    hosts: new Set([`localhost:${actualPort}`, `127.0.0.1:${actualPort}`]),
    origins: new Set([`http://localhost:${actualPort}`, `http://127.0.0.1:${actualPort}`]),
  };
  console.log(`Serving Fish AI at ${ORIGIN}`);

  // Discover upstream models in the background (never blocks startup; hourly refresh).
  startModelDiscovery();

  return {
    port: actualPort,
    sandboxPort: actualSandboxPort,
    origin: ORIGIN,
    sandboxOrigin: SANDBOX_ORIGIN,
    close: () => {
      mainServer.close();
      sandboxServer.close();
      apiLog.end();
    },
  };
}

// Auto-start when run directly (`node server.mjs` / `npm start`)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
