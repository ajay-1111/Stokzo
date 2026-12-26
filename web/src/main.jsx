// Starts the app in the browser.
import { createRoot } from 'react-dom/client';
import './style.css';
import { startLook } from './lib/look.js';
import { watchInstall } from './lib/install.js';
import { App } from './App.jsx';

startLook(); watchInstall();
createRoot(document.querySelector('#app')).render(<App />);
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
