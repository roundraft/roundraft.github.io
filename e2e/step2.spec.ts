import type { Page } from '@playwright/test';
import { addPublicRepo, draw, expect, inkPixels, line, mock, storedStrokes, storedTombstones, test, waitInk, wave } from './fixtures';
import { sha } from './github-mock';

/**
 * ステップ2の完了の基準（docs/spec.md 0）:
 * - 書いた線がアプリを閉じても残る
 * - 版を切り替えるとメモが切り替わる
 * - 書く・消す・取り消すが通る
 * あわせて、iPad で見つかった「同じ pointermove が2回届くと余計な線が出る」不具合（docs/spec.md 7.1）が起きないことを確かめる。
 */

const V2 = sha('alice-v2');
const V1 = sha('alice-v1');

/** 公開リポを登録し、main.pdf の最新版（V2）を開く */
async function openLatest(page: Page): Promise<void> {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);
  await page.locator('.row-link').first().click();
  await waitInk(page);
}

const count = async (page: Page, commit?: string): Promise<number> =>
  (await storedStrokes(page)).filter((r) => !commit || r.versionId.endsWith(`@${commit}`)).length;

test('ペンで書いた線は端末に保存され、開き直しても残る。指では書けない', async ({ page }) => {
  await openLatest(page);
  await expect(page.getByRole('button', { name: '取り消し' })).toBeDisabled();

  await draw(page, wave(80, 200), { pressure: 0.6 });
  await expect.poll(() => count(page)).toBe(1);
  expect(await inkPixels(page)).toBeGreaterThan(300);
  await expect(page.getByRole('button', { name: '取り消し' })).toBeEnabled();

  const [row] = await storedStrokes(page);
  expect(row!.versionId).toBe(`alice/paper:main.pdf@${V2}`);
  expect(row!.stroke).toMatchObject({ page: 1, kind: 'ink', color: '#1b1b1f', size: 2, pressure: true });
  expect(row!.stroke.pts).toHaveLength(24);
  // 座標はページ座標（pt）で、小数第2位まで
  for (const p of row!.stroke.pts) {
    expect(p).toHaveLength(3);
    for (const v of p) expect(Math.round(v * 100) / 100).toBe(v);
  }

  // 指では書かない（スクロールに使う）
  await draw(page, wave(80, 400), { type: 'touch' });
  await page.waitForTimeout(150);
  expect(await count(page)).toBe(1);

  // アプリを開き直しても残る（前回の画面がそのまま開く）
  await page.reload();
  await waitInk(page);
  await expect.poll(() => inkPixels(page)).toBeGreaterThan(300);
  expect(await count(page)).toBe(1);
});

test('消しゴムでなぞった線が消え、取り消し・やり直しで戻せる。どれも端末に保存される', async ({ page }) => {
  await openLatest(page);
  await draw(page, line(100, 200, 400, 200));
  await draw(page, line(100, 320, 400, 320));
  await expect.poll(() => count(page)).toBe(2);
  const before = await storedStrokes(page);
  const upper = before.find((r) => r.stroke.pts[0]![1]! < 200)!;

  // 消しゴム: 上の線だけを横切る。触れた線が1本まるごと消える
  await page.getByRole('button', { name: '消しゴム' }).click();
  await draw(page, line(250, 150, 250, 260, 8));
  await expect.poll(() => count(page)).toBe(1);
  expect((await storedStrokes(page))[0]!.stroke.id).not.toBe(upper.stroke.id);
  expect((await storedTombstones(page)).map((t) => t.id)).toEqual([upper.stroke.id]);

  // 取り消すと戻る。戻った線は中身が同じで、ID は新しい（docs/spec.md 3.3）
  await page.getByRole('button', { name: '取り消し' }).click();
  await expect.poll(() => count(page)).toBe(2);
  const back = (await storedStrokes(page)).find((r) => r.stroke.pts[0]![1]! < 200)!;
  expect(back.stroke.id).not.toBe(upper.stroke.id);
  expect(back.stroke.pts).toEqual(upper.stroke.pts);

  // やり直すと、また消える
  await page.getByRole('button', { name: 'やり直し' }).click();
  await expect.poll(() => count(page)).toBe(1);

  // キーボードでも取り消せる
  await page.keyboard.press('Control+z');
  await expect.poll(() => count(page)).toBe(2);

  // 開き直しても、最後の状態のまま
  await page.reload();
  await waitInk(page);
  expect(await count(page)).toBe(2);
  expect(await storedTombstones(page)).toHaveLength(2);
});

