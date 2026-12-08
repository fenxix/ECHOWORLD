import { resourceDef, type ResourceType } from './ResourceTypes';

export type IngredientId = 'casing' | 'energy_core' | 'light_cell' | 'connectors';
export type DeviceId = 'echo_scanner' | 'lantern';

/** Классы иконок в интерфейсе (см. style.css). */
export type IngredientIcon = 'hull' | 'core' | 'lamp' | 'joint';
export type DeviceIcon = 'scanner' | 'lantern';

export interface ResourceCost {
  type: ResourceType;
  n: number;
}

export interface IngredientDef {
  id: IngredientId;
  name: string;
  icon: IngredientIcon;
  desc: string;
  /** Цена в собранных ресурсах. */
  cost: readonly ResourceCost[];
}

export interface IngredientNeed {
  id: IngredientId;
  n: number;
}

export interface DeviceDef {
  id: DeviceId;
  name: string;
  icon: DeviceIcon;
  desc: string;
  /** Что делает устройство, одной фразой. */
  effect: string;
  needs: readonly IngredientNeed[];
  /** Сколько штук можно собрать. Устройства — постоянные инструменты, дубликаты не нужны. */
  maxOwned: number;
}

/** Предел запаса одного ингредиента (защита от переполнения и мусора в сохранении). */
export const MAX_INGREDIENT = 99;

/**
 * Цены подобраны под ограниченный мир: всего 14 ветвей, 6 эхо-кристаллов и 5 светогрибов.
 * Оба устройства вместе стоят 10 ветвей, 4 кристалла и 2 гриба — остаётся запас.
 */
export const INGREDIENT_DEFS: readonly IngredientDef[] = [
  {
    id: 'casing', name: 'Корпус устройства', icon: 'hull', desc: 'Прочная основа любого прибора.',
    cost: [{ type: 'branch', n: 3 }],
  },
  {
    id: 'energy_core', name: 'Энергетическое ядро', icon: 'core', desc: 'Накапливает эхо-энергию.',
    cost: [{ type: 'echo_crystal', n: 2 }],
  },
  {
    id: 'light_cell', name: 'Световой элемент', icon: 'lamp', desc: 'Мягко светится без нагрева.',
    cost: [{ type: 'glowshroom', n: 2 }],
  },
  {
    id: 'connectors', name: 'Соединительные детали', icon: 'joint', desc: 'Крепёж, провода и переходники.',
    cost: [{ type: 'branch', n: 2 }, { type: 'echo_crystal', n: 1 }],
  },
];

export const DEVICE_DEFS: readonly DeviceDef[] = [
  {
    id: 'echo_scanner', name: 'Эхо-сканер', icon: 'scanner',
    desc: 'Улавливает отголоски скрытого мира.',
    effect: 'На 15 секунд показывает поблизости необычные следы и скрытые ресурсы. Существ и объекты полностью не раскрывает.',
    needs: [{ id: 'casing', n: 1 }, { id: 'energy_core', n: 1 }, { id: 'connectors', n: 1 }],
    maxOwned: 1,
  },
  {
    id: 'lantern', name: 'Светильник', icon: 'lantern',
    desc: 'Переносной источник мягкого света.',
    effect: 'Создаёт мягкое освещение вокруг игрока. Включается и выключается в рюкзаке или клавишей F.',
    needs: [{ id: 'casing', n: 1 }, { id: 'light_cell', n: 1 }, { id: 'connectors', n: 1 }],
    maxOwned: 1,
  },
];

export function ingredientDef(id: IngredientId): IngredientDef {
  const def = INGREDIENT_DEFS.find((d) => d.id === id);
  if (!def) throw new Error('Неизвестный ингредиент: ' + id);
  return def;
}

export function deviceDef(id: DeviceId): DeviceDef {
  const def = DEVICE_DEFS.find((d) => d.id === id);
  if (!def) throw new Error('Неизвестное устройство: ' + id);
  return def;
}

export function isIngredientId(v: string): v is IngredientId {
  return INGREDIENT_DEFS.some((d) => d.id === v);
}

export function isDeviceId(v: string): v is DeviceId {
  return DEVICE_DEFS.some((d) => d.id === v);
}

/** Каких ресурсов не хватает для цены. Пустой список — всего хватает. */
export function missingResources(cost: readonly ResourceCost[], have: (t: ResourceType) => number): ResourceCost[] {
  const out: ResourceCost[] = [];
  for (const c of cost) {
    const short = c.n - have(c.type);
    if (short > 0) out.push({ type: c.type, n: short });
  }
  return out;
}

/** Каких ингредиентов не хватает для сборки. Пустой список — всего хватает. */
export function missingIngredients(needs: readonly IngredientNeed[], have: (id: IngredientId) => number): IngredientNeed[] {
  const out: IngredientNeed[] = [];
  for (const n of needs) {
    const short = n.n - have(n.id);
    if (short > 0) out.push({ id: n.id, n: short });
  }
  return out;
}

/** «Ветви ×2, Эхо-кристалл ×1» — для сообщений. */
export function describeResources(list: readonly ResourceCost[]): string {
  return list.map((c) => resourceDef(c.type).name + ' ×' + c.n).join(', ');
}

/** «Корпус устройства ×1» — для сообщений. */
export function describeIngredients(list: readonly IngredientNeed[]): string {
  return list.map((n) => ingredientDef(n.id).name + ' ×' + n.n).join(', ');
}

/** Строка ингредиента в рюкзаке (Hud ничего не знает про игровую логику). */
export interface IngredientRow {
  id: IngredientId;
  name: string;
  icon: IngredientIcon;
  count: number;
}

/** Строка устройства в рюкзаке. Состояние и подпись кнопки считает Game. */
export interface DeviceRow {
  id: DeviceId;
  name: string;
  icon: DeviceIcon;
  owned: boolean;
  status: string;
  actionLabel: string;
  actionEnabled: boolean;
}
