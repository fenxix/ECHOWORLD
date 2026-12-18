/**
 * Исследовательская лаборатория: живой Эхолис в исследовательской зоне.
 *
 * Здесь только данные и правила (никакого three.js и DOM), поэтому файл одинаково используют лаборатория, существо,
 * журнал, сохранения и проверки. Что известно об Эхолисе, берётся только из того, что он на самом деле есть в игре
 * (модель Creature.ts, Traces.ts, Perception.ts); ничего не выдумывается.
 *
 * Четыре независимых направления: внешность, поведение, питание, способности. У каждого свой статус и прогресс.
 * Название существа остаётся «????», пока игрок не составит итоговый отчёт (для него нужны все четыре направления).
 */
import { QUALITY_RANK, type PhotoQuality } from './PhotoTypes';
import type { TraitKey } from './Journal';

// ---- геометрия исследовательской зоны (общая для интерьера и существа) ------------------------------------------------

/** Внешние границы вольера, м. Он стоит у западной стены на месте «Стола исследования существ»; стол — у его южной стороны. */
export const PEN = { x0: -8.6, x1: -4.4, z0: -4.95, z1: -1.55 } as const;
/** Толщина ограждения. Существо двигается по внутренней стороне. */
export const PEN_WALL = 0.1;
/** Внутренние границы, до которых может дотянуться тело существа целиком. */
export const PEN_IN = {
  x0: PEN.x0 + PEN_WALL, x1: PEN.x1 - PEN_WALL, z0: PEN.z0 + PEN_WALL, z1: PEN.z1 - PEN_WALL,
} as const;
/** Из каких кругов состоит тело (вдоль направления «вперёд»): голова, туловище, кончик хвоста. */
export const BODY_CIRCLES: readonly { off: number; r: number }[] = [
  { off: 0.7, r: 0.25 },
  { off: 0, r: 0.45 },
  { off: -0.95, r: 0.12 },
];
/** Где появляется существо, когда его впустили в лабораторию (внутри вольера, ближе к воротам). */
export const GATE_ENTRY = { x: -6.3, z: -2.9 } as const;
/** Подстилка для отдыха (северо-запад вольера). Существо ложится вдоль оси X. */
export const REST_SPOT = { x: -7.5, z: -4.15, heading: Math.PI / 2 } as const;
/** Миска у восточной стороны, рядом со станцией питания, и место, где стоит существо, пока ест. */
export const BOWL = { x: -5.02, z: -3.5 } as const;
export const FEED_STAND = { x: -5.75, z: -3.5, heading: Math.PI / 2 } as const;
/**
 * Куда подходит существо, когда игрок работает у стола (стол с южной стороны вольера, значит смотрит в сторону +Z)
 * и у анализатора (с восточной стороны, смотрит в сторону +X). Голова доходит до самого стекла.
 */
export const TABLE_POINT = { x: -7.0, z: -2.6, heading: 0 } as const;
export const ANALYZER_POINT = { x: -5.45, z: -2.35, heading: Math.PI / 2 } as const;

// ---- направления и статусы --------------------------------------------------------------------------------------------

export type Direction = 'appearance' | 'behavior' | 'feeding' | 'abilities';

export const DIRECTIONS: readonly { id: Direction; title: string }[] = [
  { id: 'appearance', title: 'Внешность' },
  { id: 'behavior', title: 'Поведение' },
  { id: 'feeding', title: 'Питание' },
  { id: 'abilities', title: 'Способности' },
];

export type DirStatus = 'not_started' | 'in_progress' | 'needs_more' | 'complete';

export const STATUS_TEXT: Record<DirStatus, string> = {
  not_started: 'Не начато',
  in_progress: 'В процессе',
  needs_more: 'Требуются дополнительные наблюдения',
  complete: 'Завершено',
};

// ---- внешность --------------------------------------------------------------------------------------------------------

export type AspectId = 'size' | 'body' | 'ears_tail' | 'color' | 'fur' | 'eyes';
export type AspectSource = 'table' | 'photo' | 'micro';

export interface AspectDef {
  id: AspectId;
  label: string;
  /** Что стало известно (полный текст). Показывается только после исследования. */
  value: string;
  /** Короткая форма для сводки «Внешность» в журнале. */
  short: string;
  source: AspectSource;
  /** Минимальное качество снимка, если признак изучается по снимку. */
  minQuality: PhotoQuality | null;
}

/** Значения взяты из модели существа (Creature.ts): размеры, цвета, форма ушей и хвоста. */
export const ASPECTS: readonly AspectDef[] = [
  {
    id: 'size', label: 'Размер', source: 'table', minQuality: null,
    value: 'Длина около 1,8 м вместе с хвостом (само тело около 1 м). Высота около 1 м в холке, до кончиков ушей около 1,4 м.',
    short: 'около 1,8 м с хвостом',
  },
  {
    id: 'body', label: 'Строение тела', source: 'table', minQuality: null,
    value: 'Вытянутое овальное туловище на четырёх тонких лапах. Голова округлая, сидит впереди тела.',
    short: 'вытянутое тело на четырёх лапах',
  },
  {
    id: 'ears_tail', label: 'Уши и хвост', source: 'table', minQuality: null,
    value: 'Острые стоячие уши, которые время от времени подёргиваются. Хвост длинный, в форме конуса, покачивается из стороны в сторону.',
    short: 'острые уши, длинный хвост',
  },
  {
    id: 'color', label: 'Окраска', source: 'photo', minQuality: 'medium',
    value: 'Тело и голова голубые, уши и хвост фиолетовые, лапы чуть темнее — сине-голубые.',
    short: 'голубая, уши и хвост фиолетовые',
  },
  {
    id: 'fur', label: 'Шерсть', source: 'micro', minQuality: 'medium',
    value: 'Мерцающая шерсть: поверхность слегка светится и переливается голубым.',
    short: 'мерцающая шерсть',
  },
  {
    id: 'eyes', label: 'Глаза', source: 'micro', minQuality: 'good',
    value: 'Небольшие круглые глаза светло-жёлтого цвета, посажены по бокам морды.',
    short: 'светло-жёлтые глаза',
  },
];

