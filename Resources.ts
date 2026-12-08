import * as THREE from 'three';
import { heightAt } from './terrain';
import { OTHER_LAYER, type PerceptionMode } from './Perception';
import type { Forest } from './Forest';
import { generateSpots, type Obstacle, type ResourceSpot } from './ResourceSpawn';
import { RESOURCE_DEFS, resourceDef, type ResourceType } from './ResourceTypes';

/** С какого расстояния ресурс можно подобрать, м. */
export const PICKUP_RANGE = 2.2;

/**
 * Ресурсы в лесу. Каждый вид — один InstancedMesh (гриб — два), всего 4 draw call на всё.
 * Объекты создаются один раз; сбор прячет экземпляр нулевым масштабом, ничего не пересоздаётся.
 * Ветви видны только в Обычном восприятии, кристаллы и грибы — только в Ином.
 */
export class Resources {
  readonly group = new THREE.Group();
  readonly spots: ResourceSpot[];

  private readonly taken: boolean[];
  private readonly slotOf: number[] = [];
  private readonly indexOf = new Map<string, number>();
  private readonly meshes = new Map<ResourceType, THREE.InstancedMesh[]>();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(forest: Forest, avoid: Obstacle[]) {
    this.spots = generateSpots({
      trees: forest.trees, rocks: forest.rocks, obstacles: forest.colliders, avoid,
    });
    this.taken = this.spots.map(() => false);

    const byType = new Map<ResourceType, ResourceSpot[]>();
    this.spots.forEach((s, i) => {
      const list = byType.get(s.type) ?? [];
      this.slotOf[i] = list.length;
      list.push(s);
      byType.set(s.type, list);
      this.indexOf.set(s.id, i);
    });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    const e = new THREE.Euler();
    const col = new THREE.Color();
    const put = (mesh: THREE.InstancedMesh, slot: number, x: number, y: number, z: number, yaw: number, tilt: number, k = 1): void => {
      q.setFromEuler(e.set(tilt, yaw, 0, 'YXZ'));
      p.set(x, y, z);
      s.setScalar(k);
      mesh.setMatrixAt(slot, m.compose(p, q, s));
    };
    const finish = (mesh: THREE.InstancedMesh, other: boolean): void => {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false; // ограничивающая сфера экземпляров не пересчитывается
      if (other) mesh.layers.set(OTHER_LAYER);
      this.group.add(mesh);
    };

    // --- Ветви: связка из двух палок ---
    const branches = byType.get('branch') ?? [];
    if (branches.length > 0) {
      const mesh = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.04, 0.055, 1.2, 5).rotateZ(Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: 0xffffff }),
        branches.length * 2,
      );
      branches.forEach((b, k) => {
        const y = heightAt(b.x, b.z) + 0.07;
        for (let j = 0; j < 2; j++) {
          put(mesh, k * 2 + j, b.x, y + j * 0.05, b.z, b.yaw + j * 0.7, b.tilt, j ? 0.8 : 1);
          mesh.setColorAt(k * 2 + j, col.setHSL(0.07, 0.4, 0.24 + j * 0.06));
        }
      });
      finish(mesh, false);
      this.meshes.set('branch', [mesh]);
    }

    // --- Эхо-кристаллы: вытянутый октаэдр, светится сам по себе ---
    const crystals = byType.get('echo_crystal') ?? [];
    if (crystals.length > 0) {
      const mesh = new THREE.InstancedMesh(
        new THREE.OctahedronGeometry(0.3, 0).scale(1, 1.9, 1),
        new THREE.MeshBasicMaterial({ color: 0x8ffcff }),
        crystals.length,
      );
      crystals.forEach((c, k) => put(mesh, k, c.x, heightAt(c.x, c.z) + 0.5, c.z, c.yaw, c.tilt));
      finish(mesh, true);
      this.meshes.set('echo_crystal', [mesh]);
    }

    // --- Светогрибы: ножка и светящаяся шляпка ---
    const shrooms = byType.get('glowshroom') ?? [];
    if (shrooms.length > 0) {
      const stems = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.06, 0.08, 0.4, 6).translate(0, 0.2, 0),
        new THREE.MeshBasicMaterial({ color: 0xb8f5e0 }),
        shrooms.length,
      );
      const caps = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.26, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.38, 0),
        new THREE.MeshBasicMaterial({ color: 0x66ffcc }),
        shrooms.length,
      );
      shrooms.forEach((g, k) => {
        const y = heightAt(g.x, g.z);
        put(stems, k, g.x, y, g.z, g.yaw, 0);
        put(caps, k, g.x, y, g.z, g.yaw, 0);
      });
      finish(stems, true);
      finish(caps, true);
      this.meshes.set('glowshroom', [stems, caps]);
    }

    this.setMode('normal');
  }

  /** Показывает ресурсы, подходящие текущему восприятию. Вызывать только при смене режима. */
  setMode(mode: PerceptionMode): void {
    for (const def of RESOURCE_DEFS) {
      const visible = def.perception === mode;
      this.meshes.get(def.type)?.forEach((mesh) => {
        mesh.visible = visible;
      });
    }
  }

  /** Ближайший несобранный ресурс в радиусе подбора, подходящий восприятию. Без выделения памяти. */
  nearest(x: number, z: number, mode: PerceptionMode): ResourceSpot | null {
    let best: ResourceSpot | null = null;
    let bestD = PICKUP_RANGE * PICKUP_RANGE;
    for (let i = 0; i < this.spots.length; i++) {
      if (this.taken[i]) continue;
      const spot = this.spots[i];
      if (resourceDef(spot.type).perception !== mode) continue;
      const dx = spot.x - x;
      const dz = spot.z - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = spot;
      }
    }
    return best;
  }

  /** Вызывает fn для каждого несобранного ресурса в радиусе (любое восприятие). Без выделения памяти. */
  forEachAvailable(x: number, z: number, radius: number, fn: (spot: ResourceSpot) => void): void {
    const r2 = radius * radius;
    for (let i = 0; i < this.spots.length; i++) {
      if (this.taken[i]) continue;
      const spot = this.spots[i];
      const dx = spot.x - x;
      const dz = spot.z - z;
      if (dx * dx + dz * dz <= r2) fn(spot);
    }
  }

  /** Забирает ресурс из мира. false — он уже собран (двойной сбор невозможен). */
  collect(spot: ResourceSpot): boolean {
    const i = this.indexOf.get(spot.id);
    if (i === undefined || this.taken[i]) return false;
    this.take(i);
    return true;
  }

  collectedIds(): string[] {
    const ids: string[] = [];
    this.spots.forEach((s, i) => {
      if (this.taken[i]) ids.push(s.id);
    });
    return ids;
  }

  /** Загрузка из сохранения: неизвестные id (раскладка изменилась) пропускаются. */
  restore(ids: readonly string[]): void {
    for (const id of ids) {
      const i = this.indexOf.get(id);
      if (i !== undefined && !this.taken[i]) this.take(i);
    }
  }

  private take(i: number): void {
    this.taken[i] = true;
    const spot = this.spots[i];
    const slot = this.slotOf[i];
    const list = this.meshes.get(spot.type) ?? [];
    for (const mesh of list) {
      if (spot.type === 'branch') {
        mesh.setMatrixAt(slot * 2, this.zero);
        mesh.setMatrixAt(slot * 2 + 1, this.zero);
      } else {
        mesh.setMatrixAt(slot, this.zero);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