test('版ごとにメモが分かれる。版の一覧とホームに「メモあり」が出る', async ({ page }) => {
  await openLatest(page);
  await draw(page, wave(80, 200));
  await expect.poll(() => count(page, V2)).toBe(1);

  // 古い版を開くと白紙
  await page.getByRole('button', { name: '版の一覧' }).click();
  await page.getByRole('button', { name: /初稿/ }).click();
  await expect(page.locator('.bar .sub')).toContainText('初稿');
  await waitInk(page);
  expect(await inkPixels(page)).toBe(0);
  await draw(page, wave(80, 300));
  await draw(page, wave(80, 400));
  await expect.poll(() => count(page, V1)).toBe(2);
  expect(await count(page, V2)).toBe(1);

  // 版の一覧: どちらの版にも「メモあり」
  await page.getByRole('button', { name: '版の一覧' }).click();
  await expect(page.getByRole('button', { name: /初稿/ })).toContainText('メモあり');
  await expect(page.getByRole('button', { name: /第3章を直す/ })).toContainText('メモあり');

  // 新しい版に戻ると、その版のメモだけが出る
  await page.getByRole('button', { name: /第3章を直す/ }).click();
  await expect(page.locator('.bar .sub')).toContainText('第3章を直す');
  await waitInk(page);
  await expect.poll(() => inkPixels(page)).toBeGreaterThan(300);
  expect(await count(page, V2)).toBe(1);

  // ホーム: メモのある PDF に「メモあり」
  await page.getByRole('button', { name: '戻る' }).click();
  await expect(page.locator('.row-link').first()).toContainText('メモあり');
  await expect(page.locator('.row-link').nth(1)).not.toContainText('メモあり');
});

test('印（メモあり・オフラインで開ける）を調べられないときも、ホームと版の一覧は出す', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);
  // 印を調べるところ（線の索引からの1件の読み出しと、PDF の控えの一覧）だけを失敗させる
  await page.addInitScript(() => {
    IDBIndex.prototype.get = function () {
      throw new DOMException('テストのための失敗', 'UnknownError');
    };
    IDBObjectStore.prototype.getAllKeys = function () {
      throw new DOMException('テストのための失敗', 'UnknownError');
    };
  });
  await page.reload();
  await expect(page.locator('.row-link').first()).toContainText('main.pdf');
  await expect(page.getByText(/画面を表示できませんでした/)).toHaveCount(0);
  await page.getByRole('button', { name: '版の一覧' }).first().click();
  await expect(page.getByRole('button', { name: /第3章を直す/ })).toBeVisible();
  await expect(page.getByText(/画面を表示できませんでした/)).toHaveCount(0);
});

test('同じ pointermove が2回届いても、線が書き始めへ戻らない（iPad で見つかった不具合）', async ({ page }) => {
  await openLatest(page);
  await draw(page, line(100, 250, 480, 250, 20), { twice: true });
  await expect.poll(() => count(page)).toBe(1);
  const xs = (await storedStrokes(page))[0]!.stroke.pts.map((p) => p[0]!);
  expect(xs).toHaveLength(20);
  for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
});

test('ペンを離した知らせが届かなくても、次に書けば前の線は残り、書き続けられる', async ({ page }) => {
  await openLatest(page);
  await draw(page, wave(80, 200), { pointerId: 11, up: false });
  await draw(page, wave(80, 320), { pointerId: 12 });
  await expect.poll(() => count(page)).toBe(2);
  await draw(page, wave(80, 440), { pointerId: 13 });
  await expect.poll(() => count(page)).toBe(3);
});

