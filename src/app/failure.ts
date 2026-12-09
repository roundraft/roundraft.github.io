import { APP_NAME } from '../config';
import { button, copyText, h } from '../ui/dom';
import { S } from '../ui/strings';
import { isStandalone } from '../ui/screens/common';

/**
 * 画面を作れなかったとき・起動できなかったときの表示（docs/spec.md 6.2）。
 * 理由と「読み込み直す」を出し、原因を調べる手がかり（詳しい情報）をコピーできるようにする。
 */

/** 画面に出す短い理由。「InvalidStateError: …」のように種類を付ける（ただの Error なら付けない） */
export function errorSummary(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'message' in e) {
    const { name, message } = e as { name?: unknown; message?: unknown };
    const msg = String(message);
    return typeof name === 'string' && name !== '' && name !== 'Error' ? `${name}: ${msg}` : msg;
  }
  return String(e);
}

/**
 * 詳しい情報: アプリの版、画面の種類、理由、呼び出しの履歴、端末の種類。
 * 鍵と、URL の # 以降（リポジトリやファイルの名前）は入れない。
 */
export function errorReport(e: unknown, where: string): string {
  const lines = [`${APP_NAME} ${__APP_BUILD__}`, `画面: ${where}`, errorSummary(e)];
  const stack = e instanceof Error && typeof e.stack === 'string' ? e.stack.trim() : '';
  if (stack) lines.push(...stack.split('\n').slice(0, 12));
  lines.push(navigator.userAgent, `standalone: ${String(isStandalone())}, online: ${String(navigator.onLine)}`);
  return lines.join('\n');
}

/**
 * 読み込み直して、ホームから始める（前回の画面には戻さない。壊れた画面を開き直し続けないように）。
 * before は読み込み直す前に済ませたいこと。端末内の保存場所が応答しなくても止まらないよう、待つのは少しだけ。
 */
export async function reloadAtHome(before?: () => Promise<void>): Promise<void> {
  if (before) await Promise.race([before().catch(() => undefined), new Promise((r) => setTimeout(r, 800))]);
  history.replaceState(history.state, '', '#/');
  location.reload();
}

/** 失敗を伝える欄: 理由、操作のボタン、詳しい情報（開くと読めて、コピーできる） */
export function failureCard(message: string, report: string, actions: HTMLElement[]): HTMLElement {
  const copyBtn = button(
    S.copy,
    () =>
      void copyText(report).then((ok) => {
        copyBtn.textContent = ok ? S.copied : S.copyFailed;
      }),
    'btn',
  );
  return h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'pad stack' },
      h('p', { attrs: { role: 'alert' } }, message),
      h('p', { class: 'small muted' }, S.failureHint),
      h('div', { class: 'row' }, ...actions),
      h('details', { class: 'error-details' }, h('summary', null, S.errorDetails), h('pre', null, report), h('div', { class: 'row' }, copyBtn)),
    ),
  );
}
