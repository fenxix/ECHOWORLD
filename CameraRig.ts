import * as THREE from 'three';
import { heightAt } from './terrain';
import { settings } from './settings';
import type { Input } from './Input';

const { clamp } = THREE.MathUtils;

/** Границы помещения для камеры: внутри комнаты она не выходит за стены, пол и потолок. */
export interface CameraBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilY: number;
}

const BOUNDS_MARGIN = 0.3; // отступ камеры от стен, м
const INDOOR_MAX_DISTANCE = 7; // в комнате камера не отъезжает дальше

/** Камера от третьего лица: вращение перетаскиванием, мягкое следование, не уходит под землю. */
export class CameraRig {
  yaw = 0;
  private pitch = 0.45;
  private distance = 6.5;
  private readonly target = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private bounds: CameraBounds | null = null;

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  /** Внутри помещения — его границы; снаружи — null (камера свободна, как раньше). */
  setBounds(bounds: CameraBounds | null): void {
    this.bounds = bounds;
  }

  update(dt: number, focus: THREE.Vector3, input: Input): void {
    this.yaw -= input.lookDX * 0.00005 * settings.sensitivity;
    this.pitch = clamp(this.pitch + input.lookDY * 0.00005 * settings.sensitivity, 0.08, 1.35);
    this.distance = clamp(this.distance + input.zoom * 0.005, 3.5, 11);
    input.lookDX = 0;
    input.lookDY = 0;
    input.zoom = 0;

    this.target.set(focus.x, focus.y + 1.5, focus.z);
    const cp = Math.cos(this.pitch);
    const dist = this.bounds ? Math.min(this.distance, INDOOR_MAX_DISTANCE) : this.distance;
    this.desired.set(
      this.target.x + Math.sin(this.yaw) * cp * dist,
      this.target.y + Math.sin(this.pitch) * dist,
      this.target.z + Math.cos(this.yaw) * cp * dist,
    );
    const b = this.bounds;
    if (b) {
      // В комнате: камера остаётся внутри стен и под потолком (у стены она просто поднимается над игроком).
      this.desired.x = clamp(this.desired.x, b.minX + BOUNDS_MARGIN, b.maxX - BOUNDS_MARGIN);
      this.desired.z = clamp(this.desired.z, b.minZ + BOUNDS_MARGIN, b.maxZ - BOUNDS_MARGIN);
      this.desired.y = clamp(this.desired.y, b.floorY + 0.6, b.ceilY - 0.3);
    } else {
      const minY = heightAt(this.desired.x, this.desired.z) + 0.6;
      if (this.desired.y < minY) this.desired.y = minY;
    }

    this.camera.position.lerp(this.desired, 1 - Math.exp(-18 * dt));
    this.camera.lookAt(this.target);
  }
}
