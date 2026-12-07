import * as THREE from 'three';
import { heightAt } from './terrain';
import type { Collider } from './Forest';

const WALK_SPEED = 3.6; // м/с (раньше было 5 — стало медленнее на 28%)
const RUN_SPEED = 6; // зарезервировано под будущий режим бега, пока не используется
const ACCEL = 10; // «резкость» разгона, 1/с: чем больше, тем отзывчивее
const DECEL = 8; // «резкость» торможения, 1/с
const RADIUS = 0.4;
const LIMIT = 70; // граница мира от центра

/** Тестовый персонаж из примитивов + движение по рельефу. Перед персонажа — локальная ось +Z. */
export class Player {
  readonly group = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private heading = Math.PI;
  private walk = 0;
  private vx = 0;
  private vz = 0;
  private curSpeed = 0;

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

    this.group.add(body, head, visor, pack, this.legL, this.legR);
    this.group.rotation.y = this.heading;
    this.group.position.y = heightAt(0, 0);
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  /** Ставит игрока в точку (загрузка сохранения): гасит скорость, учитывает коллизии и рельеф. */
  teleport(x: number, z: number): void {
    const p = this.group.position;
    p.x = x;
    p.z = z;
    this.vx = 0;
    this.vz = 0;
    this.curSpeed = 0;
    this.collide(p);
    p.y = heightAt(p.x, p.z);
  }

  /** Текущая скорость, м/с. */
  get speed(): number {
    return this.curSpeed;
  }

  /**
   * move: x вправо, y вперёд (относительно камеры); yaw — поворот камеры.
   * run — задел под режим бега: пока Game его не передаёт, персонаж всегда идёт шагом.
   */
  update(dt: number, move: { x: number; y: number }, yaw: number, run = false): void {
    const p = this.group.position;
    const mag = Math.min(1, Math.hypot(move.x, move.y));
    const active = mag > 0.01;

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
      const top = (run ? RUN_SPEED : WALK_SPEED) * mag; // наклон джойстика = доля скорости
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

    if (this.curSpeed > 0) {
      p.x += this.vx * dt;
      p.z += this.vz * dt;
      this.collide(p);
    }

    // Ноги шагают в такт реальной скорости (при 5 м/с было 9 рад/с — сохраняем шаг на метр).
    this.walk += dt * this.curSpeed * 1.8;
    const swing = Math.sin(this.walk) * 0.7 * Math.min(1, this.curSpeed / WALK_SPEED);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;

    p.y = heightAt(p.x, p.z);
  }

  private collide(p: THREE.Vector3): void {
    for (const c of this.colliders) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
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
