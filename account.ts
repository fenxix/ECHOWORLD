/** Экран аккаунта внутри «Совместной игры»: загрузка, ошибка, вход, профиль. */
import * as net from './net';

export function mountAccount(box: HTMLElement, onReady: (area: HTMLElement) => void): void {
  const area = document.createElement('div');
  area.className = 'account';
  box.append(area);

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  const field = (type: string, placeholder: string, value = '') => {
    const i = make('input', 'field');
    Object.assign(i, { type, placeholder, value });
    return i;
  };
  const status = make('p', 'note');
  const button = (text: string, fn: () => Promise<void>, cls = '') => {
    const b = make('button', 'mbtn ' + cls, text);
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      status.textContent = 'Загрузка…';
      try { await fn(); } catch (e) { status.textContent = (e as Error).message; }
      b.disabled = false;
    };
    return b;
  };

  function login(): void {
    const email = field('email', 'Почта');
    const pass = field('password', 'Пароль (от 6 символов)');
    status.textContent = '';
    area.replaceChildren(email, pass,
      button('Войти', async () => { await net.signIn(email.value.trim(), pass.value); await load(); }, 'primary'),
      button('Зарегистрироваться', async () => {
        if (await net.signUp(email.value.trim(), pass.value)) await load();
        else status.textContent = 'Проверьте почту и подтвердите адрес, затем войдите.';
      }),
      status);
  }

  async function load(): Promise<void> {
    area.replaceChildren(make('p', 'note', 'Загрузка…'));
    try {
      const id = await net.currentUserId();
      if (!id) return login();
      const profile = await net.getProfile(id);
      const nick = field('text', 'Никнейм (2–20 символов)', profile?.nickname ?? '');
      nick.maxLength = 20;
      status.textContent = '';
      const rest = make('div');
      area.replaceChildren(nick,
        button('Сохранить никнейм', async () => {
          const value = nick.value.trim();
          if (value.length < 2) throw new Error('Минимум 2 символа');
          await net.saveNickname(id, value);
          await load();
        }),
        button('Выйти из аккаунта', async () => { await net.signOut(); login(); }, 'ghost'),
        status, rest);
      if (profile) onReady(rest);
    } catch (e) {
      status.textContent = '';
      area.replaceChildren(
        make('p', 'note', 'Ошибка подключения: ' + (e as Error).message),
        button('Повторить', load), status);
    }
  }

  void load();
}
