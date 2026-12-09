import type { Applied, InkDocument } from '../ink/document';
import { TwoFingerTap, type FingerPoint } from '../ink/gestures';
import { hitsAlong } from '../ink/hit';
import { pressureOf, SampleFilter, type Sample } from '../ink/input';
import { paintPage, paintStroke } from '../ink/render';
import { beginStroke, ERASER_RADIUS_PX, finishStroke, strokePoint, type ToolState } from '../ink/tools';
import { isMarker, type Pt, type Stroke, type Vec } from '../ink/types';
import type { PageSlot, PdfPages } from '../pdf/pages';

/**
 * ビューアの手書き（docs/spec.md 7.1〜7.3）。
 * - ペン（と、確かめ用にマウス）で書く・消す。指は書かず、スクロールに使う
 * - 確定した線は、ページごとに2枚の canvas に描く。PDF のすぐ上にマーカー（mix-blend-mode: multiply で下の文字を透かす）、
 *   その上にペン（色をそのまま見せる。書いている間の見た目と同じにするため）
 * - 書きかけの線は、画面全体を覆う1枚の透明な canvas に毎フレーム描き直す
 * - 指2本のタップを知らせる（取り消し）
 * 点の取り込み（重複と逆戻りを捨てる）は src/ink/input.ts の SampleFilter に任せる。
 */

export interface InkViewOptions {
  doc: InkDocument;
  pages: PdfPages;
  /** スクロールする要素（ペンでは紙を動かさない、指2本のタップを見る） */
  scroller: HTMLElement;
  /** ページを並べた要素（ペンの pointer イベントを受ける） */
  container: HTMLElement;
  /** 書きかけの線の canvas を置く要素（ビューア全体） */
  host: HTMLElement;
  tools(): ToolState;
  /** 線を足した・消した（端末内に保存する） */
  onChange(applied: Applied): void;
  /** 指2本でタップした */
  onTwoFingerTap(): void;
}

interface ActiveBase {
  pointerId: number;
  slot: PageSlot;
  filter: SampleFilter;
}

interface Drawing extends ActiveBase {
  mode: 'draw';
  stroke: Stroke;
  /** 先読みの点（書きかけの線の先端にだけ足して描く。保存しない） */
  pred: Pt[];
  dirty: boolean;
}

interface Erasing extends ActiveBase {
  mode: 'erase';
  last: Vec;
  hits: Set<string>;
  /** なぞり始めたページの線（最初に動いたときに取る） */
  strokes: Stroke[] | null;
}

type Active = Drawing | Erasing;

const HAS_COALESCED = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;
const HAS_PREDICTED = typeof PointerEvent !== 'undefined' && 'getPredictedEvents' in PointerEvent.prototype;
const isStylus = (t: Touch): boolean => (t as Touch & { touchType?: string }).touchType === 'stylus';
const isControl = (t: EventTarget | null): boolean => t instanceof Element && t.closest('button, a, input, select, textarea') !== null;

/**
 * 1回の pointermove で届いた点。回収した点（getCoalescedEvents）を全部使い、無ければイベントそのもの。
 * 回収した点には pointerId などが無いことがある（iOS Safari 18.2 の既知の問題）ので、
 * 入力の種類は元のイベントから取る。時刻が無い点には元のイベントの時刻を使う。
 */
function samplesOf(e: PointerEvent): Sample[] {
  let list: PointerEvent[] = [];
  if (HAS_COALESCED) {
    try {
      list = e.getCoalescedEvents();
    } catch {
      list = [];
    }
  }
  if (!list.length) list = [e];
  return list.map((ev) => ({
    x: ev.clientX,
    y: ev.clientY,
    p: pressureOf(e.pointerType, ev.pressure),
    t: Number.isFinite(ev.timeStamp) && ev.timeStamp > 0 ? ev.timeStamp : e.timeStamp,
  }));
}

function predictedOf(e: PointerEvent): { x: number; y: number }[] {
  if (!HAS_PREDICTED) return [];
  try {
    return e.getPredictedEvents().map((ev) => ({ x: ev.clientX, y: ev.clientY }));
  } catch {
    return [];
  }
}

function fingers(list: TouchList): FingerPoint[] {
  const out: FingerPoint[] = [];
  for (const t of Array.from(list)) if (!isStylus(t)) out.push({ id: t.identifier, x: t.clientX, y: t.clientY });
  return out;
}

