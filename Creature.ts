import * as THREE from 'three';
import { heightAt } from './terrain';
import { OTHER_LAYER } from './Perception';
import type { Collider } from './Forest';
import type { WallBox } from './Lab';
import type { CreatureBehavior } from './Observer';
import { ECHOLIS } from './Journal';
import {
  BODY_CIRCLES, FEED_STAND, GATE_ENTRY, PEN_IN, REST_SPOT,
  type BehaviorKind, type FeedReaction,
} from './LabResearch';

/** Внутреннее состояние (анимация и осмотр). Что делает существо «по плану», определяет mode. */
type State = 'idle' | 'wander' | 'inspect' | 'rest' | 'react';

/**
 * Где существо находится и чем занято.
 *  wild   — живёт в лесу на своей территории;
 *  follow — идёт за игроком (его позвали);
 *  return — возвращается на свою территорию (после сопровождения или если оказалось вдали от дома);
 *  lab    — в исследовательской зоне лаборатории (в лесу его при этом нет).
 */
export type CreatureMode = 'wild' | 'follow' | 'return' | 'lab';

/** Почему сопровождение закончилось. */
export type FollowEnd = 'lost' | 'stuck' | 'cancel';

const TERRITORY = 7; // радиус территории вокруг дома, м
const WALK_SPEED = 1.3; // м/с
const INSPECT_DIST = 9; // на каком расстоянии существо замечает игрока, м
const INSPECT_COOLDOWN = 9; // пауза между осмотрами, с
const BODY_R = 0.45;

// Сопровождение
const FOLLOW_MIN_SPEED = 1.4; // м/с
const FOLLOW_MAX_SPEED = 3.2; // чуть медленнее игрока (3,6), чтобы можно было оторваться
const FOLLOW_STOP_IN = 2.3; // подошёл так близко — останавливается и смотрит на игрока
const FOLLOW_GO_OUT = 3.2; // игрок отошёл дальше — снова идёт
export const FOLLOW_LOSE_DIST = 15; // дальше — контакт потерян, сопровождение прекращается
export const FOLLOW_LAG_DIST = 9; // дальше — существо «отстаёт» (игра может предупредить)
const FOLLOW_STUCK_TIME = 7; // с без продвижения — не может пройти
const RETURN_DONE = TERRITORY * 0.7;

// Лаборатория
const LAB_SPEED = 0.8; // в вольере не бегает
const LAB_REACT_SPEED = 1.8;
const LAB_NOTICE = 6.5;
const LAB_TURN = 2.2; // рад/с, самый быстрый поворот тела в вольере

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;

/** Паузы между повторами одного и того же события, с (чтобы одна ситуация не писалась десять раз). */
const EVENT_COOLDOWN: Record<BehaviorKind, number> = {
  rested: 5, looked_around: 6, approached: 8, retreated: 8, curious: 10, startled: 30, tracked_motion: 10,
};
const EVENT_ORDER: readonly BehaviorKind[] = [
  'rested', 'looked_around', 'approached', 'retreated', 'curious', 'startled', 'tracked_motion',
];

type Script = 'attend' | 'feed' | null;

/**
 * Первое существо: «Эхолис». Живёт только в Ином восприятии (слой OTHER_LAYER),
 * при обычном восприятии камера его не рисует вообще.
 *
 * Одно и то же существо — в лесу, в пути за игроком и в лаборатории: второй модели нет, поэтому оно не может
 * оказаться в двух местах сразу. В лаборатории оно остаётся живым: стоит, бродит по вольеру, осматривается,
 * отдыхает на подстилке и реагирует на игрока (состояния idle, wander, inspect, rest, react).
 */
export class Creature {
  readonly group = new THREE.Group();
  /** Описание для журнала и камеры (id, восприятие). */
  readonly info = ECHOLIS;
  /** Контрольные точки для камеры, в локальных координатах: центр тела, голова, кончик хвоста, бока. */
  readonly sightPoints: readonly THREE.Vector3[] = [
    new THREE.Vector3(0, 0.66, 0),
    new THREE.Vector3(0, 0.98, 0.52),
    new THREE.Vector3(0, 1.0, -0.85),
    new THREE.Vector3(-0.3, 0.55, 0.05),
    new THREE.Vector3(0.3, 0.55, 0.05),
  ];
  readonly homeX: number;
  readonly homeZ: number;
  /** Куда повёрнуто тело (рад), перед — локальная ось +Z. */
  heading = 0;
  /** Идёт ли сейчас (нужно для следов). */
  moving = false;
  /** Игра ставит true, пока существо изучают: оно замирает и смотрит на игрока. */
  frozen = false;
  /** Сколько метров существо прошло в лаборатории; игра обнуляет перед проверкой следов. */
  labWalked = 0;
  /** Сопровождение закончилось само (потеряли контакт, застряли) или по отмене. */
  onFollowEnd: ((why: FollowEnd) => void) | null = null;
  /** Реальное событие поведения в лаборатории (для наблюдений). */
  onLabEvent: ((kind: BehaviorKind) => void) | null = null;

  private _mode: CreatureMode = 'wild';
  private state: State = 'idle';
  private timer = 1.5;
  private cooldown = 0;
  private stuck = 0;
  private tx = 0;
  private tz = 0;
  private speed = 0;
  private headYaw = 0;
  private legPhase = 0;
  private walls: readonly WallBox[] = [];

  // сопровождение
  private holding = false;
  private side = 1;
  private lastX = 0;
  private lastZ = 0;
  private lastCheck = 0;
  private winT = 0;
  private winD = 0;
  private winPX = 0;
  private winPZ = 0;
  private _followDist = 0;
  private _face = 0;

