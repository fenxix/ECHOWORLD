import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt } from './terrain';
import type { Collider } from './Forest';
import { SlidingDoor } from './SlidingDoor';

// ============================================================================================
// Размеры. Интерьер (LabInterior.ts) не трогаем: экстерьер строится вокруг его внутреннего объёма.
// Общая система координат: центр комнаты — (0, 0), пол — y = 0, дверь на стороне +Z.
// Если меняете размеры комнаты в LabInterior.ts, поменяйте и этот блок.
// ============================================================================================
const HX = 9.8; // половина внутренней ширины (по внутренним граням стен)
const HZ = 6.8; // половина внутренней глубины
const DOOR_W = 2.0;
const DOOR_H = 2.6;
const WIN_W = 2.8;
const WIN_H = 1.8;
const WIN_CY = 2.35; // центр окон по высоте
const WIN_BACK_X = [-6.6, 6.6]; // окна задней (северной) стены — по оси X
const WIN_SIDE_Z = [-4.0, -0.5, 5.2]; // окна боковых стен — по оси Z

// Внешняя оболочка.
const WT = 1.0; // толщина каменных стен
const OX = HX + WT; // внешние грани стен
const OZ = HZ + WT;
const WALL_H = 4.7; // стены: от пола до карниза (интерьер: потолок 4,2 + перекрытие 0,2)
const BASE = -0.02; // низ стен: на верхнем срезе фундамента
const PX = OX + 0.95; // фундамент-подиум
const PZ = OZ + 0.95;
const SX = OX + 0.6; // цоколь поверх подиума
const SZ = OZ + 0.6;
const SKIRT_H = 0.8;
const CX = OX + 0.35; // карниз
const CZ = OZ + 0.35;
const EAVE = 1.0; // вынос крыши от внешней грани стен
const ROOF_Y0 = 5.0;
const ROOF_Y1 = 7.4;
const ROOF_TX = 6.2; // верх крыши — прямоугольник 12,4 × 5,2
const ROOF_TZ = 2.6;

// Вход: площадка и лестница.
const LAND_HW = 3.4;
const LAND_D = 1.9;
const LAND_END = OZ + LAND_D;
const TREAD = 0.42;
const ST_HW = 2.1;
const CHEEK = 0.5;
const PLAZA_D = 4.0;
const MAX_STEPS = 8;

/** С какого расстояния от точки входа можно войти, м. */
export const LAB_RANGE = 2.6;

/** Пятно леса, которое здание занимает целиком: подиум + пристройки сзади и по бокам. */
const CLAIM = { x0: -13.6, x1: 13.6, z0: -10.4, z1: PZ };

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Расстояние от точки до прямоугольника; внутри — 0. */
const rectDist = (px: number, pz: number, x0: number, x1: number, z0: number, z1: number): number =>
  Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(z0 - pz, 0, pz - z1));

/**
 * Прямоугольная преграда (стена здания) в мире: центр, половины сторон и поворот.
 * Игрок и камера работают с ней в локальных осях здания. top — высота (мир), выше которой камере можно.
 */
export interface WallBox {
  x: number;
  z: number;
  hw: number;
  hd: number;
  cos: number;
  sin: number;
  top: number;
}

/** Что ещё есть в лесу: деревья (у них есть крона), камни и места ресурсов — здание их не трогает. */
export interface LabContext {
  trees: readonly Collider[];
  rocks: readonly Collider[];
  spots: readonly { x: number; z: number }[];
}

interface Site {
  x: number;
  z: number;
  yaw: number;
  floorY: number;
  steps: number;
  rise: number;
  lowY: number;
}

// ---------------------------------------------------------------------------------------------
// Текстуры: всё рисуется один раз при создании, без файлов и внешних шрифтов.
// ---------------------------------------------------------------------------------------------
function canvasTex(
  w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  return t;
}

/** Кладка из крупных блоков. Блоки в ряду сходятся ровно на ширину текстуры, поэтому швов при повторе нет. */
function stoneTex(base: [number, number, number], mortar: string, seed: number): THREE.CanvasTexture {
  return canvasTex(128, 128, (g) => {
    let s = seed;
    const rnd = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    g.fillStyle = mortar;
    g.fillRect(0, 0, 128, 128);
    const rows = 3;
    const rh = 128 / rows;
    for (let r = 0; r < rows; r++) {
      const widths: number[] = [];
      let left = 128;
      while (left > 72) {
        const w = 38 + rnd() * 30;
        widths.push(w);
        left -= w;
      }
      widths.push(left);
      let x = rnd() * 128;
      for (const w of widths) {
        const k = 0.86 + rnd() * 0.26;
        g.fillStyle = `rgb(${Math.round(base[0] * k)},${Math.round(base[1] * k)},${Math.round(base[2] * k)})`;
        const xs = x % 128;
        g.fillRect(xs + 1.5, r * rh + 1.5, w - 3, rh - 3);
        if (xs + w > 128) g.fillRect(xs - 128 + 1.5, r * rh + 1.5, w - 3, rh - 3); // продолжение через край
        g.fillStyle = 'rgba(255,255,255,0.07)'; // светлая кромка сверху — рельеф блока
        g.fillRect(xs + 1.5, r * rh + 1.5, w - 3, 2);
        x += w;
      }
    }
    for (let i = 0; i < 90; i++) { // крапинки
      g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.05)';
      g.fillRect(rnd() * 128, rnd() * 128, 2, 2);
    }
  }, true);
}

function roofTex(): THREE.CanvasTexture {
  return canvasTex(64, 64, (g) => {
    g.fillStyle = '#20282f';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#313d47'; // фальцы металлической кровли
    for (let x = 0; x < 64; x += 16) g.fillRect(x, 0, 3, 64);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 30, 64, 2);
  }, true);
}

function haloTex(): THREE.CanvasTexture {
  return canvasTex(64, 64, (g) => {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.32)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  });
}

function glassTex(): THREE.CanvasTexture {
  return canvasTex(16, 64, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, '#d9fbff');
    grad.addColorStop(1, '#58bfd8');
    g.fillStyle = grad;
    g.fillRect(0, 0, 16, 64);
  });
}

function signTexture(): THREE.CanvasTexture {
  return canvasTex(512, 128, (g) => {
    g.fillStyle = '#10181d';
    g.fillRect(0, 0, 512, 128);
    g.strokeStyle = '#3fe8cc';
    g.lineWidth = 6;
    g.strokeRect(5, 5, 502, 118);
    g.strokeStyle = '#8f6bff';
    g.lineWidth = 2;
    g.strokeRect(14, 14, 484, 100);
    g.fillStyle = '#c9fff4';
    g.font = '700 56px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('ЛАБОРАТОРИЯ', 256, 68);
  });
}

// ---------------------------------------------------------------------------------------------
// Склейка статики: все формы копятся и в конце склеиваются в один меш на каждый материал.
// ---------------------------------------------------------------------------------------------
const STONE_TILE = 1.8; // сколько метров занимает одна текстура кладки

