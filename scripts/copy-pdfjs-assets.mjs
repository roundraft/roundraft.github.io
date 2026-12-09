// pdf.js の補助ファイル（CMap・標準フォント・wasm・ICC）を public/pdfjs/ に写す。
// npm run dev / build の前に自動で動く（package.json の predev / prebuild）。
import { cp, mkdir } from 'node:fs/promises';

const src = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const dest = new URL('../public/pdfjs/', import.meta.url);

await mkdir(dest, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(new URL(`${dir}/`, src), new URL(`${dir}/`, dest), { recursive: true });
}
console.log('pdf.js の補助ファイルを public/pdfjs/ に写しました');
