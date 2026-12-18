import * as THREE from 'three';
import { heightAt } from './terrain';
import type { Creature } from './Creature';

const PRINTS = 24; // сколько следов живёт одновременно
const PRINT_STEP = 0.8; // шаг между следами, м
const PRINT_LIFE = 30; // сколько секунд след держится
const FX_MAX = 20; // максимум частиц
const FX_RANGE = 40; // дальше этого расстояния до игрока частицы не считаем
const UP = new THREE.Vector3(0, 1, 0);

/** Мягкая точка для частиц — рисуется один раз при создании. */
function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
  }
  return new THREE.CanvasTexture(c);
}

/** След лапы: подушечка и три пальца, лежат в плоскости XZ, пальцы смотрят в +Z. */
function pawGeometry(): THREE.BufferGeometry {
  const parts: [number, number, number][] = [
    [0, -0.05, 0.11],
    [-0.11, 0.08, 0.055],
    [0, 0.13, 0.055],
    [0.11, 0.08, 0.055],
  ];
  const SEG = 6;
  const pos: number[] = [];
  for (const [cx, cz, r] of parts) {
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2;
      const a1 = ((i + 1) / SEG) * Math.PI * 2;
      // порядок вершин выбран так, чтобы лицевая сторона смотрела вверх
      pos.push(cx, 0, cz, cx + Math.cos(a1) * r, 0, cz + Math.sin(a1) * r, cx + Math.cos(a0) * r, 0, cz + Math.sin(a0) * r);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/**
 * Косвенные признаки существа для обычного восприятия:
 *  - светлые следы лап на земле (один InstancedMesh — один draw call);
 *  - несколько слабых частиц у самого существа (один Points — один draw call).
 * Всё создаётся один раз в конструкторе, в кадре только обновляются числа.
 */
export class Traces {
  readonly group = new THREE.Group();

  private readonly prints: THREE.InstancedMesh;
  private readonly printPos: THREE.Vector3[] = [];
  private readonly printQuat: THREE.Quaternion[] = [];
  private readonly printAge = new Float32Array(PRINTS).fill(-1); // -1 = слот свободен
  private next = 0;
  private alive = 0;
  private side = 1;
  private lastX = Infinity;
  private lastZ = Infinity;

  private readonly motes: THREE.Points;
  private readonly moteAttr: THREE.BufferAttribute;
  private readonly moteBuf = new Float32Array(FX_MAX * 3);
  private readonly phase = new Float32Array(FX_MAX);
  private moteCount = 14;

  // Временные объекты, чтобы не создавать новые каждый кадр.
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly qYaw = new THREE.Quaternion();
  private readonly qSlope = new THREE.Quaternion();

  constructor(private readonly creature: Creature) {
    // --- следы ---
    this.prints = new THREE.InstancedMesh(
      pawGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xa8f0ff,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      PRINTS,
    );
    this.prints.frustumCulled = false;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < PRINTS; i++) {
      this.printPos.push(new THREE.Vector3());
      this.printQuat.push(new THREE.Quaternion());
      this.prints.setMatrixAt(i, this.m); // пока следов нет — все нулевого размера
    }
    this.prints.instanceMatrix.needsUpdate = true;

    // --- частицы ---
    const geo = new THREE.BufferGeometry();
    this.moteAttr = new THREE.BufferAttribute(this.moteBuf, 3);
    geo.setAttribute('position', this.moteAttr);
    for (let i = 0; i < FX_MAX; i++) this.phase[i] = (i * 0.6180339) % 1; // ровное «случайное» распределение
    this.motes = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: dotTexture(),
        color: 0xe8ffff,
        size: 0.2,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      }),
    );
    this.motes.frustumCulled = false;
    this.motes.visible = false;
    this.setDensity(this.moteCount);

    this.group.add(this.prints, this.motes);
  }

  /** Сколько частиц показывать (зависит от качества графики). */
  setDensity(count: number): void {
    this.moteCount = Math.min(count, FX_MAX);
    this.motes.geometry.setDrawRange(0, this.moteCount);
  }

  /** other — включено ли Иное восприятие. time — секунды. */
  update(dt: number, time: number, other: boolean, player: THREE.Vector3): void {
    const c = this.creature;
    const p = c.group.position;

    // Существо в лаборатории: в лесу его нет, новых следов и частиц нет (старые следы остаются).
    if (c.inLab) {
      this.motes.visible = false;
      this.lastX = p.x;
      this.lastZ = p.z;
      return;
    }

    // Частицы видны только в обычном восприятии (в Ином и так виден сам зверь).
    const showMotes = !other && Math.hypot(p.x - player.x, p.z - player.z) < FX_RANGE;
    this.motes.visible = showMotes;
    if (showMotes) this.updateMotes(time, p);

    // Следы остаются всегда: это то, что существо оставляет в обычном мире.
    if (c.moving && Math.hypot(p.x - this.lastX, p.z - this.lastZ) >= PRINT_STEP) {
      this.placePrint(p, c.heading);
    }
    this.updatePrints(dt);
  }

  private updateMotes(time: number, c: THREE.Vector3): void {
    const a = this.moteBuf;
    for (let i = 0; i < this.moteCount; i++) {
      const ph = this.phase[i];
      const ang = ph * 40 + time * 0.5;
      const r = 0.4 + ph * 1.2;
      a[i * 3] = c.x + Math.cos(ang) * r;
      a[i * 3 + 1] = c.y + 0.9 + Math.sin(time * 0.6 + ph * 6.283) * 0.7;
      a[i * 3 + 2] = c.z + Math.sin(ang) * r;
    }
    this.moteAttr.needsUpdate = true;
  }

  private placePrint(p: THREE.Vector3, heading: number): void {
    const i = this.next;
    this.next = (i + 1) % PRINTS;
    if (this.printAge[i] < 0) this.alive++;
    this.printAge[i] = 0;

    // Лапы чередуются слева и справа от линии движения.
    const side = this.side;
    this.side = -side;
    const x = p.x + Math.cos(heading) * 0.12 * side;
    const z = p.z - Math.sin(heading) * 0.12 * side;
    this.printPos[i].set(x, heightAt(x, z) + 0.07, z);

    // Кладём след по наклону земли.
    const e = 0.4;
    this.n.set((heightAt(x - e, z) - heightAt(x + e, z)) / (2 * e), 1, (heightAt(x, z - e) - heightAt(x, z + e)) / (2 * e));
    this.n.normalize();
    this.qSlope.setFromUnitVectors(UP, this.n);
    this.qYaw.setFromAxisAngle(UP, heading);
    this.printQuat[i].multiplyQuaternions(this.qSlope, this.qYaw);

    this.lastX = p.x;
    this.lastZ = p.z;
  }

  /** След плавно проявляется и в конце жизни так же плавно уменьшается до нуля. */
  private updatePrints(dt: number): void {
    if (this.alive === 0) return;
    for (let i = 0; i < PRINTS; i++) {
      const age = this.printAge[i];
      if (age < 0) continue;
      const next = age + dt;
      let k = 0;
      if (next >= PRINT_LIFE) {
        this.printAge[i] = -1;
        this.alive--;
      } else {
        this.printAge[i] = next;
        k = Math.min(1, next / 0.5) * Math.min(1, (PRINT_LIFE - next) / 6);
      }
      this.m.compose(this.printPos[i], this.printQuat[i], this.s.setScalar(k));
      this.prints.setMatrixAt(i, this.m);
    }
    this.prints.instanceMatrix.needsUpdate = true;
  }
}
