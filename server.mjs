// Local host for the Fish AI desktop/local client. Zero runtime dependencies.
//   node server.mjs            -> http://localhost:3100
//   PORT=8080 node server.mjs
//   Or import { startServer } from './server.mjs' (used by electron/main.mjs with dynamic ports)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, ORG, startModelDiscovery } from './backend.mjs';
import { handleLocal, LOCAL_DIR, registerDesktopHooks } from './local.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = process.env.APP_DATA_DIR ? path.join(path.resolve(process.env.APP_DATA_DIR), 'logs') : path.join(ROOT, 'logs');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'resource-manifest.json'), 'utf8'));

// URL pathname -> { file, type }
const byPath = new Map();
for (const r of manifest) {
  if (r.status !== 'saved' || !r.file) continue;
  const u = new URL(r.url);
  byPath.set(u.pathname, { file: path.join(ROOT, r.file), type: r.contentType || 'application/octet-stream' });
}

const LOCAL_HOSTS = [
  'https://assets-proxy.anthropic.com', 'https://s-cdn.anthropic.com', 'https://api.anthropic.com',
  'https://a.claude.ai', 'https://browser-intake-us5-datadoghq.com',
];
const sandboxHtmlPath = path.join(ROOT, 'artifact-sandbox.html');
const appShellPath = path.join(LOCAL_DIR, 'app-shell.html');
const rawPageHtml = fs.readFileSync(fs.existsSync(appShellPath) ? appShellPath : path.join(ROOT, 'page.html'), 'utf8');

const GUARD = `<style>[data-testid="user-menu-language"],[data-testid="user-menu-plans"],[data-testid="user-menu-logout"],[data-cds-overlay] a[href="/logout"],a[href^="/upgrade"],button[data-testid*="upgrade"],a[href*="resources/courses"],[data-cds-overlay] a[href*="anthropic.com"],[data-cds-overlay] a[href*="support.claude.com"],[data-cds-overlay] a[href*="support.anthropic.com"],[data-cds-overlay] a[href="/third-party-notices.txt"],a[href="/third-party-notices.txt"]{display:none!important}:root,html.cds-root,[data-theme],[data-mode="light"]{--cds-clay:#2563eb!important;--cds-clay-emphasized:#1d4ed8!important;--cds-fill-brand:#2563eb!important;--cds-fill-brand-hover:#3b82f6!important;--cds-fill-brand-icon-only:#2563eb!important;--cds-hsl-clay:221 83% 53%!important;--cds-hsl-clay-emphasized:224 76% 48%!important;--_brand-clay:221 83% 53%!important;--_brand-clay-emphasized:224 76% 48%!important;--accent-brand:221 83% 53%!important;--brand-000:224 76% 48%!important;--brand-100:221 83% 53%!important;--brand-200:217 91% 60%!important}[data-mode="dark"]{--cds-clay:#3b82f6!important;--cds-clay-emphasized:#2563eb!important;--cds-fill-brand:#3b82f6!important;--cds-fill-brand-hover:#60a5fa!important;--cds-fill-brand-icon-only:#3b82f6!important;--cds-hsl-clay:217 91% 60%!important;--cds-hsl-clay-emphasized:221 83% 53%!important;--_brand-clay:217 91% 60%!important;--_brand-clay-emphasized:221 83% 53%!important;--accent-brand:217 91% 60%!important;--brand-000:221 83% 53%!important;--brand-100:217 91% 60%!important;--brand-200:213 94% 68%!important}[data-cds="Spark"]{color:#2563eb!important;fill:#2563eb!important}@media(prefers-color-scheme:dark){[data-cds="Spark"]{color:#3b82f6!important;fill:#3b82f6!important}}</style><script src="/_local/bridge.js"></script><script>(()=>{try{localStorage.setItem('spa:locale',JSON.stringify('en-US'));document.cookie='locale=en-US; Path=/; SameSite=Lax';}catch{}
const L=(u,d)=>{try{Promise.resolve(d&&d.text?d.text():d).then(t=>{if(typeof t==='string')navigator.sendBeacon('/api/v2/rum?local=1',t)})}catch{}};
const b=u=>/datadoghq\\.com/.test(String(u&&u.url||u));
const f=window.fetch;window.fetch=function(u,o){if(b(u)){L(u,o&&o.body);return Promise.resolve(new Response(null,{status:204}))}return f.apply(this,arguments)};
const s=navigator.sendBeacon&&navigator.sendBeacon.bind(navigator);if(s)navigator.sendBeacon=(u,d)=>{if(b(u)){L(u,d);return true}return s(u,d)};
const o=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){if(b(u)){arguments[1]='data:,'}return o.apply(this,arguments)};})();</script>`;

