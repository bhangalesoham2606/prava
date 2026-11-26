/**
 * Local Tesseract.js provider: reads JPG/PNG/WebP images and rasterised PDF
 * pages without any network call, API key or billing account.
 *
 * Nothing fabricated is returned here: an unreadable image produces an empty
 * string and a low confidence, and the caller keeps the fields null for manual
 * review.
 */
import { OcrProviderError, OCR_ERROR_CODES } from "../geminiClient.js";
import { loadCanvasModule } from "./pdfRaster.js";

export const TESSERACT_PROVIDER = "local_tesseract";
export const TESSERACT_MODEL = "tesseract.js";
export const DEFAULT_TESSERACT_LANG = process.env.OCR_TESSERACT_LANG || "eng";
const RECOGNISE_TIMEOUT_MS = Number(process.env.OCR_TESSERACT_TIMEOUT_MS) || 120000;
const MIN_UPSCALE_WIDTH = Number(process.env.OCR_TESSERACT_MIN_WIDTH) || 1400;

let tesseractPromise = null;

export async function loadTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = import("tesseract.js")
      .then(module => module.default ?? module)
      .catch(() => {
        try {
          // eslint-disable-next-line global-require
          return null;
        } catch {
          return null;
        }
      });
  }
  return tesseractPromise;
}

export async function isTesseractAvailable() {
  const tesseract = await loadTesseract();
  return typeof tesseract?.recognize === "function";
}

/**
 * Improves small or low-contrast scans before recognition: upscales narrow
 * images and converts to greyscale. Any failure returns the original bytes so
 * OCR still runs.
 */
export async function preprocessForOcr(buffer) {
  try {
    const canvas = await loadCanvasModule();
    if (!canvas?.loadImage || !canvas?.createCanvas) return buffer;

    const image = await canvas.loadImage(buffer);
    const scale = image.width > 0 && image.width < MIN_UPSCALE_WIDTH
      ? Math.min(3, MIN_UPSCALE_WIDTH / image.width)
      : 1;
    if (scale === 1 && !canvas.createCanvas) return buffer;

    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const target = canvas.createCanvas(width, height);
    const context = target.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const pixels = context.getImageData(0, 0, width, height);
    const data = pixels.data;
    for (let index = 0; index < data.length; index += 4) {
      const grey = 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
      data[index] = grey;
      data[index + 1] = grey;
      data[index + 2] = grey;
    }
    context.putImageData(pixels, 0, 0);

    return Buffer.from(target.toBuffer("image/png"));
  } catch {
    return buffer;
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new OcrProviderError(message, { code: OCR_ERROR_CODES.LOCAL_OCR_FAILED, statusCode: 504 })),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * @returns {Promise<{text:string,confidence:number|null}>} empty text when the
 * image could not be read — never invented content.
 */
export async function recogniseImage(buffer, options = {}) {
  const tesseract = await loadTesseract();
  if (typeof tesseract?.recognize !== "function") {
    throw new OcrProviderError(
      "The local OCR engine (tesseract.js) is not installed on this server.",
      {
        code: OCR_ERROR_CODES.LOCAL_UNAVAILABLE,
        statusCode: 503,
        hint: "Install the tesseract.js package, or upload a PDF that has a text layer.",
      },
    );
  }

  const lang = options.lang || DEFAULT_TESSERACT_LANG;
  // Preprocessing is opt-in: upscaling changes glyph spacing, and the tuned
  // field rules were validated against the raw image. OCR_TESSERACT_PREPROCESS=true
  // enables it for low-resolution phone photos.
  const shouldPreprocess =
    options.preprocess ?? String(process.env.OCR_TESSERACT_PREPROCESS || "").toLowerCase() === "true";
  const prepared = shouldPreprocess ? await preprocessForOcr(buffer) : buffer;

  const result = await withTimeout(
    tesseract.recognize(prepared, lang),
    options.timeoutMs ?? RECOGNISE_TIMEOUT_MS,
    "Local OCR did not finish before the timeout. Try a smaller or clearer image.",
  );

  const text = typeof result?.data?.text === "string" ? result.data.text.trim() : "";
  const confidence = Number.isFinite(result?.data?.confidence) ? result.data.confidence : null;
  return { text, confidence };
}

export default {
  TESSERACT_PROVIDER,
  TESSERACT_MODEL,
  isTesseractAvailable,
  recogniseImage,
  preprocessForOcr,
  loadTesseract,
};
