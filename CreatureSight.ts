import * as THREE from 'three';
import { heightAt } from './terrain';
import type { PerceptionMode } from './Perception';
import type { CreatureInfo } from './Journal';
import type { WallBox } from './Lab';

/** Всё, что можно сфотографировать. Новые существа просто реализуют этот интерфейс. */
export interface Photographable {
  readonly info: CreatureInfo;
  readonly group: THREE.Object3D;
  /** Контрольные точки в локальных координатах существа. Первая — центр тела (по ней считаются расстояние и центровка). */
  readonly sightPoints: readonly THREE.Vector3[];
}

/** Круглое препятствие (ствол дерева, камень): центр на земле, радиус и высота над землёй. */
export interface Blocker {
  x: number;
  z: number;
  r: number;
  h: number;
}

/** Рамка видоискателя в координатах экрана -1..1: центр и половина размера по каждой оси. */
export interface FrameNdc {
  cx: number;
  cy: number;
  hx: number;
  hy: number;
}

export interface SightResult {
  /** Существо видно при текущем восприятии игрока (слой камеры, видимость объекта). */
  perceived: boolean;
  /** Расстояние от камеры до центра существа, м. */
  distance: number;
  /** Центр существа перед камерой и в пределах экрана. */
  inView: boolean;
  /** Доля контрольных точек, которые на экране и не закрыты. */
  visible: number;
  /** Доля контрольных точек внутри рамки. */
  inFrame: number;
  /** Смещение центра от центра рамки: 0 — в центре, 1 — на краю рамки. Без рамки — 0. */
  offCenter: number;
}

const TERRAIN_STEPS = 10; // сколько точек луча сверяем с рельефом
const TERRAIN_MARGIN = 0.12; // м: небольшой запас, чтобы бугорок у лап не считался перекрытием

/**
 * Проверки «что видит игрок». Деревья, камни и стены представлены теми же кругами и прямоугольниками, которыми игра
 * уже считает столкновения, поэтому проверка перекрытия — это несколько десятков арифметических операций, без обхода
 * геометрии сцены. Вызывать нужно редко (несколько раз в секунду) и только когда это нужно (камера включена,
 * идёт наблюдение). Объекты для вычислений заведены заранее: на каждый вызов ничего не создаётся.
 */
export class CreatureSight {
  /** Общий объект с результатом: его перезаписывает каждый sample(). Не хранить, читать сразу. */
  readonly result: SightResult = { perceived: false, distance: 0, inView: false, visible: 0, inFrame: 0, offCenter: 99 };

  private readonly world = new THREE.Vector3();
  private readonly view = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly blockers: readonly Blocker[],
    private readonly walls: readonly WallBox[],
  ) {}

  /** Может ли игрок видеть существо при этом восприятии. Без этого камера его не «замечает». */
  canPerceive(target: Photographable, mode: PerceptionMode): boolean {
    return target.info.perception === mode && target.group.visible && this.camera.layers.test(target.group.layers);
  }

  sample(target: Photographable, mode: PerceptionMode, frame: FrameNdc | null): SightResult {
    const r = this.result;
    r.perceived = this.canPerceive(target, mode);
    r.distance = 0;
    r.inView = false;
    r.visible = 0;
    r.inFrame = 0;
    r.offCenter = 99;
    if (!r.perceived) return r;

    const cam = this.camera;
    cam.updateMatrixWorld();
    target.group.updateWorldMatrix(true, false);
    const ex = cam.position.x;
    const ey = cam.position.y;
    const ez = cam.position.z;

    const pts = target.sightPoints;
    let seen = 0;
    let framed = 0;
    for (let i = 0; i < pts.length; i++) {
      const w = this.world.copy(pts[i]).applyMatrix4(target.group.matrixWorld);
      const v = this.view.copy(w).applyMatrix4(cam.matrixWorldInverse);
      if (v.z >= -cam.near) continue; // за спиной камеры
      v.applyMatrix4(cam.projectionMatrix); // дальше v — координаты экрана -1..1
      const onScreen = v.x >= -1 && v.x <= 1 && v.y >= -1 && v.y <= 1;
      const inside =
        frame !== null && Math.abs(v.x - frame.cx) <= frame.hx && Math.abs(v.y - frame.cy) <= frame.hy;
      if (inside) framed++;
      if (i === 0) {
        r.distance = Math.hypot(w.x - ex, w.y - ey, w.z - ez);
        r.inView = onScreen;
        if (frame) r.offCenter = Math.max(Math.abs(v.x - frame.cx) / frame.hx, Math.abs(v.y - frame.cy) / frame.hy);
        else r.offCenter = 0;
      }
      if (onScreen && !this.blocked(ex, ey, ez, w.x, w.y, w.z)) seen++;
    }
    const n = Math.max(1, pts.length);
    r.visible = seen / n;
    r.inFrame = framed / n;
    return r;
  }

  /** Луч от глаза до точки пересекает рельеф, дерево, камень или стену здания. */
  private blocked(ex: number, ey: number, ez: number, px: number, py: number, pz: number): boolean {
    const dx = px - ex;
    const dy = py - ey;
    const dz = pz - ez;

    for (let i = 1; i < TERRAIN_STEPS; i++) {
      const t = i / TERRAIN_STEPS;
      if (ey + dy * t < heightAt(ex + dx * t, ez + dz * t) + TERRAIN_MARGIN) return true;
    }

    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) return false;

    for (const b of this.blockers) {
      const t = ((b.x - ex) * dx + (b.z - ez) * dz) / len2; // ближайшая к кругу точка отрезка
      if (t <= 0 || t >= 1) continue;
      const cx = ex + dx * t - b.x;
      const cz = ez + dz * t - b.z;
      if (cx * cx + cz * cz >= b.r * b.r) continue;
      if (ey + dy * t < heightAt(b.x, b.z) + b.h) return true;
    }

    for (const w of this.walls) {
      // Отрезок в системе координат стены (так же, как это делает CameraRig), затем пересечение с прямоугольником.
      const ax = ex - w.x;
      const az = ez - w.z;
      const x0 = ax * w.cos - az * w.sin;
      const z0 = ax * w.sin + az * w.cos;
      const sx = dx * w.cos - dz * w.sin;
      const sz = dx * w.sin + dz * w.cos;
      let t0 = 0;
      let t1 = 1;
      let miss = false;
      for (const [o, s, half] of [[x0, sx, w.hw], [z0, sz, w.hd]] as const) {
        if (Math.abs(s) < 1e-9) {
          if (Math.abs(o) > half) miss = true;
        } else {
          const a = (-half - o) / s;
          const b = (half - o) / s;
          t0 = Math.max(t0, Math.min(a, b));
          t1 = Math.min(t1, Math.max(a, b));
        }
      }
      if (!miss && t0 <= t1 && ey + dy * t0 < w.top) return true;
    }
    return false;
  }
}
