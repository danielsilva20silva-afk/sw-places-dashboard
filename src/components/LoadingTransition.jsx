import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import LoadingGlobe from "./LoadingGlobe";
import usePrefersReducedMotion from "../usePrefersReducedMotion";
import { useThemeMode, currentTheme } from "../useTheme";

// Orchestrates the brandon globe loader → content transition. While `loading` is
// true it shows the globe (FULL = globe + HUD + progress; MINI = small globe + bar).
// Progress is real-but-smoothed: it eases toward ~90% while the request is in flight
// and snaps to 100% when the data lands. On 100% there's a short COMPLETE beat, then
// the loader scales up / blurs / fades (opacity+transform only) while `children`
// mount underneath and rise in with a stagger. prefers-reduced-motion collapses all
// of that to a static frame + plain crossfade. swplaces never renders this.

const STATES = [
  [0, "INITIALIZING"], [18, "CONNECTING · META"], [42, "SYNCING LEADS"],
  [74, "BUILDING PIPELINE"], [96, "FINALIZING"], [100, "COMPLETE"],
];
function stateLabel(p, phase) {
  if (p >= 100 || phase === "complete" || phase === "revealing" || phase === "done") return "COMPLETE";
  let s = STATES[0][1];
  for (const [th, name] of STATES) if (p >= th) s = name;
  return s;
}

function Hud({ n1, n2, pct }) {
  return (
    <>
      <div className="b-globe-title"><b>LOADING LEADS</b><span>SYNC {pct}%</span></div>
      <div className="b-globe-hud h1">
        <div className="bar" style={{ background: "#5ab0d8", width: 120 }} />
        <div className="box">SYNCING DATABASE
          <div className="big">{n1}</div>
          <div className="sub">RECORDS · ESTIMATED</div>
        </div>
      </div>
      <div className="b-globe-hud h2">
        <div className="bar" style={{ background: "#e8a23c", width: 70 }} />
        <div className="box">PIPELINE LINK
          <div className="big">{n2}<span style={{ fontSize: 11, opacity: 0.6 }}> %</span></div>
          <div className="sub">CHANNEL INTEGRITY</div>
        </div>
      </div>
      <div className="b-globe-hud h3">
        <div className="bar" style={{ background: "#7a8b5a", width: 46 }} />QDL · SECTOR 4
      </div>
      <span className="b-globe-corner c1" /><span className="b-globe-corner c2" />
      <span className="b-globe-corner c3" /><span className="b-globe-corner c4" />
    </>
  );
}

export default function LoadingTransition({ loading, variant = "full", contained = false, children }) {
  const reduced = usePrefersReducedMotion();
  useThemeMode(); // re-render on theme toggle
  const dark = currentTheme() === "brandon-dark";
  const mini = variant === "mini";
  const inline = mini || contained; // render in-flow (absolute) instead of a fixed portal

  const [phase, setPhase] = useState(() => (loading ? "loading" : "done")); // loading | complete | revealing | done
  const [doneAt, setDoneAt] = useState(loading ? null : 0);
  const progRef = useRef(loading ? 0 : 100);
  const [progress, setProgress] = useState(progRef.current);
  const [nums, setNums] = useState({ base: 18548, n2: 84.9 });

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

  // Animated HUD counters (full only, decorative).
  useEffect(() => {
    if (mini || phase === "done") return;
    const id = setInterval(() => {
      setNums((s) => ({
        base: Math.max(0, s.base - Math.floor(Math.random() * 160)),
        n2: 82 + Math.random() * 6,
      }));
    }, 260);
    return () => clearInterval(id);
  }, [mini, phase]);

  // Mark the moment loading finishes (or reset when it re-starts). Everything after
  // is DERIVED from elapsed-since-doneAt in the loop below, so there are no chained
  // timeouts to be orphaned by a re-render or React StrictMode's double-invoke.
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
    const BEAT = reduced || mini ? 0 : 340;         // COMPLETE hold
    const EXIT = reduced ? 280 : mini ? 340 : 560;  // fade/scale/blur out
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
  }, [loading, doneAt, reduced, mini]);

  const showLoader = phase !== "done";
  const showContent = phase === "revealing" || phase === "done";
  const exiting = phase === "revealing";
  const pInt = Math.floor(progress);

  const revealCls = showContent && exiting && !reduced ? "b-globe-reveal" : "";
  const content = showContent ? <div className={revealCls}>{children}</div> : null;

  const loaderEl = showLoader && (
    <div
      className={
        "b-globe-loader" + (mini ? " mini" : " full") + (contained ? " contained" : "") +
        (reduced ? " reduced" : "") + (exiting ? " exiting" : "")
      }
    >
      <div className="b-globe-bg" />
      <LoadingGlobe dark={dark} mini={mini} reduced={reduced} />
      {!mini && <Hud n1={(nums.base / 1000).toFixed(3)} n2={nums.n2.toFixed(1)} pct={pInt} />}
      <div className={"b-globe-prog" + (mini ? " mini" : "")}>
        <div className="track">
          {!mini && (<><span className="tick" style={{ left: "25%" }} /><span className="tick" style={{ left: "50%" }} /><span className="tick" style={{ left: "75%" }} /></>)}
          <div className="fill" style={{ width: pInt + "%" }} />
        </div>
        {!mini && (
          <div className="meta"><span>{stateLabel(progress, phase)}</span><span>{pInt}%</span></div>
        )}
      </div>
    </div>
  );

  // Inline (mini, or a contained full loader): the loader is absolutely positioned
  // inside a relative host, so it fills its container instead of the viewport.
  if (inline) {
    return (
      <div className={"b-globe-host" + (mini ? " mini" : " full") + (showLoader ? " loading" : "")}>
        {content}
        {loaderEl}
      </div>
    );
  }
  // FULL (uncontained): children flow normally; the loader is a fixed, viewport-
  // covering overlay portaled to <body> so no transformed/blurred ancestor clips it.
  return (
    <>
      {content}
      {loaderEl && createPortal(loaderEl, document.body)}
    </>
  );
}
