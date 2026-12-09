import type { AppContext, Screen } from '../../app/context';
import { checkRepo } from '../../app/repo-check';
import type { RepoSummary } from '../../github/client';
import { TOKEN_SETTINGS_URL } from '../../github/setup';
import { parseGitHubLocation } from '../../github/url';
import { getKey } from '../../store/settings';
import { button, externalLink, h, readClipboard, replace } from '../dom';
import { errorText } from '../notices';
import { S } from '../strings';
import { messageBox, topBar } from './common';

/**
 * 2つ目以降の PDF のリポジトリ（docs/spec.md 6.1）。
 * PDF を読む鍵で見えるリポジトリ（GET /user/repos）を一覧にして選ぶ。公開リポジトリはリンクを貼る。
 */
export async function addRepoScreen(ctx: AppContext, repoParam?: string): Promise<Screen> {
  let destroyed = false;
  const key = await getKey(ctx.db, 'pdf');
  const registered = new Set((await ctx.library.repos()).map((r) => r.id.toLowerCase()));

  const added = async (owner: string, repo: string, info: { defaultBranch: string; private: boolean }): Promise<void> => {
    const rec = await ctx.library.register(owner, repo, info);
    void ctx.library.refresh(rec).catch(() => undefined);
    ctx.go({ name: 'home' }, { replace: true });
  };

  // ---------- 鍵で見えるリポジトリ ----------
  const keyList = h('div', { class: 'pad' }, h('p', { class: 'muted' }, S.loading));
  const keyCard = key
    ? h(
        'section',
        { class: 'card' },
        h('header', null, h('h2', null, S.addFromKey)),
        keyList,
        h('div', { class: 'pad' }, h('p', { class: 'small muted' }, S.addFromKeyMissing), h('div', { class: 'row' }, externalLink(TOKEN_SETTINGS_URL, S.keyOpenList, 'btn'))),
      )
    : null;
  if (key) {
    void (async () => {
      try {
        const repos = await ctx.gh.forPdfRepo(null, (c) => c.listUserRepos());
        if (destroyed) return;
        const candidates = repos.filter((r) => !registered.has(r.fullName.toLowerCase()));
        if (!candidates.length) {
          replace(keyList, h('p', { class: 'muted' }, S.addFromKeyEmpty));
          return;
        }
        replace(keyList, h('ul', { class: 'list' }, ...candidates.map(repoRow)));
        keyList.className = '';
      } catch (e) {
        if (!destroyed) replace(keyList, h('p', { class: 'small' }, errorText(e)));
      }
    })();
  }

  function repoRow(r: RepoSummary): HTMLElement {
    return h(
      'li',
      null,
      h(
        'button',
        { type: 'button', class: 'row-link', on: { click: () => void added(r.owner, r.repo, { defaultBranch: r.defaultBranch, private: r.private }) } },
        h('span', { class: 'name' }, r.fullName),
        h('span', { class: 'meta' }, r.private ? S.privateRepo : S.publicRepo),
      ),
    );
  }

  // ---------- リンクを貼る ----------
  const input = h('input', {
    type: 'url',
    placeholder: S.repoPlaceholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    attrs: { 'aria-label': S.addByLink, inputmode: 'url' },
  });
  if (repoParam) input.value = repoParam.includes('://') ? repoParam : `https://github.com/${repoParam}`;
  const msg = messageBox();
  const after = h('div', { class: 'row' });
  const check = button(S.repoCheck, () => void run(), 'btn primary');

  async function run(): Promise<void> {
    after.replaceChildren();
    const loc = parseGitHubLocation(input.value);
    if (!loc) {
      msg.set('bad', S.repoBadLink);
      return;
    }
    const name = `${loc.owner}/${loc.repo}`;
    if (registered.has(name.toLowerCase())) {
      msg.set('info', S.repoAlready(name));
      return;
    }
    check.disabled = true;
    msg.set('info', S.checking);
    const r = await checkRepo(ctx.db, ctx.gh, loc.owner, loc.repo);
    check.disabled = false;
    if (destroyed) return;
    switch (r.kind) {
      case 'public':
      case 'keyed':
        await added(loc.owner, loc.repo, r.info);
        return;
      case 'need-key':
        msg.set('info', `${S.repoPrivate(name)} ${S.addNoKey}`);
        after.append(button(S.addMakeKey, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'create', repo: name }), 'btn primary'));
        return;
      case 'not-in-key':
        msg.set('bad', S.keyMissingRepos([name]));
        after.append(externalLink(TOKEN_SETTINGS_URL, S.keyOpenList, 'btn'));
        return;
      case 'key-rejected':
        msg.set('bad', S.keyRejected(S.keyName.pdf));
        after.append(button(S.keyRenewButton, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'renew' }), 'btn primary'));
        return;
      case 'error':
        msg.set('bad', errorText(r.error));
        return;
    }
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void run();
  });

  const linkCard = h(
    'section',
    { class: 'card' },
    h('header', null, h('h2', null, S.addByLink)),
    h(
      'div',
      { class: 'pad stack' },
      h(
        'div',
        { class: 'field' },
        input,
        button(
          S.paste,
          () =>
            void readClipboard().then((t) => {
              if (t) input.value = t.trim();
            }),
          'btn',
        ),
        check,
      ),
      msg.el,
      after,
    ),
  );

  const el = h('div', null, topBar(S.addTitle, { back: () => ctx.go({ name: 'home' }) }), h('main', { class: 'page-body' }, ctx.noticeArea('other'), linkCard, keyCard));
  if (repoParam) void run();
  return {
    el,
    destroy: () => {
      destroyed = true;
    },
  };
}