export const aspectDef = (id: AspectId): AspectDef => {
  const d = ASPECTS.find((a) => a.id === id);
  if (!d) throw new Error('Неизвестный признак: ' + id);
  return d;
};

const isAspect = (v: unknown): v is AspectId => ASPECTS.some((a) => a.id === v);

// ---- поведение --------------------------------------------------------------------------------------------------------

/** Только то, что существо реально делает в лаборатории. Агрессии здесь нет: такой модели поведения у него нет. */
export type BehaviorKind =
  | 'rested' | 'looked_around' | 'approached' | 'retreated' | 'curious' | 'startled' | 'tracked_motion';

export const BEHAVIOR_KINDS: readonly BehaviorKind[] = [
  'rested', 'looked_around', 'approached', 'retreated', 'curious', 'startled', 'tracked_motion',
];

export const BEHAVIOR_TEXT: Record<BehaviorKind, string> = {
  rested: 'Отдыхает: ложится на подстилку',
  looked_around: 'Осматривается по сторонам',
  approached: 'Приближается к игроку',
  retreated: 'Отдаляется от игрока',
  curious: 'Проявляет любопытство: разглядывает игрока',
  startled: 'Пугается резкого приближения',
  tracked_motion: 'Следит за движением игрока',
};

const isBehavior = (v: unknown): v is BehaviorKind => (BEHAVIOR_KINDS as readonly unknown[]).includes(v);

/** Сколько раз событие должно повториться, чтобы наблюдение считалось подтверждённым. */
export const BEHAVIOR_CONFIRM = 2;
/** Сколько секунд длится одно наблюдение. */
export const OBSERVE_SECONDS = 40;

// ---- питание ----------------------------------------------------------------------------------------------------------

export type FoodId = 'glow_sample' | 'bark_sample' | 'crystal_sample' | 'pellet_sample';
export type FeedReaction = 'eat' | 'sniff_refuse' | 'interest';

export interface FoodDef {
  id: FoodId;
  name: string;
  desc: string;
  /** Шансы реакций (в сумме 1). Это скрытая правда о существе; игроку они не показываются. */
  chance: { eat: number; interest: number; refuse: number };
}

/**
 * Временный набор образцов для проб. Основной инвентарь и экономика не затрагиваются: образцы выдаёт сама станция
 * и они не кончаются. Отдельные продукты и ресурсы в игру на этом этапе не добавляются.
 */
export const FOODS: readonly FoodDef[] = [
  { id: 'glow_sample', name: 'Образец светогриба', desc: 'Мякоть светящегося гриба.', chance: { eat: 0.78, interest: 0.17, refuse: 0.05 } },
  { id: 'bark_sample', name: 'Образец ветвей', desc: 'Кора и тонкие веточки.', chance: { eat: 0.08, interest: 0.52, refuse: 0.4 } },
  { id: 'crystal_sample', name: 'Крошка эхо-кристалла', desc: 'Мелкие осколки кристалла.', chance: { eat: 0.04, interest: 0.26, refuse: 0.7 } },
  { id: 'pellet_sample', name: 'Нейтральные гранулы', desc: 'Безвкусный лабораторный корм.', chance: { eat: 0.12, interest: 0.38, refuse: 0.5 } },
];

export const foodDef = (id: FoodId): FoodDef => {
  const d = FOODS.find((f) => f.id === id);
  if (!d) throw new Error('Неизвестный образец: ' + id);
  return d;
};

const isFood = (v: unknown): v is FoodId => FOODS.some((f) => f.id === v);

export interface FeedStat {
  eat: number;
  refuse: number;
  interest: number;
}

export const REACTION_TEXT: Record<FeedReaction, string> = {
  eat: 'Съел предложенное',
  sniff_refuse: 'Понюхал и отказался',
  interest: 'Проявил интерес, но не стал есть',
};

/** Сколько проб нужно в сумме и сколько на каждый образец, чтобы завершить направление «Питание». */
export const FEED_TESTS_TOTAL = 10;
export const FEED_TESTS_EACH = 2;
/** Сколько проб одного образца нужно, чтобы делать вывод о нём. */
export const FEED_VERDICT_MIN = 3;
/** После двух съеденных проб подряд существо сыто на это время, мс: пробы в это время не засчитываются. */
export const SATED_MS = 60_000;

export type FoodVerdict = 'unknown' | 'likes' | 'dislikes' | 'mixed';

export const emptyStat = (): FeedStat => ({ eat: 0, refuse: 0, interest: 0 });
const statTotal = (s: FeedStat): number => s.eat + s.refuse + s.interest;

