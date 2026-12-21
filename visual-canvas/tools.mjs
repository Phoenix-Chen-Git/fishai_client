const string = { type: 'string' };
const mode = { type: 'string', enum: ['2d', '3d'] };
const summary = { type: 'string', description: 'Optional short visual label in the user’s language.' };
const coordinate = { type: 'number', minimum: 0, maximum: 1000 };
const types = ['pen', 'point', 'circle', 'box', 'arrow', 'highlight', 'fill', 'text', 'clear'];
const placements = ['above', 'below', 'right', 'left', 'center'];

const actionSchema = {
  type: 'object',
  required: ['type'],
  properties: {
    type: { type: 'string', enum: types },
    nodeId: string, fromNodeId: string, toNodeId: string,
    x: coordinate, y: coordinate, w: coordinate, h: coordinate,
    cx: coordinate, cy: coordinate, rx: coordinate, ry: coordinate, r: coordinate,
    x1: coordinate, y1: coordinate, x2: coordinate, y2: coordinate,
    points: {
      type: 'array', description: 'Ordered [x,y] pairs for a freehand pen stroke or filled polygon.',
      items: { type: 'array', items: coordinate, minItems: 2, maxItems: 2 },
    },
    color: string, width: { type: 'number', minimum: 0 },
    opacity: { type: 'number', minimum: 0, maximum: 1 }, closed: { type: 'boolean' },
    text: string, label: string, size: { type: 'number', minimum: 0 },
    placement: { type: 'string', enum: placements },
  },
};

export const VISUAL_CANVAS_TOOLS = [
  {
    name: 'render_artifact',
    description: 'Create or replace the live white canvas with a complete, self-contained interactive HTML5 document. Give each major element a stable data-node and data-label.',
    input_schema: {
      type: 'object', required: ['title', 'mode', 'html'],
      properties: {
        title: string, mode, summary,
        html: { type: 'string', description: 'Complete offline HTML5 document with inline CSS and JavaScript, without markdown fences.' },
      },
    },
  },
  {
    name: 'update_artifact',
    description: 'Change the current artifact. Use liveScript for an instant transient change, patches to save a version, or both. Patches run in order before the live script.',
    input_schema: {
      type: 'object',
      properties: {
        title: string, mode, summary,
        patches: {
          type: 'array', description: 'Exact unique substrings of current HTML, replaced once each. Include enough context to disambiguate.',
          items: {
            type: 'object', required: ['find', 'replace'],
            properties: { find: { type: 'string', minLength: 1 }, replace: string },
          },
        },
        liveScript: { type: 'string', description: 'JavaScript function body executed inside the artifact iframe. No script tags.' },
      },
    },
  },
  {
    name: 'canvas_annotate',
    description: 'Draw on the transparent overlay. Prefer nodeId or arrow fromNodeId/toNodeId. Coordinates are 0..1000 from top left. Point/text use x,y. Circle uses x,y center and rx,ry. Box/highlight use x,y top left and w,h. Arrow uses x1,y1,x2,y2. Pen needs 2+ points, fill needs 3+.',
    input_schema: {
      type: 'object', required: ['actions'],
      properties: { clearBefore: { type: 'boolean' }, actions: { type: 'array', items: actionSchema } },
    },
  },
];

const clamp = (n, max = 1000) => Math.min(max, Math.max(0, n));
const cleanString = (s, max = 120) => typeof s === 'string' ? s.trim().slice(0, max) : '';
const finite = Number.isFinite;

