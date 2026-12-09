import { describe, expect, it } from 'vitest';
import { classifyFetchError } from '../src/app/errors';
import { isRestorable, parseRoute, routeHash, type Route } from '../src/app/router';
import { diffTree, isPdfPath, sortPaths } from '../src/app/tree-diff';
import { GitHubError, RateLimitError } from '../src/github/client';

describe('画面の行き先（# の読み書き）', () => {
  const routes: Route[] = [
    { name: 'home' },
    { name: 'setup' },
    { name: 'add' },
    { name: 'add', repo: 'me/paper' },
    { name: 'file', fileId: 'me/paper:out/論文 1.pdf' },
    { name: 'view', versionId: `me/paper:out/main.pdf@${'a'.repeat(40)}` },
    { name: 'settings' },
    { name: 'key', kind: 'pdf', mode: 'create' },
    { name: 'key', kind: 'pdf', mode: 'renew' },
    { name: 'key', kind: 'pdf', mode: 'create', repo: 'me/secret' },
  ];
  it('書いた行き先をそのまま読み戻せる（日本語や空白、/ や : を含むパスも）', () => {
    for (const r of routes) expect(parseRoute(routeHash(r))).toEqual(r);
  });
  it('読めない # はホームにする', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/unknown')).toEqual({ name: 'home' });
    expect(parseRoute('#/view/%E0%A4%A')).toEqual({ name: 'home' });
    expect(parseRoute('#/key/other')).toEqual({ name: 'home' });
  });
  it('設定の案内の途中は、次の起動で戻す画面にしない', () => {
    expect(isRestorable({ name: 'view', versionId: 'x' })).toBe(true);
    expect(isRestorable({ name: 'setup' })).toBe(false);
    expect(isRestorable({ name: 'key', kind: 'pdf', mode: 'renew' })).toBe(false);
  });
});

describe('PDF の一覧の差分', () => {
  const known = [
    { path: 'main.pdf', blobSha: 'b1' },
    { path: 'old.pdf', blobSha: 'b2' },
    { path: 'fig/a.pdf', blobSha: 'b3' },
  ];
  it('追加・変更・変化なし・削除に分ける', () => {
    const d = diffTree(known, [
      { path: 'main.pdf', sha: 'b1x', size: 10 },
      { path: 'fig/a.pdf', sha: 'b3', size: 5 },
      { path: 'new.pdf', sha: 'b4', size: 7 },
    ]);
    expect(d.changed.map((f) => f.path)).toEqual(['main.pdf']);
    expect(d.unchanged.map((f) => f.path)).toEqual(['fig/a.pdf']);
    expect(d.added.map((f) => f.path)).toEqual(['new.pdf']);
    expect(d.removed).toEqual(['old.pdf']);
  });
  it('PDF の判定は拡張子の大文字小文字を問わない', () => {
    expect(isPdfPath('A/B.PDF')).toBe(true);
    expect(isPdfPath('a.pdf.txt')).toBe(false);
  });
  it('浅いフォルダから名前順に並べる', () => {
    expect(sortPaths([{ path: 'fig/b.pdf' }, { path: 'main.pdf' }, { path: 'appendix.pdf' }, { path: 'fig/a.pdf' }]).map((f) => f.path)).toEqual([
      'appendix.pdf',
      'main.pdf',
      'fig/a.pdf',
      'fig/b.pdf',
    ]);
  });
});

describe('通信の失敗の分類', () => {
  it('状態コードで分ける', () => {
    expect(classifyFetchError(new GitHubError('x', 401)).kind).toBe('auth');
    expect(classifyFetchError(new GitHubError('x', 404)).kind).toBe('not-found');
    expect(classifyFetchError(new GitHubError('x', 403)).kind).toBe('forbidden');
    expect(classifyFetchError(new GitHubError('x', 502)).kind).toBe('server');
    expect(classifyFetchError(new GitHubError('GitHub API 403: This API returns blobs up to 100 MB in size. The requested blob is too large to fetch via the API', 403)).kind).toBe('too-large');
    expect(classifyFetchError(new GitHubError('x', 400)).kind).toBe('other');
  });
  it('通信そのものの失敗はオフライン扱い', () => {
    expect(classifyFetchError(new TypeError('Load failed')).kind).toBe('offline');
  });
  it('回数制限は解除時刻を返す', () => {
    const reset = new Date(1_800_000_000_000);
    expect(classifyFetchError(new RateLimitError('x', 403, reset))).toEqual({ kind: 'rate-limit', resetAt: reset });
    expect(classifyFetchError(new RateLimitError('x', 429, undefined, 60), 1000).resetAt?.getTime()).toBe(61_000);
  });
});
