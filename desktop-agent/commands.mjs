// Grid endpoints are display edges. Only zero-based pixels need a half-pixel offset.
export function mapNormToGlobal(nx, ny, { origin, displaySize }) {
  return {
    x: origin.x + (nx / 1000) * displaySize.width,
    y: origin.y + (ny / 1000) * displaySize.height,
  };
}

export function mapShotToGlobal(px, py, frame) {
  if (frame.coordSpace === 'norm1000') return mapNormToGlobal(px, py, frame);
  const { origin, displaySize, shotSize } = frame;
  return {
    x: origin.x + (px + 0.5) * displaySize.width / shotSize.width,
    y: origin.y + (py + 0.5) * displaySize.height / shotSize.height,
  };
}

// Both helpers publish norm1000 rectangles. Convert once here for mouse
// fallbacks and overlays, preserving any explicitly global coordinates.
export function axControls(snapshot, frame) {
  const elements = snapshot?.elements ?? snapshot?.items;
  if (snapshot?.ok === false || !Array.isArray(elements)) return [];
  const controls = [];
  const displayId = frame?.displayId;
  if (displayId != null && snapshot.displayId != null && String(displayId) !== String(snapshot.displayId)) return [];
  for (const el of elements) {
    const id = Number(el?.elementId ?? el?.id);
    if (!Number.isSafeInteger(id) || id < 0 || el.hidden || el.enabled === false || el.disabled) continue;
    if (displayId != null && el.displayId != null && String(el.displayId) !== String(displayId)) continue;
    const rect = el.bounds ?? el.rect ?? el.frame ?? el;
    let w = rect.width ?? rect.w ?? 0, h = rect.height ?? rect.h ?? 0;
    let cx = el.cx ?? el.center?.x ?? (rect.x + w / 2);
    let cy = el.cy ?? el.center?.y ?? (rect.y + h / 2);
    if (![cx, cy, w, h].every(Number.isFinite) || w < 0 || h < 0) continue;
    if (frame) {
      const { origin, displaySize } = frame;
      if (snapshot.coordSpace === 'norm1000' ||
          (!snapshot.coordSpace && rect === el && cx >= 0 && cy >= 0 && frame.coordSpace === 'norm1000')) {
        ({ x: cx, y: cy } = mapNormToGlobal(cx, cy, frame));
        w = w * displaySize.width / 1000;
        h = h * displaySize.height / 1000;
      }
      if (cx < origin.x || cy < origin.y ||
          cx >= origin.x + displaySize.width || cy >= origin.y + displaySize.height) continue;
    }
    const canPress = el.canPress ?? el.pressable ?? el.supportsPress ??
      (Array.isArray(el.actions) && el.actions.some(a => /^(?:AXPress|press|invoke)$/i.test(a)));
    const label = String(el.label || el.name || el.title || '').replace(/\s+/g, ' ').trim();
    controls.push({ id, role: String(el.role || '').replace(/\s+/g, ' '), label, canPress, cx, cy, w, h });
  }
  return controls;
}

