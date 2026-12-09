// エントリーポイント。画面と処理は src/app/app.ts から始まる。
import './ui/app.css';
import { startApp } from './app/app';
import { errorReport, errorSummary, failureCard, reloadAtHome } from './app/failure';
import { button, h } from './ui/dom';
import { S } from './ui/strings';

const root = document.querySelector<HTMLElement>('#app');
if (root) {
  startApp(root).catch((e: unknown) => {
    // 端末内の保存（IndexedDB）が開けないなど、起動できないとき
    console.error(e);
    root.replaceChildren(
      h('main', { class: 'page-body' }, failureCard(S.bootFailed(errorSummary(e)), errorReport(e, 'boot'), [button(S.reloadApp, () => void reloadAtHome(), 'btn primary')])),
    );
  });
}
