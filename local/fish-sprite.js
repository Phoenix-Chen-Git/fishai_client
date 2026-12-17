// Original multi-frame Swimming Blue Fish SVG sprite module.
// Exports the same `animations` contract as claude.ai's Spark sprite module (`thinking`, `writing`, `waiting`, `shimmer`, `entrance`, `exit`, `orbiting`, `tickle`)
// so both the native UI shell and local Design Studio play the exact same smooth frame-by-frame swimming fish animation.

export const FISH_BLUE = '#2563eb';

const f = (n) => Number(n.toFixed(2));

// Build one frame's SVG path (translated vertically by `oy` inside a 100x(100*N) vertical sprite strip).
// Uses fill-rule="evenodd" so the eye and subtle gill arc carve crisp negative space in monochrome `currentColor`.
function fishFramePath(phase, oy, { bubbles = true, scale = 1, rot = 0 } = {}) {
  const sin = Math.sin;
  const cos = Math.cos;

  const dx = 1.6 * cos(phase);
  const y0 = 2.4 * sin(phase);           // nose bob
  const y1 = 2.6 * sin(phase - 0.55);    // mid-body wave
  const y2 = 4.6 * sin(phase - 1.25);    // tail root wave
  const y3 = 8.2 * sin(phase - 1.95);    // tail tip whip
  const spread = 1.8 * cos(phase - 1.6); // tail fan breath
  const dWave = 3.2 * sin(phase - 0.9);  // dorsal fin wave
  const pWave = 2.8 * sin(phase + 0.6);  // pectoral fin flick

  // Helper to apply optional scale around (50, 50) and vertical frame offset `oy`
  const pt = (x, y) => {
    let px = (x - 50) * scale;
    let py = (y - 50) * scale;
    if (rot) {
      const c = cos(rot), s = sin(rot);
      const rx = px * c - py * s;
      const ry = px * s + py * c;
      px = rx; py = ry;
    }
    return `${f(50 + px)} ${f(50 + py + oy)}`;
  };

  // Main fish body + dorsal fin + forked tail fin as one cohesive organic silhouette
  const body =
    // Start at nose tip
    `M ${pt(87 + dx, 50 + y0)} ` +
    // Upper forehead to dorsal front
    `C ${pt(82 + dx, 36 + y0)}, ${pt(69, 28 + y1)}, ${pt(59, 29 + y1)} ` +
    // Sweeping dorsal fin crest along back
    `C ${pt(53, 19 + dWave)}, ${pt(44, 17 + dWave)}, ${pt(38, 22 + dWave)} ` +
    `C ${pt(41, 27 + y1)}, ${pt(40, 32 + y1)}, ${pt(35, 39 + y2)} ` +
    // Narrow tail peduncle into upper forked tail lobe
    `C ${pt(31, 43 + y2)}, ${pt(28, 44 + y2)}, ${pt(24, 39 + y2)} ` +
    `C ${pt(19, 32 + y3 - spread)}, ${pt(14, 27 + y3 - spread)}, ${pt(10, 29 + y3 - spread)} ` +
    // Outer upper tail sweep to center fork notch
    `C ${pt(14, 39 + y3 * 0.7)}, ${pt(17, 45 + y3 * 0.75)}, ${pt(20, 50 + y3 * 0.7)} ` +
    // Center fork notch to lower tail lobe
    `C ${pt(17, 55 + y3 * 0.75)}, ${pt(14, 61 + y3 * 0.7)}, ${pt(10, 71 + y3 + spread)} ` +
    `C ${pt(14, 73 + y3 + spread)}, ${pt(19, 68 + y3 + spread)}, ${pt(24, 61 + y2)} ` +
    // Tail peduncle into lower belly
    `C ${pt(28, 56 + y2)}, ${pt(31, 57 + y2)}, ${pt(36, 61 + y2)} ` +
    // Small ventral fin flick
    `C ${pt(42, 67 + y1)}, ${pt(45, 73 + pWave)}, ${pt(40, 79 + pWave)} ` +
    `C ${pt(47, 80 + pWave)}, ${pt(54, 76 + y1)}, ${pt(58, 70 + y1)} ` +
    // Smooth lower belly back to nose tip
    `C ${pt(70, 71 + y1)}, ${pt(82 + dx, 63 + y0)}, ${pt(87 + dx, 50 + y0)} Z`;

  // Negative-space eye cutout (counter-clockwise circle for evenodd)
  const ex = 72 + dx * 0.85;
  const ey = 45 + y0 * 0.9;
  const er = 4.2 * scale;
  const ecx = 50 + (ex - 50) * scale;
  const ecy = 50 + (ey - 50) * scale + oy;
  const eye = ` M ${f(ecx + er)} ${f(ecy)} A ${f(er)} ${f(er)} 0 1 0 ${f(ecx - er)} ${f(ecy)} A ${f(er)} ${f(er)} 0 1 0 ${f(ecx + er)} ${f(ecy)} Z`;

  // Subtle negative-space pectoral fin curve / smile-gill cutout inside body
  const gx = 60 + dx * 0.4;
  const gy = 52 + y1 * 0.8;
  const gill =
    ` M ${pt(gx, gy - 6)} C ${pt(gx - 5, gy - 2)}, ${pt(gx - 5, gy + 4)}, ${pt(gx, gy + 8)}` +
    ` C ${pt(gx - 2.2, gy + 4)}, ${pt(gx - 2.2, gy - 2)}, ${pt(gx, gy - 6)} Z`;

  // Two gentle rising bubbles that loop seamlessly across the full 0..2π cycle
  let bub = '';
  if (bubbles && scale > 0.6) {
    const b1t = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
    const b2t = (b1t + 0.5) % 1;
    for (const [bt, bxBase, rMax] of [[b1t, 88, 3.1], [b2t, 82, 2.3]]) {
      const r = rMax * Math.sin(bt * Math.PI) * scale;
      if (r < 0.45) continue;
      const bx = bxBase + 2.2 * Math.sin(bt * Math.PI * 2);
      const by = 40 - bt * 26;
      const cx = 50 + (bx - 50) * scale;
      const cy = 50 + (by - 50) * scale + oy;
      bub += ` M ${f(cx + r)} ${f(cy)} A ${f(r)} ${f(r)} 0 1 1 ${f(cx - r)} ${f(cy)} A ${f(r)} ${f(r)} 0 1 1 ${f(cx + r)} ${f(cy)} Z`;
    }
  }

  return body + eye + gill + bub;
}

