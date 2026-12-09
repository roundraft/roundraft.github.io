import { GitHubError } from '../github/client';
import { fileId, versionId, type FileRecord, type InkDBHandle, type RepoRecord, type VersionRecord } from '../store/db';
import {
  applyTreeDiff,
  getFile,
  getPdfBytes,
  getRepo,
  getVersion,
  listFiles,
  listRepos,
  listVersionRecords,
  newRepoRecord,
  putFile,
  putPdfBytes,
  putRepo,
  putVersion,
  putVersions,
} from '../store/library';
import { diffTree, isPdfPath } from './tree-diff';
import type { GitHubAccess } from './github-access';

/** 自動の確認の最短間隔（起動・画面に戻ったとき）。手動の「最新を確かめる」は待たない */
export const AUTO_REFRESH_MS = 60_000;

/**
 * PDF の一覧・版・PDF 本体の取得（docs/spec.md 4）。
 * 取得したものは IndexedDB に控え、オフラインでも一度開いた版は開けるようにする。
 */
export class Library {
  private readonly lastRefresh = new Map<string, number>();

  constructor(
    private readonly db: InkDBHandle,
    private readonly gh: GitHubAccess,
    private readonly now: () => number = Date.now,
  ) {}

  repos(): Promise<RepoRecord[]> {
    return listRepos(this.db, 'pdf');
  }

  /** リポジトリを登録する（GET /repos で確かめた結果を渡す） */
  async register(owner: string, repo: string, info: { defaultBranch: string; private: boolean }): Promise<RepoRecord> {
    const existing = await getRepo(this.db, `${owner}/${repo}`);
    const rec = existing ? { ...existing, defaultBranch: info.defaultBranch, private: info.private } : newRepoRecord(owner, repo, info, this.now());
    await putRepo(this.db, rec);
    return rec;
  }

  /**
   * PDF の一覧を更新する。git tree を1回取り、blob が変わったファイルに印を付ける。
   * auto=true のときは、前回から AUTO_REFRESH_MS 経っていなければ何もしない。
   */
  async refresh(repo: RepoRecord, auto = false): Promise<RepoRecord> {
    const t = this.now();
    if (auto && t - (this.lastRefresh.get(repo.id) ?? 0) < AUTO_REFRESH_MS) return repo;
    this.lastRefresh.set(repo.id, t);
    let rec = repo;
    let tree;
    try {
      tree = await this.gh.forPdfRepo(rec, (c) => c.listTree(rec.owner, rec.repo, rec.defaultBranch));
    } catch (e) {
      // 既定のブランチの名前が変わったかもしれない。リポジトリの情報を取り直して一度だけやり直す
      if (!(e instanceof GitHubError && (e.status === 404 || e.status === 409))) throw e;
      const info = await this.gh.forPdfRepo(rec, (c) => c.getRepo(rec.owner, rec.repo));
      if (info.defaultBranch === rec.defaultBranch) throw e;
      rec = { ...rec, defaultBranch: info.defaultBranch, private: info.private };
      tree = await this.gh.forPdfRepo(rec, (c) => c.listTree(rec.owner, rec.repo, rec.defaultBranch));
    }
    const pdfs = tree.entries.filter((e) => isPdfPath(e.path)).map((e) => ({ path: e.path, sha: e.sha, size: e.size }));
    const known = await listFiles(this.db, rec.id);
    await applyTreeDiff(this.db, rec, diffTree(known, pdfs), t);
    rec = { ...rec, checkedAt: t, truncated: tree.truncated };
    await putRepo(this.db, rec);
    return rec;
  }

  files(repo: RepoRecord): Promise<FileRecord[]> {
    return listFiles(this.db, repo.id);
  }

  /** 最新版のコミットを1つだけ取り、記録する（一覧に日時を出すため。1回の API で済む） */
  async fetchLatestInfo(repo: RepoRecord, file: FileRecord): Promise<FileRecord> {
    const [v] = await this.gh.forPdfRepo(repo, (c) => c.listVersions(repo.owner, repo.repo, file.path, repo.defaultBranch, 1, 1));
    const cur = (await getFile(this.db, file.id)) ?? file;
    const next: FileRecord = v
      ? { ...cur, latestCommit: v.commit, latestDate: v.date, latestMessage: v.message, infoBlobSha: cur.blobSha }
      : { ...cur, infoBlobSha: cur.blobSha };
    await putFile(this.db, next);
    if (v) await putVersions(this.db, next, repo.owner, repo.repo, [v]);
    return next;
  }

