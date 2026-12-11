export const DEFAULTS = {
  quality: 'medium' as 'low' | 'medium' | 'high', fps: true,
  master: 80, music: 70, ambient: 70, effects: 80,
  sensitivity: 100, vibration: true, controlHints: true, joySize: 100,
  uiScale: 100, autosave: true,
};
export type Settings = typeof DEFAULTS;
const KEY = 'echo.settings';
const RANGE: Partial<Record<keyof Settings, [number, number]>> = {
  master: [0, 100], music: [0, 100], ambient: [0, 100], effects: [0, 100],
  sensitivity: [30, 200], joySize: [80, 130], uiScale: [85, 115],
};

function sanitize(raw: any): Settings {
  const out: any = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = raw?.[k], r = RANGE[k];
    if (r) { if (Number.isFinite(v)) out[k] = Math.min(r[1], Math.max(r[0], v)); }
    else if (k === 'quality') { if (['low', 'medium', 'high'].includes(v)) out[k] = v; }
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function load(): Settings {
  try {
    const text = localStorage.getItem(KEY);
    // старый ключ качества переносим при первом запуске
    return sanitize(text ? JSON.parse(text) : { quality: localStorage.getItem('echo.quality') });
  } catch { return { ...DEFAULTS }; }
}

export const settings = load();
const listeners: (() => void)[] = [];
export const onSettings = (fn: () => void): void => { listeners.push(fn); };

export function applyDom(): void {
  const s = document.documentElement.style;
  s.setProperty('--ui-scale', String(settings.uiScale / 100));
  s.setProperty('--joy-scale', String(settings.joySize / 100));
  document.body.classList.toggle('no-fps', !settings.fps);
  document.body.classList.toggle('no-hints', !settings.controlHints);
}

export function update(patch: Partial<Settings>): void {
  Object.assign(settings, sanitize({ ...settings, ...patch }));
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* нет доступа */ }
  applyDom();
  listeners.forEach((fn) => fn());
}
