import { expect, test as base, type Page } from '@playwright/test';
import { GitHubMock, makePdf, sha } from './github-mock';

/** E2E で共通に使う偽物の GitHub の中身と、画面の操作・確かめの道具 */

/**
 * どのテストのページでも、iPadOS 26 の Safari の IndexedDB の不具合をまねる（WebKit bug 319640、docs/spec.md 3.4）。
 * 向きが 'nextunique' / 'prevunique' のカーソルは、当てはまる記録が無いと UnknownError（Unable to open cursor）になる。
 * E2E の WebKit は直った版なので、この向きなら記録の有無にかかわらず失敗させ、アプリがこの向きを使わないことを確かめる。
 */
export const test = base.extend<{ ipadOs26Idb: void }>({
  ipadOs26Idb: [
    async ({ page }, use) => {
      await page.addInitScript(() => {
        for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype]) {
          for (const name of ['openCursor', 'openKeyCursor']) {
            const target = proto as unknown as Record<string, (this: unknown, ...args: unknown[]) => unknown>;
            const orig = target[name];
            if (!orig) continue;
            target[name] = function (this: unknown, query?: unknown, direction?: unknown) {
              if (direction === 'nextunique' || direction === 'prevunique') throw new DOMException('Unable to open cursor', 'UnknownError');
              return orig.call(this, query, direction);
            };
          }
        }
      });
      await use();
    },
    { auto: true },
  ],
});
export { expect };

export const GOOD = `github_pat_${'B1'.repeat(41)}`;
export const GOOD2 = `github_pat_${'C2'.repeat(41)}`;
export const EMPTY = `github_pat_${'D3'.repeat(41)}`;

export function mock(): GitHubMock {
  const gh = new GitHubMock();
  gh.repos = [
    {
      owner: 'alice',
      name: 'paper',
      private: false,
      defaultBranch: 'main',
      files: [
        {
          path: 'main.pdf',
          versions: [
            { commit: sha('alice-v2'), date: '2026-12-08T10:00:00Z', message: '第3章を直す', pdf: makePdf('Version 2', 2, [0.1, 0.3, 0.85]) },
            { commit: sha('alice-v1'), date: '2026-12-01T09:00:00Z', message: '初稿', pdf: makePdf('Version 1', 2, [0.1, 0.3, 0.85]) },
          ],
        },
        { path: 'fig/diagram.pdf', versions: [{ commit: sha('alice-fig'), date: '2026-11-30T09:00:00Z', message: '図', pdf: makePdf('Figure', 1) }] },
      ],
    },
    {
      owner: 'bob',
      name: 'secret',
      private: true,
      defaultBranch: 'main',
      files: [{ path: 'thesis.pdf', versions: [{ commit: sha('bob-v1'), date: '2026-12-07T12:00:00Z', message: '博論', pdf: makePdf('Thesis', 3, [0.1, 0.3, 0.85]) }] }],
    },
  ];
  gh.tokens = [
    { value: GOOD, login: 'bob', repos: ['bob/secret'] },
    { value: GOOD2, login: 'bob', repos: ['bob/secret'] },
    { value: EMPTY, login: 'bob', repos: [] },
  ];
  return gh;
}

/** 最初のページの canvas の青い点の数（PDF の四角が描けたか） */
export async function bluePixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.pdf-page canvas');
    if (!c || c.width < 10) return 0;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2]! > 150 && d[i]! < 80) n++;
    return n;
  });
}

export async function addPublicRepo(page: Page): Promise<void> {
  await page.goto('./');
  await page.getByLabel('PDF のリポジトリ').fill('https://github.com/alice/paper');
  await page.getByRole('button', { name: '確かめる' }).click();
  await expect(page.getByText('alice/paper は公開リポジトリです。鍵なしで使えます。')).toBeVisible();
  await page.getByRole('button', { name: '鍵なしで使う' }).click();
  await page.getByRole('button', { name: '使い始める' }).click();
  await expect(page.getByRole('heading', { name: 'alice/paper' })).toBeVisible();
}

