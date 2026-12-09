import { classifyFetchError } from '../app/errors';
import type { NoticePlace } from '../app/context';
import type { KeyKind } from '../store/settings';
import { button, h } from './dom';
import { S } from './strings';

/** 通信の失敗を、利用者向けの文に */
export function errorText(e: unknown): string {
  const info = classifyFetchError(e);
  switch (info.kind) {
    case 'offline':
      return S.err.offline;
    case 'auth':
      return S.err.auth;
    case 'not-found':
      return S.err.notFound;
    case 'forbidden':
      return S.err.forbidden;
    case 'rate-limit':
      return S.err.rateLimit(info.resetAt);
    case 'too-large':
      return S.err.tooLarge;
    case 'server':
      return S.err.server;
    default:
      return S.err.other(e instanceof Error ? e.message : String(e));
  }
}

export interface KeyNotice {
  kind: KeyKind;
  status: 'soon' | 'expired' | 'rejected';
  daysLeft?: number;
  expiresAt?: number;
}

export interface NoticeState {
  online: boolean;
  /** 新しい版のアプリがあるとき、切り替える関数 */
  update: (() => void) | null;
  keys: KeyNotice[];
}

export interface NoticeActions {
  renew(kind: KeyKind): void;
  snooze(kind: KeyKind): void;
}

/** 共通の知らせを描く。ビューアでは「期限が近い」は出さず、切れた・断られたものだけ出す */
export function renderNotices(host: HTMLElement, st: NoticeState, place: NoticePlace, act: NoticeActions): void {
  const items: HTMLElement[] = [];
  if (st.update) {
    const apply = st.update;
    items.push(h('div', { class: 'notice ok', attrs: { role: 'status' } }, h('p', null, S.appUpdate), button(S.appUpdateButton, () => apply(), 'btn')));
  }
  for (const k of st.keys) {
    if (k.status === 'soon' && place === 'viewer') continue;
    const name = S.keyName[k.kind];
    const text =
      k.status === 'soon' && k.daysLeft !== undefined && k.expiresAt !== undefined
        ? S.keySoon(name, k.daysLeft, k.expiresAt)
        : k.status === 'expired'
          ? S.keyExpired(name)
          : S.keyRejected(name);
    const buttons = [button(S.keyRenewButton, () => act.renew(k.kind), 'btn')];
    if (k.status === 'soon') buttons.push(button(S.later, () => act.snooze(k.kind), 'btn ghost'));
    items.push(h('div', { class: `notice ${k.status === 'soon' ? 'warn' : 'bad'}`, attrs: { role: 'status' } }, h('p', null, text), ...buttons));
  }
  host.replaceChildren(...items);
}
