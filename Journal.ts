import type { PerceptionMode } from './Perception';
import { isPhotoId, isPhotoQuality, QUALITY_RANK, type PhotoMeta, type PhotoQuality } from './PhotoTypes';
import type { ResearchCardView } from './LabResearch';

// ---- данные существ (неизменяемые описания) ------------------------------------------------------------------------

/** Что можно узнать о существе. Порядок — как в карточке журнала. */
export type TraitKey = 'appearance' | 'size' | 'behavior' | 'aggression' | 'abilities' | 'diet';

export const TRAITS: readonly { key: TraitKey; label: string }[] = [
  { key: 'appearance', label: 'Внешность' },
  { key: 'size', label: 'Размер' },
  { key: 'behavior', label: 'Поведение' },
  { key: 'aggression', label: 'Агрессия' },
  { key: 'abilities', label: 'Способности' },
  { key: 'diet', label: 'Питание' },
];

const isTraitKey = (v: unknown): v is TraitKey => TRAITS.some((t) => t.key === v);

export const UNKNOWN_NAME = '????';
export const UNKNOWN_VALUE = '???';

export interface CreatureInfo {
  /** Уникальный id (ключ в сохранениях и журнале). */
  id: string;
  /** Внутреннее название — для разработчика; игроку не показывается. */
  internalName: string;
  /** Настоящее название. Игрок увидит его только когда существо изучено. */
  name: string;
  /** В каком восприятии существо видно. */
  perception: PerceptionMode;
  category: string;
  /** Запись об изученном существе. */
  note: string;
  /**
   * Что станет известно, когда характеристика будет открыта. Заполняется на этапе изучения:
   * сейчас пусто, потому что ничего придумывать заранее не нужно.
   */
  traits: Partial<Record<TraitKey, string>>;
}

export const PERCEPTION_LABEL: Record<PerceptionMode, string> = {
  normal: 'Обычное восприятие',
  other: 'Иное восприятие',
};

export const ECHOLIS: CreatureInfo = {
  id: 'echolis',
  internalName: 'echolis',
  name: 'Эхолис',
  perception: 'other',
  category: 'Неклассифицированное существо',
  note: 'Тихий зверёк с мерцающей шерстью. Замирает и разглядывает путников, но не убегает.',
  traits: {},
};

/** Пока одно существо, но список уже готов к добавлению новых. */
const ALL: readonly CreatureInfo[] = [ECHOLIS];

export const creatureInfo = (id: string): CreatureInfo | undefined => ALL.find((c) => c.id === id);

// ---- наблюдения -----------------------------------------------------------------------------------------------------

/**
 * Что игрок мог увидеть своими глазами. Список пополняется только событиями, которые реально произошли в игре.
 * Агрессии здесь нет: такой механики у существа пока нет. Когда она появится — добавить вид сюда.
 */
export type ObservationKind = 'approached' | 'moved_away' | 'looked_at_player' | 'watched_close';

export const OBSERVATION_TEXT: Record<ObservationKind, string> = {
  approached: 'Существо приблизилось к вам',
  moved_away: 'Существо отдалилось',
  looked_at_player: 'Существо смотрело на вас',
  watched_close: 'Вы понаблюдали за существом вблизи',
};

const isObservationKind = (v: unknown): v is ObservationKind =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(OBSERVATION_TEXT, v);

/** Одна строка наблюдений: вид события, сколько раз и когда. Так список не растёт без конца. */
export interface ObservationRecord {
  kind: ObservationKind;
  count: number;
  first: number;
  last: number;
}

// ---- состояние изучения ---------------------------------------------------------------------------------------------

export type StudyStatus = 'unstudied' | 'studied';

/** Сколько снимков одного существа хранится: при переполнении уходит самый слабый и старый. */
export const MAX_PHOTOS_PER_CREATURE = 6;

// ---- формат в сохранении --------------------------------------------------------------------------------------------

export interface CreatureRecordSave {
  id: string;
  status: StudyStatus;
  /** Когда запись появилась в журнале (время первого снимка), 0 — перенесена из старого сохранения. */
  firstSeenAt: number;
  photos: PhotoMeta[];
  observations: ObservationRecord[];
  revealed: TraitKey[];
}

