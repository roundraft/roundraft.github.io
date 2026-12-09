// pdf.js の読み込み設定。legacy ビルドは古めの Safari 向けの互換処理を含む。
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** scripts/copy-pdfjs-assets.mjs が public/pdfjs/ に置く補助ファイルの場所 */
const assets = `${import.meta.env.BASE_URL}pdfjs/`;

/**
 * PDF を開く。
 * data は worker に渡されて使えなくなるので、キャッシュに保存するならコピーを渡すこと。
 * cMap は日本語フォントを埋め込んでいない PDF の表示に要る。
 * pdf.js 6 は eval を使わないので、CSP の script-src に unsafe-eval は要らない（isEvalSupported の設定も無くなった）。
 */
export function openPdf(data: Uint8Array) {
  return getDocument({
    data,
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
  }).promise;
}

export type PdfDocument = Awaited<ReturnType<typeof openPdf>>;
export type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;
