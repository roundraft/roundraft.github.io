import { APP_NAME } from '../config';

/**
 * 画面の文言（日本語）。後から英語を足せるよう、画面のコードには直接書かずここにまとめる。
 * 利用者向けには、トークンを「鍵」と呼ぶ（docs/spec.md 4.4）。
 */

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 「2026/12/8 21:05」（今年なら年を省く） */
export function formatDateTime(iso: string | number, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const md = `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad2(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}/${md}`;
}

/** 「2027年12月9日」 */
export function formatDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 「21:05」 */
export function formatTime(t: number): string {
  const d = new Date(t);
  return `${d.getHours()}:${pad2(d.getMinutes())}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const S = {
  appName: APP_NAME,
  back: '戻る',
  close: '閉じる',
  retry: 'もう一度',
  later: 'あとで',
  cancel: 'やめる',
  next: '次へ',
  copy: 'コピー',
  copied: 'コピーしました',
  copyFailed: 'コピーできませんでした',
  paste: '貼り付け',
  loading: '読み込んでいます…',

  // ---------- ホーム ----------
  homeTitle: APP_NAME,
  settings: '設定',
  addRepo: 'PDF のリポジトリを追加',
  reload: '最新を確かめる',
  checking: '確かめています…',
  checkedAt: (t: number) => `${formatTime(t)} に確認`,
  noPdfs: 'このリポジトリには PDF がありません。PC から PDF をコミットして push すると、ここに出ます。',
  truncated: 'ファイルが多すぎるため、PDF の一覧は一部だけです。',
  newVersion: '新しい版あり',
  offlineReady: 'オフラインで開ける',
  removedFromBranch: 'ブランチから消えました',
  versionsButton: '版の一覧',
  latestUnknown: '最新版の日時は開くと分かります',
  emptyHome: 'まだ PDF のリポジトリがありません。',
  repoError: (msg: string) => `確かめられませんでした: ${msg}`,

  // ---------- 版の一覧 ----------
  versionsTitle: '版の一覧',
  latestBadge: '最新',
  openedBadge: '開いたことあり',
  moreVersions: 'もっと古い版を見る',
  noVersions: '版が見つかりません。',
  versionsOffline: 'オフラインです。この端末に控えのある版だけを表示しています。',

  // ---------- ビューア ----------
  openingPdf: 'PDF を読み込んでいます…',
  downloading: (loaded: number, total: number | null) => (total ? `PDF を取得しています… ${formatBytes(loaded)} / ${formatBytes(total)}` : `PDF を取得しています… ${formatBytes(loaded)}`),
  pageOf: (n: number) => `${n} ページ`,
  newerVersion: (date: string, message: string) => `新しい版があります（${date}${message ? `・${message}` : ''}）。タップで開きます`,
  pdfOpenFailed: (msg: string) => `PDF を開けませんでした: ${msg}`,
  pageFailed: 'このページを表示できませんでした',
  notCachedOffline: 'この版はまだこの端末に保存されていないため、オフラインでは開けません。電波のある所で一度開くと、次からはオフラインでも開けます。',

  // ---------- 手書き（docs/spec.md 6.3） ----------
  ink: {
    toolbar: '道具',
    pen: (color: string) => `${color}のペン`,
    colorNames: ['黒', '赤', '青'] as const,
    marker: 'マーカー',
    eraser: '消しゴム',
    lasso: '投げ縄',
    shape: (name: string) => `図形 ${name}`,
    shapeNames: { rect: '四角', ellipse: '円', arrow: '矢印' } as const,
    delete: '削除',
    duplicate: '複製',
    scaleHandle: '拡大縮小のつまみ',
    width: (name: string) => `太さ ${name}`,
    widthNames: ['細', '中', '太'] as const,
    pressure: '筆圧',
    undo: '取り消し',
    redo: 'やり直し',
    saveFailed: (msg: string) => `書いた線をこの iPad に保存できませんでした（${msg}）。iPad の空き容量を確かめて、「もう一度保存」を押してください。この画面を閉じると、保存できていない線は消えます。`,
    saveRetry: 'もう一度保存',
    loadFailed: (msg: string) => `この版のメモを読み込めませんでした（${msg}）。`,
  },
  notesBadge: 'メモあり',

  // ---------- 通信の失敗 ----------
  err: {
    offline: '通信できません。電波のある所でもう一度試してください。',
    auth: '鍵が使えません（期限切れか、取り消された可能性があります）。鍵を作り直してください。',
    notFound: 'リポジトリかファイルが見つかりません。非公開のリポジトリなら、鍵でそのリポジトリが選ばれていない可能性があります。',
    forbidden: 'GitHub に断られました（権限が足りません）。',
    rateLimit: (reset?: Date) =>
      reset ? `GitHub の回数制限に達しました。${formatTime(reset.getTime())} ごろに解除されます。` : 'GitHub の回数制限に達しました。しばらくしてから試してください。',
    rateLimitHint: '鍵を作ると、回数の上限が1時間60回から5,000回に増えます。',
    tooLarge: 'ファイルが大きすぎます（GitHub から取れるのは 100MB まで）。',
    server: 'GitHub が一時的に応答していません。しばらくしてから試してください。',
    other: (detail: string) => `うまくいきませんでした（${detail}）。`,
  },

  // ---------- アプリの更新 ----------
  appUpdate: '新しい版のアプリがあります。',
  appUpdateButton: '再読み込み',

  // ---------- 鍵の期限の知らせ（docs/spec.md 4.4） ----------
  keyName: { pdf: 'PDF を読むための鍵', notes: 'メモを保存するための鍵' } as const,
  keySoon: (name: string, days: number, until: number) => `${name}の期限が近づいています（あと ${days} 日、${formatDate(until)}まで）。手順に沿って作り直してください。`,
  keyExpired: (name: string) => `${name}の期限が切れた可能性があります。手順に沿って作り直してください。`,
  keyRejected: (name: string) => `${name}が使えなくなりました（期限切れか、取り消された可能性があります）。手順に沿って作り直してください。`,
  keyRenewButton: '作り直す手順を見る',

  // ---------- 設定の案内（docs/spec.md 6.1） ----------
  setupTitle: 'はじめの設定',
  step: (n: number, total: number) => `${n} / ${total}`,
  installTitle: 'ホーム画面に追加してください',
  installLead: `${APP_NAME} は、ホーム画面から開くアプリとして使います。Safari のタブとは保存場所が別なので、書いたメモを確実に残すために、ホーム画面に追加してから使います。`,
  installSteps: [
    '画面上の共有ボタン（四角から上向きの矢印が出ているマーク）を押す',
    '「ホーム画面に追加」を選ぶ（「Web アプリとして開く」はオンのまま）',
    '右上の「追加」を押す',
    'ホーム画面に増えたアイコンから開き直す。続きはそちらで進みます',
  ],
  installDesktop: 'この画面は iPad 以外のブラウザで開かれています。確認のため、ホーム画面に追加せずに先へ進めます。',
  repoTitle: 'PDF のリポジトリ',
  repoLead: 'PDF を置いている GitHub のリポジトリのリンクを貼ってください。PC で GitHub のリポジトリを開き、アドレス欄の URL をコピーして iPad に送ると楽です。',
  repoPlaceholder: 'https://github.com/あなたの名前/リポジトリ名',
  repoCheck: '確かめる',
  repoBadLink: 'GitHub のリポジトリのリンクとして読めませんでした。https://github.com/ で始まるリンクか、「名前/リポジトリ名」を貼ってください。',
  repoPublic: (name: string) => `${name} は公開リポジトリです。鍵なしで使えます。`,
  repoPublicKeyHint: '公開リポジトリは鍵なしでも読めますが、GitHub の回数制限が1時間60回と厳しめです。よく使うなら、PDF を読むための鍵を作っておくと安心です（あとからでも作れます）。',
  repoMakeKeyOptional: '鍵も作る（任意）',
  repoUseWithoutKey: '鍵なしで使う',
  repoPrivate: (name: string) => `${name} は非公開か、まだありません。非公開のリポジトリを読むには鍵が要ります。次の画面で作ります。`,
  repoAlready: (name: string) => `${name} は登録済みです。`,
  doneTitle: '設定が終わりました',
  doneLead: 'PDF の一覧を開きます。PC で PDF を push すると、アプリを開き直したときや画面に戻ったときに「新しい版あり」と出ます。',
  doneKey: (until: number) => `鍵の期限は1年です（${formatDate(until)}ごろまで）。切れる30日前から、作り直しの手順をこのアプリで案内します。`,
  start: '使い始める',

  // ---------- 鍵の作成・作り直しの案内 ----------
  keyGuideTitle: { create: '鍵を作る', renew: '鍵を作り直す' } as const,
  keyGuideLead: {
    pdf: {
      create: '非公開のリポジトリの PDF を読むための鍵（GitHub のトークン）を作ります。読み取りだけの鍵なので、この鍵で PDF の原稿が書き換えられることはありません。',
      renew: '鍵は1年で期限が切れます。同じ手順で新しい鍵を作って貼り直してください。今の鍵が切れるまでは、今のまま使えます。',
    },
    notes: {
      create: 'メモを保存するための鍵を作ります。メモ用のリポジトリだけに書き込める鍵です。',
      renew: '鍵は1年で期限が切れます。同じ手順で新しい鍵を作って貼り直してください。',
    },
  } as const,
  keyStepOpen: '下のボタンで GitHub の鍵の作成画面を開きます。名前・期限（1年）・権限は入力済みです。開いたら、この画面には後で戻ってきます。',
  keyStepOpenButton: 'GitHub で鍵の作成画面を開く',
  keyStepRepos: (repos: readonly string[]) =>
    repos.length
      ? `「Repository access」で「Only select repositories」を選び、次のリポジトリを選びます: ${repos.join('、')}`
      : '「Repository access」で「Only select repositories」を選び、PDF を置いたリポジトリを選びます',
  keyStepGenerate: '画面の一番下にある「Generate token」を押します。確認の画面が出たら、もう一度「Generate token」を押します。',
  keyStepCopy: '表示された鍵（github_pat_ で始まる長い文字列）の横のコピーボタンを押します。鍵はこの一度しか表示されないので、GitHub の画面を閉じる前にコピーしてください。',
  keyStepPaste: 'このアプリに戻り、下の欄に貼り付けて「確かめて保存」を押します。',
  keyPastePlaceholder: 'github_pat_…',
  keyVerify: '確かめて保存',
  keyVerifying: '確かめています…',
  keyStepDeleteOld: '保存できたら、GitHub の鍵の一覧で古い鍵を削除します（名前の末尾の日付が古い方です）。古い鍵は放っておいても期限で使えなくなりますが、消しておくと安心です。',
  keyOpenList: 'GitHub の鍵の一覧を開く',
  // PC で鍵を作る場合（iPad で GitHub にログインするのが面倒なとき）
  keyPcSummary: 'PC で作る場合',
  keyPcLead: 'iPad で GitHub にログインするのが面倒なときは、PC で鍵を作り、できた鍵を iPad に送って貼っても構いません。',
  keyPcOpen: (sourceUrl: string) =>
    `PC のブラウザで GitHub にログインし、右上のアイコン → Settings → 左の一番下の Developer settings → Personal access tokens → Fine-grained tokens → Generate new token と開きます。入力済みの作成画面へのリンクは、${sourceUrl} の説明（README）にもあります。`,
  keyPcFields: '次のように入れます。',
  keyPcName: (name: string) => `Token name: ${name}（同じ名前の鍵が既にあるときは、名前を少し変える）`,
  keyPcOwner: (owner: string | null, kind: 'pdf' | 'notes') =>
    owner ? `Resource owner: ${owner}` : kind === 'pdf' ? 'Resource owner: PDF のリポジトリの持ち主（ふつうは自分）' : 'Resource owner: 自分',
  keyPcExpiry: 'Expiration: 1年後の日付（Custom で選ぶ）。アプリは、鍵を貼った日から1年で期限の知らせを出します',
  keyPcRepos: (repos: readonly string[], kind: 'pdf' | 'notes') =>
    kind === 'notes'
      ? 'Repository access: Only select repositories を選び、メモ用リポジトリだけを選ぶ'
      : repos.length
        ? `Repository access: Only select repositories を選び、${repos.join('、')} を選ぶ`
        : 'Repository access: Only select repositories を選び、PDF のリポジトリを選ぶ',
  keyPcPerm: {
    pdf: 'Permissions: Contents を Read-only にする（Metadata は自動で Read-only になる）',
    notes: 'Permissions: Contents を Read and write にする（Metadata は自動で Read-only になる）',
  } as const,
  keyPcGenerate: '「Generate token」を押し、表示された鍵（github_pat_ で始まる長い文字列）をコピーします。鍵はこの一度しか表示されません。',
  keyPcSend: 'メールや LINE など、自分しか見られない方法で鍵を iPad に送ります。iPad でコピーして上の欄に貼り、「確かめて保存」を押します。',
  keyPcDelete: '貼り終えたら、送ったメッセージは消してください（鍵はパスワードと同じ扱いです）。',
  keyReturnHint: 'GitHub の画面からこのアプリに戻るには、画面左上の「戻る」か、アプリの切り替えを使ってください。',
  keyBad: {
    empty: '鍵が貼り付けられていません。',
    url: '貼り付けられたのはリンクのようです。GitHub の画面で表示された鍵（github_pat_ で始まる文字列）をコピーしてください。',
    format: '鍵の形ではありません。github_pat_ で始まる文字列を、途中で切れないようにコピーしてください。',
  } as const,
  keyRejectedOnVerify: '鍵が受け付けられませんでした。コピーし損ねたか、鍵がもう使えない可能性があります。もう一度作るか、コピーし直してください。',
  keyMissingRepos: (repos: readonly string[]) =>
    `この鍵では次のリポジトリが選ばれていません: ${repos.join('、')}。GitHub の鍵の一覧でこの鍵を開き、「Repository access」でリポジトリを足してから、もう一度「確かめて保存」を押してください。`,
  keySaved: '鍵を保存しました。',
  keySavedRenew: '新しい鍵を保存しました。最後に、古い鍵を GitHub から削除してください（下の手順 6）。',
  keyDone: '終わり',

  // ---------- 追加 ----------
  addTitle: 'リポジトリを追加',
  addFromKey: 'PDF を読む鍵で見えるリポジトリ',
  addFromKeyEmpty: '鍵で見えるリポジトリのうち、まだ登録していないものはありません。',
  addFromKeyMissing: '一覧に無い非公開のリポジトリは、GitHub の鍵の一覧で PDF を読む鍵を開き、「Repository access」にリポジトリを足すと出てきます。',
  addByLink: 'リンクを貼って追加',
  addNoKey: '非公開のリポジトリを追加するには、PDF を読むための鍵が要ります。',
  addMakeKey: '鍵を作る',
  added: (name: string) => `${name} を追加しました。`,

  // ---------- 設定画面 ----------
  settingsTitle: '設定',
  settingsKeys: '鍵',
  settingsKeyNone: 'まだありません',
  settingsKeyDates: (saved: number, until?: number) => `${formatDate(saved)}に保存・${until ? `期限の目安: ${formatDate(until)}` : '期限なし'}`,
  settingsKeyRenew: '作り直す',
  settingsKeyCreate: '作る',
  settingsKeyDelete: '消す',
  settingsKeyDeleteConfirm: 'この端末から鍵を消します。GitHub 側の鍵は消えません（GitHub の鍵の一覧から消してください）。よろしいですか？',
  settingsRepos: 'PDF のリポジトリ',
  settingsRepoRemove: '外す',
  settingsRepoRemoveConfirm: (name: string) => `${name} の登録を外し、この端末にある PDF の控えを消します。GitHub の PDF とメモは消えません。よろしいですか？`,
  settingsRepoLink: 'iPad に送るリンクをコピー',
  settingsRepoLinkHint: 'このリンクから「ホーム画面に追加」すると、最初の設定でこのリポジトリが入力済みになります。',
  settingsAbout: 'このアプリについて',
  settingsAboutText: `${APP_NAME}。サーバーを持たず、PDF とメモはあなたの GitHub のリポジトリとこの端末にだけ置きます。通信先は api.github.com だけです。`,
  yes: 'はい',
  /** 「12/8 21:05・第3章を直す」 */
  dateAndMessage: (date: string, message: string) => (message ? `${date}・${message}` : date),
  /** 「第3章を直す（me）」 */
  messageAndAuthor: (message: string, author?: string) => (author ? `${message}（${author}）` : message),
  publicRepo: '公開',
  privateRepo: '非公開',
  shareButton: '共有ボタン',
  bootFailed: (msg: string) => `起動できませんでした: ${msg}`,
  screenFailed: (msg: string) => `画面を表示できませんでした: ${msg}`,
  failureHint:
    '「読み込み直す」を押してください。直らないときは、アプリを完全に閉じて（アプリの切り替え画面で上にスワイプ）から開き直してください。何度も出るときは、「詳しい情報」をコピーしておくと、原因を調べる手がかりになります。',
  reloadApp: '読み込み直す',
  errorDetails: '詳しい情報',
} as const;
