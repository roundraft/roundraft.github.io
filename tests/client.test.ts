import { describe, expect, it } from 'vitest';
import { GitHubClient, GitHubError, RateLimitError } from '../src/github/client';
import { utf8ToBase64 } from '../src/github/base64';

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = [];
  const f = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  };
  return { fetch: f as typeof fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const header = (c: Call, name: string) => (c.init.headers as Record<string, string>)[name];

describe('GitHubClient', () => {
  it('版の一覧: path で絞り、トークンを付け、API 版ヘッダーは付けない', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json([{ sha: 'c1', commit: { message: '第3章を修正\n\n詳細', committer: { date: '2026-12-08T06:30:00Z' }, author: { name: 'me' } } }]),
    );
    const gh = new GitHubClient({ token: 'tkn', fetch });
    const v = await gh.listVersions('me', 'paper', 'out/main.pdf', 'main');
    expect(v).toEqual([{ commit: 'c1', date: '2026-12-08T06:30:00Z', message: '第3章を修正', author: 'me' }]);
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe('/repos/me/paper/commits');
    expect(u.searchParams.get('path')).toBe('out/main.pdf');
    expect(u.searchParams.get('sha')).toBe('main');
    expect(header(calls[0]!, 'Authorization')).toBe('Bearer tkn');
    expect(header(calls[0]!, 'X-GitHub-Api-Version')).toBeUndefined();
  });

  it('トークンが無ければ Authorization を付けない', async () => {
    const { fetch, calls } = fakeFetch(() => json({ default_branch: 'main', private: false }));
    await new GitHubClient({ fetch }).getRepo('me', 'paper');
    expect(header(calls[0]!, 'Authorization')).toBeUndefined();
  });

  it('PDF 本体は raw で取り、パスは区切りごとにエンコードする', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(new Uint8Array([37, 80, 68, 70])));
    const buf = await new GitHubClient({ fetch }).getPdf('me', 'paper', 'out/論文.pdf', 'c1');
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([37, 80, 68, 70]));
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe('/repos/me/paper/contents/out/%E8%AB%96%E6%96%87.pdf');
    expect(u.searchParams.get('ref')).toBe('c1');
    expect(header(calls[0]!, 'Accept')).toBe('application/vnd.github.raw+json');
  });

  it('テキストファイルは Base64 を UTF-8 で読み、sha も返す', async () => {
    const { fetch } = fakeFetch(() => json({ type: 'file', sha: 'blob1', encoding: 'base64', content: utf8ToBase64('{"メモ":1}') }));
    expect(await new GitHubClient({ fetch }).getTextFile('me', 'notes', 'v1/a.json')).toEqual({ text: '{"メモ":1}', sha: 'blob1' });
  });

  it('無いファイルは null', async () => {
    const { fetch } = fakeFetch(() => json({ message: 'Not Found' }, 404));
    expect(await new GitHubClient({ fetch }).getTextFile('me', 'notes', 'v1/a.json')).toBeNull();
  });

  it('1MB を超えるファイル（encoding: none）は raw で取り直す', async () => {
    const { fetch, calls } = fakeFetch((_url, init) =>
      (init.headers as Record<string, string>).Accept === 'application/vnd.github.raw+json'
        ? new Response('大きな本文')
        : json({ type: 'file', sha: 'blob2', encoding: 'none', content: '' }),
    );
    expect(await new GitHubClient({ fetch }).getTextFile('me', 'notes', 'big.json')).toEqual({ text: '大きな本文', sha: 'blob2' });
    expect(calls).toHaveLength(2);
  });

  it('更新は sha と Base64 の本文を送り、新しい sha を返す', async () => {
    const { fetch, calls } = fakeFetch(() => json({ content: { sha: 'blob3' } }));
    const r = await new GitHubClient({ token: 't', fetch }).putTextFile('me', 'notes', 'v1/a.json', 'こんにちは', { message: 'm', sha: 'blob2' });
    expect(r).toEqual({ sha: 'blob3' });
    expect(calls[0]!.init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ message: 'm', content: utf8ToBase64('こんにちは'), sha: 'blob2' });
    expect(header(calls[0]!, 'Content-Type')).toBe('application/json');
  });

  it('食い違い（409）は status 付きの GitHubError', async () => {
    const { fetch } = fakeFetch(() => json({ message: 'conflict' }, 409));
    const err = await new GitHubClient({ fetch }).putTextFile('me', 'notes', 'a.json', 'x', { message: 'm', sha: 'old' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect((err as GitHubError).status).toBe(409);
  });

  it('鍵の持ち主を取る', async () => {
    const { fetch, calls } = fakeFetch(() => json({ login: 'me', id: 1 }));
    expect(await new GitHubClient({ token: 't', fetch }).getAuthenticatedUser()).toEqual({ login: 'me' });
    expect(new URL(calls[0]!.url).pathname).toBe('/user');
  });

  it('使えるリポジトリの一覧は push の新しい順で取り、必要な項目だけ返す', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json([
        { name: 'paper', full_name: 'me/paper', private: true, default_branch: 'main', pushed_at: '2026-12-08T05:00:00Z', owner: { login: 'me' } },
        { name: 'roundraft-notes', full_name: 'me/roundraft-notes', private: true, default_branch: 'main', pushed_at: null, owner: { login: 'me' } },
      ]),
    );
    const repos = await new GitHubClient({ token: 't', fetch }).listUserRepos();
    expect(repos).toEqual([
      { owner: 'me', repo: 'paper', fullName: 'me/paper', private: true, defaultBranch: 'main', pushedAt: '2026-12-08T05:00:00Z' },
      { owner: 'me', repo: 'roundraft-notes', fullName: 'me/roundraft-notes', private: true, defaultBranch: 'main', pushedAt: '' },
    ]);
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe('/user/repos');
    expect(u.searchParams.get('sort')).toBe('pushed');
    expect(u.searchParams.get('per_page')).toBe('100');
  });

  it('回数制限は RateLimitError（解除時刻つき）', async () => {
    const { fetch } = fakeFetch(() => json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }));
    const err = await new GitHubClient({ fetch }).getRepo('me', 'paper').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).resetAt?.getTime()).toBe(1_800_000_000_000);
  });
});
