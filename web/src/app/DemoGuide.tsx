import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

export interface DemoStep { title: string; text: string; target?: string; waitFor?: string }
/** Caption bar for the guided demo. Steps with `waitFor` advance on their own when the event happens; the presenter can always skip. */
export default function DemoGuide({ steps, at, onNext, onExit }: { steps: DemoStep[]; at: number; onNext: () => void; onExit: () => void }) {
  const s = steps[at];
  useEffect(() => {
    if (s?.target) setTimeout(() => document.querySelector(s.target!)?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
  }, [at, s?.target]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return; if (e.key === "Escape") onExit(); else if (e.key === "ArrowRight") onNext(); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [onNext, onExit]);
  if (!s) return null;
  return createPortal(
    <AnimatePresence mode="wait">
      <motion.div key={at} className="demo-bar" role="dialog" aria-live="polite" aria-label="Guided demo" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}>
        <div className="demo-step mono">guided demo · {at + 1}/{steps.length}</div>
        <div className="demo-dots">{steps.map((_, i) => <i key={i} className={i < at ? "done" : i === at ? "on" : ""} />)}</div>
        <b className="demo-t">{s.title}</b>
        <p className="demo-x">{s.text}</p>
        <div className="demo-btns">
          {s.waitFor && <span className="mono demo-wait"><span className="spin" /> {s.waitFor}</span>}
          <button className="btn btn-ghost sm" onClick={onExit}>Exit (Esc)</button>
          <button className="btn btn-primary sm" onClick={onNext}>{at === steps.length - 1 ? "Finish" : s.waitFor ? "Skip →" : "Next →"}</button>
        </div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
