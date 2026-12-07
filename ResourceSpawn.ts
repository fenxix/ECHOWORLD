import type { ResourceType } from './ResourceTypes';

/** Круг на земле: дерево, камень или зона, куда ресурсы ставить нельзя. */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

export interface TreeAnchor extends Obstacle {
  big: boolean;
}

export interface ResourceSpot {
  /** Стабильный id вида «branch-3». Хранится в сохранении, поэтому раскладка должна быть детерминированной. */
  id: string;
  type: ResourceType;
  x: number;
  z: number;
  yaw: number;
  tilt: number;
}

export interface SpawnInput {
  trees: TreeAnchor[];
  rocks: Obstacle[];
  /** Все препятствия леса (деревья и камни) — ресурс не должен попадать внутрь. */
  obstacles: Obstacle[];
  /** Дополнительные запретные зоны (например, вокруг большого эхо-кристалла). */
  avoid: Obstacle[];
}

export const SPAWN = {
  branches: 14,
  crystals: 6,
  mushrooms: 5,
  /** Ближе этого расстояния от точки старта (0, 0) ресурсов нет. */
  minStart: 15,
  /** Мир ограничен 70 м от центра (Player.LIMIT); берём с запасом, чтобы ресурс был достижим. */
  edge: 68,
  /** Зазор до деревьев и камней, чтобы к ресурсу можно было подойти. */
  clearance: 0.6,
  /** Минимум между двумя ресурсами. */
  spacing: 3.5,
};

// Направление тени от солнца (солнце в Game.ts стоит в точке (30, 50, 20)): тень падает в сторону (-30, -20).
const SHADOW_ANGLE = Math.atan2(-20, -30);

function mulberry(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Раскладывает ресурсы по лесу. Чистая математика без three.js: при одинаковом лесе
 * результат всегда одинаков, поэтому id из сохранения указывают на те же места.
 * - Ветви: возле любых деревьев.
 * - Эхо-кристаллы: возле камней (скальные выходы — «необычные» места).
 * - Светогрибы: у крупных деревьев, с теневой стороны.
 */
export function generateSpots(input: SpawnInput): ResourceSpot[] {
  const rand = mulberry(90210);
  const spots: ResourceSpot[] = [];

  const free = (x: number, z: number): boolean => {
    const d = Math.hypot(x, z);
    if (d < SPAWN.minStart || d > SPAWN.edge) return false;
    for (const o of input.obstacles) if (Math.hypot(o.x - x, o.z - z) < o.r + SPAWN.clearance) return false;
    for (const o of input.avoid) if (Math.hypot(o.x - x, o.z - z) < o.r) return false;
    for (const s of spots) if (Math.hypot(s.x - x, s.z - z) < SPAWN.spacing) return false;
    return true;
  };

  const make = (
    type: ResourceType, count: number, anchors: Obstacle[], near: number, far: number, angle?: () => number,
  ): void => {
    if (anchors.length === 0) return;
    let made = 0;
    for (let tries = 0; made < count && tries < count * 80; tries++) {
      const a = anchors[Math.floor(rand() * anchors.length)];
      const ang = angle ? angle() : rand() * Math.PI * 2;
      const dist = a.r + near + rand() * (far - near);
      const x = a.x + Math.cos(ang) * dist;
      const z = a.z + Math.sin(ang) * dist;
      if (!free(x, z)) continue;
      spots.push({ id: `${type}-${made}`, type, x, z, yaw: rand() * Math.PI * 2, tilt: (rand() - 0.5) * 0.5 });
      made++;
    }
  };

  // Сначала редкие: у них меньше всего подходящих мест (крупных деревьев мало), обычные заполнят остальное.
  const bigTrees = input.trees.filter((t) => t.big);
  make('glowshroom', SPAWN.mushrooms, bigTrees.length > 0 ? bigTrees : input.trees, 0.9, 1.8,
    () => SHADOW_ANGLE + (rand() - 0.5) * 2.0);
  make('echo_crystal', SPAWN.crystals, input.rocks, 0.9, 1.8);
  make('branch', SPAWN.branches, input.trees, 0.8, 2.0);
  return spots;
}
