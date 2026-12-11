import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

/* Hero visual: real bank and card-network marks (see public/logos/CREDITS.md) orbit a glowing graph core.
   Networks sit on the inner ring, banks on the outer one. Flow lines stream from every card into the core, and every
   few seconds a red "mule" pulse hops bank → core → bank while cyan pulses show ordinary card / UPI traffic.
   Pauses off-screen and in background tabs; reduced-motion users get a single still frame; no WebGL -> logo grid. */

import { MARKS, type Mark } from "./marks";

const RINGS = [
  { r: 2.1, tilt: new THREE.Euler(0.34, 0, -0.16), speed: 0.16, w: 1.02 },
  { r: 3.55, tilt: new THREE.Euler(0.22, 0, 0.1), speed: -0.07, w: 1.12 },
];
const CW = 640, CH = 400;                       // card texture size (payment-card aspect 1.6)

const isLight = () => document.documentElement.dataset.theme === "light";
const palette = () => isLight()
  ? { line: new THREE.Color("#2563eb"), glow: new THREE.Color("#1d9bf0"), core: new THREE.Color("#1d9bf0"), dust: new THREE.Color("#5b8fe0"), blend: THREE.NormalBlending, border: "rgba(29,155,240,.35)" }
  : { line: new THREE.Color("#00e5ff"), glow: new THREE.Color("#00f0ff"), core: new THREE.Color("#00f0ff"), dust: new THREE.Color("#7dd3fc"), blend: THREE.AdditiveBlending, border: "rgba(0,240,255,.55)" };
const RED = new THREE.Color("#ff3b5c");

