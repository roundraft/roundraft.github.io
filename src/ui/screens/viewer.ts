import type { AppContext, Screen } from '../../app/context';
import { InkDocument, randomId, type Applied, type InkSnapshot } from '../../ink/document';
import type { ToolState } from '../../ink/tools';
import type { SourceRef } from '../../notes/format';
import { fileId, loadNotes, saveApplied, versionId, type FileRecord, type RepoRecord, type VersionRecord } from '../../store/db';
import { putVersion, splitVersionId } from '../../store/library';
import { getInkTools, setInkTools } from '../../store/settings';
import { PdfPages, pageSizes } from '../../pdf/pages';
import type { PdfDocument } from '../../pdf/pdfjs';
import { button, h } from '../dom';
import { InkView } from '../ink-view';
import { inkToolbar } from '../ink-toolbar';
import { errorText } from '../notices';
import { formatDateTime, S } from '../strings';
import { splitPath, topBar } from './common';

/** 「新しい版があります」の確かめの最短間隔（画面に戻るたびに API を使いすぎない） */
const CHECK_MS = 60_000;

/**
 * ビューア: PDF の表示と控え、新しい版の知らせ（ステップ1）、手書きと端末内への保存（ステップ2）。
 * 選択と図形（ステップ3）・GitHub への同期と保存状態の表示（ステップ4）はここに足していく。
 */
