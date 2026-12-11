/**
 * Opening sequence of the header logo (canvas, plays once per page load):
 *   0.00–0.45 s  a hollow checkerboard lattice of 14 glass cubes pops out of a flash of light
 *   0.45–2.10 s  three whip rotations (Y, X, Z) with glowing orbital trails
 *   2.10–3.00 s  the 8 outer cubes fly apart and burst into sparks; the 6 network cubes unwind and glide into the
 *                exact positions and sizes of the SVG mark (logoData.ts), which then takes over (crossfade)
 * Orthographic true-isometric camera, so a settled cube projects to the same hexagon the SVG draws.
 */
import { NODES, PAL, type Pal } from "./logoData";

export const INTRO_HANDOVER = 2.95, INTRO_END = 3.35;
const K = 2.6;                                     // canvas edge = K × logo size, centred on the logo
const YAW = Math.PI / 4, PITCH = Math.atan(Math.SQRT1_2), ISO_R = Math.sqrt(2 / 3);   // hexagon circumradius per unit edge

type V = { x: number; y: number; z: number };
const rX = (v: V, a: number): V => { const c = Math.cos(a), s = Math.sin(a); return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c }; };
const rY = (v: V, a: number): V => { const c = Math.cos(a), s = Math.sin(a); return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c }; };
const rZ = (v: V, a: number): V => { const c = Math.cos(a), s = Math.sin(a); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z }; };
const euler = (v: V, r: V) => rZ(rX(rY(v, r.y), r.x), r.z);
const cam = (v: V) => rX(rY(v, YAW), PITCH);
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const outBack = (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
const inOutExpo = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2);
const outCubic = (t: number) => 1 - (1 - t) ** 3;
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const VERTS: V[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(([x, y, z]) => ({ x: x / 2, y: y / 2, z: z / 2 }));
const FACES: { idx: number[]; n: V }[] = [
  { idx: [3, 2, 6, 7], n: { x: 0, y: 1, z: 0 } }, { idx: [0, 4, 5, 1], n: { x: 0, y: -1, z: 0 } },
  { idx: [4, 7, 6, 5], n: { x: 0, y: 0, z: 1 } }, { idx: [0, 1, 2, 3], n: { x: 0, y: 0, z: -1 } },
  { idx: [1, 5, 6, 2], n: { x: 1, y: 0, z: 0 } }, { idx: [0, 3, 7, 4], n: { x: -1, y: 0, z: 0 } },
];
// hollow checkerboard: cells of {-1,0,1}^3 with an odd coordinate sum (8 corners + 6 face centres)
const CELLS: V[] = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if ((Math.abs(x) + Math.abs(y) + Math.abs(z)) % 2) CELLS.push({ x, y, z });

export function runLogoIntro(canvas: HTMLCanvasElement, size: number, light: boolean, onHandover: () => void, onEnd: () => void): () => void {
  const C = size * K, dpr = Math.min(devicePixelRatio || 1, 2), ctx = canvas.getContext("2d");
  if (!ctx) { onHandover(); onEnd(); return () => {}; }
  canvas.width = Math.round(C * dpr); canvas.height = Math.round(C * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const f = size / 40, S = size * 0.4, ox = C / 2, oy = C / 2 + f;            // px per SVG unit, px per world unit, lattice centre
  const svg = (x: number, y: number) => ({ x: C / 2 + (x - 20) * f, y: C / 2 + (y - 20) * f });
  const blend: GlobalCompositeOperation = light ? "source-over" : "lighter";
  const LS = 0.72, LE = 0.64;                                                   // lattice spacing and cube edge (world units)

  // give each network node the lattice cell that lies closest to where it will end up
  const free = CELLS.map((_, i) => i), heroOf = new Map<number, number>();
  [...NODES.keys()].sort((a, b) => NODES[b][2] - NODES[a][2]).forEach((h) => {
    const t = svg(NODES[h][0], NODES[h][1]); let best = free[0], bd = Infinity;
    for (const i of free) { const p = cam({ x: CELLS[i].x * LS, y: CELLS[i].y * LS, z: CELLS[i].z * LS }), d = (ox + p.x * S - t.x) ** 2 + (oy - p.y * S - t.y) ** 2; if (d < bd) { bd = d; best = i; } }
    heroOf.set(best, h); free.splice(free.indexOf(best), 1);
  });
  const extraPal = [PAL[0], PAL[2], PAL[3], PAL[5], PAL[1], PAL[4], PAL[3], PAL[2]];
  const cubes = CELLS.map((c, i) => {
    const h = heroOf.get(i), len = Math.hypot(c.x, c.y, c.z) || 1;
    return { cell: c, hero: h ?? -1, pal: h != null ? PAL[h] : extraPal[i % 8], dir: { x: c.x / len, y: c.y / len, z: c.z / len }, burst: false,
      target: h != null ? { ...svg(NODES[h][0], NODES[h][1]), edge: (NODES[h][2] * f) / (ISO_R * S) } : null };
  });
  const sparks: { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; c: string }[] = [];

  function drawCube(cx: number, cy: number, edge: number, rot: V, p: Pal, alpha: number, glow: number) {
    if (alpha <= 0.01 || edge <= 0.01) return;
    const pts = VERTS.map((v) => { const q = cam(euler({ x: v.x * edge, y: v.y * edge, z: v.z * edge }, rot)); return { x: cx + q.x * S, y: cy - q.y * S }; });
    ctx!.save();
    if (glow > 0) {
      const R = edge * S * 1.5, g = ctx!.createRadialGradient(cx, cy, 0, cx, cy, R);
      g.addColorStop(0, p.top[1] + (light ? "66" : "cc")); g.addColorStop(1, p.top[1] + "00");
      ctx!.globalCompositeOperation = blend; ctx!.globalAlpha = alpha * glow; ctx!.fillStyle = g; ctx!.beginPath(); ctx!.arc(cx, cy, R, 0, 7); ctx!.fill();
      ctx!.globalCompositeOperation = "source-over";
    }
    const faces = FACES.map((F) => ({ F, n: cam(euler(F.n, rot)) })).sort((a, b) => a.n.z - b.n.z);
    for (const { F, n } of faces) {
      const q = F.idx.map((i) => pts[i]), front = n.z > 0.001;
      ctx!.beginPath(); ctx!.moveTo(q[0].x, q[0].y); for (let i = 1; i < 4; i++) ctx!.lineTo(q[i].x, q[i].y); ctx!.closePath();
      const role = n.y > 0.55 ? "top" : n.x < 0 ? "left" : "right", ys = q.map((v) => v.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (front) {
        const g = ctx!.createLinearGradient(cx, y0, cx, y1); g.addColorStop(0, p[role][0]); g.addColorStop(1, p[role][1]);
        ctx!.globalAlpha = alpha * 0.9; ctx!.fillStyle = g; ctx!.fill();
        ctx!.globalAlpha = alpha * 0.85; ctx!.strokeStyle = light ? "rgba(15,23,66,.45)" : p.edge; ctx!.lineWidth = Math.max(0.5, 0.5 * f); ctx!.lineJoin = "round"; ctx!.stroke();
      } else { ctx!.globalAlpha = alpha * 0.14; ctx!.fillStyle = p[role][1]; ctx!.fill(); }
    }
    ctx!.restore();
  }

  function arc(r: number, axis: "x" | "y" | "z", a0: number, sweep: number, color: string, alpha: number, w: number) {
    if (alpha <= 0.02) return;
    const pt = (a: number): V => axis === "y" ? { x: Math.cos(a) * r, y: Math.sin(2 * a) * 0.2, z: Math.sin(a) * r } : axis === "x" ? { x: Math.sin(2 * a) * 0.2, y: Math.cos(a) * r, z: Math.sin(a) * r } : { x: Math.cos(a) * r, y: Math.sin(a) * r, z: Math.sin(2 * a) * 0.2 };
    ctx!.save(); ctx!.globalCompositeOperation = blend; ctx!.lineCap = "round"; ctx!.strokeStyle = color;
    for (let i = 0; i < 22; i++) {
      const t0 = i / 22, t1 = (i + 1) / 22, p0 = cam(pt(a0 + sweep * t0)), p1 = cam(pt(a0 + sweep * t1)), taper = t1 ** 1.5;
      ctx!.globalAlpha = alpha * taper * (light ? 0.75 : 1); ctx!.lineWidth = Math.max(0.5, w * f * taper);
      ctx!.beginPath(); ctx!.moveTo(ox + p0.x * S, oy - p0.y * S); ctx!.lineTo(ox + p1.x * S, oy - p1.y * S); ctx!.stroke();
    }
    ctx!.restore();
  }

  let t = 0, last = performance.now(), raf = 0, handed = false, dead = false;
  const frame = (now: number) => {
    if (dead) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    ctx.clearRect(0, 0, C, C);
    canvas.style.opacity = String(1 - clamp((t - INTRO_HANDOVER) / (INTRO_END - INTRO_HANDOVER)));
    if (t >= INTRO_HANDOVER && !handed) { handed = true; onHandover(); }
    if (t >= INTRO_END) { onEnd(); return; }

    if (t < 0.45) {                                                            // genesis flash
      const k = t / 0.45, R = lerp(2, S * 1.7, outCubic(k)), g = ctx.createRadialGradient(ox, oy, 0, ox, oy, R);
      g.addColorStop(0, light ? "#ffffffee" : "#ffffff"); g.addColorStop(0.3, "#67e8f9"); g.addColorStop(0.65, "rgba(139,92,246,.35)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save(); ctx.globalCompositeOperation = blend; ctx.globalAlpha = (1 - k) * 0.9; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, R, 0, 7); ctx.fill(); ctx.restore();
    }
    const scale = t < 0.45 ? outBack(clamp(t / 0.45)) : 1;
    const w1 = inOutExpo(clamp((t - 0.45) / 0.55)), w2 = inOutExpo(clamp((t - 1.0) / 0.55)), w3 = inOutExpo(clamp((t - 1.55) / 0.55));
    const sep = inOutCubic(clamp((t - 2.1) / 0.9)), unwind = 1 - sep;
    const rot = { x: w2 * Math.PI * unwind, y: w1 * Math.PI * unwind + outCubic(clamp((t - 2.1) / 0.7)) * Math.PI * 0.5 * unwind, z: w3 * Math.PI * unwind };
    const vel = (s: number) => { const u = clamp((t - s) / 0.55); return u > 0 && u < 1 ? Math.sin(u * Math.PI) : 0; };

    const items = cubes.map((c) => {
      const lp = euler({ x: c.cell.x * LS * scale, y: c.cell.y * LS * scale, z: c.cell.z * LS * scale }, rot), lc = cam(lp);
      let x = ox + lc.x * S, y = oy - lc.y * S, edge = LE * scale, alpha = 1, key = lc.z / 1.5, glow = 0;
      if (c.target) {
        x = lerp(x, c.target.x, sep); y = lerp(y, c.target.y, sep); edge = lerp(edge, c.target.edge, sep);
        key = lerp(key, (c.target.y - C / 2) / (12 * f), sep); glow = (c.hero === 0 || c.hero === 1) ? clamp((t - 2.3) / 0.6) * 0.9 : 0;
      } else {
        const d = clamp((t - 2.15) / 0.5), push = outCubic(d) * 1.5, q = cam({ x: lp.x + c.dir.x * push, y: lp.y + c.dir.y * push, z: lp.z + c.dir.z * push });
        x = ox + q.x * S; y = oy - q.y * S; edge = LE * (1 - d * 0.85); alpha = 1 - d;
        if (d > 0.2 && !c.burst) {
          c.burst = true;
          for (let i = 0; i < 10; i++) { const a = Math.random() * 7, v = (18 + Math.random() * 50) * (size / 34); sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 8, life: 0, max: 0.55 + Math.random() * 0.6, r: (0.8 + Math.random() * 1.4) * (size / 34), c: i % 2 ? c.pal.edge : c.pal.top[1] }); }
        }
      }
      return { c, x, y, edge, alpha, key, glow };
    }).sort((a, b) => a.key - b.key);
    for (const it of items) drawCube(it.x, it.y, it.edge, rot, it.c.pal, it.alpha, it.glow);

    const v1 = vel(0.45), v2 = vel(1.0), v3 = vel(1.55);                        // orbital trails of the whips
    arc(1.95, "y", w1 * Math.PI * 1.4, -1.65, "#67e8f9", v1 * 0.85, 1.6); arc(2.15, "y", w1 * Math.PI * 1.4 + Math.PI, -1.35, "#a855f7", v1 * 0.65, 1.1);
    arc(2.0, "x", w2 * Math.PI * 1.4, -1.7, "#f472b6", v2 * 0.82, 1.5); arc(2.2, "x", w2 * Math.PI * 1.4 + Math.PI, -1.3, "#22d3ee", v2 * 0.65, 1.0);
    arc(2.05, "z", w3 * Math.PI * 1.4, -1.75, light ? "#2563eb" : "#ffffff", v3 * 0.78, 1.4); arc(2.25, "z", w3 * Math.PI * 1.4 + Math.PI, -1.4, "#818cf8", v3 * 0.68, 1.1);

    ctx.save(); ctx.globalCompositeOperation = blend;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]; s.life += dt; if (s.life >= s.max) { sparks.splice(i, 1); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 0.95; s.vy *= 0.95; const k = 1 - s.life / s.max;
      ctx.globalAlpha = k * 0.9; ctx.fillStyle = s.c; ctx.beginPath(); ctx.arc(s.x, s.y, s.r * k + 0.3, 0, 7); ctx.fill();
    }
    ctx.restore();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame((n) => { last = n; frame(n); });
  return () => { dead = true; cancelAnimationFrame(raf); };
}
