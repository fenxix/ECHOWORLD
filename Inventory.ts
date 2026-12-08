import type { InventorySave } from './SaveSystem';
import {
  DEFAULT_INVENTORY_CAPACITY, RARITY_LABEL, RESOURCE_DEFS, isResourceType, type ResourceType,
} from './ResourceTypes';

/** Строка инвентаря для интерфейса (Hud ничего не знает про игровую логику). */
export interface InventoryRow {
  type: ResourceType;
  name: string;
  rarity: string;
  count: number;
  icon: string;
}

/** Инвентарь: количество каждого ресурса и вместимость. Одна единица = один слот. */
export class Inventory {
  private readonly counts = new Map<ResourceType, number>();
  private cap = DEFAULT_INVENTORY_CAPACITY;
  private total = 0;

  get capacity(): number {
    return this.cap;
  }

  get used(): number {
    return this.total;
  }

  get isFull(): boolean {
    return this.total >= this.cap;
  }

  count(type: ResourceType): number {
    return this.counts.get(type) ?? 0;
  }

  /** Всё или ничего: если места на n единиц нет, ничего не добавляется и возвращается false. */
  add(type: ResourceType, n = 1): boolean {
    if (n < 1 || this.total + n > this.cap) return false;
    this.counts.set(type, this.count(type) + n);
    this.total += n;
    return true;
  }

  /** Хватает ли n единиц ресурса. */
  has(type: ResourceType, n = 1): boolean {
    return n >= 1 && this.count(type) >= n;
  }

  /** Всё или ничего: если ресурса меньше n, ничего не списывается и возвращается false. */
  remove(type: ResourceType, n = 1): boolean {
    if (!this.has(type, n)) return false;
    const left = this.count(type) - n;
    if (left > 0) this.counts.set(type, left);
    else this.counts.delete(type);
    this.total -= n;
    return true;
  }

  /** Загрузка из сохранения: неизвестные ресурсы пропускаются, содержимое никогда не превышает вместимость. */
  restore(save: InventorySave): void {
    this.counts.clear();
    this.total = 0;
    for (const [key, value] of Object.entries(save.counts)) {
      if (!isResourceType(key) || !Number.isInteger(value) || value < 1) continue;
      this.counts.set(key, value);
      this.total += value;
    }
    // Если вдруг предметов больше, чем слотов, увеличиваем вместимость, а не теряем предметы.
    this.cap = Math.max(save.capacity, this.total);
  }

  exportData(): Pick<InventorySave, 'capacity' | 'counts'> {
    const counts: Record<string, number> = {};
    for (const [type, n] of this.counts) if (n > 0) counts[type] = n;
    return { capacity: this.cap, counts };
  }

  rows(): InventoryRow[] {
    return RESOURCE_DEFS.map((d) => ({
      type: d.type,
      name: d.name,
      rarity: RARITY_LABEL[d.rarity],
      count: this.count(d.type),
      icon: d.icon,
    }));
  }
}
