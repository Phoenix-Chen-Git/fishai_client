import { spawn } from 'node:child_process';
import { lookup } from 'node:dns';
import { lstat, mkdir, open, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, parentPort, workerData } from 'node:worker_threads';

const string = { type: 'string' };
const number = { type: 'number' };
const boolean = { type: 'boolean' };
const file_path = { ...string, description: 'Path inside the workspace (relative or absolute).' };
function tool(name, description, properties, ...required) {
  return { name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } };
}

export const tools = [
  tool('Read', 'Read numbered lines (offset starts at 1, default limit 2000), or inspect a PNG, JPEG, GIF or WebP visually. Request independent files together.',
    { file_path, offset: number, limit: number }, 'file_path'),
  tool('Write', 'Create or overwrite a UTF-8 workspace file.', { file_path, content: string }, 'file_path', 'content'),
  tool('Edit', 'Replace an exact, unique string in a workspace file. Use replace_all only to change every occurrence.',
    { file_path, old_string: string, new_string: string, replace_all: boolean }, 'file_path', 'old_string', 'new_string'),
  tool('Bash', 'Run a shell command from the workspace. Optional timeout in milliseconds.',
    { command: string, timeout: number }, 'command'),
  tool('Glob', 'Find files under a workspace directory by glob, e.g. **/*.mjs.',
    { pattern: string, path: string }, 'pattern'),
  tool('Grep', 'Search workspace file contents with a regular expression. Default output lists files.',
    { pattern: string, path: string, glob: string, output_mode: { enum: ['content', 'files_with_matches', 'count'], type: 'string' }, head_limit: number }, 'pattern'),
  tool('WebSearch', 'Search the public web for relevant sources.', { query: string }, 'query'),
  tool('WebFetch', 'Read a public HTTP(S) page as untrusted text.', { url: string, prompt: string }, 'url'),
  tool('spawn_subagent', 'Start a Fish School worker immediately. Give a self-contained assignment. Read-only by default.',
    { name: string, task: string, read_only: boolean }, 'name', 'task'),
  tool('get_subagent_results', 'Get live status or completed reports in this conversation.', { id: string }),
  tool('TodoWrite', 'Replace the progress list for the current turn.', {
    todos: { type: 'array', items: { type: 'object', properties: { content: string, status: string }, required: ['content', 'status'] } },
  }, 'todos'),
];

const uiNames = new Map(Object.entries({
  Read: 'read', Write: 'create_file', Edit: 'str_replace', Bash: 'bash', Glob: 'glob', Grep: 'grep',
  TodoWrite: 'todo_write', WebSearch: 'web_search', WebFetch: 'web_fetch',
  spawn_subagent: 'subagent', get_subagent_results: 'subagent',
}));
export const uiToolName = name => uiNames.get(name) || String(name).toLowerCase();
export const mutatingTools = new Set(['Write', 'Edit', 'Bash']);
export const isReadOnly = ctx => ctx.readOnly || ctx.permissionMode === 'plan';

export function supportsVisionModel(model) {
  return !/^(deepseek-(chat|reasoner|r1|v3)|o1-mini|o3-mini|text-embedding|whisper|tts)/i.test(String(model || '').trim());
}

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
export function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(PNG)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'image/gif';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function inside(root, target) {
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('Path is outside the workspace');
  }
  return target;
}

// Check the nearest existing ancestor too, including when creating nested directories.
// A dangling symlink must fail closed instead of being treated as a missing file.
async function workspacePath(ctx, name, create = false) {
  const target = inside(ctx.workspace, path.resolve(ctx.workspace, name));
  const root = await realpath(ctx.workspace);
  let current = target;
  for (;;) {
    try {
      await lstat(current);
      break;
    } catch (error) {
      if (!create || error.code !== 'ENOENT' || current === ctx.workspace) throw error;
      current = path.dirname(current);
    }
  }
  inside(root, await realpath(current));
  return target;
}

const limitNumber = (n, fallback, max) => Math.max(1, Math.min(max, Math.floor(n || fallback)));
const MAX_OUTPUT = 30000;
const MAX_RAW = 15 * 1024 * 1024;
const MAX_BASE64 = 20 * 1024 * 1024;
const sizeError = 'Image size exceeds the 15 MB raw / 20 MB base64 limit. Resize the image and try again.';

