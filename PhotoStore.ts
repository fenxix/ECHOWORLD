import type { SaveBackend } from './SaveStorage';
import { PHOTO_SLOT_PREFIX, isPhotoId } from './PhotoTypes';

/** Картинка снимка должна быть JPEG в виде data URL. Всё остальное считается повреждённым. */
const DATA_PREFIX = 'data:image/jpeg;base64,';
/** Потолок размера одной картинки (в символах строки). Нормальный снимок 384×288 весит 15–40 тысяч. */
export const MAX_PHOTO_CHARS = 120_000;

export type PutResult = 'saved' | 'memory';

/**
 * Картинки снимков. Каждый снимок лежит в своём слоте photo.<id> общего хранилища (SaveBackend), а не внутри
 * основного сохранения: если снимок не поместился или повредился, основное сохранение (позиция, ресурсы, устройства,
 * журнал) не страдает. Свежие снимки дополнительно держатся в памяти, пока открыта страница.
 */
export class PhotoStore {
  private readonly cache = new Map<string, string>();

  constructor(private readonly backend: SaveBackend) {}

  /** Подходит ли строка как картинка снимка. */
  static isValid(dataUrl: unknown): dataUrl is string {
    return typeof dataUrl === 'string' && dataUrl.startsWith(DATA_PREFIX) && dataUrl.length > DATA_PREFIX.length &&
      dataUrl.length <= MAX_PHOTO_CHARS;
  }

  /**
   * Записывает картинку. 'saved' — лежит и в хранилище; 'memory' — записать не удалось (место кончилось или хранилище
   * недоступно), снимок виден только до закрытия страницы. Исключений не бросает.
   */
  put(id: string, dataUrl: string): PutResult {
    if (!isPhotoId(id) || !PhotoStore.isValid(dataUrl)) return 'memory';
    this.cache.set(id, dataUrl);
    // Запись атомарна: при нехватке места прежнее состояние не меняется.
    return this.backend.write(PHOTO_SLOT_PREFIX + id, dataUrl) ? 'saved' : 'memory';
  }

  /** Картинка снимка или null, если её нет или она повреждена (повреждённый слот удаляется, прогресс не страдает). */
  get(id: string): string | null {
    if (!isPhotoId(id)) return null;
    const cached = this.cache.get(id);
    if (cached) return cached;
    let raw: string | null = null;
    try {
      raw = this.backend.read(PHOTO_SLOT_PREFIX + id);
    } catch {
      return null;
    }
    if (raw === null) return null;
    if (!PhotoStore.isValid(raw)) {
      this.backend.remove(PHOTO_SLOT_PREFIX + id);
      return null;
    }
    this.cache.set(id, raw);
    return raw;
  }

  remove(id: string): void {
    this.cache.delete(id);
    if (isPhotoId(id)) this.backend.remove(PHOTO_SLOT_PREFIX + id);
  }

  /** Удаляет картинки, которых нет в журнале (остатки прерванной записи, сброс). Возвращает число удалённых. */
  prune(keep: ReadonlySet<string>): number {
    let n = 0;
    for (const slot of this.backend.list(PHOTO_SLOT_PREFIX)) {
      const id = slot.slice(PHOTO_SLOT_PREFIX.length);
      if (keep.has(id)) continue;
      this.cache.delete(id);
      this.backend.remove(slot);
      n++;
    }
    return n;
  }
}
