/** 指の1点（画面座標、CSS px） */
export interface FingerPoint {
  id: number;
  x: number;
  y: number;
}

/**
 * 指2本のタップ（取り消し。docs/spec.md 6.3、7.1）を見分ける。時刻は呼び出し側が渡す（テストしやすくするため）。
 *
 * - 2本目の指は、1本目から startGapMs 以内に触れる
 * - 3本以上触れたとき、指が moveTolPx より動いたときは、タップではない（スクロールやピンチ）
 * - 最初に触れてから最後の指が離れるまで maxMs 以内
 *
 * 手のひらが触れたまま動かないときに誤って取り消さないよう、時間は短めにしている。
 * ペンで書いている間は cancel() を呼ぶ。
 */
export class TwoFingerTap {
  private active = false;
  private cancelled = false;
  private t0 = 0;
  private maxFingers = 0;
  private readonly starts = new Map<number, [number, number]>();

  constructor(
    readonly maxMs = 350,
    readonly moveTolPx = 12,
    readonly startGapMs = 150,
  ) {}

  /** touchstart。touches は今触れているすべての指 */
  start(touches: readonly FingerPoint[], t: number): void {
    if (!this.active) {
      this.active = true;
      this.cancelled = false;
      this.t0 = t;
      this.maxFingers = 0;
      this.starts.clear();
    }
    for (const f of touches) {
      if (this.starts.has(f.id)) continue;
      if (this.starts.size > 0 && t - this.t0 > this.startGapMs) this.cancelled = true;
      this.starts.set(f.id, [f.x, f.y]);
    }
    this.maxFingers = Math.max(this.maxFingers, touches.length);
    if (this.maxFingers > 2) this.cancelled = true;
  }

  /** touchmove */
  move(touches: readonly FingerPoint[]): void {
    if (!this.active) return;
    for (const f of touches) {
      const s = this.starts.get(f.id);
      if (s && Math.hypot(f.x - s[0], f.y - s[1]) > this.moveTolPx) this.cancelled = true;
    }
  }

  /** touchend / touchcancel。remaining は残っている指の数。タップが成り立ったら true */
  end(remaining: number, t: number): boolean {
    if (!this.active || remaining > 0) return false;
    this.active = false;
    return !this.cancelled && this.maxFingers === 2 && t - this.t0 <= this.maxMs;
  }

  /** 今の指の操作はタップとして扱わない（ペンが触れた、ピンチした、など） */
  cancel(): void {
    if (this.active) this.cancelled = true;
  }
}
