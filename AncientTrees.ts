import * as THREE from 'three';
import type { Collider, Forest } from './Forest';
import { heightAt } from './terrain';

/** Круг столкновения древнего дерева; h — высота, до которой он заслоняет существо. */
export interface AncientCollider extends Collider {
  h: number;
}

type P = [number, number, number];
export const BARK = 0x4a3426, BARK_OLD = 0x35271f, LEAF = 0x1f4a38, LEAF_B = 0x2f6343, MOSS = 0x5d8a35, GLOW = 0x55f6ff;
const FOOT = 5.2; // радиус участка, который занимает дерево с корнями
const WORLD_LIMIT = 66;

/** Копит треугольники в одну геометрию с вершинными цветами. */
export class Builder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly c = new THREE.Color();

  private tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: number, shade: number): void {
    this.c.setHex(color).multiplyScalar(shade);
    for (const v of [a, b, c]) {
      this.pos.push(v.x, v.y, v.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }

  /** Сужающийся ствол, ветвь или корень по точкам; ridge — глубина борозд коры. */
  limb(points: P[], r0: number, r1: number, color: number, sides = 7, ridge = 0.16): void {
    const pts = points.map((p) => new THREE.Vector3(...p));
    const rings = pts.map((p, i) => {
      const t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
      const ref = Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const u = ref.cross(t).normalize();
      const v = t.clone().cross(u);
      const r = THREE.MathUtils.lerp(r0, r1, i / (pts.length - 1));
      return Array.from({ length: sides }, (_, j) => {
        const a = (j / sides) * Math.PI * 2;
        const k = r * (1 + (j % 2 ? -ridge : ridge));
        return p.clone().addScaledVector(u, Math.cos(a) * k).addScaledVector(v, Math.sin(a) * k);
      });
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < sides; j++) {
        const n = (j + 1) % sides;
        const shade = j % 2 ? 0.75 : 1.1;
        this.tri(rings[i][j], rings[i][n], rings[i + 1][j], color, shade);
        this.tri(rings[i][n], rings[i + 1][n], rings[i + 1][j], color, shade);
      }
    }
    const end = rings[rings.length - 1];
    for (let j = 0; j < sides; j++) this.tri(pts[pts.length - 1], end[j], end[(j + 1) % sides], color, 1);
  }

  /** Гранёный ком: листва, мох, светящийся нарост. */
  blob([x, y, z]: P, sx: number, sy: number, sz: number, color: number): void {
    const g = new THREE.IcosahedronGeometry(1, 0);
    const a = g.getAttribute('position');
    for (let i = 0; i < a.count; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) =>
        new THREE.Vector3(x + a.getX(i + k) * sx, y + a.getY(i + k) * sy, z + a.getZ(i + k) * sz));
      this.tri(p, q, r, color, 0.82 + ((i / 3) % 5) * 0.09);
    }
    g.dispose();
  }

  /** Добавляет треугольники другого набора со смещением. */
  append(o: Builder, x: number, y: number, z: number): void {
    o.pos.forEach((v, i) => this.pos.push(v + [x, y, z][i % 3]));
    this.col.push(...o.col);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

interface Variant {
  trunk: P[];
  r0: number;
  r1: number;
  /** Ветви: изгиб и конец (начало — на стволе). */
  branches: [P, P, P][];
  crown: number; // размер кома листвы
  roots: number[]; // направления крупных корней, рад
  rootLen: number;
}

const VARIANTS: Variant[] = [
  { // широкая плоская крона
    trunk: [[0, -0.5, 0], [0.1, 2.5, 0], [-0.1, 5.5, 0.1], [0, 7.5, 0]], r0: 1.55, r1: 0.8,
    branches: [
      [[0, 5, 0], [2.6, 6.6, 0.6], [5.2, 7.4, 1]], [[0, 5.5, 0], [-2.4, 7.2, 1.2], [-4.8, 7.8, 2]],
      [[0, 6, 0], [-0.8, 8, -2.4], [-1.4, 8.8, -4.6]], [[0, 7, 0], [0.8, 9, 1], [1.6, 10, 2.4]],
    ],
    crown: 2.5, roots: [0.3, 2.2, 3.9, 5.3], rootLen: 4.2,
  },
  { // искривлённый ствол
    trunk: [[0, -0.5, 0], [0.9, 2, 0], [0.2, 4, 0.7], [-1.4, 5.8, 0.2], [-0.8, 8, -0.6], [0.8, 9.6, 0]],
    r0: 1.4, r1: 0.45,
    branches: [
      [[0.6, 3, 0.3], [3, 4.4, -0.4], [3.6, 6.6, -1]], [[-1.4, 5.8, 0.2], [-3.6, 6.2, 1], [-4.4, 8, 1.4]],
      [[-0.8, 8, -0.6], [-0.6, 9.4, -2.6], [0.6, 11, -3]],
    ],
    crown: 1.6, roots: [1.0, 3.1, 5.0], rootLen: 4,
  },
  { // короткий массивный ствол на огромных корнях
    trunk: [[0, -0.5, 0], [0, 1.8, 0], [0.2, 4, 0], [0, 5.5, 0]], r0: 1.85, r1: 1.1,
    branches: [
      [[0, 4, 0], [2.2, 6.4, -1], [2.6, 9, -1.8]], [[0, 4.5, 0], [-2.4, 6.2, -0.6], [-3.4, 8.4, -0.4]],
      [[0, 5, 0], [0.4, 7.4, 1.8], [-0.2, 9.6, 3]],
    ],
    crown: 1.9, roots: [0, 1.6, 3.2, 4.7], rootLen: 4.8,
  },
];

function buildTree(v: Variant, x: number, z: number, wood: Builder, glow: Builder, out: AncientCollider[]): void {
  const y = heightAt(x, z);
  const ground = (lx: number, lz: number) => heightAt(x + lx, z + lz) - y; // корни и мох лежат по рельефу

  let low = 0;
  for (let j = 0; j < 8; j++) low = Math.min(low, ground(Math.cos(j * 0.785) * v.r0 * 1.2, Math.sin(j * 0.785) * v.r0 * 1.2));
  const trunk = v.trunk.map((p, k): P => (k ? p : [p[0], Math.min(p[1], low - 0.3), p[2]]));
  wood.limb(trunk, v.r0, v.r1, BARK, 13, 0.19);
  out.push({ x, z, r: v.r0 + 0.1, h: v.trunk[v.trunk.length - 1][1] + 0.5 });

  // наплывы коры вдоль ствола
  for (let k = 0; k < 6; k++) {
    const a = k * 1.05 + 0.2;
    wood.limb(trunk.slice(0, 4).map((p, i): P => {
      const r = THREE.MathUtils.lerp(v.r0, v.r1, i / (trunk.length - 1)) * 1.02;
      return [p[0] + Math.cos(a + i * 0.25) * r, p[1], p[2] + Math.sin(a + i * 0.25) * r];
    }), 0.2, 0.05, k % 2 ? BARK_OLD : BARK, 4, 0);
  }

  v.branches.forEach((b) => {
    const [, mid, tip] = b;
    wood.limb(b, v.r1 * 0.75, 0.14, BARK_OLD, 6);
    wood.blob(tip, v.crown, v.crown * 0.6, v.crown, LEAF);
    for (const side of [-1, 1]) {
      const end: P = [tip[0] - side * tip[2] * 0.3, tip[1] - 0.3 + side * 0.4, tip[2] + side * tip[0] * 0.3];
      wood.limb([mid, end], v.r1 * 0.25, 0.05, BARK_OLD, 4, 0);
      wood.blob(end, v.crown * 0.6, v.crown * 0.4, v.crown * 0.6, side < 0 ? LEAF_B : LEAF);
    }
    wood.blob([mid[0] * 0.8, tip[1] + 0.5, mid[2] * 0.8], v.crown * 0.75, v.crown * 0.55, v.crown * 0.75, LEAF_B);
    // свисающая светящаяся нить с «плодом»
    const len = 1.2 + Math.abs(tip[0]) * 0.2;
    glow.limb([mid, [mid[0], mid[1] - len, mid[2]]], 0.025, 0.02, GLOW, 3, 0);
    glow.blob([mid[0], mid[1] - len, mid[2]], 0.14, 0.24, 0.14, GLOW);
  });
  const top = v.trunk[v.trunk.length - 1];
  wood.blob([top[0], top[1] + 0.8, top[2]], v.crown, v.crown * 0.7, v.crown, LEAF_B);

  v.roots.forEach((a, i) => {
    const c = Math.cos(a), s = Math.sin(a);
    const at = (d: number, h: number, bend = 0): P => {
      const lx = c * d - s * bend, lz = s * d + c * bend;
      return [lx, ground(lx, lz) + h, lz];
    };
    const L = v.rootLen;
    wood.limb([[c * 0.5, 2.3, s * 0.5], at(v.r0 + 0.3, 1), at((v.r0 + 0.3 + L * 0.72) / 2, 0.65, 0.2), at(L * 0.72, 0.45, 0.3), at(L, -0.3, -0.2)],
      v.r0 * 0.42, 0.14, BARK_OLD, 7);
    for (const [d, bend, r] of [[v.r0 + 0.7, 0.1, 0.55], [L * 0.72, 0.3, 0.38]]) {
      out.push({ x: x + c * d - s * bend, z: z + s * d + c * bend, r, h: 0.9 });
    }
    for (const off of [-0.4, 0.4]) { // контрфорсы между стволом и корнем
      const bx = Math.cos(a + off), bz = Math.sin(a + off), d = v.r0 + 0.45;
      wood.limb([[bx * v.r0 * 0.7, 1.7, bz * v.r0 * 0.7], [bx * d, ground(bx * d, bz * d) - 0.15, bz * d]], v.r0 * 0.24, 0.08, BARK, 5, 0.1);
    }
    wood.blob(at(v.r0 + 0.8, 0.95), 0.55, 0.14, 0.45, MOSS);
    // мох и пучки папоротника между корнями
    const mx = Math.cos(a + 0.6) * (v.r0 + 0.35), mz = Math.sin(a + 0.6) * (v.r0 + 0.35);
    const my = ground(mx, mz);
    wood.blob([mx, my + 0.1, mz], 0.8, 0.22, 0.8, MOSS);
    for (let k = -1; k <= 1; k++) {
      wood.limb([[mx, my, mz], [mx + k * 0.3, my + 0.55, mz + (i % 2 ? k : -k) * 0.2]], 0.09, 0.01, LEAF_B, 3, 0);
    }
    glow.blob([mx * 1.12, my + 0.35, mz * 1.12], 0.09, 0.14, 0.09, GLOW);
  });

  // светящиеся прожилки в коре
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.5;
    const line = v.trunk.slice(1, 4).map((p, k): P => {
      const r = THREE.MathUtils.lerp(v.r0, v.r1, (k + 1) / (v.trunk.length - 1)) * 1.14;
      return [p[0] + Math.cos(a + k * 0.35) * r, p[1] - 0.6, p[2] + Math.sin(a + k * 0.35) * r];
    });
    glow.limb(line, 0.06, 0.015, GLOW, 3, 0);
  }
}

