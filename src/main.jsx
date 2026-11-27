import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './app/App.jsx'
import './styles/app.css'

try { document.documentElement.dataset.theme = localStorage.getItem('caos.theme') || 'light' } catch { /* ignore */ }
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
