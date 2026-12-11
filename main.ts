import './style.css';
import { startMenu } from './menu';
import { registerPWA } from './pwa';

const app = document.getElementById('app');
if (!app) throw new Error('#app не найден');

startMenu(app);

registerPWA();
