import type { PanelView, StationKind } from './LabResearch';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Окно исследовательской станции. Ничего не знает про игру: получает готовое описание (PanelView) и сообщает,
 * какое действие выбрал игрок. Что изучено, что неизвестно и какие действия доступны — всё приходит в PanelView.
 * Весь текст ставится через textContent. Перерисовка только при открытии и после действия, не каждый кадр.
 */
export class ResearchPanel {
  onAction: (station: StationKind, actionId: string) => void = () => {};
  onClose: () => void = () => {};

  private readonly panel = node('div', 'panel rspanel');
  private readonly titleEl = node('span', 'rstitle');
  private readonly body = node('div', 'list rsbody');
  private readonly msg = node('div', 'rsmsg');
  private msgTimer = 0;
  private current: StationKind | null = null;

  constructor(root: HTMLElement) {
    const head = node('div', 'head');
    const close = node('button', 'btn close', '✕');
    close.type = 'button';
    close.tabIndex = -1;
    close.addEventListener('click', () => this.onClose());
    head.append(this.titleEl, close);
    this.panel.append(head, this.msg, this.body);
    root.appendChild(this.panel);
  }

  get station(): StationKind | null {
    return this.current;
  }

  /** Показывает окно станции. Сообщение прошлого открытия убирается. */
  show(station: StationKind, view: PanelView): void {
    this.current = station;
    this.msg.className = 'rsmsg';
    this.render(view);
    this.body.scrollTop = 0;
  }

  /** Перерисовывает то же окно после действия, сохраняя прокрутку. */
  refresh(view: PanelView): void {
    const top = this.body.scrollTop;
    this.render(view);
    this.body.scrollTop = top;
  }

  /** Короткое сообщение под заголовком: tone 'ok' — результат, 'warn' — почему действие недоступно. */
  say(text: string, tone: 'ok' | 'warn' | 'info' = 'info'): void {
    this.msg.textContent = text;
    this.msg.className = 'rsmsg show ' + tone;
    window.clearTimeout(this.msgTimer);
    this.msgTimer = window.setTimeout(() => this.msg.classList.remove('show'), 5000);
  }

  private render(view: PanelView): void {
    this.titleEl.textContent = view.title;
    this.body.textContent = '';
    this.body.appendChild(node('div', 'rsblurb', view.blurb));
    if (view.direction) {
      const st = node('div', 'rsstate');
      st.append(node('b', '', view.statusText), node('span', '', view.progressText));
      this.body.appendChild(st);
    }
    for (const sec of view.sections) {
      this.body.appendChild(node('div', 'sect', sec.title));
      const ul = node('ul', 'rslines');
      for (const l of sec.lines) ul.appendChild(node('li', l.known ? 'known' : '', l.text));
      this.body.appendChild(ul);
    }
    if (view.actions.length > 0) {
      this.body.appendChild(node('div', 'sect', 'Действия'));
      const station = this.current;
      for (const a of view.actions) {
        const b = node('button', 'btn rsact' + (a.enabled ? '' : ' off') + (a.warn ? ' warn' : ''));
        b.type = 'button';
        b.tabIndex = -1;
        b.append(node('span', 'rsactname', a.label));
        if (a.sub) b.append(node('span', 'rsactsub', a.sub));
        b.addEventListener('click', () => {
          if (!station) return;
          if (!a.enabled) {
            this.say(a.hint ?? 'Сейчас это недоступно.', 'warn');
            return;
          }
          this.onAction(station, a.id);
        });
        this.body.appendChild(b);
      }
    }
  }
}
