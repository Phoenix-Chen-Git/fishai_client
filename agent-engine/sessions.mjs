import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function sessionFile(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid Work session ID');
  return path.resolve(process.env.APP_DATA_DIR || path.join(ROOT, 'data'), 'work-sessions', id + '.json');
}

export async function loadSession(id, { signal, convId } = {}) {
  const file = sessionFile(id);
  try {
    const saved = JSON.parse(await readFile(file, { encoding: 'utf8', signal }));
    if (saved.convId && convId && saved.convId !== convId) throw new Error('Session belongs to another conversation');
    if (!Array.isArray(saved.messages)) throw new Error('Invalid Work session history');
    return saved.messages;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// A reference is enough for a later Read. Never mutate the live blocks used by the model.
function forStorage(messages) {
  const paths = new Map();
  function replaceMedia(block, toolId) {
    if (block.type === 'tool_use' && block.input?.file_path) paths.set(block.id, block.input.file_path);
    if (block.type === 'tool_result' && Array.isArray(block.content)) {
      return { ...block, content: block.content.map(part => replaceMedia(part, block.tool_use_id)) };
    }
    if (['image', 'document'].includes(block.type) && block.source?.type === 'base64') {
      const label = paths.get(toolId) || block.title || 'upload';
      const mime = block.source.media_type || block.type;
      return { type: 'text', text: `[Previous ${block.type}: ${label} (${mime}). ${paths.has(toolId) ? 'Use Read to inspect again.' : 'Ask for a new upload if needed.'}]` };
    }
    return block;
  }
  return messages.map(m => Array.isArray(m.content)
    ? { ...m, content: m.content.map(b => replaceMedia(b)) }
    : m);
}

// Count user requests, not individual API rounds. Never separate a tool call from its result.
export function compactHistory(messages, keepTurns = 2, { automatic = false } = {}) {
  let boundary = messages.length;
  for (let i = messages.length - 1; i >= 0 && keepTurns > 0; i--) {
    const m = messages[i];
    if (m.role !== 'user' || m.content?.[0]?.type === 'tool_result') continue;
    boundary = i;
    keepTurns--;
  }
  if (automatic) {
    // Check text without serializing the current turn's binary payloads. For
    // a single long investigation, protect at least its two latest batches.
    let size = 0;
    let batches = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      const content = messages[i].content;
      if (!Array.isArray(content)) { size += content.length; continue; }
      if (content[0]?.type === 'tool_result' && ++batches === 2) boundary = Math.max(boundary, i);
      for (const block of content) {
        if (block.type === 'text') size += block.text.length;
        if (block.type !== 'tool_result') continue;
        size += typeof block.content === 'string' ? block.content.length
          : block.content.reduce((n, part) => n + (part.text?.length || 0), 0);
      }
    }
    if (size <= 240000) return messages;
  }
  const shorten = text => text.length <= 1200 ? text : text.slice(0, 900) + '\n[… earlier output shortened …]\n' + text.slice(-220);
  return messages.map((m, i) => {
    if (i >= boundary || m.role !== 'user' || !Array.isArray(m.content)) return m;
    return { ...m, content: m.content.map(block => {
      if (block.type !== 'tool_result') return block;
      const content = typeof block.content === 'string' ? shorten(block.content)
        : block.content.map(part => part.type === 'text' ? { ...part, text: shorten(part.text) } : part);
      return { ...block, content };
    }) };
  });
}

export async function saveSession(id, messages, { convId, signal } = {}) {
  const file = sessionFile(id);
  const tmp = file + '.' + randomUUID() + '.tmp';
  signal?.throwIfAborted();
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    const json = JSON.stringify({ sessionId: id, convId, messages: forStorage(messages) });
    await writeFile(tmp, json, { mode: 0o600, flag: 'wx', signal });
    signal?.throwIfAborted();
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