/** Вывод по образцу: делается только после нескольких проб, одной случайной пробы недостаточно. */
export function verdictOf(s: FeedStat): FoodVerdict {
  const n = statTotal(s);
  if (n < FEED_VERDICT_MIN) return 'unknown';
  if (s.eat / n >= 0.6) return 'likes';
  if (s.eat / n <= 0.15 && s.refuse / n >= 0.5) return 'dislikes';
  return 'mixed';
}

export const VERDICT_TEXT: Record<FoodVerdict, string> = {
  unknown: 'нужны ещё пробы',
  likes: 'охотно ест',
  dislikes: 'отказывается',
  mixed: 'отношение неоднозначное',
};

/** Реакция на образец. rng возвращает число в [0, 1): в игре это Math.random, в проверках — подставной. */
export function rollReaction(food: FoodId, rng: () => number): FeedReaction {
  const c = foodDef(food).chance;
  const r = rng();
  if (r < c.eat) return 'eat';
  if (r < c.eat + c.interest) return 'interest';
  return 'sniff_refuse';
}

// ---- способности ------------------------------------------------------------------------------------------------------

export type AbilityId = 'glow' | 'traces' | 'echo_sight';

export interface AbilityDef {
  id: AbilityId;
  /** Название проверки на анализаторе. */
  test: string;
  testHint: string;
  /** Название способности — появляется только после проверки. */
  name: string;
  value: string;
}

/** Только то, что у Эхолиса действительно есть в игре. Полёта, рытья и прочего у него нет, и здесь их нет. */
export const ABILITIES: readonly AbilityDef[] = [
  {
    id: 'glow', test: 'Измерить свечение', testHint: 'Существо должно подойти к анализатору.',
    name: 'Собственное свечение',
    value: 'Шерсть светится сама, без внешнего источника света: мягкое голубое свечение.',
  },
  {
    id: 'traces', test: 'Проверить следы', testHint: 'Существо должно пройтись по вольеру.',
    name: 'Светлые следы',
    value: 'Оставляет светлые следы лап и слабые огоньки вокруг себя. Их видно и обычным восприятием.',
  },
  {
    id: 'echo_sight', test: 'Проверить видимость', testHint: 'Существо ненадолго пропадёт из поля зрения.',
    name: 'Иное восприятие',
    value: 'Виден только в Ином восприятии. Для обычного взгляда его не существует.',
  },
];

export const abilityDef = (id: AbilityId): AbilityDef => {
  const d = ABILITIES.find((a) => a.id === id);
  if (!d) throw new Error('Неизвестная способность: ' + id);
  return d;
};

const isAbility = (v: unknown): v is AbilityId => ABILITIES.some((a) => a.id === v);
/** Сколько метров существо должно пройти за время проверки следов. */
export const TRACE_WALK_NEEDED = 3;

// ---- сохранение -------------------------------------------------------------------------------------------------------

export interface CreatureLabSave {
  /** Находится ли существо в лаборатории. */
  inLab: boolean;
  /** Где оно стоит снаружи (если не в лаборатории). */
  x: number;
  z: number;
  heading: number;
}

export interface ResearchSave {
  creature: CreatureLabSave;
  appearance: { done: AspectId[]; tries: number };
  behavior: { counts: Partial<Record<BehaviorKind, number>>; sessions: number };
  feeding: { foods: Partial<Record<FoodId, FeedStat>> };
  abilities: { done: AbilityId[]; tries: Partial<Record<AbilityId, number>> };
  /** Время последнего исследования по направлениям, мс с 1970 года. */
  last: Partial<Record<Direction, number>>;
  /** Сколько исследовательских действий выполнено всего. */
  tests: number;
  /** Итоговый отчёт составлен. */
  report: boolean;
}

const MAX_COORD = 1000;
const MAX_COUNT = 100_000;

export const emptyResearchSave = (): ResearchSave => ({
  creature: { inLab: false, x: 0, z: 0, heading: 0 },
  appearance: { done: [], tries: 0 },
  behavior: { counts: {}, sessions: 0 },
  feeding: { foods: {} },
  abilities: { done: [], tries: {} },
  last: {},
  tests: 0,
  report: false,
});

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;

function parseCreature(v: unknown): CreatureLabSave {
  const out = emptyResearchSave().creature;
  if (!isRec(v)) return out;
  out.inLab = v.inLab === true;
  if (isCoord(v.x) && isCoord(v.z)) {
    out.x = v.x;
    out.z = v.z;
  }
  if (typeof v.heading === 'number' && Number.isFinite(v.heading)) out.heading = v.heading;
  return out;
}

function parseAppearance(v: unknown): ResearchSave['appearance'] {
  if (!isRec(v)) return { done: [], tries: 0 };
  const done = Array.isArray(v.done) ? [...new Set(v.done.filter(isAspect))] : [];
  return { done, tries: isCount(v.tries) ? v.tries : 0 };
}

function parseBehavior(v: unknown): ResearchSave['behavior'] {
  const out: ResearchSave['behavior'] = { counts: {}, sessions: 0 };
  if (!isRec(v)) return out;
  if (isRec(v.counts)) {
    for (const [k, n] of Object.entries(v.counts)) if (isBehavior(k) && isCount(n) && n > 0) out.counts[k] = n;
  }
  if (isCount(v.sessions)) out.sessions = v.sessions;
  return out;
}

