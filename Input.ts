import type { Hud } from './Hud';

/** Клавиатура + мышь + касания. Джойстик читаем из Hud. */
export class Input {
  /** Накопленный сдвиг камеры (px). Камера обнуляет после чтения. */
  lookDX = 0;
  lookDY = 0;
  zoom = 0;
  onPerception: () => void = () => {};
  onInteract: () => void = () => {};
  onJournal: () => void = () => {};
  onInventory: () => void = () => {};
  onScanner: () => void = () => {};
  onLantern: () => void = () => {};
  onCamera: () => void = () => {};
  onShutter: () => void = () => {};
  onEscape: () => void = () => {};

  private readonly keys = new Set<string>();
  private readonly out = { x: 0, y: 0 };
  private camPointer = -1;
  private lastX = 0;
  private lastY = 0;

  constructor(canvas: HTMLCanvasElement, private readonly hud: Hud) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyQ') this.onPerception();
      if (e.code === 'KeyE') this.onInteract();
      if (e.code === 'KeyJ') this.onJournal();
      if (e.code === 'KeyI') this.onInventory();
      if (e.code === 'KeyR') this.onScanner();
      if (e.code === 'KeyF') this.onLantern();
      if (e.code === 'KeyC') this.onCamera();
      if (e.code === 'Space' || e.code === 'Enter') this.onShutter();
      if (e.code === 'Escape') {
        this.hud.closePanels();
        this.onEscape();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.camPointer = -1; });

    // Поворот камеры: перетаскивание пальцем или мышью по свободной части экрана.
    canvas.addEventListener('pointerdown', (e) => {
      if (this.camPointer !== -1) return;
      this.camPointer = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.camPointer) return;
      this.lookDX += e.clientX - this.lastX;
      this.lookDY += e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId === this.camPointer) this.camPointer = -1;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom += e.deltaY;
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Бег: зажат Shift или кнопка на экране. */
  get sprinting(): boolean {
    return this.hud.sprintHeld || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** Сбрасывает зажатые клавиши, джойстик и поворот камеры (пауза). */
  reset(): void {
    this.keys.clear();
    this.hud.joy.x = this.hud.joy.y = 0;
    this.hud.releaseSprint();
    this.lookDX = this.lookDY = this.zoom = 0;
  }

  /** Направление движения: x вправо, y вперёд, длина не больше 1. */
  getMove(): { x: number; y: number } {
    const k = this.keys;
    let x = this.hud.joy.x;
    let y = this.hud.joy.y;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.out.x = x;
    this.out.y = y;
    return this.out;
  }
}
