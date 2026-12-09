import type { InkDBHandle } from './db';
import { KEY_LIFETIME_DAYS, type TokenExpiry } from '../github/setup';
import { normalizeTools, type ToolState } from '../ink/tools';

/**
 * 設定（IndexedDB の settings ストア）。キーごとに型を決めて読み書きする。
 * 鍵（トークン）はここにだけ置く。ログ・URL・エラーメッセージ・同期ファイルには出さない（docs/spec.md 4.4）。
 */

export type KeyKind = 'pdf' | 'notes';

export interface KeyRecord {
  /** 鍵そのもの */
  value: string;
  /** 貼り付けた日時（期限の目安の起点） */
  savedAt: number;
  /** 作成画面で指定した期限（日） */
  expiresInDays: TokenExpiry;
}

export interface SetupState {
  /** 設定の案内を終えたか */
  done: boolean;
}

const KEYS = {
  key: (k: KeyKind) => `key.${k}`,
  setup: 'setup',
  lastRoute: 'lastRoute',
  snooze: (k: KeyKind) => `snooze.${k}`,
  tools: 'ink.tools',
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export async function getKey(db: InkDBHandle, kind: KeyKind): Promise<KeyRecord | null> {
  const v = await db.get('settings', KEYS.key(kind));
  if (!isObj(v) || typeof v.value !== 'string' || typeof v.savedAt !== 'number') return null;
  const e = v.expiresInDays;
  return { value: v.value, savedAt: v.savedAt, expiresInDays: e === 'none' || typeof e === 'number' ? e : KEY_LIFETIME_DAYS };
}

export async function setKey(db: InkDBHandle, kind: KeyKind, value: string, now = Date.now(), expiresInDays: TokenExpiry = KEY_LIFETIME_DAYS): Promise<void> {
  const rec: KeyRecord = { value, savedAt: now, expiresInDays };
  await db.put('settings', rec, KEYS.key(kind));
  await db.delete('settings', KEYS.snooze(kind));
}

export async function clearKey(db: InkDBHandle, kind: KeyKind): Promise<void> {
  await db.delete('settings', KEYS.key(kind));
  await db.delete('settings', KEYS.snooze(kind));
}

export async function getSetup(db: InkDBHandle): Promise<SetupState> {
  const v = await db.get('settings', KEYS.setup);
  return { done: isObj(v) && v.done === true };
}

export async function setSetup(db: InkDBHandle, s: SetupState): Promise<void> {
  await db.put('settings', s, KEYS.setup);
}

export async function getLastRoute(db: InkDBHandle): Promise<string | null> {
  const v = await db.get('settings', KEYS.lastRoute);
  return typeof v === 'string' ? v : null;
}

export async function setLastRoute(db: InkDBHandle, hash: string): Promise<void> {
  await db.put('settings', hash, KEYS.lastRoute);
}

/** 鍵の作り直しの知らせを「あとで」にした期限（この時刻までは出さない） */
export async function getSnooze(db: InkDBHandle, kind: KeyKind): Promise<number> {
  const v = await db.get('settings', KEYS.snooze(kind));
  return typeof v === 'number' ? v : 0;
}

export async function setSnooze(db: InkDBHandle, kind: KeyKind, until: number): Promise<void> {
  await db.put('settings', until, KEYS.snooze(kind));
}

/** 道具の帯で最後に選んだもの（次に開いたときも同じ道具で始める） */
export async function getInkTools(db: InkDBHandle): Promise<ToolState> {
  return normalizeTools(await db.get('settings', KEYS.tools));
}

export async function setInkTools(db: InkDBHandle, s: ToolState): Promise<void> {
  await db.put('settings', { ...s }, KEYS.tools);
}
