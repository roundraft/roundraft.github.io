import type { Pt, Vec } from './types';
import { distToSegment } from './geometry';

export interface SnapOptions {
  /** これより短い線（CSS px）は直線にしない */
  minLengthPx: number;
  /** 直線からのずれの上限（線の長さに対する比） */
  maxDeviationRatio: number;
  /** ずれの上限の最低値（CSS px） */
  minDeviationPx: number;
}

/** 既定の値（docs/spec.md 7.8） */
export const DEFAULT_SNAP: SnapOptions = { minLengthPx: 24, maxDeviationRatio: 0.12, minDeviationPx: 10 };

/**
 * 手書きの線が十分まっすぐなら [始点, 終点] を返す。曲がっている・短いときは null。
 * @param pts ページ座標（pt）の点列
 * @param scale 1pt あたりの CSS px。画面上の見た目の大きさで判定するために使う
 */
export function straightLineOf(pts: readonly Pt[], scale: number, opt: SnapOptions = DEFAULT_SNAP): [Vec, Vec] | null {
  const a = pts[0];
  const b = pts[pts.length - 1];
  if (!a || !b || pts.length < 2) return null;
  const lengthPx = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
  if (lengthPx < opt.minLengthPx) return null;
  let dev = 0;
  for (const q of pts) dev = Math.max(dev, distToSegment(q, a, b));
  if (dev * scale > Math.max(opt.minDeviationPx, lengthPx * opt.maxDeviationRatio)) return null;
  return [
    [a[0], a[1]],
    [b[0], b[1]],
  ];
}

/**
 * 「ペンを止めた」を検出する。時刻は呼び出し側が渡す（テストしやすくするため）。
 * - moveTolPx より大きく動いたら、止まり始めの時刻を更新する
 * - フレームの間隔が stallMs を超えたら（処理落ち）、その間は止めたと数えない
 */
export class HoldDetector {
  private anchor: Vec | null = null;
  private stillSince = 0;
  private lastFrame = 0;

  constructor(
    readonly holdMs = 500,
    readonly moveTolPx = 4,
    readonly stallMs = 120,
  ) {}

  /** ペンを下ろしたとき（画面座標 px） */
  start(xPx: number, yPx: number, now: number): void {
    this.anchor = [xPx, yPx];
    this.stillSince = now;
    this.lastFrame = 0;
  }

  /** ペンが動いたとき（coalesced の各点で呼んでよい） */
  move(xPx: number, yPx: number, now: number): void {
    if (!this.anchor) {
      this.start(xPx, yPx, now);
      return;
    }
    if (Math.hypot(xPx - this.anchor[0], yPx - this.anchor[1]) > this.moveTolPx) {
      this.anchor = [xPx, yPx];
      this.stillSince = now;
    }
  }

  /** 毎フレーム呼ぶ。止めていた時間が holdMs 以上なら true */
  frame(now: number): boolean {
    if (this.lastFrame && now - this.lastFrame > this.stallMs) this.stillSince = now;
    this.lastFrame = now;
    return this.anchor !== null && now - this.stillSince >= this.holdMs;
  }

  reset(): void {
    this.anchor = null;
    this.lastFrame = 0;
  }
}
