/**
 * 拡大縮小の計算（docs/spec.md 7.7）。DOM に依存しない部分だけを置く。
 * 拡大率は「幅に合わせた大きさ」を 1 とした倍率。
 */

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : 1));

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 2本の指の距離と中点 */
export function pinchOf(a: Point, b: Point): { dist: number; mid: Point } {
  return { dist: Math.hypot(b.x - a.x, b.y - a.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/**
 * ピンチの途中の倍率。指の距離の比を、拡大率が上限・下限を超えない範囲に収める。
 * zoom0 はピンチを始めたときの拡大率。
 */
export function pinchScale(zoom0: number, dist0: number, dist: number): number {
  if (!(dist0 > 0) || !(dist > 0)) return 1;
  return clampZoom(zoom0 * (dist / dist0)) / zoom0;
}

/** ページと画面に見えている範囲の重なり。ページの左上からの CSS px で返す。重ならなければ null */
export function visiblePart(page: Rect, view: Rect): Rect | null {
  const left = Math.max(page.left, view.left);
  const top = Math.max(page.top, view.top);
  const right = Math.min(page.left + page.width, view.left + view.width);
  const bottom = Math.min(page.top + page.height, view.top + view.height);
  if (right - left < 1 || bottom - top < 1) return null;
  return { left: left - page.left, top: top - page.top, width: right - left, height: bottom - top };
}

/**
 * 細かい描き足しが要るか。ページ全体の canvas は大きさに上限があるので、拡大すると画面の解像度に足りなくなる。
 * basePxPerCss はページ全体の canvas の、CSS px あたりのピクセル数。
 */
export const needsDetail = (basePxPerCss: number, dpr: number): boolean => basePxPerCss < dpr * 0.95;
