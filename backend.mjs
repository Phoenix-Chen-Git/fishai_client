// Local stand-in for claude.ai's backend, wired to your Anthropic-compatible / unified relay API (.env).
// Features:
//  - Hot-reloads .env on change
//  - Native claude.ai model selector + Effort + More models (matches fishapi.kdns.fr unified relay)
//  - Live Artifacts streaming (`artifacts` tool -> local /_artifact_sandbox preview)
//  - File & Image uploads (`/api/:org/upload`, `/convert_document`, multimodal `/v1/messages`)
//  - Live Web Search & Web Fetch (`web_search` via Bing RSS + `web_fetch`, native UI result cards)
//  - Thinking blocks streaming, retry_completion, and real AbortController stop_response
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(ROOT, '.env');
const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(ROOT, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const UPLOAD_INDEX_PATH = path.join(UPLOADS_DIR, 'index.json');
const STORE = path.join(DATA_DIR, 'conversations.json');
const PROJECTS_STORE = path.join(DATA_DIR, 'projects.json');
const STATE_STORE = path.join(DATA_DIR, 'selector-state.json');
const SETTINGS_STORE = path.join(DATA_DIR, 'settings.json');
const LOCAL_SETTINGS_STORE = path.join(DATA_DIR, 'local-settings.json');

// ---- app settings: API key profiles, author contact, agent defaults, plan tier (data/local-settings.json, chmod 600) ----
const localSettings = { profiles: [], activeId: null, authorEmail: '', plan: 'free', language: 'zh', theme: 'christmas', agent: { workspace: '', autoRun: false } };
try { Object.assign(localSettings, JSON.parse(fs.readFileSync(LOCAL_SETTINGS_STORE, 'utf8'))); } catch {}
localSettings.plan = localSettings.plan === 'paid' ? 'paid' : 'free';
localSettings.language = localSettings.language === 'en' ? 'en' : 'zh';
localSettings.theme = localSettings.theme === 'default' ? 'default' : 'christmas';
// Normalize + migrate agent settings to Work Projects: a legacy single `workspace` string
// seeds one "Default workspace" project so existing installs keep working unchanged.
localSettings.agent = { workspace: '', autoRun: false, goalMaxTurns: 45, projects: [], activeProjectId: null, ...(localSettings.agent || {}) };
localSettings.agent.goalMaxTurns = Math.max(5, Math.min(200, Math.round(Number(localSettings.agent.goalMaxTurns) || 45)));
export function getGoalMaxTurns() {
  const n = Number(localSettings.agent?.goalMaxTurns);
  return Number.isFinite(n) ? Math.max(5, Math.min(200, Math.round(n))) : 45;
}
if (!Array.isArray(localSettings.agent.projects)) localSettings.agent.projects = [];
if (!localSettings.agent.projects.length && String(localSettings.agent.workspace || '').trim()) {
  const seeded = {
    id: crypto.randomUUID(),
    name: 'Default workspace',
    path: String(localSettings.agent.workspace).trim(),
    created_at: new Date().toISOString(),
  };
  localSettings.agent.projects.push(seeded);
  if (!localSettings.agent.activeProjectId) localSettings.agent.activeProjectId = seeded.id;
}
if (localSettings.agent.activeProjectId && !localSettings.agent.projects.some((p) => p.id === localSettings.agent.activeProjectId)) {
  localSettings.agent.activeProjectId = localSettings.agent.projects[0]?.id || null;
}
export const getLocalSettings = () => localSettings;
const PRO_THRESHOLD_RMB = 100;
const USD_TO_RMB_RATE = 7.2;
const PLAN_CACHE_TTL_MS = 5 * 60 * 1000;
const verifiedPlanCache = new Map(); // keyHash -> planInfo
const planRefreshInFlight = new Map();

function planKeyHash(cfg) {
  return crypto.createHash('sha256').update(`${cfg?.baseUrl || ''}|${cfg?.token || ''}`).digest('hex').slice(0, 16);
}

function evaluateBalanceForPlan(data) {
  const d = data && typeof data === 'object' ? data : {};
  const billingMode = String(d.billing_mode || 'prepaid').toLowerCase();
  const currency = String(d.currency || 'USD').toUpperCase();

  // Prefer authoritative `membership` object returned directly by the relay (/v1/balance)
  const mem = d.membership && typeof d.membership === 'object' ? d.membership : null;
  if (mem && (typeof mem.tier === 'string' || typeof mem.plan === 'string' || Number.isFinite(mem.max_subagents))) {
    const rate = (typeof mem.usd_cny === 'number' && Number.isFinite(mem.usd_cny) && mem.usd_cny > 0)
      ? mem.usd_cny
      : USD_TO_RMB_RATE;
    const thresholdRmb = (typeof mem.threshold_cny === 'number' && Number.isFinite(mem.threshold_cny) && mem.threshold_cny > 0)
      ? mem.threshold_cny
      : PRO_THRESHOLD_RMB;
    const tierStr = String(mem.tier || '').toLowerCase();
    const planStr = String(mem.plan || '').toLowerCase();
    const isPro = billingMode === 'unlimited'
      || tierStr === 'pro'
      || tierStr === 'paid'
      || planStr === 'paid'
      || planStr === 'pro';
    const rawMax = Number(mem.max_subagents);
    const maxSubagents = (Number.isFinite(rawMax) && rawMax >= 1)
      ? Math.max(1, Math.min(20, Math.round(rawMax)))
      : (isPro ? 5 : 2);

    const hasCnyParts = Number.isFinite(mem.balance_cny) || Number.isFinite(mem.lifetime_spent_cny);
    const rawUsd = Number.isFinite(d.credit_limit_usd)
      ? d.credit_limit_usd
      : Number.isFinite(d.credit_limit)
        ? d.credit_limit
        : (Number(d.balance_usd ?? d.balance ?? 0) + Number(d.total_spent_usd ?? d.total_spent ?? 0));
    const totalRechargedUsd = Math.max(0, Number.isFinite(rawUsd) ? rawUsd : 0);
    const totalRechargedRmb = hasCnyParts
      ? Math.max(0, Number(mem.balance_cny || 0) + Number(mem.lifetime_spent_cny || 0))
      : totalRechargedUsd * rate;

    return {
      plan: isPro ? 'paid' : 'free',
      tier: tierStr || (isPro ? 'pro' : 'standard'),
      maxSubagents,
      totalRechargedRmb: Math.round(totalRechargedRmb * 100) / 100,
      totalRechargedUsd: Math.round(totalRechargedUsd * 100) / 100,
      thresholdRmb,
      usdToRmbRate: rate,
      billingMode,
      qualifiedBy: Array.isArray(mem.qualified_by) ? mem.qualified_by.map(String) : [],
      source: 'membership',
      verified: true,
      fetchedAt: Date.now(),
    };
  }

  let totalRechargedUsd = null;
  let totalRechargedRmb = 0;

  // Fallback for relays without `membership`: explicit RMB/CNY fields, or USD * fallback rate
  const explicitRmb = [d.total_topup_cny, d.recharged_cny, d.total_recharged_rmb, d.total_recharged_cny, d.credit_limit_cny]
    .find((v) => typeof v === 'number' && Number.isFinite(v));
  if (explicitRmb !== undefined) {
    totalRechargedRmb = explicitRmb;
    totalRechargedUsd = explicitRmb / USD_TO_RMB_RATE;
  } else if (currency === 'CNY' || currency === 'RMB') {
    const rawCny = Number.isFinite(d.credit_limit)
      ? d.credit_limit
      : (Number(d.balance || 0) + Number(d.total_spent || 0));
    totalRechargedRmb = Math.max(0, rawCny);
    totalRechargedUsd = totalRechargedRmb / USD_TO_RMB_RATE;
  } else {
    const rawUsd = Number.isFinite(d.credit_limit_usd)
      ? d.credit_limit_usd
      : Number.isFinite(d.credit_limit)
        ? d.credit_limit
        : (Number(d.balance_usd ?? d.balance ?? 0) + Number(d.total_spent_usd ?? d.total_spent ?? 0));
    totalRechargedUsd = Math.max(0, rawUsd);
    totalRechargedRmb = totalRechargedUsd * USD_TO_RMB_RATE;
  }

  const isPro = billingMode === 'unlimited' || totalRechargedRmb > PRO_THRESHOLD_RMB;
  return {
    plan: isPro ? 'paid' : 'free',
    tier: isPro ? 'pro' : 'standard',
    maxSubagents: isPro ? 5 : 2,
    totalRechargedRmb: Math.round(totalRechargedRmb * 100) / 100,
    totalRechargedUsd: totalRechargedUsd !== null ? Math.round(totalRechargedUsd * 100) / 100 : null,
    thresholdRmb: PRO_THRESHOLD_RMB,
    usdToRmbRate: USD_TO_RMB_RATE,
    billingMode,
    qualifiedBy: [],
    source: 'balance_fallback',
    verified: true,
    fetchedAt: Date.now(),
  };
}

export function updateVerifiedPlanFromBalance(cfg, data) {
  if (!cfg?.token) {
    return { plan: 'free', maxSubagents: 2, totalRechargedRmb: 0, totalRechargedUsd: 0, thresholdRmb: PRO_THRESHOLD_RMB, usdToRmbRate: USD_TO_RMB_RATE, billingMode: 'unknown', verified: false, fetchedAt: Date.now() };
  }
  const info = evaluateBalanceForPlan(data);
  verifiedPlanCache.set(planKeyHash(cfg), info);
  return info;
}

export async function refreshVerifiedPlan(cfg = getConfig(), { force = false } = {}) {
  const fallback = { plan: 'free', maxSubagents: 2, totalRechargedRmb: 0, totalRechargedUsd: 0, thresholdRmb: PRO_THRESHOLD_RMB, usdToRmbRate: USD_TO_RMB_RATE, billingMode: 'unknown', verified: false, fetchedAt: 0 };
  if (!cfg?.token || !cfg?.baseUrl) return fallback;
  const k = planKeyHash(cfg);
  const cached = verifiedPlanCache.get(k);
  if (!force && cached && Date.now() - cached.fetchedAt < PLAN_CACHE_TTL_MS) return cached;
  if (!force && planRefreshInFlight.has(k)) return planRefreshInFlight.get(k);

  const p = (async () => {
    try {
      const r = await fetch(cfg.baseUrl.replace(/\/$/, '') + '/v1/balance', {
        method: 'GET',
        headers: { authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return cached || fallback;
      const j = await r.json().catch(() => null);
      if (!j || typeof j !== 'object') return cached || fallback;
      return updateVerifiedPlanFromBalance(cfg, j);
    } catch {
      return cached || fallback;
    } finally {
      planRefreshInFlight.delete(k);
    }
  })();
  planRefreshInFlight.set(k, p);
  return p;
}

export function getPlanInfo() {
  const cfg = getConfig();
  if (!cfg?.token) {
    return { plan: 'free', maxSubagents: 2, totalRechargedRmb: 0, totalRechargedUsd: 0, thresholdRmb: PRO_THRESHOLD_RMB, usdToRmbRate: USD_TO_RMB_RATE, billingMode: 'unknown', verified: false, fetchedAt: 0 };
  }
  const k = planKeyHash(cfg);
  const cached = verifiedPlanCache.get(k);
  if (cached) {
    if (Date.now() - cached.fetchedAt >= PLAN_CACHE_TTL_MS && !planRefreshInFlight.has(k)) {
      refreshVerifiedPlan(cfg).catch(() => {});
    }
    return cached;
  }
  // Kick off background verification; default safely to Standard (max 2) until balance verifies > ¥100 RMB
  refreshVerifiedPlan(cfg).catch(() => {});
  return { plan: 'free', maxSubagents: 2, totalRechargedRmb: 0, totalRechargedUsd: 0, thresholdRmb: PRO_THRESHOLD_RMB, usdToRmbRate: USD_TO_RMB_RATE, billingMode: 'unknown', verified: false, fetchedAt: 0 };
}
export const saveLocalSettings = () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_SETTINGS_STORE, JSON.stringify(localSettings, null, 2), { mode: 0o600 });
  try { fs.chmodSync(LOCAL_SETTINGS_STORE, 0o600); } catch {}
};

// ---- user customization: profile (name/about/tone) + custom skills (data/customize.json, chmod 600) ----
const CUSTOMIZE_STORE = path.join(DATA_DIR, 'customize.json');
const customize = { profile: { displayName: '', about: '', tone: '' }, skills: [] };
try {
  const saved = JSON.parse(fs.readFileSync(CUSTOMIZE_STORE, 'utf8'));
  if (saved && typeof saved === 'object') {
    if (saved.profile && typeof saved.profile === 'object') Object.assign(customize.profile, saved.profile);
    if (Array.isArray(saved.skills)) customize.skills = saved.skills;
  }
} catch {}
export const getCustomize = () => customize;
export const saveCustomize = () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CUSTOMIZE_STORE, JSON.stringify(customize, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CUSTOMIZE_STORE, 0o600); } catch {}
};

// ---- Native Claude Agent SDK Slash Commands + Chat/Work Commands ----
const NATIVE_SDK_PASSTHROUGH_CMDS = new Set([
  'goal', 'compact', 'verify', 'code-review', 'simplify', 'deep-research',
  'security-review', 'debug', 'init', 'context', 'recap', 'loop', 'batch', 'doctor',
]);

export const BUILTIN_SLASH_COMMANDS = [
  {
    cmd: 'goal',
    labelZh: '原生 Goal 目标闭环',
    labelEn: 'Native Goal Mode',
    descZh: '直接调用内置原生 /goal 闭环引擎，持续执行直到条件满足（上限可在设置自定义，默认 45 轮）',
    descEn: 'Native /goal loop engine — keeps working until condition is met (max turns customizable, default 45)',
    argsHintZh: '[--max N] <目标条件>',
    argsHintEn: '[--max N] <condition>',
    modes: ['work', 'chat', 'design'],
    nativeSdk: true,
  },
  {
    cmd: 'plan',
    labelZh: '原生 Plan 规划模式',
    labelEn: 'Native Plan Mode (SDK)',
    descZh: '工作模式下启用 SDK 原生 permissionMode: plan 只读调研并给出方案，确认后再动手',
    descEn: 'Enables native SDK permissionMode: plan for read-only research & planning before editing',
    argsHintZh: '<任务需求>',
    argsHintEn: '<task>',
    modes: ['work', 'chat', 'design'],
    nativeSdk: true,
  },
  {
    cmd: 'verify',
    labelZh: '原生端到端验证',
    labelEn: 'Native /verify (SDK)',
    descZh: '调用 SDK 原生 /verify，实际运行并观测修改后的真实效果，不只跑静态检查',
    descEn: 'Native SDK /verify — exercise your change end-to-end and observe real runtime behavior',
    argsHintZh: '[验证范围]',
    argsHintEn: '[scope]',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'code-review',
    labelZh: '原生代码审查',
    labelEn: 'Native /code-review (SDK)',
    descZh: '调用 SDK 原生 /code-review，审查当前 git diff 或指定文件的 Bug、规则违背与隐患',
    descEn: 'Native SDK /code-review — review current diff or target path for correctness bugs',
    argsHintZh: '[路径或分支]',
    argsHintEn: '[path or branch]',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'simplify',
    labelZh: '原生代码精简优化',
    labelEn: 'Native /simplify (SDK)',
    descZh: '调用 SDK 原生 /simplify，在不改变行为的前提下清理、精简并重构近期改动',
    descEn: 'Native SDK /simplify — clean up and simplify changed code without changing behavior',
    argsHintZh: '[范围]',
    argsHintEn: '[scope]',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'deep-research',
    labelZh: '原生深度研究',
    labelEn: 'Native /deep-research (SDK)',
    descZh: '调用 SDK 原生深度研究工作流，多路检索、交叉核验并输出带来源引用的报告',
    descEn: 'Native SDK /deep-research — fan-out searches, verify claims, and synthesize a cited report',
    argsHintZh: '<研究主题>',
    argsHintEn: '<topic>',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'security-review',
    labelZh: '原生安全审计',
    labelEn: 'Native /security-review (SDK)',
    descZh: '调用 SDK 原生 /security-review，对当前分支改动做完整安全审查',
    descEn: 'Native SDK /security-review — security audit of pending changes on the current branch',
    argsHintZh: '',
    argsHintEn: '',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'debug',
    labelZh: '原生调试排错',
    labelEn: 'Native /debug (SDK)',
    descZh: '调用 SDK 原生 /debug 定位复杂故障与运行异常',
    descEn: 'Native SDK /debug — investigate runtime problems and trace root causes',
    argsHintZh: '[问题描述]',
    argsHintEn: '[issue]',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'compact',
    labelZh: '原生压缩上下文',
    labelEn: 'Native /compact (SDK)',
    descZh: '调用 SDK 原生 /compact 压缩会话历史并释放上下文窗口，立省 Token',
    descEn: 'Native SDK /compact — summarize conversation so far to free up context window',
    argsHintZh: '[保留重点]',
    argsHintEn: '[focus]',
    modes: ['work', 'chat', 'design'],
    nativeSdk: true,
  },
  {
    cmd: 'context',
    labelZh: '查看上下文占用',
    labelEn: 'Native /context (SDK)',
    descZh: '调用 SDK 原生 /context 查看当前会话上下文与 Token 占用情况',
    descEn: 'Native SDK /context — inspect current session context usage',
    argsHintZh: '',
    argsHintEn: '',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'init',
    labelZh: '初始化项目说明',
    labelEn: 'Native /init',
    descZh: '扫描当前目录并自动生成项目架构与开发指南文档',
    descEn: 'Scan current folder and initialize project guide documentation',
    argsHintZh: '',
    argsHintEn: '',
    modes: ['work'],
    nativeSdk: true,
  },
  {
    cmd: 'team',
    labelZh: '鱼群多子代理协同',
    labelEn: 'Fish School Teamwork',
    descZh: '拆分子任务并召唤并行鱼群子代理协同调研/审查（普通 2 个 / Pro 5 个）',
    descEn: 'Decompose into subtasks and summon parallel Fish School sub-agents (Standard 2 / Pro 5)',
    argsHintZh: '<复杂任务>',
    argsHintEn: '<complex task>',
    modes: ['work', 'chat'],
  },
  {
    cmd: 'review',
    labelZh: '代码审查与 QA',
    labelEn: 'Code Review & QA',
    descZh: '在对话模式下审查粘贴的代码与方案，排查 Bug 与边界风险',
    descEn: 'Review pasted code/designs in Chat mode for bugs and edge cases',
    argsHintZh: '[范围]',
    argsHintEn: '[scope]',
    modes: ['chat'],
  },
  {
    cmd: 'clear',
    labelZh: '新开干净会话',
    labelEn: 'New Session',
    descZh: '保持当前模式与工作文件夹不变，立刻开启一轮新会话',
    descEn: 'Start a fresh session immediately while keeping the current mode and Work folder',
    argsHintZh: '',
    argsHintEn: '',
    modes: ['work', 'chat', 'design'],
    clientOnly: true,
  },
];

export function listAvailableCommands() {
  const cz = getCustomize();
  const goalTurns = getGoalMaxTurns();
  const builtin = BUILTIN_SLASH_COMMANDS.map((c) => c.cmd !== 'goal' ? c : ({
    ...c,
    descZh: `直连原生 /goal 闭环引擎（上限 ${goalTurns} 轮，可在设置自定义）`,
    descEn: `Native /goal loop engine (max ${goalTurns} turns, customizable in Settings)`,
    argsHintZh: '[--max N] <目标条件>',
    argsHintEn: '[--max N] <condition>',
  }));
  const customSkills = (cz.skills || [])
    .filter((sk) => sk && sk.enabled !== false && String(sk.name || '').trim())
    .map((sk) => {
      const slug = String(sk.name).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\w\u4e00-\u9fa5-]/g, '') || 'skill';
      return {
        cmd: slug,
        skillName: String(sk.name).trim(),
        labelZh: String(sk.name).trim(),
        labelEn: String(sk.name).trim(),
        descZh: String(sk.description || '自定义技能').slice(0, 80),
        descEn: String(sk.description || 'Custom skill').slice(0, 80),
        argsHintZh: '<输入内容>',
        argsHintEn: '<prompt>',
        modes: ['work', 'chat', 'design'],
        isSkill: true,
      };
    });
  return { builtin, skills: customSkills, goalMaxTurns: goalTurns };
}

