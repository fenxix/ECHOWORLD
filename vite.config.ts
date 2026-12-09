import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** PWA-файлы лежат в корне проекта; при сборке они копируются в dist рядом с index.html. */
const PWA_FILES = [
  'manifest.webmanifest',
  'sw.js',
  'favicon.ico',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-192.png',
  'icon-maskable-512.png',
];

/**
 * PWA без сторонних плагинов:
 *  1) подключает manifest и иконки в <head>;
 *  2) после сборки копирует PWA-файлы из корня в dist;
 *  3) вписывает в sw.js список всех файлов из dist и хэш версии.
 * Новая сборка → новая версия кэша → игроку предложат обновиться.
 */
function pwa(): Plugin {
  let outDir = 'dist';
  let root = process.cwd();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });

  return {
    name: 'echo-pwa',
    configResolved(cfg) {
      outDir = cfg.build.outDir;
      root = cfg.root;
    },
    // 'post': теги добавляются после обработки HTML Vite, поэтому он не пытается «хэшировать» эти файлы.
    transformIndexHtml: {
      order: 'post',
      handler() {
        return [
          { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
          { tag: 'link', attrs: { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32.png' }, injectTo: 'head' },
          { tag: 'link', attrs: { rel: 'icon', href: './favicon.ico', sizes: 'any' }, injectTo: 'head' },
          { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './apple-touch-icon.png' }, injectTo: 'head' },
        ];
      },
    },
    closeBundle() {
      if (this.meta?.watchMode) return;
      if (!existsSync(join(outDir, 'index.html'))) return; // сборка не дошла до конца
      for (const name of PWA_FILES) {
        const from = join(root, name);
        if (!existsSync(from)) throw new Error(`PWA: не найден файл ${name} в корне проекта`);
        copyFileSync(from, join(outDir, name));
      }
      const swPath = join(outDir, 'sw.js');
      const files = walk(outDir)
        .filter((f) => f !== swPath && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha1');
      const urls = files.map((f) => {
        hash.update(relative(outDir, f)).update(readFileSync(f));
        return './' + relative(outDir, f).split('\\').join('/');
      });
      urls.unshift('./');
      const sw = readFileSync(swPath, 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 10))
        .replace('/*__PRECACHE__*/ []', JSON.stringify(urls, null, 2));
      writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [pwa()],
  server: { host: true },
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
});
