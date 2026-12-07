import type { PerceptionMode } from './Perception';
import type { JournalRow } from './Journal';
import type { InventoryRow } from './Inventory';

function el<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error('HUD: нет элемента ' + selector);
  return node;
}

/** Игровой интерфейс: FPS, индикатор восприятия, кнопки, джойстик, подсказки, журнал. */
export class Hud {
  /** Значение джойстика: x вправо, y вперёд, от -1 до 1. */
  readonly joy = { x: 0, y: 0 };
  onPerception: () => void = () => {};
  onInteract: () => void = () => {};
  onQuality: () => void = () => {};
  onJournal: () => void = () => {};
  onNewGame: () => void = () => {};
  onInventory: () => void = () => {};

  private readonly root = document.createElement('div');
  private readonly fpsEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly qualityEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly studyEl: HTMLElement;
  private readonly studyBar: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly journalEl: HTMLElement;
  private readonly journalList: HTMLElement;
  private readonly settingsEl: HTMLElement;
  private readonly saveStateEl: HTMLElement;
  private readonly newGameBtn: HTMLElement;
  private readonly confirmEl: HTMLElement;
  private readonly invBtn: HTMLElement;
  private readonly invEl: HTMLElement;
  private readonly invSum: HTMLElement;
  private readonly invBar: HTMLElement;
  private readonly invList: HTMLElement;
  private toastTimer = 0;
  private bannerTimer = 0;
  private promptText: string | null = null;
  private studyPct = -1; // -1 = шкала скрыта

