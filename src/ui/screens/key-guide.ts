import type { AppContext, Screen } from '../../app/context';
import type { KeyKind, KeyMode } from '../../app/router';
import { GitHubError } from '../../github/client';
import { defaultTokenTemplates, parseTokenInput, TOKEN_SETTINGS_URL, tokenTemplateUrl } from '../../github/setup';
import { parseGitHubLocation } from '../../github/url';
import { SOURCE_URL } from '../../config';
import { getSetup, setKey } from '../../store/settings';
import { button, externalLink, h, readClipboard } from '../dom';
import { errorText } from '../notices';
import { S } from '../strings';
import { messageBox, topBar } from './common';

/**
 * 鍵（fine-grained personal access token）の作成・作り直しの案内（docs/spec.md 4.4、6.1 の手順 2）。
 * GitHub の作成画面は、名前（作成日時入り）・期限（1年）・権限を入力済みで開く。利用者はリポジトリを選び、
 * できた鍵をコピーして貼るだけ。作り直しのときは、最後に古い鍵の削除まで案内する。
 */
export async function keyGuideScreen(ctx: AppContext, kind: KeyKind, mode: KeyMode, repoParam?: string): Promise<Screen> {
  const setup = await getSetup(ctx.db);
  const registered = await ctx.library.repos();
  const extra = repoParam ? parseGitHubLocation(repoParam) : null;
  const extraName = extra ? `${extra.owner}/${extra.repo}` : null;
  // 鍵で選んでもらうリポジトリ: 登録済みの非公開リポジトリと、これから足すリポジトリ
  const mustSelect = [...new Set([...registered.filter((r) => r.private).map((r) => r.id), ...(extraName ? [extraName] : [])])];
  const owners = [...new Set(mustSelect.map((r) => r.split('/')[0] ?? ''))].filter(Boolean);
  const templates = defaultTokenTemplates({ pdfRepos: mustSelect });
  const template = kind === 'pdf' ? templates.pdf : templates.notes;
  const createUrl = tokenTemplateUrl(owners.length === 1 ? { ...template, owner: owners[0] } : template);

  const input = h('input', {
    type: 'text',
    placeholder: S.keyPastePlaceholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    attrs: { 'aria-label': S.keyName[kind] },
  });
  const msg = messageBox();
  const verifyBtn = button(S.keyVerify, () => void verify(), 'btn primary');
  const pasteBtn = button(S.paste, () => void paste(), 'btn');
  const doneArea = h('div', { class: 'row' });

  async function paste(): Promise<void> {
    const t = await readClipboard();
    if (t) input.value = t.trim();
  }

  async function verify(): Promise<void> {
    const parsed = parseTokenInput(input.value);
    if (!parsed.ok) {
      msg.set('bad', S.keyBad[parsed.reason]);
      return;
    }
    verifyBtn.disabled = true;
    msg.set('info', S.keyVerifying);
    try {
      const client = ctx.gh.client(parsed.token);
      // 鍵そのものが使えるか（fine-grained でも権限なしで呼べる）
      await client.getAuthenticatedUser();
      // 選んでもらうはずのリポジトリが、この鍵で見えるか
      const missing: string[] = [];
      let extraInfo: { defaultBranch: string; private: boolean } | null = null;
      if (kind === 'pdf') {
        for (const id of mustSelect) {
          const [o = '', r = ''] = id.split('/');
          try {
            const info = await client.getRepo(o, r);
            if (id === extraName) extraInfo = info;
          } catch (e) {
            if (e instanceof GitHubError && e.status === 404) missing.push(id);
            else throw e;
          }
        }
      }
      if (missing.length) {
        msg.set('bad', S.keyMissingRepos(missing));
        return;
      }
      await setKey(ctx.db, kind, parsed.token);
      ctx.gh.setRejected(kind, false);
      input.value = '';
      if (extra && extraInfo) {
        const rec = await ctx.library.register(extra.owner, extra.repo, extraInfo);
        void ctx.library.refresh(rec).catch(() => undefined);
      }
      ctx.refreshNotices();
      if (mode === 'renew') {
        msg.set('ok', S.keySavedRenew);
        doneArea.replaceChildren(button(S.keyDone, () => ctx.go({ name: 'home' }), 'btn primary'));
        return;
      }
      msg.set('ok', S.keySaved);
      ctx.go(setup.done ? { name: 'home' } : { name: 'setup' }, { replace: true });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 401) msg.set('bad', S.keyRejectedOnVerify);
      else msg.set('bad', errorText(e));
    } finally {
      verifyBtn.disabled = false;
    }
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void verify();
  });

  const steps = h(
    'ol',
    { class: 'steps' },
    h('li', null, S.keyStepOpen, h('div', { class: 'row' }, externalLink(createUrl, S.keyStepOpenButton, 'btn primary'))),
    h('li', null, kind === 'pdf' ? S.keyStepRepos(mustSelect) : S.keyStepRepos([])),
    h('li', null, S.keyStepGenerate),
    h('li', null, S.keyStepCopy),
    h('li', null, S.keyStepPaste, h('div', { class: 'field' }, input, pasteBtn, verifyBtn), msg.el, doneArea),
    mode === 'renew' ? h('li', null, S.keyStepDeleteOld, h('div', { class: 'row' }, externalLink(TOKEN_SETTINGS_URL, S.keyOpenList, 'btn'))) : null,
  );

  // PC で作る場合（iPad で GitHub にログインするのが面倒なとき）。入れる項目を、この人の場合に合わせて示す
  const pcGuide = h(
    'details',
    { class: 'pc-guide' },
    h('summary', null, S.keyPcSummary),
    h('p', null, S.keyPcLead),
    h(
      'ol',
      null,
      h('li', null, S.keyPcOpen(SOURCE_URL)),
      h(
        'li',
        null,
        S.keyPcFields,
        h(
          'ul',
          null,
          h('li', null, S.keyPcName(template.name)),
          h('li', null, S.keyPcOwner(owners.length === 1 ? (owners[0] ?? null) : null, kind)),
          h('li', null, S.keyPcExpiry),
          h('li', null, S.keyPcRepos(mustSelect, kind)),
          h('li', null, S.keyPcPerm[kind]),
        ),
      ),
      h('li', null, S.keyPcGenerate),
      h('li', null, S.keyPcSend),
      h('li', null, S.keyPcDelete),
    ),
  );

  const back = (): void => ctx.go(setup.done ? { name: mode === 'renew' ? 'home' : 'settings' } : { name: 'setup' });
  const el = h(
    'div',
    null,
    topBar(S.keyGuideTitle[mode], { back, sub: S.keyName[kind] }),
    h(
      'main',
      { class: 'page-body' },
      h('section', { class: 'card' }, h('div', { class: 'pad stack' }, h('p', { class: 'lead' }, S.keyGuideLead[kind][mode]), steps, h('p', { class: 'small muted' }, S.keyReturnHint), pcGuide)),
    ),
  );
  return { el };
}
