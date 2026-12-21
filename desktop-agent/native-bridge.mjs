import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const binaries = { darwin: 'fish-native-mac', win32: 'fish-native-win.exe' };

// Read-only observations and watches are optional on older helper builds.
export async function optionalNative(bridge, method, params) {
  try {
    const reply = await bridge?.[method]?.(params);
    return reply?.ok === false || reply?.fallback || reply?.error ? null : reply;
  } catch {
    return null;
  }
}

export class NativeBridge extends EventEmitter {
  constructor({ onInterrupt } = {}) {
    super();
    if (onInterrupt) this.on('interrupt', onInterrupt);
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.mouse = { held: false, origin: null };
    this.onExit = () => this.child?.kill();
  }

  resolveBinaryPath() {
    const name = binaries[process.platform];
    const candidates = [
      process.env.FISH_NATIVE_BIN,
      name && path.join(process.resourcesPath || '', 'bin', name),
      name && path.join(ROOT, 'resources', 'bin', name),
    ];
    for (const file of candidates) {
      if (!file) continue;
      try {
        if (!fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return path.resolve(file);
      } catch { /* Try the next location. */ }
    }
    return null;
  }

  isAvailable() { return this.resolveBinaryPath() !== null; }

  start() {
    if (this.child) return this.child;
    const binary = this.resolveBinaryPath();
    if (!binary) throw new Error('Fish native helper is unavailable on ' + process.platform);
    const child = spawn(binary, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    // Pending calls have their own timers. An idle helper must not keep a
    // headless host alive after the last window or server closes.
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
    process.once('exit', this.onExit);

    const fail = (error) => {
      if (this.child !== child) return;
      this.disconnect(error);
      child.kill();
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.once('close', (code, signal) => {
      if (this.child === child) this.disconnect(new Error('Fish native helper exited: ' + (signal || code)));
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('error', fail);
    lines.on('line', (line) => {
      if (this.child !== child) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.event === 'interrupt') {
        this.mouse = { held: false, origin: null };
        this.emit('interrupt', message);
        return;
      }
      if (message?.event === 'user_takeover') {
        this.emit('user_takeover', message);
        return;
      }
      this.pending.get(String(message?.id))?.resolve(message);
    });
    return child;
  }

  disconnect(error) {
    this.child = null;
    this.mouse = { held: false, origin: null };
    process.off('exit', this.onExit);
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }

  async call(op, params = {}, timeoutMs = 15000) {
    const child = this.start();
    const id = String(this.nextId++);
    const line = JSON.stringify({ id, op, ...params }) + '\n';
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        timer = setTimeout(() => reject(new Error('Native helper timed out: ' + op)), timeoutMs);
        child.stdin.write(line, (error) => { if (error) reject(error); });
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  doctor() { return this.call('doctor'); }
  screenWatchStart(params = {}) { return this.call('screen_watch_start', params, 2000); }
  screenWatchStop() { return this.call('screen_watch_stop', {}, 1000); }
  screenGrab(params = {}) { return this.call('screen_grab', params, 1500); }
  screenWaitSettle(params = {}) {
    return this.call('screen_wait_settle', params, (params.timeoutMs ?? 700) + 300);
  }
  axTree(params = {}) { return this.call('ax_tree', params, 800); }
  axPress({ snapshotId, elementId }) { return this.call('ax_press', { snapshotId, elementId }); }
  axSetValue({ snapshotId, elementId, text }) { return this.call('ax_set_value', { snapshotId, elementId, text }); }
  takeoverWatch(enabled) { return this.call('takeover_watch', { enabled }, 1000); }
  transcribe({ wavPath, locale = 'zh-CN', timeoutMs = 3500 } = {}) {
    return this.call('transcribe', { wavPath, locale }, timeoutMs);
  }
  cursor() { return this.call('cursor'); }
  async move(x, y, restoreCursor = false) {
    if (!restoreCursor) return this.call('move', { x, y });
    // Unlike click/drag/scroll, native move has no built-in restoration.
    // Defer the return trip until mouse-up when moving a held button.
    const mouse = this.mouse;
    const origin = mouse.origin || await this.cursor();
    if (mouse !== this.mouse) throw new Error('Mouse movement interrupted');
    if (!origin.ok) return origin;
    const result = await this.call('move', { x, y });
    if (!result.ok || mouse !== this.mouse) return result;
    if (!mouse.held) return this.call('move', { x: origin.x, y: origin.y });
    mouse.origin = origin;
    return result;
  }
  click({ x, y, button = 'left', count = 1, restoreCursor = true }) {
    return this.call('click', { x, y, button, count, restoreCursor });
  }
  drag({ x1, y1, x2, y2, durationMs = 350, restoreCursor = true }) {
    return this.call('drag', { x1, y1, x2, y2, durationMs, restoreCursor });
  }
  scroll({ x, y, dx, dy, restoreCursor = true }) {
    return this.call('scroll', { x, y, dx, dy, restoreCursor });
  }
  type(text) { return this.call('type', { text }); }
  press(keys) { return this.call('press', { keys }); }
  async hold(key) {
    const mouse = this.mouse;
    const result = await this.call('hold', { key });
    if (key === 'mouse' && result.ok) mouse.held = true;
    return result;
  }
  async release(key) {
    const mouse = this.mouse;
    const result = await this.call('release', { key });
    if (key === 'mouse' && result.ok && mouse === this.mouse) {
      this.mouse = { held: false, origin: null };
      if (mouse.origin) return this.call('move', { x: mouse.origin.x, y: mouse.origin.y });
    }
    return result;
  }
  cancelAll() {
    this.mouse = { held: false, origin: null };
    return this.child ? this.call('cancel_all', {}, 1500) : Promise.resolve();
  }

  async stop() {
    const child = this.child;
    if (!child) return;
    this.disconnect(new Error('Fish native helper stopped'));
    // Graceful EOF lets the helper release held keys and buttons. Bound the
    // wait in case the helper is blocked inside a native operation.
    const closed = new Promise((resolve) => child.once('close', resolve));
    const timer = setTimeout(() => child.kill('SIGKILL'), 1000);
    child.stdin.end(JSON.stringify({ id: String(this.nextId++), op: 'cancel_all' }) + '\n');
    await closed;
    clearTimeout(timer);
  }
}
