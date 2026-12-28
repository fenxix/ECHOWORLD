import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { heightAt } from './terrain';
import type { Collider } from './Forest';
import type { InteriorArea } from './LabInterior';
import type { WallBox } from './Lab';

const WALK_SPEED = 3.6; // м/с (раньше было 5 — стало медленнее на 28%)
const RUN_SPEED = 5.8; // м/с, бег (расходует выносливость)
const GAIT_UP = 4; // 1/с: как быстро набираем беговую скорость (тяжелее обычного шага)
const GAIT_DOWN = 5; // 1/с: как быстро возвращаемся к шагу
const ACCEL = 10; // «резкость» разгона, 1/с: чем больше, тем отзывчивее
const DECEL = 8; // «резкость» торможения, 1/с
const RADIUS = 0.3;
const LIMIT = 70; // граница мира от центра

// ---- модель и анимации -------------------------------------------------------------------------------------------
const MODEL_URL = 'models/echo_human.glb'; // лежит в public/, путь относительный (base './')
const MODEL_HEIGHT = 1.7; // высота модели в метрах (в файле она нормирована на 1.0)
/** Метров по земле за один полный цикл шага (обе ноги). Измерено по клипам: при такой привязке стопа не скользит. */
const STRIDE_WALK = 0.956 * (MODEL_HEIGHT / 1.7);
const STRIDE_RUN = 1.63 * (MODEL_HEIGHT / 1.7);
const MOVE_ON = 0.1; // м/с: ниже — стоим (idle)
const MOVE_FULL = 0.7; // м/с: с этой скорости полностью идём
const RUN_FROM = 1.9; // м/с: начало перехода шаг → бег
const RUN_FULL = 3.1; // м/с: полностью бег (на WALK_SPEED = 3.6 уже бег-трусца)
const ACTION_FADE_IN = 0.12; // с
const ACTION_FADE_OUT = 0.25; // с

/** Кости, которые могут занимать «действия» (руки, голова, корпус). Ноги и плащ всегда живут по ходьбе. */
const UPPER_BONES = new Set([
  'Spine', 'Chest', 'Neck', 'Head', 'Shoulder_L', 'Shoulder_R', 'UpperArm_L', 'UpperArm_R',
  'LowerArm_L', 'LowerArm_R', 'Hand_L', 'Hand_R',
]);

/** Одноразовые жесты (верх тела). Играют поверх ходьбы и стояния. */
export type PlayerAction = 'collect' | 'interact' | 'scan' | 'lantern';

interface Layer {
  lower: THREE.AnimationAction; // ноги, таз, плащ
  upper: THREE.AnimationAction; // корпус, голова, руки (можно заменить жестом)
  duration: number;
}

function splitClip(clip: THREE.AnimationClip): { lower: THREE.AnimationClip; upper: THREE.AnimationClip } {
  const up: THREE.KeyframeTrack[] = [];
  const low: THREE.KeyframeTrack[] = [];
  for (const t of clip.tracks) {
    const bone = t.name.slice(0, t.name.lastIndexOf('.'));
    (UPPER_BONES.has(bone) ? up : low).push(t);
  }
  return {
    lower: new THREE.AnimationClip(clip.name + '_lower', clip.duration, low),
    upper: new THREE.AnimationClip(clip.name + '_upper', clip.duration, up),
  };
}

const smooth01 = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Персонаж: модель Echo (скелет, 8 клипов) + движение по рельефу. Перед персонажа — локальная ось +Z.
 * Пока модель грузится, показывается простой примитивный человечек (он же — запасной вариант, если файл не загрузился).
 */
export class Player {
  readonly group = new THREE.Group();
  /** Вызывается один раз, когда модель загружена и показана (Game использует это, чтобы заранее собрать шейдеры). */
  onModelReady: () => void = () => {};

  private readonly fallback = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  /** Модель персонажа после загрузки (до этого вместо неё показывается fallback). */
  private modelRoot: THREE.Object3D | null = null;
  private bodyVisible = true;
  private heading = Math.PI;
  private walk = 0;
  private vy = 0;
  private vx = 0;
  private vz = 0;
  private curSpeed = 0;
  private topSpeed = WALK_SPEED; // плавно меняется между шагом и бегом
  private travelled = 0; // фактическая скорость за последний кадр (с учётом стен)
  /** Пока игрок в лаборатории — её границы и мебель; снаружи null (работает рельеф и лес). */
  private interior: InteriorArea | null = null;
  /** Стены здания лаборатории снаружи (повёрнутые прямоугольники). Пусто, пока здание не задано. */
  private walls: readonly WallBox[] = [];

