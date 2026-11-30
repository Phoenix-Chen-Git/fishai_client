import{Ha as e,So as t,Ua as n,Va as r,ao as i,ho as a,mo as o,po as s,vo as c,xo as l}from"./vendor-frame-DIRkt6D3.js";import{BO as f,I1,I2,I3,I5,J0,J1,J2,J3,J4,J5,J9,K0,K1,K2,K3,K4,K5,Nv as d,V7 as p,Z1,Z2,Z4,jo as u}from"./shared-frame-1XAIooce.js";import{GM as m,iS as h}from"./shared-l-p-m-w-0-Ct7nQbWv.js";import{Eo as ee,OF as _,eO as g,js as y,t6 as v}from"./shared-l-p-m-w-1-BQl9XV16.js";import{Q6 as b}from"./shared-l-p-m-w-8-Cmyvkkhk.js";import{X0 as x}from"./shared-1-C-qiZHb1.js";import{M1 as S}from"./shared-33-aTRD78FH.js";import{p as te}from"./vendor-intl-7gzU7mYn.js";import{JL as C,xS as w}from"./shared-0-B0hezq-B.js";import{_L as T}from"./shared-36-Dhkw1sHJ.js";import{EP as ne,U9 as ie,pe as re}from"./shared-8-C9twaRqY.js";import"./shared-m-2-BCcQFmPU.js";import{kI as E}from"./shared-29-DGbxCwyo.js";import{jt as ae}from"./c860a621f-850sYU9Y.js";import{_r as D}from"./ca8b34310-Ccjs6NMW.js";import{n as O}from"./cdd591fff-XzhRQGJs.js";import{i as k}from"./cc2521586-BRyc9Doe.js";import{_08 as A}from"./cf6507c5a-D5_yXsRz.js";function j(e){return E(e)||S(e)}function N(e){return e??{}}function _e(e,t){return g(e)??t}function xe(e,t,n){return t.unsupported?g(e):n??t.name}var Te=(function(e){return S(e.id)});function M(e,t,n){return{...e,models:e.models.map(e=>e.id===t&&e.thinking?{...e,thinking:{...e.thinking,effort_options:[n,...e.thinking.effort_options??[]]}}:e)}}function ce(e,t,n){let r=e.createShader(t);return r?(e.shaderSource(r,n),e.compileShader(r),r):null}function F(e,t,n){let r=ce(e,e.VERTEX_SHADER,t),i=ce(e,e.FRAGMENT_SHADER,n);if(!r||!i)return null;let a=e.createProgram();return a?(e.attachShader(a,r),e.attachShader(a,i),e.linkProgram(a),e.deleteShader(r),e.deleteShader(i),a):null}function le(e){let t=e.createElement("canvas");t.width=1,t.height=1;let n=t.getContext("2d",{willReadFrequently:!0}),r="#010203";return e=>{if(!n||(n.fillStyle=r,n.fillStyle=e,n.fillStyle===r&&e.trim().toLowerCase()!==r))return null;n.clearRect(0,0,1,1),n.fillRect(0,0,1,1);let t=n.getImageData(0,0,1,1).data;return[(t[0]??0)/255,(t[1]??0)/255,(t[2]??0)/255,(t[3]??0)/255]}}function fe(e,t,n,r,i){let a=[],o=(e,t)=>{a.length>=8&&a.shift(),a.push([e,t])},s={pressStart:e=>{o("pressStart",e)},pressEnd:e=>{o("pressEnd",e)}};t.current=s;let c=!1,l=0,u=()=>{let o=e.getContext("webgl2",{alpha:!0,antialias:!1,depth:!1,stencil:!1});if(!o){t.current=null,i(!1);return}let s=o.getExtension("KHR_parallel_shader_compile"),u=F(o,`#version 300 es
in vec2 a_position;
out vec2 v_uv;
uniform vec2 u_resolution;
void main() {
  // pixel-space UV so fragment can do floor(uv / gap) without aspect distortion
  v_uv = (a_position * 0.5 + 0.5) * u_resolution;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`,`#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec3 u_fg;   // hot ink (INKS.hot) \u2014 the brightest thing in the bar
uniform vec3 u_fg2;  // cool ink (INKS.cool) \u2014 the low-energy end of
                     // the ramp: luminous lavender in light, white in dark \u2014
                     // ALWAYS brighter than the ground it sits on, so every
                     // recruited cell reads as emitting, not as ink
uniform float u_seed; // re-rolled every press \u2014 fresh jitter and recruitment each run

// Burst ring buffer. Each slot is a one-shot burst: time it fired (in the
// u_time clock) and the origin in framebuffer pixels. Slots start far in the
// past so nothing plays on mount; old bursts age out via the cutoff below.
const int MAX_BURSTS = 8;
uniform float u_burstTime[MAX_BURSTS];
uniform vec2  u_burstCenter[MAX_BURSTS];
uniform float u_burstGain[MAX_BURSTS];   // strength k \u2208 [0,1] \u2014 first stop \u2192 0, top stop \u2192 1


// Master envelope: 1 while pressed, eased to 0 after release so the whole
// field cools down on mouse-up instead of trailing per-burst afterglows.
uniform float u_fade;

// The charged surface, folded into the same texture: a left-edge\u2192handle
// gradient (u_charge0 \u2192 u_charge1) that lives in the same cells as the
// energy and arrives with the same wavefront, so surface and energy read as
// one thing on one clock. u_pos is the handle fraction (0..1). The colors
// carry their token's alpha \u2014 light runs it opaque (the charge is the
// field's own ground there), and a transparent token would remove the
// surface entirely while the cells still paint.
uniform float u_pos;
uniform vec4 u_charge0;
uniform vec4 u_charge1;

// How much of the charged surface paints in the GAPS between cells (0..1).
// Light mode runs this high so the charge reads as a continuous dark ground
// for the bright cells to emit against; dark mode keeps 0 \u2014 its charge stays
// cell-masked exactly as before.
uniform float u_bedFill;

// Per-cell hue scatter (alpha channel = mix amount): a minority of cells
// lean toward each tint so the field reads rich instead of monochrome.
// Amount 0 (dark mode) leaves the ink ramp bit-identical.
uniform vec4 u_tintA; // accent blue lean
uniform vec4 u_tintB; // pink lean

in vec2 v_uv;
out vec4 fragColor;

// \u2500\u2500\u2500 the grid \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
// The bar is a field of small rounded cells \u2014 a grid / activity-heatmap
// visual language, packed denser for intricacy inside a 24px bar. At rest it is invisible \u2014 only energy makes it exist.
const float CELL_PITCH = 4.0;  // px between cell centers (cell + gap) \u2014 nominal; the
                               // grid re-derives the exact pitch so rows tile the bar height
const float CELL_SIZE  = 3.0;  // px square
const float CELL_R     = 0.9;  // corner radius, px

// \u2500\u2500\u2500 the energy \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
// A burst is a wavefront racing outward from the press point in Manhattan
// distance, quantized to whole cells: each cell flips on as the front reaches
// it (per-cell jitter keeps the front ragged and alive), then cools back down
// through the discrete ramp behind it.
//
// Per-burst strength k (u_burstGain) slides speed, reach, brightness and
// afterglow between the _LO (faint stop) and _HI (full blast) ends.
const float SPEED_LO   = 20.0;  // wavefront speed, cells/sec
const float SPEED_HI   = 36.0;  //   full blast crosses the bar in well under 2s
const float RANGE_LO   = 10.0;  // a faint pulse stays local to the handle, cells
const float RANGE_HI   = 55.0;  //   the full blast carries to the far end of the fill
const float DENSITY_LO = 0.30;  // fraction of cells a faint pulse recruits \u2014 sparse sketch
const float DENSITY_HI = 0.85;  //   full blast is busy but keeps dark gaps
const float JITTER     = 0.10;  // per-cell arrival scatter, sec \u2014 the organic part
const float HEAD_GAIN  = 1.25;  // arrival flash strength
const float HEAD_DECAY = 5.0;   // arrival flash fade, 1/s (fast)
const float BODY_GAIN  = 0.65;  // afterglow strength
const float BODY_LO    = 3.3;   // afterglow fade for the faint stop, 1/s \u2014 quick cool-down
const float BODY_HI    = 0.77;  //   full blast lingers ~1.3s behind the front
const float AMP_LO     = 0.55;  // overall brightness of the faintest stop
const float MAX_AGE    = 5.0;   // past this a slot is dead \u2014 skip the math

// \u2500\u2500\u2500 the rendering (discrete ramp + breathing top step) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
// Cell intensity quantizes to a 5-step ramp (never a continuous gradient),
// the ink walks from the cool ink toward the hot ink as the step rises \u2014
// energy always reads brighter than its ground \u2014 and only top-step cells
// breathe: slow, shallow, per-cell phase so neighbours never sync up (the app
// grid's own pulse). Defaults dialed in on
// shader-explorations/grid/03-cellular-ripple.html, then packed denser.
const float RAMP_POW    = 1.4;   // ink ramp curve \u2014 keeps the cool end longer
const float INK_MAX     = 0.85;  // historical ink ceiling \u2014 now the dark-mode value of u_inkCeil
const float BREATH_DIP  = 0.28;  // top-step breath depth
const float BREATH_BASE = 2.4;   // breath period floor, sec
const float BREATH_VARY = 1.4;   // per-cell period spread, sec
// Charged-surface shape, per mode (see u_bedFill/u_tint* for the rest of the
// mode split). Dark keeps the original constants (0.85 ceiling, 1.1 ramp \u2014
// a tint that deepens linearly toward the handle); light runs the ceiling to
// 1 with a much flatter ramp so the bed reads as a solid dark ground across
// the energized region, fading only at its left edge.
uniform float u_chargeMax;   // alpha ceiling of the charged surface at the handle
uniform float u_chargeRamp;  // exponent on the left-edge\u2192handle deepening

// Alpha of the LOWEST ramp step (the top step is u_inkCeil). Dark keeps the
// original 0.08 \u2014 over a dark fill with additive blending, alpha IS
// brightness, so the climb from 0.08 reads as the intensity ramp. Light
// raises the floor so every recruited cell paints near-solid and the
// intensity ramp is carried by the ink COLOR (lavender \u2192 white-hot) \u2014 a
// translucent chip over the vibrant bed would just read as bed.
uniform float u_inkFloor;

// Alpha of the TOP ramp step. Dark pins the historical INK_MAX (0.85 \u2014
// under additive blending a fully-opaque white cell blows out); light runs
// it to 1.0 so the sparse hot minority genuinely sparkles against the
// field's darker ground (measured headroom: hot cells capped at 0.61 luma
// over a 0.28 ground with the shared ceiling).
uniform float u_inkCeil;

// Multiplier on quantized cell energy. The per-cell brightness lottery is
// tuned for dark's additive regime, where even a faint white cell sparkles;
// in light's opaque regime the same distribution never reaches the hot end
// of the ink ramp, so light boosts it to put a white-hot minority on the
// board. Dark pins 1 \u2014 identical output.
uniform float u_energyGain;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  // Fit a whole number of rows into the bar height so no row is clipped at
  // the edges; cells stay square, so the right edge (hidden under the
  // handle / rounded end) absorbs any fractional column instead.
  float pitch = u_resolution.y / max(round(u_resolution.y / CELL_PITCH), 1.0);
  float cellScale = pitch / CELL_PITCH;
  vec2 cell = floor(v_uv / pitch);
  vec2 cellCenter = (cell + 0.5) * pitch;

  // Rounded-rect cell mask, anti-aliased \u2014 the gaps between cells never paint.
  float cellHalf = CELL_SIZE * 0.5 * cellScale;
  float cellR = CELL_R * cellScale;
  vec2 q = abs(v_uv - cellCenter) - vec2(cellHalf - cellR);
  float distC = length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - cellR;
  float aa = min(fwidth(v_uv.x), 1.5);
  float cellMask = 1.0 - smoothstep(-aa, aa, distC);
  // Gaps can only exit early when the charged surface is strictly
  // cell-masked (u_bedFill 0); a continuous bed must keep painting them.
  if (cellMask <= 0.0 && u_bedFill <= 0.0) {
    fragColor = vec4(0.0);
    return;
  }

  float jitter = (hash21(cell + 41.7 + u_seed) - 0.5) * 2.0 * JITTER;
  float vary   = 0.35 + 0.65 * hash21(cell + 13.7 + u_seed); // some cells catch much brighter than others

  float energy = 0.0;
  float charged = 0.0;
  for (int i = 0; i < MAX_BURSTS; i++) {
    float age = u_time - u_burstTime[i];
    if (age < 0.0 || age > MAX_AGE) continue;
    float k = clamp(u_burstGain[i], 0.0, 1.0);

    vec2 originCell = floor(u_burstCenter[i] / pitch);
    float manh = abs(cell.x - originCell.x) + abs(cell.y - originCell.y);

    // Gentle falloff so the field carries to the ends of the revealed bar at
    // full blast instead of dying out mid-bar.
    float range   = mix(RANGE_LO, RANGE_HI, k);
    float falloff = exp(-manh / (range * 0.85));
    float reach   = exp(-max(manh - range, 0.0) * 0.12);
    float speed   = mix(SPEED_LO, SPEED_HI, k);
    float t = age - manh / speed - jitter;
    // The charged surface arrives with the same front: once any burst has
    // reached this cell it stays charged for as long as the press lives.
    charged = max(charged, smoothstep(0.0, 0.15, t) * reach);
    if (t < 0.0) continue;

    // The recruitment lottery re-rolls per burst (the burst's own timestamp
    // is part of the ticket), so every pulse lights a different subset of
    // cells \u2014 a held press keeps tracing new patterns instead of re-lighting
    // the same ones. The lottery only gates the bright energy cells; the
    // charged surface below recruits every cell the front reaches.
    float rank = hash21(cell + 7.3 + u_seed + u_burstTime[i]);
    if (rank > mix(DENSITY_LO, DENSITY_HI, k)) continue;

    float head = HEAD_GAIN * exp(-t * HEAD_DECAY);
    float body = BODY_GAIN * exp(-t * mix(BODY_LO, BODY_HI, k));
    energy += (head + body) * mix(AMP_LO, 1.0, k) * falloff * reach * vary;
  }


  // The master envelope scales energy BEFORE quantization, so on release the
  // whole field cools down through the ramp instead of fading in place. The
  // per-cell brightness lottery is applied here too \u2014 after saturation \u2014 so
  // it spreads cells across the whole ramp instead of being washed out once
  // energy pegs: most cells sit dim-to-mid, a minority run hot, the darkest
  // stay barely lit. Skew (pow) pushes the distribution toward dark.
  // Each cell drifts between two personal brightness identities on its own
  // slow, randomly-phased cycle, so which cells read bright or dark keeps
  // redistributing \u2014 the mosaic never freezes into a fixed pattern.
  float lumA = hash21(cell + 8.8 + u_seed);
  float lumB = hash21(cell + 88.8 + u_seed);
  float lumDrift = 0.5 + 0.5 * sin(u_time * 0.35 + lumA * 6.2832);
  float lum = pow(mix(lumA, lumB, lumDrift), 1.9);
  // A faint coherent wave keeps drifting right\u2192left between pulses, with a
  // touch of per-cell phase scatter so it reads as current, not as a bar.
  float stream = 0.9 + 0.16 * sin(u_time * 1.3 + cell.x * 0.45 + lumB * 2.0);
  float e = clamp(energy, 0.0, 1.0) * u_fade * mix(0.16, 1.0, lum) * stream
    * u_energyGain;

  // The charged surface: a left-edge\u2192handle gradient living in the same
  // cells, revealed by the same wavefront and the same envelope. Deeper
  // toward the handle; nothing where the front hasn't reached.
  float g = clamp(v_uv.x / max(u_pos * u_resolution.x, 1.0), 0.0, 1.0);
  vec3 chargeColor = mix(u_charge0.rgb, u_charge1.rgb, g);
  // The bed factor lets the charge spill into the gaps (light mode's
  // continuous dark ground) while the cells still sit a notch deeper, so the
  // grid stays legible inside the bed without bright gap-lines cutting it up.
  float bedMask = mix(u_bedFill, 1.0, cellMask);
  float chargeA = u_chargeMax * pow(g, u_chargeRamp) * charged * u_fade
    * bedMask * mix(u_charge0.a, u_charge1.a, g);

  // Discrete 5-step ramp for the energy on top \u2014 never a continuous gradient.
  // Empty at rest: energy IS visibility.
  float lv = step(0.04, e) + step(0.2, e) + step(0.4, e) + step(0.6, e) + step(0.8, e);
  // Linear alpha climb from the mode's floor \u2014 every step participates, so
  // the right-to-left intensity progression reads in both modes.
  float alpha = lv <= 0.0 ? 0.0 : mix(u_inkFloor, u_inkCeil, (lv - 1.0) / 4.0);

  // Only the hottest cells breathe \u2014 slow, shallow, never in unison.
  if (lv >= 5.0) {
    float period = BREATH_BASE + BREATH_VARY * hash21(cell + 3.1 + u_seed);
    float phase = hash21(cell + 5.5 + u_seed) * 6.2832;
    alpha *= 1.0 - BREATH_DIP * 0.5 * (1.0 + sin(u_time * 6.2832 / period + phase));
  }

  // Energy over charge (premultiplied), on a transparent canvas \u2014 the slider
  // fill shows through wherever neither paints.
  vec3 ink = mix(u_fg2, u_fg, pow(lv / 5.0, RAMP_POW));
  // Hue scatter: each cell draws a stable lottery ticket; the top of the
  // range leans blue, the bottom leans pink, the middle keeps the base
  // purple ramp. Tint alphas of 0 bypass this entirely.
  float hueSel = hash21(cell + 27.9 + u_seed);
  ink = mix(ink, u_tintA.rgb, u_tintA.a * smoothstep(0.62, 0.95, hueSel));
  // Pink leans the bottom of the range. Written as an inverted forward
  // smoothstep (1 - smoothstep(0.05, 0.38, \u2026)) rather than a descending one
  // (smoothstep(0.38, 0.05, \u2026)): GLSL leaves smoothstep undefined when
  // edge0 >= edge1, and a NaN here would survive the alpha-0 multiply in dark
  // mode and corrupt the ink. The polynomial's S(1-t) = 1-S(t) symmetry makes
  // this form bit-identical to the intended descending ramp.
  ink = mix(ink, u_tintB.rgb, u_tintB.a * (1.0 - smoothstep(0.05, 0.38, hueSel)));
  float eA = alpha * cellMask;
  vec3 col = ink * eA + chargeColor * chargeA * (1.0 - eA);
  float a = eA + chargeA * (1.0 - eA);
  if (a <= 0.0) {
    fragColor = vec4(0.0);
    return;
  }
  fragColor = vec4(col, a);
}
`);if(!u){o.isContextLost()||(t.current=null,i(!1));return}let p=()=>{o.useProgram(u);let s=o.createBuffer();o.bindBuffer(o.ARRAY_BUFFER,s),o.bufferData(o.ARRAY_BUFFER,de,o.STATIC_DRAW);let d=o.getAttribLocation(u,"a_position");o.enableVertexAttribArray(d),o.vertexAttribPointer(d,2,o.FLOAT,!1,0,0);let f=o.getUniformLocation(u,"u_time"),p=o.getUniformLocation(u,"u_resolution"),m=o.getUniformLocation(u,"u_seed"),h=o.getUniformLocation(u,"u_pos"),g=o.getUniformLocation(u,"u_charge0"),_=o.getUniformLocation(u,"u_charge1"),v=o.getUniformLocation(u,"u_bedFill"),y=o.getUniformLocation(u,"u_chargeMax"),b=o.getUniformLocation(u,"u_chargeRamp"),x=o.getUniformLocation(u,"u_inkFloor"),S=o.getUniformLocation(u,"u_inkCeil"),te=o.getUniformLocation(u,"u_energyGain"),C=o.getUniformLocation(u,"u_tintA"),w=o.getUniformLocation(u,"u_tintB"),T=o.getUniformLocation(u,"u_fg"),ne=o.getUniformLocation(u,"u_fg2"),re=o.getUniformLocation(u,"u_burstTime[0]"),ie=o.getUniformLocation(u,"u_burstCenter[0]"),E=o.getUniformLocation(u,"u_burstGain[0]"),ae=o.getUniformLocation(u,"u_fade");o.clearColor(0,0,0,0),o.uniform3fv(T,[.72,.59,1]),o.uniform3fv(ne,[1,1,1]),o.uniform1f(ae,0),o.uniform1f(m,0),o.uniform1f(h,1),o.uniform4f(g,.62,.5,.92,1),o.uniform4f(_,.35,.25,.6,1),o.uniform1f(v,0),o.uniform1f(y,.85),o.uniform1f(b,1.1),o.uniform1f(x,.08),o.uniform1f(S,.85),o.uniform1f(te,1),o.uniform4f(C,0,0,0,0),o.uniform4f(w,0,0,0,0);let D=new Float32Array(8).fill(-1e3),O=new Float32Array(16),k=new Float32Array(8);o.uniform1fv(re,D),o.uniform2fv(ie,O),o.uniform1fv(E,k);let A=0,j=!1;l=0;let M=0,oe=0,N=e.ownerDocument,P=ee(N),ce=P.requestAnimationFrame.bind(P),F=P.cancelAnimationFrame.bind(P),fe=!0,pe=1,I=1,L=(t,n,r)=>{let i=Math.max(1,t),a=Math.max(1,n);if(i!==pe||a!==I){let e=i/pe,t=a/I;for(let n=0;n<8;n++)O[n*2]*=e,O[n*2+1]*=t;o.uniform2fv(ie,O),pe=i,I=a,fe=!0}let s=Math.max(1,Math.round(t*r)),c=Math.max(1,Math.round(n*r)),l=s*c;if(l>ue){let e=Math.sqrt(ue/l);s=Math.max(1,Math.round(s*e)),c=Math.max(1,Math.round(c*e))}(e.width!==s||e.height!==c)&&(e.width=s,e.height=c,fe=!0)},R=0,z=-1,B=0,V=!1,H=-1/0,U=-1/0,W=.45;c=!1;let G=(e,t)=>Math.min((.15+.7*e)*(.45+.55*t),1),me=()=>{fe&&=(o.viewport(0,0,e.width,e.height),o.uniform2f(p,pe,I),!1),o.uniform1f(f,R),o.uniform1f(h,Math.max(l,.02)),o.clear(o.COLOR_BUFFER_BIT),o.drawArrays(o.TRIANGLES,0,6)},he=()=>R-H<5,ge=e=>{let t=z<0?0:Math.max(0,(e-z)*.001);if(R+=t,z=e,M=j?Math.min(M+t/.7,1):Math.max(M-t/.85,0),oe=j?oe+t:0,j&&R-H>W){let e=Math.min(oe/1.6,1);W=.3+Math.random()*.45,q(G(l,e)*(.85+Math.random()*.3),l+(Math.random()-.5)*.08)}let n=M*M*(3-2*M);o.uniform1f(ae,n),me(),(j||he()&&M>0)&&!N.hidden?B=ce(ge):V=!1},_e=()=>{V||(V=!0,z=-1,B=ce(ge))},ve=()=>{V&&(V=!1,F(B))},ye=new(P.ResizeObserver??ResizeObserver)(t=>{let n=t[0],r=n.devicePixelContentBoxSize?.[0];if(r){let e=P.devicePixelRatio||1;L(r.inlineSize/e,r.blockSize/e,e)}else{let t=n.borderBoxSize?.[0]??n.contentBoxSize?.[0],r=t?.inlineSize??e.clientWidth,i=t?.blockSize??e.clientHeight;L(r,i,P.devicePixelRatio||1)}me()});ye.observe(e);let be=P.matchMedia("(prefers-reduced-motion: reduce)"),xe=typeof document>"u"?null:document.documentElement,Se=()=>be.matches||xe?.getAttribute("data-reduce-motion")==="true",Ce=()=>{j=!1,H=-1/0,U=-1/0,M=0,D.fill(-1e3),o.uniform1fv(re,D),ve(),o.uniform1f(ae,0),me()},we=()=>{Ae(),j=!0,oe=0,q(G(l,0),l)},Te=()=>{N.hidden?Ce():c&&!j&&!Se()?we():he()&&_e()};N.addEventListener("visibilitychange",Te);let Ee=()=>{N.hidden||(Se()?(j||V)&&Ce():c&&!j&&we())};be.addEventListener("change",Ee);let K=null;xe&&(K=new MutationObserver(Ee),K.observe(xe,{attributes:!0,attributeFilter:["data-reduce-motion"]}));let De=()=>{j&&(Ae(),V||me())},Oe=new P.MutationObserver(De);Oe.observe(N.documentElement,{attributes:!0,attributeFilter:["data-mode"],subtree:!0});let ke=P.matchMedia("(prefers-color-scheme: dark)");ke.addEventListener("change",De),r.current=De,i(!0);let q=(e,t)=>{D[A]=R,O[A*2]=t*pe,O[A*2+1]=I*(.35+Math.random()*.3),k[A]=e,A=(A+1)%8,o.uniform1fv(re,D),o.uniform2fv(ie,O),o.uniform1fv(E,k),H=R,U=P.performance.now(),N.hidden||_e()},J=null,Ae=()=>{J??=le(e.ownerDocument);let t=P.getComputedStyle(e),r=(e,t)=>J?.(e)??t,i=r(t.color,[.72,.59,1,1]),a=r(t.outlineColor,[1,1,1,1]);o.uniform3f(T,i[0],i[1],i[2]),o.uniform3f(ne,a[0],a[1],a[2]),o.uniform4f(g,...r(t.borderTopColor,[.62,.5,.92,1])),o.uniform4f(_,...r(t.borderBottomColor,[.35,.25,.6,1])),o.uniform4f(C,...r(t.textDecorationColor,[0,0,0,0])),o.uniform4f(w,...r(t.columnRuleColor,[0,0,0,0]));let s=t.colorScheme??"",c=s.includes("dark")?"dark":s.includes("light")?"light":n(),l=se[c];o.uniform1f(v,l.bedFill),o.uniform1f(y,l.chargeMax),o.uniform1f(b,l.chargeRamp),o.uniform1f(x,l.inkFloor),o.uniform1f(S,l.inkCeil),o.uniform1f(te,l.gain)};t.current={pressStart:e=>{c=!0,l=e,!Se()&&(Ae(),P.performance.now()-U>5e3&&M<=0&&(D.fill(-1e3),o.uniform1fv(re,D),o.uniform1f(m,Math.random()*512)),j=!0,oe=0,q(G(e,0),e))},pressEnd:e=>{c=!1,j&&(j=!1,l=e,N.hidden||_e())}},L(e.clientWidth||1,e.clientHeight||1,P.devicePixelRatio||1),me();for(let[e,n]of a)t.current?.[e](n);return a.length=0,()=>{t.current=null,r.current=null,i(!1),ve(),ye.disconnect(),Oe.disconnect(),ke.removeEventListener("change",De),be.removeEventListener("change",Ee),K?.disconnect(),N.removeEventListener("visibilitychange",Te),o.deleteProgram(u),o.deleteBuffer(s)}},m=()=>{if(!o.getProgramParameter(u,o.LINK_STATUS)){o.deleteProgram(u),f=null,o.isContextLost()||(t.current=null,a.length=0,i(!1));return}f=p()};if(!s){m();return}let g=()=>{if(h=0,_=void 0,o.getProgramParameter(u,s.COMPLETION_STATUS_KHR)===!0){m();return}v()},v=()=>{e.ownerDocument.hidden?_=setTimeout(g,64):h=d.requestAnimationFrame(g)};f=()=>{h!==0&&d.cancelAnimationFrame(h),_!==void 0&&clearTimeout(_),o.deleteProgram(u)},v()},d=ee(e),f=null,p=0,m=0,h=0,g,_;e.ownerDocument.hidden?g=setTimeout(u,0):p=d.requestAnimationFrame(()=>{m=d.requestAnimationFrame(u)});let v=!1,y=e=>{if(v||t.current===null)return;v=!0,e.preventDefault();let n=t.current!==s&&c,r=l;f?.(),f=null,t.current=s,c=!1,l=0,n&&o("pressStart",r)},b=()=>{v&&(v=!1,u())};return e.addEventListener("webglcontextlost",y),e.addEventListener("webglcontextrestored",b),()=>{e.removeEventListener("webglcontextlost",y),e.removeEventListener("webglcontextrestored",b),d.cancelAnimationFrame(p),d.cancelAnimationFrame(m),g!==void 0&&clearTimeout(g),t.current=null,f?.()}}var me=(function(e,t,n){switch(e){case"chin":case"row":return n?t?G:W:t?U:H;case"rail":return t?V:B;case"composer":return t?V:z}}),ge=(function(e,t){let n=he.get(e);n===void 0&&(n=new Map,he.set(e,n));let r=n.get(t);if(r!==void 0)return r;let i=e.filter((e=>S(e.id)?t:k([e]).length>0)),a=i.length===e.length?e:i;return n.set(t,a),a}),oe=(function(e){let $=J9(27),{offered:t,row:n,effort:r}=e,{served:i}=w("code"),a=n?.id,o=(i?.org_enforced_default_model??null)===null,s=t&&o?n?.thinking?.effort_lead:void 0,c=s!==void 0&&!j(s.runs_at)&&n?.thinking?.effort_options?.some(e=>e.id===s.runs_at)?s:void 0,l=J1($,0,a)||J1($,1,i?.thinking_by_model)?I1($,1,Z1($,0,a===void 0?void 0:C(i?.thinking_by_model,a),a),i?.thinking_by_model):$[2],u=c!==void 0&&(l?.effort_option===c.id||l?.thinking===null)&&r===c.runs_at,d;bb0:{if(a===void 0||c===void 0){d=null;break bb0}let e,t;J1($,3,c)?({runs_at:t,...e}=c,K2($,3,c,e,t)):(e=$[4],t=$[5]);let n=J2($,6,c.id,t)?I2($,6,e=>e===c.id?t:e,c.id,t):$[8],r=J2($,9,e,a)?K2($,9,e,a,t=>M(t,a,e)):$[11],i=J2($,12,c.id,u)?I2($,12,e=>u&&e&&"effort"in e?{...e,effort:c.id}:e,c.id,u):$[14],o=J2($,15,c.id,u)?I2($,15,e=>u?c.id:e,c.id,u):$[17],s=J1($,18,c.id)?I1($,18,e=>e===c.id?{followsDefault:!0}:void 0,c.id):$[19];d=J5($,20,n,u,r,i,o,s)?K5($,20,n,u,r,i,o,s,{shown:u,listed:r,config:N,thinking:i,realEffort:n,shownId:o,pick:n,saveOptions:s}):$[26]}return d});function R(t){let $=J9(9),{lit:n,mode:r,onLiveChange:i}=t,a=l(null),c=J0($,0)?K0($,0,()=>{a.current?.pressEnd(1)}):$[0],u=o(c),d=J2($,1,u,n)?K2($,1,u,n,()=>{if(n)return a.current?.pressStart(1),()=>{u()}}):$[3],f=J1($,4,n)?K1($,4,n,[n]):$[5];return s(d,f),J2($,6,r,i)?K2($,6,r,i,e(pe,{actionsRef:a,mode:r,onLiveChange:i})):$[8]}function pe(t){let $=J9(22),{actionsRef:n,mode:r,onLiveChange:i}=t,a=l(null),o=J1($,0,r)?K1($,0,r,()=>r):$[1],u=h(o),d=l(null),f=J0($,2)?K0($,2,()=>{d.current?.()}):$[2],p=J1($,3,r)?K1($,3,r,[r]):$[4];s(f,p);let m=J1($,5,i)?K1($,5,i,e=>{i?.(e)}):$[6],g=h(m),_,v;J1($,7,g)?(_=()=>{ee(a.current).WebGL2RenderingContext===void 0&&g(!1)},v=[g],K2($,7,g,_,v)):(_=$[8],v=$[9]),c(_,v);let y,b;J3($,10,n,g,u)?(y=()=>{let e=a.current;if(e)return fe(e,n,u,d,g)},b=[n,u,g],K4($,10,n,g,u,y,b)):(y=$[13],b=$[14]),s(y,b);let x=P[r];return J1($,15,x.chargedEnd)||J1($,16,x.chargedStart)||J1($,17,x.cool)||J1($,18,x.hot)||J1($,19,x.tintBlue)||J1($,20,x.tintPink)?I1($,20,Z1($,19,Z1($,18,Z1($,17,Z1($,16,Z1($,15,e("canvas",{ref:a,className:"absolute inset-0 w-full h-full pointer-events-none",style:{color:x.hot,outlineColor:x.cool,borderTopColor:x.chargedStart,borderBottomColor:x.chargedEnd,textDecorationColor:x.tintBlue,columnRuleColor:x.tintPink,borderWidth:0,borderStyle:"none"},"aria-hidden":!0}),x.chargedEnd),x.chargedStart),x.cool),x.hot),x.tintBlue),x.tintPink):$[21]}function ve(t){return e("span",{className:"epitaxy-root text-body text-primary break-words contents",children:e(L,{lit:t.atMax})})}function ye(){return e("span",{className:"epitaxy-root text-body text-primary break-words contents",children:e(L,{lit:!0})})}function be(){return e("span",{className:"epitaxy-root text-body text-primary break-words contents",children:e(L,{lit:!1})})}var Se=(function(t){let $=J9(15),i,a;J1($,0,t)?({parts:a,...i}=t,K2($,0,t,i,a)):(i=$[1],a=$[2]);let o=J1($,3,i)||J1($,4,a.trigger)?I1($,4,Z1($,3,e(Ce,{trigger:a.trigger,...i}),i),a.trigger):$[5],s=J1($,6,a.popup)?I1($,6,e(T.Popup,{...a.popup}),a.popup):$[7],c=J1($,8,a.effort)||J1($,9,a.effortOptionCount)?I1($,9,Z1($,8,a.effortOptionCount>0?e(T.Effort,{...a.effort}):null,a.effort),a.effortOptionCount):$[10];return J3($,11,o,s,c)?K3($,11,o,s,c,n(r,{children:[o,s,c]})):$[14]}),Ce=(function(t){let $=J9(32),{trigger:i,marker:o,reason:c,onShown:l,caution:u,collapse:d}=t,p=u===void 0?null:u,m=te(),h=a(),g=o?c===void 0?i.nameOverride??o.fallback:o.fallback:p&&(i.nameOverride??p.name),_=J5($,0,p?.note,g,m,o,c)?I5($,0,o===null||g===null?p?.note:c===void 0?o.original===null?m.formatMessage({defaultMessage:"This session switched to {fallback} after safeguards flagged a message. Pick a model to switch back.",id:"FnKhqM"},{fallback:g}):m.formatMessage({defaultMessage:"This session switched to {fallback} after {original}\u2019s safeguards flagged a message. Pick a model to switch back.",id:"4Zkm5m"},{fallback:g,original:o.original}):c,p?.note,g,m,o,c):$[5],v=J5($,6,m,o,_,h,c)?K5($,6,m,o,_,h,c,_===void 0?{}:c===void 0?{"data-rail-value-warning":o===null?_:m.formatMessage({defaultMessage:"Switched after a safeguards flag",id:"P6CCNW"}),"aria-describedby":h}:{"data-rail-value-warning":c,"aria-label":c}):$[11],ee=J2($,12,g,_)?K2($,12,g,_,_?n("span",{className:"text-warning",children:[g," ",e("span",{className:"inline-flex align-middle text-fill-warning",children:e(f,{name:"Warning",size:"xs"})})]}):null):$[14],y=_!==void 0&&o!==null,b,x;J2($,15,y,l)?(b=(()=>{y&&l?.()}),x=[y,l],K3($,15,y,l,b,x)):(b=$[17],x=$[18]),s(b,x);let S=ee??i.nameOverride,C=J5($,19,d,_,v,S,i)?K5($,19,d,_,v,S,i,e(T.Trigger,{...i,...v,nameOverride:S,tooltip:_,collapse:d})):$[24],w=J3($,25,_,h,c)?K3($,25,_,h,c,_!==void 0&&c===void 0?e("span",{id:h,hidden:!0,children:_}):null):$[28];return J2($,29,C,w)?K2($,29,C,w,n(r,{children:[C,w]})):$[31]});var P={light:{chargedStart:"#888edd",chargedEnd:"#8964c4",cool:"#c6c0f3",hot:"#fbedf1",tintBlue:"rgba(191, 214, 243, 0.28)",tintPink:"rgba(240, 188, 204, 0.28)"},dark:{chargedStart:"color(srgb 0.62 0.5 0.92)",chargedEnd:"color(srgb 0.35 0.25 0.6)",cool:"#ffffff",hot:"var(--cds-text-pro)",tintBlue:"transparent",tintPink:"transparent"}},se={light:{bedFill:1,chargeMax:.92,chargeRamp:.5,inkFloor:.28,inkCeil:1,gain:1.18},dark:{bedFill:0,chargeMax:.85,chargeRamp:1.1,inkFloor:.08,inkCeil:.85,gain:1}};var ue=4147200,de=new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]);var I={outer:"bg-surface-3",inner:"bg-alpha-2"},L=i(function(i){let $=J9(15),{lit:a}=i,o=u(),s=d(),[c,l]=t(null),[f]=t(a),[p,m]=t(a);a&&!p&&m(!0);let h=a&&!s&&(c===!0||c===null&&f),g=`absolute inset-0 ${I.outer} ${h?"opacity-100":"opacity-0"}`,_=s||c===!1?"none":h?"opacity 700ms ease-out":"opacity 850ms linear",v=J1($,0,_)?K1($,0,_,{transition:_}):$[1],ee=J0($,2)?K0($,2,e("span",{className:`absolute inset-0 ${I.inner}`})):$[2],y=J2($,3,g,v)?K2($,3,g,v,e("span",{className:g,style:v,children:ee})):$[5],b=J3($,6,p,a,o)?K3($,6,p,a,o,p&&e(R,{lit:a,mode:o,onLiveChange:l})):$[9],x=J1($,10,b)?K1($,10,b,e("span",{className:"absolute inset-0 [mask-image:linear-gradient(to_right,transparent_0%,black_45%)] dark:[mask-image:linear-gradient(to_right,transparent_0%,black_60%)] dark:mix-blend-plus-lighter dark:opacity-65",children:b})):$[11];return J2($,12,y,x)?K2($,12,y,x,n(r,{children:[y,x]})):$[14]});var z={shortcuts:!0,thinkingStyle:"separate"},B=z,V={...z,overflowSearch:!0},H={shortcuts:!0},U={...H,overflowSearch:!0},W={...H,overflowStyle:"inline",thinkingStyle:"inline"},G={...W,overflowSearch:!0};var he=new WeakMap;var we=i((function(t){let $=J9(146),{open:n,placement:r,triggerCollapse:i,popupWidth:a,onOpenChange:o,modal:s,disabled:c,contextModel:l,extraLongContextIds:u,onModelPick:d,onEffortPicked:f,effortOverride:h,skipEffortDefaultWrite:g,offerLeadEffort:ee,showEffortSection:C,ultracodeAvailable:w,ultracodeSeparate:T,ultracode:E,hostDefaultModel:k,hostDefaultSetByOrganization:j,effortSetByOrganization:M,environmentModelId:N,modelRestrictionFor:P,fastModeOn:se,onFastModeSelect:ce,fastModeUnavailableRow:F,finalFocus:le,effortOpen:ue,onEffortOpenChange:de,onSeparateEffortOptionCountChange:fe,catalogSurface:pe,children:I,renderList:L,modelFallback:R,modelCaution:z}=t,B=r===void 0?"composer":r,V=g!==void 0&&g,H=ee!==void 0&&ee,U=T!==void 0&&T,W=j!==void 0&&j,G=te(),he=y(b()?.account),we=v("(width < 40rem)",p()),Ee=ae(),K=pe??Ee,De=l??void 0,Oe=J3($,0,K,u,De)?K3($,0,K,u,De,{surface:K,contextModel:De,extraLongContextIds:u}):$[3],ke=x(Oe),{cdsCatalog:q,entryFor:J}=ke,Ae=F?.type,je=F?.line,Me=F?.reason,Ne=F?.cta,Pe=Ne?.copy,Fe=Ne?.intent,Y=J1($,4,ke)?K1($,4,ke,re(ke)):$[5],Ie;bb0:{if(!q){Ie=void 0;break bb0}let e=J2($,6,l,J)?K2($,6,l,J,l?J(l):void 0):$[8],t=e&&!e.unsupported?e.id:l??void 0,n=J2($,9,J,k)?K2($,9,J,k,k?J(k):void 0):$[11],r=n&&!n.unsupported?n.id:k,i=J2($,12,J,N)?K2($,12,J,N,N?J(N):void 0):$[14],a=i&&!i.unsupported?i.id:N,o,s;if(J5($,15,q,l,t,Y,M,a,r,W,G,P)||J5($,25,e?.unsupported,C,w,U,Pe,Fe,je,Me,Ae)){let n={message:G.formatMessage(O.adminSet),variant:"neutral"},i=(e=>{let i=e,o=(e=>{i={...i,...e}});e.supports_1m_context&&o({name:`${e.name} ${G.formatMessage(D.millionContextSuffix)}`});let s=e.id===t?void 0:P?.(e.id);if(s!==void 0&&o({disabled:!0,tooltip:{content:s}}),r!==void 0&&e.id===r&&!i.badge&&o({badge:{message:G.formatMessage(W?O.adminSet:O.defaultValue),variant:"neutral"}}),a!==void 0&&e.id===a&&!i.badge&&o({badge:{message:G.formatMessage({defaultMessage:"Preset",id:"EucS2p"}),variant:"neutral"}}),i.thinking){let{mode_options:r,...a}=i.thinking;if(C){let i=a.effort_options?.length?ge(a.effort_options,!!w&&!U):a.effort_options,s=e.id===t&&i?.find((e=>e.id===M)),c=s&&s.badge?.variant!=="warning"?i?.map(e=>e.badge?.variant==="warning"?e:{...e,badge:e===s?n:void 0}):i;(r?.length||c!==a.effort_options)&&o({thinking:{...a,...r?.length&&{type:i?.length?"effort":"none"},effort_options:c}})}else{let{thinking:e,...t}=i;i=t}}return e.fast_mode&&Ae!==void 0&&o({fast_mode:{...e.fast_mode,badge:void 0,options:e.fast_mode.options?.map(e=>e.id==="off"?e:{...e,description:je,badge:void 0}),disabled:!0,disabled_reason:{type:Ae,message:Me},selection_notice:Pe===void 0||Fe===void 0?null:{cta:{copy:Pe,intent:Fe}}}}),i}),c=J4($,36,q.models,l,Y,G)||J1($,40,e?.unsupported)?I1($,40,Z4($,36,l&&e?.unsupported&&q.models.length>0?{id:l,name:_e(l,G.formatMessage({defaultMessage:"Unsupported model",id:"PCrwsn"})),section:"deprecated",disabled:!0,thinking:q.models.find(e=>e.id===Y)?.thinking}:void 0,q.models,l,Y,G),e?.unsupported):$[41],u=J2($,42,q.models,c)?I2($,42,c?[...q.models,c]:q.models,q.models,c):$[44];o=q,s=u.map(i),K5($,15,q,l,t,Y,M,a,r,W,G,P),K5($,25,e?.unsupported,C,w,U,Pe,Fe,je,Me,Ae,o,s)}else o=$[34],s=$[35];Ie=J2($,45,o,s)?K2($,45,o,s,{...o,models:s}):$[47]}let X=Ie,Le=J1($,48,F)?K1($,48,F,()=>F?.onShown?.()):$[49];A(n&&F!==void 0,Le);let Z,Re,ze;if(J2($,50,q?.models,Y)||J3($,52,X?.models,E,U)){Z=X?.models.find((e=>e.id===Y));let e;J2($,58,q?.models,Y)?(e=(q?.models.find((e=>e.id===Y))?.thinking?.effort_options)?.find(Te),K2($,58,q?.models,Y,e)):e=$[60];let t=e,n;bb1:{if(!U||!E){n=void 0;break bb1}let e=t?.name||E.label,r=t?.description;n=J2($,61,e,r)||J1($,63,E.on)||J1($,64,E.set)?I1($,64,Z1($,63,Z2($,61,{label:e,description:r,checked:E.on,onCheckedChange:E.set},e,r),E.on),E.set):$[65]}Re=n,ze=U?E?E.on?ye:be:void 0:S(Z?.thinking?.effort_options?.at(-1)?.id)?ve:void 0,K1($,50,q?.models,Y),K5($,52,X?.models,E,U,Z,Re,ze)}else Z=$[55],Re=$[56],ze=$[57];let Be=ze,Q=U&&S(h??void 0)?"xhigh":h,Ve=me(B,he,we),He=H&&Ve.thinkingStyle!=="separate",Ue=J3($,66,l,Z,J)?K3($,66,l,Z,J,l&&J(l).unsupported?void 0:Z):$[69],We=oe(J3($,70,Q,He,Ue)?K3($,70,Q,He,Ue,{offered:He,row:Ue,effort:Q}):$[73]),Ge=We!==null,Ke=J4($,74,Ge,f,Q,V)?K4($,74,Ge,f,Q,V,e=>{Ge&&e===Q||f(e,{defaultWritten:!ne(V,e)})}):$[78],qe;bb2:{let e=R?.reason!==void 0;if(!R||!X||Y===void 0||!e&&_(J(R.fallbackModel).id)!==_(Y)){qe=null;break bb2}let t;if(J1($,79,J)||J1($,80,R.originalModel)||J1($,81,X.models)){let e=J(R.originalModel);t=xe(R.originalModel,e,X.models.find(t=>t.id===e.id)?.name),$[79]=J,$[80]=R.originalModel,K1($,81,X.models,t)}else t=$[82];let n=t;if(e){let e;if(J1($,83,J)||J1($,84,R.fallbackModel)||J1($,85,X.models)){let t=J(R.fallbackModel);e=xe(R.fallbackModel,t,X.models.find(e=>e.id===t.id)?.name),$[83]=J,$[84]=R.fallbackModel,K1($,85,X.models,e)}else e=$[86];let t=e;qe=J2($,87,t,n)?K2($,87,t,n,t===null||t===n?null:{original:n,fallback:t}):$[89];break bb2}let r=J1($,90,Y)||J3($,91,Z?.name,J,G)?I3($,91,Z1($,90,xe(Y,J(Y),Z?.name)??G.formatMessage({defaultMessage:"Unsupported model",id:"PCrwsn"}),Y),Z?.name,J,G):$[94];qe=J2($,95,n,r)?K2($,95,n,r,{original:n,fallback:r}):$[97]}let Je=qe,Ye=J2($,98,Je,R)?K2($,98,Je,R,Je===null?void 0:R?.reason?.(Je)):$[100],Xe=R?.reason!==void 0&&Ye===void 0?null:Je,Ze=R?.onShown,Qe=J2($,101,l,Z)?K2($,101,l,Z,Z!==void 0&&typeof l=="string"&&_(Z.id)===_(l)?Z.name:void 0):$[103],$e=J2($,104,Qe,z)?K2($,104,Qe,z,z===void 0||Qe===void 0?null:{name:Qe,note:z}):$[106],et=R!==void 0&&I===void 0,tt=X!==void 0,nt=J5($,107,$e,I,Ye,tt,et,Ze,Xe,i)?K5($,107,$e,I,Ye,tt,et,Ze,Xe,i,et?(t=>tt?e(Se,{parts:t,marker:Xe,reason:Ye,onShown:Ze,caution:$e,collapse:i}):null):I&&(t=>I(t,e(Ce,{trigger:t.trigger,marker:Xe,reason:Ye,onShown:Ze,caution:$e})))):$[115],rt=B==="row"?"min-w-0 shrink text-secondary":void 0,it=B==="composer"||B==="row"?"top":"bottom",at=B==="composer"||B==="chin"||B==="row"?"end":"start",ot=(a??(B==="rail"?"anchor":"content"))==="anchor"?"w-[var(--anchor-width)] min-w-0":void 0,st=se&&!F?"fast":"off",ct=F?m:ce,lt=F?.cta?.run;return J5($,116,We,K,l,c,ue,Be,Re,u,le,Ke,s,de,d,o,fe,n,Ve,L,nt,X,Q,V,rt,it,at,ot,st,ct,lt)?K5($,116,We,K,l,c,ue,Be,Re,u,le,Ke,s,de,d,o,fe,n,Ve,L,nt,X,Q,V,rt,it,at,ot,st,ct,lt,e(ie,{surface:"code",effortSelectionSurface:"code",effortSelectionSettled:!0,catalogSurface:K,contextModel:l,extraLongContextIds:u,onModelPick:d,onEffortPicked:Ke,effortOverride:Q,hostLeadEffort:We,skipEffortDefaultWrite:V,open:n,onOpenChange:o,modal:s,disabled:c,shapedCatalog:X,config:Ve,effortSliderOverlay:Be,effortToggle:Re,effortOpen:ue,onEffortOpenChange:de,onSeparateEffortOptionCountChange:fe,triggerVariant:"pill",className:rt,side:it,align:at,popupClassName:ot,fastMode:st,onFastModeChange:ct,onFastModeCta:lt,finalFocus:le,renderList:L,"data-testid":"epitaxy-cds-model-selector",children:nt})):$[145]}));export{we as t};;(globalThis.__idleCompileCode??=[]).push(()=>[oe,me,ge,Se,Ce,we]);