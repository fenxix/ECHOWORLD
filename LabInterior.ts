import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SlidingDoor } from './SlidingDoor';
import { ANALYZER_POINT, BOWL, PEN, PEN_WALL, REST_SPOT } from './LabResearch';

/** Прямоугольная преграда на полу (стол, стеллаж): центр и половины сторон, м. */
export interface Box {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

/** Всё, что нужно игроку и камере, чтобы жить внутри: границы комнаты, пол и мебель. */
export interface InteriorArea {
  floorY: number;
  ceilY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  boxes: Box[];
}

export type StationId =
  | 'shop' | 'craft' | 'exit'
  // исследовательская зона: стол и пульт у вольера, станция питания, анализатор, фотоанализ, микроскоп, образцы
  | 'table' | 'observe' | 'feeding' | 'analyzer' | 'photo' | 'microscope' | 'samples';

/** Точка взаимодействия: круг радиуса r вокруг (x, z). */
export interface Station {
  id: StationId;
  label: string;
  x: number;
  z: number;
  r: number;
}

/** Свободное место под будущий объект. Пока это только отметка на полу. */
export interface FutureSlot {
  id: string;
  label: string;
  x: number;
  z: number;
}

// ---- размеры комнаты (м). Её центр — точка (0, 0), вход с южной стороны (+Z). ----
const HX = 9.8; // половина ширины по внутренним граням стен
const HZ = 6.8; // половина глубины
const H = 4.2; // высота потолка
const WALL = 0.4; // толщина стен
const DOOR_W = 2.0;
const DOOR_H = 2.6;
const SLOT_W = 2.6; // размер отметки под будущий объект
const SLOT_D = 1.8;

/** Куда ставится игрок при входе: у двери, лицом в комнату. Вне радиуса «Выйти наружу», чтобы подсказка не мигала сразу. */
export const INTERIOR_SPAWN = { x: 0, z: 4.4 };

/**
 * Места под будущие механики (этап 6 и дальше). Свободное место — только плоская отметка на полу, без коллизий.
 * Чтобы занять место, достаточно поставить объект в эту точку и добавить ему Box в `boxes`.
 * Этап 8 занял: creature_table (исследовательский стол у вольера), nutrition (станция питания), photo_lab,
 * microscope и samples. Свободным остался creature_cages.
 */
export const FUTURE_SLOTS: readonly FutureSlot[] = [
  { id: 'creature_table', label: 'Стол исследования существ', x: -7.0, z: -1.6 },
  { id: 'creature_cages', label: 'Контейнеры для существ', x: 7.0, z: -1.6 },
  { id: 'photo_lab', label: 'Фотоаналитическое оборудование', x: -4.6, z: 4.4 },
  { id: 'microscope', label: 'Микроскоп', x: 4.6, z: 4.4 },
  { id: 'nutrition', label: 'Станция изучения питания', x: -3.9, z: -3.5 },
  { id: 'samples', label: 'Хранилище образцов', x: 3.9, z: -3.5 },
];

/** Места, которые занял этап 8. Отметка на полу остаётся только у свободных (пока это контейнеры для существ). */
const USED_SLOTS: ReadonlySet<string> = new Set(['creature_table', 'photo_lab', 'microscope', 'nutrition', 'samples']);

function canvasTexture(
  w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Вывеска над станцией. Рисуется один раз, без внешних шрифтов. */
function signMaterial(text: string): THREE.MeshBasicMaterial {
  const map = canvasTexture(512, 128, (g) => {
    g.fillStyle = '#0f2229';
    g.fillRect(0, 0, 512, 128);
    g.strokeStyle = '#3fe8cc';
    g.lineWidth = 6;
    g.strokeRect(5, 5, 502, 118);
    g.fillStyle = '#c9fff4';
    g.font = '700 50px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 68);
  });
  return new THREE.MeshBasicMaterial({ map });
}

/**
 * Копит простые формы и в конце склеивает их в один меш на каждый материал. Так вся комната —
 * около десятка draw call вместо сотен отдельных объектов. Всё считается один раз при создании.
 */
class Batch {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);

  add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): void {
    // Все части должны быть одного вида (без индексов), иначе их нельзя склеить; заодно получаем граненый вид.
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

  cyl(mat: THREE.Material, rTop: number, rBottom: number, h: number, x: number, y: number, z: number, seg = 8): void {
    this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat, x, y, z);
  }

  sphere(mat: THREE.Material, r: number, x: number, y: number, z: number): void {
    this.add(new THREE.SphereGeometry(r, 8, 6), mat, x, y, z);
  }

  /** Плоский прямоугольник на полу (подсветка, отметки). */
  floorRect(mat: THREE.Material, w: number, d: number, x: number, y: number, z: number): void {
    this.add(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat, x, y, z);
  }

  /** Кристалл-вытянутый октаэдр. */
  crystal(mat: THREE.Material, r: number, stretch: number, x: number, y: number, z: number, tilt = 0): void {
    this.add(new THREE.OctahedronGeometry(r, 0).scale(1, stretch, 1), mat, x, y, z, 0, 0, tilt);
  }

  build(parent: THREE.Group): void {
    for (const [mat, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) {
        console.warn('LabInterior: не удалось склеить геометрию материала');
        continue;
      }
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false; // статика: матрица остаётся единичной
      mesh.renderOrder = mat.transparent ? 2 : 0;
      parent.add(mesh);
    }
    this.parts.clear();
  }
}

/**
 * Внутренняя часть лаборатории. Отдельная группа: пока игрок снаружи, она скрыта и ничего не стоит.
 * Свет статичный: общий полусферический свет сцены (его настраивает Perception) и светящиеся материалы,
 * новых источников света нет. Пол, стены и мебель — один раз склеенные меши; в кадре двигаются только
 * кристалл, два кольца и дверь выхода.
 */
export class LabInterior {
  readonly group = new THREE.Group();
  readonly area: InteriorArea;
  readonly stations: readonly Station[];

