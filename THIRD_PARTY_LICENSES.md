# 依存ライブラリのライセンス

配布物（GitHub Pages に置くもの）に含まれるライブラリ。依存を足したらここにも書く。

| ライブラリ | 版 | ライセンス | 入手元 |
| --- | --- | --- | --- |
| pdfjs-dist（pdf.js） | 6.5.438 | Apache-2.0 | https://github.com/mozilla/pdf.js |
| perfect-freehand | 1.2.3 | MIT | https://github.com/steveruizok/perfect-freehand |
| idb | 8.0 | ISC | https://github.com/jakearchibald/idb |

pdf.js に同梱の wasm デコーダー（OpenJPEG、JBIG2 など）と ICC プロファイルは、それぞれのライセンス文が public/pdfjs/wasm/ と public/pdfjs/iccs/ に写される（scripts/copy-pdfjs-assets.mjs）。

TODO: ビルド時にライセンス文を自動で集める仕組み（例: rollup-plugin-license）を入れ、各ライブラリの全文を配布物に含める。
