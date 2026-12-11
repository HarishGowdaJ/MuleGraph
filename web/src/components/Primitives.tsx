import { motion, useScroll, useSpring, useMotionValue, animate } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type CSSProperties, type MouseEvent } from "react";
import { useInView } from "../lib/useInView";

export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 120, damping: 24 });
  return <motion.div id="progress" style={{ scaleX }} />;
}

export function CursorGlow() {
  const x = useMotionValue(-999), y = useMotionValue(-999);
  const sx = useSpring(x, { stiffness: 90, damping: 20 }), sy = useSpring(y, { stiffness: 90, damping: 20 });
  useEffect(() => {
    const m = (e: PointerEvent) => { x.set(e.clientX); y.set(e.clientY); };
    window.addEventListener("pointermove", m);
    return () => window.removeEventListener("pointermove", m);
  }, [x, y]);
  return <motion.div id="glow" aria-hidden style={{ x: sx, y: sy }} />;
}

export function Reveal({ children, delay = 0, y = 32, className, style }: { children: ReactNode; delay?: number; y?: number; className?: string; style?: CSSProperties }) {
  return (
    <motion.div className={className} style={style}
      initial={{ opacity: 0, y, filter: "blur(6px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once: true, margin: "-8% 0px" }}
      transition={{ duration: 0.8, delay, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}

/** Headline that rises word-by-word. Use \n for line breaks. */
export function SplitHeading({ text, as: Tag = "h2", className }: { text: string; as?: "h1" | "h2"; className?: string }) {
  const MotionTag = motion[Tag];
  let i = 0;
  return (
    <MotionTag className={className} initial="hidden" whileInView="show" viewport={{ once: true, margin: "-10% 0px" }}
      transition={{ staggerChildren: 0.05 }} aria-label={text.replace("\n", " ")}>
      {text.split("\n").map((line, li) => (
        <span key={li} style={{ display: "block" }} aria-hidden>
          {line.split(" ").map((w) => (
            <span key={i++} style={{ display: "inline-block", overflow: "hidden", verticalAlign: "bottom", paddingBottom: ".08em", marginRight: ".26em" }}>
              <motion.span style={{ display: "inline-block" }}
                variants={{ hidden: { y: "110%", rotate: 4 }, show: { y: 0, rotate: 0 } }}
                transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}>{w}</motion.span>
            </span>
          ))}
        </span>
      ))}
    </MotionTag>
  );
}

export function CountUp({ to, decimals = 0, suffix = "", prefix = "" }: { to: number; decimals?: number; suffix?: string; prefix?: string }) {
  const [ref, inView] = useInView<HTMLSpanElement>();
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!inView) return;
    const c = animate(0, to, { duration: 1.6, ease: [0.22, 1, 0.36, 1], onUpdate: setV });
    return () => c.stop();
  }, [inView, to]);
  return <span ref={ref}>{prefix}{v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</span>;
}

/** Card with a cursor-tracking spotlight and subtle 3D tilt. */
export function SpotCard({ children, className = "", style, tilt = true }: { children: ReactNode; className?: string; style?: CSSProperties; tilt?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: MouseEvent) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect(); const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    el.style.setProperty("--mx", px * 100 + "%"); el.style.setProperty("--my", py * 100 + "%");
    if (tilt) el.style.transform = `perspective(900px) rotateX(${(0.5 - py) * 5}deg) rotateY(${(px - 0.5) * 6}deg) translateY(-3px)`;
  };
  const leave = () => { if (ref.current) ref.current.style.transform = ""; };
  return <div ref={ref} className={"card " + className} style={style} onMouseMove={move} onMouseLeave={leave}>{children}</div>;
}

/** Button that is gently pulled toward the cursor. */
export function Magnetic({ children, href, variant = "primary", onClick }: { children: ReactNode; href?: string; variant?: "primary" | "ghost" | "crimson"; onClick?: () => void }) {
  const x = useMotionValue(0), y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 220, damping: 15 }), sy = useSpring(y, { stiffness: 220, damping: 15 });
  const move = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * 0.25); y.set((e.clientY - (r.top + r.height / 2)) * 0.35);
  };
  const reset = () => { x.set(0); y.set(0); };
  const props = { className: `btn btn-${variant}`, style: { x: sx, y: sy }, onMouseMove: move, onMouseLeave: reset, whileTap: { scale: 0.95 } };
  return href ? <motion.a href={href} {...props}>{children}</motion.a> : <motion.button onClick={onClick} {...props}>{children}</motion.button>;
}
