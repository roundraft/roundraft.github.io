import { emptySnapshot, type InkSnapshot } from '../ink/document';
import { NotesFormatError, notesPath, parseNotes, serializeNotes, type SourceRef } from './format';
import { mergeSnapshots, sameSnapshot } from './merge';

/** GitHub 上のメモファイル */
export interface RemoteFile {
  text: string;
  /** ファイルの blob SHA。更新時に必要 */
  sha: string;
}

/** メモの置き場所（GitHub 実装は github-remote.ts） */
export interface NotesRemote {
  get(path: string): Promise<RemoteFile | null>;
  /** sha は更新時に必須、新規作成なら null。食い違いは status 409 / 422 のエラーで返る */
  put(path: string, text: string, sha: string | null, message: string): Promise<{ sha: string }>;
}

/** 端末内の保存（IndexedDB 実装は store/db.ts） */
export interface NotesLocal {
  load(key: string): Promise<InkSnapshot>;
  /** 受け取った内容を端末内の今の内容と統合して保存し、統合結果を返す */
  merge(key: string, incoming: InkSnapshot): Promise<InkSnapshot>;
}

export type SyncState = 'synced' | 'dirty' | 'syncing' | 'error';

type TimerHandle = ReturnType<typeof setTimeout>;

/** 既定の送信間隔。GitHub への書き込みを行儀よく間引く（docs/spec.md 5） */
export const DEFAULT_IDLE_MS = 60_000;
export const DEFAULT_MAX_WAIT_MS = 300_000;

export interface SyncOptions {
  /** 最後の変更からこの時間たったら送る（既定 1 分） */
  idleMs?: number;
  /** 最初の変更からこの時間たったら、書き続けていても送る（既定 5 分） */
  maxWaitMs?: number;
  /** 食い違いのやり直し回数 */
  maxRetries?: number;
  /** 失敗したときに再送するまでの時間（回数制限のときは、指定された時刻か 1 分のうち長い方まで待つ） */
  retryMs?: number;
  now?: () => number;
  onState?: (key: string, state: SyncState, error?: unknown) => void;
  /** 食い違いかどうか（既定: status が 409 か 422） */
  isConflict?: (e: unknown) => boolean;
  /** 自動で再送してよいエラーか（既定: classifySyncError が rate-limit・conflict・network・server のもの） */
  isRetryable?: (e: unknown) => boolean;
}

const statusOf = (e: unknown): number | undefined =>
  typeof e === 'object' && e !== null && 'status' in e && typeof (e as { status: unknown }).status === 'number'
    ? (e as { status: number }).status
    : undefined;

/** 回数制限のエラー（client.ts の RateLimitError と同じ形）か */
const isRateLimited = (e: unknown): boolean => typeof e === 'object' && e !== null && ('resetAt' in e || 'retryAfterSec' in e);

/** 回数制限の解除までの時間（応答に書かれていれば） */
function retryHintMs(e: unknown, now: number): number | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const r = e as { retryAfterSec?: unknown; resetAt?: unknown };
  if (typeof r.retryAfterSec === 'number' && Number.isFinite(r.retryAfterSec)) return r.retryAfterSec * 1000;
  if (r.resetAt instanceof Date) return r.resetAt.getTime() - now;
  return undefined;
}

/**
 * 同期エラーの種類。画面の文言と、自動で送り直すかどうかの判断に使う。
 * - auth: 鍵が無効か期限切れ（401）。鍵の作り直しを案内する
 * - permission: 鍵にメモ用リポジトリへの書き込み権限がない（回数制限でない 403）
 * - not-found: メモ用リポジトリが無いか、鍵でそのリポジトリが選ばれていない（404）
 * - format: GitHub 上のメモファイルが壊れているか、新しい形式（アプリの更新を案内する。上書きはしない）
 * - rate-limit / conflict / network / server: 一時的なもの。自動で送り直す
 * - other: その他の 4xx。自動では送り直さず、画面の「再送」に任せる
 */
export type SyncErrorKind = 'auth' | 'permission' | 'not-found' | 'format' | 'rate-limit' | 'conflict' | 'network' | 'server' | 'other';

export function classifySyncError(e: unknown): SyncErrorKind {
  if (e instanceof NotesFormatError) return 'format';
  if (isRateLimited(e)) return 'rate-limit';
  const s = statusOf(e);
  if (s === undefined) return 'network';
  if (s === 401) return 'auth';
  if (s === 403) return 'permission';
  if (s === 404) return 'not-found';
  if (s === 409 || s === 422) return 'conflict';
  if (s === 429) return 'rate-limit';
  if (s === 408 || s >= 500) return 'server';
  return 'other';
}

const AUTO_RETRY: ReadonlySet<SyncErrorKind> = new Set<SyncErrorKind>(['rate-limit', 'conflict', 'network', 'server']);

interface Pending {
  src: SourceRef;
  firstDirtyAt: number;
  timer: TimerHandle | null;
}

/**
 * 端末内を先に保存し、GitHub へは間引いて送る同期係。
 * - 送信は1件ずつ順番に行う（ファイル更新 API は並列だと衝突するため）
 * - 送る前に GitHub 上の最新を取って統合し、食い違ったら取り直してやり直す
 * - 自動で送り直さないエラー（鍵の期限切れなど）のあとは、端末内の未送信の印（db.ts の sync ストア）が残る。
 *   利用者が対処したら、listDirty の各版で markDirty を呼び直し、flushAll する
 */
