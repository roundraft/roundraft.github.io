import { describe, expect, it } from 'vitest';
import { parseGitHubLocation } from '../src/github/url';

describe('parseGitHubLocation', () => {
  it.each([
    ['me/paper', { owner: 'me', repo: 'paper' }],
    ['https://github.com/me/paper', { owner: 'me', repo: 'paper' }],
    ['https://github.com/me/paper.git', { owner: 'me', repo: 'paper' }],
    ['https://github.com/me/paper/', { owner: 'me', repo: 'paper' }],
    ['https://github.com/me/paper/tree/main', { owner: 'me', repo: 'paper', ref: 'main' }],
    ['https://github.com/me/paper/blob/main/out/main.pdf', { owner: 'me', repo: 'paper', ref: 'main', path: 'out/main.pdf' }],
    ['https://github.com/me/paper/blob/main/%E8%AB%96%E6%96%87.pdf', { owner: 'me', repo: 'paper', ref: 'main', path: '論文.pdf' }],
    ['https://raw.githubusercontent.com/me/paper/main/out/main.pdf', { owner: 'me', repo: 'paper', ref: 'main', path: 'out/main.pdf' }],
    ['https://raw.githubusercontent.com/me/paper/refs/heads/main/main.pdf', { owner: 'me', repo: 'paper', ref: 'main', path: 'main.pdf' }],
  ])('%s', (input, expected) => {
    expect(parseGitHubLocation(input)).toEqual(expected);
  });

  it.each(['', 'me', 'me/pa per', 'https://example.com/me/paper', 'https://github.com/me', 'https://raw.githubusercontent.com/me/paper/main'])(
    '%s は読めない',
    (input) => {
      expect(parseGitHubLocation(input)).toBeNull();
    },
  );
});
