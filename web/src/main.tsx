import { createRoot } from 'react-dom/client'
import { App } from './App'
import { setupInstall } from './InstallApp'
import { applyTheme } from './Theme'
import { setupMonaco } from './monacoSetup'
import { ToastHost } from './ui'
import '@fontsource/big-shoulders-stencil-display/latin-800'
import './styles.css'

applyTheme()
setupMonaco()
setupInstall()
createRoot(document.getElementById('root')!).render(
  <ToastHost>
    <App />
  </ToastHost>,
)
