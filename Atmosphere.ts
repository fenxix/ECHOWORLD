import * as THREE from 'three';
import type { Forest } from './Forest';
import { heightAt } from './terrain';

type Level = 'low' | 'medium' | 'high';
const LEVELS = {
  low: { detail: 0, shafts: 8, mist: 0, dust: 50, shadow: 0 },
  medium: { detail: 1, shafts: 24, mist: 14, dust: 220, shadow: 512 },
  high: { detail: 1, shafts: 44, mist: 28, dust: 480, shadow: 1024 },
};
const SUN = new THREE.Vector3(30, 50, 20);
const SPAN = 22; // половина стороны области теней вокруг игрока, м

const rnd = (n: number): number => Math.abs(Math.sin(n * 127.1) * 43758.5453) % 1;

const NOISE = `
float aHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float aNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(aHash(i), aHash(i+vec2(1,0)), f.x), mix(aHash(i+vec2(0,1)), aHash(i+vec2(1,1)), f.x), f.y); }`;

// Лучи и клочья тумана: плоскости, развёрнутые к камере вдоль своей оси. Всё считается на видеокарте.
const CARD_VS = `
uniform vec3 uAxis;
varying vec2 vUv; varying float vSeed; varying float vFade; varying float vToSun;
void main(){
  vec3 c = instanceMatrix[3].xyz;
  float w = length(instanceMatrix[0].xyz), h = length(instanceMatrix[1].xyz);
  vec3 view = cameraPosition - c;
  vec3 side = normalize(cross(uAxis, view));
  vec3 p = c + side * position.x * w + uAxis * position.y * h;
  float d = length(view.xz);
  vFade = smoothstep(3.0, 10.0, d) * (1.0 - smoothstep(30.0, 52.0, d));
  vToSun = max(0.0, dot(normalize(-view.xz), normalize(vec2(30.0, 20.0))));
  vUv = uv; vSeed = fract(c.x * 0.137 + c.z * 0.071);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const CARD_FS = `
