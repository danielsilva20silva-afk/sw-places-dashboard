import usePrefersReducedMotion from "../usePrefersReducedMotion";
import useRevealProgress from "../useRevealProgress";
import { useThemeMode } from "../useTheme";

// Slim, elegant in-app loader — the counterpart to the full-screen globe splash
// (which stays brandon-only, on the dashboard's first load). No globe, no HUD:
// just a thin progress bar with a small label. `variant="full"` centres it in
// the content area (initial loads); `variant="mini"` is a compact, unobtrusive
// inline bar for re-fetches. Progress eases toward ~90% while the fetch is in
// flight and snaps to 100% when data lands, with a brief complete beat before the
// content rises in. prefers-reduced-motion → plain bar, no flourishes.
// Used by both dashboards: styling is token-driven (var(--token, <literal>)), so
// it adopts each client's theme — brandon's tokens, or the neutral literals for
// swplaces. Callers pass a language-appropriate `label` (English for brandon's
// tabs, Portuguese for swplaces); the shared CalendarView passes an i18n label.
export default function LoadingBar({ loading, variant = "full", label = "Loading…", children }) {
  const reduced = usePrefersReducedMotion();
  useThemeMode(); // re-render on theme toggle (styling is token-driven)
  const mini = variant === "mini";

  const { pInt, showLoader, showContent, exiting } =
    useRevealProgress({ loading, reduced, beat: mini ? 0 : 160, exit: mini ? 260 : 360 });

  const revealCls = showContent && exiting && !reduced ? "b-globe-reveal" : "";
  const content = showContent ? <div className={revealCls}>{children}</div> : null;

  const loaderEl = showLoader && (
    <div className={"b-bar-loader" + (mini ? " mini" : " full") + (exiting ? " exiting" : "") + (reduced ? " reduced" : "")}>
      <div className="b-bar-inner">
        <div className="b-bar-row">
          <span className="b-bar-label">{label}</span>
          {!mini && <span className="b-bar-pct">{pInt}%</span>}
        </div>
        <div className="b-bar-track">
          <div className="b-bar-fill" style={{ width: pInt + "%" }} />
        </div>
      </div>
    </div>
  );

  return (
    <div className={"b-bar-host" + (mini ? " mini" : " full") + (showLoader ? " loading" : "")}>
      {content}
      {loaderEl}
    </div>
  );
}