export interface CodexSave {
  records: CreatureRecordSave[];
}

const MAX_RECORDS = 100;
const MAX_PHOTOS_SAVED = 50;
const MAX_COUNT = 1_000_000;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parsePhoto(v: unknown, creatureId: string): PhotoMeta | null {
  if (!isRec(v) || !isPhotoId(v.id) || !isPhotoQuality(v.quality)) return null;
  return { id: v.id, creatureId, quality: v.quality, takenAt: isTime(v.takenAt) ? v.takenAt : 0 };
}

function parseObservation(v: unknown): ObservationRecord | null {
  if (!isRec(v) || !isObservationKind(v.kind)) return null;
  const count = typeof v.count === 'number' && Number.isInteger(v.count) && v.count > 0 ? Math.min(v.count, MAX_COUNT) : 1;
  const first = isTime(v.first) ? v.first : 0;
  return { kind: v.kind, count, first, last: isTime(v.last) ? v.last : first };
}

/**
 * Мягкий разбор журнала из сохранения: испорченная запись, снимок или наблюдение отбрасываются по отдельности,
 * остальной прогресс остаётся. Не бросает исключений.
 */
export function parseCodex(v: unknown): CodexSave {
  const out: CodexSave = { records: [] };
  if (!isRec(v) || !Array.isArray(v.records)) return out;
  const seen = new Set<string>();
  for (const raw of v.records.slice(0, MAX_RECORDS)) {
    if (!isRec(raw) || typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 64 || seen.has(raw.id)) continue;
    seen.add(raw.id);
    const id = raw.id;
    const photos: PhotoMeta[] = [];
    const photoIds = new Set<string>();
    if (Array.isArray(raw.photos)) {
      for (const p of raw.photos.slice(0, MAX_PHOTOS_SAVED)) {
        const m = parsePhoto(p, id);
        if (m && !photoIds.has(m.id)) {
          photoIds.add(m.id);
          photos.push(m);
        }
      }
    }
    const observations: ObservationRecord[] = [];
    if (Array.isArray(raw.observations)) {
      for (const o of raw.observations.slice(0, 20)) {
        const r = parseObservation(o);
        if (r && !observations.some((x) => x.kind === r.kind)) observations.push(r);
      }
    }
    const revealed = Array.isArray(raw.revealed) ? [...new Set(raw.revealed.filter(isTraitKey))] : [];
    out.records.push({
      id,
      status: raw.status === 'studied' ? 'studied' : 'unstudied',
      firstSeenAt: isTime(raw.firstSeenAt) ? raw.firstSeenAt : 0,
      photos,
      observations,
      revealed,
    });
  }
  return out;
}

// ---- представление для интерфейса ----------------------------------------------------------------------------------

export interface JournalPhoto {
  id: string;
  quality: PhotoQuality;
  takenAt: number;
}

/** Карточка существа для журнала. Здесь только то, что игрок уже узнал: скрытых данных в ней нет. */
export interface JournalCard {
  id: string;
  /** «????», пока существо не изучено. */
  title: string;
  status: string;
  studied: boolean;
  category: string;
  perception: string;
  /** Сначала новые. */
  photos: JournalPhoto[];
  traits: { label: string; value: string; known: boolean }[];
  /** В порядке первого появления. */
  observations: { text: string; count: number; last: number }[];
  /** Запись об изученном существе; у неизученного null. */
  note: string | null;
  /** Результаты исследований в лаборатории; null — существо ещё не исследовалось. Скрытых данных здесь нет. */
  research: ResearchCardView | null;
}

// ---- сам журнал ------------------------------------------------------------------------------------------------------

interface CreatureRecord {
  status: StudyStatus;
  firstSeenAt: number;
  photos: PhotoMeta[];
  observations: ObservationRecord[];
  revealed: Set<TraitKey>;
}

const emptyRecord = (): CreatureRecord => ({
  status: 'unstudied', firstSeenAt: 0, photos: [], observations: [], revealed: new Set(),
});

