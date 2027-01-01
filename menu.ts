import './menu.css';
import logo from './echo-worlds-logo.png';
import hero from './menu-hero.png';
import bg from './menu-bg.svg';
import { Game } from './Game';
import { mountAccount } from './account';
import { SaveManager } from './SaveSystem';
import { createDefaultBackend } from './SaveStorage';
import { settings, update, applyDom, type Settings } from './settings';

type Screen = 'main' | 'coop' | 'settings' | 'pause' | 'params';
/** Заготовка под будущую сеть: сейчас список всегда пуст. */
interface Friend { avatar: string; name: string; online: boolean }
const friends: Friend[] = [];

type Row = [keyof Settings, string, ('check' | [number, number])?];
const TABS: [string, Row[], string?][] = [
  ['Графика', [['quality', 'Качество'], ['fps', 'Показывать FPS', 'check']]],
  ['Звук', [['master', 'Общая', [0, 100]], ['music', 'Музыка', [0, 100]], ['ambient', 'Окружение', [0, 100]], ['effects', 'Эффекты', [0, 100]]],
    'Звука в игре пока нет: значения только сохраняются.'],
  ['Управление', [['sensitivity', 'Чувствительность камеры', [30, 200]], ['joySize', 'Размер джойстика', [80, 130]],
    ...('vibrate' in navigator ? [['vibration', 'Вибрация', 'check'] as Row] : [])]],
  ['Интерфейс', [['uiScale', 'Размер элементов', [85, 115]]], 'Язык: русский.'],
  ['Игра', [['autosave', 'Автосохранение позиции', 'check'], ['controlHints', 'Подсказки действий', 'check']]],
];

