import type { AppContext, Screen } from '../../app/context';
import { checkRepo } from '../../app/repo-check';
import { parseGitHubLocation } from '../../github/url';
import { expiryStatus } from '../../github/setup';
import { getKey, setSetup } from '../../store/settings';
import { button, h, readClipboard } from '../dom';
import { errorText } from '../notices';
import { S } from '../strings';
import { isAppleTouchDevice, isStandalone, messageBox, topBar } from './common';

/**
 * 設定の案内（docs/spec.md 6.1）。
 * 0. ホーム画面への追加（iPad の Safari のタブで開かれていたら先へ進めない）
 * 1. PDF のリポジトリ（リンクを貼る。?repo= があれば入力済み）
 * 2. 読み取り用の鍵（非公開のとき。#/key/pdf/create に任せる）
 * 6. 完了（ステップ4で、3〜5 のメモ用リポジトリと書き込み用の鍵を足す）
 */
export async function setupScreen(ctx: AppContext): Promise<Screen> {
  const body = h('main', { class: 'page-body' });
  const el = h('div', null, topBar(S.setupTitle), body);
  const repos = await ctx.library.repos();

  if (isAppleTouchDevice() && !isStandalone()) {
    body.append(installStep());
    return { el };
  }
  if (repos.length === 0) {
    body.append(repoStep(ctx));
    return { el };
  }
  body.append(await doneStep(ctx));
  return { el };
}

/** 共有ボタンの絵（四角から上向きの矢印） */
function shareIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('class', 'illus');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', S.shareButton);
  svg.innerHTML =
    '<rect x="4" y="4" width="112" height="112" rx="24" fill="#1d4ed8" opacity=".1"/>' +
    '<path d="M42 52h-8v44h52V52h-8" fill="none" stroke="#1d4ed8" stroke-width="6" stroke-linejoin="round"/>' +
    '<path d="M60 74V22M46 36l14-14 14 14" fill="none" stroke="#1d4ed8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}

function installStep(): HTMLElement {
  return h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'pad stack' },
      h('p', { class: 'stepper' }, S.step(1, 3)),
      h('h2', null, S.installTitle),
      h('p', { class: 'lead' }, S.installLead),
      shareIcon(),
      h('ol', { class: 'steps' }, ...S.installSteps.map((t) => h('li', null, t))),
    ),
  );
}

function repoStep(ctx: AppContext): HTMLElement {
  const input = h('input', {
    type: 'url',
    placeholder: S.repoPlaceholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    attrs: { 'aria-label': S.repoTitle, inputmode: 'url' },
  });
  if (ctx.startRepo) input.value = `https://github.com/${ctx.startRepo.owner}/${ctx.startRepo.repo}`;
  const msg = messageBox();
  const after = h('div', { class: 'stack' });
  const check = button(S.repoCheck, () => void run(), 'btn primary');
  const pasteBtn = button(S.paste, () => void paste(), 'btn');

  async function paste(): Promise<void> {
    const t = await readClipboard();
    if (t) input.value = t.trim();
  }

  async function run(): Promise<void> {
    after.replaceChildren();
    const loc = parseGitHubLocation(input.value);
    if (!loc) {
      msg.set('bad', S.repoBadLink);
      return;
    }
    const name = `${loc.owner}/${loc.repo}`;
    check.disabled = true;
    msg.set('info', S.checking);
    const r = await checkRepo(ctx.db, ctx.gh, loc.owner, loc.repo);
    check.disabled = false;
    switch (r.kind) {
      case 'public': {
        await ctx.library.register(loc.owner, loc.repo, r.info);
        msg.set('ok', S.repoPublic(name));
        after.append(
          h('p', { class: 'small muted' }, S.repoPublicKeyHint),
          h(
            'div',
            { class: 'row' },
            button(S.repoUseWithoutKey, () => ctx.go({ name: 'setup' }, { replace: true }), 'btn primary'),
            button(S.repoMakeKeyOptional, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'create', repo: name }), 'btn'),
          ),
        );
        return;
      }
      case 'keyed':
        await ctx.library.register(loc.owner, loc.repo, r.info);
        ctx.go({ name: 'setup' }, { replace: true });
        return;
      case 'need-key':
      case 'not-in-key':
      case 'key-rejected':
        msg.set('info', S.repoPrivate(name));
        after.append(button(S.next, () => ctx.go({ name: 'key', kind: 'pdf', mode: 'create', repo: name }), 'btn primary'));
        return;
      case 'error':
        msg.set('bad', errorText(r.error));
        return;
    }
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void run();
  });

  return h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'pad stack' },
      h('p', { class: 'stepper' }, S.step(isAppleTouchDevice() ? 2 : 1, isAppleTouchDevice() ? 3 : 2)),
      h('h2', null, S.repoTitle),
      h('p', { class: 'lead' }, S.repoLead),
      isAppleTouchDevice() ? null : h('p', { class: 'small muted' }, S.installDesktop),
      h('div', { class: 'field' }, input, pasteBtn, check),
      msg.el,
      after,
    ),
  );
}

async function doneStep(ctx: AppContext): Promise<HTMLElement> {
  const key = await getKey(ctx.db, 'pdf');
  const until = key ? expiryStatus(key.savedAt, key.expiresInDays, Date.now()).expiresAt : undefined;
  const start = button(
    S.start,
    () => {
      void setSetup(ctx.db, { done: true }).then(() => ctx.go({ name: 'home' }, { replace: true }));
    },
    'btn primary',
  );
  return h(
    'section',
    { class: 'card' },
    h(
      'div',
      { class: 'pad stack' },
      h('p', { class: 'stepper' }, S.step(isAppleTouchDevice() ? 3 : 2, isAppleTouchDevice() ? 3 : 2)),
      h('h2', null, S.doneTitle),
      h('p', { class: 'lead' }, S.doneLead),
      until ? h('p', null, S.doneKey(until)) : null,
      h('div', { class: 'row' }, start),
    ),
  );
}