function loadImg(src: string) {
  return new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.decoding = "async"; i.onload = () => ok(i); i.onerror = bad; i.src = src; });
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function cardTexture(img: HTMLImageElement | null, name: string, border: string) {
  const c = document.createElement("canvas"); c.width = CW; c.height = CH; const g = c.getContext("2d")!;
  const p = 14;
  g.save(); g.shadowColor = "rgba(15,23,66,.28)"; g.shadowBlur = 18; g.shadowOffsetY = 6;
  rr(g, p, p, CW - 2 * p, CH - 2 * p, 46);
  const bg = g.createLinearGradient(0, 0, CW, CH); bg.addColorStop(0, "#ffffff"); bg.addColorStop(0.55, "#f6f9ff"); bg.addColorStop(1, "#e8f0ff");
  g.fillStyle = bg; g.fill(); g.restore();
  // glass sheen + crisp border
  g.save(); rr(g, p, p, CW - 2 * p, CH - 2 * p, 46); g.clip();
  const sh = g.createLinearGradient(0, 0, CW * 0.7, CH); sh.addColorStop(0, "rgba(255,255,255,.95)"); sh.addColorStop(0.35, "rgba(255,255,255,0)"); g.fillStyle = sh; g.fillRect(0, 0, CW, CH * 0.6);
  g.restore();
  rr(g, p + 1.5, p + 1.5, CW - 2 * p - 3, CH - 2 * p - 3, 45); g.lineWidth = 3; g.strokeStyle = border; g.stroke();
  if (img) {
    const bw = CW * 0.7, bh = CH * 0.46, s = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
    const w = img.naturalWidth * s, h = img.naturalHeight * s;
    g.drawImage(img, (CW - w) / 2, CH * 0.42 - h / 2, w, h);
  }
  g.fillStyle = "#4a5578"; g.font = "600 30px Inter, system-ui, sans-serif"; g.textAlign = "center"; g.fillText(name, CW / 2, CH - 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function dotTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.25, "rgba(255,255,255,.75)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

export default function LogoOrbit({ onHover }: { onHover?: (name: string | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const hoverCb = useRef(onHover); hoverCb.current = onHover;

  useEffect(() => {
    const el = host.current; if (!el) return;
    if (!webglOK()) { setFallback(true); return; }
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let disposed = false, raf = 0, visible = true;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.className = "orbit-canvas"; el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), world = new THREE.Group(); scene.add(world);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    let pal = palette();
    const dot = dotTexture();

    // ---- core: wireframe icosahedron graph + fresnel sphere + vertex nodes ----
    const core = new THREE.Group(); world.add(core);
    const ico = new THREE.IcosahedronGeometry(0.95, 1);
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(ico), new THREE.LineBasicMaterial({ color: pal.core, transparent: true, opacity: 0.85 }));
    core.add(wire);
    const fres = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: pal.blend,
      uniforms: { c: { value: pal.core.clone() }, k: { value: 0 } },
      vertexShader: "varying vec3 n; varying vec3 v; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }",
      fragmentShader: "uniform vec3 c; uniform float k; varying vec3 n; varying vec3 v; void main(){ float f = pow(1.-max(dot(n,v),0.),2.2); vec3 col = mix(c, vec3(1.,.23,.36), k); gl_FragColor = vec4(col, f*.9 + .06 + k*.25); }",
    });
    core.add(new THREE.Mesh(new THREE.SphereGeometry(0.82, 48, 32), fres));
    const vpos = new Float32Array(ico.attributes.position.array as ArrayLike<number>);
    const nodesGeo = new THREE.BufferGeometry(); nodesGeo.setAttribute("position", new THREE.BufferAttribute(vpos, 3));
    const nodesMat = new THREE.PointsMaterial({ size: 0.16, map: dot, color: pal.core, transparent: true, depthWrite: false, blending: pal.blend });
    core.add(new THREE.Points(nodesGeo, nodesMat));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: pal.glow, transparent: true, opacity: 0.35, depthWrite: false, blending: pal.blend }));
    halo.scale.setScalar(4.2); core.add(halo);

    // ---- orbit guides ----
    const ringMats: THREE.LineBasicMaterial[] = [];
    RINGS.forEach((R) => {
      const pts: THREE.Vector3[] = []; for (let i = 0; i <= 128; i++) { const a = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R.r, 0, Math.sin(a) * R.r).applyEuler(R.tilt)); }
      const m = new THREE.LineBasicMaterial({ color: pal.line, transparent: true, opacity: 0.22 }); ringMats.push(m);
      world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m));
    });

    // ---- cards ----
    type Card = { mark: Mark; mesh: THREE.Mesh; glow: THREE.Sprite; base: number; img: HTMLImageElement | null; hot: number; scale: number; pos: THREE.Vector3 };
    const cards: Card[] = [];
    const perRing = [MARKS.filter((m) => m.ring === 0).length, MARKS.filter((m) => m.ring === 1).length];
    const idx = [0, 0];
    MARKS.forEach((mark) => {
      const R = RINGS[mark.ring], i = idx[mark.ring]++;
      const mat = new THREE.MeshBasicMaterial({ map: cardTexture(null, mark.name, pal.border), transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(R.w, R.w / 1.6), mat); mesh.userData.i = cards.length; world.add(mesh);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: pal.glow, transparent: true, opacity: 0.0, depthWrite: false, blending: pal.blend }));
      glow.scale.set(R.w * 1.55, R.w * 1.1, 1); world.add(glow);
      cards.push({ mark, mesh, glow, base: (i / perRing[mark.ring]) * Math.PI * 2 + mark.ring * 0.3, img: null, hot: 0, scale: 1, pos: new THREE.Vector3() });
    });
    const redraw = () => cards.forEach((c) => { const m = c.mesh.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.map = cardTexture(c.img, c.mark.name, pal.border); m.needsUpdate = true; });
    document.fonts?.ready.then(() => Promise.all(cards.map((c) => loadImg("/logos/" + c.mark.file).then((im) => { c.img = im; }).catch(() => {})))).then(() => { if (!disposed) { redraw(); if (reduce) frame(0); } });

    // ---- flow lines card -> core (dashes stream inward) ----
    const segs = cards.length, lpos = new Float32Array(segs * 6), lu = new Float32Array(segs * 2), lh = new Float32Array(segs * 2);
    for (let i = 0; i < segs; i++) { lu[i * 2] = 0; lu[i * 2 + 1] = 1; }
    const lgeo = new THREE.BufferGeometry();
    lgeo.setAttribute("position", new THREE.BufferAttribute(lpos, 3)); lgeo.setAttribute("u", new THREE.BufferAttribute(lu, 1)); lgeo.setAttribute("hot", new THREE.BufferAttribute(lh, 1));
    const lmat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: pal.blend,
      uniforms: { t: { value: 0 }, c: { value: pal.line.clone() }, a: { value: isLight() ? 0.55 : 0.75 } },
      vertexShader: "attribute float u; attribute float hot; varying float vu; varying float vh; void main(){ vu=u; vh=hot; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: "uniform float t; uniform vec3 c; uniform float a; varying float vu; varying float vh; void main(){ float d = smoothstep(.55,1.,fract(vu*5.-t*1.2)); float base = .18 + .82*d; vec3 col = mix(c, vec3(1.,.23,.36), vh); gl_FragColor = vec4(col, a*base*(1.-vu*.55)); }",
    });
    world.add(new THREE.LineSegments(lgeo, lmat));

    // ---- dust ----
    const DN = 420, dpos = new Float32Array(DN * 3);
    for (let i = 0; i < DN; i++) { const r = 2 + Math.random() * 5, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1); dpos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) * 0.6, r * Math.sin(ph) * Math.sin(th)], i * 3); }
    const dgeo = new THREE.BufferGeometry(); dgeo.setAttribute("position", new THREE.BufferAttribute(dpos, 3));
    const dmat = new THREE.PointsMaterial({ size: 0.05, map: dot, color: pal.dust, transparent: true, opacity: 0.8, depthWrite: false, blending: pal.blend });
    const dust = new THREE.Points(dgeo, dmat); world.add(dust);

    // ---- pulses (red = mule hop bank -> core -> bank, cyan = ordinary network -> bank) ----
    type Pulse = { s: THREE.Sprite; from: number; to: number; t0: number; dur: number; red: boolean; hit?: boolean };
    const pulses: Pulse[] = [];
    let nextRed = 1.5, nextCyan = 0.6, coreHit = 0;
    const banks = cards.map((c, i) => (c.mark.ring === 1 ? i : -1)).filter((i) => i >= 0), nets = cards.map((c, i) => (c.mark.ring === 0 ? i : -1)).filter((i) => i >= 0);
    const pick = (a: number[]) => a[Math.floor(Math.random() * a.length)];
    const spawn = (red: boolean, t: number) => {
      const from = red ? pick(banks) : pick(nets); let to = pick(banks); while (to === from) to = pick(banks);
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: red ? RED : pal.glow, transparent: true, depthWrite: false, blending: pal.blend }));
      s.scale.setScalar(red ? 0.5 : 0.32); world.add(s); pulses.push({ s, from, to, t0: t, dur: red ? 1.9 : 1.5, red });
      if (red) cards[from].hot = 1;
    };

    // ---- interaction ----
    const pointer = new THREE.Vector2(0, 0), target = new THREE.Vector2(0, 0), ray = new THREE.Raycaster();
    let hovered = -1;
    const onMove = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); target.copy(pointer);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(cards.map((c) => c.mesh))[0];
      const h = hit ? (hit.object.userData.i as number) : -1;
      if (h !== hovered) { hovered = h; renderer.domElement.style.cursor = h >= 0 ? "pointer" : ""; hoverCb.current?.(h >= 0 ? cards[h].mark.name : null); }
    };
    const onLeave = () => { target.set(0, 0); if (hovered >= 0) { hovered = -1; hoverCb.current?.(null); } };
    renderer.domElement.addEventListener("pointermove", onMove); renderer.domElement.addEventListener("pointerleave", onLeave);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
      renderer.setSize(w, h, false); camera.aspect = w / h;
      const fit = w / h < 1 ? 13.2 / (w / h) ** 0.6 : 11.6;     // keep the outer ring in frame on narrow screens
      camera.position.set(0, fit * 0.3, fit); camera.lookAt(0, -0.25, 0); camera.updateProjectionMatrix();
      if (reduce) frame(0);
    };
    const ro = new ResizeObserver(resize); ro.observe(el);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !reduce && !raf) loop(); }, { rootMargin: "100px" }); io.observe(el);
    const onVis = () => { if (!document.hidden && visible && !reduce && !raf) loop(); };
    document.addEventListener("visibilitychange", onVis);
    const onTheme = () => {
      pal = palette();
      wire.material.color.copy(pal.core); fres.uniforms.c.value.copy(pal.core); nodesMat.color.copy(pal.core); (halo.material as THREE.SpriteMaterial).color.copy(pal.glow);
      ringMats.forEach((m) => m.color.copy(pal.line)); lmat.uniforms.c.value.copy(pal.line); lmat.uniforms.a.value = isLight() ? 0.55 : 0.75; dmat.color.copy(pal.dust);
      for (const m of [fres, nodesMat, halo.material, lmat, dmat, ...cards.map((c) => c.glow.material)] as THREE.Material[]) { m.blending = pal.blend; m.needsUpdate = true; }
      redraw(); if (reduce) frame(0);
    };
    window.addEventListener("mh-theme", onTheme);

    const tmp = new THREE.Vector3(), corePos = new THREE.Vector3();
    const clock = new THREE.Clock();
    function frame(t: number) {
      // gentle parallax toward the pointer
      world.rotation.y += ((target.x * 0.35) - world.rotation.y) * 0.05;
      world.rotation.x += ((-target.y * 0.12) - world.rotation.x) * 0.05;
      core.rotation.y = t * 0.25; core.rotation.x = Math.sin(t * 0.3) * 0.2;
      coreHit *= 0.94; fres.uniforms.k.value = coreHit; (halo.material as THREE.SpriteMaterial).opacity = 0.3 + coreHit * 0.4;
      halo.scale.setScalar(4.2 + Math.sin(t * 1.4) * 0.15 + coreHit * 0.8);
      dust.rotation.y = t * 0.02;

      cards.forEach((c, i) => {
        const R = RINGS[c.mark.ring], a = c.base + t * R.speed;
        c.pos.set(Math.cos(a) * R.r, Math.sin(t * 0.8 + i) * 0.08, Math.sin(a) * R.r).applyEuler(R.tilt);
        c.mesh.position.copy(c.pos); c.glow.position.copy(c.pos);
        c.mesh.quaternion.copy(camera.quaternion).premultiply(world.quaternion.clone().invert());
        const depth = (c.pos.z + R.r) / (2 * R.r);                         // 0 back .. 1 front
        const want = (hovered === i ? 1.22 : 1) * (0.78 + depth * 0.3); c.scale += (want - c.scale) * 0.12; c.mesh.scale.setScalar(c.scale);
        (c.mesh.material as THREE.MeshBasicMaterial).opacity = 0.74 + depth * 0.26;
        c.mesh.renderOrder = Math.round(depth * 100) + 10;
        c.hot *= 0.985;
        const gm = c.glow.material as THREE.SpriteMaterial; gm.color.copy(pal.glow).lerp(RED, Math.min(1, c.hot * 1.4)); gm.opacity = (hovered === i ? 0.5 : 0.08 + depth * 0.1) + c.hot * 0.42;
        lpos.set([c.pos.x, c.pos.y, c.pos.z, 0, 0, 0], i * 6); lh[i * 2] = lh[i * 2 + 1] = Math.min(1, c.hot);
      });
      lgeo.attributes.position.needsUpdate = true; lgeo.attributes.hot.needsUpdate = true; lgeo.computeBoundingSphere();
      lmat.uniforms.t.value = t;

      if (!reduce) {
        if (t > nextRed) { spawn(true, t); nextRed = t + 2.6 + Math.random() * 1.6; }
        if (t > nextCyan) { spawn(false, t); nextCyan = t + 0.7 + Math.random() * 0.6; }
      }
      for (let k = pulses.length - 1; k >= 0; k--) {
        const p = pulses[k], u = (t - p.t0) / p.dur;
        if (u >= 1) { world.remove(p.s); p.s.material.dispose(); if (p.red) cards[p.to].hot = 1; pulses.splice(k, 1); continue; }
        const A = cards[p.from].pos, B = cards[p.to].pos;
        if (u < 0.5) tmp.lerpVectors(A, corePos, u * 2); else { if (p.red && !p.hit) { p.hit = true; coreHit = 1; } tmp.lerpVectors(corePos, B, (u - 0.5) * 2); }
        p.s.position.copy(tmp); p.s.material.opacity = Math.sin(u * Math.PI) * 0.9 + 0.1;
      }
      renderer.render(scene, camera);
    }
    function loop() {
      raf = 0; if (disposed || !visible || document.hidden) return;
      frame(clock.getElapsedTime()); raf = requestAnimationFrame(loop);
    }
    resize();
    if (reduce) frame(0); else loop();

    return () => {
      disposed = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      document.removeEventListener("visibilitychange", onVis); window.removeEventListener("mh-theme", onTheme);
      scene.traverse((o) => {
        const m = o as THREE.Mesh; m.geometry?.dispose();
        const mats = (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) as THREE.Material[];
        mats.forEach((x) => { (x as THREE.MeshBasicMaterial).map?.dispose(); x.dispose(); });
      });
      dot.dispose(); renderer.dispose(); renderer.domElement.remove();
    };
  }, []);

  return (
    <div ref={host} className="logo-orbit" role="img" aria-label="Animated orbit of bank and card-network logos linked to a central graph core">
      {fallback && <div className="orbit-fallback">{MARKS.map((m) => <span key={m.file} className="orbit-chip"><img src={"/logos/" + m.file} alt={m.name} loading="lazy" /></span>)}</div>}
    </div>
  );
}
