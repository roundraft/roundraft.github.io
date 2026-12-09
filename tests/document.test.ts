import { describe, expect, it } from 'vitest';
import { InkDocument } from '../src/ink/document';
import { seqIds, stroke } from './helpers';

const makeDoc = () => {
  let t = 1000;
  return new InkDocument(seqIds(), () => t++);
};

describe('InkDocument', () => {
  it('追加→取り消しで削除済みになり、やり直しは新しい ID で戻る', () => {
    const d = makeDoc();
    const s = stroke({ id: 'a', pts: [[1, 1], [2, 2]] });
    d.commit({ add: [s] });
    expect(d.page(1).map((x) => x.id)).toEqual(['a']);
    d.undo();
    expect(d.page(1)).toEqual([]);
    expect(d.deleted.has('a')).toBe(true);
    d.redo();
    const back = d.page(1);
    expect(back).toHaveLength(1);
    expect(back[0]!.id).not.toBe('a');
    expect(back[0]!.pts).toEqual(s.pts);
  });

  it('消しゴム→取り消しで、同じ中身が新しい ID で戻る', () => {
    const d = makeDoc();
    d.commit({ add: [stroke({ id: 'a', color: '#d62828', createdAt: 5 })] });
    d.commit({ remove: ['a'] });
    expect(d.page(1)).toEqual([]);
    d.undo();
    const back = d.page(1);
    expect(back).toHaveLength(1);
    expect(back[0]!.color).toBe('#d62828');
    expect(back[0]!.createdAt).toBe(5);
    expect(back[0]!.id).not.toBe('a');
  });

  it('変形は元を消して新しい線を足し、取り消すと元の中身が戻る', () => {
    const d = makeDoc();
    d.commit({ add: [stroke({ id: 'a', pts: [[0, 0], [10, 0]] })] });
    const applied = d.transform(['a'], { ox: 0, oy: 0, k: 2, dx: 5, dy: 0 });
    expect(applied.removed.map((s) => s.id)).toEqual(['a']);
    const moved = d.page(1)[0]!;
    expect(moved.pts).toEqual([
      [5, 0],
      [25, 0],
    ]);
    expect(moved.size).toBe(4);
    d.undo();
    const back = d.page(1)[0]!;
    expect(back.pts).toEqual([
      [0, 0],
      [10, 0],
    ]);
    expect(back.id).not.toBe('a');
    expect(d.deleted.has(moved.id)).toBe(true);
  });

  it('削除済みの ID の線は足しても無視される', () => {
    const d = makeDoc();
    d.commit({ add: [stroke({ id: 'a' })] });
    d.commit({ remove: ['a'] });
    d.commit({ add: [stroke({ id: 'a' })] });
    expect(d.page(1)).toEqual([]);
  });

  it('absorb は取り消し履歴に積まずに取り込む', () => {
    const d = makeDoc();
    d.commit({ add: [stroke({ id: 'a' })] });
    const r = d.absorb({ strokes: [stroke({ id: 'b', createdAt: 1 })], deleted: { a: 1 } });
    expect(r.added.map((s) => s.id)).toEqual(['b']);
    expect(r.removed.map((s) => s.id)).toEqual(['a']);
    expect(d.page(1).map((s) => s.id)).toEqual(['b']);
    d.undo(); // 取り消せるのは自分の追加（a）だけ。a はもう無いので何も変わらない
    expect(d.page(1).map((s) => s.id)).toEqual(['b']);
  });

  it('snapshot の並びは作成時刻と ID で決まる', () => {
    const d = makeDoc();
    d.commit({ add: [stroke({ id: 'b', createdAt: 2 }), stroke({ id: 'a', createdAt: 2 }), stroke({ id: 'c', createdAt: 1 })] });
    expect(d.snapshot().strokes.map((s) => s.id)).toEqual(['c', 'a', 'b']);
  });
});