export class InkView {
  private active: Active | null = null;
  private readonly wet: HTMLCanvasElement;
  private readonly wctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private readonly tap = new TwoFingerTap();
  /** ページごとの線の canvas（キーは「ページ番号:marker」「ページ番号:pen」） */
  private readonly inks = new Map<string, HTMLCanvasElement>();
  private readonly hidden = new Map<number, Set<string>>();
  private readonly cleanup: (() => void)[] = [];
  private readonly ro: ResizeObserver;

  constructor(private readonly o: InkViewOptions) {
    this.wet = document.createElement('canvas');
    this.wet.className = 'wet';
    this.wet.setAttribute('aria-hidden', 'true');
    o.host.append(this.wet);
    this.wctx = this.wet.getContext('2d');
    this.ro = new ResizeObserver(() => this.sizeWet());
    this.ro.observe(this.wet);
    this.sizeWet();

    const c = o.container;
    const s = o.scroller;
    this.on(c, 'pointerdown', (e) => this.onDown(e), { passive: false });
    this.on(c, 'pointermove', (e) => this.onMove(e));
    this.on(c, 'pointerup', (e) => this.onUp(e));
    this.on(c, 'pointercancel', (e) => this.onUp(e));
    this.on(c, 'lostpointercapture', (e) => this.onUp(e));
    this.on(s, 'touchstart', (e) => this.onTouchStart(e), { passive: false });
    this.on(s, 'touchmove', (e) => this.onTouchMove(e), { passive: false });
    this.on(s, 'touchend', (e) => this.onTouchEnd(e));
    this.on(s, 'touchcancel', (e) => this.onTouchCancel(e));
    for (const slot of o.pages.slots) if (slot.live) this.attach(slot);
  }

  private on<K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void {
    el.addEventListener(type, fn, opts);
    this.cleanup.push(() => el.removeEventListener(type, fn, opts));
  }

  // ---------- ページの線の canvas ----------

  /** ページの canvas ができたとき（PdfPages の onAttach） */
  attach(slot: PageSlot): void {
    this.paint(slot);
  }

  /** ページが画面から離れたとき（PdfPages の onRelease）。canvas を小さくしてメモリを返す */
  release(slot: PageSlot): void {
    for (const layer of ['marker', 'pen'] as const) {
      const c = this.inks.get(`${slot.n}:${layer}`);
      if (c) c.width = c.height = 1;
    }
  }

  /** そのページの線を描き直す */
  paint(slot: PageSlot): void {
    if (!slot.live) return;
    const strokes = this.o.doc.page(slot.n);
    const hidden = this.hidden.get(slot.n);
    this.paintLayer(slot, 'marker', strokes.filter(isMarker), hidden);
    this.paintLayer(slot, 'pen', strokes.filter((s) => !isMarker(s)), hidden);
  }

  /** 1枚の canvas に描く。線の無い層は canvas を小さいままにする（メモリの節約） */
  private paintLayer(slot: PageSlot, layer: 'marker' | 'pen', strokes: Stroke[], hidden?: ReadonlySet<string>): void {
    const key = `${slot.n}:${layer}`;
    let c = this.inks.get(key);
    if (!strokes.length) {
      if (c && c.width !== 1) c.width = c.height = 1;
      return;
    }
    if (!c) {
      c = document.createElement('canvas');
      c.className = `ink ${layer}`;
      c.width = c.height = 1;
      // マーカーは PDF のすぐ上、ペンはいちばん上
      if (layer === 'marker') slot.canvas.after(c);
      else slot.el.append(c);
      this.inks.set(key, c);
    }
    if (c.width !== slot.canvas.width || c.height !== slot.canvas.height) {
      c.width = slot.canvas.width;
      c.height = slot.canvas.height;
    }
    const ctx = c.getContext('2d');
    if (ctx) paintPage(ctx, strokes, slot.px, hidden);
  }

  /** 線が変わったページを描き直す（取り消し・やり直しのあとなど） */
  repaint(applied: Applied): void {
    const pages = new Set([...applied.added, ...applied.removed].map((s) => s.page));
    for (const n of pages) {
      const slot = this.o.pages.slots[n - 1];
      if (slot) this.paint(slot);
    }
  }

  /** ペンで書いている・消している最中か */
  get busy(): boolean {
    return this.active !== null;
  }