export async function viewerScreen(ctx: AppContext, vid: string): Promise<Screen> {
  let destroyed = false;
  let doc: PdfDocument | null = null;
  let pages: PdfPages | null = null;
  let ink: InkView | null = null;
  let notes: InkDocument | null = null;
  let lastCheck = 0;
  let loading = false;

  const parts = splitVersionId(vid);
  const repo = parts ? await ctx.library.getRepoById(`${parts.owner}/${parts.repo}`) : undefined;
  const back = (): void => ctx.go({ name: 'home' });
  if (!parts || !repo) {
    return { el: h('div', null, topBar(S.appName, { back }), h('main', { class: 'page-body' }, h('p', null, S.err.notFound))) };
  }
  let file: FileRecord = (await ctx.library.getFileById(fileId(parts.owner, parts.repo, parts.path))) ?? (await ctx.library.ensureFile(repo, parts.path));
  const stored = await ctx.library.getVersionById(vid);
  const version: VersionRecord = stored ?? { id: vid, fileId: file.id, commit: parts.commit, date: '', message: '' };
  if (!stored) await putVersion(ctx.db, version);
  const src: SourceRef = { owner: parts.owner, repo: parts.repo, path: parts.path, commit: parts.commit };

  // ---------- 道具の帯 ----------
  let tools: ToolState = await getInkTools(ctx.db);
  const toolbar = inkToolbar(tools, {
    change: (s) => {
      tools = s;
      // 投げ縄から別の道具に変えたら、選択を外す（docs/spec.md 7.4）
      if (s.tool !== 'lasso') ink?.clearSelection();
      setInkTools(ctx.db, s).catch(() => undefined);
    },
    undo: () => undo(),
    redo: () => redo(),
  });

  const { name } = splitPath(file.path);
  const sub = h('span', null, versionLabel(version));
  const newer = h('div');
  const saveError = h('div', { class: 'notice bad', attrs: { role: 'alert' } });
  saveError.hidden = true;
  const local = h('div', { class: 'notices' }, saveError, newer);
  const scroller = h('div', { class: 'scroller' });
  const container = h('div', { class: 'pages' });
  const status = h('div', { class: 'loading', attrs: { role: 'status', 'aria-live': 'polite' } }, S.openingPdf);
  scroller.append(status, container);
  const el = h(
    'div',
    { class: 'viewer' },
    topBar(name, { back, sub, right: [button(S.versionsButton, () => ctx.go({ name: 'file', fileId: file.id }), 'btn ghost')] }),
    toolbar.el,
    ctx.noticeArea('viewer'),
    local,
    scroller,
  );

  function versionLabel(v: VersionRecord): string {
    const d = v.date ? formatDateTime(v.date) : v.commit.slice(0, 7);
    return S.dateAndMessage(d, v.message);
  }

  // ---------- 端末内への保存（docs/spec.md 5.1 の1段目。1本書くごとにすぐ保存する） ----------
  // 保存は順番に行う。失敗したら残りを持ったまま知らせ、次の変更か「もう一度保存」でやり直す（同じ操作を2回保存しても結果は同じ）
  const pending: Applied[] = [];
  let flushing: Promise<void> | null = null;

  function flush(): Promise<void> {
    flushing ??= (async () => {
      try {
        while (pending.length) {
          await saveApplied(ctx.db, vid, src, pending[0]!);
          pending.shift();
        }
        saveError.hidden = true;
      } catch (e) {
        if (!destroyed) {
          saveError.replaceChildren(h('p', null, S.ink.saveFailed(e instanceof Error ? e.message : String(e))), button(S.ink.saveRetry, () => void flush(), 'btn'));
          saveError.hidden = false;
        }
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  function changed(applied: Applied): void {
    pending.push(applied);
    void flush();
    if (notes) toolbar.setHistory(notes.canUndo, notes.canRedo);
  }

  function undo(): void {
    if (!notes || !ink || ink.busy) return;
    ink.clearSelection();
    const a = notes.undo();
    if (!a) return;
    ink.repaint(a);
    changed(a);
  }

  function redo(): void {
    if (!notes || !ink || ink.busy) return;
    ink.clearSelection();
    const a = notes.redo();
    if (!a) return;
    ink.repaint(a);
    changed(a);
  }

  /** 外付けのキーボード: ⌘Z（Ctrl+Z）で取り消し、⇧⌘Z（Ctrl+Y）でやり直し */
  const onKey = (e: KeyboardEvent): void => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (k === 'y' && !e.shiftKey) {
      e.preventDefault();
      redo();
    }
  };
  document.addEventListener('keydown', onKey);

  // ---------- PDF とメモを開く ----------
  async function load(): Promise<void> {
    if (loading || doc) return;
    loading = true;
    try {
      await loadOnce();
    } finally {
      loading = false;
    }
  }

  async function loadOnce(): Promise<void> {
    status.textContent = S.openingPdf;
    status.hidden = false;
    const notesLoad: Promise<InkSnapshot> = loadNotes(ctx.db, vid);
    notesLoad.catch(() => undefined);
    let data: Uint8Array;
    try {
      const res = await ctx.library.loadPdf(repo!, file, version, (loaded, total) => {
        if (!destroyed) status.textContent = S.downloading(loaded, total);
      });
      data = res.data;
    } catch (e) {
      if (destroyed) return;
      status.replaceChildren(
        h('p', null, ctx.online() ? S.pdfOpenFailed(errorText(e)) : S.notCachedOffline),
        h('div', { class: 'row', style: 'justify-content:center' }, button(S.retry, () => void load(), 'btn')),
      );
      return;
    }
    if (destroyed) return;
    try {
      // pdf.js は大きいので、ビューアを開いたときに読み込む（ホームの表示を速くする）
      const { openPdf } = await import('../../pdf/pdfjs');
      doc = await openPdf(data);
      if (destroyed) {
        void doc.loadingTask.destroy();
        return;
      }
      const sizes = await pageSizes(doc);
      if (destroyed) return;
      status.hidden = true;
      pages = new PdfPages(doc, scroller, container, sizes, {
        onAttach: (slot) => ink?.attach(slot),
        onRelease: (slot) => ink?.release(slot),
        onDetail: (slot, region) => ink?.setDetail(slot, region),
        onError: (slot) => {
          if (!slot.el.querySelector('.page-error')) slot.el.append(h('div', { class: 'page-error' }, S.pageFailed));
        },
      });
      await ctx.library.markOpened(file, version);
      await ctx.library.setPageCount(version, doc.numPages);
    } catch (e) {
      if (destroyed) return;
      status.hidden = false;
      status.replaceChildren(h('p', null, S.pdfOpenFailed(e instanceof Error ? e.message : String(e))));
      return;
    }
    await startInk(notesLoad);
  }

  /** 手書きを始める（この版のメモを端末から読み、書けるようにする） */
  async function startInk(notesLoad: Promise<InkSnapshot>): Promise<void> {
    let snap: InkSnapshot;
    try {
      snap = await notesLoad;
    } catch (e) {
      if (destroyed) return;
      saveError.replaceChildren(h('p', null, S.ink.loadFailed(e instanceof Error ? e.message : String(e))));
      saveError.hidden = false;
      return;
    }
    if (destroyed || !pages || ink) return;
    notes = new InkDocument(randomId, Date.now, snap);
    ink = new InkView({
      doc: notes,
      pages,
      scroller,
      container,
      host: el,
      tools: () => tools,
      onChange: changed,
      onTwoFingerTap: undo,
    });
    toolbar.setHistory(notes.canUndo, notes.canRedo);
    // 書けるようになった印（E2E が待つ）
    el.dataset.ink = 'ready';
  }

  /** 新しい版があれば知らせる（docs/spec.md 4.3） */
  async function checkNewer(force = false): Promise<void> {
    if (!ctx.online() || (!force && Date.now() - lastCheck < CHECK_MS)) return;
    lastCheck = Date.now();
    try {
      file = await ctx.library.fetchLatestInfo(repo as RepoRecord, file);
    } catch {
      return;
    }
    if (destroyed) return;
    const latest = file.latestCommit;
    if (!latest || latest === version.commit) {
      newer.replaceChildren();
      return;
    }
    const latestId = versionId(parts!.owner, parts!.repo, file.path, latest);
    const banner = h(
      'div',
      {
        class: 'notice accent',
        attrs: { role: 'button', tabindex: 0 },
        on: {
          click: () => ctx.go({ name: 'view', versionId: latestId }),
          keydown: (e: KeyboardEvent) => {
            if (e.key === 'Enter') ctx.go({ name: 'view', versionId: latestId });
          },
        },
      },
      h('p', null, S.newerVersion(file.latestDate ? formatDateTime(file.latestDate) : latest.slice(0, 7), file.latestMessage ?? '')),
    );
    newer.replaceChildren(banner);
  }

  void load();
  void checkNewer(true);

  return {
    el,
    onVisible: () => void checkNewer(),
    onOnline: () => {
      if (!doc) void load();
      void checkNewer(true);
    },
    destroy: () => {
      destroyed = true;
      document.removeEventListener('keydown', onKey);
      ink?.destroy();
      pages?.destroy();
      void doc?.loadingTask.destroy();
      // 保存しきれていない操作があれば、画面を閉じる前にもう一度試す
      void flush();
    },
  };
}
