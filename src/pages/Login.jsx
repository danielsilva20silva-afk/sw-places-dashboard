import { useState } from "react";
import { branding, users as USERS } from "../config";
import { t } from "../labels";

export default function Login({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setTimeout(() => {
      const user = USERS.find(u => u.email === email && u.password === password);
      if (user) {
        // Persist the session (without the password) so it survives refresh
        const { password: _pw, ...safeUser } = user;
        localStorage.setItem("sw_places_user", JSON.stringify(safeUser));
        onLogin(safeUser);
      } else {
        setError(t("login_error"));
      }
      setLoading(false);
    }, 600);
  };

  return (
    <div style={{
      minHeight: "100vh", background: "var(--app-bg, #F8F7F4)",
      display: "flex", alignItems: "center", justifyContent: "center",
      fontFamily: "'Inter', -apple-system, sans-serif", padding: 16,
    }}>
      <div style={{ position: "relative", width: "100%", maxWidth: 380 }}>
        {/* Logo — positioned above the card without pushing it off-center */}
        <div style={{ position: "absolute", bottom: "100%", left: 0, right: 0, marginBottom: 40, textAlign: "center" }}>
          <div style={{
            width: 52, height: 52, background: branding.primaryColor, borderRadius: 14,
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 22, fontWeight: 700, color: "var(--text-strong, white)", margin: "0 auto 16px",
          }}>{branding.logoMonogram}</div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: "var(--text, #111)", margin: 0, letterSpacing: "-0.5px" }}>{branding.logoText}</h1>
          <p style={{ fontSize: 14, color: "var(--text-muted, #888)", margin: "6px 0 0" }}>{branding.tagline}</p>
        </div>

        {/* Card */}
        <div style={{ background: "var(--surface, white)", borderRadius: 20, border: "1px solid var(--border, #EBEBEB)", padding: "32px 28px", boxShadow: "var(--shadow-card, 0 4px 24px rgba(0,0,0,0.06))" }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, color: "var(--text, #111)", margin: "0 0 24px" }}>{t("login_title")}</h2>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <label style={{ fontSize: 11, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600, display: "block", marginBottom: 6 }}>
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder={branding.loginPlaceholder}
                required
                style={{
                  width: "100%", background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 10,
                  padding: "11px 14px", fontSize: 14, outline: "none", color: "var(--text, #111)",
                  boxSizing: "border-box", fontFamily: "inherit", transition: "border 0.15s",
                }}
                onFocus={e => e.target.style.borderColor = branding.primaryColor}
                onBlur={e => e.target.style.borderColor = "var(--border, #E5E5E5)"}
              />
            </div>

            <div>
              <label style={{ fontSize: 11, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600, display: "block", marginBottom: 6 }}>
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                style={{
                  width: "100%", background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 10,
                  padding: "11px 14px", fontSize: 14, outline: "none", color: "var(--text, #111)",
                  boxSizing: "border-box", fontFamily: "inherit", transition: "border 0.15s",
                }}
                onFocus={e => e.target.style.borderColor = branding.primaryColor}
                onBlur={e => e.target.style.borderColor = "var(--border, #E5E5E5)"}
              />
            </div>

            {error && (
              <div style={{ background: "var(--danger-bg, #FFF1F2)", border: "1px solid var(--danger-border, #FECDD3)", borderRadius: 10, padding: "10px 14px", fontSize: 13, color: "var(--danger, #BE123C)" }}>
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} style={{
              background: loading ? "var(--surface-2, #E5E5E5)" : "var(--btn-primary-bg, #111)", color: loading ? "var(--text-muted, #999)" : "var(--btn-primary-text, white)",
              border: "none", borderRadius: 12, padding: "13px", fontSize: 14,
              fontWeight: 600, cursor: loading ? "not-allowed" : "pointer",
              marginTop: 4, transition: "all 0.15s",
            }}>
              {loading ? t("login_submitting") : t("login_submit")}
            </button>
          </form>
        </div>

        <p style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 24, textAlign: "center", fontSize: 12, color: "var(--text-ghost, #CCC)" }}>
          {branding.name} © 2026
        </p>
      </div>
    </div>
  );
}
