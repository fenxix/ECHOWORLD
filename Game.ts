import * as THREE from 'three';
import { Atmosphere } from './Atmosphere';
import { Stamina } from './Stamina';
import { Input } from './Input';
import { Hud } from './Hud';
import { Forest } from './Forest';
import { plantAncientTrees } from './AncientTrees';
import { bringForestAlive } from './Alive';
import { Player } from './Player';
import { CameraRig } from './CameraRig';
import { Perception } from './Perception';
import { EchoCrystal } from './EchoCrystal';
import { Creature, FOLLOW_LAG_DIST, type FollowEnd } from './Creature';
import { Traces } from './Traces';
import { Journal, ECHOLIS } from './Journal';
import { Inventory } from './Inventory';
import { Resources } from './Resources';
import { resourceDef, RESOURCE_DEFS, type ResourceType } from './ResourceTypes';
import { SaveManager, SAVE_VERSION, type SaveData } from './SaveSystem';
import { createDefaultBackend } from './SaveStorage';
import { PhotoStore } from './PhotoStore';
import { newPhotoId, QUALITY_LABEL, type PhotoMeta, type PhotoQuality } from './PhotoTypes';
import { CreatureSight } from './CreatureSight';
import { CameraTool } from './CameraTool';
import { CameraOverlay } from './CameraOverlay';
import { Observer } from './Observer';
import type { ObservationKind } from './Journal';
import { Gear } from './Gear';
import { Lab } from './Lab';
import { LabPanel, type Tab } from './LabPanel';
import { LabInterior, INTERIOR_SPAWN, type StationId } from './LabInterior';
import {
  ANALYZER_POINT, BEHAVIOR_TEXT, OBSERVE_SECONDS, REACTION_TEXT, SATED_MS, TABLE_POINT, TRACE_WALK_NEEDED, LabResearch,
  abilityDef, aspectDef, foodDef, rollReaction,
  type AbilityId, type AspectId, type BehaviorKind, type Direction, type FoodId, type ResearchCtx, type StationKind,
} from './LabResearch';
import { ResearchPanel } from './ResearchPanel';
import { EchoScanner } from './EchoScanner';
import { Lantern } from './Lantern';
import { settings, onSettings } from './settings';
import {
  DEVICE_DEFS, deviceDef, describeIngredients, describeResources, ingredientDef, missingIngredients,
  missingResources, type DeviceId, type DeviceRow, type IngredientId,
} from './LabTypes';

type Quality = 'low' | 'medium' | 'high';

/** Идущее исследовательское действие у станции. Пока оно идёт, игрок должен оставаться рядом. */
interface Activity {
  kind: 'scan' | 'photo' | 'micro' | 'observe' | 'glow' | 'traces' | 'vis' | 'feed';
  dir: Direction;
  /** Признак, способность или образец. */
  id: string;
  /** Подпись на шкале. */
  label: string;
  dur: number;
  t: number;
  /** Станция и допустимое удаление игрока от неё, м. */
  sx: number;
  sz: number;
  maxDist: number;
  /** Куда должен подойти Эхолис, чтобы время пошло (у стола, у анализатора); null — не нужно. */
  attend: { x: number; z: number; heading: number } | null;
  started: boolean;
  waited: number;
}

// fx — сколько частиц-подсказок у существа в обычном восприятии.
const QUALITY: Record<Quality, { label: string; pixelRatio: number; far: number; grass: number; fx: number }> = {
  low: { label: 'Низкая', pixelRatio: 0.75, far: 55, grass: 400, fx: 8 },
  medium: { label: 'Средняя', pixelRatio: 1, far: 80, grass: 900, fx: 14 },
  high: { label: 'Высокая', pixelRatio: 1.5, far: 110, grass: 1600, fx: 20 },
};

