import * as THREE from 'three';

export const WORLD_SIZE = 260;

/** Высота земли в точке. Дёшево считается, используется и для рельефа, и для персонажа. */
export function heightAt(x: number, z: number): number {
  return (
    Math.sin(x * 0.08) * Math.cos(z * 0.07) * 2.2 +
    Math.sin(x * 0.21 + z * 0.17) * 0.6 +
    Math.cos(z * 0.33 - x * 0.12) * 0.35
  );
}

/** Рельеф: плоская сетка с вершинными цветами, граненое освещение. */
export function createTerrain(): THREE.Mesh {
  const base = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 96, 96);
  base.rotateX(-Math.PI / 2);
  const geo = base.toNonIndexed();
  base.dispose();

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const low = new THREE.Color(0x2c4a2a);
  const high = new THREE.Color(0x6f9a4a);
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    c.lerpColors(low, high, THREE.MathUtils.clamp((h + 2.5) / 5, 0, 1));
    const jitter = 1 + (Math.sin(x * 12.9898 + z * 78.233) * 43758.5453 % 1) * 0.08;
    colors[i * 3] = c.r * jitter;
    colors[i * 3 + 1] = c.g * jitter;
    colors[i * 3 + 2] = c.b * jitter;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
}