export function parseSlashCommand(rawPrompt, { isWork = false, planInfo = getPlanInfo() } = {}) {
  const text = String(rawPrompt || '').trim();
  const m = text.match(/^\/([a-zA-Z0-9_\u4e00-\u9fa5-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const cmd = m[1].toLowerCase();
  let args = (m[2] || '').trim();

  // In Work Mode (powered by official @anthropic-ai/claude-agent-sdk):
  // Pass native SDK slash commands (/goal, /compact, /verify, /code-review, /simplify, /deep-research, etc.)
  // DIRECTLY to the SDK at index 0 instead of reinventing them!
  if (isWork && NATIVE_SDK_PASSTHROUGH_CMDS.has(cmd)) {
    let maxTurns = cmd === 'goal' ? getGoalMaxTurns() : 30;
    if (cmd === 'goal') {
      const maxFlag = args.match(/^--(?:max|turns)(?:=|\s+)(\d+)\s*([\s\S]*)$/i);
      if (maxFlag) {
        maxTurns = Math.max(5, Math.min(200, Number(maxFlag[1]) || maxTurns));
        args = (maxFlag[2] || '').trim();
      }
    }
    return {
      cmd,
      args,
      isGoal: cmd === 'goal',
      nativeSdkPassthrough: true,
      maxTurns,
      permissionMode: 'default',
      systemAppend: '',
      // Keep leading `/<cmd>` intact so Claude Agent SDK's native command parser & Stop hooks execute!
      effectivePrompt: args ? `/${cmd} ${args}` : `/${cmd}`,
    };
  }

  if (cmd === 'goal') {
    let goalTurns = getGoalMaxTurns();
    const maxFlag = args.match(/^--(?:max|turns)(?:=|\s+)(\d+)\s*([\s\S]*)$/i);
    if (maxFlag) {
      goalTurns = Math.max(5, Math.min(200, Number(maxFlag[1]) || goalTurns));
      args = (maxFlag[2] || '').trim();
    }
    return {
      cmd: 'goal',
      args,
      isGoal: true,
      maxTurns: goalTurns,
      chatMaxTurns: goalTurns,
      permissionMode: 'default',
      isCompact: false,
      systemAppend:
        `[ACTIVE SLASH COMMAND: /goal — Autonomous Goal Mode (max ${goalTurns} turns)]\n` +
        'The user invoked `/goal`. Work thoroughly until verified complete and call `mark_goal_complete(summary, verification_evidence)` (or `mark_goal_blocked(reason)` if blocked).',
      effectivePrompt: args || 'Continue working autonomously on the current goal until fully verified.',
    };
  }

  if (cmd === 'plan') {
    return {
      cmd: 'plan',
      args,
      maxTurns: 20,
      chatMaxTurns: 10,
      permissionMode: isWork ? 'plan' : 'default',
      isCompact: false,
      systemAppend: isWork
        ? ''
        : '[ACTIVE SLASH COMMAND: /plan — Planning Mode]\nPropose a clear step-by-step plan and ask for user confirmation before executing.',
      effectivePrompt: args || 'Analyze the current context and propose a clear step-by-step implementation plan.',
    };
  }

  if (cmd === 'team') {
    return {
      cmd: 'team',
      args,
      maxTurns: 30,
      chatMaxTurns: 14,
      readOnlyPlan: false,
      isCompact: false,
      systemAppend:
        `[ACTIVE SLASH COMMAND: /team — Parallel Fish School Teamwork]\n` +
        `The user invoked \`/team\`. Actively decompose this task into 2 to ${planInfo.maxSubagents} independent parallel subtasks (respecting user quota: max ${planInfo.maxSubagents} sub-agents — ${planInfo.plan === 'paid' ? 'Pro' : 'Standard'}) and summon \`spawn_subagent\` for each distinct workstream right away, then coordinate and synthesize their results clearly.`,
      effectivePrompt: args || 'Decompose the current work into parallel subtasks and summon Fish School sub-agents to execute them.',
    };
  }

  if (cmd === 'review') {
    return {
      cmd: 'review',
      args,
      maxTurns: 25,
      chatMaxTurns: 10,
      readOnlyPlan: false,
      isCompact: false,
      systemAppend:
        '[ACTIVE SLASH COMMAND: /review — Code Review & QA Audit]\n' +
        'The user invoked `/review`. Perform a rigorous engineering & QA review:\n' +
        (isWork
          ? '1. Inspect `git status` and `git diff` (or the specified files/scope) using read-only commands first.\n'
          : '1. Thoroughly inspect the code/content shared in this conversation.\n') +
        '2. Check for correctness bugs, race conditions, edge cases, security/credential leaks, missing runtime dependencies, and UX regressions.\n' +
        '3. Present concrete findings ordered by severity (Critical / Major / Minor) with exact file & line references and actionable fixes.',
      effectivePrompt: args ? `Review the following scope: ${args}` : 'Perform a thorough code & QA review of the current workspace changes (git status / git diff) or latest code in this conversation.',
    };
  }

  if (cmd === 'grill') {
    return {
      cmd: 'grill',
      args,
      maxTurns: 12,
      chatMaxTurns: 8,
      readOnlyPlan: Boolean(isWork),
      isCompact: false,
      systemAppend:
        '[ACTIVE SLASH COMMAND: /grill — Interactive Design Interview]\n' +
        'The user invoked `/grill`. Do NOT jump straight to coding or editing files. Instead, interview the user relentlessly yet concisely about every ambiguous requirement, trade-off, edge case, and architectural branch—asking 2 to 4 sharp, high-leverage questions with recommended defaults until every key decision is resolved.',
      effectivePrompt: args || 'Interview me to clarify all design decisions and edge cases for our current task.',
    };
  }

  if (cmd === 'compact') {
    return {
      cmd: 'compact',
      args,
      maxTurns: 4,
      chatMaxTurns: 2,
      readOnlyPlan: Boolean(isWork),
      isCompact: true,
      systemAppend:
        '[ACTIVE SLASH COMMAND: /compact — Context Compaction]\n' +
        'The user invoked `/compact` to compress this conversation and free up context window.\n' +
        'Produce a crisp, high-signal handoff summary in structured Markdown covering ONLY:\n' +
        '1. **Core Goal & Current Status**\n' +
        '2. **Key Decisions, Constraints & File Paths**\n' +
        '3. **Completed Work & Verified Results**\n' +
        '4. **Pending Next Steps**\n' +
        'Be concise and preserve exact paths, identifiers, and error fixes so the next turn can continue seamlessly.',
      effectivePrompt: args
        ? `Compact our conversation into a concise handoff summary, paying special attention to: ${args}`
        : 'Compact our conversation so far into a concise, high-signal handoff summary so we can continue seamlessly with a fresh context window.',
    };
  }

  // Match enabled user custom skills (/skill-name)
  const cz = getCustomize();
  for (const sk of cz.skills || []) {
    if (!sk || sk.enabled === false) continue;
    const rawName = String(sk.name || '').trim();
    const slug = rawName.toLowerCase().replace(/\s+/g, '-').replace(/[^\w\u4e00-\u9fa5-]/g, '');
    if (cmd === slug || cmd === rawName.toLowerCase()) {
      return {
        cmd: slug,
        args,
        maxTurns: 25,
        chatMaxTurns: 10,
        readOnlyPlan: false,
        isCompact: false,
        isSkill: true,
        systemAppend: `[ACTIVATED CUSTOM SKILL: /${rawName}]\nFollow this skill strictly for the user's request:\n${String(sk.instructions || '').slice(0, 8000)}`,
        effectivePrompt: args || `Apply skill "${rawName}" to the current conversation.`,
      };
    }
  }
  return null;
}

// System-prompt section assembled from the user's profile + enabled skills (capped to avoid runaway prompts).
function customizePromptSection() {
  const parts = [];
  const prof = customize.profile || {};
  const clipText = (s, n) => String(s || '').trim().slice(0, n);
  const name = clipText(prof.displayName, 200);
  const about = clipText(prof.about, 2000);
  const tone = clipText(prof.tone, 2000);
  if (name) parts.push(`The user's name is ${name}. Address them by this name when natural.`);
  if (about) parts.push(`About the user:\n${about}`);
  if (tone) parts.push(`Tone and style instructions from the user (follow these in every reply):\n${tone}`);
  let profileText = parts.join('\n\n');
  if (profileText.length > 4000) profileText = profileText.slice(0, 4000) + '\n…[truncated]';
  const skills = [];
  for (const sk of customize.skills || []) {
    if (!sk || sk.enabled === false) continue;
    const sName = clipText(sk.name, 120).replace(/["<>]/g, '') || 'skill';
    const instr = clipText(sk.instructions, 8000);
    if (!instr) continue;
    skills.push(`<skill name="${sName}">\n${instr}\n</skill>`);
  }
  const out = [];
  if (profileText) out.push('User profile & preferences:\n' + profileText);
  if (skills.length) out.push('The user has defined the following custom skills — reusable instruction sets you must apply when relevant:\n' + skills.join('\n'));
  return out.join('\n\n');
}

// ---- .env hot loader (no dependencies) ------------------------------------
let envMtime = -1;
let envFromFile = {};

function readDotEnv() {
  try {
    const st = fs.statSync(ENV_PATH);
    if (st.mtimeMs === envMtime) return envFromFile;
    envMtime = st.mtimeMs;
    const parsed = {};
    for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (!m) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      parsed[m[1]] = val;
    }
    envFromFile = parsed;
  } catch {
    envFromFile = {};
  }
  return envFromFile;
}

export function getConfig() {
  const fileEnv = readDotEnv();
  const prof = localSettings.profiles.find((p) => p.id === localSettings.activeId);
  const get = (k) => {
    if (prof) {
      if (k === 'ANTHROPIC_BASE_URL' && prof.baseUrl) return prof.baseUrl;
      if (k === 'ANTHROPIC_AUTH_TOKEN') return prof.type === 'anthropic' ? '' : prof.token || '';
      if (k === 'ANTHROPIC_API_KEY') return prof.type === 'anthropic' ? prof.token || '' : '';
      if (k === 'ANTHROPIC_MODEL' && prof.model) return prof.model;
      if (k === 'ANTHROPIC_MODEL_SUFFIX' && prof.type === 'anthropic') return '0';
    }
    return process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : fileEnv[k];
  };
  const baseUrl = (get('ANTHROPIC_BASE_URL') || 'https://fishapi.kdns.fr').replace(/\/$/, '');
  const authToken = get('ANTHROPIC_AUTH_TOKEN') || '';
  const apiKey = get('ANTHROPIC_API_KEY') || '';
  const token = authToken || apiKey;
  const model = get('ANTHROPIC_MODEL') || get('ANTHROPIC_DEFAULT_MODEL') || 'claude-sonnet-5-5-medium';
  const unified = get('ANTHROPIC_UNIFIED') !== '0';
  const isRelay = Boolean(authToken) || token.startsWith('relay-') || /fishapi\.kdns\.fr/.test(baseUrl);
  const useEffortSuffix =
    get('ANTHROPIC_MODEL_SUFFIX') === '0'
      ? false
      : get('ANTHROPIC_MODEL_SUFFIX') === '1' ||
        /fishapi\.kdns\.fr/.test(baseUrl) ||
        /-(low|medium|high|xhigh|max)(-fast|-alt)?$/.test(model);
  return { baseUrl, authToken, apiKey, token, model, unified, isRelay, useEffortSuffix };
}

// ---- fixed local identity & persisted account settings --------------------
export const ORG = '00000000-0000-4000-8000-000000000001';
export const USER = '00000000-0000-4000-8000-000000000002';
const NOW = new Date().toISOString();

let accountSettings = {
  preview_feature_uses_artifacts: true,
  enabled_web_search: true,
};
try {
  const saved = JSON.parse(fs.readFileSync(SETTINGS_STORE, 'utf8'));
  if (saved && typeof saved === 'object') accountSettings = { ...accountSettings, ...saved };
} catch {}
const saveSettings = () => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_STORE, JSON.stringify(accountSettings, null, 2));
  } catch (e) { console.error('save settings failed', e); }
};

const organization = {
  uuid: ORG, id: 1, name: 'Local', plan_display_name: 'Unified Relay',
  settings: { enabled_web_search: true },
  capabilities: ['chat', 'claude_max'], billing_type: null,
  rate_limit_tier: 'default_claude_max_20x', free_credits_status: null, data_retention: 'default',
  api_disabled_reason: null, created_at: NOW, updated_at: NOW,
};
const getAccount = () => ({
  uuid: USER, tagged_id: 'user_local', full_name: 'Local User', display_name: 'Local',
  email_address: 'local@localhost', email_verified_at: NOW, is_verified: true, age_is_verified: true,
  verified_phone_number: null, settings: { ...accountSettings }, created_at: NOW, updated_at: NOW,
  memberships: [{ role: 'admin', created_at: NOW, updated_at: NOW, organization }],
  invites: [], has_password: false,
});

// ---- unified relay model catalog (matches fishapi.kdns.fr) ----------------
const EFFORT_LABELS = {
  low: { name: 'Low', selector_label: 'Low', description: 'Faster, lighter reasoning' },
  medium: { name: 'Medium', selector_label: 'Medium', description: 'Balanced speed and depth' },
  high: { name: 'High', selector_label: 'High', description: 'Deeper reasoning' },
  xhigh: { name: 'Extra high', selector_label: 'XHigh', description: 'Very thorough reasoning' },
  max: { name: 'Max', selector_label: 'Max', description: 'Maximum reasoning depth' },
};

export function classifyModelCategory(id) {
  const s = String(id || '').toLowerCase();
  if (/(^|[-_])(gpt|o1|o3|o4|chatgpt|openai)/.test(s)) return 'gpt';
  if (/gemini/.test(s)) return 'gemini';
  if (/claude|sonnet|opus|haiku|fable/.test(s)) return 'claude';
  if (/minimax|swe|deepseek|qwen|glm|kimi|moonshot|doubao|seed|ernie|hunyuan|step|baichuan|spark|zhipu|abab|yi-|kling|ling/.test(s)) return 'cn';
  return 'other';
}

const MODEL_SPECS = [
  // GPT (flagships first — always visible even before initial /v1/models finishes)
  { id: 'gpt-6.3-astra', name: 'GPT 6.3 Astra', description: 'GPT flagship · 6.3 Astra', section: 'main', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6.2-astra', name: 'GPT 6.2 Astra', description: 'GPT · 6.2 Astra', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6.2-sol', name: 'GPT 6.2 Sol', description: 'GPT · 6.2 Sol', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6.1-sol', name: 'GPT 6.1 Sol', description: 'GPT · 6.1 Sol', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6.1-terra', name: 'GPT 6.1 Terra', description: 'GPT · 6.1 Terra', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6-astra', name: 'GPT 6 Astra', description: 'GPT · 6 Astra', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6-sol', name: 'GPT 6 Sol', description: 'GPT · 6 Sol', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-6-luna', name: 'GPT 6 Luna', description: 'GPT · 6 Luna', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-5.6-sol', name: 'GPT 5.6 Sol', description: 'GPT · 5.6 Sol', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-5.6-luna', name: 'GPT 5.6 Luna', description: 'GPT · 5.6 Luna', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'gpt-5.6-terra', name: 'GPT 5.6 Terra', description: 'GPT · 5.6 Terra', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  // Gemini
  { id: 'premium-gemini-4-neon', name: 'Gemini 4 Neon', description: 'Gemini 4 Neon', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', description: 'Gemini 4 Hydrogen', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-gemini-4-carbon', name: 'Gemini 4 Carbon', description: 'Gemini 4 Carbon', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-gemini-4-argon', name: 'Gemini 4 Argon', description: 'Gemini 4 Argon', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  // Claude
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', description: 'Balanced for everyday tasks', section: 'main', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: false },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', description: 'Most capable for complex work', section: 'main', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: true },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', description: 'Fastest for quick answers', section: 'main', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: false },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', description: 'Latest Fable model', section: 'main', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: true },
  { id: 'claude-opus-5-5-fast', wirePrefix: 'claude-opus-5-5', wireSuffix: '-fast', name: 'Opus 5.5 Fast', description: 'Opus 5.5 · Fast channel (-fast)', section: 'overflow', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: false, forceSuffix: true },
  { id: 'claude-fable-5-2-fast', wirePrefix: 'claude-fable-5-2', wireSuffix: '-fast', name: 'Fable 5.2 Fast', description: 'Fable 5.2 · Fast channel (-fast)', section: 'overflow', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: false, forceSuffix: true },
  { id: 'claude-sonnet-5-5-alt', wirePrefix: 'claude-sonnet-5-5', wireSuffix: '-alt', name: 'Sonnet 5.5 (Alt)', description: 'Sonnet 5.5 Alt channel', section: 'overflow', efforts: ['low', 'medium', 'high'], hasFast: false, unifiedOnly: true, forceSuffix: true },
  { id: 'claude-opus-5-5-alt', wirePrefix: 'claude-opus-5-5', wireSuffix: '-alt', name: 'Opus 5.5 (Alt)', description: 'Opus 5.5 Alt channel', section: 'overflow', efforts: ['low', 'medium', 'high'], hasFast: false, unifiedOnly: true, forceSuffix: true },
  { id: 'premium-claude-sonnet-5-5', name: 'Premium Sonnet 5.5', description: 'Premium Claude Sonnet 5.5', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-claude-opus-5-5', name: 'Premium Opus 5.5', description: 'Premium Claude Opus 5.5', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-claude-haiku-5-5', name: 'Premium Haiku 5.5', description: 'Premium Claude Haiku 5.5', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'premium-claude-fable-5-2', name: 'Premium Fable 5.2', description: 'Premium Claude Fable 5.2', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  // 国模 (Domestic / Chinese models)
  { id: 'minimax-m4', name: 'MiniMax M4', description: 'MiniMax M4', section: 'overflow', efforts: ['medium'], hasFast: false, unifiedOnly: true, bare: true },
  { id: 'swe-2-1', name: 'SWE 2.1', description: 'SWE 2.1 · Coding & Reasoning', section: 'overflow', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hasFast: false, unifiedOnly: true },
  { id: 'swe-2-flash', name: 'SWE 2 Flash', description: 'SWE 2 Flash · Fast coding', section: 'overflow', efforts: ['medium', 'high', 'max'], hasFast: false, unifiedOnly: true, forceSuffix: true },
  { id: 'swe-2', name: 'SWE 2', description: 'SWE 2', section: 'overflow', efforts: ['medium', 'high', 'max'], hasFast: false, unifiedOnly: true, forceSuffix: true },
];
const SPEC_BY_ID = new Map(MODEL_SPECS.map((s) => [s.id, s]));

function toCatalogEntry(spec) {
  const entry = {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    section: spec.section,
    disabled: false,
    capabilities: {},
    thinking: {
      type: 'effort',
      always_on: true,
      effort_options: spec.efforts.map((id) => ({ id, ...EFFORT_LABELS[id] })),
    },
  };
  if (spec.hasFast) {
    entry.fast_mode = {
      type: 'toggle',
      name: 'Fast mode',
      description: 'Use -fast relay endpoint',
      options: [{ id: 'off', name: 'Off' }, { id: 'fast', name: 'Fast' }],
    };
  }
  return entry;
}

function parseModelString(raw) {
  if (!raw || typeof raw !== 'string') return { baseId: 'claude-sonnet-5-5', effort: 'medium', fast: false };
  if (specById(raw)) return { baseId: raw, effort: null, fast: false };
  const alt = raw.match(/^(claude-(?:sonnet|opus)-5-5)-(low|medium|high)-alt$/);
  if (alt) return { baseId: `${alt[1]}-alt`, effort: alt[2], fast: false };
  const suff = raw.match(/^(.+?)-(low|medium|high|xhigh|max)(-fast)?$/);
  if (suff && specById(suff[1])) {
    if (suff[3] && specById(`${suff[1]}-fast`)) {
      return { baseId: `${suff[1]}-fast`, effort: suff[2], fast: true };
    }
    return { baseId: suff[1], effort: suff[2], fast: Boolean(suff[3]) };
  }
  return { baseId: raw, effort: null, fast: false };
}

function clampEffort(effort, allowed) {
  if (effort && allowed.includes(effort)) return effort;
  const order = ['low', 'medium', 'high', 'xhigh', 'max'];
  const idx = order.indexOf(effort);
  if (idx >= 0) {
    for (let i = idx; i >= 0; i--) if (allowed.includes(order[i])) return order[i];
  }
  return allowed.includes('medium') ? 'medium' : allowed[0];
}

// ---- dynamic upstream model discovery ---------------------------------------
// Probes the configured endpoint (GET /v1/models listing first, tiny per-model
// completions as a fallback) so the catalog reflects what the upstream actually
// serves. Runs in the background, caches to data/model-probe.json so restarts are
// instant, and falls back to the static catalog when probing fails entirely.
const PROBE_CACHE_PATH = path.join(DATA_DIR, 'model-probe.json');
const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh|max)(-fast|-alt)?$/;

const discovery = {
  status: 'idle',   // idle | probing | ready | error
  source: null,     // listing | probe | cache | fallback
  updatedAt: null,
  error: null,
  ids: null,        // raw upstream wire ids considered available
  billing: {},      // base::variant -> { priced, multiplier, discount_label }
  perModel: {},     // probe-mode per wire-id result: available | unavailable | transient
  testResults: {},  // live "hi" test result per spec.id: { id, name, wireId, ok, status, httpStatus, ms, reply, error, testedAt }
  baseUrl: null,
};
try {
  const c = JSON.parse(fs.readFileSync(PROBE_CACHE_PATH, 'utf8'));
  if (c && Array.isArray(c.ids) && c.ids.length) {
    discovery.ids = c.ids;
    discovery.baseUrl = c.baseUrl || null;
    discovery.updatedAt = c.updatedAt || null;
    discovery.billing = (c.billing && typeof c.billing === 'object') ? c.billing : {};
    discovery.perModel = c.perModel || {};
    discovery.testResults = (c.testResults && typeof c.testResults === 'object') ? c.testResults : {};
    discovery.source = c.source === 'probe' ? 'probe' : 'listing';
    discovery.cached = true; // reported as source 'cache' until revalidated this session
    discovery.status = 'ready';
  }
} catch {}

function saveProbeCache() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PROBE_CACHE_PATH, JSON.stringify({
      updatedAt: discovery.updatedAt, source: discovery.source, baseUrl: discovery.baseUrl,
      ids: discovery.ids, billing: discovery.billing, perModel: discovery.perModel, testResults: discovery.testResults,
    }, null, 2));
  } catch (e) { console.error('save probe cache failed', e); }
}

function upstreamAuthHeaders(cfg) {
  const headers = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' };
  if (cfg.isRelay) {
    headers.authorization = `Bearer ${cfg.token}`;
    headers['user-agent'] = 'claude-cli/2.1.327 (external, sdk-cli)';
    headers['x-app'] = 'cli';
    headers['x-claude-code-session-id'] = 'model-probe';
    headers['anthropic-beta'] = 'claude-code-20250219,interleaved-thinking-2025-05-14';
  } else if (cfg.token) {
    headers['x-api-key'] = cfg.token;
    headers.authorization = `Bearer ${cfg.token}`;
  }
  return headers;
}

