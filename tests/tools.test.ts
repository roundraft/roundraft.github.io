import { describe, expect, it } from 'vitest';
import { beginShape, beginStroke, DEFAULT_TOOLS, finishStroke, MARKER_COLOR, MARKER_SIZE, nextShape, normalizeTools, PEN_COLORS, strokePoint, toStraight, type ToolState } from '../src/ink/tools';
import { parseNotes, serializeNotes } from '../src/notes/format';
import { stroke } from './helpers';

const at = { id: 's1', page: 2, x: 10, y: 20, p: 0.4, isPen: true, now: 1000 };
const tools = (p: Partial<ToolState>): ToolState => ({ ...DEFAULT_TOOLS, ...p });

describe('normalizeTools', () => {
  it('壊れた値や知らない値は既定値にする', () => {
    expect(normalizeTools(undefined)).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools('x')).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools({ tool: 'laser', color: '#ff00ff', width: 7, pressure: 'yes', shape: 'star' })).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools({ width: 1.5 })).toEqual(DEFAULT_TOOLS);
  });
  it('正しい値はそのまま', () => {
    const t: ToolState = { tool: 'eraser', color: PEN_COLORS[2], width: 0, pressure: false, shape: 'ellipse' };
    expect(normalizeTools(t)).toEqual(t);
    expect(normalizeTools({ ...t, tool: 'lasso' }).tool).toBe('lasso');
    expect(normalizeTools({ ...t, tool: 'shape', shape: 'arrow' })).toMatchObject({ tool: 'shape', shape: 'arrow' });
  });
  it('前の版で覚えた設定（図形の項目が無い）も読める', () => {
    expect(normalizeTools({ tool: 'marker', color: PEN_COLORS[1], width: 2, pressure: false })).toEqual({ tool: 'marker', color: PEN_COLORS[1], width: 2, pressure: false, shape: 'rect' });
  });
});

describe('図形', () => {
  it('帯の「図形」を押すたびに四角→円→矢印→四角', () => {
    expect(nextShape('rect')).toBe('ellipse');
    expect(nextShape('ellipse')).toBe('arrow');
    expect(nextShape('arrow')).toBe('rect');
  });
  it('書き始めは始点と終点が同じ。色と太さはペンと同じ', () => {
    const s = beginShape(tools({ tool: 'shape', shape: 'ellipse', color: PEN_COLORS[2], width: 0 }), { id: 'r1', page: 3, x: 5, y: 6, now: 7 });
    expect(s).toEqual({ id: 'r1', page: 3, kind: 'ellipse', color: PEN_COLORS[2], size: 1.2, pts: [[5, 6], [5, 6]], createdAt: 7 });
  });
  it('書く道具でないと線を作らない（投げ縄・図形は別の処理）', () => {
    expect(beginStroke(tools({ tool: 'lasso' }), at)).toBeNull();
    expect(beginStroke(tools({ tool: 'shape' }), at)).toBeNull();
  });
});

describe('toStraight（直線への整形）', () => {
  const a: [number, number] = [10, 20];
  const b: [number, number] = [110, 22];
  it('ペンは line になり、筆圧ありなら太さを 0.85 倍にする。点は端点2つだけ', () => {
    const s = toStraight(stroke({ id: 'x', kind: 'ink', size: 2, pressure: true, pts: [[10, 20, 0.5], [60, 21, 0.6], [110, 22, 0.4]] }), [a, b]);
    expect(s).toEqual({ id: 'x', page: 1, kind: 'line', color: '#1b1b1f', size: 1.7, pts: [a, b], createdAt: 0 });
  });
  it('筆圧なしのペンは太さそのまま、マーカーは mline', () => {
    expect(toStraight(stroke({ id: 'x', kind: 'ink', size: 2 }), [a, b]).size).toBe(2);
    const m = toStraight(stroke({ id: 'y', kind: 'marker', size: 12, color: MARKER_COLOR }), [a, b]);
    expect(m).toMatchObject({ kind: 'mline', size: 12, color: MARKER_COLOR, pts: [a, b] });
  });
});

describe('beginStroke', () => {
  it('ペン: 色と太さ（中 = 2pt）。筆圧ありなら点は [x, y, 筆圧]', () => {
    const s = beginStroke(tools({ color: PEN_COLORS[1] }), at);
    expect(s).toEqual({ id: 's1', page: 2, kind: 'ink', color: PEN_COLORS[1], size: 2, pressure: true, pts: [[10, 20, 0.4]], createdAt: 1000 });
  });
  it('ペン: 筆圧オフ、またはマウスなら筆圧を使わず、点は [x, y]', () => {
    const off = beginStroke(tools({ pressure: false, width: 2 }), at)!;
    expect(off.pressure).toBeUndefined();
    expect(off.size).toBe(3.2);
    expect(off.pts).toEqual([[10, 20]]);
    const mouse = beginStroke(tools({}), { ...at, isPen: false })!;
    expect(mouse.pressure).toBeUndefined();
    expect(mouse.pts).toEqual([[10, 20]]);
  });
  it('マーカー: 黄色・12pt、筆圧は使わない', () => {
    const s = beginStroke(tools({ tool: 'marker' }), at)!;
    expect(s.kind).toBe('marker');
    expect(s.color).toBe(MARKER_COLOR);
    expect(s.size).toBe(MARKER_SIZE);
    expect(s.pressure).toBeUndefined();
    expect(s.pts).toEqual([[10, 20]]);
  });
  it('消しゴムは線を作らない', () => {
    expect(beginStroke(tools({ tool: 'eraser' }), at)).toBeNull();
  });
});

describe('strokePoint', () => {
  it('筆圧を使う線だけ3つ目に筆圧を持つ', () => {
    expect(strokePoint({ pressure: true }, 1, 2, 0.3)).toEqual([1, 2, 0.3]);
    expect(strokePoint({}, 1, 2, 0.3)).toEqual([1, 2]);
  });
});

describe('finishStroke', () => {
  it('小数第2位で丸め、丸めて同じになった続きの点を除く', () => {
    const s = stroke({ id: 'a', size: 2.004, pressure: true, pts: [[1.234, 5.678, 0.4444], [1.2341, 5.6779, 0.4441], [2, 3, 0.5]] });
    const f = finishStroke(s);
    expect(f.pts).toEqual([[1.23, 5.68, 0.44], [2, 3, 0.5]]);
    expect(f.size).toBe(2);
    expect(f.id).toBe('a');
  });
  it('1点だけ（点を打った）でも残す', () => {
    expect(finishStroke(stroke({ id: 'a', pts: [[3.333, 4.444]] })).pts).toEqual([[3.33, 4.44]]);
  });
  it('元の線は変えない', () => {
    const s = stroke({ id: 'a', pts: [[1.234, 5.678]] });
    finishStroke(s);
    expect(s.pts).toEqual([[1.234, 5.678]]);
  });
  it('メモファイルに書いて読み戻しても同じ内容になる', () => {
    const f = finishStroke(stroke({ id: 'a', pressure: true, size: 1.2, pts: [[10.126, 20.874, 0.333], [11.5, 22.25, 0.5], [12.005, 23.995, 0.875]] }));
    const src = { owner: 'me', repo: 'paper', path: 'main.pdf', commit: 'c'.repeat(40) };
    const back = parseNotes(serializeNotes(src, { strokes: [f], deleted: {} })).snapshot.strokes[0];
    expect(back).toEqual(f);
  });
});
