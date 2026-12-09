/**
 * Service Worker の登録（docs/spec.md 9）。本番ビルドだけで使う。
 * 新しい版のアプリが届いたら onUpdate を呼ぶ。利用者が「再読み込み」を押したら切り替えて読み直す。
 */
export function registerServiceWorker(onUpdate: (apply: () => void) => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = async (): Promise<void> => {
    let requested = false;
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      const notify = (w: ServiceWorker): void =>
        onUpdate(() => {
          requested = true;
          w.postMessage({ type: 'SKIP_WAITING' });
        });
      if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) notify(w);
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // 初めて入ったときにも controllerchange が来るので、利用者が更新を選んだときだけ読み直す
        if (requested) location.reload();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => undefined);
      });
    } catch {
      /* 登録できなくても使える（オフラインで開けないだけ） */
    }
  };
  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
}
