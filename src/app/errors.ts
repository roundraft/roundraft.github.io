/**
 * GitHub との通信の失敗を、画面で伝える種類に分ける（メモの同期の分類は notes/sync.ts の classifySyncError）。
 * - offline: 端末がオフライン、または通信そのものが失敗した
 * - auth: 鍵が正しくないか期限切れ（401）
 * - not-found: リポジトリやファイルが無い、または鍵でそのリポジトリが選ばれていない（404）
 * - forbidden: 権限が足りない（回数制限でない 403）
 * - rate-limit: 回数制限（解除時刻があれば resetAt）
 * - too-large: ファイルが大きすぎる（GitHub の API で取れるのは 100MB まで）
 * - server: GitHub 側の一時的な障害（5xx）
 * - other: その他
 */
export type FetchErrorKind = 'offline' | 'auth' | 'not-found' | 'forbidden' | 'rate-limit' | 'too-large' | 'server' | 'other';

export interface FetchErrorInfo {
  kind: FetchErrorKind;
  resetAt?: Date;
}

const statusOf = (e: unknown): number | undefined =>
  typeof e === 'object' && e !== null && 'status' in e && typeof (e as { status: unknown }).status === 'number'
    ? (e as { status: number }).status
    : undefined;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : '');

export function classifyFetchError(e: unknown, now = Date.now()): FetchErrorInfo {
  if (typeof e === 'object' && e !== null && ('resetAt' in e || 'retryAfterSec' in e)) {
    const r = e as { resetAt?: unknown; retryAfterSec?: unknown };
    if (typeof r.retryAfterSec === 'number' && Number.isFinite(r.retryAfterSec)) return { kind: 'rate-limit', resetAt: new Date(now + r.retryAfterSec * 1000) };
    if (r.resetAt instanceof Date) return { kind: 'rate-limit', resetAt: r.resetAt };
    return { kind: 'rate-limit' };
  }
  const s = statusOf(e);
  if (s === undefined) return { kind: 'offline' };
  if (/too[_ ]large/i.test(messageOf(e))) return { kind: 'too-large' };
  if (s === 401) return { kind: 'auth' };
  if (s === 404) return { kind: 'not-found' };
  if (s === 403) return { kind: 'forbidden' };
  if (s === 429) return { kind: 'rate-limit' };
  if (s >= 500) return { kind: 'server' };
  return { kind: 'other' };
}
