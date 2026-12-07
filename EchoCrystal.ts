import * as THREE from 'three';
import { heightAt } from './terrain';
import { OTHER_LAYER } from './Perception';

/** Тестовый объект: виден только в Ином восприятии (слой OTHER_LAYER). */
export class EchoCrystal {
  readonly group = new THREE.Group();
  private readonly crystal: THREE.Mesh;
  private readonly orbs: THREE.Mesh[] = [];

  constructor(x: number, z: number) {
    this.group.position.set(x, heightAt(x, z), z);

    this.crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.6, 0).scale(1, 1.8, 1),
      new THREE.MeshBasicMaterial({ color: 0x8ffcff }),
    );
    this.crystal.position.y = 1.6;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.4, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xb48cff, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false,
      }),
    );
    ring.position.y = 0.2;

    const orbGeo = new THREE.SphereGeometry(0.1, 8, 6);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (let i = 0; i < 5; i++) {
      const orb = new THREE.Mesh(orbGeo, orbMat);
      this.orbs.push(orb);
      this.group.add(orb);
    }

    this.group.add(this.crystal, ring);
    this.group.traverse((o) => o.layers.set(OTHER_LAYER));
  }

  /** Вызывать только пока объект виден. time — секунды. */
  update(time: number): void {
    this.crystal.rotation.y = time * 0.9;
    this.crystal.position.y = 1.6 + Math.sin(time * 1.6) * 0.15;
    this.orbs.forEach((orb, i) => {
      const a = time * 1.2 + (i * Math.PI * 2) / this.orbs.length;
      orb.position.set(Math.cos(a) * 1.2, 1.2 + Math.sin(time * 2 + i) * 0.3, Math.sin(a) * 1.2);
    });
  }
}