test('道具の帯: マーカー、太さ、筆圧のオフ。選んだ道具は次に開いたときも同じ', async ({ page }) => {
  await openLatest(page);
  const pen = page.getByRole('button', { name: '黒のペン' });
  await expect(pen).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'マーカー' }).click();
  await draw(page, line(100, 200, 400, 200));
  await expect.poll(() => count(page)).toBe(1);
  expect((await storedStrokes(page))[0]!.stroke).toMatchObject({ kind: 'marker', color: '#ffd60a', size: 12 });

  await page.getByRole('button', { name: '赤のペン' }).click();
  await page.getByRole('button', { name: '太さ 中' }).click();
  await expect(page.getByRole('button', { name: '太さ 太' })).toBeVisible();
  await page.getByRole('button', { name: '筆圧' }).click();
  await expect(page.getByRole('button', { name: '筆圧' })).toHaveAttribute('aria-pressed', 'false');
  await draw(page, wave(80, 350));
  await expect.poll(() => count(page)).toBe(2);
  const red = (await storedStrokes(page)).find((r) => r.stroke.color === '#d62828')!;
  expect(red.stroke.size).toBe(3.2);
  expect(red.stroke.pressure).toBeUndefined();
  expect(red.stroke.pts.every((p) => p.length === 2)).toBe(true);

  await page.reload();
  await waitInk(page);
  await expect(page.getByRole('button', { name: '赤のペン' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '太さ 太' })).toBeVisible();
  await expect(page.getByRole('button', { name: '筆圧' })).toHaveAttribute('aria-pressed', 'false');
});

test('指2本のタップで取り消す。ペンが触れても紙は動かない', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName === 'webkit', 'PC の WebKit ではタッチのイベントを合成できない');
  const ctx = await browser.newContext({ baseURL, serviceWorkers: 'block', hasTouch: true, viewport: { width: 820, height: 1180 } });
  const page = await ctx.newPage();
  await openLatest(page);
  await draw(page, wave(80, 200));
  await expect.poll(() => count(page)).toBe(1);

  const result = await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('.scroller')!;
    const target = document.querySelector<HTMLElement>('.pdf-page')!;
    const r = target.getBoundingClientRect();
    // Chrome の Touch には touchType が無い（iPad の Safari だけが持ち、ペンなら 'stylus'）。Safari と同じ形にする
    const touch = (id: number, x: number, y: number, stylus = false): Touch => {
      const t = new Touch({ identifier: id, target, clientX: r.left + x, clientY: r.top + y });
      Object.defineProperty(t, 'touchType', { value: stylus ? 'stylus' : 'direct' });
      return t;
    };
    const send = (type: string, touches: Touch[], changed: Touch[]) => {
      const ev = new TouchEvent(type, { touches, changedTouches: changed, targetTouches: touches, bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    // ペンが触れたときは、紙を動かさないよう既定の動作を止める。指では止めない
    const pen = touch(1, 100, 100, true);
    const penPrevented = send('touchstart', [pen], [pen]);
    send('touchend', [], [pen]);
    const one = touch(2, 100, 100);
    const fingerPrevented = send('touchstart', [one], [one]);
    send('touchend', [], [one]);
    // 指2本のタップ
    const a = touch(3, 100, 100);
    const b = touch(4, 200, 100);
    send('touchstart', [a], [a]);
    send('touchstart', [a, b], [b]);
    send('touchend', [b], [a]);
    send('touchend', [], [b]);
    return { penPrevented, fingerPrevented, scroller: !!scroller };
  });
  expect(result).toEqual({ penPrevented: true, fingerPrevented: false, scroller: true });
  await expect.poll(() => count(page)).toBe(0);
  await ctx.close();
});
