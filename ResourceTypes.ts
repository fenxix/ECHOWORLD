import type { PerceptionMode } from './Perception';

export type ResourceType = 'branch' | 'echo_crystal' | 'glowshroom';
export type Rarity = 'common' | 'uncommon' | 'rare';

export interface ResourceDef {
  type: ResourceType;
  name: string;
  rarity: Rarity;
  /** В каком восприятии ресурс виден и собирается. */
  perception: PerceptionMode;
  /** Класс иконки в интерфейсе (см. style.css). */
  icon: 'branch' | 'crystal' | 'mushroom';
}

export const RARITY_LABEL: Record<Rarity, string> = {
  common: 'Обычный',
  uncommon: 'Необычный',
  rare: 'Редкий',
};

export const RESOURCE_DEFS: readonly ResourceDef[] = [
  { type: 'branch', name: 'Ветви', rarity: 'common', perception: 'normal', icon: 'branch' },
  { type: 'echo_crystal', name: 'Эхо-кристалл', rarity: 'uncommon', perception: 'other', icon: 'crystal' },
  { type: 'glowshroom', name: 'Светогриб', rarity: 'rare', perception: 'other', icon: 'mushroom' },
];

export const RESOURCE_TYPES: readonly ResourceType[] = RESOURCE_DEFS.map((d) => d.type);

export function resourceDef(type: ResourceType): ResourceDef {
  const def = RESOURCE_DEFS.find((d) => d.type === type);
  if (!def) throw new Error('Неизвестный ресурс: ' + type);
  return def;
}

export function isResourceType(v: string): v is ResourceType {
  return (RESOURCE_TYPES as readonly string[]).includes(v);
}

/** Начальная вместимость инвентаря: каждая единица ресурса занимает один слот. */
export const DEFAULT_INVENTORY_CAPACITY = 20;
