import { describe, expect, it } from 'vitest';
import { bounds, distToSegment, outlinePoints, pointInPolygon } from '../src/ink/geometry';
import { hitsAlong, hitsStroke } from '../src/ink/hit';
import type { Vec } from '../src/ink/types';
import { stroke } from './helpers';

describe('distToSegment', () => {
  it('垂線の長さ', () => expect(distToSegment([5, 3], [0, 0], [10, 0])).toBeCloseTo(3));
  it('端点より外は端点までの距離', () => expect(distToSegment([13, 4], [0, 0], [10, 0])).toBeCloseTo(5));
  it('長さ0の線分', () => expect(distToSegment([3, 4], [0, 0], [0, 0])).toBeCloseTo(5));
});

describe('pointInPolygon', () => {
  const sq: Vec[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  it('内側', () => expect(pointInPolygon([5, 5], sq)).toBe(true));
  it('外側', () => expect(pointInPolygon([15, 5], sq)).toBe(false));
  it('凹んだ多角形', () => {
    const u: Vec[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [7, 10],
      [7, 3],
      [3, 3],
      [3, 10],
      [0, 10],
    ];
    expect(pointInPolygon([5, 8], u)).toBe(false);
    expect(pointInPolygon([1, 8], u)).toBe(true);
  });
});

describe('outlinePoints / bounds', () => {
  it('四角は5点で一周する', () => {
    const r = stroke({ id: 'r', kind: 'rect', pts: [[0, 0], [10, 20]] });
    expect(outlinePoints(r)).toEqual([
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
      [0, 0],
    ]);
  });
  it('円は分割数＋1点', () => {
    expect(outlinePoints(stroke({ id: 'e', kind: 'ellipse', pts: [[0, 0], [10, 10]] }), 16)).toHaveLength(17);
  });
  it('外接矩形は太さの半分を含む', () => {
    expect(bounds([stroke({ id: 'a', size: 4, pts: [[10, 10], [20, 30]] })])).toEqual({ x0: 8, y0: 8, x1: 22, y1: 32 });
  });
  it('線がなければ null', () => expect(bounds([])).toBeNull());
});

describe('消しゴム', () => {
  const s = stroke({ id: 'a', size: 2, pts: [[0, 0], [100, 0]] });
  it('ペン先の半径＋太さの半分以内なら当たり', () => {
    expect(hitsStroke(s, [50, 5.9], 5)).toBe(true);
    expect(hitsStroke(s, [50, 6.1], 5)).toBe(false);
  });
  it('速く動かしても途中の線に当たる', () => {
    const v = stroke({ id: 'v', size: 1, pts: [[50, -50], [50, 50]] });
    expect(hitsAlong([v], [0, 0], [100, 0], 2)).toEqual(['v']);
  });
});
