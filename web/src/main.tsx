import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { BrowserRouter } from 'react-router-dom'
import { BusyProvider, LoadingOverlay, MascotProvider } from '@lndrstrll/pomuku-ui'
import './index.css'
import i18n from './i18n'
import App from './App.tsx'
import { AuthProvider } from './auth/AuthProvider.tsx'
import { visit } from './backend.ts'
import { KitchenProvider } from './kitchen/KitchenProvider.tsx'
import { LarderProvider } from './larder/LarderProvider.tsx'

visit()

// The civetta: an owl-person tasting from a wooden spoon, notepad in hand, in
// every size the shared components draw it at. The still is for places that
// shouldn't move and for visitors who ask for less motion; the footer's is an
// 80px cut of the animation, light enough for every page. All have a
// transparent background and their own outline, so they read on light and dark.
// See docs/updating-the-mascot.md.
const MASCOT = { still: '/cibetti-sm.png', footer: '/cibetti-footer.gif', large: '/cibetti.gif' }

// LarderProvider nests inside KitchenProvider on purpose: matching a recipe
// against the pantry needs the conversion columns only the ingredient catalog
// carries, and the gated half must never load before the public half.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <BrowserRouter>
        <MascotProvider images={MASCOT}>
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
        </MascotProvider>
      </BrowserRouter>
    </I18nextProvider>
  </StrictMode>,
)
