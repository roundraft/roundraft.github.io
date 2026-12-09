import type { Version } from '../github/client';
import type { TreeDiff } from '../app/tree-diff';
import { fileId, repoId, versionId, type FileRecord, type InkDBHandle, type RepoRecord, type VersionRecord } from './db';

/**
 * 登録したリポジトリ、その中の PDF、版、PDF 本体の控え（IndexedDB）。
 * メモ（strokes / tombstones / sync）には触れない。リポジトリの登録を外してもメモは消さない。
 */

export async function listRepos(db: InkDBHandle, role: RepoRecord['role'] = 'pdf'): Promise<RepoRecord[]> {
  return (await db.getAll('repos')).filter((r) => r.role === role).sort((a, b) => a.addedAt - b.addedAt);
}

export const getRepo = (db: InkDBHandle, id: string): Promise<RepoRecord | undefined> => db.get('repos', id);

export async function putRepo(db: InkDBHandle, rec: RepoRecord): Promise<void> {
  await db.put('repos', rec);
}

export function newRepoRecord(owner: string, repo: string, info: { defaultBranch: string; private: boolean }, now = Date.now()): RepoRecord {
  return { id: repoId(owner, repo), owner, repo, defaultBranch: info.defaultBranch, role: 'pdf', addedAt: now, private: info.private };
}

/** 登録を外す。PDF の一覧、版、PDF の控えも消す（メモは消さない） */
export async function removeRepo(db: InkDBHandle, id: string): Promise<void> {
  const files = await db.getAllFromIndex('files', 'byRepo', id);
  const tx = db.transaction(['repos', 'files', 'versions', 'pdfs'], 'readwrite');
  for (const f of files) {
    const versions = await tx.objectStore('versions').index('byFile').getAll(f.id);
    for (const v of versions) {
      void tx.objectStore('versions').delete(v.id);
      void tx.objectStore('pdfs').delete(v.id);
    }
    void tx.objectStore('files').delete(f.id);
  }
  void tx.objectStore('repos').delete(id);
  await tx.done;
}

export async function listFiles(db: InkDBHandle, rid: string): Promise<FileRecord[]> {
  return db.getAllFromIndex('files', 'byRepo', rid);
}

export const getFile = (db: InkDBHandle, id: string): Promise<FileRecord | undefined> => db.get('files', id);

export async function putFile(db: InkDBHandle, rec: FileRecord): Promise<void> {
  await db.put('files', rec);
}

/** git tree の差分を記録に反映する。消えたファイルは removed にして残す（古い版を開けるように） */
export async function applyTreeDiff(db: InkDBHandle, repo: RepoRecord, diff: TreeDiff, now = Date.now()): Promise<void> {
  const tx = db.transaction(['files', 'repos'], 'readwrite');
  const files = tx.objectStore('files');
  for (const f of [...diff.added, ...diff.changed, ...diff.unchanged]) {
    const id = fileId(repo.owner, repo.repo, f.path);
    const cur = await files.get(id);
    const next: FileRecord = cur
      ? { ...cur, blobSha: f.sha, size: f.size, removed: false, checkedAt: now }
      : { id, repoId: repo.id, path: f.path, blobSha: f.sha, size: f.size, latestCommit: null, checkedAt: now };
    void files.put(next);
  }
  for (const path of diff.removed) {
    const id = fileId(repo.owner, repo.repo, path);
    const cur = await files.get(id);
    if (cur && !cur.removed) void files.put({ ...cur, removed: true, checkedAt: now });
  }
  await tx.done;
}

/** 最新版の情報が古い（blob が変わった・まだ取っていない）か */
export const needsLatestInfo = (f: FileRecord): boolean => !f.removed && (f.latestCommit === null || f.infoBlobSha !== f.blobSha);

/** 「新しい版あり」: 一度は最新版を開いていて、その後に中身が変わった */
export const hasNewVersion = (f: FileRecord): boolean => !f.removed && f.seenBlobSha !== undefined && f.seenBlobSha !== f.blobSha;

/** 版の一覧を記録する（開いた日時などの記録は残す） */
export async function putVersions(db: InkDBHandle, file: FileRecord, owner: string, repo: string, versions: readonly Version[]): Promise<VersionRecord[]> {
  const tx = db.transaction('versions', 'readwrite');
  const out: VersionRecord[] = [];
  for (const v of versions) {
    const id = versionId(owner, repo, file.path, v.commit);
    const cur = await tx.store.get(id);
    const rec: VersionRecord = { ...cur, id, fileId: file.id, commit: v.commit, date: v.date, message: v.message, author: v.author };
    void tx.store.put(rec);
    out.push(rec);
  }
  await tx.done;
  return out;
}

/** 版の一覧（新しい順） */
export async function listVersionRecords(db: InkDBHandle, fid: string): Promise<VersionRecord[]> {
  const all = await db.getAllFromIndex('versions', 'byFile', fid);
  return all.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export const getVersion = (db: InkDBHandle, id: string): Promise<VersionRecord | undefined> => db.get('versions', id);

export async function putVersion(db: InkDBHandle, rec: VersionRecord): Promise<void> {
  await db.put('versions', rec);
}

/** PDF 本体の控え（無ければ undefined） */
export async function getPdfBytes(db: InkDBHandle, vid: string): Promise<Uint8Array | undefined> {
  const v: unknown = await db.get('pdfs', vid);
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (v instanceof Blob) return new Uint8Array(await v.arrayBuffer()); // 念のため（以前の形）
  return undefined;
}

/** PDF 本体を控える。IndexedDB は入れるときに中身を写すので、このあと data を pdf.js に渡して使えなくなっても困らない */
export async function putPdfBytes(db: InkDBHandle, vid: string, data: Uint8Array): Promise<void> {
  const ab = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
  await db.put('pdfs', ab as ArrayBuffer, vid);
}

/** 控えのある版の ID */
export async function cachedVersionIds(db: InkDBHandle): Promise<Set<string>> {
  return new Set(await db.getAllKeys('pdfs'));
}

/** versionId（owner/repo:path@commit）から fileId（owner/repo:path）を取る。パスに @ があってもよい（コミットは16進） */
export const fileIdOfVersion = (vid: string): string => vid.slice(0, vid.lastIndexOf('@'));

/** versionId（owner/repo:path@commit）を分解する */
export function splitVersionId(vid: string): { owner: string; repo: string; path: string; commit: string } | null {
  const m = /^([^/]+)\/([^:]+):(.+)@([0-9a-f]{40})$/i.exec(vid);
  if (!m) return null;
  const [, owner = '', repo = '', path = '', commit = ''] = m;
  return { owner, repo, path, commit };
}

/** fileId（owner/repo:path）を分解する */
export function splitFileId(fid: string): { owner: string; repo: string; path: string } | null {
  const m = /^([^/]+)\/([^:]+):(.+)$/.exec(fid);
  if (!m) return null;
  const [, owner = '', repo = '', path = ''] = m;
  return { owner, repo, path };
}
