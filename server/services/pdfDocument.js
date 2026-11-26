/**
 * PDF analysis for the OCR pipeline.
 *
 * Decides, page by page, whether a PDF carries a real text layer or is a
 * scan/photo, so the pipeline can send native text to Gemini when it exists
 * and the rendered document when it does not.
 */
import { createRequire } from "module";

const require = createRequire(import.meta.url);

export const PDF_TEXT_MIN_CHARS = 40;
export const DEFAULT_MAX_PDF_PAGES = Number(process.env.OCR_MAX_PDF_PAGES) || 60;
const PDF_ANALYSIS_TIMEOUT_MS = Number(process.env.OCR_PDF_TIMEOUT_MS) || 90000;

let pdfjsPromise = null;

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs")
      .then(module => module.default ?? module)
      .catch(() => {
        // Older/newer layouts expose a CJS build instead.
        return require("pdfjs-dist/legacy/build/pdf.js");
      });
  }
  return pdfjsPromise;
}

export class PdfAnalysisError extends Error {
  constructor(message, code = "pdf_analysis_failed") {
    super(message);
    this.name = "PdfAnalysisError";
    this.code = code;
    this.statusCode = 422;
  }
}

function assertPdfSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) {
    throw new PdfAnalysisError("The uploaded file is empty or too small to be a PDF.", "pdf_empty");
  }
  const header = buffer.subarray(0, 5).toString("latin1");
  if (header !== "%PDF-") {
    throw new PdfAnalysisError("Invalid PDF format: the file does not start with a PDF header.", "pdf_invalid_header");
  }
}

function withTimeout(promise, ms, onTimeout) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(onTimeout()), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function pageTextFromContent(content) {
  const pieces = [];
  for (const item of content.items || []) {
    if (typeof item?.str !== "string") continue;
    pieces.push(item.str);
    if (item.hasEOL) pieces.push("\n");
    else pieces.push(" ");
  }
  return pieces.join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * @param {Buffer} buffer
 * @param {{maxPages?: number}} [options]
 * @returns {Promise<{pageCount:number,pages:Array<{pageNumber:number,text:string,charCount:number,hasText:boolean,rotation:number}>,hasSelectableText:boolean,isScanned:boolean,textCharCount:number,totalText:string,truncated:boolean}>}
 */
export async function analysePdfDocument(buffer, options = {}) {
  assertPdfSignature(buffer);
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PDF_PAGES);

  const pdfjs = await loadPdfjs();
  if (!pdfjs?.getDocument) {
    throw new PdfAnalysisError("The PDF engine could not be loaded on the server.", "pdf_engine_missing");
  }

  let document = null;
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0,
    });

    document = await withTimeout(
      loadingTask.promise,
      PDF_ANALYSIS_TIMEOUT_MS,
      () => new PdfAnalysisError("Reading the PDF timed out. Try a smaller file or split it.", "pdf_timeout"),
    );

    const pageCount = document.numPages;
    const pagesToRead = Math.min(pageCount, maxPages);
    const pages = [];

    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = pageTextFromContent(content);
      const charCount = text.replace(/\s/g, "").length;
      pages.push({
        pageNumber,
        text,
        charCount,
        hasText: charCount >= PDF_TEXT_MIN_CHARS,
        rotation: typeof page.rotate === "number" ? page.rotate : 0,
      });
      if (typeof page.cleanup === "function") page.cleanup();
    }

    const textPages = pages.filter(page => page.hasText);
    const textCharCount = pages.reduce((total, page) => total + page.charCount, 0);

    return {
      pageCount,
      pages,
      hasSelectableText: textPages.length > 0,
      isScanned: textPages.length === 0,
      textCharCount,
      totalText: pages.map(page => page.text).join("\n\n").trim(),
      truncated: pageCount > pagesToRead,
    };
  } catch (error) {
    if (error instanceof PdfAnalysisError) throw error;
    const name = error?.name || "";
    if (name === "PasswordException") {
      throw new PdfAnalysisError(
        "This PDF is password-protected or encrypted. Remove the password and upload it again.",
        "pdf_encrypted",
      );
    }
    if (name === "InvalidPDFException") {
      throw new PdfAnalysisError("Invalid PDF format: the file could not be parsed as a PDF.", "pdf_invalid");
    }
    throw new PdfAnalysisError(`PDF could not be read: ${error?.message || "unknown error"}`, "pdf_unreadable");
  } finally {
    try {
      await document?.destroy?.();
    } catch {
      // nothing to release
    }
  }
}

export default { analysePdfDocument, PDF_TEXT_MIN_CHARS };
