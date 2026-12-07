import * as THREE from 'three';
import { Input } from './Input';
import { Hud } from './Hud';
import { Forest } from './Forest';
import { Player } from './Player';
import { CameraRig } from './CameraRig';
import { Perception } from './Perception';
import { EchoCrystal } from './EchoCrystal';

type Quality = 'low' | 'medium' | 'high';

const QUALITY: Record<Quality, { label: string; pixelRatio: number; far: number; grass: number }> = {
  low: { label: 'Низкая', pixelRatio: 0.75, far: 55, grass: 400 },
  medium: { label: 'Средняя', pixelRatio: 1, far: 80, grass: 900 },
  high: { label: 'Высокая', pixelRatio: 1.5, far: 110, grass: 1600 },
};
const ORDER: Quality[] = ['low', 'medium', 'high'];

function loadQuality(): Quality {
  try {
    const v = localStorage.getItem('echo.quality');
    if (v === 'low' || v === 'medium' || v === 'high') return v;
  } catch {
    /* localStorage может быть недоступен */
  }
  return 'medium';
}

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 80);
  private readonly hud = new Hud();
  private readonly forest = new Forest();
  private readonly crystal = new EchoCrystal(8, -6);
  private readonly player: Player;
  private readonly rig: CameraRig;
  private readonly input: Input;
  private readonly perception: Perception;

  private quality: Quality = loadQuality();
  private last = 0;
  private fpsFrames = 0;
  private fpsTime = 0;

  constructor(container: HTMLElement) {
    // Без сглаживания, без теней, без альфы — всё ради скорости на Android.
    this.renderer = new THREE.WebGLRenderer({
      antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance',
    });
    container.appendChild(this.renderer.domElement);

    const fog = new THREE.FogExp2(0x8fb09f, 0.028);
    this.scene.fog = fog;
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.position.set(30, 50, 20);

    this.player = new Player(this.forest.colliders);
    this.scene.add(hemi, sun, this.forest.group, this.crystal.group, this.player.group);

    this.rig = new CameraRig(this.camera);
    this.input = new Input(this.renderer.domElement, this.hud);
    this.perception = new Perception(this.scene, fog, this.camera, hemi, sun);

    this.input.onPerception = () => this.perception.toggle();
    this.input.onInteract = () => this.interact();
    this.hud.onPerception = () => this.perception.toggle();
    this.hud.onInteract = () => this.interact();
    this.hud.onQuality = () => {
      this.quality = ORDER[(ORDER.indexOf(this.quality) + 1) % ORDER.length];
      try {
        localStorage.setItem('echo.quality', this.quality);
      } catch {
        /* ignore */
      }
      this.applyQuality();
    };
    this.perception.onChange = (mode) => this.hud.setMode(mode);

    window.addEventListener('resize', () => this.resize());
    this.applyQuality();
    this.rig.update(1, this.player.position, this.input); // сразу поставить камеру
  }

  start(): void {
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.tick);
  }

  private readonly tick = (now: number): void => {
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(raw, 0.05);

    this.fpsFrames++;
    this.fpsTime += raw;
    if (this.fpsTime >= 0.5) {
      this.hud.setFps(Math.round(this.fpsFrames / this.fpsTime));
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    this.player.update(dt, this.input.getMove(), this.rig.yaw);
    this.rig.update(dt, this.player.position, this.input);
    this.perception.update(dt);
    if (this.perception.mode === 'other') this.crystal.update(now / 1000);

    this.renderer.render(this.scene, this.camera);
  };

  private interact(): void {
    const p = this.player.position;
    const c = this.crystal.group.position;
    const near = Math.hypot(p.x - c.x, p.z - c.z) < 4.5;
    if (near && this.perception.mode === 'other') this.hud.toast('Кристалл отозвался тихим гулом');
    else if (near) this.hud.toast('Воздух здесь странно вибрирует…');
    else this.hud.toast('Рядом ничего нет');
  }

  private applyQuality(): void {
    const q = QUALITY[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.camera.far = q.far;
    this.forest.setGrassCount(q.grass);
    this.hud.setQuality('Графика: ' + q.label);
    this.resize();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
