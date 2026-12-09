import { expect, test, type Page } from '@playwright/test';
import { addPublicRepo, draw, line, mock, pageCoord, pinch, storedStrokes, waitInk, wave, type StoredStroke } from './fixtures';

/**
 * ステップ3の完了の基準（docs/spec.md 0）:
 * - 投げ縄で囲んだ線を移動・拡大縮小・削除・複製でき、どれも1回の取り消しで戻る
 * - 0.5 秒止めると直線になり、ペンを離すまで終点を動かせる
 * - 四角・円・矢印をドラッグで描ける
 * - ズームしても線がずれず、ぼやけない
 */

const PAGE_W = 595;

async function openLatest(page: Page): Promise<void> {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);
  await page.locator('.row-link').first().click();
  await waitInk(page);
}

const count = async (page: Page): Promise<number> => (await storedStrokes(page)).length;

/** 1pt あたりの CSS px（1ページ目） */
const scaleOf = async (page: Page): Promise<number> => (await page.locator('.pdf-page').first().boundingBox())!.width / PAGE_W;

/** 要素の中心の、1ページ目の左上からの位置（CSS px） */
async function centerInPage(page: Page, selector: string): Promise<[number, number]> {
  const b = (await page.locator(selector).boundingBox())!;
  const p = (await page.locator('.pdf-page').first().boundingBox())!;
  return [b.x + b.width / 2 - p.x, b.y + b.height / 2 - p.y];
}

const byId = (rows: StoredStroke[], id: string) => rows.find((r) => r.stroke.id === id)?.stroke;

test('投げ縄で囲んだ線を動かす・拡大縮小する・複製する・削除する。どれも1回の取り消しで戻る', async ({ page }) => {
  await openLatest(page);
  await draw(page, wave(80, 200));
  await draw(page, line(80, 420, 400, 420));
  await expect.poll(() => count(page)).toBe(2);
  const k = await scaleOf(page);
  const first = await storedStrokes(page);
  const lower = first.find((r) => r.stroke.pts[0]![1]! > 250 / k)!.stroke;
  const upper = first.find((r) => r.stroke.id !== lower.id)!.stroke;

  // 囲むと、上の線だけが選ばれて枠が出る
  await page.getByRole('button', { name: '投げ縄' }).click();
  await draw(page, [[60, 160], [340, 160], [340, 240], [60, 240], [60, 165]]);
  await expect(page.locator('.selbox')).toBeVisible();

  // 移動: 枠の中をなぞる。元の線は消え、ずらした線が新しい ID で入る
  const [cx, cy] = await centerInPage(page, '.selbox');
  await draw(page, line(cx, cy, cx + 40, cy + 60, 6), { target: '.selbox' });
  await expect.poll(async () => byId(await storedStrokes(page), upper.id)).toBeUndefined();
  let rows = await storedStrokes(page);
  expect(rows).toHaveLength(2);
  const moved = rows.find((r) => r.stroke.id !== lower.id)!.stroke;
  expect(moved.pts[0]![0]! - upper.pts[0]![0]!).toBeCloseTo(40 / k, 0);
  expect(moved.pts[0]![1]! - upper.pts[0]![1]!).toBeCloseTo(60 / k, 0);
  expect(byId(rows, lower.id)).toBeDefined();

  // 1回の取り消しで元の位置に戻る（中身は同じで、ID は新しい）
  await page.getByRole('button', { name: '取り消し' }).click();
  await expect.poll(async () => byId(await storedStrokes(page), moved.id)).toBeUndefined();
  rows = await storedStrokes(page);
  const back = rows.find((r) => r.stroke.id !== lower.id)!.stroke;
  expect(back.pts).toEqual(upper.pts);
  expect(back.id).not.toBe(upper.id);
  await expect(page.locator('.selbox')).toHaveCount(0);

  // 拡大縮小: 選び直して、右下の丸を外へ引く。線の太さも同じ倍率になる
  await draw(page, [[60, 160], [340, 160], [340, 240], [60, 240], [60, 165]]);
  await expect(page.locator('.selbox')).toBeVisible();
  const [hx, hy] = await centerInPage(page, '.selbox .handle');
  await draw(page, line(hx, hy, hx + 80, hy + 20, 6), { target: '.selbox .handle' });
  await expect.poll(async () => byId(await storedStrokes(page), back.id)).toBeUndefined();
  rows = await storedStrokes(page);
  const big = rows.find((r) => r.stroke.id !== lower.id)!.stroke;
  expect(big.size).toBeGreaterThan(back.size * 1.1);
  // 基準点（範囲の左上）からの距離が、太さと同じ倍率で伸びる
  const ratio = big.size / back.size;
  const spanBefore = back.pts[back.pts.length - 1]![0]! - back.pts[0]![0]!;
  const spanAfter = big.pts[big.pts.length - 1]![0]! - big.pts[0]![0]!;
  expect(spanAfter / spanBefore).toBeCloseTo(ratio, 1);

  // 取り消すと大きさも戻る
  await page.getByRole('button', { name: '取り消し' }).click();
  await expect.poll(async () => (await storedStrokes(page)).find((r) => r.stroke.id !== lower.id)!.stroke.size).toBeCloseTo(back.size, 2);

  // 複製: 14pt ずらした線が増える。取り消すと消える
  await draw(page, [[60, 160], [340, 160], [340, 240], [60, 240], [60, 165]]);
  await expect(page.locator('.selbox')).toBeVisible();
  const original = (await storedStrokes(page)).find((r) => r.stroke.id !== lower.id)!.stroke;
  await page.locator('.selbox').getByRole('button', { name: '複製' }).click();
  await expect.poll(() => count(page)).toBe(3);
  rows = await storedStrokes(page);
  const copy = rows.find((r) => r.stroke.id !== lower.id && r.stroke.id !== original.id)!.stroke;
  expect(copy.pts[0]![0]! - original.pts[0]![0]!).toBeCloseTo(14, 1);
  expect(copy.pts[0]![1]! - original.pts[0]![1]!).toBeCloseTo(14, 1);

  // 削除: 選んでいるのは複製。消すと2本に戻り、取り消すとまた3本
  await page.locator('.selbox').getByRole('button', { name: '削除' }).click();
  await expect.poll(() => count(page)).toBe(2);
  await page.getByRole('button', { name: '取り消し' }).click();
  await expect.poll(() => count(page)).toBe(3);

  // 道具を変えると選択が外れる
  await draw(page, [[60, 160], [340, 160], [340, 240], [60, 240], [60, 165]]);
  await expect(page.locator('.selbox')).toBeVisible();
  await page.getByRole('button', { name: '黒のペン' }).click();
  await expect(page.locator('.selbox')).toHaveCount(0);
});

