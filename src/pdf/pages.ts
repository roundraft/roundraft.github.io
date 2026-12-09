import type { PdfDocument, PdfPage } from './pdfjs';
import { clampZoom, needsDetail, visiblePart, type Point } from './zoom';

/**
 * PDF のページを縦に並べて表示する（docs/spec.md 7.2、7.7、8）。
 * - 画面の近く（上下 60%）のページだけ canvas を持ち、離れたら幅と高さを 1 にして解放する（iPad の canvas の上限対策）
 * - canvas は 1 枚およそ 600 万ピクセルまで、devicePixelRatio は 2 まで
 * - 描画は canvasContext を渡してメインスレッドで行う（pdf.js 6 の別スレッド描画は Safari で未確認のため）
 * - 拡大縮小: ピンチの間は CSS の transform で拡大して見せ、指を離したら拡大率を確定して並べ直す
 * - 拡大してページ全体の canvas の解像度が画面に足りないときは、見えている部分だけを細かく描き足す（detail）
 * 線の canvas は src/ui/ink-view.ts が重ねる（onAttach / onRelease / onDetail）。
 */

export interface PageSize {
  /** pdf.js の scale 1 のビューポートの幅・高さ（pt、ページの回転を含む） */
  w: number;
  h: number;
}

export interface PageSlot {
  /** 1 始まりのページ番号 */
  n: number;
  size: PageSize;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement;
  /** 1pt あたりの CSS px */
  scale: number;
  /** 1pt あたりの canvas のピクセル数 */
  px: number;
  /** canvas を持っているか */
  live: boolean;
  visible: boolean;
}

/** 細かく描き足す範囲（ページ座標 pt）と、その canvas の大きさ */
export interface DetailRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1pt あたりの canvas のピクセル数 */
  px: number;
  /** canvas の幅と高さ（ピクセル） */
  cw: number;
  ch: number;
}

/** ピンチを始めた点のページ座標（指を離したあと、同じ点が指の下に来るようにする） */
export interface Anchor {
  n: number;
  u: number;
  v: number;
}

export interface PagesOptions {
  maxPixels?: number;
  maxDpr?: number;
  /** 拡大率 1 のときのページの幅の上限（CSS px） */
  maxWidth?: number;
  onAttach?: (slot: PageSlot) => void;
  onRelease?: (slot: PageSlot) => void;
  /** 細かく描き足す範囲が変わった（null は描き足しをやめた） */
  onDetail?: (slot: PageSlot, region: DetailRegion | null) => void;
  onError?: (slot: PageSlot, e: unknown) => void;
}

interface Detail {
  canvas: HTMLCanvasElement;
  region: DetailRegion;
  task: { cancel(): void } | null;
}

const isCancel = (e: unknown): boolean => typeof e === 'object' && e !== null && /Cancel/i.test(String((e as { name?: unknown }).name ?? ''));

/** 描き足しの canvas の上限（ピクセル） */
const DETAIL_MAX_PIXELS = 8_000_000;
/** スクロールが止まってから描き足すまでの待ち時間 */
const DETAIL_DELAY_MS = 150;

/** すべてのページの大きさ（scale 1）を取る */
export async function pageSizes(doc: PdfDocument): Promise<PageSize[]> {
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  return pages.map((p) => {
    const v = p.getViewport({ scale: 1 });
    return { w: v.width, h: v.height };
  });
}

/** ページ座標の範囲を、ページ要素に対する % の位置と大きさにする（拡大率が変わっても置き直さなくてよい） */
export function placeInPage(el: HTMLElement, size: PageSize, r: { x: number; y: number; w: number; h: number }): void {
  el.style.left = `${(r.x / size.w) * 100}%`;
  el.style.top = `${(r.y / size.h) * 100}%`;
  el.style.width = `${(r.w / size.w) * 100}%`;
  el.style.height = `${(r.h / size.h) * 100}%`;
}