export function startMenu(app: HTMLElement): void {
  const saves = new SaveManager(createDefaultBackend());
  let game: Game | null = null;
  let current: Screen | null = 'main';
  let leaving = false;
  const root = document.createElement('div');
  root.id = 'menu';
  const veil = document.createElement('div');
  veil.id = 'veil';
  document.body.append(root, veil);
  applyDom();

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  const button = (text: string, fn: (b: HTMLButtonElement) => void, cls = ''): HTMLButtonElement => {
    const b = el('button', 'mbtn ' + cls, text);
    b.type = 'button';
    b.onclick = () => fn(b);
    return b;
  };

  function tabs(box: HTMLElement, list: [string, () => Node[]][]): void {
    const bar = el('div', 'tabs');
    const body = el('div', 'body');
    list.forEach(([name, make], i) => {
      const b = button(name, () => {
        bar.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        body.replaceChildren(...make());
      });
      bar.append(b);
      if (!i) queueMicrotask(() => b.click());
    });
    box.append(bar, body);
  }

  function row([key, label, kind]: Row): Node {
    const wrap = el('label', 'row', label);
    if (!kind) {
      const s = el('select');
      s.append(new Option('Низкая', 'low'), new Option('Средняя', 'medium'), new Option('Высокая', 'high'));
      s.value = settings.quality;
      s.onchange = () => update({ quality: s.value as Settings['quality'] });
      wrap.append(s);
    } else {
      const i = el('input');
      if (kind === 'check') {
        i.type = 'checkbox';
        i.checked = settings[key] as boolean;
        i.onchange = () => update({ [key]: i.checked });
      } else {
        i.type = 'range';
        [i.min, i.max] = kind.map(String);
        i.value = String(settings[key]);
        i.oninput = () => update({ [key]: Number(i.value) });
      }
      wrap.append(i);
    }
    return wrap;
  }

  function coop(box: HTMLElement): void {
    const note = (t: string) => el('p', 'note', t);
    tabs(box, [
      ['Создать', () => {
        const status = note('Онлайн-функции пока в разработке.');
        return [el('h3', '', 'Создать комнату'), note('Свой постоянный мир для совместного исследования.'),
          el('div', 'code', '— — — — — —'),
          button('Создать комнату', () => { status.textContent = 'Комнаты ещё не работают, код не создан.'; }), status];
      }],
      ['Войти по коду', () => {
        const input = el('input', 'code');
        input.maxLength = 8;
        input.placeholder = 'КОД';
        const status = note('');
        return [input, button('Присоединиться', () => {
          status.textContent = /^[A-Z0-9]{8}$/i.test(input.value.trim())
            ? 'Онлайн-подключение пока не реализовано.' : 'Код — 8 латинских букв или цифр.';
        }), status];
      }],
      ['Друзья', () => friends.length ? friends.map((f) => {
        const item = el('div', 'row', f.name + (f.online ? ' · в сети' : ' · не в сети'));
        const img = el('img', 'avatar');
        img.src = f.avatar;
        const invite = button('Пригласить', () => {});
        invite.disabled = true;
        item.prepend(img);
        item.append(invite);
        return item;
      }) : [note('Друзей пока нет. Список появится вместе с онлайном.')]],
    ]);
  }

  function show(screen: Screen | null): void {
    current = screen;
    root.className = screen ? 'open ' + (game ? 'ingame' : '') : '';
    if (!screen) return;
    const box = el('div', 'screen');
    const back = () => button('← Назад', () => show(game ? 'pause' : 'main'), 'ghost');
    if (screen === 'main') {
      const img = el('img', 'logo');
      img.src = logo;
      img.alt = 'ECHO WORLDS';
      box.append(img);
      if (saves.load().status === 'loaded') box.append(button('Продолжить', () => play(false), 'primary'));
      let sure = false;
      box.append(
        button('Новая игра', (b) => {
          if (sure) return play(true);
          sure = true;
          b.textContent = 'Стереть прогресс и начать? Нажмите ещё раз';
        }),
        button('Совместная игра', () => show('coop')),
        button('Настройки', () => show('settings')),
      );
    } else if (screen === 'coop') {
      box.append(back(), el('h2', '', 'Совместная игра'));
      mountAccount(box, coop); // комнаты доступны после входа и выбора никнейма
    } else if (screen === 'settings') {
      box.append(back(), el('h2', '', 'Настройки'));
      tabs(box, TABS.map(([name, rows, note]) => [name, () => [...rows.map(row), el('p', 'note', note)]]));
    } else if (screen === 'params') {
      const { other, locked } = game!.perceptionInfo;
      const pick = (text: string, on: boolean) => {
        const b = button((on ? '● ' : '○ ') + text, () => {
          if (on) return;
          game!.togglePerception();
          show('params');
        }, on ? 'primary' : '');
        b.disabled = locked;
        return b;
      };
      box.append(
        button('← Назад', () => show('pause'), 'ghost'),
        el('h2', '', 'Игровые параметры'),
        el('p', 'note', 'Восприятие (бета): ' + (other ? 'Other' : 'Normal')),
        pick('Normal', !other),
        pick('Other', other),
        ...(locked ? [el('p', 'note', 'В лаборатории восприятие не меняется.')] : []),
      );
    } else {
      let force = false;
      box.append(
        el('h2', '', 'Пауза'),
        button('Продолжить', resume, 'primary'),
        button('Игровые параметры', () => show('params')),
        button('Настройки', () => show('settings')),
        button('В главное меню', (b) => {
          if (!game!.save() && !force) {
            force = true;
            b.textContent = 'Сохранить не удалось. Выйти всё равно?';
            return;
          }
          leaving = true;
          veil.classList.add('on');
          // Перезагрузка гарантированно освобождает WebGL, цикл, canvas и все обработчики.
          setTimeout(() => location.reload(), 350);
        }),
      );
    }
    const bgEl = el('div', 'bg');
    bgEl.style.backgroundImage = `url("${bg}")`;
    const man = el('img', 'hero');
    man.src = hero;
    bgEl.append(man, el('i', 'fog'), el('i', 'fog two'));
    for (let i = 0; i < 12; i++) {
      const p = el('b');
      p.style.cssText = `left:${(i * 37) % 100}%;top:${35 + ((i * 23) % 55)}%;animation-delay:-${i * 1.3}s`;
      bgEl.append(p);
    }
    // фон не пересоздаём при смене экранов, чтобы анимация не дёргалась
    if (!root.querySelector('.bg')) root.append(bgEl);
    root.querySelector('.screen')?.remove();
    root.append(box);
  }

  function play(fresh: boolean): void {
    if (game || leaving) return;
    if (fresh && !saves.clear()) return alert('Не удалось удалить сохранение');
    leaving = true;
    veil.classList.add('on');
    setTimeout(() => {
      try {
        game = new Game(app);
        game.start();
        if (fresh) game.save();
        show(null);
        const pauseBtn = el('button', 'btn small pause-btn', 'Пауза');
        pauseBtn.onclick = pause;
        document.getElementById('hud')!.append(pauseBtn);
        document.body.classList.remove('in-menu');
      } catch (err) {
        console.error(err);
        alert('Не удалось запустить игру. Проверьте поддержку WebGL.');
        location.reload();
      }
      leaving = false;
      veil.classList.remove('on');
    }, 400);
  }

  function pause(): void {
    if (!game || current || leaving) return;
    game.pause();
    show('pause');
  }
  function resume(): void {
    show(null);
    game?.resume();
  }

  // capture: пока открыто меню, игровые клавиши не доходят до Input
  window.addEventListener('keydown', (e) => {
    const esc = e.code === 'Escape' || e.code === 'KeyP';
    if (current) {
      e.stopPropagation();
      if (esc && current === 'pause') resume();
      else if (esc && current === 'params') show('pause');
    } else if (e.code === 'KeyP') pause();
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  document.body.classList.add('in-menu');
  show('main');
}
