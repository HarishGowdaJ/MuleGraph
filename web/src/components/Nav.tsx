import ThemeToggle from "./ThemeToggle";
import { Logo } from "./Logo";
import { Link } from "react-router-dom";
import { motion, useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useState } from "react";

const LINKS = [["pipeline", "Pipeline"], ["typologies", "Typologies"], ["features", "Temporal Engine"], ["benchmarks", "Benchmarks"], ["investigation", "Verifier"], ["architecture", "Views & API"]] as const;

export default function Nav() {
  const [active, setActive] = useState("");
  const [hidden, setHidden] = useState(false);
  const { scrollY } = useScroll();
  useMotionValueEvent(scrollY, "change", (y) => {
    const prev = scrollY.getPrevious() ?? 0;
    setHidden(y > prev && y > 600);
  });
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin: "-45% 0px -50% 0px" });
    LINKS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);
  return (
    <motion.nav className="nav" initial={{ y: -80, opacity: 0 }} animate={{ y: hidden ? -90 : 0, opacity: 1 }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
      <a href="#hero" className="brand"><Logo size={typeof window !== "undefined" && window.innerWidth <= 480 ? 38 : 46} /><span>MULEHUNTER <b>AI</b></span></a>
      <div className="nav-links">
        {LINKS.map(([id, label]) => (
          <a key={id} href={"#" + id} className={active === id ? "active" : ""}>
            {label}
            {active === id && <motion.span layoutId="nav-underline" className="nav-underline" />}
          </a>
        ))}
      </div>
      <div className="nav-cta">
        <ThemeToggle />
        <span className="pill-status"><span className="dot" />HUMAN-IN-THE-LOOP</span>
        <Link to="/app/dataset" className="btn btn-primary" style={{ padding: "8px 15px", fontSize: ".8rem" }}>Open the app →</Link>
      </div>
    </motion.nav>
  );
}
