import { expiryStatus, repoFromAppUrl } from '../github/setup';
import { openInkDB, type InkDBHandle } from '../store/db';
import { getKey, getLastRoute, getSetup, getSnooze, setLastRoute, setSnooze, type KeyKind } from '../store/settings';
import { renderNotices, type KeyNotice, type NoticeState } from '../ui/notices';
import { S } from '../ui/strings';
import { addRepoScreen } from '../ui/screens/add-repo';
import { homeScreen } from '../ui/screens/home';
import { keyGuideScreen } from '../ui/screens/key-guide';
import { settingsScreen } from '../ui/screens/settings';
import { setupScreen } from '../ui/screens/setup';
import { versionsScreen } from '../ui/screens/versions';
import { viewerScreen } from '../ui/screens/viewer';
import type { AppContext, NoticePlace, Screen } from './context';
import { GitHubAccess } from './github-access';
import { Library } from './library';
import { isRestorable, parseRoute, routeHash, type Route } from './router';
import { registerServiceWorker } from './sw-register';

const DAY_MS = 86_400_000;

/** 起動する。永続化を求め、DB を開き、前回の画面か設定の案内を出す */
export async function startApp(root: HTMLElement): Promise<void> {
  try {
    // 自動削除の対象から外すよう求める。許可されるとは限らない（docs/spec.md 3.4）
    await navigator.storage?.persist?.();
  } catch {
    /* 対応していなければ何もしない */
  }
  const db = await openInkDB();
  const app = new App(db, root);
  await app.start();
}

class App implements AppContext {
  readonly gh: GitHubAccess;
  readonly library: Library;
  readonly startRepo = repoFromAppUrl(location.href);
  private screen: Screen | null = null;
  private seq = 0;
  private update: (() => void) | null = null;
  private readonly hosts = new Map<HTMLElement, NoticePlace>();
  private noticeSeq = 0;

  constructor(
    readonly db: InkDBHandle,
    private readonly root: HTMLElement,
  ) {
    this.gh = new GitHubAccess(db);
    this.library = new Library(db, this.gh);
  }

  async start(): Promise<void> {
    window.addEventListener('hashchange', () => void this.render());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.refreshNotices();
        this.screen?.onVisible?.();
      }
    });
    window.addEventListener('online', () => {
      this.refreshNotices();
      this.screen?.onOnline?.();
    });
    window.addEventListener('offline', () => this.refreshNotices());
    this.gh.onChange(() => this.refreshNotices());
    registerServiceWorker((apply) => {
      this.update = apply;
      this.refreshNotices();
    });
    await this.initialRoute();
    await this.render();
  }

  /** 起動したときの行き先（docs/spec.md 6.1: ?repo= が登録済みなら何もせず前回の画面を開く） */
  private async initialRoute(): Promise<void> {
    const setup = await getSetup(this.db);
    const current = parseRoute(location.hash);
    if (!setup.done) {
      if (current.name !== 'setup' && current.name !== 'key') this.replaceHash({ name: 'setup' });
      return;
    }
    if (this.startRepo) {
      const id = `${this.startRepo.owner}/${this.startRepo.repo}`;
      if (!(await this.library.getRepoById(id))) {
        this.replaceHash({ name: 'add', repo: id });
        return;
      }
    }
    if (current.name === 'home' && (location.hash === '' || location.hash === '#' || location.hash === '#/')) {
      const last = await getLastRoute(this.db);
      if (last) {
        const r = parseRoute(last);
        if (isRestorable(r) && r.name !== 'home') this.replaceHash(r);
      }
    }
  }

  private replaceHash(r: Route): void {
    history.replaceState(history.state, '', routeHash(r));
  }

  private async render(): Promise<void> {
    const seq = ++this.seq;
    const route = parseRoute(location.hash);
    const setup = await getSetup(this.db);
    if (seq !== this.seq) return;
    if (!setup.done && route.name !== 'setup' && route.name !== 'key') {
      this.go({ name: 'setup' }, { replace: true });
      return;
    }
    this.screen?.destroy?.();
    this.screen = null;
    this.hosts.clear();
    let screen: Screen;
    try {
      screen = await this.createScreen(route);
    } catch (e) {
      console.error(e);
      screen = homeErrorScreen(e);
    }
    if (seq !== this.seq) {
      screen.destroy?.();
      return;
    }
    this.root.replaceChildren(screen.el);
    this.screen = screen;
    window.scrollTo(0, 0);
    this.refreshNotices();
    if (isRestorable(route)) void setLastRoute(this.db, routeHash(route));
  }

  private createScreen(route: Route): Promise<Screen> | Screen {
    switch (route.name) {
      case 'home':
        return homeScreen(this);
      case 'setup':
        return setupScreen(this);
      case 'add':
        return addRepoScreen(this, route.repo);
      case 'file':
        return versionsScreen(this, route.fileId);
      case 'view':
        return viewerScreen(this, route.versionId);
      case 'settings':
        return settingsScreen(this);
      case 'key':
        return keyGuideScreen(this, route.kind, route.mode, route.repo);
    }
  }

  go(route: Route, opts: { replace?: boolean } = {}): void {
    const hash = routeHash(route);
    if (opts.replace) {
      this.replaceHash(route);
      void this.render();
    } else if (location.hash === hash) void this.render();
    else location.hash = hash;
  }

  online(): boolean {
    return navigator.onLine;
  }

  appUrl(): string {
    const u = new URL(location.href);
    u.hash = '';
    u.search = '';
    return u.toString();
  }

  noticeArea(place: NoticePlace): HTMLElement {
    const el = document.createElement('div');
    el.className = 'notices';
    el.setAttribute('aria-live', 'polite');
    this.hosts.set(el, place);
    return el;
  }

  refreshNotices(): void {
    const seq = ++this.noticeSeq;
    void this.noticeState().then((st) => {
      if (seq !== this.noticeSeq) return;
      for (const [host, place] of this.hosts) {
        renderNotices(host, st, place, {
          renew: (kind) => this.go({ name: 'key', kind, mode: 'renew' }),
          snooze: (kind) => {
            void setSnooze(this.db, kind, Date.now() + DAY_MS).then(() => this.refreshNotices());
          },
        });
      }
    });
  }

  /** 鍵の期限（貼った日から数えた目安）と、実際に断られたかで知らせを決める（docs/spec.md 4.4） */
  private async noticeState(): Promise<NoticeState> {
    const keys: KeyNotice[] = [];
    const now = Date.now();
    for (const kind of ['pdf', 'notes'] as KeyKind[]) {
      const rec = await getKey(this.db, kind);
      if (!rec) continue;
      if (this.gh.isRejected(kind)) {
        keys.push({ kind, status: 'rejected' });
        continue;
      }
      const st = expiryStatus(rec.savedAt, rec.expiresInDays, now);
      if (st.state === 'expired') keys.push({ kind, status: 'expired' });
      else if (st.state === 'soon' && (await getSnooze(this.db, kind)) <= now) {
        keys.push({ kind, status: 'soon', daysLeft: st.daysLeft, expiresAt: st.expiresAt });
      }
    }
    return { online: navigator.onLine, update: this.update, keys };
  }
}

function homeErrorScreen(e: unknown): Screen {
  const el = document.createElement('main');
  el.className = 'page-body';
  const p = document.createElement('p');
  p.textContent = S.screenFailed(e instanceof Error ? e.message : String(e));
  const a = document.createElement('a');
  a.href = '#/';
  a.className = 'btn';
  a.textContent = S.toHome;
  el.append(p, a);
  return { el };
}
