import { getStroke } from 'perfect-freehand';
import { byCreatedThenId, isMarker, type Stroke, type Vec } from './types';

/** マーカーの不透明度。ページの線レイヤーは CSS の mix-blend-mode: multiply で重ねる */
export const MARKER_ALPHA = 0.38;

/** perfect-freehand の設定（docs/spec.md 7.8） */
export function freehandOptions(s: Stroke, last: boolean) {
  return s.kind === 'marker'
    ? { size: s.size, thinning: 0, smoothing: 0.5, streamline: 0.4, simulatePressure: false, last, start: { cap: false }, end: { cap: false } }
    : { size: s.size, thinning: s.pressure ? 0.6 : 0, smoothing: 0.55, streamline: 0.3, simulatePressure: false, last };
}

/** ink / marker の輪郭を Path2D にする。last=false は書きかけの線用 */
export function outlinePath(s: Stroke, last = true): Path2D {
  const o = getStroke(s.pts, freehandOptions(s, last));
  const path = new Path2D();
  const first = o[0];
  if (!first) return path;
  path.moveTo(first[0]!, first[1]!);
  for (let k = 1; k < o.length; k++) path.lineTo(o[k]![0]!, o[k]![1]!);
  path.closePath();
  return path;
}

/** 確定した線の輪郭は作り直さないようにキャッシュする（線はイミュータブルなので安全） */
const pathCache = new WeakMap<Stroke, Path2D>();

/**
 * 1本描く。ctx には「1 = 1pt」になる変換を事前に設定しておく。
 * live=true は書きかけの線（毎フレーム輪郭を作り直す）。
 */
export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, live = false): void {
  ctx.save();
  if (s.kind === 'ink' || s.kind === 'marker') {
    if (s.kind === 'marker') ctx.globalAlpha = MARKER_ALPHA;
    ctx.fillStyle = s.color;
    let path = live ? undefined : pathCache.get(s);
    if (!path) {
      path = outlinePath(s, !live);
      if (!live) pathCache.set(s, path);
    }
    ctx.fill(path);
  } else {
    const a = s.pts[0];
    const b = s.pts[1] ?? a;
    if (a && b) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineJoin = 'round';
      ctx.lineCap = s.kind === 'mline' ? 'butt' : 'round';
      if (s.kind === 'mline') ctx.globalAlpha = MARKER_ALPHA;
      ctx.beginPath();
      if (s.kind === 'rect') {
        ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      } else if (s.kind === 'ellipse') {
        ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        if (s.kind === 'arrow') {
          const g = Math.atan2(b[1] - a[1], b[0] - a[0]);
          const len = Math.max(7, s.size * 4.5);
          ctx.moveTo(b[0] - len * Math.cos(g - 0.45), b[1] - len * Math.sin(g - 0.45));
          ctx.lineTo(b[0], b[1]);
          ctx.lineTo(b[0] - len * Math.cos(g + 0.45), b[1] - len * Math.sin(g + 0.45));
        }
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * 1ページ分の線を描き直す。マーカーを先に、ペンを後に描く。
 * pxPerPt はキャンバスの 1pt あたりのピクセル数。hidden の線は描かない（投げ縄で動かしている最中など）。
 * origin はキャンバスの左上に来るページ座標（ページの一部だけを描くとき。拡大したときの細かい描き足し）。
 */
export function paintPage(
  ctx: CanvasRenderingContext2D,
  strokes: readonly Stroke[],
  pxPerPt: number,
  hidden?: ReadonlySet<string>,
  origin: Vec = [0, 0],
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(pxPerPt, 0, 0, pxPerPt, -origin[0] * pxPerPt, -origin[1] * pxPerPt);
  const sorted = [...strokes].sort(byCreatedThenId);
  for (const marker of [true, false]) {
    for (const s of sorted) if (isMarker(s) === marker && !hidden?.has(s.id)) paintStroke(ctx, s);
  }
}
