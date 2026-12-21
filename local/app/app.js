import { snowfall } from './christmas.js';
import { markdown } from './markdown.js';
import { createArtifactPane, artifactInput } from './artifact-pane.js';

const { t, esc, toast, getAppLang, setAppLang, mountFishSprite } = window;
const $ = id => document.getElementById(id);
const input = $('prompt');
const chats = '/api/chats';
const modelSelector = '/api/model-selector';
const rootParent = '00000000-0000-4000-8000-000000000000';
const enc = encodeURIComponent;
const paths = {
  plus: 'M12 5v14M5 12h14',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  split: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM14 4v16M17 8h1M17 11h1',
  tune: 'M4 7h7m5 0h4M4 17h3m5 0h8M16 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM12 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  usage: 'M10 3A9 9 0 1 0 21 14H10ZM14 3v7h7a8.5 8.5 0 0 0-7-7Z',
  scan: 'M3 9V6q0-3 3-3h3m6 0h3q3 0 3 3v3m0 6v3q0 3-3 3h-3m-6 0H6q-3 0-3-3v-3M7 12h10m-5-5v10',
  fish: 'M7 12C11 5 17 6 22 12c-5 6-11 7-15 0Zm0 0L2 8l1 4-1 4Zm4-4 2-4 3 3m1 4h.2',
  canvas: 'M4 4h16v13H4ZM12 17v4m-4 0h8M7 13l3-3 3 2 4-5',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 20c0-7 16-7 16 0',
  more: 'M5 12h.3M12 12h.3M19 12h.3',
  settings: 'M9 5l1-2h4l1 2 3 2 2 .3 1 4-2 2-.6 3 .6 2-3.5 2-2-1h-3l-2 1-3.5-2 .6-2-.6-3-2-2 1-4L6 7ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z',
  book: 'M12 6Q7 3 3 5v14q5-2 9 0 4-2 9 0V5q-4-2-9 1Zm0 0v13',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2q-2 1-2 3m0 2.5v.3',
  bell: 'M5 10a7 7 0 1 1 14 0v3l2 4H3l2-4Zm5 10q2 2 4 0',
  close: 'M6 6l12 12M18 6 6 18',
  chat: 'M4 17a9 8 0 1 1 4 2L3 21Zm4-6h8',
  work: 'M4 7h16q1 0 1 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 1-2ZM8 7V4h8v3M3 12q9 3 18 0m-9 0v3',
  design: 'M4 20c6 0 8-2 7-5s-5-3-5 0q0 3-2 5Zm5-8L18 3q3-1 3 2l-9 10',
  folder: 'M3 7q0-2 2-2h5l2 3h7q2 0 2 2v8q0 2-2 2H5q-2 0-2-2Zm1 4h16',
  clip: 'M8 13l7-7c4-4 9 1 5 5l-8 8C6 25-2 17 4 11l8-8m-4 10c-2 2 1 5 3 3l6-6',
  slash: 'M5 4h14q1 0 1 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 1-2ZM14 8l-4 8',
  mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v3',
  up: 'M5 12l7-7 7 7m-7-7v15',
  down: 'M6 9l6 6 6-6',
  stop: 'M6 6h12v12H6Z',
  copy: 'M9 9h11v12H9ZM15 6V3H4v13h2',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  artifact: 'M12 2 3 7v10l9 5 9-5V7Zm0 20V12L3 7m9 5 9-5',
  star: 'M12 3l3 6 6 1-4.5 4.5 1 6-5.5-3-5.5 3 1-6L3 10l6-1Z',
  edit: 'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1Zm10-10 4 4',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  file: 'M6 3h8l5 5v13H5V3Zm8 0v6h5M9 13h6m-6 4h4',
};
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${name === 'stop' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${name === 'more' ? 3.2 : 1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const tr = pair => pair.split('|')[getAppLang() === 'zh' ? 0 : 1];
const localField = (obj, name) => obj?.[name + t('En', 'Zh')];
function report(error) {
  const message = error?.message || String(error);
  if (!$('modal').open) return toast(message);
  const notice = document.createElement('div');
  notice.setAttribute('role', 'alert');
  notice.className = 'toast';
  notice.textContent = message;
  $('modal').append(notice);
  setTimeout(() => notice.remove(), 3500);
}
const perform = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(report);
const pretty = value => typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const copy = perform(async text => {
  await navigator.clipboard.writeText(text);
  toast(t('Copied', '已复制'));
});
function label(el, value) {
  el.setAttribute('aria-label', value);
  el.title = value;
}
function action(name, caption, extra = '') {
  return `<button class="icon-button" title="${esc(caption)}" aria-label="${esc(caption)}" ${extra}>${icon(name)}</button>`;
}
const pane = createArtifactPane({ root: $('art'), toggle: $('art-toggle'), icon, t, copy });
snowfall();

async function request(url, { method, body, headers, signal, stream } = {}) {
  const json = body !== undefined && !(body instanceof FormData || body instanceof Blob);
  const response = await fetch(url, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'x-local-app': '1', ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
    body: json ? JSON.stringify(body) : body, signal,
  });
  if (response.ok && stream) return response;
  if (response.status === 204) return {};
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = new Error(data?.error?.message || data?.error || data?.message || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}
const local = (path, body, method) => request('/_local/api' + path, { body, method });
const unsupported = e => [404, 405, 501].includes(e.status);
async function compatible(first, second) {
  try { return await first(); } catch (e) {
    if (!unsupported(e)) throw e;
    return second();
  }
}

let catalog, settings, commandList = [], recents = [], projects = [], activePath = '';
let conversation = null, mode = 'chat', designKind = 'web', routeId = 0;
let pending = [], sending = false, loading = false, popupAnchor, news = [];
const live = new Map(), schools = new Map(), approvals = new Map();
const currentId = () => conversation?.uuid;
const workspace = () => conversation?.code_workspace || activePath;
const modelId = () => catalog?.active?.model || settings?.activeModel || settings?.effective?.model || '';
const displayName = chat => chat.name || t('New chat', '新建对话');
const saved = key => { try { return localStorage.getItem(key); } catch { return null; } };
function save(key, value) { try { localStorage.setItem(key, value); } catch {} }
const initialLanguage = saved('__lc_lang');

// Small popovers share positioning and dismissal. Large views use a native
// dialog so focus and keyboard navigation stay within the active view.
function closePopup() {
  document.querySelectorAll('.popup:not([hidden])').forEach(p => { p.hidden = true; });
  popupAnchor?.setAttribute('aria-expanded', 'false');
  popupAnchor = null;
  input.removeAttribute('aria-activedescendant');
}
function positionPopup(p, anchor, above) {
  const r = anchor.getBoundingClientRect();
  const left = p === $('models') ? r.right - p.offsetWidth : r.left;
  p.style.left = Math.max(8, Math.min(left, innerWidth - p.offsetWidth - 8)) + 'px';
  const top = above ? r.top - p.offsetHeight - 7 : r.bottom + 7;
  p.style.top = Math.max(8, Math.min(top, innerHeight - p.offsetHeight - 8)) + 'px';
}
function popup(p, anchor, above = true) {
  const toggle = !p.hidden && p !== $('commands');
  closePopup();
  if (toggle) return;
  popupAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  p.hidden = false;
  positionPopup(p, anchor, above);
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('.popup') && !popupAnchor?.contains(e.target)) closePopup();
});
addEventListener('resize', closePopup);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (popupAnchor) { e.preventDefault(); closePopup(); }
    else if (!$('modal').open && narrow.matches) sidebar(false);
  }
});

