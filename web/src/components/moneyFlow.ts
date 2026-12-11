/* Money carried by a water current (canvas 2D), drawn over the liquid shader behind the landing sections.
   - Items (₹500 notes, coins, BTC tokens, wallets, cards) ride a slowly-turning flow field, bob and tilt with it.
   - Notes ripple like paper floating in water (drawn in vertical strips displaced by a travelling wave).
   - Scrolling pushes the current: items stream out of one edge and fresh ones enter from the other.
   - On a new section, a small wave of new items surfaces with ripple rings while the oldest drift away. */

type Kind = "note" | "coin" | "usd" | "eur" | "btc" | "wallet" | "card";
type Item = { kind: Kind; x: number; y: number; vx: number; vy: number; rot: number; vr: number; z: number; w: number; a: number; born: number; life: number; leaving: number; seed: number };
type Ripple = { x: number; y: number; t0: number; z: number };

const svg = (body: string, w: number, h: number) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;
const coin = (id: string, sym: string, c0: string, c1: string, c2: string, ink: string) => svg(
  `<defs><radialGradient id="${id}" cx="35%" cy="30%"><stop offset="0" stop-color="${c0}"/><stop offset=".45" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient></defs>
   <circle cx="32" cy="32" r="29" fill="url(#${id})" stroke="${c2}" stroke-width="2"/><circle cx="32" cy="32" r="22.5" fill="none" stroke="${c0}" stroke-opacity=".8" stroke-width="1.4" stroke-dasharray="2 3"/>
   <text x="32" y="42" text-anchor="middle" font-size="27" font-weight="800" fill="${ink}" font-family="Inter,Arial,sans-serif">${sym}</text>
   <ellipse cx="24" cy="18" rx="10" ry="5" fill="#fff" fill-opacity=".35" transform="rotate(-25 24 18)"/>`, 64, 64);
const SRC: Record<Exclude<Kind, "note">, string> = {
  coin: coin("g1", "₹", "#fff6c9", "#f5c542", "#a16207", "#7c2d12"),
  usd: coin("g2", "$", "#fff6c9", "#eab308", "#854d0e", "#713f12"),
  eur: coin("g3", "€", "#f1f5f9", "#cbd5e1", "#64748b", "#334155"),
  btc: coin("g4", "₿", "#ffd9a8", "#f7931a", "#9a3412", "#ffffff"),
  wallet: svg(`<defs><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#4c1d95"/></linearGradient></defs>
    <rect x="12" y="3" width="52" height="22" rx="4" fill="#86efac" stroke="#166534" stroke-width="1.5" transform="rotate(-9 38 14)"/>
    <rect x="4" y="14" width="70" height="46" rx="10" fill="url(#w)" stroke="#2e1065" stroke-width="2"/>
    <rect x="50" y="28" width="26" height="18" rx="6" fill="#ddd6fe" stroke="#2e1065" stroke-width="1.5"/><circle cx="60" cy="37" r="3.5" fill="#4c1d95"/>
    <path d="M10 22h50" stroke="#fff" stroke-opacity=".25" stroke-width="3" stroke-linecap="round"/>`, 80, 64),
  card: svg(`<defs><linearGradient id="k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#1e3a8a"/></linearGradient></defs>
    <rect x="2" y="2" width="96" height="60" rx="9" fill="url(#k)" stroke="#1e3a8a" stroke-width="1.5"/><rect x="12" y="18" width="16" height="12" rx="2.5" fill="#fde68a"/>
    <rect x="12" y="40" width="50" height="5" rx="2.5" fill="#e0f2fe" fill-opacity=".8"/><circle cx="76" cy="46" r="7" fill="#f87171" fill-opacity=".9"/><circle cx="84" cy="46" r="7" fill="#fbbf24" fill-opacity=".9"/>
    <path d="M2 14 L98 2" stroke="#fff" stroke-opacity=".18" stroke-width="10"/>`, 100, 64),
};
// relative widths (px at depth 1) and spawn weights: notes are the hero motif
const SIZE: Record<Kind, number> = { note: 150, coin: 46, usd: 42, eur: 40, btc: 50, wallet: 74, card: 88 };
const WEIGHT: [Kind, number][] = [["note", 5], ["coin", 3], ["btc", 2], ["usd", 1], ["eur", 1], ["wallet", 1.4], ["card", 1.4]];

const pickKind = () => { const tot = WEIGHT.reduce((s, [, w]) => s + w, 0); let r = Math.random() * tot; for (const [k, w] of WEIGHT) { if ((r -= w) <= 0) return k; } return "note" as Kind; };

