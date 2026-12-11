/** Geometry and colours of the MuleHunter mark, shared by the SVG logo and its canvas intro. */
export type Pal = { top: [string, string]; left: [string, string]; right: [string, string]; edge: string };
export const PAL: Pal[] = [
  { top: ["#cffafe", "#22e5ff"], left: ["#22d3ee", "#0284c7"], right: ["#0ea5e9", "#075985"], edge: "#a5f3fc" },   // 0 hub, cyan
  { top: ["#ffe4e6", "#ff5c84"], left: ["#fb7185", "#be123c"], right: ["#e11d48", "#881337"], edge: "#fda4af" },   // 1 mule, crimson
  { top: ["#e0f2fe", "#38bdf8"], left: ["#38bdf8", "#1d4ed8"], right: ["#2563eb", "#1e3a8a"], edge: "#7dd3fc" },   // 2 sky
  { top: ["#e0e7ff", "#a5b4fc"], left: ["#818cf8", "#4338ca"], right: ["#4f46e5", "#312e81"], edge: "#c7d2fe" },   // 3 indigo
  { top: ["#cffafe", "#22d3ee"], left: ["#22d3ee", "#0e7490"], right: ["#0891b2", "#164e63"], edge: "#67e8f9" },   // 4 teal
  { top: ["#f3e8ff", "#c084fc"], left: ["#a855f7", "#4c1d95"], right: ["#7c3aed", "#3b0764"], edge: "#e9d5ff" },   // 5 violet
];
// [x, y, half-size] in the 40×40 box; the hub sits at (20, 22)
export const NODES: [number, number, number][] = [[20, 22, 5.6], [31, 10.5, 4.8], [15.5, 8.5, 3.5], [7.5, 18.5, 4.2], [9.5, 31.5, 3.3], [31.5, 28, 4.3]];
// [from, to, kind]: p = primary beam from the hub, s = structural, v = mule→violet, h = hub→mule (the flagged link)
export const EDGES: [number, number, "p" | "s" | "v" | "h"][] = [[2, 0, "s"], [2, 3, "s"], [2, 1, "s"], [3, 4, "s"], [0, 3, "p"], [0, 4, "p"], [0, 5, "p"], [1, 5, "v"], [0, 1, "h"]];
// [from, to, colour, seconds per trip, delay]
export const PACKETS: [number, number, string, number, number][] = [[3, 0, "#a5b4fc", 2.2, 0.3], [4, 0, "#67e8f9", 2.0, 1.1], [5, 0, "#d8b4fe", 2.4, 0.7], [0, 1, "#ffffff", 1.6, 0], [0, 1, "#ff8fa3", 1.6, 0.8], [1, 5, "#ff5c84", 2.6, 1.4]];

