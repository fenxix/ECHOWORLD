import * as THREE from 'three';
import { heightAt } from './terrain';
import type { PerceptionMode } from './Perception';
import type { Resources } from './Resources';
import type { ResourceSpot } from './ResourceSpawn';
import type { Creature } from './Creature';
import { resourceDef } from './ResourceTypes';

const DURATION = 15; // сколько секунд работает, с
const COOLDOWN = 10; // пауза после работы, с
const RADIUS = 16; // дальность, м
const REFRESH = 0.3; // как часто пересчитываем метки, с
const FADE = 2; // последние секунды метки гаснут
const MAX_MARKS = 12; // ресурсов в мире 25, но скрытых и необычных рядом — единицы
const SNAP = 3; // след существа показывается лишь приблизительно: позиция округляется до сетки, м
const PULSE_TIME = 0.9; // длительность волны при запуске, с

export type ScanUse = 'started' | 'active' | 'cooldown';
type State = 'idle' | 'active' | 'cooldown';

/**
 * Эхо-сканер. На 15 секунд показывает в радиусе 16 м то, что обычным взглядом не видно:
 *  - слабые метки на скрытых необычных ресурсах (эхо-кристаллы и светогрибы в Обычном восприятии);
 *  - приблизительный «эхо-след» существа — кольцо на земле, а не само существо.
 * Всего один InstancedMesh с метками, одно кольцо следа и одна волна; всё создаётся один раз.
 * Метки пересчитываются 3 раза в секунду, в кадре меняется только прозрачность.
 */
export class EchoScanner {
  readonly group = new THREE.Group();
  /** Сколько необычных находок показано при последнем сканировании. */
  found = 0;

  private state: State = 'idle';
  private timer = 0;
  private refreshT = 0;
  private mode: PerceptionMode = 'normal';
  private pulseT = -1;
  private px = 0;
  private pz = 0;
  private count = 0;

  private readonly marks: THREE.InstancedMesh;
  private readonly marksMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
  private readonly trace: THREE.Mesh;
  private readonly traceMat = new THREE.MeshBasicMaterial({
    color: 0xb48cff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
  });
  private readonly pulse: THREE.Mesh;
  private readonly pulseMat = new THREE.MeshBasicMaterial({
    color: 0x8ffcff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
  });

  // Временные объекты, чтобы не создавать новые при каждом сканировании.
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly col = new THREE.Color();
  private readonly onSpot = (spot: ResourceSpot): void => this.addMark(spot);