  // лаборатория
  private labFloorY = 0;
  private script: Script = null;
  private attX = 0;
  private attZ = 0;
  private attHeading = 0;
  private attReached = false;
  private feedPhase: 'go' | 'act' | null = null;
  private feedReaction: FeedReaction = 'eat';
  private feedT = 0;
  private feedTotalT = 0;
  private feedDone: (() => void) | null = null;
  private inspectPlayer = false;
  private inspectT = 0;
  private poiAngle = 0;
  private restPhase: 'go' | 'down' = 'go';
  private restT = 0;
  private restEmitted = false;
  private reactT = 0;
  private reactAway = 0;
  private restK = 0;
  private pitch = 0;
  private earBack = 0;
  private glowT = 0;
  private pInit = false;
  private ppx = 0;
  private ppz = 0;
  private prevPd = 0;
  private pSpeed = 0;
  private closing = 0;
  private stillT = 0;
  private motionT = 0;
  private drift = 0;
  private restCooldown = 0;
  private pace = false;
  private labTimeout = 0;
  private readonly evCool: Record<BehaviorKind, number> = {
    rested: 0, looked_around: 0, approached: 0, retreated: 0, curious: 0, startled: 0, tracked_motion: 0,
  };
  private _ox = 0;
  private _oz = 0;

  private readonly body: THREE.Mesh;
  private readonly bodyMat: THREE.MeshLambertMaterial;
  private readonly head = new THREE.Group();
  private readonly tail = new THREE.Group();
  private readonly legs: THREE.Group[] = [];
  private readonly ears: THREE.Mesh[] = [];

