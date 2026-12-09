import { button, h, type Child } from '../dom';
import { S } from '../strings';

/** 上の帯。左に戻る、中央に題、右に操作 */
export function topBar(title: Child, opts: { back?: () => void; sub?: Child; right?: Child[] } = {}): HTMLElement {
  return h(
    'header',
    { class: 'bar' },
    opts.back ? button('‹ ' + S.back, opts.back, 'btn ghost', { 'aria-label': S.back }) : null,
    h('h1', null, title, opts.sub ? h('span', { class: 'sub' }, opts.sub) : null),
    ...(opts.right ?? []),
  );
}

/** ファイルのパスを「フォルダ/」と「名前」に分ける */
export function splitPath(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf('/');
  return i < 0 ? { dir: '', name: path } : { dir: path.slice(0, i + 1), name: path.slice(i + 1) };
}

/** 結果の一言（成功・失敗・案内） */
export function messageBox(): { el: HTMLElement; set(kind: 'ok' | 'bad' | 'info', text: Child): void; clear(): void } {
  const el = h('div', { class: 'message', attrs: { role: 'status', 'aria-live': 'polite' } });
  return {
    el,
    set(kind, text) {
      el.className = `message ${kind}`;
      el.replaceChildren();
      if (text !== null && text !== undefined && text !== false) el.append(typeof text === 'string' ? document.createTextNode(text) : (text as Node));
    },
    clear() {
      el.className = 'message';
      el.replaceChildren();
    },
  };
}

/** iPad・iPhone の Safari か（iPadOS の Safari は Mac と名乗るので、タッチ点の数でも見る。Mac は 0、iPad は 5） */
export function isAppleTouchDevice(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 0);
}

/** ホーム画面の Web アプリとして開かれているか */
export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** 一覧の印（メモあり・オフラインで開ける）を調べられなかったとき。記録して、印なしで一覧を出す */
export function noMarks(e: unknown): Set<string> {
  console.error(e);
  return new Set<string>();
}
