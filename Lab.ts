import * as THREE from 'three';
import { heightAt } from './terrain';
import type { Collider } from './Forest';
import { SlidingDoor } from './SlidingDoor';

const W = 5.2; // ширина здания, м (локальная ось X)
const D = 4.2; // глубина, м (локальная ось Z); вход — на стороне +Z
const H = 2.7; // высота стен
const T = 0.25; // толщина стен
const DOOR_W = 1.3;
const DOOR_H = 2.1;
/** Радиус, в котором здание гарантированно свободно от деревьев и камней, м. */
const CLEAR = 3.9;
/** Точка входа лежит перед дверью, на таком расстоянии от центра здания, м. */
const DOOR_DIST = D / 2 + 0.9;
/** С какого расстояния от точки входа можно войти, м. */
export const LAB_RANGE = 2.6;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Рисует вывеску один раз при создании, без внешних шрифтов и картинок. */
function signTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#12302a';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#7fe3c4';
    g.lineWidth = 4;
    g.strokeRect(3, 3, 250, 58);
    g.fillStyle = '#b8fff0';
    g.font = '700 30px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('ЛАБОРАТОРИЯ', 128, 34);
  }
  return new THREE.CanvasTexture(c);
}

/**
 * Лаборатория на базе — небольшое стилизованное здание из примитивов.
 * Вход на стороне +Z. Здание твёрдое: к нему подходят снаружи, а «вход» — это точка перед дверью
 * (см. nearDoor), где игрок нажимает «Действие»: дверь отъезжает вбок, и игрок попадает в интерьер
 * (LabInterior). Всё создаётся один раз; в кадре двигается только створка двери, и только пока она едет.
 */
export class Lab {
  readonly group = new THREE.Group();
  /** Центр здания и точка входа в мире. */
  readonly x: number;
  readonly z: number;
  readonly doorX: number;
  readonly doorZ: number;
  /** Поворот здания: в эту сторону смотрит дверь (локальная +Z). Игрок, выходя, смотрит туда же. */
  readonly yaw: number;
  /** Куда ставится игрок, когда выходит из лаборатории: чуть дальше точки входа, лицом от двери. */
  readonly exitX: number;
  readonly exitZ: number;
  private door!: SlidingDoor;