// Returns { ids, billing }, null when the endpoint has no listing route, throws on auth/network failure.
async function fetchListingIds(cfg) {
  const out = [];
  const billing = {};
  let after = null;
  for (let page = 0; page < 5; page++) {
    const u = cfg.baseUrl + '/v1/models' + (after ? `?after_id=${encodeURIComponent(after)}` : '');
    const r = await fetch(u, { headers: upstreamAuthHeaders(cfg), signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error('auth');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
    for (const x of arr) {
      const id = typeof x === 'string' ? x : x?.id || '';
      if (!id) continue;
      out.push(id);
      if (x && typeof x === 'object' && x.billing && typeof x.billing === 'object') {
        const parsed = parseUpstreamId(id);
        const key = `${parsed.base}::${parsed.variant || ''}`;
        billing[key] = {
          priced: Boolean(x.billing.priced),
          multiplier: typeof x.billing.multiplier === 'number' ? x.billing.multiplier : null,
          discount_label: typeof x.billing.discount_label === 'string' ? x.billing.discount_label.trim() : '',
        };
      }
    }
    if (j?.has_more && j?.last_id) { after = j.last_id; continue; }
    break;
  }
  return { ids: [...new Set(out)], billing };
}

function formatBillingBadge(b) {
  if (!b || typeof b !== 'object') return null;
  const mult = typeof b.multiplier === 'number' ? b.multiplier : null;
  const lbl = String(b.discount_label || '').trim();
  if (mult === 0 || lbl === '免费') {
    return { ...b, badge: '免费', tier: 'free' };
  }
  if (mult !== null && mult > 0 && mult < 1) {
    const mStr = `${Number(mult.toFixed(2))}x`;
    return { ...b, badge: lbl ? `${mStr} · ${lbl}` : mStr, tier: 'discount' };
  }
  if (mult === 1) {
    return { ...b, badge: '1x', tier: 'standard' };
  }
  if (mult !== null && mult > 1) {
    return { ...b, badge: `${Number(mult.toFixed(2))}x`, tier: 'premium' };
  }
  if (lbl) return { ...b, badge: lbl, tier: 'unpriced' };
  return null;
}

function billingForSpec(spec, cfg = getConfig()) {
  if (!spec || discovery.baseUrl !== cfg.baseUrl || !discovery.billing) return null;
  const base = spec.wirePrefix || spec.id;
  const variant = spec.wireSuffix ? spec.wireSuffix.slice(1) : '';
  const hit = discovery.billing[`${base}::${variant}`] || discovery.billing[`${spec.id}::`];
  return formatBillingBadge(hit);
}

// Tiny max_tokens:1 completion used when no listing endpoint exists.
// Returns 'available' | 'unavailable' | 'transient' | 'auth'.
async function probeWireModel(wireId, cfg) {
  try {
    const endpoint = cfg.baseUrl + (cfg.isRelay ? '/v1/messages?beta=true' : '/v1/messages');
    const payload = { model: wireId, max_tokens: 1, stream: false, messages: [{ role: 'user', content: 'hi' }] };
    if (cfg.isRelay) payload.system = [{ type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." }];
    const r = await fetch(endpoint, {
      method: 'POST', headers: upstreamAuthHeaders(cfg), body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
    });
    if (r.ok) { r.body?.cancel().catch(() => {}); return 'available'; }
    if (r.status === 401 || r.status === 403) return 'auth';
    if (r.status === 408 || r.status === 409 || r.status === 429) return 'transient'; // rate limits / timeouts: never remove a model over these
    if (r.status >= 400 && r.status < 500) {
      // Distinguish "model not enabled/not found" (unavailable) from a catalog model that is
      // merely degraded right now ("Model rejected the request" etc.) — the latter must stay.
      const txt = (await r.text().catch(() => '')).slice(0, 300);
      if (/rejected|overloaded|temporarily|try again/i.test(txt)) return 'transient';
      return 'unavailable'; // payload is minimal and valid, so other 4xx mean the model itself is rejected
    }
    return 'transient'; // 5xx: never remove a model over a transient error
  } catch {
    return 'transient'; // network/timeout: unknown, not proof of absence
  }
}

// Pick the representative upstream wire model id for a catalog spec (prefers 'medium' or first supported effort).
function representativeWireIdForSpec(spec, cfg) {
  if (spec.bare) return spec.id;
  const eff = (Array.isArray(spec.efforts) && spec.efforts.includes('medium'))
    ? 'medium'
    : (spec.efforts?.[0] || 'medium');
  if (spec.wirePrefix && spec.wireSuffix) return `${spec.wirePrefix}-${eff}${spec.wireSuffix}`;
  if (cfg.useEffortSuffix || spec.forceSuffix) return `${spec.id}-${eff}`;
  return spec.id;
}

// Live model health check: sends "hi" and asks for an ultra-short reply to confirm the model actually works.
async function testModelWithHi(spec, cfg) {
  const wireId = representativeWireIdForSpec(spec, cfg);
  const t0 = Date.now();
  const testedAt = new Date().toISOString();
  try {
    const endpoint = cfg.baseUrl + (cfg.isRelay ? '/v1/messages?beta=true' : '/v1/messages');
    const payload = {
      model: wireId,
      max_tokens: 16,
      stream: false,
      system: cfg.isRelay
        ? [
            { type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
            { type: 'text', text: 'Reply with one ultra-short word only, such as "hi" or "ok".' },
          ]
        : 'Reply with one ultra-short word only, such as "hi" or "ok".',
      messages: [{ role: 'user', content: 'hi' }],
    };
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: upstreamAuthHeaders(cfg),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const ms = Date.now() - t0;
    const rawText = (await r.text().catch(() => '')).trim();
    if (!r.ok) {
      let errMsg = rawText.slice(0, 160) || `HTTP ${r.status}`;
      try {
        const j = JSON.parse(rawText);
        errMsg = j?.error?.message || j?.message || errMsg;
      } catch {}
      const status = (r.status === 401 || r.status === 403) ? 'auth' : 'failed';
      return { id: spec.id, name: spec.name, wireId, ok: false, status, httpStatus: r.status, ms, reply: '', error: String(errMsg).slice(0, 140), testedAt };
    }
    let reply = '';
    try {
      const j = JSON.parse(rawText);
      if (Array.isArray(j?.content)) {
        reply = j.content.filter((b) => b?.type === 'text' && b.text).map((b) => b.text).join(' ').trim();
      } else if (typeof j?.choices?.[0]?.message?.content === 'string') {
        reply = j.choices[0].message.content.trim();
      }
    } catch {
      // Fallback for relays that always respond in SSE even when stream: false
      for (const line of rawText.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try {
          const ev = JSON.parse(line.slice(5).trim());
          if (ev?.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') reply += ev.delta.text;
        } catch {}
      }
      reply = reply.trim();
    }
    reply = reply.replace(/\s+/g, ' ').slice(0, 40);
    return { id: spec.id, name: spec.name, wireId, ok: true, status: 'ok', httpStatus: r.status, ms, reply: reply || 'ok', error: null, testedAt };
  } catch (e) {
    const ms = Date.now() - t0;
    const msg = e?.name === 'TimeoutError' ? 'Timeout (12s)' : String(e?.message || e).slice(0, 120);
    return { id: spec.id, name: spec.name, wireId, ok: false, status: 'failed', httpStatus: 0, ms, reply: '', error: msg, testedAt };
  }
}

// Split a raw upstream id into { base, effort, variant } by stripping the effort suffix.
function parseUpstreamId(raw) {
  const m = String(raw).match(/^(.+?)-(low|medium|high|xhigh|max)(-fast|-alt)?$/);
  if (m) return { base: m[1], effort: m[2], variant: m[3] ? m[3].slice(1) : null };
  return { base: String(raw), effort: null, variant: null };
}

const BRAND_WORD_MAP = {
  gpt: 'GPT',
  swe: 'SWE',
  glm: 'GLM',
  minimax: 'MiniMax',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  kimi: 'Kimi',
  ai: 'AI',
  o1: 'o1',
  o3: 'o3',
  o4: 'o4',
};

function prettifyModelName(base) {
  const s = String(base).replace(/^claude-/, '').replace(/(\d)-(\d)/g, '$1.$2');
  return s.split('-').map((w) => {
    const low = w.toLowerCase();
    if (BRAND_WORD_MAP[low]) return BRAND_WORD_MAP[low];
    return /^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

// Wire ids to probe when no listing endpoint exists: every static spec at medium effort,
// plus previously discovered non-static models (so they don't vanish on re-probe).
function probeCandidates(cfg, prevIds) {
  const out = [];
  const seen = new Set();
  const push = (wire) => { if (!seen.has(wire)) { seen.add(wire); out.push(wire); } };
  for (const s of MODEL_SPECS) {
    if (!cfg.unified && s.unifiedOnly) continue;
    if (s.wirePrefix && s.wireSuffix) push(`${s.wirePrefix}-medium${s.wireSuffix}`);
    else push(cfg.useEffortSuffix || s.forceSuffix ? `${s.id}-medium` : s.id);
  }
  const extra = new Map(); // base::variant -> { base, variant, hasEffort }
  for (const raw of prevIds || []) {
    const e = parseUpstreamId(raw);
    if (MODEL_SPECS.some((s) => (s.wirePrefix || s.id) === e.base)) continue;
    const key = `${e.base}::${e.variant || ''}`;
    const cur = extra.get(key) || { base: e.base, variant: e.variant, hasEffort: false };
    if (e.effort) cur.hasEffort = true;
    extra.set(key, cur);
  }
  for (const e of extra.values()) {
    if (e.variant) push(e.hasEffort ? `${e.base}-medium-${e.variant}` : `${e.base}-${e.variant}`);
    else push(e.hasEffort && cfg.useEffortSuffix ? `${e.base}-medium` : e.base);
  }
  return out;
}

// Derive the effective catalog: static specs confirmed present upstream, plus generated
// overflow entries for upstream models the static catalog doesn't know about.
// When live "hi" test results exist (with >= 1 passing model), failed models are hidden unless includeFailed=true.
function computeCatalogSpecs(cfg, { includeFailed = false } = {}) {
  const statics = MODEL_SPECS.filter((s) => cfg.unified || !s.unifiedOnly);
  const useIds = discovery.ids && discovery.baseUrl === cfg.baseUrl ? discovery.ids : null;
  if (!useIds) {
    return {
      list: statics.map((s) => ({ ...s, category: s.category || classifyModelCategory(s.id) })),
      dynamic: [],
      discovered: false,
    };
  }
  const entries = useIds.map(parseUpstreamId);
  const consumed = new Array(entries.length).fill(false);
  const order = ['low', 'medium', 'high', 'xhigh', 'max'];
  const specs = [];
  for (const s of statics) {
    const wantBase = s.wirePrefix || s.id;
    const wantVariant = s.wireSuffix ? s.wireSuffix.slice(1) : null;
    const idx = entries.findIndex((e, i) => !consumed[i] && e.base === wantBase && e.variant === wantVariant);
    if (idx >= 0) {
      consumed[idx] = true;
      const observed = order.filter((eff) =>
        entries.some((x) => x.base === wantBase && x.variant === wantVariant && x.effort === eff)
      );
      if (discovery.source === 'listing') {
        specs.push({
          ...s,
          category: s.category || classifyModelCategory(s.id),
          efforts: observed.length ? observed : (s.efforts || ['medium']),
          bare: observed.length === 0 ? true : false,
        });
      } else {
        specs.push({ ...s, category: s.category || classifyModelCategory(s.id) });
      }
    }
  }
  const relayStyle = cfg.isRelay || useIds.some((id) => EFFORT_SUFFIX_RE.test(id));
  const dynamic = [];
  entries.forEach((e, i) => {
    if (consumed[i]) return;
    // Never duplicate a model the static catalog already defines (even a unifiedOnly one).
    const staticCovers = MODEL_SPECS.some(
      (s) => (s.wirePrefix || s.id) === e.base && (s.wireSuffix ? s.wireSuffix.slice(1) : null) === e.variant
    );
    if (staticCovers) return;
    const id = e.variant ? `${e.base}-${e.variant}` : e.base;
    if (dynamic.some((d) => d.id === id)) return;
    const pretty = prettifyModelName(e.base);
    // Effort options actually observed upstream for this model (listing mode knows exactly).
    const observed = order.filter((eff) =>
      entries.some((x) => x.base === e.base && x.variant === e.variant && x.effort === eff)
    );
    dynamic.push({
      id,
      ...(e.variant ? { wirePrefix: e.base, wireSuffix: `-${e.variant}` } : {}),
      name: e.variant ? (e.variant === 'fast' ? `${pretty} Fast` : `${pretty} (Alt)`) : pretty,
      description: `Discovered upstream model (${id})`,
      section: 'overflow',
      category: classifyModelCategory(id),
      // Listing mode knows exact effort support; probe mode only tried medium, so keep the default range there.
      efforts: observed.length && discovery.source === 'listing' ? observed : ['low', 'medium', 'high'],
      hasFast: false,
      forceSuffix: relayStyle,
      bare: observed.length === 0, // upstream only serves the bare id (e.g. minimax-m4): never append an effort suffix
      dynamic: true,
    });
  });
  let all = [...specs, ...dynamic];
  if (!includeFailed && discovery.testResults && discovery.baseUrl === cfg.baseUrl) {
    const hasAnyPass = all.some((s) => discovery.testResults[s.id]?.ok === true);
    if (hasAnyPass) {
      all = all.filter((s) => discovery.testResults[s.id]?.ok !== false);
    }
  }
  return { list: all, dynamic, discovered: true };
}

// Static spec first, then dynamically generated ones (with live observed bare/efforts overrides).
function specById(id, cfg = getConfig()) {
  const cat = computeCatalogSpecs(cfg, { includeFailed: true });
  const live = cat.list.find((s) => s.id === id);
  if (live) return live;
  if (SPEC_BY_ID.has(id)) return SPEC_BY_ID.get(id);
  return cat.dynamic.find((s) => s.id === id) || null;
}

let probingNow = false;
let probingPromise = null;
let lastProbeAttempt = 0;
let lastFingerprint = '';
const probeFingerprint = (cfg) =>
  `${cfg.baseUrl}|${crypto.createHash('sha1').update(cfg.token || '').digest('hex').slice(0, 8)}|${cfg.unified}`;

export async function refreshModelCatalog({ testAll = false, force = false } = {}) {
  const cfg = getConfig();
  const fp = probeFingerprint(cfg);
  if (probingNow && probingPromise) {
    if (!testAll && !force && fp === lastFingerprint) {
      await probingPromise.catch(() => {});
      return getModelDiscovery();
    }
    await probingPromise.catch(() => {});
  }
  probingNow = true;
  lastProbeAttempt = Date.now();
  const curCfg = getConfig();
  lastFingerprint = probeFingerprint(curCfg);
  discovery.status = 'probing';
  probingPromise = (async () => {
    try {
      let ids = null;
      let billing = null;
      let source = null;
      let authFailed = false;
      let inconclusive = false;
      try {
        const listed = await fetchListingIds(curCfg);
        if (listed && listed.ids && listed.ids.length) {
          ids = listed.ids;
          billing = listed.billing;
          source = 'listing';
        }
      } catch (e) {
        if (e?.message === 'auth') authFailed = true;
      }
      if (!source && !authFailed) {
        const candidates = probeCandidates(curCfg, discovery.baseUrl === curCfg.baseUrl ? discovery.ids : null);
        const results = {};
        let auth = false;
        let i = 0;
        const worker = async () => {
          while (i < candidates.length && !auth) {
            const wire = candidates[i++];
            const r = await probeWireModel(wire, curCfg);
            if (r === 'auth') { auth = true; return; }
            results[wire] = r;
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, worker));
        if (auth) {
          authFailed = true;
        } else if (!Object.values(results).some((r) => r === 'available')) {
          discovery.perModel = results;
          inconclusive = true;
        } else if (Object.keys(results).length || !candidates.length) {
          discovery.perModel = results;
          ids = candidates.filter((w) => results[w] !== 'unavailable');
          source = 'probe';
        }
      }
      if (authFailed) {
        discovery.error = 'Upstream authentication failed while discovering models';
        discovery.status = discovery.ids ? 'ready' : 'error';
      } else if (source) {
        if (discovery.baseUrl !== curCfg.baseUrl) {
          discovery.testResults = {};
          discovery.billing = {};
        }
        discovery.ids = ids;
        if (billing && Object.keys(billing).length) discovery.billing = billing;
        discovery.baseUrl = curCfg.baseUrl;
        discovery.source = source;
        discovery.cached = false;
        discovery.updatedAt = new Date().toISOString();
        discovery.error = null;

        // Live "hi" verification for every model in the catalog when requested (e.g. Refresh models button)
        if (testAll) {
          const specsToTest = computeCatalogSpecs(curCfg, { includeFailed: true }).list;
          const freshTests = {};
          const freshPerModel = {};
          let idx = 0;
          let authHit = false;
          const worker = async () => {
            while (idx < specsToTest.length && !authHit) {
              const spec = specsToTest[idx++];
              const res = await testModelWithHi(spec, curCfg);
              freshTests[spec.id] = res;
              freshPerModel[res.wireId] = res.ok ? 'available' : 'unavailable';
              if (res.status === 'auth') authHit = true;
            }
          };
          await Promise.all(Array.from({ length: Math.min(5, specsToTest.length) }, worker));
          discovery.testResults = freshTests;
          discovery.perModel = freshPerModel;
          discovery.updatedAt = new Date().toISOString();
          const passed = Object.values(freshTests).filter((x) => x.ok).length;
          if (authHit) discovery.error = 'Upstream authentication failed during model test';
          console.log(`[models] live hi-test complete: ${passed}/${specsToTest.length} models working`);
        } else {
          console.log(`[models] discovered ${ids.length} upstream wire id(s) via ${source}`);
        }
        discovery.status = 'ready';
        saveProbeCache();
      } else {
        discovery.error = inconclusive
          ? 'All model probes were inconclusive (network or upstream error)'
          : 'Could not reach upstream for model discovery';
        discovery.status = discovery.ids ? 'ready' : 'error';
      }
    } catch (e) {
      discovery.error = String(e?.message || e);
      discovery.status = discovery.ids ? 'ready' : 'error';
    } finally {
      probingNow = false;
      probingPromise = null;
    }
  })();
  await probingPromise;
  return getModelDiscovery();
}

export async function testSingleModel(modelId) {
  const cfg = getConfig();
  const spec = specById(modelId, cfg);
  if (!spec) throw new Error('Model not found: ' + modelId);
  const res = await testModelWithHi(spec, cfg);
  if (discovery.baseUrl !== cfg.baseUrl) discovery.testResults = {};
  discovery.baseUrl = cfg.baseUrl;
  discovery.testResults[spec.id] = res;
  discovery.perModel[res.wireId] = res.ok ? 'available' : 'unavailable';
  discovery.updatedAt = new Date().toISOString();
  saveProbeCache();
  return res;
}

// Kick a background probe on first use, hourly, or when the endpoint/token changes.
function maybeKickProbe(cfg) {
  if (probingNow) return;
  const fp = probeFingerprint(cfg);
  const due = fp !== lastFingerprint || Date.now() - lastProbeAttempt > 3600_000;
  if (!due || Date.now() - lastProbeAttempt < 15_000) return;
  lastProbeAttempt = Date.now();
  lastFingerprint = fp;
  refreshModelCatalog().catch(() => {});
}

export function startModelDiscovery() {
  refreshModelCatalog().catch(() => {});
  const t = setInterval(() => { refreshModelCatalog().catch(() => {}); }, 3600_000);
  t.unref?.();
  return t;
}

export function getModelDiscovery() {
  const cfg = getConfig();
  const cat = computeCatalogSpecs(cfg);
  const allCat = computeCatalogSpecs(cfg, { includeFailed: true });
  const usable = Boolean(discovery.ids && discovery.baseUrl === cfg.baseUrl);
  const testMap = discovery.baseUrl === cfg.baseUrl ? (discovery.testResults || {}) : {};
  const testList = allCat.list.map((s) => {
    const r = testMap[s.id];
    const bill = billingForSpec(s, cfg);
    const catId = s.category || classifyModelCategory(s.id);
    return r
      ? { ...r, name: s.name, category: catId, bare: Boolean(s.bare), efforts: s.efforts || ['medium'], hasFast: Boolean(s.hasFast), description: s.description || '', billing: bill }
      : { id: s.id, name: s.name, category: catId, bare: Boolean(s.bare), efforts: s.efforts || ['medium'], hasFast: Boolean(s.hasFast), description: s.description || '', wireId: representativeWireIdForSpec(s, cfg), ok: null, status: 'untested', httpStatus: 0, ms: null, reply: '', error: null, testedAt: null, billing: bill };
  });
  const testedCount = testList.filter((x) => x.ok !== null).length;
  const passedCount = testList.filter((x) => x.ok === true).length;
  const failedCount = testList.filter((x) => x.ok === false).length;
  return {
    status: discovery.status,
    probing: probingNow,
    source: usable ? (discovery.cached ? 'cache' : discovery.source) : 'fallback',
    updatedAt: discovery.updatedAt,
    error: discovery.error,
    baseUrl: cfg.baseUrl,
    modelCount: cat.list.length,
    totalDiscovered: allCat.list.length,
    dynamicCount: cat.dynamic.length,
    testedCount,
    passedCount,
    failedCount,
    testList,
    perModel: discovery.perModel,
  };
}

// ---- persisted model selector state ---------------------------------------
function defaultChatState() {
  const parsed = parseModelString(getConfig().model);
  const spec = specById(parsed.baseId) || MODEL_SPECS[0];
  const effort = clampEffort(parsed.effort || 'medium', spec.efforts);
  return {
    id: 'chat',
    model: spec.id,
    selection_source: 'user_setting',
    thinking: { type: 'effort', effort },
    thinking_by_model: [{ id: spec.id, thinking: { type: 'effort', effort } }],
    fast_mode: parsed.fast && spec.hasFast ? 'fast' : 'off',
  };
}

let selectorStates = new Map();
try {
  const saved = JSON.parse(fs.readFileSync(STATE_STORE, 'utf8'));
  if (Array.isArray(saved)) {
    for (const s of saved) if (s?.id) selectorStates.set(s.id, s);
  }
} catch {}
if (!selectorStates.has('chat')) selectorStates.set('chat', defaultChatState());

function saveSelectorStates() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_STORE, JSON.stringify([...selectorStates.values()], null, 2));
  } catch (e) { console.error('save selector state failed', e); }
}

export function getModelSelectorConfig() {
  const cfg = getConfig();
  maybeKickProbe(cfg);
  const models = computeCatalogSpecs(cfg).list.map(toCatalogEntry);
  return [{ id: 'chat', revision: 'fishapi-v1', models }];
}
export const getModelSelectorState = () => [...selectorStates.values()];

export function selectModelState(patch) {
  return patchSelectorState('chat', patch || {});
}

export function getModelCatalogPayload() {
  const cfg = getConfig();
  maybeKickProbe(cfg);
  const disc = getModelDiscovery();
  const state = selectorStates.get('chat') || defaultChatState();
  const hasAnyPass = disc.testList.some((m) => m.ok === true);
  const models = disc.testList.map((m) => ({
    ...m,
    hiddenByTest: Boolean(hasAnyPass && m.ok === false),
  }));
  const cats = [
    { id: 'gpt', nameZh: 'GPT', nameEn: 'GPT' },
    { id: 'gemini', nameZh: 'Gemini', nameEn: 'Gemini' },
    { id: 'claude', nameZh: 'Claude', nameEn: 'Claude' },
    { id: 'cn', nameZh: '国模', nameEn: 'Chinese' },
  ];
  if (models.some((m) => m.category === 'other')) {
    cats.push({ id: 'other', nameZh: '其他', nameEn: 'Other' });
  }
  const activeSpec = specById(state.model, cfg);
  const perModelEffort = state.thinking_by_model?.find((x) => x.id === state.model)?.thinking?.effort;
  const activeEffort = activeSpec?.bare
    ? null
    : clampEffort(perModelEffort || state.thinking?.effort || 'medium', activeSpec?.efforts || ['medium']);
  return {
    active: {
      model: state.model,
      name: activeSpec?.name || prettifyModelName(state.model),
      category: activeSpec?.category || classifyModelCategory(state.model),
      effort: activeEffort,
      efforts: activeSpec?.bare ? [] : (activeSpec?.efforts || ['medium']),
      bare: Boolean(activeSpec?.bare),
      hasFast: Boolean(activeSpec?.hasFast),
      fast_mode: state.fast_mode === 'fast' && activeSpec?.hasFast ? 'fast' : 'off',
    },
    discovery: {
      status: disc.status,
      probing: disc.probing,
      source: disc.source,
      updatedAt: disc.updatedAt,
      error: disc.error,
      modelCount: disc.modelCount,
      totalDiscovered: disc.totalDiscovered,
      testedCount: disc.testedCount,
      passedCount: disc.passedCount,
      failedCount: disc.failedCount,
    },
    categories: cats,
    models,
  };
}

function patchSelectorState(surface, patch) {
  const cur = selectorStates.get(surface) || defaultChatState();
  const next = { ...cur, id: surface };
  if (typeof patch?.model === 'string' && patch.model) {
    next.model = patch.model;
    next.selection_source = 'user_setting';
  }
  if (patch?.thinking && typeof patch.thinking === 'object') next.thinking = patch.thinking;
  if (typeof patch?.fast_mode === 'string') next.fast_mode = patch.fast_mode;
  const spec = specById(next.model);
  if (spec) {
    const clamped = clampEffort(next.thinking?.effort || 'medium', spec.efforts);
    next.thinking = { type: 'effort', effort: clamped };
    const list = Array.isArray(next.thinking_by_model) ? [...next.thinking_by_model] : [];
    const idx = list.findIndex((x) => x.id === next.model);
    if (idx >= 0) list[idx] = { ...list[idx], thinking: next.thinking };
    else list.push({ id: next.model, thinking: next.thinking });
    next.thinking_by_model = list;
    if (!spec.hasFast) next.fast_mode = 'off';
  }
  selectorStates.set(surface, next);
  saveSelectorStates();
  return next;
}

export function resolveUpstreamModel(askedModel, askedEffort, cfg) {
  const state = selectorStates.get('chat') || defaultChatState();
  const parsedAsked = askedModel ? parseModelString(askedModel) : null;
  const parsedDefault = parseModelString(cfg.model);
  const catalog = computeCatalogSpecs(cfg).list;

  if (askedModel && !specById(askedModel, cfg) && parsedAsked.baseId === askedModel) {
    return { wireModel: askedModel, uiModel: askedModel, effort: askedEffort || 'medium' };
  }

  const baseId = (parsedAsked && specById(parsedAsked.baseId, cfg) ? parsedAsked.baseId : null) ||
    (specById(state.model, cfg) ? state.model : parsedDefault.baseId);
  let spec = specById(baseId, cfg);
  if (!spec) return { wireModel: cfg.model, uiModel: cfg.model, effort: askedEffort || 'medium' };

  // If the selected model is unavailable upstream, fall back gracefully to the configured
  // default (or the first available model). Persisted selector state is left untouched,
  // so the user's selection restores itself if the model becomes available again.
  if (catalog.length && !catalog.some((s) => s.id === spec.id)) {
    const defSpec = specById(parsedDefault.baseId, cfg);
    spec = (defSpec && catalog.some((s) => s.id === defSpec.id) ? defSpec : catalog[0]) || spec;
  }

  const perModelEffort = state.thinking_by_model?.find((x) => x.id === spec.id)?.thinking?.effort;
  const rawEffort = askedEffort || parsedAsked?.effort || perModelEffort || state.thinking?.effort || parsedDefault.effort || 'medium';
  const effort = clampEffort(rawEffort, spec.efforts);
  const fast = spec.hasFast && (parsedAsked?.fast || state.fast_mode === 'fast');

  let wireModel = spec.id;
  if (!spec.bare && (cfg.useEffortSuffix || spec.forceSuffix)) {
    if (spec.wirePrefix && spec.wireSuffix) wireModel = `${spec.wirePrefix}-${effort}${spec.wireSuffix}`;
    else wireModel = `${spec.id}-${effort}${fast ? '-fast' : ''}`;
  }
  return { wireModel, uiModel: spec.id, effort, fast };
}

const bootstrap = () => ({
  model_selector_config: getModelSelectorConfig(),
  model_selector_state: getModelSelectorState(),
  account: getAccount(),
  statsig: { cache_key: 'local', values: { feature_gates: {}, dynamic_configs: {}, layer_configs: {}, param_stores: {}, has_updates: true, time: Date.now(), evaluated_keys: {}, hash_used: 'djb2' } },
  growthbook: { features: {}, experiments: [] },
  locale: 'en-US',
  org_growthbook: { features: {}, experiments: [] },
});

// ---- helpers --------------------------------------------------------------
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const readRawBody = (req, maxBytes = 120 * 1024 * 1024) => new Promise((resolve, reject) => {
  const chunks = [];
  let total = 0;
  req.on('data', (c) => {
    total += c.length;
    if (total > maxBytes) { req.destroy(); return reject(new Error('Payload too large')); }
    chunks.push(c);
  });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
export const readBody = async (req) => {
  try {
    const raw = await readRawBody(req, 20 * 1024 * 1024);
    return JSON.parse(raw.toString('utf8') || 'null');
  } catch { return null; }
};

// ---- file upload store (data/uploads/, git-ignored) -----------------------
const uploads = new Map(); // file_uuid -> metadata
try {
  for (const u of JSON.parse(fs.readFileSync(UPLOAD_INDEX_PATH, 'utf8'))) {
    if (u?.file_uuid) uploads.set(u.file_uuid, u);
  }
} catch {}
const saveUploads = () => {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(UPLOAD_INDEX_PATH, JSON.stringify([...uploads.values()], null, 2));
  } catch (e) { console.error('save uploads failed', e); }
};

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-msvideo', 'video/x-m4v', 'video/ogg', 'video/3gpp', 'video/mpeg']);
const EXT_MIMES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.ogv': 'video/ogg', '.3gp': 'video/3gpp', '.mpeg': 'video/mpeg', '.mpg': 'video/mpeg',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.csv': 'text/csv', '.html': 'text/html', '.htm': 'text/html',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/typescript', '.tsx': 'text/typescript',
  '.jsx': 'text/javascript', '.py': 'text/x-python', '.css': 'text/css', '.xml': 'application/xml',
  '.yaml': 'text/yaml', '.yml': 'text/yaml', '.sh': 'text/x-shellscript', '.sql': 'text/x-sql',
  '.go': 'text/x-go', '.rs': 'text/x-rust', '.java': 'text/x-java', '.c': 'text/x-c', '.cpp': 'text/x-c++',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.rtf': 'application/rtf',
};

function guessMime(filename, headerMime) {
  if (headerMime && headerMime !== 'application/octet-stream') {
    return headerMime === 'image/jpg' ? 'image/jpeg' : headerMime;
  }
  const ext = path.extname(filename || '').toLowerCase();
  return EXT_MIMES[ext] || headerMime || 'application/octet-stream';
}

function imageDims(buf, mime) {
  try {
    if (mime === 'image/png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (mime === 'image/gif' && buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (mime === 'image/jpeg' && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        if (len < 2) break;
        i += 2 + len;
      }
    }
    if (mime === 'image/webp' && buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && buf.length >= 30) {
        return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
    }
  } catch {}
  return { width: 800, height: 600 };
}

// Zero-dependency binary multipart/form-data parser
function parseMultipart(buf, contentType) {
  const m = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!m) return [];
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  const parts = [];
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    pos += boundary.length;
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break; // --
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) pos += 2;
    const headerEnd = buf.indexOf('\r\n\r\n', pos);
    if (headerEnd === -1) break;
    const headerStr = buf.slice(pos, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;
    const nextPos = buf.indexOf(boundary, dataStart);
    if (nextPos === -1) break;
    let dataEnd = nextPos;
    if (buf[dataEnd - 2] === 0x0d && buf[dataEnd - 1] === 0x0a) dataEnd -= 2;
    const headers = {};
    for (const line of headerStr.split('\r\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    const cd = headers['content-disposition'] || '';
    const nameMatch = cd.match(/\bname="([^"]+)"/);
    const fnMatch = cd.match(/\bfilename="([^"]*)"/);
    parts.push({
      name: nameMatch ? nameMatch[1] : '',
      filename: fnMatch ? fnMatch[1] : '',
      contentType: headers['content-type'] || 'application/octet-stream',
      data: buf.slice(dataStart, dataEnd),
    });
    pos = nextPos;
  }
  return parts;
}

const BINARY_EXTS = new Set(['.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.odt', '.ods', '.odp', '.pdf', '.zip', '.gz', '.tar', '.rar', '.7z', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.mp4', '.mov', '.wav', '.rtf']);

function isLikelyText(buf, mime, filename) {
  const ext = path.extname(filename || '').toLowerCase();
  if (BINARY_EXTS.has(ext)) return false;
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) return false; // ZIP / OOXML magic
  if (/^text\/|^application\/(?:json|xml|javascript|x-javascript|typescript|yaml|x-yaml|csv|sql|x-sh)|\+(?:xml|json)$/i.test(mime || '')) return true;
  if (EXT_MIMES[ext]?.startsWith('text/')) return true;
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  let nul = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) nul++;
  return nul === 0 && sample.length > 0;
}

// Pure-JS zero-dependency ZIP Central Directory reader (works cross-platform on macOS, Windows, Linux)
function readZipEntries(buf) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return entries;
  const cdCount = buf.readUInt16LE(eocd + 10);
  let cdOff = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < cdCount && cdOff + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cdOff) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOff + 10);
    let compSize = buf.readUInt32LE(cdOff + 20);
    const nameLen = buf.readUInt16LE(cdOff + 28);
    const extraLen = buf.readUInt16LE(cdOff + 30);
    const commentLen = buf.readUInt16LE(cdOff + 32);
    let localOff = buf.readUInt32LE(cdOff + 42);
    const name = buf.subarray(cdOff + 46, cdOff + 46 + nameLen).toString('utf8');
    // ZIP64: real sizes/offsets live in the 0x0001 extra field when the 32-bit fields are saturated
    if ((compSize === 0xffffffff || localOff === 0xffffffff || buf.readUInt32LE(cdOff + 24) === 0xffffffff) && extraLen > 0) {
      const exOff = cdOff + 46 + nameLen;
      const needUsize = buf.readUInt32LE(cdOff + 24) === 0xffffffff;
      const needCsize = compSize === 0xffffffff;
      const needOff = localOff === 0xffffffff;
      for (let x = exOff; x + 4 <= exOff + extraLen && x + 4 <= buf.length;) {
        const id = buf.readUInt16LE(x);
        const sz = buf.readUInt16LE(x + 2);
        if (x + 4 + sz > buf.length) break;
        if (id === 0x0001) {
          let p = x + 4;
          const end = x + 4 + sz;
          const take = () => (p + 8 <= end ? Number(buf.readBigUInt64LE(p)) : null);
          if (needUsize) { p += 8; } // uncompressed size (not needed for extraction)
          if (needCsize && p <= end) { const v = take(); if (v != null) compSize = v; p += 8; }
          if (needOff && p <= end) { const v = take(); if (v != null) localOff = v; p += 8; }
          break;
        }
        x += 4 + sz;
      }
    }
    cdOff += 46 + nameLen + extraLen + commentLen;

    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) continue;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) entries.set(name, raw);
      else if (method === 8) entries.set(name, zlib.inflateRawSync(raw));
    } catch {}
  }
  return entries;
}

