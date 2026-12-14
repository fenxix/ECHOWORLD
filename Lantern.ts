import * as THREE from 'three';

const LIGHT_INTENSITY = 28; // кандела: при дальности 12 м и затухании 2 даёт заметный, но мягкий круг света
const LIGHT_RANGE = 12; // м
const HALO_OPACITY = 0.5;
const FADE_TIME = 0.3; // плавное включение и выключение, с

/** Мягкое светлое пятно: рисуется один раз при создании. */
function haloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,236,190,0.9)');
    grad.addColorStop(0.35, 'rgba(255,214,140,0.38)');
    grad.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

/**
 * Фонарь игрока. Динамическое освещение ограничено одним PointLight без теней, плюс мягкий ореол-спрайт
 * (в дневном свете одна лампа почти не видна, ореол виден всегда).
 *
 * Важно для слабых Android: число источников света влияет на шейдеры всех материалов. Если добавлять и убирать
 * свет при каждом переключении, каждый раз будут пересобираться шейдеры (заметный подвис). Поэтому свет
 * подключается к сцене один раз — когда фонарь впервые появляется у игрока (setOwned) — и дальше только
 * меняет яркость. Пока фонаря нет, света в сцене нет вообще, и это ничего не стоит.
 */
export class Lantern {
  /** Добавляется к группе игрока: свет и ореол двигаются вместе с ним без пересчёта каждый кадр. */
  readonly group = new THREE.Group();
  private readonly light = new THREE.PointLight(0xffd9a0, 0, LIGHT_RANGE, 2);
  private readonly halo: THREE.Sprite;
  private level = 0; // 0..1, текущая яркость
  private goal = 0;
  private firstPerson = false;

  constructor() {
    this.light.position.set(0, 1.9, 0.2);
    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTexture(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.halo.scale.set(4.4, 4.4, 1);
    this.halo.position.y = 1.2;
    this.halo.visible = false;
    this.group.add(this.halo);
  }

  /** Фонарь есть у игрока. Включает источник света в сцене (один раз, навсегда). true — свет добавлен только что. */
  setOwned(owned: boolean): boolean {
    if (!owned || this.light.parent) return false;
    this.group.add(this.light);
    return true;
  }

  get on(): boolean {
    return this.goal === 1;
  }

  /** instant — без плавного перехода (загрузка сохранения). */
  setOn(on: boolean, instant = false): void {
    this.goal = on ? 1 : 0;
    if (instant) {
      this.level = this.goal;
      this.apply();
    }
  }

  /** Вид от первого лица (камера): ореол вокруг головы скрывается, чтобы не застилать кадр. Свет остаётся. */
  setFirstPerson(on: boolean): void {
    this.firstPerson = on;
    this.apply();
  }

  /** Вызывать каждый кадр: пока яркость не достигла цели, меняет её, потом ничего не делает. */
  update(dt: number): void {
    if (this.level === this.goal) return;
    const step = dt / FADE_TIME;
    this.level = this.level < this.goal ? Math.min(this.goal, this.level + step) : Math.max(this.goal, this.level - step);
    this.apply();
  }

  private apply(): void {
    this.light.intensity = this.level * LIGHT_INTENSITY;
    const mat = this.halo.material as THREE.SpriteMaterial;
    mat.opacity = this.level * HALO_OPACITY;
    this.halo.visible = this.level > 0.01 && !this.firstPerson;
  }
}
