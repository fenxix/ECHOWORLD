import type * as THREE from 'three';
import type { PerceptionMode } from './Perception';
import type { ObservationKind } from './Journal';
import type { CreatureSight, Photographable } from './CreatureSight';

export type CreatureBehavior = 'idle' | 'wander' | 'inspect';

/** Существо, за которым можно наблюдать: его можно увидеть, и оно сообщает, что делает. */
export interface Watchable extends Photographable {
  readonly behavior: CreatureBehavior;
}

const STEP = 0.25; // с: наблюдение проверяется 4 раза в секунду, не каждый кадр
const MAX_DIST = 14; // м: дальше деталей не разобрать
const MIN_VISIBLE = 0.5; // не меньше половины существа должно быть на виду
const MOVE_NEEDED = 1.5; // м: на сколько существо должно само сдвинуться к игроку или от него
const KIND_COOLDOWN = 15; // с: одно и то же событие не записывается чаще

/**
 * Записывает наблюдения. Событие считается произошедшим, только если выполнены все условия:
 * игрок в этот момент видит существо (то же восприятие, на экране, не закрыто, не слишком далеко),
 * а существо действительно сделало это само. Сдвиг считается по движению существа, а не игрока:
 * если игрок сам подошёл к стоящему существу, «приблизилось» не записывается.
 */
export class Observer {
  private since = 0;
  private havePrev = false;
  private px = 0;
  private pz = 0;
  private drift = 0; // накопленное смещение существа к игроку (+) или от него (−), м
  private readonly cool: Record<ObservationKind, number> = {
    approached: 0, moved_away: 0, looked_at_player: 0, watched_close: 0,
  };

  constructor(
    private readonly sight: CreatureSight,
    private readonly onEvent: (creatureId: string, kind: ObservationKind) => void,
  ) {}

  /** active — игра сейчас показывает мир снаружи и ничего не закрывает (не лаборатория, не переход, не открыто меню). */
  update(dt: number, target: Watchable, mode: PerceptionMode, player: THREE.Vector3, active: boolean): void {
    if (!active) {
      this.havePrev = false;
      this.drift = 0;
      this.since = 0;
      return;
    }
    for (const k of Object.keys(this.cool) as ObservationKind[]) {
      if (this.cool[k] > 0) this.cool[k] -= dt;
    }
    this.since += dt;
    if (this.since < STEP) return;
    this.since = 0;

    const r = this.sight.sample(target, mode, null);
    if (!r.perceived || !r.inView || r.visible < MIN_VISIBLE || r.distance > MAX_DIST) {
      this.havePrev = false;
      this.drift = 0;
      return;
    }

    const g = target.group.position;
    if (target.behavior === 'inspect') this.record(target, 'looked_at_player');

    if (this.havePrev) {
      const ux = player.x - g.x;
      const uz = player.z - g.z;
      const d = Math.hypot(ux, uz);
      if (d > 0.5) {
        const toward = ((g.x - this.px) * ux + (g.z - this.pz) * uz) / d;
        this.drift = Math.max(-2 * MOVE_NEEDED, Math.min(2 * MOVE_NEEDED, this.drift * 0.85 + toward));
        if (this.drift >= MOVE_NEEDED) {
          if (this.record(target, 'approached')) this.drift = 0;
        } else if (this.drift <= -MOVE_NEEDED) {
          if (this.record(target, 'moved_away')) this.drift = 0;
        }
      }
    }
    this.px = g.x;
    this.pz = g.z;
    this.havePrev = true;
  }

  private record(target: Photographable, kind: ObservationKind): boolean {
    if (this.cool[kind] > 0) return false;
    this.cool[kind] = KIND_COOLDOWN;
    this.onEvent(target.info.id, kind);
    return true;
  }
}
