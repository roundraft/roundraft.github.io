import { APP_NAME, DEFAULT_NOTES_REPO } from '../config';
import { parseGitHubLocation, type RepoLocation } from './url';

/**
 * 設定の案内（docs/spec.md 6.1）で使う、GitHub の画面へのリンクと小さな判定。
 * 利用者が手で打つ文字を減らすため、GitHub の作成画面は項目を入力済みにして開く。
 */

/** fine-grained personal access token の一覧。作り直し・削除・リポジトリの追加はここから */
export const TOKEN_SETTINGS_URL = 'https://github.com/settings/personal-access-tokens';

/** read: PDF 用（Contents 読み取り）、write: メモ用（Contents 読み書き） */
export type TokenAccess = 'read' | 'write';

/** 1〜366 日、または 'none'（期限なし） */
export type TokenExpiry = number | 'none';

export interface TokenTemplate {
  /** 40 文字以内 */
  name: string;
  /** 1024 文字以内。作成画面に表示されるので、選ぶリポジトリを書いておく */
  description: string;
  access: TokenAccess;
  expiresInDays: TokenExpiry;
  /** リポジトリの持ち主（Organization のリポジトリを使うとき）。省略すると本人 */
  owner?: string;
}

const MAX_NAME = 40;
const MAX_DESCRIPTION = 1024;
/** URL で指定できる最長の期限 */
export const MAX_EXPIRES_IN_DAYS = 366;
/** 鍵の期限は1年（URL で指定できる最長の 366 日） */
export const KEY_LIFETIME_DAYS = MAX_EXPIRES_IN_DAYS;
/** 期限の何日前から作り直しを案内するか */
export const KEY_WARN_DAYS = 30;
const DAY_MS = 86_400_000;

const length = (s: string): number => [...s].length;
/** URL に入れたときの長さ（GitHub の上限が URL エンコード後の長さを指す場合に備えて、こちらでも確かめる） */
export const encodedLength = (s: string): number => new URLSearchParams({ v: s }).toString().length - 2;

/**
 * 入力済みのトークン作成画面の URL（GitHub が 2025-08 から対応）。
 * リポジトリの選択だけは入力済みにできないので、利用者が「Only select repositories」で選ぶ。
 * Metadata の読み取りは、どのリポジトリ権限にも自動で付く。明示しても害はないので付けておく。
 */
