import type { Applied, InkDocument } from '../ink/document';
import { bounds, type Box } from '../ink/geometry';
import { TwoFingerTap, type FingerPoint } from '../ink/gestures';
import { hitsAlong } from '../ink/hit';
import { pressureOf, SampleFilter, type Sample } from '../ink/input';
import { paintPage, paintStroke } from '../ink/render';
import { lassoSelect } from '../ink/select';
import { duplicateStrokes, moveTransform, scaleTransform, transformBox } from '../ink/selection';
import { HoldDetector, straightLineOf } from '../ink/snap';
import { beginShape, beginStroke, ERASER_RADIUS_PX, finishStroke, MIN_SHAPE_PX, strokePoint, toStraight, type ToolState } from '../ink/tools';
import { isIdentity, transformStroke, type Transform } from '../ink/transform';
import { isMarker, type Pt, type Stroke, type Vec } from '../ink/types';
import { placeInPage, type Anchor, type DetailRegion, type PageSlot, type PdfPages } from '../pdf/pages';
import { pinchOf, pinchScale, type Point } from '../pdf/zoom';
import { button, h } from './dom';
import { S } from './strings';

/**
 * ビューアの手書き（docs/spec.md 7）。
 * - ペン（と、確かめ用にマウス）で書く・消す・選ぶ・図形を描く。指は書かず、スクロールと拡大縮小に使う
 * - 確定した線は、ページごとに2枚の canvas に描く。PDF のすぐ上にマーカー（mix-blend-mode: multiply で下の文字を透かす）、
 *   その上にペン（色をそのまま見せる。書いている間の見た目と同じにするため）。拡大して PdfPages が細かく描き足すときは、
 *   線もその範囲だけ細かく描き足す（ページ全体の canvas からはその範囲を消して、二重に見えないようにする）
 * - 書きかけの線・投げ縄の囲み・動かしている線は、画面全体を覆う1枚の透明な canvas に毎フレーム描き直す
 * - 指2本のタップを知らせる（取り消し）。指2本のピンチで拡大縮小する
 * 点の取り込み（重複と逆戻りを捨てる）は src/ink/input.ts の SampleFilter に任せる。
 */

export interface InkViewOptions {
  doc: InkDocument;
  pages: PdfPages;
  /** スクロールする要素（ペンでは紙を動かさない、指2本のタップとピンチを見る） */
  scroller: HTMLElement;
  /** ページを並べた要素（ペンの pointer イベントを受ける） */
  container: HTMLElement;
  /** 書きかけの線の canvas を置く要素（ビューア全体） */
  host: HTMLElement;
  tools(): ToolState;
  /** 線を足した・消した・動かした（端末内に保存する） */
  onChange(applied: Applied): void;
  /** 指2本でタップした */
  onTwoFingerTap(): void;
}

interface ActiveBase {
  pointerId: number;
  slot: PageSlot;
  filter: SampleFilter;
  /** 書きかけの canvas を描き直すか */
  dirty: boolean;
}

interface Drawing extends ActiveBase {
  mode: 'draw';
  stroke: Stroke;
  /** 先読みの点（書きかけの線の先端にだけ足して描く。保存しない） */
  pred: Pt[];
  /** ペンを止めたかを見る（直線への整形） */
  hold: HoldDetector;
  /** 直線にした。ペンを離すまで終点をペンに合わせる */
  snapped: boolean;
}

interface Shaping extends ActiveBase {
  mode: 'shape';
  stroke: Stroke;
}

interface Erasing extends ActiveBase {
  mode: 'erase';
  last: Vec;
  hits: Set<string>;
  /** なぞり始めたページの線（最初に動いたときに取る） */
  strokes: Stroke[] | null;
}

interface Lassoing extends ActiveBase {
  mode: 'lasso';
  poly: Vec[];
}

interface Transforming extends ActiveBase {
  mode: 'move' | 'scale';
  start: Vec;
  t: Transform;
  strokes: Stroke[];
}

type Active = Drawing | Shaping | Erasing | Lassoing | Transforming;

interface Selection {
  slot: PageSlot;
  ids: string[];
  box: Box;
  el: HTMLElement;
}

interface Pinch {
  ids: [number, number];
  dist0: number;
  mid0: Point;
  mid: Point;
  zoom0: number;
  scale: number;
  anchor: Anchor | null;
}