function segmentDistance(px: number, pz: number, bx: number, bz: number): number {
  const t = THREE.MathUtils.clamp((px * bx + pz * bz) / (bx * bx + bz * bz || 1), 0, 1);
  return Math.hypot(px - bx * t, pz - bz * t);
}

export interface AncientSite {
  keepOut: Collider[];
  /** Дверь лаборатории: дорожка к ней от старта остаётся свободной. */
  door: { x: number; z: number };
  spots: readonly { x: number; z: number }[];
}

/**
 * Сажает три древних дерева в разных частях леса. Вызывается после раскладки ресурсов и лаборатории,
 * поэтому их места не меняются. Обычные деревья под древними убираются.
 */
export function plantAncientTrees(forest: Forest, site: AncientSite): AncientCollider[] {
  const picked: { x: number; z: number }[] = [];
  const free = (x: number, z: number): boolean =>
    Math.hypot(x, z) + FOOT < WORLD_LIMIT &&
    site.keepOut.every((c) => Math.hypot(c.x - x, c.z - z) > c.r + FOOT) &&
    forest.rocks.every((c) => Math.hypot(c.x - x, c.z - z) > c.r + FOOT) &&
    site.spots.every((p) => Math.hypot(p.x - x, p.z - z) > FOOT + 0.8) &&
    segmentDistance(x, z, site.door.x, site.door.z) > FOOT + 2 &&
    picked.every((p) => Math.hypot(p.x - x, p.z - z) > 30);

  for (let i = 0; i < VARIANTS.length; i++) {
    const base = 0.9 + (i * Math.PI * 2) / VARIANTS.length;
    search: for (let turn = 0; turn < 64; turn++) {
      const a = base + (turn % 2 ? 1 : -1) * Math.ceil(turn / 2) * 0.1;
      for (let d = 26; d <= 58; d += 2) {
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!free(x, z)) continue;
        picked.push({ x, z });
        break search;
      }
    }
  }

  forest.clearTrees(picked.map((p) => ({ x: p.x, z: p.z, r: FOOT + 0.6 })));

  const colliders: AncientCollider[] = [];
  const woodMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const glow = new Builder();
  picked.forEach((p, i) => {
    const wood = new Builder();
    const light = new Builder();
    buildTree(VARIANTS[i], p.x, p.z, wood, light, colliders);
    const y = heightAt(p.x, p.z);
    const mesh = new THREE.Mesh(wood.geometry(), woodMat); // отдельный меш на дерево: невидимые отсекаются
    mesh.position.set(p.x, y, p.z);
    glow.append(light, p.x, y, p.z);
    forest.group.add(mesh);
  });
  if (picked.length) {
    forest.group.add(new THREE.Mesh(glow.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true })));
  }
  forest.colliders.push(...colliders);
  return colliders;
}
