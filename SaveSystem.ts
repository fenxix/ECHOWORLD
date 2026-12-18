import type { PerceptionMode } from './Perception';
import type { SaveBackend } from './SaveStorage';
import { DEFAULT_INVENTORY_CAPACITY } from './ResourceTypes';
import { MAX_INGREDIENT } from './LabTypes';
import { parseCodex, type CodexSave } from './Journal';
import { PHOTO_SLOT_PREFIX } from './PhotoTypes';
import { emptyResearchSave, parseResearch, type ResearchSave } from './LabResearch';

/** Текущая версия формата. Менять при любом несовместимом изменении SaveData и добавлять шаг в migrate(). */
export const SAVE_VERSION = 5;

const SLOT_MAIN = 'save';
/** Сюда уезжает сохранение, которое не удалось прочитать, чтобы автосохранение его не затёрло молча. */
const SLOT_REJECTED = 'save.rejected';

/** Инвентарь и собранные объекты мира. */
export interface InventorySave {
  capacity: number;
  /** Количество каждого ресурса по его типу. */
  counts: Record<string, number>;
  /** id уже собранных объектов в мире. */
  collected: string[];
}

/** Купленные ингредиенты и собранные устройства. Хранятся отдельно от ресурсов рюкзака. */
export interface GearSave {
  /** Количество каждого ингредиента по его id. */
  ingredients: Record<string, number>;
  /** Количество каждого устройства по его id. */
  devices: Record<string, number>;
  /** Фонарь включён. */
  lantern: boolean;
}

/** То, что хранится в сохранении. Только данные, никаких объектов three.js. */
export interface SaveData {
  version: number;
  /** Время записи, мс с 1970 года (для отладки). */
  savedAt: number;
  player: { x: number; z: number };
  perception: PerceptionMode;
  /** id изученных существ (так хранилось в версиях 1–3; оставлено для совместимости). */
  creatures: string[];
  inventory: InventorySave;
  gear: GearSave;
  /** Журнал существ: снимки (только описания), наблюдения, состояние изучения. Сами картинки лежат в слотах photo.*. */
  codex: CodexSave;
  /**
   * Исследования в лаборатории: находится ли Эхолис в лаборатории (и где он стоит снаружи), прогресс по четырём
   * направлениям, результаты кормления, число проведённых действий. Добавлено в версии 5.
   */
  research: ResearchSave;
}

export type LoadResult =
  | { status: 'none' }
  | { status: 'loaded'; data: SaveData }
  | { status: 'invalid'; reason: string }
  | { status: 'unavailable' };

type ParseResult = { ok: true; data: SaveData } | { ok: false; reason: string };

const MAX_COORD = 1000; // защита от мусора; реальные границы мира ограничивает сам Player
const MAX_CREATURES = 1000;
const MAX_CAPACITY = 1000;
const MAX_COLLECTED = 5000;
const MAX_RESOURCE_KINDS = 50;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCoord(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
}

/**
 * Приводит сохранение старого формата к текущему, шаг за шагом (v1 → v2 → ...).
 * v1 → v2: добавлен инвентарь. Существа, позиция и восприятие переходят без изменений.
 * v2 → v3: добавлены ингредиенты и устройства лаборатории (у старых сохранений их нет — пустой набор).
 * v3 → v4: добавлен журнал со снимками и наблюдениями. Каждое существо из старого списка creatures остаётся
 *          изученным (запись без снимков), всё остальное переходит без изменений.
 * v4 → v5: добавлен раздел исследований лаборатории (положение Эхолиса, прогресс, результаты кормления). У старых
 *          сохранений он пустой: Эхолис в лесу, ничего не исследовано. Остальное переходит без изменений.
 * При появлении v6 добавить сюда ещё один `if (o.version === 5) { ... }`.
 */
function migrate(obj: Record<string, unknown>): Record<string, unknown> {
  let o = obj;
  if (o.version === 1) {
    o = { ...o, version: 2, inventory: { capacity: DEFAULT_INVENTORY_CAPACITY, counts: {}, collected: [] } };
  }
  if (o.version === 2) {
    o = { ...o, version: 3, gear: emptyGear() };
  }
  if (o.version === 3) {
    const ids = Array.isArray(o.creatures) ? o.creatures.filter((c): c is string => typeof c === 'string') : [];
    const records = [...new Set(ids)].map((id) => ({
      id, status: 'studied', firstSeenAt: 0, photos: [], observations: [], revealed: [],
    }));
    o = { ...o, version: 4, codex: { records } };
  }
  if (o.version === 4) {
    o = { ...o, version: 5, research: emptyResearchSave() };
  }
  return o;
}

function emptyGear(): GearSave {
  return { ingredients: {}, devices: {}, lantern: false };
}

