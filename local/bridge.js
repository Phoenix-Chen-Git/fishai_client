// Client-side bridge injected into the captured claude.ai shell:
// 1. Settings overlay, Get help -> author email, Tutorials customer guide
// 2. Unified Chat + Code Mode (manual toggle via the sidebar Chat | Code pills)
//    - Floating Code Mode bar (workspace picker, auto-run toggle, exit)
//    - Injects x-code-mode headers ONLY when Code Mode is manually enabled
//    - Live Allow / Allow-all / Deny approval cards for create_file / str_replace / bash
// 3. Sidebar Design entry + live bouncing Claude Sparkle indicator for background Design jobs
(() => {
  const SPARK_PATH = 'm19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z';
  const PALETTE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><circle cx="13.5" cy="6.5" r=".9" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".9" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".9" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".9" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-5-4.5-8.6-10-8.6Z"/></svg>';
  const STATIC_FISH_IMG = '<img src="/_local/fish-icon.svg" width="18" height="18" alt="" style="display:block;flex:none">';

  // Load our original Swimming Blue Fish sprite module (12-frame smooth wave animation)
  let fishModPromise = null;
  const loadFishMod = () => (fishModPromise ??= import('/_local/fish-sprite.js').catch(() => null));

  function mountSwimmingFish(el, size = 20, state = 'thinking') {
    if (!el || el.dataset.lcFish === `${state}:${size}`) return;
    el.dataset.lcFish = `${state}:${size}`;
    el.innerHTML = STATIC_FISH_IMG;
    loadFishMod().then((mod) => {
      const x = mod?.animations?.[state] || mod?.animations?.thinking;
      if (!x || !el.isConnected || el.dataset.lcFish !== `${state}:${size}`) return;
      const h = (x.height / x.width) * size;
      el.innerHTML = '';
      const box = document.createElement('span');
      box.className = '__lc_fish_anim';
      box.style.cssText = `position:relative;display:inline-block;overflow:hidden;user-select:none;flex:none;width:${size}px;height:${h}px;color:#2563eb`;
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
  }

  // Replace static Spark icons & ClaudeLogo lockup with our Blue Fish brand cleanly
  let cachedStaticFishPath = null;
  loadFishMod().then((mod) => {
    if (mod?.STATIC_FISH_PATH) { cachedStaticFishPath = mod.STATIC_FISH_PATH; rebrandLogos(); }
  });

  function rebrandLogos() {
    // 1. Replace static <svg data-cds="Spark"> (e.g., greeting icon on /new) with our Blue Fish silhouette
    if (cachedStaticFishPath) {
      document.querySelectorAll('svg[data-cds="Spark"]:not([data-lc-fished])').forEach((svg) => {
        svg.setAttribute('data-lc-fished', '1');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.innerHTML = `<path fill-rule="evenodd" d="${cachedStaticFishPath}"/>`;
      });
    }
    // 2. Replace sidebar <svg data-cds="ClaudeLogo"> with our Blue Fish + "Fish AI" lockup
    document.querySelectorAll('svg[data-cds="ClaudeLogo"]:not([data-lc-fished])').forEach((svg) => {
      svg.setAttribute('data-lc-fished', '1');
      svg.setAttribute('viewBox', '0 0 108 26');
      svg.setAttribute('aria-label', 'Fish AI');
      svg.style.width = 'auto';
      const fishPath = cachedStaticFishPath || '';
      svg.innerHTML =
        `<g transform="translate(0,1) scale(0.24)" fill="#2563eb"><path fill-rule="evenodd" d="${fishPath}"/></g>` +
        `<text x="29" y="18.5" fill="currentColor" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif" font-size="16.5" font-weight="650" letter-spacing="-0.02em">Fish AI</text>`;
    });
    // 3. Keep document title clean
    if (document.title.endsWith(' - Claude')) {
      document.title = document.title.replace(/ - Claude$/, ' - Fish AI');
    } else if (document.title === 'Claude') {
      document.title = 'Fish AI';
    }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Inject styles for Code Mode bar, Workspace picker, Approval toast, and Ocean Blue accents
  const style = document.createElement('style');
  style.textContent = `
    #__lc_code_bar{position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147482000;display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.95);color:#1f1e1d;border:1px solid rgba(37,99,235,.45);box-shadow:0 6px 22px rgba(0,0,0,.12);font:12.5px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;backdrop-filter:blur(8px);max-width:calc(100vw - 24px)}
    @media(prefers-color-scheme:dark){#__lc_code_bar{background:rgba(42,41,39,.95);color:#f0eee6;border-color:rgba(59,130,246,.55)}}
    #__lc_code_bar .dot{width:8px;height:8px;border-radius:50%;background:#2563eb;flex:none}
    #__lc_code_bar button{border:1px solid rgba(128,128,128,.3);background:transparent;color:inherit;border-radius:999px;padding:3px 9px;cursor:pointer;font:inherit}
    #__lc_code_bar button:hover{border-color:#2563eb}
    #__lc_code_bar .ws{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.85}
    #__lc_code_bar label{display:flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap}
    #__lc_approvals{position:fixed;right:18px;bottom:18px;z-index:2147482500;display:flex;flex-direction:column;gap:10px;max-width:min(440px,calc(100vw - 32px));font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .__lc_acard{background:#fff;color:#1f1e1d;border:1px solid rgba(37,99,235,.55);border-radius:14px;padding:12px 14px;box-shadow:0 12px 36px rgba(0,0,0,.22)}
    @media(prefers-color-scheme:dark){.__lc_acard{background:#2d2c2a;color:#f0eee6}}
    .__lc_acard pre{margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(128,128,128,.12);font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;max-height:170px;overflow:auto;white-space:pre-wrap;word-break:break-word}
    .__lc_acard .btns{display:flex;gap:8px;margin-top:8px}
    .__lc_acard button{padding:6px 11px;border-radius:8px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit;cursor:pointer;font:inherit}
    .__lc_acard button.ok{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:500}
    .__lc_acard button.no{color:#c62a2f}
    #__lc_wspick{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.45);display:grid;place-items:center;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    #__lc_wspick .box{width:min(540px,92vw);max-height:80vh;display:flex;flex-direction:column;gap:10px;background:#fff;color:#1f1e1d;border-radius:14px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.3)}
    @media(prefers-color-scheme:dark){#__lc_wspick .box{background:#2d2c2a;color:#f0eee6}}
    #__lc_wspick input{padding:8px 10px;border-radius:8px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit;font:inherit}
    #__lc_wspick .dirs{overflow:auto;flex:1;min-height:180px;max-height:46vh;border:1px solid rgba(128,128,128,.2);border-radius:8px;padding:6px}
    #__lc_wspick .drow{padding:6px 8px;border-radius:6px;cursor:pointer}
    #__lc_wspick .drow:hover{background:rgba(128,128,128,.15)}
    #__lc_wspick .foot{display:flex;gap:8px;align-items:center}
    #__lc_wspick button{padding:7px 13px;border-radius:8px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit;cursor:pointer;font:inherit}
    #__lc_wspick button.ok{background:#2563eb;border-color:#2563eb;color:#fff}
    #__lc_design_toast{position:fixed;right:18px;top:18px;z-index:2147482400;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;background:#fff;color:#1f1e1d;border:1px solid rgba(37,99,235,.5);box-shadow:0 10px 30px rgba(0,0,0,.18);font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}
    @media(prefers-color-scheme:dark){#__lc_design_toast{background:#2d2c2a;color:#f0eee6}}
    .__lc_code_active button[data-mode="code"]{background:rgba(37,99,235,.15)!important;color:#2563eb!important;font-weight:600!important;border-radius:999px!important}
    .__lc_code_active .df-pill-indicator{opacity:0!important}
  `;
  (document.head || document.documentElement).appendChild(style);

  // ---- App settings & Code Mode state (always defaults to Chat Mode until manually toggled!) ----
  let authorEmail = '';
  let workspace = '';
  let autoRun = false;
  let codeMode = new URLSearchParams(location.search).get('mode') === 'code';
  let approvalEs = null;
  const activeApprovalIds = new Set();

  const localApi = async (p, opts = {}) => {
    const r = await fetch('/_local/api' + p, {
      ...opts,
      headers: { 'content-type': 'application/json', 'x-local-app': '1', ...(opts.headers || {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };

  let promptedKey = false;
  const loadSettings = () =>
    localApi('/settings')
      .then((s) => {
        authorEmail = s.authorEmail || '';
        workspace = s.agent?.workspace || '';
        autoRun = Boolean(s.agent?.autoRun);
        renderCodeBar();
        if (!promptedKey && s.effective && !s.effective.hasToken) {
          promptedKey = true;
          setTimeout(() => overlay('/_local/settings.html'), 600);
        }
      })
      .catch(() => {});
  loadSettings();

  // ---- Patch window.fetch to attach Code Mode headers ONLY when Code Mode is manually ON ----
  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (codeMode && /\/chat_conversations\/[^/]+\/(retry_)?completion2?(\?|$)/.test(url)) {
        const nextInit = init ? { ...init } : {};
        const hdrs = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
        hdrs.set('x-code-mode', '1');
        hdrs.set('x-local-app', '1');
        hdrs.set('x-code-workspace', encodeURIComponent(workspace || ''));
        hdrs.set('x-code-autorun', autoRun ? '1' : '0');
        nextInit.headers = hdrs;
        return origFetch(input, nextInit);
      }
    } catch {}
    return origFetch.apply(this, arguments);
  };

  // ---- Code Mode UI bar + Workspace Picker + Approval Stream ----
  function syncApprovalStream() {
    if (!codeMode) {
      if (approvalEs) { approvalEs.close(); approvalEs = null; }
      document.getElementById('__lc_approvals')?.remove();
      activeApprovalIds.clear();
      return;
    }
    if (approvalEs) return;
    approvalEs = new EventSource('/_local/api/agent/approvals/stream');
    approvalEs.onmessage = (e) => {
      let ev; try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.type === 'approval') showApprovalCard(ev);
      else if (ev.type === 'approval_resolved') {
        activeApprovalIds.delete(ev.id);
        document.getElementById('__lc_apr_' + ev.id)?.remove();
      }
    };
  }

  function showApprovalCard(ev) {
    if (activeApprovalIds.has(ev.id)) return;
    activeApprovalIds.add(ev.id);
    let host = document.getElementById('__lc_approvals');
    if (!host) {
      host = document.createElement('div');
      host.id = '__lc_approvals';
      document.body.appendChild(host);
    }
    const detail = ev.name === 'bash'
      ? ev.input?.command || ''
      : ev.name === 'str_replace'
        ? `File: ${ev.input?.path || ''}\n--- old\n${ev.input?.old_str || ''}\n+++ new\n${ev.input?.new_str || ''}`
        : ev.name === 'create_file'
          ? `File: ${ev.input?.path || ''}\n${String(ev.input?.content || '').slice(0, 1200)}`
          : JSON.stringify(ev.input, null, 2);

    const card = document.createElement('div');
    card.id = '__lc_apr_' + ev.id;
    card.className = '__lc_acard';
    card.innerHTML = `
      <div><b>Code Agent wants to run <code>${esc(ev.name)}</code></b></div>
      <div style="font-size:11.5px;opacity:.75;margin-top:2px">${esc(ev.workspace || workspace)}</div>
      <pre>${esc(detail)}</pre>
      <div class="btns">
        <button class="ok" data-act="allow">Allow</button>
        <button data-act="all">Allow all this turn</button>
        <button class="no" data-act="deny">Deny</button>
      </div>
    `;
    card.addEventListener('click', async (e) => {
      const act = e.target.dataset?.act;
      if (!act) return;
      card.remove();
      activeApprovalIds.delete(ev.id);
      await localApi('/agent/approve', {
        method: 'POST',
        body: { id: ev.id, allow: act !== 'deny', allowAll: act === 'all' },
      }).catch(() => {});
    });
    host.appendChild(card);
  }

  function openWorkspacePicker() {
    document.getElementById('__lc_wspick')?.remove();
    const wrap = document.createElement('div');
    wrap.id = '__lc_wspick';
    wrap.innerHTML = `
      <div class="box">
        <div style="display:flex;justify-content:space-between;align-items:center"><b>Choose Code Mode workspace</b><button id="__lc_wsx">×</button></div>
        <input id="__lc_wsin" placeholder="/Users/you/project" value="${esc(workspace)}">
        <div class="dirs" id="__lc_wsdirs"></div>
        <div class="foot">
          <button class="ok" id="__lc_wsuse">Use this folder</button>
          <button id="__lc_wscancel">Cancel</button>
          <span id="__lc_wserr" style="color:#c62a2f;font-size:12.5px"></span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    const inp = wrap.querySelector('#__lc_wsin');
    const dirsEl = wrap.querySelector('#__lc_wsdirs');
    const errEl = wrap.querySelector('#__lc_wserr');
    const browse = async (p) => {
      try {
        const r = await localApi('/agent/dirs', { method: 'POST', body: { path: p } });
        inp.value = r.path;
        errEl.textContent = '';
        dirsEl.innerHTML = `<div class="drow" data-p="${esc(r.parent)}">⬆ ..</div>` +
          r.entries.map((n) => `<div class="drow" data-p="${esc(r.path + '/' + n)}">📁 ${esc(n)}</div>`).join('');
      } catch (e) { errEl.textContent = e.message; }
    };
    dirsEl.onclick = (e) => { const d = e.target.closest('.drow'); if (d) browse(d.dataset.p); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') browse(inp.value); });
    wrap.querySelector('#__lc_wsx').onclick = () => wrap.remove();
    wrap.querySelector('#__lc_wscancel').onclick = () => wrap.remove();
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.remove(); });
    wrap.querySelector('#__lc_wsuse').onclick = async () => {
      workspace = inp.value.trim();
      wrap.remove();
      renderCodeBar();
      await localApi('/settings', { method: 'PUT', body: { agent: { workspace } } }).catch(() => {});
    };
    browse(workspace || '');
  }

  function renderCodeBar() {
    document.documentElement.classList.toggle('__lc_code_active', codeMode);
    const existing = document.getElementById('__lc_code_bar');
    if (!codeMode) {
      existing?.remove();
      syncApprovalStream();
      return;
    }
    syncApprovalStream();
    let bar = existing;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = '__lc_code_bar';
      document.body.appendChild(bar);
    }
    const shortWs = workspace ? workspace.replace(/^.*\/([^/]+\/[^/]+)$/, '…/$1') : 'No folder selected';
    bar.innerHTML = `
      <span class="dot"></span>
      <b>Code Mode</b>
      <span class="ws" title="${esc(workspace || 'Pick a workspace folder')}">${esc(shortWs)}</span>
      <button id="__lc_pick_ws">Workspace…</button>
      <label><input type="checkbox" id="__lc_autorun" ${autoRun ? 'checked' : ''}> Auto-run</label>
      <button id="__lc_exit_code">Exit</button>
    `;
    bar.querySelector('#__lc_pick_ws').onclick = openWorkspacePicker;
    bar.querySelector('#__lc_autorun').onchange = (e) => {
      autoRun = Boolean(e.target.checked);
      localApi('/settings', { method: 'PUT', body: { agent: { autoRun } } }).catch(() => {});
    };
    bar.querySelector('#__lc_exit_code').onclick = () => setCodeMode(false);
  }

  function setCodeMode(on) {
    codeMode = Boolean(on);
    renderCodeBar();
    if (codeMode && !workspace) openWorkspacePicker();
  }

  // ---- Overlays (Settings, Tutorial) ----
  const closeOv = () => {
    document.getElementById('__local_overlay')?.remove();
    document.getElementById('__lc_wspick')?.remove();
    loadSettings();
  };
  const overlay = (src) => {
    document.getElementById('__local_overlay')?.remove();
    const d = document.createElement('div');
    d.id = '__local_overlay';
    d.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center';
    const f = document.createElement('iframe');
    f.src = src;
    f.style.cssText = 'width:min(920px,94vw);height:min(720px,90vh);border:0;border-radius:16px;background:#fff;box-shadow:0 20px 60px rgba(0,0,0,.35)';
    d.appendChild(f);
    d.addEventListener('mousedown', (e) => { if (e.target === d) closeOv(); });
    document.body.appendChild(d);
  };
  window.addEventListener('message', (e) => { if (e.data === 'close-overlay') closeOv(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.__synthetic) closeOv(); });
  const dismissMenu = () => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    ev.__synthetic = true;
    document.dispatchEvent(ev);
  };

  // ---- Global click interceptor (Settings, Get help, Tutorials, Chat|Code pills, Design) ----
  document.addEventListener('click', (e) => {
    const el = e.target.closest && e.target.closest(
      '[data-testid="user-menu-settings"],[data-testid="user-menu-help"],a[href*="resources/tutorials"],button[data-mode="code"],button[data-mode="chat"],a[href="/code"],a[href^="/code/"],a[href="/artifacts/design"],a[href="/customize"]'
    );
    if (!el) return;
    const mode = el.getAttribute('data-mode');
    if (mode === 'chat') {
      if (codeMode) setCodeMode(false);
      return; // let native Chat pill click also proceed
    }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const id = el.getAttribute('data-testid');
    const href = el.getAttribute('href') || '';
    if (mode === 'code' || /^\/code(\/|$)/.test(href)) {
      setCodeMode(!codeMode || mode !== 'code' ? true : false);
      return;
    }
    if (href === '/artifacts/design') { location.href = '/design'; return; }
    if (href === '/customize') { location.href = '/customize'; return; }
    dismissMenu();
    if (id === 'user-menu-settings') overlay('/_local/settings.html');
    else if (id === 'user-menu-help') {
      if (authorEmail) location.href = 'mailto:' + authorEmail + '?subject=' + encodeURIComponent('Help request');
      else overlay('/_local/settings.html#contact');
    } else {
      overlay('/_local/tutorial.html');
    }
  }, true);

  const settingsHash = () => {
    if (!location.hash.startsWith('#settings')) return;
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => overlay('/_local/settings.html'), 200);
  };
  window.addEventListener('hashchange', settingsHash);

  // ---- Sidebar Design entry + live Background Design indicator ----
  let bgRunning = false;
  const seenFinished = new Set();

  function syncDesignSidebarBadge() {
    const row = document.querySelector('[data-local-design]');
    if (!row) return;
    const icon = row.querySelector('[data-cds="Icon"]');
    if (icon) {
      if (bgRunning) {
        mountSwimmingFish(icon, 20, 'thinking');
      } else if (icon.dataset.lcFish || !icon.querySelector('svg')) {
        delete icon.dataset.lcFish;
        icon.innerHTML = PALETTE_SVG;
      }
    }
    let badge = row.querySelector('.__lc_dbadge');
    if (bgRunning) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = '__lc_dbadge';
        badge.style.cssText = 'margin-left:auto;font-size:11px;color:#2563eb;font-weight:500';
        badge.textContent = 'Designing…';
        (row.querySelector('a') || row).appendChild(badge);
      }
    } else badge?.remove();
  }

  function addDesign() {
    const a = document.querySelector('[data-testid="nav-pin-rows"] a[href="/artifacts"], a[href="/artifacts"]');
    if (!a || document.querySelector('[data-local-design]')) return;
    const row = a.closest('[data-row]') !== a ? a.closest('[data-row]') : a;
    const c = row.cloneNode(true);
    c.setAttribute('data-local-design', '1');
    const link = c.tagName === 'A' ? c : c.querySelector('a');
    if (link) {
      link.setAttribute('href', '/design');
      link.removeAttribute('aria-current');
      link.removeAttribute('data-active');
    }
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.trim() === 'Artifacts') n.nodeValue = 'Design';
    row.parentElement.insertBefore(c, row.nextSibling);
    (link || c).addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); location.href = '/design'; });
    syncDesignSidebarBadge();
  }

  async function pollDesignJobs() {
    if (document.hidden) return;
    try {
      const r = await localApi('/design/jobs');
      const wasRunning = bgRunning;
      bgRunning = Array.isArray(r.running) && r.running.length > 0;
      syncDesignSidebarBadge();
      if (wasRunning && !bgRunning && Array.isArray(r.recent) && r.recent[0]) {
        const fin = r.recent[0];
        const key = `${fin.designId}:${fin.finishedAt}`;
        if (!seenFinished.has(key)) {
          seenFinished.add(key);
          document.getElementById('__lc_design_toast')?.remove();
          const t = document.createElement('div');
          t.id = '__lc_design_toast';
          t.innerHTML = `${STATIC_FISH_IMG}<div><b>Design ready</b><div style="font-size:12px;opacity:.75">${esc(fin.title)} · Click to open</div></div>`;
          t.onclick = () => { location.href = '/design?id=' + encodeURIComponent(fin.designId); };
          document.body.appendChild(t);
          setTimeout(() => t.remove(), 8000);
        }
      }
    } catch {}
  }

  new MutationObserver(() => { addDesign(); rebrandLogos(); }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => {
    addDesign();
    rebrandLogos();
    settingsHash();
    if (codeMode) {
      history.replaceState(null, '', location.pathname);
      renderCodeBar();
    }
    pollDesignJobs();
    setInterval(pollDesignJobs, 3000);
  });
})();
