import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Deliberately no StrictMode: its double-invoked effects would open the
// microphone and arm the wake-word engine twice, and the second subscription
// steals the audio stream from the first.
createRoot(document.getElementById('root')!).render(<App />)

// Swapping code into the running page stops his ears and leaves them stopped, so
// any change to the code opens the page afresh instead.
if (import.meta.hot) import.meta.hot.on('vite:beforeUpdate', () => location.reload())