/** Оставляет только целые числа 0..MAX_INGREDIENT, ноль отбрасывает. Мусор не отклоняет сохранение целиком. */
function cleanCounts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(v)) return out;
  for (const [key, n] of Object.entries(v).slice(0, MAX_RESOURCE_KINDS)) {
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) out[key] = Math.min(n, MAX_INGREDIENT);
  }
  return out;
}

/** Снаряжение разбирается мягко: повреждённый раздел превращается в пустой, а не стирает весь прогресс. */
function parseGear(v: unknown): GearSave {
  if (!isRecord(v)) return emptyGear();
  return {
    ingredients: cleanCounts(v.ingredients),
    devices: cleanCounts(v.devices),
    lantern: v.lantern === true,
  };
}

function parseInventory(v: unknown): InventorySave | null {
  if (!isRecord(v)) return null;
  const cap = v.capacity;
  if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1 || cap > MAX_CAPACITY) return null;

  const counts = v.counts;
  if (!isRecord(counts)) return null;
  const entries = Object.entries(counts);
  if (entries.length > MAX_RESOURCE_KINDS) return null;
  for (const [, n] of entries) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_CAPACITY) return null;
  }

  const collected = v.collected;
  if (!Array.isArray(collected) || collected.length > MAX_COLLECTED || !collected.every((c) => typeof c === 'string')) {
    return null;
  }
  return {
    capacity: cap,
    counts: Object.fromEntries(entries as [string, number][]),
    collected: [...new Set(collected as string[])],
  };
}

/** Разбор и проверка сохранения. Не бросает исключений. */
export function parseSave(raw: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'не JSON' };
  }
  if (!isRecord(parsed)) return { ok: false, reason: 'неверная структура' };

  const v = parsed.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { ok: false, reason: 'нет версии' };
  if (v > SAVE_VERSION) return { ok: false, reason: 'сохранение из более новой версии игры' };

  const obj = migrate(parsed);
  const player = obj.player;
  if (!isRecord(player) || !isCoord(player.x) || !isCoord(player.z)) {
    return { ok: false, reason: 'неверная позиция игрока' };
  }
  if (obj.perception !== 'normal' && obj.perception !== 'other') {
    return { ok: false, reason: 'неверное восприятие' };
  }
  const list = obj.creatures;
  if (!Array.isArray(list) || list.length > MAX_CREATURES || !list.every((c) => typeof c === 'string')) {
    return { ok: false, reason: 'неверный список существ' };
  }

  const inventory = parseInventory(obj.inventory);
  if (!inventory) return { ok: false, reason: 'неверный инвентарь' };

  return {
    ok: true,
    data: {
      version: SAVE_VERSION,
      savedAt: typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : 0,
      player: { x: player.x, z: player.z },
      perception: obj.perception,
      creatures: [...new Set(list as string[])],
      inventory,
      gear: parseGear(obj.gear),
      codex: parseCodex(obj.codex),
      // Разбирается мягко: повреждённый раздел исследований становится пустым и не уничтожает остальной прогресс.
      research: parseResearch(obj.research),
    },
  };
}

/** Читает и пишет SaveData через любой SaveBackend. Ошибки хранилища наружу не выбрасывает. */
export class SaveManager {
  constructor(private readonly backend: SaveBackend) {}

  /** false — сохранение между запусками невозможно. */
  get persistent(): boolean {
    return this.backend.persistent;
  }

  load(): LoadResult {
    let raw: string | null;
    try {
      raw = this.backend.read(SLOT_MAIN);
    } catch {
      return { status: 'unavailable' };
    }
    if (raw === null) return { status: 'none' };

    const res = parseSave(raw);
    if (res.ok) return { status: 'loaded', data: res.data };

    // Не удаляем непонятное сохранение, а откладываем в сторону: игра стартует с нуля,
    // а данные можно достать вручную (или они вернутся после обновления игры).
    this.backend.write(SLOT_REJECTED, raw);
    this.backend.remove(SLOT_MAIN);
    return { status: 'invalid', reason: res.reason };
  }

  /** true — записано. При ошибке прежнее сохранение остаётся нетронутым. */
  save(data: SaveData): boolean {
    try {
      return this.backend.write(SLOT_MAIN, JSON.stringify(data));
    } catch {
      return false;
    }
  }

  /** Удаляет только данные ECHO WORLDS (вместе с фотографиями). true — всё удалено. */
  clear(): boolean {
    const a = this.backend.remove(SLOT_MAIN);
    const b = this.backend.remove(SLOT_REJECTED);
    let c = true;
    for (const slot of this.backend.list(PHOTO_SLOT_PREFIX)) c = this.backend.remove(slot) && c;
    return a && b && c;
  }
}