  constructor(private readonly colliders: Collider[]) {
    // Дом — свободная от деревьев и камней точка недалеко от старта, впереди слева.
    const home = this.findHome(-13, -17);
    this.homeX = home.x;
    this.homeZ = home.z;
    this.tx = home.x;
    this.tz = home.z;
    this.group.position.set(home.x, heightAt(home.x, home.z), home.z);
    this.heading = rand(0, Math.PI * 2);

    const bodyMat = new THREE.MeshLambertMaterial({ color: 0x7fd8ff, emissive: 0x2a6f8a });
    this.bodyMat = bodyMat;
    const accentMat = new THREE.MeshLambertMaterial({ color: 0xb48cff, emissive: 0x4a2f8a });
    const legMat = new THREE.MeshLambertMaterial({ color: 0x5aa8d8, emissive: 0x1a4a6a });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfff6a8 });

    this.body = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8).scale(1, 0.85, 1.45), bodyMat);
    this.body.position.y = 0.66;

    // Голова — отдельная группа, чтобы поворачиваться к игроку независимо от тела.
    this.head.position.set(0, 0.92, 0.5);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.23, 10, 8), bodyMat);
    const earGeo = new THREE.ConeGeometry(0.08, 0.3, 4).translate(0, 0.15, 0);
    const eyeGeo = new THREE.SphereGeometry(0.045, 6, 5);
    this.head.add(skull);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, accentMat);
      ear.position.set(side * 0.13, 0.17, -0.02);
      ear.rotation.z = -side * 0.3;
      this.ears.push(ear);
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.1, 0.04, 0.19);
      this.head.add(ear, eye);
    }

    // Хвост: конус, повёрнутый назад-вверх, качается вокруг вертикальной оси.
    const tailMesh = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.7, 6).translate(0, 0.35, 0), accentMat);
    tailMesh.rotation.x = -Math.PI / 2 + 0.6;
    this.tail.position.set(0, 0.78, -0.5);
    this.tail.add(tailMesh);

    const legGeo = new THREE.CylinderGeometry(0.055, 0.04, 0.42, 5).translate(0, -0.21, 0);
    for (const [x, z] of [[-0.2, 0.34], [0.2, 0.34], [-0.2, -0.34], [0.2, -0.34]] as const) {
      const leg = new THREE.Group();
      leg.add(new THREE.Mesh(legGeo, legMat));
      leg.position.set(x, 0.44, z);
      this.legs.push(leg);
      this.group.add(leg);
    }

    this.group.add(this.body, this.head, this.tail);
    this.group.rotation.y = this.heading;
    // Всё существо живёт только в слое Иного восприятия.
    this.applyLayer(OTHER_LAYER);
  }

  // ---- состояние снаружи ----

  get mode(): CreatureMode {
    return this._mode;
  }

  get inLab(): boolean {
    return this._mode === 'lab';
  }

  get following(): boolean {
    return this._mode === 'follow';
  }

  /** Расстояние до игрока во время сопровождения (м). */
  get followDist(): number {
    return this._followDist;
  }

  /** Дошло ли существо до точки, куда его позвали у станции (labAttend). */
  get attentionReached(): boolean {
    return this.script === 'attend' && this.attReached;
  }

  /** Существо сейчас идёт к станции или стоит у неё (labAttend не отменён). */
  get attending(): boolean {
    return this.script === 'attend';
  }

  /** Идёт реакция на кормление. */
  get feedBusy(): boolean {
    return this.script === 'feed';
  }

  /** Что существо делает сейчас (для наблюдений). Сопровождение и возвращение домой — это ходьба. */
  get behavior(): CreatureBehavior {
    if (this._mode === 'follow' || this._mode === 'return') return 'wander';
    if (this.state === 'wander' || this.state === 'inspect') return this.state;
    return 'idle';
  }

  /** Стены здания (лаборатории): существо не ходит сквозь них. */
  setWalls(walls: readonly WallBox[]): void {
    this.walls = walls;
  }

  /** Куда записать положение существа в лесу: где оно стоит или (если в лаборатории) его дом. */
  worldState(): { x: number; z: number; heading: number } {
    if (this._mode === 'lab') return { x: this.homeX, z: this.homeZ, heading: 0 };
    return { x: this.group.position.x, z: this.group.position.z, heading: this.heading };
  }

  // ---- сопровождение ----

  /** Существо идёт за игроком. false — сейчас нельзя (оно в лаборатории). */
  startFollow(): boolean {
    if (this._mode === 'lab') return false;
    if (this._mode === 'follow') return true;
    this._mode = 'follow';
    this.holding = false;
    this.stuck = 0;
    this.lastCheck = 0;
    this.lastX = this.group.position.x;
    this.lastZ = this.group.position.z;
    this.winT = 0;
    this.winD = -1;
    this.side = Math.random() < 0.5 ? 1 : -1;
    this.state = 'wander';
    return true;
  }

  /**
   * Прекратить сопровождение. Существо вернётся на свою территорию (если оказалось далеко от дома).
   * silent — не сообщать наружу (игрок сам вошёл в лабораторию и существо уже учтено).
   */
  endFollow(why: FollowEnd, silent = false): void {
    if (this._mode !== 'follow') return;
    this.backToWild();
    if (!silent) this.onFollowEnd?.(why);
  }

  private backToWild(): void {
    const hd = Math.hypot(this.group.position.x - this.homeX, this.group.position.z - this.homeZ);
    this._mode = hd > TERRITORY + 1.5 ? 'return' : 'wild';
    this.stuck = 0;
    this.speed *= 0.5;
    this.enterIdle();
    this.cooldown = 3; // не бросается разглядывать игрока сразу после отмены
  }

  // ---- переходы мир ↔ лаборатория ----

  /** Существо вошло в лабораторию: появляется в вольере у ворот. floorY — высота пола интерьера. */
  enterLab(floorY: number): void {
    this._mode = 'lab';
    this.labFloorY = floorY;
    this.script = null;
    this.feedPhase = null;
    this.frozen = false;
    this.holding = false;
    this.group.position.set(GATE_ENTRY.x, floorY, GATE_ENTRY.z);
    this.heading = Math.PI; // смотрит на зал
    this.group.rotation.y = this.heading;
    this.speed = 0;
    this.restK = 0;
    this.pitch = 0;
    this.earBack = 0;
    this.pInit = false;
    this.drift = 0;
    this.motionT = 0;
    this.stillT = 0;
    for (const k of EVENT_ORDER) this.evCool[k] = 0;
    this.restCooldown = 20;
    this.enterIdle();
    this.applyLayer(0); // в лаборатории его видно при любом восприятии
  }

  /** Игрок снова вошёл в лабораторию, где уже живёт существо: его положение сохраняется, наблюдение игрока сбрасывается. */
  labSync(): void {
    this.pInit = false;
    this.drift = 0;
    this.motionT = 0;
    this.stillT = 0;
    this.closing = 0;
    this.pSpeed = 0;
  }

  /** Существо выпущено: оно снаружи, в точке (x, z), и идёт к своему дому. */
  leaveLab(x: number, z: number, heading: number): void {
    this.script = null;
    this.feedPhase = null;
    this.glowT = 0;
    this.placeOutside(x, z, heading);
  }

  /** Поставить существо в лесу (загрузка сохранения). Если оно далеко от дома — оно к нему вернётся. */
  placeInWorld(x: number, z: number, heading: number): void {
    this.script = null;
    this.feedPhase = null;
    this.placeOutside(x, z, heading);
  }

  private placeOutside(x: number, z: number, heading: number): void {
    const p = this.group.position;
    p.set(x, heightAt(x, z), z);
    this.heading = heading;
    this.group.rotation.y = heading;
    this.speed = 0;
    this.restK = 0;
    this.pitch = 0;
    this.earBack = 0;
    this._mode = Math.hypot(x - this.homeX, z - this.homeZ) > TERRITORY + 1.5 ? 'return' : 'wild';
    this.collide(p);
    p.y = heightAt(p.x, p.z);
    this.enterIdle();
    this.applyLayer(OTHER_LAYER);
  }

  private applyLayer(layer: number): void {
    this.group.traverse((o) => o.layers.set(layer));
  }

  /** Проверка видимости: пока true, существо видно только в Ином восприятии (как и в лесу), иначе — всегда. */
  setOtherOnly(on: boolean): void {
    if (this._mode !== 'lab') return;
    this.applyLayer(on ? OTHER_LAYER : 0);
  }

  /** Проверка свечения: шерсть ярче пульсирует заданное время, с. */
  pulseGlow(seconds: number): void {
    this.glowT = seconds;
  }

  // ---- лабораторные сценарии ----

  /** Существо подходит к точке у станции и встаёт там, глядя в сторону heading. */
  labAttend(x: number, z: number, heading: number): void {
    if (this._mode !== 'lab' || this.script === 'feed') return;
    this.clampPoint(x, z, heading);
    this.attX = this._ox;
    this.attZ = this._oz;
    this.attHeading = heading;
    this.attReached = false;
    this.script = 'attend';
    this.labTimeout = 0;
  }

  /** Проверка следов: пока включено, существо охотнее ходит по вольеру (иначе за 20 секунд оно может и не пройтись). */
  labPace(on: boolean): void {
    this.pace = on;
    if (on && this._mode === 'lab' && this.script === null && this.state !== 'react') this.enterIdle();
  }

  /** Отпустить существо: дальше живёт своей жизнью. */
  labRelease(): void {
    if (this.script === 'attend') {
      this.script = null;
      this.attReached = false;
      this.enterIdle();
    }
  }

  /** Предложить еду: существо идёт к миске и реагирует. done вызывается, когда реакция сыграна. */
  labFeed(reaction: FeedReaction, done: () => void): boolean {
    if (this._mode !== 'lab' || this.script === 'feed') return false;
    this.script = 'feed';
    this.feedPhase = 'go';
    this.feedReaction = reaction;
    this.feedDone = done;
    this.feedT = 0;
    this.feedTotalT = reaction === 'eat' ? 3 : reaction === 'interest' ? 2.6 : 1.8;
    this.labTimeout = 0;
    if (this.state === 'rest' || this.state === 'react') this.enterIdle();
    return true;
  }

  // ---- главный цикл ----

  /**
   * Вызывать каждый кадр. visible — включено ли Иное восприятие:
   * логика движения идёт всегда (мир живёт), а анимация частей тела — только пока существо видно.
   * В лаборатории игрок и существо в координатах интерьера, существо видно всегда.
   */
  update(dt: number, time: number, player: THREE.Vector3, visible: boolean): void {
    if (this._mode === 'lab') {
      this.updateLab(dt, time, player);
      return;
    }
    const p = this.group.position;
    const pdx = player.x - p.x;
    const pdz = player.z - p.z;
    const pd = Math.hypot(pdx, pdz);
    const toPlayer = Math.atan2(pdx, pdz);
    this.cooldown = Math.max(0, this.cooldown - dt);

    let faceTo = this.heading;
    let goalSpeed = 0;

    if (this.frozen) {
      // Пока существо изучают — оно стоит и смотрит на игрока.
      this.state = 'inspect';
      this.timer = 2;
      faceTo = toPlayer;
    } else if (this._mode === 'follow') {
      this._followDist = pd;
      if (pd > FOLLOW_LOSE_DIST) {
        this.endFollow('lost');
      } else {
        if (pd < FOLLOW_STOP_IN) this.holding = true;
        else if (pd > FOLLOW_GO_OUT) this.holding = false;
        if (this.holding) {
          this.state = 'inspect'; // стоит рядом и смотрит на игрока
          faceTo = toPlayer;
          this.stuck = 0;
          this.lastCheck = 0;
          this.winT = 0;
          this.winD = -1;
        } else {
          this.state = 'wander';
          this.steer(p.x, p.z, player.x, player.z);
          faceTo = this._face;
          const want = clamp(FOLLOW_MIN_SPEED + (pd - 3) * 0.7, FOLLOW_MIN_SPEED, FOLLOW_MAX_SPEED);
          goalSpeed = want * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
          this.checkStuck(dt, p, player, FOLLOW_STUCK_TIME);
        }
      }
    } else if (this._mode === 'return') {
      const dx = this.homeX - p.x;
      const dz = this.homeZ - p.z;
      if (Math.hypot(dx, dz) < RETURN_DONE) {
        this._mode = 'wild';
        this.enterIdle();
      } else {
        this.state = 'wander';
        this.steer(p.x, p.z, this.homeX, this.homeZ);
        faceTo = this._face;
        goalSpeed = WALK_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
        this.stuck += dt;
        if (this.stuck > 14) this._mode = 'wild'; // не пробиться: дальше territory вернёт на место
      }
    } else {
      switch (this.state) {
        case 'idle':
        case 'rest':
        case 'react':
          this.timer -= dt;
          if (this.cooldown <= 0 && pd < INSPECT_DIST) this.enterInspect();
          else if (this.timer <= 0) this.pickTarget();
          break;

        case 'wander': {
          const dx = this.tx - p.x;
          const dz = this.tz - p.z;
          this.stuck += dt;
          if (this.cooldown <= 0 && pd < INSPECT_DIST) {
            this.enterInspect();
          } else if (Math.hypot(dx, dz) < 0.4 || this.stuck > 9) {
            this.enterIdle();
          } else {
            faceTo = Math.atan2(dx, dz);
            // Сначала поворачивается к цели, потом идёт: чем больше угол, тем медленнее.
            goalSpeed = WALK_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
          }
          break;
        }

        case 'inspect':
          faceTo = toPlayer;
          this.timer -= dt;
          if (this.timer <= 0) {
            this.cooldown = INSPECT_COOLDOWN;
            this.enterIdle();
          }
          break;
      }
    }

    this.heading += wrap(faceTo - this.heading) * (1 - Math.exp(-5 * dt));
    this.speed += (goalSpeed - this.speed) * (1 - Math.exp(-4 * dt));
    this.moving = this.speed > 0.15;

    if (this.speed > 0.01) {
      p.x += Math.sin(this.heading) * this.speed * dt;
      p.z += Math.cos(this.heading) * this.speed * dt;
    }
    this.collide(p);
    p.y = heightAt(p.x, p.z);
    this.group.rotation.y = this.heading;

    if (visible) this.animate(dt, time, toPlayer);
  }

  private enterIdle(): void {
    this.state = 'idle';
    this.timer = rand(1.5, 3.5);
  }

  private enterInspect(): void {
    this.state = 'inspect';
    this.timer = rand(2.5, 4);
  }

  /** Выбирает случайную свободную точку на своей территории. */
  private pickTarget(): void {
    const p = this.group.position;
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * TERRITORY;
      const x = this.homeX + Math.cos(a) * r;
      const z = this.homeZ + Math.sin(a) * r;
      if (Math.hypot(x - p.x, z - p.z) < 2) continue;
      if (!this.isClear(x, z, BODY_R + 0.6)) continue;
      this.tx = x;
      this.tz = z;
      this.state = 'wander';
      this.stuck = 0;
      return;
    }
    this.enterIdle(); // подходящей точки не нашли — постоим ещё
  }

  /** Пока идёт сопровождение: раз в секунду проверяем, сдвинулось ли существо, хотя должно идти. */
  private checkStuck(dt: number, p: THREE.Vector3, player: THREE.Vector3, limit: number): void {
    // Кроме покадровой проверки смотрим на окно в 10 с: игрок почти не двигался, а существо за это время ни на метр
    // не приблизилось (мечется в тупике или ходит по кругу) — оно «не может пройти».
    const pd = Math.hypot(player.x - p.x, player.z - p.z);
    if (this.winD < 0) {
      this.winD = pd;
      this.winPX = player.x;
      this.winPZ = player.z;
      this.winT = 0;
    }
    this.winT += dt;
    if (this.winT >= 10) {
      const playerMoved = Math.hypot(player.x - this.winPX, player.z - this.winPZ);
      const progress = this.winD - pd;
      this.winD = -1;
      if (playerMoved < 3 && progress < 1) {
        this.endFollow('stuck');
        return;
      }
    }
    this.lastCheck += dt;
    if (this.lastCheck < 1) return;
    this.lastCheck = 0;
    const moved = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
    this.lastX = p.x;
    this.lastZ = p.z;
    if (moved < 0.35) {
      this.stuck += 1;
      if (this.stuck === 3) this.side = -this.side; // попробовать обойти с другой стороны
      if (this.stuck >= limit) this.endFollow('stuck');
    } else {
      this.stuck = 0;
    }
  }

  /**
   * Направление к цели с обходом деревьев, камней и стен здания: к прямому курсу добавляется отталкивание от
   * близких преград. Если путь прямо перегорожен — идёт вдоль преграды. Результат в _face. Память не выделяется.
   */
  private steer(px: number, pz: number, gx: number, gz: number): void {
    let dx = gx - px;
    let dz = gz - pz;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    let rx = 0;
    let rz = 0;
    const near = 1.3;
    for (const c of this.colliders) {
      const ex = px - c.x;
      const ez = pz - c.z;
      const hard = c.r + BODY_R;
      const range = hard + near;
      const d2 = ex * ex + ez * ez;
      if (d2 >= range * range || d2 < 1e-6) continue;
      const dd = Math.sqrt(d2);
      const w = Math.min(1.5, (range - dd) / near);
      rx += (ex / dd) * w;
      rz += (ez / dd) * w;
    }
    for (const w of this.walls) {
      const ox = px - w.x;
      const oz = pz - w.z;
      const lx = ox * w.cos - oz * w.sin;
      const lz = ox * w.sin + oz * w.cos;
      const nx = Math.max(-w.hw, Math.min(w.hw, lx));
      const nz = Math.max(-w.hd, Math.min(w.hd, lz));
      const ex = lx - nx;
      const ez = lz - nz;
      const d2 = ex * ex + ez * ez;
      const range = BODY_R + near;
      if (d2 >= range * range) continue;
      let lax: number;
      let laz: number;
      if (d2 > 1e-8) {
        const dd = Math.sqrt(d2);
        lax = ex / dd;
        laz = ez / dd;
      } else {
        lax = lx >= 0 ? 1 : -1;
        laz = 0;
      }
      const wgt = d2 > 1e-8 ? Math.min(1.5, (range - Math.sqrt(d2)) / near) : 1.5;
      rx += (lax * w.cos + laz * w.sin) * wgt; // оси здания → мир
      rz += (-lax * w.sin + laz * w.cos) * wgt;
    }
    let sx = dx + rx * 1.3;
    let sz = dz + rz * 1.3;
    const sl = Math.hypot(sx, sz);
    if (sl < 1e-4 || (sx * dx + sz * dz) / sl < 0.15) {
      // прямой путь закрыт: двигаемся вдоль преграды
      sx = -dz * this.side + dx * 0.3;
      sz = dx * this.side + dz * 0.3;
    }
    this._face = Math.atan2(sx, sz);
  }

  // ---- лаборатория ----

  /**
   * Ближайшая допустимая точка для центра тела при заданном направлении «вперёд»: голова, туловище и кончик хвоста
   * целиком остаются внутри вольера. Результат в _ox, _oz.
   */
  private clampPoint(x: number, z: number, heading: number): void {
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    for (let pass = 0; pass < 3; pass++) {
      for (const c of BODY_CIRCLES) {
        const cx = x + fx * c.off;
        const cz = z + fz * c.off;
        const lo = PEN_IN.x0 + c.r;
        const hi = PEN_IN.x1 - c.r;
        if (cx < lo) x += lo - cx;
        else if (cx > hi) x -= cx - hi;
        const zlo = PEN_IN.z0 + c.r;
        const zhi = PEN_IN.z1 - c.r;
        if (cz < zlo) z += zlo - cz;
        else if (cz > zhi) z -= cz - zhi;
      }
    }
    this._ox = x;
    this._oz = z;
  }

  /**
   * Дошло ли тело до места (x, z) с учётом ограждения: если голова или хвост упираются в стекло раньше, чем центр
   * тела дойдёт до точки, место считается достигнутым. Без этого существо, подходящее к точке у стены «носом в стену»,
   * вечно упиралось бы в стекло.
   */
  private reachedSpot(x: number, z: number, tol: number): boolean {
    const p = this.group.position;
    this.clampPoint(x, z, this.heading);
    return Math.hypot(this._ox - p.x, this._oz - p.z) < tol;
  }

  private emit(kind: BehaviorKind): void {
    if (this.evCool[kind] > 0) return;
    this.evCool[kind] = EVENT_COOLDOWN[kind];
    this.onLabEvent?.(kind);
  }

  private labWander(x: number, z: number): void {
    const p = this.group.position;
    this.clampPoint(x, z, Math.atan2(x - p.x, z - p.z));
    this.tx = this._ox;
    this.tz = this._oz;
    this.state = 'wander';
    this.stuck = 0;
  }

  /** Выбор следующего занятия в покое. Вероятности подобраны так, чтобы существо в основном стояло, бродило и отдыхало. */
  private labDecide(player: THREE.Vector3, pd: number): void {
    const p = this.group.position;
    if (this.pace) {
      // Идёт проверка следов: выбираем точку подальше от текущей, чтобы существо действительно прошлось.
      let bx = p.x;
      let bz = p.z;
      let far = 0;
      for (let i = 0; i < 4; i++) {
        const x = rand(PEN_IN.x0 + 0.9, PEN_IN.x1 - 0.9);
        const z = rand(PEN_IN.z0 + 0.9, PEN_IN.z1 - 0.9);
        const d = Math.hypot(x - p.x, z - p.z);
        if (d > far) {
          far = d;
          bx = x;
          bz = z;
        }
      }
      if (far > 1) this.labWander(bx, bz);
      else this.enterIdle();
      return;
    }
    const near = pd < LAB_NOTICE;
    const r = Math.random();
    if (near && this.stillT > 2.5) {
      // Игрок стоит рядом спокойно: подходит к стеклу, если далеко от него, или любопытно разглядывает игрока.
      const gx = clamp(player.x, PEN_IN.x0 + 0.8, PEN_IN.x1 - 0.8);
      const gz = clamp(player.z, PEN_IN.z0 + 0.8, PEN_IN.z1 - 0.8);
      if (Math.hypot(gx - p.x, gz - p.z) > 1.6 && r < 0.7) {
        this.labWander(gx, gz);
        return;
      }
      if (r < 0.55) {
        this.inspectPlayer = true;
        this.inspectT = 0;
        this.state = 'inspect';
        this.timer = rand(3, 5);
        return;
      }
    }
    const w = Math.random();
    if (w < 0.34) {
      // Бродит. Если игрок рядом, иногда уходит подальше от него.
      let bx = 0;
      let bz = 0;
      let best = -1;
      for (let i = 0; i < 3; i++) {
        const x = rand(PEN_IN.x0 + 0.9, PEN_IN.x1 - 0.9);
        const z = rand(PEN_IN.z0 + 0.9, PEN_IN.z1 - 0.9);
        if (Math.hypot(x - p.x, z - p.z) < 1.2) continue;
        const score = near && Math.random() < 0.6 ? Math.hypot(x - player.x, z - player.z) : Math.random();
        if (score > best) {
          best = score;
          bx = x;
          bz = z;
        }
      }
      if (best >= 0) this.labWander(bx, bz);
      else this.enterIdle();
    } else if (w < 0.54 && this.restCooldown <= 0) {
      this.state = 'rest';
      this.restPhase = 'go';
      this.restEmitted = false;
    } else if (w < 0.84) {
      // Осматривается: смотрит по сторонам, не на игрока.
      this.inspectPlayer = false;
      this.inspectT = 0;
      this.poiAngle = this.heading + rand(-1.2, 1.2);
      this.state = 'inspect';
      this.timer = rand(2.5, 4);
      this.emit('looked_around');
    } else {
      this.enterIdle();
    }
  }

  private enterReact(toPlayer: number): void {
    this.state = 'react';
    this.reactT = 0;
    this.reactAway = toPlayer + Math.PI;
    this.script = this.script === 'attend' ? null : this.script;
    this.attReached = false;
    this.emit('startled');
  }

  private updateLab(dt: number, time: number, player: THREE.Vector3): void {
    const p = this.group.position;
    const pdx = player.x - p.x;
    const pdz = player.z - p.z;
    const pd = Math.hypot(pdx, pdz);
    const toPlayer = Math.atan2(pdx, pdz);

    // Что делает игрок: скорость, насколько быстро приближается, как долго стоит.
    if (!this.pInit) {
      this.pInit = true;
      this.ppx = player.x;
      this.ppz = player.z;
      this.prevPd = pd;
      this.pSpeed = 0;
      this.closing = 0;
    }
    const k = 1 - Math.exp(-6 * dt);
    const inst = dt > 0 ? Math.hypot(player.x - this.ppx, player.z - this.ppz) / dt : 0;
    const clos = dt > 0 ? (this.prevPd - pd) / dt : 0;
    this.ppx = player.x;
    this.ppz = player.z;
    this.prevPd = pd;
    this.pSpeed += (Math.min(inst, 8) - this.pSpeed) * k;
    this.closing += (clamp(clos, -8, 8) - this.closing) * k;
    this.stillT = this.pSpeed < 0.35 ? this.stillT + dt : 0;
    for (const e of EVENT_ORDER) this.evCool[e] = Math.max(0, this.evCool[e] - dt);
    this.restCooldown = Math.max(0, this.restCooldown - dt);

    const scripted = this.script !== null;

    // Резкое приближение пугает; обычное движение рядом — привлекает внимание.
    if (this.state !== 'react' && this.script !== 'feed' && this.evCool.startled <= 0 && pd < 3.8 && this.closing > 2.4 && this.pSpeed > 2.2) {
      this.enterReact(toPlayer);
    }
    if (pd < 6 && this.pSpeed > 0.9 && this.state !== 'react' && !scripted) this.motionT += dt;
    else this.motionT = Math.max(0, this.motionT - dt);
    if (this.motionT > 1.2 && this.evCool.tracked_motion <= 0 && this.state !== 'react' && this.state !== 'rest') {
      this.emit('tracked_motion');
      this.motionT = 0;
      this.inspectPlayer = true;
      this.inspectT = 0;
      this.state = 'inspect';
      this.timer = 1.8;
    }

    let faceTo = this.heading;
    let goal = 0;
    const bx = p.x;
    const bz = p.z;

    if (this.script === 'feed') {
      this.labTimeout += dt;
      const feed = FEED_STAND;
      if (this.feedPhase === 'go') {
        const dx = feed.x - p.x;
        const dz = feed.z - p.z;
        const dist = Math.hypot(dx, dz);
        const aligned = Math.abs(wrap(feed.heading - this.heading)) < 0.3;
        const there = dist < 0.2 || this.reachedSpot(feed.x, feed.z, 0.2);
        if ((there && aligned) || this.labTimeout > 14) {
          this.feedPhase = 'act';
          this.feedT = 0;
          this.state = 'idle';
        } else if (!there) {
          faceTo = Math.atan2(dx, dz);
          goal = LAB_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
        } else {
          faceTo = feed.heading;
        }
      } else {
        faceTo = feed.heading;
        this.feedT += dt;
        if (this.feedT >= this.feedTotalT) {
          const done = this.feedDone;
          this.feedDone = null;
          this.feedPhase = null;
          this.script = null;
          if (this.feedReaction === 'sniff_refuse') this.labWander(-7.0, -3.4); // отворачивается и уходит
          else this.enterIdle();
          done?.();
        }
      }
    } else if (this.state === 'react') {
      this.reactT += dt;
      if (this.reactT < 0.7) {
        faceTo = this.reactAway;
        goal = LAB_REACT_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)) * 0.5 + 0.5);
      } else {
        faceTo = toPlayer;
      }
      if (this.reactT > 1.9) this.enterIdle();
    } else if (this.script === 'attend') {
      const dx = this.attX - p.x;
      const dz = this.attZ - p.z;
      const dist = Math.hypot(dx, dz);
      const arrived = dist <= 0.25 || this.reachedSpot(this.attX, this.attZ, 0.25);
      if (!this.attReached) this.labTimeout += dt;
      if (!this.attReached && !arrived) {
        faceTo = Math.atan2(dx, dz);
        goal = LAB_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
      } else {
        // дошёл: разворачивается мордой в нужную сторону и только потом считается «подошедшим»
        faceTo = this.attHeading;
        if (Math.abs(wrap(this.attHeading - this.heading)) < 0.3) this.attReached = true;
      }
      if (this.labTimeout > 14) this.attReached = true;
      this.state = this.attReached ? 'inspect' : 'wander';
      this.inspectPlayer = false;
      this.poiAngle = this.attHeading;
    } else {
      switch (this.state) {
        case 'idle':
          this.timer -= dt;
          if (this.timer <= 0 || (this.pace && this.timer < 1.2)) this.labDecide(player, pd);
          break;

        case 'wander': {
          const dx = this.tx - p.x;
          const dz = this.tz - p.z;
          this.stuck += dt;
          if (Math.hypot(dx, dz) < 0.3 || this.stuck > 10 || this.reachedSpot(this.tx, this.tz, 0.3)) {
            this.enterIdle();
          } else {
            faceTo = Math.atan2(dx, dz);
            goal = LAB_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
          }
          break;
        }

        case 'inspect':
          this.inspectT += dt;
          faceTo = this.inspectPlayer ? toPlayer : this.poiAngle;
          if (this.inspectPlayer && this.inspectT > 1.6 && pd < LAB_NOTICE && this.pSpeed < 0.6) this.emit('curious');
          this.timer -= dt;
          if (this.timer <= 0) this.enterIdle();
          break;

        case 'rest': {
          if (this.restPhase === 'go') {
            const dx = REST_SPOT.x - p.x;
            const dz = REST_SPOT.z - p.z;
            const dist = Math.hypot(dx, dz);
            if (dist < 0.2 || this.reachedSpot(REST_SPOT.x, REST_SPOT.z, 0.2)) {
              this.restPhase = 'down';
              this.restT = rand(7, 12);
              faceTo = REST_SPOT.heading;
            } else {
              faceTo = Math.atan2(dx, dz);
              goal = LAB_SPEED * Math.max(0, Math.cos(wrap(faceTo - this.heading)));
            }
          } else {
            faceTo = REST_SPOT.heading;
            this.restT -= dt;
            if (!this.restEmitted && this.restK > 0.85) {
              this.restEmitted = true;
              this.emit('rested');
            }
            if (this.restT <= 0 || pd < 1.3) {
              this.restCooldown = 25;
              this.enterIdle();
            }
          }
          break;
        }
      }
    }

    // Поворот плавный и не быстрее LAB_TURN: иначе у стекла голова «заметала» бы дугу и тело скользило бы вбок.
    const turn = wrap(faceTo - this.heading) * (1 - Math.exp(-5 * dt));
    this.heading += clamp(turn, -LAB_TURN * dt, LAB_TURN * dt);
    this.speed += (goal - this.speed) * (1 - Math.exp(-4 * dt));
    this.moving = this.speed > 0.15;
    if (this.speed > 0.01) {
      p.x += Math.sin(this.heading) * this.speed * dt;
      p.z += Math.cos(this.heading) * this.speed * dt;
    }
    this.clampPoint(p.x, p.z, this.heading); // тело целиком остаётся внутри ограждения
    p.x = this._ox;
    p.z = this._oz;
    p.y = this.labFloorY;
    this.group.rotation.y = this.heading;

    const step = Math.hypot(p.x - bx, p.z - bz);
    if (this.moving) this.labWalked += step;

    // Подошёл к игроку или отошёл от него — по реальному смещению существа вдоль линии «существо — игрок».
    if (pd > 0.3 && pd < 6.5) {
      const ds = ((p.x - bx) * pdx + (p.z - bz) * pdz) / pd;
      this.drift += ds;
    }
    this.drift -= this.drift * Math.min(1, 0.15 * dt);
    if (this.drift > 1 && pd < 4.6) {
      this.emit('approached');
      this.drift = 0;
    } else if (this.drift < -1) {
      this.emit('retreated');
      this.drift = 0;
    }

    this.animate(dt, time, toPlayer);
  }

  private animate(dt: number, time: number, toPlayer: number): void {
    const lab = this._mode === 'lab';
    // Голова: при осмотре смотрит на игрока, в покое оглядывается по сторонам.
    let wantYaw = 0;
    let wantTilt = 0;
    let wantPitch = 0;
    if (this.state === 'inspect') {
      if (lab && !this.inspectPlayer) {
        wantYaw = Math.sin(time * 1.4) * 0.8;
      } else {
        wantYaw = clamp(wrap(toPlayer - this.heading), -1, 1);
        wantTilt = Math.sin(time * 2.2) * 0.18; // любопытный наклон
      }
    } else if (this.state === 'idle') {
      wantYaw = Math.sin(time * 0.9) * 0.55;
    } else if (this.state === 'react') {
      wantPitch = -0.25;
    }
    if (lab && this.feedPhase === 'act') {
      wantYaw = 0;
      if (this.feedReaction === 'eat') wantPitch = 0.7 + Math.sin(time * 9) * 0.08;
      else if (this.feedReaction === 'sniff_refuse') wantPitch = 0.5 + Math.sin(time * 12) * 0.05;
      else {
        wantPitch = 0.15;
        wantTilt = Math.sin(time * 3) * 0.25;
      }
    }
    const k = 1 - Math.exp(-6 * dt);
    this.headYaw += (wantYaw - this.headYaw) * k;
    this.head.rotation.y = this.headYaw;
    this.head.rotation.z += (wantTilt - this.head.rotation.z) * k;
    this.pitch += (wantPitch - this.pitch) * k;
    this.head.rotation.x = this.pitch;

    // Поза отдыха: туловище опускается, ноги сгибаются, лапы остаются на полу.
    const restTarget = lab && this.state === 'rest' && this.restPhase === 'down' ? 1 : 0;
    this.restK += (restTarget - this.restK) * (1 - Math.exp(-2.5 * dt));
    const rk = this.restK;
    this.body.position.y = 0.66 - 0.2 * rk;
    this.head.position.y = 0.92 - 0.2 * rk;
    this.tail.position.y = 0.78 - 0.18 * rk;
    for (let i = 0; i < 4; i++) {
      this.legs[i].position.y = 0.44 - 0.22 * rk;
      this.legs[i].scale.y = 1 - 0.52 * rk;
    }

    // Ноги шагают в такт скорости.
    this.legPhase += dt * this.speed * 7;
    const swing = Math.sin(this.legPhase) * 0.6 * Math.min(1, this.speed / WALK_SPEED);
    this.legs[0].rotation.x = swing;
    this.legs[1].rotation.x = -swing;
    this.legs[2].rotation.x = -swing;
    this.legs[3].rotation.x = swing;

    // Испуг: уши прижаты, хвост опущен.
    this.earBack += ((lab && this.state === 'react' ? 1 : 0) - this.earBack) * k;

    // Дыхание, виляние хвостом, редкие подёргивания ушей.
    this.body.scale.y = 1 + Math.sin(time * 2) * 0.03 * (1 - rk * 0.5);
    this.tail.rotation.y = Math.sin(time * 3) * 0.4 * (1 - this.earBack * 0.8) * (1 - rk * 0.6);
    this.tail.rotation.x = this.earBack * 0.6;
    for (let i = 0; i < 2; i++) {
      const flick = Math.pow(Math.max(0, Math.sin(time * 1.3 + i * 1.7)), 12) * 0.35;
      const base = (i === 0 ? 0.3 : -0.3) + (i === 0 ? -flick : flick);
      this.ears[i].rotation.z = base + (i === 0 ? 1 : -1) * this.earBack * 0.9;
    }

    // Проверка свечения: шерсть ярче и пульсирует.
    if (this.glowT > 0) {
      this.glowT = Math.max(0, this.glowT - dt);
      const env = Math.min(1, this.glowT / 0.6);
      this.bodyMat.emissiveIntensity = 1 + 1.4 * env * (0.5 + 0.5 * Math.sin(time * 6));
    } else if (this.bodyMat.emissiveIntensity !== 1) {
      this.bodyMat.emissiveIntensity = 1;
    }
  }

  private findHome(px: number, pz: number): { x: number; z: number } {
    for (let r = 0; r <= 24; r += 3) {
      const steps = r === 0 ? 1 : 10;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2 + r * 0.7;
        const x = px + Math.cos(a) * r;
        const z = pz + Math.sin(a) * r;
        if (this.isClear(x, z, 2.5)) return { x, z };
      }
    }
    return { x: px, z: pz };
  }

  private isClear(x: number, z: number, margin: number): boolean {
    for (const c of this.colliders) {
      if (Math.hypot(c.x - x, c.z - z) < c.r + margin) return false;
    }
    return true;
  }

  /**
   * Деревья, камни и стены здания выталкивают существо, как и игрока. Пока оно живёт у себя дома, за пределы
   * территории не выпускаем; в пути за игроком и при возвращении территория не ограничивает.
   */
  private collide(p: THREE.Vector3): void {
    for (const c of this.colliders) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const min = c.r + BODY_R;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const k = (min - Math.sqrt(d2)) / Math.sqrt(d2);
        p.x += dx * k;
        p.z += dz * k;
      }
    }
    this.collideWalls(p);
    if (this._mode === 'wild') {
      const hx = p.x - this.homeX;
      const hz = p.z - this.homeZ;
      const hd = Math.hypot(hx, hz);
      const max = TERRITORY + 2;
      if (hd > max) {
        p.x = this.homeX + (hx * max) / hd;
        p.z = this.homeZ + (hz * max) / hd;
      }
    }
  }

  /** Стены здания снаружи: считаем в осях здания, выталкиваем по кратчайшему пути. */
  private collideWalls(p: THREE.Vector3): void {
    if (this.walls.length === 0) return;
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.walls) {
        const dx = p.x - w.x;
        const dz = p.z - w.z;
        const lx = dx * w.cos - dz * w.sin;
        const lz = dx * w.sin + dz * w.cos;
        const nx = Math.max(-w.hw, Math.min(w.hw, lx));
        const nz = Math.max(-w.hd, Math.min(w.hd, lz));
        const ex = lx - nx;
        const ez = lz - nz;
        const d2 = ex * ex + ez * ez;
        if (d2 >= BODY_R * BODY_R) continue;
        let px: number;
        let pz: number;
        if (d2 > 1e-8) {
          const k = (BODY_R - Math.sqrt(d2)) / Math.sqrt(d2);
          px = ex * k;
          pz = ez * k;
        } else {
          const ax = w.hw - Math.abs(lx);
          const az = w.hd - Math.abs(lz);
          if (ax < az) {
            px = (lx >= 0 ? 1 : -1) * (ax + BODY_R);
            pz = 0;
          } else {
            px = 0;
            pz = (lz >= 0 ? 1 : -1) * (az + BODY_R);
          }
        }
        p.x += px * w.cos + pz * w.sin;
        p.z += -px * w.sin + pz * w.cos;
      }
    }
  }
}
