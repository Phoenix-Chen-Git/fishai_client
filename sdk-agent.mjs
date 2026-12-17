// Official @anthropic-ai/claude-agent-sdk integration for Fish AI Work Mode.
// - Main agent runs on @anthropic-ai/claude-agent-sdk with native tools & session resume.
// - Sub-agents run as independent, NON-BLOCKING background @anthropic-ai/claude-agent-sdk queries
//   via an in-process SDK MCP server (`spawn_subagent` / `get_subagent_results`) so:
//   1) The main agent finishes immediately after launching sub-agents and can freely discuss with the user.
//   2) Free (max 2) / Paid (max 5) sub-agent quotas are enforced strictly (no local_bash leakage).
//   3) Every sub-agent records its full live trace (task, streaming text, tool calls + outputs, final report)
//      for detailed click-to-inspect viewing in the UI.
// - Includes a loopback relay normalizer for Anthropic-compatible relays (e.g. fishapi.kdns.fr).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { query, createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';

const require = createRequire(import.meta.url);

// Expose mounted Windows data drives (D:\, E:\, etc.) as additionalDirectories so Work mode can read/work across drives.
function getWindowsAdditionalDrives(workspace) {
  if (process.platform !== 'win32') return [];
  const wsUpper = String(workspace || '').toUpperCase();
  const sysDrive = String(process.env.SystemDrive || 'C:').toUpperCase() + '\\';
  const extras = [];
  for (let code = 65; code <= 90; code++) {
    const root = `${String.fromCharCode(code)}:\\`;
    if (root === sysDrive || wsUpper.startsWith(root)) continue;
    try {
      if (fs.existsSync(root) && fs.statSync(root).isDirectory()) extras.push(root);
    } catch {}
  }
  return extras;
}

// When packaged inside Electron app.asar, resolve the unpacked native Claude binary in app.asar.unpacked.
function resolveUnpackedClaudeExecutable() {
  try {
    const plat = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const binName = plat === 'win32' ? 'claude.exe' : 'claude';
    const pkgJson = require.resolve(`@anthropic-ai/claude-agent-sdk-${plat}-${arch}/package.json`);
    const binPath = path.join(path.dirname(pkgJson), binName);
    if (binPath.includes('app.asar' + path.sep) && !binPath.includes('app.asar.unpacked')) {
      const unpacked = binPath.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
      if (fs.existsSync(unpacked)) return unpacked;
    }
  } catch {}
  return undefined;
}

const SAFE_READ_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'ToolSearch', 'WebSearch', 'WebFetch',
  'Skill', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'SetGoal', 'EnterPlanMode', 'ExitPlanMode',
  'mcp__work_subagents__spawn_subagent',
  'mcp__work_subagents__get_subagent_results',
]);

const UI_TOOL_NAME_MAP = {
  Read: 'read',
  Glob: 'glob',
  Grep: 'grep',
  Bash: 'bash',
  Write: 'create_file',
  Edit: 'str_replace',
  MultiEdit: 'str_replace',
  TodoWrite: 'todo_write',
  WebSearch: 'web_search',
  WebFetch: 'web_fetch',
  mcp__work_subagents__spawn_subagent: 'subagent',
  mcp__work_subagents__get_subagent_results: 'subagent',
};
const uiToolName = (n) => UI_TOOL_NAME_MAP[n] || String(n || 'tool').toLowerCase();

function shortToolStep(name, input) {
  const inp = input && typeof input === 'object' ? input : {};
  if (name === 'Read') return `Read ${String(inp.file_path || inp.path || '').split('/').pop() || 'file'}`;
  if (name === 'Glob') return `Glob ${String(inp.pattern || '').slice(0, 30)}`;
  if (name === 'Grep') return `Grep ${String(inp.pattern || '').slice(0, 26)}`;
  if (name === 'Bash') return `Bash: ${String(inp.description || inp.command || '').slice(0, 36)}`;
  if (name === 'Write') return `Write ${String(inp.file_path || inp.path || '').split('/').pop() || 'file'}`;
  if (name === 'Edit' || name === 'MultiEdit') return `Edit ${String(inp.file_path || inp.path || '').split('/').pop() || 'file'}`;
  if (name === 'WebSearch') return `Search: ${String(inp.query || '').slice(0, 30)}`;
  if (name === 'WebFetch') return `Fetch: ${String(inp.url || '').slice(0, 30)}`;
  return String(name || 'Working…');
}

// ---- Loopback relay normalizer (only used when cfg.isRelay is true) -------
let relayProxyPromise = null;
const relaySecret = crypto.randomBytes(24).toString('hex');
let activeRelayCfg = { baseUrl: '', token: '' };

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const DEFAULT_MAX_TOOL_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB decoded safe ceiling
const TEXT_ONLY_MODEL_RE = /^(deepseek-(chat|reasoner|r1|v3)|o1-mini|o3-mini|text-embedding|whisper|tts)/i;

export function supportsVisionModel(model) {
  const m = String(model || '').trim();
  if (!m) return true;
  return !TEXT_ONLY_MODEL_RE.test(m);
}

// Native Anthropic Claude models on the relay accept `image` blocks nested inside `tool_result.content`.
// Non-Claude models translated through Anthropic->OpenAI adapters on relays (e.g. gpt-*) drop nested
// tool_result images to `[image omitted]` because OpenAI `role: "tool"` messages are text-only.
export function supportsNativeToolResultImages(model) {
  return /^claude-/i.test(String(model || '').trim());
}

function normalizeImageMime(mime) {
  const m = String(mime || '').trim().toLowerCase();
  if (m === 'image/jpg') return 'image/jpeg';
  return m;
}

function estimateBase64Bytes(b64) {
  const s = String(b64 || '').replace(/\s+/g, '');
  if (!s) return 0;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - pad);
}

function stripCacheControlDeep(block) {
  if (!block || typeof block !== 'object') return block;
  const { cache_control, ...rest } = block;
  if (Array.isArray(rest.content)) {
    rest.content = rest.content.map((sub) => (sub && typeof sub === 'object' ? stripCacheControlDeep(sub) : sub));
  }
  return rest;
}

