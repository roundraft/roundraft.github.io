import type { RepoLocation } from '../github/url';
import type { InkDBHandle } from '../store/db';
import type { GitHubAccess } from './github-access';
import type { Library } from './library';
import type { Route } from './router';

/** 1つの画面 */
export interface Screen {
  el: HTMLElement;
  /** アプリに戻ってきたとき（visibilitychange で visible） */
  onVisible?(): void;
  /** オンラインに戻ったとき */
  onOnline?(): void;
  destroy?(): void;
}

/** 知らせを出す場所（ホームでは鍵の期限の知らせも出す。ビューアでは急ぎのものだけ） */
export type NoticePlace = 'home' | 'viewer' | 'other';

/** 画面から使うアプリ全体の機能 */
export interface AppContext {
  readonly db: InkDBHandle;
  readonly gh: GitHubAccess;
  readonly library: Library;
  /** 起動した URL の ?repo=（docs/spec.md 6.1） */
  readonly startRepo: RepoLocation | null;
  go(route: Route, opts?: { replace?: boolean }): void;
  online(): boolean;
  /** 全画面共通の知らせ（アプリの更新、オフライン、鍵の期限）を表示する場所を作る */
  noticeArea(place: NoticePlace): HTMLElement;
  /** 知らせを出し直す（鍵を保存したあとなど） */
  refreshNotices(): void;
  /** アプリの URL（?repo= や # を除いたもの） */
  appUrl(): string;
}
