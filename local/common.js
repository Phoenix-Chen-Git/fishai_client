window.api = async (path, opts = {}) => {
  const r = await fetch('/_local/api' + path, { ...opts, headers: { 'content-type': 'application/json', 'x-local-app': '1', ...(opts.headers || {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
window.sse = async (path, body, onEvent, signal) => {
  const r = await fetch('/_local/api' + path, { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-local-app': '1' }, body: JSON.stringify(body) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || r.statusText); }
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n\n')) >= 0) { const raw = buf.slice(0, i); buf = buf.slice(i + 2); if (raw.startsWith('data:')) { try { onEvent(JSON.parse(raw.slice(5))); } catch {} } }
  }
};
window.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.getAppLang = () => {
  try { return localStorage.getItem('__lc_lang') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
};
window.setAppLang = (lang, notifyParent = true) => {
  const norm = lang === 'en' ? 'en' : 'zh';
  try { localStorage.setItem('__lc_lang', norm); } catch {}
  try { document.documentElement.lang = norm === 'zh' ? 'zh-CN' : 'en'; } catch {}
  if (notifyParent && parent !== window) {
    try { parent.postMessage({ type: 'lang-changed', lang: norm }, '*'); } catch {}
  }
  return norm;
};
window.t = (en, zh) => (window.getAppLang() === 'zh' ? zh : en);
try { document.documentElement.lang = window.getAppLang() === 'zh' ? 'zh-CN' : 'en'; } catch {}
window.toast = (t) => { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2600); };
window.closeOverlay = () => { if (parent !== window) parent.postMessage('close-overlay', '*'); else location.href = '/new'; };
// Swimming Blue Fish animated sprite strip (loaded from /_local/fish-sprite.js)
let __fishModulePromise = null;
window.loadFishSpriteModule = () => {
  if (!__fishModulePromise) {
    __fishModulePromise = import('/_local/fish-sprite.js').catch(() => null);
  }
  return __fishModulePromise;
};
window.mountFishSprite = window.mountFishLogo = (el, { size = 22, state = 'thinking', color = '#2563eb' } = {}) => {
  if (!el) return;
  if (el.dataset.spriteState === state && Number(el.dataset.spriteSize) === size) return;
  el.dataset.spriteState = state;
  el.dataset.spriteSize = String(size);
  window.loadFishSpriteModule().then((mod) => {
    const anims = mod?.animations;
    const x = anims && (anims[state] || anims.thinking);
    if (!x || !el.isConnected || el.dataset.spriteState !== state) return;
    const h = (x.height / x.width) * size;
    el.innerHTML = '';
    const box = document.createElement('span');
    box.style.cssText = `position:relative;display:inline-block;overflow:hidden;user-select:none;flex:none;width:${size}px;height:${h}px;color:${color}`;
    const strip = document.createElement('span');
    strip.style.cssText = 'position:absolute;left:0;right:0;top:0;display:block';
    strip.innerHTML = x.svg;
    const svg = strip.querySelector('svg');
    if (svg) svg.style.cssText = 'display:block;width:100%;height:auto;fill:currentColor';
    box.appendChild(strip);
    el.appendChild(box);
    const { frameCount, speed } = x;
    strip.animate(
      Array.from({ length: frameCount }, (_, i) => ({ transform: `translateY(-${(100 / frameCount) * i}%)` })),
      { duration: speed * frameCount, iterations: Infinity, easing: `steps(${frameCount}, jump-none)`, fill: 'forwards' }
    );
  });
};
window.openSettingsModal = (hash = '') => {
  document.getElementById('__sub_overlay')?.remove();
  const d = document.createElement('div');
  d.id = '__sub_overlay';
  d.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center';
  const f = document.createElement('iframe');
  f.src = '/_local/settings.html' + hash;
  f.style.cssText = 'width:min(920px,94vw);height:min(720px,90vh);border:0;border-radius:16px;background:#fff;box-shadow:0 20px 60px rgba(0,0,0,.35)';
  d.appendChild(f);
  d.addEventListener('mousedown', (e) => { if (e.target === d) d.remove(); });
  document.body.appendChild(d);
};
window.addEventListener('message', (e) => { if (e.data === 'close-overlay') document.getElementById('__sub_overlay')?.remove(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const sub = document.getElementById('__sub_overlay');
  if (sub) { sub.remove(); return; }
  if (parent !== window) window.closeOverlay();
});
