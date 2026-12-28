import { useEffect, useState } from "react";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import { readSession, clearSession, SESSION_ENDED } from "./session";

export default function App() {
  // Restore the saved session on mount (until it expires or the user logs out)
  const [user, setUser] = useState(readSession);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const ended = (e) => { setNotice(e.detail || ""); setUser(null); };
    window.addEventListener(SESSION_ENDED, ended);
    return () => window.removeEventListener(SESSION_ENDED, ended);
  }, []);

  const handleLogout = () => {
    clearSession();
    setNotice("");
    setUser(null);
  };

  if (!user) return <Login onLogin={setUser} notice={notice} />;

  return <Dashboard user={user} onLogout={handleLogout} />;
}