  /**
   * colliders — общий список кругов леса (сюда добавляются стены).
   * avoid — зоны, куда здание ставить нельзя (большой эхо-кристалл, дом существа).
   */
  constructor(colliders: Collider[], avoid: Collider[]) {
    const spot = this.findSpot(colliders, avoid);
    this.x = spot.x;
    this.z = spot.z;
    // Дверь смотрит на точку старта (0, 0): локальная +Z превращается в направление к центру поляны.
    const yaw = Math.atan2(-this.x, -this.z);
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    this.doorX = this.x + s * DOOR_DIST;
    this.doorZ = this.z + c * DOOR_DIST;
    this.yaw = yaw;
    this.exitX = this.x + s * (DOOR_DIST + 0.5);
    this.exitZ = this.z + c * (DOOR_DIST + 0.5);

    // Основание ставим по самой высокой точке под зданием, чтобы оно не уходило в склон.
    let top = -Infinity;
    let low = Infinity;
    for (const [lx, lz] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2], [0, 0]]) {
      const h = heightAt(this.x + lx * c + lz * s, this.z - lx * s + lz * c);
      top = Math.max(top, h);
      low = Math.min(low, h);
    }
    const floorY = top + 0.12;

    this.group.position.set(this.x, floorY, this.z);
    this.group.rotation.y = yaw;
    this.build(floorY - low + 0.4);

    // Стены для столкновений: шесть кругов покрывают площадь здания.
    for (const lx of [-1.8, 0, 1.8]) {
      for (const lz of [-0.95, 0.95]) {
        colliders.push({ x: this.x + lx * c + lz * s, z: this.z - lx * s + lz * c, r: 1.35 });
      }
    }
  }

  /** Открывает или закрывает дверь; instant — без анимации (когда здания не видно). */
  setDoorOpen(open: boolean, instant = false): void {
    this.door.setOpen(open, instant);
  }

  /** Каждый кадр, пока игрок снаружи. В покое почти ничего не делает. */
  update(dt: number): void {
    this.door.update(dt);
  }

  /** Игрок достаточно близко к двери, чтобы войти. Без выделения памяти. */
  nearDoor(px: number, pz: number): boolean {
    return Math.hypot(px - this.doorX, pz - this.doorZ) < LAB_RANGE;
  }

  /**
   * Ищет ровную свободную площадку недалеко от старта: без деревьев и камней, не рядом с запретными
   * зонами, с проходом к двери. Из подходящих берёт самую ровную. Результат всегда один и тот же.
   * Радиус поиска не больше 10 м, чтобы здание не залезло в зону ресурсов (они начинаются с 15 м).
   */
  private findSpot(colliders: Collider[], avoid: Collider[]): { x: number; z: number } {
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (let r = 6; r <= 10; r++) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        if (colliders.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + CLEAR)) continue;
        if (avoid.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + CLEAR)) continue;
        // К двери должен быть проход: у точки входа нет деревьев и камней.
        const dx = x - (x / r) * DOOR_DIST;
        const dz = z - (z / r) * DOOR_DIST;
        if (colliders.some((q) => Math.hypot(q.x - dx, q.z - dz) < q.r + 1.2)) continue;

        let lo = Infinity;
        let hi = -Infinity;
        for (const [ox, oz] of [[-2.6, -2.1], [2.6, -2.1], [-2.6, 2.1], [2.6, 2.1], [0, 0]]) {
          const h = heightAt(x + ox, z + oz);
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
        }
        const score = hi - lo + Math.abs(wrap(a - Math.PI * 0.75)) * 0.02; // при равенстве — слева-сзади от старта
        if (score < bestScore) {
          bestScore = score;
          best = { x, z };
        }
      }
    }
    // Запасной вариант на случай, если лес поменяли и свободного места не нашлось.
    return best ?? { x: -7, z: 7 };
  }

  private build(foundationDepth: number): void {
    const wall = new THREE.MeshLambertMaterial({ color: 0xd3ddd6 });
    const trim = new THREE.MeshLambertMaterial({ color: 0x3d4f58 });
    const roof = new THREE.MeshLambertMaterial({ color: 0x2f4a50 });
    const floor = new THREE.MeshLambertMaterial({ color: 0xeaf1ec });
    const crate = new THREE.MeshLambertMaterial({ color: 0x8a6a46 });
    const glow = new THREE.MeshBasicMaterial({ color: 0x7fe3c4 });
    const warm = new THREE.MeshBasicMaterial({ color: 0xfff1b8 });
    const cyan = new THREE.MeshBasicMaterial({ color: 0x8ffcff });

    const box = (
      w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.group.add(m);
      return m;
    };

    // Основание уходит под землю на склоне, пол — чуть выше его верха.
    box(W + 0.5, foundationDepth, D + 0.5, 0, -foundationDepth / 2 + 0.02, 0, trim);
    box(W - 0.1, 0.06, D - 0.1, 0, 0.05, 0, floor);

    // Стены: задняя, боковые и передняя с дверным проёмом.
    const wy = H / 2 + 0.06;
    box(W, H, T, 0, wy, -D / 2 + T / 2, wall);
    box(T, H, D, -W / 2 + T / 2, wy, 0, wall);
    box(T, H, D, W / 2 - T / 2, wy, 0, wall);
    const sideW = (W - DOOR_W) / 2;
    box(sideW, H, T, -(DOOR_W / 2 + sideW / 2), wy, D / 2 - T / 2, wall);
    box(sideW, H, T, DOOR_W / 2 + sideW / 2, wy, D / 2 - T / 2, wall);
    box(DOOR_W, H - DOOR_H, T, 0, 0.06 + DOOR_H + (H - DOOR_H) / 2, D / 2 - T / 2, wall);

    // Створка двери: тоньше стены, отъезжает вбок и прячется в левом куске стены.
    const leaf = box(DOOR_W - 0.04, DOOR_H, 0.1, 0, 0.06 + DOOR_H / 2, D / 2 - T / 2, trim);
    this.door = new SlidingDoor(leaf, -DOOR_W);

    // Светящаяся рамка двери.
    box(0.08, DOOR_H, 0.1, -DOOR_W / 2 - 0.04, 0.06 + DOOR_H / 2, D / 2 + 0.02, glow);
    box(0.08, DOOR_H, 0.1, DOOR_W / 2 + 0.04, 0.06 + DOOR_H / 2, D / 2 + 0.02, glow);
    box(DOOR_W + 0.16, 0.08, 0.1, 0, 0.06 + DOOR_H + 0.04, D / 2 + 0.02, glow);

    // Внутри: тёплая лампа, стол с колбами у задней стены — видно через проём.
    box(0.5, 0.08, 0.5, 0, H - 0.1, 0, warm);
    box(2.6, 0.12, 0.8, 0, 0.9, -D / 2 + 0.75, trim);
    box(0.1, 0.84, 0.1, -1.1, 0.5, -D / 2 + 0.75, trim);
    box(0.1, 0.84, 0.1, 1.1, 0.5, -D / 2 + 0.75, trim);
    for (const fx of [-0.8, -0.3, 0.5, 0.95]) {
      const flask = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), fx < 0 ? cyan : warm);
      flask.position.set(fx, 1.1, -D / 2 + 0.75);
      this.group.add(flask);
    }

    // Крыша со свесом, вывеска, антенна с огоньком.
    box(W + 0.7, 0.22, D + 0.7, 0, H + 0.17, 0, roof);
    box(W * 0.55, 0.3, D * 0.55, -0.4, H + 0.43, -0.2, roof);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.48),
      new THREE.MeshBasicMaterial({ map: signTexture() }),
    );
    sign.position.set(0, 0.06 + DOOR_H + 0.36, D / 2 + 0.09); // над дверью, на перемычке
    this.group.add(sign);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.4, 5), trim);
    pole.position.set(1.4, H + 1.1, -0.6);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), cyan);
    beacon.position.set(1.4, H + 1.85, -0.6);
    this.group.add(pole, beacon);

    // Снаружи у двери: ящики и светящиеся банки.
    box(0.7, 0.6, 0.7, -2.15, 0.36, D / 2 + 0.55, crate);
    box(0.5, 0.45, 0.5, -2.35, 0.28, D / 2 + 1.2, crate);
    box(0.45, 0.4, 0.45, -2.1, 0.86, D / 2 + 0.55, crate);
    for (const [jx, jz] of [[2.1, D / 2 + 0.5], [2.45, D / 2 + 0.85]]) {
      const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.4, 8), glow);
      jar.position.set(jx, 0.26, jz);
      this.group.add(jar);
    }
  }
}
