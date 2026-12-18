import type { JournalCard, JournalPhoto } from './Journal';
import type { ResearchCardView } from './LabResearch';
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
    if (c.research) body.appendChild(this.buildResearch(c.research));

    card.append(media, body);
    return card;
  }

  /** Раздел «Исследования»: по каждому направлению статус, прогресс, известное и неизвестное; затем кормление. */
  private buildResearch(r: ResearchCardView): HTMLElement {
    const box = node('div', 'jres');
    box.appendChild(node('div', 'jlabel', 'Исследования'));
    const sub = r.inLab ? 'Эхолис сейчас в лаборатории.' : 'Эхолис сейчас не в лаборатории.';
    const when = r.lastAt ? ' Последнее исследование: ' + formatDate(r.lastAt) + '.' : '';
    box.appendChild(node('div', 'jresmeta', sub + ' Проведено действий: ' + r.tests + '.' + when));
    for (const d of r.directions) {
      const dir = node('div', 'jdir ' + d.status);
      const head = node('div', 'jdirhead');
      head.append(node('span', 'jdirtitle', d.title), node('span', 'jdirstatus', d.statusText));
      const bar = node('div', 'jbar');
      const fill = node('span', 'jbarfill');
      fill.style.width = d.percent + '%';
      bar.appendChild(fill);
      dir.append(head, bar, node('div', 'jdirprog', d.progressText));
      if (d.known.length > 0) {
        const ul = node('ul', 'jknown');
        for (const k of d.known) ul.appendChild(node('li', '', k.value.startsWith('×') ? k.label + ' ' + k.value : k.label + ': ' + k.value));
        dir.appendChild(ul);
      }
      if (d.unknown.length > 0) dir.appendChild(node('div', 'junk', 'Неизвестно: ' + d.unknown.join(', ')));
      if (d.hint) dir.appendChild(node('div', 'jhint', d.hint));
      box.appendChild(dir);
    }
    if (r.feeding.length > 0) {
      box.appendChild(node('div', 'jlabel', 'Результаты кормления'));
      const ul = node('ul', 'jobs');
      for (const f of r.feeding) {
        ul.appendChild(node('li', '', f.name + ': проб ' + f.tests + ' — съел ' + f.eat + ', отказался ' + f.refuse + ', интерес ' + f.interest + ' (' + f.verdict + ')'));
      }
      box.appendChild(ul);
    }
    if (r.behavior.length > 0) {
      box.appendChild(node('div', 'jlabel', 'Наблюдения в лаборатории'));
      const ul = node('ul', 'jobs');
      for (const b of r.behavior) ul.appendChild(node('li', '', b.text + ' (×' + b.count + (b.confirmed ? ', подтверждено' : '') + ')'));
      box.appendChild(ul);
    }
    if (r.canReport) box.appendChild(node('div', 'jhint', 'Все направления завершены: составьте итоговый отчёт на исследовательском столе.'));
    return box;
  }

  private pair(k: string, v: string): HTMLElement {
    const e = node('div', 'jpair');
    e.append(node('span', 'jk', k), node('span', 'jv', v));
    return e;
  }
}
