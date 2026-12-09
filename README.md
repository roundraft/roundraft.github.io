# Roundraft

GitHub に置いた PDF を、iPad で開いて Apple Pencil で書き込める Web アプリです。PDF を push するたびに新しい版が届き、版ごとに別々のメモを残せます。元の PDF には書き込みません。

アプリ: https://roundraft.github.io/

A web app for annotating PDFs stored in GitHub repositories on iPad with Apple Pencil. Each commit of a PDF becomes a version with its own notes, synced to your private GitHub repository. No server is involved.

> この README は下書きです。

## できること

- GitHub のリポジトリ（公開・非公開）にある PDF を、iPad で開いて書き込む
- PDF が更新されたら新しい版を開く。古い版もそのまま開ける
- ペン、マーカー、消しゴム、投げ縄（移動・拡大縮小・削除）、四角・円・矢印
- 取り消し・やり直し（指2本のタップでも取り消せる）
- 指2本で拡大縮小（拡大しても線や文字がぼやけない）
- 線の最後でペンを止めると直線になる
- 書いたメモは、あなたの非公開リポジトリへ自動で保存される。端末のデータが消えても戻せる
- 一度開いた版は、電波がなくても開いて書ける

## しくみ

- サーバーはありません。アプリは GitHub Pages に置いた静的なファイルです
- PDF は GitHub のあなたのリポジトリから、iPad が直接読みます
- メモはあなたの非公開リポジトリに、版ごとの JSON ファイルとして保存されます
- トークンは iPad の中だけに保存され、送り先は api.github.com だけです

## 使い方

### 1. iPad で設定する

1. iPad の Safari でアプリ（https://roundraft.github.io/）を開き、共有メニューの「ホーム画面に追加」を選ぶ（「Web アプリとして開く」はオンのまま）
2. ホーム画面のアイコンから起動する（Safari のタブとは保存場所が別なので、以後はアイコンから使う）
3. 画面の案内に沿って進める。ボタンを押すと、GitHub の作成画面が入力済みで開きます。あなたがするのは、リポジトリを選んで作成し、できた鍵をコピーしてアプリに貼ることだけです

案内では次の3つを作ります。

- メモ用の非公開リポジトリ（名前と非公開は入力済み。Create repository を押すだけ）
- PDF を読むための鍵（PDF のリポジトリを選ぶ。PDF が公開リポジトリだけなら省略できます）
- メモを保存するための鍵（メモ用リポジトリだけを選ぶ）

### 鍵（トークン）について

鍵は、GitHub のパスワードの代わりにアプリへ渡す合鍵です。どのリポジトリを、読むだけか書き込みもできるかを決めて作ります。鍵を2つに分けるのは、PDF のリポジトリに書き込める鍵をアプリに渡さないためです。万一鍵が漏れても、PDF の原稿は書き換えられません。

鍵の期限は1年にしてあります。切れる30日前からアプリが知らせるので、案内のボタンから作り直して貼ってください。鍵は iPad の中だけに保存され、送り先は api.github.com だけです。

#### PC で鍵を作る場合

iPad で GitHub にログインするのが面倒なときは、PC で鍵を作り、できた鍵を iPad に送って貼っても構いません。アプリの「鍵を作る」画面の「PC で作る場合」を開くと、あなたの場合に合わせた手順（選ぶリポジトリの名前など）も出ます。

