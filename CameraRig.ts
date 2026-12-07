import * as THREE from 'three';
import { heightAt } from './terrain';
import type { Input } from './Input';

const { clamp } = THREE.MathUtils;

/** Камера от третьего лица: вращение перетаскиванием, мягкое следование, не уходит под землю. */
export class CameraRig {
  yaw = 0;
  private pitch = 0.45;
  private distance = 6.5;
  private readonly target = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  update(dt: number, focus: THREE.Vector3, input: Input): void {
    this.yaw -= input.lookDX * 0.005;
    this.pitch = clamp(this.pitch + input.lookDY * 0.005, 0.08, 1.35);
    this.distance = clamp(this.distance + input.zoom * 0.005, 3.5, 11);
    input.lookDX = 0;
    input.lookDY = 0;
    input.zoom = 0;

    this.target.set(focus.x, focus.y + 1.5, focus.z);
    const cp = Math.cos(this.pitch);
    this.desired.set(
      this.target.x + Math.sin(this.yaw) * cp * this.distance,
      this.target.y + Math.sin(this.pitch) * this.distance,
      this.target.z + Math.cos(this.yaw) * cp * this.distance,
    );
    const minY = heightAt(this.desired.x, this.desired.z) + 0.6;
    if (this.desired.y < minY) this.desired.y = minY;

    this.camera.position.lerp(this.desired, 1 - Math.exp(-18 * dt));
    this.camera.lookAt(this.target);
  }
}