/** Результат добавления снимка. */
export interface AddPhotoResult {
  /** Запись в журнале появилась именно из-за этого снимка. */
  first: boolean;
  /** Снимки, которые пришлось выбросить из-за лимита (их картинки надо удалить из хранилища). Может включать и новый. */
  dropped: PhotoMeta[];
}

/**
 * Журнал существ. Хранит четыре отдельные вещи про каждое существо: описание (CreatureInfo, неизменное),
 * снимки (только описания, сами картинки лежат в PhotoStore), наблюдения и состояние изучения.
 * Запись видна игроку, когда у существа есть хотя бы один снимок или оно изучено.
 */
export class Journal {
  private readonly records = new Map<string, CreatureRecord>();
  /** Результаты лабораторных исследований. Хранит и сохраняет их LabResearch, журнал только показывает. */
  private readonly research = new Map<string, { view: ResearchCardView; traits: Partial<Record<TraitKey, string>> }>();

  private record(id: string): CreatureRecord | null {
    if (!creatureInfo(id)) return null;
    let r = this.records.get(id);
    if (!r) {
      r = emptyRecord();
      this.records.set(id, r);
    }
    return r;
  }

  isStudied(id: string): boolean {
    return this.records.get(id)?.status === 'studied';
  }

  /** Запись в журнале уже есть (видна игроку): есть снимок, существо изучено или в лаборатории начаты исследования. */
  isUnlocked(id: string): boolean {
    const r = this.records.get(id);
    if (this.research.get(id)?.view.started) return true;
    return !!r && (r.status === 'studied' || r.photos.length > 0);
  }

  /**
   * Лаборатория передаёт сюда актуальные результаты исследований. view == null — убрать раздел.
   * traits — известные характеристики (только то, что уже изучено).
   */
  setResearch(id: string, view: ResearchCardView | null, traits: Partial<Record<TraitKey, string>> = {}): void {
    if (!creatureInfo(id)) return;
    if (view) this.research.set(id, { view, traits });
    else this.research.delete(id);
  }

  /** Существо изучено полностью: в журнале открывается его название. Возвращает false, если уже было изучено. */
  markStudied(id: string): boolean {
    const r = this.record(id);
    if (!r || r.status === 'studied') return false;
    r.status = 'studied';
    return true;
  }

  /** Качество лучшего снимка существа; null — снимков нет. */
  bestPhotoQuality(id: string): PhotoQuality | null {
    const r = this.records.get(id);
    if (!r || r.photos.length === 0) return null;
    let best: PhotoQuality = r.photos[0].quality;
    for (const p of r.photos) if (QUALITY_RANK[p.quality] > QUALITY_RANK[best]) best = p.quality;
    return best;
  }

  /** id изученных существ — для поля creatures в сохранении. */
  studiedIds(): string[] {
    return [...this.records].filter(([, r]) => r.status === 'studied').map(([id]) => id);
  }

  /** id всех снимков, которые числятся в журнале. */
  photoIds(): string[] {
    return [...this.records.values()].flatMap((r) => r.photos.map((p) => p.id));
  }

  addPhoto(meta: PhotoMeta): AddPhotoResult {
    const r = this.record(meta.creatureId);
    if (!r) return { first: false, dropped: [] };
    const first = !this.isUnlocked(meta.creatureId);
    if (first && r.firstSeenAt === 0) r.firstSeenAt = meta.takenAt;
    r.photos.push(meta);
    return { first, dropped: this.trimPhotos(r) };
  }

  /** Оставляет не больше MAX_PHOTOS_PER_CREATURE снимков: уходят самые слабые, из равных — самые старые. */
  private trimPhotos(r: CreatureRecord): PhotoMeta[] {
    const dropped: PhotoMeta[] = [];
    while (r.photos.length > MAX_PHOTOS_PER_CREATURE) {
      let worst = 0;
      for (let i = 1; i < r.photos.length; i++) {
        const a = r.photos[i];
        const b = r.photos[worst];
        const dq = QUALITY_RANK[a.quality] - QUALITY_RANK[b.quality];
        if (dq < 0 || (dq === 0 && a.takenAt < b.takenAt)) worst = i;
      }
      dropped.push(...r.photos.splice(worst, 1));
    }
    return dropped;
  }

