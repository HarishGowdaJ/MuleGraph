import { useEffect, useRef } from "react";
import { createMoneyFlow } from "./moneyFlow";

/* Fixed backdrop behind every landing section after the hero:
   - a liquid WebGL shader (domain-warped noise) whose three colours ease toward the palette of the section in view;
   - money carried by a water current (moneyFlow.ts): ₹500 notes, coins, BTC tokens, wallets and cards that stream with scroll.
   It is invisible over the hero (the hero keeps its own look) and fades in as the hero scrolls away.
   Half-resolution, ~30 fps, paused in background tabs; reduced-motion users get one still frame. */

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
const PAL: Record<string, [string, string, string]> = {
  pipeline: ["#00e5ff", "#2563eb", "#7c3aed"],
  typologies: ["#ff3b5c", "#ff9f1c", "#9d174d"],
  features: ["#10b981", "#06b6d4", "#0ea5e9"],
  benchmarks: ["#8b5cf6", "#6366f1", "#ec4899"],
  investigation: ["#f59e0b", "#eab308", "#06b6d4"],
  architecture: ["#3b82f6", "#22d3ee", "#10b981"],
  governance: ["#10b981", "#22d3ee", "#8b5cf6"],
};
const SECTIONS = Object.keys(PAL);

const VS = "attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }";
const FS = `precision mediump float;
uniform vec2 r; uniform float t, light, sc; uniform vec3 c1, c2, c3, base;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1.,0.)), f.x), mix(h(i+vec2(0.,1.)), h(i+1.), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int k = 0; k < 5; k++){ v += a*n(p); p = p*2.03 + vec2(1.7, 9.2); a *= .5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / r; vec2 p = uv * vec2(r.x / r.y, 1.) * 1.5; p.y -= sc;
  vec2 q = vec2(fbm(p + t*.05), fbm(p + vec2(5.2, 1.3) - t*.04));
  vec2 w = vec2(fbm(p + 3.*q + vec2(1.7, 9.2) + t*.07), fbm(p + 3.*q + vec2(8.3, 2.8) - t*.05));
  float f = fbm(p + 2.6*w);
  vec3 col = mix(c1, c2, clamp(f*f*2.2, 0., 1.));
  col = mix(col, c3, clamp(length(w)*.65 - .2, 0., 1.));
  float blob = smoothstep(.38, .82, f);
  float edge = smoothstep(.035, 0., abs(f - .56));
  vec3 dk = base + col*blob*.34 + col*edge*.3;
  vec3 lt = mix(base, mix(col, vec3(1.), .2), blob*.62) + vec3(edge*.2);
  gl_FragColor = vec4(mix(dk, lt, light), 1.);
}`;

export default function ScrollBackdrop() {
  const cv = useRef<HTMLCanvasElement>(null), wrap = useRef<HTMLDivElement>(null), fx = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = cv.current!, root = wrap.current!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    let raf = 0, last = 0, dead = false, secId = "";
    const flow = createMoneyFlow(fx.current!, { reduce });
    flow.setLight(document.documentElement.dataset.theme === "light");
    const cur = { a: hex(PAL.pipeline[0]), b: hex(PAL.pipeline[1]), c: hex(PAL.pipeline[2]) };
    let want = PAL.pipeline, light = document.documentElement.dataset.theme === "light" ? 1 : 0, lightNow = light;

    let prog: WebGLProgram | null = null; const U: Record<string, WebGLUniformLocation | null> = {};
    if (gl) {
      const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
      prog = gl.createProgram()!; gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) prog = null;
      else {
        gl.useProgram(prog); const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        for (const k of ["r", "t", "light", "sc", "c1", "c2", "c3", "base"]) U[k] = gl.getUniformLocation(prog, k);
      }
    }
    if (!prog) root.classList.add("no-gl");

    const resize = () => { const s = innerWidth < 700 ? 0.4 : 0.5; canvas.width = Math.ceil(innerWidth * s); canvas.height = Math.ceil(innerHeight * s); gl?.viewport(0, 0, canvas.width, canvas.height); flow.resize(); draw(performance.now()); };

    // which section is in view -> target palette; also exposed as a CSS variable for the motifs' glow
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && e.target.id !== secId) { const first = !secId; secId = e.target.id; want = PAL[secId]; flow.setAccent(want[0]); if (!first && !reduce) flow.wave(); } }), { rootMargin: "-45% 0px -45% 0px" });
    SECTIONS.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    const onTheme = () => { light = document.documentElement.dataset.theme === "light" ? 1 : 0; flow.setLight(light === 1); if (reduce) { lightNow = light; draw(performance.now()); } };
    window.addEventListener("mh-theme", onTheme);

    const hero = document.getElementById("hero");
    // the light theme thins its glass panel below the hero so the water shows through; it needs the hero's height
    const heroH = () => hero && document.documentElement.style.setProperty("--hero-h", hero.offsetHeight + "px");
    heroH(); const ro = new ResizeObserver(heroH); if (hero) ro.observe(hero);
    const ease = (from: RGB, to: RGB, k: number) => from.map((v, i) => v + (to[i] - v) * k) as RGB;
    function draw(now: number) {
      const sy = scrollY, hh = hero ? hero.offsetHeight : innerHeight;
      const vis = Math.min(1, Math.max(0, (sy - hh * 0.45) / (hh * 0.4)));
      root.style.opacity = String(vis);
      if (vis === 0) return;
      if (reduce || now - last >= 33) { last = now; } else { flow.frame(now); return; }     // shader ~30 fps, flow every frame
      flow.frame(now);
      if (!prog || !gl) return;
      const k = reduce ? 1 : 0.035;
      cur.a = ease(cur.a, hex(want[0]), k); cur.b = ease(cur.b, hex(want[1]), k); cur.c = ease(cur.c, hex(want[2]), k);
      lightNow += (light - lightNow) * (reduce ? 1 : 0.08);
      gl.uniform2f(U.r, canvas.width, canvas.height); gl.uniform1f(U.t, reduce ? 12 : now / 1000); gl.uniform1f(U.light, lightNow); gl.uniform1f(U.sc, sy / innerHeight * 0.35);
      gl.uniform3fv(U.c1, cur.a); gl.uniform3fv(U.c2, cur.b); gl.uniform3fv(U.c3, cur.c);
      gl.uniform3fv(U.base, lightNow > 0.5 ? [0.92, 0.95, 1] : [0.016, 0.024, 0.043]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      if (dead || document.hidden) return; draw(now);
    }
    const onScroll = () => { if (reduce) draw(performance.now()); };
    addEventListener("resize", resize); addEventListener("scroll", onScroll, { passive: true });
    resize();
    if (!reduce) raf = requestAnimationFrame(loop);
    return () => { dead = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); removeEventListener("resize", resize); removeEventListener("scroll", onScroll); window.removeEventListener("mh-theme", onTheme); gl?.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, []);

  return (
    <div ref={wrap} className="scroll-backdrop" aria-hidden="true">
      <canvas ref={cv} className="sb-liquid" />
      <canvas ref={fx} className="sb-flow" />
    </div>
  );
}
