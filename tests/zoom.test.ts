import { describe, expect, it } from 'vitest';
import { clampZoom, MAX_ZOOM, MIN_ZOOM, needsDetail, pinchOf, pinchScale, visiblePart } from '../src/pdf/zoom';

describe('拡大縮小の計算', () => {
  it('拡大率は 0.5〜4 倍に収める', () => {
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(2)).toBe(2);
    expect(clampZoom(Number.NaN)).toBe(1);
  });
  it('2本の指の距離と中点', () => {
    expect(pinchOf({ x: 0, y: 0 }, { x: 30, y: 40 })).toEqual({ dist: 50, mid: { x: 15, y: 20 } });
  });
  it('ピンチの倍率は指の距離の比。拡大率の上限・下限で止まる', () => {
    expect(pinchScale(1, 100, 200)).toBe(2);
    expect(pinchScale(3, 100, 200)).toBeCloseTo(4 / 3);
    expect(pinchScale(1, 100, 10)).toBe(0.5);
    expect(pinchScale(1, 0, 10)).toBe(1);
  });
  it('ページの見えている部分（ページの左上から）', () => {
    const view = { left: 0, top: 100, width: 800, height: 1000 };
    expect(visiblePart({ left: -200, top: 50, width: 1600, height: 2200 }, view)).toEqual({ left: 200, top: 50, width: 800, height: 1000 });
    expect(visiblePart({ left: 10, top: 1100, width: 700, height: 900 }, view)).toBeNull();
    expect(visiblePart({ left: 10, top: 900, width: 700, height: 900 }, view)).toEqual({ left: 0, top: 0, width: 700, height: 200 });
  });
  it('ページ全体の canvas の解像度が画面に足りないときだけ、細かく描き足す', () => {
    expect(needsDetail(2, 2)).toBe(false);
    expect(needsDetail(1.95, 2)).toBe(false);
    expect(needsDetail(1.3, 2)).toBe(true);
  });
});
