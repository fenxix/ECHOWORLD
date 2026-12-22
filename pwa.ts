/// <reference types="vite/client" />

/** Загрузочный экран: регистрирует service worker и проверяет обновление до входа в меню. Во время игры ничего не всплывает. */
export function bootScreen(): Promise<void> {
  const box = document.createElement('div');
  box.id = 'boot';
  box.innerHTML = '<h1>ECHO WORLDS</h1><div class="bar"><i></i></div><p>Проверяем обновления…</p><div class="row"></div>';
  document.body.appendChild(box);
  const text = box.querySelector('p')!;
  const row = box.querySelector<HTMLElement>('.row')!;

  return new Promise((resolve) => {
    let done = false;
    const enter = (): void => {
      if (done) return;
      done = true;
      box.remove();
      resolve();
    };
    const button = (label: string, onClick: () => void): void => {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = label;
      b.addEventListener('click', onClick);
      row.appendChild(b);
    };
    const offer = (worker: ServiceWorker): void => {
      clearTimeout(timer);
      if (done || row.childElementCount) return;
      box.classList.add('ready');
      text.textContent = 'Доступна новая версия';
      button('Обновить', () => {
        text.textContent = 'Обновляем…';
        row.textContent = '';
        navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
        worker.postMessage({ type: 'SKIP_WAITING' });
      });
      button('Позже', enter);
    };
    // Нет сети или сервер молчит — не держим игрока на экране.
    const timer = window.setTimeout(enter, 6000);
    const skip = (): void => { window.setTimeout(enter, 800); };

    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return skip();

    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then(async (reg) => {
        await reg.update().catch(() => {});
        const installed = !!navigator.serviceWorker.controller;
        const next = reg.installing;
        if (installed && reg.waiting) offer(reg.waiting);
        else if (installed && next) {
          text.textContent = 'Скачиваем новую версию…';
          clearTimeout(timer);
          window.setTimeout(() => { if (!row.childElementCount) enter(); }, 20000);
          next.addEventListener('statechange', () => {
            if (next.state === 'installed') offer(next);
            else if (next.state === 'redundant') enter();
          });
        } else skip();
      })
      .catch(skip);
  });
}
