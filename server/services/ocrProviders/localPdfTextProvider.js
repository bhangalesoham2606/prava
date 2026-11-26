/**
 * Local PDF text provider: reads the embedded text layer with pdfjs-dist,
 * page by page, so a digital invoice is read exactly as printed without any
 * cloud call. Scanned PDFs (no text layer) are reported as such and handed to
 * the Tesseract provider by the local document reader.
 */
import { analysePdfDocument } from "../pdfDocument.js";

export const LOCAL_PDF_TEXT_PROVIDER = "local_pdf_text";
export const LOCAL_PDF_TEXT_MODEL = "pdfjs-dist";

/**
 * @param {Buffer} buffer
 * @param {{analysePdf?: Function, maxPages?: number}} [options]
 * @returns {Promise<{pageCount:number,pages:Array<object>,totalText:string,isScanned:boolean,truncated:boolean,provider:string}>}
 */
export async function extractPdfTextLayer(buffer, options = {}) {
  const analysePdf = options.analysePdf || analysePdfDocument;
  const analysis = await analysePdf(buffer, options.maxPages ? { maxPages: options.maxPages } : {});

  return {
    provider: LOCAL_PDF_TEXT_PROVIDER,
    model: LOCAL_PDF_TEXT_MODEL,
    pageCount: analysis.pageCount,
    pages: analysis.pages,
    totalText: analysis.totalText || "",
    isScanned: Boolean(analysis.isScanned),
    hasSelectableText: Boolean(analysis.hasSelectableText),
    textCharCount: analysis.textCharCount ?? 0,
    truncated: Boolean(analysis.truncated),
  };
}

/** Text with the page markers a reviewer (and the parser) can follow. */
export function textWithPageMarkers(pages = []) {
  return pages
    .filter(page => page?.text)
    .map(page => `--- Page ${page.pageNumber} ---\n${page.text}`)
    .join("\n\n")
    .trim();
}

export default { extractPdfTextLayer, textWithPageMarkers, LOCAL_PDF_TEXT_PROVIDER };