function parseFeeding(v: unknown): ResearchSave['feeding'] {
  const out: ResearchSave['feeding'] = { foods: {} };
  if (!isRec(v) || !isRec(v.foods)) return out;
  for (const [k, s] of Object.entries(v.foods)) {
    if (!isFood(k) || !isRec(s)) continue;
    const stat = { eat: isCount(s.eat) ? s.eat : 0, refuse: isCount(s.refuse) ? s.refuse : 0, interest: isCount(s.interest) ? s.interest : 0 };
    if (statTotal(stat) > 0) out.foods[k] = stat;
  }
  return out;
}

function parseAbilities(v: unknown): ResearchSave['abilities'] {
  const out: ResearchSave['abilities'] = { done: [], tries: {} };
  if (!isRec(v)) return out;
  if (Array.isArray(v.done)) out.done = [...new Set(v.done.filter(isAbility))];
  if (isRec(v.tries)) {
    for (const [k, n] of Object.entries(v.tries)) if (isAbility(k) && isCount(n) && n > 0) out.tries[k] = n;
  }
  return out;
}

/**
 * Мягкий разбор раздела исследований из сохранения: каждая часть читается отдельно, испорченная часть заменяется
 * пустой, остальное остаётся. Не бросает исключений и никогда не портит остальной прогресс игры.
 */
export function parseResearch(v: unknown): ResearchSave {
  const out = emptyResearchSave();
  if (!isRec(v)) return out;
  out.creature = parseCreature(v.creature);
  out.appearance = parseAppearance(v.appearance);
  out.behavior = parseBehavior(v.behavior);
  out.feeding = parseFeeding(v.feeding);
  out.abilities = parseAbilities(v.abilities);
  if (isRec(v.last)) {
    for (const d of DIRECTIONS) {
      const t = v.last[d.id];
      if (isTime(t) && t > 0) out.last[d.id] = t;
    }
  }
  out.tests = isCount(v.tests) ? v.tests : 0;
  out.report = v.report === true;
  return out;
}

// ---- представления для интерфейса -------------------------------------------------------------------------------------

/** Что известно игре о текущем положении дел на момент запроса. */
export interface ResearchCtx {
  creatureInLab: boolean;
  /** Лучшее качество снимка Эхолиса в журнале; null — снимков нет. */
  bestPhoto: PhotoQuality | null;
  /** Какое направление изучается прямо сейчас (идёт действие). */
  busy: Direction | null;
  /** Текущее время, мс. */
  now: number;
  /** Эхолис сыт (недавно съел две пробы подряд): пробы питания пока не засчитываются. */
  sated: boolean;
}

export interface DirectionView {
  id: Direction;
  title: string;
  status: DirStatus;
  statusText: string;
  /** 0..100. */
  percent: number;
  progressText: string;
  known: { label: string; value: string }[];
  /** Названия того, что ещё не изучено (без подробностей). */
  unknown: string[];
  /** Общая подсказка, что делать дальше; null — подсказка не нужна. */
  hint: string | null;
}

export interface ResearchCardView {
  started: boolean;
  inLab: boolean;
  directions: DirectionView[];
  feeding: { name: string; tests: number; eat: number; refuse: number; interest: number; verdict: string }[];
  behavior: { text: string; count: number; confirmed: boolean }[];
  lastAt: number;
  tests: number;
  canReport: boolean;
  reportDone: boolean;
}

export interface PanelAction {
  id: string;
  label: string;
  sub?: string;
  enabled: boolean;
  /** Что сказать, если нажали недоступное действие. */
  hint?: string;
  warn?: boolean;
}

export interface PanelSection {
  title: string;
  lines: { text: string; known: boolean }[];
}

export interface PanelView {
  title: string;
  blurb: string;
  /** Направление и его статус (для строки состояния). */
  direction: Direction | null;
  statusText: string;
  progressText: string;
  sections: PanelSection[];
  actions: PanelAction[];
}

export type StationKind = 'table' | 'observe' | 'photo' | 'microscope' | 'feeding' | 'analyzer' | 'samples';

const rank = (q: PhotoQuality | null): number => (q === null ? -1 : QUALITY_RANK[q]);
const QUALITY_WORD: Record<PhotoQuality, string> = { poor: 'плохое', medium: 'среднее', good: 'хорошее' };

// ---- сама система -----------------------------------------------------------------------------------------------------

export class LabResearch {
  private s: ResearchSave = emptyResearchSave();

  restore(save: ResearchSave): void {
    this.s = parseResearch(save); // копия с проверкой: внутреннее состояние не связано с переданным объектом
  }

  exportData(): ResearchSave {
    return parseResearch(this.s);
  }

  // ---- состояние существа ----

  get creatureInLab(): boolean {
    return this.s.creature.inLab;
  }

  setCreature(c: CreatureLabSave): void {
    this.s.creature = parseCreature(c);
  }

  get creature(): CreatureLabSave {
    return { ...this.s.creature };
  }

  // ---- внешность ----

  aspectKnown(id: AspectId): boolean {
    return this.s.appearance.done.includes(id);
  }

  /** Можно ли изучить признак по снимку или микроскопом при таком лучшем снимке. */
  canAnalyze(id: AspectId, best: PhotoQuality | null): { ok: boolean; reason: string } {
    const d = aspectDef(id);
    if (d.minQuality === null) return { ok: true, reason: '' };
    if (best === null) return { ok: false, reason: 'Нужен снимок Эхолиса: сфотографируйте его камерой.' };
    if (rank(best) < rank(d.minQuality)) {
      return { ok: false, reason: 'Снимок недостаточно чёткий (лучший: ' + QUALITY_WORD[best] + '). Нужен снимок лучше.' };
    }
    return { ok: true, reason: '' };
  }