  private readonly exitDoor: SlidingDoor;
  private readonly crystal: THREE.Mesh;
  private readonly ringCentral: THREE.Group;
  private readonly ringBench: THREE.Group;

  constructor() {
    const b = new Batch();
    const boxes: Box[] = [];

    // ---- материалы ----
    const lam = (c: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color: c });
    const bas = (c: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color: c });

    const floorMap = canvasTexture(128, 128, (g) => {
      g.fillStyle = '#46515b';
      g.fillRect(0, 0, 128, 128);
      g.strokeStyle = '#2b343c';
      g.lineWidth = 4;
      g.strokeRect(2, 2, 124, 124);
      g.strokeStyle = 'rgba(95,220,205,0.4)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(0, 64); g.lineTo(18, 64);
      g.moveTo(110, 64); g.lineTo(128, 64);
      g.moveTo(64, 0); g.lineTo(64, 18);
      g.moveTo(64, 110); g.lineTo(64, 128);
      g.stroke();
    });
    floorMap.wrapS = THREE.RepeatWrapping;
    floorMap.wrapT = THREE.RepeatWrapping;
    floorMap.repeat.set(HX, HZ); // плитка 2 × 2 м

    const windowMap = canvasTexture(64, 128, (g) => {
      const grad = g.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, '#e2fdff');
      grad.addColorStop(1, '#6cc6e4');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 128);
    });

    const padMap = canvasTexture(256, 180, (g) => {
      g.clearRect(0, 0, 256, 180);
      g.strokeStyle = 'rgba(95,232,210,0.85)';
      g.lineWidth = 5;
      g.setLineDash([22, 14]);
      g.strokeRect(10, 10, 236, 160);
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(128, 70); g.lineTo(128, 110);
      g.moveTo(108, 90); g.lineTo(148, 90);
      g.stroke();
    });

    const patchMap = canvasTexture(64, 64, (g) => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(190,245,255,0.9)');
      grad.addColorStop(1, 'rgba(190,245,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    });

    const decal = (map: THREE.Texture, opacity: number, additive: boolean): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({
        map, transparent: true, opacity, depthWrite: false, polygonOffset: true,
        polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      if (additive) m.blending = THREE.AdditiveBlending;
      return m;
    };

    const M = {
      floor: new THREE.MeshLambertMaterial({ map: floorMap }),
      wall: lam(0x4b5762),
      panel: lam(0x5f6c78),
      metal: lam(0x303b44),
      dark: lam(0x20272d),
      ceiling: lam(0x36414a),
      crate: lam(0x57636e),
      teal: bas(0x3fe8cc),
      cyan: bas(0x86ecff),
      blue: bas(0x4aa8e8),
      amber: bas(0xffd48a),
      light: bas(0xe6fdff),
      screen: bas(0x1f7ea6),
      glass: new THREE.MeshBasicMaterial({ color: 0xa6eefc, transparent: true, opacity: 0.2, depthWrite: false }),
      window: new THREE.MeshBasicMaterial({ map: windowMap }),
      patch: decal(patchMap, 0.5, true),
      pad: decal(padMap, 0.9, false),
    };
    const LIQUID = [M.teal, M.cyan, M.amber, M.blue];

    // ---- оболочка: пол, стены, потолок ----
    b.floorRect(M.floor, 2 * HX, 2 * HZ, 0, 0, 0);
    b.box(M.wall, 2 * HX + 2 * WALL, H, WALL, 0, H / 2, -HZ - WALL / 2); // северная
    b.box(M.wall, WALL, H, 2 * HZ, -HX - WALL / 2, H / 2, 0); // западная
    b.box(M.wall, WALL, H, 2 * HZ, HX + WALL / 2, H / 2, 0); // восточная
    const sideLen = HX + WALL - DOOR_W / 2; // южная стена: два куска и перемычка над дверью
    const sideX = DOOR_W / 2 + sideLen / 2;
    b.box(M.wall, sideLen, H, WALL, -sideX, H / 2, HZ + WALL / 2);
    b.box(M.wall, sideLen, H, WALL, sideX, H / 2, HZ + WALL / 2);
    b.box(M.wall, DOOR_W, H - DOOR_H, WALL, 0, DOOR_H + (H - DOOR_H) / 2, HZ + WALL / 2);
    b.box(M.ceiling, 2 * HX + 2 * WALL, 0.2, 2 * HZ + 2 * WALL, 0, H + 0.1, 0);

    // Нижняя панель стен со светящейся полосой сверху.
    b.box(M.panel, 2 * HX, 1.0, 0.06, 0, 0.5, -HZ + 0.03);
    b.box(M.panel, 0.06, 1.0, 2 * HZ, -HX + 0.03, 0.5, 0);
    b.box(M.panel, 0.06, 1.0, 2 * HZ, HX - 0.03, 0.5, 0);
    b.box(M.teal, 2 * HX, 0.04, 0.08, 0, 1.02, -HZ + 0.04);
    b.box(M.teal, 0.08, 0.04, 2 * HZ, -HX + 0.04, 1.02, 0);
    b.box(M.teal, 0.08, 0.04, 2 * HZ, HX - 0.04, 1.02, 0);
    const lowLen = HX - DOOR_W / 2;
    const lowX = DOOR_W / 2 + lowLen / 2;
    for (const sx of [-1, 1]) {
      b.box(M.panel, lowLen, 1.0, 0.06, sx * lowX, 0.5, HZ - 0.03);
      b.box(M.teal, lowLen, 0.04, 0.08, sx * lowX, 1.02, HZ - 0.04);
    }

    // Потолок: рёбра и светящиеся панели.
    for (const z of [-5, -1.7, 1.7, 5]) b.box(M.metal, 2 * HX, 0.15, 0.3, 0, H - 0.1, z);
    for (const [x, z] of [[-5.5, -3.4], [5.5, -3.4], [-5.5, 3.4], [5.5, 3.4], [0, -1]]) {
      b.box(M.light, x === 0 ? 3.4 : 2.6, 0.05, 0.8, x, H - 0.03, z);
    }

    // Дверь выхода: рамка со светящимися кантами и створка (она — отдельный меш, двигается).
    b.box(M.teal, 0.08, DOOR_H, 0.06, -DOOR_W / 2 - 0.02, DOOR_H / 2, HZ - 0.03);
    b.box(M.teal, 0.08, DOOR_H, 0.06, DOOR_W / 2 + 0.02, DOOR_H / 2, HZ - 0.03);
    b.box(M.teal, DOOR_W + 0.16, 0.08, 0.06, 0, DOOR_H + 0.04, HZ - 0.03);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.04, DOOR_H, 0.14), M.metal);
    leaf.position.set(0, DOOR_H / 2, HZ + WALL / 2);
    this.group.add(leaf);
    this.exitDoor = new SlidingDoor(leaf, -DOOR_W);

    // ---- окна: яркое «небо» в рамах и пятна света на полу ----
    const windowAt = (wx: number, wz: number, ry: number, w = 2.8, h = 1.8, cy = 2.35): void => {
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      // локальная точка (ox, oz) от центра окна на стене → мир
      const at = (ox: number, oz: number): [number, number] => [wx + ox * c + oz * s, wz - ox * s + oz * c];
      const part = (mat: THREE.Material, pw: number, ph: number, pd: number, ox: number, oy: number, oz: number): void => {
        const [x, z] = at(ox, oz);
        b.box(mat, pw, ph, pd, x, oy, z, ry);
      };
      const [px, pz] = at(0, 0.03);
      b.add(new THREE.PlaneGeometry(w, h), M.window, px, cy, pz, ry);
      part(M.dark, w + 0.24, 0.12, 0.1, 0, cy + h / 2 + 0.06, 0.05);
      part(M.dark, w + 0.3, 0.1, 0.18, 0, cy - h / 2 - 0.05, 0.09);
      part(M.dark, 0.12, h, 0.1, -(w / 2 + 0.06), cy, 0.05);
      part(M.dark, 0.12, h, 0.1, w / 2 + 0.06, cy, 0.05);
      part(M.dark, 0.06, h, 0.06, 0, cy, 0.05);
      part(M.dark, w, 0.06, 0.06, 0, cy, 0.05);
      part(M.teal, w + 0.3, 0.02, 0.02, 0, cy - h / 2 - 0.11, 0.1);
      // пятно света на полу перед окном
      const [fx, fz] = at(0, 1.7);
      b.floorRect(M.patch, ry === 0 ? w + 0.8 : 3.4, ry === 0 ? 3.4 : w + 0.8, fx, 0.02, fz);
    };
    windowAt(-6.6, -HZ, 0);
    windowAt(6.6, -HZ, 0);
    for (const z of [-4.0, -0.5, 5.2]) {
      windowAt(-HX, z, Math.PI / 2);
      windowAt(HX, z, -Math.PI / 2);
    }

    // ---- вспомогательные «кирпичики» мебели ----
    const flask = (x: number, y: number, z: number, r: number, liquid: THREE.Material): void => {
      b.sphere(liquid, r, x, y + r, z);
      b.cyl(M.metal, r * 0.3, r * 0.3, r * 0.9, x, y + 2 * r + r * 0.3, z, 6);
    };
    const tubeRack = (x: number, y: number, z: number, n: number, seed: number): void => {
      b.box(M.dark, n * 0.1 + 0.08, 0.05, 0.14, x, y + 0.025, z);
      for (let i = 0; i < n; i++) {
        const tx = x + (i - (n - 1) / 2) * 0.1;
        b.cyl(LIQUID[(i + seed) % LIQUID.length], 0.028, 0.028, 0.2, tx, y + 0.15, z, 6);
      }
    };
    /** Стол: ножка-основание, столешница и светящаяся кромка под ней. Коллизия добавляется сразу. */
    const table = (cx: number, cz: number, w: number, d: number, h: number): void => {
      b.box(M.metal, w - 0.5, h - 0.1, d - 0.4, cx, (h - 0.1) / 2, cz);
      b.box(M.panel, w, 0.1, d, cx, h - 0.05, cz);
      b.box(M.teal, w - 0.2, 0.03, 0.03, cx, h - 0.13, cz + d / 2 - 0.03);
      b.box(M.teal, w - 0.2, 0.03, 0.03, cx, h - 0.13, cz - d / 2 + 0.03);
      b.box(M.teal, 0.03, 0.03, d - 0.2, cx + w / 2 - 0.03, h - 0.13, cz);
      b.box(M.teal, 0.03, 0.03, d - 0.2, cx - w / 2 + 0.03, h - 0.13, cz);
      boxes.push({ x: cx, z: cz, hw: w / 2, hd: d / 2 });
    };
    /** Монитор на подставке; face — куда смотрит экран. */
    const monitor = (x: number, z: number, y: number, face: 'z' | '+x' | '-x'): void => {
      b.box(M.dark, 0.1, 0.3, 0.1, x, y + 0.15, z);
      if (face === 'z') b.box(M.screen, 0.9, 0.55, 0.04, x, y + 0.55, z);
      else b.box(M.screen, 0.04, 0.55, 0.9, x, y + 0.55, z);
      if (face === 'z') b.box(M.cyan, 0.6, 0.04, 0.05, x, y + 0.6, z + 0.02);
      else b.box(M.cyan, 0.05, 0.04, 0.6, x + (face === '+x' ? 0.02 : -0.02), y + 0.6, z);
    };
    const desk = (cx: number, cz: number, w: number, d: number, face: 'z' | '+x' | '-x', seed: number): void => {
      table(cx, cz, w, d, 0.85);
      if (face === 'z') {
        monitor(cx - w * 0.2, cz - d * 0.2, 0.9, face);
        b.box(M.dark, 0.5, 0.02, 0.18, cx - w * 0.2, 0.9, cz + 0.2);
        flask(cx + w * 0.25, 0.9, cz - 0.1, 0.11, LIQUID[seed % 4]);
        flask(cx + w * 0.35, 0.9, cz + 0.12, 0.08, LIQUID[(seed + 1) % 4]);
        tubeRack(cx + w * 0.05, 0.9, cz + 0.3, 5, seed);
      } else {
        const sgn = face === '+x' ? 1 : -1;
        monitor(cx - sgn * w * 0.05, cz - d * 0.25, 0.9, face);
        flask(cx, 0.9, cz + d * 0.1, 0.1, LIQUID[seed % 4]);
        flask(cx, 0.9, cz + d * 0.3, 0.08, LIQUID[(seed + 2) % 4]);
        b.cyl(M.metal, 0.14, 0.16, 0.3, cx, 1.0, cz + d * 0.02, 10); // анализатор
        b.cyl(M.teal, 0.165, 0.165, 0.04, cx, 1.02, cz + d * 0.02, 10);
      }
    };
    /** Стеллаж у стены (задняя панель у z = cz − d/2) с контейнерами, колбами и пробирками. */
    const shelf = (cx: number, cz: number, w: number, d: number, h: number, seed: number): void => {
      b.box(M.metal, w, h, 0.05, cx, h / 2, cz - d / 2 + 0.025);
      for (const sx of [-1, 1]) {
        b.box(M.dark, 0.07, h, 0.07, cx + sx * (w / 2 - 0.035), h / 2, cz + d / 2 - 0.035);
        b.box(M.dark, 0.07, h, 0.07, cx + sx * (w / 2 - 0.035), h / 2, cz - d / 2 + 0.035);
      }
      b.box(M.teal, 0.04, h, 0.03, cx - w / 2 + 0.02, h / 2, cz + d / 2);
      b.box(M.teal, 0.04, h, 0.03, cx + w / 2 - 0.02, h / 2, cz + d / 2);
      const levels = [0.35, 0.95, 1.55, 2.15];
      for (let li = 0; li < levels.length; li++) {
        const y = levels[li];
        b.box(M.panel, w, 0.05, d, cx, y, cz);
        const count = Math.floor((w - 0.3) / 0.46);
        for (let i = 0; i < count; i++) {
          const x = cx - ((count - 1) * 0.46) / 2 + i * 0.46;
          const kind = (i + li + seed) % 3;
          if (kind === 0) {
            b.box(M.metal, 0.32, 0.3, 0.32, x, y + 0.175, cz);
            b.box(LIQUID[(i + li) % 4], 0.32, 0.03, 0.32, x, y + 0.34, cz);
          } else if (kind === 1) {
            flask(x, y + 0.025, cz, 0.12, LIQUID[(i + li + seed) % 4]);
          } else {
            tubeRack(x, y + 0.025, cz, 3, i + li);
          }
        }
      }
      boxes.push({ x: cx, z: cz, hw: w / 2, hd: d / 2 });
    };
    /** Колонна с образцом: стеклянная колба с подсвеченной жидкостью. */
    const tank = (x: number, z: number, liquid: THREE.Material): void => {
      b.cyl(M.metal, 0.5, 0.5, 0.2, x, 0.1, z, 10);
      b.cyl(liquid, 0.3, 0.3, 1.2, x, 0.85, z, 10);
      b.cyl(M.glass, 0.4, 0.4, 1.5, x, 0.95, z, 10);
      b.cyl(M.metal, 0.46, 0.46, 0.12, x, 1.76, z, 10);
      boxes.push({ x, z, hw: 0.45, hd: 0.45 });
    };
    const crystalCluster = (x: number, z: number, solid: boolean): void => {
      b.cyl(M.metal, 0.5, 0.58, 0.25, x, 0.125, z, 8);
      b.crystal(M.cyan, 0.28, 2.4, x, 0.9, z, 0);
      b.crystal(M.teal, 0.2, 2.0, x + 0.3, 0.65, z + 0.1, -0.35);
      b.crystal(M.cyan, 0.17, 1.9, x - 0.28, 0.6, z - 0.12, 0.4);
      if (solid) boxes.push({ x, z, hw: 0.55, hd: 0.55 });
    };
    const cable = (pts: [number, number, number][]): void => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      b.add(new THREE.TubeGeometry(curve, 12, 0.035, 5, false), M.dark, 0, 0, 0);
    };

    // ---- центральный исследовательский стол ----
    table(0, -1.0, 4.6, 1.7, 0.95);
    b.box(M.blue, 3.8, 0.02, 1.0, 0, 0.96, -1.0); // светящаяся панель столешницы
    b.box(M.dark, 0.5, 0.18, 0.3, -1.6, 1.05, -1.2);
    b.box(M.cyan, 0.5, 0.02, 0.3, -1.6, 1.15, -1.2);
    for (let i = 0; i < 4; i++) flask(-0.9 + i * 0.35, 0.96, -0.55, 0.1, LIQUID[i]);
    tubeRack(1.4, 0.96, -0.6, 6, 1);
    tubeRack(1.4, 0.96, -1.4, 6, 3);
    b.cyl(M.dark, 0.3, 0.38, 0.12, 0, 1.02, -1.0, 12); // подставка под парящий кристалл
    b.cyl(M.teal, 0.31, 0.31, 0.03, 0, 1.09, -1.0, 12);
    b.floorRect(M.patch, 6.8, 3.8, 0, 0.02, -1.0); // свечение под столом
    for (const sx of [-1, 1]) b.box(M.teal, 0.06, 0.012, 3.6, sx * 3.3, 0.012, -1.0);
    for (const sz of [-1, 1]) b.box(M.teal, 6.6, 0.012, 0.06, 0, 0.012, -1.0 + sz * 1.8);

    // ---- станция «Магазин компонентов» (западная стена) ----
    table(-8.9, 2.4, 1.2, 3.6, 1.0);
    const shopX = -8.9;
    const showcase: [number, THREE.Material][] = [[1.2, M.metal], [2.0, M.cyan], [2.8, M.amber], [3.6, M.panel]];
    for (const [z, mat] of showcase) {
      b.cyl(M.teal, 0.22, 0.22, 0.02, shopX + 0.1, 1.01, z, 10);
      if (mat === M.metal) { // корпус
        b.box(M.metal, 0.3, 0.2, 0.3, shopX + 0.1, 1.12, z);
        b.box(M.teal, 0.31, 0.03, 0.31, shopX + 0.1, 1.2, z);
      } else if (mat === M.cyan) { // ядро
        b.crystal(M.cyan, 0.13, 1.3, shopX + 0.1, 1.2, z);
      } else if (mat === M.amber) { // световой элемент
        b.cyl(M.amber, 0.09, 0.09, 0.24, shopX + 0.1, 1.15, z, 8);
      } else { // детали-соединители
        b.box(M.panel, 0.34, 0.07, 0.07, shopX + 0.1, 1.08, z);
        b.box(M.panel, 0.07, 0.07, 0.34, shopX + 0.1, 1.08, z);
        b.cyl(M.teal, 0.05, 0.05, 0.1, shopX + 0.1, 1.14, z, 6);
      }
    }
    b.box(M.dark, 0.08, 0.4, 0.5, shopX - 0.2, 1.2, 2.4); // терминал
    b.box(M.screen, 0.04, 0.4, 0.9, shopX - 0.16, 1.5, 2.4);
    b.box(M.cyan, 0.05, 0.04, 0.6, shopX - 0.14, 1.55, 2.4);
    for (const y of [1.65, 2.05]) { // полки с образцами за прилавком
      b.box(M.panel, 0.3, 0.05, 3.2, -HX + 0.15, y, 2.4);
      for (let i = 0; i < 7; i++) {
        const z = 0.95 + i * 0.5;
        b.box(M.metal, 0.22, 0.26, 0.3, -HX + 0.15, y + 0.155, z);
        b.box(LIQUID[(i + (y > 1.7 ? 1 : 0)) % 4], 0.23, 0.03, 0.31, -HX + 0.15, y + 0.3, z);
      }
    }
    for (const sz of [-1, 1]) b.box(M.teal, 1.6, 0.012, 0.06, -7.5, 0.012, 2.4 + sz * 1.7);
    for (const sx of [-1, 1]) b.box(M.teal, 0.06, 0.012, 3.4, -7.5 + sx * 0.8, 0.012, 2.4);

    // ---- станция «Сборка устройств» (восточная стена) ----
    table(8.8, 2.4, 1.6, 3.4, 0.95);
    b.cyl(M.dark, 0.7, 0.7, 0.06, 8.7, 0.98, 2.4, 16);
    b.cyl(M.teal, 0.62, 0.62, 0.03, 8.7, 1.02, 2.4, 16);
    b.cyl(M.metal, 0.2, 0.24, 0.3, 9.3, 1.1, 2.4, 8); // рука-манипулятор: основание, два звена, захват
    b.box(M.metal, 0.12, 0.8, 0.12, 9.2, 1.55, 2.4);
    b.add(new THREE.BoxGeometry(0.12, 0.7, 0.12), M.metal, 8.95, 1.95, 2.4, 0, 0, 1.0);
    b.box(M.teal, 0.14, 0.14, 0.14, 9.2, 1.15, 2.4);
    b.box(M.amber, 0.1, 0.1, 0.1, 8.62, 2.2, 2.4);
    b.add(new THREE.TorusGeometry(0.16, 0.025, 6, 16), M.cyan, 8.2, 1.2, 1.1, Math.PI / 2); // макет эхо-сканера
    b.sphere(M.cyan, 0.07, 8.2, 1.2, 1.1);
    b.cyl(M.metal, 0.14, 0.14, 0.06, 8.2, 1.0, 3.7, 8); // макет фонаря
    b.cyl(M.amber, 0.1, 0.1, 0.22, 8.2, 1.14, 3.7, 8);
    b.cyl(M.metal, 0.14, 0.14, 0.04, 8.2, 1.27, 3.7, 8);
    b.box(M.dark, 0.05, 1.1, 2.8, HX - 0.05, 2.35, 2.4); // схема на стене
    b.box(M.screen, 0.04, 0.95, 2.6, HX - 0.09, 2.35, 2.4);
    for (let i = 0; i < 5; i++) b.box(M.cyan, 0.05, 0.05, 0.3 + (i % 3) * 0.3, HX - 0.12, 2.0 + i * 0.16, 2.4 - 0.5 + (i % 2) * 0.5);
    for (const sz of [-1, 1]) b.box(M.teal, 1.6, 0.012, 0.06, 7.5, 0.012, 2.4 + sz * 1.7);
    for (const sx of [-1, 1]) b.box(M.teal, 0.06, 0.012, 3.4, 7.5 + sx * 0.8, 0.012, 2.4);

    // ---- рабочие столы ----
    desk(-6.6, -5.6, 2.6, 1.1, 'z', 0);
    desk(6.6, -5.6, 2.6, 1.1, 'z', 2);
    desk(-9.25, -4.0, 1.0, 2.4, '+x', 1);
    desk(9.25, -4.0, 1.0, 2.4, '-x', 3);

    // ---- стеллажи, образцы, кристаллы, ящики ----
    shelf(-2.2, -6.45, 3.0, 0.7, 2.6, 0);
    shelf(2.2, -6.45, 3.0, 0.7, 2.6, 1);
    tank(-4.3, -6.1, M.teal);
    tank(4.3, -6.1, M.cyan);
    crystalCluster(-9.1, -6.1, true);
    crystalCluster(9.1, -6.1, true);
    for (const sx of [-1, 1]) {
      b.box(M.crate, 1.2, 0.9, 1.2, sx * 9.0, 0.45, 5.9);
      b.box(M.metal, 1.24, 0.08, 1.24, sx * 9.0, 0.94, 5.9);
      b.box(M.crate, 0.7, 0.6, 0.7, sx * 9.1, 1.28, 5.9);
      b.box(M.teal, 1.22, 0.04, 1.22, sx * 9.0, 0.6, 5.9);
      boxes.push({ x: sx * 9.0, z: 5.9, hw: 0.62, hd: 0.62 });
    }

    // Большой экран над стеллажами и панели с индикаторами.
    b.box(M.dark, 3.4, 1.15, 0.06, 0, 3.2, -HZ + 0.04);
    b.box(M.screen, 3.2, 0.95, 0.04, 0, 3.2, -HZ + 0.08);
    for (let i = 0; i < 7; i++) b.box(M.cyan, 0.16, 0.2 + ((i * 5) % 4) * 0.12, 0.05, -1.2 + i * 0.4, 2.95 + (0.2 + ((i * 5) % 4) * 0.12) / 2 - 0.1, -HZ + 0.11);

    // ---- декоративные кабели ----
    cable([[-0.8, H - 0.1, -1.0], [-0.9, 3.0, -0.9], [-0.7, 1.6, -0.9], [-0.5, 1.0, -0.9]]);
    cable([[6.0, H - 0.1, 2.0], [6.9, 3.2, 2.2], [8.3, 2.0, 2.4], [8.5, 1.1, 2.4]]);
    cable([[-6.0, H - 0.1, 2.0], [-7.2, 3.4, 2.0], [-8.4, 2.4, 2.0], [-8.7, 1.1, 2.0]]);
    cable([[8.0, 0.03, 4.1], [7.0, 0.03, 4.8], [5.0, 0.03, 5.6], [3.0, 0.03, 6.4]]);
    cable([[-8.0, 0.03, 0.6], [-6.5, 0.03, -0.4], [-4.6, 0.03, -0.1], [-2.8, 0.03, -0.9]]);

    // ---- светящиеся дорожки от входа и отметки под будущие объекты ----
    for (const sx of [-1, 1]) b.box(M.teal, 0.08, 0.012, 3.2, sx * 0.9, 0.012, 4.6);
    for (const slot of FUTURE_SLOTS) if (!USED_SLOTS.has(slot.id)) b.floorRect(M.pad, SLOT_W, SLOT_D, slot.x, 0.015, slot.z);


    // ---- исследовательская зона (этап 8): вольер, стол, пульт, станции питания, фото, микроскоп, образцы ----
    {
      const cx = (PEN.x0 + PEN.x1) / 2;
      const cz = (PEN.z0 + PEN.z1) / 2;
      const lenX = PEN.x1 - PEN.x0;
      const lenZ = PEN.z1 - PEN.z0;
      const baseH = 0.45; // сплошной низ ограждения
      const glassTop = 1.75;
      const t = PEN_WALL;
      const glassH = glassTop - baseH;

      // пол вольера: мягкое свечение и контур
      b.floorRect(M.patch, lenX + 0.6, lenZ + 0.6, cx, 0.02, cz);
      b.box(M.teal, lenX, 0.012, 0.05, cx, 0.012, PEN.z0 + 0.25);
      b.box(M.teal, lenX, 0.012, 0.05, cx, 0.012, PEN.z1 - 0.25);
      b.box(M.teal, 0.05, 0.012, lenZ, PEN.x0 + 0.25, 0.012, cz);
      b.box(M.teal, 0.05, 0.012, lenZ, PEN.x1 - 0.25, 0.012, cz);

      // стороны ограждения: низ, стекло, верхний поручень (южная сторона с воротами посередине)
      const wallX = (x: number, z0: number, z1: number): void => { // вдоль оси Z
        const len = z1 - z0;
        const mz = (z0 + z1) / 2;
        b.box(M.panel, t, baseH, len, x, baseH / 2, mz);
        b.box(M.glass, t * 0.6, glassH, len, x, baseH + glassH / 2, mz);
        b.box(M.teal, t + 0.02, 0.05, len, x, glassTop, mz);
      };
      const wallZ = (z: number, x0: number, x1: number): void => { // вдоль оси X
        const len = x1 - x0;
        const mx = (x0 + x1) / 2;
        b.box(M.panel, len, baseH, t, mx, baseH / 2, z);
        b.box(M.glass, len, glassH, t * 0.6, mx, baseH + glassH / 2, z);
        b.box(M.teal, len, 0.05, t + 0.02, mx, glassTop, z);
      };
      wallZ(PEN.z0, PEN.x0, PEN.x1);
      wallZ(PEN.z1, PEN.x0, cx - 0.6);
      wallZ(PEN.z1, cx + 0.6, PEN.x1);
      wallX(PEN.x0, PEN.z0, PEN.z1);
      wallX(PEN.x1, PEN.z0, PEN.z1);
      // ворота (закрыты): рама и светящиеся канты
      b.box(M.dark, 1.2, 0.06, t + 0.04, cx, glassTop + 0.03, PEN.z1);
      b.box(M.teal, 0.05, glassTop, t + 0.04, cx - 0.6, glassTop / 2, PEN.z1);
      b.box(M.teal, 0.05, glassTop, t + 0.04, cx + 0.6, glassTop / 2, PEN.z1);
      b.box(M.metal, 1.14, baseH, t + 0.02, cx, baseH / 2, PEN.z1);
      b.box(M.glass, 1.14, glassH, t * 0.6, cx, baseH + glassH / 2, PEN.z1);
      // стойки по углам и через каждые ~1,4 м
      const post = (x: number, z: number): void => b.box(M.dark, 0.12, glassTop + 0.05, 0.12, x, (glassTop + 0.05) / 2, z);
      for (const x of [PEN.x0, PEN.x0 + lenX / 3, PEN.x0 + (2 * lenX) / 3, PEN.x1]) { post(x, PEN.z0); post(x, PEN.z1); }
      for (const z of [PEN.z0 + lenZ / 2]) { post(PEN.x0, z); post(PEN.x1, z); }

      // подстилка для отдыха и миска у станции питания
      b.cyl(M.teal, 0.84, 0.86, 0.03, REST_SPOT.x, 0.015, REST_SPOT.z, 14);
      b.cyl(M.crate, 0.78, 0.8, 0.1, REST_SPOT.x, 0.06, REST_SPOT.z, 14);
      b.cyl(M.metal, 0.2, 0.15, 0.1, BOWL.x, 0.05, BOWL.z, 10);
      b.cyl(M.cyan, 0.15, 0.15, 0.02, BOWL.x, 0.1, BOWL.z, 10);

      // карточка «Исследовательский стол» (слот creature_table): стол у южной стороны вольера
      table(-7.0, -0.9, 3.0, 0.9, 0.9);
      b.box(M.blue, 2.6, 0.02, 0.5, -7.0, 0.91, -0.95); // светящаяся панель
      monitor(-7.9, -0.9, 0.92, 'z');
      for (let i = 0; i < 9; i++) b.box(M.cyan, 0.02, i % 3 === 0 ? 0.08 : 0.04, 0.04, -8.0 + i * 0.25, 0.94, -1.25); // линейка у стекла
      b.box(M.dark, 0.5, 0.18, 0.3, -6.4, 1.0, -0.8); // сканер
      b.box(M.cyan, 0.5, 0.02, 0.3, -6.4, 1.1, -0.8);
      flask(-5.9, 0.92, -0.7, 0.09, M.teal);
      flask(-5.75, 0.92, -1.0, 0.07, M.amber);

      // пульт наблюдения у восточного конца стола
      b.box(M.metal, 0.6, 0.9, 0.6, -5.0, 0.45, -0.9);
      b.box(M.dark, 0.64, 0.08, 0.64, -5.0, 0.94, -0.9);
      b.box(M.screen, 0.5, 0.34, 0.04, -5.0, 1.2, -0.72);
      b.box(M.cyan, 0.34, 0.04, 0.05, -5.0, 1.25, -0.7);
      boxes.push({ x: -5.0, z: -0.9, hw: 0.3, hd: 0.3 });

      // станция питания (слот nutrition) у восточного ограждения: отсек, образцы, лоток в вольер
      b.box(M.metal, 0.5, 1.0, 0.9, -3.9, 0.5, BOWL.z);
      b.box(M.dark, 0.54, 0.08, 0.94, -3.9, 1.04, BOWL.z);
      b.box(M.screen, 0.04, 0.4, 0.6, -3.63, 0.75, BOWL.z);
      b.box(M.amber, 0.05, 0.05, 0.4, -3.62, 0.5, BOWL.z);
      for (let i = 0; i < 4; i++) b.cyl(LIQUID[i], 0.07, 0.07, 0.16, -3.9, 1.16, BOWL.z - 0.3 + i * 0.2, 8);
      b.box(M.metal, 0.3, 0.12, 0.4, -4.27, 0.78, BOWL.z); // лоток к вольеру
      b.box(M.teal, 0.14, 0.32, 0.5, PEN.x1, 0.82, BOWL.z);
      boxes.push({ x: -3.9, z: BOWL.z, hw: 0.25, hd: 0.45 });

      // эхо-анализатор у восточного ограждения (юг)
      b.box(M.metal, 0.5, 1.0, 0.8, -3.9, 0.5, -2.2);
      b.box(M.dark, 0.54, 0.08, 0.84, -3.9, 1.04, -2.2);
      b.cyl(M.teal, 0.2, 0.2, 0.03, -3.9, 1.1, -2.2, 12);
      b.sphere(M.cyan, 0.13, -3.9, 1.26, -2.2);
      b.box(M.screen, 0.04, 0.4, 0.55, -3.63, 0.75, -2.2);
      b.box(M.cyan, 0.05, 0.05, 0.3, -3.62, 0.5, -2.2);
      b.box(M.dark, 0.06, 0.1, 0.5, PEN.x1 - 0.1, 0.65, ANALYZER_POINT.z + 0.05); // датчик у стекла
      boxes.push({ x: -3.9, z: -2.2, hw: 0.25, hd: 0.4 });

      // фотоаналитическая станция (слот photo_lab)
      table(-4.6, 4.4, 2.0, 0.9, 0.9);
      monitor(-5.0, 4.55, 0.92, 'z');
      b.box(M.dark, 0.6, 0.04, 0.45, -4.2, 0.94, 4.35); // планшет для снимков
      b.box(M.screen, 0.52, 0.02, 0.38, -4.2, 0.97, 4.35);
      b.box(M.amber, 0.16, 0.02, 0.1, -4.2, 0.99, 4.35);
      flask(-3.7, 0.92, 4.5, 0.08, M.cyan);

      // микроскоп (слот microscope)
      table(4.6, 4.4, 2.0, 0.9, 0.9);
      b.box(M.dark, 0.4, 0.05, 0.3, 4.6, 0.93, 4.4);
      b.cyl(M.metal, 0.04, 0.05, 0.4, 4.7, 1.15, 4.5, 6);
      b.box(M.metal, 0.08, 0.08, 0.3, 4.62, 1.38, 4.4);
      b.cyl(M.cyan, 0.04, 0.05, 0.25, 4.5, 1.32, 4.3, 6);
      b.cyl(M.teal, 0.1, 0.1, 0.02, 4.55, 0.98, 4.4, 8);
      b.box(M.screen, 0.5, 0.34, 0.04, 5.2, 1.1, 4.55);
      flask(4.0, 0.92, 4.55, 0.08, M.amber);

      // хранилище образцов (слот samples): шкаф с контейнерами за стеклом
      b.box(M.metal, 1.4, 1.6, 0.6, 3.9, 0.8, -3.5);
      b.box(M.glass, 1.3, 1.2, 0.04, 3.9, 0.9, -3.17);
      for (const y of [0.45, 0.95, 1.4]) {
        b.box(M.panel, 1.3, 0.04, 0.5, 3.9, y, -3.5);
        for (let i = 0; i < 4; i++) b.cyl(LIQUID[(i + Math.round(y * 3)) % 4], 0.08, 0.08, 0.2, 3.9 - 0.45 + i * 0.3, y + 0.12, -3.5, 8);
      }
      b.box(M.teal, 1.42, 0.04, 0.04, 3.9, 1.62, -3.2);
      boxes.push({ x: 3.9, z: -3.5, hw: 0.7, hd: 0.3 });

      // ограждение вольера: игрок не заходит внутрь, существо не выходит
      boxes.push({ x: cx, z: PEN.z0, hw: lenX / 2 + 0.05, hd: t / 2 + 0.03 });
      boxes.push({ x: cx - lenX / 4 - 0.15, z: PEN.z1, hw: lenX / 4 - 0.15, hd: t / 2 + 0.03 });
      boxes.push({ x: cx + lenX / 4 + 0.15, z: PEN.z1, hw: lenX / 4 - 0.15, hd: t / 2 + 0.03 });
      boxes.push({ x: cx, z: PEN.z1, hw: 0.6, hd: t / 2 + 0.03 });
      boxes.push({ x: PEN.x0, z: cz, hw: t / 2 + 0.03, hd: lenZ / 2 });
      boxes.push({ x: PEN.x1, z: cz, hw: t / 2 + 0.03, hd: lenZ / 2 });
      // подвесы вывески
      for (const dx of [-1.2, 1.2]) b.box(M.dark, 0.03, 1.2, 0.03, cx + dx, 3.6, PEN.z1 - 0.1);

      // отметки на полу там, где стоит игрок у станции
      const mark = (x: number, z: number, w = 1.4, d = 0.9): void => {
        for (const sz of [-1, 1]) b.box(M.teal, w, 0.012, 0.05, x, 0.012, z + sz * (d / 2));
        for (const sx of [-1, 1]) b.box(M.teal, 0.05, 0.012, d, x + sx * (w / 2), 0.012, z);
      };
      mark(-7.4, 0.2, 1.8);
      mark(-5.0, 0.2);
      mark(-3.1, -3.5, 0.9, 1.1);
      mark(-3.1, -2.2, 0.9, 0.9);
      mark(-4.6, 3.3, 1.6);
      mark(4.6, 3.3, 1.6);
      mark(3.9, -2.5, 1.6);
    }

    b.build(this.group);

    // ---- вывески (по одной текстуре на каждую) ----
    const sign = (text: string, x: number, y: number, z: number, ry: number): void => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.7), signMaterial(text));
      m.position.set(x, y, z);
      m.rotation.y = ry;
      this.group.add(m);
    };
    sign('МАГАЗИН', -HX + 0.04, 3.4, 2.4, Math.PI / 2);
    sign('СБОРКА', HX - 0.04, 3.4, 2.4, -Math.PI / 2);
    sign('ВЫХОД', 0, DOOR_H + 0.7, HZ - 0.04, Math.PI);
    // Вывеска над вольером на двух тонких подвесах.
    sign('ИССЛЕДОВАНИЕ', (PEN.x0 + PEN.x1) / 2, 3.0, PEN.z1 - 0.1, 0);

    // ---- то, что двигается: парящий кристалл и два кольца ----
    this.crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0).scale(1, 1.7, 1), M.cyan);
    this.crystal.position.set(0, 2.0, -1.0);
    this.group.add(this.crystal);

    const ring = (r: number, x: number, y: number, z: number, tilt: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.025, 6, 32), M.teal);
      m.rotation.x = tilt;
      pivot.add(m);
      this.group.add(pivot);
      return pivot;
    };
    this.ringCentral = ring(0.85, 0, 1.7, -1.0, 1.2);
    this.ringBench = ring(0.45, 8.7, 1.6, 2.4, 1.1);

    this.stations = [
      { id: 'shop', label: 'Магазин компонентов', x: -7.5, z: 2.4, r: 2.1 },
      { id: 'craft', label: 'Сборка устройств', x: 7.5, z: 2.4, r: 2.1 },
      { id: 'exit', label: 'Выйти наружу', x: 0, z: HZ - 0.7, r: 1.4 },
      // исследовательская зона: точки, где стоит игрок (перед столом и пультом — южнее стекла вольера)
      { id: 'table', label: 'Исследовательский стол', x: -7.4, z: 0.2, r: 1.15 },
      { id: 'observe', label: 'Пульт наблюдения', x: -5.0, z: 0.2, r: 1.1 },
      { id: 'feeding', label: 'Станция питания', x: -3.1, z: BOWL.z, r: 1.2 },
      { id: 'analyzer', label: 'Эхо-анализатор', x: -3.1, z: -2.2, r: 1.0 },
      { id: 'photo', label: 'Фотоаналитическая станция', x: -4.6, z: 3.3, r: 1.3 },
      { id: 'microscope', label: 'Микроскоп', x: 4.6, z: 3.3, r: 1.3 },
      { id: 'samples', label: 'Хранилище образцов', x: 3.9, z: -2.5, r: 1.1 },
    ];
    this.area = { floorY: 0, ceilY: H, minX: -HX, maxX: HX, minZ: -HZ, maxZ: HZ, boxes };
    this.group.visible = false;
  }

  /** Ближайшая станция, у которой стоит игрок; null — рядом ничего. Без выделения памяти. */
  stationAt(x: number, z: number): Station | null {
    let best: Station | null = null;
    let bestD = Infinity;
    for (const s of this.stations) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r && d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  setExitOpen(open: boolean, instant = false): void {
    this.exitDoor.setOpen(open, instant);
  }

  /** Вызывать каждый кадр, пока игрок внутри. */
  update(dt: number, time: number): void {
    this.exitDoor.update(dt);
    this.crystal.rotation.y = time * 0.7;
    this.crystal.position.y = 2.0 + Math.sin(time * 1.4) * 0.08;
    this.ringCentral.rotation.y = time * 0.9;
    this.ringBench.rotation.y = -time * 1.2;
  }
}
