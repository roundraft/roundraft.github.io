/**
 * 画面の行き先。URL の # に入れる（再読み込みやホーム画面からの起動で、同じ画面に戻れるように）。
 * ?repo= などの問い合わせ部分（docs/spec.md 6.1）とは別に扱う。
 */
export type KeyKind = 'pdf' | 'notes';
export type KeyMode = 'create' | 'renew';

export type Route =
  | { name: 'home' }
  | { name: 'setup' }
  | { name: 'add'; repo?: string }
  | { name: 'file'; fileId: string }
  | { name: 'view'; versionId: string }
  | { name: 'settings' }
  | { name: 'key'; kind: KeyKind; mode: KeyMode; repo?: string };

const enc = encodeURIComponent;

function dec(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** location.hash（# 付きでも無しでもよい）を行き先にする。読めなければホーム */
export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const [pathPart = '', query = ''] = h.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const q = new URLSearchParams(query);
  const [head, a, b] = parts;
  switch (head) {
    case undefined:
      return { name: 'home' };
    case 'setup':
      return { name: 'setup' };
    case 'add': {
      const repo = q.get('repo');
      return repo ? { name: 'add', repo } : { name: 'add' };
    }
    case 'file': {
      const fileId = a ? dec(a) : null;
      return fileId ? { name: 'file', fileId } : { name: 'home' };
    }
    case 'view': {
      const versionId = a ? dec(a) : null;
      return versionId ? { name: 'view', versionId } : { name: 'home' };
    }
    case 'settings':
      return { name: 'settings' };
    case 'key': {
      if (a !== 'pdf' && a !== 'notes') return { name: 'home' };
      const mode: KeyMode = b === 'renew' ? 'renew' : 'create';
      const repo = q.get('repo');
      return repo ? { name: 'key', kind: a, mode, repo } : { name: 'key', kind: a, mode };
    }
    default:
      return { name: 'home' };
  }
}

/** 行き先を # の文字列にする */
export function routeHash(r: Route): string {
  switch (r.name) {
    case 'home':
      return '#/';
    case 'setup':
      return '#/setup';
    case 'add':
      return r.repo ? `#/add?${new URLSearchParams({ repo: r.repo }).toString()}` : '#/add';
    case 'file':
      return `#/file/${enc(r.fileId)}`;
    case 'view':
      return `#/view/${enc(r.versionId)}`;
    case 'settings':
      return '#/settings';
    case 'key': {
      const base = `#/key/${r.kind}/${r.mode}`;
      return r.repo ? `${base}?${new URLSearchParams({ repo: r.repo }).toString()}` : base;
    }
  }
}

/** 次に起動したときに戻してよい画面か（設定の案内の途中などは戻さない） */
export const isRestorable = (r: Route): boolean => r.name === 'home' || r.name === 'file' || r.name === 'view' || r.name === 'settings';
