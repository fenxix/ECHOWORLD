/**
 * Выносливость для бега. Чистая логика без Three.js и DOM. В сохранения не пишется:
 * при загрузке мира создаётся заново с полной шкалой.
 */
export const STAMINA_MAX = 100;
const DRAIN = 20; // единиц в секунду при беге
const REGEN = 15; // единиц в секунду
const REGEN_DELAY = 1; // с после прекращения бега
const RECOVER_AT = 20; // после нуля бег доступен с этого значения

export class Stamina {
  private current = STAMINA_MAX;
  private rest = 0; // сколько секунд не бежим
  private exhausted = false;
  private needRelease = false; // после нуля кнопку нужно отпустить и нажать снова

  get value(): number {
    return this.current;
  }

  get isExhausted(): boolean {
    return this.exhausted;
  }

  /** held — зажата кнопка или Shift; canRun — персонаж движется и ничто не мешает. true — в этом кадре бежим. */
  update(dt: number, held: boolean, canRun: boolean): boolean {
    if (!held) this.needRelease = false;
    const running = held && canRun && !this.exhausted && !this.needRelease;
    if (running) {
      this.rest = 0;
      this.current = Math.max(0, this.current - DRAIN * dt);
      if (this.current <= 0) {
        this.exhausted = true;
        this.needRelease = true;
      }
      return !this.exhausted;
    }
    // Восстанавливаем только ту часть кадра, что прошла после задержки.
    const before = this.rest;
    this.rest += dt;
    const regenTime = Math.max(0, this.rest - Math.max(before, REGEN_DELAY));
    this.current = Math.min(STAMINA_MAX, this.current + REGEN * regenTime);
    if (this.exhausted && this.current >= RECOVER_AT) this.exhausted = false;
    return false;
  }
}