function xmlToPlainText(xml, { paraTag = 'w:p', cellTag = 'w:tc', rowTag = 'w:tr', tabTag = 'w:tab', brTag = 'w:br', tblTag = 'w:tbl' } = {}) {
  const decodeEntities = (s) => s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));

  let s = String(xml || '');

  // Flatten tables structurally BEFORE the generic tag stripping: without this the per-paragraph
  // newline fires inside every cell, shredding rows into one-cell-per-line garbage with dangling tabs.
  // Innermost tables are flattened first so nested tables resolve outward.
  if (tblTag) {
    const tabRe = new RegExp(`<${tabTag}\\b[^>]*/?>`, 'g');
    const brRe = new RegExp(`<${brTag}\\b[^>]*/?>`, 'g');
    const pEndRe = new RegExp(`</${paraTag}>`, 'g');
    const rowRe = new RegExp(`<${rowTag}\\b[^>]*>([\\s\\S]*?)<\\/${rowTag}>`, 'g');
    const cellRe = new RegExp(`<${cellTag}\\b[^>]*>([\\s\\S]*?)<\\/${cellTag}>`, 'g');
    const tblRe = new RegExp(`<${tblTag}\\b[^>]*>((?:(?!<${tblTag}\\b)[\\s\\S])*?)<\\/${tblTag}>`, 'g');
    const cellText = (frag) =>
      decodeEntities(frag.replace(tabRe, ' ').replace(brRe, ' ').replace(pEndRe, ' ').replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
    const renderTable = (frag) => {
      const rows = [];
      for (const rm of frag.matchAll(rowRe)) {
        const cells = [];
        for (const cm of rm[1].matchAll(cellRe)) cells.push(cellText(cm[1]));
        if (cells.some(Boolean)) rows.push(cells.join('\t'));
      }
      return rows.join('\n');
    };
    let prev;
    do {
      prev = s;
      s = s.replace(tblRe, (m, inner) => `\n${renderTable(inner)}\n`);
    } while (s !== prev);
  }

  return decodeEntities(
    s
      .replace(new RegExp(`<${tabTag}\\b[^>]*/?>`, 'g'), '\t')
      .replace(new RegExp(`<${brTag}\\b[^>]*/?>`, 'g'), '\n')
      .replace(new RegExp(`</${cellTag}>`, 'g'), '\t')
      .replace(new RegExp(`</${rowTag}>`, 'g'), '\n')
      .replace(new RegExp(`</${paraTag}>`, 'g'), '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractOfficeZipText(buf, ext) {
  const files = readZipEntries(buf);
  if (!files.size) return '';
  if (ext === '.docx' || files.has('word/document.xml')) {
    const names = [...files.keys()].filter((n) => /^word\/(header\d*|document|footnotes|endnotes|footer\d*)\.xml$/i.test(n));
    const order = (n) => (n.includes('header') ? 0 : n === 'word/document.xml' ? 1 : n.includes('footnote') ? 2 : n.includes('endnote') ? 3 : 4);
    names.sort((a, b) => order(a) - order(b) || a.localeCompare(b, undefined, { numeric: true }));
    return names.map((n) => xmlToPlainText(files.get(n).toString('utf8'))).filter(Boolean).join('\n\n').slice(0, 200000);
  }
  if (ext === '.pptx' || [...files.keys()].some((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))) {
    const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return slides.map((n, i) => {
      const txt = xmlToPlainText(files.get(n).toString('utf8'), { paraTag: 'a:p', cellTag: 'a:tc', rowTag: 'a:tr', tabTag: 'a:tab', brTag: 'a:br', tblTag: 'a:tbl' });
      return txt ? `--- Slide ${i + 1} ---\n${txt}` : '';
    }).filter(Boolean).join('\n\n').slice(0, 200000);
  }
  if (ext === '.xlsx' || files.has('xl/workbook.xml')) {
    const shared = [];
    if (files.has('xl/sharedStrings.xml')) {
      const ssXml = files.get('xl/sharedStrings.xml').toString('utf8');
      for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
        shared.push(xmlToPlainText(m[1], { paraTag: 't' }));
      }
    }
    const sheets = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const out = [];
    for (let si = 0; si < sheets.length; si++) {
      const xml = files.get(sheets[si]).toString('utf8');
      const rows = [];
      for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells = [];
        for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
          const attrs = cm[1], inner = cm[2];
          const type = (attrs.match(/\bt="([^"]+)"/) || [])[1];
          if (type === 's') {
            const idx = Number((inner.match(/<v>(\d+)<\/v>/) || [])[1]);
            cells.push(shared[idx] ?? '');
          } else if (type === 'inlineStr') {
            cells.push(xmlToPlainText(inner, { paraTag: 't' }));
          } else {
            cells.push(((inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1] || '').trim());
          }
        }
        if (cells.some(Boolean)) rows.push(cells.join('\t'));
      }
      if (rows.length) out.push(`--- Sheet ${si + 1} ---\n${rows.join('\n')}`);
    }
    return out.join('\n\n').slice(0, 200000);
  }
  if (files.has('content.xml')) {
    return xmlToPlainText(files.get('content.xml').toString('utf8'), { paraTag: 'text:p', cellTag: 'table:table-cell', rowTag: 'table:table-row', tabTag: 'text:tab', brTag: 'text:line-break', tblTag: 'table:table' }).slice(0, 200000);
  }
  return '';
}

// ---- Pure-Node PNG encoder (zero native deps; works on macOS & Windows) ----
const PNG_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function pngCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(pngCrc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePixelsToPng(rawPixels, width, height, channels = 4, maxDim = 1400) {
  if (!rawPixels || !width || !height) return null;
  const ch = channels === 1 || channels === 3 || channels === 4 ? channels : 4;
  let outW = width;
  let outH = height;
  if (Math.max(width, height) > maxDim) {
    const scale = maxDim / Math.max(width, height);
    outW = Math.max(1, Math.round(width * scale));
    outH = Math.max(1, Math.round(height * scale));
  }
  const colorType = ch === 1 ? 0 : ch === 3 ? 2 : 6;
  const stride = outW * ch;
  const scanlines = Buffer.alloc((stride + 1) * outH);
  for (let y = 0; y < outH; y++) {
    const srcY = Math.min(height - 1, Math.floor((y * height) / outH));
    const rowOff = y * (stride + 1);
    scanlines[rowOff] = 0; // filter: None
    if (outW === width && outH === height) {
      const srcOff = srcY * width * ch;
      for (let i = 0; i < stride; i++) scanlines[rowOff + 1 + i] = rawPixels[srcOff + i] ?? 0;
    } else {
      for (let x = 0; x < outW; x++) {
        const srcX = Math.min(width - 1, Math.floor((x * width) / outW));
        const srcIdx = (srcY * width + srcX) * ch;
        const dstIdx = rowOff + 1 + x * ch;
        for (let c = 0; c < ch; c++) scanlines[dstIdx + c] = rawPixels[srcIdx + c] ?? 0;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  const idat = zlib.deflateSync(scanlines, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Extract embedded images inside Office ZIP archives (.docx, .pptx, .xlsx, .odt, .odp)
export function extractOfficeZipImages(buf, ext = '', { maxImages = 8, maxTotalBytes = 12 * 1024 * 1024 } = {}) {
  const files = readZipEntries(buf);
  if (!files.size) return [];
  const mediaEntries = [...files.entries()]
    .filter(([name]) => /^(?:word|ppt|xl)\/media\/.+\.(png|jpe?g|webp|gif)$/i.test(name) || /^Pictures\/.+\.(png|jpe?g|webp|gif)$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const out = [];
  const seen = new Set();
  let totalBytes = 0;
  for (const [name, data] of mediaEntries) {
    if (out.length >= maxImages) break;
    if (!Buffer.isBuffer(data) || data.length < 512 || data.length > 5 * 1024 * 1024) continue;
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    if (seen.has(hash)) continue;
    seen.add(hash);
    if (totalBytes + data.length > maxTotalBytes) break;
    const imgExt = path.extname(name).toLowerCase();
    const mediaType = imgExt === '.png' ? 'image/png' : imgExt === '.webp' ? 'image/webp' : imgExt === '.gif' ? 'image/gif' : 'image/jpeg';
    totalBytes += data.length;
    out.push({
      label: path.basename(name),
      media_type: mediaType,
      data: data.toString('base64'),
      size: data.length,
    });
  }
  return out;
}

// Extract embedded raster images from PDF pages via unpdf (cross-platform pure JS + PNG encoder)
export async function extractPdfImages(buf, filename = 'document.pdf', { maxImages = 8, maxPages = 12, maxTotalBytes = 12 * 1024 * 1024 } = {}) {
  try {
    if (!unpdfModPromise) unpdfModPromise = import('unpdf');
    const { getDocumentProxy, extractImages } = await unpdfModPromise;
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const totalPages = Math.min(Number(pdf?.numPages || 0), maxPages);
    const out = [];
    const seen = new Set();
    let totalBytes = 0;
    try {
      for (let p = 1; p <= totalPages && out.length < maxImages; p++) {
        let imgs = [];
        try { imgs = await extractImages(pdf, p); } catch { continue; }
        for (let idx = 0; idx < imgs.length && out.length < maxImages; idx++) {
          const im = imgs[idx];
          if (!im || !im.data || !im.width || !im.height) continue;
          if (im.width < 48 || im.height < 48) continue; // skip tiny decorative icons/spacers
          const png = encodePixelsToPng(im.data, im.width, im.height, im.channels || 4, 1400);
          if (!png || png.length < 256 || png.length > 5 * 1024 * 1024) continue;
          const hash = crypto.createHash('sha256').update(png).digest('hex');
          if (seen.has(hash)) continue;
          seen.add(hash);
          if (totalBytes + png.length > maxTotalBytes) break;
          totalBytes += png.length;
          out.push({
            label: `Page ${p} figure ${idx + 1} (${im.width}x${im.height})`,
            media_type: 'image/png',
            data: png.toString('base64'),
            size: png.length,
          });
        }
      }
    } finally {
      try { await pdf.destroy?.(); } catch {}
    }
    return out;
  } catch (e) {
    console.warn(`[extract] extractPdfImages failed for ${filename}: ${e.message || e}`);
    return [];
  }
}

// Per-upload cached visual frames (video keyframes or browser-rendered PDF page images)
const framesFilePath = (fileUuid) => path.join(UPLOADS_DIR, `${fileUuid}.frames.json`);

export function saveUploadFrames(fileUuid, payload = {}) {
  const rec = uploads.get(fileUuid);
  if (!rec) throw new Error('Upload not found');
  const rawFrames = Array.isArray(payload.frames) ? payload.frames : [];
  const frames = [];
  for (const fr of rawFrames.slice(0, 8)) {
    const data = String(fr?.data || '').replace(/^data:image\/[^;]+;base64,/i, '').trim();
    if (!data || data.length > 6 * 1024 * 1024) continue;
    const mediaType = IMAGE_MIMES.has(fr?.media_type) ? (fr.media_type === 'image/jpg' ? 'image/jpeg' : fr.media_type) : 'image/jpeg';
    frames.push({
      label: String(fr?.label || `Frame ${frames.length + 1}`).slice(0, 120),
      media_type: mediaType,
      data,
    });
  }
  const meta = payload.meta && typeof payload.meta === 'object' ? {
    duration: Number.isFinite(Number(payload.meta.duration)) ? Number(payload.meta.duration) : null,
    width: Number.isFinite(Number(payload.meta.width)) ? Number(payload.meta.width) : null,
    height: Number.isFinite(Number(payload.meta.height)) ? Number(payload.meta.height) : null,
    pages: Number.isFinite(Number(payload.meta.pages)) ? Number(payload.meta.pages) : null,
  } : {};
  const saved = { kind: String(payload.kind || 'frames'), meta, frames, updated_at: iso() };
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(framesFilePath(fileUuid), JSON.stringify(saved));
  console.log(`[upload:frames] ${rec.file_name} (${saved.kind}) -> ${frames.length} frame(s)`);
  return { ok: true, count: frames.length, meta };
}

export function loadUploadFrames(fileUuid) {
  try {
    const fp = framesFilePath(fileUuid);
    if (!fs.existsSync(fp)) return null;
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed && Array.isArray(parsed.frames) && parsed.frames.length) return parsed;
  } catch {}
  return null;
}

// Server-side ffmpeg fallback for video uploads when browser didn't pre-extract frames (e.g. API tests or MKV)
async function extractVideoFramesFfmpeg(filePath, fileUuid, filename, maxFrames = 6) {
  const cached = loadUploadFrames(fileUuid);
  if (cached) return cached;
  const tmpDir = path.join(UPLOADS_DIR, `vframes-${crypto.randomUUID().slice(0, 8)}`);
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    let duration = null;
    let width = null;
    let height = null;
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format=duration',
        '-of', 'json', filePath,
      ], { timeout: 10000 });
      const info = JSON.parse(stdout || '{}');
      duration = Number(info?.format?.duration) || null;
      width = Number(info?.streams?.[0]?.width) || null;
      height = Number(info?.streams?.[0]?.height) || null;
    } catch {}
    const fpsArg = duration && duration > 0.5 ? `fps=${Math.max(0.2, Math.min(2, maxFrames / duration)).toFixed(3)}` : 'fps=1';
    await execFileAsync('ffmpeg', [
      '-y', '-i', filePath,
      '-vf', `${fpsArg},scale='min(960,iw)':-2`,
      '-frames:v', String(maxFrames),
      '-q:v', '4',
      path.join(tmpDir, 'frame_%02d.jpg'),
    ], { timeout: 30000 });
    const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.jpg')).sort();
    const frames = files.map((f, idx) => ({
      label: duration ? `Frame ${idx + 1}/${files.length} (~${((duration * (idx + 0.5)) / files.length).toFixed(1)}s)` : `Frame ${idx + 1}/${files.length}`,
      media_type: 'image/jpeg',
      data: fs.readFileSync(path.join(tmpDir, f)).toString('base64'),
    }));
    if (frames.length) {
      saveUploadFrames(fileUuid, { kind: 'video', meta: { duration, width, height }, frames });
      return loadUploadFrames(fileUuid);
    }
  } catch (e) {
    console.warn(`[video] ffmpeg fallback unavailable for ${filename}: ${e.message || e}`);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
  return null;
}

let unpdfModPromise = null;
async function extractPdfText(buf, filename) {
  try {
    if (!unpdfModPromise) unpdfModPromise = import('unpdf');
    const { getDocumentProxy, extractText } = await unpdfModPromise;
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    try {
      const { totalPages, text } = await extractText(pdf, { mergePages: false });
      const pages = Array.isArray(text) ? text : [String(text || '')];
      const joined = pages.length > 1
        ? pages.map((p, i) => `--- Page ${i + 1} / ${totalPages || pages.length} ---\n${String(p || '').trim()}`).filter((s) => s.length > 0).join('\n\n')
        : String(pages[0] || '').trim();
      if (joined.trim()) return joined.slice(0, 200000);
    } finally {
      try { await pdf.destroy?.(); } catch {}
    }
  } catch (e) {
    console.warn(`[extract] unpdf failed for ${filename}: ${e.message || e}`);
  }
  // Fallback: pdftotext CLI if installed on the system
  const tmp = path.join(UPLOADS_DIR, `tmp-${crypto.randomUUID()}.pdf`);
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(tmp, buf);
    const { stdout } = await execFileAsync('pdftotext', [tmp, '-'], { maxBuffer: 10 * 1024 * 1024, timeout: 15000 });
    return String(stdout || '').trim().slice(0, 200000);
  } catch {
    return '';
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

export async function extractTextFromBuffer(buf, mime, filename) {
  const ext = path.extname(filename || '').toLowerCase();
  if (ext === '.pdf' || /^application\/pdf$/i.test(mime || '')) {
    const extracted = await extractPdfText(buf, filename);
    if (extracted) return extracted;
  }
  // Pure-JS cross-platform extraction for OOXML / OpenDocument (.docx, .pptx, .xlsx, .odt, etc.)
  // Never throws: a malformed archive must degrade to the caller's placeholder text, not a 500.
  if (['.docx', '.pptx', '.xlsx', '.odt', '.ods', '.odp'].includes(ext) || /openxmlformats|opendocument/i.test(mime || '')) {
    try {
      const extracted = extractOfficeZipText(buf, ext);
      if (extracted) return extracted;
    } catch (e) {
      console.warn(`[extract] office extraction failed for ${filename}: ${e.message || e}`);
    }
  }
  if (isLikelyText(buf, mime, filename)) {
    return buf.toString('utf8').slice(0, 200000);
  }
  if (['.docx', '.doc', '.rtf', '.odt', '.webarchive', '.html', '.htm'].includes(ext) && process.platform === 'darwin') {
    const tmp = path.join(UPLOADS_DIR, `tmp-${crypto.randomUUID()}${ext}`);
    try {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      fs.writeFileSync(tmp, buf);
      const { stdout } = await execFileAsync('textutil', ['-convert', 'txt', '-stdout', tmp], { maxBuffer: 10 * 1024 * 1024, timeout: 10000 });
      return stdout.slice(0, 200000);
    } catch {
      return '';
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
  return '';
}

function uploadRecordToClientFile(rec, orgId = ORG) {
  if (rec.file_kind === 'image') {
    const asset = {
      url: `/api/${orgId}/files/${rec.file_uuid}/preview`,
      file_variant: 'preview',
      primary_color: '#f3f3f3',
      image_width: rec.width || 800,
      image_height: rec.height || 600,
    };
    return {
      file_kind: 'image',
      file_uuid: rec.file_uuid,
      file_name: rec.file_name,
      created_at: rec.created_at,
      size_bytes: rec.size_bytes,
      preview_asset: asset,
      thumbnail_asset: { ...asset, file_variant: 'thumbnail' },
    };
  }
  return {
    file_kind: 'blob',
    file_uuid: rec.file_uuid,
    file_name: rec.file_name,
    created_at: rec.created_at,
    size_bytes: rec.size_bytes,
  };
}

async function handleUpload(req, res, orgId, projectUuid = null) {
  const raw = await readRawBody(req);
  const parts = parseMultipart(raw, req.headers['content-type']);
  const filePart = parts.find((x) => x.name === 'file') || parts.find((x) => x.filename) || parts[0];
  if (!filePart) return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Missing file field' } });

  const fileUuid = crypto.randomUUID();
  const filename = path.basename(filePart.filename || 'upload.bin');
  const mime = guessMime(filename, filePart.contentType);
  const isImage = IMAGE_MIMES.has(mime);
  const dims = isImage ? imageDims(filePart.data, mime) : null;

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, fileUuid), filePart.data);

  const rec = {
    file_uuid: fileUuid,
    file_kind: isImage ? 'image' : 'blob',
    file_name: filename,
    mime_type: mime,
    size_bytes: filePart.data.length,
    width: dims?.width,
    height: dims?.height,
    project_uuid: projectUuid || null,
    created_at: iso(),
  };
  uploads.set(fileUuid, rec);
  saveUploads();
  if (projectUuid && projects.has(projectUuid)) {
    const pr = projects.get(projectUuid);
    pr.file_uuids = [...new Set([...(pr.file_uuids || []), fileUuid])];
    pr.updated_at = iso();
    saveProjects();
  }
  console.log(`[upload] ${filename} (${mime}, ${filePart.data.length} bytes)${projectUuid ? ` proj=${projectUuid.slice(0, 8)}` : ''} -> ${fileUuid}`);
  return json(res, 200, uploadRecordToClientFile(rec, orgId));
}

async function handleConvertDocument(req, res) {
  const raw = await readRawBody(req);
  const parts = parseMultipart(raw, req.headers['content-type']);
  const filePart = parts.find((x) => x.name === 'file') || parts.find((x) => x.filename) || parts[0];
  if (!filePart) return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Missing file field' } });
  const filename = path.basename(filePart.filename || 'document.txt');
  const mime = guessMime(filename, filePart.contentType);
  const ext = path.extname(filename).toLowerCase();
  const extracted = await extractTextFromBuffer(filePart.data, mime, filename);

  // Extract embedded images from Office ZIP docs (.docx/.pptx/.xlsx/.odt/.odp) or PDFs sent via /convert_document
  let mediaMarker = '';
  let mediaCount = 0;
  try {
    let imgs = [];
    const isOfficeZip = ['.docx', '.pptx', '.xlsx', '.odt', '.ods', '.odp'].includes(ext) || /openxmlformats|opendocument/i.test(mime || '');
    if (isOfficeZip) imgs = extractOfficeZipImages(filePart.data, ext);
    else if (ext === '.pdf' || /^application\/pdf$/i.test(mime || '')) imgs = await extractPdfImages(filePart.data, filename);
    if (imgs.length) {
      const mediaId = 'docmedia-' + crypto.randomUUID();
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      fs.writeFileSync(path.join(UPLOADS_DIR, `${mediaId}.json`), JSON.stringify({
        file_name: filename,
        mime_type: mime,
        frames: imgs.map((im) => ({ label: im.label, media_type: im.media_type, data: im.data })),
        created_at: iso(),
      }));
      mediaMarker = `\n<!--FISH_MEDIA:${mediaId}-->`;
      mediaCount = imgs.length;
      console.log(`[convert_document] ${filename} -> extracted ${imgs.length} embedded image(s) (${mediaId})`);
    }
  } catch (e) {
    console.warn(`[convert_document] embedded image extraction failed for ${filename}: ${e.message || e}`);
  }

  const baseContent = extracted || (mediaCount
    ? `[Document ${filename}: ${mediaCount} embedded image(s) extracted for visual inspection]`
    : `[Binary file ${filename} (${mime}, ${filePart.data.length} bytes) — could not extract plain text]`);

  return json(res, 200, {
    file_name: filename,
    file_type: mime,
    file_size: filePart.data.length,
    extracted_content: baseContent + mediaMarker,
  });
}

export function getUploadInfo(fileUuid) {
  const rec = uploads.get(fileUuid);
  if (!rec) return null;
  const fp = path.join(UPLOADS_DIR, rec.file_uuid);
  if (!fs.existsSync(fp)) return null;
  return {
    file_uuid: rec.file_uuid,
    file_kind: rec.file_kind,
    file_name: rec.file_name,
    mime_type: rec.mime_type,
    size_bytes: rec.size_bytes,
    width: rec.width || null,
    height: rec.height || null,
    preview_url: `/api/${ORG}/files/${rec.file_uuid}/preview`,
  };
}

export function saveBufferAsUpload({ buffer, fileName = 'screenshot.png', mimeType = 'image/png' }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty image buffer');
  const fileUuid = crypto.randomUUID();
  const filename = path.basename(fileName || 'screenshot.png');
  const mime = guessMime(filename, mimeType);
  const isImage = IMAGE_MIMES.has(mime);
  const dims = isImage ? imageDims(buffer, mime) : null;
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, fileUuid), buffer);
  const rec = {
    file_uuid: fileUuid,
    file_kind: isImage ? 'image' : 'blob',
    file_name: filename,
    mime_type: mime,
    size_bytes: buffer.length,
    width: dims?.width,
    height: dims?.height,
    project_uuid: null,
    created_at: iso(),
  };
  uploads.set(fileUuid, rec);
  saveUploads();
  return getUploadInfo(fileUuid);
}

export async function handleLocalFileUpload(req) {
  const raw = await readRawBody(req);
  const parts = parseMultipart(raw, req.headers['content-type']);
  const filePart = parts.find((x) => x.name === 'file') || parts.find((x) => x.filename) || parts[0];
  if (!filePart) throw new Error('Missing file field');
  const fileUuid = crypto.randomUUID();
  const filename = path.basename(filePart.filename || 'upload.bin');
  const mime = guessMime(filename, filePart.contentType);
  const isImage = IMAGE_MIMES.has(mime);
  const dims = isImage ? imageDims(filePart.data, mime) : null;
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, fileUuid), filePart.data);
  const rec = {
    file_uuid: fileUuid,
    file_kind: isImage ? 'image' : 'blob',
    file_name: filename,
    mime_type: mime,
    size_bytes: filePart.data.length,
    width: dims?.width,
    height: dims?.height,
    project_uuid: null,
    created_at: iso(),
  };
  uploads.set(fileUuid, rec);
  saveUploads();
  console.log(`[upload:design] ${filename} (${mime}, ${filePart.data.length} bytes) -> ${fileUuid}`);
  return getUploadInfo(fileUuid);
}