  // ---------- ペン ----------

  private onDown(e: PointerEvent): void {
    // 指はスクロールに使う。描くのはペン（と、確かめ用のマウス）だけ
    if (e.pointerType === 'touch' || e.button !== 0 || isControl(e.target)) return;
    if (this.active) {
      if (this.active.pointerId === e.pointerId) return;
      // 前の線のペンを離した知らせが届かなかった。前の線をそこで終えて、新しい線を始める
      this.finish();
    }
    const pageEl = e.target instanceof Element ? e.target.closest<HTMLElement>('.pdf-page') : null;
    const slot = pageEl ? this.o.pages.slots[Number(pageEl.dataset.page) - 1] : undefined;
    if (!slot) return;
    e.preventDefault();
    try {
      this.o.container.setPointerCapture(e.pointerId);
    } catch {
      // 合成したイベントなど、捕まえられないときはそのまま
    }
    this.tap.cancel();
    // ペンを下ろしたときの処理は軽くする（書き始めの遅れを避ける。docs/spec.md 7.1）
    const filter = new SampleFilter();
    const first = filter.take(samplesOf(e))[0] ?? { x: e.clientX, y: e.clientY, p: pressureOf(e.pointerType, e.pressure), t: e.timeStamp };
    const [x, y] = this.toPage(slot, first, slot.el.getBoundingClientRect());
    const state = this.o.tools();
    if (state.tool === 'eraser') {
      this.active = { mode: 'erase', pointerId: e.pointerId, slot, filter, last: [x, y], hits: new Set(), strokes: null };
      this.eraseTo(this.active, [x, y], slot.el.getBoundingClientRect());
      return;
    }
    const stroke = beginStroke(state, { id: this.o.doc.makeId(), page: slot.n, x, y, p: first.p, isPen: e.pointerType === 'pen', now: Date.now() });
    if (!stroke) return;
    this.active = { mode: 'draw', pointerId: e.pointerId, slot, filter, stroke, pred: [], dirty: true };
    this.wet.classList.toggle('multiply', stroke.kind === 'marker');
    this.loop();
  }

  private onMove(e: PointerEvent): void {
    const a = this.active;
    if (!a || e.pointerId !== a.pointerId) return;
    const samples = a.filter.take(samplesOf(e));
    const rect = a.slot.el.getBoundingClientRect();
    if (a.mode === 'draw') {
      for (const s of samples) {
        const [x, y] = this.toPage(a.slot, s, rect);
        a.stroke.pts.push(strokePoint(a.stroke, x, y, s.p));
      }
      const last = a.stroke.pts[a.stroke.pts.length - 1];
      const p = last && last.length === 3 ? last[2] : 0.5;
      a.pred = predictedOf(e).map((q) => {
        const [x, y] = this.toPage(a.slot, q, rect);
        return strokePoint(a.stroke, x, y, p);
      });
      a.dirty = true;
    } else {
      for (const s of samples) this.eraseTo(a, this.toPage(a.slot, s, rect), rect);
    }
  }

  private onUp(e: PointerEvent): void {
    if (this.active && e.pointerId === this.active.pointerId) this.finish();
  }

  /** 書いている・消している線を確定する（ペンを離したとき、捕まえていたペンを失ったときなど） */
  private finish(): void {
    const a = this.active;
    if (!a) return;
    this.active = null;
    this.stopLoop();
    let applied: Applied | null = null;
    if (a.mode === 'draw') {
      applied = this.o.doc.commit({ add: [finishStroke(a.stroke)] });
    } else {
      this.hidden.delete(a.slot.n);
      // 1回のなぞりで消えた線は、まとめて1回の操作にする（取り消しも1回で戻る）
      if (a.hits.size) applied = this.o.doc.commit({ remove: [...a.hits] });
      else this.paint(a.slot);
    }
    if (applied) {
      this.repaint(applied);
      this.o.onChange(applied);
    }
  }

  /** 画面座標 → ページ座標（pt）。拡大率はページ要素の見た目の幅から求める */
  private toPage(slot: PageSlot, s: { x: number; y: number }, rect: DOMRect): Vec {
    const k = rect.width / slot.size.w || slot.scale;
    return [(s.x - rect.left) / k, (s.y - rect.top) / k];
  }

