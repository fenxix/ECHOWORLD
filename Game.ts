import * as THREE from 'three';
import { Input } from './Input';
import { Hud } from './Hud';
import { Forest } from './Forest';
import { Player } from './Player';
import { CameraRig } from './CameraRig';
import { Perception } from './Perception';
import { EchoCrystal } from './EchoCrystal';
import { Creature } from './Creature';
import { Traces } from './Traces';
import { Journal, ECHOLIS } from './Journal';
import { Inventory } from './Inventory';
import { Resources } from './Resources';
import { resourceDef, RESOURCE_DEFS, type ResourceType } from './ResourceTypes';
import { SaveManager, SAVE_VERSION, type SaveData } from './SaveSystem';
import { createDefaultBackend } from './SaveStorage';

type Quality = 'low' | 'medium' | 'high';

// fx — сколько частиц-подсказок у существа в обычном восприятии.
const QUALITY: Record<Quality, { label: string; pixelRatio: number; far: number; grass: number; fx: number }> = {
  low: { label: 'Низкая', pixelRatio: 0.75, far: 55, grass: 400, fx: 8 },
  medium: { label: 'Средняя', pixelRatio: 1, far: 80, grass: 900, fx: 14 },
  high: { label: 'Высокая', pixelRatio: 1.5, far: 110, grass: 1600, fx: 20 },
};
const ORDER: Quality[] = ['low', 'medium', 'high'];