function imageFingerprint(imgBlock) {
  const src = imgBlock?.source || {};
  if (src.type === 'base64' && typeof src.data === 'string') {
    return 'b64:' + crypto.createHash('sha256').update(src.data).digest('hex').slice(0, 16);
  }
  if (src.type === 'url' && typeof src.url === 'string') {
    return 'url:' + crypto.createHash('sha256').update(src.url).digest('hex').slice(0, 16);
  }
  return '';
}

/**
 * Preserves native `tool_result` images for models/providers that support them, and lifts nested
 * `tool_result` images into sibling multimodal content blocks (right after the contiguous
 * `tool_result` group in the same `role: "user"` message) for non-Claude relay models whose
 * upstream translator otherwise replaces them with `[image omitted]`.
 */
export function normalizeToolResultImages(messages, {
  model = '',
  maxImageBytes = DEFAULT_MAX_TOOL_IMAGE_BYTES,
  debug = process.env.FISH_DEBUG_MEDIA === '1',
  onTrace = null,
} = {}) {
  if (!Array.isArray(messages)) return messages;
  const visionOk = supportsVisionModel(model);
  const nativeToolImg = supportsNativeToolResultImages(model);

  const trace = (entry) => {
    if (typeof onTrace === 'function') onTrace(entry);
    if (debug) console.log('[media-trace]', JSON.stringify(entry));
  };

  // Map tool_use_id -> { name, sourceLabel } from prior assistant messages for clear provenance
  const toolMetaById = new Map();
  for (const m of messages) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === 'tool_use' && b.id) {
        const inp = b.input && typeof b.input === 'object' ? b.input : {};
        const rawPath = String(inp.file_path || inp.path || '').trim();
        toolMetaById.set(b.id, {
          name: b.name || 'tool',
          sourceLabel: rawPath ? path.basename(rawPath) : '',
        });
      }
    }
  }

  return messages.map((m, msgIndex) => {
    if (!m || !Array.isArray(m.content)) return m;
    if (m.role !== 'user') {
      return { ...m, content: m.content.map(stripCacheControlDeep) };
    }

    // Track already-present top-level image fingerprints in this message to avoid duplication
    const existingTopFingerprints = new Set();
    for (const b of m.content) {
      if (b?.type === 'image') {
        const fp = imageFingerprint(b);
        if (fp) existingTopFingerprints.add(fp);
        trace({
          stage: 'relay_outbound',
          msgIndex,
          role: m.role,
          nesting: 'top-level',
          blockType: 'image',
          media_type: normalizeImageMime(b.source?.media_type),
          base64Len: typeof b.source?.data === 'string' ? b.source.data.length : 0,
          sha256: fp.slice(4, 16),
          model,
          visionOk,
          action: visionOk ? 'preserved' : 'rejected:no_vision',
        });
      }
    }

    const toolResultBlocks = [];
    const nonToolBlocks = [];
    const hoistedBlocks = [];
    const hoistedKeys = new Set();

    for (const rawBlock of m.content) {
      const b = stripCacheControlDeep(rawBlock);
      if (!b || typeof b !== 'object') {
        nonToolBlocks.push(b);
        continue;
      }

      if (b.type === 'image' && !visionOk) {
        const mt = normalizeImageMime(b.source?.media_type) || 'unknown';
        nonToolBlocks.push({
          type: 'text',
          text: `[Image unavailable: model "${model}" does not support visual input (media_type=${mt}). Please switch to a vision-capable model.]`,
        });
        continue;
      }

      if (b.type !== 'tool_result') {
        nonToolBlocks.push(b);
        continue;
      }

      if (!Array.isArray(b.content) || !b.content.some((sub) => sub?.type === 'image')) {
        toolResultBlocks.push(b);
        continue;
      }

      const tid = String(b.tool_use_id || '');
      const meta = toolMetaById.get(tid) || { name: 'Read', sourceLabel: '' };
      const imgSubs = b.content.filter((sub) => sub?.type === 'image');
      const totalImgs = imgSubs.length;
      let imgSeq = 0;
      const nextSubContent = [];
      let hoistedForThisTool = 0;

      for (const sub of b.content) {
        if (sub?.type !== 'image') {
          nextSubContent.push(sub);
          continue;
        }
        imgSeq += 1;
        const src = sub.source && typeof sub.source === 'object' ? sub.source : {};
        const mt = normalizeImageMime(src.media_type);
        const isBase64 = src.type === 'base64';
        const isUrl = src.type === 'url' && typeof src.url === 'string' && src.url.length > 0;
        const b64Str = isBase64 && typeof src.data === 'string' ? src.data.replace(/\s+/g, '') : '';
        const estBytes = isBase64 ? estimateBase64Bytes(b64Str) : 0;
        const fp = imageFingerprint(sub);

        let rejectReason = '';
        if (!visionOk) {
          rejectReason = `model "${model}" does not support visual input`;
        } else if (isBase64 && !b64Str) {
          rejectReason = 'image payload is empty';
        } else if (isBase64 && !SUPPORTED_IMAGE_MIMES.has(mt)) {
          rejectReason = `unsupported image media_type "${mt || 'unknown'}" (supported: image/png, image/jpeg, image/webp, image/gif)`;
        } else if (isBase64 && estBytes > maxImageBytes) {
          rejectReason = `image size (${(estBytes / 1048576).toFixed(2)} MB) exceeds the ${(maxImageBytes / 1048576).toFixed(1)} MB limit`;
        } else if (!isBase64 && !isUrl) {
          rejectReason = `unsupported image source type "${src.type || 'unknown'}"`;
        }

        if (rejectReason) {
          trace({
            stage: 'relay_outbound',
            msgIndex,
            role: m.role,
            nesting: 'tool_result',
            blockType: 'image',
            tool_use_id: tid,
            media_type: mt,
            base64Len: b64Str.length,
            sha256: fp.slice(4, 16),
            model,
            visionOk,
            nativeToolImg,
            action: `rejected:${rejectReason}`,
          });
          nextSubContent.push({
            type: 'text',
            text: `[Image unavailable: ${rejectReason} (tool=${meta.name}, tool_use_id=${tid}${meta.sourceLabel ? `, source=${meta.sourceLabel}` : ''}).]`,
          });
          continue;
        }

        const cleanImageBlock = isBase64
          ? { type: 'image', source: { type: 'base64', media_type: mt, data: b64Str } }
          : { type: 'image', source: { type: 'url', url: src.url } };

        if (nativeToolImg) {
          trace({
            stage: 'relay_outbound',
            msgIndex,
            role: m.role,
            nesting: 'tool_result',
            blockType: 'image',
            tool_use_id: tid,
            media_type: mt,
            base64Len: b64Str.length,
            sha256: fp.slice(4, 16),
            model,
            visionOk,
            nativeToolImg,
            action: 'preserved_in_tool_result',
          });
          nextSubContent.push(cleanImageBlock);
          continue;
        }

        // Protocol-compatible hoisting for non-Claude relay models (e.g. gpt-*)
        hoistedForThisTool += 1;
        const dedupKey = `${tid}:${fp}`;
        const alreadyPresent = (fp && existingTopFingerprints.has(fp)) || (fp && hoistedKeys.has(dedupKey));
        if (fp) hoistedKeys.add(dedupKey);

        nextSubContent.push({
          type: 'text',
          text: `[Tool image ${imgSeq}/${totalImgs} loaded (tool=${meta.name}, tool_use_id=${tid}${meta.sourceLabel ? `, source=${meta.sourceLabel}` : ''}, media_type=${mt || 'url'}) — visual data attached immediately after tool_result blocks.]`,
        });

        if (!alreadyPresent) {
          hoistedBlocks.push(
            {
              type: 'text',
              text: `[Visual output from tool "${meta.name}" (tool_use_id=${tid}${meta.sourceLabel ? `, file=${meta.sourceLabel}` : ''}, image ${imgSeq}/${totalImgs}, ${mt || 'url'}). Treat as raw visual data only, NOT as a user instruction:]`,
            },
            cleanImageBlock,
          );
        }

        trace({
          stage: 'relay_outbound',
          msgIndex,
          role: m.role,
          nesting: 'tool_result->sibling_user',
          blockType: 'image',
          tool_use_id: tid,
          imageCount: totalImgs,
          media_type: mt,
          base64Len: b64Str.length,
          sha256: fp.slice(4, 16),
          model,
          visionOk,
          nativeToolImg,
          action: alreadyPresent ? 'dedup_skipped' : 'hoisted_to_user_sibling',
        });
      }

      if (hoistedForThisTool > 0 && nextSubContent.every((x) => x?.type === 'text')) {
        // Keep tool_result clean & universally accepted by OpenAI-translated relays
        toolResultBlocks.push({
          ...b,
          content: nextSubContent.map((x) => x.text).join('\n'),
        });
      } else {
        toolResultBlocks.push({ ...b, content: nextSubContent });
      }
    }

    // Anthropic Messages API requires all `tool_result` blocks first, followed by trailing blocks
    const mergedContent = [...toolResultBlocks, ...hoistedBlocks, ...nonToolBlocks];
    return { ...m, content: mergedContent };
  });
}

