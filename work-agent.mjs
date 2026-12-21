// Fish AI Work mode. Each conversation has a persistent main history and a
// separate in-memory set of workers with independent cancellation and streams.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { runLoop } from './agent-engine/loop.mjs';
import { loadSession, saveSession } from './agent-engine/sessions.mjs';
import { tools, uiToolName } from './agent-engine/tools.mjs';

export { supportsVisionModel } from './agent-engine/tools.mjs';
export { supportsNativeToolResultImages, normalizeToolResultImages, normalizeBodyForRelay } from './agent-engine/loop.mjs';

const schools = new Map();
let broadcast;
export function setSubagentBroadcaster(fn) {
  broadcast = typeof fn === 'function' ? fn : null;
}

function snapshot(agent) {
  const { id, convId, name, task, readOnly, status, detail, toolCount, startedAt, finishedAt, summary } = agent;
  return { id, convId, name, task, readOnly, status, detail, toolCount, startedAt, finishedAt, summary };
}

function detailOf(agent) {
  return { ...snapshot(agent), liveText: agent.liveText, report: agent.report, events: agent.events.map(event => ({ ...event })) };
}

export function getSubagentsForConv(convId) {
  return (schools.get(convId) || []).map(snapshot);
}

export function getAllSubagentSnapshots() {
  return Array.from(schools.keys(), convId => ({ convId, agents: getSubagentsForConv(convId) }));
}

function findAgent(convId, subagentId) {
  return schools.get(convId)?.find(agent => agent.id === subagentId);
}

export function getSubagentDetail(convId, subagentId) {
  const agent = findAgent(convId, subagentId);
  return agent ? detailOf(agent) : null;
}

function publish(convId, agent) {
  if (!broadcast) return;
  // A closed UI subscriber must not strand an already reserved worker slot.
  try {
    broadcast({ type: 'subagents', convId, agents: getSubagentsForConv(convId) });
    if (agent) broadcast({ type: 'subagent_detail', convId, agent: detailOf(agent) });
  } catch {
    console.warn('[Fish School] Could not publish worker status');
  }
}

function record(agent, event) {
  agent.events.push({ ts: Date.now(), ...event });
  if (agent.events.length > 80) agent.events.shift();
  return agent.events.at(-1);
}

function finishAgent(agent, status, report = '') {
  if (agent.status !== 'running') return;
  agent.status = status;
  agent.finishedAt = Date.now();
  agent.report = report.slice(0, 30000);
  agent.summary = report.slice(0, 1200);
  agent.detail = status === 'done' ? 'Done' : status === 'aborted' ? 'Stopped' : agent.summary.slice(0, 80);
  for (const event of agent.events) {
    if (event.status === 'running') { event.status = status; event.isError = status !== 'done'; }
  }
  record(agent, { type: 'status', text: status === 'done' ? 'Completed' : agent.detail });
  publish(agent.convId, agent);
}

export function stopSubagent(convId, subagentId) {
  const agent = findAgent(convId, subagentId);
  if (!agent) return false;
  if (agent.status === 'running') {
    agent.controller.abort();
    finishAgent(agent, 'aborted');
  }
  return true;
}

export function clearSubagentsForConv(convId, { force = false } = {}) {
  const agents = schools.get(convId);
  if (!agents) return;
  const running = agents.filter(a => a.status === 'running');
  if (force) {
    for (const agent of running) agent.controller.abort();
  }
  if (force || !running.length) schools.delete(convId);
  else schools.set(convId, running);
  publish(convId);
}

function resultsFor(convId, id) {
  const list = (schools.get(convId) || []).filter(a => !id || id === a.id);
  return list.map(a => {
    const heading = `### ${a.name} (${a.id}) — ${a.status.toUpperCase()}`;
    if (a.status === 'running') return `${heading}\nTools used: ${a.toolCount} · Current step: ${a.detail}\nTask: ${a.task}`;
    a.reported = true;
    return `${heading}\n${a.report || a.detail}`;
  }).join('\n\n---\n\n') || 'No background sub-agents in this conversation.';
}

