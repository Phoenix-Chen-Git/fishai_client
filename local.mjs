// App-level local features:
//  - Settings (API key profiles, author email for Get help, Code agent defaults)
//  - Shared workspace-scoped Code Agent tools + real-time Approval SSE (wired into native Chat Code Mode)
//  - Background Conversational Design Studio (async background jobs, live thinking tokens, multi-turn discussion, version history)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  getLocalSettings, saveLocalSettings, getConfig, isDirectProfile, upstreamClientHeaders, getPlanInfo, updateVerifiedPlanFromBalance, refreshVerifiedPlan, upstreamStream, readBody,
  runWebSearch, runWebFetch, getModelSelectorConfig, getModelSelectorState,
  registerCodeAgentBridge, extractTextFromBuffer, getModelDiscovery, refreshModelCatalog, testSingleModel,
  getModelCatalogPayload, selectModelState,
  getCustomize, saveCustomize, listAvailableCommands,
  listFolderSessions, listAllFolderSessions, getConversationInfo, updateFolderSession, deleteFolderSession,
  getUploadInfo, handleLocalFileUpload, saveBufferAsUpload, buildUploadedBlocks, resolveWireModel, saveUploadFrames,
  getConversationCosts, runQuickAskTurn,
} from './backend.mjs';
import {
  runWorkAgentTurn,
  setSubagentBroadcaster,
  getAllSubagentSnapshots,
  getSubagentsForConv,
  getSubagentDetail,
  stopSubagent,
  clearSubagentsForConv,
} from './work-agent.mjs';
import { desktopAgent } from './desktop-agent/index.mjs';
import { NativeBridge } from './desktop-agent/native-bridge.mjs';
import { handleVisualCanvas } from './visual-canvas/agent.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PKG_INFO = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); } catch { return {}; }
})();
export const APP_VERSION = String(PKG_INFO.version || '0.0.0');
const UPDATE_MANIFEST_URL = process.env.FISHAI_UPDATE_URL || 'https://fish-1308876012.cos.ap-beijing.myqcloud.com/latest/version.json';
const GITHUB_RELEASE_API = 'https://api.github.com/repos/Phoenix-Chen-Git/fishai_client/releases/latest';
const GITHUB_MIRROR_PREFIX = 'https://edgeone.gh-proxy.org/';

let desktopHooks = {
  pickFolder: null,
  quitAndInstall: null,
  captureRegion: null,
  openQuickWindow: null,
  hideQuickWindow: null,
  openDesktopAgentWindow: null,
  hideDesktopAgentWindow: null,
  setDesktopAgentCollapsed: null,
  moveDesktopAgentWindow: null,
  showSpeechBubble: null,
  resizeSpeechBubble: null,
  hideSpeechBubble: null,
  pushSpeechBubbleEvent: null,
  openConversationInMain: null,
  getQuickShortcuts: null,
  getSnipSource: null,
  resolveSnip: null,
  captureScreen: null,
  ensureOverlays: null,
  destroyOverlays: null,
  pushOverlayEvent: null,
  getDisplays: null,
  getTargetDisplayId: null,
  setPreventSleep: null,
  isSleepBlocked: null,
  minimizeMainWindow: null,
};
export function registerDesktopHooks(hooks = {}) {
  desktopHooks = {
    pickFolder: typeof hooks.pickFolder === 'function' ? hooks.pickFolder : null,
    quitAndInstall: typeof hooks.quitAndInstall === 'function' ? hooks.quitAndInstall : null,
    captureRegion: typeof hooks.captureRegion === 'function' ? hooks.captureRegion : null,
    openQuickWindow: typeof hooks.openQuickWindow === 'function' ? hooks.openQuickWindow : null,
    hideQuickWindow: typeof hooks.hideQuickWindow === 'function' ? hooks.hideQuickWindow : null,
    openDesktopAgentWindow: typeof hooks.openDesktopAgentWindow === 'function' ? hooks.openDesktopAgentWindow : null,
    hideDesktopAgentWindow: typeof hooks.hideDesktopAgentWindow === 'function' ? hooks.hideDesktopAgentWindow : null,
    setDesktopAgentCollapsed: typeof hooks.setDesktopAgentCollapsed === 'function' ? hooks.setDesktopAgentCollapsed : null,
    moveDesktopAgentWindow: typeof hooks.moveDesktopAgentWindow === 'function' ? hooks.moveDesktopAgentWindow : null,
    showSpeechBubble: typeof hooks.showSpeechBubble === 'function' ? hooks.showSpeechBubble : null,
    resizeSpeechBubble: typeof hooks.resizeSpeechBubble === 'function' ? hooks.resizeSpeechBubble : null,
    hideSpeechBubble: typeof hooks.hideSpeechBubble === 'function' ? hooks.hideSpeechBubble : null,
    pushSpeechBubbleEvent: typeof hooks.pushSpeechBubbleEvent === 'function' ? hooks.pushSpeechBubbleEvent : null,
    openConversationInMain: typeof hooks.openConversationInMain === 'function' ? hooks.openConversationInMain : null,
    getQuickShortcuts: typeof hooks.getQuickShortcuts === 'function' ? hooks.getQuickShortcuts : null,
    getSnipSource: typeof hooks.getSnipSource === 'function' ? hooks.getSnipSource : null,
    resolveSnip: typeof hooks.resolveSnip === 'function' ? hooks.resolveSnip : null,
    captureScreen: typeof hooks.captureScreen === 'function' ? hooks.captureScreen : null,
    ensureOverlays: typeof hooks.ensureOverlays === 'function' ? hooks.ensureOverlays : null,
    destroyOverlays: typeof hooks.destroyOverlays === 'function' ? hooks.destroyOverlays : null,
    pushOverlayEvent: typeof hooks.pushOverlayEvent === 'function' ? hooks.pushOverlayEvent : null,
    getDisplays: typeof hooks.getDisplays === 'function' ? hooks.getDisplays : null,
    getTargetDisplayId: typeof hooks.getTargetDisplayId === 'function' ? hooks.getTargetDisplayId : null,
    setPreventSleep: typeof hooks.setPreventSleep === 'function' ? hooks.setPreventSleep : null,
    isSleepBlocked: typeof hooks.isSleepBlocked === 'function' ? hooks.isSleepBlocked : null,
    minimizeMainWindow: typeof hooks.minimizeMainWindow === 'function' ? hooks.minimizeMainWindow : null,
  };
  desktopAgent.configure(desktopHooks);
}

const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(ROOT, 'data');
const DESIGNS_PATH = path.join(DATA_DIR, 'designs.json');
const ANN_CACHE_PATH = path.join(DATA_DIR, 'announcements-cache.json');
export const LOCAL_DIR = path.join(ROOT, 'local');

const DEFAULT_ANNOUNCEMENTS = [
  {
    id: '2026-12-finals-perks',
    tag: '期末福利',
    title: '期末季限时福利：GPT 官方价 1/5，SWE-2.1 免费开放！',
    body: '期末季福利已上线：GPT 全系按官方价 1/5 计费，SWE-2.1 限时免费使用，欢迎在 Chat 与 Work 模式体验。',
    date: '2026-12-09',
    pinned: true,
  },
  {
    id: '2026-12-work-subagents',
    tag: '新功能',
    title: 'Work 模式搭载 Fish AI 自研工作引擎，支持后台鱼群子智能体',
    body: '直接在对话栏选择本地目录即可开启 Work 模式，左侧可展开查看各目录历史会话（支持收藏、重命名、删除）；召唤后台鱼群子智能体时主 Agent 仍可与你实时讨论，点击输入框上方标签可展开完整执行细节。',
    date: '2026-12-09',
    pinned: false,
  },
  {
    id: '2026-12-usage-models',
    tag: '新功能',
    title: '新增 Usage 余额/用量统计与模型实测能力',
    body: '左侧点击 Usage 可查看实时余额与 1D/7D/30D 每日消耗和模型分布；Settings → Models 点击 Refresh & test all 可向每个模型发送 hi 实测可用性。',
    date: '2026-12-09',
    pinned: false,
  },
];

function normalizeAnnouncements(raw) {
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.announcements) ? raw.announcements : Array.isArray(raw?.data) ? raw.data : null;
  if (!arr) return null;
  return arr
    .filter((x) => x && typeof x === 'object' && String(x.title || x.subject || x.content || x.body || x.message || '').trim())
    .map((x, idx) => {
      const title = String(x.title || x.subject || x.heading || x.content || x.body || x.message || '').trim().slice(0, 160);
      const body = String(x.body || x.content || x.message || x.text || '').trim().slice(0, 2000);
      const rawDate = String(x.date || x.published_at || x.updated_at || x.created_at || '').trim();
      const date = /^\d{4}-\d{2}-\d{2}T/.test(rawDate) ? rawDate.slice(0, 10) : rawDate.slice(0, 32);
      return {
        id: String(x.id ?? `ann-${idx}-${title.slice(0, 24)}`).slice(0, 80),
        tag: String(x.tag || x.badge || x.category || x.level || '公告').trim().slice(0, 20),
        title,
        body: body === title ? '' : body,
        date,
        pinned: Boolean(x.pinned || x.is_pinned),
      };
    })
    .sort((a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1));
}

let annMemCache = { ts: 0, source: 'builtin', announcements: DEFAULT_ANNOUNCEMENTS };
try {
  const saved = JSON.parse(fs.readFileSync(ANN_CACHE_PATH, 'utf8'));
  const norm = normalizeAnnouncements(saved?.announcements);
  if (norm && norm.length) annMemCache = { ts: 0, source: 'cache', announcements: norm };
} catch {}

async function fetchAnnouncements({ force = false } = {}) {
  if (!force && Date.now() - annMemCache.ts < 60_000 && annMemCache.ts > 0) {
    return annMemCache;
  }
  const cfg = getConfig();
  const customUrl = String(process.env.ANNOUNCEMENTS_URL || '').trim();
  const url = customUrl || (cfg.baseUrl ? cfg.baseUrl.replace(/\/$/, '') + '/v1/announcements' : '');
  if (url) {
    try {
      const headers = { accept: 'application/json' };
      if (new URL(url).origin === new URL(cfg.baseUrl).origin) Object.assign(headers, upstreamClientHeaders(cfg));
      const r = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const j = await r.json().catch(() => null);
        const norm = normalizeAnnouncements(j);
        if (norm) {
          annMemCache = { ts: Date.now(), source: 'remote', announcements: norm, url };
          try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.writeFileSync(ANN_CACHE_PATH, JSON.stringify({ updatedAt: nowIso(), announcements: norm }, null, 2));
          } catch {}
          return annMemCache;
        }
      }
    } catch {}
  }
  annMemCache = { ...annMemCache, ts: Date.now() };
  return annMemCache;
}

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const err = (res, code, message) => json(res, code, { error: message });
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Settings: API key profiles
// ---------------------------------------------------------------------------
const publicProfile = (p) => ({
  id: p.id, name: p.name, type: isDirectProfile(p) ? 'anthropic' : 'relay', baseUrl: p.baseUrl || '', model: p.model || '',
  hasToken: Boolean(p.token), tokenHint: p.token ? '…' + p.token.slice(-4) : '',
});

function settingsOut() {
  const ls = getLocalSettings();
  const cfg = getConfig();
  const planInfo = getPlanInfo();
  const catalog = getModelSelectorConfig()[0]?.models || [];
  const state = getModelSelectorState().find((s) => s.id === 'chat');
  return {
    appVersion: APP_VERSION,
    platform: process.platform,
    arch: process.arch,
    isDesktop: Boolean(process.versions.electron),
    hasNativePicker: Boolean(desktopHooks.pickFolder),
    hasQuickAsk: Boolean(desktopHooks.openQuickWindow),
    hasScreenshot: Boolean(desktopHooks.captureRegion),
    shortcuts: desktopHooks.getQuickShortcuts ? desktopHooks.getQuickShortcuts() : {
      quickAsk: process.platform === 'darwin' ? 'Option+Space' : 'Alt+Space',
      screenshotAsk: process.platform === 'darwin' ? 'Option+Shift+S' : 'Alt+Shift+S',
    },
    profiles: ls.profiles.map(publicProfile),
    activeId: ls.activeId,
    authorEmail: ls.authorEmail || '',
    plan: planInfo.plan,
    maxSubagents: planInfo.maxSubagents,
    planInfo,
    language: ls.language === 'en' ? 'en' : 'zh',
    theme: ls.theme === 'default' ? 'default' : 'christmas',
    agent: ls.agent,
    effective: { baseUrl: cfg.baseUrl, hasToken: Boolean(cfg.token), model: cfg.model, source: ls.activeId ? 'profile' : '.env' },
    models: catalog.map((m) => ({ id: m.id, name: m.name })),
    activeModel: state?.model || cfg.model,
    modelDiscovery: getModelDiscovery(),
  };
}

async function testProfile(id) {
  const ls = getLocalSettings();
  const prev = ls.activeId;
  let pending;
  ls.activeId = id;
  try {
    pending = upstreamStream({ messages: [{ role: 'user', content: 'Reply with: ok' }], system: 'Reply briefly.', maxTokens: 16, signal: AbortSignal.timeout(25000) });
  } finally { ls.activeId = prev; }
  try {
    const r = await pending;
    if (r.ok) { r.body?.cancel().catch(() => {}); return { ok: true }; }
    let msg = (await r.text().catch(() => '')).slice(0, 300);
    try { msg = JSON.parse(msg).error?.message || msg; } catch {}
    return { ok: false, status: r.status, message: msg };
  } catch (e) { return { ok: false, message: String(e.message || e) }; }
}