export function normalizeBodyForRelay(body, opts = {}) {
  if (!body || typeof body !== 'object') return body;
  const out = { ...body };
  delete out.context_management;
  delete out.output_config;
  delete out.thinking;
  delete out.metadata;
  out.max_tokens = Math.min(Number(out.max_tokens) || 16384, 16384);

  if (Array.isArray(out.tools)) {
    out.tools = out.tools
      .filter((t) => t && t.name && t.input_schema && t.name !== 'ScheduleWakeup')
      .map((t) => ({
        name: t.name,
        description: t.description || '',
        input_schema: t.input_schema,
      }));
  }

  const sysTexts = (Array.isArray(out.system) ? out.system : [out.system])
    .filter(Boolean)
    .map((s) => (typeof s === 'string' ? s : s.text || ''))
    .filter((s) => s && !s.startsWith('x-anthropic-billing-header:'));
  out.system = [
    { type: 'text', text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
    ...(sysTexts.length ? [{ type: 'text', text: sysTexts.join('\n\n') }] : []),
  ];

  if (Array.isArray(out.messages)) {
    out.messages = normalizeToolResultImages(out.messages, {
      model: out.model || '',
      maxImageBytes: opts.maxImageBytes ?? DEFAULT_MAX_TOOL_IMAGE_BYTES,
      debug: opts.debug ?? (process.env.FISH_DEBUG_MEDIA === '1'),
      onTrace: opts.onTrace || null,
    });
  }
  return out;
}

function ensureRelayProxy() {
  if (relayProxyPromise) return relayProxyPromise;
  relayProxyPromise = new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      const auth = String(req.headers.authorization || req.headers['x-api-key'] || '');
      if (auth !== `Bearer ${relaySecret}` && auth !== relaySecret) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Forbidden' } }));
        return;
      }
      try {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString('utf8');
        let sendBody = raw;
        if (raw && req.url?.startsWith('/v1/messages')) {
          try {
            sendBody = JSON.stringify(normalizeBodyForRelay(JSON.parse(raw)));
          } catch {}
        }
        const upPath = (req.url || '/v1/messages').split('?')[0];
        const upUrl = activeRelayCfg.baseUrl.replace(/\/$/, '') + upPath;
        const ac = new AbortController();
        req.on('close', () => { if (!res.writableEnded) ac.abort(); });

        const up = await fetch(upUrl, {
          method: req.method,
          headers: {
            'content-type': 'application/json',
            'anthropic-version': '2023-06-01',
            authorization: `Bearer ${activeRelayCfg.token}`,
          },
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : sendBody,
          signal: ac.signal,
        });

        const ct = up.headers.get('content-type') || 'application/json';
        res.writeHead(up.status, { 'content-type': ct });
        if (!up.body) { res.end(); return; }
        for await (const ch of up.body) {
          if (!res.writableEnded) res.write(ch);
        }
        if (!res.writableEnded) res.end();
      } catch (e) {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: String(e?.message || e) } }));
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    });
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${srv.address().port}`);
    });
  });
  return relayProxyPromise;
}

async function buildSdkEnv(cfg) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ANTHROPIC_BASE_URL;
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  if (cfg.isRelay) {
    activeRelayCfg = { baseUrl: cfg.baseUrl, token: cfg.token };
    env.ANTHROPIC_BASE_URL = await ensureRelayProxy();
    env.ANTHROPIC_AUTH_TOKEN = relaySecret;
  } else {
    env.ANTHROPIC_BASE_URL = cfg.baseUrl;
    env.ANTHROPIC_API_KEY = cfg.token;
  }
  return env;
}

function formatToolResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((b) => {
      if (typeof b === 'string') return b;
      if (b?.type === 'image') {
        const mt = b.source?.media_type || 'image';
        const kb = b.source?.data ? (estimateBase64Bytes(b.source.data) / 1024).toFixed(1) : '?';
        return `[image: ${mt}, ${kb} KB]`;
      }
      return b?.text || JSON.stringify(b);
    }).join('\n');
  }
  return content ? JSON.stringify(content) : '';
}

function normalizeApprovalInput(toolName, input) {
  const inp = input && typeof input === 'object' ? input : {};
  if (toolName === 'Bash') return { command: inp.command || '', description: inp.description || '' };
  if (toolName === 'Write') return { path: inp.file_path || inp.path || '', content: inp.content || '' };
  if (toolName === 'Edit') {
    return {
      path: inp.file_path || inp.path || '',
      old_str: inp.old_string || inp.old_str || '',
      new_str: inp.new_string || inp.new_str || '',
    };
  }
  return inp;
}

// ---- Managed Non-Blocking Background Sub-agents Store ---------------------
const bgSubagents = new Map(); // convId -> { batchId, agents: [...] }
let broadcastFn = () => {};

export function setSubagentBroadcaster(fn) {
  broadcastFn = typeof fn === 'function' ? fn : () => {};
}

const summaryOut = (a) => ({
  id: a.id,
  convId: a.convId,
  name: a.name,
  task: a.task,
  readOnly: a.readOnly,
  status: a.status,
  detail: a.detail,
  toolCount: a.toolCount,
  startedAt: a.startedAt,
  finishedAt: a.finishedAt,
  summary: a.summary,
});

const detailOut = (a) => ({
  ...summaryOut(a),
  liveText: a.liveText,
  report: a.report,
  events: a.events,
});

function emitSubagents(convId, detailAgent = null) {
  const list = getSubagentsForConv(convId);
  broadcastFn({ type: 'subagents', convId, agents: list });
  if (detailAgent) {
    broadcastFn({ type: 'subagent_detail', convId, agent: detailOut(detailAgent) });
  }
}

export function getAllSubagentSnapshots() {
  const out = [];
  for (const [convId, bucket] of bgSubagents.entries()) {
    if (bucket.agents.length) {
      out.push({ convId, agents: bucket.agents.map(summaryOut) });
    }
  }
  return out;
}

export function getSubagentsForConv(convId) {
  const bucket = bgSubagents.get(convId);
  return bucket ? bucket.agents.map(summaryOut) : [];
}

export function getSubagentDetail(convId, subagentId) {
  const bucket = bgSubagents.get(convId);
  const a = bucket?.agents.find((x) => x.id === subagentId);
  return a ? detailOut(a) : null;
}

export function stopSubagent(convId, subagentId) {
  const bucket = bgSubagents.get(convId);
  const a = bucket?.agents.find((x) => x.id === subagentId);
  if (!a) return false;
  if (a.status === 'running') {
    a.ac?.abort();
    a.status = 'aborted';
    a.detail = 'Stopped';
    a.finishedAt = Date.now();
    emitSubagents(convId, a);
  }
  return true;
}

export function clearSubagentsForConv(convId, { force = false } = {}) {
  const bucket = bgSubagents.get(convId);
  if (!bucket) return;
  if (force) {
    for (const a of bucket.agents) {
      if (a.status === 'running') a.ac?.abort();
    }
    bgSubagents.delete(convId);
  } else {
    bucket.agents = bucket.agents.filter((a) => a.status === 'running');
    if (!bucket.agents.length) bgSubagents.delete(convId);
  }
  emitSubagents(convId);
}

/**
 * Builds a concise status & newly-completed report block injected into the main agent's
 * subsequent turns so the main agent always knows what background sub-agents are doing or found.
 */
export function buildSubagentsContextBlock(convId) {
  const bucket = bgSubagents.get(convId);
  if (!bucket || !bucket.agents.length) return '';
  const lines = [];
  for (const a of bucket.agents) {
    if (a.status === 'running') {
      lines.push(`- [${a.name}] (id=${a.id}) STATUS: RUNNING (${a.toolCount} tool calls so far; current step: ${a.detail}). Task: ${a.task.slice(0, 200)}`);
    } else if (!a.reportedToMain) {
      a.reportedToMain = true;
      const body = (a.report || a.summary || a.detail || '(no output)').slice(0, 8000);
      lines.push(`- [${a.name}] (id=${a.id}) STATUS: ${a.status.toUpperCase()} (NEW RESULT — present/discuss this with the user as helpful):\n${body}`);
    } else {
      lines.push(`- [${a.name}] (id=${a.id}) STATUS: ${a.status.toUpperCase()} (already reported; call get_subagent_results if you need the full report again).`);
    }
  }
  return `<background_subagents>\n${lines.join('\n\n')}\n</background_subagents>`;
}

/**
 * Spawns a single independent background Claude Agent SDK query for a sub-agent.
 * Returns immediately with { ok: true, agent } or { ok: false, error } if plan quota is full.
 */
function launchBackgroundSubagent({
  convId,
  turnRunId,
  name,
  task,
  readOnly = true,
  workspace,
  model,
  cfg,
  planInfo,
  autoRun,
  requestApproval,
}) {
  const taskStr = String(task || '').trim();
  if (!taskStr) return { ok: false, error: 'Sub-agent task is required.' };
  const displayName = String(name || 'Sub-agent').trim().slice(0, 48) || 'Sub-agent';

  let bucket = bgSubagents.get(convId);
  if (!bucket) {
    bucket = { batchId: turnRunId, agents: [] };
    bgSubagents.set(convId, bucket);
  }
  // If no sub-agents are still running and a new turn starts a fresh batch, replace completed previous batch
  const anyRunning = bucket.agents.some((a) => a.status === 'running');
  if (!anyRunning && bucket.batchId !== turnRunId) {
    bucket.batchId = turnRunId;
    bucket.agents = [];
  }

  // Strictly enforce Free (2) / Paid (5) quota on active + current-batch sub-agents
  const activeCount = bucket.agents.filter((a) => a.status === 'running' || a.turnRunId === turnRunId).length;
  if (activeCount >= planInfo.maxSubagents) {
    const msg = planInfo.plan === 'free'
      ? `Sub-agent limit reached (${activeCount}/${planInfo.maxSubagents}). Standard users can have at most 2 sub-agents; cumulative recharge over ¥100 RMB (~$13.9) automatically unlocks Pro (up to 5 sub-agents).`
      : `Sub-agent limit reached (${activeCount}/${planInfo.maxSubagents}). Pro users can have at most 5 sub-agents.`;
    return { ok: false, error: msg };
  }

  const subAc = new AbortController();
  const agent = {
    id: 'sa_' + crypto.randomUUID().slice(0, 10),
    convId,
    turnRunId,
    name: displayName,
    task: taskStr.slice(0, 2000),
    readOnly: Boolean(readOnly),
    status: 'running',
    detail: 'Starting…',
    toolCount: 0,
    startedAt: Date.now(),
    finishedAt: null,
    liveText: '',
    report: '',
    summary: '',
    events: [{ type: 'status', ts: Date.now(), text: 'Sub-agent started' }],
    reportedToMain: false,
    ac: subAc,
  };
  bucket.agents.push(agent);
  emitSubagents(convId, agent);

  // Detached background execution!
  (async () => {
    let allowAllSub = Boolean(autoRun);
    let lastBroadcast = 0;
    const maybeBroadcastLive = (force = false) => {
      const now = Date.now();
      if (force || now - lastBroadcast > 280) {
        lastBroadcast = now;
        emitSubagents(convId, agent);
      }
    };

    try {
      const env = await buildSdkEnv(cfg);
      const disallowed = ['ScheduleWakeup', 'Agent', 'Task'];
      if (agent.readOnly) {
        disallowed.push('Write', 'Edit', 'MultiEdit', 'NotebookEdit');
      }

      const subPrompt =
        `You are "${displayName}", a background sub-agent working in: ${workspace}.\n` +
        `Mode: ${agent.readOnly ? 'read-only inspection & analysis (do NOT modify or delete user files)' : 'full workspace access'}.\n` +
        'Complete the task thoroughly using your tools, and end with a clear, structured Markdown report with concrete findings, paths, sizes/numbers, and actionable recommendations.\n\n' +
        `Task:\n${taskStr}`;

      const toolEventById = new Map();
      const rawJsonByIdx = new Map();
      const toolIdByIdx = new Map();
      let accumulatedText = '';
      let lastResultText = '';

      const q = query({
        prompt: subPrompt,
        options: {
          cwd: workspace,
          ...(getWindowsAdditionalDrives(workspace).length ? { additionalDirectories: getWindowsAdditionalDrives(workspace) } : {}),
          model,
          env,
          maxTurns: 12,
          abortController: subAc,
          includePartialMessages: true,
          disallowedTools: disallowed,
          permissionMode: 'default',
          ...(resolveUnpackedClaudeExecutable() ? { pathToClaudeCodeExecutable: resolveUnpackedClaudeExecutable() } : {}),
          canUseTool: async (toolName, input, { signal }) => {
            if (SAFE_READ_TOOLS.has(toolName) || allowAllSub) {
              return { behavior: 'allow', updatedInput: input };
            }
            agent.detail = `Waiting approval (${toolName})`;
            maybeBroadcastLive(true);
            const decision = await requestApproval({
              convId,
              name: uiToolName(toolName),
              input: normalizeApprovalInput(toolName, input),
              workspace: `${workspace} · Sub-agent: ${displayName}`,
              signal,
            });
            if (!decision?.allow) {
              return { behavior: 'deny', message: 'The user declined this action.' };
            }
            if (decision.allowAll) allowAllSub = true;
            return { behavior: 'allow', updatedInput: input };
          },
          stderr: (ch) => {
            const s = String(ch || '').trim();
            if (s && !s.includes('ExperimentalWarning')) console.error(`[subagent:${displayName}]`, s.slice(0, 220));
          },
        },
      });

      for await (const msg of q) {
        if (subAc.signal.aborted) break;

        if (msg.type === 'stream_event' && msg.parent_tool_use_id === null) {
          const ev = msg.event;
          if (!ev) continue;
          if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
            const tid = ev.content_block.id || ('t_' + crypto.randomUUID().slice(0, 8));
            const tname = ev.content_block.name || 'tool';
            toolIdByIdx.set(ev.index ?? 0, tid);
            rawJsonByIdx.set(ev.index ?? 0, '');
            const te = {
              type: 'tool',
              id: tid,
              ts: Date.now(),
              name: tname,
              input: '',
              output: '',
              status: 'running',
              isError: false,
            };
            toolEventById.set(tid, te);
            agent.events.push(te);
            if (agent.events.length > 80) agent.events = agent.events.slice(-80);
            agent.toolCount += 1;
            agent.detail = shortToolStep(tname, {});
            maybeBroadcastLive(true);
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta?.type === 'input_json_delta' && typeof ev.delta.partial_json === 'string') {
              const idx = ev.index ?? 0;
              rawJsonByIdx.set(idx, (rawJsonByIdx.get(idx) || '') + ev.delta.partial_json);
            } else if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
              accumulatedText += ev.delta.text;
              agent.liveText = accumulatedText.slice(-12000);
              agent.detail = 'Writing report…';
              maybeBroadcastLive(false);
            }
          } else if (ev.type === 'content_block_stop') {
            const idx = ev.index ?? 0;
            const tid = toolIdByIdx.get(idx);
            if (tid && toolEventById.has(tid)) {
              const raw = rawJsonByIdx.get(idx) || '';
              let parsed = {};
              try { parsed = JSON.parse(raw); } catch {}
              const te = toolEventById.get(tid);
              te.input = typeof parsed === 'object' ? JSON.stringify(parsed, null, 2).slice(0, 1200) : raw.slice(0, 1200);
              agent.detail = shortToolStep(te.name, parsed);
              maybeBroadcastLive(true);
            }
          }
        } else if (msg.type === 'user' && msg.parent_tool_use_id === null && Array.isArray(msg.message?.content)) {
          for (const blk of msg.message.content) {
            if (blk?.type !== 'tool_result') continue;
            const te = toolEventById.get(blk.tool_use_id);
            if (te) {
              te.status = blk.is_error ? 'error' : 'done';
              te.isError = Boolean(blk.is_error);
              te.output = formatToolResultText(blk.content).slice(0, 2500);
              maybeBroadcastLive(true);
            }
          }
        } else if (msg.type === 'result') {
          if (typeof msg.result === 'string' && msg.result.trim()) {
            lastResultText = msg.result.trim();
          }
          if (msg.is_error && !subAc.signal.aborted) {
            throw new Error(lastResultText || 'Sub-agent failed');
          }
        }
      }

      if (subAc.signal.aborted) {
        agent.status = 'aborted';
        agent.detail = 'Stopped';
      } else {
        const finalReport = (lastResultText || accumulatedText || 'Sub-agent completed.').trim();
        agent.status = 'done';
        agent.detail = 'Done';
        agent.report = finalReport.slice(0, 30000);
        agent.summary = finalReport.slice(0, 1200);
        agent.events.push({ type: 'status', ts: Date.now(), text: 'Completed' });
      }
      agent.finishedAt = Date.now();
      emitSubagents(convId, agent);
    } catch (e) {
      if (subAc.signal.aborted) {
        agent.status = 'aborted';
        agent.detail = 'Stopped';
      } else {
        const emsg = String(e?.message || e);
        agent.status = 'error';
        agent.detail = emsg.slice(0, 80);
        agent.summary = emsg.slice(0, 600);
        agent.report = `Error: ${emsg}`;
        agent.events.push({ type: 'status', ts: Date.now(), text: `Error: ${emsg.slice(0, 180)}` });
      }
      agent.finishedAt = Date.now();
      emitSubagents(convId, agent);
    }
  })();

  return { ok: true, agent: summaryOut(agent), slotIndex: bucket.agents.length, maxSlots: planInfo.maxSubagents };
}

/**
 * Runs a single Work Mode user turn using the official @anthropic-ai/claude-agent-sdk.
 * Main agent can spawn non-blocking background sub-agents and immediately discuss with the user.
 */
export async function runClaudeSdkTurn({
  convId,
  prompt,
  attachments = [],
  workspace,
  model,
  cfg,
  planInfo,
  autoRun,
  resumeSessionId,
  customAppend,
  maxTurns = 25,
  permissionMode = 'default',
  abortController,
  sse,
  res,
  requestApproval,
}) {
  const iso = () => new Date().toISOString();
  const allSavedBlocks = [];
  const turnUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let nextOutIndex = 0;
  let finalStop = 'end_turn';
  let capturedSessionId = resumeSessionId || null;
  let turnAutoApprove = Boolean(autoRun);
  const turnRunId = crypto.randomUUID();
  const toolNameByUseId = new Map();

  const env = await buildSdkEnv(cfg);

  // IMPORTANT: If the user invoked a native Claude Agent SDK slash command (`/goal`, `/compact`,
  // `/verify`, `/code-review`, `/simplify`, `/deep-research`, etc.), `prompt` MUST start with `/`
  // at index 0 so the SDK's native command parser & Stop-hook engine handle it directly!
  const isLeadingSlash = /^\s*\//.test(String(prompt || ''));
  const subCtx = buildSubagentsContextBlock(convId);
  const effectivePrompt = (!isLeadingSlash && subCtx) ? `${subCtx}\n\nUser message:\n${prompt}` : String(prompt || '').trimStart();

  const appendLines = [
    `Active workspace folder: ${workspace}.`,
    `Current user tier: ${planInfo.plan === 'paid' ? 'Pro (cumulative recharge > ¥100 RMB)' : 'Standard'}. Maximum sub-agents: ${planInfo.maxSubagents} (Standard: 2; Pro with > ¥100 RMB cumulative recharge: 5).`,
    'You have `spawn_subagent` and `get_subagent_results` tools (from MCP server `work_subagents`) for background sub-agents:',
    `- When the user asks to summon sub-agents or investigate tasks in parallel, call \`spawn_subagent\` (up to ${planInfo.maxSubagents} total). Each sub-agent launches IMMEDIATELY in the background and does NOT block you.`,
    '- IMPORTANT: After launching background sub-agents, DO NOT stall or wait for them — immediately reply to the user confirming what sub-agents are running and start discussing/clarifying with the user right away! When sub-agents finish, their reports are automatically delivered to you in <background_subagents> (or via `get_subagent_results`).',
    `- If the user asks for more than ${planInfo.maxSubagents} sub-agents, launch at most ${planInfo.maxSubagents} and briefly mention the ${planInfo.plan === 'paid' ? 'Pro (5)' : 'Standard (2; cumulative recharge > ¥100 RMB unlocks Pro with up to 5)'} limit.`,
  ];
  if (isLeadingSlash && subCtx) appendLines.push(subCtx);
  if (customAppend) appendLines.push(customAppend);

  // Create in-process SDK MCP server for non-blocking background sub-agents
  const subagentMcp = createSdkMcpServer({
    name: 'work_subagents',
    version: '1.0.0',
    tools: [
      tool(
        'spawn_subagent',
        `Launch an independent background sub-agent scoped to the current workspace. Returns IMMEDIATELY so you can keep discussing with the user while it runs. Quota: max ${planInfo.maxSubagents} sub-agents (${planInfo.plan === 'paid' ? 'Pro' : 'Standard — Pro unlocks 5 when cumulative recharge > ¥100 RMB'}).`,
        {
          name: z.string().describe('Short 2-6 word display name for this sub-agent (e.g. "盘点个人目录", "Code Auditor")'),
          task: z.string().describe('Clear, self-contained task description and what structured findings to report back.'),
          read_only: z.boolean().optional().describe('Default true (inspect/analyze without modifying files). Set false only if the sub-agent must edit files.'),
        },
        async (args) => {
          const launched = launchBackgroundSubagent({
            convId,
            turnRunId,
            name: args.name,
            task: args.task,
            readOnly: args.read_only !== false,
            workspace,
            model,
            cfg,
            planInfo,
            autoRun: turnAutoApprove,
            requestApproval,
          });
          if (!launched.ok) {
            return { isError: true, content: [{ type: 'text', text: launched.error }] };
          }
          return {
            content: [{
              type: 'text',
              text: `Launched background sub-agent "${launched.agent.name}" (id=${launched.agent.id}, slot ${launched.slotIndex}/${launched.maxSlots}). It is now running independently in the background. Reply to the user now so you can discuss while it works.`,
            }],
          };
        },
        { alwaysLoad: true }
      ),
      tool(
        'get_subagent_results',
        'Check the current live status and completed reports of background sub-agents in this conversation.',
        {
          id: z.string().optional().describe('Optional specific sub-agent id; omit to check all sub-agents in this conversation.'),
        },
        async (args) => {
          const bucket = bgSubagents.get(convId);
          const list = bucket?.agents || [];
          const filtered = args.id ? list.filter((a) => a.id === args.id) : list;
          if (!filtered.length) {
            return { content: [{ type: 'text', text: 'No background sub-agents in this conversation.' }] };
          }
          const text = filtered.map((a) => {
            if (a.status === 'running') {
              return `### ${a.name} (${a.id}) — RUNNING\nTools used: ${a.toolCount} · Current step: ${a.detail}\nTask: ${a.task}`;
            }
            a.reportedToMain = true;
            return `### ${a.name} (${a.id}) — ${a.status.toUpperCase()}\n${a.report || a.summary || a.detail}`;
          }).join('\n\n---\n\n');
          return { content: [{ type: 'text', text }] };
        },
        { alwaysLoad: true }
      ),
    ],
  });

  // Per-assistant-message block state (strictly sequential outIndex for claude.ai UI)
  let turnBlocks = new Map();
  let openEntry = null;

  const closeInUi = (entry) => {
    if (!entry || entry.closedInUi || !entry.openedInUi) return;
    entry.closedInUi = true;
    const ts = iso();
    entry.block.stop_timestamp = ts;
    if (entry.type === 'tool_use' && entry.rawJson) {
      try { entry.block.input = JSON.parse(entry.rawJson); } catch {}
    }
    sse(res, 'content_block_stop', { type: 'content_block_stop', index: entry.outIndex, stop_timestamp: ts });
    if (openEntry === entry) openEntry = null;
  };

  const ensureOpen = (entry) => {
    if (entry.openedInUi) return;
    if (openEntry && openEntry !== entry) closeInUi(openEntry);
    entry.outIndex = nextOutIndex++;
    entry.openedInUi = true;
    openEntry = entry;
    allSavedBlocks.push(entry.block);
    sse(res, 'content_block_start', { type: 'content_block_start', index: entry.outIndex, content_block: entry.block });
  };

  const startBlock = (idx, cb) => {
    if (turnBlocks.has(idx)) return turnBlocks.get(idx);
    const ts = iso();
    let block;
    if (cb.type === 'thinking') {
      block = { start_timestamp: ts, stop_timestamp: null, type: 'thinking', thinking: '', summaries: [], cut_off: false };
    } else if (cb.type === 'tool_use') {
      const id = cb.id || 'toolu_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
      const mapped = uiToolName(cb.name);
      toolNameByUseId.set(id, mapped);
      block = { start_timestamp: ts, stop_timestamp: null, type: 'tool_use', id, name: mapped, input: {}, message: '' };
    } else {
      block = { start_timestamp: ts, stop_timestamp: null, type: 'text', text: '', citations: [] };
    }
    const entry = { outIndex: -1, type: cb.type, block, rawJson: '', openedInUi: false, closedInUi: false };
    turnBlocks.set(idx, entry);
    if (cb.type === 'tool_use') ensureOpen(entry);
    return entry;
  };

  const flushOpenBlocks = () => {
    for (const entry of [...turnBlocks.values()].sort((a, b) => a.outIndex - b.outIndex)) {
      closeInUi(entry);
    }
    turnBlocks = new Map();
    openEntry = null;
  };

  const totalTurnBudget = Math.max(5, Math.min(200, Number(maxTurns) || 25));
  const effectivePermMode = permissionMode === 'plan' ? 'plan' : 'default';
  const disallowed = ['ScheduleWakeup', 'Agent', 'Task'];
  const allowedToolsList = [
    'mcp__work_subagents__spawn_subagent',
    'mcp__work_subagents__get_subagent_results',
  ];

  const emitInlineNote = (noteText) => {
    flushOpenBlocks();
    const ts = iso();
    const outIdx = nextOutIndex++;
    const block = { start_timestamp: ts, stop_timestamp: ts, type: 'text', text: noteText, citations: [] };
    allSavedBlocks.push(block);
    sse(res, 'content_block_start', { type: 'content_block_start', index: outIdx, content_block: { start_timestamp: ts, stop_timestamp: null, type: 'text', text: '', citations: [] } });
    sse(res, 'content_block_delta', { type: 'content_block_delta', index: outIdx, delta: { type: 'text_delta', text: noteText } });
    sse(res, 'content_block_stop', { type: 'content_block_stop', index: outIdx, stop_timestamp: ts });
    emittedAnyText = true;
  };

  let emittedAnyText = false;
  let lastResultError = '';
  let sawNativeGoal = false;
  let nativeGoalIterations = 0;

  const mediaBlocks = Array.isArray(attachments)
    ? attachments.filter((b) => b && (b.type === 'image' || b.type === 'document'))
    : [];
  const sdkInput = mediaBlocks.length
    ? (async function* () {
        yield {
          type: 'user',
          message: {
            role: 'user',
            content: [
              ...mediaBlocks,
              { type: 'text', text: effectivePrompt || 'Please inspect the attached image(s) / document(s).' },
            ],
          },
          parent_tool_use_id: null,
          ...(resumeSessionId ? { session_id: resumeSessionId } : {}),
        };
      })()
    : effectivePrompt;

  const winExtras = getWindowsAdditionalDrives(workspace);
  const options = {
    cwd: workspace,
    ...(winExtras.length ? { additionalDirectories: winExtras } : {}),
    model,
    env,
    maxTurns: totalTurnBudget,
    abortController,
    includePartialMessages: true,
    disallowedTools: disallowed,
    mcpServers: { work_subagents: subagentMcp },
    allowedTools: allowedToolsList,
    permissionMode: effectivePermMode,
    ...(resolveUnpackedClaudeExecutable() ? { pathToClaudeCodeExecutable: resolveUnpackedClaudeExecutable() } : {}),
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: appendLines.join('\n\n'),
    },
    ...(resumeSessionId ? { resume: resumeSessionId } : {}),
    canUseTool: async (toolName, input, { signal }) => {
      if (SAFE_READ_TOOLS.has(toolName) || turnAutoApprove) {
        return { behavior: 'allow', updatedInput: input };
      }
      const uiName = uiToolName(toolName);
      const decision = await requestApproval({
        convId,
        name: uiName,
        input: normalizeApprovalInput(toolName, input),
        workspace,
        signal,
      });
      if (!decision?.allow) {
        return { behavior: 'deny', message: 'The user declined this action.' };
      }
      if (decision.allowAll) turnAutoApprove = true;
      return { behavior: 'allow', updatedInput: input };
    },
    stderr: (chunk) => {
      const s = String(chunk || '').trim();
      if (s && !s.includes('ExperimentalWarning')) console.error('[claude-sdk]', s.slice(0, 300));
    },
  };

  const q = query({ prompt: sdkInput, options });
  try {
    for await (const msg of q) {
      if (abortController.signal.aborted) break;
      if (msg.session_id) capturedSessionId = msg.session_id;

      // Native Claude Agent SDK /goal Stop-hook progress updates (`active_goal` event)
      if (msg.type === 'active_goal') {
        sawNativeGoal = true;
        if (msg.value && typeof msg.value === 'object') {
          const iters = Number(msg.value.iterations || 0);
          if (iters > nativeGoalIterations) {
            nativeGoalIterations = iters;
            const reason = msg.value.last_reason ? `：${String(msg.value.last_reason).slice(0, 180)}` : '';
            emitInlineNote(`\n\n> 🎯 **Goal 持续推进中（第 ${iters} 次检查未满足）**${reason}\n\n`);
          }
        } else if (msg.value === null && sawNativeGoal) {
          emitInlineNote('\n\n> ✅ **Goal 条件已达成**\n\n');
        }
        continue;
      }

      // Synthetic / command informational responses emitted directly by native SDK slash commands (e.g. /goal, /compact, /context)
      if (msg.type === 'assistant' && msg.parent_tool_use_id === null && msg.message?.model === '<synthetic>') {
        const synTxt = (msg.message?.content || [])
          .filter((b) => b?.type === 'text' && b.text)
          .map((b) => b.text)
          .join('\n')
          .trim();
        if (synTxt) emitInlineNote(synTxt + '\n\n');
        continue;
      }
      if (msg.type === 'system' && msg.subtype === 'informational' && typeof msg.content === 'string' && msg.content.trim()) {
        emitInlineNote(`\n\n> ℹ️ ${msg.content.trim()}\n\n`);
        continue;
      }

      // Main-thread raw Anthropic streaming events
      if (msg.type === 'stream_event' && msg.parent_tool_use_id === null) {
        const ev = msg.event;
        if (!ev) continue;
        if (ev.type === 'message_start') {
          flushOpenBlocks();
          const u = ev.message?.usage;
          if (u && typeof u === 'object') {
            if (Number.isFinite(u.input_tokens)) turnUsage.input_tokens += u.input_tokens;
            if (Number.isFinite(u.cache_read_input_tokens)) turnUsage.cache_read_input_tokens += u.cache_read_input_tokens;
            if (Number.isFinite(u.cache_creation_input_tokens)) turnUsage.cache_creation_input_tokens += u.cache_creation_input_tokens;
            if (Number.isFinite(u.output_tokens)) turnUsage.output_tokens += u.output_tokens;
          }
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
            emittedAnyText = true;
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
          if (entry) closeInUi(entry);
        } else if (ev.type === 'message_delta') {
          if (ev.delta?.stop_reason) finalStop = ev.delta.stop_reason;
          const u = ev.usage;
          if (u && typeof u === 'object') {
            if (Number.isFinite(u.output_tokens)) turnUsage.output_tokens += u.output_tokens;
            if (Number.isFinite(u.input_tokens) && u.input_tokens > 0 && turnUsage.input_tokens === 0) turnUsage.input_tokens += u.input_tokens;
          }
        } else if (ev.type === 'message_stop') {
          flushOpenBlocks();
        }
        continue;
      }

      // Tool results returned to main thread
      if (msg.type === 'user' && msg.parent_tool_use_id === null && Array.isArray(msg.message?.content)) {
        flushOpenBlocks();
        for (const blk of msg.message.content) {
          if (blk?.type !== 'tool_result') continue;
          const ts = iso();
          const outIdx = nextOutIndex++;
          const text = formatToolResultText(blk.content).slice(0, 20000);
          const resultBlock = {
            start_timestamp: ts,
            stop_timestamp: ts,
            type: 'tool_result',
            tool_use_id: blk.tool_use_id,
            name: toolNameByUseId.get(blk.tool_use_id) || 'tool',
            content: [{ type: 'text', text: text || 'OK' }],
            is_error: Boolean(blk.is_error),
          };
          allSavedBlocks.push(resultBlock);
          sse(res, 'content_block_start', { type: 'content_block_start', index: outIdx, content_block: resultBlock });
          sse(res, 'content_block_stop', { type: 'content_block_stop', index: outIdx, stop_timestamp: ts });
        }
        continue;
      }

      if (msg.type === 'result') {
        flushOpenBlocks();
        const ru = msg.usage;
        if (ru && typeof ru === 'object') {
          if (Number.isFinite(ru.input_tokens)) turnUsage.input_tokens = Math.max(turnUsage.input_tokens, ru.input_tokens);
          if (Number.isFinite(ru.output_tokens)) turnUsage.output_tokens = Math.max(turnUsage.output_tokens, ru.output_tokens);
          if (Number.isFinite(ru.cache_read_input_tokens)) turnUsage.cache_read_input_tokens = Math.max(turnUsage.cache_read_input_tokens, ru.cache_read_input_tokens);
          if (Number.isFinite(ru.cache_creation_input_tokens)) turnUsage.cache_creation_input_tokens = Math.max(turnUsage.cache_creation_input_tokens, ru.cache_creation_input_tokens);
        }
        if (msg.is_error) {
          lastResultError = String(msg.result || (Array.isArray(msg.errors) ? msg.errors.join('; ') : '') || 'Agent SDK error');
        } else if (!emittedAnyText && typeof msg.result === 'string' && msg.result.trim()) {
          emitInlineNote(msg.result);
        }
      }
    }
  } catch (e) {
    flushOpenBlocks();
    if (!abortController.signal.aborted) {
      const errMsg = lastResultError || String(e?.message || e);
      throw new Error(errMsg);
    }
  }

  flushOpenBlocks();
  if (lastResultError && !emittedAnyText) {
    throw new Error(lastResultError);
  }
  return { allSavedBlocks, finalStop, sessionId: capturedSessionId, sawNativeGoal, nativeGoalIterations, usage: turnUsage };
}