class Batch {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);

  add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.applyMatrix4(this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ')), this.s));
    g.computeVertexNormals();
    const list = this.parts.get(mat);
    if (list) list.push(g);
    else this.parts.set(mat, [g]);
  }

  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): void {
    this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, ry);
  }

  /** Каменный блок: текстура кладки считается в метрах, поэтому большие стены не растягивают рисунок. */
  stone(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): void {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const hash = Math.abs(Math.sin(x * 12.9898 + y * 37.719 + z * 78.233) * 43758.5453) % 1;
    const ox = hash;
    const oy = (hash * 7.31) % 1;
    for (let f = 0; f < 6; f++) { // грани BoxGeometry: +x, −x, +y, −y, +z, −z (по 6 вершин)
      const su = (f < 2 ? d : w) / STONE_TILE;
      const sv = (f < 2 ? h : f < 4 ? d : h) / STONE_TILE;
      for (let k = 0; k < 6; k++) {
        const i = f * 6 + k;
        uv.setXY(i, uv.getX(i) * su + ox, uv.getY(i) * sv + oy);
      }
    }
    this.add(g, mat, x, y, z, ry);
  }

  cyl(mat: THREE.Material, rTop: number, rBottom: number, h: number, x: number, y: number, z: number, seg = 8): void {
    this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat, x, y, z);
  }

  sphere(mat: THREE.Material, r: number, x: number, y: number, z: number): void {
    this.add(new THREE.SphereGeometry(r, 8, 6), mat, x, y, z);
  }

  crystal(mat: THREE.Material, r: number, stretch: number, x: number, y: number, z: number, tilt = 0): void {
    this.add(new THREE.OctahedronGeometry(r, 0).scale(1, stretch, 1), mat, x, y, z, 0, 0, tilt);
  }

  /** Кабель или труба по точкам. */
  tube(mat: THREE.Material, pts: [number, number, number][], r: number, seg = 10): void {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    this.add(new THREE.TubeGeometry(curve, seg, r, 5, false), mat, 0, 0, 0);
  }

  build(parent: THREE.Group): void {
    for (const [mat, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) {
        console.warn('Lab: не удалось склеить геометрию материала');
        continue;
      }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false; // статика
      mesh.renderOrder = mat.transparent ? 2 : 0;
      parent.add(mesh);
    }
    this.parts.clear();
  }
}

