import { describe, expect, it } from 'vitest';
import { DUPLICATE_OFFSET, duplicateStrokes, moveTransform, scaleTransform, transformBox } from '../src/ink/selection';
import { transformStroke } from '../src/ink/transform';
import { seqIds, stroke } from './helpers';

const box = { x0: 100, y0: 200, x1: 300, y1: 260 };

describe('moveTransform', () => {
  it('なぞった分だけずらす。基準点は範囲の左上', () => {
    expect(moveTransform(box, [150, 230], [170, 270])).toEqual({ ox: 100, oy: 200, k: 1, dx: 20, dy: 40 });
  });
});

describe('scaleTransform', () => {
  it('右下の丸を外へ引くと大きくなる（縦横比は固定。横と縦の倍率の平均）', () => {
    // 左上から (200, 60) の点を、(400, 120) へ: 横も縦も 2 倍
    expect(scaleTransform(box, [300, 260], [500, 320])).toEqual({ ox: 100, oy: 200, k: 2, dx: 0, dy: 0 });
    // 横 1.5 倍・縦 0.5 倍なら平均の 1 倍
    expect(scaleTransform(box, [300, 260], [400, 230]).k).toBeCloseTo(1);
  });
  it('小さくしすぎない（最小 0.2 倍）。左上より内側へ引いても裏返らない', () => {
    expect(scaleTransform(box, [300, 260], [90, 190]).k).toBe(0.2);
  });
});

describe('transformBox', () => {
  it('枠も線と同じように動く', () => {
    expect(transformBox(box, { ox: 100, oy: 200, k: 2, dx: 0, dy: 0 })).toEqual({ x0: 100, y0: 200, x1: 500, y1: 320 });
    expect(transformBox(box, { ox: 100, oy: 200, k: 1, dx: 5, dy: -5 })).toEqual({ x0: 105, y0: 195, x1: 305, y1: 255 });
  });
  it('線の変形と枠の変形は一致する', () => {
    const s = stroke({ id: 'a', pts: [[120, 210], [280, 250]] });
    const t = scaleTransform(box, [300, 260], [380, 300]);
    const moved = transformStroke(s, t, 'b');
    const b = transformBox({ x0: 120, y0: 210, x1: 280, y1: 250 }, t);
    expect(moved.pts).toEqual([[b.x0, b.y0], [b.x1, b.y1]]);
  });
});

describe('duplicateStrokes', () => {
  it('14pt ずらした新しい ID の線を作る。元の線は変えない', () => {
    const src = [stroke({ id: 'a', pts: [[0, 0], [10, 10]], createdAt: 5 })];
    const [c] = duplicateStrokes(src, seqIds('c'), 1000);
    expect(c).toMatchObject({ id: 'c1', pts: [[DUPLICATE_OFFSET, DUPLICATE_OFFSET], [24, 24]], createdAt: 1000 });
    expect(src[0]!.pts).toEqual([[0, 0], [10, 10]]);
  });
  it('複製は元の線より上に重なり、複製どうしの重なり順は元のまま', () => {
    const src = [stroke({ id: 'late', createdAt: 9 }), stroke({ id: 'early', createdAt: 1 })];
    const copies = duplicateStrokes(src, seqIds('c'), 1000);
    expect(copies.map((s) => s.createdAt)).toEqual([1000, 1001]);
    expect(copies.map((s) => s.size)).toEqual([2, 2]);
    // 元で下（early）だったものの複製が先（下）
    expect(copies[0]!.pts).toEqual(transformStroke(src[1]!, { ox: 0, oy: 0, k: 1, dx: 14, dy: 14 }, 'x').pts);
  });
});
