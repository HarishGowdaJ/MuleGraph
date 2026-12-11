import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { LiveTx } from "../../shared/live";

/** Incremental force-directed money-flow graph. Nodes/edges are added as transactions stream in; suspicious clusters glow. */
export interface GraphApi { add(tx: LiveTx, particle: boolean): void; clear(): void; fit(): void }
interface Props { levels: React.MutableRefObject<Map<string, number>>; edgeLevels: React.MutableRefObject<Map<string, number>>; selected: ReadonlySet<string> | null; ghosts?: ReadonlySet<string> | null; onPick: (account: string | null) => void }
interface N { id: string; x: number; y: number; vx: number; vy: number; lastT: number; deg: number }
interface Ed { a: N; b: N; txs: string[]; lastT: number; born: number; amt: number }
interface P { a: N; b: N; t0: number; id: string }
const COL = ["#5b7a99", "#ffb02e", "#ff7a1a", "#ff3b5c"], GLOW = ["rgba(91,122,153,0)", "rgba(255,176,46,.5)", "rgba(255,122,26,.55)", "rgba(255,59,92,.65)"];
const DAY = 24 * 3600_000;

const LiveGraph = forwardRef<GraphApi, Props>(function LiveGraph({ levels, edgeLevels, selected, ghosts, onPick }, ref) {
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), tip = useRef<HTMLDivElement>(null);
  const model = useRef({ nodes: new Map<string, N>(), edges: new Map<string, Ed>(), parts: [] as P[], heat: 1, adds: 0, fit: true, view: { x: 0, y: 0, k: 1 } });
  const props = useRef({ selected, ghosts, onPick }); props.current = { selected, ghosts, onPick };

  useImperativeHandle(ref, () => ({
    add(tx, particle) {
      const m = model.current; let a = m.nodes.get(tx.src), b = m.nodes.get(tx.dst);
      const mk = (id: string, near?: N): N => { const r = Math.random() * Math.PI * 2, d = near ? 40 : 60 + Math.random() * 140; return { id, x: (near?.x ?? 0) + Math.cos(r) * d, y: (near?.y ?? 0) + Math.sin(r) * d, vx: 0, vy: 0, lastT: tx.t, deg: 0 }; };
      if (!a) m.nodes.set(tx.src, (a = mk(tx.src, b))); if (!b) m.nodes.set(tx.dst, (b = mk(tx.dst, a)));
      a.lastT = b.lastT = tx.t; a.deg++; b.deg++;
      const k = tx.src + ">" + tx.dst, ed = m.edges.get(k);
      if (ed) { ed.txs.push(tx.id); ed.lastT = tx.t; ed.amt += tx.amount; } else m.edges.set(k, { a, b, txs: [tx.id], lastT: tx.t, born: performance.now(), amt: tx.amount });
      if (particle) m.parts.push({ a, b, t0: performance.now(), id: tx.id });
      m.heat = Math.max(m.heat, 0.6);
      if (++m.adds % 40 === 0) {   // forget accounts idle for > 24 h of event time unless they belong to a flagged cluster
        for (const [id, n] of m.nodes) if (tx.t - n.lastT > DAY && !(levels.current.get(id) ?? 0)) m.nodes.delete(id);
        for (const [k2, e] of m.edges) if (!m.nodes.has(e.a.id) || !m.nodes.has(e.b.id)) m.edges.delete(k2);
      }
    },
    clear() { const m = model.current; m.nodes.clear(); m.edges.clear(); m.parts = []; m.heat = 1; m.fit = true; m.adds = 0; },
    fit() { model.current.fit = true; },
  }));

  useEffect(() => {
    const canvas = cv.current!, ctx = canvas.getContext("2d")!, box = wrap.current!, tipEl = tip.current!, m = model.current;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0, H = 0, dpr = 1, raf = 0, hover: N | null = null, drag = false, moved = false, lx = 0, ly = 0, frame = 0;
    const resize = () => { dpr = Math.min(devicePixelRatio, 2); W = box.clientWidth; H = box.clientHeight; canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    resize(); const ro = new ResizeObserver(resize); ro.observe(box);
    const toS = (x: number, y: number) => [W / 2 + (x - m.view.x) * m.view.k, H / 2 + (y - m.view.y) * m.view.k] as const;
    const lvl = (id: string) => levels.current.get(id) ?? 0;

    const step = () => {
      const ns = [...m.nodes.values()], n = ns.length; if (!n || m.heat < 0.015) return;
      const h = m.heat;
      for (let i = 0; i < n; i++) { const a = ns[i]; for (let j = i + 1; j < n; j++) { const b = ns[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.5; if (d2 > 90000) continue; const f = (900 / d2) * h, d = Math.sqrt(d2); a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f; } }
      for (const e of m.edges.values()) { const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.sqrt(dx * dx + dy * dy) + 0.01, f = (d - 55) * 0.012 * h; e.a.vx += (dx / d) * f; e.a.vy += (dy / d) * f; e.b.vx -= (dx / d) * f; e.b.vy -= (dy / d) * f; }
      for (const a of ns) { a.vx -= a.x * 0.0016; a.vy -= a.y * 0.0016; a.vx *= 0.84; a.vy *= 0.84; a.x += a.vx; a.y += a.vy; }
      m.heat *= 0.992;
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw); frame++;
      step();
      if (m.fit && m.nodes.size && frame % 6 === 0) {   // smoothly frame everything
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const n of m.nodes.values()) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
        const k = Math.min(1.6, Math.max(0.25, Math.min((W - 90) / Math.max(80, x1 - x0), (H - 90) / Math.max(80, y1 - y0))));
        m.view.k += (k - m.view.k) * 0.12; m.view.x += ((x0 + x1) / 2 - m.view.x) * 0.12; m.view.y += ((y0 + y1) / 2 - m.view.y) * 0.12;
      }
      ctx.clearRect(0, 0, W, H);
      const sel = props.current.selected, gho = props.current.ghosts, dim = sel && sel.size > 0;
      // edges
      for (const e of m.edges.values()) {
        const L = Math.max(...e.txs.slice(-3).map((t) => edgeLevels.current.get(t) ?? 0)), on = !dim || ((sel!.has(e.a.id) || !!gho?.has(e.a.id)) && (sel!.has(e.b.id) || !!gho?.has(e.b.id)));
        const [ax, ay] = toS(e.a.x, e.a.y), [bx, by] = toS(e.b.x, e.b.y);
        ctx.globalAlpha = on ? 1 : 0.1; ctx.strokeStyle = L ? COL[L] : "rgba(120,150,190,.28)"; ctx.lineWidth = L >= 2 ? 1.8 : 0.8; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        if (L >= 2) { const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, px = ax + dx * 0.7, py = ay + dy * 0.7; ctx.fillStyle = COL[L]; ctx.beginPath(); ctx.moveTo(px + ux * 5, py + uy * 5); ctx.lineTo(px - ux * 3 - uy * 3.5, py - uy * 3 + ux * 3.5); ctx.lineTo(px - ux * 3 + uy * 3.5, py - uy * 3 - ux * 3.5); ctx.closePath(); ctx.fill(); }
      }
      // particles = money moving
      m.parts = m.parts.filter((p) => now - p.t0 < 900);
      if (!reduce) for (const p of m.parts) { const u = (now - p.t0) / 900, e = u * u * (3 - 2 * u), [ax, ay] = toS(p.a.x, p.a.y), [bx, by] = toS(p.b.x, p.b.y), L = Math.max(lvl(p.a.id), lvl(p.b.id)); ctx.globalAlpha = 1 - u * 0.4; ctx.fillStyle = L >= 2 ? "#ff3b5c" : "#00f0ff"; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(ax + (bx - ax) * e, ay + (by - ay) * e, 2.6, 0, 7); ctx.fill(); ctx.shadowBlur = 0; }
      // nodes
      for (const n of m.nodes.values()) {
        const L = lvl(n.id), [x, y] = toS(n.x, n.y), r = (2.6 + Math.sqrt(Math.min(n.deg, 150)) * 0.55 + (L >= 2 ? 2 : 0)) * Math.min(1.5, Math.max(0.7, m.view.k)), gh = !!gho?.has(n.id), on = !dim || sel!.has(n.id) || gh;
        ctx.globalAlpha = on ? 1 : 0.14;
        if (L >= 1 && !reduce) { const pulse = 1 + 0.35 * Math.sin(now / (L >= 3 ? 170 : 300) + n.x); ctx.fillStyle = GLOW[L]; ctx.beginPath(); ctx.arc(x, y, r * (2.2 + pulse * (L >= 3 ? 0.9 : 0.5)), 0, 7); ctx.fill(); }
        ctx.fillStyle = COL[L]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        if (n === hover) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke(); }
        if (gh) { ctx.setLineDash([3, 3]); ctx.strokeStyle = "#a78bfa"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, r + 5 + (reduce ? 0 : Math.sin(now / 250) * 1.5), 0, 7); ctx.stroke(); ctx.setLineDash([]); }
        if ((L >= 2 || gh || n === hover || (dim && on)) && m.view.k > 0.35) { ctx.globalAlpha = on ? 0.95 : 0.2; ctx.fillStyle = "#e2e8f0"; ctx.font = "10px JetBrains Mono, monospace"; ctx.fillText(n.id, x + r + 4, y + 3); }
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);

    const pick = (ex: number, ey: number) => { let best: N | null = null, bd = 144; for (const n of m.nodes.values()) { const [x, y] = toS(n.x, n.y), d = (x - ex) ** 2 + (y - ey) ** 2; if (d < bd) { bd = d; best = n; } } return best; };
    const pos = (e: PointerEvent | WheelEvent) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
    const onMove = (e: PointerEvent) => {
      const [x, y] = pos(e);
      if (drag) { m.view.x -= (x - lx) / m.view.k; m.view.y -= (y - ly) / m.view.k; lx = x; ly = y; moved = true; m.fit = false; return; }
      hover = pick(x, y); canvas.style.cursor = hover ? "pointer" : "grab";
      if (hover) { tipEl.style.display = "block"; tipEl.style.left = Math.min(W - 190, x + 14) + "px"; tipEl.style.top = Math.max(4, y - 12) + "px"; const L = lvl(hover.id); tipEl.innerHTML = `<b>${hover.id}</b><br>${hover.deg} transfer${hover.deg === 1 ? "" : "s"} · ${["normal activity", "watching", "suspicious", "ALERT"][L]}`; } else tipEl.style.display = "none";
    };
    const onDown = (e: PointerEvent) => { [lx, ly] = pos(e); drag = true; moved = false; canvas.setPointerCapture(e.pointerId); };
    const onUp = (e: PointerEvent) => { drag = false; if (!moved) { const [x, y] = pos(e), n = pick(x, y); props.current.onPick(n ? n.id : null); } };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const [x, y] = pos(e), k0 = m.view.k, k1 = Math.min(4, Math.max(0.15, k0 * (e.deltaY < 0 ? 1.12 : 0.89))); m.view.x += (x - W / 2) / k0 - (x - W / 2) / k1; m.view.y += (y - H / 2) / k0 - (y - H / 2) / k1; m.view.k = k1; m.fit = false; };
    const onLeave = () => { hover = null; tipEl.style.display = "none"; };
    canvas.addEventListener("pointermove", onMove); canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointerup", onUp); canvas.addEventListener("wheel", onWheel, { passive: false }); canvas.addEventListener("pointerleave", onLeave);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("pointermove", onMove); canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("wheel", onWheel); canvas.removeEventListener("pointerleave", onLeave); };
  }, [levels, edgeLevels]);

  return (
    <div className="lg-wrap" ref={wrap}>
      <canvas ref={cv} className="lg-canvas" role="img" aria-label="Live transaction network. Suspicious accounts glow amber to red." />
      <div className="lg-tip mono" ref={tip} />
    </div>
  );
});
export default LiveGraph;
