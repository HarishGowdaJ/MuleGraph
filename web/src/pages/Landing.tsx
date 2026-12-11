import { useSmoothScroll } from "../lib/useSmoothScroll";
import { ScrollProgress, CursorGlow } from "../components/Primitives";
import Nav from "../components/Nav";
import ScrollBackdrop from "../components/ScrollBackdrop";
import Hero from "../sections/Hero";
import Pipeline from "../sections/Pipeline";
import Typologies from "../sections/Typologies";
import Causality from "../sections/Causality";
import Benchmarks from "../sections/Benchmarks";
import Investigation from "../sections/Investigation";
import Architecture from "../sections/Architecture";
import Governance from "../sections/Governance";

export default function Landing() {
  useSmoothScroll();
  return (
    <>
      <ScrollBackdrop /><ScrollProgress /><CursorGlow /><Nav />
      <main id="main" tabIndex={-1}><Hero /><Pipeline /><Typologies /><Causality /><Benchmarks /><Investigation /><Architecture /><Governance /></main>
    </>
  );
}