type Layer = 'marker' | 'pen';
const LAYERS: readonly Layer[] = ['marker', 'pen'];

const HAS_COALESCED = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;
const HAS_PREDICTED = typeof PointerEvent !== 'undefined' && 'getPredictedEvents' in PointerEvent.prototype;
const isStylus = (t: Touch): boolean => (t as Touch & { touchType?: string }).touchType === 'stylus';
const isControl = (t: EventTarget | null): boolean => t instanceof Element && t.closest('button, a, input, select, textarea') !== null;
/** 投げ縄の囲みの色 */
const LASSO_COLOR = '#1d4ed8';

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

/** ページ要素の見た目の大きさから、1pt あたりの CSS px を求める（ピンチの途中でも正しい） */
const cssScale = (slot: PageSlot, rect: DOMRect): number => rect.width / slot.size.w || slot.scale;

export class InkView {
  private active: Active | null = null;
  private sel: Selection | null = null;
  private pinch: Pinch | null = null;
  private readonly wet: HTMLCanvasElement;
  private readonly wctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private readonly tap = new TwoFingerTap();
  /** 線の canvas（キーは「ページ番号:層」、細かい描き足しは「ページ番号:層:d」） */
  private readonly inks = new Map<string, HTMLCanvasElement>();
  /** ページごとの細かい描き足しの範囲（PdfPages の onDetail） */
  private readonly details = new Map<number, DetailRegion>();
  private readonly hidden = new Map<number, ReadonlySet<string>>();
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
    for (const slot of o.pages.slots) {
      const region = o.pages.detailOf(slot.n);
      if (region) this.details.set(slot.n, region);
      if (slot.live) this.attach(slot);
    }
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
    for (const layer of LAYERS) {
      const c = this.inks.get(`${slot.n}:${layer}`);
      if (c) c.width = c.height = 1;
    }
  }

  /** 細かく描き足す範囲が変わった（PdfPages の onDetail） */
  setDetail(slot: PageSlot, region: DetailRegion | null): void {
    if (region) this.details.set(slot.n, region);
    else this.details.delete(slot.n);
    this.paint(slot);
  }

  /** そのページの線を描き直す */
  paint(slot: PageSlot): void {
    const strokes = slot.live ? this.o.doc.page(slot.n) : [];
    const hidden = this.hidden.get(slot.n);
    const region = slot.live ? (this.details.get(slot.n) ?? null) : null;
    for (const layer of LAYERS) {
      const list = strokes.filter((s) => (layer === 'marker') === isMarker(s));
      if (slot.live) this.paintLayer(slot, layer, list, hidden, region);
      this.paintDetail(slot, layer, list, hidden, region);
    }
  }

  /** ページ全体の canvas に描く。線の無い層は canvas を小さいままにする（メモリの節約） */
  private paintLayer(slot: PageSlot, layer: Layer, strokes: Stroke[], hidden: ReadonlySet<string> | undefined, region: DetailRegion | null): void {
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
      slot.el.append(c);
      this.inks.set(key, c);
    }
    if (c.width !== slot.canvas.width || c.height !== slot.canvas.height) {
      c.width = slot.canvas.width;
      c.height = slot.canvas.height;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    paintPage(ctx, strokes, slot.px, hidden);
    if (region) {
      // 細かく描き足す範囲は、ぼやけた線が重なって見えないよう消しておく（境目に隙間ができないよう、少し内側だけ）
      const k = slot.px;
      const x0 = Math.ceil(region.x * k);
      const y0 = Math.ceil(region.y * k);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(x0, y0, Math.floor((region.x + region.w) * k) - x0, Math.floor((region.y + region.h) * k) - y0);
    }
  }

  /** 拡大したときに、見えている範囲だけを細かく描き足す */
  private paintDetail(slot: PageSlot, layer: Layer, strokes: Stroke[], hidden: ReadonlySet<string> | undefined, region: DetailRegion | null): void {
    const key = `${slot.n}:${layer}:d`;
    let c = this.inks.get(key);
    if (!region || !strokes.length) {
      if (c) {
        c.width = c.height = 1;
        c.remove();
        this.inks.delete(key);
      }
      return;
    }
    if (!c) {
      c = document.createElement('canvas');
      c.className = `ink-detail ${layer}`;
      slot.el.append(c);
      this.inks.set(key, c);
    }
    if (c.width !== region.cw || c.height !== region.ch) {
      c.width = region.cw;
      c.height = region.ch;
    }
    placeInPage(c, slot.size, region);
    const ctx = c.getContext('2d');
    if (ctx) paintPage(ctx, strokes, region.px, hidden, [region.x, region.y]);
  }

  /** 線が変わったページを描き直す（取り消し・やり直しのあとなど） */
  repaint(applied: Applied): void {
    const pages = new Set([...applied.added, ...applied.removed].map((s) => s.page));
    for (const n of pages) {
      const slot = this.o.pages.slots[n - 1];
      if (slot) this.paint(slot);
    }
  }

  /** ペンで書いている・消している・選んでいる最中か */
  get busy(): boolean {
    return this.active !== null;
  }

  // ---------- 投げ縄で選んだ線 ----------

  /** 選択を外す（道具を変えたとき、取り消し・やり直しのときなど） */
  clearSelection(): void {
    this.sel?.el.remove();
    this.sel = null;
  }

  private select(slot: PageSlot, strokes: readonly Stroke[]): void {
    this.clearSelection();
    const box = bounds(strokes);
    if (!box) return;
    const el = h(
      'div',
      { class: 'selbox' },
      h('div', { class: 'selmenu' }, button(S.ink.delete, () => this.deleteSelection(), 'sel-btn'), button(S.ink.duplicate, () => this.duplicateSelection(), 'sel-btn')),
      h('div', { class: 'handle', attrs: { 'aria-label': S.ink.scaleHandle, role: 'img' } }),
    );
    slot.el.append(el);
    this.sel = { slot, ids: strokes.map((s) => s.id), box, el };
    this.placeSelection(box);
  }

  /** 枠を置く（ページ座標の範囲を % で置くので、拡大縮小しても置き直さなくてよい） */
  private placeSelection(box: Box): void {
    const s = this.sel;
    if (!s) return;
    placeInPage(s.el, s.slot.size, { x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 });
    // ページの上の端に近いときは、削除・複製のボタンを枠の下に出す
    s.el.classList.toggle('menu-below', box.y0 * s.slot.scale < 64);
  }

  private deleteSelection(): void {
    const s = this.sel;
    if (!s || this.active) return;
    this.clearSelection();
    this.apply(this.o.doc.commit({ remove: s.ids }));
  }

  private duplicateSelection(): void {
    const s = this.sel;
    if (!s || this.active) return;
    const strokes = s.ids.map((id) => this.o.doc.strokes.get(id)).filter((x): x is Stroke => !!x);
    const applied = this.o.doc.commit({ add: duplicateStrokes(strokes, () => this.o.doc.makeId(), Date.now()) });
    this.apply(applied);
    this.select(s.slot, applied.added);
  }

  /** 操作の結果を描き直して、保存に回す */
  private apply(applied: Applied): void {
    this.repaint(applied);
    if (applied.added.length || applied.removed.length) this.o.onChange(applied);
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
    const target = e.target instanceof Element ? e.target : null;
    const pageEl = target?.closest<HTMLElement>('.pdf-page') ?? null;
    const slot = pageEl ? this.o.pages.slots[Number(pageEl.dataset.page) - 1] : undefined;
    if (!slot) return;
    e.preventDefault();
    try {
      this.o.container.setPointerCapture(e.pointerId);
    } catch {
      // 合成したイベントなど、捕まえられないときはそのまま
    }
    this.tap.cancel();
    this.endPinch(false);
    // ペンを下ろしたときの処理は軽くする（書き始めの遅れを避ける。docs/spec.md 7.1）
    const filter = new SampleFilter();
    const first = filter.take(samplesOf(e))[0] ?? { x: e.clientX, y: e.clientY, p: pressureOf(e.pointerType, e.pressure), t: e.timeStamp };
    const rect = slot.el.getBoundingClientRect();
    const [x, y] = this.toPage(slot, first, rect);
    const base = { pointerId: e.pointerId, slot, filter, dirty: true };
    const state = this.o.tools();

    if (state.tool === 'lasso') {
      const sel = this.sel;
      if (sel && sel.slot === slot && target && sel.el.contains(target)) {
        // 右下の丸は拡大縮小、枠の中は移動
        const strokes = sel.ids.map((id) => this.o.doc.strokes.get(id)).filter((s): s is Stroke => !!s);
        const mode = target.closest('.handle') ? 'scale' : 'move';
        this.active = { ...base, mode, start: [x, y], t: { ox: sel.box.x0, oy: sel.box.y0, k: 1, dx: 0, dy: 0 }, strokes };
        this.hidden.set(slot.n, new Set(sel.ids));
        this.paint(slot);
      } else {
        this.clearSelection();
        this.active = { ...base, mode: 'lasso', poly: [[x, y]] };
      }
      this.wet.classList.remove('multiply');
      this.loop();
      return;
    }
    this.clearSelection();
    if (state.tool === 'eraser') {
      const a: Erasing = { ...base, mode: 'erase', last: [x, y], hits: new Set(), strokes: null };
      this.active = a;
      this.eraseTo(a, [x, y], rect);
      return;
    }
    if (state.tool === 'shape') {
      this.active = { ...base, mode: 'shape', stroke: beginShape(state, { id: this.o.doc.makeId(), page: slot.n, x, y, now: Date.now() }) };
      this.wet.classList.remove('multiply');
      this.loop();
      return;
    }
    const stroke = beginStroke(state, { id: this.o.doc.makeId(), page: slot.n, x, y, p: first.p, isPen: e.pointerType === 'pen', now: Date.now() });
    if (!stroke) return;
    const hold = new HoldDetector();
    hold.start(first.x, first.y, first.t);
    this.active = { ...base, mode: 'draw', stroke, pred: [], hold, snapped: false };
    this.wet.classList.toggle('multiply', stroke.kind === 'marker');
    this.loop();
  }

  private onMove(e: PointerEvent): void {
    const a = this.active;
    if (!a || e.pointerId !== a.pointerId) return;
    const samples = a.filter.take(samplesOf(e));
    if (!samples.length) return;
    const rect = a.slot.el.getBoundingClientRect();
    const last = samples[samples.length - 1]!;
    switch (a.mode) {
      case 'draw': {
        for (const s of samples) {
          a.hold.move(s.x, s.y, s.t);
          const [x, y] = this.toPage(a.slot, s, rect);
          if (a.snapped) a.stroke.pts[1] = [x, y];
          else a.stroke.pts.push(strokePoint(a.stroke, x, y, s.p));
        }
        if (!a.snapped) {
          const tip = a.stroke.pts[a.stroke.pts.length - 1];
          const p = tip && tip.length === 3 ? tip[2] : 0.5;
          a.pred = predictedOf(e).map((q) => {
            const [x, y] = this.toPage(a.slot, q, rect);
            return strokePoint(a.stroke, x, y, p);
          });
        }
        break;
      }
      case 'shape':
        a.stroke.pts[1] = this.toPage(a.slot, last, rect);
        break;
      case 'erase':
        for (const s of samples) this.eraseTo(a, this.toPage(a.slot, s, rect), rect);
        return;
      case 'lasso':
        for (const s of samples) a.poly.push(this.toPage(a.slot, s, rect));
        break;
      case 'move':
      case 'scale': {
        const cur = this.toPage(a.slot, last, rect);
        const box = this.sel?.box;
        if (!box) break;
        a.t = a.mode === 'move' ? moveTransform(box, a.start, cur) : scaleTransform(box, a.start, cur);
        this.placeSelection(transformBox(box, a.t));
        break;
      }
    }
    a.dirty = true;
  }

  private onUp(e: PointerEvent): void {
    if (this.active && e.pointerId === this.active.pointerId) this.finish();
  }

  /** 書いている・消している・選んでいる操作を確定する（ペンを離したとき、捕まえていたペンを失ったときなど） */
  private finish(): void {
    const a = this.active;
    if (!a) return;
    this.active = null;
    this.stopLoop();
    switch (a.mode) {
      case 'draw':
        this.apply(this.o.doc.commit({ add: [finishStroke(a.stroke)] }));
        return;
      case 'shape': {
        const [p, q] = a.stroke.pts;
        const k = cssScale(a.slot, a.slot.el.getBoundingClientRect());
        // 画面上で短すぎるドラッグは図形にしない（指が触れただけ、など）
        if (p && q && Math.hypot(q[0] - p[0], q[1] - p[1]) * k >= MIN_SHAPE_PX) this.apply(this.o.doc.commit({ add: [finishStroke(a.stroke)] }));
        return;
      }
      case 'erase':
        this.hidden.delete(a.slot.n);
        // 1回のなぞりで消えた線は、まとめて1回の操作にする（取り消しも1回で戻る）
        if (a.hits.size) this.apply(this.o.doc.commit({ remove: [...a.hits] }));
        else this.paint(a.slot);
        return;
      case 'lasso': {
        const picked = lassoSelect(this.o.doc.page(a.slot.n), a.slot.n, a.poly);
        if (picked.length) this.select(a.slot, picked);
        return;
      }
      case 'move':
      case 'scale': {
        this.hidden.delete(a.slot.n);
        const sel = this.sel;
        if (isIdentity(a.t) || !sel) {
          this.paint(a.slot);
          if (sel) this.placeSelection(sel.box);
          return;
        }
        // 元の線を消して、新しい ID の線を足す（1回の取り消しで戻る。docs/spec.md 3.3）
        const applied = this.o.doc.transform(sel.ids, a.t);
        this.apply(applied);
        if (applied.added.length) this.select(a.slot, applied.added);
        else this.clearSelection();
        return;
      }
    }
  }

  /** 画面座標 → ページ座標（pt）。拡大率はページ要素の見た目の幅から求める */
  private toPage(slot: PageSlot, s: { x: number; y: number }, rect: DOMRect): Vec {
    const k = cssScale(slot, rect);
    return [(s.x - rect.left) / k, (s.y - rect.top) / k];
  }

  private eraseTo(a: Erasing, p: Vec, rect: DOMRect): void {
    a.strokes ??= this.o.doc.page(a.slot.n);
    const k = cssScale(a.slot, rect);
    const left = a.strokes.filter((s) => !a.hits.has(s.id));
    const ids = left.length ? hitsAlong(left, a.last, p, ERASER_RADIUS_PX / k) : [];
    a.last = p;
    if (!ids.length) return;
    for (const id of ids) a.hits.add(id);
    // 消えた線はすぐ見えなくする（確定はペンを離したとき）
    this.hidden.set(a.slot.n, a.hits);
    this.paint(a.slot);
  }

  // ---------- 指（スクロール、指2本のタップ、ピンチ） ----------

  private onTouchStart(e: TouchEvent): void {
    if (Array.from(e.changedTouches).some(isStylus)) {
      this.tap.cancel();
      this.endPinch(false);
      // ペンでは紙を動かさない。ただしボタンの上では止めない（クリックが起きなくなるため）
      if (!isControl(e.target)) e.preventDefault();
      return;
    }
    if (this.active) {
      this.tap.cancel();
      return;
    }
    const f = fingers(e.touches);
    this.tap.start(f, e.timeStamp);
    if (f.length === 2 && !this.pinch) {
      // 指2本: ブラウザのスクロールを止めて、拡大縮小と移動を自分で行う
      e.preventDefault();
      this.startPinch(f[0]!, f[1]!);
    } else if (f.length > 2) {
      this.endPinch(true);
    }
  }

  private onTouchMove(e: TouchEvent): void {
    // 書いている間は、手のひらなどで紙が動かないようにする
    if (this.active || Array.from(e.changedTouches).some(isStylus)) {
      e.preventDefault();
      this.tap.cancel();
      return;
    }
    const f = fingers(e.touches);
    this.tap.move(f);
    if (this.pinch) {
      e.preventDefault();
      this.updatePinch(f);
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    const f = fingers(e.touches);
    const tapped = this.tap.end(f.length, e.timeStamp) && !this.active;
    // 指2本のタップ（取り消し）のときは、拡大縮小しない
    if (this.pinch && f.length < 2) this.endPinch(!tapped);
    if (tapped) this.o.onTwoFingerTap();
  }

  private onTouchCancel(e: TouchEvent): void {
    this.tap.cancel();
    this.tap.end(fingers(e.touches).length, e.timeStamp);
    this.endPinch(false);
  }

  private startPinch(a: FingerPoint, b: FingerPoint): void {
    const { dist, mid } = pinchOf(a, b);
    this.pinch = { ids: [a.id, b.id], dist0: dist, mid0: mid, mid, zoom0: this.o.pages.zoom, scale: 1, anchor: this.o.pages.anchorAt(mid) };
    this.o.pages.beginPinch();
  }

  private updatePinch(f: readonly FingerPoint[]): void {
    const p = this.pinch;
    if (!p) return;
    const a = f.find((x) => x.id === p.ids[0]);
    const b = f.find((x) => x.id === p.ids[1]);
    if (!a || !b) return;
    const { dist, mid } = pinchOf(a, b);
    p.scale = pinchScale(p.zoom0, p.dist0, dist);
    p.mid = mid;
    // 指を広げた・動かしたなら、指2本のタップ（取り消し）ではない
    if (Math.abs(p.scale - 1) > 0.02 || Math.hypot(mid.x - p.mid0.x, mid.y - p.mid0.y) > 12) this.tap.cancel();
    this.o.pages.previewPinch(p.scale, p.mid0, mid);
  }

  /** ピンチを終える。apply なら拡大率と位置を確定し、そうでなければ元に戻す */
  private endPinch(apply: boolean): void {
    const p = this.pinch;
    if (!p) return;
    this.pinch = null;
    const changed = apply && (Math.abs(p.scale - 1) > 0.01 || Math.hypot(p.mid.x - p.mid0.x, p.mid.y - p.mid0.y) > 2);
    this.o.pages.endPinch(changed ? p.zoom0 * p.scale : null, p.anchor, p.mid);
  }

  // ---------- 書きかけの canvas ----------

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
      if (this.active) this.active.dirty = true;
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
    if (!a || a.mode === 'erase') return;
    const pr = a.slot.el.getBoundingClientRect();
    const k = cssScale(a.slot, pr);
    // 書いた最後にペンを止めたら、十分まっすぐな線は直線にする（docs/spec.md 7.5）
    if (a.mode === 'draw' && !a.snapped && a.hold.frame(performance.now()) && a.stroke.pts.length > 3) {
      const line = straightLineOf(a.stroke.pts, k);
      if (line) {
        a.stroke = toStraight(a.stroke, line);
        a.snapped = true;
        a.pred = [];
        a.dirty = true;
      }
    }
    const ctx = this.wctx;
    if (ctx && a.dirty) {
      a.dirty = false;
      const d = this.dpr();
      const wr = this.wet.getBoundingClientRect();
      const sr = this.o.scroller.getBoundingClientRect();
      this.clearWet();
      ctx.save();
      // 見えている紙の範囲（スクロールする領域とページの重なり）の外には描かない
      ctx.beginPath();
      ctx.rect(d * (sr.left - wr.left), d * (sr.top - wr.top), d * sr.width, d * sr.height);
      ctx.clip();
      ctx.setTransform(d * k, 0, 0, d * k, d * (pr.left - wr.left), d * (pr.top - wr.top));
      if (a.mode !== 'lasso') {
        ctx.beginPath();
        ctx.rect(0, 0, a.slot.size.w, a.slot.size.h);
        ctx.clip();
      }
      this.paintWet(ctx, a, k);
      ctx.restore();
    }
    this.raf = requestAnimationFrame(() => this.frame());
  }

  private paintWet(ctx: CanvasRenderingContext2D, a: Exclude<Active, Erasing>, k: number): void {
    switch (a.mode) {
      case 'draw':
        paintStroke(ctx, a.pred.length ? { ...a.stroke, pts: [...a.stroke.pts, ...a.pred] } : a.stroke, true);
        return;
      case 'shape':
        paintStroke(ctx, a.stroke, true);
        return;
      case 'lasso': {
        // 書きかけの囲みは点線（画面上の太さと間隔が拡大率によらないよう、pt に直す）
        ctx.setLineDash([6 / k, 5 / k]);
        ctx.lineWidth = 1.5 / k;
        ctx.strokeStyle = LASSO_COLOR;
        ctx.beginPath();
        a.poly.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
        ctx.stroke();
        ctx.setLineDash([]);
        return;
      }
      case 'move':
      case 'scale':
        // 動かしている間は、選んだ線をページの canvas から隠し、ここに変形した姿を描く
        for (const s of a.strokes) paintStroke(ctx, transformStroke(s, a.t, s.id));
        return;
    }
  }

  destroy(): void {
    this.active = null;
    this.endPinch(false);
    this.clearSelection();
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
