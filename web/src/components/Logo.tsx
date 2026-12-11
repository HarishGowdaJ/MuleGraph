import { useEffect, useId, useRef, useState } from "react";
import { runLogoIntro } from "./logoIntro";

/**
 * MuleHunter mark: six glass isometric cubes wired into a small transaction graph. A cyan hub links out to the network,
 * and the crimson cube top right is the flagged mule.
 * On first load a canvas intro (logoIntro.ts: cube lattice, whip spins, burst, glide) plays and hands over to this SVG;
 * otherwise the cubes fly out of the hub. The beams then draw in; after that the cubes bob, packets run along the beams,
 * the hub and mule cores breathe, and a radar ring pulses around the mule. Pure SVG + CSS (sections.css, .logo-mark);
 * theme-aware through CSS variables; all motion stops under prefers-reduced-motion. /favicon.svg is the still version.
 */
import { NODES, EDGES, PACKETS, PAL } from "./logoData";

let introPlayed = false;   // the intro plays once per page load, on the first logo that mounts

const cube = (x: number, y: number, s: number) => {
  const w = s * 0.866, p = (a: number[][]) => a.map((q) => q.join(",")).join(" ");
  return {
    top: p([[x, y - s], [x + w, y - s / 2], [x, y], [x - w, y - s / 2]]),
    left: p([[x - w, y - s / 2], [x, y], [x, y + s], [x - w, y + s / 2]]),
    right: p([[x, y], [x + w, y - s / 2], [x + w, y + s / 2], [x, y + s]]),
    hex: p([[x, y - s], [x + w, y - s / 2], [x + w, y + s / 2], [x, y + s], [x - w, y + s / 2], [x - w, y - s / 2]]),
  };
};