  noteAppearanceTry(now: number): void {
    this.s.appearance.tries = Math.min(this.s.appearance.tries + 1, MAX_COUNT);
    this.s.last.appearance = now;
  }

  /** Признак изучен. Повторное исследование того же признака ничего не меняет. */
  recordAspect(id: AspectId, now: number): boolean {
    this.s.last.appearance = now;
    if (this.aspectKnown(id)) return false;
    this.s.appearance.done.push(id);
    this.s.tests++;
    return true;
  }

  // ---- поведение ----

  behaviorCount(kind: BehaviorKind): number {
    return this.s.behavior.counts[kind] ?? 0;
  }

  /** Завершённый сеанс наблюдения: каждое событие в сеансе засчитывается один раз. */
  recordBehaviorSession(events: readonly BehaviorKind[], now: number): number {
    const unique = [...new Set(events)];
    for (const k of unique) this.s.behavior.counts[k] = Math.min(this.behaviorCount(k) + 1, MAX_COUNT);
    this.s.behavior.sessions = Math.min(this.s.behavior.sessions + 1, MAX_COUNT);
    this.s.tests++;
    this.s.last.behavior = now;
    return unique.length;
  }

  // ---- питание ----

  stat(food: FoodId): FeedStat {
    const s = this.s.feeding.foods[food];
    return s ? { ...s } : emptyStat();
  }

  feedTotal(): number {
    let n = 0;
    for (const f of FOODS) n += statTotal(this.stat(f.id));
    return n;
  }

  recordFeeding(food: FoodId, reaction: FeedReaction, now: number): void {
    const s = this.stat(food);
    if (reaction === 'eat') s.eat++;
    else if (reaction === 'interest') s.interest++;
    else s.refuse++;
    this.s.feeding.foods[food] = s;
    this.s.tests++;
    this.s.last.feeding = now;
  }

  /** Есть образец, о котором уже можно уверенно сказать, что существо его любит. */
  likedFood(): FoodId | null {
    for (const f of FOODS) if (verdictOf(this.stat(f.id)) === 'likes') return f.id;
    return null;
  }

  private foodsTestedEnough(): number {
    return FOODS.filter((f) => statTotal(this.stat(f.id)) >= FEED_TESTS_EACH).length;
  }

  // ---- способности ----

  abilityKnown(id: AbilityId): boolean {
    return this.s.abilities.done.includes(id);
  }

  noteAbilityTry(id: AbilityId, now: number): void {
    this.s.abilities.tries[id] = Math.min((this.s.abilities.tries[id] ?? 0) + 1, MAX_COUNT);
    this.s.last.abilities = now;
  }

  recordAbility(id: AbilityId, now: number): boolean {
    this.s.last.abilities = now;
    if (this.abilityKnown(id)) return false;
    this.s.abilities.done.push(id);
    this.s.tests++;
    return true;
  }

  // ---- статусы и прогресс ----

  private started(dir: Direction): boolean {
    switch (dir) {
      case 'appearance': return this.s.appearance.done.length > 0 || this.s.appearance.tries > 0;
      case 'behavior': return this.s.behavior.sessions > 0;
      case 'feeding': return this.feedTotal() > 0;
      case 'abilities': return this.s.abilities.done.length > 0 || Object.keys(this.s.abilities.tries).length > 0;
    }
  }

  isComplete(dir: Direction): boolean {
    switch (dir) {
      case 'appearance': return ASPECTS.every((a) => this.aspectKnown(a.id));
      case 'behavior': return BEHAVIOR_KINDS.every((k) => this.behaviorCount(k) >= BEHAVIOR_CONFIRM);
      case 'feeding':
        return this.feedTotal() >= FEED_TESTS_TOTAL && this.foodsTestedEnough() === FOODS.length && this.likedFood() !== null;
      case 'abilities': return ABILITIES.every((a) => this.abilityKnown(a.id));
    }
  }

  status(dir: Direction, ctx: ResearchCtx): DirStatus {
    if (this.isComplete(dir)) return 'complete';
    if (ctx.busy === dir) return 'in_progress';
    if (!this.started(dir)) return 'not_started';
    switch (dir) {
      case 'appearance': {
        // Всё, что осталось, упирается в снимки, которых недостаточно: нужны дополнительные данные.
        const left = ASPECTS.filter((a) => !this.aspectKnown(a.id));
        const doable = left.some((a) => (a.source === 'table' ? true : this.canAnalyze(a.id, ctx.bestPhoto).ok));
        return doable ? 'in_progress' : 'needs_more';
      }
      case 'behavior':
        // Событие, увиденное один раз, ещё ничего не доказывает.
        return BEHAVIOR_KINDS.some((k) => {
          const n = this.behaviorCount(k);
          return n > 0 && n < BEHAVIOR_CONFIRM;
        }) ? 'needs_more' : 'in_progress';
      case 'feeding':
        return 'needs_more';
      case 'abilities':
        return ABILITIES.some((a) => !this.abilityKnown(a.id) && (this.s.abilities.tries[a.id] ?? 0) > 0) ? 'needs_more' : 'in_progress';
    }
  }

