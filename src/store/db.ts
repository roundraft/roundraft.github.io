import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Stroke } from '../ink/types';
import type { Applied, InkSnapshot } from '../ink/document';
import type { SourceRef } from '../notes/format';
import type { NotesLocal } from '../notes/sync';
import { mergeSnapshots } from '../notes/merge';

export interface RepoRecord {
  /** 'owner/repo' */
  id: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  /** 'pdf'（PDF を読む）か 'notes'（メモを置く） */
  role: 'pdf' | 'notes';
  addedAt: number;
  /** 非公開か（登録したときの GET /repos の結果） */
  private?: boolean;
  /** 最後に PDF の一覧を確かめた日時 */
  checkedAt?: number;
  /** PDF の一覧が途中で切れていた（git tree の truncated） */
  truncated?: boolean;
}

export interface FileRecord {
  /** 'owner/repo:path' */
  id: string;
  repoId: string;
  path: string;
  /** ブランチの最新の blob SHA（中身が変わると変わる） */
  blobSha: string;
  size: number;
  /** 最新版のコミット（まだ確かめていなければ null） */
  latestCommit: string | null;
  latestDate?: string;
  latestMessage?: string;
  /** latestCommit を確かめたときの blobSha。blobSha と違えば、最新版の情報を取り直す */
  infoBlobSha?: string;
  /** 利用者が最新版を開いたときの blobSha。blobSha と違えば「新しい版あり」 */
  seenBlobSha?: string;
  /** 最後に開いた版のコミット */
  lastOpenedCommit?: string;
  lastOpenedAt?: number;
  /** ブランチから消えた（古い版は開ける） */
  removed?: boolean;
  checkedAt: number;
}

export interface VersionRecord {
  /** 'owner/repo:path@commit' */
  id: string;
  fileId: string;
  commit: string;
  date: string;
  message: string;
  author?: string;
  pageCount?: number;
  lastOpenedAt?: number;
}

export interface StrokeRecord {
  /** 'versionId|strokeId' */
  key: string;
  versionId: string;
  stroke: Stroke;
}

export interface TombstoneRecord {
  key: string;
  versionId: string;
  id: string;
  deletedAt: number;
}

export interface SyncRecord {
  versionId: string;
  src: SourceRef;
  dirty: boolean;
  lastSyncedAt?: number;
  lastError?: string;
}

interface InkDB extends DBSchema {
  settings: { key: string; value: unknown };
  repos: { key: string; value: RepoRecord };
  files: { key: string; value: FileRecord; indexes: { byRepo: string } };
  versions: { key: string; value: VersionRecord; indexes: { byFile: string } };
  /**
   * 版ごとの PDF 本体（キー: versionId）。ArrayBuffer で持つ。
   * Blob は WebKit の一部の版で IndexedDB に入れられず（Playwright の WebKit で確認）、iOS でも過去に読めなくなる不具合があったため使わない
   */
  pdfs: { key: string; value: ArrayBuffer };
  strokes: { key: string; value: StrokeRecord; indexes: { byVersion: string } };
  tombstones: { key: string; value: TombstoneRecord; indexes: { byVersion: string } };
  sync: { key: string; value: SyncRecord };
}

export type InkDBHandle = IDBPDatabase<InkDB>;

export const DB_NAME = 'roundraft';
export const DB_VERSION = 1;

export const repoId = (owner: string, repo: string): string => `${owner}/${repo}`;
export const fileId = (owner: string, repo: string, path: string): string => `${owner}/${repo}:${path}`;
export const versionId = (owner: string, repo: string, path: string, commit: string): string => `${owner}/${repo}:${path}@${commit}`;
const rowKey = (vid: string, id: string): string => `${vid}|${id}`;

export function openInkDB(name = DB_NAME): Promise<InkDBHandle> {
  return openDB<InkDB>(name, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore('settings');
      db.createObjectStore('repos', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: 'id' }).createIndex('byRepo', 'repoId');
      db.createObjectStore('versions', { keyPath: 'id' }).createIndex('byFile', 'fileId');
      db.createObjectStore('pdfs');
      db.createObjectStore('strokes', { keyPath: 'key' }).createIndex('byVersion', 'versionId');
      db.createObjectStore('tombstones', { keyPath: 'key' }).createIndex('byVersion', 'versionId');
      db.createObjectStore('sync', { keyPath: 'versionId' });
    },
  });
}