// Bound the line buffer even when a file contains a single enormous minified line.
async function* lines(handle, signal, maxLength) {
  let line = '';
  let truncated = false;
  const stream = handle.createReadStream({ start: 0, autoClose: false, encoding: 'utf8', signal });
  for await (const chunk of stream) {
    const segments = chunk.split('\n');
    for (let i = 0; i < segments.length; i++) {
      if (i) {
        yield line.replace(/\r$/, '') + (truncated ? '… [line truncated]' : '');
        line = '';
        truncated = false;
      }
      if (line.length + segments[i].length > maxLength) truncated = true;
      line += segments[i].slice(0, maxLength - line.length);
    }
  }
  if (line || truncated) yield line + (truncated ? '… [line truncated]' : '');
}

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROTECTED_CREDENTIAL_PATHS = [
  path.resolve(process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(APP_ROOT, 'data'), 'local-settings.json'),
  path.resolve(APP_ROOT, '.env'),
];

async function isProtectedCredentialPath(target) {
  const resolved = path.resolve(target);
  const realTarget = await realpath(resolved).catch(() => resolved);
  for (const p of PROTECTED_CREDENTIAL_PATHS) {
    if (resolved === p || realTarget === p) return true;
    const realP = await realpath(p).catch(() => p);
    if (realTarget === realP) return true;
  }
  return false;
}

async function read(input, ctx) {
  const { file_path: file, offset, limit } = input;
  const target = await workspacePath(ctx, file);
  if (await isProtectedCredentialPath(target)) {
    throw new Error('Reading Fish AI credential storage is not permitted');
  }
  // Avoid blocking on open() for a named pipe.
  if (!(await stat(target)).isFile()) throw new Error('Read expects a regular file');
  ctx.signal?.throwIfAborted();
  const handle = await open(target, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Read expects a regular file');
    const head = Buffer.alloc(512);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const header = head.subarray(0, bytesRead);
    const mime = imageMime(header);
    if (mime || /\.(?:png|jpe?g|webp|gif)$/i.test(file)) {
      if (info.size > MAX_RAW) throw new Error(sizeError);
      if (!supportsVisionModel(ctx.model)) throw new Error(`Model "${ctx.model}" does not support visual input. Choose a vision-capable model.`);
      if (!mime) throw new Error('Invalid image header. Expected PNG, JPEG, WebP or GIF.');
      const bytes = await handle.readFile({ signal: ctx.signal });
      if (bytes.length > MAX_RAW || 4 * Math.ceil(bytes.length / 3) > MAX_BASE64) throw new Error(sizeError);
      return [
        { type: 'image', source: { type: 'base64', media_type: mime, data: bytes.toString('base64') } },
        { type: 'text', text: `${file} (${mime}, ${bytes.length} bytes)` },
      ];
    }
    if (header.includes(0)) throw new Error('Unsupported binary file');
    const start = limitNumber(offset, 1, Number.MAX_SAFE_INTEGER);
    const end = start + limitNumber(limit, 2000, 10000);
    let n = 0;
    let out = '';
    for await (const line of lines(handle, ctx.signal, 4000)) {
      if (++n < start) continue;
      out += `${String(n).padStart(6)}\t${line}\n`;
      if (n + 1 >= end) break;
      if (out.length >= 200000) return out + `[Output truncated. Continue at line ${n + 1}.]`;
    }
    return out || '(No lines in this range)';
  } finally {
    await handle.close();
  }
}

async function changeFile(name, input, ctx) {
  const file = await workspacePath(ctx, input.file_path, name === 'Write');
  let text = input.content;
  if (name === 'Edit') {
    const source = await readFile(file, { encoding: 'utf8', signal: ctx.signal });
    const old = input.old_string;
    const index = source.indexOf(old);
    if (!old || index === -1) throw new Error('old_string must match existing text exactly');
    if (!input.replace_all && source.indexOf(old, index + 1) !== -1) throw new Error('Multiple matches. Provide more context or set replace_all.');
    text = source.split(old).join(input.new_string);
  } else {
    ctx.signal?.throwIfAborted();
    await mkdir(path.dirname(file), { recursive: true });
  }
  await writeFile(file, text, { signal: ctx.signal });
  return `${name === 'Write' ? 'Wrote' : 'Edited'} ${input.file_path} (${Buffer.byteLength(text)} bytes)`;
}

