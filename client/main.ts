import './styles/main.css';
import { PixelFightsApp } from './ui/app.js';

declare const __DEPLOY_TARGET__: 'lan' | 'pages';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

const app = new PixelFightsApp(root);
app.init();

// Optional lightweight offline Service Worker for HTTPS GitHub Pages only (never required on LAN HTTP)
if (
  typeof __DEPLOY_TARGET__ !== 'undefined' &&
  __DEPLOY_TARGET__ === 'pages' &&
  'serviceWorker' in navigator &&
  window.location.protocol === 'https:'
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
