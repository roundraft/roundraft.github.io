import { base64ToUtf8, utf8ToBase64 } from './base64';

/** GitHub API のエラー。status で種類を見分ける */
export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

/** 回数制限に当たった。resetAt か retryAfterSec のあとで再試行する */
export class RateLimitError extends GitHubError {
  constructor(
    message: string,
    status: number,
    readonly resetAt?: Date,
    readonly retryAfterSec?: number,
  ) {
    super(message, status);
    this.name = 'RateLimitError';
  }
}

export interface Version {
  /** そのファイルを変更したコミットの SHA */
  commit: string;
  /** コミット日時（ISO 8601） */
  date: string;
  /** コミットメッセージの1行目 */
  message: string;
  author: string;
}

export interface TreeEntry {
  path: string;
  /** blob SHA */
  sha: string;
  size: number;
}

export interface RepoSummary {
  owner: string;
  repo: string;
  /** 'owner/repo' */
  fullName: string;
  private: boolean;
  defaultBranch: string;
  /** 最後に push された日時（ISO 8601。無ければ空文字） */
  pushedAt: string;
}

export interface ClientOptions {
  /** fine-grained personal access token。公開リポだけなら不要 */
  token?: string;
  fetch?: typeof fetch;
  apiBase?: string;
}

const encodePath = (path: string): string => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

/**
 * ブラウザから直接呼ぶ GitHub REST API の薄いラッパー。
 *
 * 注意:
 * - X-GitHub-Api-Version ヘッダーは付けない。CORS の許可ヘッダー一覧に載っていないため、
 *   付けるとブラウザの事前確認で落ちる可能性がある（実機で確かめるまでは付けない）
 * - トークンは Authorization ヘッダーにだけ載せ、URL やログには出さない
 */
export class GitHubClient {
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBase: string;

  constructor(opts: ClientOptions = {}) {
    this.token = opts.token || undefined;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.apiBase = opts.apiBase ?? 'https://api.github.com';
  }

  /** 鍵の持ち主。fine-grained トークンでも権限は要らない（設定の案内で、メモ用リポジトリの持ち主を知るのに使う） */
  async getAuthenticatedUser(): Promise<{ login: string }> {
    const r = await this.request('/user');
    const j = (await r.json()) as { login: string };
    return { login: j.login };
  }

  /**
   * 利用者が使えるリポジトリ（最後に push した順）。Metadata の読み取り権限で呼べる。
   * fine-grained トークンなら、そのトークンで選んだ非公開リポジトリと公開リポジトリが返る見込み（実際の API で確かめる）。
   * 設定の案内で、リポジトリを打たずに一覧から選んでもらうのに使う。
   */
  async listUserRepos(page = 1, perPage = 100): Promise<RepoSummary[]> {
    const q = new URLSearchParams({ sort: 'pushed', per_page: String(perPage), page: String(page) });
    const r = await this.request(`/user/repos?${q.toString()}`);
    const j = (await r.json()) as {
      name: string;
      full_name: string;
      private: boolean;
      default_branch: string;
      pushed_at: string | null;
      owner: { login: string };
    }[];
    return j.map((x) => ({
      owner: x.owner.login,
      repo: x.name,
      fullName: x.full_name,
      private: x.private,
      defaultBranch: x.default_branch,
      pushedAt: x.pushed_at ?? '',
    }));
  }

  /** リポジトリの基本情報 */
  async getRepo(owner: string, repo: string): Promise<{ defaultBranch: string; private: boolean }> {
    const r = await this.request(`/repos/${owner}/${repo}`);
    const j = (await r.json()) as { default_branch: string; private: boolean };
    return { defaultBranch: j.default_branch, private: j.private };
  }

  /** ブランチ（またはコミット）のファイル一覧。truncated=true なら一覧が途中で切れている */
  async listTree(owner: string, repo: string, ref: string): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    const r = await this.request(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
    const j = (await r.json()) as { tree: { path: string; type: string; sha: string; size?: number }[]; truncated: boolean };
    const entries = j.tree.filter((t) => t.type === 'blob').map((t) => ({ path: t.path, sha: t.sha, size: t.size ?? 0 }));
    return { entries, truncated: j.truncated };
  }

  /** リポジトリ内の PDF 一覧 */
  async listPdfs(owner: string, repo: string, ref: string): Promise<TreeEntry[]> {
    const { entries } = await this.listTree(owner, repo, ref);
    return entries.filter((e) => /\.pdf$/i.test(e.path));
  }