const windows = process.platform === 'win32';

// Shell descendants can outlive their immediate parent and hold stdout open.
function runProcess(executable, args, { workspace, signal }, timeout, lineLimit = Infinity) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: workspace, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let lineCount = 0;
    let timedOut = false;
    let truncated = false;
    function stop() {
      if (!child.pid) return;
      if (windows) {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => child.kill());
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
    signal?.addEventListener('abort', stop, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    };
    child.once('error', error => { cleanup(); reject(error); });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        if (truncated) return;
        if (lineLimit !== Infinity) {
          const parts = chunk.split('\n');
          if (lineCount + parts.length - 1 >= lineLimit) {
            chunk = parts.slice(0, lineLimit - lineCount).join('\n');
            stop();
            truncated = true;
          }
          lineCount += parts.length - 1;
        }
        output += chunk;
        if (output.length > MAX_OUTPUT) {
          const suffix = '\n[Output truncated]';
          output = output.slice(0, MAX_OUTPUT - suffix.length) + suffix;
          truncated = true;
          if (lineLimit !== Infinity) stop();
        }
      });
    }
    child.once('close', code => {
      cleanup();
      if (signal?.aborted) return reject(signal.reason);
      if (timedOut) return reject(new Error(`Timed out after ${timeout} ms\n${output}`.slice(0, MAX_OUTPUT)));
      resolve({ output, code: truncated && lineLimit !== Infinity ? 0 : code });
    });
  });
}

async function bash(input, ctx) {
  const shell = windows ? (process.env.ComSpec || 'cmd.exe') : '/bin/bash';
  const args = windows ? ['/d', '/s', '/c', input.command] : ['-c', input.command];
  const { code, output } = await runProcess(shell, args, ctx, limitNumber(input.timeout, 120000, 600000));
  if (code !== 0) throw new Error(`Exit code ${code}\n${output}`.slice(0, MAX_OUTPUT));
  return output || 'Exit code 0';
}

const excluded = new Set(['node_modules', '.git']);
async function* files(root, signal) {
  signal?.throwIfAborted();
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    signal?.throwIfAborted();
    if (entry.isSymbolicLink() || excluded.has(entry.name)) continue;
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) yield* files(file, signal);
    else if (entry.isFile()) yield file;
  }
}

async function searchRoot(input, ctx) {
  const root = await workspacePath(ctx, input.path || '.');
  if (path.relative(ctx.workspace, root).split(path.sep).some(p => excluded.has(p))) {
    throw new Error('Search excludes .git and node_modules');
  }
  return root;
}

async function glob(input, ctx) {
  const root = await searchRoot(input, ctx);
  const matches = [];
  for await (const file of files(root, ctx.signal)) {
    if (await isProtectedCredentialPath(file)) continue;
    if (path.matchesGlob(path.relative(root, file), input.pattern.replace(/^\.\//, ''))) {
      matches.push(path.relative(ctx.workspace, file));
      if (matches.length >= 1000) break;
    }
  }
  return matches.sort().join('\n') || 'No matching files.';
}

async function grepFallback(root, input, ctx, mode, limit) {
  const pattern = new RegExp(input.pattern);
  const single = (await stat(root)).isFile();
  const results = [];
  for await (const file of single ? [root] : files(root, ctx.signal)) {
    if (await isProtectedCredentialPath(file)) continue;
    const rel = path.relative(ctx.workspace, file);
    if (input.glob && !path.matchesGlob(input.glob.includes('/') ? path.relative(root, file) : path.basename(file), input.glob)) continue;
    const handle = await open(file, 'r');
    try {
      let count = 0;
      let n = 0;
      for await (const line of lines(handle, ctx.signal, 64000)) {
        n++;
        if (line.includes('\0')) break;
        if (!pattern.test(line)) continue;
        count++;
        if (mode === 'files_with_matches') { results.push(rel); break; }
        if (mode === 'content') results.push(`${rel}:${n}:${line.slice(0, 4000)}`);
        if (results.length >= limit) break;
      }
      if (count && mode === 'count') results.push(`${rel}:${count}`);
    } finally {
      await handle.close();
    }
    if (results.length >= limit) break;
  }
  return results.join('\n').slice(0, MAX_OUTPUT) || 'No matches.';
}

// Isolate JS regex matching so a pathological pattern cannot freeze the UI or
// prevent cancellation on machines without ripgrep.
if (parentPort && workerData?.kind === 'fish-work-grep') {
  const { root, input, workspace, mode, limit } = workerData;
  parentPort.postMessage(await grepFallback(root, input, { workspace }, mode, limit));
}

async function searchInWorker(root, input, { workspace, signal }, mode, limit) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(30000);
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: 'fish-work-grep', root, input, workspace, mode, limit }, execArgv: [],
  });
  try {
    const result = new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('Search ended without a result')));
    });
    return await withAbort(result, signal ? AbortSignal.any([signal, timeout]) : timeout);
  } finally {
    await worker.terminate();
  }
}