  /** Доля 0..1 и подпись. */
  progress(dir: Direction): { ratio: number; text: string } {
    switch (dir) {
      case 'appearance': {
        const n = this.s.appearance.done.length;
        return { ratio: n / ASPECTS.length, text: 'Изучено признаков: ' + n + ' из ' + ASPECTS.length };
      }
      case 'behavior': {
        const n = BEHAVIOR_KINDS.filter((k) => this.behaviorCount(k) >= BEHAVIOR_CONFIRM).length;
        const seen = BEHAVIOR_KINDS.reduce((a, k) => a + Math.min(this.behaviorCount(k), BEHAVIOR_CONFIRM), 0);
        return {
          ratio: seen / (BEHAVIOR_KINDS.length * BEHAVIOR_CONFIRM),
          text: 'Подтверждено реакций: ' + n + ' из ' + BEHAVIOR_KINDS.length + ' · наблюдений: ' + this.s.behavior.sessions,
        };
      }
      case 'feeding': {
        const total = this.feedTotal();
        const ratio = (Math.min(total, FEED_TESTS_TOTAL) / FEED_TESTS_TOTAL + this.foodsTestedEnough() / FOODS.length +
          (this.likedFood() ? 1 : 0)) / 3;
        return { ratio, text: 'Проб: ' + total + ' (нужно не меньше ' + FEED_TESTS_TOTAL + ')' };
      }
      case 'abilities': {
        const n = this.s.abilities.done.length;
        return { ratio: n / ABILITIES.length, text: 'Проверок выполнено: ' + n + ' из ' + ABILITIES.length };
      }
    }
  }

  allComplete(): boolean {
    return DIRECTIONS.every((d) => this.isComplete(d.id));
  }

  get reportDone(): boolean {
    return this.s.report;
  }

  /** Итоговый отчёт: возможен только когда завершены все четыре направления. */
  fileReport(): boolean {
    if (!this.allComplete()) return false;
    if (!this.s.report) {
      this.s.report = true;
      this.s.tests++;
    }
    return true;
  }

  get tests(): number {
    return this.s.tests;
  }

  /** Время последнего исследования (любого направления); 0 — ещё не проводилось. */
  lastAt(): number {
    return Math.max(0, ...DIRECTIONS.map((d) => this.s.last[d.id] ?? 0));
  }

  /** Исследование началось хотя бы в одном направлении. */
  get anyStarted(): boolean {
    return DIRECTIONS.some((d) => this.started(d.id));
  }

  // ---- сводка для журнала ----

  /**
   * Строки характеристик для карточки журнала. Заполняется только тем, что уже изучено; остальное остаётся «???».
   * Агрессия: у существа нет такого поведения, поэтому «не замечена» пишется только когда поведение изучено целиком.
   */
  traitSummary(): Partial<Record<TraitKey, string>> {
    const out: Partial<Record<TraitKey, string>> = {};
    if (this.aspectKnown('size')) out.size = aspectDef('size').short;
    const look = ASPECTS.filter((a) => a.id !== 'size' && this.aspectKnown(a.id));
    if (look.length > 0) {
      const total = ASPECTS.length - 1;
      out.appearance = look.map((a) => a.short).join('; ') + (look.length < total ? ' (изучено ' + look.length + ' из ' + total + ')' : '');
    }
    const seen = BEHAVIOR_KINDS.filter((k) => this.behaviorCount(k) >= BEHAVIOR_CONFIRM);
    if (this.isComplete('behavior')) out.behavior = 'спокойное, любопытное; осторожно к резким движениям';
    else if (seen.length > 0) out.behavior = 'подтверждено реакций: ' + seen.length + ' из ' + BEHAVIOR_KINDS.length;
    if (this.isComplete('behavior')) out.aggression = 'не замечена';
    const abilities = ABILITIES.filter((a) => this.abilityKnown(a.id)).map((a) => a.name.toLowerCase());
    if (abilities.length > 0) out.abilities = abilities.join('; ') + (this.isComplete('abilities') ? '; других нет' : '');
    const liked = FOODS.filter((f) => verdictOf(this.stat(f.id)) === 'likes').map((f) => f.name.toLowerCase());
    if (liked.length > 0) out.diet = 'охотно ест: ' + liked.join(', ');
    return out;
  }

  private directionView(dir: Direction, ctx: ResearchCtx): DirectionView {
    const status = this.status(dir, ctx);
    const prog = this.progress(dir);
    const known: DirectionView['known'] = [];
    const unknown: string[] = [];
    let hint: string | null = null;
    switch (dir) {
      case 'appearance':
        for (const a of ASPECTS) {
          if (this.aspectKnown(a.id)) known.push({ label: a.label, value: a.value });
          else unknown.push(a.label);
        }
        if (status === 'needs_more') hint = 'Для остальных признаков нужны более чёткие снимки существа.';
        break;
      case 'behavior':
        for (const k of BEHAVIOR_KINDS) {
          const n = this.behaviorCount(k);
          if (n >= BEHAVIOR_CONFIRM) known.push({ label: BEHAVIOR_TEXT[k], value: '×' + n });
        }
        if (known.length < BEHAVIOR_KINDS.length) unknown.push('Другие реакции: ещё не подтверждены');
        if (status === 'needs_more') hint = 'Понаблюдайте ещё и попробуйте разные ситуации: стоять рядом, подходить, двигаться.';
        break;
      case 'feeding': {
        const liked = this.likedFood();
        if (liked) known.push({ label: 'Предпочтительная пища', value: foodDef(liked).name });
        else unknown.push('Предпочтительная пища');
        if (status === 'needs_more') hint = 'Нужны ещё пробы: одного случайного результата недостаточно.';
        break;
      }
      case 'abilities':
        for (const a of ABILITIES) if (this.abilityKnown(a.id)) known.push({ label: a.name, value: a.value });
        if (!this.isComplete('abilities')) unknown.push('Остальные способности: не исследованы');
        else known.push({ label: 'Другие способности', value: 'не выявлены' });
        if (status === 'needs_more') hint = 'Какая-то проверка не дала результата: повторите её.';
        break;
    }
    return {
      id: dir,
      title: DIRECTIONS.find((d) => d.id === dir)?.title ?? dir,
      status,
      statusText: STATUS_TEXT[status],
      percent: Math.round(prog.ratio * 100),
      progressText: prog.text,
      known,
      unknown,
      hint,
    };
  }

