import type { PerceptionMode } from './Perception';

function el<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error('HUD: нет элемента ' + selector);
  return node;
}

/** Игровой интерфейс: FPS, индикатор восприятия, кнопки, джойстик. */
export class Hud {
  /** Значение джойстика: x вправо, y вперёд, от -1 до 1. */
  readonly joy = { x: 0, y: 0 };
  onPerception: () => void = () => {};
  onInteract: () => void = () => {};
  onQuality: () => void = () => {};

  private readonly root = document.createElement('div');
  private readonly fpsEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly qualityEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;

  constructor() {
    this.root.id = 'hud';
    this.root.innerHTML = `
      <div class="fps">FPS --</div>
      <div class="mode"></div>
      <button class="btn small quality" type="button" tabindex="-1"></button>
      <div class="joy"><div class="knob"></div></div>
      <div class="actions">
        <button class="btn round interact" type="button" tabindex="-1">Действие</button>
        <button class="btn round main perception" type="button" tabindex="-1">Восприятие</button>
      </div>
      <div class="toast"></div>`;
    document.body.appendChild(this.root);

    this.fpsEl = el(this.root, '.fps');
    this.modeEl = el(this.root, '.mode');
    this.qualityEl = el(this.root, '.quality');
    this.toastEl = el(this.root, '.toast');

    this.bind(this.qualityEl, () => this.onQuality());
    this.bind(el(this.root, '.interact'), () => this.onInteract());
    this.bind(el(this.root, '.perception'), () => this.onPerception());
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
