import type { JournalCard, JournalPhoto } from './Journal';
import { QUALITY_LABEL } from './PhotoTypes';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Каталог существ. Строит карточки из готовых данных (JournalCard) и ничего не знает про игру.
 * Весь текст ставится через textContent. Перерисовка идёт только при открытии журнала и только если данные менялись.
 */
export class JournalPanel {
  private cards: JournalCard[] = [];
  private photoSrc: (id: string) => string | null = () => null;
  private dirty = true;

  constructor(private readonly list: HTMLElement) {}

  setData(cards: JournalCard[], photoSrc: (id: string) => string | null): void {
    this.cards = cards;
    this.photoSrc = photoSrc;
    this.dirty = true;
  }

  render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.list.textContent = '';
    if (this.cards.length === 0) {
      const empty = node('div', 'jempty');
      empty.append(
        node('div', 'jempty-title', 'Записей пока нет'),
        node('div', 'jempty-text', 'Сфотографируйте существо камерой, чтобы в журнале появилась первая запись.'),
      );
      this.list.appendChild(empty);
      return;
    }
    for (const c of this.cards) this.list.appendChild(this.buildCard(c));
  }

  private buildCard(c: JournalCard): HTMLElement {
    const card = node('div', 'jcard' + (c.studied ? ' studied' : ''));

    // 1. Фотография
    const media = node('div', 'jmedia');
    media.appendChild(node('div', 'jlabel', 'Фотография'));
    const frame = node('div', 'jphoto');
    const img = node('img', 'jimg');
    img.alt = 'Фотография существа';
    img.decoding = 'async';
    const missing = node('div', 'jmissing', 'Снимок недоступен');
    const badge = node('span', 'jq');
    const date = node('span', 'jdate');
    frame.append(img, missing, badge, date);
    media.appendChild(frame);

    const thumbs = node('div', 'jthumbs');
    const buttons: HTMLButtonElement[] = [];
    const show = (p: JournalPhoto | undefined, active: number): void => {
      const src = p ? this.photoSrc(p.id) : null;
      if (src) img.src = src;
      else img.removeAttribute('src');
      frame.classList.toggle('empty', !src);
      badge.textContent = p ? 'Качество: ' + QUALITY_LABEL[p.quality].toLowerCase() : '';
      badge.dataset.q = p ? p.quality : '';
      date.textContent = p ? formatDate(p.takenAt) : '';
      buttons.forEach((b, i) => b.classList.toggle('on', i === active));
    };
    img.addEventListener('error', () => {
      img.removeAttribute('src');
      frame.classList.add('empty'); // повреждённая картинка: запись и всё остальное остаются
    });
    c.photos.forEach((p, i) => {
      if (c.photos.length < 2) return;
      const b = node('button', 'jthumb');
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('aria-label', 'Снимок ' + (i + 1));
      const src = this.photoSrc(p.id);
      if (src) {
        const t = node('img', 'jthumbimg');
        t.alt = '';
        t.decoding = 'async';
        t.src = src;
        b.appendChild(t);
      }
      b.dataset.q = p.quality;
      b.addEventListener('click', () => show(p, i));
      buttons.push(b);
      thumbs.appendChild(b);
    });
    if (buttons.length > 0) media.appendChild(thumbs);
    show(c.photos[0], 0);

    // Название, статус, категория
    const body = node('div', 'jbody');
    const head = node('div', 'jhead');
    head.append(node('div', 'jtitle', c.title), node('span', 'jstatus' + (c.studied ? ' ok' : ''), c.status));
    body.appendChild(head);
    const meta = node('div', 'jmeta');
    meta.append(this.pair('Категория', c.category), this.pair('Восприятие', c.perception));
    body.appendChild(meta);

    // 2–7. Характеристики: пока не открыты, показываются как «???»
    const traits = node('div', 'jtraits');
    for (const t of c.traits) {
      const row = node('div', 'jtrait' + (t.known ? ' known' : ''));
      row.append(node('span', 'jk', t.label), node('span', 'jv', t.value));
      traits.appendChild(row);
    }
    body.appendChild(traits);

    // Известные наблюдения
    body.appendChild(node('div', 'jlabel', 'Известные наблюдения'));
    if (c.observations.length === 0) {
      body.appendChild(node('div', 'jnone', 'Пока ничего не замечено.'));
    } else {
      const ul = node('ul', 'jobs');
      for (const o of c.observations) {
        ul.appendChild(node('li', '', o.count > 1 ? o.text + ' (×' + o.count + ')' : o.text));
      }
      body.appendChild(ul);
    }
    if (c.note) body.appendChild(node('div', 'jnote', c.note));

    card.append(media, body);
    return card;
  }

  private pair(k: string, v: string): HTMLElement {
    const e = node('div', 'jpair');
    e.append(node('span', 'jk', k), node('span', 'jv', v));
    return e;
  }
}
