import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalizeSceneMap } from './tools.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(ROOT, 'data');
const STORE = path.join(DATA_DIR, 'visual-canvases.json');
const now = () => new Date().toISOString();
const sessions = new Map();
let loaded = false;

// Load lazily so an unreadable canvas store cannot prevent the rest of Fish AI from starting.
function loadStore() {
  if (loaded) return;
  try {
    const rows = JSON.parse(fs.readFileSync(STORE, 'utf8'));
    if (!Array.isArray(rows)) throw new Error('Invalid visual canvas store');
    for (const row of rows) {
      if (!row?.id || !Array.isArray(row.versions) || !Array.isArray(row.history)) {
        throw new Error('Invalid visual canvas session');
      }
      sessions.set(row.id, { ...row, history: row.history.slice(-24), sceneMap: normalizeSceneMap(row.sceneMap) });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  loaded = true;
}

export function saveStore() {
  loadStore();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = STORE + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify([...sessions.values()]), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, STORE);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export function listSessions() {
  loadStore();
  return [...sessions.values()].map(({ id, title, mode, activeVersion, versions, html, created_at, updated_at }) => ({
    id, title, mode, activeVersion, versionCount: versions.length, hasArtifact: Boolean(html), created_at, updated_at,
  })).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getSession(id) {
  loadStore();
  return sessions.get(id) ?? null;
}

function blankCanvas() {
  return { html: '', versions: [], activeVersion: 0, history: [], sceneMap: [], lastInteraction: null, annotations: [] };
}

export function createSession({ title, mode } = {}) {
  loadStore();
  const timestamp = now();
  const session = {
    id: randomUUID(),
    title: (typeof title === 'string' && title.trim().slice(0, 120)) || 'Visual Canvas',
    mode: mode === '3d' ? '3d' : '2d',
    ...blankCanvas(), created_at: timestamp, updated_at: timestamp,
  };
  sessions.set(session.id, session);
  try {
    saveStore();
    return session;
  } catch (error) {
    sessions.delete(session.id);
    throw error;
  }
}

export function deleteSession(id) {
  const session = getSession(id);
  if (!session) return false;
  sessions.delete(id);
  try {
    saveStore();
    return true;
  } catch (error) {
    sessions.set(id, session);
    throw error;
  }
}

// Keep stable references for running turns. Callers replace arrays instead of mutating them.
export function updateSession(id, changes) {
  const session = getSession(id);
  if (!session) return null;
  const previous = { ...session };
  Object.assign(session, changes, { updated_at: now() });
  if (changes.history) session.history = changes.history.slice(-24);
  try {
    saveStore();
    return session;
  } catch (error) {
    Object.assign(session, previous);
    throw error;
  }
}

export function resetSession(id) {
  return updateSession(id, blankCanvas());
}

function activate({ version, title, mode, html }) {
  return { activeVersion: version, title, mode, html, sceneMap: [], lastInteraction: null, annotations: [] };
}

export function saveVersion(id, { title, mode, html, summary }) {
  const session = getSession(id);
  if (!session) return null;
  // Switching back to an older version never reuses a version number.
  const version = (session.versions.at(-1)?.version ?? 0) + 1;
  const entry = { version, title, mode, html, summary, created_at: now() };
  updateSession(id, { ...activate(entry), versions: [...session.versions, entry] });
  return entry;
}

export function switchVersion(id, version) {
  const entry = getSession(id)?.versions.find((v) => v.version === version);
  if (!entry) return null;
  updateSession(id, activate(entry));
  return entry;
}

export function setSessionMode(id, mode) {
  if (mode !== '2d' && mode !== '3d') throw new RangeError('Expected mode 2d or 3d');
  return updateSession(id, { mode });
}

export function setSceneMap(id, nodes) {
  const sceneMap = normalizeSceneMap(nodes);
  const session = getSession(id);
  if (!session || JSON.stringify(session.sceneMap) === JSON.stringify(sceneMap)) return session;
  return updateSession(id, { sceneMap });
}

export function normalizeInteraction(value) {
  if (value == null) return null;
  const nodeId = typeof value.nodeId === 'string' && value.nodeId.trim().slice(0, 120);
  if (!nodeId) return null;
  const label = (typeof value.label === 'string' && value.label.trim().slice(0, 160)) || nodeId;
  const interaction = { nodeId, label };
  for (const key of ['x', 'y']) {
    if (Number.isFinite(value[key])) interaction[key] = Math.max(0, Math.min(1000, value[key]));
  }
  return interaction;
}

export function setLastInteraction(id, value) {
  return updateSession(id, { lastInteraction: normalizeInteraction(value) });
}
