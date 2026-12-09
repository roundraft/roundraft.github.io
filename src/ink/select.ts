import type { Stroke, Vec } from './types';
import { outlinePoints, pointInPolygon } from './geometry';

/** 投げ縄: 指定ページの線のうち、点の半分以上が囲みの内側にあるものを選ぶ */
export function lassoSelect(strokes: readonly Stroke[], page: number, polygon: readonly Vec[]): Stroke[] {
  if (polygon.length < 3) return [];
  return strokes.filter((s) => {
    if (s.page !== page) return false;
    const pts = outlinePoints(s);
    let inside = 0;
    for (const p of pts) if (pointInPolygon(p, polygon)) inside++;
    return inside > 0 && inside * 2 >= pts.length;
  });
}
