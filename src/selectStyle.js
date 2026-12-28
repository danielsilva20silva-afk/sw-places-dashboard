import { hasFeature } from "./config/index.js";

// Brandon-only: give <select> a custom chevron that sits *inside* the field with
// room to breathe. Native selects render the OS chevron flush against the right
// edge with no padding, so the value text can touch the arrow (see Properties
// filters). LeadsTab already ships its own chevron; this covers the rest of
// brandon's selects (Properties filters, campaign modal, segment builder, event
// modal, lead form) with the same geometry.
//
// Gated behind the `styledSelects` feature flag (brandon only). For swplaces this
// is an empty object, so spreading `...selectChevron` adds nothing — the native
// select renders exactly as before. Chevron colour adapts to the active brandon
// theme via `--select-chevron` (theme.css); the fallback matches LeadsTab's #666.
export const selectChevron = hasFeature("styledSelects")
  ? {
      appearance: "none",
      WebkitAppearance: "none",
      MozAppearance: "none",
      backgroundImage:
        "var(--select-chevron, url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23666' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E\"))",
      backgroundRepeat: "no-repeat",
      backgroundPosition: "right 12px center",
      backgroundSize: "12px 12px",
      paddingRight: 34,
    }
  : {};
