import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import App from './App.jsx'

// Brandon-only glass skin with a dark/light toggle. swplaces leaves data-theme
// unset, so none of the theme.css variables are defined there and every themed
// inline style falls back to its original literal — swplaces renders exactly as
// before. brandon picks up the stored theme (default light) before first paint so
// there's no flash: an empty/invalid store resolves to light, only a stored "dark"
// goes dark.
const CLIENT = import.meta.env.VITE_CLIENT || 'swplaces'
if (CLIENT === 'brandon') {
  let mode = 'light'
  try { if (localStorage.getItem('brandon.theme') === 'dark') mode = 'dark' } catch { /* ignore */ }
  document.documentElement.setAttribute('data-theme', mode === 'dark' ? 'brandon-dark' : 'brandon-light')
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
