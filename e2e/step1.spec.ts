import { expect, test } from '@playwright/test';
import { addPrivateRepoWithKey, addPublicRepo, ageKey, bluePixels, EMPTY, GOOD, GOOD2, mock } from './fixtures';

/**
 * ステップ1の完了の基準（docs/spec.md 0）:
 * - 公開リポの URL を入れると、PDF の一覧→版の一覧→表示まで進める
 * - 一度開いた版は機内モードでも開ける
 * - 非公開リポも、案内から作った鍵で開ける
 * あわせて、鍵の期限が近いときの作り直しの案内と、鍵が断られたときの知らせを確かめる。
 */

test('公開リポ: リンクを貼ると、PDF の一覧→版の一覧→表示まで進める。新しい版の知らせから最新版を開ける', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);

  // ホーム: PDF の一覧（浅いフォルダから）
  const rows = page.locator('.row-link');
  await expect(rows.first()).toContainText('main.pdf');
  await expect(rows.nth(1)).toContainText('diagram.pdf');

  // タップで最新版を開く
  await rows.first().click();
  await expect(page.locator('.pdf-page')).toHaveCount(2);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
  await expect(page.locator('.bar .sub')).toContainText('第3章を直す');

  // 版の一覧から古い版を開く
  await page.getByRole('button', { name: '版の一覧' }).click();
  await expect(page.getByRole('button', { name: /初稿/ })).toBeVisible();
  await page.getByRole('button', { name: /初稿/ }).click();
  await expect(page.locator('.bar .sub')).toContainText('初稿');
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);

  // 古い版を開いていると、新しい版の知らせが出る。タップで最新版へ
  const newer = page.getByText(/新しい版があります/);
  await expect(newer).toBeVisible();
  await newer.click();
  await expect(page.locator('.bar .sub')).toContainText('第3章を直す');

  // PDF 用のリポジトリには書き込み系の API を一度も呼ばない
  expect(gh.calls.filter((c) => c.method !== 'GET')).toEqual([]);
});

test.describe('Service Worker あり', () => {
  test.use({ serviceWorkers: 'allow' });

test('一度開いた版は、オフラインでも開ける', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright の WebKit では、Service Worker が受け持つページの通信を偽物の GitHub に差し替えられない');
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);
  await page.locator('.row-link').first().click();
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);

  // Service Worker が入り、ページを受け持つのを待つ
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);

  await context.setOffline(true);
  await page.goto('./#/');
  await expect(page.getByRole('heading', { name: 'alice/paper' })).toBeVisible();
  await expect(page.locator('.badge.ok').first()).toHaveText('オフラインで開ける');
  await page.locator('.row-link').first().click();
  await expect(page.locator('.pdf-page')).toHaveCount(2);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
  await context.setOffline(false);
});
});