export function Logo({ size = 34 }: { size?: number }) {
  const u = useId().replace(/[^a-zA-Z0-9_-]/g, ""), id = (n: string) => `lg${u}${n}`, url = (n: string) => `url(#${id(n)})`;
  const [hx, hy] = NODES[0], [mx, my] = NODES[1];
  const [phase, setPhase] = useState<"none" | "intro" | "handed">(() => {
    if (introPlayed || typeof window === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches) return "none";
    return "intro";   // claimed in the effect below: a render React throws away (e.g. while a lazy page suspends) must not use it up
  });
  const [canvasOn, setCanvasOn] = useState(phase === "intro");
  const wrap = useRef<HTMLSpanElement>(null), cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (phase !== "intro" || !cv.current) return;
    if (introPlayed) { setPhase("none"); setCanvasOn(false); return; }
    introPlayed = true;
    const brand = wrap.current?.closest(".brand"); brand?.classList.add("brand-intro");
    const stop = runLogoIntro(cv.current, size, document.documentElement.dataset.theme === "light",
      () => { setPhase("handed"); brand?.classList.add("brand-reveal"); },
      () => { setCanvasOn(false); setTimeout(() => brand?.classList.remove("brand-intro", "brand-reveal"), 800); });
    return () => { stop(); brand?.classList.remove("brand-intro", "brand-reveal"); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={wrap} className="logo-wrap" style={{ width: size, height: size }}>
    {canvasOn && <canvas ref={cv} className="logo-intro" aria-hidden="true" style={{ width: size * 2.6, height: size * 2.6, left: size * -0.8, top: size * -0.8 }} />}
    <svg className={"logo-mark" + (phase === "intro" ? " intro" : phase === "handed" ? " intro handed" : "")} width={size} height={size} viewBox="0 0 40 40" role="img" aria-label="MuleHunter AI logo" style={phase === "none" ? undefined : { ["--t0" as string]: "2.2s" }}>
      <defs>
        {PAL.map((c, i) => (["top", "left", "right"] as const).map((f) => (
          <linearGradient key={`${i}${f}`} id={id(`g${i}${f}`)} x1="0" y1="0" x2={f === "top" ? 1 : 0.4} y2="1">
            <stop offset="0" stopColor={c[f][0]} /><stop offset="1" stopColor={c[f][1]} />
          </linearGradient>)))}
        <radialGradient id={id("hubGlow")}><stop offset="0" stopColor="#67e8f9" stopOpacity=".75" /><stop offset="1" stopColor="#00f0ff" stopOpacity="0" /></radialGradient>
        <radialGradient id={id("muleGlow")}><stop offset="0" stopColor="#ff5c84" stopOpacity=".85" /><stop offset="1" stopColor="#ff2e63" stopOpacity="0" /></radialGradient>
        <linearGradient id={id("hero")} x1={hx} y1={hy} x2={mx} y2={my} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a5f3fc" /><stop offset="1" stopColor="#ff5c84" /></linearGradient>
      </defs>

      {/* glows behind the hub and the mule, and the mule's radar ring */}
      <circle className="logo-glow logo-glow-hub" cx={hx} cy={hy} r="11" fill={url("hubGlow")} />
      <circle className="logo-glow logo-glow-mule" cx={mx} cy={my} r="9.5" fill={url("muleGlow")} />
      <g transform={`rotate(-12 ${mx} ${my})`}><ellipse className="logo-radar" cx={mx} cy={my} rx="6" ry="3.8" fill="none" stroke="#ff2e63" strokeWidth=".9" /></g>

      {/* beams, then packets running along them */}
      <g strokeLinecap="round">
        {EDGES.map(([a, b, k], i) => {
          const [x1, y1] = NODES[a], [x2, y2] = NODES[b];
          return <line key={i} className={`logo-beam logo-beam-${k}`} x1={x1} y1={y1} x2={x2} y2={y2} pathLength={100} style={{ animationDelay: `calc(var(--t0, 0s) + ${0.75 + i * 0.05}s)` }}
            stroke={k === "h" ? url("hero") : k === "v" ? "#c084fc" : k === "p" ? "#67e8f9" : "var(--lg-struct)"} strokeWidth={k === "h" ? 1.6 : k === "p" ? 1.1 : k === "v" ? 0.9 : 0.6} />;
        })}
        {PACKETS.map(([a, b, c, d, delay], i) => {
          const [x1, y1] = NODES[a], [x2, y2] = NODES[b];
          return <line key={`p${i}`} className="logo-packet" x1={x1} y1={y1} x2={x2} y2={y2} pathLength={100} stroke={c} strokeWidth={a === 0 && b === 1 ? 1.7 : 1.3} style={{ animationDuration: `${d}s`, animationDelay: `calc(var(--t0, 0s) + ${1.4 + delay}s)` }} />;
        })}
      </g>

      {/* cubes, back to front */}
      {NODES.map((n, i) => ({ n, i })).sort((a, b) => a.n[1] - b.n[1]).map(({ n: [x, y, s], i }) => {
        const c = cube(x, y, s), P = PAL[i];
        return (
          <g key={i} className={`logo-cube logo-cube-${i}`} style={{ ["--dx" as string]: `${hx - x}px`, ["--dy" as string]: `${hy - y}px`, animationDelay: `${0.05 + i * 0.07}s` }}>
            <g className="logo-bob" style={{ animationDelay: `${-i * 0.6}s`, animationDuration: `${2.6 + (i % 3) * 0.45}s` }}>
              <polygon points={c.left} fill={url(`g${i}left`)} opacity=".88" />
              <polygon points={c.right} fill={url(`g${i}right`)} opacity=".9" />
              <polygon points={c.top} fill={url(`g${i}top`)} opacity=".92" />
              {(i === 0 || i === 1) && <circle className={`logo-core logo-core-${i}`} cx={x} cy={y} r={s * 0.42} fill={i ? "#ffe4e6" : "#cffafe"} />}
              <polygon className="logo-edge" points={c.hex} fill="none" stroke={P.edge} strokeWidth=".55" strokeLinejoin="round" />
              <polyline className="logo-edge" points={`${x - s * 0.866},${y - s / 2} ${x},${y} ${x + s * 0.866},${y - s / 2}`} fill="none" stroke={P.edge} strokeWidth=".45" opacity=".8" />
              <line className="logo-edge" x1={x} y1={y} x2={x} y2={y + s} stroke={P.edge} strokeWidth=".45" opacity=".8" />
              <polygon points={c.top} fill="#fff" opacity=".16" />
            </g>
          </g>
        );
      })}
    </svg>
    </span>
  );
}