export function tokenTemplateUrl(t: TokenTemplate): string {
  if (length(t.name) === 0 || length(t.name) > MAX_NAME) throw new RangeError(`name は 1〜${MAX_NAME} 文字: ${t.name}`);
  if (length(t.description) > MAX_DESCRIPTION) throw new RangeError(`description は ${MAX_DESCRIPTION} 文字以内`);
  const e = t.expiresInDays;
  if (e !== 'none' && !(Number.isInteger(e) && e >= 1 && e <= MAX_EXPIRES_IN_DAYS)) {
    throw new RangeError(`expiresInDays は 1〜${MAX_EXPIRES_IN_DAYS} の整数か 'none': ${String(e)}`);
  }
  const q = new URLSearchParams();
  q.set('name', t.name);
  q.set('description', t.description);
  if (t.owner) q.set('target_name', t.owner);
  q.set('expires_in', String(e));
  q.set('contents', t.access);
  q.set('metadata', 'read');
  return `https://github.com/settings/personal-access-tokens/new?${q.toString()}`;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * 鍵の名前に付ける作成日時（端末の時刻で「2026-12-08 2105」）。
 * 作り直すたびに名前が変わるので、GitHub の鍵の一覧で新旧を見分けられ、同じ名前が重ならない。
 * URL に入れても長さが変わらないよう、空白（+ になる）以外の記号は使わない。
 */
export function keyStamp(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/** 説明文に入れるリポジトリの並び。長すぎるときは「ほか N 件」にまとめる */
function repoList(repos: readonly string[], budget: number): string {
  const quoted = repos.map((r) => `「${r}」`);
  for (let n = quoted.length; n > 0; n--) {
    const rest = quoted.length - n;
    const s = quoted.slice(0, n).join('') + (rest ? `（ほか ${rest} 件）` : '');
    if (encodedLength(s) <= budget) return s;
  }
  return `${quoted.length} 件のリポジトリ`;
}

export interface TemplateOptions {
  /** 名前に入れる作成日時（既定は今） */
  now?: Date;
  /** 期限（既定は 1 年 = 366 日） */
  expiresInDays?: TokenExpiry;
  /** PDF 用の鍵で選んでもらうリポジトリ（owner/repo）。分かっていれば作成画面の説明に書く */
  pdfRepos?: readonly string[];
  /** メモ用リポジトリ（owner/repo か repo）。省略すると既定の名前 */
  notesRepo?: string;
}

/** 既定の2つの鍵（PDF 用は読み取りだけ、メモ用はメモ用リポジトリだけ読み書き） */
export function defaultTokenTemplates(opts: TemplateOptions = {}): { pdf: TokenTemplate; notes: TokenTemplate } {
  const stamp = keyStamp(opts.now ?? new Date());
  const expiresInDays = opts.expiresInDays ?? KEY_LIFETIME_DAYS;
  const pdfHead = `${APP_NAME} が PDF を読むための鍵です（読み取りだけ）。Repository access で Only select repositories を選び、`;
  const pdfTail = 'を選んでください。';
  const pdfTarget = opts.pdfRepos?.length
    ? repoList(opts.pdfRepos, MAX_DESCRIPTION - encodedLength(pdfHead + pdfTail))
    : 'PDF を置いたリポジトリ';
  return {
    pdf: {
      name: `${APP_NAME} read PDFs ${stamp}`,
      description: pdfHead + pdfTarget + pdfTail,
      access: 'read',
      expiresInDays,
    },
    notes: {
      name: `${APP_NAME} save notes ${stamp}`,
      description: `${APP_NAME} がメモを保存するための鍵です。Repository access で Only select repositories を選び、メモ用リポジトリ（${opts.notesRepo ?? DEFAULT_NOTES_REPO}）だけを選んでください。`,
      access: 'write',
      expiresInDays,
    },
  };
}

/** リポジトリの作成画面（名前・説明・非公開を入力済み）。利用者は Create repository を押すだけ */
export function newRepoUrl(o: { name: string; description?: string; owner?: string }): string {
  const q = new URLSearchParams();
  q.set('name', o.name);
  if (o.description) q.set('description', o.description);
  q.set('visibility', 'private');
  if (o.owner) q.set('owner', o.owner);
  return `https://github.com/new?${q.toString()}`;
}

/** メモ用リポジトリの作成画面 */
export const notesRepoCreationUrl = (): string =>
  newRepoUrl({ name: DEFAULT_NOTES_REPO, description: `${APP_NAME} のメモ置き場（アプリが自動で書き込みます）` });

export type ExpiryState = 'ok' | 'soon' | 'expired' | 'never';

/**
 * 鍵の期限の知らせ。期限の日付は API の応答ヘッダーにあるが、ブラウザからは読めない（CORS で公開されていない）。
 * そこで、貼り付けた日と作成画面で指定した日数から目安を出す。実際に切れたかどうかは 401 で分かる。
 */
export function expiryStatus(
  createdAt: number,
  expiresInDays: TokenExpiry,
  now: number,
  warnDays = KEY_WARN_DAYS,
): { state: ExpiryState; expiresAt?: number; daysLeft?: number } {
  if (expiresInDays === 'none') return { state: 'never' };
  const expiresAt = createdAt + expiresInDays * DAY_MS;
  if (now >= expiresAt) return { state: 'expired', expiresAt, daysLeft: 0 };
  const daysLeft = Math.ceil((expiresAt - now) / DAY_MS);
  return { state: daysLeft <= warnDays ? 'soon' : 'ok', expiresAt, daysLeft };
}

/**
 * 書き込み用の鍵で見えるリポジトリから、メモ用リポジトリを推測する。
 * 既定の名前があればそれ、なければ非公開リポジトリが1つだけのときにそれ。決められなければ null（一覧から選んでもらう）。
 */
export function guessNotesRepo(
  repos: readonly { fullName: string; private: boolean }[],
  login: string,
  name: string = DEFAULT_NOTES_REPO,
): string | null {
  const want = `${login}/${name}`.toLowerCase();
  const exact = repos.find((r) => r.fullName.toLowerCase() === want);
  if (exact) return exact.fullName;
  const priv = repos.filter((r) => r.private);
  return priv.length === 1 ? (priv[0]?.fullName ?? null) : null;
}

/** iPad に送るリンク。アプリの URL に ?repo=owner/repo を付ける */
export function appLinkForRepo(appUrl: string, owner: string, repo: string): string {
  const u = new URL(appUrl);
  u.hash = '';
  u.searchParams.set('repo', `${owner}/${repo}`);
  return u.toString();
}

/** 起動した URL の ?repo= を読む。無い・読めないなら null */
export function repoFromAppUrl(href: string): RepoLocation | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  const v = u.searchParams.get('repo');
  return v ? parseGitHubLocation(v) : null;
}

export type TokenInput = { ok: true; token: string } | { ok: false; reason: 'empty' | 'url' | 'format' };

/**
 * 貼り付けられた鍵を確かめる。前後の空白や改行は取り除く。
 * fine-grained（github_pat_ で始まる）のほか、古い形式（ghp_ など）も受け付ける。
 */
export function parseTokenInput(text: string): TokenInput {
  const t = text.trim();
  if (!t) return { ok: false, reason: 'empty' };
  if (/^https?:\/\//i.test(t)) return { ok: false, reason: 'url' };
  if (/^github_pat_[A-Za-z0-9_]{20,}$/.test(t) || /^gh[pousr]_[A-Za-z0-9]{20,}$/.test(t)) return { ok: true, token: t };
  return { ok: false, reason: 'format' };
}

/** 画面に出すときの伏せ字（先頭の種類と末尾 4 文字だけ見せる） */
export function maskToken(token: string): string {
  const head = token.startsWith('github_pat_') ? 'github_pat_' : token.slice(0, 4);
  return `${head}…${token.slice(-4)}`;
}