1. PC のブラウザで GitHub にログインし、作成画面を開く（下のリンクは、名前・期限・権限が入力済み）
   - PDF を読むための鍵: [作成画面を開く](https://github.com/settings/personal-access-tokens/new?name=Roundraft+read+PDFs&expires_in=366&contents=read&metadata=read)
   - メモを保存するための鍵: [作成画面を開く](https://github.com/settings/personal-access-tokens/new?name=Roundraft+save+notes&expires_in=366&contents=write&metadata=read)
   - リンクを使わない場合は、右上のアイコン → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
2. 次のように入れる

| 項目 | PDF を読むための鍵 | メモを保存するための鍵 |
| --- | --- | --- |
| Token name | Roundraft read PDFs | Roundraft save notes |
| Resource owner | PDF のリポジトリの持ち主（ふつうは自分） | 自分 |
| Expiration | 1年後の日付 | 1年後の日付 |
| Repository access | Only select repositories を選び、PDF のリポジトリを選ぶ | Only select repositories を選び、メモ用リポジトリだけを選ぶ |
| Permissions | Contents: Read-only | Contents: Read and write |

3. Generate token を押し、表示された鍵（github_pat_ で始まる長い文字列）をコピーする。鍵はこの一度しか表示されない
4. メールや LINE など、自分しか見られない方法で鍵を iPad に送る。iPad でコピーしてアプリの「鍵を作る」画面の欄に貼り、「確かめて保存」を押す
5. 貼り終えたら、送ったメッセージは消す

同じ名前の鍵が既にあると作れないことがあります。そのときは名前に日付を足すなど、少し変えてください。アプリは鍵を貼った日から1年で期限の知らせを出すので、期限は1年にしてください。鍵はパスワードと同じ扱いです。漏れた心配があるときは、GitHub の鍵の一覧（https://github.com/settings/personal-access-tokens）で消して作り直してください。

### 2. PC から iPad にリンクを送る（任意）

`https://roundraft.github.io/?repo=あなたのユーザー名/リポジトリ名` のリンクから「ホーム画面に追加」すると、最初の設定で PDF のリポジトリが入力済みになります。設定画面の「iPad に送るリンクをコピー」でも作れます。

### 3. PDF を送る（PC）

PDF を commit して push するだけです。TeX を VS Code（Windows、PowerShell）で書いているなら、次のようなタスクを `.vscode/tasks.json` に置くと1回で送れます（`main.pdf` は実際のファイル名に置き換えてください）。

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "PDFをiPadへ送る",
      "type": "shell",
      "command": "git add main.pdf; git commit -m \"pdf $(Get-Date -Format 'yyyy-MM-dd HH:mm')\"; git push",
      "problemMatcher": []
    }
  ]
}
```

PDF はコミットのたびに丸ごと履歴に残ります。リポジトリが大きくなりすぎないよう、書き込みたいときだけ push するのがおすすめです。

## メモの保存について

- 書いた線は、ペンを離した瞬間に iPad の中へ保存されます
- そのあと、最後に書いてから1分後（書き続けていても5分ごと）と、アプリを離れたときに、あなたのメモ用リポジトリへ送られます
- 画面の端に「保存済み 14:32」と出ていれば、GitHub への保存が済んでいます。iPad のデータが消えても、鍵を貼り直せば戻ります
- 「未送信あり」は、iPad の中には保存済みで、まだ GitHub に送れていない状態です。電波がない、鍵の期限が切れた、などの理由と対処も表示されます
- GitHub には送るたびに履歴が残るので、過去の状態も取り出せます

## GitHub の使い方について

このアプリはサーバーを持ちません。あなたの iPad が、あなたの鍵で、あなたのリポジトリに直接書き込みます。作者がメモや鍵を受け取ることはありません。書き込みは1分以上間を空けてまとめて送り、GitHub の回数制限の応答があれば指定された時刻まで待つなど、GitHub に負担をかけないように作っています。

## 既知の制約

- Apple Pencil のダブルタップやスクイーズは、Web からは使えません。道具は画面上で切り替えます
- Safari では、ペンが画面に触れている間は指の操作が効きません（逆も同じ）
- 書き始めが欠けるときは、iPad の設定の Apple Pencil で「スクリブル」をオフにしてください
- このアプリを自分で公開し直す（fork して自分の `<ユーザー名>.github.io` に置く）場合、同じアカウントで他の GitHub Pages サイトも公開していると、そのサイトからトークンを読まれる可能性があります。専用の Organization か独自ドメインに置いてください（公開版も、このアプリ専用の Organization に置いています）
- PDF のリポジトリの履歴を書き換える（force push など）と、古い版の PDF を GitHub から取れなくなります。メモはメモ用リポジトリに残ります

## 開発

```sh
npm install
npm run dev        # 開発用サーバー
npm test           # 単体テスト（Vitest）
npm run typecheck
npm run build
npm run e2e        # E2E（Playwright。Chrome と WebKit。初回は npx playwright install webkit）
```

仕様は [docs/spec.md](docs/spec.md) にあります。

## ライセンス

MIT。依存ライブラリのライセンスは THIRD_PARTY_LICENSES.md を見てください。
