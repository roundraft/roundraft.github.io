import { byCreatedThenId, type Stroke } from './types';
import { transformStroke, type Transform } from './transform';

/** 1つの版のメモ全体（同期ファイルの中身と対応する） */
export interface InkSnapshot {
  strokes: Stroke[];
  /** 削除済みの線の ID → 削除時刻（epoch ms）。一度入った ID は二度と使わない */
  deleted: Record<string, number>;
}

export const emptySnapshot = (): InkSnapshot => ({ strokes: [], deleted: {} });

/** 操作: 足す線と、消す線の ID */
export interface Op {
  add?: readonly Stroke[];
  remove?: readonly string[];
}

/** 実際に起きた変化。取り消しのために、消えた線の中身も持つ */
export interface Applied {
  added: Stroke[];
  removed: Stroke[];
}

export type IdGen = () => string;

/** 64 ビットのランダムな 16 進文字列 */
export const randomId: IdGen = () => {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * 1つの版のメモを持つ。取り消し・やり直しもここで扱う。
 *
 * 約束:
 * - 線の中身は変えない。変形は「元を消して、新しい ID の線を足す」
 * - 消した ID は deleted に残し、同じ ID の線は二度と足さない
 * - 取り消しで線を戻すときは、同じ中身で新しい ID を振る
 */
export class InkDocument {
  readonly strokes = new Map<string, Stroke>();
  readonly deleted = new Map<string, number>();
  private undoStack: Applied[] = [];
  private redoStack: Applied[] = [];

  constructor(
    private readonly newId: IdGen = randomId,
    private readonly now: () => number = Date.now,
    snapshot?: InkSnapshot,
  ) {
    if (snapshot) this.load(snapshot);
  }

  /** 保存済みの内容を読み込む（取り消し履歴は空になる） */
  load(snap: InkSnapshot): void {
    this.strokes.clear();
    this.deleted.clear();
    for (const [id, t] of Object.entries(snap.deleted)) this.deleted.set(id, t);
    for (const s of snap.strokes) if (!this.deleted.has(s.id)) this.strokes.set(s.id, s);
    this.undoStack = [];
    this.redoStack = [];
  }

  snapshot(): InkSnapshot {
    return {
      strokes: [...this.strokes.values()].sort(byCreatedThenId),
      deleted: Object.fromEntries([...this.deleted.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    };
  }

  /** あるページの線を重なり順で返す */
  page(page: number): Stroke[] {
    return [...this.strokes.values()].filter((s) => s.page === page).sort(byCreatedThenId);
  }

  makeId(): string {
    return this.newId();
  }

  /** 利用者の操作として適用し、取り消し履歴に積む */
  commit(op: Op): Applied {
    const applied = this.apply(op);
    if (applied.added.length || applied.removed.length) {
      this.undoStack.push(applied);
      this.redoStack = [];
    }
    return applied;
  }

  /** 選んだ線を変形する（元の線を消し、新しい ID の線を足す） */
  transform(ids: readonly string[], t: Transform): Applied {
    const add: Stroke[] = [];
    for (const id of ids) {
      const s = this.strokes.get(id);
      if (s) add.push(transformStroke(s, t, this.newId()));
    }
    return this.commit({ remove: ids, add });
  }

  /** 同期で受け取った内容を取り込む（取り消し履歴には積まない） */
  absorb(snap: InkSnapshot): Applied {
    for (const [id, t] of Object.entries(snap.deleted)) {
      if (!this.deleted.has(id)) this.deleted.set(id, t);
    }
    const removed: Stroke[] = [];
    for (const id of Object.keys(snap.deleted)) {
      const s = this.strokes.get(id);
      if (s) {
        this.strokes.delete(id);
        removed.push(s);
      }
    }
    const added: Stroke[] = [];
    for (const s of snap.strokes) {
      if (this.deleted.has(s.id) || this.strokes.has(s.id)) continue;
      this.strokes.set(s.id, s);
      added.push(s);
    }
    return { added, removed };
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): Applied | null {
    const a = this.undoStack.pop();
    if (!a) return null;
    const b = this.apply(this.invert(a));
    this.redoStack.push(b);
    return b;
  }

  redo(): Applied | null {
    const b = this.redoStack.pop();
    if (!b) return null;
    const a = this.apply(this.invert(b));
    this.undoStack.push(a);
    return a;
  }

  private apply(op: Op): Applied {
    const added: Stroke[] = [];
    const removed: Stroke[] = [];
    const t = this.now();
    for (const id of op.remove ?? []) {
      const s = this.strokes.get(id);
      if (!s) continue;
      this.strokes.delete(id);
      this.deleted.set(id, t);
      removed.push(s);
    }
    for (const s of op.add ?? []) {
      if (this.deleted.has(s.id) || this.strokes.has(s.id)) continue;
      this.strokes.set(s.id, s);
      added.push(s);
    }
    return { added, removed };
  }

  private invert(a: Applied): Op {
    return {
      remove: a.added.map((s) => s.id),
      add: a.removed.map((s) => ({ ...s, id: this.newId() })),
    };
  }
}