export function splitUtf16Units(text, maxUnits = 20) {
  if (!Number.isSafeInteger(maxUnits) || maxUnits < 1) throw new RangeError('Invalid UTF-16 chunk size');
  const chunks = [];
  let chunk = '';
  // String iteration yields whole code points, but .length counts UTF-16 units.
  for (const char of text) {
    if (char.length > maxUnits) throw new RangeError('A surrogate pair requires two UTF-16 units');
    if (chunk.length + char.length > maxUnits) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

const coordinates = new Map([
  ['move', ['x', 'y']], ['click', ['x', 'y']], ['double', ['x', 'y']],
  ['drag', ['x1', 'y1', 'x2', 'y2']], ['scroll', ['x', 'y', 'dx', 'dy']],
  ['point', ['x', 'y']], ['circle', ['x', 'y', 'r']], ['arrow', ['x1', 'y1', 'x2', 'y2']],
  ['box', ['x', 'y', 'w', 'h']], ['highlight', ['x', 'y', 'w', 'h']],
  ['text', ['x', 'y']], ['inspect', ['x', 'y', 'w', 'h']],
]);
const labeled = new Set(['point', 'circle', 'arrow', 'box', 'highlight', 'pen', 'fill']);
const decimal = /^\d+(?:\.\d+)?$/;
const colorToken = /^(?:#(?:[\da-f]{3}|[\da-f]{6})|blue|pink|red|orange|yellow|green|teal|cyan|purple|magenta|brown|white|black|gray)$/i;
const keyName = /^[a-z0-9_.,/;'\x60=\\\[\]-]+$/i;

function isDecimal(token) {
  return decimal.test(token) && Number(token) <= Number.MAX_SAFE_INTEGER;
}

function parseStyle(command, args) {
  for (const token of args) {
    if (!command.color && colorToken.test(token)) {
      command.color = token;
      continue;
    }
    // A bare width is unambiguous only once a color has ended the point list.
    let width = token;
    if (token.startsWith('w=')) width = token.slice(2);
    else if (token.endsWith('px')) width = token.slice(0, -2);
    else if (!command.color) return false;
    if (command.width !== undefined || !isDecimal(width)) return false;
    command.width = Math.max(1, Math.min(24, Number(width)));
  }
  return true;
}

export function parseCommandLine(rawLine) {
  const raw = rawLine.trim();
  if (!raw || raw.startsWith('//') || raw.startsWith('```')) return null;
  const invalid = (error) => ({ invalid: true, raw, error });
  if (/[\r\n]/.test(raw)) return invalid('Expected one command per line');

  let head = raw, text;
  const quote = raw.indexOf('"');
  if (quote !== -1) {
    const literal = raw.slice(quote);
    if (!/\s/.test(raw[quote - 1]) || !/^"(?:[^"\\\x00-\x1f]|\\["\\nt])*"$/.test(literal)) {
      return invalid('Expected a double-quoted string with valid escapes');
    }
    text = JSON.parse(literal);
    head = raw.slice(0, quote).trimEnd();
  }

  const [verb, ...args] = head.split(/\s+/);
  const op = verb === 'stroke' || verb === 'draw' ? 'pen' : verb;
  const badArgs = () => invalid('Invalid arguments for ' + op);
  if (op === 'done' || op === 'say') {
    if (text !== undefined && !args.length) return { op, raw, text };
    const rest = raw.slice(verb.length).trim();
    if (op === 'done') return { op, raw, text: rest };
    return rest ? { op, raw, text: rest } : badArgs();
  }
  const command = { op: op === 'double' ? 'click' : op, raw };
  if (['click', 'bg_click', 'type', 'point', 'circle', 'box'].includes(op) && /^#\d+$/.test(args[0])) {
    command.elementId = Number(args.shift().slice(1));
    if (!Number.isSafeInteger(command.elementId)) return badArgs();
  }
  if (op === 'bg_click') {
    return command.elementId != null && !args.length && text === undefined ? command : badArgs();
  }
  if (op === 'type' || op === 'answer') {
    return text !== undefined && !args.length ? { ...command, text } : badArgs();
  }
  if (text !== undefined && op !== 'text' && !labeled.has(op)) return badArgs();
  if (op === 'clear') return args.length ? badArgs() : { op, raw };
  if (op === 'wait') {
    const ms = Number(args[0]);
    return args.length === 1 && /^\d+$/.test(args[0]) && ms <= 2147483647 ? { op, raw, ms } : badArgs();
  }
  if (op === 'press' || op === 'hold' || op === 'release') {
    if (args.length !== 1) return badArgs();
    const keys = args[0].toLowerCase().split('+');
    if (!keys.every((key) => keyName.test(key))) return badArgs();
    if (op === 'press') return keys.includes('mouse') ? badArgs() : { op, raw, keys };
    return keys.length === 1 ? { op, raw, key: keys[0] } : badArgs();
  }

  if (op === 'pen' || op === 'fill') {
    const points = [];
    while (isDecimal(args[0])) {
      if (points.length === 64 || !isDecimal(args[1])) return badArgs();
      points.push({ x: Number(args.shift()), y: Number(args.shift()) });
    }
    if (points.length < (op === 'fill' ? 3 : 2)) return badArgs();
    command.points = points;
  } else if (command.elementId == null) {
    const fields = coordinates.get(op);
    if (!fields) {
      // If the model replies in plain natural language (e.g. "不客气！"), treat it as `done` instead of crashing!
      if (/[^\x00-\x7f]/.test(verb)) return { op: 'done', raw, text: raw };
      return invalid('Unknown command: ' + op);
    }
    for (const field of fields) {
      const arg = args.shift();
      if (field === 'dx' || field === 'dy') {
        if (!/^[+-]?\d+$/.test(arg) || !Number.isSafeInteger(Number(arg))) return badArgs();
      } else if (!isDecimal(arg)) return badArgs();
      command[field] = Number(arg);
    }
  }
  if (op === 'inspect') {
    const { x, y, w, h } = command;
    if (w <= 0 || h <= 0 || x + w > 1000 || y + h > 1000) return badArgs();
  }
  if (op === 'text') {
    if (text === undefined) return badArgs();
    if (colorToken.test(args[0])) command.color = args.shift();
    if (args.length) {
      if (args.length !== 1 || !isDecimal(args[0]) || Number(args[0]) <= 0) return badArgs();
      command.size = Number(args[0]);
    }
    return { ...command, text };
  }
  if (labeled.has(op)) {
    if (text !== undefined) command.label = text;
    return parseStyle(command, args) ? command : badArgs();
  }
  if (command.op === 'click') {
    command.button = op === 'click' && ['left', 'right', 'middle'].includes(args[0]) ? args.shift() : 'left';
    command.count = op === 'double' ? 2 : 1;
    if (op === 'click' && /^x[123]$/.test(args[0])) command.count = Number(args.shift()[1]);
  }
  return args.length ? badArgs() : command;
}

// push and finish return the commands from that call. A consumer may also
// subscribe to them synchronously so it can queue work as lines arrive.
export class StreamLineParser {
  constructor(onCommand) {
    this.onCommand = onCommand;
    this.buffer = '';
    this.halted = false;
  }

  push(delta) {
    if (this.halted) return [];
    this.buffer += delta;
    const commands = [];
    let newline;
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const command = parseCommandLine(this.buffer.slice(0, newline));
      this.buffer = this.buffer.slice(newline + 1);
      if (!command) continue;
      if (command.invalid || command.op === 'done' || command.op === 'inspect') {
        this.halted = true;
        this.buffer = '';
      }
      commands.push(command);
      this.onCommand?.(command);
      if (this.halted) break;
    }
    return commands;
  }

  finish(cleanEof = true) {
    const commands = cleanEof && this.buffer ? this.push('\n') : [];
    this.halted = true;
    this.buffer = '';
    return commands;
  }
}
