import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySnapshot, type InkSnapshot } from '../src/ink/document';
import { NotesFormatError, notesPath, parseNotes, serializeNotes } from '../src/notes/format';
import { mergeSnapshots } from '../src/notes/merge';
import { classifySyncError, NotesSync, type NotesLocal, type NotesRemote, type RemoteFile } from '../src/notes/sync';
import { stroke } from './helpers';

const src = { owner: 'me', repo: 'paper', path: 'main.pdf', commit: 'c'.repeat(40) };
const KEY = `me/paper:main.pdf@${'c'.repeat(40)}`;
const PATH = notesPath(src);

/** GitHub の代わり。sha が食い違えば 409 を返す */
class MemoryRemote implements NotesRemote {
  files = new Map<string, RemoteFile>();
  puts = 0;
  failNext?: { status: number; retryAfterSec?: number };
  beforePut?: () => void;
  private n = 0;

  async get(path: string): Promise<RemoteFile | null> {
    return this.files.get(path) ?? null;
  }

  async put(path: string, text: string, sha: string | null): Promise<{ sha: string }> {
    if (this.failNext) {
      const f = this.failNext;
      this.failNext = undefined;
      throw Object.assign(new Error('failed'), f);
    }
    const hook = this.beforePut;
    this.beforePut = undefined;
    hook?.();
    const cur = this.files.get(path);
    if ((cur?.sha ?? null) !== sha) throw Object.assign(new Error('conflict'), { status: 409 });
    this.puts++;
    const next = { text, sha: `s${++this.n}` };
    this.files.set(path, next);
    return { sha: next.sha };
  }

  ids(path = PATH): string[] {
    const f = this.files.get(path);
    return f ? parseNotes(f.text).snapshot.strokes.map((s) => s.id) : [];
  }
}

class MemoryLocal implements NotesLocal {
  data = new Map<string, InkSnapshot>();
  async load(k: string): Promise<InkSnapshot> {
    return this.data.get(k) ?? emptySnapshot();
  }
  async merge(k: string, incoming: InkSnapshot): Promise<InkSnapshot> {
    const m = mergeSnapshots(await this.load(k), incoming);
    this.data.set(k, m);
    return m;
  }
}

