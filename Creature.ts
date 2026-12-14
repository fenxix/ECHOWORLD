import * as THREE from 'three';
import { heightAt } from './terrain';
import { OTHER_LAYER } from './Perception';
import type { Collider } from './Forest';
import { ECHOLIS } from './Journal';

type State = 'idle' | 'wander' | 'inspect';

const TERRITORY = 7; // радиус территории вокруг дома, м
const WALK_SPEED = 1.3; // м/с
const INSPECT_DIST = 9; // на каком расстоянии существо замечает игрока, м
const INSPECT_COOLDOWN = 9; // пауза между осмотрами, с
const BODY_R = 0.45;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;

/**
 * Первое существо: «Эхолис». Живёт только в Ином восприятии (слой OTHER_LAYER),
 * при обычном восприятии камера его не рисует вообще.
 * Поведение — три состояния: стоит, бродит по территории, разглядывает игрока.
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

  private state: State = 'idle';
  private timer = 1.5;
  private cooldown = 0;
  private stuck = 0;
  private tx = 0;
  private tz = 0;
  private speed = 0;
  private headYaw = 0;
  private legPhase = 0;

  private readonly body: THREE.Mesh;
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
    this.group.traverse((o) => o.layers.set(OTHER_LAYER));
  }

  /** Что существо делает сейчас (для наблюдений). */
  get behavior(): State {
    return this.state;
  }

  /**
   * Вызывать каждый кадр. visible — включено ли Иное восприятие:
   * логика движения идёт всегда (мир живёт), а анимация частей тела — только пока существо видно.
   */
  update(dt: number, time: number, player: THREE.Vector3, visible: boolean): void {
    const p = this.group.position;
    const pdx = player.x - p.x;
    const pdz = player.z - p.z;
    const pd = Math.hypot(pdx, pdz);
    const toPlayer = Math.atan2(pdx, pdz);
    this.cooldown = Math.max(0, this.cooldown - dt);

    // Пока существо изучают — оно стоит и смотрит на игрока.
    if (this.frozen) {
      this.state = 'inspect';
      this.timer = 2;
    }

    let faceTo = this.heading;
    let goalSpeed = 0;

    switch (this.state) {
      case 'idle':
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

    this.heading += wrap(faceTo - this.heading) * (1 - Math.exp(-5 * dt));
    this.speed += (goalSpeed - this.speed) * (1 - Math.exp(-4 * dt));
    this.moving = this.speed > 0.15;

    if (this.speed > 0.01) {
      p.x += Math.sin(this.heading) * this.speed * dt;
      p.z += Math.cos(this.heading) * this.speed * dt;
      this.collide(p);
    }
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

  private animate(dt: number, time: number, toPlayer: number): void {
    // Голова: при осмотре смотрит на игрока, в покое оглядывается по сторонам.
    let wantYaw = 0;
    let wantTilt = 0;
    if (this.state === 'inspect') {
      wantYaw = clamp(wrap(toPlayer - this.heading), -1, 1);
      wantTilt = Math.sin(time * 2.2) * 0.18; // любопытный наклон
    } else if (this.state === 'idle') {
      wantYaw = Math.sin(time * 0.9) * 0.55;
    }
    const k = 1 - Math.exp(-6 * dt);
    this.headYaw += (wantYaw - this.headYaw) * k;
    this.head.rotation.y = this.headYaw;
    this.head.rotation.z += (wantTilt - this.head.rotation.z) * k;

    // Ноги шагают в такт скорости.
    this.legPhase += dt * this.speed * 7;
    const swing = Math.sin(this.legPhase) * 0.6 * Math.min(1, this.speed / WALK_SPEED);
    this.legs[0].rotation.x = swing;
    this.legs[1].rotation.x = -swing;
    this.legs[2].rotation.x = -swing;
    this.legs[3].rotation.x = swing;

    // Дыхание, виляние хвостом, редкие подёргивания ушей.
    this.body.scale.y = 1 + Math.sin(time * 2) * 0.03;
    this.tail.rotation.y = Math.sin(time * 3) * 0.4;
    for (let i = 0; i < 2; i++) {
      const flick = Math.pow(Math.max(0, Math.sin(time * 1.3 + i * 1.7)), 12) * 0.35;
      this.ears[i].rotation.z = (i === 0 ? 0.3 : -0.3) + (i === 0 ? -flick : flick);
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

  /** Деревья и камни выталкивают существо, как и игрока; за пределы территории не выпускаем. */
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