export async function addPrivateRepoWithKey(page: Page): Promise<void> {
  await page.goto('./');
  await page.getByLabel('PDF のリポジトリ').fill('https://github.com/bob/secret');
  await page.getByRole('button', { name: '確かめる' }).click();
  await expect(page.getByText(/bob\/secret は非公開か/)).toBeVisible();
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByRole('heading', { name: '鍵を作る' })).toBeVisible();
  await page.getByLabel('PDF を読むための鍵').fill(GOOD);
  await page.getByRole('button', { name: '確かめて保存' }).click();
  await page.getByRole('button', { name: '使い始める' }).click();
  await expect(page.getByRole('heading', { name: 'bob/secret' })).toBeVisible();
}

/** 端末に保存した鍵の「貼った日」をずらす（期限の知らせを試すため） */
export async function ageKey(page: Page, days: number): Promise<void> {
  await page.evaluate(async (d) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('roundraft');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction('settings', 'readwrite');
    const st = tx.objectStore('settings');
    const rec = await new Promise<{ savedAt: number }>((res) => {
      const g = st.get('key.pdf');
      g.onsuccess = () => res(g.result as { savedAt: number });
    });
    rec.savedAt = Date.now() - d * 86_400_000;
    st.put(rec, 'key.pdf');
    await new Promise((res) => (tx.oncomplete = res));
    db.close();
  }, days);
}

// ---------- 手書き（ステップ2） ----------

/** 端末の IndexedDB にある線（strokes ストアの1行） */
export interface StoredStroke {
  versionId: string;
  stroke: { id: string; page: number; kind: string; color: string; size: number; pressure?: boolean; pts: number[][]; createdAt: number };
}

/** strokes か tombstones ストアの中身をすべて読む */
async function readStore<T>(page: Page, store: 'strokes' | 'tombstones'): Promise<T[]> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('roundraft');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      return await new Promise<unknown[]>((res, rej) => {
        const g = db.transaction(name).objectStore(name).getAll();
        g.onsuccess = () => res(g.result);
        g.onerror = () => rej(g.error);
      });
    } finally {
      db.close();
    }
  }, store) as Promise<T[]>;
}

export const storedStrokes = (page: Page): Promise<StoredStroke[]> => readStore<StoredStroke>(page, 'strokes');
export const storedTombstones = (page: Page): Promise<{ versionId: string; id: string }[]> => readStore(page, 'tombstones');

/** ビューアで書けるようになるのを待つ（PDF とこの版のメモを読み終えたら data-ink="ready"） */
export async function waitInk(page: Page): Promise<void> {
  await expect(page.locator('.viewer[data-ink="ready"]')).toHaveCount(1);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
}

/** n ページ目（1 始まり）の線の canvas（マーカーとペンの2枚）の、色の付いた点の数 */
export async function inkPixels(page: Page, n = 1): Promise<number> {
  return page.evaluate((i) => {
    let k = 0;
    for (const c of document.querySelectorAll<HTMLCanvasElement>(`.pdf-page[data-page="${i}"] canvas.ink`)) {
      if (c.width < 10) continue;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      for (let j = 3; j < d.length; j += 4) if (d[j]! > 0) k++;
    }
    return k;
  }, n);
}

export interface DrawOptions {
  /** 入力の種類（既定はペン） */
  type?: 'pen' | 'mouse' | 'touch';
  /** ページ（1 始まり） */
  page?: number;
  pressure?: number;
  /** 同じ pointermove をもう一度送る（iPad のアプリ内の Web 表示で起きた重複の再現。docs/spec.md 7.1） */
  twice?: boolean;
  /** ペンの番号（iPad ではペンを下ろすたびに変わる） */
  pointerId?: number;
  /** false なら、ペンを離した知らせ（pointerup）を送らない */
  up?: boolean;
  /** 書き始める要素（ページの中の CSS セレクタ。投げ縄の枠 '.selbox' や、つまみ '.selbox .handle'） */
  target?: string;
  /** 最後の点でペンを止めて待つ時間（ms。直線への整形） */
  holdMs?: number;
  /** 止めたあとに動かす点（ペンを離すまで終点が動くか） */
  thenMove?: [number, number][];
}

/**
 * 合成した PointerEvent で1本書く。
 * 座標はページの左上からの CSS px。点ごとに1フレーム待つ。
 */
