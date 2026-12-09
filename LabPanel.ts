import { RESOURCE_DEFS, resourceDef, type ResourceType } from './ResourceTypes';
import {
  DEVICE_DEFS, INGREDIENT_DEFS, MAX_INGREDIENT, ingredientDef, missingIngredients, missingResources,
  type DeviceDef, type DeviceId, type IngredientDef, type IngredientId,
} from './LabTypes';

/** Откуда панель берёт числа. Игровую логику она не знает: только показывает и сообщает о нажатиях. */
export interface LabState {
  resource(type: ResourceType): number;
  ingredient(id: IngredientId): number;
  device(id: DeviceId): number;
}

export type MessageKind = 'ok' | 'warn';
export type Tab = 'shop' | 'craft';

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(cls: string, mini = false): HTMLElement {
  return make('span', 'ico ' + cls + (mini ? ' mini' : ''));
}

function button(cls: string, text: string): HTMLButtonElement {
  const b = make('button', 'btn ' + cls, text);
  b.type = 'button';
  b.tabIndex = -1; // чтобы пробел и Enter не нажимали кнопку повторно
  return b;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

interface CostChip {
  node: HTMLElement;
  type: ResourceType;
  n: number;
}

interface ShopRow {
  def: IngredientDef;
  own: HTMLElement;
  buy: HTMLButtonElement;
  chips: CostChip[];
}

interface Req {
  id: IngredientId;
  n: number;
  row: HTMLElement;
  have: HTMLElement;
}

interface CraftBlock {
  def: DeviceDef;
  block: HTMLElement;
  pill: HTMLElement;
  reqs: Req[];
  state: HTMLElement;
  build: HTMLButtonElement;
}

/**
 * Окно лаборатории с двумя вкладками: «Магазин» и «Сборка». Вся разметка строится один раз,
 * дальше refresh() только меняет числа и состояние кнопок — ничего не пересоздаётся, прокрутка не сбрасывается.
 * Кнопки реагируют на click (а не на pointerdown), чтобы касание, начатое для прокрутки списка, не покупало.
 * Недоступные кнопки выглядят выключенными, но нажатие объясняет, чего не хватает (решение принимает игра).
 */
export class LabPanel {
  onBuy: (id: IngredientId) => void = () => {};
  onCraft: (id: DeviceId) => void = () => {};
  onClose: () => void = () => {};

  private readonly resCounts = new Map<ResourceType, HTMLElement>();
  private readonly ingCounts = new Map<IngredientId, HTMLElement>();
  private readonly shop = new Map<IngredientId, ShopRow>();
  private readonly craft = new Map<DeviceId, CraftBlock>();
  private readonly tabs = new Map<Tab, HTMLElement>();
  private readonly panes = new Map<Tab, HTMLElement>();
  private readonly msg: HTMLElement;
  private msgTimer = 0;
  private selected: DeviceId = DEVICE_DEFS[0].id;

  constructor(root: HTMLElement, private readonly state: LabState) {
    root.innerHTML = `
      <div class="panel labpanel">
        <div class="head"><span>Лаборатория</span><button class="btn close" type="button" tabindex="-1">✕</button></div>
        <div class="labbody">
          <div class="labside">
            <div class="stkt">Ресурсы</div><div class="stk res"></div>
            <div class="stkt">Компоненты</div><div class="stk ing"></div>
          </div>
          <div class="labmain">
            <div class="tabs"></div>
            <div class="labmsg" role="status" aria-live="polite"></div>
            <div class="pane shop"></div>
            <div class="pane craft"></div>
          </div>
        </div>
      </div>`;
    const q = (sel: string): HTMLElement => {
      const node = root.querySelector<HTMLElement>(sel);
      if (!node) throw new Error('Лаборатория: нет элемента ' + sel);
      return node;
    };
    this.msg = q('.labmsg');
    q('.head .close').addEventListener('click', () => this.onClose());

    this.buildStock(q('.stk.res'), q('.stk.ing'));
    this.buildTabs(q('.tabs'));
    this.panes.set('shop', q('.pane.shop'));
    this.panes.set('craft', q('.pane.craft'));
    this.buildShop(q('.pane.shop'));
    this.buildCraft(q('.pane.craft'));
    this.setTab('shop');
    this.select(this.selected);
    this.refresh();
  }

  /** Вызывать при открытии: свежие числа и чистое сообщение. tab — сразу открыть нужную вкладку (иначе остаётся прежняя). */
  show(tab?: Tab): void {
    window.clearTimeout(this.msgTimer);
    this.msg.className = 'labmsg';
    if (tab) this.setTab(tab);
    this.refresh();
  }

  /** Сообщение внутри окна (обычные уведомления игры за затемнением не видны). */
  say(text: string, kind: MessageKind): void {
    this.msg.textContent = text;
    this.msg.className = 'labmsg show ' + kind;
    window.clearTimeout(this.msgTimer);
    this.msgTimer = window.setTimeout(() => this.msg.classList.remove('show'), 2800);
  }

  /** Обновляет числа, цены и кнопки. Вызывать только при изменении данных. */
  refresh(): void {
    for (const [type, node] of this.resCounts) setText(node, String(this.state.resource(type)));
    for (const [id, node] of this.ingCounts) setText(node, String(this.state.ingredient(id)));

    for (const row of this.shop.values()) {
      const owned = this.state.ingredient(row.def.id);
      setText(row.own, 'У вас: ' + owned);
      for (const chip of row.chips) {
        chip.node.classList.toggle('lack', this.state.resource(chip.type) < chip.n);
      }
      const can = missingResources(row.def.cost, (t) => this.state.resource(t)).length === 0 && owned < MAX_INGREDIENT;
      row.buy.classList.toggle('off', !can);
      row.buy.setAttribute('aria-disabled', String(!can));
    }

    for (const c of this.craft.values()) {
      const owned = this.state.device(c.def.id);
      const done = owned >= c.def.maxOwned;
      for (const r of c.reqs) {
        const have = this.state.ingredient(r.id);
        setText(r.have, have + ' / ' + r.n);
        r.row.classList.toggle('lack', have < r.n);
      }
      const ready = missingIngredients(c.def.needs, (i) => this.state.ingredient(i)).length === 0;
      c.block.classList.toggle('done', done);
      setText(c.state, done ? 'Собрано — устройство в рюкзаке' : ready ? 'Всё необходимое есть' : 'Не хватает компонентов');
      c.state.classList.toggle('ok', done || ready);
      setText(c.build, done ? 'Уже собрано' : 'Собрать');
      const can = ready && !done;
      c.build.classList.toggle('off', !can);
      c.build.setAttribute('aria-disabled', String(!can));
      c.pill.classList.toggle('have', done);
    }
  }

  private buildStock(res: HTMLElement, ing: HTMLElement): void {
    for (const d of RESOURCE_DEFS) {
      const count = make('b', 'n', '0');
      res.appendChild(this.stockRow(icon(d.icon, true), d.name, count));
      this.resCounts.set(d.type, count);
    }
    for (const d of INGREDIENT_DEFS) {
      const count = make('b', 'n', '0');
      ing.appendChild(this.stockRow(icon(d.icon, true), d.name, count));
      this.ingCounts.set(d.id, count);
    }
  }

  private stockRow(ico: HTMLElement, name: string, count: HTMLElement): HTMLElement {
    const row = make('div', 'stkrow');
    row.append(ico, make('span', 'nm', name), count);
    return row;
  }

  private buildTabs(host: HTMLElement): void {
    const defs: [Tab, string][] = [['shop', 'Магазин'], ['craft', 'Сборка']];
    for (const [id, label] of defs) {
      const b = button('tab', label);
      b.addEventListener('click', () => this.setTab(id));
      this.tabs.set(id, b);
      host.appendChild(b);
    }
  }

  private setTab(tab: Tab): void {
    for (const [id, node] of this.tabs) node.classList.toggle('on', id === tab);
    for (const [id, node] of this.panes) node.classList.toggle('on', id === tab);
  }

  private buildShop(host: HTMLElement): void {
    host.classList.add('list');
    for (const def of INGREDIENT_DEFS) {
      const row = make('div', 'shoprow');
      const txt = make('div', 'txt');
      const chips: CostChip[] = [];
      const costs = make('div', 'costs');
      for (const c of def.cost) {
        const chip = make('span', 'cost');
        chip.append(icon(resourceDef(c.type).icon, true), document.createTextNode(resourceDef(c.type).name + ' ×' + c.n));
        costs.appendChild(chip);
        chips.push({ node: chip, type: c.type, n: c.n });
      }
      txt.append(make('div', 'name', def.name), make('div', 'meta', def.desc), costs);

      const side = make('div', 'side');
      const own = make('div', 'own', 'У вас: 0');
      const buy = button('buy', 'Купить');
      buy.addEventListener('click', () => this.onBuy(def.id));
      side.append(own, buy);

      row.append(icon(def.icon), txt, side);
      host.appendChild(row);
      this.shop.set(def.id, { def, own, buy, chips });
    }
  }

  private buildCraft(host: HTMLElement): void {
    const picker = make('div', 'picker');
    host.appendChild(picker);
    for (const def of DEVICE_DEFS) {
      const pill = button('pill', '');
      pill.append(icon(def.icon, true), document.createTextNode(def.name));
      pill.addEventListener('click', () => this.select(def.id));
      picker.appendChild(pill);

      const block = make('div', 'crdev');
      const scroll = make('div', 'crscroll');
      const head = make('div', 'crhead');
      head.append(icon(def.icon), make('div', 'name', def.name));
      const reqs: Req[] = [];
      const list = make('div', 'reqs');
      for (const n of def.needs) {
        const row = make('div', 'req');
        const have = make('b', 'have', '0 / ' + n.n);
        row.append(icon(ingredientDef(n.id).icon, true), make('span', 'nm', ingredientDef(n.id).name), have);
        list.appendChild(row);
        reqs.push({ id: n.id, n: n.n, row, have });
      }
      scroll.append(head, make('div', 'crdesc', def.desc), make('div', 'creffect', def.effect), make('div', 'crtitle', 'Нужно:'), list);

      const foot = make('div', 'crfoot');
      const state = make('div', 'crstate');
      const build = button('build', 'Собрать');
      build.addEventListener('click', () => this.onCraft(def.id));
      foot.append(state, build);

      block.append(scroll, foot);
      host.appendChild(block);
      this.craft.set(def.id, { def, block, pill, reqs, state, build });
    }
  }

  private select(id: DeviceId): void {
    this.selected = id;
    for (const [key, c] of this.craft) {
      c.block.classList.toggle('on', key === id);
      c.pill.classList.toggle('on', key === id);
    }
  }
}
