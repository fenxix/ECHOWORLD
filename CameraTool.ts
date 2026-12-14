import type { PerceptionMode } from './Perception';
import { PhotoStore } from './PhotoStore';
import { rateShot, type PhotoQuality } from './PhotoTypes';
import type { CreatureSight, FrameNdc, Photographable } from './CreatureSight';

export type ShotKind = 'none' | 'off' | 'ready';

/** Что показывает камера сейчас. Один и тот же объект перезаписывается — на каждый кадр ничего не создаётся. */
export interface ShotState {
  kind: ShotKind;
  quality: PhotoQuality | null;
  /** id существа в кадре, если снимок засчитается. */
  creatureId: string | null;
  /** Ключ для интерфейса: меняется только когда нужно перерисовать подпись. */
  key: string;
}

const MAX_RANGE = 28; // м: дальше существо различить нельзя
const MIN_VISIBLE = 0.25; // меньше четверти контрольных точек на виду — существо считается скрытым
const MIN_FRAMED = 0.4; // сколько существа должно быть внутри рамки
const SCAN_INTERVAL = 0.125; // с: проверка попадания в кадр 8 раз в секунду, не каждый кадр
const SHOT_COOLDOWN = 0.9; // с между снимками
const OUT_WIDTH = 384; // px: ширина сохраняемого снимка
const JPEG_QUALITY = 0.72;
const JPEG_QUALITY_LOW = 0.5;
const SOFT_LIMIT_CHARS = 90_000; // если картинка тяжелее — пересжимаем сильнее

export interface FrameRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Режим камеры: следит, что попало в рамку, оценивает снимок и забирает кусочек изображения из рендера.
 * Вне режима камеры не делает ничего (проверок нет, нагрузки нет).
 */
export class CameraTool {
  active = false;
  readonly state: ShotState = { kind: 'none', quality: null, creatureId: null, key: 'none' };

  private frame: FrameNdc | null = null;
  private rect: FrameRect | null = null;
  private vw = 1;
  private vh = 1;
  private timer = 0;
  private cooldown = 0;

  constructor(private readonly sight: CreatureSight) {}

  enter(): void {
    this.active = true;
    this.timer = 0;
    this.set('none', null, null);
  }

  exit(): void {
    this.active = false;
    this.set('none', null, null);
  }

  /** Рамка видоискателя в пикселях экрана (берётся из разметки). */
  setFrame(rect: FrameRect, viewW: number, viewH: number): void {
    this.rect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    this.vw = Math.max(1, viewW);
    this.vh = Math.max(1, viewH);
    this.frame = {
      cx: ((rect.left + rect.width / 2) / this.vw) * 2 - 1,
      cy: 1 - ((rect.top + rect.height / 2) / this.vh) * 2,
      hx: Math.max(0.01, rect.width / this.vw),
      hy: Math.max(0.01, rect.height / this.vh),
    };
  }

  /** Можно ли сейчас нажимать затвор. */
  get cooledDown(): boolean {
    return this.cooldown <= 0;
  }

  startCooldown(): void {
    this.cooldown = SHOT_COOLDOWN;
  }

  /** Раз в кадр: считает время и раз в SCAN_INTERVAL обновляет состояние. Возвращает текущее состояние. */
  update(dt: number, target: Photographable, mode: PerceptionMode): ShotState {
    if (this.cooldown > 0) this.cooldown -= dt;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = SCAN_INTERVAL;
      this.evaluate(target, mode);
    }
    return this.state;
  }

  /** Немедленная проверка (в момент нажатия затвора), независимо от таймера. */
  evaluate(target: Photographable, mode: PerceptionMode): ShotState {
    const r = this.sight.sample(target, mode, this.frame);
    // Невидимое при текущем восприятии, слишком далёкое, за краем экрана или почти целиком закрытое — «в кадре ничего нет».
    // Подробностей («оно здесь, но вы его не видите») игроку не выдаём.
    if (!r.perceived || r.distance > MAX_RANGE || !r.inView || r.visible < MIN_VISIBLE) {
      this.set('none', null, null);
    } else if (r.inFrame < MIN_FRAMED) {
      this.set('off', null, null);
    } else {
      const q = rateShot({ distance: r.distance, visible: r.visible, offCenter: r.offCenter, inFrame: r.inFrame });
      this.set('ready', q, target.info.id);
    }
    return this.state;
  }

  private set(kind: ShotKind, quality: PhotoQuality | null, creatureId: string | null): void {
    const s = this.state;
    s.kind = kind;
    s.quality = quality;
    s.creatureId = creatureId;
    s.key = quality ? kind + ':' + quality : kind;
  }

  /**
   * Вырезает область рамки из уже нарисованного кадра и сжимает до JPEG. Вызывать сразу после renderer.render,
   * в том же обращении к событийному циклу: пока кадр не ушёл на экран, его пиксели ещё доступны.
   * Временный canvas освобождается сразу. null — снимок не получился.
   */
  capture(source: HTMLCanvasElement): string | null {
    const f = this.rect;
    if (!f) return null;
    const kx = source.width / this.vw;
    const ky = source.height / this.vh;
    const sx = Math.max(0, Math.round(f.left * kx));
    const sy = Math.max(0, Math.round(f.top * ky));
    const sw = Math.min(source.width - sx, Math.round(f.width * kx));
    const sh = Math.min(source.height - sy, Math.round(f.height * ky));
    if (sw < 16 || sh < 16) return null;

    const outW = Math.min(OUT_WIDTH, sw);
    const outH = Math.max(1, Math.round((outW * sh) / sw));
    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    try {
      const g = c.getContext('2d');
      if (!g) return null;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
      let url = c.toDataURL('image/jpeg', JPEG_QUALITY);
      if (url.length > SOFT_LIMIT_CHARS) url = c.toDataURL('image/jpeg', JPEG_QUALITY_LOW);
      return PhotoStore.isValid(url) ? url : null;
    } catch {
      return null;
    } finally {
      c.width = 0; // освобождаем память временного canvas
      c.height = 0;
    }
  }
}