  constructor(private readonly resources: Resources, private readonly creature: Creature) {
    this.marks = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.2, 0).scale(1, 1.7, 1), this.marksMat, MAX_MARKS,
    );
    this.marks.setColorAt(0, this.col.set(0xffffff)); // выделяет instanceColor
    this.marks.frustumCulled = false;
    this.marks.count = 0;
    this.marks.visible = false;

    this.trace = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.35, 24).rotateX(-Math.PI / 2), this.traceMat);
    this.trace.visible = false;
    this.pulse = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 40).rotateX(-Math.PI / 2), this.pulseMat);
    this.pulse.visible = false;
    this.group.add(this.marks, this.trace, this.pulse);
  }

  get active(): boolean {
    return this.state === 'active';
  }

  get canUse(): boolean {
    return this.state === 'idle';
  }

  /** Меняется при смене состояния и раз в секунду; по нему игра понимает, когда обновить подпись. */
  get tickKey(): number {
    if (this.state === 'idle') return 0;
    return (this.state === 'active' ? 1000 : 2000) + Math.ceil(this.timer);
  }

  get label(): string {
    if (this.state === 'active') return 'Работает: ' + Math.ceil(this.timer) + ' с';
    if (this.state === 'cooldown') return 'Перезарядка: ' + Math.ceil(this.timer) + ' с';
    return 'Готов к работе';
  }

  /** Запуск. Первое сканирование делается сразу, чтобы игрок увидел результат без задержки. */
  use(player: THREE.Vector3, mode: PerceptionMode): ScanUse {
    if (this.state === 'active') return 'active';
    if (this.state === 'cooldown') return 'cooldown';
    this.state = 'active';
    this.timer = DURATION;
    this.mode = mode;
    this.scan(player.x, player.z);
    this.px = player.x;
    this.pz = player.z;
    this.pulseT = 0;
    this.pulse.position.set(player.x, heightAt(player.x, player.z) + 0.15, player.z);
    this.pulse.visible = true;
    this.refreshT = REFRESH;
    return 'started';
  }

  /** Смена восприятия: что скрыто, а что видно, поменялось — пересчитать на ближайшем кадре. */
  setMode(mode: PerceptionMode): void {
    this.mode = mode;
    this.refreshT = 0;
  }

  /** Что-то в мире изменилось (ресурс подобран) — пересчитать на ближайшем кадре. */
  refresh(): void {
    this.refreshT = 0;
  }

  /** Вызывать каждый кадр. Пока сканер не работает и не перезаряжается, ничего не делает. */
  update(dt: number, time: number, player: THREE.Vector3): void {
    if (this.state === 'idle') return;
    this.timer -= dt;

    if (this.state === 'active') {
      this.px = player.x;
      this.pz = player.z;
      this.refreshT -= dt;
      if (this.refreshT <= 0) {
        this.refreshT = REFRESH;
        this.scan(this.px, this.pz);
      }
      const fade = Math.min(1, Math.max(0, this.timer / FADE));
      const pulse = 0.7 + 0.3 * Math.sin(time * 5);
      this.marksMat.opacity = 0.75 * fade * pulse;
      this.traceMat.opacity = 0.6 * fade * pulse;
      if (this.pulseT >= 0) this.updatePulse(dt);
      if (this.timer <= 0) this.finish();
    } else if (this.timer <= 0) {
      this.state = 'idle';
      this.timer = 0;
    }
  }

  /** Находит скрытые необычные ресурсы и след существа в радиусе. Без выделения памяти. */
  private scan(x: number, z: number): void {
    this.count = 0;
    this.resources.forEachAvailable(x, z, RADIUS, this.onSpot);
    this.marks.count = this.count;
    this.marks.visible = this.count > 0;
    this.marks.instanceMatrix.needsUpdate = true;
    if (this.marks.instanceColor) this.marks.instanceColor.needsUpdate = true;

    // След существа: только в Обычном восприятии (в Ином зверь и так виден) и только приблизительно.
    const c = this.creature.group.position;
    const traceNear = this.mode === 'normal' && !this.creature.inLab && Math.hypot(c.x - x, c.z - z) < RADIUS;
    this.trace.visible = traceNear;
    if (traceNear) {
      const sx = Math.round(c.x / SNAP) * SNAP;
      const sz = Math.round(c.z / SNAP) * SNAP;
      this.trace.position.set(sx, heightAt(sx, sz) + 0.12, sz);
    }
    this.found = this.count + (traceNear ? 1 : 0);
  }

  /** Метка ставится только на то, что необычно и сейчас скрыто: редкие ресурсы чужого восприятия. */
  private addMark(spot: ResourceSpot): void {
    const def = resourceDef(spot.type);
    if (def.rarity === 'common' || def.perception === this.mode || this.count >= MAX_MARKS) return;
    this.p.set(spot.x, heightAt(spot.x, spot.z) + 1.0, spot.z);
    this.marks.setMatrixAt(this.count, this.m.compose(this.p, this.q, this.s));
    this.marks.setColorAt(this.count, this.col.set(spot.type === 'glowshroom' ? 0x66ffcc : 0x8ffcff));
    this.count++;
  }

  private updatePulse(dt: number): void {
    this.pulseT += dt / PULSE_TIME;
    if (this.pulseT >= 1) {
      this.pulseT = -1;
      this.pulse.visible = false;
      this.pulseMat.opacity = 0;
      return;
    }
    const k = 1 - (1 - this.pulseT) * (1 - this.pulseT); // быстро в начале, замедляется к краю
    this.pulse.scale.setScalar(1 + k * RADIUS);
    this.pulseMat.opacity = 0.55 * (1 - this.pulseT);
  }

  private finish(): void {
    this.state = 'cooldown';
    this.timer = COOLDOWN;
    this.marks.visible = false;
    this.marks.count = 0;
    this.trace.visible = false;
    this.pulse.visible = false;
    this.pulseT = -1;
    this.found = 0;
  }
}
