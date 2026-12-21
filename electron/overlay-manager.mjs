import { BrowserWindow, desktopCapturer, screen } from 'electron';

const displayEvents = ['display-added', 'display-removed', 'display-metrics-changed'];

function sameBounds(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export async function getScreenSource(display, thumbnailSize, displays = screen.getAllDisplays()) {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  const exact = sources.find((s) => String(s.display_id) === String(display.id));
  if (exact) return exact;

  // Some platforms omit IDs. Prefer the shape over list order, using the index
  // to disambiguate identical displays or uniformly sized thumbnails.
  const index = displays.findIndex((d) => d.id === display.id);
  const indexed = sources[index];
  const { width, height } = display.bounds;
  const unidentified = sources.filter((s) => s.display_id == null || s.display_id === '');
  const matches = unidentified.filter(({ thumbnail }) => {
    const size = thumbnail?.getSize?.();
    if (!size?.width || !size.height) return false;
    // Allow one pixel of rounding on the shorter axis.
    return Math.abs(size.width * height - size.height * width) <= Math.max(width, height);
  });
  // Never use a source explicitly identified as another display after a disconnect.
  const candidates = matches.length ? matches : unidentified;
  return candidates.includes(indexed) ? indexed : candidates[0];
}

// Serialized into the offscreen renderer. Each capture owns its image and canvas.
async function drawCaptureGrid(source, width, height, quality) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, width, height);

  // Snap a one-pixel stroke to the center of the nearest pixel.
  const at = (size, n) => Math.floor(size * n / 1000) + 0.5;
  function line(x1, y1, x2, y2) {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  function stroke(color) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.beginPath();
  for (let n = 100; n < 1000; n += 100) {
    const x = at(width, n), y = at(height, n);
    line(x, 0, x, height);
    line(0, y, width, y);
  }
  stroke('rgba(37,99,235,0.24)');

  ctx.beginPath();
  for (let n = 50; n < 1000; n += 50) {
    const x = at(width, n), y = at(height, n);
    line(x, 0, x, 5);
    line(0, y, 5, y);
  }
  for (let i = 200; i < 1000; i += 200) {
    for (let j = 200; j < 1000; j += 200) {
      const x = at(width, i), y = at(height, j);
      line(x - 4, y, x + 4, y);
      line(x, y - 4, x, y + 4);
    }
  }
  stroke('rgba(37,99,235,0.58)');

  const fontPx = Math.max(9, Math.min(12, Math.round(Math.min(width, height) / 48)));
  const labelWidth = fontPx * 2 + 4, labelHeight = fontPx + 4;
  const labels = [];
  ctx.font = `bold ${fontPx}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  function label(n, x, y) {
    // Even opposite edges can meet on very small panes or custom thumbnail sizes.
    if (x < labelWidth / 2 || width - x < labelWidth / 2 ||
        y < labelHeight / 2 || height - y < labelHeight / 2) return;
    if (labels.some((p) => Math.abs(x - p.x) < labelWidth + 2 &&
        Math.abs(y - p.y) < labelHeight + 2)) return;
    labels.push({ x, y });
    ctx.beginPath();
    ctx.roundRect(x - labelWidth / 2, y - labelHeight / 2, labelWidth, labelHeight, labelHeight / 2);
    ctx.fillStyle = 'rgba(15,23,42,0.85)';
    ctx.fill();
    ctx.fillStyle = 'white';
    ctx.fillText(String(n), x, y);
  }
  const xStep = width < 520 ? 200 : 100;
  const yStep = height < 460 ? 200 : 100;
  for (let n = xStep; n < 1000; n += xStep) {
    const x = Math.round(width * n / 1000);
    label(n, x, 12);
    label(n, x, height - 12);
  }
  for (let n = yStep; n < 1000; n += yStep) {
    const y = Math.round(height * n / 1000);
    label(n, 18, y);
    label(n, width - 18, y);
  }
  return canvas.toDataURL('image/jpeg', quality / 100);
}

export function createOverlayManager({ getOrigin, getPreferredPoint = null }) {
  const overlays = new Map();
  let listening = false;
  let gridRenderer = null;
  let captureGeneration = 0;

  function getDisplays() {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map(({ id, bounds, workArea, scaleFactor }) => ({
      id, bounds, workArea, scaleFactor, primary: id === primaryId,
    }));
  }

  function getPreferredDisplay(preferredPoint = null) {
    const point = preferredPoint ?? getPreferredPoint?.();
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
    // Electron takes integer DIPs, including for odd-sized windows at negative origins.
    return screen.getDisplayNearestPoint({ x: Math.floor(point.x), y: Math.floor(point.y) });
  }

  function removeOverlay(id) {
    const entry = overlays.get(id);
    overlays.delete(id);
    if (entry && !entry.win.isDestroyed()) entry.win.destroy();
  }

  function createOverlay(d, baseOrigin) {
    const { id, bounds } = d;
    const win = new BrowserWindow({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      ...(process.platform === 'darwin' ? { type: 'panel', enableLargerThanScreen: true } : {}),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    // Track the requested display separately from the OS-adjusted window.
    const entry = { win, baseOrigin, bounds: { ...bounds }, fitBounds };
    overlays.set(id, entry);
    win.on('closed', () => {
      if (overlays.get(id) === entry) overlays.delete(id);
    });
    let lastBounds;
    function pushBounds() {
      if (win.isDestroyed() || typeof win.getBounds !== 'function') return;
      const b = win.getBounds();
      if (sameBounds(b, lastBounds)) return;
      lastBounds = { ...b };
      win.webContents.executeJavaScript(
        `window.__setOverlayBounds && window.__setOverlayBounds(${b.x},${b.y},${b.width},${b.height})`,
      ).catch(() => {});
    }
    function fitBounds() {
      if (overlays.get(id) !== entry || win.isDestroyed()) return;
      // Showing a panel or rearranging another screen can move this window
      // even when its display's requested bounds have not changed.
      if (win.getBounds && !sameBounds(win.getBounds(), entry.bounds)) win.setBounds?.(entry.bounds);
      pushBounds();
    }
    async function load() {
      try {
        // Protect the window before loading any cursor or annotation content.
        win.setContentProtection(true);
        win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
        win.setAlwaysOnTop(true, 'screen-saver', 2);
        win.setIgnoreMouseEvents(true, { forward: true });
        // macOS may initially constrain the panel to the area below the menu bar.
        win.setBounds?.(d.bounds);
        const real = typeof win.getBounds === 'function' ? win.getBounds() : d.bounds;
        lastBounds = { ...real };
        const url = `${baseOrigin}/_local/overlay.html?displayId=${encodeURIComponent(id)}&ox=${real.x}&oy=${real.y}&w=${real.width}&h=${real.height}&native=1`;
        await win.loadURL(url);
        if (overlays.get(id) !== entry || win.isDestroyed()) return;
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        win.on('move', pushBounds);
        win.on('resize', pushBounds);
        fitBounds();
      } catch (error) {
        // A display change or shutdown can abort an older navigation.
        if (overlays.get(id) !== entry) return;
        removeOverlay(id);
        throw error;
      }
    }
    entry.ready = load();
    return entry.ready;
  }

  async function syncOverlays() {
    const origin = getOrigin();
    if (!origin) return;
    const displays = screen.getAllDisplays();
    for (const id of overlays.keys()) {
      if (!displays.some((d) => d.id === id)) removeOverlay(id);
    }
    await Promise.all(displays.map((d) => {
      const entry = overlays.get(d.id);
      if (entry?.baseOrigin === origin && sameBounds(entry.bounds, d.bounds) && !entry.win.isDestroyed()) {
        return entry.ready.then(entry.fitBounds);
      }
      // Recreate only the affected non-resizable window when its bounds change.
      removeOverlay(d.id);
      return createOverlay(d, origin);
    }));
  }

  function onDisplayChange() {
    syncOverlays().catch((error) => console.error('Failed to sync desktop overlays', error));
  }

  function ensureOverlays() {
    if (!listening) {
      for (const event of displayEvents) screen.on(event, onDisplayChange);
      listening = true;
    }
    ensureGridRenderer().catch(() => {});
    return syncOverlays();
  }

  function destroyGridRenderer() {
    const win = gridRenderer?.win;
    gridRenderer = null;
    if (win && !win.isDestroyed?.()) win.destroy?.();
  }

  async function ensureGridRenderer() {
    let renderer = gridRenderer;
    try {
      if (!renderer || renderer.win.isDestroyed?.()) {
        const win = new BrowserWindow({
          show: false, width: 1, height: 1,
          webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, sandbox: true },
        });
        renderer = { win };
        gridRenderer = renderer;
        renderer.ready = win.loadURL('about:blank');
      }
      await renderer.ready;
      return renderer;
    } catch (error) {
      // A failed warm-up must not leave a rejected promise cached for the first capture.
      if (renderer === gridRenderer) destroyGridRenderer();
      throw error;
    }
  }

  async function gridJPEG(thumbnail, width, height, quality) {
    let renderer;
    try {
      // Use the lossless thumbnail so the grid and screenshot are encoded just once.
      const args = JSON.stringify([thumbnail.toDataURL(), width, height, quality]);
      renderer = await ensureGridRenderer();
      const url = await renderer.win.webContents.executeJavaScript(`(${drawCaptureGrid})(...${args})`);
      const prefix = 'data:image/jpeg;base64,';
      if (typeof url === 'string' && url.startsWith(prefix)) return url.slice(prefix.length);
    } catch {
      // Offscreen rendering can fail or be unavailable. Retry on the next capture.
      if (renderer && renderer === gridRenderer) destroyGridRenderer();
    }
    return null;
  }

  function destroyOverlays() {
    for (const event of displayEvents) screen.removeListener(event, onDisplayChange);
    listening = false;
    for (const id of overlays.keys()) removeOverlay(id);
    // A pending getSources() must not create another window after teardown.
    captureGeneration++;
    destroyGridRenderer();
  }

  async function captureScreenForAgent({
    displayId = null, preferredPoint = null, maxWidth = 1024, maxEdge = 1024, quality = 68, withGrid = true, crop = null,
  } = {}) {
    const generation = captureGeneration;
    const displays = screen.getAllDisplays();
    const requested = displayId == null ? null
      : displays.find((d) => String(d.id) === String(displayId));
    if (displayId != null && !requested) return { ok: false, error: 'Target display is unavailable' };
    const primary = screen.getPrimaryDisplay();
    const cursor = screen.getCursorScreenPoint();
    const display = requested || getPreferredDisplay(preferredPoint)
      || (cursor && screen.getDisplayNearestPoint(cursor)) || primary;
    const { x, y, width, height } = display.bounds;
    const limit = Math.max(1, Math.floor(Math.min(maxWidth, maxEdge)));
    // A detail request must start from physical pixels, before overview
    // downsampling, JPEG encoding or grid compositing.
    const scale = crop ? display.scaleFactor || 1 : Math.min(1, limit / Math.max(width, height));
    const shotW = Math.max(1, Math.round(width * scale));
    const shotH = Math.max(1, Math.round(height * scale));
    const src = await getScreenSource(display, { width: shotW, height: shotH }, displays);
    if (!src?.thumbnail || src.thumbnail.isEmpty?.()) {
      return { ok: false, error: 'Could not capture screen (please check screen recording permission).' };
    }
    if (crop) {
      const { x, y, w, h } = crop;
      if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
          x + w > 1000 || y + h > 1000) return { ok: false, error: 'Invalid screen region' };
      const size = src.thumbnail.getSize();
      const left = Math.floor(x * size.width / 1000), top = Math.floor(y * size.height / 1000);
      const region = src.thumbnail.crop({
        x: left, y: top,
        width: Math.ceil((x + w) * size.width / 1000) - left,
        height: Math.ceil((y + h) * size.height / 1000) - top,
      });
      return { ok: true, displayId: String(display.id), crop, shotSize: region.getSize(),
        base64: region.toJPEG(90).toString('base64'), capturedAt: Date.now() };
    }
    let base64 = withGrid && generation === captureGeneration
      ? await gridJPEG(src.thumbnail, shotW, shotH, quality) : null;
    let shotSize = { width: shotW, height: shotH };
    if (!base64) {
      // Electron can return a larger native thumbnail on a scaled display.
      let { thumbnail } = src;
      shotSize = thumbnail.getSize();
      if (Math.max(shotSize.width, shotSize.height) > limit && typeof thumbnail.resize === 'function') {
        thumbnail = thumbnail.resize({ width: shotW, height: shotH });
        shotSize = thumbnail.getSize();
      }
      base64 = thumbnail.toJPEG(quality).toString('base64');
    }
    return {
      ok: true,
      coordSpace: 'norm1000',
      displayId: String(display.id),
      isPrimary: display.id === primary.id,
      origin: { x, y },
      displaySize: { width, height },
      aspectRatio: Number((width / height).toFixed(3)),
      orientation: height > width ? 'portrait' : (width / height >= 2.1 ? 'ultrawide' : 'landscape'),
      shotSize,
      scaleFactor: display.scaleFactor || 1,
      cursor,
      mimeType: 'image/jpeg',
      base64,
      byteLength: Buffer.byteLength(base64, 'base64'),
      capturedAt: Date.now(),
    };
  }

  function pushOverlayEvent(event) {
    if (!event || !overlays.size) return;
    const payload = JSON.stringify(event);
    const code = `(window.__onOverlayEvent ? window.__onOverlayEvent(${payload}) : (window.__pendingOverlayEvents = window.__pendingOverlayEvents || []).push(${payload}))`;
    for (const entry of overlays.values()) {
      const { win, ready } = entry;
      if (!win || win.isDestroyed?.()) continue;
      const send = () => {
        if (!win.isDestroyed?.()) win.webContents?.executeJavaScript(code).catch(() => {});
      };
      if (ready && typeof ready.then === 'function') ready.then(send).catch(() => {});
      else send();
    }
  }

  return { ensureOverlays, destroyOverlays, pushOverlayEvent, getDisplays, getPreferredDisplay, captureScreenForAgent };
}