async function buildSingleUploadBlocks(rec, buf, fp, { supportsNativePdf = false, origin = '', tagName = 'uploaded_file' } = {}) {
  const blocks = [];
  const ext = path.extname(rec.file_name || '').toLowerCase();
  if (IMAGE_MIMES.has(rec.mime_type)) {
    blocks.push({
      type: 'image',
      source: { type: 'base64', media_type: rec.mime_type === 'image/jpg' ? 'image/jpeg' : rec.mime_type, data: buf.toString('base64') },
    });
    if (origin) {
      blocks.push({
        type: 'text',
        text: `[Attached image: "${rec.file_name}"${rec.width && rec.height ? ` (${rec.width}x${rec.height})` : ''} — if the user wants this image embedded directly inside the designed HTML, you may use <img src="${origin}/api/${ORG}/files/${rec.file_uuid}/preview" alt="${rec.file_name}">.]`,
      });
    }
    return blocks;
  }

  // Video uploads: emit metadata + extracted visual keyframes (browser <video>+<canvas> or ffmpeg fallback)
  if (VIDEO_MIMES.has(rec.mime_type) || ['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi', '.ogv', '.3gp'].includes(ext)) {
    const vFrames = loadUploadFrames(rec.file_uuid) || await extractVideoFramesFfmpeg(fp, rec.file_uuid, rec.file_name);
    const meta = vFrames?.meta || {};
    const metaParts = [
      meta.duration ? `duration=${Number(meta.duration).toFixed(1)}s` : null,
      meta.width && meta.height ? `resolution=${meta.width}x${meta.height}` : null,
      `size=${rec.size_bytes} bytes`,
    ].filter(Boolean).join(', ');
    if (vFrames?.frames?.length) {
      blocks.push({
        type: 'text',
        text: `<uploaded_video name="${rec.file_name}" type="${rec.mime_type}" ${metaParts} extracted_keyframes="${vFrames.frames.length}">\nBelow are ${vFrames.frames.length} evenly-spaced visual keyframes extracted from the uploaded video "${rec.file_name}" (local path: ${fp}). Analyze the visual content, text, objects, colors, and progression across frames.\n</uploaded_video>`,
      });
      for (let i = 0; i < vFrames.frames.length; i++) {
        const fr = vFrames.frames[i];
        blocks.push({ type: 'text', text: `[Video "${rec.file_name}" — ${fr.label || `Keyframe ${i + 1}/${vFrames.frames.length}`}]` });
        blocks.push({ type: 'image', source: { type: 'base64', media_type: fr.media_type || 'image/jpeg', data: fr.data } });
      }
    } else {
      blocks.push({
        type: 'text',
        text: `[Uploaded video: "${rec.file_name}" (${rec.mime_type}, ${rec.size_bytes} bytes, local path: ${fp}) — the selected model does not have native video enabled on this relay and local keyframe extraction was unavailable (missing H.264 decoder / FFmpeg). Switch to a native-video model (e.g. Gemini) or install FFmpeg to inspect video frames.]`,
      });
    }
    return blocks;
  }

  // PDF uploads: native document block for Claude models; text + rendered/embedded images for all other vision models!
  if (rec.mime_type === 'application/pdf' || ext === '.pdf') {
    if (supportsNativePdf) {
      blocks.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') },
      });
      return blocks;
    }
    const extracted = await extractTextFromBuffer(buf, rec.mime_type, rec.file_name);
    const cachedPages = loadUploadFrames(rec.file_uuid);
    const pdfImages = cachedPages?.frames?.length
      ? cachedPages.frames
      : await extractPdfImages(buf, rec.file_name);
    if (extracted) {
      blocks.push({ type: 'text', text: `<${tagName} name="${rec.file_name}" type="application/pdf">\n${extracted}\n</${tagName}>` });
    }
    if (pdfImages.length) {
      blocks.push({
        type: 'text',
        text: `[Visual content from PDF "${rec.file_name}": ${pdfImages.length} ${cachedPages?.frames?.length ? 'rendered page image(s)' : 'embedded figure(s)'} attached below for visual inspection.]`,
      });
      for (let i = 0; i < pdfImages.length; i++) {
        const im = pdfImages[i];
        blocks.push({ type: 'text', text: `[PDF "${rec.file_name}" — ${im.label || `Image ${i + 1}/${pdfImages.length}`}]` });
        blocks.push({ type: 'image', source: { type: 'base64', media_type: im.media_type || 'image/png', data: im.data } });
      }
    } else if (!extracted) {
      blocks.push({
        type: 'text',
        text: `[Uploaded PDF: ${rec.file_name} (${rec.size_bytes} bytes) — no extractable text or embedded images found.]`,
      });
    }
    return blocks;
  }

  // Office documents (.docx, .pptx, .xlsx, .odt, .odp): extract BOTH text AND embedded images!
  const isOfficeZip = ['.docx', '.pptx', '.xlsx', '.odt', '.ods', '.odp'].includes(ext) || /openxmlformats|opendocument/i.test(rec.mime_type || '');
  const extracted = await extractTextFromBuffer(buf, rec.mime_type, rec.file_name);
  const embeddedImgs = isOfficeZip ? extractOfficeZipImages(buf, ext) : [];
  if (extracted) {
    blocks.push({ type: 'text', text: `<${tagName} name="${rec.file_name}" type="${rec.mime_type}">\n${extracted}\n</${tagName}>` });
  }
  if (embeddedImgs.length) {
    blocks.push({
      type: 'text',
      text: `[Embedded images extracted from "${rec.file_name}": ${embeddedImgs.length} image(s) attached below for visual inspection.]`,
    });
    for (let i = 0; i < embeddedImgs.length; i++) {
      const im = embeddedImgs[i];
      blocks.push({ type: 'text', text: `[Embedded image ${i + 1}/${embeddedImgs.length} from "${rec.file_name}": ${im.label}]` });
      blocks.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
    }
  } else if (!extracted) {
    blocks.push({ type: 'text', text: `[Attached file: ${rec.file_name} (${rec.mime_type}, ${rec.size_bytes} bytes) — binary content]` });
  }
  return blocks;
}

export async function buildUploadedBlocks(fileList, { supportsNativePdf = false, origin = '' } = {}) {
  const blocks = [];
  for (const f of Array.isArray(fileList) ? fileList : []) {
    const fid = typeof f === 'string' ? f : f?.file_uuid;
    if (!fid) continue;
    const rec = uploads.get(fid);
    const fp = path.join(UPLOADS_DIR, fid);
    if (!rec || !fs.existsSync(fp)) continue;
    const buf = fs.readFileSync(fp);
    const sub = await buildSingleUploadBlocks(rec, buf, fp, { supportsNativePdf, origin, tagName: 'reference_document' });
    blocks.push(...sub);
  }
  return blocks;
}

export function resolveWireModel(model = null) {
  return resolveUpstreamModel(model, null, getConfig()).wireModel;
}

function serveUploadedFile(res, fileUuid) {
  const rec = uploads.get(fileUuid);
  const filePath = path.join(UPLOADS_DIR, fileUuid);
  if (!rec || !fs.existsSync(filePath)) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'File not found' } });
  res.writeHead(200, {
    'content-type': rec.mime_type || 'application/octet-stream',
    'cache-control': 'private, max-age=3600',
    'access-control-allow-origin': '*',
  });
  fs.createReadStream(filePath).pipe(res);
}

// ---- web search & web fetch (real network tools) --------------------------
function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/<[^>]+>/g, '').trim();
}

export async function runWebSearch(query, signal) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss&count=8`;
  const r = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`Search HTTP ${r.status}`);
  const xml = await r.text();
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const title = decodeXmlEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const link = decodeXmlEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    const desc = decodeXmlEntities((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1]);
    const pubDate = decodeXmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]);
    if (!title || !link || !/^https?:\/\//i.test(link)) continue;
    let domain = '';
    try { domain = new URL(link).hostname.replace(/^www\./, ''); } catch {}
    items.push({
      title,
      url: link,
      snippet: desc,
      pubDate,
      site_domain: domain,
      site_name: domain,
      favicon_url: domain ? `https://www.bing.com/favicon.ico` : undefined,
    });
    if (items.length >= 8) break;
  }
  return items;
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  return false;
}

export async function runWebFetch(rawUrl, signal) {
  let u;
  try { u = new URL(String(rawUrl || '')); } catch { return { error: 'Invalid URL' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'Only http/https URLs allowed' };
  if (isPrivateHost(u.hostname)) return { error: 'Blocked private/local address' };
  const r = await fetch(u.toString(), {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    redirect: 'follow',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (!r.ok) return { error: `HTTP ${r.status}` };
  const html = (await r.text()).slice(0, 300000);
  const title = decodeXmlEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || u.hostname);
  const text = html
    .replace(/<(script|style|noscript|svg|header|footer|nav)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 10000);
  return { title, url: u.toString(), text, site_domain: u.hostname.replace(/^www\./, '') };
}

// ---- projects store (persisted to data/projects.json, git-ignored) --------
const projects = new Map();
try {
  for (const pr of JSON.parse(fs.readFileSync(PROJECTS_STORE, 'utf8'))) {
    if (pr?.uuid) projects.set(pr.uuid, pr);
  }
} catch {}
const saveProjects = () => {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(PROJECTS_STORE, JSON.stringify([...projects.values()], null, 2)); }
  catch (e) { console.error('save projects failed', e); }
};

function projectOut(pr) {
  const creator = { uuid: USER, full_name: 'Local User' };
  return {
    uuid: pr.uuid,
    name: pr.name || 'Untitled project',
    description: pr.description || '',
    is_private: pr.is_private !== false,
    is_starter_project: false,
    is_starred: !!pr.is_starred,
    archived_at: pr.archived_at || null,
    prompt_template: pr.prompt_template || '',
    created_at: pr.created_at,
    updated_at: pr.updated_at,
    creator,
    docs_count: (pr.docs || []).length,
    files_count: (pr.file_uuids || []).length,
    has_sync_sources: false,
  };
}

function collectUserArtifacts() {
  const byKey = new Map();
  for (const c of convs.values()) {
    for (const msg of c.messages || []) {
      if (msg.sender !== 'assistant' || !Array.isArray(msg.content)) continue;
      for (const b of msg.content) {
        if (b?.type !== 'tool_use' || b.name !== 'artifacts' || !b.input) continue;
        const inp = b.input;
        const ident = inp.id || b.id || 'artifact';
        const key = `${c.uuid}:${ident}`;
        const prev = byKey.get(key);
        const artUuid = prev?.uuid || crypto.createHash('sha1').update(key).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
        let content = prev?._content || '';
        if (inp.command === 'update' && inp.old_str && content.includes(inp.old_str)) {
          content = content.replace(inp.old_str, inp.new_str || '');
        } else if (typeof inp.content === 'string') {
          content = inp.content;
        }
        byKey.set(key, {
          uuid: artUuid,
          id: artUuid,
          artifact_identifier: ident,
          artifact_type: inp.type || prev?.artifact_type || 'text/html',
          title: inp.title || prev?.title || ident,
          chat_conversation_uuid: c.uuid,
          chat_conversation_name: c.name || 'Chat',
          project_uuid: c.project_uuid || null,
          preview: content.slice(0, 240),
          created_at: prev?.created_at || msg.created_at || c.created_at,
          updated_at: msg.created_at || c.updated_at,
          latest_published_artifact_uuid: null,
          latest_artifact_version_uuid: msg.uuid,
          visibility: 'private',
          _content: content,
        });
      }
    }
  }
  return [...byKey.values()]
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .map(({ _content, ...rest }) => rest);
}

// ---- conversation store (persisted to data/conversations.json, git-ignored) ---
const convs = new Map();
try { for (const c of JSON.parse(fs.readFileSync(STORE, 'utf8'))) convs.set(c.uuid, c); } catch {}
const save = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(STORE, JSON.stringify([...convs.values()])); } catch (e) { console.error('save failed', e); } };
const uuid = () => crypto.randomUUID();
const iso = () => new Date().toISOString();
const ROOT_PARENT = '00000000-0000-4000-8000-000000000000';

const convSummary = (c) => ({
  uuid: c.uuid, name: c.name, summary: '', model: parseModelString(c.model).baseId, created_at: c.created_at, updated_at: c.updated_at,
  settings: c.settings || {}, is_starred: !!c.is_starred, is_archived: !!c.is_archived, is_temporary: false,
  project_uuid: c.project_uuid || null, current_leaf_message_uuid: c.leaf ?? null,
  code_workspace: c.code_workspace || null,
  design_kind: c.design_kind || null,
});
const msgOut = (m, i) => {
  const content = Array.isArray(m.content) && m.content.length
    ? m.content
    : [{ start_timestamp: m.created_at, stop_timestamp: m.created_at, type: 'text', text: m.text || '', citations: [] }];
  const filesV2 = Array.isArray(m.files_v2) ? m.files_v2 : [];
  const attachments = Array.isArray(m.attachments) ? m.attachments : [];
  return {
    uuid: m.uuid, text: m.text || '', content,
    sender: m.sender, index: i, created_at: m.created_at, updated_at: m.created_at, truncated: false,
    attachments, files: filesV2, files_v2: filesV2, sync_sources: [], parent_message_uuid: m.parent,
  };
};
const convFull = (c) => ({ ...convSummary(c), chat_messages: c.messages.map(msgOut) });

// ---- folder-scoped Code sessions helpers (shared with local.mjs) ----------
function normalizeWsKey(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  try { return fs.realpathSync(path.resolve(s)); } catch { return path.resolve(s); }
}

const sessionItemOut = (c) => ({
  uuid: c.uuid,
  name: c.name || (c.messages.find((m) => m.sender === 'human')?.text || '').replace(/\s+/g, ' ').slice(0, 60) || 'New session',
  is_starred: !!c.is_starred,
  created_at: c.created_at,
  updated_at: c.updated_at,
  message_count: c.messages.length,
  code_workspace: c.code_workspace,
});

const sortSessions = (a, b) => {
  if (Boolean(a.is_starred) !== Boolean(b.is_starred)) return a.is_starred ? -1 : 1;
  return (b.updated_at || '').localeCompare(a.updated_at || '');
};

export function listFolderSessions(workspacePath) {
  const key = normalizeWsKey(workspacePath);
  if (!key) return [];
  return [...convs.values()]
    .filter((c) => c.code_workspace && !c.is_archived && c.messages.length > 0 && normalizeWsKey(c.code_workspace) === key)
    .sort(sortSessions)
    .map(sessionItemOut);
}

export function listAllFolderSessions() {
  const grouped = {};
  for (const c of convs.values()) {
    if (!c.code_workspace || c.is_archived || !c.messages.length) continue;
    const key = normalizeWsKey(c.code_workspace);
    (grouped[key] ??= []).push(c);
  }
  const out = {};
  for (const [k, list] of Object.entries(grouped)) {
    out[k] = list.sort(sortSessions).map(sessionItemOut);
  }
  return out;
}

export function getFolderSessionCounts() {
  const counts = {};
  for (const c of convs.values()) {
    if (!c.code_workspace || c.is_archived || !c.messages.length) continue;
    const key = normalizeWsKey(c.code_workspace);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

export function getConversationInfo(convId) {
  const c = convs.get(convId);
  if (!c) return null;
  return {
    uuid: c.uuid,
    name: c.name || '',
    is_starred: !!c.is_starred,
    code_workspace: c.code_workspace || null,
    design_kind: c.design_kind || null,
    message_count: c.messages.length,
  };
}

export function updateFolderSession(convId, patch = {}) {
  const c = convs.get(convId);
  if (!c) return null;
  if (typeof patch.name === 'string') {
    const trimmed = patch.name.trim().slice(0, 120);
    if (trimmed) c.name = trimmed;
  }
  if (typeof patch.is_starred === 'boolean') {
    c.is_starred = patch.is_starred;
  }
  save();
  return sessionItemOut(c);
}

export function deleteFolderSession(convId) {
  if (!convs.has(convId)) return false;
  convs.delete(convId);
  save();
  return true;
}

const historyTo = (c, leaf) => {
  const byId = new Map(c.messages.map((x) => [x.uuid, x]));
  const out = [];
  for (let cur = byId.get(leaf); cur; cur = byId.get(cur.parent)) out.unshift(cur);
  return out;
};

const sse = (res, event, data) => {
  if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

// Build multimodal Anthropic API content for a stored message (human or assistant)
async function buildUpstreamMessage(msg, { supportsNativePdf = false, origin = '' } = {}) {
  if (msg.sender === 'assistant') {
    // Summarize any artifacts created in previous turns so follow-up edits ("update the artifact") know its id & content.
    const parts = [];
    if (Array.isArray(msg.content) && msg.content.length) {
      for (const b of msg.content) {
        if (b.type === 'text' && b.text) parts.push(b.text);
        else if (b.type === 'tool_use' && b.name === 'artifacts' && b.input) {
          parts.push(`[Artifact id="${b.input.id || ''}" title="${b.input.title || ''}" type="${b.input.type || ''}" command="${b.input.command || ''}"]\n${b.input.content || b.input.new_str || ''}`);
        } else if (b.type === 'tool_use' && b.name && b.input) {
          parts.push(`[Tool ${b.name}: ${JSON.stringify(b.input).slice(0, 600)}]`);
        } else if (b.type === 'tool_result' && b.name && b.name !== 'artifacts') {
          const txt = Array.isArray(b.content) ? b.content.map((x) => x.text || x.title || '').join('\n') : String(b.content || '');
          if (txt) parts.push(`[Result ${b.name}${b.is_error ? ' (error)' : ''}: ${txt.slice(0, 1200)}]`);
        }
      }
    }
    return { role: 'assistant', content: parts.join('\n\n') || msg.text || '(empty)' };
  }

  const blocks = [];
  if (Array.isArray(msg.files_v2)) {
    for (const f of msg.files_v2) {
      const rec = uploads.get(f.file_uuid);
      const fp = path.join(UPLOADS_DIR, f.file_uuid);
      if (!rec || !fs.existsSync(fp)) continue;
      const buf = fs.readFileSync(fp);
      const sub = await buildSingleUploadBlocks(rec, buf, fp, { supportsNativePdf, origin, tagName: 'uploaded_file' });
      blocks.push(...sub);
    }
  }
  if (Array.isArray(msg.attachments)) {
    for (const a of msg.attachments) {
      if (a?.extracted_content) {
        let contentStr = String(a.extracted_content);
        const mediaIds = [];
        contentStr = contentStr.replace(/\n?<!--FISH_MEDIA:(docmedia-[a-f0-9-]+)-->/gi, (_, id) => {
          mediaIds.push(id);
          return '';
        }).trim();
        if (contentStr) {
          blocks.push({ type: 'text', text: `<attachment name="${a.file_name || 'file'}">\n${contentStr}\n</attachment>` });
        }
        for (const mid of mediaIds) {
          try {
            const mp = path.join(UPLOADS_DIR, `${mid}.json`);
            if (!fs.existsSync(mp)) continue;
            const parsed = JSON.parse(fs.readFileSync(mp, 'utf8'));
            const frames = Array.isArray(parsed?.frames) ? parsed.frames : [];
            if (frames.length) {
              blocks.push({
                type: 'text',
                text: `[Embedded images extracted from "${a.file_name || parsed.file_name || 'document'}": ${frames.length} image(s) attached below for visual inspection.]`,
              });
              for (let i = 0; i < frames.length; i++) {
                const im = frames[i];
                blocks.push({ type: 'text', text: `[Embedded image ${i + 1}/${frames.length} from "${a.file_name || 'document'}": ${im.label || 'image'}]` });
                blocks.push({ type: 'image', source: { type: 'base64', media_type: im.media_type || 'image/png', data: im.data } });
              }
            }
          } catch {}
        }
      }
    }
  }
  blocks.push({ type: 'text', text: msg.text || (blocks.length ? 'Please inspect the attached file(s).' : '(empty)') });
  return { role: 'user', content: blocks.length === 1 ? blocks[0].text : blocks };
}

// ---- Tool definitions for upstream /v1/messages ---------------------------
const ARTIFACTS_TOOL = {
  name: 'artifacts',
  description:
    'Create, update, or rewrite a live interactive Artifact displayed in a side-by-side preview pane. ' +
    'Use this whenever the user asks to create, draw, build, or visualize an HTML page, web app, game, chart, interactive UI, React component, SVG graphic, Mermaid diagram, or substantial standalone document/code. ' +
    'For HTML pages ("text/html"), output a complete self-contained HTML document with inline CSS/JS. ' +
    'For React ("application/vnd.ant.react"), export a default React component (Tailwind CSS available). ' +
    'For SVG ("image/svg+xml"), output a valid standalone <svg> element. ' +
    'For Mermaid ("application/vnd.ant.mermaid"), output valid Mermaid diagram syntax. ' +
    'Keep prose outside the artifact concise; do not duplicate the artifact code in your text reply.',
  input_schema: {
    type: 'object',
    properties: {
      command: { type: 'string', enum: ['create', 'update', 'rewrite'], description: 'Operation to perform on the artifact.' },
      id: { type: 'string', description: 'Short kebab-case identifier (reuse the same id when updating/rewriting).' },
      type: {
        type: 'string',
        enum: ['text/html', 'application/vnd.ant.react', 'image/svg+xml', 'application/vnd.ant.mermaid', 'text/markdown', 'application/vnd.ant.code'],
        description: 'MIME type of the artifact.',
      },
      title: { type: 'string', description: 'Short human-readable title shown in the preview header.' },
      language: { type: 'string', description: 'Programming language when type is application/vnd.ant.code.' },
      content: { type: 'string', description: 'Full artifact content (required for create and rewrite).' },
      old_str: { type: 'string', description: 'Exact substring to replace (for update).' },
      new_str: { type: 'string', description: 'Replacement string (for update).' },
    },
    required: ['command', 'id'],
  },
};

const WEB_SEARCH_TOOL = {
  name: 'web_search',
  description: 'Search the live web for up-to-date facts, news, documentation, weather, prices, or anything beyond your training cutoff. Returns titles, URLs, and snippets.',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Concise search query in the most relevant language.' },
    },
    required: ['query'],
  },
};

const WEB_FETCH_TOOL = {
  name: 'web_fetch',
  description: 'Fetch and read the text content of a specific webpage URL (for example a result returned by web_search).',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full http:// or https:// URL to fetch.' },
    },
    required: ['url'],
  },
};

const SPAWN_SUBAGENT_CHAT_TOOL = {
  name: 'spawn_subagent',
  description:
    'Summon a focused parallel sub-agent (no working directory required) to independently research topics on the web (`web_search`/`web_fetch`), analyze subtasks, compare options, or draft sections in parallel. ' +
    'Call multiple times in the same turn to parallelize independent subtasks (Free plan: up to 2 sub-agents; Paid Pro plan: up to 5).',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Short 2-6 word display name for this sub-agent (e.g. "北京天气调研", "竞品方案对比").' },
      task: { type: 'string', description: 'Clear, self-contained task description and what structured findings to return.' },
    },
    required: ['name', 'task'],
  },
};

const GOAL_COMPLETE_TOOL = {
  name: 'mark_goal_complete',
  description:
    'Call this ONLY after you have genuinely completed the user goal AND verified the result with concrete evidence. Do NOT call prematurely.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Concise summary of what was accomplished.' },
      verification_evidence: { type: 'string', description: 'Concrete verification evidence / checks performed and observed results.' },
    },
    required: ['summary', 'verification_evidence'],
  },
};

const GOAL_BLOCKED_TOOL = {
  name: 'mark_goal_blocked',
  description:
    'Call this ONLY if genuinely blocked by an external constraint (missing credentials, unreachable external service, user approval needed) after exhausting reasonable attempts.',
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'Exact external blocker preventing completion.' },
      attempted: { type: 'string', description: 'What was already tried.' },
    },
    required: ['reason'],
  },
};

const DESIGN_KIND_DESC = {
  web: 'a responsive web page or landing page',
  app: 'an interactive web app UI with working client-side state & interactions',
  slides: 'a full-viewport slide deck navigated with arrow keys and on-screen controls',
  poster: 'a crisp single-screen poster, academic figure, or visual graphic layout',
};

let codeAgentBridge = null;
export function registerCodeAgentBridge(bridge) { codeAgentBridge = bridge; }

