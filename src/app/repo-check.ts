import { GitHubError } from '../github/client';
import type { InkDBHandle } from '../store/db';
import { getKey } from '../store/settings';
import type { GitHubAccess } from './github-access';

export type RepoCheck =
  /** 鍵なしで読める公開リポジトリ */
  | { kind: 'public'; info: RepoInfo }
  /** PDF を読む鍵で読める（非公開） */
  | { kind: 'keyed'; info: RepoInfo }
  /** 非公開か存在しない。鍵が無いので作ってもらう */
  | { kind: 'need-key' }
  /** 鍵はあるが、その鍵でこのリポジトリが選ばれていない（または存在しない） */
  | { kind: 'not-in-key' }
  /** 鍵が断られた（期限切れなど）。作り直してもらう */
  | { kind: 'key-rejected' }
  /** 通信の失敗など */
  | { kind: 'error'; error: unknown };

export interface RepoInfo {
  defaultBranch: string;
  private: boolean;
}

const is404 = (e: unknown): boolean => e instanceof GitHubError && e.status === 404;
const is401 = (e: unknown): boolean => e instanceof GitHubError && e.status === 401;

/**
 * リポジトリが読めるか確かめる（docs/spec.md 6.1 の手順1・2）。
 * 鍵があればまず鍵で、なければ鍵なしで GET /repos を呼ぶ。鍵なしで 404 なら非公開とみなして鍵を作ってもらう。
 */
export async function checkRepo(db: InkDBHandle, gh: GitHubAccess, owner: string, repo: string): Promise<RepoCheck> {
  const key = await getKey(db, 'pdf');
  if (key) {
    try {
      const info = await gh.client(key.value).getRepo(owner, repo);
      gh.setRejected('pdf', false);
      return { kind: info.private ? 'keyed' : 'public', info };
    } catch (e) {
      if (is404(e)) return { kind: 'not-in-key' };
      if (!is401(e)) return { kind: 'error', error: e };
      gh.setRejected('pdf', true);
      // 鍵が使えなくても、公開リポジトリなら鍵なしで読める
      try {
        const info = await gh.client().getRepo(owner, repo);
        return { kind: 'public', info };
      } catch (e2) {
        return is404(e2) ? { kind: 'key-rejected' } : { kind: 'error', error: e2 };
      }
    }
  }
  try {
    const info = await gh.client().getRepo(owner, repo);
    return { kind: 'public', info };
  } catch (e) {
    return is404(e) ? { kind: 'need-key' } : { kind: 'error', error: e };
  }
}
