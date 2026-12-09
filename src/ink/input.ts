/**
 * ペンの点の取り込み（docs/spec.md 7.1）。
 * DOM に依存しない純粋な処理にして単体テストを付ける。iPad で入力の不具合が見つかったら、対処はここに入れる。
 */

/** ペンから届いた1点。座標は画面（CSS px。clientX / clientY）、時刻は PointerEvent の timeStamp（ms） */
export interface Sample {
  x: number;
  y: number;
  /** 筆圧（0〜1） */
  p: number;
  t: number;
}

/**
 * 点の重複と逆戻りを捨てる。
 *
 * iPad（iPadOS 26.6）のアプリ内の Web 表示で、同じ pointermove が2回ずつ届き、回収した点
 * （getCoalescedEvents）を2回足していた。線が「まとめて届いた点の最後 → 同じまとまりの最初」へ戻ってから
 * 進み直すので、速く書くと余計な直線に見えた（docs/spec.md 7.1）。
 *
 * 規則:
 * - 直前に取り込んだ点より古い時刻の点は捨てる（重複と逆戻り）
 * - 同じ時刻の点は、その時刻に取り込んだ点とまったく同じ位置なら捨てる（重複）。位置が違えば取り込む。
 *   まとめて届く点に同じ時刻を付けるブラウザがあっても、点を失わないため
 * - 時刻や座標が数でない点は捨てる
 */
export class SampleFilter {
  private lastT = -Infinity;
  private atLastT: [number, number][] = [];

  /** 取り込む点だけを、届いた順に返す */
  take(samples: Iterable<Sample>): Sample[] {
    const out: Sample[] = [];
    for (const s of samples) {
      if (!Number.isFinite(s.t) || !Number.isFinite(s.x) || !Number.isFinite(s.y)) continue;
      if (s.t < this.lastT) continue;
      if (s.t === this.lastT) {
        if (this.atLastT.some(([x, y]) => x === s.x && y === s.y)) continue;
        this.atLastT.push([s.x, s.y]);
      } else {
        this.lastT = s.t;
        this.atLastT = [[s.x, s.y]];
      }
      out.push(s);
    }
    return out;
  }
}

/** 筆圧。ペンは 0〜1 に収めてそのまま使い、マウスなど筆圧のない入力は 0.5 */
export function pressureOf(pointerType: string, pressure: number): number {
  if (pointerType !== 'pen') return 0.5;
  return Number.isFinite(pressure) ? Math.min(1, Math.max(0, pressure)) : 0.5;
}