function rectangle(x, y, w, h) {
  if (![x, y, w, h].every(finite)) return null;
  const right = clamp(x + w);
  const bottom = clamp(y + h);
  x = clamp(x);
  y = clamp(y);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

export function normalizeSceneMap(nodes) {
  const result = [];
  const ids = new Set();
  if (!Array.isArray(nodes)) return result;
  for (const node of nodes) {
    const id = cleanString(node?.id);
    if (!id || ids.has(id)) continue;
    const rect = rectangle(node.x, node.y, node.w, node.h);
    if (!rect) continue;
    ids.add(id);
    result.push({ id, label: cleanString(node.label, 160) || id, ...rect });
    if (result.length === 40) break;
  }
  return result;
}

function point(x, y) {
  return finite(x) && finite(y) ? { x: clamp(x), y: clamp(y) } : null;
}

function center(node) {
  return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
}

// Intersect the ray from the center toward the other endpoint with the first rectangle edge.
function boundary(node, start, end) {
  if (!node) return start;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const scale = Math.max(Math.abs(dx) / (node.w / 2), Math.abs(dy) / (node.h / 2));
  return scale ? point(start.x + dx / scale, start.y + dy / scale) : start;
}

function geometry(action, nodes) {
  const node = nodes.get(action.nodeId);
  const at = node ? center(node) : point(action.x ?? action.cx, action.y ?? action.cy);
  switch (action.type) {
    case 'clear':
      return {};
    case 'point':
      return at;
    case 'text': {
      const text = cleanString(action.text || action.label, 240);
      if (!text || !at) return null;
      const placement = placements.includes(action.placement) ? action.placement : 'above';
      if (node) {
        if (placement === 'above') at.y = clamp(node.y - 24);
        if (placement === 'below') at.y = clamp(node.y + node.h + 24);
        if (placement === 'left') at.x = clamp(node.x - 24);
        if (placement === 'right') at.x = clamp(node.x + node.w + 24);
      }
      return { ...at, text, placement };
    }
    case 'circle': {
      if (!at) return null;
      const rx = node ? node.w / 2 + 14 : action.rx ?? action.r ?? 40;
      const ry = node ? node.h / 2 + 14 : action.ry ?? action.r ?? rx;
      if (![rx, ry].every((n) => finite(n) && n > 0)) return null;
      return { ...at, cx: at.x, cy: at.y, rx: clamp(rx), ry: clamp(ry) };
    }
    case 'box':
    case 'highlight':
      return node ? rectangle(node.x - 8, node.y - 8, node.w + 16, node.h + 16)
        : rectangle(action.x, action.y, action.w, action.h);
    case 'arrow': {
      const from = nodes.get(action.fromNodeId);
      const to = nodes.get(action.toNodeId) || node;
      const a = from ? center(from) : point(action.x1, action.y1);
      const b = to ? center(to) : point(action.x2, action.y2);
      if (!a || !b || (a.x === b.x && a.y === b.y)) return null;
      const start = boundary(from, a, b);
      const end = boundary(to, b, a);
      return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
    }
    case 'pen':
    case 'fill': {
      const points = [];
      if (Array.isArray(action.points)) {
        for (const pair of action.points) {
          if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(finite)) continue;
          points.push([clamp(pair[0]), clamp(pair[1])]);
        }
      }
      if (node && action.type === 'fill' && !points.length) {
        const { x, y, w, h } = node;
        points.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
      }
      return points.length >= (action.type === 'pen' ? 2 : 3) ? { points } : null;
    }
  }
}

export function resolveAnnotationActions(actions, sceneMap = []) {
  if (!Array.isArray(actions)) return [];
  const nodes = new Map(normalizeSceneMap(sceneMap).map((node) => [node.id, node]));
  const resolved = [];
  for (const action of actions) {
    if (!types.includes(action?.type)) continue;
    const shape = geometry(action, nodes);
    if (!shape) continue;
    const out = { type: action.type, ...shape };
    for (const key of ['nodeId', 'fromNodeId', 'toNodeId', 'label', 'color']) {
      const value = cleanString(action[key]);
      if (value) out[key] = value;
    }
    if (finite(action.width)) out.width = clamp(action.width);
    if (finite(action.size)) out.size = clamp(action.size);
    if (finite(action.opacity)) out.opacity = clamp(action.opacity, 1);
    if (typeof action.closed === 'boolean') out.closed = action.closed;
    resolved.push(out);
  }
  return resolved;
}