  private eraseTo(a: Erasing, p: Vec, rect: DOMRect): void {
    a.strokes ??= this.o.doc.page(a.slot.n);
    const k = rect.width / a.slot.size.w || a.slot.scale;
    const left = a.strokes.filter((s) => !a.hits.has(s.id));
    const ids = left.length ? hitsAlong(left, a.last, p, ERASER_RADIUS_PX / k) : [];
    a.last = p;
    if (!ids.length) return;
    for (const id of ids) a.hits.add(id);
    // 消えた線はすぐ見えなくする（確定はペンを離したとき）
    this.hidden.set(a.slot.n, a.hits);
    this.paint(a.slot);
  }

  // ---------- 指（スクロールと指2本のタップ） ----------

  private onTouchStart(e: TouchEvent): void {
    if (Array.from(e.changedTouches).some(isStylus)) {
      this.tap.cancel();
      // ペンでは紙を動かさない。ただしボタンの上では止めない（クリックが起きなくなるため）
      if (!isControl(e.target)) e.preventDefault();
      return;
    }
    if (this.active) {
      this.tap.cancel();
      return;
    }
    this.tap.start(fingers(e.touches), e.timeStamp);
  }

  private onTouchMove(e: TouchEvent): void {
    // 書いている間は、手のひらなどで紙が動かないようにする
    if (this.active || Array.from(e.changedTouches).some(isStylus)) {
      e.preventDefault();
      this.tap.cancel();
      return;
    }
    this.tap.move(fingers(e.touches));
  }

  private onTouchEnd(e: TouchEvent): void {
    if (this.tap.end(fingers(e.touches).length, e.timeStamp) && !this.active) this.o.onTwoFingerTap();
  }

  private onTouchCancel(e: TouchEvent): void {
    this.tap.cancel();
    this.tap.end(fingers(e.touches).length, e.timeStamp);
  }

  // ---------- 書きかけの線 ----------

  private dpr(): number {
    return Math.min(window.devicePixelRatio || 1, 2);
  }

  private sizeWet(): void {
    const d = this.dpr();
    const w = Math.max(1, Math.round(this.wet.clientWidth * d));
    const h = Math.max(1, Math.round(this.wet.clientHeight * d));
    if (this.wet.width !== w || this.wet.height !== h) {
      this.wet.width = w;
      this.wet.height = h;
      if (this.active?.mode === 'draw') this.active.dirty = true;
    }
  }

  private loop(): void {
    if (!this.raf) this.raf = requestAnimationFrame(() => this.frame());
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.clearWet();
  }

  private clearWet(): void {
    if (!this.wctx) return;
    this.wctx.setTransform(1, 0, 0, 1, 0, 0);
    this.wctx.clearRect(0, 0, this.wet.width, this.wet.height);
  }

  private frame(): void {
    this.raf = 0;
    const a = this.active;
    if (!a || a.mode !== 'draw') return;
    const ctx = this.wctx;
    if (ctx && a.dirty) {
      a.dirty = false;
      const d = this.dpr();
      const wr = this.wet.getBoundingClientRect();
      const sr = this.o.scroller.getBoundingClientRect();
      const pr = a.slot.el.getBoundingClientRect();
      const k = pr.width / a.slot.size.w || a.slot.scale;
      this.clearWet();
      ctx.save();
      // 見えている紙の範囲（スクロールする領域とページの重なり）の外には描かない
      ctx.beginPath();
      ctx.rect(d * (sr.left - wr.left), d * (sr.top - wr.top), d * sr.width, d * sr.height);
      ctx.clip();
      ctx.setTransform(d * k, 0, 0, d * k, d * (pr.left - wr.left), d * (pr.top - wr.top));
      ctx.beginPath();
      ctx.rect(0, 0, a.slot.size.w, a.slot.size.h);
      ctx.clip();
      const s = a.pred.length ? { ...a.stroke, pts: [...a.stroke.pts, ...a.pred] } : a.stroke;
      paintStroke(ctx, s, true);
      ctx.restore();
    }
    this.raf = requestAnimationFrame(() => this.frame());
  }

  destroy(): void {
    this.active = null;
    this.stopLoop();
    this.ro.disconnect();
    for (const f of this.cleanup) f();
    this.cleanup.length = 0;
    this.wet.remove();
    for (const c of this.inks.values()) {
      c.width = c.height = 1;
      c.remove();
    }
    this.inks.clear();
  }
}
