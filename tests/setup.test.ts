import { describe, expect, it } from 'vitest';
import { APP_NAME, DEFAULT_NOTES_REPO } from '../src/config';
import {
  appLinkForRepo,
  defaultTokenTemplates,
  encodedLength,
  expiryStatus,
  guessNotesRepo,
  KEY_LIFETIME_DAYS,
  keyStamp,
  maskToken,
  newRepoUrl,
  notesRepoCreationUrl,
  parseTokenInput,
  repoFromAppUrl,
  tokenTemplateUrl,
} from '../src/github/setup';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 8, 21, 5); // 端末の時刻で 2026-12-08 21:05

describe('設定の案内で開く GitHub の画面', () => {
  it('PDF 用の鍵: Contents は読み取りだけ、期限は 1 年（366 日）、リポジトリは指定しない', () => {
    const u = new URL(tokenTemplateUrl(defaultTokenTemplates({ now: NOW }).pdf));
    expect(u.origin + u.pathname).toBe('https://github.com/settings/personal-access-tokens/new');
    expect(u.searchParams.get('contents')).toBe('read');
    expect(u.searchParams.get('metadata')).toBe('read');
    expect(u.searchParams.get('expires_in')).toBe('366');
    expect(KEY_LIFETIME_DAYS).toBe(366);
    expect(u.searchParams.get('name')).toBe(`${APP_NAME} read PDFs 2026-12-08 2105`);
    expect(u.searchParams.has('target_name')).toBe(false);
    expect(u.searchParams.get('description')).toContain('Only select repositories');
  });

  it('鍵の名前に作成日時が入るので、作り直しても名前が重ならない', () => {
    const a = defaultTokenTemplates({ now: NOW }).pdf.name;
    const b = defaultTokenTemplates({ now: new Date(2027, 10, 9, 8, 0) }).pdf.name;
    expect(a).not.toBe(b);
    expect(keyStamp(new Date(2027, 0, 2, 3, 4))).toBe('2027-01-02 0304');
  });

  it('名前と説明は GitHub の上限に収まる（URL に入れた長さでも）', () => {
    const many = Array.from({ length: 60 }, (_, i) => `someone/very-long-repository-name-${i}`);
    for (const t of Object.values(defaultTokenTemplates({ now: NOW, pdfRepos: many }))) {
      expect([...t.name].length).toBeLessThanOrEqual(40);
      expect(encodedLength(t.name)).toBeLessThanOrEqual(40);
      expect(encodedLength(t.description)).toBeLessThanOrEqual(1024);
      expect(() => tokenTemplateUrl(t)).not.toThrow();
    }
  });

  it('PDF のリポジトリが分かっていれば、作成画面の説明に選ぶリポジトリを書く', () => {
    const t = defaultTokenTemplates({ now: NOW, pdfRepos: ['me/paper', 'me/thesis'] }).pdf;
    expect(t.description).toContain('「me/paper」「me/thesis」');
    const many = defaultTokenTemplates({ now: NOW, pdfRepos: Array.from({ length: 60 }, (_, i) => `me/repository-${i}`) }).pdf;
    expect(many.description).toMatch(/ほか \d+ 件/);
  });

  it('メモ用の鍵: Contents は読み書き。期限なしも指定できる', () => {
    const u = new URL(tokenTemplateUrl(defaultTokenTemplates({ now: NOW, expiresInDays: 'none' }).notes));
    expect(u.searchParams.get('contents')).toBe('write');
    expect(u.searchParams.get('expires_in')).toBe('none');
    expect(u.searchParams.get('description')).toContain(DEFAULT_NOTES_REPO);
  });

  it('Organization のリポジトリなら target_name を付ける', () => {
    const u = new URL(tokenTemplateUrl({ ...defaultTokenTemplates({ now: NOW }).pdf, owner: 'my-lab' }));
    expect(u.searchParams.get('target_name')).toBe('my-lab');
  });

  it('GitHub の制限を超える指定は作らない', () => {
    const t = defaultTokenTemplates({ now: NOW }).pdf;
    expect(() => tokenTemplateUrl({ ...t, name: 'x'.repeat(41) })).toThrow(RangeError);
    expect(() => tokenTemplateUrl({ ...t, expiresInDays: 0 })).toThrow(RangeError);
    expect(() => tokenTemplateUrl({ ...t, expiresInDays: 367 })).toThrow(RangeError);
    expect(() => tokenTemplateUrl({ ...t, expiresInDays: 30.5 })).toThrow(RangeError);
    expect(() => tokenTemplateUrl({ ...t, expiresInDays: 1 })).not.toThrow();
  });

  it('メモ用リポジトリの作成画面は、名前と非公開を入力済みにする', () => {
    const u = new URL(notesRepoCreationUrl());
    expect(u.origin + u.pathname).toBe('https://github.com/new');
    expect(u.searchParams.get('name')).toBe(DEFAULT_NOTES_REPO);
    expect(u.searchParams.get('visibility')).toBe('private');
    expect(new URL(newRepoUrl({ name: 'n', owner: 'my-lab' })).searchParams.get('owner')).toBe('my-lab');
  });
});

