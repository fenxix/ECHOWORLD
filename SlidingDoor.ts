import type * as THREE from 'three';

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * Створка, которая уезжает вбок внутрь стены. Двигается только пока открывается или закрывается;
 * в покое update() ничего не делает. Створка тоньше стены, поэтому в открытом виде она спрятана в ней.
 */
export class SlidingDoor {
  private t = 0; // 0 — закрыта, 1 — открыта
  private goal = 0;
  private readonly closedX: number;

  /** slide — на сколько метров створка уезжает по локальной оси X; time — длительность, с. */
  constructor(private readonly mesh: THREE.Object3D, private readonly slide: number, private readonly time = 0.3) {
    this.closedX = mesh.position.x;
  }

  get isOpen(): boolean {
    return this.goal === 1;
  }

  /** instant — без анимации (когда дверь не видна). */
  setOpen(open: boolean, instant = false): void {
    this.goal = open ? 1 : 0;
    if (instant) {
      this.t = this.goal;
      this.apply();
    }
  }

  update(dt: number): void {
    if (this.t === this.goal) return;
    const step = dt / this.time;
    this.t = this.t < this.goal ? Math.min(this.goal, this.t + step) : Math.max(this.goal, this.t - step);
    this.apply();
  }

  private apply(): void {
    this.mesh.position.x = this.closedX + this.slide * smooth(this.t);
  }
}