const INTERACT_RANGE = 3.8; // с какого расстояния можно начать изучение, м
const STUDY_BREAK = 6; // дальше этого изучение прерывается, м
const STUDY_TIME = 3; // длительность изучения, с
const SAVE_INTERVAL = 10; // как часто сохранять позицию, с
const SAVE_MIN_MOVE = 0.25; // сдвиг, меньше которого позицию не пересохраняем, м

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
  private readonly creature = new Creature(this.forest.colliders);
  private readonly traces = new Traces(this.creature);
  private readonly journal = new Journal();
  private readonly inventory = new Inventory();
  private readonly resources = new Resources(this.forest, [{ x: 8, z: -6, r: 4 }]); // 8, -6 — большой эхо-кристалл
  private readonly saves = new SaveManager(createDefaultBackend());
  private readonly player: Player;
  private readonly rig: CameraRig;
  private readonly input: Input;
  private readonly perception: Perception;

  private readonly collectPrompts = Object.fromEntries(
    RESOURCE_DEFS.map((d) => [
      d.type,
      'Собрать: ' + d.name + ' — ' + (window.matchMedia('(pointer: coarse)').matches ? 'кнопка «Действие»' : 'клавиша E'),
    ]),
  ) as Record<ResourceType, string>;

  private readonly promptText =
    'Изучить существо: ' + (window.matchMedia('(pointer: coarse)').matches ? 'кнопка «Действие»' : 'клавиша E');

  private quality: Quality = loadQuality();
  private last = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private studying = false;
  private studyProgress = 0;
  private saveTimer = 0;
  private savedX = 0;
  private savedZ = 0;
  private saveDirty = false; // последняя запись не удалась или есть несохранённые изменения
  private saveErrorShown = false;
  private resetting = false; // идёт сброс прогресса: больше ничего не записываем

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
    this.scene.add(
      hemi, sun, this.forest.group, this.crystal.group, this.creature.group, this.traces.group, this.player.group,
      this.resources.group,
    );

    this.rig = new CameraRig(this.camera);
    this.input = new Input(this.renderer.domElement, this.hud);
    this.perception = new Perception(this.scene, fog, this.camera, hemi, sun);

    this.input.onPerception = () => this.togglePerception();
    this.input.onInteract = () => this.interact();
    this.input.onJournal = () => this.hud.toggleJournal();
    this.input.onInventory = () => this.hud.toggleInventory();
    this.hud.onPerception = () => this.togglePerception();
    this.hud.onInteract = () => this.interact();
    this.hud.onJournal = () => this.hud.toggleJournal();
    this.hud.onInventory = () => this.hud.toggleInventory();
    this.hud.onQuality = () => {
      this.quality = ORDER[(ORDER.indexOf(this.quality) + 1) % ORDER.length];
      try {
        localStorage.setItem('echo.quality', this.quality);
      } catch {
        /* ignore */
      }
      this.applyQuality();
    };
    this.perception.onChange = (mode) => {
      this.hud.setMode(mode);
      this.resources.setMode(mode);
    };
    this.hud.setJournal(this.journal.rows());
    this.hud.onNewGame = () => this.startNewGame();
    this.hud.setSaveStatus(this.saves.persistent);

    this.loadProgress();
    this.refreshInventory();
    this.savedX = this.player.position.x;
    this.savedZ = this.player.position.z;

    // Запись при уходе со страницы. На телефонах надёжнее всего visibilitychange/pagehide,
    // beforeunload — на всякий случай для десктопа.
    const flush = (): void => this.saveIfChanged();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });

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
    const time = now / 1000;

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

    const other = this.perception.mode === 'other';
    this.creature.update(dt, time, this.player.position, other);
    this.traces.update(dt, time, other, this.player.position);
    this.updateStudy(dt, other);
    if (other) this.crystal.update(time);

    // Автосохранение позиции: раз в SAVE_INTERVAL секунд и только если игрок сдвинулся.
    this.saveTimer += Math.min(raw, 1);
    if (this.saveTimer >= SAVE_INTERVAL) {
      this.saveTimer = 0;
      this.saveIfChanged();
    }

    this.renderer.render(this.scene, this.camera);
  };

  /** Расстояние от игрока до существа по земле, м. */
  private creatureDistance(): number {
    const p = this.player.position;
    const c = this.creature.group.position;
    return Math.hypot(p.x - c.x, p.z - c.z);
  }

  /** Подсказка рядом с существом и ход изучения. Вызывается каждый кадр, DOM трогает только при смене. */
  private updateStudy(dt: number, other: boolean): void {
    const dist = this.creatureDistance();

    if (this.studying) {
      if (!other || dist > STUDY_BREAK) {
        this.stopStudy('Изучение прервано');
        return;
      }
      this.studyProgress = Math.min(1, this.studyProgress + dt / STUDY_TIME);
      this.hud.setStudy(this.studyProgress);
      if (this.studyProgress >= 1) this.finishStudy();
      return;
    }

    const canStudy = other && dist < INTERACT_RANGE && !this.journal.has(ECHOLIS.id);
    this.hud.setPrompt(canStudy ? this.promptText : this.resourcePrompt());
  }

  private startStudy(): void {
    this.studying = true;
    this.studyProgress = 0;
    this.creature.frozen = true; // существо замирает и смотрит на игрока
    this.hud.setPrompt(null);
    this.hud.setStudy(0);
  }

  private stopStudy(message: string): void {
    this.studying = false;
    this.creature.frozen = false;
    this.hud.setStudy(null);
    this.hud.toast(message);
  }

  private finishStudy(): void {
    this.studying = false;
    this.creature.frozen = false;
    this.hud.setStudy(null);
    if (this.journal.add(ECHOLIS.id)) {
      this.hud.setJournal(this.journal.rows());
      this.hud.notify('Открыто новое существо', ECHOLIS.name);
      this.saveNow();
    }
  }

  private togglePerception(): void {
    this.perception.toggle();
    this.saveNow();
  }

  private snapshot(): SaveData {
    const p = this.player.position;
    return {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      player: { x: p.x, z: p.z },
      perception: this.perception.mode,
      creatures: this.journal.ids(),
      inventory: { ...this.inventory.exportData(), collected: this.resources.collectedIds() },
    };
  }

  private saveNow(): void {
    if (this.resetting) return;
    const ok = this.saves.save(this.snapshot());
    this.saveDirty = !ok;
    this.saveTimer = 0;
    if (ok) {
      this.savedX = this.player.position.x;
      this.savedZ = this.player.position.z;
      this.saveErrorShown = false;
    } else if (this.saves.persistent && !this.saveErrorShown) {
      this.saveErrorShown = true;
      this.hud.toast('Не удалось сохранить прогресс');
    }
  }

  /** Пишет только если что-то изменилось: игрок заметно сдвинулся или прошлая запись не удалась. */
  private saveIfChanged(): void {
    const p = this.player.position;
    const moved = Math.hypot(p.x - this.savedX, p.z - this.savedZ) > SAVE_MIN_MOVE;
    if (this.saveDirty || moved) this.saveNow();
  }

  private loadProgress(): void {
    const res = this.saves.load();
    if (res.status === 'loaded') {
      const d = res.data;
      this.journal.restore(d.creatures);
      this.inventory.restore(d.inventory);
      this.resources.restore(d.inventory.collected);
      this.player.teleport(d.player.x, d.player.z);
      if (d.perception !== this.perception.mode) this.perception.restore(d.perception);
      this.hud.setJournal(this.journal.rows());
      this.hud.toast('Прогресс загружен');
    } else if (res.status === 'invalid') {
      console.warn('ECHO WORLDS: сохранение отклонено —', res.reason);
      this.hud.toast('Сохранение повреждено или устарело. Начата новая игра');
    }
  }

  /** Удаляет только сохранение ECHO WORLDS и перезапускает страницу с чистого состояния. */
  private startNewGame(): void {
    if (!this.saves.clear()) {
      this.hud.toast('Не удалось удалить сохранение');
      return;
    }
    this.resetting = true; // иначе pagehide при перезагрузке сразу записал бы старый прогресс
    window.location.reload();
  }

  /** Подсказка у ближайшего ресурса (или сообщение о полном рюкзаке); null — рядом ничего нет. */
  private resourcePrompt(): string | null {
    const p = this.player.position;
    const spot = this.resources.nearest(p.x, p.z, this.perception.mode);
    if (!spot) return null;
    return this.inventory.isFull ? 'Инвентарь заполнен' : this.collectPrompts[spot.type];
  }

  /** Подбирает ближайший ресурс. true — действие обработано (собрано или рюкзак полон). */
  private tryCollect(): boolean {
    const p = this.player.position;
    const spot = this.resources.nearest(p.x, p.z, this.perception.mode);
    if (!spot) return false;
    if (!this.inventory.add(spot.type, 1)) {
      this.hud.toast('Инвентарь заполнен');
      return true;
    }
    this.resources.collect(spot);
    this.hud.notify('Получено', resourceDef(spot.type).name + ' ×1');
    this.refreshInventory();
    this.saveNow();
    return true;
  }

  private refreshInventory(): void {
    this.hud.setInventory(this.inventory.rows(), this.inventory.used, this.inventory.capacity);
  }

  private interact(): void {
    // Существо, которое можно изучить, важнее ресурса; во всех остальных случаях сначала пробуем собрать.
    const studyable =
      this.perception.mode === 'other' && this.creatureDistance() < INTERACT_RANGE && !this.journal.has(ECHOLIS.id);
    if (!studyable && this.tryCollect()) return;

    // Существо важнее кристалла, если игрок стоит рядом с ним.
    if (this.creatureDistance() < INTERACT_RANGE) {
      if (this.perception.mode !== 'other') {
        this.hud.toast('Здесь кто-то есть, но обычным взглядом его не увидеть…');
      } else if (this.journal.has(ECHOLIS.id)) {
        this.hud.toast(ECHOLIS.name + ' уже изучен');
      } else if (!this.studying) {
        this.startStudy();
      }
      return;
    }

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
    this.traces.setDensity(q.fx);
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
