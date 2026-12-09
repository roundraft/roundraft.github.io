import type { Pt, Stroke } from './types';

/** 基準点 (ox, oy) を中心に k 倍してから、(dx, dy) だけ動かす */
export interface Transform {
  ox: number;
  oy: number;
  k: number;
  dx: number;
  dy: number;
}

export const identity = (ox = 0, oy = 0): Transform => ({ ox, oy, k: 1, dx: 0, dy: 0 });

export const isIdentity = (t: Transform): boolean => t.k === 1 && t.dx === 0 && t.dy === 0;

export function transformPoint(p: Pt, t: Transform): Pt {
  const x = t.ox + (p[0] - t.ox) * t.k + t.dx;
  const y = t.oy + (p[1] - t.oy) * t.k + t.dy;
  return p.length === 3 ? [x, y, p[2]] : [x, y];
}

/**
 * 変形した新しい線を作る。ID は新しく振り、太さも同じ倍率にする。
 * 重なり順を保つため createdAt は元の線のまま。
 */
export function transformStroke(s: Stroke, t: Transform, newId: string): Stroke {
  return { ...s, id: newId, size: s.size * t.k, pts: s.pts.map((p) => transformPoint(p, t)) };
}