async function handleSettings(req, res, p, m, url) {
  const ls = getLocalSettings();
  if (p === '/settings' && m === 'GET') return json(res, 200, settingsOut());
  if (p === '/settings' && m === 'PUT') {
    const b = (await readBody(req)) || {};
    if (typeof b.authorEmail === 'string') {
      const e = b.authorEmail.trim();
      if (e && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e)) return err(res, 400, 'Invalid email address');
      ls.authorEmail = e;
    }
    if (b.language === 'zh' || b.language === 'en') {
      ls.language = b.language;
    }
    if (b.theme === 'christmas' || b.theme === 'default') {
      ls.theme = b.theme;
    }
    if (b.agent && typeof b.agent === 'object') {
      if (typeof b.agent.workspace === 'string') ls.agent.workspace = b.agent.workspace.trim();
      if (typeof b.agent.autoRun === 'boolean') ls.agent.autoRun = b.agent.autoRun;
      if (b.agent.goalMaxTurns !== undefined) {
        const gt = Number(b.agent.goalMaxTurns);
        if (Number.isFinite(gt)) ls.agent.goalMaxTurns = Math.max(5, Math.min(200, Math.round(gt)));
      }
    }
    saveLocalSettings();
    return json(res, 200, settingsOut());
  }
  if (p === '/settings/profiles' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const name = String(b.name || '').trim();
    if (!name) return err(res, 400, 'Name is required');
    let prof = b.id ? ls.profiles.find((x) => x.id === b.id) : null;
    const direct = isDirectProfile(b);
    const token = typeof b.token === 'string' ? b.token.trim() : '';
    const baseUrl = String(b.baseUrl || '').trim().replace(/\/+$/, '');
    if (baseUrl && (!/^https?:\/\//i.test(baseUrl) || !URL.canParse(baseUrl))) return err(res, 400, 'Enter a valid HTTP or HTTPS base URL.');
    const effectiveOrigin = (isDir, urlStr) => {
      const raw = String(urlStr || '').trim() || (isDir ? 'https://api.anthropic.com' : 'https://fishapi.kdns.fr');
      try { return new URL(raw).origin.toLowerCase(); } catch { return raw.toLowerCase(); }
    };
    if (prof?.token && !token && (
      direct !== isDirectProfile(prof) ||
      effectiveOrigin(direct, baseUrl) !== effectiveOrigin(isDirectProfile(prof), prof.baseUrl)
    )) {
      return err(res, 400, 'Enter a new API key when changing the API type or endpoint.');
    }
    if (!prof) { prof = { id: uid(), token: '' }; ls.profiles.push(prof); }
    prof.name = name;
    prof.type = direct ? 'anthropic' : 'relay';
    delete prof.apiType;
    prof.baseUrl = baseUrl;
    prof.model = String(b.model || '').trim();
    if (token) prof.token = token;
    if (!ls.activeId) ls.activeId = prof.id;
    saveLocalSettings();
    await Promise.allSettled([
      refreshVerifiedPlan(getConfig(), { force: true }),
      refreshModelCatalog({ testAll: false, force: true }),
    ]);
    return json(res, 200, settingsOut());
  }
  const del = p.match(/^\/settings\/profiles\/([^/]+)$/);
  if (del && m === 'DELETE') {
    ls.profiles = ls.profiles.filter((x) => x.id !== del[1]);
    if (ls.activeId === del[1]) ls.activeId = ls.profiles[0]?.id || null;
    saveLocalSettings();
    await Promise.allSettled([
      refreshVerifiedPlan(getConfig(), { force: true }),
      refreshModelCatalog({ testAll: false, force: true }),
    ]);
    return json(res, 200, settingsOut());
  }
  if (p === '/settings/active' && m === 'POST') {
    const b = (await readBody(req)) || {};
    if (b.id && !ls.profiles.some((x) => x.id === b.id)) return err(res, 404, 'Profile not found');
    ls.activeId = b.id || null;
    saveLocalSettings();
    await Promise.allSettled([
      refreshVerifiedPlan(getConfig(), { force: true }),
      refreshModelCatalog({ testAll: false, force: true }),
    ]);
    return json(res, 200, settingsOut());
  }
  if (p === '/settings/test' && m === 'POST') {
    const b = (await readBody(req)) || {};
    return json(res, 200, await testProfile(b.id || ls.activeId));
  }
  if (p === '/models' && m === 'GET') {
    return json(res, 200, getModelCatalogPayload());
  }
  if (p === '/models/select' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const patch = {};
    if (typeof b.model === 'string' && b.model.trim()) patch.model = b.model.trim();
    if (typeof b.effort === 'string' && b.effort.trim()) patch.thinking = { type: 'effort', effort: b.effort.trim() };
    else if (b.thinking && typeof b.thinking === 'object') patch.thinking = b.thinking;
    if (typeof b.fast_mode === 'string') patch.fast_mode = b.fast_mode;
    selectModelState(patch);
    return json(res, 200, getModelCatalogPayload());
  }
  if (p === '/settings/models/sync' && m === 'POST') {
    await refreshModelCatalog({ testAll: false, force: true }).catch(() => {});
    return json(res, 200, { settings: settingsOut(), catalog: getModelCatalogPayload() });
  }
  if (p === '/settings/models/refresh' && m === 'POST') {
    await refreshModelCatalog({ testAll: true, force: true }).catch(() => {});
    return json(res, 200, { ...settingsOut(), catalog: getModelCatalogPayload() });
  }
  if (p === '/settings/models/test' && m === 'POST') {
    const b = (await readBody(req)) || {};
    if (!b.id) return err(res, 400, 'Model id is required');
    try {
      const result = await testSingleModel(String(b.id));
      return json(res, 200, { result, settings: settingsOut(), catalog: getModelCatalogPayload() });
    } catch (e) {
      return err(res, 400, String(e?.message || e));
    }
  }
  if (p === '/usage/balance' && m === 'GET') {
    const cfg = getConfig();
    if (!cfg.token) {
      return json(res, 200, { ok: false, status: 401, baseUrl: cfg.baseUrl, error: 'No API key configured. Add one in Settings → API keys.' });
    }
    const endpoint = cfg.baseUrl.replace(/\/$/, '') + '/v1/balance';
    try {
      const r = await fetch(endpoint, {
        method: 'GET',
        headers: { ...upstreamClientHeaders(cfg), accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const raw = (await r.text().catch(() => '')).trim();
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch {}
      if (!r.ok) {
        const msg = parsed?.error?.message || parsed?.message || raw.slice(0, 200) || `HTTP ${r.status}`;
        return json(res, 200, { ok: false, status: r.status, baseUrl: cfg.baseUrl, error: String(msg), fetchedAt: nowIso() });
      }
      const data = parsed && typeof parsed === 'object' ? parsed : {};
      const planInfo = updateVerifiedPlanFromBalance(cfg, data);
      return json(res, 200, {
        ok: true,
        status: r.status,
        baseUrl: cfg.baseUrl,
        fetchedAt: nowIso(),
        data,
        plan: planInfo,
      });
    } catch (e) {
      const msg = e?.name === 'TimeoutError' ? 'Request timed out (10s)' : String(e?.message || e);
      return json(res, 200, { ok: false, status: 0, baseUrl: cfg.baseUrl, error: msg, fetchedAt: nowIso() });
    }
  }
  if (p === '/announcements' && m === 'GET') {
    const force = url?.searchParams?.get('refresh') === '1';
    const r = await fetchAnnouncements({ force });
    return json(res, 200, { source: r.source, announcements: r.announcements });
  }
  if (p === '/usage/summary' && m === 'GET') {
    const cfg = getConfig();
    const rawDays = Number(url?.searchParams?.get('days') || 7);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, Math.round(rawDays))) : 7;
    if (!cfg.token) {
      return json(res, 200, { ok: false, status: 401, baseUrl: cfg.baseUrl, days, error: 'No API key configured.' });
    }
    const endpoint = `${cfg.baseUrl.replace(/\/$/, '')}/v1/usage?days=${days}`;
    try {
      const r = await fetch(endpoint, {
        method: 'GET',
        headers: { ...upstreamClientHeaders(cfg), accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });
      const raw = (await r.text().catch(() => '')).trim();
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch {}
      if (!r.ok) {
        const msg = parsed?.error?.message || parsed?.message || raw.slice(0, 200) || `HTTP ${r.status}`;
        return json(res, 200, { ok: false, status: r.status, baseUrl: cfg.baseUrl, days, error: String(msg), fetchedAt: nowIso() });
      }
      return json(res, 200, {
        ok: true,
        status: r.status,
        baseUrl: cfg.baseUrl,
        days,
        fetchedAt: nowIso(),
        data: parsed && typeof parsed === 'object' ? parsed : {},
      });
    } catch (e) {
      const msg = e?.name === 'TimeoutError' ? 'Request timed out (12s)' : String(e?.message || e);
      return json(res, 200, { ok: false, status: 0, baseUrl: cfg.baseUrl, days, error: msg, fetchedAt: nowIso() });
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Parse a Messages API event stream for thinking, text, tool calls and usage.
// ---------------------------------------------------------------------------
async function readUpstreamRich(r, { onThinking, onText, onToolStart, onToolJsonDelta, onUsage, signal }) {
  const blocks = new Map();
  let stop = 'end_turn';
  const usage = { input_tokens: 0, output_tokens: 0 };
  let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    if (signal?.aborted) break;
    buf += dec.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = raw.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let ev; try { ev = JSON.parse(data); } catch { continue; }
      const idx = ev.index ?? 0;
      if (ev.type === 'message_start' && ev.message?.usage) {
        if (ev.message.usage.input_tokens) usage.input_tokens = ev.message.usage.input_tokens;
        if (ev.message.usage.output_tokens) usage.output_tokens = ev.message.usage.output_tokens;
        onUsage?.({ ...usage });
      } else if (ev.type === 'content_block_start') {
        const cb = ev.content_block || {};
        if (cb.type === 'thinking') blocks.set(idx, { type: 'thinking', thinking: '' });
        else if (cb.type === 'text') blocks.set(idx, { type: 'text', text: '' });
        else if (cb.type === 'tool_use') {
          const b = { type: 'tool_use', id: cb.id || `toolu_${uid().slice(0, 12)}`, name: cb.name, input: {}, raw: '' };
          blocks.set(idx, b);
          onToolStart?.(b);
        }
      } else if (ev.type === 'content_block_delta') {
        const b = blocks.get(idx);
        if (ev.delta?.type === 'thinking_delta' && typeof ev.delta.thinking === 'string') {
          const bb = b || blocks.set(idx, { type: 'thinking', thinking: '' }).get(idx);
          bb.thinking += ev.delta.thinking;
          onThinking?.(ev.delta.thinking);
        } else if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          const bb = b || blocks.set(idx, { type: 'text', text: '' }).get(idx);
          bb.text += ev.delta.text;
          onText?.(ev.delta.text);
        } else if (ev.delta?.type === 'input_json_delta' && b?.type === 'tool_use' && typeof ev.delta.partial_json === 'string') {
          b.raw += ev.delta.partial_json;
          onToolJsonDelta?.(b, ev.delta.partial_json);
        }
      } else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        if (ev.usage) {
          if (ev.usage.input_tokens) usage.input_tokens = ev.usage.input_tokens;
          if (ev.usage.output_tokens) usage.output_tokens = ev.usage.output_tokens;
          onUsage?.({ ...usage });
        }
      } else if (ev.type === 'error') {
        throw new Error(ev.error?.message || 'upstream error');
      }
    }
  }
  const content = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => {
    if (b.type === 'tool_use') {
      b.input = parseToolJsonSafe(b.raw);
      const { raw, ...rest } = b;
      return rest;
    }
    return b;
  }).filter((b) => (b.type !== 'text' || b.text) && (b.type !== 'thinking' || b.thinking));
  return { content, stop, usage };
}

async function upstreamError(r) {
  let msg = (await r.text().catch(() => '')).slice(0, 400);
  try { msg = JSON.parse(msg).error?.message || msg; } catch {}
  return `Upstream ${r.status}: ${msg}`;
}

// ---------------------------------------------------------------------------
// Background Conversational Design Studio
// ---------------------------------------------------------------------------
const DESIGN_KINDS = {
  web: 'a responsive web page or landing page',
  app: 'an interactive web app UI with working client-side state & interactions',
  slides: 'a full-viewport slide deck navigated with arrow keys and on-screen controls',
  poster: 'a crisp single-screen poster or visual graphic layout',
};

const RENDER_DESIGN_TOOL = {
  name: 'render_design',
  description:
    'Create or update the live HTML design shown in the user\'s preview canvas. ' +
    'Call this tool whenever the user asks to create a new design or make visual/functional changes to the current design. ' +
    'Do NOT call this tool if the user is only asking a question, brainstorming, or discussing design feedback without requesting a change yet.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short descriptive title for the design.' },
      summary: { type: 'string', description: 'One-sentence summary of what was created or changed in this version.' },
      html: { type: 'string', description: 'Complete, self-contained HTML document starting with <!doctype html> with all CSS and JS inline.' },
    },
    required: ['title', 'html'],
  },
};

const designSystemPrompt = (kind, currentHtml) =>
  `You are Fish AI Design, an expert product designer and front-end engineer collaborating interactively with the user on ${DESIGN_KINDS[kind] || DESIGN_KINDS.web}.\n` +
  'Workflow:\n' +
  '- You can both **create/modify** the design via the `render_design` tool AND **discuss** design choices, critique, color systems, typography, layout tradeoffs, or ideas conversationally in plain text.\n' +
  '- The user may attach **reference images** (UI screenshots, moodboards, logos, diagrams, paper figures) and **reference documents** (PDF papers, DOCX/PPTX/XLSX, Markdown/text specs, data tables). Carefully study attached visuals and documents — extract accurate facts, numbers, citations, structure, color palettes, and layout cues when designing. If the user wants an attached image embedded directly in the page/poster/slides, use the provided preview `<img src="...">` URL.\n' +
  '- When the user asks to create or update a design, call `render_design` with one complete, self-contained HTML document (`<!doctype html>...</html>`). Inline all CSS and JS; use clean system font stacks and inline SVG icons/illustrations (no broken external dependencies). Strong visual hierarchy, generous spacing, cohesive palette, accessible contrast, responsive down to 360px, realistic copy (never lorem ipsum).\n' +
  '- After `render_design` succeeds, briefly summarize what you built/changed and invite feedback or next iterations (do NOT paste the HTML into chat).\n' +
  '- When the user asks a question or wants to brainstorm without editing yet, reply directly in concise prose without calling `render_design`.\n' +
  (currentHtml
    ? `\nCurrent active design HTML (preserve everything the user did not ask to change when updating):\n<current_design>\n${currentHtml.slice(0, 180000)}\n</current_design>`
    : '');

