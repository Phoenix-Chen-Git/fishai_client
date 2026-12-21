import { animations, STATIC_FISH_SVG, FISH_BLUE } from './fish-sprite.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const finite = Number.isFinite;
const valid = p => finite(p?.x) && finite(p?.y);
const palette = {
  blue: FISH_BLUE, pink: '#f472b6', red: '#ef4444', orange: '#f97316', yellow: '#facc15',
  green: '#22c55e', teal: '#14b8a6', cyan: '#06b6d4', purple: '#a855f7', magenta: '#ec4899',
  brown: '#92400e', white: '#ffffff', black: '#1e293b', gray: '#64748b',
};

function inkColor(value, fallback) {
  const key = String(value || '').trim().toLowerCase();
  if (/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/.test(key)) return key;
  return Object.hasOwn(palette, key) ? palette[key] : fallback;
}

function svgNode(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// Same uniform Catmull-Rom spline as overlay.html, wrapping tangents at closed seams.
function smoothSvgPath(pts, closed = false) {
  const n = pts.length;
  if (n < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  if (n === 2) return `${d} L ${pts[1].x} ${pts[1].y}`;
  const point = i => pts[closed ? (i + n) % n : clamp(i, 0, n - 1)];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = point(i - 1), b = point(i), c = point(i + 1), next = point(i + 2);
    d += ` C ${b.x + (c.x - a.x) / 6} ${b.y + (c.y - a.y) / 6}` +
      ` ${c.x - (next.x - b.x) / 6} ${c.y - (next.y - b.y) / 6} ${c.x} ${c.y}`;
  }
  return closed ? d + ' Z' : d;
}

function arrowPath(points, width) {
  const tip = points.at(-1), prev = points.at(-2);
  const dx = tip.x - prev.x, dy = tip.y - prev.y;
  const len = Math.hypot(dx, dy);
  if (!len) return '';
  const scale = Math.min(len * .48, Math.max(10, width * 4.5)) / len;
  const u = dx * scale, v = dy * scale;
  // Trace both wings last so the arrowhead never appears ahead of the pen.
  return smoothSvgPath(points) + ` l ${-u + v / 2} ${-v - u / 2}` +
    ` L ${tip.x} ${tip.y} l ${-u - v / 2} ${-v + u / 2}`;
}

function geometry(a, sx, sy) {
  const op = a.op || a.type;
  const map = (x, y) => ({ x: x * sx, y: y * sy });
  let anchor = map(a.x ?? a.x1 ?? a.cx, a.y ?? a.y1 ?? a.cy);
  const end = map(a.x2, a.y2);
  const pts = Array.isArray(a.points) ? a.points.map(p => map(p?.x ?? p?.[0], p?.y ?? p?.[1])) : [];
  if (!pts.every(valid) || (!valid(anchor) && pts.length < 2)) return;
  const { x, y } = anchor;
  let width = clamp(Number(a.strokeWidth ?? a.width) || (op === 'pen' ? 3 : 2.5), .5, 64);
  let d;
  switch (op) {
    case 'point':
    case 'text':
      if (!valid(anchor)) return;
      break;
    case 'pen':
    case 'fill': {
      const closed = op === 'fill' || Boolean(a.closed && pts.length > 2);
      if (closed && pts.length && pts[0].x === pts.at(-1).x && pts[0].y === pts.at(-1).y) pts.pop();
      if (pts.length < (closed ? 3 : 2)) return;
      anchor = pts[Math.floor(pts.length / 2)];
      d = smoothSvgPath(pts, closed);
      break;
    }
    case 'circle': {
      const r = (a.r ?? a.radius ?? 48) * Math.min(sx, sy);
      const rx = a.rx != null ? a.rx * sx : a.w != null ? a.w * sx / 2 : r;
      const ry = a.ry != null ? a.ry * sy : a.h != null ? a.h * sy / 2 : r;
      if (!valid(anchor) || !(rx > 0 && ry > 0 && finite(rx + ry))) return;
      // A very small, deterministic wobble keeps the loop organic across resizes.
      d = smoothSvgPath(Array.from({ length: 22 }, (_, i) => {
        const t = Math.PI * (i / 11 - .66);
        const k = 1 + .017 * Math.cos(t * 3) + .009 * Math.sin(t * 5);
        return { x: x + rx * k * Math.cos(t), y: y + ry * k * Math.sin(t) };
      }), true);
      break;
    }
    case 'arrow':
      if (pts.length < 2) {
        if (!valid(anchor) || !valid(end)) return;
        pts.push(anchor);
        if (finite(a.cx) && finite(a.cy)) pts.push(map(a.cx, a.cy));
        pts.push(end);
      }
      anchor = pts.at(-1);
      d = arrowPath(pts, width);
      if (!d) return;
      break;
    case 'box':
    case 'highlight': {
      if (op === 'highlight' && pts.length >= 2) {
        anchor = pts[Math.floor(pts.length / 2)];
        d = smoothSvgPath(pts);
        width = clamp(Number(a.strokeWidth ?? a.width) || 22, 2, 120);
        break;
      }
      const w = a.w != null ? a.w * sx : end.x - x;
      const h = a.h != null ? a.h * sy : end.y - y;
      if (!finite(w + h) || !w) return;
      if (op === 'highlight') {
        // Inset the centreline so the rounded caps stay inside the supplied bounds.
        width = Math.min(Math.abs(w), Math.abs(h) || 22);
        const mx = x + w / 2, my = y + h / 2;
        const dx = (Math.abs(w) - width) / 2, dy = Math.max(0, Math.abs(h) - width) / 2;
        d = `M ${mx - dx} ${my - dy} L ${mx + dx} ${my + dy}`;
      } else {
        if (!h) return;
        const r = Math.min(10, Math.abs(w) / 2, Math.abs(h) / 2);
        const l = Math.min(x, x + w), t = Math.min(y, y + h);
        const right = l + Math.abs(w), b = t + Math.abs(h);
        d = `M ${l + r} ${t} H ${right - r} Q ${right} ${t} ${right} ${t + r} V ${b - r}` +
          ` Q ${right} ${b} ${right - r} ${b} H ${l + r} Q ${l} ${b} ${l} ${b - r} V ${t + r} Q ${l} ${t} ${l + r} ${t} Z`;
      }
      break;
    }
    default: return;
  }
  return { op, anchor, d, width };
}

// Drive the fish from WAAPI's eased time, including when a background tab resumes.
async function follow(animation, signal, paint) {
  let frame;
  const cancel = () => animation.cancel();
  const tick = () => {
    paint(animation.effect.getComputedTiming().progress ?? 0);
    frame = requestAnimationFrame(tick);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (paint) tick();
    await animation.finished;
    paint?.(1);
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancelAnimationFrame(frame);
    animation.cancel();
  }
}

export class CanvasPenOverlay {
  constructor({ container, svg, notesEl, cursorEl }) {
    Object.assign(this, { container, svg, notesEl, cursorEl });
    this.marks = new Set();
    this.sprite = document.createElement('div');
    this.sprite.className = 'pen-fish';
    this.sprite.innerHTML = STATIC_FISH_SVG;
    cursorEl.replaceChildren(this.sprite);
    cursorEl.hidden = true;
    this.resize = new ResizeObserver(() => {
      for (const mark of this.marks) this.layout(mark);
      if (this.position) this.paint(this.position, this.heading);
    });
    this.resize.observe(container);
    this.setUserDrawEnabled(false);
  }

  get sx() { return this.container.clientWidth / 1000 || 1; }
  get sy() { return this.container.clientHeight / 1000 || 1; }

  layout(mark, shape = geometry(mark.action, this.sx, this.sy)) {
    if (!shape) return;
    const { op, d, width, anchor } = shape;
    const { node, note } = mark;
    mark.anchor = anchor;
    if (d) {
      node.setAttribute('d', d);
      node.setAttribute('stroke-width', width);
      mark.length = null;
    } else if (node) {
      node.setAttribute('cx', anchor.x);
      node.setAttribute('cy', anchor.y);
    }
    if (note) {
      const w = note.offsetWidth, h = note.offsetHeight;
      const maxX = this.container.clientWidth - w - 6;
      const maxY = this.container.clientHeight - h - 6;
      let { x, y } = anchor;
      if (op === 'text' && mark.action.nodeId) {
        const placement = mark.action.placement || 'above';
        if (placement === 'left') x -= w;
        else if (placement !== 'right') x -= w / 2;
        if (placement === 'above') y -= h;
        else if (placement !== 'below') y -= h / 2;
      } else if (op !== 'text') {
        x += x + 16 < maxX ? 16 : -w - 16;
        y += y > h + 18 ? -h - 12 : 14;
      }
      note.style.transform = `translate(${clamp(x, 0, maxX)}px,${clamp(y, 0, maxY)}px)`;
    }
  }

  addMark(action, pending = false) {
    const shape = geometry(action, this.sx, this.sy);
    if (!shape) return;
    const { op } = shape;
    const color = inkColor(action.color, op === 'highlight' ? '#facc15' : FISH_BLUE);
    const label = String(action.text || action.label || '').trim();
    const mark = { action, op };
    if (op === 'text' && !label) return;
    if (op !== 'text') {
      const node = mark.node = op === 'point'
        ? svgNode('circle', { r: 4.5, fill: color, stroke: 'white', 'stroke-width': 1.5 })
        : svgNode('path', {
          stroke: color, fill: op === 'fill' ? color : 'none', 'fill-opacity': .23,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 1,
        });
      if (finite(action.opacity) || op === 'highlight') node.setAttribute('opacity', action.opacity ?? .29);
      if (pending) node.style.visibility = 'hidden';
      this.svg.append(node);
    }
    if (label) {
      const note = mark.note = document.createElement('span');
      note.className = op === 'text' ? 'ink-text' : 'ink-label';
      note.textContent = label;
      if (op === 'text') {
        note.style.color = color;
        if (finite(action.opacity)) note.style.opacity = action.opacity;
        note.style.fontSize = clamp(Number(action.size ?? action.fontSize) || 21, 10, 96) + 'px';
      }
      if (pending) note.style.visibility = 'hidden';
      this.notesEl.append(note);
    }
    this.marks.add(mark);
    this.layout(mark, shape);
    return mark;
  }

  removeMark(mark) {
    mark.node?.remove();
    mark.note?.remove();
    this.marks.delete(mark);
  }

  swim() {
    clearTimeout(this.hideTimer);
    this.cursorEl.hidden = false;
    if (this.swimming) return;
    const { svg, frameCount, speed } = animations.writing;
    this.sprite.innerHTML = svg;
    this.swimming = this.sprite.firstElementChild.animate(
      [{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }],
      { duration: frameCount * speed, easing: `steps(${frameCount})`, iterations: Infinity },
    );
  }

  paint(p, angle) {
    this.position = p; // Keep the pen tip normalized even while its canvas resizes.
    this.heading = angle;
    this.cursorEl.style.transform = `translate3d(${p.x * this.sx}px,${p.y * this.sy}px,0)`;
    this.sprite.style.transform = `rotate(${angle}rad) translateX(-18px) scaleY(${Math.cos(angle) < 0 ? -1 : 1})`;
  }

  hideCursor() {
    clearTimeout(this.hideTimer);
    this.swimming?.cancel();
    this.swimming = null;
    this.sprite.innerHTML = STATIC_FISH_SVG;
    this.cursorEl.hidden = true;
    this.position = null;
  }

  async glide(target, signal) {
    const to = { x: target.x / this.sx, y: target.y / this.sy };
    const from = this.position || { x: clamp(to.x - 84, 0, 1000), y: clamp(to.y + 45, 0, 1000) };
    const dx = to.x - from.x, dy = to.y - from.y;
    const distance = Math.hypot(dx * this.sx, dy * this.sy);
    const bend = Math.min(36 / (distance || 1), .13);
    const bx = dy * this.sy / this.sx * bend, by = -dx * this.sx / this.sy * bend;
    const flight = this.cursorEl.animate([{ opacity: this.position ? 1 : 0 }, { opacity: 1 }], {
      duration: clamp(distance * .5, 90, 360), easing: 'ease-in-out',
    });
    await follow(flight, signal, t => {
      const arc = 3 * t * (1 - t), slope = 3 * (1 - 2 * t);
      const p = { x: from.x + dx * t + bx * arc, y: from.y + dy * t + by * arc };
      this.paint(p, Math.atan2((dy + by * slope) * this.sy, (dx + bx * slope) * this.sx));
    });
  }

  async reveal(mark, signal) {
    const { node, note, op, action } = mark;
    const path = node?.localName === 'path' ? node : null;
    this.swim();
    await this.glide(path ? path.getPointAtLength(0) : mark.anchor, signal);
    if (signal.aborted) return;
    if (node) node.style.visibility = '';
    if (path) {
      // pathLength=1 keeps the same fraction revealed if ResizeObserver rebuilds d.
      mark.length = path.getTotalLength();
      const duration = clamp(Number(action.durationMs) || mark.length * .8, 190, 1500);
      const ink = path.animate([
        { strokeDashoffset: '1', fillOpacity: 0 }, { strokeDashoffset: '0', fillOpacity: .23 },
      ], { duration, easing: 'cubic-bezier(.28,.08,.2,1)', fill: 'both' });
      path.style.strokeDasharray = '1';
      let previous = path.getPointAtLength(0);
      await follow(ink, signal, t => {
        mark.length ??= path.getTotalLength();
        const p = path.getPointAtLength(t * mark.length);
        const dx = p.x - previous.x, dy = p.y - previous.y;
        this.paint({ x: p.x / this.sx, y: p.y / this.sy }, dx || dy ? Math.atan2(dy, dx) : this.heading);
        previous = p;
      });
      path.style.strokeDasharray = '';
    }
    if (signal.aborted) return;
    if (note) note.style.visibility = '';
    if (op === 'point') {
      const ring = node.cloneNode();
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', node.getAttribute('fill'));
      ring.style.cssText = 'transform-box:fill-box;transform-origin:center;vector-effect:non-scaling-stroke';
      this.svg.append(ring);
      try {
        await follow(ring.animate([{ transform: 'scale(1)', opacity: .8 }, { transform: 'scale(5)', opacity: 0 }],
          { duration: 420, easing: 'ease-out' }), signal);
      } finally { ring.remove(); }
    }
  }

  erase() {
    this.cancelSketch();
    this.marks.clear();
    this.svg.replaceChildren();
    this.notesEl.replaceChildren();
    this.hideCursor();
  }

  clearMarks() {
    this.playback?.abort();
    this.erase();
  }

  async playActions(actions, { clearBefore = false, signal, animate = true } = {}) {
    if (signal?.aborted) return;
    this.playback?.abort();
    if (clearBefore) this.erase();
    const run = this.playback = new AbortController();
    const stop = () => run.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const moving = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    let pending;
    try {
      for (const action of actions || []) {
        if (run.signal.aborted) break;
        if (!action) continue;
        if ((action.op || action.type) === 'clear') { this.erase(); continue; }
        pending = this.addMark(action, moving);
        if (pending && moving) await this.reveal(pending, run.signal);
        if (run.signal.aborted) break;
        pending = null;
      }
    } finally {
      signal?.removeEventListener('abort', stop);
      if (pending) this.removeMark(pending);
      if (this.playback === run) {
        this.playback = null;
        if (run.signal.aborted) this.hideCursor();
        else if (this.swimming) this.hideTimer = setTimeout(() => this.hideCursor(), 800);
      }
    }
  }

  cancelSketch() {
    const draft = this.draft;
    if (!draft) return;
    this.draft = null;
    cancelAnimationFrame(draft.frame);
    if (this.container.hasPointerCapture(draft.id)) this.container.releasePointerCapture(draft.id);
    this.removeMark(draft.mark);
  }

  setUserDrawEnabled(enabled, onSketchComplete) {
    this.cancelSketch();
    this.capture?.abort();
    const el = this.container;
    el.style.pointerEvents = enabled ? 'auto' : 'none';
    el.style.touchAction = enabled ? 'none' : '';
    el.style.cursor = enabled ? 'crosshair' : '';
    if (!enabled) return;
    this.capture = new AbortController();
    const listen = (type, fn) => el.addEventListener(type, fn, { signal: this.capture.signal });
    const sample = (e, rect) => ({
      x: clamp((e.clientX - rect.left) * 1000 / rect.width, 0, 1000),
      y: clamp((e.clientY - rect.top) * 1000 / rect.height, 0, 1000),
    });
    listen('pointerdown', e => {
      if (this.draft || e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const p = sample(e, el.getBoundingClientRect());
      const mark = this.addMark({ op: 'point', ...p });
      this.draft = { id: e.pointerId, mark, points: [p], minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
    });
    const append = e => {
      const draft = this.draft;
      const rect = el.getBoundingClientRect();
      const batch = e.getCoalescedEvents?.();
      for (const ev of batch?.length ? batch : [e]) {
        const p = sample(ev, rect), last = draft.points.at(-1);
        if (Math.hypot((p.x - last.x) * this.sx, (p.y - last.y) * this.sy) < 1.5) continue;
        draft.minX = Math.min(draft.minX, p.x);
        draft.minY = Math.min(draft.minY, p.y);
        draft.maxX = Math.max(draft.maxX, p.x);
        draft.maxY = Math.max(draft.maxY, p.y);
        // Bound work for long strokes without losing their original extent.
        if (draft.points.length >= 1024) draft.points = draft.points.filter((_, i) => !(i % 2));
        draft.points.push(p);
      }
    };
    const render = draft => {
      draft.frame = 0;
      if (draft.points.length < 2) return;
      if (draft.mark.op === 'point') {
        this.removeMark(draft.mark);
        draft.mark = this.addMark({ op: 'pen', points: draft.points, width: 2.7 });
      } else {
        draft.mark.action.points = draft.points;
        this.layout(draft.mark);
      }
    };
    listen('pointermove', e => {
      const draft = this.draft;
      if (draft?.id !== e.pointerId) return;
      append(e);
      if (!draft.frame) draft.frame = requestAnimationFrame(() => render(draft));
    });
    listen('pointerup', e => {
      const draft = this.draft;
      if (draft?.id !== e.pointerId) return;
      append(e);
      cancelAnimationFrame(draft.frame);
      render(draft);
      this.draft = null;
      const { minX, minY, maxX, maxY, points } = draft;
      const bounds = { x: Math.round(minX), y: Math.round(minY), w: Math.round(maxX - minX), h: Math.round(maxY - minY) };
      // Keep the full resolution stroke on screen, and a compact trace for the model.
      const count = Math.min(128, points.length);
      const trace = Array.from({ length: count }, (_, i) => {
        const p = points[Math.round(i * (points.length - 1) / Math.max(1, count - 1))];
        return [Math.round(p.x), Math.round(p.y)];
      });
      onSketchComplete?.({ bounds, points: trace });
    });
    listen('lostpointercapture', e => { if (this.draft?.id === e.pointerId) this.cancelSketch(); });
    listen('pointercancel', e => { if (this.draft?.id === e.pointerId) this.cancelSketch(); });
  }
}