export function buildSubagentsContextBlock(convId) {
  const agents = schools.get(convId);
  if (!agents?.length) return '';
  const lines = agents.map(a => {
    const heading = `- [${a.name}] (id=${a.id}) STATUS: ${a.status.toUpperCase()}`;
    if (a.status === 'running') return `${heading} (${a.toolCount} tool calls, current step: ${a.detail}). Task: ${a.task.slice(0, 200)}`;
    if (a.reported) return `${heading} (already reported, use get_subagent_results to review).`;
    a.reported = true;
    return `${heading} (NEW RESULT)\n${(a.report || a.detail).slice(0, 8000)}`;
  });
  return `<background_subagents>\n${lines.join('\n\n')}\n</background_subagents>`;
}

// Consume the same UI stream as the main conversation. No raw media is sent
// to the status strip, stored in a detail event, or repeated in a report.
function workerStream(agent) {
  const pending = new Map();
  let lastTextUpdate = 0;
  return (_res, type, event) => {
    if (agent.status !== 'running' || agent.controller.signal.aborted) return;
    const b = event.content_block;
    if (type === 'content_block_start' && b.type === 'tool_use') {
      const name = tools.find(t => uiToolName(t.name) === b.name)?.name || b.name;
      const tool = record(agent, {
        type: 'tool', id: b.id, name, input: '', output: '', status: 'running', isError: false,
      });
      pending.set(event.index, tool);
      agent.toolCount++;
      agent.detail = name;
    } else if (type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
      const tool = pending.get(event.index);
      if (tool) tool.input = (tool.input + event.delta.partial_json).slice(0, 1200);
      return;
    } else if (type === 'content_block_stop' && pending.has(event.index)) {
      const tool = pending.get(event.index);
      pending.delete(event.index);
      let input;
      try { input = JSON.parse(tool.input); } catch { input = {}; }
      const label = input.file_path ? path.basename(String(input.file_path)) : input.pattern || input.command || input.query || input.url || '';
      agent.detail = `${tool.name} ${String(label).slice(0, 52)}`.trim();
    } else if (type === 'content_block_start' && b.type === 'tool_result') {
      const tool = agent.events.find(e => e.type === 'tool' && e.id === b.tool_use_id);
      if (tool) {
        tool.status = b.is_error ? 'error' : 'done';
        tool.isError = b.is_error;
        tool.output = b.content[0].text.slice(0, 2500);
      }
    } else if (type === 'content_block_delta' && event.delta.type === 'text_delta') {
      agent.liveText = (agent.liveText + event.delta.text).slice(-12000);
      agent.detail = 'Writing report…';
      if (Date.now() - lastTextUpdate < 280) return;
      lastTextUpdate = Date.now();
    } else return;
    publish(agent.convId, agent);
  };
}

async function runWorker(agent, options) {
  const signal = agent.controller.signal;
  if (signal.aborted) return;
  try {
    const { blocks, stopReason } = await runLoop({
      ...options, background: true, convId: agent.convId, readOnly: agent.readOnly,
      maxTurns: 12, signal, sse: workerStream(agent),
      approvalWorkspace: `${options.workspace} · Sub-agent: ${agent.name}`,
      onWaiting(name) {
        agent.detail = `Waiting approval (${name})`;
        publish(agent.convId, agent);
      },
    });
    if (signal.aborted) return;
    const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    if (stopReason === 'max_turns' || stopReason === 'max_tokens') finishAgent(agent, 'error', text || 'Worker reached its limit');
    else finishAgent(agent, 'done', text || 'Sub-agent completed.');
  } catch (error) {
    if (!signal.aborted) finishAgent(agent, 'error', `Error: ${error.message}`);
  }
}

