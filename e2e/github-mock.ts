import { createHash } from 'node:crypto';
import type { Page, Route } from '@playwright/test';

/**
 * E2E 用の GitHub API の偽物（page.route で api.github.com への通信を差し替える）。
 * 公開・非公開のリポジトリ、鍵（トークン）ごとに見えるリポジトリ、PDF の版の履歴を再現する。
 */

export interface MockVersion {
  commit: string;
  date: string;
  message: string;
  pdf: Buffer;
}

export interface MockFile {
  path: string;
  /** 新しい順 */
  versions: MockVersion[];
}

export interface MockRepo {
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  files: MockFile[];
}

export interface MockToken {
  value: string;
  login: string;
  /** この鍵で見えるリポジトリ（owner/name）。公開リポジトリはどの鍵でも見える */
  repos: string[];
  /** 期限切れ・取り消し */
  revoked?: boolean;
}

export class GitHubMock {
  repos: MockRepo[] = [];
  tokens: MockToken[] = [];
  /** 呼ばれた API（メソッドとパス）。書き込み系を呼んでいないか確かめる */
  calls: { method: string; path: string; auth: boolean }[] = [];

  async install(page: Page): Promise<void> {
    await page.route('https://api.github.com/**', (route) => this.handle(route));
  }

  private repo(owner: string, name: string): MockRepo | undefined {
    return this.repos.find((r) => r.owner.toLowerCase() === owner.toLowerCase() && r.name.toLowerCase() === name.toLowerCase());
  }

  private json(route: Route, status: number, body: unknown, headers: Record<string, string> = {}): Promise<void> {
    return route.fulfill({ status, contentType: 'application/json', headers: { ...cors, ...headers }, body: JSON.stringify(body) });
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const auth = req.headers()['authorization'];
    this.calls.push({ method, path: url.pathname + url.search, auth: !!auth });
    let token: MockToken | null = null;
    if (auth) {
      token = this.tokens.find((t) => `Bearer ${t.value}` === auth) ?? null;
      if (!token || token.revoked) return this.json(route, 401, { message: 'Bad credentials' });
    }
    const canSee = (r: MockRepo): boolean => !r.private || (token !== null && token.repos.includes(`${r.owner}/${r.name}`));
    const p = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (p[0] === 'user' && p.length === 1) {
      if (!token) return this.json(route, 401, { message: 'Requires authentication' });
      return this.json(route, 200, { login: token.login, id: 1 });
    }
    if (p[0] === 'user' && p[1] === 'repos') {
      if (!token) return this.json(route, 401, { message: 'Requires authentication' });
      const list = this.repos.filter(canSee).map((r) => ({
        name: r.name,
        full_name: `${r.owner}/${r.name}`,
        private: r.private,
        default_branch: r.defaultBranch,
        pushed_at: '2026-12-08T00:00:00Z',
        owner: { login: r.owner },
      }));
      return this.json(route, 200, list);
    }
    if (p[0] !== 'repos' || !p[1] || !p[2]) return this.json(route, 404, { message: 'Not Found' });
    const repo = this.repo(p[1], p[2]);
    if (!repo || !canSee(repo)) return this.json(route, 404, { message: 'Not Found' });
    if (method !== 'GET') return this.json(route, 403, { message: 'Read-only mock' });

    if (p.length === 3) return this.json(route, 200, { default_branch: repo.defaultBranch, private: repo.private });

    if (p[3] === 'git' && p[4] === 'trees') {
      const tree = repo.files.map((f) => ({ path: f.path, type: 'blob', sha: `blob-${f.versions[0]?.commit ?? 'x'}`, size: f.versions[0]?.pdf.length ?? 0 }));
      return this.json(route, 200, { tree, truncated: false });
    }

    if (p[3] === 'commits') {
      const file = repo.files.find((f) => f.path === url.searchParams.get('path'));
      const perPage = Number(url.searchParams.get('per_page') ?? 30);
      const pageNo = Number(url.searchParams.get('page') ?? 1);
      const list = (file?.versions ?? []).slice((pageNo - 1) * perPage, pageNo * perPage).map((v) => ({
        sha: v.commit,
        commit: { message: v.message, committer: { date: v.date }, author: { name: 'me', date: v.date } },
      }));
      return this.json(route, 200, list);
    }

    if (p[3] === 'contents') {
      const path = p.slice(4).join('/');
      const file = repo.files.find((f) => f.path === path);
      const ref = url.searchParams.get('ref');
      const v = file?.versions.find((x) => x.commit === ref) ?? (ref ? undefined : file?.versions[0]);
      if (!v) return this.json(route, 404, { message: 'Not Found' });
      await route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: cors, body: v.pdf });
      return;
    }
    return this.json(route, 404, { message: 'Not Found' });
  }
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match, If-Unmodified-Since, X-Requested-With',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE',
  'access-control-expose-headers': 'ETag, Link, Location, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset',
};

/**
 * 小さな PDF を作る（ページごとに、色付きの四角と文字）。
 * 文字は標準フォント（Helvetica）なので、表示には pdf.js の standard_fonts が使われる。
 */
export function makePdf(label: string, pages = 2, color: [number, number, number] = [0.1, 0.3, 0.85]): Buffer {
  const objs: string[] = [];
  const pageIds: number[] = [];
  const fontId = 3 + pages * 2;
  for (let i = 0; i < pages; i++) {
    const pageId = 3 + i * 2;
    const contentId = pageId + 1;
    pageIds.push(pageId);
    const text = `${label} - page ${i + 1}`.replace(/[()\\]/g, '');
    const stream = `${color.join(' ')} rg 72 560 300 160 re f\nBT /F1 28 Tf 72 760 Td (${text}) Tj ET\n`;
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`;
    objs[contentId] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`;
  }
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`;
  objs[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = Buffer.byteLength(out);
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** 決まった文字列から、コミット SHA の形（40 文字の 16 進）を作る */
export const sha = (seed: string): string => createHash('sha1').update(seed).digest('hex');