describe('鍵の期限の知らせ', () => {
  const created = Date.UTC(2026, 11, 8);
  it('31 日以上あれば ok、30 日以内なら soon、過ぎたら expired', () => {
    expect(expiryStatus(created, 366, created + 300 * DAY).state).toBe('ok');
    expect(expiryStatus(created, 366, created + 335 * DAY).state).toBe('ok');
    const soon = expiryStatus(created, 366, created + 340 * DAY);
    expect(soon.state).toBe('soon');
    expect(soon.daysLeft).toBe(26);
    expect(expiryStatus(created, 366, created + 366 * DAY).state).toBe('expired');
  });
  it('期限なしは never', () => {
    expect(expiryStatus(created, 'none', created + 1000 * DAY)).toEqual({ state: 'never' });
  });
});

describe('貼り付けた鍵の確認', () => {
  const pat = `github_pat_${'A1b2'.repeat(20)}`;
  it('前後の空白や改行を取り除いて受け付ける', () => {
    expect(parseTokenInput(`  ${pat}\n`)).toEqual({ ok: true, token: pat });
    expect(parseTokenInput(`ghp_${'x'.repeat(36)}`).ok).toBe(true);
  });
  it('空、URL、鍵の形でないものは理由を返す', () => {
    expect(parseTokenInput('  ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseTokenInput('https://github.com/me/paper')).toEqual({ ok: false, reason: 'url' });
    expect(parseTokenInput('github_pat_短すぎ')).toEqual({ ok: false, reason: 'format' });
  });
  it('伏せ字は種類と末尾 4 文字だけ見せる', () => {
    expect(maskToken(pat)).toBe('github_pat_…A1b2');
    expect(maskToken('ghp_abcdefgh1234')).toBe('ghp_…1234');
  });
});

describe('メモ用リポジトリの推測', () => {
  const repos = [
    { fullName: 'me/paper', private: false },
    { fullName: 'me/Roundraft-Notes', private: true },
    { fullName: 'me/other-private', private: true },
  ];
  it('既定の名前があればそれ（大文字小文字は区別しない）', () => {
    expect(guessNotesRepo(repos, 'me')).toBe('me/Roundraft-Notes');
  });
  it('既定の名前が無くても、非公開が1つだけならそれ', () => {
    expect(guessNotesRepo([{ fullName: 'me/paper', private: false }, { fullName: 'me/memo', private: true }], 'me')).toBe('me/memo');
  });
  it('決められなければ null（一覧から選んでもらう）', () => {
    expect(guessNotesRepo(repos.filter((r) => r.fullName !== 'me/Roundraft-Notes').concat({ fullName: 'me/x', private: true }), 'me')).toBeNull();
  });
});

describe('?repo= 付きのリンク', () => {
  it('作ったリンクから同じリポジトリを読める。今の画面の # は付けない', () => {
    const link = appLinkForRepo('https://example.org/roundraft/#/settings', 'me', 'paper');
    expect(link).toBe('https://example.org/roundraft/?repo=me%2Fpaper');
    expect(repoFromAppUrl(link)).toEqual({ owner: 'me', repo: 'paper' });
  });
  it('GitHub の URL をそのまま入れても読める。無ければ null', () => {
    expect(repoFromAppUrl('https://example.org/?repo=https://github.com/me/paper')).toEqual({ owner: 'me', repo: 'paper' });
    expect(repoFromAppUrl('https://example.org/')).toBeNull();
    expect(repoFromAppUrl('not a url')).toBeNull();
  });
});
