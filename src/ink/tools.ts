import { round2 } from './geometry';
import type { Pt, Stroke } from './types';

/** 道具（ステップ3で投げ縄と図形を足す） */
export type Tool = 'pen' | 'marker' | 'eraser';

/** 道具の帯で選んでいるもの。端末に覚えておき、次に開いたときも同じ道具で始める */
export interface ToolState {
  tool: Tool;
  /** ペンの色（PEN_COLORS のどれか） */
  color: string;
  /** ペンの太さの段階（PEN_WIDTHS の添字） */
  width: number;
  /** 筆圧を太さに使う（ペンのみ） */
  pressure: boolean;
}

/** 既定の値（docs/spec.md 6.3、7.8） */
export const PEN_COLORS = ['#1b1b1f', '#d62828', '#1d4ed8'] as const;
/** 細・中・太（pt） */
export const PEN_WIDTHS = [1.2, 2.0, 3.2] as const;
export const MARKER_COLOR = '#ffd60a';
/** マーカーの太さ（pt） */
export const MARKER_SIZE = 12;
/** 消しゴムの半径（画面上の CSS px。ページ座標では 10 / 拡大率） */
export const ERASER_RADIUS_PX = 10;

export const DEFAULT_TOOLS: Readonly<ToolState> = { tool: 'pen', color: PEN_COLORS[0], width: 1, pressure: true };

const TOOLS: readonly Tool[] = ['pen', 'marker', 'eraser'];

/** 端末に覚えておいた道具の設定を確かめる。壊れている項目は既定値にする */
export function normalizeTools(v: unknown): ToolState {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const width = o.width;
  return {
    tool: TOOLS.includes(o.tool as Tool) ? (o.tool as Tool) : DEFAULT_TOOLS.tool,
    color: (PEN_COLORS as readonly unknown[]).includes(o.color) ? (o.color as string) : DEFAULT_TOOLS.color,
    width: typeof width === 'number' && Number.isInteger(width) && width >= 0 && width < PEN_WIDTHS.length ? width : DEFAULT_TOOLS.width,
    pressure: typeof o.pressure === 'boolean' ? o.pressure : DEFAULT_TOOLS.pressure,
  };
}

/** 書きかけの線に足す点。筆圧を使う線だけ [x, y, 筆圧]、ほかは [x, y] */
export function strokePoint(s: Pick<Stroke, 'pressure'>, x: number, y: number, p: number): Pt {
  return s.pressure ? [x, y, p] : [x, y];
}

/**
 * ペンを下ろしたときの、書き始めの線。消しゴムなら null。
 * 筆圧を使うのは、筆圧がオンで、本物のペンで書いたときだけ（マウスは筆圧を持たない）。
 * 座標はページ座標（pt）。
 */
export function beginStroke(
  state: ToolState,
  o: { id: string; page: number; x: number; y: number; p: number; isPen: boolean; now: number },
): Stroke | null {
  if (state.tool === 'marker') {
    return { id: o.id, page: o.page, kind: 'marker', color: MARKER_COLOR, size: MARKER_SIZE, pts: [[o.x, o.y]], createdAt: o.now };
  }
  if (state.tool !== 'pen') return null;
  const s: Stroke = { id: o.id, page: o.page, kind: 'ink', color: state.color, size: PEN_WIDTHS[state.width] ?? PEN_WIDTHS[1], pts: [], createdAt: o.now };
  if (state.pressure && o.isPen) s.pressure = true;
  s.pts.push(strokePoint(s, o.x, o.y, o.p));
  return s;
}

/**
 * 書き終えた線を保存する形に整える。
 * - 座標・筆圧・太さを小数第2位で丸める（メモファイルと同じ精度にして、端末内の控えと GitHub に送る内容をそろえる）
 * - 丸めた結果が直前とまったく同じ点は除く
 */
export function finishStroke(s: Stroke): Stroke {
  const pts: Pt[] = [];
  let prev: Pt | undefined;
  for (const q of s.pts) {
    const r: Pt = q.length === 3 ? [round2(q[0]), round2(q[1]), round2(q[2])] : [round2(q[0]), round2(q[1])];
    if (prev && prev.length === r.length && prev.every((v, i) => v === r[i])) continue;
    pts.push(r);
    prev = r;
  }
  return { ...s, size: round2(s.size), pts };
}