  /** そのファイルを変更したコミット（＝版）の一覧。新しい順 */
  async listVersions(owner: string, repo: string, path: string, ref: string, page = 1, perPage = 100): Promise<Version[]> {
    const q = new URLSearchParams({ path, sha: ref, per_page: String(perPage), page: String(page) });
    const r = await this.request(`/repos/${owner}/${repo}/commits?${q.toString()}`);
    const j = (await r.json()) as { sha: string; commit: { message: string; committer?: { date?: string }; author?: { name?: string; date?: string } } }[];
    return j.map((c) => ({
      commit: c.sha,
      date: c.commit.committer?.date ?? c.commit.author?.date ?? '',
      message: (c.commit.message.split('\n')[0] ?? '').trim(),
      author: c.commit.author?.name ?? '',
    }));
  }

  /**
   * ある版の PDF 本体（100MB まで）。onProgress を渡すと、受け取った量を知らせる
   * （total は Content-Length。CORS でも読めるヘッダーだが、無ければ null）。
   */
  async getPdf(
    owner: string,
    repo: string,
    path: string,
    commit: string,
    onProgress?: (loaded: number, total: number | null) => void,
  ): Promise<ArrayBuffer> {
    const r = await this.request(`/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(commit)}`, {
      accept: 'application/vnd.github.raw+json',
    });
    if (!onProgress || !r.body) return r.arrayBuffer();
    const total = Number(r.headers.get('content-length')) || null;
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
    const out = new Uint8Array(loaded);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out.buffer;
  }

  /** テキストファイルを読む。無ければ null。1MB を超えるファイルは raw で取り直す */
  async getTextFile(owner: string, repo: string, path: string, ref?: string): Promise<{ text: string; sha: string } | null> {
    const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    const url = `/repos/${owner}/${repo}/contents/${encodePath(path)}${q}`;
    let meta: { sha: string; content?: string; encoding?: string; type?: string };
    try {
      const r = await this.request(url, { accept: 'application/vnd.github.object+json' });
      meta = (await r.json()) as typeof meta;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
    if (meta.type && meta.type !== 'file') throw new GitHubError(`ファイルではありません: ${path}`, 422);
    if (meta.encoding === 'base64' && typeof meta.content === 'string') {
      return { text: base64ToUtf8(meta.content), sha: meta.sha };
    }
    const raw = await this.request(url, { accept: 'application/vnd.github.raw+json' });
    return { text: await raw.text(), sha: meta.sha };
  }

  /**
   * テキストファイルを作成・更新する（1回のコミット）。
   * 更新時は今の sha が必要。食い違うと 409 / 422 の GitHubError になる。
   * 同じリポジトリへの書き込みは並列にしないこと（呼び出し側で直列化する）。
   */
  async putTextFile(
    owner: string,
    repo: string,
    path: string,
    text: string,
    opts: { message: string; sha?: string | null; branch?: string },
  ): Promise<{ sha: string }> {
    const body: Record<string, string> = { message: opts.message, content: utf8ToBase64(text) };
    if (opts.sha) body.sha = opts.sha;
    if (opts.branch) body.branch = opts.branch;
    const r = await this.request(`/repos/${owner}/${repo}/contents/${encodePath(path)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    const j = (await r.json()) as { content: { sha: string } };
    return { sha: j.content.sha };
  }

  private async request(path: string, init: { method?: string; body?: string; accept?: string } = {}): Promise<Response> {
    const headers: Record<string, string> = { Accept: init.accept ?? 'application/vnd.github+json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.fetchImpl(this.apiBase + path, {
      method: init.method ?? 'GET',
      headers,
      body: init.body,
      cache: 'no-store',
    });
    if (res.ok) return res;
    let message = `GitHub API ${res.status}`;
    try {
      const j = (await res.json()) as { message?: string };
      if (j.message) message += `: ${j.message}`;
    } catch {
      /* 本文が JSON でないときは status だけ */
    }
    const remaining = res.headers.get('x-ratelimit-remaining');
    const retryAfter = res.headers.get('retry-after');
    if ((res.status === 403 || res.status === 429) && (remaining === '0' || retryAfter !== null)) {
      const reset = res.headers.get('x-ratelimit-reset');
      throw new RateLimitError(
        message,
        res.status,
        reset ? new Date(Number(reset) * 1000) : undefined,
        retryAfter !== null ? Number(retryAfter) : undefined,
      );
    }
    throw new GitHubError(message, res.status);
  }
}
