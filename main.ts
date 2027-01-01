import './style.css';
import './mobile.css';
import { startMenu } from './menu';
import { bootScreen } from './pwa';

const app = document.getElementById('app');
if (!app) throw new Error('#app не найден');

bootScreen().then(() => startMenu(app));
