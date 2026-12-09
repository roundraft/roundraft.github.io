// 単体テスト（Vitest）を動かす。npm test から呼ぶ。引数はそのまま Vitest に渡す（例: npm test -- tests/url.test.ts）。
//
// Windows でドライブ文字が小文字のフォルダ（VS Code のターミナルや Git Bash では c:\ になることがある）から Vitest を
// 起動すると、すべてのテストが「Cannot read properties of undefined (reading 'config')」で失敗することがある。
// Vitest は自分のフォルダを C:\ に直してテストのファイルを読むが、起動した Vitest は c:\ の名前のまま読み込まれていて、
// テストが読む vitest が別のもの（2つ目）になるため。ドライブ文字を大文字にそろえた名前で起動し直す。
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const bin = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const r = spawnSync(process.execPath, [bin, 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(r.status ?? 1);
