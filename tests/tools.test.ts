import { describe, expect, it } from 'vitest';
import { beginStroke, DEFAULT_TOOLS, finishStroke, MARKER_COLOR, MARKER_SIZE, normalizeTools, PEN_COLORS, strokePoint, type ToolState } from '../src/ink/tools';
import { parseNotes, serializeNotes } from '../src/notes/format';
import { stroke } from './helpers';

const at = { id: 's1', page: 2, x: 10, y: 20, p: 0.4, isPen: true, now: 1000 };
const tools = (p: Partial<ToolState>): ToolState => ({ ...DEFAULT_TOOLS, ...p });

describe('normalizeTools', () => {
  it('壊れた値や知らない値は既定値にする', () => {
    expect(normalizeTools(undefined)).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools('x')).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools({ tool: 'lasso', color: '#ff00ff', width: 7, pressure: 'yes' })).toEqual(DEFAULT_TOOLS);
    expect(normalizeTools({ width: 1.5 })).toEqual(DEFAULT_TOOLS);
  });
  it('正しい値はそのまま', () => {
    const t: ToolState = { tool: 'eraser', color: PEN_COLORS[2], width: 0, pressure: false };
    expect(normalizeTools(t)).toEqual(t);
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