const INTERACT_RANGE = 3.8; // с какого расстояния можно начать изучение, м
const STUDY_BREAK = 6; // дальше этого изучение прерывается, м
const STUDY_TIME = 3; // длительность наблюдения вблизи, с
const WATCH_COOLDOWN = 20; // пауза до следующего наблюдения вблизи, с
const TREE_SIGHT_H = 3; // м: ствол дерева заслоняет существо (крона начинается выше глаз)
const ROCK_SIGHT_H = 1; // м: средняя высота камня
const CALL_RANGE = 7; // с какого расстояния Эхолиса можно позвать за собой, м
const ENTER_DIST = 6; // Эхолис войдёт в лабораторию следом, только если он не дальше этого от игрока у двери, м
const LAB_FLOOR_Y = 0; // высота пола интерьера (LabInterior.area.floorY)
const ATTEND_WAIT = 16; // сколько секунд ждём, пока Эхолис подойдёт к станции, с
const SAVE_INTERVAL = 10; // как часто сохранять позицию, с
const SAVE_MIN_MOVE = 0.25; // сдвиг, меньше которого позицию не пересохраняем, м
// Переход в лабораторию и обратно: дверь открывается, экран темнеет, игрока переставляют, экран светлеет (≈1,05 с).
const T_OPEN = 0.3; // с: створка отъезжает
const T_OUT = 0.35; // с: затемнение
const T_IN = 0.4; // с: осветление
const IDLE_MOVE = { x: 0, y: 0 }; // пока открыта панель, игрок стоит на месте (общий объект, ничего не создаём каждый кадр)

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
  private readonly backend = createDefaultBackend();
  private readonly saves = new SaveManager(this.backend);
  private readonly photos = new PhotoStore(this.backend);
  private readonly gear = new Gear();
  // Лаборатория стоит неподалёку от старта, подальше от большого кристалла, дома существа, деревьев и ресурсов.
  private readonly lab = new Lab(this.forest.colliders, [
    { x: 8, z: -6, r: 5 },
    { x: this.creature.homeX, z: this.creature.homeZ, r: 9 },
  ], { trees: this.forest.trees, rocks: this.forest.rocks, spots: this.resources.spots });
  // Древние деревья — после ресурсов и лаборатории, чтобы их раскладка осталась прежней.
  private readonly ancient = plantAncientTrees(this.forest, {
    keepOut: [
      { x: 0, z: 0, r: 16 }, // стартовая поляна
      { x: 8, z: -6, r: 6 }, // большой эхо-кристалл
      { x: this.creature.homeX, z: this.creature.homeZ, r: 10 },
      { x: this.lab.x, z: this.lab.z, r: 20 },
      { x: this.lab.doorX, z: this.lab.doorZ, r: 9 },
    ],
    door: { x: this.lab.doorX, z: this.lab.doorZ },
    spots: this.resources.spots,
  });
  private readonly alive = bringForestAlive(this.forest, this.ancient, this.lab);

  private readonly scanner = new EchoScanner(this.resources, this.creature);
  private readonly lantern = new Lantern();
  // Камера: деревья, камни и стены здания заслоняют существо — те же круги и прямоугольники, что у столкновений.
  private readonly sight = new CreatureSight(
    this.camera,
    [
      ...this.forest.trees.map((t) => ({ x: t.x, z: t.z, r: t.r, h: TREE_SIGHT_H })),
      ...this.forest.rocks.map((r) => ({ x: r.x, z: r.z, r: r.r, h: ROCK_SIGHT_H })),
      ...this.ancient,
    ],
    this.lab.walls,
  );
  private readonly camTool = new CameraTool(this.sight);
  private readonly observer = new Observer(this.sight, (id, kind) => this.onObservation(id, kind));
  private readonly camOverlay: CameraOverlay;
  private readonly labPanel: LabPanel;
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

  private readonly actionHint = window.matchMedia('(pointer: coarse)').matches ? 'кнопка «Действие»' : 'клавиша E';

  private readonly labPromptText = 'Открыть дверь лаборатории: ' + this.actionHint;

  private readonly stationPrompts: Record<StationId, string> = {
    shop: 'Магазин компонентов: ' + this.actionHint,
    craft: 'Сборка устройств: ' + this.actionHint,
    exit: 'Выйти наружу: ' + this.actionHint,
    table: 'Исследовательский стол: ' + this.actionHint,
    observe: 'Пульт наблюдения: ' + this.actionHint,
    feeding: 'Станция питания: ' + this.actionHint,
    analyzer: 'Эхо-анализатор: ' + this.actionHint,
    photo: 'Фотоаналитическая станция: ' + this.actionHint,
    microscope: 'Микроскоп: ' + this.actionHint,
    samples: 'Хранилище образцов: ' + this.actionHint,
  };

  private readonly promptText =
    'Понаблюдать за существом: ' + (window.matchMedia('(pointer: coarse)').matches ? 'кнопка «Действие»' : 'клавиша E');

  private paused = false;
  private last = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private studying = false;
  private readonly atmosphere: Atmosphere;
  private readonly stamina = new Stamina();
  private studyProgress = 0;
  private watchCooldown = 0; // с до следующего наблюдения вблизи
  private shotRequested = false; // затвор нажат: снимок сделается в этом или следующем кадре
  private pendingShot: { quality: PhotoQuality; creatureId: string } | null = null;
  private saveTimer = 0;
  private savedX = 0;
  private savedZ = 0;
  private scannerKey = 0; // последнее показанное состояние сканера (см. EchoScanner.tickKey)
  private saveDirty = false; // последняя запись не удалась или есть несохранённые изменения
  private saveErrorShown = false;
  private resetting = false; // идёт сброс прогресса: больше ничего не записываем

  // Исследования в лаборатории (этап 8). Логика и данные — в LabResearch, окна станций — в ResearchPanel.
  private readonly research = new LabResearch();
  private readonly researchPanel: ResearchPanel;
  private activity: Activity | null = null;
  private sessionEvents: BehaviorKind[] = []; // что реально сделал Эхолис за текущий сеанс наблюдения
  private followLagWarned = false;
  private eatStamps: number[] = []; // когда Эхолис съедал пробы (для «сыт»)

  // Лаборатория внутри: интерьер строится при первом входе и дальше только прячется/показывается.
  private interior: LabInterior | null = null;
  private inside = false;
  private interiorCompiled = false;
  private trans: { to: 'inside' | 'outside'; t: number; swapped: boolean; bring: boolean } | null = null;
  private outsideNodes: THREE.Object3D[] = []; // всё внешнее: пока игрок внутри, скрыто и не обновляется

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
    // Модель персонажа грузится асинхронно: как только она появилась, сразу собираем её шейдеры, чтобы не было подвиса в игре.
    this.player.onModelReady = () => this.renderer.compile(this.scene, this.camera);
    this.scene.add(
      hemi, sun, this.forest.group, this.crystal.group, this.creature.group, this.traces.group, this.player.group,
      this.resources.group, this.lab.group, this.scanner.group,
    );
    this.player.group.add(this.lantern.group);
    // Существо сюда не входит: оно может быть в лесу или в лаборатории, и его видимость решает syncCreatureVisible().
    this.outsideNodes = [
      this.forest.group, this.crystal.group, this.traces.group, this.resources.group, this.lab.group, this.scanner.group,
    ];
    this.creature.setWalls(this.lab.walls); // Эхолис, как и игрок, не ходит сквозь стены здания
    this.creature.onFollowEnd = (why) => this.onFollowEnd(why);
    this.creature.onLabEvent = (kind) => this.onLabEvent(kind);

    this.rig = new CameraRig(this.camera);
    this.player.setWalls(this.lab.walls); // стены здания лаборатории: игрок и камера не проходят сквозь них
    this.rig.setWalls(this.lab.walls);
    this.input = new Input(this.renderer.domElement, this.hud);
    this.camOverlay = new CameraOverlay(this.hud.cameraRoot, () => this.takePhoto());
    this.perception = new Perception(this.scene, fog, this.camera, hemi, sun);
    // Бета: кнопка и клавиша переключения восприятия работают. В финале Perception.policy = 'bound' скроет кнопку сам.

    this.input.onPerception = () => this.togglePerception();
    this.input.onInteract = () => this.interact();
    this.input.onJournal = () => { if (!this.trans) this.hud.toggleJournal(); };
    this.input.onInventory = () => { if (!this.trans) this.hud.toggleInventory(); };
    this.input.onScanner = () => {
      if (!this.hud.labOpen) this.useScanner();
    };
    this.input.onLantern = () => {
      if (!this.hud.labOpen) this.toggleLantern();
    };
    this.hud.onDeviceAction = (id) => (id === 'echo_scanner' ? this.useScanner() : this.toggleLantern());
    this.labPanel = new LabPanel(this.hud.labRoot, {
      resource: (t) => this.inventory.count(t),
      ingredient: (id) => this.gear.ingredientCount(id),
      device: (id) => this.gear.deviceCount(id),
    });
    this.labPanel.onBuy = (id) => this.buyIngredient(id);
    this.labPanel.onCraft = (id) => this.craftDevice(id);
    this.labPanel.onClose = () => this.hud.toggleLab(false);
    this.researchPanel = new ResearchPanel(this.hud.researchRoot);
    this.researchPanel.onAction = (station, id) => this.onResearchAction(station, id);
    this.researchPanel.onClose = () => this.hud.toggleResearch(false);
    this.hud.onCall = () => this.callCreature();
    this.input.onCamera = () => this.toggleCamera();
    this.input.onShutter = () => this.takePhoto();
    this.input.onEscape = () => {
      if (this.camTool.active) this.exitCamera();
    };
    this.hud.onCamera = () => this.toggleCamera();
    this.hud.onInteract = () => this.interact();
    this.hud.onJump = () => this.player.jump();
    this.hud.onJournal = () => { if (!this.trans) this.hud.toggleJournal(); };
    this.hud.onInventory = () => { if (!this.trans) this.hud.toggleInventory(); };
    onSettings(() => {
      this.applyQuality();
      if (this.paused) this.renderer.render(this.scene, this.camera);
    });
    this.perception.onChange = (mode) => {
      this.hud.setMode(this.inside ? 'normal' : mode);
      this.resources.setMode(mode);
      this.scanner.setMode(mode);
    };
    this.refreshJournal();
    this.hud.onNewGame = () => this.startNewGame();
    this.hud.setSaveStatus(this.saves.persistent);

    // Атмосфера создаётся после того, как лес полностью собран (включая древние деревья).
    this.atmosphere = new Atmosphere(this.forest, sun);
    this.scene.add(this.atmosphere.group, sun.target);
    this.outsideNodes.push(this.atmosphere.group);

    this.loadProgress();
    this.refreshInventory();
    this.refreshGear();
    this.savedX = this.player.position.x;
    this.savedZ = this.player.position.z;

    // Запись при уходе со страницы. На телефонах надёжнее всего visibilitychange/pagehide,
    // beforeunload — на всякий случай для десктопа.
    const flush = (): void => { if (settings.autosave) this.saveIfChanged(); };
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

  pause(): void {
    this.endActivity('');
    this.shotRequested = false;
    this.pendingShot = null;
    if (this.camTool.active) this.exitCamera();
    this.paused = true;
    this.renderer.setAnimationLoop(null);
    this.input.reset();
  }

  resume(): void {
    this.paused = false;
    this.input.reset();
    this.start();
  }

  /** Сохранение перед выходом в меню; false — прогресс не переживёт перезагрузку. */
  save(): boolean {
    this.saveNow();
    return !this.saveDirty && this.saves.persistent;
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

    // Во время перехода и пока открыта панель игрок стоит на месте.
    const blocked = this.hud.panelOpen || this.trans !== null;
    // Бежим только если в прошлом кадре персонаж реально перемещался: стоя выносливость не тратится.
    const run = this.stamina.update(dt, this.input.sprinting, !blocked && this.player.moving);
    this.player.update(dt, blocked ? IDLE_MOVE : this.input.getMove(), this.rig.yaw, run);
    this.hud.setStamina(this.stamina.value, this.stamina.isExhausted);
    this.rig.update(dt, this.player.position, this.input);
    this.perception.update(dt);
    this.atmosphere.update(time, this.perception.blend, this.player.position);
    this.lantern.update(dt);
    this.alive(time, this.player.position);
    this.scanner.update(dt, time, this.player.position);
    if (this.scanner.tickKey !== this.scannerKey) {
      this.scannerKey = this.scanner.tickKey;
      this.refreshGear(); // подпись сканера в рюкзаке меняется раз в секунду, не каждый кадр
    }

    if (this.trans) this.updateTransition(dt);
    if (this.inside) {
      // Внешний мир стоит на паузе (существо, следы, кристалл не обновляются) и не рисуется.
      this.interior?.update(dt, time);
      if (this.creature.inLab) {
        this.creature.update(dt, time, this.player.position, true); // в лаборатории он живёт и его видно всегда
        this.updateActivity(dt);
      }
      this.hud.setCall(null);
      this.updateInsidePrompt();
    } else {
      this.lab.update(dt);
      const other = this.perception.mode === 'other';
      // Пока Эхолис в лаборатории, в лесу его нет: он не двигается, не оставляет следов и не попадает в кадр.
      if (!this.creature.inLab) this.creature.update(dt, time, this.player.position, other);
      this.traces.update(dt, time, other, this.player.position);
      if (this.trans) this.hud.setPrompt(null);
      else this.updateStudy(dt, other);
      if (other) this.crystal.update(time);
    }
    this.updateCamera(dt);

    // Автосохранение позиции: раз в SAVE_INTERVAL секунд и только если игрок сдвинулся.
    this.saveTimer += Math.min(raw, 1);
    if (this.saveTimer >= SAVE_INTERVAL) {
      this.saveTimer = 0;
      if (settings.autosave) this.saveIfChanged();
    }

    this.renderer.render(this.scene, this.camera);
    // Снимок берётся сразу после рендера, пока кадр ещё не ушёл на экран.
    if (this.pendingShot) {
      const shot = this.pendingShot;
      this.pendingShot = null;
      this.finishShot(shot);
    }
  };

  /** Расстояние от игрока до существа по земле, м. Если существо в лаборатории, в лесу его нет: Infinity. */
  private creatureDistance(): number {
    if (this.creature.inLab) return Infinity;
    const p = this.player.position;
    const c = this.creature.group.position;
    return Math.hypot(p.x - c.x, p.z - c.z);
  }

  /** Подсказка рядом с существом и ход изучения. Вызывается каждый кадр, DOM трогает только при смене. */
  private updateStudy(dt: number, other: boolean): void {
    const dist = this.creatureDistance();
    if (this.watchCooldown > 0) this.watchCooldown -= dt;

    if (this.studying) {
      this.hud.setCall(null);
      if (!other || dist > STUDY_BREAK) {
        this.stopStudy('Наблюдение прервано');
        return;
      }
      this.studyProgress = Math.min(1, this.studyProgress + dt / STUDY_TIME);
      this.hud.setStudy(this.studyProgress);
      if (this.studyProgress >= 1) this.finishStudy();
      return;
    }

    if (this.hud.panelOpen) {
      this.hud.setPrompt(null);
      this.hud.setCall(null);
      return;
    }
    this.updateFollowUi(other, dist);
    const canStudy = other && dist < INTERACT_RANGE && this.watchCooldown <= 0 && !this.creature.following;
    this.hud.setPrompt(canStudy ? this.promptText : this.resourcePrompt() ?? this.labPrompt());
  }

  /** Кнопка «Позвать» / «Отменить» и предупреждение, когда Эхолис отстаёт. */
  private updateFollowUi(other: boolean, dist: number): void {
    if (this.creature.following) {
      this.hud.setCall('Отменить');
      const d = this.creature.followDist;
      if (d > FOLLOW_LAG_DIST && !this.followLagWarned) {
        this.followLagWarned = true;
        this.hud.toast('Эхолис отстаёт: подождите его');
      } else if (d < FOLLOW_LAG_DIST - 2) {
        this.followLagWarned = false;
      }
    } else {
      this.hud.setCall(other && !this.creature.inLab && dist < CALL_RANGE ? 'Позвать' : null);
      this.followLagWarned = false;
    }
  }

  /** Кнопка «Позвать»: Эхолис идёт за игроком; повторное нажатие (кнопка «Отменить») прекращает сопровождение. */
  private callCreature(): void {
    if (this.inside || this.trans || this.hud.panelOpen || this.studying || this.creature.inLab) return;
    if (this.creature.following) {
      this.creature.endFollow('cancel');
      return;
    }
    if (this.perception.mode !== 'other') {
      this.hud.toast('Эхолиса видно только в Ином восприятии');
      return;
    }
    if (this.creatureDistance() >= CALL_RANGE) {
      this.hud.toast('Эхолис слишком далеко: подойдите ближе');
      return;
    }
    if (this.creature.startFollow()) {
      this.followLagWarned = false;
      this.hud.toast('Эхолис идёт за вами. Отведите его ко входу в лабораторию');
    }
  }

  private onFollowEnd(why: FollowEnd): void {
    const text =
      why === 'lost' ? 'Эхолис потерял вас из виду и остался позади'
      : why === 'stuck' ? 'Эхолис не может пройти за вами'
      : 'Эхолис больше не идёт за вами';
    this.hud.toast(text);
    this.saveNow();
  }

  private startStudy(): void {
    this.studying = true;
    this.studyProgress = 0;
    this.creature.frozen = true; // существо замирает и смотрит на игрока
    this.player.setStudy(true);
    this.hud.setPrompt(null);
    this.hud.setStudyLabel('Наблюдение…');
    this.hud.setStudy(0);
  }

  private stopStudy(message: string): void {
    this.studying = false;
    this.creature.frozen = false;
    this.player.setStudy(false);
    this.hud.setStudy(null);
    this.hud.toast(message);
  }

  private finishStudy(): void {
    this.studying = false;
    this.creature.frozen = false;
    this.player.setStudy(false);
    this.hud.setStudy(null);
    // Раньше здесь существо открывалось и получало имя. Теперь имя остаётся «????», пока существо не изучено
    // (изучение — следующий этап), а вблизи фиксируется только то, что игрок действительно понаблюдал за существом.
    this.watchCooldown = WATCH_COOLDOWN;
    this.journal.addObservation(ECHOLIS.id, 'watched_close');
    this.refreshJournal();
    this.hud.toast(this.journal.isUnlocked(ECHOLIS.id) ? 'Наблюдение записано в журнал' : 'Вы внимательно понаблюдали за существом');
    this.saveNow();
  }

  /** Для меню паузы «Игровые параметры». */
  get perceptionInfo(): { other: boolean; locked: boolean } {
    return { other: this.perception.mode === 'other', locked: !this.perception.canSwitch || this.inside || !!this.trans };
  }

  togglePerception(): void {
    if (this.trans) return;
    if (!this.perception.canSwitch) return;
    if (this.inside) {
      this.hud.toast('В лаборатории восприятие не меняется');
      return;
    }
    if (this.perception.toggle()) this.saveNow();
  }

  /** Где сохранять игрока. Интерьер в сохранения не пишется: если игрок внутри, он будет у двери лаборатории снаружи. */
  private savePosition(): { x: number; z: number } {
    if (this.inside) return { x: this.lab.exitX, z: this.lab.exitZ };
    const p = this.player.position;
    return { x: p.x, z: p.z };
  }

  private snapshot(): SaveData {
    const p = this.savePosition();
    return {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      player: { x: p.x, z: p.z },
      perception: this.perception.mode,
      creatures: this.journal.studiedIds(),
      codex: this.journal.exportData(),
      inventory: { ...this.inventory.exportData(), collected: this.resources.collectedIds() },
      gear: this.gear.exportData(),
      research: this.researchSnapshot(),
    };
  }

  /** Положение Эхолиса записывается вместе с прогрессом исследований. */
  private researchSnapshot(): SaveData['research'] {
    const w = this.creature.worldState();
    this.research.setCreature({ inLab: this.creature.inLab, x: w.x, z: w.z, heading: w.heading });
    return this.research.exportData();
  }

  private saveNow(): void {
    if (this.resetting) return;
    const ok = this.saves.save(this.snapshot());
    this.saveDirty = !ok;
    this.saveTimer = 0;
    if (ok) {
      const p = this.savePosition();
      this.savedX = p.x;
      this.savedZ = p.z;
      this.saveErrorShown = false;
    } else if (this.saves.persistent && !this.saveErrorShown) {
      this.saveErrorShown = true;
      this.hud.toast('Не удалось сохранить прогресс');
    }
  }

  /** Пишет только если что-то изменилось: игрок заметно сдвинулся или прошлая запись не удалась. */
  private saveIfChanged(): void {
    const p = this.savePosition();
    const moved = Math.hypot(p.x - this.savedX, p.z - this.savedZ) > SAVE_MIN_MOVE;
    if (this.saveDirty || moved) this.saveNow();
  }

  private loadProgress(): void {
    const res = this.saves.load();
    if (res.status === 'loaded') {
      const d = res.data;
      this.journal.restore(d.codex, d.creatures);
      this.photos.prune(new Set(this.journal.photoIds())); // картинки, которых нет в журнале, не нужны
      this.inventory.restore(d.inventory);
      this.resources.restore(d.inventory.collected);
      this.gear.restore(d.gear);
      this.research.restore(d.research);
      this.restoreCreature();
      this.applyLantern(true);
      this.player.teleport(d.player.x, d.player.z);
      if (d.perception !== this.perception.mode) this.perception.restore(d.perception);
      this.syncResearch();
      this.hud.toast('Прогресс загружен');
    } else if (res.status === 'none') {
      this.photos.prune(new Set()); // сохранения нет — оставшиеся картинки снимков ничьи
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
    this.player.play('collect');
    this.scanner.refresh();
    this.hud.notify('Получено', resourceDef(spot.type).name + ' ×1');
    this.refreshInventory();
    this.saveNow();
    return true;
  }

  private refreshInventory(): void {
    this.hud.setInventory(this.inventory.rows(), this.inventory.used, this.inventory.capacity);
  }

  private interact(): void {
    if (this.hud.panelOpen || this.trans) return; // пока открыта панель или идёт переход, игровые действия не нужны
    if (settings.vibration) navigator.vibrate?.(15);
    if (this.inside) {
      this.interactInside();
      return;
    }
    // Существо, которое можно изучить, важнее ресурса; во всех остальных случаях сначала пробуем собрать.
    const studyable =
      this.perception.mode === 'other' && this.creatureDistance() < INTERACT_RANGE && this.watchCooldown <= 0 &&
      !this.creature.following;
    if (!studyable && this.tryCollect()) return;

    // Дверь лаборатории: у двери, если рядом нет существа, которое можно изучить, и нечего подбирать.
    const pos = this.player.position;
    if (!studyable && !this.studying && this.lab.nearDoor(pos.x, pos.z)) {
      this.beginTransition('inside');
      return;
    }

    // Существо важнее кристалла, если игрок стоит рядом с ним.
    if (this.creatureDistance() < INTERACT_RANGE) {
      if (this.creature.following) {
        this.hud.toast('Эхолис идёт за вами. Чтобы понаблюдать за ним, отмените сопровождение');
      } else if (this.perception.mode !== 'other') {
        this.hud.toast('Здесь кто-то есть, но обычным взглядом его не увидеть…');
      } else if (this.watchCooldown > 0) {
        this.hud.toast('Вы только что наблюдали за существом');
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

  private labPrompt(): string | null {
    const p = this.player.position;
    if (!this.lab.nearDoor(p.x, p.z)) return null;
    return this.creature.following ? 'Войти в лабораторию вместе с Эхолисом: ' + this.actionHint : this.labPromptText;
  }

  private openLab(tab: Tab): void {
    this.hud.setPrompt(null);
    this.player.play('interact');
    this.labPanel.show(tab);
    this.hud.toggleLab(true);
  }

  // ---- вход в лабораторию и выход ------------------------------------------------------------------------------

  private interactInside(): void {
    const p = this.player.position;
    const st = this.interior?.stationAt(p.x, p.z) ?? null;
    if (!st) {
      this.hud.toast('Рядом ничего нет');
    } else if (st.id === 'exit') {
      this.beginTransition('outside');
    } else if (st.id === 'shop' || st.id === 'craft') {
      this.openLab(st.id); // магазин и сборка — те же окна, что и раньше
    } else {
      this.openResearch(st.id);
    }
  }

  private updateInsidePrompt(): void {
    if (this.trans || this.hud.panelOpen || !this.interior) {
      this.hud.setPrompt(null);
      return;
    }
    const p = this.player.position;
    const st = this.interior.stationAt(p.x, p.z);
    this.hud.setPrompt(st ? this.stationPrompts[st.id] : null);
  }

  /** Интерьер строится один раз при первом входе — в момент полной темноты, чтобы не было подвиса на глазах. */
  private ensureInterior(): LabInterior {
    if (!this.interior) {
      this.interior = new LabInterior();
      this.scene.add(this.interior.group);
    }
    return this.interior;
  }

  private beginTransition(to: 'inside' | 'outside'): void {
    if (this.trans) return;
    let bring = false;
    if (to === 'inside') {
      this.lab.setDoorOpen(true);
      if (this.creature.following) {
        // Эхолис идёт следом только если он рядом с входом; иначе остаётся снаружи (его не телепортируют).
        const p = this.player.position;
        const c = this.creature.group.position;
        bring = Math.hypot(p.x - c.x, p.z - c.z) <= ENTER_DIST;
        if (!bring) {
          this.creature.endFollow('lost', true);
          this.hud.toast('Эхолис не успел за вами и остался снаружи');
        }
      }
    } else {
      this.endActivity('Исследование прервано');
      this.interior?.setExitOpen(true);
    }
    this.player.play('interact');
    this.hud.setPrompt(null);
    this.trans = { to, t: 0, swapped: false, bring };
  }

  /** Шаг перехода. Сцена меняется ровно в момент полной темноты, поэтому скачка камеры не видно. */
  private updateTransition(dt: number): void {
    const tr = this.trans;
    if (!tr) return;
    tr.t += dt;
    let fade = 0;
    if (tr.t >= T_OPEN + T_OUT) {
      if (!tr.swapped) {
        tr.swapped = true;
        this.swapArea(tr.to);
        fade = 1;
      } else {
        fade = 1 - (tr.t - T_OPEN - T_OUT) / T_IN;
      }
    } else if (tr.t >= T_OPEN) {
      fade = (tr.t - T_OPEN) / T_OUT;
    }
    if (tr.t >= T_OPEN + T_OUT + T_IN) {
      this.trans = null;
      this.hud.setFade(0);
      if (tr.to === 'outside') this.lab.setDoorOpen(false); // дверь лаборатории закрывается за вышедшим игроком
      return;
    }
    this.hud.setFade(fade * fade * (3 - 2 * fade));
  }

  /** Переставляет игрока и камеру между внешним миром и интерьером. Внешний мир при этом не меняется. */
  private swapArea(to: 'inside' | 'outside'): void {
    if (to === 'inside') {
      const it = this.ensureInterior();
      this.inside = true;
      for (const n of this.outsideNodes) n.visible = false;
      it.group.visible = true;
      if (this.trans?.bring) this.bringCreatureIn();
      if (this.creature.inLab) this.creature.labSync();
      this.syncCreatureVisible();
      this.hud.setMode('normal'); // внутри камера не видит слой Иного восприятия
      this.lab.setDoorOpen(false, true);
      it.setExitOpen(false, true);
      this.perception.setInterior(true);
      this.player.setInterior(it.area);
      this.player.teleport(INTERIOR_SPAWN.x, INTERIOR_SPAWN.z);
      this.player.face(Math.PI); // лицом на север, вглубь комнаты
      this.rig.setBounds(it.area);
      this.rig.yaw = 0; // камера за спиной
      if (!this.interiorCompiled) {
        this.interiorCompiled = true;
        this.renderer.compile(this.scene, this.camera); // шейдеры собираем в темноте, а не в игре
      }
    } else {
      this.inside = false;
      if (this.interior) this.interior.group.visible = false;
      for (const n of this.outsideNodes) n.visible = true;
      this.hud.setMode(this.perception.mode);
      this.perception.setInterior(false);
      this.player.setInterior(null);
      this.player.teleport(this.lab.exitX, this.lab.exitZ);
      this.player.face(this.lab.yaw); // лицом от двери
      this.rig.setBounds(null);
      this.rig.yaw = this.lab.yaw + Math.PI;
      this.lab.setDoorOpen(true, true); // дверь распахнута: игрок только что из неё вышел
      this.syncCreatureVisible();
    }
    this.rig.update(1, this.player.position, this.input); // камера сразу на месте, без проезда
  }

  /** Покупка ингредиента: логика в Gear, здесь — сообщения и обновление интерфейса. */
  private buyIngredient(id: IngredientId): void {
    const def = ingredientDef(id);
    const res = this.gear.buy(this.inventory, id);
    if (!res.ok) {
      const text =
        res.reason === 'limit'
          ? 'Достигнут предел запаса: ' + def.name
          : 'Не хватает ресурсов: ' + describeResources(missingResources(def.cost, (t) => this.inventory.count(t)));
      this.labPanel.say(text, 'warn');
      return;
    }
    this.labPanel.say('Куплено: ' + def.name + '. Потрачено: ' + describeResources(def.cost), 'ok');
    this.afterGearChange();
  }

  /** Сборка устройства: ингредиенты списываются в Gear только если хватает всех. */
  private craftDevice(id: DeviceId): void {
    const def = deviceDef(id);
    const res = this.gear.craft(id);
    if (!res.ok) {
      const text =
        res.reason === 'owned'
          ? def.name + ' уже собран'
          : 'Не хватает: ' + describeIngredients(missingIngredients(def.needs, (i) => this.gear.ingredientCount(i)));
      this.labPanel.say(text, 'warn');
      return;
    }
    this.labPanel.say('Собрано: ' + def.name + '. Устройство появилось в рюкзаке.', 'ok');
    if (id === 'lantern') this.applyLantern(false);
    this.afterGearChange();
  }

  private afterGearChange(): void {
    this.refreshInventory();
    this.refreshGear();
    this.labPanel.refresh();
    this.saveNow();
  }

  private useScanner(): void {
    if (this.trans) return;
    if (this.inside) {
      this.hud.toast('Эхо-сканер работает только снаружи');
      return;
    }
    if (!this.gear.has('echo_scanner')) {
      this.hud.toast('Эхо-сканер ещё не собран');
      return;
    }
    const res = this.scanner.use(this.player.position, this.perception.mode);
    if (res === 'started') {
      this.player.play('scan');
      const n = this.scanner.found;
      if (n > 0) this.hud.toast('Эхо-сканер: найдено отголосков — ' + n);
      else if (this.perception.mode === 'other') this.hud.toast('Эхо-сканер: в Ином восприятии эхо и так видно');
      else this.hud.toast('Эхо-сканер: поблизости ничего необычного');
    } else if (res === 'active') {
      this.hud.toast('Эхо-сканер уже работает');
    } else {
      this.hud.toast('Эхо-сканер перезаряжается');
    }
    this.scannerKey = this.scanner.tickKey;
    this.refreshGear();
  }

  private toggleLantern(): void {
    if (this.trans) return;
    if (!this.gear.has('lantern')) {
      this.hud.toast('Фонарь ещё не собран');
      return;
    }
    const on = !this.gear.lanternOn;
    this.gear.setLantern(on);
    this.lantern.setOn(on);
    this.player.play('lantern');
    this.hud.toast(on ? 'Фонарь включён' : 'Фонарь выключен');
    this.refreshGear();
    this.saveNow();
  }

  /**
   * Приводит фонарь в соответствие с состоянием игры: свет подключается к сцене один раз, когда фонарь
   * появился у игрока. При сборке шейдеры собираются сразу (compile), пока открыто окно лаборатории, а не в игре.
   */
  private applyLantern(instant: boolean): void {
    const added = this.lantern.setOwned(this.gear.has('lantern'));
    this.lantern.setOn(this.gear.lanternOn, instant);
    if (added && !instant) this.renderer.compile(this.scene, this.camera);
  }

  private refreshGear(): void {
    this.hud.setGear(this.gear.ingredientRows(), this.deviceRows());
  }

  private deviceRows(): DeviceRow[] {
    return DEVICE_DEFS.map((d) => {
      const owned = this.gear.has(d.id);
      if (d.id === 'echo_scanner') {
        return {
          id: d.id, name: d.name, icon: d.icon, owned, status: this.scanner.label,
          actionLabel: 'Использовать', actionEnabled: this.scanner.canUse,
        };
      }
      const on = this.gear.lanternOn;
      return {
        id: d.id, name: d.name, icon: d.icon, owned, status: on ? 'Включён' : 'Выключен',
        actionLabel: on ? 'Выключить' : 'Включить', actionEnabled: true,
      };
    });
  }

  private applyQuality(): void {
    const q = QUALITY[settings.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.camera.far = q.far;
    this.forest.setGrassCount(q.grass);
    this.atmosphere.setQuality(settings.quality, this.renderer);
    this.traces.setDensity(q.fx);
    this.resize();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.camTool.active) this.syncCameraFrame();
  }


  // ---- исследования в лаборатории --------------------------------------------------------------------------------

  private researchCtx(): ResearchCtx {
    const now = Date.now();
    this.eatStamps = this.eatStamps.filter((t) => now - t < SATED_MS);
    return {
      creatureInLab: this.creature.inLab,
      bestPhoto: this.journal.bestPhotoQuality(ECHOLIS.id),
      busy: this.activity?.dir ?? null,
      now,
      sated: this.eatStamps.length >= 2,
    };
  }

  /** Передаёт журналу актуальные результаты исследований и обновляет его. */
  private syncResearch(): void {
    const started = this.research.anyStarted || this.creature.inLab;
    this.journal.setResearch(
      ECHOLIS.id, started ? this.research.cardView(this.researchCtx()) : null, this.research.traitSummary(),
    );
    this.refreshJournal();
  }

  /** Эхолис один: в лесу виден только пока он не в лаборатории, а в лаборатории — только пока игрок внутри. */
  private syncCreatureVisible(): void {
    this.creature.group.visible = this.inside ? this.creature.inLab : !this.creature.inLab;
  }

  /** Загрузка сохранения: Эхолис в лаборатории или в лесу там, где был. */
  private restoreCreature(): void {
    const c = this.research.creature;
    if (c.inLab) this.creature.enterLab(LAB_FLOOR_Y);
    else if (c.x !== 0 || c.z !== 0) this.creature.placeInWorld(c.x, c.z, c.heading);
    this.syncCreatureVisible();
  }

  /** Игрок вошёл в лабораторию вместе с идущим за ним Эхолисом: он появляется в исследовательской зоне. */
  private bringCreatureIn(): void {
    this.creature.endFollow('cancel', true);
    this.creature.enterLab(LAB_FLOOR_Y);
    this.researchSnapshot();
    this.syncResearch();
    this.hud.toast('Эхолис вошёл следом и осваивается в исследовательской зоне');
    this.saveNow();
  }

  /** Выпустить Эхолиса: он появляется снаружи у выхода и идёт домой. */
  private releaseCreature(): void {
    const l = this.lab;
    this.creature.leaveLab(l.exitX + Math.sin(l.yaw) * 2, l.exitZ + Math.cos(l.yaw) * 2, l.yaw);
    this.syncCreatureVisible();
    this.researchSnapshot();
    this.syncResearch();
    this.hud.toggleResearch(false);
    this.hud.toast('Эхолис выпущен: он вернётся в лес');
    this.saveNow();
  }

  private stationPos(id: StationId): { x: number; z: number } {
    const st = this.interior?.stations.find((s) => s.id === id);
    return st ? { x: st.x, z: st.z } : { x: this.player.position.x, z: this.player.position.z };
  }

  private openResearch(kind: StationKind): void {
    this.hud.setPrompt(null);
    this.player.play('interact');
    this.researchPanel.show(kind, this.research.stationView(kind, this.researchCtx()));
    this.hud.toggleResearch(true);
  }

  /** Игрок выбрал действие в окне станции. Правила и результаты — в LabResearch, здесь запуск и сообщения. */
  private onResearchAction(station: StationKind, actionId: string): void {
    const [verb, arg = ''] = actionId.split(':');
    if (this.activity) {
      this.researchPanel.say('Сначала дождитесь окончания текущего исследования.', 'warn');
      return;
    }
    if (verb === 'release') {
      if (this.creature.inLab) this.releaseCreature();
      return;
    }
    if (verb === 'report') {
      this.fileReport();
      return;
    }
    if (verb === 'feed') {
      this.startFeeding(arg as FoodId);
      return;
    }
    if (verb !== 'scan' && verb !== 'photo' && verb !== 'micro' && verb !== 'observe' && verb !== 'ability') return;
    const pos = this.stationPos(station);
    const base = { sx: pos.x, sz: pos.z, t: 0, started: true, waited: 0, attend: null, maxDist: 2.6 };
    let a: Activity | null = null;
    if (verb === 'scan') {
      const id = arg as AspectId;
      this.research.noteAppearanceTry(Date.now());
      a = {
        ...base, kind: 'scan', dir: 'appearance', id, dur: 4, started: false,
        label: id === 'size' ? 'Измерение…' : 'Осмотр…', attend: { x: TABLE_POINT.x, z: TABLE_POINT.z, heading: TABLE_POINT.heading },
      };
    } else if (verb === 'photo' || verb === 'micro') {
      const id = arg as AspectId;
      const can = this.research.canAnalyze(id, this.researchCtx().bestPhoto);
      if (!can.ok) {
        this.research.noteAppearanceTry(Date.now());
        this.syncResearch();
        this.researchPanel.refresh(this.research.stationView(station, this.researchCtx()));
        this.researchPanel.say(can.reason, 'warn');
        return;
      }
      a = {
        ...base, kind: verb, dir: 'appearance', id, dur: verb === 'photo' ? 3 : 3.5,
        label: verb === 'photo' ? 'Анализ снимка…' : 'Микроскопия…',
      };
    } else if (verb === 'observe') {
      this.sessionEvents = [];
      a = { ...base, kind: 'observe', dir: 'behavior', id: '', dur: OBSERVE_SECONDS, label: 'Наблюдение…', maxDist: 8 };
    } else {
      const id = arg as AbilityId;
      this.research.noteAbilityTry(id, Date.now());
      if (id === 'glow') {
        a = {
          ...base, kind: 'glow', dir: 'abilities', id, dur: 6, started: false, label: 'Измерение свечения…',
          attend: { x: ANALYZER_POINT.x, z: ANALYZER_POINT.z, heading: ANALYZER_POINT.heading },
        };
      } else if (id === 'traces') {
        a = { ...base, kind: 'traces', dir: 'abilities', id, dur: 20, label: 'Анализ следов…', maxDist: 8 };
      } else {
        a = { ...base, kind: 'vis', dir: 'abilities', id, dur: 6, label: 'Проверка видимости…', maxDist: 8 };
      }
    }
    if (!a) return;
    this.activity = a;
    this.hud.toggleResearch(false);
    this.hud.setPrompt(null);
    this.hud.setStudyLabel(a.started ? a.label : 'Эхолис подходит…');
    this.hud.setStudy(0);
    if (a.attend) this.creature.labAttend(a.attend.x, a.attend.z, a.attend.heading);
    else this.onActivityStart(a);
    this.syncResearch();
  }

  /** Время пошло: у проверок есть начальное действие. */
  private onActivityStart(a: Activity): void {
    if (a.kind === 'glow') this.creature.pulseGlow(a.dur);
    else if (a.kind === 'traces') {
      this.creature.labWalked = 0;
      this.creature.labPace(true);
    }
    else if (a.kind === 'vis') {
      this.creature.setOtherOnly(true);
      this.hud.toast('Эхолис пропал из виду: обычным взглядом его не увидеть');
    }
  }

  private updateActivity(dt: number): void {
    const a = this.activity;
    if (!a) return;
    const p = this.player.position;
    if (Math.hypot(p.x - a.sx, p.z - a.sz) > a.maxDist) {
      this.endActivity('Исследование прервано: вы отошли слишком далеко');
      return;
    }
    if (a.attend && !this.creature.attentionReached) {
      // Время идёт, только пока Эхолис стоит у станции. Если его что-то спугнуло, зовём снова.
      if (!this.creature.attending) this.creature.labAttend(a.attend.x, a.attend.z, a.attend.heading);
      a.waited += dt;
      if (a.waited > ATTEND_WAIT) this.endActivity('Эхолис не подошёл. Попробуйте ещё раз');
      return;
    }
    if (!a.started) {
      a.started = true;
      this.hud.setStudyLabel(a.label);
      this.onActivityStart(a);
    }
    a.t += dt;
    if (a.kind === 'feed') {
      this.hud.setStudy(Math.min(0.95, a.t / a.dur)); // закончится, когда Эхолис доиграет реакцию
      return;
    }
    this.hud.setStudy(Math.min(1, a.t / a.dur));
    if (a.t >= a.dur) this.finishActivity(a);
  }

  /** Прекращает действие и возвращает всё как было. message пустой — без сообщения. */
  private endActivity(message: string): void {
    const a = this.activity;
    if (!a) return;
    this.activity = null;
    this.creature.labRelease();
    this.creature.labPace(false);
    this.creature.setOtherOnly(false);
    this.hud.setStudy(null);
    if (message) this.hud.toast(message);
    this.syncResearch();
  }

  private finishActivity(a: Activity): void {
    const now = Date.now();
    let text = '';
    let ok = true;
    switch (a.kind) {
      case 'scan':
      case 'photo':
      case 'micro': {
        const id = a.id as AspectId;
        const fresh = this.research.recordAspect(id, now);
        text = aspectDef(id).label + (fresh ? ': изучено' : ': подтверждено');
        break;
      }
      case 'observe': {
        const n = this.research.recordBehaviorSession(this.sessionEvents, now);
        text = n > 0 ? 'Наблюдение завершено. Записано реакций: ' + n : 'Наблюдение завершено: ничего нового не замечено';
        break;
      }
      case 'glow':
      case 'vis': {
        const id = a.id as AbilityId;
        const fresh = this.research.recordAbility(id, now);
        text = abilityDef(id).name + (fresh ? ': изучено' : ': подтверждено');
        break;
      }
      case 'traces': {
        const id = a.id as AbilityId;
        if (this.creature.labWalked >= TRACE_WALK_NEEDED) {
          const fresh = this.research.recordAbility(id, now);
          text = abilityDef(id).name + (fresh ? ': изучено' : ': подтверждено');
        } else {
          ok = false;
          text = 'Недостаточно данных: Эхолис почти не ходил. Повторите проверку';
        }
        break;
      }
      case 'feed':
        return; // кормление заканчивается само, см. finishFeeding
    }
    this.endActivity('');
    if (ok) this.hud.notify('Исследование', text);
    else this.hud.toast(text);
    this.saveNow();
  }

  /** Эхолис что-то сделал в лаборатории: если идёт наблюдение, событие записывается. */
  private onLabEvent(kind: BehaviorKind): void {
    if (this.activity?.kind !== 'observe') return;
    if (this.sessionEvents.includes(kind)) return;
    this.sessionEvents.push(kind);
    this.hud.toast('Замечено: ' + BEHAVIOR_TEXT[kind]);
  }

  private startFeeding(food: FoodId): void {
    if (!this.creature.inLab) return;
    if (this.researchCtx().sated) {
      this.researchPanel.say('Эхолис сыт: подождите немного, пробы пока не засчитываются.', 'warn');
      return;
    }
    const reaction = rollReaction(food, Math.random);
    const pos = this.stationPos('feeding');
    const a: Activity = {
      kind: 'feed', dir: 'feeding', id: food, label: 'Эхолис пробует образец…', dur: 9, t: 0,
      sx: pos.x, sz: pos.z, maxDist: Infinity, attend: null, started: true, waited: 0,
    };
    if (!this.creature.labFeed(reaction, () => this.finishFeeding(food, reaction))) return;
    this.activity = a;
    this.hud.toggleResearch(false);
    this.hud.setPrompt(null);
    this.hud.setStudyLabel(a.label);
    this.hud.setStudy(0);
    this.syncResearch();
  }

  private finishFeeding(food: FoodId, reaction: 'eat' | 'sniff_refuse' | 'interest'): void {
    const now = Date.now();
    this.research.recordFeeding(food, reaction, now);
    if (reaction === 'eat') this.eatStamps.push(now);
    if (this.activity?.kind === 'feed') {
      this.activity = null;
      this.hud.setStudy(null);
    }
    this.hud.toast(foodDef(food).name + ': ' + REACTION_TEXT[reaction].toLowerCase());
    this.syncResearch();
    this.saveNow();
  }

  /** Итоговый отчёт: только когда завершены все четыре направления. Открывает название существа. */
  private fileReport(): void {
    if (!this.research.fileReport()) {
      this.researchPanel.say('Сначала нужно завершить все четыре направления.', 'warn');
      return;
    }
    this.journal.markStudied(ECHOLIS.id);
    this.syncResearch();
    this.hud.toggleResearch(false);
    this.hud.notify('Существо изучено', ECHOLIS.name);
    this.saveNow();
  }

  // ---- камера и журнал ------------------------------------------------------------------------------------------

  private refreshJournal(): void {
    this.hud.setJournal(this.journal.cards(), (id) => this.photos.get(id));
  }

  private toggleCamera(): void {
    if (this.camTool.active) {
      this.exitCamera();
      return;
    }
    if (this.trans || this.hud.panelOpen) return;
    if (this.inside) {
      this.hud.toast('Камера работает только снаружи');
      return;
    }
    this.enterCamera();
  }

  private enterCamera(): void {
    this.camTool.enter();
    this.rig.setFirstPerson(true);
    this.player.setBodyVisible(false);
    this.lantern.setFirstPerson(true);
    this.hud.setCameraMode(true);
    this.camOverlay.reset();
    this.syncCameraFrame();
    this.hud.toast('Камера включена');
  }

  private exitCamera(): void {
    this.camTool.exit();
    this.shotRequested = false;
    this.pendingShot = null;
    this.rig.setFirstPerson(false);
    this.player.face(this.rig.yaw + Math.PI); // персонаж смотрит туда же, куда смотрела камера
    this.player.setBodyVisible(true);
    this.lantern.setFirstPerson(false);
    this.hud.setCameraMode(false);
    this.camOverlay.reset();
  }

  /** Рамка видоискателя берётся из разметки: что видит игрок в рамке, то и проверяется и попадает на снимок. */
  private syncCameraFrame(): void {
    this.camTool.setFrame(this.camOverlay.frameRect(), window.innerWidth, window.innerHeight);
  }

  /** Раз в кадр: режим камеры (проверка рамки) и наблюдения. Все проверки внутри сами редкие (4–8 раз в секунду). */
  private updateCamera(dt: number): void {
    const busy = this.inside || this.trans !== null || this.hud.panelOpen;
    if (this.camTool.active && busy) this.exitCamera(); // панель, лаборатория или переход закрывают камеру

    if (this.camTool.active) {
      this.camOverlay.setState(this.camTool.update(dt, this.creature, this.perception.mode));
      if (this.shotRequested) {
        // Окончательная оценка делается на момент затвора, по тому же положению камеры, что будет отрисовано.
        this.shotRequested = false;
        this.camTool.startCooldown();
        const st = this.camTool.evaluate(this.creature, this.perception.mode);
        if (st.kind === 'ready' && st.quality && st.creatureId) {
          this.pendingShot = { quality: st.quality, creatureId: st.creatureId };
        } else {
          this.hud.toast(st.kind === 'off' ? 'Существо не в рамке: снимок не засчитан' : 'В кадре нет существ: снимок не засчитан');
        }
      }
    }
    this.observer.update(dt, this.creature, this.perception.mode, this.player.position, !busy);
  }

  /** Нажатие затвора (кнопка или клавиша). Сам снимок делается в tick, после рендера. */
  private takePhoto(): void {
    if (!this.camTool.active || this.shotRequested || this.pendingShot || !this.camTool.cooledDown) return;
    if (this.inside || this.trans || this.hud.panelOpen) return;
    if (settings.vibration) navigator.vibrate?.(15);
    this.shotRequested = true;
  }

  private finishShot(shot: { quality: PhotoQuality; creatureId: string }): void {
    const url = this.camTool.capture(this.renderer.domElement);
    if (!url) {
      this.hud.toast('Не удалось сделать снимок');
      return;
    }
    this.camOverlay.flash();
    const meta: PhotoMeta = { id: newPhotoId(), creatureId: shot.creatureId, quality: shot.quality, takenAt: Date.now() };
    // Картинка пишется в отдельный слот. Если места нет, основное сохранение от этого не страдает, а снимок
    // остаётся в журнале до закрытия страницы.
    const stored = this.photos.put(meta.id, url);
    const res = this.journal.addPhoto(meta);
    for (const d of res.dropped) this.photos.remove(d.id);

    if (res.dropped.some((d) => d.id === meta.id)) {
      this.hud.toast('Снимок хуже тех, что уже есть в журнале: не сохранён');
    } else {
      this.camOverlay.showThumb(url, meta.quality);
      if (res.first) this.hud.notify('Новая запись в журнале', 'Неизвестное существо');
      else this.hud.notify('Фото сделано', 'Качество: ' + QUALITY_LABEL[meta.quality].toLowerCase());
      if (stored === 'memory' && this.saves.persistent) {
        window.setTimeout(() => this.hud.toast('Память устройства заполнена: снимок сохранится только до перезапуска'), 1600);
      }
    }
    this.refreshJournal();
    this.saveNow();
  }

  /** Observer увидел событие: записываем его в журнал. */
  private onObservation(creatureId: string, kind: ObservationKind): void {
    const { firstTime } = this.journal.addObservation(creatureId, kind);
    if (firstTime && this.journal.isUnlocked(creatureId)) this.hud.toast('В журнале новое наблюдение');
    this.refreshJournal();
    this.saveNow();
  }
}