async function grep(input, ctx) {
  const root = await searchRoot(input, ctx);
  if (await isProtectedCredentialPath(root)) return 'No matches.';
  const mode = input.output_mode || 'files_with_matches';
  const limit = limitNumber(input.head_limit, 100, 1000);
  const args = ['--no-config', '--color=never', '--hidden', '--no-ignore', '--with-filename'];
  args.push(mode === 'count' ? '--count' : mode === 'content' ? '--line-number' : '--files-with-matches');
  if (input.glob) args.push('-g', input.glob);
  const wsReal = await realpath(ctx.workspace).catch(() => path.resolve(ctx.workspace));
  for (const p of PROTECTED_CREDENTIAL_PATHS) {
    const realP = await realpath(p).catch(() => p);
    for (const candidate of new Set([p, realP])) {
      const rel = path.relative(wsReal, candidate);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        args.push('-g', '!' + rel.split(path.sep).join('/'));
      }
    }
  }
  args.push('-g', '!.git', '-g', '!node_modules', '--', input.pattern, path.relative(ctx.workspace, root) || '.');
  try {
    const { code, output } = await runProcess('rg', args, ctx, 30000, limit);
    if (code === 1) return 'No matches.';
    if (code !== 0) throw new Error(output || 'Search failed');
    return output.trimEnd() || 'No matches.';
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return searchInWorker(root, input, ctx, mode, limit);
  }
}

// Validate the actual connection address on every hop, including IPv4-mapped IPv6.
const privateIPs = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 3], ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) privateIPs.addSubnet(address, bits, isIP(address) === 6 ? 'ipv6' : 'ipv4');

const blockedAddress = ip => privateIPs.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
function publicURL(raw) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      /(^|\.)(localhost|internal|local)$/i.test(host) || (isIP(host) && blockedAddress(host))) {
    throw new Error('Only public HTTP(S) URLs are allowed');
  }
  return url;
}

async function download(raw, signal, redirects = 4) {
  const url = publicURL(raw);
  const client = url.protocol === 'https:' ? https : http;
  const res = await new Promise((resolve, reject) => {
    client.get(url, {
      signal, agent: false, autoSelectFamily: false,
      headers: { 'user-agent': 'FishAI-Client/0.6.0', accept: 'text/html,text/plain,application/json' },
      lookup(host, options, callback) {
        lookup(host, { ...options, all: false }, (error, address, family) => {
          if (error) return callback(error);
          if (blockedAddress(address)) return callback(new Error('Blocked private network address'));
          callback(null, address, family);
        });
      },
    }, resolve).on('error', reject);
  });
  if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects) {
    res.destroy();
    return download(new URL(res.headers.location, url), signal, redirects - 1);
  }
  if (res.statusCode !== 200) {
    res.destroy();
    throw new Error(`HTTP ${res.statusCode}`);
  }
  let text = '';
  res.setEncoding('utf8');
  for await (const fragment of res) {
    text += fragment;
    if (text.length >= 500000) break;
  }
  return text;
}

function plainText(html) {
  return html.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim().slice(0, 20000);
}