async function buildSystemPrompt(cfg, { hasArtifacts, hasWebSearch, hasChatSubagent, project, codeWorkspace, designKind }) {
  const planInfo = getPlanInfo();
  const persona = [
    codeWorkspace
      ? `You are Fish AI in Work Mode (local agentic workspace assistant inside the Fish AI desktop app). Active workspace: ${codeWorkspace} (platform: ${process.platform}).`
      : designKind
        ? `You are Fish AI in Design Mode, an expert product designer, data visualizer, and front-end engineer collaborating interactively with the user on ${DESIGN_KIND_DESC[designKind] || DESIGN_KIND_DESC.web}.`
        : 'You are Fish AI in Chat Mode — a helpful, agentic AI assistant inside the Fish AI desktop app (no local working directory required). Answer directly, think step-by-step on complex tasks, and proactively use your tools when helpful; do not mention being an SDK.',
    `Today's date is ${new Date().toISOString().slice(0, 10)}.`,
  ];
  if (codeWorkspace) {
    persona.push(
      'You have local workspace tools scoped to the active folder: `read`, `list_dir`, `glob`, `grep`, `create_file`, `str_replace`, `bash`, `todo_write`, and `spawn_subagent`. ' +
      `You can summon sub-agents with \`spawn_subagent\` to work on focused subtasks in parallel. Current user tier: ${planInfo.plan === 'paid' ? 'Pro (cumulative recharge > ¥100 RMB)' : 'Standard'} — maximum ${planInfo.maxSubagents} sub-agents per request (Standard users: max 2; Pro users with cumulative recharge > ¥100 RMB: max 5). ` +
      `When the user asks to summon sub-agents or parallelize work, call \`spawn_subagent\` multiple times in the same turn (up to ${planInfo.maxSubagents}). If the user asks for more than ${planInfo.maxSubagents}, spawn at most ${planInfo.maxSubagents} and briefly note the ${planInfo.plan === 'paid' ? 'Pro (5)' : 'Standard (2; Pro unlocks 5 once cumulative recharge exceeds ¥100 RMB)'} limit. ` +
      'Explore before editing, make focused changes, and verify them with tests/commands when helpful. ' +
      'File tools only work inside the workspace. If the user declines an approval prompt, adapt instead of retrying the same call.'
    );
  } else if (designKind) {
    persona.push(
      'Design workflow:\n' +
      '- Use the `artifacts` tool (prefer `type: "text/html"` with complete self-contained `<!doctype html>...</html>` and inline CSS/JS/SVG, or `application/vnd.ant.react` / `image/svg+xml` when specifically appropriate) whenever the user asks to create or modify the visual design — it renders live in the side-by-side preview pane.\n' +
      '- Carefully study any attached reference images (screenshots, moodboards, logos, figures) and reference documents (PDF papers, Word/PPT/Excel, Markdown/text specs). Extract accurate titles, authors, numbers, color cues, and layout structure. If the user wants an attached image embedded in the design, use the provided `<img src="...">` preview URL.\n' +
      '- Strong visual hierarchy, generous spacing, cohesive palette, accessible contrast, responsive down to 360px, realistic copy (never lorem ipsum). Preserve parts the user did not ask to change when iterating (`command: "update"` or `"rewrite"`).\n' +
      '- After rendering an artifact, give a concise 1–3 sentence summary of design choices and invite refinement (never paste raw HTML into chat). If the user is only asking a question or brainstorming, answer directly in prose without creating an artifact.'
    );
  } else if (hasChatSubagent) {
    persona.push(
      'You have agentic capabilities right in Chat Mode without needing any local folder: live `web_search` + `web_fetch` for multi-step internet research, `artifacts` for live interactive HTML/React/SVG/Mermaid/Code previews, and `spawn_subagent` to summon parallel sub-agents for deep research or complex multi-part tasks. ' +
      `Current user tier: ${planInfo.plan === 'paid' ? 'Pro (cumulative recharge > ¥100 RMB)' : 'Standard'} — maximum ${planInfo.maxSubagents} sub-agents per request (Standard: max 2; Pro with > ¥100 RMB cumulative recharge: max 5). ` +
      `When the user asks to summon sub-agents or parallelize independent research/analysis, call \`spawn_subagent\` multiple times in the same turn (up to ${planInfo.maxSubagents}).`
    );
  }
  if (hasArtifacts && !designKind) {
    persona.push('You have an `artifacts` tool that renders live HTML, React, SVG, Mermaid, Markdown, and Code previews in a side panel. Use it whenever a visual preview, interactive app/page/chart/SVG/diagram, or standalone artifact is helpful.');
  }
  if (hasWebSearch) {
    persona.push('You have `web_search` and `web_fetch` tools for live internet access. When the user asks about current events, recent information, or anything you should verify online, call `web_search` first and cite the source links in your answer.');
  }
  const customSection = customizePromptSection();
  if (customSection) persona.push('\n\n' + customSection);
  if (project) {
    if (project.prompt_template) {
      persona.push(`\n\nProject instructions ("${project.name}"):\n${project.prompt_template}`);
    }
    const kb = [];
    for (const d of project.docs || []) {
      if (d?.content) kb.push(`<project_doc name="${d.file_name || 'doc'}">\n${String(d.content).slice(0, 40000)}\n</project_doc>`);
    }
    for (const fid of project.file_uuids || []) {
      const rec = uploads.get(fid);
      const fp = path.join(UPLOADS_DIR, fid);
      if (!rec || !fs.existsSync(fp)) continue;
      const text = await extractTextFromBuffer(fs.readFileSync(fp), rec.mime_type, rec.file_name);
      if (text) kb.push(`<project_file name="${rec.file_name}">\n${text.slice(0, 40000)}\n</project_file>`);
    }
    if (kb.length) persona.push(`\n\nProject knowledge files:\n${kb.join('\n')}`);
  }
  if (cfg.isRelay) {
    return [
      { type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
      { type: 'text', text: persona.join(' ') },
    ];
  }
  return persona.join(' ');
}

// ---- Native Video Routing via OpenAI /v1/chat/completions (bypasses Anthropic protocol for video!) ----
const NATIVE_VIDEO_CACHE_TTL = 10 * 60 * 1000;
const nativeVideoSupportCache = new Map(); // `${baseUrl}|${wireModel}` -> { supported, ts }
const VIDEO_EXT_SET = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi', '.ogv', '.3gp', '.mpeg', '.mpg']);

function isVideoUploadRec(rec) {
  if (!rec) return false;
  if (VIDEO_MIMES.has(rec.mime_type)) return true;
  return VIDEO_EXT_SET.has(path.extname(rec.file_name || '').toLowerCase());
}

function historyHasInlineVideo(msgs, maxInlineBytes = 25 * 1024 * 1024) {
  for (const m of msgs || []) {
    if (m?.sender !== 'human' || !Array.isArray(m.files_v2)) continue;
    for (const f of m.files_v2) {
      const rec = uploads.get(f?.file_uuid);
      if (rec && isVideoUploadRec(rec) && rec.size_bytes <= maxInlineBytes) return true;
    }
  }
  return false;
}

async function buildOpenAINativeVideoMessages(historyMsgs, systemPrompt) {
  const out = [];
  const sysText = Array.isArray(systemPrompt)
    ? systemPrompt.map((b) => b?.text || '').filter((t) => t && !/You are a Claude agent/i.test(t)).join('\n\n')
    : String(systemPrompt || '');
  if (sysText.trim()) out.push({ role: 'system', content: sysText.trim() });

  for (const msg of historyMsgs) {
    if (msg.sender === 'assistant') {
      const parts = [];
      if (Array.isArray(msg.content) && msg.content.length) {
        for (const b of msg.content) {
          if (b.type === 'text' && b.text) parts.push(b.text);
        }
      }
      out.push({ role: 'assistant', content: parts.join('\n\n') || msg.text || '(empty)' });
      continue;
    }
    const content = [];
    if (Array.isArray(msg.files_v2)) {
      for (const f of msg.files_v2) {
        const rec = uploads.get(f.file_uuid);
        const fp = path.join(UPLOADS_DIR, f.file_uuid);
        if (!rec || !fs.existsSync(fp)) continue;
        const buf = fs.readFileSync(fp);
        if (isVideoUploadRec(rec)) {
          const mime = rec.mime_type && rec.mime_type.startsWith('video/') ? rec.mime_type : 'video/mp4';
          content.push({
            type: 'file',
            file: {
              filename: rec.file_name || 'video.mp4',
              file_data: `data:${mime};base64,${buf.toString('base64')}`,
            },
          });
        } else if (IMAGE_MIMES.has(rec.mime_type)) {
          const mime = rec.mime_type === 'image/jpg' ? 'image/jpeg' : rec.mime_type;
          content.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${buf.toString('base64')}` } });
        } else {
          const sub = await buildSingleUploadBlocks(rec, buf, fp, { supportsNativePdf: false, origin: '', tagName: 'uploaded_file' });
          for (const b of sub) {
            if (b.type === 'text' && b.text) content.push({ type: 'text', text: b.text });
            else if (b.type === 'image' && b.source?.data) {
              content.push({ type: 'image_url', image_url: { url: `data:${b.source.media_type || 'image/png'};base64,${b.source.data}` } });
            }
          }
        }
      }
    }
    if (Array.isArray(msg.attachments)) {
      for (const a of msg.attachments) {
        if (a?.extracted_content) {
          const clean = String(a.extracted_content).replace(/\n?<!--FISH_MEDIA:docmedia-[a-f0-9-]+-->/gi, '').trim();
          if (clean) content.push({ type: 'text', text: `<attachment name="${a.file_name || 'file'}">\n${clean}\n</attachment>` });
        }
      }
    }
    content.push({ type: 'text', text: msg.text || 'Please analyze the uploaded video.' });
    out.push({ role: 'user', content });
  }
  return out;
}

// ---- Per-turn cost & savings calculation (calibrated to relay billing + live balance delta) ----
// Official pre-discount list rates in USD per 1M tokens: [input, output, cacheRead, cacheWrite]
function officialRatesPerMtok(modelId) {
  const m = String(modelId || '').toLowerCase();
  if (/swe-2/.test(m)) return [1.0, 4.0, 0.1, 1.25];
  if (/minimax/.test(m)) return [0.3, 1.2, 0.03, 0.375];
  if (/gpt-6\.3-astra|gpt-6\.2-astra|gpt-6-astra/.test(m)) return [15.0, 75.0, 1.5, 18.75];
  if (/gpt-6\.2-sol|gpt-6\.1-sol|gpt-6-sol|gpt-5\.6-sol/.test(m)) return [2.5, 15.0, 0.25, 3.0];
  if (/gpt-6\.1-terra|gpt-5\.6-terra/.test(m)) return [1.5, 8.0, 0.15, 1.8];
  if (/gpt-6-luna|gpt-5\.6-luna/.test(m)) return [0.5, 2.5, 0.05, 0.6];
  if (/gpt/.test(m)) return [2.5, 12.0, 0.25, 3.0];
  if (/fable/.test(m)) return [8.0, 32.0, 0.8, 10.0];
  if (/opus/.test(m)) return [5.0, 25.0, 0.5, 6.25];
  if (/haiku/.test(m)) return [0.25, 1.25, 0.03, 0.3];
  if (/sonnet|claude/.test(m)) return [3.0, 15.0, 0.3, 3.75];
  if (/gemini/.test(m)) return [2.5, 12.0, 0.25, 3.0];
  return [2.0, 10.0, 0.2, 2.5];
}

async function fetchBalanceSnapshotUsd(cfg) {
  if (!cfg?.token || !cfg?.baseUrl) return null;
  try {
    const r = await fetch(cfg.baseUrl.replace(/\/$/, '') + '/v1/balance', {
      method: 'GET',
      headers: { authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(1800),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    if (!j || typeof j !== 'object') return null;
    updateVerifiedPlanFromBalance(cfg, j);
    const val = Number.isFinite(j.balance_usd) ? j.balance_usd : (Number.isFinite(j.balance) ? j.balance : null);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

function computeTurnCost({ resolved, usage = {}, cfg = getConfig(), exactDeltaUsd = null, fallbackInputChars = 0, fallbackOutputChars = 0 }) {
  const spec = specById(resolved?.uiModel, cfg);
  const bill = billingForSpec(spec, cfg);
  const planInfo = getPlanInfo();
  const usdCny = (Number.isFinite(planInfo?.usdToRmbRate) && planInfo.usdToRmbRate > 0) ? planInfo.usdToRmbRate : 7;

  let inputTokens = Math.max(0, Math.round(Number(usage?.input_tokens || 0)));
  let outputTokens = Math.max(0, Math.round(Number(usage?.output_tokens || 0)));
  const cacheReadTokens = Math.max(0, Math.round(Number(usage?.cache_read_input_tokens || 0)));
  const cacheWriteTokens = Math.max(0, Math.round(Number(usage?.cache_creation_input_tokens || 0)));
  let estimated = false;
  if (inputTokens === 0 && fallbackInputChars > 0) {
    inputTokens = Math.max(12, Math.round(fallbackInputChars / 3.5));
    estimated = true;
  }
  if (outputTokens === 0 && fallbackOutputChars > 0) {
    outputTokens = Math.max(4, Math.round(fallbackOutputChars / 3.5));
    estimated = true;
  }
  const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;

  const mult = typeof bill?.multiplier === 'number' && Number.isFinite(bill.multiplier) ? bill.multiplier : null;
  const isFree = mult === 0 || bill?.tier === 'free';
  const [rIn, rOut, rCr, rCw] = officialRatesPerMtok(resolved?.uiModel || resolved?.wireModel);
  const officialCostUsd =
    (inputTokens / 1e6) * rIn +
    (outputTokens / 1e6) * rOut +
    (cacheReadTokens / 1e6) * rCr +
    (cacheWriteTokens / 1e6) * rCw;

  let costUsd;
  let exact = false;
  if (isFree) {
    costUsd = 0;
    exact = true;
  } else if (typeof exactDeltaUsd === 'number' && Number.isFinite(exactDeltaUsd) && exactDeltaUsd >= 0 && exactDeltaUsd < 50) {
    costUsd = exactDeltaUsd;
    exact = true;
  } else {
    const effMult = mult !== null ? mult : 1;
    costUsd = officialCostUsd * effMult;
  }

  const costRmb = costUsd * usdCny;
  let officialRmb = officialCostUsd * usdCny;
  let savedPct = 0;
  let savedRmb = 0;
  if (isFree) {
    savedPct = 100;
    savedRmb = officialRmb;
  } else if (mult !== null && mult > 0 && mult < 1) {
    savedPct = Math.round((1 - mult) * 100);
    officialRmb = costRmb / mult;
    savedRmb = Math.max(0, officialRmb - costRmb);
  }

  return {
    model: resolved?.uiModel || '',
    modelName: spec?.name || prettifyModelName(resolved?.uiModel || ''),
    wireModel: resolved?.wireModel || '',
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    multiplier: mult,
    discountLabel: bill?.discount_label || bill?.badge || '',
    badge: bill?.badge || '',
    tier: bill?.tier || '',
    isFree,
    usdCny,
    costUsd: Number(costUsd.toFixed(6)),
    costRmb: Number(costRmb.toFixed(6)),
    officialRmb: Number(officialRmb.toFixed(6)),
    savedRmb: Number(savedRmb.toFixed(6)),
    savedPct,
    exact,
    estimated,
  };
}

function scheduleExactCostRefinement(conv, msgObj, resolved, usage, cfg, balanceBeforePromise, fallbackInputChars, fallbackOutputChars) {
  if (!conv || !msgObj || !balanceBeforePromise) return;
  const spec = specById(resolved?.uiModel, cfg);
  const bill = billingForSpec(spec, cfg);
  if (bill?.multiplier === 0 || bill?.tier === 'free') return;
  Promise.resolve(balanceBeforePromise)
    .then(async (beforeUsd) => {
      if (typeof beforeUsd !== 'number' || !Number.isFinite(beforeUsd)) return;
      if (activeStreams.size > 0) return; // overlapping turns would skew balance delta
      await new Promise((r) => setTimeout(r, 400));
      if (activeStreams.size > 0) return;
      const afterUsd = await fetchBalanceSnapshotUsd(cfg);
      if (typeof afterUsd !== 'number' || !Number.isFinite(afterUsd)) return;
      const delta = beforeUsd - afterUsd;
      if (delta > 0 && delta < 50) {
        msgObj.turn_cost = computeTurnCost({
          resolved,
          usage,
          cfg,
          exactDeltaUsd: delta,
          fallbackInputChars,
          fallbackOutputChars,
        });
        save();
      }
    })
    .catch(() => {});
}

export function getConversationCosts(convId) {
  const c = convs.get(convId);
  if (!c) return { convId, items: [] };
  const items = [];
  let idx = 0;
  for (const m of c.messages || []) {
    if (m.sender !== 'assistant') continue;
    items.push({
      index: idx++,
      uuid: m.uuid,
      model: m.turn_cost?.model || c.model || '',
      turn_cost: m.turn_cost || null,
    });
  }
  return { convId, items };
}

// Active AbortControllers per conversation so Stop button genuinely aborts upstream requests.
const activeStreams = new Map();

async function runCompletion(req, res, convId, isRetry = false) {
  const cfg = getConfig();
  const body = (await readBody(req)) || {};
  try {
    fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'logs', 'last-completion.json'), JSON.stringify({ isRetry, ...body }, null, 2));
  } catch {}

  const resolved = resolveUpstreamModel(body.model, body.effort, cfg);
  const balanceBeforePromise = activeStreams.size === 0 ? fetchBalanceSnapshotUsd(cfg) : Promise.resolve(null);

  let c = convs.get(convId);
  const inlineProj = body.create_conversation_params?.project_uuid || body.project_uuid || null;
  if (!c) {
    c = { uuid: convId, name: '', model: resolved.uiModel, project_uuid: inlineProj, settings: {}, created_at: iso(), updated_at: iso(), messages: [], leaf: null };
    convs.set(convId, c);
  } else if (inlineProj && !c.project_uuid) {
    c.project_uuid = inlineProj;
  }
  c.model = resolved.uiModel;

  // Determine which capabilities are active for this turn
  const reqToolNames = new Set((Array.isArray(body.tools) ? body.tools : []).map((t) => t?.name).filter(Boolean));
  const hasArtifacts = reqToolNames.has('artifacts') || accountSettings.preview_feature_uses_artifacts !== false;
  // Chat mode is agentic by default (web_search + web_fetch + artifacts + spawn_subagent without requiring a working dir)
  const hasWebSearch = true;
  if (body.enabled_web_search === true) c.settings = { ...(c.settings || {}), enabled_web_search: true };

  // Mode resolution: Work (`x-code-mode: 1`), Design (`x-design-mode: 1`), or default agentic Chat
  const wantCodeMode = req.headers['x-code-mode'] === '1' && req.headers['x-local-app'] === '1' && Boolean(codeAgentBridge);
  const wantDesignMode = !wantCodeMode && req.headers['x-design-mode'] === '1' && req.headers['x-local-app'] === '1';
  let designKind = null;
  if (wantDesignMode) {
    const rawKind = String(req.headers['x-design-kind'] || c.design_kind || 'web').trim().toLowerCase();
    designKind = DESIGN_KIND_DESC[rawKind] ? rawKind : 'web';
    if (c.design_kind !== designKind) {
      c.design_kind = designKind;
      save();
    }
  }
  let codeWorkspace = null;
  let codeAutoRun = false;
  if (wantCodeMode) {
    let rawWs = '';
    try { rawWs = decodeURIComponent(String(req.headers['x-code-workspace'] || '')); } catch {}
    try {
      codeWorkspace = codeAgentBridge.validateWorkspace(rawWs);
    } catch (e) {
      return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: e.message } });
    }
    codeAutoRun = req.headers['x-code-autorun'] === '1';
    if (codeWorkspace && c.code_workspace !== codeWorkspace) {
      c.code_workspace = codeWorkspace;
      save();
    }
  }

  let userMsg = null;
  let parentForAsst = null;
  let historyMsgs = [];

  if (isRetry) {
    const parentId = body.parent_message_uuid;
    const existingHuman = c.messages.find((x) => x.uuid === parentId) || [...c.messages].reverse().find((x) => x.sender === 'human');
    if (!existingHuman) {
      return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'No message to retry' } });
    }
    parentForAsst = existingHuman.uuid;
    historyMsgs = historyTo(c, existingHuman.uuid);
  } else {
    const parent =
      body.parent_message_uuid && body.parent_message_uuid !== ROOT_PARENT && c.messages.some((x) => x.uuid === body.parent_message_uuid)
        ? body.parent_message_uuid
        : body.parent_message_uuid === ROOT_PARENT
          ? ROOT_PARENT
          : c.leaf ?? ROOT_PARENT;

    // Resolve uploaded file UUIDs into full client file metadata
    const fileUuids = Array.isArray(body.files) ? body.files : [];
    const filesV2 = fileUuids
      .map((fid) => (typeof fid === 'string' ? uploads.get(fid) : fid?.file_uuid ? uploads.get(fid.file_uuid) : null))
      .filter(Boolean)
      .map((rec) => uploadRecordToClientFile(rec, ORG));
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];

    userMsg = {
      uuid: body.turn_message_uuids?.human_message_uuid || uuid(),
      sender: 'human',
      text: String(body.prompt ?? ''),
      files_v2: filesV2,
      attachments,
      parent,
      created_at: iso(),
    };
    parentForAsst = userMsg.uuid;
    historyMsgs = [...historyTo(c, parent), userMsg];
  }

  // Only native Claude models reliably accept Anthropic `type: "document"` PDF blocks;
  // GPT / SWE / Gemini / MiniMax need extracted PDF text instead.
  const supportsNativePdf = /^claude-/i.test(resolved.wireModel);
  const reqOrigin = req.headers.origin || (req.headers.host ? `http://${req.headers.host}` : '');
  // If the conversation was previously compacted via /compact, start upstream history from the compact checkpoint!
  let effectiveHistory = historyMsgs;
  if (c.compact_summary && c.compact_checkpoint_uuid) {
    const idx = historyMsgs.findIndex((m) => m.uuid === c.compact_checkpoint_uuid);
    if (idx >= 0 && idx < historyMsgs.length - 1) {
      effectiveHistory = [
        { sender: 'human', text: `[Compacted conversation context]\n${c.compact_summary}` },
        { sender: 'assistant', text: 'Understood. I have the compacted context and am ready to continue.' },
        ...historyMsgs.slice(idx + 1),
      ];
    }
  }
  const upstreamMessages = [];
  for (const m of effectiveHistory) upstreamMessages.push(await buildUpstreamMessage(m, { supportsNativePdf, origin: (designKind || hasArtifacts) ? reqOrigin : '' }));

  // Parse leading slash command (/goal, /plan, /team, /review, /grill, /compact, or /<custom-skill>)
  const rawLatestText = userMsg ? userMsg.text : (historyMsgs[historyMsgs.length - 1]?.text || '');
  const slashCmd = parseSlashCommand(rawLatestText, { isWork: Boolean(codeWorkspace), planInfo: getPlanInfo() });
  if (slashCmd && upstreamMessages.length) {
    const lastUp = upstreamMessages[upstreamMessages.length - 1];
    if (lastUp && lastUp.role === 'user') {
      if (typeof lastUp.content === 'string') {
        lastUp.content = slashCmd.effectivePrompt;
      } else if (Array.isArray(lastUp.content)) {
        const lastTxtIdx = [...lastUp.content].reverse().findIndex((b) => b?.type === 'text');
        if (lastTxtIdx >= 0) {
          lastUp.content[lastUp.content.length - 1 - lastTxtIdx] = { type: 'text', text: slashCmd.effectivePrompt };
        }
      }
    }
  }

  const hasChatSubagent = !codeWorkspace && !designKind && Boolean(codeAgentBridge?.runSubagent);
  const tools = [];
  if (hasArtifacts || designKind) tools.push(ARTIFACTS_TOOL);
  if (hasWebSearch || codeWorkspace) tools.push(WEB_SEARCH_TOOL, WEB_FETCH_TOOL);
  if (hasChatSubagent) tools.push(SPAWN_SUBAGENT_CHAT_TOOL);
  if (slashCmd?.isGoal && !codeWorkspace) tools.push(GOAL_COMPLETE_TOOL, GOAL_BLOCKED_TOOL);
  if (codeWorkspace && codeAgentBridge) tools.push(...codeAgentBridge.tools);

  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (cfg.isRelay) {
    headers.authorization = `Bearer ${cfg.token}`;
    headers['user-agent'] = 'claude-cli/2.1.327 (external, sdk-cli)';
    headers['x-app'] = 'cli';
    headers['x-claude-code-session-id'] = convId;
    headers['anthropic-beta'] = 'claude-code-20250219,interleaved-thinking-2025-05-14';
  } else if (cfg.token) {
    headers['x-api-key'] = cfg.token;
    headers.authorization = `Bearer ${cfg.token}`;
  }

  const endpoint = cfg.baseUrl + (cfg.isRelay ? '/v1/messages?beta=true' : '/v1/messages');
  // Ensure Pro/Standard sub-agent quota is freshly verified from /v1/balance (fast no-op when cached)
  await refreshVerifiedPlan(cfg).catch(() => {});
  const project = c.project_uuid ? projects.get(c.project_uuid) : null;
  let systemPrompt = await buildSystemPrompt(cfg, { hasArtifacts: hasArtifacts || Boolean(designKind), hasWebSearch: hasWebSearch || Boolean(codeWorkspace), hasChatSubagent, project, codeWorkspace, designKind });
  if (slashCmd?.systemAppend) {
    if (Array.isArray(systemPrompt)) {
      systemPrompt = [...systemPrompt, { type: 'text', text: slashCmd.systemAppend }];
    } else {
      systemPrompt = `${systemPrompt}\n\n${slashCmd.systemAppend}`;
    }
  }

  // Abort any prior stream for this conversation and register a new AbortController
  activeStreams.get(convId)?.abort();
  const ac = new AbortController();
  activeStreams.set(convId, ac);
  req.on('close', () => { if (!res.writableEnded) ac.abort(); });

  // ---- Work Mode: powered by the official @anthropic-ai/claude-agent-sdk ----
  if (codeWorkspace && codeAgentBridge?.runSdkTurn) {
    const flattenMsgText = (m, { omitMediaPlaceholders = false } = {}) => {
      if (!m) return '';
      if (typeof m.content === 'string') return m.content;
      if (Array.isArray(m.content)) {
        return m.content
          .map((b) => {
            if (b?.type === 'text') return b.text;
            if (omitMediaPlaceholders && (b?.type === 'image' || b?.type === 'document')) return '';
            return `[${b?.type || 'attachment'}]`;
          })
          .filter(Boolean)
          .join('\n\n');
      }
      return '';
    };
    const latestUpstream = upstreamMessages[upstreamMessages.length - 1];
    const latestAttachments = Array.isArray(latestUpstream?.content)
      ? latestUpstream.content.filter((b) => b && (b.type === 'image' || b.type === 'document'))
      : [];
    const latestUserPrompt =
      flattenMsgText(latestUpstream, { omitMediaPlaceholders: latestAttachments.length > 0 }) ||
      String(body.prompt ?? '') ||
      (latestAttachments.length ? 'Please inspect the attached image(s) / document(s).' : '');
    const canResume = !isRetry && Boolean(c.sdk_session_id);
    const isNativeSlash = Boolean(slashCmd?.nativeSdkPassthrough) || /^\s*\//.test(latestUserPrompt);
    let sdkPrompt = latestUserPrompt;
    let priorContextAppend = '';
    if (!canResume && upstreamMessages.length > 1) {
      const prior = upstreamMessages
        .slice(0, -1)
        .slice(-8)
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${flattenMsgText(m).slice(0, 1500)}`)
        .join('\n\n');
      if (isNativeSlash) {
        // Keep `/<cmd>` at index 0 so Claude Agent SDK recognizes its native slash command!
        priorContextAppend = `<prior_conversation>\n${prior}\n</prior_conversation>`;
      } else {
        sdkPrompt = `<prior_conversation>\n${prior}\n</prior_conversation>\n\nCurrent user request:\n${latestUserPrompt}`;
      }
    }

    // Commit user turn & save immediately so the sidebar folder tree shows the session right away
    if (userMsg) c.messages.push(userMsg);
    if (!c.name && userMsg) c.name = userMsg.text.replace(/\s+/g, ' ').slice(0, 60) || (userMsg.files_v2?.[0]?.file_name || 'New session');
    c.updated_at = iso();
    save();

    const asstId = body.turn_message_uuids?.assistant_message_uuid || uuid();
    const created = iso();

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    sse(res, 'message_start', {
      type: 'message_start',
      message: {
        id: 'chatcompl_' + asstId,
        type: 'message',
        role: 'assistant',
        model: resolved.uiModel,
        parent_uuid: parentForAsst,
        uuid: asstId,
        content: [],
        stop_reason: null,
        stop_sequence: null,
      },
    });

    console.log(`[work:claude-sdk] conv=${convId.slice(0, 8)} ws=${path.basename(codeWorkspace)} model=${resolved.wireModel} resume=${canResume ? 'yes' : 'no'} plan=${getPlanInfo().plan}${slashCmd ? ` cmd=/${slashCmd.cmd}${slashCmd.nativeSdkPassthrough ? '(native)' : ''}` : ''}`);
    let allSavedBlocks = [];
    let finalStop = 'end_turn';
    let sdkUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    try {
      const sdkCustomAppend = [customizePromptSection(), priorContextAppend, slashCmd?.systemAppend || ''].filter(Boolean).join('\n\n');
      const sdkRes = await codeAgentBridge.runSdkTurn({
        convId,
        prompt: sdkPrompt,
        attachments: latestAttachments,
        workspace: codeWorkspace,
        model: resolved.wireModel,
        cfg,
        planInfo: getPlanInfo(),
        autoRun: codeAutoRun,
        resumeSessionId: canResume ? c.sdk_session_id : null,
        customAppend: sdkCustomAppend,
        maxTurns: slashCmd?.maxTurns || 25,
        permissionMode: slashCmd?.permissionMode || 'default',
        abortController: ac,
        sse,
        res,
      });
      allSavedBlocks = sdkRes.allSavedBlocks || [];
      finalStop = sdkRes.finalStop || 'end_turn';
      if (sdkRes.usage) sdkUsage = sdkRes.usage;
      if (sdkRes.sessionId) {
        c.sdk_session_id = sdkRes.sessionId;
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        console.error('[work:claude-sdk]', e);
        sse(res, 'error', { type: 'error', error: { type: 'api_error', message: String(e?.message || e) } });
      }
    } finally {
      if (activeStreams.get(convId) === ac) activeStreams.delete(convId);
    }

    sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: finalStop, stop_sequence: null } });
    sse(res, 'message_stop', { type: 'message_stop' });
    if (!res.writableEnded) res.end();

    const fullText = allSavedBlocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    const turnCost = computeTurnCost({
      resolved,
      usage: sdkUsage,
      cfg,
      fallbackInputChars: String(sdkPrompt || '').length,
      fallbackOutputChars: fullText.length,
    });
    const asstMsg = { uuid: asstId, sender: 'assistant', text: fullText, content: allSavedBlocks, parent: parentForAsst, created_at: created, turn_cost: turnCost };
    c.messages.push(asstMsg);
    c.leaf = asstId;
    c.updated_at = iso();
    save();
    scheduleExactCostRefinement(c, asstMsg, resolved, sdkUsage, cfg, balanceBeforePromise, String(sdkPrompt || '').length, fullText.length);
    return;
  }

  // ---- Native Video Direct Route (bypasses Anthropic /v1/messages when video is attached!) ----
  // Sends raw video bytes via OpenAI /v1/chat/completions (`type: "file"`) for native-video models
  // (e.g. Gemini 4, or any model with native protocol enabled on the relay); automatically falls back
  // to Anthropic /v1/messages + extracted keyframes if the model/relay rejects native protocol.
  if (!codeWorkspace && !slashCmd?.isGoal && historyHasInlineVideo(effectiveHistory) && !/^claude-/i.test(resolved.wireModel)) {
    const cacheKey = `${cfg.baseUrl}|${resolved.wireModel}`;
    const cached = nativeVideoSupportCache.get(cacheKey);
    const shouldTryNative = !cached || cached.supported || (Date.now() - cached.ts > NATIVE_VIDEO_CACHE_TTL);
    if (shouldTryNative) {
      const oaiEndpoint = cfg.baseUrl.replace(/\/$/, '') + '/v1/chat/completions';
      const oaiMessages = await buildOpenAINativeVideoMessages(effectiveHistory, systemPrompt);
      const oaiHeaders = { 'content-type': 'application/json' };
      if (cfg.token) oaiHeaders.authorization = `Bearer ${cfg.token}`;
      console.log(`[video:native] conv=${convId.slice(0, 8)} model=${resolved.wireModel} -> ${oaiEndpoint}`);
      let oaiResp = null;
      try {
        oaiResp = await fetch(oaiEndpoint, {
          method: 'POST',
          headers: oaiHeaders,
          body: JSON.stringify({ model: resolved.wireModel, stream: true, max_tokens: 16384, messages: oaiMessages }),
          signal: ac.signal,
        });
      } catch (e) {
        console.warn(`[video:native] fetch error for ${resolved.wireModel}: ${e.message || e}`);
      }
      if (oaiResp && oaiResp.ok && oaiResp.body) {
        nativeVideoSupportCache.set(cacheKey, { supported: true, ts: Date.now() });
        const asstId = crypto.randomUUID();
        const created = iso();
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        sse(res, 'message_start', {
          type: 'message_start',
          message: { id: 'msg_' + asstId.replace(/-/g, '').slice(0, 24), type: 'message', role: 'assistant', model: resolved.uiModel, parent_uuid: parentForAsst, uuid: asstId, content: [], stop_reason: null, stop_sequence: null },
        });
        const savedBlocks = [];
        let outIdx = 0;
        let openKind = null; // 'thinking' | 'text'
        let openBlock = null;
        let openBlockIdx = -1;
        let finalStop = 'end_turn';
        const closeOpen = () => {
          if (!openBlock) return;
          const ts = iso();
          openBlock.stop_timestamp = ts;
          sse(res, 'content_block_stop', { type: 'content_block_stop', index: openBlockIdx, stop_timestamp: ts });
          openBlock = null;
          openKind = null;
        };
        const ensureKind = (kind) => {
          if (openKind === kind && openBlock) return;
          closeOpen();
          const ts = iso();
          openKind = kind;
          openBlockIdx = outIdx++;
          openBlock = kind === 'thinking'
            ? { start_timestamp: ts, stop_timestamp: null, type: 'thinking', thinking: '', summaries: [], cut_off: false }
            : { start_timestamp: ts, stop_timestamp: null, type: 'text', text: '', citations: [] };
          savedBlocks.push(openBlock);
          sse(res, 'content_block_start', { type: 'content_block_start', index: openBlockIdx, content_block: openBlock });
        };

        try {
          const reader = oaiResp.body.getReader();
          const dec = new TextDecoder();
          let bufStr = '';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bufStr += dec.decode(value, { stream: true });
            const lines = bufStr.split('\n');
            bufStr = lines.pop() || '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const payloadStr = line.slice(5).trim();
              if (!payloadStr || payloadStr === '[DONE]') continue;
              let chunk;
              try { chunk = JSON.parse(payloadStr); } catch { continue; }
              const choice = chunk?.choices?.[0];
              const delta = choice?.delta;
              if (delta) {
                const thinkTxt = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
                if (thinkTxt) {
                  ensureKind('thinking');
                  openBlock.thinking += thinkTxt;
                  sse(res, 'content_block_delta', { type: 'content_block_delta', index: openBlockIdx, delta: { type: 'thinking_delta', thinking: thinkTxt } });
                }
                if (typeof delta.content === 'string' && delta.content) {
                  ensureKind('text');
                  openBlock.text += delta.content;
                  sse(res, 'content_block_delta', { type: 'content_block_delta', index: openBlockIdx, delta: { type: 'text_delta', text: delta.content } });
                }
              }
              if (choice?.finish_reason) {
                finalStop = choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn';
              }
            }
          }
          closeOpen();
        } catch (e) {
          if (!ac.signal.aborted) {
            console.error('[video:native] stream error:', e);
            sse(res, 'error', { type: 'error', error: { type: 'api_error', message: String(e?.message || e) } });
          }
        } finally {
          if (activeStreams.get(convId) === ac) activeStreams.delete(convId);
        }

        sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: finalStop, stop_sequence: null } });
        sse(res, 'message_stop', { type: 'message_stop' });
        if (!res.writableEnded) res.end();

        const fullText = savedBlocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
        const vidCost = computeTurnCost({
          resolved,
          usage: {},
          cfg,
          fallbackInputChars: String(body.prompt || '').length + 800,
          fallbackOutputChars: fullText.length,
        });
        const vidAsstMsg = { uuid: asstId, sender: 'assistant', text: fullText, content: savedBlocks, parent: parentForAsst, created_at: created, turn_cost: vidCost };
        c.messages.push(vidAsstMsg);
        c.leaf = asstId;
        c.updated_at = iso();
        save();
        scheduleExactCostRefinement(c, vidAsstMsg, resolved, {}, cfg, balanceBeforePromise, String(body.prompt || '').length + 800, fullText.length);
        return;
      } else if (oaiResp) {
        const errSnippet = (await oaiResp.text().catch(() => '')).slice(0, 180);
        console.log(`[video:native] ${resolved.wireModel} HTTP ${oaiResp.status} (${errSnippet}) -> falling back to /v1/messages keyframes`);
        if (oaiResp.status >= 400 && oaiResp.status < 500) {
          nativeVideoSupportCache.set(cacheKey, { supported: false, ts: Date.now() });
        }
      }
    }
  }

  const callUpstream = async () => {
    const payload = {
      model: resolved.wireModel,
      max_tokens: 16384,
      stream: true,
      system: systemPrompt,
      messages: upstreamMessages,
      ...(tools.length ? { tools } : {}),
    };
    console.log(`[completion] conv=${convId.slice(0, 8)} retry=${isRetry} model=${resolved.wireModel} tools=[${tools.map((t) => t.name).join(',')}] -> ${endpoint}`);
    return fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal: ac.signal });
  };

  let firstUpstream;
  try {
    firstUpstream = await callUpstream();
  } catch (e) {
    activeStreams.delete(convId);
    return json(res, 502, { type: 'error', error: { type: 'api_error', message: 'Cannot reach upstream: ' + e.message } });
  }

  if (!firstUpstream.ok) {
    activeStreams.delete(convId);
    let msg = ''; try { msg = await firstUpstream.text(); } catch {}
    let err = { type: 'api_error', message: msg.slice(0, 500) || 'upstream error' };
    try { const j = JSON.parse(msg); err = { type: j.error?.type || err.type, message: j.error?.message || err.message }; } catch {}
    console.error('[upstream]', firstUpstream.status, resolved.wireModel, msg.slice(0, 300));
    return json(res, firstUpstream.status === 200 ? 502 : firstUpstream.status, { type: 'error', error: err });
  }

  // Commit user turn & start SSE stream to claude.ai UI
  if (userMsg) c.messages.push(userMsg);
  const asstId = body.turn_message_uuids?.assistant_message_uuid || uuid();
  const created = iso();

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  sse(res, 'message_start', {
    type: 'message_start',
    message: {
      id: 'chatcompl_' + asstId,
      type: 'message',
      role: 'assistant',
      model: resolved.uiModel,
      parent_uuid: parentForAsst,
      uuid: asstId,
      content: [],
      stop_reason: null,
      stop_sequence: null,
    },
  });

  const allSavedBlocks = [];
  const turnUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let nextOutIndex = 0;
  let finalStop = 'end_turn';

  const MAX_TOOL_TURNS = slashCmd?.chatMaxTurns || (codeWorkspace ? 30 : 10);
  let turnAutoApprove = codeAutoRun;
  const turnRunId = uuid();
  let subagentsSpawned = 0;
  let chatGoalState = null; // null | { status: 'complete' | 'blocked', ... }
  let chatGoalNudges = 0;
  const MAX_CHAT_GOAL_NUDGES = 5;
  let chatRealToolCalls = 0;
  let currentUpstream = firstUpstream;

  try {
    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
      if (turn > 0) {
        if (ac.signal.aborted) break;
        currentUpstream = await callUpstream();
        if (!currentUpstream.ok) {
          const errTxt = (await currentUpstream.text().catch(() => '')).slice(0, 300);
          sse(res, 'error', { type: 'error', error: { type: 'api_error', message: `Upstream ${currentUpstream.status}: ${errTxt}` } });
          break;
        }
      }

      const turnBlocks = new Map(); // upstream index -> { outIndex, type, block, rawJson, closed }
      const upstreamAsstBlocks = [];
      let turnStop = 'end_turn';
      let buf = '';
      const dec = new TextDecoder();

      // The claude.ai UI stream parser is strictly sequential: once a content_block_start for
      // index N arrives, every later delta must belong to N (assets/83.js throws
      // StreamProtocolError "Content block index did not match the expected index" otherwise,
      // which the UI shows as "Connection lost"). Relays with interleaved thinking open the
      // next block before closing the previous one, so we normalize here: a new block start
      // closes everything still open first, and a straggler delta for an already-closed block
      // reopens it as a continuation block (with its accumulated content) under a fresh index.
      const finalizeToolJson = (entry) => {
        if (entry.type === 'tool_use' && entry.rawJson) {
          try { entry.block.input = JSON.parse(entry.rawJson); } catch {}
        }
      };
      const closeInUi = (entry) => {
        if (!entry.openInUi) return;
        entry.openInUi = false;
        if (!entry.block.stop_timestamp) entry.block.stop_timestamp = iso();
        finalizeToolJson(entry);
        sse(res, 'content_block_stop', { type: 'content_block_stop', index: entry.outIndex, stop_timestamp: entry.block.stop_timestamp });
      };
      const closeAllOpen = (except) => {
        for (const e of [...turnBlocks.values()].sort((a, b) => a.outIndex - b.outIndex)) {
          if (e !== except && e.openInUi) closeInUi(e);
        }
      };
      // Ensures `entry` is the one open block in the UI stream before emitting its delta.
      const ensureOpen = (entry) => {
        closeAllOpen(entry);
        if (!entry.openInUi) {
          entry.outIndex = nextOutIndex++;
          entry.openInUi = true;
          sse(res, 'content_block_start', { type: 'content_block_start', index: entry.outIndex, content_block: { ...entry.block } });
        }
      };

      const startBlock = (upIdx, cb) => {
        if (turnBlocks.has(upIdx)) return turnBlocks.get(upIdx);
        closeAllOpen(null); // strict sequencing: no other block may stay open when a new one starts
        const outIndex = nextOutIndex++;
        const ts = iso();
        const type = cb?.type || 'text';
        let block;
        if (type === 'thinking') {
          block = { start_timestamp: ts, stop_timestamp: null, type: 'thinking', thinking: '', summaries: [], cut_off: false };
        } else if (type === 'tool_use') {
          block = {
            start_timestamp: ts,
            stop_timestamp: null,
            type: 'tool_use',
            id: cb.id || `toolu_${uuid().replace(/-/g, '').slice(0, 20)}`,
            name: cb.name || 'tool',
            input: cb.input && typeof cb.input === 'object' ? cb.input : {},
          };
        } else {
          block = { start_timestamp: ts, stop_timestamp: null, type: 'text', text: '', citations: [] };
        }
        const entry = { outIndex, type, block, rawJson: '', closed: false, openInUi: true };
        turnBlocks.set(upIdx, entry);
        allSavedBlocks.push(block);
        sse(res, 'content_block_start', { type: 'content_block_start', index: outIndex, content_block: { ...block } });
        return entry;
      };

      for await (const chunk of currentUpstream.body) {
        if (ac.signal.aborted) break;
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = raw.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let ev; try { ev = JSON.parse(data); } catch { continue; }

          if (ev.type === 'message_start' && ev.message?.usage) {
            const u = ev.message.usage;
            if (Number.isFinite(u.input_tokens)) turnUsage.input_tokens += u.input_tokens;
            if (Number.isFinite(u.cache_read_input_tokens)) turnUsage.cache_read_input_tokens += u.cache_read_input_tokens;
            if (Number.isFinite(u.cache_creation_input_tokens)) turnUsage.cache_creation_input_tokens += u.cache_creation_input_tokens;
            if (Number.isFinite(u.output_tokens)) turnUsage.output_tokens += u.output_tokens;
          } else if (ev.type === 'content_block_start') {
            const t = ev.content_block?.type;
            if (t === 'thinking' || t === 'text' || t === 'tool_use') {
              startBlock(ev.index ?? 0, ev.content_block);
            }
          } else if (ev.type === 'content_block_delta') {
            const idx = ev.index ?? 0;
            if (ev.delta?.type === 'thinking_delta' && typeof ev.delta.thinking === 'string') {
              const entry = startBlock(idx, { type: 'thinking' });
              ensureOpen(entry);
              entry.block.thinking += ev.delta.thinking;
              sse(res, 'content_block_delta', { type: 'content_block_delta', index: entry.outIndex, delta: { type: 'thinking_delta', thinking: ev.delta.thinking } });
            } else if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
              const entry = startBlock(idx, { type: 'text' });
              ensureOpen(entry);
              entry.block.text += ev.delta.text;
              sse(res, 'content_block_delta', { type: 'content_block_delta', index: entry.outIndex, delta: { type: 'text_delta', text: ev.delta.text } });
            } else if (ev.delta?.type === 'input_json_delta' && typeof ev.delta.partial_json === 'string') {
              const entry = turnBlocks.get(idx);
              if (entry && entry.type === 'tool_use') {
                ensureOpen(entry);
                entry.rawJson += ev.delta.partial_json;
                sse(res, 'content_block_delta', { type: 'content_block_delta', index: entry.outIndex, delta: { type: 'input_json_delta', partial_json: ev.delta.partial_json } });
              }
            }
          } else if (ev.type === 'content_block_stop') {
            const entry = turnBlocks.get(ev.index ?? 0);
            if (entry) {
              entry.closed = true;
              closeInUi(entry); // no-op if we already closed it prematurely for strict sequencing
            }
          } else if (ev.type === 'message_delta') {
            if (ev.delta?.stop_reason) turnStop = ev.delta.stop_reason;
            if (ev.usage && typeof ev.usage === 'object') {
              if (Number.isFinite(ev.usage.output_tokens)) turnUsage.output_tokens += ev.usage.output_tokens;
              if (Number.isFinite(ev.usage.input_tokens) && ev.usage.input_tokens > 0 && turnUsage.input_tokens === 0) {
                turnUsage.input_tokens += ev.usage.input_tokens;
              }
            }
          } else if (ev.type === 'error') {
            sse(res, 'error', { type: 'error', error: ev.error });
          }
        }
      }

      // Close any unclosed blocks from this turn
      const orderedTurn = [...turnBlocks.values()].sort((a, b) => a.outIndex - b.outIndex);
      for (const entry of orderedTurn) {
        if (!entry.closed) entry.closed = true;
        closeInUi(entry);
        if (entry.type === 'text' && entry.block.text) {
          upstreamAsstBlocks.push({ type: 'text', text: entry.block.text });
        } else if (entry.type === 'tool_use') {
          upstreamAsstBlocks.push({ type: 'tool_use', id: entry.block.id, name: entry.block.name, input: entry.block.input || {} });
        }
      }

      finalStop = turnStop;
      const toolCalls = orderedTurn.filter((e) => e.type === 'tool_use');
      if (ac.signal.aborted) break;
      if (toolCalls.length === 0 || turnStop !== 'tool_use') {
        // Hard-gated /goal continuation loop in Chat mode when model stops without marking goal complete/blocked!
        if (slashCmd?.isGoal && !chatGoalState && chatGoalNudges < MAX_CHAT_GOAL_NUDGES && turn + 1 < MAX_TOOL_TURNS) {
          chatGoalNudges += 1;
          upstreamMessages.push({ role: 'assistant', content: upstreamAsstBlocks.length ? upstreamAsstBlocks : '(stopped without completion gate)' });
          const nudgeMsg =
            `[Goal Loop — Continuation ${chatGoalNudges}/${MAX_CHAT_GOAL_NUDGES}, remaining budget ${MAX_TOOL_TURNS - turn - 1}/${MAX_TOOL_TURNS}]\n` +
            'You ended the turn without calling `mark_goal_complete(summary, verification_evidence)` or `mark_goal_blocked(reason)`. ' +
            `Re-check every requirement of the goal ("${slashCmd.effectivePrompt.slice(0, 300)}"), run any missing research/verification tools, refine your answer if incomplete, and call \`mark_goal_complete\` with concrete verification evidence before finishing.`;
          upstreamMessages.push({ role: 'user', content: nudgeMsg });
          const tsN = iso();
          const noteTxt = `\n\n---\n> 🎯 **Goal 自动续跑（第 ${chatGoalNudges + 1} 轮 · 剩余 ${MAX_TOOL_TURNS - turn - 1}/${MAX_TOOL_TURNS} 轮）**：尚未通过验收闸门，继续深化与核验…\n\n`;
          const noteBlk = { start_timestamp: tsN, stop_timestamp: tsN, type: 'text', text: noteTxt, citations: [] };
          const noteIdx = nextOutIndex++;
          allSavedBlocks.push(noteBlk);
          sse(res, 'content_block_start', { type: 'content_block_start', index: noteIdx, content_block: { start_timestamp: tsN, stop_timestamp: null, type: 'text', text: '', citations: [] } });
          sse(res, 'content_block_delta', { type: 'content_block_delta', index: noteIdx, delta: { type: 'text_delta', text: noteTxt } });
          sse(res, 'content_block_stop', { type: 'content_block_stop', index: noteIdx, stop_timestamp: tsN });
          continue;
        }
        break;
      }

      // Execute tool calls, emit native tool_result SSE blocks to the UI, and feed results back to upstream!
      upstreamMessages.push({ role: 'assistant', content: upstreamAsstBlocks });
      const upstreamToolResults = [];

      // Launch spawn_subagent calls in parallel (works in BOTH Work mode and agentic Chat mode without working dir!)
      const subagentPromises = new Map();
      const planInfo = getPlanInfo();
      if (codeAgentBridge?.runSubagent) {
        for (const tc of toolCalls) {
          if (tc.block.name !== 'spawn_subagent') continue;
          const { id: toolUseId, input } = tc.block;
          if (subagentsSpawned >= planInfo.maxSubagents) {
            const msg = planInfo.plan === 'free'
              ? `Sub-agent limit reached (${planInfo.maxSubagents}/${planInfo.maxSubagents}). Standard users can summon up to ${planInfo.maxSubagents} sub-agents; cumulative recharge/balance over ¥${planInfo.thresholdRmb || 100} RMB automatically unlocks Pro (up to 5 sub-agents).`
              : `Sub-agent limit reached (${planInfo.maxSubagents}/${planInfo.maxSubagents}). Pro users can summon up to ${planInfo.maxSubagents} sub-agents per request.`;
            subagentPromises.set(toolUseId, Promise.resolve({ isError: true, text: msg }));
          } else {
            subagentsSpawned += 1;
            const slotIdx = subagentsSpawned;
            const p = codeAgentBridge
              .runSubagent({
                convId,
                turnRunId,
                slotIdx,
                maxSlots: planInfo.maxSubagents,
                name: input?.name || `Sub-agent ${slotIdx}`,
                task: input?.task || '',
                readOnly: input?.read_only !== false,
                workspace: codeWorkspace || null,
                model: resolved.uiModel,
                autoRun: turnAutoApprove,
                signal: ac.signal,
              })
              .then((text) => ({ isError: false, text }))
              .catch((e) => ({ isError: true, text: `Sub-agent error: ${String(e?.message || e)}` }));
            subagentPromises.set(toolUseId, p);
          }
        }
      }

      for (const tc of toolCalls) {
        const { id: toolUseId, name, input } = tc.block;
        const tsStart = iso();
        let uiContent = [];
        let upstreamResultText = '';
        let isError = false;

        try {
          if (name === 'spawn_subagent' && subagentPromises.has(toolUseId)) {
            const subRes = await subagentPromises.get(toolUseId);
            isError = Boolean(subRes.isError);
            uiContent = [{ type: 'text', text: subRes.text }];
            upstreamResultText = subRes.text;
          } else if (name === 'artifacts') {
            uiContent = [{ type: 'text', text: 'OK' }];
            upstreamResultText = `Artifact "${input?.title || input?.id || ''}" (${input?.command || 'create'}) rendered in the user's preview panel. Provide a brief concluding message without repeating the code.`;
          } else if (name === 'mark_goal_complete') {
            const sum = String(input?.summary || '').trim();
            const ev = String(input?.verification_evidence || '').trim();
            if (ev.length < 15 || (chatRealToolCalls === 0 && chatGoalNudges === 0 && tools.some((t) => t.name === 'web_search'))) {
              isError = true;
              upstreamResultText = 'REJECTED: Provide concrete verification_evidence (>=15 chars) and verify key claims/steps before calling mark_goal_complete.';
              uiContent = [{ type: 'text', text: upstreamResultText }];
            } else {
              chatGoalState = { status: 'complete', summary: sum, verification_evidence: ev };
              upstreamResultText = 'Goal completion accepted and verified. Present a crisp final summary to the user now.';
              uiContent = [{ type: 'text', text: 'Goal marked complete.' }];
            }
          } else if (name === 'mark_goal_blocked') {
            const rsn = String(input?.reason || 'Blocked').trim();
            chatGoalState = { status: 'blocked', reason: rsn };
            upstreamResultText = 'Goal blocker recorded. Clearly report the exact blocker to the user.';
            uiContent = [{ type: 'text', text: 'Goal blocked: ' + rsn }];
          } else if (name === 'web_search') {
          chatRealToolCalls += 1;
            console.log(`[web_search] query=${JSON.stringify(input?.query)}`);
            const results = await runWebSearch(input?.query, ac.signal);
            uiContent = results.map((r) => ({
              type: 'knowledge',
              title: r.title,
              url: r.url,
              text: r.snippet,
              metadata: {
                type: 'webpage_metadata',
                site_domain: r.site_domain,
                site_name: r.site_name,
                favicon_url: r.favicon_url,
              },
            }));
            upstreamResultText = results.length
              ? results.map((r, idx) => `${idx + 1}. ${r.title}\n   URL: ${r.url}\n   ${r.snippet}`).join('\n\n')
              : 'No search results found.';
          } else if (name === 'web_fetch') {
            console.log(`[web_fetch] url=${input?.url}`);
            const fetched = await runWebFetch(input?.url, ac.signal);
            if (fetched.error) {
              isError = true;
              uiContent = [{ type: 'text', text: `Fetch failed: ${fetched.error}` }];
              upstreamResultText = `Error fetching ${input?.url}: ${fetched.error}`;
            } else {
              uiContent = [{
                type: 'knowledge',
                title: fetched.title,
                url: fetched.url,
                text: fetched.text.slice(0, 500),
                metadata: { type: 'webpage_metadata', site_domain: fetched.site_domain, site_name: fetched.site_domain },
              }];
              upstreamResultText = `Title: ${fetched.title}\nURL: ${fetched.url}\n\n${fetched.text}`;
            }
          } else if (codeWorkspace && codeAgentBridge && codeAgentBridge.tools.some((t) => t.name === name)) {
            let allowed = true;
            if (codeAgentBridge.needsApproval.has(name) && !turnAutoApprove) {
              const decision = await codeAgentBridge.requestApproval({ convId, name, input: input || {}, workspace: codeWorkspace, signal: ac.signal });
              allowed = Boolean(decision?.allow);
              if (decision?.allowAll) turnAutoApprove = true;
            }
            if (!allowed) {
              isError = true;
              uiContent = [{ type: 'text', text: 'Declined by user.' }];
              upstreamResultText = 'The user declined this action.';
            } else {
              console.log(`[code:${name}] ws=${path.basename(codeWorkspace)} input=${JSON.stringify(input).slice(0, 140)}`);
              const out = await codeAgentBridge.runTool(name, input || {}, codeWorkspace, ac.signal);
              uiContent = [{ type: 'text', text: out }];
              upstreamResultText = out;
            }
          } else {
            uiContent = [{ type: 'text', text: `Unknown tool: ${name}` }];
            upstreamResultText = `Tool ${name} is not implemented.`;
            isError = true;
          }
        } catch (e) {
          isError = true;
          const emsg = String(e?.message || e);
          uiContent = [{ type: 'text', text: `Error: ${emsg}` }];
          upstreamResultText = `Error running ${name}: ${emsg}`;
        }

        const tsStop = iso();
        const outIdx = nextOutIndex++;
        const resultBlock = {
          start_timestamp: tsStart,
          stop_timestamp: tsStop,
          type: 'tool_result',
          tool_use_id: toolUseId,
          name,
          content: uiContent,
          is_error: isError,
        };
        allSavedBlocks.push(resultBlock);
        sse(res, 'content_block_start', { type: 'content_block_start', index: outIdx, content_block: resultBlock });
        sse(res, 'content_block_stop', { type: 'content_block_stop', index: outIdx, stop_timestamp: tsStop });

        upstreamToolResults.push({
          type: 'tool_result',
          tool_use_id: toolUseId,
          content: upstreamResultText,
          ...(isError ? { is_error: true } : {}),
        });
      }

      upstreamMessages.push({ role: 'user', content: upstreamToolResults });
    }
  } catch (e) {
    if (!ac.signal.aborted) {
      console.error('[stream]', e);
      sse(res, 'error', { type: 'error', error: { type: 'api_error', message: String(e.message || e) } });
    }
  } finally {
    if (activeStreams.get(convId) === ac) activeStreams.delete(convId);
  }

  sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: finalStop, stop_sequence: null } });
  sse(res, 'message_stop', { type: 'message_stop' });
  if (!res.writableEnded) res.end();

  const fullText = allSavedBlocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  if (slashCmd?.isCompact && fullText.trim()) {
    c.compact_summary = fullText.trim().slice(0, 12000);
    c.compact_checkpoint_uuid = asstId;
  }
  const approxInChars = String(systemPrompt || '').length + String(body.prompt || '').length;
  const turnCost = computeTurnCost({
    resolved,
    usage: turnUsage,
    cfg,
    fallbackInputChars: approxInChars,
    fallbackOutputChars: fullText.length,
  });
  const asstMsg = { uuid: asstId, sender: 'assistant', text: fullText, content: allSavedBlocks, parent: parentForAsst, created_at: created, turn_cost: turnCost };
  c.messages.push(asstMsg);
  c.leaf = asstId;
  c.updated_at = iso();
  if (!c.name && userMsg) c.name = userMsg.text.replace(/\s+/g, ' ').slice(0, 60) || (userMsg.files_v2?.[0]?.file_name || 'New chat');
  save();
  scheduleExactCostRefinement(c, asstMsg, resolved, turnUsage, cfg, balanceBeforePromise, approxInChars, fullText.length);
}

