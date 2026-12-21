import { randomUUID } from 'node:crypto';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { getLocalSettings, saveLocalSettings } from '../backend.mjs';
import { NativeBridge, optionalNative } from './native-bridge.mjs';
import { createInstantMatcher } from './instant.mjs';
import {
  DEFAULT_MODEL, GLIDE_MS, PREFETCH_TTL_MS, captureObservation, executeControl, resolveInitialFrame,
  runDesktopLoop, watchTakeover,
} from './loop.mjs';

const MAX_MESSAGES = 30;
const MAX_CHARS = 12_000;
const MAX_REPLY_CHARS = 4_000;
const continueDrawing = /继续画|接着画|再画|补上|补画|添上|加上|加个|加一个|少[了个]|缺[了个]|没[有]?(?:身体|尾巴|耳朵|眼睛|鼻子|嘴巴|脚|手|腿|翅膀|头发|颜色)|保留(?:原|这|刚才).*画|\b(?:(?:keep|continue) drawing|add to|missing|no (?:body|tail|ears|eyes|legs)|keep (?:the )?(?:existing |current )?(?:drawing|sketch))\b/i;

// Bound even an unlimited task, keeping the final answer or failure visible.
function appendReply(previous, text) {
  const next = text?.trim();
  if (!next || previous === next || previous.endsWith('\n' + next)) return previous;
  const reply = previous ? previous + '\n' + next : next;
  if (reply.length <= MAX_REPLY_CHARS) return reply;
  return '…' + reply.slice(1 - MAX_REPLY_CHARS).replace(/^\p{Surrogate}/u, '');
}

function taskSummary(task, event) {
  const en = getLocalSettings().language === 'en';
  let text = appendReply(task.spoken, event.text);
  if (!text && task.actions.length) text = (en ? 'Actions: ' : '已执行：') + task.actions.join(' → ');
  if (event.type === 'error') return appendReply(text, (en ? 'Error: ' : '任务失败：') + event.message);
  if (event.type === 'interrupted') {
    if (event.reason === 'user_takeover') return appendReply(text,
      en ? 'You took over the mouse or keyboard. Handsome Fish paused.' : '检测到你接管了键鼠，帅鱼已暂停让路');
    if (event.reason === 'escape') return appendReply(text, en ? 'Stopped by double Esc' : '已停止（双击 Esc）');
    return appendReply(text, en ? 'Stopped' : '已停止');
  }
  return text || (en ? 'Done' : '已完成');
}

function subscribe(clients, res, initial) {
  if (!res.headersSent) res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  clients.add(res);
  const remove = () => clients.delete(res);
  res.once('close', remove);
  res.once('error', remove);
  res.write(initial ? 'data: ' + JSON.stringify(initial) + '\n\n' : ': connected\n\n');
  return remove;
}

function send(clients, event) {
  const data = 'data: ' + JSON.stringify(event) + '\n\n';
  for (const res of clients) {
    if (res.writableEnded || res.destroyed) clients.delete(res);
    else {
      try { res.write(data); } catch { clients.delete(res); }
    }
  }
}

function validateConfig({ mode, restoreCursor, preventSleep }) {
  if (mode !== 'guide' && mode !== 'drive') throw new Error('Expected guide or drive mode');
  if (typeof restoreCursor !== 'boolean') throw new Error('restoreCursor must be a boolean');
  if (typeof preventSleep !== 'boolean') throw new Error('preventSleep must be a boolean');
  return { mode, restoreCursor, preventSleep };
}

function containsPoint(bounds, point) {
  return point && point.ok !== false && point.x >= bounds.x && point.x < bounds.x + bounds.width
    && point.y >= bounds.y && point.y < bounds.y + bounds.height;
}

