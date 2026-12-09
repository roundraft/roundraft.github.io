import { describe, expect, it } from 'vitest';
import type { FileRecord } from '../src/store/db';
import { fileId, versionId } from '../src/store/db';
import { hasNewVersion, needsLatestInfo, splitFileId, splitVersionId } from '../src/store/library';
import { formatBytes, formatDateTime, S } from '../src/ui/strings';

const C1 = 'a'.repeat(40);

const file = (p: Partial<FileRecord> = {}): FileRecord => ({
  id: 'me/paper:main.pdf',
  repoId: 'me/paper',
  path: 'main.pdf',
  blobSha: 'b1',
  size: 10,
  latestCommit: C1,
  infoBlobSha: 'b1',
  checkedAt: 0,
  ...p,
});

describe('版と PDF の ID', () => {
  it('分解すると元に戻る（パスに @ や : や日本語があっても）', () => {
    const vid = versionId('me', 'paper', 'out/第1@版:a.pdf', C1);
    expect(splitVersionId(vid)).toEqual({ owner: 'me', repo: 'paper', path: 'out/第1@版:a.pdf', commit: C1 });
    expect(splitFileId(fileId('me', 'paper', 'out/a.pdf'))).toEqual({ owner: 'me', repo: 'paper', path: 'out/a.pdf' });
  });
  it('形が違えば null', () => {
    expect(splitVersionId('me/paper:main.pdf@short')).toBeNull();
    expect(splitFileId('nofile')).toBeNull();
  });
});

describe('PDF の印', () => {
  it('最新版の情報は、まだ無いか中身が変わったときだけ取り直す', () => {
    expect(needsLatestInfo(file())).toBe(false);
    expect(needsLatestInfo(file({ latestCommit: null }))).toBe(true);
    expect(needsLatestInfo(file({ blobSha: 'b2' }))).toBe(true);
    expect(needsLatestInfo(file({ blobSha: 'b2', removed: true }))).toBe(false);
  });
  it('「新しい版あり」は、最新版を開いたあとに中身が変わったときだけ', () => {
    expect(hasNewVersion(file())).toBe(false);
    expect(hasNewVersion(file({ seenBlobSha: 'b1' }))).toBe(false);
    expect(hasNewVersion(file({ seenBlobSha: 'b0' }))).toBe(true);
  });
});

describe('表示の書式', () => {
  it('日時は今年なら年を省く', () => {
    const now = new Date(2026, 11, 8, 12, 0);
    expect(formatDateTime(new Date(2026, 11, 8, 9, 5).toISOString(), now)).toBe('12/8 9:05');
    expect(formatDateTime(new Date(2025, 0, 2, 3, 4).toISOString(), now)).toBe('2025/1/2 3:04');
    expect(formatDateTime('not a date', now)).toBe('');
  });
  it('大きさ・日時とメッセージ', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(S.dateAndMessage('12/8 9:05', '第3章')).toBe('12/8 9:05・第3章');
    expect(S.dateAndMessage('12/8 9:05', '')).toBe('12/8 9:05');
  });
});
