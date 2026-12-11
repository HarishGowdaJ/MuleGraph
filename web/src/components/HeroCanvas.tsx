import { useEffect, useRef } from "react";
import { rng, ROLE_COLOR, type GNode, type GEdge } from "../lib/graph";

interface Props { mode: "normal" | "mule"; onHover?: (id: string | null) => void }
interface P { e: number; p: number; v: number; mule: boolean }

export default function HeroCanvas({ mode, onHover }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext("2d")!;
    const r = rng(42);
    const nodes: GNode[] = [], edges: GEdge[] = [];
    // background population
    for (let i = 0; i < 70; i++) nodes.push({ id: "ACC" + (10000 + i * 71), x: r(), y: r(), role: "normal" });
    // embedded mule ring: 4 feeders -> aggregator -> 4 sinks
    const cx = 0.68, cy = 0.5;
    const agg = nodes.length; nodes.push({ id: "ACC48120", x: cx, y: cy, role: "hub" });
    const feeders: number[] = [], sinks: number[] = [];
    for (let i = 0; i < 4; i++) { feeders.push(nodes.length); nodes.push({ id: "ACC" + (30211 + i * 13), x: cx - 0.2 + (r() - 0.5) * 0.06, y: cy - 0.27 + i * 0.18, role: "source" }); }
    for (let i = 0; i < 4; i++) { sinks.push(nodes.length); nodes.push({ id: "ACC" + (51907 + i * 17), x: cx + 0.2 + (r() - 0.5) * 0.06, y: cy - 0.27 + i * 0.18, role: "sink" }); }
    const muleEdges = new Set<number>();
    feeders.forEach((f) => { muleEdges.add(edges.length); edges.push({ a: f, b: agg, amt: 1, t: 0 }); });
    sinks.forEach((s) => { muleEdges.add(edges.length); edges.push({ a: agg, b: s, amt: 1, t: 0 }); });
    // sparse benign edges (nearest neighbours)
    for (let i = 0; i < 70; i++) {
      const d = nodes.slice(0, 70).map((n, j) => ({ j, d: (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 })).filter((o) => o.j !== i).sort((a, b) => a.d - b.d);
      for (let k = 0; k < 2; k++) edges.push({ a: i, b: d[k].j, amt: 1, t: 0 });
    }
    for (let i = 0; i < 12; i++) edges.push({ a: 70 + (i % 9), b: feeders[i % 4], amt: 1, t: 0 });

    const parts: P[] = [];
    let w = 0, h = 0, dpr = 1, mx = 0.5, my = 0.5, hover = -1, raf = 0, tt = 0;
    const resize = () => {
      dpr = Math.min(devicePixelRatio, 2);
      w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize(); addEventListener("resize", resize);
    const pos = (n: GNode, depth: number) => {
      const bx = n.x * w, by = n.y * h;
      return [bx + Math.sin(tt * 0.0006 + n.x * 9) * 5 + (mx - 0.5) * -22 * depth, by + Math.cos(tt * 0.0007 + n.y * 9) * 5 + (my - 0.5) * -22 * depth] as const;
    };
    const onMove = (e: PointerEvent) => {
      const b = cv.getBoundingClientRect(); mx = (e.clientX - b.left) / b.width; my = (e.clientY - b.top) / b.height;
      let best = -1, bd = 26 * 26;
      nodes.forEach((n, i) => { const [x, y] = pos(n, 1); const d = (x - (e.clientX - b.left)) ** 2 + (y - (e.clientY - b.top)) ** 2; if (d < bd) { bd = d; best = i; } });
      if (best !== hover) { hover = best; cv.style.cursor = best >= 0 ? "crosshair" : ""; onHover?.(best >= 0 ? nodes[best].id : null); }
    };
    window.addEventListener("pointermove", onMove);

    let visible = true; const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(cv);
    const frame = (t: number) => {
      if (!visible || document.hidden) { raf = requestAnimationFrame(frame); return; }
      tt = t; const mule = modeRef.current === "mule";
      ctx.clearRect(0, 0, w, h);
      // spawn
      const spawn = mule ? 0.55 : 0.18;
      if (Math.random() < spawn && parts.length < 220) {
        const useMule = mule && Math.random() < 0.7;
        const e = useMule ? [...muleEdges][Math.floor(Math.random() * muleEdges.size)] : Math.floor(Math.random() * edges.length);
        parts.push({ e, p: 0, v: (muleEdges.has(e) && mule ? 0.02 : 0.006) + Math.random() * 0.006, mule: muleEdges.has(e) && mule });
      }
      edges.forEach((e, i) => {
        const [x1, y1] = pos(nodes[e.a], 1), [x2, y2] = pos(nodes[e.b], 1);
        const isM = muleEdges.has(i) && mule;
        ctx.strokeStyle = isM ? "rgba(255,59,92,.45)" : "rgba(148,163,184,.12)"; ctx.lineWidth = isM ? 1.4 : 1;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      });
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]; p.p += p.v; if (p.p >= 1) { parts.splice(i, 1); continue; }
        const e = edges[p.e], [x1, y1] = pos(nodes[e.a], 1), [x2, y2] = pos(nodes[e.b], 1);
        const x = x1 + (x2 - x1) * p.p, y = y1 + (y2 - y1) * p.p;
        ctx.fillStyle = p.mule ? "#ff3b5c" : "#00f0ff"; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = p.mule ? 10 : 0;
        ctx.beginPath(); ctx.arc(x, y, p.mule ? 2.6 : 1.8, 0, 7); ctx.fill();
      }
      ctx.shadowBlur = 0;
      nodes.forEach((n, i) => {
        const [x, y] = pos(n, n.role === "normal" ? 0.6 : 1);
        const special = n.role !== "normal";
        const col = special && !mule && n.role !== "normal" ? "#94a3b8" : ROLE_COLOR[n.role];
        const rad = n.role === "hub" ? 8 : special ? 5 : 2.8;
        if (n.role === "hub" && mule) { const pr = 14 + Math.sin(t * 0.005) * 5; ctx.strokeStyle = "rgba(255,59,92,.5)"; ctx.beginPath(); ctx.arc(x, y, pr, 0, 7); ctx.stroke(); }
        ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = i === hover ? 20 : special && mule ? 10 : 0;
        ctx.beginPath(); ctx.arc(x, y, i === hover ? rad + 3 : rad, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        if (i === hover || (n.role === "hub" && mule)) { ctx.fillStyle = "#e2e8f0"; ctx.font = "11px JetBrains Mono, monospace"; ctx.fillText(n.id, x + 12, y - 10); }
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { io.disconnect(); cancelAnimationFrame(raf); removeEventListener("resize", resize); removeEventListener("pointermove", onMove); };
  }, [onHover]);

  return <canvas ref={ref} className="hero-canvas" role="img" aria-label="Animated transaction network showing a fan-in, fan-out money-mule ring" />;
}
