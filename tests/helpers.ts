import type { Stroke } from '../src/ink/types';

/** テスト用の線（指定しなかった項目は既定値） */
export const stroke = (p: Partial<Stroke> & { id: string }): Stroke => ({
  page: 1,
  kind: 'ink',
  color: '#1b1b1f',
  size: 2,
  pts: [[0, 0]],
  createdAt: 0,
  ...p,
});

/** n1, n2, ... と順に ID を出す */
export const seqIds = (prefix = 'n') => {
  let i = 0;
  return () => `${prefix}${++i}`;
};
