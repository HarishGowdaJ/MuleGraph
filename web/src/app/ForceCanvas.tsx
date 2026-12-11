import { useEffect, useRef } from "react";
import type { GraphData } from "../../shared/graphQuery";

export interface Visual { ground: boolean }
interface SN { x: number; y: number; vx: number; vy: number; pin: boolean; i: number }
interface Pair { a: number; b: number; edges: number[] }
const GT_COL = (g?: string) => (!g ? "#475569" : g.startsWith("benign") ? "#10b981" : "#ff3b5c");
const CH_COL: Record<string, string> = { mobile: "#00f0ff", web: "#8b5cf6", api_transfer: "#ff9f1c", upi_instant: "#10b981", wire: "#ff3b5c" };

interface Props { data: GraphData; tRef: React.MutableRefObject<number>; selected: string | null; ground: boolean; minUsd: number; onSelect: (id: string | null) => void; onExpand: (id: string) => void }

export default function ForceCanvas({ data, tRef, selected, ground, minUsd, onSelect, onExpand }: Props) {
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), tip = useRef<HTMLDivElement>(null);
  const props = useRef({ selected, ground, minUsd, onSelect, onExpand }); props.current = { selected, ground, minUsd, onSelect, onExpand };

  useEffect(() => {
    const canvas = cv.current!, ctx = canvas.getContext("2d")!, box = wrap.current!, tipEl = tip.current!;
    let W = 0, H = 0, dpr = 1, raf = 0, alpha = 1, hover = -1, drag = -1, panning = false, moved = false, lx = 0, ly = 0;
    const view = { x: 0, y: 0, k: 1 };
    const n = data.nodes.length;
    // deterministic initial ring layout
    const nodes: SN[] = data.nodes.map((_, i) => { const a = (i / Math.max(1, n)) * Math.PI * 2, r = 120 + (i % 7) * 18; return { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, pin: false, i }; });
    const pm = new Map<number, Pair>();
    data.edges.forEach((e, k) => { const a = Math.min(e.s, e.d), b = Math.max(e.s, e.d), key = a * 100003 + b; let p = pm.get(key); if (!p) pm.set(key, (p = { a, b, edges: [] })); p.edges.push(k); });
    const pairs = [...pm.values()]; const linkDeg = new Float64Array(n).fill(1); for (const p of pairs) { linkDeg[p.a]++; linkDeg[p.b]++; }
    const rad = (i: number) => 3.5 + Math.sqrt(Math.min(data.nodes[i].deg, 300)) * 0.45;
    let userMoved = false, frames = 0;

    const resize = () => { dpr = Math.min(devicePixelRatio, 2); W = box.clientWidth; H = box.clientHeight; canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); view.x = W / 2; view.y = H / 2; };
    resize(); const ro = new ResizeObserver(resize); ro.observe(box);
    const toWorld = (sx: number, sy: number) => [(sx - view.x) / view.k, (sy - view.y) / view.k] as const;
    const hit = (sx: number, sy: number) => { const [wx, wy] = toWorld(sx, sy); let best = -1, bd = Infinity; nodes.forEach((nd, i) => { const d = Math.hypot(nd.x - wx, nd.y - wy), r = rad(i) + 5 / view.k; if (d < r && d < bd) { bd = d; best = i; } }); return best; };

    const step = () => {
      if (alpha < 0.005) return; alpha *= 0.985;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        let dx = nodes[j].x - nodes[i].x, dy = nodes[j].y - nodes[i].y, d2 = dx * dx + dy * dy + 0.5; const f = (3600 * alpha) / d2, d = Math.sqrt(d2);
        dx = (dx / d) * f; dy = (dy / d) * f; nodes[i].vx -= dx; nodes[i].vy -= dy; nodes[j].vx += dx; nodes[j].vy += dy;
      }
      for (const p of pairs) { const A = nodes[p.a], B = nodes[p.b]; const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) + 0.01, k = 0.3 / Math.min(linkDeg[p.a], linkDeg[p.b]), f = ((d - 85) / d) * k * alpha * 0.5; A.vx += dx * f * (linkDeg[p.b] / (linkDeg[p.a] + linkDeg[p.b])); A.vy += dy * f * (linkDeg[p.b] / (linkDeg[p.a] + linkDeg[p.b])); B.vx -= dx * f * (linkDeg[p.a] / (linkDeg[p.a] + linkDeg[p.b])); B.vy -= dy * f * (linkDeg[p.a] / (linkDeg[p.a] + linkDeg[p.b])); }
      for (const nd of nodes) { if (nd.pin) { nd.vx = nd.vy = 0; continue; } nd.vx -= nd.x * 0.012 * alpha; nd.vy -= nd.y * 0.012 * alpha; nd.vx *= 0.82; nd.vy *= 0.82; const sp = Math.hypot(nd.vx, nd.vy); if (sp > 18) { nd.vx *= 18 / sp; nd.vy *= 18 / sp; } nd.x += nd.vx; nd.y += nd.vy; }
    };

    const fit = () => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const nd of nodes) { x0 = Math.min(x0, nd.x); y0 = Math.min(y0, nd.y); x1 = Math.max(x1, nd.x); y1 = Math.max(y1, nd.y); }
      const bw = Math.max(80, x1 - x0 + 120), bh = Math.max(80, y1 - y0 + 120), k = Math.min(2.2, Math.max(0.3, Math.min(W / bw, H / bh))), tx = W / 2 - ((x0 + x1) / 2) * k, ty = H / 2 - ((y0 + y1) / 2) * k;
      view.k += (k - view.k) * 0.08; view.x += (tx - view.x) * 0.08; view.y += (ty - view.y) * 0.08;
    };
    const frame = (now: number) => {
      step(); frames++; if (!userMoved && frames > 8) fit(); const t = tRef.current, { selected: sel, ground: gt, minUsd: mu } = props.current;
      ctx.clearRect(0, 0, W, H); ctx.save(); ctx.translate(view.x, view.y); ctx.scale(view.k, view.k);
      const selIdx = sel ? data.nodes.findIndex((x) => x.id === sel) : -1; const nb = new Set<number>();
      const inU = new Float64Array(n), outU = new Float64Array(n), inC = new Uint16Array(n), outC = new Uint16Array(n), vis = new Uint16Array(n);
      for (const p of pairs) {
        const A = nodes[p.a], B = nodes[p.b]; let cnt = 0, usd = 0, recent = -1, ab = 0, ba = 0;
        for (const k of p.edges) { const e = data.edges[k]; if (e.t > t || e.usd < mu) continue; cnt++; usd += e.usd; if (t - e.t < 7_200_000) recent = k; if (e.s === p.a) ab++; else ba++; outU[e.s] += e.usd; inU[e.d] += e.usd; outC[e.s]++; inC[e.d]++; }
        if (!cnt) continue; vis[p.a] += cnt; vis[p.b] += cnt;
        const touchSel = selIdx >= 0 && (p.a === selIdx || p.b === selIdx); if (touchSel) { nb.add(p.a); nb.add(p.b); }
        const dim = selIdx >= 0 && !touchSel; const bi = ab && ba;
        const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) + 0.01, nx = -dy / d, ny = dx / d, off = bi ? 10 : 0;
        ctx.strokeStyle = touchSel ? "rgba(0,240,255,.8)" : `rgba(148,163,184,${dim ? 0.07 : Math.min(0.55, 0.18 + Math.log10(1 + usd) * 0.06)})`; ctx.lineWidth = (0.5 + Math.log10(1 + usd / cnt) * 0.7 + Math.log2(cnt) * 0.25) / Math.sqrt(view.k);
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.quadraticCurveTo((A.x + B.x) / 2 + nx * off, (A.y + B.y) / 2 + ny * off, B.x, B.y); ctx.stroke();
        // arrowheads for each direction present
        for (const [from, to, has] of [[A, B, ab], [B, A, ba]] as const) { if (!has) continue; const ex = to.x - from.x, ey = to.y - from.y, el = Math.hypot(ex, ey) + 0.01, ux = ex / el, uy = ey / el, r = rad(to.i) + 3, ax = to.x - ux * r, ay = to.y - uy * r, s = 5 / Math.sqrt(view.k); ctx.fillStyle = touchSel ? "rgba(0,240,255,.9)" : `rgba(148,163,184,${dim ? 0.12 : 0.6})`; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax - ux * s * 1.6 - uy * s, ay - uy * s * 1.6 + ux * s); ctx.lineTo(ax - ux * s * 1.6 + uy * s, ay - uy * s * 1.6 - ux * s); ctx.fill(); }
        if (recent >= 0) { const e = data.edges[recent], from = e.s === p.a ? A : B, to = e.s === p.a ? B : A, ph = ((now / 900) + recent * 0.37) % 1, col = CH_COL[e.ch] ?? "#00f0ff"; ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(from.x + (to.x - from.x) * ph, from.y + (to.y - from.y) * ph, 3 / Math.sqrt(view.k), 0, 7); ctx.fill(); ctx.shadowBlur = 0; }
      }
      nodes.forEach((nd, i) => {
        const d = data.nodes[i], r = rad(i) * (vis[i] ? 1 : 0.55), dim = selIdx >= 0 && i !== selIdx && !nb.has(i);
        const pt = inC[i] >= 2 && outC[i] >= 2 && inU[i] > 0 ? outU[i] / inU[i] : 0, ptLike = pt >= 0.8 && pt <= 1.05;
        const col = gt ? GT_COL(d.gt) : ptLike ? "#ff9f1c" : "#00f0ff";
        ctx.globalAlpha = !vis[i] ? 0.22 : dim ? 0.25 : 1; ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = i === hover || i === selIdx ? 24 : vis[i] && (ptLike || gt) ? 12 : 4;
        ctx.beginPath(); ctx.arc(nd.x, nd.y, i === hover ? r + 2 : r, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        if (ptLike && !gt && vis[i]) { ctx.strokeStyle = "rgba(255,159,28,.55)"; ctx.lineWidth = 1.2 / view.k; ctx.beginPath(); ctx.arc(nd.x, nd.y, r + 4 + Math.sin(now / 280 + i) * 1.5, 0, 7); ctx.stroke(); }
        if (i === selIdx) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 / view.k; ctx.beginPath(); ctx.arc(nd.x, nd.y, r + 5, 0, 7); ctx.stroke(); }
        ctx.globalAlpha = 1;
        if (i === selIdx || i === hover || (view.k > 1.4 && vis[i] > 3)) { ctx.fillStyle = "#e2e8f0"; ctx.font = `${11 / Math.sqrt(view.k)}px JetBrains Mono, monospace`; ctx.fillText(d.id, nd.x + r + 6, nd.y + 4); }
      });
      ctx.restore(); raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const pos = (e: PointerEvent | WheelEvent) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
    const down = (e: PointerEvent) => { userMoved = true; const [sx, sy] = pos(e); canvas.setPointerCapture(e.pointerId); moved = false; lx = sx; ly = sy; const h = hit(sx, sy); if (h >= 0) { drag = h; nodes[h].pin = true; alpha = Math.max(alpha, 0.3); } else panning = true; };
    const move = (e: PointerEvent) => {
      const [sx, sy] = pos(e);
      if (drag >= 0) { const [wx, wy] = toWorld(sx, sy); nodes[drag].x = wx; nodes[drag].y = wy; moved = true; alpha = Math.max(alpha, 0.2); }
      else if (panning) { view.x += sx - lx; view.y += sy - ly; if (Math.abs(sx - lx) + Math.abs(sy - ly) > 2) moved = true; }
      else { const h = hit(sx, sy); if (h !== hover) { hover = h; canvas.style.cursor = h >= 0 ? "pointer" : "grab"; } }
      lx = sx; ly = sy;
      if (hover >= 0 && drag < 0) { const d = data.nodes[hover]; tipEl.style.opacity = "1"; tipEl.style.transform = `translate(${sx + 14}px,${sy + 14}px)`; tipEl.textContent = `${d.id} · ${d.deg} tx${props.current.ground && d.gt ? " · " + d.gt : ""}`; } else tipEl.style.opacity = "0";
    };
    const up = (e: PointerEvent) => { canvas.releasePointerCapture(e.pointerId); if (drag >= 0) { nodes[drag].pin = false; if (!moved) props.current.onSelect(data.nodes[drag].id); } else if (!moved) props.current.onSelect(null); drag = -1; panning = false; };
    const dbl = (e: MouseEvent) => { const b = canvas.getBoundingClientRect(), h = hit(e.clientX - b.left, e.clientY - b.top); if (h >= 0) props.current.onExpand(data.nodes[h].id); };
    const wheel = (e: WheelEvent) => { e.preventDefault(); userMoved = true; const [sx, sy] = pos(e), k0 = view.k, k1 = Math.min(5, Math.max(0.25, k0 * Math.exp(-e.deltaY * 0.0012))); view.x = sx - ((sx - view.x) / k0) * k1; view.y = sy - ((sy - view.y) / k0) * k1; view.k = k1; };
    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up); canvas.addEventListener("dblclick", dbl); canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("pointerleave", () => { tipEl.style.opacity = "0"; });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("dblclick", dbl); canvas.removeEventListener("wheel", wheel); };
  }, [data, tRef]);

  return <div ref={wrap} className="fc-wrap"><canvas ref={cv} className="fc" role="img" aria-label="Interactive transaction network. Use the search box and account list to explore accounts." /><div ref={tip} className="fc-tip mono" /></div>;
}