  /** 版の一覧を GitHub から取る（新しい順、1ページ 100 件） */
  async fetchVersions(repo: RepoRecord, file: FileRecord, page = 1): Promise<{ versions: VersionRecord[]; more: boolean }> {
    const list = await this.gh.forPdfRepo(repo, (c) => c.listVersions(repo.owner, repo.repo, file.path, repo.defaultBranch, page, 100));
    const versions = await putVersions(this.db, file, repo.owner, repo.repo, list);
    if (page === 1 && list[0]) {
      const cur = (await getFile(this.db, file.id)) ?? file;
      await putFile(this.db, { ...cur, latestCommit: list[0].commit, latestDate: list[0].date, latestMessage: list[0].message, infoBlobSha: cur.blobSha });
    }
    return { versions, more: list.length === 100 };
  }

  /** 端末に記録してある版（新しい順） */
  storedVersions(file: FileRecord): Promise<VersionRecord[]> {
    return listVersionRecords(this.db, file.id);
  }

  /**
   * 「開く」で開く最新版。通信できれば GitHub で確かめ、できなければ記録してある最新を使う。
   * 戻り値の fresh は、GitHub で確かめた結果かどうか。
   */
  async latestForOpen(repo: RepoRecord, file: FileRecord, online: boolean): Promise<{ version: VersionRecord | null; fresh: boolean; error?: unknown }> {
    if (online) {
      try {
        const f = await this.fetchLatestInfo(repo, file);
        if (f.latestCommit) {
          const v = await getVersion(this.db, versionId(repo.owner, repo.repo, f.path, f.latestCommit));
          if (v) return { version: v, fresh: true };
        }
      } catch (e) {
        const stored = await this.storedVersions(file);
        return { version: stored[0] ?? null, fresh: false, error: e };
      }
    }
    const stored = await this.storedVersions(file);
    return { version: stored[0] ?? null, fresh: false };
  }

  /** 開いたことを記録する。最新版を開いたなら「新しい版あり」の印を消す */
  async markOpened(file: FileRecord, version: VersionRecord): Promise<void> {
    const t = this.now();
    const cur = (await getFile(this.db, file.id)) ?? file;
    const isLatest = cur.latestCommit === version.commit && cur.infoBlobSha === cur.blobSha;
    await putFile(this.db, { ...cur, lastOpenedCommit: version.commit, lastOpenedAt: t, ...(isLatest ? { seenBlobSha: cur.blobSha } : {}) });
    await putVersion(this.db, { ...version, lastOpenedAt: t });
  }

  /**
   * ある版の PDF 本体。端末に控えがあればそれを、なければ GitHub から取って控える。
   * 返す配列は pdf.js にそのまま渡してよい（控えは IndexedDB に写してあるので、worker に渡して使えなくなっても困らない）。
   */
  async loadPdf(repo: RepoRecord, file: FileRecord, version: VersionRecord, onProgress?: (loaded: number, total: number | null) => void): Promise<{ data: Uint8Array; fromCache: boolean }> {
    const stored = await getPdfBytes(this.db, version.id);
    if (stored) return { data: stored, fromCache: true };
    const buf = await this.gh.forPdfRepo(repo, (c) => c.getPdf(repo.owner, repo.repo, file.path, version.commit, onProgress));
    const data = new Uint8Array(buf);
    await putPdfBytes(this.db, version.id, data);
    return { data, fromCache: false };
  }

  async setPageCount(version: VersionRecord, pageCount: number): Promise<void> {
    const cur = (await getVersion(this.db, version.id)) ?? version;
    if (cur.pageCount !== pageCount) await putVersion(this.db, { ...cur, pageCount });
  }

  getFileById(id: string): Promise<FileRecord | undefined> {
    return getFile(this.db, id);
  }

  getRepoById(id: string): Promise<RepoRecord | undefined> {
    return getRepo(this.db, id);
  }

  getVersionById(id: string): Promise<VersionRecord | undefined> {
    return getVersion(this.db, id);
  }

  /** ファイルの記録が無いとき（版の URL から直接開いたときなど）の最小の記録 */
  async ensureFile(repo: RepoRecord, path: string): Promise<FileRecord> {
    const id = fileId(repo.owner, repo.repo, path);
    const cur = await getFile(this.db, id);
    if (cur) return cur;
    const rec: FileRecord = { id, repoId: repo.id, path, blobSha: '', size: 0, latestCommit: null, checkedAt: 0 };
    await putFile(this.db, rec);
    return rec;
  }
}