  /** Убирает снимок из журнала. Запись существа при этом остаётся (если уже была открыта). */
  removePhoto(id: string): void {
    for (const r of this.records.values()) {
      const i = r.photos.findIndex((p) => p.id === id);
      if (i >= 0) r.photos.splice(i, 1);
    }
  }

  /** Записывает событие. Каждый вид хранится одной строкой со счётчиком. */
  addObservation(creatureId: string, kind: ObservationKind, now: number = Date.now()): { firstTime: boolean } {
    const r = this.record(creatureId);
    if (!r) return { firstTime: false };
    const found = r.observations.find((o) => o.kind === kind);
    if (found) {
      found.count = Math.min(found.count + 1, MAX_COUNT);
      found.last = now;
      return { firstTime: false };
    }
    r.observations.push({ kind, count: 1, first: now, last: now });
    return { firstTime: true };
  }

  // ---- сохранение ----

  exportData(): CodexSave {
    const records: CreatureRecordSave[] = [];
    for (const [id, r] of this.records) {
      if (r.status === 'unstudied' && r.photos.length === 0 && r.observations.length === 0 && r.revealed.size === 0) continue;
      records.push({
        id,
        status: r.status,
        firstSeenAt: r.firstSeenAt,
        photos: r.photos.map((p) => ({ ...p })),
        observations: r.observations.map((o) => ({ ...o })),
        revealed: [...r.revealed],
      });
    }
    return { records };
  }

  /**
   * Загрузка из сохранения. legacyIds — поле creatures (список изученных существ): так записывались открытия
   * в старых версиях, и каждое из них остаётся изученным. Неизвестные id (удалённые из игры) пропускаются.
   * Возвращает снимки, не поместившиеся в лимит (их картинки нужно удалить из хранилища).
   */
  restore(codex: CodexSave | null, legacyIds: readonly string[]): PhotoMeta[] {
    this.records.clear();
    const dropped: PhotoMeta[] = [];
    for (const s of codex?.records ?? []) {
      const r = this.record(s.id);
      if (!r) continue;
      r.status = s.status;
      r.firstSeenAt = s.firstSeenAt;
      r.photos = s.photos.map((p) => ({ ...p, creatureId: s.id }));
      r.observations = s.observations.map((o) => ({ ...o }));
      r.revealed = new Set(s.revealed);
      dropped.push(...this.trimPhotos(r));
    }
    for (const id of legacyIds) {
      const r = this.record(id);
      if (r) r.status = 'studied';
    }
    return dropped;
  }

  // ---- интерфейс ----

  /** Карточки всех открытых существ. Неоткрытые в журнале не показываются совсем. */
  cards(): JournalCard[] {
    const cards: JournalCard[] = [];
    for (const info of ALL) {
      if (!this.isUnlocked(info.id)) continue;
      const r = this.record(info.id); // запись могла открыться только из-за исследований, без снимков
      if (!r) continue;
      const studied = r.status === 'studied';
      const research = this.research.get(info.id);
      cards.push({
        id: info.id,
        title: studied ? info.name : UNKNOWN_NAME,
        status: studied ? 'Изучено' : research?.view.started ? 'Изучается' : 'Не изучено',
        studied,
        category: info.category,
        perception: PERCEPTION_LABEL[info.perception],
        photos: [...r.photos]
          .sort((a, b) => b.takenAt - a.takenAt)
          .map((p) => ({ id: p.id, quality: p.quality, takenAt: p.takenAt })),
        traits: TRAITS.map((t) => {
          const value = research?.traits[t.key] ?? (r.revealed.has(t.key) ? info.traits[t.key] : undefined);
          return { label: t.label, value: value ?? UNKNOWN_VALUE, known: value !== undefined };
        }),
        observations: [...r.observations]
          .sort((a, b) => a.first - b.first)
          .map((o) => ({ text: OBSERVATION_TEXT[o.kind], count: o.count, last: o.last })),
        note: studied ? info.note : null,
        research: research ? research.view : null,
      });
    }
    return cards;
  }
}