export class PdfPages {
  readonly slots: PageSlot[];
  private readonly io: IntersectionObserver;
  private readonly ro: ResizeObserver;
  private readonly tasks = new Map<number, { cancel(): void }>();
  private readonly details = new Map<number, Detail>();
  private readonly maxPixels: number;
  private readonly maxDpr: number;
  private readonly maxWidth: number;
  private layoutWidth = 0;
  private destroyed = false;
  private zoomLevel = 1;
  private pinching: { rect: DOMRect } | null = null;
  private detailTimer = 0;
  private readonly onScroll = (): void => this.scheduleDetail();

  constructor(
    private readonly doc: PdfDocument,
    private readonly scroller: HTMLElement,
    private readonly container: HTMLElement,
    sizes: readonly PageSize[],
    private readonly opts: PagesOptions = {},
  ) {
    this.maxPixels = opts.maxPixels ?? 6_000_000;
    this.maxDpr = opts.maxDpr ?? 2;
    this.maxWidth = opts.maxWidth ?? 1100;
    this.slots = sizes.map((size, i) => {
      const el = document.createElement('div');
      el.className = 'pdf-page';
      el.dataset.page = String(i + 1);
      const canvas = document.createElement('canvas');
      canvas.className = 'pdf';
      canvas.width = canvas.height = 1;
      el.append(canvas);
      container.append(el);
      return { n: i + 1, size, el, canvas, scale: 1, px: 1, live: false, visible: false };
    });
    this.io = new IntersectionObserver((entries) => this.onIntersect(entries), { root: scroller, rootMargin: '60% 0px' });
    this.layout();
    for (const s of this.slots) this.io.observe(s.el);
    let raf = 0;
    this.ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (Math.abs(this.scroller.clientWidth - this.layoutWidth) > 1) this.layout();
      });
    });
    this.ro.observe(scroller);
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
  }

  private dpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxDpr);
  }

  /** 今の拡大率（幅に合わせた大きさが 1） */
  get zoom(): number {
    return this.zoomLevel;
  }

  /** 幅に合わせて並べ直す。表示中のページは描き直す */
  layout(): void {
    this.layoutWidth = this.scroller.clientWidth;
    const fit = Math.max(240, Math.min(this.layoutWidth - 24, this.maxWidth));
    const avail = fit * this.zoomLevel;
    for (const s of this.slots) {
      s.scale = avail / s.size.w;
      s.el.style.width = `${Math.round(s.size.w * s.scale)}px`;
      s.el.style.height = `${Math.round(s.size.h * s.scale)}px`;
      if (s.live) {
        this.release(s);
        if (s.visible) void this.attach(s);
      }
    }
    this.scheduleDetail();
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const en of entries) {
      const n = Number((en.target as HTMLElement).dataset.page);
      const s = this.slots[n - 1];
      if (!s) continue;
      s.visible = en.isIntersecting;
      if (s.visible) void this.attach(s);
      else this.release(s);
    }
  }

  /** canvas の大きさ（ピクセル）を決める。上限を超えたら縮める */
  private canvasSize(s: PageSlot): { w: number; h: number } {
    let w = Math.round(s.size.w * s.scale * this.dpr());
    let h = Math.round(s.size.h * s.scale * this.dpr());
    if (w * h > this.maxPixels) {
      const k = Math.sqrt(this.maxPixels / (w * h));
      w = Math.floor(w * k);
      h = Math.floor(h * k);
    }
    return { w, h };
  }

  private async attach(s: PageSlot): Promise<void> {
    if (s.live || this.destroyed) return;
    const { w, h } = this.canvasSize(s);
    s.canvas.width = w;
    s.canvas.height = h;
    s.px = w / s.size.w;
    s.live = true;
    s.el.querySelector('.page-error')?.remove();
    this.opts.onAttach?.(s);
    this.scheduleDetail();
    let page: PdfPage;
    try {
      page = await this.doc.getPage(s.n);
    } catch (e) {
      this.opts.onError?.(s, e);
      return;
    }
    if (!s.live || this.destroyed) return;
    const ctx = s.canvas.getContext('2d');
    if (!ctx) return;
    const task = page.render({ canvas: null, canvasContext: ctx, viewport: page.getViewport({ scale: s.px }) });
    this.tasks.set(s.n, task);
    try {
      await task.promise;
    } catch (e) {
      if (!isCancel(e)) this.opts.onError?.(s, e);
    } finally {
      if (this.tasks.get(s.n) === task) this.tasks.delete(s.n);
    }
  }

  private release(s: PageSlot): void {
    this.tasks.get(s.n)?.cancel();
    this.tasks.delete(s.n);
    this.dropDetail(s);
    if (!s.live) return;
    s.live = false;
    s.canvas.width = s.canvas.height = 1;
    this.opts.onRelease?.(s);
  }

  // ---------- 拡大したときの細かい描き足し ----------

  /** スクロールや拡大が落ち着いてから描き足す */
  scheduleDetail(): void {
    if (this.destroyed) return;
    clearTimeout(this.detailTimer);
    this.detailTimer = window.setTimeout(() => this.updateDetails(), DETAIL_DELAY_MS);
  }

  /** 細かく描き足している範囲（無ければ null） */
  detailOf(n: number): DetailRegion | null {
    return this.details.get(n)?.region ?? null;
  }

  private updateDetails(): void {
    if (this.destroyed || this.pinching) return;
    const view = this.scroller.getBoundingClientRect();
    const d = this.dpr();
    for (const s of this.slots) {
      if (!s.live || !s.visible) {
        this.dropDetail(s);
        continue;
      }
      const r = s.el.getBoundingClientRect();
      const css = r.width / s.size.w;
      const part = visiblePart(r, view);
      if (!part || !(css > 0) || !needsDetail(s.px / css, d)) {
        this.dropDetail(s);
        continue;
      }
      let px = css * d;
      let cw = Math.round(part.width * d);
      let ch = Math.round(part.height * d);
      if (cw * ch > DETAIL_MAX_PIXELS) {
        const k = Math.sqrt(DETAIL_MAX_PIXELS / (cw * ch));
        px *= k;
        cw = Math.floor(cw * k);
        ch = Math.floor(ch * k);
      }
      const region: DetailRegion = { x: part.left / css, y: part.top / css, w: part.width / css, h: part.height / css, px, cw, ch };
      const cur = this.details.get(s.n)?.region;
      if (cur && Math.abs(cur.px - px) < px * 0.01 && covers(cur, region)) continue;
      void this.renderDetail(s, region);
    }
  }

  private async renderDetail(s: PageSlot, region: DetailRegion): Promise<void> {
    let det = this.details.get(s.n);
    det?.task?.cancel();
    if (!det) {
      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-detail';
      s.el.append(canvas);
      det = { canvas, region, task: null };
      this.details.set(s.n, det);
    }
    det.region = region;
    det.canvas.width = region.cw;
    det.canvas.height = region.ch;
    placeInPage(det.canvas, s.size, region);
    this.opts.onDetail?.(s, region);
    let page: PdfPage;
    try {
      page = await this.doc.getPage(s.n);
    } catch {
      return;
    }
    if (this.details.get(s.n) !== det || det.region !== region || this.destroyed) return;
    const ctx = det.canvas.getContext('2d');
    if (!ctx) return;
    // ページ全体を region.px の倍率で描くときの、見えている部分だけを canvas に描く（左上を region の左上に合わせる）
    const task = page.render({
      canvas: null,
      canvasContext: ctx,
      viewport: page.getViewport({ scale: region.px }),
      transform: [1, 0, 0, 1, -region.x * region.px, -region.y * region.px],
    });
    det.task = task;
    try {
      await task.promise;
    } catch (e) {
      if (!isCancel(e)) this.dropDetail(s);
    } finally {
      if (det.task === task) det.task = null;
    }
  }

  private dropDetail(s: PageSlot): void {
    const det = this.details.get(s.n);
    if (!det) return;
    det.task?.cancel();
    det.canvas.width = det.canvas.height = 1;
    det.canvas.remove();
    this.details.delete(s.n);
    this.opts.onDetail?.(s, null);
  }

  // ---------- 拡大縮小 ----------

  /** 画面上の点の下にあるページと、そのページ座標（ページの間なら近いほうのページ） */
  anchorAt(p: Point): Anchor | null {
    let best: Anchor | null = null;
    let bestD = Infinity;
    for (const s of this.slots) {
      const r = s.el.getBoundingClientRect();
      const d = p.y < r.top ? r.top - p.y : p.y > r.bottom ? p.y - r.bottom : 0;
      if (d < bestD) {
        const k = r.width / s.size.w || s.scale;
        bestD = d;
        best = { n: s.n, u: (p.x - r.left) / k, v: (p.y - r.top) / k };
      }
      if (d === 0) break;
    }
    return best;
  }

  /** ピンチを始める（CSS の transform で拡大して見せる間は、描き足しを止める） */
  beginPinch(): void {
    clearTimeout(this.detailTimer);
    this.pinching = { rect: this.container.getBoundingClientRect() };
    this.container.style.willChange = 'transform';
  }

  /** ピンチの途中: from（始めた中点）にあった点が to（今の中点）に来るよう、scale 倍に拡大して見せる */
  previewPinch(scale: number, from: Point, to: Point): void {
    const p = this.pinching;
    if (!p) return;
    this.container.style.transformOrigin = `${from.x - p.rect.left}px ${from.y - p.rect.top}px`;
    this.container.style.transform = `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(${scale})`;
  }

  /**
   * ピンチを終える。zoom を確定して並べ直し、anchor の点が画面の to に来るようスクロールする。
   * zoom が null なら元に戻すだけ。
   */
  endPinch(zoom: number | null, anchor: Anchor | null, to: Point): void {
    if (!this.pinching) return;
    this.pinching = null;
    this.container.style.transform = '';
    this.container.style.transformOrigin = '';
    this.container.style.willChange = '';
    if (zoom !== null) this.setZoom(zoom, anchor, to);
    else this.scheduleDetail();
  }

  /** 拡大率を変える。anchor を渡すと、そのページ座標が画面の to に来るようスクロールする */
  setZoom(zoom: number, anchor: Anchor | null = null, to: Point | null = null): void {
    this.zoomLevel = clampZoom(zoom);
    this.layout();
    if (anchor && to) {
      const s = this.slots[anchor.n - 1];
      if (s) {
        const r = s.el.getBoundingClientRect();
        const k = r.width / s.size.w || s.scale;
        this.scroller.scrollLeft += r.left + anchor.u * k - to.x;
        this.scroller.scrollTop += r.top + anchor.v * k - to.y;
      }
    }
    this.scheduleDetail();
  }

  /** いちばん画面の中央に近いページ（1 始まり） */
  currentPage(): number {
    const mid = this.scroller.scrollTop + this.scroller.clientHeight / 2;
    let best = 1;
    let bestD = Infinity;
    for (const s of this.slots) {
      const top = s.el.offsetTop;
      const d = Math.abs(top + s.el.offsetHeight / 2 - mid);
      if (d < bestD) {
        bestD = d;
        best = s.n;
      }
    }
    return best;
  }

  destroy(): void {
    this.destroyed = true;
    clearTimeout(this.detailTimer);
    this.scroller.removeEventListener('scroll', this.onScroll);
    this.io.disconnect();
    this.ro.disconnect();
    for (const s of this.slots) this.release(s);
    this.container.replaceChildren();
  }
}

/** a の範囲が b を含むか（少しはみ出すくらいは許す） */
function covers(a: DetailRegion, b: DetailRegion): boolean {
  const eps = 0.5;
  return a.x <= b.x + eps && a.y <= b.y + eps && a.x + a.w >= b.x + b.w - eps && a.y + a.h >= b.y + b.h - eps;
}
