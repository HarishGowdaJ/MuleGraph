export type Role = "normal" | "mule" | "hub" | "source" | "sink";
export interface GNode { id: string; x: number; y: number; role: Role; label?: string }
export interface GEdge { a: number; b: number; amt: number; t: number }
export const ROLE_COLOR: Record<Role, string> = {
  normal: "#64748b", mule: "#ff3b5c", hub: "#ff9f1c", source: "#00f0ff", sink: "#8b5cf6",
};
// seeded PRNG so visuals are deterministic (mirrors the project's seed=42 ethos)
export function rng(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function acct(i: number) { return "ACC" + String(10000 + i * 37).slice(0, 5); }