test('非公開リポ: 案内から作った鍵で開ける。選び忘れたリポジトリは理由を出す', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await page.goto('./');
  await page.getByLabel('PDF のリポジトリ').fill('bob/secret');
  await page.getByRole('button', { name: '確かめる' }).click();
  await page.getByRole('button', { name: '次へ' }).click();

  // 作成画面のリンクは、権限（読み取り）・期限（1年）・持ち主・作成日時入りの名前が入力済み
  const href = await page.getByRole('link', { name: 'GitHub で鍵の作成画面を開く' }).getAttribute('href');
  const u = new URL(href!);
  expect(u.pathname).toBe('/settings/personal-access-tokens/new');
  expect(u.searchParams.get('contents')).toBe('read');
  expect(u.searchParams.get('expires_in')).toBe('366');
  expect(u.searchParams.get('target_name')).toBe('bob');
  expect(u.searchParams.get('name')).toMatch(/read PDFs \d{4}-\d{2}-\d{2} \d{4}$/);
  expect(u.searchParams.get('description')).toContain('「bob/secret」');
  await expect(page.getByText('次のリポジトリを選びます: bob/secret')).toBeVisible();

  // PC で作る場合: この人の場合に合わせて、入れる項目と iPad への渡し方を示す
  await page.getByText('PC で作る場合').click();
  await expect(page.getByText('Resource owner: bob', { exact: true })).toBeVisible();
  await expect(page.getByText('Repository access: Only select repositories を選び、bob/secret を選ぶ')).toBeVisible();
  await expect(page.getByText('Permissions: Contents を Read-only にする（Metadata は自動で Read-only になる）')).toBeVisible();
  await expect(page.getByText(/自分しか見られない方法で鍵を iPad に送ります/)).toBeVisible();

  // リンクを貼ってしまった・リポジトリを選び忘れた
  await page.getByLabel('PDF を読むための鍵').fill('https://github.com/settings/tokens');
  await page.getByRole('button', { name: '確かめて保存' }).click();
  await expect(page.getByText(/貼り付けられたのはリンクのようです/)).toBeVisible();
  await page.getByLabel('PDF を読むための鍵').fill(EMPTY);
  await page.getByRole('button', { name: '確かめて保存' }).click();
  await expect(page.getByText(/この鍵では次のリポジトリが選ばれていません: bob\/secret/)).toBeVisible();

  // 正しい鍵
  await page.getByLabel('PDF を読むための鍵').fill(GOOD);
  await page.getByRole('button', { name: '確かめて保存' }).click();
  await expect(page.getByText(/鍵の期限は1年です/)).toBeVisible();
  await page.getByRole('button', { name: '使い始める' }).click();
  await page.locator('.row-link').first().click();
  await expect(page.locator('.pdf-page')).toHaveCount(3);
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
  expect(page.url()).not.toContain('github_pat_');
  // 鍵は Authorization ヘッダーにだけ載る
  expect(gh.calls.some((c) => c.path.includes('github_pat_'))).toBe(false);
});

test('鍵の期限が近づくと、手順付きの作り直しの案内が出る', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await addPrivateRepoWithKey(page);
  await expect(page.locator('.notice.warn')).toHaveCount(0);

  await ageKey(page, 340);
  await page.reload();
  const notice = page.locator('.notice.warn');
  await expect(notice).toContainText('PDF を読むための鍵の期限が近づいています（あと 26 日');

  // 「あとで」で今日は隠せる
  await notice.getByRole('button', { name: 'あとで' }).click();
  await expect(page.locator('.notice.warn')).toHaveCount(0);

  // 期限が切れたら赤い知らせ（隠せない）
  await ageKey(page, 400);
  await page.reload();
  const bad = page.locator('.notice.bad');
  await expect(bad).toContainText('期限が切れた可能性があります');
  await expect(bad.getByRole('button', { name: 'あとで' })).toHaveCount(0);
  await bad.getByRole('button', { name: '作り直す手順を見る' }).click();

  // 手順: 開く → リポジトリを選ぶ → Generate → コピー → 貼る → 古い鍵を消す
  await expect(page.getByRole('heading', { name: '鍵を作り直す' })).toBeVisible();
  const steps = page.locator('.steps > li');
  await expect(steps).toHaveCount(6);
  await expect(steps.nth(1)).toContainText('bob/secret');
  await expect(steps.nth(5)).toContainText('古い鍵を削除');
  await expect(page.getByRole('link', { name: 'GitHub の鍵の一覧を開く' })).toHaveAttribute('href', 'https://github.com/settings/personal-access-tokens');

  await page.getByLabel('PDF を読むための鍵').fill(GOOD2);
  await page.getByRole('button', { name: '確かめて保存' }).click();
  await expect(page.getByText('新しい鍵を保存しました。最後に、古い鍵を GitHub から削除してください（下の手順 6）。')).toBeVisible();
  await page.getByRole('button', { name: '終わり' }).click();
  await expect(page.getByRole('heading', { name: 'bob/secret' })).toBeVisible();
  await expect(page.locator('.notice.bad, .notice.warn')).toHaveCount(0);
});

