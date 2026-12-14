/**
 * Хранилище сохранения ECHO WORLDS. Здесь нет ничего про игру — только «куда класть строку».
 *
 * Чтобы заменить localStorage на серверное хранилище, достаточно написать новый класс,
 * реализующий SaveBackend, и вернуть его из createDefaultBackend().
 * Интерфейс синхронный, потому что запись при выходе со страницы (pagehide) должна
 * завершиться сразу. Для сервера понадобится обёртка: писать в локальный кэш синхронно,
 * а отправку делать в фоне (fetch keepalive / sendBeacon).
 */
export interface SaveBackend {
  /** false — данные живут только до закрытия страницы (хранилище недоступно). */
  readonly persistent: boolean;
  /** Строка слота или null, если слот пуст. Может бросить исключение при ошибке доступа. */
  read(slot: string): string | null;
  /** true — записано. Ошибка записи не должна портить прежнее значение слота. */
  write(slot: string, raw: string): boolean;
  /** true — слот удалён (или его и не было). */
  remove(slot: string): boolean;
  /** Имена всех слотов, начинающихся с prefix (без префикса проекта). Нужны, чтобы убрать фотографии при сбросе прогресса. */
  list(prefix: string): string[];
}

/** Все ключи проекта начинаются с этого префикса, чужие данные браузера не затрагиваются. */
const KEY_PREFIX = 'echoworlds.';

class LocalStorageBackend implements SaveBackend {
  readonly persistent = true;

  constructor(private readonly storage: Storage) {}

  read(slot: string): string | null {
    return this.storage.getItem(KEY_PREFIX + slot);
  }

  write(slot: string, raw: string): boolean {
    try {
      // setItem атомарна: при QuotaExceededError прежнее значение остаётся на месте.
      this.storage.setItem(KEY_PREFIX + slot, raw);
      return true;
    } catch {
      return false;
    }
  }

  remove(slot: string): boolean {
    try {
      this.storage.removeItem(KEY_PREFIX + slot);
      return true;
    } catch {
      return false;
    }
  }

  list(prefix: string): string[] {
    const out: string[] = [];
    try {
      const full = KEY_PREFIX + prefix;
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (key !== null && key.startsWith(full)) out.push(key.slice(KEY_PREFIX.length));
      }
    } catch {
      /* хранилище недоступно: список пуст */
    }
    return out;
  }
}

/** Запасной вариант, когда localStorage недоступен: игра работает, но без сохранения между запусками. */
class MemoryBackend implements SaveBackend {
  readonly persistent = false;
  private readonly data = new Map<string, string>();

  read(slot: string): string | null {
    return this.data.get(slot) ?? null;
  }

  write(slot: string, raw: string): boolean {
    this.data.set(slot, raw);
    return true;
  }

  remove(slot: string): boolean {
    this.data.delete(slot);
    return true;
  }

  list(prefix: string): string[] {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

export function createDefaultBackend(): SaveBackend {
  try {
    // Даже само обращение к window.localStorage может бросить исключение (режим блокировки cookies).
    const storage = window.localStorage;
    const probe = KEY_PREFIX + 'probe';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return new LocalStorageBackend(storage);
  } catch {
    return new MemoryBackend();
  }
}
