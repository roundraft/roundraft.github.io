import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * 本番ビルドにだけ Content-Security-Policy を入れる（GitHub Pages はヘッダーを付けられないので meta で指定）。
 * 開発サーバーでは HMR の WebSocket を止めないよう入れない。
 * 通信先は api.github.com だけ。wasm-unsafe-eval は pdf.js の画像デコーダ（wasm）用。
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self' https://api.github.com",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const cspOnBuild = (): Plugin => ({
  name: 'csp-on-build',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

/** public/ の直下のファイル（pdfjs/ は使ったときに控えるので除く） */
function publicTopFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'pdfjs') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      for (const sub of readdirSync(p)) if (statSync(join(p, sub)).isFile()) out.push(`${name}/${sub}`);
    } else out.push(name);
  }
  return out;
}

/**
 * Service Worker を作る（docs/spec.md 9）。ビルドの出力の一覧を控える対象として src/sw/sw-template.js に埋める。
 * 版は出力の名前と中身から作るので、アプリが変わると sw.js も変わり、端末に「新しい版」が届く。
 */
const serviceWorker = (): Plugin => ({
  name: 'service-worker',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const hash = createHash('sha256');
    const files = Object.keys(bundle)
      .filter((f) => !f.endsWith('.map') && f !== 'sw.js')
      .sort();
    for (const f of files) {
      const item = bundle[f];
      hash.update(f);
      if (item && item.type === 'asset' && f.endsWith('.html')) hash.update(typeof item.source === 'string' ? item.source : Buffer.from(item.source));
    }
    const publicDir = join(process.cwd(), 'public');
    const extra = publicTopFiles(publicDir);
    for (const f of extra) hash.update(f).update(readFileSync(join(publicDir, f)));
    const precache = [...new Set(['index.html', ...files, ...extra])];
    const version = hash.digest('hex').slice(0, 16);
    const template = readFileSync(join(process.cwd(), 'src/sw/sw-template.js'), 'utf8');
    const source = template.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

export default defineConfig({
  base: './',
  plugins: [cspOnBuild(), serviceWorker()],
  // 困ったときの「詳しい情報」に、どのコミットのビルドかを出す（docs/spec.md 6.2）
  define: { __APP_BUILD__: JSON.stringify((process.env.GITHUB_SHA ?? 'local').slice(0, 7)) },
  // ソースマップは配るが、JS からは参照しない（hidden）。端末で出た呼び出しの履歴を、元のコードの場所に戻すのに使う
  build: { target: 'es2022', sourcemap: 'hidden' },
  // 単体テストは npm test（scripts/test.mjs）で動かす。Windows のドライブ文字の件はそちらを参照
  test: { include: ['tests/**/*.test.ts'] },
});