export function createDesktopAgent({ nativeBridge = new NativeBridge(), stream } = {}) {
  const clients = new Set(), overlays = new Set();
  const instant = createInstantMatcher();
  const saved = getLocalSettings().desktopAgent;
  let config = {
    mode: saved?.mode === 'drive' ? 'drive' : 'guide',
    restoreCursor: saved?.restoreCursor !== false,
    preventSleep: saved?.preventSleep !== false,
  };
  let hooks = {}, active = null, testing = null, closed = false;
  let conversation = [];
  let lastCursor = null, doctorCache = null;
  let overlayCleanupTimer = null, instantScroll = null;
  let screenWatch = null, idleTimer = null;
  const prefetches = new Map();

  function remember({ id, mode }, role, text) {
    conversation.push({ id, role, text, mode, ts: Date.now() });
    let chars = conversation.reduce((sum, turn) => sum + turn.text.length, 0);
    while (conversation.length > 2 && (conversation.length > MAX_MESSAGES || chars > MAX_CHARS)) {
      const [user, assistant] = conversation.splice(0, 2);
      chars -= user.text.length + assistant.text.length;
    }
    // A single oversized goal still runs in full. Clip only its history copy.
    if (chars > MAX_CHARS) {
      const [user, assistant] = conversation;
      const limit = MAX_CHARS - (assistant?.text.length || 0);
      user.text = user.text.slice(0, limit - 1).replace(/\p{Surrogate}$/u, '') + '…';
    }
  }

  function conversationSnapshot() {
    return conversation.map(({ role, text, mode, ts }) => ({ role, text, mode, ts }));
  }

  function clearHistory() {
    checkIdle();
    conversation = [];
    instant.clear();
    takePrefetch();
    broadcastEvent({ type: 'history_cleared' });
    return { ok: true };
  }

  function configure({
    captureScreen, ensureOverlays, destroyOverlays, pushOverlayEvent, getDisplays, getTargetDisplayId,
    setPreventSleep, isSleepBlocked, minimizeMainWindow,
  }) {
    takePrefetch();
    hooks = {
      captureScreen, ensureOverlays, destroyOverlays, pushOverlayEvent, getDisplays, getTargetDisplayId,
      setPreventSleep, isSleepBlocked, minimizeMainWindow,
    };
  }

  function resolveDisplayId(displayId) {
    const targetDisplayId = displayId != null ? String(displayId) : (hooks.getTargetDisplayId?.() ?? null);
    // Electron may also return a numeric ID (including zero) through the hook.
    return targetDisplayId == null ? null : String(targetDisplayId);
  }

  function takePrefetch(key) {
    const match = prefetches.get(key);
    // A task can change any screen. Only its own first frame survives dispatch.
    for (const entry of prefetches.values()) clearTimeout(entry.timer);
    prefetches.clear();
    return match?.pending;
  }

  function canCapture() {
    return Boolean(hooks.captureScreen || (nativeBridge.screenGrab && nativeBridge.isAvailable()));
  }

  function stopScreenWatch() {
    clearTimeout(idleTimer);
    if (!screenWatch) return;
    screenWatch = null;
    return optionalNative(nativeBridge, 'screenWatchStop');
  }

  function scheduleScreenStop() {
    clearTimeout(idleTimer);
    if (closed || active || !screenWatch) return;
    idleTimer = setTimeout(stopScreenWatch, 60_000);
    idleTimer.unref?.();
  }

  async function captureTarget(displayId) {
    const displays = await hooks.getDisplays?.();
    let target = displays?.find(d => String(d.id) === displayId);
    if (displayId != null && displays?.length && !target) throw new Error('Target display is unavailable');
    // With no floating panel Electron normally captures the cursor's display.
    // Native helpers default to the primary instead, so pin that choice here.
    if (displayId == null && displays?.length) {
      const point = displays.length > 1 && await optionalNative(nativeBridge, 'cursor');
      target = displays.find(d => containsPoint(d.bounds || d, point)) || displays.find(d => d.primary) || displays[0];
      displayId = String(target.id);
    }
    const b = target?.bounds || target;
    const bounds = b && { ox: b.x, oy: b.y, w: b.width, h: b.height };
    return { displayId, bounds, scaleFactor: target?.scaleFactor };
  }

  async function prepareCapture(displayId, signal) {
    const { captureScreen } = hooks;
    if (!nativeBridge.isAvailable()) return { captureScreen, displayId };
    const target = await captureTarget(displayId);
    signal?.throwIfAborted();
    if (closed) throw new Error('Desktop agent has shut down');
    const params = { displayId: target.displayId, ...target.bounds };
    const key = JSON.stringify(params);
    if (nativeBridge.screenWatchStart && screenWatch?.key !== key) {
      // The helper owns one display stream. Queue stop before switching targets.
      stopScreenWatch();
      const watch = screenWatch = { key };
      watch.ready = optionalNative(nativeBridge, 'screenWatchStart', { ...params, fps: 10, maxWidth: 896 });
      scheduleScreenStop();
    }
    const watching = await screenWatch?.ready;
    signal?.throwIfAborted();
    if (closed) throw new Error('Desktop agent has shut down');
    return { captureScreen, ...target, nativeBridge, canSettle: watching !== null };
  }

  function prefetchScreen({ displayId = null } = {}) {
    if (closed || active || testing || !canCapture()) return { ok: false };
    const targetDisplayId = resolveDisplayId(displayId);
    const key = targetDisplayId || 'auto';
    const previous = prefetches.get(key);
    if (previous && (previous.at == null || Date.now() - previous.at < PREFETCH_TTL_MS)) return { ok: true };
    clearTimeout(previous?.timer);
    scheduleScreenStop();
    const pending = prepareCapture(targetDisplayId).then(options => captureObservation(options)).catch(() => null);
    const entry = { pending };
    prefetches.set(key, entry);
    pending.then((result) => {
      // A task may already own the promise, or have changed the screen.
      if (prefetches.get(key) !== entry) return;
      if (!result) return prefetches.delete(key);
      entry.at = result.at;
      entry.timer = setTimeout(() => prefetches.delete(key), Math.max(0, entry.at + PREFETCH_TTL_MS - Date.now()));
      entry.timer.unref?.();
    });
    return { ok: true };
  }

  function snapshot() {
    const { mode, restoreCursor, preventSleep } = active?.info || config;
    return {
      mode, restoreCursor, preventSleep,
      sleepBlocked: Boolean(hooks.isSleepBlocked?.()),
      unlimitedSteps: true,
      running: Boolean(active),
      currentTask: active ? { ...active.info } : null,
    };
  }

  function addEventClient(res) {
    return subscribe(clients, res, { type: 'status', ...snapshot(), conversation: conversationSnapshot() });
  }

  function addOverlayClient(res) {
    // A cold overlay may connect during the brief instant scroll flash.
    return subscribe(overlays, res, instantScroll || lastCursor);
  }

  function broadcastOverlay(event) {
    if (event.type === 'cursor_hide' || (event.type === 'clear' && event.hideCursor !== false) || event.state === 'hidden') {
      lastCursor = null;
    } else if (event.type === 'cursor_state' && lastCursor) {
      lastCursor.state = event.state;
      lastCursor.label = event.label;
    } else if (event.type.startsWith('cursor_') && event.type !== 'cursor_state') {
      lastCursor = { type: 'cursor_move', x: event.x2 ?? event.x, y: event.y2 ?? event.y,
        displayId: event.displayId, state: event.state || lastCursor?.state, label: event.label, durationMs: 0 };
    }
    send(overlays, event);
    hooks.pushOverlayEvent?.(event);
  }

  function broadcastEvent(event) { send(clients, event); }

  async function getStatus({ fresh = false } = {}) {
    const binaryPath = nativeBridge.resolveBinaryPath();
    const available = Boolean(binaryPath) && !closed;
    if (available && (fresh || !doctorCache || doctorCache.path !== binaryPath || Date.now() >= doctorCache.until)) {
      const result = nativeBridge.doctor().catch((error) => ({ ok: false, error: error.message }));
      doctorCache = { path: binaryPath, until: Date.now() + 5000, result };
    }
    const doctor = available ? await doctorCache.result : null;
    return { available, platform: process.platform, binaryPath, doctor, ...snapshot(), conversation: conversationSnapshot() };
  }

  function setConfig({
    mode = config.mode, restoreCursor = config.restoreCursor, preventSleep = config.preventSleep,
  } = {}) {
    const next = validateConfig({ mode, restoreCursor, preventSleep });
    const settings = getLocalSettings(), previous = settings.desktopAgent;
    settings.desktopAgent = { ...previous, ...next };
    try { saveLocalSettings(); } catch (error) {
      settings.desktopAgent = previous;
      throw error;
    }
    config = next;
    broadcastEvent({ type: 'status', ...snapshot() });
    return { ok: true, ...config };
  }

  async function cancelInputs() {
    try {
      const result = await nativeBridge.cancelAll();
      if (result?.ok === false) throw new Error(result.error || 'Failed to release inputs');
    } catch {
      // If the helper is stuck, closing stdin also releases any held inputs.
      await nativeBridge.stop();
      doctorCache = null;
    }
  }

  function cancelOverlayCleanup() {
    clearTimeout(overlayCleanupTimer);
    overlayCleanupTimer = null;
    instantScroll = null;
  }

  async function resetOverlay(hideCursor = true) {
    cancelOverlayCleanup();
    broadcastOverlay({ type: 'clear', hideCursor });
    if (hideCursor) {
      try { await hooks.destroyOverlays?.(); }
      catch (error) { console.error('Failed to destroy desktop overlays', error); }
    }
  }

  function clearOverlay({ hideCursor = true } = {}) {
    // The HTTP handler returns this acknowledgement synchronously.
    void resetOverlay(hideCursor);
    return { ok: true };
  }

  function scheduleOverlayCleanup(ms = 6000, cleanup = clearOverlay) {
    cancelOverlayCleanup();
    overlayCleanupTimer = setTimeout(cleanup, ms);
    overlayCleanupTimer.unref?.();
  }

  async function flashInstant({ commands: [cmd], label, displayId }) {
    scheduleOverlayCleanup(550);
    const timer = overlayCleanupTimer;
    // A keyboard shortcut needs a cursor position only for its visual feedback.
    const point = cmd.op === 'scroll' ? cmd : await nativeBridge.cursor?.();
    if (timer !== overlayCleanupTimer) return;
    if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
      const position = { x: point.x, y: point.y, label, state: 'working', durationMs: 0 };
      if (cmd.op === 'scroll') {
        instantScroll = { type: 'cursor_scroll', ...position, displayId,
          dx: process.platform === 'darwin' ? -cmd.dx : cmd.dx, dy: -cmd.dy };
        broadcastOverlay(instantScroll);
      } else {
        broadcastOverlay({ type: 'cursor_move', ...position });
      }
    }
    // Cold Electron window creation must not delay dispatch or the done event.
    await setImmediate();
    if (timer === overlayCleanupTimer) await hooks.ensureOverlays?.();
  }

  function finish(task, event) {
    if (task.finished) return task.finished;
    task.finished = (async () => {
      const { signal } = task.controller;
      const done = !signal.aborted && event.type === 'done';
      if (!done) instant.clear();
      if (done && task.instant) {
        // Atomic press/scroll leaves no inputs held. Don't wait for cancel_all.
        if (task.instant.kind === 'click') scheduleOverlayCleanup(550);
        else void flashInstant(task.instant).catch((error) => console.error('Desktop overlay flash failed', error));
      } else if (done && (task.info.mode === 'guide' || task.drewSomething || task.keepDrawing)) {
        // Leave the canvas in its window, including on a follow-up that adds no new ink.
        if (task.info.mode === 'drive') await cancelInputs();
        if (!signal.aborted) scheduleOverlayCleanup(1500, () => broadcastOverlay({ type: 'cursor_hide' }));
      } else {
        // Clear immediately, even when releasing native inputs takes time.
        const cleanup = resetOverlay();
        if (task.info.mode === 'drive' || signal.aborted) await cancelInputs();
        await cleanup;
      }
      if (signal.aborted) event = { type: 'interrupted', reason: String(signal.reason) };
      remember(task.info, 'assistant', taskSummary(task, event));
      active = null;
      scheduleScreenStop();
      broadcastEvent({ ...event, taskId: task.info.id, running: false });
      broadcastEvent({ type: 'status', ...snapshot() });
    })();
    return task.finished;
  }

  async function runInstant(task, initialFrame) {
    const { signal } = task.controller;
    const { id, mode, goal, startedAt, displayId } = task.info;
    let restoreCursor = task.info.restoreCursor;
    let cursor, targetBounds, targetDisplay, observation;
    if (task.instantKind === 'click') {
      if (!initialFrame) return null;
      const target = await captureTarget(displayId);
      observation = await resolveInitialFrame(initialFrame, target.displayId, target.bounds);
      if (!observation?.axSnapshot) return null;
    }
    if (task.instantKind === 'scroll') {
      cursor = await nativeBridge.cursor?.();
      signal.throwIfAborted();
      const displays = await hooks.getDisplays?.() || [];
      targetDisplay = displayId != null
        ? displays.find((d) => String(d.id) === displayId)
        : displays.find((d) => containsPoint(d.bounds || d, cursor));
      // Never redirect a scroll to the main screen if the target was unplugged.
      if (displayId != null && !targetDisplay) throw new Error('Target display is unavailable');
      targetBounds = targetDisplay?.bounds || targetDisplay;
      if (targetBounds && !containsPoint(targetBounds, cursor)) {
        cursor = {
          x: Math.round(targetBounds.x + targetBounds.width / 2),
          y: Math.round(targetBounds.y + targetBounds.height / 2),
        };
        restoreCursor = true;
      }
    }
    signal.throwIfAborted();
    task.instant = instant.match(goal, { cursor, displaySize: targetBounds, now: startedAt,
      axTree: observation?.axSnapshot, frame: observation?.frame });
    // Missing geometry can fall through. Once input is dispatched, never
    // retry it via the planner, even if the helper reports a failure.
    if (!task.instant) return null;
    if (targetDisplay?.id != null) task.instant.displayId = String(targetDisplay.id);
    for (const cmd of task.instant.commands) {
      signal.throwIfAborted();
      let result;
      if (cmd.op === 'bg_click') {
        await executeControl(cmd, task.instant.control, { frame: observation.frame, axSnapshot: observation.axSnapshot, nativeBridge,
          restoreCursor, overlay: broadcastOverlay, canvas: {}, signal });
      } else if (cmd.op === 'press') result = await nativeBridge.press(cmd.keys);
      else result = await nativeBridge.scroll({ x: cmd.x, y: cmd.y, dx: cmd.dx, dy: cmd.dy, restoreCursor });
      signal.throwIfAborted();
      if (result?.ok === false || result?.error) throw new Error(result.error || result.reason || 'Native input failed');
      broadcastEvent({ type: 'step', taskId: id, mode, running: true, step: ++task.info.step,
        turn: 1, op: cmd.op, command: cmd.raw, ok: true });
    }
    return { type: 'done', text: task.instant.label };
  }

  async function runVision(task, priorConversation, initialFrame) {
    const { signal } = task.controller;
    const { id, mode } = task.info;
    let terminal;
    instant.clear();
    if (!canCapture()) throw new Error('Desktop screen capture is unavailable');
    // The helper owns the hardware double-Esc listener. Guide also works
    // without a helper, using the manual stop button.
    if (nativeBridge.isAvailable()) nativeBridge.start();
    signal.throwIfAborted();
    const [capture] = await Promise.all([prepareCapture(task.info.displayId, signal), hooks.ensureOverlays?.()]);
    signal.throwIfAborted();
    const { drewSomething } = await runDesktopLoop({
      ...task.info, ...capture, stream, signal, sessionId: 'desktop-' + id, takeoverManaged: true,
      conversationHistory: priorConversation,
      initialFrame, overlay: broadcastOverlay,
      emit(event) {
        if (signal.aborted) return;
        if (['done', 'error', 'interrupted'].includes(event.type)) {
          terminal = event;
          return;
        }
        if (event.type === 'say') task.spoken = appendReply(task.spoken, event.text);
        if (event.type === 'step') {
          task.info.step = event.step;
          if (event.op !== 'say') {
            // Do not replay typed values in a later task or a reopened window.
            task.actions.push(event.op === 'type' ? 'type' : event.command);
            if (task.actions.length > 4) task.actions.shift();
          }
        }
        broadcastEvent({ ...event, taskId: id, mode, running: true });
      },
    });
    task.drewSomething = drewSomething;
    return terminal;
  }

  async function run(task, priorConversation, initialFrame) {
    const { signal } = task.controller;
    const stopWatch = task.info.mode === 'drive' && watchTakeover(nativeBridge, signal, ({ kind }) => {
      broadcastEvent({ type: 'takeover', taskId: task.info.id, kind });
      void stopTask('user_takeover');
    });
    let terminal;
    try {
      if (task.instantKind) terminal = await runInstant(task, initialFrame);
      signal.throwIfAborted();
      if (!terminal) terminal = await runVision(task, priorConversation, initialFrame);
    } catch (error) {
      terminal = { type: 'error', message: error.message || String(error) };
    } finally {
      if (stopWatch) stopWatch();
    }
    if (!signal.aborted) await finish(task, terminal);
  }

  function checkIdle() {
    if (closed) throw new Error('Desktop agent has shut down');
    if (active || testing) throw new Error('A desktop task is already running');
  }

  function startTask({
    goal, mode = config.mode, model = DEFAULT_MODEL, restoreCursor = config.restoreCursor,
    preventSleep = config.preventSleep, maxSteps = null, displayId = null,
  } = {}) {
    checkIdle();
    const taskConfig = validateConfig({ mode, restoreCursor, preventSleep });
    if (typeof goal !== 'string' || !goal.trim()) throw new Error('A desktop task goal is required');
    if (maxSteps == null || maxSteps === 0) maxSteps = null;
    else if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) throw new Error('maxSteps must be a positive safe integer');
    if (mode === 'drive' && !nativeBridge.isAvailable()) throw new Error('Drive mode requires the Fish native helper');
    const startedAt = Date.now();
    const instantKind = mode === 'drive' && instant.kindOf(goal, startedAt);
    if (!instantKind && !canCapture()) throw new Error('Desktop screen capture is unavailable');
    const targetDisplayId = resolveDisplayId(displayId);
    if (preventSleep) hooks.setPreventSleep?.(true);
    cancelOverlayCleanup();
    const keepDrawing = continueDrawing.test(goal);
    if (!keepDrawing) broadcastOverlay({ type: 'clear', hideCursor: true });
    const initialFrame = takePrefetch(targetDisplayId || 'auto');
    const resolvedModel = (typeof model === 'string' && model.trim()) ? model.trim() : DEFAULT_MODEL;
    const info = { id: randomUUID(), goal: goal.trim(), model: resolvedModel, ...taskConfig,
      displayId: targetDisplayId, maxSteps, step: 0, startedAt };
    const priorConversation = conversation.map(({ role, text }) => ({ role, text }));
    remember(info, 'user', info.goal);
    const task = { info, instantKind, keepDrawing, controller: new AbortController(), spoken: '', actions: [] };
    active = task;
    clearTimeout(idleTimer);
    broadcastEvent({ type: 'status', ...snapshot() });
    void run(task, priorConversation, initialFrame);
    return { ok: true, taskId: info.id, ...snapshot() };
  }

  async function stopTask(reason = 'manual') {
    takePrefetch();
    const task = active;
    testing?.abort(reason);
    task?.controller.abort(reason);
    // A completed drawing may still be waiting for the native helper to release inputs.
    if (task?.finished && (task.drewSomething || task.keepDrawing)) await resetOverlay();
    if (task) await finish(task);
    else await Promise.all([resetOverlay(), cancelInputs()]);
    return { ok: true, running: false };
  }

  function onInterrupt(event) {
    if (event.kind === 'escape') void stopTask('escape');
  }
  nativeBridge.on('interrupt', onInterrupt);

  async function activeBounds() {
    const displays = await hooks.getDisplays?.() || [];
    let display = displays.find((d) => d.active);
    if (!display && displays.length > 1 && nativeBridge.isAvailable()) {
      const point = await nativeBridge.cursor().catch(() => null);
      display = displays.find((d) => containsPoint(d.bounds || d, point));
    }
    display ||= displays.find((d) => d.primary) || displays[0];
    return display?.bounds || display;
  }

  async function testCursor({ x, y, click = false, label } = {}) {
    checkIdle();
    takePrefetch();
    cancelOverlayCleanup();
    testing = new AbortController();
    const { signal } = testing;
    try {
      await hooks.ensureOverlays?.();
      signal.throwIfAborted();
      broadcastOverlay({ type: 'clear', hideCursor: true });
      if (x == null && y == null) {
        const b = await activeBounds();
        if (!b) throw new Error('No active display');
        x = b.x + b.width / 2;
        y = b.y + b.height / 2;
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid cursor position');
      signal.throwIfAborted();
      broadcastOverlay({ type: 'cursor_move', x, y, label, state: 'working', durationMs: GLIDE_MS });
      await delay(GLIDE_MS, undefined, { signal });
      if (click === true) {
        broadcastOverlay({ type: 'cursor_click', x, y, label, durationMs: 0 });
        const result = await nativeBridge.click({ x, y, button: 'left', count: 1, restoreCursor: config.restoreCursor });
        if (result?.ok === false) throw new Error(result.error || 'Test click failed');
      }
      if (!signal.aborted) {
        broadcastOverlay({ type: 'cursor_state', state: 'idle', label });
        scheduleOverlayCleanup();
      }
      return { ok: true, x, y, clicked: click === true };
    } catch (error) {
      if (!signal.aborted) await resetOverlay();
      throw error;
    } finally {
      testing = null;
    }
  }

  async function shutdown() {
    if (closed) return;
    closed = true;
    nativeBridge.off('interrupt', onInterrupt);
    await stopTask('shutdown');
    await stopScreenWatch();
    await nativeBridge.stop();
    for (const pool of [clients, overlays]) {
      for (const res of pool) res.end();
      pool.clear();
    }
  }

  return {
    configure, addEventClient, addOverlayClient, broadcastOverlay, broadcastEvent,
    getStatus, setConfig, prefetchScreen, startTask, stopTask, testCursor, clearHistory, clearOverlay, shutdown,
  };
}

export const desktopAgent = createDesktopAgent();