// ---- Floating Quick Ask (Option/Alt+Space Spotlight + Screenshot-to-Ask -> Handoff to Main Window) ----
export async function runQuickAskTurn({ prompt = '', imageIds = [], model = null, convId = null, res, signal }) {
  const cfg = getConfig();
  const resolved = resolveUpstreamModel(model || null, null, cfg);
  const balanceBeforePromise = activeStreams.size === 0 ? fetchBalanceSnapshotUsd(cfg) : Promise.resolve(null);

  const cid = (typeof convId === 'string' && convId.trim() && convs.has(convId.trim())) ? convId.trim() : uuid();
  let c = convs.get(cid);
  if (!c) {
    c = { uuid: cid, name: '', model: resolved.uiModel, project_uuid: null, settings: {}, created_at: iso(), updated_at: iso(), messages: [], leaf: null };
    convs.set(cid, c);
  }
  c.model = resolved.uiModel;

  const validFiles = [];
  for (const fid of Array.isArray(imageIds) ? imageIds : []) {
    const rec = uploads.get(fid);
    if (rec) validFiles.push(rec);
  }

  const cleanPrompt = String(prompt || '').trim() || (validFiles.length ? '请详细解答这张截图中的内容。' : '');
  const userId = uuid();
  const asstId = uuid();
  const parentUuid = c.leaf || ROOT_PARENT;
  const userMsg = {
    uuid: userId,
    sender: 'human',
    text: cleanPrompt,
    attachments: [],
    files_v2: validFiles,
    parent: parentUuid,
    created_at: iso(),
  };
  c.messages.push(userMsg);
  c.leaf = userId;
  if (!c.name) c.name = cleanPrompt.replace(/\s+/g, ' ').slice(0, 60) || 'Quick Ask';
  c.updated_at = iso();
  save();

  // Build full conversation history (supports multi-turn follow-ups inside Quick Ask AND seamless handoff to main window)
  const upstreamMessages = [];
  for (const m of c.messages) {
    if (m.sender === 'human') {
      const blocks = await buildUploadedBlocks(m.files_v2 || []);
      blocks.push({ type: 'text', text: m.text || 'Please analyze the attached image.' });
      upstreamMessages.push({ role: 'user', content: blocks });
    } else if (m.sender === 'assistant' && m.text) {
      upstreamMessages.push({ role: 'assistant', content: m.text });
    }
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const sendEv = (obj) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
  const spec = specById(resolved.uiModel, cfg);
  sendEv({ type: 'meta', convId: cid, model: resolved.uiModel, modelName: spec?.name || prettifyModelName(resolved.uiModel) });

  const sys = [
    'You are Fish AI Quick Ask, a fast, helpful desktop assistant. Give clear, concise, well-formatted Markdown answers. When a screenshot is attached, directly answer what the user asks about the screenshot.',
    customizePromptSection(),
  ].filter(Boolean).join('\n\n');

  const turnUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let fullText = '';
  try {
    const r = await upstreamStream({
      messages: upstreamMessages,
      system: sys,
      model: resolved.uiModel,
      sessionId: `quick-${cid}`,
      maxTokens: 4096,
      signal,
    });
    if (!r.ok) {
      const errTxt = (await r.text().catch(() => '')).slice(0, 300);
      sendEv({ type: 'error', message: `HTTP ${r.status}: ${errTxt}` });
      res.end();
      return;
    }
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body) {
      if (signal?.aborted) break;
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = raw.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let ev; try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === 'message_start' && ev.message?.usage) {
          const u = ev.message.usage;
          if (Number.isFinite(u.input_tokens)) turnUsage.input_tokens += u.input_tokens;
          if (Number.isFinite(u.cache_read_input_tokens)) turnUsage.cache_read_input_tokens += u.cache_read_input_tokens;
          if (Number.isFinite(u.cache_creation_input_tokens)) turnUsage.cache_creation_input_tokens += u.cache_creation_input_tokens;
        } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          fullText += ev.delta.text;
          sendEv({ type: 'delta', text: ev.delta.text });
        } else if (ev.type === 'message_delta' && ev.usage) {
          if (Number.isFinite(ev.usage.output_tokens)) turnUsage.output_tokens += ev.usage.output_tokens;
        } else if (ev.type === 'error') {
          sendEv({ type: 'error', message: ev.error?.message || JSON.stringify(ev.error) });
        }
      }
    }
  } catch (e) {
    if (!signal?.aborted) {
      sendEv({ type: 'error', message: String(e?.message || e) });
    }
  }

  const ts = iso();
  const turnCost = computeTurnCost({
    resolved,
    usage: turnUsage,
    cfg,
    fallbackInputChars: cleanPrompt.length + validFiles.length * 600,
    fallbackOutputChars: fullText.length,
  });
  const asstMsg = {
    uuid: asstId,
    sender: 'assistant',
    text: fullText,
    content: [{ start_timestamp: ts, stop_timestamp: ts, type: 'text', text: fullText, citations: [] }],
    parent: userId,
    created_at: ts,
    turn_cost: turnCost,
  };
  c.messages.push(asstMsg);
  c.leaf = asstId;
  c.updated_at = ts;
  save();
  scheduleExactCostRefinement(c, asstMsg, resolved, turnUsage, cfg, balanceBeforePromise, cleanPrompt.length + validFiles.length * 600, fullText.length);
  sendEv({ type: 'done', convId: cid, turn_cost: turnCost, fullText });
  if (!res.writableEnded) res.end();
}