/** ある版のメモを読む */
export async function loadNotes(db: InkDBHandle, vid: string): Promise<InkSnapshot> {
  const tx = db.transaction(['strokes', 'tombstones'], 'readonly');
  const [rows, tombs] = await Promise.all([
    tx.objectStore('strokes').index('byVersion').getAll(vid),
    tx.objectStore('tombstones').index('byVersion').getAll(vid),
  ]);
  await tx.done;
  const deleted = Object.fromEntries(tombs.map((t) => [t.id, t.deletedAt]));
  return { strokes: rows.map((r) => r.stroke).filter((s) => !(s.id in deleted)), deleted };
}

/**
 * 端末内に線が1本以上ある版の versionId（「メモあり」の印に使う）。
 * 版ごとに「その版より後ろの最初の1本」を引いて次の版へ進む（引く回数は、線のある版の数 + 1）。
 * 向きが 'nextunique' のカーソルは使わない。iPadOS 26 の Safari では、当てはまる記録が無いと
 * UnknownError（Unable to open cursor）になる（WebKit bug 319640。docs/spec.md 3.4）
 */
export async function versionsWithNotes(db: InkDBHandle): Promise<Set<string>> {
  const out = new Set<string>();
  const index = db.transaction('strokes').store.index('byVersion');
  let range = IDBKeyRange.lowerBound('');
  for (;;) {
    const row = await index.get(range);
    if (!row) break;
    out.add(row.versionId);
    range = IDBKeyRange.lowerBound(row.versionId, true);
  }
  return out;
}

/**
 * 書き込みのトランザクションの設定。durability: 'strict' は、完了を知らせる前にディスクへ書き切るようブラウザに求める
 * （対応していないブラウザでは無視される）。メモは1本ずつ小さく書くので、遅さは気にならない。
 */
const DURABLE = { durability: 'strict' } as const;

/** 利用者の操作の結果をすぐ保存し、未同期の印を付ける（1本書くごとに呼ぶ） */
export async function saveApplied(db: InkDBHandle, vid: string, src: SourceRef, applied: Applied, now = Date.now()): Promise<void> {
  const tx = db.transaction(['strokes', 'tombstones', 'sync'], 'readwrite', DURABLE);
  const strokes = tx.objectStore('strokes');
  const tombs = tx.objectStore('tombstones');
  for (const s of applied.removed) {
    void strokes.delete(rowKey(vid, s.id));
    void tombs.put({ key: rowKey(vid, s.id), versionId: vid, id: s.id, deletedAt: now });
  }
  for (const s of applied.added) void strokes.put({ key: rowKey(vid, s.id), versionId: vid, stroke: s });
  void tx.objectStore('sync').put({ versionId: vid, src, dirty: true });
  await tx.done;
}

/** 送信が済んだら未同期の印を外す（NotesSync の onState から呼ぶ） */
export async function markSynced(db: InkDBHandle, vid: string, now = Date.now()): Promise<void> {
  const rec = await db.get('sync', vid);
  if (rec) await db.put('sync', { ...rec, dirty: false, lastSyncedAt: now, lastError: undefined });
}

/**
 * 前回送れなかった版を探す（NotesSync.markDirty に渡し直す）。
 * 呼ぶ場面: 起動時、鍵を貼り直したとき（期限切れなどで自動の再送が止まった分を送り直す）
 */
export async function listDirty(db: InkDBHandle): Promise<SyncRecord[]> {
  return (await db.getAll('sync')).filter((r) => r.dirty);
}

/** NotesSync 用の端末内ストア */
export function idbNotesLocal(db: InkDBHandle): NotesLocal {
  return {
    load: (key) => loadNotes(db, key),
    async merge(key, incoming) {
      const tx = db.transaction(['strokes', 'tombstones'], 'readwrite', DURABLE);
      const strokes = tx.objectStore('strokes');
      const tombs = tx.objectStore('tombstones');
      const [rows, ts] = await Promise.all([strokes.index('byVersion').getAll(key), tombs.index('byVersion').getAll(key)]);
      const current: InkSnapshot = {
        strokes: rows.map((r) => r.stroke),
        deleted: Object.fromEntries(ts.map((t) => [t.id, t.deletedAt])),
      };
      const merged = mergeSnapshots(current, incoming);
      const have = new Set(rows.map((r) => r.stroke.id));
      for (const s of merged.strokes) {
        if (!have.has(s.id)) void strokes.put({ key: rowKey(key, s.id), versionId: key, stroke: s });
      }
      for (const [id, t] of Object.entries(merged.deleted)) {
        if (!(id in current.deleted)) void tombs.put({ key: rowKey(key, id), versionId: key, id, deletedAt: t });
        if (have.has(id)) void strokes.delete(rowKey(key, id));
      }
      await tx.done;
      return merged;
    },
  };
}
