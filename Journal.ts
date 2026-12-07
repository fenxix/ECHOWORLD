import type { PerceptionMode } from './Perception';

export interface CreatureInfo {
  id: string;
  name: string;
  /** В каком восприятии существо видно. */
  perception: PerceptionMode;
  note: string;
}

/** Строка журнала для интерфейса (Hud ничего не знает про существ). */
export interface JournalRow {
  name: string;
  perception: string;
  discovered: boolean;
  note: string;
}

export const PERCEPTION_LABEL: Record<PerceptionMode, string> = {
  normal: 'Обычное восприятие',
  other: 'Иное восприятие',
};

export const ECHOLIS: CreatureInfo = {
  id: 'echolis',
  name: 'Эхолис',
  perception: 'other',
  note: 'Тихий зверёк с мерцающей шерстью. Замирает и разглядывает путников, но не убегает.',
};

/** Пока одно существо, но список уже готов к добавлению новых. */
const ALL: CreatureInfo[] = [ECHOLIS];

/** Журнал существ: что уже открыто. Сохраняет и загружает SaveSystem через ids()/restore(). */
export class Journal {
  private readonly found = new Set<string>();

  has(id: string): boolean {
    return this.found.has(id);
  }

  /** Возвращает true, если существо открыто впервые. */
  add(id: string): boolean {
    if (this.found.has(id)) return false;
    this.found.add(id);
    return true;
  }

  /** id открытых существ — для сохранения. */
  ids(): string[] {
    return [...this.found];
  }

  /** Загружает открытых существ из сохранения; неизвестные id (удалённые из игры) пропускает. */
  restore(ids: readonly string[]): void {
    this.found.clear();
    for (const id of ids) {
      if (ALL.some((c) => c.id === id)) this.found.add(id);
    }
  }

  rows(): JournalRow[] {
    return ALL.map((c) => {
      const discovered = this.found.has(c.id);
      return {
        name: discovered ? c.name : '???',
        perception: PERCEPTION_LABEL[c.perception],
        discovered,
        note: discovered ? c.note : 'Подойдите к существу в Ином восприятии и изучите его.',
      };
    });
  }
}
