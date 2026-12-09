import type { AppContext, Screen } from '../../app/context';
import { versionsWithNotes, type FileRecord, type VersionRecord } from '../../store/db';
import { cachedVersionIds } from '../../store/library';
import { button, h, replace } from '../dom';
import { errorText } from '../notices';
import { formatDateTime, S } from '../strings';
import { messageBox, noMarks, splitPath, topBar } from './common';

/** 版の一覧: コミットの日時とメッセージ。タップでその版を開く（docs/spec.md 6.2） */
export async function versionsScreen(ctx: AppContext, fid: string): Promise<Screen> {
  let destroyed = false;
  const file = await ctx.library.getFileById(fid);
  const repo = file ? await ctx.library.getRepoById(file.repoId) : undefined;
  const back = (): void => ctx.go({ name: 'home' });
  if (!file || !repo) {
    return { el: h('div', null, topBar(S.versionsTitle, { back }), h('main', { class: 'page-body' }, h('p', null, S.noVersions))) };
  }
  const { name } = splitPath(file.path);
  const list = h('ul', { class: 'list' });
  const msg = messageBox();
  const more = button(S.moreVersions, () => void load(page + 1), 'btn');
  more.hidden = true;
  let page = 0;
  let versions: VersionRecord[] = await ctx.library.storedVersions(file);

  async function draw(f: FileRecord): Promise<void> {
    // 印（オフラインで開ける・メモあり）は、調べられなくても一覧は出す
    const cached = await cachedVersionIds(ctx.db).catch(noMarks);
    const noted = await versionsWithNotes(ctx.db).catch(noMarks);
    if (destroyed) return;
    if (!versions.length) {
      replace(list, h('li', null, h('div', { class: 'pad' }, h('p', { class: 'muted' }, ctx.online() ? S.loading : S.noVersions))));
      return;
    }
    replace(
      list,
      ...versions.map((v) => {
        const marks: HTMLElement[] = [];
        if (v.commit === f.latestCommit && !f.removed) marks.push(h('span', { class: 'badge new' }, S.latestBadge));
        if (noted.has(v.id)) marks.push(h('span', { class: 'badge' }, S.notesBadge));
        if (cached.has(v.id)) marks.push(h('span', { class: 'badge ok' }, S.offlineReady));
        if (v.lastOpenedAt) marks.push(h('span', { class: 'badge' }, S.openedBadge));
        return h(
          'li',
          null,
          h(
            'button',
            { type: 'button', class: 'row-link', on: { click: () => ctx.go({ name: 'view', versionId: v.id }) } },
            h('span', { class: 'name' }, formatDateTime(v.date) || v.commit.slice(0, 7)),
            h('span', { class: 'meta' }, S.messageAndAuthor(v.message, v.author)),
            marks.length ? h('span', { class: 'badges' }, ...marks) : null,
          ),
        );
      }),
    );

  }

  async function load(p: number): Promise<void> {
    if (!ctx.online()) {
      msg.set('info', S.versionsOffline);
      return;
    }
    more.disabled = true;
    try {
      const res = await ctx.library.fetchVersions(repo!, file!, p);
      if (destroyed) return;
      page = p;
      const known = new Map(versions.map((v) => [v.id, v]));
      for (const v of res.versions) known.set(v.id, v);
      versions = [...known.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      more.hidden = !res.more;
      msg.clear();
      const fresh = (await ctx.library.getFileById(fid)) ?? file!;
      await draw(fresh);
    } catch (e) {
      msg.set('bad', errorText(e));
    } finally {
      more.disabled = false;
    }
  }

  const el = h(
    'div',
    null,
    topBar(name, { back, sub: repo.id }),
    h('main', { class: 'page-body' }, ctx.noticeArea('other'), msg.el, h('section', { class: 'card' }, list), h('div', { class: 'row' }, more)),
  );
  await draw(file);
  void load(1);
  return {
    el,
    onOnline: () => void load(1),
    destroy: () => {
      destroyed = true;
    },
  };
}