uniform float uTime, uOther, uRay, uStrength; uniform vec3 uA, uB;
varying vec2 vUv; varying float vSeed; varying float vFade; varying float vToSun;
${NOISE}
void main(){
  float x = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float y = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float n = aNoise(vec2(vUv.x * mix(3.0, 7.0, uRay) + vSeed * 40.0, vUv.y * mix(3.0, 0.6, uRay) + uTime * 0.05));
  float a = x * x * y * (0.35 + 0.65 * n) * vFade * uStrength * (0.4 + 0.6 * vSeed);
  a *= mix(1.0, 0.55 + 0.9 * vToSun, uRay); // лучи ярче, когда смотришь в сторону солнца
  gl_FragColor = vec4(mix(uA, uB, uOther), a);
  #include <colorspace_fragment>
}`;

const DUST_VS = `
uniform float uTime, uOther; attribute float aSeed; varying float vA;
void main(){
  float t = uTime * mix(0.25, 0.14, uOther) + aSeed * 40.0;
  vec3 p = position + vec3(sin(t), sin(t * 0.7) * 0.8, cos(t * 0.9)) * 0.5;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  vA = smoothstep(1.0, 3.0, d) * (1.0 - smoothstep(18.0, 34.0, d)) * (0.35 + 0.65 * aSeed);
  vA *= 1.0 + uOther * 0.4 * sin(t * 3.0);
  gl_PointSize = min(9.0, mix(26.0, 55.0, uOther) * (0.5 + aSeed) / max(d, 1.0));
  gl_Position = projectionMatrix * mv;
}`;
const DUST_FS = `
uniform float uOther; uniform vec3 uA, uB; varying float vA;
void main(){
  float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)) * vA;
  gl_FragColor = vec4(mix(uA, uB, uOther), a * 0.8);
  #include <colorspace_fragment>
}`;

/** Атмосфера внешнего леса: лучи, туман, частицы, тени и лёгкие добавки к материалам. Одна сцена на оба восприятия. */
export class Atmosphere {
  readonly group = new THREE.Group();
  private readonly u = {
    uTime: { value: 0 },
    uOther: { value: 0 },
    uDetail: { value: 1 },
    uGlow: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
  };
  private readonly shafts: THREE.InstancedMesh;
  private readonly mist: THREE.InstancedMesh;
  private readonly dust: THREE.Points;
  private readonly ancient: THREE.Mesh[] = [];
  private readonly big: THREE.Mesh[] = []; // тени только на «Высоком»
  private readonly materials = new Set<THREE.Material>();
  private shadow = -1;

  constructor(forest: Forest, private readonly sun: THREE.DirectionalLight) {
    forest.group.children.forEach((o, i) => {
      const mesh = o as THREE.Mesh;
      const mat = mesh.material as THREE.Material;
      if (!mesh.isMesh || !(mat as THREE.MeshLambertMaterial).isMeshLambertMaterial) return;
      const grass = mesh === (forest.grass as THREE.Object3D);
      this.patch(mat, grass);
      mesh.receiveShadow = !grass;
      if (i === 0 || grass) return; // 0 — рельеф
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) this.big.push(mesh);
      else this.ancient.push(mesh);
    });
    this.ancient.slice(0, 3).forEach((m, i) => this.u.uGlow.value[i].copy(m.position));

    // Лучи: у части крупных деревьев и у древних, с разными размерами и яркостью.
    const spots = [
      ...this.ancient.map((m) => ({ x: m.position.x, z: m.position.z })),
      ...forest.trees.filter((t) => t.big).sort((a, b) => rnd(a.x + a.z * 3) - rnd(b.x + b.z * 3)),
    ];
    const card = new THREE.PlaneGeometry(1, 1);
    const axis = SUN.clone().normalize();
    this.shafts = this.cards(card, spots, LEVELS.high.shafts, axis, 1, THREE.AdditiveBlending, 0xffe2a0, 0x55c8e0, (s, i) => {
      const h = 9 + rnd(i) * 6;
      return [s.x + 1.2 + rnd(i + 7) * 2, heightAt(s.x, s.z) + h * 0.38, s.z + 0.8 + rnd(i + 3) * 2, 1 + rnd(i + 5) * 2.4, h];
    });
    this.mist = this.cards(card, spots.slice(5), LEVELS.high.mist, new THREE.Vector3(0, 1, 0), 0, THREE.NormalBlending, 0xb9d3c4, 0x2f7884, (s, i) => {
      const x = s.x + (rnd(i + 11) - 0.5) * 8, z = s.z + (rnd(i + 13) - 0.5) * 8;
      return [x, heightAt(x, z) + 0.7, z, 7 + rnd(i) * 7, 1.6 + rnd(i + 2) * 1.6];
    });

    // Частицы: пыль в лучах и огоньки возле деревьев.
    const n = LEVELS.high.dust;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = spots[i % Math.min(spots.length, 30)] ?? { x: 0, z: 0 };
      const x = s.x + 0.8 + rnd(i + 21) * 3, z = s.z + 0.5 + rnd(i + 37) * 3;
      pos.set([x, heightAt(x, z) + 0.4 + rnd(i + 53) * 3.5, z], i * 3);
      seed[i] = rnd(i + 71);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.dust = new THREE.Points(geo, this.material(DUST_VS, DUST_FS, THREE.AdditiveBlending, 0xffedc0, 0x6ff0e8));
    this.dust.frustumCulled = false;
    this.group.add(this.shafts, this.mist, this.dust);
  }

  private material(vs: string, fs: string, blending: THREE.Blending, a: number, b: number, extra: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: vs,
      fragmentShader: fs,
      uniforms: { uTime: this.u.uTime, uOther: this.u.uOther, uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, ...extra },
      transparent: true,
      depthWrite: false,
      blending,
    });
  }

  private cards(
    geo: THREE.BufferGeometry, spots: { x: number; z: number }[], max: number, axis: THREE.Vector3, ray: number,
    blending: THREE.Blending, a: number, b: number, place: (s: { x: number; z: number }, i: number) => number[],
  ): THREE.InstancedMesh {
    const mat = this.material(CARD_VS, CARD_FS, blending, a, b, {
      uAxis: { value: axis }, uRay: { value: ray }, uStrength: { value: ray ? 0.3 : 0.38 },
    });
    mat.side = THREE.DoubleSide;
    const n = Math.min(max, spots.length);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const [x, y, z, w, h] = place(spots[i], i);
      mesh.setMatrixAt(i, m.makeScale(w, h, 1).setPosition(x, y, z));
    }
    mesh.userData.max = n;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Добавки к Lambert-материалам леса: пятна света, оттенки поверхности, слоистый туман, свечение Иного. */
  private patch(mat: THREE.Material, grass: boolean): void {
    this.materials.add(mat);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.u, { uGrass: { value: grass ? 1 : 0 } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAW;')
        .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 aw = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    aw = instanceMatrix * aw;
  #endif
  vAW = (modelMatrix * aw).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform float uTime, uOther, uDetail, uGrass; uniform vec3 uGlow[3];
varying vec3 vAW;
${NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
  if (uDetail > 0.5) {
    float grain = aNoise(vAW.xz * 2.3 + vAW.y * 1.7);
    diffuseColor.rgb *= 0.86 + 0.28 * grain;
    float sunSpot = smoothstep(0.42, 0.78, aNoise(vAW.xz * 0.23 + vec2(sin(uTime * 0.2), 0.0) * 0.15));
    diffuseColor.rgb *= mix(vec3(0.82, 0.86, 0.9), vec3(1.28, 1.18, 0.95), sunSpot * (1.0 - uOther));
  }`)
        .replace('#include <opaque_fragment>', `
  float near = 0.0;
  for (int i = 0; i < 3; i++) near += 1.0 - smoothstep(2.0, 11.0, distance(vAW.xz, uGlow[i].xz));
  outgoingLight += uOther * near * diffuseColor.rgb * vec3(0.1, 0.9, 1.0) * 0.7;
  float bud = step(0.93, aHash(floor(vAW.xz * 0.7)));
  outgoingLight += uOther * uGrass * bud * vec3(0.02, 0.22, 0.2) * (0.8 + 0.2 * sin(uTime + vAW.x));
#include <opaque_fragment>`)
        .replace('#include <fog_fragment>', `
#ifdef USE_FOG
  float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  if (uDetail > 0.5) {
    float low = 1.0 - smoothstep(-1.0, 4.0, vAW.y);
    float patchy = aNoise(vAW.xz * 0.09 + uTime * 0.04);
    f += (1.0 - f) * low * patchy * smoothstep(7.0, 28.0, vFogDepth) * mix(0.45, 0.6, uOther);
  }
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, f);
#endif`);
    };
    mat.customProgramCacheKey = () => 'echo-atmo';
    mat.needsUpdate = true;
  }

  /** Вызывается при старте и смене качества. */
  setQuality(level: Level, renderer: THREE.WebGLRenderer): void {
    const q = LEVELS[level];
    this.u.uDetail.value = q.detail;
    this.shafts.count = Math.min(q.shafts, this.shafts.userData.max);
    this.mist.count = Math.min(q.mist, this.mist.userData.max);
    this.dust.geometry.setDrawRange(0, q.dust);
    if (q.shadow === this.shadow) return;
    this.shadow = q.shadow;
    const on = q.shadow > 0;
    renderer.shadowMap.enabled = on;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = on;
    this.sun.shadow.mapSize.set(q.shadow || 512, q.shadow || 512);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -SPAN;
    cam.right = cam.top = SPAN;
    cam.near = 1;
    cam.far = 130;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.08;
    for (const m of this.ancient) m.castShadow = on;
    for (const m of this.big) m.castShadow = level === 'high';
    this.materials.forEach((m) => (m.needsUpdate = true));
  }

  update(time: number, blend: number, focus: THREE.Vector3): void {
    this.u.uTime.value = time % 1000;
    this.u.uOther.value = blend;
    // Область теней идёт за игроком шагами, чтобы тени не дрожали.
    const step = (SPAN * 2) / (this.shadow || 512) * 8;
    const x = Math.round(focus.x / step) * step, z = Math.round(focus.z / step) * step;
    this.sun.target.position.set(x, 0, z);
    this.sun.target.updateMatrixWorld();
    this.sun.position.set(x + SUN.x, SUN.y, z + SUN.z);
  }
}