// Persist designs in data/designs.json
const readDesigns = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(DESIGNS_PATH, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.map((d) => ({
      ...d,
      versions: Array.isArray(d.versions) ? d.versions : (d.html ? [{ version: 1, title: d.title || 'Design', html: d.html, summary: 'Initial design', created_at: d.created_at || nowIso() }] : []),
      activeVersion: d.activeVersion || (Array.isArray(d.versions) && d.versions.length ? d.versions[d.versions.length - 1].version : (d.html ? 1 : 0)),
      messages: Array.isArray(d.messages) ? d.messages : [],
    }));
  } catch { return []; }
};
const writeDesigns = (all) => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DESIGNS_PATH, JSON.stringify(all));
};
const saveOneDesign = (design) => {
  const all = readDesigns();
  const idx = all.findIndex((x) => x.id === design.id);
  if (idx >= 0) all[idx] = design;
  else all.unshift(design);
  writeDesigns(all);
};

// Active background design jobs (survive tab switches / leaving /design!)
const designJobs = new Map(); // designId -> job
const recentFinishedDesigns = []; // [{ designId, title, version, finishedAt }]

function emitDesignJob(job, ev) {
  const payload = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of job.subscribers) {
    if (!res.writableEnded) res.write(payload);
  }
}

// Robustly recover html/title/summary if a model's tool JSON is slightly truncated or has raw newlines
function parseToolJsonSafe(raw) {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch {}
  const out = {};
  const t = raw.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (t) { try { out.title = JSON.parse('"' + t[1] + '"'); } catch { out.title = t[1]; } }
  const s = raw.match(/"summary"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (s) { try { out.summary = JSON.parse('"' + s[1] + '"'); } catch { out.summary = s[1]; } }
  const hIdx = raw.indexOf('"html"');
  if (hIdx >= 0) {
    const colon = raw.indexOf(':', hIdx + 6);
    const q1 = raw.indexOf('"', colon + 1);
    if (q1 >= 0) {
      let chunk = raw.slice(q1 + 1);
      // Trim trailing closing JSON quote/brace if present
      chunk = chunk.replace(/"\s*,?\s*("summary"|"title")[\s\S]*$/, '').replace(/"\s*\}\s*$/, '');
      try { out.html = JSON.parse('"' + chunk + '"'); }
      catch {
        out.html = chunk.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
    }
  }
  return out;
}

function extractInlineHtml(text) {
  if (!text) return null;
  const fenced = text.match(/```html?\s*\n([\s\S]*?<!doctype[\s\S]*?<\/html>)\s*\n?```/i) ||
    text.match(/```html?\s*\n([\s\S]*?<html[\s\S]*?<\/html>)\s*\n?```/i);
  if (fenced) return fenced[1].trim();
  const bare = text.match(/(<!doctype\s+html[\s\S]*?<\/html>)/i) || text.match(/(<html[\s\S]*?<\/html>)/i);
  return bare ? bare[1].trim() : null;
}

// Extract partial "html" field from streaming tool JSON for live status
function extractPartialHtmlLength(raw) {
  const idx = raw.indexOf('"html"');
  if (idx < 0) return 0;
  return Math.max(0, raw.length - idx - 8);
}

async function buildDesignApiMessages(design, { supportsNativePdf = false, origin = '' } = {}) {
  const out = [];
  for (const m of design.messages || []) {
    if (m.role === 'user') {
      const fileBlocks = Array.isArray(m.files) && m.files.length
        ? await buildUploadedBlocks(m.files, { supportsNativePdf, origin })
        : [];
      if (fileBlocks.length) {
        const txt = m.text || 'Please design based on the attached image(s) and/or reference document(s).';
        out.push({ role: 'user', content: [...fileBlocks, { type: 'text', text: txt }] });
      } else {
        out.push({ role: 'user', content: m.text || '' });
      }
    } else if (m.role === 'assistant') {
      const parts = [];
      if (m.designVersion) parts.push(`[Rendered Design v${m.designVersion}: ${m.designSummary || design.title}]`);
      if (m.text) parts.push(m.text);
      if (parts.length) out.push({ role: 'assistant', content: parts.join('\n\n') });
    }
  }
  return out;
}

async function runDesignJob(design, { model, origin = '' }) {
  const ac = new AbortController();
  const job = {
    designId: design.id,
    title: design.title || 'New design',
    status: 'running',
    startedAt: Date.now(),
    thinking: '',
    text: '',
    streamingDesignChars: 0,
    toolActive: null,
    usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0 },
    error: null,
    ac,
    subscribers: new Set(),
  };
  designJobs.set(design.id, job);

  const elapsedMs = () => Date.now() - job.startedAt;
  const estTokens = (chars) => Math.ceil(chars / 4);
  const wireModel = resolveWireModel(model || null);
  const supportsNativePdf = /^claude-/i.test(wireModel);
  const apiMessages = await buildDesignApiMessages(design, { supportsNativePdf, origin });
  let lastProgressEmit = 0;
  let newVersionObj = null;

  try {
    for (let turn = 0; turn < 3 && !ac.signal.aborted; turn++) {
      let r = await upstreamStream({
        system: designSystemPrompt(design.kind, design.html),
        messages: apiMessages,
        tools: [RENDER_DESIGN_TOOL],
        signal: ac.signal,
        maxTokens: 32000,
        model: model || null,
        includeThinking: true,
      });
      if (!r.ok && r.status === 400) {
        // Fallback if a custom provider rejects the `thinking` parameter
        r = await upstreamStream({
          system: designSystemPrompt(design.kind, design.html),
          messages: apiMessages,
          tools: [RENDER_DESIGN_TOOL],
          signal: ac.signal,
          maxTokens: 32000,
          model: model || null,
          includeThinking: false,
        });
      }
      if (!r.ok) throw new Error(await upstreamError(r));

      const { content, stop, usage } = await readUpstreamRich(r, {
        signal: ac.signal,
        onThinking: (t) => {
          job.thinking += t;
          job.usage.thinking_tokens = estTokens(job.thinking.length);
          emitDesignJob(job, { type: 'thinking', text: t, thinking_tokens: job.usage.thinking_tokens, output_tokens: job.usage.output_tokens, elapsedMs: elapsedMs() });
        },
        onText: (t) => {
          job.text += t;
          job.usage.output_tokens = Math.max(job.usage.output_tokens, estTokens(job.text.length + job.thinking.length + job.streamingDesignChars));
          emitDesignJob(job, { type: 'text', text: t, thinking_tokens: job.usage.thinking_tokens, output_tokens: job.usage.output_tokens, elapsedMs: elapsedMs() });
        },
        onToolStart: (b) => {
          job.toolActive = b.name;
          emitDesignJob(job, { type: 'tool_start', name: b.name, elapsedMs: elapsedMs() });
        },
        onToolJsonDelta: (b) => {
          job.streamingDesignChars = extractPartialHtmlLength(b.raw);
          job.usage.output_tokens = Math.max(job.usage.output_tokens, estTokens(job.text.length + job.thinking.length + b.raw.length));
          const now = Date.now();
          if (now - lastProgressEmit > 250) {
            lastProgressEmit = now;
            emitDesignJob(job, {
              type: 'design_progress',
              chars: job.streamingDesignChars,
              thinking_tokens: job.usage.thinking_tokens,
              output_tokens: job.usage.output_tokens,
              elapsedMs: elapsedMs(),
            });
          }
        },
        onUsage: (u) => {
          if (u.input_tokens) job.usage.input_tokens = u.input_tokens;
          if (u.output_tokens) job.usage.output_tokens = Math.max(job.usage.output_tokens, u.output_tokens);
          emitDesignJob(job, { type: 'usage', usage: { ...job.usage }, elapsedMs: elapsedMs() });
        },
      });

      if (usage.input_tokens) job.usage.input_tokens = usage.input_tokens;
      if (usage.output_tokens) job.usage.output_tokens = Math.max(job.usage.output_tokens, usage.output_tokens);

      const toolCalls = content.filter((b) => b.type === 'tool_use');
      const apiAsstBlocks = content.filter((b) => b.type === 'text' || b.type === 'tool_use');
      if (apiAsstBlocks.length) apiMessages.push({ role: 'assistant', content: apiAsstBlocks });

      if (stop !== 'tool_use' || !toolCalls.length) break;

      const results = [];
      for (const tc of toolCalls) {
        if (tc.name === 'render_design' && typeof tc.input?.html === 'string' && tc.input.html.trim()) {
          let html = tc.input.html.trim();
          const di = html.search(/<!doctype|<html/i);
          if (di > 0) html = html.slice(di);
          html = html.replace(/\n?```\s*$/, '').trim();

          const nextVer = (design.versions?.length ? Math.max(...design.versions.map((v) => v.version)) : 0) + 1;
          const title = String(tc.input.title || design.title || 'Untitled design').slice(0, 120);
          const summary = String(tc.input.summary || (nextVer === 1 ? 'Created initial design' : `Updated design (v${nextVer})`)).slice(0, 300);
          newVersionObj = { version: nextVer, title, html, summary, created_at: nowIso() };
          design.versions = [...(design.versions || []), newVersionObj];
          design.activeVersion = nextVer;
          design.title = title;
          design.html = html;
          design.updated_at = nowIso();
          job.title = title;
          saveOneDesign(design);

          emitDesignJob(job, { type: 'version', ...newVersionObj });
          results.push({
            type: 'tool_result',
            tool_use_id: tc.id,
            content: `Rendered Design v${nextVer} ("${title}") in the live preview canvas. Write a brief, helpful 1-2 sentence summary of your design choices and ask what the user would like to refine.`,
          });
        } else {
          results.push({ type: 'tool_result', tool_use_id: tc.id, content: 'Missing valid HTML content.', is_error: true });
        }
      }
      apiMessages.push({ role: 'user', content: results });
      job.toolActive = null;
    }

    if (ac.signal.aborted) {
      job.status = 'stopped';
      emitDesignJob(job, { type: 'stopped', elapsedMs: elapsedMs() });
    } else {
      // Fallback: if the model emitted a complete HTML doc in text instead of calling render_design, capture it automatically!
      if (!newVersionObj) {
        const inlineHtml = extractInlineHtml(job.text);
        if (inlineHtml) {
          const nextVer = (design.versions?.length ? Math.max(...design.versions.map((v) => v.version)) : 0) + 1;
          const titleMatch = inlineHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
          const title = String(titleMatch?.[1]?.trim() || design.title || 'Untitled design').slice(0, 120);
          const summary = nextVer === 1 ? 'Created initial design' : `Updated design (v${nextVer})`;
          newVersionObj = { version: nextVer, title, html: inlineHtml, summary, created_at: nowIso() };
          design.versions = [...(design.versions || []), newVersionObj];
          design.activeVersion = nextVer;
          design.title = title;
          design.html = inlineHtml;
          design.updated_at = nowIso();
          saveOneDesign(design);
          emitDesignJob(job, { type: 'version', ...newVersionObj });
          job.text = summary;
        }
      }
      const asstMsg = {
        id: uid(),
        role: 'assistant',
        thinking: job.thinking || '',
        text: job.text.trim() || (newVersionObj ? newVersionObj.summary : 'No response returned. Please try again or switch model.'),
        designVersion: newVersionObj?.version || null,
        designTitle: newVersionObj?.title || null,
        designSummary: newVersionObj?.summary || null,
        usage: { ...job.usage },
        elapsedMs: elapsedMs(),
        created_at: nowIso(),
      };
      design.messages = [...(design.messages || []), asstMsg];
      design.updated_at = nowIso();
      saveOneDesign(design);

      job.status = 'done';
      recentFinishedDesigns.unshift({ designId: design.id, title: design.title, version: newVersionObj?.version || design.activeVersion, finishedAt: Date.now() });
      if (recentFinishedDesigns.length > 10) recentFinishedDesigns.length = 10;
      emitDesignJob(job, { type: 'done', message: asstMsg, design });
    }
  } catch (e) {
    if (ac.signal.aborted) {
      job.status = 'stopped';
      emitDesignJob(job, { type: 'stopped', elapsedMs: elapsedMs() });
    } else {
      job.status = 'error';
      job.error = String(e.message || e);
      // Persist error message so users returning from another tab see why the background job failed
      design.messages = [...(design.messages || []), {
        id: uid(), role: 'assistant', thinking: job.thinking || '',
        text: `⚠ Error: ${job.error}`, designVersion: null, usage: { ...job.usage }, elapsedMs: elapsedMs(), created_at: nowIso(),
      }];
      design.updated_at = nowIso();
      saveOneDesign(design);
      emitDesignJob(job, { type: 'error', message: job.error, elapsedMs: elapsedMs() });
    }
  } finally {
    for (const res of job.subscribers) { if (!res.writableEnded) res.end(); }
    job.subscribers.clear();
    // Keep completed status briefly then remove from active map
    setTimeout(() => { if (designJobs.get(design.id) === job) designJobs.delete(design.id); }, 1500);
  }
}

async function handleDesign(req, res, p, m) {
  if (p === '/design/jobs' && m === 'GET') {
    const running = [...designJobs.values()]
      .filter((j) => j.status === 'running')
      .map((j) => ({
        designId: j.designId,
        title: j.title,
        elapsedMs: Date.now() - j.startedAt,
        thinking_tokens: j.usage.thinking_tokens,
        output_tokens: j.usage.output_tokens,
      }));
    const recent = recentFinishedDesigns.filter((x) => Date.now() - x.finishedAt < 60000);
    return json(res, 200, { running, recent });
  }

  const jobStream = p.match(/^\/design\/jobs\/([^/]+)\/stream$/);
  if (jobStream && m === 'GET') {
    const did = jobStream[1];
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const job = designJobs.get(did);
    if (!job || job.status !== 'running') {
      const design = readDesigns().find((x) => x.id === did);
      res.write(`data: ${JSON.stringify({ type: 'idle', design: design || null })}\n\n`);
      res.end();
      return true;
    }
    res.write(`data: ${JSON.stringify({
      type: 'snapshot',
      designId: job.designId,
      thinking: job.thinking,
      text: job.text,
      toolActive: job.toolActive,
      chars: job.streamingDesignChars,
      usage: job.usage,
      elapsedMs: Date.now() - job.startedAt,
    })}\n\n`);
    job.subscribers.add(res);
    res.on('close', () => job.subscribers.delete(res));
    return true;
  }

  const jobStop = p.match(/^\/design\/jobs\/([^/]+)\/stop$/);
  if (jobStop && m === 'POST') {
    const job = designJobs.get(jobStop[1]);
    if (job && job.status === 'running') job.ac.abort();
    return json(res, 200, { stopped: Boolean(job) });
  }

  if (p === '/design/upload' && m === 'POST') {
    try {
      const info = await handleLocalFileUpload(req);
      return json(res, 200, info);
    } catch (e) {
      return err(res, 400, String(e.message || e));
    }
  }

  if (p === '/design/chat' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const prompt = String(b.prompt || '').trim();
    const rawFiles = Array.isArray(b.files) ? b.files : [];
    const attachedFiles = rawFiles
      .map((f) => getUploadInfo(typeof f === 'string' ? f : f?.file_uuid))
      .filter(Boolean);
    if (!prompt && !attachedFiles.length) return err(res, 400, 'Prompt or attachment is required');
    const all = readDesigns();
    let design = b.designId ? all.find((x) => x.id === b.designId) : null;
    if (design && designJobs.get(design.id)?.status === 'running') {
      return err(res, 409, 'This design is already generating in the background');
    }
    const defaultTitle = prompt
      ? prompt.slice(0, 60)
      : (attachedFiles[0]?.file_name ? `Design: ${attachedFiles[0].file_name}`.slice(0, 60) : 'Untitled design');
    if (!design) {
      const now = nowIso();
      design = {
        id: uid(),
        title: defaultTitle,
        kind: DESIGN_KINDS[b.kind] ? b.kind : 'web',
        html: '',
        activeVersion: 0,
        versions: [],
        messages: [],
        created_at: now,
        updated_at: now,
      };
    } else if (b.kind && DESIGN_KINDS[b.kind] && !design.versions.length) {
      design.kind = b.kind;
    }
    design.messages.push({
      id: uid(),
      role: 'user',
      text: prompt,
      ...(attachedFiles.length ? { files: attachedFiles } : {}),
      created_at: nowIso(),
    });
    design.updated_at = nowIso();
    saveOneDesign(design);

    const reqOrigin = req.headers.origin || (req.headers.host ? `http://${req.headers.host}` : '');
    // Fire and forget in background!
    runDesignJob(design, { model: b.model || null, origin: reqOrigin });
    return json(res, 200, { designId: design.id, status: 'running', design });
  }

  if (p === '/designs' && m === 'GET') {
    const list = readDesigns().map(({ html, messages, versions, ...d }) => ({
      ...d,
      size: (html || '').length,
      versionCount: (versions || []).length,
      messageCount: (messages || []).length,
      running: designJobs.get(d.id)?.status === 'running',
    }));
    return json(res, 200, { designs: list });
  }
  const one = p.match(/^\/designs\/([^/]+)$/);
  if (one && m === 'GET') {
    const d = readDesigns().find((x) => x.id === one[1]);
    return d ? json(res, 200, { ...d, running: designJobs.get(d.id)?.status === 'running' }) : err(res, 404, 'Not found');
  }
  const verRoute = p.match(/^\/designs\/([^/]+)\/version$/);
  if (verRoute && m === 'POST') {
    const b = (await readBody(req)) || {};
    const d = readDesigns().find((x) => x.id === verRoute[1]);
    if (!d) return err(res, 404, 'Not found');
    const v = (d.versions || []).find((x) => x.version === Number(b.version));
    if (!v) return err(res, 404, 'Version not found');
    d.activeVersion = v.version;
    d.html = v.html;
    d.title = v.title || d.title;
    d.updated_at = nowIso();
    saveOneDesign(d);
    return json(res, 200, d);
  }
  if (one && m === 'DELETE') {
    const job = designJobs.get(one[1]);
    if (job) job.ac.abort();
    writeDesigns(readDesigns().filter((x) => x.id !== one[1]));
    return json(res, 200, {});
  }
  return false;
}

// ---------------------------------------------------------------------------
// Shared Workspace Agentic Tools (wired into Native Chat Code Mode)
// ---------------------------------------------------------------------------
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '__pycache__', '.venv', 'target']);
const MAX_OUT = 30000;
const clip = (s, n = MAX_OUT) => (s.length > n ? s.slice(0, n) + `\n… [truncated ${s.length - n} chars]` : s);

function normalizeDriveInput(raw) {
  let s = String(raw || '').trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(s)) s += '\\';
  return s;
}

function isProtectedRoot(ws) {
  const root = path.parse(ws).root;
  if (ws !== root) return false;
  if (process.platform === 'win32') {
    const sysDrive = String(process.env.SystemDrive || 'C:').toUpperCase() + '\\';
    return ws.toUpperCase() === sysDrive;
  }
  return true;
}

function validateFolder(expanded0) {
  const expanded = normalizeDriveInput(expanded0);
  if (!expanded) throw new Error('No folder selected. Choose a folder in the chat bar first.');
  let ws;
  try { ws = fs.realpathSync(path.resolve(expanded)); if (!fs.statSync(ws).isDirectory()) throw 0; } catch { throw new Error(`Folder does not exist: ${expanded}`); }
  if (isProtectedRoot(ws)) throw new Error('Refusing to use the system root drive as a workspace.');
  return ws;
}

export function validateWorkspace(wsRaw) {
  const agent = getLocalSettings().agent || {};
  const active = Array.isArray(agent.projects) ? agent.projects.find((p) => p.id === agent.activeProjectId) : null;
  const fallback = active?.path || agent.workspace || '';
  return validateFolder(wsRaw || fallback);
}

// Work Projects / Folders helpers
function projectsPayload() {
  const agent = getLocalSettings().agent || {};
  const allSessions = listAllFolderSessions();
  const projects = (Array.isArray(agent.projects) ? agent.projects : []).map((p) => {
    let key = p.path;
    try { key = fs.realpathSync(path.resolve(p.path)); } catch {}
    const sessions = allSessions[key] || [];
    return { ...p, sessionCount: sessions.length, sessions };
  });
  const active = projects.find((p) => p.id === agent.activeProjectId) || null;
  const globalAutoRun = Boolean(agent.autoRun);
  const planInfo = getPlanInfo();
  return {
    projects,
    activeProjectId: active?.id || null,
    effectiveAutoRun: active ? (typeof active.autoRun === 'boolean' ? active.autoRun : globalAutoRun) : globalAutoRun,
    plan: planInfo.plan,
    maxSubagents: planInfo.maxSubagents,
    planInfo,
    legacy: { workspace: agent.workspace || '', autoRun: globalAutoRun },
  };
}

function resolveIn(ws, p) {
  const root = fs.realpathSync(ws);
  const abs = path.resolve(root, p || '.');
  let probe = abs;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const real = path.join(fs.realpathSync(probe), path.relative(probe, abs));
  const rel = path.relative(root, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Path is outside the workspace');
  return abs;
}

function walk(root, limit = 5000) {
  const out = [];
  const rec = (dir) => {
    if (out.length >= limit) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) rec(path.join(dir, e.name)); }
      else if (e.isFile()) out.push(path.join(dir, e.name));
      if (out.length >= limit) return;
    }
  };
  rec(root);
  return out;
}

const globToRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?') + '$');

// Workspace tools use the names rendered in the Fish AI conversation view.
const CODE_AGENT_TOOLS = [
  { name: 'read', description: 'Read a UTF-8 text file inside the workspace with 1-based line numbers. Optional offset and limit.', input_schema: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer' }, limit: { type: 'integer' } }, required: ['path'] } },
  { name: 'list_dir', description: 'List files and folders inside a workspace directory (default: workspace root).', input_schema: { type: 'object', properties: { path: { type: 'string' } } } },
  { name: 'glob', description: 'Find workspace files matching a glob pattern (e.g. "src/**/*.ts").', input_schema: { type: 'object', properties: { pattern: { type: 'string' } }, required: ['pattern'] } },
  { name: 'grep', description: 'Search workspace file contents with a JavaScript regex. Returns path:line:text.', input_schema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string', description: 'Subdirectory to search' }, glob: { type: 'string', description: 'Only files matching this glob' } }, required: ['pattern'] } },
  { name: 'create_file', description: 'Create or overwrite a file inside the workspace (creates parent directories automatically).', input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, description: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'str_replace', description: 'Replace one exact occurrence of old_str with new_str in a workspace file. old_str must be unique unless replace_all is true.', input_schema: { type: 'object', properties: { path: { type: 'string' }, old_str: { type: 'string' }, new_str: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_str', 'new_str'] } },
  { name: 'bash', description: 'Run any shell command in /bin/bash with the workspace as cwd (120s timeout): git, npm, python, tests, builds, scripts, linters, curl, etc.', input_schema: { type: 'object', properties: { command: { type: 'string' }, description: { type: 'string', description: 'Short human-readable summary of what this command does' } }, required: ['command'] } },
  { name: 'todo_write', description: 'Update your task plan / checklist for multi-step coding tasks.', input_schema: { type: 'object', properties: { todos: { type: 'array', items: { type: 'object', properties: { content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } }, required: ['content', 'status'] } } }, required: ['todos'] } },
  {
    name: 'spawn_subagent',
    description:
      'Summon an autonomous sub-agent scoped to the current workspace folder to research files, inspect code, or handle a focused subtask in parallel. ' +
      'Call multiple times in the same turn to run sub-agents concurrently (quota: max 2 on Free plan, max 5 on Paid plan).',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short 1-4 word display name / role for this sub-agent (e.g. "API Auditor", "Test Runner", "UI Inspector").' },
        task: { type: 'string', description: 'Clear, self-contained task description and what findings/output to return.' },
        read_only: { type: 'boolean', description: 'Default true (read, list_dir, glob, grep). Set false only when this sub-agent needs to edit files or run bash.' },
      },
      required: ['name', 'task'],
    },
  },
];
const SUBAGENT_READ_TOOLS = CODE_AGENT_TOOLS.filter((t) => ['read', 'list_dir', 'glob', 'grep'].includes(t.name));
const SUBAGENT_WRITE_TOOLS = CODE_AGENT_TOOLS.filter((t) => ['read', 'list_dir', 'glob', 'grep', 'create_file', 'str_replace', 'bash'].includes(t.name));
const NEEDS_APPROVAL = new Set(['create_file', 'str_replace', 'bash']);

function runBash(cmd, cwd, signal) {
  const isWin = process.platform === 'win32';
  const bin = isWin ? (process.env.ComSpec || 'cmd.exe') : '/bin/bash';
  const args = isWin ? ['/d', '/s', '/c', cmd] : ['-lc', cmd];
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: 120000, maxBuffer: 4 * 1024 * 1024, signal, env: { ...process.env, TERM: 'dumb' } }, (e, stdout, stderr) => {
      const code = e ? (typeof e.code === 'number' ? e.code : e.killed ? 'timeout/killed' : 'error') : 0;
      resolve(clip(`${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}\n[exit ${code}]`.trim()));
    });
  });
}

async function runWorkspaceTool(name, input, ws, signal) {
  switch (name) {
    case 'read': {
      const f = resolveIn(ws, input.path);
      const st = fs.statSync(f);
      const ext = path.extname(f).toLowerCase();
      if (['.pdf', '.docx', '.pptx', '.xlsx', '.odt', '.ods', '.odp', '.doc', '.rtf'].includes(ext)) {
        if (st.size > 20 * 1024 * 1024) throw new Error('Document is larger than 20MB');
        const extracted = await extractTextFromBuffer(fs.readFileSync(f), '', path.basename(f));
        if (!extracted) throw new Error(`Could not extract text from ${path.basename(f)}`);
        const lines = extracted.split('\n');
        const off = Math.max(1, input.offset || 1);
        const slice = lines.slice(off - 1, off - 1 + (input.limit || 2000));
        return clip(slice.map((l, i) => `${String(off + i).padStart(5)}  ${l}`).join('\n'));
      }
      if (st.size > 2 * 1024 * 1024) throw new Error('File is larger than 2MB');
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      const off = Math.max(1, input.offset || 1);
      const slice = lines.slice(off - 1, off - 1 + (input.limit || 2000));
      return clip(slice.map((l, i) => `${String(off + i).padStart(5)}  ${l}`).join('\n'));
    }
    case 'list_dir': {
      const d = resolveIn(ws, input.path || '.');
      return fs.readdirSync(d, { withFileTypes: true }).map((e) => (e.isDirectory() ? e.name + '/' : e.name)).sort().join('\n') || '(empty)';
    }
    case 'glob': {
      const root = fs.realpathSync(ws), re = globToRe(String(input.pattern));
      const hits = walk(root).map((f) => path.relative(root, f)).filter((f) => re.test(f));
      return hits.slice(0, 500).join('\n') || 'No files matched.';
    }
    case 'grep': {
      const root = fs.realpathSync(ws);
      const base = resolveIn(ws, input.path || '.');
      let re; try { re = new RegExp(String(input.pattern)); } catch (e) { throw new Error('Invalid regex: ' + e.message); }
      const gre = input.glob ? globToRe(String(input.glob)) : null;
      const out = [];
      for (const f of walk(base)) {
        const rel = path.relative(root, f);
        if (gre && !gre.test(rel)) continue;
        let st; try { st = fs.statSync(f); } catch { continue; }
        if (st.size > 1024 * 1024) continue;
        const text = fs.readFileSync(f, 'utf8');
        if (text.includes('\u0000')) continue;
        text.split('\n').forEach((l, i) => { if (out.length < 200 && re.test(l)) out.push(`${rel}:${i + 1}:${l.slice(0, 300)}`); });
        if (out.length >= 200) break;
      }
      return out.join('\n') || 'No matches.';
    }
    case 'create_file': {
      const f = resolveIn(ws, input.path);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, String(input.content ?? ''));
      return `Wrote ${path.relative(fs.realpathSync(ws), f)} (${String(input.content ?? '').length} chars)`;
    }
    case 'str_replace': {
      const f = resolveIn(ws, input.path);
      const text = fs.readFileSync(f, 'utf8');
      const oldS = String(input.old_str ?? input.old_string ?? '');
      const newS = String(input.new_str ?? input.new_string ?? '');
      const count = text.split(oldS).length - 1;
      if (!oldS) throw new Error('old_str is empty');
      if (count === 0) throw new Error('old_str not found in ' + input.path);
      if (count > 1 && !input.replace_all) throw new Error(`old_str occurs ${count} times; add more context or set replace_all: true`);
      fs.writeFileSync(f, input.replace_all ? text.split(oldS).join(newS) : text.replace(oldS, () => newS));
      return `Edited ${input.path} (${input.replace_all ? count : 1} replacement${count > 1 && input.replace_all ? 's' : ''})`;
    }
    case 'bash': return await runBash(String(input.command || ''), fs.realpathSync(ws), signal);
    case 'todo_write': {
      const list = Array.isArray(input.todos) ? input.todos : [];
      return list.map((t) => `[${t.status === 'completed' ? 'x' : t.status === 'in_progress' ? '~' : ' '}] ${t.content}`).join('\n') || 'Todo list updated.';
    }
    default: throw new Error('Unknown tool: ' + name);
  }
}

