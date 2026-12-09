import { describe, expect, it } from 'vitest';
import { TwoFingerTap, type FingerPoint } from '../src/ink/gestures';

const f = (id: number, x: number, y: number): FingerPoint => ({ id, x, y });

describe('TwoFingerTap', () => {
  it('指2本で短くタップすると成り立つ', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100)], 0);
    g.start([f(1, 100, 100), f(2, 200, 100)], 40);
    expect(g.end(1, 150)).toBe(false); // まだ1本残っている
    expect(g.end(0, 180)).toBe(true);
  });

  it('2本同時に触れて同時に離しても成り立つ', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100)], 0);
    expect(g.end(0, 120)).toBe(true);
  });

  it('指1本のタップでは成り立たない', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100)], 0);
    expect(g.end(0, 100)).toBe(false);
  });

  it('長く触れていたら成り立たない（手のひらを置いたままなど）', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100)], 0);
    expect(g.end(0, 351)).toBe(false);
  });

  it('動かしたら成り立たない（2本指のスクロール）', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100)], 0);
    g.move([f(1, 100, 113), f(2, 200, 113)]);
    expect(g.end(0, 100)).toBe(false);
  });

  it('少しの揺れなら成り立つ', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100)], 0);
    g.move([f(1, 104, 105), f(2, 197, 108)]);
    expect(g.end(0, 100)).toBe(true);
  });

  it('2本目が遅れて触れたら成り立たない', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100)], 0);
    g.start([f(1, 100, 100), f(2, 200, 100)], 200);
    expect(g.end(0, 300)).toBe(false);
  });

  it('3本触れたら成り立たない', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100), f(3, 300, 100)], 0);
    expect(g.end(0, 100)).toBe(false);
  });

  it('ペンが触れたなどで取り消したら成り立たない。次のタップは改めて数える', () => {
    const g = new TwoFingerTap();
    g.start([f(1, 100, 100), f(2, 200, 100)], 0);
    g.cancel();
    expect(g.end(0, 100)).toBe(false);
    g.start([f(3, 100, 100), f(4, 200, 100)], 1000);
    expect(g.end(0, 1100)).toBe(true);
  });

  it('始まっていなければ、離しても何も起きない', () => {
    const g = new TwoFingerTap();
    g.cancel();
    expect(g.end(0, 0)).toBe(false);
  });
});
