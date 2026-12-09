import { describe, expect, it } from 'vitest';
import { lassoSelect } from '../src/ink/select';
import type { Vec } from '../src/ink/types';
import { stroke } from './helpers';

const poly: Vec[] = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('lassoSelect', () => {
  it('全部内側なら選ぶ', () => {
    expect(ids(lassoSelect([stroke({ id: 'a', pts: [[10, 10], [20, 20], [30, 30]] })], 1, poly))).toEqual(['a']);
  });
  it('点の半分以上が内側なら選ぶ', () => {
    expect(ids(lassoSelect([stroke({ id: 'a', pts: [[10, 10], [20, 20], [150, 150], [160, 160]] })], 1, poly))).toEqual(['a']);
  });
  it('半分未満なら選ばない', () => {
    expect(lassoSelect([stroke({ id: 'a', pts: [[10, 10], [150, 150], [160, 160], [170, 170]] })], 1, poly)).toEqual([]);
  });
  it('他のページの線は選ばない', () => {
    expect(lassoSelect([stroke({ id: 'a', page: 2, pts: [[10, 10]] })], 1, poly)).toEqual([]);
  });
  it('四角は輪郭の点で判定する', () => {
    const big = stroke({ id: 'big', kind: 'rect', pts: [[10, 10], [200, 200]] });
    const small = stroke({ id: 'small', kind: 'rect', pts: [[10, 10], [90, 90]] });
    expect(ids(lassoSelect([big, small], 1, poly))).toEqual(['small']);
  });
  it('3点未満の囲みでは何も選ばない', () => {
    expect(lassoSelect([stroke({ id: 'a', pts: [[10, 10]] })], 1, [[0, 0], [100, 100]])).toEqual([]);
  });
});
