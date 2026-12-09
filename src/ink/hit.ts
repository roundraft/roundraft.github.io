import type { Stroke, Vec } from './types';
import { distToSegment, outlinePoints } from './geometry';

/** 消しゴムの当たり判定。radius はペン先の半径（pt） */
export function hitsStroke(s: Stroke, p: Vec, radius: number): boolean {
  const q = outlinePoints(s);
  const r = radius + s.size / 2;
  const first = q[0];
  if (!first) return false;
  if (q.length === 1) return Math.hypot(first[0] - p[0], first[1] - p[1]) <= r;
  for (let k = 1; k < q.length; k++) {
    if (distToSegment(p, q[k - 1]!, q[k]!) <= r) return true;
  }
  return false;
}

/**
 * 前回のペン位置 from から今回の位置 to までの区間で当たった線の ID を返す。
 * 区間を半径の半分ずつ調べるので、速く動かしても細い線を飛び越さない。
 */
export function hitsAlong(strokes: readonly Stroke[], from: Vec, to: Vec, radius: number): string[] {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.ceil(len / Math.max(radius / 2, 1e-6)));
  const hit = new Set<string>();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p: Vec = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    for (const s of strokes) if (!hit.has(s.id) && hitsStroke(s, p, radius)) hit.add(s.id);
  }
  return [...hit];
}
