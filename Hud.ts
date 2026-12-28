import type { PerceptionMode } from './Perception';
import type { JournalCard } from './Journal';
import { JournalPanel } from './JournalPanel';
import type { InventoryRow } from './Inventory';
import type { DeviceId, DeviceRow, IngredientRow } from './LabTypes';

function el<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error('HUD: нет элемента ' + selector);
  return node;
}

/** Игровой интерфейс: FPS, индикатор восприятия, кнопки, джойстик, подсказки, быстрый инвентарь, панели. */
export class Hud {
  /** Значение джойстика: x вправо, y вперёд, от -1 до 1. */
  readonly joy = { x: 0, y: 0 };
  /** Кнопка бега удерживается прямо сейчас. */
  sprintHeld = false;
  onPerception: () => void = () => {};
  onInteract: () => void = () => {};
  onJump: () => void = () => {};
  onJournal: () => void = () => {};
  onNewGame: () => void = () => {};
  onInventory: () => void = () => {};
  onCamera: () => void = () => {};
  /** Кнопка «Позвать» / «Отменить»: привлечь Эхолиса идти за игроком или прекратить сопровождение. */
  onCall: () => void = () => {};
  onDeviceAction: (id: DeviceId) => void = () => {};
  /** Сюда LabPanel строит окно лаборатории. */
  readonly labRoot: HTMLElement;
  /** Сюда CameraOverlay строит рамку и кнопку затвора. */
  readonly cameraRoot: HTMLElement;
  /** Сюда ResearchPanel строит окна исследовательских станций. */
  readonly researchRoot: HTMLElement;

