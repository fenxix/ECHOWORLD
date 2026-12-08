import type { GearSave } from './SaveSystem';
import type { Inventory } from './Inventory';
import {
  INGREDIENT_DEFS, MAX_INGREDIENT, deviceDef, ingredientDef, isDeviceId, isIngredientId, missingIngredients,
  missingResources, type DeviceId, type IngredientId, type IngredientRow,
} from './LabTypes';

export type BuyResult = { ok: true } | { ok: false; reason: 'resources' | 'limit' };
export type CraftResult = { ok: true } | { ok: false; reason: 'owned' | 'missing' };

/**
 * Купленные ингредиенты и собранные устройства. Это отдельное хранилище: ингредиенты и устройства
 * не занимают слоты рюкзака (там только собранные ресурсы). Покупка списывает ресурсы из Inventory,
 * сборка — ингредиенты отсюда. Всё или ничего: при нехватке ничего не списывается.
 */
export class Gear {
  private readonly ingredients = new Map<IngredientId, number>();
  private readonly devices = new Map<DeviceId, number>();
  private lantern = false;

  ingredientCount(id: IngredientId): number {
    return this.ingredients.get(id) ?? 0;
  }

  deviceCount(id: DeviceId): number {
    return this.devices.get(id) ?? 0;
  }

  has(id: DeviceId): boolean {
    return this.deviceCount(id) > 0;
  }

  /** Светильник включён. Без собранного светильника всегда false. */
  get lanternOn(): boolean {
    return this.lantern && this.has('lantern');
  }

  setLantern(on: boolean): void {
    this.lantern = on && this.has('lantern');
  }

  /** Покупка ингредиента за ресурсы рюкзака. */
  buy(inventory: Inventory, id: IngredientId): BuyResult {
    const def = ingredientDef(id);
    if (this.ingredientCount(id) >= MAX_INGREDIENT) return { ok: false, reason: 'limit' };
    if (missingResources(def.cost, (t) => inventory.count(t)).length > 0) return { ok: false, reason: 'resources' };
    for (const c of def.cost) inventory.remove(c.type, c.n); // наличие проверено выше, сбоя здесь быть не может
    this.ingredients.set(id, this.ingredientCount(id) + 1);
    return { ok: true };
  }

  /** Сборка устройства из ингредиентов. Ингредиенты списываются только если всё на месте. */
  craft(id: DeviceId): CraftResult {
    const def = deviceDef(id);
    if (this.deviceCount(id) >= def.maxOwned) return { ok: false, reason: 'owned' };
    if (missingIngredients(def.needs, (i) => this.ingredientCount(i)).length > 0) return { ok: false, reason: 'missing' };
    for (const n of def.needs) {
      const left = this.ingredientCount(n.id) - n.n;
      if (left > 0) this.ingredients.set(n.id, left);
      else this.ingredients.delete(n.id);
    }
    this.devices.set(id, this.deviceCount(id) + 1);
    return { ok: true };
  }

  ingredientRows(): IngredientRow[] {
    return INGREDIENT_DEFS.map((d) => ({ id: d.id, name: d.name, icon: d.icon, count: this.ingredientCount(d.id) }));
  }

  exportData(): GearSave {
    const ingredients: Record<string, number> = {};
    for (const [id, n] of this.ingredients) if (n > 0) ingredients[id] = n;
    const devices: Record<string, number> = {};
    for (const [id, n] of this.devices) if (n > 0) devices[id] = n;
    return { ingredients, devices, lantern: this.lanternOn };
  }

  /** Загрузка из сохранения: неизвестные id (удалённые из игры) пропускаются. */
  restore(save: GearSave): void {
    this.ingredients.clear();
    this.devices.clear();
    for (const [key, n] of Object.entries(save.ingredients)) {
      if (isIngredientId(key) && Number.isInteger(n) && n > 0) this.ingredients.set(key, Math.min(n, MAX_INGREDIENT));
    }
    for (const [key, n] of Object.entries(save.devices)) {
      if (isDeviceId(key) && Number.isInteger(n) && n > 0) this.devices.set(key, Math.min(n, deviceDef(key).maxOwned));
    }
    this.lantern = save.lantern && this.has('lantern');
  }
}
