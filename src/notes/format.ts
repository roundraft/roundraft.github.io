import type { Pt, Stroke, StrokeKind } from '../ink/types';
import { byCreatedThenId } from '../ink/types';
import type { InkSnapshot } from '../ink/document';
import { round2 } from '../ink/geometry';

/**
 * メモ用リポジトリに置くファイルの形式（版1）。
 * 1つの PDF の1つの版（コミット）につき1ファイル。
 */
export const NOTES_FORMAT = 'roundraft-notes';
export const NOTES_VERSION = 1;

/** どの PDF のどの版のメモか */
export interface SourceRef {
  owner: string;
  repo: string;
  /** リポジトリ内の PDF のパス（例 'paper/main.pdf'） */
  path: string;
  /** その版のコミット SHA（40 文字） */
  commit: string;
}

/** ファイル上の線。点は平らな配列 [x, y, (p,) x, y, (p,) ...] で、小数第2位まで */
export interface WireStroke {
  id: string;
  page: number;
  kind: StrokeKind;
  color: string;
  size: number;
  pressure?: true;
  /** 1点あたりの数（2 = x,y / 3 = x,y,筆圧） */
  dims: 2 | 3;
  pts: number[];
  createdAt: number;
}

export interface NotesFileV1 {
  format: typeof NOTES_FORMAT;
  version: typeof NOTES_VERSION;
  source: SourceRef;
  updatedAt: string;
  strokes: WireStroke[];
  deleted: Record<string, number>;
}

const KINDS: readonly StrokeKind[] = ['ink', 'marker', 'line', 'mline', 'rect', 'ellipse', 'arrow'];

/** メモ用リポジトリ内のファイルパス: v1/<owner>/<repo>/<PDF のパス>/<コミット SHA>.json */
export function notesPath(src: SourceRef): string {
  return ['v1', src.owner, src.repo, ...src.path.split('/').filter(Boolean), `${src.commit}.json`].join('/');
}

function toWire(s: Stroke): WireStroke {
  const dims: 2 | 3 = s.pts.some((p) => p.length === 3) ? 3 : 2;
  const pts: number[] = [];
  for (const p of s.pts) {
    pts.push(round2(p[0]), round2(p[1]));
    if (dims === 3) pts.push(round2(p.length === 3 ? p[2] : 0.5));
  }
  const w: WireStroke = { id: s.id, page: s.page, kind: s.kind, color: s.color, size: round2(s.size), dims, pts, createdAt: s.createdAt };
  if (s.pressure) w.pressure = true;
  return w;
}

function fromWire(w: WireStroke): Stroke {
  const pts: Pt[] = [];
  for (let i = 0; i + w.dims <= w.pts.length; i += w.dims) {
    const x = w.pts[i]!;
    const y = w.pts[i + 1]!;
    pts.push(w.dims === 3 ? [x, y, w.pts[i + 2]!] : [x, y]);
  }
  const s: Stroke = { id: w.id, page: w.page, kind: w.kind, color: w.color, size: w.size, pts, createdAt: w.createdAt };
  if (w.pressure) s.pressure = true;
  return s;
}

const sortedEntries = (o: Record<string, number>): [string, number][] =>
  Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * 文字列にする。同じ内容なら常に同じ文字列になる（並び順を固定）。
 * 差分が読みやすいよう、線は1行に1本で書く。
 */
export function serializeNotes(src: SourceRef, snap: InkSnapshot, now: Date = new Date()): string {
  const strokes = [...snap.strokes].sort(byCreatedThenId).map(toWire);
  const head = {
    format: NOTES_FORMAT,
    version: NOTES_VERSION,
    source: { owner: src.owner, repo: src.repo, path: src.path, commit: src.commit },
    updatedAt: now.toISOString(),
  };
  const headJson = JSON.stringify(head);
  const lines = [
    headJson.slice(0, -1) + ',',
    '"strokes":[',
    strokes.map((w) => JSON.stringify(w)).join(',\n'),
    '],',
    `"deleted":${JSON.stringify(Object.fromEntries(sortedEntries(snap.deleted)))}`,
    '}',
  ];
  return lines.join('\n') + '\n';
}

export interface ParsedNotes {
  source: SourceRef;
  updatedAt: string;
  snapshot: InkSnapshot;
  /** 形式が壊れていて読み飛ばした線の数 */
  skipped: number;
}

export class NotesFormatError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isWireStroke(v: unknown): v is WireStroke {
  if (!isObj(v)) return false;
  return (
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    Number.isInteger(v.page) &&
    (v.page as number) >= 1 &&
    typeof v.kind === 'string' &&
    KINDS.includes(v.kind as StrokeKind) &&
    typeof v.color === 'string' &&
    typeof v.size === 'number' &&
    Number.isFinite(v.size) &&
    (v.dims === 2 || v.dims === 3) &&
    Array.isArray(v.pts) &&
    v.pts.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    typeof v.createdAt === 'number'
  );
}

/** 読み込む。形式や版が違えば NotesFormatError。壊れた線だけなら読み飛ばして数を返す */
export function parseNotes(text: string): ParsedNotes {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new NotesFormatError(`JSON として読めません: ${(e as Error).message}`);
  }
  if (!isObj(raw) || raw.format !== NOTES_FORMAT) throw new NotesFormatError('メモファイルの形式ではありません');
  if (raw.version !== NOTES_VERSION) throw new NotesFormatError(`未対応の版です: ${String(raw.version)}`);
  const src = raw.source;
  if (!isObj(src) || typeof src.owner !== 'string' || typeof src.repo !== 'string' || typeof src.path !== 'string' || typeof src.commit !== 'string') {
    throw new NotesFormatError('source が不正です');
  }
  const strokes: Stroke[] = [];
  let skipped = 0;
  for (const w of Array.isArray(raw.strokes) ? raw.strokes : []) {
    if (isWireStroke(w)) strokes.push(fromWire(w));
    else skipped++;
  }
  const deleted: Record<string, number> = {};
  if (isObj(raw.deleted)) {
    for (const [id, t] of Object.entries(raw.deleted)) if (typeof t === 'number') deleted[id] = t;
  }
  return {
    source: { owner: src.owner, repo: src.repo, path: src.path, commit: src.commit },
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    snapshot: { strokes: strokes.filter((s) => !(s.id in deleted)), deleted },
    skipped,
  };
}