  private readonly root = document.createElement('div');
  private readonly fpsEl: HTMLElement;
  private readonly perceptionBtn: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly fadeEl: HTMLElement;
  private readonly sprintBtn: HTMLElement;
  private readonly staminaEl: HTMLElement;
  private readonly staminaBar: HTMLElement;
  private staminaKey = '';
  private fadeValue = 0;
  private readonly promptEl: HTMLElement;
  private readonly studyEl: HTMLElement;
  private readonly studyBar: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly journalEl: HTMLElement;
  private readonly journalPanel: JournalPanel;
  private readonly cameraBtn: HTMLElement;
  private readonly settingsEl: HTMLElement;
  private readonly saveStateEl: HTMLElement;
  private readonly newGameBtn: HTMLElement;
  private readonly confirmEl: HTMLElement;
  private readonly bagBtn: HTMLElement;
  private readonly bagCount: HTMLElement;
  private readonly quickCounts = new Map<string, HTMLElement>();
  private readonly labEl: HTMLElement;
  private readonly researchEl: HTMLElement;
  private readonly callBtn: HTMLElement;
  private readonly studyLabel: HTMLElement;
  private callText: string | null = null;
  private readonly ingrBox: HTMLElement;
  private readonly devBox: HTMLElement;
  private readonly devEmpty: HTMLElement;
  private readonly ingrRows = new Map<string, { row: HTMLElement; count: HTMLElement }>();
  private readonly devRows = new Map<string, { row: HTMLElement; status: HTMLElement; btn: HTMLButtonElement }>();
  private anyOpen = false;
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
      <div class="fade"></div>
      <div class="fps">FPS --</div>
      <div class="mode"></div>
      <button class="btn small journal-btn" type="button" tabindex="-1">Журнал</button>
      <button class="btn small camera-btn" type="button" tabindex="-1">Камера</button>
      <button class="btn small settings-btn" type="button" tabindex="-1">Настройки</button>
      <div class="joy"><div class="knob"></div></div>
      <button class="btn round sprint" type="button" tabindex="-1">Бег</button>
      <div class="stamina" role="progressbar" aria-label="Выносливость" aria-valuemin="0" aria-valuemax="100"><i></i></div>
      <div class="actions">
        <button class="btn round jump" type="button" tabindex="-1">Прыжок</button>
        <button class="btn round interact" type="button" tabindex="-1">Действие</button>
        <button class="btn round main perception" type="button" tabindex="-1">Восприятие</button>
      </div>
      <button class="btn round call hidden" type="button" tabindex="-1"></button>
      <div class="quick">
        <div class="qslot" data-res="branch" title="Ветви"><span class="ico branch"></span><b>0</b></div>
        <div class="qslot" data-res="echo_crystal" title="Эхо-кристаллы"><span class="ico crystal"></span><b>0</b></div>
        <div class="qslot" data-res="glowshroom" title="Светогрибы"><span class="ico mushroom"></span><b>0</b></div>
        <button class="btn qslot qbag" type="button" tabindex="-1" aria-label="Рюкзак"><span class="ico bag"></span><b>0</b></button>
      </div>
      <div class="banner"><b></b><span></span></div>
      <div class="prompt"></div>
      <div class="study"><div class="label">Наблюдение…</div><div class="bar"><i></i></div></div>
      <div class="toast"></div>
      <div class="camroot"></div>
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
          <div class="list">
            <div class="sect">Ресурсы</div><div class="invres"></div>
            <div class="sect">Ингредиенты</div><div class="invingr"></div>
            <div class="sect">Устройства</div><div class="invdev"></div>
            <div class="invempty">Пока нет устройств. Их собирают в лаборатории на базе.</div>
          </div>
        </div>
      </div>
      <div class="lab"></div>
      <div class="research"></div>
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
    this.perceptionBtn = el(this.root, '.perception');
    this.modeEl = el(this.root, '.mode');
    this.toastEl = el(this.root, '.toast');
    this.fadeEl = el(this.root, '.fade');
    this.promptEl = el(this.root, '.prompt');
    this.studyEl = el(this.root, '.study');
    this.studyBar = el(this.root, '.study .bar i');
    this.bannerEl = el(this.root, '.banner');
    this.bannerTitle = el(this.root, '.banner b');
    this.bannerText = el(this.root, '.banner span');
    this.journalEl = el(this.root, '.journal');
    this.journalPanel = new JournalPanel(el(this.root, '.journal .list'));
    this.cameraBtn = el(this.root, '.camera-btn');
    this.cameraRoot = el(this.root, '.camroot');
    this.settingsEl = el(this.root, '.settings');
    this.bagBtn = el(this.root, '.qbag');
    this.bagCount = el(this.root, '.qbag b');
    this.root.querySelectorAll<HTMLElement>('.qslot[data-res]').forEach((slot) => {
      this.quickCounts.set(slot.dataset.res ?? '', el(slot, 'b'));
    });
    this.labEl = el(this.root, '.lab');
    this.labRoot = this.labEl;
    this.researchEl = el(this.root, '.research');
    this.researchRoot = this.researchEl;
    this.callBtn = el(this.root, '.call');
    this.studyLabel = el(this.root, '.study .label');
    this.ingrBox = el(this.root, '.inventory .invingr');
    this.devBox = el(this.root, '.inventory .invdev');
    this.devEmpty = el(this.root, '.inventory .invempty');
    this.invEl = el(this.root, '.inventory');
    this.invSum = el(this.root, '.inventory .invsum');
    this.invBar = el(this.root, '.inventory .invbar i');
    this.invList = el(this.root, '.inventory .invres');
    this.saveStateEl = el(this.root, '.settings .savestate');
    this.newGameBtn = el(this.root, '.settings .newgame');
    this.confirmEl = el(this.root, '.settings .confirm');