  constructor() {
    this.root.id = 'hud';
    this.root.innerHTML = `
      <div class="fps">FPS --</div>
      <div class="mode"></div>
      <button class="btn small quality" type="button" tabindex="-1"></button>
      <button class="btn small journal-btn" type="button" tabindex="-1">Журнал</button>
      <button class="btn small settings-btn" type="button" tabindex="-1">Настройки</button>
      <button class="btn small inv-btn" type="button" tabindex="-1">Рюкзак</button>
      <div class="joy"><div class="knob"></div></div>
      <div class="actions">
        <button class="btn round interact" type="button" tabindex="-1">Действие</button>
        <button class="btn round main perception" type="button" tabindex="-1">Восприятие</button>
      </div>
      <div class="banner"><b></b><span></span></div>
      <div class="prompt"></div>
      <div class="study"><div class="label">Изучение…</div><div class="bar"><i></i></div></div>
      <div class="toast"></div>
      <div class="journal">
        <div class="panel">
          <div class="head"><span>Журнал существ</span><button class="btn close" type="button" tabindex="-1">✕</button></div>
          <div class="list"></div>
        </div>
      </div>
      <div class="inventory">
        <div class="panel">
          <div class="head"><span>Рюкзак</span><button class="btn close" type="button" tabindex="-1">✕</button></div>
          <div class="invtop"><div class="invsum"></div><div class="invbar"><i></i></div><div class="invhint">Каждая единица ресурса занимает один слот.</div></div>
          <div class="list"></div>
        </div>
      </div>
      <div class="settings">
        <div class="panel">
          <div class="head"><span>Настройки</span><button class="btn close" type="button" tabindex="-1">✕</button></div>
          <div class="body">
            <div class="savestate"></div>
            <button class="btn danger newgame" type="button" tabindex="-1">Начать новую игру</button>
            <div class="confirm">
              <div>Удалить весь прогресс ECHO WORLDS? Это нельзя отменить.</div>
              <div class="row">
                <button class="btn danger yes" type="button" tabindex="-1">Да, удалить</button>
                <button class="btn no" type="button" tabindex="-1">Отмена</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(this.root);

    this.fpsEl = el(this.root, '.fps');
    this.modeEl = el(this.root, '.mode');
    this.qualityEl = el(this.root, '.quality');
    this.toastEl = el(this.root, '.toast');
    this.promptEl = el(this.root, '.prompt');
    this.studyEl = el(this.root, '.study');
    this.studyBar = el(this.root, '.study .bar i');
    this.bannerEl = el(this.root, '.banner');
    this.bannerTitle = el(this.root, '.banner b');
    this.bannerText = el(this.root, '.banner span');
    this.journalEl = el(this.root, '.journal');
    this.journalList = el(this.root, '.journal .list');
    this.settingsEl = el(this.root, '.settings');
    this.invBtn = el(this.root, '.inv-btn');
    this.invEl = el(this.root, '.inventory');
    this.invSum = el(this.root, '.inventory .invsum');
    this.invBar = el(this.root, '.inventory .invbar i');
    this.invList = el(this.root, '.inventory .list');
    this.saveStateEl = el(this.root, '.settings .savestate');
    this.newGameBtn = el(this.root, '.settings .newgame');
    this.confirmEl = el(this.root, '.settings .confirm');

    this.bind(this.qualityEl, () => this.onQuality());
    this.bind(el(this.root, '.interact'), () => this.onInteract());
    this.bind(el(this.root, '.perception'), () => this.onPerception());
    this.bind(el(this.root, '.journal-btn'), () => this.onJournal());
    this.bind(el(this.root, '.journal .close'), () => this.toggleJournal(false));
    // Тап по затемнённому фону вокруг панели тоже закрывает журнал.
    this.journalEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.journalEl) this.toggleJournal(false);
    });
    this.bind(this.invBtn, () => this.onInventory());
    this.bind(el(this.root, '.inventory .close'), () => this.toggleInventory(false));
    this.invEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.invEl) this.toggleInventory(false);
    });
    this.bind(el(this.root, '.settings-btn'), () => this.toggleSettings());
    this.bind(el(this.root, '.settings .close'), () => this.toggleSettings(false));
    this.settingsEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.settingsEl) this.toggleSettings(false);
    });
    // Удаление в два шага: сначала подтверждение, и только потом onNewGame.
    this.bind(this.newGameBtn, () => this.showConfirm(true));
    this.bind(el(this.root, '.settings .no'), () => this.showConfirm(false));
    this.bind(el(this.root, '.settings .yes'), () => {
      this.showConfirm(false);
      this.onNewGame();
    });
    this.setupJoystick(el(this.root, '.joy'), el(this.root, '.knob'));
    this.setMode('normal');
  }

  setFps(fps: number): void {
    this.fpsEl.textContent = 'FPS ' + fps;
  }

  setMode(mode: PerceptionMode): void {
    this.root.classList.toggle('other', mode === 'other');
    this.modeEl.textContent = mode === 'other' ? 'Иное восприятие' : 'Обычное восприятие';
  }

  setQuality(text: string): void {
    this.qualityEl.textContent = text;
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 1800);
  }

  /** Подсказка взаимодействия над кнопками; null — спрятать. DOM трогаем только при смене текста. */
  setPrompt(text: string | null): void {
    if (text === this.promptText) return;
    this.promptText = text;
    if (text !== null) this.promptEl.textContent = text;
    this.promptEl.classList.toggle('show', text !== null);
  }

  /** Шкала изучения: 0..1, null — спрятать. Ширина обновляется только при смене процента. */
  setStudy(progress: number | null): void {
    if (progress === null) {
      if (this.studyPct !== -1) {
        this.studyPct = -1;
        this.studyEl.classList.remove('show');
      }
      return;
    }
    const pct = Math.round(progress * 100);
    if (pct === this.studyPct) return;
    if (this.studyPct === -1) this.studyEl.classList.add('show');
    this.studyPct = pct;
    this.studyBar.style.width = pct + '%';
  }

  /** Крупное уведомление сверху (открытие существа). */
  notify(title: string, text: string): void {
    this.bannerTitle.textContent = title;
    this.bannerText.textContent = text;
    this.bannerEl.classList.add('show');
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('show'), 3800);
  }

  /** Перерисовывает список журнала. Вызывать только при изменении данных. */
  setJournal(rows: JournalRow[]): void {
    this.journalList.textContent = '';
    for (const r of rows) {
      const item = document.createElement('div');
      item.className = 'entry' + (r.discovered ? ' found' : '');

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = r.name;

      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = 'Восприятие: ' + r.perception;

      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = r.discovered ? 'Открыто' : 'Не открыто';

      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = r.note;

      item.append(name, meta, chip, note);
      this.journalList.appendChild(item);
    }
  }

  /** open не указан — переключить. */
  toggleJournal(open?: boolean): void {
    if (this.journalEl.classList.toggle('open', open)) this.closeExcept(this.journalEl);
  }

  /** open не указан — переключить. */
  toggleInventory(open?: boolean): void {
    if (this.invEl.classList.toggle('open', open)) this.closeExcept(this.invEl);
  }

  /** Перерисовывает рюкзак. Вызывать только при изменении данных. */
  setInventory(rows: InventoryRow[], used: number, capacity: number): void {
    this.invBtn.textContent = `Рюкзак ${used}/${capacity}`;
    this.invSum.textContent = `Занято ${used} / ${capacity}`;
    this.invSum.classList.toggle('full', used >= capacity);
    this.invBar.style.width = Math.min(100, (used / capacity) * 100) + '%';

    this.invList.textContent = '';
    for (const r of rows) {
      const item = document.createElement('div');
      item.className = 'invrow' + (r.count === 0 ? ' zero' : '');

      const icon = document.createElement('span');
      icon.className = 'ico ' + r.icon;

      const text = document.createElement('div');
      text.className = 'txt';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = r.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = r.rarity;
      text.append(name, meta);

      const count = document.createElement('div');
      count.className = 'cnt';
      count.textContent = '×' + r.count;

      item.append(icon, text, count);
      this.invList.appendChild(item);
    }
  }

  /** Закрывает остальные панели, чтобы они не наслаивались. */
  private closeExcept(keep: HTMLElement): void {
    for (const panel of [this.journalEl, this.invEl, this.settingsEl]) {
      if (panel !== keep) panel.classList.remove('open');
    }
    if (keep !== this.settingsEl) this.showConfirm(false);
  }

  /** open не указан — переключить. При закрытии подтверждение сбрасывается. */
  toggleSettings(open?: boolean): void {
    const now = this.settingsEl.classList.toggle('open', open);
    if (now) this.closeExcept(this.settingsEl);
    else this.showConfirm(false);
  }

  /** Строка о состоянии автосохранения в настройках. */
  setSaveStatus(persistent: boolean): void {
    this.saveStateEl.textContent = persistent
      ? 'Автосохранение включено.'
      : 'Автосохранение недоступно: браузер не разрешает хранить данные. Прогресс пропадёт после закрытия страницы.';
  }

  private showConfirm(show: boolean): void {
    this.confirmEl.classList.toggle('show', show);
    this.newGameBtn.classList.toggle('hidden', show);
  }

  private bind(button: HTMLElement, fn: () => void): void {
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      fn();
    });
  }

  private setupJoystick(base: HTMLElement, knob: HTMLElement): void {
    const RADIUS = 50; // насколько далеко уходит ручка, px
    let activeId = -1;

    const update = (e: PointerEvent): void => {
      const r = base.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2);
      let dy = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > RADIUS) {
        dx = (dx / len) * RADIUS;
        dy = (dy / len) * RADIUS;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const nx = dx / RADIUS;
      const ny = dy / RADIUS;
      if (Math.hypot(nx, ny) < 0.12) {
        this.joy.x = 0;
        this.joy.y = 0;
      } else {
        this.joy.x = nx;
        this.joy.y = -ny;
      }
    };

    const end = (e: PointerEvent): void => {
      if (e.pointerId !== activeId) return;
      activeId = -1;
      knob.style.transform = '';
      this.joy.x = 0;
      this.joy.y = 0;
    };

    base.addEventListener('pointerdown', (e) => {
      if (activeId !== -1) return;
      e.preventDefault();
      activeId = e.pointerId;
      base.setPointerCapture(activeId);
      update(e);
    });
    base.addEventListener('pointermove', (e) => {
      if (e.pointerId === activeId) update(e);
    });
    base.addEventListener('pointerup', end);
    base.addEventListener('pointercancel', end);
  }
}
