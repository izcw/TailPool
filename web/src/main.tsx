import { createRoot } from 'react-dom/client'
import App from './App'
import { readLibrary } from './storage'
import './style.css'
import './live/sharing.css'

const root = createRoot(document.getElementById('root')!)
void readLibrary().then(({ lib, stored }) => root.render(<App initial={lib} stored={stored} />))
