/**
 * Local document reader — the no-billing OCR path.
 *
 * PDF  → embedded text layer (pdfjs-dist), printed page by page.
 * PDF without a text layer → rasterise pages, then Tesseract.
 * Image → preprocess, then Tesseract.
 *
 * The reader only produces text and page metadata. Turning text into fields is
 * the normaliser's job; when nothing readable is found it says so instead of
 * guessing, so the pipeline can mark the document as needing manual entry.
 */
import { isReadableText } from "../../gstInvoiceParser.js";
import { OcrProviderError, OCR_ERROR_CODES } from "../geminiClient.js";
import { extractPdfTextLayer, textWithPageMarkers, LOCAL_PDF_TEXT_PROVIDER } from "./localPdfTextProvider.js";
import { recogniseImage, TESSERACT_PROVIDER, isTesseractAvailable } from "./tesseractProvider.js";
import { renderPdfPagesToPng } from "./pdfRaster.js";

export const LOCAL_OCR_PROVIDER = "local_ocr";
export const MAX_LOCAL_OCR_PAGES = Number(process.env.OCR_LOCAL_OCR_PAGES) || 5;

const IMAGE_SIGNATURES = [
  { mimeType: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mimeType: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
];

function looksLikeImage(buffer) {
  return IMAGE_SIGNATURES.some(signature => signature.bytes.every((byte, index) => buffer[index] === byte));
}

function isPdf(buffer, mimeType, originalName) {
  return (
    String(mimeType || "").toLowerCase() === "application/pdf" ||
    String(originalName || "").toLowerCase().endsWith(".pdf") ||
    buffer.subarray(0, 5).toString("latin1") === "%PDF-"
  );
}

async function ocrRenderedPages(renderedPages, deps = {}) {
  const recognise = deps.recogniseImage || recogniseImage;
  const pages = [];
  let combined = "";

  for (const page of renderedPages) {
    const { text, confidence } = await recognise(page.data);
    const clean = String(text || "").trim();
    pages.push({
      pageNumber: page.pageNumber,
      text: clean,
      charCount: clean.replace(/\s/g, "").length,
      hasText: isReadableText(clean),
      confidence,
    });
    if (clean) combined += `--- Page ${page.pageNumber} ---\n${clean}\n\n`;
  }

  return {
    provider: TESSERACT_PROVIDER,
    model: "tesseract.js",
    source: "tesseract_pdf",
    pageCount: renderedPages.length,
    pages,
    totalText: combined.trim(),
    truncated: false,
    renderMode: "pdf_raster",
  };
}

/**
 * @param {object} params
 * @param {Buffer} params.bytes
 * @param {string} params.mimeType
 * @param {string} [params.originalName]
 * @param {object} [params.deps] Injected providers for tests.
 * @returns {Promise<{readable:boolean,text:string,pages:Array<object>,provider:string,model:string,source:string,pageCount:number|null,notes:string[],reason:string|null}>}
 */
export async function readLocalDocument({
  bytes,
  mimeType,
  originalName = "",
  deps = {},
}) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new OcrProviderError("The uploaded file is empty, so there is nothing to read.", {
      code: "ocr_empty_file",
      statusCode: 400,
    });
  }

  const notes = [];
  const isPdfInput = isPdf(bytes, mimeType, originalName);

  if (isPdfInput) {
    let textLayer;
    try {
      textLayer = await (deps.extractPdfTextLayer || extractPdfTextLayer)(bytes, {
        analysePdf: deps.analysePdf,
      });
    } catch (error) {
      if (error?.code === "pdf_encrypted") throw error;
      // Some PDFs are malformed yet still carry readable text (or are plain
      // text mislabelled as PDF). Read what is actually there rather than
      // failing the upload.
      const raw = bytes.toString("utf-8");
      if (isReadableText(raw)) {
        return {
          readable: true,
          text: raw,
          pages: [
            {
              pageNumber: 1,
              text: raw,
              charCount: raw.replace(/\s/g, "").length,
              hasText: true,
              confidence: null,
            },
          ],
          provider: LOCAL_PDF_TEXT_PROVIDER,
          model: "raw-stream",
          source: "pdf_raw_text",
          pageCount: 1,
          truncated: false,
          notes: [`The PDF structure could not be parsed (${error?.message || "unknown error"}); values were read from its embedded text stream.`],
          reason: null,
        };
      }
      throw error;
    }

    if (textLayer.pages.some(page => page.hasText) && isReadableText(textLayer.totalText)) {
      return {
        readable: true,
        text: textWithPageMarkers(textLayer.pages),
        pages: textLayer.pages,
        provider: LOCAL_PDF_TEXT_PROVIDER,
        model: textLayer.model,
        source: "pdf_text",
        pageCount: textLayer.pageCount,
        truncated: textLayer.truncated,
        notes,
        reason: null,
      };
    }

    notes.push(
      "This PDF has no selectable text layer, so its page images were recovered and read with the local OCR engine.",
    );

    const render = deps.renderPdfPagesToPng || renderPdfPagesToPng;
    let renderedPages = [];
    try {
      renderedPages = await render(bytes, { maxPages: MAX_LOCAL_OCR_PAGES });
    } catch (error) {
      if (error?.code === OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE) {
        return {
          readable: false,
          text: "",
          pages: textLayer.pages,
          provider: LOCAL_OCR_PROVIDER,
          model: "none",
          source: "pdf_scanned",
          pageCount: textLayer.pageCount,
          truncated: textLayer.truncated,
          notes,
          reason: error.message,
          hint: error.hint,
          code: OCR_ERROR_CODES.PDF_RENDER_UNAVAILABLE,
        };
      }
      if (error?.code === "pdf_encrypted") throw error;
      notes.push(`PDF rasterisation failed: ${error?.message || "unknown error"}.`);
      return {
        readable: false,
        text: "",
        pages: textLayer.pages,
        provider: LOCAL_OCR_PROVIDER,
        model: "none",
        source: "pdf_scanned",
        pageCount: textLayer.pageCount,
        truncated: textLayer.truncated,
        notes,
        reason: "The scanned PDF could not be rendered for OCR.",
        code: OCR_ERROR_CODES.LOCAL_OCR_FAILED,
      };
    }

    if (textLayer.pageCount > renderedPages.length) {
      notes.push(
        `Only the first ${renderedPages.length} of ${textLayer.pageCount} pages were OCR'd. Upload the remaining pages separately.`,
      );
    }

    const recognised = await ocrRenderedPages(renderedPages, deps);
    const readable = recognised.pages.some(page => page.hasText) && isReadableText(recognised.totalText);

    return {
      readable,
      text: recognised.totalText,
      pages: recognised.pages,
      provider: recognised.provider,
      model: recognised.model,
      source: recognised.source,
      pageCount: textLayer.pageCount,
      truncated: textLayer.pageCount > renderedPages.length,
      notes,
      reason: readable ? null : "No readable text could be recovered from the scanned pages.",
      code: readable ? null : OCR_ERROR_CODES.LOCAL_NO_TEXT,
    };
  }

  if (!looksLikeImage(bytes) && !/\.(png|jpe?g|webp)$/i.test(originalName)) {
    throw new OcrProviderError(
      `Unsupported file type: ${mimeType || originalName || "unknown"}. Upload a PDF, JPG, JPEG, PNG or WebP document.`,
      { code: "ocr_unsupported_type", statusCode: 400 },
    );
  }

  const recognise = deps.recogniseImage || recogniseImage;
  const { text, confidence } = await recognise(bytes);
  const clean = String(text || "").trim();
  const readable = isReadableText(clean);

  return {
    readable,
    text: clean,
    pages: [
      {
        pageNumber: 1,
        text: clean,
        charCount: clean.replace(/\s/g, "").length,
        hasText: readable,
        confidence,
      },
    ],
    provider: TESSERACT_PROVIDER,
    model: "tesseract.js",
    source: "tesseract_image",
    pageCount: 1,
    truncated: false,
    notes,
    reason: readable ? null : "The image was too blurry or low-contrast to read reliably.",
    code: readable ? null : OCR_ERROR_CODES.LOCAL_NO_TEXT,
  };
}

/** Is a local, no-billing OCR path usable in this process? */
export async function isLocalOcrAvailable() {
  try {
    return await isTesseractAvailable();
  } catch {
    return false;
  }
}

export default {
  LOCAL_OCR_PROVIDER,
  readLocalDocument,
  isLocalOcrAvailable,
};