// Real-time approval & sub-agent hub for Work Mode inside Native Chat
const pendingApprovals = new Map(); // id -> { id, convId, name, input, workspace, createdAt, resolve }
const approvalStreams = new Set();
const subagentsByConv = new Map(); // convId -> { turnRunId, agents: [] }

function broadcastApproval(ev) {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of approvalStreams) {
    if (!res.writableEnded) res.write(data);
  }
}
setSubagentBroadcaster(broadcastApproval);

const publicSubagent = (a) => ({
  id: a.id,
  convId: a.convId,
  name: a.name,
  task: a.task,
  status: a.status,
  detail: a.detail,
  toolCount: a.toolCount,
  startedAt: a.startedAt,
  finishedAt: a.finishedAt,
  summary: a.summary,
});

function broadcastSubagents(convId) {
  const entry = subagentsByConv.get(convId);
  const agents = entry ? entry.agents.map(publicSubagent) : [];
  broadcastApproval({ type: 'subagents', convId, agents });
}

const CHAT_SUBAGENT_TOOLS = [
  {
    name: 'web_search',
    description: 'Search the live web for up-to-date facts, news, documentation, or research. Returns titles, URLs, and snippets.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Concise search query.' } },
      required: ['query'],
    },
  },
  {
    name: 'web_fetch',
    description: 'Fetch and read the text content of a specific webpage URL.',
    input_schema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Full http:// or https:// URL to fetch.' } },
      required: ['url'],
    },
  },
];

function shortToolDetail(name, input) {
  if (name === 'read') return `read ${path.basename(String(input?.path || ''))}`;
  if (name === 'list_dir') return `list ${String(input?.path || '.')}`;
  if (name === 'glob') return `glob ${String(input?.pattern || '').slice(0, 28)}`;
  if (name === 'grep') return `grep ${String(input?.pattern || '').slice(0, 24)}`;
  if (name === 'create_file') return `write ${path.basename(String(input?.path || ''))}`;
  if (name === 'str_replace') return `edit ${path.basename(String(input?.path || ''))}`;
  if (name === 'bash') return `bash ${String(input?.command || '').slice(0, 24)}`;
  if (name === 'web_search') return `search ${String(input?.query || '').slice(0, 28)}`;
  if (name === 'web_fetch') return `fetch ${String(input?.url || '').slice(0, 30)}`;
  return name;
}

function getMergedSubagents(convId) {
  const workList = getSubagentsForConv(convId);
  const localEntry = subagentsByConv.get(convId);
  const localList = localEntry ? localEntry.agents.map(publicSubagent) : [];
  return [...workList, ...localList];
}

function getMergedSubagentDetail(convId, sid) {
  const workDetail = getSubagentDetail(convId, sid);
  if (workDetail) return workDetail;
  const localEntry = subagentsByConv.get(convId);
  const a = localEntry?.agents?.find((x) => x.id === sid);
  if (!a) return null;
  return {
    ...publicSubagent(a),
    readOnly: Boolean(a.readOnly),
    events: Array.isArray(a.events) ? a.events : [],
    liveText: a.liveText || '',
    report: a.report || a.summary || '',
  };
}

function stopMergedSubagent(convId, sid) {
  if (stopSubagent(convId, sid)) return true;
  const localEntry = subagentsByConv.get(convId);
  const a = localEntry?.agents?.find((x) => x.id === sid);
  if (!a || !a._ac) return false;
  try { a._ac.abort(); } catch {}
  return true;
}

async function runSubagent({ convId, turnRunId, name, task, readOnly = true, workspace = null, model = null, autoRun = false, signal }) {
  const taskStr = String(task || '').trim();
  if (!taskStr) throw new Error('Sub-agent task is required');
  const displayName = String(name || 'Sub-agent').trim().slice(0, 48) || 'Sub-agent';

  let bucket = subagentsByConv.get(convId);
  if (!bucket || bucket.turnRunId !== turnRunId) {
    bucket = { turnRunId, agents: [] };
    subagentsByConv.set(convId, bucket);
  }
  const subAc = new AbortController();
  const combinedSignal = signal ? AbortSignal.any([signal, subAc.signal]) : subAc.signal;
  const agent = {
    id: uid(),
    convId,
    name: displayName,
    task: taskStr.slice(0, 600),
    readOnly: Boolean(readOnly),
    status: 'running',
    detail: 'Thinking…',
    toolCount: 0,
    startedAt: Date.now(),
    finishedAt: null,
    summary: '',
    liveText: '',
    report: '',
    events: [],
    _ac: subAc,
  };
  bucket.agents.push(agent);
  broadcastSubagents(convId);

  const isChatMode = !workspace;
  const tools = isChatMode ? CHAT_SUBAGENT_TOOLS : (readOnly ? SUBAGENT_READ_TOOLS : SUBAGENT_WRITE_TOOLS);
  const sys = isChatMode
    ? `You are "${displayName}", a focused research & analysis sub-agent helping the main Chat agent (no local workspace directory required).\n` +
      'You have `web_search` and `web_fetch` tools for live internet research. Complete the assigned subtask thoroughly and return a concise, well-structured report with key facts, reasoning, and source URLs.'
    : `You are "${displayName}", a focused sub-agent working inside local workspace: ${workspace} (platform: ${process.platform}).\n` +
      `Mode: ${readOnly ? 'read-only research/analysis' : 'workspace read/write & bash'}.\n` +
      'Complete the assigned subtask thoroughly using your tools and return a concise, structured report with exact file paths and key findings for the main agent.';

  const apiMessages = [{ role: 'user', content: taskStr }];
  let allowAllSub = Boolean(autoRun);
  let lastText = '';

  try {
    for (let step = 0; step < 6; step++) {
      if (combinedSignal.aborted) throw new Error('Aborted');
      const r = await upstreamStream({
        system: sys,
        messages: apiMessages,
        tools,
        signal: combinedSignal,
        maxTokens: 6000,
        model: model || null,
        includeThinking: false,
      });
      if (!r.ok) throw new Error(await upstreamError(r));

      const { content, stop } = await readUpstreamRich(r, {
        signal: combinedSignal,
        onText: (delta) => { agent.liveText += delta; },
      });
      const textPart = content.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n').trim();
      if (textPart) lastText = textPart;

      const toolCalls = content.filter((b) => b.type === 'tool_use');
      const apiAsstBlocks = content.filter((b) => b.type === 'text' || b.type === 'tool_use');
      if (apiAsstBlocks.length) apiMessages.push({ role: 'assistant', content: apiAsstBlocks });

      if (stop !== 'tool_use' || !toolCalls.length) break;

      const toolResults = [];
      for (const tc of toolCalls) {
        if (combinedSignal.aborted) throw new Error('Aborted');
        agent.toolCount += 1;
        agent.detail = shortToolDetail(tc.name, tc.input);
        const evObj = {
          type: 'tool',
          id: tc.id,
          name: tc.name,
          input: JSON.stringify(tc.input || {}).slice(0, 600),
          output: '',
          status: 'running',
          isError: false,
        };
        agent.events.push(evObj);
        broadcastSubagents(convId);

        let resText = '';
        let isErr = false;
        try {
          if (!tools.some((t) => t.name === tc.name)) {
            isErr = true;
            resText = `Tool "${tc.name}" is not available in this sub-agent.`;
          } else if (tc.name === 'web_search') {
            const items = await runWebSearch(tc.input?.query || '', combinedSignal);
            resText = items.length
              ? items.map((it, idx) => `${idx + 1}. ${it.title}\n   URL: ${it.url}\n   ${it.snippet}`).join('\n\n')
              : 'No search results found.';
          } else if (tc.name === 'web_fetch') {
            const fetched = await runWebFetch(tc.input?.url || '', combinedSignal);
            resText = `Title: ${fetched.title}\nURL: ${fetched.url}\n\n${fetched.text}`;
          } else {
            let allowed = true;
            if (NEEDS_APPROVAL.has(tc.name) && !allowAllSub) {
              agent.detail = `waiting approval (${tc.name})`;
              broadcastSubagents(convId);
              const dec = await requestToolApproval({
                convId,
                name: tc.name,
                input: tc.input || {},
                workspace: `${workspace} · Sub-agent: ${displayName}`,
                signal: combinedSignal,
              });
              allowed = Boolean(dec?.allow);
              if (dec?.allowAll) allowAllSub = true;
            }
            if (!allowed) {
              isErr = true;
              resText = 'The user declined this action.';
            } else {
              resText = await runWorkspaceTool(tc.name, tc.input || {}, workspace, combinedSignal);
            }
          }
        } catch (e) {
          isErr = true;
          resText = `Error: ${String(e?.message || e)}`;
        }
        evObj.status = isErr ? 'error' : 'done';
        evObj.isError = isErr;
        evObj.output = String(resText || '').slice(0, 4000);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: tc.id,
          content: clip(resText, 16000),
          ...(isErr ? { is_error: true } : {}),
        });
      }
      apiMessages.push({ role: 'user', content: toolResults });
      agent.detail = 'Synthesizing…';
      broadcastSubagents(convId);
    }

    const finalOut = (lastText || 'Sub-agent completed without text output.').trim();
    agent.status = 'done';
    agent.detail = 'Done';
    agent.finishedAt = Date.now();
    agent.report = finalOut;
    agent.summary = finalOut.slice(0, 1200);
    broadcastSubagents(convId);
    return `[Sub-agent: ${displayName}]\n${clip(finalOut, 20000)}`;
  } catch (e) {
    const aborted = Boolean(combinedSignal.aborted) || String(e?.message) === 'Aborted';
    agent.status = aborted ? 'aborted' : 'error';
    agent.detail = aborted ? 'Stopped' : String(e?.message || e).slice(0, 80);
    agent.finishedAt = Date.now();
    agent.summary = agent.detail;
    broadcastSubagents(convId);
    throw e;
  }
}

