// A tool argument can end halfway through an escape sequence. Decode only
// complete characters of the flat string fields used by the artifact tool.
export function artifactInput(json) {
  try { return JSON.parse(json); } catch { /* still streaming */ }
  const input = {};
  const field = /\s*[{,]\s*"(id|title|type|language|command|content|old_str|new_str)"\s*:\s*"((?:[^"\\]|\\(?:u[\da-fA-F]{4}|["\\/bfnrt]))*)"?/y;
  let part;
  while ((part = field.exec(json))) {
    try { input[part[1]] = JSON.parse('"' + part[2] + '"'); } catch { break; }
  }
  return input;
}

function artifactMimeType(type) {
  const mime = String(type).split(';', 1)[0].trim().toLowerCase();
  if (mime === 'text/jsx' || mime === 'text/tsx') return 'application/vnd.fish.react';
  if (mime === 'text/mermaid') return 'application/vnd.fish.mermaid';
  return mime;
}

function fileType(item) {
  const mime = item.mimeType;
  if (mime.includes('html')) return 'html';
  if (mime.includes('svg')) return 'svg';
  if (mime === 'application/vnd.fish.react') return item.language === 'tsx' ? 'tsx' : 'jsx';
  if (mime === 'application/vnd.fish.mermaid') return 'mmd';
  if (mime.includes('markdown')) return 'md';
  const lang = item.language?.toLowerCase();
  if (!/^[a-z0-9]{1,16}$/.test(lang || '')) return 'txt';
  return ({ javascript: 'js', python: 'py', typescript: 'ts' })[lang] || lang;
}

export function createArtifactPane({ root, toggle, icon, t, copy }) {
  const versions = new Map();
  const base = window.__FISH_SANDBOX_ORIGIN__ || '/_artifact_sandbox';
  const url = new URL(base.replace(/\/$/, '') + '/', location.origin);
  url.searchParams.set('parentOrigin', location.origin);
  let selected, frame, timer, ready = false, sourceView = false;
  root.innerHTML = `
    <div id="resize" role="separator" aria-orientation="vertical" tabindex="0"></div>
    <div class="art-head">
      ${icon('artifact')}<strong></strong><select></select>
      <button class="icon-button" id="close-art">${icon('close')}</button>
    </div>
    <div class="art-head">
      <button id="preview"></button><button id="source"></button>
      <button class="icon-button end" id="copy-art">${icon('copy')}</button>
      <button class="icon-button" id="download-art">${icon('download')}</button>
    </div>
    <div class="art-body"><pre hidden></pre></div>`;
  const find = s => root.querySelector(s);
  const selector = find('select');
  const code = find('pre');
  const current = () => versions.get(selected);

  function post() {
    const item = current();
    if (!item || !ready || root.hidden || sourceView) return;
    const { content, mimeType, title } = item;
    frame.contentWindow.postMessage({ channel: 'fish-sandbox', action: 'render', content, mimeType, title, dark: false }, url.origin);
  }
  addEventListener('message', e => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== url.origin) return;
    if (e.data?.channel !== 'fish-sandbox' || e.data.event !== 'ready') return;
    ready = true;
    post();
  });

  function draw(immediate = false) {
    const item = current();
    if (!item || root.hidden) return;
    if (!frame) {
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.src = url.href;
      find('.art-body').append(frame);
    }
    frame.title = find('strong').textContent = item.title;
    frame.hidden = sourceView;
    code.hidden = !sourceView;
    if (sourceView) code.textContent = item.content;
    find('#preview').setAttribute('aria-pressed', !sourceView);
    find('#source').setAttribute('aria-pressed', sourceView);
    selector.value = selected;
    if (immediate) {
      clearTimeout(timer);
      timer = null;
      post();
    } else if (!timer) {
      timer = setTimeout(() => { timer = null; post(); }, 180);
    }
  }

  function options() {
    selector.replaceChildren();
    for (const [key, item] of versions) {
      selector.add(new Option(`${item.title} · v${item.version}`, key));
    }
    selector.value = selected || '';
    selector.hidden = versions.size < 2;
    toggle.disabled = !versions.size;
  }
  function translate() {
    const labels = {
      '#copy-art': t('Copy', '复制'), '#download-art': t('Download', '下载'),
      '#close-art': t('Close preview', '关闭预览'), '#resize': t('Resize preview', '调整预览宽度'),
      select: t('Version', '版本'),
    };
    for (const [s, label] of Object.entries(labels)) {
      find(s).title = label;
      find(s).setAttribute('aria-label', label);
    }
    find('#preview').textContent = t('Preview', '预览');
    find('#source').textContent = t('Code', '代码');
    options();
  }
  function show(key) {
    if (!versions.has(key)) return;
    selected = key;
    root.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    draw(true);
  }
  function close() {
    root.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    frame?.remove();
    frame = null;
    ready = false;
    code.textContent = '';
    clearTimeout(timer);
    timer = null;
  }
  function reset() {
    close();
    versions.clear();
    selected = null;
    sourceView = false;
    options();
  }

  // A streaming tool call edits its own draft. A subsequent call starts a
  // distinct version, resolving patches against the last immutable snapshot.
  function record(key, input, live, finished) {
    if (!input || (!input.id && !input.content && !input.title)) return;
    const draft = versions.get(key);
    const id = input.id || draft?.id || key;
    // Rendering an older card again (e.g. after a language change) must
    // never apply a patch against a newer version of the same artifact.
    let previous;
    for (const [earlierKey, version] of versions) {
      if (earlierKey === key) break;
      if (version.id === id) previous = version;
    }
    let content = input.content ?? previous?.content ?? '';
    if (input.command === 'update' && typeof input.old_str === 'string' && typeof input.new_str === 'string') {
      content = String(content).replace(input.old_str, () => input.new_str);
    }
    const item = {
      id, title: String(input.title || previous?.title || id), content: String(content),
      mimeType: artifactMimeType(input.type || previous?.mimeType || (input.language ? 'application/vnd.fish.code' : 'text/plain')),
      language: String(input.language || previous?.language || ''),
      version: (previous?.version || 0) + 1,
    };
    versions.set(key, item);
    if (!draft || draft.title !== item.title || draft.version !== item.version) options();
    if (!draft && live) {
      sourceView = false;
      show(key);
    } else if (selected === key) draw(finished);
    return item;
  }

  selector.onchange = () => show(selector.value);
  toggle.onclick = () => root.hidden ? show(selected || [...versions.keys()].at(-1)) : close();
  find('#close-art').onclick = close;
  find('#preview').onclick = () => { sourceView = false; draw(true); };
  find('#source').onclick = () => { sourceView = true; draw(true); };
  find('#copy-art').onclick = () => copy(current().content);
  find('#download-art').onclick = () => {
    const item = current();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([item.content], { type: 'text/plain;charset=utf-8' }));
    link.download = item.title.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 100) + '.' + fileType(item);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const grip = find('#resize');
  const resize = width => {
    const available = root.offsetWidth + document.querySelector('#stage').offsetWidth;
    root.style.setProperty('--preview-width', Math.max(300, Math.min(width, available - 360)) + 'px');
  };
  grip.onpointerdown = e => {
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = ev => resize(innerWidth - ev.clientX);
  };
  grip.onlostpointercapture = () => { grip.onpointermove = null; };
  grip.onkeydown = e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') resize(root.offsetWidth + (e.key === 'ArrowLeft' ? 24 : -24));
  };
  translate();
  return { record, reset, show, translate };
}
