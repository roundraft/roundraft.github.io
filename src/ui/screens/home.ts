import type { AppContext, Screen } from '../../app/context';
import { classifyFetchError } from '../../app/errors';
import { sortPaths } from '../../app/tree-diff';
import type { FileRecord, RepoRecord } from '../../store/db';
import { versionId, versionsWithNotes } from '../../store/db';
import { cachedVersionIds, fileIdOfVersion, hasNewVersion, needsLatestInfo } from '../../store/library';
import { button, h, replace } from '../dom';
import { errorText } from '../notices';
import { formatDateTime, S } from '../strings';
import { noMarks, splitPath, topBar } from './common';

/** ホーム: 登録したリポジトリと PDF の一覧（docs/spec.md 6.2） */
export async function homeScreen(ctx: AppContext): Promise<Screen> {
  let destroyed = false;
  const errors = new Map<string, unknown>();
  const list = h('div');
  const status = h('p', { class: 'small muted', attrs: { 'aria-live': 'polite' } });
  const reloadBtn = button(S.reload, () => void refreshAll(false), 'btn ghost');
  const el = h(
    'div',
    null,
    topBar(S.homeTitle, { right: [reloadBtn, button(S.settings, () => ctx.go({ name: 'settings' }), 'btn ghost')] }),
    h('main', { class: 'page-body' }, ctx.noticeArea('home'), status, list, h('div', { class: 'row' }, button(S.addRepo, () => ctx.go({ name: 'add' }), 'btn'))),
  );

  // ---------- 最新版の日時（画面に見えている行の分だけ、1件ずつ取る） ----------
  const queue: { repo: RepoRecord; file: FileRecord }[] = [];
  const queued = new Set<string>();
  const rowUpdaters = new Map<string, (f: FileRecord) => void>();
  let pumping = false;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const t = en.target as HTMLElement & { _need?: { repo: RepoRecord; file: FileRecord } };
      io.unobserve(t);
      const need = t._need;
      if (need && !queued.has(need.file.id)) {
        queued.add(need.file.id);
        queue.push(need);
      }
    }
    void pump();
  });

  async function pump(): Promise<void> {
    if (pumping || !ctx.online()) return;
    pumping = true;
    while (queue.length && !destroyed) {
      const { repo, file } = queue.shift()!;
      try {
        const next = await ctx.library.fetchLatestInfo(repo, file);
        rowUpdaters.get(next.id)?.(next);
      } catch (e) {
        if (classifyFetchError(e).kind === 'rate-limit') {
          status.textContent = errorText(e);
          queue.length = 0;
        }
      } finally {
        queued.delete(file.id);
      }
    }
    pumping = false;
  }

  // ---------- 一覧を描く ----------
  async function draw(): Promise<void> {
    const repos = await ctx.library.repos();
    // 印（オフラインで開ける・メモあり）は、調べられなくても一覧は出す
    const cached = await cachedVersionIds(ctx.db).catch(noMarks);
    // メモのある PDF（どれかの版に、この端末で書いた線がある）
    const noted = new Set([...(await versionsWithNotes(ctx.db).catch(noMarks))].map(fileIdOfVersion));
    if (destroyed) return;
    io.disconnect();
    rowUpdaters.clear();
    if (repos.length === 0) {
      replace(list, h('section', { class: 'card' }, h('div', { class: 'pad' }, h('p', null, S.emptyHome))));
      return;
    }
    const cards: HTMLElement[] = [];
    for (const repo of repos) {
      const files = sortPaths((await ctx.library.files(repo)).filter((f) => !f.removed || f.lastOpenedAt));
      cards.push(repoCard(repo, files, cached, noted));
    }
    replace(list, ...cards);
  }

  function repoCard(repo: RepoRecord, files: FileRecord[], cached: Set<string>, noted: Set<string>): HTMLElement {
    const err = errors.get(repo.id);
    const meta = repo.checkedAt ? S.checkedAt(repo.checkedAt) : '';
    const items = files.map((f) => fileRow(repo, f, cached, noted));
    return h(
      'section',
      { class: 'card' },
      h('header', null, h('h2', null, repo.id), h('span', { class: 'meta' }, meta)),
      err ? h('div', { class: 'pad' }, h('p', { class: 'small' }, S.repoError(errorText(err)))) : null,
      repo.truncated ? h('div', { class: 'pad' }, h('p', { class: 'small muted' }, S.truncated)) : null,
      files.length ? h('ul', { class: 'list' }, ...items) : repo.checkedAt ? h('div', { class: 'pad' }, h('p', { class: 'muted' }, S.noPdfs)) : null,
    );
  }

  function fileRow(repo: RepoRecord, file: FileRecord, cached: Set<string>, noted: Set<string>): HTMLElement {
    const { dir, name } = splitPath(file.path);
    const meta = h('span', { class: 'meta' });
    const badges = h('span', { class: 'badges' });
    const update = (f: FileRecord): void => {
      file = f;
      meta.textContent = f.latestDate ? S.dateAndMessage(formatDateTime(f.latestDate), f.latestMessage ?? '') : S.latestUnknown;
      const marks: HTMLElement[] = [];
      if (hasNewVersion(f)) marks.push(h('span', { class: 'badge new' }, S.newVersion));
      if (noted.has(f.id)) marks.push(h('span', { class: 'badge' }, S.notesBadge));
      if (f.latestCommit && cached.has(versionId(repo.owner, repo.repo, f.path, f.latestCommit))) marks.push(h('span', { class: 'badge ok' }, S.offlineReady));
      if (f.removed) marks.push(h('span', { class: 'badge' }, S.removedFromBranch));
      badges.replaceChildren(...marks);
    };
    update(file);
    rowUpdaters.set(file.id, update);
    const open = h(
      'button',
      { type: 'button', class: 'row-link', on: { click: () => void openLatest() } },
      h('span', { class: 'name' }, dir ? h('span', { class: 'dir' }, dir) : null, name),
      meta,
      badges,
    );
    async function openLatest(): Promise<void> {
      open.disabled = true;
      meta.textContent = S.loading;
      const r = await ctx.library.latestForOpen(repo, file, ctx.online());
      open.disabled = false;
      if (destroyed) return;
      if (r.version) {
        ctx.go({ name: 'view', versionId: r.version.id });
        return;
      }
      update(file);
      meta.textContent = r.error ? errorText(r.error) : S.notCachedOffline;
    }
    const row = h('li', null, h('div', { class: 'item' }, open, button(S.versionsButton, () => ctx.go({ name: 'file', fileId: file.id }), 'btn')));
    if (needsLatestInfo(file)) {
      (row as HTMLElement & { _need?: unknown })._need = { repo, file };
      io.observe(row);
    }
    return row;
  }

  // ---------- 更新の確認（起動時・画面に戻ったとき・手動。docs/spec.md 4.3） ----------
  async function refreshAll(auto: boolean): Promise<void> {
    if (!ctx.online()) {
      status.textContent = S.err.offline;
      return;
    }
    reloadBtn.disabled = true;
    status.textContent = S.checking;
    let rateLimited: unknown = null;
    for (const repo of await ctx.library.repos()) {
      try {
        await ctx.library.refresh(repo, auto);
        errors.delete(repo.id);
      } catch (e) {
        errors.set(repo.id, e);
        if (classifyFetchError(e).kind === 'rate-limit') rateLimited = e;
      }
    }
    if (destroyed) return;
    reloadBtn.disabled = false;
    status.textContent = rateLimited ? `${errorText(rateLimited)} ${S.err.rateLimitHint}` : '';
    await draw();
  }

  await draw();
  void refreshAll(true);

  return {
    el,
    onVisible: () => void refreshAll(true),
    onOnline: () => void refreshAll(true),
    destroy: () => {
      destroyed = true;
      io.disconnect();
    },
  };
}
