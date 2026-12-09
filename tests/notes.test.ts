import { describe, expect, it } from 'vitest';
import type { InkSnapshot } from '../src/ink/document';
import { NotesFormatError, notesPath, parseNotes, serializeNotes } from '../src/notes/format';
import { mergeSnapshots, sameSnapshot } from '../src/notes/merge';
import { stroke } from './helpers';

const src = { owner: 'me', repo: 'paper', path: 'out/main.pdf', commit: 'a'.repeat(40) };
const date = new Date('2026-12-08T00:00:00Z');

describe('format', () => {
  const s1 = stroke({ id: 'x', pressure: true, pts: [[1.234, 5.678, 0.4567], [2, 3, 0.5]], createdAt: 10 });
  const s2 = stroke({ id: 'y', kind: 'rect', pts: [[0, 0], [10.006, 20]], createdAt: 11 });

  it('置き場所は v1/<owner>/<repo>/<PDFのパス>/<SHA>.json', () => {
    expect(notesPath(src)).toBe(`v1/me/paper/out/main.pdf/${'a'.repeat(40)}.json`);
  });

  it('書いて読むと同じ内容に戻る（座標は小数第2位で丸める）', () => {
    const text = serializeNotes(src, { strokes: [s2, s1], deleted: { z: 99 } }, date);
    const back = parseNotes(text);
    expect(back.source).toEqual(src);
    expect(back.updatedAt).toBe('2026-12-08T00:00:00.000Z');
    expect(back.snapshot.deleted).toEqual({ z: 99 });
    expect(back.snapshot.strokes.map((s) => s.id)).toEqual(['x', 'y']);
    expect(back.snapshot.strokes[0]!.pts).toEqual([
      [1.23, 5.68, 0.46],
      [2, 3, 0.5],
    ]);
    expect(back.snapshot.strokes[0]!.pressure).toBe(true);
    expect(back.snapshot.strokes[1]!.pts).toEqual([
      [0, 0],
      [10.01, 20],
    ]);
  });

  it('同じ内容なら並び順によらず同じ文字列になる', () => {
    const a = serializeNotes(src, { strokes: [s1, s2], deleted: { b: 1, a: 2 } }, date);
    const b = serializeNotes(src, { strokes: [s2, s1], deleted: { a: 2, b: 1 } }, date);
    expect(a).toBe(b);
    expect(() => JSON.parse(a)).not.toThrow();
    expect(a.split('\n').filter((l) => l.startsWith('{"id"'))).toHaveLength(2); // 1行に1本
  });

  it('形式や版が違えばエラー', () => {
    expect(() => parseNotes('not json')).toThrow(NotesFormatError);
    expect(() => parseNotes('{"format":"other"}')).toThrow(NotesFormatError);
    expect(() => parseNotes(JSON.stringify({ format: 'roundraft-notes', version: 2 }))).toThrow(NotesFormatError);
  });

  it('壊れた線は読み飛ばして数える', () => {
    const obj = JSON.parse(serializeNotes(src, { strokes: [s1], deleted: {} }, date));
    obj.strokes.push({ id: 'bad', page: 0 });
    const r = parseNotes(JSON.stringify(obj));
    expect(r.skipped).toBe(1);
    expect(r.snapshot.strokes).toHaveLength(1);
  });

  it('削除済みの ID の線は読み込まない', () => {
    const r = parseNotes(serializeNotes(src, { strokes: [s1, s2], deleted: { x: 1 } }, date));
    expect(r.snapshot.strokes.map((s) => s.id)).toEqual(['y']);
  });
});

describe('mergeSnapshots', () => {
  const A: InkSnapshot = { strokes: [stroke({ id: 'a', createdAt: 1 }), stroke({ id: 'b', createdAt: 2 })], deleted: {} };
  const B: InkSnapshot = { strokes: [stroke({ id: 'b', createdAt: 2 }), stroke({ id: 'c', createdAt: 3 })], deleted: { a: 50 } };
  const C: InkSnapshot = { strokes: [stroke({ id: 'd', createdAt: 4 })], deleted: { c: 70 } };

  it('線の和集合から削除済みを除く', () => {
    const m = mergeSnapshots(A, B);
    expect(m.strokes.map((s) => s.id)).toEqual(['b', 'c']);
    expect(m.deleted).toEqual({ a: 50 });
  });
  it('順番によらない（可換）', () => expect(mergeSnapshots(A, B)).toEqual(mergeSnapshots(B, A)));
  it('何度統合しても同じ（冪等）', () => {
    const m = mergeSnapshots(A, B);
    expect(mergeSnapshots(m, m)).toEqual(m);
    expect(mergeSnapshots(m, A)).toEqual(m);
  });
  it('まとめ方によらない（結合的）', () => {
    expect(mergeSnapshots(mergeSnapshots(A, B), C)).toEqual(mergeSnapshots(A, mergeSnapshots(B, C)));
  });
  it('削除時刻は早い方を残す', () => {
    expect(mergeSnapshots({ strokes: [], deleted: { x: 5 } }, { strokes: [], deleted: { x: 3 } }).deleted).toEqual({ x: 3 });
  });
  it('sameSnapshot は ID の集合で比べる', () => {
    expect(sameSnapshot(mergeSnapshots(A, B), mergeSnapshots(B, A))).toBe(true);
    expect(sameSnapshot(A, B)).toBe(false);
  });
});
