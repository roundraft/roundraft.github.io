import { GitHubClient } from '../github/client';
import type { InkDBHandle } from '../store/db';
import { getKey, type KeyKind } from '../store/settings';

const statusOf = (e: unknown): number | undefined =>
  typeof e === 'object' && e !== null && 'status' in e && typeof (e as { status: unknown }).status === 'number'
    ? (e as { status: number }).status
    : undefined;

/**
 * GitHub への通信の入口。鍵（トークン）は IndexedDB から読み、Authorization ヘッダーにだけ載せる。
 * PDF のリポジトリは読むだけ（書き込み系の API は呼ばない。docs/spec.md 1）。
 */
export class GitHubAccess {
  private readonly rejected = new Set<KeyKind>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly db: InkDBHandle,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  client(token?: string): GitHubClient {
    return new GitHubClient({ token, fetch: this.fetchImpl });
  }

  /** 鍵が 401 で断られたか（期限切れ・取り消し）。断られたら作り直しを案内する */
  isRejected(kind: KeyKind): boolean {
    return this.rejected.has(kind);
  }

  setRejected(kind: KeyKind, v: boolean): void {
    const before = this.rejected.has(kind);
    if (v) this.rejected.add(kind);
    else this.rejected.delete(kind);
    if (before !== v) for (const f of this.listeners) f();
  }

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /**
   * PDF のリポジトリへの呼び出し。PDF を読む鍵があれば付ける（回数制限が 5,000 回になる）。
   * 鍵が 401 で断られたら、公開リポジトリなら鍵なしでやり直す（読むのは続けられる）。鍵が使えないことは記録する。
   */
  async forPdfRepo<T>(repo: { private?: boolean } | null, fn: (c: GitHubClient) => Promise<T>): Promise<T> {
    const key = await getKey(this.db, 'pdf');
    if (!key) return fn(this.client());
    try {
      const r = await fn(this.client(key.value));
      this.setRejected('pdf', false);
      return r;
    } catch (e) {
      if (statusOf(e) === 401) {
        this.setRejected('pdf', true);
        if (repo && repo.private === false) return fn(this.client());
      }
      throw e;
    }
  }
}
