/** GitHub の URL などから取り出した場所 */
export interface RepoLocation {
  owner: string;
  repo: string;
  /** ブランチ・タグ・コミット（URL に含まれていれば） */
  ref?: string;
  /** リポジトリ内のパス（URL に含まれていれば） */
  path?: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

const valid = (owner: string, repo: string): boolean => OWNER.test(owner) && REPO.test(repo) && repo !== '.' && repo !== '..';

function decodeSegments(segments: string[]): string {
  return segments.map((s) => decodeURIComponent(s)).join('/');
}

/**
 * 次の形を受け付ける。読めなければ null。
 * - owner/repo
 * - https://github.com/owner/repo(.git)(/)
 * - https://github.com/owner/repo/blob/<ref>/<path>   … ファイル
 * - https://github.com/owner/repo/tree/<ref>(/<dir>)  … フォルダ
 * - https://raw.githubusercontent.com/owner/repo/<ref>/<path>
 * - https://raw.githubusercontent.com/owner/repo/refs/heads/<branch>/<path>
 * 注意: '/' を含むブランチ名は区別できないので、ref は最初の1区切りとみなす。
 */
export function parseGitHubLocation(input: string): RepoLocation | null {
  const text = input.trim();
  const short = /^([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(text);
  if (short && !text.includes(':')) {
    const [, owner = '', repo = ''] = short;
    return valid(owner, repo) ? { owner, repo } : null;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    const [owner = '', rawRepo = '', kind, ref, ...rest] = parts;
    const repo = rawRepo.replace(/\.git$/, '');
    if (!valid(owner, repo)) return null;
    if ((kind === 'blob' || kind === 'tree') && ref) {
      const path = rest.length ? decodeSegments(rest) : undefined;
      return path ? { owner, repo, ref: decodeURIComponent(ref), path } : { owner, repo, ref: decodeURIComponent(ref) };
    }
    return { owner, repo };
  }
  if (url.hostname === 'raw.githubusercontent.com') {
    const [owner = '', repo = '', first, ...rest] = parts;
    if (!valid(owner, repo) || !first) return null;
    if (first === 'refs' && (rest[0] === 'heads' || rest[0] === 'tags') && rest[1]) {
      const path = rest.slice(2);
      return path.length ? { owner, repo, ref: decodeURIComponent(rest[1]), path: decodeSegments(path) } : null;
    }
    return rest.length ? { owner, repo, ref: decodeURIComponent(first), path: decodeSegments(rest) } : null;
  }
  return null;
}