    this.sprintBtn = el(this.root, '.sprint');
    this.staminaEl = el(this.root, '.stamina');
    this.staminaBar = el(this.root, '.stamina i');
    this.setupSprint();
    this.bind(el(this.root, '.jump'), () => this.onJump());
    this.bind(el(this.root, '.interact'), () => this.onInteract());
    this.bind(this.callBtn, () => this.onCall());
    this.bind(this.perceptionBtn, () => this.onPerception());
    this.bind(el(this.root, '.journal-btn'), () => this.onJournal());
    this.bind(this.cameraBtn, () => this.onCamera());
    this.bind(el(this.root, '.journal .close'), () => this.toggleJournal(false));
    // Тап по затемнённому фону вокруг панели тоже закрывает журнал.
    this.journalEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.journalEl) this.toggleJournal(false);
    });
    this.bind(this.bagBtn, () => this.onInventory());
    this.bind(el(this.root, '.inventory .close'), () => this.toggleInventory(false));
    this.invEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.invEl) this.toggleInventory(false);
    });
    // Тап по затемнённому фону закрывает и лабораторию. Крестик и кнопки внутри окна обрабатывает LabPanel.
    this.labEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.labEl) this.toggleLab(false);
    });
    // Окна исследовательских станций: тап по фону закрывает, остальное обрабатывает ResearchPanel.
    this.researchEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.researchEl) this.toggleResearch(false);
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

  releaseSprint(): void {
    this.sprintHeld = false;
    this.sprintBtn.classList.remove('held');
  }

  /** Шкала выносливости. Полная — скрыта; DOM трогаем только при изменениях. */
  setStamina(value: number, exhausted: boolean): void {
    const pct = Math.floor(value);
    const key = pct + (exhausted ? 'x' : '');
    if (key === this.staminaKey) return;
    this.staminaKey = key;
    this.staminaBar.style.width = pct + '%';
    this.staminaEl.setAttribute('aria-valuenow', String(pct));
    this.staminaEl.classList.toggle('show', pct < 100);
    this.staminaEl.classList.toggle('empty', exhausted);
    this.sprintBtn.classList.toggle('off', exhausted);
  }

  private setupSprint(): void {
    const btn = this.sprintBtn;
    let activeId = -1;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activeId = e.pointerId;
      btn.setPointerCapture(activeId);
      this.sprintHeld = true;
      btn.classList.add('held');
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId === activeId) this.releaseSprint();
    };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('lostpointercapture', end);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setFps(fps: number): void {
    this.fpsEl.textContent = 'FPS ' + fps;
  }

  setMode(mode: PerceptionMode): void {
    this.root.classList.toggle('other', mode === 'other');
    this.modeEl.textContent = mode === 'other' ? 'Иное восприятие' : 'Обычное восприятие';
  }

  /**
   * Показывает или прячет кнопку «Восприятие». Сейчас она нужна для бета-тестирования; в финальной игре восприятие
   * выбирается при создании мира: Game передаёт сюда perception.canSwitch, и кнопка скроется сама, HUD менять не придётся.
   */
  setPerceptionSwitch(on: boolean): void {
    this.perceptionBtn.classList.toggle('hidden', !on);
  }

  /** Затемнение экрана при переходе в лабораторию и обратно: 0 — нет, 1 — чёрный. Пишет в DOM только при смене значения. */
  setFade(v: number): void {
    const r = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    if (r === this.fadeValue) return;
    this.fadeValue = r;
    this.fadeEl.style.opacity = String(r);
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

  /**
   * Передаёт журналу новые данные. Сама перерисовка откладывается до открытия журнала,
   * поэтому картинки снимков не читаются и не декодируются, пока игрок в них не смотрит.
   */
  setJournal(cards: JournalCard[], photoSrc: (id: string) => string | null): void {
    this.journalPanel.setData(cards, photoSrc);
    if (this.journalEl.classList.contains('open')) this.journalPanel.render();
  }

  /** Режим камеры: кнопка меняет подпись, интерфейс показывает рамку и затвор. */
  setCameraMode(on: boolean): void {
    this.root.classList.toggle('cam-on', on);
    this.cameraBtn.textContent = on ? 'Выйти' : 'Камера';
    this.cameraBtn.classList.toggle('on', on);
  }

  /** open не указан — переключить. */
  toggleJournal(open?: boolean): void {
    if (this.journalEl.classList.toggle('open', open)) {
      this.closeExcept(this.journalEl);
      this.journalPanel.render();
    }
    this.syncOpen();
  }

  /** open не указан — переключить. */
  toggleInventory(open?: boolean): void {
    if (this.invEl.classList.toggle('open', open)) this.closeExcept(this.invEl);
    this.syncOpen();
  }

  /** open не указан — переключить. */
  toggleLab(open?: boolean): void {
    if (this.labEl.classList.toggle('open', open)) this.closeExcept(this.labEl);
    this.syncOpen();
  }

  /** open не указан — переключить. */
  toggleResearch(open?: boolean): void {
    if (this.researchEl.classList.toggle('open', open)) this.closeExcept(this.researchEl);
    this.syncOpen();
  }

  get researchOpen(): boolean {
    return this.researchEl.classList.contains('open');
  }

  /** Кнопка «Позвать»/«Отменить» над кнопками действий; null — спрятать. DOM трогаем только при смене. */
  setCall(text: string | null): void {
    if (text === this.callText) return;
    this.callText = text;
    if (text !== null) this.callBtn.textContent = text;
    this.callBtn.classList.toggle('hidden', text === null);
  }

  /** Подпись шкалы изучения («Наблюдение…», «Измерение…»). */
  setStudyLabel(text: string): void {
    if (this.studyLabel.textContent !== text) this.studyLabel.textContent = text;
  }

  /** Открыта ли хоть одна панель (журнал, рюкзак, лаборатория, настройки): игровые действия при этом не нужны. */
  get panelOpen(): boolean {
    return this.anyOpen;
  }

  get labOpen(): boolean {
    return this.labEl.classList.contains('open');
  }

  /** Закрывает все панели (клавиша Escape). */
  closePanels(): void {
    for (const panel of [this.journalEl, this.invEl, this.settingsEl, this.labEl, this.researchEl]) panel.classList.remove('open');
    this.showConfirm(false);
    this.syncOpen();
  }

  /** Перерисовывает рюкзак. Вызывать только при изменении данных. */
  setInventory(rows: InventoryRow[], used: number, capacity: number): void {
    this.bagCount.textContent = `${used}/${capacity}`;
    this.bagBtn.classList.toggle('full', used >= capacity);
    for (const r of rows) {
      const slot = this.quickCounts.get(r.type);
      if (slot) slot.textContent = String(r.count);
    }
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

  /**
   * Ингредиенты и устройства в рюкзаке (отдельно от ресурсов). Строки создаются при первом вызове,
   * дальше только меняются числа и подписи — кнопки не пересоздаются, поэтому нажатие и прокрутка не ломаются.
   */
  setGear(ingredients: IngredientRow[], devices: DeviceRow[]): void {
    for (const r of ingredients) {
      let e = this.ingrRows.get(r.id);
      if (!e) {
        const row = document.createElement('div');
        const icon = document.createElement('span');
        icon.className = 'ico ' + r.icon;
        const text = document.createElement('div');
        text.className = 'txt';
        const name = document.createElement('div');
        name.className = 'name';
        name.textContent = r.name;
        text.appendChild(name);
        const count = document.createElement('div');
        count.className = 'cnt';
        row.append(icon, text, count);
        this.ingrBox.appendChild(row);
        e = { row, count };
        this.ingrRows.set(r.id, e);
      }
      e.row.className = 'invrow' + (r.count === 0 ? ' zero' : '');
      const label = '×' + r.count;
      if (e.count.textContent !== label) e.count.textContent = label;
    }

    let owned = 0;
    for (const d of devices) {
      let e = this.devRows.get(d.id);
      if (!e) {
        const row = document.createElement('div');
        const icon = document.createElement('span');
        icon.className = 'ico ' + d.icon;
        const text = document.createElement('div');
        text.className = 'txt';
        const name = document.createElement('div');
        name.className = 'name';
        name.textContent = d.name;
        const status = document.createElement('div');
        status.className = 'meta';
        text.append(name, status);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.tabIndex = -1;
        btn.className = 'btn devbtn';
        btn.addEventListener('click', () => this.onDeviceAction(d.id));
        row.append(icon, text, btn);
        this.devBox.appendChild(row);
        e = { row, status, btn };
        this.devRows.set(d.id, e);
      }
      e.row.className = 'invrow' + (d.owned ? '' : ' hidden');
      if (d.owned) owned++;
      if (e.status.textContent !== d.status) e.status.textContent = d.status;
      if (e.btn.textContent !== d.actionLabel) e.btn.textContent = d.actionLabel;
      e.btn.classList.toggle('off', !d.actionEnabled);
    }
    this.devEmpty.classList.toggle('hidden', owned > 0);
  }

  /** Закрывает остальные панели, чтобы они не наслаивались. */
  private closeExcept(keep: HTMLElement): void {
    for (const panel of [this.journalEl, this.invEl, this.settingsEl, this.labEl, this.researchEl]) {
      if (panel !== keep) panel.classList.remove('open');
    }
    if (keep !== this.settingsEl) this.showConfirm(false);
  }

  /** open не указан — переключить. При закрытии подтверждение сбрасывается. */
  toggleSettings(open?: boolean): void {
    const now = this.settingsEl.classList.toggle('open', open);
    if (now) this.closeExcept(this.settingsEl);
    else this.showConfirm(false);
    this.syncOpen();
  }

  private syncOpen(): void {
    this.anyOpen = [this.journalEl, this.invEl, this.settingsEl, this.labEl, this.researchEl].some((p) => p.classList.contains('open'));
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