function fishSantaHatFrame(phase, oy, { scale = 1, rot = 0 } = {}) {
  const sin = Math.sin;
  const cos = Math.cos;
  const dx = 1.6 * cos(phase);
  const y0 = 2.4 * sin(phase);
  const y1 = 2.6 * sin(phase - 0.55);
  const pomWave = 3.2 * sin(phase - 1.15); // fluffy pom-pom trails the swim wave!

  const pt = (x, y) => {
    let px = (x - 50) * scale;
    let py = (y - 50) * scale;
    if (rot) {
      const c = cos(rot), s = sin(rot);
      const rx = px * c - py * s;
      const ry = px * s + py * c;
      px = rx; py = ry;
    }
    return `${f(50 + px)} ${f(50 + py + oy)}`;
  };
  const ptXY = (x, y) => {
    let px = (x - 50) * scale;
    let py = (y - 50) * scale;
    if (rot) {
      const c = cos(rot), s = sin(rot);
      const rx = px * c - py * s;
      const ry = px * s + py * c;
      px = rx; py = ry;
    }
    return [f(50 + px), f(50 + py + oy)];
  };

  // Main red cone anchored right on the fish's forehead (56..83)
  const cap = `M ${pt(56 + dx * 0.4, 29 + y1)} C ${pt(56 + dx * 0.4, 14 + y1)}, ${pt(65 + dx * 0.6, 5 + y0)}, ${pt(76 + dx * 0.8, 7 + y0)} C ${pt(81 + dx, 8 + y0)}, ${pt(84 + dx, 18 + y0)}, ${pt(83 + dx, 34 + y0)} C ${pt(75 + dx * 0.8, 29 + y0)}, ${pt(65 + dx * 0.5, 27 + y1)}, ${pt(56 + dx * 0.4, 29 + y1)} Z`;
  // Drooping tail fold trailing back-left with gentle swim bounce
  const fold = `M ${pt(67 + dx * 0.5, 6 + y0 * 0.7)} C ${pt(57 + dx * 0.2, 4 + y1 * 0.8)}, ${pt(47, 8 + pomWave)}, ${pt(42, 15 + pomWave)} C ${pt(48, 16 + pomWave * 0.8)}, ${pt(53, 19 + y1)}, ${pt(57 + dx * 0.3, 25 + y1)} C ${pt(58 + dx * 0.4, 17 + y1)}, ${pt(62 + dx * 0.4, 11 + y0 * 0.8)}, ${pt(67 + dx * 0.5, 6 + y0 * 0.7)} Z`;
  // Subtle bright red highlight
  const hi = `M ${pt(60 + dx * 0.4, 22 + y1)} C ${pt(63 + dx * 0.5, 13 + y0 * 0.8)}, ${pt(69 + dx * 0.6, 9 + y0 * 0.8)}, ${pt(75 + dx * 0.7, 10 + y0 * 0.8)} C ${pt(70 + dx * 0.6, 11 + y0 * 0.8)}, ${pt(65 + dx * 0.5, 16 + y1 * 0.9)}, ${pt(63 + dx * 0.4, 23 + y1)} Z`;
  // Fluffy white fur brim hugging the forehead curve
  const brim = `M ${pt(53 + dx * 0.4, 28 + y1)} C ${pt(62 + dx * 0.6, 24 + y1)}, ${pt(75 + dx * 0.8, 27 + y0)}, ${pt(85 + dx, 34 + y0)} C ${pt(87 + dx, 36 + y0)}, ${pt(85 + dx, 40 + y0)}, ${pt(81 + dx, 39 + y0)} C ${pt(73 + dx * 0.8, 34 + y0)}, ${pt(62 + dx * 0.5, 31 + y1)}, ${pt(54 + dx * 0.4, 33 + y1)} C ${pt(50.5 + dx * 0.3, 33.5 + y1)}, ${pt(50 + dx * 0.3, 29.2 + y1)}, ${pt(53 + dx * 0.4, 28 + y1)} Z`;
  // Fluffy white pom-pom at the drooping tip
  const [pcx, pcy] = ptXY(42, 15.5 + pomWave);
  const pr = f(5.3 * scale);
  const sw = f(Math.max(0.6, 1.3 * scale));

  return (
    `<path class="xh-red" fill="#dc2626" d="${cap}"/>` +
    `<path class="xh-dark" fill="#b91c1c" d="${fold}"/>` +
    `<path class="xh-hi" fill="#ef4444" opacity=".65" d="${hi}"/>` +
    `<path class="xh-fur" fill="#ffffff" stroke="#cbd5e1" stroke-width="${sw}" d="${brim}"/>` +
    `<circle class="xh-fur" cx="${pcx}" cy="${pcy}" r="${pr}" fill="#ffffff" stroke="#cbd5e1" stroke-width="${sw}"/>`
  );
}