function requestToolApproval({ convId, name, input, workspace, signal }) {
  const id = uid();
  return new Promise((resolve) => {
    const entry = { id, convId, name, input, workspace, createdAt: Date.now(), resolve };
    pendingApprovals.set(id, entry);
    broadcastApproval({ type: 'approval', id, convId, name, input, workspace });
    const onAbort = () => {
      if (!pendingApprovals.has(id)) return;
      pendingApprovals.delete(id);
      broadcastApproval({ type: 'approval_resolved', id, allow: false });
      resolve({ allow: false, allowAll: false });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Route Work mode completions through the Fish AI Work Agent.
registerCodeAgentBridge({
  tools: CODE_AGENT_TOOLS,
  needsApproval: NEEDS_APPROVAL,
  validateWorkspace,
  runTool: runWorkspaceTool,
  requestApproval: requestToolApproval,
  runSubagent,
  runWorkTurn: (params) => runWorkAgentTurn({
    ...params,
    requestApproval: requestToolApproval,
    runWebSearch,
    runWebFetch,
  }),
});

async function handleAgent(req, res, p, m, url) {
  if (p === '/agent/approvals/stream' && m === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
    for (const a of pendingApprovals.values()) {
      res.write(`data: ${JSON.stringify({ type: 'approval', id: a.id, convId: a.convId, name: a.name, input: a.input, workspace: a.workspace })}\n\n`);
    }
    for (const snap of getAllSubagentSnapshots()) {
      res.write(`data: ${JSON.stringify({ type: 'subagents', convId: snap.convId, agents: snap.agents })}\n\n`);
    }
    for (const [cid, entry] of subagentsByConv.entries()) {
      if (entry?.agents?.length) {
        res.write(`data: ${JSON.stringify({ type: 'subagents', convId: cid, agents: entry.agents.map(publicSubagent) })}\n\n`);
      }
    }
    approvalStreams.add(res);
    const keepalive = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 20000);
    res.on('close', () => { clearInterval(keepalive); approvalStreams.delete(res); });
    return true;
  }
  if (p === '/agent/subagents' && m === 'GET') {
    const cid = url?.searchParams?.get('convId') || '';
    const planInfo = getPlanInfo();
    return json(res, 200, { convId: cid, agents: cid ? getMergedSubagents(cid) : [], plan: planInfo.plan, maxSubagents: planInfo.maxSubagents });
  }
  if (p === '/agent/subagents' && m === 'DELETE') {
    const cid = url?.searchParams?.get('convId') || '';
    if (cid) {
      clearSubagentsForConv(cid);
      subagentsByConv.delete(cid);
      broadcastApproval({ type: 'subagents', convId: cid, agents: [] });
    }
    return json(res, 200, { ok: true });
  }
  const saStop = p.match(/^\/agent\/subagents\/([^/]+)\/stop$/);
  if (saStop && m === 'POST') {
    const b = (await readBody(req)) || {};
    const cid = b.convId || url?.searchParams?.get('convId') || '';
    return stopMergedSubagent(cid, decodeURIComponent(saStop[1])) ? json(res, 200, { ok: true }) : err(res, 404, 'Sub-agent not found');
  }
  const saOne = p.match(/^\/agent\/subagents\/([^/]+)$/);
  if (saOne && m === 'GET') {
    const cid = url?.searchParams?.get('convId') || '';
    const detail = cid ? getMergedSubagentDetail(cid, decodeURIComponent(saOne[1])) : null;
    return detail ? json(res, 200, detail) : err(res, 404, 'Sub-agent not found');
  }
  if (p === '/agent/plan' && m === 'POST') {
    // Pro tier (> ¥100 RMB cumulative recharge) is strictly verified via /v1/balance; manual override is disabled.
    await refreshVerifiedPlan(getConfig(), { force: true }).catch(() => {});
    return json(res, 200, projectsPayload());
  }
  if (p === '/agent/approve' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const entry = pendingApprovals.get(b.id);
    if (!entry) return err(res, 404, 'No pending approval');
    pendingApprovals.delete(b.id);
    broadcastApproval({ type: 'approval_resolved', id: b.id, allow: Boolean(b.allow) });
    entry.resolve({ allow: Boolean(b.allow), allowAll: Boolean(b.allowAll) });
    return json(res, 200, { ok: true });
  }
  if (p === '/agent/projects' && m === 'GET') {
    await refreshVerifiedPlan(getConfig()).catch(() => {});
    return json(res, 200, projectsPayload());
  }
  if (p === '/agent/projects' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const agent = getLocalSettings().agent;
    if (!Array.isArray(agent.projects)) agent.projects = [];
    let proj = b.id ? agent.projects.find((x) => x.id === b.id) : null;
    if (b.id && !proj) return err(res, 404, 'Project not found');
    const creating = !proj;
    // On create both name and path are required; on update only validate the fields being changed.
    if (creating || b.name !== undefined) {
      const name = String(b.name || '').trim();
      if (!name) return err(res, 400, 'Project name is required');
      if (creating) b.name = name; else proj.name = name.slice(0, 80);
    }
    if (creating || b.path !== undefined) {
      let wsPath;
      try { wsPath = validateFolder(b.path); } catch (e) { return err(res, 400, e.message); }
      if (creating) b.path = wsPath; else proj.path = wsPath;
    }
    if (creating) {
      proj = { id: uid(), name: String(b.name).slice(0, 80), path: b.path, created_at: nowIso() };
      agent.projects.push(proj);
    }
    if (typeof b.autoRun === 'boolean') proj.autoRun = b.autoRun;
    else if (b.autoRun === null) delete proj.autoRun;
    if (!agent.activeProjectId) agent.activeProjectId = proj.id;
    saveLocalSettings();
    return json(res, 200, projectsPayload());
  }
  const delProj = p.match(/^\/agent\/projects\/([^/]+)$/);
  if (delProj && m === 'DELETE') {
    const agent = getLocalSettings().agent;
    const before = (agent.projects || []).length;
    agent.projects = (agent.projects || []).filter((x) => x.id !== delProj[1]);
    if (agent.projects.length === before) return err(res, 404, 'Project not found');
    if (agent.activeProjectId === delProj[1]) agent.activeProjectId = agent.projects[0]?.id || null;
    saveLocalSettings();
    return json(res, 200, projectsPayload());
  }
  if (p === '/agent/projects/active' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const agent = getLocalSettings().agent;
    if (b.id && !(agent.projects || []).some((x) => x.id === b.id)) return err(res, 404, 'Project not found');
    agent.activeProjectId = b.id || null;
    saveLocalSettings();
    return json(res, 200, projectsPayload());
  }
  if (p === '/agent/folders/select' && m === 'POST') {
    const b = (await readBody(req)) || {};
    let wsPath;
    try { wsPath = validateFolder(b.path); } catch (e) { return err(res, 400, e.message); }
    const agent = getLocalSettings().agent;
    if (!Array.isArray(agent.projects)) agent.projects = [];
    let proj = agent.projects.find((x) => {
      try { return fs.realpathSync(path.resolve(x.path)) === wsPath; } catch { return x.path === wsPath; }
    });
    if (!proj) {
      const name = (String(b.name || '').trim() || path.basename(wsPath) || wsPath).slice(0, 80);
      proj = { id: uid(), name, path: wsPath, created_at: nowIso() };
      agent.projects.unshift(proj);
    }
    agent.activeProjectId = proj.id;
    saveLocalSettings();
    return json(res, 200, projectsPayload());
  }
  if (p === '/agent/sessions' && m === 'GET') {
    const agent = getLocalSettings().agent || {};
    const active = Array.isArray(agent.projects) ? agent.projects.find((x) => x.id === agent.activeProjectId) : null;
    const rawWs = url?.searchParams?.get('workspace') || active?.path || agent.workspace || '';
    let ws = '';
    if (rawWs) {
      try { ws = validateFolder(rawWs); } catch { ws = rawWs; }
    }
    return json(res, 200, { workspace: ws, sessions: ws ? listFolderSessions(ws) : [] });
  }
  const sessRoute = p.match(/^\/agent\/sessions\/([^/]+)$/);
  if (sessRoute) {
    const sid = decodeURIComponent(sessRoute[1]);
    if (m === 'GET') {
      const info = getConversationInfo(sid);
      return info ? json(res, 200, info) : err(res, 404, 'Session not found');
    }
    if (m === 'PATCH') {
      const b = (await readBody(req)) || {};
      const updated = updateFolderSession(sid, b);
      return updated ? json(res, 200, updated) : err(res, 404, 'Session not found');
    }
    if (m === 'DELETE') {
      clearSubagentsForConv(sid, { force: true });
      return deleteFolderSession(sid) ? json(res, 200, { ok: true }) : err(res, 404, 'Session not found');
    }
  }
  if (p === '/agent/dirs' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const rawInput = String(b.path || '').trim();
    const showHidden = Boolean(b.showHidden);
    const drives = listSystemDrives();
    const quick = listQuickPlaces();
    const baseMeta = {
      platform: process.platform,
      sep: path.sep,
      drives,
      quick,
      hasNativePicker: Boolean(desktopHooks.pickFolder),
    };

    if (rawInput === '__drives__') {
      const items = drives.map((d) => ({
        name: d.name,
        label: d.label || d.name,
        path: d.path,
        type: 'drive',
      }));
      return json(res, 200, {
        ...baseMeta,
        path: '__drives__',
        parent: '__drives__',
        isRoot: true,
        isDrivesView: true,
        breadcrumbs: [],
        entries: items.map((x) => x.name),
        items,
        totalDirs: items.length,
        totalFiles: 0,
      });
    }

    let dir = rawInput
      ? path.resolve(normalizeDriveInput(rawInput))
      : os.homedir();
    if (!fs.existsSync(dir)) dir = os.homedir();
    try {
      const st = fs.statSync(dir);
      if (!st.isDirectory()) dir = path.dirname(dir);
    } catch { dir = os.homedir(); }

    try {
      const dirents = fs.readdirSync(dir, { withFileTypes: true });
      const dirs = [];
      const files = [];
      for (const e of dirents) {
        if (!showHidden && e.name.startsWith('.')) continue;
        if (process.platform === 'win32' && /^(\$Recycle\.Bin|System Volume Information|Recovery|Config\.Msi)$/i.test(e.name)) continue;
        const full = path.join(dir, e.name);
        let isDir = e.isDirectory();
        if (!isDir && e.isSymbolicLink()) {
          try { isDir = fs.statSync(full).isDirectory(); } catch {}
        }
        if (isDir) {
          dirs.push({ name: e.name, path: full, type: 'dir' });
        } else {
          let size = 0;
          try { size = fs.statSync(full).size || 0; } catch {}
          files.push({ name: e.name, path: full, type: 'file', size });
        }
      }
      const cmp = (a, b2) => a.name.localeCompare(b2.name, undefined, { numeric: true, sensitivity: 'base' });
      dirs.sort(cmp);
      files.sort(cmp);
      const rawParent = path.dirname(dir);
      const isRoot = rawParent === dir;
      const parent = isRoot && (process.platform === 'win32' || drives.length > 1) ? '__drives__' : rawParent;
      const items = [...dirs, ...files.slice(0, 80)];
      return json(res, 200, {
        ...baseMeta,
        path: dir,
        parent,
        isRoot,
        isDrivesView: false,
        breadcrumbs: buildBreadcrumbs(dir),
        entries: dirs.map((d) => d.name),
        items,
        totalDirs: dirs.length,
        totalFiles: files.length,
      });
    } catch { return err(res, 400, 'Cannot read directory'); }
  }
  if (p === '/agent/dirs/mkdir' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const parentRaw = String(b.parent || '').trim();
    const name = String(b.name || '').trim();
    if (!parentRaw || parentRaw === '__drives__') return err(res, 400, 'Choose a valid drive or folder first');
    if (!name || /[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') return err(res, 400, 'Invalid folder name');
    const parentDir = path.resolve(parentRaw.replace(/^~(?=$|[\\/])/, os.homedir()));
    if (!fs.existsSync(parentDir)) return err(res, 404, 'Parent directory does not exist');
    const target = path.join(parentDir, name);
    try {
      if (!fs.existsSync(target)) fs.mkdirSync(target);
      return json(res, 200, { ok: true, path: target, name });
    } catch (e) {
      return err(res, 400, String(e?.message || 'Cannot create folder'));
    }
  }
  if (p === '/agent/dirs/native' && m === 'POST') {
    if (!desktopHooks.pickFolder) return err(res, 501, 'Native folder picker is only available in the desktop app');
    const b = (await readBody(req)) || {};
    try {
      const picked = await desktopHooks.pickFolder({ defaultPath: String(b.path || '').trim() });
      return json(res, 200, { canceled: !picked, path: picked || '' });
    } catch (e) {
      return err(res, 500, String(e?.message || e));
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Cross-platform drives, quick-access places & breadcrumbs helpers
// ---------------------------------------------------------------------------
function listSystemDrives() {
  const drives = [];
  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code++) {
      const letter = String.fromCharCode(code);
      const root = `${letter}:\\`;
      try {
        if (fs.existsSync(root)) {
          drives.push({ name: `${letter}:`, label: `${letter}:\\`, path: root, kind: 'drive' });
        }
      } catch {}
    }
    return drives;
  }
  if (process.platform === 'darwin') {
    let rootReal = '/';
    try { rootReal = fs.realpathSync('/'); } catch {}
    drives.push({ name: 'Macintosh HD', label: '/', path: '/', kind: 'system' });
    try {
      const vols = fs.readdirSync('/Volumes', { withFileTypes: true });
      for (const v of vols) {
        if (v.name.startsWith('.')) continue;
        const full = path.join('/Volumes', v.name);
        try {
          const real = fs.realpathSync(full);
          if (real === rootReal) {
            drives[0].name = v.name;
            continue;
          }
          if (fs.statSync(full).isDirectory()) {
            drives.push({ name: v.name, label: full, path: full, kind: 'volume' });
          }
        } catch {}
      }
    } catch {}
    return drives;
  }
  drives.push({ name: '/', label: '/', path: '/', kind: 'system' });
  for (const base of ['/mnt', '/media', path.join('/media', os.userInfo().username || '')]) {
    try {
      if (!fs.existsSync(base)) continue;
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(base, e.name);
        if (!drives.some((d) => d.path === full)) {
          try { if (fs.statSync(full).isDirectory()) drives.push({ name: e.name, label: full, path: full, kind: 'volume' }); } catch {}
        }
      }
    } catch {}
  }
  return drives;
}

function listQuickPlaces() {
  const home = os.homedir();
  const candidates = [
    { id: 'desktop', name: 'Desktop', nameZh: '桌面', path: path.join(home, 'Desktop') },
    { id: 'documents', name: 'Documents', nameZh: '文档', path: path.join(home, 'Documents') },
    { id: 'downloads', name: 'Downloads', nameZh: '下载', path: path.join(home, 'Downloads') },
    { id: 'home', name: 'Home', nameZh: '主目录', path: home },
  ];
  return candidates.filter((c) => {
    try { return fs.existsSync(c.path) && fs.statSync(c.path).isDirectory(); } catch { return false; }
  });
}

function buildBreadcrumbs(dir) {
  const resolved = path.resolve(dir);
  const parsed = path.parse(resolved);
  const root = parsed.root;
  const rel = resolved.slice(root.length);
  const parts = rel ? rel.split(/[\\/]+/).filter(Boolean) : [];
  const crumbs = [{ name: process.platform === 'win32' ? root.replace(/\\$/, '') : '/', path: root }];
  let acc = root;
  for (const part of parts) {
    acc = path.join(acc, part);
    crumbs.push({ name: part, path: acc });
  }
  return crumbs;
}

// ---------------------------------------------------------------------------
// App Version & Auto-Update (Tencent COS Beijing primary + GitHub Releases fallback)
// ---------------------------------------------------------------------------
function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

const updateState = {
  state: 'idle', // idle | checking | up_to_date | available | downloading | downloaded | installing | error
  currentVersion: APP_VERSION,
  latestVersion: '',
  hasUpdate: false,
  publishedAt: '',
  releaseNotes: '',
  downloadUrl: '',
  fileName: '',
  source: '',
  checkedAt: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  percent: 0,
  speedBps: 0,
  downloadedPath: '',
  error: '',
};
let updateDownloadAc = null;

function publicUpdateState() {
  return {
    state: updateState.state,
    currentVersion: APP_VERSION,
    latestVersion: updateState.latestVersion || APP_VERSION,
    hasUpdate: updateState.hasUpdate,
    publishedAt: updateState.publishedAt,
    releaseNotes: updateState.releaseNotes,
    downloadUrl: updateState.downloadUrl,
    fileName: updateState.fileName,
    source: updateState.source,
    checkedAt: updateState.checkedAt ? new Date(updateState.checkedAt).toISOString() : null,
    downloadedBytes: updateState.downloadedBytes,
    totalBytes: updateState.totalBytes,
    percent: updateState.percent,
    speedBps: updateState.speedBps,
    downloadedPath: updateState.downloadedPath,
    error: updateState.error,
    platform: process.platform,
    arch: process.arch,
    isDesktop: Boolean(process.versions.electron),
  };
}

async function fetchUpdateManifest() {
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  // 1. Primary: Tencent Cloud COS Beijing latest/version.json (fast & reliable in Mainland China)
  try {
    const r = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, {
      signal: AbortSignal.timeout(10000),
      headers: { 'cache-control': 'no-cache' },
    });
    if (r.ok) {
      const j = await r.json();
      const ver = String(j.version || j.tag || '').replace(/^v/i, '').trim();
      if (ver) {
        const downloadUrl = isWin
          ? (j.win_url || j.latest_win_url || '')
          : isMac
            ? (j.mac_url || j.latest_mac_url || '')
            : '';
        const fileName = isWin
          ? (j.win_file || `Fish.AI.Setup.${ver}.exe`)
          : isMac
            ? (j.mac_file || `Fish.AI-${ver}-arm64.dmg`)
            : '';
        return {
          version: ver,
          publishedAt: String(j.published_at || ''),
          releaseNotes: String(j.notes || j.release_notes || ''),
          downloadUrl,
          fileName,
          source: 'cos',
        };
      }
    }
  } catch {}

  // 2. Fallback: GitHub Releases API
  const r2 = await fetch(GITHUB_RELEASE_API, {
    signal: AbortSignal.timeout(12000),
    headers: { accept: 'application/vnd.github+json', 'user-agent': `FishAI/${APP_VERSION}` },
  });
  if (!r2.ok) throw new Error(`Update check failed (HTTP ${r2.status})`);
  const rel = await r2.json();
  const ver = String(rel.tag_name || '').replace(/^v/i, '').trim();
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const asset = assets.find((a) => isWin ? /\.exe$/i.test(a.name || '') : isMac ? /\.dmg$/i.test(a.name || '') : false);
  const rawUrl = asset?.browser_download_url || '';
  return {
    version: ver,
    publishedAt: String(rel.published_at || ''),
    releaseNotes: String(rel.body || '').slice(0, 1500),
    downloadUrl: rawUrl ? `${GITHUB_MIRROR_PREFIX}${rawUrl}` : '',
    fileName: asset?.name || (isWin ? `Fish.AI.Setup.${ver}.exe` : `Fish.AI-${ver}-arm64.dmg`),
    source: 'github',
  };
}

async function checkForUpdates(force = false) {
  if (updateState.state === 'downloading' || updateState.state === 'installing') {
    return publicUpdateState();
  }
  const fresh = updateState.checkedAt && (Date.now() - updateState.checkedAt) < 15 * 60 * 1000;
  if (!force && fresh && updateState.state !== 'idle' && updateState.state !== 'error') {
    return publicUpdateState();
  }
  const prevState = updateState.state;
  updateState.state = 'checking';
  updateState.error = '';
  try {
    const m = await fetchUpdateManifest();
    updateState.latestVersion = m.version || APP_VERSION;
    updateState.publishedAt = m.publishedAt || '';
    updateState.releaseNotes = m.releaseNotes || '';
    updateState.downloadUrl = m.downloadUrl || '';
    updateState.fileName = m.fileName || '';
    updateState.source = m.source || '';
    updateState.checkedAt = Date.now();
    updateState.hasUpdate = Boolean(m.version && compareSemver(m.version, APP_VERSION) > 0);
    if (
      updateState.hasUpdate &&
      prevState === 'downloaded' &&
      updateState.downloadedPath &&
      fs.existsSync(updateState.downloadedPath) &&
      path.basename(updateState.downloadedPath) === updateState.fileName
    ) {
      updateState.state = 'downloaded';
    } else {
      updateState.state = updateState.hasUpdate ? 'available' : 'up_to_date';
    }
  } catch (e) {
    updateState.state = 'error';
    updateState.error = String(e?.message || e);
  }
  return publicUpdateState();
}

async function startUpdateDownload() {
  if (updateState.state === 'downloading') return publicUpdateState();
  if (!updateState.downloadUrl || !updateState.hasUpdate) {
    await checkForUpdates(true);
  }
  if (!updateState.downloadUrl) {
    updateState.state = 'error';
    updateState.error = 'No installer available for this platform';
    return publicUpdateState();
  }

  const updDir = path.join(os.tmpdir(), 'fishai-updates');
  fs.mkdirSync(updDir, { recursive: true });
  const safeName = path.basename(updateState.fileName || (process.platform === 'win32' ? 'Fish-AI-Setup.exe' : 'Fish-AI.dmg'));
  const destPath = path.join(updDir, safeName);
  const partPath = `${destPath}.part`;

  updateState.state = 'downloading';
  updateState.error = '';
  updateState.downloadedBytes = 0;
  updateState.totalBytes = 0;
  updateState.percent = 0;
  updateState.speedBps = 0;
  updateState.downloadedPath = '';

  const ac = new AbortController();
  updateDownloadAc = ac;

  (async () => {
    let out = null;
    try {
      const r = await fetch(updateState.downloadUrl, { signal: ac.signal, redirect: 'follow' });
      if (!r.ok || !r.body) throw new Error(`Download failed (HTTP ${r.status})`);
      const total = Number(r.headers.get('content-length') || 0);
      updateState.totalBytes = total;
      out = fs.createWriteStream(partPath);
      const startedAt = Date.now();
      const reader = r.body.getReader();
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        updateState.downloadedBytes = received;
        if (total > 0) updateState.percent = Math.min(99, Math.round((received / total) * 100));
        const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        updateState.speedBps = Math.round(received / elapsedSec);
        if (!out.write(Buffer.from(value))) {
          await new Promise((resolve) => out.once('drain', resolve));
        }
      }
      await new Promise((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
        out.end();
      });
      out = null;
      if (received < 1024 * 1024) throw new Error('Downloaded installer is unexpectedly small');
      fs.renameSync(partPath, destPath);
      updateState.downloadedPath = destPath;
      updateState.percent = 100;
      updateState.state = 'downloaded';
    } catch (e) {
      try { out?.destroy(); } catch {}
      try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
      if (ac.signal.aborted) {
        updateState.state = updateState.hasUpdate ? 'available' : 'idle';
        updateState.error = '';
      } else {
        updateState.state = 'error';
        updateState.error = String(e?.message || e);
      }
    } finally {
      if (updateDownloadAc === ac) updateDownloadAc = null;
    }
  })();

  return publicUpdateState();
}

async function installDownloadedUpdate() {
  const filePath = updateState.downloadedPath;
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Installer file not found. Please download the update again.');
  }
  updateState.state = 'installing';

  if (desktopHooks.quitAndInstall) {
    setTimeout(() => {
      try { desktopHooks.quitAndInstall(filePath); } catch (e) { console.error('[Fish AI] quitAndInstall failed:', e); }
    }, 350);
    return { ok: true, mode: 'desktop', path: filePath };
  }

  // Dev server fallback: reveal/open the downloaded installer safely
  if (process.platform === 'darwin') {
    spawn('open', ['-R', filePath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('explorer.exe', [`/select,${filePath}`], { detached: true, stdio: 'ignore' }).unref();
  }
  updateState.state = 'downloaded';
  return { ok: true, mode: 'reveal', path: filePath };
}

async function handleAppUpdate(req, res, p, m, url) {
  if (process.windowsStore && p.startsWith('/app/update')) {
    if (p === '/app/update' && m === 'GET') {
      return json(res, 200, {
        ...publicUpdateState(),
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        hasUpdate: false,
        managedByStore: true,
        state: 'up_to_date',
        error: '',
      });
    }
    return err(res, 400, 'Updates are managed by Microsoft Store');
  }
  if (p === '/app/update' && m === 'GET') {
    const refresh = url?.searchParams?.get('refresh') === '1';
    const check = url?.searchParams?.get('check') === '1' || refresh;
    if (check) return json(res, 200, await checkForUpdates(refresh));
    return json(res, 200, publicUpdateState());
  }
  if (p === '/app/update/download' && m === 'POST') {
    return json(res, 200, await startUpdateDownload());
  }
  if (p === '/app/update/cancel' && m === 'POST') {
    try { updateDownloadAc?.abort(); } catch {}
    updateDownloadAc = null;
    updateState.state = updateState.hasUpdate ? 'available' : 'idle';
    updateState.error = '';
    return json(res, 200, publicUpdateState());
  }
  if (p === '/app/update/install' && m === 'POST') {
    try {
      return json(res, 200, await installDownloadedUpdate());
    } catch (e) {
      updateState.state = 'error';
      updateState.error = String(e?.message || e);
      return err(res, 400, updateState.error);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Customize: global profile & style + user-defined custom skills (data/customize.json)
// ---------------------------------------------------------------------------
const clipStr = (v, n) => String(v ?? '').trim().slice(0, n);
const publicSkill = (s) => ({
  id: s.id, name: s.name, description: s.description || '', instructions: s.instructions,
  enabled: s.enabled !== false, created_at: s.created_at, updated_at: s.updated_at,
});
const customizeOut = () => {
  const cz = getCustomize();
  return { profile: { ...cz.profile }, skills: cz.skills.map(publicSkill) };
};

async function handleCustomize(req, res, p, m) {
  const cz = getCustomize();
  const framesMatch = p.match(/^\/uploads\/([^/]+)\/frames$/);
  if (framesMatch && m === 'POST') {
    const fileUuid = decodeURIComponent(framesMatch[1]);
    const b = (await readBody(req)) || {};
    try {
      return json(res, 200, saveUploadFrames(fileUuid, b));
    } catch (e) {
      return err(res, 404, String(e?.message || e));
    }
  }
  if (p === '/commands' && m === 'GET') return json(res, 200, listAvailableCommands());
  const costMatch = p.match(/^\/conversations\/([^/]+)\/costs$/);
  if (costMatch && m === 'GET') {
    return json(res, 200, getConversationCosts(decodeURIComponent(costMatch[1])));
  }
  if (p === '/customize' && m === 'GET') return json(res, 200, customizeOut());
  if (p === '/customize' && m === 'PUT') {
    const b = (await readBody(req)) || {};
    if (typeof b.displayName === 'string') cz.profile.displayName = clipStr(b.displayName, 200);
    if (typeof b.about === 'string') cz.profile.about = clipStr(b.about, 4000);
    if (typeof b.tone === 'string') cz.profile.tone = clipStr(b.tone, 4000);
    saveCustomize();
    return json(res, 200, customizeOut());
  }
  if (p === '/customize/skills' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const name = clipStr(b.name, 120);
    const instructions = clipStr(b.instructions, 8000);
    if (!name) return err(res, 400, 'Skill name is required');
    if (!instructions) return err(res, 400, 'Skill instructions are required');
    const now = nowIso();
    const skill = {
      id: uid(), name, description: clipStr(b.description, 400), instructions,
      enabled: b.enabled !== false, created_at: now, updated_at: now,
    };
    cz.skills.push(skill);
    saveCustomize();
    return json(res, 200, customizeOut());
  }
  const skillRoute = p.match(/^\/customize\/skills\/([^/]+)$/);
  if (skillRoute && m === 'PUT') {
    const sk = cz.skills.find((x) => x.id === skillRoute[1]);
    if (!sk) return err(res, 404, 'Skill not found');
    const b = (await readBody(req)) || {};
    if (typeof b.name === 'string') {
      const name = clipStr(b.name, 120);
      if (!name) return err(res, 400, 'Skill name is required');
      sk.name = name;
    }
    if (typeof b.description === 'string') sk.description = clipStr(b.description, 400);
    if (typeof b.instructions === 'string') {
      const instructions = clipStr(b.instructions, 8000);
      if (!instructions) return err(res, 400, 'Skill instructions are required');
      sk.instructions = instructions;
    }
    if (typeof b.enabled === 'boolean') sk.enabled = b.enabled;
    sk.updated_at = nowIso();
    saveCustomize();
    return json(res, 200, customizeOut());
  }
  if (skillRoute && m === 'DELETE') {
    cz.skills = cz.skills.filter((x) => x.id !== skillRoute[1]);
    saveCustomize();
    return json(res, 200, customizeOut());
  }
  return false;
}

// ---------------------------------------------------------------------------
// Quick Ask Spotlight & Region Screenshot APIs
// ---------------------------------------------------------------------------
let pendingQuickScreenshot = null;
export function setPendingQuickScreenshot(uploadInfo) {
  pendingQuickScreenshot = uploadInfo || null;
}

function parseDataUrlImage(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return null;
  const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  const buffer = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length || buffer.length > 25 * 1024 * 1024) return null;
  const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : mimeType.includes('gif') ? 'gif' : 'jpg';
  return { mimeType, buffer, ext };
}

async function handleQuick(req, res, p, m) {
  if (!p.startsWith('/quick')) return false;
  if (p === '/quick/info' && m === 'GET') {
    const pending = pendingQuickScreenshot;
    pendingQuickScreenshot = null;
    const ls = getLocalSettings();
    return json(res, 200, {
      isDesktop: Boolean(process.versions.electron),
      platform: process.platform,
      language: ls.language === 'en' ? 'en' : 'zh',
      theme: ls.theme === 'default' ? 'default' : 'christmas',
      hasScreenshot: Boolean(desktopHooks.captureRegion),
      hasMainHandoff: Boolean(desktopHooks.openConversationInMain),
      shortcuts: desktopHooks.getQuickShortcuts ? desktopHooks.getQuickShortcuts() : {
        quickAsk: process.platform === 'darwin' ? 'Option+Space' : 'Alt+Space',
        screenshotAsk: process.platform === 'darwin' ? 'Option+Shift+S' : 'Alt+Shift+S',
      },
      pendingImage: pending,
      catalog: getModelCatalogPayload(),
    });
  }
  if (p === '/quick/capture' && m === 'POST') {
    if (!desktopHooks.captureRegion) {
      return json(res, 200, { ok: false, unsupported: true, error: 'Screen capture is available in the Fish AI desktop app. You can paste an image with Ctrl/Cmd+V.' });
    }
    try {
      const result = await desktopHooks.captureRegion();
      if (!result || result.canceled) return json(res, 200, { ok: false, canceled: true });
      if (result.error) return json(res, 200, { ok: false, error: String(result.error) });
      const buf = Buffer.isBuffer(result.buffer) ? result.buffer : (result.dataUrl ? parseDataUrlImage(result.dataUrl)?.buffer : null);
      if (!buf || !buf.length) return json(res, 200, { ok: false, error: 'No image captured' });
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const info = saveBufferAsUpload({ buffer: buf, fileName: `screenshot-${ts}.png`, mimeType: 'image/png' });
      return json(res, 200, { ok: true, image: info });
    } catch (e) {
      return json(res, 200, { ok: false, error: String(e?.message || e) });
    }
  }
  if (p === '/quick/upload-image' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const parsed = parseDataUrlImage(b.dataUrl);
    if (!parsed) return err(res, 400, 'Invalid image dataUrl');
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const name = String(b.fileName || '').trim() || `paste-${ts}.${parsed.ext}`;
      const info = saveBufferAsUpload({ buffer: parsed.buffer, fileName: name, mimeType: parsed.mimeType });
      return json(res, 200, { ok: true, image: info });
    } catch (e) {
      return err(res, 400, String(e?.message || e));
    }
  }
  if (p === '/quick/snip-source' && m === 'GET') {
    const src = desktopHooks.getSnipSource ? desktopHooks.getSnipSource() : null;
    if (!src) return err(res, 404, 'No active snip session');
    return json(res, 200, src);
  }
  if (p === '/quick/snip-complete' && m === 'POST') {
    const b = (await readBody(req)) || {};
    if (desktopHooks.resolveSnip) {
      desktopHooks.resolveSnip(b.canceled ? { canceled: true } : { dataUrl: b.dataUrl || null });
    }
    return json(res, 200, { ok: true });
  }
  if (p === '/quick/ask' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    await runQuickAskTurn({
      prompt: b.prompt || '',
      imageIds: Array.isArray(b.imageIds) ? b.imageIds : [],
      model: b.model || null,
      convId: b.convId || null,
      res,
      signal: ac.signal,
    });
    return true;
  }
  if (p === '/quick/open-main' && m === 'POST') {
    const b = (await readBody(req)) || {};
    const convId = String(b.convId || '').trim();
    if (desktopHooks.openConversationInMain) {
      desktopHooks.openConversationInMain(convId);
      return json(res, 200, { ok: true, mode: 'desktop' });
    }
    return json(res, 200, { ok: true, mode: 'web', url: convId ? `/chat/${encodeURIComponent(convId)}` : '/new' });
  }
  if (p === '/quick/hide' && m === 'POST') {
    desktopHooks.hideQuickWindow?.();
    return json(res, 200, { ok: true });
  }
  if (p === '/quick/open' && m === 'POST') {
    const b = (await readBody(req)) || {};
    if (desktopHooks.openQuickWindow) {
      desktopHooks.openQuickWindow({ capture: Boolean(b.capture) });
      return json(res, 200, { ok: true, mode: 'desktop' });
    }
    return json(res, 200, { ok: true, mode: 'web', url: '/_local/quick.html' });
  }
  return false;
}

const bubbleClients = new Set();
let lastBubblePayload = null;
let bubblePrefix = '';

function broadcastBubble(payload) {
  desktopHooks.pushSpeechBubbleEvent?.(payload);
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const write of bubbleClients) write(frame);
}

function clearBubble() {
  lastBubblePayload = null;
  bubblePrefix = '';
  broadcastBubble({ type: 'hide' });
}

function subscribeBubble(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  function write(frame) {
    if (res.destroyed || res.writableEnded) return cleanup();
    try { res.write(frame); } catch { cleanup(); }
  }
  function cleanup() {
    clearInterval(heartbeat);
    bubbleClients.delete(write);
  }
  const heartbeat = setInterval(() => write(': ping\n\n'), 20000);
  bubbleClients.add(write);
  res.once('close', cleanup);
  res.once('error', cleanup);
  // Only replays need the prefix. Live listeners already have the earlier chunks.
  const replay = lastBubblePayload?.append ? { ...lastBubblePayload, prefix: bubblePrefix } : lastBubblePayload;
  write(replay ? `data: ${JSON.stringify(replay)}\n\n` : ': connected\n\n');
}

async function handleDesktop(req, res, p, m, url) {
  if (!p.startsWith('/desktop')) return false;
  if (p === '/desktop/status' && m === 'GET') return json(res, 200, await desktopAgent.getStatus());
  if (p === '/desktop/displays' && m === 'GET') {
    return json(res, 200, { ok: true, displays: (await desktopHooks.getDisplays?.()) || [] });
  }
  if (p === '/desktop/events' && m === 'GET') {
    desktopAgent.addEventClient(res);
    return true;
  }
  if (p === '/desktop/overlay-stream' && m === 'GET') {
    desktopAgent.addOverlayClient(res);
    return true;
  }
  if (p === '/desktop/bubble-stream' && m === 'GET') {
    subscribeBubble(res);
    return true;
  }
  if (m !== 'POST') return false;
  const b = (await readBody(req)) || {};
  try {
    if (p === '/desktop/bubble') {
      if (b.action === 'show') {
        bubblePrefix = b.append && lastBubblePayload ? bubblePrefix + lastBubblePayload.text : '';
        lastBubblePayload = { type: 'show', text: String(b.text || ''), append: Boolean(b.append), id: Date.now() };
        await desktopHooks.showSpeechBubble?.();
        broadcastBubble(lastBubblePayload);
      } else if (b.action === 'resize') {
        desktopHooks.resizeSpeechBubble?.(Number(b.height) || 84);
      } else if (b.action === 'hide' || b.action === 'disable') {
        clearBubble();
        desktopHooks.hideSpeechBubble?.();
        if (b.action === 'disable') desktopAgent.broadcastEvent({ type: 'bubble_disabled' });
      } else {
        return err(res, 400, 'Unknown bubble action');
      }
      return json(res, 200, { ok: true });
    }
    if (p === '/desktop/config') return json(res, 200, desktopAgent.setConfig(b));
    if (p === '/desktop/open-window') {
      if (desktopHooks.openDesktopAgentWindow) {
        await desktopHooks.openDesktopAgentWindow();
        return json(res, 200, { ok: true, mode: 'desktop' });
      }
      return json(res, 200, { ok: true, mode: 'web', url: '/_local/desktop-agent.html' });
    }
    if (p === '/desktop/hide-window') {
      if (lastBubblePayload) clearBubble();
      desktopHooks.hideDesktopAgentWindow?.();
      return json(res, 200, { ok: true });
    }
    if (p === '/desktop/set-window-collapsed') {
      const collapsed = Boolean(b.collapsed);
      desktopHooks.setDesktopAgentCollapsed?.(collapsed);
      return json(res, 200, { ok: true, collapsed });
    }
    if (p === '/desktop/move-window') {
      desktopHooks.moveDesktopAgentWindow?.({ dx: Number(b.dx) || 0, dy: Number(b.dy) || 0 });
      return json(res, 200, { ok: true });
    }
    if (p === '/desktop/minimize-main') {
      await desktopHooks.minimizeMainWindow?.();
      return json(res, 200, { ok: true });
    }
    if (p === '/desktop/prefetch') {
      Promise.resolve().then(() => desktopAgent.prefetchScreen?.({ displayId: b.displayId ?? null })).catch(() => {});
      return json(res, 200, { ok: true });
    }
    if (p === '/desktop/start') {
      if (lastBubblePayload) {
        clearBubble();
        desktopHooks.hideSpeechBubble?.();
      }
      return json(res, 200, await desktopAgent.startTask(b));
    }
    if (p === '/desktop/stop') return json(res, 200, await desktopAgent.stopTask(b.reason || 'user'));
    if (p === '/desktop/clear-history') return json(res, 200, desktopAgent.clearHistory());
    if (p === '/desktop/test-cursor') return json(res, 200, await desktopAgent.testCursor(b));
    if (p === '/desktop/clear-overlay') return json(res, 200, desktopAgent.clearOverlay(b));
  } catch (e) {
    return json(res, 400, { ok: false, error: String(e?.message || e) });
  }
  return false;
}

const VOICE_MAX_BYTES = 25 * 1024 * 1024;
const VOICE_EXTENSIONS = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
};

function wavPcm16Rms(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 48 || buf.toString('ascii', 0, 4) !== 'RIFF') return 0;
  let sum = 0, n = 0;
  for (let i = 44; i + 1 < buf.length; i += 2) {
    const s = buf.readInt16LE(i) / 32768;
    sum += s * s;
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

// Keep recognition warm across desktop task stops. NativeBridge owns exit cleanup.
let appleSpeechBridge;
async function transcribeWithAppleSpeech(audioBuf, language) {
  if (process.platform !== 'darwin') return null;
  appleSpeechBridge ??= new NativeBridge();
  if (!appleSpeechBridge.isAvailable()) return null;

  const locale = /^en(?:-US)?$/i.test(language) ? 'en-US' : 'zh-CN';
  const wavPath = path.join(os.tmpdir(), 'fish-asr-' + crypto.randomUUID() + '.wav');
  try {
    await fs.promises.writeFile(wavPath, audioBuf, { mode: 0o600 });
    const r = await appleSpeechBridge.transcribe({ wavPath, locale, timeoutMs: 3500 });
    if (r?.ok !== true) {
      console.log(`[voice] apple-speech fallback: ${r?.error || 'not_ok'}`);
      return null;
    }
    const text = String(r.text || '').trim();
    // If Apple Speech returned empty on clearly audible speech, fall back to cloud STT!
    const rmsVal = wavPcm16Rms(audioBuf);
    if (!text && rmsVal >= 0.025) {
      console.log(`[voice] apple-speech empty on audible clip (rms=${rmsVal.toFixed(3)}), falling back to cloud`);
      return null;
    }
    return {
      ok: true, text,
      model: 'apple-speech', engine: 'apple-speech', locale: r.locale,
    };
  } catch (e) {
    console.log(`[voice] apple-speech error: ${e?.message || e}`);
    return null;
  } finally {
    await fs.promises.unlink(wavPath).catch(() => {});
  }
}

async function handleVoice(req, res, p, m, url) {
  if (p !== '/voice/transcribe' || m !== 'POST') return false;

  const tooLarge = () => {
    req.resume();
    return json(res, 413, { ok: false, error: 'Audio file exceeds 25 MB limit' });
  };
  if (Number(req.headers['content-length']) > VOICE_MAX_BYTES) return tooLarge();
  const chunks = [];
  let size = 0;
  // Keep the socket open for the 413 response when a chunked upload exceeds the limit.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > VOICE_MAX_BYTES) return tooLarge();
    chunks.push(chunk);
  }

  let audioBuf = Buffer.concat(chunks, size);
  let options = Object.fromEntries(url.searchParams);
  let mimeType = req.headers['content-type'] || 'application/octet-stream';
  if (size && /^application\/json\b/i.test(mimeType)) {
    let body;
    try {
      body = JSON.parse(audioBuf.toString('utf8'));
    } catch {
      return json(res, 400, { ok: false, error: 'Invalid JSON body' });
    }
    audioBuf = Buffer.from(typeof body?.audioBase64 === 'string' ? body.audioBase64 : '', 'base64');
    mimeType = body?.mimeType || 'audio/webm';
    if (audioBuf.length) options = { ...options, ...body };
  }
  if (!audioBuf.length) return json(res, 400, { ok: false, error: 'Empty audio recording' });

  const cleanMime = String(mimeType).split(';', 1)[0].trim().toLowerCase();
  const language = String(options.language || '').trim();
  const engine = String(options.engine || 'auto').trim().toLowerCase();
  if (engine !== 'cloud' && process.platform === 'darwin' && cleanMime === 'audio/wav') {
    const t0 = Date.now();
    const localRes = await transcribeWithAppleSpeech(audioBuf, language);
    if (localRes?.ok) {
      const latencyMs = Date.now() - t0;
      console.log(`[voice] apple-speech ${latencyMs}ms bytes=${audioBuf.length} text=${JSON.stringify(localRes.text)}`);
      return json(res, 200, { ...localRes, latencyMs });
    }
    if (engine === 'apple') return json(res, 503, { ok: false, error: 'Apple Speech unavailable' });
  }

  const cfg = getConfig();
  if (!cfg.token) return json(res, 400, { ok: false, error: 'API Key not configured' });
  const filename = String(options.fileName || options.filename || '').trim()
    || `recording.${VOICE_EXTENSIONS[cleanMime] || 'webm'}`;
  const model = String(options.model || '').trim() || 'gpt-4o-transcribe';
  const prompt = typeof options.prompt === 'string' ? options.prompt.trim() : '';
  const form = new FormData();
  form.append('file', new Blob([audioBuf], { type: cleanMime }), filename);
  form.append('model', model);
  if (prompt) form.append('prompt', prompt);
  if (language) form.append('language', language);

  try {
    const t0 = Date.now();
    const upstreamRes = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: upstreamClientHeaders(cfg),
      redirect: 'error',
      body: form,
      signal: AbortSignal.timeout(60000),
    });
    const raw = (await upstreamRes.text()).trim();
    // A plain-text transcript can itself be a valid JSON number or literal.
    let data = { text: raw };
    if (raw.startsWith('{')) {
      try { data = JSON.parse(raw); } catch {}
    }
    if (!upstreamRes.ok) {
      const errMsg = data.error?.message || data.message || (typeof data.error === 'string' && data.error)
        || raw || `HTTP ${upstreamRes.status}`;
      console.log(`[voice] cloud ${model} FAIL ${upstreamRes.status} (${Date.now() - t0}ms): ${errMsg}`);
      return json(res, upstreamRes.status || 502, { ok: false, error: String(errMsg) });
    }
    const text = String(data.text || '').trim();
    console.log(`[voice] cloud ${model} ${Date.now() - t0}ms bytes=${audioBuf.length} text=${JSON.stringify(text)}`);
    return json(res, 200, { ok: true, text, model });
  } catch (e) {
    console.log(`[voice] cloud ${model} ERROR: ${e?.message || e}`);
    return json(res, 502, { ok: false, error: String(e?.message || e) });
  }
}

// ---------------------------------------------------------------------------
// Entry point. Returns true when handled.
// ---------------------------------------------------------------------------
export async function handleLocal(req, res, url, origins) {
  const p = url.pathname.replace(/^\/_local\/api/, '');
  const m = req.method;
  const hostOk = origins.hosts.has(String(req.headers.host || '').toLowerCase());
  const origin = req.headers.origin;
  const originOk = !origin || origins.origins.has(origin);
  // EventSource (GET SSE streams) cannot send custom headers, so host+origin check guards GET; POST/PUT/DELETE also require x-local-app: 1.
  const customOk = m === 'GET' ? true : req.headers['x-local-app'] === '1';
  if (!hostOk || !originOk || !customOk) return err(res, 403, 'Forbidden'), true;

  for (const h of [handleSettings, handleQuick, handleDesktop, handleVisualCanvas, handleVoice, handleAppUpdate, handleDesign, handleAgent, handleCustomize]) {
    const r = await h(req, res, p, m, url);
    if (r !== false) return true;
  }
  return err(res, 404, 'Unknown endpoint'), true;
}