const send = (res, code, type, body, extra = {}) => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
};

export async function startServer({
  port = Number(process.env.PORT ?? 3100),
  sandboxPort = Number(process.env.SANDBOX_PORT ?? (port ? port + 1 : 0)),
  host = process.env.HOST || '127.0.0.1',
  desktopHooks = null,
} = {}) {
  if (desktopHooks) registerDesktopHooks(desktopHooks);
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const apiLog = fs.createWriteStream(path.join(LOG_DIR, 'api-requests.log'), { flags: 'a' });
  const rumLog = fs.createWriteStream(path.join(LOG_DIR, 'rum.log'), { flags: 'a' });
  const missLog = fs.createWriteStream(path.join(LOG_DIR, 'missing-assets.log'), { flags: 'a' });

  // 1. Start dedicated cross-origin local sandbox server for Artifacts live preview
  const sandboxServer = http.createServer((req, res) => {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    });
    res.end(fs.readFileSync(sandboxHtmlPath));
  });
  await new Promise((resolve, reject) => {
    sandboxServer.once('error', reject);
    sandboxServer.listen(sandboxPort, host, resolve);
  });
  const actualSandboxPort = sandboxServer.address().port;
  const SANDBOX_ORIGIN = `http://localhost:${actualSandboxPort}`;
  console.log(`Artifact sandbox at ${SANDBOX_ORIGIN}`);

  // 2. Main HTTP server (initialized once we know its actual bound port)
  let ORIGIN = '';
  let LOCAL_GUARD = null;
  let rewrite = (s) => s;
  let pageHtml = '';

  const mainServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, ORIGIN);
    const p = url.pathname;

    if (p === '/_artifact_sandbox' || p.startsWith('/_artifact_sandbox/')) {
      return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(sandboxHtmlPath), { 'access-control-allow-origin': '*' });
    }
    if (p === '/favicon.ico') {
      return send(res, 200, 'image/svg+xml', fs.readFileSync(path.join(LOCAL_DIR, 'fish-icon.svg')));
    }
    // Replace the native Spark animation sprite module with our original Swimming Blue Fish sprite module!
    if (p === '/claude-ai/v2/assets/v1/cf2613ee5-CJDePLXI.js') {
      return send(res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(path.join(LOCAL_DIR, 'fish-sprite.js')), { 'access-control-allow-origin': '*' });
    }
    // ---- app-level local features (settings, Design, Code agent) ----
    if (p.startsWith('/_local/api/')) {
      return handleLocal(req, res, url, LOCAL_GUARD).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, 'application/json', JSON.stringify({ error: String(e.message || e) })); else res.end(); });
    }
    if (p.startsWith('/_local/pdfjs/') && !p.includes('..')) {
      const f = path.join(ROOT, 'node_modules', 'unpdf', 'dist', path.basename(p));
      if (f.endsWith('.mjs') && fs.existsSync(f)) return send(res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(f));
      return send(res, 404, 'text/plain', 'not found');
    }
    if (p.startsWith('/_local/') && !p.includes('..')) {
      const f = path.join(LOCAL_DIR, path.basename(p));
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
      if (types[path.extname(f)] && fs.existsSync(f)) return send(res, 200, types[path.extname(f)], fs.readFileSync(f));
      return send(res, 404, 'text/plain', 'not found');
    }
    const dest = req.headers['sec-fetch-dest'];
    if (!dest || dest === 'document' || dest === 'iframe') {
      if (p === '/design' || p.startsWith('/design/') || p === '/artifacts/design') return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(LOCAL_DIR, 'design.html')));
      if (p === '/customize' || p.startsWith('/customize/')) return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(LOCAL_DIR, 'customize.html')));
      if (p === '/code' || p.startsWith('/code/')) {
        res.writeHead(302, { location: '/new?mode=code' });
        return res.end();
      }
    }
    if (p.startsWith('/i18n/') && p.endsWith('.json')) {
      return send(res, 200, 'application/json', '{}');
    }

    if (/^\/(api|edge-api|v1|claudeai-rpc)\//.test(p)) {
      apiLog.write(`${new Date().toISOString()} ${req.method} ${p}${url.search}\n`);
      try {
        if (/^\/api\/(event_logging|v2\/rum)/.test(p)) {
          if (p.startsWith('/api/v2/rum')) { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => rumLog.write(Buffer.concat(c).toString().slice(0, 4000) + '\n')); }
          else req.resume();
          return send(res, 204, 'text/plain', '');
        }
        if (await handle(req, res, url)) return;
      } catch (e) {
        console.error(e);
        return send(res, 500, 'application/json', JSON.stringify({ error: { message: String(e) } }));
      }
      apiLog.write(`   ^ UNHANDLED\n`);
      return send(res, 501, 'application/json', JSON.stringify({ error: { type: 'not_implemented', message: 'No local backend for ' + p } }));
    }

    const hit = byPath.get(p);
    if (hit && fs.existsSync(hit.file)) {
      let body = fs.readFileSync(hit.file);
      if (/javascript|css|json/.test(hit.type)) body = rewrite(body.toString('utf8'));
      return send(res, 200, hit.type, body, { 'access-control-allow-origin': '*' });
    }

    // Fallback: files fetched later into assets-extra/ (originals above always win).
    if (p.startsWith('/claude-ai/') && !p.includes('..')) {
      const f = path.join(ROOT, 'assets-extra', p);
      if (fs.existsSync(f)) {
        const types = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.wasm': 'application/wasm' };
        const type = types[path.extname(f)] || 'application/octet-stream';
        let body = fs.readFileSync(f);
        if (/javascript|css|json/.test(type)) body = rewrite(body.toString('utf8'));
        return send(res, 200, type, body, { 'access-control-allow-origin': '*' });
      }
    }

    if (/\.[a-z0-9]{2,5}$/i.test(p)) {
      missLog.write(`${new Date().toISOString()} ${req.method} ${p}\n`);
      return send(res, 404, 'text/plain', 'not captured');
    }

    if (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'document') {
      apiLog.write(`${new Date().toISOString()} ${req.method} ${p}${url.search} (dest=${req.headers['sec-fetch-dest']}, fell through)\n`);
      return send(res, 501, 'application/json', JSON.stringify({ error: { type: 'not_implemented', message: 'No local backend for ' + p } }));
    }

    send(res, 200, 'text/html; charset=utf-8', pageHtml, {
      'set-cookie': [`lastActiveOrg=${ORG}; Path=/; SameSite=Lax`, `sessionKeyLC=local-session; Path=/; SameSite=Lax`],
    });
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
  rewrite = (s) =>
    LOCAL_HOSTS.reduce((acc, h) => acc.split(h).join(ORIGIN), s)
      .split('https://www.claudeusercontent.com')
      .join(SANDBOX_ORIGIN);

  pageHtml = rewrite(rawPageHtml)
    .replace('lang="zh-Hans"', 'lang="en"')
    .replace(' data-cjk-order="zh-hans"', '')
    .replace(/\sdata-ion-entry-cache="[^"]*"/i, '')
    .replace(/\sdata-ion-served-at="[^"]*"/i, '')
    .replace(/<title[^>]*>[\s\S]*?<\/title>/i, '<title>Fish AI</title>')
    .replace(/<meta[^>]*property="og:site_name"[^>]*>/i, '<meta property="og:site_name" content="Fish AI">')
    .replace(/<link[^>]*rel="icon"[^>]*>/i, '<link rel="icon" type="image/svg+xml" href="/_local/fish-icon.svg">')
    .replace(/<link[^>]*rel="apple-touch-icon"[^>]*>/i, '<link rel="apple-touch-icon" href="/_local/fish-icon.svg">')
    .replace(/<head[^>]*>/, (m) => m + GUARD);

  console.log(`Serving capture at ${ORIGIN}`);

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
      apiLog.end(); rumLog.end(); missLog.end();
    },
  };
}

// Auto-start when run directly (`node server.mjs` / `npm start`)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
