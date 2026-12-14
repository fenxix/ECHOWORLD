/**
 * Фотографии существ: типы и оценка качества. Здесь нет ни three.js, ни DOM — только данные и арифметика,
 * поэтому файл одинаково используют журнал, сохранения, камера и проверки.
 */

export type PhotoQuality = 'good' | 'medium' | 'poor';

export const isPhotoQuality = (v: unknown): v is PhotoQuality => v === 'good' || v === 'medium' || v === 'poor';

export const QUALITY_LABEL: Record<PhotoQuality, string> = {
  good: 'Хорошее',
  medium: 'Среднее',
  poor: 'Плохое',
};

/** Приоритет при освобождении места: чем меньше число, тем раньше снимок можно выбросить. */
export const QUALITY_RANK: Record<PhotoQuality, number> = { poor: 0, medium: 1, good: 2 };

/** Описание снимка. Сама картинка хранится отдельно (PhotoStore) под тем же id. */
export interface PhotoMeta {
  id: string;
  /** id существа из журнала (не привязано к Эхолису). */
  creatureId: string;
  quality: PhotoQuality;
  /** Время снимка, мс с 1970 года. */
  takenAt: number;
}

/** Все слоты с картинками начинаются с этого префикса (внутри общего хранилища сохранений). */
export const PHOTO_SLOT_PREFIX = 'photo.';

/** Допустимый id снимка: короткая строка из латиницы, цифр, «_» и «-» (id попадает в имя слота хранилища). */
export const isPhotoId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_-]{1,40}$/i.test(v);

/** Что измерила камера. Всё считается на момент снимка. */
export interface ShotFactors {
  /** Расстояние от камеры до существа, м. */
  distance: number;
  /** Доля контрольных точек существа, не закрытых деревьями, камнями и стенами (0..1). */
  visible: number;
  /** Насколько центр существа смещён от центра рамки: 0 — в центре, 1 — на краю рамки, больше 1 — за рамкой. */
  offCenter: number;
  /** Доля контрольных точек существа, попавших в рамку (0..1). */
  inFrame: number;
}

// Границы оценки. Подбираются здесь, в одном месте.
export const GOOD_DISTANCE = 7; // до этого расстояния существо достаточно крупное
export const MEDIUM_DISTANCE = 14; // дальше — существо мелкое, снимок не может быть хорошим

/** 2 — хорошо, 1 — терпимо, 0 — плохо. */
function grade(value: number, good: number, ok: number, higherIsBetter: boolean): 0 | 1 | 2 {
  if (higherIsBetter) return value >= good ? 2 : value >= ok ? 1 : 0;
  return value <= good ? 2 : value <= ok ? 1 : 0;
}

/**
 * Простая оценка снимка по трём вещам: расстояние, видимость и положение в кадре.
 *  хорошее — все три не хуже «терпимо», а в сумме не меньше 5 из 6;
 *  плохое  — существо почти не видно или сумма не больше 2;
 *  среднее — всё остальное.
 * Дальний снимок (расстояние «плохо») поэтому никогда не бывает хорошим.
 */
export function rateShot(f: ShotFactors): PhotoQuality {
  const dist = grade(f.distance, GOOD_DISTANCE, MEDIUM_DISTANCE, false);
  const vis = grade(f.visible, 0.8, 0.5, true);
  const place = Math.min(grade(f.offCenter, 0.5, 1, false), grade(f.inFrame, 0.9, 0.6, true)) as 0 | 1 | 2;
  const sum = dist + vis + place;
  if (vis === 0 || sum <= 2) return 'poor';
  if (dist >= 1 && vis >= 1 && place >= 1 && sum >= 5) return 'good';
  return 'medium';
}

/** Новый уникальный id снимка. Хватает времени и случайной части; повторов в одной игре не бывает. */
export function newPhotoId(now: number = Date.now()): string {
  return 'p' + now.toString(36) + Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0');
}
