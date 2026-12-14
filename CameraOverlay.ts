import type { ShotState } from './CameraTool';
import { QUALITY_LABEL, type PhotoQuality } from './PhotoTypes';

const TEXT = {
  none: 'Наведите камеру на существо',
  off: 'Наведите рамку на существо',
};

/**
 * Что видно в режиме камеры: рамка, подпись, затвор, вспышка. Сам режим включает Game (через Hud.setCameraMode),
 * здесь только разметка. Подпись и цвет рамки меняются лишь при смене состояния, каждый кадр DOM не трогаем.
 */
export class CameraOverlay {
  private readonly frame = document.createElement('div');
  private readonly status = document.createElement('div');
  private readonly shutter = document.createElement('button');
  private readonly flashEl = document.createElement('div');
  private readonly thumb = document.createElement('div');
  private readonly thumbImg = document.createElement('img');
  private readonly thumbText = document.createElement('span');
  private key = '';
  private thumbTimer = 0;

  constructor(root: HTMLElement, onShutter: () => void) {
    this.flashEl.className = 'camflash';
    this.frame.className = 'camframe';
    for (const c of ['tl', 'tr', 'bl', 'br']) {
      const corner = document.createElement('i');
      corner.className = 'cc ' + c;
      this.frame.appendChild(corner);
    }
    this.status.className = 'camstatus';
    this.shutter.type = 'button';
    this.shutter.tabIndex = -1;
    this.shutter.className = 'btn shutter';
    this.shutter.setAttribute('aria-label', 'Сделать снимок');
    this.shutter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onShutter();
    });
    this.thumb.className = 'camthumb';
    this.thumbImg.alt = '';
    this.thumb.append(this.thumbImg, this.thumbText);
    this.frame.appendChild(this.status);
    root.append(this.flashEl, this.frame, this.shutter, this.thumb);
    this.setState(null);
  }

  /** Рамка в координатах экрана (когда режим камеры включён и разметка показана). */
  frameRect(): DOMRect {
    return this.frame.getBoundingClientRect();
  }

  setState(state: ShotState | null): void {
    const key = state ? state.key : 'none';
    if (key === this.key) return;
    this.key = key;
    const ready = state?.kind === 'ready' && state.quality !== null;
    this.frame.dataset.q = ready ? (state?.quality ?? '') : '';
    this.shutter.classList.toggle('ready', ready);
    if (ready && state?.quality) {
      this.status.textContent = 'Существо в кадре · качество: ' + QUALITY_LABEL[state.quality].toLowerCase();
    } else {
      this.status.textContent = state?.kind === 'off' ? TEXT.off : TEXT.none;
    }
  }

  /** Вспышка при снимке. Перезапускается повторным добавлением класса. */
  flash(): void {
    this.flashEl.classList.remove('go');
    void this.flashEl.offsetWidth; // перезапуск CSS-анимации
    this.flashEl.classList.add('go');
  }

  /** Маленькое превью только что сделанного снимка рядом с затвором. */
  showThumb(dataUrl: string, quality: PhotoQuality): void {
    this.thumbImg.src = dataUrl;
    this.thumbText.textContent = QUALITY_LABEL[quality];
    this.thumb.dataset.q = quality;
    this.thumb.classList.add('show');
    window.clearTimeout(this.thumbTimer);
    this.thumbTimer = window.setTimeout(() => {
      this.thumb.classList.remove('show');
      this.thumbImg.removeAttribute('src'); // не держим картинку в памяти после показа
    }, 2200);
  }

  /** Выход из режима камеры: подпись возвращается в исходное состояние. */
  reset(): void {
    this.setState(null);
  }
}
