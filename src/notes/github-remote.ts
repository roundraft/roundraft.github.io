import type { GitHubClient } from '../github/client';
import type { NotesRemote } from './sync';

/** メモ用リポジトリ（例 you/pdf-notes）を NotesRemote として使う */
export function githubNotesRemote(client: GitHubClient, notesRepo: { owner: string; repo: string; branch?: string }): NotesRemote {
  return {
    get: (path) => client.getTextFile(notesRepo.owner, notesRepo.repo, path, notesRepo.branch),
    put: (path, text, sha, message) =>
      client.putTextFile(notesRepo.owner, notesRepo.repo, path, text, { message, sha, branch: notesRepo.branch }),
  };
}
