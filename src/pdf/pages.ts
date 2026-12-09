import type { PdfDocument, PdfPage } from './pdfjs';

/**
 * PDF のページを縦に並べて表示する（docs/spec.md 7.2、8）。
 * - 画面の近く（上下 60%）のページだけ canvas を持ち、離れたら幅と高さを 1 にして解放する（iPad の canvas の上限対策）
 * - canvas は 1 枚およそ 600 万ピクセルまで、devicePixelRatio は 2 まで
 * - 描画は canvasContext を渡してメインスレッドで行う（pdf.js 6 の別スレッド描画は Safari で未確認のため）
 * ステップ2で、各ページに線の canvas を重ねる（onAttach / onRelease を使う）。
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

export interface PagesOptions {
  maxPixels?: number;
  maxDpr?: number;
  /** ページの幅の上限（CSS px） */
  maxWidth?: number;
  onAttach?: (slot: PageSlot) => void;
  onRelease?: (slot: PageSlot) => void;
  onError?: (slot: PageSlot, e: unknown) => void;
}

const isCancel = (e: unknown): boolean => typeof e === 'object' && e !== null && /Cancel/i.test(String((e as { name?: unknown }).name ?? ''));

/** すべてのページの大きさ（scale 1）を取る */
export async function pageSizes(doc: PdfDocument): Promise<PageSize[]> {
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
  return pages.map((p) => {
    const v = p.getViewport({ scale: 1 });
    return { w: v.width, h: v.height };
  });
}

export class PdfPages {
  readonly slots: PageSlot[];
  private readonly io: IntersectionObserver;
  private readonly ro: ResizeObserver;
  private readonly tasks = new Map<number, { cancel(): void }>();
  private readonly maxPixels: number;
  private readonly maxDpr: number;
  private readonly maxWidth: number;
  private layoutWidth = 0;
  private destroyed = false;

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
  }

  private dpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxDpr);
  }

  /** 幅に合わせて並べ直す。表示中のページは描き直す */
  layout(): void {
    this.layoutWidth = this.scroller.clientWidth;
    const avail = Math.max(240, Math.min(this.layoutWidth - 24, this.maxWidth));
    for (const s of this.slots) {
      s.scale = avail / s.size.w;
      s.el.style.width = `${Math.round(s.size.w * s.scale)}px`;
      s.el.style.height = `${Math.round(s.size.h * s.scale)}px`;
      if (s.live) {
        this.release(s);
        if (s.visible) void this.attach(s);
      }
    }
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
    if (!s.live) return;
    s.live = false;
    s.canvas.width = s.canvas.height = 1;
    this.opts.onRelease?.(s);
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
    this.io.disconnect();
    this.ro.disconnect();
    for (const s of this.slots) this.release(s);
    this.container.replaceChildren();
  }
}