  /** Данные для раздела исследований в журнале. Скрытых данных здесь нет. */
  cardView(ctx: ResearchCtx): ResearchCardView {
    return {
      started: this.anyStarted || this.s.creature.inLab,
      inLab: this.s.creature.inLab,
      directions: DIRECTIONS.map((d) => this.directionView(d.id, ctx)),
      feeding: FOODS.filter((f) => statTotal(this.stat(f.id)) > 0).map((f) => {
        const st = this.stat(f.id);
        return {
          name: f.name, tests: statTotal(st), eat: st.eat, refuse: st.refuse, interest: st.interest,
          verdict: VERDICT_TEXT[verdictOf(st)],
        };
      }),
      behavior: BEHAVIOR_KINDS.filter((k) => this.behaviorCount(k) > 0).map((k) => ({
        text: BEHAVIOR_TEXT[k], count: this.behaviorCount(k), confirmed: this.behaviorCount(k) >= BEHAVIOR_CONFIRM,
      })),
      lastAt: this.lastAt(),
      tests: this.s.tests,
      canReport: this.allComplete() && !this.s.report,
      reportDone: this.s.report,
    };
  }

  // ---- окна станций ----

  private dirLine(dir: Direction, ctx: ResearchCtx): { statusText: string; progressText: string } {
    return { statusText: STATUS_TEXT[this.status(dir, ctx)], progressText: this.progress(dir).text };
  }

