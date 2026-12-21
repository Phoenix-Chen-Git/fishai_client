import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readBody, upstreamStream } from '../backend.mjs';
import { DEFAULT_CANVAS_MODEL, buildVisualCanvasSystemPrompt, injectCanvasBridge } from './prompts.mjs';
import { VISUAL_CANVAS_TOOLS, normalizeSceneMap, resolveAnnotationActions } from './tools.mjs';
import {
  createSession, deleteSession, getSession, listSessions, normalizeInteraction, resetSession,
  saveVersion, setLastInteraction, setSceneMap, setSessionMode, switchVersion, updateSession,
} from './store.mjs';

const validMode = (mode) => mode === '2d' || mode === '3d';
const short = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const isArtifact = (name) => name === 'render_artifact' || name === 'update_artifact';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

function caption(value) {
  const first = short(value, 120).split(/[\r\n]/, 1)[0];
  if (/<[!a-z]|^(?:```|\{|\[)/i.test(first)) return '';
  const line = first.replace(/^[#>*\s-]+|[*_`]/g, '').trim();
  let count = 0;
  for (const part of words.segment(line)) {
    if (part.isWordLike && ++count > 14) return line.slice(0, part.index).trimEnd();
  }
  return line;
}

function inlineHtml(text) {
  return text.match(/(?:<!doctype\s+html\b|<html\b)[\s\S]*?<\/html\s*>/i)?.[0] || '';
}

class ToolError extends Error {}

