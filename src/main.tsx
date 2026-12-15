import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthGate } from './components/auth/AuthGate'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Sin sesión aprobada no se monta la app (ni parleys ni centro de partidos). */}
    <AuthGate>{(headerActions) => <App headerActions={headerActions} />}</AuthGate>
  </StrictMode>,
)
