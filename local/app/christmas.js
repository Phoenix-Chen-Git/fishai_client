// The static mark and swimming sprite both wear their own hats.
export function snowfall() {
  const layer = document.createElement('canvas');
  layer.id = '__lc_xmas_snow';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  const pen = layer.getContext('2d');
  if (!pen) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let flakes, frame, last;
  function resize() {
    const scale = Math.min(devicePixelRatio, 2);
    layer.width = innerWidth * scale;
    layer.height = innerHeight * scale;
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    flakes = Array.from({ length: Math.min(110, Math.ceil(innerWidth * innerHeight / 15500)) }, () => ({
      x: Math.random() * innerWidth, y: Math.random() * innerHeight,
      r: 0.9 + Math.random() * 2.1, phase: Math.random() * 6.28,
    }));
    draw(0);
  }
  function draw(dt) {
    pen.clearRect(0, 0, innerWidth, innerHeight);
    for (const f of flakes) {
      f.y += (6 + f.r * 6) * dt;
      if (f.y > innerHeight + 5) f.y = -5;
      const x = f.x + Math.sin(f.y / 67 + f.phase) * 22;
      pen.beginPath();
      pen.arc(x, f.y, f.r, 0, 2 * Math.PI);
      pen.fillStyle = 'rgba(160,196,233,.29)';
      pen.fill();
      pen.strokeStyle = 'rgba(255,255,255,.85)';
      pen.stroke();
    }
  }
  function tick(now) {
    if (now - last >= 33) {
      draw(Math.min(0.1, (now - last) / 1000));
      last = now;
    }
    frame = requestAnimationFrame(tick);
  }
  function resume() {
    cancelAnimationFrame(frame);
    last = performance.now();
    if (!document.hidden && !reduced.matches) frame = requestAnimationFrame(tick);
  }
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', resume);
  reduced.addEventListener('change', resume);
  resize();
  resume();
}
