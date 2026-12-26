import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import App from './App.jsx'

// Brandon-only dark-glass skin. swplaces leaves data-theme unset, so none of the
// theme.css variables are defined there and every themed inline style falls back
// to its original literal — swplaces renders exactly as before.
const CLIENT = import.meta.env.VITE_CLIENT || 'swplaces'
if (CLIENT === 'brandon') {
  document.documentElement.setAttribute('data-theme', 'brandon-dark')
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