export class NotesSync {
  private readonly pending = new Map<string, Pending>();
  private readonly states = new Map<string, SyncState>();
  private chain: Promise<void> = Promise.resolve();
  private readonly idleMs: number;
  private readonly maxWaitMs: number;
  private readonly maxRetries: number;
  private readonly retryMs: number;
  private readonly now: () => number;
  private readonly isConflict: (e: unknown) => boolean;
  private readonly isRetryable: (e: unknown) => boolean;

  constructor(
    private readonly remote: NotesRemote,
    private readonly local: NotesLocal,
    private readonly opts: SyncOptions = {},
  ) {
    this.idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
    this.maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.maxRetries = opts.maxRetries ?? 3;
    this.retryMs = opts.retryMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.isConflict = opts.isConflict ?? ((e) => statusOf(e) === 409 || statusOf(e) === 422);
    this.isRetryable = opts.isRetryable ?? ((e) => AUTO_RETRY.has(classifySyncError(e)));
  }

  state(key: string): SyncState {
    return this.states.get(key) ?? 'synced';
  }

  /** 線を書いた・消した直後に呼ぶ（端末内への保存は呼び出し側が先に済ませておく） */
  markDirty(key: string, src: SourceRef): void {
    const now = this.now();
    const p = this.pending.get(key) ?? { src, firstDirtyAt: now, timer: null };
    p.src = src;
    if (p.timer) clearTimeout(p.timer);
    const delay = Math.max(0, Math.min(this.idleMs, p.firstDirtyAt + this.maxWaitMs - now));
    p.timer = setTimeout(() => void this.enqueuePush(key), delay);
    this.pending.set(key, p);
    this.setState(key, 'dirty');
  }

  /**
   * 未送信をすぐ送る。呼ぶ場面: 画面を離れるとき（visibilitychange で hidden、pagehide）、
   * オンラインに戻ったとき（online）、ビューアを閉じたとき、保存状態の表示をタップしたとき
   */
  flushAll(): Promise<void> {
    for (const [key, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.timer = null;
      void this.enqueuePush(key);
    }
    return this.chain;
  }

  /** 版を開いたときに、GitHub 上のメモを端末内へ取り込む。統合結果を返す */
  pull(key: string, src: SourceRef): Promise<InkSnapshot> {
    let result: InkSnapshot = emptySnapshot();
    const task = async () => {
      const file = await this.remote.get(notesPath(src));
      result = await this.local.merge(key, file ? parseNotes(file.text).snapshot : emptySnapshot());
    };
    this.chain = this.chain.then(task, task);
    return this.chain.then(() => result);
  }

  /** 送信待ちの版の数 */
  get pendingCount(): number {
    return this.pending.size;
  }

  /** 今積まれている送信・取り込みが終わるのを待つ（新しく送りはしない。失敗しても reject しない） */
  settled(): Promise<void> {
    return this.chain.then(
      () => undefined,
      () => undefined,
    );
  }

  private enqueuePush(key: string): Promise<void> {
    const task = () => this.push(key);
    this.chain = this.chain.then(task, task);
    return this.chain;
  }

  private async push(key: string): Promise<void> {
    const p = this.pending.get(key);
    if (!p) return;
    this.pending.delete(key);
    if (p.timer) clearTimeout(p.timer);
    this.setState(key, 'syncing');
    const path = notesPath(p.src);
    try {
      for (let attempt = 0; ; attempt++) {
        const file = await this.remote.get(path);
        const remoteSnap = file ? parseNotes(file.text).snapshot : emptySnapshot();
        const merged = await this.local.merge(key, remoteSnap);
        if (file && sameSnapshot(merged, remoteSnap)) break;
        try {
          const message = `notes: ${p.src.owner}/${p.src.repo}/${p.src.path}@${p.src.commit.slice(0, 7)}`;
          await this.remote.put(path, serializeNotes(p.src, merged, new Date(this.now())), file?.sha ?? null, message);
          break;
        } catch (e) {
          if (this.isConflict(e) && attempt < this.maxRetries) continue;
          throw e;
        }
      }
      if (!this.pending.has(key)) this.setState(key, 'synced');
    } catch (e) {
      this.setState(key, 'error', e);
      if (this.isRetryable(e) && !this.pending.has(key)) {
        const retry: Pending = { src: p.src, firstDirtyAt: this.now(), timer: null };
        retry.timer = setTimeout(() => void this.enqueuePush(key), this.retryDelayMs(e));
        this.pending.set(key, retry);
      }
    }
  }

  /** 再送までの時間。回数制限のときは、指定された時刻（なければ 1 分）より前には送らない */
  private retryDelayMs(e: unknown): number {
    if (classifySyncError(e) !== 'rate-limit') return this.retryMs;
    return Math.max(this.retryMs, retryHintMs(e, this.now()) ?? 60_000);
  }

  private setState(key: string, state: SyncState, error?: unknown): void {
    this.states.set(key, state);
    this.opts.onState?.(key, state, error);
  }
}
