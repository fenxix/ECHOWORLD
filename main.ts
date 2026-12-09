import './style.css';
import { Game } from './Game';
import { registerPWA } from './pwa';

const app = document.getElementById('app');
if (!app) throw new Error('#app не найден');

try {
  new Game(app).start();
} catch (err) {
  console.error(err);
  app.innerHTML =
    '<p style="padding:24px;font:16px system-ui;color:#fff">Не удалось запустить игру: браузер не поддерживает WebGL.</p>';
}

registerPWA();