// Streaming /v1/messages call using the active API profile (used by the Design studio and Settings test).
export async function upstreamStream({ messages, tools, system, signal, sessionId = 'local', maxTokens = 16384, model = null, includeThinking = false }) {
  const cfg = getConfig();
  const resolved = resolveUpstreamModel(model, null, cfg);
  const headers = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' };
  if (cfg.isRelay) {
    headers.authorization = `Bearer ${cfg.token}`;
    headers['user-agent'] = 'claude-cli/2.1.327 (external, sdk-cli)';
    headers['x-app'] = 'cli';
    headers['x-claude-code-session-id'] = sessionId;
    headers['anthropic-beta'] = 'claude-code-20250219,interleaved-thinking-2025-05-14';
  } else if (cfg.token) {
    headers['x-api-key'] = cfg.token;
  }
  const sys = cfg.isRelay
    ? [{ type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." }, { type: 'text', text: system }]
    : system;
  const endpoint = cfg.baseUrl + (cfg.isRelay ? '/v1/messages?beta=true' : '/v1/messages');
  const payload = {
    model: resolved.wireModel,
    max_tokens: maxTokens,
    stream: true,
    system: sys,
    messages,
    ...(includeThinking ? { thinking: { type: 'adaptive', display: 'summarized' } } : {}),
    ...(tools?.length ? { tools } : {}),
  };
  return fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload), signal });
}

// Returns true if the request was handled.
export async function handle(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  // ---- file uploads & previews --------------------------------------------
  const upMatch = p.match(/^\/api\/(?:organizations\/)?([^/]+)(?:\/projects\/([^/]+))?\/upload$/);
  if (upMatch && m === 'POST') return await handleUpload(req, res, upMatch[1], upMatch[2] || null), true;
  if (m === 'POST' && /\/convert_document$/.test(p)) return await handleConvertDocument(req, res), true;
  const fileGet = p.match(/^\/api\/(?:organizations\/)?[^/]+\/files\/([^/]+)(?:\/(preview|thumbnail|raw|document))?$/);
  if (fileGet && m === 'GET') return serveUploadedFile(res, fileGet[1]), true;

  // ---- projects (full local CRUD + docs + files + chats) ------------------
  if (/^\/api\/organizations\/[^/]+\/projects\/count$/.test(p) && m === 'GET') {
    const activeCount = [...projects.values()].filter((pr) => !pr.archived_at).length;
    return json(res, 200, { count: activeCount }), true;
  }
  if (/^\/api\/organizations\/[^/]+\/projects(_v2)?$/.test(p)) {
    const isV2 = p.endsWith('_v2');
    if (m === 'GET') {
      const starred = url.searchParams.get('starred') === 'true';
      const isArchived = url.searchParams.get('is_archived') === 'true';
      const q = (url.searchParams.get('search_query') || url.searchParams.get('searchQuery') || '').trim().toLowerCase();
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 100);
      const all = [...projects.values()]
        .filter((pr) => (isArchived ? Boolean(pr.archived_at) : !pr.archived_at))
        .filter((pr) => (!starred || pr.is_starred))
        .filter((pr) => (!q || (pr.name || '').toLowerCase().includes(q) || (pr.description || '').toLowerCase().includes(q)))
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
        .map(projectOut);
      const slice = all.slice(offset, offset + limit);
      if (isV2) return json(res, 200, { data: slice, pagination: { has_more: offset + slice.length < all.length, total: all.length } }), true;
      return json(res, 200, slice), true;
    }
    if (m === 'POST') {
      const b = (await readBody(req)) || {};
      const now = iso();
      const pr = {
        uuid: b.uuid || uuid(),
        name: String(b.name || 'Untitled project').trim(),
        description: String(b.description || ''),
        prompt_template: String(b.prompt_template || ''),
        is_private: b.is_private !== false,
        is_starred: false,
        archived_at: null,
        docs: [],
        file_uuids: [],
        created_at: now,
        updated_at: now,
      };
      projects.set(pr.uuid, pr);
      saveProjects();
      return json(res, 201, projectOut(pr)), true;
    }
  }
  const pm = p.match(/^\/api\/organizations\/([^/]+)\/projects\/([^/]+)(\/.*)?$/);
  if (pm) {
    const [, orgId, pid, sub = ''] = pm;
    const pr = projects.get(pid);
    if (!sub) {
      if (m === 'GET') {
        return pr ? json(res, 200, projectOut(pr)) : json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Project not found' } }), true;
      }
      if (m === 'PUT' || m === 'PATCH') {
        const b = (await readBody(req)) || {};
        if (!pr) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Project not found' } }), true;
        if (typeof b.name === 'string') pr.name = b.name;
        if (typeof b.description === 'string') pr.description = b.description;
        if (typeof b.prompt_template === 'string') pr.prompt_template = b.prompt_template;
        if ('is_starred' in b) pr.is_starred = !!b.is_starred;
        if ('is_private' in b) pr.is_private = !!b.is_private;
        if ('is_archived' in b) pr.archived_at = b.is_archived ? iso() : null;
        if ('archived_at' in b) pr.archived_at = b.archived_at;
        pr.updated_at = iso();
        saveProjects();
        return json(res, 200, projectOut(pr)), true;
      }
      if (m === 'DELETE') {
        projects.delete(pid);
        for (const c of convs.values()) if (c.project_uuid === pid) c.project_uuid = null;
        saveProjects(); save();
        res.writeHead(204); res.end(); return true;
      }
    }
    if (sub === '/conversations_v2' && m === 'GET') {
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 30);
      const all = [...convs.values()].filter((c) => c.project_uuid === pid && c.messages.length).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(convSummary);
      const slice = all.slice(offset, offset + limit);
      const hasMore = offset + slice.length < all.length;
      return json(res, 200, { data: slice, has_more: hasMore, pagination: { has_more: hasMore, total: all.length } }), true;
    }
    if (sub === '/sync' && m === 'POST') return json(res, 200, {}), true;
    if (sub === '/docs') {
      if (m === 'GET') {
        const compact = url.searchParams.get('compact') === 'true';
        const docs = (pr?.docs || []).map((d) => (compact ? { uuid: d.uuid, file_name: d.file_name, created_at: d.created_at } : d));
        return json(res, 200, docs), true;
      }
      if (m === 'POST') {
        if (!pr) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Project not found' } }), true;
        const b = (await readBody(req)) || {};
        const doc = { uuid: uuid(), file_name: String(b.file_name || 'Untitled.txt'), content: String(b.content || ''), created_at: iso() };
        pr.docs = [...(pr.docs || []), doc];
        pr.updated_at = iso();
        saveProjects();
        return json(res, 201, doc), true;
      }
    }
    const docMatch = sub.match(/^\/docs\/([^/]+)$/);
    if (docMatch) {
      const docId = docMatch[1];
      if (m === 'GET') {
        const doc = (pr?.docs || []).find((d) => d.uuid === docId);
        return doc ? json(res, 200, doc) : json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Doc not found' } }), true;
      }
      if (m === 'PUT' || m === 'PATCH') {
        const b = (await readBody(req)) || {};
        const doc = (pr?.docs || []).find((d) => d.uuid === docId);
        if (!doc) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Doc not found' } }), true;
        if (typeof b.file_name === 'string') doc.file_name = b.file_name;
        if (typeof b.content === 'string') doc.content = b.content;
        pr.updated_at = iso();
        saveProjects();
        return json(res, 200, doc), true;
      }
      if (m === 'DELETE') {
        if (pr) { pr.docs = (pr.docs || []).filter((d) => d.uuid !== docId); pr.updated_at = iso(); saveProjects(); }
        res.writeHead(204); res.end(); return true;
      }
    }
    if (sub === '/files' && m === 'GET') {
      const files = (pr?.file_uuids || []).map((fid) => uploads.get(fid)).filter(Boolean).map((rec) => uploadRecordToClientFile(rec, orgId));
      return json(res, 200, files), true;
    }
    if (sub === '/files/delete_many' && m === 'POST') {
      const b = (await readBody(req)) || {};
      const ids = new Set(b.file_uuids || b.uuids || []);
      if (pr) { pr.file_uuids = (pr.file_uuids || []).filter((fid) => !ids.has(fid)); pr.updated_at = iso(); saveProjects(); }
      return json(res, 200, { deleted: ids.size }), true;
    }
    const fdel = sub.match(/^\/files\/([^/]+)$/);
    if (fdel && m === 'DELETE') {
      if (pr) { pr.file_uuids = (pr.file_uuids || []).filter((fid) => fid !== fdel[1]); pr.updated_at = iso(); saveProjects(); }
      res.writeHead(204); res.end(); return true;
    }
    if (sub === '/kb/stats' && m === 'GET') {
      let chars = 0;
      for (const d of pr?.docs || []) chars += (d.content || '').length;
      for (const fid of pr?.file_uuids || []) chars += uploads.get(fid)?.size_bytes || 0;
      return json(res, 200, { total_tokens: Math.ceil(chars / 4), max_tokens: 200000, doc_count: (pr?.docs || []).length, file_count: (pr?.file_uuids || []).length }), true;
    }
    if (sub === '/syncs' && m === 'GET') return json(res, 200, []), true;
    if (sub === '/accounts' && m === 'GET') return json(res, 200, [{ account: getAccount(), role: 'owner', created_at: NOW }]), true;
    if (sub === '/permissions' && m === 'GET') return json(res, 200, { can_edit: true, can_delete: true, can_manage_knowledge: true, can_invite: false }), true;
  }

  // ---- model selector config & state --------------------------------------
  const msGet = p.match(/^\/api\/organizations\/[^/]+\/model_selector\/([^/]+)$/);
  if (msGet && m === 'GET') {
    return json(res, 200, { model_selector_config: getModelSelectorConfig(), model_selector_state: getModelSelectorState() }), true;
  }
  const msPatch = p.match(/^\/api\/organizations\/[^/]+\/model_selector_state\/([^/]+)$/);
  if (msPatch && (m === 'PATCH' || m === 'PUT' || m === 'POST')) {
    const body = (await readBody(req)) || {};
    return json(res, 200, patchSelectorState(msPatch[1], body)), true;
  }

  // ---- conversations & completion -----------------------------------------
  const cm = p.match(/^\/api\/organizations\/[^/]+\/chat_conversations\/([^/]+)(\/[a-z0-9_]+)?$/);
  if (cm) {
    const [, id, sub] = cm;
    if (m === 'POST' && (sub === '/completion' || sub === '/completion2')) return await runCompletion(req, res, id, false), true;
    if (m === 'POST' && (sub === '/retry_completion' || sub === '/retry_completion2')) return await runCompletion(req, res, id, true), true;
    if (m === 'POST' && sub === '/stop_response') {
      activeStreams.get(id)?.abort();
      activeStreams.delete(id);
      return json(res, 200, {}), true;
    }
    // Polled by the UI to reconcile in-progress completions (e.g. the "Check now" banner).
    // Local completions are single-process: report whether a stream is active right now.
    if (m === 'GET' && sub === '/completion_status') {
      const pending = activeStreams.has(id);
      return json(res, 200, { is_pending: pending, is_error: false, status: pending ? 'in_progress' : 'idle' }), true;
    }
    if (m === 'POST' && sub === '/title') {
      const c = convs.get(id);
      const b = (await readBody(req)) || {};
      const t = c?.name || String(b.message_content || '').replace(/\s+/g, ' ').slice(0, 60) || 'New chat';
      if (c && !c.name) { c.name = t; save(); }
      return json(res, 200, { title: t }), true;
    }
    if (!sub && m === 'GET') {
      const c = convs.get(id);
      return c ? json(res, 200, convFull(c)) : json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Conversation not found' } }), true;
    }
    if (!sub && (m === 'PUT' || m === 'PATCH')) {
      const c = convs.get(id);
      const b = (await readBody(req)) || {};
      if (c) {
        if (typeof b.name === 'string') c.name = b.name;
        if ('is_starred' in b) c.is_starred = !!b.is_starred;
        if ('is_archived' in b) c.is_archived = !!b.is_archived;
        if ('project_uuid' in b) c.project_uuid = b.project_uuid || null;
        if (typeof b.model === 'string') c.model = parseModelString(b.model).baseId;
        if (b.settings && typeof b.settings === 'object') c.settings = { ...(c.settings || {}), ...b.settings };
        c.updated_at = iso();
        save();
      }
      return json(res, 200, c ? convSummary(c) : {}), true;
    }
    if (!sub && m === 'DELETE') { convs.delete(id); save(); res.writeHead(204); res.end(); return true; }
  }
  if (m === 'POST' && /\/chat_conversations\/delete_many$/.test(p)) {
    const b = (await readBody(req)) || {};
    for (const cid of b.conversation_uuids || b.uuids || []) convs.delete(cid);
    save();
    return json(res, 200, {}), true;
  }
  if (m === 'POST' && /\/chat_conversations$/.test(p)) {
    const b = (await readBody(req)) || {};
    const id = b.uuid || uuid();
    const resolved = resolveUpstreamModel(b.model, null, getConfig());
    let codeWorkspace = null;
    if (req.headers['x-code-mode'] === '1' && req.headers['x-local-app'] === '1' && codeAgentBridge) {
      let rawWs = '';
      try { rawWs = decodeURIComponent(String(req.headers['x-code-workspace'] || '')); } catch {}
      try { codeWorkspace = codeAgentBridge.validateWorkspace(rawWs); } catch {}
    }
    const c = { uuid: id, name: b.name || '', model: resolved.uiModel, project_uuid: b.project_uuid || null, code_workspace: codeWorkspace, settings: b.settings || {}, created_at: iso(), updated_at: iso(), messages: [], leaf: null };
    convs.set(id, c); save();
    return json(res, 201, convSummary(c)), true;
  }
  if (m === 'GET' && /\/chat_conversations_v2$/.test(p)) {
    const starred = url.searchParams.get('starred') === 'true';
    const archived = url.searchParams.get('archived') === 'true';
    const includeCode = url.searchParams.get('include_code') === 'true';
    const filterWs = url.searchParams.get('code_workspace') || '';
    const q = (url.searchParams.get('searchQuery') || url.searchParams.get('search_query') || '').trim().toLowerCase();
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 30);
    const all = [...convs.values()]
      .filter((c) => {
        if (!c.messages.length) return false;
        if (archived ? !c.is_archived : !!c.is_archived) return false;
        if (starred && !c.is_starred) return false;
        if (filterWs) return c.code_workspace && normalizeWsKey(c.code_workspace) === normalizeWsKey(filterWs);
        if (!includeCode && c.code_workspace) return false;
        return true;
      })
      .filter((c) => !q || (c.name || '').toLowerCase().includes(q) || c.messages.some((msg) => (msg.text || '').toLowerCase().includes(q)))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map(convSummary);
    const slice = all.slice(offset, offset + limit);
    return json(res, 200, { data: slice, has_more: offset + slice.length < all.length }), true;
  }
  if (m === 'GET' && /\/composer_notices$/.test(p)) return json(res, 200, { notices: [] }), true;
  if (m === 'POST' && p.includes('ConversationService/ReadAccountComposerNotice')) return json(res, 200, {}), true;
  if (m === 'GET' && /^\/api\/organizations\/[^/]+$/.test(p)) return json(res, 200, organization), true;

  // ---- bootstrap & health -------------------------------------------------
  if (p === '/edge-api/bootstrap' || /^\/edge-api\/bootstrap\/[^/]+\/app_start$/.test(p)) return json(res, 200, bootstrap()), true;
  if (p.startsWith('/edge-api/client-health/')) return json(res, 200, {}), true;

  // ---- account settings & auxiliary stubs ---------------------------------
  if (p === '/api/account/settings') {
    if (m === 'PUT' || m === 'PATCH' || m === 'POST') {
      const b = (await readBody(req)) || {};
      accountSettings = { ...accountSettings, ...b };
      saveSettings();
      return json(res, 200, accountSettings), true;
    }
    return json(res, 200, accountSettings), true;
  }
  if (p === '/v1/privacy-consents') {
    if (m === 'PUT' || m === 'POST') { await readBody(req); return json(res, 200, { consents: [] }), true; }
    return json(res, 200, { consents: [] }), true;
  }
  if (m === 'GET') {
    if (/\/current_user_access$/.test(p)) return json(res, 200, {}), true;
    if (p === '/api/account_profile') return json(res, 200, {}), true;
    if (p === '/api/account/raven_eligible') return json(res, 200, { eligible: false }), true;
    if (/\/activation\/[^/]+\/tasks$/.test(p)) return json(res, 200, { tasks: [] }), true;
    if (p === '/api/organizations/discoverable') return json(res, 200, { organizations: [], can_create_personal: true }), true;
    if (/\/user_settings$/.test(p)) return json(res, 200, {}), true;
    if (/\/user_artifacts\/count$/.test(p)) return json(res, 200, { count: collectUserArtifacts().length }), true;
    if (/\/user_artifacts$/.test(p)) {
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 30);
      const all = collectUserArtifacts();
      const slice = all.slice(offset, offset + limit);
      return json(res, 200, { artifacts: slice, has_more: offset + slice.length < all.length }), true;
    }
    if (p === '/api/frame/artifacts') return json(res, 200, { artifacts: [] }), true;
    if (/\/artifacts\/[^/]+\/versions$/.test(p)) return json(res, 200, { artifact_versions: [] }), true;
    if (/\/published_artifacts$/.test(p)) return json(res, 200, []), true;
    if (/\/library\/mine$/.test(p)) {
      const empty = { items: [], has_more: false };
      return json(res, 200, { by_kind: { skill: empty, plugin: empty, connector: empty }, items: [], has_more: false }), true;
    }
    if (/\/mcp\/remote_servers(_with_connection)?$/.test(p)) return json(res, 200, []), true;
    if (/\/mcp\/v2\/bootstrap$/.test(p)) return json(res, 200, { servers: [], tools: [] }), true;
    if (/^\/api\/directory\//.test(p)) return json(res, 200, { servers: [], data: [], next_cursor: null }), true;
    if (/\/directory\/plugins$/.test(p)) return json(res, 200, { plugins: [], data: [], next_cursor: null }), true;
    if (/\/oauth_tokens$/.test(p)) return json(res, 200, []), true;
    if (/\/list_styles$/.test(p)) return json(res, 200, []), true;
    if (/\/shares$/.test(p)) return json(res, 200, []), true;
    if (/\/notification\/preferences$/.test(p)) return json(res, 200, {}), true;
    if (/\/feature_settings$/.test(p)) return json(res, 200, { enabled_web_search: true, enabled_artifacts_attachments: true }), true;
    if (/\/cowork_settings$|\/memory\/settings$|\/sync\/settings$|\/reflections\/settings$/.test(p)) return json(res, 200, {}), true;
    if (/\/subscription_(details|status)$/.test(p)) return json(res, 200, { status: 'active' }), true;
    if (p === '/v1/code/triggers') return json(res, 200, { data: [] }), true;
    if (p === '/v1/code/sessions') return json(res, 200, { data: [], has_more: false }), true;
    if (p === '/v1/code/notifications') return json(res, 200, { notifications: [], data: [] }), true;
    if (p === '/v1/code/channels') return json(res, 200, { channels: [], data: [] }), true;
    if (/^\/v1\/environment_providers\/.*\/environments$/.test(p)) return json(res, 200, { environments: [] }), true;
    if (/\/kyc_status$/.test(p)) return json(res, 200, { status: 'not_required' }), true;
    if (/\/sync\/github\/auth$/.test(p)) return json(res, 200, { authenticated: false }), true;
    if (p === '/api/auth/sessions/list-active') return json(res, 200, { sessions: [], total: 0 }), true;
    if (p === '/api/auth/mfa' || p === '/api/auth/mfa/keys') return json(res, 200, { enabled: false, keys: [] }), true;
  }

  return false;
}