test('線の最後でペンを止めると直線になり、離すまで終点が動く。マーカーも直線になる', async ({ page }) => {
  await openLatest(page);
  const k = await scaleOf(page);
  const almost = (y: number): [number, number][] => Array.from({ length: 20 }, (_, i): [number, number] => [100 + i * 12, y + (i % 3)]);

  // 止めたあと、終点を動かしてから離す（0.5 秒で直線になる。PC の WebKit は描画が遅く、処理落ちの間は止めたと数えないので、長めに待つ）
  await draw(page, almost(300), { holdMs: 1200, thenMove: [[400, 330], [420, 340]] });
  await expect.poll(() => count(page)).toBe(1);
  let s = (await storedStrokes(page))[0]!.stroke;
  expect(s.kind).toBe('line');
  expect(s.pts).toHaveLength(2);
  expect(s.pts[0]![0]!).toBeCloseTo(100 / k, 0);
  expect(s.pts[0]![1]!).toBeCloseTo(300 / k, 0);
  expect(s.pts[1]![0]!).toBeCloseTo(420 / k, 0);
  expect(s.pts[1]![1]!).toBeCloseTo(340 / k, 0);
  // 筆圧ありのペンは 0.85 倍の太さ
  expect(s.size).toBeCloseTo(1.7, 2);

  // 止めなければ、ほぼまっすぐでも手書きのまま
  await draw(page, almost(450));
  // 曲がった線（弧）は、止めても直線にしない（小さな波くらいなら直線とみなす。ずれが長さの 12% まで）
  const arc = Array.from({ length: 20 }, (_, i): [number, number] => [100 + i * 12, 560 - Math.sin((i / 19) * Math.PI) * 60]);
  await draw(page, arc, { holdMs: 1200 });
  await expect.poll(() => count(page)).toBe(3);
  const kinds = (await storedStrokes(page)).map((r) => r.stroke.kind).sort();
  expect(kinds).toEqual(['ink', 'ink', 'line']);

  // マーカーも直線になる
  await page.getByRole('button', { name: 'マーカー' }).click();
  await draw(page, almost(650), { holdMs: 1200 });
  await expect.poll(() => count(page)).toBe(4);
  s = (await storedStrokes(page)).find((r) => r.stroke.kind === 'mline')!.stroke;
  expect(s).toMatchObject({ kind: 'mline', size: 12, color: '#ffd60a' });
});

