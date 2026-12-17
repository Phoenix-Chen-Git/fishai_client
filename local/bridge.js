// Client-side bridge injected into the captured claude.ai shell:
// 1. Settings overlay, Get help -> author email, Tutorials customer guide
// 2. Unified 3-Mode Workspace (Chat [default, agentic without working dir] | Work [local folder + SDK] | Design [kind selector + live Artifacts preview])
//    - 3-way segmented mode switcher in the top-left sidebar (对话 | 工作 | 设计)
//    - Chat mode: full agentic web_search + web_fetch + artifacts + parallel Fish School sub-agents, zero folder setup
//    - Work mode: integrated Folder selector inside composer + expandable Folders & Sessions tree + live approvals
//    - Design mode: integrated Design Kind selector inside composer + native image/PDF/Word uploads + live Artifacts preview
(() => {
  const PALETTE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><circle cx="13.5" cy="6.5" r=".9" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".9" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".9" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".9" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-5-4.5-8.6-10-8.6Z"/></svg>';
  const USAGE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>';
  const CAMERA_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M14.5 4h-5L7.5 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.5l-2-3Z"/><circle cx="12" cy="13" r="3.2"/></svg>';
  const GLOBE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/></svg>';
  const FOLDER_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex:none"><path d="M1.75 4.25A1.5 1.5 0 0 1 3.25 2.75h2.7a1.5 1.5 0 0 1 1.12.5l.86.98a.75.75 0 0 0 .56.25h4.26a1.5 1.5 0 0 1 1.5 1.5v5.77a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5V4.25Z"/></svg>';
  const CHEV_SVG = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex:none;opacity:.65"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
  const CHEV_RIGHT_SVG = '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex:none"><path d="M4.5 2.75 7.75 6 4.5 9.25"/></svg>';
  const PLUS_SVG = '<svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" style="display:block"><path d="M7 2.5v9M2.5 7h9"/></svg>';
  const STAR_OUTLINE_SVG = '<svg viewBox="0 0 16 16" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" style="display:block"><path d="m8 1.9 1.85 3.75 4.15.6-3 2.93.71 4.13L8 11.35l-3.71 1.96.71-4.13-3-2.93 4.15-.6L8 1.9Z"/></svg>';
  const STAR_FILLED_SVG = '<svg viewBox="0 0 16 16" width="12.5" height="12.5" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" style="display:block"><path d="m8 1.9 1.85 3.75 4.15.6-3 2.93.71 4.13L8 11.35l-3.71 1.96.71-4.13-3-2.93 4.15-.6L8 1.9Z"/></svg>';
  const PENCIL_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M11.3 2.3a1.6 1.6 0 0 1 2.26 2.26L5.5 12.62 2.2 13.5l.88-3.3L11.3 2.3Z"/></svg>';
  const TRASH_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M2.8 4.4h10.4M6 4.4V3.1c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9v1.3M4.2 4.4l.6 8.3c.05.6.55 1.1 1.15 1.1h4.1c.6 0 1.1-.5 1.15-1.1l.6-8.3"/></svg>';
  // School of fish (鱼群) icon for Sub-agents (swims smoothly when .swimming is applied!)
  const AGENT_SVG = '<svg class="fs-school" viewBox="0 0 24 18" width="18" height="14" fill="currentColor" style="display:block;flex:none;overflow:visible"><path class="f1" d="M22.8 9c-1.5-2-4-3.1-6.5-2.8-1.3.15-2.4.85-3.2 1.75L10.9 6.3v5.4l2.2-1.65c.8.9 1.9 1.6 3.2 1.75 2.5.3 5-.8 6.5-2.8Zm-3.35-.35a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5Z"/><path class="f2" opacity=".82" d="M12.5 3.6c-1.1-1.45-2.9-2.25-4.7-2-.95.1-1.75.6-2.35 1.25L3.8 1.65v3.9l1.65-1.2c.6.65 1.4 1.15 2.35 1.25 1.8.25 3.6-.55 4.7-2Z"/><path class="f3" opacity=".64" d="M10.4 14.3c-1.05-1.4-2.75-2.15-4.45-1.9-.9.1-1.65.58-2.2 1.2L2.2 12.45v3.7l1.55-1.15c.55.62 1.3 1.1 2.2 1.2 1.7.25 3.4-.5 4.45-1.9Z"/></svg>';
  const STATIC_FISH_IMG = '<img src="/_local/fish-icon.svg" width="18" height="18" alt="" style="display:block;flex:none">';
  // Festive Santa hat SVG fitted precisely to the Fish's forehead in 0..100 coordinate space
  const SANTA_HAT_SVG =
    '<g class="lc-xmas-hat" pointer-events="none">' +
      '<path class="xh-red" d="M 56 29 C 56 14, 65 5, 76 7 C 81 8, 84 18, 83 34 C 75 29, 65 27, 56 29 Z" fill="#dc2626"/>' +
      '<path class="xh-dark" d="M 67 6 C 57 4, 47 8, 42 15 C 48 16, 53 19, 57 25 C 58 17, 62 11, 67 6 Z" fill="#b91c1c"/>' +
      '<path class="xh-hi" d="M 60 22 C 63 13, 69 9, 75 10 C 70 11, 65 16, 63 23 Z" fill="#ef4444" opacity=".65"/>' +
      '<path class="xh-fur" d="M 53 28 C 62 24, 75 27, 85 34 C 87 36, 85 40, 81 39 C 73 34, 62 31, 54 33 C 50.5 33.5, 50 29.2, 53 28 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>' +
      '<circle class="xh-fur" cx="42" cy="15.5" r="5.3" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.3"/>' +
    '</g>';

  // Fixed seasonal Christmas theme (Santa hat on Fish + gentle screen snowfall)
  const xmasMode = true;
  try {
    document.documentElement.dataset.theme = 'christmas';
    document.documentElement.dataset.xmas = '1';
  } catch {}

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

  // ---- Bilingual UI Language (中文 / English) ----
  let appLang = (() => {
    try { return localStorage.getItem('__lc_lang') === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
  })();
  try { document.documentElement.lang = appLang === 'zh' ? 'zh-CN' : 'en'; } catch {}
  const L = (en, zh) => (appLang === 'zh' ? zh : en);

  const UI_ZH = {
    'Chat': '对话',
    'Work': '工作',
    'Code': '工作',
    'New': '新对话',
    'New chat': '新对话',
    'Search': '搜索',
    'Projects': '项目',
    'Design': '设计',
    'Artifacts': '作品',
    'Customize': '自定义',
    'Usage': '用量',
    'Chats': '对话',
    'Recents': '最近',
    'Starred': '收藏',
    'Settings': '设置',
    'Get help': '获取帮助',
    'Learn more': '了解更多',
    'Language': '语言',
    'Announcements': '公告栏',
    'Tutorials': '使用教程',
    'Effort': '思考深度',
    'More models': '更多模型',
    'Low': '低',
    'Medium': '中',
    'High': '高',
    'Max': '最高',
    'Balanced for everyday tasks': '日常任务均衡之选',
    'Most capable for complex work': '复杂任务最强能力',
    'Fastest for quick answers': '快速响应轻量任务',
    'Latest Fable model': '最新 Fable 模型',
    'Extended thinking': '深度思考',
    'Web search': '联网搜索',
    'Add files or photos': '上传文件、图片或视频',
    'Upload a file': '上传文件或视频',
    'Add from Google Drive': '从 Google Drive 添加',
    'Add from GitHub': '从 GitHub 添加',
    'Use a style': '切换风格',
    'Incognito': '无痕模式',
    "You're here!": '你好！',
    'You’re here!': '你好！',
    'How can I help you today?': '今天有什么可以帮你？',
    'Type / for skills': '输入 / 调用技能，或直接提问…',
    'Reply...': '输入消息…',
    'Reply to Claude...': '输入消息…',
    'Message Claude...': '输入消息…',
    'Write your prompt to Claude': '向 Fish AI 发送消息',
    'Claude is AI and can make mistakes.': 'Fish AI 为人工智能助手，回复仅供参考。',
    'Please double-check responses.': '请核实重要信息。',
    'Claude is AI and can make mistakes. Please double-check responses.': 'Fish AI 为人工智能助手，回复内容仅供参考，请核实重要信息。',
    'Claude can make mistakes. Please double-check responses.': 'Fish AI 为人工智能助手，回复内容仅供参考，请核实重要信息。',
    'Unified Relay': '统一中转',
    'Rename': '重命名',
    'Delete': '删除',
    'Star': '收藏',
    'Unstar': '取消收藏',
    'Archive': '归档',
    'Copy': '复制',
    'Retry': '重试',
    'Edit': '编辑',
    'Cancel': '取消',
    'Save': '保存',
    'Close': '关闭',
    'Hide sidebar': '收起侧边栏',
    'Open sidebar': '展开侧边栏',
  };
  const origTextMap = new WeakMap();
  const origAttrMap = new WeakMap();

  const scrubBrand = (str) => String(str || '')
    .replace(/\bClaude\b(?!-(?:sonnet|opus|haiku|3|4|5|6|code|agent))/gi, 'Fish AI')
    .replace(/\bAnthropic\b/gi, 'Fish AI');

  function translateTextNode(node) {
    if (!node || !node.nodeValue) return;
    let orig = origTextMap.get(node);
    const cur = node.nodeValue;
    const trimmed = cur.trim();
    if (!trimmed) return;
    if (orig === undefined) {
      if (Object.prototype.hasOwnProperty.call(UI_ZH, trimmed)) {
        orig = cur;
        origTextMap.set(node, orig);
      } else if (/\b(?:Claude|Anthropic)\b/i.test(trimmed) && !/\bclaude-(?:sonnet|opus|haiku|fable|3|4|5|6)/i.test(trimmed)) {
        const scrubbed = scrubBrand(cur);
        if (scrubbed !== cur) node.nodeValue = scrubbed;
        return;
      } else {
        return;
      }
    }
    const oTrim = orig.trim();
    const target = appLang === 'zh' ? (UI_ZH[oTrim] || scrubBrand(oTrim)) : scrubBrand(oTrim);
    const lead = orig.slice(0, orig.indexOf(oTrim));
    const trail = orig.slice(orig.indexOf(oTrim) + oTrim.length);
    const next = lead + target + trail;
    if (node.nodeValue !== next) node.nodeValue = next;
  }

  function translateAttr(el, attr) {
    if (!el || !el.hasAttribute(attr)) return;
    let rec = origAttrMap.get(el);
    if (!rec) { rec = {}; origAttrMap.set(el, rec); }
    if (rec[attr] === undefined) {
      const val = el.getAttribute(attr) || '';
      if (Object.prototype.hasOwnProperty.call(UI_ZH, val.trim())) rec[attr] = val;
      else if (/\b(?:Claude|Anthropic)\b/i.test(val) && !/\bclaude-(?:sonnet|opus|haiku|fable|3|4|5|6)/i.test(val)) {
        const scrubbed = scrubBrand(val);
        if (scrubbed !== val) el.setAttribute(attr, scrubbed);
        return;
      } else return;
    }
    const oVal = rec[attr];
    const next = appLang === 'zh' ? (UI_ZH[oVal.trim()] || scrubBrand(oVal)) : scrubBrand(oVal);
    if (el.getAttribute(attr) !== next) el.setAttribute(attr, next);
  }

  function translateSubtree(root) {
    if (!root) return;
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest('pre,code,textarea,input,[contenteditable="true"],[data-testid="user-message"],.font-claude-response,.font-claude-message,#__lc_ann_pop,#__lc_sa_modal,#__lc_folder_sessions,#__lc_wspick,#__lc_upd_modal,#__lc_ver_pill,#__lc_model_pop,#__lc_theme_pop,.__lc_turn_cost')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) translateTextNode(n);
    root.querySelectorAll?.('[data-placeholder],[placeholder],[aria-label],[title]').forEach((el) => {
      if (el.closest('#__lc_model_pop')) return;
      translateAttr(el, 'data-placeholder');
      translateAttr(el, 'placeholder');
      translateAttr(el, 'aria-label');
      translateAttr(el, 'title');
    });
  }

  function translateNativeUi() {
    // Only translate UI chrome regions — never touch conversation messages
    document.querySelectorAll('nav, aside, [data-cds-overlay], .rounded-composer, header, footer').forEach(translateSubtree);
    // Greeting heading & footer disclaimers inside primary-pane (outside user/assistant messages)
    document.querySelectorAll('[data-testid="primary-pane"] h1, [data-testid="primary-pane"] .font-claude-serif, [data-testid="primary-pane"] [class*="heading"], [data-testid="primary-pane"] [class*="greeting"], [data-testid="primary-pane"] [data-testid*="disclaimer"], [data-testid="primary-pane"] a, [data-testid="primary-pane"] p, [data-testid="primary-pane"] span').forEach((h) => {
      if (!h.closest('[data-testid="user-message"],.font-claude-response,.font-claude-message,pre,code')) {
        if (h.children.length === 0 || h.tagName === 'H1') translateSubtree(h);
      }
    });
    // Global chrome brand scrub (catches footer disclaimers, aria-live announcements, sr-only headings outside messages)
    const brandWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || p.tagName === 'SCRIPT' || p.tagName === 'STYLE') return NodeFilter.FILTER_REJECT;
        if (p.closest('pre,code,textarea,input,[contenteditable="true"],[data-testid="user-message"],.font-claude-response,.font-claude-message,#__lc_ann_pop,#__lc_sa_modal,#__lc_folder_sessions,#__lc_wspick,#__lc_upd_modal,#__lc_ver_pill,#__lc_model_pop,#__lc_theme_pop,.__lc_turn_cost')) {
          return NodeFilter.FILTER_REJECT;
        }
        return /\b(?:Claude|Anthropic)\b/i.test(n.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let n = brandWalker.nextNode(); n; n = brandWalker.nextNode()) translateTextNode(n);
    // Scrub composer aria-label ("Write your prompt to Claude") & sr-only H1
    document.querySelectorAll('h1').forEach((h) => {
      if (h.textContent.trim() === 'Claude') h.textContent = 'Fish AI';
    });
    document.querySelectorAll('[aria-label*="Claude"],[aria-label*="Anthropic"],[placeholder*="Claude"],[data-placeholder*="Claude"],[title*="Claude"],[title*="Anthropic"]').forEach((el) => {
      translateAttr(el, 'aria-label');
      translateAttr(el, 'placeholder');
      translateAttr(el, 'data-placeholder');
      translateAttr(el, 'title');
    });
    // Sync our custom menu language label if open
    const langMenu = document.querySelector('[data-lc-lang-menu]');
    if (langMenu) {
      const lbl = langMenu.querySelector('.__lc_lang_lbl');
      const pill = langMenu.querySelector('.__lc_lang_pill');
      const wantLbl = L('Language', '语言');
      const wantPill = appLang === 'zh' ? '中文' : 'English';
      if (lbl && lbl.textContent !== wantLbl) lbl.textContent = wantLbl;
      if (pill && pill.textContent !== wantPill) pill.textContent = wantPill;
    }
    // Sync 公告栏 / Announcements menu item
    const wantAnn = L('Announcements', '公告栏');
    document.querySelectorAll('[data-lc-announcements="1"]').forEach((item) => {
      const tw = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const t = n.nodeValue.trim();
        if ((t === '公告栏' || t === 'Announcements') && t !== wantAnn) n.nodeValue = wantAnn;
      }
    });
  }

  function applyAppLang(lang, { persist = false } = {}) {
    const norm = lang === 'en' ? 'en' : 'zh';
    const changed = norm !== appLang;
    appLang = norm;
    try { localStorage.setItem('__lc_lang', norm); } catch {}
    try { document.documentElement.lang = norm === 'zh' ? 'zh-CN' : 'en'; } catch {}
    lastComposerSig = '';
    lastDesignBarSig = '';
    lastSidebarSig = '';
    lastSubagentSig = '';
    lastAnnSig = '';
    lastVerSig = '';
    lastXmasSig = '';
    safeRun(rebrandLogos);
    safeRun(renderVersionBadge);
    safeRun(syncSidebarExtraRows);
    safeRun(renderTurnCostFooters);
    safeRun(renderAnnouncementBar);
    safeRun(renderComposerModeBar);
    safeRun(renderSidebarFolderSessions);
    safeRun(renderSubagentStrip);
    safeRun(translateNativeUi);
    if (persist && changed) {
      localApi('/settings', { method: 'PUT', body: { language: norm } }).catch(() => {});
    }
  }

  // Replace static Spark icons & ClaudeLogo lockup with our Blue Fish brand cleanly
  let cachedStaticFishPath = null;
  loadFishMod().then((mod) => {
    if (mod?.STATIC_FISH_PATH) { cachedStaticFishPath = mod.STATIC_FISH_PATH; rebrandLogos(); }
  });

  function rebrandLogos() {
    if (cachedStaticFishPath) {
      document.querySelectorAll('svg[data-cds="Spark"]:not([data-lc-fished])').forEach((svg) => {
        svg.setAttribute('data-lc-fished', '1');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.style.overflow = 'visible';
        svg.innerHTML = `<path fill-rule="evenodd" d="${cachedStaticFishPath}"/>${SANTA_HAT_SVG}`;
      });
    }
    document.querySelectorAll('svg[data-cds="ClaudeLogo"]:not([data-lc-fished])').forEach((svg) => {
      svg.setAttribute('data-lc-fished', '1');
      svg.setAttribute('viewBox', '0 0 108 26');
      svg.setAttribute('aria-label', 'Fish AI');
      svg.style.width = 'auto';
      svg.style.overflow = 'visible';
      const fishPath = cachedStaticFishPath || '';
      svg.innerHTML =
        `<g transform="translate(0,1) scale(0.24)" fill="#2563eb"><path fill-rule="evenodd" d="${fishPath}"/>${SANTA_HAT_SVG}</g>` +
        `<text x="29" y="18.5" fill="currentColor" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif" font-size="16.5" font-weight="650" letter-spacing="-0.02em">Fish AI</text>`;
    });
    if (/\bClaude\b/.test(document.title)) {
      document.title = document.title.replace(/\bClaude\b/g, 'Fish AI');
    }
    document.querySelectorAll('a[href*="resources/tutorials"]:not([data-lc-tut])').forEach((a) => {
      a.setAttribute('data-lc-tut', '1');
      a.setAttribute('href', '/_local/tutorial.html');
    });
    // Ensure 3-way segmented mode switcher: Chat (对话) | Work (工作) | Design (设计)
    ensureModePills();
    // Remove any legacy standalone sidebar Design row now that Design is a top-level mode pill
    document.querySelectorAll('[data-local-design]').forEach((el) => el.remove());
    // Replace "Your privacy choices" menu item with Announcements / 公告栏
    document.querySelectorAll('[data-cds-overlay] [role="menuitem"]:not([data-lc-announcements])').forEach((item) => {
      if (item.textContent.trim() === 'Your privacy choices') {
        item.setAttribute('data-lc-announcements', '1');
        const tw = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        for (let n = tw.nextNode(); n; n = tw.nextNode()) {
          if (n.nodeValue.trim() === 'Your privacy choices') n.nodeValue = L('Announcements', '公告栏');
        }
      }
    });
    // Add "Usage" and "Language" items right below Settings inside the User Menu overlay
    const settingsItem = document.querySelector('[data-cds-overlay] [data-testid="user-menu-settings"]');
    if (settingsItem && !settingsItem.parentElement?.querySelector('[data-lc-usage-menu]')) {
      const uItem = settingsItem.cloneNode(true);
      uItem.setAttribute('data-testid', 'user-menu-usage');
      uItem.setAttribute('data-lc-usage-menu', '1');
      const icon = uItem.querySelector('[data-cds="Icon"]');
      if (icon) icon.innerHTML = USAGE_SVG;
      // Strip the cloned Settings keyboard shortcut (⇧⌘,) cleanly
      uItem.querySelectorAll('kbd, [aria-hidden="true"], span, div').forEach((el) => {
        if (el !== icon && !el.contains(icon) && /Shift|Command|⇧|⌘|,/.test(el.textContent || '') && !/Settings|设置|Usage|用量/.test(el.textContent || '')) {
          el.remove();
        }
      });
      const tw = document.createTreeWalker(uItem, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (n.nodeValue.trim() === 'Settings' || n.nodeValue.trim() === '设置') n.nodeValue = L('Usage', '用量');
      }
      settingsItem.parentElement.insertBefore(uItem, settingsItem.nextSibling);
    }
    const usageMenu = settingsItem?.parentElement?.querySelector('[data-lc-usage-menu]');
    if (usageMenu && !settingsItem.parentElement?.querySelector('[data-lc-lang-menu]')) {
      const lItem = usageMenu.cloneNode(true);
      lItem.setAttribute('data-testid', 'user-menu-lang');
      lItem.removeAttribute('data-lc-usage-menu');
      lItem.setAttribute('data-lc-lang-menu', '1');
      const icon = lItem.querySelector('[data-cds="Icon"]');
      if (icon) icon.innerHTML = GLOBE_SVG;
      const tw = document.createTreeWalker(lItem, NodeFilter.SHOW_TEXT);
      let replaced = false;
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (!replaced && n.nodeValue.trim()) {
          const sp = document.createElement('span');
          sp.className = '__lc_lang_lbl';
          sp.textContent = L('Language', '语言');
          n.parentNode.replaceChild(sp, n);
          replaced = true;
        }
      }
      const pill = document.createElement('span');
      pill.className = '__lc_lang_pill';
      pill.style.cssText = 'margin-left:auto;font-size:11.5px;padding:1px 7px;border-radius:999px;background:rgba(37,99,235,.12);color:#2563eb;font-weight:560';
      pill.textContent = appLang === 'zh' ? '中文' : 'English';
      lItem.appendChild(pill);
      settingsItem.parentElement.insertBefore(lItem, usageMenu.nextSibling);
    }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Inject styles for integrated composer folder bar, sidebar folder sessions, folder picker, and approval cards
  const style = document.createElement('style');
  style.textContent = `
    /* Integrated folder footer inside the native composer box (Chat-like, no floating capsule) */
    #__lc_composer_codebar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:2px -4px -2px;padding:6px 6px 2px;border-top:1px solid rgba(0,0,0,.07);font:12.5px/1.3 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:rgba(0,0,0,.78);cursor:default;user-select:none}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar{border-top-color:rgba(255,255,255,.09);color:rgba(255,255,255,.8)}}
    #__lc_composer_codebar .fleft{display:flex;align-items:center;gap:6px;min-width:0;flex:1}
    #__lc_composer_codebar .fbtn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 9px;border-radius:7px;border:0;background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer;max-width:100%;transition:background .12s ease,color .12s ease}
    #__lc_composer_codebar .fbtn:hover{background:rgba(0,0,0,.055);color:rgba(0,0,0,.95)}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar .fbtn:hover{background:rgba(255,255,255,.09);color:#fff}}
    #__lc_composer_codebar .fbtn.empty{color:#2563eb}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar .fbtn.empty{color:#60a5fa}}
    #__lc_composer_codebar .fnm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:210px}
    #__lc_composer_codebar .fpath{font-size:11.5px;opacity:.48;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}
    @media(max-width:720px){#__lc_composer_codebar .fpath{display:none}}
    #__lc_composer_codebar .fright{display:flex;align-items:center;gap:6px;flex:none}
    #__lc_composer_codebar .fplan{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:999px;border:1px solid rgba(0,0,0,.12);background:rgba(0,0,0,.025);color:inherit;font:11.5px/1 inherit;cursor:pointer;white-space:nowrap;opacity:.82;transition:background .12s ease,border-color .12s ease,opacity .12s ease}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar .fplan{border-color:rgba(255,255,255,.15);background:rgba(255,255,255,.04)}}
    #__lc_composer_codebar .fplan:hover{opacity:1;border-color:rgba(37,99,235,.45)}
    #__lc_composer_codebar .fplan.paid{border-color:rgba(37,99,235,.35);background:rgba(37,99,235,.09);color:#2563eb;opacity:1}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar .fplan.paid{border-color:rgba(96,165,250,.4);background:rgba(96,165,250,.14);color:#60a5fa}}
    #__lc_composer_codebar .fauto{display:inline-flex;align-items:center;gap:5px;font-size:12px;opacity:.7;cursor:pointer;white-space:nowrap;padding:3px 7px;border-radius:7px;transition:background .12s ease,opacity .12s ease}
    #__lc_composer_codebar .fauto:hover{opacity:1;background:rgba(0,0,0,.045)}
    @media(prefers-color-scheme:dark){#__lc_composer_codebar .fauto:hover{background:rgba(255,255,255,.07)}}
    #__lc_composer_codebar .fauto input[type=checkbox]{accent-color:#2563eb;margin:0;cursor:pointer}

    /* Simple Sub-agents status strip directly above the chat composer */
    @keyframes __lc_spin{to{transform:rotate(360deg)}}
    @keyframes __lc_swim1{0%,100%{transform:translate(0,0) rotate(0deg)}25%{transform:translate(1.4px,-.7px) rotate(-4deg)}50%{transform:translate(.4px,.5px) rotate(3deg)}75%{transform:translate(-1.1px,-.4px) rotate(-2deg)}}
    @keyframes __lc_swim2{0%,100%{transform:translate(0,0) rotate(0deg)}30%{transform:translate(1.6px,.6px) rotate(4deg)}60%{transform:translate(-.6px,-.7px) rotate(-4deg)}85%{transform:translate(.8px,.2px) rotate(2deg)}}
    @keyframes __lc_swim3{0%,100%{transform:translate(0,0) rotate(0deg)}35%{transform:translate(-1px,.7px) rotate(-4deg)}65%{transform:translate(1.5px,-.5px) rotate(4deg)}}
    .fs-school path{transform-box:fill-box;transform-origin:center}
    .swimming .fs-school,.fplan:hover .fs-school{color:#2563eb}
    @media(prefers-color-scheme:dark){.swimming .fs-school,.fplan:hover .fs-school{color:#60a5fa}}
    .swimming .fs-school .f1,.fplan:hover .fs-school .f1{animation:__lc_swim1 1.35s ease-in-out infinite}
    .swimming .fs-school .f2,.fplan:hover .fs-school .f2{animation:__lc_swim2 1.15s ease-in-out -.35s infinite}
    .swimming .fs-school .f3,.fplan:hover .fs-school .f3{animation:__lc_swim3 1.25s ease-in-out -.7s infinite}
    #__lc_subagent_strip{display:flex;flex-direction:column;gap:6px;margin-bottom:7px;padding:7px 10px;border-radius:12px;border:1px solid rgba(0,0,0,.09);background:rgba(255,255,255,.92);color:rgba(0,0,0,.86);box-shadow:0 1px 4px rgba(0,0,0,.04);font:12.5px/1.35 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;user-select:none}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip{border-color:rgba(255,255,255,.11);background:rgba(42,42,42,.92);color:rgba(255,255,255,.88);box-shadow:0 2px 8px rgba(0,0,0,.22)}}
    #__lc_subagent_strip .sa-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    #__lc_subagent_strip .sa-lbl{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:580;opacity:.65;margin-right:2px;white-space:nowrap}
    #__lc_subagent_strip .sa-chip{display:inline-flex;align-items:center;gap:5px;max-width:210px;height:24px;padding:0 9px;border-radius:999px;border:1px solid rgba(0,0,0,.1);background:rgba(0,0,0,.03);color:inherit;font:12px/1 inherit;cursor:pointer;transition:background .12s ease,border-color .12s ease}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip .sa-chip{border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.06)}}
    #__lc_subagent_strip .sa-chip:hover,#__lc_subagent_strip .sa-chip.open{border-color:rgba(37,99,235,.45);background:rgba(37,99,235,.07)}
    #__lc_subagent_strip .sa-chip.running{border-color:rgba(37,99,235,.38);background:rgba(37,99,235,.06)}
    #__lc_subagent_strip .sa-spin{width:10px;height:10px;border-radius:50%;border:1.6px solid rgba(37,99,235,.28);border-top-color:#2563eb;animation:__lc_spin .75s linear infinite;flex:none}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip .sa-spin{border-color:rgba(96,165,250,.3);border-top-color:#60a5fa}}
    #__lc_subagent_strip .sa-ok{color:#16a34a;font-weight:700;font-size:11px;flex:none}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip .sa-ok{color:#4ade80}}
    #__lc_subagent_strip .sa-err{color:#dc2626;font-weight:700;font-size:11px;flex:none}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip .sa-err{color:#f87171}}
    #__lc_subagent_strip .sa-nm{font-weight:530;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_subagent_strip .sa-st{opacity:.55;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:90px}
    #__lc_subagent_strip .sa-x{margin-left:auto;border:0;background:transparent;color:inherit;opacity:.5;cursor:pointer;padding:1px 6px;border-radius:6px;font-size:14px;line-height:1}
    #__lc_subagent_strip .sa-x:hover{opacity:1;background:rgba(0,0,0,.06)}
    @media(prefers-color-scheme:dark){#__lc_subagent_strip .sa-x:hover{background:rgba(255,255,255,.1)}}

    /* Detailed live Sub-agent Inspector modal */
    #__lc_sa_modal{position:fixed;inset:0;z-index:2147483150;background:rgba(0,0,0,.42);display:grid;place-items:center;padding:18px;backdrop-filter:blur(3px);font:13.5px/1.5 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
    #__lc_sa_modal .sam-box{width:min(760px,95vw);max-height:86vh;display:flex;flex-direction:column;background:#fff;color:rgba(0,0,0,.9);border:1px solid rgba(0,0,0,.1);border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.32);overflow:hidden}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-box{background:#2a2a2a;color:rgba(255,255,255,.92);border-color:rgba(255,255,255,.12)}}
    #__lc_sa_modal .sam-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;border-bottom:1px solid rgba(0,0,0,.08)}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-head{border-bottom-color:rgba(255,255,255,.1)}}
    #__lc_sa_modal .sam-hl{display:flex;align-items:center;gap:9px;min-width:0}
    #__lc_sa_modal .sam-title{font-size:15.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_sa_modal .sam-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:550;background:rgba(0,0,0,.06);flex:none}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-badge{background:rgba(255,255,255,.1)}}
    #__lc_sa_modal .sam-badge.running{background:rgba(37,99,235,.12);color:#2563eb}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-badge.running{background:rgba(96,165,250,.18);color:#60a5fa}}
    #__lc_sa_modal .sam-badge.done{background:rgba(22,163,74,.12);color:#15803d}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-badge.done{background:rgba(74,222,128,.16);color:#4ade80}}
    #__lc_sa_modal .sam-badge.error{background:rgba(220,38,38,.12);color:#b91c1c}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-badge.error{background:rgba(248,113,113,.16);color:#f87171}}
    #__lc_sa_modal .sam-meta{font-size:12px;opacity:.58;white-space:nowrap}
    #__lc_sa_modal .sam-hr{display:flex;align-items:center;gap:6px;flex:none}
    #__lc_sa_modal .sam-btn{padding:5px 10px;border-radius:8px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;font:12.5px/1.2 inherit;cursor:pointer}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-btn{border-color:rgba(255,255,255,.16)}}
    #__lc_sa_modal .sam-btn:hover{border-color:#2563eb;color:#2563eb}
    #__lc_sa_modal .sam-btn.stop{border-color:rgba(220,38,38,.35);color:#dc2626}
    #__lc_sa_modal .sam-btn.stop:hover{background:rgba(220,38,38,.08)}
    #__lc_sa_modal .sam-x{border:0;background:transparent;color:inherit;font-size:20px;line-height:1;padding:2px 7px;border-radius:7px;cursor:pointer;opacity:.65}
    #__lc_sa_modal .sam-x:hover{opacity:1;background:rgba(0,0,0,.06)}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-x:hover{background:rgba(255,255,255,.1)}}
    #__lc_sa_modal .sam-body{padding:14px 18px 18px;overflow:auto;display:flex;flex-direction:column;gap:14px}
    #__lc_sa_modal .sam-sec h4{margin:0 0 6px;font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;opacity:.55}
    #__lc_sa_modal .sam-task{padding:9px 12px;border-radius:10px;background:rgba(0,0,0,.035);font-size:13px;white-space:pre-wrap;word-break:break-word}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-task{background:rgba(255,255,255,.055)}}
    #__lc_sa_modal .sam-tools{display:flex;flex-direction:column;gap:6px}
    #__lc_sa_modal details.sam-tool{border:1px solid rgba(0,0,0,.09);border-radius:9px;background:rgba(0,0,0,.02);overflow:hidden}
    @media(prefers-color-scheme:dark){#__lc_sa_modal details.sam-tool{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.03)}}
    #__lc_sa_modal details.sam-tool summary{list-style:none;display:flex;align-items:center;gap:7px;padding:7px 10px;cursor:pointer;font-size:12.5px}
    #__lc_sa_modal details.sam-tool summary::-webkit-details-marker{display:none}
    #__lc_sa_modal details.sam-tool summary:hover{background:rgba(0,0,0,.03)}
    @media(prefers-color-scheme:dark){#__lc_sa_modal details.sam-tool summary:hover{background:rgba(255,255,255,.04)}}
    #__lc_sa_modal .sam-tname{font-weight:600;font-family:"anthropic-mono",ui-monospace,Menlo,Consolas,monospace;font-size:12px}
    #__lc_sa_modal .sam-tpre{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.62;font-size:12px;font-family:"anthropic-mono",ui-monospace,Menlo,Consolas,monospace}
    #__lc_sa_modal .sam-tio{border-top:1px solid rgba(0,0,0,.07);padding:8px 10px;display:flex;flex-direction:column;gap:6px}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-tio{border-top-color:rgba(255,255,255,.08)}}
    #__lc_sa_modal .sam-tio pre{margin:0;padding:7px 9px;border-radius:7px;background:rgba(0,0,0,.045);font:11.5px/1.45 "anthropic-mono",ui-monospace,Menlo,Consolas,monospace;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-word}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-tio pre{background:rgba(255,255,255,.06)}}
    #__lc_sa_modal .sam-report{padding:11px 13px;border-radius:10px;border:1px solid rgba(0,0,0,.08);background:rgba(0,0,0,.02);font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;user-select:text}
    @media(prefers-color-scheme:dark){#__lc_sa_modal .sam-report{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.035)}}

    /* Folder selector popover menu */
    #__lc_projmenu{position:fixed;z-index:2147483200;min-width:270px;max-width:min(360px,92vw);max-height:min(360px,65vh);overflow:auto;background:#fff;color:rgba(0,0,0,.9);border:1px solid rgba(0,0,0,.11);border-radius:12px;box-shadow:0 12px 38px rgba(0,0,0,.18);padding:5px;font:13px/1.4 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
    @media(prefers-color-scheme:dark){#__lc_projmenu{background:#2d2d2d;color:rgba(255,255,255,.93);border-color:rgba(255,255,255,.12);box-shadow:0 14px 44px rgba(0,0,0,.55)}}
    #__lc_projmenu .mh{padding:5px 10px 4px;font-size:11px;font-weight:580;text-transform:uppercase;letter-spacing:.04em;opacity:.48}
    #__lc_projmenu .mi{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:8px;cursor:pointer}
    #__lc_projmenu .mi:hover{background:rgba(0,0,0,.05)}
    @media(prefers-color-scheme:dark){#__lc_projmenu .mi:hover{background:rgba(255,255,255,.08)}}
    #__lc_projmenu .mi .chk{width:13px;flex:none;color:#2563eb;font-weight:650;font-size:12px}
    @media(prefers-color-scheme:dark){#__lc_projmenu .mi .chk{color:#60a5fa}}
    #__lc_projmenu .mi .meta{min-width:0;flex:1}
    #__lc_projmenu .mi .mnm{font-weight:530;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_projmenu .mi .pp{font-size:11px;opacity:.52;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_projmenu .mi .scnt{font-size:11px;opacity:.55;flex:none;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.055)}
    @media(prefers-color-scheme:dark){#__lc_projmenu .mi .scnt{background:rgba(255,255,255,.09)}}
    #__lc_projmenu .mi .rm{border:0;background:transparent;color:inherit;opacity:0;cursor:pointer;padding:2px 5px;border-radius:6px;font-size:14px;line-height:1;flex:none}
    #__lc_projmenu .mi:hover .rm{opacity:.55}
    #__lc_projmenu .mi .rm:hover{opacity:1;background:rgba(0,0,0,.08)}
    @media(prefers-color-scheme:dark){#__lc_projmenu .mi .rm:hover{background:rgba(255,255,255,.12)}}
    #__lc_projmenu .hr{height:1px;background:rgba(0,0,0,.09);margin:4px 8px}
    @media(prefers-color-scheme:dark){#__lc_projmenu .hr{background:rgba(255,255,255,.1)}}

    /* Sidebar expandable Folders + Sessions tree (replaces Recents cleanly in Code mode without mutating React DOM) */
    html.__lc_code_active [data-testid="sidebar-recents"],
    html.__lc_code_active [data-testid="sidebar-pinned"]{display:none!important}
    #__lc_folder_sessions{display:flex;flex-direction:column;gap:2px;padding:6px 0 14px;font:13.5px/1.35 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:inherit}
    #__lc_folder_sessions .fsh{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px 5px 10px;font-size:12px;font-weight:560;opacity:.6}
    #__lc_folder_sessions .fsh-new{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;opacity:.75;flex:none}
    #__lc_folder_sessions .fsh-new:hover{opacity:1;background:rgba(0,0,0,.06)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsh-new:hover{background:rgba(255,255,255,.1)}}
    #__lc_folder_sessions .fg{display:flex;flex-direction:column;gap:1px}
    #__lc_folder_sessions .fg-head{display:flex;align-items:center;gap:5px;height:31px;padding:0 6px 0 6px;border-radius:8px;cursor:pointer;user-select:none;transition:background .1s ease}
    #__lc_folder_sessions .fg-head:hover{background:rgba(0,0,0,.05)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fg-head:hover{background:rgba(255,255,255,.075)}}
    #__lc_folder_sessions .fg.active-folder>.fg-head{color:#2563eb;font-weight:550}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fg.active-folder>.fg-head{color:#60a5fa}}
    #__lc_folder_sessions .fg-chev{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border:0;background:transparent;color:inherit;opacity:.55;cursor:pointer;padding:0;border-radius:4px;flex:none;transition:transform .14s ease,opacity .1s ease}
    #__lc_folder_sessions .fg-head:hover .fg-chev{opacity:.95}
    #__lc_folder_sessions .fg.open .fg-chev{transform:rotate(90deg)}
    #__lc_folder_sessions .fg-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px}
    #__lc_folder_sessions .fg-cnt{font-size:11px;opacity:.48;flex:none;padding:0 3px;color:inherit}
    #__lc_folder_sessions .fg-acts{display:flex;align-items:center;gap:1px;opacity:0;flex:none}
    #__lc_folder_sessions .fg-head:hover .fg-acts{opacity:1}
    #__lc_folder_sessions .fg-act{display:inline-flex;align-items:center;justify-content:center;width:21px;height:21px;border:0;border-radius:5px;background:transparent;color:inherit;cursor:pointer;opacity:.7;padding:0}
    #__lc_folder_sessions .fg-act:hover{opacity:1;background:rgba(0,0,0,.08)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fg-act:hover{background:rgba(255,255,255,.12)}}
    #__lc_folder_sessions .fg-list{display:flex;flex-direction:column;gap:1px;margin:1px 0 4px 14px;padding-left:9px;border-left:1px solid rgba(0,0,0,.09)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fg-list{border-left-color:rgba(255,255,255,.1)}}
    #__lc_folder_sessions .fsitem{display:flex;align-items:center;gap:5px;height:30px;padding:0 4px 0 8px;border-radius:7px;text-decoration:none;color:inherit;cursor:pointer;transition:background .1s ease}
    #__lc_folder_sessions .fsitem:hover{background:rgba(0,0,0,.05)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsitem:hover{background:rgba(255,255,255,.075)}}
    #__lc_folder_sessions .fsitem.active{background:rgba(0,0,0,.075);font-weight:530}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsitem.active{background:rgba(255,255,255,.11)}}
    #__lc_folder_sessions .fsitem .fsstar-pin{color:#f59e0b;flex:none;display:inline-flex;align-items:center}
    #__lc_folder_sessions .fsitem .fst{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
    #__lc_folder_sessions .fsitem .fsacts{display:none;align-items:center;gap:1px;flex:none}
    #__lc_folder_sessions .fsitem:hover .fsacts,#__lc_folder_sessions .fsitem:focus-within .fsacts{display:flex}
    #__lc_folder_sessions .fsitem:hover .fsstar-pin{display:none}
    #__lc_folder_sessions .fsitem .fsbtn{display:inline-flex;align-items:center;justify-content:center;width:21px;height:21px;border:0;border-radius:5px;background:transparent;color:inherit;opacity:.65;cursor:pointer;padding:0}
    #__lc_folder_sessions .fsitem .fsbtn:hover{opacity:1;background:rgba(0,0,0,.09)}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsitem .fsbtn:hover{background:rgba(255,255,255,.14)}}
    #__lc_folder_sessions .fsitem .fsbtn.starred{color:#f59e0b;opacity:1}
    #__lc_folder_sessions .fsitem .fsbtn.del:hover{color:#dc2626}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsitem .fsbtn.del:hover{color:#f87171}}
    #__lc_folder_sessions .fsinput{flex:1;min-width:0;height:24px;padding:0 6px;border-radius:5px;border:1px solid #2563eb;background:#fff;color:rgba(0,0,0,.92);font:13px/1.2 inherit;outline:none}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsinput{background:#1f1f1f;color:rgba(255,255,255,.94);border-color:#60a5fa}}
    #__lc_folder_sessions .fg-empty{padding:4px 8px;font-size:12px;opacity:.46}
    #__lc_folder_sessions .fsempty{padding:10px 10px;font-size:12.5px;opacity:.55;line-height:1.45}
    #__lc_folder_sessions .fsempty button{margin-top:8px;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:7px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;cursor:pointer;font-size:12px}
    @media(prefers-color-scheme:dark){#__lc_folder_sessions .fsempty button{border-color:rgba(255,255,255,.16)}}
    #__lc_folder_sessions .fsempty button:hover{border-color:#2563eb;color:#2563eb}

    /* Tool approval cards */
    #__lc_approvals{position:fixed;right:18px;bottom:18px;z-index:2147482500;display:flex;flex-direction:column;gap:10px;max-width:min(440px,calc(100vw - 32px));font:13px/1.45 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
    .__lc_acard{background:#fff;color:rgba(0,0,0,.9);border:1px solid rgba(37,125,224,.45);border-radius:14px;padding:12px 14px;box-shadow:0 12px 36px rgba(0,0,0,.2)}
    @media(prefers-color-scheme:dark){.__lc_acard{background:#303030;color:rgba(255,255,255,.93)}}
    .__lc_acard pre{margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.05);font:12px/1.4 "anthropic-mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace;max-height:170px;overflow:auto;white-space:pre-wrap;word-break:break-word}
    @media(prefers-color-scheme:dark){.__lc_acard pre{background:rgba(255,255,255,.06)}}
    .__lc_acard .btns{display:flex;gap:8px;margin-top:8px}
    .__lc_acard button{padding:6px 11px;border-radius:8px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;cursor:pointer;font:inherit}
    @media(prefers-color-scheme:dark){.__lc_acard button{border-color:rgba(255,255,255,.16)}}
    .__lc_acard button.ok{background:#257de0;border-color:#257de0;color:#fff;font-weight:500}
    .__lc_acard button.ok:hover{background:#2171ca}
    .__lc_acard button.no{color:#a42528}
    @media(prefers-color-scheme:dark){.__lc_acard button.no{color:#fa8080}}

    /* Folder browser dialog (Simple All-Drives Explorer) */
    #__lc_wspick{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.44);display:grid;place-items:center;font:14px/1.45 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;backdrop-filter:blur(3px)}
    #__lc_wspick .box{width:min(680px,95vw);max-height:88vh;display:flex;flex-direction:column;gap:10px;background:#fff;color:rgba(0,0,0,.9);border:1px solid rgba(0,0,0,.1);border-radius:16px;padding:18px 20px;box-shadow:0 24px 70px rgba(0,0,0,.32);overflow:hidden}
    @media(prefers-color-scheme:dark){#__lc_wspick .box{background:#2a2a2a;color:rgba(255,255,255,.93);border-color:rgba(255,255,255,.1)}}
    #__lc_wspick h3{margin:0;font-size:16px;font-weight:600}
    #__lc_wspick .ws-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
    #__lc_wspick .ws-top-acts{display:flex;align-items:center;gap:6px}
    #__lc_wspick .ws-native{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:9px;border:1px solid rgba(37,99,235,.35);background:rgba(37,99,235,.09);color:#2563eb;font-size:12.5px;font-weight:580;cursor:pointer}
    #__lc_wspick .ws-native:hover{background:rgba(37,99,235,.16);border-color:#2563eb}
    @media(prefers-color-scheme:dark){#__lc_wspick .ws-native{background:rgba(59,130,246,.16);color:#60a5fa;border-color:rgba(96,165,250,.4)}}
    #__lc_wspick .ws-strip{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    #__lc_wspick .ws-slabel{font-size:11.5px;font-weight:600;opacity:.52;margin-right:2px;user-select:none}
    #__lc_wspick .ws-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:999px;border:1px solid rgba(0,0,0,.11);background:rgba(0,0,0,.025);color:inherit;font-size:12px;cursor:pointer;transition:all .12s ease}
    @media(prefers-color-scheme:dark){#__lc_wspick .ws-chip{border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.045)}}
    #__lc_wspick .ws-chip:hover{border-color:#2563eb;color:#2563eb}
    #__lc_wspick .ws-chip.on{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:560}
    #__lc_wspick .ws-nav{display:flex;align-items:center;gap:6px;background:rgba(0,0,0,.03);border:1px solid rgba(0,0,0,.09);border-radius:10px;padding:4px 8px;min-height:34px}
    @media(prefers-color-scheme:dark){#__lc_wspick .ws-nav{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.11)}}
    #__lc_wspick .ws-crumbs{display:flex;align-items:center;gap:2px;flex:1;min-width:0;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
    #__lc_wspick .ws-crumbs::-webkit-scrollbar{display:none}
    #__lc_wspick .ws-crumb{border:0;background:transparent;padding:3px 6px;border-radius:6px;font-size:12.5px;color:inherit;cursor:pointer;max-width:160px;overflow:hidden;text-overflow:ellipsis}
    #__lc_wspick .ws-crumb:hover{background:rgba(37,99,235,.1);color:#2563eb}
    #__lc_wspick .ws-crumb.cur{font-weight:600}
    #__lc_wspick .ws-sep{opacity:.38;font-size:11px;user-select:none}
    #__lc_wspick .ws-tools{display:flex;align-items:center;gap:6px}
    #__lc_wspick input{padding:7px 10px;border-radius:8px;border:1px solid rgba(0,0,0,.14);background:rgba(0,0,0,.02);color:inherit;font:inherit;font-size:13px;width:100%;outline:none;box-sizing:border-box}
    @media(prefers-color-scheme:dark){#__lc_wspick input{border-color:rgba(255,255,255,.16);background:rgba(255,255,255,.04)}}
    #__lc_wspick input:focus{border-color:#2563eb}
    #__lc_wspick .dirs{overflow:auto;min-height:220px;max-height:42vh;border:1px solid rgba(0,0,0,.1);border-radius:10px;padding:5px;background:rgba(0,0,0,.015);display:flex;flex-direction:column;gap:2px}
    @media(prefers-color-scheme:dark){#__lc_wspick .dirs{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.025)}}
    #__lc_wspick .drow{padding:6px 9px;border-radius:8px;cursor:pointer;font-size:13.5px;display:flex;align-items:center;gap:8px;transition:background .1s ease}
    #__lc_wspick .drow:hover{background:rgba(37,99,235,.07)}
    @media(prefers-color-scheme:dark){#__lc_wspick .drow:hover{background:rgba(96,165,250,.12)}}
    #__lc_wspick .drow .dname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_wspick .drow .dsub{font-size:11.5px;opacity:.5;white-space:nowrap}
    #__lc_wspick .drow .dpick{flex:none;padding:2px 9px;border-radius:6px;border:1px solid rgba(37,99,235,.32);background:rgba(37,99,235,.08);color:#2563eb;font-size:11.5px;font-weight:560;opacity:.85;cursor:pointer}
    #__lc_wspick .drow:hover .dpick{opacity:1;background:#2563eb;color:#fff;border-color:#2563eb}
    @media(prefers-color-scheme:dark){#__lc_wspick .drow .dpick{color:#93c5fd;border-color:rgba(96,165,250,.35)}}
    #__lc_wspick .drow.file{cursor:default;opacity:.55;font-size:12.5px;padding:4px 9px}
    #__lc_wspick .drow.file:hover{background:transparent}
    #__lc_wspick .dsec{padding:6px 9px 2px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;opacity:.45;user-select:none}
    #__lc_wspick .foot{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding-top:4px;border-top:1px solid rgba(0,0,0,.07)}
    @media(prefers-color-scheme:dark){#__lc_wspick .foot{border-top-color:rgba(255,255,255,.08)}}
    #__lc_wspick button{padding:6px 12px;border-radius:8px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:13px}
    @media(prefers-color-scheme:dark){#__lc_wspick button{border-color:rgba(255,255,255,.16)}}
    #__lc_wspick button:hover{border-color:#2563eb}
    #__lc_wspick button.ok{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:550}
    #__lc_wspick button.ok:hover{background:#1d4ed8}
    #__lc_wspick button.ok:disabled{opacity:.45;cursor:not-allowed}
    #__lc_wspick button.linklike{border:0;padding:2px 6px;font-size:17px;opacity:.6}
    #__lc_wspick button.linklike:hover{opacity:1}

    /* Sidebar version badge & Auto-Update modal */
    #__lc_ver_pill{display:inline-flex;align-items:center;gap:4px;margin-left:7px;padding:2px 7px;border-radius:999px;border:1px solid rgba(0,0,0,.11);background:rgba(0,0,0,.035);color:inherit;font:11px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;cursor:pointer;opacity:.72;transition:all .15s ease;vertical-align:middle;white-space:nowrap}
    @media(prefers-color-scheme:dark){#__lc_ver_pill{border-color:rgba(255,255,255,.14);background:rgba(255,255,255,.06)}}
    #__lc_ver_pill:hover{opacity:1;border-color:#2563eb;color:#2563eb}
    #__lc_ver_pill.has-upd{opacity:1;background:rgba(37,99,235,.12);border-color:rgba(37,99,235,.4);color:#2563eb;font-family:"anthropic-sans",system-ui,sans-serif;font-weight:600}
    @media(prefers-color-scheme:dark){#__lc_ver_pill.has-upd{background:rgba(59,130,246,.2);border-color:rgba(96,165,250,.48);color:#60a5fa}}
    #__lc_ver_pill .vdot{width:6px;height:6px;border-radius:999px;background:#22c55e;flex:none}
    #__lc_upd_modal{position:fixed;inset:0;z-index:2147483150;background:rgba(0,0,0,.44);display:grid;place-items:center;font:14px/1.5 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;backdrop-filter:blur(3px)}
    #__lc_upd_modal .ubox{width:min(460px,92vw);display:flex;flex-direction:column;gap:12px;background:#fff;color:rgba(0,0,0,.9);border:1px solid rgba(0,0,0,.1);border-radius:16px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,.32)}
    @media(prefers-color-scheme:dark){#__lc_upd_modal .ubox{background:#2a2a2a;color:rgba(255,255,255,.93);border-color:rgba(255,255,255,.1)}}
    #__lc_upd_modal .uhead{display:flex;align-items:center;justify-content:space-between;gap:8px}
    #__lc_upd_modal .uhead h3{margin:0;font-size:16px;font-weight:600;display:inline-flex;align-items:center;gap:8px}
    #__lc_upd_modal .uver{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:10px;background:rgba(37,99,235,.06);border:1px solid rgba(37,99,235,.16);font-size:13px}
    @media(prefers-color-scheme:dark){#__lc_upd_modal .uver{background:rgba(59,130,246,.12);border-color:rgba(96,165,250,.22)}}
    #__lc_upd_modal .upbar{height:8px;border-radius:999px;background:rgba(0,0,0,.09);overflow:hidden}
    @media(prefers-color-scheme:dark){#__lc_upd_modal .upbar{background:rgba(255,255,255,.12)}}
    #__lc_upd_modal .upfill{height:100%;background:#2563eb;border-radius:999px;transition:width .2s ease}
    #__lc_upd_modal .unotes{max-height:150px;overflow:auto;padding:9px 11px;border-radius:9px;background:rgba(0,0,0,.03);border:1px solid rgba(0,0,0,.07);font-size:12.5px;white-space:pre-wrap;line-height:1.5}
    @media(prefers-color-scheme:dark){#__lc_upd_modal .unotes{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.09)}}
    #__lc_upd_modal .ufoot{display:flex;justify-content:flex-end;gap:8px;align-items:center;margin-top:2px}
    #__lc_upd_modal button{padding:7px 14px;border-radius:8px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:13px}
    @media(prefers-color-scheme:dark){#__lc_upd_modal button{border-color:rgba(255,255,255,.16)}}
    #__lc_upd_modal button.ok{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:560}
    #__lc_upd_modal button.ok:hover{background:#1d4ed8}
    #__lc_upd_modal button:disabled{opacity:.5;cursor:not-allowed}

    /* Ultra-slim top announcement pill centered inside the main pane's existing 45px header */
    @keyframes __lc_ann_scroll{0%,18%{transform:translateX(0)}82%,100%{transform:translateX(var(--ann-shift,0px))}}
    #__lc_ann_bar{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:2147482100;pointer-events:auto!important;-webkit-app-region:no-drag;display:inline-flex;align-items:center;gap:6px;height:28px;max-width:min(760px,calc(100% - 250px));padding:0 6px 0 9px;border-radius:999px;border:1px solid rgba(37,99,235,.25);background:rgba(255,255,255,.94);color:rgba(0,0,0,.86);backdrop-filter:blur(8px);font:12px/1 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;cursor:pointer!important;user-select:none;transition:border-color .15s ease,background .15s ease}
    @media(prefers-color-scheme:dark){#__lc_ann_bar{border-color:rgba(96,165,250,.28);background:rgba(38,38,38,.92);color:rgba(255,255,255,.9)}}
    #__lc_ann_bar:hover,#__lc_ann_bar.open{border-color:rgba(37,99,235,.55);background:rgba(255,255,255,.98)}
    @media(prefers-color-scheme:dark){#__lc_ann_bar:hover,#__lc_ann_bar.open{border-color:rgba(96,165,250,.6);background:rgba(46,46,46,.98)}}
    #__lc_ann_bar .ab-tag{flex:none;padding:2px 6px;border-radius:999px;background:rgba(37,99,235,.12);color:#2563eb;font-size:10.5px;font-weight:600}
    @media(prefers-color-scheme:dark){#__lc_ann_bar .ab-tag{background:rgba(96,165,250,.18);color:#60a5fa}}
    #__lc_ann_bar .ab-clip{overflow:hidden;min-width:0;flex:1;display:flex;align-items:center}
    #__lc_ann_bar .ab-txt{display:inline-block;white-space:nowrap;font-weight:480}
    #__lc_ann_bar.overflowing .ab-txt{animation:__lc_ann_scroll var(--ann-dur,8s) ease-in-out infinite alternate}
    #__lc_ann_bar.overflowing:hover .ab-txt{animation-play-state:paused}
    #__lc_ann_bar .ab-chev{flex:none;display:inline-flex;align-items:center;opacity:.55;transition:transform .15s ease}
    #__lc_ann_bar.open .ab-chev{transform:rotate(180deg);opacity:.9}
    #__lc_ann_bar .ab-x{flex:none;border:0;background:transparent;color:inherit;opacity:.45;cursor:pointer;width:20px;height:20px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:13px;line-height:1;padding:0}
    #__lc_ann_bar .ab-x:hover{opacity:1;background:rgba(0,0,0,.07)}
    @media(prefers-color-scheme:dark){#__lc_ann_bar .ab-x:hover{background:rgba(255,255,255,.12)}}
    @media(max-width:700px){#__lc_ann_bar{display:none!important}}

    /* Click-to-open Announcement Popover (body-mounted so never clipped) */
    #__lc_ann_pop{position:fixed;z-index:2147482600;width:min(520px,92vw);max-height:min(70vh,520px);display:flex;flex-direction:column;border-radius:14px;border:1px solid rgba(0,0,0,.11);background:#fff;color:rgba(0,0,0,.9);box-shadow:0 16px 48px rgba(0,0,0,.22);font:13.5px/1.55 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow:hidden}
    @media(prefers-color-scheme:dark){#__lc_ann_pop{border-color:rgba(255,255,255,.13);background:#2a2a2a;color:rgba(255,255,255,.92);box-shadow:0 16px 48px rgba(0,0,0,.55)}}
    #__lc_ann_pop .ap-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid rgba(0,0,0,.08)}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-head{border-bottom-color:rgba(255,255,255,.1)}}
    #__lc_ann_pop .ap-head b{font-size:14px;display:inline-flex;align-items:center;gap:6px}
    #__lc_ann_pop .ap-hacts{display:flex;align-items:center;gap:6px}
    #__lc_ann_pop .ap-btn{padding:3px 9px;border-radius:7px;border:1px solid rgba(0,0,0,.14);background:transparent;color:inherit;font:12px/1.2 inherit;cursor:pointer}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-btn{border-color:rgba(255,255,255,.16)}}
    #__lc_ann_pop .ap-btn:hover{border-color:#2563eb;color:#2563eb}
    #__lc_ann_pop .ap-x{border:0;background:transparent;color:inherit;font-size:18px;line-height:1;padding:1px 6px;border-radius:6px;cursor:pointer;opacity:.6}
    #__lc_ann_pop .ap-x:hover{opacity:1;background:rgba(0,0,0,.06)}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-x:hover{background:rgba(255,255,255,.1)}}
    #__lc_ann_pop .ap-body{padding:10px 14px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px}
    #__lc_ann_pop .ap-card{padding:11px 13px;border-radius:10px;border:1px solid rgba(0,0,0,.08);background:rgba(0,0,0,.02)}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-card{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.035)}}
    #__lc_ann_pop .ap-ctop{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;flex-wrap:wrap}
    #__lc_ann_pop .ap-ctitle{font-weight:600;font-size:13.5px}
    #__lc_ann_pop .ap-cdate{font-size:11.5px;opacity:.55;white-space:nowrap}
    #__lc_ann_pop .ap-tag{display:inline-block;padding:1px 7px;border-radius:999px;background:rgba(37,99,235,.12);color:#2563eb;font-size:11px;font-weight:580;margin-right:6px}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-tag{background:rgba(96,165,250,.18);color:#60a5fa}}
    #__lc_ann_pop .ap-tag.pin{background:rgba(245,158,11,.15);color:#b45309}
    @media(prefers-color-scheme:dark){#__lc_ann_pop .ap-tag.pin{background:rgba(251,191,36,.18);color:#fbbf24}}
    #__lc_ann_pop .ap-cbody{font-size:13px;line-height:1.6;opacity:.86;white-space:pre-wrap;word-break:break-word;user-select:text}

    /* Model billing multiplier green bubbles inside native model selector dropdown */
    .__lc_mbubble{display:inline-flex;align-items:center;flex:none;height:18px;padding:0 7px;border-radius:999px;font-size:10.5px;font-weight:600;line-height:1;background:rgba(22,163,74,.13);color:#15803d;border:1px solid rgba(22,163,74,.28);white-space:nowrap;letter-spacing:.01em}
    .__lc_mbubble.free,.__lc_mbubble.discount{background:rgba(22,163,74,.19);color:#15803d;border-color:rgba(22,163,74,.42)}
    @media(prefers-color-scheme:dark){.__lc_mbubble{background:rgba(34,197,94,.16);color:#4ade80;border-color:rgba(74,222,128,.34)}.__lc_mbubble.free,.__lc_mbubble.discount{background:rgba(34,197,94,.24);color:#86efac;border-color:rgba(74,222,128,.5)}}

    /* Unified 3-way mode switcher (Chat | Work | Design) */
    .df-pills[data-lc-pills3="1"]{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:2px!important}
    .df-pills[data-lc-pills3="1"] .df-pill-indicator{display:none!important}
    .df-pills[data-lc-pills3="1"] button[data-mode]{padding-left:6px!important;padding-right:6px!important;min-width:0!important;justify-content:center!important;border-radius:999px!important;background:transparent!important;transition:background .14s ease,color .14s ease!important}
    .df-pills[data-lc-pills3="1"] button[data-mode] .df-pill-label{font-size:12.5px!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .df-pills[data-lc-pills3="1"] button[data-mode][data-lc-mode-active="1"]{background:rgba(37,99,235,.14)!important;color:#2563eb!important;font-weight:600!important}
    @media(prefers-color-scheme:dark){.df-pills[data-lc-pills3="1"] button[data-mode][data-lc-mode-active="1"]{background:rgba(96,165,250,.2)!important;color:#60a5fa!important}}

    /* Integrated Design Kind footer inside the native composer box */
    #__lc_composer_designbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:2px -4px -2px;padding:6px 6px 2px;border-top:1px solid rgba(0,0,0,.07);font:12.5px/1.3 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:rgba(0,0,0,.78);cursor:default;user-select:none}
    @media(prefers-color-scheme:dark){#__lc_composer_designbar{border-top-color:rgba(255,255,255,.09);color:rgba(255,255,255,.8)}}
    #__lc_composer_designbar .dleft{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0}
    #__lc_composer_designbar .dlbl{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:580;color:#2563eb;margin-right:3px;white-space:nowrap}
    @media(prefers-color-scheme:dark){#__lc_composer_designbar .dlbl{color:#60a5fa}}
    #__lc_composer_designbar .dkind{display:inline-flex;align-items:center;height:24px;padding:0 9px;border-radius:999px;border:1px solid rgba(0,0,0,.11);background:transparent;color:inherit;font:12px/1 inherit;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease,color .12s ease}
    @media(prefers-color-scheme:dark){#__lc_composer_designbar .dkind{border-color:rgba(255,255,255,.14)}}
    #__lc_composer_designbar .dkind:hover{background:rgba(0,0,0,.045);border-color:rgba(37,99,235,.4)}
    @media(prefers-color-scheme:dark){#__lc_composer_designbar .dkind:hover{background:rgba(255,255,255,.07)}}
    #__lc_composer_designbar .dkind.on{background:rgba(37,99,235,.13);border-color:rgba(37,99,235,.45);color:#2563eb;font-weight:600}
    @media(prefers-color-scheme:dark){#__lc_composer_designbar .dkind.on{background:rgba(96,165,250,.18);border-color:rgba(96,165,250,.5);color:#60a5fa}}
    #__lc_composer_designbar .dhint{font-size:11.5px;opacity:.56;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px}
    @media(max-width:740px){#__lc_composer_designbar .dhint{display:none}}

    /* Design toast */
    #__lc_design_toast{position:fixed;right:18px;top:18px;z-index:2147482400;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;background:#fff;color:#1f1e1d;border:1px solid rgba(37,99,235,.5);box-shadow:0 10px 30px rgba(0,0,0,.18);font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}
    @media(prefers-color-scheme:dark){#__lc_design_toast{background:#2d2c2a;color:#f0eee6}}

    /* Interactive / Slash Command Palette anchored right above composer */
    #__lc_slash_pop{position:fixed;z-index:2147482700;max-height:min(340px,52vh);overflow:auto;border-radius:13px;border:1px solid rgba(0,0,0,.12);background:rgba(255,255,255,.98);color:rgba(0,0,0,.9);box-shadow:0 14px 40px rgba(0,0,0,.18);padding:5px;backdrop-filter:blur(10px);font:13px/1.4 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;user-select:none}
    @media(prefers-color-scheme:dark){#__lc_slash_pop{border-color:rgba(255,255,255,.14);background:rgba(40,40,40,.98);color:rgba(255,255,255,.92);box-shadow:0 16px 48px rgba(0,0,0,.55)}}
    #__lc_slash_pop .sp-head{display:flex;align-items:center;justify-content:space-between;padding:4px 9px 6px;font-size:11px;font-weight:560;opacity:.55;border-bottom:1px solid rgba(0,0,0,.07);margin-bottom:4px}
    @media(prefers-color-scheme:dark){#__lc_slash_pop .sp-head{border-bottom-color:rgba(255,255,255,.09)}}
    #__lc_slash_pop .sp-item{display:flex;align-items:flex-start;gap:9px;padding:7px 9px;border-radius:8px;cursor:pointer;transition:background .1s ease}
    #__lc_slash_pop .sp-item:hover,#__lc_slash_pop .sp-item.on{background:rgba(37,99,235,.1)}
    @media(prefers-color-scheme:dark){#__lc_slash_pop .sp-item:hover,#__lc_slash_pop .sp-item.on{background:rgba(96,165,250,.16)}}
    #__lc_slash_pop .sp-cmd{flex:none;font:600 12.5px/1.3 "anthropic-mono",ui-monospace,Menlo,Consolas,monospace;color:#2563eb;background:rgba(37,99,235,.1);padding:2px 7px;border-radius:6px;white-space:nowrap}
    @media(prefers-color-scheme:dark){#__lc_slash_pop .sp-cmd{color:#60a5fa;background:rgba(96,165,250,.16)}}
    #__lc_slash_pop .sp-meta{min-width:0;flex:1}
    #__lc_slash_pop .sp-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    #__lc_slash_pop .sp-lbl{font-weight:580;font-size:13px}
    #__lc_slash_pop .sp-hint{font-size:11.5px;opacity:.48;font-family:"anthropic-mono",ui-monospace,Menlo,Consolas,monospace}
    #__lc_slash_pop .sp-tag{margin-left:auto;font-size:10.5px;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.06);opacity:.7}
    @media(prefers-color-scheme:dark){#__lc_slash_pop .sp-tag{background:rgba(255,255,255,.1)}}
    #__lc_slash_pop .sp-desc{font-size:12px;opacity:.68;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

    /* Categorized Model Selector Popover (GPT / Gemini / Claude / 国模 + inline hi-check) */
    #__lc_model_pop{position:fixed;z-index:2147482800;width:min(520px,calc(100vw - 20px));max-height:min(520px,78vh);display:flex;flex-direction:column;border-radius:14px;border:1px solid rgba(0,0,0,.12);background:rgba(255,255,255,.99);color:rgba(0,0,0,.9);box-shadow:0 18px 54px rgba(0,0,0,.22);overflow:hidden;font:13px/1.4 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;user-select:none}
    @media(prefers-color-scheme:dark){#__lc_model_pop{border-color:rgba(255,255,255,.14);background:rgba(36,36,36,.99);color:rgba(255,255,255,.92);box-shadow:0 20px 60px rgba(0,0,0,.6)}}
    #__lc_model_pop .mp-hd{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(0,0,0,.08);flex:none}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-hd{border-bottom-color:rgba(255,255,255,.1)}}
    #__lc_model_pop .mp-title-wrap{display:flex;align-items:center;gap:7px;min-width:0}
    #__lc_model_pop .mp-title{font-weight:620;font-size:13.5px;white-space:nowrap}
    #__lc_model_pop .mp-cnt{font-size:11px;padding:1px 7px;border-radius:999px;background:rgba(0,0,0,.06);opacity:.72;white-space:nowrap}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-cnt{background:rgba(255,255,255,.1)}}
    #__lc_model_pop .mp-acts{display:flex;align-items:center;gap:6px;flex:none}
    #__lc_model_pop .mp-btn{display:inline-flex;align-items:center;gap:5px;height:27px;padding:0 10px;border-radius:8px;border:1px solid rgba(0,0,0,.13);background:transparent;color:inherit;font:540 12px/1 inherit;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-btn{border-color:rgba(255,255,255,.16)}}
    #__lc_model_pop .mp-btn:hover:not(:disabled){background:rgba(0,0,0,.05)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-btn:hover:not(:disabled){background:rgba(255,255,255,.08)}}
    #__lc_model_pop .mp-btn:disabled{opacity:.55;cursor:wait}
    #__lc_model_pop .mp-btn.hi{background:rgba(37,99,235,.11);border-color:rgba(37,99,235,.38);color:#2563eb;font-weight:600}
    #__lc_model_pop .mp-btn.hi:hover:not(:disabled){background:rgba(37,99,235,.18)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-btn.hi{background:rgba(96,165,250,.18);border-color:rgba(96,165,250,.45);color:#60a5fa}}
    #__lc_model_pop .mp-btn.icon{padding:0 8px}
    #__lc_model_pop .mp-search-wrap{display:flex;align-items:center;gap:6px;padding:7px 12px;border-bottom:1px solid rgba(0,0,0,.07);flex:none}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-search-wrap{border-bottom-color:rgba(255,255,255,.08)}}
    #__lc_model_pop .mp-search{flex:1;min-width:0;height:29px;padding:0 10px;border-radius:8px;border:1px solid rgba(0,0,0,.12);background:rgba(0,0,0,.025);color:inherit;font:12.5px/1 inherit;outline:none}
    #__lc_model_pop .mp-search:focus{border-color:#2563eb;background:transparent}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-search{border-color:rgba(255,255,255,.14);background:rgba(255,255,255,.04)}#__lc_model_pop .mp-search:focus{border-color:#60a5fa}}
    #__lc_model_pop .mp-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px;font-size:11.5px;background:rgba(37,99,235,.07);color:#1d4ed8;border-bottom:1px solid rgba(37,99,235,.15);flex:none}
    #__lc_model_pop .mp-notice.err{background:rgba(220,38,38,.08);color:#b91c1c;border-bottom-color:rgba(220,38,38,.18)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-notice{background:rgba(96,165,250,.12);color:#93c5fd;border-bottom-color:rgba(96,165,250,.22)}#__lc_model_pop .mp-notice.err{background:rgba(248,113,113,.14);color:#fca5a5}}
    #__lc_model_pop .mp-toggle-fail{border:0;background:transparent;color:inherit;text-decoration:underline;cursor:pointer;font:540 11.5px/1 inherit;padding:0;white-space:nowrap}
    #__lc_model_pop .mp-body{display:flex;min-height:0;flex:1;overflow:hidden}
    #__lc_model_pop .mp-dirs{width:124px;flex:none;border-right:1px solid rgba(0,0,0,.08);padding:6px;display:flex;flex-direction:column;gap:3px;overflow:auto;background:rgba(0,0,0,.018)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-dirs{border-right-color:rgba(255,255,255,.09);background:rgba(255,255,255,.02)}}
    #__lc_model_pop .mp-dir{display:flex;align-items:center;gap:6px;width:100%;padding:8px 9px;border:0;border-radius:9px;background:transparent;color:inherit;font:530 12.5px/1.2 inherit;cursor:pointer;text-align:left;transition:background .1s ease,color .1s ease}
    #__lc_model_pop .mp-dir:hover{background:rgba(0,0,0,.05)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-dir:hover{background:rgba(255,255,255,.07)}}
    #__lc_model_pop .mp-dir.on{background:rgba(37,99,235,.13);color:#2563eb;font-weight:620}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-dir.on{background:rgba(96,165,250,.2);color:#60a5fa}}
    #__lc_model_pop .mp-dir-ic{font-size:13px;line-height:1;flex:none}
    #__lc_model_pop .mp-dir-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_model_pop .mp-dir-dot{width:6px;height:6px;border-radius:50%;background:#2563eb;flex:none}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-dir-dot{background:#60a5fa}}
    #__lc_model_pop .mp-dir-cnt{font-size:11px;opacity:.58;flex:none}
    #__lc_model_pop .mp-list-pane{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}
    #__lc_model_pop .mp-cat-hd{display:flex;align-items:center;justify-content:space-between;padding:7px 11px 5px;font-size:11.5px;opacity:.62;flex:none}
    #__lc_model_pop .mp-list{flex:1;overflow:auto;padding:3px 7px 8px;display:flex;flex-direction:column;gap:2px}
    #__lc_model_pop .mp-item{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:1px solid transparent;border-radius:9px;background:transparent;color:inherit;text-align:left;cursor:pointer;transition:background .1s ease,border-color .1s ease}
    #__lc_model_pop .mp-item:hover{background:rgba(0,0,0,.045)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-item:hover{background:rgba(255,255,255,.065)}}
    #__lc_model_pop .mp-item.on{background:rgba(37,99,235,.09);border-color:rgba(37,99,235,.28)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-item.on{background:rgba(96,165,250,.15);border-color:rgba(96,165,250,.36)}}
    #__lc_model_pop .mp-item.failed{opacity:.62}
    #__lc_model_pop .mp-dot{width:7px;height:7px;border-radius:50%;flex:none;background:rgba(0,0,0,.22)}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-dot{background:rgba(255,255,255,.25)}}
    #__lc_model_pop .mp-dot.ok{background:#16a34a;box-shadow:0 0 0 2px rgba(22,163,74,.2)}
    #__lc_model_pop .mp-dot.fail{background:#dc2626;box-shadow:0 0 0 2px rgba(220,38,38,.2)}
    #__lc_model_pop .mp-imain{flex:1;min-width:0}
    #__lc_model_pop .mp-itop{display:flex;align-items:center;gap:6px;min-width:0}
    #__lc_model_pop .mp-inm{font-weight:560;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #__lc_model_pop .mp-isub{font-size:11px;opacity:.56;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px;font-family:"anthropic-mono",ui-monospace,Menlo,Consolas,monospace}
    #__lc_model_pop .mp-isub.ok{color:#15803d;opacity:.85}
    #__lc_model_pop .mp-isub.fail{color:#b91c1c;opacity:.9}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-isub.ok{color:#4ade80}#__lc_model_pop .mp-isub.fail{color:#f87171}}
    #__lc_model_pop .mp-onehi{flex:none;height:22px;padding:0 7px;border-radius:6px;border:1px solid rgba(0,0,0,.13);background:transparent;color:inherit;font:540 11px/1 inherit;cursor:pointer;opacity:.65;transition:opacity .1s ease,background .1s ease}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-onehi{border-color:rgba(255,255,255,.16)}}
    #__lc_model_pop .mp-item:hover .mp-onehi,#__lc_model_pop .mp-onehi:focus{opacity:1}
    #__lc_model_pop .mp-onehi:hover:not(:disabled){background:rgba(37,99,235,.12);border-color:rgba(37,99,235,.38);color:#2563eb}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-onehi:hover:not(:disabled){background:rgba(96,165,250,.18);border-color:rgba(96,165,250,.45);color:#60a5fa}}
    #__lc_model_pop .mp-chk{flex:none;color:#2563eb;font-weight:700;font-size:14px;width:16px;text-align:center}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-chk{color:#60a5fa}}
    #__lc_model_pop .mp-empty{padding:24px 12px;text-align:center;font-size:12.5px;opacity:.58}
    #__lc_model_pop .mp-ft{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 12px;border-top:1px solid rgba(0,0,0,.08);background:rgba(0,0,0,.018);flex:none}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-ft{border-top-color:rgba(255,255,255,.09);background:rgba(255,255,255,.02)}}
    #__lc_model_pop .mp-eff-wrap{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
    #__lc_model_pop .mp-eff-lbl{font-size:11.5px;opacity:.62;margin-right:3px}
    #__lc_model_pop .mp-eff{height:23px;padding:0 8px;border-radius:7px;border:1px solid rgba(0,0,0,.12);background:transparent;color:inherit;font:530 11.5px/1 inherit;cursor:pointer}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-eff{border-color:rgba(255,255,255,.15)}}
    #__lc_model_pop .mp-eff:hover{background:rgba(0,0,0,.05)}
    #__lc_model_pop .mp-eff.on{background:rgba(37,99,235,.14);border-color:rgba(37,99,235,.45);color:#2563eb;font-weight:620}
    @media(prefers-color-scheme:dark){#__lc_model_pop .mp-eff.on{background:rgba(96,165,250,.22);border-color:rgba(96,165,250,.5);color:#60a5fa}}
    @media(max-width:520px){#__lc_model_pop .mp-dirs{width:96px}}

    /* Per-reply subtle cost & savings footer */
    .__lc_turn_cost{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;padding-top:4px;font:11.5px/1.35 "anthropic-sans","anthropic-sans-roman-fallback",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:rgba(0,0,0,.44);user-select:none}
    @media(prefers-color-scheme:dark){.__lc_turn_cost{color:rgba(255,255,255,.45)}}
    .__lc_turn_cost .tc-save{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:600;background:rgba(22,163,74,.11);color:#15803d;border:1px solid rgba(22,163,74,.22)}
    @media(prefers-color-scheme:dark){.__lc_turn_cost .tc-save{background:rgba(34,197,94,.16);color:#4ade80;border-color:rgba(74,222,128,.28)}}

    /* Christmas Holiday Theme: Santa hat visibility & snowfall canvas */
    html:not([data-xmas="1"]) .lc-xmas-hat{display:none!important}
    .lc-xmas-hat .xh-red{fill:#dc2626!important}
    .lc-xmas-hat .xh-dark{fill:#b91c1c!important}
    .lc-xmas-hat .xh-hi{fill:#ef4444!important}
    .lc-xmas-hat .xh-fur{fill:#ffffff!important;stroke:#cbd5e1!important}
    #__lc_xmas_snow{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147482100}
  `;
  (document.head || document.documentElement).appendChild(style);

  // ---- App settings & Code Mode state ----
  let authorEmail = '';
  let projects = [];
  let activeProjectId = null;
  let legacyWorkspace = '';
  let autoRun = false;
  let userPlan = 'free';
  let maxSubagents = 2;
  let userPlanMeta = null;
  const modelBillingByName = new Map(); // normalized model name -> { badge, tier, multiplier, discount_label }
  let modelCatalog = null;
  let modelPopActiveCat = null;
  let modelPopSearch = '';
  let modelPopShowFailed = false;
  let modelPopTestingAll = false;
  let modelPopSyncing = false;
  let modelPopTestingId = null;
  let modelPopNotice = '';
  let modelPopNoticeErr = false;
  let modelPopAnchor = null;
  let modelBootPollCount = 0;
  let modelBootPollTimer = null;
  const subagentsByConv = new Map(); // convId -> agent[]
  const subagentDetailCache = new Map(); // subagentId -> full detail object
  let openSubagentId = null;
  let openSubagentConvId = null;
  let currentConvWorkspace = null;
  let currentConvDesignKind = null;
  let checkedConvId = null;
  let editingSessionId = null;
  const expandedFolders = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('__lc_expanded_folders') || '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch { return new Set(); }
  })();
  const saveExpandedFolders = () => {
    try { localStorage.setItem('__lc_expanded_folders', JSON.stringify([...expandedFolders])); } catch {}
  };
  const ensureExpanded = (projId) => {
    if (!projId || expandedFolders.has(projId)) return;
    expandedFolders.add(projId);
    saveExpandedFolders();
  };
  const VALID_MODES = new Set(['chat', 'code', 'design']);
  let appMode = (() => {
    try {
      const q = new URLSearchParams(location.search).get('mode');
      if (q && VALID_MODES.has(q)) {
        sessionStorage.setItem('__lc_app_mode', q);
        return q;
      }
      const saved = sessionStorage.getItem('__lc_app_mode');
      if (saved && VALID_MODES.has(saved)) return saved;
      if (sessionStorage.getItem('__lc_code_mode') === '1') return 'code';
      return 'chat';
    } catch {
      const q = new URLSearchParams(location.search).get('mode');
      return q && VALID_MODES.has(q) ? q : 'chat';
    }
  })();
  const isWorkMode = () => appMode === 'code';
  const isDesignMode = () => appMode === 'design';
  const VALID_DESIGN_KINDS = new Set(['web', 'app', 'slides', 'poster']);
  let designKind = (() => {
    try {
      const s = sessionStorage.getItem('__lc_design_kind');
      return s && VALID_DESIGN_KINDS.has(s) ? s : 'web';
    } catch { return 'web'; }
  })();
  function setDesignKind(k) {
    if (!VALID_DESIGN_KINDS.has(k) || k === designKind) return;
    designKind = k;
    try { sessionStorage.setItem('__lc_design_kind', k); } catch {}
    lastDesignBarSig = '';
    renderComposerModeBar();
  }

  function ensureModePills() {
    const wantLabels = {
      chat: L('Chat', '对话'),
      code: L('Work', '工作'),
      design: L('Design', '设计'),
    };
    document.querySelectorAll('.df-pills').forEach((group) => {
      if (group.getAttribute('data-lc-pills3') !== '1') {
        group.setAttribute('data-lc-pills3', '1');
      }
      if (!group.querySelector('button[data-mode="design"]')) {
        const tmpl = group.querySelector('button[data-mode="code"]') || group.querySelector('button[data-mode="chat"]');
        if (tmpl) {
          const dbtn = tmpl.cloneNode(true);
          dbtn.setAttribute('data-mode', 'design');
          dbtn.setAttribute('data-lc-design-pill', '1');
          dbtn.setAttribute('aria-label', wantLabels.design);
          dbtn.removeAttribute('aria-pressed');
          const icon = dbtn.querySelector('[data-cds="Icon"]');
          if (icon) icon.innerHTML = PALETTE_SVG;
          const lbl = dbtn.querySelector('.df-pill-label');
          if (lbl) lbl.textContent = wantLabels.design;
          group.appendChild(dbtn);
        }
      }
      for (const m of ['chat', 'code', 'design']) {
        const btn = group.querySelector(`button[data-mode="${m}"]`);
        if (!btn) continue;
        const want = wantLabels[m];
        if (btn.getAttribute('aria-label') !== want) btn.setAttribute('aria-label', want);
        const lbl = btn.querySelector('.df-pill-label');
        if (lbl && lbl.textContent.trim() !== want) lbl.textContent = want;
        const shouldActive = appMode === m;
        const isActive = btn.getAttribute('data-lc-mode-active') === '1';
        if (shouldActive && !isActive) btn.setAttribute('data-lc-mode-active', '1');
        else if (!shouldActive && isActive) btn.removeAttribute('data-lc-mode-active');
      }
    });
  }
  let approvalEs = null;
  const activeApprovalIds = new Set();

  const activeProject = () => projects.find((p) => p.id === activeProjectId) || null;
  const effectiveWorkspacePath = () => activeProject()?.path || (!projects.length ? legacyWorkspace : '');
  const folderDisplayName = (proj, wsPath) => {
    if (proj?.name && proj.name !== 'Default workspace') return proj.name;
    if (wsPath) return wsPath.split(/[\\/]/).filter(Boolean).pop() || wsPath;
    return proj?.name || '';
  };
  const shortenPath = (p) => {
    if (!p) return '';
    return p.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
  };
  const currentChatId = () => {
    const m = location.pathname.match(/^\/chat\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  };
  const spaNavigate = (to) => {
    if (location.pathname + location.search === to) return;
    history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  const applyProjects = (r, { expandActive = false } = {}) => {
    if (!r || typeof r !== 'object') return;
    projects = Array.isArray(r.projects) ? r.projects : [];
    activeProjectId = r.activeProjectId || null;
    autoRun = Boolean(r.effectiveAutoRun);
    if (r.plan === 'free' || r.plan === 'paid') userPlan = r.plan;
    if (typeof r.maxSubagents === 'number') maxSubagents = r.maxSubagents;
    if (r.planInfo && typeof r.planInfo === 'object') userPlanMeta = r.planInfo;
    if (r.legacy) legacyWorkspace = r.legacy.workspace || '';
    if (expandActive && activeProjectId) ensureExpanded(activeProjectId);
    // On first visit when nothing has been expanded yet, auto-expand the active folder
    if (activeProjectId && expandedFolders.size === 0) ensureExpanded(activeProjectId);
  };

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

  let refreshTimer = null;
  const scheduleSessionRefresh = (delay = 350) => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (isWorkMode()) refreshProjects();
    }, delay);
  };

  async function refreshProjects() {
    try {
      const r = await localApi('/agent/projects');
      applyProjects(r);
      renderComposerModeBar();
      renderSidebarFolderSessions();
    } catch {}
  }

  // Sync active mode (Chat / Work / Design) & folder when opening / navigating to a /chat/<id>
  async function syncRouteConversation() {
    const cid = currentChatId();
    if (!cid) {
      checkedConvId = null;
      currentConvWorkspace = null;
      currentConvDesignKind = null;
      renderSidebarFolderSessions();
      return;
    }
    if (checkedConvId === cid) {
      renderSidebarFolderSessions();
      return;
    }
    checkedConvId = cid;
    try {
      const info = await localApi('/agent/sessions/' + encodeURIComponent(cid));
      if (currentChatId() !== cid) return;
      currentConvWorkspace = info.code_workspace || null;
      currentConvDesignKind = info.design_kind || null;
      if (currentConvWorkspace) {
        if (!isWorkMode()) setAppMode('code', { navigate: false });
        if (effectiveWorkspacePath() !== currentConvWorkspace) {
          const r = await localApi('/agent/folders/select', { method: 'POST', body: { path: currentConvWorkspace } });
          applyProjects(r, { expandActive: true });
          renderComposerModeBar();
        } else if (activeProjectId) {
          ensureExpanded(activeProjectId);
        }
        await refreshProjects();
      } else if (currentConvDesignKind && VALID_DESIGN_KINDS.has(currentConvDesignKind)) {
        designKind = currentConvDesignKind;
        try { sessionStorage.setItem('__lc_design_kind', designKind); } catch {}
        if (!isDesignMode()) setAppMode('design', { navigate: false });
        else { lastDesignBarSig = ''; renderComposerModeBar(); }
      } else if (appMode !== 'chat' && info.message_count > 0) {
        // User navigated to an existing regular Chat conversation -> switch back to Chat mode cleanly
        setAppMode('chat', { navigate: false });
      }
    } catch {
      currentConvWorkspace = null;
      currentConvDesignKind = null;
      renderSidebarFolderSessions();
    }
  }

  let promptedKey = false;
  let appVersion = '';
  let hasNativePicker = false;
  let updateInfo = null;
  let lastVerSig = '';
  let updatePollTimer = null;

  const fmtBytes = (n) => {
    const v = Number(n || 0);
    if (v >= 1024 * 1024 * 1024) return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB';
    if (v >= 1024) return (v / 1024).toFixed(0) + ' KB';
    return v + ' B';
  };

  function renderVersionBadge() {
    if (!appVersion) return;
    const logo = document.querySelector('svg[data-cds="ClaudeLogo"]');
    const host = logo?.closest('a,button,div');
    if (!host) return;
    const hasUpd = Boolean(updateInfo?.hasUpdate && updateInfo?.latestVersion);
    const label = hasUpd
      ? (updateInfo.state === 'downloading'
        ? `${L('Updating', '更新中')} ${updateInfo.percent || 0}%`
        : updateInfo.state === 'downloaded'
          ? L(`Install v${updateInfo.latestVersion}`, `安装 v${updateInfo.latestVersion}`)
          : `↑ v${updateInfo.latestVersion}`)
      : `v${appVersion}`;
    const sig = `${appLang}|${appVersion}|${hasUpd}|${label}`;
    let pill = document.getElementById('__lc_ver_pill');
    if (pill && pill.isConnected && lastVerSig === sig) return;
    lastVerSig = sig;
    if (!pill) {
      pill = document.createElement('button');
      pill.id = '__lc_ver_pill';
      pill.type = 'button';
      pill.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openUpdateModal();
      };
    }
    if (pill.parentElement !== host.parentElement) {
      host.parentElement?.insertBefore(pill, host.nextSibling);
    }
    pill.className = hasUpd ? 'has-upd' : '';
    pill.title = hasUpd
      ? L(`Fish AI v${appVersion} — v${updateInfo.latestVersion} available (click to update)`, `当前 Fish AI v${appVersion}，发现新版本 v${updateInfo.latestVersion}（点击更新）`)
      : L(`Fish AI v${appVersion} — Click to check for updates`, `当前版本 Fish AI v${appVersion} · 点击检查更新`);
    pill.innerHTML = hasUpd ? `<span class="vdot"></span><span>${esc(label)}</span>` : esc(label);
    document.getElementById('__lc_xmas_btn')?.remove();
    document.getElementById('__lc_quick_btn')?.remove();
  }

  // ---- Christmas Holiday Snowfall & Toggle ----
  let xmasSnowRaf = null;
  let xmasSnowCanvas = null;
  let xmasFlakes = [];
  let lastXmasSig = '';

  function isDarkPageSurface() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 128;
      }
    } catch {}
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches || false;
  }

  function makeSnowflake(w, h, randomY = false) {
    const layer = Math.random();
    const isCrystal = layer > 0.76;
    return {
      x: Math.random() * w,
      y: randomY ? Math.random() * h : -12 - Math.random() * 40,
      r: isCrystal ? (3.8 + Math.random() * 3.0) : (1.5 + layer * 2.6),
      vy: 0.45 + layer * 0.95,
      vx: -0.18 + Math.random() * 0.36,
      phase: Math.random() * Math.PI * 2,
      swayFreq: 0.008 + Math.random() * 0.014,
      swayAmp: 0.35 + Math.random() * 0.65,
      alpha: isCrystal ? (0.58 + Math.random() * 0.32) : (0.42 + layer * 0.42),
      crystal: isCrystal,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.014,
    };
  }

  function drawCrystalFlake(ctx, x, y, r, rot, strokeColor) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -r);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(r * 0.26, -r * 0.78);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(-r * 0.26, -r * 0.78);
      ctx.stroke();
    }
    ctx.restore();
  }

  function stopXmasSnow() {
    if (xmasSnowRaf) { cancelAnimationFrame(xmasSnowRaf); xmasSnowRaf = null; }
    if (xmasSnowCanvas) { xmasSnowCanvas.remove(); xmasSnowCanvas = null; }
    xmasFlakes = [];
  }

  function startXmasSnow() {
    if (!xmasMode) { stopXmasSnow(); return; }
    if (xmasSnowCanvas && xmasSnowCanvas.isConnected && xmasSnowRaf) return;
    if (!document.body) return;
    stopXmasSnow();
    const canvas = document.createElement('canvas');
    canvas.id = '__lc_xmas_snow';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    xmasSnowCanvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const targetCount = Math.min(62, Math.max(36, Math.round((w * h) / 22000)));
      while (xmasFlakes.length < targetCount) xmasFlakes.push(makeSnowflake(w, h, true));
      if (xmasFlakes.length > targetCount) xmasFlakes.length = targetCount;
    };
    resize();
    canvas._onResize = resize;

    let tick = 0;
    const step = () => {
      if (!xmasMode || !canvas.isConnected) { xmasSnowRaf = null; return; }
      xmasSnowRaf = requestAnimationFrame(step);
      if (document.hidden) return;
      tick++;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dark = isDarkPageSurface();
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < xmasFlakes.length; i++) {
        const f = xmasFlakes[i];
        f.y += f.vy;
        f.x += f.vx + Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp;
        f.rot += f.vrot;
        if (f.y > h + 16) {
          xmasFlakes[i] = makeSnowflake(w, h, false);
          continue;
        }
        if (f.x < -16) f.x = w + 12;
        else if (f.x > w + 16) f.x = -12;

        if (f.crystal) {
          const col = dark
            ? `rgba(224,242,254,${f.alpha.toFixed(2)})`
            : `rgba(59,130,246,${(f.alpha * 0.56).toFixed(2)})`;
          drawCrystalFlake(ctx, f.x, f.y, f.r, f.rot, col);
        } else {
          // Soft glowing snowflake visible on both crisp white and dark themes
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fillStyle = dark
            ? `rgba(255,255,255,${f.alpha.toFixed(2)})`
            : `rgba(96,165,250,${(f.alpha * 0.58).toFixed(2)})`;
          ctx.fill();
          if (!dark && f.r >= 2.2) {
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r * 0.48, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255,255,255,${Math.min(0.95, f.alpha + 0.15).toFixed(2)})`;
            ctx.fill();
          }
        }
      }
    };
    xmasSnowRaf = requestAnimationFrame(step);
  }

  let quickShortcuts = { quickAsk: navigator.platform?.includes('Mac') ? 'Option+Space' : 'Alt+Space', screenshotAsk: navigator.platform?.includes('Mac') ? 'Option+Shift+S' : 'Alt+Shift+S' };

  function shortShortcutBadge(sc) {
    const s = String(sc || '');
    return s.replace(/^Option\+/i, '⌥').replace(/^Command\+/i, '⌘');
  }

  window.addEventListener('resize', () => {
    if (xmasSnowCanvas?._onResize) xmasSnowCanvas._onResize();
  });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { if (xmasMode) startXmasSnow(); });
  } else if (xmasMode) {
    startXmasSnow();
  }

  async function checkAppUpdate(refresh = false) {
    try {
      const r = await localApi(`/app/update?check=1${refresh ? '&refresh=1' : ''}`);
      if (r && r.currentVersion) {
        appVersion = r.currentVersion;
        updateInfo = r;
        lastVerSig = '';
        renderVersionBadge();
        renderUpdateModalIfOpen();
      }
      return r;
    } catch { return null; }
  }

  function startUpdatePolling() {
    if (updatePollTimer) return;
    updatePollTimer = setInterval(async () => {
      try {
        const r = await localApi('/app/update');
        if (r) {
          updateInfo = r;
          lastVerSig = '';
          renderVersionBadge();
          renderUpdateModalIfOpen();
          if (r.state !== 'downloading' && r.state !== 'checking' && r.state !== 'installing') {
            clearInterval(updatePollTimer);
            updatePollTimer = null;
          }
        }
      } catch {}
    }, 600);
  }

  function renderUpdateModalIfOpen() {
    const wrap = document.getElementById('__lc_upd_modal');
    if (!wrap) return;
    const u = updateInfo || { currentVersion: appVersion || '—', latestVersion: appVersion || '—', state: 'idle', hasUpdate: false };
    const statusLine = u.state === 'checking'
      ? L('Checking for updates…', '正在检查更新…')
      : u.state === 'downloading'
        ? L(`Downloading v${u.latestVersion}… ${u.percent || 0}% (${fmtBytes(u.downloadedBytes)}${u.totalBytes ? ' / ' + fmtBytes(u.totalBytes) : ''}${u.speedBps ? ' · ' + fmtBytes(u.speedBps) + '/s' : ''})`,
            `正在下载 v${u.latestVersion}… ${u.percent || 0}%（${fmtBytes(u.downloadedBytes)}${u.totalBytes ? ' / ' + fmtBytes(u.totalBytes) : ''}${u.speedBps ? ' · ' + fmtBytes(u.speedBps) + '/s' : ''}）`)
        : u.state === 'downloaded'
          ? L(`v${u.latestVersion} downloaded and ready to install.`, `v${u.latestVersion} 已下载完成，点击下方按钮立即安装。`)
          : u.state === 'installing'
            ? L('Installing update and restarting Fish AI…', '正在安装更新并重启 Fish AI…')
            : u.state === 'error'
              ? `${L('Update error:', '更新失败：')} ${u.error || ''}`
              : u.hasUpdate
                ? L(`New version v${u.latestVersion} is available!`, `发现新版本 v${u.latestVersion}，可一键自动更新！`)
                : L('You are already on the latest version.', '当前已是最新版本。');

    const progressHtml = (u.state === 'downloading' || u.state === 'downloaded')
      ? `<div class="upbar"><div class="upfill" style="width:${Math.max(2, Math.min(100, u.percent || 0))}%"></div></div>`
      : '';
    const notesHtml = u.releaseNotes
      ? `<div class="unotes">${esc(u.releaseNotes)}</div>`
      : '';
    const srcLabel = u.source === 'cos'
      ? L('Source: Tencent Cloud Beijing (Fast)', '加速源：腾讯云北京高速节点')
      : u.source === 'github'
        ? L('Source: GitHub Releases Mirror', '加速源：GitHub 加速镜像')
        : '';

    let primaryBtn = '';
    if (u.state === 'downloaded') {
      primaryBtn = `<button type="button" class="ok" id="__lc_upd_install">${L('Install & Restart', '立即安装并重启')}</button>`;
    } else if (u.state === 'downloading') {
      primaryBtn = `<button type="button" id="__lc_upd_cancel">${L('Cancel download', '取消下载')}</button>`;
    } else if (u.state === 'installing') {
      primaryBtn = `<button type="button" class="ok" disabled>${L('Installing…', '正在安装…')}</button>`;
    } else if (u.hasUpdate) {
      primaryBtn = `<button type="button" class="ok" id="__lc_upd_dl">${L('Download Update', '立即下载更新')}</button>`;
    }

    wrap.innerHTML = `
      <div class="ubox">
        <div class="uhead">
          <h3><img src="/_local/fish-icon.svg" width="20" height="20" alt=""> ${L('Fish AI Version & Update', 'Fish AI 版本与更新')}</h3>
          <button type="button" style="border:0;font-size:18px;padding:2px 7px;opacity:.65" id="__lc_upd_x">×</button>
        </div>
        <div class="uver">
          <div>
            <div><b>${L('Current:', '当前版本：')}</b> <code>v${esc(u.currentVersion || appVersion)}</code>${u.hasUpdate ? ` &nbsp;→&nbsp; <b style="color:#2563eb">${L('Latest:', '最新版本：')} v${esc(u.latestVersion)}</b>` : ''}</div>
            <div style="font-size:12px;opacity:.65;margin-top:2px">${esc(statusLine)}</div>
            ${srcLabel ? `<div style="font-size:11px;opacity:.5;margin-top:2px">${esc(srcLabel)}</div>` : ''}
          </div>
        </div>
        ${progressHtml}
        ${notesHtml}
        <div class="ufoot">
          <button type="button" id="__lc_upd_chk" ${u.state === 'checking' || u.state === 'downloading' || u.state === 'installing' ? 'disabled' : ''}>${L('Check again', '重新检查')}</button>
          ${primaryBtn}
          <button type="button" id="__lc_upd_close">${L('Close', '关闭')}</button>
        </div>
      </div>
    `;
    const close = () => wrap.remove();
    wrap.querySelector('#__lc_upd_x').onclick = close;
    wrap.querySelector('#__lc_upd_close').onclick = close;
    wrap.querySelector('#__lc_upd_chk').onclick = async () => {
      if (updateInfo) updateInfo.state = 'checking';
      renderUpdateModalIfOpen();
      await checkAppUpdate(true);
    };
    const dlBtn = wrap.querySelector('#__lc_upd_dl');
    if (dlBtn) {
      dlBtn.onclick = async () => {
        try {
          updateInfo = await localApi('/app/update/download', { method: 'POST', body: {} });
          renderVersionBadge();
          renderUpdateModalIfOpen();
          startUpdatePolling();
        } catch (e) {
          if (updateInfo) { updateInfo.state = 'error'; updateInfo.error = e.message; }
          renderUpdateModalIfOpen();
        }
      };
    }
    const cancelBtn = wrap.querySelector('#__lc_upd_cancel');
    if (cancelBtn) {
      cancelBtn.onclick = async () => {
        try {
          updateInfo = await localApi('/app/update/cancel', { method: 'POST', body: {} });
          renderVersionBadge();
          renderUpdateModalIfOpen();
        } catch {}
      };
    }
    const instBtn = wrap.querySelector('#__lc_upd_install');
    if (instBtn) {
      instBtn.onclick = async () => {
        if (updateInfo) updateInfo.state = 'installing';
        renderUpdateModalIfOpen();
        try {
          const r = await localApi('/app/update/install', { method: 'POST', body: {} });
          if (r?.mode === 'reveal') {
            updateInfo = await localApi('/app/update');
            renderUpdateModalIfOpen();
          }
        } catch (e) {
          if (updateInfo) { updateInfo.state = 'error'; updateInfo.error = e.message; }
          renderUpdateModalIfOpen();
        }
      };
    }
  }

  function openUpdateModal() {
    document.getElementById('__lc_upd_modal')?.remove();
    const wrap = document.createElement('div');
    wrap.id = '__lc_upd_modal';
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.remove(); });
    document.body.appendChild(wrap);
    renderUpdateModalIfOpen();
    if (!updateInfo || updateInfo.state === 'idle') {
      checkAppUpdate(true);
    } else if (updateInfo.state === 'downloading') {
      startUpdatePolling();
    }
  }

  const loadSettings = () => {
    localApi('/settings')
      .then((s) => {
        authorEmail = s.authorEmail || '';
        if (s.appVersion) { appVersion = s.appVersion; lastVerSig = ''; renderVersionBadge(); }
        if (s.shortcuts && typeof s.shortcuts === 'object') {
          quickShortcuts = { ...quickShortcuts, ...s.shortcuts };
          syncSidebarExtraRows();
        }
        hasNativePicker = Boolean(s.hasNativePicker);
        if (s.language === 'zh' || s.language === 'en') applyAppLang(s.language, { persist: false });
        if (s.agent?.workspace) legacyWorkspace = s.agent.workspace;
        const tlist = s.modelDiscovery?.testList;
        if (Array.isArray(tlist)) {
          modelBillingByName.clear();
          for (const m of tlist) {
            if (m?.name && m?.billing?.badge) {
              modelBillingByName.set(m.name.trim().toLowerCase(), m.billing);
            }
          }
          decorateModelSelectorBubbles();
        }
        if (!promptedKey && s.effective && !s.effective.hasToken) {
          promptedKey = true;
          setTimeout(() => overlay('/_local/settings.html'), 600);
        }
      })
      .catch(() => {});
    localApi('/agent/projects')
      .then((r) => {
        applyProjects(r);
        renderComposerModeBar();
        renderSidebarFolderSessions();
        syncRouteConversation();
      })
      .catch(() => {});
    localApi('/commands')
      .then((r) => {
        if (r && (Array.isArray(r.builtin) || Array.isArray(r.skills))) {
          slashCatalog = { builtin: r.builtin || [], skills: r.skills || [] };
        }
      })
      .catch(() => {});
    loadModelCatalog();
  };
  loadSettings();

  // ---- Interactive / Slash Command Palette (/goal, /plan, /team, /review, /grill, /compact, /clear + custom skills) ----
  let slashCatalog = { builtin: [], skills: [] };
  let slashFiltered = [];
  let slashActiveIdx = 0;
  let lastSlashQuery = null;

  function closeSlashPop() {
    document.getElementById('__lc_slash_pop')?.remove();
    slashFiltered = [];
    slashActiveIdx = 0;
    lastSlashQuery = null;
  }

  function getComposerInputEl() {
    return document.querySelector('[data-testid="chat-input"]');
  }

  function getComposerPlainText(el) {
    if (!el) return '';
    return String(el.innerText || el.textContent || '').replace(/\u200B/g, '').replace(/\r/g, '');
  }

  function replaceComposerText(el, nextText) {
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    try {
      document.execCommand('insertText', false, nextText);
    } catch {
      el.textContent = nextText;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  const ZERO_ARG_SLASH_CMDS = new Set(['compact', 'context', 'init', 'security-review', 'recap', 'doctor']);

  function applySlashSelection(item) {
    if (!item) return;
    const inp = getComposerInputEl();
    closeSlashPop();
    if (item.cmd === 'clear') {
      replaceComposerText(inp, '');
      checkedConvId = null;
      spaNavigate('/new');
      return;
    }
    const suffix = ZERO_ARG_SLASH_CMDS.has(item.cmd) ? '' : ' ';
    replaceComposerText(inp, '/' + item.cmd + suffix);
  }

  function renderSlashPop(anchorInput, queryStr) {
    const modeKey = appMode === 'code' ? 'work' : appMode;
    const all = [...(slashCatalog.builtin || []), ...(slashCatalog.skills || [])].filter(
      (c) => !Array.isArray(c.modes) || c.modes.includes(modeKey)
    );
    const q = String(queryStr || '').toLowerCase();
    const scoreOf = (c) => {
      if (!q) return 0;
      const cmd = String(c.cmd || '').toLowerCase();
      if (cmd === q) return 0;
      if (cmd.startsWith(q)) return 1;
      if (cmd.includes(q)) return 2;
      if (String(c.labelZh || '').toLowerCase().includes(q) || String(c.labelEn || '').toLowerCase().includes(q)) return 3;
      if (String(c.descZh || '').toLowerCase().includes(q) || String(c.descEn || '').toLowerCase().includes(q)) return 4;
      return -1;
    };
    const matched = all
      .map((c, origIdx) => ({ c, s: scoreOf(c), origIdx }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => (a.s - b.s) || (a.origIdx - b.origIdx))
      .map((x) => x.c);
    if (!matched.length) {
      closeSlashPop();
      return;
    }
    if (q !== lastSlashQuery) {
      slashActiveIdx = 0;
      lastSlashQuery = q;
    }
    slashFiltered = matched;
    if (slashActiveIdx >= matched.length) slashActiveIdx = 0;

    const card = anchorInput.closest('.rounded-composer') || anchorInput;
    const rect = card.getBoundingClientRect();
    let pop = document.getElementById('__lc_slash_pop');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = '__lc_slash_pop';
      pop.addEventListener('mousedown', (e) => {
        e.preventDefault(); // preserve focus inside ProseMirror
        e.stopPropagation();
      });
      document.body.appendChild(pop);
    }

    const rowsHtml = matched.map((c, idx) => {
      const lbl = appLang === 'zh' ? (c.labelZh || c.cmd) : (c.labelEn || c.cmd);
      const desc = appLang === 'zh' ? (c.descZh || '') : (c.descEn || '');
      const hint = appLang === 'zh' ? (c.argsHintZh || '') : (c.argsHintEn || '');
      return `
        <div class="sp-item ${idx === slashActiveIdx ? 'on' : ''}" data-sidx="${idx}">
          <span class="sp-cmd">/${esc(c.cmd)}</span>
          <div class="sp-meta">
            <div class="sp-top">
              <span class="sp-lbl">${esc(lbl)}</span>
              ${hint ? `<span class="sp-hint">${esc(hint)}</span>` : ''}
              ${c.nativeSdk ? `<span class="sp-tag">SDK</span>` : ''}
              ${c.isSkill ? `<span class="sp-tag">${L('Skill', '技能')}</span>` : ''}
            </div>
            <div class="sp-desc">${esc(desc)}</div>
          </div>
        </div>`;
    }).join('');

    pop.innerHTML = `
      <div class="sp-head">
        <span>${L('Slash Commands & Skills', '斜杠命令与自定义技能')}</span>
        <span>${L('↑↓ select · Tab/Enter insert · Esc close', '↑↓ 选择 · Tab/Enter 填入 · Esc 关闭')}</span>
      </div>
      ${rowsHtml}
    `;

    const spaceAbove = rect.top - 14;
    const spaceBelow = window.innerHeight - rect.bottom - 14;
    const placeAbove = spaceAbove >= 260 || spaceAbove >= spaceBelow;
    pop.style.maxHeight = Math.max(160, Math.min(310, Math.floor(placeAbove ? spaceAbove : spaceBelow))) + 'px';
    pop.style.width = Math.min(Math.max(rect.width, 320), window.innerWidth - 24) + 'px';
    const popH = pop.offsetHeight || 240;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 12));
    const top = placeAbove ? Math.max(12, rect.top - popH - 8) : (rect.bottom + 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';

    pop.onclick = (e) => {
      const row = e.target.closest('.sp-item[data-sidx]');
      if (!row) return;
      const idx = Number(row.dataset.sidx);
      if (slashFiltered[idx]) applySlashSelection(slashFiltered[idx]);
    };
  }

  function updateSlashPalette() {
    const inp = getComposerInputEl();
    if (!inp || (!inp.contains(document.activeElement) && document.activeElement !== inp)) {
      closeSlashPop();
      return;
    }
    const raw = getComposerPlainText(inp).replace(/^\s+/, '').replace(/\n+$/, '');
    const m = raw.match(/^\/([^\s\n]*)$/);
    if (!m) {
      closeSlashPop();
      return;
    }
    renderSlashPop(inp, m[1] || '');
  }

  document.addEventListener('input', (e) => {
    const inp = getComposerInputEl();
    if (inp && (e.target === inp || inp.contains(e.target))) {
      requestAnimationFrame(updateSlashPalette);
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    const inp = getComposerInputEl();
    if (!inp || (e.target !== inp && !inp.contains(e.target))) return;

    const pop = document.getElementById('__lc_slash_pop');
    if (pop && slashFiltered.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        slashActiveIdx = (slashActiveIdx + 1) % slashFiltered.length;
        renderSlashPop(inp, (getComposerPlainText(inp).trim().slice(1) || ''));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        slashActiveIdx = (slashActiveIdx - 1 + slashFiltered.length) % slashFiltered.length;
        renderSlashPop(inp, (getComposerPlainText(inp).trim().slice(1) || ''));
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
        const chosen = slashFiltered[slashActiveIdx];
        const curRaw = getComposerPlainText(inp).trim();
        // If user already typed an exact zero-arg command (e.g. /compact, /context, /init) and presses Enter, let it submit!
        if (e.key === 'Enter' && chosen && curRaw === '/' + chosen.cmd && ZERO_ARG_SLASH_CMDS.has(chosen.cmd)) {
          closeSlashPop();
          return;
        }
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        if (chosen) applySlashSelection(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        closeSlashPop();
        return;
      }
    }

    // Intercept bare `/clear` submission even when palette was closed
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      const curRaw = getComposerPlainText(inp).trim();
      if (curRaw === '/clear') {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        replaceComposerText(inp, '');
        checkedConvId = null;
        spaNavigate('/new');
      }
    }
  }, true);

  document.addEventListener('mousedown', (e) => {
    const pop = document.getElementById('__lc_slash_pop');
    if (!pop) return;
    const inp = getComposerInputEl();
    if (!pop.contains(e.target) && (!inp || !inp.contains(e.target))) {
      closeSlashPop();
    }
  }, true);

  // ---- Patch history.pushState / replaceState so SPA navigation keeps sidebar & composer in sync ----
  for (const fnName of ['pushState', 'replaceState']) {
    const orig = history[fnName].bind(history);
    history[fnName] = function (...args) {
      const out = orig(...args);
      setTimeout(() => {
        syncRouteConversation();
        renderComposerModeBar();
        renderSubagentStrip();
        renderSidebarFolderSessions();
      }, 0);
      return out;
    };
  }
  window.addEventListener('popstate', () => {
    setTimeout(() => {
      syncRouteConversation();
      renderComposerModeBar();
      renderSubagentStrip();
      renderSidebarFolderSessions();
    }, 0);
  });

  // ---- Video Upload + Keyframe Extraction & Browser PDF Page Rendering (macOS & Windows zero-dep!) ----
  const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|mkv|avi|ogv|3gp|mpeg|mpg)$/i;
  const isVideoFile = (f) => Boolean(f && (/^video\//i.test(f.type || '') || VIDEO_EXT_RE.test(f.name || '')));
  const isPdfFile = (f) => Boolean(f && (/^application\/pdf$/i.test(f.type || '') || /\.pdf$/i.test(f.name || '')));
  const pendingVideoUploads = []; // [{ id, file_uuid, name, size, thumbUrl, status, duration, framesCount }]
  const pendingFramePromises = new Set();
  let pdfjsModPromise = null;

  function ensureVideoTrayStyle() {
    if (document.getElementById('__lc_vtray_css')) return;
    const st = document.createElement('style');
    st.id = '__lc_vtray_css';
    st.textContent = `
      #__lc_video_tray{display:flex;flex-wrap:wrap;gap:8px;padding:8px 12px 2px;align-items:center}
      #__lc_video_tray:empty{display:none}
      .lc-vchip{display:inline-flex;align-items:center;gap:8px;padding:5px 9px 5px 6px;border-radius:10px;border:1px solid rgba(37,99,235,.22);background:rgba(37,99,235,.06);font-size:12px;max-width:280px;color:inherit}
      .lc-vchip .vt{width:40px;height:28px;border-radius:6px;object-fit:cover;background:#0f172a;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px}
      .lc-vchip .vm{min-width:0;display:flex;flex-direction:column;gap:1px}
      .lc-vchip .vn{font-weight:560;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lc-vchip .vs{font-size:11px;opacity:.68;white-space:nowrap}
      .lc-vchip .vx{border:0;background:transparent;color:inherit;opacity:.6;cursor:pointer;font-size:15px;line-height:1;padding:2px 4px;border-radius:6px}
      .lc-vchip .vx:hover{opacity:1;background:rgba(0,0,0,.08)}
    `;
    document.head.appendChild(st);
  }

  function renderVideoTray() {
    ensureVideoTrayStyle();
    const card = document.querySelector('.rounded-composer');
    if (!card) return;
    let tray = document.getElementById('__lc_video_tray');
    if (!pendingVideoUploads.length) {
      if (tray) tray.remove();
      return;
    }
    if (!tray) {
      tray = document.createElement('div');
      tray.id = '__lc_video_tray';
      card.insertBefore(tray, card.firstChild);
    }
    tray.innerHTML = pendingVideoUploads.map((v) => {
      const thumb = v.thumbUrl
        ? `<img class="vt" src="${esc(v.thumbUrl)}" alt="">`
        : `<span class="vt">🎬</span>`;
      const stat = v.status === 'ready'
        ? (v.framesCount > 0
            ? L(`Native + ${v.framesCount} frames${v.duration ? ' · ' + v.duration.toFixed(1) + 's' : ''}`, `原生视频 + ${v.framesCount} 关键帧${v.duration ? ' · ' + v.duration.toFixed(1) + 's' : ''}`)
            : L('Video ready (native)', '原生视频已就绪'))
        : v.status === 'error'
          ? L('Upload failed', '上传失败')
          : L('Preparing video…', '正在准备视频…');
      return `<div class="lc-vchip" data-vid="${esc(v.id)}">${thumb}<div class="vm"><span class="vn" title="${esc(v.name)}">${esc(v.name)}</span><span class="vs">${esc(stat)}</span></div><button type="button" class="vx" data-vrm="${esc(v.id)}" title="${L('Remove', '移除')}">×</button></div>`;
    }).join('');
    tray.onclick = (e) => {
      const rm = e.target.closest('button[data-vrm]');
      if (!rm) return;
      const idx = pendingVideoUploads.findIndex((x) => x.id === rm.dataset.vrm);
      if (idx >= 0) pendingVideoUploads.splice(idx, 1);
      renderVideoTray();
    };
  }

  async function extractVideoFramesInBrowser(file, maxFrames = 6) {
    const objUrl = URL.createObjectURL(file);
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = objUrl;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('video metadata timeout')), 12000);
        video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
        video.onerror = () => { clearTimeout(timer); reject(new Error('unsupported video codec')); };
      });
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 360;
      const scale = Math.min(1, 960 / Math.max(vw, vh));
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      const count = duration > 1.2 ? maxFrames : duration > 0.3 ? Math.min(4, maxFrames) : 1;
      const times = count === 1
        ? [Math.min(0.1, duration * 0.5)]
        : Array.from({ length: count }, (_, i) => Math.max(0.05, Math.min(duration - 0.05, duration * (0.06 + (0.88 * i) / (count - 1)))));
      const frames = [];
      let thumbUrl = '';
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 2500);
          const onSeeked = () => { clearTimeout(timer); video.removeEventListener('seeked', onSeeked); resolve(); };
          video.addEventListener('seeked', onSeeked);
          try { video.currentTime = t; } catch { clearTimeout(timer); resolve(); }
        });
        ctx.drawImage(video, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (!thumbUrl) thumbUrl = dataUrl;
        const b64 = dataUrl.split(',')[1] || '';
        if (b64) {
          frames.push({
            label: `Frame ${i + 1}/${times.length} at ${t.toFixed(1)}s`,
            media_type: 'image/jpeg',
            data: b64,
          });
        }
      }
      return { meta: { duration, width: vw, height: vh }, frames, thumbUrl };
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  async function renderPdfPagesInBrowser(file, maxPages = 6) {
    try {
      if (!pdfjsModPromise) pdfjsModPromise = import('/_local/pdfjs/pdfjs.mjs');
      const pdfjs = await pdfjsModPromise;
      const buf = new Uint8Array(await file.arrayBuffer());
      const loadingTask = pdfjs.getDocument({ data: buf, useSystemFonts: true, isEvalSupported: false });
      const pdf = await loadingTask.promise;
      const totalPages = Number(pdf.numPages || 0);
      const limit = Math.min(totalPages, maxPages);
      const frames = [];
      for (let p = 1; p <= limit; p++) {
        const page = await pdf.getPage(p);
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(1.8, 1280 / Math.max(baseVp.width || 800, baseVp.height || 1000));
        const vp = page.getViewport({ scale: Math.max(0.8, scale) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        const b64 = dataUrl.split(',')[1] || '';
        if (b64) {
          frames.push({
            label: `Page ${p}/${totalPages}`,
            media_type: 'image/jpeg',
            data: b64,
          });
        }
      }
      try { await pdf.destroy?.(); } catch {}
      return { meta: { pages: totalPages }, frames };
    } catch (e) {
      console.warn('[Fish AI] browser PDF render fallback to server extractor:', e?.message || e);
      return null;
    }
  }

  function trackFramePromise(p) {
    pendingFramePromises.add(p);
    p.finally(() => pendingFramePromises.delete(p));
    return p;
  }

  function handleVideoUpload(file) {
    const item = {
      id: 'vid_' + Math.random().toString(36).slice(2, 10),
      file_uuid: null,
      name: file.name || 'video.mp4',
      size: file.size || 0,
      thumbUrl: '',
      status: 'uploading',
      duration: 0,
      framesCount: 0,
    };
    pendingVideoUploads.push(item);
    renderVideoTray();

    const job = (async () => {
      try {
        const fd = new FormData();
        fd.append('file', file, file.name);
        const [upRes, extracted] = await Promise.all([
          origFetch('/api/00000000-0000-4000-8000-000000000001/upload', { method: 'POST', body: fd }).then((r) => r.json()),
          extractVideoFramesInBrowser(file).catch(() => null),
        ]);
        if (!upRes?.file_uuid) throw new Error('upload missing file_uuid');
        item.file_uuid = upRes.file_uuid;
        if (extracted?.frames?.length) {
          item.thumbUrl = extracted.thumbUrl || '';
          item.duration = extracted.meta?.duration || 0;
          item.framesCount = extracted.frames.length;
          await localApi(`/uploads/${encodeURIComponent(upRes.file_uuid)}/frames`, {
            method: 'POST',
            body: { kind: 'video', meta: extracted.meta, frames: extracted.frames },
          }).catch(() => {});
        }
        item.status = 'ready';
      } catch (e) {
        console.error('[Fish AI] video upload failed:', e);
        item.status = 'error';
      }
      renderVideoTray();
    })();
    trackFramePromise(job);
  }

  function patchFileInputs() {
    document.querySelectorAll('input[type="file"][data-testid="file-upload"], input[type="file"][accept*=".pdf"]').forEach((inp) => {
      const acc = inp.getAttribute('accept') || '';
      if (acc && !acc.includes('.mp4')) {
        // Put video extensions at the FRONT so Windows Open File Dialog never truncates them!
        inp.setAttribute('accept', '.mp4,.mov,.webm,.m4v,.mkv,.avi,.ogv,.3gp,' + acc + ',video/*');
      }
    });
  }

  // Allow pressing Enter in an empty composer when a video is attached (auto-fills a clean default prompt)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !pendingVideoUploads.length) return;
    const inp = getComposerInputEl();
    if (!inp || (e.target !== inp && !inp.contains(e.target))) return;
    if (getComposerPlainText(inp).trim()) return;
    e.preventDefault();
    e.stopPropagation();
    replaceComposerText(inp, L('Please analyze this video.', '请分析这个视频的内容。'));
    setTimeout(() => {
      const sendBtn = document.querySelector('[data-testid="chat-input-send"]');
      if (sendBtn && !sendBtn.disabled) sendBtn.click();
    }, 60);
  }, true);

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (!(inp instanceof HTMLInputElement) || inp.type !== 'file' || !inp.files?.length) return;
    const all = Array.from(inp.files);
    const videos = all.filter(isVideoFile);
    if (!videos.length) return;
    const others = all.filter((f) => !isVideoFile(f));
    videos.forEach(handleVideoUpload);
    if (!others.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      try { inp.value = ''; } catch {}
    } else {
      try {
        const dt = new DataTransfer();
        others.forEach((f) => dt.items.add(f));
        inp.files = dt.files;
      } catch {}
    }
  }, true);

  document.addEventListener('drop', (e) => {
    if (!e.target?.closest?.('.rounded-composer,[data-testid="chat-input"]')) return;
    const files = Array.from(e.dataTransfer?.files || []);
    const videos = files.filter(isVideoFile);
    if (!videos.length) return;
    videos.forEach(handleVideoUpload);
    if (videos.length === files.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  // ---- Patch window.fetch to attach Work/Design headers, video attachments, and PDF visual rendering ----
  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input?.url || '';
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const isUpload = method === 'POST' && /\/api\/(?:organizations\/)?[^/]+(?:\/projects\/[^/]+)?\/upload(\?|$)/.test(url);
      const isCreateConv = method === 'POST' && /\/chat_conversations(\?|$)/.test(url);
      const isCompletion = /\/chat_conversations\/[^/]+\/(retry_)?completion2?(\?|$)/.test(url);
      const isTitle = method === 'POST' && /\/chat_conversations\/[^/]+\/title(\?|$)/.test(url);

      // Hook PDF uploads to automatically render page images in Chromium canvas (for embedded charts/photos/scans!)
      if (isUpload && init?.body instanceof FormData) {
        let pdfFile = null;
        for (const [, val] of init.body.entries()) {
          if (val instanceof File && isPdfFile(val)) { pdfFile = val; break; }
        }
        if (pdfFile) {
          const pdfRenderPromise = renderPdfPagesInBrowser(pdfFile);
          const upPromise = origFetch.apply(this, arguments);
          const syncJob = upPromise.then(async (resp) => {
            if (!resp.ok) return;
            const j = await resp.clone().json().catch(() => null);
            const rendered = await pdfRenderPromise;
            if (j?.file_uuid && rendered?.frames?.length) {
              await localApi(`/uploads/${encodeURIComponent(j.file_uuid)}/frames`, {
                method: 'POST',
                body: { kind: 'pdf', meta: rendered.meta, frames: rendered.frames },
              }).catch(() => {});
            }
          }).catch(() => {});
          trackFramePromise(syncJob);
          return upPromise;
        }
      }

      const applySelectedModelToInit = (baseInit) => {
        const active = modelCatalog?.active;
        if (!active?.model) return baseInit;
        const nextInit = baseInit ? { ...baseInit } : {};
        try {
          const rawBody = typeof nextInit.body === 'string' ? nextInit.body : null;
          if (rawBody) {
            const parsed = JSON.parse(rawBody);
            if (parsed && typeof parsed === 'object') {
              parsed.model = active.model;
              if (!active.bare && active.effort) parsed.effort = active.effort;
              else if (active.bare && 'effort' in parsed) delete parsed.effort;
              nextInit.body = JSON.stringify(parsed);
            }
          }
        } catch {}
        return nextInit;
      };

      const prepareCompletionInit = async (baseInit) => {
        if (pendingFramePromises.size) {
          await Promise.race([
            Promise.allSettled([...pendingFramePromises]),
            new Promise((r) => setTimeout(r, 15000)),
          ]);
        }
        let nextInit = applySelectedModelToInit(baseInit);
        const readyVids = pendingVideoUploads.filter((v) => v.file_uuid).map((v) => v.file_uuid);
        if (!readyVids.length) return nextInit;
        nextInit = nextInit ? { ...nextInit } : {};
        try {
          const rawBody = typeof nextInit.body === 'string' ? nextInit.body : null;
          if (rawBody) {
            const parsed = JSON.parse(rawBody);
            const prevFiles = Array.isArray(parsed.files) ? parsed.files : [];
            parsed.files = [...new Set([...prevFiles, ...readyVids])];
            nextInit.body = JSON.stringify(parsed);
          }
        } catch {}
        pendingVideoUploads.length = 0;
        renderVideoTray();
        return nextInit;
      };

      if (isWorkMode() && (isCompletion || isCreateConv)) {
        const wsPath = effectiveWorkspacePath();
        if (!wsPath) {
          if (isCompletion && !document.getElementById('__lc_wspick')) openFolderPicker();
          return origFetch.apply(this, arguments);
        }
        const nextInit = init ? { ...init } : {};
        const hdrs = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
        hdrs.set('x-code-mode', '1');
        hdrs.set('x-local-app', '1');
        hdrs.set('x-code-workspace', encodeURIComponent(wsPath));
        if (isCompletion) hdrs.set('x-code-autorun', autoRun ? '1' : '0');
        nextInit.headers = hdrs;
        currentConvWorkspace = wsPath;
        currentConvDesignKind = null;
        const p = isCompletion
          ? prepareCompletionInit(nextInit).then((finalInit) => origFetch(input, finalInit))
          : origFetch(input, applySelectedModelToInit(nextInit));
        if (isCompletion) scheduleCostRefreshAfterStream(p);
        p.then(() => scheduleSessionRefresh(isCreateConv ? 250 : 600)).catch(() => {});
        return p;
      }
      if (isDesignMode() && (isCompletion || isCreateConv)) {
        const nextInit = init ? { ...init } : {};
        const hdrs = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
        hdrs.set('x-design-mode', '1');
        hdrs.set('x-design-kind', designKind);
        hdrs.set('x-local-app', '1');
        nextInit.headers = hdrs;
        currentConvDesignKind = designKind;
        const p = isCompletion
          ? prepareCompletionInit(nextInit).then((finalInit) => origFetch(input, finalInit))
          : origFetch(input, applySelectedModelToInit(nextInit));
        if (isCompletion) scheduleCostRefreshAfterStream(p);
        return p;
      }
      if (isCompletion) {
        const p = prepareCompletionInit(init).then((finalInit) => origFetch(input, finalInit));
        scheduleCostRefreshAfterStream(p);
        return p;
      }
      if (isCreateConv && modelCatalog?.active?.model) {
        return origFetch(input, applySelectedModelToInit(init));
      }
      if (isWorkMode() && isTitle) {
        const p = origFetch.apply(this, arguments);
        p.then(() => scheduleSessionRefresh(200)).catch(() => {});
        return p;
      }
    } catch {}
    return origFetch.apply(this, arguments);
  };

  // ---- Live Approval & Sub-agents SSE Stream (kept active in all modes so Chat & Work Fish School sub-agents stream live!) ----
  function syncApprovalStream() {
    if (!isWorkMode()) {
      document.getElementById('__lc_approvals')?.remove();
      activeApprovalIds.clear();
    }
    if (approvalEs) return;
    approvalEs = new EventSource('/_local/api/agent/approvals/stream');
    approvalEs.onmessage = (e) => {
      let ev; try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.type === 'approval') showApprovalCard(ev);
      else if (ev.type === 'approval_resolved') {
        activeApprovalIds.delete(ev.id);
        document.getElementById('__lc_apr_' + ev.id)?.remove();
      } else if (ev.type === 'subagents' && ev.convId) {
        if (Array.isArray(ev.agents) && ev.agents.length) subagentsByConv.set(ev.convId, ev.agents);
        else subagentsByConv.delete(ev.convId);
        renderSubagentStrip();
      } else if (ev.type === 'subagent_detail' && ev.agent?.id) {
        subagentDetailCache.set(ev.agent.id, ev.agent);
        if (openSubagentId === ev.agent.id) renderSubagentModal(ev.agent);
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
      <div><b>Work Mode wants to run <code>${esc(ev.name)}</code></b></div>
      <div style="font-size:11.5px;opacity:.75;margin-top:2px">${esc(ev.workspace || effectiveWorkspacePath())}</div>
      <pre>${esc(detail)}</pre>
      <div class="btns">
        <button type="button" class="ok" data-act="allow">Allow</button>
        <button type="button" data-act="all">Allow all this turn</button>
        <button type="button" class="no" data-act="deny">Deny</button>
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

  // ---- Folder switcher popover (anchored to composer folder button) ----
  function onFolderSwitched(prevWs, { expand = true } = {}) {
    const nextWs = effectiveWorkspacePath();
    if (expand && activeProjectId) ensureExpanded(activeProjectId);
    lastSidebarSig = '';
    renderComposerModeBar();
    renderSidebarFolderSessions();
    // If currently inside a chat belonging to a different folder, open a fresh /new screen for the newly chosen folder
    if (currentChatId() && prevWs && nextWs && prevWs !== nextWs) {
      checkedConvId = null;
      currentConvWorkspace = nextWs;
      spaNavigate('/new');
    }
  }

  function toggleFolderMenu(anchorBtn) {
    const existing = document.getElementById('__lc_projmenu');
    if (existing) { existing.remove(); return; }
    const menu = document.createElement('div');
    menu.id = '__lc_projmenu';
    menu.innerHTML =
      `<div class="mh">Folders</div>` +
      (projects.length
        ? projects.map((p) => {
          const disp = folderDisplayName(p, p.path);
          const cnt = Number(p.sessionCount || 0);
          return `
            <div class="mi" data-id="${esc(p.id)}">
              <span class="chk">${p.id === activeProjectId ? '✓' : ''}</span>
              <div class="meta">
                <div class="mnm">${esc(disp)}</div>
                <div class="pp">${esc(shortenPath(p.path))}</div>
              </div>
              ${cnt > 0 ? `<span class="scnt" title="${cnt} recorded session${cnt > 1 ? 's' : ''}">${cnt}</span>` : ''}
              <button type="button" class="rm" data-rm="${esc(p.id)}" title="Remove folder from list">×</button>
            </div>`;
        }).join('')
        : '<div class="mi" style="opacity:.55;cursor:default"><span class="chk"></span><div>No folders yet</div></div>') +
      `<div class="hr"></div>
       <div class="mi" data-act="browse"><span class="chk">+</span><div class="mnm">Choose folder…</div></div>`;

    document.body.appendChild(menu);

    // Position above anchor button if space permits, otherwise below
    const rect = anchorBtn.getBoundingClientRect();
    const mw = menu.offsetWidth || 280;
    const mh = menu.offsetHeight || 200;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - mw - 8));
    const top = rect.top - mh - 8 >= 8 ? rect.top - mh - 8 : Math.min(window.innerHeight - mh - 8, rect.bottom + 8);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    menu.addEventListener('click', async (e) => {
      const rmBtn = e.target.closest('button[data-rm]');
      if (rmBtn) {
        e.stopPropagation();
        const prevWs = effectiveWorkspacePath();
        try {
          const r = await localApi('/agent/projects/' + encodeURIComponent(rmBtn.dataset.rm), { method: 'DELETE' });
          applyProjects(r);
          menu.remove();
          onFolderSwitched(prevWs);
        } catch {}
        return;
      }
      const mi = e.target.closest('.mi');
      if (!mi) return;
      menu.remove();
      if (mi.dataset.act === 'browse') { openFolderPicker(); return; }
      if (mi.dataset.id && mi.dataset.id !== activeProjectId) {
        const prevWs = effectiveWorkspacePath();
        try {
          const r = await localApi('/agent/projects/active', { method: 'POST', body: { id: mi.dataset.id } });
          applyProjects(r);
          onFolderSwitched(prevWs);
        } catch {}
      }
    });

    const close = (ev) => {
      if (!menu.contains(ev.target) && ev.target !== anchorBtn && !anchorBtn.contains(ev.target)) {
        menu.remove();
        document.removeEventListener('mousedown', close, true);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', close, true), 0);
  }

  // ---- Simple All-Drives Folder Browser Modal ----
  function openFolderPicker() {
    document.getElementById('__lc_wspick')?.remove();
    document.getElementById('__lc_projmenu')?.remove();
    const wrap = document.createElement('div');
    wrap.id = '__lc_wspick';
    wrap.innerHTML = `
      <div class="box">
        <div class="ws-top">
          <div>
            <h3>${L('Choose workspace folder', '选择工作文件夹')}</h3>
            <div style="font-size:12px;opacity:.58;margin-top:2px">${L('Pick any drive or folder for Work mode. Click a folder to open it, or click Select on the right.', '支持浏览全部磁盘与常用目录。点击文件夹进入，或点右侧“选择”一步选中。')}</div>
          </div>
          <div class="ws-top-acts">
            <button type="button" class="ws-native" id="__lc_wsnative" ${hasNativePicker ? '' : 'hidden'}>📂 ${L('System Picker', '系统窗口选择')}</button>
            <button type="button" class="linklike" id="__lc_wsx" title="${esc(L('Close', '关闭'))}">×</button>
          </div>
        </div>
        <div class="ws-strip" id="__lc_wsquick"></div>
        <div class="ws-strip" id="__lc_wsdrives"></div>
        <div class="ws-nav">
          <div class="ws-crumbs" id="__lc_wscrumbs"></div>
          <div class="ws-tools">
            <button type="button" id="__lc_wsmkdir" style="padding:3px 8px;font-size:12px" title="${esc(L('New folder', '新建文件夹'))}">+ ${L('New folder', '新建')}</button>
            <button type="button" id="__lc_wsedit" style="padding:3px 8px;font-size:12px" title="${esc(L('Type or paste path', '手动输入路径'))}">${L('Path', '路径')}</button>
          </div>
        </div>
        <input id="__lc_ppath" hidden placeholder="${esc(L('Paste folder path and press Enter…', '粘贴文件夹路径后按回车…'))}" autocomplete="off">
        <input id="__lc_wsfilter" placeholder="🔍 ${esc(L('Filter folders in current view…', '搜索当前目录中的文件夹…'))}" autocomplete="off">
        <div class="dirs" id="__lc_wsdirs"></div>
        <div class="foot">
          <span id="__lc_wserr" style="color:#a42528;font-size:12.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1"></span>
          <div style="display:flex;gap:8px;margin-left:auto;flex:none">
            <button type="button" id="__lc_wscancel">${L('Cancel', '取消')}</button>
            <button type="button" class="ok" id="__lc_psave">${L('Select current folder', '选择当前文件夹')}</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    const pathInp = wrap.querySelector('#__lc_ppath');
    const filterInp = wrap.querySelector('#__lc_wsfilter');
    const quickEl = wrap.querySelector('#__lc_wsquick');
    const drivesEl = wrap.querySelector('#__lc_wsdrives');
    const crumbsEl = wrap.querySelector('#__lc_wscrumbs');
    const dirsEl = wrap.querySelector('#__lc_wsdirs');
    const errEl = wrap.querySelector('#__lc_wserr');
    const saveBtn = wrap.querySelector('#__lc_psave');
    const nativeBtn = wrap.querySelector('#__lc_wsnative');
    const mkdirBtn = wrap.querySelector('#__lc_wsmkdir');
    const editBtn = wrap.querySelector('#__lc_wsedit');

    let curData = null;

    const selectAndClose = async (targetPath) => {
      if (!targetPath || targetPath === '__drives__') {
        errEl.textContent = L('Please open a drive or folder first.', '请先点进具体磁盘或文件夹。');
        return;
      }
      errEl.textContent = '';
      const prevWs = effectiveWorkspacePath();
      try {
        const r = await localApi('/agent/folders/select', { method: 'POST', body: { path: targetPath } });
        applyProjects(r);
        wrap.remove();
        onFolderSwitched(prevWs);
      } catch (e) { errEl.textContent = e.message; }
    };

    const renderList = () => {
      if (!curData) return;
      const q = filterInp.value.trim().toLowerCase();
      const items = Array.isArray(curData.items) ? curData.items : [];
      const filtered = q ? items.filter((it) => String(it.name || '').toLowerCase().includes(q)) : items;
      const drivesItems = filtered.filter((it) => it.type === 'drive');
      const dirItems = filtered.filter((it) => it.type === 'dir');
      const fileItems = filtered.filter((it) => it.type === 'file');

      let html = '';
      if (!curData.isDrivesView) {
        const upLabel = curData.parent === '__drives__'
          ? L('All Drives', '返回所有磁盘')
          : L('Parent folder (..)', '返回上一级 (..)');
        html += `<div class="drow" data-p="${esc(curData.parent)}"><span>⬆</span><span class="dname">${esc(upLabel)}</span></div>`;
      }
      for (const d of drivesItems) {
        html += `<div class="drow" data-p="${esc(d.path)}"><span>💾</span><span class="dname" style="font-weight:560">${esc(d.name)}</span><span class="dsub">${esc(d.path)}</span></div>`;
      }
      for (const d of dirItems) {
        html += `<div class="drow" data-p="${esc(d.path)}">${FOLDER_SVG}<span class="dname">${esc(d.name)}</span><button type="button" class="dpick" data-pick="${esc(d.path)}">${L('Select', '选择')}</button></div>`;
      }
      if (!drivesItems.length && !dirItems.length) {
        html += `<div style="padding:12px;opacity:.52;font-size:12.5px">${q ? L('No matching folders', '没有匹配的文件夹') : L('No subfolders here (you can still select this folder)', '当前目录下没有子文件夹（可直接点右下角“选择当前文件夹”）')}</div>`;
      }
      if (fileItems.length) {
        html += `<div class="dsec">${L(`Files here (${curData.totalFiles || fileItems.length})`, `当前目录文件预览（共 ${curData.totalFiles || fileItems.length} 个）`)}</div>`;
        for (const f of fileItems.slice(0, 30)) {
          html += `<div class="drow file"><span>📄</span><span class="dname">${esc(f.name)}</span><span class="dsub">${f.size ? fmtBytes(f.size) : ''}</span></div>`;
        }
      }
      dirsEl.innerHTML = html;
    };

    const browse = async (p) => {
      try {
        const r = await localApi('/agent/dirs', { method: 'POST', body: { path: p } });
        curData = r;
        if (typeof r.hasNativePicker === 'boolean') {
          hasNativePicker = r.hasNativePicker;
          nativeBtn.hidden = !hasNativePicker;
        }
        pathInp.value = r.isDrivesView ? '' : r.path;
        filterInp.value = '';
        errEl.textContent = '';
        saveBtn.disabled = Boolean(r.isDrivesView);
        mkdirBtn.disabled = Boolean(r.isDrivesView);

        // Quick access chips
        const qIcons = { desktop: '🖥️', documents: '📄', downloads: '⬇️', home: '🏠' };
        const qList = Array.isArray(r.quick) ? r.quick : [];
        quickEl.innerHTML = qList.length
          ? `<span class="ws-slabel">${L('Quick:', '常用：')}</span>` + qList.map((q) => {
              const on = !r.isDrivesView && r.path.toLowerCase() === q.path.toLowerCase();
              return `<button type="button" class="ws-chip${on ? ' on' : ''}" data-jump="${esc(q.path)}">${qIcons[q.id] || '📁'} ${esc(appLang === 'zh' ? (q.nameZh || q.name) : q.name)}</button>`;
            }).join('')
          : '';

        // All Drives chips
        const dList = Array.isArray(r.drives) ? r.drives : [];
        const allBtnOn = Boolean(r.isDrivesView);
        drivesEl.innerHTML = `<span class="ws-slabel">${L('Drives:', '磁盘：')}</span>` +
          `<button type="button" class="ws-chip${allBtnOn ? ' on' : ''}" data-jump="__drives__">💻 ${L('All Drives', '所有磁盘')}</button>` +
          dList.map((d) => {
            const on = !r.isDrivesView && r.path.toLowerCase().startsWith(d.path.toLowerCase()) && (d.path !== '/' || r.drives.every((o) => o.path === '/' || !r.path.startsWith(o.path)));
            return `<button type="button" class="ws-chip${on ? ' on' : ''}" data-jump="${esc(d.path)}">💾 ${esc(d.name)}</button>`;
          }).join('');

        // Breadcrumbs
        const crumbs = Array.isArray(r.breadcrumbs) ? r.breadcrumbs : [];
        if (r.isDrivesView) {
          crumbsEl.innerHTML = `<button type="button" class="ws-crumb cur" data-jump="__drives__">💻 ${L('All Drives', '所有磁盘')}</button>`;
        } else {
          crumbsEl.innerHTML = `<button type="button" class="ws-crumb" data-jump="__drives__" title="${esc(L('All Drives', '所有磁盘'))}">💻</button>` +
            crumbs.map((c, idx) => `<span class="ws-sep">›</span><button type="button" class="ws-crumb${idx === crumbs.length - 1 ? ' cur' : ''}" data-jump="${esc(c.path)}" title="${esc(c.path)}">${esc(c.name)}</button>`).join('');
          requestAnimationFrame(() => { crumbsEl.scrollLeft = crumbsEl.scrollWidth; });
        }
        renderList();
      } catch (e) { errEl.textContent = e.message; }
    };

    quickEl.onclick = (e) => { const b = e.target.closest('[data-jump]'); if (b) browse(b.dataset.jump); };
    drivesEl.onclick = (e) => { const b = e.target.closest('[data-jump]'); if (b) browse(b.dataset.jump); };
    crumbsEl.onclick = (e) => { const b = e.target.closest('[data-jump]'); if (b) browse(b.dataset.jump); };
    dirsEl.onclick = (e) => {
      const pickBtn = e.target.closest('[data-pick]');
      if (pickBtn) { e.stopPropagation(); selectAndClose(pickBtn.dataset.pick); return; }
      const d = e.target.closest('.drow[data-p]');
      if (d?.dataset.p) browse(d.dataset.p);
    };
    filterInp.addEventListener('input', renderList);
    editBtn.onclick = () => {
      pathInp.hidden = !pathInp.hidden;
      if (!pathInp.hidden) { pathInp.focus(); pathInp.select(); }
    };
    pathInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); browse(pathInp.value); }
    });
    mkdirBtn.onclick = async () => {
      if (!curData || curData.isDrivesView) return;
      const name = prompt(L('New folder name:', '请输入新建文件夹名称：'));
      if (!name || !name.trim()) return;
      try {
        const res = await localApi('/agent/dirs/mkdir', { method: 'POST', body: { parent: curData.path, name: name.trim() } });
        if (res?.path) browse(res.path);
      } catch (e) { errEl.textContent = e.message; }
    };
    nativeBtn.onclick = async () => {
      errEl.textContent = '';
      try {
        const r = await localApi('/agent/dirs/native', { method: 'POST', body: { path: curData?.isDrivesView ? '' : (curData?.path || effectiveWorkspacePath() || '') } });
        if (r && !r.canceled && r.path) selectAndClose(r.path);
      } catch (e) { errEl.textContent = e.message; }
    };
    saveBtn.onclick = () => selectAndClose(curData?.isDrivesView ? '' : (pathInp.value || curData?.path || ''));
    wrap.querySelector('#__lc_wsx').onclick = () => wrap.remove();
    wrap.querySelector('#__lc_wscancel').onclick = () => wrap.remove();
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) wrap.remove(); });
    browse(effectiveWorkspacePath() || '');
  }

  // ---- Detailed Sub-agent Inspector Modal (click any chip in the strip above the composer) ----
  function closeSubagentModal(skipStrip = false) {
    const wasOpen = Boolean(openSubagentId || document.getElementById('__lc_sa_modal'));
    openSubagentId = null;
    openSubagentConvId = null;
    document.getElementById('__lc_sa_modal')?.remove();
    lastSubagentSig = '';
    if (!skipStrip && wasOpen) renderSubagentStrip();
  }

  function renderSubagentModal(agent) {
    if (!agent || openSubagentId !== agent.id) return;
    let wrap = document.getElementById('__lc_sa_modal');
    const prevOpenTools = new Set();
    let prevScroll = 0;
    if (wrap) {
      wrap.querySelectorAll('details.sam-tool[open][data-tid]').forEach((d) => prevOpenTools.add(d.dataset.tid));
      prevScroll = wrap.querySelector('.sam-body')?.scrollTop || 0;
    } else {
      wrap = document.createElement('div');
      wrap.id = '__lc_sa_modal';
      wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeSubagentModal(); });
      document.body.appendChild(wrap);
    }

    const durSec = agent.startedAt
      ? Math.max(1, Math.round(((agent.finishedAt || Date.now()) - agent.startedAt) / 1000))
      : 0;
    const statusCls = agent.status === 'running' ? 'running' : agent.status === 'done' ? 'done' : 'error';
    const statusTxt = agent.status === 'running'
      ? (agent.detail || L('Running', '运行中'))
      : agent.status === 'done'
        ? L('Completed', '已完成')
        : agent.status === 'aborted'
          ? L('Stopped', '已停止')
          : L('Error', '出错');

    const toolEvents = (Array.isArray(agent.events) ? agent.events : []).filter((e) => e.type === 'tool');
    const toolsHtml = toolEvents.length
      ? toolEvents.map((t, i) => {
        const tid = t.id || String(i);
        const stIcon = t.status === 'running'
          ? '<span class="sa-spin"></span>'
          : t.isError
            ? '<span class="sa-err">!</span>'
            : '<span class="sa-ok">✓</span>';
        const preview = String(t.input || '').replace(/\s+/g, ' ').slice(0, 100);
        return `
          <details class="sam-tool" data-tid="${esc(tid)}" ${prevOpenTools.has(tid) ? 'open' : ''}>
            <summary>${stIcon}<span class="sam-tname">${esc(t.name)}</span><span class="sam-tpre">${esc(preview)}</span></summary>
            <div class="sam-tio">
              ${t.input ? `<div style="font-size:11px;opacity:.55">${L('Input', '输入')}</div><pre>${esc(t.input)}</pre>` : ''}
              ${t.output ? `<div style="font-size:11px;opacity:.55">${t.isError ? L('Error', '错误') : L('Output', '输出')}</div><pre>${esc(t.output)}</pre>` : (t.status === 'running' ? `<div style="font-size:12px;opacity:.55">${L('Running…', '运行中…')}</div>` : '')}
            </div>
          </details>`;
      }).join('')
      : `<div style="font-size:12.5px;opacity:.55">${agent.status === 'running' ? L('Waiting for first tool call…', '等待首次工具调用…') : L('No tool calls recorded.', '暂无工具调用记录。')}</div>`;

    const reportText = agent.report || agent.liveText || agent.summary || '';
    const reportHeading = agent.status === 'running' ? L('Live Output', '实时输出') : L('Final Report', '最终报告');

    wrap.innerHTML = `
      <div class="sam-box">
        <div class="sam-head">
          <div class="sam-hl">
            <span class="${agent.status === 'running' ? 'swimming' : ''}" style="color:#2563eb;display:inline-flex;align-items:center">${AGENT_SVG}</span>
            <span class="sam-title">${esc(agent.name)}</span>
            <span class="sam-badge ${statusCls}">${agent.status === 'running' ? '<span class="sa-spin"></span>' : ''}${esc(statusTxt)}</span>
            <span class="sam-meta">${durSec}s · ${agent.toolCount || 0} ${L((agent.toolCount || 0) === 1 ? 'tool' : 'tools', '次工具')}${agent.readOnly ? L(' · read-only', ' · 只读') : ''}</span>
          </div>
          <div class="sam-hr">
            ${agent.status === 'running' ? `<button type="button" class="sam-btn stop" id="__lc_sam_stop">${L('Stop', '停止')}</button>` : ''}
            ${reportText ? `<button type="button" class="sam-btn" id="__lc_sam_copy">${L('Copy report', '复制报告')}</button>` : ''}
            <button type="button" class="sam-x" id="__lc_sam_close" title="${esc(L('Close', '关闭'))}">×</button>
          </div>
        </div>
        <div class="sam-body">
          <div class="sam-sec">
            <h4>${L('Task', '任务')}</h4>
            <div class="sam-task">${esc(agent.task || '')}</div>
          </div>
          <div class="sam-sec">
            <h4>${L('Activity & Tool Calls', '执行过程与工具调用')} (${toolEvents.length})</h4>
            <div class="sam-tools">${toolsHtml}</div>
          </div>
          <div class="sam-sec">
            <h4>${reportHeading}</h4>
            <div class="sam-report">${reportText ? esc(reportText) : `<span style="opacity:.5">${agent.status === 'running' ? L('Working in background — you can close this window and keep discussing with the main agent.', '正在后台运行 — 你可以关闭此窗口，继续和主助手讨论。') : L('(No text output)', '（无文本输出）')}</span>`}</div>
          </div>
        </div>
      </div>
    `;

    const bodyEl = wrap.querySelector('.sam-body');
    if (bodyEl && prevScroll) bodyEl.scrollTop = prevScroll;

    wrap.querySelector('#__lc_sam_close').onclick = closeSubagentModal;
    const stopBtn = wrap.querySelector('#__lc_sam_stop');
    if (stopBtn) {
      stopBtn.onclick = () => {
        stopBtn.disabled = true;
        stopBtn.textContent = 'Stopping…';
        localApi('/agent/subagents/' + encodeURIComponent(agent.id) + '/stop?convId=' + encodeURIComponent(agent.convId), {
          method: 'POST',
          body: { convId: agent.convId },
        }).catch(() => {});
      };
    }
    const copyBtn = wrap.querySelector('#__lc_sam_copy');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(reportText);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => { copyBtn.textContent = 'Copy report'; }, 1500);
        } catch {}
      };
    }
  }

  async function openSubagentInspector(cid, sid) {
    openSubagentId = sid;
    openSubagentConvId = cid;
    lastSubagentSig = '';
    renderSubagentStrip();
    const cached = subagentDetailCache.get(sid) || (subagentsByConv.get(cid) || []).find((a) => a.id === sid);
    if (cached) renderSubagentModal(cached);
    try {
      const full = await localApi('/agent/subagents/' + encodeURIComponent(sid) + '?convId=' + encodeURIComponent(cid));
      subagentDetailCache.set(sid, full);
      if (openSubagentId === sid) renderSubagentModal(full);
    } catch {}
  }

  // ---- Simple Sub-agents status strip directly above the composer (works in BOTH Chat and Work modes!) ----
  let lastSubagentSig = '';
  function renderSubagentStrip() {
    const cid = currentChatId();
    const agents = cid ? (subagentsByConv.get(cid) || []) : [];
    if (!agents.length) {
      document.getElementById('__lc_subagent_strip')?.remove();
      lastSubagentSig = '';
      if (openSubagentId && (!cid || openSubagentConvId === cid)) closeSubagentModal(true);
      return;
    }
    const card = document.querySelector('[data-testid="chat-input"]')?.closest('.rounded-composer');
    const hostParent = card?.parentElement;
    if (!card || !hostParent) return;

    const sig = JSON.stringify([appLang, cid, userPlan, maxSubagents, openSubagentId, agents.map((a) => [a.id, a.name, a.status, a.detail, a.toolCount, a.finishedAt])]);
    let strip = hostParent.querySelector('#__lc_subagent_strip');
    document.querySelectorAll('#__lc_subagent_strip').forEach((el) => { if (el !== strip) el.remove(); });
    if (strip && lastSubagentSig === sig) return;
    lastSubagentSig = sig;

    if (!strip) {
      strip = document.createElement('div');
      strip.id = '__lc_subagent_strip';
      hostParent.insertBefore(strip, card);
    }

    const anyRunning = agents.some((a) => a.status === 'running');
    const chipsHtml = agents.map((a) => {
      const icon = a.status === 'running'
        ? '<span class="sa-spin"></span>'
        : a.status === 'done'
          ? '<span class="sa-ok">✓</span>'
          : '<span class="sa-err">!</span>';
      const dur = a.finishedAt && a.startedAt ? `${Math.max(1, Math.round((a.finishedAt - a.startedAt) / 1000))}s` : '';
      const st = a.status === 'running' ? (a.detail || L('Running', '运行中')) : (a.status === 'done' ? (dur || L('Done', '完成')) : (a.detail || a.status));
      return `
        <button type="button" class="sa-chip ${a.status === 'running' ? 'running' : ''} ${a.id === openSubagentId ? 'open' : ''}" data-said="${esc(a.id)}" title="${esc(L('Click to inspect details: ', '点击查看详情：') + a.name)}">
          ${icon}
          <span class="sa-nm">${esc(a.name)}</span>
          <span class="sa-st">${esc(st)}</span>
        </button>`;
    }).join('');

    strip.innerHTML = `
      <div class="sa-row">
        <span class="sa-lbl ${anyRunning ? 'swimming' : ''}">${AGENT_SVG}<span>${L('Sub-agents', '子代理')} ${agents.length}/${maxSubagents}</span></span>
        ${chipsHtml}
        ${!anyRunning ? `<button type="button" class="sa-x" id="__lc_sa_dismiss" title="${esc(L('Dismiss', '关闭'))}">×</button>` : ''}
      </div>
    `;

    strip.onclick = (e) => {
      if (e.target.closest('#__lc_sa_dismiss')) {
        subagentsByConv.delete(cid);
        closeSubagentModal();
        lastSubagentSig = '';
        renderSubagentStrip();
        localApi('/agent/subagents?convId=' + encodeURIComponent(cid), { method: 'DELETE' }).catch(() => {});
        return;
      }
      const chip = e.target.closest('button.sa-chip[data-said]');
      if (chip) {
        const id = chip.dataset.said;
        if (openSubagentId === id) closeSubagentModal();
        else openSubagentInspector(cid, id);
      }
    };
  }

  // ---- Integrated Composer Mode Bar (Work folder bar / Design kind bar / Clean Chat composer) ----
  let lastComposerSig = '';
  let lastDesignBarSig = '';
  function renderComposerModeBar() {
    document.documentElement.classList.toggle('__lc_code_active', isWorkMode());
    document.documentElement.classList.toggle('__lc_design_active', isDesignMode());
    ensureModePills();
    syncApprovalStream();
    renderSubagentStrip();

    if (!isWorkMode()) {
      document.getElementById('__lc_composer_codebar')?.remove();
      document.getElementById('__lc_projmenu')?.remove();
      lastComposerSig = '';
    }
    if (!isDesignMode()) {
      document.getElementById('__lc_composer_designbar')?.remove();
      lastDesignBarSig = '';
    }
    if (!isWorkMode() && !isDesignMode()) return;

    const input = document.querySelector('[data-testid="chat-input"]');
    const card = input?.closest('.rounded-composer');
    if (!card) return;

    if (isDesignMode()) {
      const sig = `${appLang}|${designKind}`;
      let dbar = card.querySelector('#__lc_composer_designbar');
      document.querySelectorAll('#__lc_composer_designbar').forEach((el) => { if (el !== dbar) el.remove(); });
      if (dbar && lastDesignBarSig === sig) return;
      lastDesignBarSig = sig;

      if (!dbar) {
        dbar = document.createElement('div');
        dbar.id = '__lc_composer_designbar';
        dbar.addEventListener('mousedown', (e) => e.stopPropagation());
        dbar.addEventListener('click', (e) => e.stopPropagation());
        card.appendChild(dbar);
      }
      const kinds = [
        { k: 'web', label: L('Web', '网页') },
        { k: 'app', label: L('App UI', '应用界面') },
        { k: 'slides', label: L('Slides', '演示文稿') },
        { k: 'poster', label: L('Poster / Paper Fig', '海报 / 学术图') },
      ];
      dbar.innerHTML = `
        <div class="dleft">
          <span class="dlbl">${PALETTE_SVG}<span>${L('Design', '设计')}</span></span>
          ${kinds.map((x) => `<button type="button" class="dkind ${designKind === x.k ? 'on' : ''}" data-dk="${x.k}">${esc(x.label)}</button>`).join('')}
        </div>
        <span class="dhint" title="${esc(L('Upload reference images or PDF/Word docs with + · Live preview renders on the right', '点击 + 上传参考图或 PDF/Word 文献 · 右侧实时预览'))}">${L('Attach ref images & PDFs · Live preview', '可传参考图与 PDF/Word · 右侧实时预览')}</span>
      `;
      dbar.onclick = (e) => {
        const b = e.target.closest('button.dkind[data-dk]');
        if (b) setDesignKind(b.dataset.dk);
      };
      return;
    }

    // Work Mode folder bar
    const proj = activeProject();
    const wsPath = effectiveWorkspacePath();
    const label = folderDisplayName(proj, wsPath) || L('Select folder', '选择文件夹');
    const shortWs = shortenPath(wsPath);
    const sig = `${appLang}|${label}|${wsPath}|${autoRun}|${userPlan}|${maxSubagents}`;

    let bar = card.querySelector('#__lc_composer_codebar');
    // Remove any orphaned bar left in an old detached/other composer
    document.querySelectorAll('#__lc_composer_codebar').forEach((el) => { if (el !== bar) el.remove(); });

    if (bar && lastComposerSig === sig) return;
    lastComposerSig = sig;

    if (!bar) {
      bar = document.createElement('div');
      bar.id = '__lc_composer_codebar';
      // Prevent clicks inside our folder bar from bubbling to .rounded-composer (which focuses ProseMirror)
      bar.addEventListener('mousedown', (e) => e.stopPropagation());
      bar.addEventListener('click', (e) => e.stopPropagation());
      card.appendChild(bar);
    }

    const planLabel = userPlan === 'paid'
      ? L(`Pro · max ${maxSubagents} sub-agents`, `Pro · 最多 ${maxSubagents} 个子代理`)
      : L(`Standard · max ${maxSubagents} sub-agents`, `普通版 · 最多 ${maxSubagents} 个子代理`);
    const planTitle = userPlan === 'paid'
      ? L(
          `Pro tier unlocked (cumulative recharge > ¥100 RMB) · Up to ${maxSubagents} parallel sub-agents · Click to view Usage & Balance`,
          `Pro 会员已解锁（累计充值超 ¥100）· 最多 ${maxSubagents} 个并行子代理 · 点击查看用量与额度`
        )
      : L(
          `Standard tier: up to ${maxSubagents} parallel sub-agents · Balance or cumulative spend/recharge over ¥100 RMB automatically unlocks Pro (5 sub-agents) · Click to view Usage & Balance`,
          `普通用户最多 ${maxSubagents} 个子代理 · 余额或累计充值/消费满 ¥100 自动解锁 Pro 5 个子代理 · 点击查看用量与额度`
        );
    bar.innerHTML = `
      <div class="fleft">
        <button type="button" class="fbtn ${wsPath ? '' : 'empty'}" id="__lc_folder_btn" title="${esc(wsPath || L('Choose a folder for Work mode', '选择工作模式文件夹'))}">
          ${FOLDER_SVG}
          <span class="fnm">${esc(label)}</span>
          ${CHEV_SVG}
        </button>
        ${shortWs ? `<span class="fpath" title="${esc(wsPath)}">${esc(shortWs)}</span>` : ''}
      </div>
      <div class="fright">
        <button type="button" class="fplan ${userPlan === 'paid' ? 'paid' : ''}" id="__lc_plan_btn" title="${esc(planTitle)}">${AGENT_SVG}<span>${esc(planLabel)}</span></button>
        <label class="fauto" title="${esc(L('Run file edits and shell commands without asking each time', '自动执行文件修改与终端命令，不每次弹窗询问'))}">
          <input type="checkbox" id="__lc_autorun" ${autoRun ? 'checked' : ''}> ${L('Auto-run', '自动执行')}
        </label>
      </div>
    `;

    bar.querySelector('#__lc_folder_btn').onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFolderMenu(e.currentTarget);
    };
    bar.querySelector('#__lc_plan_btn').onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      overlay('/_local/usage.html');
    };
    bar.querySelector('#__lc_autorun').onchange = async (e) => {
      const v = Boolean(e.target.checked);
      autoRun = v;
      try {
        if (activeProjectId) {
          const r = await localApi('/agent/projects', { method: 'POST', body: { id: activeProjectId, autoRun: v } });
          applyProjects(r);
        } else {
          await localApi('/settings', { method: 'PUT', body: { agent: { autoRun: v } } });
        }
      } catch {}
      lastComposerSig = '';
      renderComposerModeBar();
    };
  }

  // ---- Sidebar Expandable Folders Tree (all opened folders + star / rename / delete sessions) ----
  let lastSidebarSig = '';
  function startInlineRename(itemEl, sid, currentName) {
    if (!itemEl || editingSessionId === sid) return;
    editingSessionId = sid;
    const titleSpan = itemEl.querySelector('.fst');
    if (!titleSpan) { editingSessionId = null; return; }
    const inp = document.createElement('input');
    inp.className = 'fsinput';
    inp.value = currentName || '';
    inp.maxLength = 120;
    titleSpan.replaceWith(inp);
    const acts = itemEl.querySelector('.fsacts');
    if (acts) acts.style.display = 'none';
    inp.focus();
    inp.select();

    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      const nextName = inp.value.trim();
      editingSessionId = null;
      if (save && nextName && nextName !== currentName) {
        try {
          await localApi('/agent/sessions/' + encodeURIComponent(sid), { method: 'PATCH', body: { name: nextName } });
          await refreshProjects();
          return;
        } catch {}
      }
      lastSidebarSig = '';
      renderSidebarFolderSessions();
    };
    inp.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
  }

  function renderSidebarFolderSessions() {
    if (editingSessionId) return; // do not clobber active inline rename input
    if (!isWorkMode()) {
      document.getElementById('__lc_folder_sessions')?.remove();
      lastSidebarSig = '';
      return;
    }
    const recents = document.querySelector('[data-testid="sidebar-recents"]');
    if (!recents || !recents.parentElement) return;

    const activeCid = currentChatId() || '';
    const sig = JSON.stringify([
      appLang,
      activeProjectId,
      activeCid,
      [...expandedFolders].sort(),
      projects.map((p) => [
        p.id,
        p.name,
        p.path,
        (p.sessions || []).map((s) => [s.uuid, s.name, s.is_starred, s.updated_at]),
      ]),
    ]);

    let host = document.getElementById('__lc_folder_sessions');
    if (host && host.parentElement !== recents.parentElement) {
      host.remove();
      host = null;
    }
    if (host && lastSidebarSig === sig) return;
    lastSidebarSig = sig;

    if (!host) {
      host = document.createElement('div');
      host.id = '__lc_folder_sessions';
      recents.parentElement.insertBefore(host, recents.nextSibling);
    }

    if (!projects.length) {
      host.innerHTML = `
        <div class="fsh">
          <span>${L('Folders', '文件夹')}</span>
          <button type="button" class="fsh-new" id="__lc_fs_add" title="${esc(L('Choose folder…', '选择文件夹…'))}">${PLUS_SVG}</button>
        </div>
        <div class="fsempty">
          ${L('Open a folder to record and organize sessions by workspace.', '打开一个文件夹以按工作区记录和管理会话。')}
          <div><button type="button" id="__lc_fs_pick">${L('Choose folder…', '选择文件夹…')}</button></div>
        </div>
      `;
      host.querySelector('#__lc_fs_add').onclick = () => openFolderPicker();
      host.querySelector('#__lc_fs_pick').onclick = () => openFolderPicker();
      return;
    }

    const groupsHtml = projects.map((p) => {
      const disp = folderDisplayName(p, p.path);
      const isActiveFolder = p.id === activeProjectId;
      const isOpen = expandedFolders.has(p.id);
      const sessions = Array.isArray(p.sessions) ? p.sessions : [];
      const sessionsHtml = isOpen
        ? `<div class="fg-list">` +
          (sessions.length
            ? sessions.map((s) => `
                <a class="fsitem ${s.uuid === activeCid ? 'active' : ''}" href="/chat/${encodeURIComponent(s.uuid)}" data-sid="${esc(s.uuid)}" data-pid="${esc(p.id)}" data-name="${esc(s.name)}" title="${esc(s.name)}">
                  ${s.is_starred ? `<span class="fsstar-pin" title="${esc(L('Starred', '已收藏'))}">${STAR_FILLED_SVG}</span>` : ''}
                  <span class="fst">${esc(s.name)}</span>
                  <span class="fsacts">
                    <button type="button" class="fsbtn ${s.is_starred ? 'starred' : ''}" data-sact="star" data-star="${s.is_starred ? '1' : '0'}" title="${esc(s.is_starred ? L('Unstar', '取消收藏') : L('Star', '收藏'))}">${s.is_starred ? STAR_FILLED_SVG : STAR_OUTLINE_SVG}</button>
                    <button type="button" class="fsbtn" data-sact="rename" title="${esc(L('Rename', '重命名'))}">${PENCIL_SVG}</button>
                    <button type="button" class="fsbtn del" data-sact="delete" title="${esc(L('Delete', '删除'))}">${TRASH_SVG}</button>
                  </span>
                </a>`).join('')
            : `<div class="fg-empty">${L('No sessions yet', '暂无会话')}</div>`) +
          `</div>`
        : '';

      return `
        <div class="fg ${isOpen ? 'open' : ''} ${isActiveFolder ? 'active-folder' : ''}" data-pid="${esc(p.id)}">
          <div class="fg-head" title="${esc(p.path)}">
            <button type="button" class="fg-chev" data-fact="toggle" title="${esc(isOpen ? L('Collapse', '收起') : L('Expand', '展开'))}">${CHEV_RIGHT_SVG}</button>
            ${FOLDER_SVG}
            <span class="fg-nm">${esc(disp)}</span>
            ${sessions.length ? `<span class="fg-cnt">${sessions.length}</span>` : ''}
            <span class="fg-acts">
              <button type="button" class="fg-act" data-fact="new" title="${esc(L('New session in ' + disp, '在 ' + disp + ' 新建会话'))}">${PLUS_SVG}</button>
            </span>
          </div>
          ${sessionsHtml}
        </div>
      `;
    }).join('');

    host.innerHTML = `
      <div class="fsh">
        <span>${L('Folders', '文件夹')}</span>
        <button type="button" class="fsh-new" id="__lc_fs_add" title="${esc(L('Open another folder…', '打开其他文件夹…'))}">${PLUS_SVG}</button>
      </div>
      ${groupsHtml}
    `;

    host.querySelector('#__lc_fs_add').onclick = () => openFolderPicker();

    host.ondblclick = (e) => {
      const item = e.target.closest('a.fsitem[data-sid]');
      if (!item || e.target.closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      startInlineRename(item, item.dataset.sid, item.dataset.name || '');
    };

    host.onclick = async (e) => {
      // 1. Session action buttons (star, rename, delete)
      const sbtn = e.target.closest('button[data-sact]');
      if (sbtn) {
        e.preventDefault();
        e.stopPropagation();
        const item = sbtn.closest('a.fsitem[data-sid]');
        if (!item) return;
        const sid = item.dataset.sid;
        const act = sbtn.dataset.sact;
        if (act === 'star') {
          const nextStar = sbtn.dataset.star !== '1';
          try {
            await localApi('/agent/sessions/' + encodeURIComponent(sid), { method: 'PATCH', body: { is_starred: nextStar } });
            await refreshProjects();
          } catch {}
          return;
        }
        if (act === 'rename') {
          startInlineRename(item, sid, item.dataset.name || '');
          return;
        }
        if (act === 'delete') {
          try {
            await localApi('/agent/sessions/' + encodeURIComponent(sid), { method: 'DELETE' });
            if (currentChatId() === sid) {
              checkedConvId = null;
              spaNavigate('/new');
            }
            await refreshProjects();
          } catch {}
          return;
        }
      }

      // 2. Session row click -> activate its folder & open session
      const item = e.target.closest('a.fsitem[data-sid]');
      if (item) {
        e.preventDefault();
        const sid = item.dataset.sid;
        const pid = item.dataset.pid;
        const proj = projects.find((x) => x.id === pid);
        if (pid && pid !== activeProjectId) {
          try {
            const r = await localApi('/agent/projects/active', { method: 'POST', body: { id: pid } });
            applyProjects(r);
            renderComposerModeBar();
          } catch {}
        }
        checkedConvId = sid;
        currentConvWorkspace = proj?.path || effectiveWorkspacePath();
        spaNavigate('/chat/' + encodeURIComponent(sid));
        lastSidebarSig = '';
        renderSidebarFolderSessions();
        return;
      }

      // 3. Folder header actions & expand/collapse/activate
      const head = e.target.closest('.fg-head');
      if (head) {
        const fg = head.closest('.fg[data-pid]');
        const pid = fg?.dataset.pid;
        if (!pid) return;
        const fact = e.target.closest('button[data-fact]')?.dataset.fact;
        if (fact === 'toggle') {
          e.stopPropagation();
          if (expandedFolders.has(pid)) expandedFolders.delete(pid);
          else expandedFolders.add(pid);
          saveExpandedFolders();
          lastSidebarSig = '';
          renderSidebarFolderSessions();
          return;
        }
        if (fact === 'new') {
          e.stopPropagation();
          ensureExpanded(pid);
          if (pid !== activeProjectId) {
            try {
              const r = await localApi('/agent/projects/active', { method: 'POST', body: { id: pid } });
              applyProjects(r);
            } catch {}
          }
          checkedConvId = null;
          currentConvWorkspace = effectiveWorkspacePath();
          renderComposerModeBar();
          lastSidebarSig = '';
          renderSidebarFolderSessions();
          spaNavigate('/new');
          return;
        }
        // Plain click on folder row: toggle expand if already active, otherwise activate & expand
        if (pid === activeProjectId) {
          if (expandedFolders.has(pid)) expandedFolders.delete(pid);
          else expandedFolders.add(pid);
          saveExpandedFolders();
          lastSidebarSig = '';
          renderSidebarFolderSessions();
        } else {
          const prevWs = effectiveWorkspacePath();
          ensureExpanded(pid);
          try {
            const r = await localApi('/agent/projects/active', { method: 'POST', body: { id: pid } });
            applyProjects(r);
            onFolderSwitched(prevWs, { expand: true });
          } catch {}
        }
      }
    };
  }

  function setAppMode(nextMode, { navigate = true } = {}) {
    const norm = VALID_MODES.has(nextMode) ? nextMode : 'chat';
    const prevMode = appMode;
    const changed = norm !== prevMode;
    appMode = norm;
    try {
      sessionStorage.setItem('__lc_app_mode', appMode);
      if (appMode === 'code') sessionStorage.setItem('__lc_code_mode', '1');
      else sessionStorage.removeItem('__lc_code_mode');
    } catch {}
    lastComposerSig = '';
    lastDesignBarSig = '';
    lastSidebarSig = '';
    renderComposerModeBar();
    renderSidebarFolderSessions();
    if (isWorkMode()) {
      refreshProjects();
      if (navigate && changed && currentChatId() && !currentConvWorkspace) {
        checkedConvId = null;
        spaNavigate('/new');
      }
    } else if (navigate && changed && currentChatId() && currentConvWorkspace) {
      // Leaving a folder-scoped Work session for Chat or Design -> open fresh /new
      checkedConvId = null;
      currentConvWorkspace = null;
      spaNavigate('/new');
    }
  }

  // ---- Overlays (Settings, Tutorial) ----
  const closeOv = () => {
    document.getElementById('__local_overlay')?.remove();
    document.getElementById('__lc_wspick')?.remove();
    if (document.getElementById('__lc_ann_pop')) closeAnnPop();
    if (document.getElementById('__lc_model_pop')) closeModelSelectorPop();
    if (document.getElementById('__lc_sa_modal')) closeSubagentModal();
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
  window.addEventListener('message', (e) => {
    if (e.data === 'close-overlay') closeOv();
    else if (e.data && typeof e.data === 'object' && e.data.type === 'usage-updated') {
      applyUsageBadge(e.data.payload);
    } else if (e.data && typeof e.data === 'object' && e.data.type === 'announcements-updated') {
      applyAnnouncements(e.data.payload);
    } else if (e.data && typeof e.data === 'object' && e.data.type === 'lang-changed') {
      applyAppLang(e.data.lang, { persist: false });
      renderModelSelectorPopIfOpen();
    } else if (e.data && typeof e.data === 'object' && e.data.type === 'models-updated') {
      loadModelCatalog();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.__synthetic) closeOv(); });
  const dismissMenu = () => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    ev.__synthetic = true;
    document.dispatchEvent(ev);
  };

  // ---- Global click interceptor (Settings, Usage, Get help, Tutorials, 公告栏, Top Announcement Bar, Chat|Work pills, Design) ----
  document.addEventListener('click', (e) => {
    const annBar = e.target.closest && e.target.closest('#__lc_ann_bar');
    if (annBar) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.target.closest('.ab-x')) {
        const top = latestAnnouncements[0];
        if (top) setDismissedAnnId(top.id);
        closeAnnPop();
        annBar.remove();
        lastAnnSig = '';
        return;
      }
      openAnnPop(annBar);
      return;
    }
    const el = e.target.closest && e.target.closest(
      '[data-testid="user-menu-settings"],[data-testid="user-menu-usage"],[data-testid="user-menu-lang"],[data-testid="user-menu-help"],[data-lc-announcements="1"],a[href*="resources/tutorials"],a[href="/_local/tutorial.html"],button[data-mode="code"],button[data-mode="chat"],button[data-mode="design"],a[href="/code"],a[href^="/code/"],a[href="/artifacts/design"],a[href="/customize"]'
    );
    if (!el) return;
    const mode = el.getAttribute('data-mode');
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const id = el.getAttribute('data-testid');
    const href = el.getAttribute('href') || '';
    if (mode === 'chat') { setAppMode('chat'); return; }
    if (mode === 'code' || /^\/code(\/|$)/.test(href)) { setAppMode('code'); return; }
    if (mode === 'design' || href === '/artifacts/design') { setAppMode('design'); return; }
    if (href === '/customize') { location.href = '/customize'; return; }
    if (id === 'user-menu-lang') {
      applyAppLang(appLang === 'zh' ? 'en' : 'zh', { persist: true });
      return;
    }
    dismissMenu();
    if (el.getAttribute('data-lc-announcements') === '1') {
      overlay('/_local/announcements.html');
      return;
    }
    if (id === 'user-menu-usage') {
      overlay('/_local/usage.html');
      return;
    }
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

  // ---- Legacy background Design toast (if a standalone /design tab finishes) ----
  let bgRunning = false;
  const seenFinished = new Set();

  async function pollDesignJobs() {
    if (document.hidden) return;
    try {
      const r = await localApi('/design/jobs');
      const wasRunning = bgRunning;
      bgRunning = Array.isArray(r.running) && r.running.length > 0;
      if (wasRunning && !bgRunning && Array.isArray(r.recent) && r.recent[0]) {
        const fin = r.recent[0];
        const key = `${fin.designId}:${fin.finishedAt}`;
        if (!seenFinished.has(key)) {
          seenFinished.add(key);
          document.getElementById('__lc_design_toast')?.remove();
          const t = document.createElement('div');
          t.id = '__lc_design_toast';
          t.innerHTML = `${STATIC_FISH_IMG}<div><b>${L('Design ready', '设计已完成')}</b><div style="font-size:12px;opacity:.75">${esc(fin.title)} · ${L('Click to open', '点击打开')}</div></div>`;
          t.onclick = () => { location.href = '/design?id=' + encodeURIComponent(fin.designId); };
          document.body.appendChild(t);
          setTimeout(() => t.remove(), 8000);
        }
      }
    } catch {}
  }

  // ---- Sidebar Usage entry + live balance badge ----
  let usageBadgeText = '';
  function applyUsageBadge(r) {
    if (!r || !r.ok || !r.data) return;
    if (r.plan && typeof r.plan === 'object') {
      if (r.plan.plan === 'free' || r.plan.plan === 'paid') userPlan = r.plan.plan;
      if (typeof r.plan.maxSubagents === 'number') maxSubagents = r.plan.maxSubagents;
      userPlanMeta = r.plan;
      lastComposerSig = '';
      lastSubagentSig = '';
      renderComposerModeBar();
    }
    const d = r.data;
    const cur = String(d.currency || 'USD').toUpperCase();
    const sym = cur === 'CNY' ? '¥' : cur === 'EUR' ? '€' : '$';
    if (d.billing_mode === 'unlimited') usageBadgeText = '∞';
    else if (typeof d.balance_usd === 'number') usageBadgeText = sym + d.balance_usd.toFixed(2);
    else if (typeof d.balance === 'number') usageBadgeText = sym + d.balance.toFixed(2);
    syncUsageSidebarBadge();
  }
  function syncUsageSidebarBadge() {
    const row = document.querySelector('[data-local-usage]');
    if (!row) return;
    const icon = row.querySelector('[data-cds="Icon"]');
    if (icon && !icon.querySelector('svg')) icon.innerHTML = USAGE_SVG;
    let badge = row.querySelector('.__lc_ubadge');
    if (usageBadgeText) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = '__lc_ubadge';
        badge.style.cssText = 'margin-left:auto;padding-right:8px;flex:none;font-size:11.5px;opacity:.65;font-weight:520;font-variant-numeric:tabular-nums';
        (row.querySelector('a') || row).appendChild(badge);
      }
      badge.textContent = usageBadgeText;
    } else badge?.remove();
  }
  function setSidebarRowLabel(row, label) {
    const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.parentElement?.closest('.__lc_ubadge')) continue;
      if (n.nodeValue.trim()) {
        if (n.nodeValue !== label) n.nodeValue = label;
        return;
      }
    }
  }

  function syncSidebarExtraRows() {
    const qRow = document.querySelector('[data-local-quick]');
    if (qRow) {
      const icon = qRow.querySelector('[data-cds="Icon"]');
      if (icon && !icon.querySelector('svg')) icon.innerHTML = CAMERA_SVG;
      setSidebarRowLabel(qRow, L('Quick Ask', '截图即问'));
      let badge = qRow.querySelector('.__lc_ubadge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = '__lc_ubadge';
        badge.style.cssText = 'margin-left:auto;padding-right:8px;flex:none;font-size:11px;opacity:.55;font-weight:500;font-variant-numeric:tabular-nums';
        (qRow.querySelector('a') || qRow).appendChild(badge);
      }
      const wantSc = shortShortcutBadge(quickShortcuts.quickAsk);
      if (badge.textContent !== wantSc) badge.textContent = wantSc;
      const wantTitle = L(
        `Quick Ask & Screenshot (${quickShortcuts.quickAsk})`,
        `快捷浮窗与框选截图即问（全局快捷键 ${quickShortcuts.quickAsk}）`
      );
      if (qRow.getAttribute('title') !== wantTitle) qRow.setAttribute('title', wantTitle);
    }
    document.querySelector('[data-local-xmas]')?.remove();
  }

  function addUsage() {
    const pin = document.querySelector('[data-testid="nav-pin-rows"]');
    const cust = pin?.querySelector('a[href="/customize"]') || document.querySelector('a[href="/customize"]');
    if (!cust) return;
    const baseRow = cust.closest('[data-row]') !== cust ? cust.closest('[data-row]') : cust;
    if (!document.querySelector('[data-local-usage]')) {
      const c = baseRow.cloneNode(true);
      c.setAttribute('data-local-usage', '1');
      const link = c.tagName === 'A' ? c : c.querySelector('a');
      if (link) {
        link.setAttribute('href', '#usage');
        link.removeAttribute('aria-current');
        link.removeAttribute('data-active');
      }
      const icon = c.querySelector('[data-cds="Icon"]');
      if (icon) icon.innerHTML = USAGE_SVG;
      const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.trim() === 'Customize' || n.nodeValue.trim() === '自定义') n.nodeValue = 'Usage';
      baseRow.parentElement.insertBefore(c, baseRow.nextSibling);
      (link || c).addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        overlay('/_local/usage.html');
      });
      syncUsageSidebarBadge();
    }
    const usageRow = document.querySelector('[data-local-usage]');
    if (usageRow && !document.querySelector('[data-local-quick]')) {
      const q = baseRow.cloneNode(true);
      q.setAttribute('data-local-quick', '1');
      const link = q.tagName === 'A' ? q : q.querySelector('a');
      if (link) {
        link.setAttribute('href', '#quick-ask');
        link.removeAttribute('aria-current');
        link.removeAttribute('data-active');
      }
      const icon = q.querySelector('[data-cds="Icon"]');
      if (icon) icon.innerHTML = CAMERA_SVG;
      usageRow.parentElement.insertBefore(q, usageRow.nextSibling);
      (link || q).addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        localApi('/quick/open', { method: 'POST', body: {} })
          .then((r) => {
            if (r?.mode === 'web' && r?.url) overlay(r.url);
          })
          .catch(() => overlay('/_local/quick.html'));
      });
    }
    syncSidebarExtraRows();
  }
  function refreshUsageBadge() {
    localApi('/usage/balance').then(applyUsageBadge).catch(() => {});
  }

  // ---- Ultra-slim Top Announcement Banner (click to expand full panel) ----
  let latestAnnouncements = [];
  let lastAnnSig = '';
  let annOutsideClose = null;
  const getDismissedAnnId = () => { try { return localStorage.getItem('__lc_dismissed_ann') || ''; } catch { return ''; } };
  const setDismissedAnnId = (id) => { try { localStorage.setItem('__lc_dismissed_ann', id || ''); } catch {} };

  function closeAnnPop() {
    document.getElementById('__lc_ann_pop')?.remove();
    document.getElementById('__lc_ann_bar')?.classList.remove('open');
    if (annOutsideClose) {
      document.removeEventListener('mousedown', annOutsideClose, true);
      annOutsideClose = null;
    }
  }

  function openAnnPop(anchorBar) {
    if (document.getElementById('__lc_ann_pop')) { closeAnnPop(); return; }
    const pop = document.createElement('div');
    pop.id = '__lc_ann_pop';

    const fillPop = () => {
      const cards = latestAnnouncements.length
        ? latestAnnouncements.map((a) => `
            <div class="ap-card">
              <div class="ap-ctop">
                <div class="ap-ctitle">${a.pinned ? `<span class="ap-tag pin">${L('Pinned', '置顶')}</span>` : ''}<span class="ap-tag">${esc(a.tag || L('Notice', '公告'))}</span>${esc(a.title)}</div>
                ${a.date ? `<span class="ap-cdate">${esc(a.date)}</span>` : ''}
              </div>
              ${a.body ? `<div class="ap-cbody">${esc(a.body)}</div>` : ''}
            </div>`).join('')
        : `<div style="padding:12px;opacity:.6">${L('No announcements yet.', '暂无公告')}</div>`;

      pop.innerHTML = `
        <div class="ap-head">
          <b><img src="/_local/fish-icon.svg" width="16" height="16" alt=""> ${L('Announcements', '公告栏')}</b>
          <div class="ap-hacts">
            <button type="button" class="ap-btn" id="__lc_ap_ref">${L('Refresh', '刷新')}</button>
            <button type="button" class="ap-x" id="__lc_ap_x" title="${esc(L('Close', '关闭'))}">×</button>
          </div>
        </div>
        <div class="ap-body">${cards}</div>
      `;
      pop.querySelector('#__lc_ap_x').onclick = closeAnnPop;
      pop.querySelector('#__lc_ap_ref').onclick = async (e) => {
        const b = e.currentTarget;
        b.disabled = true; b.textContent = L('Refreshing…', '刷新中…');
        try {
          const r = await localApi('/announcements?refresh=1');
          if (Array.isArray(r.announcements)) {
            latestAnnouncements = r.announcements;
            lastAnnSig = '';
            renderAnnouncementBar();
            fillPop();
          }
        } catch {}
        if (b.isConnected) { b.disabled = false; b.textContent = L('Refresh', '刷新'); }
      };
    };

    fillPop();
    document.body.appendChild(pop);
    anchorBar?.classList.add('open');

    const rect = anchorBar.getBoundingClientRect();
    const pw = pop.offsetWidth || 500;
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - pw / 2, window.innerWidth - pw - 12));
    pop.style.left = left + 'px';
    pop.style.top = (rect.bottom + 8) + 'px';

    annOutsideClose = (ev) => {
      if (!pop.contains(ev.target) && !anchorBar.contains(ev.target)) closeAnnPop();
    };
    setTimeout(() => document.addEventListener('mousedown', annOutsideClose, true), 0);
  }

  function applyAnnouncements(r) {
    if (r && Array.isArray(r.announcements)) {
      latestAnnouncements = r.announcements;
      lastAnnSig = '';
      renderAnnouncementBar();
    }
  }

  function renderAnnouncementBar() {
    const top = latestAnnouncements[0];
    if (!top || top.id === getDismissedAnnId()) {
      document.getElementById('__lc_ann_bar')?.remove();
      closeAnnPop();
      lastAnnSig = '';
      return;
    }
    const pane = document.querySelector('[data-testid="primary-pane"]');
    if (!pane) return;
    if (getComputedStyle(pane).position === 'static') pane.style.position = 'relative';

    const sig = `${appLang}|${top.id}|${top.tag}|${top.title}`;
    let bar = pane.querySelector('#__lc_ann_bar');
    document.querySelectorAll('#__lc_ann_bar').forEach((el) => { if (el !== bar) el.remove(); });
    if (bar && lastAnnSig === sig) return;
    lastAnnSig = sig;

    if (!bar) {
      bar = document.createElement('div');
      bar.id = '__lc_ann_bar';
      pane.appendChild(bar);
    }
    bar.innerHTML = `
      <span class="ab-tag">${esc(top.tag || L('Notice', '公告'))}</span>
      <span class="ab-clip"><span class="ab-txt">${esc(top.title)}</span></span>
      <span class="ab-chev">${CHEV_SVG}</span>
      <button type="button" class="ab-x" aria-label="Dismiss announcement" title="${esc(L('Dismiss', '关闭此条公告'))}">×</button>
    `;
    requestAnimationFrame(() => {
      const clip = bar.querySelector('.ab-clip');
      const txt = bar.querySelector('.ab-txt');
      if (!clip || !txt) return;
      const diff = txt.scrollWidth - clip.clientWidth;
      if (diff > 2) {
        bar.classList.add('overflowing');
        bar.style.setProperty('--ann-shift', `-${diff + 4}px`);
        bar.style.setProperty('--ann-dur', `${Math.max(5, Math.min(16, Math.round(diff / 22) + 4))}s`);
      } else {
        bar.classList.remove('overflowing');
      }
    });
  }

  function refreshAnnouncements() {
    localApi('/announcements').then(applyAnnouncements).catch(() => {});
  }

  // ---- Categorized Model Selector Popover (GPT / Gemini / Claude / 国模) + Inline "hi" Check ----
  const MODEL_CAT_META = {
    gpt: { icon: '⚡', zh: 'GPT', en: 'GPT', subZh: 'OpenAI GPT 系列', subEn: 'OpenAI GPT series' },
    gemini: { icon: '✦', zh: 'Gemini', en: 'Gemini', subZh: 'Google Gemini 系列', subEn: 'Google Gemini series' },
    claude: { icon: '◆', zh: 'Claude', en: 'Claude', subZh: 'Anthropic Claude 系列', subEn: 'Anthropic Claude series' },
    cn: { icon: '❖', zh: '国模', en: 'Chinese', subZh: 'MiniMax · SWE · 国产模型', subEn: 'MiniMax · SWE · Chinese models' },
    other: { icon: '○', zh: '其他', en: 'Other', subZh: '其他已发现模型', subEn: 'Other discovered models' },
  };
  const EFFORT_SHORT = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };

  function applyModelCatalog(data) {
    if (!data || !Array.isArray(data.models)) return;
    modelCatalog = data;
    modelBillingByName.clear();
    for (const m of data.models) {
      if (m?.name && m?.billing?.badge) {
        modelBillingByName.set(m.name.trim().toLowerCase(), m.billing);
      }
    }
    syncModelButtonLabel();
    renderModelSelectorPopIfOpen();
    // If backend is still finishing initial discovery on fresh startup, poll briefly until ready so GPT/all models appear immediately without reload
    const d = data.discovery || {};
    if ((d.probing || d.source === 'fallback') && modelBootPollCount < 8 && !modelBootPollTimer) {
      modelBootPollCount++;
      modelBootPollTimer = setTimeout(() => {
        modelBootPollTimer = null;
        loadModelCatalog();
      }, 1000);
    } else if (!d.probing && d.source && d.source !== 'fallback') {
      modelBootPollCount = 0;
    }
  }

  function loadModelCatalog() {
    return localApi('/models')
      .then((d) => { applyModelCatalog(d); return d; })
      .catch(() => null);
  }

  function syncModelButtonLabel() {
    const active = modelCatalog?.active;
    if (!active?.model) return;
    const btn = document.querySelector('[data-testid="model-selector-dropdown"]');
    if (!btn) return;
    const nameText = active.name || active.model;
    const effortText = (!active.bare && active.effort) ? (' ' + (EFFORT_SHORT[active.effort] || active.effort)) : '';
    const fastText = active.fast_mode === 'fast' && active.hasFast ? ' Fast' : '';
    const suffixText = effortText + fastText;
    const nameEl = btn.querySelector('span.truncate');
    if (nameEl && nameEl.textContent !== nameText) {
      nameEl.textContent = nameText;
    }
    const effortEl = nameEl?.nextElementSibling;
    if (effortEl) {
      if (effortEl.textContent !== suffixText) effortEl.textContent = suffixText;
      const wantDisp = suffixText ? '' : 'none';
      if (effortEl.style.display !== wantDisp) effortEl.style.display = wantDisp;
    }
    const wantAria = `Model: ${nameText}${suffixText}`;
    if (btn.getAttribute('aria-label') !== wantAria) {
      btn.setAttribute('aria-label', wantAria);
    }
  }

  function closeModelSelectorPop() {
    document.getElementById('__lc_model_pop')?.remove();
    modelPopAnchor = null;
    modelPopSearch = '';
  }

  function positionModelPop(pop, anchor) {
    if (!pop || !anchor || !anchor.isConnected) return;
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth || Math.min(520, window.innerWidth - 20);
    const ph = pop.offsetHeight || Math.min(480, window.innerHeight * 0.75);
    let left = r.right - pw;
    if (left < 10) left = Math.max(10, r.left);
    if (left + pw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - pw - 10);
    let top = r.top - ph - 8;
    if (top < 12) {
      const below = r.bottom + 8;
      top = (below + ph <= window.innerHeight - 10) ? below : Math.max(12, window.innerHeight - ph - 12);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function visibleModelsForCatalog(catData) {
    const all = Array.isArray(catData?.models) ? catData.models : [];
    return modelPopShowFailed ? all : all.filter((m) => !m.hiddenByTest);
  }

  function renderModelSelectorPopIfOpen() {
    const pop = document.getElementById('__lc_model_pop');
    if (!pop) return;
    const zh = appLang === 'zh';
    const data = modelCatalog;
    const active = data?.active || {};
    const disc = data?.discovery || {};
    const cats = Array.isArray(data?.categories) && data.categories.length
      ? data.categories
      : [
          { id: 'gpt', nameZh: 'GPT', nameEn: 'GPT' },
          { id: 'gemini', nameZh: 'Gemini', nameEn: 'Gemini' },
          { id: 'claude', nameZh: 'Claude', nameEn: 'Claude' },
          { id: 'cn', nameZh: '国模', nameEn: 'Chinese' },
        ];
    const visAll = visibleModelsForCatalog(data);
    const failedCount = (data?.models || []).filter((m) => m.hiddenByTest).length;
    if (!modelPopActiveCat || !cats.some((c) => c.id === modelPopActiveCat)) {
      const actCat = active.category;
      modelPopActiveCat = (actCat && cats.some((c) => c.id === actCat)) ? actCat : 'gpt';
    }

    const q = modelPopSearch.trim().toLowerCase();
    const listItems = q
      ? visAll.filter((m) => {
          const hay = `${m.name || ''} ${m.id || ''} ${m.wireId || ''} ${m.billing?.badge || ''} ${m.billing?.discount_label || ''} ${m.category || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : visAll.filter((m) => m.category === modelPopActiveCat);

    const activeCatMeta = MODEL_CAT_META[modelPopActiveCat] || MODEL_CAT_META.other;
    const activeCatObj = cats.find((c) => c.id === modelPopActiveCat);
    const activeCatTitle = q
      ? (zh ? `搜索结果 · ${listItems.length} 个匹配` : `Search results · ${listItems.length} match${listItems.length === 1 ? '' : 'es'}`)
      : `${zh ? (activeCatObj?.nameZh || activeCatMeta.zh) : (activeCatObj?.nameEn || activeCatMeta.en)} · ${zh ? `${listItems.length} 个模型` : `${listItems.length} model${listItems.length === 1 ? '' : 's'}`}`;
    const activeCatSub = q ? '' : (zh ? activeCatMeta.subZh : activeCatMeta.subEn);

    // Status / notice bar
    let noticeText = modelPopNotice;
    let noticeErr = modelPopNoticeErr;
    if (modelPopTestingAll) {
      noticeText = zh ? '正在向所有模型发送 "hi" 检测可用性，请稍候…' : 'Sending "hi" to every model to verify availability…';
      noticeErr = false;
    } else if (modelPopSyncing) {
      noticeText = zh ? '正在从上游拉取最新模型目录…' : 'Syncing latest model catalog from upstream…';
      noticeErr = false;
    } else if (!noticeText && disc.probing) {
      noticeText = zh ? '正在自动发现上游模型列表…' : 'Discovering upstream models…';
      noticeErr = false;
    } else if (!noticeText && disc.error) {
      noticeText = `⚠ ${disc.error}`;
      noticeErr = true;
    }

    const showNotice = Boolean(noticeText || failedCount > 0);
    const noticeHtml = showNotice
      ? `<div class="mp-notice${noticeErr ? ' err' : ''}">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(noticeText || (zh ? `已隐藏 ${failedCount} 个检测未通过的模型` : `${failedCount} failed model${failedCount === 1 ? '' : 's'} hidden`))}</span>
          ${failedCount > 0 ? `<button type="button" class="mp-toggle-fail" data-mp-act="toggle-failed">${modelPopShowFailed ? (zh ? '隐藏不可用' : 'Hide failed') : (zh ? `显示不可用 (${failedCount})` : `Show failed (${failedCount})`)}</button>` : ''}
        </div>`
      : '';

    const dirsHtml = cats.map((c) => {
      const meta = MODEL_CAT_META[c.id] || MODEL_CAT_META.other;
      const cnt = visAll.filter((m) => m.category === c.id).length;
      const isOn = !q && modelPopActiveCat === c.id;
      const hasActive = active.category === c.id;
      return `<button type="button" class="mp-dir${isOn ? ' on' : ''}" data-mp-cat="${esc(c.id)}">
        <span class="mp-dir-ic">${meta.icon}</span>
        <span class="mp-dir-nm">${esc(zh ? c.nameZh : c.nameEn)}</span>
        ${hasActive ? '<span class="mp-dir-dot" title="' + esc(zh ? '当前使用' : 'Active') + '"></span>' : ''}
        <span class="mp-dir-cnt">${cnt}</span>
      </button>`;
    }).join('');

    const itemsHtml = listItems.length
      ? listItems.map((m) => {
          const isSelected = active.model === m.id;
          const dotCls = m.ok === true ? ' ok' : m.ok === false ? ' fail' : '';
          const billHtml = m.billing?.badge
            ? `<span class="__lc_mbubble ${esc(m.billing.tier || '')}" title="${esc(m.billing.discount_label || m.billing.badge)}">${esc(m.billing.badge)}</span>`
            : '';
          let subText = m.id;
          let subCls = '';
          if (m.ok === true) {
            subText = `${m.id} · ✓ ${m.ms != null ? m.ms + 'ms' : 'OK'}${m.reply ? ' · “' + m.reply + '”' : ''}`;
            subCls = ' ok';
          } else if (m.ok === false) {
            subText = `${m.id} · ✗ ${m.httpStatus ? m.httpStatus + ' ' : ''}${m.error || (zh ? '不可用' : 'Failed')}`;
            subCls = ' fail';
          }
          const testingThis = modelPopTestingId === m.id;
          return `<div class="mp-item${isSelected ? ' on' : ''}${m.ok === false ? ' failed' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-mp-model="${esc(m.id)}">
            <span class="mp-dot${dotCls}" title="${esc(m.ok === true ? (zh ? 'hi 检测通过' : 'hi check passed') : m.ok === false ? (zh ? 'hi 检测失败' : 'hi check failed') : (zh ? '未检测' : 'Untested'))}"></span>
            <div class="mp-imain">
              <div class="mp-itop">
                <span class="mp-inm">${esc(m.name || m.id)}</span>
                ${billHtml}
              </div>
              <div class="mp-isub${subCls}" title="${esc(subText)}">${esc(subText)}</div>
            </div>
            <button type="button" class="mp-onehi" data-mp-test="${esc(m.id)}" ${testingThis || modelPopTestingAll ? 'disabled' : ''} title="${esc(zh ? '发送 hi 检测此模型' : 'Test this model with hi')}">${testingThis ? '…' : 'hi'}</button>
            <span class="mp-chk">${isSelected ? '✓' : ''}</span>
          </div>`;
        }).join('')
      : `<div class="mp-empty">${q ? (zh ? '未找到匹配的模型' : 'No matching models') : (zh ? '该分类暂无模型，可点击右上角“hi 检测”或“刷新”' : 'No models in this category yet. Click “hi Check” or Refresh.')}</div>`;

    const showEffortBar = (!active.bare && Array.isArray(active.efforts) && active.efforts.length > 1) || active.hasFast;
    const footerHtml = showEffortBar
      ? `<div class="mp-ft">
          <div class="mp-eff-wrap">
            <span class="mp-eff-lbl">${zh ? '思考强度' : 'Effort'}</span>
            ${(active.efforts || []).map((ef) => `<button type="button" class="mp-eff${active.effort === ef ? ' on' : ''}" data-mp-effort="${esc(ef)}">${esc(EFFORT_SHORT[ef] || ef)}</button>`).join('')}
          </div>
          ${active.hasFast ? `<button type="button" class="mp-eff${active.fast_mode === 'fast' ? ' on' : ''}" data-mp-fast="1">⚡ Fast</button>` : ''}
        </div>`
      : '';

    const prevFocusSearch = document.activeElement?.classList?.contains('mp-search');
    const prevSelStart = prevFocusSearch ? document.activeElement.selectionStart : null;
    const prevListScroll = pop.querySelector('.mp-list')?.scrollTop || 0;

    pop.innerHTML = `
      <div class="mp-hd">
        <div class="mp-title-wrap">
          <span class="mp-title">${zh ? '选择模型' : 'Select model'}</span>
          <span class="mp-cnt">${zh ? `${visAll.length} 可用` : `${visAll.length} active`}</span>
        </div>
        <div class="mp-acts">
          <button type="button" class="mp-btn hi" data-mp-act="hi-all" ${modelPopTestingAll || modelPopSyncing ? 'disabled' : ''} title="${esc(zh ? '向所有模型发送 hi 实时验证可用性，结果立即生效' : 'Send "hi" to every model to verify live availability')}">
            ${modelPopTestingAll ? (zh ? '⚡ 检测中…' : '⚡ Checking…') : (zh ? '⚡ hi 检测' : '⚡ hi Check')}
          </button>
          <button type="button" class="mp-btn icon" data-mp-act="sync" ${modelPopTestingAll || modelPopSyncing ? 'disabled' : ''} title="${esc(zh ? '快速拉取上游最新模型列表' : 'Sync upstream model list')}">↻</button>
        </div>
      </div>
      <div class="mp-search-wrap">
        <input type="text" class="mp-search" placeholder="${esc(zh ? '搜索模型名称 / ID / 2折 / 免费…' : 'Search model name, ID, discount…')}" value="${esc(modelPopSearch)}">
      </div>
      ${noticeHtml}
      <div class="mp-body">
        <div class="mp-dirs" role="tablist" aria-label="${esc(zh ? '模型分类目录' : 'Model categories')}">${dirsHtml}</div>
        <div class="mp-list-pane">
          <div class="mp-cat-hd">
            <span>${esc(activeCatTitle)}</span>
            ${activeCatSub ? `<span>${esc(activeCatSub)}</span>` : ''}
          </div>
          <div class="mp-list" role="listbox">${itemsHtml}</div>
        </div>
      </div>
      ${footerHtml}
    `;

    const listEl = pop.querySelector('.mp-list');
    if (listEl && prevListScroll) listEl.scrollTop = prevListScroll;
    if (prevFocusSearch) {
      const inp = pop.querySelector('.mp-search');
      if (inp) {
        inp.focus();
        if (typeof prevSelStart === 'number') inp.setSelectionRange(prevSelStart, prevSelStart);
      }
    }
    if (modelPopAnchor) positionModelPop(pop, modelPopAnchor);
  }

  function openModelSelectorPop(anchor) {
    const existing = document.getElementById('__lc_model_pop');
    if (existing) {
      closeModelSelectorPop();
      return;
    }
    closeSlashPop();
    closeAnnPop();
    modelPopAnchor = anchor;
    modelPopSearch = '';
    modelPopNotice = '';
    modelPopNoticeErr = false;
    modelPopActiveCat = modelCatalog?.active?.category || 'gpt';

    const pop = document.createElement('div');
    pop.id = '__lc_model_pop';
    pop.addEventListener('mousedown', (e) => { e.stopPropagation(); });
    pop.addEventListener('input', (e) => {
      if (e.target.classList?.contains('mp-search')) {
        modelPopSearch = e.target.value || '';
        renderModelSelectorPopIfOpen();
      }
    });
    pop.addEventListener('click', async (e) => {
      e.stopPropagation();
      const zh = appLang === 'zh';
      const catBtn = e.target.closest('[data-mp-cat]');
      if (catBtn) {
        modelPopActiveCat = catBtn.dataset.mpCat;
        modelPopSearch = '';
        renderModelSelectorPopIfOpen();
        return;
      }
      const oneHi = e.target.closest('[data-mp-test]');
      if (oneHi) {
        const id = oneHi.dataset.mpTest;
        if (!id || modelPopTestingId || modelPopTestingAll) return;
        modelPopTestingId = id;
        modelPopNotice = zh ? `正在向 ${id} 发送 "hi" 检测…` : `Testing ${id} with "hi"…`;
        modelPopNoticeErr = false;
        renderModelSelectorPopIfOpen();
        try {
          const r = await localApi('/settings/models/test', { method: 'POST', body: { id } });
          if (r?.catalog) applyModelCatalog(r.catalog);
          const res = r?.result;
          if (res?.ok) {
            modelPopNotice = zh
              ? `✓ ${res.name} 可用 (${res.ms}ms${res.reply ? ' · “' + res.reply + '”' : ''})`
              : `✓ ${res.name} OK (${res.ms}ms${res.reply ? ' · “' + res.reply + '”' : ''})`;
            modelPopNoticeErr = false;
          } else {
            modelPopNotice = zh
              ? `✗ ${res?.name || id} 不可用：${res?.error || '失败'}`
              : `✗ ${res?.name || id} failed: ${res?.error || 'Error'}`;
            modelPopNoticeErr = true;
          }
        } catch (err) {
          modelPopNotice = `✗ ${err.message || err}`;
          modelPopNoticeErr = true;
        } finally {
          modelPopTestingId = null;
          renderModelSelectorPopIfOpen();
        }
        return;
      }
      const actBtn = e.target.closest('[data-mp-act]');
      if (actBtn) {
        const act = actBtn.dataset.mpAct;
        if (act === 'toggle-failed') {
          modelPopShowFailed = !modelPopShowFailed;
          renderModelSelectorPopIfOpen();
          return;
        }
        if (act === 'sync') {
          if (modelPopSyncing || modelPopTestingAll) return;
          modelPopSyncing = true;
          modelPopNotice = '';
          modelPopNoticeErr = false;
          renderModelSelectorPopIfOpen();
          try {
            const r = await localApi('/settings/models/sync', { method: 'POST', body: {} });
            if (r?.catalog) applyModelCatalog(r.catalog);
            const cnt = r?.catalog?.discovery?.modelCount ?? r?.catalog?.models?.length ?? 0;
            modelPopNotice = zh ? `✓ 已同步最新模型目录（${cnt} 个可用）` : `✓ Synced model catalog (${cnt} active)`;
            modelPopNoticeErr = false;
          } catch (err) {
            modelPopNotice = `✗ ${err.message || err}`;
            modelPopNoticeErr = true;
          } finally {
            modelPopSyncing = false;
            renderModelSelectorPopIfOpen();
          }
          return;
        }
        if (act === 'hi-all') {
          if (modelPopTestingAll || modelPopSyncing) return;
          modelPopTestingAll = true;
          modelPopNotice = '';
          modelPopNoticeErr = false;
          renderModelSelectorPopIfOpen();
          try {
            const r = await localApi('/settings/models/refresh', { method: 'POST', body: {} });
            if (r?.catalog) applyModelCatalog(r.catalog);
            else await loadModelCatalog();
            const d = r?.catalog?.discovery || r?.modelDiscovery || {};
            modelPopNotice = zh
              ? `✓ hi 检测完成：${d.passedCount ?? 0} 个可用，${d.failedCount ?? 0} 个不可用（已即时生效）`
              : `✓ hi check done: ${d.passedCount ?? 0} OK, ${d.failedCount ?? 0} failed (applied live)`;
            modelPopNoticeErr = Boolean(d.error);
            if (d.error) modelPopNotice += ` · ${d.error}`;
          } catch (err) {
            modelPopNotice = `✗ ${err.message || err}`;
            modelPopNoticeErr = true;
          } finally {
            modelPopTestingAll = false;
            renderModelSelectorPopIfOpen();
          }
          return;
        }
      }
      const effBtn = e.target.closest('[data-mp-effort]');
      if (effBtn) {
        const ef = effBtn.dataset.mpEffort;
        if (!ef || !modelCatalog?.active?.model) return;
        const next = await localApi('/models/select', { method: 'POST', body: { model: modelCatalog.active.model, effort: ef } }).catch(() => null);
        if (next) applyModelCatalog(next);
        return;
      }
      const fastBtn = e.target.closest('[data-mp-fast]');
      if (fastBtn) {
        if (!modelCatalog?.active?.model) return;
        const nextFast = modelCatalog.active.fast_mode === 'fast' ? 'off' : 'fast';
        const next = await localApi('/models/select', { method: 'POST', body: { model: modelCatalog.active.model, fast_mode: nextFast } }).catch(() => null);
        if (next) applyModelCatalog(next);
        return;
      }
      const item = e.target.closest('[data-mp-model]');
      if (item) {
        const modelId = item.dataset.mpModel;
        if (!modelId) return;
        const next = await localApi('/models/select', { method: 'POST', body: { model: modelId } }).catch(() => null);
        if (next) applyModelCatalog(next);
        closeModelSelectorPop();
      }
    });

    document.body.appendChild(pop);
    renderModelSelectorPopIfOpen();
    loadModelCatalog();
  }

  // Intercept the native model selector trigger cleanly so our categorized directory popover opens instead
  for (const evName of ['pointerdown', 'mousedown']) {
    document.addEventListener(evName, (e) => {
      const btn = e.target?.closest?.('[data-testid="model-selector-dropdown"]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }, true);
  }
  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('[data-testid="model-selector-dropdown"]');
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      openModelSelectorPop(btn);
      return;
    }
    const pop = document.getElementById('__lc_model_pop');
    if (pop && !pop.contains(e.target)) {
      closeModelSelectorPop();
    }
  }, true);
  document.addEventListener('keydown', (e) => {
    const btn = e.target?.closest?.('[data-testid="model-selector-dropdown"]');
    if (btn && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      openModelSelectorPop(btn);
    }
  }, true);
  window.addEventListener('resize', () => {
    const pop = document.getElementById('__lc_model_pop');
    if (pop && modelPopAnchor) positionModelPop(pop, modelPopAnchor);
  });

  // ---- Model Selector green billing multiplier bubbles (fallback if native menu ever opens) ----
  function decorateModelSelectorBubbles() {
    if (!modelBillingByName.size) return;
    document.querySelectorAll('[data-cds-overlay] [role="menuitemradio"]').forEach((item) => {
      if (item.querySelector('.__lc_mbubble')) return;
      const row = item.querySelector('span.flex.min-w-0.items-center');
      const nameEl = row?.querySelector('span.truncate');
      if (!row || !nameEl) return;
      const key = nameEl.textContent.trim().toLowerCase();
      const bill = modelBillingByName.get(key);
      if (!bill?.badge) return;
      const pill = document.createElement('span');
      pill.className = `__lc_mbubble ${bill.tier || ''}`;
      pill.textContent = bill.badge;
      pill.title = bill.discount_label
        ? `计费倍率：${bill.multiplier != null ? bill.multiplier + 'x ' : ''}(${bill.discount_label})`
        : `计费倍率：${bill.badge}`;
      row.appendChild(pill);
    });
  }

  // ---- Per-reply Cost & Savings Footer ----
  let costConvId = null;
  let costItems = [];
  let costFetchInFlight = false;
  let costPollTimers = [];

  function formatTokCompact(n) {
    const v = Number(n || 0);
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
    return String(Math.round(v));
  }

  function formatRmbCost(rmb, isFree) {
    if (isFree) return '¥0.00';
    const v = Number(rmb || 0);
    if (v <= 0) return '¥0.00';
    if (v < 0.0001) return '<¥0.0001';
    if (v < 0.01) return `¥${v.toFixed(4)}`;
    if (v < 1) return `¥${v.toFixed(3)}`;
    return `¥${v.toFixed(2)}`;
  }

  function fetchConvCosts(cid) {
    if (!cid || costFetchInFlight) return;
    costFetchInFlight = true;
    localApi(`/conversations/${encodeURIComponent(cid)}/costs`)
      .then((d) => {
        if (d && d.convId === currentChatId()) {
          costConvId = d.convId;
          costItems = Array.isArray(d.items) ? d.items : [];
          renderTurnCostFooters();
        }
      })
      .catch(() => {})
      .finally(() => { costFetchInFlight = false; });
  }

  function scheduleCostRefreshAfterStream(fetchPromise) {
    for (const t of costPollTimers) clearTimeout(t);
    costPollTimers = [];
    const kick = () => {
      const cid = currentChatId();
      if (cid) fetchConvCosts(cid);
    };
    Promise.resolve(fetchPromise)
      .then(async (resp) => {
        // Clone & drain body quietly so we trigger right after SSE completes!
        try {
          const clone = resp?.clone?.();
          if (clone?.body) {
            const reader = clone.body.getReader();
            while (true) {
              const { done } = await reader.read();
              if (done) break;
            }
          }
        } catch {}
        kick();
        // Second refresh picks up exact /v1/balance ledger refinement + updates sidebar balance pill
        costPollTimers.push(setTimeout(() => { kick(); refreshUsageBadge(); }, 1100));
        costPollTimers.push(setTimeout(kick, 2500));
      })
      .catch(() => {});
  }

  function renderTurnCostFooters() {
    const cid = currentChatId();
    if (!cid) {
      costConvId = null;
      costItems = [];
      return;
    }
    if (costConvId !== cid) {
      costConvId = cid;
      costItems = [];
      fetchConvCosts(cid);
      return;
    }
    const nodes = document.querySelectorAll('[data-is-streaming]');
    if (!nodes.length) return;
    if (nodes.length > costItems.length && !costFetchInFlight) {
      const lastDone = nodes[nodes.length - 1]?.getAttribute('data-is-streaming') === 'false';
      if (lastDone) fetchConvCosts(cid);
    }
    const zh = appLang === 'zh';
    nodes.forEach((host, idx) => {
      if (host.getAttribute('data-is-streaming') !== 'false') return;
      const item = costItems[idx];
      const tc = item?.turn_cost;
      if (!tc) return;
      const costStr = formatRmbCost(tc.costRmb, tc.isFree);
      const tokStr = tc.totalTokens > 0 ? `${formatTokCompact(tc.totalTokens)} tokens` : '';
      const discTag = tc.isFree
        ? (zh ? '免费' : 'Free')
        : (tc.discountLabel || tc.badge || '');
      const approx = (tc.exact || tc.isFree) ? '' : (zh ? '约 ' : '~');
      const mainParts = [
        tc.modelName || tc.model,
        discTag && !String(discTag).includes('标准付费') ? discTag : (tc.badge || ''),
        tokStr,
        zh ? `本次${approx}${costStr}` : `${approx}${costStr}`,
      ].filter(Boolean);
      const saveText = tc.isFree
        ? (zh ? '省 100%' : '100% free')
        : (tc.savedPct > 0
          ? (zh ? `比官方省 ${tc.savedPct}%` : `Saved ${tc.savedPct}%`)
          : '');
      const sig = `${appLang}|${tc.model}|${tc.costRmb}|${tc.totalTokens}|${tc.exact}|${tc.savedPct}`;
      let bar = host.querySelector(':scope > .__lc_turn_cost');
      if (bar && bar.dataset.lcCostSig === sig) return;
      if (!bar) {
        bar = document.createElement('div');
        bar.className = '__lc_turn_cost';
        host.appendChild(bar);
      }
      bar.dataset.lcCostSig = sig;
      const tipParts = [
        zh ? `输入 ${tc.inputTokens || 0} tokens` : `In ${tc.inputTokens || 0} tokens`,
        zh ? `输出 ${tc.outputTokens || 0} tokens` : `Out ${tc.outputTokens || 0} tokens`,
      ];
      if (tc.cacheReadTokens > 0) tipParts.push(zh ? `缓存命中 ${tc.cacheReadTokens}` : `Cache read ${tc.cacheReadTokens}`);
      if (tc.savedPct > 0 && tc.officialRmb > 0) {
        tipParts.push(zh ? `官方原价约 ${formatRmbCost(tc.officialRmb, false)}` : `Official ~${formatRmbCost(tc.officialRmb, false)}`);
      }
      tipParts.push(`1 USD = ¥${tc.usdCny || 7}`);
      bar.title = tipParts.join(' · ');
      bar.innerHTML =
        `<span>${esc(mainParts.join(' · '))}</span>` +
        (saveText ? `<span class="tc-save">${esc(saveText)}</span>` : '');
    });
  }

  const safeRun = (fn) => { try { fn(); } catch (e) { console.error('[Fish AI bridge]', e); } };

  let rafQueued = false;
  const runPatches = () => {
    rafQueued = false;
    safeRun(addUsage);
    safeRun(rebrandLogos);
    safeRun(renderVersionBadge);
    safeRun(syncSidebarExtraRows);
    safeRun(renderTurnCostFooters);
    safeRun(renderAnnouncementBar);
    safeRun(syncModelButtonLabel);
    safeRun(decorateModelSelectorBubbles);
    safeRun(renderTurnCostFooters);
    safeRun(renderComposerModeBar);
    safeRun(patchFileInputs);
    safeRun(renderVideoTray);
    if (isWorkMode()) {
      safeRun(renderSidebarFolderSessions);
    }
    safeRun(translateNativeUi);
  };
  new MutationObserver(() => {
    if (rafQueued) return;
    rafQueued = true;
    requestAnimationFrame(runPatches);
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('DOMContentLoaded', () => {
    safeRun(addUsage);
    safeRun(rebrandLogos);
    safeRun(settingsHash);
    if (VALID_MODES.has(new URLSearchParams(location.search).get('mode') || '')) {
      history.replaceState(null, '', location.pathname);
    }
    safeRun(renderComposerModeBar);
    safeRun(renderSidebarFolderSessions);
    safeRun(syncRouteConversation);
    safeRun(refreshUsageBadge);
    safeRun(refreshAnnouncements);
    safeRun(translateNativeUi);
    setTimeout(() => safeRun(() => checkAppUpdate(false)), 3000);
    setInterval(() => safeRun(() => checkAppUpdate(true)), 6 * 60 * 60 * 1000);
    setInterval(() => safeRun(refreshAnnouncements), 600000);
    safeRun(pollDesignJobs);
    setInterval(() => safeRun(pollDesignJobs), 3000);
  });
})();
