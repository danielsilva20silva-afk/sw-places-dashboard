import { useEffect, useRef, useState } from "react";

// Shared smoothed-progress + reveal state machine for the brandon loaders
// (the full-screen globe splash and the slim in-app bar). While `loading` is true,
// progress eases toward ~90%; when loading flips false it snaps to 100%, holds a
// brief COMPLETE beat, then runs an exit/reveal window before settling to "done".
// Every post-finish phase is DERIVED from elapsed-since-doneAt, so there are no
// chained timeouts to be orphaned by a re-render or React StrictMode's double-invoke.
// `beat`/`exit` (ms) tune the finish choreography; prefers-reduced-motion collapses
// the easing and the beat. Returns the flags the loader components render from.
export default function useRevealProgress({ loading, reduced, beat = 340, exit = 560 }) {
  const [phase, setPhase] = useState(() => (loading ? "loading" : "done")); // loading | complete | revealing | done
  const [doneAt, setDoneAt] = useState(loading ? null : 0);
  const progRef = useRef(loading ? 0 : 100);
  const [progress, setProgress] = useState(progRef.current);

  // Ease progress toward ~90% while loading is in flight.
  useEffect(() => {
    if (phase !== "loading" || reduced) return;
    let raf, last = performance.now(), stop = false;
    const tick = (now) => {
      if (stop) return;
      const dt = Math.min(now - last, 120); last = now;
      progRef.current += (90 - progRef.current) * (1 - Math.exp(-dt / 1100));
      setProgress(progRef.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { stop = true; cancelAnimationFrame(raf); };
  }, [phase, reduced]);

  // Mark the moment loading finishes (or reset when it re-starts).
  useEffect(() => {
    if (loading) {
      if (doneAt !== null) { progRef.current = 0; setProgress(0); setPhase("loading"); setDoneAt(null); }
    } else if (doneAt === null) {
      progRef.current = 100; setProgress(100); setDoneAt(performance.now());
    }
  }, [loading, doneAt]);

  // Derive phase from time since the load finished: COMPLETE beat → exit → done.
  useEffect(() => {
    if (loading || doneAt === null) return;
    const BEAT = reduced ? 0 : beat;
    const EXIT = reduced ? 280 : exit;
    let raf = 0, stop = false, lastPh = "";
    const tick = () => {
      if (stop) return;
      const e = performance.now() - doneAt;
      const ph = e < BEAT ? "complete" : e < BEAT + EXIT ? "revealing" : "done";
      if (ph !== lastPh) { lastPh = ph; setPhase(ph); }
      if (ph !== "done") raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { stop = true; cancelAnimationFrame(raf); };
  }, [loading, doneAt, reduced, beat, exit]);

  const showLoader = phase !== "done";
  const showContent = phase === "revealing" || phase === "done";
  const exiting = phase === "revealing";
  return { phase, progress, pInt: Math.floor(progress), showLoader, showContent, exiting };
}