function buildStrip(frameCount, speed, optsFn) {
  let d = '';
  let hats = '';
  for (let i = 0; i < frameCount; i++) {
    const t = i / frameCount;
    const phase = t * Math.PI * 2;
    const opts = optsFn ? optsFn(t, phase, i) : {};
    d += fishFramePath(phase, i * 100, opts) + ' ';
    hats += fishSantaHatFrame(phase, i * 100, opts);
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${frameCount * 100}"><path fill-rule="evenodd" d="${d.trim()}"/><g class="lc-xmas-hat">${hats}</g></svg>`,
    frameCount,
    speed,
    width: 100,
    height: 100,
  };
}

export const STATIC_FISH_PATH = fishFramePath(0.35, 0, { bubbles: false });

export const STATIC_FISH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="${FISH_BLUE}"><path fill-rule="evenodd" d="${STATIC_FISH_PATH}"/></svg>`;

export const animations = {
  thinking: buildStrip(12, 85, () => ({ bubbles: true })),
  writing: buildStrip(12, 72, () => ({ bubbles: true })),
  waiting: buildStrip(12, 140, () => ({ bubbles: false })),
  shimmer: buildStrip(12, 95, () => ({ bubbles: true })),
  orbiting: buildStrip(12, 80, () => ({ bubbles: true })),
  tickle: buildStrip(8, 55, (t, p) => ({ bubbles: true, rot: 0.12 * Math.sin(p) })),
  entrance: buildStrip(6, 65, (t) => ({ bubbles: false, scale: 0.35 + 0.65 * Math.min(1, (t + 1 / 6)) })),
  exit: buildStrip(6, 65, (t) => ({ bubbles: false, scale: Math.max(0.15, 1 - t) })),
};

export default animations;
