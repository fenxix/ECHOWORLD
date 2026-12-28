import * as THREE from 'three';

export type PerceptionMode = 'normal' | 'other';

export const isPerceptionMode = (v: unknown): v is PerceptionMode => v === 'normal' || v === 'other';

/**
 * Кто решает, какое восприятие у игрока.
 *  'free'  — БЕТА: игрок свободно переключает режимы кнопкой или клавишей (нужно для тестирования).
 *  'bound' — ФИНАЛ: режим выбирается при создании мира и закреплён за миром и персонажем; переключения нет.
 * Чтобы выключить тестовое переключение, достаточно сменить PERCEPTION_POLICY на 'bound'
 * (или передать 'bound' в конструктор). Сама система Perception, слои и видимость при этом не меняются.
 */
export type PerceptionPolicy = 'free' | 'bound';
export const PERCEPTION_POLICY: PerceptionPolicy = 'free';

/** Слой, который видно только в Ином восприятии. Одна сцена, без дублей. */
export const OTHER_LAYER = 1;

interface Look {
  bg: THREE.Color;
  density: number;
  sky: THREE.Color;
  ground: THREE.Color;
  hemi: number;
  sun: THREE.Color;
  sunI: number;
}

const look = (bg: number, density: number, sky: number, ground: number, hemi: number, sun: number, sunI: number): Look => ({
  bg: new THREE.Color(bg),
  density,
  sky: new THREE.Color(sky),
  ground: new THREE.Color(ground),
  hemi,
  sun: new THREE.Color(sun),
  sunI,
});

const NORMAL = look(0x93ad97, 0.026, 0xd9ecf0, 0x3d4228, 0.85, 0xffe4ad, 1.45);
const OTHER = look(0x103039, 0.034, 0x5aa9c4, 0x071419, 0.85, 0x86cfff, 0.6);
/**
 * Свет в лаборатории: прохладный, мягкий, статичный. Лабораторные материалы тёмные, поэтому полусфера
 * ярче, чем снаружи. Если интерьер выглядит слишком тёмным или блёклым — меняйте hemi и sunI здесь.
 */
const INTERIOR = look(0x0c1317, 0.01, 0xd5f3f8, 0x23323a, 2.4, 0xcfeaff, 0.9);

/**
 * Переключает восприятие: включает/выключает слой камеры и плавно меняет
 * цвет тумана и света. Пересчёт идёт только во время перехода (~1.5 c).
 */
export class Perception {
  mode: PerceptionMode = 'normal';
  onChange: (mode: PerceptionMode) => void = () => {};

  private readonly bg = new THREE.Color();
  private t = 0;
  private goal = 0;
  private interior = false;

  /** Политика выбора восприятия. Меняется через bindToWorld() или в конструкторе. */
  policy: PerceptionPolicy;

  constructor(
    scene: THREE.Scene,
    private readonly fog: THREE.FogExp2,
    private readonly camera: THREE.Camera,
    private readonly hemi: THREE.HemisphereLight,
    private readonly sun: THREE.DirectionalLight,
    policy: PerceptionPolicy = PERCEPTION_POLICY,
  ) {
    this.policy = policy;
    scene.background = this.bg;
    this.apply();
  }

  /** Можно ли сейчас переключать восприятие вручную. В бете — да, в финале — нет. */
  get canSwitch(): boolean {
    return this.policy === 'free';
  }

  /**
   * Закрепляет восприятие за миром: ставит режим мгновенно и запрещает ручное переключение.
   * Это точка входа для будущего создания мира: игрок выбирает режим, мир сохраняет его у себя,
   * при загрузке мира вызывается bindToWorld(сохранённый режим). Второй игрок в том же мире получит
   * свой экземпляр Perception со своим режимом: у каждого своя камера и свои слои, мир физически один.
   */
  bindToWorld(mode: PerceptionMode): void {
    this.policy = 'bound';
    this.restore(mode);
  }

  /** Ручное переключение. В режиме 'bound' ничего не делает и возвращает false. */
  toggle(): boolean {
    if (!this.canSwitch) return false;
    this.mode = this.mode === 'normal' ? 'other' : 'normal';
    this.goal = this.mode === 'other' ? 1 : 0;
    if (this.mode === 'other') this.camera.layers.enable(OTHER_LAYER);
    else this.camera.layers.disable(OTHER_LAYER);
    this.onChange(this.mode);
    return true;
  }

  /** Мгновенно включает режим без анимации перехода (загрузка сохранения). */
  restore(mode: PerceptionMode): void {
    this.mode = mode;
    this.goal = this.t = mode === 'other' ? 1 : 0;
    if (mode === 'other') this.camera.layers.enable(OTHER_LAYER);
    else this.camera.layers.disable(OTHER_LAYER);
    this.apply();
    this.onChange(mode);
  }

  /**
   * Внутри лаборатории включается собственный свет; при выходе возвращается обычный вид (или Иное восприятие).
   * Пока игрок внутри, камера не видит слой Иного восприятия: так проверка видимости Эхолиса в лаборатории
   * честная. Режим игрока при этом не меняется и после выхода возвращается как был.
   */
  setInterior(on: boolean): void {
    if (this.interior === on) return;
    this.interior = on;
    if (on) this.camera.layers.disable(OTHER_LAYER);
    else if (this.mode === 'other') this.camera.layers.enable(OTHER_LAYER);
    this.apply();
  }

  /** Доля Иного восприятия в картинке: 0..1, плавная. */
  get blend(): number {
    return this.t * this.t * (3 - 2 * this.t);
  }

  update(dt: number): void {
    if (this.t === this.goal) return;
    const step = dt / 1.5;
    this.t = this.t < this.goal ? Math.min(this.goal, this.t + step) : Math.max(this.goal, this.t - step);
    this.apply();
  }

  private apply(): void {
    if (this.interior) {
      this.bg.copy(INTERIOR.bg);
      this.fog.color.copy(INTERIOR.bg);
      this.fog.density = INTERIOR.density;
      this.hemi.color.copy(INTERIOR.sky);
      this.hemi.groundColor.copy(INTERIOR.ground);
      this.hemi.intensity = INTERIOR.hemi;
      this.sun.color.copy(INTERIOR.sun);
      this.sun.intensity = INTERIOR.sunI;
      return;
    }
    const k = this.t * this.t * (3 - 2 * this.t);
    this.bg.lerpColors(NORMAL.bg, OTHER.bg, k);
    this.fog.color.copy(this.bg);
    this.fog.density = THREE.MathUtils.lerp(NORMAL.density, OTHER.density, k);
    this.hemi.color.lerpColors(NORMAL.sky, OTHER.sky, k);
    this.hemi.groundColor.lerpColors(NORMAL.ground, OTHER.ground, k);
    this.hemi.intensity = THREE.MathUtils.lerp(NORMAL.hemi, OTHER.hemi, k);
    this.sun.color.lerpColors(NORMAL.sun, OTHER.sun, k);
    this.sun.intensity = THREE.MathUtils.lerp(NORMAL.sunI, OTHER.sunI, k);
  }
}