function cleanHtml(value) {
  if (typeof value !== 'string' || !value.trim()) throw new ToolError('Supply a complete HTML5 document.');
  const html = value.trim().replace(/^```(?:html5?)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!html.startsWith('<')) {
    const embedded = inlineHtml(html);
    if (!embedded) throw new ToolError('Expected HTML markup. Retry with a complete document.');
    return embedded;
  }
  return html;
}

function applyPatches(html, patches) {
  // Only commit after every replacement succeeds. Replacement code may contain literal $& or $1.
  for (const [index, patch] of patches.entries()) {
    const { find, replace } = patch || {};
    const prefix = `Patch ${index + 1} failed. `;
    if (typeof find !== 'string' || !find || typeof replace !== 'string') {
      throw new ToolError(prefix + 'Provide a nonempty find string and a replacement string.');
    }
    const start = html.indexOf(find);
    if (start < 0 || html.indexOf(find, start + 1) !== -1) {
      const reason = start < 0 ? 'No match' : 'Multiple matches';
      throw new ToolError(prefix + `${reason} for ${JSON.stringify(find.slice(0, 100))}. No patches applied. Retry with unique exact HTML or call render_artifact.`);
    }
    html = html.slice(0, start) + replace + html.slice(start + find.length);
  }
  if (!html.trim()) throw new ToolError('Patches would empty the artifact. Supply a complete replacement instead.');
  return html;
}

// Anthropic SSE can split a UTF-8 character, a CRLF or a JSON fragment across network reads.
async function readRound(response, signal, progress) {
  if (!response.ok) {
    let message = (await response.text()).slice(0, 400);
    try { message = JSON.parse(message).error?.message || message; } catch {}
    throw new Error(`Upstream ${response.status}: ${message}`);
  }
  const blocks = new Map();
  const fragments = new Map();
  const invalid = new Set();
  const decoder = new TextDecoder();
  let buffer = '';
  let stopReason = '';
  let received = false;

  function consume(frame) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart()).join('\n').trim();
    if (!data || data === '[DONE]') return;
    const event = JSON.parse(data);
    const { index = 0, delta, content_block: block } = event;
    if (event.type === 'error') throw new Error(event.error?.message || 'Upstream stream error');
    if (event.type === 'message_delta') stopReason = delta?.stop_reason || stopReason;
    if (event.type === 'message_stop' || event.type === 'message_delta') received = true;
    if (event.type === 'content_block_start') {
      if (block?.type === 'text') blocks.set(index, { type: 'text', text: block.text || '' });
      if (block?.type === 'tool_use') {
        blocks.set(index, { type: 'tool_use', id: block.id || 'toolu_' + randomUUID(), name: block.name, input: block.input || {} });
      }
    } else if (event.type === 'content_block_delta') {
      const current = blocks.get(index);
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
        if (!current) blocks.set(index, { type: 'text', text: delta.text });
        else if (current.type === 'text') current.text += delta.text;
      } else if (current?.type === 'tool_use' && delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const raw = (fragments.get(index) || '') + delta.partial_json;
        fragments.set(index, raw);
        if (isArtifact(current.name)) progress(current, raw.length);
      }
    }
  }

  for await (const chunk of response.body) {
    signal.throwIfAborted();
    buffer += decoder.decode(chunk, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop();
    for (const frame of frames) consume(frame);
  }
  signal.throwIfAborted();
  consume(buffer + decoder.decode());
  if (!received && !blocks.size) throw new Error('Upstream returned no canvas response.');
  const content = [];
  for (const [index, block] of [...blocks].sort(([a], [b]) => a - b)) {
    if (block.type === 'text' && !block.text) continue;
    const raw = fragments.get(index);
    if (raw) {
      try { block.input = JSON.parse(raw); } catch { invalid.add(block.id); }
    }
    if (block.type === 'tool_use' && (!isObject(block.input) || invalid.has(block.id))) {
      invalid.add(block.id);
      block.input = {};
    }
    content.push(block);
  }
  return { content, invalid, stopReason };
}

function writeEvent(res, payload) {
  if (res.destroyed || res.writableEnded) return;
  try { res.write(payload); } catch { res.destroy(); }
}

export class VisualCanvasAgent {
  // EventSource connections span any number of turns, including interruptions.
  jobs = new Map();
  subscribers = new Map();

  status(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const { startedAt, model, chars, tool } = job;
    return { status: 'running', startedAt, model, chars, tool, elapsedMs: Date.now() - startedAt };
  }

  emit(id, event) {
    const clients = this.subscribers.get(id);
    if (!clients?.size) return;
    const payload = 'data: ' + JSON.stringify(event) + '\n\n';
    for (const res of clients) writeEvent(res, payload);
  }

  subscribe(id, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive', 'x-accel-buffering': 'no',
    });
    const clients = this.subscribers.get(id) || new Set();
    this.subscribers.set(id, clients);
    clients.add(res);
    const heartbeat = setInterval(() => writeEvent(res, ': keep-alive\n\n'), 15_000);
    heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      clients.delete(res);
      if (!clients.size && this.subscribers.get(id) === clients) this.subscribers.delete(id);
    };
    res.once('close', cleanup);
    res.once('error', cleanup);
    const status = this.status(id) || { status: 'idle' };
    writeEvent(res, 'data: ' + JSON.stringify({ type: 'status', ...status }) + '\n\n');
  }

  disconnect(id) {
    this.stop(id);
    for (const res of this.subscribers.get(id) || []) res.end();
    this.subscribers.delete(id);
  }

  stop(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    this.jobs.delete(id);
    job.controller.abort();
    this.emit(id, { type: 'stopped' });
    return true;
  }

  start(session, turn) {
    const { id } = session;
    this.stop(id);
    const changes = {};
    if (turn.mode) changes.mode = turn.mode;
    if (turn.sceneMap) changes.sceneMap = normalizeSceneMap(turn.sceneMap);
    if (turn.lastInteraction !== undefined) changes.lastInteraction = normalizeInteraction(turn.lastInteraction);
    if (Object.keys(changes).length) updateSession(id, changes);
    const job = {
      session, controller: new AbortController(), startedAt: Date.now(),
      model: short(turn.model, 200) || DEFAULT_CANVAS_MODEL,
      tool: null, chars: 0, progressAt: 0, scenePendingUntil: 0, notes: [],
    };
    this.jobs.set(id, job);
    const status = this.status(id);
    this.emit(id, { type: 'status', ...status });
    void this.run(job, turn).catch((error) => {
      if (this.jobs.get(id) === job) this.emit(id, { type: 'error', message: String(error.message || error).slice(0, 600) });
    }).finally(() => {
      // A late response from an aborted turn must never remove its successor.
      if (this.jobs.get(id) === job) this.jobs.delete(id);
    });
    return status;
  }

  sceneMap(id, nodes) {
    setSceneMap(id, nodes);
    const job = this.jobs.get(id);
    if (job) job.scenePendingUntil = 0;
  }

  async waitForScene(job, maxMs = 900) {
    const { controller: { signal } } = job;
    const deadline = Math.min(job.scenePendingUntil || 0, Date.now() + maxMs);
    while (job.scenePendingUntil > Date.now() && Date.now() < deadline) {
      await delay(25, undefined, { signal });
    }
  }

  sceneSummary(session) {
    const nodes = (session.sceneMap || []).slice(0, 16)
      .map((n) => `${n.id}(${n.x},${n.y},${n.w},${n.h})`);
    return nodes.length ? ` Live Scene Map (x,y,w,h in 0..1000): ${nodes.join(', ')}.` : '';
  }

  async render(job, input) {
    const { session } = job;
    const html = cleanHtml(input.html);
    const title = short(input.title, 120) || session.title;
    const mode = validMode(input.mode) ? input.mode : session.mode;
    const summary = short(input.summary, 200) || title;
    const { version } = saveVersion(session.id, { html, title, mode, summary });
    job.scenePendingUntil = Date.now() + 1200;
    this.emit(session.id, { type: 'artifact_render', version, title, mode, html, wrappedHtml: injectCanvasBridge(html), summary });
    await this.waitForScene(job, 900);
    const note = `Rendered v${version} (${mode}): ${summary}.${this.sceneSummary(session)} Now proactively call canvas_annotate (clearBefore:true, prioritizing expressive freehand 'pen' strokes + 'arrow'/'point'/brief 'text') to highlight & introduce 1-3 key parts of the artifact, then finish with a concise caption.`;
    job.notes.push(`Rendered v${version} (${mode}): ${summary}`);
    return note;
  }

  async update(job, input) {
    const { session } = job;
    if (!session.html) throw new ToolError('The canvas is blank. Use render_artifact first.');
    const { patches = [], liveScript = '' } = input;
    if (!Array.isArray(patches) || typeof liveScript !== 'string' || (!patches.length && !liveScript.trim())) {
      throw new ToolError('Supply patches and/or a nonempty liveScript.');
    }
    const notes = [];
    if (patches.length) {
      const html = applyPatches(session.html, patches);
      notes.push(await this.render(job, { ...input, html }));
    }
    if (liveScript.trim()) {
      const summary = short(input.summary, 200);
      if (!patches.length && (short(input.title, 120) || input.mode)) {
        updateSession(session.id, { title: short(input.title, 120) || session.title, mode: input.mode || session.mode });
      }
      job.scenePendingUntil = Date.now() + 900;
      this.emit(session.id, { type: 'artifact_live_script', code: liveScript, summary });
      await this.waitForScene(job, 500);
      const note = 'Live script sent: ' + (summary || short(liveScript, 160)) + '.' + this.sceneSummary(session)
        + ' Now proactively call canvas_annotate (clearBefore:true, prioritizing freehand \'pen\' strokes) to point out what changed.';
      job.notes.push('Live script sent: ' + (summary || short(liveScript, 160)));
      notes.push(note);
    }
    return notes.join('\n');
  }

  async annotate(job, input) {
    const { session, controller: { signal } } = job;
    const clearBefore = input.clearBefore === true;
    if (!Array.isArray(input.actions) || (!input.actions.length && !clearBefore)) {
      throw new ToolError('Supply annotation actions or set clearBefore with an empty array.');
    }
    // A render and node annotation can share a round. Give the new iframe time to report its own map.
    if (input.actions.some((a) => a?.nodeId || a?.fromNodeId || a?.toNodeId)) {
      while (job.scenePendingUntil > Date.now()) await delay(20, undefined, { signal });
    }
    signal.throwIfAborted();
    const actions = resolveAnnotationActions(input.actions, session.sceneMap);
    if (actions.length !== input.actions.length) {
      throw new ToolError('Invalid annotation or missing node. Retry with explicit 0..1000 coordinates or these ids: ' +
        (session.sceneMap.map((n) => n.id).join(', ') || '(none)'));
    }
    updateSession(session.id, { annotations: actions });
    this.emit(session.id, { type: 'annotate', clearBefore, actions });
    const note = actions.length ? 'Annotated: ' + actions.map((a) => a.type + (a.nodeId ? ' ' + a.nodeId : '')).join(', ').slice(0, 240)
      : 'Cleared annotations';
    job.notes.push(note);
    return note;
  }

  async run(job, turn) {
    const { session, controller: { signal }, model } = job;
    const { id } = session;
    const messages = [...session.history, { role: 'user', content: turn.text }];
    let whisper = '';
    let failedTool = '';
    for (let round = 0; round < 3; round++) {
      signal.throwIfAborted();
      const system = buildVisualCanvasSystemPrompt({
        mode: session.mode, hasArtifact: Boolean(session.html), currentTitle: session.title,
        currentHtml: session.html, sceneMap: session.sceneMap, lastInteraction: session.lastInteraction,
        userSketch: turn.userSketch,
      });
      const response = await upstreamStream({
        messages, system, signal, model, sessionId: 'canvas-' + id,
        tools: VISUAL_CANVAS_TOOLS, includeThinking: false, maxTokens: 16384,
      });
      signal.throwIfAborted();
      const { content, invalid, stopReason } = await readRound(response, signal, (block, chars) => {
        job.tool = block.name;
        job.chars = chars;
        const now = Date.now();
        if (job.progressId !== block.id || now - job.progressAt >= 120) {
          job.progressAt = now;
          job.progressId = block.id;
          this.emit(id, { type: 'artifact_progress', chars, tool: block.name });
        }
      });
      signal.throwIfAborted();
      const calls = content.filter((b) => b.type === 'tool_use');
      const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const html = inlineHtml(text);
      if (html && !calls.some((call) => isArtifact(call.name))) {
        await this.render(job, { html, title: html.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1] });
        failedTool = '';
        whisper = '';
      } else if (text.trim()) {
        whisper = caption(text);
      }
      if (!calls.length) {
        if (stopReason === 'max_tokens' && !html) throw new Error('Canvas response exceeded the token limit.');
        break;
      }

      messages.push({ role: 'assistant', content });
      const results = [];
      failedTool = '';
      // Apply artifact changes before same-round annotations, even for parallel tool calls.
      calls.sort((a, b) => Number(isArtifact(b.name)) - Number(isArtifact(a.name)));
      for (const call of calls) {
        signal.throwIfAborted();
        const result = { type: 'tool_result', tool_use_id: call.id };
        try {
          if (invalid.has(call.id)) throw new ToolError('Incomplete or invalid tool JSON. Retry with a shorter, valid object.');
          if (call.input.mode !== undefined && !validMode(call.input.mode)) throw new ToolError('Use mode 2d or 3d.');
          if (call.name === 'render_artifact') result.content = await this.render(job, call.input);
          else if (call.name === 'update_artifact') result.content = await this.update(job, call.input);
          else if (call.name === 'canvas_annotate') result.content = await this.annotate(job, call.input);
          else throw new ToolError('Unknown canvas tool. Use render_artifact, update_artifact or canvas_annotate.');
        } catch (error) {
          if (!(error instanceof ToolError)) throw error;
          result.is_error = true;
          result.content = failedTool = error.message;
        }
        results.push(result);
      }
      messages.push({ role: 'user', content: results });
    }

    signal.throwIfAborted();
    if (failedTool) throw new Error(failedTool);
    const record = [...job.notes, whisper].filter(Boolean).join('\n').slice(0, 1000);
    if (record) {
      updateSession(id, { history: [
        ...session.history, { role: 'user', content: turn.text.slice(0, 2000) }, { role: 'assistant', content: record },
      ] });
    }
    this.emit(id, { type: 'caption', text: whisper });
    this.emit(id, {
      type: 'done', version: session.activeVersion, mode: session.mode, title: session.title, elapsedMs: Date.now() - job.startedAt,
    });
  }
}

const agent = new VisualCanvasAgent();

function sessionState(session) {
  return {
    ...session,
    wrappedHtml: session.html ? injectCanvasBridge(session.html) : '',
    versions: session.versions.map(({ html, ...metadata }) => metadata),
    activeJob: agent.status(session.id),
  };
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
  return true;
}

// Mounted after handleLocal's host, origin and x-local-app checks.
export async function handleVisualCanvas(req, res, p, m, url) {
  const route = p.match(/^\/canvas\/sessions(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/);
  if (!route) return false;
  const [, id, action] = route;
  const fail = (status, error) => json(res, status, { error });
  const ok = (data = {}) => json(res, 200, { ok: true, ...data });
  try {
    if (!id && m === 'GET') {
      const sessions = listSessions().map((s) => ({ ...s, running: Boolean(agent.status(s.id)) }));
      return ok({ sessions, defaultModel: DEFAULT_CANVAS_MODEL });
    }
    // Read inputs before looking up the mutable session. A delete could arrive mid-upload.
    let body = {};
    if (m === 'POST' && !['stop', 'reset', 'clear-marks'].includes(action)) {
      const value = await readBody(req);
      if (value === null && !id && !Number(req.headers?.['content-length'])) body = {};
      else if (!isObject(value)) return fail(400, 'Expected a JSON object');
      else body = value;
    }
    if (!id) {
      if (m !== 'POST') return false;
      if (body.mode !== undefined && !validMode(body.mode)) return fail(400, 'Expected mode 2d or 3d');
      return ok({ session: sessionState(createSession(body)) });
    }

    const session = getSession(id);
    if (!session) return fail(404, 'Canvas session not found');
    if (!action && m === 'GET') return ok({ session: sessionState(session) });
    if (!action && m === 'DELETE') {
      agent.disconnect(id);
      deleteSession(id);
      return ok();
    }
    if (action === 'events' && m === 'GET') {
      agent.subscribe(id, res);
      return true;
    }
    if (m !== 'POST') return false;
    switch (action) {
      case 'reset':
        agent.stop(id);
        return ok({ session: sessionState(resetSession(id)) });
      case 'mode':
        if (!validMode(body.mode)) return fail(400, 'Expected mode 2d or 3d');
        setSessionMode(id, body.mode);
        return ok({ mode: session.mode });
      case 'version': {
        const version = Number(body.version);
        if (!Number.isSafeInteger(version) || version < 1) return fail(400, 'Expected a positive version number');
        if (!session.versions.some((v) => v.version === version)) return fail(404, 'Canvas version not found');
        agent.stop(id);
        const { html, title, mode } = switchVersion(id, version);
        return ok({ version, html, wrappedHtml: injectCanvasBridge(html), title, mode });
      }
      case 'scene-map':
        if (!Array.isArray(body.nodes)) return fail(400, 'Expected an array of scene nodes');
        agent.sceneMap(id, body.nodes);
        return ok({ count: session.sceneMap.length });
      case 'interaction':
        if (!normalizeInteraction(body)) return fail(400, 'Expected a nodeId');
        setLastInteraction(id, body);
        return ok();
      case 'turn': {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return fail(400, 'Expected nonempty turn text');
        if (body.mode !== undefined && !validMode(body.mode)) return fail(400, 'Expected mode 2d or 3d');
        if (body.sceneMap != null && !Array.isArray(body.sceneMap)) return fail(400, 'Expected an array of scene nodes');
        if (body.lastInteraction != null && !normalizeInteraction(body.lastInteraction)) return fail(400, 'Expected a nodeId');
        const status = agent.start(session, { ...body, text });
        return ok({ sessionId: id, ...status });
      }
      case 'stop':
        return ok({ stopped: agent.stop(id) });
      case 'clear-marks':
        updateSession(id, { annotations: [] });
        agent.emit(id, { type: 'annotate', clearBefore: true, actions: [] });
        return ok();
      default:
        return false;
    }
  } catch (error) {
    if (res.headersSent) res.destroy();
    else fail(500, String(error.message || error).slice(0, 400));
    return true;
  }
}