function launch(ctx, input) {
  const { convId, turnId, maxSubagents, workspace, model, cfg, autoApprove, requestApproval, runWebSearch, runWebFetch, trace } = ctx;
  if (!input.task.trim()) throw new Error('Sub-agent task is required.');
  let agents = schools.get(convId) || [];
  if (!agents.some(a => a.status === 'running' || a.turnId === turnId)) agents = [];
  const used = agents.filter(a => a.status === 'running' || a.turnId === turnId).length;
  if (used >= maxSubagents) {
    const tier = maxSubagents === 5 ? 'Pro' : 'Standard';
    throw new Error(`Sub-agent limit reached (${used}/${maxSubagents}). ${tier} allows up to ${maxSubagents} sub-agents.`);
  }
  const agent = {
    id: 'sa_' + randomUUID().slice(0, 10), convId, turnId, controller: new AbortController(),
    name: input.name.trim().slice(0, 48) || 'Sub-agent', task: input.task.trim().slice(0, 2000), readOnly: input.read_only,
    status: 'running', detail: 'Starting…', startedAt: Date.now(), finishedAt: null,
    toolCount: 0, summary: '', report: '', liveText: '', events: [], reported: false,
  };
  // Reserve before yielding so parallel launches cannot oversubscribe a slot.
  agents.push(agent);
  schools.set(convId, agents);
  record(agent, { type: 'status', text: 'Sub-agent started' });
  publish(convId, agent);
  const options = { workspace, model, cfg, autoApprove, requestApproval, runWebSearch, runWebFetch, trace, prompt: input.task };
  setImmediate(() => { void runWorker(agent, options); });
  return `Launched background sub-agent "${agent.name}" (id=${agent.id}, slot ${used + 1}/${maxSubagents}). It is running independently. Reply now without waiting.`;
}

function quota(planInfo = {}) {
  const tier = String(planInfo.plan || planInfo.tier || '').toLowerCase();
  if (planInfo.verified === false || (tier && tier !== 'paid' && tier !== 'pro')) return 2;
  return planInfo.maxSubagents === 5 ? 5 : 2;
}

export async function runWorkAgentTurn({
  convId, prompt, attachments = [], workspace, model, cfg, planInfo, autoRun,
  resumeSessionId, customAppend, maxTurns, permissionMode = 'default', readOnly = false,
  abortController = new AbortController(), sse, res, requestApproval, runWebSearch, runWebFetch,
  trace, emitMessageEvents,
}) {
  const sessionId = resumeSessionId || randomUUID();
  const signal = abortController.signal;
  const ctx = {
    convId: convId || sessionId, turnId: randomUUID(), workspace: path.resolve(workspace || '.'),
    model: model || cfg.model, cfg, maxSubagents: quota(planInfo), autoApprove: Boolean(autoRun),
    prompt, attachments, maxTurns, permissionMode, readOnly, signal, sse, res, requestApproval,
    runWebSearch, runWebFetch, trace, emitMessageEvents,
  };
  ctx.spawnSubagent = input => launch(ctx, input);
  ctx.getSubagentResults = id => resultsFor(ctx.convId, id);
  let result;
  try {
    signal.throwIfAborted();
    const history = resumeSessionId ? await loadSession(sessionId, ctx) : [];
    const reset = /^\s*\/clear(?:\s|$)/i.test(prompt);
    ctx.backgroundUpdates = reset ? '' : buildSubagentsContextBlock(ctx.convId);
    ctx.customAppend = customAppend;
    result = await runLoop(ctx, history);
    if (!signal.aborted) await saveSession(sessionId, result.messages, ctx);
  } catch (error) {
    if (!signal.aborted) throw error;
    result ||= { blocks: [], usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
    result.stopReason = 'aborted';
  }
  const { blocks, stopReason, usage } = result;
  const output = { blocks, stopReason, sessionId, usage };
  // Older bridge and regression callers read these properties directly.
  Object.defineProperties(output, { allSavedBlocks: { value: blocks }, finalStop: { value: stopReason } });
  return output;
}
