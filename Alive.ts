import * as THREE from 'three';
import { Forest, Collider } from './Forest';
import { heightAt } from './terrain';

/** Живой лес: ветер, светлячки, цветы, падающие листья. */
export function bringForestAlive(forest: Forest, ancient: readonly Collider[]) {
  const time = { value: 0 };
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);

  // Ветер: трава и кроны различаются по высоте своей геометрии
  const done = new Set<THREE.Material>();
  forest.group.traverse((o) => {
    if (!(o instanceof THREE.InstancedMesh)) return;
    o.geometry.computeBoundingBox();
    const box = o.geometry.boundingBox!;
    const grass = box.min.y > -0.05 && box.max.y < 1;
    const crown = box.min.y > 1.5;
    const mat = o.material as THREE.Material;
    if ((!grass && !crown) || done.has(mat)) return;
    done.add(mat);
    const bend = grass ? 'position.y * 0.18' : '(position.y - 1.5) * 0.025';
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = time;
      s.vertexShader = 'uniform float uTime;\n' + s.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
        float ph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
        float w = sin(uTime * 1.6 + ph) + 0.4 * sin(uTime * 3.1 + ph * 2.0);
        transformed.x += w * ${bend};
        transformed.z += w * 0.5 * ${bend};`);
    };
    mat.customProgramCacheKey = () => (grass ? 'wind-grass' : 'wind-crown');
    mat.needsUpdate = true;
  });

  // Светлячки у древних деревьев (близкие коллайдеры считаем одним деревом)
  const centers: Collider[] = [];
  for (const c of ancient) if (!centers.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < 9)) centers.push(c);
  const PER = 40;
  const pos = new Float32Array(centers.length * PER * 3);
  centers.forEach((c, i) => {
    for (let k = 0; k < PER; k++) {
      const a = rnd(0, 6.28), d = rnd(1.5, 7);
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
      pos.set([x, heightAt(x, z) + rnd(0.4, 4.5), z], (i * PER + k) * 3);
    }
  });
  const flyGeo = new THREE.BufferGeometry();
  flyGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const flies = new THREE.Points(flyGeo, new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uTime; varying float vGlow;
      void main() {
        float ph = position.x * 7.0 + position.z * 3.0;
        vec3 p = position + vec3(sin(uTime * 0.7 + ph), sin(uTime * 1.1 + ph * 1.7) * 0.5, cos(uTime * 0.6 + ph)) * 0.8;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vGlow = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 2.0 + ph * 5.0), 2.0);
        gl_PointSize = min(90.0 / -mv.z, 18.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vGlow;
      void main() {
        float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(0.85, 1.0, 0.45, a * vGlow);
      }`,
  }));
  flies.frustumCulled = false;

  // Цветы: полянками по 6 штук
  const FLOWERS = 360;
  const flowers = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.09).translate(0, 0.35, 0),
    new THREE.MeshLambertMaterial({ emissive: 0x222222 }), FLOWERS);
  const m = new THREE.Matrix4(), col = new THREE.Color();
  const palette = [0xffffff, 0xffd94a, 0xc79bff, 0x7fe0ff, 0xff9ec4];
  let cx = 0, cz = 0;
  for (let i = 0; i < FLOWERS; i++) {
    if (i % 6 === 0) { const a = rnd(0, 6.28), d = rnd(3, 60); cx = Math.cos(a) * d; cz = Math.sin(a) * d; }
    const x = cx + rnd(-1.2, 1.2), z = cz + rnd(-1.2, 1.2);
    flowers.setMatrixAt(i, m.makeTranslation(x, heightAt(x, z), z));
    flowers.setColorAt(i, col.set(palette[Math.floor(i / 6) % palette.length]));
  }

  // Падающие листья вокруг игрока
  const LEAVES = 60;
  const leaves = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.16, 0.1),
    new THREE.MeshLambertMaterial({ color: 0x9fbf4a, side: THREE.DoubleSide }), LEAVES);
  const seeds = Array.from({ length: LEAVES }, () => ({ x: rnd(-18, 18), z: rnd(-18, 18), t: Math.random(), v: rnd(0.05, 0.1) }));
  const d = new THREE.Object3D();
  const wrap = (v: number, c: number) => c + ((((v - c + 18) % 36) + 36) % 36) - 18;

  flowers.frustumCulled = leaves.frustumCulled = false;
  forest.group.add(flies, flowers, leaves);

  return (t: number, player: THREE.Vector3) => {
    time.value = t;
    seeds.forEach((s, i) => {
      const k = (s.t + t * s.v) % 1;
      const x = wrap(s.x + Math.sin(t + i) * 0.6, player.x), z = wrap(s.z, player.z);
      d.position.set(x, heightAt(x, z) + (1 - k) * 6, z);
      d.rotation.set(t * 1.5 + i, i, Math.sin(t * 2 + i));
      d.updateMatrix();
      leaves.setMatrixAt(i, d.matrix);
    });
    leaves.instanceMatrix.needsUpdate = true;
  };
}
