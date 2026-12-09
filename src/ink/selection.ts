import type { Box } from './geometry';
import { transformStroke, type Transform } from './transform';
import { byCreatedThenId, type Stroke, type Vec } from './types';

/**
 * 投げ縄で選んだ線の操作（docs/spec.md 7.4）。DOM に依存しない計算だけを置く。
 * 選ぶのは select.ts の lassoSelect、変形して保存するのは InkDocument.transform。
 */

/** 複製のずれ（pt） */
export const DUPLICATE_OFFSET = 14;
/** 拡大縮小の最小の倍率 */
export const MIN_SCALE = 0.2;

/** 枠の中をなぞって動かす。基準点は選択範囲の左上 */
export function moveTransform(box: Box, start: Vec, cur: Vec): Transform {
  return { ox: box.x0, oy: box.y0, k: 1, dx: cur[0] - start[0], dy: cur[1] - start[1] };
}

/**
 * 右下の丸をなぞって拡大縮小する。基準点は選択範囲の左上で、縦横比は変えない（横と縦の倍率の平均）。
 * start はなぞり始めた点、cur は今の点（どちらもページ座標）。
 */
export function scaleTransform(box: Box, start: Vec, cur: Vec, min = MIN_SCALE): Transform {
  const kx = (cur[0] - box.x0) / Math.max(1e-3, start[0] - box.x0);
  const ky = (cur[1] - box.y0) / Math.max(1e-3, start[1] - box.y0);
  return { ox: box.x0, oy: box.y0, k: Math.max(min, (kx + ky) / 2), dx: 0, dy: 0 };
}

/** 変形したあとの範囲（枠の表示に使う） */
export function transformBox(b: Box, t: Transform): Box {
  const x = (v: number): number => t.ox + (v - t.ox) * t.k + t.dx;
  const y = (v: number): number => t.oy + (v - t.oy) * t.k + t.dy;
  return { x0: x(b.x0), y0: y(b.y0), x1: x(b.x1), y1: y(b.y1) };
}

/**
 * 複製する。ずらした位置に新しい ID で作る。作成時刻は今にして、元の線より上に重ねる
 * （複製どうしの重なり順は元のまま）。
 */
export function duplicateStrokes(strokes: readonly Stroke[], newId: () => string, now: number, offset = DUPLICATE_OFFSET): Stroke[] {
  const t: Transform = { ox: 0, oy: 0, k: 1, dx: offset, dy: offset };
  return [...strokes].sort(byCreatedThenId).map((s, i) => ({ ...transformStroke(s, t, newId()), createdAt: now + i }));
}