const dialog = $('modal');
function modal(type, title, content) {
  closePopup();
  if (dialog.open) dialog.close();
  dialog.className = type;
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<header><strong>${esc(title)}</strong>${action('close', t('Close', '关闭'), 'id="dismiss-modal"')}</header>${content}`;
  $('dismiss-modal').onclick = () => dialog.close();
  dialog.showModal();
}
dialog.addEventListener('click', e => {
  if (e.target === dialog) {
    const { top, bottom, left, right } = dialog.getBoundingClientRect();
    if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) dialog.close();
  }
});
dialog.onclose = () => {
  if (dialog.open) return;
  if (dialog.className === 'overlay') refreshSettings();
  dialog.replaceChildren();
};
function overlay(page) {
  const suffix = page.includes('.html') ? page : page + '.html';
  modal('overlay', 'Fish AI', `<iframe title="Fish AI" src="/_local/${esc(suffix)}"></iframe>`);
}
document.addEventListener('click', e => {
  const page = e.target.closest('[data-page]')?.dataset.page;
  if (page) overlay(page);
  const button = e.target.closest('[data-copy-code]');
  if (button) copy(button.closest('.code-block').querySelector('code').textContent);
});
addEventListener('message', e => {
  const frame = dialog.querySelector('iframe');
  if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow) return;
  if (e.data === 'close-overlay') dialog.close();
  if (e.data?.type === 'lang-changed') changeLanguage(e.data.lang);
  if (e.data?.type === 'models-updated') loadModels();
  if (e.data?.type === 'usage-updated') balance(e.data.payload);
  if (e.data?.type === 'announcements-updated') announcement(e.data.payload);
});
const narrow = matchMedia('(max-width: 800px)');
function sidebar(open) {
  document.body.classList.toggle('collapsed', !open);
  $('sidebar').inert = !open;
  if (!narrow.matches) save('fish.sidebar', open ? 'open' : 'closed');
}
narrow.onchange = () => sidebar(!narrow.matches && saved('fish.sidebar') !== 'closed');
narrow.onchange();
$('collapse').onclick = $('shade').onclick = () => sidebar(false);
$('expand').onclick = () => sidebar(true);
$('account').onclick = () => popup($('menu'), $('account'));
$('lang').onclick = () => {
  const language = t('zh', 'en');
  closePopup();
  changeLanguage(language);
  local('/settings', { language }, 'PUT').catch(report);
};
function launch(path, page) {
  return async () => {
    const result = await local(path, {}).catch(() => null);
    if (result?.mode !== 'desktop') overlay(page);
  };
}
$('quick').onclick = launch('/quick/open', 'quick');
$('desktop').onclick = launch('/desktop/open-window', 'desktop-agent');
function balance(result) {
  const data = result?.data;
  const value = data?.balance_usd ?? data?.balance;
  const symbol = ({ CNY: '¥', RMB: '¥', EUR: '€' })[data?.currency?.toUpperCase()] || '$';
  $('balance').textContent = data?.billing_mode === 'unlimited' ? '∞' : typeof value === 'number' ? symbol + value.toFixed(2) : '';
}
const refreshBalance = () => local('/usage/balance').then(balance).catch(() => {});
function announcement(result) {
  news = result?.announcements || [];
  const top = news[0];
  $('announcement').hidden = !top || saved('fish.dismissed') === String(top.id);
  $('news').querySelector('span').textContent = top?.title || '';
}
$('dismiss').onclick = () => {
  save('fish.dismissed', String(news[0]?.id));
  $('announcement').hidden = true;
  closePopup();
};
$('news').onclick = () => {
  $('bulletin').innerHTML = news.slice(0, 4).map(n =>
    `<article><small>${esc(n.date || '')}</small><strong>${esc(n.title)}</strong><p>${esc(n.body || '')}</p></article>`
  ).join('') + `<button data-page="announcements">${t('All announcements', '全部公告')} →</button>`;
  popup($('bulletin'), $('news'), false);
};

// History and Work folders
let historyRevision = 0, folderRevision = 0;
async function refreshHistory() {
  const revision = ++historyRevision;
  const rows = [];
  let more;
  do {
    const page = await request(chats + '?limit=100&offset=' + rows.length);
    const items = Array.isArray(page) ? page : page.data || page.chats || [];
    rows.push(...items);
    more = page.has_more && items.length;
  } while (more && revision === historyRevision);
  if (revision !== historyRevision) return;
  recents = rows.filter(row => !row.is_archived && !row.code_workspace);
  renderHistory();
}
function setProjects(data) {
  projects = data.projects || [];
  activePath = projects.find(p => p.id === data.activeProjectId)?.path || data.legacy?.workspace || '';
  renderMode();
}
async function refreshFolders() {
  const revision = ++folderRevision;
  const data = await local('/agent/projects');
  if (revision === folderRevision) setProjects(data);
}
function refreshLists() {
  refreshHistory().catch(report);
  refreshFolders().catch(report);
}
function historyRow(row) {
  const star = row.is_starred ? t('Unstar', '取消收藏') : t('Star', '收藏');
  return `<div class="history-row ${currentId() === row.uuid ? 'current' : ''}" data-id="${esc(row.uuid)}">
    <a href="/chat/${enc(row.uuid)}" title="${esc(displayName(row))}">${esc(displayName(row))}</a>
    <div class="row-tools">
      ${action('star', star, 'data-action="star" aria-pressed="' + !!row.is_starred + '"')}
      ${action('edit', t('Rename', '重命名'), 'data-action="rename"')}
      ${action('delete', t('Delete', '删除'), 'data-action="delete"')}
    </div></div>`;
}
function renderHistory() {
  const query = $('search').value.trim().toLowerCase();
  const visible = row => displayName(row).toLowerCase().includes(query);
  const group = (title, items) => items.length ? `<h3>${title}</h3>${items.map(historyRow).join('')}` : '';
  // A new turn may not appear in the store until its first stream finishes.
  const withLive = (rows, path) => {
    const inFlight = [...live.values()].map(r => r.chat).filter(c =>
      (c.code_workspace || '') === path && !rows.some(row => row.uuid === c.uuid));
    return [...inFlight, ...rows].filter(visible);
  };
  const rows = withLive(recents, '');
  let html = '';
  if (mode === 'code') {
    const sorted = [...projects].sort((a, b) => Number(b.path === workspace()) - Number(a.path === workspace()));
    html = `<h3>${t('Workspaces', '工作文件夹')}</h3>`;
    for (const p of sorted) {
      const sessions = withLive(p.sessions || [], p.path);
      const active = p.path === workspace();
      if (query && !sessions.length && !p.name.toLowerCase().includes(query)) continue;
      html += `<details class="project" ${active || query ? 'open' : ''}>
        <summary title="${esc(p.path)}">${icon('folder')}<span>${esc(p.name)}</span><small>${sessions.length}</small></summary>
        <button data-folder="${esc(p.path)}">${icon('plus')}${t('New session here', '在此新建会话')}</button>
        ${sessions.map(historyRow).join('')}</details>`;
    }
    html += `<button class="choose" data-browse>${icon('plus')}${t('Choose folder', '选择文件夹')}</button>`;
  }
  html += group(t('Starred', '收藏'), rows.filter(r => r.is_starred));
  const recent = group(t('Recent', '最近对话'), rows.filter(r => !r.is_starred));
  $('recents').innerHTML = html + (recent || (rows.length ? '' : `<h3>${t('Recent', '最近对话')}</h3><p class="muted">${query ? t('No matches', '没有匹配的对话') : t('No chats yet', '暂无对话')}</p>`));
}
$('search').oninput = renderHistory;
$('recents').onclick = perform(async e => {
  const choice = e.target.closest('[data-folder]');
  if (choice) return chooseFolder(choice.dataset.folder, true);
  if (e.target.closest('[data-browse]')) return folderBrowser();
  const id = e.target.closest('[data-id]')?.dataset.id;
  if (!id) return;
  const row = live.get(id)?.chat || recents.find(r => r.uuid === id) || projects.flatMap(p => p.sessions || []).find(r => r.uuid === id);
  const task = e.target.closest('[data-action]')?.dataset.action;
  if (!task) return;
  const path = chats + '/' + enc(id);
  const update = async body => {
    await request(path, { method: 'PUT', body });
    if (live.has(id)) Object.assign(live.get(id).chat, body);
    if (currentId() === id) { Object.assign(conversation, body); updateTitle(); }
    refreshLists();
  };
  if (task === 'star') return update({ is_starred: !row.is_starred });
  if (task === 'rename') return askName(t('Rename chat', '重命名对话'), displayName(row), name => update({ name }));
  modal('prompt', t('Delete this chat?', '删除这段对话？'),
    `<p>${esc(displayName(row))}</p><footer><button class="danger" id="confirm">${t('Delete', '删除')}</button></footer>`);
  $('confirm').onclick = perform(async () => {
    const run = live.get(id);
    if (run) stop(run);
    await request(path, { method: 'DELETE' });
    dialog.close();
    if (currentId() === id) startNew();
    refreshLists();
  });
});
$('recents').addEventListener('click', e => {
  const link = e.target.closest('a');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  visit(link.pathname);
});
function askName(title, value, submit) {
  modal('prompt', title, `<form><input id="name" required maxlength="120" aria-label="${esc(title)}" value="${esc(value)}">
    <footer><button class="primary">${t('Save', '保存')}</button></footer></form>`);
  $('name').select();
  dialog.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const name = $('name').value.trim();
    if (name) perform(async () => { await submit(name); dialog.close(); })();
  };
}
async function chooseFolder(path, start = false) {
  const result = await local('/agent/folders/select', { path });
  folderRevision++;
  setProjects(result);
  if (dialog.open) dialog.close();
  if (start || (conversation && conversation.code_workspace !== activePath)) startNew('code', true);
  else { mode = 'code'; renderMode(); }
  if (narrow.matches) sidebar(false);
  input.focus();
}

function folderBrowser() {
  modal('folders', t('Choose workspace folder', '选择工作文件夹'), `
    <div class="directory">
      <aside id="places"></aside>
      <section>
        <div id="crumbs"></div>
        <div class="folder-search">
          <input id="filter" type="search" placeholder="${t('Filter folders', '筛选文件夹')}">
          <button id="create-folder">${icon('plus')}${t('New folder', '新建文件夹')}</button>
        </div>
        <form id="mkdir" hidden><input required placeholder="${t('Folder name', '文件夹名称')}"><button class="primary">${t('Create', '创建')}</button></form>
        <div id="entries"></div>
      </section>
    </div>
    <footer><button id="native">${t('System picker', '系统选择器')}</button><span id="here"></span>
      <button class="primary" id="choose" disabled>${t('Select folder', '选择此文件夹')}</button></footer>`);
  const entries = $('entries');
  let listing, seq = 0;
  const folderLink = p => `<button data-dir="${esc(p.path)}" title="${esc(p.path)}">${icon('folder')}<span>${esc(localField(p, 'name') || p.name || p.label)}</span></button>`;
  function filter() {
    const query = $('filter').value.trim().toLowerCase();
    const dirs = (listing?.items || []).filter(d => d.type !== 'file' && d.name.toLowerCase().includes(query));
    entries.innerHTML = dirs.map(d => `<div>${folderLink(d)}<button data-choose="${esc(d.path)}">${t('Select', '选择')}</button></div>`).join('') ||
      `<p class="muted">${t('No folders', '没有子文件夹')}</p>`;
  }
  async function open(path) {
    const current = ++seq;
    const data = await local('/agent/dirs', { path });
    if (seq !== current || !entries.isConnected) return;
    listing = data;
    $('places').innerHTML = `<h3>${t('Quick access', '快速访问')}</h3>` + data.quick.map(folderLink).join('') +
      `<h3>${t('Drives', '磁盘')}</h3>` + folderLink({ path: '__drives__', name: t('All drives', '所有磁盘') }) + data.drives.map(folderLink).join('');
    $('crumbs').innerHTML = action('up', t('Up a level', '上一级'), `data-dir="${esc(data.parent)}"`) +
      data.breadcrumbs.map(d => `<button data-dir="${esc(d.path)}">${esc(d.name)}</button>`).join(' › ');
    $('crumbs').scrollLeft = $('crumbs').scrollWidth;
    $('filter').value = '';
    $('mkdir').hidden = true;
    $('choose').disabled = $('create-folder').disabled = data.isDrivesView;
    $('here').title = $('here').textContent = data.isDrivesView ? '' : data.path;
    $('native').disabled = data.hasNativePicker === false;
    if ($('native').disabled) $('native').title = t('Available in the desktop app', '请在桌面应用中使用');
    filter();
    entries.scrollTop = 0;
  }
  dialog.querySelector('.directory').onclick = perform(async e => {
    const btn = e.target.closest('button');
    if (btn?.dataset.dir) await open(btn.dataset.dir);
    if (btn?.dataset.choose) await chooseFolder(btn.dataset.choose);
  });
  $('filter').oninput = filter;
  $('create-folder').onclick = () => {
    $('mkdir').hidden = !$('mkdir').hidden;
    $('mkdir').querySelector('input').focus();
  };
  $('mkdir').onsubmit = e => {
    e.preventDefault();
    const el = e.target.querySelector('input');
    if (!el.value.trim()) return;
    perform(async () => {
      const created = await local('/agent/dirs/mkdir', { parent: listing.path, name: el.value.trim() });
      el.value = '';
      await open(created.path);
    })();
  };
  $('native').onclick = perform(async () => {
    const body = { path: $('here').textContent };
    const r = await compatible(() => local('/agent/dirs/native', body), () => local('/agent/pick-folder', body));
    if (!r.canceled && r.path) await chooseFolder(r.path);
  });
  $('choose').onclick = perform(() => chooseFolder(listing.path));
  open(workspace()).catch(report);
}
$('browse').onclick = folderBrowser;

// Model settings and per-turn billing both use the server's verified prices.
function discount(bill) {
  if (!bill) return '';
  const m = bill.multiplier;
  if (bill.isFree || bill.tier === 'free' || m === 0) return t('Free', '免费');
  if (m > 0 && m < 1) return t(`${Math.round((1 - m) * 100)}% off`, `${Number((m * 10).toFixed(2))}折`);
  return bill.discountLabel || bill.badge || '';
}
function modelLabel() {
  $('model').querySelector('span').textContent = catalog?.active?.name || modelId() || t('Select model', '选择模型');
}
let modelTab;
const probes = new Set();
function renderModels() {
  const box = $('models');
  const scroll = box.querySelector('.model-list')?.scrollTop || 0;
  const categories = catalog?.categories || [];
  if (!categories.some(c => c.id === modelTab)) modelTab = catalog?.active?.category || categories[0]?.id;
  const models = (catalog?.models || []).filter(m => m.category === modelTab);
  const current = catalog?.active;
  box.innerHTML = `<div class="tabs">${categories.map(c =>
    `<button data-cat="${esc(c.id)}" aria-pressed="${modelTab === c.id}">${esc(localField(c, 'name') || c.id)}</button>`
  ).join('')}</div>
  <div class="model-list">${models.map(m => {
    const status = m.ok === true ? t('Available', '可用') : m.ok === false ? t('Unavailable', '不可用') : t('Untested', '未测试');
    return `<div class="model-line">
      <button data-select="${esc(m.id)}" aria-pressed="${m.id === modelId()}" title="${esc(m.error || m.id)}">
        <span>${esc(m.name || m.id)}</span>
        <small><b class="status" data-ok="${m.ok === true ? 'yes' : m.ok === false ? 'no' : ''}"></b>${status} ${m.ms ? ' · ' + Number(m.ms) + ' ms' : ''}</small>
        <em>${esc(discount(m.billing))}</em>
      </button>
      <button data-probe="${esc(m.id)}" ${probes.has(m.id) ? 'disabled' : ''}>${probes.has(m.id) ? '…' : t('Probe', '测活')}</button>
    </div>`;
  }).join('') || `<p class="muted">${t('No models available', '暂无模型')}</p>`}</div>
  <div class="model-prefs">
    ${current?.efforts?.length > 1 ? `<label>${t('Reasoning', '思考强度')} <select id="effort">${current.efforts.map(e => `<option value="${esc(e)}" ${current.effort === e ? 'selected' : ''}>${esc(t(e, ({ low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' })[e] || e))}</option>`).join('')}</select></label>` : ''}
    ${current?.hasFast ? `<label><input type="checkbox" id="fast" ${current.fast_mode === 'fast' ? 'checked' : ''}>${t('Fast', '快速')}</label>` : ''}
    <button class="end" data-page="settings.html#models">${t('Manage', '管理模型')}</button>
  </div>`;
  box.querySelector('.model-list').scrollTop = scroll;
  if (!box.hidden) positionPopup(box, $('model'), true);
}
function setCatalog(data) {
  catalog = data;
  modelLabel();
  if (!$('models').hidden) renderModels();
}
async function syncModels(change) {
  const { catalog } = await request(modelSelector, change && { method: 'PATCH', body: change });
  setCatalog(catalog);
}
const loadModels = () => syncModels().catch(report);
$('model').onclick = () => {
  modelTab = catalog?.active?.category;
  renderModels();
  popup($('models'), $('model'));
  if (catalog?.discovery?.probing || !catalog) loadModels();
};
$('models').onclick = perform(async e => {
  const data = e.target.closest('button')?.dataset;
  if (data?.cat) {
    modelTab = data.cat;
    renderModels();
    $('models').querySelector('.model-list').scrollTop = 0;
  } else if (data?.select) {
    await syncModels({ model: data.select });
    closePopup();
    input.focus();
  } else if (data?.probe) {
    const id = data.probe;
    probes.add(id);
    renderModels();
    try {
      const result = await compatible(() => local('/settings/models/test', { id }), () => local('/models/test', { id }));
      if (result.catalog) setCatalog(result.catalog);
      else await loadModels();
      if (result.result?.error) toast(result.result.error);
    } finally {
      probes.delete(id);
      if (!$('models').hidden) renderModels();
    }
  }
});
$('models').onchange = perform(async e => {
  const change = e.target.id === 'effort' ? { thinking: { type: 'effort', effort: e.target.value } } : { fast_mode: e.target.checked ? 'fast' : 'off' };
  await syncModels(change);
});

// Attachments are bound to a draft, never to a global "last upload".
function fileChip(file, index) {
  const thumb = file.file_kind === 'image' && file.file_uuid ?
    `<img alt="" src="/api/files/${enc(file.file_uuid)}/preview">` : icon('file');
  return `<div class="file-chip" title="${esc(file.file_name)}">${thumb}<span>${esc(file.file_name)}</span>${file.uploading ? '…' : ''}
    ${index === undefined ? '' : action('close', t('Remove', '移除'), `data-remove="${index}"`)}</div>`;
}
function renderFiles() {
  $('pending').innerHTML = pending.map((item, index) => fileChip(item, index)).join('');
  updateSend();
}
function attach(files) {
  for (const file of files) {
    const item = { file_name: file.name, uploading: true };
    const form = new FormData();
    form.append('file', file);
    const binary = /^(image|video)\/|^application\/pdf$/i.test(file.type) || /\.(pdf|png|jpe?g|webp|gif|avif|bmp|mp4|mov|webm)$/i.test(file.name);
    pending.push(item);
    request(binary ? '/api/files/upload' : '/api/files/convert', { body: form }).then(result => {
      if (binary ? !result.file_uuid : typeof result.extracted_content !== 'string') throw new Error(t('Invalid upload response', '上传响应无效'));
      if (pending.includes(item)) pending[pending.indexOf(item)] = result;
    }).catch(e => {
      if (pending.includes(item)) {
        pending.splice(pending.indexOf(item), 1);
        toast(file.name + ' · ' + e.message);
      }
    }).finally(renderFiles);
  }
  renderFiles();
  input.focus();
}
$('pending').onclick = e => {
  const button = e.target.closest('[data-remove]');
  if (button) { pending.splice(Number(button.dataset.remove), 1); renderFiles(); }
};
$('attach').onclick = () => $('file').click();
$('file').onchange = e => { attach([...e.target.files]); e.target.value = ''; };
document.addEventListener('paste', e => {
  if (dialog.open || !e.clipboardData?.files.length || (e.target !== input && e.target.matches?.('input,textarea'))) return;
  e.preventDefault();
  attach(e.clipboardData.files);
});
document.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  if (!dialog.open) $('drop').hidden = false;
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
document.addEventListener('drop', e => {
  $('drop').hidden = true;
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!dialog.open) attach(e.dataTransfer.files);
});

let recorder;
$('mic').onclick = perform(async () => {
  if (recorder) { if (recorder.state === 'recording') recorder.stop(); return; }
  const mic = $('mic');
  const route = routeId;
  mic.disabled = true;
  let media;
  function release() {
    media?.getTracks().forEach(track => track.stop());
    recorder = null;
    mic.disabled = false;
    mic.classList.remove('recording');
    label(mic, tr(mic.dataset.label));
  }
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (route !== routeId) return release();
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/wav'].find(type => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(media, mimeType ? { mimeType } : {});
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = e => report(e.error || new Error(t('Recording failed', '录音失败')));
    recorder.onstop = perform(async () => {
      const blob = new Blob(chunks, { type: recorder.mimeType });
      release();
      if (!blob.size || route !== routeId) return;
      mic.disabled = true;
      try {
        const r = await local('/voice/transcribe?language=' + getAppLang(), blob);
        if (route !== routeId) return;
        if (r.error) throw new Error(r.error);
        input.value += (input.value && !/\s$/.test(input.value) ? ' ' : '') + (r.text || '');
        changed();
        input.focus();
      } finally { mic.disabled = false; }
    });
    recorder.start();
    mic.disabled = false;
    mic.classList.add('recording');
    label(mic, t('Finish dictation', '结束录音'));
  } catch (e) { release(); throw e; }
});

let suggestions = [], highlight = 0, composing = false;
function slashMenu() {
  const query = input.value.match(/^\/([^\s/]*)$/)?.[1]?.toLowerCase();
  const box = $('commands');
  if (query === undefined || composing) {
    if (!box.hidden) closePopup();
    return;
  }
  suggestions = commandList.filter(c => (!c.modes || c.modes.includes(mode === 'code' ? 'work' : mode)) && c.cmd.toLowerCase().includes(query));
  if (!suggestions.length) { closePopup(); return; }
  highlight = 0;
  box.innerHTML = suggestions.map((c, i) => `<button role="option" id="command-${i}" data-index="${i}">
    <strong>/${esc(c.cmd)}</strong><span>${esc(localField(c, 'label') || '')}</span>
    <small>${esc(localField(c, 'desc') || '')}</small></button>`).join('');
  popup(box, input);
  markCommand();
}
function markCommand() {
  Array.from($('commands').children).forEach((item, i) => item.setAttribute('aria-selected', i === highlight));
  const current = $('command-' + highlight);
  current.scrollIntoView({ block: 'nearest' });
  input.setAttribute('aria-activedescendant', current.id);
}
function insertCommand(i) {
  input.value = '/' + suggestions[i].cmd + ' ';
  closePopup();
  input.focus();
  changed();
}
$('commands').onclick = e => {
  const button = e.target.closest('button');
  if (button) insertCommand(Number(button.dataset.index));
};
$('slash').onclick = () => {
  if (!input.value.trim()) input.value = '/';
  input.focus();
  changed();
};
function changed() {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
  updateSend();
  slashMenu();
}
input.oninput = changed;
input.oncompositionstart = () => { composing = true; closePopup(); };
input.oncompositionend = () => { composing = false; changed(); };
input.onkeydown = e => {
  if (composing || e.isComposing || e.keyCode === 229) return;
  if (!$('commands').hidden && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(e.key) && !e.shiftKey) {
    e.preventDefault();
    if (e.key === 'Tab' || e.key === 'Enter') return insertCommand(highlight);
    highlight = (highlight + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    markCommand();
  } else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (!live.has(currentId())) send();
  }
};

// Background activity is scoped by conversation, independent of the active
// response stream. Changing chats never grants or denies a pending request.
function agentStatus(status) {
  return ({
    running: t('Running', '运行中'), done: t('Completed', '已完成'), aborted: t('Stopped', '已停止'),
    error: t('Error', '出错'), failed: t('Failed', '失败'), queued: t('Queued', '排队中'),
  })[status] || status || '';
}
function renderSchool() {
  const strip = $('__lc_subagent_strip');
  const agents = schools.get(currentId()) || [];
  strip.hidden = !agents.length;
  strip.innerHTML = `<strong>${icon('fish')}${t('Fish School', '鱼群')}</strong>` + agents.map(a =>
    `<button data-agent="${esc(a.id)}" title="${esc(a.task || a.name)}"><b class="status ${a.status === 'running' ? 'busy' : ''}"></b>
      <span>${esc(a.name)}</span><small>${esc(agentStatus(a.status))}</small></button>`
  ).join('');
}
function renderApprovals() {
  const list = [...approvals.values()].filter(a => !a.convId || a.convId === currentId());
  $('__lc_approvals').innerHTML = list.map(a => `<section class="approval" data-id="${esc(a.id)}">
    <strong>${t('Allow this action?', '允许执行此操作吗？')} · ${esc(a.name)}</strong>
    <small>${esc(a.workspace || '')}</small><pre>${esc(pretty(a.input || {}))}</pre>
    <div><button data-allow="0">${t('Deny', '拒绝')}</button><button class="primary" data-allow="1">${t('Allow', '允许')}</button></div>
  </section>`).join('');
}
$('__lc_approvals').onclick = perform(async e => {
  const button = e.target.closest('button');
  if (!button) return;
  const card = button.closest('section'), id = card.dataset.id;
  const allow = button.dataset.allow === '1';
  const approve = () => local('/agent/approve', { id, allow });
  const respond = () => local('/agent/approvals/' + enc(id) + '/respond', { allow });
  card.inert = true;
  try {
    if (approvals.get(id)?.type === 'approval_request') await compatible(respond, approve);
    else await compatible(approve, respond);
    approvals.delete(id);
    renderApprovals();
  } finally { card.inert = false; }
});
function inspectAgent(id) {
  const convId = currentId();
  const path = '/agent/subagents/' + enc(id);
  modal('agent', t('Fish School', '鱼群'), '<section></section>');
  const view = dialog.querySelector('section');
  async function update() {
    if (!view.isConnected || !dialog.open) return;
    const agent = await local(path + '?convId=' + enc(convId));
    if (!view.isConnected || !dialog.open) return;
    const expanded = [...view.querySelectorAll('details')].map(d => d.open);
    const running = agent.status === 'running';
    const reportText = agent.report || agent.liveText || agent.summary || '';
    const tools = (agent.events || []).filter(e => e.type === 'tool');
    const offset = view.scrollTop;
    view.innerHTML = `<div class="agent-title"><strong>${esc(agent.name)}</strong><small>${esc(agentStatus(agent.status))}</small>
      ${running ? `<button class="danger end" id="stop-agent">${t('Stop', '停止')}</button>` : ''}</div>
      <h3>${t('Task', '任务')}</h3><p>${esc(agent.task || '')}</p>
      <h3>${t('Tools', '工具调用')} · ${tools.length}</h3>
      ${tools.map((tool, i) => `<details class="tool" ${expanded[i] ? 'open' : ''}><summary>${esc(tool.name)}</summary>
        <pre>${esc(pretty(tool.input || ''))}\n${esc(pretty(tool.output || ''))}</pre></details>`).join('')}
      <h3>${running ? t('Live output', '实时输出') : t('Report', '报告')}</h3>
      <div class="md">${markdown(reportText, t('Copy', '复制'))}</div>`;
    view.scrollTop = offset;
    if (running) {
      $('stop-agent').onclick = perform(async () => {
        await local(path + '/stop', { convId });
        dialog.close();
      });
      setTimeout(perform(update), 1200);
    }
  }
  perform(update)();
}
$('__lc_subagent_strip').onclick = e => {
  const button = e.target.closest('[data-agent]');
  if (button) inspectAgent(button.dataset.agent);
};
const activity = new EventSource('/_local/api/agent/approvals/stream');
activity.onmessage = e => {
  let event;
  try { event = JSON.parse(e.data); } catch { return; }
  if (event.type === 'connected') approvals.clear();
  else if (event.type === 'approval' || event.type === 'approval_request') approvals.set(event.id, event);
  else if (event.type === 'approval_resolved') approvals.delete(event.id);
  else if (event.type === 'subagents') {
    schools.set(event.convId, event.agents || []);
    if (event.convId === currentId()) renderSchool();
    return;
  } else return;
  renderApprovals();
};

// Thread rendering. Only blocks changed by an SSE event are repainted.
function toolText(result) {
  if (!Array.isArray(result)) return pretty(result);
  return result.map(item => {
    if (item.type === 'image') return t('[Image]', '[图片]');
    if (item.type === 'knowledge') return [item.title, item.url, item.text].filter(Boolean).join('\n');
    return item.text || pretty(item);
  }).join('\n');
}
function paintBlock(container, block, key, streaming) {
  if (block.type === 'text') {
    container.className = 'md';
    container.innerHTML = markdown(block.text, t('Copy', '复制'));
  } else if (block.type === 'tool_use' && block.name === 'artifacts') {
    const args = block.raw ? artifactInput(block.raw) : block.input;
    const item = pane.record(key, args, streaming, block.finished);
    const title = item?.title || t('Creating artifact…', '正在创建作品…');
    container.innerHTML = `<button class="artifact-card" ${item ? '' : 'disabled'}>
      <i>${icon('artifact')}</i><span>${esc(title)}</span>
      <small>${item ? 'v' + item.version : '…'}</small>${icon('split')}</button>`;
    container.firstChild.onclick = () => pane.show(key);
  } else {
    const thinking = block.type === 'thinking';
    const details = container.querySelector('details') || document.createElement('details');
    if (!details.isConnected) {
      details.className = thinking ? 'thinking' : 'tool';
      details.innerHTML = '<summary></summary><pre></pre>';
      container.append(details);
    }
    const title = thinking ? t('Thinking', '思考过程') : String(block.name || block.type).split('__').at(-1);
    details.querySelector('summary').textContent = title;
    const content = thinking ? block.thinking : block.type === 'tool_result' ? toolText(block.content) :
      [block.raw && !block.finished ? block.raw : pretty(block.input), block.result && toolText(block.result.content)].filter(Boolean).join('\n\n');
    details.querySelector('pre').textContent = content || '…';
    details.classList.toggle('failure', !!(block.is_error || block.result?.is_error));
  }
}
function renderCost(el, bill) {
  if (!bill || !el) return;
  const amount = bill.isFree ? '' : t(bill.exact ? '' : '~', bill.exact ? '本次 ' : '本次约 ') +
    '¥' + Number(bill.costRmb).toFixed(bill.costRmb < .001 ? 6 : 3).replace(/0+$/, '').replace(/\.$/, '');
  const savings = bill.savedPct > 0 ? t(`Saved ${bill.savedPct}%`, `比官方省 ${bill.savedPct}%`) : '';
  el.textContent = [bill.modelName || bill.model, discount(bill), amount].filter(Boolean).join(' · ') +
    (savings ? t(' (' + savings + ')', '（' + savings + '）') : '');
  el.title = [
    t('Input', '输入') + ' ' + bill.inputTokens, t('Output', '输出') + ' ' + bill.outputTokens,
    t('Cache read', '缓存读取') + ' ' + bill.cacheReadTokens, t('Cache write', '缓存写入') + ' ' + bill.cacheWriteTokens,
    t('Total', '总计') + ' ' + bill.totalTokens + ' tokens',
  ].join(' · ');
}
async function costs(id) {
  if (id !== currentId()) return;
  const result = await local('/conversations/' + enc(id) + '/costs');
  if (id !== currentId()) return;
  for (const item of result.items || []) {
    const msg = conversation.chat_messages.find(m => m.uuid === item.uuid);
    if (!msg || msg.streaming) continue;
    msg.bill = item.turn_cost;
    renderCost($('cost-' + item.uuid), msg.bill);
  }
}
function userMessage(m) {
  const article = document.createElement('article');
  article.dataset.testid = 'user-message';
  article.className = 'human';
  const files = [...(m.files_v2 || m.files || []), ...(m.attachments || [])];
  article.innerHTML = `<div class="files">${files.map(f => fileChip(f)).join('')}</div>` +
    (m.text ? `<div class="bubble">${esc(m.text)}</div>` : '');
  $('thread').append(article);
}
function messageShell(m) {
  const article = document.createElement('article');
  article.className = 'reply';
  article.id = 'reply-' + m.uuid;
  article.dataset.isStreaming = !!m.streaming;
  article.innerHTML = `<header><span class="swimmer"></span>Fish AI</header><div class="blocks"></div>
    <p class="failure" role="status"></p><footer class="__lc_turn_cost" id="cost-${esc(m.uuid)}"></footer>`;
  $('thread').append(article);
  replyStatus(article, m);
  return article;
}
function replyStatus(article, m) {
  article.dataset.isStreaming = !!m.streaming;
  const logo = article.querySelector('.swimmer');
  if (m.streaming) mountFishSprite(logo, { size: 32 });
  else {
    // Ignore a sprite import that resolves after a very short response.
    delete logo.dataset.spriteState;
    logo.innerHTML = '<img alt="" src="/_local/fish-icon.svg">';
  }
  const status = article.querySelector('[role=status]');
  status.textContent = m.error || '';
  if (m.retryParent && conversation.chat_messages.at(-1) === m) {
    const retry = document.createElement('button');
    retry.id = 'retry';
    retry.textContent = t('Retry', '重试');
    retry.onclick = () => send(m);
    status.append(' ', retry);
  }
  renderCost(article.querySelector('footer'), m.bill);
}
function displayBlocks(m, changedIndices) {
  const article = $('reply-' + m.uuid);
  if (!article) return;
  const parent = article.querySelector('.blocks');
  for (const i of changedIndices) {
    const block = m.content[i];
    if (!block) continue;
    if (block.type === 'tool_result') {
      const call = m.content.findIndex(b => b?.type === 'tool_use' && b.id === block.tool_use_id);
      if (call >= 0) {
        m.content[call].result = block;
        if (m.content[call].name !== 'artifacts') displayBlocks(m, [call]);
        continue;
      }
    }
    const key = m.uuid + '-' + i;
    let el = $('block-' + key);
    if (!el) {
      el = document.createElement('div');
      el.id = 'block-' + key;
      parent.append(el);
    }
    paintBlock(el, block, key, m.streaming);
  }
}
function renderThread() {
  $('thread').replaceChildren();
  for (const m of conversation?.chat_messages || []) {
    if (m.sender === 'human') userMessage(m);
    else {
      messageShell(m);
      if (!m.content?.length && m.text) m.content = [{ type: 'text', text: m.text }];
      displayBlocks(m, (m.content || []).keys());
    }
  }
  $('conversation').classList.toggle('empty', !conversation?.chat_messages?.length);
  updateTitle();
}
const scrollEnd = () => { $('scroll').scrollTop = $('scroll').scrollHeight; };
function updateTitle() {
  $('title').textContent = conversation ? displayName(conversation) : '';
  document.title = (conversation ? displayName(conversation) + ' · ' : '') + 'Fish AI';
}

// The server emits named SSE frames, potentially split inside UTF-8 or JSON.
async function consume(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = done ? '' : frames.pop();
    for (const frame of frames) {
      const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') onEvent(JSON.parse(data));
    }
    if (done) return;
  }
}
function modeHeaders() {
  if (mode === 'code') {
    const path = workspace();
    const project = projects.find(p => p.path === path);
    const auto = project?.autoRun ?? settings?.agent?.autoRun ?? false;
    return { 'x-code-mode': '1', 'x-code-workspace': enc(path), 'x-code-autorun': auto ? '1' : '0' };
  }
  if (mode === 'design') return { 'x-design-mode': '1', 'x-design-kind': designKind };
  return {};
}
function stop(run) {
  run.controller.abort();
  request(chats + '/' + enc(run.chat.uuid) + '/stop', { body: {} }).catch(report);
}
function updateSend() {
  const running = live.has(currentId());
  const sendButton = $('send');
  const kind = running ? 'stop' : 'up';
  if (sendButton.dataset.kind !== kind) {
    sendButton.dataset.kind = kind;
    sendButton.innerHTML = icon(kind);
  }
  label(sendButton, running ? t('Stop', '停止') : t('Send', '发送'));
  sendButton.disabled = !running && (loading || sending || pending.some(f => f.uploading) || (!pending.length && !input.value.trim()));
}
async function complete(run, body, headers) {
  const { chat, reply, controller } = run;
  const id = chat.uuid;
  const dirty = new Set();
  let frame, started = false, ended = false;
  function paint() {
    frame = null;
    if (conversation !== chat) return;
    const scroller = $('scroll');
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
    displayBlocks(reply, dirty);
    dirty.clear();
    if (nearBottom) scrollEnd();
  }
  function event(ev) {
    if (ev.type === 'error') { reply.error = ev.error?.message || ev.message || t('Request failed', '请求失败'); return; }
    if (ev.type === 'message_start') { started = true; return; }
    if (ev.type === 'message_stop') { ended = true; return; }
    const i = ev.index;
    if (!Number.isInteger(i)) return;
    if (ev.type === 'content_block_start') reply.content[i] = ev.content_block;
    const b = reply.content[i];
    if (!b) return;
    if (ev.type === 'content_block_delta') {
      const d = ev.delta;
      if (d.type === 'text_delta') b.text = (b.text || '') + d.text;
      if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
      if (d.type === 'input_json_delta') b.raw = (b.raw || '') + d.partial_json;
    } else if (ev.type === 'content_block_stop') {
      b.finished = true;
      if (b.raw) {
        try { b.input = JSON.parse(b.raw); delete b.raw; } catch { /* keep partial input visible */ }
      }
    }
    dirty.add(i);
    if (!frame && chat === conversation) frame = requestAnimationFrame(paint);
  }
  try {
    const res = await request(chats + '/' + enc(id) + (run.retry ? '/retry' : '/completion'), {
      headers, body, stream: true, signal: controller.signal,
    });
    await consume(res, event);
    if (!ended && !reply.error) throw new Error(t('The stream ended early.', '连接提前中断。'));
  } catch (error) {
    reply.error = controller.signal.aborted ? t('Stopped', '已停止') : error.message;
    if (!run.retry && !started && chat === conversation && !input.value && !pending.length && !controller.signal.aborted) {
      input.value = body.prompt;
      pending = run.files;
      renderFiles();
      changed();
    }
  } finally {
    cancelAnimationFrame(frame);
    paint();
    reply.streaming = false;
    // Only retry a user message the server has already accepted.
    if (reply.error && (started || run.retry)) reply.retryParent = body.turn_message_uuids.human_message_uuid;
    if (started) chat.current_leaf_message_uuid = reply.uuid;
    live.delete(id);
    if (chat === conversation) {
      const article = $('reply-' + reply.uuid);
      if (article) replyStatus(article, reply);
      updateSend();
      for (const ms of [0, 1200, 3200]) setTimeout(() => costs(id).catch(() => {}), ms);
    }
    refreshLists();
    setTimeout(refreshBalance, 1100);
  }
}

const send = perform(async retry => {
  if (sending || loading || composing || live.has(currentId())) return;
  if (retry ? conversation?.chat_messages.at(-1) !== retry : $('send').disabled) return;
  const prompt = retry ? '' : input.value.trim();
  if (commandList.some(c => c.clientOnly && prompt === '/' + c.cmd)) return startNew();
  if (mode === 'code' && !workspace()) return folderBrowser();
  const model = modelId();
  const headers = modeHeaders();
  const route = routeId;
  const files = retry ? [] : pending.slice();
  const human = {
    sender: 'human', uuid: retry?.retryParent || crypto.randomUUID(), text: prompt,
    files_v2: files.filter(f => f.file_uuid), attachments: files.filter(f => !f.file_uuid),
  };
  const reply = { sender: 'assistant', uuid: crypto.randomUUID(), content: [], streaming: true };
  const body = {
    model, prompt, parent_message_uuid: retry?.retryParent || conversation?.current_leaf_message_uuid || rootParent,
    files: human.files_v2.map(f => f.file_uuid), attachments: human.attachments,
    tools: [{ name: 'artifacts' }, { name: 'web_search' }, { name: 'web_fetch' }],
    turn_message_uuids: { human_message_uuid: human.uuid, assistant_message_uuid: reply.uuid },
  };
  if (mode === 'chat') body.tools.push({ name: 'spawn_subagent' });
  if (catalog?.active?.effort) body.effort = catalog.active.effort;
  sending = true;
  updateSend();
  try {
    if (!conversation) {
      const name = prompt.replace(/\s+/g, ' ').slice(0, 60) || files[0]?.file_name || '';
      const created = await request(chats, { headers, body: { name, model } });
      if (route !== routeId) return;
      conversation = { ...created, chat_messages: [] };
      history.pushState(null, '', '/chat/' + enc(created.uuid));
      if (mode === 'code') conversation.code_workspace = workspace();
      if (mode === 'design') conversation.design_kind = designKind;
    }
    const run = { controller: new AbortController(), chat: conversation, reply, files, retry: !!retry };
    if (!conversation.name && !retry) {
      const message_content = prompt || files[0]?.file_name || '';
      request(chats + '/' + enc(currentId()) + '/title', { body: { message_content } }).then(({ title }) => {
        if (!run.chat.name && title) run.chat.name = title;
        if (conversation === run.chat) updateTitle();
      }).catch(report);
    }
    live.set(currentId(), run);
    $('retry')?.remove();
    if (!retry) conversation.chat_messages.push(human);
    conversation.chat_messages.push(reply);
    $('conversation').classList.remove('empty');
    closePopup();
    if (!retry) userMessage(human);
    messageShell(reply);
    updateTitle();
    renderHistory();
    renderSchool();
    renderApprovals();
    if (!retry && input.value.trim() === prompt) input.value = '';
    pending = pending.filter(item => !files.includes(item));
    renderFiles();
    changed();
    input.focus();
    scrollEnd();
    complete(run, body, headers).catch(report);
  } finally {
    sending = false;
    updateSend();
  }
});
$('send').onclick = () => {
  const run = live.get(currentId());
  if (run) stop(run);
  else send();
};

function renderMode() {
  document.querySelectorAll('[data-mode]').forEach(b => {
    const selected = b.dataset.mode === mode;
    b.setAttribute('aria-pressed', selected);
    b.dataset.lcModeActive = selected ? '1' : '0';
  });
  $('workspace').hidden = mode !== 'code';
  $('folder').textContent = $('folder').title = workspace() || t('No folder selected', '未选择工作文件夹');
  $('__lc_composer_designbar').hidden = mode !== 'design';
  document.querySelectorAll('.dkind').forEach(b => b.setAttribute('aria-pressed', b.dataset.dk === designKind));
  input.placeholder = ({
    chat: t('Message Fish AI…', '给 Fish AI 发送消息…'),
    code: t('What should we work on in this folder?', '想在这个文件夹里完成什么工作？'),
    design: t('Describe what you’d like to create…', '描述你想设计的作品…'),
  })[mode];
  renderHistory();
}
function renderView() {
  renderThread();
  renderMode();
  renderSchool();
  renderApprovals();
  renderFiles();
  modelLabel();
}
function changeLanguage(language) {
  setAppLang(language, false);
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = tr(el.dataset.t); });
  document.querySelectorAll('[data-label]').forEach(el => label(el, tr(el.dataset.label)));
  document.querySelectorAll('[data-placeholder]').forEach(el => { el.placeholder = tr(el.dataset.placeholder); label(el, el.placeholder); });
  pane.translate();
  renderView();
}
function visit(path, keepDraft = false) {
  history.pushState(null, '', path);
  loadRoute(keepDraft);
}
function startNew(next = mode, keepDraft = false) {
  if (next === 'code' && conversation?.code_workspace && !keepDraft) activePath = conversation.code_workspace;
  visit(next === 'chat' ? '/new' : '/new?mode=' + next, keepDraft);
}
$('new').onclick = () => startNew();
document.querySelectorAll('[data-mode]').forEach(button => {
  button.onclick = () => {
    const next = button.dataset.mode;
    if (next !== mode) startNew(next, true);
    input.focus();
  };
});
document.querySelectorAll('.dkind').forEach(button => {
  button.onclick = () => {
    designKind = button.dataset.dk;
    renderMode();
    input.focus();
  };
});
async function loadRoute(keepDraft = false) {
  const route = ++routeId;
  const id = location.pathname.match(/^\/chat\/([^/]+)/)?.[1];
  const requested = new URLSearchParams(location.search).get('mode');
  closePopup();
  pane.reset();
  if (narrow.matches) sidebar(false);
  if (recorder?.state === 'recording') recorder.stop();
  if (!keepDraft) { input.value = ''; pending = []; }
  conversation = null;
  loading = !!id;
  mode = ['code', 'design'].includes(requested) ? requested : 'chat';
  if (id) {
    updateSend();
    try {
      const chat = live.get(id)?.chat || await request(chats + '/' + id);
      if (route !== routeId) return;
      conversation = chat;
      mode = chat.code_workspace ? 'code' : chat.design_kind ? 'design' : 'chat';
      if (chat.design_kind) designKind = chat.design_kind;
      costs(id).catch(() => {});
      local('/agent/subagents?convId=' + enc(id)).then(r => {
        schools.set(id, r.agents || []);
        if (currentId() === id) renderSchool();
      }).catch(() => {});
    } catch (e) {
      if (route !== routeId) return;
      report(e);
      history.replaceState(null, '', '/new');
    }
  }
  loading = false;
  renderView();
  changed();
  scrollEnd();
  if (!narrow.matches || keepDraft) input.focus();
}
addEventListener('popstate', () => loadRoute());
function refreshSettings() {
  local('/settings').then(s => {
    const first = !settings;
    settings = s;
    $('version').textContent = s.appVersion ? 'v' + s.appVersion : '';
    $('version').hidden = !s.appVersion;
    if (first && !initialLanguage && s.language === 'en') changeLanguage('en');
    if (!activePath && s.agent) {
      activePath = s.agent.projects?.find(p => p.id === s.agent.activeProjectId)?.path || s.agent.workspace || '';
      renderMode();
    }
    modelLabel();
  }).catch(report);
  local('/commands').then(r => {
    commandList = [...(r.builtin || []), ...(r.skills || [])];
    if (document.activeElement === input) slashMenu();
  }).catch(report);
  loadModels();
  refreshBalance();
}
changeLanguage(getAppLang());
loadRoute();
refreshSettings();
refreshLists();
local('/announcements').then(announcement).catch(() => {});
setInterval(() => { if (!document.hidden) refreshBalance(); }, 60000);