  // анимация (появляется после загрузки модели)
  private mixer: THREE.AnimationMixer | null = null;
  private idle: Layer | null = null;
  private walkL: Layer | null = null;
  private runL: Layer | null = null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private act: THREE.AnimationAction | null = null; // текущий жест
  private actName = '';
  private actWeight = 0;
  private actReleasing = false;
  private actLoop = false;
  private phase = 0; // фаза шага 0..1

  constructor(private readonly colliders: Collider[]) {
    const cloth = new THREE.MeshLambertMaterial({ color: 0x3f7fbf });
    const skin = new THREE.MeshLambertMaterial({ color: 0xf0c9a0 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x2c3a4a });
    const accent = new THREE.MeshLambertMaterial({ color: 0x7fe3c4 });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.4, 4, 8), cloth);
    body.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skin);
    head.position.y = 1.75;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.12), dark);
    visor.position.set(0, 1.78, 0.18);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.2), accent);
    pack.position.set(0, 1.1, -0.32);

    const legGeo = new THREE.BoxGeometry(0.2, 0.55, 0.22);
    for (const [leg, x] of [[this.legL, -0.14], [this.legR, 0.14]] as const) {
      const mesh = new THREE.Mesh(legGeo, dark);
      mesh.position.y = -0.275;
      leg.add(mesh);
      leg.position.set(x, 0.55, 0);
    }

    this.fallback.add(body, head, visor, pack, this.legL, this.legR);
    this.group.add(this.fallback);
    this.group.rotation.y = this.heading;
    this.group.position.y = heightAt(0, 0);

    this.loadModel();
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  /** Переключает «где мы»: интерьер лаборатории (плоский пол, стены, мебель) или null — внешний мир. */
  setInterior(area: InteriorArea | null): void {
    this.interior = area;
  }

  /** Задаёт стены внешнего здания: через них игрок не проходит. */
  setWalls(walls: readonly WallBox[]): void {
    this.walls = walls;
  }

  /** Прячет или показывает тело персонажа (в режиме камеры вид от первого лица). Свет фонаря при этом остаётся. */
  setBodyVisible(on: boolean): void {
    this.bodyVisible = on;
    this.fallback.visible = on;
    if (this.modelRoot) this.modelRoot.visible = on;
  }

  /** Поворачивает персонажа лицом в сторону angle (тот же угол, что и у движения: atan2(dx, dz)). */
  face(angle: number): void {
    this.heading = angle;
    this.group.rotation.y = angle;
  }

  private groundY(x: number, z: number): number {
    return this.interior ? this.interior.floorY : heightAt(x, z);
  }

  /** Ставит игрока в точку (загрузка сохранения): гасит скорость, учитывает коллизии и рельеф. */
  teleport(x: number, z: number): void {
    const p = this.group.position;
    p.x = x;
    p.z = z;
    this.vx = 0;
    this.vz = 0;
    this.curSpeed = 0;
    this.topSpeed = WALK_SPEED;
    this.travelled = 0;
    p.y = this.groundY(p.x, p.z);
    this.vy = 0;
    this.collide(p);
  }

  /** Текущая скорость, м/с. */
  get speed(): number {
    return this.curSpeed;
  }

  /** Действительно ли персонаж перемещается (в стену упереться — не считается). */
  get moving(): boolean {
    return this.travelled > 0.5;
  }

  /** Короткий жест верхней половиной тела (можно во время ходьбы). Повторный вызов того же жеста перезапускает его. */
  play(name: PlayerAction): void {
    if (!this.mixer || this.actLoop) return; // пока идёт изучение, жесты не перебивают его
    this.startAction(name, false);
  }

  /** Включает/выключает зацикленную позу «изучаю существо». */
  setStudy(on: boolean): void {
    if (!this.mixer) return;
    if (on) {
      this.startAction('study', true);
    } else if (this.act && this.actName === 'study') {
      this.actReleasing = true;
    }
  }

  /**
   * move: x вправо, y вперёд (относительно камеры); yaw — поворот камеры.
   * run — бег: Game передаёт true, только пока это разрешает выносливость.
   */
  update(dt: number, move: { x: number; y: number }, yaw: number, run = false): void {
    const p = this.group.position;
    const mag = Math.min(1, Math.hypot(move.x, move.y));
    const active = mag > 0.01;

    const goal = run && active ? RUN_SPEED : WALK_SPEED;
    const gait = goal > this.topSpeed ? GAIT_UP : GAIT_DOWN;
    this.topSpeed += (goal - this.topSpeed) * (1 - Math.exp(-gait * dt));

    // Целевая скорость: куда и как быстро хотим идти.
    let tx = 0;
    let tz = 0;
    if (active) {
      const s = Math.sin(yaw);
      const c = Math.cos(yaw);
      const mx = -s * move.y + c * move.x;
      const mz = -c * move.y - s * move.x;
      const len = Math.hypot(mx, mz);
      const dx = mx / len;
      const dz = mz / len;
      const top = this.topSpeed * mag; // наклон джойстика = доля скорости
      tx = dx * top;
      tz = dz * top;

      const want = Math.atan2(dx, dz);
      const diff = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
      this.heading += diff * (1 - Math.exp(-14 * dt));
      this.group.rotation.y = this.heading;
    }

    // Плавный разгон и торможение: скорость тянется к целевой.
    const k = 1 - Math.exp(-(active ? ACCEL : DECEL) * dt);
    this.vx += (tx - this.vx) * k;
    this.vz += (tz - this.vz) * k;
    this.curSpeed = Math.hypot(this.vx, this.vz);
    if (!active && this.curSpeed < 0.02) {
      this.vx = 0;
      this.vz = 0;
      this.curSpeed = 0;
    }

    const fromX = p.x;
    const fromZ = p.z;
    if (this.curSpeed > 0) {
      p.x += this.vx * dt;
      p.z += this.vz * dt;
      this.collide(p);
    }
    this.travelled = dt > 0 ? Math.hypot(p.x - fromX, p.z - fromZ) / dt : 0;

    if (this.mixer) this.animate(dt);
    else this.animateFallback(dt);

    // Прыжок, гравитация и опора на камни
    const floor = this.standY(p);
    if (this.vy === 0 && p.y - floor < 0.25) p.y = floor;
    else {
      this.vy -= 18 * dt;
      p.y += this.vy * dt;
      if (p.y <= floor) { p.y = floor; this.vy = 0; }
    }
  }

  // ---- загрузка ------------------------------------------------------------------------------------------------

  private loadModel(): void {
    new GLTFLoader().load(
      MODEL_URL,
      (gltf) => {
        try {
          this.setupModel(gltf.scene, gltf.animations);
        } catch (err) {
          console.warn('Не удалось подготовить модель персонажа, остаётся запасной вариант', err);
        }
      },
      undefined,
      (err) => console.warn('Не удалось загрузить модель персонажа, остаётся запасной вариант', err),
    );
  }

  private setupModel(root: THREE.Object3D, clips: THREE.AnimationClip[]): void {
    const byName = new Map<string, THREE.AnimationClip>();
    for (const c of clips) byName.set(c.name, c);
    for (const need of ['idle', 'walk', 'run']) {
      if (!byName.has(need)) throw new Error('в модели нет клипа ' + need);
    }

    // Материал: как и вся игра — лёгкий Lambert; текстура цвета + нормали.
    root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      const old = mesh.material as THREE.MeshStandardMaterial;
      const mat = new THREE.MeshLambertMaterial({
        map: old.map ?? null,
        normalMap: old.normalMap ?? null,
        normalScale: new THREE.Vector2(0.8, 0.8),
      });
      old.dispose();
      mesh.material = mat;
      mesh.frustumCulled = false; // единственный персонаж всегда рядом с камерой; кости двигают его за пределы bind-сферы
    });
    root.scale.setScalar(MODEL_HEIGHT); // в файле высота 1.0

    const mixer = new THREE.AnimationMixer(root);
    const layer = (name: string, timed: boolean): Layer => {
      const clip = byName.get(name) as THREE.AnimationClip;
      const { lower, upper } = splitClip(clip);
      const lo = mixer.clipAction(lower);
      const up = mixer.clipAction(upper);
      for (const a of [lo, up]) {
        a.setLoop(THREE.LoopRepeat, Infinity);
        a.timeScale = timed ? 0 : 1; // ходьбой и бегом управляем вручную (по фазе шага)
        a.weight = 0;
        a.play();
      }
      return { lower: lo, upper: up, duration: clip.duration };
    };
    this.idle = layer('idle', false);
    this.walkL = layer('walk', true);
    this.runL = layer('run', true);

    for (const name of ['collect', 'interact', 'scan', 'lantern', 'study']) {
      const clip = byName.get(name);
      if (!clip) continue;
      const a = mixer.clipAction(clip);
      a.weight = 0;
      this.actions.set(name, a);
    }

    this.mixer = mixer;
    this.modelRoot = root;
    root.visible = this.bodyVisible;
    this.group.add(root);
    this.group.remove(this.fallback);
    this.fallback.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.animate(0);
    this.onModelReady();
  }

  // ---- анимация ------------------------------------------------------------------------------------------------

  private startAction(name: string, loop: boolean): void {
    const a = this.actions.get(name);
    if (!a) return;
    if (this.act && this.act !== a) {
      this.act.stop();
      this.actWeight = 0;
    }
    a.reset();
    a.enabled = true;
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = true;
    a.timeScale = 1;
    a.weight = 0;
    a.play();
    this.act = a;
    this.actName = name;
    this.actLoop = loop;
    this.actReleasing = false;
  }

  private animate(dt: number): void {
    const idle = this.idle;
    const walk = this.walkL;
    const run = this.runL;
    const mixer = this.mixer;
    if (!idle || !walk || !run || !mixer) return;

    // Веса: стоим / шагаем / бежим. Сумма всегда 1 (иначе кости смешиваются с позой покоя).
    const moving = smooth01((this.curSpeed - MOVE_ON) / (MOVE_FULL - MOVE_ON));
    const rb = smooth01((this.curSpeed - RUN_FROM) / (RUN_FULL - RUN_FROM));
    const wIdle = 1 - moving;
    const wWalk = moving * (1 - rb);
    const wRun = moving * rb;

    // Фаза шага идёт со скоростью земли: метров в секунду / метров за цикл.
    const cps = (1 - rb) * (this.curSpeed / STRIDE_WALK) + rb * (this.curSpeed / STRIDE_RUN);
    this.phase = (this.phase + dt * cps) % 1;
    walk.lower.time = walk.upper.time = this.phase * walk.duration;
    run.lower.time = run.upper.time = this.phase * run.duration;

    // Жест: плавно появляется, в конце (или по setStudy(false)) плавно уходит.
    const act = this.act;
    if (act) {
      if (!this.actLoop && !this.actReleasing && act.time >= act.getClip().duration - ACTION_FADE_OUT) {
        this.actReleasing = true;
      }
      const target = this.actReleasing ? 0 : 1;
      const rate = this.actReleasing ? 1 / ACTION_FADE_OUT : 1 / ACTION_FADE_IN;
      this.actWeight += Math.sign(target - this.actWeight) * Math.min(Math.abs(target - this.actWeight), rate * dt);
      if (this.actReleasing && this.actWeight <= 0) {
        act.stop();
        this.act = null;
        this.actWeight = 0;
        this.actLoop = false;
        this.actReleasing = false;
      } else {
        act.weight = smooth01(this.actWeight);
      }
    }
    const aw = this.act ? smooth01(this.actWeight) : 0;

    idle.lower.weight = wIdle;
    walk.lower.weight = wWalk;
    run.lower.weight = wRun;
    idle.upper.weight = wIdle * (1 - aw);
    walk.upper.weight = wWalk * (1 - aw);
    run.upper.weight = wRun * (1 - aw);

    mixer.update(dt);
  }

  /** Запасной вариант (пока модель не загрузилась): ноги примитивного человечка шагают в такт скорости. */
  private animateFallback(dt: number): void {
    this.walk += dt * this.curSpeed * 1.8;
    const swing = Math.sin(this.walk) * 0.7 * Math.min(1, this.curSpeed / WALK_SPEED);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
  }

  /** Столкновения в интерьере: прямоугольная мебель и стены комнаты. Скользит вдоль преград, ничего не выделяет. */
  private collideInterior(p: THREE.Vector3, a: InteriorArea): void {
    const clamp = THREE.MathUtils.clamp;
    for (let pass = 0; pass < 2; pass++) {
      for (const b of a.boxes) {
        const nx = clamp(p.x, b.x - b.hw, b.x + b.hw); // ближайшая к игроку точка прямоугольника
        const nz = clamp(p.z, b.z - b.hd, b.z + b.hd);
        const dx = p.x - nx;
        const dz = p.z - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= RADIUS * RADIUS) continue;
        if (d2 > 1e-8) {
          const k = (RADIUS - Math.sqrt(d2)) / Math.sqrt(d2);
          p.x += dx * k;
          p.z += dz * k;
        } else {
          // центр оказался внутри прямоугольника (например, после телепорта): выталкиваем по короткой оси
          const px = b.hw - Math.abs(p.x - b.x);
          const pz = b.hd - Math.abs(p.z - b.z);
          if (px < pz) p.x += (p.x >= b.x ? 1 : -1) * (px + RADIUS);
          else p.z += (p.z >= b.z ? 1 : -1) * (pz + RADIUS);
        }
      }
      p.x = clamp(p.x, a.minX + RADIUS, a.maxX - RADIUS);
      p.z = clamp(p.z, a.minZ + RADIUS, a.maxZ - RADIUS);
    }
  }

  /** Столкновения со стенами здания снаружи: работаем в осях здания, выталкиваем по кратчайшему пути. Без выделений памяти. */
  private collideWalls(p: THREE.Vector3): void {
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.walls) {
        const dx = p.x - w.x;
        const dz = p.z - w.z;
        const lx = dx * w.cos - dz * w.sin; // мир → оси здания
        const lz = dx * w.sin + dz * w.cos;
        const nx = Math.max(-w.hw, Math.min(w.hw, lx)); // ближайшая к игроку точка прямоугольника
        const nz = Math.max(-w.hd, Math.min(w.hd, lz));
        const ex = lx - nx;
        const ez = lz - nz;
        const d2 = ex * ex + ez * ez;
        if (d2 >= RADIUS * RADIUS) continue;
        let px: number;
        let pz: number;
        if (d2 > 1e-8) {
          const k = (RADIUS - Math.sqrt(d2)) / Math.sqrt(d2);
          px = ex * k;
          pz = ez * k;
        } else {
          // центр внутри прямоугольника (например, после загрузки сохранения): выталкиваем по короткой оси
          const ax = w.hw - Math.abs(lx);
          const az = w.hd - Math.abs(lz);
          if (ax < az) {
            px = (lx >= 0 ? 1 : -1) * (ax + RADIUS);
            pz = 0;
          } else {
            px = 0;
            pz = (lz >= 0 ? 1 : -1) * (az + RADIUS);
          }
        }
        p.x += px * w.cos + pz * w.sin; // оси здания → мир
        p.z += -px * w.sin + pz * w.cos;
      }
    }
  }

  jump(): void {
    if (this.vy === 0 && this.group.position.y - this.standY(this.group.position) < 0.05) this.vy = 6.5;
  }

  /** Высота опоры: земля или верх камня под ногами. */
  private standY(p: THREE.Vector3): number {
    let y = this.groundY(p.x, p.z);
    if (this.interior) return y;
    for (const c of this.colliders) {
      if (!c.oval || c.top === undefined || c.top > p.y + 0.35) continue;
      const dx = p.x - c.x, dz = p.z - c.z;
      const cos = Math.cos(c.oval.rot), sin = Math.sin(c.oval.rot);
      if (Math.hypot((dx * cos - dz * sin) / c.oval.a, (dx * sin + dz * cos) / c.oval.b) < 1) y = Math.max(y, c.top);
    }
    return y;
  }

  private collide(p: THREE.Vector3): void {
    if (this.interior) {
      this.collideInterior(p, this.interior);
      return;
    }
    this.collideWalls(p);
    for (const c of this.colliders) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      if (c.top !== undefined && p.y >= c.top - 0.35) continue;
      if (c.oval) {
        const cos = Math.cos(c.oval.rot), sin = Math.sin(c.oval.rot);
        const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
        const k = Math.hypot(lx / (c.oval.a + RADIUS), lz / (c.oval.b + RADIUS));
        if (k < 1 && k > 1e-3) {
          const nx = lx / k, nz = lz / k;
          p.x = c.x + nx * cos + nz * sin;
          p.z = c.z - nx * sin + nz * cos;
        }
        continue;
      }
      const min = c.r + RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const k = (min - Math.sqrt(d2)) / Math.sqrt(d2);
        p.x += dx * k;
        p.z += dz * k;
      }
    }
    const dist = Math.hypot(p.x, p.z);
    if (dist > LIMIT) {
      p.x *= LIMIT / dist;
      p.z *= LIMIT / dist;
    }
  }
}
