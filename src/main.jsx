import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import App from './App.jsx'

// Brandon-only glass skin with a dark/light toggle. swplaces leaves data-theme
// unset, so none of the theme.css variables are defined there and every themed
// inline style falls back to its original literal — swplaces renders exactly as
// before. brandon picks up the stored theme (default dark) before first paint so
// there's no flash.
const CLIENT = import.meta.env.VITE_CLIENT || 'swplaces'
if (CLIENT === 'brandon') {
  let mode = 'dark'
  try { if (localStorage.getItem('brandon.theme') === 'light') mode = 'light' } catch { /* ignore */ }
  document.documentElement.setAttribute('data-theme', mode === 'light' ? 'brandon-light' : 'brandon-dark')
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