const setup = (opts: ConstructorParameters<typeof NotesSync>[2] = {}) => {
  const remote = new MemoryRemote();
  const local = new MemoryLocal();
  const states: string[] = [];
  const errors: unknown[] = [];
  const sync = new NotesSync(remote, local, {
    onState: (_k, s, e) => {
      states.push(s);
      if (s === 'error') errors.push(e);
    },
    ...opts,
  });
  return { remote, local, sync, states, errors };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('NotesSync', () => {
  it('最後の変更から1分後に1回だけ送る', async () => {
    const { remote, local, sync } = setup();
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    sync.markDirty(KEY, src);
    await vi.advanceTimersByTimeAsync(40_000);
    sync.markDirty(KEY, src);
    await vi.advanceTimersByTimeAsync(59_999);
    await sync.settled();
    expect(remote.puts).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await sync.settled();
    expect(remote.puts).toBe(1);
    expect(remote.ids()).toEqual(['a']);
    expect(sync.state(KEY)).toBe('synced');
  });

  it('書き続けていても、最初の変更から5分で送る', async () => {
    const { remote, local, sync } = setup();
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    // 40 秒おきに書き続ける（1 分の間が空かない）
    for (let t = 0; t < 280_000; t += 40_000) {
      sync.markDirty(KEY, src);
      await vi.advanceTimersByTimeAsync(40_000);
    }
    sync.markDirty(KEY, src); // 280 秒の時点
    await vi.advanceTimersByTimeAsync(19_999);
    await sync.settled();
    expect(remote.puts).toBe(0);
    await vi.advanceTimersByTimeAsync(1); // 300 秒
    await sync.settled();
    expect(remote.puts).toBe(1);
  });

  it('食い違ったら取り直して統合し、やり直す', async () => {
    const { remote, local, sync } = setup();
    remote.files.set(PATH, { text: serializeNotes(src, { strokes: [stroke({ id: 'r', createdAt: 1 })], deleted: {} }), sha: 's0' });
    local.data.set(KEY, { strokes: [stroke({ id: 'a', createdAt: 2 })], deleted: {} });
    // 自分の送信の直前に、別の端末が x を足して書き込んだことにする
    remote.beforePut = () => {
      remote.files.set(PATH, {
        text: serializeNotes(src, { strokes: [stroke({ id: 'r', createdAt: 1 }), stroke({ id: 'x', createdAt: 3 })], deleted: {} }),
        sha: 'other',
      });
    };
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(remote.ids()).toEqual(['r', 'a', 'x']);
    expect((await local.load(KEY)).strokes.map((s) => s.id)).toEqual(['r', 'a', 'x']);
    expect(sync.state(KEY)).toBe('synced');
  });

  it('GitHub 側と同じなら送らない', async () => {
    const { remote, local, sync } = setup();
    remote.files.set(PATH, { text: serializeNotes(src, { strokes: [stroke({ id: 'a' })], deleted: {} }), sha: 's0' });
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(remote.puts).toBe(0);
    expect(sync.state(KEY)).toBe('synced');
  });

  it('失敗したら error にして、30秒後に送り直す', async () => {
    const { remote, local, sync, states } = setup();
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    remote.failNext = { status: 502 };
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(sync.state(KEY)).toBe('error');
    expect(remote.puts).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    await sync.flushAll();
    expect(remote.puts).toBe(1);
    expect(states).toEqual(['dirty', 'syncing', 'error', 'syncing', 'synced']);
  });

  it('認証エラー（401）は自動では送り直さない', async () => {
    const { remote, local, sync } = setup();
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    remote.failNext = { status: 401 };
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(sync.state(KEY)).toBe('error');
    expect(sync.pendingCount).toBe(0);
  });

  it('回数制限は、指定された時間まで待ってから送り直す', async () => {
    const { remote, local, sync } = setup();
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    remote.failNext = { status: 403, retryAfterSec: 120 };
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(sync.state(KEY)).toBe('error');
    await vi.advanceTimersByTimeAsync(119_999);
    await sync.settled();
    expect(remote.puts).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await sync.settled();
    expect(remote.puts).toBe(1);
    expect(sync.state(KEY)).toBe('synced');
  });

  it('GitHub 上のメモが読めない形式（新しい版の形式など）なら上書きせず、自動では送り直さない', async () => {
    const { remote, local, sync, errors } = setup();
    remote.files.set(PATH, { text: '{"format":"roundraft-notes","version":99}', sha: 's0' });
    local.data.set(KEY, { strokes: [stroke({ id: 'a' })], deleted: {} });
    sync.markDirty(KEY, src);
    await sync.flushAll();
    expect(classifySyncError(errors[0])).toBe('format');
    expect(remote.puts).toBe(0);
    expect(remote.files.get(PATH)?.sha).toBe('s0');
    expect(sync.pendingCount).toBe(0);
  });

  it('エラーの種類を見分ける', () => {
    const withStatus = (status: number, extra: object = {}) => Object.assign(new Error('x'), { status }, extra);
    expect(classifySyncError(withStatus(401))).toBe('auth');
    expect(classifySyncError(withStatus(403))).toBe('permission');
    expect(classifySyncError(withStatus(403, { resetAt: new Date(0), retryAfterSec: undefined }))).toBe('rate-limit');
    expect(classifySyncError(withStatus(404))).toBe('not-found');
    expect(classifySyncError(withStatus(409))).toBe('conflict');
    expect(classifySyncError(withStatus(429))).toBe('rate-limit');
    expect(classifySyncError(withStatus(502))).toBe('server');
    expect(classifySyncError(withStatus(400))).toBe('other');
    expect(classifySyncError(new TypeError('Load failed'))).toBe('network');
    expect(classifySyncError(new NotesFormatError('bad'))).toBe('format');
  });

  it('pull は GitHub 上のメモを端末内に取り込む', async () => {
    const { remote, local, sync } = setup();
    remote.files.set(PATH, { text: serializeNotes(src, { strokes: [stroke({ id: 'r' })], deleted: { old: 1 } }), sha: 's0' });
    local.data.set(KEY, { strokes: [stroke({ id: 'old' }), stroke({ id: 'a', createdAt: 5 })], deleted: {} });
    const merged = await sync.pull(KEY, src);
    expect(merged.strokes.map((s) => s.id)).toEqual(['r', 'a']);
    expect(merged.deleted).toEqual({ old: 1 });
  });
});