  /** Окно станции: что здесь изучено, что неизвестно и какие действия доступны. */
  stationView(kind: StationKind, ctx: ResearchCtx): PanelView {
    const needCreature = ctx.creatureInLab ? '' : 'Эхолиса нет в лаборатории: приведите его.';
    const idle = ctx.busy === null;
    const busyHint = 'Сначала дождитесь окончания текущего исследования.';

    const lines = (ids: readonly AspectId[]): PanelSection => ({
      title: 'Результаты',
      lines: ids.map((id) => {
        const a = aspectDef(id);
        return this.aspectKnown(id) ? { text: a.label + ': ' + a.value, known: true } : { text: a.label + ': ???', known: false };
      }),
    });

    switch (kind) {
      case 'table': {
        const ids: AspectId[] = ['size', 'body', 'ears_tail'];
        const actions: PanelAction[] = ids.map((id) => {
          const a = aspectDef(id);
          const known = this.aspectKnown(id);
          const verb = id === 'size' ? 'Измерить размеры' : id === 'body' ? 'Осмотреть строение тела' : 'Осмотреть уши и хвост';
          return {
            id: 'scan:' + id, label: verb, sub: known ? 'Уже изучено — можно повторить' : a.label,
            enabled: ctx.creatureInLab && idle, hint: !ctx.creatureInLab ? needCreature : busyHint,
          };
        });
        if (this.allComplete() || this.s.report) {
          actions.push({
            id: 'report', label: this.s.report ? 'Итоговый отчёт составлен' : 'Составить итоговый отчёт',
            sub: this.s.report ? 'Название открыто в журнале' : 'Откроет название существа',
            enabled: !this.s.report && idle, hint: this.s.report ? 'Отчёт уже составлен.' : busyHint,
          });
        }
        actions.push({
          id: 'release', label: 'Выпустить Эхолиса в лес', sub: 'Он вернётся на свою территорию',
          enabled: ctx.creatureInLab && idle, hint: !ctx.creatureInLab ? needCreature : busyHint, warn: true,
        });
        return {
          title: 'Исследовательский стол',
          blurb: 'Осмотр Эхолиса через стекло вольера: измерения и внешние признаки.',
          direction: 'appearance',
          ...this.dirLine('appearance', ctx),
          sections: [lines(['size', 'body', 'ears_tail']), {
            title: 'Итоговый отчёт',
            lines: [{
              text: this.s.report ? 'Составлен.' : this.allComplete() ? 'Все направления завершены — отчёт можно составить.' : 'Станет доступен, когда будут завершены все четыре направления.',
              known: this.s.report,
            }],
          }],
          actions,
        };
      }
      case 'photo': {
        const a = aspectDef('color');
        const can = this.canAnalyze('color', ctx.bestPhoto);
        return {
          title: 'Фотоаналитическая станция',
          blurb: 'Разбирает снимки Эхолиса из журнала. Чем чётче снимок, тем больше можно узнать.',
          direction: 'appearance',
          ...this.dirLine('appearance', ctx),
          sections: [{
            title: 'Снимки в журнале',
            lines: [{
              text: ctx.bestPhoto ? 'Лучший снимок: ' + QUALITY_WORD[ctx.bestPhoto] + ' качество.' : 'Снимков Эхолиса пока нет.',
              known: ctx.bestPhoto !== null,
            }],
          }, lines(['color'])],
          actions: [{
            id: 'photo:color', label: 'Определить окраску', sub: this.aspectKnown('color') ? 'Уже изучено — можно повторить' : a.label,
            enabled: can.ok && idle, hint: !can.ok ? can.reason : busyHint,
          }],
        };
      }
      case 'microscope': {
        const ids: AspectId[] = ['fur', 'eyes'];
        return {
          title: 'Микроскоп',
          blurb: 'Увеличивает детали на снимках Эхолиса: шерсть и глаза.',
          direction: 'appearance',
          ...this.dirLine('appearance', ctx),
          sections: [{
            title: 'Снимки в журнале',
            lines: [{
              text: ctx.bestPhoto ? 'Лучший снимок: ' + QUALITY_WORD[ctx.bestPhoto] + ' качество.' : 'Снимков Эхолиса пока нет.',
              known: ctx.bestPhoto !== null,
            }],
          }, lines(ids)],
          actions: ids.map((id) => {
            const can = this.canAnalyze(id, ctx.bestPhoto);
            return {
              id: 'micro:' + id, label: id === 'fur' ? 'Рассмотреть шерсть' : 'Рассмотреть глаза',
              sub: this.aspectKnown(id) ? 'Уже изучено — можно повторить' : aspectDef(id).label,
              enabled: can.ok && idle, hint: !can.ok ? can.reason : busyHint,
            };
          }),
        };
      }
      case 'observe': {
        const sec: PanelSection = {
          title: 'Записанные реакции',
          lines: BEHAVIOR_KINDS.filter((k) => this.behaviorCount(k) > 0).map((k) => ({
            text: BEHAVIOR_TEXT[k] + ' ×' + this.behaviorCount(k), known: this.behaviorCount(k) >= BEHAVIOR_CONFIRM,
          })),
        };
        if (sec.lines.length === 0) sec.lines.push({ text: 'Пока ничего не записано.', known: false });
        return {
          title: 'Пульт наблюдения',
          blurb: 'Записывает то, что Эхолис делает на самом деле. Пока идёт наблюдение, можно ходить вдоль вольера.',
          direction: 'behavior',
          ...this.dirLine('behavior', ctx),
          sections: [sec],
          actions: [{
            id: 'observe:start', label: 'Начать наблюдение', sub: OBSERVE_SECONDS + ' секунд',
            enabled: ctx.creatureInLab && idle, hint: !ctx.creatureInLab ? needCreature : busyHint,
          }],
        };
      }
      case 'feeding': {
        return {
          title: 'Станция питания',
          blurb: 'Предложите Эхолису один из образцов. Один результат ничего не доказывает: нужны повторные пробы.',
          direction: 'feeding',
          ...this.dirLine('feeding', ctx),
          sections: [{
            title: 'Результаты проб',
            lines: FOODS.map((f) => {
              const st = this.stat(f.id);
              const n = statTotal(st);
              return n === 0
                ? { text: f.name + ': не пробовали', known: false }
                : { text: f.name + ': проб ' + n + ' (съел ' + st.eat + ', отказался ' + st.refuse + ', интерес ' + st.interest + ')', known: true };
            }),
          }],
          actions: FOODS.map((f) => ({
            id: 'feed:' + f.id, label: f.name, sub: f.desc,
            enabled: ctx.creatureInLab && idle && !ctx.sated,
            hint: !ctx.creatureInLab ? needCreature : !idle ? busyHint : 'Эхолис сыт: подождите немного, пробы пока не засчитываются.',
          })),
        };
      }
      case 'analyzer': {
        return {
          title: 'Эхо-анализатор',
          blurb: 'Проверяет способности Эхолиса. Изучаются только те, что у него действительно есть.',
          direction: 'abilities',
          ...this.dirLine('abilities', ctx),
          sections: [{
            title: 'Результаты',
            lines: ABILITIES.filter((a) => this.abilityKnown(a.id)).map((a) => ({ text: a.name + ': ' + a.value, known: true })),
          }],
          actions: ABILITIES.map((a) => ({
            id: 'ability:' + a.id, label: a.test, sub: this.abilityKnown(a.id) ? 'Уже изучено — можно повторить' : a.testHint,
            enabled: ctx.creatureInLab && idle, hint: !ctx.creatureInLab ? needCreature : busyHint,
          })),
        };
      }
      case 'samples': {
        return {
          title: 'Хранилище образцов',
          blurb: 'Временный набор тестовых образцов для станции питания. Основной рюкзак не затрагивается.',
          direction: null,
          statusText: '',
          progressText: '',
          sections: [{
            title: 'Образцы',
            lines: FOODS.map((f) => {
              const st = this.stat(f.id);
              const n = statTotal(st);
              return { text: f.name + ' — ' + f.desc + (n > 0 ? ' Вывод: ' + VERDICT_TEXT[verdictOf(st)] + '.' : ''), known: n > 0 };
            }),
          }],
          actions: [],
        };
      }
    }
  }
}

