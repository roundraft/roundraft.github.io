/**
 * アプリ全体の定数。
 *
 * アプリ名は Roundraft（2026-12-09 に決定。公開先は https://roundraft.github.io/）。
 * 表示名を変えるときは、ここと public/manifest.webmanifest、index.html の title、README を直す。
 * 次の2つは利用者の iPad と GitHub のデータに残るので、公開後はアプリ名を変えても変えない
 * （公開前の 2026-12-09 に、仮称の pdf-ink から roundraft に変えた）。
 * - DB_NAME（src/store/db.ts）: IndexedDB の名前
 * - NOTES_FORMAT（src/notes/format.ts）: メモファイルの形式名
 */
export const APP_NAME = 'Roundraft';

/**
 * メモ用リポジトリの既定の名前。設定の案内で、GitHub の作成画面に入力済みにする。
 * 既に使っている人のリポジトリ名は変わらない（推測できないときは一覧から選んでもらう）。
 */
export const DEFAULT_NOTES_REPO = 'roundraft-notes';

/** アプリのソースのリポジトリ（README に、PC で鍵を作るときの入力済みのリンクがある） */
export const SOURCE_URL = 'https://github.com/roundraft/roundraft.github.io';
