import * as THREE from 'three';
import { heightAt } from './terrain';
import type { Collider } from './Forest';

const SPEED = 5; // м/с
const RADIUS = 0.4;
const LIMIT = 70; // граница мира от центра

/** Тестовый персонаж из примитивов + движение по рельефу. Перед персонажа — локальная ось +Z. */
export class Player {
  readonly group = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private heading = Math.PI;
  private walk = 0;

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

  /** move: x вправо, y вперёд (относительно камеры); yaw — поворот камеры. */
  update(dt: number, move: { x: number; y: number }, yaw: number): void {
    const p = this.group.position;
    const mag = Math.min(1, Math.hypot(move.x, move.y));

    if (mag > 0.01) {
      const s = Math.sin(yaw);
      const c = Math.cos(yaw);
      const mx = -s * move.y + c * move.x;
      const mz = -c * move.y - s * move.x;
      const len = Math.hypot(mx, mz);
      const dx = mx / len;
      const dz = mz / len;

      p.x += dx * SPEED * mag * dt;
      p.z += dz * SPEED * mag * dt;
      this.collide(p);

      const diff = Math.atan2(Math.sin(Math.atan2(dx, dz) - this.heading), Math.cos(Math.atan2(dx, dz) - this.heading));
      this.heading += diff * (1 - Math.exp(-14 * dt));
      this.group.rotation.y = this.heading;

      this.walk += dt * 9 * mag;
      const swing = Math.sin(this.walk) * 0.7;
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
    } else {
      this.legL.rotation.x = 0;
      this.legR.rotation.x = 0;
    }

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