export function createMoneyFlow(canvas: HTMLCanvasElement, opts: { reduce: boolean }) {
  const g = canvas.getContext("2d")!;
  const imgs = {} as Record<Kind, HTMLImageElement>;
  const load = (k: Kind, src: string) => { const i = new Image(); i.decoding = "async"; i.src = src; imgs[k] = i; };
  load("note", "/img/note500.webp");
  (Object.keys(SRC) as Exclude<Kind, "note">[]).forEach((k) => load(k, SRC[k]));

  let W = 0, H = 0, dpr = 1, mobile = false;
  const items: Item[] = [], ripples: Ripple[] = [];
  let accent = "#00e5ff", light = false, scrollV = 0, lastSY = scrollY, lastT = 0;
  const target = () => (mobile ? 9 : 17);

  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 1.5); W = innerWidth; H = innerHeight; mobile = W < 700;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  };

  function spawn(t: number, where: "inside" | "top" | "bottom" | "left" | "right", ripple = false) {
    const kind = pickKind(), z = 0.45 + Math.random() * 0.6, w = SIZE[kind] * z * (mobile ? 0.68 : 1), m = w;
    let x = Math.random() * W, y = Math.random() * H;
    // keep the reading column clearer: favour the outer thirds for the larger, nearer items
    if (where === "inside" && z > 0.75 && !mobile) x = Math.random() < 0.5 ? Math.random() * W * 0.28 : W * 0.72 + Math.random() * W * 0.28;
    if (where === "top") y = -m; else if (where === "bottom") y = H + m; else if (where === "left") x = -m; else if (where === "right") x = W + m;
    items.push({ kind, x, y, vx: 0, vy: 0, rot: (Math.random() - 0.5) * 0.8, vr: 0, z, w, a: where === "inside" ? 0 : 1, born: t, life: 22 + Math.random() * 26, leaving: 0, seed: Math.random() * 1000 });
    if (ripple) ripples.push({ x, y, t0: t, z });
  }

  // a new section: a few new items surface with ripples, the oldest few drift off
  function wave(t: number) {
    const old = items.filter((i) => !i.leaving).sort((a, b) => a.born - b.born).slice(0, mobile ? 2 : 4);
    old.forEach((i) => { i.leaving = t; });
    for (let k = 0; k < (mobile ? 3 : 5); k++) spawn(t + k * 0.12, "inside", true);
  }

  // smooth, slowly turning current (sum of sines, cheap and divergence-light)
  const field = (x: number, y: number, t: number, s: number) => {
    const a = Math.sin(x * 0.0021 + t * 0.21 + s) + Math.cos(y * 0.0027 - t * 0.17) + Math.sin((x + y) * 0.0012 + t * 0.11);
    return [Math.cos(a) * 14 + 9, Math.sin(a) * 11 - 3];           // px/s; net drift to the right like a stream
  };

  function drawNote(img: HTMLImageElement, w: number, t: number, seed: number) {
    const h = w * (img.naturalHeight / img.naturalWidth || 0.444), N = 14, sw = img.naturalWidth / N, dw = w / N;
    for (let k = 0; k < N; k++) {
      const ph = k / N * Math.PI * 1.6 + t * 2.2 + seed;
      const dy = Math.sin(ph) * h * 0.06, sy = 1 - Math.abs(Math.cos(ph)) * 0.05;          // travelling wave + slight foreshortening
      const shade = Math.cos(ph) * 0.12;
      g.drawImage(img, k * sw, 0, sw + 0.6, img.naturalHeight, -w / 2 + k * dw, -h / 2 * sy + dy, dw + 0.6, h * sy);
      if (shade > 0.02) { g.fillStyle = `rgba(255,255,255,${shade})`; g.fillRect(-w / 2 + k * dw, -h / 2 * sy + dy, dw + 0.6, h * sy); }
      else if (shade < -0.02) { g.fillStyle = `rgba(0,20,40,${-shade})`; g.fillRect(-w / 2 + k * dw, -h / 2 * sy + dy, dw + 0.6, h * sy); }
    }
  }

  function frame(now: number) {
    const t = now / 1000;
    if (!lastT || t - lastT > 0.2) { lastSY = scrollY; scrollV = 0; lastT = t - 0.016; }   // resumed after a pause: don't read the jump as velocity
    const dt = Math.min(0.05, t - lastT); lastT = t;
    const sy = scrollY; scrollV += (Math.max(-2500, Math.min(2500, (sy - lastSY) / Math.max(dt, 0.001))) - scrollV) * 0.15; lastSY = sy;   // px/s, smoothed
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);

    // population: refill from the edge the current comes from
    const live = items.filter((i) => !i.leaving).length;
    if (!opts.reduce && live < target() && Math.random() < 0.08) {
      if (scrollV > 120) spawn(t, "bottom"); else if (scrollV < -120) spawn(t, "top");
      else spawn(t, Math.random() < 0.55 ? "left" : "inside", true);
    }

    // ripples (water surface rings)
    for (let k = ripples.length - 1; k >= 0; k--) {
      const r = ripples[k], u = (t - r.t0) / 1.8; if (u > 1) { ripples.splice(k, 1); continue; }
      if (u < 0) continue;
      for (let j = 0; j < 3; j++) {
        const v = u - j * 0.14; if (v <= 0) continue;
        g.beginPath(); g.ellipse(r.x, r.y, 12 + v * 90 * r.z, (12 + v * 90 * r.z) * 0.42, 0, 0, Math.PI * 2);
        g.strokeStyle = light ? `rgba(29,78,216,${(1 - v) * 0.28})` : `rgba(160,240,255,${(1 - v) * 0.35})`; g.lineWidth = 1.5; g.stroke();
      }
    }

    items.sort((a, b) => a.z - b.z);
    for (let k = items.length - 1; k >= 0; k--) {
      const i = items[k];
      if (!opts.reduce) {
        const [fx, fy] = field(i.x, i.y, t, i.seed * 0.001);
        // scrolling down moves content up: the current carries items up faster for nearer (bigger z) items
        const push = -scrollV * (0.25 + i.z * 0.55);
        const lx = i.leaving ? (i.x < W / 2 ? -160 : 160) : 0;
        i.vx += ((fx * (0.6 + i.z) + lx) - i.vx) * 0.04;
        i.vy += ((fy * (0.6 + i.z) + push + Math.sin(t * 1.3 + i.seed) * 6) - i.vy) * 0.08;
        i.x += i.vx * dt; i.y += i.vy * dt;
        const want = Math.atan2(i.vy, Math.max(30, Math.abs(i.vx))) * 0.35 + Math.sin(t * 0.9 + i.seed) * 0.18;
        i.vr += (want - i.rot) * 0.6 * dt; i.vr *= 0.94; i.rot += i.vr;
        const age = t - i.born;
        if (age > i.life && !i.leaving) i.leaving = t;
        i.a = i.leaving ? Math.max(0, i.a - dt * 0.5) : Math.min(1, i.a + dt * 0.8);
      } else i.a = 1;
      const m = i.w + 40;
      if (i.x < -m * 2 || i.x > W + m * 2 || i.y < -m * 2 || i.y > H + m * 2 || (i.leaving && i.a <= 0)) { items.splice(k, 1); continue; }
      const img = imgs[i.kind]; if (!img.complete || !img.naturalWidth) continue;

      g.save(); g.translate(i.x, i.y); g.rotate(i.rot);
      // quieter behind the central reading column, strongest toward the screen edges
      const off = Math.abs(i.x - W / 2) / (W / 2), edge = mobile ? 0.6 : 0.42 + 0.58 * Math.min(1, Math.max(0, (off - 0.35) / 0.4));
      g.globalAlpha = i.a * edge * (light ? 0.55 + i.z * 0.45 : 0.3 + i.z * 0.6);
      if (i.z > 0.7) { g.shadowColor = light ? "rgba(20,45,110,.25)" : accent; g.shadowBlur = light ? 18 : 22 * i.z; g.shadowOffsetY = light ? 8 : 0; }
      if (i.kind === "note") drawNote(img, i.w, t, i.seed);
      else {
        const h = i.w * (img.naturalHeight / img.naturalWidth);
        // coins spin on their axis a little (scaleX) like they're turning in the current
        const spin = i.kind === "coin" || i.kind === "usd" || i.kind === "eur" || i.kind === "btc" ? 0.55 + 0.45 * Math.abs(Math.cos(t * 0.9 + i.seed)) : 1;
        g.scale(spin, 1); g.drawImage(img, -i.w / 2, -h / 2, i.w, h);
      }
      g.restore();
    }
  }

  // initial scatter so the first section isn't empty
  resize();
  for (let k = 0; k < target(); k++) { spawn(0, "inside"); items[items.length - 1].a = opts.reduce ? 1 : 0.001; }

  return {
    frame, resize, wave: () => wave(lastT || performance.now() / 1000),
    setAccent: (c: string) => { accent = c; }, setLight: (l: boolean) => { light = l; },
  };
}
