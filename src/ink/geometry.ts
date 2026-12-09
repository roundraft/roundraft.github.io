import type { Pt, Stroke, Vec } from './types';

/** 小数第2位で丸める（メモファイルと同じ精度。0.01pt ≒ 0.0035mm） */
export const round2 = (v: number): number => Math.round(v * 100) / 100;

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 点 q から線分 ab までの距離 */
export function distToSegment(q: Vec | Pt, a: Vec | Pt, b: Vec | Pt): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const len2 = vx * vx + vy * vy;
  let t = len2 === 0 ? 0 : ((q[0] - a[0]) * vx + (q[1] - a[1]) * vy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(q[0] - a[0] - t * vx, q[1] - a[1] - t * vy);
}

/** 偶奇規則による点の内外判定 */
export function pointInPolygon(q: Vec | Pt, poly: readonly (Vec | Pt)[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const crosses = a[1] > q[1] !== b[1] > q[1];
    if (crosses && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** 当たり判定・選択に使う点列。四角と円は辺に沿って展開する */
export function outlinePoints(s: Stroke, ellipseSegments = 32): Vec[] {
  const a = s.pts[0];
  if (!a) return [];
  const b = s.pts[1] ?? a;
  if (s.kind === 'rect') {
    return [
      [a[0], a[1]],
      [b[0], a[1]],
      [b[0], b[1]],
      [a[0], b[1]],
      [a[0], a[1]],
    ];
  }
  if (s.kind === 'ellipse') {
    const cx = (a[0] + b[0]) / 2;
    const cy = (a[1] + b[1]) / 2;
    const rx = Math.abs(b[0] - a[0]) / 2;
    const ry = Math.abs(b[1] - a[1]) / 2;
    return Array.from({ length: ellipseSegments + 1 }, (_, k): Vec => {
      const t = (k / ellipseSegments) * Math.PI * 2;
      return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
    });
  }
  return s.pts.map((p): Vec => [p[0], p[1]]);
}

/** 線の太さを含めた外接矩形。線がなければ null */
export function bounds(strokes: Iterable<Stroke>): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of strokes) {
    const h = s.size / 2;
    for (const p of outlinePoints(s)) {
      x0 = Math.min(x0, p[0] - h);
      y0 = Math.min(y0, p[1] - h);
      x1 = Math.max(x1, p[0] + h);
      y1 = Math.max(y1, p[1] + h);
    }
  }
  return x0 === Infinity ? null : { x0, y0, x1, y1 };
}