async function web(name, input, ctx) {
  const timeout = AbortSignal.timeout(15000);
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
  let result;
  if (name === 'WebFetch') {
    publicURL(input.url);
    result = ctx.runWebFetch ? await withAbort(ctx.runWebFetch(input.url, signal, input.prompt), signal)
      : plainText(await download(input.url, signal));
  } else if (ctx.runWebSearch) {
    result = await withAbort(ctx.runWebSearch(input.query, signal), signal);
  } else {
    const html = await download('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(input.query), signal);
    result = [];
    for (const [, href, title] of html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const url = new URL(href.replaceAll('&amp;', '&'), 'https://duckduckgo.com');
      result.push({ title: plainText(title), url: url.searchParams.get('uddg') || url.href });
      if (result.length === 8) break;
    }
  }
  if (result?.error) throw new Error(result.error);
  if (!result || (Array.isArray(result) && !result.length)) return 'No results.';
  return (typeof result === 'string' ? result : JSON.stringify(result)).slice(0, MAX_OUTPUT);
}

export function withAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

const approvalQueues = new Map();
async function approve(name, args, ctx) {
  if (isReadOnly(ctx)) throw new Error(`${name} is blocked in read-only or plan mode.`);
  if (ctx.autoApprove) return;
  if (!ctx.requestApproval) throw new Error(`${name} requires user approval.`);
  const input = name === 'Bash' ? { command: args.command, description: args.description || '' }
    : name === 'Write' ? { path: args.file_path, content: args.content }
    : { path: args.file_path, old_str: args.old_string, new_str: args.new_string, replace_all: Boolean(args.replace_all) };
  // The main turn and background workers share a single approval surface.
  const previous = approvalQueues.get(ctx.convId) || Promise.resolve();
  const pending = previous.then(async () => {
    ctx.signal?.throwIfAborted();
    ctx.onWaiting?.(name);
    const decision = await withAbort(ctx.requestApproval({
      convId: ctx.convId, name: uiToolName(name), input,
      workspace: ctx.approvalWorkspace || ctx.workspace, signal: ctx.signal,
    }), ctx.signal);
    if (!decision?.allow) throw new Error('The user declined this action.');
    if (decision.allowAll) ctx.autoApprove = true;
  });
  const tail = pending.catch(() => {});
  approvalQueues.set(ctx.convId, tail);
  tail.then(() => {
    if (approvalQueues.get(ctx.convId) === tail) approvalQueues.delete(ctx.convId);
  });
  await withAbort(pending, ctx.signal);
}

function validate(name, input) {
  const schema = tools.find(tool => tool.name === name)?.input_schema;
  if (!schema) throw new Error(`Unknown tool: ${name}`);
  for (const [key, rule] of Object.entries(schema.properties)) {
    const value = input[key];
    if (value === undefined && !schema.required.includes(key)) continue;
    if ((rule.type === 'array' ? !Array.isArray(value) : typeof value !== rule.type) ||
        (rule.enum && !rule.enum.includes(value)) || (rule.type === 'number' && !Number.isFinite(value))) {
      throw new Error(`Invalid or missing ${key} for ${name}`);
    }
  }
}

async function dispatch(name, input, ctx) {
  validate(name, input);
  if (mutatingTools.has(name)) {
    await approve(name, input, ctx);
    ctx.signal?.throwIfAborted();
    return name === 'Bash' ? bash(input, ctx) : changeFile(name, input, ctx);
  }
  switch (name) {
    case 'Read': return read(input, ctx);
    case 'Glob': return glob(input, ctx);
    case 'Grep': return grep(input, ctx);
    case 'WebSearch':
    case 'WebFetch': return web(name, input, ctx);
    case 'TodoWrite':
      if (!input.todos.every(t => typeof t?.content === 'string' && typeof t.status === 'string')) throw new Error('Invalid todo');
      ctx.todos = input.todos;
      return JSON.stringify(ctx.todos);
    case 'spawn_subagent':
      if (ctx.spawnSubagent) return ctx.spawnSubagent({ ...input, read_only: isReadOnly(ctx) || input.read_only !== false });
      break;
    case 'get_subagent_results':
      if (ctx.getSubagentResults) return ctx.getSubagentResults(input.id);
      break;
  }
  throw new Error(`${name} is unavailable in this turn`);
}

export async function executeTool(name, input, ctx) {
  ctx.signal?.throwIfAborted();
  try {
    const content = await dispatch(name, input, ctx);
    ctx.signal?.throwIfAborted();
    return { content, is_error: false };
  } catch (error) {
    ctx.signal?.throwIfAborted();
    return { content: String(error?.message || error).slice(0, MAX_OUTPUT), is_error: true };
  }
}