test('図形: 四角・円・矢印をドラッグで描く。短いドラッグは描かない', async ({ page }) => {
  await openLatest(page);
  const k = await scaleOf(page);
  await page.getByRole('button', { name: '青のペン' }).click();
  await page.getByRole('button', { name: '図形 四角' }).click();
  await draw(page, line(100, 300, 300, 420, 6));
  await expect.poll(() => count(page)).toBe(1);
  const rect = (await storedStrokes(page))[0]!.stroke;
  expect(rect).toMatchObject({ kind: 'rect', color: '#1d4ed8', size: 2 });
  expect(rect.pts[0]![0]!).toBeCloseTo(100 / k, 0);
  expect(rect.pts[1]![1]!).toBeCloseTo(420 / k, 0);

  // もう一度押すと円、さらに押すと矢印
  await page.getByRole('button', { name: '図形 四角' }).click();
  await expect(page.getByRole('button', { name: '図形 円' })).toBeVisible();
  await draw(page, line(350, 300, 500, 420, 6));
  await page.getByRole('button', { name: '図形 円' }).click();
  await expect(page.getByRole('button', { name: '図形 矢印' })).toBeVisible();
  await draw(page, line(100, 500, 400, 560, 6));
  await expect.poll(() => count(page)).toBe(3);
  expect((await storedStrokes(page)).map((r) => r.stroke.kind).sort()).toEqual(['arrow', 'ellipse', 'rect']);

  // 画面上で 4px 未満のドラッグは描かない
  await draw(page, [[600, 600], [602, 601]]);
  await page.waitForTimeout(150);
  expect(await count(page)).toBe(3);

  // 次に開いたときも、図形の道具と形を覚えている
  await page.reload();
  await waitInk(page);
  await expect(page.getByRole('button', { name: '図形 矢印' })).toHaveAttribute('aria-pressed', 'true');
});

test('指2本で拡大縮小できる。指の下の点がずれず、線は拡大すると細かく描き足される', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName === 'webkit', 'PC の WebKit ではタッチのイベントを合成できない');
  const ctx = await browser.newContext({ baseURL, serviceWorkers: 'block', hasTouch: true, viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await openLatest(page);
  await draw(page, wave(80, 520));
  await expect.poll(() => count(page)).toBe(1);

  // 指の間を 200px から 400px に広げる（2倍）。指の中点の下にあった点は、同じ場所に残る
  const mid = { x: 410, y: 600 };
  const before = await pageCoord(page, mid);
  await pinch(page, [{ x: 310, y: 600 }, { x: 510, y: 600 }], [{ x: 210, y: 600 }, { x: 610, y: 600 }]);
  await expect.poll(async () => (await pageCoord(page, mid)).width / before.width).toBeCloseTo(2, 1);
  const after = await pageCoord(page, mid);
  expect(Math.abs(after.u - before.u)).toBeLessThan(1.5);
  expect(Math.abs(after.v - before.v)).toBeLessThan(1.5);

  // 拡大すると、見えている部分を画面の解像度で描き足す（PDF も線も、ぼやけない）
  await expect(page.locator('.pdf-page canvas.pdf-detail')).toHaveCount(1);
  await expect(page.locator('.pdf-page canvas.ink-detail.pen')).toHaveCount(1);
  const density = await page.evaluate(() =>
    ['canvas.pdf-detail', 'canvas.ink-detail.pen'].map((sel) => {
      const c = document.querySelector<HTMLCanvasElement>(sel)!;
      return c.width / c.getBoundingClientRect().width;
    }),
  );
  for (const d of density) expect(d).toBeCloseTo(2, 1);

  // 拡大したまま書いても、線はページ座標で入る（拡大率によらない）
  const p = await pageCoord(page, { x: 300, y: 700 });
  await draw(page, line(p.u * p.k, p.v * p.k, p.u * p.k + 120, p.v * p.k, 8));
  await expect.poll(() => count(page)).toBe(2);
  const newest = (await storedStrokes(page)).sort((a, b) => b.stroke.createdAt - a.stroke.createdAt)[0]!.stroke;
  expect(newest.pts[0]![0]!).toBeCloseTo(p.u, 0);
  expect(newest.pts[0]![1]!).toBeCloseTo(p.v, 0);
  expect(newest.pts[newest.pts.length - 1]![0]! - newest.pts[0]![0]!).toBeCloseTo(120 / p.k, 0);

  // 縮めて元に戻すと、描き足しは要らなくなる
  await pinch(page, [{ x: 210, y: 600 }, { x: 610, y: 600 }], [{ x: 310, y: 600 }, { x: 510, y: 600 }]);
  await expect.poll(async () => (await pageCoord(page, mid)).width / before.width).toBeCloseTo(1, 1);
  await expect(page.locator('.pdf-page canvas.pdf-detail')).toHaveCount(0);
  await expect(page.locator('.pdf-page canvas.ink-detail')).toHaveCount(0);
  await ctx.close();
});