test('鍵が取り消されると赤い知らせが出る。公開リポは鍵なしで読み続ける', async ({ page }) => {
  const gh = mock();
  gh.tokens[0]!.repos = ['bob/secret'];
  await gh.install(page);
  await addPrivateRepoWithKey(page);
  // 公開リポも足す
  await page.getByRole('button', { name: 'PDF のリポジトリを追加' }).click();
  await page.getByLabel('リンクを貼って追加').fill('https://github.com/alice/paper');
  await page.getByRole('button', { name: '確かめる' }).click();
  await expect(page.getByRole('heading', { name: 'alice/paper' })).toBeVisible();

  gh.tokens[0]!.revoked = true;
  await page.getByRole('button', { name: '最新を確かめる' }).click();
  await expect(page.locator('.notice.bad')).toContainText('PDF を読むための鍵が使えなくなりました');
  // 公開リポの PDF は今も開ける
  const paperRow = page.locator('.card', { has: page.getByRole('heading', { name: 'alice/paper' }) }).locator('.row-link').first();
  await paperRow.click();
  await expect.poll(() => bluePixels(page)).toBeGreaterThan(2000);
});

test('?repo= 付きのリンクで開くと、PDF のリポジトリが入力済みになる', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await page.goto('./?repo=alice/paper');
  await expect(page.getByLabel('PDF のリポジトリ')).toHaveValue('https://github.com/alice/paper');
});

test('iPad の Safari のタブで開くと、ホーム画面への追加を案内して先へ進めない', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({
    baseURL,
    serviceWorkers: 'block',
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 26_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1',
    hasTouch: true,
    viewport: { width: 820, height: 1180 },
  });
  const page = await ctx.newPage();
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'ホーム画面に追加してください' })).toBeVisible();
  await expect(page.getByLabel('PDF のリポジトリ')).toHaveCount(0);
  await ctx.close();
});

test('画面を作れなかったときは理由と詳しい情報を出し、「読み込み直す」でホームから始め直せる', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);

  // 次の読み込みで1回だけ、端末内の保存場所の読み出しを失敗させる（ホームの「メモあり」を調べるところ）
  await page.addInitScript(() => {
    if (sessionStorage.getItem('failed-once')) return;
    sessionStorage.setItem('failed-once', '1');
    IDBIndex.prototype.openKeyCursor = function () {
      throw new DOMException('テストのための失敗', 'UnknownError');
    };
  });
  await page.reload();
  await expect(page.getByText('画面を表示できませんでした: UnknownError: テストのための失敗')).toBeVisible();
  await page.getByText('詳しい情報', { exact: true }).click();
  await expect(page.locator('.error-details pre')).toContainText('画面: home');
  await expect(page.locator('.error-details pre')).toContainText('Roundraft local');

  await page.getByRole('button', { name: '読み込み直す' }).click();
  await expect(page.getByRole('heading', { name: 'alice/paper' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#/');
});

test('端末内の保存場所が使えなくなっても、画面を移ると理由を出す（黙って止まらない）', async ({ page }) => {
  const gh = mock();
  await gh.install(page);
  await addPublicRepo(page);

  // iPad でアプリを長く裏に回したあとに起きることがある状態をまねる（接続が閉じ、どの読み書きも失敗する）
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = function () {
      throw new DOMException("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.", 'InvalidStateError');
    };
  });
  await page.getByRole('button', { name: '設定' }).click();
  await expect(page.getByText(/画面を表示できませんでした: InvalidStateError: .*The database connection is closing/)).toBeVisible();

  // 読み込み直すと、つなぎ直されて使える
  await page.getByRole('button', { name: '読み込み直す' }).click();
  await expect(page.getByRole('heading', { name: 'alice/paper' })).toBeVisible();
});