export async function draw(page: Page, pts: [number, number][], opts: DrawOptions = {}): Promise<void> {
  await page.evaluate(
    async ({ pts, type, n, pressure, twice, pointerId, up, target, holdMs, thenMove }) => {
      const page = document.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`)!;
      const el = target ? page.querySelector<HTMLElement>(target)! : page;
      const r = page.getBoundingClientRect();
      const fire = (t: string, x: number, y: number, p: number): PointerEvent => {
        const ev = new PointerEvent(t, {
          pointerId,
          pointerType: type,
          isPrimary: true,
          pressure: p,
          clientX: r.left + x,
          clientY: r.top + y,
          button: t === 'pointermove' ? -1 : 0,
          buttons: t === 'pointerup' ? 0 : 1,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        el.dispatchEvent(ev);
        return ev;
      };
      const frame = () => new Promise((res) => requestAnimationFrame(() => res(null)));
      const [x0, y0] = pts[0]!;
      fire('pointerdown', x0, y0, pressure);
      for (const [x, y] of pts.slice(1)) {
        const ev = fire('pointermove', x, y, pressure);
        if (twice) el.dispatchEvent(ev);
        await frame();
      }
      if (holdMs) await new Promise((res) => setTimeout(res, holdMs));
      for (const [x, y] of thenMove) {
        fire('pointermove', x, y, pressure);
        await frame();
      }
      const [x1, y1] = thenMove.length ? thenMove[thenMove.length - 1]! : pts[pts.length - 1]!;
      if (up) fire('pointerup', x1, y1, 0);
      await frame();
    },
    {
      pts,
      type: opts.type ?? 'pen',
      n: opts.page ?? 1,
      pressure: opts.pressure ?? 0.5,
      twice: !!opts.twice,
      pointerId: opts.pointerId ?? 7,
      up: opts.up ?? true,
      target: opts.target ?? '',
      holdMs: opts.holdMs ?? 0,
      thenMove: opts.thenMove ?? [],
    },
  );
}

/** (x0, y0) から (x1, y1) へ n 点の線 */
export const line = (x0: number, y0: number, x1: number, y1: number, n = 16): [number, number][] =>
  Array.from({ length: n }, (_, i): [number, number] => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);

/** 横に波打つ線 */
export const wave = (x0: number, y0: number, n = 24): [number, number][] =>
  Array.from({ length: n }, (_, i): [number, number] => [x0 + i * 10, y0 + (i % 2 ? 12 : -12)]);

export interface Point {
  x: number;
  y: number;
}

/**
 * 合成したタッチで、指2本のピンチをする（画面座標）。from の2点から to の2点へ動かして離す。
 * PC の WebKit ではタッチのイベントを合成できないので、Chrome だけで使う（Touch に touchType を付けて Safari と同じ形にする）。
 */
export async function pinch(page: Page, from: [Point, Point], to: [Point, Point], steps = 8): Promise<void> {
  await page.evaluate(
    async ({ from, to, steps }) => {
      const target = document.querySelector<HTMLElement>('.pdf-page')!;
      const mk = (id: number, p: { x: number; y: number }): Touch => {
        const t = new Touch({ identifier: id, target, clientX: p.x, clientY: p.y });
        Object.defineProperty(t, 'touchType', { value: 'direct' });
        return t;
      };
      const send = (type: string, touches: Touch[], changed: Touch[]) =>
        target.dispatchEvent(new TouchEvent(type, { touches, changedTouches: changed, targetTouches: touches, bubbles: true, cancelable: true }));
      const lerp = (p: { x: number; y: number }, q: { x: number; y: number }, t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      const frame = () => new Promise((res) => requestAnimationFrame(() => res(null)));
      let a = mk(1, from[0]);
      let b = mk(2, from[1]);
      send('touchstart', [a], [a]);
      send('touchstart', [a, b], [b]);
      for (let i = 1; i <= steps; i++) {
        a = mk(1, lerp(from[0], to[0], i / steps));
        b = mk(2, lerp(from[1], to[1], i / steps));
        send('touchmove', [a, b], [a, b]);
        await frame();
      }
      send('touchend', [b], [a]);
      send('touchend', [], [b]);
      await frame();
    },
    { from, to, steps },
  );
}

/** 画面座標の点の下にある、1ページ目のページ座標（pt）と、1pt あたりの CSS px */
export async function pageCoord(page: Page, p: Point, n = 1): Promise<{ u: number; v: number; k: number; width: number }> {
  return page.evaluate(
    ({ p, n }) => {
      const r = document.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`)!.getBoundingClientRect();
      const k = r.width / 595;
      return { u: (p.x - r.left) / k, v: (p.y - r.top) / k, k, width: r.width };
    },
    { p, n },
  );
}
