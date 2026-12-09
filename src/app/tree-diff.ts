/**
 * PDF の一覧の更新（docs/spec.md 4.3）。
 * ブランチのファイル一覧（git tree）の blob SHA を前回と比べ、変わったファイルだけ版の情報を取り直す。
 * こうすると、確認のたびに使う API はリポジトリごとに1回で済む（公開リポをトークンなしで使うと1時間60回まで）。
 */

/** git tree の1行（PDF だけ） */
export interface TreeFile {
  path: string;
  /** blob SHA。中身が変わると変わる */
  sha: string;
  size: number;
}

/** 端末に記録してあるファイル */
export interface KnownFile {
  path: string;
  blobSha: string;
}

export interface TreeDiff {
  /** 前回は無かった */
  added: TreeFile[];
  /** 中身が変わった（新しい版がある） */
  changed: TreeFile[];
  unchanged: TreeFile[];
  /** ブランチから消えた（記録は残す。古い版は開ける） */
  removed: string[];
}

export const isPdfPath = (path: string): boolean => /\.pdf$/i.test(path);

export function diffTree(known: readonly KnownFile[], tree: readonly TreeFile[]): TreeDiff {
  const before = new Map(known.map((k) => [k.path, k.blobSha]));
  const diff: TreeDiff = { added: [], changed: [], unchanged: [], removed: [] };
  const seen = new Set<string>();
  for (const f of tree) {
    seen.add(f.path);
    const sha = before.get(f.path);
    if (sha === undefined) diff.added.push(f);
    else if (sha !== f.sha) diff.changed.push(f);
    else diff.unchanged.push(f);
  }
  for (const k of known) if (!seen.has(k.path)) diff.removed.push(k.path);
  return diff;
}

/** 一覧での並び: フォルダの浅い順、同じ深さなら名前順（日本語の名前も自然に並ぶよう localeCompare） */
export function sortPaths<T extends { path: string }>(files: readonly T[]): T[] {
  const depth = (p: string): number => p.split('/').length;
  return [...files].sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path, 'ja'));
}
