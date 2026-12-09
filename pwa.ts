/// <reference types="vite/client" />

/** Регистрирует service worker (только в собранной версии) и показывает плашку, когда вышло обновление. */
export function registerPWA(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        // Новая версия уже ждёт с прошлого визита.
        if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);

        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(worker);
          });
        });

        // Проверяем обновления, когда игрок возвращается в приложение.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch((err) => console.warn('Service worker не зарегистрирован:', err));
  });

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}

function showUpdate(worker: ServiceWorker): void {
  if (document.getElementById('pwa-update')) return;
  const bar = document.createElement('div');
  bar.id = 'pwa-update';
  bar.innerHTML = '<span>Доступна новая версия</span>';
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.textContent = 'Обновить';
  btn.addEventListener('click', () => {
    btn.disabled = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  });
  const close = document.createElement('button');
  close.className = 'btn';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Позже');
  close.addEventListener('click', () => bar.remove());
  bar.append(btn, close);
  document.body.appendChild(bar);
}
