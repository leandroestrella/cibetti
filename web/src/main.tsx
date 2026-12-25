import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './i18n'
import App from './App.tsx'
import { AuthProvider } from './auth/AuthProvider.tsx'
import { visit } from './backend.ts'
import { BusyProvider } from './components/BusyProvider.tsx'
import { LoadingOverlay } from './components/LoadingOverlay.tsx'
import { KitchenProvider } from './kitchen/KitchenProvider.tsx'
import { LarderProvider } from './larder/LarderProvider.tsx'

visit()

// LarderProvider nests inside KitchenProvider on purpose: matching a recipe
// against the pantry needs the conversion columns only the ingredient catalog
// carries, and the gated half must never load before the public half.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <BusyProvider>
        <AuthProvider>
          <KitchenProvider>
            <LarderProvider>
              <App />
              <LoadingOverlay />
            </LarderProvider>
          </KitchenProvider>
        </AuthProvider>
      </BusyProvider>
    </BrowserRouter>
  </StrictMode>,
)
