import * as THREE from 'three';
import { createTerrain, heightAt } from './terrain';
import { Builder, BARK, BARK_OLD, LEAF, LEAF_B, MOSS } from './AncientTrees';

export interface Collider {
  x: number;
  z: number;
  r: number;
  /** Овал для вытянутых камней: полуоси и поворот. r остаётся описанным кругом. */
  /** Высота верха: выше неё можно пройти, на неё можно встать. */
  top?: number;
  oval?: { a: number; b: number; rot: number };
}

export interface TreeSpot extends Collider {
  /** Крупное дерево (рядом растут светогрибы). */
  big: boolean;
}

export const GRASS_MAX = 1600;

function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Делает геометрию граненой (плоские нормали). */
function faceted(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.toNonIndexed();
  g.dispose();
  n.computeVertexNormals();
  return n;
}

function finish(mesh: THREE.InstancedMesh): void {
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
}

/** Лесная локация: рельеф, деревья, камни, трава. Всё повторяющееся — через InstancedMesh. */
export class Forest {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];
  /** Деревья и камни отдельно (для раскладки ресурсов); те же круги лежат и в colliders. */
  readonly trees: TreeSpot[] = [];
  readonly rocks: Collider[] = [];
  private readonly grass: THREE.InstancedMesh;
  private readonly treeMeshes: THREE.InstancedMesh[] = [];

  constructor() {
    const rand = rng(1337);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const euler = new THREE.Euler();
    const col = new THREE.Color();

    this.group.add(createTerrain());

    // --- Деревья: ствол + две кроны, 3 draw call на все деревья ---
    const TREES = 70;
    // Обычные деревья — уменьшенные родичи древних: борозды коры, корни, ветви, комья листвы
    const wood = new Builder();
    wood.limb([[0, -0.3, 0], [0.18, 1.3, 0], [-0.08, 2.6, 0.08], [0, 3.8, 0]], 0.42, 0.18, BARK, 9);
    for (const a of [0.3, 2.4, 4.5]) {
      const c = Math.cos(a), s = Math.sin(a);
      wood.limb([[c * 0.15, 0.8, s * 0.15], [c * 0.55, 0.22, s * 0.55], [c * 1.1, -0.15, s * 1.1]], 0.18, 0.04, BARK_OLD, 5);
    }
    wood.limb([[0, 2.2, 0], [0.8, 3, 0.2], [1.3, 3.5, 0.3]], 0.16, 0.05, BARK_OLD, 5);
    wood.limb([[0, 2.6, 0], [-0.8, 3.3, -0.3], [-1.3, 3.9, -0.5]], 0.14, 0.05, BARK_OLD, 5);
    wood.blob([0.25, 0.45, 0.2], 0.3, 0.16, 0.3, MOSS);
    const low = new Builder();
    low.blob([1.3, 3.6, 0.3], 1.3, 0.8, 1.3, LEAF);
    low.blob([-1.3, 4, -0.5], 1.4, 0.85, 1.4, LEAF_B);
    low.blob([0.1, 3.5, -0.9], 1.1, 0.7, 1.1, LEAF);
    const high = new Builder();
    high.blob([0, 4.8, 0], 1.7, 1.1, 1.7, LEAF);
    high.blob([0.5, 5.7, 0.4], 1.1, 0.8, 1.1, LEAF_B);
    const leafMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const trunks = new THREE.InstancedMesh(wood.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), TREES);
    const crownA = new THREE.InstancedMesh(low.geometry(), leafMat, TREES);
    const crownB = new THREE.InstancedMesh(high.geometry(), leafMat, TREES);

    let n = 0;
    for (let tries = 0; n < TREES && tries < 2000; tries++) {
      const a = rand() * Math.PI * 2;
      const d = 8 + Math.sqrt(rand()) * 80; // у точки старта — поляна
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (this.colliders.some((c) => Math.hypot(c.x - x, c.z - z) < 3.5)) continue;

      const big = rand() < 0.15;
      const sc = big ? 1.7 + rand() * 0.5 : 0.8 + rand() * 0.7;
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      p.set(x, heightAt(x, z) - 0.15, z);
      s.set(sc, sc * (0.9 + rand() * 0.3), sc);
      m.compose(p, q, s);
      trunks.setMatrixAt(n, m);
      crownA.setMatrixAt(n, m);
      crownB.setMatrixAt(n, m);
      col.setHSL(0.3 + rand() * 0.08, 0.3, 0.75 + rand() * 0.2); // лёгкий оттенок поверх цветов вершин
      crownA.setColorAt(n, col);
      crownB.setColorAt(n, col);
      this.colliders.push({ x, z, r: 0.45 * sc });
      this.trees.push({ x, z, r: 0.45 * sc, big });
      n++;
    }
    trunks.count = n;
    crownA.count = n;
    crownB.count = n;
    [trunks, crownA, crownB].forEach(finish);
    this.treeMeshes.push(trunks, crownA, crownB);

    // --- Камни ---
    const ROCKS = 36;
    const rocks = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      ROCKS,
    );
    let rn = 0;
    for (let tries = 0; rn < ROCKS && tries < 1000; tries++) {
      const a = rand() * Math.PI * 2;
      const d = 4 + Math.sqrt(rand()) * 85;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const sx = 0.6 + rand() * 1.4;
      const sy = 0.4 + rand() * 0.8;
      const sz = 0.6 + rand() * 1.4;
      const r = 0.8 * Math.max(sx, sz);
      if (this.colliders.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + r + 0.5)) continue;

      const rot = rand() * Math.PI * 2;
      q.setFromAxisAngle(up, rot);
      p.set(x, heightAt(x, z) + sy * 0.25, z);
      s.set(sx, sy, sz);
      m.compose(p, q, s);
      rocks.setMatrixAt(rn, m);
      col.setHSL(0.1, 0.05, 0.35 + rand() * 0.2);
      rocks.setColorAt(rn, col);
      this.colliders.push({ x, z, r, oval: { a: 0.85 * sx, b: 0.85 * sz, rot }, top: heightAt(x, z) + sy });
      this.rocks.push({ x, z, r });
      rn++;
    }
    rocks.count = rn;
    finish(rocks);

    // --- Трава: пучки по 8 травинок, количество зависит от качества ---
    this.grass = new THREE.InstancedMesh(
      faceted(new THREE.ConeGeometry(0.07, 0.8, 3).translate(0, 0.4, 0)),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      GRASS_MAX,
    );
    let g = 0;
    while (g < GRASS_MAX) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * 78;
      const cx = Math.cos(a) * d;
      const cz = Math.sin(a) * d;
      for (let k = 0; k < 8 && g < GRASS_MAX; k++) {
        const x = cx + (rand() - 0.5) * 1.4;
        const z = cz + (rand() - 0.5) * 1.4;
        q.setFromEuler(euler.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4));
        p.set(x, heightAt(x, z), z);
        s.set(1, 0.7 + rand() * 1.1, 1);
        m.compose(p, q, s);
        this.grass.setMatrixAt(g, m);
        col.setHSL(0.25 + rand() * 0.1, 0.5, 0.28 + rand() * 0.15);
        this.grass.setColorAt(g, col);
        g++;
      }
    }
    finish(this.grass);

    this.group.add(trunks, crownA, crownB, rocks, this.grass);
  }

  /** Убирает обычные деревья внутри кругов (вызывать один раз): остальной лес не сдвигается. */
  clearTrees(areas: Collider[]): void {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = this.trees.length - 1; i >= 0; i--) {
      const t = this.trees[i];
      if (!areas.some((a) => Math.hypot(a.x - t.x, a.z - t.z) < a.r + t.r)) continue;
      this.treeMeshes.forEach((mesh) => {
        mesh.setMatrixAt(i, zero);
        mesh.instanceMatrix.needsUpdate = true;
      });
      this.trees.splice(i, 1);
      const c = this.colliders.findIndex((o) => o.x === t.x && o.z === t.z);
      if (c >= 0) this.colliders.splice(c, 1);
    }
  }

  /** Сколько травинок рисовать (переключатель качества). */
  setGrassCount(count: number): void {
    this.grass.count = Math.min(count, GRASS_MAX);
  }
}
