export type Disposition = "TRUE_POSITIVE" | "FALSE_POSITIVE" | "NEEDS_REVIEW";
export interface FeedbackRec { disposition: Disposition; notes: string; at: string; history: { d: Disposition; at: string }[] }
const KEY = "mulehunter.feedback";
export const fbKey = (sha: string, account: string) => `${sha.slice(0, 8)}:${account}`;
export function loadFeedback(): Record<string, FeedbackRec> { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } }
export function saveFeedback(all: Record<string, FeedbackRec>) { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; } }
export function loadAudits(): { alert_id: string; report?: { claims: { text: string }[]; removed: { text: string }[]; retries: number }; retrieved_chunk_ids: string[]; created_at: string; bundle_sha256: string }[] { try { return JSON.parse(localStorage.getItem("mulehunter.audit") ?? "[]"); } catch { return []; } }
