/** 点: [x, y] または [x, y, 筆圧(0〜1)]。座標は PDF ページ座標（pt）。 */
export type Pt = [number, number] | [number, number, number];
export type Vec = [number, number];

export type StrokeKind = 'ink' | 'marker' | 'line' | 'mline' | 'rect' | 'ellipse' | 'arrow';

/**
 * 線1本。作ったあとは中身を変えない（イミュータブル）。
 * 移動・拡大縮小、取り消しによる復活は、新しい ID の線として作り直す。
 * この約束が、同期の統合（両方の線の和集合から削除済み ID を除く）を成り立たせている。
 */
export interface Stroke {
  id: string;
  /** 1 始まりのページ番号 */
  page: number;
  kind: StrokeKind;
  /** '#rrggbb' */
  color: string;
  /** 太さ（pt） */
  size: number;
  /** 筆圧を太さに使うか（ink のみ意味を持つ） */
  pressure?: boolean;
  /**
   * PDF ページ座標（pt）。pdf.js の scale 1 のビューポート座標で、左上が原点、y は下向き。
   * ink / marker は点列、それ以外（line, mline, rect, ellipse, arrow）は [始点, 終点] の2点。
   */
  pts: Pt[];
  /** 作成時刻（epoch ms）。描く順番（重なり順）に使う */
  createdAt: number;
}

/** マーカー系（下の文字を透かすため、ペンより先に描く） */
export const isMarker = (s: Pick<Stroke, 'kind'>): boolean => s.kind === 'marker' || s.kind === 'mline';

/** 端点2つだけで表す種類か */
export const isTwoPoint = (s: Pick<Stroke, 'kind'>): boolean => s.kind !== 'ink' && s.kind !== 'marker';

/** 重なり順（作成時刻、同じなら ID）で並べる比較関数 */
export const byCreatedThenId = (a: Stroke, b: Stroke): number =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
