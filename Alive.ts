import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Forest, Collider } from './Forest';
import { heightAt } from './terrain';

/** Живой лес: ветер, светлячки, цветы, падающие листья. */
export function bringForestAlive(forest: Forest, ancient: readonly Collider[], lab: { x: number; z: number }) {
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

  const inTree = (x: number, z: number) => ancient.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 0.6);

  // Кусты и грибы
  const scatter = (geo: THREE.BufferGeometry, color: number, glow: number, count: number, min: number, max: number) => {
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color, emissive: glow }), count);
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = rnd(0, 6.28), r = rnd(9, 70);
      o.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      o.position.y = heightAt(o.position.x, o.position.z);
      o.scale.setScalar(rnd(min, max));
      if (Math.hypot(o.position.x - lab.x, o.position.z - lab.z) < 16 || inTree(o.position.x, o.position.z)) o.scale.setScalar(0);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    mesh.frustumCulled = false;
    forest.group.add(mesh);
  };
  scatter(new THREE.IcosahedronGeometry(0.6, 0).scale(1, 0.7, 1).translate(0, 0.25, 0), 0x3f7a45, 0, 110, 0.6, 1.3);
  const cap = new THREE.SphereGeometry(0.16, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.16, 0);
  const stem = new THREE.CylinderGeometry(0.04, 0.06, 0.18, 5).translate(0, 0.09, 0);
  scatter(mergeGeometries([stem, cap])!, 0xd9664a, 0x331008, 90, 0.7, 1.4);

  // Туман: мягкие пятна между деревьями
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const mist = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), color: 0xbfd8d0, opacity: 0.13, transparent: true, depthWrite: false });
  for (let i = 0; i < 24; i++) {
    const a = rnd(0, 6.28), r = rnd(14, 65), s = new THREE.Sprite(mist);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    s.position.set(x, heightAt(x, z) + 1, z);
    s.scale.set(rnd(9, 16), rnd(2.5, 4), 1);
    forest.group.add(s);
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
    if (!forest.group.visible) return; // в лаборатории лес не обновляем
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
