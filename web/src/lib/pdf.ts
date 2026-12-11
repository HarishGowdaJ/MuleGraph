// Minimal dependency-free PDF writer (text only, standard fonts) — runs in the browser and in Workers.
type Font = "F1" | "F2" | "F3"; // Helvetica, Courier, Helvetica-Bold
interface Line { font: Font; size: number; text: string; x: number; gap: number; rgb?: [number, number, number] }
const MAP: Record<string, string> = { "→": "->", "←": "<-", "≤": "<=", "≥": ">=", "·": "-", "—": "-", "–": "-", "…": "...", "×": "x", "“": '"', "”": '"', "‘": "'", "’": "'", "✓": "[ok]", "✗": "[x]", "↓": "in", "↑": "out", "•": "-", "≈": "~", "§": "S.", "₹": "INR ", "±": "+/-", "▲": "+", "▼": "-", "✂": "", "⇢": "->", "\u2011": "-", "\u2010": "-", "\u00a0": " ", "\u202f": " ", "\u2009": " " };
const clean = (s: string) => s.replace(/[^\x20-\x7e]/g, (c) => MAP[c] ?? "?");
const esc = (s: string) => s.replace(/[\\()]/g, (c) => "\\" + c);

export class PdfDoc {
  private lines: Line[] = [];
  constructor(private title: string, private footer: string) {}
  private wrap(text: string, font: Font, size: number, x: number) {
    const w = (font === "F2" ? 0.6 : font === "F3" ? 0.56 : 0.53) * size, max = Math.max(10, Math.floor((595 - 2 * 48 - x) / w)), out: string[] = [];
    for (const raw of clean(text).split("\n")) { let cur = ""; for (const word of raw.split(" ")) { let wd = word; while (wd.length > max) { if (cur) { out.push(cur); cur = ""; } out.push(wd.slice(0, max)); wd = wd.slice(max); } if ((cur + " " + wd).trim().length > max) { out.push(cur); cur = wd; } else cur = (cur ? cur + " " : "") + wd; } out.push(cur); }
    return out;
  }
  add(text: string, o: { font?: Font; size?: number; x?: number; gap?: number; rgb?: [number, number, number] } = {}) { const font = o.font ?? "F1", size = o.size ?? 10, x = o.x ?? 0; for (const t of this.wrap(text, font, size, x)) this.lines.push({ font, size, text: t, x, gap: o.gap ?? 0, rgb: o.rgb }); return this; }
  h1(t: string) { return this.add(t, { font: "F3", size: 18, gap: 6, rgb: [0.03, 0.4, 0.5] }); }
  h2(t: string) { return this.add(t, { font: "F3", size: 12, gap: 10, rgb: [0.1, 0.1, 0.2] }); }
  p(t: string) { return this.add(t, { size: 10 }); }
  mono(t: string, x = 8) { return this.add(t, { font: "F2", size: 8.5, x }); }
  space(n = 6) { this.lines.push({ font: "F1", size: n, text: "", x: 0, gap: 0 }); return this; }
  build(): Uint8Array {
    const pages: string[] = []; let cur: string[] = [], y = 842 - 54;
    const flush = () => { pages.push(cur.join("\n")); cur = []; y = 842 - 54; };
    for (const l of this.lines) { const lh = l.size * 1.35 + l.gap; if (y - lh < 56) flush(); y -= lh; if (l.text) { const [r, g, b] = l.rgb ?? [0.1, 0.1, 0.12]; cur.push(`BT /${l.font} ${l.size} Tf ${r} ${g} ${b} rg ${48 + l.x} ${y.toFixed(1)} Td (${esc(l.text)}) Tj ET`); } }
    flush(); const n = pages.length, objs: string[] = [];
    objs[1] = "<< /Type /Catalog /Pages 2 0 R >>"; objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ")}] /Count ${n} >>`;
    objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"; objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"; objs[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    pages.forEach((body, i) => {
      const foot = `BT /F1 8 Tf 0.45 0.45 0.5 rg 48 30 Td (${esc(clean(this.footer))}  -  page ${i + 1}/${n}) Tj ET\nBT /F1 8 Tf 0.45 0.45 0.5 rg 48 18 Td (${esc(clean(this.title))}) Tj ET`;
      const stream = body + "\n" + foot; objs[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${7 + i * 2} 0 R >>`; objs[7 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });
    let out = "%PDF-1.4\n"; const off: number[] = [];
    for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
    const xref = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + off.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return new TextEncoder().encode(out);
  }
}
