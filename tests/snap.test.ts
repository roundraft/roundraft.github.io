import { describe, expect, it } from 'vitest';
import { HoldDetector, straightLineOf } from '../src/ink/snap';
import type { Pt } from '../src/ink/types';

const pts = (n: number, f: (i: number) => Pt): Pt[] => Array.from({ length: n }, (_, i) => f(i));

describe('straightLineOf', () => {
  it('少し揺れた線は始点と終点の直線になる', () => {
    const p = pts(30, (i) => [i * 10, 100 + (i % 3)]);
    expect(straightLineOf(p, 1)).toEqual([
      [0, 100],
      [290, 102],
    ]);
  });
  it('曲がった線は直線にしない', () => {
    const p = pts(30, (i) => [i * 10, 100 + Math.sin((i / 29) * Math.PI) * 60]);
    expect(straightLineOf(p, 1)).toBeNull();
  });
  it('短さは画面上の長さで判定する', () => {
    const p = pts(5, (i) => [i * 5, 0]); // 20pt
    expect(straightLineOf(p, 2)).not.toBeNull(); // 40px
    expect(straightLineOf(p, 1)).toBeNull(); // 20px < 24px
  });
});

describe('HoldDetector', () => {
  const frames = (d: HoldDetector, from: number, to: number, step = 16): boolean => {
    let held = false;
    for (let t = from; t <= to; t += step) held = d.frame(t) || held;
    return held;
  };

  it('0.5秒止めると true', () => {
    const d = new HoldDetector();
    d.start(0, 0, 0);
    expect(frames(d, 16, 480)).toBe(false);
    expect(d.frame(512)).toBe(true);
  });
  it('4px を超えて動くと数え直す', () => {
    const d = new HoldDetector();
    d.start(0, 0, 0);
    frames(d, 16, 400);
    d.move(10, 0, 400);
    expect(frames(d, 416, 880)).toBe(false);
    expect(d.frame(912)).toBe(true);
  });
  it('小さな揺れは止めているとみなす', () => {
    const d = new HoldDetector();
    d.start(0, 0, 0);
    d.move(2, 2, 100);
    expect(frames(d, 16, 512)).toBe(true);
  });
  it('処理落ち（フレーム間隔 120ms 超）は止めた時間に数えない', () => {
    const d = new HoldDetector();
    d.start(0, 0, 0);
    d.frame(16);
    expect(d.frame(600)).toBe(false);
    expect(d.frame(616)).toBe(false);
    expect(frames(d, 632, 1088)).toBe(false); // 600 から 488ms
    expect(d.frame(1104)).toBe(true); // 600 から 504ms
  });
});
