// エントリーポイント。画面と処理は src/app/app.ts から始まる。
import './ui/app.css';
import { startApp } from './app/app';
import { S } from './ui/strings';

const root = document.querySelector<HTMLElement>('#app');
if (root) {
  startApp(root).catch((e: unknown) => {
    // 端末内の保存（IndexedDB）が開けないなど、起動できないとき
    root.textContent = S.bootFailed(e instanceof Error ? e.message : String(e));
  });
}