/** Усечённая пирамида (вальмовая крыша): основание (bx, bz) на y0, верх (tx, tz) на y1. UV — в метрах. */
function hipRoof(bx: number, bz: number, y0: number, tx: number, tz: number, y1: number, tile: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const quad = (
    a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number],
    ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number],
  ): void => {
    for (const [p, u] of [[a, ua], [b, ub], [c, uc], [a, ua], [c, uc], [d, ud]] as const) {
      pos.push(p[0], p[1], p[2]);
      uv.push(u[0] / tile, u[1] / tile);
    }
  };
  const slantX = Math.hypot(bx - tx, y1 - y0); // длина ската по склону
  const slantZ = Math.hypot(bz - tz, y1 - y0);
  // перёд (+z), зад (−z), правая (+x), левая (−x): обход против часовой, если смотреть снаружи
  quad([-bx, y0, bz], [bx, y0, bz], [tx, y1, tz], [-tx, y1, tz], [-bx, 0], [bx, 0], [tx, slantZ], [-tx, slantZ]);
  quad([bx, y0, -bz], [-bx, y0, -bz], [-tx, y1, -tz], [tx, y1, -tz], [bx, 0], [-bx, 0], [-tx, slantZ], [tx, slantZ]);
  quad([bx, y0, bz], [bx, y0, -bz], [tx, y1, -tz], [tx, y1, tz], [bz, 0], [-bz, 0], [-tz, slantX], [tz, slantX]);
  quad([-bx, y0, -bz], [-bx, y0, bz], [-tx, y1, tz], [-tx, y1, -tz], [-bz, 0], [bz, 0], [tz, slantX], [-tz, slantX]);
  // верх и низ (подбрюшье свеса видно снизу)
  quad([-tx, y1, -tz], [-tx, y1, tz], [tx, y1, tz], [tx, y1, -tz], [-tx, -tz], [-tx, tz], [tx, tz], [tx, -tz]);
  quad([-bx, y0, -bz], [bx, y0, -bz], [bx, y0, bz], [-bx, y0, bz], [-bx, -bz], [bx, -bz], [bx, bz], [-bx, bz]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

interface Opening {
  c: number;
  w: number;
  y0: number;
  y1: number;
}

interface Halo {
  x: number;
  y: number;
  z: number;
  c: [number, number, number];
}

const HALO_TEAL: [number, number, number] = [0.25, 0.91, 0.8];
const HALO_CYAN: [number, number, number] = [0.53, 0.93, 1];
const HALO_PURPLE: [number, number, number] = [0.6, 0.42, 1];

/**
 * Внешнее здание лаборатории: исследовательский комплекс из тёмного камня с бирюзовой подсветкой.
 * Размеры и положение двери/окон повторяют интерьер (см. LabInterior.ts), поэтому «снаружи» и «внутри» совпадают.
 * Вход — на стороне локальной +Z. Здание твёрдое: к нему подходят снаружи, а «вход» — точка перед лестницей
 * (nearDoor), где игрок нажимает «Действие»: створка отъезжает, и игрок попадает в интерьер.
 *
 * Лёгкость: вся статика склеена в один меш на материал, повторяющиеся мелочи (плиты, камни, кусты) — InstancedMesh,
 * новых источников света нет (свечение — материалы без освещения и мягкие ореолы-точки), теней нет.
 * В кадре двигается только створка двери, и только пока она едет.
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
  /** Стены, подиум, площадка и лестница для столкновений игрока и камеры. */
  readonly walls: WallBox[] = [];
  private door!: SlidingDoor;
  private readonly floorY: number;
  private readonly cos: number;
  private readonly sin: number;
  private readonly colliders: Collider[];
  private readonly ctx: LabContext;

  /**
   * colliders — общий список кругов леса (сюда добавляются небольшие предметы у здания).
   * avoid — зоны, куда здание ставить нельзя (большой эхо-кристалл, дом существа).
   * ctx — деревья, камни и ресурсы: здание ставится так, чтобы их не задеть.
   */
  constructor(colliders: Collider[], avoid: Collider[], ctx?: LabContext) {
    this.colliders = colliders;
    this.ctx = ctx ?? { trees: colliders, rocks: [], spots: [] };
    const site = this.findSite(avoid);
    this.x = site.x;
    this.z = site.z;
    this.yaw = site.yaw;
    this.floorY = site.floorY;
    this.cos = Math.cos(site.yaw);
    this.sin = Math.sin(site.yaw);

    const footZ = LAND_END + (site.steps - 1) * TREAD;
    const doorLz = footZ + 1.2; // точка входа — на площадке перед лестницей
    this.doorX = this.x + this.sin * doorLz;
    this.doorZ = this.z + this.cos * doorLz;
    this.exitX = this.x + this.sin * (doorLz + 0.5);
    this.exitZ = this.z + this.cos * (doorLz + 0.5);

    this.group.position.set(this.x, this.floorY, this.z);
    this.group.rotation.y = this.yaw;
    this.build(site, footZ);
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

  // -------------------------------------------------------------------------------------------
  // Выбор места
  // -------------------------------------------------------------------------------------------

  /**
   * Ищет место для здания (~24 × 19 м с площадкой): без деревьев, камней и ресурсов, подальше от кристалла
   * и дома существа, с относительно ровной землёй и дорогой к старту. Дверь смотрит на точку старта (0, 0).
   * Результат всегда один и тот же. Если лес изменили и места нет — по очереди ослабляем требования.
   */
  private findSite(avoid: Collider[]): Site {
    const tiers = [
      { crown: 0.7, treeM: 0.5, rockM: 0.8, spotM: 1.3, avoidM: 1.5, startM: 6 },
      { crown: 0.0, treeM: 1.0, rockM: 0.4, spotM: 0.6, avoidM: 0.5, startM: 3 },
      { crown: 0.0, treeM: 0.3, rockM: 0.0, spotM: 0.0, avoidM: 0.0, startM: 1 },
    ];
    const { trees, rocks, spots } = this.ctx;
    for (const t of tiers) {
      let best: Site | null = null;
      let bestScore = Infinity;
      for (let r = 21; r <= 48; r += 1.5) {
        for (let k = 0; k < 72; k++) {
          const a = (k / 72) * Math.PI * 2;
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r;
          const yaw = Math.atan2(-x, -z);
          const c = Math.cos(yaw);
          const s = Math.sin(yaw);
          const site = this.planSite(x, z, yaw, c, s);
          if (!site) continue;
          const frontEnd = LAND_END + (site.steps - 1) * TREAD + PLAZA_D + 0.5;
          // точка мира → локальные оси здания
          const toLocal = (wx: number, wz: number): [number, number] => {
            const dx = wx - x;
            const dz = wz - z;
            return [dx * c - dz * s, dx * s + dz * c];
          };
          // d — расстояние от точки до ближайшей из двух зон: здание и подход к двери
          const dist = (wx: number, wz: number): [number, number] => {
            const [lx, lz] = toLocal(wx, wz);
            return [
              rectDist(lx, lz, CLAIM.x0, CLAIM.x1, CLAIM.z0, CLAIM.z1),
              rectDist(lx, lz, -5, 5, PZ, frontEnd),
            ];
          };
          let ok = true;
          const [sb, sf] = dist(0, 0);
          if (sb < t.startM || sf < t.startM) continue;
          for (const q of avoid) {
            const [db, df] = dist(q.x, q.z);
            if (db < q.r + t.avoidM || df < q.r + t.avoidM) { ok = false; break; }
          }
          if (!ok) continue;
          for (const q of trees) {
            const [db, df] = dist(q.x, q.z);
            const crown = t.crown * Math.max(1.6, q.r * 4.67); // крона шире ствола в ~4,7 раза
            if (db < q.r + t.treeM + crown || df < q.r + 1.0) { ok = false; break; }
          }
          if (!ok) continue;
          for (const q of rocks) {
            const [db, df] = dist(q.x, q.z);
            if (db < q.r + t.rockM || df < q.r + t.rockM) { ok = false; break; }
          }
          if (!ok) continue;
          for (const q of spots) {
            const [db, df] = dist(q.x, q.z);
            if (db < t.spotM || df < t.spotM) { ok = false; break; }
          }
          if (!ok) continue;
          const score = this.slopeOf(site) * 2.5 + site.steps * 0.35 + r * 0.06 +
            Math.abs(wrap(a - Math.PI * 0.75)) * 0.05; // при равенстве — слева-сзади от старта
          if (score < bestScore) {
            bestScore = score;
            best = site;
          }
        }
      }
      if (best) return best;
    }
    // Совсем крайний случай: ровная точка слева-сзади от старта без проверок.
    const x = -24;
    const z = 24;
    const yaw = Math.atan2(-x, -z);
    return (
      this.planSite(x, z, yaw, Math.cos(yaw), Math.sin(yaw), true) ?? {
        x, z, yaw, floorY: heightAt(x, z) + 1, steps: 4, rise: 0.2, lowY: heightAt(x, z) - 1,
      }
    );
  }

  /** Перепад высот под зданием (используется только для оценки места). */
  private slopeOf(site: Site): number {
    return this.footRange(site.x, site.z, Math.cos(site.yaw), Math.sin(site.yaw))[2];
  }

  /** Самая высокая и самая низкая точка земли под подиумом и перепад. */
  private footRange(x: number, z: number, c: number, s: number): [number, number, number] {
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 6; j++) {
        const lx = -PX + (2 * PX * i) / 8;
        const lz = -PZ + (2 * PZ * j) / 6;
        const h = heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
        if (h > hi) hi = h;
        if (h < lo) lo = h;
      }
    }
    return [hi, lo, hi - lo];
  }

  /**
   * Высота пола и число ступеней для площадки в точке (x, z). Пол — чуть выше самой высокой точки земли под
   * зданием; от земли у лестницы до порога поднимаемся ступенями высотой ~0,13–0,22 м. null — место не подходит.
   */
  private planSite(x: number, z: number, yaw: number, c: number, s: number, force = false): Site | null {
    const [hi, lo, range] = this.footRange(x, z, c, s);
    if (!force && range > 3.2) return null;
    const footAt = (n: number): number => {
      const lz = LAND_END + (n - 1) * TREAD + 0.3;
      return heightAt(x + lz * s, z + lz * c);
    };
    const floorY = Math.max(hi + 0.12, footAt(2) + 0.3);
    for (let n = 2; n <= MAX_STEPS; n++) {
      const g = footAt(n);
      const rise = (floorY - g) / n;
      if (rise >= 0.13 && rise <= 0.22) {
        if (!force && floorY - lo > 3.2) return null; // фундамент торчал бы слишком высоко
        return { x, z, yaw, floorY, steps: n, rise, lowY: Math.min(lo, g) };
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------
  // Постройка
  // -------------------------------------------------------------------------------------------

  /** Высота земли в локальной точке здания, относительно пола здания. */
  private groundY(lx: number, lz: number): number {
    const wx = this.x + lx * this.cos + lz * this.sin;
    const wz = this.z - lx * this.sin + lz * this.cos;
    return heightAt(wx, wz) - this.floorY;
  }

  private world(lx: number, lz: number): [number, number] {
    return [this.x + lx * this.cos + lz * this.sin, this.z - lx * this.sin + lz * this.cos];
  }

  /** Занято ли место (деревья, камни, уже поставленные предметы) в локальной точке. */
  private blocked(lx: number, lz: number, r: number): boolean {
    const [wx, wz] = this.world(lx, lz);
    for (const q of this.colliders) if (Math.hypot(q.x - wx, q.z - wz) < q.r + r) return true;
    for (const q of this.ctx.spots) if (Math.hypot(q.x - wx, q.z - wz) < r + 0.9) return true;
    return false;
  }

  /** Добавляет круглую преграду (стойка, бак) в общий список и возвращает её. */
  private post(lx: number, lz: number, r: number): void {
    const [wx, wz] = this.world(lx, lz);
    this.colliders.push({ x: wx, z: wz, r });
  }

  private wall(lx: number, lz: number, hw: number, hd: number, top: number): void {
    const [wx, wz] = this.world(lx, lz);
    this.walls.push({ x: wx, z: wz, hw, hd, cos: this.cos, sin: this.sin, top: this.floorY + top });
  }

  private build(site: Site, footZ: number): void {
    const b = new Batch();
    const lam = (color: number, map?: THREE.Texture): THREE.MeshLambertMaterial =>
      new THREE.MeshLambertMaterial(map ? { map } : { color });
    const bas = (color: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color });

    const stoneMap = stoneTex([84, 91, 99], '#1d2126', 11); // тёмный графит
    const trimMap = stoneTex([128, 137, 146], '#2a3036', 23); // светлый камень для обрамлений
    const baseMap = stoneTex([58, 63, 70], '#16191d', 37); // подиум
    const halo = haloTex();
    const M = {
      stone: lam(0xffffff, stoneMap),
      trim: lam(0xffffff, trimMap),
      plinth: lam(0xffffff, baseMap),
      metal: lam(0x2b333b),
      metalLight: lam(0x56626d),
      roof: lam(0xffffff, roofTex()),
      teal: bas(0x3fe8cc),
      cyan: bas(0x86ecff),
      purple: bas(0x9a6bff),
      screen: bas(0x1f7ea6),
      glass: new THREE.MeshBasicMaterial({ map: glassTex() }),
      glow: new THREE.MeshBasicMaterial({
        map: halo, color: 0x39e0c8, transparent: true, opacity: 0.5, depthWrite: false,
        blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
    };

    const { steps, rise } = site;
    const deepY = site.lowY - site.floorY - 0.7; // низ фундамента (локально, ниже земли)
    const halos: Halo[] = [];
    const halosBig: Halo[] = [];
    const ground = (lx: number, lz: number): number => this.groundY(lx, lz);

    // ---- фундамент-подиум и цоколь ----
    b.stone(M.plinth, 2 * PX, -deepY + BASE, 2 * PZ, 0, (deepY + BASE) / 2, 0);
    const skirtY = (BASE + SKIRT_H) / 2;
    const skirtH = SKIRT_H - BASE;
    b.stone(M.plinth, 2 * SX, skirtH, SZ - OZ, 0, skirtY, -(SZ + OZ) / 2);
    b.stone(M.plinth, SX - OX, skirtH, 2 * OZ, -(SX + OX) / 2, skirtY, 0);
    b.stone(M.plinth, SX - OX, skirtH, 2 * OZ, (SX + OX) / 2, skirtY, 0);
    for (const sx of [-1, 1]) {
      b.stone(M.plinth, SX - LAND_HW, skirtH, SZ - OZ, sx * (SX + LAND_HW) / 2, skirtY, (SZ + OZ) / 2);
    }
    // светлый кант цоколя
    b.box(M.trim, 2 * SX + 0.16, 0.1, 0.1 + (SZ - OZ), 0, SKIRT_H + 0.05, -(SZ + OZ) / 2);
    for (const sx of [-1, 1]) {
      b.box(M.trim, 0.1 + (SX - OX), 0.1, 2 * OZ, sx * (SX + OX) / 2, SKIRT_H + 0.05, 0);
      b.box(M.trim, SX - LAND_HW + 0.08, 0.1, 0.1 + (SZ - OZ), sx * (SX + LAND_HW) / 2, SKIRT_H + 0.05, (SZ + OZ) / 2);
    }

    // ---- стены с проёмами ----
    const wallSpan = (alongX: boolean, fixed: number, from: number, to: number, ops: Opening[]): void => {
      const piece = (a: number, c: number, y0: number, y1: number): void => {
        if (c - a < 0.05 || y1 - y0 < 0.05) return;
        const mid = (a + c) / 2;
        const my = (y0 + y1) / 2;
        if (alongX) b.stone(M.stone, c - a, y1 - y0, WT, mid, my, fixed);
        else b.stone(M.stone, WT, y1 - y0, c - a, fixed, my, mid);
      };
      let cur = from;
      for (const o of [...ops].sort((p, q) => p.c - q.c)) {
        const l = o.c - o.w / 2;
        const r = o.c + o.w / 2;
        piece(cur, l, BASE, WALL_H);
        piece(l, r, BASE, o.y0);
        piece(l, r, o.y1, WALL_H);
        cur = r;
      }
      piece(cur, to, BASE, WALL_H);
    };
    const win = (c: number): Opening => ({ c, w: WIN_W, y0: WIN_CY - WIN_H / 2, y1: WIN_CY + WIN_H / 2 });
    wallSpan(true, -(HZ + OZ) / 2, -OX, OX, WIN_BACK_X.map(win));
    wallSpan(true, (HZ + OZ) / 2, -OX, OX, [{ c: 0, w: DOOR_W, y0: 0, y1: DOOR_H }]);
    wallSpan(false, -(HX + OX) / 2, -HZ, HZ, WIN_SIDE_Z.map(win));
    wallSpan(false, (HX + OX) / 2, -HZ, HZ, WIN_SIDE_Z.map(win));

    // Накладка на стену: u — вдоль стены от центра элемента, d — наружу от внешней грани, w × dep — размеры.
    const onWall = (alongX: boolean, sign: number, face: number, c: number) =>
      (mat: THREE.Material, w: number, h: number, dep: number, u: number, y: number, d: number): void => {
        const a = face + sign * d;
        if (alongX) b.box(mat, w, h, dep, c + u, y, a);
        else b.box(mat, dep, h, w, a, y, c + u);
      };
    const wallPoint = (alongX: boolean, sign: number, face: number, c: number, u: number, d: number): [number, number] =>
      alongX ? [c + u, face + sign * d] : [face + sign * d, c + u];

    // ---- окна: те же места и размеры, что в интерьере ----
    const dress = (alongX: boolean, sign: number, face: number, c: number): void => {
      const put = onWall(alongX, sign, face, c);
      const y0 = WIN_CY - WIN_H / 2;
      const y1 = WIN_CY + WIN_H / 2;
      put(M.glass, WIN_W, WIN_H, 0.05, 0, WIN_CY, -0.5); // «холодное свечение» изнутри
      put(M.metal, 0.09, WIN_H, 0.1, 0, WIN_CY, -0.42); // переплёты
      put(M.metal, 0.07, WIN_H, 0.1, -WIN_W / 4, WIN_CY, -0.42);
      put(M.metal, 0.07, WIN_H, 0.1, WIN_W / 4, WIN_CY, -0.42);
      put(M.metal, WIN_W, 0.08, 0.1, 0, WIN_CY, -0.42);
      put(M.trim, WIN_W + 0.5, 0.2, 0.22, 0, y1 + 0.1, 0.11); // перемычка
      put(M.trim, WIN_W + 0.7, 0.14, 0.42, 0, y0 - 0.07, 0.21); // подоконник
      put(M.trim, 0.16, WIN_H, 0.16, -(WIN_W / 2 + 0.08), WIN_CY, 0.08);
      put(M.trim, 0.16, WIN_H, 0.16, WIN_W / 2 + 0.08, WIN_CY, 0.08);
      put(M.teal, WIN_W + 0.3, 0.035, 0.03, 0, y0 - 0.17, 0.41); // подсветка под подоконником
      put(M.purple, 0.05, 0.5, 0.03, -(WIN_W / 2 + 0.18), WIN_CY, 0.05); // фиолетовые штрихи по бокам
      put(M.purple, 0.05, 0.5, 0.03, WIN_W / 2 + 0.18, WIN_CY, 0.05);
      const [hx, hz] = wallPoint(alongX, sign, face, c, 0, 0.7);
      halosBig.push({ x: hx, y: WIN_CY, z: hz, c: HALO_CYAN });
    };
    for (const wx of WIN_BACK_X) dress(true, -1, -OZ, wx);
    for (const wz of WIN_SIDE_Z) {
      dress(false, -1, -OX, wz);
      dress(false, 1, OX, wz);
    }

    // ---- пилястры вдоль стен ----
    const pilaster = (alongX: boolean, sign: number, face: number, c: number): void => {
      const put = onWall(alongX, sign, face, c);
      put(M.trim, 0.95, 0.3, 0.64, 0, 0.15, 0.32);
      put(M.stone, 0.62, 4.08, 0.46, 0, 2.34, 0.23);
      put(M.trim, 0.95, 0.32, 0.64, 0, WALL_H - 0.16, 0.32);
      put(M.teal, 0.06, 3.3, 0.03, 0, 2.3, 0.47);
    };
    for (const px of [-7.4, -4.5, 4.5, 7.4]) pilaster(true, 1, OZ, px);
    for (const px of [-4.4, 4.4]) pilaster(true, -1, -OZ, px);
    pilaster(false, -1, -OX, 2.35);
    pilaster(false, 1, OX, 2.35);

    // ---- угловые опоры с кристаллами ----
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (OX - 0.45);
        const pz = sz * (OZ - 0.2);
        b.stone(M.stone, 1.9, 5.62, 1.4, px, (BASE + 5.6) / 2, pz);
        b.box(M.trim, 2.1, 0.25, 1.6, px, 5.72, pz); // оголовок
        b.box(M.trim, 2.06, 0.3, 1.56, px, 0.15, pz); // пятка
        b.box(M.teal, 0.08, 3.2, 0.5, sx * (OX + 0.5 + 0.02), 2.6, pz); // светящиеся щели на гранях
        b.box(M.teal, 0.5, 3.2, 0.08, px, 2.6, sz * (OZ + 0.5 + 0.02));
        b.crystal(M.cyan, 0.32, 2.3, px, 6.6, pz);
        b.crystal(M.purple, 0.16, 2.0, px + sx * 0.38, 6.2, pz + sz * 0.2, -sx * 0.3);
        halos.push({ x: px, y: 6.7, z: pz, c: HALO_CYAN });
      }
    }

    // ---- карниз и крыша ----
    b.box(M.trim, 2 * CX, 0.3, CZ - HZ, 0, WALL_H + 0.15, -(CZ + HZ) / 2);
    b.box(M.trim, 2 * CX, 0.3, CZ - HZ, 0, WALL_H + 0.15, (CZ + HZ) / 2);
    for (const sx of [-1, 1]) b.box(M.trim, CX - HX, 0.3, 2 * HZ, sx * (CX + HX) / 2, WALL_H + 0.15, 0);
    const RX = OX + EAVE;
    const RZ = OZ + EAVE;
    b.add(hipRoof(RX, RZ, ROOF_Y0, ROOF_TX, ROOF_TZ, ROOF_Y1, 1.6), M.roof, 0, 0, 0);
    // кромка свеса и бирюзовая подсветка под ним
    b.box(M.metalLight, 2 * RX, 0.22, 0.12, 0, ROOF_Y0 - 0.06, -RZ);
    b.box(M.metalLight, 2 * RX, 0.22, 0.12, 0, ROOF_Y0 - 0.06, RZ);
    for (const sx of [-1, 1]) b.box(M.metalLight, 0.12, 0.22, 2 * RZ, sx * RX, ROOF_Y0 - 0.06, 0);
    b.box(M.teal, 2 * RX - 0.4, 0.04, 0.04, 0, ROOF_Y0 - 0.22, -RZ + 0.02);
    b.box(M.teal, 2 * RX - 0.4, 0.04, 0.04, 0, ROOF_Y0 - 0.22, RZ - 0.02);
    for (const sx of [-1, 1]) b.box(M.teal, 0.04, 0.04, 2 * RZ - 0.4, sx * (RX - 0.02), ROOF_Y0 - 0.22, 0);
    // светящиеся рёбра крыши
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.tube(M.teal, [[sx * RX, ROOF_Y0 + 0.02, sz * RZ], [sx * ROOF_TX, ROOF_Y1 + 0.02, sz * ROOF_TZ]], 0.05, 1);
      }
    }
    b.box(M.teal, 2 * ROOF_TX, 0.06, 0.06, 0, ROOF_Y1 + 0.03, -ROOF_TZ);
    b.box(M.teal, 2 * ROOF_TX, 0.06, 0.06, 0, ROOF_Y1 + 0.03, ROOF_TZ);
    for (const sx of [-1, 1]) b.box(M.teal, 0.06, 0.06, 2 * ROOF_TZ, sx * ROOF_TX, ROOF_Y1 + 0.03, 0);

    // ---- башня-ядро на крыше, мачта, тарелка, вентиляция ----
    const TY0 = ROOF_Y1;
    b.stone(M.stone, 6.8, 1.9, 3.8, 0, TY0 + 0.95, 0);
    for (const sz of [-1, 1]) {
      b.box(M.glass, 6.0, 0.6, 0.05, 0, TY0 + 1.0, sz * 1.93); // светящийся пояс окон
      b.box(M.metal, 6.0, 0.06, 0.08, 0, TY0 + 1.34, sz * 1.94);
      b.box(M.metal, 6.0, 0.06, 0.08, 0, TY0 + 0.66, sz * 1.94);
    }
    for (const sx of [-1, 1]) b.box(M.glass, 0.05, 0.6, 3.0, sx * 3.43, TY0 + 1.0, 0);
    b.add(hipRoof(3.6, 2.1, TY0 + 1.9, 1.0, 0.5, TY0 + 2.5, 1.6), M.roof, 0, 0, 0);
    b.cyl(M.metal, 0.06, 0.08, 3.0, 0, TY0 + 4.0, 0, 6); // мачта
    b.add(new THREE.TorusGeometry(0.45, 0.03, 5, 20), M.purple, 0, TY0 + 3.5, 0, 0, Math.PI / 2);
    b.add(new THREE.TorusGeometry(0.3, 0.03, 5, 16), M.teal, 0, TY0 + 4.1, 0, 0, Math.PI / 2);
    b.sphere(M.cyan, 0.16, 0, TY0 + 5.6, 0);
    halosBig.push({ x: 0, y: TY0 + 5.6, z: 0, c: HALO_CYAN });
    // тарелка на стойке
    b.cyl(M.metal, 0.07, 0.1, 1.1, 4.9, TY0 + 0.55, -1.2, 6);
    b.add(new THREE.SphereGeometry(0.85, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2.2), M.metalLight, 4.9, TY0 + 1.15, -1.2, 0.6, 0.45);
    b.sphere(M.teal, 0.09, 4.9, TY0 + 1.75, -1.2);
    // вентиляционные трубы с кольцом свечения
    for (const [vx, vz] of [[-4.9, 1.2], [-4.9, -1.2], [4.9, 1.4]] as const) {
      b.cyl(M.metal, 0.38, 0.46, 1.3, vx, TY0 + 0.65, vz, 8);
      b.cyl(M.teal, 0.4, 0.4, 0.06, vx, TY0 + 1.3, vz, 8);
      b.cyl(M.metalLight, 0.46, 0.4, 0.14, vx, TY0 + 1.4, vz, 8);
    }

    // ---- главный вход: портал, фронтон с вывеской ----
    const frontFace = OZ;
    for (const sx of [-1, 1]) {
      b.stone(M.trim, 0.5, DOOR_H, 0.6, sx * (DOOR_W / 2 + 0.25), DOOR_H / 2, OZ + 0.3);
      b.box(M.teal, 0.08, DOOR_H, 0.06, sx * (DOOR_W / 2 + 0.04), DOOR_H / 2, OZ + 0.63); // рамка как в интерьере
    }
    b.stone(M.trim, DOOR_W + 1.0, 0.5, 0.6, 0, DOOR_H + 0.25, OZ + 0.3);
    b.box(M.teal, DOOR_W + 0.16, 0.08, 0.06, 0, DOOR_H + 0.04, OZ + 0.63);
    // фронтон: две ступени над порталом
    b.stone(M.stone, 6.2, 2.1, 0.4, 0, DOOR_H + 0.5 + 1.05, OZ + 0.2);
    b.stone(M.trim, 6.5, 0.18, 0.5, 0, DOOR_H + 0.5 + 2.19, OZ + 0.25);
    b.stone(M.stone, 4.0, 1.1, 0.3, 0, DOOR_H + 0.5 + 2.73, OZ + 0.15);
    b.stone(M.trim, 4.3, 0.14, 0.4, 0, DOOR_H + 0.5 + 3.35, OZ + 0.2);
    b.box(M.teal, 3.6, 0.05, 0.04, 0, DOOR_H + 0.5 + 3.45, OZ + 0.17);
    b.crystal(M.purple, 0.26, 1.8, 0, DOOR_H + 0.5 + 2.75, OZ + 0.36);
    for (const sx of [-1, 1]) b.box(M.purple, 0.05, 0.9, 0.04, sx * 1.7, DOOR_H + 0.5 + 2.7, OZ + 0.32);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.7), new THREE.MeshBasicMaterial({ map: signTexture() }));
    sign.position.set(0, DOOR_H + 0.5 + 0.62, OZ + 0.41); // над порталом, на нижней ступени фронтона
    this.group.add(sign);
    // туннель двери: пол и светлая «глубина» за створкой (видна, пока дверь открыта)
    b.box(M.metal, DOOR_W, 0.06, WT, 0, -0.03, (HZ + OZ) / 2);
    b.add(new THREE.PlaneGeometry(DOOR_W, DOOR_H), M.glass, 0, DOOR_H / 2, HZ + 0.03);
    // створка: тоньше стены, отъезжает влево внутрь каменного массива
    const leaf = new THREE.Group();
    const leafBody = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.04, DOOR_H, 0.12), M.metal);
    const leafStrip = new THREE.Mesh(new THREE.BoxGeometry(0.07, DOOR_H - 0.5, 0.02), M.teal);
    leafStrip.position.set(0, 0, 0.07);
    const leafBar = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.5, 0.05, 0.02), M.teal);
    leafBar.position.set(0, DOOR_H / 2 - 0.3, 0.07);
    leaf.add(leafBody, leafStrip, leafBar);
    leaf.position.set(0, DOOR_H / 2, OZ - 0.3);
    this.group.add(leaf);
    this.door = new SlidingDoor(leaf, -DOOR_W);
    halosBig.push({ x: 0, y: 1.4, z: OZ + 1.2, c: HALO_TEAL });

    // ---- площадка и лестница ----
    b.stone(M.trim, 2 * LAND_HW, -deepY, LAND_D, 0, deepY / 2, OZ + LAND_D / 2);
    for (const sx of [-1, 1]) {
      b.stone(M.stone, 0.3, 0.6, LAND_D, sx * (LAND_HW - 0.15), 0.3, OZ + LAND_D / 2);
      b.box(M.teal, 0.04, 0.04, LAND_D - 0.2, sx * (LAND_HW - 0.15), 0.62, OZ + LAND_D / 2);
    }
    for (let k = 1; k <= steps - 1; k++) {
      const top = -k * rise;
      const zc = LAND_END + (k - 0.5) * TREAD;
      b.stone(M.trim, 2 * ST_HW, top - deepY, TREAD, 0, (top + deepY) / 2, zc);
      for (const sx of [-1, 1]) { // щёки лестницы
        const ct = top + 0.75;
        b.stone(M.stone, CHEEK, ct - deepY, TREAD, sx * (ST_HW + CHEEK / 2), (ct + deepY) / 2, zc);
      }
    }
    const lastTop = -(steps - 1) * rise + 0.75;
    const lastZ = footZ - TREAD / 2;
    for (const sx of [-1, 1]) { // светильники на концах щёк
      const lx = sx * (ST_HW + CHEEK / 2);
      b.box(M.trim, CHEEK + 0.1, 0.1, TREAD + 0.1, lx, lastTop + 0.05, lastZ);
      b.cyl(M.metal, 0.07, 0.09, 1.0, lx, lastTop + 0.6, lastZ, 6);
      b.box(M.cyan, 0.22, 0.22, 0.22, lx, lastTop + 1.2, lastZ);
      halos.push({ x: lx, y: lastTop + 1.2, z: lastZ, c: HALO_CYAN });
      // фиолетовая вставка на щеке
      b.box(M.purple, 0.04, 0.05, 0.6, sx * (ST_HW + CHEEK + 0.02), lastTop - 0.3, footZ - 0.35);
    }
    // торцы щёк у площадки: небольшие стойки со свечением
    for (const sx of [-1, 1]) {
      b.stone(M.trim, 0.5, 1.5, 0.5, sx * (LAND_HW - 0.25), 0.75, OZ + LAND_D - 0.25);
      b.box(M.teal, 0.3, 0.06, 0.3, sx * (LAND_HW - 0.25), 1.53, OZ + LAND_D - 0.25);
    }

    // ---- пристройка сзади: генератор и охлаждение ----
    const ANNEX_D = 1.7;
    const ay = (3.0 + deepY) / 2;
    b.stone(M.plinth, 6.0, 3.0 - deepY, ANNEX_D, 0, ay, -(OZ + ANNEX_D / 2));
    b.box(M.trim, 6.3, 0.2, ANNEX_D + 0.3, 0, 3.1, -(OZ + ANNEX_D / 2));
    for (const fx of [-1.8, 0, 1.8]) {
      const fz = -(OZ + ANNEX_D) - 0.02;
      b.add(new THREE.TorusGeometry(0.55, 0.06, 5, 16), M.metalLight, fx, 1.6, fz);
      b.add(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 14), M.metal, fx, 1.6, fz, 0, Math.PI / 2);
      b.box(M.teal, 0.9, 0.05, 0.03, fx, 1.6, fz - 0.03);
      b.box(M.teal, 0.05, 0.9, 0.03, fx, 1.6, fz - 0.03);
      b.sphere(M.cyan, 0.05, fx + 0.62, 2.3, fz - 0.04);
    }
    for (let i = 0; i < 5; i++) b.box(M.metal, 5.4, 0.05, 0.05, 0, 2.45 + i * 0.1, -(OZ + ANNEX_D) - 0.03);
    for (const sx of [-1, 1]) { // кабели и трубы от пристройки к крыше
      b.cyl(M.metalLight, 0.1, 0.1, 1.9, sx * 1.2, 4.05, -OZ - 0.2, 6);
      b.cyl(M.teal, 0.13, 0.13, 0.05, sx * 1.2, 3.3, -OZ - 0.2, 6);
      b.cyl(M.teal, 0.13, 0.13, 0.05, sx * 1.2, 4.3, -OZ - 0.2, 6);
      b.tube(M.metal, [[sx * 2.3, 3.1, -OZ - 0.3], [sx * 2.5, 3.9, -OZ - 0.1], [sx * 2.35, 4.75, -OZ - 0.35], [sx * 2.1, 5.1, -OZ - 0.7]], 0.05, 10);
    }

    // ---- устройства на фасадах ----
    const frontPut = onWall(true, 1, frontFace, 0);
    for (const sx of [-1, 1]) {
      const u = sx * 6.0;
      if (sx < 0) { // панель управления: рамка, экран, индикаторы, коробка с кабелями
        frontPut(M.metal, 1.7, 1.2, 0.12, u, 2.2, 0.06);
        frontPut(M.screen, 1.45, 0.95, 0.04, u, 2.2, 0.14);
        frontPut(M.cyan, 1.0, 0.05, 0.03, u, 2.4, 0.17);
        frontPut(M.teal, 0.6, 0.05, 0.03, u - 0.2, 2.1, 0.17);
        for (let i = 0; i < 3; i++) frontPut(i === 1 ? M.purple : M.teal, 0.08, 0.08, 0.04, u - 0.5 + i * 0.25, 1.8, 0.14);
        frontPut(M.metal, 0.5, 0.4, 0.26, u + 0.5, 1.0, 0.13);
        b.tube(M.metal, [[u + 0.5, 1.0, OZ + 0.2], [u + 0.9, 0.5, OZ + 0.3], [u + 1.1, 0.0, OZ + 0.5]], 0.04, 8);
      } else { // вентиляционная решётка и датчик на кронштейне
        frontPut(M.metal, 1.5, 1.0, 0.12, u, 1.7, 0.06);
        for (let i = 0; i < 6; i++) frontPut(M.metalLight, 1.3, 0.05, 0.06, u, 1.3 + i * 0.16, 0.14);
        frontPut(M.metal, 0.08, 0.08, 0.6, u, 3.6, 0.3);
        b.sphere(M.cyan, 0.17, u, 3.6, OZ + 0.65);
        halos.push({ x: u, y: 3.6, z: OZ + 0.65, c: HALO_CYAN });
        b.tube(M.metal, [[u + 0.4, 1.7, OZ + 0.15], [u + 0.9, 2.6, OZ + 0.2], [u + 0.9, 4.4, OZ + 0.15], [u + 0.7, 4.95, OZ + 0.1]], 0.045, 10);
      }
    }

    // ---- устройства у боковых стен (на земле, за подиумом) ----
    const gy = (lx: number, lz: number): number => ground(lx, lz) - 0.35;
    {
      const tx = -(PX + 0.9);
      const tz = 2.35;
      const y0 = gy(tx, tz);
      b.cyl(M.metal, 0.98, 1.0, 0.7, tx, y0 + 0.35, tz, 10); // бак-накопитель на основании
      b.cyl(M.metal, 0.75, 0.75, 3.4 - y0 - 0.3, tx, (3.4 + y0 + 0.3) / 2, tz, 10);
      for (const y of [0.9, 1.9, 2.9]) b.cyl(M.teal, 0.77, 0.77, 0.07, tx, y, tz, 10);
      b.cyl(M.metalLight, 0.3, 0.75, 0.4, tx, 3.6, tz, 10);
      const pipeLen = Math.abs(-OX - tx); // труба от бака к стене
      b.add(new THREE.CylinderGeometry(0.1, 0.1, pipeLen, 6), M.metalLight, (tx - OX) / 2, 2.2, tz, 0, 0, Math.PI / 2);
      halos.push({ x: tx, y: 3.9, z: tz, c: HALO_TEAL });
      this.post(tx, tz, 1.0);
    }
    {
      const mx = PX + 0.9;
      const mz = 2.35;
      const y0 = gy(mx, mz);
      b.cyl(M.metal, 0.55, 0.6, 0.4, mx, y0 + 0.2, mz, 8);
      b.cyl(M.metal, 0.06, 0.08, 5.6 - y0, mx, (5.6 + y0) / 2, mz, 6); // мачта датчиков
      b.add(new THREE.TorusGeometry(0.5, 0.03, 5, 16), M.teal, mx, 4.4, mz, 0, Math.PI / 2);
      b.box(M.metal, 0.9, 0.7, 0.5, mx - 0.1, 1.2, mz + 0.5); // станция
      b.box(M.screen, 0.6, 0.35, 0.04, mx - 0.1, 1.3, mz + 0.77);
      b.box(M.metalLight, 1.2, 0.04, 0.5, mx + 0.2, 2.7, mz - 0.35); // солнечная панель
      b.sphere(M.cyan, 0.13, mx, 5.65, mz);
      b.crystal(M.purple, 0.1, 1.6, mx, 5.95, mz);
      halos.push({ x: mx, y: 5.7, z: mz, c: HALO_CYAN });
      this.post(mx, mz, 0.6);
    }

    // ---- площадка перед домом: плиты, светильники, научные стойки ----
    const lampPost = (lx: number, lz: number, mat: THREE.Material, col: [number, number, number]): void => {
      const y0 = ground(lx, lz);
      b.cyl(M.metal, 0.07, 0.09, 1.6, lx, y0 + 0.75, lz, 6);
      b.cyl(M.metalLight, 0.16, 0.16, 0.12, lx, y0 + 0.02, lz, 8);
      b.box(mat, 0.22, 0.22, 0.22, lx, y0 + 1.65, lz);
      halos.push({ x: lx, y: y0 + 1.65, z: lz, c: col });
      this.post(lx, lz, 0.12);
    };
    lampPost(-3.4, footZ + 0.9, M.cyan, HALO_CYAN);
    lampPost(3.4, footZ + 0.9, M.cyan, HALO_CYAN);
    lampPost(-3.4, footZ + PLAZA_D - 0.3, M.purple, HALO_PURPLE);
    lampPost(3.4, footZ + PLAZA_D - 0.3, M.purple, HALO_PURPLE);
    {
      // стела с экраном (слева от площадки)
      const sx0 = -5.4;
      const sz0 = footZ + 1.6;
      const y0 = ground(sx0, sz0);
      b.stone(M.stone, 1.0, 1.7, 0.3, sx0, y0 + 0.8, sz0, 0.35);
      b.box(M.screen, 0.78, 1.1, 0.04, sx0 + 0.04, y0 + 0.95, sz0 + 0.16, 0.35);
      b.box(M.cyan, 0.5, 0.05, 0.04, sx0 + 0.04, y0 + 1.2, sz0 + 0.19, 0.35);
      b.crystal(M.purple, 0.12, 1.7, sx0, y0 + 1.85, sz0);
      halos.push({ x: sx0, y: y0 + 1.1, z: sz0 + 0.3, c: HALO_TEAL });
      this.post(sx0, sz0, 0.6);
      // метеостанция (справа)
      const wx0 = 5.4;
      const wz0 = footZ + 1.2;
      const wy0 = ground(wx0, wz0);
      b.cyl(M.metal, 0.05, 0.07, 2.4, wx0, wy0 + 1.2, wz0, 6);
      b.box(M.metalLight, 0.5, 0.32, 0.3, wx0, wy0 + 1.0, wz0);
      b.box(M.teal, 0.3, 0.04, 0.02, wx0, wy0 + 1.05, wz0 + 0.16);
      b.add(new THREE.TorusGeometry(0.28, 0.025, 5, 14), M.cyan, wx0, wy0 + 2.3, wz0, 0, Math.PI / 2);
      b.sphere(M.cyan, 0.08, wx0, wy0 + 2.55, wz0);
      this.post(wx0, wz0, 0.4);
    }
    // кристаллические клумбы вдоль дорожки
    const planter = (lx: number, lz: number): void => {
      const y0 = ground(lx, lz);
      b.cyl(M.metal, 0.62, 0.7, 0.4, lx, y0 + 0.1, lz, 8);
      b.cyl(M.metalLight, 0.58, 0.58, 0.04, lx, y0 + 0.32, lz, 8);
      b.crystal(M.cyan, 0.2, 2.2, lx, y0 + 0.8, lz);
      b.crystal(M.teal, 0.14, 2.0, lx + 0.25, y0 + 0.65, lz + 0.1, -0.35);
      b.crystal(M.purple, 0.12, 1.9, lx - 0.22, y0 + 0.6, lz - 0.1, 0.4);
      halos.push({ x: lx, y: y0 + 0.9, z: lz, c: HALO_TEAL });
      const [wx, wz] = this.world(lx, lz);
      this.colliders.push({ x: wx, z: wz, r: 0.5, top: this.floorY + y0 + 0.9 }); // по вазону; можно перепрыгнуть
    };
    if (!this.blocked(-2.7, footZ + PLAZA_D + 1.8, 0.8)) planter(-2.7, footZ + PLAZA_D + 1.8);
    if (!this.blocked(2.9, footZ + PLAZA_D + 4.6, 0.8)) planter(2.9, footZ + PLAZA_D + 4.6);

    // мягкое свечение на земле: вход, площадка, светильники (подстилается под рельеф)
    const glowDisc = (lx: number, lz: number, r: number): void => {
      const N = 6;
      const pos: number[] = [];
      const uv: number[] = [];
      const vert = (i: number, j: number): void => {
        const x = lx + (i / N - 0.5) * 2 * r;
        const z = lz + (j / N - 0.5) * 2 * r;
        pos.push(x, ground(x, z) + 0.13, z);
        uv.push(i / N, 1 - j / N);
      };
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          vert(i, j); vert(i, j + 1); vert(i + 1, j + 1);
          vert(i, j); vert(i + 1, j + 1); vert(i + 1, j);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      b.add(g, M.glow, 0, 0, 0);
    };
    glowDisc(0, footZ + 1.6, 4.6);
    glowDisc(-3.4, footZ + 0.9, 2.0);
    glowDisc(3.4, footZ + 0.9, 2.0);
    glowDisc(0, footZ + PLAZA_D + 5.2, 1.6);

    b.build(this.group);

    // ---- повторяющееся: плиты площадки и дорожки, камни, кусты, камыш — InstancedMesh ----
    this.buildGround(footZ);
    this.buildPlants();

    // ---- ореолы света (два Points на всё здание) ----
    const tex = halo;
    for (const [list, size] of [[halosBig, 3.4], [halos, 1.6]] as const) {
      if (list.length === 0) continue;
      const pos = new Float32Array(list.length * 3);
      const col = new Float32Array(list.length * 3);
      list.forEach((h, i) => {
        pos.set([h.x, h.y, h.z], i * 3);
        col.set(h.c, i * 3);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({
        size, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        opacity: 0.8,
      }));
      pts.renderOrder = 3;
      this.group.add(pts);
    }

    // ---- столкновения: подиум со стенами, пристройка, площадка и лестница ----
    this.wall(0, 0, PX, PZ, 9.2);
    this.wall(0, -(OZ + ANNEX_D / 2 + 0.05), 3.15, ANNEX_D / 2 + 0.2, 3.3);
    this.wall(0, OZ + LAND_D / 2, LAND_HW, LAND_D / 2, 1.7);
    this.wall(0, (OZ + footZ) / 2, ST_HW + CHEEK + 0.05, (footZ - OZ) / 2, 1.2); // заходит и под площадку: нет щели между коробками
  }

  /** Плиты площадки и каменная дорожка к входу: короткие плиты, лежащие по рельефу. */
  private buildGround(footZ: number): void {
    const tiles: { x: number; z: number; w: number; d: number; rot: number; k: number }[] = [];
    let seed = 7;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    // площадка: сетка плит 1 × 1 м
    for (let i = -4; i <= 3; i++) {
      for (let j = 0; j < 4; j++) {
        const lx = i + 0.5;
        const lz = footZ + 0.5 + j;
        if (j === 3 && (i < -3 || i > 2)) continue; // скруглённые углы
        tiles.push({ x: lx, z: lz, w: 0.94, d: 0.94, rot: 0, k: 0.8 + rnd() * 0.4 });
      }
    }
    // дорожка: плиты со смещением и поворотом, идёт к старту (локальная +Z смотрит на старт)
    let lz = footZ + PLAZA_D + 0.5;
    for (let i = 0; i < 16; i++) {
      const w = 1.0 + rnd() * 0.3;
      const d = 0.75 + rnd() * 0.25;
      const lx = Math.sin(i * 0.8) * 0.6 + (rnd() - 0.5) * 0.25;
      if (!this.blocked(lx, lz, 0.7)) tiles.push({ x: lx, z: lz, w, d, rot: (rnd() - 0.5) * 0.4, k: 0.75 + rnd() * 0.4 });
      lz += d + 0.25 + rnd() * 0.3;
    }
    const geo = new THREE.BoxGeometry(1, 0.4, 1);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), tiles.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    tiles.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      p.set(t.x, this.groundY(t.x, t.z) - 0.1, t.z); // верх плиты на 10 см над землёй
      s.set(t.w, 1, t.d);
      mesh.setMatrixAt(i, m.compose(p, q, s));
      col.setHSL(0.56, 0.07, 0.22 * t.k);
      mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** Камни, кусты и камыш вокруг здания: вписывают подиум в лес. Расположение детерминировано. */
  private buildPlants(): void {
    let seed = 4242;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const inKeepOut = (lx: number, lz: number): boolean =>
      (lz > 0 && Math.abs(lx) < 5.5) || // вход и площадка
      (lz < -OZ + 0.2 && Math.abs(lx) < 4.6) || // пристройка
      (Math.abs(Math.abs(lx) - (PX + 0.9)) < 1.6 && Math.abs(lz - 2.35) < 1.6); // бак и мачта
    // точка на периметре подиума с отступом d
    const perimeter = (d: number): [number, number] => {
      const w = 2 * (PX + d);
      const h = 2 * (PZ + d);
      let t = rnd() * 2 * (w + h);
      if (t < w) return [-(PX + d) + t, -(PZ + d)];
      t -= w;
      if (t < h) return [PX + d, -(PZ + d) + t];
      t -= h;
      if (t < w) return [PX + d - t, PZ + d];
      t -= w;
      return [-(PX + d), PZ + d - t];
    };

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const euler = new THREE.Euler();
    const col = new THREE.Color();
    const finish = (mesh: THREE.InstancedMesh, n: number): void => {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    };

    // камни
    const ROCKS = 12;
    const rocks = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), ROCKS,
    );
    let rn = 0;
    for (let tries = 0; rn < ROCKS && tries < 200; tries++) {
      const [lx, lz] = perimeter(2 + rnd() * 1.2);
      if (inKeepOut(lx, lz) || this.blocked(lx, lz, 0.9)) continue;
      const sc = 0.45 + rnd() * 0.85;
      const yaw = rnd() * Math.PI * 2;
      q.setFromAxisAngle(up, yaw);
      p.set(lx, this.groundY(lx, lz) + sc * 0.18, lz);
      s.set(sc * (1 + rnd() * 0.5), sc * 0.65, sc * (1 + rnd() * 0.5));
      rocks.setMatrixAt(rn, m.compose(p, q, s));
      col.setHSL(0.1, 0.05, 0.28 + rnd() * 0.12);
      rocks.setColorAt(rn, col);
      const [wx, wz] = this.world(lx, lz);
      this.colliders.push({ x: wx, z: wz, r: 0.85 * Math.max(s.x, s.z), top: this.floorY + p.y + 0.85 * s.y,
        oval: { a: 0.85 * s.x, b: 0.85 * s.z, rot: yaw + Math.atan2(this.sin, this.cos) } });
      rn++;
    }
    finish(rocks, rn);

    // кусты
    const BUSHES = 16;
    const bushes = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), BUSHES,
    );
    let bn = 0;
    for (let tries = 0; bn < BUSHES && tries < 300; tries++) {
      const [lx, lz] = perimeter(0.2 + rnd() * 1.4);
      if (inKeepOut(lx, lz) || this.blocked(lx, lz, 0.6)) continue;
      const sc = 0.5 + rnd() * 0.5;
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      p.set(lx, this.groundY(lx, lz) + sc * 0.3, lz);
      s.set(sc * 1.2, sc * 0.8, sc * 1.2);
      bushes.setMatrixAt(bn, m.compose(p, q, s));
      col.setHSL(0.36 + rnd() * 0.08, 0.4, 0.17 + rnd() * 0.08);
      bushes.setColorAt(bn, col);
      bn++;
    }
    finish(bushes, bn);

    // камыш: пучки тонких конусов с наклоном
    const REEDS = 60;
    const reeds = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.07, 1.1, 4).translate(0, 0.55, 0),
      new THREE.MeshLambertMaterial({ color: 0xffffff }), REEDS,
    );
    let tn = 0;
    for (let tries = 0; tn < REEDS && tries < 300; tries++) {
      const [cx, cz] = perimeter(0.3 + rnd() * 1.8);
      if (inKeepOut(cx, cz)) continue;
      for (let k = 0; k < 5 && tn < REEDS; k++) {
        const lx = cx + (rnd() - 0.5) * 0.7;
        const lz = cz + (rnd() - 0.5) * 0.7;
        if (this.blocked(lx, lz, 0.3)) continue;
        q.setFromEuler(euler.set((rnd() - 0.5) * 0.4, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.4));
        p.set(lx, this.groundY(lx, lz), lz);
        s.set(1, 0.7 + rnd() * 1.0, 1);
        reeds.setMatrixAt(tn, m.compose(p, q, s));
        col.setHSL(0.3 + rnd() * 0.1, 0.45, 0.22 + rnd() * 0.12);
        reeds.setColorAt(tn, col);
        tn++;
      }
    }
    finish(reeds, tn);
  }
}
