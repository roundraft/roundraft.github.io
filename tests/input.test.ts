import { describe, expect, it } from 'vitest';
import { pressureOf, SampleFilter, type Sample } from '../src/ink/input';

const s = (t: number, x: number, y: number, p = 0.5): Sample => ({ t, x, y, p });

/**
 * iPad（iPadOS 26.6）のアプリ内の Web 表示で記録した、ある1本の書き始め（docs/spec.md 7.1）。
 * pointerdown のあと、同じ pointermove（回収した点も時刻も同じ）が2回ずつ届いていた。時刻は pointerdown からの ms。
 */
const DOWN = s(0, 105.5, 206, 0.08);
const MOVE_8 = [s(3, 105.5, 205.5, 0.08), s(8, 104.5, 204.5, 0.16)];
const MOVE_75 = [
  s(11, 104, 204, 0.2),
  s(16, 103.5, 203, 0.22),
  s(20, 103, 202.5, 0.23),
  s(25, 102, 202, 0.26),
  s(28, 101.5, 201.5, 0.28),
  s(33, 100, 201, 0.29),
  s(36, 99, 201, 0.31),
  s(41, 97.5, 201, 0.36),
  s(45, 96, 201, 0.39),
  s(50, 94, 201, 0.42),
  s(53, 92, 201.5, 0.43),
  s(58, 89.5, 202.5, 0.44),
  s(61, 87.5, 203.5, 0.45),
  s(66, 85, 205, 0.47),
  s(70, 83, 206.5, 0.5),
  s(75, 81, 208, 0.52),
];
const MOVE_91 = [s(78, 80, 209, 0.53), s(83, 78.5, 210.5, 0.55), s(86, 78, 211.5, 0.55), s(91, 77.5, 212.5, 0.56)];

describe('SampleFilter', () => {
  it('同じ pointermove が2回届いても、2回目の点は捨てる（iPad の記録）', () => {
    const f = new SampleFilter();
    const got = [DOWN, ...MOVE_8, ...MOVE_8, ...MOVE_75, ...MOVE_75, ...MOVE_91, ...MOVE_91].flatMap((x) => f.take([x]));
    expect(got).toEqual([DOWN, ...MOVE_8, ...MOVE_75, ...MOVE_91]);
  });

  it('まとめて渡しても同じ。取り込んだ点の時刻は常に増える（線が戻らない）', () => {
    const f = new SampleFilter();
    const got = [[DOWN], MOVE_8, MOVE_8, MOVE_75, MOVE_75, MOVE_91, MOVE_91].flatMap((batch) => f.take(batch));
    expect(got).toHaveLength(1 + 2 + 16 + 4);
    for (let i = 1; i < got.length; i++) expect(got[i]!.t).toBeGreaterThan(got[i - 1]!.t);
  });

  it('時刻が逆戻りした点は捨てる', () => {
    const f = new SampleFilter();
    expect(f.take([s(10, 0, 0), s(20, 5, 0), s(15, 3, 0), s(25, 8, 0)])).toEqual([s(10, 0, 0), s(20, 5, 0), s(25, 8, 0)]);
  });

  it('同じ時刻でも位置が違う点は取り込む（まとめて届く点に同じ時刻を付けるブラウザ向け）', () => {
    const f = new SampleFilter();
    const batch = [s(50, 0, 0), s(50, 1, 0), s(50, 2, 0)];
    expect(f.take(batch)).toEqual(batch);
    // 同じまとまりがもう一度届いたら、すべて捨てる
    expect(f.take(batch)).toEqual([]);
    expect(f.take([s(51, 3, 0)])).toEqual([s(51, 3, 0)]);
  });

  it('時刻や座標が数でない点は捨てる', () => {
    const f = new SampleFilter();
    expect(f.take([s(Number.NaN, 0, 0), s(1, Number.NaN, 0), s(2, 0, Infinity), s(3, 1, 1)])).toEqual([s(3, 1, 1)]);
  });

  it('ペンを下ろすたびに新しく作れば、前の線の時刻に影響されない', () => {
    const a = new SampleFilter();
    a.take([s(1000, 0, 0)]);
    const b = new SampleFilter();
    expect(b.take([s(5, 0, 0)])).toEqual([s(5, 0, 0)]);
  });
});

describe('pressureOf', () => {
  it('ペンは筆圧をそのまま使い、0〜1 に収める', () => {
    expect(pressureOf('pen', 0.42)).toBe(0.42);
    expect(pressureOf('pen', 1.5)).toBe(1);
    expect(pressureOf('pen', -1)).toBe(0);
    expect(pressureOf('pen', Number.NaN)).toBe(0.5);
  });
  it('マウスなど筆圧のない入力は 0.5', () => {
    expect(pressureOf('mouse', 0)).toBe(0.5);
    expect(pressureOf('', 0.9)).toBe(0.5);
  });
});
