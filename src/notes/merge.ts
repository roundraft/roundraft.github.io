import { byCreatedThenId, type Stroke } from '../ink/types';
import type { InkSnapshot } from '../ink/document';

/**
 * 2つのメモを統合する: 線は両方の和集合、削除済み ID も和集合、削除済みの線は除く。
 * 線はイミュータブルなので、この規則だけで順番や端末によらず同じ結果になる
 * （可換・結合的・冪等）。同じ ID で中身が違う線は本来起きないが、起きたら決まった側を選ぶ。
 */
export function mergeSnapshots(a: InkSnapshot, b: InkSnapshot): InkSnapshot {
  const deleted = new Map<string, number>();
  for (const src of [a.deleted, b.deleted]) {
    for (const [id, t] of Object.entries(src)) {
      const cur = deleted.get(id);
      deleted.set(id, cur === undefined ? t : Math.min(cur, t));
    }
  }
  const strokes = new Map<string, Stroke>();
  for (const s of [...a.strokes, ...b.strokes]) {
    if (deleted.has(s.id)) continue;
    const cur = strokes.get(s.id);
    if (!cur || JSON.stringify(s) < JSON.stringify(cur)) strokes.set(s.id, s);
  }
  return {
    strokes: [...strokes.values()].sort(byCreatedThenId),
    deleted: Object.fromEntries([...deleted.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))),
  };
}

/** 中身が同じか（線の ID の集合と削除済み ID の集合で比べる。線はイミュータブルなので ID で足りる） */
export function sameSnapshot(a: InkSnapshot, b: InkSnapshot): boolean {
  if (a.strokes.length !== b.strokes.length) return false;
  const ids = new Set(a.strokes.map((s) => s.id));
  if (!b.strokes.every((s) => ids.has(s.id))) return false;
  const da = Object.keys(a.deleted);
  const db = Object.keys(b.deleted);
  if (da.length !== db.length) return false;
  return da.every((id) => id in b.deleted);
}
