import type { AppContext, Screen } from '../../app/context';
import { appLinkForRepo, expiryStatus, maskToken } from '../../github/setup';
import { removeRepo } from '../../store/library';
import { clearKey, getKey } from '../../store/settings';
import { button, confirmDialog, copyText, h, replace } from '../dom';
import { S } from '../strings';
import { topBar } from './common';

/**
 * 設定（docs/spec.md 6.2）。ステップ1では、PDF を読む鍵とリポジトリ、iPad に送るリンク。
 * メモ用リポジトリ・JSON の書き出し・保存容量・古い PDF の控えの削除はステップ4で足す。
 */
export async function settingsScreen(ctx: AppContext): Promise<Screen> {
  const keyBox = h('div');
  const repoBox = h('div');

  async function drawKey(): Promise<void> {
    const key = await getKey(ctx.db, 'pdf');
    const rows: HTMLElement[] = [];
    if (key) {
      const st = expiryStatus(key.savedAt, key.expiresInDays, Date.now());
      rows.push(
        h(
          'div',
          { class: 'pad stack' },
          h('p', null, h('strong', null, S.keyName.pdf)),
          h('p', { class: 'small' }, h('code', null, maskToken(key.value))),
          h('p', { class: 'small muted' }, S.settingsKeyDates(key.savedAt, st.expiresAt)),
          h(
            'div',
            { class: 'row' },
            button(S.settingsKeyRenew, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'renew' }), 'btn'),
            button(
              S.settingsKeyDelete,
              () =>
                void (async () => {
                  if (!(await confirmDialog(S.settingsKeyDeleteConfirm, S.settingsKeyDelete, S.cancel))) return;
                  await clearKey(ctx.db, 'pdf');
                  ctx.gh.setRejected('pdf', false);
                  ctx.refreshNotices();
                  await drawKey();
                })(),
              'btn danger',
            ),
          ),
        ),
      );
    } else {
      rows.push(
        h(
          'div',
          { class: 'pad stack' },
          h('p', null, h('strong', null, S.keyName.pdf)),
          h('p', { class: 'small muted' }, S.settingsKeyNone),
          h('p', { class: 'small muted' }, S.repoPublicKeyHint),
          h('div', { class: 'row' }, button(S.settingsKeyCreate, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'create' }), 'btn')),
        ),
      );
    }
    replace(keyBox, ...rows);
  }

  async function drawRepos(): Promise<void> {
    const repos = await ctx.library.repos();
    replace(
      repoBox,
      h(
        'ul',
        { class: 'list' },
        ...repos.map((r) => {
          const copyBtn = button(
            S.settingsRepoLink,
            () =>
              void (async () => {
                const ok = await copyText(appLinkForRepo(ctx.appUrl(), r.owner, r.repo));
                copyBtn.textContent = ok ? S.copied : S.copyFailed;
                setTimeout(() => (copyBtn.textContent = S.settingsRepoLink), 1600);
              })(),
            'btn',
          );
          return h(
            'li',
            null,
            h(
              'div',
              { class: 'pad stack' },
              h('p', null, h('strong', null, r.id), ' ', h('span', { class: 'badge' }, r.private ? S.privateRepo : S.publicRepo)),
              h(
                'div',
                { class: 'row' },
                copyBtn,
                button(
                  S.settingsRepoRemove,
                  () =>
                    void (async () => {
                      if (!(await confirmDialog(S.settingsRepoRemoveConfirm(r.id), S.settingsRepoRemove, S.cancel))) return;
                      await removeRepo(ctx.db, r.id);
                      await drawRepos();
                    })(),
                  'btn danger',
                ),
              ),
            ),
          );
        }),
      ),
      h('div', { class: 'pad' }, h('p', { class: 'small muted' }, S.settingsRepoLinkHint), h('div', { class: 'row' }, button(S.addRepo, () => ctx.go({ name: 'add' }), 'btn'))),
    );
  }

  await Promise.all([drawKey(), drawRepos()]);
  const el = h(
    'div',
    null,
    topBar(S.settingsTitle, { back: () => ctx.go({ name: 'home' }) }),
    h(
      'main',
      { class: 'page-body' },
      ctx.noticeArea('other'),
      h('section', { class: 'card' }, h('header', null, h('h2', null, S.settingsKeys)), keyBox),
      h('section', { class: 'card' }, h('header', null, h('h2', null, S.settingsRepos)), repoBox),
      h('section', { class: 'card' }, h('header', null, h('h2', null, S.settingsAbout)), h('div', { class: 'pad' }, h('p', { class: 'small' }, S.settingsAboutText))),
    ),
  );
  return { el };
}
